// The staff form's pure pieces (Task F1-4, funding spec §11.1, §11.2): the answers checked by the online application's own schemas, then
// shaped as the records the members' actions save (a contact with its share, a company with the legal name, a business funding deal with
// the pack's fields; money as dollars, which the field check turns into cents), and the facts the lender match reads. Client-safe.
import { FUNDING_KINDS, monthsInBusiness, step1Schema, step2Schema, step3Schema } from "@/lib/funding/intake";
import { LINK_COPY } from "@/lib/funding/link-copy";
import type { DealFacts } from "@/lib/funding/match";
import { moneyCents } from "./steps";

export type StaffValues = {
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  ownership_percent: string;
  legal_name: string;
  entity_type: string;
  industry: string;
  state: string;
  started: string; // YYYY-MM
  monthly_sales: string; // dollars as typed
  existing_advances: string; // "0", "1" or "2"
  credit_range: string;
  amount: string; // dollars as typed
  use_of_funds: string;
  needed_by: string; // YYYY-MM-DD or ""
  kind: string;
  business_purpose: boolean;
};

export type StaffRecords =
  | {
      ok: true;
      contact: { first_name: string; last_name: string; email: string; phone: string; custom: { ownership_percent: number; purpose_of_funds: "Business" } };
      company: { name: string };
      deal: { name: string; custom: Record<string, string | number> };
    }
  | { ok: false; fieldErrors: Record<string, string> };

const dollars = (cents: number) => (cents / 100).toFixed(2);
const nonEmpty = (text: string) => (text.trim() === "" ? undefined : text);

/** The answers, checked as the application checks them; each refusal keyed by the form's own field name. */
export function staffRecords(v: StaffValues, today = new Date()): StaffRecords {
  const fieldErrors: Record<string, string> = {};
  const sales = moneyCents(v.monthly_sales);
  const amount = moneyCents(v.amount);
  if (sales === null) fieldErrors.monthly_sales = LINK_COPY.enterAmount;
  if (amount === null) fieldErrors.amount = LINK_COPY.enterAmount;
  const one = step1Schema.pick({ first_name: true, last_name: true, email: true, phone: true, ownership_percent: true }).safeParse(v);
  const two = step2Schema(today)
    .omit({ dba: true, owners: true })
    .safeParse({ ...v, monthly_sales_cents: sales ?? 0, existing_advances: nonEmpty(v.existing_advances) });
  const three = step3Schema(today).safeParse({ ...v, amount_cents: amount ?? 1, needed_by: nonEmpty(v.needed_by) ?? null });
  for (const result of [one, two, three]) {
    if (result.success) continue;
    for (const issue of result.error.issues) fieldErrors[String(issue.path[0])] ??= issue.message;
  }
  if (!one.success || !two.success || !three.success || sales === null || amount === null || Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };
  const product = FUNDING_KINDS[three.data.kind];
  return {
    ok: true,
    contact: {
      first_name: one.data.first_name,
      last_name: one.data.last_name,
      email: one.data.email,
      phone: one.data.phone,
      custom: { ownership_percent: one.data.ownership_percent, purpose_of_funds: "Business" },
    },
    company: { name: two.data.legal_name },
    deal: {
      name: two.data.legal_name,
      custom: {
        entity_type: two.data.entity_type,
        industry: two.data.industry,
        state: two.data.state,
        business_started_on: `${two.data.started}-01`,
        months_in_business: monthsInBusiness(two.data.started, today),
        monthly_revenue_stated: dollars(sales),
        existing_advances: two.data.existing_advances,
        credit_range_stated: two.data.credit_range,
        amount_requested: dollars(amount),
        use_of_funds: three.data.use_of_funds,
        ...(three.data.needed_by ? { needed_by: three.data.needed_by } : {}),
        ...(product ? { product } : {}), // Not sure and Working capital: staff pick the product (§11.2)
      },
    },
  };
}

/** What a press already saved: each part's id and the values it was saved with. */
export type StaffSaved = {
  company?: { id: number; saved: Extract<StaffRecords, { ok: true }>["company"] };
  contact?: { id: number; saved: Extract<StaffRecords, { ok: true }>["contact"] };
};

/**
 * What a press does with each part (fix round 1, EN707 M4): makes it the first time; once saved, keeps it while its answers are the same and
 * saves the edits on the same record when staff changed them, so the deal never goes out with a company or contact staff have since corrected.
 */
export function staffPlan(saved: StaffSaved, records: Extract<StaffRecords, { ok: true }>): { company: "create" | "update" | "keep"; contact: "create" | "update" | "keep" } {
  const plan = <T>(part: { saved: T } | undefined, now: T) => (!part ? "create" : JSON.stringify(part.saved) === JSON.stringify(now) ? "keep" : "update");
  return { company: plan(saved.company, records.company), contact: plan(saved.contact, records.contact) };
}

const kindProduct = (kind: string): string | null => (Object.hasOwn(FUNDING_KINDS, kind) ? FUNDING_KINDS[kind as keyof typeof FUNDING_KINDS] : null);
const whole = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : null);

/** The facts matchLenders reads, from the answers so far: anything not answered yet is null (the matcher says what it is missing). */
export function staffFacts(v: StaffValues, today = new Date()): DealFacts {
  const blank = (text: string) => (text.trim() === "" ? null : text.trim());
  return {
    product: kindProduct(v.kind),
    amount_cents: moneyCents(v.amount),
    months_in_business: /^\d{4}-(0[1-9]|1[0-2])$/.test(v.started) ? monthsInBusiness(v.started, today) : null,
    monthly_revenue_cents: moneyCents(v.monthly_sales),
    avg_monthly_deposits_cents: null,
    nsfs_90d: null,
    negative_days_90d: null,
    avg_daily_balance_cents: null,
    positions: whole(v.existing_advances),
    entity_type: blank(v.entity_type),
    state: blank(v.state),
    industry: blank(v.industry),
    open_bankruptcy: null,
    credit_range: blank(v.credit_range),
    openSubmissionLenderIds: [],
    declinedLenderIds: [],
  };
}
