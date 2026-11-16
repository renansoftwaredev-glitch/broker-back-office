"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { FocusedError } from "@/components/focused-error";
import { VaultUpload } from "@/components/funding/vault-upload";
import { SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { markFunded } from "@/lib/actions/money";
import { markFundedWords, MONEY_WORDS } from "@/lib/funding/money";

// Mark funded (Funding Task 27, spec §9): at the marking stage (Closing), the lender and the funding figures from the lender's
// confirmation. The lender of the accepted submission is preselected; a deal never submitted (a direct deal) picks its lender. A deal whose
// submissions have none accepted gets the sentence instead of the form (FR46b, FR47). The result line stays on the page after the deal
// moves to Funded and the form goes. Nobody types a fee: the fee line is the fee the client's consent names (FX-0). Without the lender hub
// (`lenders` null, ruling
// PL16) there is no lender field: the deal is marked funded with its figures and fee line, and no commission is kept. Task 98-3e: it is the
// deal page header's "Mark funded" panel (the deal's primary action), so the form is shown as it is; the waiting sentence is the page's.
// Task QF-2 (QA-1 F5, spec §17.1 item 6): the panel first says the lender's funding confirmation is needed and holds its upload (the deal's
// vault, class Funding confirmation, as Documents would store it), or names the one on file; the amounts start at the chosen offer's.
export function MarkFundedForm({ clientId, contactId, opportunityId, state, lenders, preselected, today, confirmation, prefill, noFee = null }: {
  clientId: number;
  contactId: number | null; // the deal's contact, as the deal's vault uploads carry it
  opportunityId: number;
  state: "form" | "waiting" | "hidden";
  lenders: { id: number; name: string }[] | null; // null: the client's plan has no lender hub
  preselected: number | null;
  today: string; // the client's local date
  confirmation: string | null; // the stored funding confirmation's file name on this deal; null: none yet
  prefill: { funded: string; net: string } | null; // the chosen offer's amounts (markFundedState)
  noFee?: string | null; // F2-B: no fee consent is in force, so no fee line will be made; the words say who to ask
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
      markFunded({
        opportunity_id: opportunityId,
        lender_id: lenders === null ? null : Number(field("lender")),
        funded_on: field("funded_on"),
        funded: field("funded"),
        net_disbursed: field("net"),
      }),
    );
    if (!summary) return;
    setDone(markFundedWords(summary));
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      {state === "form" && (
        <section aria-labelledby={`${p}confirmation`} className="flex flex-col gap-2 rounded-md border p-3">
          <h3 id={`${p}confirmation`} className="text-sm font-medium">
            {MONEY_WORDS.confirmation}
          </h3>
          {confirmation ? (
            <p className="text-sm [overflow-wrap:anywhere]">{`${MONEY_WORDS.confirmOnFile} ${confirmation}.`}</p>
          ) : (
            <>
              <p className="text-sm">{MONEY_WORDS.confirmNeeded}</p>
              <VaultUpload clientId={clientId} contactId={contactId} opportunityId={opportunityId} classes={["funding_confirmation"]} />
            </>
          )}
        </section>
      )}
      {state === "form" && (
          <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
            <p className="text-sm">{MONEY_WORDS.markHint}</p>
            {noFee && <p className="rounded-md border border-warning/50 bg-warning-soft/40 px-3 py-2.5 text-sm">{noFee}</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              {lenders !== null && (
                <SelectField label={MONEY_WORDS.lender} id={`${p}lender`} defaultValue={preselected === null ? "" : String(preselected)} error={fieldErrors.lender_id ?? null}>
                  {preselected === null && <option value="">{MONEY_WORDS.chooseLender}</option>}
                  {lenders.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </SelectField>
              )}
              <TextField label={MONEY_WORDS.fundedOn} id={`${p}funded_on`} type="date" defaultValue={today} error={fieldErrors.funded_on ?? null} />
              <TextField label={MONEY_WORDS.funded} id={`${p}funded`} inputMode="decimal" autoComplete="off" defaultValue={prefill?.funded} error={fieldErrors.funded ?? null} />
              <TextField
                label={MONEY_WORDS.net}
                id={`${p}net`}
                inputMode="decimal"
                autoComplete="off"
                defaultValue={prefill?.net}
                hint={MONEY_WORDS.netHint}
                error={fieldErrors.net_disbursed ?? null}
              />
            </div>
            <FocusedError id={`${p}error`} message={Object.keys(fieldErrors).length > 0 ? null : error} />
            <div>
              <Button type="submit" disabled={busy}>
                {MONEY_WORDS.mark}
              </Button>
            </div>
          </form>
      )}
      <p ref={doneRef} role="status" tabIndex={-1} className="min-h-5 text-sm">
        {done}
      </p>
    </div>
  );
}
