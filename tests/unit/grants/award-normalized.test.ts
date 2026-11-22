// Phase 3 Task 11: the award shape's pure helpers. normalizeOpportunityNumber must agree with the SQL private.grant_normalize_opportunity_number
// (ruling T10-a). Every expected value in PG_PROBE is what the SQL returned on the local database (PostgreSQL 17.11, ICU locale en-US) on
// 2026-11-16, and PG_SPACES is every code point its \s matched in a scan of all of Unicode.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AWARD_RAW_MAX_BYTES, capAwardRaw, normalizeOpportunityNumber, opportunityNumberPrefix } from "@/lib/grants/awards/normalized";

const cp = (c: number) => String.fromCodePoint(c);
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const PG_SPACES = [9, 10, 11, 12, 13, 28, 29, 30, 31, 32, 133, 160, 5760, ...range(8192, 8202), 8232, 8233, 8239, 8287, 12288];
const PG_PROBE: [string, string | null][] = [
  ["HHS NIH 24-580", "NIH24-580"],
  ["NSF 24-580", "24-580"],
  [" 24-580 ", "24-580"],
  ["pa-24-245", "PA-24-245"],
  ["", null],
  ["   ", null],
  ["NSF", "NSF"],
  ["NSF ", null],
  ["NOT APPLICABLE", "APPLICABLE"], // why the USAspending mapper reads that sentinel as no number before normalizing
  ["nsf  24 - 580", "24-580"],
  ["ED-GRANTS-061724-001", "ED-GRANTS-061724-001"],
  ["PA 24 245", "24245"],
  ["DE-FOA-0003615", "DE-FOA-0003615"],
  ["USDA-NIFA-SBIR-011120", "USDA-NIFA-SBIR-011120"],
  [`${cp(233)}d 24-1`, `${cp(201)}D24-1`], // é upper-cases to É, which is not in [A-Z], so no prefix is dropped
  [`stra${cp(223)}e 1`, "1"], // ß upper-cases to SS on both sides
  [`${cp(305)}x 1`, "1"],
  [`${cp(64257)} 2`, "2"],
  [`x${cp(160)}1`, "1"],
  [`${cp(160)}NSF 1`, "1"],
  [`NSF${cp(160)}1`, "1"],
];

describe("normalizeOpportunityNumber (agrees with the SQL normalizer, T10-a)", () => {
  it.each([
    ["NSF 24-580", "24-580"],
    [" 24-580 ", "24-580"],
    ["pa-24-245", "PA-24-245"],
    ["HHS NIH 24-580", "NIH24-580"], // only ONE leading run of letters is dropped
  ])("%s gives %s", (input, expected) => {
    expect(normalizeOpportunityNumber(input)).toBe(expected);
  });

  it("null, undefined and empty give null", () => {
    expect(normalizeOpportunityNumber(null)).toBeNull();
    expect(normalizeOpportunityNumber(undefined)).toBeNull();
    expect(normalizeOpportunityNumber("")).toBeNull();
  });

  it.each(PG_PROBE)("%j gives what the SQL gave", (input, expected) => {
    expect(normalizeOpportunityNumber(input)).toBe(expected);
  });

  it("treats exactly the code points Postgres's \\s matched as whitespace (NBSP yes, U+FEFF no), over all of Unicode", () => {
    const spaces = new Set(PG_SPACES);
    for (let c = 1; c <= 0x10ffff; c++) {
      if (c >= 0xd800 && c <= 0xdfff) continue;
      const out = normalizeOpportunityNumber(`1${cp(c)}2`);
      if (spaces.has(c) !== (out === "12")) expect.fail(`U+${c.toString(16)} gave ${out}`);
    }
    for (const c of PG_SPACES) expect(normalizeOpportunityNumber(`NSF${cp(c)}24${cp(c)}-580`)).toBe("24-580");
    expect(normalizeOpportunityNumber(`NSF${cp(0xfeff)}24-580`)).toBe(`NSF${cp(0xfeff)}24-580`); // JS \s would have matched it
  });

  // Task 42a (Gate 3C I-4): the prefix it drops, as private.grant_opportunity_number_prefix gives it (grants_p3_awards.test.sql pins the same)
  it("names the agency prefix it drops, or null when it drops none", () => {
    const probes: [string | null, string | null][] = [["NSF 24-580", "NSF"], ["HHS NIH 24-580", "HHS"], [" nsf  24 - 580", "NSF"], ["24-580", null],
      ["pa-24-245", null], ["NSF", null], [null, null], [`NSF${cp(160)}1`, "NSF"]];
    for (const [input, prefix] of probes) expect(opportunityNumberPrefix(input), String(input)).toBe(prefix);
  });

  it("is idempotent, so the database normalizing the value again changes nothing", () => {
    for (const [input] of PG_PROBE) {
      const once = normalizeOpportunityNumber(input);
      expect(normalizeOpportunityNumber(once)).toBe(once);
    }
  });
});

describe("capAwardRaw (T11-c)", () => {
  const detail = () => JSON.parse(readFileSync("tests/fixtures/grants/usaspending/detail-nsf.json", "utf8")).response;
  const keys = (value: unknown): string[] =>
    Array.isArray(value) ? value.flatMap(keys)
    : value && typeof value === "object" ? Object.entries(value).flatMap(([k, v]) => [k, ...keys(v)])
    : [];

  it("drops contact, officer and description fields by key at any depth, and keeps the rest", () => {
    const input = detail();
    const raw = capAwardRaw(input) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- a recorded API body
    for (const k of ["description", "goals", "executive_details", "officers", "cfda_objectives", "applicant_eligibility", "beneficiary_eligibility",
      "cfda_obligations", "address_line1", "address_line2", "address_line3", "zip4", "zip5", "foreign_postal_code"]) {
      expect(keys(raw), k).not.toContain(k);
    }
    expect(keys(raw).filter((k) => /mail|phone|^description$|officer|executive|address|contact/i.test(k))).toEqual([]); // type_description is the type's name
    expect(raw.recipient).toMatchObject({ recipient_name: "ENABLE LIFE SCIENCES LLC", business_categories: ["Category Business", "Small Business"] });
    expect(raw.recipient.location).toMatchObject({ state_code: "CT", city_name: "FARMINGTON" });
    expect(raw.funding_opportunity).toEqual({ number: "24-580" });
    expect(raw.cfda_info[0]).toMatchObject({ cfda_number: "47.084", cfda_title: "Technology, Innovation, and Partnerships" });
    expect(input.executive_details).toBeDefined(); // the input is not changed
  });

  it(`keeps a raw of exactly ${AWARD_RAW_MAX_BYTES} bytes and refuses one byte more (null, the fields still hold the content)`, () => {
    expect(AWARD_RAW_MAX_BYTES).toBe(50_000);
    const size = (raw: unknown) => new TextEncoder().encode(JSON.stringify(raw, null, 1)).length;
    const base = size({ pad: "" });
    const fits = { pad: "x".repeat(AWARD_RAW_MAX_BYTES - base) };
    expect(size(fits)).toBe(AWARD_RAW_MAX_BYTES);
    expect(capAwardRaw(fits)).toEqual(fits);
    expect(capAwardRaw({ pad: `${fits.pad}x` })).toBeNull();
    // bytes, not characters: 2-byte characters past the limit are refused though there are fewer of them
    expect(capAwardRaw({ pad: cp(233).repeat(25_000) })).toBeNull();
    // the size is measured after the dropped fields are gone
    expect(capAwardRaw({ ...fits, description: "y".repeat(10_000) })).toEqual(fits);
  });

  it("passes null and plain values through", () => {
    expect(capAwardRaw(null)).toBeNull();
    expect(capAwardRaw("x")).toBe("x");
    expect(capAwardRaw([{ description: "d", a: 1 }])).toEqual([{ a: 1 }]);
  });
});
