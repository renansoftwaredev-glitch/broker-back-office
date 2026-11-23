"use client";

import { CalendarClock, LoaderCircle, NotebookPen, Pencil, Send, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { cn } from "cn";
import { control, FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { useSubmit } from "@/components/use-submit";
import { RuleOffer } from "@/components/conversations/rule-offer";
import { FUNDING_TEXT_HINT, STATUS_ONLY_HINT } from "@/components/request-payment";
import { recordConsent } from "@/lib/actions/consents";
import { addConversationNote, suggestReply } from "@/lib/actions/conversations";
import { scheduleMessage, sendContactMessage } from "@/lib/actions/messages";
import { draftRule } from "@/lib/ai/rule-words";
import type { Snippet } from "@/lib/conversations/inbox";
import { COMPOSE_WORDS, counterWords, laterDefault, laterWords, quietWords, shortenerIn, SUGGEST_WORDS, textsWords } from "@/lib/conversations/compose";
import { mentionAt, NOTE_WORDS } from "@/lib/conversations/notes";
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
// - Note (Task R4a-3; GHL-PARITY E10): a third choice beside Text and Email, open even when the contact can get neither. A note is for the
//   team only: it passes no send gate and never reaches the contact. "@" at the start of a word opens the team members who can open this
//   client (the same combobox as "/") and inserts "@<their email>"; each person mentioned gets an alert. Its draft is kept like the others.
// - Suggest reply (Task R4c-1), for Text and Email when the AI guards pass for this client (`suggest`): it fills the message box with a draft
//   the person edits and sends; nothing goes by itself. While the words are the suggestion's, "Suggested by AI" shows beside Message; any
//   edit clears it. A second press replaces an unedited suggestion, and asks first ("Replace your draft?") when the words are the person's
//   own. While it writes, the message box is read only, so nothing typed meanwhile is lost. Send carries the suggestion and its proof, so the
//   message records that it came from one (suggested or edited); Send later does too (Task R4c-2, EN339).
// - Task R4c-2: a suggestion written when a text came in (the client's "Suggest a reply when a text comes in") waits above the box as
//   "Suggested reply", with Send (it goes as written, marked suggested) and Edit (it fills the message box with its label, as a pressed Suggest
//   reply does). It shows while it is newer than the thread's newest message (the page decides), and once per page after either button.
// - Task AIO-1 Part B (B2): once a suggested reply the person changed has gone (Send or Send later), "Save this as a rule?" with one line
//   drafted from the edit (draftRule), under the composer (RuleOffer). Fix round 1 (I2): only a small edit with no word of the contact's
//   name is drafted; otherwise the box starts empty with a hint.

type Channel = "sms" | "email";
type Mode = Channel | "note";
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
  funding?: boolean; // Ruling EN968: a person's own text goes to anyone who agreed to texts, with no offer or amount
  name: string;
  // the people a note may mention: the client's team but the person writing (Task R4a-3)
  team: { userId: string; email: string }[];
  // Task R4c-1: Suggest reply shows (the AI guards pass for this client; past the month's AI it shows and says so when pressed)
  suggest: boolean;
  // Task R4c-2: the waiting auto-suggestion (a text) with this member's proof; null when there is none newer than the newest message
  // AIO-1 B5: `held`, why Auto-pilot held this reply back (its second check), when it did
  waiting?: { text: string; proof: string | null; held?: string | null } | null;
};
type Draft = { body: string; subject: string; cc: string; bcc: string };
const EMPTY: Draft = { body: "", subject: "", cc: "", bcc: "" };
const MAX_OPTIONS = 8;

const draftKey = (userId: string, conversationId: number, channel: Mode) => `trifecta:draft:${userId}:${conversationId}:${channel}`;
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

type Option = { key: string; text: string; title: ReactNode; detail: string | null };

export function Composer(props: ComposerProps & { clientId: number }) {
  const { contactId, conversationId, userId, timeZone, off, numbers, emailFrom, snippets, statusOnly, funding = false, name, team } = props;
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
  const [agree, setAgree] = useState(false); // Ruling EN968: a text refused for want of text consent offers "They agreed to texts"
  const [picker, setPicker] = useState<{ start: number; query: string; active: number } | null>(null);
  const [later, setLater] = useState<{ at: string; quiet: string | null } | null>(null);
  const body = useRef<HTMLTextAreaElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const bothOff = off.sms !== null && off.email !== null;
  const [noting, setNoting] = useState(bothOff); // the Note tab (Task R4a-3); the only one open when neither channel is
  const [note, setNote] = useState("");
  const noteKey = draftKey(userId, conversationId, "note");
  // Suggest reply (Task R4c-1): the words given and their proof, for the channel they were written for
  const [suggested, setSuggested] = useState<{ text: string; proof: string | null; channel: Channel } | null>(null);
  const [rule, setRule] = useState<string | null>(null); // AIO-1 B2: the rule drafted from an edited suggestion that went
  const [suggesting, setSuggesting] = useState(false);
  const [suggestError, setSuggestError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const replaceButton = useRef<HTMLButtonElement>(null);
  const suggestButton = useRef<HTMLButtonElement>(null);
  const fresh = !noting && suggested !== null && suggested.channel === channel && draft.body === suggested.text;
  const [waitingUsed, setWaitingUsed] = useState(false);
  const waiting = !waitingUsed && off.sms === null ? (props.waiting ?? null) : null;

  // a draft left here before comes back (after the first render, so the server's page and this one agree)
  useEffect(() => {
    const kept = readDraft(draftKey(userId, conversationId, first));
    const keptNote = readDraft(noteKey);
    /* eslint-disable react-hooks/set-state-in-effect -- the browser's storage is read once, after hydration */
    if (kept) setDraft({ ...kept, subject: kept.subject || props.replySubject });
    if (keptNote) setNote(keptNote.body);
    if (noting ? keptNote : kept) setNotice(COMPOSE_WORDS.draftRestored);
    /* eslint-enable react-hooks/set-state-in-effect */
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per conversation (the page keys the composer by it)
  }, []);

  function change(next: Partial<Draft>) {
    const updated = { ...draft, ...next };
    setDraft(updated);
    writeDraft(draftKey(userId, conversationId, channel), updated);
  }
  function changeNote(text: string) {
    setNote(text);
    writeDraft(noteKey, { ...EMPTY, body: text });
  }
  // the message box holds the note on the Note tab, else the message
  const box = noting ? note : draft.body;
  const setBox = (text: string) => (noting ? changeNote(text) : change({ body: text }));
  function switchTo(next: Mode) {
    if (next === "note" || noting) {
      setPicker(null);
      setOffer(false);
    }
    if (next === "note") return setNoting(true);
    if (off[next]) return;
    if (noting) setNoting(false);
    if (next === channel) return;
    writeDraft(draftKey(userId, conversationId, channel), draft);
    const kept = readDraft(draftKey(userId, conversationId, next));
    // the words go with the person to the other channel unless that channel has its own draft
    const moved = kept ?? { ...EMPTY, body: draft.body, subject: props.replySubject };
    setDraft({ ...moved, subject: moved.subject || props.replySubject });
    setChannel(next);
    setPicker(null);
    setOffer(false);
  }

  // "/" offers the saved replies for this channel; on the Note tab "@" offers the team
  const options: Option[] = !picker
    ? []
    : noting
      ? team
          .filter((m) => m.email.toLowerCase().includes(picker.query.toLowerCase()))
          .slice(0, MAX_OPTIONS)
          .map((m) => ({ key: m.userId, text: `@${m.email} `, title: m.email, detail: null }))
      : snippets
          .filter((s) => s.channel === "any" || s.channel === channel)
          .filter((s) => `${s.folder ?? ""} ${s.name}`.toLowerCase().includes(picker.query.toLowerCase()))
          .slice(0, MAX_OPTIONS)
          .map((s) => ({
            key: String(s.id),
            text: s.body,
            title: (
              <>
                {s.folder ? <span className="text-muted-foreground">{s.folder} · </span> : null}
                {s.name}
              </>
            ),
            detail: s.body,
          }));
  const open = picker !== null && options.length > 0;
  const listId = `${id}-snippets`;
  const optionId = (n: number) => `${id}-snippet-${n}`;

  function follow(text: string, caret: number) {
    const at = (noting ? mentionAt : slashAt)(text, caret);
    setPicker(at ? { ...at, active: 0 } : null);
  }
  function insert(option: Option) {
    if (!picker) return;
    const caret = body.current?.selectionStart ?? box.length;
    const text = box.slice(0, picker.start) + option.text + box.slice(caret);
    const end = picker.start + option.text.length;
    // the new words on the page and the caret after them at once, before the next key: a frame later, keys typed meanwhile would be
    // left behind it (Task C152: on a busy phone "about" became "bout …a", and " /" found no saved reply)
    flushSync(() => {
      setBox(text);
      setPicker(null);
    });
    body.current?.focus();
    body.current?.setSelectionRange(end, end);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // the keys of an input method still choosing a word (its Enter confirms the word) are the input method's (Task C158, C152 review m1);
    // Safari sends that Enter just after the composition ends, with key code 229 (fix round 1, I2)
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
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

  useEffect(() => {
    if (asking) replaceButton.current?.focus();
  }, [asking]);

  function askSuggestion() {
    if (suggesting) return;
    setSuggestError(null);
    // words of the person's own are replaced only when they say so
    if (draft.body.trim() && !fresh) return setAsking(true);
    void writeSuggestion();
  }
  async function writeSuggestion() {
    setAsking(false);
    setSuggesting(true);
    setNotice(SUGGEST_WORDS.writing);
    const by = channel;
    const result = await suggestReply({ conversationId, channel: by }).catch(() => ({ ok: false as const, error: SUGGEST_WORDS.failed }));
    if (!result.ok) {
      // fix round 1 (review m3): the button was disabled while writing, so focus fell to the page; it goes back once the button is on
      flushSync(() => {
        setSuggesting(false);
        setNotice("");
        setSuggestError(result.error);
      });
      suggestButton.current?.focus();
      return;
    }
    setSuggesting(false);
    // the message box was read only meanwhile; a subject or copies typed meanwhile stay (the latest draft, not the one this call began with)
    flushSync(() => {
      setDraft((latest) => {
        const updated = { ...latest, body: result.data.text };
        writeDraft(draftKey(userId, conversationId, by), updated); // the same write twice under Strict Mode is harmless
        return updated;
      });
      setSuggested({ text: result.data.text, proof: result.data.proof, channel: by });
    });
    setNotice(SUGGEST_WORDS.filled);
    body.current?.focus();
  }
  // the waiting suggestion into the message box (a text), labelled as a pressed Suggest reply's is
  function editWaiting() {
    if (!waiting) return;
    flushSync(() => {
      if (noting || channel !== "sms") switchTo("sms");
      setDraft((latest) => {
        const updated = { ...latest, body: waiting.text };
        writeDraft(draftKey(userId, conversationId, "sms"), updated);
        return updated;
      });
      setSuggested({ text: waiting.text, proof: waiting.proof, channel: "sms" });
      setWaitingUsed(true);
    });
    setNotice(SUGGEST_WORDS.filled);
    body.current?.focus();
  }
  // the waiting suggestion as written; the person's own draft in the box stays
  async function sendWaiting() {
    if (busy || !waiting) return;
    setNotice("");
    const done = await submit(() =>
      sendContactMessage({
        contact_id: contactId,
        channel: "sms",
        subject: "",
        body: waiting.text,
        ...(from ? { from } : {}),
        request_id: crypto.randomUUID(),
        suggestion: waiting.proof ? { text: waiting.text, proof: waiting.proof } : null,
      }),
    );
    if (!done) return;
    setWaitingUsed(true);
    setNotice(done.status === "demo" ? "Demo: not sent." : "Sent.");
    router.refresh();
    status.current?.focus();
  }
  function keepDraft() {
    setAsking(false);
    suggestButton.current?.focus();
  }

  const sent = (words: string) => {
    // fix round 1, M7: the words went, so no channel of this conversation keeps them as a draft
    for (const c of ["sms", "email"] as const) writeDraft(draftKey(userId, conversationId, c), EMPTY);
    setDraft({ ...EMPTY, subject: props.replySubject });
    setSuggested(null);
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
    setRule(null);
    const edited = suggested?.channel === by ? draftRule(suggested.text, draft.body, name) : null;
    setOffer(false);
    setAgree(false);
    let emailInstead = false;
    let consent = false;
    const done = await submit(async () => {
      // the suggestion the words came from, when it was written for this channel (Task R4c-1)
      const suggestion = suggested?.channel === by && suggested.proof ? { text: suggested.text, proof: suggested.proof } : null;
      const result = await sendContactMessage({ ...message(by), request_id: crypto.randomUUID(), suggestion });
      emailInstead = !result.ok && result.emailInstead === true && off.email === null;
      consent = !result.ok && result.consent === true;
      return result;
    });
    setOffer(emailInstead);
    setAgree(consent);
    if (!done) return;
    sent(done.status === "demo" ? "Demo: not sent." : "Sent.");
    setRule(edited);
  }

  // Ruling EN968: the person's word that the contact agreed to texts, recorded as the contact page's consent form records it, then the text
  async function agreed() {
    if (busy) return;
    setNotice("");
    const recorded = await submit(() => recordConsent(contactId, "sms", "transactional", "granted", "staff", "They agreed to texts (pressed in Conversations)"));
    if (!recorded) return;
    setAgree(false);
    await send("sms");
  }

  async function schedule(at: string) {
    if (busy || off[channel]) return;
    setNotice("");
    // the suggestion the words came from goes with them (Task R4c-2, EN339)
    const suggestion = suggested?.channel === channel && suggested.proof ? { text: suggested.text, proof: suggested.proof } : null;
    const edited = suggested?.channel === channel ? draftRule(suggested.text, draft.body, name) : null;
    const done = await submit(() => scheduleMessage({ ...message(channel), at, suggestion }));
    if (!done) return;
    if ("quietUntil" in done) return setLater({ at, quiet: done.quietUntil });
    sent(COMPOSE_WORDS.scheduled);
    setRule(edited);
  }

  async function saveNote() {
    if (busy) return;
    setNotice("");
    const done = await submit(() => addConversationNote({ conversationId, body: note }));
    if (!done) return;
    writeDraft(noteKey, EMPTY);
    setNote("");
    setNotice(NOTE_WORDS.added);
    router.refresh();
    status.current?.focus();
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (noting) void saveNote();
    else if (later) void schedule(later.at);
    else void send(channel);
  }

  const now = new Date();
  const laterIso = later?.at ? wallClockToIso(later.at, timeZone) : null;
  const short = channel === "sms" ? shortenerIn(draft.body) : null;
  const counterId = `${id}-counter`;

  return (
    <>
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate aria-label={`Reply to ${name}`} className="flex flex-col gap-2.5">
      {/* a refusal says why above the composer, and the text stays */}
      <FormError id={`${id}-error`} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      {waiting && (
        <section aria-labelledby={`${id}-waiting`} data-slot="auto-suggestion" className="flex flex-col gap-2 rounded-md border border-info/50 bg-card p-3 shadow-xs">
          <p id={`${id}-waiting`} className="flex items-center gap-1.5 text-sm font-semibold text-info">
            <Sparkles aria-hidden="true" className="size-3.5" />
            Suggested reply
          </p>
          {waiting.held && <p className="text-sm text-muted-foreground">{`Auto-pilot did not send this. ${waiting.held}`}</p>}
          <p className="text-sm leading-[1.375rem] whitespace-pre-wrap [overflow-wrap:anywhere]">{waiting.text}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={busy} aria-label="Send the suggested reply" onClick={() => void sendWaiting()}>
              <Send aria-hidden="true" />
              Send
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={busy} aria-label="Edit the suggested reply" onClick={editWaiting}>
              <Pencil aria-hidden="true" />
              Edit
            </Button>
          </div>
        </section>
      )}
      {agree && channel === "sms" && (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void agreed()}>
            They agreed to texts
          </Button>
        </p>
      )}
      {offer && (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <Button type="button" variant="outline" size="sm" onClick={() => switchTo("email")}>
            Write it as an email
          </Button>
        </p>
      )}
      {bothOff && <p className="text-sm font-medium">{name} cannot get a text or an email from here.</p>}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div role="radiogroup" aria-label="Write as" className="inline-flex rounded-md border bg-card p-0.5">
          {(["sms", "email", "note"] as const).map((value) => {
            const on = value === "note" ? noting : !noting && channel === value;
            const closed = value !== "note" && off[value] !== null;
            return (
              <label
                key={value}
                className={cn(
                  "flex min-h-8 cursor-pointer items-center gap-1.5 rounded-[5px] px-3 text-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-ring",
                  on ? (value === "note" ? "bg-warning-soft text-warning" : "bg-primary text-primary-foreground") : "text-muted-foreground",
                  closed && "cursor-not-allowed opacity-60",
                )}
              >
                <input
                  type="radio"
                  name={`${id}-channel`}
                  value={value}
                  className="sr-only"
                  checked={on}
                  disabled={closed || suggesting}
                  aria-describedby={closed ? `${id}-off-${value}` : undefined}
                  onChange={() => switchTo(value)}
                />
                {value === "note" && <NotebookPen aria-hidden="true" className="size-3.5" />}
                {value === "sms" ? "Text" : value === "email" ? "Email" : NOTE_WORDS.tab}
              </label>
            );
          })}
        </div>
        {(["sms", "email"] as const).map((value) =>
          off[value] ? (
            <p key={value} id={`${id}-off-${value}`} className="meta">
              {value === "sms" ? "Text" : "Email"} is off: {off[value]}.
            </p>
          ) : null,
        )}
      </div>

      {!noting && channel === "sms" && (numbers.length > 0 || props.demo) && (
        <SelectField label="From" id={`${id}-from`} value={from} onChange={(e) => setFrom(e.target.value)} error={fieldErrors.from}>
          {(numbers.length > 0 ? numbers : [""]).map((n) => (
            <option key={n} value={n}>
              {n ? formatPhone(n) : COMPOSE_WORDS.demoNumber}
            </option>
          ))}
        </SelectField>
      )}
      {!noting && channel === "email" && (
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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex flex-wrap items-center gap-2">
            <label htmlFor={`${id}-body`} className="text-sm font-medium">
              {noting ? NOTE_WORDS.label : "Message"}
            </label>
            {fresh && (
              <Chip tone="info" id={`${id}-suggested`} data-slot="suggested">
                <Sparkles aria-hidden="true" />
                {SUGGEST_WORDS.label}
              </Chip>
            )}
          </span>
          {props.suggest && !noting && !off[channel] && (
            <Button ref={suggestButton} type="button" variant="outline" size="sm" disabled={suggesting} onClick={askSuggestion}>
              {suggesting ? <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" /> : <Sparkles aria-hidden="true" />}
              {suggesting ? SUGGEST_WORDS.writing : SUGGEST_WORDS.button}
            </Button>
          )}
        </div>
        {!noting && <FormError id={`${id}-suggest-error`} message={suggestError} />}
        {asking && !noting && (
          <div
            role="group"
            aria-labelledby={`${id}-replace`}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.preventDefault();
              keepDraft();
            }}
            className="flex flex-col gap-2 rounded-md border bg-card p-3"
          >
            <p id={`${id}-replace`} className="text-sm font-medium">
              {SUGGEST_WORDS.replace}
            </p>
            <p className="meta">{SUGGEST_WORDS.replaceHint}</p>
            <div className="flex flex-wrap gap-2">
              <Button ref={replaceButton} type="button" size="sm" onClick={() => void writeSuggestion()}>
                {SUGGEST_WORDS.replaceYes}
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={keepDraft}>
                {SUGGEST_WORDS.replaceNo}
              </Button>
            </div>
          </div>
        )}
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
          aria-describedby={[fieldErrors.body ? `${id}-body-error` : null, fresh ? `${id}-suggested` : null, `${id}-hint`, !noting && channel === "sms" ? counterId : null].filter(Boolean).join(" ")}
          aria-busy={suggesting || undefined}
          readOnly={suggesting && !noting}
          maxLength={5000}
          value={box}
          onChange={(e) => {
            setBox(e.target.value);
            follow(e.target.value, e.target.selectionStart);
          }}
          onKeyDown={onKeyDown}
          onClick={(e) => follow(e.currentTarget.value, e.currentTarget.selectionStart)}
          onBlur={() => setPicker(null)}
          className={cn("min-h-20 py-2", control, noting && "border-warning/60 bg-warning-soft/30")}
        />
        <ul
          id={listId}
          role="listbox"
          aria-label={noting ? NOTE_WORDS.people : "Saved replies"}
          hidden={!open}
          className="absolute bottom-full left-0 z-20 mb-1 max-h-64 w-full max-w-md overflow-y-auto rounded-md border bg-popover p-1 shadow-md"
        >
          {options.map((o, n) => (
            <li
              key={o.key}
              id={optionId(n)}
              role="option"
              aria-selected={picker?.active === n}
              // keeps focus in the message box: the click inserts, the box stays the combobox
              onMouseDown={(e) => {
                e.preventDefault();
                insert(o);
              }}
              className={cn("flex cursor-pointer flex-col gap-0.5 rounded-sm px-2.5 py-1.5 text-sm", picker?.active === n && "bg-accent")}
            >
              <span className="font-medium [overflow-wrap:anywhere]">{o.title}</span>
              {o.detail !== null && <span className="line-clamp-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">{o.detail}</span>}
            </li>
          ))}
        </ul>
        <FormError id={`${id}-body-error`} message={fieldErrors.body ?? null} />
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <p id={`${id}-hint`}>
            {noting
              ? team.length > 0
                ? NOTE_WORDS.hint
                : NOTE_WORDS.noTeam
              : snippets.length > 0
                ? COMPOSE_WORDS.snippetsHint
                : "Placeholders such as {{contact.first_name}} are filled in when it sends."}
          </p>
          {!noting && channel === "sms" && (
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
        {!noting && short && <p className="text-sm text-warning">{COMPOSE_WORDS.shortener}</p>}
        {!noting && statusOnly && channel === "sms" && <p className="meta">{funding ? FUNDING_TEXT_HINT : STATUS_ONLY_HINT}</p>}
      </div>

      {!noting && later && (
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
        {noting ? (
          <Button type="submit" disabled={busy} aria-keyshortcuts="Control+Enter Meta+Enter" title="Ctrl+Enter">
            <NotebookPen aria-hidden="true" />
            {NOTE_WORDS.add}
          </Button>
        ) : later ? (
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
            <Button type="button" variant="outline" disabled={busy} onClick={() => setLater({ at: laterDefault(Date.now(), timeZone), quiet: null })}>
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
    {rule !== null && <RuleOffer key={rule} clientId={props.clientId} draft={rule} onClose={() => setRule(null)} />}
    </>
  );
}
