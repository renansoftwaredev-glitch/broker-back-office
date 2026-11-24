// Grant writer Phase 4 Task 21 (spec §14, §15.4): where each sentence's sources come from, in words. A funder's source gives its title,
// page, link and retrieval date; a client fact "Client fact: <label>, confirmed <date>"; a brief claim its own sources; a budget line its
// description and amount; an item with no citation is labelled as the source view labels it ("Our analysis: …"). Dates are the stored days
// (YYYY-MM-DD), never the clock. A budget line's amount goes through Intl's en-US currency format (formatMoney), so a rebuilt draft's bytes
// depend on the runtime's ICU data as they depend on pako (pdf.ts) and Node's crc32 (zip.ts); en-US currency output has been stable. The
// evidence index lists every cited sentence of the export with these lines; an internal draft lists them under its source markers. Pure.
import { DOC_KIND_LABELS } from "@/lib/grants/documents";
import { formatMoney } from "@/lib/money";
import { BRIEF_SECTION_KEYS, type Citation } from "../contract/packet-v1";
import { itemsOf } from "../contract/refs";
import { itemKind } from "../sources";
import type { DocBlock } from "./docx";
import type { ExportRows } from "./manifest";

export const UNKNOWN_SOURCE = "Not a source of this research or a line of the budget";
const day = (iso: string) => iso.slice(0, 10);
const NO_LINK = "no link recorded";
const cite = (c: Citation) => [c.title, c.page === null ? null : `page ${c.page}`, c.url ?? NO_LINK, `retrieved ${day(c.retrievedAt)}`].filter((x) => x !== null).join(", ");
const headed = (title: string, heading: string | null) => (heading === null ? title : `${title}: ${heading}`);

/** Each ref key of the input, and each budget line as budget:<id>, with its source lines. The first place a key is met wins, as in refsOf. */
export function sourcesOf(rows: Pick<ExportRows, "input" | "budget">): Map<string, string[]> {
  const p = rows.input.packet;
  const out = new Map<string, string[]>();
  const put = (key: string, lines: string[]) => {
    if (!out.has(key)) out.set(key, lines);
  };
  for (const f of p.client.facts) put(`fact:${f.id}`, [`Client fact: ${f.claim}, confirmed ${day(f.confirmedAt)}`]);
  for (const f of p.eligibility.findings) put(`finding:${f.id}`, [`Eligibility check: ${f.text}, checked ${day(p.eligibility.checkedAt)}`]);
  for (const r of p.requirements.rules) put(`requirement:${r.id}`, [r.citation === null ? `Funder requirement: ${r.text}` : cite(r.citation)]);
  for (const i of itemsOf(p)) put(`item:${i.id}`, [i.citation === null ? `${itemKind(i)}: ${i.text}` : cite(i.citation)]);
  for (const a of p.awards.comparables) put(`award:${a.id}`, [`${a.title ?? "Award record"}, ${a.officialUrl}, retrieved ${day(a.retrievedAt)}`]);
  for (const e of p.guidance.examples) if (e.sectionId !== null) put(`section:${e.sectionId}`, [[headed(e.title, e.heading), e.url ?? NO_LINK].join(", ")]);
  for (const s of p.guidance.sections)
    put(`section:${s.id}`, [[headed(s.title, s.heading), s.page === null ? null : `page ${s.page}`, s.url ?? NO_LINK, `retrieved ${day(s.retrievedAt)}`].filter((x) => x !== null).join(", ")]);
  const citations = [p.aiUse.citation, ...p.requirements.rules.map((r) => r.citation), ...itemsOf(p).map((i) => i.citation),
    ...BRIEF_SECTION_KEYS.flatMap((k) => p.strategy.sections[k].flatMap((c) => c.citations))];
  for (const c of citations) if (c) put(`section:${c.sectionId}`, [`${c.title}, ${c.url ?? NO_LINK}, retrieved ${day(c.retrievedAt)}`]);
  for (const d of [...p.client.documents, ...p.client.ownPastApplications]) put(`document:${d.id}`, [`Client document: ${DOC_KIND_LABELS[d.kind]}`]);
  for (const l of rows.budget?.lines ?? []) put(`budget:${l.id}`, [`Budget line: ${l.description}, ${l.amountCents === null ? "no amount yet" : formatMoney(l.amountCents)}`]);
  // a brief claim: its own quotes, then what it rests on (after every other key, so its refs are known)
  const kinds: Record<string, string> = { fact: "fact", finding: "finding", requirement: "requirement", profile_item: "item", award: "award" };
  for (const k of BRIEF_SECTION_KEYS)
    for (const c of p.strategy.sections[k]) {
      const lines = [...c.citations.map(cite), ...c.refs.flatMap((r) => (kinds[r.kind] ? (out.get(`${kinds[r.kind]}:${r.id}`) ?? []) : []))];
      put(`claim:${c.id}`, lines.length > 0 ? lines : [`Research brief: ${c.text}`]);
    }
  return out;
}

/** The lines of one cite: its sources, or that it is a source of nothing in this research. */
export const sourceLines = (sources: Map<string, string[]>, key: string) => sources.get(key) ?? [UNKNOWN_SOURCE];

/** Spec §14: for each section, each cited sentence of its text in quotes with one "Source:" line per source. */
export function evidenceIndexBlocks(rows: ExportRows): DocBlock[] {
  const sources = sourcesOf(rows);
  const blocks: DocBlock[] = [
    { kind: "heading", level: 1, text: "Evidence index" },
    { kind: "paragraph", text: "Each statement of the narrative that cites a source, with the source it comes from." },
  ];
  for (const s of rows.sections) {
    const cited = rows.versions.find((v) => v.sectionId === s.id)?.body.paragraphs.flatMap((p) => p.sentences.filter((x) => x.cites.length > 0)) ?? [];
    if (cited.length === 0) continue;
    blocks.push({ kind: "heading", level: 2, text: s.title });
    for (const x of cited)
      blocks.push({ kind: "paragraph", text: `“${x.text}”` }, ...x.cites.flatMap((key) => sourceLines(sources, key)).map((line): DocBlock => ({ kind: "paragraph", text: `Source: ${line}` })));
  }
  return blocks;
}
