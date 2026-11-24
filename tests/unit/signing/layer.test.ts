import { expect, test } from "vitest";
import { finishLines, type FormState, hasSignature, type LayerField, leftToDo, leftWords } from "@/lib/signing/layer";

// Task ES-2b (item 1): the signer page's layer: what is left, in the order Next goes through it, and what the Finish dialog lists.
const field = (id: number, kind: LayerField["kind"], page: number, y: number, extra: Partial<LayerField> = {}): LayerField => ({
  id, kind, page, y, x: 0.1, label: null, required: true, prefill: null, ...extra,
});
const FIELDS = [
  field(3, "signature", 2, 0.8),
  field(1, "text", 1, 0.3, { label: "Company name" }),
  field(2, "initials", 1, 0.9),
  field(4, "checkbox", 1, 0.5, { label: "I read the terms", required: false }),
  field(5, "text", 1, 0.1, { prefill: "contact.email" }), // filled in from the record: never the signer's
  field(6, "date_signed", 2, 0.85),
];
const state = (over: Partial<FormState> = {}): FormState => ({ values: {}, placed: new Set(), consent: false, name: "", method: "typed", drawn: false, ...over });

test("everything left, in page order, with the name asked before the first press", () => {
  expect(leftToDo(FIELDS, state()).map((t) => t.key)).toEqual(["field-1", "name", "place-2", "place-3", "consent"]);
  expect(leftWords(5)).toBe("5 left");
});

test("a typed name, then a press on each signature and initials box, one at a time", () => {
  const typed = state({ name: "Casey Signer", values: { 1: "Casey Co" } });
  expect(leftToDo(FIELDS, typed).map((t) => t.key)).toEqual(["place-2", "place-3", "consent"]);
  expect(leftToDo(FIELDS, { ...typed, placed: new Set([2]) }).map((t) => t.key)).toEqual(["place-3", "consent"]);
  expect(leftToDo(FIELDS, { ...typed, placed: new Set([2, 3]), consent: true })).toEqual([]);
  expect(leftWords(0)).toBe("Ready to sign");
});

test("drawing: the drawing is the signature to place, and is asked for when missing", () => {
  const drawing = state({ name: "Casey Signer", method: "drawn", values: { 1: "x" }, consent: true });
  expect(hasSignature(drawing)).toBe(false);
  expect(leftToDo(FIELDS, drawing).map((t) => t.key)).toEqual(["name", "place-2", "place-3"]);
  expect(leftToDo(FIELDS, drawing)[0]!.words).toBe("Draw your signature");
  expect(leftToDo(FIELDS, { ...drawing, drawn: true, placed: new Set([2, 3]) })).toEqual([]);
  expect(leftToDo([], { ...drawing, placed: new Set() }).map((t) => t.key)).toEqual(["drawing"]);
});

test("an optional field and one filled in from the record are never left to do", () => {
  const done = state({ name: "Casey", values: { 1: "Co" }, placed: new Set([2, 3]), consent: true });
  expect(leftToDo(FIELDS, done)).toEqual([]);
  expect(leftToDo(FIELDS, { ...done, values: { 1: "   " } }).map((t) => t.key)).toEqual(["field-1"]);
});

test("the Finish dialog lists each of the signer's fields with what it will hold", () => {
  const lines = finishLines(FIELDS, { name: "Casey Signer", method: "typed", values: { 1: "Casey Co", 4: true } }, { date: "today's date" });
  expect(lines).toEqual([
    "You sign as Casey Signer, with your typed name.",
    "Company name, page 1: Casey Co",
    "I read the terms, page 1: ticked",
    "Initials, page 1: CS",
    "Signature, page 2: Casey Signer, your typed name",
    "Date signed, page 2: today's date",
  ]);
  expect(finishLines([field(1, "text", 1, 0.1, { required: false })], { name: "Casey", method: "drawn", values: {} }, { date: "d" })).toEqual([
    "You sign as Casey, with a drawn signature.",
    "Text, page 1: left empty",
  ]);
});

// fix round 1 (correctness 1): the presses are asked only once the pages are drawn; before (slow) or when they could not be shown, signing
// never waits on them: the signature goes in each box when the signer signs (the server fills every box), as without JavaScript
test("while the pages are not drawn, no box asks a press: what is left is the form's own", () => {
  const typed = state({ name: "Casey Signer", values: { 1: "Casey Co" } });
  expect(leftToDo(FIELDS, typed, { press: false }).map((t) => t.key)).toEqual(["consent"]);
  expect(leftToDo(FIELDS, state(), { press: false }).map((t) => t.key)).toEqual(["field-1", "consent", "name"]);
  expect(leftToDo(FIELDS, { ...typed, consent: true }, { press: false })).toEqual([]);
  expect(leftToDo(FIELDS, typed, { press: true }).map((t) => t.key)).toEqual(["place-2", "place-3", "consent"]);
});
