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

const isExported = (node: ts.Node) => ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

// What a file exports, from its source: the body of each exported function by name (a function declaration, or a variable whose value is
// an arrow function or a function expression), and every other value it exports (a variable with any other value, a re-export, a default
// export), which the scan cannot read. Type exports are neither.
function exportsOf(text: string) {
  const source = ts.createSourceFile("scanned.ts", text, ts.ScriptTarget.Latest, true);
  const bodies = new Map<string, string>();
  const other: string[] = [];
  for (const node of source.statements) {
    if (ts.isFunctionDeclaration(node) && isExported(node)) {
      if (node.name && node.body) bodies.set(node.name.text, node.body.getText(source));
      else other.push("a function with no name or body");
    } else if (ts.isVariableStatement(node) && isExported(node)) {
      for (const declaration of node.declarationList.declarations) {
        const value = declaration.initializer;
        if (value && (ts.isArrowFunction(value) || ts.isFunctionExpression(value))) bodies.set(declaration.name.getText(source), value.body.getText(source));
        else other.push(declaration.name.getText(source));
      }
    } else if ((ts.isExportDeclaration(node) && !node.isTypeOnly) || ts.isExportAssignment(node)) other.push(node.getText(source));
  }
  return { bodies, other };
}

// The problems of one entry: each gated action that does not call requireModule with the key (or is missing), and, for a file whose every
// export is gated, each export that is not a function the scan can read. None means the entry is gated.
function scanProblems(text: string, key: string, actions?: string[]): string[] {
  const { bodies, other } = exportsOf(text);
  const call = new RegExp(`requireModule\\([^)]*"${key}"\\)`);
  const names = actions ?? [...bodies.keys()];
  return [
    ...(names.length === 0 ? ["no exported action"] : []),
    ...names.filter((name) => !call.test(bodies.get(name) ?? "")),
    ...(actions ? [] : other.map((name) => `${name} is not a function`)),
  ];
}

const entries = Object.entries(GATED_ACTIONS).flatMap(([key, list]) => (list ?? []).map((entry) => [key, entry] as const));

test.each(entries)("every gated action of %s in %o calls requireModule", (key, entry) => {
  const file = typeof entry === "string" ? entry : entry.file;
  expect(scanProblems(readFileSync(file, "utf8"), key, typeof entry === "string" ? undefined : entry.actions), file).toEqual([]);
});

test("the scan catches an exported arrow function that does not check the module, and an export it cannot read", () => {
  const source = [
    '"use server";',
    'export async function gated(input: { client_id: number }) { await requireModule(input.client_id, "lender_hub"); }',
    'export const quick = async (id: number) => requireModule(id, "lender_hub");',
    "export const ungated = async (input: { client_id: number }) => { return input.client_id; };",
    "export const wrapped = withRetry(async () => 1);",
    "export type Input = { client_id: number };",
  ].join("\n");
  expect(scanProblems(source, "lender_hub")).toEqual(["ungated", "wrapped is not a function"]);
  // a mixed file is checked for the actions it names only
  expect(scanProblems(source, "lender_hub", ["gated", "quick"])).toEqual([]);
  expect(scanProblems(source, "lender_hub", ["gated", "missing"])).toEqual(["missing"]);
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
