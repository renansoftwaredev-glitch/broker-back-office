// Task DS-4 (demo-sprint-spec.md §2 D-c; EN812 M7): the demo line's server actions are public endpoints, so each one signs the member in,
// checks they own their agency, and reads the prospect with the member's own session before anything else; the one service-role reach
// (the website pre-fill's AI guard and count) comes only after that, and Save and Make live never reach it. A fake session logs every read
// and call in order; the integration file (tests/integration/demo-prospects.test.ts) runs the same actions against the database.
import { beforeEach, expect, test, vi } from "vitest";

const log = vi.hoisted(() => [] as string[]);
const owned = vi.hoisted(() => ({ agencies: [{ agency_id: 1 }] as { agency_id: number }[], aal: "aal2", ours: true }));

const PROSPECT = { id: 9, agency_id: 1, client_id: 5, business_name: "Valley Heating", business_phone: "+16105550142", website: "https://valley.example/", trade: "hvac", area: "Allentown", urgent_words: ["no heat"], on_call_phone: null, timezone: "America/New_York", fee_cents: null, fee_label: null, live: false };
const READS: Record<string, unknown> = {
  agency_members: () => owned.agencies,
  packs: () => ({ version: 3 }),
  demo_prospects: () => PROSPECT,
  receptionist_settings: () => ({ client_id: 5 }),
};
const CALLS: Record<string, unknown> = { create_client_with_pack: 5, demo_prospect_save: 9, schedule_save: 11, calendar_save: 12 };

// a query builder that takes any filter and answers the table's row(s) when awaited
function query(table: string): unknown {
  const answer = { data: typeof READS[table] === "function" ? (READS[table] as () => unknown)() : table === "services" ? [] : null, error: null };
  const chain: unknown = new Proxy(() => chain, { get: (_, key) => (key === "then" ? (done: (v: unknown) => void) => done(answer) : () => chain) });
  return chain;
}
const fake = {
  auth: { getClaims: async () => (log.push("sign in"), { data: { claims: { sub: "user-1", aal: owned.aal } } }) }, // SEC-1: aal2 claims
  from: (table: string) => (log.push(`read ${table}`), query(table)),
  rpc: async (name: string) => (log.push(`call ${name}`), { data: name === "demo_line_open" ? owned.ours : (CALLS[name] ?? null), error: null }),
};
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => fake }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => (log.push("service role"), {}) }));
vi.mock("@/lib/demo/prefill", () => ({ prefillFromSite: async () => (log.push("service role: the pre-fill"), { facts: null, pages: 0, problem: "none" }) }));
vi.mock("next/cache", () => ({ refresh: () => undefined, revalidatePath: () => undefined }));

import { makeProspectLive, saveProspect, startProspect } from "@/lib/actions/demo-prospects";

const START = { businessName: "Valley Heating", businessPhone: "(610) 555-0142", website: "valley.example", trade: "hvac" as const, area: "Allentown", timeZone: "America/New_York" };
const SAVE = {
  prospectId: 9, businessName: "Valley Heating", businessPhone: "(610) 555-0142", website: "", area: "Allentown", hours: [{ weekday: 1, opens: "08:00", closes: "17:00" }],
  services: ["Furnace repair"], feeKind: "none" as const, fee: "", urgentWords: ["no heat"], onCallPhone: "",
};
const before = (first: string, then: string) => {
  expect(log, `${first} is in the log`).toContain(first);
  expect(log.indexOf(first), `${first} before ${then}`).toBeLessThan(log.indexOf(then) === -1 ? Infinity : log.indexOf(then));
};

beforeEach(() => {
  log.length = 0;
  owned.agencies = [{ agency_id: 1 }];
  owned.aal = "aal2";
  owned.ours = true;
});

// C609: Start refuses an owner of any agency but our own in plain words, before anything is read or made (demo_line_open, the owner's own read)
test("Start refuses an owner outside our own agency in plain words, before the client or anything else is made", async () => {
  owned.ours = false;
  expect(await startProspect(START)).toEqual({ ok: false, error: "The demo line is only for Trifecta's own agency, so it is not available for your agency." });
  expect(log).toEqual(["sign in", "read agency_members", "call demo_line_open"]);
});

test("Start checks the owner first, and reads the prospect with the member's session before the pre-fill's service role", async () => {
  expect((await startProspect(START)).ok).toBe(true);
  expect(log.slice(0, 2)).toEqual(["sign in", "read agency_members"]);
  before("read agency_members", "call create_client_with_pack");
  before("call demo_prospect_save", "read demo_prospects");
  before("read demo_prospects", "service role: the pre-fill");
  expect(log.filter((line) => line.startsWith("service role"))).toEqual(["service role: the pre-fill"]);
});

test("Save and Make live read the owner, then the prospect, before any call, and never reach the service role", async () => {
  for (const run of [() => saveProspect(SAVE), () => makeProspectLive({ prospectId: 9 })]) {
    log.length = 0;
    expect((await run()).ok).toBe(true);
    expect(log.slice(0, 3)).toEqual(["sign in", "read agency_members", "read demo_prospects"]);
    expect(log.some((line) => line.startsWith("service role"))).toBe(false);
  }
});

// SEC-1 fix round 1 (M6): a password-only session (aal1) is refused at the sign-in step, with nothing read or called
test("a password-only session is refused before the role read", async () => {
  owned.aal = "aal1";
  for (const run of [() => startProspect(START), () => saveProspect(SAVE), () => makeProspectLive({ prospectId: 9 })]) {
    log.length = 0;
    expect(await run()).toEqual({ ok: false, error: "Sign in again with the code from your authenticator app, then try again." });
    expect(log).toEqual(["sign in"]);
  }
});

test("anyone who owns no agency is refused after the role read, with nothing else read or called", async () => {
  owned.agencies = [];
  for (const run of [() => startProspect(START), () => saveProspect(SAVE), () => makeProspectLive({ prospectId: 9 })]) {
    log.length = 0;
    expect(await run()).toEqual({ ok: false, error: "Only an agency owner can set up the demo line." });
    expect(log).toEqual(["sign in", "read agency_members"]);
  }
});

// EN812 M5: the business name the receptionist says and the client is named after refuses control characters, in plain words, after the
// owner check and before anything is made
test("a business name with a tab, a line feed or another control character is refused, with nothing made", async () => {
  for (const businessName of ["Valley\tHeating", "Valley\nHeating", "Valley\u0007Heating"]) {
    for (const run of [() => startProspect({ ...START, businessName }), () => saveProspect({ ...SAVE, businessName })]) {
      log.length = 0;
      expect(await run()).toEqual({ ok: false, error: "Check the highlighted fields.", fieldErrors: { businessName: "Use one line of plain text, with no tabs or special characters" } });
      expect(log.filter((line) => (line.startsWith("call") && line !== "call demo_line_open") || line.startsWith("service role"))).toEqual([]);
    }
  }
});
