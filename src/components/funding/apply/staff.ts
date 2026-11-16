// The staff form's pure pieces (Task F1-4, funding spec §11.1, §11.2): the answers checked by the online application's own schemas, then
// shaped as the records the members' actions save (a contact with its share, a company with the legal name, a business funding deal with
// the pack's fields; money as dollars, which the field check turns into cents), and the facts the lender match reads. Client-safe.
import { z } from "zod";
import type { FieldDef } from "@/lib/fields/form";
import { validateCustom } from "@/lib/fields/validate";
import { businessBase, businessMore, FUNDING_KINDS, homeSchema, monthsInBusiness, step1Schema, step3Schema } from "@/lib/funding/intake";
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
  // Task F2-C1 (funding F-2 spec §6.2): the new questions, as typed; every one optional for staff ("" when left blank; Yes or No as
  // "yes" / "no")
  business_street: string;
  business_city: string;
  business_zip: string;
  location_phone: string;
  website: string;
  incorporation_state: string;
  annual_sales: string; // dollars as typed
  card_sales: string;
  property_type: string;
  property_current: string;
  property_payment: string;
  landlord_name: string;
  landlord_contact: string;
  landlord_phone: string;
  seasonal: string;
  home_street: string;
  home_city: string;
  home_state: string;
  home_zip: string;
  home_phone: string;
};

export type StaffRecords =
  | {
      ok: true;
      contact: { first_name: string; last_name: string; email: string; phone: string; custom: Record<string, unknown> };
      company: { name: string; domain: string | null; custom: Record<string, unknown> };
      deal: { name: string; custom: Record<string, unknown> };
    }
  | { ok: false; fieldErrors: Record<string, string> };

const dollars = (cents: number) => (cents / 100).toFixed(2);
const nonEmpty = (text: string) => (text.trim() === "" ? undefined : text);
// F2-C1: the new questions as the application checks them, each optional for staff: one left blank is not checked and not saved
const MORE = z.object(businessMore).partial();
const HOME = homeSchema.partial();
const MONEY = { annual_sales: "annual_sales_cents", card_sales: "card_sales_cents", property_payment: "property_payment_cents" } as const;
const kept = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== "")) as Partial<T>;

/** The answers, checked as the application checks them; each refusal keyed by the form's own field name. */
export function staffRecords(v: StaffValues, today = new Date()): StaffRecords {
  const fieldErrors: Record<string, string> = {};
  const sales = moneyCents(v.monthly_sales);
  const amount = moneyCents(v.amount);
  if (sales === null) fieldErrors.monthly_sales = LINK_COPY.enterAmount;
  if (amount === null) fieldErrors.amount = LINK_COPY.enterAmount;
  const one = step1Schema.pick({ first_name: true, last_name: true, email: true, phone: true, ownership_percent: true }).safeParse(v);
  const two = z
    .object(businessBase(today))
    .omit({ dba: true })
    .extend({ existing_advances: z.coerce.number().int().min(0).max(2, "Choose 0, 1 or 2 or more") }) // staff give the count (F2-D adds the rows)
    .safeParse({ ...v, monthly_sales_cents: sales ?? 0, existing_advances: nonEmpty(v.existing_advances) });
  const three = step3Schema(today).safeParse({ ...v, amount_cents: amount ?? 1, needed_by: nonEmpty(v.needed_by) ?? null });
  // F2-C1: each money answer typed is in dollars; one that is not an amount is refused on its own question
  const typedCents = Object.fromEntries(
    (Object.entries(MONEY) as [keyof typeof MONEY, string][]).flatMap(([field, key]) => {
      if (v[field].trim() === "") return [];
      const c = moneyCents(v[field]);
      if (c === null) fieldErrors[field] = LINK_COPY.enterAmount;
      return [[key, c ?? 0]];
    }),
  );
  const blank = (record: Record<string, string>) => Object.fromEntries(Object.entries(record).filter(([, x]) => x.trim() !== ""));
  const more = MORE.safeParse({
    ...blank({
      business_street: v.business_street, business_city: v.business_city, business_zip: v.business_zip, location_phone: v.location_phone, website: v.website,
      incorporation_state: v.incorporation_state, property_type: v.property_type, property_current: v.property_current, landlord_name: v.landlord_name,
      landlord_contact: v.landlord_contact, landlord_phone: v.landlord_phone, seasonal: v.seasonal,
    }),
    ...typedCents,
  });
  const home = HOME.safeParse(blank({ home_street: v.home_street, home_city: v.home_city, home_state: v.home_state, home_zip: v.home_zip, home_phone: v.home_phone }));
  const back: Record<string, string> = { annual_sales_cents: "annual_sales", card_sales_cents: "card_sales", property_payment_cents: "property_payment" };
  for (const result of [one, two, three, more, home]) {
    if (result.success) continue;
    for (const issue of result.error.issues) fieldErrors[back[String(issue.path[0])] ?? String(issue.path[0])] ??= issue.message;
  }
  if (!one.success || !two.success || !three.success || !more.success || !home.success || sales === null || amount === null || Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }
  const product = FUNDING_KINDS[three.data.kind];
  const m = more.data;
  const renting = m.property_type !== "Neither"; // the rent or mortgage answers only for rent, a mortgage, or no answer yet
  return {
    ok: true,
    contact: {
      first_name: one.data.first_name,
      last_name: one.data.last_name,
      email: one.data.email,
      phone: one.data.phone,
      custom: { ownership_percent: one.data.ownership_percent, purpose_of_funds: "Business", ...kept(home.data) },
    },
    company: {
      name: two.data.legal_name,
      domain: m.website ?? null,
      custom: kept({
        business_street: m.business_street, business_city: m.business_city, business_state: m.business_street || m.business_city || m.business_zip ? two.data.state : null,
        business_zip: m.business_zip, location_phone: m.location_phone, incorporation_state: m.incorporation_state,
      }),
    },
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
        ...kept({
          annual_revenue_stated: m.annual_sales_cents != null ? dollars(m.annual_sales_cents) : null,
          monthly_card_sales_stated: m.card_sales_cents != null ? dollars(m.card_sales_cents) : null,
          property_type: m.property_type,
          property_current: renting ? m.property_current : null,
          property_payment: renting && m.property_payment_cents != null ? dollars(m.property_payment_cents) : null,
          landlord_name: renting ? m.landlord_name : null,
          landlord_contact: renting ? m.landlord_contact : null,
          landlord_phone: renting ? m.landlord_phone : null,
          seasonal_business: m.seasonal,
        }),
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

// ---------------------------------------------------------------- C453: the client's own required fields

/** The client's field definitions of each record the form saves. */
export type StaffFields = { company: FieldDef[]; contact: FieldDef[]; deal: FieldDef[] };
export type StaffRecord = keyof StaffFields;
type Ok = Extract<StaffRecords, { ok: true }>;

// The custom fields the form fills itself, each with the question it comes from (the key a refusal of it is marked on).
const FILLED: Record<StaffRecord, Record<string, string | null>> = {
  company: {
    business_street: "business_street", business_city: "business_city", business_state: "state", business_zip: "business_zip", location_phone: "location_phone",
    incorporation_state: "incorporation_state",
  },
  contact: {
    ownership_percent: "ownership_percent", purpose_of_funds: null, home_street: "home_street", home_city: "home_city", home_state: "home_state", home_zip: "home_zip",
    home_phone: "home_phone",
  },
  deal: {
    entity_type: "entity_type", industry: "industry", state: "state", business_started_on: "started", months_in_business: "started",
    monthly_revenue_stated: "monthly_sales", existing_advances: "existing_advances", credit_range_stated: "credit_range", amount_requested: "amount",
    use_of_funds: "use_of_funds", needed_by: "needed_by", product: "kind",
    annual_revenue_stated: "annual_sales", monthly_card_sales_stated: "card_sales", property_type: "property_type", property_current: "property_current",
    property_payment: "property_payment", landlord_name: "landlord_name", landlord_contact: "landlord_contact", landlord_phone: "landlord_phone",
    seasonal_business: "seasonal",
  },
};

/** The input name of a client's own field asked on the form, and the key its refusal is marked under: "deal-custom.lead_source". */
export const askedName = (record: StaffRecord, key: string) => `${record}-custom.${key}`;

/** The form's key for a refusal of a record's custom field (the actions' `custom.<key>`): the question that fills it, else the asked input. */
export const customErrorKey = (record: StaffRecord, key: string): string => (Object.hasOwn(FILLED[record], key) && FILLED[record][key]) || askedName(record, key);

/** C453: the client's own required fields of each record that the form does not fill itself: the form asks them. */
export function askedFields(fields: StaffFields): StaffFields {
  const asked = (record: StaffRecord) => fields[record].filter((d) => d.required && !Object.hasOwn(FILLED[record], d.key));
  return { company: asked("company"), contact: asked("contact"), deal: asked("deal") };
}

/**
 * C453: each record's custom values, what the form fills and then the asked fields' answers (only theirs), checked as the actions check
 * them (validateCustom, every definition of the record) before anything is saved, so no refusal comes after the company is made. Each
 * refusal is keyed by the field it belongs to. The values go to the actions as typed; they convert them.
 */
export function staffCustom(
  fields: StaffFields,
  records: Ok,
  typed: Record<StaffRecord, Record<string, unknown>>,
): { ok: true; company: Record<string, unknown>; contact: Record<string, unknown>; deal: Record<string, unknown> } | { ok: false; fieldErrors: Record<string, string> } {
  const asked = askedFields(fields);
  const answers = (record: StaffRecord) => Object.fromEntries(asked[record].flatMap((d) => (Object.hasOwn(typed[record], d.key) ? [[d.key, typed[record][d.key]]] : [])));
  const values = {
    company: { ...records.company.custom, ...answers("company") },
    contact: { ...records.contact.custom, ...answers("contact") },
    deal: { ...records.deal.custom, ...answers("deal") },
  };
  const fieldErrors: Record<string, string> = {};
  for (const record of ["company", "contact", "deal"] as const) {
    const checked = validateCustom(fields[record], values[record]);
    if (!checked.ok) for (const [key, message] of Object.entries(checked.errors)) fieldErrors[customErrorKey(record, key)] ??= message;
  }
  return Object.keys(fieldErrors).length > 0 ? { ok: false, fieldErrors } : { ok: true, ...values };
}
