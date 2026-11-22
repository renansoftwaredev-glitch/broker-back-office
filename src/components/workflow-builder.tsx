"use client";

import { Check, CircleAlert, EllipsisVertical, Info, Pencil, Play } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, type RefObject, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { BulkAdd } from "@/components/bulk-add";
import { BackLink } from "@/components/page-header";
import { EndMarker, FlowList, TriggerCard, triggerCardId } from "@/components/flow";
import {
  addButtonId, agreed, type Builder, BuilderContext, CardError, cardId, CONNECTOR_SUFFIX, editList, editNode, FilterRows, findPlace, type ListRef, newStep, NumberField, ParamFields, paramsOf,
  readList, stepsInside, stepsWords,
} from "@/components/step-card";
import { PanelHead, SidePanel, StepPanel, useWide } from "@/components/step-panel";
import { Picker, type PickerItem } from "@/components/step-picker";
import { type TestResult, TestRunPanel } from "@/components/test-run";
import { SelectField, TextField } from "@/components/text-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { Chip, type ChipTone } from "@/components/ui/chip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAutoSave } from "@/components/use-auto-save";
import { StepIcon, TriggerIcon } from "@/components/workflow-icons";
import { ConfirmDialog, Switch } from "@/components/workflow-list";
import {
  deleteWorkflow, duplicateWorkflow, moveRunsToCurrent, publishWorkflow, restoreWorkflowVersion, saveWorkflowDraft, setWorkflowEnabled,
} from "@/lib/actions/workflows";
import { FROM_NAME, listTriggers, REPLY_TO, triggerSpec } from "@/lib/automation/catalog";
import { fitSubject, newTriggerId, parseDefinition, TIME_OF_DAY, type WorkflowDefinition, type WorkflowNode, type WorkflowTrigger, walkNodes } from "@/lib/automation/definition";
import { stepLabel, WEEKDAYS, windowWords } from "@/lib/automation/describe";
import { placeholderGaps, workflowNeeds } from "@/lib/automation/needs";
import { sameDefinition, testOverlay } from "@/lib/automation/flow";
import { AGENCY_ONLY, choiceOf, oftenNext, STEP_GROUPS, stepPicks } from "@/lib/automation/step-picker";
import { newTriggerParams, TRIGGER_GROUPS, triggerPicks, triggerWorkflowName } from "@/lib/automation/trigger-picker";
import type { loadWorkflow } from "@/lib/automation/load";
import { type DescribeNames, describeNames, SUBJECT_TYPES } from "@/lib/automation/registry";

// The workflow builder (engine Task 13; laid out again in Task 95e–95h, direction §2.3). One sticky header holds the name (Rename), the
// status in words, the save state, Test with a contact, Publish, the on/off switch (owners and admins) and a menu (Duplicate, Add
// contacts, Delete); under it the tabs Build, Settings, Run log and Versions. Build draws the flow (flow.tsx): the trigger card, then the
// steps as one-line cards on a line with a "+" on every gap. A card opens its fields in the side panel (step-panel.tsx). Every change saves
// itself (useAutoSave). Publishing is for owners and admins; its problems show on the cards they belong to, with a summary that takes focus.

type Data = Awaited<ReturnType<typeof loadWorkflow>>;

const OFFLINE = "Could not reach the server. Check your connection and try again.";
const offline = () => ({ ok: false as const, error: OFFLINE });
const SUBJECT_WORDS = { contact: "Contacts", opportunity: "Deals", invoice: "Invoices", appointment: "Appointments", client: "The whole business", review: "Reviews" } as const;
const REENTRY_WORDS = { never: "Never", after_end: "After the last run ends", queue: "Queue one" } as const;
const TABS = [
  ["build", "Build"],
  ["settings", "Settings"],
  ["versions", "Versions"],
] as const;
type Tab = (typeof TABS)[number][0];

// What the side panel shows: a step or a trigger of the flow, the test run, Add contacts, the step picker for a "+" (`seq`: each press opens
// it afresh, with focus in its search), or what starts a blank workflow (Task 95m).
type View = { kind: "step" | "trigger" | "choose"; id: string } | { kind: "test" | "bulk" } | { kind: "pick"; list: ListRef; index: number; place: string; seq: number };

// A message preview's sample contact (Task 95h): clearly a sample, with the client's own name for the business.
const sampleOf = (business: string) => ({ "contact.first_name": "Jordan", "contact.last_name": "Lee", "contact.email": "jordan@example.com", "business.name": business });

// `added`: it was just added from a ready-made workflow (the start page, Task 95c); the page says it is a draft and what to do next.
// `started`: it was just made on the start page from what starts it (Task 95d), so the step picker opens at once (Task 95i).
export function WorkflowBuilder({
  clientId, data, added = false, started = false, testing = false,
}: { clientId: number; data: Data; added?: boolean; started?: boolean; testing?: boolean }) {
  const [parsed] = useState(() => parseDefinition(data.workflow.draft, "draft"));
  if (!parsed.ok)
    return (
      <div className="flex flex-col gap-4">
        <h1 className="page-title [overflow-wrap:anywhere]">{data.workflow.name}</h1>
        <p>This workflow&apos;s draft cannot be read. Restore a published version below to edit it again.</p>
        <Versions data={data} saved onRestored={() => window.location.reload()} />
      </div>
    );
  return <Editor clientId={clientId} data={data} initial={parsed.def} added={added} started={started} testing={testing} />;
}

// The status in words: "Draft, not published", "On, version 3", "Off, version 3", or "On, with changes not published".
function statusOf(version: number | null, on: boolean, changed: boolean): { tone: ChipTone; words: string } {
  if (version === null) return { tone: "info", words: "Draft, not published" };
  return { tone: on ? "success" : "neutral", words: `${on ? "On" : "Off"}, ${changed ? "with changes not published" : `version ${version}`}` };
}

function Editor({
  clientId, data, initial, added, started, testing,
}: { clientId: number; data: Data; initial: WorkflowDefinition; added: boolean; started: boolean; testing: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const tab: Tab = TABS.find(([key]) => key === search.get("tab"))?.[0] ?? "build";
  const { workflow, canManage, options, counts, splits, client } = data;
  const names = useMemo(() => describeNames(options.fields, options.workflows, options.pipelines, options.templates, options.endpoints, options.statuses), [options]);
  const sample = useMemo(() => sampleOf(client.name), [client.name]);
  const live = useMemo(() => {
    const read = workflow.live === null ? null : parseDefinition(workflow.live, "draft");
    return read?.ok ? read.def : null;
  }, [workflow.live]);
  const [name, setName] = useState(workflow.name);
  const [def, setDef] = useState(initial);
  const [revision, setRevision] = useState(0); // a restored draft redraws every card (fields keep what is typed)
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [summary, setSummary] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [published, setPublished] = useState("");
  const [publishing, setPublishing] = useState(false);
  // the run log's "Test with a contact" opens the builder on the test (Task 95m)
  const [view, setView] = useState<View | null>(testing ? { kind: "test" } : null);
  const seq = useRef(0);
  // what starts it was chosen (on the start page, or in this builder): a workflow with no steps and only "You start it" is otherwise a
  // blank draft that asks what starts it (Task 95m)
  const [chose, setChose] = useState(started);
  // the last test run, drawn on the flow until the draft changes (Task 95j)
  const [tested, setTested] = useState<{ result: TestResult; def: WorkflowDefinition } | null>(null);
  const overlay = useMemo(() => (tested && tested.def === def ? testOverlay(tested.result.steps) : null), [tested, def]);
  const wide = useWide();
  const base = useRef(workflow.updatedAt);
  const focusNext = useRef<string | null>(null);
  const focusPanel = useRef(testing);
  const summaryRef = useRef<HTMLDivElement>(null);
  const panelHeading = useRef<HTMLHeadingElement>(null);
  const head = useRef<HTMLDivElement>(null);

  const value = useMemo(() => ({ name, def }), [name, def]);
  const { status, message, canRetry, retry, enqueue } = useAutoSave(value, async (next) => {
    const result = await saveWorkflowDraft({ id: workflow.id, name: next.name, draft: next.def, base_updated_at: base.current });
    if (result.ok) base.current = result.data.updated_at;
    return result;
  });
  const saved = status === "saved";

  // focus follows the step or trigger that was added, moved or deleted, the card whose panel closed, or a summary link's card
  useEffect(() => {
    if (focusPanel.current) {
      focusPanel.current = false;
      panelHeading.current?.focus();
      return;
    }
    if (!focusNext.current) return;
    const el = document.getElementById(focusNext.current);
    focusNext.current = null;
    el?.focus();
    el?.scrollIntoView?.({ block: "nearest" });
  }, [def, view, tab]);
  useEffect(() => {
    if (summary) summaryRef.current?.focus();
  }, [summary]);
  // the panel sticks below the header, whatever its height (it wraps on narrow screens), and focus scrolls clear of it: the page's
  // scroll-padding-top and the panel read the same height from <html> (globals.css, review m1, re-review O2)
  // C162: set once before the first paint, then on every change (the observer's first answer can come a frame or more later on a busy device)
  useLayoutEffect(() => {
    const el = head.current;
    if (!el) return;
    const root = document.documentElement;
    const measure = () => root.style.setProperty("--builder-head", `${el.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--builder-head");
    };
  }, []);

  const pick = (list: ListRef, index: number, place: string) => setView({ kind: "pick", list, index, place, seq: ++seq.current });
  // an empty workflow opens with the step picker on its one "+" (beside the flow; a phone shows the "+" and its sentence instead of a sheet
  // it did not ask for); a blank draft first asks what starts it
  const blank = !chose && def.nodes.length === 0 && def.triggers.length === 1 && def.triggers[0]!.kind === "manual";
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    // read the width here, not `wide`: on a hard load that is the server's guess (true) until hydration, and a phone would get a sheet it
    // did not ask for (95-3 review m5)
    const besideFlow = window.matchMedia("(min-width: 1100px)").matches;
    if (besideFlow && !testing && !blank && initial.nodes.length === 0 && tab === "build") pick({ parent: null, slot: "nodes" }, 0, "Right after the trigger.");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on the first load
  }, []);

  const clearError = (id: string) => setErrors((current) => (id in current ? Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)) : current));
  const setNodes = (change: (nodes: WorkflowNode[]) => WorkflowNode[]) => setDef((current) => ({ ...current, nodes: change(current.nodes) }));
  const selected = view && (view.kind === "step" || view.kind === "trigger") ? view.id : null;
  const open = (id: string) => {
    setView(def.triggers.some((t) => t.id === id) ? { kind: "trigger", id } : { kind: "step", id });
    focusPanel.current = true;
  };
  // Closing hands focus back to what opened the panel: the card, the trigger, or the header's button.
  const closePanel = () => {
    if (!view) return;
    focusNext.current =
      view.kind === "step" ? cardId(view.id)
      : view.kind === "trigger" || view.kind === "choose" ? triggerCardId(view.id)
      : view.kind === "pick" ? addButtonId(view.list, view.index)
      : view.kind === "test" ? "builder-test"
      : "builder-more";
    setView(null);
  };
  const builder: Builder = {
    def,
    options,
    statusOnly: client.statusOnly,
    ownFunding: client.ownFunding,
    ai: client.ai,
    clientId,
    canManage,
    timezone: client.timezone,
    counts,
    splits,
    errors,
    names,
    sample,
    selected,
    open,
    sheet: !wide,
    pick,
    picking: view?.kind === "pick" ? addButtonId(view.list, view.index) : null,
    blank,
    choose: (id) => setView({ kind: "choose", id }),
    test: overlay,
    announce: setAnnouncement,
    insert(list, index, node) {
      setNodes((nodes) => editList(nodes, list, (items) => [...items.slice(0, index), node, ...items.slice(index)]));
      focusNext.current = cardId(node.id);
      // beside the flow, the new step's fields open at once; as a sheet they wait for the card to be pressed (focus stays on the card), and
      // the picker's sheet closes
      setView(wide ? { kind: "step", id: node.id } : null);
      setAnnouncement(`Added ${stepLabel(node)}.`);
    },
    move(list, index, by) {
      const items = readList(def.nodes, list);
      const node = items[index];
      const to = index + by;
      if (!node || to < 0 || to >= items.length) return;
      setNodes((nodes) =>
        editList(nodes, list, (current) => {
          const next = [...current];
          [next[index], next[to]] = [next[to]!, next[index]!];
          return next;
        }),
      );
      focusNext.current = cardId(node.id);
      setAnnouncement(`Moved ${stepLabel(node)} ${by < 0 ? "up" : "down"}, now ${to + 1} of ${items.length}.`);
    },
    remove(list, index) {
      const node = readList(def.nodes, list)[index];
      if (!node) return;
      setNodes((nodes) => editList(nodes, list, (items) => items.filter((_, i) => i !== index)));
      for (const { node: gone } of walkNodes({ nodes: [node] })) clearError(gone.id);
      focusNext.current = addButtonId(list, index);
      if (selected && walkNodes({ nodes: [node] }).some((entry) => entry.node.id === selected)) setView(null);
      setAnnouncement(`Deleted ${stepLabel(node)}.`);
    },
    update(id, change) {
      setNodes((nodes) => editNode(nodes, id, change));
      clearError(id);
    },
  };

  const setTriggers = (change: (triggers: WorkflowTrigger[]) => WorkflowTrigger[]) => setDef((current) => fitSubject({ ...current, triggers: change(current.triggers) }, current));
  const setSettings = (patch: Partial<WorkflowDefinition["settings"]>) => setDef((current) => ({ ...current, settings: { ...current.settings, ...patch } }));

  // what publishing changes nothing about but the owner should know first (the list's needs, for the draft as it is now)
  const missing = useMemo(
    () => workflowNeeds(def, { ...data.needs.status, connected: new Set(data.needs.status.connected), gaps: placeholderGaps(def, data.needs.context) }),
    [def, data.needs],
  );
  async function publish(): Promise<number | null> {
    setPublishing(true);
    setSummary(null);
    setPublished("");
    // in line with the saves: an edit made while publishing is saved after it, so it never meets a draft the publish is reading
    const result = await enqueue(() => publishWorkflow({ id: workflow.id, base_updated_at: base.current })).catch(() => ({ ok: false as const, error: OFFLINE, fieldErrors: undefined }));
    setPublishing(false);
    if (result.ok) {
      base.current = result.data.updated_at;
      setErrors({});
      setPublished(`Published version ${result.data.version}`);
      router.refresh();
      return result.data.version;
    }
    setErrors(result.fieldErrors ?? {});
    setSummary(result.error);
    return null;
  }

  const steps = walkNodes(def);
  const stepChoices = useMemo(
    () => stepPicks({ connected: options.connected, email: options.email, sms: options.sms, sending: options.sending, subject: def.settings.subject, agencyOwn: client.agencyOwn, ai: client.ai?.access ?? "ready" }),
    [options, def.settings.subject, client.agencyOwn, client.ai],
  );
  const stepItems: PickerItem[] = useMemo(
    () => stepChoices.map((p) => ({ id: p.choice, title: p.title, does: p.does, group: p.group, need: p.need, also: p.also, icon: <StepIcon token={p.choice.replace(/^action:/, "")} className="size-4" /> })),
    [stepChoices],
  );
  const triggerItems: PickerItem[] = useMemo(
    () => triggerPicks({ agencyOwn: client.agencyOwn }).map((p) => ({ id: p.kind, title: p.title, does: p.does, group: p.group, also: p.also, icon: <TriggerIcon kind={p.kind} className="size-4" /> })),
    [client.agencyOwn],
  );
  const whereIs = (key: string) => {
    if (key === "workflow") return null;
    const step = steps.findIndex(({ node }) => node.id === key);
    if (step >= 0) return { id: cardId(key), words: `Step ${step + 1}: ${stepLabel(steps[step]!.node)}` };
    const trigger = def.triggers.findIndex((t) => t.id === key);
    return trigger >= 0 ? { id: triggerCardId(key), words: `Trigger ${trigger + 1}` } : null;
  };
  // a summary link goes to the card on Build and opens its fields; as a modal sheet the card behind it is inert, so focus goes to the
  // panel's heading (review m2)
  const goTo = (key: string, id: string) => {
    if (tab !== "build") window.history.pushState(null, "", pathname);
    setView(def.triggers.some((t) => t.id === key) ? { kind: "trigger", id: key } : { kind: "step", id: key });
    if (wide) focusNext.current = id;
    else focusPanel.current = true;
  };
  const fixes = Object.keys(errors).length;
  const tabHref = (key: Tab) => (key === "build" ? pathname : `${pathname}?tab=${key}`);

  // the panel's content for what is open
  let panel: { label: string; body: ReactNode } | null = null;
  if (view?.kind === "step") {
    const place = findPlace(def.nodes, view.id);
    const node = place ? readList(def.nodes, place.list)[place.index] : undefined;
    if (place && node) {
      const position = steps.findIndex((entry) => entry.node.id === node.id) + 1;
      const count = readList(def.nodes, place.list).length;
      panel = {
        label: `Step ${position}: ${stepLabel(node)}`,
        body: (
          <StepPanel
            key={`${node.id}-${revision}`}
            node={node}
            position={position}
            total={steps.length}
            canUp={place.index > 0}
            canDown={place.index < count - 1}
            headingRef={panelHeading}
            onMove={(by) => builder.move(place.list, place.index, by)}
            onDelete={() => {
              const inside = stepsInside(node);
              if (inside === 0 || agreed(`Delete this step and the ${stepsWords(inside)} inside it?`)) builder.remove(place.list, place.index);
            }}
            onClose={closePanel}
          />
        ),
      };
    }
  } else if (view?.kind === "trigger") {
    const index = def.triggers.findIndex((t) => t.id === view.id);
    const trigger = def.triggers[index];
    if (trigger) {
      const label = `Trigger ${index + 1}: ${triggerSpec(trigger.kind)?.label ?? "Not available"}`;
      panel = {
        label,
        body: (
          <TriggerPanel
            key={`${trigger.id}-${revision}`}
            trigger={trigger}
            index={index}
            count={def.triggers.length}
            error={errors[trigger.id]}
            connected={options.connected}
            agencyOwn={client.agencyOwn}
            names={names}
            headingRef={panelHeading}
            onClose={closePanel}
            onChange={(next) => {
              setTriggers((triggers) => triggers.map((t, i) => (i === index ? next : t)));
              clearError(trigger.id);
            }}
            onAdd={() => {
              const added = { id: newTriggerId(), kind: "contact.created", params: {} };
              setTriggers((triggers) => [...triggers, added]);
              setView({ kind: "trigger", id: added.id });
              focusPanel.current = true;
            }}
            onRemove={() => {
              setTriggers((triggers) => triggers.filter((_, i) => i !== index));
              clearError(trigger.id);
              focusNext.current = triggerCardId(def.triggers[index === 0 ? 1 : 0]!.id);
              setView(null);
            }}
          />
        ),
      };
    }
  } else if (view?.kind === "pick") {
    const at = view;
    const items = readList(def.nodes, at.list);
    const parent = at.list.parent === null ? undefined : steps.find(({ node }) => node.id === at.list.parent)?.node;
    const before = items[at.index - 1] ?? parent;
    panel = {
      label: "Add a step",
      body: (
        <>
          <PanelHead title="Add a step" sub={at.place} headingRef={panelHeading} onClose={closePanel} />
          <Picker
            key={at.seq}
            label="Steps to add"
            items={stepItems}
            groups={STEP_GROUPS}
            often={oftenNext(before ? choiceOf(before) : "start", stepChoices).map((p) => stepItems.find((item) => item.id === p.choice)!)}
            placeholder="Search, like “text”, “tag” or “wait”"
            onPick={(choice) => builder.insert(at.list, at.index, newStep(choice, steps[0]?.node.id ?? null))}
          />
        </>
      ),
    };
  } else if (view?.kind === "choose") {
    const id = view.id;
    panel = {
      label: "What starts this workflow?",
      body: (
        <>
          <PanelHead title="What starts this workflow?" sub="Pick one. You add the steps next." headingRef={panelHeading} onClose={closePanel} />
          <Picker
            label="What can start it"
            items={triggerItems}
            groups={TRIGGER_GROUPS}
            placeholder="Search, like “stage” or “reply”"
            onPick={(kind) => {
              // a blank draft still named after "You start it" takes the name of what now starts it (95-3 review m8)
              const before = def.triggers.find((t) => t.id === id)?.kind;
              if (before && name.trim() === triggerWorkflowName(before)) setName(triggerWorkflowName(kind));
              setTriggers((triggers) =>
                triggers.map((t) => (t.id === id ? { id, kind, params: newTriggerParams(kind), ...(triggerSpec(kind)?.subjects.includes("contact") && t.filter ? { filter: t.filter } : {}) } : t)),
              );
              clearError(id);
              setChose(true);
              setView({ kind: "trigger", id });
              focusPanel.current = true;
            }}
          />
        </>
      ),
    };
  } else if (view?.kind === "test") {
    panel = {
      label: "Test with a contact",
      body: (
        <>
          <PanelHead icon={<Play className="size-4" />} title="Test with a contact" sub="Nothing is sent or changed" headingRef={panelHeading} onClose={closePanel} />
          <div className="px-5 py-5">
            <TestRunPanel clientId={clientId} workflowId={workflow.id} enqueue={enqueue} plain onResult={(result) => setTested({ result, def })} />
          </div>
        </>
      ),
    };
  } else if (view?.kind === "bulk") {
    panel = {
      label: "Add contacts",
      body: (
        <>
          <PanelHead title="Add contacts" sub="Start this workflow for many contacts" headingRef={panelHeading} onClose={closePanel} />
          <div className="px-5 py-5">
            <BulkAdd workflowId={workflow.id} lists={data.bulk.lists} startable={data.bulk.startable} canManage={canManage} zone={client.timezone} plain />
          </div>
        </>
      ),
    };
  }

  return (
    <BuilderContext value={builder}>
      <div className="flex min-w-0 flex-col max-md:pb-20">
        <BuilderHeader
          headRef={head}
          clientId={clientId}
          data={data}
          name={name}
          setName={setName}
          changed={live !== null && !sameDefinition(def, live)}
          upToDate={live !== null && sameDefinition(def, live)}
          status={message}
          statusError={status === "error"}
          canRetry={canRetry}
          retry={retry}
          saved={saved}
          publishing={publishing}
          published={published}
          fixes={fixes}
          onFixes={() => summaryRef.current?.focus()}
          onPublish={publish}
          missing={missing}
          setPublished={setPublished}
          onTest={() => {
            setView({ kind: "test" });
            focusPanel.current = true;
          }}
          onBulk={() => {
            setView({ kind: "bulk" });
            focusPanel.current = true;
          }}
          enqueue={enqueue}
          tab={tab}
          tabHref={tabHref}
        />

        <div ref={summaryRef} tabIndex={-1} className="outline-offset-2 empty:hidden">
          {summary && (
            <div role="alert" className="mt-5 flex flex-col gap-1 rounded-lg border border-destructive/30 bg-destructive-soft px-4 py-3 text-sm text-destructive">
              <p className="flex items-start gap-1.5 font-medium">
                <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                {summary}
              </p>
              <ul className="flex list-disc flex-col gap-1 pl-10">
                {Object.entries(errors).map(([key, text]) => {
                  const where = whereIs(key);
                  return (
                    <li key={key} className="[overflow-wrap:anywhere]">
                      {where ? (
                        <a
                          href={`#${where.id}`}
                          className="font-medium underline underline-offset-4"
                          onClick={(event) => {
                            event.preventDefault();
                            goTo(key, where.id);
                          }}
                        >
                          {where.words}
                        </a>
                      ) : (
                        "The workflow"
                      )}
                      : {text}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
        <p aria-live="polite" className="sr-only">
          {announcement}
        </p>

        {tab === "build" && (
          <div
            className="flow-canvas -mx-4 -mb-10 min-h-[calc(100dvh-14rem)] md:-mx-8"
            data-panel={panel && wide ? "" : undefined}
          >
            <div className="flex min-w-0 flex-col gap-6 px-4 pt-8 pb-16 md:px-8">
              {added && (
                <p className="mx-auto flex w-full max-w-[44rem] items-start gap-2 rounded-lg border border-info/30 bg-info-soft px-4 py-3 text-sm">
                  <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />
                  <span>
                    <b className="font-semibold">Added as a draft.</b> Read it, test it, then publish. Nothing runs until it is switched on.
                  </span>
                </p>
              )}
              {overlay && tested && (
                <section aria-label="Test result" className="mx-auto flex w-full max-w-[44rem] flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-info/30 bg-info-soft px-4 py-3 text-sm">
                  <Play aria-hidden="true" className="size-4 shrink-0 text-info" />
                  <p className="min-w-0 flex-1 basis-56 [overflow-wrap:anywhere]">
                    <b className="font-semibold">Test with {tested.result.name}.</b> Each step says what it would do. Nothing was sent or changed.
                  </p>
                  <AppLink href={`/clients/${clientId}/workflows/${workflow.id}/runs?run=${tested.result.run}#timeline`} className="font-medium">
                    Open in run log
                  </AppLink>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setTested(null);
                      // the button goes with the strip: focus goes to where a new test starts (95-3 review m3)
                      requestAnimationFrame(() => document.getElementById("builder-test")?.focus());
                    }}
                  >
                    Clear the test
                  </Button>
                </section>
              )}
              <div className="flow">
                <CardError id="workflow-error" message={errors.workflow} />
                <TriggerCard />
                <FlowList key={revision} list={{ parent: null, slot: "nodes" } satisfies ListRef} nodes={def.nodes} label="Steps" />
                {def.nodes.length === 0 && <p className="flow-hint">Add the first step. Most businesses start with a text.</p>}
                <span aria-hidden="true" className="flow-line" />
                <EndMarker />
              </div>
            </div>
            {panel && (
              <SidePanel label={panel.label} wide={wide} onClose={closePanel}>
                {panel.body}
              </SidePanel>
            )}
          </div>
        )}

        {tab === "settings" && (
          <SettingsTab
            key={revision}
            def={def}
            fromAddress={options.fromAddress}
            setSettings={setSettings}
            setDef={setDef}
          />
        )}

        {tab === "versions" && (
          <div className="mt-6 max-w-3xl">
            <Versions
              data={data}
              saved={saved}
              enqueue={enqueue}
              onRestored={(draft) => {
                const restored = parseDefinition(draft, "draft");
                if (!restored.ok) return window.location.reload();
                setDef(restored.def);
                setRevision((r) => r + 1);
                setErrors({});
                setSummary(null);
                setView(null);
              }}
              onStamp={(stamp) => {
                base.current = stamp;
              }}
            />
          </div>
        )}
      </div>
    </BuilderContext>
  );
}

// The sticky header (Task 95e): "← Workflows", the name with Rename, the status chip, the save state, what publishing said, and the
// actions. Test and Publish move to a bar pinned to the bottom of a phone screen. Owners and admins see Publish and the switch; staff edit
// the draft and test it. The switch of a workflow never published cannot be pressed, and says why.
function BuilderHeader({
  headRef, clientId, data, name, setName, changed, upToDate, status, statusError, canRetry, retry, saved, publishing, published, fixes, onFixes, onPublish, missing, setPublished, onTest, onBulk, enqueue,
  tab, tabHref,
}: {
  headRef: RefObject<HTMLDivElement | null>;
  clientId: number;
  data: Data;
  name: string;
  setName: (name: string) => void;
  changed: boolean;
  upToDate: boolean; // the draft is the live version: publishing would make the same version again (Task 92-10b, C103)
  status: string;
  statusError: boolean;
  canRetry: boolean;
  retry: () => void;
  saved: boolean;
  publishing: boolean;
  published: string;
  fixes: number;
  onFixes: () => void;
  onPublish: () => Promise<number | null>;
  missing: string[];
  setPublished: (words: string) => void;
  onTest: () => void;
  onBulk: () => void;
  enqueue: <R>(task: () => Promise<R>) => Promise<R>;
  tab: Tab;
  tabHref: (key: Tab) => string;
}) {
  const router = useRouter();
  const ids = useId();
  const { workflow, canManage } = data;
  const [renaming, setRenaming] = useState(false);
  // a switch the server has not confirmed yet, until fresh data arrives
  const [on, setOn] = useState(workflow.enabled);
  const [shown, setShown] = useState(workflow.enabled);
  if (workflow.enabled !== shown) {
    setShown(workflow.enabled);
    setOn(workflow.enabled);
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const turnOn = useRef<HTMLDialogElement>(null);
  const publishDialog = useRef<HTMLDialogElement>(null);
  const publishTitle = useId();
  const remove = useRef<HTMLDialogElement>(null);
  const renameButton = useRef<HTMLButtonElement>(null);
  const draft = workflow.currentVersion === null;
  const title = name.trim() || "Untitled workflow";
  const chip = statusOf(workflow.currentVersion, on, changed);

  // null once it is switched; else what stopped it
  async function turn(enabled: boolean): Promise<string | null> {
    setBusy(true);
    setError(null);
    setSaid("");
    const result = await setWorkflowEnabled({ id: workflow.id, enabled }).catch(offline);
    setBusy(false);
    if (!result.ok) {
      if (enabled) setError(result.error);
      else setSaid(`It is still on: ${result.error}`);
      return result.error;
    }
    setOn(enabled);
    router.refresh();
    return null;
  }
  async function copy() {
    setBusy(true);
    setSaid("");
    const result = await enqueue(() => duplicateWorkflow({ id: workflow.id })).catch(offline);
    if (result.ok) return router.push(`/clients/${clientId}/workflows/${result.data.id}`); // leaving: the header stays busy
    setBusy(false);
    setSaid(`It was not copied: ${result.error}`);
  }
  async function destroy() {
    setBusy(true);
    setError(null);
    const result = await enqueue(() => deleteWorkflow({ id: workflow.id })).catch(offline);
    if (result.ok) return router.push(`/clients/${clientId}/workflows?status=deleted`);
    setBusy(false);
    setError(result.error);
  }
  const finishRename = () => {
    setRenaming(false);
    requestAnimationFrame(() => renameButton.current?.focus());
  };
  const nextVersion = (data.versions[0]?.version ?? 0) + 1;
  // the dialog closes at once; a refusal shows on the cards and in the summary, as before (publish), and a switch that could not go on says why
  async function publishAnd(switchOn: boolean) {
    publishDialog.current?.close();
    const version = await onPublish();
    if (version === null || !switchOn) return;
    const refused = await turn(true);
    if (refused === null) setPublished(`Published version ${version} and switched it on`);
    else {
      setSaid(`Published version ${version}, but it was not switched on: ${refused}`);
      setError(null); // said in the header; the next Turn on or Delete question starts clean (95-3 review m2)
    }
  }

  return (
    <div ref={headRef} data-builder-head className="sticky top-0 z-20 -mx-4 border-b bg-card px-4 pt-3 md:-mx-8 md:px-8">
      <BackLink href={`/clients/${clientId}/workflows`} label="Workflows" />
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 pt-1 pb-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1.5 max-md:basis-full">
          <span className="flex min-w-0 items-start gap-1.5">
          <h1 className={renaming ? "sr-only" : "font-heading text-2xl leading-8 font-medium tracking-[-0.01em] [overflow-wrap:anywhere]"}>{title}</h1>
          {renaming ? (
            <form
              method="post"
              className="flex items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                finishRename();
              }}
            >
              <TextField
                id="workflow-name"
                label="Workflow name"
                autoComplete="off"
                autoFocus
                maxLength={120}
                value={name}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => event.key === "Escape" && finishRename()}
              />
              <Button type="submit" variant="outline">
                Done
              </Button>
            </form>
          ) : (
            <Button ref={renameButton} type="button" variant="ghost" size="icon-sm" className="mt-0.5 text-muted-foreground" aria-label="Rename the workflow" title="Rename the workflow" onClick={() => setRenaming(true)}>
              <Pencil aria-hidden="true" />
            </Button>
          )}
          </span>
          <span className="flex basis-full items-center gap-2.5 md:basis-auto">
            <Chip tone={chip.tone} dot>
              {chip.words}
            </Chip>
            <span role="status" aria-live="polite" className={`inline-flex min-h-5 items-center gap-1 text-[0.8125rem] ${statusError ? "text-destructive" : "text-muted-foreground"}`}>
              {saved && <Check aria-hidden="true" className="size-3.5" />}
              {status}
            </span>
            {canRetry && (
              <Button type="button" variant="outline" size="sm" onClick={retry}>
                Try again
              </Button>
            )}
            <span aria-live="polite" className="text-[0.8125rem] font-medium">
              {published}
            </span>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {fixes > 0 && (
            <Button type="button" variant="outline" className="border-destructive/40 text-destructive hover:text-destructive" onClick={onFixes}>
              <CircleAlert aria-hidden="true" />
              {fixes === 1 ? "1 thing to fix" : `${fixes} things to fix`}
            </Button>
          )}
          {/* Test and Publish: in the header, and on a phone in a bar pinned to the bottom (the page keeps room for it) */}
          <div
            data-pinned-bar
            className="flex gap-2 max-md:flex-wrap max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-30 max-md:border-t max-md:bg-card max-md:px-4 max-md:py-3 max-md:shadow-[0_-6px_16px_-8px_oklch(0.205_0.032_262/0.15)] max-md:[&>button]:h-11 max-md:[&>button]:flex-1"
          >
            <Button id="builder-test" type="button" variant="outline" onClick={onTest}>
              <Play aria-hidden="true" />
              Test with a contact
            </Button>
            {canManage && (
              // focusableWhenDisabled: a keyboard or screen-reader user reaches Publish and hears why it does nothing (aria-describedby on the
              // line beside it, which a phone shows too: there is no hover); Task 92-10b fix round 1, M1 (C103)
              <>
                <Button
                  type="button"
                  focusableWhenDisabled
                  className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
                  disabled={!saved || publishing || upToDate}
                  aria-describedby={upToDate ? `${ids}-same` : undefined}
                  onClick={() => publishDialog.current?.showModal()}
                >
                  Publish
                </Button>
                {upToDate && (
                  <span id={`${ids}-same`} className="self-center text-[0.8125rem] text-muted-foreground max-md:basis-full max-md:text-center">
                    Nothing to publish: no changes since version {workflow.currentVersion}
                  </span>
                )}
              </>
            )}
          </div>
          {canManage && (
            <span className="flex items-center gap-2 md:border-l md:pl-3" title={draft ? "Publish first to switch it on" : undefined}>
              <Switch
                name={title}
                on={on}
                busy={busy}
                locked={draft}
                describedBy={draft ? `${ids}-why` : undefined}
                onClick={() => {
                  if (on) return void turn(false);
                  setError(null);
                  turnOn.current?.showModal();
                }}
              />
              {draft && (
                <span id={`${ids}-why`} className="sr-only">
                  Publish first to switch it on
                </span>
              )}
            </span>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger id="builder-more" aria-label="More for this workflow" title="More" className={buttonVariants({ variant: "ghost", size: "icon" })}>
              <EllipsisVertical aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              {canManage && (
                <DropdownMenuItem disabled={busy} onClick={() => void copy()}>
                  Duplicate
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={onBulk}>Add contacts</DropdownMenuItem>
              {canManage && !on && (
                <DropdownMenuItem
                  variant="destructive"
                  disabled={busy}
                  onClick={() => {
                    setError(null);
                    remove.current?.showModal();
                  }}
                >
                  Delete
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {said && (
        <p role="alert" className="pb-2 text-sm text-destructive [overflow-wrap:anywhere]">
          {said}
        </p>
      )}
      <nav aria-label="Workflow" className="-mb-px flex gap-5 overflow-x-auto">
        {[...TABS.slice(0, 2), null, TABS[2]].map((entry) =>
          entry === null ? (
            <AppLink key="runs" href={`/clients/${clientId}/workflows/${workflow.id}/runs`} className="tab-link shrink-0 font-medium no-underline">
              Run log
            </AppLink>
          ) : (
            <a
              key={entry[0]}
              href={tabHref(entry[0])}
              data-stay
              aria-current={tab === entry[0] ? "page" : undefined}
              className="tab-link shrink-0 font-medium"
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                event.preventDefault();
                window.history.pushState(null, "", tabHref(entry[0]));
                // the versions and the running contacts are the server's: read them again (a publish a moment ago, or someone else's)
                if (entry[0] === "versions") router.refresh();
              }}
            >
              {entry[1]}
            </a>
          ),
        )}
      </nav>
      {/* Task 95k: publishing asks once, says what is still to set up, and for a workflow that is off offers to switch it on with it */}
      {canManage && (
        <dialog
          ref={publishDialog}
          aria-labelledby={publishTitle}
          className="m-auto w-full max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
        >
          <h2 id={publishTitle} className="section-title">
            Publish version {nextVersion}?
          </h2>
          <div className="mt-2 flex flex-col gap-3 text-sm">
            <p>
              {on
                ? "New runs use it at once. Contacts already in it stay on their version until you move them (Versions)."
                : "It becomes the version that runs. Nothing is sent until the workflow is switched on."}
            </p>
            {!on && <p>Switched on, it will send real messages to customers who match.</p>}
            {missing.length > 0 && (
              <div className="flex flex-col gap-1.5 rounded-md border border-warning/30 bg-warning-soft px-3 py-2.5">
                <p className="font-medium text-warning">Still to set up</p>
                <ul aria-label="Still to set up" className="flex list-disc flex-col gap-0.5 pl-5">
                  {missing.map((need) => (
                    <li key={need}>{need}</li>
                  ))}
                </ul>
                <p className="text-muted-foreground">You can publish now. Until then those steps cannot send; each line says what happens instead.</p>
              </div>
            )}
          </div>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" disabled={publishing || busy} onClick={() => publishDialog.current?.close()}>
              Cancel
            </Button>
            {on ? (
              <Button type="button" disabled={publishing || busy} onClick={() => void publishAnd(false)}>
                Publish
              </Button>
            ) : (
              <>
                <Button type="button" variant="outline" disabled={publishing || busy} onClick={() => void publishAnd(false)}>
                  Publish only
                </Button>
                <Button type="button" disabled={publishing || busy} onClick={() => void publishAnd(true)}>
                  Publish and switch on
                </Button>
              </>
            )}
          </div>
        </dialog>
      )}
      {canManage && (
        <ConfirmDialog
          dialogRef={turnOn}
          title={`Turn on ${title}?`}
          confirmLabel="Turn on"
          busy={busy}
          error={error}
          onConfirm={async () => {
            if ((await turn(true)) === null) turnOn.current?.close();
          }}
        >
          <p>It will send real messages to customers who match.</p>
        </ConfirmDialog>
      )}
      {canManage && (
        <ConfirmDialog dialogRef={remove} title={`Delete ${title}?`} confirmLabel="Delete" busy={busy} error={error} onConfirm={() => void destroy()}>
          <p>You can restore it from Deleted for 90 days. Contacts still in it are removed.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

// The Settings tab (Task 95e): today's settings, grouped by what they decide.
function SettingsTab({
  def, fromAddress, setSettings, setDef,
}: {
  def: WorkflowDefinition;
  fromAddress: string | null;
  setSettings: (patch: Partial<WorkflowDefinition["settings"]>) => void;
  setDef: (change: (current: WorkflowDefinition) => WorkflowDefinition) => void;
}) {
  return (
    <section aria-labelledby="settings-title" className="mt-6 flex max-w-2xl min-w-0 flex-col gap-6">
      <h2 id="settings-title" className="sr-only">
        Settings
      </h2>
      <div className="card flex min-w-0 flex-col gap-4 p-5">
        <h3 className="section-title">Who it runs for</h3>
        <SelectField id="settings-subject" label="Who it runs for" value={def.settings.subject} onChange={(event) => setSettings({ subject: event.target.value as WorkflowDefinition["settings"]["subject"] })}>
          {SUBJECT_TYPES.map((subject) => <option key={subject} value={subject}>{SUBJECT_WORDS[subject]}</option>)}
        </SelectField>
        <SelectField
          id="settings-reentry"
          label="Runs again"
          hint="Whether someone can go through it again, and when."
          value={def.settings.reentry}
          onChange={(event) => setSettings({ reentry: event.target.value as WorkflowDefinition["settings"]["reentry"] })}
        >
          {Object.entries(REENTRY_WORDS).map(([value, words]) => <option key={value} value={value}>{words}</option>)}
        </SelectField>
      </div>
      <div className="card flex min-w-0 flex-col gap-4 p-5">
        <h3 className="section-title">When it sends</h3>
        {/* Task 74, GoHighLevel's workflow time zone: the zone a wait on a day and time follows (Task 81's send window will too) */}
        <SelectField
          id="settings-timezone"
          label="Days and hours follow"
          hint="For waits until a day of the week or month, and the sending hours."
          value={def.settings.timezone ?? "contact"}
          onChange={(event) => setSettings({ timezone: event.target.value as NonNullable<WorkflowDefinition["settings"]["timezone"]> })}
        >
          <option value="contact">The contact&apos;s time zone (the business&apos;s when unknown)</option>
          <option value="business">The business&apos;s time zone</option>
        </SelectField>
        <SendingFields
          settings={def.settings}
          fromAddress={fromAddress}
          onChange={(patch) =>
            setDef((current) => {
              // a setting set to undefined is left out of the draft
              const next: Record<string, unknown> = { ...current.settings, ...patch };
              for (const key of Object.keys(patch)) if (next[key] === undefined) delete next[key];
              return { ...current, settings: next as WorkflowDefinition["settings"] };
            })
          }
        />
      </div>
      <div className="card flex min-w-0 flex-col gap-3 p-5">
        <h3 className="section-title">When it stops</h3>
        <label className="flex min-h-6 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" checked={def.settings.stop_on_reply} onChange={(event) => setSettings({ stop_on_reply: event.target.checked })} />
          Stop when they reply
        </label>
        <label className="flex min-h-6 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" checked={def.settings.pause_on_closed_days} onChange={(event) => setSettings({ pause_on_closed_days: event.target.checked })} />
          Pause on closed days
        </label>
      </div>
    </section>
  );
}

// A trigger in the side panel: what starts it, its values, "Only for contacts who…", and adding or removing triggers.
function TriggerPanel({
  trigger, index, count, error, connected, agencyOwn, names, headingRef, onChange, onAdd, onRemove, onClose,
}: {
  trigger: WorkflowTrigger;
  index: number;
  count: number;
  error: string | undefined;
  connected: string[];
  agencyOwn: boolean;
  names: DescribeNames;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onChange: (trigger: WorkflowTrigger) => void;
  onAdd: () => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const spec = triggerSpec(trigger.kind);
  const params = paramsOf(trigger.params);
  // the trigger read back as one sentence, in the client's own names (as a step card reads back its step)
  const sentence = spec?.describe(trigger.params, names);
  const id = trigger.id;
  return (
    <>
      <PanelHead
        icon={<TriggerIcon kind={trigger.kind} className="size-4" />}
        title={`Trigger ${index + 1}: ${spec?.label ?? "Not available"}`}
        sub={count > 1 ? `Any of ${count} triggers starts it` : "What starts this workflow"}
        headingRef={headingRef}
        onClose={onClose}
      />
      <div className="flex min-w-0 flex-col gap-4 px-5 py-5">
        <CardError id={`${id}-error`} message={error} />
        <SelectField
          id={`${id}-kind`}
          label="Starts when"
          value={trigger.kind}
          onChange={(event) => {
            const kind = event.target.value;
            const forContacts = triggerSpec(kind)?.subjects.includes("contact");
            onChange({ id, kind, params: kind === "schedule" ? { daily_at: "09:00" } : {}, ...(forContacts && trigger.filter ? { filter: trigger.filter } : {}) });
          }}
        >
          {!spec && <option value={trigger.kind}>Not available</option>}
          {/* the agency's billing trigger only in the agency's own client (95-1 review M4), unless it is the one chosen */}
          {listTriggers().filter((t) => agencyOwn || !AGENCY_ONLY.has(t.kind) || t.kind === trigger.kind).map((t) => (
            <option key={t.kind} value={t.kind}>
              {t.label}
              {t.connector !== "core" && !connected.includes(t.connector) ? ` ${CONNECTOR_SUFFIX[t.connector]}` : ""}
            </option>
          ))}
        </SelectField>
        {spec && sentence !== spec.label && <p className="text-sm break-words">{sentence}</p>}
        {spec?.help && <p className="text-sm text-muted-foreground">{spec.help}</p>}
        {trigger.kind === "schedule" ? (
          <ScheduleFields id={id} params={params} onChange={(next) => onChange({ ...trigger, params: next })} />
        ) : (
          spec && <ParamFields id={id} fields={spec.fields} params={params} where="trigger" onChange={(next) => onChange({ ...trigger, params: next })} />
        )}
        {spec?.subjects.includes("contact") && (
          <FilterRows id={`${id}-filter`} legend="Only for contacts who…" filter={trigger.filter} trigger={trigger.kind} onChange={(filter) => onChange(withFilter(trigger, filter))} />
        )}
      </div>
      <div className="sticky bottom-0 mt-auto flex flex-wrap items-center justify-between gap-2 border-t bg-card px-5 py-3.5">
        {count < 10 ? (
          <Button type="button" variant="outline" size="sm" onClick={onAdd}>
            Add another trigger
          </Button>
        ) : (
          <span />
        )}
        {count > 1 && (
          <Button type="button" variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={onRemove}>
            Remove this trigger<span className="sr-only"> (trigger {index + 1})</span>
          </Button>
        )}
      </div>
    </>
  );
}

const withFilter = (trigger: WorkflowTrigger, filter: WorkflowTrigger["filter"]): WorkflowTrigger => {
  const next = { ...trigger };
  if (filter) next.filter = filter;
  else delete next.filter;
  return next;
};

// The workflow's sending hours and email's default sender (Task 81). Weekdays 9 to 5 is five ticks and two times; no day ticked is no
// window. What is typed stays on screen, and only a whole window (a day, an end after its start) or a valid name and address reach the
// draft, so an edit in progress never fails a save. The days run Monday to Sunday on screen; Sunday is 0 in the draft.
const WEEK = [1, 2, 3, 4, 5, 6, 0];
type Settings = WorkflowDefinition["settings"];
function SendingFields({ settings, fromAddress, onChange }: { settings: Settings; fromAddress: string | null; onChange: (patch: Partial<Settings>) => void }) {
  const [days, setDays] = useState(settings.send_window?.weekdays ?? []);
  const [start, setStart] = useState(settings.send_window?.start ?? "09:00");
  const [end, setEnd] = useState(settings.send_window?.end ?? "17:00");
  const [fromName, setFromName] = useState(settings.sender?.from_name ?? "");
  const [replyTo, setReplyTo] = useState(settings.sender?.reply_to ?? "");
  const [replyLeft, setReplyLeft] = useState(false); // the address is checked once the field is left, not while it is typed
  const times = TIME_OF_DAY.test(start) && TIME_OF_DAY.test(end);
  // said only once a day is ticked: no day is no window, whatever the times say (review M5)
  const timeError = !days.length ? null : !times ? "Choose a start and an end time." : end <= start ? "Choose an end time after the start time." : null;
  const applyWindow = (next: { days?: number[]; start?: string; end?: string }) => {
    const w = { weekdays: next.days ?? days, start: next.start ?? start, end: next.end ?? end };
    if (!w.weekdays.length) return onChange({ send_window: undefined });
    if (TIME_OF_DAY.test(w.start) && TIME_OF_DAY.test(w.end) && w.end > w.start) onChange({ send_window: { ...w, weekdays: [...w.weekdays].sort((a, b) => a - b) } });
  };
  const nameCheck = FROM_NAME.safeParse(fromName);
  const nameError = fromName === "" || nameCheck.success ? null : (nameCheck.error.issues[0]?.message ?? null);
  const replyError = replyTo === "" || REPLY_TO.safeParse(replyTo).success ? null : "Enter one email address.";
  const sender = (next: { name?: string; reply?: string }) => {
    const name = next.name ?? fromName;
    const reply = next.reply ?? replyTo;
    const out: NonNullable<Settings["sender"]> = {};
    // a value that does not read yet keeps the one saved before
    if (name !== "") out.from_name = FROM_NAME.safeParse(name).success ? name : settings.sender?.from_name;
    if (reply !== "") out.reply_to = REPLY_TO.safeParse(reply).success ? reply : settings.sender?.reply_to;
    if (out.from_name === undefined) delete out.from_name;
    if (out.reply_to === undefined) delete out.reply_to;
    onChange({ sender: Object.keys(out).length ? out : undefined });
  };
  const saved = settings.send_window;
  return (
    <>
      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="text-sm font-medium">Send only on these days and hours</legend>
        <p className="text-sm text-muted-foreground">Texts and emails wait for these hours. Quiet hours still apply. Other steps run at any time.</p>
        <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
          {WEEK.map((day) => (
            <label key={day} className="flex min-h-6 items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4"
                checked={days.includes(day)}
                onChange={(event) => {
                  const next = event.target.checked ? [...days, day] : days.filter((d) => d !== day);
                  setDays(next);
                  applyWindow({ days: next });
                }}
              />
              {WEEKDAYS[day]}
            </label>
          ))}
        </div>
        <div className="flex flex-wrap gap-4">
          <TextField id="settings-window-start" label="Start time" type="time" value={start} onChange={(event) => (setStart(event.target.value), applyWindow({ start: event.target.value }))} />
          <TextField id="settings-window-end" label="End time" type="time" value={end} error={timeError} onChange={(event) => (setEnd(event.target.value), applyWindow({ end: event.target.value }))} />
        </div>
        <p className="text-sm break-words">{saved ? `Sends ${windowWords(saved)}` : "Sends on any day and at any hour quiet hours allow."}</p>
      </fieldset>
      <TextField
        id="settings-from-name"
        label="From name"
        autoComplete="off"
        maxLength={60}
        hint={fromAddress ? `Sends from ${fromAddress}. Leave it empty to show the address alone.` : "Sends from the connected email address. Leave it empty to show the address alone."}
        value={fromName}
        error={nameError}
        onChange={(event) => (setFromName(event.target.value), sender({ name: event.target.value }))}
      />
      <TextField
        id="settings-reply-to"
        label="Replies go to"
        type="email"
        autoComplete="off"
        hint="Leave it empty for replies to come back to the sending address."
        value={replyTo}
        error={replyLeft ? replyError : null}
        onBlur={() => setReplyLeft(true)}
        onChange={(event) => (setReplyTo(event.target.value), sender({ reply: event.target.value }))}
      />
    </>
  );
}

// A schedule repeats every day at a time, or every month on a day (1 to 28) at a time: the two shapes its params allow, never both.
function ScheduleFields({ id, params, onChange }: { id: string; params: Record<string, unknown>; onChange: (params: Record<string, unknown>) => void }) {
  const monthly = "monthly_day" in params;
  const time = (key: string) => (typeof params[key] === "string" ? (params[key] as string) : "");
  return (
    <>
      <SelectField
        id={`${id}-repeats`}
        label="Repeats"
        value={monthly ? "month" : "day"}
        onChange={(event) => onChange(event.target.value === "month" ? { monthly_day: 1, at: time("daily_at") || "09:00" } : { daily_at: time("at") || "09:00" })}
      >
        <option value="day">Every day</option>
        <option value="month">Every month</option>
      </SelectField>
      {monthly && (
        <NumberField
          id={`${id}-day`}
          label="On day (1 to 28)"
          value={typeof params.monthly_day === "number" ? params.monthly_day : undefined}
          min={1}
          max={28}
          onChange={(day) => day !== undefined && onChange({ ...params, monthly_day: day })}
        />
      )}
      <TextField
        id={`${id}-time`}
        label="At"
        type="time"
        hint="In the client's time zone."
        value={time(monthly ? "at" : "daily_at")}
        onChange={(event) => onChange({ ...params, [monthly ? "at" : "daily_at"]: event.target.value })}
      />
    </>
  );
}

// The published versions, newest first: any one can be restored into the draft. Owners and admins move the live runs still on an older
// version to the current one (a count first, then one confirmation).
function Versions({
  data, saved, enqueue = (task) => task(), onRestored, onStamp,
}: {
  data: Data;
  saved: boolean;
  enqueue?: <R>(task: () => Promise<R>) => Promise<R>;
  onRestored: (draft: unknown, version: number) => void;
  onStamp?: (stamp: string) => void;
}) {
  const router = useRouter();
  const { workflow, versions, canManage, olderRuns } = data;
  const restoreDialog = useRef<HTMLDialogElement>(null);
  const moveDialog = useRef<HTMLDialogElement>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  async function run<T>(call: () => Promise<{ ok: true; data: T } | { ok: false; error: string }>): Promise<T | null> {
    setBusy(true);
    setError(null);
    const result = await enqueue(call).catch(() => ({ ok: false as const, error: OFFLINE }));
    setBusy(false);
    if (result.ok) return result.data;
    setError(result.error);
    return null;
  }

  return (
    <section aria-labelledby="versions-title" className="card flex min-w-0 flex-col gap-3 p-5">
      <h2 id="versions-title" className="section-title">Versions</h2>
      {versions.length === 0 ? (
        <p className="meta">Not published yet.</p>
      ) : (
        <ul className="flex flex-col divide-y">
          {versions.map((v) => (
            <li key={v.version} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                Version {v.version}
                {v.version === workflow.currentVersion ? " (live)" : ""}, published {v.publishedAt}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!saved}
                onClick={() => {
                  setChosen(v.version);
                  setError(null);
                  restoreDialog.current?.showModal();
                }}
              >
                Restore into the draft<span className="sr-only"> (version {v.version})</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      {canManage && olderRuns > 0 && workflow.currentVersion !== null && (
        <div>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setError(null);
              moveDialog.current?.showModal();
            }}
          >
            Move {olderRuns} running {olderRuns === 1 ? "contact" : "contacts"} to this version
          </Button>
        </div>
      )}
      <p aria-live="polite" className="min-h-5 text-sm">{notice}</p>
      <ConfirmDialog
        dialogRef={restoreDialog}
        title={`Restore version ${chosen ?? ""} into the draft?`}
        confirmLabel="Restore"
        busy={busy}
        error={error}
        onConfirm={async () => {
          if (chosen === null) return;
          const restored = await run(() => restoreWorkflowVersion({ id: workflow.id, version: chosen }));
          if (!restored) return;
          onStamp?.(restored.updated_at);
          restoreDialog.current?.close();
          setNotice(`Version ${chosen} is in the draft now.`);
          onRestored(restored.draft, chosen);
        }}
      >
        <p>The draft&apos;s steps and triggers are replaced by that version&apos;s. Nothing changes for running contacts until you publish.</p>
      </ConfirmDialog>
      <ConfirmDialog
        dialogRef={moveDialog}
        title={`Move ${olderRuns} running ${olderRuns === 1 ? "contact" : "contacts"} to version ${workflow.currentVersion ?? ""}?`}
        confirmLabel="Move them"
        busy={busy}
        error={error}
        onConfirm={async () => {
          const moved = await run(() => moveRunsToCurrent({ id: workflow.id, apply: true }));
          if (!moved) return;
          moveDialog.current?.close();
          setNotice(`Moved ${moved.runs} running ${moved.runs === 1 ? "contact" : "contacts"} to version ${workflow.currentVersion}.`);
          router.refresh();
        }}
      >
        <p>They go on from the step they are at. Contacts at a step the new version no longer has stay where they are.</p>
      </ConfirmDialog>
    </section>
  );
}
