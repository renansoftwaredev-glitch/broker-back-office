// Grant writer Phase 4 Task 21 (spec §14 layer 3; rulings T17-b, T14-a): the check before every export, over the rows its manifest names.
// The manifest and the rows agree (input, budget, sign-offs, data origin, renderer, each version one of the plan's sections), every stored
// body still has its stored hash (the renderer reads stored versions only), and the applicant's legal name is confirmed (contract §3); then
// the research is current, the manifest's budget is the proposal's current one (none only when it has none), each included version is its
// section's current one on the manifest's research, every required section has text,
// and the staff-mode checkDraft re-run over every included version (review_suggestion versions too, with the current budget's lines, as the
// editor runs it) plus the version's stored flags, the gaps, the limits and banned words in titles; for a PDF or a package, every character
// the standard fonts print. A client package passes only with no failure. An internal draft is refused only when it could not show the
// stored text faithfully or our words hold a banned word (BLOCKING_DRAFTS, ruling T21-a); everything else is listed for staff, as spec §14
// lists flags, gaps and limits, and buildExport hands the list back with the file. Page limits are measured on the PDF, so buildExport adds
// them. Pure.
import { canonicalJson } from "@/lib/grants/research/cache-key";
import { sha256Hex } from "@/lib/grants/research/split";
import { budgetCheckOf } from "../budget/reconcile";
import { namesOf, quoteLimitsOf, refsOf } from "../contract/refs";
import type { SectionBody } from "../draft/body";
import { checkDraft } from "../draft/check";
import { counts } from "../draft/counts";
import { bannedIn } from "../draft/words";
import { budgetBlocks } from "./budget-table";
import { checklistBlocks } from "./checklist";
import type { DocBlock } from "./docx";
import { evidenceIndexBlocks, sourceLines, sourcesOf } from "./evidence-index";
import { type ExportRows, type ExportVersion, isTestData, legalNameOf, type Manifest, RENDERER_VERSION } from "./manifest";
import { researchChangedWords } from "../guide/words";
import { unprintable } from "./pdf";

export type IntegrityFailure = { rule: string; sectionId?: number; sentenceId?: number; detail: string };

/** The twin of grant_section_versions.body_hash: sha-256 of the body's canonical JSON (private.grant_json_canonical). */
export const bodyHashOf = (body: SectionBody): string => sha256Hex(canonicalJson(body));

/** What an internal draft cannot be made with (ruling T21-a): the rows are not the manifest's, the text is not the stored text, a PDF cannot
 *  print it, or our own words hold a banned word (spec §15.5); a funder's quoted words are not ours (T21-b). */
export const BLOCKING_DRAFTS: ReadonlySet<string> = new Set([
  "renderer", "proposal_mismatch", "input_mismatch", "budget_mismatch", "signoff_mismatch", "origin_mismatch", "version_unknown", "text_changed",
  "applicant_unknown", "unprintable", "banned_word",
]);

/** "→ (U+2192), 中 (U+4E2D)": each character with its code point (ruling T20-b). */
export const codePoints = (chars: string[]) => chars.map((c) => `${c} (U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")})`).join(", ");
/** A failure in words, led by its section's title when its words do not name it already (Task 22; Task 23 shares it with the release). */
export const failureWords = (titles: Map<number, string>, f: IntegrityFailure) => {
  const title = f.sectionId === undefined ? undefined : titles.get(f.sectionId);
  return title && !f.detail.includes(`"${title}"`) ? `"${title}": ${f.detail}` : f.detail;
};
export const textsOf = (blocks: DocBlock[]) => blocks.flatMap((b) => (b.kind === "table" ? [...b.header, ...b.rows.flat()] : [b.text]));
const sentencesOf = (v: ExportVersion) => v.body.paragraphs.flatMap((p) => p.sentences);

export function integrityReport(m: Manifest, rows: ExportRows): { ok: boolean; failures: IntegrityFailure[] } {
  const failures: IntegrityFailure[] = [];
  const add = (rule: string, detail: string, at: { sectionId?: number; sentenceId?: number } = {}) => failures.push({ rule, ...at, detail });
  const input = rows.input;

  if (m.rendererVersion !== RENDERER_VERSION) add("renderer", "This export was made by another version of the renderer.");
  if (m.proposalId !== rows.proposalId) add("proposal_mismatch", "The export is not of this proposal.");
  if (m.inputId !== rows.inputId) add("input_mismatch", "The export names other research than the proposal's.");
  if (m.budgetId !== (rows.budget?.id ?? null)) add("budget_mismatch", "The export names another budget than the one loaded for it.");
  if (m.budgetId !== rows.currentBudgetId)
    add("budget_not_current", m.budgetId === null ? "The export holds no budget, and the proposal has one." : "The export holds a budget that is not the proposal's current one.");
  const signed = new Set(rows.signoffs.map((s) => s.id));
  if (m.signoffIds.some((id) => !signed.has(id)) || rows.signoffs.some((s) => !m.signoffIds.includes(s.id)))
    add("signoff_mismatch", "The sign-offs the export names are not the ones loaded for it.");
  if (m.dataOrigin !== rows.dataOrigin) add("origin_mismatch", "The export's data origin is not the proposal's.");
  if (m.purpose === "client_package" && isTestData(m, rows)) add("test_data", "Test data cannot be released to the client or exported as a client package.");
  if (legalNameOf(input) === null) add("applicant_unknown", "The applicant's legal name is not a confirmed fact yet. Confirm it on the client's profile.");
  if (!rows.inputCurrent) add("input_stale", researchChangedWords(rows.stage));

  // each named version is one stored version of one section of the plan, and the rows hold no other
  const sectionIds = new Set(rows.sections.map((s) => s.id));
  const named = new Set(m.versionIds);
  const bySection = new Map<number, ExportVersion>();
  for (const v of rows.versions) {
    if (named.has(v.id) && sectionIds.has(v.sectionId) && !bySection.has(v.sectionId)) bySection.set(v.sectionId, v);
    else add("version_unknown", `Version ${v.id} is not a version this export names, or not the only one of its section.`);
  }
  for (const id of named) if (!rows.versions.some((v) => v.id === id)) add("version_unknown", `Version ${id} is not stored.`);

  const refs = refsOf(input);
  const lines = rows.budget?.lines ?? [];
  const ctx = {
    mode: "staff" as const, names: namesOf(input), maxQuoteWords: quoteLimitsOf(input),
    ...budgetCheckOf(lines.map((l) => ({ id: l.id, period: l.period, category: l.category, funding_source: l.fundingSource, amount_cents: l.amountCents }))),
  };
  for (const s of rows.sections) {
    const title = `"${s.title}"`;
    const v = bySection.get(s.id);
    const banned = bannedIn(s.title);
    if (banned !== null) add("banned_word", `${title}: the title holds words no export may hold: ${banned}.`, { sectionId: s.id });
    if ((v?.id ?? null) !== s.currentVersionId) add("version_not_current", `${title}: the export does not hold the section's current text.`, { sectionId: s.id });
    if (!v || v.body.paragraphs.length === 0) {
      if (s.required) add("section_missing", `${title} is required and has no text.`, { sectionId: s.id });
      continue;
    }
    if (v.inputId !== m.inputId) add("version_other_input", `${title} is written on earlier research. Take the new research into it.`, { sectionId: s.id });
    if (bodyHashOf(v.body) !== v.bodyHash) add("text_changed", `${title}: the stored text no longer matches its record.`, { sectionId: s.id });
    const seen = new Set<string>();
    for (const f of [...checkDraft(v.body, refs, ctx).flags, ...v.flags]) {
      if (seen.has(`${f.sentenceId}|${f.rule}`)) continue;
      seen.add(`${f.sentenceId}|${f.rule}`);
      add(f.rule, f.detail, { sectionId: s.id, sentenceId: f.sentenceId });
    }
    for (const x of sentencesOf(v)) if (x.kind === "gap") add("gap", `In ${title}: ${x.text}`, { sectionId: s.id, sentenceId: x.id });
    if (s.limit !== null && s.limit.kind !== "pages") {
      const n = counts(v.body)[s.limit.kind];
      if (n > s.limit.value)
        add("limit", `${title} has ${n.toLocaleString("en-US")} ${s.limit.kind}; the funder's limit is ${s.limit.value.toLocaleString("en-US")}.`, { sectionId: s.id });
    }
  }

  // spec §14: the standard fonts print Windows-1252 only. Each sentence names its own characters; the rest of the files' text is one line.
  if (m.format !== "docx") {
    const listed = new Set<string>();
    for (const [sectionId, v] of bySection)
      for (const x of sentencesOf(v)) {
        const chars = unprintable(x.text);
        chars.forEach((c) => listed.add(c));
        if (chars.length > 0) add("unprintable", codePoints(chars), { sectionId, sentenceId: x.id });
      }
    const o = input.opportunity;
    const sources = sourcesOf(rows);
    const rest = [o.title, o.funderName ?? "", o.opportunityNumber ?? "", legalNameOf(input) ?? "", ...rows.sections.map((s) => s.title),
      ...(m.format === "zip"
        ? textsOf([...checklistBlocks(input, rows), ...evidenceIndexBlocks(rows), ...budgetBlocks(rows)])
        : [...bySection.values()].flatMap((v) => sentencesOf(v).flatMap((x) => x.cites.flatMap((key) => sourceLines(sources, key)))))];
    const more = unprintable(rest.join("\n")).filter((c) => !listed.has(c));
    if (more.length > 0) add("unprintable", `Elsewhere in the files: ${codePoints(more)}`);
  }

  const ok = m.purpose === "client_package" ? failures.length === 0 : !failures.some((f) => BLOCKING_DRAFTS.has(f.rule));
  return { ok, failures };
}
