"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { Collapsible } from "@/components/collapsible";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { markFunded } from "@/lib/actions/money";
import { markFundedWords, MONEY_WORDS } from "@/lib/funding/money";

// A form-level error that takes focus once React has put it on the page (useEffect, never requestAnimationFrame: the Task 24 race), so
// focus stays in the form after a refusal. Field errors are focused by useSubmit itself.
export function FocusedError({ id, message }: { id: string; message: string | null }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (message) ref.current?.focus();
  }, [message]);
  return (
    <div ref={ref} tabIndex={-1}>
      <FormError id={id} message={message} />
    </div>
  );
}

// Mark funded (Funding Task 27, spec §9): at the marking stage (Closing), the lender and the funding figures from the lender's
// confirmation. The lender of the accepted submission is preselected; a deal never submitted (a direct deal) picks its lender. A deal whose
// submissions have none accepted gets the sentence instead of the form (FR46b, FR47). The result line stays on the page after the deal
// moves to Funded and the form goes.
export function MarkFundedForm({ opportunityId, state, lenders, preselected, today }: {
  opportunityId: number;
  state: "form" | "waiting" | "hidden";
  lenders: { id: number; name: string }[];
  preselected: number | null;
  today: string; // the client's local date
}) {
  const router = useRouter();
  const p = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [done, setDone] = useState("");
  const doneRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (done) doneRef.current?.focus();
  }, [done]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const field = (name: string) => String(data.get(`${p}${name}`) ?? "");
    setDone("");
    const summary = await submit(() =>
      markFunded({ opportunity_id: opportunityId, lender_id: Number(field("lender")), funded_on: field("funded_on"), funded: field("funded"), net_disbursed: field("net") }),
    );
    if (!summary) return;
    setDone(markFundedWords(summary));
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      {state === "waiting" && <p className="text-sm">{MONEY_WORDS.waitAccepted}</p>}
      {state === "form" && (
        <Collapsible flat title={MONEY_WORDS.markFunded}>
          <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
            <p className="text-sm">{MONEY_WORDS.markHint}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <SelectField label={MONEY_WORDS.lender} id={`${p}lender`} defaultValue={preselected === null ? "" : String(preselected)} error={fieldErrors.lender_id ?? null}>
                {preselected === null && <option value="">{MONEY_WORDS.chooseLender}</option>}
                {lenders.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </SelectField>
              <TextField label={MONEY_WORDS.fundedOn} id={`${p}funded_on`} type="date" defaultValue={today} error={fieldErrors.funded_on ?? null} />
              <TextField label={MONEY_WORDS.funded} id={`${p}funded`} inputMode="decimal" autoComplete="off" error={fieldErrors.funded ?? null} />
              <TextField label={MONEY_WORDS.net} id={`${p}net`} inputMode="decimal" autoComplete="off" hint={MONEY_WORDS.netHint} error={fieldErrors.net_disbursed ?? null} />
            </div>
            <FocusedError id={`${p}error`} message={Object.keys(fieldErrors).length > 0 ? null : error} />
            <div>
              <Button type="submit" disabled={busy}>
                {MONEY_WORDS.mark}
              </Button>
            </div>
          </form>
        </Collapsible>
      )}
      <p ref={doneRef} role="status" tabIndex={-1} className="min-h-5 text-sm">
        {done}
      </p>
    </div>
  );
}
