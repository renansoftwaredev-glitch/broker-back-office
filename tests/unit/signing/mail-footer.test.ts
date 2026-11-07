// The signing emails of a funding client end with its footer (Task F1-1, funding spec §9): in the stored copy signing_message_begin gets
// and in the email sent. With no address they still go (they are transactional), without the line, and the owners are told; credit repair
// and every other client are as before.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { sendSigningCancelled, sendSigningRequest } from "@/lib/signing/mail";
import type { ScopedDb } from "@/lib/sync/scoped-db";

const FOOTER = "Trifecta Funding LLC · 100 Example St, Orlando, FL 32801 · (407) 555-0100";

// the scoped client: the signer's client, its first location, its broker profile, and every rpc recorded
function fakeDb(packKey: string | null, profile: Record<string, unknown> | null) {
  const rpcs: { name: string; args: Record<string, unknown> }[] = [];
  const reads: string[] = [];
  const rows: Record<string, unknown> = {
    signing_signers: { clients: { name: "Trifecta", pack_key: packKey } },
    locations: { phone: "+14075550199" },
    broker_profiles: profile,
  };
  const db = {
    select: (table: string) => {
      reads.push(table);
      const chain = { eq: () => chain, order: () => chain, limit: () => chain, maybeSingle: async () => ({ data: rows[table] ?? null, error: null }) };
      return chain;
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args });
      if (name === "signing_message_begin") return { data: { go: true, message_id: 41, to: "ana@example.test" }, error: null };
      if (name === "engine_owners_and_admins") return { data: ["u-1"], error: null };
      return { data: null, error: null };
    },
  };
  return { db: db as unknown as ScopedDb, rpcs, reads };
}
const sender = { send: vi.fn<(m: { body: string }) => Promise<{ providerId: string }>>(async () => ({ providerId: "p-1" })) };
const request = { clientId: 7, signerId: 3, token: "t".repeat(43), title: "Application", business: "Trifecta", name: "Ana", expiresAt: "2026-11-20T15:00:00Z", timeZone: "America/Chicago" };
const begunBody = (rpcs: { name: string; args: Record<string, unknown> }[]) => String(rpcs.find((r) => r.name === "signing_message_begin")!.args.p_body);

beforeEach(() => {
  vi.stubEnv("APP_URL", "https://app.example.test");
  sender.send.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

test("a funding client's signing email ends with its footer, stored and sent alike", async () => {
  const { db, rpcs } = fakeDb("funding", { legal_name: "Trifecta Funding LLC", dba: null, address: "100 Example St, Orlando, FL 32801", phone: "+14075550100" });
  expect(await sendSigningRequest(db, request, sender)).toEqual({ sent: true });
  expect(begunBody(rpcs).endsWith(`\n\nTrifecta\n\n${FOOTER}`)).toBe(true);
  expect(sender.send.mock.calls[0]![0].body).toBe(begunBody(rpcs));
  expect(rpcs.map((r) => r.name)).toEqual(["signing_message_begin", "signing_message_finish"]);

  const cancelled = fakeDb("funding", { legal_name: "Trifecta Funding LLC", address: "100 Example St, Orlando, FL 32801", phone: "+14075550100" });
  await sendSigningCancelled(cancelled.db, { clientId: 7, signerId: 3, title: "Application", business: "Trifecta", name: "Ana", why: "voided" }, sender);
  expect(begunBody(cancelled.rpcs).endsWith(FOOTER)).toBe(true);
});

test("with no address it still goes, without the line, and the owners are told", async () => {
  const { db, rpcs } = fakeDb("funding", null);
  expect(await sendSigningRequest(db, request, sender)).toEqual({ sent: true });
  expect(begunBody(rpcs).endsWith("\n\nTrifecta")).toBe(true);
  // fix round 1 (EN652, review m1): told once the email went, not before the gate decides
  expect(rpcs.map((r) => r.name)).toEqual(["signing_message_begin", "engine_owners_and_admins", "notification_add", "signing_message_finish"]);
});

test("a signing email the gate blocks raises nothing (review m1)", async () => {
  const { db, rpcs } = fakeDb("funding", null);
  const rpc = (db as unknown as { rpc: (name: string, args: Record<string, unknown>) => Promise<unknown> }).rpc;
  (db as unknown as { rpc: unknown }).rpc = async (name: string, args: Record<string, unknown>) =>
    name === "signing_message_begin" ? (rpcs.push({ name, args }), { data: { go: false, reason: "OPTED_OUT" }, error: null }) : rpc(name, args);
  expect(await sendSigningRequest(db, request, sender)).toEqual({ sent: false, code: "OPTED_OUT" });
  expect(rpcs.map((r) => r.name)).toEqual(["signing_message_begin"]);
});

// fix round 2 (EN655, re-review R-m1): the gate let it go but the provider refused it, so nothing went: nobody is told
test("a signing email the provider refuses after the gate let it go raises nothing", async () => {
  const { db, rpcs } = fakeDb("funding", null);
  sender.send.mockImplementationOnce(async () => Promise.reject(Object.assign(new Error("refused"), { code: "GMAIL_HTTP_400", status: 400 })));
  expect(await sendSigningRequest(db, request, sender)).toMatchObject({ sent: false });
  expect(sender.send).toHaveBeenCalledTimes(1);
  expect(rpcs.map((r) => r.name)).toEqual(["signing_message_begin", "signing_message_finish"]);
});

test("credit repair and every other client are as before, and their broker profile is never read", async () => {
  for (const packKey of ["credit-repair", null]) {
    const { db, rpcs, reads } = fakeDb(packKey, { legal_name: "X", address: "1 Main St" });
    await sendSigningRequest(db, request, sender);
    expect(begunBody(rpcs).endsWith("\n\nTrifecta"), String(packKey)).toBe(true);
    expect(reads, String(packKey)).toEqual(["signing_signers"]);
    expect(rpcs.map((r) => r.name)).toEqual(["signing_message_begin", "signing_message_finish"]);
  }
});
