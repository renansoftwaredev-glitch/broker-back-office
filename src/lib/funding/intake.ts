// The online application's answers (Task F1-2a, funding spec §11): one zod schema per step, used by the public page and its send route
// (step 1), the portal's answers route (steps 2 to 4; F2-C1 added step 4's home address) and the staff form; the definers check the same
// bounds again. Every text passes the
// sensitive-number guard (CR020) and a length cap; nothing here goes in a URL. Also the live guideline warnings (§11.3), worked out in the
// browser from the summary funding_intake_view gives, and the consent words whose SHA-256 is each consent row's evidence (§11.4). Pure, and
// safe for the browser: the lists are copies of the funding pack's options (packs/overlays/funding.json; tests/unit/funding/intake.test.ts
// holds them equal).
import { z } from "zod";
import { stripBidi } from "@/lib/bidi"; // import-free too
import { normalizePhone } from "@/lib/contacts/phone";
import { fold } from "@/lib/fold"; // import-free: the browser code gets no module registry (C449)
import { findSensitive } from "./sensitive";

export const INTAKE_FORM_VERSION = 1;
export const MAX_OWNERS = 3; // other owners with 20% or more [A]
const MAX_CENTS = 100_000_000_000; // as every money field (MAX_VALUE_CENTS)

// The funding pack's lists (fields entity_type, state, credit_range_stated)
export const ENTITY_TYPES = ["LLC", "Corporation", "S corporation", "Partnership", "Sole proprietorship", "Nonprofit"] as const;
export const STATES = ["AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY"] as const;
export const CREDIT_RANGES = ["Under 550", "550-599", "600-649", "650-699", "700-749", "750 and up"] as const;
// The highest score each range holds, for the credit warning
const RANGE_TOP: Record<(typeof CREDIT_RANGES)[number], number> = { "Under 550": 549, "550-599": 599, "600-649": 649, "650-699": 699, "700-749": 749, "750 and up": 850 };
// What the applicant may ask for, and the deal's product it sets (§11.2): none for Not sure and for Working capital (staff pick MCA or RBF)
export const FUNDING_KINDS = {
  "Not sure": null,
  "Working capital (merchant cash advance or revenue-based)": null,
  "Term loan": "Term loan",
  "Line of credit": "Line of credit",
  Equipment: "Equipment",
  SBA: "SBA",
  "Business credit card": "Business credit card",
} as const;
type Kind = keyof typeof FUNDING_KINDS;

// The words the applicant ticks or reads (§10, §11.4); the form's SHA-256 over them is each consent row's evidence.
export const INTAKE_WORDS = {
  callLine: "We may call you at this number about this application.",
  texts: "Text me status updates about this application. Message and data rates may apply. Reply STOP to stop. Not required to apply.",
  marketing: "Send me other funding options by email or phone. Not required to apply.",
  businessPurpose: "The money is for the business, not for personal or household use.",
} as const;
export const intakeFormText = (): string => [INTAKE_FORM_VERSION, ...Object.values(INTAKE_WORDS)].join("\n");

// QF-3 SI2: direction controls are taken out first (a typed name can never draw as another)
const clean = (max: number) =>
  z
    .string()
    .overwrite(stripBidi)
    .trim()
    .max(max, `Use ${max.toLocaleString("en-US")} characters or fewer`)
    .refine((t) => findSensitive(fold(t)) === null, "Keep identity and card numbers out of this field");
const name = (what: string) => clean(100).pipe(z.string().min(1, `Enter ${what}`));
const email = z.string().trim().toLowerCase().max(254).pipe(z.email("Enter an email address"));
const ticked = z.preprocess((v) => v === true || v === "on" || v === "true", z.boolean());
const cents = (min: number) =>
  z.coerce.number({ error: "Enter an amount" }).int("Enter whole dollars and cents").min(min, "Enter an amount").max(MAX_CENTS, "That amount is too large");
const share = z.coerce.number().int("Enter a whole percent").min(1, "Enter 1 to 100").max(100, "Enter 1 to 100");
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Step 1, the public page: who is applying. `trap` is the honeypot; `save` is Save and finish later. */
export const step1Schema = z.object({
  first_name: name("your first name"),
  last_name: name("your last name"),
  email,
  phone: z.string().trim().max(40).transform((v, ctx) => normalizePhone(v) ?? (ctx.addIssue({ code: "custom", message: "Enter a phone number we can reach" }), z.NEVER)),
  ownership_percent: share,
  texts: ticked.default(false),
  marketing: ticked.default(false),
  utm_source: clean(100).default(""),
  utm_medium: clean(100).default(""),
  utm_campaign: clean(100).default(""),
  trap: z.string().max(200).default(""),
  save: ticked.default(false),
});
export type Step1 = z.output<typeof step1Schema>;

// Task F2-C1 (funding F-2 spec §6.2): the pack's place-of-business options, the most loans or advances step 2 lists, and how often a
// payment is made (the offer form's four, offers.ts PAYMENT_EVERY; tests/unit/funding/intake.test.ts holds them equal)
export const PROPERTY_TYPES = ["Rent", "Mortgage", "Neither"] as const;
export const MAX_ADVANCES = 4;
export const ADVANCE_EVERY = ["daily", "weekly", "every_2_weeks", "monthly"] as const;

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
/**
 * A website as `companies.domain` keeps it: the host only, lower case, without "www." ("https://www.Brightline.com/about" is
 * "brightline.com"); null for anything that is not a host with a dot and a top-level name starting with a letter, or that holds an identity
 * or card number. The SQL definer checks the same rule again.
 */
export function websiteHost(text: string): string | null {
  const host = text.trim().toLowerCase().replace(/^https?:\/\//, "").split(/[/?#]/)[0]!.replace(/:\d+$/, "").replace(/^www\./, "");
  const labels = host.split(".");
  const ok = host.length <= 253 && labels.length >= 2 && labels.every((l) => LABEL.test(l)) && /^[a-z]/.test(labels.at(-1)!) && labels.at(-1)!.length >= 2;
  return ok && findSensitive(fold(host)) === null ? host : null; // EN897 M1: never an identity number shaped as a host (CR020)
}

const PHONE = "Enter a phone number we can reach";
const blank = (v: unknown) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");
// an optional phone, normalized as step 1's; null when left blank
const optionalPhone = z.preprocess(
  (v) => (blank(v) ? null : v),
  z
    .string()
    .trim()
    .max(40)
    .transform((v, ctx) => normalizePhone(v) ?? (ctx.addIssue({ code: "custom", message: PHONE }), z.NEVER))
    .nullable(),
);
// a required answer not sent reads as left empty, so its refusal is the question's own words
const given = <T extends z.ZodType>(schema: T) => z.preprocess((v) => v ?? "", schema);
const zip = given(z.string().trim().regex(/^\d{5}(-\d{4})?$/, "Enter a 5-digit ZIP code"));
const street = given(clean(200).pipe(z.string().min(1, "Enter the street address")));
const city = given(clean(100).pipe(z.string().min(1, "Enter the city")));
const optionalCents = z.preprocess((v) => (blank(v) ? null : v), cents(0).nullable());
// a Yes or No answered on the page ("yes" / "no") or posted again as the boolean it was parsed to
const yesNo = z.preprocess((v) => (v === "yes" ? true : v === "no" ? false : v), z.boolean({ error: "Choose yes or no" }));

/** One loan or advance the business has now (§7.2): only the lender and the balance are required. */
const advanceSchema = z.object({
  lender: clean(120).pipe(z.string().min(1, "Enter the lender's name")),
  balance_cents: cents(0),
  payment_cents: optionalCents.default(null),
  payment_every: z.preprocess((v) => (blank(v) ? null : v), z.enum(ADVANCE_EVERY, { error: "Choose how often" }).nullable()).default(null),
});

/** The month a business started (YYYY-MM), not after the client's own month. */
const startedSchema = (today: Date) =>
  z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose the month and year it started")
    .refine((m) => m >= "1900-01" && m <= today.toISOString().slice(0, 7), "Choose a month that has started");

/** Step 2's questions from before F2-C1 (the staff form asks them too, with its own count of open advances). */
export const businessBase = (today = new Date()) => ({
  legal_name: clean(200).pipe(z.string().min(1, "Enter the business's legal name")),
  dba: clean(200).default(""),
  entity_type: z.enum(ENTITY_TYPES, { error: "Choose the kind of business" }),
  industry: clean(100).pipe(z.string().min(1, "Enter the industry")),
  state: z.enum(STATES, { error: "Choose the state" }),
  started: startedSchema(today),
  monthly_sales_cents: cents(0),
  credit_range: z.enum(CREDIT_RANGES, { error: "Choose a credit range" }),
});

/**
 * F2-C1's new step 2 questions (§6.2), as the applicant must answer them: the business address (its state is `state`), the optional business
 * phone and website, the state it was formed in, the sales in the last 12 months, the optional card sales, the place of business (and for
 * rent or a mortgage, whether the payments are up to date, the optional payment and landlord), and seasonal. The staff form takes them all
 * as optional (staff.ts).
 */
export const businessMore = {
  business_street: street,
  business_city: city,
  business_zip: zip,
  location_phone: optionalPhone.default(null),
  website: z.preprocess(
    (v) => (blank(v) ? null : v),
    z
      .string()
      .max(2000)
      .transform((v, ctx) => websiteHost(v) ?? (ctx.addIssue({ code: "custom", message: "Enter a website like brightline.com" }), z.NEVER))
      .nullable(),
  ).default(null),
  incorporation_state: z.enum(STATES, { error: "Choose the state where the business was formed" }),
  annual_sales_cents: cents(0),
  card_sales_cents: optionalCents.default(null),
  property_type: z.enum(PROPERTY_TYPES, { error: "Choose one" }),
  property_current: z.preprocess((v) => (v === "yes" ? true : v === "no" ? false : v === "" ? null : v), z.boolean().nullable()).default(null),
  property_payment_cents: optionalCents.default(null),
  landlord_name: clean(120).default(""),
  landlord_contact: clean(100).default(""),
  landlord_phone: optionalPhone.default(null),
  seasonal: yesNo,
};

/** Step 2, in the portal: the business. `started` is the month it started, YYYY-MM, not in the future. */
export const step2Schema = (today = new Date()) =>
  z
    .object({
      ...businessBase(today),
      ...businessMore,
      // F2-C1 (§7.2): "Do you have loans or advances now?", then up to 4 rows; their count is the open advances matching reads
      has_advances: yesNo,
      advances: z.array(advanceSchema).max(MAX_ADVANCES, `List up to ${MAX_ADVANCES}`).default([]),
      owners: z
        .array(z.object({ name: name("the owner's name"), email, ownership_percent: share }))
        .max(MAX_OWNERS, `List up to ${MAX_OWNERS} other owners`)
        .default([]),
    })
    .superRefine((v, ctx) => {
      if (v.property_type !== "Neither" && v.property_current === null) ctx.addIssue({ code: "custom", path: ["property_current"], message: "Choose yes or no" });
      if (v.has_advances && v.advances.length === 0) ctx.addIssue({ code: "custom", path: ["advances"], message: "Add the lender and balance, or choose No" });
    })
    .transform((v) => {
      const renting = v.property_type !== "Neither";
      const advances = v.has_advances ? v.advances : [];
      return {
        ...v,
        property_current: renting ? v.property_current : null,
        property_payment_cents: renting ? v.property_payment_cents : null,
        landlord_name: renting ? v.landlord_name : "",
        landlord_contact: renting ? v.landlord_contact : "",
        landlord_phone: renting ? v.landlord_phone : null,
        advances,
        existing_advances: Math.min(advances.length, 2), // 0, 1, or 2 or more
      };
    });
export type Step2 = z.output<ReturnType<typeof step2Schema>>;

/** Step 4, in the portal (F2-C1, §6.2): the applicant's home address, required, and the optional home phone. */
export const homeSchema = z.object({
  home_street: street,
  home_city: city,
  home_state: z.enum(STATES, { error: "Choose the state" }),
  home_zip: zip,
  home_phone: optionalPhone.default(null),
});
export type Home = z.output<typeof homeSchema>;

/** Step 3, in the portal: what the business needs. */
export const step3Schema = (today = new Date()) =>
  z.object({
    amount_cents: cents(1),
    use_of_funds: clean(500).pipe(z.string().min(1, "Say what the money is for")),
    needed_by: z
      .string()
      .regex(DAY, "Choose a date")
      .refine((d) => d >= today.toISOString().slice(0, 10), "Choose a date from today on")
      .nullable()
      .default(null),
    kind: z.enum(Object.keys(FUNDING_KINDS) as [Kind, ...Kind[]], { error: "Choose a kind of funding, or Not sure" }),
    business_purpose: z.literal(true, { error: INTAKE_WORDS.businessPurpose }),
  });
export type Step3 = z.output<ReturnType<typeof step3Schema>>;

/** Whole months from the month a business started to this month (`started` YYYY-MM). */
export function monthsInBusiness(started: string, today = new Date()): number {
  const [y, m] = started.split("-").map(Number) as [number, number];
  return Math.max(0, (today.getUTCFullYear() - y) * 12 + today.getUTCMonth() + 1 - m);
}

// ---------------------------------------------------------------- the live guideline warnings (§11.3)

/**
 * funding_intake_view's summary, over the active lenders with an active agreement: each bar is the lowest one every lender states, null
 * when any lender leaves it unstated (an unstated criterion never warns) or there is no lender; `maxMinMonths`, the highest minimum, for the
 * positive note; the states and industries every lender excludes. Numbers and words only, never a lender's name.
 */
export type IntakeSummary = {
  lenders: number;
  minMonths: number | null;
  maxMinMonths: number | null;
  minMonthlyRevenueCents: number | null;
  minScore: number | null;
  minMaxPositions: number | null; // the lowest stated cap on open advances; null when no lender states one
  excludedStates: string[];
  excludedIndustries: string[];
};
export type IntakeFacts = { started?: string; monthly_sales_cents?: number; existing_advances?: number; credit_range?: string; state?: string; industry?: string };

const yearsMonths = (months: number) => {
  const y = Math.floor(months / 12);
  const m = months % 12;
  const part = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  return [y > 0 ? part(y, "year") : "", m > 0 || y === 0 ? part(m, "month") : ""].filter(Boolean).join(" ");
};
const dollars = (c: number) => `$${(c / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const STILL = "You can still apply, and we will tell you what you can do next.";

/** The warnings (and the one positive note) for the answers so far. They never stop the applicant. */
export function intakeWarnings(s: IntakeSummary, a: IntakeFacts, today = new Date()): { kind: "warning" | "note"; text: string }[] {
  if (s.lenders === 0) return [];
  const out: { kind: "warning" | "note"; text: string }[] = [];
  if (a.started) {
    const months = monthsInBusiness(a.started, today);
    if (s.minMonths !== null && months < s.minMonths) {
      out.push({ kind: "warning", text: `The lenders we work with ask for at least ${yearsMonths(s.minMonths)} in business. ${STILL}` });
    } else if (s.maxMinMonths !== null && months >= s.maxMinMonths) {
      out.push({ kind: "note", text: `${yearsMonths(months)}. Every lender we work with takes businesses this age.` });
    }
  }
  if (a.monthly_sales_cents !== undefined && s.minMonthlyRevenueCents !== null && a.monthly_sales_cents < s.minMonthlyRevenueCents) {
    out.push({ kind: "warning", text: `The lenders we work with ask for at least ${dollars(s.minMonthlyRevenueCents)} a month in sales. ${STILL}` });
  }
  if (a.existing_advances !== undefined && s.minMaxPositions !== null && a.existing_advances > s.minMaxPositions) {
    out.push({ kind: "warning", text: "That is common. Some lenders only take businesses with none, so we leave them out." });
  }
  const top = a.credit_range && Object.hasOwn(RANGE_TOP, a.credit_range) ? RANGE_TOP[a.credit_range as keyof typeof RANGE_TOP] : null;
  if (top !== null && s.minScore !== null && top < s.minScore) {
    out.push({ kind: "warning", text: `The lenders we work with ask for a score of at least ${s.minScore}.` });
  }
  const excluded = (list: string[], v?: string) => v !== undefined && list.some((x) => x.toLowerCase() === v.trim().toLowerCase());
  if (excluded(s.excludedStates, a.state) || excluded(s.excludedIndustries, a.industry)) {
    out.push({ kind: "warning", text: "We may not be able to place funding for this kind of business right now. You can still apply." });
  }
  return out;
}
