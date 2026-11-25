// Grant intelligence Phase 3 Task 38 (rulings T38-a to T38-d): loadNextSteps reads every workspace's applications in one set of chunked
// reads and builds each guide through the same guideSnapshotOf as loadGuideSnapshot, so the two give the same next step for the same
// application. A fake client applies the filters each read names (eq, neq, in, is, not is null, gte, range, maybeSingle) to its tables.
import { describe, expect, it } from "vitest";
import { FACT_CATALOGUE } from "@/lib/grants/facts";
import { nextStep } from "@/lib/grants/guide/steps";

type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>) {
  const calls: { table: string; column: string; ids: unknown[] }[] = [];
  let reads = 0;
  const from = (table: string) => {
    reads += 1;
    let list = [...(tables[table] ?? [])];
    let single = false;
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => ((list = list.filter((r) => r[c] === v)), q),
      neq: (c: string, v: unknown) => ((list = list.filter((r) => r[c] !== v)), q),
      in: (c: string, vs: unknown[]) => (calls.push({ table, column: c, ids: vs }), (list = list.filter((r) => vs.includes(r[c]))), q),
      is: (c: string, v: unknown) => ((list = list.filter((r) => (r[c] ?? null) === v)), q),
      not: (c: string, _op: "is", v: unknown) => ((list = list.filter((r) => (r[c] ?? null) !== v)), q),
      gte: (c: string, v: string) => ((list = list.filter((r) => Date.parse(String(r[c])) >= Date.parse(v))), q),
      order: () => q,
      range: (lo: number, hi: number) => ((list = list.slice(lo, hi + 1)), q),
      maybeSingle: () => ((single = true), q),
      then: (resolve: (v: unknown) => void) => resolve({ data: single ? (list[0] ?? null) : list, error: null }),
    };
    return q;
  };
  return { calls, reads: () => reads, client: { from, rpc: () => { throw new Error("no rpc is read for the guide"); } } };
}

const T = "2026-11-10T10:00:00+00:00"; // when the briefs were built
const AFTER = "2026-11-11T09:30:00.123456+00:00";
const BEFORE = "2026-11-09T09:30:00+00:00";
const grant = (id: number, close: string | null, o: Row = {}): Row => ({
  id, source_key: "grants_gov", record_type: "opportunity", data_origin: "live", title: `Grant ${id}`, funder_name: null, official_url: "https://grants.gov/x",
  source_status: "posted", close_date: close, close_at: null, close_tz: null, close_time_basis: "unknown", rolling: false, archive_date: null,
  last_verified_at: new Date().toISOString(), review_state: null, recheck_due: null, content_hash: `h${id}`, retrieved_at: new Date().toISOString(), ...o,
});
const app = (id: number, workspace: number, opportunity: number, o: Row = {}): Row => ({
  id, client_id: 1, workspace_id: workspace, opportunity_id: opportunity, stage: "eligibility_review", eligibility_decision: null, latest_check_id: null, ...o,
});
const review = (opportunity: number, o: Row = {}): Row => ({
  id: opportunity, opportunity_id: opportunity, owner_agency_id: 10, content_hash: `h${opportunity}`, deadline_at: null, deadline_tz: null, outcome: "complete", approved_at: T, ...o,
});
const brief = (id: number, application: number, o: Row = {}): Row => ({
  id, application_id: application, version: 1, status: "ready", built_at: T, recommendation: null, professional_points: [], test_data: false, ...o,
});
const signoff = (id: number, application: number, step: string, at: string, kind = "client_confirmed"): Row => ({
  id, application_id: application, step_key: step, kind, person_name: "Pat", person_role: null, note: null, points_acknowledged: [], recorded_by: null, recorded_at: at,
});

// ws 101: a fact the check needs is not on file; ws 102: rules reviewed, research ready but its approval is of an older build; ws 103: research
// approved (its newest version), the brief ready, the client confirmed goals and budget since it was built, one missing item open (another
// brief's item and an older acceptance do not count); ws 104: INELIGIBLE; ws 105: only a withdrawn application; ws 106: four open applications
// (T38-b): three whose step is to review the rules, closing Mar 1, Feb 1 and never, and one Ready for writing closing soonest, with no action:
// its brief was approved as Investigate further (fix round 1, M-3: a live grant, never an Eligible decision on test data); ws 107: one
// application whose guide is finished (live, Eligible, research approved, brief approved as Proceed, the client's sign-offs: ruling T38-h).
const TABLES: Record<string, Row[]> = {
  clients: [{ id: 1, agency_id: 10, timezone: "America/Chicago" }],
  grant_opportunities: [
    grant(201, "2027-06-01"), grant(202, "2027-06-01"), grant(203, "2027-06-01"), grant(204, "2027-06-01"), grant(205, "2027-06-01"),
    grant(261, "2027-03-01"), grant(262, "2027-02-01"), grant(263, null), grant(264, "2027-01-01"), grant(271, "2027-05-01"),
  ],
  grant_applications: [
    app(1, 101, 201, { eligibility_decision: "needs_verification", latest_check_id: 301 }),
    app(2, 102, 202, { eligibility_decision: "needs_verification", latest_check_id: 302 }),
    app(3, 103, 203, { eligibility_decision: "eligible", stage: "strategy_in_progress" }),
    app(4, 104, 204, { eligibility_decision: "ineligible", latest_check_id: 304 }),
    app(5, 105, 205, { stage: "withdrawn" }),
    app(61, 106, 261), app(62, 106, 262), app(63, 106, 263),
    app(64, 106, 264, { eligibility_decision: "eligible", stage: "strategy_approval" }),
    app(71, 107, 271, { eligibility_decision: "eligible", stage: "strategy_approval" }),
    app(9, 999, 201, { client_id: 2 }), // another client's
  ],
  grant_eligibility_findings: [
    { id: 1, check_id: 301, workspace_id: 101, fact_id: null, outcome: "unknown", missing: FACT_CATALOGUE.state.label },
    { id: 2, check_id: 399, workspace_id: 102, fact_id: null, outcome: "unknown", missing: FACT_CATALOGUE.employees.label }, // an older check's
  ],
  grant_requirement_reviews: [review(202), review(203), review(264), review(271), review(201, { content_hash: "an older version" })],
  grant_funder_profiles: [
    { id: 401, opportunity_id: 202, version: 1, status: "ready", inputs_hash: "p-new" },
    { id: 403, opportunity_id: 203, version: 1, status: "ready", inputs_hash: "p1" },
    { id: 404, opportunity_id: 203, version: 2, status: "ready", inputs_hash: "p2" },
    { id: 405, opportunity_id: 203, version: 3, status: "building", inputs_hash: null },
    { id: 406, opportunity_id: 264, version: 1, status: "ready", inputs_hash: "p6" },
    { id: 407, opportunity_id: 271, version: 1, status: "ready", inputs_hash: "p7" },
  ],
  grant_profile_reviews: [
    { profile_id: 401, owner_agency_id: 10, inputs_hash: "p-old", approved_at: T },
    { profile_id: 403, owner_agency_id: 10, inputs_hash: "p1", approved_at: T },
    { profile_id: 404, owner_agency_id: 10, inputs_hash: "p2", approved_at: T },
    { profile_id: 406, owner_agency_id: 10, inputs_hash: "p6", approved_at: T },
    { profile_id: 407, owner_agency_id: 10, inputs_hash: "p7", approved_at: T },
    { profile_id: 404, owner_agency_id: 11, inputs_hash: "p2", approved_at: T }, // another agency's
  ],
  grant_strategy_briefs: [
    brief(501, 3, { status: "superseded" }), brief(502, 3, { version: 2 }),
    brief(564, 64, { status: "approved", recommendation: "investigate" }),
    brief(571, 71, { status: "approved", recommendation: "proceed" }),
  ],
  grant_step_signoffs: [
    signoff(1, 3, "objectives", AFTER), signoff(2, 3, "budget", AFTER), signoff(3, 3, "evidence:601", BEFORE),
    signoff(4, 64, "objectives", AFTER), signoff(5, 64, "budget", AFTER), signoff(6, 71, "objectives", AFTER), signoff(7, 71, "budget", AFTER),
  ],
  grant_brief_claims: [
    { id: 601, brief_id: 502, claim_type: "missing_evidence", needed_fact_key: "employees", needed_doc_kind: null, needs: "none", removed_at: null },
    { id: 602, brief_id: 501, claim_type: "missing_evidence", needed_fact_key: "state", needed_doc_kind: null, needs: "none", removed_at: null },
    // Gate 3C I-1: the agency's own work on the same brief (a stale source, say) is never one of the client's missing items
    { id: 603, brief_id: 502, claim_type: "missing_evidence", needed_fact_key: null, needed_doc_kind: null, needs: "agency", removed_at: null },
  ],
  grant_facts: [],
  grant_documents: [],
};
const WORKSPACES = [101, 102, 103, 104, 105, 106, 107];

describe("loadNextSteps", () => {
  it("gives each workspace the same next step as loadGuideSnapshot gives its application (T38-a)", async () => {
    const { loadGuideSnapshot, loadNextSteps } = await import("@/lib/grants/data");
    const { client } = fakeDb(TABLES);
    const steps = await loadNextSteps(client as never, 1, WORKSPACES);
    const single = async (id: number) => nextStep(await loadGuideSnapshot(fakeDb(TABLES).client as never, 1, id));
    for (const [workspace, id, key] of [[101, 1, "profile"], [102, 2, "research"], [103, 3, "ask_client"], [104, 4, "eligibility"], [106, 62, "rules"]] as const) {
      const { applicationId, grantTitle, ...step } = steps.get(workspace)!;
      expect({ applicationId, grantTitle, key: step.key }).toEqual({ applicationId: id, grantTitle: `Grant ${TABLES.grant_applications!.find((a) => a.id === id)!.opportunity_id}`, key });
      expect(step).toEqual(await single(id));
    }
    expect((await loadGuideSnapshot(fakeDb(TABLES).client as never, 1, 3)).openGapIds).toEqual([601]);
  });

  it("chooses a step with an action, then the nearest close date, none last (T38-b), and leaves out a workspace with no open application (T38-d)", async () => {
    const { loadGuideSnapshot, loadNextSteps } = await import("@/lib/grants/data");
    const writing = nextStep(await loadGuideSnapshot(fakeDb(TABLES).client as never, 1, 64));
    // it closes soonest, but has no action; final review I-4: blocked, it says so, with the block's words as its reason
    expect(writing).toMatchObject({ key: "writing", state: "current", title: "Not ready for writing", action: null, why: "The approved recommendation is not Proceed.", blockedBy: null });
    const steps = await loadNextSteps(fakeDb(TABLES).client as never, 1, WORKSPACES);
    expect(steps.get(106)?.applicationId).toBe(62);
    expect(steps.has(105)).toBe(false);
    expect(steps.has(999)).toBe(false);
    const late = { ...TABLES, grant_applications: TABLES.grant_applications!.filter((a) => a.id !== 62) };
    expect((await loadNextSteps(fakeDb(late).client as never, 1, [106])).get(106)?.applicationId).toBe(61);
    const undated = { ...TABLES, grant_applications: TABLES.grant_applications!.filter((a) => a.id !== 61 && a.id !== 62) };
    expect((await loadNextSteps(fakeDb(undated).client as never, 1, [106])).get(106)?.applicationId).toBe(63);
  });

  it("closes Ask the client on the client's items alone: the agency's own work on the brief never waits for the client (Gate 3C I-1)", async () => {
    const { loadGuideSnapshot } = await import("@/lib/grants/data");
    const accepted = { ...TABLES, grant_step_signoffs: [...TABLES.grant_step_signoffs!, signoff(8, 3, "evidence:601", AFTER)] };
    const snapshot = await loadGuideSnapshot(fakeDb(accepted).client as never, 1, 3);
    expect([snapshot.openEvidence, snapshot.openGapIds]).toEqual([0, []]);
    expect(nextStep(snapshot)?.key).not.toBe("ask_client");
  });

  // fix round 1 (ruling T42b-b): the guide reads a fact key as Readiness and the match do (T31-a): a key whose newest fact lost its document
  // is not known, so its gap stays open though an older confirmed fact of the key is on file
  it("leaves a gap open while its key's newest fact lost its document, and closes it on the key's newest usable fact", async () => {
    const { loadGuideSnapshot } = await import("@/lib/grants/data");
    const { DISPOSED_QUOTE } = await import("@/lib/grants/evidence");
    const fact = (id: number, at: string, o: Row = {}): Row => ({
      id, workspace_id: 103, field_key: "employees", value: { count: 12, basis: "total" }, state: "confirmed", created_at: at, valid_until: null,
      supersedes_id: null, document_id: null, quote: null, ...o,
    });
    const older = fact(901, "2026-10-01T00:00:00+00:00");
    const gone = fact(902, "2026-11-05T00:00:00+00:00", { document_id: 70, quote: DISPOSED_QUOTE });
    const open = async (facts: Row[]) => (await loadGuideSnapshot(fakeDb({ ...TABLES, grant_facts: facts }).client as never, 1, 3)).openGapIds;
    expect(await open([older, gone])).toEqual([601]);
    expect(await open([older])).toEqual([]);
  });

  // Phase 5 bridge B4's flow fixes: an application past the strategy is named by its writing stage, never left at Ready for writing
  it("names the writing stages by the application page's titles, then With the client", async () => {
    const { loadNextSteps } = await import("@/lib/grants/data");
    const named = async (stage: string) => {
      const tables = { ...TABLES, grant_applications: TABLES.grant_applications!.map((a) => (a.id === 71 ? { ...a, stage } : a)) };
      return (await loadNextSteps(fakeDb(tables).client as never, 1, [107])).get(107);
    };
    expect(await named("drafting")).toMatchObject({ applicationId: 71, title: "Write the application", state: "current", action: { label: "Open Writing", href: "/clients/1/grants/applications/71/writing" } });
    expect(await named("internal_review")).toMatchObject({ title: "Our own review", state: "current" });
    expect(await named("client_review")).toMatchObject({ title: "With the client", state: "current", action: null });
  });
  it("keeps a finished application's workspace, with its last step, Ready for writing, done and with no action (ruling T38-h)", async () => {
    const { loadGuideSnapshot, loadNextSteps } = await import("@/lib/grants/data");
    expect(nextStep(await loadGuideSnapshot(fakeDb(TABLES).client as never, 1, 71))).toBeNull(); // every step is done
    const step = (await loadNextSteps(fakeDb(TABLES).client as never, 1, WORKSPACES)).get(107);
    expect(step).toMatchObject({ applicationId: 71, grantTitle: "Grant 271", key: "writing", title: "Ready for writing", state: "done", action: null, blockedBy: null });
  });

  it("never reads once per customer: 400 more customers cost only the extra 200-id requests for their applications", async () => {
    const { loadNextSteps } = await import("@/lib/grants/data");
    const six = fakeDb(TABLES);
    await loadNextSteps(six.client as never, 1, WORKSPACES);
    const many = fakeDb(TABLES);
    await loadNextSteps(many.client as never, 1, [...WORKSPACES, ...Array.from({ length: 400 }, (_, i) => 1000 + i)]);
    expect(many.reads()).toBe(six.reads() + 2); // the 406 workspace ids are three requests, not one
    expect(Math.max(...many.calls.map((c) => c.ids.length))).toBe(200);
    expect(many.calls.filter((c) => c.table === "grant_applications").map((c) => c.ids.length)).toEqual([200, 200, 7]);
  });
});
