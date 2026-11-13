import { FileText, Kanban, type LucideIcon, Mail, MessageSquare, NotebookPen, Phone, Upload, Workflow } from "lucide-react";
import type { ReactNode } from "react";
import { AppLink } from "@/components/app-link";
import { CallNotes } from "@/components/call-notes";
import { Collapsible } from "@/components/collapsible";
import { DoneButton, TaskEditForm } from "@/components/contact-forms";
import type { TeamOption } from "@/components/owner-form";
import type { TimelineCall, TimelineMessage } from "@/lib/data/load";
import { TYPED_DEMO, typedDemo } from "@/lib/calls/words";
import { EmptyFields } from "@/components/empty-fields";
import { formatCustomValue } from "@/lib/contacts/phone";
import { mayChange, STATUS_WORDS, type Viewer } from "@/lib/calendars/board";
import { type Statuses, statusName } from "@/lib/calendars/statuses";
import { formatDateTime, stageChangeText } from "@/lib/format";
import { isRecord } from "@/lib/record";

// Read-only pieces of the contact page (server components).

// `action`: the card's main action, in its header row (Task 98-2, audit S10: "New invoice", "New deal"). `level` 3: a section under
// another h2 (the funding deal page's More, F1-6a fix round 1, review m8).
export function Section({ id, title, action, level = 2, children }: { id: string; title: string; action?: ReactNode; level?: 2 | 3; children: ReactNode }) {
  const Heading = level === 3 ? "h3" : "h2";
  return (
    <section aria-labelledby={`${id}-heading`} className="card flex min-w-0 scroll-mt-24 flex-col gap-3 p-5 max-md:p-4">
      {action ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Heading id={`${id}-heading`} className="section-title">{title}</Heading>
          {action}
        </div>
      ) : (
        <Heading id={`${id}-heading`} className="section-title">{title}</Heading>
      )}
      {children}
    </section>
  );
}

// The label column is 8.5 rem, so labels such as "Equipment install year" take at most two lines (audit: they wrapped at 100 px).
// `wide` (custom fields, Task 98-3e): a 12 rem column for pack labels, and a label's closing words in brackets on a smaller line under it
// ("State" over "business: principal place of business; …"), so no label runs down seven lines.
export function Details({ items, wide = false }: { items: [label: string, value: ReactNode][]; wide?: boolean }) {
  return (
    <dl className={`grid gap-x-4 gap-y-3 text-sm max-md:grid-cols-[7rem_minmax(0,1fr)] ${wide ? "grid-cols-[12rem_minmax(0,1fr)]" : "grid-cols-[8.5rem_minmax(0,1fr)]"}`}>
      {items.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground break-words">{wide ? <LabelWords label={label} /> : label}</dt>
          <dd className="min-w-0 break-words">{value || "Not set"}</dd>
        </div>
      ))}
    </dl>
  );
}

// "State (business: principal place of business; personal: where the person lives)": the words before the brackets, then the bracketed
// note on a small line of its own. A short bracket ("Monthly revenue (client-stated)") stays in the label.
function LabelWords({ label }: { label: string }) {
  const match = /^(.+?) \((.{25,})\)$/.exec(label);
  if (!match) return label;
  return (
    <>
      {match[1]}{" "}
      <span className="block text-xs leading-4">{match[2]}</span>
    </>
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
      {filled.length > 0 && <Details wide items={filled.map((def) => [def.label, fieldValue(def, values[def.key])])} />}
      {empty.length > 0 && <EmptyFields labels={empty.map((def) => def.label)} />}
    </div>
  );
}

export { Collapsible };

type TaskRow = { id: number; title: string; due_at: string | null; done_at: string | null; assignee_user_id: string | null };

/** The rows "Appointments" shows (engine Task 22), from rows read in start order: upcoming ones (not ended yet) soonest first, then past
 *  ones latest first, each with its time in the client's zone. */
// `viewer`: who is looking, so a row the viewer may not change shows no Mark buttons (Task R5a-3 fix round 1, EN386 (3); mayChange).
// Task R5d-4: each status as the client says it (its own status, or its name for the main one), from the viewer's read of them.
export function appointmentRows(
  rows: { id: number; title: string; starts_at: string; ends_at: string; status: string; custom_status_id?: number | null; calendar_id: number | null; assigned_user_id: string | null }[],
  timeZone: string,
  viewer: Viewer & { statuses?: Statuses },
  now = Date.now(),
) {
  const shown = rows.map((a) => ({
    id: a.id, title: a.title, status: a.status, when: formatDateTime(a.starts_at, timeZone), upcoming: Date.parse(a.ends_at) > now,
    statusName: viewer.statuses ? statusName(viewer.statuses, a.status, a.custom_status_id ?? null) : (STATUS_WORDS[a.status] ?? a.status),
    canChange: mayChange({ calendarId: a.calendar_id, assignedUserId: a.assigned_user_id }, viewer),
  }));
  return [...shown.filter((a) => a.upcoming), ...shown.filter((a) => !a.upcoming).reverse()];
}

// Open tasks first, then the done ones. Due times are shown in the client's time zone. Each open task can be edited (Task 86): its
// assignee is chosen from `team`, the people who reach the client.
export function TaskList({ tasks, timeZone, empty, clientId, team }: { tasks: TaskRow[]; timeZone: string; empty: string; clientId: number; team: TeamOption[] }) {
  if (tasks.length === 0) return <p className="meta">{empty}</p>;
  const when = (iso: string) => formatDateTime(iso, timeZone);
  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const assigned = (user: string | null) => (user ? `Assigned to ${emails.get(user) ?? "someone no longer on this client"}` : "Nobody assigned");
  return (
    <ul className="flex flex-col">
      {[...tasks.filter((t) => !t.done_at), ...tasks.filter((t) => t.done_at)].map((task) => (
        <li key={task.id} className="flex items-start justify-between gap-3 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className={`font-medium break-words ${task.done_at ? "line-through" : ""}`}>{task.title}</span>
            <span className="meta">{task.done_at ? `Done ${when(task.done_at)}` : task.due_at ? `Due ${when(task.due_at)}` : "No due date"}</span>
            {!task.done_at && <span className="meta break-words">{assigned(task.assignee_user_id)}</span>}
            {!task.done_at && (
              <Collapsible flat title="Edit" label={`Edit ${task.title}`}>
                <TaskEditForm clientId={clientId} task={task} timeZone={timeZone} team={team} />
              </Collapsible>
            )}
          </div>
          {!task.done_at && (
            <div className="flex shrink-0 flex-col items-end gap-1">
              <DoneButton taskId={task.id} title={task.title} />
            </div>
          )}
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

// One icon per kind of entry, beside its words (the words carry the meaning; the icon only helps the eye).
const ACTIVITY_ICON: Record<string, LucideIcon> = { note: NotebookPen, call: Phone, sms: MessageSquare, email: Mail, stage_change: Kanban, import: Upload };

export type Activity = { id: number; type: string; body: unknown; created_at: string; opportunity_id?: number | null };

const NO_NAMES: ReadonlyMap<number, string> = new Map();
const NO_MESSAGES: ReadonlyMap<number, TimelineMessage> = new Map();
const NO_CALLS: ReadonlyMap<number, TimelineCall> = new Map();

// A signing line (engine Task 84b; the system activity {"signing_id": n, "event": ...} Task 84a writes): what happened, with the
// document's title when the member reads it, and the address of its page.
const SIGNING_WORDS: Record<string, string> = {
  sent: "Document sent for signature",
  viewed: "Signing page opened",
  signed: "Document signed",
  paper_requested: "Asked for paper instead",
  declined: "Document declined",
  voided: "Document voided",
  expired: "Signing link expired",
};
function signingLine(body: Record<string, unknown>, titles: ReadonlyMap<number, string>, clientId: number | undefined): { text: string; href: string | null } | null {
  if (typeof body.signing_id !== "number" || typeof body.event !== "string") return null;
  const words = SIGNING_WORDS[body.event] ?? "Document updated";
  const title = titles.get(body.signing_id);
  return { text: title ? `${words}: ${title}` : words, href: clientId ? `/clients/${clientId}/documents/${body.signing_id}` : null };
}

// A call line (engine Task 83; {"call_id": n}): "Call, 3 min, answered", "Missed call, voicemail 0:42" or "Missed call", with the voicemail's
// address when there is one, or an answered call's recording (Task 93); a call the 13-month trim removed (or the member cannot read) says so.
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
type CallLine = { text: string; audio: string | null; label: string; noun: "voicemail" | "recording" };
function callLine(body: Record<string, unknown>, calls: ReadonlyMap<number, TimelineCall>): CallLine | null {
  if (typeof body.call_id !== "number") return null;
  const call = calls.get(body.call_id);
  if (!call) return { text: "Call older than 13 months", audio: null, label: "", noun: "voicemail" };
  const seconds = call.voicemail_seconds ?? 0;
  const label = `Voicemail, ${clock(seconds)}`;
  // Task R4b-1: a call out by ring-my-phone is never a missed call
  if (call.direction === "out") {
    if (call.status === "demo") return { text: "Demo call: not called", audio: null, label, noun: "voicemail" };
    if (call.status === "not_connected") return { text: "Outgoing call, not connected", audio: null, label, noun: "voicemail" };
    if (call.answered === null) return { text: "Outgoing call in progress", audio: null, label, noun: "voicemail" };
    if (!call.answered) return { text: "Outgoing call, no answer", audio: null, label, noun: "voicemail" };
  }
  if (call.answered === null) return { text: "Call in progress", audio: null, label, noun: "voicemail" };
  if (!call.answered) return { text: call.voicemail ? `Missed call, voicemail ${clock(seconds)}` : "Missed call", audio: call.voicemail, label, noun: "voicemail" };
  const d = call.duration_seconds;
  const length = d === null ? "" : `, ${d < 60 ? `${d} sec` : `${Math.ceil(d / 60)} min`}`;
  // Task DS-3 (demo spec §8): a typed demo chat says so, never "answered" as a customer's call would
  if (typedDemo(call)) return { text: `${TYPED_DEMO}${length}`, audio: null, label, noun: "voicemail" };
  const text = `${call.direction === "out" ? "Outgoing call" : "Call"}${length}, answered`;
  if (!call.recording) return { text, audio: null, label, noun: "voicemail" };
  return { text: `${text}, recorded`, audio: call.recording, label: `Call recording, ${clock(call.recording_seconds ?? 0)}`, noun: "recording" };
}

// A workflow's message in words (engine Task 21, EF20): "Sent" means the sender accepted it (with Gmail, bounces come back to the inbox).
const MESSAGE_STATUS: Record<string, string> = {
  sending: "Sending",
  sent: "Sent",
  delivered: "Delivered",
  undelivered: "Not delivered yet (bounced for now)",
  failed: "Not sent",
  unknown: "Not known whether it was sent",
  blocked: "Blocked",
  demo: "Demo: not sent",
  received: "Received",
};

// A text or email activity that points at a message ({"message_id": n}): the email's subject or the text's first 80 characters, and its
// status; one retention removed (or the member cannot read) says so.
function messageText(body: Record<string, unknown>, messages: ReadonlyMap<number, TimelineMessage>): string | null {
  if (typeof body.message_id !== "number") return null;
  const message = messages.get(body.message_id);
  if (!message) return "Message older than 13 months";
  const words = message.channel === "email" ? (message.subject ?? "") : (message.body ?? "").slice(0, 80);
  return `${words}${words ? " · " : ""}${MESSAGE_STATUS[message.status] ?? message.status}`;
}

// An entry's words, as the timeline shows them (the funding deal page's "The file so far" too, F1-6a): a signing line, a call, a message,
// the stored text, or a stage change.
export function activityText(
  activity: Activity,
  { stageNames = NO_NAMES, dealNames = NO_NAMES, messages = NO_MESSAGES, calls = NO_CALLS, signings = NO_NAMES, clientId }: {
    stageNames?: ReadonlyMap<number, string>;
    dealNames?: ReadonlyMap<number, string>;
    messages?: ReadonlyMap<number, TimelineMessage>;
    calls?: ReadonlyMap<number, TimelineCall>;
    signings?: ReadonlyMap<number, string>;
    clientId?: number;
  },
): string {
  const body = isRecord(activity.body) ? activity.body : {};
  const sent = activity.type === "sms" || activity.type === "email" ? messageText(body, messages) : null;
  const call = activity.type === "call" ? callLine(body, calls) : null;
  const signing = activity.type === "system" ? signingLine(body, signings, clientId) : null;
  // a deal's owner line (Task 86) is led by the deal's name here, as a stage change is; the stored line never holds the name
  const deal = activity.type === "system" && activity.opportunity_id ? dealNames.get(activity.opportunity_id) : undefined;
  const stored = "text" in body && typeof body.text === "string" ? body.text : null;
  return (
    signing?.text ??
    call?.text ??
    sent ??
    (stored !== null ? (deal && stored.startsWith("Deal owner") ? `${deal}: ${stored}` : stored) : activity.type === "stage_change" ? stageChangeText(body, stageNames, dealNames.get(activity.opportunity_id ?? 0)) : "")
  );
}

// stageNames and dealNames (by id) turn a stage change into "Furnace replacement: Moved from New Lead to Sold"; messages (by id) are the
// engine's texts and emails the timeline points at (timelineMessages in src/lib/data/load.ts), calls (by id) its calls (timelineCalls).
export function Timeline({
  activities,
  timeZone,
  stageNames = NO_NAMES,
  dealNames = NO_NAMES,
  messages = NO_MESSAGES,
  calls = NO_CALLS,
  signings = NO_NAMES,
  clientId,
  limit,
}: {
  activities: Activity[];
  timeZone: string;
  stageNames?: ReadonlyMap<number, string>;
  dealNames?: ReadonlyMap<number, string>;
  messages?: ReadonlyMap<number, TimelineMessage>;
  calls?: ReadonlyMap<number, TimelineCall>;
  signings?: ReadonlyMap<number, string>; // the documents' titles by request id (timelineSignings)
  clientId?: number; // for the address of a signing line's document
  limit?: number; // Task 98-2b: the newest entries shown; the rest wait behind "Show N earlier entries"
}) {
  if (activities.length === 0) return <p className="meta">Nothing yet. Notes and changes will appear here.</p>;
  const first = limit ? activities.slice(0, limit) : activities;
  const rest = limit ? activities.slice(limit) : [];
  const list = (entries: Activity[]) => (
    <ol className="flex flex-col divide-y">
      {entries.map((activity) => {
        const body = isRecord(activity.body) ? activity.body : {};
        const call = activity.type === "call" ? callLine(body, calls) : null;
        // Task R4b-3: the call's transcript and AI summary (CallNotes), as the thread shows them
        const notes = activity.type === "call" && typeof body.call_id === "number" ? (calls.get(body.call_id)?.notes ?? null) : null;
        const signing = activity.type === "system" ? signingLine(body, signings, clientId) : null;
        const text = activityText(activity, { stageNames, dealNames, messages, calls, signings, clientId });
        const Icon = signing ? FileText : (ACTIVITY_ICON[activity.type] ?? Workflow);
        return (
          <li key={activity.id} className="flex min-w-0 gap-3 py-3 first:pt-0 last:pb-0">
            <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-md bg-secondary text-muted-foreground">
              <Icon className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
            <p className="meta">
              {signing ? "Document" : (ACTIVITY_LABEL[activity.type] ?? activity.type)},{" "}
              <time dateTime={activity.created_at}>{formatDateTime(activity.created_at, timeZone)}</time>
            </p>
            {text && <p className="mt-1 whitespace-pre-wrap break-words">{text}</p>}
            {signing?.href && (
              <AppLink href={signing.href} className="mt-1 inline-block text-sm">
                Open the document
              </AppLink>
            )}
            {call?.audio && (
              <div className="mt-2 flex flex-col gap-1">
                <audio controls preload="none" src={call.audio} aria-label={call.label} className="w-full max-w-sm" />
                {/* the player shows no words when the audio is not ready; the link opens the same address, which says why (review M4) */}
                <a href={call.audio} className="text-sm underline underline-offset-4 hover:no-underline">
                  Open the {call.noun}
                </a>
                <p className="meta">A new {call.noun} can take a minute to be ready.</p>
              </div>
            )}
            {notes && <CallNotes view={notes.view} noun={notes.noun} when={formatDateTime(activity.created_at, timeZone)} className="mt-2" />}
            </div>
          </li>
        );
      })}
    </ol>
  );
  return (
    <div className="flex flex-col gap-3">
      {list(first)}
      {rest.length > 0 && (
        <details className="group border-t pt-3">
          <summary className="flex min-h-7 w-fit cursor-pointer list-none items-center rounded-sm text-sm font-medium underline-offset-4 hover:underline [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">Show {rest.length} earlier {rest.length === 1 ? "entry" : "entries"}</span>
            <span className="hidden group-open:inline">Show fewer</span>
          </summary>
          <div className="mt-3">{list(rest)}</div>
        </details>
      )}
    </div>
  );
}
