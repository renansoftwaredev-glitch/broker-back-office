import { describe, expect, test } from "vitest";
import { type StaffValues, staffFacts, staffPlan, staffRecords } from "@/components/funding/apply/staff";
import { matchLenders } from "@/lib/funding/match";

// The staff form, FUND/apply (Task F1-4, funding spec §11.1, §11.2, §11.3): the same questions for a file taken by phone, checked by the
// same schemas, saved as a contact, a company and a business funding deal through the members' own actions (the pack's fields, money as
// dollars the field check turns into cents), and each lender in or out with its first failing rule as the deal page words it.

const VALUES: StaffValues = {
  first_name: "Dana",
  last_name: "Whitfield",
  email: "Dana@Example.com",
  phone: "(407) 555-0186",
  ownership_percent: "80",
  legal_name: "Brightline Plumbing LLC",
  entity_type: "LLC",
  industry: "Plumbing",
  state: "FL",
  started: "2023-08",
  monthly_sales: "$90,000",
  existing_advances: "1",
  credit_range: "700-749",
  amount: "60,000",
  use_of_funds: "A second van",
  needed_by: "",
  kind: "Term loan",
  business_purpose: true,
};
const TODAY = new Date("2026-11-08T12:00:00Z");

describe("what the staff form saves", () => {
  test("a contact with its share, a company with the legal name, and a deal with the pack's fields", () => {
    const saved = staffRecords(VALUES, TODAY);
    expect(saved).toEqual({
      ok: true,
      contact: { first_name: "Dana", last_name: "Whitfield", email: "dana@example.com", phone: "+14075550186", custom: { ownership_percent: 80, purpose_of_funds: "Business" } },
      company: { name: "Brightline Plumbing LLC" },
      deal: {
        name: "Brightline Plumbing LLC",
        custom: {
          entity_type: "LLC",
          industry: "Plumbing",
          state: "FL",
          business_started_on: "2023-08-01",
          months_in_business: 39,
          monthly_revenue_stated: "90000.00",
          existing_advances: 1,
          credit_range_stated: "700-749",
          amount_requested: "60000.00",
          use_of_funds: "A second van",
          product: "Term loan",
        },
      },
    });
  });

  test("Not sure and Working capital leave the product for staff to pick; a needed-by date goes with the deal", () => {
    for (const kind of ["Not sure", "Working capital (merchant cash advance or revenue-based)"]) {
      const saved = staffRecords({ ...VALUES, kind, needed_by: "2026-12-01" }, TODAY);
      expect(saved.ok && saved.deal.custom).toMatchObject({ needed_by: "2026-12-01" });
      expect(saved.ok && Object.hasOwn(saved.deal.custom, "product"), kind).toBe(false);
    }
  });

  test("the same bounds as the application: each refusal keyed by its field, in the schema's words", () => {
    const saved = staffRecords({ ...VALUES, email: "nope", monthly_sales: "lots", started: "2099-01", business_purpose: false, legal_name: "SSN 123-45-6789" }, TODAY);
    expect(saved.ok).toBe(false);
    if (saved.ok) return;
    expect(Object.keys(saved.fieldErrors).sort()).toEqual(["business_purpose", "email", "legal_name", "monthly_sales", "started"]);
    expect(saved.fieldErrors.legal_name).toBe("Keep identity and card numbers out of this field");
  });
});

describe("each lender in or out, from the answers so far", () => {
  test("the facts the matcher reads: months from the start, sales and the amount in cents, open advances as positions", () => {
    expect(staffFacts(VALUES, TODAY)).toMatchObject({
      product: "Term loan",
      amount_cents: 6_000_000,
      months_in_business: 39,
      monthly_revenue_cents: 9_000_000,
      positions: 1,
      entity_type: "LLC",
      state: "FL",
      industry: "Plumbing",
      credit_range: "700-749",
    });
    expect(staffFacts({ ...VALUES, monthly_sales: "", started: "", existing_advances: "" }, TODAY)).toMatchObject({ monthly_revenue_cents: null, months_in_business: null, positions: null });
  });

  test("a lender whose minimum sales the answer misses is out, with that rule in the matcher's words", () => {
    const none = [
      "min_months", "min_annual_revenue_cents", "min_avg_deposits_cents", "min_avg_daily_balance_cents", "max_nsfs_90d", "max_negative_days_90d", "max_positions",
      "entity_types", "excluded_states", "excluded_industries", "bankruptcy_rule", "min_amount_cents", "max_amount_cents", "min_score", "min_annual_income_cents",
      "max_dti_bp", "min_term_months", "max_term_months", "required_documents",
    ];
    const criteria = { ...Object.fromEntries(none.map((k) => [k, null])), lender_id: 1, product: "Term loan", min_monthly_revenue_cents: 10_000_000 } as never;
    const [harbor] = matchLenders(staffFacts(VALUES, TODAY), [{ id: 1, name: "Harbor Capital", status: "active", hasActiveAgreement: true, bans_double_funding: null, criteria: [criteria] }]);
    expect(harbor!.result.kind).toBe("excluded");
  });
});

// Fix round 1 (EN707, review M4): a second press after a part failed saves the edits staff made since, on the records the first press made
describe("a second press", () => {
  const records = staffRecords(VALUES, TODAY);
  if (!records.ok) throw new Error("the fixture's answers are valid");
  test("nothing saved yet: the company and the contact are made", () => {
    expect(staffPlan({}, records)).toEqual({ company: "create", contact: "create" });
  });
  test("saved and unchanged: kept as they are", () => {
    expect(staffPlan({ company: { id: 1, saved: records.company }, contact: { id: 2, saved: records.contact } }, records)).toEqual({ company: "keep", contact: "keep" });
  });
  test("saved, then edited: the edits are saved on the same records", () => {
    const before = staffRecords({ ...VALUES, legal_name: "Phonecal Bakery LLC", phone: "(407) 555-0100" }, TODAY);
    if (!before.ok) throw new Error("valid");
    expect(staffPlan({ company: { id: 1, saved: before.company }, contact: { id: 2, saved: before.contact } }, records)).toEqual({ company: "update", contact: "update" });
    expect(staffPlan({ company: { id: 1, saved: records.company }, contact: { id: 2, saved: before.contact } }, records)).toEqual({ company: "keep", contact: "update" });
  });
});
