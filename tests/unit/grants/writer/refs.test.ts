// Grant writer Phase 4 Task 2 (contract §5, §10.1; spec §8): refs. One ref per distinct citable row, the kind and usable_for of spec §8,
// the text hash of contract §5.2, and the names a sentence may use (spec §10.3 rule 4).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseWriterInput, type WriterInputV1 } from "@/lib/grants/writer/contract/packet-v1";
import { namesOf, quoteLimitsOf, REF_LABEL_MAX, refsOf, textHash } from "@/lib/grants/writer/contract/refs";

const NAMES = ["cost-share-indirect", "nih-review-only", "no-parts", "nsf-rubric-full", "state-no-rubric"];
const input = (name: string): WriterInputV1 => {
  const r = parseWriterInput(JSON.parse(readFileSync(`tests/fixtures/grants/writer/packets/${name}.json`, "utf8")));
  if (!r.ok) throw new Error(`${name} does not parse: ${r.issues.join("; ")}`);
  return r.input;
};
const byKey = (i: WriterInputV1) => new Map(refsOf(i).map((r) => [r.key, r]));

// The citable rows of a packet, listed the plain way: every row id by the list it is in (contract §5.1).
function citableKeys({ packet: p }: WriterInputV1): Set<string> {
  const items = [
    ...p.requirements.submission, ...p.requirements.instructions, ...p.requirements.budgetRules,
    ...(p.rubric.published ? p.rubric.criteria : [p.rubric.note]),
    ...Object.values(p.funder).flat(), ...p.awards.patterns,
  ];
  const claims = Object.values(p.strategy.sections).flat();
  const citations = [p.aiUse.citation, ...p.requirements.rules.map((r) => r.citation), ...items.map((i) => i.citation), ...claims.flatMap((c) => c.citations)];
  return new Set([
    ...p.client.facts.map((f) => `fact:${f.id}`),
    ...p.eligibility.findings.map((f) => `finding:${f.id}`),
    ...p.requirements.rules.map((r) => `requirement:${r.id}`),
    ...items.map((i) => `item:${i.id}`),
    ...claims.map((c) => `claim:${c.id}`),
    ...p.awards.comparables.map((a) => `award:${a.id}`),
    ...p.guidance.sections.map((s) => `section:${s.id}`),
    ...p.guidance.examples.map((e) => `section:${e.sectionId}`),
    ...citations.flatMap((c) => (c ? [`section:${c.sectionId}`] : [])),
    ...[...p.client.documents, ...p.client.ownPastApplications].map((d) => `document:${d.id}`),
  ]);
}

describe("refsOf", () => {
  it.each(NAMES)("%s: one ref per distinct citable row, each well formed", (name) => {
    const i = input(name);
    const refs = refsOf(i);
    expect(refs.map((r) => r.key).sort()).toEqual([...citableKeys(i)].sort());
    for (const r of refs) {
      expect(r.key).toBe(`${r.kind}:${r.key.split(":")[1]}`);
      expect(r.textHash).toBe(textHash(r.text));
      expect(Array.from(r.label).length).toBeLessThanOrEqual(REF_LABEL_MAX);
      expect(r.label.length).toBeGreaterThan(0);
    }
  });

  it("gives a row cited from two places one ref, with the section's own heading and text", () => {
    const i = input("nsf-rubric-full");
    const citing = i.packet.requirements.instructions.filter((x) => x.citation?.sectionId === -1702);
    expect(citing.length).toBeGreaterThanOrEqual(2);
    expect(i.packet.guidance.sections.some((s) => s.id === -1702)).toBe(true);
    const refs = refsOf(i).filter((r) => r.key === "section:-1702");
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ kind: "section", claimType: "official_requirement", usableFor: "fact" });
    expect(refs[0]?.text).toMatch(/^Proposal preparation instructions\nThe proposal must contain/);
  });

  it("labels each kind as spec §8 says", () => {
    const i = input("nsf-rubric-full");
    const refs = byKey(i);
    const p = i.packet;
    const claim = (section: keyof typeof p.strategy.sections) => refs.get(`claim:${p.strategy.sections[section][0]?.id}`);
    // facts, findings, requirements, official items, awards: may support a factual sentence
    expect(refs.get(`fact:${p.client.facts[0]?.id}`)).toMatchObject({ kind: "fact", claimType: "verified_fact", usableFor: "fact" });
    expect(refs.get(`finding:${p.eligibility.findings[0]?.id}`)).toMatchObject({ claimType: "verified_fact", usableFor: "fact" });
    expect(refs.get(`requirement:${p.requirements.rules[0]?.id}`)).toMatchObject({ claimType: "official_requirement", usableFor: "fact" });
    expect(refs.get(`item:${p.requirements.submission[0]?.id}`)).toMatchObject({ kind: "item", claimType: "official_requirement", usableFor: "fact" });
    expect(refs.get(`award:${p.awards.comparables[0]?.id}`)).toMatchObject({ claimType: "verified_fact", usableFor: "fact" });
    // patterns and analysis shape the plan only
    expect(refs.get(`item:${p.awards.patterns[0]?.id}`)).toMatchObject({ claimType: "historical_pattern", usableFor: "basis_only" });
    expect(refs.get(`item:${p.funder.analysis[0]?.id}`)).toMatchObject({ claimType: "reasonable_analysis", usableFor: "basis_only" });
    // brief claims: by label; objectives are plan sources (ruling T2-d); positioning goes by its label like any other section
    expect(claim("objectives")).toMatchObject({ kind: "claim", claimType: "reasonable_analysis", usableFor: "plan" });
    expect(claim("positioning")).toMatchObject({ claimType: "reasonable_analysis", usableFor: "basis_only" });
    expect(claim("eligibility")).toMatchObject({ claimType: "verified_fact", usableFor: "fact" });
    expect(claim("criteria")).toMatchObject({ claimType: "official_requirement", usableFor: "fact" });
    expect(claim("comparable_awards")).toMatchObject({ claimType: "historical_pattern", usableFor: "basis_only" });
    expect(claim("weaknesses")).toMatchObject({ claimType: "reasonable_analysis", usableFor: "basis_only" });
    expect(claim("missing_evidence")).toMatchObject({ claimType: "missing_evidence", usableFor: "basis_only" });
    // customer documents are read, never cited
    expect(refs.get(`document:${p.client.documents[0]?.id}`)).toMatchObject({ kind: "document", claimType: "document", usableFor: "document", text: "" });
  });

  it("makes every objectives claim but a gap or a pattern a plan source, and positioning claims go by their label (ruling T2-d)", () => {
    const i = input("nsf-rubric-full");
    const { objectives, positioning } = i.packet.strategy.sections;
    const objective = objectives[0]!;
    objectives.push(
      { ...objective, id: -991, claim_type: "verified_fact" },
      { ...objective, id: -992, claim_type: "official_requirement" },
      { ...objective, id: -993, claim_type: "missing_evidence" },
      { ...objective, id: -994, claim_type: "historical_pattern" },
    );
    positioning.push({ ...positioning[0]!, id: -995, claim_type: "verified_fact" });
    const use = (id: number) => byKey(i).get(`claim:${id}`)?.usableFor;
    expect(objective.claim_type).toBe("reasonable_analysis");
    expect(use(objective.id)).toBe("plan");
    expect([use(-991), use(-992)]).toEqual(["plan", "plan"]);
    expect([use(-993), use(-994)]).toEqual(["basis_only", "basis_only"]);
    expect(positioning[0]!.claim_type).toBe("reasonable_analysis");
    expect(use(positioning[0]!.id)).toBe("basis_only");
    expect(use(-995)).toBe("fact");
  });

  it.each(NAMES)("%s: a fact with its evidence gone is not a ref", (name) => {
    const i = input(name);
    const keys = new Set(refsOf(i).map((r) => r.key));
    expect(i.packet.client.claimsWithoutEvidence.length).toBeGreaterThan(0);
    for (const f of i.packet.client.claimsWithoutEvidence) expect(keys.has(`fact:${f.id}`)).toBe(false);
  });

  it("gives a link_only example as a document with no text", () => {
    const i = input("nsf-rubric-full");
    const example = i.packet.guidance.examples.find((e) => e.licenceStatus === "link_only")!;
    expect(byKey(i).get(`section:${example.sectionId}`)).toMatchObject({ kind: "section", claimType: "document", usableFor: "document", text: "" });
  });

  // Task 26b (Phase 3's note): a link_only item is sent with no section; it is listed for the operator, never a ref
  it("gives no ref for an example with no section, and keeps the other examples' refs", () => {
    const i = input("nsf-rubric-full");
    const before = refsOf(i).map((r) => r.key);
    const linkOnly = i.packet.guidance.examples.find((e) => e.licenceStatus === "link_only")!;
    Object.assign(linkOnly, { sectionId: null, heading: null, text: null });
    const keys = refsOf(i).map((r) => r.key);
    expect(keys).toEqual(before.filter((k) => k !== "section:-1751"));
    expect(keys.some((k) => k.endsWith(":null"))).toBe(false);
  });

  // Task 26b (P3 Task 43a): a claim citing the grant's program details is the claim's own ref, with the text Phase 3 sends
  it("gives a claim that cites the program its claim ref, its text the claim's and its citations' quotes", () => {
    const i = input("nsf-rubric-full");
    const claim = i.packet.strategy.sections.eligibility[0]!;
    const before = byKey(i).get(`claim:${claim.id}`)!;
    claim.refs.push({ kind: "program", id: i.packet.application.opportunityId });
    const after = byKey(i).get(`claim:${claim.id}`)!;
    expect(after).toEqual(before);
    expect(after.text).toBe([claim.text, ...claim.citations.map((c) => c.quote)].join("\n"));
    expect(refsOf(i).some((r) => r.key.startsWith("program:"))).toBe(false);
  });

  it("hashes a fact's value text with its quote, and an award's title, recipient, amount and date (contract §5.2)", () => {
    const i = input("nsf-rubric-full");
    const fact = i.packet.client.facts.find((f) => f.quote !== null)!;
    const award = i.packet.awards.comparables[0]!;
    const refs = byKey(i);
    expect(refs.get(`fact:${fact.id}`)?.text).toBe(`${fact.claim}\n${fact.quote}`);
    expect(refs.get(`award:${award.id}`)?.text).toBe([award.title, award.recipientName, String(award.amountObligatedCents), award.awardDate].join("\n"));
  });

  it("cuts a long label to REF_LABEL_MAX characters, counting characters, not code units", () => {
    const i = input("nsf-rubric-full");
    i.packet.client.facts[0]!.claim = "🌾".repeat(REF_LABEL_MAX + 50);
    const label = refsOf(i)[0]!.label;
    expect(Array.from(label)).toHaveLength(REF_LABEL_MAX);
    expect(label).toBe("🌾".repeat(REF_LABEL_MAX));
  });

  it("changes a ref's hash when one character of its text changes", () => {
    const i = input("nsf-rubric-full");
    const before = refsOf(i)[0]!;
    i.packet.client.facts[0]!.claim = `${i.packet.client.facts[0]!.claim}.`;
    const after = refsOf(i)[0]!;
    expect(after.key).toBe(before.key);
    expect(after.textHash).not.toBe(before.textHash);
  });
});

describe("textHash", () => {
  it("is the sha-256 hex of the NFC text", () => {
    expect(textHash("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(textHash("Café")).toBe(textHash("Café"));
    expect(textHash("abc")).not.toBe(textHash("abd"));
  });
});

describe("namesOf", () => {
  it.each(NAMES)("%s: the grant title, the funder's name and the applicant's legal name", (name) => {
    const i = input(name);
    const legal = i.packet.client.facts.find((f) => f.fieldKey === "legal_name")!.value;
    expect(namesOf(i)).toEqual([i.opportunity.title, i.opportunity.funderName, legal]);
  });

  it("leaves out what is not known", () => {
    const i = input("state-no-rubric");
    i.opportunity.funderName = null;
    i.packet.client.facts = i.packet.client.facts.filter((f) => f.fieldKey !== "legal_name");
    expect(namesOf(i)).toEqual([i.opportunity.title]);
  });
});

// Task 9: the ctx quote limits of checkDraft; private.grant_writer_quote_limit reads the stored packet the same way
describe("quoteLimitsOf", () => {
  it("gives a link_only section 0, another its max_quote_words, keyed as its ref", () => {
    expect(quoteLimitsOf(input("nsf-rubric-full"))).toEqual({ "section:-1751": 0, "section:-1752": null, "section:-1702": null, "section:-1706": null });
  });

  it("keeps an example's limit when a guidance section has its id, as refsOf keeps its first ref", () => {
    const i = input("nsf-rubric-full");
    i.packet.guidance.sections[0]!.id = -1751;
    expect(quoteLimitsOf(i)["section:-1751"]).toBe(0);
    i.packet.guidance.sections[1]!.maxQuoteWords = 12;
    expect(quoteLimitsOf(i)["section:-1706"]).toBe(12);
  });

  it("gives no limit for an example with no section (Task 26b)", () => {
    const i = input("nsf-rubric-full");
    Object.assign(i.packet.guidance.examples[0]!, { sectionId: null, heading: null, text: null });
    expect(quoteLimitsOf(i)).toEqual({ "section:-1752": null, "section:-1702": null, "section:-1706": null });
  });
});
