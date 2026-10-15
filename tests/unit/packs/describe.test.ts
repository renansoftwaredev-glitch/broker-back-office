import { expect, test } from "vitest";
import { describeFilter, dueWords, fieldTypeWords, flagWords, KEEP_IN_MIND, keepInMindLabel, PACK_HELP, packHelps, packSummary, segmentSentence } from "@/lib/packs/describe";
import { loadAllPacks } from "@/lib/packs/load";
import { packSchema } from "@/lib/packs/schema";

const labels = new Map([["membership_renewal_date", "Plan renewal date"], ["membership_plan", "Maintenance plan"]]);

test("a condition reads as a sentence, with the pack's field label instead of custom.<key>", () => {
  expect(describeFilter({ all: [{ field: "custom.membership_renewal_date", op: "older_than_days", value: 1 }] }, labels)).toBe(
    "Plan renewal date is older than 1 day",
  );
  expect(describeFilter({ all: [{ field: "custom.membership_renewal_date", op: "newer_than_days", value: 30 }] }, labels)).toBe(
    "Plan renewal date is newer than 30 days",
  );
  expect(describeFilter({ all: [{ field: "custom.membership_plan", op: "not_empty" }] }, labels)).toBe("Maintenance plan is filled in"); // not_empty is "has a value"
  expect(describeFilter({ all: [{ field: "custom.membership_plan", op: "is_empty" }] }, labels)).toBe("Maintenance plan is empty");
});

test("every operator has words and conditions are joined with and", () => {
  const all = [
    { field: "source", op: "eq" as const, value: "Google" },
    { field: "source", op: "neq" as const, value: "Yelp" },
    { field: "tags", op: "contains" as const, value: "vip" },
    { field: "created_at", op: "gte" as const, value: "2026-01-01" },
    { field: "email", op: "lte" as const, value: 5 },
  ];
  expect(describeFilter({ all }, labels)).toBe(
    "Source is Google and Source is not Yelp and Tags include vip and Created is at least 2026-01-01 and Email is at most 5",
  );
});

test("a field the pack does not label is shown as it is stored and an empty filter matches every contact", () => {
  expect(describeFilter({ all: [{ field: "custom.unknown_key", op: "is_empty" }] }, labels)).toBe("custom.unknown_key is empty");
  expect(describeFilter({ all: [] }, labels)).toBe("Every contact");
});

const fields = [
  { key: "membership_plan", label: "Maintenance plan", type: "dropdown" },
  { key: "membership_renewal_date", label: "Plan renewal date", type: "date" },
  { key: "services", label: "Services", type: "multi-select" },
  { key: "loyalty_member", label: "Loyalty member", type: "boolean" },
  { key: "visit_count", label: "Visits", type: "number" },
  { key: "average_job", label: "Average job", type: "money" },
  { key: "referral_note", label: "Referral note", type: "text" },
] as const;
const sentence = (...all: Parameters<typeof segmentSentence>[0]["all"]) => segmentSentence({ all }, fields);

test("a saved list is one sentence that says what contacts_in_segment matches", () => {
  // review M-5: field names lower-case inside the sentence; the date added reads as when they were added
  expect(sentence({ field: "created_at", op: "newer_than_days", value: 7 }, { field: "tags", op: "contains", value: "vip" })).toBe("Contacts added in the last 7 days and whose tags include VIP");
  expect(sentence({ field: "custom.membership_plan", op: "eq", value: "Gold" })).toBe("Contacts whose maintenance plan is Gold");
  expect(sentence({ field: "custom.membership_plan", op: "not_empty" }, { field: "custom.membership_renewal_date", op: "older_than_days", value: 1 })).toBe(
    "Contacts whose maintenance plan is filled in and plan renewal date is more than 1 day ago",
  );
  expect(sentence({ field: "created_at", op: "newer_than_days", value: 7 })).toBe("Contacts added in the last 7 days");
  expect(sentence({ field: "tags", op: "contains", value: "vip" })).toBe("Contacts whose tags include VIP");
  expect(sentence({ field: "tags", op: "eq", value: "vip" })).toBe("Contacts whose tags include VIP"); // tags eq is "among the tags"
  expect(sentence({ field: "tags", op: "neq", value: "vip" })).toBe("Contacts whose tags do not include VIP");
  expect(sentence({ field: "tags", op: "is_empty" })).toBe("Contacts whose tags are empty");
  expect(sentence({ field: "custom.services", op: "eq", value: "Repair" })).toBe("Contacts whose services include Repair");
  expect(sentence({ field: "custom.loyalty_member", op: "eq", value: true })).toBe("Contacts whose loyalty member is Yes");
  // A missing value never matches neq, so the sentence says the field is filled in.
  expect(sentence({ field: "source", op: "neq", value: "Yelp" })).toBe("Contacts whose source is filled in and is not Yelp");
  expect(sentence({ field: "custom.visit_count", op: "gte", value: 2 }, { field: "email", op: "is_empty" })).toBe("Contacts whose visits is at least 2 and email is empty");
  expect(sentence()).toBe("Every contact");
});

test("a money field's value reads in dollars: the filter holds cents, as contacts store them", () => {
  expect(sentence({ field: "custom.average_job", op: "eq", value: 35_000 })).toBe("Contacts whose average job is $350.00");
  expect(sentence({ field: "custom.average_job", op: "gte", value: 120_050 })).toBe("Contacts whose average job is at least $1,200.50");
});

test("created_at compared to a value has no exact sentence (a timestamp, not a day), so it falls back to the raw summary", () => {
  for (const op of ["eq", "neq", "gte", "lte"] as const) expect(sentence({ field: "created_at", op, value: "2026-01-01" }), op).toBeNull();
  expect(sentence({ field: "created_at", op: "older_than_days", value: 30 })).toBe("Contacts added more than 30 days ago");
});

test("at least and at most are worded only for numbers, money and dates; on text they compare letters, so they fall back", () => {
  for (const op of ["gte", "lte"] as const) {
    expect(sentence({ field: "custom.referral_note", op, value: "m" }), op).toBeNull();
    expect(sentence({ field: "email", op, value: "m" }), op).toBeNull();
    expect(sentence({ field: "source", op, value: "m" }), op).toBeNull();
  }
  expect(sentence({ field: "custom.membership_renewal_date", op: "lte", value: "2026-12-31" })).toBe("Contacts whose plan renewal date is at most 2026-12-31");
  expect(sentence({ field: "custom.visit_count", op: "lte", value: 3 })).toBe("Contacts whose visits is at most 3");
});

test("a filter with no exact sentence gives null, so the page shows the raw summary", () => {
  expect(sentence({ field: "custom.unknown_key", op: "is_empty" })).toBeNull();
  expect(sentence({ field: "custom.services", op: "neq", value: "Repair" })).toBeNull(); // also matches a saved empty list
});

test("every segment in the repo's packs has a sentence", () => {
  for (const pack of loadAllPacks()) {
    const contact = pack.fields.filter((f) => f.object === "contact");
    for (const segment of pack.segments) expect(segmentSentence(segment.filter, contact), `${pack.key}/${segment.key}`).toMatch(/^(Contacts (whose|added) |Every contact$)/);
  }
});

test("every field type in the pack schema has plain words, a dropdown with its choices", () => {
  const types = packSchema.shape.fields.element.shape.type.options;
  const words = Object.fromEntries(types.map((type) => [type, fieldTypeWords({ type })]));
  expect(words).toEqual({
    text: "Text",
    number: "Number",
    money: "Money",
    date: "Date",
    boolean: "Yes / No",
    dropdown: "Dropdown",
    "multi-select": "Several choices",
    phone: "Phone number",
    email: "Email address",
    url: "Web address",
  });
  expect(fieldTypeWords({ type: "dropdown", options: ["a", "b", "c"] })).toBe("Dropdown: a, b, c");
  expect(fieldTypeWords({ type: "multi-select", options: ["a", "b"] })).toBe("Several choices: a, b");
});

test("the summary counts each part, in words, and leaves out a count of 0", () => {
  const empty = { pipelines: [], fields: [], tags: [], segments: [], compliance_flags: [] };
  expect(packSummary(empty)).toEqual([]);
  const ai = loadAllPacks().find((p) => p.key === "ai-agency")!;
  expect(packSummary(ai).map((i) => i.text)).toEqual([
    `${Object.keys(ai.workflows!).length} ready-made workflows`,
    `${ai.pipelines.length} pipelines`,
    `${ai.fields.length} fields`,
    `${ai.tags.length} tags`,
    `${ai.segments.length} saved lists`,
    `${ai.compliance_flags.length} things to keep in mind`,
  ]);
  expect(packSummary({ ...empty, tags: ["vip"], compliance_flags: ["quiet_hours"], workflows: { a: { name: "A", definition: {} } } })).toEqual([
    { id: "workflows", text: "1 ready-made workflow" },
    { id: "tags", text: "1 tag" },
    { id: "keep-in-mind", text: "1 thing to keep in mind" },
  ]);
});

test("flags read as words and due days as the deal page's button sets them", () => {
  expect(flagWords("aba_rule_7_3")).toBe("ABA rule 7.3");
  expect(flagWords("a2p_10dlc_shaft_age_gate")).toBe("A2P 10DLC SHAFT age gate");
  expect(flagWords("can_spam")).toBe("CAN SPAM");
  expect(flagWords("linkedin_no_automation")).toBe("LinkedIn no automation");
  expect(flagWords("membership_auto_renewal")).toBe("Membership auto renewal");
  expect(dueWords(0)).toBe("due the day it is added");
  expect(dueWords(1)).toBe("due in 1 day");
  expect(dueWords(7)).toBe("due in 7 days");
});

test("each how-to text is one or two sentences", () => {
  for (const [key, text] of Object.entries(PACK_HELP)) expect(text.match(/[.!?](\s|$)/g)?.length ?? 0, key).toBeLessThanOrEqual(2);
});

// Task 98-1 (EN226): every compliance flag in every pack reads as a plain label: no underscore, no key word left lowercase like "reg z".
test("every pack's compliance flag has a plain Keep in mind label", () => {
  const flags = new Set(loadAllPacks().flatMap((p) => p.compliance_flags));
  for (const flag of flags) {
    const label = keepInMindLabel(flag);
    expect(Object.hasOwn(KEEP_IN_MIND, flag), flag).toBe(true); // a written label, not the key read aloud
    expect(label, flag).not.toMatch(/_|\breg z\b/i);
  }
  expect(keepInMindLabel("reg_z_financing_copy")).toBe("Financing wording in ads (Regulation Z)");
  expect(keepInMindLabel("some_new_flag")).toBe("Some new flag"); // a flag added later reads as its key's words until it gets a label
});

// What a pack helps with: its ROI needs, the words in brackets as the sub-line; none without an ROI block.
test("a pack's needs read as what it helps with", () => {
  const hvac = loadAllPacks().find((p) => p.key === "hvac")!;
  expect(packHelps(hvac).slice(0, 2)).toEqual([
    { title: "Calls nobody answers", note: "Mid-job, nights, summer" },
    { title: "Unsold replacement estimates", note: null },
  ]);
  expect(packHelps({ roi: undefined })).toEqual([]);
  for (const pack of loadAllPacks()) for (const help of packHelps(pack)) expect(help.title, pack.key).not.toMatch(/[()]/);
});
