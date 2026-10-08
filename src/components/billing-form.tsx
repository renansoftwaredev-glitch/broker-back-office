"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { type BillingInput, saveClientBilling } from "@/lib/actions/billing";
import type { BillingStatus } from "@/lib/hq/flags";

const STATUS_LABELS: Record<BillingStatus, string> = { active: "Active", past_due: "Past due", paused: "Paused", canceled: "Canceled" };

const MONEY_HINT = "Dollars, for example 497 or 497.50";

// The client's billing record. Each input's id is its name in the action's input, so a field error lands under the right input.
export function BillingForm({ clientId, values }: { clientId: number; values: Omit<BillingInput, "client_id"> }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [saved, setSaved] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "");
    setSaved(false);
    const result = await submit(() =>
      saveClientBilling({
        client_id: clientId,
        monthly_fee: text("monthly_fee"),
        setup_fee: text("setup_fee"),
        term_months: text("term_months"),
        started_on: text("started_on"),
        went_live_on: text("went_live_on"),
        term_ends_on: text("term_ends_on"),
        billing_status: text("billing_status"),
        notes: text("notes"),
      }),
    );
    if (!result) return;
    setSaved(true);
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} onChange={() => setSaved(false)} noValidate className="card flex max-w-xl flex-col gap-4 p-5">
      <SelectField label="Billing status" id="billing_status" defaultValue={values.billing_status} error={fieldErrors.billing_status}>
        {Object.entries(STATUS_LABELS).map(([value, label]) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </SelectField>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Monthly fee ($)" id="monthly_fee" inputMode="decimal" autoComplete="off" hint={MONEY_HINT} defaultValue={values.monthly_fee} error={fieldErrors.monthly_fee} />
        <TextField label="Setup fee ($)" id="setup_fee" inputMode="decimal" autoComplete="off" hint={MONEY_HINT} defaultValue={values.setup_fee} error={fieldErrors.setup_fee} />
      </div>
      <TextField label="Term (months)" id="term_months" inputMode="numeric" autoComplete="off" defaultValue={values.term_months} error={fieldErrors.term_months} />
      <TextField label="Started on" id="started_on" type="date" defaultValue={values.started_on} error={fieldErrors.started_on} />
      <TextField label="Went live on" id="went_live_on" type="date" defaultValue={values.went_live_on} error={fieldErrors.went_live_on} />
      <TextField label="Term ends on" id="term_ends_on" type="date" defaultValue={values.term_ends_on} error={fieldErrors.term_ends_on} />
      <TextAreaField label="Notes" id="notes" defaultValue={values.notes} error={fieldErrors.notes} />
      <FormError id="billing-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={busy}>Save billing</Button>
        <p role="status" className="text-sm">{saved ? "Saved." : ""}</p>
      </div>
    </form>
  );
}
