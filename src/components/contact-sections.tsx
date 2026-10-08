import type { ReactNode } from "react";
import { DoneButton } from "@/components/contact-forms";
import { EmptyFields } from "@/components/empty-fields";
import { formatCustomValue, formatDateTime, stageChangeText } from "@/lib/format";

// Read-only pieces of the contact page (server components).

export function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-3">
      <h2 id={`${id}-heading`} className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function Details({ items }: { items: [label: string, value: ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(8rem,12rem)_1fr] gap-x-4 gap-y-2 text-sm">
      {items.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="break-words">{value || "Not set"}</dd>
        </div>
      ))}
    </dl>
  );
}

type FieldDef = { key: string; label: string; type: string };

// Only http(s) values become links: a stored value is not guaranteed to have passed today's validation.
function fieldValue(def: FieldDef, value: unknown): ReactNode {
  const text = formatCustomValue(def.type, value);
  if (def.type === "url" && /^https?:\/\//i.test(text)) {
    return <a href={text} rel="noopener noreferrer" className="underline underline-offset-4 hover:no-underline">{text}</a>;
  }
  return text;
}

// The fields that have a value; the empty ones are listed behind a "Show N empty fields" button.
export function CustomFields({ defs, values }: { defs: FieldDef[]; values: Record<string, unknown> }) {
  const isEmpty = (def: FieldDef) => formatCustomValue(def.type, values[def.key]) === "";
  const filled = defs.filter((def) => !isEmpty(def));
  const empty = defs.filter(isEmpty);
  return (
    <div className="flex flex-col gap-3">
      {filled.length > 0 && <Details items={filled.map((def) => [def.label, fieldValue(def, values[def.key])])} />}
      {empty.length > 0 && <EmptyFields labels={empty.map((def) => def.label)} />}
    </div>
  );
}

// A form (or other detail) that starts closed, so the page is not a long stack of open forms. Native <details>: keyboard operable.
export function Collapsible({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="rounded-lg border p-4">
      <summary className="cursor-pointer font-medium">{title}</summary>
      <div className="mt-4">{children}</div>
    </details>
  );
}

type TaskRow = { id: number; title: string; due_at: string | null; done_at: string | null };

// Open tasks first, then the done ones. Due times are shown in the client's time zone.
export function TaskList({ tasks, timeZone, empty }: { tasks: TaskRow[]; timeZone: string; empty: string }) {
  if (tasks.length === 0) return <p>{empty}</p>;
  const when = (iso: string) => formatDateTime(iso, timeZone);
  return (
    <ul className="flex flex-col gap-2">
      {[...tasks.filter((t) => !t.done_at), ...tasks.filter((t) => t.done_at)].map((task) => (
        <li key={task.id} className="flex flex-wrap items-center gap-3">
          <span className={task.done_at ? "line-through" : undefined}>{task.title}</span>
          <span className="text-sm text-muted-foreground">
            {task.done_at ? `Done ${when(task.done_at)}` : task.due_at ? `Due ${when(task.due_at)}` : "No due date"}
          </span>
          {!task.done_at && <DoneButton taskId={task.id} title={task.title} />}
        </li>
      ))}
    </ul>
  );
}

const ACTIVITY_LABEL: Record<string, string> = {
  note: "Note",
  call: "Call",
  sms: "Text message",
  email: "Email",
  stage_change: "Stage change",
  import: "Import",
  system: "System",
};

export type Activity = { id: number; type: string; body: unknown; created_at: string; opportunity_id?: number | null };

const NO_NAMES: ReadonlyMap<number, string> = new Map();

// stageNames and dealNames (by id) turn a stage change into "Furnace replacement: Moved from New Lead to Sold".
export function Timeline({ activities, timeZone, stageNames = NO_NAMES, dealNames = NO_NAMES }: { activities: Activity[]; timeZone: string; stageNames?: ReadonlyMap<number, string>; dealNames?: ReadonlyMap<number, string> }) {
  if (activities.length === 0) return <p>Nothing yet. Notes and changes will appear here.</p>;
  return (
    <ol className="flex flex-col gap-3">
      {activities.map((activity) => {
        const body = typeof activity.body === "object" && activity.body !== null && !Array.isArray(activity.body) ? activity.body : {};
        const text = "text" in body && typeof body.text === "string" ? body.text : activity.type === "stage_change" ? stageChangeText(body, stageNames, dealNames.get(activity.opportunity_id ?? 0)) : "";
        return (
          <li key={activity.id} className="rounded-lg border p-3">
            <p className="text-sm text-muted-foreground">
              {ACTIVITY_LABEL[activity.type] ?? activity.type},{" "}
              <time dateTime={activity.created_at}>{formatDateTime(activity.created_at, timeZone)}</time>
            </p>
            {text && <p className="mt-1 whitespace-pre-wrap break-words">{text}</p>}
          </li>
        );
      })}
    </ol>
  );
}
