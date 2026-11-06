import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { AuditReport } from "@/components/business-audit/audit-report";
import { auditForProposal } from "@/lib/business-audit/for-proposal";
import type { SavedInterview } from "@/lib/business-audit/interview";
import type { AuditDetail, AuditFinding } from "@/lib/business-audit/load";
import { type ReadinessPart, READINESS_WORDS } from "@/lib/business-audit/readiness";
import { BUSINESS_TYPES, type InterviewAnswers, TASKS, type TaskKey } from "@/lib/business-audit/readiness-registry";
import { auditFactsCheck, type AuditReport as Report, buildAuditReport, type ReportInput } from "@/lib/business-audit/report";
import { CATALOG } from "@/lib/proposals/catalog";
import type { Labelled } from "@/lib/proposals/figures";
import { live } from "../../fixtures/proposal";
import { textOf } from "../actions/fake-supabase";

// Task AR-4a (ai-readiness-spec.md revision 2.1, §5 item 3, §8.4, §10.1, §19 "Unit (AR-4a)"; carry C364): page 2's readiness part in the
// frozen report, built from a finished owner interview only, with the hours and money only when the reviewer switched them on (PG5b), and
// auditFactsCheck's walk of it.

const DRAFT = "The owner interview is not finished, so the report goes without its second page.";
const ev = { id: 1, kind: "pages_read", url: "https://cool.example/", pages: [], capturedAt: "2026-11-02T15:00:00Z", quote: null, note: null, file: false };
const lack = (key: string, check: AuditFinding["check"], id = 2): AuditFinding => ({
  id, check, key, kind: "lack", severity: 2, sentence: `Sentence for ${key}.`, measuredAt: "2026-11-02T15:00:00Z", reason: null, evidence: [ev], tool: null,
  origin: "automatic", metBy: null,
});
function audit(over: Partial<AuditDetail> = {}): AuditDetail {
  return {
    id: 9, url: "https://cool.example/", status: "review", packKey: null, placeId: null, city: "Tampa, FL", startedAt: "2026-11-02T15:00:00Z", reviewedAt: null,
    requestedBy: null, company: "Cool Air", domain: "cool.example", deal: null, checks: [], automated: { done: 9, total: 9 },
    parts: [{ key: "search", label: "search", findings: [lack("no_title", "search")] }], dismissed: [],
    people: { tests: [], observations: {}, phones: [], texting: false, profiles: [], pagesRead: 3 }, report: null,
    found: [], unsure: [], picture: null, walkReady: false, builder: null, requestPages: [], items: { packKey: null, place: null, texting: false, profiles: 0, checks: [], findings: [], tests: [] }, ...over,
  };
}
// §8.2's fictional shop: 23 hours a week on five tasks dated inside 90 days, 30 in total, and bookkeeping behind K3 (no accounting software)
const SHOP: InterviewAnswers = {
  office_hours_week: 30, wage: 22,
  tasks: ["answering", "scheduling", "quotes", "billing", "reviews", "bookkeeping"],
  hours_answering: 10, hours_scheduling: 5, hours_quotes: 3, hours_billing: 4, hours_reviews: 1, hours_bookkeeping: 2,
  business_line: "business_number", customer_records: "software", card_payments: "stripe", accounting: "nowhere_yet", list_export: "yes",
  price_list: "yes", review_link: "yes", handover_person: "yes", approver: "owner", accountant: "yes", kickoff: "yes", goal: "money",
};
const interview = (over: Partial<SavedInterview> = {}): SavedInterview => ({
  status: "done", businessType: "job_estimate", how: "phone", ownerAgreed: true, notHealth: true, answers: SHOP,
  savedAt: "2026-11-05T15:30:00.123456+00:00", finishedAt: "2026-11-05T15:30:00.123456+00:00", ...over,
});
const input = (over: Partial<ReportInput> = {}): ReportInput => ({
  audit: audit(), pack: null, audit_block: null, catalog: CATALOG, modules: live("crm"), prepared_by: "Trifecta", show_estimates: {}, today: "2026-11-05",
  zone: "America/Chicago", interview: interview(), ...over,
});
function frozen(over: Partial<ReportInput> = {}): Report {
  const built = buildAuditReport(input(over));
  if (!built.report) throw new Error(`no report: ${built.blockers.join("; ")}`);
  return built.report;
}
const pageTwo = (over: Partial<ReportInput> = {}): ReadinessPart => frozen(over).readiness!;
const lines = (p: ReadinessPart) => [...p.windows.flatMap((w) => w.lines), ...p.groundwork.lines];
const withPart = (r: Report, change: Partial<ReadinessPart>): Report => ({ ...r, readiness: { ...r.readiness!, ...change } });
const ON = { show_readiness_figures: true };
const NO_WAGE = { show_readiness_figures: true, interview: interview({ answers: { ...SHOP, wage: undefined } }) };

describe("the readiness part in the report (§10.1)", () => {
  test("a finished interview places page 2, with the hours and money off by default (PG5b); the owner's own figures stay (C364)", () => {
    const built = buildAuditReport(input());
    const p = built.report!.readiness!;
    expect([p.shown, p.hours, p.money, p.formula]).toEqual([false, null, null, null]);
    expect(lines(p).every((l) => l.hours === null)).toBe(true);
    expect([p.staff_hours_month, p.wage_cents]).toEqual([{ value: 130, unit: "hours", kind: "business" }, { value: 2200, unit: "money", kind: "business" }]);
    expect(p.tile.text).toBe("4 ready · 0 after setup · 1 groundwork first"); // K3 (no accounting software) puts Your tools at groundwork
    expect(built.warnings).not.toContain(DRAFT);
    expect(auditFactsCheck(built.report!)).toEqual([]);
  });

  test("switched on, the hours and money show, each an assumption with its formula, and the report freezes", () => {
    const r = frozen(ON);
    const p = r.readiness!;
    expect(p.shown).toBe(true);
    expect(p.hours).toMatchObject({ low: { value: 4.98, kind: "assumption" }, high: { value: 12.96, kind: "assumption" }, whole: [5, 13] });
    expect(p.money).toMatchObject({ low: { value: 10963, kind: "assumption" }, high: { value: 28505, kind: "assumption" } });
    expect(p.formula).toBe(READINESS_WORDS.formula);
    expect(auditFactsCheck(r)).toEqual([]);
  });

  test("with no wage, one BLS entry is cited and Billing Clerk's computed rate passes (C364)", () => {
    const r = frozen(NO_WAGE);
    const p = r.readiness!;
    expect(p.money!.rates.find((x) => x.job === "Billing and posting clerks")!.rate).toMatchObject({ kind: "computed", formula: "$48,500 a year ÷ 2,080 hours" });
    expect(p.sources.map((n) => r.sources[n - 1]!.kind)).toEqual(["what you told us", "sourced"]);
    expect(auditFactsCheck(r)).toEqual([]);
  });

  test("a draft interview gives no page 2 and the review warning, never a blocker (§5 item 3)", () => {
    const built = buildAuditReport(input({ interview: interview({ status: "draft", finishedAt: null }) }));
    expect(built.blockers).toEqual([]);
    expect(built.report!.readiness).toBeNull();
    expect(built.warnings).toContain(DRAFT);
    expect(built.report!.sources.map((s) => s.kind)).toEqual(["what we observed"]);
  });

  test("no interview: no page 2 and no interview warning", () => {
    const built = buildAuditReport(input({ interview: null }));
    expect(built.report!.readiness).toBeNull();
    expect(built.warnings).not.toContain(DRAFT);
  });

  test("the day it was finished, in the account's zone and in words, is the source's date, and the source line prints like the others (C364)", () => {
    const r = frozen({ interview: interview({ finishedAt: "2026-11-06T03:30:00Z" }) }); // Nov 5 in Chicago, Nov 6 in UTC
    expect(r.readiness!.told_on).toBe("Nov 5, 2026");
    expect(r.sources[r.readiness!.sources[0]! - 1]).toEqual({ name: "What you told us on our call", url: null, date: "Nov 5, 2026", kind: "what you told us" });
    const page = textOf(renderToStaticMarkup(createElement(AuditReport, { report: r })));
    expect(page).toContain("What you told us on our call, Nov 5, 2026 (what you told us)");
    expect(page).not.toContain("Nov 5, 2026, Nov 5, 2026");
  });

  test("the audit's industry sets the business type; with none, the interview's", () => {
    expect(pageTwo({ audit: audit({ packKey: "hvac" }), interview: interview({ businessType: null }) }).business_type).toBe("job_estimate");
    expect(pageTwo({ interview: interview({ businessType: "appointment" }) }).business_type).toBe("appointment");
  });

  test("the audit's open gaps reach the rules: an open no_privacy_policy gap fails C3", () => {
    const c3 = (p: ReadinessPart) => p.areas.flatMap((a) => a.rules).find((x) => x.rule === "C3")!.outcome;
    expect(c3(pageTwo())).toBe("pass");
    const gaps = [{ key: "basics" as const, label: "basics", findings: [lack("no_privacy_policy", "basics", 3)] }];
    expect(c3(pageTwo({ audit: audit({ parts: gaps }) }))).toBe("fail");
  });

  test("R1-N1: with the hours shown and the money too small to show, the formula line names no wage", () => {
    const p = pageTwo({ ...ON, interview: interview({ answers: { ...SHOP, wage: 1 } }) });
    expect([p.hours === null, p.money]).toEqual([false, null]);
    expect(p.formula).toBe(READINESS_WORDS.formula_hours);
    expect(p.formula).not.toMatch(/wage/);
  });

  // the walk must never block a real freeze: every task ticked, every rule failing or passing, each business type, wage or none, switch on or off
  test("every interview shape freezes: full caps and all passing, each business type, with and without a wage, the switch on and off", () => {
    const all = Object.keys(TASKS) as TaskKey[];
    const FAILING: InterviewAnswers = {
      office_hours_week: 10, message_channels: ["email", "web_chat", "social"],
      business_line: "personal_cell", customer_records: "paper", card_payments: "square", accounting: "nowhere_yet", list_export: "no", marketing_consent: "no",
      price_list: "no", review_link: "no", handover_person: "no", approver: "nobody_yet", accountant: "no", kickoff: "no", goal: "time",
    };
    const PASSING: InterviewAnswers = { ...SHOP, office_hours_week: 400, accounting: "quickbooks_online", marketing_consent: "yes", message_channels: ["email"] };
    for (const type of BUSINESS_TYPES) {
      const tasks = all.filter((t) => t !== "residents" || type === "property");
      const hours = Object.fromEntries(tasks.map((t) => [`hours_${t}`, 2]));
      for (const base of [FAILING, PASSING]) {
        for (const wage of [undefined, 22]) {
          for (const shown of [false, true]) {
            const answers = { ...base, ...hours, tasks, wage };
            const built = buildAuditReport(input({ show_readiness_figures: shown, interview: interview({ businessType: type, answers }) }));
            expect(built.blockers, `${type} ${base === FAILING ? "failing" : "passing"} wage ${wage} shown ${shown}`).toEqual([]);
          }
        }
      }
    }
  });

  test("an old frozen report without readiness passes the check, feeds the proposal and renders as before; frozenSchema drops the new part", () => {
    const { readiness, ...old } = frozen({ interview: null });
    expect(readiness).toBeNull();
    expect(auditFactsCheck(old as Report)).toEqual([]);
    const feed = auditForProposal(9, "2026-11-05T16:00:00Z", old, [], CATALOG);
    expect(feed!.findings.map((f) => f.sentence)).toEqual(["Sentence for no_title."]);
    expect(auditForProposal(9, "2026-11-05T16:00:00Z", frozen(ON), [], CATALOG)!.findings).toEqual(feed!.findings);
    const page = textOf(renderToStaticMarkup(createElement(AuditReport, { report: old as Report })));
    expect(page).toContain("Sentence for no_title.");
  });
});

describe("auditFactsCheck walks page 2 (§10.1, §19 'Unit (AR-4a)')", () => {
  const on = frozen(ON);
  const p = on.readiness!;
  const off = frozen();

  test("an unlabelled number is refused: a figure with no label, a bare number where a figure goes, a plain number of a new kind", () => {
    expect(auditFactsCheck(withPart(on, { hours: { ...p.hours!, low: { value: 4.98, unit: "hours" } as Labelled } }))).toContain("A page 2 figure has no label.");
    expect(auditFactsCheck(withPart(on, { money: { ...p.money!, low: 10963 as unknown as Labelled } }))).toContain("A number on page 2 has no label (money.low).");
    expect(auditFactsCheck(withPart(on, { tile: { ...p.tile, total: 5 } as ReadinessPart["tile"] }))).toContain("A number on page 2 has no label (tile.total).");
  });

  test("the printed whole hours, the counts and the build weeks are plain numbers beside their labelled values (R1-N6)", () => {
    expect(p.hours!.whole).toEqual([5, 13]);
    expect(lines(p).some((l) => l.hours?.whole !== undefined && l.weeks.length === 2)).toBe(true);
    expect(auditFactsCheck(on)).toEqual([]);
  });

  test("an assumption without its formula, or citing a source, is refused (PG5)", () => {
    expect(auditFactsCheck(withPart(on, { hours: { ...p.hours!, high: { ...p.hours!.high, formula: undefined } } }))).toContain("An assumption on page 2 has no formula.");
    expect(auditFactsCheck(withPart(on, { money: { ...p.money!, low: { ...p.money!.low, source: 1 } } }))).toContain("An assumption on page 2 cites a source.");
  });

  test("hours or money with the switch off are refused: the total, the money, a plan line's hours, the formula line", () => {
    const OFF = "Page 2 shows hours or money, but the switch to show them is off.";
    expect(auditFactsCheck(withPart(on, { shown: false }))).toContain(OFF);
    expect(auditFactsCheck(withPart(on, { shown: false, hours: null, formula: null, windows: off.readiness!.windows }))).toContain(OFF);
    expect(auditFactsCheck(withPart(off, { windows: p.windows }))).toContain(OFF);
    expect(auditFactsCheck(withPart(off, { formula: READINESS_WORDS.formula }))).toContain(OFF);
  });

  test("C364: the owner's own figures stay with the switch off, but only as their own (kind business)", () => {
    expect(off.readiness!.staff_hours_month).not.toBeNull();
    expect(auditFactsCheck(off)).toEqual([]);
    const assumed: Labelled = { value: 130, unit: "hours", kind: "assumption", formula: "30 h a week × 52 ÷ 12" };
    expect(auditFactsCheck(withPart(off, { staff_hours_month: assumed }))).toContain("The owner's own figures on page 2 must be labelled as theirs.");
  });

  test("an AI word, a vendor name or a product the owner chose, in any sentence, is refused", () => {
    const line = lines(p)[0]!;
    const plan = (change: Partial<typeof line>) => withPart(on, { windows: p.windows.map((w) => ({ ...w, lines: w.lines.map((l) => (l === line ? { ...l, ...change } : l)) })) });
    expect(auditFactsCheck(plan({ label: "Your AI front desk" })).join(" ")).toMatch(/"AI"/);
    expect(auditFactsCheck(plan({ refs: [{ name: "Reviews", line: "Review requests the way Podium sends them." }] })).join(" ")).toMatch(/vendor/);
    expect(auditFactsCheck(withPart(on, { before_we_start: { fixes: ["We connect QuickBooks Online first."], more: null } })).join(" ")).toMatch(/names a product/);
    expect(auditFactsCheck(withPart(on, { hours: { ...p.hours!, high: { ...p.hours!.high, formula: "23 h a week × 13% (ChatGPT)" } } })).join(" ")).toMatch(/ChatGPT/);
  });

  test("a wrong tile count is refused", () => {
    const TILE = "Page 2's tile does not count the areas' levels.";
    expect(auditFactsCheck(withPart(on, { tile: { ...p.tile, ready: p.tile.ready + 1 } }))).toContain(TILE);
    expect(auditFactsCheck(withPart(on, { tile: { ...p.tile, text: "5 ready · 0 after setup · 0 groundwork first" } }))).toContain(TILE);
    // the counts and their words wrong together: the words agree with the counts, the counts not with the areas
    expect(auditFactsCheck(withPart(on, { tile: { ready: 5, after_setup: 0, groundwork: 0, text: "5 ready · 0 after setup · 0 groundwork first" } }))).toContain(TILE);
  });

  // I1: both studies behind the share name "AI", so the report's outside-source check refuses a part citing either
  test.each([
    ["the St. Louis Fed page", { name: "St. Louis Fed, Generative AI, Productivity and the Future of Work", url: "https://www.stlouisfed.org/open-vault/2025/oct/generative-ai-productivity-future-work" }],
    ["the QJE paper", { name: "Brynjolfsson, Li and Raymond, Generative AI at Work, QJE 140(2)", url: "https://econpapers.repec.org/RePEc:oup:qjecon:v:140:y:2025:i:2:p:889-942" }],
  ])("a part citing %s is refused", (_, study) => {
    const cited = withPart({ ...on, sources: [...on.sources, { ...study, date: "2025-10-08", kind: "sourced" }] }, { sources: [...p.sources, on.sources.length + 1] });
    expect(auditFactsCheck(cited)).toContain(`A source names a tool or a vendor: ${study.name} ${study.url}`);
  });

  test("a source page 2 does not list, or of another kind, is refused; so is a figure citing a source page 2 does not list", () => {
    expect(auditFactsCheck(withPart(on, { sources: [...p.sources, 99] }))).toContain("Page 2 cites a source that is not listed.");
    const catalog = { ...on, sources: [...on.sources, { name: "A list price", url: null, date: null, kind: "catalog price" }] };
    expect(auditFactsCheck(withPart(catalog, { sources: [...p.sources, on.sources.length + 1] }))).toContain("Page 2 cites a source that is neither what you told us nor a published source.");
    const bls = frozen(NO_WAGE);
    const q = bls.readiness!;
    const money = { ...q.money!, rates: q.money!.rates.map((x) => ({ ...x, rate: { ...x.rate, source: 1 } })) }; // 1: page 1's own source
    expect(auditFactsCheck(withPart(bls, { money }))).toContain("A page 2 figure cites a source page 2 does not list.");
  });
});

// Fix round 1 (Ruling EN590, review M1): the walk judges a figure by where it sits, not by how it is shaped. The reviewer's probe parts
// (probe.ts) first, then the rest of M1 (a)-(d). None of these can come from today's buildReadiness; the check guards a later builder edit.
describe("fix round 1, M1: page 2's figures are judged by where they sit", () => {
  const on = frozen(ON);
  const p = on.readiness!;
  const off = frozen();
  const q = off.readiness!;
  const OFF = "Page 2 shows hours or money, but the switch to show them is off.";
  const ASSUMED = "Page 2's hours and money read as an assumption only.";
  // the QJE paper under a name with no "AI" in it, as the reviewer's probe cites it
  const QJE = { name: "Brynjolfsson, Li and Raymond, Quarterly Journal of Economics 140(2)", url: "https://econpapers.repec.org/RePEc:oup:qjecon:v:140:y:2025:i:2:p:889-942", date: "2025", kind: "sourced" };
  const withQje = { ...on, sources: [...on.sources, QJE] };
  const n = on.sources.length + 1;
  const eachLine = (r: ReadinessPart, hours: unknown) => r.windows.map((w) => ({ ...w, lines: w.lines.map((l) => ({ ...l, hours })) })) as ReadinessPart["windows"];

  test("probe 1: switch off, each plan line carries whole hours and their words with no labelled figure", () => {
    expect(auditFactsCheck(withPart(off, { windows: eachLine(q, { whole: [2, 6], text: "about 2-6 hours a month (Assumption)" }) }))).toContain(OFF);
  });

  test("probe 2: switch off, the 90-day hours carry only their whole numbers and words", () => {
    const hours = { whole: [5, 13], tile: "By day 90: about 5-13 hours a month back (Assumption)", text: "x" } as unknown as ReadinessPart["hours"];
    expect(auditFactsCheck(withPart(off, { hours }))).toContain(OFF);
  });

  test("probe 3: a published source page 2 lists but none of its figures cites (a study under a neutral name) is refused", () => {
    expect(auditFactsCheck(withPart(withQje, { sources: [...p.sources, n] }))).toContain("Page 2 lists a published source none of its figures cites.");
  });

  test("probe 4: the hours labelled sourced, citing that study as a published fact, are refused", () => {
    const hours = { ...p.hours!, low: { value: 4.98, unit: "hours" as const, kind: "sourced" as const, source: n }, high: { value: 12.96, unit: "hours" as const, kind: "sourced" as const, source: n } };
    expect(auditFactsCheck(withPart(withQje, { sources: [...p.sources, n], hours }))).toContain(ASSUMED);
  });

  test("probe 5: the hours labelled the owner's own figure, with no formula, are refused", () => {
    expect(auditFactsCheck(withPart(on, { hours: { ...p.hours!, low: { value: 4.98, unit: "hours", kind: "business" } } }))).toContain(ASSUMED);
  });

  test("(b) the money and a plan line's hours too: every hours and money end reads as an assumption", () => {
    expect(auditFactsCheck(withPart(on, { money: { ...p.money!, high: { value: 28505, unit: "money", kind: "computed", formula: "a" } } }))).toContain(ASSUMED);
    const line = lines(p).find((l) => l.hours)!;
    const windows = p.windows.map((w) => ({ ...w, lines: w.lines.map((l) => (l === line ? { ...l, hours: { ...l.hours!, low: { value: 1, unit: "hours" as const, kind: "business" as const } } } : l)) }));
    expect(auditFactsCheck(withPart(on, { windows }))).toContain(ASSUMED);
  });

  test("(b) shown hours or money must carry both labelled ends", () => {
    const both = "Page 2 prints hours or money without both labelled ends.";
    expect(auditFactsCheck(withPart(on, { windows: eachLine(p, { whole: [2, 6], text: "about 2-6 hours a month (Assumption)" }) }))).toContain(both);
    expect(auditFactsCheck(withPart(on, { money: { ...p.money!, low: undefined } as unknown as ReadinessPart["money"] }))).toContain(both);
  });

  test("(c) a rate is the owner's wage or a published median, and a computed rate's source must be on page 2's list", () => {
    const bls = frozen(NO_WAGE);
    const b = bls.readiness!;
    const rate = (change: Partial<Labelled>) => ({ ...b.money!, rates: b.money!.rates.map((x) => (x.job === "Billing and posting clerks" ? { ...x, rate: { ...x.rate, ...change } } : x)) });
    expect(auditFactsCheck(withPart(bls, { money: rate({ source: 1 }) }))).toContain("A page 2 figure cites a source page 2 does not list."); // the computed one
    expect(auditFactsCheck(withPart(bls, { money: rate({ kind: "assumption", source: undefined }) }))).toContain("A page 2 rate is neither the owner's wage nor a published median.");
  });

  test("(c) a sourced or computed figure anywhere but a rate is refused", () => {
    const stray = { ...p.tile, fee: { value: 100, unit: "money", kind: "sourced", source: p.sources[0] } } as unknown as ReadinessPart["tile"];
    expect(auditFactsCheck(withPart(on, { tile: stray }))).toContain("A page 2 figure is where no figure goes (tile.fee).");
  });

  test("(d) the owner's own figures are exempt at the top level only, never by their key name elsewhere", () => {
    const own: Labelled = { value: 130, unit: "hours", kind: "business" };
    const windows = q.windows.map((w, i) => (i === 0 ? { ...w, lines: w.lines.map((l) => ({ ...l, staff_hours_month: own })) } : w)) as ReadinessPart["windows"];
    expect(auditFactsCheck(withPart(off, { windows })).join(" ")).toMatch(/A page 2 figure is where no figure goes \(windows\.0\.lines\.0\.staff_hours_month\)/);
  });

  test("plain numbers by place too: a count anywhere but the tile and the dated tasks is refused", () => {
    expect(auditFactsCheck(withPart(on, { groundwork: { ...p.groundwork, count: 3 } as ReadinessPart["groundwork"] }))).toContain("A number on page 2 has no label (groundwork.count).");
  });
});

// Task AR-4b, carry C376 (EN592; the AR-4a re-check's Nits 1 to 3): a figure of the owner's own cites no source; page 2's one published
// source is the BLS entry, whatever another source is named; no hours on a line not dated inside 90 days, even switched on (§8.2).
describe("C376: the facts check's follow-up", () => {
  const OWN = "The owner's own figures on page 2 cite no source.";
  const BLS_ONLY = "Page 2's published source is the BLS entry only.";
  const NOT_DATED = "Page 2 prints hours on a line not dated in the first 90 days.";

  test("a business figure cites no source: the owner's office hours, and the owner's wage as the rate", () => {
    const off = frozen();
    const q = off.readiness!;
    expect(auditFactsCheck(withPart(off, { staff_hours_month: { ...q.staff_hours_month!, source: q.sources[0] } }))).toContain(OWN);
    const on = frozen(ON);
    const p = on.readiness!;
    const money = { ...p.money!, rates: p.money!.rates.map((x) => ({ ...x, rate: { ...x.rate, source: p.sources[0] } })) };
    expect(p.money!.rates.map((x) => x.rate.kind)).toEqual(["business"]);
    expect(auditFactsCheck(withPart(on, { money }))).toContain(OWN);
    expect(auditFactsCheck(on)).toEqual([]);
  });

  test("page 2's published source is pinned to the BLS entry: a study under a neutral name in its place is refused", () => {
    const bls = frozen(NO_WAGE);
    const n = bls.readiness!.sources[1]!;
    expect(bls.sources[n - 1]!.url).toBe("https://www.bls.gov/ooh/");
    const study = { name: "Brynjolfsson, Li and Raymond, Quarterly Journal of Economics 140(2)", url: "https://econpapers.repec.org/RePEc:oup:qjecon:v:140:y:2025:i:2:p:889-942", date: "2025", kind: "sourced" };
    expect(auditFactsCheck({ ...bls, sources: bls.sources.map((s, i) => (i === n - 1 ? study : s)) })).toContain(BLS_ONLY);
    expect(auditFactsCheck(bls)).toEqual([]);
  });

  test("no hours on a groundwork line or an After 90 days line, even with the switch on", () => {
    const on = frozen(ON);
    const p = on.readiness!;
    const dated = lines(p).find((l) => l.hours !== null)!;
    expect(auditFactsCheck(withPart(on, { groundwork: { ...p.groundwork, lines: [...p.groundwork.lines, dated] } }))).toContain(NOT_DATED);
    expect(auditFactsCheck(withPart(on, { windows: p.windows.map((w) => (w.key === "after_90" ? { ...w, lines: [dated] } : w)) }))).toContain(NOT_DATED);
    const blocked = p.groundwork.lines[0]!; // bookkeeping, behind K3: listed with no hours
    expect(blocked.hours).toBeNull();
    expect(auditFactsCheck(on)).toEqual([]);
  });
});
