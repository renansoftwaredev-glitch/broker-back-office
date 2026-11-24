// Grant writer Phase 4 Task 7 (spec §8, §11 "View sources"): what a source chip shows of each ref of an input, read from the packet the ref
// came from. A funder's item or rule shows its quote, page, link and retrieval date; a fact its document quote and confirmation date; an
// award record says it shows who was funded, not why; a brief claim lists its own sources; a ref a sentence may never cite says so. The
// keys, labels and uses are refsOf's, so a chip and the database's refs agree. Pure.
import { dayIn } from "@/lib/format";
import { BRIEF_SECTION_KEYS, type Citation, type FactView, type ProfileItemView, type WriterInputV1 } from "./contract/packet-v1";
import { itemsOf, quoteLimitsOf, refsOf, type UsableFor } from "./contract/refs";

export type SourceCite = { title: string; quote: string | null; page: number | null; url: string | null; retrieved: string | null };
export type SourceView = {
  key: string;
  kind: string; // in words: "Criterion", "Fact"
  label: string;
  usableFor: UsableFor;
  cites: SourceCite[];
  confirmed: string | null; // a fact's confirmation day
  note: string | null;
};

const PART: Readonly<Record<string, string>> = {
  mission: "Funder's mission", priority: "Funder's priority", program_purpose: "Program purpose", eligibility: "Eligibility",
  application_instruction: "Instruction", submission_rule: "Submission rule", restriction: "Restriction", criterion: "Criterion",
  budget_rule: "Budget rule", reviewer_guidance: "Reviewer guidance", historical_award: "Award pattern", outcome_information: "Outcomes",
  ai_use_rule: "AI rule",
};
const FACT_SOURCE: Readonly<Record<FactView["source"], string>> = {
  document: "From the customer's document.", staff_entry: "Entered by staff.", client_statement: "Stated by the customer.",
};
const USE_NOTE: Readonly<Record<UsableFor, string | null>> = {
  fact: null,
  plan: null,
  basis_only: "Used for planning only. The application text never cites it.",
  document: "Read for wording and facts only. The application text never cites it.",
};
const AWARD = "Award records show who was funded, not why.";

type Detail = Pick<SourceView, "kind" | "cites" | "confirmed" | "note">;

/** Task 13 (T7 M1, P3 §7.2): a citation's quote as it may be shown: none for a link_only source, and never past its knowledge section's
 *  word limit (`limits` is quoteLimitsOf(input)); a cut quote ends with "…". The export's checklist shares it (Task 21). */
export function quoted(c: Citation, limits: Record<string, number | null>): string | null {
  const words = c.quote.split(/\s+/).filter(Boolean);
  const max = c.licenceStatus === "link_only" ? 0 : (limits[`section:${c.sectionId}`] ?? null);
  if (words.length === 0 || max === 0) return null;
  return max === null || words.length <= max ? c.quote.trim() : `${words.slice(0, max).join(" ")} …`;
}

/** A profile item's kind in words: our own analysis, or the part of the funder's documents it comes from. */
export const itemKind = (i: ProfileItemView) => (i.claim_type === "reasonable_analysis" ? "Our analysis" : (PART[i.part] ?? "Funder's document"));

// The views of `keys` (every ref of the input when left out), dates as days in `timeZone`. A key that is not a ref of the input has none.
export function sourceViews(input: WriterInputV1, timeZone: string, keys?: Iterable<string>): Record<string, SourceView> {
  const p = input.packet;
  const day = (iso: string | null) => (iso === null ? null : dayIn(iso, timeZone));
  const limits = quoteLimitsOf(input);
  const cite = (c: Citation): SourceCite => ({ title: c.title, quote: quoted(c, limits), page: c.page, url: c.url, retrieved: day(c.retrievedAt) });
  const details = new Map<string, Detail>();
  // first wins, as in refsOf's walk
  const put = (key: string, kind: string, cites: SourceCite[], more: Partial<Pick<Detail, "confirmed" | "note">> = {}) => {
    if (!details.has(key)) details.set(key, { kind, cites, confirmed: more.confirmed ?? null, note: more.note ?? null });
  };
  const items = itemsOf(p);
  for (const f of p.client.facts) {
    const where = f.location ? `The customer's document, ${f.location}` : "The customer's document";
    put(`fact:${f.id}`, "Fact", f.quote ? [{ title: where, quote: f.quote, page: null, url: null, retrieved: null }] : [],
      { confirmed: day(f.confirmedAt), note: FACT_SOURCE[f.source] });
  }
  for (const f of p.eligibility.findings) put(`finding:${f.id}`, "Eligibility finding", [], { note: "From the eligibility check." });
  for (const r of p.requirements.rules) put(`requirement:${r.id}`, "Funder's rule", r.citation ? [cite(r.citation)] : []);
  for (const i of items) put(`item:${i.id}`, itemKind(i), i.citation ? [cite(i.citation)] : []);
  for (const s of BRIEF_SECTION_KEYS) for (const c of p.strategy.sections[s]) put(`claim:${c.id}`, "Strategy brief", c.citations.map(cite));
  for (const a of p.awards.comparables)
    put(`award:${a.id}`, "Award record", [{ title: a.title ?? "Award record", quote: null, page: null, url: a.officialUrl, retrieved: day(a.retrievedAt) }], { note: AWARD });
  for (const e of p.guidance.examples) if (e.sectionId !== null) put(`section:${e.sectionId}`, "Example", e.url ? [{ title: e.title, quote: null, page: null, url: e.url, retrieved: null }] : []);
  for (const s of p.guidance.sections) put(`section:${s.id}`, "Funder's guidance", [{ title: s.title, quote: null, page: s.page, url: s.url, retrieved: day(s.retrievedAt) }]);
  const cited = [p.aiUse.citation, ...p.requirements.rules.map((r) => r.citation), ...items.map((i) => i.citation),
                 ...BRIEF_SECTION_KEYS.flatMap((s) => p.strategy.sections[s].flatMap((c) => c.citations))];
  for (const c of cited) if (c) put(`section:${c.sectionId}`, "Funder's document", [{ title: c.title, quote: null, page: null, url: c.url, retrieved: day(c.retrievedAt) }]);
  for (const d of [...p.client.documents, ...p.client.ownPastApplications]) put(`document:${d.id}`, "Customer document", []);

  const want = keys === undefined ? null : new Set(keys);
  return Object.fromEntries(refsOf(input).filter((r) => want === null || want.has(r.key)).map((r) => {
    const d = details.get(r.key) ?? { kind: r.kind, cites: [], confirmed: null, note: null };
    return [r.key, { key: r.key, label: r.label, usableFor: r.usableFor, ...d, note: d.note ?? USE_NOTE[r.usableFor] }];
  }));
}
