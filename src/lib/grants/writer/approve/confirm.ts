// Grant writer Phase 4 Task 23 (spec §16.4): "What to check before you approve", the list the client reads before approving the client
// package: every plan sentence (activities, objectives, timeline) with its section, every figure the narrative states with the source of
// its sentence, the budget totals (requested, cost share, total; none with no budget) and the AI-use disclosure the funder asks for, in the
// funder's own words (ruling T21-b: kept word for word, in quotation marks, where the licence and the quote limit allow; else where to read
// it). The package's checklist (export/checklist.ts) opens with this list, and the Writing page gives it in plain words to copy. Pure.
import { sourceTotal } from "../budget/lines";
import { namesOf, quoteLimitsOf } from "../contract/refs";
import { readNumbers } from "../draft/numbers";
import { sourceLines, sourcesOf } from "../export/evidence-index";
import type { ExportRows } from "../export/manifest";
import { quoted } from "../sources";

export type ClientChecks = {
  plans: { sectionId: number; sentenceId: number; text: string }[];
  figures: { sectionId: number; sentenceId: number; text: string; source: string }[]; // one per figure, as written
  budgetTotalsCents: number[]; // [requested, cost share, total]; [] with no budget
  aiDisclosure: string | null;
};

export function clientChecks(state: Pick<ExportRows, "input" | "sections" | "versions" | "budget" | "aiRule">): ClientChecks {
  const { input } = state;
  const sources = sourcesOf(state);
  const names = namesOf(input);
  const sentences = state.sections.flatMap((s) =>
    (state.versions.find((v) => v.sectionId === s.id)?.body.paragraphs ?? []).flatMap((p) => p.sentences.map((sentence) => ({ sectionId: s.id, sentence }))));
  const plans = sentences.filter(({ sentence }) => sentence.kind === "plan").map(({ sectionId, sentence }) => ({ sectionId, sentenceId: sentence.id, text: sentence.text }));
  const figures = sentences.flatMap(({ sectionId, sentence }) => {
    const nums = sentence.kind === "fact" || sentence.kind === "plan" ? readNumbers(sentence.text, names, false).nums : [];
    const source = sentence.cites.flatMap((key) => sourceLines(sources, key)).join("; ") || "none cited";
    return nums.map((n) => ({ sectionId, sentenceId: sentence.id, text: n.written, source }));
  });
  const lines = state.budget?.lines ?? [];
  const [request, share] = [sourceTotal(lines, "request"), sourceTotal(lines, "cost_share")];

  // fix round 1 (ruling T23-c): the funder's rule now decides the disclosure and its wording; the research's quote of the rule is printed
  // only while it is a quote of that same rule
  const ai = state.aiRule;
  // the rule's words print only whole and only where the licence and the section's word limit allow; else its source (T7 M1, P3 §7.2)
  const c = ai.rule === input.packet.aiUse.rule ? input.packet.aiUse.citation : null;
  const words = c === null ? null : quoted(c, quoteLimitsOf(input));
  const rule = c === null ? "." : words !== null && words === c.quote.trim() ? `: "${words}"` : `. Its words are in ${c.title}${c.url ? `, ${c.url}` : ""}; read them there.`;
  const aiDisclosure = ai.rule === "disclosure_required" || ai.rule === "disclosure_encouraged"
    ? `The funder ${ai.rule === "disclosure_required" ? "requires" : "encourages"} a disclosure of AI use${rule}` +
      (ai.disclosureText === null ? " The funder gives no wording for it." : ` The wording to use: "${ai.disclosureText}"`)
    : null;
  return { plans, figures, budgetTotalsCents: state.budget === null ? [] : [request, share, request + share], aiDisclosure };
}
