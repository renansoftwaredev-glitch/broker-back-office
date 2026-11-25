// Ruling M-k (sync S4b): no staff person's email goes to the model with a judged finding; the model reads "staff". Every grant model input
// that holds one: the brief's four calls, and the writer's plan, draft, budget and review inputs. The stored words (the finding, the claim
// code writes from it, the input the writer froze) keep the email, so the screens and the record are as they were.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { FactRecord } from "@/lib/grants/data";
import { compare } from "@/lib/grants/eligibility/comparators";
import { modelWords } from "@/lib/grants/eligibility/judged";
import { type BriefInputs, codeClaims } from "@/lib/grants/research/brief";
import { BRIEF_CALLS, briefInput } from "@/lib/grants/research/prompts/brief";
import { buildBudgetInput } from "@/lib/grants/writer/budget/prompt";
import { modelView } from "@/lib/grants/writer/contract/model-view";
import { parseWriterInput, type WriterInputV1 } from "@/lib/grants/writer/contract/packet-v1";
import { refsOf } from "@/lib/grants/writer/contract/refs";
import { buildWriteInput } from "@/lib/grants/writer/draft/prompts/write";
import { buildPlanInput } from "@/lib/grants/writer/plan/prompt";
import { buildSkeleton } from "@/lib/grants/writer/plan/skeleton";
import { buildReviewInput } from "@/lib/grants/writer/review/input";

const OWNER = "olive.owner@agency.example.com";
const SAM = "sam+grants@agency.example.com";
const NOTE = `The site is in Lake County, as ${SAM} read on the map`;
// the engine's own words for a judged rule, so this test follows them
const judgedText = compare(
  { id: 21, kind: "other", rule: {}, requirement_text: "Projects must be rural.", citation_url: "https://grants.gov/x", citation_section: "NOFO", severity: "hard", approved: true } as never,
  {
    profile: new Map(), today: "2026-11-24", requirements: [], textResolved: true, recordCodes: [],
    judgements: new Map([[21, { factId: 7, outcome: "met", note: NOTE, confirmed: true, confirmedBy: OWNER, confirmNote: "Checked the map", stale: false }]]),
  },
).explanation;
const asStaff = judgedText.replace(OWNER, "staff").replace(SAM, "staff");

it("the engine writes the confirming person's email into a judged finding", () => {
  expect(judgedText).toBe(`A staff judgement says this is met: ${NOTE}. Confirmed by ${OWNER}: Checked the map`);
});

describe("modelWords", () => {
  const words = modelWords([{ id: 11, kind: "other", factId: 7 }, { id: 12, kind: "location", factId: 8 }, { id: 13, kind: "other", factId: null }]);

  it("reads an email in a judged finding, its judgement and a claim that cites either as staff, and nothing else", () => {
    expect(words(judgedText, [{ kind: "finding", id: 11 }])).toBe(asStaff);
    expect(words(NOTE, [{ kind: "fact", id: 7 }])).toBe("The site is in Lake County, as staff read on the map");
    expect(words(`Rule met: ${judgedText}`, [{ kind: "fact", id: 9 }, { kind: "finding", id: 11 }])).toBe(`Rule met: ${asStaff}`);
    for (const source of [{ kind: "finding", id: 12 }, { kind: "fact", id: 8 }, { kind: "finding", id: 13 }, { kind: "requirement", id: 11 }])
      expect(words(`Send it to grants@funder.gov. ${judgedText}`, [source])).toBe(`Send it to grants@funder.gov. ${judgedText}`);
  });

  it.each([
    ["a full stop after it", `Confirmed by ${OWNER}.`, "Confirmed by staff."],
    ["in brackets and quotes", `(${OWNER}) "${SAM}"`, '(staff) "staff"'],
    ["capitals, beside a name", `Olive <Olive.Owner@Agency.Example.COM>, ${SAM};`, "Olive <staff>, staff;"],
    ["no top-level domain", "Confirmed by owner@agency: Checked", "Confirmed by staff: Checked"],
    ["letters beyond ASCII", "Confirmed by zoë@agência.example: Checked", "Confirmed by staff: Checked"],
    ["cut in the domain", "Rule met: A staff judgement says this is met: x. Confirmed by olive.owner@agen…", "Rule met: A staff judgement says this is met: x. Confirmed by staff…"],
    ["cut in the name", "Rule met: A staff judgement says this is met: x. Confirmed by olive.ow…", "Rule met: A staff judgement says this is met: x. Confirmed by staff…"],
    ["no email", "Confirmed by an owner or admin: Checked @ the county office", "Confirmed by an owner or admin: Checked @ the county office"],
  ])("%s", (_, text, want) => expect(words(text, [{ kind: "finding", id: 11 }])).toBe(want));
});

const fact = (over: Partial<FactRecord>): FactRecord => ({
  id: 1, field_key: "entity_type", value: "llc", state: "confirmed", created_at: "2026-11-19T00:00:00.000Z", valid_until: null, supersedes_id: null, claim: "An LLC",
  source: "staff_entry", document_id: null, location: null, quote: null, extraction_confidence: null, confirmed_by: null, confirmed_at: "2026-11-19T00:00:00.000Z",
  confirm_note: null, rejected_by: null, rejected_at: null, reject_note: null, created_by: null, ...over,
});

describe("the brief's input", () => {
  const inputs = {
    applicationId: 5, decision: "eligible",
    findings: [
      { id: 11, requirementId: 21, kind: "other", outcome: "met", text: judgedText, factId: 7, claim_type: "verified_fact", missing: null },
      { id: 12, requirementId: 22, kind: "other", outcome: "unknown", text: `A staff judgement says this is met: ${NOTE} (not confirmed yet)`, factId: 8, claim_type: "verified_fact", missing: null },
    ],
    requirements: [{ id: 21, kind: "other", rule: {}, text: "Projects must be rural.", severity: "hard", citation: null, claim_type: "official_requirement" }],
    items: [], facts: [fact({ id: 1, claim: "Contact: ines@customer.example.com" }), fact({ id: 7, field_key: null, value: { outcome: "met" }, claim: NOTE })],
    unconfirmed: [fact({ id: 8, field_key: null, value: { outcome: "met" }, claim: NOTE, state: "unconfirmed" })], evidenceGone: [],
    comparables: [], patterns: [], awardNumbers: null, heldDocKinds: [], servicesFederal: false, testData: false, awards: [], sections: [],
    needs: { aiRule: "allowed" }, risks: { closed: false, fundsLimited: false, stale: [], today: "2026-11-24", confidence: null, confidenceReasons: [] },
  } as unknown as BriefInputs;
  const codes = codeClaims(inputs);

  it("the claim code writes from a judged finding keeps its words, the email among them (the stored brief)", () => {
    expect(codes.find((c) => c.key === "code.eligibility.f11")!.text).toBe(`Rule met: ${judgedText}`);
  });

  it("holds no staff email on any of the four calls, and keeps the customer's own", () => {
    for (const call of BRIEF_CALLS.keys()) {
      const input = briefInput(call as 0 | 1 | 2 | 3, inputs, codes);
      expect(input.toLowerCase(), String(call)).not.toContain("agency.example.com");
      expect(input).toContain(`[finding 11] met: ${asStaff}`);
      expect(input).toContain(`Rule met: ${asStaff}`);
      expect(input).toContain("[fact 7] Fact: The site is in Lake County, as staff read on the map");
      expect(input).toContain("ines@customer.example.com");
    }
  });
});

describe("the writer's inputs", () => {
  const parsed = parseWriterInput(JSON.parse(readFileSync("tests/fixtures/grants/writer/packets/nsf-rubric-full.json", "utf8")));
  if (!parsed.ok) throw new Error(parsed.issues.join("; "));
  // a judged finding and its judgement, and brief claims that cite the finding, in the frozen input
  const input: WriterInputV1 = parsed.input;
  const p = input.packet;
  p.eligibility.findings.push({ ...p.eligibility.findings[0]!, id: -1299, kind: "other", text: judgedText, factId: -1199 });
  p.client.facts.push({ ...p.client.facts[0]!, id: -1199, fieldKey: null, value: { outcome: "met" }, claim: NOTE, quote: null });
  p.client.facts.push({ ...p.client.facts[0]!, id: -1198, fieldKey: null, value: "x", claim: "Contact: ines@customer.example.com", quote: null });
  const claim = { ...p.strategy.sections.strengths[0]!, id: -1599, claim_type: "verified_fact" as const, text: `Rule met: ${judgedText}`, refs: [{ kind: "finding" as const, id: -1299 }], citations: [] };
  p.strategy.sections.strengths.push(claim);
  p.strategy.sections.budget.push({ ...claim, id: -1598 });
  const before = JSON.stringify(input);
  const section = buildSkeleton(input).sections[0]!;
  const row = {
    title: section.title, required: section.required, source_ref_keys: section.sourceRefKeys, criterion_ref_keys: section.criterionRefKeys, limit_kind: null, limit_value: null,
    word_budget: null, plan_notes: { purpose: "Set out the work.", answers: [], evidence: ["finding:-1299", "fact:-1199"], carry: ["claim:-1599"], gaps: [], questions: [] },
  };
  const body = { paragraphs: [{ sentences: [{ id: 1, text: "The site is rural.", kind: "fact" as const, cites: ["finding:-1299", "fact:-1199", "claim:-1599"] }] }] };
  const review = (refs: ReturnType<typeof refsOf>) => buildReviewInput({
    criterion: null, instructions: [], sections: [{ id: 1, title: "Project Description", body }], refs, guidance: [], requirements: [], previousFindings: [],
  });

  it.each([
    ["plan", () => buildPlanInput(input, section)],
    ["draft", () => buildWriteInput({ packet: input }, row, "draft", null)],
    ["budget", () => buildBudgetInput(input, 1, [])],
    ["review", () => review(refsOf(modelView(input)))],
  ])("%s: holds no staff email; the judgement reads staff", (name, build) => {
    const built = build();
    expect(built.toLowerCase()).not.toContain("agency.example.com");
    expect(built).toContain("as staff read on the map");
    expect(built).toContain("Confirmed by staff: Checked the map");
    if (name !== "review") expect(built).toContain("ines@customer.example.com"); // the customer's own words stay
  });

  it("the frozen input is left as it was, so its refs, their hashes and the screens keep the stored words", () => {
    expect(JSON.stringify(input)).toBe(before);
    expect(refsOf(input).find((r) => r.key === "finding:-1299")!.text).toBe(judgedText);
  });
});
