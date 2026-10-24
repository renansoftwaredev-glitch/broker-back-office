import { beforeEach, expect, test, vi } from "vitest";

// Fix round 1, M5: the audit pages' door. A client the member reaches (getClient answers) that is not the agency's own ai-agency account
// (every module on, refresh G7) is a 404, like a client the member does not reach.

const getClient = vi.fn();
const getEntitlements = vi.fn();
const notFound = vi.fn(() => {
  throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
});
vi.mock("next/navigation", () => ({ notFound: () => notFound() }));
vi.mock("@/lib/data/load", () => ({ getClient: (id: number) => getClient(id) }));
vi.mock("@/lib/plans/entitlements", () => ({ getEntitlements: (id: number) => getEntitlements(id) }));

const { auditClient } = await import("@/lib/business-audit/gate");

const own = { client_id: 7, all: true, modules: [], usage: {} };
beforeEach(() => {
  notFound.mockClear();
  getClient.mockReset();
  getEntitlements.mockReset().mockResolvedValue(own);
});

test("the agency's own ai-agency account opens", async () => {
  getClient.mockResolvedValue({ id: 7, pack_key: "ai-agency" });
  await expect(auditClient(7)).resolves.toMatchObject({ id: 7 });
  expect(notFound).not.toHaveBeenCalled();
});

test.each([
  ["an ai-agency account that is not the agency's own (a marketing agency on the setup)", "ai-agency", { ...own, all: false, modules: ["crm"] }],
  ["another pack's client, every module on", "hvac", own],
  ["a client with no pack", null, own],
])("a reachable client that is not the agency's own account is a 404: %s", async (_name, pack_key, entitlements) => {
  getClient.mockResolvedValue({ id: 8, pack_key });
  getEntitlements.mockResolvedValue(entitlements);
  await expect(auditClient(8)).rejects.toThrow("404");
  expect(notFound).toHaveBeenCalledTimes(1);
});
