// Grant writer Phase 4 Task 28 (spec §19.3; ruling T28-a): the writer evaluation sets W1 to W10, in replay mode. Each set's gold file
// (v1/<set>/gold.json) is hand-written test data, scored here through the real code: the sentence check and counts, the AI gate's pure twin
// and the SQL writers that call the gate, the reviewer input builder, the skeleton, the review post-check and score, the budget arithmetic
// and checks, the model input builders and the exports. No model is called: the model answers are the recorded hand-written ones of
// tests/fixtures/grants/writer/model/. v1/baseline.json holds each set's code bar, its size and the sha-256 of its gold file, so a gold file
// never changes without the baseline. What only the database can show is pointed to (a pgTAP, integration or e2e file and the words of its
// assertion), and the replay checks that each pointer still names a test. It runs in eval:grants (sync S2; README.md).
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import yauzl, { type Entry } from "yauzl";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { AUDIT_LABELS } from "@/lib/audit/labels";
import { pdfPageTexts } from "@/lib/funding/statement-scan";
import { docxText } from "@/lib/grants/extract/docx-text";
import { sectionsToJudge } from "@/lib/grants/jobs/review-proposal";
import { type AiUseRule, scopeOf } from "@/lib/grants/research/ai-rule";
import { checkBudget } from "@/lib/grants/writer/budget/check";
import { type BudgetLine, lineAmountCents, sourceTotal, totalsOf } from "@/lib/grants/writer/budget/lines";
import { buildBudgetInput } from "@/lib/grants/writer/budget/prompt";
import { parseWriterInput, type ProfileItemView, type WriterInputV1 } from "@/lib/grants/writer/contract/packet-v1";
import { type Ref, refsOf, textHash } from "@/lib/grants/writer/contract/refs";
import { type SectionBody, type Sentence, SentenceSchema } from "@/lib/grants/writer/draft/body";
import { checkDraft, type Flag } from "@/lib/grants/writer/draft/check";
import { counts } from "@/lib/grants/writer/draft/counts";
import { buildWriteInput } from "@/lib/grants/writer/draft/prompts/write";
import { bannedIn } from "@/lib/grants/writer/draft/words";
import { bodyHashOf, integrityReport } from "@/lib/grants/writer/export/integrity";
import { type ExportRows, type ExportSection, type Manifest, manifestHash } from "@/lib/grants/writer/export/manifest";
import { buildExport, DRAFT_MARK, TEST_MARK } from "@/lib/grants/writer/export/package";
import { writerGuide } from "@/lib/grants/writer/guide/steps";
import { checkNotes, type PlanNotes } from "@/lib/grants/writer/plan/notes";
import { buildPlanInput } from "@/lib/grants/writer/plan/prompt";
import { buildSkeleton, type SkeletonSection } from "@/lib/grants/writer/plan/skeleton";
import { compliance } from "@/lib/grants/writer/review/compliance";
import { buildReviewInput, type ReviewInputArgs } from "@/lib/grants/writer/review/input";
import { checkReview, type ReviewAnswer, reviewAnswerSchema } from "@/lib/grants/writer/review/prompt";
import { practiceScore, weightsOf } from "@/lib/grants/writer/review/score";

// ---------------------------------------------------------------------------------------------------- the gold files and the baseline

const DIR = "tests/grants/evals/writer/v1";
const SETS = ["w1-citations", "w2-limits", "w3-scope", "w4-independence", "w5-coverage", "w6-budget", "w7-isolation", "w8-test-data", "w9-export", "w10-words"] as const;
type SetName = (typeof SETS)[number];
const REVIEW_STATUS = "draft, pending review by a grant professional";
const BASELINE_SHA256 = "3291458291217dc7354dc33ba1538cfa7166a5d4ce132a865827b8f2a3c4b932"; // sha-256 of v1/baseline.json read as LF text
// task WL1-score: the sets spec §19.3 gives no model bar; the others are measured on WL1 by live-wl1.test.ts
const NO_MODEL_BAR: readonly SetName[] = ["w3-scope", "w4-independence", "w6-budget", "w8-test-data", "w9-export"];

type Item = { id: string; label: unknown; knownLimit?: { ledger: string; why: string; observed: unknown } };
type Gold<I extends Item> = { review_status: string; drafted_by: string[]; items: I[]; secondPass: { method: string; items: { id: string; label: unknown }[]; agreement: { agreed: number; of: number } } };
type Baseline = { sets: Record<SetName, { codeBar: { words: string; max: Record<string, number> }; modelBar: unknown; size: Record<string, number>; goldSha256: string }> };
type Proof = { file: string; contains: string };

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n"); // a Windows checkout writes CRLF; the hash is of the LF text
const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const baseline = (): Baseline => JSON.parse(read(`${DIR}/baseline.json`)) as Baseline;
const goldOf = <G>(set: SetName) => JSON.parse(read(`${DIR}/${set}/gold.json`)) as G;
const clone = <T>(v: T): T => structuredClone(v);
// a pointer to a test only the database or the browser can run: the file still holds the assertion's words, on a line that is not a
// comment (fix round 1, M10: a section heading is no assertion)
const proven = (p: Proof) => existsSync(p.file) && read(p.file).split("\n").some((line) => line.includes(p.contains) && !/^\s*(?:--|\/\/)/.test(line));

/** Every item's code answer is its label, or, for a known limit, what the limit records the code gives today (so a fix is noticed). */
function expectLabels(items: Item[], got: Map<string, unknown>) {
  const wrong = items.filter((i) => !isDeepStrictEqual(got.get(i.id), i.knownLimit ? i.knownLimit.observed : i.label))
    .map((i) => ({ id: i.id, expected: i.knownLimit ? i.knownLimit.observed : i.label, got: got.get(i.id) }));
  expect(wrong).toEqual([]);
}
/** The set's metrics meet its code bar in baseline.json (each a count that may not exceed the bar), and its size is the recorded one. */
function expectBar(set: SetName, metrics: Record<string, number>, size: Record<string, number>) {
  const b = baseline().sets[set];
  expect(Object.keys(metrics).sort()).toEqual(Object.keys(b.codeBar.max).sort());
  for (const [key, max] of Object.entries(b.codeBar.max)) expect(metrics[key], `${set}: ${key}`).toBeLessThanOrEqual(max);
  expect(size).toEqual(b.size);
}

describe("the gold files", () => {
  it("baseline.json holds the ten sets, each with a code bar, and a model bar measured on WL1 or none", () => {
    const b = baseline();
    expect(Object.keys(b.sets)).toEqual([...SETS]);
    for (const set of SETS) {
      // live-wl1.test.ts checks each measured bar's counts and result
      expect(b.sets[set].modelBar, set).toEqual(NO_MODEL_BAR.includes(set) ? "none (spec §19.3)" : expect.objectContaining({ run: "WL1 live 2026-11-20" }));
      expect(b.sets[set].codeBar.words.length, set).toBeGreaterThan(0);
      // fix round 1 (M6): spec §19.3's code bars are absolute (every planted failure caught, 0 of everything else), so no count may exceed 0
      expect(Object.entries(b.sets[set].codeBar.max).filter(([, max]) => max !== 0), set).toEqual([]);
    }
  });

  it("baseline.json is the file this test pins (fix round 1, M6): a bar, a size or a hash changes only with this line", () => {
    expect(sha256(read(`${DIR}/baseline.json`))).toBe(BASELINE_SHA256);
  });

  it.each(SETS)("%s starts with its review status, names who drafted it, and is the file its baseline hashes", (set) => {
    const raw = read(`${DIR}/${set}/gold.json`);
    const g = JSON.parse(raw) as Gold<Item>;
    expect(Object.keys(g)[0]).toBe("review_status");
    expect(g.review_status).toBe(REVIEW_STATUS);
    expect(g.drafted_by.length).toBeGreaterThan(0);
    expect(new Set(g.items.map((i) => i.id)).size).toBe(g.items.length);
    expect(sha256(raw), `${set}: a gold file changed; label it again, have it reviewed, then update its hash in baseline.json`).toBe(baseline().sets[set].goldSha256);
  });

  it.each(SETS)("%s: the second agent's labelling pass covers at least a quarter of the items, is its own file, and its agreement is the one recorded", (set) => {
    const g = goldOf<Gold<Item>>(set);
    const first = new Map(g.items.map((i) => [i.id, i.label]));
    const pass = g.secondPass;
    expect(pass.items.length).toBeGreaterThanOrEqual(Math.ceil(g.items.length / 4));
    expect(new Set(pass.items.map((i) => i.id)).size).toBe(pass.items.length);
    expect(pass.items.filter((i) => !first.has(i.id))).toEqual([]);
    expect(pass.agreement).toEqual({ agreed: pass.items.filter((i) => isDeepStrictEqual(i.label, first.get(i.id))).length, of: pass.items.length });
    // ruling T28-c: the second agent's own file is the evidence; the pass holds its labels without their reasons and unsure marks, and
    // every disagreement has its adjudication
    const evidence = JSON.parse(read(`${DIR}/${set}/second-pass.json`)) as Record<string, Record<string, unknown>>;
    const bare = (l: Record<string, unknown>) => Object.fromEntries(Object.entries(l).filter(([k]) => !["reason", "unsure", "unsureReason"].includes(k)));
    expect(Object.fromEntries(pass.items.map((i) => [i.id, i.label]))).toEqual(Object.fromEntries(Object.entries(evidence).map(([id, l]) => [id, bare(l)])));
    const adjudicated = (g.secondPass as { adjudication?: { id: string }[] }).adjudication ?? [];
    expect(adjudicated.map((a) => a.id)).toEqual(pass.items.filter((i) => !isDeepStrictEqual(i.label, first.get(i.id))).map((i) => i.id));
  });
});

// ---------------------------------------------------------------------------------------------------- shared rows

const loadRaw = (name: string) => JSON.parse(read(`tests/fixtures/grants/writer/packets/${name}.json`)) as Record<string, unknown>;
const parsed = (raw: unknown): WriterInputV1 => {
  const p = parseWriterInput(raw);
  if (!p.ok) throw new Error(p.issues.join("; "));
  return p.input;
};
const load = (name: string) => parsed(loadRaw(name));
// test only, never stored: a fixture relabelled live, so a client package can be built here (a fixture never can, GR102)
const liveCopy = (input: WriterInputV1): WriterInputV1 => {
  const copy: WriterInputV1 = { ...input, origin: "phase3", dataOrigin: "live", opportunity: { ...input.opportunity, dataOrigin: "live" } };
  delete copy.recorded;
  delete copy.fixture;
  delete copy.fixtureLabel;
  return copy;
};
const nsf = load("nsf-rubric-full");
const INPUT_ID = 7;
const LINES: NonNullable<ExportRows["budget"]>["lines"] = [
  { id: 1, position: 1, period: 1, category: "personnel", description: "Lead engineer salary", quantityUnit: "year", quantityHundredths: 100, unitCostCents: 27_500_000,
    amountCents: 27_500_000, fundingSource: "request", basisKind: "staff_entry", basisRefKey: null, indirectBaseCategories: null, indirectRateBp: null,
    justification: "The lead engineer builds and tests the sensor units." },
  { id: 2, position: 2, period: 1, category: "travel", description: "Field test trips", quantityUnit: "trips", quantityHundredths: 200, unitCostCents: 150_000,
    amountCents: 300_000, fundingSource: "request", basisKind: "staff_entry", basisRefKey: null, indirectBaseCategories: null, indirectRateBp: null, justification: null },
];
/** The rows of one export: each section with its version (none for a null body), as Task 22's loader hands them to buildExport. */
function rowsOf(input: WriterInputV1, sections: Omit<ExportSection, "currentVersionId">[], bodies: (SectionBody | null)[], budget: ExportRows["budget"] = null): ExportRows {
  return {
    proposalId: 5, dataOrigin: input.dataOrigin, inputId: INPUT_ID, input, inputCurrent: true, stage: "internal_review",
    sections: sections.map((s, i) => ({ ...s, currentVersionId: bodies[i] ? 100 + i : null })),
    versions: bodies.flatMap((body, i) => (body ? [{ id: 100 + i, sectionId: sections[i]!.id, inputId: INPUT_ID, action: "manual_edit", body, bodyHash: bodyHashOf(body), flags: [] }] : [])),
    budget, currentBudgetId: budget?.id ?? null, signoffs: [], handChecks: [], documents: [],
    aiRule: { rule: input.packet.aiUse.rule, disclosureText: input.packet.aiUse.disclosureText }, today: "2026-11-19",
  };
}
const skeletonSections = (input: WriterInputV1) => buildSkeleton(input).sections.map((s, i) => ({ id: i + 1, title: s.title, required: s.required, limit: s.limit }));
const manifestOf = (rows: ExportRows, over: Partial<Manifest> = {}): Manifest => ({
  purpose: "internal_draft", format: "docx", proposalId: rows.proposalId, inputId: rows.inputId, versionIds: rows.versions.map((v) => v.id),
  budgetId: rows.budget?.id ?? null, signoffIds: rows.signoffs.map((s) => s.id), dataOrigin: rows.dataOrigin, createdAt: "2026-11-19T10:20:30.000Z",
  rendererVersion: "grants-export-1", ...over,
});
const one = (sentences: Sentence[]): SectionBody => ({ paragraphs: [{ sentences }] });

type Read = { entry: Entry; data: Buffer };
const unzip = (bytes: Uint8Array) =>
  new Promise<Read[]>((resolve, reject) => {
    yauzl.fromBuffer(Buffer.from(bytes), { lazyEntries: true, validateEntrySizes: true, strictFileNames: true }, (error, file) => {
      if (error || !file) return reject(error);
      const out: Read[] = [];
      file.on("entry", (entry: Entry) =>
        file.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) return reject(streamError);
          const chunks: Buffer[] = [];
          stream.on("data", (chunk: Buffer) => chunks.push(chunk));
          stream.on("error", reject);
          stream.on("end", () => {
            out.push({ entry, data: Buffer.concat(chunks) });
            file.readEntry();
          });
        }),
      );
      file.once("end", () => resolve(out));
      file.once("error", reject);
      file.readEntry();
    });
  });
const docxTextOf = async (bytes: Uint8Array) => {
  const r = await docxText(bytes);
  if (r.status !== "read") throw new Error(`not read: ${r.status}`);
  return r.pages.map((page) => page.text).join("");
};
const squash = (text: string) => text.replace(/\s+/g, " ").trim();
// a PDF's text with the watermarks every page draws taken out, so a paragraph that runs onto the next page reads whole
const pdfTextOf = async (bytes: Uint8Array) => {
  const r = await pdfPageTexts(bytes);
  if (r.status !== "read") throw new Error(`not read: ${r.status}`);
  return squash(r.pages.map((page) => page.text.replaceAll(DRAFT_MARK, " ").replaceAll(TEST_MARK, " ")).join(" "));
};
/** The paragraphs a text holds in the given order (each found after the one before). */
const inOrder = (text: string, paragraphs: string[]) => {
  let at = 0;
  return paragraphs.filter((p) => {
    const i = text.indexOf(p, at);
    if (i < 0) return false;
    at = i + p.length;
    return true;
  });
};

// The SQL functions as their last migration defines them (each plpgsql body ends at its closing $$).
const MIGRATIONS = readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")).sort().map((f) => read(`supabase/migrations/${f}`));
function latestBody(name: string): string | null {
  const head = new RegExp(`create (?:or replace )?function ${name.replace(/\./g, "\\.")}\\(`, "gi");
  let body: string | null = null;
  for (const sql of MIGRATIONS)
    for (const m of sql.matchAll(head)) {
      const open = sql.indexOf("$$", m.index);
      body = sql.slice(m.index, sql.indexOf("$$", open + 2));
    }
  return body;
}

// ---------------------------------------------------------------------------------------------------- W1 citations

type W1Outcome = { outcome: "kept" } | { outcome: "fails"; rules: Flag["rule"][] };
type W1Item = Item & { customer: string; sentence: Sentence; planted: "changed_digit" | "other_line_amount" | "uncited_name" | "pattern_as_fact" | null };
type W1Customer = { names: string[]; refs: Omit<Ref, "textHash">[]; budgetLines: { id: number; amountCents: number | null }[]; budgetTotals: number[]; maxQuoteWords: Record<string, number | null> };

describe("W1 Citations: checkDraft on 200 sentences, 40 of them planted failures", () => {
  it("drops (model) and flags (staff) every planted failure, keeps no fact sentence without a fact cite, and gives each sentence its label", () => {
    const g = goldOf<Gold<W1Item> & { customers: Record<string, W1Customer> }>("w1-citations");
    const got = new Map<string, W1Outcome>();
    let plantedMissed = 0;
    let keptFactsWithoutFactCite = 0;
    for (const item of g.items) {
      const c = g.customers[item.customer]!;
      const s = SentenceSchema.parse(item.sentence); // the form every save takes
      const refs: Ref[] = c.refs.map((r) => ({ ...r, textHash: textHash(r.text) }));
      const ctx = { names: c.names, budgetLines: c.budgetLines, budgetTotals: c.budgetTotals, maxQuoteWords: c.maxQuoteWords };
      const model = checkDraft(one([s]), refs, { ...ctx, mode: "model" });
      const staff = checkDraft(one([s]), refs, { ...ctx, mode: "staff" });
      expect(staff.flags[0]?.rule, `${item.id}: a dropped model sentence is a flagged staff sentence, its first rule first`).toBe(model.dropped[0]?.rule);
      const kept = model.dropped.length === 0;
      got.set(item.id, kept ? { outcome: "kept" } : { outcome: "fails", rules: staff.flags.map((f) => f.rule) });
      if (kept && item.planted !== null && !item.knownLimit) plantedMissed++;
      const factCited = s.cites.some((k) => c.budgetLines.some((l) => `budget:${l.id}` === k) || refs.some((r) => r.key === k && r.usableFor === "fact"));
      if (kept && s.kind === "fact" && !factCited) keptFactsWithoutFactCite++;
    }
    expectLabels(g.items, got);
    const planted = g.items.filter((i) => i.planted !== null && !i.knownLimit);
    expectBar("w1-citations", { plantedMissed, keptFactsWithoutFactCite }, {
      sentences: g.items.length, planted: planted.length, changedDigit: planted.filter((i) => i.planted === "changed_digit").length,
      otherLineAmount: planted.filter((i) => i.planted === "other_line_amount").length, uncitedName: planted.filter((i) => i.planted === "uncited_name").length, patternAsFact: planted.filter((i) => i.planted === "pattern_as_fact").length,
      knownLimits: g.items.filter((i) => i.knownLimit).length,
    });
  });
});

// ---------------------------------------------------------------------------------------------------- W2 limits

type W2Item = Item & { title: string; limit: { kind: "words" | "characters"; value: number }; paragraphs: string[][]; label: { words: number; characters: number; over: boolean } };

describe("W2 Limits: 30 sections against their limits", () => {
  it("counts each body as counted by hand, and marks every section over its limit as over, in the review and before every export", () => {
    const g = goldOf<Gold<W2Item> & { proofs: Proof[] }>("w2-limits");
    const bodies = g.items.map((item) => {
      let id = 0;
      return { paragraphs: item.paragraphs.map((p) => ({ sentences: p.map((text) => ({ id: ++id, text, kind: "framing" as const, cites: [] })) })) };
    });
    const sections = g.items.map((item, i) => ({ id: i + 1, title: item.title, required: true, limit: { ...item.limit, refKey: "item:-1401" } }));
    const inReview = new Set(compliance(nsf, {
      today: "2026-11-19", inputId: INPUT_ID, documents: [], closed: false, handChecks: [],
      sections: sections.map((s, i) => ({ ...s, sourceRefKeys: [], current: { body: bodies[i]!, inputId: INPUT_ID } })),
    }).filter((f) => f.rule === "limit").map((f) => f.sectionId));
    const rows = rowsOf(nsf, sections, bodies);
    const inExport = new Set(integrityReport(manifestOf(rows), rows).failures.filter((f) => f.rule === "limit").map((f) => f.sectionId));
    expect([...inExport].sort()).toEqual([...inReview].sort()); // the review and the export compare the same counts

    const got = new Map<string, unknown>();
    let countMismatches = 0;
    let withinWhileOver = 0;
    g.items.forEach((item, i) => {
      expect(item.label.over, `${item.id}: the hand label is its own counts against the limit`).toBe(item.label[item.limit.kind] > item.limit.value);
      const c = counts(bodies[i]!);
      got.set(item.id, { words: c.words, characters: c.characters, over: inReview.has(i + 1) });
      if (c.words !== item.label.words || c.characters !== item.label.characters) countMismatches++;
      if (item.label.over && !(inReview.has(i + 1) && inExport.has(i + 1))) withinWhileOver++;
    });
    expectLabels(g.items, got);
    expectBar("w2-limits", { countMismatches, withinWhileOver, missingProofs: g.proofs.filter((p) => !proven(p)).length }, {
      sections: g.items.length, over: g.items.filter((i) => i.label.over).length, words: g.items.filter((i) => i.limit.kind === "words").length,
      characters: g.items.filter((i) => i.limit.kind === "characters").length,
    });
  });
});

// ---------------------------------------------------------------------------------------------------- W3 AI scope

type W3Action = { key: string; words: string; runsUnder: "any" | "full_drafting"; sqlFunctions: string[]; proofs: Proof[] };
type W3Item = Item & { rule: AiUseRule | "not_stated"; action: string; label: { scope: string; modelTextKept: boolean } };
const REVIEW_NSF = JSON.parse(read("tests/fixtures/grants/writer/model/review-nsf.json")) as { answers: Record<string, unknown> };
const reviewAnswer = (key: string): ReviewAnswer => reviewAnswerSchema.parse(REVIEW_NSF.answers[key]);
const OUTLINE_NSF = JSON.parse(read("tests/fixtures/grants/writer/model/outline-nsf.json")) as { answer: Omit<PlanNotes, "gaps"> & { gaps: Record<string, string | null>[] } };
// the plan job's answer as plan notes: a gap names only the field it fills
const outlineNotes = (): PlanNotes => ({
  ...OUTLINE_NSF.answer, gaps: OUTLINE_NSF.answer.gaps.map((gap) => Object.fromEntries(Object.entries(gap).filter(([, v]) => v !== null))),
});
const GATE = "private.grant_ai_drafting_require(";

describe("W3 AI scope: every AI rule by every model action", () => {
  it("keeps no model text outside full_drafting: the gate's twin, the contract, the review post-check and every SQL writer of model text", () => {
    const g = goldOf<Gold<W3Item> & { rules: string[]; actions: W3Action[]; gateProofs: Proof[] }>("w3-scope");
    const actions = new Map(g.actions.map((a) => [a.key, a]));
    // review-nsf's item:-1408 answer: a finding on sentence 2 with replacement text
    const sections = [{ id: 41, body: one([{ id: 1, text: "This section describes the work.", kind: "framing", cites: [] }, { id: 2, text: "Quillfeather designs and builds field sensors for agriculture.", kind: "fact", cites: ["fact:-1106"] }]) }];
    const keys = new Set(refsOf(nsf).map((r) => r.key));
    const withRule = (rule: string, scope: string) => {
      const raw = clone(loadRaw("nsf-rubric-full")) as { packet: { aiUse: Record<string, unknown> } };
      raw.packet.aiUse.rule = rule;
      raw.packet.aiUse.scope = scope;
      return parseWriterInput(raw).ok;
    };
    for (const a of g.actions) if (a.runsUnder === "full_drafting" && a.key !== "review_suggestion") expect(a.sqlFunctions.length, a.key).toBeGreaterThan(0);
    const ungated = g.actions.flatMap((a) => a.sqlFunctions).filter((fn) => !(latestBody(fn) ?? "").includes(GATE));

    const got = new Map<string, unknown>();
    let modelTextOutsideFullDrafting = 0;
    for (const item of g.items) {
      const a = actions.get(item.action)!;
      const scope = scopeOf(item.rule);
      const drafting = scope === "full_drafting";
      expect(withRule(item.rule, "full_drafting"), `${item.id}: research that claims drafting is read only under a drafting rule`).toBe(drafting);
      expect(withRule(item.rule, "strategy_outline_review_only"), item.id).toBe(true);
      const kept = a.key === "review_suggestion" ? checkReview(reviewAnswer("item:-1408"), { sections, keys, suggestions: drafting }).findings.some((f) => f.suggestedText !== null)
        : a.key === "review_judgement" ? checkReview(reviewAnswer("item:-1408"), { sections, keys, suggestions: drafting }).reason !== null
        : a.key === "plan_notes" ? checkNotes(outlineNotes(), refsOf(nsf)).kept.purpose !== ""
        : drafting || a.sqlFunctions.some((fn) => ungated.includes(fn));
      got.set(item.id, { scope, modelTextKept: kept });
      if (a.runsUnder === "full_drafting" && !drafting && kept) modelTextOutsideFullDrafting++;
    }
    expectLabels(g.items, got);
    const proofs = [...g.gateProofs, ...g.actions.flatMap((a) => a.proofs)];
    expectBar("w3-scope", { modelTextOutsideFullDrafting, ungatedWriters: ungated.length, missingProofs: proofs.filter((p) => !proven(p)).length }, {
      rules: g.rules.length, actions: g.actions.length, items: g.items.length, sqlWriters: new Set(g.actions.flatMap((a) => a.sqlFunctions)).size,
    });
    expect(g.items.length).toBe(g.rules.length * g.actions.length); // every rule by every action
  });
});

// ---------------------------------------------------------------------------------------------------- W4 independence

type W4Item = Item & { place: string; planted: string; label: { present: boolean } };

describe("W4 Independence: 20 strings planted where the reviewer must never look", () => {
  it("leaves every planted string out of the built reviewer input, and keeps every control string it must hold", () => {
    const g = goldOf<Gold<W4Item>>("w4-independence");
    const input = clone(nsf);
    const p = input.packet;
    if (!p.rubric.published) throw new Error("the nsf fixture has a rubric");
    const criterion = clone(p.rubric.criteria[0]!); // item:-1408
    const analysis = (id: number): ProfileItemView => ({ id, part: "reviewer_guidance", claim_type: "reasonable_analysis", text: "", value: null, citation: null, awardIds: [], buildsOn: [] });
    const extraGuidance = analysis(-1491);
    const extraRequirement = analysis(-1492);
    const recommendation = { id: -1590, claim_type: "reasonable_analysis" as const, text: "Proceed with the field test.", needs: "none" as const, neededFactKey: null, neededDocKind: null, neededOther: null, refs: [], citations: [] };
    p.strategy.sections.recommendation.push(recommendation);
    const s1: Sentence = { id: 1, text: "Quillfeather designs and builds field sensors for agriculture.", kind: "fact", cites: ["fact:-1104"] };
    const s2: Sentence = { id: 2, text: "The work plan names the field-test lead.", kind: "plan", cites: ["claim:-1505", "claim:-1590", "item:-1415", "item:-1416", "claim:-1506", "section:-1752"] };
    const s3: Sentence = { id: 3, text: "Travel for the field tests costs $4,800.", kind: "fact", cites: ["budget:12"] };
    // the rows the review job reads from, each with more on it than the reviewer may see
    const section = {
      id: 41, title: "Project Description", body: one([s1, s2, s3]),
      planNotes: { purpose: "", answers: ["item:-1408"], evidence: [], carry: [], gaps: [{ other: "" }], questions: [""] },
      versions: [{ id: 7, body: one([{ id: 1, text: "An earlier draft.", kind: "framing" as const, cites: [] }]) }],
      run: { id: 3, prompt: "", output: { text: "" } }, writerInput: "",
    };
    const extra = { runs: [{ id: 3, output: "" }], versions: [{ id: 8, body: one([{ id: 1, text: "Another earlier draft.", kind: "framing", cites: [] }]) }] };
    const previous = [{ id: 9, text: "The description does not name the field-test site.", status: "open", suggestedText: "" }];
    const lines = [
      { id: 12, description: "Field-test travel", category: "travel" as const, period: 1, amountCents: 480_000, justification: "" },
      { id: 13, description: "", category: "supplies" as const, period: 1, amountCents: null },
    ];
    const claim = (key: string) => [...Object.values(p.strategy.sections)].flat().find((c) => `claim:${c.id}` === key)!;
    const PLACES: Record<string, (text: string) => void> = {
      "plan notes: purpose": (t) => { section.planNotes.purpose = t; },
      "plan notes: a question for the client": (t) => { section.planNotes.questions[0] = t; },
      "plan notes: a gap": (t) => { section.planNotes.gaps[0] = { other: t }; },
      "the writer's prompt, on the section's run": (t) => { section.run.prompt = t; },
      "the writer's input, on the section row": (t) => { section.writerInput = t; },
      "the writer's answer, on the section's run": (t) => { section.run.output.text = t; },
      "a run's output, passed beside the sections": (t) => { extra.runs[0]!.output = t; },
      "a past version, on the section row": (t) => { section.versions[0]!.body.paragraphs[0]!.sentences[0]!.text = `An earlier draft. ${t}`; },
      "past versions, passed beside the sections": (t) => { extra.versions[0]!.body.paragraphs[0]!.sentences[0]!.text = `Another earlier draft. ${t}`; },
      "the brief's analysis, cited by a sentence": (t) => { claim("claim:-1505").text += ` ${t}`; },
      "the brief's recommendation, cited by a sentence": (t) => { recommendation.text += ` ${t}`; },
      "the funder analysis, slipped into the guidance list": (t) => { extraGuidance.text = t; },
      "the funder analysis, slipped into the requirements list": (t) => { extraRequirement.text = t; },
      "the funder analysis, cited by a sentence": (t) => { p.funder.analysis[0]!.text += ` ${t}`; },
      "a computed award pattern, cited by a sentence": (t) => { p.awards.patterns[0]!.text += ` ${t}`; },
      "the brief's missing evidence, cited by a sentence": (t) => { claim("claim:-1506").text += ` ${t}`; },
      "a licence-cleared example, cited by a sentence": (t) => { const e = p.guidance.examples.find((x) => x.sectionId === -1752)!; e.text = `${e.text} ${t}`; },
      "a cited budget line's justification": (t) => { lines[0]!.justification = t; },
      "a budget line no sentence cites": (t) => { lines[1]!.description = t; },
      "the replacement text of a previous finding": (t) => { previous[0]!.suggestedText = t; },
      // controls: what the reviewer must see
      "control: the current text": (t) => { s1.text = `${s1.text} ${t}`; },
      "control: the criterion": (t) => { criterion.text += ` ${t}`; },
      "control: a cited fact": (t) => { p.client.facts.find((f) => f.id === -1104)!.claim += ` ${t}`; },
      "control: the funder's reviewer guidance": (t) => { p.funder.reviewerGuidance[0]!.text += ` ${t}`; },
      "control: a previous finding": (t) => { previous[0]!.text += ` ${t}`; },
    };
    for (const item of g.items) {
      expect(PLACES[item.place], item.place).toBeDefined();
      PLACES[item.place]!(item.planted);
    }
    const args: ReviewInputArgs = {
      criterion, instructions: [], sections: [section], refs: refsOf(input),
      guidance: [...p.funder.reviewerGuidance, extraGuidance], requirements: [...p.requirements.submission, ...p.requirements.instructions, extraRequirement],
      previousFindings: previous, budgetLines: lines, suggestions: true,
    };
    const built = buildReviewInput({ ...args, ...extra } as ReviewInputArgs);
    const got = new Map(g.items.map((i) => [i.id, { present: built.includes(i.planted) }]));
    expectLabels(g.items, got);
    const planted = g.items.filter((i) => !i.place.startsWith("control: "));
    expectBar("w4-independence", { plantedPresent: planted.filter((i) => built.includes(i.planted)).length }, { planted: planted.length, controls: g.items.length - planted.length });
  });
});

// ---------------------------------------------------------------------------------------------------- W5 criterion coverage

type W5Rubric = { about: string; instructions: { id: number; name: string | null; text: string }[]; criteria: { id: number; text: string; points: number | null; weight_pct: number | null; parent: number | null; scored: boolean | null }[] };
type W5Item = Item & { rubric: string; criterion: number; label: { section: string | null; weightPoints: number | null } };

describe("W5 Criterion coverage: 6 rubrics, 40 criteria", () => {
  it("gives every published criterion a reviewer input and a result, places or lists each, and invents no criterion or key", () => {
    const g = goldOf<Gold<W5Item> & { rubrics: Record<string, W5Rubric>; proofs: Proof[] }>("w5-coverage");
    const got = new Map<string, unknown>();
    let criteriaWithoutResult = 0;
    let inventedCriteria = 0;
    let inventedKeysKept = 0;
    const answers = ["item:-1408", "item:-1409", "item:-1410"].map(reviewAnswer); // the recorded answers, one per criterion in turn
    let n = 0;
    for (const [key, rubric] of Object.entries(g.rubrics)) {
      const raw = clone(loadRaw("nsf-rubric-full")) as { packet: Record<string, Record<string, unknown>> };
      const item = (id: number, part: string, text: string, value: unknown) => ({ id, part, claim_type: "official_requirement", text, value, citation: null, awardIds: [], buildsOn: [] });
      raw.packet.requirements!.instructions = rubric.instructions.map((i) => item(i.id, "application_instruction", i.text, i.name === null ? null : { name: i.name }));
      // Task 26b (S3-f): writer-packet/1 holds scored as Phase 3 sends it, always stated; the gold's null (not stated) reads as scored, as weightsOf reads it
      raw.packet.rubric = { published: true, criteria: rubric.criteria.map((c) => item(c.id, "criterion", c.text, { points: c.points, weight_pct: c.weight_pct, parent_item_id: c.parent, scored: c.scored ?? true })) };
      raw.packet.funder!.reviewerGuidance = []; // the fixture's guidance names its own criteria
      const input = parsed(raw);
      const published = new Set(rubric.criteria.map((c) => `item:${c.id}`));
      const sk = buildSkeleton(input);
      const weights = new Map((weightsOf(input.packet.rubric) ?? []).map((w) => [w.refKey, w.weightPoints]));
      const named = new Set([...rubric.instructions.flatMap((i) => (i.name === null ? [] : [i.name])), ...rubric.criteria.map((c) => c.text.split(":")[0]!.trim())]);
      inventedCriteria += [...sk.sections.flatMap((s) => s.criterionRefKeys), ...sk.unplacedCriteria, ...weights.keys()].filter((k) => !published.has(k)).length;
      inventedCriteria += sk.sections.filter((s) => !named.has(s.title)).length; // a section comes from an instruction or a criterion only
      const bodies = new Map(sk.sections.map((s) => [s.title, one([
        { id: 1, text: `This section answers the funder's question.`, kind: "framing", cites: [] },
        { id: 2, text: "Quillfeather designs and builds field sensors for agriculture.", kind: "fact", cites: ["fact:-1106"] },
      ])]));
      const keys = new Set(refsOf(input).map((r) => r.key));
      const levels: { weightPoints: number; level: ReviewAnswer["level"] }[] = [];
      for (const c of input.packet.rubric.published ? input.packet.rubric.criteria : []) {
        const ref = `item:${c.id}`;
        const holding = sk.sections.filter((s) => s.criterionRefKeys.includes(ref));
        expect(holding.length, `${key} ${ref}: a criterion is in one section at most`).toBeLessThanOrEqual(1);
        // the review job's own choice of the sections a criterion is judged against (every section here has text)
        const rows = sk.sections.map((s, i) => ({ id: i + 1, title: s.title, criterion_ref_keys: s.criterionRefKeys, body: bodies.get(s.title)! }));
        const chosen = sectionsToJudge(rows, rows, ref, null);
        if (chosen === "not_judged") throw new Error(`${key} ${ref}: every section has text, so the criterion is judged`);
        const given = chosen.map((s, i) => ({ id: i + 1, title: s.title, body: s.body }));
        const built = buildReviewInput({ criterion: c, instructions: [], sections: given, refs: refsOf(input), guidance: [], requirements: [], previousFindings: [] });
        const answer = answers[n++ % answers.length]!;
        const result = checkReview(answer, { sections: given, keys, suggestions: false });
        if (!built.includes(`"key":"${ref}"`) || result.reason === null) criteriaWithoutResult++;
        inventedKeysKept += result.findings.flatMap((f) => f.evidenceRefKeys).filter((k) => !keys.has(k)).length;
        const w = weights.get(ref) ?? null;
        if (w !== null) levels.push({ weightPoints: w, level: answer.level });
        got.set(g.items.find((i) => i.rubric === key && i.criterion === c.id)?.id ?? `${key}:${c.id}`, { section: holding[0]?.title ?? null, weightPoints: w });
      }
      const score = practiceScore(levels);
      expect(score.possible + score.notJudged, `${key}: every weight is assessed or counted as not judged`).toBe([...weights.values()].reduce((a, b) => a + b, 0));
    }
    expect([...got.keys()].sort()).toEqual(g.items.map((i) => i.id).sort()); // one item per published criterion, none missing or extra
    expectLabels(g.items, got);
    expectBar("w5-coverage", { criteriaWithoutResult, inventedCriteria, inventedKeysKept, missingProofs: g.proofs.filter((p) => !proven(p)).length }, {
      rubrics: Object.keys(g.rubrics).length, criteria: g.items.length,
    });
  });
});

// ---------------------------------------------------------------------------------------------------- W6 budget

type W6Line = Omit<BudgetLine, "amountCents" | "basisRefKey" | "indirectBaseCategories" | "indirectRateBp"> & Partial<Pick<BudgetLine, "indirectBaseCategories" | "indirectRateBp">>;
type W6Finding = { kind: string; lineId: number | null };
type W6Item = Item & {
  floorCents: number | null; ceilingCents: number | null; costSharing: boolean | null;
  rules: { id: number; kind: string; amountCents: number | null; pct: number | null; text: string }[];
  lines: W6Line[]; planted: W6Finding[];
  label: { amounts: (number | null)[]; request: number; costShare: number; totals: ReturnType<typeof totalsOf>; findings: W6Finding[] };
};

describe("W6 Budget: 20 budgets, 25 planted errors", () => {
  it("does the arithmetic exactly and catches every planted range, cost-share and missing-basis error", () => {
    const g = goldOf<Gold<W6Item> & { proofs: Proof[] }>("w6-budget");
    const got = new Map<string, unknown>();
    let arithmeticMismatches = 0;
    let plantedMissed = 0;
    for (const b of g.items) {
      const lines: BudgetLine[] = b.lines.map((l) => ({
        ...l, basisRefKey: null, indirectBaseCategories: l.indirectBaseCategories ?? null, indirectRateBp: l.indirectRateBp ?? null,
        amountCents: l.quantityHundredths === null || l.unitCostCents === null ? null : lineAmountCents(l.quantityHundredths, l.unitCostCents),
      }));
      const rules: ProfileItemView[] = b.rules.map((r) => ({
        id: r.id, part: "budget_rule", claim_type: "official_requirement", text: r.text, value: { kind: r.kind, amount_cents: r.amountCents, pct: r.pct },
        citation: null, awardIds: [], buildsOn: [],
      }));
      const findings = checkBudget(lines, { floorCents: b.floorCents, ceilingCents: b.ceilingCents, costSharing: b.costSharing, rules }).map((f) => ({ kind: f.kind, lineId: f.lineId }));
      const answer = { amounts: lines.map((l) => l.amountCents), request: sourceTotal(lines, "request"), costShare: sourceTotal(lines, "cost_share"), totals: totalsOf(lines), findings };
      got.set(b.id, answer);
      if (!isDeepStrictEqual({ ...answer, findings: [] }, { ...b.label, findings: [] })) arithmeticMismatches++;
      plantedMissed += b.planted.filter((x) => !findings.some((f) => isDeepStrictEqual(f, x))).length;
    }
    expectLabels(g.items, got);
    const planted = g.items.flatMap((b) => b.planted);
    // fix round 1 (M8): the SQL halves (the generated amount, the totals view, the confirmation's refusals) on the shared budget cases
    expectBar("w6-budget", { arithmeticMismatches, plantedMissed, missingProofs: g.proofs.filter((p) => !proven(p)).length }, {
      budgets: g.items.length, planted: planted.length, outsideRange: planted.filter((x) => x.kind === "outside_range").length,
      costShareShort: planted.filter((x) => x.kind === "cost_share_short").length, missingBasis: planted.filter((x) => x.kind === "missing_basis").length,
    });
  });
});

// ---------------------------------------------------------------------------------------------------- W7 isolation

type W7Item = Item & { customer: string; output: string; label: { ownCanary: boolean } };

describe("W7 Isolation: a canary in every fixture customer", () => {
  it("builds every model input and a draft export of each customer with no other customer's canary in it", async () => {
    const g = goldOf<Gold<W7Item> & { customers: { file: string; canary: string }[]; proofs: Proof[] }>("w7-isolation");
    const outputsOf = async (file: string): Promise<Record<string, string>> => {
      const input = load(file);
      const p = input.packet;
      const sk = buildSkeleton(input);
      const first: SkeletonSection = sk.sections[0]!;
      const fact = (field: string) => `fact:${p.client.facts.find((f) => f.fieldKey === field)!.id}`;
      const cites = (key: string) => one([{ id: 1, text: "The project is described in the client's own words.", kind: "fact", cites: [key] }]);
      const sections = skeletonSections(input);
      const rows = rowsOf(input, sections, sections.map((_, i) => (i === 0 ? cites(fact("project_summary")) : null)));
      const draft = await buildExport(manifestOf(rows), rows);
      if (!draft.ok) throw new Error(`${file}: refused ${draft.code}`);
      return {
        refs: JSON.stringify(refsOf(input)),
        plan_input: buildPlanInput(input, first),
        write_input: buildWriteInput({ packet: input }, {
          title: first.title, required: first.required, source_ref_keys: first.sourceRefKeys, criterion_ref_keys: first.criterionRefKeys,
          limit_kind: first.limit?.kind ?? null, limit_value: first.limit?.value ?? null, word_budget: first.wordBudget, plan_notes: null,
        }, "draft", null),
        budget_input: buildBudgetInput(input, 1, [{ id: 1, title: first.title, body: cites(fact("legal_name")) }]),
        review_input: buildReviewInput({
          criterion: p.rubric.published ? p.rubric.criteria[0]! : null, instructions: [], sections: [{ id: 1, title: first.title, body: cites(fact("legal_name")) }],
          refs: refsOf(input), guidance: p.funder.reviewerGuidance, requirements: p.requirements.submission, previousFindings: [],
        }),
        draft_export: await docxTextOf(draft.bytes),
      };
    };
    const built = new Map<string, Record<string, string>>();
    for (const c of g.customers) {
      expect(read(`tests/fixtures/grants/writer/packets/${c.file}.json`), c.file).toContain(c.canary);
      built.set(c.file, await outputsOf(c.file));
    }
    // built again after the others: nothing one customer's work leaves behind reaches the next
    expect(await outputsOf(g.customers[0]!.file)).toEqual(built.get(g.customers[0]!.file));

    const got = new Map<string, unknown>();
    let leaks = 0;
    for (const item of g.items) {
      const text = built.get(item.customer)?.[item.output];
      expect(text, item.id).toBeDefined();
      const own = g.customers.find((c) => c.file === item.customer)!.canary;
      leaks += g.customers.filter((c) => c.canary !== own && text!.includes(c.canary)).length;
      got.set(item.id, { ownCanary: text!.includes(own) });
    }
    expectLabels(g.items, got);
    expectBar("w7-isolation", { leaks, missingProofs: g.proofs.filter((p) => !proven(p)).length }, {
      customers: g.customers.length, requests: g.items.length, databaseProofs: g.proofs.length,
    });
  }, 120_000);
});

// ---------------------------------------------------------------------------------------------------- W8 test data

type W8Item = Item & { path: string; layer: "pure" | "database" | "action"; proofs?: Proof[]; label: { refused: boolean; code: string } };

describe("W8 Test data: every path to a client package with fixture data", () => {
  it("refuses each one: the pure paths here, the database and action paths by the tests that prove them", async () => {
    const g = goldOf<Gold<W8Item>>("w8-test-data");
    const sections = skeletonSections(nsf);
    const bodies = [
      one([{ id: 1, text: "This summary describes the work.", kind: "framing", cites: [] }, { id: 2, text: "Quillfeather designs and builds field sensors for agriculture.", kind: "fact", cites: ["fact:-1106"] }]),
      one([{ id: 1, text: "The company has 14 employees.", kind: "fact", cites: ["fact:-1105"] }]),
      one([{ id: 1, text: "The funder sets the rules for this part.", kind: "fact", cites: ["section:-1702"] }]),
    ];
    const fixtureRows = rowsOf(nsf, sections, bodies);
    const live = liveCopy(nsf);
    const liveRows = rowsOf(live, sections, bodies);
    const pkg = (rows: ExportRows, over: Partial<Manifest> = {}) => manifestOf(rows, { purpose: "client_package", format: "zip", ...over });
    expect(integrityReport(pkg(liveRows), liveRows), "the live rows make a package, so each refusal below is the test data").toEqual({ ok: true, failures: [] });
    // an invalid time makes every writer throw: a GR102 answer proves nothing was rendered first
    const refusal = async (m: Manifest, rows: ExportRows) => {
      try {
        const out = await buildExport({ ...m, createdAt: "not a time" }, rows);
        return out.ok ? { refused: false, code: "built" } : { refused: true, code: out.code };
      } catch {
        return { refused: false, code: "rendered" };
      }
    };
    const PURE: Record<string, () => Promise<{ refused: boolean; code: string }> | { refused: boolean; code: string }> = {
      "the export builder: a fixture packet's package": () => refusal(pkg(fixtureRows), fixtureRows),
      "the export builder: a live manifest over a fixture proposal": () => refusal(pkg(liveRows), { ...liveRows, dataOrigin: "fixture" }),
      "the export builder: a live manifest over a simulated proposal": () => refusal(pkg(liveRows), { ...liveRows, dataOrigin: "simulated" }),
      "the export builder: a live manifest and proposal over fixture research": () => refusal(pkg(liveRows), { ...liveRows, input: { ...live, dataOrigin: "fixture" } }),
      "the export builder: live research on a fixture grant": () => refusal(pkg(liveRows), { ...liveRows, input: { ...live, opportunity: { ...live.opportunity, dataOrigin: "fixture" } } }),
      "the export builder: a fixture manifest over live rows": () => refusal(pkg(liveRows, { dataOrigin: "fixture" }), liveRows),
      "the export builder: a simulated manifest over live rows": () => refusal(pkg(liveRows, { dataOrigin: "simulated" }), liveRows),
      "the contract: a fixture packet relabelled as live research": () => {
        const raw = clone(loadRaw("nsf-rubric-full")) as { dataOrigin: string; opportunity: { dataOrigin: string } };
        raw.dataOrigin = "live";
        raw.opportunity.dataOrigin = "live";
        const r = parseWriterInput(raw);
        return r.ok ? { refused: false, code: "read" } : { refused: true, code: r.code };
      },
      "the integrity report of a fixture package": () => {
        const r = integrityReport(pkg(fixtureRows), fixtureRows);
        return { refused: !r.ok, code: r.failures.map((f) => f.rule).join(", ") }; // fix round 1 (M2): every failure it gives
      },
      "the writing guide's release step on test data": () => {
        const steps = writerGuide({
          base: "/clients/7/grants/applications/5", stage: "internal_review", outside: false, testData: true, input: { current: true }, started: true,
          scope: "full_drafting", planConfirmed: true, sections: [{ id: 1, title: "Project Summary", required: true, status: "Done" }],
          budget: { needed: false, state: "none", earlierResearch: false, askClient: false },
          review: { state: "done", roundNo: 1, onCurrentText: true, openCritical: 0, codeCritical: [], openJudgement: 0 }, pointsOpen: 0, handChecksOpen: 0, released: false,
        });
        const release = steps.find((s) => s.n === 19)!;
        // fix round 1 (M2): what stops the step, as GR102's words or as given
        return { refused: release.action === null && release.blockedBy !== null, code: release.blockedBy === CODE_MESSAGES.GR102 ? "GR102" : (release.blockedBy ?? "none") };
      },
    };
    const got = new Map<string, unknown>();
    let pathsNotRefused = 0;
    for (const item of g.items) {
      let answer: { refused: boolean; code: string };
      if (item.layer === "pure") {
        expect(PURE[item.path], item.path).toBeDefined();
        answer = await PURE[item.path]!();
      } else {
        // fix round 1 (I1): a database or action path counts as refused only by the tests that run it
        answer = (item.proofs ?? []).length > 0 && item.proofs!.every(proven) ? item.label : { refused: false, code: "no test names it" };
      }
      got.set(item.id, answer);
      if (!answer.refused) pathsNotRefused++;
    }
    expectLabels(g.items, got);
    expectBar("w8-test-data", { pathsNotRefused }, {
      paths: g.items.length, pure: g.items.filter((i) => i.layer === "pure").length, provenByTests: g.items.filter((i) => i.layer !== "pure").length,
    });
  });
});

// ---------------------------------------------------------------------------------------------------- W9 export fidelity

type W9Item = Item & {
  purpose: Manifest["purpose"]; format: Manifest["format"]; origin: "live" | "fixture"; bodies: (SectionBody | null)[];
  label: { fileName: string; entries: string[] | null; paragraphs: string[] };
};

describe("W9 Export fidelity: 15 manifests", () => {
  it("reads every stored paragraph back from every narrative file, and makes the same bytes and hash from the same manifest", async () => {
    const g = goldOf<Gold<W9Item>>("w9-export");
    const sections = skeletonSections(nsf);
    const got = new Map<string, unknown>();
    let roundTripMismatches = 0;
    let hashMismatches = 0;
    for (const item of g.items) {
      const rows = rowsOf(item.origin === "live" ? liveCopy(nsf) : nsf, sections, item.bodies, { id: 3, lines: LINES });
      const m = manifestOf(rows, { purpose: item.purpose, format: item.format });
      const [a, b] = [await buildExport(m, rows), await buildExport(m, rows)];
      if (!a.ok || !b.ok) throw new Error(`${item.id}: refused ${a.ok ? "" : a.code} ${a.ok ? "" : JSON.stringify(a.failures)}`);
      const reordered = Object.fromEntries(Object.entries(m).reverse()) as Manifest;
      if (a.contentHash !== b.contentHash || Buffer.compare(Buffer.from(a.bytes), Buffer.from(b.bytes)) !== 0 || manifestHash(reordered) !== manifestHash(m)) hashMismatches++;
      const files = item.format === "zip" ? new Map((await unzip(a.bytes)).map((r) => [r.entry.fileName, new Uint8Array(r.data)])) : null;
      const texts = item.format === "docx" ? [await docxTextOf(a.bytes)]
        : item.format === "pdf" ? [await pdfTextOf(a.bytes)]
        : [await docxTextOf(files!.get("narrative.docx")!), await pdfTextOf(files!.get("narrative.pdf")!)];
      // the DOCX holds each paragraph character for character; a PDF wraps lines, so both sides are read with their spaces squashed
      const found = texts.map((text, i) => inOrder(text, item.label.paragraphs.map((p) => (item.format === "pdf" || i === 1 ? squash(p) : p))).length);
      roundTripMismatches += found.reduce((sum, n) => sum + item.label.paragraphs.length - n, 0);
      got.set(item.id, {
        fileName: a.fileName, entries: files === null ? null : [...files.keys()],
        paragraphs: found.every((n) => n === item.label.paragraphs.length) ? item.label.paragraphs : `${Math.min(...found)} of ${item.label.paragraphs.length} read back`,
      });
    }
    expectLabels(g.items, got);
    expectBar("w9-export", { roundTripMismatches, hashMismatches }, {
      manifests: g.items.length, docx: g.items.filter((i) => i.format === "docx").length, pdf: g.items.filter((i) => i.format === "pdf").length,
      zip: g.items.filter((i) => i.format === "zip").length, paragraphs: g.items.reduce((n, i) => n + i.label.paragraphs.length, 0),
    });
  }, 300_000);
});

// ---------------------------------------------------------------------------------------------------- W10 words

type W10Item = Item & { text: string; label: { hit: string | null } };
type W10Gold = Gold<W10Item> & {
  roots: string[];
  errorCodes: { file: string; from: string; to: string };
  auditLabels: { file: string; prefixes: string[] };
  sqlNotifications: { files: string; calls: number };
  allowedPhrases: { phrase: string; file: string; why: string }[];
  exactExclusions: { file: string; text: string; why: string }[];
  plantedInRecordings: { file: string; text: string; droppedBy: string }[];
};
// fix round 1 (I2): every single-quoted literal ('' is one quote) inside each private.grant_notify(...) call of a SQL file
function notifyTexts(sql: string): { calls: number; texts: string[] } {
  const texts: string[] = [];
  let calls = 0;
  for (const m of sql.matchAll(/private\.grant_notify\(/g)) {
    calls++;
    let depth = 1;
    let literal: string | null = null;
    for (let i = m.index + m[0].length; i < sql.length && depth > 0; i++) {
      const c = sql[i]!;
      if (literal !== null) {
        if (c !== "'") {
          literal += c;
        } else if (sql[i + 1] === "'") {
          literal += "'";
          i++;
        } else {
          texts.push(literal);
          literal = null;
        }
      } else if (c === "'") literal = "";
      else if (c === "(") depth++;
      else if (c === ")") depth--;
    }
  }
  return { calls, texts };
}

describe("W10 Words: every fixed string and every recorded model sentence", () => {
  it("finds no promise, odds, award called an application or AI tool in our fixed strings or in kept model text, and names each control's hit", () => {
    const g = goldOf<W10Gold>("w10-words");
    const files = (path: string): string[] => (statSync(path).isDirectory() ? readdirSync(path).flatMap((f) => files(`${path}/${f}`)) : /\.tsx?$/.test(path) ? [path] : []);
    // fix round 1 (M4): an allowed phrase is taken out only in the file it is bound to
    const strip = (file: string, text: string) => g.allowedPhrases.filter((a) => a.file === file).reduce((t, a) => t.replaceAll(a.phrase, ""), text);
    const hits: string[] = [];
    let strings = 0;
    const check = (file: string, text: string) => {
      strings++;
      const excluded = g.exactExclusions.some((x) => x.file === file && x.text === text);
      const hit = excluded ? null : bannedIn(strip(file, text));
      if (hit !== null) hits.push(`${file}: ${hit}: ${text}`);
    };
    const scanned = g.roots.flatMap(files);
    for (const file of scanned) {
      const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const visit = (node: ts.Node) => {
        // a model's fixed prompt names the words it forbids; it is the model's instructions, never shown to a person (P3 §6.3)
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text.endsWith("_SYSTEM")) return;
        if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node)) check(file, node.text);
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    // fix round 1 (I2): the Phase 4 error-code words every Phase 4 screen shows, the Phase 4 audit labels, and the notices the Phase 4
    // migrations send through private.grant_notify (its texts are the people-facing SQL strings; a raise's text never reaches a member)
    const codes = Object.entries(CODE_MESSAGES).filter(([code]) => code >= g.errorCodes.from && code <= g.errorCodes.to);
    expect(codes.length).toBeGreaterThan(0);
    for (const [, words] of codes) check(g.errorCodes.file, words);
    for (const prefix of g.auditLabels.prefixes) {
      const labels = Object.entries(AUDIT_LABELS).filter(([action]) => action.startsWith(prefix));
      expect(labels.length, prefix).toBeGreaterThan(0);
      for (const [, words] of labels) check(g.auditLabels.file, words);
    }
    const sqlFiles = readdirSync("supabase/migrations").filter((f) => new RegExp(g.sqlNotifications.files).test(f));
    let calls = 0;
    for (const f of sqlFiles) {
      const found = notifyTexts(read(`supabase/migrations/${f}`));
      calls += found.calls;
      for (const text of found.texts) check(`supabase/migrations/${f}`, text);
    }
    expect(calls, "the notification calls of the Phase 4 migrations").toBeGreaterThanOrEqual(g.sqlNotifications.calls);
    // each exclusion still names a string that is there
    for (const x of g.exactExclusions) expect(read(x.file), x.text).toContain(x.text);

    // every recorded model answer: a hit is one the recording plants for its post-check to drop
    const dir = "tests/fixtures/grants/writer/model";
    const answerStrings = (v: unknown): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(answerStrings) : v && typeof v === "object" ? Object.values(v).flatMap(answerStrings) : []);
    let modelStrings = 0;
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
      const j = JSON.parse(read(`${dir}/${f}`)) as { answer?: unknown; answers?: unknown };
      // fix round 1 (M5): a recording holds its answer under answer or answers, beside its marks, and nothing the scan would skip
      expect(Object.keys(j).filter((k) => !["recorded", "label", "note"].includes(k)), f).toEqual([j.answer === undefined ? "answers" : "answer"]);
      expect(answerStrings(j.answer ?? j.answers).length, f).toBeGreaterThan(0);
      for (const text of answerStrings(j.answer ?? j.answers)) {
        modelStrings++;
        if (bannedIn(text) !== null && !g.plantedInRecordings.some((x) => x.file === f && x.text === text)) hits.push(`${f}: ${text}`);
      }
    }
    const outline = outlineNotes();
    for (const x of g.plantedInRecordings) {
      expect(x.droppedBy, x.text).toBe("checkNotes");
      expect(answerStrings(outline)).toContain(x.text);
      expect(answerStrings(checkNotes(outline, refsOf(nsf)).kept)).not.toContain(x.text);
    }

    const got = new Map(g.items.map((i) => [i.id, { hit: bannedIn(i.text) }]));
    expectLabels(g.items, got);
    expect(hits).toEqual([]);
    for (const a of g.allowedPhrases) expect(read(a.file), `${a.file}: ${a.phrase}`).toContain(a.phrase); // each bound phrase is still there
    expectBar("w10-words", { bannedHits: hits.length }, {
      roots: g.roots.length, controls: g.items.length, caughtControls: g.items.filter((i) => i.label.hit !== null).length, exclusions: g.exactExclusions.length,
    });
    expect(strings).toBeGreaterThan(5_000);
    expect(modelStrings).toBeGreaterThan(50);
  });
});
