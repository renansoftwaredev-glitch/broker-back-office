// Grant writer Phase 4 Task 21 (spec §15.1, §15.3, §6.3; global constraints "Watermarks"): the files an export is. An internal draft is the
// narrative as one DOCX or PDF, marked "Draft, not for submission" on every page, each sentence followed by its source markers and the
// sources listed at the end, a paragraph holding a gap highlighted whole. A client package is a ZIP of the narrative (DOCX and PDF, no
// marks), the budget with its justification (DOCX and PDF), the checklist and the evidence index (PDF, each page marked "Internal: do not
// submit") and README.txt; it is refused with GR102 on test data before anything is rendered, and with GR111 while its integrity report or
// a page limit fails (GR104 when page or word limits are all that fail, ruling T21-d). A draft's listed failures (ruling T21-a) come back
// with its bytes, for staff to see. Test data adds "TEST DATA. NOT FOR SUBMISSION." to every page and TEST-DATA- to the file's name. The
// narrative takes the funder's format in both files (exportFormat, ruling T21-c); the budget and internal files, whose tables have fixed
// columns, the default. Every document ends with a paragraph, so a table never sits last before the DOCX's section properties. File names
// are ASCII, transliterated from the grant's title. Same manifest and rows, same bytes, on one runtime: the bytes also rest on pako (pdf.ts),
// Node's crc32 (zip.ts) and Intl's en-US money and number formats (formatMoney, toLocaleString), each stable so far. Pure.
import { createHash } from "node:crypto";
import type { Sentence, SectionBody } from "../draft/body";
import { budgetBlocks } from "./budget-table";
import { checklistBlocks, DEFAULT_FORMAT, exportFormat, FUNDER_DECIDES, SUBMISSION_LINE } from "./checklist";
import { type DocBlock, docx } from "./docx";
import { evidenceIndexBlocks, sourceLines, sourcesOf } from "./evidence-index";
import { BLOCKING_DRAFTS, codePoints, type IntegrityFailure, integrityReport } from "./integrity";
import { type ExportRows, isTestData, legalNameOf, type Manifest } from "./manifest";
import { pdf } from "./pdf";
import { zip } from "./zip";

export const DRAFT_MARK = "Draft, not for submission";
export const TEST_MARK = "TEST DATA. NOT FOR SUBMISSION.";
export const INTERNAL_MARK = "Internal: do not submit";
const TEST_PREFIX = "TEST-DATA-";
const NAME_MAX = 80;
// letters NFKD does not take apart
const LETTERS: Record<string, string> = { ß: "ss", æ: "ae", Æ: "AE", œ: "oe", Œ: "OE", ø: "o", Ø: "O", ł: "l", Ł: "L", đ: "d", Đ: "D", ð: "d", Ð: "D", þ: "th", Þ: "TH", ı: "i" };
// any other draft refusal: GR115
const DRAFT_CODES: Record<string, string> = { applicant_unknown: "GR105", unprintable: "GR116", banned_word: "GR044" };

type Refused = { ok: false; code: string; failures: IntegrityFailure[] };
type Built = { ok: true; fileName: string; bytes: Uint8Array; contentHash: string; listed: IntegrityFailure[] };
type Format = { fontSizePt: number; marginPt: number };
type Doc = { title: string; watermarks: string[]; blocks: DocBlock[]; format?: Format };

/** A title as a file name: letters without their accents, other characters as hyphens, at most 80; never empty. */
export function asciiName(title: string): string {
  const ascii = title.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\x00-\x7f]/g, (c) => LETTERS[c] ?? " ");
  return ascii.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+/, "").slice(0, NAME_MAX).replace(/-+$/, "") || "application";
}

/** A released package's name before it is a version (fix round 3, m6, m7): as private.grant_version_add names its version, by the applicant's legal name
 *  (legalNameOf), else the company's, and the grant's title, without the version's number. */
export const packageName = (legalName: string | null, company: string | null, title: string): string =>
  `${asciiName([legalName ?? company, title].filter(Boolean).join(" "))}-client-package.zip`;

const paragraph = (text: string, highlight = false): DocBlock => ({ kind: "paragraph", text, ...(highlight ? { highlight } : {}) });
const closed = (doc: Doc): Doc => (doc.blocks.at(-1)?.kind === "paragraph" ? doc : { ...doc, blocks: [...doc.blocks, paragraph("")] });
/** A section's heading and paragraphs, each sentence followed by `mark(sentence)`; with `highlight`, a paragraph holding a gap is highlighted. */
const sectionBlocks = (title: string, body: SectionBody, mark: (s: Sentence) => string = () => "", highlight = false): DocBlock[] => [
  { kind: "heading", level: 2, text: title },
  ...body.paragraphs.map((p) => paragraph(p.sentences.map((s) => s.text + mark(s)).join(" "), highlight && p.sentences.some((s) => s.kind === "gap"))),
];

/** The narrative: the grant's title, the applicant and the funder, then each section with text in the plan's order. */
function narrative(rows: ExportRows, draft: boolean): DocBlock[] {
  const o = rows.input.opportunity;
  const numbers = new Map<string, number>(); // a draft's source markers, numbered in the order the sources are first cited
  const mark = (s: Sentence) => (s.cites.length === 0 ? "" : ` [${s.cites.map((key) => numbers.get(key) ?? numbers.set(key, numbers.size + 1).get(key)!).join(", ")}]`);
  const blocks: DocBlock[] = [
    { kind: "heading", level: 1, text: o.title },
    paragraph(`Applicant: ${legalNameOf(rows.input) ?? ""}`),
    ...(o.funderName === null ? [] : [paragraph(`Funder: ${o.funderName}`)]),
    ...(o.opportunityNumber === null ? [] : [paragraph(`Opportunity number: ${o.opportunityNumber}`)]),
  ];
  for (const s of rows.sections) {
    const v = rows.versions.find((x) => x.sectionId === s.id);
    if (v && v.body.paragraphs.length > 0) blocks.push(...sectionBlocks(s.title, v.body, draft ? mark : undefined, draft));
  }
  if (draft && numbers.size > 0) {
    const sources = sourcesOf(rows);
    blocks.push({ kind: "heading", level: 2, text: "Sources" }, ...[...numbers].map(([key, n]) => paragraph(`[${n}] ${sourceLines(sources, key).join("; ")}`)));
  }
  return blocks;
}

const done = (fileName: string, bytes: Uint8Array, listed: IntegrityFailure[]): Built =>
  ({ ok: true, fileName, bytes, contentHash: createHash("sha256").update(bytes).digest("hex"), listed });
async function printed(doc: Doc, format: Format, createdAt: Date): Promise<Uint8Array | Refused> {
  const out = await pdf({ ...closed(doc), format }, createdAt);
  return out.ok ? out.bytes : { ok: false, code: "GR116", failures: [{ rule: "unprintable", detail: codePoints(out.characters) }] };
}

export async function buildExport(m: Manifest, rows: ExportRows): Promise<Built | Refused> {
  const test = isTestData(m, rows);
  if (m.purpose === "client_package" && test) return { ok: false, code: "GR102", failures: [] }; // before anything is rendered
  if ((m.purpose === "client_package") !== (m.format === "zip")) throw new RangeError("export_format");
  const report = integrityReport(m, rows);
  const createdAt = new Date(m.createdAt);
  const o = rows.input.opportunity;
  const base = asciiName(o.title);
  const named = (name: string) => `${test ? TEST_PREFIX : ""}${name}`;
  const { format } = exportFormat(rows.input);

  if (m.purpose === "internal_draft") {
    const blocking = report.failures.filter((f) => BLOCKING_DRAFTS.has(f.rule));
    if (blocking.length > 0) return { ok: false, code: DRAFT_CODES[blocking[0]!.rule] ?? "GR115", failures: blocking };
    const doc: Doc = { title: o.title, watermarks: [DRAFT_MARK, ...(test ? [TEST_MARK] : [])], blocks: narrative(rows, true) };
    const bytes = m.format === "docx" ? docx({ ...closed(doc), format }, createdAt) : await printed(doc, format, createdAt);
    return bytes instanceof Uint8Array ? done(named(`${base}-draft.${m.format}`), bytes, report.failures) : bytes;
  }

  // spec §15.3: a page limit is measured on the section alone, in the funder's format
  const failures = [...report.failures];
  const pages: Record<number, number> = {};
  for (const s of rows.sections) {
    const v = rows.versions.find((x) => x.sectionId === s.id);
    if (s.limit?.kind !== "pages" || !v) continue;
    const out = await pdf({ title: s.title, watermarks: [], blocks: sectionBlocks(s.title, v.body), format }, createdAt);
    if (!out.ok) continue; // its characters are in the report already
    pages[s.id] = out.pages;
    if (out.pages > s.limit.value)
      failures.push({ rule: "limit", sectionId: s.id, detail: `"${s.title}" takes ${out.pages} pages in our PDF; the funder's limit is ${s.limit.value}.` });
  }
  if (failures.length > 0) return { ok: false, code: failures.every((f) => f.rule === "limit") ? "GR104" : "GR111", failures };

  const story: Doc = { title: o.title, watermarks: [], blocks: narrative(rows, false) };
  const budget: Doc = { title: `Budget: ${o.title}`, watermarks: [], blocks: budgetBlocks(rows) };
  type Make = () => Uint8Array | Promise<Uint8Array | Refused>;
  const files: [string, Make][] = [
    ["narrative.docx", () => docx({ ...closed(story), format }, createdAt)],
    ["narrative.pdf", () => printed(story, format, createdAt)],
    ...(rows.budget === null ? [] : [["budget.docx", () => docx(closed(budget), createdAt)], ["budget.pdf", () => printed(budget, DEFAULT_FORMAT, createdAt)]] as [string, Make][]),
    ["checklist-internal-do-not-submit.pdf",
      () => printed({ title: `Checklist: ${o.title}`, watermarks: [INTERNAL_MARK], blocks: checklistBlocks(rows.input, rows, pages) }, DEFAULT_FORMAT, createdAt)],
    ["evidence-index-internal-do-not-submit.pdf",
      () => printed({ title: `Evidence index: ${o.title}`, watermarks: [INTERNAL_MARK], blocks: evidenceIndexBlocks(rows) }, DEFAULT_FORMAT, createdAt)],
  ];
  const entries: { name: string; data: Uint8Array }[] = [];
  for (const [name, make] of files) {
    const data = await make();
    if (!(data instanceof Uint8Array)) return data;
    entries.push({ name, data });
  }
  const readme = [
    o.title,
    `Applicant: ${legalNameOf(rows.input) ?? ""}`,
    "",
    "The application files for the client to review, sign and submit:",
    "- narrative.docx and narrative.pdf: the application narrative.",
    ...(rows.budget === null ? [] : ["- budget.docx and budget.pdf: the budget, with the justification of each line."]),
    `- checklist-internal-do-not-submit.pdf: what to check before you approve and before you submit. ${INTERNAL_MARK}.`,
    `- evidence-index-internal-do-not-submit.pdf: the source of each statement of the narrative. ${INTERNAL_MARK}.`,
    "",
    FUNDER_DECIDES,
    SUBMISSION_LINE,
    "",
  ].join("\n");
  entries.push({ name: "README.txt", data: new TextEncoder().encode(readme) });
  return done(named(`${base}-client-package.zip`), zip(entries, createdAt), []); // a package passes only with nothing to list
}
