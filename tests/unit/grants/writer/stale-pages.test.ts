// Grant writer Phase 4 delta review M1: the section, budget, review and plan pages decide whether the research changed by asking
// inputCurrent once (the CURRENCY_SELECT row getWriting reads), not superseded_at alone. Live research that went stale is not superseded
// until someone takes new research, so here the stored research is unsuperseded and inputCurrent answers false. Each page then says the
// Writing page's words with Take the new research (the application is at drafting), offers no control the stale research would refuse,
// and draws one it keeps on the page (the plan's Confirm plan and Write plan notes) as unusable, the reason in words. With inputCurrent true
// none of it shows. The real pages, rendered on the server; the loaders, the actions and the session are stand-ins.
import { readFileSync } from "node:fs";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const currency = vi.hoisted(() => ({ current: false }));
vi.mock("@/lib/grants/writer/contract/currency", async (actual) => ({
  ...(await actual<typeof import("@/lib/grants/writer/contract/currency")>()), inputCurrent: vi.fn(async () => currency.current),
}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({}) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => "/", notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("@/lib/plans/entitlements", () => ({ moduleOn: async () => true }));
vi.mock("@/lib/data/team", () => ({ getClientTeam: async () => [] }));
vi.mock("@/lib/data/load", async (actual) => ({
  ...(await actual<typeof import("@/lib/data/load")>()),
  getClient: async () => ({ id: 7, name: "Harbor Mill", timezone: "UTC", pack_key: "funding", agency_id: 1 }),
  getMemberRoles: async () => [],
}));
vi.mock("@/lib/actions/grant-writing", () => ({}));
vi.mock("@/lib/actions/grant-budget", () => ({}));
vi.mock("@/lib/actions/grant-review", () => ({}));
const data = vi.hoisted(() => ({ found: null as unknown, packet: null as unknown, rounds: [] as unknown[] }));
vi.mock("@/lib/grants/writer/data", async (actual) => ({
  ...(await actual<typeof import("@/lib/grants/writer/data")>()),
  getWriting: async () => data.found,
  loadPacket: async () => data.packet,
  loadAiScope: async () => ({ scope: "full_drafting", rule: "allowed" }),
  loadBudget: async () => null,
  loadVersionsOf: async () => [],
  loadVersionTexts: async () => new Map(),
  loadReviews: async () => ({ rounds: data.rounds, shown: null, results: [], findings: [] }),
}));

import BudgetPage from "@/app/(app)/clients/[clientId]/grants/applications/[applicationId]/writing/budget/page";
import PlanPage from "@/app/(app)/clients/[clientId]/grants/applications/[applicationId]/writing/plan/page";
import ReviewPage from "@/app/(app)/clients/[clientId]/grants/applications/[applicationId]/writing/review/page";
import SectionPage from "@/app/(app)/clients/[clientId]/grants/applications/[applicationId]/writing/sections/[sectionId]/page";
import { parseWriterInput } from "@/lib/grants/writer/contract/packet-v1";
import { textOf } from "../../actions/fake-supabase";

const CHANGED = "The research changed. Take the new research to go on.";
const parsed = parseWriterInput(JSON.parse(readFileSync("tests/fixtures/grants/writer/packets/nsf-rubric-full.json", "utf8")));
if (!parsed.ok) throw new Error("the fixture packet does not parse");
const VERSION = {
  id: 31, section_id: 3, version_no: 1, parent_version_id: null, input_id: 21, action: "manual_edit", author_kind: "staff", created_by: null,
  created_at: "2026-11-20T10:00:00Z", word_count: 6, char_count: 31, dropped: 0, over_limit: false, ai_derived: false, flags: [],
  body: { paragraphs: [{ sentences: [{ id: 1, text: "This section sets out the work.", kind: "framing", cites: [] }] }] },
};
beforeEach(() => {
  data.rounds = [];
  data.packet = parsed.input;
  data.found = {
    app: { id: 5, client_id: 7, workspace_id: 9, stage: "drafting" },
    opportunity: { title: "Rural Equipment Grant", funder_name: null, data_origin: "live" },
    proposal: { id: 11, input_id: 21, data_origin: "live", plan_confirmed_at: "2026-11-20T10:00:00Z", plan_confirmed_by: null, plan_hash: "d".repeat(64),
                plan_unplaced: [], plan_hand_checks: [] },
    // the research at drafting, unsuperseded: only inputCurrent can say it went stale
    input: { id: 21, application_id: 5, origin: "phase3", superseded_at: null, taken_at: "2026-11-20T09:00:00Z", data_origin: "live", ai_rule: "allowed",
             ai_scope: "full_drafting", packet: { packet: {} } },
    sections: [{ id: 3, position: 1, title: "Project Narrative", required: true, source_ref_keys: ["item:-1404"], criterion_ref_keys: [], limit_kind: null,
                 limit_value: null, limit_ref_key: null, word_budget: null, plan_notes: null, notes_requested_at: null, notes_error: null, current_version_id: 31,
                 updated_at: "2026-11-20T10:00:00Z", write_requested_at: null, write_error: null, write_error_reason: null }],
    current: new Map([[31, VERSION]]),
  };
});
const params = { clientId: "7", applicationId: "5", sectionId: "3" };
const render = async (page: (props: never) => Promise<ReactElement>) =>
  renderToStaticMarkup(await page({ params: Promise.resolve(params), searchParams: Promise.resolve({}) } as never));
/** Each <button> as its text and whether it can be used (a house Button disabled with focusableWhenDisabled carries aria-disabled). */
const buttons = (html: string) => [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)]
  .map(([, attrs, inner]) => [textOf(inner!).trim(), !/aria-disabled="true"|\sdisabled=""/.test(attrs!)] as const);

describe.each([
  ["section", SectionPage, ["Draft this section", "Regenerate", "Save", "Restore this version"]],
  ["budget", BudgetPage, ["Start the budget", "Confirm budget", "Ask for a proposed structure"]],
  ["review", ReviewPage, ["Ask for a review"]],
  ["plan", PlanPage, []],
] as const)("the %s page", (_name, page, refused) => {
  it("on research inputCurrent calls stale (unsuperseded): the Writing page's words with Take the new research, and no refused control usable", async () => {
    currency.current = false;
    const html = await render(page as never);
    expect(textOf(html)).toContain(CHANGED);
    expect(buttons(html)).toContainEqual(["Take the new research", true]);
    for (const name of refused) expect(buttons(html).filter(([n, usable]) => n === name && usable), name).toEqual([]);
  });

  it("on current research: none of it", async () => {
    currency.current = true;
    const html = await render(page as never);
    expect(textOf(html)).not.toContain(CHANGED);
    expect(buttons(html).map(([n]) => n)).not.toContain("Take the new research");
  });
});

// Final merge fix round 1 (review I-4, ruling M-g): a round stopped by an AI switch names the switch and who turns it back on
it.each([
  ["AI_OFF", "AI is off for this client. An owner or admin can turn it back on in Settings, AI."],
  ["AI_JOB_OFF_GRANTS", 'The AI job "Grants" is off for this client. An owner or admin can turn it back on in Settings, AI.'],
])("the review page words a round that ended %s, and any other failure as before", async (error, words) => {
  currency.current = true;
  const round = { id: 4, round_no: 2, status: "failed", error, created_at: "2026-11-20T10:00:00Z", done_at: null, scope: "full_drafting", version_ids: [31], input_id: 21, plan_hash: null, points: null, points_possible: null, not_judged_points: null, open_critical_major: null };
  data.rounds = [round];
  const html = textOf(await render(ReviewPage as never));
  expect(html).toContain(`Round 2 could not be finished. ${words}`);
  expect(html).not.toContain("Ask for a new review.");
  data.rounds = [{ ...round, error: "AI_HTTP_500" }];
  expect(textOf(await render(ReviewPage as never))).toContain("Round 2 could not be finished. Ask for a new review.");
});

it("the plan page draws Confirm plan and Write plan notes as unusable on stale research, the reason in words", async () => {
  (data.found as { proposal: { plan_confirmed_at: string | null } }).proposal.plan_confirmed_at = null;
  currency.current = false;
  const html = await render(PlanPage as never);
  expect(buttons(html)).toContainEqual(["Confirm plan", false]);
  expect(buttons(html)).toContainEqual(["Write plan notes", false]);
  expect(html).toMatch(/id="confirm-plan-hint"[^>]*>The research changed\. Take the new research to go on\.</);
  expect(html).toMatch(/id="write-notes-hint"[^>]*>The research changed\. Take the new research to go on\.</);
  currency.current = true;
  expect(buttons(await render(PlanPage as never))).toContainEqual(["Confirm plan", true]);
});
