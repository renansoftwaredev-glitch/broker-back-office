// Task R6b-1: the writing core's shared test data. The sheets, company facts and render settings live in the adversarial fixture file, so the
// unit tests and the fixture runner read one set.
import { readFileSync } from "node:fs";
import { type CompanyFact, loadCompanyFacts } from "@/lib/outreach/company-facts";
import type { FactSheet } from "@/lib/outreach/fact-sheet";
import type { CheckCtx } from "@/lib/outreach/rules-check";
import type { DraftStructure, RenderCtx } from "@/lib/outreach/structure";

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

/** A named sheet with its company facts loaded as the writer sees them on NOW. */
export function sheetOf(name = "harbor", companyFacts?: string): FactSheet {
  const { companyFacts: set, ...rest } = structuredClone(FIXTURES.sheets[name]!);
  return { ...rest, company: loadCompanyFacts(NOW, FIXTURES.companyFacts[companyFacts ?? set]!) };
}

export const draftCtx = (over: Partial<CheckCtx> = {}): CheckCtx => ({ kind: "draft", step: 1, earlierStepSent: false, masks: [], ...over });
export const answerCtx = (over: Partial<CheckCtx> = {}): CheckCtx => ({ kind: "answer", step: 1, earlierStepSent: true, masks: [], ...over });

/** A first email: the greeting, the intro, one fact sentence and the close. */
export const firstEmail = (sentence: DraftStructure["sentences"][number]): DraftStructure => ({
  subject: { phrase: "subject_question", slots: { business_name: "Harbor Air" } },
  sentences: [
    { phrase: "greet_team", slots: { business_name: "Harbor Air" } },
    { phrase: "intro", slots: { sender_first_name: "Dana", company_name: "Trifecta" } },
    sentence,
    { phrase: "close_reply", slots: {} },
  ],
});

/** An answer to a reply: one free sentence and the close. */
export const answerOf = (text: string): DraftStructure => ({
  subject: { text: "Re: A question for Harbor Air", facts: [] },
  sentences: [{ text, facts: [] }, { phrase: "close_reply", slots: {} }],
});
