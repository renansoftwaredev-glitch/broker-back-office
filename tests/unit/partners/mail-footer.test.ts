// Fix round 1 (EN652, review I2): a funding client's partner emails (the sign-in link, "referral received" and the owner's confirmation)
// end with its footer, once, through the shared helper the signing emails use (footedPlain). Warn first: with no address they still go,
// and the owners and admins are told only once the email went (m1); a failed send tells nobody. Any other pack is as before.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({
  db: null as unknown,
  sent: [] as { subject: string; body: string }[],
  fail: false,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => ({}) }));
vi.mock("@/lib/sync/scoped-db", () => ({ scopedDb: () => state.db }));
vi.mock("@/lib/signing/mail", async (original) => ({
  ...(await original<object>()),
  businessEmail: async () => ({
    sender: {
      send: async (m: { subject: string; body: string }) => {
        if (state.fail) throw Object.assign(new Error("refused"), { code: "GMAIL_HTTP_400" });
        state.sent.push(m);
        return { providerId: "p-1" };
      },
    },
    replyTo: "",
  }),
}));

import { sendOwnerConfirm, sendPartnerLink, sendReferralReceived } from "@/lib/partners/mail";

const FOOTER = "Trifecta Funding LLC · 100 Example St, Orlando, FL 32801 · (407) 555-0100";

// the program client's scoped database: its pack and name (through its partner program), its first location, its broker profile
function fakeDb(packKey: string | null, profile: Record<string, unknown> | null) {
  const rpcs: string[] = [];
  const reads: string[] = [];
  const rows: Record<string, unknown> = {
    partner_programs: { clients: { name: "Trifecta", pack_key: packKey } },
    locations: { phone: "+14075550199" },
    broker_profiles: profile,
  };
  const chain = (table: string) => {
    const c = { eq: () => c, order: () => c, limit: () => c, maybeSingle: async () => ({ data: rows[table] ?? null, error: null }) };
    return c;
  };
  state.db = {
    select: (table: string) => (reads.push(table), chain(table)),
    rpc: async (name: string) => (rpcs.push(name), { data: name === "engine_owners_and_admins" ? ["u-1"] : null, error: null }),
  };
  return { rpcs, reads };
}
const PROFILE = { legal_name: "Trifecta Funding LLC", dba: null, address: "100 Example St, Orlando, FL 32801", phone: "+14075550100" };
const EMAILS = [
  ["the partner sign-in link", () => sendPartnerLink({ clientId: 7, to: "pat@example.test", name: "Pat", program: "Trifecta Partners", code: "abcdefgh", token: "t".repeat(43), invite: true })],
  ["referral received", () => sendReferralReceived({ clientId: 7, to: "pat@example.test", name: "Pat", program: "Trifecta Partners", code: "abcdefgh", business: "Ana Bakery" })],
  ["the owner's confirmation", () => sendOwnerConfirm({ clientId: 7, to: "ana@example.test", first: "Ana", program: "Trifecta Partners", partner: "Pat", business: "Ana Bakery", code: "abcdefgh", token: "c".repeat(43), source: "form" })],
] as const;

beforeEach(() => {
  vi.stubEnv("APP_URL", "https://app.example.test");
  state.sent = [];
  state.fail = false;
});

for (const [name, send] of EMAILS) {
  test(`${name} of a funding client ends with its footer, once`, async () => {
    const { rpcs } = fakeDb("funding", PROFILE);
    expect(await send()).toEqual({ sent: true });
    expect(state.sent[0]!.body.endsWith(`\n\nTrifecta Partners\n\n${FOOTER}`)).toBe(true);
    expect(state.sent[0]!.body.split(FOOTER)).toHaveLength(2);
    expect(rpcs).toEqual([]);
  });
}

test("with no address it still goes, without the line, and the owners are told once it went; a failed send tells nobody", async () => {
  const went = fakeDb("funding", null);
  expect(await EMAILS[2][1]()).toEqual({ sent: true });
  expect(state.sent[0]!.body.endsWith("\n\nTrifecta Partners")).toBe(true);
  expect(went.rpcs).toEqual(["engine_owners_and_admins", "notification_add"]);

  const failed = fakeDb("funding", null);
  state.fail = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await EMAILS[2][1]()).toEqual({ sent: false, code: "GMAIL_HTTP_400" });
  expect(failed.rpcs).toEqual([]);
});

test("any other pack's partner email is as before, and its broker profile is never read", async () => {
  const { reads, rpcs } = fakeDb("credit-repair", PROFILE);
  await EMAILS[1][1]();
  expect(state.sent[0]!.body.endsWith("\n\nTrifecta Partners")).toBe(true);
  expect(reads).toEqual(["partner_programs"]);
  expect(rpcs).toEqual([]);
});
