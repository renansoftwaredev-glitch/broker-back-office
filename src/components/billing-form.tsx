"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { statusWord } from "@/components/status-badge";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { type BillingInput, saveClientBilling } from "@/lib/actions/billing";
import { type AiAddon, addonWords, PROVIDERS_LINE } from "@/lib/connectors/stripe/spec";
import { BILLING_STATUSES } from "@/lib/hq/flags";

const MONEY_HINT = "Dollars, for example 497 or 497.50";

// The client's billing record. Each input's id is its name in the action's input, so a field error lands under the right input.
// `deals`: the open deals of the agency's own client for alerts, one of which is this client's onboarding deal (Task 29: it hears of the
// client's A2P status); null when the agency has not chosen that client. `contacts`: that client's contacts, one of which is the person who
// pays (Task 25: the failed-payment email goes to them); `aiAddon`: the AI add-on on the client's Stripe subscription, shown, never edited.
// `stripeLinked`: the stored row has a Stripe customer, so the billing status is Stripe's: shown as text and never sent (review I1).
export function BillingForm({
  clientId,
  values,
  deals,
  contacts,
  aiAddon = null,
  stripeLinked = false,
}: {
  clientId: number;
  values: Omit<BillingInput, "client_id">;
  deals?: { id: number; name: string }[] | null;
  contacts?: { id: number; name: string }[] | null;
  aiAddon?: AiAddon | null;
  stripeLinked?: boolean;
}) {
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
        ...(!stripeLinked && { billing_status: text("billing_status") }),
        notes: text("notes"),
        ...(deals && { onboarding_opportunity_id: text("onboarding_opportunity_id") }),
        stripe_customer_id: text("stripe_customer_id"),
        ...(contacts && { billing_contact_id: text("billing_contact_id") }),
      }),
    );
    if (!result) return;
    setSaved(true);
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} onChange={() => setSaved(false)} noValidate className="card flex max-w-xl flex-col gap-4 p-5">
      {stripeLinked ? (
        <p>
          Billing status: {statusWord(values.billing_status ?? "active")} <span className="meta">(from the client&apos;s Stripe subscription)</span>
        </p>
      ) : (
        <SelectField label="Billing status" id="billing_status" defaultValue={values.billing_status} error={fieldErrors.billing_status}>
          {BILLING_STATUSES.map((value) => (
            <option key={value} value={value}>{statusWord(value)}</option>
          ))}
        </SelectField>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Monthly fee ($)" id="monthly_fee" inputMode="decimal" autoComplete="off" hint={MONEY_HINT} defaultValue={values.monthly_fee} error={fieldErrors.monthly_fee} />
        <TextField label="Setup fee ($)" id="setup_fee" inputMode="decimal" autoComplete="off" hint={MONEY_HINT} defaultValue={values.setup_fee} error={fieldErrors.setup_fee} />
      </div>
      <TextField label="Term (months)" id="term_months" inputMode="numeric" autoComplete="off" defaultValue={values.term_months} error={fieldErrors.term_months} />
      <TextField label="Started on" id="started_on" type="date" defaultValue={values.started_on} error={fieldErrors.started_on} />
      <TextField label="Went live on" id="went_live_on" type="date" defaultValue={values.went_live_on} error={fieldErrors.went_live_on} />
      <TextField label="Term ends on" id="term_ends_on" type="date" defaultValue={values.term_ends_on} error={fieldErrors.term_ends_on} />
      <TextAreaField label="Notes" id="notes" defaultValue={values.notes} error={fieldErrors.notes} />
      <TextField
        label="Stripe customer ID"
        id="stripe_customer_id"
        autoComplete="off"
        spellCheck={false}
        hint="From the client's customer page in Stripe, starting cus_. Its subscription then sets the billing status and the AI add-on."
        defaultValue={values.stripe_customer_id ?? ""}
        error={fieldErrors.stripe_customer_id}
      />
      <p>
        {addonWords(aiAddon)} <span className="meta">(from the client&apos;s Stripe subscription)</span>
      </p>
      {contacts ? (
        <SelectField
          label="Billing contact"
          id="billing_contact_id"
          defaultValue={values.billing_contact_id ?? ""}
          hint="The person at the client who pays, as a contact of the agency's own client. A failed payment emails them the invoice's pay link."
          error={fieldErrors.billing_contact_id}
        >
          <option value="">None</option>
          {contacts.map((contact) => (
            <option key={contact.id} value={String(contact.id)}>{contact.name}</option>
          ))}
        </SelectField>
      ) : (
        contacts === null && <p className="meta">Billing contact: choose the agency&apos;s own client for alerts on its Connections page first.</p>
      )}
      <p className="meta">{PROVIDERS_LINE}</p>
      {deals ? (
        <SelectField
          label="Onboarding deal"
          id="onboarding_opportunity_id"
          defaultValue={values.onboarding_opportunity_id ?? ""}
          hint="The client's deal in the agency's own client: its A2P status field and a task follow the client's texting registration."
          error={fieldErrors.onboarding_opportunity_id}
        >
          <option value="">None</option>
          {deals.map((deal) => (
            <option key={deal.id} value={String(deal.id)}>{deal.name}</option>
          ))}
        </SelectField>
      ) : (
        deals === null && <p className="meta">Onboarding deal: choose the agency&apos;s own client for alerts on its Connections page first.</p>
      )}
      <FormError id="billing-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={busy}>Save billing</Button>
        <p role="status" className="text-sm">{saved ? "Saved." : ""}</p>
      </div>
    </form>
  );
}
