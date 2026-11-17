// Grant platform Phase 5 Task 3 (ruling T3-a): the checklist actions check their input before any query and say each database refusal in
// the house words, read by its code; "Ask the client" issues the link's token for the link the database made, and shows the path once.
import { beforeEach, expect, test, vi } from "vitest";

const issued = vi.hoisted(() => ({ calls: [] as unknown[][], path: "/d/token" as string | null }));
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => ({ admin: true }) }));
vi.mock("@/lib/sync/scoped-db", () => ({ scopedDb: (_db: unknown, clientId: number) => ({ clientId }) }));
vi.mock("@/lib/vault/link", () => ({
  issueDocumentLink: async (...args: unknown[]) => {
    issued.calls.push(args);
    return issued.path;
  },
}));
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { askClientForItems, attachChecklistDocument, waiveChecklistItem } from "@/lib/actions/grant-checklist";
import { failure, fake } from "./fake-supabase";

beforeEach(() => {
  fake.reset();
  issued.calls = [];
  issued.path = "/d/token";
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("grant_applications.select", { client_id: 7 });
  fake.ok("grant_package_items.select", { client_id: 7 });
});

test("askClientForItems: the database makes the link, then its token is issued for that link and client, and the path is returned", async () => {
  fake.ok("rpc.grant_package_request", 91);
  expect(await askClientForItems({ applicationId: 5, itemIds: [3, 4] })).toEqual({ ok: true, data: { link: "/d/token" } });
  const args = fake.one("rpc.grant_package_request").payload as Record<string, unknown>;
  expect(args).toMatchObject({ p_application_id: 5, p_item_ids: [3, 4] });
  expect(Date.parse(args.p_expires_at as string)).toBeGreaterThan(Date.parse(args.p_due_at as string));
  expect(issued.calls).toEqual([[{ clientId: 7 }, 91, args.p_expires_at]]);
});

test("askClientForItems: no items, or a refusal, asks nothing more; a token that cannot be issued is said", async () => {
  expect(await askClientForItems({ applicationId: 5, itemIds: [] })).toMatchObject({ ok: false, fieldErrors: { itemIds: expect.any(String) } });
  expect(fake.all("rpc.grant_package_request")).toHaveLength(0);
  fake.fail("rpc.grant_package_request", failure("22023"));
  expect(await askClientForItems({ applicationId: 5, itemIds: [3] })).toMatchObject({ ok: false, fieldErrors: { itemIds: expect.any(String) } });
  fake.fail("rpc.grant_package_request", failure("P0002"));
  expect(await askClientForItems({ applicationId: 5, itemIds: [3] })).toMatchObject({ ok: false, error: expect.stringContaining("primary contact") });
  expect(issued.calls).toHaveLength(0);
  fake.ok("rpc.grant_package_request", 92);
  issued.path = null;
  expect(await askClientForItems({ applicationId: 5, itemIds: [3] })).toEqual({ ok: false, error: "The link could not be made, so it was turned off. Try again." });
});

test("waiveChecklistItem: a note under 10 characters is refused before any query; GR004 is said in its words", async () => {
  expect(await waiveChecklistItem({ itemId: 3, note: "Not need" })).toMatchObject({ ok: false, fieldErrors: { note: expect.any(String) } });
  expect(fake.all("rpc.grant_package_item_waive")).toHaveLength(0);
  fake.fail("rpc.grant_package_item_waive", failure("GR004"));
  expect(await waiveChecklistItem({ itemId: 3, note: "The funder confirmed it is not needed." })).toEqual({ ok: false, error: CODE_MESSAGES.GR004 });
});

test("attachChecklistDocument: another workspace's document (23503) is said on the field", async () => {
  fake.fail("rpc.grant_package_item_set", failure("23503"));
  expect(await attachChecklistDocument({ itemId: 3, grantDocumentId: 8 })).toMatchObject({
    ok: false,
    fieldErrors: { grantDocumentId: "Choose one of this customer's grant documents" },
  });
});
