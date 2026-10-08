import type { ReactNode } from "react";
import { formatCustomValue, formatDateTime } from "@/lib/format";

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

export function CustomFields({ defs, values }: { defs: FieldDef[]; values: Record<string, unknown> }) {
  return <Details items={defs.map((def) => [def.label, fieldValue(def, values[def.key])])} />;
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

export type Activity = { id: number; type: string; body: unknown; created_at: string };

export function Timeline({ activities, timeZone }: { activities: Activity[]; timeZone: string }) {
  if (activities.length === 0) return <p>Nothing yet. Notes and changes will appear here.</p>;
  return (
    <ol className="flex flex-col gap-3">
      {activities.map((activity) => {
        const body = typeof activity.body === "object" && activity.body !== null && !Array.isArray(activity.body) ? activity.body : {};
        const text = "text" in body && typeof body.text === "string" ? body.text : activity.type === "stage_change" ? "The opportunity moved to another stage." : "";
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
