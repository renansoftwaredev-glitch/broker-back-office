import { expect, test } from "vitest";
import { prepareImportRows } from "@/lib/contacts/prepare-import";

const systemType = { key: "system_type", type: "dropdown", options: ["furnace", "ac"], required: true };
const jobValue = { key: "job_value", type: "money", options: null, required: false };

test("trims text, normalizes the phone and leaves the email's case alone", () => {
  const { rows, warnings } = prepareImportRows(
    [{ first_name: " Ann ", last_name: "Lee", email: " Ann@Example.com ", phone: "(212) 555-1234", source: " web ", tags: ["a"], custom: {} }],
    [],
  );
  expect(warnings).toEqual([]);
  expect(rows).toEqual([
    { first_name: "Ann", last_name: "Lee", email: "Ann@Example.com", phone: "+12125551234", source: "web", tags: ["a"], custom: {} },
  ]);
});

test("blank and missing fields become null; tags and custom default to empty", () => {
  const { rows } = prepareImportRows([{ first_name: "  ", email: "a@x.com", phone: "", last_name: null }], []);
  expect(rows).toEqual([
    { first_name: null, last_name: null, email: "a@x.com", phone: null, source: null, tags: [], custom: {} },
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

test("a missing required field and an unknown field both skip the row", () => {
  const { rows, warnings } = prepareImportRows(
    [{ email: "a@x.com" }, { email: "b@x.com", custom: { system_type: "ac", colour: "red" } }],
    [systemType],
  );
  expect(rows).toEqual([]);
  expect(warnings).toEqual([
    { row: 1, message: "Row skipped. system_type: Required" },
    { row: 2, message: "Row skipped. colour: Unknown field" },
  ]);
});

test("every custom problem of a row is reported in one warning", () => {
  const { warnings } = prepareImportRows([{ email: "a@x.com", custom: { system_type: "boiler", job_value: "lots" } }], [systemType, jobValue]);
  expect(warnings).toHaveLength(1);
  expect(warnings[0]!.message).toContain("system_type");
  expect(warnings[0]!.message).toContain("job_value");
});

test("text longer than the contact form allows skips the row", () => {
  const { rows, warnings } = prepareImportRows([{ first_name: "x".repeat(101) }, { email: "a@x.com", tags: ["t".repeat(51)] }], []);
  expect(rows).toEqual([]);
  expect(warnings.map((w) => [w.row, w.message.includes("first_name"), w.message.includes("tags")])).toEqual([
    [1, true, false],
    [2, false, true],
  ]);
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
  expect(prepareImportRows([], [])).toEqual({ rows: [], warnings: [] });
});
