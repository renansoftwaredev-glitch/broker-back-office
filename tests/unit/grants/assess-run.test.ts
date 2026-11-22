// Gate 3C I-2 (ruling T37-b): Application Readiness reads the brief and the open-item rule the guide and the Strategy page read. Its evidence
// gaps and section notes come from the newest built brief (currentBriefs), each gap closed by openGapIds with the same documents and usable
// keys; support for the match stays on the approved brief (spec §11.1). One case per divergence the review names, and the agency's own work
// (Gate 3C I-1), which is never one of the client's missing items. A fake client applies the filters each read names; the save is captured.
import { describe, expect, it } from "vitest";
import { runAssessment } from "@/lib/grants/assess/run";
import { DISPOSED_QUOTE } from "@/lib/grants/evidence";

type Row = Record<string, unknown>;
const EMPTY_KIND = { n: 0, numbers: {} };
function fakeAdmin(tables: Record<string, Row[]>, rpcs: Record<string, unknown>) {
  const saved: { p: Row }[] = [];
  const result = (data: unknown) => ({ data, error: null });
  const from = (table: string) => {
    let list = [...(tables[table] ?? [])];
    let single = false;
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => ((list = list.filter((r) => r[c] === v)), q),
      neq: (c: string, v: unknown) => ((list = list.filter((r) => r[c] !== v)), q),
      in: (c: string, vs: unknown[]) => ((list = list.filter((r) => vs.includes(r[c]))), q),
      is: (c: string, v: unknown) => ((list = list.filter((r) => (r[c] ?? null) === v)), q),
      not: (c: string, _op: "is", v: unknown) => ((list = list.filter((r) => (r[c] ?? null) !== v)), q),
      gte: (c: string, v: string) => ((list = list.filter((r) => Date.parse(String(r[c])) >= Date.parse(v))), q),
      or: () => q,
      order: (c: string, o?: { ascending?: boolean }) => ((list = [...list].sort((a, b) => (Number(a[c]) - Number(b[c])) * (o?.ascending === false ? -1 : 1))), q),
      limit: (n: number) => ((list = list.slice(0, n)), q),
      range: (lo: number, hi: number) => ((list = list.slice(lo, hi + 1)), q),
      single: () => ((single = true), q),
      maybeSingle: () => ((single = true), q),
      then: (resolve: (v: unknown) => void) => resolve(result(single ? (list[0] ?? null) : list)),
    };
    return q;
  };
  const rpc = (name: string, args: Row) => {
    if (name === "grant_assessment_save") saved.push({ p: args.p as Row });
    const data = name === "grant_assessment_save" ? null : rpcs[name];
    if (data === undefined) throw new Error(`no rpc ${name} in the fake`);
    const q = { range: () => q, then: (resolve: (v: unknown) => void) => resolve(result(data)) };
    return q;
  };
  return { admin: { from, rpc } as never, saved };
}

const T0 = "2026-11-01T10:00:00+00:00"; // v1 built
const T1 = "2026-11-10T10:00:00+00:00"; // v2 built
const fact = (id: number, key: string, value: unknown, o: Row = {}): Row => ({
  id, workspace_id: 2, field_key: key, value, state: "confirmed", created_at: "2026-10-01T00:00:00+00:00", valid_until: null, supersedes_id: null,
  document_id: null, quote: null, ...o,
});
const brief = (id: number, version: number, status: string, built: string, o: Row = {}): Row => ({
  id, application_id: 1, version, status, dropped: 0, section_notes: {}, built_at: built, ...o,
});
const claim = (id: number, briefId: number, text: string, o: Row = {}): Row => ({
  id, brief_id: briefId, claim_type: "missing_evidence", origin: "code", text, needs: "none", needed_fact_key: null, needed_doc_kind: null, removed_at: null, ...o,
});
const CRITERION = "Applications are scored on the project narrative.";

const CRITERION_ITEM: Row = { id: 301, part: "criterion", claim_type: "official_requirement", origin: "extract", text: CRITERION, value: { points: null }, quote: CRITERION };
/** One application with approved research holding one criterion (and `items`); `over` replaces or adds tables. */
function world(over: Record<string, Row[]> = {}, items: Row[] = []) {
  const tables: Record<string, Row[]> = {
    grant_applications: [{ id: 1, client_id: 7, workspace_id: 2, opportunity_id: 3, latest_check_id: 4 }],
    clients: [{ id: 7, agency_id: 10, timezone: "America/Chicago" }],
    grant_opportunities: [{ id: 3, data_origin: "live", content_hash: "h", award_floor_cents: null, award_ceiling_cents: null, locations: [], cost_sharing: false }],
    grant_eligibility_checks: [{ id: 4, decision: "needs_verification", opportunity_status: "posted" }],
    grant_eligibility_findings: [],
    grant_facts: [fact(901, "entity_type", "llc")],
    grant_requirements: [],
    grant_requirement_reviews: [{ id: 1, opportunity_id: 3, owner_agency_id: 10, content_hash: "h", outcome: "complete", approved_at: T0 }],
    grant_strategy_briefs: [],
    grant_award_links: [],
    grant_documents: [],
    grant_funder_profiles: [{ id: 5, data_origin: "live", source_version_ids: [], sections_read: 1, sections_total: 1 }],
    grant_knowledge_versions: [],
    grant_brief_claims: [],
    grant_brief_claim_refs: [],
    grant_step_signoffs: [],
    ...over,
  };
  const rpcs = {
    grant_profile_current: 5,
    grant_profile_approved_for: true,
    grant_profile_visible_items: [CRITERION_ITEM, ...items],
    grant_award_pattern_numbers: {
      award_ids: [], m: 0, capped: false, listings: [], fiscal_years: [],
      kinds: { recipient_class_share: EMPTY_KIND, amount_range: EMPTY_KIND, state_share: EMPTY_KIND, awards_per_fiscal_year: EMPTY_KIND, repeat_recipients: EMPTY_KIND },
    },
  };
  return fakeAdmin(tables, rpcs);
}
async function missing(over: Record<string, Row[]>, items: Row[] = []) {
  const { admin, saved } = world(over, items);
  await runAssessment(admin, 1);
  return ((saved[0]!.p.components as { package_missing: { label: string }[] }).package_missing).map((m) => m.label);
}

describe("runAssessment: Readiness reads the guide's brief and open-item rule (Gate 3C I-2)", () => {
  it("after Build the brief again (T37-c), counts the new brief's gaps and section notes before it is approved; support stays on the approved one", async () => {
    const labels = await missing({
      grant_strategy_briefs: [
        brief(101, 1, "approved", T0),
        brief(102, 2, "ready", T1, { section_notes: { positioning: "no_supported_claims" } }),
      ],
      grant_brief_claims: [
        claim(201, 101, "Ask for the letter of support.", { needed_doc_kind: "support_letter" }), // v1's gap: no longer the brief
        claim(211, 101, "The narrative rests on the customer's confirmed type.", { claim_type: "verified_fact" }),
        claim(202, 102, "Confirm the payroll count.", { needed_fact_key: "employees" }),
      ],
      grant_brief_claim_refs: [
        { brief_id: 101, claim_id: 211, kind: "profile_item", fact_id: null, profile_item_id: 301 },
        { brief_id: 101, claim_id: 211, kind: "fact", fact_id: 901, profile_item_id: null },
      ],
    });
    expect(labels).toContain("Confirm the payroll count.");
    expect(labels).toContain("The brief's positioning section has no supported content");
    expect(labels).not.toContain("Ask for the letter of support.");
    expect(labels).not.toContain(CRITERION); // supported in the approved brief (spec §11.1)
  });

  it("counts a reviewer comments gap fixed by a stored reviewer comments document, as the Strategy page does (T39-i)", async () => {
    const labels = await missing({
      grant_strategy_briefs: [brief(102, 1, "ready", T1)],
      grant_brief_claims: [claim(202, 102, "Ask for the reviewer comments on the last application.", { needed_doc_kind: "reviewer_feedback" })],
      grant_documents: [{ workspace_id: 2, kind: "reviewer_feedback", text_status: "pending", valid_until: null, vault_documents: { status: "stored" } }],
    });
    expect(labels).not.toContain("Ask for the reviewer comments on the last application.");
  });

  // fix round 1 (ruling T42b-b, over T42b-a (4)): one fact rule on every reader. A key whose newest fact lost its document is not known (T31-a):
  // the older value it displaced never comes back, so the gap stays open, as the facts row and the match read the key
  it("leaves a fact gap open while the key's newest fact lost its document, as the facts row and the match read it (T31-a)", async () => {
    const facts = [
      fact(901, "entity_type", "llc"),
      fact(902, "employees", { count: 12, basis: "total" }),
      fact(903, "employees", { count: 14, basis: "total" }, { created_at: "2026-11-05T00:00:00+00:00", document_id: 70, quote: DISPOSED_QUOTE }),
    ];
    const gap = { grant_strategy_briefs: [brief(102, 1, "ready", T1)], grant_brief_claims: [claim(202, 102, "Confirm the payroll count.", { needed_fact_key: "employees" })] };
    expect(await missing({ ...gap, grant_facts: facts })).toContain("Confirm the payroll count.");
    // the older fact alone, the key's newest, closes it
    expect(await missing({ ...gap, grant_facts: facts.slice(0, 2) })).not.toContain("Confirm the payroll count.");
  });

  // fix round 1 (M-1): the attachments row reads a document as openGapIds does: stored, and read (reviewer comments, never read, once stored)
  it("counts an attachment in hand by the same document rule as the gaps: stored reviewer comments yes, a disposed document no", async () => {
    const asked = (name: string, docKind: string): Row => ({
      id: 310 + name.length, part: "submission_rule", claim_type: "official_requirement", origin: "extract", text: `Attach ${name}.`, quote: `Attach ${name}.`,
      value: { kind: "attachment", name, doc_kind: docKind },
    });
    const labels = await missing({
      grant_documents: [
        { workspace_id: 2, kind: "reviewer_feedback", text_status: "pending", valid_until: null, vault_documents: { status: "stored" } },
        { workspace_id: 2, kind: "support_letter", text_status: "read", valid_until: null, vault_documents: { status: "disposed" } },
      ],
    }, [asked("the reviewer comments", "reviewer_feedback"), asked("a letter of support", "support_letter")]);
    expect(labels).not.toContain("the reviewer comments");
    expect(labels).toContain("a letter of support");
  });

  it("never counts the agency's own work, and never takes a disposed document as in hand (Gate 3C I-1; spec §18.3)", async () => {
    const labels = await missing({
      grant_strategy_briefs: [brief(102, 1, "ready", T1)],
      grant_brief_claims: [
        claim(202, 102, "A source document is past its check date; see the document cited.", { needs: "agency", needed_fact_key: null }),
        claim(203, 102, "Ask for the letter of support.", { needed_doc_kind: "support_letter" }),
      ],
      grant_documents: [{ workspace_id: 2, kind: "support_letter", text_status: "read", valid_until: null, vault_documents: { status: "disposed" } }],
    });
    expect(labels).not.toContain("A source document is past its check date; see the document cited.");
    expect(labels).toContain("Ask for the letter of support.");
  });
});
