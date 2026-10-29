"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { checkCellCode, saveMyAlerts, sendCellCode } from "@/lib/actions/my-alerts";
import { ALERT_KINDS, type AlertKind, MY_ALERTS_WORDS as W, textsOffWords } from "@/lib/calendars/alerts";

type Props = {
  clientId: number;
  email: AlertKind[];
  sms: AlertKind[];
  others: boolean;
  cell: string | null;
  verified: boolean;
  opted_out: boolean; // the cell texted STOP to this business (fix round EN494 M3)
  texts_off: string | null;
};

/** Settings > My appointment alerts (Task R5c-4): the kinds by email and by text, the opt-in, then the cell texts go to and its code. */
export function MyAlertsForm(props: Props) {
  return (
    <div className="flex max-w-xl min-w-0 flex-col gap-6">
      <AlertsForm {...props} />
      <CellCheck {...props} />
    </div>
  );
}

function AlertsForm({ email, sms, others }: Props) {
  const { formRef, busy, error, submit } = useSubmit();
  const [status, setStatus] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const form = new FormData(event.currentTarget);
    const picked = (name: string) => form.getAll(name).map(String) as AlertKind[];
    const saved = await submit(() => saveMyAlerts({ email: picked("email"), sms: picked("sms"), others: form.get("others") === "on" }));
    if (saved) setStatus(W.saved);
  }

  const ways = [
    { name: "email", legend: W.email, hint: W.emailHint, ticked: email },
    { name: "sms", legend: W.sms, hint: W.smsHint, ticked: sms },
  ];
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <p className="text-sm">{W.who}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {ways.map((way) => (
          <fieldset key={way.name} className="flex flex-col gap-1" aria-describedby={`${way.name}-hint`}>
            <legend className="text-sm font-semibold">{way.legend}</legend>
            <p id={`${way.name}-hint`} className="meta mb-1">
              {way.hint}
            </p>
            {ALERT_KINDS.map((kind) => (
              <label key={kind.key} className="flex min-h-7 items-center gap-2 text-sm">
                <input type="checkbox" name={way.name} value={kind.key} defaultChecked={way.ticked.includes(kind.key)} className="size-4" />
                {kind.label}
              </label>
            ))}
          </fieldset>
        ))}
      </div>
      <label className="flex items-start gap-2">
        <input type="checkbox" name="others" defaultChecked={others} aria-describedby="others-hint" className="mt-1 size-4" />
        <span className="flex flex-col">
          <span className="text-sm font-medium">{W.others}</span>
          <span id="others-hint" className="meta">
            {W.othersHint}
          </span>
        </span>
      </label>
      <FormError id="my-alerts-error" message={error} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
      <div>
        <Button type="submit" disabled={busy}>
          {W.save}
        </Button>
      </div>
    </form>
  );
}

// The cell texts go to: My calls' cell, checked by a code texted from this business's own number. With no cell, the way to My calls; when
// this business cannot text the team, why; when the cell texted STOP to it, that (EN494 M3). Once a code checks the cell, focus moves to the
// line that says so (EN494 M4: the form that held it is gone).
function CellCheck({ clientId, cell, verified, opted_out, texts_off }: Props) {
  const { busy: sending, error: sendError, submit: sendSubmit } = useSubmit();
  const { formRef: checkRef, busy: checking, error: checkError, fieldErrors: checkFields, submit: checkSubmit } = useSubmit();
  const [sent, setSent] = useState(false);
  const [checked, setChecked] = useState(verified);
  const [status, setStatus] = useState("");
  const [justChecked, setJustChecked] = useState(false);
  const checkedLine = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (justChecked) checkedLine.current?.focus();
  }, [justChecked]);
  const off = textsOffWords(texts_off);
  const ending = cell?.slice(-4) ?? "";

  async function onSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const done = await sendSubmit(() => sendCellCode({ clientId }));
    if (!done) return;
    setSent(true);
    setStatus(W.codeSent(done.ending));
  }

  async function onCheck(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const done = await checkSubmit(() => checkCellCode({ code: String(form.get("code") ?? "") }));
    if (!done) return;
    setChecked(true);
    setSent(false);
    setJustChecked(true);
    setStatus(W.cellChecked);
  }

  return (
    <section aria-labelledby="cell-for-texts" className="flex flex-col gap-3 border-t border-border pt-4">
      <h3 id="cell-for-texts" className="text-sm font-semibold">
        Your cell for texts
      </h3>
      {off && <p className="text-sm">{off}</p>}
      {!cell ? (
        <p className="text-sm">
          {W.noCell} <AppLink href={`/clients/${clientId}/settings/my-calls`}>{W.myCalls}</AppLink>
        </p>
      ) : opted_out ? (
        <p className="text-sm">{W.optedOut}</p>
      ) : checked ? (
        <p ref={checkedLine} tabIndex={-1} className="text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {W.checked(ending)}
        </p>
      ) : (
        <>
          <p className="text-sm">{W.unchecked(ending)}</p>
          {!off && (
            <form method="post" onSubmit={onSend} noValidate>
              <Button type="submit" variant="outline" disabled={sending}>
                {sent ? W.sendAgain : W.sendCode}
              </Button>
            </form>
          )}
          <FormError id="cell-send-error" message={sendError} />
          {sent && (
            <form ref={checkRef} method="post" onSubmit={onCheck} noValidate className="flex flex-col gap-3">
              <TextField id="code" name="code" label={W.code} inputMode="numeric" autoComplete="one-time-code" maxLength={6} hint={W.codeHint} error={checkFields.code} />
              <FormError id="cell-check-error" message={checkError && !checkFields.code ? checkError : null} />
              <div>
                <Button type="submit" disabled={checking}>
                  {W.check}
                </Button>
              </div>
            </form>
          )}
        </>
      )}
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
    </section>
  );
}
