// Task SEC-1 (M1): an invoice, estimate or appointment link is the server's HMAC (LINK_TOKEN_SECRET) of the record's ids and the record's
// own random key, which only the database holds (link_key, made on the record's first link). A leaked secret alone no longer opens every
// record, a new key ("Make a new link") turns the old link off, and the record keeps one link, so Send again and Copy link give the link
// the customer already has. A record linked before SEC-1 has no key: its link is the old HMAC, so the links already sent keep working.
import { createHmac } from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { estimateToken } from "@/lib/payments/estimates";
import { invoiceToken } from "@/lib/payments/invoice-link";
import { issueInvoiceToken, keyedToken, linkKey } from "@/lib/link-key";
import type { ScopedDb } from "@/lib/sync/scoped-db";

const SECRET = "s".repeat(32);
const KEY = "0f".repeat(32);

afterEach(() => vi.unstubAllEnvs());

test("a keyed token: 43 characters, its kind's, the record's, its key's", () => {
  const a = keyedToken("i", 7, 41, KEY, SECRET);
  expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(keyedToken("i", 7, 41, KEY, SECRET)).toBe(a);
  const others = [keyedToken("e", 7, 41, KEY, SECRET), keyedToken("i", 8, 41, KEY, SECRET), keyedToken("i", 7, 42, KEY, SECRET), keyedToken("i", 7, 41, "1f".repeat(32), SECRET), keyedToken("i", 7, 41, KEY, "t".repeat(32))];
  expect(others.includes(a)).toBe(false);
  expect(keyedToken("i", 7, 41, null, SECRET)).toBe(createHmac("sha256", SECRET).update("i.7.41").digest("base64url")); // before SEC-1
  expect(() => keyedToken("i", 7, 41, KEY, "short")).toThrow("LINK_SECRET_MISSING");
  expect(() => keyedToken("i", 7, 41, KEY, undefined)).toThrow("LINK_SECRET_MISSING");
});

test("the invoice and estimate tokens are keyed, each of its own kind", () => {
  vi.stubEnv("LINK_TOKEN_SECRET", SECRET);
  expect(invoiceToken(7, 41, KEY)).toBe(keyedToken("i", 7, 41, KEY, SECRET));
  expect(estimateToken(7, 41, KEY)).toBe(keyedToken("e", 7, 41, KEY, SECRET));
  expect(invoiceToken(7, 41, null)).toBe(createHmac("sha256", SECRET).update("i.7.41").digest("base64url"));
});

test("linkKey asks the database for the record's key; a refusal throws with its code only", async () => {
  const calls: unknown[] = [];
  const db = (data: unknown, error: { code: string; message: string } | null) =>
    ({ rpc: async (name: string, args: unknown) => (calls.push([name, args]), { data, error }) }) as unknown as ScopedDb;
  expect(await linkKey(db(KEY, null), "invoice", 41)).toBe(KEY);
  expect(await linkKey(db(null, null), "appointment", 9)).toBeNull();
  expect(calls).toEqual([["link_key", { p_kind: "invoice", p_id: 41 }], ["link_key", { p_kind: "appointment", p_id: 9 }]]);
  await expect(linkKey(db(null, { code: "22023", message: "not an invoice of this client" }), "invoice", 41)).rejects.toMatchObject({ message: "LINK_KEY", code: "22023" });
});

// SEC-1 fix round 1: the hash goes with the key it was made with; a key a new link changed meanwhile (40001) is read again once, a closed
// link (PY004) is LINK_EXPIRED, anything else keeps its code
test("issueInvoiceToken: once more with the new key after 40001; PY004 is LINK_EXPIRED", async () => {
  vi.stubEnv("LINK_TOKEN_SECRET", SECRET);
  const fresh = "1f".repeat(32);
  const db = (keys: string[], issues: ({ code: string } | null)[]) => {
    const calls: [string, Record<string, unknown>][] = [];
    const rpc = async (name: string, args: Record<string, unknown>) => {
      calls.push([name, args]);
      return name === "link_key" ? { data: keys.shift() ?? null, error: null } : { data: null, error: issues.shift() ?? null };
    };
    return { db: { rpc } as unknown as ScopedDb, calls };
  };
  const raced = db([KEY, fresh], [{ code: "40001" }, null]);
  expect(await issueInvoiceToken(raced.db, "i", 7, 41)).toBe(keyedToken("i", 7, 41, fresh, SECRET));
  expect(raced.calls.filter(([name]) => name === "invoice_issue_link").map(([, args]) => args.p_key)).toEqual([KEY, fresh]);
  const twice = db([KEY, fresh], [{ code: "40001" }, { code: "40001" }]);
  await expect(issueInvoiceToken(twice.db, "e", 7, 41)).rejects.toMatchObject({ message: "ESTIMATE_LINK", code: "40001" });
  expect(twice.calls.map(([name]) => name)).toEqual(["link_key", "estimate_issue_link", "link_key", "estimate_issue_link"]);
  await expect(issueInvoiceToken(db([KEY], [{ code: "PY004" }]).db, "i", 7, 41)).rejects.toThrow("LINK_EXPIRED");
  await expect(issueInvoiceToken(db([KEY], [{ code: "22023" }]).db, "i", 7, 41)).rejects.toMatchObject({ message: "INVOICE_LINK", code: "22023" });
});
