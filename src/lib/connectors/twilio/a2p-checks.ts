// A2P 10DLC help (engine Task 29): the client registers its own brand and campaign in its own Twilio account, and Twilio charges the fees
// to that account (FR66, EN28). Trifecta fills what it knows, checks the application against the carriers' rejection causes before anything
// costs money, shows the fees first, and guides each step in Twilio's Console (EN123: for a separately owned account every step is Console
// only). Facts from task-29-verify.md (Twilio's pages, read 2026-10-12) and Rulings EN123-EN126. No server imports: the card reads this file.
import { z } from "zod";
import type { ScopedDb } from "@/lib/sync/scoped-db";

export const BRAND_TYPES = ["sole_proprietor", "low_volume_standard", "standard"] as const;
export type BrandType = (typeof BRAND_TYPES)[number];
export const BRAND_TYPE_WORDS: Record<BrandType, string> = {
  sole_proprietor: "Sole proprietor (no EIN)",
  low_volume_standard: "Low Volume Standard (under about 6,000 texts a day)",
  standard: "Standard (more volume, with Twilio's secondary vetting)",
};

// ---------------------------------------------------------------- the steps (EN123: all Console only for the client's own account)

export const A2P_STEPS = ["profile", "brand", "service_link", "campaign"] as const;
export type A2pStep = (typeof A2P_STEPS)[number];
// verify rows 1-7: the primary profile is Console only; the brand and campaign APIs are documented for ISVs only; the service link happens
// inside the campaign form. Only the status reads are API (rows 9-10).
export const A2P_STEP_MODES: Record<A2pStep, "api" | "console"> = { profile: "console", brand: "console", service_link: "console", campaign: "console" };
// The SID Twilio shows for each step's record: a customer profile BU…, a brand BN…, a Messaging Service MG…, a campaign QE… (verify row 10).
export const STEP_SID: Record<A2pStep, RegExp> = {
  profile: /^BU[0-9a-f]{32}$/,
  brand: /^BN[0-9a-f]{32}$/,
  service_link: /^MG[0-9a-f]{32}$/,
  campaign: /^QE[0-9a-f]{32}$/,
};

// ---------------------------------------------------------------- the status (EN124)

export const A2P_STATUSES = ["not_started", "submitted", "approved", "rejected", "suspended"] as const;
export type A2pStatus = (typeof A2P_STATUSES)[number];
// The label a2p_status_set sends with a change ({{event.status_label}}): the options of the agency's onboarding deal field.
export const A2P_STATUS_LABELS: Record<A2pStatus, string> = { not_started: "Not started", submitted: "Submitted", approved: "Approved", rejected: "Rejected", suspended: "Suspended" };
export const A2P_STATUS_WORDS: Record<A2pStatus, string> = {
  not_started: "Not registered yet: texts wait until the business is registered.",
  submitted: "Submitted: Twilio and the carriers are reviewing it. Texts wait until it is approved.",
  approved: "Approved: texts can go out.",
  rejected: "Rejected: texts wait until it is fixed and approved.",
  suspended: "Suspended by the carriers: texts are stopped. Check the reason in your Twilio Console.",
};

/** Gate 5's status from Twilio's values: a campaign is approved at VERIFIED, and a sole proprietor's brand only once its code was answered. */
export function a2pStatus(r: { brand_type: string; brand_status: string | null; brand_identity_status: string | null; campaign_status: string | null }): A2pStatus {
  const { brand_status: brand, campaign_status: campaign } = r;
  if (brand === "SUSPENDED" || campaign === "SUSPENDED") return "suspended";
  if (brand === "FAILED" || campaign === "FAILED") return "rejected";
  const brandApproved = brand === "APPROVED" && (r.brand_type !== "sole_proprietor" || r.brand_identity_status === "VERIFIED");
  if (brandApproved && campaign === "VERIFIED") return "approved";
  return brand ? "submitted" : "not_started";
}

/** F2-O (EN964): a shared registered service's status from its campaign alone (its brand was filed with the other app, GoHighLevel, and a
 *  campaign is only VERIFIED on an approved brand). */
export const campaignStatus = (campaign: string | null): A2pStatus =>
  campaign === "VERIFIED" ? "approved" : campaign === "FAILED" ? "rejected" : campaign === "SUSPENDED" ? "suspended" : campaign ? "submitted" : "not_started";

// ---------------------------------------------------------------- the fees (EN125: Twilio Help Center, updated 2026-09-26)

export const A2P_FEES = {
  checkedOn: "2026-10-12",
  byType: {
    sole_proprietor: { oneTimeCents: 1950, monthlyCents: 200 },
    low_volume_standard: { oneTimeCents: 1950, monthlyCents: 150 },
    standard: { oneTimeCents: 6100, monthlyCents: 1000 },
  },
} as const satisfies { checkedOn: string; byType: Record<BrandType, { oneTimeCents: number; monthlyCents: number }> };

export const dollars = (cents: number) => (cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`);

/** The line the owner ticks before any step (the brief's words, with A2P_FEES for the brand type). */
export function feeLine(type: BrandType): string {
  const { oneTimeCents, monthlyCents } = A2P_FEES.byType[type];
  const once = dollars(oneTimeCents);
  return `Twilio charges our Twilio account ${once} once and ${dollars(monthlyCents)} a month for this registration. A rejected registration still costs the ${once}.`;
}

/** What the one-time figure is made of, and what is free (verify rows 42-50). */
export function feeNotes(type: BrandType): string[] {
  const brand = type === "standard" ? "$46 brand fee (it includes Twilio's secondary vetting)" : "$4.50 brand fee";
  return [
    `That is Twilio's ${brand} and its $15 campaign vetting fee. A rejected brand still costs its fee, and a rejected campaign its $15. Prices checked ${A2P_FEES.checkedOn}.`,
    ...(type === "low_volume_standard" ? ["The monthly figure is Twilio's Low Volume Mixed use case. A standard use case costs $10 a month."] : []),
    "The monthly fee starts when the campaign is approved.",
    "Up to three brand resubmissions are free. Editing and resubmitting a rejected campaign is free; deleting it and making a new one costs a new $15.",
    "This app never pays or marks up these fees: Twilio bills your Twilio account.",
  ];
}

// Twilio's published review times (verify row 37), never a promise.
export const TIMELINE = `Twilio's published review times (read ${A2P_FEES.checkedOn}): a brand takes a few minutes, or 7 or more business days when it is reviewed by hand; a campaign currently takes 10 to 15 days. These are Twilio's figures, not a promise.`;

// ---------------------------------------------------------------- the form

export const BUSINESS_TYPES = ["Partnership", "Corporation", "Co-operative", "Limited Liability Corporation", "Non-profit Corporation"] as const;
export const COMPANY_TYPES = ["private", "public", "non_profit", "government"] as const;
export const COMPANY_TYPE_WORDS: Record<(typeof COMPANY_TYPES)[number], string> = { private: "Private company", public: "Public company", non_profit: "Non-profit", government: "Government" };
// Standard brands pick their use case; a sole proprietor's and a Low Volume Standard's is set by its type (verify row 32).
export const USE_CASES = ["MIXED", "CUSTOMER_CARE", "ACCOUNT_NOTIFICATION", "DELIVERY_NOTIFICATION", "MARKETING", "2FA"] as const;
export const USE_CASE_WORDS: Record<(typeof USE_CASES)[number], string> = {
  MIXED: "Mixed (several kinds of texts)",
  CUSTOMER_CARE: "Customer care",
  ACCOUNT_NOTIFICATION: "Account notifications",
  DELIVERY_NOTIFICATION: "Delivery notifications",
  MARKETING: "Marketing",
  "2FA": "Sign-in codes",
};

// The use cases carriers never accept (research §2, EN126): refused before any fee, whether the owner declares one or the texts say it.
export const RESTRICTED = {
  credit_repair: { code: "30950", words: "credit repair", pattern: /\bcredit (repair|restoration|fix)\w*|\b(repair|fix|restore|boost|raise) (your |my |their )?credit\b/i },
  loan_marketing: { code: "30942", words: "loan marketing", pattern: /\b(payday loans?|cash advances?|loan offers?|get (a )?loan|pre-?approved for (a )?loan)\b/i },
  debt_reduction: { code: "30949", words: "debt reduction or consolidation", pattern: /\b(debt (relief|reduction|consolidation|settlement|forgiveness)|consolidate (your |their )?debts?)\b/i },
  debt_collection: { code: "30943", words: "third-party debt collection", pattern: /\b(collection agency|third[- ]party (debt )?collect\w*|collect\w* (debts? )?on behalf of)\b/i },
  lead_generation: { code: "30951", words: "third-party lead generation", pattern: /\b(third[- ]party leads?|sell\w*\b[^.]{0,40}\bleads\b|leads? (are |is )?(sold|shared) (to|with))\b/i },
  sex: { code: "30953", words: "adult content", pattern: /\b(adult content|escorts?|porn\w*)\b/i },
  hate: { code: "30954", words: "hate speech or violence", pattern: null },
  alcohol: { code: "30955", words: "alcohol", pattern: /\b(alcohol\w*|liquor|beer|wine)\b/i },
  firearms: { code: "30957", words: "firearms or explosives", pattern: /\b(firearms?|ammunition|explosives?)\b/i },
  tobacco: { code: "30958", words: "tobacco or vaping", pattern: /\b(tobacco|vape|vaping|e-?cig\w*|cigarettes?|cigars?)\b/i },
} as const;
export type Restricted = keyof typeof RESTRICTED;
const RESTRICTED_KEYS = Object.keys(RESTRICTED) as Restricted[];

const LIMITS = { description: [40, 4096], message_flow: [40, 2048], help_message: [20, 320], stop_message: [20, 320] } as const; // verify row 21
const SAMPLE = [20, 1024] as const;

const loose = (max: number) => z.string().max(max, `Use ${max.toLocaleString("en-US")} characters or fewer`).optional();
const yesNo = z.enum(["yes", "no"]).optional();

// What is stored (a2p_registrations.form): every field optional, so a half-filled form can be saved; generous caps, so the review can say
// what is too long. The full rules are formIssues'.
export const a2pDraftSchema = z.strictObject({
  has_ein: yesNo,
  brand_type: z.enum(BRAND_TYPES).optional(),
  legal_name: loose(255),
  ein: loose(40),
  ein_issued_on: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, "Use a date").optional(),
  business_type: z.enum(BUSINESS_TYPES).optional(),
  company_type: z.enum(COMPANY_TYPES).optional(),
  stock_ticker: loose(10),
  stock_exchange: loose(40),
  brand_contact_email: loose(254),
  industry: loose(100),
  street: loose(200),
  city: loose(100),
  region: loose(100),
  postal_code: loose(20),
  country: z.enum(["US", "CA"]).optional(),
  website: loose(2048),
  privacy_url: loose(2048),
  terms_url: loose(2048),
  rep_first_name: loose(100),
  rep_last_name: loose(100),
  rep_title: loose(100),
  rep_email: loose(254),
  rep_phone: loose(30),
  mobile: loose(30),
  use_case: z.enum(USE_CASES).optional(),
  direct_lending: yesNo,
  restricted: z.array(z.enum(RESTRICTED_KEYS as [Restricted, ...Restricted[]])).max(RESTRICTED_KEYS.length).optional(),
  description: loose(8192),
  message_flow: loose(4096),
  samples: z.array(z.string().max(2048, "Use 1,024 characters or fewer")).max(5, "Use 5 sample messages or fewer").optional(),
  help_message: loose(640),
  stop_message: loose(640),
  has_embedded_links: z.boolean().optional(),
  has_embedded_phone: z.boolean().optional(),
});
export type A2pDraft = z.infer<typeof a2pDraftSchema>;
export type A2pField = keyof A2pDraft;
export const A2P_FIELD_KEYS = Object.keys(a2pDraftSchema.shape) as A2pField[];

// The label of each field, in the words the form shows and the problems name.
export const A2P_LABELS: Record<A2pField, string> = {
  has_ein: "Does the business have an EIN?",
  brand_type: "Registration type",
  legal_name: "Legal business name",
  ein: "EIN",
  ein_issued_on: "Date the EIN was issued",
  business_type: "Business type",
  company_type: "Company type",
  stock_ticker: "Stock ticker",
  stock_exchange: "Stock exchange",
  brand_contact_email: "Brand contact email",
  industry: "Industry",
  street: "Street address",
  city: "City",
  region: "State or province",
  postal_code: "ZIP or postal code",
  country: "Country",
  website: "Website",
  privacy_url: "Privacy policy address",
  terms_url: "Terms and conditions address",
  rep_first_name: "Representative's first name",
  rep_last_name: "Representative's last name",
  rep_title: "Representative's job title",
  rep_email: "Representative's email",
  rep_phone: "Representative's phone",
  mobile: "Mobile number for Twilio's code",
  use_case: "Use case",
  direct_lending: "Does the business make loans of its own (direct lending)?",
  restricted: "Does the business text about any of these?",
  description: "Campaign description",
  message_flow: "How customers agree to texts (opt-in)",
  samples: "Sample messages",
  help_message: "Reply to HELP",
  stop_message: "Reply to STOP",
  has_embedded_links: "Texts include links",
  has_embedded_phone: "Texts include phone numbers",
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const isHttps = (text: string) => {
  try {
    const url = new URL(text);
    return url.protocol === "https:" && url.hostname.includes(".");
  } catch {
    return false;
  }
};
const DUNS = /^\d{2}-\d{3}-\d{4}$|duns|d-u-n-s/i;
const EIN = /^\d{2}-?\d{7}$/;
const PHONE = /^\+[1-9]\d{7,14}$/;
const NANP = /^\+1[2-9]\d{2}[2-9]\d{6}$/; // a US or Canadian number (Twilio's code goes to a US or Canadian mobile, verify row 28)
const blank = (text: string | undefined) => !text || text.trim() === "";

type Issue = { field: A2pField; words: string; code: string | null };

/** Every rule of the form itself: what each path needs, Twilio's limits and shapes (verify rows 19-28). */
export function formIssues(d: A2pDraft): Issue[] {
  const out: Issue[] = [];
  const add = (field: A2pField, words: string, code: string | null = null) => out.push({ field, words, code });
  const need = (field: A2pField, what = `Enter the ${A2P_LABELS[field].toLowerCase()}.`) => {
    const value = d[field];
    if (value === undefined || (typeof value === "string" && value.trim() === "")) add(field, what);
  };
  const length = (field: keyof typeof LIMITS) => {
    const [low, high] = LIMITS[field];
    const n = (d[field] ?? "").trim().length;
    if (n === 0) add(field, `Enter the ${A2P_LABELS[field].toLowerCase()}.`);
    else if (n < low || n > high) add(field, `The ${A2P_LABELS[field].toLowerCase()} needs ${low} to ${high.toLocaleString("en-US")} characters (it has ${n.toLocaleString("en-US")}).`);
  };
  const email = (field: A2pField) => {
    const value = d[field];
    if (typeof value === "string" && !blank(value) && !EMAIL.test(value.trim())) add(field, `Use a whole email address for the ${A2P_LABELS[field].toLowerCase()}, like ana@yourbusiness.com.`);
  };
  const https = (field: A2pField) => {
    const value = d[field];
    if (typeof value !== "string" || blank(value)) return need(field);
    if (!isHttps(value.trim())) add(field, `Use the full https address for the ${A2P_LABELS[field].toLowerCase()}, like https://yourbusiness.com.`);
  };

  if (!d.has_ein) add("has_ein", "Say whether the business has an EIN.");
  const sole = d.brand_type === "sole_proprietor";
  if (!d.brand_type) add("brand_type", "Choose the registration type.");
  else if (d.has_ein === "yes" && sole) {
    add("brand_type", "A business with an EIN registers as Low Volume Standard or Standard. Carriers reject a sole-proprietor registration from a business that has one.", "30915");
  } else if (d.has_ein === "no" && !sole) add("brand_type", "Without an EIN the business registers as a sole proprietor.");

  need("legal_name", sole ? "Enter the business's name, or your own name if it has none." : "Enter the legal business name exactly as it is on the IRS letter (CP-575 or 147C).");
  if (d.has_ein === "yes") {
    const ein = (d.ein ?? "").trim();
    if (!ein) add("ein", "Enter the EIN from the IRS letter (CP-575 or 147C).");
    else if (DUNS.test(ein)) add("ein", "That is a D-U-N-S number. Carriers take the EIN from the IRS letter (CP-575 or 147C), not a D-U-N-S number.");
    else if (!EIN.test(ein)) add("ein", "Use the 9-digit EIN from the IRS letter, like 12-3456789.");
    need("business_type", "Choose the business type.");
    need("company_type", "Choose the company type.");
    if (d.company_type === "public") {
      need("stock_ticker");
      need("stock_exchange");
      need("brand_contact_email", "Enter the brand contact email: a person there gets Twilio's verification email (public companies only).");
    }
  }
  if (sole) {
    const mobile = (d.mobile ?? "").trim();
    if (!mobile) add("mobile", "Enter a US or Canadian mobile number: Twilio texts it a code to confirm the registration.");
    else if (!NANP.test(mobile)) add("mobile", "Use a US or Canadian mobile number, like +13125550111.");
  } else if (d.brand_type === "standard") need("use_case", "Choose the use case.");
  need("industry");
  for (const field of ["street", "city", "region", "postal_code", "country"] as const) need(field);
  https("website");
  https("privacy_url");
  https("terms_url");
  for (const field of ["rep_first_name", "rep_last_name", "rep_title", "rep_email", "rep_phone"] as const) need(field);
  email("rep_email");
  email("brand_contact_email");
  if (!blank(d.rep_phone) && !PHONE.test(d.rep_phone!.trim())) add("rep_phone", "Use the phone number with its country code, like +13125550100.");
  if (!d.direct_lending) add("direct_lending", "Say whether the business makes loans of its own.");
  length("description");
  length("message_flow");
  const samples = (d.samples ?? []).map((s) => s.trim()).filter(Boolean);
  if (samples.length < 2 || samples.length > 5) add("samples", `Give 2 to 5 sample messages (there ${samples.length === 1 ? "is 1" : `are ${samples.length}`}).`);
  if (samples.some((s) => s.length < SAMPLE[0] || s.length > SAMPLE[1])) add("samples", "Each sample message needs 20 to 1,024 characters.");
  length("help_message");
  length("stop_message");
  if (d.has_embedded_links === undefined) add("has_embedded_links", "Say whether the texts include links.");
  if (d.has_embedded_phone === undefined) add("has_embedded_phone", "Say whether the texts include phone numbers.");
  return out;
}

/** The form as it is filed: every rule met, the EIN written NN-NNNNNNN (Twilio's format, verify row 23). */
export const a2pFormSchema = a2pDraftSchema
  .superRefine((d, ctx) => {
    for (const issue of formIssues(d)) ctx.addIssue({ code: "custom", path: [issue.field], message: issue.words });
  })
  .transform((d) => {
    const ein = d.has_ein === "yes" && d.ein ? d.ein.trim().replace(/^(\d{2})-?(\d{7})$/, "$1-$2") : d.ein;
    return { ...d, ...(ein !== undefined && { ein }) };
  });
export type A2pForm = z.output<typeof a2pFormSchema>;

// ---------------------------------------------------------------- the review before any fee

export type A2pProblem = { rule: string; code: string | null; words: string; fields: string[]; warning: boolean };
// A page of the business's site as safeGet read it: its text, null when it did not answer over https, or the address it redirects to.
export type SitePage = string | null | { movedTo: string };

// [A] free email domains (30971, a warning: a free address may pass when the business publishes it, EN126)
const FREE_MAIL = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "hotmail.com", "outlook.com", "live.com", "msn.com", "aol.com", "icloud.com", "me.com", "mac.com",
  "proton.me", "protonmail.com", "gmx.com", "mail.com", "yandex.com", "zohomail.com", "comcast.net", "att.net", "verizon.net", "sbcglobal.net",
]);
// [A] public link shorteners (30963)
const SHORTENERS = /(^|[\s("'])(https?:\/\/)?(www\.)?(bit\.ly|tinyurl\.com|t\.co|goo\.gl|ow\.ly|is\.gd|buff\.ly|rebrand\.ly|cutt\.ly|shorturl\.at|tiny\.cc|rb\.gy|t\.ly|bl\.ink)\//i;
const LINK = /\bhttps?:\/\/\S+|\b(www\.)?[a-z0-9-]+\.(com|net|org|io|co|us|biz|info|ly|gl|at|cc|gy)\/\S*/i;
const PHONE_IN_TEXT = /\+1\d{10}\b|\(?\b\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/;
const STOP = /\bstop\b/i;
// Flakes-2 round 2 (C386, EN610): the email starts only where a run starts, so a long run with no "@" is read once, not once per character.
// Only ever tested, so its first match, the only one that counts, is the old pattern's.
export const CONTACT = new RegExp(`(?<![^\\s@])${EMAIL.source.slice(1, -1)}|${PHONE_IN_TEXT.source}`, "i");
const NEGATION = /\b(not|never|no|don't|won't|will not)\b/i;
const sentences = (text: string) => text.split(/(?<=[.!?])\s+/);
const norm = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();
const mentions = (text: string, name: string) => norm(text).includes(norm(name));

/**
 * Every failed rule in words, each with the carrier code it prevents: the form's own rules first, then what carriers reject (verify
 * section D and EN126). A warning never blocks; anything else does, so nothing costs money until it is fixed. `site` is what safeGet read
 * of the website and the privacy policy.
 */
export function reviewA2p(d: A2pDraft, site: { home: SitePage; privacy: SitePage }, now: Date = new Date()): A2pProblem[] {
  const out: A2pProblem[] = formIssues(d).map((i) => ({ rule: "form", code: i.code, words: i.words, fields: [i.field], warning: false }));
  const add = (rule: string, code: string | null, fields: A2pField[], words: string, warning = false) => out.push({ rule, code, words, fields, warning });
  const name = (d.legal_name ?? "").trim();
  const samples = (d.samples ?? []).map((s) => s.trim()).filter(Boolean);
  const texts: [A2pField, string][] = [
    ["description", d.description ?? ""],
    ["message_flow", d.message_flow ?? ""],
    ...samples.map((s): [A2pField, string] => ["samples", s]),
    ["help_message", d.help_message ?? ""],
    ["stop_message", d.stop_message ?? ""],
  ];

  // a prefilled placeholder still in a text (review M5): the owner states what really happens
  for (const [field, value] of Object.entries(d) as [A2pField, unknown][]) {
    const held = (Array.isArray(value) ? value : [value]).some((v) => typeof v === "string" && PLACEHOLDER_MARK.test(v));
    if (held) add("placeholder", null, [field], `Replace the part in brackets that starts "[Describe" in the ${A2P_LABELS[field].toLowerCase()} with what really happens: carriers check it.`);
  }
  // a new EIN (EN126: 30 to 90 days to reach the tax databases carriers check)
  if (d.has_ein === "yes" && d.ein_issued_on && now.getTime() - Date.parse(d.ein_issued_on) < 90 * 86_400_000) {
    add("ein_new", null, ["ein_issued_on"], "This EIN is new. Twilio says a new EIN can take 30 to 90 days to show up in the tax databases carriers check, so the brand may fail until it does. If it fails on the tax ID, wait a few weeks before resubmitting.", true);
  }
  // free email (30971, a warning)
  for (const field of ["rep_email", "brand_contact_email"] as const) {
    const domain = (d[field] ?? "").trim().toLowerCase().split("@")[1];
    if (domain && FREE_MAIL.has(domain)) {
      add("free_mail", "30971", [field], `The ${A2P_LABELS[field].toLowerCase()} is a free email address. Carriers prefer an address on the business's own domain; a free one passes only when the business's website shows it.`, true);
    }
  }
  // the website and the privacy policy answer over https (30891, 30908), and the policy never shares mobile numbers (30932)
  const page = (field: "website" | "privacy_url", read: SitePage, code: string) => {
    const url = (d[field] ?? "").trim();
    if (!url || !isHttps(url)) return null;
    if (read === null) add("site", code, [field], `The ${A2P_LABELS[field].toLowerCase()} ${url} did not answer over https. Carriers check it, so a page that does not load is rejected.`);
    else if (typeof read === "object") add("site", code, [field], `The ${A2P_LABELS[field].toLowerCase()} ${url} sends visitors on to ${read.movedTo}. Use the final address.`);
    return typeof read === "string" ? read : null;
  };
  page("website", site.home, "30891");
  const policy = page("privacy_url", site.privacy, "30908");
  if (policy !== null) {
    const shares = sentences(policy).some((s) => /\b(share|sell|sold|disclos|rent|transfer)\w*/i.test(s) && /\b(third[- ]part(y|ies)|partners|affiliates)\b/i.test(s) && !NEGATION.test(s));
    const promises = sentences(policy).some((s) => /\b(mobile|phone|sms|text)/i.test(s) && NEGATION.test(s) && /\b(share|sold|sell|disclos)\w*/i.test(s));
    if (shares || !promises) {
      add("privacy_sharing", "30932", ["privacy_url"], shares
        ? "The privacy policy allows sharing information with third parties. Say that mobile numbers and text consent are never shared or sold, and remove the sharing wording."
        : "The privacy policy must say that mobile numbers and text consent are not shared with third parties or affiliates for marketing.");
    }
  }
  // the opt-in wording: frequency, the rates line and STOP (30924); HELP is its own reply (30890, EN126)
  const flow = d.message_flow ?? "";
  if (flow.trim()) {
    const missing = [
      /\b(frequency|varies|per (day|week|month)|a (day|week|month))\b/i.test(flow) ? null : "how often texts come (for example \"Message frequency varies\")",
      /\b(msg|message)s?\s*(&|and)\s*data rates may apply\b/i.test(flow) ? null : "\"Message and data rates may apply\"",
      STOP.test(flow) ? null : "how to stop (\"Reply STOP to opt out\")",
    ].filter((x): x is string => x !== null);
    if (missing.length) add("opt_in_wording", "30924", ["message_flow"], `The opt-in wording must show ${missing.join(", ")}.`);
  }
  const help = d.help_message ?? "";
  if (help.trim() && (!name || !mentions(help, name) || !CONTACT.test(help))) {
    add("help_reply", "30890", ["help_message"], "The reply to HELP must name the business and give a phone number or an email address.");
  }
  const stop = d.stop_message ?? "";
  if (stop.trim() && name && !mentions(stop, name)) add("stop_reply", "30887", ["stop_message"], "The reply to STOP must name the business.");
  // samples: the business named in each, opt-out text in one, no placeholder left (30893)
  if (samples.length) {
    if (name && samples.some((s) => !mentions(s, name))) add("samples_name", "30893", ["samples"], `Every sample message must name the business (${name}).`);
    if (!samples.some((s) => STOP.test(s))) add("samples_stop", "30893", ["samples"], "At least one sample message must say how to stop, like \"Reply STOP to opt out\".");
    if (samples.some((s) => /\{\{|\}\}/.test(s))) add("samples_placeholder", "30893", ["samples"], "Write sample messages as a customer gets them: put the parts that change in brackets, like [first name].");
  }
  // links: no public shortener (30963), never http (30964); both are also 30892
  const linked = texts.filter(([, t]) => LINK.test(t));
  const short = texts.filter(([, t]) => SHORTENERS.test(t));
  const plain = texts.filter(([, t]) => /\bhttp:\/\//i.test(t));
  const where = (list: [A2pField, string][]) => [...new Set(list.map(([f]) => f))];
  if (short.length) {
    add("links", "30892", where(short), "Do not use a public link shortener. Use the full address or a short domain of the business's own.");
    add("links", "30963", where(short), "Carriers reject campaigns with public shortened links, such as bit.ly.");
  }
  if (plain.length) {
    add("links", "30892", where(plain), "Every link must start with https://.");
    add("links", "30964", where(plain), "Carriers reject campaigns with http:// links: use working https addresses everywhere.");
  }
  // the boxes match the samples
  const sampleLinks = samples.some((s) => LINK.test(s));
  const samplePhones = samples.some((s) => PHONE_IN_TEXT.test(s));
  if (d.has_embedded_links === false && sampleLinks) add("links_box", null, ["has_embedded_links"], "The sample messages have links: tick \"Texts include links\".");
  if (d.has_embedded_links === true && samples.length && !sampleLinks && !linked.length) add("links_box", null, ["has_embedded_links", "samples"], "\"Texts include links\" is ticked, so put a link in a sample message, or untick it.");
  if (d.has_embedded_phone === false && samplePhones) add("phone_box", null, ["has_embedded_phone"], "The sample messages have phone numbers: tick \"Texts include phone numbers\".");
  if (d.has_embedded_phone === true && samples.length && !samplePhones) add("phone_box", "30889", ["has_embedded_phone", "samples"], "\"Texts include phone numbers\" is ticked, so put a phone number in a sample message, or untick it.");
  // description, opt-in flow and samples are each written for their own purpose (30911)
  const parts = [d.description ?? "", flow, ...samples].map(norm).filter(Boolean);
  if (new Set(parts).size < parts.length) add("copies", "30911", ["description", "message_flow", "samples"], "The description, the opt-in wording and each sample message must be written separately, not copied from each other.");
  // a direct lender says so (30895)
  if (d.direct_lending === "yes" && !/\bdirect lending\b/i.test(d.description ?? "")) add("lending", "30895", ["description", "direct_lending"], "A business that makes its own loans must say \"Direct Lending\" in the campaign description.");
  // the content-class gate: never accepted by carriers, and none of these can be resubmitted
  const said = texts.map(([, t]) => t).join("\n");
  for (const key of RESTRICTED_KEYS) {
    const { code, words, pattern } = RESTRICTED[key];
    const hit = pattern ? pattern.exec(said)?.[0] : undefined;
    if (!(d.restricted ?? []).includes(key) && !hit) continue;
    add("content_class", code, hit ? ["description", "samples"] : ["restricted"],
      `Carriers never accept ${words} texts, and a rejected registration still costs the fee, so this cannot be filed.${hit ? ` The texts mention "${hit}": if that is not what the business does, change the wording.` : ""}`);
  }
  return out;
}

// ---------------------------------------------------------------- rejection codes (verify section D, in our words)

export type A2pCode = { meaning: string; fix: string; fields: A2pField[]; resubmittable: boolean };
const TEXT_FIELDS: A2pField[] = ["description", "message_flow", "samples", "help_message", "stop_message"];
const NOT_ALLOWED = (what: string, extra = ""): A2pCode => ({ meaning: `Carriers do not allow ${what} texts.`, fix: `Not allowed, and it cannot be resubmitted.${extra}`, fields: [], resubmittable: false });
const NEW_15 = "Fix the brand first (this can mean deleting the campaign and paying a new $15 vetting fee).";

export const A2P_CODES: Record<string, A2pCode> = {
  "30886": { meaning: "The campaign description is unclear.", fix: "Say who sends the texts, who gets them and why, and match the samples.", fields: ["description"], resubmittable: true },
  "30887": { meaning: "How to stop texts is not shown clearly.", fix: "Describe how to stop in the opt-in wording, and name the business in the reply to STOP.", fields: ["message_flow", "stop_message"], resubmittable: true },
  "30888": { meaning: "Age-restricted content has no real age check.", fix: "Add an age check (a full date of birth or an age verifier) and describe it in the opt-in wording.", fields: ["message_flow"], resubmittable: true },
  "30889": { meaning: "The campaign says texts include phone numbers, but no sample has one.", fix: "Put a phone number in a sample message, or untick \"Texts include phone numbers\".", fields: ["samples", "has_embedded_phone"], resubmittable: true },
  "30890": { meaning: "The reply to HELP is too thin.", fix: "Name the business and give a phone number or an email address in the reply to HELP.", fields: ["help_message"], resubmittable: true },
  "30891": { meaning: "Carriers could not check the website.", fix: "Give a working public website, and the direct address of the page where people opt in.", fields: ["website", "message_flow"], resubmittable: true },
  "30892": { meaning: "A sample has a shortened or an unsecured link.", fix: "Use the full address or the business's own short domain, always with https://.", fields: ["samples"], resubmittable: true },
  "30893": { meaning: "The samples do not match the use case.", fix: "Write real, specific samples that name the business, carry opt-out text, and put the parts that change in brackets.", fields: ["samples"], resubmittable: true },
  "30895": { meaning: "Direct lending was not declared.", fix: "If the business lends, say \"Direct Lending\" in the description and answer the lending question yes.", fields: ["description", "direct_lending"], resubmittable: true },
  "30907": { meaning: "The website does not match the brand, the purpose or the samples.", fix: "Use the live site of the business named in the brand, and make the site, description, opt-in and samples agree.", fields: ["website", "description", "message_flow", "samples"], resubmittable: true },
  "30908": { meaning: "The privacy policy is missing or not compliant.", fix: "Link one public privacy policy that says mobile data is not shared for marketing.", fields: ["privacy_url", "message_flow"], resubmittable: true },
  "30909": { meaning: "The opt-in description is incomplete or cannot be checked.", fix: "Describe every way people opt in, start to finish, with the website, privacy and terms links; add public screenshots if it is behind a login.", fields: ["message_flow"], resubmittable: true },
  "30910": { meaning: "The campaign is not in English.", fix: "Write every field in English, and add a translation of pages in another language.", fields: TEXT_FIELDS, resubmittable: true },
  "30911": { meaning: "The same text is reused across fields.", fix: "Write the description, the opt-in wording and each sample separately, each for its own purpose.", fields: ["description", "message_flow", "samples"], resubmittable: true },
  "30912": { meaning: "It looks like personal texting, not a business sending.", fix: "Describe the business and the system that sends the texts.", fields: ["description", "message_flow", "samples"], resubmittable: true },
  "30913": { meaning: "Marketing and informational consent are combined.", fix: "Ask for marketing consent separately, with its own unticked box.", fields: ["message_flow"], resubmittable: true },
  "30914": { meaning: "The sole-proprietor campaign's name differs from the registered name.", fix: `Use the registered name. ${NEW_15}`, fields: ["description", "legal_name"], resubmittable: true },
  "30915": { meaning: "It was registered as a sole proprietor, but it is a legal entity.", fix: "Register a new brand of the right type, Standard or Low Volume Standard, with the EIN. A true sole proprietor resubmits with their own name.", fields: ["brand_type"], resubmittable: false },
  "30916": { meaning: "Lead generation and lead follow-up are mixed up.", fix: "Pick the use case that matches the texts, and make the description and samples agree.", fields: ["use_case", "description", "samples"], resubmittable: true },
  "30917": { meaning: "One way people opt in is not fully described.", fix: "Describe each way fully: where it happens, the exact wording, and what the person does.", fields: ["message_flow"], resubmittable: true },
  "30918": { meaning: "The business name differs from the legal name.", fix: `Use the exact name on the CP-575 or 147C letter, and add any trade name to the brand. ${NEW_15}`, fields: ["legal_name", "samples"], resubmittable: true },
  "30919": { meaning: "The website lacks details about the business or its texts.", fix: "Show the business name, how to reach it, what it sells, what texts it sends and how people opt in.", fields: ["website", "message_flow"], resubmittable: true },
  "30920": { meaning: "The website is only a form.", fix: "Give the business's main website, not a lead form.", fields: ["website"], resubmittable: true },
  "30921": { meaning: "The website needs a login.", fix: "Give a public address, or hosted screenshots or a video of the opt-in.", fields: ["website", "message_flow"], resubmittable: true },
  "30922": { meaning: "The website could not be verified.", fix: "Use a live, public site that matches the brand name and the opt-in, and link the opt-in page.", fields: ["website", "message_flow"], resubmittable: true },
  "30923": { meaning: "Agreeing to texts is required to use the service.", fix: "Make text consent optional, unticked and separate from the terms.", fields: ["message_flow"], resubmittable: true },
  "30924": { meaning: "The consent wording is missing or weak.", fix: "Show the kind of texts, how often, \"Message and data rates may apply\" and how to stop, with a screenshot or the page's address.", fields: ["message_flow"], resubmittable: true },
  "30925": { meaning: "The consent box is ticked in advance.", fix: "Use a separate box that starts unticked, apart from accepting the terms.", fields: ["message_flow"], resubmittable: true },
  "30932": { meaning: "The privacy policy allows sharing mobile data, or never says it does not.", fix: "Say mobile numbers and consent are not shared or sold, remove any sharing wording, and link the policy.", fields: ["privacy_url", "message_flow"], resubmittable: true },
  "30942": NOT_ALLOWED("loan marketing", " Texts to the business's own borrowers may fit another use case."),
  "30943": NOT_ALLOWED("third-party debt collection", " A creditor texting its own customers may fit another use case."),
  "30944": NOT_ALLOWED("gambling or betting"),
  "30945": NOT_ALLOWED("sweepstakes or contest"),
  "30946": NOT_ALLOWED("stock alert"),
  "30947": NOT_ALLOWED("cryptocurrency"),
  "30948": NOT_ALLOWED("high-risk investment"),
  "30949": NOT_ALLOWED("debt reduction or consolidation", " A creditor texting its own customers may fit another use case."),
  "30950": NOT_ALLOWED("credit repair"),
  "30951": NOT_ALLOWED("third-party lead generation"),
  "30952": NOT_ALLOWED("this kind of", " Ask a lawyer whether the business can be set up differently."),
  "30953": NOT_ALLOWED("adult content"),
  "30954": NOT_ALLOWED("hate speech or violence"),
  "30955": NOT_ALLOWED("alcohol promotion", " A licensed alcohol business needs a 21+ age check on a new registration."),
  "30956": NOT_ALLOWED("alcohol", " Build a 21+ age check first, then register a new campaign."),
  "30957": NOT_ALLOWED("firearms or explosives"),
  "30958": NOT_ALLOWED("tobacco or vaping"),
  "30959": NOT_ALLOWED("fraudulent or misleading", " Keep the business details accurate."),
  "30960": NOT_ALLOWED("phishing-like", " Twilio may also act on the account."),
  "30961": { meaning: "The website's domain has a poor reputation.", fix: "Clean up the domain first, then register again with a clean domain. This campaign cannot be resubmitted.", fields: [], resubmittable: false },
  "30962": NOT_ALLOWED("deceptive marketing", " Every claim must be true."),
  "30963": { meaning: "The campaign uses a public link shortener.", fix: "Use full addresses or the business's own short domain.", fields: ["samples", "description"], resubmittable: true },
  "30964": { meaning: "The campaign has an http:// link.", fix: "Use working https addresses everywhere.", fields: ["samples", "description", "message_flow"], resubmittable: true },
  "30971": { meaning: "The business contact email could not be verified.", fix: "Use an address on the business's own domain, or one the business's website shows.", fields: ["rep_email", "brand_contact_email"], resubmittable: true },
  "30972": { meaning: "The contact is not a verified representative.", fix: "Use an officer or employee with an email on the business's domain.", fields: ["rep_first_name", "rep_last_name", "rep_email"], resubmittable: true },
  // outside the research list, met on Twilio's pages (verify section D): not resubmittable
  "30883": NOT_ALLOWED("this content"),
  "30884": NOT_ALLOWED("spam or phishing"),
  "30885": NOT_ALLOWED("high-risk"),
  "30940": NOT_ALLOWED("cannabis or CBD"),
  "30941": NOT_ALLOWED("prescription drug"),
};

export const errorPage = (code: string) => `https://www.twilio.com/docs/api/errors/${code}`;

/** A code's meaning and fix in our words; an unknown code is "Twilio code <n>" with Twilio's page (reopenFields gives it the step's fields). */
export function codeInfo(code: string): A2pCode & { link: string } {
  const known = A2P_CODES[code];
  if (known) return { ...known, link: errorPage(code) };
  return { meaning: `Twilio code ${code}`, fix: "Read Twilio's page for this code, fix what it names, then resubmit.", fields: [], resubmittable: true, link: errorPage(code) };
}

// The fields each Console step files (review I1): a rejection with no code, or a code we do not know, reopens the rejected step's own.
export const BRAND_FIELDS: A2pField[] = [
  "legal_name", "ein", "ein_issued_on", "business_type", "company_type", "stock_ticker", "stock_exchange", "brand_contact_email", "industry", "website",
  "street", "city", "region", "postal_code", "country", "rep_first_name", "rep_last_name", "rep_title", "rep_email", "rep_phone", "mobile",
];
export const CAMPAIGN_FIELDS: A2pField[] = [
  ...TEXT_FIELDS, "use_case", "privacy_url", "terms_url", "website", "has_embedded_links", "has_embedded_phone", "direct_lending", "restricted",
];
// A change to either is a new registration with its own fees (30915: a new brand type, not an edit), never a resubmission.
const NEVER_REOPENED = new Set<A2pField>(["has_ein", "brand_type"]);

/**
 * The fields "Fix and resubmit" reopens: those the codes name, plus the rejected step's own fields when there is no code or one we do not
 * know; never the EIN question or the registration type; none when any code cannot be resubmitted.
 */
export function reopenFields(codes: string[], step?: "brand" | "campaign"): A2pField[] {
  const infos = codes.map(codeInfo);
  if (infos.some((i) => !i.resubmittable)) return [];
  const unknown = codes.length === 0 || codes.some((code) => !A2P_CODES[code]);
  const own = unknown && step ? (step === "brand" ? BRAND_FIELDS : CAMPAIGN_FIELDS) : [];
  return [...new Set([...infos.flatMap((i) => i.fields), ...own])].filter((field) => !NEVER_REOPENED.has(field));
}

// ---------------------------------------------------------------- prefill from what Trifecta holds

// A template value as a customer reads it: the business's own name, any other value in brackets (Twilio's way, 30893's fix).
const BRACKETS: Record<string, string> = {
  "contact.first_name": "[first name]",
  "appointment.when": "[date and time]",
  "appointment.video": "Google Meet: [link]", // Task R5c-3
  "business.booking_link": "[booking link]",
  "business.review_link": "[review link]",
  "review.link": "[review link]",
  "invoice.pay_link": "[payment link]",
  "unsubscribe.link": "[unsubscribe link]",
};

// The marked part of a prefilled text the owner must replace; the review blocks the filing while any text still holds one.
const PLACEHOLDER = "[Describe where customers give their mobile number and the unticked box they tick, with its page address.]";
const PLACEHOLDER_MARK = /\[(Describe|Replace) [^\]]*\]/;

export type PrefillFacts = { name: string; address: string | null; phone: string | null; email: string | null; bodies: string[] };

/** The form filled with what Trifecta holds; every question the owner must answer is left open, and nothing is submitted unseen. */
export function prefillFrom({ name, address, phone, email, bodies }: PrefillFacts): A2pDraft {
  const asRead = (body: string) => {
    let text = body.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (_m, key: string) => (key === "business.name" ? name : (BRACKETS[key] ?? `[${key.split(".").pop()!.replace(/_/g, " ")}]`)));
    if (!mentions(text, name)) text = `${name}: ${text}`;
    if (!STOP.test(text)) text = `${text.trim()} Reply STOP to opt out.`;
    return text.slice(0, SAMPLE[1]);
  };
  const samples = [...new Set(bodies.map(asRead))].filter((s) => s.length >= SAMPLE[0]).slice(0, 5);
  for (const fallback of [`${name}: your appointment is confirmed for [date and time]. Reply STOP to opt out.`, `${name}: thanks for reaching out. We will call you back today about your request.`]) {
    if (samples.length < 2) samples.push(fallback);
  }
  const parts = /^(.*?),\s*([^,]+),\s*([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?|[A-Za-z]\d[A-Za-z] ?\d[A-Za-z]\d)$/.exec((address ?? "").trim());
  const contact = phone ? `call ${phone}` : email ? `email ${email}` : "reply to this text";
  return {
    legal_name: name,
    ...(parts ? { street: parts[1], city: parts[2], region: parts[3]!.toUpperCase(), postal_code: parts[4] } : address ? { street: address } : {}),
    country: "US",
    ...(email && { rep_email: email }),
    ...(phone && PHONE.test(phone) && { rep_phone: phone }),
    description: `${name} texts customers who gave us their number and asked to hear from us: replies to their questions, appointment confirmations and reminders, and follow-ups on their requests.`,
    // review M5: where and how people agree is the owner's to state; carriers check it (30909, 30924), so it starts as a marked placeholder
    message_flow: `${PLACEHOLDER} Suggested wording for the box: "${name} may text me about my request. Message frequency varies. Message and data rates may apply. Reply STOP to opt out, HELP for help."`,
    samples,
    help_message: `${name}: for help, ${contact}. Reply STOP to opt out.`,
    stop_message: `${name}: you will not get any more texts from us. Reply START to get them again.`,
    has_embedded_links: samples.some((s) => LINK.test(s)),
    has_embedded_phone: samples.some((s) => PHONE_IN_TEXT.test(s)),
  };
}

/** prefillFrom with the client's first location and the texts of its published workflows. `me`: the member filling the form in. */
export async function prefillA2p(db: ScopedDb, me: { name: string; email: string | null }): Promise<A2pDraft> {
  const [location, workflows] = await Promise.all([
    db.select("locations", "address, phone").order("id").limit(1).maybeSingle(),
    db.select("workflows", "current_version_id").is("deleted_at", null).not("current_version_id", "is", null).limit(100),
  ]);
  if (location.error || workflows.error) throw new Error("could not read the client's details");
  const ids = ((workflows.data ?? []) as { current_version_id: number }[]).map((w) => w.current_version_id);
  const bodies: string[] = [];
  if (ids.length) {
    const versions = await db.select("workflow_versions", "definition").in("id", ids);
    if (versions.error) throw new Error("could not read the client's details");
    // every send_sms body, anywhere in the definition (nested paths included); bounded by the 100 versions read
    const walk = (value: unknown, depth: number): void => {
      if (depth > 20 || bodies.length >= 20 || typeof value !== "object" || value === null) return;
      const node = value as { kind?: unknown; params?: { body?: unknown } };
      if (node.kind === "send_sms" && typeof node.params?.body === "string") bodies.push(node.params.body);
      for (const child of Object.values(value)) walk(child, depth + 1);
    };
    for (const v of (versions.data ?? []) as { definition: unknown }[]) walk(v.definition, 0);
  }
  const loc = location.data as { address: string | null; phone: string | null } | null;
  return prefillFrom({ name: me.name, address: loc?.address ?? null, phone: loc?.phone ?? null, email: me.email, bodies });
}

// ---------------------------------------------------------------- the guided steps (EN123)

// [A] Twilio Console pages for each step, as the Console names them (verify rows 2, 3, 6, 7 name the pages; the addresses were not on the
// verify list): re-check them before each release.
export const CONSOLE_PAGES: Record<A2pStep, string> = {
  profile: "https://console.twilio.com/us1/develop/sms/regulatory-compliance/onboarding",
  brand: "https://console.twilio.com/us1/develop/sms/regulatory-compliance/onboarding",
  service_link: "https://console.twilio.com/us1/develop/sms/services",
  campaign: "https://console.twilio.com/us1/develop/sms/regulatory-compliance/campaigns",
};
export const STEP_WORDS: Record<A2pStep, { name: string; sid: string }> = {
  profile: { name: "the business profile", sid: "Customer profile SID (starts with BU)" },
  brand: { name: "the brand", sid: "Brand SID (starts with BN)" },
  service_link: { name: "the Messaging Service", sid: "Messaging Service SID (starts with MG)" },
  campaign: { name: "the campaign", sid: "Campaign SID (starts with QE)" },
};
export type StepGuide = { title: string; link: string; does: string[]; values: { label: string; value: string }[] };

/** What the owner does in the Console for one step, with each value from the form to copy (empty values left out). */
export function stepGuide(step: A2pStep, d: A2pDraft, ctx: { clientId: number; serviceName: string; serviceSid: string | null; resubmit?: boolean }): StepGuide {
  const sole = d.brand_type === "sole_proprietor";
  const yes = (v: boolean | string | undefined) => (v === true || v === "yes" ? "Yes" : v === false || v === "no" ? "No" : "");
  const pick = (fields: A2pField[]) => fields.map((f) => ({ label: A2P_LABELS[f], value: String(d[f] ?? "").trim() }));
  const keep = (values: { label: string; value: string }[]) => values.filter((v) => v.value !== "");
  const title = `Do this in your Twilio Console: ${STEP_WORDS[step].name}`;
  const link = CONSOLE_PAGES[step];
  if (step === "profile") {
    return {
      title,
      link,
      does: [
        sole ? "Open Messaging, then Regulatory Compliance, then Onboarding, and make the Starter profile." : "Open Messaging, then Regulatory Compliance, then Onboarding, and make the customer profile.",
        "Copy each value below into the field of the same name.",
        "Twilio may take 72 hours or more to approve the profile; you can go on to the brand meanwhile.",
        "The profile's page shows its SID, starting with BU. Paste it below and press I did this.",
      ],
      values: keep([
        ...pick(["legal_name"]),
        ...(sole ? [] : [...pick(["ein"]), { label: A2P_LABELS.business_type, value: d.business_type ?? "" }, { label: A2P_LABELS.company_type, value: d.company_type ? COMPANY_TYPE_WORDS[d.company_type] : "" }]),
        ...pick(["stock_ticker", "stock_exchange", "industry", "website", "street", "city", "region", "postal_code", "country"]),
        ...pick(["rep_first_name", "rep_last_name", "rep_title", "rep_email", "rep_phone"]),
      ]),
    };
  }
  if (step === "brand") {
    return {
      title,
      link,
      does: [
        `On the same Onboarding page, register the brand as ${BRAND_TYPE_WORDS[d.brand_type ?? "low_volume_standard"]}.`,
        ...(sole
          ? [
              "Twilio texts a code to the mobile number below. Reply YES within 24 hours; the whole check must be finished within 30 days.",
              "That mobile can be used for at most three sole-proprietor brands ever, and it cannot be a Twilio number.",
            ]
          : []),
        ...(ctx.resubmit ? ["Fix the brand in the Console and resubmit it: up to three brand resubmissions are free."] : []),
        "The brand's page shows its SID, starting with BN. Paste it below and press I did this.",
      ],
      values: keep([{ label: A2P_LABELS.brand_type, value: d.brand_type ? BRAND_TYPE_WORDS[d.brand_type] : "" }, ...pick(["legal_name", "ein", "brand_contact_email", "mobile"])]),
    };
  }
  if (step === "service_link") {
    return {
      title,
      link,
      does: [
        "Your texts go out through the Messaging Service this app made in your Twilio account. When you make the campaign, choose this service.",
        sole ? "A sole-proprietor registration texts from exactly one number: the service must hold exactly one." : "The service must hold at least one of your numbers before the campaign is made.",
        "Paste the service's SID below to confirm, and press I did this.",
      ],
      values: keep([
        { label: "Messaging Service name", value: ctx.serviceName },
        { label: "Messaging Service SID", value: ctx.serviceSid ?? "" },
      ]),
    };
  }
  const samples = (d.samples ?? []).map((s, i) => ({ label: `Sample message ${i + 1}`, value: s }));
  return {
    title,
    link,
    does: [
      "Open Messaging, then Regulatory Compliance, then Campaigns, and make the campaign on the Messaging Service above.",
      ctx.resubmit
        ? "Edit the rejected campaign with the values below and resubmit it. Editing is free; deleting it and making a new one costs a new $15."
        : "Copy each value below into the field of the same name.",
      "The campaign's page shows its SID, starting with QE. Paste it below and press I did this.",
    ],
    values: keep([
      { label: A2P_LABELS.use_case, value: sole ? "Sole proprietor" : d.brand_type === "low_volume_standard" ? "Low volume mixed" : d.use_case ? USE_CASE_WORDS[d.use_case] : "" },
      ...pick(["description", "message_flow"]),
      ...samples,
      ...pick(["help_message", "stop_message", "privacy_url", "terms_url"]),
      { label: A2P_LABELS.has_embedded_links, value: yes(d.has_embedded_links) },
      { label: A2P_LABELS.has_embedded_phone, value: yes(d.has_embedded_phone) },
      { label: "Direct lending", value: yes(d.direct_lending) },
    ]),
  };
}
