"use client";

import { CircleAlert } from "lucide-react";
import { createContext, type ReactNode, useContext, useEffect, useId, useRef, useState } from "react";
import { SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { actionSpec, listActions } from "@/lib/automation/catalog";
import { GOAL_EVENTS, newNodeId, type OnFail, type WorkflowDefinition, type WorkflowNode, walkNodes } from "@/lib/automation/definition";
import { stepLabel } from "@/lib/automation/describe";
import type { BuilderOptions, StepCounts } from "@/lib/automation/load";
import { senderName } from "@/lib/automation/needs";
import { PLACEHOLDERS } from "@/lib/automation/placeholders";
import { type ActionSpec, type ConnectorKey, OPTION_WORDS, type ParamField } from "@/lib/automation/registry";
import { STATUS_ONLY_REFUSED } from "@/lib/connectors/webhooks/spec";
import type { SegmentFilter } from "@/lib/segments/schema";
import { addDays, localDate, wallClockToIso } from "@/lib/time";

// The builder's step list: one card per step, in order, with "Add a step here" between them. Branches, an on_fail path and an event wait's
// timeout list are lists of their own, indented under their step. Everything works from the keyboard: steps move with Move up and Move
// down (no dragging), and focus follows the step that was added, moved or deleted.

type Node = WorkflowNode;
type Params = Record<string, unknown>;

// ---------------------------------------------------------------- the tree

// A list of steps: the workflow's own (parent null), or one held by a step: "on_fail", "on_timeout", "else" or "branch:<i>".
export type ListRef = { parent: string | null; slot: string };
const listKey = (list: ListRef) => `${list.parent ?? "root"}-${list.slot.replace(":", "")}`;

function childList(node: Node, slot: string): Node[] {
  if (slot === "on_fail" && node.type === "action" && node.on_fail?.mode === "path") return node.on_fail.nodes;
  if (slot === "on_timeout" && node.type === "wait" && node.wait.kind === "event") return node.wait.on_timeout;
  if (slot === "on_timeout" && node.type === "approval") return node.on_timeout;
  if (slot === "else" && node.type === "if_else") return node.else;
  if (slot.startsWith("branch:") && node.type === "if_else") return node.branches[Number(slot.slice(7))]?.nodes ?? [];
  return [];
}

function setChildList(node: Node, slot: string, nodes: Node[]): Node {
  if (slot === "on_fail" && node.type === "action") return { ...node, on_fail: { mode: "path", nodes } };
  if (slot === "on_timeout" && node.type === "wait" && node.wait.kind === "event") return { ...node, wait: { ...node.wait, on_timeout: nodes } };
  if (slot === "on_timeout" && node.type === "approval") return { ...node, on_timeout: nodes };
  if (slot === "else" && node.type === "if_else") return { ...node, else: nodes };
  if (slot.startsWith("branch:") && node.type === "if_else") {
    const at = Number(slot.slice(7));
    return { ...node, branches: node.branches.map((branch, i) => (i === at ? { ...branch, nodes } : branch)) };
  }
  return node;
}

const slotsOf = (node: Node): string[] => {
  if (node.type === "action") return node.on_fail?.mode === "path" ? ["on_fail"] : [];
  if (node.type === "wait") return node.wait.kind === "event" ? ["on_timeout"] : [];
  if (node.type === "if_else") return [...node.branches.map((_, i) => `branch:${i}`), "else"];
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

// ---------------------------------------------------------------- words

const EVENT_WORDS: Record<string, string> = {
  "message.replied": "They reply",
  "payment.received": "They pay",
  "appointment.booked": "They book an appointment",
  "link.clicked": "They click a link",
  "review.received": "They leave a review",
  "opportunity.stage_entered": "Their deal moves to a stage",
};
const ON_FAIL_WORDS: Record<OnFail["mode"], string> = { stop: "Stop the run", continue: "Go on to the next step", task: "Create a task", path: "Run these steps" };
const CONTENT_WORDS = { status: "Status update", document: "Document request", stip: "Stipulation request", appointment: "Appointment" } as const;
const CONNECTOR_SUFFIX: Record<Exclude<ConnectorKey, "core">, string> = { webhooks: "(add a webhook first)" };

// What the add menu offers: the registry's actions by group, then the steps that shape the flow.
const FLOW = [
  ["wait", "Wait"],
  ["if_else", "If/else"],
  ["go_to", "Go back to an earlier step"],
  ["exit", "End the workflow"],
] as const;

function newStep(choice: string, first: string | null): Node {
  const id = newNodeId();
  if (choice === "wait") return { id, type: "wait", wait: { kind: "duration", minutes: 60 }, max_days: 90 };
  if (choice === "if_else") return { id, type: "if_else", branches: [{ label: "Branch 1", when: { all: [] }, nodes: [] }], else: [] };
  if (choice === "go_to") return { id, type: "go_to", target: first ?? "", max: 3 };
  if (choice === "exit") return { id, type: "exit" };
  return { id, type: "action", kind: choice.slice("action:".length), params: {} }; // params present: a step without the key is not a draft
}

const tomorrowNine = (zone: string) => wallClockToIso(`${addDays(localDate(new Date(), zone), 1)}T09:00`, zone) ?? new Date(Date.now() + 86_400_000).toISOString();

// An instant as <input type="datetime-local"> shows it, in the client's zone.
function wallClock(iso: string, zone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

// ---------------------------------------------------------------- the builder's state, shared with every card

export type Builder = {
  def: WorkflowDefinition;
  options: BuilderOptions;
  statusOnly: boolean;
  timezone: string;
  counts: StepCounts;
  errors: Record<string, string>;
  insert(list: ListRef, index: number, node: Node): void;
  move(list: ListRef, index: number, by: -1 | 1): void;
  remove(list: ListRef, index: number): void;
  update(id: string, change: (node: Node) => Node): void;
};
export const BuilderContext = createContext<Builder | null>(null);
const useBuilder = () => useContext(BuilderContext)!;

// ---------------------------------------------------------------- small fields

// What a number field shows once its value has changed: the text typed when it still means that value, else the value itself (the step
// changed from elsewhere, such as a row above it removed).
export const numberText = (text: string, value: number | undefined): string =>
  (text.trim() === "" ? undefined : Number(text)) === value ? text : value === undefined ? "" : String(value);

// A whole number typed freely: what is typed stays on screen, and only a number from min to max reaches the step (empty: `onChange(undefined)`
// when `optional`).
export function NumberField({
  id, label, name, value, min, max, optional = false, hint, onChange,
}: {
  id: string;
  label: string;
  name?: string; // the name a screen reader hears when the visible label is shared by several fields ("Share" → "Share for …"); starts with the label
  value: number | undefined;
  min: number;
  max: number;
  optional?: boolean;
  hint?: string;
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
      error={valid ? null : `Use a whole number from ${min} to ${max.toLocaleString("en-US")}`}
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

// "Insert a value": appends a {{placeholder}} the registry offers (never one it does not, EN42) to a text.
function InsertValue({ id, onInsert }: { id: string; onInsert: (token: string) => void }) {
  const [key, setKey] = useState("");
  return (
    <div className="flex flex-wrap items-end gap-2">
      <SelectField id={id} label="Insert a value" value={key} onChange={(event) => setKey(event.target.value)}>
        <option value="">Choose a value</option>
        {Object.entries(PLACEHOLDERS).map(([placeholder, { label }]) => (
          <option key={placeholder} value={placeholder}>{label}</option>
        ))}
      </SelectField>
      <Button type="button" variant="outline" disabled={!key} onClick={() => (onInsert(`{{${key}}}`), setKey(""))}>
        Insert
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------- a spec's fields

// One field of an action's or a trigger's params, drawn from its ParamField. `where`: endpoints are outbound for a step, inbound for a trigger.
function ParamInput({ id, field, params, where, onChange }: { id: string; field: ParamField; params: Params; where: "step" | "trigger"; onChange: (params: Params) => void }) {
  const { options, statusOnly } = useBuilder();
  const value = params[field.key];
  const set = (next: unknown) => {
    const copy = { ...params };
    if (next === undefined || next === "") delete copy[field.key];
    else copy[field.key] = next;
    onChange(copy);
  };
  const text = typeof value === "string" ? value : "";
  const choose = (items: [string, string][], blank = "Choose one") => (
    <SelectField id={id} label={field.label} hint={field.help} value={text} onChange={(event) => set(event.target.value)}>
      <option value="">{blank}</option>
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
      return <NumberField id={id} label={field.label} hint={field.help} optional value={typeof value === "number" ? value : undefined} min={0} max={100_000_000_000} onChange={set} />;
    case "select":
      return choose((field.options ?? []).map((o) => [o, OPTION_WORDS[o] ?? o]));
    case "stage":
      if (field.key === "pipeline_key")
        return (
          <SelectField id={id} label={field.label} hint={field.help} value={text} onChange={(event) => onChange({ ...withoutKeys(params, ["pipeline_key", "stage_key"]), ...(event.target.value ? { pipeline_key: event.target.value } : {}) })}>
            <option value="">Choose a pipeline</option>
            {options.pipelines.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
          </SelectField>
        );
      return choose((options.pipelines.find((p) => p.key === params.pipeline_key)?.stages ?? []).map((s) => [s.key, s.name]), "Choose a stage");
    case "field":
      return choose(options.fields.filter((f) => f.object === (params.object ?? "contact")).map((f) => [f.key, f.label]), "Choose a field");
    case "endpoint": {
      const direction = where === "step" ? "out" : "in";
      return (
        <SelectField id={id} label={field.label} hint={field.help} value={typeof value === "number" ? String(value) : ""} onChange={(event) => set(event.target.value ? Number(event.target.value) : undefined)}>
          <option value="">{where === "step" ? "Choose a webhook" : "Every webhook"}</option>
          {options.endpoints.filter((e) => e.direction === direction).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </SelectField>
      );
    }
    case "user": {
      // internal_notice's "to" also offers the owners and admins together
      const everyone = field.key === "to";
      const current = value === "owners_and_admins" ? "owners_and_admins" : typeof value === "object" && value !== null ? String((value as { user_id?: unknown }).user_id ?? "") : text;
      return (
        <SelectField
          id={id}
          label={field.label}
          hint={field.help}
          value={current}
          onChange={(event) => {
            const picked = event.target.value;
            set(!picked ? undefined : everyone ? (picked === "owners_and_admins" ? picked : { user_id: picked }) : picked);
          }}
        >
          <option value="">Choose a person</option>
          {everyone && <option value="owners_and_admins">The owners and admins</option>}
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
      const ticked = Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
      // a funding or credit-repair client's amounts never leave (EN10): not offered, and shown only to be unticked
      const offered = (field.options ?? []).filter((o) => !statusOnly || !(STATUS_ONLY_REFUSED as readonly string[]).includes(o) || ticked.includes(o));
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

export function ParamFields({ id, fields, params, textFields = [], where, onChange }: { id: string; fields: ParamField[]; params: Params; textFields?: string[]; where: "step" | "trigger"; onChange: (params: Params) => void }) {
  return fields.map((field) => (
    <div key={field.key} className="flex min-w-0 flex-col gap-2">
      <ParamInput id={`${id}-${field.key}`} field={field} params={params} where={where} onChange={onChange} />
      {textFields.includes(field.key) && (
        <InsertValue id={`${id}-${field.key}-insert`} onInsert={(token) => onChange({ ...params, [field.key]: `${typeof params[field.key] === "string" ? params[field.key] : ""}${token}` })} />
      )}
    </div>
  ));
}

export const paramsOf = (params: unknown): Params => (typeof params === "object" && params !== null && !Array.isArray(params) ? (params as Params) : {});

// ---------------------------------------------------------------- "Only for contacts who…"

type Condition = SegmentFilter["all"][number];
const OP_WORDS: Record<Condition["op"], string> = {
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
const opsFor = (field: string): Condition["op"][] =>
  field === "tags" ? ["contains", "is_empty", "not_empty"]
  : field === "created_at" ? ["older_than_days", "newer_than_days"]
  : field.startsWith("custom.") ? ["eq", "neq", "gte", "lte", "is_empty", "not_empty"]
  : ["eq", "neq", "is_empty", "not_empty"];
const DAYS: Condition["op"][] = ["older_than_days", "newer_than_days"];
const NO_VALUE: Condition["op"][] = ["is_empty", "not_empty"];

// A condition stays one the filter schema accepts at every step, so the draft always saves: its value follows its operator.
function withOp(condition: Condition, op: Condition["op"]): Condition {
  if (NO_VALUE.includes(op)) return { field: condition.field, op };
  if (DAYS.includes(op)) return { field: condition.field, op, value: typeof condition.value === "number" ? condition.value : 30 };
  return { field: condition.field, op, value: typeof condition.value === "string" ? condition.value : "" };
}

export function FilterRows({ id, legend, filter, onChange }: { id: string; legend: string; filter: SegmentFilter | undefined; onChange: (filter: SegmentFilter | undefined) => void }) {
  const { options } = useBuilder();
  const conditions = filter?.all ?? [];
  const fields: [string, string][] = [
    ["email", "Email"],
    ["phone", "Phone"],
    ["source", "Source"],
    ["tags", "Tags"],
    ["created_at", "Created"],
    ...options.fields.filter((f) => f.object === "contact" && /^[a-z0-9_]+$/.test(f.key)).map((f): [string, string] => [`custom.${f.key}`, f.label]),
  ];
  const save = (next: Condition[]) => onChange(next.length ? { all: next } : undefined);
  const change = (index: number, condition: Condition) => save(conditions.map((c, i) => (i === index ? condition : c)));
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="text-sm font-medium">{legend}</legend>
      {conditions.length === 0 && <p className="meta">Everyone. Add a condition to narrow it down.</p>}
      {conditions.map((condition, i) => {
        const at = `${id}-c${i}`;
        return (
          <div key={i} className="flex flex-wrap items-end gap-2 rounded-md border p-2">
            <SelectField id={`${at}-field`} label={`Condition ${i + 1}: field`} value={condition.field} onChange={(event) => change(i, withOp({ ...condition, field: event.target.value }, opsFor(event.target.value)[0]!))}>
              {fields.map(([value, words]) => <option key={value} value={value}>{words}</option>)}
            </SelectField>
            <SelectField id={`${at}-op`} label="Condition" value={condition.op} onChange={(event) => change(i, withOp(condition, event.target.value as Condition["op"]))}>
              {opsFor(condition.field).map((op) => <option key={op} value={op}>{OP_WORDS[op]}</option>)}
            </SelectField>
            {DAYS.includes(condition.op) ? (
              <NumberField id={`${at}-value`} label="Days" value={typeof condition.value === "number" ? condition.value : undefined} min={1} max={36_500} onChange={(n) => n !== undefined && change(i, { ...condition, value: n })} />
            ) : !NO_VALUE.includes(condition.op) ? (
              <TextField id={`${at}-value`} label="Value" autoComplete="off" value={typeof condition.value === "string" ? condition.value : String(condition.value ?? "")} onChange={(event) => change(i, { ...condition, value: event.target.value })} />
            ) : null}
            <Button type="button" variant="outline" size="sm" onClick={() => save(conditions.filter((_, j) => j !== i))}>
              Remove<span className="sr-only"> condition {i + 1}</span>
            </Button>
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

// ---------------------------------------------------------------- the step list

export function StepList({ list, nodes, label }: { list: ListRef; nodes: Node[]; label: string }) {
  return (
    <ol aria-label={label} className="flex flex-col gap-3">
      {nodes.map((node, index) => (
        <li key={node.id} className="flex flex-col gap-3">
          <AddStep list={list} index={index} where={index === 0 ? "at the start" : `after ${stepLabel(nodes[index - 1]!)}`} />
          <StepCard node={node} list={list} index={index} count={nodes.length} />
        </li>
      ))}
      <li>
        <AddStep list={list} index={nodes.length} where={nodes.length === 0 ? "at the start" : `after ${stepLabel(nodes[nodes.length - 1]!)}`} />
      </li>
    </ol>
  );
}

export const addButtonId = (list: ListRef, index: number) => `add-${listKey(list)}-${index}`;

// "Add a step here": a native <select> grouped by kind of step, then Add. An action whose connection is missing says so and can still be
// added to a draft.
function AddStep({ list, index, where }: { list: ListRef; index: number; where: string }) {
  const builder = useBuilder();
  const { options, def } = builder;
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState("");
  const id = addButtonId(list, index);
  // Cancel hands focus back to "Add a step here" once it is on the page again
  const refocus = useRef(false);
  useEffect(() => {
    if (open || !refocus.current) return;
    refocus.current = false;
    document.getElementById(id)?.focus();
  }, [open, id]);
  const connected = new Set(options.connected) as Set<ConnectorKey>;
  // the provider the client's sending settings point at (EN55)
  const sender = (need: "email_provider" | "sms_provider") => senderName(need, options.sending);
  const missing = (spec: ActionSpec & { connected: boolean }) =>
    spec.needs === "email_provider" && !options.email ? (sender("email_provider") ? ` (connect ${sender("email_provider")} first)` : " (choose an email sender first)")
    : spec.needs === "sms_provider" && !options.sms ? ` (connect ${sender("sms_provider")} first)`
    : !spec.connected && spec.connector !== "core" ? ` ${CONNECTOR_SUFFIX[spec.connector]}`
    : "";
  const groups = new Map<string, [string, string][]>();
  for (const spec of listActions(connected)) groups.set(spec.group, [...(groups.get(spec.group) ?? []), [`action:${spec.kind}`, `${spec.label}${missing(spec)}`]]);

  if (!open)
    return (
      <div>
        <Button id={id} type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
          Add a step here<span className="sr-only">, {where}</span>
        </Button>
      </div>
    );
  const close = () => {
    refocus.current = true;
    setOpen(false);
    setChoice("");
  };
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-md border border-dashed p-3">
      <SelectField id={`${id}-choice`} label={`Step to add ${where}`} autoFocus value={choice} onChange={(event) => setChoice(event.target.value)}>
        <option value="">Choose a step</option>
        {[...groups].map(([group, items]) => (
          <optgroup key={group} label={group}>
            {items.map(([value, words]) => <option key={value} value={value}>{words}</option>)}
          </optgroup>
        ))}
        <optgroup label="Flow">
          {FLOW.map(([value, words]) => <option key={value} value={value}>{words}</option>)}
        </optgroup>
      </SelectField>
      <Button
        type="button"
        disabled={!choice}
        onClick={() => {
          builder.insert(list, index, newStep(choice, walkNodes(def)[0]?.node.id ?? null));
          setOpen(false);
          setChoice("");
        }}
      >
        Add
      </Button>
      <Button type="button" variant="outline" onClick={close}>
        Cancel
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------- one card

export const cardId = (nodeId: string) => `step-${nodeId}`;

// Removing steps that hold steps of their own asks first (the draft has no undo).
const steps = (count: number) => (count === 1 ? "1 step" : `${count} steps`);
const agreed = (question: string) => window.confirm(question);
export const moveId = (nodeId: string, by: -1 | 1) => `${nodeId}-${by < 0 ? "up" : "down"}`;

export function CardError({ id, message }: { id: string; message: string | undefined }) {
  if (!message) return null;
  return (
    <p id={id} className="flex items-start gap-1.5 text-sm text-destructive">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {message}
    </p>
  );
}

function Nested({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-3 border-l-2 pl-3 sm:pl-4">
      <p className="text-sm font-medium">{title}</p>
      {children}
    </div>
  );
}

export function StepCard({ node, list, index, count }: { node: Node; list: ListRef; index: number; count: number }) {
  const builder = useBuilder();
  const headingId = useId();
  const position = walkNodes(builder.def).findIndex((entry) => entry.node.id === node.id) + 1;
  const label = stepLabel(node);
  const tally = builder.counts[node.id] ?? { reached: 0, held: 0, failed: 0 };
  const error = builder.errors[node.id];
  const update = (change: (node: Node) => Node) => builder.update(node.id, change);
  return (
    <div
      id={cardId(node.id)}
      role="group"
      aria-labelledby={headingId}
      aria-describedby={error ? `${node.id}-error` : undefined}
      tabIndex={-1}
      className={`card flex min-w-0 scroll-mt-12 flex-col gap-4 p-4 ${error ? "border-destructive" : ""}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id={headingId} className="font-medium break-words">
            Step {position}: {label}
          </h3>
          <p className="meta">
            Reached {tally.reached} · Held {tally.held} · Failed {tally.failed}
            <span className="sr-only"> in the last 30 days</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          <Button id={moveId(node.id, -1)} type="button" variant="outline" size="sm" disabled={index === 0} onClick={() => builder.move(list, index, -1)}>
            Move up<span className="sr-only"> step {position}</span>
          </Button>
          <Button id={moveId(node.id, 1)} type="button" variant="outline" size="sm" disabled={index === count - 1} onClick={() => builder.move(list, index, 1)}>
            Move down<span className="sr-only"> step {position}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              const inside = walkNodes({ nodes: [node] }).length - 1;
              if (inside === 0 || agreed(`Delete this step and the ${steps(inside)} inside it?`)) builder.remove(list, index);
            }}
          >
            Delete<span className="sr-only"> step {position}</span>
          </Button>
        </div>
      </div>
      <CardError id={`${node.id}-error`} message={error} />
      <StepBody node={node} update={update} />
    </div>
  );
}

function StepBody({ node, update }: { node: Node; update: (change: (node: Node) => Node) => void }) {
  const builder = useBuilder();
  const { statusOnly, timezone, def } = builder;
  switch (node.type) {
    case "action": {
      const spec = actionSpec(node.kind);
      if (!spec) return <p className="text-sm">This step is not available any more. Delete it, or restore an earlier version.</p>;
      const params = paramsOf(node.params);
      const describe = spec.describe(node.params);
      const failMode = node.on_fail?.mode ?? spec.defaultOnFail;
      const set = (patch: Partial<typeof node>) => update((n) => (n.type === "action" ? { ...n, ...patch } : n));
      return (
        <>
          {describe !== spec.label && <p className="text-sm break-words">{describe}</p>}
          <ParamFields id={node.id} fields={spec.fields} params={params} textFields={spec.textFields} where="step" onChange={(next) => set({ params: next })} />
          {spec.sends && (
            <SelectField
              id={`${node.id}-purpose`}
              label="What this message is"
              hint={statusOnly && spec.sends === "sms" ? "This client's customers get texts about their own file only." : "Marketing needs the contact's marketing consent."}
              value={node.purpose ?? ""}
              onChange={(event) => set({ purpose: (event.target.value || undefined) as "marketing" | "transactional" | undefined })}
            >
              <option value="">Choose one</option>
              <option value="transactional">Transactional: about something they asked for</option>
              {/* status-only clients never send marketing texts (FR80, gate 2a): the choice is not offered */}
              {(!(statusOnly && spec.sends === "sms") || node.purpose === "marketing") && <option value="marketing">Marketing</option>}
            </SelectField>
          )}
          {spec.sends && statusOnly && (
            <SelectField
              id={`${node.id}-class`}
              label="Message type"
              value={node.content_class ?? ""}
              onChange={(event) => set({ content_class: (event.target.value || undefined) as keyof typeof CONTENT_WORDS | undefined })}
            >
              <option value="">Choose one</option>
              {Object.entries(CONTENT_WORDS).map(([value, words]) => <option key={value} value={value}>{words}</option>)}
            </SelectField>
          )}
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
          {node.on_fail?.mode === "path" && (
            <Nested title="If it fails, run these steps">
              <StepList list={{ parent: node.id, slot: "on_fail" }} nodes={node.on_fail.nodes} label={`Steps if ${spec.label} fails`} />
            </Nested>
          )}
        </>
      );
    }
    case "wait":
      return <WaitBody node={node} update={update} zone={timezone} />;
    case "if_else":
      return (
        <>
          {node.branches.map((branch, i) => (
            <Nested key={i} title={branch.label || `Branch ${i + 1}`}>
              <TextField
                id={`${node.id}-b${i}-label`}
                label="Branch name"
                autoComplete="off"
                value={branch.label}
                onChange={(event) => update((n) => (n.type === "if_else" ? { ...n, branches: n.branches.map((b, j) => (j === i ? { ...b, label: event.target.value } : b)) } : n))}
              />
              <FilterRows
                id={`${node.id}-b${i}`}
                legend="Takes this branch for contacts who…"
                filter={branch.when}
                onChange={(when) => update((n) => (n.type === "if_else" ? { ...n, branches: n.branches.map((b, j) => (j === i ? { ...b, when: when ?? { all: [] } } : b)) } : n))}
              />
              <StepList list={{ parent: node.id, slot: `branch:${i}` }} nodes={branch.nodes} label={`Steps of ${branch.label || `branch ${i + 1}`}`} />
              {node.branches.length > 1 && (
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const lost = walkNodes({ nodes: branch.nodes }).length;
                      if (lost && !agreed(`Remove this branch and its ${steps(lost)}?`)) return;
                      update((n) => (n.type === "if_else" ? { ...n, branches: n.branches.filter((_, j) => j !== i) } : n));
                    }}
                  >
                    Remove this branch<span className="sr-only"> ({branch.label || `branch ${i + 1}`})</span>
                  </Button>
                </div>
              )}
            </Nested>
          ))}
          {node.branches.length < 10 && (
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => update((n) => (n.type === "if_else" ? { ...n, branches: [...n.branches, { label: `Branch ${n.branches.length + 1}`, when: { all: [] }, nodes: [] }] } : n))}
              >
                Add a branch
              </Button>
            </div>
          )}
          <Nested title="Otherwise">
            <StepList list={{ parent: node.id, slot: "else" }} nodes={node.else} label="Steps for everyone else" />
          </Nested>
        </>
      );
    case "go_to": {
      const set = (patch: Partial<typeof node>) => update((n) => (n.type === "go_to" ? { ...n, ...patch } : n));
      const steps = walkNodes(def).map(({ node: step }, i) => [step.id, `Step ${i + 1}: ${stepLabel(step)}`] as const).filter(([id]) => id !== node.id);
      return (
        <>
          <SelectField id={`${node.id}-target`} label="Go back to" value={node.target} onChange={(event) => set({ target: event.target.value })}>
            <option value="">Choose a step</option>
            {steps.map(([id, words]) => <option key={id} value={id}>{words}</option>)}
          </SelectField>
          <NumberField id={`${node.id}-max`} label="At most this many times" value={node.max} min={1} max={20} onChange={(max) => max !== undefined && set({ max })} />
        </>
      );
    }
    case "exit":
      return <p className="text-sm">The run ends here.</p>;
    case "approval":
      return (
        <>
          <p className="text-sm">Waits up to {node.timeout_hours} hours for {"role" in node.approver ? "an owner or admin" : "one team member"} to approve.</p>
          <Nested title="If no one approves in time">
            <StepList list={{ parent: node.id, slot: "on_timeout" }} nodes={node.on_timeout} label="Steps if no one approves" />
          </Nested>
        </>
      );
  }
}

const UNITS = [
  ["minutes", 1],
  ["hours", 60],
  ["days", 1440],
] as const;

function WaitBody({ node, update, zone }: { node: Extract<Node, { type: "wait" }>; update: (change: (node: Node) => Node) => void; zone: string }) {
  const wait = node.wait;
  const setWait = (next: Extract<Node, { type: "wait" }>["wait"]) => update((n) => (n.type === "wait" ? { ...n, wait: next } : n));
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
          const lost = wait.kind === "event" ? walkNodes({ nodes: wait.on_timeout }).length : 0;
          if (lost && !agreed(`Delete the ${steps(lost)} that run when the wait runs out?`)) return;
          if (kind === "duration") setWait({ kind, minutes: 60 });
          if (kind === "until") setWait({ kind, at: tomorrowNine(zone) });
          if (kind === "event") setWait({ kind, event: "message.replied", on_timeout: [] });
          if (kind === "duration") setUnit(UNITS[1]);
        }}
      >
        <option value="duration">For a length of time</option>
        <option value="until">Until a date and time</option>
        <option value="event">Until something happens</option>
      </SelectField>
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
          <NumberField id={`${node.id}-days`} label="Stop waiting after (days)" value={node.max_days} min={1} max={365} onChange={(max_days) => max_days !== undefined && update((n) => (n.type === "wait" ? { ...n, max_days } : n))} />
          {wait.timeout_minutes !== undefined && <p className="meta">Stops waiting after {wait.timeout_minutes} minutes.</p>}
          <Nested title="If it does not happen in time">
            <StepList list={{ parent: node.id, slot: "on_timeout" }} nodes={wait.on_timeout} label="Steps if the wait runs out" />
          </Nested>
        </>
      )}
    </>
  );
}

