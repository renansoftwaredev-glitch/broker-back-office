"use client";

import { Phone } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { usePhone } from "@/components/phone";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useSubmit } from "@/components/use-submit";
import { saveMyCalls, setCallOutcome, startCall } from "@/lib/actions/calls";
import type { CallReady } from "@/lib/calls/ready";
import { micProblem } from "@/lib/calls/mic";
import { CALL_MODES, type CallMode, DO_NOT_CALL_WORDS, missingWords, MY_CALLS_WORDS, type Outcome, OUTCOMES } from "@/lib/calls/words";

// Calls out by ring-my-phone (Task R4b-1) and in this browser (Task R4b-2, through the client's PhoneProvider): the Call button on a phone
// number (the thread's header, a call's Call back, the contact page, the deal page), a call's outcome buttons in the thread, and Settings > My calls. Each press is one action; what happened is said in a
// polite status line, a refusal in an alert; the actions refresh the page so the thread shows the call.
const OFFLINE = "Could not reach the server. Check your connection and try again.";

/** Call (or Call back): names the number it calls. Task R4b-2: in this browser or by their phone; Both asks which, the last choice on this
 *  device first. A browser call checks the microphone first; a blocked or missing one says what to do and offers the phone instead (when
 *  they have a cell). Task R4b-4 (EN344): the button always shows; when the person cannot call yet, pressing it says what is missing and
 *  where to add it (missingWords, the dialer's words). `compact`: the words are for screen readers below 768 px (the thread's header);
 *  `start`: pressed once as it appears (the dialer, after it found or made the contact). Task R6a-6 (EN428 C14): `purpose` makes it a test
 *  call (never recorded, no voicemail; `script`, the test-call script, shown with it) or a sales call (call_start's registry and state
 *  rules); the lead drawer's Test call (R6a-7) passes them. */
export function CallButton({ clientId, contactId, phone, ready, admin, label = "Call", compact = false, start = false, purpose, script }: {
  clientId: number;
  contactId: number;
  phone: string; // as people write it: (312) 555-0111
  ready: CallReady;
  admin: boolean;
  label?: string;
  compact?: boolean;
  start?: boolean;
  purpose?: "test" | "sales";
  script?: string;
}) {
  const browser = usePhone();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [problem, setProblem] = useState("");
  const [asking, setAsking] = useState(false); // a closed day or their quiet hours: the question is in the status line (EN312, EN313)
  const [choosing, setChoosing] = useState<Way[] | null>(null); // Both: this browser or my phone
  const [fallback, setFallback] = useState(false); // the browser could not call: my phone instead
  const [way, setWay] = useState<Way>("phone");
  const anyway = useRef<HTMLButtonElement>(null);
  const firstChoice = useRef<HTMLButtonElement>(null);
  const callButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking) anyway.current?.focus();
  }, [asking]);
  useEffect(() => {
    if (choosing) firstChoice.current?.focus();
  }, [choosing]);
  const missing = missingWords(ready, admin);
  const [shown, setShown] = useState(false); // the missing words, once Call is pressed
  // a demo agency's call is recorded, never made (EN283); the browser only where this client's pages hold the dialer
  const ways: Way[] = ready.demo ? ["phone"] : ready.ways.filter((w) => w === "phone" || browser.available);

  function press() {
    if (busy) return;
    if (missing) return setShown(true);
    if (ways.length < 2) return void call(ways[0] ?? "phone");
    setStatus("");
    setProblem("");
    setAsking(false);
    setFallback(false);
    const last = lastWay();
    setChoosing(last && ways.includes(last) ? [last, ...ways.filter((w) => w !== last)] : ways);
  }

  // "Call how?" closed by Cancel or Escape: focus goes back to Call (fix round 1, N-3)
  function notNow() {
    setChoosing(null);
    callButton.current?.focus();
  }

  async function call(chosen: Way, confirmed = false) {
    if (busy) return;
    setBusy(true);
    setStatus("");
    setProblem("");
    setAsking(false);
    setFallback(false);
    setChoosing(null);
    setWay(chosen);
    try {
      if (chosen === "browser") {
        const mic = await micProblem();
        if (mic) {
          setProblem(mic);
          setFallback(ways.includes("phone"));
          return;
        }
      }
      const result = await startCall({ clientId, contactId, anyway: confirmed, way: chosen, ...(purpose && { purpose }) });
      if (!result.ok) setProblem(result.error);
      else if ("ask" in result.data) {
        setStatus(result.data.ask);
        setAsking(true);
      } else if (result.data.demo) setStatus(MY_CALLS_WORDS.demo);
      else if (chosen === "browser") {
        const line = `Calling ${phone} in this browser.`;
        // the line goes when the call ends (fix round 1, M-4)
        const failed = await browser.connect({ callId: result.data.callId, key: result.data.key!, label: phone, onEnd: () => setStatus((s) => (s === line ? "" : s)) });
        if (failed) {
          setProblem(failed);
          setFallback(ways.includes("phone"));
        } else setStatus(line);
      } else setStatus(`Calling your phone ending ${result.data.cellEnding}. Answer it and press 1, and we connect you.`);
    } catch {
      setProblem(OFFLINE);
    } finally {
      setBusy(false);
    }
  }

  // the dialer's Call: pressed once as it appears
  const started = useRef(false);
  useEffect(() => {
    if (!start || started.current) return;
    started.current = true;
    press();
  });

  return (
    <span className="inline-flex max-w-full flex-col items-start gap-1">
      <Button ref={callButton} type="button" variant="outline" size="sm" onClick={press} aria-disabled={busy} aria-label={`${label} ${phone}`}>
        <Phone aria-hidden="true" />
        <span className={compact ? "max-md:sr-only" : undefined}>{label}</span>
      </Button>
      {purpose === "test" && script && (
        <span className="max-w-prose text-xs">
          <span className="font-medium">What to say: </span>
          {script} <span className="text-muted-foreground">Test calls are not recorded and leave no voicemail.</span>
        </span>
      )}

      {choosing && (
        <span role="group" aria-label={MY_CALLS_WORDS.howAsk} className="flex flex-wrap gap-1.5" onKeyDown={(event) => event.key === "Escape" && notNow()}>
          {choosing.map((w, i) => (
            <Button
              key={w}
              ref={i === 0 ? firstChoice : undefined}
              type="button"
              size="xs"
              variant={i === 0 ? "default" : "outline"}
              onClick={() => {
                rememberWay(w);
                void call(w);
              }}
            >
              {WAY_WORDS[w]}
            </Button>
          ))}
          <Button type="button" size="xs" variant="ghost" onClick={notNow}>
            Cancel
          </Button>
        </span>
      )}
      {/* always in the page, so the first words are announced (review N-5) */}
      <span role="status" className="text-xs text-muted-foreground">
        {shown && missing ? (
          <>
            {missing.words} {missing.link && <AppLink href={`/clients/${clientId}/settings/${missing.link.slug}`}>{missing.link.text}</AppLink>}
          </>
        ) : (
          status
        )}
      </span>
      {asking && (
        <span className="flex flex-wrap gap-1.5">
          <Button ref={anyway} type="button" size="xs" onClick={() => call(way, true)} aria-disabled={busy}>
            Call anyway
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => {
              setAsking(false);
              setStatus("Not called.");
            }}
          >
            Cancel
          </Button>
        </span>
      )}
      {problem && (
        <span role="alert" className="text-xs text-destructive">
          {problem}
        </span>
      )}
      {fallback && (
        <Button type="button" size="xs" variant="outline" onClick={() => call("phone")}>
          Call from my phone
        </Button>
      )}
    </span>
  );
}

const NO_PHONE = "No phone number on this contact";

/** The thread header's Call for a contact with no phone (Task R4b-4, EN344): shown but disabled, the reason as its tooltip and its
 *  description; the words are for screen readers below 768 px, as the Call beside it. */
export function NoPhoneCall({ label }: { label: string }) {
  const id = useId();
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button type="button" variant="outline" size="sm" aria-disabled="true" aria-describedby={id}>
              <Phone aria-hidden="true" />
              <span className="max-md:sr-only">{label}</span>
            </Button>
          }
        />
        <TooltipContent>{NO_PHONE}</TooltipContent>
      </Tooltip>
      <span id={id} hidden>
        {NO_PHONE}
      </span>
    </>
  );
}

type Way = "browser" | "phone";
const WAY_WORDS: Record<Way, string> = { browser: "This browser", phone: "My phone" };
const WAY_KEY = "calls.way"; // the last choice on this device (Both); per-device convenience only
function lastWay(): Way | null {
  try {
    const saved = window.localStorage.getItem(WAY_KEY);
    return saved === "browser" || saved === "phone" ? saved : null;
  } catch {
    return null; // storage blocked: no remembered choice
  }
}
function rememberWay(w: Way) {
  try {
    window.localStorage.setItem(WAY_KEY, w);
  } catch {
    // storage blocked: nothing remembered
  }
}

/** A call's outcome (a group, the chosen one pressed). It can change for 15 minutes after the first choice; after that it is a line. */
export function CallOutcome({ callId, outcome, locked }: { callId: number; outcome: string | null; locked: boolean }) {
  const [chosen, setChosen] = useState(outcome);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [problem, setProblem] = useState("");
  const [asking, setAsking] = useState(false); // Task R6a-6: Do not call blocks the number for good, so it asks first
  const yes = useRef<HTMLButtonElement>(null);
  const doNotCall = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking) yes.current?.focus();
  }, [asking]);
  const words = (key: string | null) => OUTCOMES.find((o) => o.key === key)?.words ?? null;
  if (locked) return words(chosen) ? <p className="text-xs text-muted-foreground">Outcome: {words(chosen)}</p> : null;

  async function choose(next: Outcome, sure = false) {
    if (busy || next === chosen) return;
    if (next === "do_not_call" && !sure) {
      setStatus("");
      setProblem("");
      return setAsking(true);
    }
    setAsking(false);
    setBusy(true);
    setStatus("");
    setProblem("");
    try {
      const result = await setCallOutcome({ callId, outcome: next });
      if (!result.ok) setProblem(result.error);
      else {
        setChosen(result.data.outcome);
        setStatus(`Outcome saved: ${words(result.data.outcome)}.`);
      }
    } catch {
      setProblem(OFFLINE);
    }
    setBusy(false);
  }

  return (
    <div className="flex max-w-full flex-col items-center gap-1">
      <div role="group" aria-label="Outcome of this call" className="flex flex-wrap justify-center gap-1">
        {OUTCOMES.map((o) => (
          <Button
            key={o.key}
            ref={o.key === "do_not_call" ? doNotCall : undefined}
            type="button"
            size="xs"
            variant={chosen === o.key ? "default" : "outline"}
            aria-pressed={chosen === o.key}
            aria-disabled={busy}
            onClick={() => choose(o.key)}
          >
            {o.words}
          </Button>
        ))}
      </div>
      {asking && (
        <div role="group" aria-label={DO_NOT_CALL_WORDS.ask} className="flex flex-wrap items-center justify-center gap-1.5 text-xs">
          <span>{DO_NOT_CALL_WORDS.ask}</span>
          <Button ref={yes} type="button" size="xs" variant="destructive" onClick={() => choose("do_not_call", true)} aria-disabled={busy}>
            {DO_NOT_CALL_WORDS.yes}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => {
              setAsking(false);
              doNotCall.current?.focus();
            }}
          >
            Cancel
          </Button>
        </div>
      )}
      <p role="status" className="text-xs text-muted-foreground">
        {status}
      </p>
      {problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}

/** Settings > My calls: how they take calls (Browser, My phone or Both; R4b-2) and the cell rung first. Choosing Browser or Both asks for the
 *  microphone once and says whether it works. */
export function MyCallsForm({ cell, mode }: { cell: string; mode: CallMode }) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const [chosen, setChosen] = useState<CallMode>(mode);
  const [mic, setMic] = useState("");
  const headingId = useId();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const form = new FormData(event.currentTarget);
    const saved = await submit(() => saveMyCalls({ cell: String(form.get("cell") ?? ""), mode: chosen }));
    if (saved) setStatus(chosen === "browser" || (chosen === "both" && !saved.cell) ? MY_CALLS_WORDS.savedBrowser : saved.cell ? MY_CALLS_WORDS.saved : MY_CALLS_WORDS.cleared);
  }

  async function choose(next: CallMode) {
    setChosen(next);
    setMic("");
    if (next !== "phone") setMic((await micProblem()) ?? MY_CALLS_WORDS.micReady);
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex max-w-xl flex-col gap-4">
      <fieldset className="flex flex-col gap-2">
        <legend id={headingId} className="text-sm font-semibold">
          How I take calls
        </legend>
        {CALL_MODES.map((m) => (
          <label key={m.key} className="flex items-start gap-2">
            <input type="radio" name="mode" value={m.key} checked={chosen === m.key} onChange={() => void choose(m.key)} className="mt-1 size-4" />
            <span className="flex flex-col">
              <span className="text-sm font-medium">{m.label}</span>
              <span className="meta">{m.how}</span>
            </span>
          </label>
        ))}
        <p id={`${headingId}-mic`} role="status" className="min-h-5 text-sm">
          {mic}
        </p>
      </fieldset>
      <TextField id="cell" name="cell" label="My cell number" type="tel" autoComplete="tel" inputMode="tel" defaultValue={cell} hint={MY_CALLS_WORDS.cellHint} error={fieldErrors.cell} />
      <FormError id="my-calls-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
      <div>
        <Button type="submit" disabled={busy}>
          Save
        </Button>
      </div>
    </form>
  );
}
