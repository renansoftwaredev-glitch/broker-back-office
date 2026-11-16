import { expect, test } from "vitest";
import { prepareImportRows } from "@/lib/contacts/prepare-import";

const systemType = { key: "system_type", type: "dropdown", options: ["furnace", "ac"], required: true };
const jobValue = { key: "job_value", type: "money", options: null, required: false };
const optIn = { key: "opt_in", type: "boolean", options: null, required: false };
const rooms = { key: "rooms", type: "number", options: null, required: false };

test("trims text, normalizes the phone and leaves the email's case alone", () => {
  const { rows, warnings } = prepareImportRows(
    [{ first_name: " Ann ", last_name: "Lee", email: " Ann@Example.com ", phone: "(212) 555-1234", source: " web ", tags: ["a"], custom: {} }],
    [],
  );
  expect(warnings).toEqual([]);
  expect(rows).toEqual([
    { first_name: "Ann", last_name: "Lee", email: "Ann@Example.com", phone: "+12125551234", source: "web", tags: ["a"], custom: {}, missing_required: [] },
  ]);
});

test("blank and missing fields become null; tags and custom default to empty", () => {
  const { rows } = prepareImportRows([{ first_name: "  ", email: "a@x.com", phone: "", last_name: null }], []);
  expect(rows).toEqual([
    { first_name: null, last_name: null, email: "a@x.com", phone: null, source: null, tags: [], custom: {}, missing_required: [] },
  ]);
});

test("an invalid phone becomes null with a row warning, and the row is kept", () => {
  const { rows, warnings } = prepareImportRows([{ email: "a@x.com", phone: "call me" }], []);
  expect(rows).toMatchObject([{ email: "a@x.com", phone: null }]);
  expect(warnings).toEqual([{ row: 1, message: "Phone not valid, left empty" }]);
});

test("a 555 area code is not a valid number (ruling 21)", () => {
  const { rows, warnings } = prepareImportRows([{ email: "a@x.com", phone: "(555) 123-4567" }], []);
  expect(rows[0]!.phone).toBeNull();
  expect(warnings).toEqual([{ row: 1, message: "Phone not valid, left empty" }]);
});

test("an invalid email becomes null with a row warning, and the row is kept", () => {
  const { rows, warnings } = prepareImportRows([{ first_name: "Ann", email: "not-an-email" }], []);
  expect(rows).toMatchObject([{ first_name: "Ann", email: null }]);
  expect(warnings).toEqual([{ row: 1, message: "Email not valid, left empty" }]);
});

test("warning row numbers are 1-based data rows, also after a skipped row", () => {
  const { rows, warnings } = prepareImportRows(
    [{ email: "a@x.com" }, { email: "b@x.com", custom: { nope: "x" } }, { email: "c@x.com", phone: "12" }, { email: "d@x.com", phone: "x" }],
    [],
  );
  expect(rows.map((r) => r.email)).toEqual(["a@x.com", "c@x.com", "d@x.com"]);
  expect(warnings.map((w) => w.row)).toEqual([2, 3, 4]);
});

test("tags are trimmed, blanks dropped and repeats removed", () => {
  const { rows } = prepareImportRows([{ email: "a@x.com", tags: [" vip ", "vip", "", "  ", "hot"] }], []);
  expect(rows[0]!.tags).toEqual(["vip", "hot"]);
});

test("custom values are validated and stored in their stored form", () => {
  const { rows, warnings } = prepareImportRows(
    [{ email: "a@x.com", custom: { system_type: "ac", job_value: "7500.50" } }],
    [systemType, jobValue],
  );
  expect(warnings).toEqual([]);
  expect(rows[0]!.custom).toEqual({ system_type: "ac", job_value: 750050 });
});

test("a row with an invalid custom value is skipped, and the warning names the field", () => {
  const { rows, warnings } = prepareImportRows(
    [{ email: "a@x.com", custom: { system_type: "boiler" } }, { email: "b@x.com", custom: { system_type: "ac" } }],
    [systemType, jobValue],
  );
  expect(rows.map((r) => r.email)).toEqual(["b@x.com"]);
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toMatchObject({ row: 1 });
  expect(warnings[0]!.message).toContain("system_type");
});

// Required fields matter only when a row creates a contact, which the database decides (ruling 25).
test("a missing required field does not skip the row: it is listed, for the database to check on create", () => {
  const { rows, warnings } = prepareImportRows(
    [{ email: "a@x.com" }, { email: "b@x.com", custom: { system_type: "ac" } }, { email: "c@x.com", custom: { system_type: " " } }],
    [systemType, jobValue],
  );
  expect(warnings).toEqual([]);
  expect(rows.map((r) => [r.email, r.missing_required])).toEqual([
    ["a@x.com", ["system_type"]],
    ["b@x.com", []],
    ["c@x.com", ["system_type"]],
  ]);
  expect(rows[0]!.custom).toEqual({});
});

test("an unknown custom field skips the row", () => {
  const { rows, warnings } = prepareImportRows([{ email: "b@x.com", custom: { system_type: "ac", colour: "red" } }], [systemType]);
  expect(rows).toEqual([]);
  expect(warnings).toEqual([{ row: 1, message: "Row skipped. colour: Unknown field" }]);
});

test("rowNumbers gives the row of each prepared row, for warnings found after the database ran", () => {
  const { rows, rowNumbers } = prepareImportRows([{ email: "a@x.com" }, {}, { email: "c@x.com", custom: { nope: "x" } }, { email: "d@x.com" }], []);
  expect(rows.map((r) => r.email)).toEqual(["a@x.com", "d@x.com"]);
  expect(rowNumbers).toEqual([1, 4]);
});

test("every custom problem of a row is reported in one warning", () => {
  const { warnings } = prepareImportRows([{ email: "a@x.com", custom: { system_type: "boiler", job_value: "lots" } }], [systemType, jobValue]);
  expect(warnings).toHaveLength(1);
  expect(warnings[0]!.message).toContain("system_type");
  expect(warnings[0]!.message).toContain("job_value");
});

// Ruling 49: a value over a limit never costs the whole row (GHL automations make long and many tags; nothing here could fix them).
test("names and source over 100 characters are cut to 100, with a warning that names only the field", () => {
  const long = "Ann" + "x".repeat(120);
  const { rows, warnings } = prepareImportRows([{ first_name: long, last_name: "Lee", source: "s".repeat(101), email: "a@x.com" }], []);
  expect(rows).toMatchObject([{ first_name: long.slice(0, 100), last_name: "Lee", source: "s".repeat(100), email: "a@x.com" }]);
  expect(warnings).toEqual([
    { row: 1, message: "first_name: cut to 100 characters" },
    { row: 1, message: "source: cut to 100 characters" },
  ]);
  expect(JSON.stringify(warnings)).not.toContain("Annx"); // no contact data in the message
});

test("a cut never leaves half of a two-part character", () => {
  const { rows } = prepareImportRows([{ last_name: "x".repeat(99) + "😀" }], []);
  expect(rows[0]!.last_name).toBe("x".repeat(99));
});

test("tags over 50 characters are left out and the rest are kept, with a warning", () => {
  const { rows, warnings } = prepareImportRows([{ email: "a@x.com", tags: ["vip", "t".repeat(51), "u".repeat(60), "hot"] }], []);
  expect(rows[0]!.tags).toEqual(["vip", "hot"]);
  expect(warnings).toEqual([{ row: 1, message: "tags: 2 tags over 50 characters left out" }]);
});

test("a row with no data left is skipped (for example a line of commas)", () => {
  const { rows, warnings } = prepareImportRows([{ first_name: " ", phone: "" }, {}, { phone: "call me" }], []);
  expect(rows).toEqual([]);
  expect(warnings).toEqual([
    { row: 1, message: "Row skipped. It has no data" },
    { row: 2, message: "Row skipped. It has no data" },
    { row: 3, message: "Phone not valid, left empty" },
    { row: 3, message: "Row skipped. It has no data" },
  ]);
});

test("no rows, no output", () => {
  expect(prepareImportRows([], [])).toEqual({ rows: [], warnings: [], rowNumbers: [] });
});

test("a row keeps its first 50 tags and says how many were left out", () => {
  const tags = (n: number) => Array.from({ length: n }, (_, i) => `t${i}`);
  const { rows, warnings } = prepareImportRows([{ email: "a@x.com", tags: tags(50) }, { email: "b@x.com", tags: tags(53) }], []);
  expect(rows.map((r) => r.tags)).toEqual([tags(50), tags(50)]);
  expect(warnings).toEqual([{ row: 2, message: "tags: only the first 50 tags kept, 3 left out" }]);
});

test("long tags are left out before the first 50 are counted", () => {
  const tags = ["x".repeat(51), ...Array.from({ length: 50 }, (_, i) => `t${i}`)];
  const { rows, warnings } = prepareImportRows([{ email: "a@x.com", tags }], []);
  expect(rows[0]!.tags).toHaveLength(50);
  expect(rows[0]!.tags[0]).toBe("t0");
  expect(warnings).toEqual([{ row: 1, message: "tags: 1 tag over 50 characters left out" }]);
});

test("repeated tags count once toward the 50", () => {
  const { rows } = prepareImportRows([{ email: "a@x.com", tags: Array.from({ length: 60 }, () => "same") }], []);
  expect(rows[0]!.tags).toEqual(["same"]);
});

// What spreadsheets write in a CSV (import only; the contact form stays strict).
test.each([
  ["TRUE", true], ["true", true], ["Yes", true], [" YES ", true],
  ["FALSE", false], ["False", false], ["No", false], ["no", false],
])("a boolean field accepts %j", (text, value) => {
  const { rows, warnings } = prepareImportRows([{ email: "a@x.com", custom: { opt_in: text } }], [optIn]);
  expect(warnings).toEqual([]);
  expect(rows[0]!.custom).toEqual({ opt_in: value });
});

test("any other boolean text is refused, naming the field", () => {
  const { rows, warnings } = prepareImportRows([{ email: "a@x.com", custom: { opt_in: "maybe" } }], [optIn]);
  expect(rows).toEqual([]);
  expect(warnings).toEqual([{ row: 1, message: "Row skipped. opt_in: Choose yes or no" }]);
});

test.each([
  ["$7,500.50", 750050],
  ["$ 7 500", 750000],
  ["1,250", 125000],
  ["1,234,567.8", 123456780],
  ["  $12.5 ", 1250],
])("a money field accepts %j", (text, cents) => {
  const { rows, warnings } = prepareImportRows([{ email: "a@x.com", custom: { job_value: text } }], [jobValue]);
  expect(warnings).toEqual([]);
  expect(rows[0]!.custom).toEqual({ job_value: cents });
});

test.each([["-$5"], ["-5"], ["$-5"], ["1,5"], ["1,23,456"], ["12,34"], ["$abc"], ["1.234,50"]])("a money field still refuses %j", (text) => {
  const { rows, warnings } = prepareImportRows([{ email: "a@x.com", custom: { job_value: text } }], [jobValue]);
  expect(rows).toEqual([]);
  expect(warnings[0]!.message).toContain("job_value");
});

test.each([
  ["1,234.5", 1234.5],
  ["$3", 3],
  ["2 000", 2000],
  ["-5", -5], // as before: a number field may be negative
])("a number field accepts %j", (text, n) => {
  const { rows } = prepareImportRows([{ email: "a@x.com", custom: { rooms: text } }], [rooms]);
  expect(rows[0]!.custom).toEqual({ rooms: n });
});

test("a number field refuses a decimal comma", () => {
  const { rows } = prepareImportRows([{ email: "a@x.com", custom: { rooms: "1,5" } }], [rooms]);
  expect(rows).toEqual([]);
});

test("other field types are not rewritten", () => {
  const note = { key: "note", type: "text", options: null, required: false };
  const { rows } = prepareImportRows([{ email: "a@x.com", custom: { note: "$1,000 yes" } }], [note]);
  expect(rows[0]!.custom).toEqual({ note: "$1,000 yes" });
});

// Funding Task 2: the database refuses a Social Security or card number in custom values (CR020), which would stop the whole batch.
// A text field keeps the rest of its text with the number replaced (ruling FR10); any other value holding one is left out. Either way
// the warning names the field, never the number.
const sensitiveWarning = (key: string) => `custom.${key}: a sensitive number was left out; store it in the vault`;
const notes = { key: "notes", type: "text", options: null, required: false };
const site = { key: "site", type: "url", options: null, required: false };

test("a custom text value holding an SSN keeps the rest of its text, with a warning that names the field only", () => {
  const { rows, warnings } = prepareImportRows(
    [{ email: "a@x.com", custom: { notes: "SSN 123-45-6789, call after 5", system_type: "ac" } }, { email: "b@x.com", custom: { notes: "call at 5" } }],
    [notes, systemType],
  );
  expect(rows.map((r) => [r.email, r.custom])).toEqual([
    ["a@x.com", { notes: "SSN [removed], call after 5", system_type: "ac" }],
    ["b@x.com", { notes: "call at 5" }],
  ]);
  expect(warnings).toEqual([{ row: 1, message: sensitiveWarning("notes") }]);
  expect(warnings[0]!.message).not.toMatch(/\d/); // no digit, so no part of the number
});

test("any other custom value the database would refuse is left out: a card number in a URL field", () => {
  const { rows, warnings } = prepareImportRows([{ email: "a@x.com", custom: { site: "https://pay.example.com/c/4111111111111111" } }], [site]);
  expect(rows[0]!.custom).toEqual({});
  expect(warnings).toEqual([{ row: 1, message: sensitiveWarning("site") }]);
});

test("a required field left out for a sensitive number counts as missing; a required text field keeps its value", () => {
  const { rows } = prepareImportRows(
    [{ email: "a@x.com", custom: { site: "https://pay.example.com/c/4111111111111111", notes: "4111 1111 1111 1111" } }],
    [{ ...site, required: true }, { ...notes, required: true }],
  );
  expect(rows[0]!.missing_required).toEqual(["site"]);
  expect(rows[0]!.custom).toEqual({ notes: "[removed]" });
});

// C576 fix round 1 (EN900 item 2, ruling 49): a value past its field's bound, or a ZIP a spreadsheet shortened, keeps the row
const homeZip = { key: "home_zip", label: "Home ZIP code", type: "text", options: null, required: false };
const billing = { key: "billing", type: "email", options: null, required: false };

test("text past 5000 characters is cut to 5000, counted in code points, and the row is kept", () => {
  const { rows, warnings } = prepareImportRows(
    [{ email: "a@x.com", custom: { notes: "x".repeat(6000) } }, { email: "b@x.com", custom: { notes: "👨‍👩‍👧".repeat(1001) } }],
    [notes],
  );
  expect(rows.map((r) => r.custom)).toEqual([{ notes: "x".repeat(5000) }, { notes: "👨‍👩‍👧".repeat(1000) }]);
  expect(warnings).toEqual([
    { row: 1, message: "custom.notes: cut to 5000 characters" },
    { row: 2, message: "custom.notes: cut to 5000 characters" },
  ]);
});

test("text at the bound is kept as it is, with no warning", () => {
  const { rows, warnings } = prepareImportRows([{ email: "a@x.com", custom: { notes: "x".repeat(5000) } }], [notes]);
  expect(rows[0]!.custom).toEqual({ notes: "x".repeat(5000) });
  expect(warnings).toEqual([]);
});

// EN902 C: a mended ZIP is said, so a person checks it (webhook and GoHighLevel data most of all)
test.each([
  ["2134", "02134", ["custom.home_zip: leading zeros added"]],
  ["501", "00501", ["custom.home_zip: leading zeros added"]],
  [" 2134 ", "02134", ["custom.home_zip: leading zeros added"]],
  ["021341234", "02134-1234", ["custom.home_zip: written as ZIP+4"]],
  ["30309", "30309", []],
  ["30309-1234", "30309-1234", []],
  [" 30309 ", "30309", []],
])("a ZIP written %j is stored as %j, with the warnings %j", (raw, zip, said) => {
  const { rows, warnings } = prepareImportRows([{ email: "a@x.com", custom: { home_zip: raw } }], [homeZip]);
  expect(rows[0]!.custom).toEqual({ home_zip: zip });
  expect(warnings).toEqual(said.map((message) => ({ row: 1, message })));
});

test.each(["12", "303091", "30309-12", "ABCDE", "30309 1234"])("a ZIP written %j is left out with a warning, and the row is kept", (raw) => {
  const { rows, warnings } = prepareImportRows([{ email: "a@x.com", custom: { home_zip: raw, notes: "hi" } }], [homeZip, notes]);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.custom).toEqual({ notes: "hi" });
  expect(warnings).toEqual([{ row: 1, message: "custom.home_zip: not a 5-digit ZIP code, left out" }]);
});

test("a url or email past its bound is left out with a warning, and the row is kept", () => {
  const { rows, warnings } = prepareImportRows(
    [{ email: "a@x.com", custom: { site: `https://acme.com/${"a".repeat(5000)}`, billing: `${"b".repeat(250)}@x.com` } }],
    [site, billing],
  );
  expect(rows[0]!.custom).toEqual({});
  expect(warnings).toEqual([
    { row: 1, message: "custom.site: over 5000 characters, left out" },
    { row: 1, message: "custom.billing: over 254 characters, left out" },
  ]);
});

test("any other refused custom value still skips the row", () => {
  const { rows, warnings } = prepareImportRows([{ email: "a@x.com", custom: { home_zip: "02134", system_type: "boiler" } }], [homeZip, systemType]);
  expect(rows).toEqual([]);
  expect(warnings).toEqual([{ row: 1, message: "Row skipped. system_type: Must be one of: furnace, ac" }]);
});
