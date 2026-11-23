import { Bot, CalendarClock, Hand, Mail, MessageSquare, NotebookPen, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Sparkles, Voicemail } from "lucide-react";
import Link from "next/link";
import { Fragment } from "react";
import { cn } from "cn";
import { CallNotes } from "@/components/call-notes";
import { CallButton, CallOutcome, NoPhoneCall } from "@/components/calls";
import { Composer, type ComposerProps } from "@/components/conversations/composer";
import { DeletedNote, NoteActions } from "@/components/conversations/note";
import { ScheduledActions } from "@/components/conversations/scheduled";
import { ThreadActions } from "@/components/conversations/thread-actions";
import { BackToList, FocusOnOpen } from "@/components/conversations/thread-focus";
import { type TeamOption } from "@/components/owner-form";
import type { CallReady } from "@/lib/calls/ready";
import { callStateWords, notesNoun, outcomeLocked, outcomeOffered, placedWords, transcriptView } from "@/lib/calls/words";
import { Chip } from "@/components/ui/chip";
import { DEMO_WORDS } from "@/lib/demo/words";
import { contactName, formatPhone } from "@/lib/contacts/phone";
import type { Thread } from "@/lib/conversations/inbox";
import { pauseOf, pausedWords, sourceWords } from "@/lib/conversations/autopilot-rules";
import { NOTE_WORDS, noteLocked } from "@/lib/conversations/notes";
import { SUGGEST_WORDS } from "@/lib/conversations/compose";
import { deliveryWords, scheduledWords } from "@/lib/conversations/status";
import { callPreview, dayKey, dayWords, timeWords } from "@/lib/conversations/words";

// One conversation (Task R4a-1, GHL's middle pane): the header (name, phone, owner, then Star, Mark unread, Archive, Open contact and, below
// 1280 px, Details), every text, email and call with the contact oldest first under a heading per day, and the contact page's "Send a
// message" composer under it (Task R4a-2: Text or Email, saved replies, Send later). The entries' box starts scrolled to the newest (a column-reverse box
// around them, no script). Each entry says its channel and direction in words, its time, who sent it (a workflow: "Automated"; a team
// member: "Sent by <email>"), and how its delivery went; a call says whether it was answered, for how long, with players for its recording
// and voicemail through the existing audio route (/clients/<id>/calls/<call>/voicemail, which checks the member again).
// Task R4a-2: a scheduled message sits at its time (the newest end, while it is still to go), with Edit and Cancel; one that did not go says why
// Task R4a-3: an internal note sits in time order too, marked "Internal note" with its author, so it is never taken for a message; its author
// may edit or delete it for 15 minutes; a deleted one says "Note deleted"
// Task R4b-1: the header's Call rings the person's cell, then the contact (ring-my-phone); each call says who made it, where it stands, its
// outcome buttons (a call made or answered; changeable for 15 minutes) and Call back. Task R4b-4: the header's "Call <first name>" sits
// beside Star and Archive, shown even when calling is not set up (pressing it says what is missing) and, disabled, for a contact with no phone
// Task R4c-2 (staff only): a reply Auto-pilot sent says "Sent by Auto-pilot" with "What it used"; with the client's Auto-pilot on, a note
// under the header says when it is paused in this conversation and why, and More pauses it here or turns it back on
type Entry = { at: string } & (
  | { kind: "message"; m: Thread["messages"][number] }
  | { kind: "call"; c: Thread["calls"][number] }
  | { kind: "scheduled"; s: Thread["scheduled"][number] }
  | { kind: "note"; n: Thread["notes"][number] }
);

export function ConversationThread({ clientId, userId, timeZone, now, thread, team, listHref, composer, calling, autoPilot = false, typedDemo = false }: {
  clientId: number;
  userId: string;
  timeZone: string;
  now: Date;
  thread: Thread;
  team: TeamOption[];
  listHref: string;
  composer: ComposerProps;
  calling: { ready: CallReady; admin: boolean };
  autoPilot?: boolean; // the client's Auto-pilot is on
  typedDemo?: boolean; // DS-9 fix round 1 (EN846 I1): a demo prospect's client: no Call, Call back or composer, and the reason in their place
}) {
  const { conversation, contact } = thread;
  const name = contactName(contact);
  const first = contact.first_name?.trim() || name;
  const emails = new Map(team.map((t) => [t.userId, t.email]));
  const owner = !contact.owner_user_id ? null : contact.owner_user_id === userId ? "you" : (emails.get(contact.owner_user_id) ?? "someone no longer on this client");
  const entries: Entry[] = [
    ...thread.messages.map((m): Entry => ({ kind: "message", at: m.created_at, m })),
    ...thread.calls.map((c): Entry => ({ kind: "call", at: c.created_at, c })),
    ...thread.scheduled.map((s): Entry => ({ kind: "scheduled", at: s.send_at, s })),
    ...thread.notes.map((n): Entry => ({ kind: "note", at: n.created_at, n })),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const keyOf = (e: Entry) => `${e.kind}-${e.kind === "message" ? e.m.id : e.kind === "call" ? e.c.id : e.kind === "scheduled" ? e.s.id : e.n.id}`;
  const contactHref = `/clients/${clientId}/contacts/${contact.id}`;
  const lastStaffAt = thread.messages.find((m) => m.direction === "out" && m.sent_by)?.created_at ?? null; // newest first
  const paused = autoPilot ? pauseOf({ aiPause: conversation.ai_pause, aiPausedAt: conversation.ai_paused_at, lastStaffAt, now }) : null;

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b px-4 py-3 md:px-5">
        <BackToList href={listHref} from={conversation.id} />
        <FocusOnOpen target="thread-name" />
        {/* at least 12 rem for the name: on a phone the buttons go to their own row instead of breaking it mid-word */}
        <div className="min-w-48 flex-1">
          <h2 id="thread-name" tabIndex={-1} className="font-heading text-xl leading-7 font-semibold [overflow-wrap:anywhere]">
            {name}
          </h2>
          <p className="meta">
            {[formatPhone(contact.phone) || "No phone", owner ? `Owner: ${owner}` : "No owner", conversation.archived_at ? "Archived" : null].filter(Boolean).join(" · ")}
          </p>
        </div>
        {/* Task R4b-4 (EN344): Call <first name> beside the thread's own buttons, always; what is missing opens under it when pressed */}
        {typedDemo ? (
          <span className="meta">{DEMO_WORDS.noLive}</span>
        ) : contact.phone ? (
          <CallButton clientId={clientId} contactId={contact.id} phone={formatPhone(contact.phone)} ready={calling.ready} admin={calling.admin} label={`Call ${first}`} compact />
        ) : (
          <NoPhoneCall label={`Call ${first}`} />
        )}
        <ThreadActions
          id={conversation.id}
          unread={conversation.unread}
          seen={conversation.inbound_seq}
          starred={thread.starred}
          archived={conversation.archived_at !== null}
          contactHref={contactHref}
          listHref={listHref}
          exportHref={`/clients/${clientId}/conversations/export`}
          autoPilot={autoPilot ? (paused === "paused" || paused === "handover" ? "paused" : "on") : null}
        />
      </header>
      {paused && (
        <p role="note" data-slot="auto-pilot-paused" className="flex items-start gap-2.5 border-b bg-warning-soft px-4 py-3 text-sm md:px-5">
          <Hand aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
          <span>{pausedWords(paused, conversation.ai_pause, first)}</span>
        </p>
      )}

      {/* focusable, so the keyboard scrolls it (WCAG 2.1.1) */}
      <div role="region" aria-label={`Messages and calls with ${name}, oldest first`} tabIndex={0} className="flex min-h-32 flex-1 flex-col-reverse overflow-y-auto max-md:h-[60dvh] max-md:flex-none">
        <div className="flex flex-col gap-4 p-4 md:p-5">
          {thread.capped && (
            <p className="meta text-center">
              Showing the latest 200. <Link href={contactHref} className="underline underline-offset-4">The contact page</Link> has the rest.
            </p>
          )}
          <ol className="flex flex-col gap-4">
            {entries.map((entry, i) => {
              const day = dayKey(entry.at, timeZone);
              const newDay = i === 0 || dayKey(entries[i - 1]!.at, timeZone) !== day;
              return (
                <Fragment key={keyOf(entry)}>
                  {newDay && (
                    <li aria-hidden="true" className="flex items-center gap-3 text-xs font-semibold text-muted-foreground before:flex-1 before:border-t after:flex-1 after:border-t">
                      {dayWords(entry.at, now, timeZone)}
                    </li>
                  )}
                  {entry.kind === "message" ? (
                    <MessageEntry m={entry.m} first={first} timeZone={timeZone} day={dayWords(entry.at, now, timeZone)} sender={entry.m.sent_by ? (emails.get(entry.m.sent_by) ?? "someone no longer on this client") : null} />
                  ) : entry.kind === "call" ? (
                    <CallEntry
                      c={entry.c}
                      clientId={clientId}
                      contactId={contact.id}
                      phone={contact.phone && !typedDemo ? formatPhone(contact.phone) : null} // Call back's; none on a typed demo client
                      timeZone={timeZone}
                      now={now}
                      day={dayWords(entry.at, now, timeZone)}
                      placed={placedWords({ direction: entry.c.direction, placedBy: entry.c.placed_by, provider: entry.c.provider }, userId, emails)}
                      calling={calling}
                    />
                  ) : entry.kind === "note" ? (
                    <NoteEntry
                      n={entry.n}
                      timeZone={timeZone}
                      day={dayWords(entry.at, now, timeZone)}
                      author={entry.n.author_user_id === userId ? "You" : (emails.get(entry.n.author_user_id) ?? "Someone no longer on this client")}
                      changeable={entry.n.author_user_id === userId && !noteLocked(entry.n, now)}
                    />
                  ) : (
                    <ScheduledEntry s={entry.s} first={first} timeZone={timeZone} now={now} sender={emails.get(entry.s.created_by) ?? "someone no longer on this client"} />
                  )}
                </Fragment>
              );
            })}
          </ol>
        </div>
      </div>

      <div className="border-t bg-surface-2 px-4 py-3 md:px-5">
        <h3 className="sr-only">Reply to {name}</h3>
        {typedDemo ? <p className="meta">{DEMO_WORDS.noLive}</p> : <Composer {...composer} clientId={clientId} />}
      </div>
    </>
  );
}

function MessageEntry({ m, first, timeZone, day, sender }: { m: Thread["messages"][number]; first: string; timeZone: string; day: string; sender: string | null }) {
  const inbound = m.direction === "in";
  const Icon = m.channel === "email" ? Mail : MessageSquare;
  const channel = m.channel === "email" ? "Email" : "Text";
  const automated = m.enrollment_id !== null || m.step_run_id !== null;
  const delivery = deliveryWords(m);
  const bad = m.status === "failed" || m.status === "blocked";
  return (
    <li className={cn("flex max-w-[min(34rem,88%)] flex-col gap-1", inbound ? "self-start" : "items-end self-end")}>
      <p className={cn("flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground", !inbound && "justify-end")}>
        <Icon aria-hidden="true" className="size-3.5" />
        <span>
          {channel} {inbound ? `from ${first}` : `to ${first}`} · <time dateTime={m.created_at} title={day}>{timeWords(m.created_at, timeZone)}</time>
          <span className="sr-only">, {day}</span>
        </span>
        {automated && <Chip tone="info">Automated</Chip>}
        {/* Task R4c-1: staff only; the contact never sees it. Task R4c-2: Auto-pilot's own replies */}
        {m.ai_assist === "auto" && (
          <Chip tone="info" data-slot="ai-assist">
            <Bot aria-hidden="true" />
            Sent by Auto-pilot
          </Chip>
        )}
        {m.ai_assist && m.ai_assist !== "auto" && (
          <Chip tone="info" data-slot="ai-assist">
            <Sparkles aria-hidden="true" />
            {SUGGEST_WORDS.label}
          </Chip>
        )}
        {sender && <span>Sent by {sender}</span>}
      </p>
      <div
        className={cn(
          "rounded-2xl px-3.5 py-2.5 text-sm leading-[1.375rem] whitespace-pre-wrap [overflow-wrap:anywhere]",
          inbound ? "rounded-bl-sm bg-secondary text-foreground" : "rounded-br-sm bg-primary text-primary-foreground",
        )}
      >
        {m.channel === "email" && m.subject && <p className="mb-1 font-semibold">{m.subject}</p>}
        <Copies cc={m.cc} bcc={m.bcc} />
        {m.body || <span className="italic opacity-80">No text</span>}
      </div>
      {delivery && <p className={cn("text-xs", bad ? "text-destructive" : "text-muted-foreground")}>{delivery}</p>}
      {m.ai_assist === "auto" && sourceWords(m.ai_sources, first).length > 0 && (
        <details className="text-right text-xs text-muted-foreground">
          <summary className="cursor-pointer underline underline-offset-4 hover:no-underline">What it used</summary>
          <ul className="mt-1 flex flex-col gap-0.5">
            {sourceWords(m.ai_sources, first).map((words) => (
              <li key={words}>{words}</li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

function CallEntry({ c, clientId, contactId, phone, timeZone, now, day, placed, calling }: {
  c: Thread["calls"][number];
  clientId: number;
  contactId: number;
  phone: string | null;
  timeZone: string;
  now: Date;
  day: string;
  placed: string;
  calling: { ready: CallReady; admin: boolean };
}) {
  const facts = {
    direction: c.direction === "out" ? ("out" as const) : ("in" as const),
    answered: c.answered,
    duration_seconds: c.duration_seconds,
    voicemail_seconds: c.voicemail_seconds,
    voicemail: c.voicemail_ref !== null,
    status: c.status,
  };
  const words = callPreview(facts);
  // a call in nobody answered is missed; a call out is never "missed" (Task R4b-1)
  const missed = c.answered === false && c.direction === "in";
  const Icon = facts.voicemail && c.answered !== true ? Voicemail : missed ? PhoneMissed : c.direction === "out" ? PhoneOutgoing : c.answered === null ? Phone : PhoneIncoming;
  const play = `/clients/${clientId}/calls/${c.id}/voicemail`;
  const transcript = c.call_transcripts[0] ?? null;
  const noun = notesNoun(c.recording_ref !== null, transcript?.origin);
  const players = [
    ...(c.recording_ref ? [{ src: `${play}?part=recording`, label: `Call recording, ${clock(c.recording_seconds ?? 0)}`, noun: "recording" }] : []),
    ...(c.voicemail_ref ? [{ src: play, label: `Voicemail, ${clock(c.voicemail_seconds ?? 0)}`, noun: "voicemail" }] : []),
  ];
  return (
    <li className="flex flex-col items-center gap-1.5 self-center text-center">
      <p className={cn("inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-sm font-medium", missed && "text-destructive")}>
        <Icon aria-hidden="true" className="size-4" />
        {words}
      </p>
      <p className="text-xs text-muted-foreground">
        {placed}, {callStateWords(c)} · <time dateTime={c.created_at} title={day}>{timeWords(c.created_at, timeZone)}</time>
        <span className="sr-only">, {day}</span>
      </p>
      {players.map((p) => (
        <div key={p.noun} className="flex w-72 max-w-full flex-col items-center gap-1">
          <audio controls preload="none" src={p.src} aria-label={p.label} className="w-full" />
          {/* the player shows no words when the audio is not ready; the link opens the same address, which says why */}
          <a href={p.src} className="text-xs underline underline-offset-4 hover:no-underline">
            Open the {p.noun}
          </a>
        </div>
      ))}
      {/* Task R4b-3: the transcript and its AI summary, once Twilio wrote the recording or voicemail out */}
      {transcript && <CallNotes view={transcriptView(transcript, now, noun)} noun={noun} when={timeWords(c.created_at, timeZone)} className="mt-1" />}
      {outcomeOffered(c, now) && <CallOutcome callId={c.id} outcome={c.outcome} locked={outcomeLocked(c.outcome_at, now)} />}
      {phone && !calling.ready.missing && <CallButton clientId={clientId} contactId={contactId} phone={phone} ready={calling.ready} admin={calling.admin} label="Call back" />}
    </li>
  );
}

function ScheduledEntry({ s, first, timeZone, now, sender }: { s: Thread["scheduled"][number]; first: string; timeZone: string; now: Date; sender: string }) {
  const email = s.channel === "email";
  const Icon = email ? Mail : MessageSquare;
  const words = scheduledWords(s, now, timeZone);
  const bad = s.status === "failed" || s.status === "cancelled";
  return (
    <li className="flex max-w-[min(34rem,88%)] flex-col items-end gap-1 self-end">
      <p className="flex flex-wrap items-center justify-end gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
        <Icon aria-hidden="true" className="size-3.5" />
        <span>
          {email ? "Email" : "Text"} to {first}
        </span>
        <span>Scheduled by {sender}</span>
      </p>
      <div className="rounded-2xl rounded-br-sm border border-dashed border-primary/60 bg-card px-3.5 py-2.5 text-sm leading-[1.375rem] whitespace-pre-wrap [overflow-wrap:anywhere]">
        {email && s.subject && <p className="mb-1 font-semibold">{s.subject}</p>}
        <Copies cc={s.cc} bcc={s.bcc} />
        {s.body}
      </div>
      <p className={cn("flex items-center gap-1 text-xs", bad ? "text-destructive" : "text-muted-foreground")}>
        {s.status === "scheduled" && <CalendarClock aria-hidden="true" className="size-3.5" />}
        {words}
      </p>
      {s.status === "scheduled" && <ScheduledActions row={s} timeZone={timeZone} who={first} />}
    </li>
  );
}

function NoteEntry({ n, timeZone, day, author, changeable }: { n: Thread["notes"][number]; timeZone: string; day: string; author: string; changeable: boolean }) {
  return (
    <li className="flex w-full max-w-[min(40rem,100%)] flex-col gap-1 self-center rounded-lg border border-warning/40 bg-warning-soft/50 px-3.5 py-2.5">
      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
        <NotebookPen aria-hidden="true" className="size-3.5 text-warning" />
        <span className="font-semibold text-warning">{NOTE_WORDS.internal}</span>
        <span>
          by {author} · <time dateTime={n.created_at} title={day}>{timeWords(n.created_at, timeZone)}</time>
          <span className="sr-only">, {day}</span>
          {n.edited_at && !n.deleted_at ? ` · ${NOTE_WORDS.edited}` : null}
        </span>
      </p>
      {n.deleted_at ? (
        <DeletedNote id={n.id} />
      ) : (
        <p className="text-sm leading-[1.375rem] whitespace-pre-wrap [overflow-wrap:anywhere]">{n.body}</p>
      )}
      {changeable && !n.deleted_at && <NoteActions id={n.id} body={n.body} />}
    </li>
  );
}

// who an email was copied to (fix round 1, M2): a line each, above the words
function Copies({ cc, bcc }: { cc: string[] | null; bcc: string[] | null }) {
  if (!cc?.length && !bcc?.length) return null;
  return (
    <p className="mb-1 text-xs opacity-90 [overflow-wrap:anywhere]">
      {cc?.length ? <span className="block">CC: {cc.join(", ")}</span> : null}
      {bcc?.length ? <span className="block">BCC: {bcc.join(", ")}</span> : null}
    </p>
  );
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
