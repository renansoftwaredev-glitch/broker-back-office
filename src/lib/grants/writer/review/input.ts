// Grant writer Phase 4 Task 16 (spec §13.1; W4): the independent reviewer's input. It holds only the current version of each section mapped
// to the criterion (text, sentence ids, cite keys), the criterion with its weight (or, with no rubric, the section's instructions), the
// funder's reviewer guidance for it, the requirements and limits, the texts of the refs and budget lines the sections cite, and the previous round's
// findings with their status. Never the plan notes, the writer's prompts or answers, past versions, the brief's analysis or recommendation,
// or any run output: the parameter type has no field for them, and every field below is picked by name, so a row passed with more on it
// gives no more. A cited ref that may not support a sentence (an analysis item, a pattern, a gap, a document) comes in by key with no text.
// Research is untrusted data: every "<" is escaped, so no text in it can close a tag. Pure.
import type { CriterionView, ProfileItemView } from "../contract/packet-v1";
import type { Ref } from "../contract/refs";
import type { BudgetLine } from "../budget/lines";
import { moneyOf } from "../budget/prompt";
import type { SectionBody } from "../draft/body";
import { refTextOf } from "../plan/prompt";

export type ReviewInputArgs = {
  criterion: CriterionView | null;
  // with no rubric, every instruction the section holds (Task 17 fix round 1, M9: a section written to several is judged against each)
  instructions: ProfileItemView[];
  sections: { id: number; title: string; body: SectionBody }[];
  refs: Ref[];
  guidance: ProfileItemView[];
  requirements: ProfileItemView[];
  previousFindings: { id: number; text: string; status: string }[];
  // the proposal's budget lines, for the sentences that cite one (budget:<id>, ruling T14-a); only the cited ones come in
  budgetLines?: (Pick<BudgetLine, "id" | "category" | "period" | "amountCents"> & { description: string })[];
  // Task 17 (spec §13.2): whether the funder's AI rule allows replacement text (full_drafting); the job drops it anyway when it does not
  suggestions?: boolean;
};

const escaped = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");
// the funder's own published items only: an analysis or pattern item never comes in through these lists
const official = (items: ProfileItemView[]) =>
  items.filter((i) => i.claim_type === "official_requirement").map((i) => ({ key: `item:${i.id}`, text: i.text }));

/** The data one review job judges: JSON with every "<" escaped (final merge: JSON alone, as plan/prompt.ts says). */
export function buildReviewInput(args: ReviewInputArgs): string {
  const sections = args.sections.map((s) => ({
    id: s.id,
    title: s.title,
    body: { paragraphs: s.body.paragraphs.map((p) => ({ sentences: p.sentences.map((x) => ({ id: x.id, text: x.text, kind: x.kind, cites: x.cites })) })) },
  }));
  const byKey = new Map(args.refs.map((r) => [r.key, r]));
  const cited = [...new Set(sections.flatMap((s) => s.body.paragraphs.flatMap((p) => p.sentences.flatMap((x) => x.cites))))];
  const c = args.criterion;
  const data = {
    task: c === null ? "Review the section against the funder's instructions for it." : "Review the sections against this criterion.",
    criterion: c === null ? null : { key: `item:${c.id}`, text: c.text, points: c.value?.points ?? null, weightPct: c.value?.weight_pct ?? null },
    instructions: official(args.instructions),
    sections,
    guidance: official(args.guidance),
    requirements: official(args.requirements),
    sources: cited.flatMap((key) => {
      const r = byKey.get(key);
      if (r === undefined) return []; // a budget line (below), or a key the input does not hold
      const citable = r.usableFor === "fact" || r.usableFor === "plan";
      // never Ref.label: for a brief claim it is the claim's own text
      return [{ key: r.key, kind: r.kind, claimType: r.claimType, usableFor: r.usableFor, text: citable ? refTextOf(r) : null }];
    }),
    budgetLines: (args.budgetLines ?? []).filter((l) => cited.includes(`budget:${l.id}`)).map((l) => ({
      // final merge: the amount in dollars after "$", which the grant strip keeps (budget/prompt.ts moneyOf)
      key: `budget:${l.id}`, description: l.description, category: l.category, period: l.period, amount: moneyOf(l.amountCents),
    })),
    previousFindings: args.previousFindings.map((f) => ({ id: f.id, text: f.text, status: f.status })),
    replacementText: args.suggestions === true ? "allowed" : "not allowed",
  };
  return escaped(data);
}
