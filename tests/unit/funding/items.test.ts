// The items catalogue (Task F1-2a, funding spec §14.1) and its SQL twin: ITEMS, private.funding_item_keys() in the newest migration that
// defines it, and the pgTAP file's literal all equal tests/fixtures/funding/item-keys.json, in order (the audit's twins pattern).
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { claimProblems } from "@/lib/funding/claims";
import { isItemKey, ITEM_KEYS, ITEMS, itemsFor } from "@/lib/funding/items";
import { VAULT_CLASSES } from "@/lib/vault/files";
import fixture from "../../fixtures/funding/item-keys.json";

const keysIn = (block: string) => [...block.matchAll(/'([a-z0-9_]+)'/g)].map((k) => k[1]);

test("ITEMS holds the fixture's keys, in order", () => expect(ITEM_KEYS).toEqual(fixture));

test("the twin the database runs equals the fixture", () => {
  const defines = readdirSync("supabase/migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .filter((f) => /create (or replace )?function private\.funding_item_keys\b/.test(readFileSync(`supabase/migrations/${f}`, "utf8")));
  expect(defines.length).toBeGreaterThan(0);
  const sql = readFileSync(`supabase/migrations/${defines.at(-1)}`, "utf8");
  const body = sql.match(/create (?:or replace )?function private\.funding_item_keys\(\)[\s\S]*?\$\$([\s\S]*?)\$\$/);
  expect(body).not.toBeNull();
  expect(keysIn(body![1]!)).toEqual(fixture);
});

test("the pgTAP file's literal equals the fixture", () => {
  const sql = readFileSync("supabase/tests/funding_f1_intake.test.sql", "utf8");
  const block = sql.match(/-- the item keys\n[^[]*\[([^\]]*)\]/);
  expect(block).not.toBeNull();
  expect(keysIn(block![1]!)).toEqual(fixture);
});

test("every title and helper passes the claims check, and every class is a vault class", () => {
  for (const item of ITEMS) {
    expect([...claimProblems(item.title), ...claimProblems(item.helper)], item.key).toEqual([]);
    if (item.class !== null) expect(VAULT_CLASSES as readonly string[]).toContain(item.class);
  }
  // the identity numbers are vault values; the fee agreement (F2-B) and each owner's signature (F2-C2) are signed on a link, never uploaded
  expect(ITEMS.filter((i) => i.class === null).map((i) => i.key)).toEqual(["details", "fee_agreement", "owner_sign"]);
});

test("itemsFor keeps a product's own items and drops the rest", () => {
  const keys = (p: string | null) => itemsFor(p).map((i) => i.key);
  expect(keys(null)).not.toContain("sba_1919");
  expect(keys("SBA")).toEqual(expect.arrayContaining(["sba_1919", "sba_413"]));
  expect(keys("SBA")).not.toContain("equipment_quote");
  expect(keys("Equipment")).toContain("equipment_quote");
  expect(keys("Term loan")).toContain("bank_statements");
  expect(isItemKey("voided_check")).toBe(true);
  expect(isItemKey("application")).toBe(false); // the signature step is a request kind, not an item
});

test("F2-C2: each owner's signature is its own item, in the Missing band's words", () => {
  expect(ITEMS.find((i) => i.key === "owner_sign")).toMatchObject({ title: "Signature from each owner with 20% or more", class: null, phase: "application" });
});
