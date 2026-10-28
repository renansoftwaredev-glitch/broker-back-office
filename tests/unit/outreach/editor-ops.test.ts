// Task R6b-4 (spec "The structured editor"): what the editor does to a draft's structure, pure. Editing a fact row's words keeps its bound
// facts; binding toggles one fact; a phrase row takes another phrase in its place; rows add, remove and move; the subject is a library line
// or one line tied to facts. Nothing ever becomes free text: a row is always a phrase with slots or words bound to facts.
import { describe, expect, test } from "vitest";
import { addRow, insertAt, moveAt, moveRow, removeAt, removeRow, setSubject, setText, swapPhrase, toggleFact, type Structure } from "@/components/prospecting/editor/ops";

const draft = (): Structure => ({
  subject: { phrase: "subject_site", slots: [{ name: "business_name", value: "Kestrel Air" }] },
  sentences: [
    { phrase: "greet_team", slots: [{ name: "business_name", value: "Kestrel Air" }] },
    { text: "Your site has no way to book online.", facts: ["finding:4", "finding:5"] },
    { phrase: "close_reply", slots: [] },
  ],
});

describe("a fact row", () => {
  test("its words change and its bound facts stay", () => {
    const next = setText(draft(), 1, "There is no way to book online on your site.");
    expect(next.sentences[1]).toEqual({ text: "There is no way to book online on your site.", facts: ["finding:4", "finding:5"] });
  });
  test("the subject line's words change and its facts stay", () => {
    const lined = setSubject(draft(), { text: "No online booking", facts: ["finding:4"] });
    expect(setText(lined, -1, "No online booking at Kestrel Air").subject).toEqual({ text: "No online booking at Kestrel Air", facts: ["finding:4"] });
  });
  test("a phrase row has no words to change", () => {
    expect(setText(draft(), 0, "Hello there")).toEqual(draft());
  });
  test("binding toggles one fact, on a fact row or the subject line", () => {
    expect(toggleFact(draft(), 1, "fact:9").sentences[1]).toEqual({ text: "Your site has no way to book online.", facts: ["finding:4", "finding:5", "fact:9"] });
    expect(toggleFact(draft(), 1, "finding:4").sentences[1]).toEqual({ text: "Your site has no way to book online.", facts: ["finding:5"] });
    expect(toggleFact(setSubject(draft(), { text: "No online booking", facts: [] }), -1, "finding:4").subject).toEqual({ text: "No online booking", facts: ["finding:4"] });
    expect(toggleFact(draft(), 0, "finding:4")).toEqual(draft());
  });
});

test("a phrase row takes another phrase in its place", () => {
  const next = swapPhrase(draft(), 0, { phrase: "greet_name", slots: [{ name: "first_name", value: "Rafael" }] });
  expect(next.sentences.map((s) => ("phrase" in s ? s.phrase : s.text))).toEqual(["greet_name", "Your site has no way to book online.", "close_reply"]);
  expect(swapPhrase(draft(), 1, { phrase: "greet_name", slots: [] })).toEqual(draft());
});

describe("rows", () => {
  test("add a phrase or a fact sentence, at the end or before the close", () => {
    expect(addRow(draft(), { text: "", facts: [] }).sentences).toHaveLength(4);
    expect(addRow(draft(), { phrase: "ask_send", slots: [{ name: "n", value: "2" }] }, 2).sentences.map((s) => ("phrase" in s ? s.phrase : "fact"))).toEqual(["greet_team", "fact", "ask_send", "close_reply"]);
  });
  test("remove one", () => {
    expect(removeRow(draft(), 1).sentences.map((s) => ("phrase" in s ? s.phrase : "fact"))).toEqual(["greet_team", "close_reply"]);
  });
  test("move up or down, never past either end", () => {
    const names = (s: Structure) => s.sentences.map((r) => ("phrase" in r ? r.phrase : "fact"));
    expect(names(moveRow(draft(), 1, -1))).toEqual(["fact", "greet_team", "close_reply"]);
    expect(names(moveRow(draft(), 1, 1))).toEqual(["greet_team", "close_reply", "fact"]);
    expect(moveRow(draft(), 0, -1)).toEqual(draft());
    expect(moveRow(draft(), 2, 1)).toEqual(draft());
  });
  test("nothing changes the draft it was given", () => {
    const given = draft();
    setText(given, 1, "Other words.");
    toggleFact(given, 1, "fact:9");
    moveRow(given, 1, -1);
    removeRow(given, 0);
    expect(given).toEqual(draft());
  });
});

// Fix round 1 (EN467, B5): each row has a stable key that follows it through every move, removal and addition, so focus stays with its row
test("the rows' keys follow them", () => {
  const keys = ["a", "b", "c"];
  expect(moveAt(keys, 1, -1)).toEqual(["b", "a", "c"]);
  expect(moveAt(keys, 2, 1)).toEqual(keys);
  expect(removeAt(keys, 0)).toEqual(["b", "c"]);
  expect(insertAt(keys, "d", 1)).toEqual(["a", "d", "b", "c"]);
  expect(keys).toEqual(["a", "b", "c"]);
});
