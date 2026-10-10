"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { type BrokerProfileInput, saveBrokerProfile } from "@/lib/actions/programs";
import { ENTITY_TYPES } from "@/lib/funding/lenders";

export type BrokerProfileValues = Omit<BrokerProfileInput, "client_id">;

const FIELDS: (keyof BrokerProfileValues)[] = [
  "legal_name", "dba", "entity_type", "formed_on", "address", "website", "privacy_policy_url", "phone", "email", "sales_staff", "states_served", "trade_references",
  "insurance_carrier", "insurance_expires_on",
];

// The broker profile (Funding Task 22, spec §5.2), entered once per funding client. EIN, the owner's date of birth and SSN, and the broker
// kit are kept in the vault beside it; the figures the programs ask about are computed, never typed here.
export function BrokerProfileForm({ clientId, profile }: { clientId: number; profile: BrokerProfileValues }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const field = (name: keyof BrokerProfileValues) => ({ id: `broker-${name}`, name, error: fieldErrors[name] ?? null, defaultValue: profile[name] });

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const values = Object.fromEntries(FIELDS.map((name) => [name, String(data.get(name) ?? "")])) as BrokerProfileValues;
    setStatus("");
    if (!(await submit(() => saveBrokerProfile({ client_id: clientId, ...values })))) return;
    setStatus("Saved the broker profile.");
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Legal name" {...field("legal_name")} maxLength={200} autoComplete="organization" />
        <TextField label="DBA" {...field("dba")} maxLength={200} hint="The name it does business as, if different" />
        <SelectField label="Entity type" {...field("entity_type")}>
          <option value="">Not on file</option>
          {ENTITY_TYPES.map((type) => (
            <option key={type} value={type}>
              {type}
            </option>
          ))}
        </SelectField>
        <TextField label="Formed on" type="date" {...field("formed_on")} hint="Months in business are counted from this date" />
        <TextField label="Website" type="url" {...field("website")} maxLength={500} />
        <TextField label="Privacy policy address" type="url" {...field("privacy_policy_url")} maxLength={500} hint="Programs such as OnDeck ask for a secure site (https) with a privacy policy" />
        <TextField label="Phone" type="tel" {...field("phone")} autoComplete="tel" />
        <TextField label="Email" type="email" {...field("email")} maxLength={320} autoComplete="email" />
        <TextField label="Sales staff" inputMode="numeric" {...field("sales_staff")} hint="How many people sell for the business" />
        <TextField label="States served" {...field("states_served")} hint="Two-letter codes, such as FL, NY" autoComplete="off" />
        <TextField label="Insurance carrier" {...field("insurance_carrier")} maxLength={200} />
        <TextField label="Insurance expires on" type="date" {...field("insurance_expires_on")} hint="It counts as in date only before this day" />
      </div>
      <TextAreaField label="Address" {...field("address")} maxLength={500} rows={2} autoComplete="street-address" />
      <TextAreaField label="References" {...field("trade_references")} rows={3} hint="One per line: name, company and how to reach them. Kapitus asks for two." />
      <FormError id="broker-profile-error" message={error} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
      <div>
        <Button type="submit" disabled={busy}>
          Save profile
        </Button>
      </div>
    </form>
  );
}
