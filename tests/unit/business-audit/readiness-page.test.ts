import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { AUDIT_PRINT_CSS, AuditReport } from "@/components/business-audit/audit-report";
import type { SavedInterview } from "@/lib/business-audit/interview";
import type { AuditDetail, AuditEvidence, AuditFinding } from "@/lib/business-audit/load";
import { READINESS_WORDS } from "@/lib/business-audit/readiness";
import { type InterviewAnswers, readinessWordProblems, TASKS, type TaskKey } from "@/lib/business-audit/readiness-registry";
import { type AuditReport as Report, buildAuditReport, type ReportInput } from "@/lib/business-audit/report";
import { CATALOG } from "@/lib/proposals/catalog";
import { MODULE_KEYS } from "@/lib/proposals/modules";
import { live } from "../../fixtures/proposal";
import { textOf } from "../actions/fake-supabase";

// Task AR-4b (ai-readiness-spec.md revision 2.1, §10.1, §11, §16; carries C365, C373): page 2, "Your time-back plan", on screen and in print,
// as the audit page's preview, its frozen report and the printed page render it (one component, AuditReport).

const ev = (id: number, kind: AuditEvidence["kind"] = "pages_read", at = "2026-11-02T15:00:00Z"): AuditEvidence =>
  ({ id, kind, url: kind === "pages_read" ? "https://sunrise.example/" : null, pages: [], capturedAt: at, quote: null, note: null, file: false });
const lack = (key: string, check: AuditFinding["check"], id: number, evidence = ev(id)): AuditFinding => ({
  id, check, key, kind: "lack", severity: 3, sentence: `Sentence for ${key}.`, measuredAt: "2026-11-02T15:00:00Z", reason: null, evidence: [evidence], tool: null,
  origin: "automatic", metBy: null,
});
const GAPS = [lack("no_privacy_policy", "basics", 1), lack("profile_not_found", "profile", 2)];
function audit(findings: AuditFinding[] = GAPS): AuditDetail {
  return {
    id: 9, url: "https://sunrise.example/", status: "review", packKey: null, placeId: null, city: "Tampa, FL", startedAt: "2026-11-02T15:00:00Z", reviewedAt: null,
    requestedBy: null, company: "Sunrise Coast Property Management and Maintenance Services (Demo)", domain: "sunrise.example", deal: null, checks: [],
    automated: { done: 9, total: 9 }, parts: [{ key: "basics", label: "basics", findings }], dismissed: [],
    people: { tests: [], observations: {}, phones: [], texting: false, profiles: [], pagesRead: 3 }, report: null,
    found: [], unsure: [], picture: null, walkReady: false, builder: null, requestPages: [], items: { packKey: null, place: null, texting: false, profiles: 0, checks: [], findings: [], tests: [] },
  };
}
// §10.1's full caps: every task ticked (property), every setup rule failing, all three blockers, no wage
const ALL = Object.keys(TASKS) as TaskKey[];
const FULL: InterviewAnswers = {
  office_hours_week: 10, tasks: ALL, ...Object.fromEntries(ALL.map((t) => [`hours_${t}`, 2])), message_channels: ["email", "web_chat", "social"],
  business_line: "personal_cell", customer_records: "paper", card_payments: "square", accounting: "nowhere_yet", list_export: "no", marketing_consent: "no",
  price_list: "no", review_link: "no", handover_person: "no", approver: "nobody_yet", accountant: "no", kickoff: "no", goal: "time",
};
// §8.2's shop, with the owner's wage of $22 and 30 office hours a week
const SHOP: InterviewAnswers = {
  office_hours_week: 30, wage: 22, tasks: ["answering", "scheduling", "quotes", "billing", "reviews"],
  hours_answering: 10, hours_scheduling: 5, hours_quotes: 3, hours_billing: 4, hours_reviews: 1,
  business_line: "business_number", customer_records: "software", card_payments: "stripe", list_export: "yes", price_list: "yes", review_link: "yes",
  handover_person: "yes", kickoff: "yes", goal: "money",
};
const interview = (answers: InterviewAnswers): SavedInterview => ({
  status: "done", businessType: "property", how: "phone", ownerAgreed: true, notHealth: true, answers,
  savedAt: "2026-11-05T15:30:00Z", finishedAt: "2026-11-05T15:30:00Z",
});
function frozen(answers: InterviewAnswers | null, over: Partial<ReportInput> = {}): Report {
  const built = buildAuditReport({
    audit: audit(), pack: null, audit_block: null, catalog: CATALOG, modules: live("crm"), prepared_by: "Trifecta (Demo)", show_estimates: {}, today: "2026-11-05",
    zone: "America/New_York", interview: answers ? interview(answers) : null, ...over,
  });
  if (!built.report) throw new Error(`no report: ${built.blockers.join("; ")}`);
  return built.report;
}
const render = (r: Report, headingLevel: 1 | 3 = 1) => renderToStaticMarkup(createElement(AuditReport, { report: r, headingLevel }));
const PAGE2 = /<section[^>]*data-readiness-page[^]*?(?=<section[^>]*data-evidence-page|<\/article>)/;
const page2 = (html: string) => textOf(PAGE2.exec(html)?.[0] ?? "");
const OFF = frozen(FULL);
const ON = frozen(FULL, { show_readiness_figures: true });

describe("page 2 prints only with a readiness part (§10.1)", () => {
  test("a report frozen before AR-4a (no readiness key), or with none, prints page 1 alone, as before", () => {
    const { readiness, ...old } = frozen(null);
    expect(readiness).toBeNull();
    for (const r of [old as Report, frozen(null)]) {
      const html = render(r);
      expect(html).not.toContain("data-readiness-page");
      expect(html).not.toContain(READINESS_WORDS.title);
    }
    expect(render(OFF).match(/data-readiness-page/g)).toHaveLength(1);
  });

  test("on paper page 2 starts a page of its own, after page 1's sources, and the evidence page follows it", () => {
    expect(AUDIT_PRINT_CSS).toMatch(/\[data-readiness-page\] \{ break-before: page;/);
    const seven = [...GAPS, ...[3, 4, 5, 6, 7].map((i) => lack(`no_title_${i}`, "basics", i))];
    const html = render(frozen(FULL, { audit: audit(seven), include_evidence_page: true }));
    const at = (s: string) => html.indexOf(s);
    expect(at("data-readiness-page")).toBeGreaterThan(at(">Sources<"));
    expect(at("data-evidence-page")).toBeGreaterThan(at("data-readiness-page"));
  });

  test("one h1 on the printed page: page 2's title sits one level under it, and one level under page 1's title in the preview", () => {
    const print = render(OFF);
    expect(print.match(/<h1[ >]/g)).toHaveLength(1);
    expect(print).toMatch(new RegExp(`<h2[^>]*>${READINESS_WORDS.title}: `));
    expect(render(OFF, 3)).toMatch(new RegExp(`<h4[^>]*>${READINESS_WORDS.title}: `));
  });
});

describe("page 2's layout and words (§10.1, §11)", () => {
  // fix round 1 (M1): §10.1's order puts the not-a-prediction label after How we worked it out, before Not a promise and the sources
  test.each([["off", OFF], ["on", ON]] as const)("§10.1's order, in READINESS_WORDS's words, switched %s", (_, r) => {
    const text = page2(render(r));
    const p = r.readiness!;
    const order = [
      `${READINESS_WORDS.title}: Sunrise Coast Property Management and Maintenance Services (Demo)`,
      READINESS_WORDS.from_call("Nov 5, 2026"), READINESS_WORDS.prepared_by("Trifecta (Demo)"), READINESS_WORDS.lead,
      p.tile.text, p.dated.text, "Your team's work Ready after setup", "Your tools Groundwork first",
      READINESS_WORDS.plan, READINESS_WORDS.build_label, READINESS_WORDS.we_build, READINESS_WORDS.method_heading, READINESS_WORDS.method,
      ...(p.formula ? [p.formula] : []), READINESS_WORDS.label("Nov 5, 2026"), p.hours ? READINESS_WORDS.closing : READINESS_WORDS.not_a_promise,
      `${READINESS_WORDS.sources} What you told us on our call`,
    ];
    const at = order.map((s) => text.indexOf(s));
    expect(at.every((n) => n >= 0), JSON.stringify(order.filter((_, i) => at[i]! < 0))).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(text.indexOf(READINESS_WORDS.lead)).toBeLessThan(text.indexOf(p.tile.text)); // the lead line before the tiles (N1)
  });

  test("the plan at full caps: Before we start and its overflow, the windows, the Start here marks, the groundwork fixes, the overflow, the notes", () => {
    const p = ON.readiness!;
    const text = page2(render(ON));
    for (const s of [
      READINESS_WORDS.before_we_start, ...p.before_we_start.fixes, p.before_we_start.more!, ...p.windows.filter((w) => w.lines.length > 0).map((w) => w.heading),
      p.groundwork.heading, ...p.groundwork.fixes, p.more_tasks!, p.texting_note!, READINESS_WORDS.sheets, READINESS_WORDS.we_build,
      READINESS_WORDS.method_heading, READINESS_WORDS.method, p.formula!, READINESS_WORDS.closing, READINESS_WORDS.sources,
    ]) expect(text, s).toContain(s);
    const starred = p.windows.flatMap((w) => w.lines).filter((l) => l.start_here);
    expect(starred.length).toBeGreaterThan(0);
    expect(text.split(READINESS_WORDS.start_here).length - 1).toBe(starred.length);
    // a window with no line prints no heading
    for (const w of p.windows.filter((x) => x.lines.length === 0 && x.key !== "first_30")) expect(text).not.toContain(w.heading);
  });

  test("C365: every printed plan line carries its workflows' names and approved lines whole, never cut", () => {
    const lines = [...ON.readiness!.windows.flatMap((w) => w.lines), ...ON.readiness!.groundwork.lines];
    expect(lines.length).toBe(6); // the plan's cap (§10.1's cut order, step 4: fix round 1, I1)
    const text = page2(render(ON));
    for (const l of lines) {
      expect(text).toContain(l.label);
      expect(text).toContain(`${l.role} · ${l.build}`);
      for (const r of l.refs) expect(text).toContain(`${r.name}: ${r.line}`);
    }
    expect(text).not.toContain("…");
  });

  test("a task that texts customers carries the mark the texting note explains", () => {
    const p = ON.readiness!;
    const text = page2(render(ON));
    const texting = p.windows.flatMap((w) => w.lines).find((l) => l.texts)!;
    const quiet = p.windows.flatMap((w) => w.lines).find((l) => !l.texts)!;
    expect(text).toContain(`${texting.label}*`);
    expect(text).not.toContain(`${quiet.label}*`);
    expect(p.texting_note!.startsWith("* ")).toBe(true);
  });

  test("every word page 2 prints passes the report's word check", () => {
    for (const r of [OFF, ON, frozen(SHOP, { show_readiness_figures: true })]) {
      const text = page2(render(r)).replace(r.business, "");
      expect(readinessWordProblems(text)).toEqual([]);
    }
  });
});

describe("hours and money only when switched on (PG5b, §8.4)", () => {
  test("off: no hours, no money, no formula and no Assumption anywhere on page 2; the owner's own figures never print", () => {
    for (const r of [OFF, frozen(SHOP)]) {
      const text = page2(render(r));
      expect(text).not.toMatch(/hours? a month|\$|Assumption|× 52/); // ("a text an hour later" is FD-5's approved line)
      expect(text).not.toContain(READINESS_WORDS.closing);
      expect(text).toContain(READINESS_WORDS.not_a_promise);
      expect(text).not.toMatch(/\b130\b|\b22\b/); // the office hours a month and the wage, kept for the proposal (C364)
    }
  });

  test("on: the 90-day tile with the money beneath, each dated line's hours, the formula, and the closing that names our assumed share", () => {
    const r = frozen(SHOP, { show_readiness_figures: true });
    const p = r.readiness!;
    const text = page2(render(r));
    expect(text).toContain(p.hours!.tile);
    expect(text).toContain(p.money!.text);
    expect(text.indexOf(p.money!.text)).toBeGreaterThan(text.indexOf(p.hours!.tile));
    for (const l of p.windows.flatMap((w) => w.lines)) if (l.hours?.text) expect(text).toContain(l.hours.text);
    expect(text).toContain(p.formula!);
    expect(text).toContain(READINESS_WORDS.closing);
  });
});

describe("sources: each page lists its own, by explicit number (C373)", () => {
  const SEVEN = [...GAPS, ...[3, 4, 5, 6].map((i) => lack(`no_title_${i}`, "basics", i)),
    { ...lack("call_not_answered", "response", 7, ev(7, "person", "2026-11-03T15:00:00Z")), severity: 1 }]; // the 7th, on the evidence page, cites a source of its own
  const r = frozen(FULL, { audit: audit(SEVEN), include_evidence_page: true, show_readiness_figures: true });
  const html = render(r);
  const footer = html.slice(html.indexOf(">Sources<"), html.indexOf("data-readiness-page"));
  const mine = (n: number) => r.sources[n - 1]!.name;

  test("page 2's sources follow page 1's numbers, and the evidence page's own source comes after page 2's", () => {
    expect(r.readiness!.sources).toEqual([2, 3]);
    expect(r.evidence_page!.map((l) => l.source)).toEqual([4]);
  });

  test("page 1 lists its own and the evidence page's sources, each with its number; page 2 lists its own with theirs", () => {
    expect([...footer.matchAll(/<li[^>]*value="(\d+)"/g)].map((m) => Number(m[1]))).toEqual([1, 4]);
    expect(footer).not.toContain(mine(2));
    expect(footer).toContain(mine(4));
    const two = PAGE2.exec(html)![0];
    expect([...two.matchAll(/<li[^>]*value="(\d+)"[^>]*>([^<]*)/g)].map((m) => [Number(m[1]), m[2]!.split(",")[0]])).toEqual([[2, mine(2)], [3, mine(3).split(",")[0]]]);
    expect(html.slice(html.indexOf("data-evidence-page"))).toContain("[4]");
  });

  test("page 1's room for 10 counts only page 1's own sources", () => {
    // page 1's own 10: six gaps seen on six days, and four tools priced on their vendors' pages; every module live, so each is counted
    const six = Array.from({ length: 6 }, (_, i) => lack(`no_title_${i}`, "basics", i + 1, ev(i + 1, "pages_read", `2026-10-${i + 10}T15:00:00Z`)));
    const tools = ["Quo", "Ruby Receptionists", "AnswerConnect", "Goodcall"].map((name, i): AuditFinding =>
      ({ ...lack("tool_seen", "tools", 20 + i), kind: "info", tool: { name, catalog: name } }));
    const built = buildAuditReport({
      audit: { ...audit(), parts: [{ key: "basics", label: "basics", findings: [...six, ...tools] }] }, pack: null, audit_block: null, catalog: CATALOG,
      modules: live(...MODULE_KEYS), prepared_by: "Trifecta (Demo)", show_estimates: {}, today: "2026-11-05", zone: "America/New_York", interview: interview(FULL),
      show_readiness_figures: true,
    });
    expect(built.blockers).toEqual([]);
    expect(built.report!.sources.length).toBe(12); // page 1's 10 and page 2's 2
    expect(built.report!.readiness!.sources).toEqual([11, 12]);
    expect(built.warnings.join(" ")).not.toMatch(/the page has room for/);
  });
});

// fix round 1 (M3): page 1 prints no Sources heading when it has no entries of its own (here every listed source is page 2's)
test("page 1 with no sources of its own prints no Sources heading, and page 2 prints its own", () => {
  const html = render(frozen(FULL, { audit: audit([]) }));
  expect(html.slice(0, html.indexOf("data-readiness-page"))).not.toContain(">Sources<");
  expect(html.match(/>Sources</g)).toHaveLength(1);
  expect(render(OFF).match(/>Sources</g)).toHaveLength(2); // page 1's own source, then page 2's
});

// fix round 1 (I1): §10.1's cut order, step 3: the sheets' line and "We build and run…" print as one line
test("the sheets' line and We build and run… print as one paragraph", () => {
  expect(render(ON)).toContain(`<p>${READINESS_WORDS.sheets} ${READINESS_WORDS.we_build}</p>`);
});
