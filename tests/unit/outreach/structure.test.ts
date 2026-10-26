// Task R6b-1 (spec "Structured writing" 4 to 6): the model's output schema, the renderer, the canonical text and its hash.
import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { canonicalText, contentSha256, type DraftStructure, draftStructureSchema, renderDraft } from "@/lib/outreach/structure";
import { firstEmail, RENDER, sheetOf } from "./writing";

const sheet = sheetOf("harbor", "local");
const fact = (text: string, facts = ["finding:5001"]) => ({ text, facts });
const valid: DraftStructure = firstEmail(fact("We did not find a way to book online on the 7 pages we read on Oct 25."));

test("the schema takes a library subject or one fact-bound line, and phrase or fact sentences", () => {
  expect(draftStructureSchema.parse(valid)).toEqual(valid);
  expect(draftStructureSchema.safeParse({ ...valid, subject: { text: "Online booking at Harbor Air", facts: ["finding:5001"] } }).success).toBe(true);
});

test("at most 5 fact sentences", () => {
  const sentences = Array.from({ length: 6 }, () => fact("No online booking."));
  expect(draftStructureSchema.safeParse({ ...valid, sentences: sentences.slice(0, 5) }).success).toBe(true);
  expect(draftStructureSchema.safeParse({ ...valid, sentences }).success).toBe(false);
});

test("a subject of at most 60 characters, as written or as filled", () => {
  expect(draftStructureSchema.safeParse({ ...valid, subject: { text: "x".repeat(60), facts: ["finding:5001"] } }).success).toBe(true);
  expect(draftStructureSchema.safeParse({ ...valid, subject: { text: "x".repeat(61), facts: ["finding:5001"] } }).success).toBe(false);
  expect(draftStructureSchema.safeParse({ ...valid, subject: { phrase: "subject_question", slots: { business_name: "B".repeat(46) } } }).success).toBe(false);
});

test("at most 120 words in the body, phrases counted as filled", () => {
  const words = (n: number) => Array.from({ length: n }, () => "word").join(" ");
  // the greeting (4 words with the name), the intro (4) and the close (9) leave 103 for the fact sentence
  expect(draftStructureSchema.safeParse(firstEmail(fact(words(103)))).success).toBe(true);
  expect(draftStructureSchema.safeParse(firstEmail(fact(words(104)))).success).toBe(false);
});

test("no other keys, and a sentence is one shape or the other", () => {
  expect(draftStructureSchema.safeParse({ ...valid, note: "x" }).success).toBe(false);
  expect(draftStructureSchema.safeParse({ ...valid, sentences: [{ phrase: "intro", slots: {}, text: "x", facts: [] }] }).success).toBe(false);
  expect(draftStructureSchema.safeParse({ ...valid, sentences: [] }).success).toBe(false);
});

test("the renderer fills the slots, lays out greeting, body and close, and builds the footer itself", () => {
  const r = renderDraft(valid, sheet, RENDER);
  expect(r.subject).toBe("A question for Harbor Air");
  expect(r.sentences).toEqual([
    { text: "Hi Harbor Air team,", paragraph: 0 },
    { text: "I'm Dana at Trifecta.", paragraph: 1 },
    { text: "We did not find a way to book online on the 7 pages we read on Oct 25.", paragraph: 1 },
    { text: "If it would help, just reply to this email.", paragraph: 2 },
  ]);
  expect(r.footer).toBe(
    "Dana Reyes, Trifecta, 100 Example Way, Tampa, FL 33602. This is a sales email from Trifecta. Why you got it: we looked at harbor-air.example on Oct 25, 2026. " +
      'Not interested? Reply "stop" or use this link and we will not email you again: https://unsubscribe.example/u/TOKEN.',
  );
  expect(r.sender).toBe("Dana");
});

test("the canonical text: subject, a blank line, sentences joined by spaces, blank lines between paragraphs; no footer", () => {
  expect(canonicalText(renderDraft(valid, sheet, RENDER))).toBe(
    "A question for Harbor Air\n\nHi Harbor Air team,\n\nI'm Dana at Trifecta. We did not find a way to book online on the 7 pages we read on Oct 25.\n\n" +
      "If it would help, just reply to this email.",
  );
});

test("the hash is SHA-256 of the canonical text, and excludes the footer", () => {
  const withFooterA = renderDraft(valid, sheet, RENDER);
  const withFooterB = renderDraft(valid, sheet, { ...RENDER, unsubscribeLink: "https://unsubscribe.example/u/OTHER" });
  expect(withFooterA.footer).not.toBe(withFooterB.footer);
  expect(contentSha256(withFooterA)).toBe(contentSha256(withFooterB));
  expect(contentSha256(withFooterA)).toBe(createHash("sha256").update(canonicalText(withFooterA), "utf8").digest("hex"));
});

test("NFC, trimming and collapsed whitespace give one hash; other words give another", () => {
  const r = renderDraft(firstEmail(fact("Caf\u{E9} owners book online.")), sheet, RENDER);
  const decomposed = { ...r, sentences: r.sentences.map((s) => ({ ...s, text: s.text.replace("\u{E9}", "e\u{301}") })) };
  const spaced = { ...r, subject: `  ${r.subject}  `, sentences: r.sentences.map((s) => ({ ...s, text: s.text.replace(/ /g, " \t ") })) };
  expect(contentSha256(decomposed)).toBe(contentSha256(r));
  expect(contentSha256(spaced)).toBe(contentSha256(r));
  expect(contentSha256(renderDraft(firstEmail(fact("Cafe owners book online.")), sheet, RENDER))).not.toBe(contentSha256(r));
});
