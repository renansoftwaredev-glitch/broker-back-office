// Task R6d-1 (spec R6d "The yes flow" 4: a person's answer within 2 business hours of Trifecta's own hours and zone; Screen decisions, mock
// replies.html): the Replies board's groups, the 2-business-hour clock and its words.
import { describe, expect, test } from "vitest";
import { answerDue, clockWords, groupOf, needsLine } from "@/lib/outreach/replies/board";

const ZONE = "America/New_York";
const WEEKDAYS = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, opens: "09:00", closes: "17:00" }));
const at = (iso: string) => new Date(iso);

describe("answerDue: 2 business hours of the account's own hours", () => {
  test("inside the hours: 2 hours later", () => {
    expect(answerDue(at("2026-10-27T14:00:00Z"), WEEKDAYS, [], ZONE).toISOString()).toBe("2026-10-27T16:00:00.000Z"); // Tue 10:00 → 12:00
  });
  test("near closing: the rest the next open morning", () => {
    expect(answerDue(at("2026-10-27T20:30:00Z"), WEEKDAYS, [], ZONE).toISOString()).toBe("2026-10-28T14:30:00.000Z"); // Tue 16:30 → Wed 10:30
  });
  test("on a weekend or before opening: from the next opening", () => {
    expect(answerDue(at("2026-10-31T15:00:00Z"), WEEKDAYS, [], ZONE).toISOString()).toBe("2026-11-02T16:00:00.000Z"); // Sat → Mon 11:00 (EST)
    expect(answerDue(at("2026-10-27T11:00:00Z"), WEEKDAYS, [], ZONE).toISOString()).toBe("2026-10-27T15:00:00.000Z"); // Tue 7:00 → 11:00
  });
  test("a closed day is skipped", () => {
    expect(answerDue(at("2026-10-27T20:30:00Z"), WEEKDAYS, [{ starts_on: "2026-10-28", ends_on: "2026-10-28", repeats_yearly: false }], ZONE).toISOString())
      .toBe("2026-10-29T14:30:00.000Z");
  });
  test("no hours set: 2 hours from the reply", () => {
    expect(answerDue(at("2026-10-31T15:00:00Z"), [], [], ZONE).toISOString()).toBe("2026-10-31T17:00:00.000Z");
  });
});

describe("clockWords", () => {
  const now = at("2026-10-27T14:00:00Z");
  test("time left in hours and minutes, then past", () => {
    expect(clockWords(at("2026-10-27T15:05:00Z"), now)).toEqual({ text: "1 h 05 min left", late: false });
    expect(clockWords(at("2026-10-27T14:40:00Z"), now)).toEqual({ text: "40 min left", late: false });
    expect(clockWords(at("2026-10-27T14:00:30Z"), now)).toEqual({ text: "1 min left", late: false });
    expect(clockWords(at("2026-10-27T16:00:00Z"), now)).toEqual({ text: "2 h 00 min left", late: false });
    expect(clockWords(now, now)).toEqual({ text: "Past 2 business hours", late: true });
    expect(clockWords(at("2026-10-27T13:00:00Z"), now)).toEqual({ text: "Past 2 business hours", late: true });
  });
});

describe("groupOf", () => {
  test("positive or not labelled yet: a person answers (Needs you), until they did or a call is booked", () => {
    for (const label of [null, "interested", "wants_time", "question"] as const) {
      expect(groupOf(label, { answered: false, booked: false })).toBe("needs");
      expect(groupOf(label, { answered: true, booked: false })).toBe("waiting");
      expect(groupOf(label, { answered: true, booked: true })).toBe("booked");
    }
  });
  test("not now waits on them; every other label is closed", () => {
    expect(groupOf("not_now", { answered: false, booked: false })).toBe("waiting");
    // fix round (EN479 I3): once the day they gave has come, a person writes again from Needs you, until they did or a call is booked
    expect(groupOf("not_now", { answered: false, booked: false, waitCame: true })).toBe("needs");
    expect(groupOf("not_now", { answered: true, booked: false, waitCame: true })).toBe("waiting");
    expect(groupOf("not_now", { answered: false, booked: true, waitCame: true })).toBe("booked");
    expect(groupOf("out_of_office", { answered: false, booked: false, waitCame: true })).toBe("closed");
    for (const label of ["not_interested", "wrong_person", "out_of_office", "auto_reply", "spam", "stop"] as const) {
      expect(groupOf(label, { answered: false, booked: false })).toBe("closed");
      expect(groupOf(label, { answered: true, booked: true })).toBe("closed");
    }
  });
});

describe("needsLine", () => {
  test("how many need an answer, and how many are past the 2 business hours", () => {
    expect(needsLine(3, 1)).toBe("3 replies need an answer. The aim is a person's answer within 2 business hours; 1 is past it.");
    expect(needsLine(3, 2)).toBe("3 replies need an answer. The aim is a person's answer within 2 business hours; 2 are past it.");
    expect(needsLine(1, 0)).toBe("1 reply needs an answer. The aim is a person's answer within 2 business hours.");
    expect(needsLine(0, 0)).toBe("No reply needs an answer now.");
  });
});
