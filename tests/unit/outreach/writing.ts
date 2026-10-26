// Task R6b-1: the writing core's shared test data. The sheets, company facts and render settings live in the adversarial fixture file, so the
// unit tests and the fixture runner read one set.
import { readFileSync } from "node:fs";
import { type CompanyFact, loadCompanyFacts } from "@/lib/outreach/company-facts";
import type { FactSheet } from "@/lib/outreach/fact-sheet";
import type { CheckCtx } from "@/lib/outreach/rules-check";
import type { DraftSentence, DraftStructure, RenderCtx } from "@/lib/outreach/structure";

type SheetJson = Omit<FactSheet, "company"> & { companyFacts: string };
export type Case = {
  id: string;
  class: string;
  layer: "code" | "model";
  expect: "refused" | "passes";
  codes?: string[];
  note?: string;
  sheet: string;
  companyFacts?: string;
  ctx?: Partial<CheckCtx>;
  render?: Partial<RenderCtx>;
  structure: DraftStructure;
};
export type LoaderCase = { id: string; class: string; facts: CompanyFact[]; expect: "OB020" | string[] };
export type AdversarialFile = {
  now: string;
  render: RenderCtx;
  companyFacts: Record<string, CompanyFact[]>;
  sheets: Record<string, SheetJson>;
  loader: LoaderCase[];
  cases: Case[];
};

export const FIXTURES = JSON.parse(readFileSync("tests/fixtures/outreach/adversarial.json", "utf8")) as AdversarialFile;
export const NOW = new Date(FIXTURES.now);
export const RENDER: RenderCtx = FIXTURES.render;
export const DANA = "00000000-0000-4000-8000-00000000da0a";
export const SAM = "00000000-0000-4000-8000-000000005a30";

/** A named sheet with its company facts loaded as the writer sees them on NOW. */
export function sheetOf(name = "harbor", companyFacts?: string): FactSheet {
  const { companyFacts: set, ...rest } = structuredClone(FIXTURES.sheets[name]!);
  return { ...rest, company: loadCompanyFacts(NOW, FIXTURES.companyFacts[companyFacts ?? set]!) };
}

export const draftCtx = (over: Partial<CheckCtx> = {}): CheckCtx => ({
  kind: "draft", step: 1, earlierStepSent: false, conversationOnRecord: false, names: [], replyText: null, ...over,
});
export const answerCtx = (over: Partial<CheckCtx> = {}): CheckCtx => draftCtx({ kind: "answer", earlierStepSent: true, conversationOnRecord: true, ...over });

/** A phrase sentence, its slots given as an object for brevity. */
export const P = (phrase: string, slots: Record<string, string> = {}) => ({ phrase, slots: Object.entries(slots).map(([name, value]) => ({ name, value })) });

/** A first email: the greeting, the intro, one sentence and the close, under the site subject. */
export const firstEmail = (sentence: DraftSentence): DraftStructure => ({
  subject: P("subject_site", { business_name: "Harbor Air" }),
  sentences: [P("greet_team", { business_name: "Harbor Air" }), P("intro", { sender_first_name: "Dana", company_name: "Trifecta" }), sentence, P("close_reply")],
});

/** An answer to a reply: one free sentence and the close. */
export const answerOf = (text: string): DraftStructure => ({
  subject: { text: "Re: A question for Harbor Air", facts: [] },
  sentences: [{ text, facts: [] }, P("close_reply")],
});
