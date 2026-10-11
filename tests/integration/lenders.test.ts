import { afterAll, beforeAll, expect, test } from "vitest";
import { addLenderDirectory, loadBroker } from "@/lib/data/lenders";
import { DIRECTORY } from "@/lib/funding/programs";
import { Fixture, ok } from "./db";

// Loading the program directory (Funding Task 21, carry 2) runs the same function the action runs, against the real tables: every row the
// directory gives passes the lender tables' checks, and a second load adds only what is missing and changes nothing that is there.

let fx: Fixture;
let clientId: number;
const LENDERS = new Set(DIRECTORY.map((p) => p.lender)).size;
const ITEMS = DIRECTORY.reduce((n, p) => n + p.criteria.length, 0);

const count = async (table: "lenders" | "lender_programs" | "lender_criteria") => {
  const { count: n, error } = await fx.admin.from(table).select("id", { count: "exact", head: true }).eq("client_id", clientId);
  if (error) throw new Error(`could not count ${table}: ${error.code}`);
  return n;
};
const lenderNamed = async (name: string) => ok(await fx.admin.from("lenders").select("*").match({ client_id: clientId, name }).maybeSingle(), `read ${name}`);

beforeAll(async () => {
  fx = await Fixture.create();
  clientId = (await fx.client("Lenders", { connect: false, vault: false })).id;
  // made after the plans migration, so the launch backfill did not make it an own account: mark it as one (plans Task 8, PE1)
  ok(await fx.admin.from("client_plans").upsert({ client_id: clientId, internal: true }, { onConflict: "client_id" }).select("client_id"), "mark an own account");
});
afterAll(async () => {
  await fx.cleanup();
});

test("the first load adds every program, its lender once as a prospect, and every criteria item with its sources", async () => {
  expect(await addLenderDirectory(fx.admin, clientId)).toEqual({ added: DIRECTORY.length, error: null });
  expect([await count("lenders"), await count("lender_programs"), await count("lender_criteria")]).toEqual([LENDERS, DIRECTORY.length, ITEMS]);
  const fora = await lenderNamed("Fora Financial");
  expect(fora).toMatchObject({ status: "prospect", class: "mca" });
  const criteria = ok(await fx.admin.from("lender_criteria").select("min_annual_revenue_cents, sources").match({ client_id: clientId, lender_id: fora.id, product: "Merchant cash advance" }).single(), "read Fora's criteria");
  expect(criteria.min_annual_revenue_cents).toBe(24_000_000);
  expect(criteria.sources).toMatchObject({ min_annual_revenue_cents: { source: "Fora Financial requirements page ($240,000 a year)", verified_on: "2026-10-08" } });
});

test("a lender edited after the first load keeps the edit after a second load, and nothing is added twice", async () => {
  const fora = await lenderNamed("Fora Financial");
  ok(await fx.admin.from("lenders").update({ class: "term", turn_time_hours: 6, conduct_notes: "Edited by staff" }).eq("id", fora.id).select("id"), "edit Fora");
  ok(
    await fx.admin.from("lender_criteria").update({ min_months: 12 }).match({ client_id: clientId, lender_id: fora.id, product: "Merchant cash advance" }).select("id"),
    "edit Fora's criteria",
  );
  // a lender renamed since the first load is not added again under its old name: its programs are already loaded
  const kapitus = await lenderNamed("Kapitus");
  ok(await fx.admin.from("lenders").update({ name: "Kapitus (renamed)" }).eq("id", kapitus.id).select("id"), "rename Kapitus");

  expect(await addLenderDirectory(fx.admin, clientId)).toEqual({ added: 0, error: null });
  expect(await lenderNamed("Fora Financial")).toMatchObject({ class: "term", turn_time_hours: 6, conduct_notes: "Edited by staff", status: "prospect" });
  const criteria = ok(await fx.admin.from("lender_criteria").select("min_months").match({ client_id: clientId, lender_id: fora.id, product: "Merchant cash advance" }).single(), "read");
  expect(criteria.min_months).toBe(12);
  const old = await fx.admin.from("lenders").select("id").match({ client_id: clientId, name: "Kapitus" });
  expect(old).toMatchObject({ error: null, data: [] });
  expect([await count("lenders"), await count("lender_programs"), await count("lender_criteria")]).toEqual([LENDERS, DIRECTORY.length, ITEMS]);
});

test("a program removed since is added back to its lender, and only it", async () => {
  ok(await fx.admin.from("lender_programs").delete().match({ client_id: clientId, key: "fora_financial_broker" }).select("id"), "remove Fora's program");
  expect(await addLenderDirectory(fx.admin, clientId)).toEqual({ added: 1, error: null });
  const fora = await lenderNamed("Fora Financial");
  const program = ok(await fx.admin.from("lender_programs").select("lender_id").match({ client_id: clientId, key: "fora_financial_broker" }).single(), "read the program");
  expect(program.lender_id).toBe(fora.id);
  expect([await count("lenders"), await count("lender_programs")]).toEqual([LENDERS, DIRECTORY.length]);
  // fix round 1, M8: this load ran the lender and criteria upserts for Fora (its program was missing), and they changed nothing there
  expect(fora).toMatchObject({ class: "term", turn_time_hours: 6, conduct_notes: "Edited by staff", status: "prospect" });
  const criteria = ok(await fx.admin.from("lender_criteria").select("min_months").match({ client_id: clientId, lender_id: fora.id, product: "Merchant cash advance" }).single(), "read");
  expect(criteria.min_months).toBe(12);
});

// Task 23 (carry 12): the broker profile's "Submissions in the last 30 days" counts the client's real submissions, by the day each was
// sent: one sent today counts; one sent 40 days ago and one packaged but never sent do not.
test("Submissions in the last 30 days counts the submissions sent in that window", async () => {
  const today = new Date().toISOString().slice(0, 10);
  const contact = ok(await fx.admin.from("contacts").insert({ client_id: clientId, first_name: "Robin" }).select("id").single(), "make a contact");
  const pipeline = ok(await fx.admin.from("pipelines").insert({ client_id: clientId, key: "business_funding", name: "Business funding" }).select("id").single(), "make a pipeline");
  const stage = ok(await fx.admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipeline.id, key: "submitted", name: "Submitted" }).select("id").single(), "make a stage");
  const deal = ok(
    await fx.admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline.id, stage_id: stage.id, contact_id: contact.id, name: "Robin's line" }).select("id").single(),
    "make a deal",
  );
  const lender = await lenderNamed("Fora Financial");
  const row = { client_id: clientId, opportunity_id: deal.id, lender_id: lender.id, product: "Term loan", authorization_ids: [] };
  ok(
    await fx.admin
      .from("submissions")
      .insert([
        { ...row, status: "submitted", submitted_at: new Date().toISOString() },
        { ...row, status: "submitted", submitted_at: new Date(Date.now() - 40 * 86_400_000).toISOString() },
        { ...row, status: "packaged" },
      ])
      .select("id"),
    "record three submissions",
  );
  expect((await loadBroker(fx.admin, clientId, today)).figures.submissions30d).toBe(1);
});
