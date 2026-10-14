"use client";

import { Info } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { BulkAdd } from "@/components/bulk-add";
import {
  addButtonId, type Builder, BuilderContext, CardError, cardId, CONNECTOR_SUFFIX, editList, editNode, FilterRows, type ListRef, moveId, NumberField, ParamFields, paramsOf, readList, StepList,
} from "@/components/step-card";
import { TestRunPanel } from "@/components/test-run";
import { SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useAutoSave } from "@/components/use-auto-save";
import { ConfirmDialog } from "@/components/workflow-list";
import { moveRunsToCurrent, publishWorkflow, restoreWorkflowVersion, saveWorkflowDraft } from "@/lib/actions/workflows";
import { FROM_NAME, listTriggers, REPLY_TO, triggerSpec } from "@/lib/automation/catalog";
import { fitSubject, newTriggerId, parseDefinition, TIME_OF_DAY, type WorkflowDefinition, type WorkflowNode, type WorkflowTrigger, walkNodes } from "@/lib/automation/definition";
import { stepLabel, WEEKDAYS, windowWords } from "@/lib/automation/describe";
import type { loadWorkflow } from "@/lib/automation/load";
import { type DescribeNames, describeNames, SUBJECT_TYPES } from "@/lib/automation/registry";

// The workflow builder (engine Task 13): the name, the triggers ("Starts when any of these happens"), the steps as a list of cards, the
// settings, publishing and the versions. Every change saves itself (useAutoSave); the status sits at the top right. Publishing is for
// owners and admins; its problems show as sentences on the cards they belong to, with a summary that takes focus.

type Data = Awaited<ReturnType<typeof loadWorkflow>>;

const OFFLINE = "Could not reach the server. Check your connection and try again.";
const SUBJECT_WORDS = { contact: "Contacts", opportunity: "Deals", invoice: "Invoices", appointment: "Appointments", client: "The whole business", review: "Reviews" } as const;
const REENTRY_WORDS = { never: "Never", after_end: "After the last run ends", queue: "Queue one" } as const;
const triggerCardId = (id: string) => `trigger-${id}`;

// `added`: it was just added from a ready-made workflow (the start page, Task 95c); the page says it is a draft and what to do next.
export function WorkflowBuilder({ clientId, data, added = false }: { clientId: number; data: Data; added?: boolean }) {
  const [parsed] = useState(() => parseDefinition(data.workflow.draft, "draft"));
  if (!parsed.ok)
    return (
      <div className="flex flex-col gap-4">
        <h1 className="page-title [overflow-wrap:anywhere]">{data.workflow.name}</h1>
        <p>This workflow&apos;s draft cannot be read. Restore a published version below to edit it again.</p>
        <Versions data={data} saved onRestored={() => window.location.reload()} />
      </div>
    );
  return <Editor clientId={clientId} data={data} initial={parsed.def} added={added} />;
}

function Editor({ clientId, data, initial, added }: { clientId: number; data: Data; initial: WorkflowDefinition; added: boolean }) {
  const router = useRouter();
  const { workflow, canManage, options, counts, splits, client } = data;
  const names = useMemo(() => describeNames(options.fields, options.workflows, options.pipelines, options.templates), [options]);
  const [name, setName] = useState(workflow.name);
  const [def, setDef] = useState(initial);
  const [revision, setRevision] = useState(0); // a restored draft redraws every card (fields keep what is typed)
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [summary, setSummary] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [published, setPublished] = useState("");
  const [publishing, setPublishing] = useState(false);
  const base = useRef(workflow.updatedAt);
  const focusNext = useRef<string | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);

  const value = useMemo(() => ({ name, def }), [name, def]);
  const { status, message, canRetry, retry, enqueue } = useAutoSave(value, async (next) => {
    const result = await saveWorkflowDraft({ id: workflow.id, name: next.name, draft: next.def, base_updated_at: base.current });
    if (result.ok) base.current = result.data.updated_at;
    return result;
  });
  const saved = status === "saved";

  // focus follows the step or trigger that was added, moved or deleted, once it is on the page
  useEffect(() => {
    if (!focusNext.current) return;
    document.getElementById(focusNext.current)?.focus();
    focusNext.current = null;
  }, [def]);
  useEffect(() => {
    if (summary) summaryRef.current?.focus();
  }, [summary]);

  const clearError = (id: string) => setErrors((current) => (id in current ? Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)) : current));
  const setNodes = (change: (nodes: WorkflowNode[]) => WorkflowNode[]) => setDef((current) => ({ ...current, nodes: change(current.nodes) }));
  const builder: Builder = {
    def,
    options,
    statusOnly: client.statusOnly,
    timezone: client.timezone,
    counts,
    splits,
    errors,
    announce: setAnnouncement,
    insert(list, index, node) {
      setNodes((nodes) => editList(nodes, list, (items) => [...items.slice(0, index), node, ...items.slice(index)]));
      focusNext.current = cardId(node.id);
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
      const atEnd = to === 0 || to === items.length - 1;
      focusNext.current = moveId(node.id, (by < 0) !== atEnd ? -1 : 1);
      setAnnouncement(`Moved ${stepLabel(node)} ${by < 0 ? "up" : "down"}, now ${to + 1} of ${items.length}.`);
    },
    remove(list, index) {
      const node = readList(def.nodes, list)[index];
      if (!node) return;
      setNodes((nodes) => editList(nodes, list, (items) => items.filter((_, i) => i !== index)));
      for (const { node: gone } of walkNodes({ nodes: [node] })) clearError(gone.id);
      focusNext.current = addButtonId(list, index);
      setAnnouncement(`Deleted ${stepLabel(node)}.`);
    },
    update(id, change) {
      setNodes((nodes) => editNode(nodes, id, change));
      clearError(id);
    },
  };

  const setTriggers = (change: (triggers: WorkflowTrigger[]) => WorkflowTrigger[]) => setDef((current) => fitSubject({ ...current, triggers: change(current.triggers) }, current));
  const setSettings = (patch: Partial<WorkflowDefinition["settings"]>) => setDef((current) => ({ ...current, settings: { ...current.settings, ...patch } }));

  async function publish() {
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
      return;
    }
    setErrors(result.fieldErrors ?? {});
    setSummary(result.error);
  }

  const steps = walkNodes(def);
  const whereIs = (key: string) => {
    if (key === "workflow") return null;
    const step = steps.findIndex(({ node }) => node.id === key);
    if (step >= 0) return { href: `#${cardId(key)}`, words: `Step ${step + 1}: ${stepLabel(steps[step]!.node)}` };
    const trigger = def.triggers.findIndex((t) => t.id === key);
    return trigger >= 0 ? { href: `#${triggerCardId(key)}`, words: `Trigger ${trigger + 1}` } : null;
  };

  return (
    <BuilderContext value={builder}>
      <div className="flex min-w-0 flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap gap-x-4 text-sm">
              <AppLink href={`/clients/${clientId}/workflows`}>All workflows</AppLink>
              <AppLink href={`/clients/${clientId}/workflows/${workflow.id}/runs`}>Run log</AppLink>
            </div>
            <h1 className="page-title [overflow-wrap:anywhere]">{name.trim() || "Untitled workflow"}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <p role="status" aria-live="polite" className={`min-h-5 text-sm ${status === "error" ? "text-destructive" : "text-muted-foreground"}`}>
              {message}
            </p>
            {canRetry && (
              <Button type="button" variant="outline" size="sm" onClick={retry}>
                Try again
              </Button>
            )}
          </div>
        </div>

        {added && (
          <p className="flex items-start gap-2 rounded-lg border border-info/30 bg-info-soft px-4 py-3 text-sm">
            <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />
            <span>
              <b className="font-semibold">Added as a draft.</b> Read it, test it, then publish. Nothing runs until it is switched on.
            </span>
          </p>
        )}

        <div className="max-w-xl">
          <TextField id="workflow-name" label="Workflow name" autoComplete="off" maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
        </div>

        <section aria-labelledby="triggers-title" className="flex min-w-0 flex-col gap-3">
          <h2 id="triggers-title" className="section-title">Starts when any of these happens</h2>
          <CardError id="workflow-error" message={errors.workflow} />
          {def.triggers.map((trigger, index) => (
            <TriggerCard
              key={`${trigger.id}-${revision}`}
              trigger={trigger}
              index={index}
              count={def.triggers.length}
              error={errors[trigger.id]}
              connected={options.connected}
              names={names}
              onChange={(next) => {
                setTriggers((triggers) => triggers.map((t, i) => (i === index ? next : t)));
                clearError(trigger.id);
              }}
              onRemove={() => {
                setTriggers((triggers) => triggers.filter((_, i) => i !== index));
                clearError(trigger.id);
                focusNext.current = "add-trigger";
              }}
            />
          ))}
          {def.triggers.length < 10 && (
            <div>
              <Button
                id="add-trigger"
                type="button"
                variant="outline"
                onClick={() => {
                  const trigger = { id: newTriggerId(), kind: "contact.created", params: {} };
                  setTriggers((triggers) => [...triggers, trigger]);
                  focusNext.current = triggerCardId(trigger.id);
                }}
              >
                Add another trigger
              </Button>
            </div>
          )}
        </section>

        <section aria-labelledby="steps-title" className="flex min-w-0 flex-col gap-3">
          <h2 id="steps-title" className="section-title">Steps</h2>
          <p aria-live="polite" className="sr-only">{announcement}</p>
          <StepList key={revision} list={{ parent: null, slot: "nodes" } satisfies ListRef} nodes={def.nodes} label="Steps" />
        </section>

        <section aria-labelledby="settings-title" className="card flex min-w-0 flex-col gap-4 p-5">
          <h2 id="settings-title" className="section-title">Settings</h2>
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
            key={revision}
            settings={def.settings}
            fromAddress={options.fromAddress}
            onChange={(patch) =>
              setDef((current) => {
                // a setting set to undefined is left out of the draft
                const next: Record<string, unknown> = { ...current.settings, ...patch };
                for (const key of Object.keys(patch)) if (next[key] === undefined) delete next[key];
                return { ...current, settings: next as WorkflowDefinition["settings"] };
              })
            }
          />
          <label className="flex min-h-6 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={def.settings.stop_on_reply} onChange={(event) => setSettings({ stop_on_reply: event.target.checked })} />
            Stop when they reply
          </label>
          <label className="flex min-h-6 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={def.settings.pause_on_closed_days} onChange={(event) => setSettings({ pause_on_closed_days: event.target.checked })} />
            Pause on closed days
          </label>
        </section>

        <section aria-labelledby="publish-title" className="card flex min-w-0 flex-col gap-3 p-5">
          <h2 id="publish-title" className="section-title">Publish</h2>
          {canManage ? (
            <>
              <p className="meta">Publishing makes this draft the version new runs start on. Turn the workflow on from the list.</p>
              <div>
                <Button type="button" disabled={!saved || publishing} onClick={publish}>
                  Publish
                </Button>
              </div>
            </>
          ) : (
            <p>Only owners and admins publish.</p>
          )}
          <div ref={summaryRef} tabIndex={-1} className="outline-offset-2">
            {summary && (
              <div role="alert" className="flex flex-col gap-1 text-sm text-destructive">
                <p className="font-medium">{summary}</p>
                <ul className="flex list-disc flex-col gap-1 pl-5">
                  {Object.entries(errors).map(([key, text]) => {
                    const where = whereIs(key);
                    return (
                      <li key={key} className="[overflow-wrap:anywhere]">
                        {where ? <a href={where.href} className="underline underline-offset-4">{where.words}</a> : "The workflow"}: {text}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
          <p aria-live="polite" className="min-h-5 text-sm font-medium">{published}</p>
        </section>

        <BulkAdd workflowId={workflow.id} lists={data.bulk.lists} startable={data.bulk.startable} canManage={canManage} zone={client.timezone} />

        <TestRunPanel clientId={clientId} workflowId={workflow.id} enqueue={enqueue} />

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
          }}
          onStamp={(stamp) => {
            base.current = stamp;
          }}
        />
      </div>
    </BuilderContext>
  );
}

function TriggerCard({
  trigger, index, count, error, connected, names, onChange, onRemove,
}: { trigger: WorkflowTrigger; index: number; count: number; error: string | undefined; connected: string[]; names: DescribeNames; onChange: (trigger: WorkflowTrigger) => void; onRemove: () => void }) {
  const spec = triggerSpec(trigger.kind);
  const params = paramsOf(trigger.params);
  // the trigger read back as one sentence, in the client's own names (as a step card reads back its step)
  const sentence = spec?.describe(trigger.params, names);
  const id = trigger.id;
  return (
    <div
      id={triggerCardId(id)}
      role="group"
      aria-labelledby={`${id}-title`}
      aria-describedby={error ? `${id}-error` : undefined}
      tabIndex={-1}
      className={`card flex min-w-0 scroll-mt-12 flex-col gap-4 p-4 ${error ? "border-destructive" : ""}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 id={`${id}-title`} className="font-medium break-words">
          Trigger {index + 1}: {spec?.label ?? "Not available"}
        </h3>
        {count > 1 && (
          <Button type="button" variant="outline" size="sm" onClick={onRemove}>
            Remove this trigger<span className="sr-only"> (trigger {index + 1})</span>
          </Button>
        )}
      </div>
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
        {listTriggers().map((t) => (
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
        <FilterRows id={`${id}-filter`} legend="Only for contacts who…" filter={trigger.filter} onChange={(filter) => onChange(withFilter(trigger, filter))} />
      )}
    </div>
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
