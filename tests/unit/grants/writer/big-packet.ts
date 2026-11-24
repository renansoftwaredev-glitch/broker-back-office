// Task FW-f: a packet the size of WL2's real brief 246 (EPA-OLEM-OBLR-26-02), built from the nsf-rubric-full fixture: 344 funder statements
// spread over the parts as brief 246's were (most of them instructions, submission and budget rules, criteria and their guidance), 300
// award records, 199 brief claims in brief 246's sections (each criteria and missing-evidence claim tied to a criterion), 22 facts, 17
// findings and 17 requirements, each text about as long as brief 246's longest averages. Every item is a valid writer-packet/1 row, so the
// builders see what a real packet gives them.
import { readFileSync } from "node:fs";
import { BRIEF_SECTION_KEYS, parseWriterInput, type WriterInputV1 } from "@/lib/grants/writer/contract/packet-v1";

const FILLER = "The applicant describes the cleanup work, the site, the community it serves and the partners who take part. ";
const text = (label: string, id: number, n = 380) => `${label} ${id}: ${FILLER.repeat(Math.ceil(n / FILLER.length))}`.slice(0, n).trim();

/** The counts of each list, brief 246's scaled to 344 statements. */
export const BIG = {
  instructions: 90, submission: 53, budgetRules: 52, criteria: 41, guidance: 30, priorities: 17, restrictions: 14, purpose: 11, mission: 2,
  outcomes: 2, analysis: 20, patterns: 12, awards: 300, facts: 22, findings: 17, requirements: 17,
  claims: { eligibility: 17, mission_fit: 9, criteria: 48, comparable_awards: 37, strengths: 6, weaknesses: 7, missing_evidence: 20, objectives: 9,
            positioning: 9, budget: 15, risks: 20, recommendation: 2 },
} as const;

export function bigPacket(): WriterInputV1 {
  const raw = JSON.parse(readFileSync("tests/fixtures/grants/writer/packets/nsf-rubric-full.json", "utf8"));
  const p = raw.packet;
  let next = 900_000;
  const id = () => ++next;
  const cite = (quote: string) => ({ ...p.rubric.criteria[0].citation, quote });
  const item = (tpl: Record<string, unknown>, label: string, value: unknown) => {
    const i = id();
    return { ...tpl, id: i, text: text(label, i), value, citation: cite(text(`${label} quote`, i, 160)), awardIds: [], buildsOn: [] };
  };
  const many = <T>(n: number, make: (k: number) => T) => Array.from({ length: n }, (_, k) => make(k));
  const r = p.requirements;
  const f = p.funder;
  r.instructions = many(BIG.instructions, (k) => item(r.instructions[0], "Instruction", { name: `Part ${k + 1}` }));
  r.submission = many(BIG.submission, () => ({ ...item(r.submission[0], "Submission rule", { kind: "format", number: null, unit: null, name: null, doc_kind: null }), requirementFindingId: null }));
  r.budgetRules = many(BIG.budgetRules, () => item(r.budgetRules[0], "Budget rule", { kind: "cap", amount_cents: null, pct: null }));
  const criteria = many(BIG.criteria, (k) => item(p.rubric.criteria[0], "Criterion", { points: 5 + (k % 5), weight_pct: null, parent_item_id: null, scored: true }));
  p.rubric = { published: true, criteria };
  f.reviewerGuidance = many(BIG.guidance, (k) => item(f.reviewerGuidance[0], "Reviewer guidance", { criterion_item_id: criteria[k % criteria.length]!.id }));
  const official = (part: string, label: string, n: number) => many(n, () => ({ ...item(f.priorities[0], label, null), part }));
  f.priorities = official("priority", "Priority", BIG.priorities);
  f.restrictions = official("restriction", "Restriction", BIG.restrictions);
  f.purpose = official("program_purpose", "Program purpose", BIG.purpose);
  f.mission = official("mission", "Mission", BIG.mission);
  f.outcomes = official("outcome_information", "Outcome", BIG.outcomes);
  f.analysis = many(BIG.analysis, () => ({ ...item(f.analysis[0], "Analysis", null), citation: null }));
  const awards = many(BIG.awards, (k) => ({ ...p.awards.comparables[0], id: id(), title: `Award record ${k + 1}: brownfield assessment and cleanup of a former mill site`,
                                            recipientName: `Recipient ${k + 1} County`, officialUrl: `https://www.example.org/fixtures/awards/big-${k + 1}` }));
  p.awards.comparables = awards;
  p.awards.patterns = many(BIG.patterns, (k) => ({ ...p.awards.patterns[0], id: id(), text: text("Pattern", k, 300), awardIds: awards.map((a) => a.id) }));
  const facts = many(BIG.facts, (k) => ({ ...p.client.facts[k % p.client.facts.length], id: id(), claim: text("Fact", k, 120) }));
  p.client.facts = facts;
  r.rules = many(BIG.requirements, () => ({ ...r.rules[0], id: id(), text: text("Requirement", next, 300), citation: cite(text("Requirement quote", next, 160)) }));
  p.eligibility.findings = many(BIG.findings, (k) => ({ ...p.eligibility.findings[0], id: id(), requirementId: r.rules[k].id, text: text("Finding", k, 300) }));
  const tied = (k: number) => [{ kind: "profile_item", id: criteria[k % criteria.length]!.id }];
  p.strategy.sections = Object.fromEntries(BRIEF_SECTION_KEYS.map((key) => [key, many(BIG.claims[key], (k) => ({
    ...p.strategy.sections.criteria[0], id: id(), claim_type: key === "comparable_awards" ? "historical_pattern" : key === "missing_evidence" ? "missing_evidence" : "verified_fact",
    text: text(`Claim ${key}`, k, 300), refs: key === "criteria" || key === "missing_evidence" ? tied(k) : [{ kind: "fact", id: facts[k % facts.length].id }],
    citations: [cite(text("Claim quote", k, 160))],
  }))]));
  const parsed = parseWriterInput(raw);
  if (!parsed.ok) throw new Error(`the big packet does not parse: ${parsed.issues.slice(0, 5).join("; ")}`);
  return parsed.input;
}
