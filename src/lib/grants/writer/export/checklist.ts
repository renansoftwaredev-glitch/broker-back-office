// Grant writer Phase 4 Task 21 (spec §15.3, §15.4, §16.4; ruling T20-c): the client package's checklist, marked "Internal: do not submit".
// It opens with "What to check before you approve": every plan sentence with its section, every figure the narrative states with its
// source, the budget totals and the AI-use disclosure in the funder's own words. Then what to check before submitting: the deadline with its
// time and zone and the source's words, each attachment, each registration with its finding, each limit with its count, each "Check by
// hand" item, the professional review or waiver, and the two fixed lines. exportFormat maps the funder's format rules onto the PDF: a value
// it cannot apply becomes a hand check and the default format stands. Pure.
import { DOC_KIND_LABELS } from "@/lib/grants/documents";
import { fold } from "@/lib/grants/research/split";
import { zonedWords } from "@/lib/grants/time";
import { formatMoney } from "@/lib/money";
import { sourceTotal } from "../budget/lines";
import type { WriterInputV1 } from "../contract/packet-v1";
import { namesOf } from "../contract/refs";
import { counts } from "../draft/counts";
import { readNumbers } from "../draft/numbers";
import type { DocBlock } from "./docx";
import { sourceLines, sourcesOf } from "./evidence-index";
import type { ExportRows, ExportSection } from "./manifest";

export const OPENING = "What to check before you approve";
export const FUNDER_DECIDES = "The funder decides. You review, sign and submit the application.";
export const SUBMISSION_LINE = "The client reviews, signs and submits. We never submit or certify for them.";
export const DEFAULT_FORMAT = { fontSizePt: 12, marginPt: 72 }; // global constraints: Times 12 pt, 1-inch margins
export type HandCheck = { key: string; words: string };

const POINTS = new Set(["pt", "pts", "point", "points"]);
const INCHES = new Set(["in", "inch", "inches"]);
// pdf.ts's bounds: 6 to 36 pt type, margins from half an inch to two inches
const BOUNDS = { fontSizePt: [6, 36], marginPt: [36, 144] } as const;
const day = (iso: string) => iso.slice(0, 10);
const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${n === 1 ? word.replace(/s$/, "") : word}`;

/**
 * Ruling T20-c: the PDF format the funder's format rules set. A rule sets the margin when its unit is inches or its words name a margin,
 * else the type size, in points; a missing number, a zero, an unknown unit, a value outside pdf.ts's bounds, or a second rule for a setting
 * already set leaves the default and becomes a hand check.
 */
export function exportFormat(input: WriterInputV1): { format: { fontSizePt: number; marginPt: number }; handChecks: HandCheck[] } {
  const format = { ...DEFAULT_FORMAT };
  const set = new Set<keyof typeof format>();
  const handChecks: HandCheck[] = [];
  for (const r of input.packet.requirements.submission) {
    const v = r.value;
    if (v.kind !== "format") continue;
    const unit = fold(v.unit ?? "");
    const key = INCHES.has(unit) || /margin/i.test(`${v.name ?? ""} ${r.text}`) ? "marginPt" : "fontSizePt";
    const pt = v.number === null ? NaN : INCHES.has(unit) ? v.number * 72 : POINTS.has(unit) ? v.number : NaN;
    const [low, high] = BOUNDS[key];
    if (pt >= low && pt <= high && !set.has(key)) {
      format[key] = pt;
      set.add(key);
    } else handChecks.push({ key: `format:item:${r.id}`, words: `Check by hand that the files follow this format rule of the funder: "${r.text}"` });
  }
  return { format, handChecks };
}

/** The export's own hand checks, for the checklist and the release's hand-check sign-off: each format rule it cannot apply, and each page
 *  limit, whose count in our PDF is an estimate of the funder's form (spec §15.3). */
export function exportHandChecks(input: WriterInputV1, sections: ExportSection[]): HandCheck[] {
  return [
    ...exportFormat(input).handChecks,
    ...sections.flatMap((s) => (s.limit?.kind !== "pages" ? [] : [{
      key: `pages:${s.id}`, words: `Check the page count of "${s.title}" in the funder's own form. The funder's limit is ${plural(s.limit.value, "pages")}.`,
    }])),
  ];
}

/** Spec §15.4. `pages`: each page-limited section's page count in our PDF, by section id (buildExport measures it). */
export function checklistBlocks(input: WriterInputV1, rows: ExportRows, pages: Record<number, number> = {}): DocBlock[] {
  const p = input.packet;
  const o = input.opportunity;
  const sources = sourcesOf(rows);
  const names = namesOf(input);
  const para = (text: string): DocBlock => ({ kind: "paragraph", text });
  const h2 = (text: string): DocBlock => ({ kind: "heading", level: 2, text });
  const versionOf = (s: ExportSection) => rows.versions.find((v) => v.sectionId === s.id);
  const sentences = rows.sections.flatMap((s) => (versionOf(s)?.body.paragraphs ?? []).flatMap((x) => x.sentences.map((sentence) => ({ title: s.title, sentence }))));
  const plans = sentences.filter(({ sentence }) => sentence.kind === "plan");
  const figures = sentences.flatMap(({ title, sentence }) => {
    const nums = sentence.kind === "fact" || sentence.kind === "plan" ? readNumbers(sentence.text, names, false).nums : [];
    return nums.length === 0 ? [] : [para(`${title}: ${sentence.text}`),
      para(`Figures: ${nums.map((n) => n.written).join(", ")}. Source: ${sentence.cites.flatMap((key) => sourceLines(sources, key)).join("; ") || "none cited"}`)];
  });
  const lines = rows.budget?.lines ?? [];
  const [request, share] = [sourceTotal(lines, "request"), sourceTotal(lines, "cost_share")];
  const ai = p.aiUse;
  const disclosure = ai.rule === "disclosure_required" || ai.rule === "disclosure_encouraged"
    ? [h2("AI-use disclosure"), para(`The funder ${ai.rule === "disclosure_required" ? "requires" : "encourages"} a disclosure of AI use${ai.citation ? `: "${ai.citation.quote}"` : "."}` +
        (ai.disclosureText === null ? " The funder gives no wording for it." : ` The wording to use: "${ai.disclosureText}"`))]
    : [];

  // F2: the grant record gives the time and zone, the research the funder's own words
  const at = o.closeTimeBasis === "unknown" ? null : o.closeAt;
  const said = p.requirements.deadline.text ?? o.closeDateText;
  const deadline = (at === null ? "Deadline: time unknown." : `Deadline: ${zonedWords(new Date(at), o.closeTz ?? "UTC")}${o.closeTz === null ? ", time zone unknown" : ` (${o.closeTz})`}.`) +
    (said === null ? " The source gives no closing date or time." : ` The source says: "${said}"`);

  const attachments = p.requirements.submission.flatMap((r) => {
    const v = r.value;
    if (v.kind !== "attachment") return [];
    const name = v.name ?? r.text;
    if (v.doc_kind === null) return [para(`${name}: the funder does not say what kind of document it is. Check by hand that the client has it.`)];
    const label = DOC_KIND_LABELS[v.doc_kind].toLowerCase();
    const inHand = rows.documents.some((d) => d.kind === v.doc_kind && d.textStatus === "read" && (d.validUntil === null || d.validUntil >= rows.today));
    return [para(`${name}: ${inHand ? "a" : "no"} current ${label} document is in the workspace.`)];
  });
  const OUTCOME = { met: "met", not_met: "not met", unknown: "not known" } as const;
  const registrations = [
    ...p.requirements.rules.filter((r) => r.kind === "registration").map((r) => {
      const found = p.eligibility.findings.filter((f) => f.requirementId === r.id);
      return para(`${r.text} Eligibility check: ${found.length === 0 ? "no finding." : found.map((f) => `${OUTCOME[f.outcome]}, ${f.text}`).join(" ")}`);
    }),
    ...p.requirements.submission.flatMap((r) => (r.value.kind === "registration" ? [para(`${r.value.name || r.text}: confirm the client holds it.`)] : [])),
  ];
  const limits = rows.sections.flatMap((s) => {
    const v = versionOf(s);
    if (s.limit === null || !v) return [];
    if (s.limit.kind === "pages")
      return [para(s.id in pages ? `${s.title}: ${pages[s.id]} of ${plural(s.limit.value, "pages")} in our PDF.` : `${s.title}: the funder's limit is ${plural(s.limit.value, "pages")}.`)];
    return [para(`${s.title}: ${counts(v.body)[s.limit.kind].toLocaleString("en-US")} of ${plural(s.limit.value, s.limit.kind)}.`)];
  });
  // one line per key: the proposal's list may already hold the export's own checks (the release's sign-off covers both)
  const checks = [...new Map([...rows.handChecks, ...exportHandChecks(input, rows.sections)].map((c) => [c.key, c])).values()].map((c) => {
    const done = rows.signoffs.find((s) => s.kind === "hand_checks_done" && s.covers.includes(c.key));
    return para(done ? `Checked by ${done.personName}, ${day(done.recordedAt)}: ${c.words}` : `To check: ${c.words}`);
  });
  const professional = rows.signoffs.flatMap((s) =>
    s.kind === "professional_reviewed" ? [para(`Reviewed by a grant professional: ${s.personName}, ${s.personRole}, ${day(s.recordedAt)}.`)]
    : s.kind === "professional_waived" ? [para(`Not reviewed by a grant professional. ${s.personName}, ${s.personRole}, waived the review on ${day(s.recordedAt)}.`)]
    : []);

  return [
    { kind: "heading", level: 1, text: OPENING },
    h2("What the application says you will do"),
    ...(plans.length > 0 ? plans.map(({ title, sentence }) => para(`${title}: ${sentence.text}`)) : [para("The narrative states no plans.")]),
    h2("Figures and their sources"),
    ...(figures.length > 0 ? figures : [para("The narrative states no figures.")]),
    h2("Budget totals"),
    para(rows.budget === null ? "This application has no budget."
      : `Requested from the funder: ${formatMoney(request)}. Cost share: ${formatMoney(share)}. Total: ${formatMoney(request + share)}.`),
    ...disclosure,
    { kind: "heading", level: 1, text: "Before you submit" },
    h2("Deadline"),
    para(deadline),
    ...(attachments.length > 0 ? [h2("Attachments"), ...attachments] : []),
    ...(registrations.length > 0 ? [h2("Registrations"), ...registrations] : []),
    ...(limits.length > 0 ? [h2("Limits"), ...limits] : []),
    ...(checks.length > 0 ? [h2("Check by hand"), ...checks] : []),
    h2("Professional review"),
    ...(professional.length > 0 ? professional : [para("No grant professional's review or waiver is recorded.")]),
    para(FUNDER_DECIDES),
    para(SUBMISSION_LINE),
  ];
}
