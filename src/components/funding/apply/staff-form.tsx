"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { CustomFieldInput } from "@/components/custom-field-input";
import { Button } from "@/components/ui/button";
import { createCompany, updateCompany } from "@/lib/actions/companies";
import { createContact, updateContact } from "@/lib/actions/contacts";
import { askApplication } from "@/lib/actions/links";
import { createOpportunity } from "@/lib/actions/opportunities";
import type { IntakeSummary } from "@/lib/funding/intake";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { type LenderForMatch, matchLenders } from "@/lib/funding/match";
import { APPLY_COPY } from "@/lib/funding/apply-copy";
import { AboutFields, BusinessFields, focusFirstInvalid, HomeFields, NeedFields } from "./fields";
import { askedFields, askedName, customErrorKey, type StaffFields, type StaffRecord, type StaffSaved, type StaffValues, staffCustom, staffFacts, staffPlan, staffRecords } from "./staff";
import { answerNotes, moneyCents } from "./steps";

// Nothing typed yet: every answer empty, so each lender says what it is still missing.
const EMPTY: StaffValues = {
  first_name: "", last_name: "", email: "", phone: "", ownership_percent: "", legal_name: "", entity_type: "", industry: "", state: "", started: "",
  monthly_sales: "", credit_range: "", amount: "", use_of_funds: "", needed_by: "", kind: "", business_purpose: false,
  business_street: "", business_city: "", business_zip: "", location_phone: "", website: "", incorporation_state: "", annual_sales: "", card_sales: "",
  property_type: "", property_current: "", property_payment: "", landlord_name: "", landlord_contact: "", landlord_phone: "", seasonal: "",
  home_street: "", home_city: "", home_state: "", home_zip: "", home_phone: "",
};
// Task F2-C1: the new questions the form reads as typed (the same names as the application's)
const MORE = [
  "business_street", "business_city", "business_zip", "location_phone", "website", "incorporation_state", "annual_sales", "card_sales", "property_type",
  "property_current", "property_payment", "landlord_name", "landlord_contact", "landlord_phone", "seasonal", "home_street", "home_city", "home_state", "home_zip",
  "home_phone",
] as const;
const CARD = "flex min-w-0 flex-col gap-5 rounded-xl border bg-card p-6 shadow-xs max-md:p-4";

function read(form: HTMLFormElement): StaffValues {
  const data = new FormData(form);
  const t = (name: string) => String(data.get(name) ?? "").trim();
  const month = t("started_month");
  const year = t("started_year");
  return {
    first_name: t("first_name"),
    last_name: t("last_name"),
    email: t("email"),
    phone: t("phone"),
    ownership_percent: t("ownership_percent"),
    legal_name: t("legal_name"),
    entity_type: t("entity_type"),
    industry: t("industry"),
    state: t("state"),
    started: month && /^\d{4}$/.test(year) ? `${year}-${month}` : "",
    monthly_sales: t("monthly_sales"),
    credit_range: t("credit_range"),
    amount: t("amount"),
    use_of_funds: t("use_of_funds"),
    needed_by: t("needed_by"),
    kind: t("kind"),
    business_purpose: data.has("business_purpose"),
    ...(Object.fromEntries(MORE.map((name) => [name, t(name)])) as Record<(typeof MORE)[number], string>),
  };
}

// C453: what staff typed in each record's asked fields (a multi-select as its ticked values), by the field's key.
function readAsked(form: HTMLFormElement, asked: StaffFields): Record<StaffRecord, Record<string, unknown>> {
  const data = new FormData(form);
  const record = (r: StaffRecord) => Object.fromEntries(asked[r].map((d) => [d.key, d.type === "multi-select" ? data.getAll(askedName(r, d.key)) : (data.get(askedName(r, d.key)) ?? "")]));
  return { company: record("company"), contact: record("contact"), deal: record("deal") };
}

// An action's field errors as the form's: the client's own fields ("custom.<key>") marked on the field they belong to (C453).
const actionErrors = (record: StaffRecord, errors: Record<string, string> = {}) =>
  Object.fromEntries(Object.entries(errors).map(([key, message]) => [key.startsWith("custom.") ? customErrorKey(record, key.slice("custom.".length)) : key, message]));

/**
 * The staff form, FUND/apply (Task F1-4, funding spec §11.1, §11.3): the online application's questions for a file taken by phone, with the
 * same notes and, beside them, each lender the client works with in or out on its first failing rule (the deal page's matching words). No
 * rate limit and nothing sent to the applicant. Save makes the company, the contact and a business funding deal at New Application through
 * the members' own actions; a part already saved is not made again on a second press, and edits made since are saved on it (EN707 M4).
 * C453: the client's own required fields of the company, the contact and the deal that the form does not fill are asked in the card of
 * their record, and every record's fields are checked as the actions check them before anything is saved, each refusal on its field.
 */
export function StaffApplyForm({
  clientId,
  pipelineId,
  stageId,
  lenders,
  summary,
  todayIso,
  fields,
  ownerId,
}: {
  clientId: number;
  pipelineId: number;
  stageId: number;
  lenders: LenderForMatch[];
  summary: IntakeSummary | null;
  todayIso: string;
  fields: StaffFields;
  ownerId: string; // W-1 (a): the member saving the form, who owns the file (the form picks no other owner)
}) {
  const router = useRouter();
  const today = new Date(`${todayIso}T12:00:00Z`);
  const [values, setValues] = useState<StaffValues>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ text: string; error: boolean } | null>(null);
  const made = useRef<StaffSaved>({});
  const formRef = useRef<HTMLFormElement>(null);
  const asked = askedFields(fields);
  const askedInputs = (record: StaffRecord) =>
    asked[record].map((def) => <CustomFieldInput key={def.key} def={def} idPrefix={`${record}-`} error={errors[askedName(record, def.key)]} />);

  const notes = answerNotes(
    summary,
    {
      started: values.started || undefined,
      monthly_sales_cents: moneyCents(values.monthly_sales) ?? undefined,
      credit_range: values.credit_range || undefined,
      state: values.state || undefined,
      industry: values.industry || undefined,
    },
    today,
  );
  const matches = matchLenders(staffFacts(values, today), lenders).filter((m) => m.status === "active"); // the lenders the client works with

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const typed = read(event.currentTarget);
    const checked = staffRecords(typed, today);
    // C453: the client's own fields of every record are checked here too, so nothing is saved before all of them pass
    const custom = checked.ok ? staffCustom(fields, checked, readAsked(event.currentTarget, asked)) : null;
    if (!checked.ok || !custom?.ok) {
      setErrors(!checked.ok ? checked.fieldErrors : custom && !custom.ok ? custom.fieldErrors : {});
      setResult({ text: LINK_COPY.fixFields, error: true });
      queueMicrotask(() => focusFirstInvalid(formRef.current));
      return;
    }
    const records = {
      ...checked,
      company: { ...checked.company, custom: custom.company },
      contact: { ...checked.contact, custom: custom.contact },
      deal: { ...checked.deal, custom: custom.deal },
    };
    setBusy(true);
    setErrors({});
    setResult({ text: LINK_COPY.staffSaving, error: false });
    const stop = (text: string, fieldErrors: Record<string, string> = {}) => {
      setBusy(false);
      setErrors(fieldErrors);
      setResult({ text, error: true });
    };
    // EN707 M4: a part saved by an earlier press is kept while its answers are the same, and its edits are saved on it when staff changed them
    const plan = staffPlan(made.current, records);
    if (plan.company !== "keep") {
      const company =
        plan.company === "create"
          ? await createCompany({ client_id: clientId, ...records.company })
          : await updateCompany({ client_id: clientId, id: made.current.company!.id, ...records.company });
      if (!company.ok) {
        const { name, ...others } = company.fieldErrors ?? {};
        return stop(company.error, { ...actionErrors("company", others), ...(name ? { legal_name: name } : {}) });
      }
      made.current.company = { id: company.data.id, saved: records.company };
    }
    const companyId = made.current.company!.id;
    if (plan.contact !== "keep") {
      const contact =
        plan.contact === "create"
          ? await createContact({ client_id: clientId, company_id: companyId, ...records.contact })
          : await updateContact({ client_id: clientId, id: made.current.contact!.id, company_id: companyId, ...records.contact });
      if (!contact.ok) return stop(LINK_COPY.staffPartlyCompany.replace("{words}", contact.error), actionErrors("contact", contact.fieldErrors));
      made.current.contact = { id: contact.data.id, saved: records.contact };
    }
    const deal = await createOpportunity({
      client_id: clientId,
      pipeline_id: pipelineId,
      stage_id: stageId,
      name: records.deal.name,
      contact_id: made.current.contact!.id,
      company_id: companyId,
      owner_user_id: ownerId,
      custom: records.deal.custom,
    });
    if (!deal.ok) return stop(LINK_COPY.staffPartly.replace("{words}", deal.error), actionErrors("deal", deal.fieldErrors));
    // F2-H (Must fix 1): the file's applicant link, as the online application makes one; if it is not made now, the deal's Send the
    // application makes it, so the deal opens either way
    await askApplication({ opportunity_id: deal.data.id }).catch(() => undefined);
    setResult({ text: LINK_COPY.staffSaved, error: false });
    router.push(`/clients/${clientId}/opportunities/${deal.data.id}`);
  }

  // the shared fields' own keys for the two amounts
  const shown: Record<string, string> = {
    ...errors,
    ...Object.fromEntries(
      (["monthly_sales", "amount", "annual_sales", "card_sales", "property_payment"] as const).flatMap((k) => (errors[k] ? [[`${k}_cents`, errors[k]]] : [])),
    ),
  };
  return (
    <form
      ref={formRef}
      method="post"
      noValidate
      onSubmit={onSubmit}
      onChange={(event) => setValues(read(event.currentTarget))}
      className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]"
    >
      <div className="flex min-w-0 flex-col gap-6">
        <section aria-labelledby="staff-about" className={CARD}>
          <h2 id="staff-about" className="section-title">
            {LINK_COPY.staffAbout}
          </h2>
          <AboutFields prefix="s" errors={errors} shareLabel={LINK_COPY.staffShare} shareHint={LINK_COPY.staffShareHint} callLine={false} />
          <HomeFields prefix="s" legend={APPLY_COPY.staffHome} values={{}} errors={errors} boxed={false} />
          {askedInputs("contact")}
        </section>
        <section aria-labelledby="staff-business" className={CARD}>
          <h2 id="staff-business" className="section-title">
            {LINK_COPY.staffBusiness}
          </h2>
          <BusinessFields prefix="s" values={{}} errors={shown} notes={notes} staff />
          {askedInputs("company")}
        </section>
        <section aria-labelledby="staff-need" className={CARD}>
          <h2 id="staff-need" className="section-title">
            {LINK_COPY.staffNeed}
          </h2>
          <NeedFields prefix="s" values={{}} errors={shown} todayIso={todayIso} purpose={LINK_COPY.staffPurpose} />
          {askedInputs("deal")}
        </section>
        <div className="flex flex-col gap-2">
          <p role="status" className={result?.error ? "text-sm font-medium text-destructive" : "text-sm font-medium"}>
            {result?.text}
          </p>
          <div>
            <Button type="submit" size="lg" disabled={busy} className="max-sm:h-11 max-sm:w-full">
              {LINK_COPY.staffSave}
            </Button>
          </div>
        </div>
      </div>
      <section aria-labelledby="staff-lenders" className={`${CARD} xl:sticky xl:top-6`}>
        <h2 id="staff-lenders" className="section-title">
          {LINK_COPY.staffLenders}
        </h2>
        <p className="meta">{LINK_COPY.staffLendersLead}</p>
        <ul aria-live="polite" className="flex flex-col gap-3">
          {matches.map((m) => (
            <li key={m.lenderId} className="flex flex-col gap-0.5 border-b pb-3 text-sm last:border-0 last:pb-0">
              <span className="font-semibold">{m.name}</span>
              <span>
                {m.result.kind === "fits"
                  ? LINK_COPY.staffFits
                  : m.result.kind === "excluded"
                    ? LINK_COPY.staffOut.replace("{reason}", m.result.reason)
                    : m.result.missing.length > 0
                      ? LINK_COPY.staffUnknown.replace("{missing}", m.result.missing.join(", "))
                      : LINK_COPY.staffNotChecked}
              </span>
              <span className="meta">{m.statusWords}</span>
            </li>
          ))}
        </ul>
      </section>
    </form>
  );
}
