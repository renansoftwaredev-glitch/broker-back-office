// Task RXa-1 (spec rx-receptionist-spec.md §14, §15): the receptionist's data as the server reaches it, through the service role and
// scopedDb against the local Supabase. The outcomes in TypeScript are the ones the database takes (parity both ways with the pinned lists in
// supabase/tests/receptionist_data.test.sql), and a session begins and is claimed through the same calls RXa-3a and RXa-3b make.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { OUTCOMES } from "@/lib/calls/words";
import { RECEPTIONIST_OUTCOMES } from "@/lib/receptionist/outcomes";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, ok, superuserExec } from "./db";

const admin = localAdmin();
const hex = () => randomUUID().replaceAll("-", "");
const ACCOUNT = `AC${hex()}`;
let fx: Fixture;
let clientId: number;
let numberId: number;

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Receptionist ${hex().slice(0, 6)}`, timezone: "America/Chicago" }).select("id").single(), "make a client").id;
  ok(await admin.from("client_plans").insert({ client_id: clientId, plan_key: "starter" }).select("client_id").single(), "give it Starter (AI Plus: the receptionist, 300 minutes)");
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, twilio_account_sid: ACCOUNT }).select("client_id").single(), "its Twilio account");
  numberId = ok(
    await admin.from("phone_numbers").insert({ client_id: clientId, provider: "twilio", e164: `+1312555${String(1000 + Math.floor(Math.random() * 9000))}`, provider_ref: `PN${hex()}`, voice_on: true, receptionist_mode: "always" }).select("id").single(),
    "its number",
  ).id;
  // a live receptionist: only definers write the settings (fix m8), and go-live is RXc-3's, so the superuser sets it here
  superuserExec(`insert into public.receptionist_settings (client_id, status, record) values (${Number(clientId)}, 'live', false)`);
});

afterAll(async () => {
  await fx?.cleanup();
});

const newCall = async (sid: string) => {
  const db = scopedDb(admin, clientId);
  const saved = await db.rpc("call_record", { p_call: { provider: "twilio", provider_call_id: sid, direction: "in", phone_number_id: numberId } });
  expect(saved.error).toBeNull();
  return saved.data as number;
};

test("every outcome a person or the receptionist sets is one the database takes, and no other", async () => {
  const db = scopedDb(admin, clientId);
  const sid = `CA${hex()}`;
  await newCall(sid);
  for (const outcome of [...OUTCOMES.map((o) => o.key), ...RECEPTIONIST_OUTCOMES]) {
    expect((await db.rpc("call_record", { p_call: { provider: "twilio", provider_call_id: sid, outcome } })).error, outcome).toBeNull();
  }
  expect((await db.rpc("call_record", { p_call: { provider: "twilio", provider_call_id: sid, outcome: "voicemail" } })).error?.code).toBe("23514");
});

test("a session begins, its socket is claimed once, and only then is the call the receptionist's", async () => {
  const db = scopedDb(admin, clientId);
  const sid = `CA${hex()}`;
  const callId = await newCall(sid);
  const begun = await db.rpc("receptionist_session_begin", { p_call_id: callId, p_from: "+13125550111" });
  expect(begun.error).toBeNull();
  const { session, key } = begun.data as { session: string; key: string };
  expect(key).toMatch(/^[0-9a-f]{64}$/);
  const call = async () => ok(await admin.from("calls").select("answered, handled_by").eq("id", callId).single(), "read the call");
  expect(await call()).toEqual({ answered: null, handled_by: null });

  const claim = () => db.rpc("receptionist_socket_claim", { p_session: session, p_key: key, p_call_sid: sid, p_account_sid: ACCOUNT });
  expect(await claim()).toEqual({ data: 0, error: null });
  expect(await claim()).toEqual({ data: null, error: null });
  expect(await call()).toEqual({ answered: true, handled_by: "receptionist" });

  // fix m8: the server reaches the key, the lock and the generation only through the definers; it never writes the row itself
  expect((await db.update("receptionist_sessions", { socket_gen: 9, key_used_at: null }).eq("id", session)).error?.code).toBe("42501");
  expect((await db.update("receptionist_settings", { status: "paused", paused_reason: "owner" })).error?.code).toBe("42501");
  expect(ok(await admin.from("receptionist_sessions").select("socket_gen").eq("id", session).single(), "read the session")).toEqual({ socket_gen: 0 });
});
