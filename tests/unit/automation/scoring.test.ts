import { describe, expect, test } from "vitest";
import { branchWhenSchema, CONDITION_FIELDS, describeWhen, matchesWhen, type ConditionFacts } from "@/lib/automation/conditions";
import { reasonWords, ruleSentence, SCORING_KINDS, scoringRulesSchema, SUGGESTED_SCORING_RULES } from "@/lib/automation/scoring";
import { describeFilter } from "@/lib/packs/describe";
import { segmentFilterSchema } from "@/lib/segments/schema";

// Lead scoring (Task 71): rules read as sentences, scores show their reasons in words, and the score is a filter and a branch condition.
describe("words", () => {
  test("ruleSentence reads as a sentence with no codes", () => {
    expect(ruleSentence({ event_kind: "appointment.booked", points: 10 })).toBe("When someone books an appointment, add 10 points.");
    expect(ruleSentence({ event_kind: "message.replied", points: -1 })).toBe("When someone replies, take away 1 point.");
    expect(ruleSentence({ event_kind: "payment.received", points: 1 })).toBe("When someone pays, add 1 point.");
    for (const kind of SCORING_KINDS) expect(ruleSentence({ event_kind: kind, points: 5 })).not.toMatch(/\b[a-z]+\.[a-z_]+\b|_/);
  });
  test("a reason names the points and what they did", () => {
    expect(reasonWords({ event_kind: "appointment.booked", points: 10 })).toBe("+10 booked an appointment");
    expect(reasonWords({ event_kind: "message.replied", points: -50 })).toBe("−50 replied");
    expect(reasonWords({ event_kind: "gone.kind", points: 3 })).toBe("+3 for an event that is no longer scored");
  });
  test("the suggested rules are booked +10, paid +20, clicked +5", () => {
    expect(SUGGESTED_SCORING_RULES).toEqual([
      { event_kind: "appointment.booked", points: 10 },
      { event_kind: "payment.received", points: 20 },
      { event_kind: "link.clicked", points: 5 },
    ]);
  });
  test("only kinds the engine records with a contact; a partner referral and estimates are not scored", () => {
    expect([...SCORING_KINDS]).toEqual(["appointment.booked", "payment.received", "link.clicked", "message.replied", "lead.received", "review.received"]);
  });
});

describe("saving the rules", () => {
  const parse = (rules: unknown) => scoringRulesSchema.safeParse({ client_id: 1, rules });
  test("each rule needs whole points from -100 to 100, not 0", () => {
    expect(parse([{ event_kind: "payment.received", points: 20, enabled: true }]).success).toBe(true);
    for (const points of [0, 101, -101, 2.5]) expect(parse([{ event_kind: "payment.received", points, enabled: true }]).success, String(points)).toBe(false);
  });
  test("a kind is scored once, and only the kinds above", () => {
    expect(parse([{ event_kind: "referral.received", points: 5, enabled: true }]).success).toBe(false);
    const twice = parse([
      { event_kind: "link.clicked", points: 5, enabled: true },
      { event_kind: "link.clicked", points: 6, enabled: false },
    ]);
    expect(twice.success).toBe(false);
  });
});

describe("the score as a filter", () => {
  test("the score field takes numbers only, with is, at least and at most", () => {
    expect(segmentFilterSchema.safeParse({ all: [{ field: "score", op: "gte", value: 30 }] }).success).toBe(true);
    expect(segmentFilterSchema.safeParse({ all: [{ field: "score", op: "eq", value: 0 }] }).success).toBe(true);
    expect(segmentFilterSchema.safeParse({ all: [{ field: "score", op: "gte", value: "30" }] }).success).toBe(false);
    expect(segmentFilterSchema.safeParse({ all: [{ field: "score", op: "is_empty" }] }).success).toBe(false);
    expect(segmentFilterSchema.safeParse({ all: [{ field: "score", op: "neq", value: 3 }] }).success).toBe(false);
  });
  test("a filter on the score reads in words", () => {
    expect(describeFilter({ all: [{ field: "score", op: "gte", value: 50 }] }, new Map())).toBe("Score is at least 50");
  });
});

describe("the score as a branch condition", () => {
  const facts = (score: number): ConditionFacts => ({ now: Date.now(), zone: "UTC", contact: { score }, deal: null, appointment: null, invoice: null, run: { trigger: null } });
  const hot = branchWhenSchema.parse({ any: [{ all: [{ field: "contact.score", op: "gte", value: 30 }] }] });
  test("contact.score is a number field", () => {
    expect(CONDITION_FIELDS.find((f) => f.key === "contact.score")).toEqual({ key: "contact.score", label: "Score", record: "contact", type: "number" });
  });
  test("score at least 30 holds at 30 and not at 29", () => {
    expect(matchesWhen(hot, facts(30))).toBe(true);
    expect(matchesWhen(hot, facts(29))).toBe(false);
    expect(describeWhen(hot, (field) => CONDITION_FIELDS.find((f) => f.key === field)?.label ?? field)).toBe("Score is at least 30");
  });
});
