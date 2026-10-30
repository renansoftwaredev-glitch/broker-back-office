"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FormError, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { saveInvoiceSettings } from "@/lib/actions/payments";

// The client's invoice defaults (engine Task 34a, ghl-gaps #6, #7), owners and admins: the number prefix (future invoices only; the
// sequence goes on), the days until an invoice is due, its title and terms, and the business details every invoice and its page show.
// A blank business detail uses the client's name and its first location's address and phone (`fallback`, shown as the hint). Task 36: the
// estimates' own number prefix and how many days a new estimate is valid.

export type InvoiceSettings = {
  invoice_prefix: string;
  invoice_due_days: number;
  invoice_title: string;
  invoice_terms: string | null;
  business_name: string | null;
  business_address: string | null;
  business_phone: string | null;
  logo_url: string | null;
  estimate_prefix: string; // Task 36
  estimate_expiry_days: number;
  deposit_percent: number; // Task 100b: a whole percent
  deposit_state: string | null;
};

const FIELDS = ["invoice_prefix", "invoice_due_days", "invoice_title", "invoice_terms", "business_name", "business_address", "business_phone", "logo_url", "estimate_prefix", "estimate_expiry_days", "deposit_percent_bp", "deposit_state"] as const;

export function InvoiceSettingsForm({ clientId, settings, fallback }: { clientId: number; settings: InvoiceSettings; fallback: { name: string; address: string | null; phone: string | null } }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [saved, setSaved] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    const data = new FormData(event.currentTarget);
    const values = Object.fromEntries(FIELDS.map((field) => [field, String(data.get(field) ?? "")])) as Record<(typeof FIELDS)[number], string>;
    if (!(await submit(() => saveInvoiceSettings({ client_id: clientId, ...values })))) return;
    setSaved(true);
    router.refresh();
  }
  const uses = (what: string | null) => (what ? `Left blank, invoices show ${what}.` : "Left blank, invoices show none.");

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} onChange={() => setSaved(false)} noValidate className="card flex max-w-xl flex-col gap-4 p-5">
      <h2 className="section-title">Invoices</h2>
      <TextField label="Number prefix" id="invoice_prefix" autoComplete="off" maxLength={12} defaultValue={settings.invoice_prefix}
        hint="Letters, digits and dashes, like INV-. Only new invoices get a new prefix; the numbers go on from the last one." error={fieldErrors.invoice_prefix}
      />
      <TextField label="Days until due" id="invoice_due_days" type="number" inputMode="numeric" min={0} max={365} defaultValue={settings.invoice_due_days}
        hint="A new invoice is due this many days after it is made, unless you choose a date." error={fieldErrors.invoice_due_days}
      />
      <TextField label="Title" id="invoice_title" autoComplete="off" maxLength={60} defaultValue={settings.invoice_title} error={fieldErrors.invoice_title} />
      <TextAreaField label="Terms and notes (optional)" id="invoice_terms" maxLength={2000} defaultValue={settings.invoice_terms ?? ""}
        hint="Copied onto each new invoice, for example how to pay by check." error={fieldErrors.invoice_terms}
      />
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 font-medium">Estimates</legend>
        <TextField label="Estimate number prefix" id="estimate_prefix" autoComplete="off" maxLength={12} defaultValue={settings.estimate_prefix}
          hint="Letters, digits and dashes, like EST- or Q-, different from the invoice prefix. Only new estimates get a new prefix." error={fieldErrors.estimate_prefix}
        />
        <TextField label="Days an estimate is valid" id="estimate_expiry_days" type="number" inputMode="numeric" min={1} max={365} defaultValue={settings.estimate_expiry_days}
          hint="A new estimate is valid this many days from when it is saved, unless you choose a date. After that its link says it expired." error={fieldErrors.estimate_expiry_days}
        />
      </fieldset>
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 font-medium">Deposits</legend>
        <TextField label="Deposit when a job is won (percent of its value)" id="deposit_percent_bp" type="number" inputMode="numeric" min={1} max={100} defaultValue={settings.deposit_percent}
          hint="Used by the deposit workflow. It is held under the state limits we know: California, Maryland and Pennsylvania. Check your own state's rules." error={fieldErrors.deposit_percent_bp}
        />
        <TextField label="State your jobs are in (optional)" id="deposit_state" autoComplete="off" maxLength={2} defaultValue={settings.deposit_state ?? ""}
          hint="Two letters, like FL. California holds a deposit to $1,000 or 10%, whichever is less; Maryland and Pennsylvania to one third; Florida and most states set no limit. Booking deposits wait for it; left blank, a payment link's deposit takes California's limit." error={fieldErrors.deposit_state}
        />
      </fieldset>
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 font-medium">Business details on invoices</legend>
        <TextField label="Business name (optional)" id="business_name" autoComplete="off" maxLength={120} defaultValue={settings.business_name ?? ""} hint={uses(fallback.name)} error={fieldErrors.business_name} />
        <TextField label="Business address (optional)" id="business_address" autoComplete="off" maxLength={300} defaultValue={settings.business_address ?? ""} hint={uses(fallback.address)} error={fieldErrors.business_address} />
        <TextField label="Business phone (optional)" id="business_phone" type="tel" autoComplete="off" maxLength={40} defaultValue={settings.business_phone ?? ""} hint={uses(fallback.phone)} error={fieldErrors.business_phone} />
        <TextField label="Logo link (optional)" id="logo_url" inputMode="url" autoComplete="off" maxLength={2048} defaultValue={settings.logo_url ?? ""}
          hint="A link to the logo image that starts with https://." error={fieldErrors.logo_url}
        />
      </fieldset>
      <FormError id="invoice-settings-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={busy}>
          Save the invoice settings
        </Button>
        <p role="status" className="text-sm">
          {saved ? "Saved." : ""}
        </p>
      </div>
    </form>
  );
}
