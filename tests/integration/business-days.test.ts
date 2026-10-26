// Task R6b-2 (EN428 C9, C10): the engine's business-days wait (engine_next_fire, private.add_business_days) and the app's one helper
// (src/lib/time/business-days.ts) agree, across the end and the start of daylight saving and in zones on either side of UTC.
import { afterAll, beforeAll, expect, test } from "vitest";
import { addBusinessDays } from "@/lib/time/business-days";
import { Fixture, localAdmin, ok } from "./db";

const admin = localAdmin();
let fx: Fixture;
let client: number;

beforeAll(async () => {
  fx = await Fixture.create(admin);
  client = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Days", timezone: "America/New_York" }).select("id").single(), "make a client").id;
});
afterAll(async () => {
  await fx?.cleanup();
});

const engine = async (after: string, days: number, zone: string | null) => {
  const { data, error } = await admin.rpc("engine_next_fire", { p_client_id: client, p_params: { business_days: days }, p_tz: zone as string, p_after: after });
  if (error) throw new Error(`engine_next_fire: ${error.code}`);
  return new Date(data as string).toISOString();
};

test("engine_next_fire's business days match addBusinessDays across daylight-saving changes, in the client's zone and in others", async () => {
  const cases: [string, number, string][] = [
    ["2026-10-30T21:00:00.000Z", 3, "America/New_York"], // Fri 17:00 EDT -> Wed 17:00 EST (clocks go back Nov 1)
    ["2026-10-23T21:00:00.000Z", 3, "America/New_York"], // Fri -> Wed, no change
    ["2027-03-12T14:30:15.000Z", 1, "America/New_York"], // Fri 9:30 EST -> Mon 9:30 EDT (clocks go forward Mar 14)
    ["2026-10-24T14:00:00.000Z", 5, "America/Chicago"], // a Saturday -> Friday
    ["2026-10-23T22:00:00.000Z", 4, "Europe/London"], // Fri 23:00 BST -> Thu 23:00 GMT (clocks go back Oct 25)
    ["2026-12-31T23:30:00.000Z", 10, "Pacific/Auckland"], // over New Year, a day ahead of UTC
  ];
  for (const [after, days, zone] of cases) expect(await engine(after, days, zone), `${after} +${days} in ${zone}`).toBe(addBusinessDays(new Date(after), days, zone).toISOString());
  // no zone given: the client's
  expect(await engine("2026-10-30T21:00:00.000Z", 3, null)).toBe("2026-11-04T22:00:00.000Z");
});
