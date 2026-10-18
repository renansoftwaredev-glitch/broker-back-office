"use client";

import { Phone } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { saveMyCalls, setCallOutcome, startCall } from "@/lib/actions/calls";
import type { CallReady } from "@/lib/calls/ready";
import { MY_CALLS_WORDS, type Outcome, OUTCOMES } from "@/lib/calls/words";

// Calls out by ring-my-phone (Task R4b-1): the Call button on a phone number (the thread's header, a call's Call back, the contact page,
// the deal page), a call's outcome buttons in the thread, and Settings > My calls. Each press is one action; what happened is said in a
// polite status line, a refusal in an alert; the actions refresh the page so the thread shows the call.
const OFFLINE = "Could not reach the server. Check your connection and try again.";

/** Call (or Call back): names the number it calls. When the person cannot call yet, a plain line says what is missing and where to add it. */
export function CallButton({ clientId, contactId, phone, ready, admin, label = "Call" }: {
  clientId: number;
  contactId: number;
  phone: string; // as people write it: (312) 555-0111
  ready: CallReady;
  admin: boolean;
  label?: "Call" | "Call back";
}) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [problem, setProblem] = useState("");
  const [asking, setAsking] = useState(false); // a closed day or their quiet hours: the question is in the status line (EN312, EN313)
  const anyway = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking) anyway.current?.focus();
  }, [asking]);
  if (ready.missing === "cell") {
    return (
      <span className="text-xs text-muted-foreground">
        {MY_CALLS_WORDS.needCell} <AppLink href={`/clients/${clientId}/settings/my-calls`}>Open My calls</AppLink>
      </span>
    );
  }
  if (ready.missing === "number") {
    return (
      <span className="text-xs text-muted-foreground">
        {admin ? MY_CALLS_WORDS.needNumber : MY_CALLS_WORDS.needNumberStaff} <AppLink href={`/clients/${clientId}/settings/connections`}>Open Connections</AppLink>
      </span>
    );
  }

  async function call(confirmed = false) {
    if (busy) return;
    setBusy(true);
    setStatus("");
    setProblem("");
    setAsking(false);
    try {
      const result = await startCall({ clientId, contactId, anyway: confirmed });
      if (!result.ok) setProblem(result.error);
      else if ("ask" in result.data) {
        setStatus(result.data.ask);
        setAsking(true);
      } else setStatus(result.data.demo ? MY_CALLS_WORDS.demo : `Calling your phone ending ${result.data.cellEnding}. Answer it and press 1, and we connect you.`);
    } catch {
      setProblem(OFFLINE);
    }
    setBusy(false);
  }

  return (
    <span className="inline-flex max-w-full flex-col items-start gap-1">
      <Button type="button" variant="outline" size="sm" onClick={() => call()} aria-disabled={busy} aria-label={`${label} ${phone}`}>
        <Phone aria-hidden="true" />
        {label}
      </Button>
      {/* always in the page, so the first words are announced (review N-5) */}
      <span role="status" className="text-xs text-muted-foreground">
        {status}
      </span>
      {asking && (
        <span className="flex flex-wrap gap-1.5">
          <Button ref={anyway} type="button" size="xs" onClick={() => call(true)} aria-disabled={busy}>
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
    </span>
  );
}

/** A call's outcome (a group, the chosen one pressed). It can change for 15 minutes after the first choice; after that it is a line. */
export function CallOutcome({ callId, outcome, locked }: { callId: number; outcome: string | null; locked: boolean }) {
  const [chosen, setChosen] = useState(outcome);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [problem, setProblem] = useState("");
  const words = (key: string | null) => OUTCOMES.find((o) => o.key === key)?.words ?? null;
  if (locked) return words(chosen) ? <p className="text-xs text-muted-foreground">Outcome: {words(chosen)}</p> : null;

  async function choose(next: Outcome) {
    if (busy || next === chosen) return;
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
          <Button key={o.key} type="button" size="xs" variant={chosen === o.key ? "default" : "outline"} aria-pressed={chosen === o.key} aria-disabled={busy} onClick={() => choose(o.key)}>
            {o.words}
          </Button>
        ))}
      </div>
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

/** Settings > My calls: how they take calls (My phone only, EN309) and the cell rung first. */
export function MyCallsForm({ cell }: { cell: string }) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const saved = await submit(() => saveMyCalls({ cell: String(new FormData(event.currentTarget).get("cell") ?? "") }));
    if (saved) setStatus(saved.cell ? MY_CALLS_WORDS.saved : MY_CALLS_WORDS.cleared);
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex max-w-xl flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-sm font-semibold">How I take calls</h2>
        <p className="text-sm">{MY_CALLS_WORDS.phoneMode}</p>
        <p className="meta">{MY_CALLS_WORDS.how}</p>
      </div>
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
