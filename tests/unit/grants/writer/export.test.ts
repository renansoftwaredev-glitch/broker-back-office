// Grant writer Phase 4 Task 21 (spec §14 layer 3, §15.1, §15.4, §15.5, §16.4; rulings T20-c, T20-d): the export manifest, the integrity
// report, the checklist, the evidence index, the budget table and the files they make, read back with yauzl, extract/docx-text.ts and the
// funding scan's pdfPageTexts.
import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import yauzl, { type Entry } from "yauzl";
import { pdfPageTexts } from "@/lib/funding/statement-scan";
import { docxText } from "@/lib/grants/extract/docx-text";
import { parseWriterInput, type WriterInputV1 } from "@/lib/grants/writer/contract/packet-v1";
import type { SectionBody } from "@/lib/grants/writer/draft/body";
import { checkDraft } from "@/lib/grants/writer/draft/check";
import { bannedIn } from "@/lib/grants/writer/draft/words";
import { refsOf, namesOf, quoteLimitsOf } from "@/lib/grants/writer/contract/refs";
import { budgetBlocks } from "@/lib/grants/writer/export/budget-table";
import { checklistBlocks, exportFormat, FUNDER_DECIDES, OPENING, SUBMISSION_LINE } from "@/lib/grants/writer/export/checklist";
import { type DocBlock, docx } from "@/lib/grants/writer/export/docx";
import { evidenceIndexBlocks, sourcesOf } from "@/lib/grants/writer/export/evidence-index";
import { bodyHashOf, integrityReport } from "@/lib/grants/writer/export/integrity";
import { type ExportRows, type Manifest, manifestHash } from "@/lib/grants/writer/export/manifest";
import { asciiName, buildExport, DRAFT_MARK, INTERNAL_MARK, packageName, TEST_MARK } from "@/lib/grants/writer/export/package";
import { pdf, unprintable } from "@/lib/grants/writer/export/pdf";
import { buildSkeleton } from "@/lib/grants/writer/plan/skeleton";

const load = (name: string): WriterInputV1 => {
  const parsed = parseWriterInput(JSON.parse(readFileSync(`tests/fixtures/grants/writer/packets/${name}.json`, "utf8")));
  if (!parsed.ok) throw new Error(parsed.issues.join("; "));
  return parsed.input;
};
// test only, never stored: the fixture relabelled live, so a client package can be built and read here (a fixture never can, GR102)
const liveCopy = (input: WriterInputV1): WriterInputV1 => {
  const copy: WriterInputV1 = { ...input, origin: "phase3", dataOrigin: "live", opportunity: { ...input.opportunity, dataOrigin: "live" } };
  delete copy.recorded;
  delete copy.fixture;
  delete copy.fixtureLabel;
  return copy;
};

type Read = { entry: Entry; data: Buffer };
const unzip = (bytes: Uint8Array) =>
  new Promise<Read[]>((resolve, reject) => {
    yauzl.fromBuffer(Buffer.from(bytes), { lazyEntries: true, validateEntrySizes: true, strictFileNames: true }, (error, file) => {
      if (error || !file) return reject(error);
      const read: Read[] = [];
      file.on("entry", (entry: Entry) =>
        file.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) return reject(streamError);
          const chunks: Buffer[] = [];
          stream.on("data", (chunk: Buffer) => chunks.push(chunk));
          stream.on("error", reject);
          stream.on("end", () => {
            read.push({ entry, data: Buffer.concat(chunks) });
            file.readEntry();
          });
        }),
      );
      file.once("end", () => resolve(read));
      file.once("error", reject);
      file.readEntry();
    });
  });
const filesOf = async (bytes: Uint8Array) => new Map((await unzip(bytes)).map(({ entry, data }) => [entry.fileName, new Uint8Array(data)]));
const docxTextOf = async (bytes: Uint8Array) => {
  const read = await docxText(bytes);
  if (read.status !== "read") throw new Error(`not read: ${read.status}`);
  return read.pages.map((page) => page.text).join("");
};
const pdfPagesOf = async (bytes: Uint8Array) => {
  const read = await pdfPageTexts(bytes);
  if (read.status !== "read") throw new Error(`not read: ${read.status}`);
  return read.pages.map((page) => page.text.replace(/\s+/g, " "));
};
const textsOf = (blocks: DocBlock[]) => blocks.flatMap((b) => (b.kind === "table" ? [...b.header, ...b.rows.flat()] : [b.text]));
const decoder = new TextDecoder();

// ---------------------------------------------------------------------------------------------------- the rows

const nsf = load("nsf-rubric-full");
const sections = buildSkeleton(nsf).sections; // Project Summary, Project Description, Commercialization Plan
const FACT = "Quillfeather designs and builds field sensors for agriculture.";
const PLAN = "The team will build and field-test twenty sensor units during the project.";
const FIGURE = "The company has 14 employees.";
const BUDGET_FACT = "The budget asks for $275,000 for the lead engineer.";
const GAP = "Information needed: the name of the field-test partner.";
const bodies: Record<number, SectionBody> = {
  1: { paragraphs: [{ sentences: [{ id: 1, text: "This summary describes the work.", kind: "framing", cites: [] }, { id: 2, text: FACT, kind: "fact", cites: ["fact:-1106"] }] }] },
  2: {
    paragraphs: [
      { sentences: [{ id: 1, text: FIGURE, kind: "fact", cites: ["fact:-1105"] }, { id: 2, text: PLAN, kind: "plan", cites: ["claim:-1507"] }] },
      { sentences: [{ id: 3, text: "Fixture Recipient Alpha LLC received a comparable award.", kind: "fact", cites: ["award:-1601"] }] },
    ],
  },
  3: { paragraphs: [{ sentences: [{ id: 1, text: BUDGET_FACT, kind: "fact", cites: ["budget:1"] }, { id: 2, text: "The funder sets the rules for this part.", kind: "fact", cites: ["section:-1702"] }] }] },
};
const version = (id: number, sectionId: number, body: SectionBody, over: Partial<ExportRows["versions"][number]> = {}): ExportRows["versions"][number] => ({
  id, sectionId, inputId: 7, action: "manual_edit", body, bodyHash: bodyHashOf(body), flags: [], ...over,
});
const LINES: NonNullable<ExportRows["budget"]>["lines"] = [
  { id: 1, position: 1, period: 1, category: "personnel", description: "Lead engineer salary", quantityUnit: "year", quantityHundredths: 100, unitCostCents: 27_500_000,
    amountCents: 27_500_000, fundingSource: "request", basisKind: "staff_entry", basisRefKey: null, indirectBaseCategories: null, indirectRateBp: null,
    justification: "The lead engineer builds and tests the sensor units." },
  { id: 2, position: 2, period: 1, category: "travel", description: "Field test trips", quantityUnit: "trips", quantityHundredths: 200, unitCostCents: 150_000,
    amountCents: 300_000, fundingSource: "request", basisKind: "staff_entry", basisRefKey: null, indirectBaseCategories: null, indirectRateBp: null, justification: null },
];
const rowsOf = (input: WriterInputV1, over: Partial<ExportRows> = {}): ExportRows => ({
  proposalId: 5,
  dataOrigin: input.dataOrigin,
  inputId: 7,
  input,
  inputCurrent: true,
  stage: "internal_review",
  sections: sections.map((s, i) => ({ id: i + 1, title: s.title, required: s.required, limit: s.limit, currentVersionId: 10 + i + 1 })),
  versions: [1, 2, 3].map((n) => version(10 + n, n, bodies[n]!)),
  budget: { id: 3, lines: LINES },
  currentBudgetId: 3,
  signoffs: [
    { id: 41, kind: "professional_reviewed", personName: "Pat Reviewer", personRole: "Grant professional", covers: ["budget"], recordedAt: "2026-11-18T12:00:00Z" },
    { id: 42, kind: "hand_checks_done", personName: "Sam Staff", personRole: "Staff", covers: ["plan:item:-1499"], recordedAt: "2026-11-18T12:30:00Z" },
  ],
  handChecks: [{ key: "plan:item:-1499", words: "Check by hand that the cover page follows the funder's form." }],
  documents: [{ kind: "support_letter", textStatus: "read", validUntil: null }],
  today: "2026-11-19",
  aiRule: { rule: input.packet.aiUse.rule, disclosureText: input.packet.aiUse.disclosureText }, // Task 23 fix round 1: the rule now, as frozen
  ...over,
});
const manifestOf = (rows: ExportRows, over: Partial<Manifest> = {}): Manifest => ({
  purpose: "internal_draft", format: "docx", proposalId: rows.proposalId, inputId: rows.inputId, versionIds: rows.versions.map((v) => v.id),
  budgetId: rows.budget?.id ?? null, signoffIds: rows.signoffs.map((s) => s.id), dataOrigin: rows.dataOrigin, createdAt: "2026-11-19T10:20:30.000Z",
  rendererVersion: "grants-export-1", ...over,
});
const fixtureRows = rowsOf(nsf);
const liveRows = rowsOf(liveCopy(nsf));
const pkg = manifestOf(liveRows, { purpose: "client_package", format: "zip" });
// a body with a gap in Project Description
const withGap = (rows: ExportRows): ExportRows => {
  const body: SectionBody = { paragraphs: [{ sentences: [{ id: 1, text: FIGURE, kind: "fact", cites: ["fact:-1105"] }, { id: 2, text: GAP, kind: "gap", cites: [], gap: { other: "the field-test partner" } }] }] };
  return { ...rows, versions: rows.versions.map((v) => (v.sectionId === 2 ? version(v.id, 2, body) : v)) };
};
const built = async (m: Manifest, rows: ExportRows) => {
  const out = await buildExport(m, rows);
  if (!out.ok) throw new Error(`refused ${out.code}: ${JSON.stringify(out.failures)}`);
  return out;
};

describe("the test rows", () => {
  it("every sentence of the clean bodies passes the staff check (so a failure below is the case under test)", () => {
    const ctx = { mode: "staff" as const, names: namesOf(nsf), budgetLines: LINES.map((l) => ({ id: l.id, amountCents: l.amountCents })), budgetTotals: [27_800_000], maxQuoteWords: quoteLimitsOf(nsf) };
    for (const body of Object.values(bodies)) expect(checkDraft(body, refsOf(nsf), ctx).flags).toEqual([]);
    expect(integrityReport(manifestOf(fixtureRows), fixtureRows)).toEqual({ ok: true, failures: [] });
    expect(integrityReport(pkg, liveRows)).toEqual({ ok: true, failures: [] });
  });
});

// ---------------------------------------------------------------------------------------------------- the manifest

describe("manifestHash", () => {
  it("is the sha-256 of the manifest's canonical JSON: key order does not change it, any value does", () => {
    const m = manifestOf(fixtureRows);
    const reordered = Object.fromEntries(Object.entries(m).reverse()) as Manifest;
    expect(manifestHash(m)).toMatch(/^[0-9a-f]{64}$/);
    expect(manifestHash(reordered)).toBe(manifestHash(m));
    expect(manifestHash({ ...m, versionIds: [11, 12, 14] })).not.toBe(manifestHash(m));
    expect(manifestHash({ ...m, createdAt: "2026-11-19T10:20:31.000Z" })).not.toBe(manifestHash(m));
  });
});

// ---------------------------------------------------------------------------------------------------- GR102

describe("buildExport: test data never becomes a client package (GR102)", () => {
  it("refuses a package from a fixture manifest before any rendering, and from fixture rows under a live manifest", async () => {
    // an invalid time makes every writer throw (docx, pdf, zip): a GR102 answer proves nothing was rendered
    const broken = { createdAt: "not a time" };
    expect(await buildExport(manifestOf(fixtureRows, { purpose: "client_package", format: "zip", ...broken }), fixtureRows)).toEqual({ ok: false, code: "GR102", failures: [] });
    expect(await buildExport({ ...pkg, ...broken }, { ...liveRows, input: nsf })).toEqual({ ok: false, code: "GR102", failures: [] });
    expect(await buildExport({ ...pkg, ...broken }, { ...liveRows, dataOrigin: "simulated" })).toEqual({ ok: false, code: "GR102", failures: [] });
    expect(await buildExport({ ...pkg, dataOrigin: "fixture", ...broken }, liveRows)).toEqual({ ok: false, code: "GR102", failures: [] });
    expect(integrityReport(manifestOf(fixtureRows, { purpose: "client_package", format: "zip" }), fixtureRows).failures.map((f) => f.rule)).toContain("test_data");
  });
});

// ---------------------------------------------------------------------------------------------------- internal drafts

describe("buildExport: internal drafts", () => {
  // forty paragraphs of framing after the bodies, so the draft runs to several pages
  const long = (rows: ExportRows): ExportRows => ({
    ...rows,
    versions: rows.versions.map((v) => v.sectionId !== 1 ? v : version(v.id, 1, {
      paragraphs: [...bodies[1]!.paragraphs, ...Array.from({ length: 40 }, (_, p) => ({
        sentences: [{ id: 100 + p, text: "This part of the summary describes the work and the way the team will carry it out across the project, step by step and season by season.", kind: "framing" as const, cites: [] }],
      }))],
    })),
  });

  it("a fixture draft carries the draft mark and the test mark on every page of the PDF, and its name starts TEST-DATA-", async () => {
    const rows = long(fixtureRows);
    const out = await built(manifestOf(rows, { format: "pdf" }), rows);
    expect(out.fileName).toMatch(/^TEST-DATA-Advanced-Sensing-Small-Business-Research-Phase-I-draft\.pdf$/);
    const pages = await pdfPagesOf(out.bytes);
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) {
      expect(page).toContain(DRAFT_MARK);
      expect(page).toContain(TEST_MARK);
    }
  });

  it("a fixture DOCX draft holds both marks in the page header every page uses (8 parts), and its name starts TEST-DATA-", async () => {
    const out = await built(manifestOf(fixtureRows), fixtureRows);
    expect(out.fileName).toBe("TEST-DATA-Advanced-Sensing-Small-Business-Research-Phase-I-draft.docx");
    const parts = await filesOf(out.bytes);
    expect(parts.size).toBe(8);
    const header = decoder.decode(parts.get("word/header1.xml"));
    expect(header).toContain(DRAFT_MARK);
    expect(header).toContain(TEST_MARK);
    expect(decoder.decode(parts.get("word/document.xml"))).toContain(`<w:headerReference w:type="default" r:id="rId3"/>`);
  });

  it("a live draft carries the draft mark only, with no test prefix", async () => {
    const out = await built(manifestOf(liveRows, { format: "pdf" }), liveRows);
    expect(out.fileName).toBe("Advanced-Sensing-Small-Business-Research-Phase-I-draft.pdf");
    const [page] = await pdfPagesOf(out.bytes);
    expect(page).toContain(DRAFT_MARK);
    expect(page).not.toContain(TEST_MARK);
  });

  it("a draft marks each sentence's sources and lists them at the end; a paragraph with a gap is highlighted whole", async () => {
    const rows = withGap(fixtureRows);
    const out = await built(manifestOf(rows), rows);
    const text = await docxTextOf(out.bytes);
    expect(text).toContain(`${FACT} [1]`);
    expect(text).toContain(`${FIGURE} [2]`);
    expect(text).toContain("[1] Client fact: What the organization does: Designs and builds field sensors for agriculture., confirmed 2026-11-06");
    const xml = decoder.decode((await filesOf(out.bytes)).get("word/document.xml"));
    const highlighted = [...xml.matchAll(/<w:p>(?:(?!<\/w:p>).)*?<w:highlight w:val="yellow"\/>(?:(?!<\/w:p>).)*?<\/w:p>/g)].map((m) => m[0]);
    expect(highlighted).toHaveLength(1);
    expect(highlighted[0]).toContain("Information needed");
    expect(highlighted[0]).toContain("14 employees");
  });

  it("a GR116 refusal names each character the PDF cannot print with its code point; the DOCX takes it", async () => {
    const body: SectionBody = { paragraphs: [{ sentences: [{ id: 1, text: "This part leads to the next → and 中.", kind: "framing", cites: [] }] }] };
    const rows = { ...fixtureRows, versions: fixtureRows.versions.map((v) => (v.sectionId === 1 ? version(v.id, 1, body) : v)) };
    const out = await buildExport(manifestOf(rows, { format: "pdf" }), rows);
    expect(out).toMatchObject({ ok: false, code: "GR116" });
    expect(out.ok ? [] : out.failures).toEqual([{ rule: "unprintable", sectionId: 1, sentenceId: 1, detail: "→ (U+2192), 中 (U+4E2D)" }]);
    expect((await buildExport(manifestOf(rows), rows)).ok).toBe(true);
  });

  // fix round 1, ruling T21-a
  it("a draft keeps its listed failures in the result, for staff to see; a package that passes lists none", async () => {
    const rows = withGap(fixtureRows);
    const out = await built(manifestOf(rows), rows);
    expect(out.listed).toEqual(integrityReport(manifestOf(rows), rows).failures);
    expect(out.listed.map((f) => f.rule)).toEqual(["gap"]);
    expect((await built(pkg, liveRows)).listed).toEqual([]);
  });

  it("a banned word in our own words blocks a draft (GR044): in a sentence or in a section title", async () => {
    const body: SectionBody = { paragraphs: [{ sentences: [{ id: 1, text: "This work will win the award, guaranteed.", kind: "framing", cites: [] }] }] };
    const cases: ExportRows[] = [
      { ...fixtureRows, versions: fixtureRows.versions.map((v) => (v.sectionId === 1 ? version(v.id, 1, body) : v)) },
      { ...fixtureRows, sections: fixtureRows.sections.map((s) => (s.id === 1 ? { ...s, title: "Our guaranteed result" } : s)) },
    ];
    for (const rows of cases) {
      expect(integrityReport(manifestOf(rows), rows).ok).toBe(false);
      expect(await buildExport(manifestOf(rows), rows)).toMatchObject({ ok: false, code: "GR044", failures: [expect.objectContaining({ rule: "banned_word", sectionId: 1 })] });
    }
  });

  it("the same manifest and rows give the same bytes and contentHash twice, in both formats", async () => {
    for (const format of ["docx", "pdf"] as const) {
      const [a, b] = [await built(manifestOf(fixtureRows, { format }), fixtureRows), await built(manifestOf(fixtureRows, { format }), fixtureRows)];
      expect(a.contentHash).toMatch(/^[0-9a-f]{64}$/);
      expect(b.contentHash).toBe(a.contentHash);
      expect(Buffer.from(b.bytes).equals(Buffer.from(a.bytes))).toBe(true);
    }
    const later = await built(manifestOf(fixtureRows, { createdAt: "2026-11-19T10:20:32.000Z" }), fixtureRows);
    expect(later.contentHash).not.toBe((await built(manifestOf(fixtureRows), fixtureRows)).contentHash);
  });
});

// ---------------------------------------------------------------------------------------------------- integrity (spec §14 layer 3)

describe("integrityReport", () => {
  const rules = (r: ReturnType<typeof integrityReport>) => r.failures.map((f) => f.rule);

  it("a version with a gap blocks a client package and is listed, not blocking, for a draft", async () => {
    const draftRows = withGap(fixtureRows);
    const draft = integrityReport(manifestOf(draftRows), draftRows);
    expect(draft.ok).toBe(true);
    expect(draft.failures).toEqual([{ rule: "gap", sectionId: 2, sentenceId: 2, detail: `In "Project Description": ${GAP}` }]);
    const pkgRows = withGap(liveRows);
    const report = integrityReport(pkg, pkgRows);
    expect(report.ok).toBe(false);
    expect(rules(report)).toEqual(["gap"]);
    expect(await buildExport(pkg, pkgRows)).toEqual({ ok: false, code: "GR111", failures: report.failures });
  });

  it("re-runs the staff check over every included version, review_suggestion versions too, with the current budget's lines", () => {
    const untraced: SectionBody = { paragraphs: [{ sentences: [{ id: 1, text: "The company has 15 employees.", kind: "fact", cites: ["fact:-1105"] }] }] };
    const rows = { ...liveRows, versions: liveRows.versions.map((v) => (v.sectionId === 2 ? version(v.id, 2, untraced, { action: "review_suggestion" }) : v)) };
    const report = integrityReport(pkg, rows);
    expect(report.failures).toEqual([expect.objectContaining({ rule: "number_untraced", sectionId: 2, sentenceId: 1 })]);
    // without the budget the budget-line cite is a source of nothing, so the sentence has no source and its amount traces to nothing
    const noBudget = integrityReport({ ...pkg, budgetId: null }, { ...liveRows, budget: null, currentBudgetId: null });
    expect(noBudget.failures.map((f) => [f.rule, f.sectionId, f.sentenceId])).toEqual([["cite_unknown", 3, 1], ["cite_missing", 3, 1], ["number_untraced", 3, 1]]);
  });

  it("keeps a stored flag the check cannot recompute (source_changed), once", () => {
    const flag = { sentenceId: 2, rule: "source_changed" as const, detail: "The source changed." };
    const rows = { ...liveRows, versions: liveRows.versions.map((v) => (v.sectionId === 1 ? { ...v, flags: [flag, flag] } : v)) };
    expect(integrityReport(pkg, rows).failures).toEqual([{ rule: "source_changed", sectionId: 1, sentenceId: 2, detail: "The source changed." }]);
  });

  // fix round 1, I2
  it("budget_not_current: the manifest's budget is not the proposal's current one, or names none while one is current", () => {
    const old = { ...liveRows, currentBudgetId: 4 };
    expect(rules(integrityReport(pkg, old))).toEqual(["budget_not_current"]);
    const left = { ...liveRows, budget: null, versions: liveRows.versions.filter((v) => v.sectionId !== 3),
      sections: liveRows.sections.map((s) => (s.id === 3 ? { ...s, required: false, currentVersionId: null } : s)) };
    const m = { ...pkg, budgetId: null, versionIds: left.versions.map((v) => v.id) };
    expect(rules(integrityReport(m, left))).toEqual(["budget_not_current"]);
    expect(rules(integrityReport(m, { ...left, currentBudgetId: null }))).toEqual([]);
    const draft = { ...fixtureRows, currentBudgetId: 4 };
    expect(integrityReport(manifestOf(draft), draft)).toMatchObject({ ok: true, failures: [expect.objectContaining({ rule: "budget_not_current" })] });
  });

  // fix round 4 (review-fix3.md m-3): the research is taken at drafting only, so at internal review the way is to send the writing back first
  it("says how to take the new research at the stage the application is at", () => {
    const stale = { ...liveRows, inputCurrent: false };
    const detail = (stage: string) => integrityReport(pkg, { ...stale, stage }).failures.find((f) => f.rule === "input_stale")?.detail;
    expect(detail("internal_review")).toBe("The research changed. Send the writing back to drafting first, then take the new research there.");
    expect(detail("drafting")).toBe("The research changed. Take the new research to go on.");
  });

  it("refuses a package and lists for a draft: research not current, a version not the section's current one or on other research, a required section with no text, a limit breach", () => {
    const over: SectionBody = { paragraphs: [{ sentences: [{ id: 1, text: `This summary describes ${"the work in full and ".repeat(230)}more.`, kind: "framing", cites: [] }] }] };
    const cases: [string, (r: ExportRows) => ExportRows][] = [
      ["input_stale", (r) => ({ ...r, inputCurrent: false })],
      ["version_not_current", (r) => ({ ...r, sections: r.sections.map((s) => (s.id === 1 ? { ...s, currentVersionId: 99 } : s)) })],
      ["version_other_input", (r) => ({ ...r, versions: r.versions.map((v) => (v.sectionId === 1 ? { ...v, inputId: 6 } : v)) })],
      ["section_missing", (r) => ({ ...r, versions: r.versions.filter((v) => v.sectionId !== 3), sections: r.sections.map((s) => (s.id === 3 ? { ...s, currentVersionId: null } : s)) })],
      ["limit", (r) => ({ ...r, versions: r.versions.map((v) => (v.sectionId === 1 ? version(v.id, 1, over) : v)) })],
    ];
    for (const [rule, change] of cases) {
      const live = change(liveRows);
      const fixture = change(fixtureRows);
      expect(rules(integrityReport({ ...pkg, versionIds: live.versions.map((v) => v.id) }, live)), rule).toEqual([rule]);
      const draft = integrityReport(manifestOf(fixture), fixture);
      expect([draft.ok, rules(draft)], rule).toEqual([true, [rule]]);
    }
  });

  it("blocks a draft too when the manifest and the rows disagree or a stored body no longer has its hash", async () => {
    const cases: [string, Partial<Manifest>, Partial<ExportRows>, string][] = [
      ["input_mismatch", { inputId: 8 }, {}, "GR115"],
      ["version_unknown", { versionIds: [11, 12, 13, 77] }, {}, "GR115"],
      ["budget_mismatch", { budgetId: 4 }, {}, "GR115"],
      ["signoff_mismatch", { signoffIds: [41, 42, 43] }, {}, "GR115"],
      ["origin_mismatch", { dataOrigin: "simulated" }, {}, "GR115"],
      ["text_changed", {}, { versions: fixtureRows.versions.map((v) => (v.sectionId === 1 ? { ...v, bodyHash: "0".repeat(64) } : v)) }, "GR115"],
      ["applicant_unknown", {}, { input: { ...nsf, packet: { ...nsf.packet, client: { ...nsf.packet.client, facts: nsf.packet.client.facts.filter((f) => f.fieldKey !== "legal_name") } } } }, "GR105"],
    ];
    for (const [rule, m, r, code] of cases) {
      const rows = { ...fixtureRows, ...r };
      const report = integrityReport(manifestOf(rows, m), rows);
      expect(report.ok, rule).toBe(false);
      // other research than the versions' also puts each version on other research, and another budget is not the current one (both listed)
      const also: Record<string, string[]> = { input_mismatch: ["version_other_input", "version_other_input", "version_other_input"], budget_mismatch: ["budget_not_current"] };
      expect(rules(report), rule).toEqual([rule, ...(also[rule] ?? [])]);
      expect(await buildExport(manifestOf(rows, m), rows), rule).toMatchObject({ ok: false, code });
    }
  });

  it("for a PDF or a package, lists every character the standard fonts cannot print with its code point", () => {
    const body: SectionBody = { paragraphs: [{ sentences: [{ id: 1, text: "This part leads to the next →.", kind: "framing", cites: [] }] }] };
    const rows = { ...liveRows, versions: liveRows.versions.map((v) => (v.sectionId === 1 ? version(v.id, 1, body) : v)) };
    expect(integrityReport(pkg, rows).failures).toEqual([{ rule: "unprintable", sectionId: 1, sentenceId: 1, detail: "→ (U+2192)" }]);
    expect(integrityReport(manifestOf(rows), rows).failures).toEqual([]); // a DOCX draft prints every character
    const label = { ...liveRows, budget: { id: 3, lines: LINES.map((l) => (l.id === 2 ? { ...l, description: "Field test trips ≈ two" } : l)) } };
    expect(integrityReport(pkg, label).failures).toEqual([{ rule: "unprintable", detail: "Elsewhere in the files: ≈ (U+2248)" }]);
  });
});

// ---------------------------------------------------------------------------------------------------- the checklist (spec §15.4, §16.4)

describe("checklistBlocks", () => {
  const texts = (blocks: DocBlock[]) => textsOf(blocks).join("\n");

  it("opens with What to check before you approve, listing every plan sentence and every figure with its source", () => {
    const blocks = checklistBlocks(nsf, fixtureRows);
    expect(blocks[0]).toEqual({ kind: "heading", level: 1, text: OPENING });
    expect(OPENING).toBe("What to check before you approve");
    const all = texts(blocks);
    expect(all).toContain(`Project Description: ${PLAN}`);
    for (const figure of [FIGURE, BUDGET_FACT]) expect(all).toContain(figure);
    expect(all).toContain("Figures: 14. Source: Client fact: Employees: 14 (payroll, October 2026), confirmed 2026-11-05");
    expect(all).toContain("Figures: $275,000. Source: Budget line: Lead engineer salary, $275,000.00");
    expect(all).toContain("Requested from the funder: $278,000.00. Cost share: $0.00. Total: $278,000.00.");
  });

  it("holds the deadline with its time zone and the source's words, each limit with its count, every hand check, the professional review and both fixed lines", () => {
    const all = texts(checklistBlocks(nsf, fixtureRows, { 2: 3 }));
    expect(all).toContain(`Deadline: Mar 4, 2027, 5:00 PM ET (America/New_York). The source says: "March 4, 2027, 5:00 p.m. Eastern Time"`);
    expect(all).toContain("Project Summary: 95 of 4,600 characters.");
    expect(all).toContain("Project Description: 26 of 2,500 words.");
    expect(all).toContain("Checked by Sam Staff, 2026-11-18: Check by hand that the cover page follows the funder's form.");
    expect(all).toContain("Letter of support: a current support letter document is in the workspace.");
    expect(all).toContain("Reviewed by a grant professional: Pat Reviewer, Grant professional, 2026-11-18.");
    const blocks = checklistBlocks(nsf, fixtureRows);
    expect(blocks.slice(-2)).toEqual([{ kind: "paragraph", text: FUNDER_DECIDES }, { kind: "paragraph", text: SUBMISSION_LINE }]);
    expect(FUNDER_DECIDES).toBe("The funder decides. You review, sign and submit the application.");
    expect(SUBMISSION_LINE).toBe("The client reviews, signs and submits. We never submit or certify for them.");
  });

  it("for disclosure_required, gives the disclosure in the funder's quoted words; a waiver prints Not reviewed by a grant professional", () => {
    const cs = load("cost-share-indirect");
    const rows = rowsOf(cs, {
      sections: buildSkeleton(cs).sections.map((s, i) => ({ id: i + 1, title: s.title, required: s.required, limit: s.limit, currentVersionId: null })),
      versions: [], budget: null, handChecks: [],
      signoffs: [{ id: 43, kind: "professional_waived", personName: "Olive Owner", personRole: "Owner", covers: ["budget"], recordedAt: "2026-11-18T09:00:00Z" }],
    });
    const all = texts(checklistBlocks(cs, rows));
    expect(all).toContain(`The funder requires a disclosure of AI use: "Applicants who use software that generates text must say so in the Project Narrative." The wording to use: "This application was prepared with the help of software that generates text."`);
    expect(all).toContain("Not reviewed by a grant professional. Olive Owner, Owner, waived the review on 2026-11-18.");
    expect(all).toContain("Deadline: Feb 15, 2027, 3:00 PM CT (America/Chicago).");
    expect(texts(checklistBlocks(nsf, fixtureRows))).not.toContain("disclosure of AI use");
  });

  // fix round 1, M6: the encouraged rule
  it("for disclosure_encouraged, gives the funder's words the same way", () => {
    const np = load("no-parts");
    const all = texts(checklistBlocks(np, rowsOf(np, { sections: [], versions: [], budget: null })));
    expect(all).toContain(`The funder encourages a disclosure of AI use: "Applicants are encouraged to say which parts of the application were drafted with software help." The wording to use: "Parts of this application were drafted with software help."`);
  });

  // fix round 1, I1 (T7 M1, P3 §7.2) and M6: a link_only quote, or one past its section's word limit, is never printed
  it("a link_only or over-limit AI-rule quote prints the source's title and link instead of its words", () => {
    const cs = load("cost-share-indirect");
    const withCitation = (licenceStatus: "link_only" | "public_domain_us_gov", maxQuoteWords: number | null): WriterInputV1 => ({
      ...cs,
      packet: {
        ...cs.packet,
        aiUse: { ...cs.packet.aiUse, citation: { ...cs.packet.aiUse.citation!, licenceStatus } },
        guidance: { ...cs.packet.guidance, sections: [...cs.packet.guidance.sections, { id: -4703, title: "Test notice: AI use", heading: null, licenceStatus, url: null,
          retrievedAt: "2026-11-07T18:00:00+00:00", page: 9, maxQuoteWords, text: licenceStatus === "link_only" ? null : "Applicants who use software that generates text must say so." }] },
      },
    });
    const withheld = `The funder requires a disclosure of AI use. Its words are in Test notice: Rural Clean Water Technology Demonstration, https://www.example.org/fixtures/cost-share-indirect/notice; read them there.`;
    for (const [name, input] of [["link_only", withCitation("link_only", 0)], ["over the limit", withCitation("public_domain_us_gov", 5)]] as const) {
      const all = texts(checklistBlocks(input, rowsOf(input, { sections: [], versions: [], budget: null })));
      expect(all, name).toContain(withheld);
      expect(all, name).not.toContain("must say so in the Project Narrative");
    }
    // within the limit the words print whole
    const within = withCitation("public_domain_us_gov", 50);
    expect(texts(checklistBlocks(within, rowsOf(within, { sections: [], versions: [], budget: null })))).toContain("must say so in the Project Narrative.");
  });

  // fix round 1, M3
  it("with no stated close time the deadline keeps its day and says the time is not stated", () => {
    const at = (over: Partial<WriterInputV1["opportunity"]>): WriterInputV1 => ({ ...nsf, opportunity: { ...nsf.opportunity, closeTimeBasis: "unknown", ...over } });
    expect(texts(checklistBlocks(at({}), fixtureRows))).toContain(`Deadline: March 4, 2027, time not stated. The source says: "March 4, 2027, 5:00 p.m. Eastern Time"`);
    expect(texts(checklistBlocks(at({ closeDateText: null }), fixtureRows))).toContain("Deadline: Mar 4, 2027, time not stated.");
    expect(texts(checklistBlocks(at({ closeDateText: null, closeAt: null }), fixtureRows))).toContain("Deadline: no closing date stated.");
  });

  // ruling T26b-c (review Minor 9): a submission rule with no typed value may be a format rule: the files are checked against it by hand
  it("a submission rule with no typed value is an export hand check, its statement word for word", () => {
    const input: WriterInputV1 = { ...nsf, packet: { ...nsf.packet, requirements: { ...nsf.packet.requirements, submission: [...nsf.packet.requirements.submission, {
      id: -9050, part: "submission_rule", claim_type: "official_requirement", text: "Use one-inch margins on every page.", value: null, citation: null, awardIds: [],
      buildsOn: [], requirementFindingId: null,
    }] } } };
    expect(exportFormat(input)).toEqual({ format: { fontSizePt: 12, marginPt: 72 }, handChecks: [{ key: "format:item:-9050",
      words: "Check by hand that the files follow this rule of the funder, which the files do not apply: \"Use one-inch margins on every page.\" " +
        "The narrative uses 12 pt type with 1-inch margins: Times New Roman in narrative.docx, Times Roman in narrative.pdf. " +
        "The budget files use 12 pt type with 1-inch margins, with Helvetica in the PDF tables." }] });
  });

  it("ruling T20-c: a funder format inside the bounds sets the PDF format; any other value falls back to the default and is a hand check", () => {
    const withFormats = (items: { number: number | null; unit: string | null; name: string | null; text: string }[]): WriterInputV1 => ({
      ...nsf,
      packet: { ...nsf.packet, requirements: { ...nsf.packet.requirements, submission: [...nsf.packet.requirements.submission, ...items.map((v, i) => ({
        id: -9000 - i, part: "submission_rule" as const, claim_type: "official_requirement" as const, text: v.text,
        value: { kind: "format" as const, number: v.number, unit: v.unit, name: v.name, doc_kind: null }, citation: null, awardIds: [], buildsOn: [], requirementFindingId: null,
      }))] } },
    });
    // ruling T21-c: every format rule, applied or not, is a hand check that says what each file uses
    const uses = (pt: number, inch: string) => `The narrative uses ${pt} pt type with ${inch}-inch margins: Times New Roman in narrative.docx, Times Roman in narrative.pdf. ` +
      "The budget files use 12 pt type with 1-inch margins, with Helvetica in the PDF tables.";
    const applied = (text: string, pt: number, inch: string) => `Check by hand that the files follow this format rule of the funder: "${text}" ${uses(pt, inch)}`;
    const notApplied = (text: string, pt: number, inch: string) =>
      `Check by hand that the files follow this format rule of the funder, which the files do not apply: "${text}" ${uses(pt, inch)}`;
    expect(exportFormat(nsf)).toEqual({ format: { fontSizePt: 12, marginPt: 72 }, handChecks: [] });
    expect(exportFormat(withFormats([
      { number: 11, unit: "points", name: "Font size", text: "Use 11 point type or larger." },
      { number: 0.5, unit: "inch", name: "Margins", text: "Margins of at least one-half inch." },
    ]))).toEqual({ format: { fontSizePt: 11, marginPt: 36 }, handChecks: [
      { key: "format:item:-9000", words: applied("Use 11 point type or larger.", 11, "0.5") },
      { key: "format:item:-9001", words: applied("Margins of at least one-half inch.", 11, "0.5") },
    ] });
    expect(exportFormat(withFormats([{ number: 54, unit: "pt", name: "Page margins", text: "Margins of 54 pt." }]))).toEqual({
      format: { fontSizePt: 12, marginPt: 54 }, handChecks: [{ key: "format:item:-9000", words: applied("Margins of 54 pt.", 12, "0.75") }],
    });
    const odd: [string, { number: number | null; unit: string | null; name: string | null; text: string }][] = [
      ["type too small", { number: 5, unit: "pt", name: "Font size", text: "Use 5 point type." }],
      ["type too large", { number: 40, unit: "pt", name: "Font size", text: "Use 40 point type." }],
      ["margin too small", { number: 0.25, unit: "inches", name: "Margins", text: "Margins of a quarter inch." }],
      ["margin too large", { number: 3, unit: "in", name: "Margins", text: "Margins of three inches." }],
      ["zero", { number: 0, unit: "pt", name: "Font size", text: "Font size zero." }],
      ["unknown unit", { number: 2, unit: "cm", name: "Margins", text: "Margins of 2 cm." }],
      ["no number", { number: null, unit: null, name: "Font", text: "Use a standard font." }],
      ["no unit", { number: 11, unit: null, name: "Font size", text: "Use size 11." }],
    ];
    for (const [name, item] of odd) {
      const input = withFormats([item]);
      const out = exportFormat(input);
      expect(out.format, name).toEqual({ fontSizePt: 12, marginPt: 72 });
      expect(out.handChecks, name).toEqual([{ key: "format:item:-9000", words: notApplied(item.text, 12, "1") }]);
      expect(texts(checklistBlocks(input, rowsOf(input))), name).toContain(`To check: ${notApplied(item.text, 12, "1")}`);
    }
    // a second rule for the same setting is a hand check too, never a silent choice
    expect(exportFormat(withFormats([
      { number: 11, unit: "pt", name: "Font size", text: "Use 11 point type." },
      { number: 10, unit: "pt", name: "Font size", text: "Tables may use 10 point type." },
    ]))).toEqual({ format: { fontSizePt: 11, marginPt: 72 }, handChecks: [
      { key: "format:item:-9000", words: applied("Use 11 point type.", 11, "1") },
      { key: "format:item:-9001", words: notApplied("Tables may use 10 point type.", 11, "1") },
    ] });
  });

  // ruling T21-c: the narrative DOCX takes the same format as the narrative PDF; the budget DOCX keeps the default
  it("the package's narrative.docx uses the funder's format, budget.docx the default", async () => {
    const input = liveCopy({
      ...nsf,
      packet: { ...nsf.packet, requirements: { ...nsf.packet.requirements, submission: [...nsf.packet.requirements.submission, {
        id: -9000, part: "submission_rule", claim_type: "official_requirement", text: "Use 11 point type.", value: { kind: "format", number: 11, unit: "pt", name: "Font size", doc_kind: null },
        citation: null, awardIds: [], buildsOn: [], requirementFindingId: null,
      }] } },
    });
    const rows = rowsOf(input);
    const files = await filesOf((await built(manifestOf(rows, { purpose: "client_package", format: "zip" }), rows)).bytes);
    const styles = async (name: string) => decoder.decode((await filesOf(files.get(name)!)).get("word/styles.xml"));
    expect(await styles("narrative.docx")).toContain(`<w:sz w:val="22"/>`);
    expect(await styles("budget.docx")).toContain(`<w:sz w:val="24"/>`);
  });

  it("a page limit gives its count from our PDF and a hand check on the funder's own form", () => {
    const nih = load("nih-review-only");
    const skeleton = buildSkeleton(nih).sections.map((s, i) => ({ id: i + 1, title: s.title, required: s.required, limit: s.limit, currentVersionId: null }));
    const paged = skeleton.find((s) => s.limit?.kind === "pages")!;
    const rows = rowsOf(nih, { sections: skeleton, versions: [version(60, paged.id, bodies[1]!)], budget: null });
    const all = texts(checklistBlocks(nih, rows, { [paged.id]: 4 }));
    expect(all).toContain(`${paged.title}: 4 of 6 pages in our PDF.`);
    expect(all).toContain(`To check: Check the page count of "${paged.title}" in the funder's own form. The funder's limit is 6 pages.`);
    expect(texts(checklistBlocks(nih, rows))).toContain(`${paged.title}: the funder's limit is 6 pages.`); // not measured
    // the proposal's list may already hold the export's own check: one line per key
    const again = { ...rows, handChecks: [...rows.handChecks, { key: `pages:${paged.id}`, words: "Check the page count." }] };
    expect(texts(checklistBlocks(nih, again)).match(/Check the page count/g)).toHaveLength(1);
    // fix round 1, M6: a page-limited section with no text yet still carries its hand check (and no count)
    const empty = { ...rows, versions: [] };
    const none = texts(checklistBlocks(nih, empty));
    expect(none).toContain(`To check: Check the page count of "${paged.title}" in the funder's own form. The funder's limit is 6 pages.`);
    expect(none).not.toContain(`${paged.title}: the funder's limit`);
  });
});

// ---------------------------------------------------------------------------------------------------- the client package (spec §15.1)

describe("buildExport: the client package", () => {
  it("is a ZIP of the narrative, budget, checklist and evidence index with README.txt; the narrative has no citation markers and no watermark", async () => {
    const out = await built(pkg, liveRows);
    expect(out.fileName).toBe("Advanced-Sensing-Small-Business-Research-Phase-I-client-package.zip");
    const files = await filesOf(out.bytes);
    expect([...files.keys()]).toEqual([
      "narrative.docx", "narrative.pdf", "budget.docx", "budget.pdf", "checklist-internal-do-not-submit.pdf", "evidence-index-internal-do-not-submit.pdf", "README.txt",
    ]);
    const narrative = await docxTextOf(files.get("narrative.docx")!);
    for (const text of [FACT, FIGURE, PLAN, BUDGET_FACT]) expect(narrative).toContain(text);
    expect(narrative).not.toMatch(/\[\d/);
    expect(narrative).not.toMatch(/fact:|claim:|budget:|Sources/);
    expect((await filesOf(files.get("narrative.docx")!)).size).toBe(7); // no watermark, no header part
    const pages = await pdfPagesOf(files.get("narrative.pdf")!);
    expect(pages.join(" ")).toContain(FACT);
    for (const page of pages) expect(page).not.toMatch(/Draft, not for submission|TEST DATA|\[\d/);
    for (const name of ["checklist-internal-do-not-submit.pdf", "evidence-index-internal-do-not-submit.pdf"])
      for (const page of await pdfPagesOf(files.get(name)!)) expect(page, name).toContain(INTERNAL_MARK);
    const readme = decoder.decode(files.get("README.txt"));
    expect(readme).toContain(FUNDER_DECIDES);
    expect(readme).toContain("Internal: do not submit");
  });

  it("every DOCX ends with a paragraph (a last table never sits straight before sectPr)", async () => {
    const files = await filesOf((await built(pkg, liveRows)).bytes);
    for (const name of ["narrative.docx", "budget.docx"]) {
      const xml = decoder.decode((await filesOf(files.get(name)!)).get("word/document.xml"));
      expect(xml, name).toMatch(/<\/w:p><w:sectPr>/);
    }
    expect(budgetBlocks(liveRows).at(-1)?.kind).toBe("paragraph");
  });

  it("the evidence index lists every cite of every sentence with title, link and retrieval date, or the client fact with its date", () => {
    const all = textsOf(evidenceIndexBlocks(liveRows)).join("\n");
    expect(all).toContain(`“${FACT}”`);
    expect(all).toContain("Source: Client fact: What the organization does: Designs and builds field sensors for agriculture., confirmed 2026-11-06");
    expect(all).toContain("Source: Phase I: low-power soil moisture sensor array, https://www.example.org/fixtures/awards/nsf-1601, retrieved 2026-11-09");
    expect(all).toContain("Source: Test solicitation: Advanced Sensing Phase I: Proposal preparation instructions, page 6, https://www.example.org/fixtures/nsf-rubric-full/solicitation, retrieved 2026-11-10");
    expect(all).toContain("Source: Budget line: Lead engineer salary, $275,000.00");
    // the plan sentence cites a brief claim: its own sources follow it (the client fact it rests on)
    expect(all).toContain("Source: Client fact: Expected outcomes: Twenty field-tested sensor units by the end of the project., confirmed 2026-11-06");
    const cited = liveRows.versions.flatMap((v) => v.body.paragraphs.flatMap((p) => p.sentences.filter((s) => s.cites.length > 0)));
    for (const s of cited) expect(all).toContain(`“${s.text}”`);
    expect(all).not.toContain("This summary describes the work."); // a sentence with no cite has no entry
  });

  // fix round 1, M4: an item with no citation is labelled as the source view labels it, never as a bare funder text
  it("an item with no citation is labelled Our analysis or by its part", () => {
    const sources = sourcesOf(liveRows);
    expect(sources.get("item:-1415")).toEqual(["Our analysis: The priority on water and soil monitoring suggests leading with the field sensor use."]);
    expect(sources.get("item:-1416")?.[0]).toMatch(/^Award pattern: In the 3 award records retrieved/);
  });

  it("the budget table has its fixed columns, the totals and each line's justification", () => {
    const blocks = budgetBlocks(liveRows);
    const [lines, totals] = blocks.filter((b): b is Extract<DocBlock, { kind: "table" }> => b.kind === "table");
    expect(lines!.header).toEqual(["Period", "Category", "Description", "Quantity", "Unit cost", "Amount", "Paid by"]);
    expect(lines!.rows).toEqual([
      ["1", "Personnel", "Lead engineer salary", "1 year", "$275,000.00", "$275,000.00", "Grant request"],
      ["1", "Travel", "Field test trips", "2 trips", "$1,500.00", "$3,000.00", "Grant request"],
    ]);
    expect(totals!.rows).toEqual([["1", "$278,000.00", "$0.00", "$278,000.00"], ["All periods", "$278,000.00", "$0.00", "$278,000.00"]]);
    expect(textsOf(blocks)).toContain("Lead engineer salary: The lead engineer builds and tests the sensor units.");
    expect(textsOf(blocks)).toContain("Field test trips: No justification written.");
  });

  it("the same manifest gives the same contentHash twice", async () => {
    const [a, b] = [await built(pkg, liveRows), await built(pkg, liveRows)];
    expect(b.contentHash).toBe(a.contentHash);
    expect(Buffer.from(b.bytes).equals(Buffer.from(a.bytes))).toBe(true);
  });

  it("a page limit over our PDF's count blocks the package: GR104 when that is all (ruling T21-d), GR111 with any other failure", async () => {
    const nih = liveCopy(load("nih-review-only"));
    const skeleton = buildSkeleton(nih).sections;
    const paged = skeleton.findIndex((s) => s.limit?.kind === "pages");
    const long: SectionBody = { paragraphs: Array.from({ length: 150 }, (_, p) => ({ sentences: [{ id: p + 1, text: "This part of the strategy describes the work and the way the team will carry it out across the project, step by step and season by season, in plain words for the reviewer.", kind: "framing" as const, cites: [] }] })) };
    const rows = rowsOf(nih, {
      sections: skeleton.map((s, i) => ({ id: i + 1, title: s.title, required: i === paged, limit: s.limit, currentVersionId: i === paged ? 50 : null })),
      versions: [version(50, paged + 1, long)], budget: null, currentBudgetId: null, signoffs: [],
    });
    const m = manifestOf(rows, { purpose: "client_package", format: "zip" });
    expect(integrityReport(m, rows)).toEqual({ ok: true, failures: [] }); // the sync report does not count pages
    const out = await buildExport(m, rows);
    expect(out).toMatchObject({ ok: false, code: "GR104" });
    expect(out.ok ? [] : out.failures).toEqual([expect.objectContaining({ rule: "limit", sectionId: paged + 1 })]);
    const stale = { ...rows, inputCurrent: false };
    expect(await buildExport(m, stale)).toMatchObject({ ok: false, code: "GR111", failures: [expect.objectContaining({ rule: "input_stale" }), expect.objectContaining({ rule: "limit" })] });
  });
});

// ---------------------------------------------------------------------------------------------------- names, marks, characters

describe("file names, marks and the shared character set", () => {
  it("asciiName transliterates any title and never refuses one", () => {
    expect(asciiName("Fundación Ñandú — Straße 2027")).toBe("Fundacion-Nandu-Strasse-2027");
    expect(asciiName("Œuvre: Æsir & Ørsted")).toBe("OEuvre-AEsir-Orsted");
    expect(asciiName("中文")).toBe("application");
    expect(asciiName(`  ${"a".repeat(200)}  `)).toHaveLength(80);
    // fix round 2 (M-d): the database's private.grant_package_name writes the same (grants_ops_bridge_fixes_2.test.sql holds this string)
    expect(asciiName("Straße Æble Œuvre Øst Łódź Ðorđe Þing ı")).toBe("Strasse-AEble-OEuvre-Ost-Lodz-Dorde-THing-i");
  });
  it("packageName names a released package as its version is named: the applicant's legal name, else the company's, and the grant (fix round 3, m6, m7)", () => {
    expect(packageName("Quillfeather Robotics LLC", "Quill Co (do not call)", "Sensing Phase I")).toBe("Quillfeather-Robotics-LLC-Sensing-Phase-I-client-package.zip");
    expect(packageName(null, "Xylo Farms", "Rural grant")).toBe("Xylo-Farms-Rural-grant-client-package.zip");
    expect(packageName(null, null, "")).toBe("application-client-package.zip");
  });

  it("a title like Fundación makes an ASCII package with ASCII names inside", async () => {
    const input = liveCopy({ ...nsf, opportunity: { ...nsf.opportunity, title: "Fundación para el Agua" } });
    const rows = rowsOf(input);
    const out = await built(manifestOf(rows, { purpose: "client_package", format: "zip" }), rows);
    expect(out.fileName).toBe("Fundacion-para-el-Agua-client-package.zip");
    expect((await filesOf(out.bytes)).size).toBe(7);
  });

  it("ruling T20-d: DEL and the C1 controls are stripped by both writers", async () => {
    expect(unprintable("a\u007fb\u0081c\u009f")).toEqual([]);
    const doc = { title: "T", watermarks: [], blocks: [{ kind: "paragraph" as const, text: "a\u007fb\u0085c\u009fd" }] };
    expect(await docxTextOf(docx(doc, new Date("2026-11-19T10:20:30Z")))).toContain("abcd");
    const printed = await pdf({ ...doc, format: { fontSizePt: 12, marginPt: 72 } }, new Date("2026-11-19T10:20:30Z"));
    expect(printed.ok && (await pdfPagesOf(printed.bytes))[0]).toContain("abcd");
  });
});

// ---------------------------------------------------------------------------------------------------- spec §15.5

describe("words in exports", () => {
  it("no fixed string of export/ holds a promise, odds, an award called an application, or an AI tool, vendor or model", () => {
    const dir = "src/lib/grants/writer/export";
    const found: string[] = [];
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
      const source = ts.createSourceFile(file, readFileSync(`${dir}/${file}`, "utf8"), ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node) => {
        if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) found.push(node.text);
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    expect(found.length).toBeGreaterThan(50);
    for (const text of found) expect(bannedIn(text), text).toBeNull();
    for (const mark of [DRAFT_MARK, TEST_MARK, INTERNAL_MARK, OPENING, FUNDER_DECIDES, SUBMISSION_LINE]) expect(bannedIn(mark)).toBeNull();
  });
});
