import type { PackDefinition } from "@/lib/packs/schema";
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
export function segmentSentence(filter: SegmentFilter, contactFields: readonly Pick<PackField, "key" | "label" | "type">[]): string | null {
  if (filter.all.length === 0) return "Every contact";
  const fields = new Map(contactFields.map((f) => [f.key, f]));
  const parts: string[] = [];
  for (const { field, op, value } of filter.all) {
    const custom = field.startsWith("custom.") ? fields.get(field.slice("custom.".length)) : undefined;
    const name = custom?.label ?? SENTENCE_NAMES[field];
    if (name === undefined) return null;
    const list = field === "tags" || custom?.type === "multi-select";
    if (field === "created_at" && (op === "eq" || op === "neq" || op === "gte" || op === "lte")) return null;
    if ((op === "gte" || op === "lte") && !(custom?.type === "number" || custom?.type === "money" || custom?.type === "date")) return null;
    const shown =
      custom?.type === "boolean" ? (value === true || value === "true" ? "Yes" : "No") : custom?.type === "money" ? usdExact(Number(value)) : String(value);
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
    parts.push(`${name} ${words}`);
  }
  return `Contacts whose ${parts.join(" and ")}`;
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

// What a pack holds, as counts with their section ids; a count of 0 is left out.
export function packSummary(pack: Pick<PackDefinition, "pipelines" | "fields" | "tags" | "segments" | "compliance_flags">): { id: string; text: string }[] {
  const items = [
    ["pipelines", pack.pipelines.length, "pipeline", "pipelines"],
    ["fields", pack.fields.length, "field", "fields"],
    ["tags", pack.tags.length, "tag", "tags"],
    ["saved-lists", pack.segments.length, "saved list", "saved lists"],
    ["keep-in-mind", pack.compliance_flags.length, "thing to keep in mind", "things to keep in mind"],
  ] as const;
  return items.filter(([, n]) => n > 0).map(([id, n, one, many]) => ({ id, text: `${n} ${n === 1 ? one : many}` }));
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

// "How to use this" under each section of a pack's page. Each sentence is what the CRM does today (the report lists the code behind each).
export const PACK_HELP = {
  page: "What a new client gets when you pick this industry.",
  list: "Each industry pack is the setup a new client starts with. The client gets its own copy of the pipelines, fields, tags and saved lists, so changing a client's setup never changes a pack.",
  pipelines:
    "Every deal moves through these stages: on the client's Pipelines page, drag it to another stage or choose a stage on its card and press Move, and a deal moved into Won or Lost is marked won or lost.",
  // Shown after `pipelines` when a stage has a checklist.
  tasks: "When a deal is in a stage with tasks, its page has a button that adds them, assigned to you and each due the given number of days after you press it.",
  fields: "Extra details kept on each contact and deal. Fill them in on the contact's or the deal's page; saved lists can match on contact fields.",
  // Under "On each company": the client's Fields settings list these fields, but no screen shows or fills a company's values.
  company: "Company fields come with the setup, but no screen shows a company's values yet; the client's Fields settings list them.",
  tags: "Labels for contacts. Add them in a contact's Tags box, then pick one in the Tag filter on the Contacts page and press Apply to see who has it.",
  savedLists: "Ready-made filters for the client's contacts. On the Contacts page, pick one in the Segment filter and press Apply to see who matches right now.",
  keepInMind: "Rules and risks to check for this industry's clients. They are reminders only: the CRM does not check or enforce them.",
  // FR33: on an internal pack's card, and after `page` on its own page
  internal: "Only for Trifecta's own businesses; not offered to clients.",
} as const;

// FR33: the badge on an internal pack
export const INTERNAL_PACK_LABEL = "Internal — Trifecta only";
