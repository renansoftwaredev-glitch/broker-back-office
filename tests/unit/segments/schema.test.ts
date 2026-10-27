import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { previewSentence, WINBACK_PRESETS, winbackPreview } from "@/lib/outreach/winback";
import { segmentFilterSchema } from "@/lib/segments/schema";

const parses = (condition: Record<string, unknown>) => segmentFilterSchema.safeParse({ all: [condition] }).success;

// Task R6a-8 (lead engine spec rev 8 "Win-back audiences"): the four derived fields and the four presets.
describe("the derived fields", () => {
  test("the three dates take what created_at takes", () => {
    for (const field of ["last_visit_at", "last_won_at", "last_inbound_at"]) {
      expect(parses({ field, op: "older_than_days", value: 548 })).toBe(true);
      expect(parses({ field, op: "newer_than_days", value: 30 })).toBe(true);
      expect(parses({ field, op: "is_empty" })).toBe(true);
      expect(parses({ field, op: "gte", value: "2026-01-01" })).toBe(true);
      expect(parses({ field, op: "older_than_days", value: 0 })).toBe(false);
      expect(parses({ field, op: "contains", value: "x" })).toBe(false);
    }
  });
  test("the open deal's age is a whole number of days, never a day count", () => {
    expect(parses({ field: "open_deal_age_days", op: "gte", value: 31 })).toBe(true);
    expect(parses({ field: "open_deal_age_days", op: "eq", value: 0 })).toBe(true);
    expect(parses({ field: "open_deal_age_days", op: "is_empty" })).toBe(true);
    expect(parses({ field: "open_deal_age_days", op: "gte", value: "31" })).toBe(false);
    expect(parses({ field: "open_deal_age_days", op: "gte", value: 1.5 })).toBe(false);
    expect(parses({ field: "open_deal_age_days", op: "older_than_days", value: 30 })).toBe(false);
    expect(parses({ field: "last_seen_at", op: "is_empty" })).toBe(false);
  });
});

describe("the win-back presets", () => {
  test("the spec's four, in its order, each a filter the grammar takes", () => {
    expect(WINBACK_PRESETS.map((p) => p.name)).toEqual([
      "No visit in 18 months",
      "Open estimate older than 30 days with no reply",
      "Lost more than 90 days ago",
      "No reply in 90 days",
    ]);
    for (const preset of WINBACK_PRESETS) expect(segmentFilterSchema.parse(preset.filter)).toEqual(preset.filter);
    expect(new Set(WINBACK_PRESETS.map((p) => p.key)).size).toBe(4);
  });
  test("the database test checks these same filters", () => {
    const sql = readFileSync("supabase/tests/winback_segments.test.sql", "utf8");
    for (const preset of WINBACK_PRESETS) {
      const found = sql.match(new RegExp(`when '${preset.key}' then '([^']+)'`));
      expect(found, preset.key).not.toBeNull();
      expect(JSON.parse(found![1]!)).toEqual(preset.filter);
    }
  });
  test("their words name no tool and offer no funding", () => {
    for (const { name, does } of WINBACK_PRESETS) expect(`${name} ${does}`).not.toMatch(/\b(AI|funding|fund|loans?|credit|financing|GoHighLevel|GHL)\b/i);
  });
});

describe("winbackPreview", () => {
  test("asks the database for the client's split through the given session and names the call list", async () => {
    const calls: unknown[] = [];
    const supabase = { rpc: async (...args: unknown[]) => (calls.push(args), { data: { match: 312, emailable: 87, call_list: 225 }, error: null }) };
    const filter = WINBACK_PRESETS[0].filter;
    expect(await winbackPreview(supabase as never, 7, filter)).toEqual({ match: 312, emailable: 87, callList: 225 });
    expect(calls).toEqual([["winback_preview", { p_client_id: 7, p_filter: filter }]]);
  });
  test("a refused count is an error, never a zero", async () => {
    const supabase = { rpc: async () => ({ data: null, error: { code: "42501" } }) };
    await expect(winbackPreview(supabase as never, 7, WINBACK_PRESETS[0].filter)).rejects.toThrow("Could not count the win-back audience.");
  });
});

describe("the preview's sentence", () => {
  test("the spec's split", () => {
    expect(previewSentence({ match: 312, emailable: 87, callList: 225 })).toBe("312 match. 87 can be emailed. 225 have no email permission (call list).");
  });
  test("one, and thousands", () => {
    expect(previewSentence({ match: 1, emailable: 0, callList: 1 })).toBe("1 matches. 0 can be emailed. 1 has no email permission (call list).");
    expect(previewSentence({ match: 1201, emailable: 1000, callList: 201 })).toBe("1,201 match. 1,000 can be emailed. 201 have no email permission (call list).");
  });
});
