// Grant intelligence Task 22 (spec §7.1; rulings T19-a, T19-b, T19-d, T19-g, T22-b): a staff rule's form fields as the rows the eligibility
// engine reads. Every row the form makes passes the engine's own schema for its kind (RULE_SCHEMAS), so a rule written here is never "This
// rule could not be read" in a check.
import { expect, test } from "vitest";
import { RULE_SCHEMAS } from "@/lib/grants/eligibility/comparators";
import { listedCodes, ruleSummary, rulesFromFields, sizeNote } from "@/lib/grants/rule-form";

const rows = (kind: Parameters<typeof rulesFromFields>[0], f: Record<string, string>, severity: "hard" | "adjustable" = "hard") => {
  const out = rulesFromFields(kind, f, severity);
  expect(out.errors).toEqual({});
  for (const r of out.rows) expect(RULE_SCHEMAS[r.kind].safeParse(r.rule).success, `${r.kind} ${JSON.stringify(r.rule)}`).toBe(true);
  return out.rows;
};

test("each kind's fields make the rule the engine reads", () => {
  expect(rows("applicant_type", { codes: "23, 12,23" })).toEqual([{ kind: "applicant_type", rule: { codes: ["12", "23"] }, severity: "hard" }]);
  expect(rows("for_profit", { for_profit: "no" })).toEqual([{ kind: "for_profit", rule: { for_profit: false }, severity: "hard" }]);
  expect(rows("location", { states: "tx ok, TX", basis: "service_area" })).toEqual([{ kind: "location", rule: { states: ["OK", "TX"], basis: "service_area" }, severity: "hard" }]);
  expect(rows("naics", { prefixes: "3118, 311" })).toEqual([{ kind: "naics", rule: { prefixes: ["311", "3118"] }, severity: "hard" }]);
  expect(rows("max_employees", { max: "50" })).toEqual([{ kind: "max_employees", rule: { max: 50 }, severity: "hard" }]);
  expect(rows("min_years", { years: "2" })).toEqual([{ kind: "min_years", rule: { years: 2 }, severity: "hard" }]);
  expect(rows("min_revenue", { amount: "$250,000" })).toEqual([{ kind: "min_revenue", rule: { cents: 25_000_000 }, severity: "hard" }]);
  expect(rows("max_revenue", { amount: "1000000.50" })).toEqual([{ kind: "max_revenue", rule: { cents: 100_000_050 }, severity: "hard" }]);
  expect(rows("certification", { name: "hubzone" })).toEqual([{ kind: "certification", rule: { name: "hubzone" }, severity: "hard" }]);
  expect(rows("registration", { name: "sam_gov" })).toEqual([{ kind: "registration", rule: { name: "sam_gov" }, severity: "hard" }]);
  expect(rows("other", {})).toEqual([{ kind: "other", rule: {}, severity: "hard" }]);
});

test("a size rule: the program's own limits with the counting period as stated, or the SBA standard with its period (T19-g, NI-3)", () => {
  expect(rows("small_business_size", { standard: "program", basis: "employees", max_employees: "500", employee_period: "Average of the last 24 months", include_affiliates: "yes" })).toEqual([
    { kind: "small_business_size", rule: { standard: "program", basis: "employees", max_employees: 500, employee_period: "Average of the last 24 months", include_affiliates: true }, severity: "hard" },
  ]);
  // the funder states no period: none is assumed
  expect(rows("small_business_size", { standard: "program", basis: "both", max_employees: "100", max_receipts: "8,000,000", include_affiliates: "no" })[0]!.rule).toEqual({
    standard: "program", basis: "both", max_employees: 100, max_receipts_cents: 800_000_000, include_affiliates: false,
  });
  // F-A7 (I-4): the SBA counts affiliates always, whatever is sent
  expect(rows("small_business_size", { standard: "sba_naics", basis: "receipts", receipts_years: "5", include_affiliates: "no" })[0]!.rule).toEqual({
    standard: "sba_naics", basis: "receipts", receipts_years: 5, include_affiliates: true,
  });
  expect(rulesFromFields("small_business_size", { standard: "program", basis: "employees", include_affiliates: "no" }, "hard").errors).toEqual({ max_employees: "Enter the most employees the program allows" });
  expect(rulesFromFields("small_business_size", { standard: "sba_naics", basis: "employees" }, "hard").errors).toEqual({
    employee_period: "Enter the period the SBA standard counts employees over",
  });
  expect(rulesFromFields("small_business_size", { standard: "sba_naics", basis: "either" }, "hard").errors).toEqual({
    employee_period: "Enter the period the SBA standard counts employees over", receipts_years: "Enter how many years the SBA standard averages receipts over",
  });
});

test("cost sharing: the requirement is its own row, always hard, and a stated share is a second row at the chosen strictness (T19-d; review 1, Minor 4)", () => {
  expect(rows("cost_share", {}, "adjustable")).toEqual([{ kind: "cost_share", rule: { required: true }, severity: "hard" }]);
  expect(rows("cost_share", { share_pct: "25" }, "adjustable")).toEqual([
    { kind: "cost_share", rule: { required: true }, severity: "hard" },
    { kind: "cost_share", rule: { share_pct: 25 }, severity: "adjustable" },
  ]);
});

test("an award range is always adjustable, whatever is chosen (T19-a, I-2)", () => {
  expect(rows("request_range", { floor: "10,000", ceiling: "" }, "hard")).toEqual([{ kind: "request_range", rule: { floor_cents: 1_000_000, ceiling_cents: null }, severity: "adjustable" }]);
  expect(rulesFromFields("request_range", { floor: "", ceiling: "" }, "adjustable").errors).toEqual({ floor: "Enter the smallest award, the largest, or both" });
  expect(rulesFromFields("request_range", { floor: "50", ceiling: "10" }, "adjustable").errors).toEqual({ ceiling: "The largest award is less than the smallest" });
});

test("a field that cannot be read says which, in words", () => {
  expect(rulesFromFields("applicant_type", { codes: "" }, "hard").errors).toEqual({ codes: "Choose at least one type of applicant" });
  expect(rulesFromFields("location", { states: "TX, Atlantis" }, "hard").errors).toEqual({ states: "Use state codes such as TX, OK (ATLANTIS is not one)" });
  expect(rulesFromFields("naics", { prefixes: "31a" }, "hard").errors).toEqual({ prefixes: "Use NAICS codes of 2 to 6 digits, such as 3118" });
  expect(rulesFromFields("max_employees", { max: "-1" }, "hard").errors).toEqual({ max: "Enter a whole number" });
  expect(rulesFromFields("min_revenue", { amount: "lots" }, "hard").errors).toEqual({ amount: "Enter an amount like 250000 or 250000.50" });
  expect(rulesFromFields("certification", { name: "made_up" }, "hard").errors).toEqual({ name: "Choose the certification" });
  expect(rulesFromFields("cost_share", { share_pct: "0" }, "hard").errors).toEqual({ share_pct: "Enter a share above 0 and up to 1000 percent, or leave it blank" });
});

test("under code 25 the applicant rule starts with the record's listed codes (T19-b); under only 22 or only 23 a size rule defines small (T19-c)", () => {
  expect(listedCodes(["25", "23", "12", "99"])).toEqual(["12", "23"]);
  expect(listedCodes(["23", "12"])).toEqual([]); // no 25: nothing to pre-fill
  expect(sizeNote(["23"])).toMatch(/defines "small"/);
  expect(sizeNote(["22", "25"])).toMatch(/defines "small"/);
  expect(sizeNote(["22", "23"])).toBeNull();
  expect(sizeNote(["12"])).toBeNull();
});

test("a rule in words, for the people who decide it", () => {
  expect(ruleSummary("applicant_type", { codes: ["12", "23"] })).toBe("Applicants: Nonprofits with 501(c)(3), other than higher education (12); Small businesses (23)");
  expect(ruleSummary("location", { states: ["TX"], basis: "state" })).toBe("Located in TX");
  expect(ruleSummary("max_employees", { max: 50 })).toBe("At most 50 employees");
  expect(ruleSummary("small_business_size", { standard: "program", basis: "employees", max_employees: 500, employee_period: "Average of the last 24 months", include_affiliates: true }))
    .toBe("Program size standard: at most 500 employees (Average of the last 24 months), affiliates counted");
  expect(ruleSummary("cost_share", { required: true })).toBe("Cost sharing is required");
  expect(ruleSummary("cost_share", { share_pct: 25 })).toBe("Matching funds of 25% of the amount wanted");
  expect(ruleSummary("request_range", { floor_cents: 1_000_000, ceiling_cents: null })).toBe("Awards from $10,000.00");
  expect(ruleSummary("other", {})).toBe("Judged by staff by hand");
  expect(ruleSummary("max_employees", { max: "many" })).toBe("This rule could not be read");
});
