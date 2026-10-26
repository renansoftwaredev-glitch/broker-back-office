// Task R6a-3 fix round 1 (review m6): the deal's Audit section reads full audits only, so a light audit (the lead engine's, Ruling EN414)
// never shows there with a link to an audit page that answers 404.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";
import { fake } from "../actions/fake-supabase";

vi.mock("@/lib/supabase/server", async () => ({ createServerSupabase: async () => (await import("../actions/fake-supabase")).fake.client() }));
vi.mock("@/lib/data/load", () => ({ getClient: async () => ({ id: 7, pack_key: "ai-agency" }) }));
vi.mock("@/lib/plans/entitlements", () => ({ getEntitlements: async () => ({ client_id: 7, all: true, modules: [], usage: {} }) }));
const { AuditSection } = await import("@/components/business-audit/audit-section");

beforeEach(() => fake.reset());

test("the deal's Audit section reads the newest full audit only", async () => {
  fake.ok("opportunities.select", { company_id: 3 });
  fake.ok("business_audits.select", null);
  const html = renderToStaticMarkup(await AuditSection({ clientId: 7, opportunityId: 12, timeZone: "America/Chicago" }));
  expect(html).toContain("No audit of this business yet.");
  expect(fake.one("business_audits.select").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "mode", "full"]]));
});
