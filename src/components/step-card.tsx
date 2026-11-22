"use client";

import { ChevronDown, CircleAlert, Info, Lock, Plus } from "lucide-react";
import { createContext, Fragment, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { TextWithValues } from "@/components/text-with-values";
import { Button } from "@/components/ui/button";
import { CALC_OPS, type CalcOp, isCalcType, opsFor as calcOpsFor } from "@/lib/automation/calc";
import { actionSpec, PLACEHOLDER_HELP } from "@/lib/automation/catalog";
import {
  BRANCH_LIMITS, type BranchWhen, CHOICE_WORDS, type Condition, INVOICE_WORDS, CONDITION_FIELDS, type ConditionField, type ConditionOp, conditionLabel, describeWhen, dollars, opWords, readsLatestDeal, triggerValue,
} from "@/lib/automation/conditions";
import { BUSINESS_DAYS_MAX, businessDaysSpan, GOAL_EVENTS, LIMITS, newNodeId, newPathId, type OnFail, TIME_OF_DAY, type WorkflowDefinition, type WorkflowNode, walkNodes } from "@/lib/automation/definition";
import { duration, recurringWords, stepLabel, triggerSummary, WEEKDAYS } from "@/lib/automation/describe";
import type { BuilderAi, BuilderOptions, StepCounts } from "@/lib/automation/load";
import { type ConnectorKey, type DescribeNames, OPTION_WORDS, type ParamField, textValue } from "@/lib/automation/registry";
import { equalShares, SPLIT_PATHS, SPLIT_TOTAL_WORDS, splitNoun } from "@/lib/automation/split";
import { STATUS_ONLY_REFUSED } from "@/lib/connectors/webhooks/spec";
import { dollarsText, formatMoney, toCents } from "@/lib/money";
import { scoreFilterNote } from "@/lib/automation/scoring";
import type { SegmentFilter } from "@/lib/segments/schema";
import { addDays, isoToWallClock as wallClock, localDate, wallClockToIso } from "@/lib/time";

// The builder's steps: the tree helpers, the "+" that adds a step (it opens the step picker, Task 95i), and each
// step's fields as the side panel shows them (Task 95g). The flow that draws the steps is flow.tsx. Everything works from the keyboard:
// focus follows the step that was added, moved or deleted.

type Node = WorkflowNode;
type Params = Record<string, unknown>;

// ---------------------------------------------------------------- the tree

// A list of steps: the workflow's own (parent null), or one held by a step: "on_fail", "on_timeout", "else", "branch:<i>" or "path:<i>" (a split's).
export type ListRef = { parent: string | null; slot: string };
const listKey = (list: ListRef) => `${list.parent ?? "root"}-${list.slot.replace(":", "")}`;

export function childList(node: Node, slot: string): Node[] {
  if (slot === "on_fail" && node.type === "action" && node.on_fail?.mode === "path") return node.on_fail.nodes;
  if (slot === "on_timeout" && node.type === "wait" && "on_timeout" in node.wait) return node.wait.on_timeout;
  if (slot === "on_timeout" && node.type === "approval") return node.on_timeout;
  if (slot === "else" && node.type === "if_else") return node.else;
  if (slot.startsWith("branch:") && node.type === "if_else") return node.branches[Number(slot.slice(7))]?.nodes ?? [];
  if (slot.startsWith("path:") && node.type === "split") return node.paths[Number(slot.slice(5))]?.nodes ?? [];
  return [];
}

function setChildList(node: Node, slot: string, nodes: Node[]): Node {
  if (slot === "on_fail" && node.type === "action") return { ...node, on_fail: { mode: "path", nodes } };
  if (slot === "on_timeout" && node.type === "wait" && "on_timeout" in node.wait) return { ...node, wait: { ...node.wait, on_timeout: nodes } };
  if (slot === "on_timeout" && node.type === "approval") return { ...node, on_timeout: nodes };
  if (slot === "else" && node.type === "if_else") return { ...node, else: nodes };
  if (slot.startsWith("branch:") && node.type === "if_else") {
    const at = Number(slot.slice(7));
    return { ...node, branches: node.branches.map((branch, i) => (i === at ? { ...branch, nodes } : branch)) };
  }
  if (slot.startsWith("path:") && node.type === "split") {
    const at = Number(slot.slice(5));
    return { ...node, paths: node.paths.map((path, i) => (i === at ? { ...path, nodes } : path)) };
  }
  return node;
}

const slotsOf = (node: Node): string[] => {
  if (node.type === "action") return node.on_fail?.mode === "path" ? ["on_fail"] : [];
  if (node.type === "wait") return "on_timeout" in node.wait ? ["on_timeout"] : [];
  if (node.type === "if_else") return [...node.branches.map((_, i) => `branch:${i}`), "else"];
  if (node.type === "split") return node.paths.map((_, i) => `path:${i}`);
  return node.type === "approval" ? ["on_timeout"] : [];
};

// The steps with the step `id` changed by `change`, wherever it sits.
export function editNode(nodes: Node[], id: string, change: (node: Node) => Node): Node[] {
  return nodes.map((node) => {
    if (node.id === id) return change(node);
    return slotsOf(node).reduce((next, slot) => setChildList(next, slot, editNode(childList(next, slot), id, change)), node);
  });
}

export function readList(nodes: Node[], list: ListRef): Node[] {
  if (list.parent === null) return nodes;
  const parent = walkNodes({ nodes }).find(({ node }) => node.id === list.parent)?.node;
  return parent ? childList(parent, list.slot) : [];
}

export function editList(nodes: Node[], list: ListRef, change: (nodes: Node[]) => Node[]): Node[] {
  if (list.parent === null) return change(nodes);
  return editNode(nodes, list.parent, (node) => setChildList(node, list.slot, change(childList(node, list.slot))));
}

// Where the step `id` sits: its list and its index there (the side panel moves and deletes the step it shows), or null when it is gone.
export function findPlace(nodes: Node[], id: string, list: ListRef = { parent: null, slot: "nodes" }): { list: ListRef; index: number } | null {
  for (const [index, node] of nodes.entries()) {
    if (node.id === id) return { list, index };
    for (const slot of slotsOf(node)) {
      const found = findPlace(childList(node, slot), id, { parent: node.id, slot });
      if (found) return found;
    }
  }
  return null;
}

// ---------------------------------------------------------------- words

const EVENT_WORDS: Record<string, string> = {
  "message.replied": "They reply",
  "payment.received": "They pay",
  "appointment.booked": "They book an appointment",
  "link.clicked": "They click a link",
  "review.received": "They leave a review",
  "opportunity.stage_entered": "Their deal moves to a stage",
  "appointment.confirmed": "Their appointment is confirmed",
  "appointment.cancelled": "Their appointment is cancelled",
  "appointment.reschedule_requested": "They ask for a new time",
  "payment.disputed": "They dispute a payment",
  "invoice.voided": "The invoice is voided",
  "team.replied": "A team member answers them",
  "agency.payment_received": "They pay the agency", // Task 101
};
const ON_FAIL_WORDS: Record<OnFail["mode"], string> = { stop: "Stop the run", continue: "Go on to the next step", task: "Create a task", path: "Run these steps" };
const CONTENT_WORDS = { status: "Status update", document: "Document request", stip: "Stipulation request", appointment: "Appointment" } as const;
export const CONNECTOR_SUFFIX: Record<Exclude<ConnectorKey, "core">, string> = { webhooks: "(add a webhook first)", google: "(connect Google first)" };

/** A new step for a picker's choice ("wait", "action:send_sms"…): the shape a draft takes before its fields are filled. `first`: the
 *  workflow's first step, where a new "Go back" step points until it is changed. */
export function newStep(choice: string, first: string | null): Node {
  const id = newNodeId();
  if (choice === "wait") return { id, type: "wait", wait: { kind: "duration", minutes: 60 }, max_days: 90 };
  if (choice === "if_else") return { id, type: "if_else", branches: [newPath(1)], else: [] };
  if (choice === "split") return { id, type: "split", paths: equalShares(2).map((percent, i) => ({ id: newPathId(), label: `Path ${PATH_LETTERS[i]}`, percent, nodes: [] })) }; // two paths, 50 and 50
  if (choice === "go_to") return { id, type: "go_to", target: first ?? "", max: 3 };
  if (choice === "exit") return { id, type: "exit" };
  // EN216: Task 32's approval, waiting up to 3 days for an owner or admin; the drafts it reviews are ticked in its panel
  if (choice === "approval") return { id, type: "approval", approver: { role: "owner_or_admin" }, reviews: [], timeout_hours: 72, on_timeout: [] };
  const kind = choice.slice("action:".length);
  // review M5: the AI steps start on their defaults, so the model select shows Standard and the tag box is ticked
  const seeded: Params = kind === "ai_draft" ? { model: "default", inputs: [] } : kind === "ai_classify" ? { tag: true } : {};
  return { id, type: "action", kind, params: seeded }; // params present: a step without the key is not a draft
}

type Branches = Extract<Node, { type: "if_else" }>["branches"];
type SplitPaths = Extract<Node, { type: "split" }>["paths"];

// A split's paths are named Path A, Path B, ... until the owner names them (at most SPLIT_PATHS.max of them).
const PATH_LETTERS = "ABCDE";

// A path with one empty set: it takes every run until a condition is added (GoHighLevel's new branch does the same).
const newPath = (n: number) => ({ label: `Path ${n}`, when: { any: [{ all: [] }] }, nodes: [] });

const tomorrowNine = (zone: string) => wallClockToIso(`${addDays(localDate(new Date(), zone), 1)}T09:00`, zone) ?? new Date(Date.now() + 86_400_000).toISOString();

// ---------------------------------------------------------------- the builder's state, shared with every card

export type Builder = {
  def: WorkflowDefinition;
  options: BuilderOptions;
  statusOnly: boolean;
  ownFunding?: boolean; // Ruling EN970 (F2-P): a funding client of Trifecta's own agency, which may send the invoice total to its webhooks
  timezone: string;
  counts: StepCounts;
  splits: Record<string, Record<string, number>>; // each split step's runs per path id over the last 30 days (Task 75)
  errors: Record<string, string>;
  insert(list: ListRef, index: number, node: Node): void;
  move(list: ListRef, index: number, by: -1 | 1): void;
  remove(list: ListRef, index: number): void;
  update(id: string, change: (node: Node) => Node): void;
  announce(text: string): void; // a polite live line for a screen reader
  names: DescribeNames; // the client's names for what a step's sentence names
  sample: Record<string, string>; // the values a message preview fills in (a sample contact, the client's own name)
  selected: string | null; // the step or trigger the side panel shows
  open(id: string): void; // shows a step or trigger in the side panel
  sheet: boolean; // the side panel is a modal sheet (under 1100 px): a card opens a dialog
  pick(list: ListRef, index: number, place: string): void; // opens the step picker for this place in the side panel
  picking: string | null; // the id of the "+" whose picker is open
  blank: boolean; // no steps and only "You start it", never chosen: the trigger card asks what starts it (Task 95m)
  test: { said: Record<string, string>; lane: Record<string, string | null>; warn: Record<string, true> } | null; // the last test run, drawn on the flow (Task 95j)
  choose(id: string): void; // opens "What starts this workflow?" for a trigger
  ai: BuilderAi; // the AI steps: the add-on and this month's use against the cap (Task 33)
  clientId: number; // for the links an AI step's panel gives (the Plan tab, the sending rules)
  canManage: boolean; // owners and admins: only they can open the Plan tab (staff get a 404 there; Task 92-10b, C83)
};
export const BuilderContext = createContext<Builder | null>(null);
export const useBuilder = () => useContext(BuilderContext)!;

// ---------------------------------------------------------------- small fields

// What a number field shows once its value has changed: the text typed when it still means that value, else the value itself (the step
// changed from elsewhere, such as a row above it removed).
export const numberText = (text: string, value: number | undefined): string =>
  (text.trim() === "" ? undefined : Number(text)) === value ? text : value === undefined ? "" : String(value);

// A whole number typed freely: what is typed stays on screen, and only a number from min to max reaches the step (empty: `onChange(undefined)`
// when `optional`). `unit` names what it counts in the range's message ("Use a whole number of days from 1 to 365").
export function NumberField({
  id, label, name, value, min, max, unit, optional = false, hint, errorId, onChange,
}: {
  id: string;
  label: string;
  name?: string; // the name a screen reader hears when the visible label is shared by several fields ("Share" → "Share for …"); starts with the label
  value: number | undefined;
  min: number;
  max: number;
  unit?: string;
  optional?: boolean;
  hint?: string;
  errorId?: string; // the id of a message about this field shown elsewhere (the field points to it and is marked invalid)
  onChange: (value: number | undefined) => void;
}) {
  const [text, setText] = useState(value === undefined ? "" : String(value));
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    setShown(value);
    setText(numberText(text, value));
  }
  const number = Number(text);
  const valid = text.trim() === "" ? optional : Number.isInteger(number) && number >= min && number <= max;
  return (
    <TextField
      id={id}
      label={label}
      aria-label={name}
      inputMode="numeric"
      value={text}
      hint={hint}
      errorId={errorId}
      error={valid ? null : `Use a whole number ${unit ? `of ${unit} ` : ""}from ${min} to ${max.toLocaleString("en-US")}`}
      onChange={(event) => {
        const next = event.target.value;
        setText(next);
        const n = Number(next);
        if (next.trim() === "" && optional) onChange(undefined);
        else if (next.trim() !== "" && Number.isInteger(n) && n >= min && n <= max) onChange(n);
      }}
    />
  );
}

function Check({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label htmlFor={id} className="flex min-h-6 items-center gap-2 text-sm">
      <input id={id} type="checkbox" className="size-4" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  );
}

// ---------------------------------------------------------------- a spec's fields

// A field's value; a dotted key ("email_fallback.subject", Task 30) is one inside an object param.
const valueAt = (params: Params, key: string): unknown => {
  const [outer = "", inner] = key.split(".");
  return inner === undefined ? params[outer] : paramsOf(params[outer])[inner];
};
// The params with a field set; an empty value removes it, and an object param left empty goes too (an emptied email fallback is no fallback).
export function withValue(params: Params, key: string, next: unknown): Params {
  const [outer = "", inner] = key.split(".");
  const copy = { ...params };
  const put = (into: Params, name: string) => {
    if (next === undefined || next === "") delete into[name];
    else into[name] = next;
  };
  if (inner === undefined) put(copy, outer);
  else {
    const group = { ...paramsOf(params[outer]) };
    put(group, inner);
    if (Object.keys(group).length) copy[outer] = group;
    else delete copy[outer];
  }
  return copy;
}

// "Create a payment link"'s amount (Task 24): the deal's value, a percent of it (a deposit, Task 35: kept as { deal_percent_bp }), the
// invoice total, or an amount typed in dollars and kept as { cents }. An amount being typed that does not read yet is kept as {} (the step
// then says to enter one), so the box never empties under the typing.
function PayAmountInput({ id, label, value, onChange }: { id: string; label: string; value: unknown; onChange: (next: unknown) => void }) {
  const object = typeof value === "object" && value !== null;
  const percentKept = object ? (value as { deal_percent_bp?: unknown }).deal_percent_bp : undefined;
  const [kind, setKind] = useState<"fixed" | "percent">(typeof percentKept === "number" ? "percent" : "fixed");
  const fixed = object && kind === "fixed";
  const percent = object && kind === "percent";
  const cents = fixed ? (value as { cents?: unknown }).cents : undefined;
  const [text, setText] = useState(typeof cents === "number" ? dollarsText(cents) : "");
  const [share, setShare] = useState(typeof percentKept === "number" ? String(percentKept / 100) : "");
  const read = (typed: string) => toCents(typed.trim().replace(/^\$/, "").replaceAll(",", ""));
  const readPercent = (typed: string) => (/^\d{1,3}$/.test(typed.trim()) && Number(typed) >= 1 && Number(typed) <= 100 ? Number(typed) * 100 : null);
  return (
    <>
      <SelectField
        id={id}
        label={label}
        value={fixed ? "fixed" : percent ? "deal_percent" : typeof value === "string" ? value : ""}
        onChange={(event) => {
          const choice = event.target.value;
          const typed = read(text);
          const bp = readPercent(share);
          if (choice === "fixed" || choice === "deal_percent") setKind(choice === "fixed" ? "fixed" : "percent");
          onChange(choice === "fixed" ? (typed ? { cents: typed } : {}) : choice === "deal_percent" ? (bp ? { deal_percent_bp: bp } : {}) : choice || undefined);
        }}
      >
        <option value="">Choose one</option>
        <option value="deal_value">The deal&apos;s value</option>
        <option value="deposit">The deposit set in Payments settings (held under the state&apos;s limit)</option>
        <option value="deal_percent">A percent of the deal&apos;s value</option>
        <option value="invoice_total">The invoice total</option>
        <option value="fixed">An amount I enter</option>
      </SelectField>
      {percent && (
        <TextField
          id={`${id}-percent`}
          label="Percent of the deal's value"
          hint="A whole percent from 1 to 100. The amount is rounded to the cent."
          inputMode="numeric"
          autoComplete="off"
          value={share}
          onChange={(event) => {
            setShare(event.target.value);
            const bp = readPercent(event.target.value);
            onChange(bp ? { deal_percent_bp: bp } : {});
          }}
        />
      )}
      {fixed && (
        <TextField
          id={`${id}-dollars`}
          label="Amount in dollars"
          inputMode="decimal"
          autoComplete="off"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            const typed = read(event.target.value);
            onChange(typed ? { cents: typed } : {});
          }}
        />
      )}
    </>
  );
}

// One field of an action's or a trigger's params, drawn from its ParamField. `where`: endpoints are outbound for a step, inbound for a trigger.
function ParamInput({ id, field, params, where, onChange }: { id: string; field: ParamField; params: Params; where: "step" | "trigger"; onChange: (params: Params) => void }) {
  const { options, statusOnly, ownFunding } = useBuilder();
  const value = valueAt(params, field.key);
  const set = (next: unknown) => onChange(withValue(params, field.key, next));
  const text = typeof value === "string" ? value : "";
  // `gone`: what a saved value no option holds reads as (a stage deleted since, or a template's the client never had), never the blank
  // choice (Task 92-10b, C109: a deleted stage showed "Choose a stage")
  const choose = (items: [string, string][], blank = "Choose one", gone?: string) => (
    <SelectField id={id} label={field.label} hint={field.help} value={text} onChange={(event) => set(event.target.value)}>
      <option value="">{blank}</option>
      {gone && text && !items.some(([v]) => v === text) && <option value={text}>{gone}</option>}
      {items.map(([v, words]) => (
        <option key={v} value={v}>{words}</option>
      ))}
    </SelectField>
  );

  switch (field.input) {
    case "text":
    case "tag":
      return (
        <>
          <TextField id={id} label={field.label} hint={field.help} autoComplete="off" list={field.input === "tag" ? `${id}-tags` : undefined} value={text} onChange={(event) => set(event.target.value)} />
          {field.input === "tag" && (
            <datalist id={`${id}-tags`}>
              {options.tags.map((tag) => <option key={tag} value={tag} />)}
            </datalist>
          )}
        </>
      );
    case "textarea":
      return <TextAreaField id={id} label={field.label} hint={field.help} value={text} onChange={(event) => set(event.target.value)} />;
    case "number":
      return <NumberField id={id} label={field.label} hint={field.help} optional value={typeof value === "number" ? value : undefined} min={field.min ?? 0} max={field.max ?? 100_000_000_000} unit={field.unit} onChange={set} />;
    case "select":
      return choose((field.options ?? []).map((o) => [o, OPTION_WORDS[o] ?? o]));
    case "pay_amount":
      return <PayAmountInput id={id} label={field.label} value={value} onChange={set} />;
    case "appointment_status":
      // Task R5d-4: one of the client's own statuses, by key; a template's the client has not added yet reads as one it does not have
      return choose(
        options.statuses.map((s) => [s.key, s.name]),
        options.statuses.length === 0 ? "No statuses yet: add one in Settings, Calendars, Statuses" : "Choose a status",
        "A status this client does not have",
      );
    case "stage":
      if (field.key === "pipeline_key")
        return (
          <SelectField id={id} label={field.label} hint={field.help} value={text} onChange={(event) => onChange({ ...withoutKeys(params, ["pipeline_key", "stage_key"]), ...(event.target.value ? { pipeline_key: event.target.value } : {}) })}>
            <option value="">Choose a pipeline</option>
            {text && !options.pipelines.some((p) => p.key === text) && <option value={text}>A pipeline this client does not have</option>}
            {options.pipelines.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
          </SelectField>
        );
      return choose((options.pipelines.find((p) => p.key === params.pipeline_key)?.stages ?? []).map((s) => [s.key, s.name]), "Choose a stage", "A stage this pipeline does not have");
    case "field":
      // options, when given, are the field types it offers
      return choose(options.fields.filter((f) => f.object === (params.object ?? "contact") && (!field.options || field.options.includes(f.type))).map((f) => [f.key, f.label]), "Choose a field", "A field this client does not have");
    case "endpoint": {
      const direction = where === "step" ? "out" : "in";
      return (
        <SelectField id={id} label={field.label} hint={field.help} value={typeof value === "number" ? String(value) : ""} onChange={(event) => set(event.target.value ? Number(event.target.value) : undefined)}>
          <option value="">{where === "step" ? "Choose a webhook" : "Every webhook"}</option>
          {options.endpoints.filter((e) => e.direction === direction).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </SelectField>
      );
    }
    case "workflow": {
      // Task 76: the client's other workflows by name (this one is "This workflow"). "Add to another workflow" can take only one that is
      // on with a "Started from a contact" trigger: the others are listed, unavailable, with the reason. "Remove from" also offers this
      // one, every other one and all of them. A step from a pack template names its workflow by key; a choice made here stores the id.
      const removing = field.key === "from";
      const ref = typeof value === "object" && value !== null ? (value as { key?: unknown; id?: unknown }) : null;
      const known = ref ? options.workflows.find((w) => (typeof ref.id === "number" ? w.id === ref.id : w.key === ref.key)) : undefined;
      const selected = typeof value === "string" ? value : known ? `id:${known.id}` : ref ? "gone" : "";
      return (
        <SelectField
          id={id}
          label={field.label}
          hint={field.help}
          value={selected}
          onChange={(event) => {
            const picked = event.target.value;
            if (picked !== "gone") set(picked.startsWith("id:") ? { id: Number(picked.slice(3)) } : picked || undefined);
          }}
        >
          <option value="">Choose a workflow</option>
          {removing && WORKFLOW_SCOPES.map(([scope, words]) => <option key={scope} value={scope}>{words}</option>)}
          {selected === "gone" && <option value="gone">A workflow that no longer exists</option>}
          {options.workflows.map((w) => {
            const why = removing ? null : !w.enabled ? "it is off" : !w.manual ? "it has no “Started from a contact” trigger" : null;
            return (
              <option key={w.id} value={`id:${w.id}`} disabled={why !== null}>
                {why ? `${w.name} (${why})` : w.name}
              </option>
            );
          })}
        </SelectField>
      );
    }
    case "template": {
      // Task 85b: the client's signing templates by name; one archived since reads as gone (the step then fails with words)
      const chosen = typeof value === "number" ? value : null;
      const gone = chosen !== null && !options.templates.some((t) => t.id === chosen);
      return (
        <SelectField id={id} label={field.label} hint={field.help} value={gone ? "gone" : chosen === null ? "" : String(chosen)} onChange={(event) => event.target.value !== "gone" && set(event.target.value ? Number(event.target.value) : undefined)}>
          <option value="">{options.templates.length === 0 ? "No templates yet: make one on the Documents page" : "Choose a template"}</option>
          {gone && <option value="gone">A template that was archived</option>}
          {options.templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </SelectField>
      );
    }
    case "user": {
      // internal_notice's "to" also offers the owners and admins together, and the run's assigned person (Task 82)
      const everyone = field.key === "to";
      const current = value === "owners_and_admins" || value === "assigned" ? value : typeof value === "object" && value !== null ? String((value as { user_id?: unknown }).user_id ?? "") : text;
      return (
        <SelectField
          id={id}
          label={field.label}
          hint={field.help}
          value={current}
          onChange={(event) => {
            const picked = event.target.value;
            set(!picked ? undefined : everyone ? (picked === "owners_and_admins" || picked === "assigned" ? picked : { user_id: picked }) : picked);
          }}
        >
          <option value="">Choose a person</option>
          {everyone && <option value="owners_and_admins">The owners and admins</option>}
          {everyone && <option value="assigned">The assigned person</option>}
          {options.team.map((member) => <option key={member.id} value={member.id}>{member.email}</option>)}
        </SelectField>
      );
    }
    case "users_weighted": {
      // assign_owner (Task 68): one ticked person is always the owner (mode user); two or more take turns by their shares (mode rotate),
      // an equal split and "only people with no owner yet" to start with. Task 1's { user_id } reads as one person. Someone ticked who is
      // no longer on the client's team stays listed, so they can be unticked (the engine never picks them).
      const rotate = params.mode === "rotate";
      const picked = rotate ? (Array.isArray(params.users) ? params.users.filter(isShare) : []) : typeof params.user_id === "string" && params.user_id ? [{ user_id: params.user_id, weight: 1 }] : [];
      const onlyNew = !rotate || params.only_unassigned !== false;
      const people = ownerPeople(options.team, picked);
      // the step's order is the team's (role, then email), so ties go the same way however the names were ticked
      const save = (next: Share[], only = onlyNew) => {
        const ordered = people.flatMap((m) => next.filter((p) => p.user_id === m.id));
        onChange(ordered.length >= 2 ? { mode: "rotate", users: ordered, only_unassigned: only } : ordered.length === 1 ? { mode: "user", user_id: ordered[0]!.user_id } : {});
      };
      return (
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="text-sm font-medium">{field.label}</legend>
          {field.help && <p className="text-sm text-muted-foreground">{field.help}</p>}
          {people.map((member, i) => {
            const at = picked.findIndex((p) => p.user_id === member.id);
            const { name } = member;
            return (
              <div key={member.id} className="flex min-w-0 flex-wrap items-end gap-x-4 gap-y-1">
                <Check id={`${id}-p${i}`} label={name} checked={at >= 0} onChange={(on) => save(on ? [...picked, { user_id: member.id, weight: 1 }] : picked.filter((p) => p.user_id !== member.id))} />
                {at >= 0 && picked.length >= 2 && (
                  <NumberField
                    id={`${id}-p${i}-share`}
                    label="Share"
                    name={`Share for ${name}`}
                    value={picked[at]!.weight}
                    min={1}
                    max={100}
                    onChange={(weight) => weight !== undefined && save(picked.map((p, j) => (j === at ? { ...p, weight } : p)))}
                  />
                )}
              </div>
            );
          })}
          {picked.length >= 2 && <Check id={`${id}-only`} label="Only people with no owner yet" checked={onlyNew} onChange={(on) => save(picked, on)} />}
        </fieldset>
      );
    }
    case "checkbox": {
      // no options: one tick for a yes-or-no value (the daily summary's "Skip a day with nothing to report", Task 23). Task 101: a trigger's
      // tick narrows what starts it, so unticked it is left out (a false would be a filter of its own)
      if (!field.options)
        return <Check id={id} label={field.label} checked={value === undefined ? field.checked === true : value === true} onChange={(on) => set(where === "trigger" && !on ? undefined : on)} />;
      const ticked = Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : (field.ticked ?? []);
      // a funding or credit-repair client's amounts never leave (EN10): not offered, and shown only to be unticked; Ruling EN970: but ours
      const offered = (field.options ?? []).filter((o) => !statusOnly || ownFunding || !(STATUS_ONLY_REFUSED as readonly string[]).includes(o) || ticked.includes(o));
      // EN57: the chosen webhook's allow-list decides what leaves; a value it does not allow is marked, so a tick that sends nothing is no surprise
      const endpoint = options.endpoints.find((e) => e.id === params.endpoint_id);
      const blocked = (option: string) => !!endpoint && !endpoint.field_list.includes(option);
      return (
        <fieldset className="flex min-w-0 flex-col gap-1.5">
          <legend className="text-sm font-medium">{field.label}</legend>
          {field.help && <p className="text-sm text-muted-foreground">{field.help}</p>}
          <div className="grid gap-1 sm:grid-cols-2">
            {offered.map((option) => (
              <Check
                key={option}
                id={`${id}-${option.replace(".", "-")}`}
                label={`${OPTION_WORDS[option] ?? option}${blocked(option) ? " (this webhook does not allow it, so it is not sent)" : ""}`}
                checked={ticked.includes(option)}
                onChange={(on) => set(on ? [...ticked, option] : ticked.filter((t) => t !== option))}
              />
            ))}
          </div>
        </fieldset>
      );
    }
  }
}

type Share = { user_id: string; weight: number };

// "Remove from a workflow" beyond one workflow by name: GoHighLevel's current workflow, their other runs of this one (Task 100), all others, and all
const WORKFLOW_SCOPES = [
  ["this", "This workflow"],
  ["other_runs", "Their other runs of this workflow"],
  ["all_others", "Every other workflow"],
  ["all", "Every workflow, this one too"],
] as const;

// "Calculate a value" (Task 76): the record, one of its number, money or date fields, the operations that fit that field, and the
// amount: money added or taken away in dollars (kept in cents), a count of days, months or years for a date, else a number. Three
// selects and a number; the card's sentence above them reads it back ("Add 6 months to Last service").
const UNIT_MAX: Record<string, number> = { days: 36_500, months: 1_200, years: 100 };
export function CalcFields({ id, params, onChange }: { id: string; params: Params; onChange: (params: Params) => void }) {
  const { options } = useBuilder();
  const object = params.object === "contact" || params.object === "deal" ? params.object : "";
  const fields = options.fields.filter((f) => f.object === (object === "deal" ? "opportunity" : "contact") && isCalcType(f.type));
  const field = fields.find((f) => f.key === params.field);
  const type = field && isCalcType(field.type) ? field.type : undefined;
  const op = (CALC_OPS as readonly unknown[]).includes(params.op) ? (params.op as CalcOp) : undefined;
  // a step keeps only what is chosen: an empty choice removes its key
  const set = (patch: Params) => onChange(Object.fromEntries(Object.entries({ ...params, ...patch }).filter(([, v]) => v !== undefined && v !== "")));
  const amount = typeof params.amount === "number" ? params.amount : undefined;
  const fromField = typeof params.amount === "object" && params.amount !== null ? fields.find((f) => f.key === (params.amount as { field?: unknown }).field) : undefined;
  const unit = op?.includes("_") ? op.split("_")[1]! : null;
  const money = type === "money" && (op === "add" || op === "subtract");
  const amountLabel = unit ? `How many ${unit}` : op === "multiply" ? "Multiply by" : op === "divide" ? "Divide by" : money ? "Amount in dollars" : "Number";
  return (
    <>
      <SelectField id={`${id}-object`} label="Record" value={object} onChange={(event) => set({ object: event.target.value, field: undefined, op: undefined })}>
        <option value="">Choose one</option>
        <option value="contact">Contact</option>
        <option value="deal">Deal</option>
      </SelectField>
      <SelectField
        id={`${id}-field`}
        label="Field"
        hint="A number, money or date field."
        value={typeof params.field === "string" ? params.field : ""}
        onChange={(event) => {
          const next = fields.find((f) => f.key === event.target.value);
          const nextType = next && isCalcType(next.type) ? next.type : undefined;
          set({ field: event.target.value, op: op && nextType && calcOpsFor(nextType).includes(op) ? op : undefined });
        }}
      >
        <option value="">Choose a field</option>
        {typeof params.field === "string" && params.field && !field && <option value={params.field}>A field this client does not have</option>}
        {fields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
      </SelectField>
      <SelectField id={`${id}-op`} label="Operation" value={op ?? ""} onChange={(event) => set({ op: event.target.value })}>
        <option value="">Choose one</option>
        {calcOpsFor(type).map((o) => <option key={o} value={o}>{OPTION_WORDS[o] ?? o}</option>)}
      </SelectField>
      {op && fromField && <p className="meta">It uses the value of {fromField.label}. Type a number below to use that number instead.</p>}
      {op &&
        (unit ? (
          <NumberField id={`${id}-amount`} label={amountLabel} value={amount} min={0} max={UNIT_MAX[unit] ?? 100} onChange={(n) => n !== undefined && set({ amount: n })} />
        ) : (
          <AmountField id={`${id}-amount`} label={amountLabel} name={amountLabel} money={money} value={amount} onChange={(n) => set({ amount: n })} />
        ))}
    </>
  );
}

// The people an owner step's card lists: the client's team, then anyone ticked who is no longer on it (so they can be unticked). Each has
// a name of their own: an email, else a numbered "A team member 1" / "A former team member 2", so a screen reader tells them apart.
export function ownerPeople(team: { id: string; email: string }[], picked: Share[]): { id: string; name: string }[] {
  let unnamed = 0;
  const rows = [...team.map((m) => ({ id: m.id, email: m.email, former: false })), ...picked.filter((p) => !team.some((m) => m.id === p.user_id)).map((p) => ({ id: p.user_id, email: "", former: true }))];
  return rows.map((row) => ({ id: row.id, name: row.email || `${row.former ? "A former team member" : "A team member"} ${++unnamed}` }));
}

const isShare = (value: unknown): value is Share =>
  typeof value === "object" && value !== null && typeof (value as Share).user_id === "string" && typeof (value as Share).weight === "number";

const withoutKeys = (params: Params, keys: string[]) => Object.fromEntries(Object.entries(params).filter(([key]) => !keys.includes(key)));

// A text that can hold values (the spec's textFields) is a TextWithValues: Personalize puts a value in at the caret (Task 95h). `sends`: the
// step sends a message, so its texts show a preview with sample values (a text's message as a bubble).
export function ParamFields({
  id, fields, params, textFields = [], sends, where, onChange,
}: { id: string; fields: ParamField[]; params: Params; textFields?: string[]; sends?: "sms" | "email"; where: "step" | "trigger"; onChange: (params: Params) => void }) {
  const { sample } = useBuilder();
  return fields.map((field) => {
    const fieldId = `${id}-${field.key.replace(".", "-")}`;
    return (
      <div key={field.key} className="flex min-w-0 flex-col gap-2">
        {textFields.includes(field.key) ? (
          <TextWithValues
            id={fieldId}
            label={field.label}
            hint={field.help === PLACEHOLDER_HELP ? undefined : field.help}
            value={textValue(params, field.key) ?? ""}
            multiline={field.input === "textarea"}
            preview={!sends ? null : sends === "sms" && field.key === "body" ? "text" : "email"}
            sample={sample}
            onChange={(text) => onChange(withValue(params, field.key, text))}
          />
        ) : (
          <ParamInput id={fieldId} field={field} params={params} where={where} onChange={onChange} />
        )}
      </div>
    );
  });
}

export const paramsOf = (params: unknown): Params => (typeof params === "object" && params !== null && !Array.isArray(params) ? (params as Params) : {});

// ---------------------------------------------------------------- "Only for contacts who…"

type FilterCondition = SegmentFilter["all"][number];
const OP_WORDS: Record<FilterCondition["op"], string> = {
  eq: "is",
  neq: "is not",
  contains: "includes",
  gte: "is at least",
  lte: "is at most",
  older_than_days: "more than this many days ago",
  newer_than_days: "less than this many days ago",
  is_empty: "is empty",
  not_empty: "is not empty",
};
const filterOps = (field: string): FilterCondition["op"][] =>
  field === "tags" ? ["contains", "is_empty", "not_empty"]
  : field === "score" ? ["gte", "lte", "eq"] // Task 71: a number, never empty
  : field === "created_at" ? ["older_than_days", "newer_than_days"]
  : field.startsWith("custom.") ? ["eq", "neq", "gte", "lte", "is_empty", "not_empty"]
  : ["eq", "neq", "is_empty", "not_empty"];
const DAYS: FilterCondition["op"][] = ["older_than_days", "newer_than_days"];
const NO_VALUE: FilterCondition["op"][] = ["is_empty", "not_empty"];

// A condition stays one the filter schema accepts at every step, so the draft always saves: its value follows its operator.
function withOp(condition: FilterCondition, op: FilterCondition["op"]): FilterCondition {
  if (NO_VALUE.includes(op)) return { field: condition.field, op };
  if (DAYS.includes(op)) return { field: condition.field, op, value: typeof condition.value === "number" ? condition.value : 30 };
  if (condition.field === "score") return { field: condition.field, op, value: typeof condition.value === "number" ? condition.value : 0 };
  return { field: condition.field, op, value: typeof condition.value === "string" ? condition.value : "" };
}

// `fields`: the client's custom fields when used outside the builder (Task 87's bulk send), else the builder's own
export function FilterRows({
  id, legend, filter, onChange, fields: own, trigger,
}: { id: string; legend: string; filter: SegmentFilter | undefined; onChange: (filter: SegmentFilter | undefined) => void; fields?: BuilderOptions["fields"]; trigger?: string }) {
  const builder = useContext(BuilderContext);
  const options = { fields: own ?? builder?.options.fields ?? [] };
  const conditions = filter?.all ?? [];
  const fields: [string, string][] = [
    ["email", "Email"],
    ["phone", "Phone"],
    ["source", "Source"],
    ["tags", "Tags"],
    ["created_at", "Created"],
    ["score", "Score"],
    ...options.fields.filter((f) => f.object === "contact" && /^[a-z0-9_]+$/.test(f.key)).map((f): [string, string] => [`custom.${f.key}`, f.label]),
  ];
  const save = (next: FilterCondition[]) => onChange(next.length ? { all: next } : undefined);
  const change = (index: number, condition: FilterCondition) => save(conditions.map((c, i) => (i === index ? condition : c)));
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="text-sm font-medium">{legend}</legend>
      {conditions.length === 0 && <p className="meta">Everyone. Add a condition to narrow it down.</p>}
      {conditions.map((condition, i) => {
        const at = `${id}-c${i}`;
        const note = scoreFilterNote(trigger, condition.field); // Task 71 fix round 1 (M5)
        return (
          <div key={i} className="flex flex-wrap items-end gap-2 rounded-md border p-2">
            <SelectField id={`${at}-field`} label={`Condition ${i + 1}: field`} value={condition.field} onChange={(event) => change(i, withOp({ ...condition, field: event.target.value }, filterOps(event.target.value)[0]!))}>
              {fields.map(([value, words]) => <option key={value} value={value}>{words}</option>)}
            </SelectField>
            <SelectField id={`${at}-op`} label="Condition" value={condition.op} onChange={(event) => change(i, withOp(condition, event.target.value as FilterCondition["op"]))}>
              {filterOps(condition.field).map((op) => <option key={op} value={op}>{OP_WORDS[op]}</option>)}
            </SelectField>
            {condition.field === "score" ? (
              <NumberField id={`${at}-value`} label="Points" value={typeof condition.value === "number" ? condition.value : undefined} min={0} max={100_000} onChange={(n) => n !== undefined && change(i, { ...condition, value: n })} />
            ) : DAYS.includes(condition.op) ? (
              <NumberField id={`${at}-value`} label="Days" value={typeof condition.value === "number" ? condition.value : undefined} min={1} max={36_500} onChange={(n) => n !== undefined && change(i, { ...condition, value: n })} />
            ) : !NO_VALUE.includes(condition.op) ? (
              <TextField id={`${at}-value`} label="Value" autoComplete="off" value={typeof condition.value === "string" ? condition.value : String(condition.value ?? "")} onChange={(event) => change(i, { ...condition, value: event.target.value })} />
            ) : null}
            <Button type="button" variant="outline" size="sm" onClick={() => save(conditions.filter((_, j) => j !== i))}>
              Remove<span className="sr-only"> condition {i + 1}</span>
            </Button>
            {note && <p className="meta basis-full">{note}</p>}
          </div>
        );
      })}
      <div>
        <Button type="button" variant="outline" size="sm" onClick={() => save([...conditions, { field: "tags", op: "contains", value: "" }])}>
          Add a condition
        </Button>
      </div>
    </fieldset>
  );
}

// ---------------------------------------------------------------- a path's conditions (Task 73)

// The fields a condition offers: CONDITION_FIELDS, then the client's custom fields of contacts and deals, typed by their definitions.
const CUSTOM_TYPES: Record<string, ConditionField["type"]> = { number: "number", money: "money", date: "date", boolean: "choice", dropdown: "choice", "multi-select": "choice" };
const RECORDS = [
  ["contact", "Contact"],
  ["deal", "Deal"],
  ["appointment", "Appointment"],
  ["invoice", "Invoice"],
  ["call", "Call"],
  ["review", "Review"],
  ["run", "This run"],
] as const;
const NEW_CONDITION: Condition = { field: "contact.tags", op: "contains", value: "" };
const DAY_OPS: ConditionOp[] = ["older_than_days", "newer_than_days"];
// The date fields whose value is an instant, where "now" (the moment the step runs) can be compared: a template's "the visit is still
// ahead" (Task 30 N2). A calendar date (a due date, a custom date) compares by day only, so it is never offered there.
const NOW_FIELDS = new Set(["appointment.starts_at"]);
const NO_VALUE_OPS: ConditionOp[] = ["is_empty", "not_empty"];

function conditionFields(options: Pick<BuilderOptions, "fields">): ConditionField[] {
  const custom = options.fields
    .filter((f) => (f.object === "contact" || f.object === "opportunity") && /^[a-z0-9_]+$/.test(f.key))
    .map((f): ConditionField => {
      const record = f.object === "contact" ? "contact" : "deal";
      const key = `${record}.custom.${f.key}`;
      const type = CUSTOM_TYPES[f.type] ?? "text";
      const choices = f.type === "boolean" ? ["true", "false"] : Array.isArray(f.options) ? f.options.filter((o): o is string => typeof o === "string") : [];
      return { key, label: conditionLabel(key, options.fields), record, type, ...(type === "choice" ? { options: choices } : {}) };
    });
  return [...CONDITION_FIELDS, ...custom];
}

// A choice field's values with the words the owner sees: the client's pipelines and stages, the workflow's own triggers, the options.
function choicesOf(field: ConditionField | undefined, options: Pick<BuilderOptions, "pipelines">, def: Pick<WorkflowDefinition, "triggers">, names: DescribeNames): [string, string][] {
  if (field?.key === "deal.pipeline_key") return options.pipelines.map((p) => [p.key, p.name]);
  if (field?.key === "deal.stage_key") {
    // a stage key can be in more than one pipeline: one choice, naming them all
    const stages = new Map<string, { name: string; pipelines: string[] }>();
    for (const p of options.pipelines) for (const s of p.stages) stages.set(s.key, { name: stages.get(s.key)?.name ?? s.name, pipelines: [...(stages.get(s.key)?.pipelines ?? []), p.name] });
    return [...stages].map(([key, s]) => [key, `${s.name} (${s.pipelines.join(", ")})`]);
  }
  if (field?.key === "run.trigger") return def.triggers.map((t) => [t.id, triggerSummary(t, names)]);
  return (field?.options ?? []).map((o) => [o, (field?.record === "invoice" ? INVOICE_WORDS[o] : undefined) ?? CHOICE_WORDS[o] ?? o]);
}

function opsFor(field: ConditionField | undefined): ConditionOp[] {
  switch (field?.type) {
    case "tags":
      return ["contains", "neq", "is_empty", "not_empty"];
    case "number":
    case "money":
      return field.key === "contact.score" ? ["gte", "lte", "eq", "neq"] : ["gte", "lte", "eq", "neq", "is_empty", "not_empty"]; // a score is never empty (Task 71)
    case "date":
      // when a record was made counts in days; a date field also compares with a date
      return field.key.endsWith(".created_at") ? DAY_OPS : [...DAY_OPS, "gte", "lte", "eq", "is_empty", "not_empty"];
    case "choice":
      return field.key === "run.trigger" ? ["eq", "neq"] : ["eq", "neq", "is_empty", "not_empty"];
    default:
      return ["eq", "neq", "is_empty", "not_empty"];
  }
}

// A condition whose value fits its field and operator, so the draft always saves: the value is kept when it still fits, else a default.
export function fitted(field: ConditionField | undefined, op: ConditionOp, previous: Condition, choices: [string, string][], zone: string): Condition {
  const base = { field: field?.key ?? previous.field, op };
  if (NO_VALUE_OPS.includes(op)) return base;
  const value = previous.field === base.field ? previous.value : undefined;
  if (DAY_OPS.includes(op)) return { ...base, value: typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 30 };
  switch (field?.type) {
    case "number":
    case "money":
      return { ...base, value: typeof value === "number" ? value : 0 };
    case "date":
      return { ...base, value: typeof value === "string" && (/^\d{4}-\d{2}-\d{2}$/.test(value) || value === "now") ? value : localDate(new Date(), zone) };
    case "choice":
      return { ...base, value: value !== undefined && choices.some(([v]) => v === String(value)) ? String(value) : (choices[0]?.[0] ?? "") };
    default:
      return { ...base, value: typeof value === "string" ? value : "" };
  }
}

// An amount typed freely: what is typed stays on screen, and only a number reaches the condition (money in dollars, kept in cents).
function AmountField({ id, label, name, value, money, onChange }: { id: string; label: string; name: string; value: number | undefined; money: boolean; onChange: (value: number) => void }) {
  const parse = (text: string): number | null => {
    const plain = text.replace(/[$,\s]/g, "");
    if (money) return toCents(plain);
    return /^-?\d+(\.\d+)?$/.test(plain) ? Number(plain) : null;
  };
  const shown = value === undefined ? "" : String(value / (money ? 100 : 1));
  const [text, setText] = useState(shown);
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    setText(parse(text) === value ? text : shown);
  }
  return (
    <TextField
      id={id}
      label={label}
      aria-label={name}
      inputMode="decimal"
      autoComplete="off"
      value={text}
      error={parse(text) === null ? (money ? "Enter an amount like 5000 or 49.99" : "Enter a number") : null}
      onChange={(event) => {
        setText(event.target.value);
        const next = parse(event.target.value);
        if (next !== null) onChange(next);
      }}
    />
  );
}

function ConditionRow({ id, n, condition, fields, onChange, onRemove }: { id: string; n: number; condition: Condition; fields: ConditionField[]; onChange: (c: Condition) => void; onRemove: () => void }) {
  const { options, def, timezone, names } = useBuilder();
  const field = fields.find((f) => f.key === condition.field);
  const ops = opsFor(field);
  const choices = choicesOf(field, options, def, names);
  const value = condition.value;
  const set = (next: Condition["value"]) => onChange({ ...condition, value: next });
  let input: ReactNode = null;
  if (DAY_OPS.includes(condition.op)) {
    input = <NumberField id={`${id}-days`} label="Days" name={`Days for condition ${n}`} value={typeof value === "number" ? value : undefined} min={1} max={36_500} onChange={(days) => days !== undefined && set(days)} />;
  } else if (!NO_VALUE_OPS.includes(condition.op)) {
    if (field?.type === "money" || field?.type === "number") {
      const money = field.type === "money";
      const label = money ? "Amount in dollars" : "Number";
      input = <AmountField id={`${id}-value`} label={label} name={`${label} for condition ${n}`} money={money} value={typeof value === "number" ? value : undefined} onChange={set} />;
    } else if (field?.type === "date") {
      // Task 92-10b (C117): "now" is a choice of its own, never an empty date box that a fixed day silently replaces once filled in
      const now = value === "now";
      const date = <TextField id={`${id}-value`} label="Date" aria-label={`Date for condition ${n}`} type="date" value={typeof value === "string" && !now ? value : ""} onChange={(event) => set(event.target.value)} />;
      input =
        now || NOW_FIELDS.has(field.key) ? (
          <>
            <SelectField id={`${id}-when`} label="Compared with" aria-label={`Compared with, condition ${n}`} value={now ? "now" : "date"} onChange={(event) => set(event.target.value === "now" ? "now" : localDate(new Date(), timezone))}>
              <option value="now">Now, when this step runs</option>
              <option value="date">A date</option>
            </SelectField>
            {!now && date}
          </>
        ) : (
          date
        );
    } else if (field?.type === "choice") {
      const known = choices.some(([v]) => v === String(value));
      input = (
        <SelectField id={`${id}-value`} label="Value" aria-label={`Value of condition ${n}`} value={String(value ?? "")} onChange={(event) => set(event.target.value)}>
          {!known && <option value={String(value ?? "")}>{value === "" || value === undefined ? "Choose one" : "A choice that is not available"}</option>}
          {choices.map(([v, words]) => <option key={v} value={v}>{words}</option>)}
        </SelectField>
      );
    } else {
      input = (
        <>
          <TextField
            id={`${id}-value`}
            label="Value"
            aria-label={`Value of condition ${n}`}
            autoComplete="off"
            list={field?.type === "tags" ? `${id}-tags` : undefined}
            value={typeof value === "string" ? value : String(value ?? "")}
            onChange={(event) => set(event.target.value)}
          />
          {field?.type === "tags" && (
            <datalist id={`${id}-tags`}>
              {options.tags.map((tag) => <option key={tag} value={tag} />)}
            </datalist>
          )}
        </>
      );
    }
  }
  return (
    <div className="flex min-w-0 flex-wrap items-end gap-2">
      <SelectField
        id={`${id}-field`}
        label="Field"
        aria-label={`Field of condition ${n}`}
        value={condition.field}
        onChange={(event) => {
          const next = fields.find((f) => f.key === event.target.value);
          onChange(fitted(next, opsFor(next)[0]!, condition, choicesOf(next, options, def, names), timezone));
        }}
      >
        {!field && <option value={condition.field}>A field this client does not have</option>}
        {RECORDS.map(([record, words]) => {
          const group = fields.filter((f) => f.record === record);
          return group.length ? (
            <optgroup key={record} label={words}>
              {group.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
            </optgroup>
          ) : null;
        })}
      </SelectField>
      <SelectField id={`${id}-op`} label="Compare" aria-label={`Compare condition ${n}`} value={condition.op} onChange={(event) => onChange(fitted(field, event.target.value as ConditionOp, condition, choices, timezone))}>
        {!ops.includes(condition.op) && <option value={condition.op}>{opWords(condition.op, field?.type)}</option>}
        {ops.map((op) => <option key={op} value={op}>{opWords(op, field?.type)}</option>)}
      </SelectField>
      {input}
      <Button type="button" variant="outline" size="sm" onClick={onRemove}>
        Remove<span className="sr-only"> condition {n}</span>
      </Button>
    </div>
  );
}

// A path's (or a condition wait's) conditions: sets joined by OR, each a list of conditions joined by AND (GoHighLevel's If/Else groups),
// and the sentence they make, after `lead`. Every control is a native field with its own name, so the whole editor works from the keyboard.
export function ConditionSets({ id, legend, lead, when, onChange }: { id: string; legend: string; lead: string; when: BranchWhen; onChange: (when: BranchWhen) => void }) {
  const { options, def, names } = useBuilder();
  const fields = conditionFields(options);
  const sets = when.any;
  const setSets = (next: BranchWhen["any"]) => onChange({ any: next });
  const setSet = (at: number, all: Condition[]) => setSets(sets.map((set, i) => (i === at ? { all } : set)));
  // a value in the owner's words: a stage, a trigger or an option by its name, a custom money field in dollars
  const words = (key: string, value: string) => {
    const field = fields.find((f) => f.key === key);
    if (field?.type === "choice") {
      const found = choicesOf(field, options, def, names).find(([v]) => v === value)?.[1];
      if (found === undefined) return key === "run.trigger" ? "a trigger it no longer has" : "a choice that is not available"; // the gallery's words (C142 d)
      return key === "run.trigger" ? triggerValue(found) : found; // the trigger's sentence is quoted here, as in the gallery (M3)
    }
    return field?.type === "money" && key !== "deal.value_cents" && !Number.isNaN(Number(value)) ? dollars(Number(value)) : undefined;
  };
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="text-sm font-medium">{legend}</legend>
      {sets.map((set, s) => (
        <Fragment key={s}>
          {s > 0 && <p className="text-sm font-medium">Or</p>}
          <fieldset className="flex min-w-0 flex-col gap-2 rounded-md border p-2">
            <legend className="px-1 text-sm">{s === 0 ? "All of these are true" : `Or all of these are true (set ${s + 1})`}</legend>
            {set.all.length === 0 && <p className="meta">No conditions yet: every run matches this set.</p>}
            {set.all.map((condition, k) => (
              <Fragment key={k}>
                {k > 0 && <p className="text-sm font-medium">And</p>}
                <ConditionRow
                  id={`${id}-s${s}-c${k}`}
                  n={k + 1}
                  condition={condition}
                  fields={fields}
                  onChange={(next) => setSet(s, set.all.map((c, j) => (j === k ? next : c)))}
                  onRemove={() => setSet(s, set.all.filter((_, j) => j !== k))}
                />
              </Fragment>
            ))}
            <div className="flex flex-wrap gap-2">
              {set.all.length < BRANCH_LIMITS.conditions && (
                <Button type="button" variant="outline" size="sm" onClick={() => setSet(s, [...set.all, NEW_CONDITION])}>
                  Add a condition
                </Button>
              )}
              {sets.length > 1 && (
                <Button type="button" variant="outline" size="sm" onClick={() => setSets(sets.filter((_, j) => j !== s))}>
                  Remove set {s + 1}
                </Button>
              )}
            </div>
          </fieldset>
        </Fragment>
      ))}
      {sets.length < BRANCH_LIMITS.sets && (
        <div>
          {/* a new set starts with a condition: an empty one would take every run */}
          <Button type="button" variant="outline" size="sm" onClick={() => setSets([...sets, { all: [NEW_CONDITION] }])}>
            Or match this set instead
          </Button>
        </div>
      )}
      <p className="text-sm break-words">
        {lead}: {describeWhen(when, (key) => conditionLabel(key, options.fields), words)}
      </p>
      {/* EN71: which deal a contact workflow's deal conditions read (a deal workflow reads its own deal; a whole-business run has no contact) */}
      {readsLatestDeal(def.settings.subject, when) && (
        <p className="meta">Deal conditions read the contact&apos;s most recently updated deal, open, won or lost.</p>
      )}
    </fieldset>
  );
}

// ---------------------------------------------------------------- the "+" on the line

export const addButtonId = (list: ListRef, index: number) => `add-${listKey(list)}-${index}`;

// "+": a round button on the line, named for where it adds ("Add a step after Send a text"). Pressed, it opens the step picker in the side
// panel (Task 95i, step-picker.tsx); closing the picker hands focus back to it. `place` is the picker's line on where the step goes.
export function AddStep({ list, index, where, place }: { list: ListRef; index: number; where: string; place: string }) {
  const builder = useBuilder();
  const id = addButtonId(list, index);
  const picking = builder.picking === id;
  return (
    <button
      id={id}
      type="button"
      className="flow-add"
      aria-label={`Add a step ${where}`}
      title={`Add a step ${where}`}
      aria-expanded={picking}
      aria-controls={picking ? "step-panel" : undefined}
      aria-haspopup={builder.sheet ? "dialog" : undefined}
      onClick={() => builder.pick(list, index, place)}
    >
      <Plus aria-hidden="true" className="size-3.5" />
    </button>
  );
}

// ---------------------------------------------------------------- a step's fields (the side panel, Task 95g)

export const cardId = (nodeId: string) => `step-${nodeId}`;

// Removing steps that hold steps of their own asks first (the draft has no undo).
export const stepsWords = (count: number) => (count === 1 ? "1 step" : `${count} steps`);
const steps = stepsWords;
export const agreed = (question: string) => window.confirm(question);
/** How many steps a step holds (its paths', its timeout's, its "if it fails"): deleting it deletes them too. */
export const stepsInside = (node: Node) => walkNodes({ nodes: [node] }).length - 1;

export function CardError({ id, message }: { id: string; message: string | undefined }) {
  if (!message) return null;
  return (
    <p id={id} className="flex items-start gap-1.5 text-sm text-destructive">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {message}
    </p>
  );
}

// A part of the panel with a heading of its own (a path of an if/else, a split's path).
function PanelGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-3 border-t pt-4">
      <h3 className="text-sm font-semibold [overflow-wrap:anywhere]">{title}</h3>
      {children}
    </div>
  );
}

// A row of the panel that says its current choice ("If this step fails · Create a task") and opens to change it.
function MoreRow({ title, choice, children }: { title: string; choice: string; children: ReactNode }) {
  return (
    <details className="group border-t pt-3">
      <summary className="flex min-h-8 cursor-pointer list-none items-center justify-between gap-3 rounded-sm text-sm font-medium [&::-webkit-details-marker]:hidden">
        <span>{title}</span>
        <span className="flex items-center gap-1 text-right font-normal text-muted-foreground">
          {choice}
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
        </span>
      </summary>
      <div className="flex min-w-0 flex-col gap-4 pt-3">{children}</div>
    </details>
  );
}

// "What kind of text is this?": two plain choices. A status-only client never sends a marketing text (FR80, gate 2a): not offered.
const PURPOSES = [
  ["transactional", "About something they asked for", "Sends to anyone who has not opted out."],
  ["marketing", "Marketing", "Only sends to contacts who agreed to marketing."],
] as const;
function PurposeField({ node, sends, set }: { node: Extract<Node, { type: "action" }>; sends: "sms" | "email"; set: (purpose: "marketing" | "transactional") => void }) {
  const { statusOnly } = useBuilder();
  const offered = PURPOSES.filter(([value]) => value !== "marketing" || !(statusOnly && sends === "sms") || node.purpose === "marketing");
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={`${node.id}-purpose-hint`}>
      <legend className="mb-1 text-sm font-medium">What kind of {sends === "sms" ? "text" : "email"} is this?</legend>
      {offered.map(([value, words, does]) => (
        <label
          key={value}
          htmlFor={`${node.id}-purpose-${value}`}
          className="flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2.5 text-sm has-checked:border-primary has-checked:bg-surface-2"
        >
          <input
            id={`${node.id}-purpose-${value}`}
            type="radio"
            name={`${node.id}-purpose`}
            className="mt-0.5 size-4 shrink-0"
            checked={node.purpose === value}
            onChange={() => set(value)}
          />
          <span className="flex flex-col">
            <span className="font-medium">{words}</span>
            <span className="meta">{does}</span>
          </span>
        </label>
      ))}
      <p id={`${node.id}-purpose-hint`} className="text-sm text-muted-foreground">
        {statusOnly && sends === "sms" ? "This client's customers get texts about their own file only." : "Marketing needs the contact's marketing consent."}
      </p>
    </fieldset>
  );
}

/** The fields of one step, as the side panel shows them. The steps a step holds (its paths, its timeout, its "if it fails") are drawn on the
 *  flow, not here. */
// ---------------------------------------------------------------- the AI steps (Task 33)

/** Why an AI step will not run for this client, in the words its card and panel show, or null when it can. */
export const aiNeedWords = (ai: BuilderAi): string | null =>
  ai?.access === "off" ? "AI steps are off for funding and credit clients" : ai?.access === "addon" ? "Needs AI Plus or AI Pro" : null;

// The top of an AI step's panel: what keeps it from running, or this month's AI spending against the cap (a native meter).
function AiStatus({ id }: { id: string }) {
  const { ai, clientId, canManage } = useBuilder();
  const need = aiNeedWords(ai);
  if (need)
    return (
      <p role="note" className="ai-note">
        <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>
          <b className="font-semibold">{need}.</b>{" "}
          {ai?.access === "addon" ? (
            <>
              This step will not run until the client has AI Plus or AI Pro on its{" "}
              {canManage ? <AppLink href={`/clients/${clientId}/settings/plan`}>plan</AppLink> : "plan"}
              , or the AI add-on. {canManage ? "" : "An owner or admin can change the plan. "}You can still build it.
            </>
          ) : (
            "This step will not run for this client."
          )}
        </span>
      </p>
    );
  if (!ai) return null;
  // Ruling EN970 (F2-P): no monthly cap on our own agency's accounts
  if (ai.capCents === null)
    return (
      <div className="ai-use">
        <p className="flex items-baseline justify-between gap-2 text-sm tabular-nums">
          <span className="font-medium">AI this month</span>
          <span>{formatMoney(ai.usedCents)}</span>
        </p>
        <p className="text-xs leading-5 text-muted-foreground">{"No monthly cap: this is one of our own agency's accounts."}</p>
      </div>
    );
  const words = `${formatMoney(ai.usedCents)} of ${formatMoney(ai.capCents)}`;
  return (
    <div className="ai-use">
      <p className="flex items-baseline justify-between gap-2 text-sm tabular-nums">
        <span id={`${id}-ai-use`} className="font-medium">AI this month</span>
        <span>{words}</span>
      </p>
      <meter className="ai-meter" min={0} max={Math.max(ai.capCents, 1)} high={Math.max(ai.capCents, 1) * 0.9} value={Math.min(ai.usedCents, ai.capCents)} aria-labelledby={`${id}-ai-use`} aria-valuetext={`${words} used`} />
      <p className="text-xs leading-5 text-muted-foreground">
        At the cap, AI steps stop until the 1st of next month. The cap is in{" "}
        <AppLink href={`/clients/${clientId}/settings/connections#rules-title`}>Sending rules</AppLink>
        .
      </p>
    </div>
  );
}

export function StepFields({ node }: { node: Node }) {
  const builder = useBuilder();
  const { statusOnly, timezone, def } = builder;
  const update = (change: (node: Node) => Node) => builder.update(node.id, change);
  switch (node.type) {
    case "action": {
      const spec = actionSpec(node.kind);
      if (!spec) return <p className="text-sm">This step is not available any more. Delete it, or restore an earlier version.</p>;
      const params = paramsOf(node.params);
      const failMode = node.on_fail?.mode ?? spec.defaultOnFail;
      const set = (patch: Partial<typeof node>) => update((n) => (n.type === "action" ? { ...n, ...patch } : n));
      const setParams = (next: Params) => set({ params: next });
      // Task 30's email in place of a text: a collapsed row of its own
      const fallback = spec.fields.filter((f) => f.key.startsWith("email_fallback."));
      const main = spec.fields.filter((f) => !f.key.startsWith("email_fallback."));
      return (
        <>
          {spec.group === "AI" && <AiStatus id={node.id} />}
          {node.kind === "calc" ? (
            <CalcFields id={node.id} params={params} onChange={setParams} />
          ) : (
            <ParamFields id={node.id} fields={main} params={params} textFields={spec.textFields} sends={spec.sends} where="step" onChange={setParams} />
          )}
          {spec.group === "AI" && (
            <p className="flex gap-2 text-sm leading-5 text-muted-foreground">
              <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              The AI never writes amounts, asks for card numbers or promises results, and reads only the values chosen here.
            </p>
          )}
          {spec.sends && <PurposeField node={node} sends={spec.sends} set={(purpose) => set({ purpose })} />}
          {spec.sends && statusOnly && (
            <SelectField
              id={`${node.id}-class`}
              label="Message type"
              hint={spec.sends === "sms" && !node.content_class ? "Texts to this client's customers need a message type." : undefined}
              value={node.content_class ?? ""}
              onChange={(event) => set({ content_class: (event.target.value || undefined) as keyof typeof CONTENT_WORDS | undefined })}
            >
              <option value="">Choose one</option>
              {Object.entries(CONTENT_WORDS).map(([value, words]) => <option key={value} value={value}>{words}</option>)}
            </SelectField>
          )}
          {fallback.length > 0 && (
            <MoreRow title="If a text cannot go out" choice={params.email_fallback ? "Send an email instead" : "Nothing else is sent"}>
              <ParamFields id={node.id} fields={fallback} params={params} textFields={spec.textFields} sends="email" where="step" onChange={setParams} />
            </MoreRow>
          )}
          <MoreRow title="If this step fails" choice={ON_FAIL_WORDS[failMode]}>
            <SelectField
              id={`${node.id}-fail`}
              label="What if it fails"
              value={failMode}
              onChange={(event) => {
                const mode = event.target.value as OnFail["mode"];
                const lost = node.on_fail?.mode === "path" ? walkNodes({ nodes: node.on_fail.nodes }).length : 0;
                if (lost && !agreed(`Delete the ${steps(lost)} that run if it fails?`)) return;
                set({ on_fail: mode === "path" ? { mode, nodes: [] } : { mode } });
              }}
            >
              {Object.entries(ON_FAIL_WORDS).map(([mode, words]) => <option key={mode} value={mode}>{words}</option>)}
            </SelectField>
            {node.on_fail?.mode === "task" && (
              <TextField
                id={`${node.id}-fail-title`}
                label="Task title (optional)"
                autoComplete="off"
                value={node.on_fail.title ?? ""}
                onChange={(event) => set({ on_fail: { mode: "task", ...(event.target.value ? { title: event.target.value } : {}) } })}
              />
            )}
            {node.on_fail?.mode === "path" && <p className="meta">Its steps are on the flow, in the lane “If it fails” under this step.</p>}
          </MoreRow>
        </>
      );
    }
    case "wait":
      return <WaitBody node={node} update={update} zone={timezone} />;
    case "if_else": {
      const setBranches = (change: (branches: Branches) => Branches) => update((n) => (n.type === "if_else" ? { ...n, branches: change(n.branches) } : n));
      return (
        <>
          <p className="meta">Each run takes the first path whose conditions it meets. Each path&apos;s steps are on the flow, in its lane.</p>
          {node.branches.map((branch, i) => {
            const name = branch.label.trim() || `Path ${i + 1}`;
            return (
              <PanelGroup key={i} title={name}>
                <TextField
                  id={`${node.id}-b${i}-label`}
                  label="Path name"
                  autoComplete="off"
                  value={branch.label}
                  onChange={(event) => setBranches((branches) => branches.map((b, j) => (j === i ? { ...b, label: event.target.value } : b)))}
                />
                <ConditionSets
                  id={`${node.id}-b${i}`}
                  legend={`Takes ${name} when`}
                  lead="Takes this path when"
                  when={branch.when}
                  onChange={(when) => setBranches((branches) => branches.map((b, j) => (j === i ? { ...b, when } : b)))}
                />
                {node.branches.length > 1 && (
                  <div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const lost = walkNodes({ nodes: branch.nodes }).length;
                        if (lost && !agreed(`Remove this path and its ${steps(lost)}?`)) return;
                        setBranches((branches) => branches.filter((_, j) => j !== i));
                      }}
                    >
                      Remove this path<span className="sr-only"> ({name})</span>
                    </Button>
                  </div>
                )}
              </PanelGroup>
            );
          })}
          {node.branches.length < 10 && (
            <div>
              <Button type="button" variant="outline" size="sm" onClick={() => setBranches((branches) => [...branches, newPath(branches.length + 1)])}>
                Add a path
              </Button>
            </div>
          )}
          {/* the fixed path for every run no other path takes (GoHighLevel's "None" branch) */}
          <PanelGroup title="Everyone else">
            <p className="meta">Runs that match no path take the steps in the lane “Everyone else”.</p>
          </PanelGroup>
        </>
      );
    }
    case "split":
      return <SplitBody node={node} update={update} />;
    case "go_to": {
      const set = (patch: Partial<typeof node>) => update((n) => (n.type === "go_to" ? { ...n, ...patch } : n));
      const targets = walkNodes(def).map(({ node: step }, i) => [step.id, `Step ${i + 1}: ${stepLabel(step)}`] as const).filter(([id]) => id !== node.id);
      return (
        <>
          <SelectField id={`${node.id}-target`} label="Go back to" value={node.target} onChange={(event) => set({ target: event.target.value })}>
            <option value="">Choose a step</option>
            {targets.map(([id, words]) => <option key={id} value={id}>{words}</option>)}
          </SelectField>
          <NumberField id={`${node.id}-max`} label="At most this many times" value={node.max} min={1} max={20} onChange={(max) => max !== undefined && set({ max })} />
        </>
      );
    }
    case "exit":
      return <p className="text-sm">The run ends here.</p>;
    case "approval":
      return <ApprovalFields node={node} update={update} />;
  }
}

// ---------------------------------------------------------------- "Wait for approval" (EN216, Task 32's node as is)

// The drafts it reviews (each "Write a reply with AI" step's name in this workflow, ticked), who decides (owners and admins, or one person),
// and how long it waits. A timed-out approval sends nothing: its own steps run, then the run ends (Task 32 carry 1).
function ApprovalFields({ node, update }: { node: Extract<Node, { type: "approval" }>; update: (change: (node: Node) => Node) => void }) {
  const { def, options } = useBuilder();
  const set = (patch: Partial<typeof node>) => update((n) => (n.type === "approval" ? { ...n, ...patch } : n));
  const written = walkNodes(def).flatMap(({ node: step }) => (step.type === "action" && step.kind === "ai_draft" && typeof paramsOf(step.params).name === "string" ? [paramsOf(step.params).name as string] : []));
  const names = [...new Set([...written, ...node.reviews])];
  const who = "user_id" in node.approver ? node.approver.user_id : "";
  return (
    <>
      <fieldset className="flex min-w-0 flex-col gap-1.5">
        <legend className="text-sm font-medium">Drafts to review</legend>
        {names.length === 0 ? (
          <p className="text-sm text-muted-foreground">No draft yet. Add a &quot;Write a reply with AI&quot; step before this one; its draft is reviewed here.</p>
        ) : (
          names.map((name) => (
            <Check
              key={name}
              id={`${node.id}-review-${name}`}
              label={`The draft "${name}"`}
              checked={node.reviews.includes(name)}
              onChange={(on) => set({ reviews: on ? [...node.reviews, name] : node.reviews.filter((r) => r !== name) })}
            />
          ))
        )}
        <p className="text-sm text-muted-foreground">The person can edit a draft before approving it. A later step sends only the approved text.</p>
      </fieldset>
      <SelectField
        id={`${node.id}-approver`}
        label="Who approves"
        value={who}
        onChange={(event) => set({ approver: event.target.value ? { user_id: event.target.value } : { role: "owner_or_admin" } })}
      >
        <option value="">Any owner or admin</option>
        {options.team.map((member) => <option key={member.id} value={member.id}>{member.email}</option>)}
      </SelectField>
      <NumberField
        id={`${node.id}-hours`}
        label="Wait at most (hours)"
        hint="From 1 to 168 hours (7 days). If no one approves in time, nothing is sent: the steps under “If no one approves” run, then the workflow ends."
        value={node.timeout_hours}
        min={1}
        max={168}
        unit="hours"
        onChange={(hours) => hours !== undefined && set({ timeout_hours: hours })}
      />
    </>
  );
}

// ---------------------------------------------------------------- the A/B split (Task 75)

// A path's name typed freely: what is typed stays on screen, and only a name of 1 to 40 characters reaches the step (a draft that holds
// an empty name does not save).
function PathName({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    setShown(value);
    setText(value);
  }
  return (
    <TextField
      id={id}
      label="Path name"
      autoComplete="off"
      maxLength={40}
      value={text}
      error={text.trim() === "" ? "Name each path" : null}
      onChange={(event) => {
        setText(event.target.value);
        if (event.target.value.trim() !== "") onChange(event.target.value);
      }}
    />
  );
}

// "Split the traffic": 2 to 5 paths, each with a share in percent and steps of its own. A contact takes one path by a hash of the workflow, the step and
// the contact (split.ts), so it always takes the same one again. The shares start equal and are shared out equally again whenever a path is
// added or removed; they must add up to 100 before publishing, and the card says so as it stands. The runs per path of the last 30 days sit
// under the paths.
function SplitBody({ node, update }: { node: Extract<Node, { type: "split" }>; update: (change: (node: Node) => Node) => void }) {
  const builder = useBuilder();
  const setPaths = (change: (paths: SplitPaths) => SplitPaths) => update((n) => (n.type === "split" ? { ...n, paths: change(n.paths) } : n));
  const total = node.paths.reduce((sum, path) => sum + path.percent, 0);
  const nameOf = (i: number) => node.paths[i]?.label.trim() || `Path ${i + 1}`;
  const counts = builder.splits[node.id] ?? {};
  const noun = splitNoun(builder.def.settings.subject); // "contact" or "deal"
  // said once: at the top of the card when a publish check already said it (CardError), else below the paths
  const published = builder.errors[node.id] === SPLIT_TOTAL_WORDS;
  const totalId = `${node.id}-total`;
  const errorId = total === 100 ? undefined : published ? `${node.id}-error` : totalId;
  const equal = (paths: SplitPaths) => paths.map((path, i) => ({ ...path, percent: equalShares(paths.length)[i]! }));
  // After a path is added or taken away, focus goes to a path's name (the new one, or the one before the one taken away), and the new
  // shares are announced (the builder's polite live line).
  const focusPath = useRef<number | null>(null);
  useEffect(() => {
    if (focusPath.current === null) return;
    document.getElementById(`${node.id}-p${focusPath.current}-label`)?.focus();
    focusPath.current = null;
  }, [node.id, node.paths]);
  const shared = (paths: SplitPaths) => `Percents shared out again: ${paths.map((path) => path.percent).join(", ")}.`;
  return (
    <>
      <p className="meta">Each {noun} takes one of these paths, and always the same one again. The percents must add up to 100. Each path&apos;s steps are on the flow, in its lane.</p>
      {node.paths.map((path, i) => (
        <PanelGroup key={path.id} title={`${nameOf(i)} (${path.percent}%)`}>
          <div className="flex flex-wrap items-end gap-2">
            <PathName id={`${node.id}-p${i}-label`} value={path.label} onChange={(label) => setPaths((paths) => paths.map((p) => (p.id === path.id ? { ...p, label } : p)))} />
            <NumberField
              id={`${node.id}-p${i}-percent`}
              label="Percent"
              name={`Percent for ${nameOf(i)}`}
              value={path.percent}
              min={1}
              max={99}
              errorId={errorId}
              onChange={(percent) => percent !== undefined && setPaths((paths) => paths.map((p) => (p.id === path.id ? { ...p, percent } : p)))}
            />
          </div>
          {node.paths.length > SPLIT_PATHS.min && (
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  const lost = walkNodes({ nodes: path.nodes }).length;
                  if (lost && !agreed(`Remove this path and its ${steps(lost)}?`)) return;
                  const left = equal(node.paths.filter((p) => p.id !== path.id));
                  setPaths(() => left);
                  focusPath.current = Math.max(i - 1, 0);
                  builder.announce(`Removed ${nameOf(i)}. ${shared(left)}`);
                }}
              >
                Remove this path<span className="sr-only"> ({nameOf(i)})</span>
              </Button>
            </div>
          )}
        </PanelGroup>
      ))}
      {node.paths.length < SPLIT_PATHS.max && (
        <div className="flex flex-col gap-1">
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                // the next letter after the ones in use by position, skipping a name already taken
                const letter = [...PATH_LETTERS.slice(node.paths.length), ...PATH_LETTERS].find((l) => !node.paths.some((p) => p.label === `Path ${l}`)) ?? String(node.paths.length + 1);
                const added = equal([...node.paths, { id: newPathId(), label: `Path ${letter}`, percent: 1, nodes: [] }]);
                setPaths(() => added);
                focusPath.current = added.length - 1;
                builder.announce(`Added Path ${letter}. ${shared(added)}`);
              }}
            >
              Add a path
            </Button>
          </div>
          <p className="meta">Adding or removing a path shares the percents out equally again.</p>
        </div>
      )}
      <p className="text-sm">Total: {total}%</p>
      {total !== 100 && !published && <FormError id={totalId} message={SPLIT_TOTAL_WORDS} />}
      <p className="text-sm break-words">
        {node.paths.map((path, i) => `${nameOf(i)} (${path.percent}%): ${counts[path.id] ?? 0}`).join(" · ")} in the last 30 days
      </p>
    </>
  );
}

const UNITS = [
  ["minutes", 1],
  ["hours", 60],
  ["days", 1440],
] as const;

type WaitNode = Extract<Node, { type: "wait" }>;

// The minutes after which a wait gives up and runs its "if it does not happen in time" steps: timeout_minutes, else max_days (EN18).
export const waitTimeout = (node: WaitNode): number =>
  ("timeout_minutes" in node.wait ? node.wait.timeout_minutes : undefined) ?? node.max_days * 1_440;

// Sets the timeout that applies (saved as timeout_minutes, which the engine reads first), at most the 365-day cap. The wait's hard limit
// (max_days) grows to cover it, so the draft stays valid; it never shrinks.
export const withWaitTimeout = (node: WaitNode, minutes: number): WaitNode => {
  if (node.wait.kind !== "event" && node.wait.kind !== "conditions") return node;
  const capped = Math.min(minutes, LIMITS.waitMaxDays * 1_440);
  return { ...node, wait: { ...node.wait, timeout_minutes: capped }, max_days: Math.min(LIMITS.waitMaxDays, Math.max(node.max_days, Math.ceil(capped / 1_440))) };
};

// Task R6b-2: a business-days wait of `days`. Its hard limit (max_days) grows past the most calendar days they can take with weekends
// (businessDaysSpan, the publish check's WAIT_TOO_LONG), so the draft stays valid; it never shrinks. 250 business days fit the 365-day cap.
export const withBusinessDays = (node: WaitNode, days: number): WaitNode => ({
  ...node,
  wait: { kind: "business_days", days },
  max_days: Math.min(LIMITS.waitMaxDays, Math.max(node.max_days, businessDaysSpan(days) + 1)),
});

// "Stop waiting after": one amount in minutes, hours or days, for the timeout in effect.
function TimeoutField({ node, label, update }: { node: WaitNode; label: string; update: (change: (node: Node) => Node) => void }) {
  const minutes = waitTimeout(node);
  const [unit, setUnit] = useState<(typeof UNITS)[number]>(() => [...UNITS].reverse().find(([, size]) => minutes % size === 0) ?? UNITS[0]);
  const set = (next: number) => update((n) => (n.type === "wait" ? withWaitTimeout(n, next) : n));
  return (
    <div className="flex flex-wrap items-end gap-2">
      <NumberField
        key={unit[0]}
        id={`${node.id}-timeout`}
        label={label}
        value={minutes / unit[1]}
        min={1}
        max={Math.floor((LIMITS.waitMaxDays * 1_440) / unit[1])}
        onChange={(amount) => amount !== undefined && set(amount * unit[1])}
      />
      <SelectField
        id={`${node.id}-timeout-unit`}
        label="Unit"
        value={unit[0]}
        onChange={(event) => {
          const next = UNITS.find(([name]) => name === event.target.value) ?? UNITS[2];
          setUnit(next);
          set(Math.max(1, Math.round(minutes / unit[1])) * next[1]);
        }}
      >
        {UNITS.map(([name]) => <option key={name} value={name}>{name}</option>)}
      </SelectField>
    </div>
  );
}

// A time of day typed freely: what is typed stays on screen, and only a whole "HH:MM" reaches the step.
function TimeField({ id, label, hint, value, onChange }: { id: string; label: string; hint: string; value: string; onChange: (value: string) => void }) {
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    setShown(value);
    setText(value);
  }
  return (
    <TextField
      id={id}
      label={label}
      type="time"
      hint={hint}
      value={text}
      error={TIME_OF_DAY.test(text) ? null : "Choose a time"}
      onChange={(event) => {
        setText(event.target.value);
        if (TIME_OF_DAY.test(event.target.value)) onChange(event.target.value);
      }}
    />
  );
}

// Days of the month typed as numbers ("1, 15"): what is typed stays on screen, and only days from 1 to 28, each once, reach the step.
function MonthDaysField({ id, days, onChange }: { id: string; days: number[]; onChange: (days: number[]) => void }) {
  const parse = (text: string): number[] | null => {
    const parts = text.split(/[\s,]+/).filter(Boolean);
    const numbers = parts.map(Number);
    return numbers.every((n) => Number.isInteger(n) && n >= 1 && n <= 28) ? [...new Set(numbers)].sort((a, b) => a - b) : null;
  };
  const [text, setText] = useState(days.join(", "));
  const [shown, setShown] = useState(days);
  if (days !== shown) {
    setShown(days);
    if (parse(text)?.join() !== days.join()) setText(days.join(", "));
  }
  return (
    <TextField
      id={id}
      label="Days of the month"
      hint="From 1 to 28, separated by commas, such as 1, 15."
      autoComplete="off"
      value={text}
      error={parse(text) ? null : "Use days from 1 to 28, separated by commas"}
      onChange={(event) => {
        setText(event.target.value);
        const next = parse(event.target.value);
        if (next) onChange(next);
      }}
    />
  );
}

// "Every Tuesday and Thursday at 9 AM": days of the week as checkboxes (or days of the month as numbers) and a time, read back as a
// sentence in the workflow's zone (settings.timezone).
function RecurringFields({ node, wait, setWait }: { node: WaitNode; wait: Extract<WaitNode["wait"], { kind: "recurring" }>; setWait: (wait: WaitNode["wait"]) => void }) {
  const { def, timezone } = useBuilder();
  const weekly = wait.month_days === undefined;
  const chosen = wait.weekdays ?? wait.month_days ?? [];
  const business = def.settings.timezone === "business";
  return (
    <>
      <SelectField
        id={`${node.id}-repeat`}
        label="Repeats on"
        value={weekly ? "week" : "month"}
        onChange={(event) => setWait(event.target.value === "month" ? { kind: "recurring", month_days: [], at: wait.at } : { kind: "recurring", weekdays: [], at: wait.at })}
      >
        <option value="week">Days of the week</option>
        <option value="month">Days of the month</option>
      </SelectField>
      {weekly ? (
        <fieldset className="flex min-w-0 flex-col gap-1.5">
          <legend className="text-sm font-medium">On these days</legend>
          <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
            {WEEKDAYS.map((name, day) => (
              <Check
                key={name}
                id={`${node.id}-day${day}`}
                label={name}
                checked={chosen.includes(day)}
                onChange={(on) => setWait({ kind: "recurring", weekdays: on ? [...chosen, day].sort((a, b) => a - b) : chosen.filter((d) => d !== day), at: wait.at })}
              />
            ))}
          </div>
        </fieldset>
      ) : (
        <MonthDaysField id={`${node.id}-month-days`} days={chosen} onChange={(month_days) => setWait({ kind: "recurring", month_days, at: wait.at })} />
      )}
      <TimeField
        id={`${node.id}-time`}
        label="At"
        hint={business ? `In the business's time zone, ${timezone}.` : "In the contact's time zone (the business's when unknown)."}
        value={wait.at}
        onChange={(at) => setWait({ ...wait, at })}
      />
      <p className="text-sm break-words">{chosen.length ? `Waits until ${recurringWords(wait, def.settings.timezone)}.` : "Choose at least one day."}</p>
    </>
  );
}

function WaitBody({ node, update, zone }: { node: WaitNode; update: (change: (node: Node) => Node) => void; zone: string }) {
  const wait = node.wait;
  const setWait = (next: WaitNode["wait"]) => update((n) => (n.type === "wait" ? { ...n, wait: next } : n));
  const unitOf = (minutes: number) => [...UNITS].reverse().find(([, size]) => minutes % size === 0) ?? UNITS[0];
  const [unit, setUnit] = useState<(typeof UNITS)[number]>(wait.kind === "duration" ? unitOf(wait.minutes) : UNITS[1]);
  if (wait.kind === "record") return <p className="text-sm">Waits for a date on the record.</p>;
  return (
    <>
      <SelectField
        id={`${node.id}-kind`}
        label="Wait"
        value={wait.kind}
        onChange={(event) => {
          const kind = event.target.value;
          const lost = "on_timeout" in wait ? walkNodes({ nodes: wait.on_timeout }).length : 0;
          if (lost && !agreed(`Delete the ${steps(lost)} that run when the wait runs out?`)) return;
          if (kind === "duration") setWait({ kind, minutes: 60 });
          if (kind === "until") setWait({ kind, at: tomorrowNine(zone) });
          if (kind === "event") setWait({ kind, event: "message.replied", on_timeout: [] });
          if (kind === "recurring") setWait({ kind, weekdays: [], at: "09:00" }); // no day ticked yet: the owner ticks theirs
          if (kind === "business_days") update((n) => (n.type === "wait" ? withBusinessDays(n, 3) : n)); // Task R6b-2
          if (kind === "conditions") setWait({ kind, when: { any: [{ all: [NEW_CONDITION] }] }, recheck_minutes: 60, on_timeout: [] });
          if (kind === "duration") setUnit(UNITS[1]);
        }}
      >
        <option value="duration">For a length of time</option>
        <option value="business_days">For a number of business days</option>
        <option value="until">Until a date and time</option>
        <option value="event">Until something happens</option>
        <option value="recurring">Until a day of the week or month</option>
        <option value="conditions">Until conditions are met</option>
      </SelectField>
      {wait.kind === "recurring" && <RecurringFields node={node} wait={wait} setWait={setWait} />}
      {wait.kind === "business_days" && (
        <NumberField
          id={`${node.id}-business-days`}
          label="Business days"
          hint="Monday to Friday, at the same time of day. Public holidays count as business days."
          value={wait.days}
          min={1}
          max={BUSINESS_DAYS_MAX}
          onChange={(days) => days !== undefined && update((n) => (n.type === "wait" ? withBusinessDays(n, days) : n))}
        />
      )}
      {wait.kind === "conditions" && (
        <>
          <ConditionSets id={`${node.id}-when`} legend="Goes on when" lead="Waits until" when={wait.when} onChange={(when) => setWait({ ...wait, when })} />
          <NumberField
            id={`${node.id}-recheck`}
            label="Check again every (minutes)"
            hint="It also checks at once when something happens to the contact or the deal."
            value={wait.recheck_minutes}
            min={15}
            max={1440}
            onChange={(minutes) => minutes !== undefined && setWait({ ...wait, recheck_minutes: minutes })}
          />
          <TimeoutField node={node} label="Give up after" update={update} />
          <p className="text-sm">
            Checks again every {wait.recheck_minutes} minutes and gives up after {duration(waitTimeout(node))}.
          </p>
          <p className="meta">The steps for when it gives up are on the flow, in the lane under this wait.</p>
        </>
      )}
      {wait.kind === "duration" && (
        <div className="flex flex-wrap items-end gap-2">
          <NumberField
            key={unit[0]}
            id={`${node.id}-amount`}
            label="Wait for"
            value={wait.minutes / unit[1]}
            min={1}
            max={Math.floor((365 * 1440) / unit[1])}
            onChange={(amount) => amount !== undefined && setWait({ kind: "duration", minutes: amount * unit[1] })}
          />
          <SelectField
            id={`${node.id}-unit`}
            label="Unit"
            value={unit[0]}
            onChange={(event) => {
              const next = UNITS.find(([name]) => name === event.target.value) ?? UNITS[1];
              setUnit(next);
              setWait({ kind: "duration", minutes: Math.max(1, Math.round(wait.minutes / unit[1])) * next[1] });
            }}
          >
            {UNITS.map(([name]) => <option key={name} value={name}>{name}</option>)}
          </SelectField>
        </div>
      )}
      {wait.kind === "until" && (
        <TextField
          id={`${node.id}-at`}
          label="Wait until"
          type="datetime-local"
          hint={`In the client's time zone, ${zone}.`}
          value={wallClock(wait.at, zone)}
          onChange={(event) => {
            const at = wallClockToIso(event.target.value, zone);
            if (at) setWait({ kind: "until", at });
          }}
        />
      )}
      {wait.kind === "event" && (
        <>
          <SelectField id={`${node.id}-event`} label="Until" value={wait.event} onChange={(event) => setWait({ ...wait, event: event.target.value })}>
            {GOAL_EVENTS.map((name) => <option key={name} value={name}>{EVENT_WORDS[name] ?? name}</option>)}
          </SelectField>
          <TimeoutField node={node} label="Stop waiting after" update={update} />
          {wait.ends_by && <p className="meta">Stops waiting {duration(Math.abs(wait.ends_by.offset_minutes))} before the appointment at the latest; then its steps run only while the appointment is still ahead.</p>}
          <p className="meta">The steps for when it does not happen in time are on the flow, in the lane under this wait.</p>
        </>
      )}
    </>
  );
}

