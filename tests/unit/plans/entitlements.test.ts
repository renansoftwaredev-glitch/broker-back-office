import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { NotInPlan } from "@/components/not-in-plan";
import { UsageNotice } from "@/components/usage-notice";
import { CODE_MESSAGES, dbFailure } from "@/lib/actions/common";
import { getEntitlements, loadEntitlements, moduleOn, requireModule } from "@/lib/plans/entitlements";
import { fake } from "../actions/fake-supabase";

const usage = { ai_messages: { used: 0, included: 1500 }, ai_voice_minutes: { used: 0, included: 300 } };
const row = (client_id: number, modules: string[], extra: Record<string, unknown> = {}) => ({ client_id, all_modules: false, modules, usage, ...extra });

beforeEach(() => {
  fake.reset();
  vi.restoreAllMocks();
});

test("the plan codes carry the spec's words", () => {
  expect(CODE_MESSAGES.PL001).toBe("Not in your plan. This feature is off for this account.");
  expect(CODE_MESSAGES.PL002).toBe("This month's allowance is used up. More come on the 1st, or sooner if the plan changes.");
  expect(CODE_MESSAGES.PL003).toBe("Only an owner can mark an account as the platform's own.");
  // a definer that raises one shows these words, never the database's
  expect(dbFailure({ code: "PL001", message: "Not in your plan." }, "save").result).toEqual({ ok: false, error: CODE_MESSAGES.PL001 });
  expect(dbFailure({ code: "PL003", message: "raw" }, "save").result).toEqual({ ok: false, error: CODE_MESSAGES.PL003 });
});

test("requireModule throws the PL001 message when the module is off", async () => {
  fake.ok("rpc.client_entitlements", [row(7, ["automations", "crm"])]);
  await expect(requireModule(7, "courses")).rejects.toMatchObject({ result: { ok: false, error: CODE_MESSAGES.PL001 } });
  expect(fake.one("rpc.client_entitlements").payload).toEqual({ p_client_ids: [7] });
});

test("requireModule passes a module the plan holds, and an own account for any module", async () => {
  fake.ok("rpc.client_entitlements", [row(7, ["automations", "courses", "crm"])]);
  await expect(requireModule(7, "courses")).resolves.toBeUndefined();
  fake.ok("rpc.client_entitlements", [row(7, ["automations", "crm"], { all_modules: true })]);
  await expect(requireModule(7, "lender_hub")).resolves.toBeUndefined();
});

test("requireModule refuses when the read fails or the client has no row, and logs only the code", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("rpc.client_entitlements", { code: "XX000", message: 'permission denied for table "client_plans"' });
  await expect(requireModule(7, "courses")).rejects.toMatchObject({ result: { error: CODE_MESSAGES.PL001 } });
  expect(log).toHaveBeenCalledOnce();
  expect(JSON.stringify(log.mock.calls)).not.toContain("permission denied");
  expect(JSON.stringify(log.mock.calls)).toContain("XX000");
  fake.ok("rpc.client_entitlements", []); // a client the caller cannot reach
  await expect(requireModule(7, "courses")).rejects.toMatchObject({ result: { error: CODE_MESSAGES.PL001 } });
});

test("loadEntitlements maps rows by client and returns an empty map when the call fails", async () => {
  fake.ok("rpc.client_entitlements", [row(3, ["automations", "crm"]), row(4, ["automations", "courses", "crm"], { all_modules: true })]);
  const supabase = fake.client() as unknown as Parameters<typeof loadEntitlements>[0];
  const loaded = await loadEntitlements(supabase, [3, 4, 5]);
  expect([...loaded.keys()]).toEqual([3, 4]);
  expect(loaded.get(3)).toEqual({ client_id: 3, all: false, modules: ["automations", "crm"], usage });
  expect(loaded.get(4)).toMatchObject({ client_id: 4, all: true, modules: ["automations", "courses", "crm"] });
  expect(fake.all("rpc.client_entitlements")).toHaveLength(1); // one call for every listed client
  expect(fake.one("rpc.client_entitlements").payload).toEqual({ p_client_ids: [3, 4, 5] });

  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("rpc.client_entitlements", { code: "42501", message: "client 3 is Acme" });
  expect((await loadEntitlements(supabase, [3])).size).toBe(0);
  expect(log).toHaveBeenCalledWith("could not load the plans", { code: "42501" });
  expect(JSON.stringify(log.mock.calls)).not.toContain("Acme");
});

test("loadEntitlements asks nothing for no clients, keeps only known modules, and keeps a usage entry only when it is well formed", async () => {
  const supabase = fake.client() as unknown as Parameters<typeof loadEntitlements>[0];
  expect((await loadEntitlements(supabase, [])).size).toBe(0);
  expect(fake.calls).toHaveLength(0);
  fake.ok("rpc.client_entitlements", [
    row(3, ["automations", "crm", "not_a_module", "courses"], {
      usage: { ai_messages: { used: 5, included: null }, ai_voice_minutes: { used: "many", included: 300 }, texts: { used: 1, included: 2 } },
    }),
  ]);
  const ent = (await loadEntitlements(supabase, [3])).get(3)!;
  expect(ent.modules).toEqual(["automations", "crm", "courses"]);
  expect(ent.usage).toEqual({ ai_messages: { used: 5, included: null } }); // an own account has no cap; a malformed or unknown metric is dropped
});

test("moduleOn is true for a core key without asking the database", async () => {
  expect(await moduleOn(7, "crm")).toBe(true);
  expect(await moduleOn(7, "automations")).toBe(true);
  expect(await moduleOn(7, "inbox")).toBe(true); // Ruling EN260
  expect(await moduleOn(7, "calendar")).toBe(true); // Ruling EN368
  expect(fake.calls).toHaveLength(0);
});

test("moduleOn follows the client's modules, and is false without a row", async () => {
  fake.ok("rpc.client_entitlements", [row(7, ["automations", "courses", "crm"])]);
  expect(await moduleOn(7, "courses")).toBe(true);
  expect(await moduleOn(7, "communities")).toBe(false);
  fake.ok("rpc.client_entitlements", []);
  expect(await moduleOn(7, "courses")).toBe(false);
});

test("getEntitlements is the core only when the client has no row", async () => {
  fake.ok("rpc.client_entitlements", []);
  expect(await getEntitlements(7)).toEqual({ client_id: 7, all: false, modules: ["crm", "automations", "inbox", "calendar"], usage: {} });
});

test("the Not in your plan page says it in the spec's words, and an owner or admin gets the link", () => {
  const sentence = "This part of the app is not in this account's plan. Nothing was deleted: what was saved here comes back when it is added again.";
  const text = (html: string) => html.replaceAll("&#x27;", "'");
  const admin = text(renderToStaticMarkup(NotInPlan({ clientId: 12, canChange: true })));
  expect(admin).toContain('<h1 class="page-title">Not in your plan</h1>');
  expect(admin).toContain(sentence);
  expect(admin).toMatch(/<a [^>]*href="\/clients\/12\/settings\/plan"[^>]*>Change the plan<\/a>/);
  expect(admin).not.toContain("An owner or admin of your agency can add it.");
  const staff = text(renderToStaticMarkup(NotInPlan({ clientId: 12, canChange: false })));
  expect(staff).toContain(sentence);
  expect(staff).toContain("An owner or admin of your agency can add it.");
  expect(staff).not.toContain("Change the plan");
  expect(staff).not.toContain("href=");
});

test("the usage notice has one status line per metric that is near or at its cap, in the registry's order", () => {
  const html = (u: Parameters<typeof UsageNotice>[0]["usage"]) => renderToStaticMarkup(UsageNotice({ usage: u }) ?? null);
  expect(html({})).toBe("");
  expect(html({ ai_messages: { used: 100, included: 1500 }, ai_voice_minutes: { used: 5, included: null } })).toBe("");
  const lines = html({ ai_voice_minutes: { used: 300, included: 300 }, ai_messages: { used: 1200, included: 1500 } });
  expect(lines.match(/role="status"/g)).toHaveLength(2);
  expect(lines.indexOf("Written replies and drafts: 1,200 of 1,500 used this month.")).toBeGreaterThan(-1);
  expect(lines.indexOf("Written replies and drafts")).toBeLessThan(lines.indexOf("Receptionist minutes")); // ai_messages first, whatever the object's order
  expect(lines).toContain("Receptionist minutes: all 300 for this month are used. Calls go to your usual line until the 1st, or sooner if the plan changes.");
  expect(html({ ai_messages: { used: 1500, included: 1500 } })).toContain("Written replies and drafts: all 1,500 for this month are used. More come on the 1st, or sooner if the plan changes.");
  expect(html({ ai_messages: { used: 900, included: 0 } })).toBe(""); // no AI tier: nothing to warn about
});

test("every page shows the notice from 90% or at the cap; Home and Plan add the lines from 80% (Task 96e, decision 3)", () => {
  const html = (band: "high" | "near", u: Parameters<typeof UsageNotice>[0]["usage"]) => renderToStaticMarkup(UsageNotice({ usage: u, band }) ?? null);
  const near = { ai_messages: { used: 1200, included: 1500 } }; // 80%
  const high = { ai_messages: { used: 1350, included: 1500 } }; // 90%
  const full = { ai_voice_minutes: { used: 300, included: 300 } };
  expect(html("high", near)).toBe("");
  expect(html("near", near)).toContain("1,200 of 1,500");
  expect(html("high", high)).toContain("1,350 of 1,500");
  expect(html("near", high)).toBe("");
  expect(html("high", full)).toContain("all 300");
  expect(html("near", full)).toBe("");
});
