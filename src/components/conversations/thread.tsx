import { ArrowLeft, Mail, MessageSquare, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Voicemail } from "lucide-react";
import Link from "next/link";
import { Fragment } from "react";
import { cn } from "cn";
import { ThreadActions } from "@/components/conversations/thread-actions";
import { type TeamOption } from "@/components/owner-form";
import { SendMessageForm } from "@/components/request-payment";
import { Chip } from "@/components/ui/chip";
import { contactName, formatPhone } from "@/lib/contacts/phone";
import type { Thread } from "@/lib/conversations/inbox";
import { deliveryWords } from "@/lib/conversations/status";
import { callPreview, dayKey, dayWords, timeWords } from "@/lib/conversations/words";

// One conversation (Task R4a-1, GHL's middle pane): the header (name, phone, owner, then Star, Mark unread, Archive, Open contact and, below
// 1280 px, Details), every text, email and call with the contact oldest first under a heading per day, and the contact page's "Send a
// message" form under it (R4a-2 replaces it with the full composer). The entries' box starts scrolled to the newest (a column-reverse box
// around them, no script). Each entry says its channel and direction in words, its time, who sent it (a workflow: "Automated"; a team
// member: "Sent by <email>"), and how its delivery went; a call says whether it was answered, for how long, with players for its recording
// and voicemail through the existing audio route (/clients/<id>/calls/<call>/voicemail, which checks the member again).
type Entry = { at: string } & ({ kind: "message"; m: Thread["messages"][number] } | { kind: "call"; c: Thread["calls"][number] });

export function ConversationThread({ clientId, userId, timeZone, now, thread, team, listHref, statusOnly }: {
  clientId: number;
  userId: string;
  timeZone: string;
  now: Date;
  thread: Thread;
  team: TeamOption[];
  listHref: string;
  statusOnly: boolean;
}) {
  const { conversation, contact } = thread;
  const name = contactName(contact);
  const first = contact.first_name?.trim() || name;
  const emails = new Map(team.map((t) => [t.userId, t.email]));
  const owner = !contact.owner_user_id ? null : contact.owner_user_id === userId ? "you" : (emails.get(contact.owner_user_id) ?? "someone no longer on this client");
  const entries: Entry[] = [
    ...thread.messages.map((m): Entry => ({ kind: "message", at: m.created_at, m })),
    ...thread.calls.map((c): Entry => ({ kind: "call", at: c.created_at, c })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const contactHref = `/clients/${clientId}/contacts/${contact.id}`;

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b px-4 py-3 md:px-5">
        <Link href={listHref} scroll={false} className="inline-flex min-h-6 basis-full items-center gap-1 text-sm text-muted-foreground hover:text-foreground md:hidden" aria-label="Back to Conversations">
          <ArrowLeft aria-hidden="true" className="size-4" />
          Conversations
        </Link>
        {/* at least 12 rem for the name: on a phone the buttons go to their own row instead of breaking it mid-word */}
        <div className="min-w-48 flex-1">
          <h2 id="thread-name" className="font-heading text-xl leading-7 font-semibold [overflow-wrap:anywhere]">
            {name}
          </h2>
          <p className="meta">
            {[formatPhone(contact.phone) || "No phone", owner ? `Owner: ${owner}` : "No owner", conversation.archived_at ? "Archived" : null].filter(Boolean).join(" · ")}
          </p>
        </div>
        <ThreadActions
          id={conversation.id}
          unread={conversation.unread}
          starred={thread.starred}
          archived={conversation.archived_at !== null}
          contactHref={contactHref}
          listHref={listHref}
        />
      </header>

      {/* focusable, so the keyboard scrolls it (WCAG 2.1.1) */}
      <div role="region" aria-label={`Messages and calls with ${name}, oldest first`} tabIndex={0} className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto max-md:h-[60dvh] max-md:flex-none">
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
                <Fragment key={`${entry.kind}-${entry.kind === "message" ? entry.m.id : entry.c.id}`}>
                  {newDay && (
                    <li aria-hidden="true" className="flex items-center gap-3 text-xs font-semibold text-muted-foreground before:flex-1 before:border-t after:flex-1 after:border-t">
                      {dayWords(entry.at, now, timeZone)}
                    </li>
                  )}
                  {entry.kind === "message" ? (
                    <MessageEntry m={entry.m} first={first} timeZone={timeZone} day={dayWords(entry.at, now, timeZone)} sender={entry.m.sent_by ? (emails.get(entry.m.sent_by) ?? "someone no longer on this client") : null} />
                  ) : (
                    <CallEntry c={entry.c} clientId={clientId} timeZone={timeZone} day={dayWords(entry.at, now, timeZone)} />
                  )}
                </Fragment>
              );
            })}
          </ol>
        </div>
      </div>

      <div className="border-t bg-surface-2 px-4 py-3 md:px-5 [&_fieldset]:flex-row [&_fieldset]:flex-wrap [&_fieldset]:gap-x-4 [&_textarea]:min-h-16">
        <h3 className="sr-only">Reply to {name}</h3>
        <SendMessageForm contactId={contact.id} hasPhone={contact.phone !== null} statusOnly={statusOnly} />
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
        {sender && <span>Sent by {sender}</span>}
      </p>
      <div
        className={cn(
          "rounded-2xl px-3.5 py-2.5 text-sm leading-[1.375rem] whitespace-pre-wrap [overflow-wrap:anywhere]",
          inbound ? "rounded-bl-sm bg-secondary text-foreground" : "rounded-br-sm bg-primary text-primary-foreground",
        )}
      >
        {m.channel === "email" && m.subject && <p className="mb-1 font-semibold">{m.subject}</p>}
        {m.body || <span className="italic opacity-80">No text</span>}
      </div>
      {delivery && <p className={cn("text-xs", bad ? "text-destructive" : "text-muted-foreground")}>{delivery}</p>}
    </li>
  );
}

function CallEntry({ c, clientId, timeZone, day }: { c: Thread["calls"][number]; clientId: number; timeZone: string; day: string }) {
  const facts = { direction: c.direction === "out" ? ("out" as const) : ("in" as const), answered: c.answered, duration_seconds: c.duration_seconds, voicemail_seconds: c.voicemail_seconds, voicemail: c.voicemail_ref !== null };
  const words = callPreview(facts);
  const missed = c.answered === false;
  const Icon = facts.voicemail && c.answered !== true ? Voicemail : missed ? PhoneMissed : c.answered === null ? Phone : c.direction === "out" ? PhoneOutgoing : PhoneIncoming;
  const answered = c.answered === true ? "answered" : c.answered === false ? "not answered" : "in progress";
  const play = `/clients/${clientId}/calls/${c.id}/voicemail`;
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
        {c.direction === "out" ? "Outgoing" : "Incoming"} call, {answered} · <time dateTime={c.created_at} title={day}>{timeWords(c.created_at, timeZone)}</time>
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
    </li>
  );
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
