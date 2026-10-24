"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { NOT_ON_GOOGLE, PlacePicker } from "@/components/business-audit/place-picker";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { startBusinessAudit } from "@/lib/actions/business-audits";

// New audit (Audit Tasks 8 and 9; spec §4.1): the website, the business's name when no company of the account has that website yet, its city,
// its industry ("Other" runs the generic checks only) and its Google listing (the place step). From a deal, the deal's company is the business.
export function NewAuditForm({ clientId, industries, deal, website }: {
  clientId: number;
  industries: { key: string; label: string }[];
  deal: { id: number; name: string; companyId: number | null; company: string | null } | null;
  website: string;
}) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [place, setPlace] = useState("");
  const typed = (name: string) => String(new FormData(formRef.current ?? undefined).get(name) ?? "");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "");
    const started = await submit(
      () =>
        startBusinessAudit({
          clientId,
          url: text("url"),
          companyId: deal?.companyId ?? null,
          companyName: deal?.company ?? text("companyName"),
          opportunityId: deal?.id ?? null,
          packKey: text("packKey") || null,
          city: text("city"),
          placeId: place && place !== NOT_ON_GOOGLE ? place : null,
          notOnGoogle: place === NOT_ON_GOOGLE,
        }),
      true,
    );
    if (started) router.push(`/clients/${clientId}/business-audits/${started.auditId}`);
  }

  const field = (name: string) => ({ id: name, error: fieldErrors[name] ?? null });
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="card flex max-w-xl flex-col gap-4 p-5">
      {deal && (
        <p className="text-sm">
          For the deal <b className="font-medium">{deal.name}</b>{deal.company ? <>, business <b className="font-medium">{deal.company}</b></> : null}.
        </p>
      )}
      <TextField label="Website (required)" inputMode="url" autoComplete="off" spellCheck={false} defaultValue={website} hint="Like lumen.example or https://lumen.example" {...field("url")} />
      {!deal?.company && (
        <TextField label="Business name" autoComplete="off" maxLength={200} hint="Used when no company here has this website yet" {...field("companyName")} />
      )}
      <TextField label="City" autoComplete="off" maxLength={100} hint="Like Austin, TX. For Google and the answer sample" {...field("city")} />
      <SelectField label="Industry" defaultValue="" {...field("packKey")} hint="Its own checks run beside the general ones">
        <option value="">Other (general checks only)</option>
        {industries.map((i) => (
          <option key={i.key} value={i.key}>{i.label}</option>
        ))}
      </SelectField>
      <PlacePicker clientId={clientId} value={place} onChange={setPlace} query={() => ({ name: deal?.company ?? typed("companyName"), city: typed("city") })} />
      <FormError id="new-audit-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div>
        <Button type="submit" disabled={busy}>Start audit</Button>
      </div>
    </form>
  );
}
