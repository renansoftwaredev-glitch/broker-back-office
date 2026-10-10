// Plans plan Task 3 (spec §7.2): the AI usage meter locks each counter while it is read and written, so two calls at once for the last
// unit give one ok and one limit. The service role calls public.usage_take as the engine will; the fixtures are written with it too.
import { afterAll, beforeAll, expect, test } from "vitest";
import { Fixture, localAdmin, ok } from "./db";

const admin = localAdmin();
const METRIC = "ai_messages";
const ROUNDS = 5;
let fx: Fixture;
let clientId = 0;

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client("Usage", { connect: false })).id;
  // Growth with its own AI tier, and a saved AI Plus capped at 10 messages (1 location, so a cap of 10)
  ok(await admin.from("client_plans").insert({ client_id: clientId, plan_key: "growth", ai_tier: "growth" }).select("client_id"), "put the client on a plan");
  ok(
    await admin
      .from("agency_offer")
      .insert({ agency_id: fx.agencyId, addons: { ai: { growth: { caps: { ai_messages: 10 } } } } })
      .select("agency_id"),
    "save the offer",
  );
});

afterAll(async () => {
  await fx?.cleanup();
});

const take = async (qty: number) => {
  const { data, error } = await admin.rpc("usage_take", { p_client_id: clientId, p_metric: METRIC, p_qty: qty });
  if (error) throw new Error(`usage_take failed: ${error.code} ${error.message}`);
  return data;
};
const used = async () => ok(await admin.from("usage_counters").select("used").eq("client_id", clientId).eq("metric", METRIC).single(), "read the counter").used;

test("two takes at once for the last unit: one ok, one limit", async () => {
  expect(await take(9)).toBe("ok");
  for (let round = 0; round < ROUNDS; round++) {
    // back to 9 of 10 used, then two calls at once for the one unit left
    ok(await admin.from("usage_counters").update({ used: 9 }).eq("client_id", clientId).eq("metric", METRIC).select("used"), "reset the counter");
    const answers = await Promise.all([take(1), take(1)]);
    expect([...answers].sort()).toEqual(["limit", "ok"]);
    expect(await used()).toBe(10);
  }
});
