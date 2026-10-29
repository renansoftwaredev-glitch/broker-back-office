// Task R6b-1 (spec "Structured writing" 4 to 6; fix round 1, Ruling EN444): the model's output (a tool call with this schema), the renderer that
// builds the email and its footer, and the canonical text whose SHA-256 the send gate compares (EN428 C4: the check row keeps it). The hash
// covers the subject and the body exactly as sent (review I4: no whitespace is collapsed, and no line break or control character is allowed
// in a subject or a sentence); the footer is excluded, since its unsubscribe token differs per message and the gate checks it on its own.
// ponytail: node:crypto keeps contentSha256 on the server; the editor (R6b-4) renders in the browser and hashes on save.
import { createHash } from "node:crypto";
import { z } from "zod";
import { LIGHT_CHECKS } from "@/lib/business-audit/checks";
import type { FactSheet } from "./fact-sheet";
import { renderFooter } from "./footer";
import { type Phrase, phraseOf, subjectOf } from "./phrases";

const id = z.string().regex(/^[a-z_]{1,40}$/);
const oneLine = (max: number) => z.string().min(1).max(max).regex(/^[^\p{Cc}\u{2028}\u{2029}]*$/u, "One line, with no control character.");
// review M7: slots as a list of closed objects, so strict tool use (every object closed, no record) can carry the schema
const slots = z.array(z.strictObject({ name: id, value: z.string().max(200) })).max(6);
const phraseSentence = z.strictObject({ phrase: id, slots });
const factSentence = z.strictObject({ text: oneLine(600), facts: z.array(z.string().max(80)).max(10) });

export const MAX_FACT_SENTENCES = 5;
export const MAX_WORDS = 120;
export const MAX_SUBJECT = 60;

type Slots = z.infer<typeof slots>;
/** A phrase's slot values by name (the first, when a name is given twice; the Rules check refuses that). */
export const slotMap = (given: Slots): Record<string, string> => Object.fromEntries([...given].reverse().map((s) => [s.name, s.value]));
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all);
export const phraseText = (s: { phrase: string; slots: Slots }) => fill(phraseOf(s.phrase)?.text ?? "", slotMap(s.slots));
const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** The writer's output: a library subject or one fact-bound line, and sentences that are each a library phrase or bound to facts. */
export const draftStructureSchema = z
  .strictObject({
    subject: z.union([phraseSentence, z.strictObject({ text: oneLine(MAX_SUBJECT), facts: z.array(z.string().max(80)).max(10) })]),
    sentences: z.array(z.union([phraseSentence, factSentence])).min(1).max(20),
  })
  .check((ctx) => {
    const { subject, sentences } = ctx.value;
    const issue = (message: string, path: (string | number)[]) => ctx.issues.push({ code: "custom", message, input: ctx.value, path });
    if (sentences.filter((s) => "text" in s).length > MAX_FACT_SENTENCES) issue(`At most ${MAX_FACT_SENTENCES} fact sentences.`, ["sentences"]);
    const words = sentences.reduce((n, s) => n + countWords("text" in s ? s.text : phraseText(s)), 0);
    if (words > MAX_WORDS) issue(`At most ${MAX_WORDS} words.`, ["sentences"]);
    if ("phrase" in subject && fill(subjectOf(subject.phrase)?.text ?? "", slotMap(subject.slots)).length > MAX_SUBJECT) {
      issue(`A subject of at most ${MAX_SUBJECT} characters.`, ["subject"]);
    }
  });

export type DraftStructure = z.infer<typeof draftStructureSchema>;
export type DraftSentence = DraftStructure["sentences"][number];

/** The lead's earlier sent message a follow-up phrase stands on (review C1): its id, the day it was sent, its hook finding's topic, its sender. */
export type PreviousSend = { messageId: number; sentDay: string; topic: string; senderPersonId: string; senderFirstName: string };

/** What the renderer takes from the run, the mailbox and the sent messages, never from the writer. */
export type RenderCtx = {
  sender: { personId: string; firstName: string; name: string } | null; // a real person on the account, who sends from this mailbox
  postalAddress: string | null;
  unsubscribeLink: string;
  previous: PreviousSend | null; // the newest step this lead was really sent, if any
  replying?: true; // Task R6d-2: an answer to a reply, in its thread: the subject is shown as "Re: {subject}"
  // Task R6d-2 fix round 2 (Ruling EN482 R1): an answer's footer names the newest day we read the site, whatever its age (YYYY-MM-DD); the
  // sheet keeps only current findings, so a reply answered weeks later still has the day it was read
  siteReadOn?: string | null;
};

export type RenderedDraft = {
  subject: string;
  subjectFacts: string[] | null; // Task R6b-3: the fact ids a fact-bound subject states (null: a library subject), for the Fact check
  sentences: { text: string; paragraph: number; facts: string[] | null }[]; // in the structure's order, NFC; facts: as subjectFacts
  body: string; // exactly what is sent above the footer: sentences joined by spaces, paragraphs by a blank line
  footer: string | null; // null when a part is missing: the sender, company_name, the postal address, the site or a day the site was read
  companyName: string | null;
  sender: string | null; // the sender's first name
  senderName: string | null; // the sender's name as the footer writes it
  senderPersonId: string | null;
  previous: PreviousSend | null;
};

// The checks that read the prospect's site (light and full audits); a call or a listing check is not a day "we looked at {site}" (review M9).
const SITE_CHECKS: readonly string[] = LIGHT_CHECKS;

/** The newest day we read the lead's site (YYYY-MM-DD), the footer's "we looked at {site} on {date}", or null. */
export const siteReadOn = (sheet: FactSheet): string | null =>
  sheet.facts.filter((f) => f.kind === "finding" && f.check !== null && SITE_CHECKS.includes(f.check)).map((f) => f.date).sort().at(-1) ?? null;

/** The footer (spec "Footer"; EN424): the sender, the company name, the postal address, why they got it, and the way out (Task R6c-3: renderFooter). */
function footer(sheet: FactSheet, ctx: RenderCtx, company: string | null): string | null {
  const lookedOn = ctx.siteReadOn ?? siteReadOn(sheet);
  if (!company || !ctx.sender || !ctx.postalAddress || !sheet.business.domain || !lookedOn) return null;
  try {
    return renderFooter({ person: ctx.sender.name, companyName: company, postal: ctx.postalAddress, site: sheet.business.domain, date: lookedOn, link: ctx.unsubscribeLink });
  } catch {
    return null; // a part that is not one line: no footer, as for a missing part
  }
}

/** Builds the email in NFC: slots filled as given (the Rules check judges them), a greeting and a close in paragraphs of their own, the footer. */
export function renderDraft(s: DraftStructure, sheet: FactSheet, ctx: RenderCtx): RenderedDraft {
  const subject = `${ctx.replying ? "Re: " : ""}${"phrase" in s.subject ? fill(subjectOf(s.subject.phrase)?.text ?? "", slotMap(s.subject.slots)) : s.subject.text}`.normalize("NFC");
  let paragraph = 0;
  let previous: Phrase | null = null;
  const sentences = s.sentences.map((sentence, i) => {
    const phrase = "phrase" in sentence ? phraseOf(sentence.phrase) : null;
    if (i > 0 && (previous?.greeting || previous?.closing || phrase?.closing)) paragraph += 1;
    previous = phrase;
    return { text: ("phrase" in sentence ? phraseText(sentence) : sentence.text).normalize("NFC"), paragraph, facts: "facts" in sentence ? sentence.facts : null };
  });
  const paragraphs: string[][] = [];
  for (const { text, paragraph: p } of sentences) if (text) (paragraphs[p] ??= []).push(text);
  const company = sheet.company.find((f) => f.id === "company_name")?.value ?? null;
  return {
    subject,
    subjectFacts: "facts" in s.subject ? s.subject.facts : null,
    sentences,
    body: paragraphs.filter(Boolean).map((p) => p.join(" ")).join("\n\n"),
    footer: footer(sheet, ctx, company)?.normalize("NFC") ?? null,
    companyName: company,
    sender: ctx.sender?.firstName ?? null,
    senderName: ctx.sender?.name ?? null,
    senderPersonId: ctx.sender?.personId ?? null,
    previous: ctx.previous,
  };
}

/** The subject, a blank line, then the body: the exact text sent above the footer. */
export const canonicalText = (r: RenderedDraft): string => `${r.subject}\n\n${r.body}`;

export const contentSha256 = (r: RenderedDraft): string => createHash("sha256").update(canonicalText(r), "utf8").digest("hex");
