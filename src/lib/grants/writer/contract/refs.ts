// Grant writer Phase 4 Task 2 (contract §5; spec §8): every citable row of an input as one ref, keyed <kind>:<provider row id>, with what
// it may support. private.grant_writer_refs_of (Task 3) walks the stored packet the same way and must give the same list, so the walk order,
// the text of each ref and the first-wins rule below are the contract. Pure.
import { createHash } from "node:crypto";
import { DOC_KIND_LABELS } from "@/lib/grants/documents";
import { BRIEF_SECTION_KEYS, type BriefSectionKey, type ClaimView, type ProfileItemView, type WriterInputV1, type WriterPacketV1 } from "./packet-v1";

export type RefKind = "fact" | "finding" | "requirement" | "item" | "claim" | "award" | "section" | "document";
export type UsableFor = "fact" | "plan" | "basis_only" | "document";
export type Ref = { key: string; kind: RefKind; claimType: string; label: string; text: string; textHash: string; usableFor: UsableFor };

export const REF_LABEL_MAX = 300; // characters (code points), as SQL's left() counts them

// sha-256 hex of the NFC text (contract §5.2)
export const textHash = (s: string) => createHash("sha256").update(s.normalize("NFC"), "utf8").digest("hex");

// The parts of a ref's text, one per line, nulls left out: SQL's concat_ws(E'\n', ...).
const lines = (...parts: (string | null | undefined)[]) => parts.filter((p) => p !== null && p !== undefined).join("\n");
const headed = (title: string, heading: string | null) => (heading === null ? title : `${title}: ${heading}`);

// Every profile item of the packet, in the walk order.
export const itemsOf =(p: WriterPacketV1): ProfileItemView[] => [
  ...p.requirements.submission, ...p.requirements.instructions, ...p.requirements.budgetRules,
  ...(p.rubric.published ? p.rubric.criteria : [p.rubric.note]),
  ...p.funder.mission, ...p.funder.priorities, ...p.funder.purpose, ...p.funder.restrictions, ...p.funder.reviewerGuidance, ...p.funder.outcomes,
  ...p.funder.analysis, ...p.awards.patterns,
];

// Spec §8, ruling T2-d: a brief claim. Patterns and gaps never support a sentence. An objectives claim supports a plan sentence: a packet
// arrives only for a Proceed brief (G1), and P3 §13.3 approves Proceed only after the client's client_confirmed sign-off on the objectives.
// Every other section, positioning included, goes by its label: verified facts and official requirements support a factual sentence.
function claimUse(section: BriefSectionKey, c: ClaimView): UsableFor {
  if (c.claim_type === "historical_pattern" || c.claim_type === "missing_evidence") return "basis_only";
  if (section === "objectives") return "plan";
  return c.claim_type === "verified_fact" || c.claim_type === "official_requirement" ? "fact" : "basis_only";
}

// Walk order: facts, findings, requirements, items, claims (in the brief's section order), awards, examples, guidance sections, the
// sections only a citation names, documents. A key met again keeps its first ref, so an example section stays "document" and a guidance
// section keeps its own heading and text over a citation's bare title. claimsWithoutEvidence is never walked: it is not a ref (spec §8).
export function refsOf(input: WriterInputV1): Ref[] {
  const p = input.packet;
  const refs = new Map<string, Ref>();
  const add = (kind: RefKind, id: number, claimType: string, label: string, text: string, usableFor: UsableFor) => {
    const key = `${kind}:${id}`;
    if (!refs.has(key)) refs.set(key, { key, kind, claimType, label: Array.from(label).slice(0, REF_LABEL_MAX).join(""), text, textHash: textHash(text), usableFor });
  };
  const items = itemsOf(p);
  for (const f of p.client.facts) add("fact", f.id, f.claim_type, f.claim, lines(f.claim, f.quote), "fact");
  for (const f of p.eligibility.findings) add("finding", f.id, f.claim_type, f.text, f.text, "fact");
  for (const r of p.requirements.rules) add("requirement", r.id, r.claim_type, r.text, lines(r.text, r.citation?.quote), "fact");
  for (const i of items)
    add("item", i.id, i.claim_type, i.text, lines(i.text, i.citation?.quote), i.claim_type === "official_requirement" ? "fact" : "basis_only");
  for (const section of BRIEF_SECTION_KEYS)
    for (const c of p.strategy.sections[section]) add("claim", c.id, c.claim_type, c.text, lines(c.text, ...c.citations.map((x) => x.quote)), claimUse(section, c));
  for (const a of p.awards.comparables)
    add("award", a.id, a.claim_type, a.title ?? "Award record", lines(a.title, a.recipientName, a.amountObligatedCents?.toString(), a.awardDate), "fact");
  // examples are read for structure and wording, never cited (spec §10.5); a link_only one has no text (G5), and one with no section (an item
  // never fetched) is no ref at all
  for (const e of p.guidance.examples) if (e.sectionId !== null) add("section", e.sectionId, "document", headed(e.title, e.heading), e.text ?? "", "document");
  for (const s of p.guidance.sections) add("section", s.id, "official_requirement", headed(s.title, s.heading), lines(s.heading, s.text), "fact");
  const citations = [
    p.aiUse.citation, ...p.requirements.rules.map((r) => r.citation), ...items.map((i) => i.citation),
    ...BRIEF_SECTION_KEYS.flatMap((section) => p.strategy.sections[section].flatMap((c) => c.citations)),
  ];
  for (const c of citations) if (c) add("section", c.sectionId, "official_requirement", c.title, "", "fact");
  for (const d of [...p.client.documents, ...p.client.ownPastApplications])
    add("document", d.id, "document", d.docDate === null ? DOC_KIND_LABELS[d.kind] : `${DOC_KIND_LABELS[d.kind]}, ${d.docDate}`, "", "document");
  return [...refs.values()];
}

// Task 9 (spec §10.3 rule 6, P3 §7.2): the quote limit of each knowledge section of the input, by ref key: 0 for a link_only one (never
// quoted), else its maxQuoteWords (null: no limit). An example's sectionId is met first, as in refsOf. private.grant_writer_quote_limit
// is the SQL twin.
export function quoteLimitsOf(input: WriterInputV1): Record<string, number | null> {
  const limits: Record<string, number | null> = {};
  const g = input.packet.guidance;
  for (const [id, s] of [...g.examples.flatMap((e) => (e.sectionId === null ? [] : [[e.sectionId, e] as const])), ...g.sections.map((s) => [s.id, s] as const)]) {
    const key = `section:${id}`;
    if (!Object.hasOwn(limits, key)) limits[key] = s.licenceStatus === "link_only" ? 0 : s.maxQuoteWords;
  }
  return limits;
}

// The names a fact sentence may use without a cite holding them (spec §10.3 rule 4): the grant's title, the funder's name and the
// applicant's confirmed legal name, each where known.
export function namesOf(input: WriterInputV1): string[] {
  const legal = input.packet.client.facts.find((f) => f.fieldKey === "legal_name")?.value;
  return [input.opportunity.title, input.opportunity.funderName, typeof legal === "string" ? legal : null].filter((n): n is string => n !== null);
}
