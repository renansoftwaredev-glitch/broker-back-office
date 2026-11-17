import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { askedFields, askedName, customErrorKey, type StaffFields, type StaffValues, staffCustom, staffFacts, staffPlan, staffRecords } from "@/components/funding/apply/staff";
import { type FieldDef, toFieldDefs } from "@/lib/fields/form";
import { matchLenders } from "@/lib/funding/match";
import b2b from "../../../packs/base/b2b.json";
import funding from "../../../packs/overlays/funding.json";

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
  credit_range: "700-749",
  amount: "60,000",
  use_of_funds: "A second van",
  needed_by: "",
  kind: "Term loan",
  business_purpose: true,
  // Task F2-C1: the new questions, all optional for staff (blank here)
  business_street: "", business_city: "", business_zip: "", location_phone: "", website: "", incorporation_state: "", annual_sales: "", card_sales: "",
  property_type: "", property_current: "", property_payment: "", landlord_name: "", landlord_contact: "", landlord_phone: "", seasonal: "",
  home_street: "", home_city: "", home_state: "", home_zip: "", home_phone: "",
};
const TODAY = new Date("2026-11-08T12:00:00Z");

describe("what the staff form saves", () => {
  test("a contact with its share, a company with the legal name, and a deal with the pack's fields", () => {
    const saved = staffRecords(VALUES, TODAY);
    expect(saved).toEqual({
      ok: true,
      contact: { first_name: "Dana", last_name: "Whitfield", email: "dana@example.com", phone: "+14075550186", custom: { ownership_percent: 80, purpose_of_funds: "Business" } },
      company: { name: "Brightline Plumbing LLC", domain: null, custom: {} },
      deal: {
        name: "Brightline Plumbing LLC",
        custom: {
          entity_type: "LLC",
          industry: "Plumbing",
          state: "FL",
          business_started_on: "2023-08-01",
          months_in_business: 39,
          monthly_revenue_stated: "90000.00",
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
      positions: null, // F2-H: staff are not asked the count; the deal's advances card holds the rows
      entity_type: "LLC",
      state: "FL",
      industry: "Plumbing",
      credit_range: "700-749",
    });
    expect(staffFacts({ ...VALUES, monthly_sales: "", started: "" }, TODAY)).toMatchObject({ monthly_revenue_cents: null, months_in_business: null, positions: null });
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

// C453 (F1-4 re-review N3): a client's own required custom fields stopped the staff form after the company was saved, with no field marked.
// The form now asks each required field it does not fill itself and checks every record's fields as the actions do, before anything is saved.
describe("C453: the client's own required fields", () => {
  const records = staffRecords(VALUES, TODAY);
  if (!records.ok) throw new Error("the fixture's answers are valid");
  const def = (key: string, type: string, required = false, options: string[] = []) => ({ key, label: key.replaceAll("_", " "), type, options, required });
  // the funding pack's deal and contact fields (packs/overlays/funding.json), none required, plus the client's own
  const PACK_DEAL = [
    def("product", "dropdown", false, ["Line of credit", "Term loan", "Business credit card", "SBA", "Equipment", "Merchant cash advance"]),
    def("amount_requested", "money"), def("use_of_funds", "text"), def("needed_by", "date"), def("business_started_on", "date"),
    def("entity_type", "dropdown", false, ["LLC", "Corporation", "S corporation", "Partnership", "Sole proprietorship", "Nonprofit"]),
    def("state", "dropdown", false, ["FL", "TX"]), def("industry", "text"), def("months_in_business", "number"), def("monthly_revenue_stated", "money"),
    def("credit_range_stated", "dropdown", false, ["Under 550", "550-599", "600-649", "650-699", "700-749", "750 and up"]), def("existing_advances", "number"),
  ];
  const PACK_CONTACT = [def("purpose_of_funds", "dropdown", false, ["Business", "Personal"]), def("ownership_percent", "number")];
  const fields = (extra: { company?: FieldDef[]; contact?: FieldDef[]; deal?: FieldDef[] } = {}): StaffFields => ({
    company: extra.company ?? [],
    contact: [...PACK_CONTACT, ...(extra.contact ?? [])],
    deal: [...PACK_DEAL, ...(extra.deal ?? [])],
  });
  const none = { company: {}, contact: {}, deal: {} };

  test("the form asks a client's own required field of each record, never one it fills itself or an optional one", () => {
    const own = fields({
      company: [def("dnb_number", "text", true)],
      contact: [def("ownership_percent", "number", true), def("referred_by", "text", true), def("nickname", "text")],
      deal: [def("lead_source", "dropdown", true, ["Phone", "Partner"]), def("needed_by", "date", true)],
    });
    const asked = askedFields(own);
    expect(Object.fromEntries(Object.entries(asked).map(([record, list]) => [record, list.map((d) => d.key)]))).toEqual({
      company: ["dnb_number"],
      contact: ["referred_by"],
      deal: ["lead_source"], // needed_by is the form's own question
    });
    expect(askedName("deal", "lead_source")).toBe("deal-custom.lead_source");
  });

  test("an asked field left empty stops the save before anything is saved, its error on that field", () => {
    const own = fields({ deal: [def("lead_source", "dropdown", true, ["Phone", "Partner"])] });
    expect(staffCustom(own, records, none)).toEqual({ ok: false, fieldErrors: { "deal-custom.lead_source": "Required" } });
    expect(staffCustom(own, records, { ...none, deal: { lead_source: "Fax" } })).toEqual({
      ok: false,
      fieldErrors: { "deal-custom.lead_source": "Must be one of: Phone, Partner" },
    });
  });

  test("answered, each record carries what the form fills and the asked answers, nothing else", () => {
    const own = fields({ company: [def("dnb_number", "text", true)], contact: [def("referred_by", "text", true)], deal: [def("lead_source", "dropdown", true, ["Phone"])] });
    const custom = staffCustom(own, records, {
      company: { dnb_number: "12-345-6789" },
      contact: { referred_by: "Ana", ownership_percent: "1" }, // a value for a field the form fills is not taken from an asked input
      deal: { lead_source: "Phone", amount_requested: "1" },
    });
    expect(custom).toEqual({
      ok: true,
      company: { dnb_number: "12-345-6789" },
      contact: { ...records.contact.custom, referred_by: "Ana" },
      deal: { ...records.deal.custom, lead_source: "Phone" },
    });
  });

  test("a required field the form fills but staff left empty is marked on the form's own question", () => {
    const requiring = (key: string): StaffFields => ({ ...fields(), deal: fields().deal.map((d) => (d.key === key ? { ...d, required: true } : d)) });
    expect(staffCustom(requiring("needed_by"), records, none)).toEqual({ ok: false, fieldErrors: { needed_by: "Required" } }); // the pack's, made required
    const product = requiring("product");
    const unsure = staffRecords({ ...VALUES, kind: "Not sure" }, TODAY);
    if (!unsure.ok) throw new Error("valid");
    expect(staffCustom(product, unsure, none)).toEqual({ ok: false, fieldErrors: { kind: "Required" } });
  });

  test("an action's refusal of a client's field is keyed the same way", () => {
    expect(customErrorKey("deal", "lead_source")).toBe("deal-custom.lead_source");
    expect(customErrorKey("deal", "amount_requested")).toBe("amount");
    expect(customErrorKey("contact", "ownership_percent")).toBe("ownership_percent");
    expect(customErrorKey("company", "dnb_number")).toBe("company-custom.dnb_number");
  });
});

// Task F2-C1 (funding F-2 spec §6.2): the staff form asks the same new questions, every one optional for staff, checked by the same rules
describe("F2-C1: the new questions on the staff form", () => {
  const FULL: StaffValues = {
    ...VALUES,
    business_street: "12 Harbor Way", business_city: "Tampa", business_zip: "33602", location_phone: "(813) 555-0110", website: "https://www.brightline.com/",
    incorporation_state: "DE", annual_sales: "1,080,000", card_sales: "15,000", property_type: "Rent", property_current: "yes", property_payment: "4,500",
    landlord_name: "Bay Realty", landlord_contact: "Ann Bay", landlord_phone: "813-555-0199", seasonal: "no",
    home_street: "8 Palm Court", home_city: "Tampa", home_state: "FL", home_zip: "33606", home_phone: "(813) 555-0123",
  };

  test("filled in, each answer lands on its record: the address on the company, the money and place on the deal, the home on the contact", () => {
    const saved = staffRecords(FULL, TODAY);
    if (!saved.ok) throw new Error(JSON.stringify(saved.fieldErrors));
    expect(saved.company).toEqual({
      name: "Brightline Plumbing LLC",
      domain: "brightline.com", // the host only
      custom: {
        business_street: "12 Harbor Way", business_city: "Tampa", business_state: "FL", business_zip: "33602", location_phone: "+18135550110", incorporation_state: "DE",
      },
    });
    expect(saved.deal.custom).toMatchObject({
      annual_revenue_stated: "1080000.00", monthly_card_sales_stated: "15000.00", property_type: "Rent", property_current: true, property_payment: "4500.00",
      landlord_name: "Bay Realty", landlord_contact: "Ann Bay", landlord_phone: "+18135550199", seasonal_business: false,
    });
    expect(saved.contact.custom).toMatchObject({ home_street: "8 Palm Court", home_city: "Tampa", home_state: "FL", home_zip: "33606", home_phone: "+18135550123" });
  });

  test("left blank, nothing new is saved and nothing is refused", () => {
    const saved = staffRecords(VALUES, TODAY);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    for (const key of ["annual_revenue_stated", "property_type", "seasonal_business", "landlord_name"]) expect(Object.hasOwn(saved.deal.custom, key), key).toBe(false);
    expect(Object.keys(saved.contact.custom).sort()).toEqual(["ownership_percent", "purpose_of_funds"]);
  });

  test("Neither drops the rent or mortgage answers", () => {
    const saved = staffRecords({ ...FULL, property_type: "Neither" }, TODAY);
    expect(saved.ok && saved.deal.custom).toMatchObject({ property_type: "Neither" });
    for (const key of ["property_current", "property_payment", "landlord_name", "landlord_contact", "landlord_phone"]) expect(saved.ok && Object.hasOwn(saved.deal.custom, key), key).toBe(false);
  });

  test("a typed answer is still checked, each refusal on its own field", () => {
    const saved = staffRecords({ ...FULL, business_zip: "336", website: "brightline", home_phone: "12", landlord_name: "SSN 123-45-6789", card_sales: "lots" }, TODAY);
    expect(saved.ok).toBe(false);
    if (saved.ok) return;
    expect(saved.fieldErrors).toMatchObject({
      business_zip: "Enter a 5-digit ZIP code", website: "Enter a website like brightline.com", home_phone: "Enter a phone number we can reach",
      landlord_name: "Keep identity and card numbers out of this field", card_sales: "Enter an amount in dollars, like 60,000",
    });
  });

  test("the client's pack fields of v19 pass the actions' own check (C453), keyed back to the form's questions", () => {
    const saved = staffRecords(FULL, TODAY);
    if (!saved.ok) throw new Error("valid");
    const pack = (object: string) =>
      (funding.fields as { object: string; key: string; label: string; type: string; options?: string[]; required: boolean }[])
        .filter((f) => f.object === object)
        .map((f) => ({ key: f.key, label: f.label, type: f.type, options: f.options ?? [], required: f.required }));
    const all: StaffFields = { company: pack("company"), contact: [...pack("contact")], deal: pack("opportunity") };
    const checked = staffCustom(all, saved, { company: {}, contact: {}, deal: {} });
    expect(checked).toMatchObject({ ok: true });
    expect(customErrorKey("company", "business_zip")).toBe("business_zip");
    expect(customErrorKey("deal", "annual_revenue_stated")).toBe("annual_sales");
    expect(customErrorKey("contact", "home_phone")).toBe("home_phone");
  });

  // C580 (EN915): a funding client on v18 has none of the 21 until migration funding_c580_v19_fields adds them (pgTAP:
  // funding_c580_v19_fields.test.sql runs its backfill on such a client)
  describe("C580: an existing funding client, after the migration", () => {
    type PackField = { object: string; key: string; label: string; type: string; options?: string[]; required: boolean };
    const PACK = [...b2b.fields, ...funding.fields] as PackField[];
    const file = readdirSync("supabase/migrations").find((f) => f.endsWith("_funding_c580_v19_fields.sql"));
    const added = (): PackField[] => JSON.parse(/\$json\$([\s\S]*?)\$json\$/.exec(readFileSync(`supabase/migrations/${file}`, "utf8"))?.[1] ?? "[]");
    const id = (f: PackField) => `${f.object}.${f.key}`;
    // the client's definitions as the staff page reads them (object, key, label, type, options, required) and hands them to the form
    const asPage = (rows: PackField[]): StaffFields => {
      const of = (object: string) => toFieldDefs(rows.filter((f) => f.object === object).map((f) => ({ ...f, options: f.options ?? null })));
      return { company: of("company"), contact: of("contact"), deal: of("opportunity") };
    };

    test("the migration adds v19's new fields exactly as the pack lists them: company 6, deal 10, contact 5", () => {
      expect(file).toBeDefined();
      const fields = added();
      expect(fields.map((f) => f.object)).toEqual([...Array(6).fill("company"), ...Array(10).fill("opportunity"), ...Array(5).fill("contact")]);
      // If a later pack version relabels one of these fields, copy the v19 list into this test; never edit the migration.
      expect(fields).toEqual(PACK.slice(55, 76));
    });

    test("the staff form saves the new answers on that client, which it refused as an unknown field before", () => {
      const saved = staffRecords(FULL, TODAY);
      if (!saved.ok) throw new Error("valid");
      const fields = added();
      const keys = new Set(fields.map(id));
      const v18 = PACK.filter((f) => !keys.has(id(f)));
      expect(staffCustom(asPage(v18), saved, { company: {}, contact: {}, deal: {} })).toMatchObject({
        ok: false,
        fieldErrors: { business_zip: "Unknown field", annual_sales: "Unknown field", home_phone: "Unknown field" },
      });
      expect(staffCustom(asPage([...v18, ...fields]), saved, { company: {}, contact: {}, deal: {} })).toMatchObject({
        ok: true,
        company: { business_zip: "33602", incorporation_state: "DE" },
        deal: { annual_revenue_stated: "1080000.00", property_type: "Rent", seasonal_business: false },
        contact: { home_phone: "+18135550123", home_state: "FL" },
      });
    });
  });
});
