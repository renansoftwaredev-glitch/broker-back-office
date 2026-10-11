import { readFileSync } from "node:fs";
import ts from "typescript";
import { beforeEach, expect, test, vi } from "vitest";

// server-only throws outside a Next.js server build (PF29).
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { CODE_MESSAGES } from "@/lib/actions/common";
import { saveLender } from "@/lib/actions/lenders";
import { recordCommission } from "@/lib/actions/money";
import { markSubmissionSent } from "@/lib/actions/submissions";
import type { ModuleKey } from "@/lib/proposals/modules";
import { fake } from "../actions/fake-supabase";

// The server actions of each gated module (plans spec §4.4, §9.4): a string is a file whose every exported action is gated; an object names
// the gated actions of a file that also holds ungated ones (money.ts: the fee actions stay on the funding pack). Each later module adds its
// own entry.
const GATED_ACTIONS: Partial<Record<ModuleKey, (string | { file: string; actions: string[] })[]>> = {
  lender_hub: [
    "src/lib/actions/lenders.ts",
    "src/lib/actions/programs.ts",
    "src/lib/actions/submissions.ts",
    "src/lib/actions/offers.ts",
    { file: "src/lib/actions/money.ts", actions: ["markFunded", "recordCommission", "recordClawback", "recordReturned"] },
  ],
};

// The body of each exported function of a file, by name.
function exportedBodies(file: string): Map<string, string> {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const bodies = new Map<string, string>();
  for (const node of source.statements) {
    if (ts.isFunctionDeclaration(node) && node.name && node.body && ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Export) {
      bodies.set(node.name.text, node.body.getText(source));
    }
  }
  return bodies;
}

const entries = Object.entries(GATED_ACTIONS).flatMap(([key, list]) => (list ?? []).map((entry) => [key, entry] as const));

test.each(entries)("every gated action of %s in %o calls requireModule", (key, entry) => {
  const file = typeof entry === "string" ? entry : entry.file;
  const bodies = exportedBodies(file);
  const names = typeof entry === "string" ? [...bodies.keys()] : entry.actions;
  expect(names.length, file).toBeGreaterThan(0);
  const call = new RegExp(`requireModule\\([^)]*"${key}"\\)`);
  for (const name of names) {
    expect(bodies.has(name), `${file} exports ${name}`).toBe(true);
    expect(bodies.get(name), `${name} in ${file}`).toMatch(call);
  }
});

const lender = {
  client_id: 7,
  name: "Example Capital",
  class: "mca" as const,
  channel: "portal",
  portal_url: "",
  credentials_location: "",
  support_desk: "",
  turn_time_hours: "",
  turn_time_source: "",
  bans_double_funding: "" as const,
  conduct_notes: "",
  next_review_on: "",
  manager_contact_id: null,
  backup_contact_id: null,
};
const refused = { ok: false, error: CODE_MESSAGES.PL001 };
// every call that writes: a table write, or a function other than the plan read
const writes = () => fake.calls.filter((c) => /\.(insert|update|upsert|delete)$/.test(c.key) || (c.key.startsWith("rpc.") && c.key !== "rpc.client_entitlements"));

beforeEach(() => {
  fake.reset();
  // a funding client on a plan without the lender hub
  fake.ok("rpc.client_entitlements", [{ client_id: 7, all_modules: false, modules: ["automations", "calendar", "crm"], usage: {} }]);
  fake.ok("clients.select", { pack_key: "funding" });
});

test("a lender action refuses with PL001 for a client without the lender hub", async () => {
  // the client id in the input
  expect(await saveLender(lender)).toEqual(refused);
  // the client id from the first read of the row (a submission, a commission)
  fake.ok("submissions.select", { client_id: 7 });
  expect(await markSubmissionSent({ submission_id: 61, document_ids: [], field_keys: [] })).toEqual(refused);
  fake.ok("commissions.select", { client_id: 7 });
  expect(await recordCommission({ commission_id: 8, received: "100", received_on: "2026-10-10" })).toEqual(refused);
  expect(writes()).toEqual([]);
  expect(fake.all("rpc.client_entitlements").map((c) => c.payload)).toEqual([{ p_client_ids: [7] }, { p_client_ids: [7] }, { p_client_ids: [7] }]);
});

test("the same actions go on once the plan holds the lender hub", async () => {
  fake.ok("rpc.client_entitlements", [{ client_id: 7, all_modules: false, modules: ["automations", "crm", "lender_hub"], usage: {} }]);
  fake.ok("lenders.insert", [{ id: 5 }]);
  expect(await saveLender(lender)).toEqual({ ok: true, data: { id: 5 } });
  fake.ok("commissions.select", { client_id: 7 });
  fake.ok("rpc.commission_record", null);
  expect(await recordCommission({ commission_id: 8, received: "100", received_on: "2026-10-10" })).toEqual({ ok: true, data: { id: 8 } });
  expect(writes().map((c) => c.key)).toEqual(["lenders.insert", "rpc.commission_record"]);
});
