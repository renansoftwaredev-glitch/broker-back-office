import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { markDeadlineDone, type RegistrationInput, removeRegistration, saveIncidentNotices, saveRegistration, seedStateRules, setDeadlineSkip } from "@/lib/actions/rules";
import { STATE_RULES } from "@/lib/funding/rules";
import { fake } from "./fake-supabase";

// State rules, registrations and incident notices (Funding Task 17, fix round 1).
const registration: RegistrationInput = {
  client_id: 7,
  state: "MO",
  kind: "commercial_broker",
  number: "MO-12345",
  status: "active",
  renews_on: "2027-01-31",
  bond: "10,000",
  bond_expires_on: "",
};

beforeEach(() => {
  fake.reset();
  fake.ok("clients.select", { agency_id: 1, pack_key: "funding" });
  fake.ok("agency_members.select", { role: "admin" });
  fake.ok("registrations.insert", [{ id: 4 }]);
  fake.ok("registrations.delete", [{ id: 4 }]);
});

const writes = () => fake.calls.filter((c) => /\.(insert|update|upsert|delete)$/.test(c.key) || c.key.startsWith("rpc."));

test("a registration for a client on another pack is refused before any write (FR7)", async () => {
  fake.ok("clients.select", { agency_id: 1, pack_key: "hvac" });
  const refused = { ok: false, error: "Registrations are for clients on the funding or credit-repair packs." };
  expect(await saveRegistration(registration)).toEqual(refused);
  expect(await removeRegistration({ client_id: 7, id: 4 })).toEqual(refused);
  expect(writes()).toEqual([]);
  expect(fake.all("agency_members.select")).toEqual([]); // refused before the role check too
});

test("a funding client's registration is saved with the bond in cents", async () => {
  expect(await saveRegistration(registration)).toEqual({ ok: true, data: { id: 4 } });
  expect(fake.one("registrations.insert").payload).toEqual({
    client_id: 7,
    state: "MO",
    kind: "commercial_broker",
    number: "MO-12345",
    status: "active",
    renews_on: "2027-01-31",
    bond_cents: 1_000_000,
    bond_expires_on: null,
  });
});

test("a bond that is not an amount, or a renewal that is not a day, names the example in the message", async () => {
  expect(await saveRegistration({ ...registration, bond: "ten", renews_on: "2027-02-30" })).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { renews_on: "Use a date", bond: "Enter an amount like 10000 or 10000.50" },
  });
  expect(writes()).toEqual([]);
});

test("loading the rules adds only the missing ones, matched by agency and state; an edited rule is left as it is", async () => {
  fake.ok("agency_members.select", [{ agency_id: 1, role: "owner" }]);
  fake.ok("state_rules.upsert", [{ id: 1 }, { id: 2 }]);
  expect(await seedStateRules()).toEqual({ ok: true, data: { added: 2 } });
  const call = fake.one("state_rules.upsert");
  expect(call.options).toEqual({ onConflict: "agency_id,state", ignoreDuplicates: true });
  expect((call.payload as unknown[]).length).toBe(STATE_RULES.length);
  expect(fake.all("state_rules.update")).toEqual([]);
});

test("notices are merged in the database: set dates and cleared recipients go to save_incident_notices", async () => {
  fake.ok("agency_members.select", [{ agency_id: 1 }]);
  fake.ok("rpc.save_incident_notices", 9);
  expect(await saveIncidentNotices({ id: 9, sent: { Florida: "2026-10-20", "Texas OCCC": "" } })).toEqual({ ok: true, data: { id: 9 } });
  expect(fake.one("rpc.save_incident_notices").payload).toEqual({ p_id: 9, p_set: { Florida: "2026-10-20" }, p_cleared: ["Texas OCCC"] });
  expect(fake.all("security_incidents.update")).toEqual([]);
});

test("a notice for a recipient outside the list, or on a day that does not exist, is refused before the database", async () => {
  fake.ok("agency_members.select", [{ agency_id: 1 }]);
  expect((await saveIncidentNotices({ id: 9, sent: { "123-45-6789": "2026-10-20" } })).ok).toBe(false);
  expect((await saveIncidentNotices({ id: 9, sent: { FTC: "2026-99-99" } })).ok).toBe(false);
  expect(writes()).toEqual([]);
});

// Task 92-9: "Mark as done" is one database call that records who and when (C25); a renewal of a held registration always applies (C31).
test("marking a deadline done is one call to state_deadline_done, after the pack and role checks", async () => {
  fake.ok("rpc.state_deadline_done", true);
  expect(await markDeadlineDone({ client_id: 7, state: "CA", kind: "annual_report" })).toEqual({ ok: true, data: { done: true } });
  expect(writes().map((c) => [c.key, c.payload])).toEqual([["rpc.state_deadline_done", { p_client_id: 7, p_state: "CA", p_kind: "annual_report" }]]);
  fake.ok("rpc.state_deadline_done", false);
  expect(await markDeadlineDone({ client_id: 7, state: "CA", kind: "annual_report" })).toEqual({ ok: true, data: { done: false } });
});

test("Does not apply is refused on a renewal of a held registration before any call; Undo is not", async () => {
  expect(await setDeadlineSkip({ client_id: 7, state: "VA", kind: "sales_based_broker", skip: true })).toEqual({
    ok: false,
    error: "A renewal of a registration the client holds always applies.",
  });
  expect(fake.calls).toEqual([]);
  fake.ok("rpc.state_deadline_skip", true);
  expect(await setDeadlineSkip({ client_id: 7, state: "VA", kind: "sales_based_broker", skip: false })).toEqual({ ok: true, data: { changed: true } });
  expect(await setDeadlineSkip({ client_id: 7, state: "TX", kind: "sales_based_broker", skip: true })).toEqual({ ok: true, data: { changed: true } });
});
