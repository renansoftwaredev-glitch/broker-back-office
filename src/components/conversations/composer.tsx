"use client";

import { CalendarClock, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { cn } from "cn";
import { control, FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { scheduleMessage, sendContactMessage } from "@/lib/actions/messages";
import type { Snippet } from "@/lib/conversations/inbox";
import { COMPOSE_WORDS, counterWords, laterWords, quietWords, shortenerIn, textsWords } from "@/lib/conversations/compose";
import { formatPhone } from "@/lib/contacts/phone";
import { cityOf, isoToWallClock, wallClockToIso } from "@/lib/time";

// The Conversations composer (Task R4a-2; GHL-PARITY E1, E3, E4, E11, E12), under the thread:
// - Text or Email, a radio group that starts on the conversation's last channel (a call counts as a text). A channel the contact cannot take
//   is off, with the reason in words beside it (no phone or email, a STOP, Do not disturb, texting not connected).
// - A text: the number it goes from (the client's own; the one this contact last texted with first), and a counter in GSM-7 or UCS-2 texts,
//   read out politely; a public short link gets a warning. An email: the address it goes from, a subject ("Re: <last subject>" on a reply),
//   CC and BCC.
// - "/" at the start of a word opens the saved replies: the message box is a combobox whose list follows the text after the "/"; the arrow
//   keys move, Enter inserts, Escape closes. Placeholders in a reply are filled when it sends, and the text stays editable.
// - Send (Ctrl+Enter or Cmd+Enter) goes through sendContactMessage, every gate included; a refusal shows the gate's words above the composer
//   and keeps the text. Send later takes a date and time in the client's zone, said in words, never in the past; a text in the contact's
//   quiet hours says so and offers the next allowed time.
// - Drafts: per person, conversation and channel, in this browser (localStorage, which a browser may block: every read and write is in a
//   try), back when the person comes back, gone once sent or scheduled.

type Channel = "sms" | "email";
export type ComposerProps = {
  contactId: number;
  conversationId: number;
  userId: string;
  timeZone: string;
  defaultChannel: Channel;
  // why a channel is off, in words; null when it is on
  off: Record<Channel, string | null>;
  numbers: string[];
  defaultNumber: string | null;
  emailFrom: string | null;
  replySubject: string;
  // the business name when this will be the contact's first text (the send adds it and the STOP line), else null (fix round 1, M1)
  firstFrom: string | null;
  // Ruling EN283: a demo agency, whose sends are recorded and never sent; with no number of its own, a text goes from "Demo number"
  demo: boolean;
  snippets: Snippet[];
  statusOnly: boolean;
  name: string;
};
type Draft = { body: string; subject: string; cc: string; bcc: string };
const EMPTY: Draft = { body: "", subject: "", cc: "", bcc: "" };
const MAX_OPTIONS = 8;

const draftKey = (userId: string, conversationId: number, channel: Channel) => `trifecta:draft:${userId}:${conversationId}:${channel}`;
function readDraft(key: string): Draft | null {
  try {
    const raw = window.localStorage.getItem(key);
    const draft = raw ? (JSON.parse(raw) as Partial<Draft>) : null;
    return draft && typeof draft.body === "string" ? { ...EMPTY, ...draft } : null;
  } catch {
    return null; // storage blocked, or not ours: no draft
  }
}
function writeDraft(key: string, draft: Draft) {
  try {
    // fix round 4: a subject alone (the "Re: …" a reply starts with) is no draft, so an empty box never says "Your unsent draft is back."
    if (draft.body.trim() || draft.cc.trim() || draft.bcc.trim()) window.localStorage.setItem(key, JSON.stringify(draft));
    else window.localStorage.removeItem(key);
  } catch {
    // storage blocked: the draft lives only on this page
  }
}

// The "/word" that ends at the caret, at the start of a word: its start and the text after the "/".
function slashAt(text: string, caret: number): { start: number; query: string } | null {
  const match = /(^|\s)\/([^\s/]*)$/.exec(text.slice(0, caret));
  return match ? { start: caret - match[2]!.length - 1, query: match[2]! } : null;
}

export function Composer(props: ComposerProps) {
  const { contactId, conversationId, userId, timeZone, off, numbers, emailFrom, snippets, statusOnly, name } = props;
  const router = useRouter();
  const id = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const first: Channel = off[props.defaultChannel] ? (props.defaultChannel === "sms" ? "email" : "sms") : props.defaultChannel;
  const [channel, setChannel] = useState<Channel>(first);
  const [draft, setDraft] = useState<Draft>({ ...EMPTY, subject: props.replySubject });
  const [from, setFrom] = useState(props.defaultNumber && numbers.includes(props.defaultNumber) ? props.defaultNumber : (numbers[0] ?? ""));
  const [copies, setCopies] = useState(false);
  const [notice, setNotice] = useState("");
  const [offer, setOffer] = useState(false);
  const [picker, setPicker] = useState<{ start: number; query: string; active: number } | null>(null);
  const [later, setLater] = useState<{ at: string; quiet: string | null } | null>(null);
  const body = useRef<HTMLTextAreaElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const bothOff = off.sms !== null && off.email !== null;

  // a draft left here before comes back (after the first render, so the server's page and this one agree)
  useEffect(() => {
    const kept = readDraft(draftKey(userId, conversationId, first));
    if (!kept) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the browser's storage is read once, after hydration
    setDraft({ ...kept, subject: kept.subject || props.replySubject });
    setNotice(COMPOSE_WORDS.draftRestored);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per conversation (the page keys the composer by it)
  }, []);

  function change(next: Partial<Draft>) {
    const updated = { ...draft, ...next };
    setDraft(updated);
    writeDraft(draftKey(userId, conversationId, channel), updated);
  }
  function switchTo(next: Channel) {
    if (next === channel || off[next]) return;
    writeDraft(draftKey(userId, conversationId, channel), draft);
    const kept = readDraft(draftKey(userId, conversationId, next));
    // the words go with the person to the other channel unless that channel has its own draft
    const moved = kept ?? { ...EMPTY, body: draft.body, subject: props.replySubject };
    setDraft({ ...moved, subject: moved.subject || props.replySubject });
    setChannel(next);
    setPicker(null);
    setOffer(false);
  }

  const options = picker
    ? snippets
        .filter((s) => s.channel === "any" || s.channel === channel)
        .filter((s) => `${s.folder ?? ""} ${s.name}`.toLowerCase().includes(picker.query.toLowerCase()))
        .slice(0, MAX_OPTIONS)
    : [];
  const open = picker !== null && options.length > 0;
  const listId = `${id}-snippets`;
  const optionId = (n: number) => `${id}-snippet-${n}`;

  function follow(text: string, caret: number) {
    const at = slashAt(text, caret);
    setPicker(at ? { ...at, active: 0 } : null);
  }
  function insert(snippet: Snippet) {
    if (!picker) return;
    const caret = body.current?.selectionStart ?? draft.body.length;
    const text = draft.body.slice(0, picker.start) + snippet.body + draft.body.slice(caret);
    change({ body: text });
    setPicker(null);
    const end = picker.start + snippet.body.length;
    requestAnimationFrame(() => {
      body.current?.focus();
      body.current?.setSelectionRange(end, end);
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setPicker({ ...picker!, active: (picker!.active + step + options.length) % options.length });
        return;
      }
      if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        insert(options[picker!.active] ?? options[0]!);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setPicker(null);
        return;
      }
    }
    // fix round 1, I1: the shortcut does what the form's main button does: Send, or Schedule while Send later is open
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      formRef.current?.requestSubmit();
    }
  }

  const sent = (words: string) => {
    // fix round 1, M7: the words went, so no channel of this conversation keeps them as a draft
    for (const c of ["sms", "email"] as const) writeDraft(draftKey(userId, conversationId, c), EMPTY);
    setDraft({ ...EMPTY, subject: props.replySubject });
    setLater(null);
    setNotice(words);
    router.refresh();
    status.current?.focus();
  };
  const message = (by: Channel) => ({
    contact_id: contactId,
    channel: by,
    subject: by === "email" ? draft.subject : "",
    body: draft.body,
    ...(by === "sms" && from ? { from } : {}),
    ...(by === "email" ? { cc: draft.cc, bcc: draft.bcc } : {}),
  });

  async function send(by: Channel) {
    if (busy || off[by]) return;
    setNotice("");
    setOffer(false);
    let emailInstead = false;
    const done = await submit(async () => {
      const result = await sendContactMessage({ ...message(by), request_id: crypto.randomUUID() });
      emailInstead = !result.ok && result.emailInstead === true && off.email === null;
      return result;
    });
    setOffer(emailInstead);
    if (done) sent(done.status === "demo" ? "Demo: not sent." : "Sent.");
  }

  async function schedule(at: string) {
    if (busy || off[channel]) return;
    setNotice("");
    const done = await submit(() => scheduleMessage({ ...message(channel), at }));
    if (!done) return;
    if ("quietUntil" in done) return setLater({ at, quiet: done.quietUntil });
    sent(COMPOSE_WORDS.scheduled);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (later) void schedule(later.at);
    else void send(channel);
  }

  const now = new Date();
  const laterIso = later?.at ? wallClockToIso(later.at, timeZone) : null;
  const short = channel === "sms" ? shortenerIn(draft.body) : null;
  const counterId = `${id}-counter`;

  if (bothOff) {
    return (
      <div className="flex flex-col gap-1 text-sm">
        <p className="font-medium">{name} cannot get a text or an email from here.</p>
        <p className="text-muted-foreground">
          Text: {off.sms}. Email: {off.email}.
        </p>
      </div>
    );
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate aria-label={`Reply to ${name}`} className="flex flex-col gap-2.5">
      {/* a refusal says why above the composer, and the text stays */}
      <FormError id={`${id}-error`} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      {offer && (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <Button type="button" variant="outline" size="sm" onClick={() => switchTo("email")}>
            Write it as an email
          </Button>
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div role="radiogroup" aria-label="Send by" className="inline-flex rounded-md border bg-card p-0.5">
          {(["sms", "email"] as const).map((value) => (
            <label
              key={value}
              className={cn(
                "flex min-h-8 cursor-pointer items-center gap-1.5 rounded-[5px] px-3 text-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-ring",
                channel === value ? "bg-primary text-primary-foreground" : "text-muted-foreground",
                off[value] && "cursor-not-allowed opacity-60",
              )}
            >
              <input
                type="radio"
                name={`${id}-channel`}
                value={value}
                className="sr-only"
                checked={channel === value}
                disabled={off[value] !== null}
                aria-describedby={off[value] ? `${id}-off-${value}` : undefined}
                onChange={() => switchTo(value)}
              />
              {value === "sms" ? "Text" : "Email"}
            </label>
          ))}
        </div>
        {(["sms", "email"] as const).map((value) =>
          off[value] ? (
            <p key={value} id={`${id}-off-${value}`} className="meta">
              {value === "sms" ? "Text" : "Email"} is off: {off[value]}.
            </p>
          ) : null,
        )}
      </div>

      {channel === "sms" && (numbers.length > 0 || props.demo) && (
        <SelectField label="From" id={`${id}-from`} value={from} onChange={(e) => setFrom(e.target.value)} error={fieldErrors.from}>
          {(numbers.length > 0 ? numbers : [""]).map((n) => (
            <option key={n} value={n}>
              {n ? formatPhone(n) : COMPOSE_WORDS.demoNumber}
            </option>
          ))}
        </SelectField>
      )}
      {channel === "email" && (
        <>
          <p className="meta">From {emailFrom ?? "the connected email account"}</p>
          <TextField label="Subject" id={`${id}-subject`} autoComplete="off" maxLength={200} value={draft.subject} onChange={(e) => change({ subject: e.target.value })} error={fieldErrors.subject} />
          {copies || draft.cc || draft.bcc ? (
            <div className="grid gap-2.5 sm:grid-cols-2">
              <TextField label="CC" id={`${id}-cc`} autoComplete="off" inputMode="email" hint="Addresses, separated by commas" value={draft.cc} onChange={(e) => change({ cc: e.target.value })} error={fieldErrors.cc} />
              <TextField label="BCC" id={`${id}-bcc`} autoComplete="off" inputMode="email" hint="Addresses, separated by commas" value={draft.bcc} onChange={(e) => change({ bcc: e.target.value })} error={fieldErrors.bcc} />
            </div>
          ) : (
            <Button type="button" variant="ghost" size="sm" className="w-fit" onClick={() => setCopies(true)}>
              Add CC or BCC
            </Button>
          )}
        </>
      )}

      <div className="relative flex flex-col gap-1.5">
        <label htmlFor={`${id}-body`} className="text-sm font-medium">
          Message
        </label>
        <textarea
          ref={body}
          id={`${id}-body`}
          name="body"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open ? optionId(picker!.active) : undefined}
          aria-invalid={fieldErrors.body ? true : undefined}
          aria-describedby={[fieldErrors.body ? `${id}-body-error` : null, `${id}-hint`, channel === "sms" ? counterId : null].filter(Boolean).join(" ")}
          maxLength={5000}
          value={draft.body}
          onChange={(e) => {
            change({ body: e.target.value });
            follow(e.target.value, e.target.selectionStart);
          }}
          onKeyDown={onKeyDown}
          onClick={(e) => follow(e.currentTarget.value, e.currentTarget.selectionStart)}
          onBlur={() => setPicker(null)}
          className={cn("min-h-20 py-2", control)}
        />
        <ul
          id={listId}
          role="listbox"
          aria-label="Saved replies"
          hidden={!open}
          className="absolute bottom-full left-0 z-20 mb-1 max-h-64 w-full max-w-md overflow-y-auto rounded-md border bg-popover p-1 shadow-md"
        >
          {options.map((s, n) => (
            <li
              key={s.id}
              id={optionId(n)}
              role="option"
              aria-selected={picker?.active === n}
              // keeps focus in the message box: the click inserts, the box stays the combobox
              onMouseDown={(e) => {
                e.preventDefault();
                insert(s);
              }}
              className={cn("flex cursor-pointer flex-col gap-0.5 rounded-sm px-2.5 py-1.5 text-sm", picker?.active === n && "bg-accent")}
            >
              <span className="font-medium [overflow-wrap:anywhere]">
                {s.folder ? <span className="text-muted-foreground">{s.folder} · </span> : null}
                {s.name}
              </span>
              <span className="line-clamp-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">{s.body}</span>
            </li>
          ))}
        </ul>
        <FormError id={`${id}-body-error`} message={fieldErrors.body ?? null} />
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <p id={`${id}-hint`}>{snippets.length > 0 ? COMPOSE_WORDS.snippetsHint : "Placeholders such as {{contact.first_name}} are filled in when it sends."}</p>
          {channel === "sms" && (
            <>
              <p id={counterId} className="tabular-nums">
                {counterWords(draft.body, props.firstFrom)}
              </p>
              {/* fix round 1, M6: read out only when the number of texts changes, not on every key */}
              <span className="sr-only" aria-live="polite" data-slot="texts-live">
                {textsWords(draft.body, props.firstFrom)}
              </span>
            </>
          )}
        </div>
        {short && <p className="text-sm text-warning">{COMPOSE_WORDS.shortener}</p>}
        {statusOnly && channel === "sms" && <p className="meta">Texts to this client&apos;s contacts are status updates only. Send offers by email.</p>}
      </div>

      {later && (
        <fieldset className="flex flex-col gap-2 rounded-md border bg-card p-3">
          <legend className="px-1 text-sm font-medium">Send later</legend>
          <TextField
            label={`Date and time (${cityOf(timeZone)} time)`}
            id={`${id}-at`}
            type="datetime-local"
            min={isoToWallClock(now.toISOString(), timeZone)}
            value={later.at}
            onChange={(e) => setLater({ at: e.target.value, quiet: null })}
            error={fieldErrors.at}
          />
          {laterIso && (
            <p className="text-sm" aria-live="polite">
              {Date.parse(laterIso) <= now.getTime() ? COMPOSE_WORDS.past : `Goes ${laterWords(laterIso, now, timeZone)}`}
            </p>
          )}
          {later.quiet && (
            <div className="flex flex-col gap-2 text-sm" role="status">
              <p>{quietWords(later.quiet, now, timeZone)}</p>
              <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => void schedule(isoToWallClock(later.quiet!, timeZone))}>
                Schedule for {laterWords(later.quiet, now, timeZone)}
              </Button>
            </div>
          )}
        </fieldset>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {later ? (
          <>
            <Button type="submit" disabled={busy || !later.at}>
              <CalendarClock aria-hidden="true" />
              Schedule
            </Button>
            <Button type="button" variant="ghost" onClick={() => setLater(null)}>
              Back to Send now
            </Button>
          </>
        ) : (
          <>
            <Button type="submit" disabled={busy} aria-keyshortcuts="Control+Enter Meta+Enter" title="Ctrl+Enter">
              <Send aria-hidden="true" />
              Send
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setLater({ at: isoToWallClock(new Date(Date.now() + 3_600_000).toISOString(), timeZone).slice(0, 14) + "00", quiet: null })}>
              <CalendarClock aria-hidden="true" />
              Send later
            </Button>
          </>
        )}
        <p ref={status} role="status" tabIndex={-1} className="text-sm">
          {notice}
        </p>
      </div>
    </form>
  );
}
