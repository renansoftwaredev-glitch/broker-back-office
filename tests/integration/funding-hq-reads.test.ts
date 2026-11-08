// Task F1-2c: Funding HQ's reads through the API as the page makes them (hq.ts with the signed-in member's client): the route, the money and
// the scorecard for an owner, the owner filter, and a staff member without the money grant, who gets no money key and no money read. The
// fixtures are written with the service role; every member is signed in with TOTP (aal2).
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { hqMoney, hqRoute, hqScorecard } from "@/lib/funding/hq";
import { addDays } from "@/lib/time";
import { Fixture, localAdmin, type Member, ok } from "./db";

const admin = localAdmin();
let fx: Fixture;
let clientId = 0;
let owner: Member;
let staff: Member;
const today = new Date().toISOString().slice(0, 10);
const from = addDays(today, -40);

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`HQ reads ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding", timezone: "UTC" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId); // every module, the lender hub among them
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "business_funding", name: "Business funding" }).select("id").single(), "make a pipeline");
  const stage = ok(
    await admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipeline.id, key: "docs_needed", name: "Docs Needed", position: 1, kind: "open" }).select("id").single(),
    "make a stage",
  );
  owner = await fx.owner();
  staff = await fx.member("staff", [clientId]);
  ok(
    await admin
      .from("opportunities")
      .insert({ client_id: clientId, pipeline_id: pipeline.id, stage_id: stage.id, name: "Bakery file", owner_user_id: staff.id, custom: { amount_requested: 5000000 } })
      .select("id"),
    "make the open file",
  );
  ok(await admin.from("lenders").insert({ client_id: clientId, name: "Example Capital (Demo)", class: "term", status: "active" }).select("id"), "make a lender");
}, 120_000);

afterAll(async () => {
  await fx?.cleanup();
});

test("the owner reads the route with its money parts, and the owner filter keeps that owner's files", async () => {
  const route = await hqRoute(owner.client, clientId);
  expect(route.open).toEqual({ files: 1, asked_cents: 5000000 });
  expect(route.phases.map((p) => p.files)).toEqual([0, 1, 0, 0, 0, 0]);
  expect(route.money).toBe(true);
  expect(route.funded_month).toEqual({ files: 0, cents: 0 });
  expect(route.late_commissions).toEqual({ files: 0, newest: null });
  expect((await hqRoute(owner.client, clientId, staff.id)).open.files).toBe(1);
  expect((await hqRoute(owner.client, clientId, owner.id)).open.files).toBe(0);
});

test("the owner reads the money by month and the scorecard with its commission columns", async () => {
  const money = await hqMoney(owner.client, clientId, from, today);
  expect(money.months.length).toBeGreaterThanOrEqual(2);
  expect(money.to_invoice).toEqual({ files: 0, cents: 0 });
  const card = await hqScorecard(owner.client, clientId, from, today);
  expect(card.lenders).toEqual([expect.objectContaining({ name: "Example Capital (Demo)", sent: 0, promised_cents: 0, clawback_cents: 0 })]);
});

test("staff without the money grant: the same files, no money key, and no money read", async () => {
  const route = await hqRoute(staff.client, clientId);
  expect(route.open).toEqual({ files: 1, asked_cents: 5000000 });
  expect(route.money).toBe(false);
  expect(route.funded_month).toEqual({ files: 0 });
  expect(route).not.toHaveProperty("late_commissions");
  const [row] = (await hqScorecard(staff.client, clientId, from, today)).lenders;
  expect(Object.keys(row!).sort()).toEqual(["approved", "funded_files", "lender_id", "median_days_to_decision", "name", "sent", "status"]);
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(hqMoney(staff.client, clientId, from, today)).rejects.toThrow("Could not load Funding HQ's money.");
  expect(log).toHaveBeenCalledWith("could not load Funding HQ's money", { code: "CR007" });
  log.mockRestore();
});
