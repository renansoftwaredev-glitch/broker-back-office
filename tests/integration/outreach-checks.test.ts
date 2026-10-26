// Task R6b-1 (fix round 1, Ruling EN444): the fact sheet read from the local database through the service role's scopedDb (lead facts,
// contract v2 findings, the run's area), and a check saved as revisions through outreach_check_save, with its sender. No model is called.
import { afterAll, beforeAll, expect, test } from "vitest";
import { runChecks, saveCheck } from "@/lib/outreach/checks-pipeline";
import { loadCompanyFacts } from "@/lib/outreach/company-facts";
import { buildFactSheet, type FactSheet } from "@/lib/outreach/fact-sheet";
import type { CheckCtx } from "@/lib/outreach/rules-check";
import { contentSha256, type DraftStructure, type RenderCtx } from "@/lib/outreach/structure";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, ok, superuserQuery } from "./db";

const admin = localAdmin();
const DAY = 86_400_000;
let fx: Fixture;
let ownerBefore: number | null;
let own: number;
let leadId: number;
let findingId: number;
let licenceId: number;
let senderId: string;

const slots = (o: Record<string, string>) => Object.entries(o).map(([name, value]) => ({ name, value }));
const ctx = (over: Partial<CheckCtx> = {}): CheckCtx => ({ kind: "draft", step: 1, earlierStepSent: false, conversationOnRecord: false, names: [], replyText: null, ...over });

beforeAll(async () => {
  fx = await Fixture.create(admin);
  own = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Trifecta", pack_key: "ai-agency", pack_version: 1 }).select("id").single(), "make the client").id;
  await fx.ownAccount(own);
  ownerBefore = (superuserQuery("select own_agency_id from private.platform_settings") as { own_agency_id: number | null }[])[0]!.own_agency_id;
  expect((await admin.rpc("platform_owner_set", { p_agency_id: fx.agencyId })).error).toBeNull(); // Trifecta's agency, for this file
  // the person the drafts are checked as sent by
  const user = await admin.auth.admin.createUser({ email: `sender-${Date.now()}@example.test`, password: crypto.randomUUID(), email_confirm: true });
  if (user.error) throw new Error(`could not make the sender: ${user.error.code}`);
  senderId = user.data.user.id;
  // a sender must reach the account (fix round 2, EN446 N-6): an owner of the agency
  ok(await admin.from("agency_members").insert({ agency_id: fx.agencyId, user_id: senderId, role: "owner" }).select("id"), "make the sender a member");

  const company = ok(await admin.from("companies").insert({ client_id: own, name: "Harbor Air", domain: "harbor-air.example" }).select("id").single(), "make the company").id;
  const contact = ok(await admin.from("contacts").insert({ client_id: own, first_name: "Maria", company_id: company }).select("id").single(), "make the contact").id;
  const run = ok(await admin.from("outbound_runs").insert({
    client_id: own, kind: "prospecting", name: "Tampa trades", trades: ["hvac", "plumbing"],
    coverage_plan: { areas: [{ key: "tampa-bay", name: "Tampa Bay", state: "FL" }], current: 0 },
  }).select("id").single(), "make the run").id;
  // the Google match is stored now (migration outbound_place_id), and still never reaches the sheet
  leadId = ok(await admin.from("outbound_leads").insert({ client_id: own, run_id: run, company_id: company, contact_id: contact, state: "ready", place_id: "ChIJgoogleOnly123" })
    .select("id").single(), "make the lead").id;
  // one shape for every row (a batch insert sends the union of the keys, so a key left out would be written as null)
  const fact = (kind: string, value: Record<string, string>, source_kind: string, personal = false, expires_at: string | null = null) =>
    ({ client_id: own, lead_id: leadId, kind, value, source_kind, personal, expires_at });
  const facts = ok(await admin.from("lead_facts").insert([
    fact("trade", { trade: "hvac" }, "overture"),
    fact("location", { city: "Tampa", county: "Hillsborough County", state: "FL" }, "overture"),
    fact("licence", { label: "Licence", board: "dbpr_construction", number: "CAC1810001" }, "person"),
    fact("email", { label: "Email", text: "maria.private@example.test" }, "site", true),
    fact("hours", { label: "Hours", text: "Monday to Friday" }, "site", false, new Date(Date.now() - DAY).toISOString()),
  ]).select("id, kind"), "add the lead's facts");
  licenceId = facts.find((f) => f.kind === "licence")!.id;

  // a light audit that read the site: one current gap and one older than 30 days
  const audit = ok(await admin.from("business_audits").insert({ client_id: own, company_id: company, url: "https://harbor-air.example/", mode: "light", status: "auto_done" })
    .select("id").single(), "make the light audit").id;
  const evidence = ok(await admin.from("business_audit_evidence").insert({
    client_id: own, audit_id: audit, check_key: "booking", kind: "pages_read", pages: ["https://harbor-air.example/"], captured_at: new Date().toISOString(),
  }).select("id").single(), "its evidence").id;
  const findings = ok(await admin.from("business_audit_findings").insert([
    { client_id: own, audit_id: audit, company_id: company, check_key: "booking", key: "no_online_booking", kind: "lack", severity: 3,
      sentence: "We did not find a way to book online on the pages we read.", evidence_ids: [evidence], measured_at: new Date(Date.now() - DAY).toISOString() },
    { client_id: own, audit_id: audit, company_id: company, check_key: "search", key: "no_title", kind: "lack", severity: 2,
      sentence: "The home page has no page title.", evidence_ids: [evidence], measured_at: new Date(Date.now() - 40 * DAY).toISOString() },
  ]).select("id, key"), "its findings");
  findingId = findings.find((f) => f.key === "no_online_booking")!.id;
}, 60_000);

afterAll(async () => {
  expect((await admin.rpc("platform_owner_set", { p_agency_id: ownerBefore as number })).error).toBeNull(); // the setting as it was
  await fx?.cleanup();
  if (senderId) await admin.auth.admin.deleteUser(senderId);
}, 60_000);

const sheetNow = () => buildFactSheet(scopedDb(admin, own), leadId, loadCompanyFacts(new Date()));

test("the sheet: the business, its place, the lead's trade and the run's area, current findings and lead facts, never Google's values", async () => {
  const sheet = await sheetNow();
  expect(sheet.business).toEqual({ name: "Harbor Air", domain: "harbor-air.example", city: "Tampa", county: "Hillsborough County", state: "FL" });
  expect(sheet.contactFirstName).toBe("Maria");
  expect(sheet.trade).toEqual({ key: "hvac", name: "HVAC", words: ["HVAC", "heating", "cooling", "air conditioning", "AC"] }); // the lead's, not the run's two
  expect(sheet.area).toEqual({ key: "tampa-bay", name: "Tampa Bay" }); // the run's current area
  expect(sheet.facts.map((f) => [f.id, f.kind, f.key, f.check, f.source])).toEqual([
    [`finding:${findingId}`, "finding", "no_online_booking", "booking", "light audit"], // the 40-day-old gap is re-checked before it is quoted, so it is not here
    [`fact:${licenceId}`, "lead", "licence", null, "person"], // the personal address and the expired fact never reach the writer
  ]);
  expect(sheet.facts[0]).toMatchObject({ text: "We did not find a way to book online on the pages we read.", need: "A way to book online, any hour", topic: "online booking and after-hours" });
  expect(sheet.facts[1]!.text).toBe("Licence: dbpr_construction, CAC1810001");
  expect(JSON.stringify(sheet)).not.toContain("maria.private");
  expect(JSON.stringify(sheet)).not.toContain("ChIJgoogleOnly123");
  expect(sheet.company.map((f) => f.id)).toEqual(["company_name"]);
});

test("a lead of another account is not found through this account's scopedDb", async () => {
  await expect(buildFactSheet(scopedDb(admin, own + 1_000_000), leadId, [])).rejects.toThrow("P0002");
});

test("a draft checked against the sheet is saved as revisions with its sender; it is not passed while the Fact check is pending", async () => {
  const sheet: FactSheet = await sheetNow();
  const structure: DraftStructure = {
    subject: { phrase: "subject_site", slots: slots({ business_name: "Harbor Air" }) },
    sentences: [
      { phrase: "greet_name", slots: slots({ first_name: "Maria" }) },
      { phrase: "intro", slots: slots({ sender_first_name: "Dana", company_name: "Trifecta" }) },
      { text: "Your site has no way to book online.", facts: [`finding:${findingId}`] },
      { phrase: "close_reply", slots: [] },
    ],
  };
  const render: RenderCtx = { sender: { personId: senderId, firstName: "Dana", name: "Dana Reyes" }, postalAddress: "100 Example Way, Tampa, FL 33602", unsubscribeLink: "https://unsubscribe.example/u/T", previous: null };
  const result = await runChecks({ structure, sheet, ctx: ctx(), render });
  expect(result.rules).toEqual([]);
  const db = scopedDb(admin, own);
  const first = await saveCheck(db, { leadId, key: { kind: "draft", step: 1 }, result });
  const second = await saveCheck(db, { leadId, key: { kind: "draft", step: 1 }, result });
  const rows = ok(await admin.from("outreach_checks").select("id, revision, superseded_by, passed, rules_result, fact_result, company_name, sender_id, content_sha256, structure")
    .eq("lead_id", leadId).order("revision"), "read the checks");
  expect(rows.map((r) => [r.id, r.revision, r.superseded_by, r.passed, r.rules_result, r.fact_result, r.company_name, r.sender_id])).toEqual([
    [first, 1, second, false, "passed", null, "Trifecta", senderId],
    [second, 2, null, false, "passed", null, "Trifecta", senderId],
  ]);
  expect(rows[1]!.content_sha256).toBe(contentSha256(result.rendered!));
  expect(rows[1]!.structure).toEqual(structure);
});

test("a refused draft is stored as refused; an account that is not Trifecta's own saves nothing (OB001); another contact's run is refused (22023)", async () => {
  const sheet = await sheetNow();
  const structure: DraftStructure = { subject: { phrase: "subject_site", slots: slots({ business_name: "Harbor Air" }) }, sentences: [{ text: "We cut missed calls 40%.", facts: [] }] };
  const render: RenderCtx = { sender: null, postalAddress: null, unsubscribeLink: "https://unsubscribe.example/u/T", previous: null };
  const result = await runChecks({ structure, sheet, ctx: ctx({ step: 2, earlierStepSent: true }), render });
  const id = await saveCheck(scopedDb(admin, own), { leadId, key: { kind: "draft", step: 2 }, result });
  const row = ok(await admin.from("outreach_checks").select("rules_result, rules_problems, passed").eq("id", id).single(), "read the check");
  expect(row.rules_result).toBe("refused");
  expect((row.rules_problems as { code: string }[]).map((p) => p.code)).toEqual(expect.arrayContaining(["UNBOUND", "COMPANY_CLAIM", "UNLISTED", "FOOTER"]));
  expect(row.passed).toBe(false);
  const other = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "A client account" }).select("id").single(), "make a client account").id;
  await expect(saveCheck(scopedDb(admin, other), { leadId, key: { kind: "draft", step: 3 }, result })).rejects.toThrow("OB001");
  // review M6: an answer to a message of another contact is refused
  const stranger = ok(await admin.from("contacts").insert({ client_id: own, first_name: "Ben" }).select("id").single(), "another contact").id;
  const message = ok(await admin.from("messages").insert({ client_id: own, contact_id: stranger, channel: "email", direction: "in", purpose: "transactional", status: "received", body: "Hello" })
    .select("id").single(), "their message").id;
  await expect(saveCheck(scopedDb(admin, own), { leadId, key: { kind: "answer", replyMessageId: message }, result })).rejects.toThrow("22023");
});
