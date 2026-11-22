// Task SEC-1 (M1): an invoice, estimate or appointment link is the server's HMAC (LINK_TOKEN_SECRET) of the record's ids and the record's
// own random key, which only the database holds (link_key, made on the record's first link). A leaked secret alone no longer opens every
// record, a new key ("Make a new link") turns the old link off, and the record keeps one link, so Send again and Copy link give the link
// the customer already has. A record linked before SEC-1 has no key: its link is the old HMAC, so the links already sent keep working.
import { createHmac } from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { estimateToken } from "@/lib/payments/estimates";
import { invoiceToken } from "@/lib/payments/invoice-link";
import { keyedToken, linkKey } from "@/lib/link-key";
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
