// What the Fact check reads (R6b-3), built in one place, and its hash (R6b-4 fix round 1, EN467 B7). Pure, with no model client: the
// checks seam (checks-pipeline.ts) hashes a draft's input with it, and the demo scripts load that seam outside Next (merge gate, EN469:
// fact-check.ts imports the model's server-only step).
import { createHash } from "node:crypto";
import type { CompanyFact } from "./company-facts";
import type { FactSheet, SheetFact } from "./fact-sheet";
import type { RenderedDraft } from "./structure";

// Each fact by name: what it says, its day, where it came from and, for a finding, the need it shows. Nothing else of the sheet is sent.
const sheetFact = (f: SheetFact) => ({ id: f.id, text: f.text, date: f.date, source: f.source, need: f.need });
const companyFact = (f: CompanyFact) => ({ id: f.id, text: f.value, date: f.confirmedOn, source: "company fact", need: null });

/** What the Fact check's two passes read, built in one place: the lines it judges, the sentence pass's input and the whole-email pass's. */
export function factInputs(sheet: FactSheet, r: RenderedDraft) {
  const byId = new Map<string, ReturnType<typeof sheetFact>>([...sheet.facts.map((f) => [f.id, sheetFact(f)] as const), ...sheet.company.map((f) => [f.id, companyFact(f)] as const)]);
  const lines = [
    ...(r.subjectFacts ? [{ line: "subject", label: "Subject", text: r.subject, facts: r.subjectFacts }] : []),
    ...r.sentences.flatMap((s, i) => (s.facts ? [{ line: `sentence ${i + 1}`, label: `Sentence ${i + 1}`, text: s.text, facts: s.facts }] : [])),
  ];
  const context = {
    business: { name: sheet.business.name, city: sheet.business.city, county: sheet.business.county, state: sheet.business.state, trade: sheet.trade?.name ?? null, area: sheet.area?.name ?? null },
    sender_first_name: r.sender,
  };
  const items = lines.map((l, item) => ({ item, line: l.line, text: l.text, facts: l.facts.flatMap((id) => byId.get(id) ?? []) }));
  return {
    lines,
    sentenceInput: { ...context, items },
    emailInput: { ...context, company_facts: sheet.company.map((f) => ({ id: f.id, value: f.value })), facts: sheet.facts.map(sheetFact), email: { subject: r.subject, sentences: r.sentences.map((s) => s.text) } },
  };
}

/**
 * Task R6b-4 fix round 1 (EN467, B7): SHA-256 of exactly what the Fact check's two passes would read for this draft (the prompts are fixed
 * text). A person's save keeps an earlier answer only when this matches the hash stored with it (outreach_checks.fact_input_sha256).
 */
export function factInputSha256(sheet: FactSheet, r: RenderedDraft): string {
  const { sentenceInput, emailInput } = factInputs(sheet, r);
  return createHash("sha256").update(JSON.stringify([sentenceInput, emailInput]), "utf8").digest("hex");
}
