"use client";

import { ExternalLink } from "lucide-react";
import { type FormEvent, useState } from "react";
import { ScreenshotField, uploadScreenshot } from "@/components/business-audit/evidence-upload";
import { FormError, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { recordAuditObservation } from "@/lib/actions/business-audits";

// What a person saw on the public Google listing, the ad libraries or a social profile (Audit Task 10; spec §5.6, §5.8, §5.9; §7: typed by
// hand, never filled from Google's data). The public links open the page to look at; nothing here reads them.

export type ObservationField = { field: string; label: string; type: "number" | "date" | "count_of_10" };

export function ObservationForm({ clientId, auditId, check, fields, links, seen, submitLabel }: {
  clientId: number;
  auditId: number;
  check: "reviews" | "ads" | "social";
  fields: ObservationField[];
  links: { label: string; href: string }[];
  seen: Record<string, { value: unknown }>;
  submitLabel: string;
}) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [saved, setSaved] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setSaved("");
    const shot = await uploadScreenshot(clientId, auditId, data.get(`${check}-screenshot`) as File | null);
    if ("error" in shot) {
      await submit(async () => ({ ok: false, error: shot.error }));
      return;
    }
    const values = Object.fromEntries(fields.map((f) => [f.field, String(data.get(`${check}-${f.field}`) ?? "").trim()]));
    const done = await submit(() =>
      recordAuditObservation({ clientId, auditId, check, values, seenAt: new Date().toISOString(), note: String(data.get(`${check}-note`) ?? ""), storagePath: shot.path }),
    );
    if (done) setSaved("Saved. The findings are updated.");
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex min-w-0 flex-col gap-3">
      {links.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {links.map((l) => (
            <li key={l.href}>
              <a href={l.href} target="_blank" rel="noreferrer" className="inline-flex min-h-6 items-center gap-1 underline underline-offset-2 [overflow-wrap:anywhere]">
                {l.label}<ExternalLink aria-hidden="true" className="size-3.5 shrink-0" /><span className="sr-only">(opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map((f) => {
          const id = `${check}-${f.field.replace(":", "-")}`;
          const before = seen[f.field]?.value;
          return (
            <TextField key={f.field} id={id} name={`${check}-${f.field}`} label={f.label} autoComplete="off"
              type={f.type === "date" ? "date" : "text"} inputMode={f.type === "date" ? undefined : f.field === "rating" ? "decimal" : "numeric"}
              defaultValue={before === undefined || before === null ? "" : String(before)}
              hint={f.type === "count_of_10" ? "0 to 10. With fewer than 10 reviews, among all of them" : undefined}
              error={fieldErrors[`values.${f.field}`] ?? null} />
          );
        })}
      </div>
      <TextAreaField id={`${check}-note`} label="Note (optional)" maxLength={300} />
      <ScreenshotField id={`${check}-screenshot`} />
      <FormError id={`${check}-error`} message={error && !Object.keys(fieldErrors).some((k) => k.startsWith("values.")) ? error : fieldErrors.values ?? null} />
      <p role="status" className="text-sm text-success empty:hidden">{saved}</p>
      <div><Button type="submit" disabled={busy}>{submitLabel}</Button></div>
    </form>
  );
}
