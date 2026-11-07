"use client";

import { Copy, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FOOTER_WARNING, type FooterFields, footerPreview } from "@/components/funding/footer-preview";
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
// Task F1-7 (spec §9): under the address, the footer line every funding email ends with, as typed (footerPreview, the emails' own
// fundingFooter), with Copy the ad footer for ads made elsewhere; with no address, I7's warning instead. `client`: the business's name and
// its first location's phone, which the line falls back to as the emails do.
export function BrokerProfileForm({ clientId, profile, client }: { clientId: number; profile: BrokerProfileValues; client: { name: string; locationPhone: string | null } }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const [typed, setTyped] = useState<FooterFields>({ legal_name: profile.legal_name, dba: profile.dba, address: profile.address, phone: profile.phone });
  const [copied, setCopied] = useState("");
  const footer = footerPreview(typed, client);

  function onInput(event: FormEvent<HTMLFormElement>) {
    const data = new FormData(event.currentTarget);
    const text = (name: keyof FooterFields) => String(data.get(name) ?? "");
    setTyped({ legal_name: text("legal_name"), dba: text("dba"), address: text("address"), phone: text("phone") });
    setCopied("");
  }

  async function copy(line: string) {
    try {
      await navigator.clipboard.writeText(line); // no clipboard (an insecure page, some embedded browsers) throws here
      setCopied("Ad footer copied.");
    } catch {
      setCopied("Could not copy. Select the line and copy it.");
    }
  }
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
    <form ref={formRef} method="post" onSubmit={onSubmit} onInput={onInput} noValidate className="flex flex-col gap-3">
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
      <section aria-labelledby="broker-footer-heading" className="flex flex-col gap-2 rounded-lg border bg-surface-2 p-3">
        <h3 id="broker-footer-heading" className="text-sm font-semibold">
          Footer line
        </h3>
        {footer ? (
          <>
            <p className="text-sm [overflow-wrap:anywhere]">{footer}</p>
            <p className="meta">Every funding email ends with this line once the profile is saved. Use it too in ads you place elsewhere.</p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <Button type="button" variant="outline" className="h-auto min-h-9 max-w-full whitespace-normal text-left max-md:min-h-11 max-md:w-full" onClick={() => copy(footer)}>
                <Copy aria-hidden="true" />
                Copy the ad footer
              </Button>
            </div>
          </>
        ) : (
          <p className="flex items-start gap-1.5 rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {FOOTER_WARNING}
          </p>
        )}
        <p role="status" className="meta">
          {copied}
        </p>
      </section>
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
