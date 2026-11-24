"use client";

import { LoaderCircle, MessageSquareText, PhoneForwarded, ShieldAlert, StickyNote } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { AfterChat } from "@/components/demo/after-chat";
import { TextBackCard } from "@/components/demo/text-back-card";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { endDemoChat, openDemoChat, sayDemoLine, startDemoChat } from "@/lib/actions/demo-chat";
import type { ActionResult } from "@/lib/actions/result";
import type { AfterChat as After, ChatCard } from "@/lib/demo/chat";
import { DEMO_WORDS, LINE_MAX } from "@/lib/demo/words";

// Task DS-3 (demo spec §2 D-f to D-h, §5 Flow B, §8): the Try it screen. Renan types as a caller; each line goes to the real receptionist
// (sayDemoLine) and its answer, the cards and, when the chat ends, the after-chat panel come back. Nothing here calls or texts anyone: the
// cards say so. The log is a polite live region, so each answer is read out once; focus stays in the line box while chatting, then moves to
// the after-chat panel's heading. A tab closed mid-chat resumes on opening (openDemoChat).
type Entry = { kind: "line"; who: "caller" | "receptionist"; text: string; twice?: boolean } | { kind: "card"; card: ChatCard };
type Chat = { session: string; gen: number };

const W = DEMO_WORDS;
const lines = (who: "caller" | "receptionist", texts: readonly string[]): Entry[] => texts.map((text) => ({ kind: "line", who, text }));
// spec D-h, EN813 item 2: the gas line is said twice on a call; the screen shows a line said twice in a row once, with a note
function collapse(entries: readonly Entry[]): Entry[] {
  const out: Entry[] = [];
  for (const entry of entries) {
    const last = out.at(-1);
    if (entry.kind === "line" && entry.who === "receptionist" && last?.kind === "line" && last.who === "receptionist" && last.text === entry.text) out[out.length - 1] = { ...last, twice: true };
    else out.push(entry);
  }
  return out;
}

export function TryIt({ prospectId, business, textBack }: { prospectId: number; business: string; textBack: string }) {
  const [chat, setChat] = useState<Chat | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [after, setAfter] = useState<After | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"start" | "send" | "end" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [missed, setMissed] = useState(false);
  // EN822 M1: a chat that has ended (or is being ended) while its after-chat panel and summary are written
  const [closing, setClosing] = useState<Chat | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const afterHeading = useRef<HTMLHeadingElement>(null);
  const closingHeading = useRef<HTMLHeadingElement>(null);
  const logEnd = useRef<HTMLDivElement>(null);
  const focusLine = useRef(false); // after Start and after each answer, the line box takes focus once it is on screen
  const focusName = useRef(false); // DS-7 (C538): after New chat, the first-name field takes focus once the start form is back

  useEffect(() => {
    let live = true;
    openDemoChat({ prospectId })
      .then((opened) => {
        if (!live) return;
        if (opened.ok && opened.data) {
          setChat({ session: opened.data.session, gen: opened.data.gen });
          setEntries(opened.data.lines.flatMap((l) => lines(l.who, [l.text])));
        } else if (!opened.ok) setError(opened.error);
      })
      .catch(() => live && setError("Could not reach the server. Check your connection and try again."))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [prospectId]);
  useEffect(() => {
    logEnd.current?.scrollIntoView({ block: "nearest" });
    if (focusLine.current && input.current) {
      focusLine.current = false;
      input.current.focus();
    }
  }, [entries, chat]); // chat too: a failed End puts the line box back
  useEffect(() => {
    if (after) afterHeading.current?.focus();
    else if (focusName.current) {
      focusName.current = false;
      nameInput.current?.focus();
    }
  }, [after]);
  useEffect(() => {
    if (closing) closingHeading.current?.focus();
  }, [closing]);

  async function run<T>(what: "start" | "send" | "end", call: () => Promise<ActionResult<T>>): Promise<T | null> {
    setBusy(what);
    setError(null);
    setFieldError(null);
    try {
      const result = await call();
      if (result.ok) return result.data;
      const field = result.fieldErrors?.text ?? result.fieldErrors?.firstName;
      if (field) setFieldError(field);
      else setError(result.error);
      return null;
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function start(firstName: string) {
    const opened = await run("start", () => startDemoChat({ prospectId, firstName }));
    if (!opened) return;
    setAfter(null);
    setChat({ session: opened.session, gen: opened.gen });
    focusLine.current = true;
    setEntries(opened.lines.flatMap((l) => lines(l.who, [l.text])));
  }

  async function onStart(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await start(String(new FormData(event.currentTarget).get("firstName") ?? ""));
  }

  // DS-7 (C538): New chat goes back to the start form (the caller's first name, then Start chat), not straight into a "Demo caller" chat
  function newChat() {
    focusName.current = true;
    setEntries([]);
    setAfter(null);
  }

  async function onSay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!chat || busy) return;
    const form = event.currentTarget;
    const text = String(new FormData(form).get("text") ?? "");
    const step = await run("send", () => sayDemoLine({ prospectId, session: chat.session, gen: chat.gen, text }));
    if (!step) return;
    form.reset();
    focusLine.current = !step.ended;
    setEntries((now) => [...now, ...lines("caller", [text.trim()]), ...lines("receptionist", step.said), ...step.cards.map((card): Entry => ({ kind: "card", card }))]);
    // EN822 M1: the receptionist ended the chat: its last lines and cards are on screen now; the panel and its summary follow
    if (step.ended) await close(chat, true);
  }

  // End (the button), or the panel of a chat the receptionist ended (`ended`): the summary is written meanwhile, shown as a calm status. An
  // End that fails leaves the chat open; a panel that fails after the receptionist's end offers Try again
  async function close(target: Chat, ended: boolean) {
    setChat(null);
    setClosing(target);
    const panel = await run("end", () => endDemoChat({ prospectId, session: target.session, gen: target.gen }));
    if (panel) {
      setClosing(null);
      setAfter(panel);
    } else if (!ended) {
      // EN825 N1: the End button is gone with the panel's try; focus goes back to the line box
      focusLine.current = true;
      setClosing(null);
      setChat(target);
    }
  }

  const started = chat !== null || after !== null || entries.length > 0;
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,42rem)_minmax(16rem,22rem)] lg:gap-8">
      <section aria-labelledby="chat-title" className="card flex min-w-0 flex-col gap-5 p-5 max-sm:p-4">
        <div className="flex flex-col gap-1">
          <h2 id="chat-title" className="section-title">
            {W.log}
          </h2>
          <p className="meta">{W.shownNotSent}</p>
        </div>

        {started && (
          <div role="log" aria-label={`${W.log} with ${business}'s receptionist`} aria-live="polite">
            <ol className="flex flex-col gap-3">
              {collapse(entries).map((entry, i, all) => {
                const before = all[i - 1];
                // the speaker's name once per run of their lines (the screen reader still hears it on each)
                const named = entry.kind === "line" && !(before?.kind === "line" && before.who === entry.who);
                return (
                  <li key={i} className={cn("flex flex-col", entry.kind === "line" && entry.who === "caller" ? "items-end" : "items-start", !named && entry.kind === "line" && "-mt-1.5")}>
                    {entry.kind === "line" ? <Line entry={entry} named={named} /> : <Card card={entry.card} />}
                  </li>
                );
              })}
            </ol>
            <div ref={logEnd} aria-hidden="true" className="h-0" />
          </div>
        )}

        {chat ? (
          <div className="flex flex-col gap-3 border-t pt-4">
            <form onSubmit={onSay} noValidate className="flex flex-col gap-2">
              <label htmlFor="text" className="text-sm font-medium">
                {W.line}
              </label>
              <div className="flex gap-2 max-sm:flex-col">
                <input
                  ref={input}
                  id="text"
                  name="text"
                  type="text"
                  autoComplete="off"
                  maxLength={LINE_MAX}
                  aria-invalid={fieldError ? true : undefined}
                  aria-describedby={fieldError ? "text-error" : undefined}
                  readOnly={busy !== null}
                  aria-busy={busy === "send" ? true : undefined}
                  className="h-10 min-w-0 flex-1 rounded-md border border-input bg-card px-3 text-sm placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:bg-muted aria-invalid:border-destructive"
                />
                <Button type="submit" disabled={busy !== null} className="h-10 px-4">
                  {busy === "send" ? W.sending : W.send}
                </Button>
              </div>
              <FormError id="text-error" message={fieldError} />
            </form>
            <div>
              <Button type="button" variant="outline" disabled={busy !== null} onClick={() => close(chat, false)}>
                {busy === "end" ? W.ending : W.end}
              </Button>
            </div>
          </div>
        ) : closing ? (
          <section aria-labelledby="closing-title" className="flex flex-col gap-3 border-t pt-5">
            <h2 id="closing-title" ref={closingHeading} tabIndex={-1} className="section-title focus:outline-none">
              {W.after.title}
            </h2>
            {busy !== "end" && (
              <div>
                {/* EN825 N1: focus to the heading first, so it never drops to the page when this button goes */}
                <Button type="button" variant="outline" onClick={() => (closingHeading.current?.focus(), close(closing, true))}>
                  {W.after.retry}
                </Button>
              </div>
            )}
          </section>
        ) : after ? (
          <AfterChat after={after} headingRef={afterHeading}>
            <Button type="button" variant="outline" disabled={busy !== null} onClick={newChat} className="max-sm:w-full">
              {W.newChat}
            </Button>
          </AfterChat>
        ) : (
          <form onSubmit={onStart} noValidate className="flex flex-col gap-4">
            <div className="max-w-xs">
              <TextField ref={nameInput} label={W.firstName} id="firstName" autoComplete="off" maxLength={50} hint={W.firstNameHelp} error={fieldError} disabled={busy !== null || loading} />
            </div>
            <div>
              <Button type="submit" disabled={busy !== null || loading}>
                {busy === "start" ? W.starting : W.start}
              </Button>
            </div>
          </form>
        )}
        {/* EN825 N1: one status element always on the page, so "Writing the summary." is read out when it appears */}
        <div id="chat-status" role="status" className="empty:hidden">
          {closing && busy === "end" && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />
              {W.after.writing}
            </p>
          )}
        </div>
        <FormError id="chat-error" message={error} />
      </section>

      <aside aria-labelledby="missed-title" className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 id="missed-title" className="section-title">
            {W.missedCall}
          </h2>
          <p className="text-sm text-muted-foreground">{W.missedCallHelp}</p>
        </div>
        <div>
          <Button type="button" variant="outline" aria-expanded={missed} aria-controls="text-back" onClick={() => setMissed((open) => !open)}>
            <MessageSquareText aria-hidden="true" data-icon="inline-start" />
            {missed ? W.hideMissedCall : W.missedCallButton}
          </Button>
        </div>
        {missed && <TextBackCard id="text-back" text={textBack} />}
      </aside>
    </div>
  );
}

function Line({ entry, named }: { entry: Extract<Entry, { kind: "line" }>; named: boolean }) {
  const caller = entry.who === "caller";
  return (
    <>
      {named && (
        <span aria-hidden="true" className="mb-1 px-1 text-xs font-medium text-muted-foreground">
          {caller ? W.you : W.receptionist}
        </span>
      )}
      <p className={cn("max-w-[34rem] rounded-2xl px-3.5 py-2.5 text-sm leading-6 break-words max-sm:max-w-full", caller ? "rounded-br-md bg-primary text-primary-foreground" : "rounded-bl-md bg-surface-2")}>
        <span className="sr-only">{caller ? W.you : W.receptionist}: </span>
        {entry.text}
      </p>
      {entry.twice && <span className="mt-1 px-1 text-xs text-muted-foreground">{W.saidTwice}</span>}
    </>
  );
}

const CARD_ICON = { on_call: PhoneForwarded, team: PhoneForwarded, gas: ShieldAlert, message: StickyNote } as const;

function Card({ card }: { card: ChatCard }) {
  const words = W.cards[card.kind];
  const Icon = CARD_ICON[card.kind];
  const body = card.kind === "on_call" ? W.cards.on_call.body(card.last4 ?? null) : card.kind === "message" ? W.cards.message.body(card.name ?? "the caller") : words.body("");
  return (
    <div role="group" aria-label={words.title} className="flex w-full max-w-[34rem] gap-3 rounded-lg border bg-card p-3.5 shadow-xs">
      <Icon aria-hidden="true" className={cn("mt-0.5 size-5 shrink-0", card.kind === "gas" ? "text-destructive" : "text-muted-foreground")} />
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-semibold">{words.title}</p>
          <Chip tone={card.kind === "gas" ? "danger" : "neutral"}>{words.tag}</Chip>
        </div>
        <p className="text-sm text-muted-foreground">{body}</p>
      </div>
    </div>
  );
}
