// Ruling EN962 (F2-N): whether Call is ready on a client. A funding account with its own Twilio connected and a number is ready, as every
// other pack; credit repair stays off ("pack"); a demo agency is ready whatever its pack (EN283).
import { beforeEach, expect, test } from "vitest";
import { callReadiness } from "@/lib/calls/ready";
import { FakeSupabase } from "../actions/fake-supabase";

const db = new FakeSupabase();
const setup = (pack: string | null, { demo = false, twilio = true } = {}) =>
  db.ok("clients.select", {
    pack_key: pack,
    agencies: { is_demo: demo },
    connections: twilio ? [{ provider: "twilio", status: "connected" }] : [],
    phone_numbers: twilio ? [{ provider: "twilio" }] : [],
    messaging_settings: { calls_abroad: false },
  });
const ready = () => callReadiness(db.client() as never, 7);

beforeEach(() => {
  db.reset();
  db.ok("user_call_settings.select", { mode: "both", cell_e164: "+13125550190" });
});

test("a funding account with Twilio connected and a number can call, in the browser and by the cell (EN962)", async () => {
  setup("funding");
  expect(await ready()).toEqual({ demo: false, missing: null, ways: ["browser", "phone"], abroad: false });
  setup("funding", { twilio: false });
  expect((await ready()).missing).toBe("number"); // not set up yet: the number, with its link, as every other pack
});

test("a credit-repair account stays off whatever is connected; a home-services one is as before", async () => {
  setup("credit-repair");
  expect(await ready()).toEqual({ demo: false, missing: "pack", ways: [], abroad: false });
  setup("hvac");
  expect((await ready()).missing).toBeNull();
});

test("a demo agency's client is ready by phone on any pack, credit repair included", async () => {
  for (const pack of ["funding", "credit-repair"]) {
    setup(pack, { demo: true });
    expect(await ready(), pack).toEqual({ demo: true, missing: null, ways: ["phone"], abroad: false });
  }
});
