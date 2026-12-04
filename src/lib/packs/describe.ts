import type { PackDefinition } from "@/lib/packs/schema";
import { humanize } from "@/lib/format";
import { usdExact } from "@/lib/proposals/offer";
import type { SegmentFilter } from "@/lib/segments/schema";

const BUILT_IN: Record<string, string> = { email: "Email", phone: "Phone", source: "Source", tags: "Tags", created_at: "Created", score: "Score" };
const days = (n: unknown) => `${n} ${n === 1 ? "day" : "days"}`;

// A pack's saved filter as a raw summary. `customLabels` maps a custom field key to its label, so
// "custom.membership_renewal_date" reads as "Plan renewal date". A field the pack does not label stays as stored.
// The pack page shows segmentSentence, and this only for a filter that has no sentence.
export function describeFilter(filter: SegmentFilter, customLabels: ReadonlyMap<string, string>): string {
  if (filter.all.length === 0) return "Every contact";
  return filter.all
    .map(({ field, op, value }) => {
      const name = field.startsWith("custom.") ? (customLabels.get(field.slice("custom.".length)) ?? field) : (BUILT_IN[field] ?? field);
      switch (op) {
        case "eq": return `${name} is ${value}`;
        case "neq": return `${name} is not ${value}`;
        case "contains": return `${name} include ${value}`; // only valid for tags
        case "gte": return `${name} is at least ${value}`;
        case "lte": return `${name} is at most ${value}`;
        case "older_than_days": return `${name} is older than ${days(value)}`;
        case "newer_than_days": return `${name} is newer than ${days(value)}`;
        case "is_empty": return `${name} is empty`;
        case "not_empty": return `${name} is filled in`; // the exact negation of is_empty (contacts_in_segment)
      }
    })
    .join(" and ");
}

type PackField = PackDefinition["fields"][number];
const SENTENCE_NAMES: Record<string, string> = { email: "Email", phone: "Phone", source: "Source", tags: "Tags", created_at: "Date added" };

// A saved list as one sentence ("Contacts whose Lead source is Referral"), worded from what contacts_in_segment (the segments migration)
// really matches: a missing value never matches eq, neq, gte, lte or a day count; tags and multi-select eq mean "include"; older_than_days
// n is "< today - n", newer_than_days n is ">= today - n"; money is stored in cents. null when a condition has no wording that is exact: a
// field the pack does not define, neq on a multi-select (it also matches a saved empty list), created_at compared to a value (a timestamp,
// not a day), or gte/lte on anything but a number, money or date (text compares letter by letter). The caller then shows describeFilter.
// A field's name inside a sentence (review M-5): "Plan renewal date" reads "plan renewal date"; a name that starts with a capitalised
// word such as "HVAC system" stays as it is.
const inSentence = (name: string) => (/^[A-Z][A-Z0-9]/.test(name) ? name : name.charAt(0).toLowerCase() + name.slice(1));

export function segmentSentence(filter: SegmentFilter, contactFields: readonly Pick<PackField, "key" | "label" | "type">[]): string | null {
  if (filter.all.length === 0) return "Every contact";
  const fields = new Map(contactFields.map((f) => [f.key, f]));
  const parts: string[] = [];
  const added: string[] = []; // review M-5: the date added reads as when they were added ("added in the last 7 days")
  for (const { field, op, value } of filter.all) {
    const custom = field.startsWith("custom.") ? fields.get(field.slice("custom.".length)) : undefined;
    const name = custom?.label ?? SENTENCE_NAMES[field];
    if (name === undefined) return null;
    const list = field === "tags" || custom?.type === "multi-select";
    if (field === "created_at" && (op === "eq" || op === "neq" || op === "gte" || op === "lte")) return null;
    if ((op === "gte" || op === "lte") && !(custom?.type === "number" || custom?.type === "money" || custom?.type === "date")) return null;
    const shown =
      custom?.type === "boolean" ? (value === true || value === "true" ? "Yes" : "No") : custom?.type === "money" ? usdExact(Number(value)) : field === "tags" ? humanize(String(value)) : String(value);
    if (field === "created_at" && (op === "newer_than_days" || op === "older_than_days")) {
      added.push(op === "newer_than_days" ? `added in the last ${days(value)}` : `added more than ${days(value)} ago`);
      continue;
    }
    let words: string;
    switch (op) {
      case "eq": words = list ? `include ${shown}` : `is ${shown}`; break;
      case "contains": words = `include ${shown}`; break;
      case "neq":
        if (custom?.type === "multi-select") return null;
        words = field === "tags" ? `do not include ${shown}` : `is filled in and is not ${shown}`;
        break;
      case "gte": words = `is at least ${shown}`; break;
      case "lte": words = `is at most ${shown}`; break;
      case "older_than_days": words = `is more than ${days(value)} ago`; break;
      case "newer_than_days": words = `is ${days(value)} ago or later`; break;
      case "is_empty": words = field === "tags" ? "are empty" : "is empty"; break;
      case "not_empty": words = field === "tags" ? "are not empty" : "is filled in"; break;
    }
    parts.push(`${inSentence(name)} ${words}`);
  }
  return `Contacts ${[...added, ...(parts.length ? [`whose ${parts.join(" and ")}`] : [])].join(" and ")}`;
}

// A field's type in plain words, with a dropdown's choices.
export function fieldTypeWords(field: Pick<PackField, "type" | "options">): string {
  const choices = field.options?.length ? `: ${field.options.join(", ")}` : "";
  switch (field.type) {
    case "text": return "Text";
    case "number": return "Number";
    case "money": return "Money";
    case "date": return "Date";
    case "boolean": return "Yes / No";
    case "dropdown": return `Dropdown${choices}`;
    case "multi-select": return `Several choices${choices}`;
    case "phone": return "Phone number";
    case "email": return "Email address";
    case "url": return "Web address";
  }
}

// What a pack holds, as counts with their section ids, ready-made workflows first (Task 98-1: what a pack brings comes before its parts); a
// count of 0 is left out.
export function packSummary(
  pack: Pick<PackDefinition, "pipelines" | "fields" | "tags" | "segments" | "compliance_flags"> & { workflows?: Record<string, unknown> },
): { id: string; text: string }[] {
  const items = [
    ["workflows", Object.keys(pack.workflows ?? {}).length, "ready-made workflow", "ready-made workflows"],
    ["pipelines", pack.pipelines.length, "pipeline", "pipelines"],
    ["fields", pack.fields.length, "field", "fields"],
    ["tags", pack.tags.length, "tag", "tags"],
    ["saved-lists", pack.segments.length, "saved list", "saved lists"],
    ["keep-in-mind", pack.compliance_flags.length, "thing to keep in mind", "things to keep in mind"],
  ] as const;
  return items.filter(([, n]) => n > 0).map(([id, n, one, many]) => ({ id, text: `${n} ${n === 1 ? one : many}` }));
}

// What a pack helps with (Task 98-1, EN226): each need its ROI block names, in its own words. Words in brackets become the sub-line ("Calls
// nobody answers (mid-job, nights, summer)" is "Calls nobody answers" over "Mid-job, nights, summer"); nothing is added to what the pack says.
export function packHelps(pack: { roi?: { estimates: { need: string }[] } }): { title: string; note: string | null }[] {
  return (pack.roi?.estimates ?? []).map(({ need }) => {
    const bracket = /^(.*?)\s*\(([^()]+)\)\s*$/.exec(need);
    if (!bracket) return { title: need, note: null };
    const note = bracket[2]!.trim();
    return { title: bracket[1]!, note: note.charAt(0).toUpperCase() + note.slice(1) };
  });
}

// A stage's checklist item due day, as the deal page's button sets it: the end of the day `n` days after the press.
export const dueWords = (n: number) => (n === 0 ? "due the day it is added" : `due in ${days(n)}`);

const UPPER = new Set(["tcpa", "sms", "ai", "can", "spam", "ccpa", "b2b", "dnc", "ftc", "a2p", "10dlc", "shaft", "pci", "co", "aba", "sla"]);
// A compliance flag key in words: "aba_rule_7_3" is "ABA rule 7.3". Only the key's own words, nothing added.
export const flagWords = (flag: string): string =>
  flag
    .replace(/(\d)_(\d)/g, "$1.$2")
    .split("_")
    .map((word, i) => (UPPER.has(word) ? word.toUpperCase() : word === "linkedin" ? "LinkedIn" : i === 0 ? word.charAt(0).toUpperCase() + word.slice(1) : word))
    .join(" ");

// Each compliance flag's plain "Keep in mind" label (Task 98-1, ruling EN226): the topic the key names, in words an owner reads, with the
// law's name in brackets where the key names one. Nothing the key does not say: no deadline, no penalty, no advice. A flag added later
// without a label reads as flagWords until it gets one (a unit test checks every pack's flags has one).
export const KEEP_IN_MIND: Readonly<Record<string, string>> = {
  tcpa_outbound_consent: "Consent for outbound calls and texts (TCPA)",
  tcpa_revocation_any_method: "Opt-outs by any method count (TCPA)",
  sms_mode: "Reminder texts kept apart from marketing texts",
  voice_ai_outbound: "Outbound calls made by an AI voice",
  no_cold_outbound_ai_voice: "No cold calls by an AI voice",
  review_requests: "How you ask for reviews",
  hipaa: "Health information privacy (HIPAA)",
  before_after_media: "Before-and-after photos and videos",
  review_request_no_incentives: "No rewards for reviews",
  can_spam: "Marketing email rules (CAN-SPAM)",
  bulk_sender_authentication: "Sender authentication for bulk email",
  shared_suppression_list: "One shared unsubscribe list",
  linkedin_no_automation: "No automated LinkedIn messages",
  ccpa_b2b_contacts: "California privacy law for business contacts (CCPA)",
  earnings_claims_ban: "No earnings claims",
  consent_evidence_required: "Keep proof of consent",
  dnc_scrub: "Check numbers against Do Not Call lists",
  quiet_hours: "Quiet hours for texts and calls",
  reg_z_financing_copy: "Financing wording in ads (Regulation Z)",
  license_display_in_ads: "Show the license number in ads",
  ftc_cooling_off_rule: "The cooling-off rule (FTC)",
  membership_auto_renewal: "Plans that renew on their own",
  affirmative_auto_renew_consent: "A clear yes to automatic renewal",
  renewal_reminder_and_price_change_notice: "Renewal reminders and price change notices",
  cancel_channel_parity: "Cancel the same way they signed up",
  cancel_request_timestamp: "Record when a cancel request arrives",
  save_offer_non_blocking: "A save offer never blocks a cancel",
  cooling_off_period_days: "Cooling-off days after sign-up",
  refund_sla_days: "Days allowed to send a refund",
  gas_co_emergency_script_needs_owner_counsel_insurer_signoff: "Gas and carbon monoxide script: owner, lawyer and insurer sign off",
  roofing_deductible_rebate_ban: "No rebates of insurance deductibles",
  storm_outreach_consent: "Consent for storm outreach",
  door_to_door_cancellation_forms: "Cancellation forms for door-to-door sales",
  a2p_10dlc_shaft_age_gate: "Age check for restricted-content texts (A2P 10DLC)",
  pci_no_card_data: "Never keep card numbers (PCI)",
  loyalty_privacy_notice: "Privacy notice for the loyalty program",
  ai_no_legal_advice: "The AI never gives legal advice",
  prospective_client_disclaimer: "Disclaimer for prospective clients",
  confidential_intake: "Keep intake details confidential",
  conflict_check_required_before_consult: "Conflict check before the consult",
  aba_rule_7_3: "Rules on soliciting clients (ABA Rule 7.3)",
  aba_formal_opinion_512: "Lawyers using AI tools (ABA Formal Opinion 512)",
  advertising_disclaimer_by_state: "Advertising disclaimers by state",
  referral_fee_rules: "Referral fee rules",
  croa: "Credit Repair Organizations Act (CROA)",
  tsr_advance_fee: "Fees paid in advance (Telemarketing Sales Rule)",
  state_credit_services_registration: "State registration for credit services",
  fcra_disputes: "Credit report disputes (FCRA)",
  fcra_permissible_purpose: "A permissible purpose before pulling credit (FCRA)",
  no_sms_credit_repair_promotion: "No texts promoting credit repair",
  glba_safeguards: "Safeguards for customers' financial data (GLBA)",
  commercial_financing_disclosures: "Commercial financing disclosures",
  broker_registration: "Broker registration",
  no_card_stacking_bulk_apply: "No stacking or bulk applications to lenders",
  sba_form_159: "SBA Form 159 for fees",
};
export const keepInMindLabel = (flag: string): string => (Object.hasOwn(KEEP_IN_MIND, flag) ? KEEP_IN_MIND[flag]! : flagWords(flag));

// The one sentence under each part of a pack's page (Task 98-1: the page is a catalog, so it says what each part is; how to work the board
// is on the board). Each says only what the CRM does today.
export const PACK_HELP = {
  page: "What a new client gets on day one. The client gets its own copy to change later; this pack stays as it is.",
  list: "The setup a new client starts with: ready-made workflows, pipelines and fields for its kind of business. Each client gets its own copy, so you can change it later.",
  workflows: "Added to the client switched off. Nothing runs until someone switches it on.",
  pipelines: "Where each deal stands. A deal moved into a won or lost stage is marked won or lost.",
  // Shown after `pipelines` when a stage has a checklist.
  tasks: "A stage with tasks adds them to the deal from a button on the deal's page.",
  fields: "Extra details kept on each contact and deal.",
  // Under "On each company": the client's Fields settings list these fields, but no screen shows or fills a company's values.
  company: "Company fields come with the setup, but no screen shows a company's values yet; the client's Fields settings list them.",
  tags: "Labels for sorting contacts.",
  savedLists: "Ready-made filters on the client's Contacts page.",
  keepInMind: "Rules to check for this industry. They are reminders only: the CRM does not check them for you.",
  // FR33: on an internal pack's row, and after `page` on its own page
  internal: "For the platform's own businesses, never offered to clients.",
} as const;

// FR33: the badge on an internal pack
export const INTERNAL_PACK_LABEL = "Internal — platform only";
