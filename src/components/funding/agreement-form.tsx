"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { saveAgreement } from "@/lib/actions/lenders";
import { AGREEMENT_TERMS, type AgreementTerms, agreementTermWords, ENDS_ON_HINT, type TermKey } from "@/lib/funding/lenders";

// A lender agreement on the lender page (Funding Task 21, spec §5.3): its terms in words, "not stated" for every one left blank (never a
// market figure, DL §4.2), each stated term beside the agreement section it comes from; and the form that adds or saves one.

export type AgreementRow = AgreementTerms & {
  id: number;
  program_id: number | null;
  vault_document_id: number | null;
  status: "active" | "ended";
  section_refs: unknown;
};
export type Option = { id: number; name: string };

// The terms as a description list.
export function AgreementTermsList({ agreement: a }: { agreement: AgreementRow }) {
  return (
    <dl className="grid grid-cols-[minmax(0,14rem)_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
      {agreementTermWords(a, a.section_refs).map((t) => (
        <div key={t.key} className="contents">
          <dt className="text-muted-foreground">{t.label}</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere]">
            {t.value}
            {t.section && <span className="text-muted-foreground"> (section {t.section})</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// A stored term as the form shows it.
function formValue(kind: (typeof AGREEMENT_TERMS)[number]["kind"], value: string | number | boolean | null): string {
  if (value === null) return "";
  if (kind === "yesno") return value ? "yes" : "no";
  if (kind === "money") return (Number(value) / 100).toFixed(2);
  return String(value);
}

const refsOf = (refs: unknown): Record<string, unknown> => (typeof refs === "object" && refs !== null && !Array.isArray(refs) ? (refs as Record<string, unknown>) : {});

// Adds an agreement to the lender, or saves one (`agreement`). The signed file is a vault document of class lender_agreement, uploaded with
// the agreement files below the agreements and chosen here.
export function AgreementForm({
  clientId,
  lenderId,
  agreement: a,
  programs,
  files,
}: {
  clientId: number;
  lenderId: number;
  agreement: AgreementRow | null;
  programs: Option[];
  files: Option[]; // the client's stored lender agreement files
}) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const p = a ? `agreement-${a.id}-` : "agreement-new-";
  const refs = refsOf(a?.section_refs);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(`${p}${name}`) ?? "");
    const id = (name: string) => (text(name) === "" ? null : Number(text(name)));
    setStatus("");
    const saved = await submit(() =>
      saveAgreement({
        client_id: clientId,
        lender_id: lenderId,
        ...(a ? { id: a.id } : {}),
        program_id: id("program_id"),
        vault_document_id: id("vault_document_id"),
        status: text("status") as "active" | "ended",
        terms: Object.fromEntries(AGREEMENT_TERMS.map((t) => [t.key, text(t.key)])) as Record<TermKey, string>,
        section_refs: Object.fromEntries(AGREEMENT_TERMS.filter((t) => t.section).map((t) => [t.key, text(`${t.key}-section`)])),
      }),
    );
    if (!saved) return;
    if (!a) form.reset();
    setStatus(a ? "Saved the agreement." : "Added the agreement.");
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <SelectField label="Program" id={`${p}program_id`} error={fieldErrors.program_id ?? null} defaultValue={a?.program_id ?? ""}>
          <option value="">None</option>
          {programs.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Signed agreement file"
          id={`${p}vault_document_id`}
          error={fieldErrors.vault_document_id ?? null}
          defaultValue={a?.vault_document_id ?? ""}
          hint={files.length === 0 ? "Upload it under Agreement files first." : "A file uploaded under Agreement files"}
        >
          <option value="">None yet</option>
          {files.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </SelectField>
        <SelectField label="Agreement status" id={`${p}status`} error={fieldErrors.status ?? null} defaultValue={a?.status ?? "active"}>
          <option value="active">Active</option>
          <option value="ended">Ended</option>
        </SelectField>
      </div>
      <p className="meta max-w-prose">Leave a term blank when the agreement does not state it: it shows as not stated. Name the section beside each term you fill in.</p>
      <div className="flex flex-col gap-3">
        {AGREEMENT_TERMS.map((t) => {
          const shared = { id: `${p}${t.key}`, label: t.label, error: fieldErrors[`terms.${t.key}`] ?? null };
          const value = formValue(t.kind, a?.[t.key] ?? null);
          const input =
            t.kind === "yesno" ? (
              <SelectField {...shared} defaultValue={value}>
                <option value="">Not stated</option>
                <option value="yes">Yes</option>
                <option value="no">No</option>
              </SelectField>
            ) : t.kind === "text" ? (
              <TextAreaField {...shared} defaultValue={value} maxLength={2000} />
            ) : t.kind === "date" ? (
              <TextField {...shared} type="date" defaultValue={value} hint={t.key === "ends_on" ? ENDS_ON_HINT : undefined} />
            ) : (
              <TextField
                {...shared}
                inputMode={t.kind === "money" ? "decimal" : "numeric"}
                defaultValue={value}
                hint={t.kind === "money" ? "In dollars" : t.kind === "months" ? "In months" : "In days"}
              />
            );
          return (
            <div key={t.key} className="grid items-start gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              {input}
              {t.section && (
                <TextField
                  id={`${p}${t.key}-section`}
                  label={`${t.label}: section`}
                  error={fieldErrors[`section_refs.${t.key}`] ?? null}
                  defaultValue={typeof refs[t.key] === "string" ? (refs[t.key] as string) : ""}
                  maxLength={100}
                  hint="Such as 4.2"
                />
              )}
            </div>
          );
        })}
      </div>
      <FormError id={`${p}error`} message={error} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
      <div>
        <Button type="submit" disabled={busy}>
          {a ? "Save agreement" : "Add agreement"}
        </Button>
      </div>
    </form>
  );
}
