// Task R6a-3 fix round 1 (review m6): the deal's Audit section reads full audits only, so a light audit (the lead engine's, Ruling EN414)
// never shows there with a link to an audit page that answers 404.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";
import { fake } from "../actions/fake-supabase";

vi.mock("@/lib/supabase/server", async () => ({ createServerSupabase: async () => (await import("../actions/fake-supabase")).fake.client() }));
const own = vi.hoisted(() => ({ account: false }));
vi.mock("@/lib/data/load", () => ({ getClient: async () => ({ id: 7, pack_key: "ai-agency" }), getOwnAccount: async () => own.account }));
vi.mock("@/lib/plans/entitlements", () => ({ getEntitlements: async () => ({ client_id: 7, all: true, modules: [], usage: {} }) }));
const { AuditSection } = await import("@/components/business-audit/audit-section");

beforeEach(() => {
  fake.reset();
  own.account = false;
});

test("the deal's Audit section reads the newest full audit only", async () => {
  fake.ok("opportunities.select", { company_id: 3 });
  fake.ok("business_audits.select", null);
  const html = renderToStaticMarkup(await AuditSection({ clientId: 7, opportunityId: 12, timeZone: "America/Chicago" }));
  expect(html).toContain("No audit of this business yet.");
  expect(fake.one("business_audits.select").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "mode", "full"]]));
});

// Task AR-2 (ai-readiness-spec.md revision 2.1, §10.2): one line for the owner interview, where the interview is offered (Trifecta's own
// account or a demo agency's); a health business's audit says it is not offered.
test("the deal's Audit section names the owner interview's state where it is offered", async () => {
  const audit = (interview: unknown, pack_key: string | null = "hvac") => ({
    id: 41, status: "review", started_at: "2026-11-05T14:00:00Z", reviewed_at: null, report: null, pack_key, business_audit_checks: [], business_audit_findings: [],
    business_audit_interviews: interview,
  });
  const html = async () => renderToStaticMarkup(await AuditSection({ clientId: 7, opportunityId: 12, timeZone: "America/New_York" }));
  fake.ok("opportunities.select", { company_id: 3 });
  fake.ok("packs.select", [{ compliance_flags: [] }]);
  fake.ok("business_audits.select", audit(null));
  fake.ok("clients.select", { agencies: { is_demo: false } });
  expect(await html()).not.toContain("Owner interview");
  fake.ok("clients.select", { agencies: { is_demo: true } });
  expect(await html()).toContain("Owner interview: not taken.");
  fake.ok("business_audits.select", audit({ status: "draft", finished_at: null }));
  expect(await html()).toContain("Owner interview: in progress.");
  own.account = true;
  fake.ok("clients.select", { agencies: { is_demo: false } });
  fake.ok("business_audits.select", audit([{ status: "done", finished_at: "2026-11-05T14:58:00Z" }]));
  // fix round 1 (N2): the date only, with a full stop as the section's other lines
  expect(await html()).toContain("Owner interview: finished Nov 5, 2026.</p>");
  fake.ok("packs.select", [{ compliance_flags: ["hipaa"] }]);
  fake.ok("business_audits.select", audit(null, "med-spa"));
  expect(await html()).toContain("Owner interview: not offered for health businesses.");
  // no audit yet: no line
  fake.ok("business_audits.select", null);
  expect(await html()).not.toContain("Owner interview");
});
