// Task R6b-1 (spec "Structured writing" 4 to 6): the model's output (a tool call with this schema), the renderer that builds the email and its
// footer, and the canonical text whose SHA-256 the send gate compares (EN428 C4: the check row keeps it). The footer is excluded from the
// hash: its unsubscribe token differs per message, and the gate checks it on its own.
// ponytail: node:crypto keeps contentSha256 on the server; the editor (R6b-4) renders in the browser and hashes on save.
import { createHash } from "node:crypto";
import { z } from "zod";
import { dayWords } from "@/lib/format";
import type { FactSheet } from "./fact-sheet";
import { type Phrase, phraseOf, subjectOf } from "./phrases";

const id = z.string().regex(/^[a-z_]{1,40}$/);
const slots = z.record(id, z.string().max(200));
const phraseSentence = z.strictObject({ phrase: id, slots });
const factSentence = z.strictObject({ text: z.string().min(1).max(600), facts: z.array(z.string().max(80)).max(10) });

export const MAX_FACT_SENTENCES = 5;
export const MAX_WORDS = 120;
export const MAX_SUBJECT = 60;

const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all);
const phraseText = (s: { phrase: string; slots: Record<string, string> }) => fill(phraseOf(s.phrase)?.text ?? "", s.slots);
const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** The writer's output: a library subject or one fact-bound line, and sentences that are each a library phrase or bound to facts. */
export const draftStructureSchema = z
  .strictObject({
    subject: z.union([phraseSentence, z.strictObject({ text: z.string().min(1).max(MAX_SUBJECT), facts: z.array(z.string().max(80)).max(10) })]),
    sentences: z.array(z.union([phraseSentence, factSentence])).min(1).max(20),
  })
  .check((ctx) => {
    const { subject, sentences } = ctx.value;
    const issue = (message: string, path: (string | number)[]) => ctx.issues.push({ code: "custom", message, input: ctx.value, path });
    if (sentences.filter((s) => "text" in s).length > MAX_FACT_SENTENCES) issue(`At most ${MAX_FACT_SENTENCES} fact sentences.`, ["sentences"]);
    const words = sentences.reduce((n, s) => n + countWords("text" in s ? s.text : phraseText(s)), 0);
    if (words > MAX_WORDS) issue(`At most ${MAX_WORDS} words.`, ["sentences"]);
    if ("phrase" in subject && fill(subjectOf(subject.phrase)?.text ?? "", subject.slots).length > MAX_SUBJECT) {
      issue(`A subject of at most ${MAX_SUBJECT} characters.`, ["subject"]);
    }
  });

export type DraftStructure = z.infer<typeof draftStructureSchema>;
export type DraftSentence = DraftStructure["sentences"][number];

/** What the renderer takes from the run and the mailbox, never from the writer. */
export type RenderCtx = {
  sender: { firstName: string; name: string } | null; // a real person on the account
  postalAddress: string | null;
  unsubscribeLink: string;
  previousSendDay: string | null; // when an earlier step was really sent ("Tuesday, Oct 20")
  colleagueFirstName: string | null; // the colleague whose mailbox wrote before (followup_colleague)
};

export type RenderedDraft = {
  subject: string;
  sentences: { text: string; paragraph: number }[]; // in the structure's order
  footer: string | null; // null when a part is missing: the sender, company_name, the postal address, the site or the day we looked
  sender: string | null;
  previousSendDay: string | null;
  colleagueFirstName: string | null;
};

/** The footer (spec "Footer"; EN424): the sender, the company name, the postal address, why they got it, and the way out. */
function footer(sheet: FactSheet, ctx: RenderCtx): string | null {
  const company = sheet.company.find((f) => f.id === "company_name")?.value;
  const lookedOn = sheet.facts.filter((f) => f.kind === "finding").map((f) => f.date).sort().at(-1);
  if (!company || !ctx.sender || !ctx.postalAddress || !sheet.business.domain || !lookedOn) return null;
  return (
    `${ctx.sender.name}, ${company}, ${ctx.postalAddress}. This is a sales email from ${company}. Why you got it: we looked at ${sheet.business.domain} on ` +
    `${dayWords(lookedOn)}. Not interested? Reply "stop" or use this link and we will not email you again: ${ctx.unsubscribeLink}.`
  );
}

/** Builds the email: slots filled as given (the Rules check judges them), a greeting and a close in paragraphs of their own, the footer. */
export function renderDraft(s: DraftStructure, sheet: FactSheet, ctx: RenderCtx): RenderedDraft {
  const subject = "phrase" in s.subject ? fill(subjectOf(s.subject.phrase)?.text ?? "", s.subject.slots) : s.subject.text;
  let paragraph = 0;
  let previous: Phrase | null = null;
  const sentences = s.sentences.map((sentence, i) => {
    const phrase = "phrase" in sentence ? phraseOf(sentence.phrase) : null;
    if (i > 0 && (previous?.greeting || previous?.closing || phrase?.closing)) paragraph += 1;
    previous = phrase;
    return { text: "phrase" in sentence ? phraseText(sentence) : sentence.text, paragraph };
  });
  return { subject, sentences, footer: footer(sheet, ctx), sender: ctx.sender?.firstName ?? null, previousSendDay: ctx.previousSendDay, colleagueFirstName: ctx.colleagueFirstName };
}

const norm = (text: string) => text.normalize("NFC").replace(/\s+/g, " ").trim();

/** The subject, a blank line, then the sentences joined by single spaces within a paragraph and blank lines between paragraphs. */
export function canonicalText(r: RenderedDraft): string {
  const paragraphs: string[][] = [];
  for (const s of r.sentences) if (norm(s.text)) (paragraphs[s.paragraph] ??= []).push(norm(s.text));
  return [norm(r.subject), ...paragraphs.filter(Boolean).map((p) => p.join(" "))].join("\n\n");
}

export const contentSha256 = (r: RenderedDraft): string => createHash("sha256").update(canonicalText(r), "utf8").digest("hex");
