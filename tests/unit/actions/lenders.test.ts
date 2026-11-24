import { readdirSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { AgreementForm } from "@/components/funding/agreement-form";
import { ChoiceBoxes } from "@/components/funding/criteria-form";
import { LendersTable } from "@/components/funding/lender-form";
import { CODE_MESSAGES } from "@/lib/actions/common";
import {
  type AgreementInput, type CommissionRuleInput, type CriteriaInput, type LenderInput, loadLenderDirectory, saveAgreement, saveCommissionRule, saveCriteria,
  saveLender, setLenderStatus,
} from "@/lib/actions/lenders";
import { directoryRows } from "@/lib/data/lenders";
import { LENDER_CLASS_LABELS } from "@/lib/funding/authorizations";
import {
  AGREEMENT_FILE, AGREEMENT_TERMS, agreementTermWords, CHANNELS, commissionRuleWords, CREDENTIALS_PASSWORD, CRITERIA, CRITERIA_COLUMNS, criterionFormValue, ENTITY_TYPES,
  LENDER_CLASSES, LENDER_STATUSES, MONEY_ONLY, NOT_STATED, percentFormValue, RENEWAL_CHECK_HINT, SOURCE_MISSING, type TermKey, termFormValue,
} from "@/lib/funding/lenders";
import { DIRECTORY } from "@/lib/funding/programs";
import { fake, failure, textOf } from "./fake-supabase";

beforeEach(() => {
  fake.reset();
  // made after the plans migration, so not an own account by the launch backfill: answer as one (plans Task 8, PE1)
  fake.allModulesOn(7);
  fake.ok("lenders.insert", [{ id: 5 }]);
  fake.ok("lenders.update", [{ id: 5 }]);
  fake.ok("lender_agreements.insert", [{ id: 8 }]);
  fake.ok("lender_agreements.update", [{ id: 8 }]);
  fake.ok("lender_commission_rules.insert", [{ id: 11 }]);
  fake.ok("lender_commission_rules.update", [{ id: 11 }]);
  fake.ok("lender_criteria.upsert", [{ id: 14 }]);
  fake.ok("rpc.client_powers", [{ admin: false, money: false, vault: false }]);
});

// ---------------------------------------------------------------- saveLender

const lender: LenderInput = {
  client_id: 7,
  name: " Example Capital ",
  class: "mca",
  channel: "portal",
  portal_url: "https://portal.example.com",
  credentials_location: "Agency password manager, entry Example",
  support_desk: "",
  turn_time_hours: "24",
  turn_time_source: "Partner manager, Oct 2026",
  bans_double_funding: "yes",
  conduct_notes: "",
  next_review_on: "2027-01-15",
  manager_contact_id: 3,
  backup_contact_id: null,
};

describe("saveLender", () => {
  test("adds a lender: blanks to null, yes to true; the status is never sent (it starts as prospect and changes through lender_set_status)", async () => {
    expect(await saveLender(lender)).toEqual({ ok: true, data: { id: 5 } });
    expect(fake.one("lenders.insert").payload).toEqual({
      client_id: 7,
      name: "Example Capital",
      class: "mca",
      channel: "portal",
      portal_url: "https://portal.example.com",
      credentials_location: "Agency password manager, entry Example",
      support_desk: null,
      turn_time_hours: 24,
      turn_time_source: "Partner manager, Oct 2026",
      bans_double_funding: true,
      conduct_notes: null,
      next_review_on: "2027-01-15",
      manager_contact_id: 3,
      backup_contact_id: null,
    });
  });

  test("saves one of the client's lenders by id, without its status", async () => {
    expect(await saveLender({ ...lender, id: 5, bans_double_funding: "" })).toEqual({ ok: true, data: { id: 5 } });
    const call = fake.one("lenders.update");
    expect(call.payload).not.toHaveProperty("status");
    expect(call.payload).toMatchObject({ bans_double_funding: null });
    expect(call.filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "id", 5]]));
  });

  test("a password is refused before the database, and the database's own check says the same", async () => {
    expect(await saveLender({ ...lender, credentials_location: "Password: hunter2" })).toEqual({
      ok: false,
      error: "Check the highlighted fields.",
      fieldErrors: { credentials_location: CREDENTIALS_PASSWORD },
    });
    expect(fake.all("lenders.insert")).toEqual([]);
    fake.fail("lenders.insert", failure("23514", 'new row for relation "lenders" violates check constraint "lenders_credentials_location_check"'));
    expect(await saveLender(lender)).toMatchObject({ fieldErrors: { credentials_location: CREDENTIALS_PASSWORD } });
  });

  test("a portal address starts with https://, the name is unique, and a sensitive number gets the existing message", async () => {
    expect(await saveLender({ ...lender, portal_url: "javascript:alert(1)" })).toMatchObject({ fieldErrors: { portal_url: "Use a web address that starts with https://" } });
    expect(await saveLender({ ...lender, class: "payday" as never })).toMatchObject({ fieldErrors: { class: "Choose a kind of lender from the list" } });
    fake.fail("lenders.insert", failure("23505"));
    expect(await saveLender(lender)).toMatchObject({ fieldErrors: { name: "This client already has a lender with this name" } });
    fake.fail("lenders.insert", failure("CR020"));
    expect(await saveLender({ ...lender, conduct_notes: "Owner SSN 123-45-6789" })).toEqual({ ok: false, error: CODE_MESSAGES.CR020 });
  });
});

// ---------------------------------------------------------------- setLenderStatus

describe("setLenderStatus", () => {
  test("calls lender_set_status, the only way a status changes", async () => {
    fake.ok("rpc.lender_set_status", null);
    expect(await setLenderStatus({ id: 5, status: "paused" })).toEqual({ ok: true, data: { id: 5 } });
    expect(fake.one("rpc.lender_set_status").payload).toEqual({ p_lender_id: 5, p_status: "paused" });
    expect(fake.all("lenders.update")).toEqual([]);
  });

  test("a status outside the five is refused before the database; a refusal from it says no access, never its text", async () => {
    expect(await setLenderStatus({ id: 5, status: "closed" as never })).toMatchObject({ ok: false, fieldErrors: { status: "Choose a status from the list" } });
    expect(fake.all("rpc.lender_set_status")).toEqual([]);
    fake.fail("rpc.lender_set_status", failure("42501", "client not found"));
    const result = await setLenderStatus({ id: 5, status: "offboarded" });
    expect(result).toEqual({ ok: false, error: "You do not have access to this client. Sign in again with MFA and retry." });
  });
});

// ---------------------------------------------------------------- saveAgreement

const blankTerms = Object.fromEntries(AGREEMENT_TERMS.map((t) => [t.key, ""])) as Record<TermKey, string>;
const agreement: AgreementInput = { client_id: 7, lender_id: 5, program_id: null, vault_document_id: null, status: "active", terms: blankTerms, section_refs: {} };

describe("saveAgreement", () => {
  test("an agreement with every term blank stores every term as null (not stated)", async () => {
    expect(await saveAgreement(agreement)).toEqual({ ok: true, data: { id: 8 } });
    const payload = fake.one("lender_agreements.insert").payload as Record<string, unknown>;
    for (const { key } of AGREEMENT_TERMS) expect(payload[key], key).toBeNull();
    expect(payload).toMatchObject({ client_id: 7, lender_id: 5, program_id: null, vault_document_id: null, status: "active", section_refs: {} });
  });

  test("stated terms are read by kind, and a section reference is kept for a stated term only", async () => {
    const terms = { ...blankTerms, signed_on: "2026-10-01", ends_on: "2027-09-30", notice_days: "30", auto_renew: "yes", extra_client_fee_allowed: "no", volume_minimum_cents: "250,000", exclusivity: " None " };
    await saveAgreement({ ...agreement, id: 8, vault_document_id: 40, terms, section_refs: { notice_days: " §4.2 ", term_months: "§2", exclusivity: "" } });
    const call = fake.one("lender_agreements.update");
    expect(call.payload).toMatchObject({
      signed_on: "2026-10-01", ends_on: "2027-09-30", notice_days: 30, auto_renew: true, extra_client_fee_allowed: false, volume_minimum_cents: 25_000_000,
      exclusivity: "None", term_months: null, vault_document_id: 40, section_refs: { notice_days: "§4.2" },
    });
    expect(call.filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "lender_id", 5], ["eq", "id", 8]]));
  });

  test("dates are before 2200 and the end is not before the signing; the database's own refusals land on the same fields", async () => {
    expect(await saveAgreement({ ...agreement, terms: { ...blankTerms, ends_on: "2207-12-31" } })).toMatchObject({ fieldErrors: { "terms.ends_on": "Use a date before 2200" } });
    expect(await saveAgreement({ ...agreement, terms: { ...blankTerms, signed_on: "2026-10-01", ends_on: "2026-09-30" } })).toMatchObject({
      fieldErrors: { "terms.ends_on": "The end date is on or after the signing date" },
    });
    expect(fake.all("lender_agreements.insert")).toEqual([]);
    fake.fail("lender_agreements.insert", failure("23514", 'new row for relation "lender_agreements" violates check constraint "lender_agreements_ends_on_bound_check"'));
    expect(await saveAgreement(agreement)).toMatchObject({ fieldErrors: { "terms.ends_on": "Use a date before 2200" } });
  });

  test("a document that is not a lender agreement is refused in words (22023)", async () => {
    fake.fail("lender_agreements.insert", failure("22023"));
    expect(await saveAgreement({ ...agreement, vault_document_id: 41 })).toMatchObject({ fieldErrors: { vault_document_id: AGREEMENT_FILE } });
  });

  // Task QF-2 (QA-1 F4): an agreement file is its own lender's (lender_agreement_retain)
  test("another lender's agreement file is refused in words on the file (CR040)", async () => {
    fake.fail("lender_agreements.update", failure("CR040"));
    expect(await saveAgreement({ ...agreement, id: 8, vault_document_id: 41 })).toEqual({
      ok: false,
      error: "Check the highlighted fields.",
      fieldErrors: { vault_document_id: "This file is another lender's agreement. Choose one of this lender's files." },
    });
  });
});

// ---------------------------------------------------------------- saveCommissionRule

const rule: CommissionRuleInput = {
  client_id: 7, agreement_id: 8, product: "Merchant cash advance", position: "1", rate: "9.99", basis: "funded_amount",
  payout_timing: "Monthly", payout_days: "30", renewal_rate: "", section_ref: "§5",
};

describe("saveCommissionRule", () => {
  test("a staff member without money access cannot change a commission rule", async () => {
    expect(await saveCommissionRule(rule)).toEqual({ ok: false, error: MONEY_ONLY });
    expect(fake.all("lender_commission_rules.insert")).toEqual([]);
    // and when the database refuses it (the money rule, 42501), the same words
    fake.ok("rpc.client_powers", [{ admin: false, money: true, vault: false }]);
    fake.fail("lender_commission_rules.insert", failure("42501"));
    expect(await saveCommissionRule(rule)).toEqual({ ok: false, error: MONEY_ONLY });
  });

  test("a money holder adds a rule: a percent to basis points, blanks to null, every product when none is chosen", async () => {
    fake.ok("rpc.client_powers", [{ admin: false, money: true, vault: false }]);
    expect(await saveCommissionRule(rule)).toEqual({ ok: true, data: { id: 11 } });
    expect(fake.one("rpc.client_powers").payload).toEqual({ p_client_id: 7 });
    expect(fake.one("lender_commission_rules.insert").payload).toEqual({
      client_id: 7, agreement_id: 8, product: "Merchant cash advance", position: 1, rate_bp: 999, basis: "funded_amount", payout_timing: "Monthly",
      payout_days: 30, renewal_rate_bp: null, section_ref: "§5",
    });
    await saveCommissionRule({ ...rule, id: 11, product: "", position: "", rate: "100.01" });
    expect(fake.all("lender_commission_rules.update")).toEqual([]);
    await saveCommissionRule({ ...rule, id: 11, product: "", position: "", rate: "10%" });
    expect(fake.one("lender_commission_rules.update").payload).toMatchObject({ product: null, position: null, rate_bp: 1000 });
  });
});

// ---------------------------------------------------------------- saveCriteria

const criteria = (change: Partial<CriteriaInput> = {}): CriteriaInput => ({
  client_id: 7,
  lender_id: 5,
  product: "Merchant cash advance",
  values: { min_months: "6", min_avg_deposits_cents: "15,000", max_dti_bp: "40.5", excluded_states: "nv, ND", excluded_industries: "Cannabis\n\nFirearms ", entity_types: ["LLC", "Corporation"] },
  sources: {
    min_months: { source: "https://lender.example.com/requirements", verified_on: "2026-10-08" },
    min_avg_deposits_cents: { source: "Partner manager, by email", verified_on: "2026-10-08" },
    max_dti_bp: { source: "Agreement §3", verified_on: "2026-10-01" },
    excluded_states: { source: "Agreement §3", verified_on: "2026-10-01" },
    excluded_industries: { source: "Agreement §3", verified_on: "2026-10-01" },
    entity_types: { source: "Agreement §3", verified_on: "2026-10-01" },
    min_score: { source: "an unstated criterion's source is dropped", verified_on: "2026-10-01" },
  },
  ...change,
});

describe("saveCriteria", () => {
  test("criteria without a source are refused with a field error", async () => {
    const result = await saveCriteria(criteria({ sources: { min_avg_deposits_cents: { source: "Partner manager", verified_on: "2026-10-08" }, min_months: { source: " ", verified_on: "2026-10-08" } } }));
    expect(result).toMatchObject({ ok: false, fieldErrors: { "sources.min_months": SOURCE_MISSING, "sources.max_dti_bp": SOURCE_MISSING, "sources.entity_types": SOURCE_MISSING } });
    expect(result.ok ? {} : result.fieldErrors).not.toHaveProperty("sources.min_avg_deposits_cents");
    expect(fake.all("lender_criteria.upsert")).toEqual([]);
  });

  test("each source has the day it was checked, and a web address starts with https://", async () => {
    const result = await saveCriteria(criteria({
      values: { min_months: "6", min_score: "570" },
      sources: { min_months: { source: "http://lender.example.com", verified_on: "2026-10-08" }, min_score: { source: "Fora page", verified_on: "2026-02-30" } },
    }));
    expect(result).toMatchObject({
      fieldErrors: { "sources.min_months": "A web address here starts with https://", "sources.min_score.verified_on": "Say the day you checked it" },
    });
  });

  test("dollars to cents, a percent to basis points, lists cleaned, blanks to null, sources kept for stated criteria only", async () => {
    expect(await saveCriteria(criteria())).toEqual({ ok: true, data: { id: 14 } });
    const call = fake.one("lender_criteria.upsert");
    expect(call.options).toEqual({ onConflict: "client_id,lender_id,product" });
    const row = call.payload as Record<string, unknown>;
    expect(row).toMatchObject({
      client_id: 7, lender_id: 5, product: "Merchant cash advance", min_months: 6, min_avg_deposits_cents: 1_500_000, max_dti_bp: 4050,
      excluded_states: ["NV", "ND"], excluded_industries: ["Cannabis", "Firearms"], entity_types: ["LLC", "Corporation"], min_score: null, bankruptcy_rule: null,
    });
    for (const { key } of CRITERIA) expect(row, key).toHaveProperty(key);
    expect(Object.keys(row.sources as object).sort()).toEqual(["entity_types", "excluded_industries", "excluded_states", "max_dti_bp", "min_avg_deposits_cents", "min_months"]);
  });

  test("entity types are only the funding pack's six; states are real two-letter codes; the smallest amount is not above the largest", async () => {
    expect(await saveCriteria(criteria({ values: { entity_types: ["LLC", "Trust"] } }))).toMatchObject({ fieldErrors: { "values.entity_types": "Choose entity types from the list" } });
    // grants Task 2 fix round 1: grant evidence is never a lender's required document (the checklist does not offer it either)
    expect(await saveCriteria(criteria({ values: { required_documents: ["bank_statement", "grant_evidence"] } }))).toMatchObject({
      fieldErrors: { "values.required_documents": "Choose documents from the list" },
    });
    expect(await saveCriteria(criteria({ values: { excluded_states: "NV, Nevada" } }))).toMatchObject({ fieldErrors: { "values.excluded_states": "Use two-letter state codes, such as NV, ND" } });
    const sourced = { source: "Agreement §3", verified_on: "2026-10-01" };
    expect(await saveCriteria(criteria({ values: { min_amount_cents: "50000", max_amount_cents: "5000" }, sources: { min_amount_cents: sourced, max_amount_cents: sourced } }))).toMatchObject({
      fieldErrors: { "values.max_amount_cents": "The largest amount is at least the smallest" },
    });
    expect(fake.all("lender_criteria.upsert")).toEqual([]);
  });

  test("the database's source check lands on every stated criterion's source", async () => {
    fake.fail("lender_criteria.upsert", failure("23514", 'new row for relation "lender_criteria" violates check constraint "lender_criteria_sourced_check"'));
    const result = await saveCriteria(criteria({ values: { min_months: "6" } }));
    expect(result).toMatchObject({ ok: false, fieldErrors: { "sources.min_months": SOURCE_MISSING } });
  });

  test("a URL kept from the research stays with an unchanged source", async () => {
    await saveCriteria(criteria({ values: { min_months: "6" }, sources: { min_months: { source: "Fora Financial requirements page", url: "https://www.forafinancial.com/requirements/", verified_on: "2026-10-08" } } }));
    expect((fake.one("lender_criteria.upsert").payload as { sources: unknown }).sources).toEqual({
      min_months: { source: "Fora Financial requirements page", url: "https://www.forafinancial.com/requirements/", verified_on: "2026-10-08" },
    });
  });
});

// ---------------------------------------------------------------- loading the directory (carry 2)

describe("loadLenderDirectory", () => {
  test("a staff member gets the owners-and-admins answer and nothing is written", async () => {
    fake.ok("clients.select", { pack_key: "funding" });
    expect(await loadLenderDirectory({ client_id: 7 })).toEqual({ ok: false, error: "Only owners and admins can load the programs." });
    expect(fake.all("lenders.upsert")).toEqual([]);
  });

  test("an owner loads what is missing: lenders by name, then programs by key, then criteria by lender and product, never overwriting", async () => {
    fake.ok("clients.select", { pack_key: "funding" });
    fake.ok("rpc.client_powers", [{ admin: true, money: true, vault: true }]);
    fake.ok("lender_programs.select", [{ key: "kapitus_sales_partner" }]);
    const names = [...new Set(DIRECTORY.map((p) => p.lender))];
    fake.ok("lenders.select", names.map((name, i) => ({ id: 100 + i, name })));
    fake.ok("lender_programs.upsert", DIRECTORY.slice(1).map((_, i) => ({ id: i + 1 })));
    expect(await loadLenderDirectory({ client_id: 7 })).toEqual({ ok: true, data: { added: DIRECTORY.length - 1, kept: 1 } });
    for (const key of ["lenders.upsert", "lender_programs.upsert", "lender_criteria.upsert"]) expect(fake.one(key).options, key).toMatchObject({ ignoreDuplicates: true });
    const programs = fake.one("lender_programs.upsert").payload as { key: string; client_id: number; lender_id: number }[];
    expect(programs.map((p) => p.key)).not.toContain("kapitus_sales_partner");
    expect(programs.every((p) => p.client_id === 7 && p.lender_id >= 100)).toBe(true);
  });

  test("a client that is not on the funding pack is refused", async () => {
    fake.ok("clients.select", { pack_key: "credit-repair" });
    fake.ok("rpc.client_powers", [{ admin: true, money: true, vault: true }]);
    expect(await loadLenderDirectory({ client_id: 7 })).toEqual({ ok: false, error: "Lenders are for clients on the funding pack." });
  });

  test("the mapping: one prospect lender per name with its class, one program per row, one criteria row per item with its sources", () => {
    const rows = directoryRows(DIRECTORY);
    const names = [...new Set(DIRECTORY.map((p) => p.lender))];
    expect(rows.lenders.map((l) => l.name)).toEqual(names);
    expect(rows.lenders.every((l) => l.status === "prospect" && LENDER_CLASSES.includes(l.class))).toBe(true);
    expect(rows.lenders.find((l) => l.name === "Kapitus")).toEqual({ name: "Kapitus", class: "mca", status: "prospect" });
    expect(rows.programs).toHaveLength(DIRECTORY.length);
    const fora = DIRECTORY.find((p) => p.key === "fora_financial_broker")!;
    expect(rows.programs.find((p) => p.row.key === fora.key)).toEqual({
      lender: fora.lender,
      row: {
        key: fora.key, name: fora.name, type: fora.type, url: fora.url, verified_on: fora.verified_on, gates: fora.gates, products: fora.products,
        reply_hours: fora.reply_hours, reply_text: fora.reply_text, reply_source: fora.reply_source, method: fora.method, questions: fora.questions,
      },
    });
    expect(rows.criteria).toHaveLength(DIRECTORY.reduce((n, p) => n + p.criteria.length, 0));
    const foraMca = rows.criteria.find((c) => c.lender === fora.lender && c.row.product === "Merchant cash advance")!;
    expect(foraMca.row).toMatchObject({ min_months: 6, min_annual_revenue_cents: 24_000_000 });
    expect(foraMca.row.sources.min_months).toEqual({ source: "Fora Financial requirements page", url: "https://www.forafinancial.com/requirements/", verified_on: "2026-10-08" });
  });
});

// ---------------------------------------------------------------- words, never codes (carry 3)

describe("the lender screens say words, never codes", () => {
  test("no class, status or channel code reaches the rendered list", () => {
    const rows = LENDER_CLASSES.flatMap((cls, i) =>
      LENDER_STATUSES.map((status, j) => ({
        id: i * 10 + j + 1, name: `Lender ${i}-${j}`, class: cls, status, channel: CHANNELS[j % CHANNELS.length]!, turn_time_hours: j === 0 ? null : 24, hasActiveAgreement: (i + j) % 2 === 0,
      })),
    );
    const html = renderToStaticMarkup(createElement(LendersTable, { clientId: 7, lenders: rows }));
    const text = html.replace(/<[^>]+>/g, " ");
    const cells = [...html.matchAll(/<t[dh][^>]*>(.*?)<\/t[dh]>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, "").trim());
    const codes: string[] = [...LENDER_CLASSES, ...LENDER_STATUSES, ...CHANNELS];
    expect(cells.filter((cell) => codes.includes(cell))).toEqual([]); // no cell is a code
    for (const code of codes.filter((c) => c.includes("_") || c === "mca")) expect(text, code).not.toContain(code); // nor holds one
    expect(cells).toContain("Lender portal");
    for (const label of Object.values(LENDER_CLASS_LABELS)) expect(text).toContain(label);
    for (const words of ["Paused: left out of matching; open files continue", "Offboarded: records kept", "Not applied yet — see how to join", "Applying", "Active — no signed agreement on file yet"])
      expect(text).toContain(words);
    expect(text).toContain(NOT_STATED); // a turn time nobody stated
  });

  test("an agreement with no term stated reads not stated for every term, and a section reference shows beside a stated term only", () => {
    const blank = Object.fromEntries(AGREEMENT_TERMS.map((t) => [t.key, null])) as Record<TermKey, null>;
    expect(agreementTermWords(blank, { notice_days: "§4.2" }).map((t) => [t.value, t.section])).toEqual(AGREEMENT_TERMS.map(() => [NOT_STATED, null]));
    const words = agreementTermWords({ ...blank, notice_days: 30, auto_renew: false, volume_minimum_cents: 25_000_000, ends_on: "2027-09-30" }, { notice_days: "§4.2" });
    expect(words.find((t) => t.key === "notice_days")).toMatchObject({ value: "30 days", section: "§4.2" });
    expect(words.find((t) => t.key === "auto_renew")).toMatchObject({ value: "No", section: null });
    expect(words.find((t) => t.key === "volume_minimum_cents")?.value).toBe("$250,000.00");
    expect(words.find((t) => t.key === "ends_on")?.value).toBe("Sep 30, 2027");
  });

  // F2-3 (spec §13; fix round 1, EN877): Mark funded reads this term as days from funding to the renewal check, not as the agreement's own
  // renewal; F2-F: the hint in §13's words, now that the funded offer's payment schedule sets the check when it has one
  test("the renewal check term is named for what Mark funded uses it for, with its hint on the form", () => {
    const label = "Days after funding to check for a renewal";
    expect(AGREEMENT_TERMS.find((t) => t.key === "renewal_check_days")?.label).toBe(label);
    expect(RENEWAL_CHECK_HINT).toBe("Used only when the funded offer has no payment schedule. It is not this agreement's own renewal.");
    const form = textOf(renderToStaticMarkup(createElement(AgreementForm, { clientId: 1, lenderId: 2, agreement: null, programs: [], files: [] })));
    const at = form.indexOf(label);
    expect(at).toBeGreaterThan(-1);
    expect(form.indexOf(RENEWAL_CHECK_HINT, at)).toBeGreaterThan(at); // the hint sits on this field, before the next term
    expect(form.indexOf(RENEWAL_CHECK_HINT, at)).toBeLessThan(form.indexOf("Clawback window", at));
    expect(form).not.toContain("Check before it renews");
  });

  test("the criteria editor offers exactly the funding pack's six entity types", () => {
    const pack = JSON.parse(readFileSync("packs/overlays/funding.json", "utf8")) as { fields: { key: string; options?: string[] }[] };
    expect(ENTITY_TYPES).toEqual(pack.fields.find((f) => f.key === "entity_type")?.options);
  });

  test("every criterion column of the database's source check has a field, and no other", () => {
    const sql = readdirSync("supabase/migrations").filter((f) => /_lender/.test(f)).sort().map((f) => readFileSync(`supabase/migrations/${f}`, "utf8")).join("\n");
    const checks = [...sql.matchAll(/add constraint lender_criteria_sourced_check check \(public\.lender_criteria_sourced\(jsonb_build_object\(([\s\S]*?)\), sources\)\)/g)];
    const latest = checks.at(-1)![1]!;
    const keys = [...latest.matchAll(/'([a-z_0-9]+)'/g)].map((m) => m[1]);
    expect(CRITERIA.map((c) => c.key).sort()).toEqual(keys.sort());
  });
});

// ---------------------------------------------------------------- fix round 1 (review of e4e8717)

describe("fix round 1", () => {
  afterEach(() => vi.useRealTimers());

  test("M5: a checked-on day after tomorrow (UTC) is refused; today and tomorrow are accepted", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-10T23:30:00Z"));
    const at = (verified_on: string) => saveCriteria(criteria({ values: { min_months: "6" }, sources: { min_months: { source: "Agreement §3", verified_on } } }));
    expect(await at("2026-10-12")).toMatchObject({ ok: false, fieldErrors: { "sources.min_months.verified_on": "Use the day you checked it, today or earlier" } });
    expect(await at("2099-01-01")).toMatchObject({ ok: false, fieldErrors: { "sources.min_months.verified_on": "Use the day you checked it, today or earlier" } });
    expect(fake.all("lender_criteria.upsert")).toEqual([]);
    expect(await at("2026-10-11")).toEqual({ ok: true, data: { id: 14 } }); // tomorrow in UTC: a client ahead of UTC is already there
    expect(await at("2026-10-10")).toEqual({ ok: true, data: { id: 14 } });
  });

  test("M4: a source that starts with http is an https address, as the database checks", async () => {
    const at = (source: string) => saveCriteria(criteria({ values: { min_months: "6" }, sources: { min_months: { source, verified_on: "2026-10-01" } } }));
    expect(await at("http//lender.example.com")).toMatchObject({ fieldErrors: { "sources.min_months": "A web address here starts with https://" } });
    expect(await at("HTTPS://lender.example.com")).toMatchObject({ fieldErrors: { "sources.min_months": "A web address here starts with https://" } });
    expect(await at("https://lender.example.com")).toEqual({ ok: true, data: { id: 14 } });
  });

  test("M6: a rate with no basis says the basis is not stated", () => {
    const rule = { id: 1, product: null, position: null, rate_bp: 300, basis: null, payout_timing: null, payout_days: null, renewal_rate_bp: null, section_ref: null };
    expect(Object.fromEntries(commissionRuleWords(rule)).Rate).toBe("3% (basis not stated)");
    expect(Object.fromEntries(commissionRuleWords({ ...rule, basis: "funded_amount" })).Rate).toBe("3% of the funded amount");
  });

  test("M7: what an edit form shows for money and percents saves back to the same cents and basis points", async () => {
    // criteria: dollars and a percent
    const deposits = criterionFormValue("min_avg_deposits_cents", 1_500_000);
    const dti = criterionFormValue("max_dti_bp", 4050);
    expect([deposits, dti]).toEqual(["15000.00", "40.5"]);
    const sourced = { source: "Agreement §3", verified_on: "2026-10-01" };
    await saveCriteria(criteria({ values: { min_avg_deposits_cents: deposits, max_dti_bp: dti }, sources: { min_avg_deposits_cents: sourced, max_dti_bp: sourced } }));
    expect(fake.one("lender_criteria.upsert").payload).toMatchObject({ min_avg_deposits_cents: 1_500_000, max_dti_bp: 4050 });
    // an agreement's volume minimum
    const volume = termFormValue("money", 25_000_050);
    expect(volume).toBe("250000.50");
    await saveAgreement({ ...agreement, terms: { ...blankTerms, volume_minimum_cents: volume } });
    expect(fake.one("lender_agreements.insert").payload).toMatchObject({ volume_minimum_cents: 25_000_050 });
    // a commission rule's rates
    fake.ok("rpc.client_powers", [{ admin: false, money: true, vault: false }]);
    expect([percentFormValue(999), percentFormValue(1000), percentFormValue(null)]).toEqual(["9.99", "10", ""]);
    await saveCommissionRule({ ...rule, rate: percentFormValue(999), renewal_rate: percentFormValue(1000) });
    expect(fake.one("lender_commission_rules.insert").payload).toMatchObject({ rate_bp: 999, renewal_rate_bp: 1000 });
  });

  test("M10: a lender is saved, and its status changed, on funding clients only", async () => {
    fake.ok("clients.select", { pack_key: "credit-repair" });
    expect(await saveLender(lender)).toEqual({ ok: false, error: "Lenders are for clients on the funding pack." });
    expect(fake.all("lenders.insert")).toEqual([]);
    fake.ok("lenders.select", { client_id: 7 });
    expect(await setLenderStatus({ id: 5, status: "paused" })).toEqual({ ok: false, error: "Lenders are for clients on the funding pack." });
    expect(fake.all("rpc.lender_set_status")).toEqual([]);
    expect(fake.all("clients.select").at(-1)!.filters).toEqual(expect.arrayContaining([["eq", "id", 7]]));
    // a funding client goes on to the write
    fake.ok("clients.select", { pack_key: "funding" });
    fake.ok("rpc.lender_set_status", null);
    expect(await setLenderStatus({ id: 5, status: "paused" })).toEqual({ ok: true, data: { id: 5 } });
    expect(await saveLender(lender)).toEqual({ ok: true, data: { id: 5 } });
  });

  test("M11: the lender page sends the criteria columns, id, product and sources to the browser, and nothing else", () => {
    expect(CRITERIA_COLUMNS.split(", ")).toEqual(["id", "product", "sources", ...CRITERIA.map((c) => c.key)]);
  });
});

test("M9: a refused checkbox group marks its first box invalid and points every box at the error", () => {
  const html = (error: string | null) =>
    renderToStaticMarkup(createElement(ChoiceBoxes, { name: "c-entity_types", options: ["LLC", "Corporation"], chosen: ["LLC"], words: (o: string) => o, error }));
  const refused = html("Choose entity types from the list");
  const boxes = refused.match(/<input[^>]*>/g)!;
  expect(boxes).toHaveLength(2);
  expect(boxes[0]).toContain('aria-invalid="true"');
  expect(boxes[1]).not.toContain("aria-invalid");
  for (const box of boxes) expect(box).toContain('aria-describedby="c-entity_types-error"');
  expect(refused).toContain('id="c-entity_types-error" role="alert"');
  const fine = html(null);
  expect(fine).not.toContain("aria-invalid");
  expect(fine).not.toContain("aria-describedby");
  expect(fine).toContain("checked");
});
