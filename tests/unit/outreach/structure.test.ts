// Task R6b-1 (spec "Structured writing" 4 to 6; fix round 1, EN444): the model's output schema, the renderer, the canonical text and its hash.
import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { z } from "zod";
import { canonicalText, contentSha256, type DraftStructure, draftStructureSchema, renderDraft } from "@/lib/outreach/structure";
import { firstEmail, P, RENDER, sheetOf } from "./writing";

const sheet = sheetOf("harbor", "local");
const fact = (text: string, facts = ["finding:5001"]) => ({ text, facts });
const valid: DraftStructure = firstEmail(fact("On the 7 pages we read on your site on Oct 25, there was no way to book online."));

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
  expect(draftStructureSchema.safeParse({ ...valid, subject: P("subject_question", { business_name: "B".repeat(46) }) }).success).toBe(false);
});

test("at most 120 words in the body, phrases counted as filled", () => {
  const words = (n: number) => Array.from({ length: n }, () => "word").join(" ");
  // the greeting (4 words with the name), the intro (4) and the close (9) leave 103 for the fact sentence
  expect(draftStructureSchema.safeParse(firstEmail(fact(words(103)))).success).toBe(true);
  expect(draftStructureSchema.safeParse(firstEmail(fact(words(104)))).success).toBe(false);
});

test("no other keys, and a sentence is one shape or the other", () => {
  expect(draftStructureSchema.safeParse({ ...valid, note: "x" }).success).toBe(false);
  expect(draftStructureSchema.safeParse({ ...valid, sentences: [{ phrase: "intro", slots: [], text: "x", facts: [] }] }).success).toBe(false);
  expect(draftStructureSchema.safeParse({ ...valid, sentences: [] }).success).toBe(false);
  expect(draftStructureSchema.safeParse({ ...valid, sentences: [{ phrase: "intro", slots: { sender_first_name: "Dana" } }] }).success).toBe(false); // review M7
});

// review I4: a subject and a sentence are each one line, with no control character
test.each(["a\nb", "a\r\nb", "a\tb", "a\u{85}b", "a\u{2028}b", "a\u{2029}b", "a\u{7}b"])("a line break or control character %j is refused", (text) => {
  expect(draftStructureSchema.safeParse({ ...valid, subject: { text, facts: ["finding:5001"] } }).success).toBe(false);
  expect(draftStructureSchema.safeParse(firstEmail(fact(text))).success).toBe(false);
});

// review M7: strict tool use needs every object closed (additionalProperties false) and no record
test("the schema's JSON form closes every object, so strict tool use can carry it", () => {
  const objects: Record<string, unknown>[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === "object") {
      const o = node as Record<string, unknown>;
      if (o.type === "object") objects.push(o);
      Object.values(o).forEach(walk);
    }
  };
  walk(z.toJSONSchema(draftStructureSchema));
  expect(objects.length).toBeGreaterThan(3);
  for (const o of objects) {
    expect(o.additionalProperties).toBe(false);
    expect(o.propertyNames).toBeUndefined();
  }
});

test("the renderer fills the slots, lays out greeting, body and close, and builds the footer itself", () => {
  const r = renderDraft(valid, sheet, RENDER);
  expect(r.subject).toBe("About the Harbor Air website");
  expect(r.sentences).toEqual([
    { text: "Hi Harbor Air team,", paragraph: 0, facts: null },
    { text: "I'm Dana at Trifecta.", paragraph: 1, facts: null },
    { text: "On the 7 pages we read on your site on Oct 25, there was no way to book online.", paragraph: 1, facts: ["finding:5001"] },
    { text: "If it would help, just reply to this email.", paragraph: 2, facts: null },
  ]);
  expect(r.subjectFacts).toBeNull(); // Task R6b-3: a library subject states no fact of its own
  expect(r.body).toBe("Hi Harbor Air team,\n\nI'm Dana at Trifecta. On the 7 pages we read on your site on Oct 25, there was no way to book online.\n\nIf it would help, just reply to this email.");
  expect(r.footer).toBe(
    "Dana Reyes, Trifecta, 100 Example Way, Tampa, FL 33602. This is a sales email from Trifecta. Why you got it: we looked at harbor-air.example on Oct 25, 2026. " +
      'Not interested? Reply "stop" or use this link and we will not email you again: https://unsubscribe.example/u/TOKEN.',
  );
  expect([r.sender, r.senderPersonId, r.companyName, r.previous]).toEqual(["Dana", RENDER.sender!.personId, "Trifecta", null]);
});

// review M9: "we looked at {site} on {date}" is the newest day the site itself was read, never a call or a listing check
test("the footer's day is the newest site-read finding's, not a newer call or listing finding's", () => {
  const later = { ...sheet, facts: [...sheet.facts, { ...sheet.facts.find((f) => f.key === "call_not_answered")!, id: "finding:5099", date: "2026-10-26" }] };
  expect(renderDraft(valid, later, RENDER).footer).toContain("we looked at harbor-air.example on Oct 25, 2026.");
  const noSite = { ...sheet, facts: sheet.facts.filter((f) => f.kind !== "finding" || f.check === "response" || f.check === "reviews") };
  expect(renderDraft(valid, noSite, RENDER).footer).toBeNull();
});

// review I4: the hash covers the exact bytes that are sent, with no whitespace collapsing
test("the canonical text is the subject, a blank line and the body exactly as sent; no footer", () => {
  const r = renderDraft(valid, sheet, RENDER);
  expect(canonicalText(r)).toBe(`${r.subject}\n\n${r.body}`);
  expect(canonicalText(r)).not.toContain("Not interested");
});

test("the hash is SHA-256 of the canonical text, excludes the footer, and changes with any byte of the body", () => {
  const withFooterA = renderDraft(valid, sheet, RENDER);
  const withFooterB = renderDraft(valid, sheet, { ...RENDER, unsubscribeLink: "https://unsubscribe.example/u/OTHER" });
  expect(withFooterA.footer).not.toBe(withFooterB.footer);
  expect(contentSha256(withFooterA)).toBe(contentSha256(withFooterB));
  expect(contentSha256(withFooterA)).toBe(createHash("sha256").update(canonicalText(withFooterA), "utf8").digest("hex"));
  const spaced = renderDraft(firstEmail(fact("On the 7 pages we read on your site on Oct 25,  there was no way to book online.")), sheet, RENDER);
  expect(contentSha256(spaced)).not.toBe(contentSha256(withFooterA));
});

test("the renderer writes NFC, so a decomposed letter is sent, checked and hashed as the composed one", () => {
  const composed = renderDraft(firstEmail(fact("Caf\u{E9} owners book online.")), sheet, RENDER);
  const decomposed = renderDraft(firstEmail(fact("Cafe\u{301} owners book online.")), sheet, RENDER);
  expect(decomposed.sentences[2]!.text).toBe("Caf\u{E9} owners book online.");
  expect(contentSha256(decomposed)).toBe(contentSha256(composed));
});
