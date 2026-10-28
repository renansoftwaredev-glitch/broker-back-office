import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { previewSentence, WINBACK_PRESETS, winbackPreview } from "@/lib/outreach/winback";
import { segmentFilterSchema } from "@/lib/segments/schema";

// Task R6a-8 (lead engine spec rev 8 "Win-back audiences"; fix round 1, EN455): the derived fields, the four presets and the preview.
const PGTAP = readFileSync("supabase/tests/winback_segments.test.sql", "utf8");

describe("the derived fields", () => {
  // M1: the TS schema takes exactly the conditions contacts_in_segment takes; both read the one list in the pgTAP file
  const cases = [...PGTAP.matchAll(/^ {2}\('(\{[^']+\})', (true|false)\)[,;]$/gm)].map(([, cond, ok]) => ({ cond: JSON.parse(cond!) as Record<string, unknown>, ok: ok === "true" }));
  test("the database test's list is read", () => expect(cases.length).toBeGreaterThanOrEqual(29));
  test.each(cases)("%j", ({ cond, ok }) => expect(segmentFilterSchema.safeParse({ all: [cond] }).success).toBe(ok));
});

describe("the win-back presets", () => {
  test("the spec's four, in its order, each a filter the grammar takes", () => {
    expect(WINBACK_PRESETS.map((p) => p.name)).toEqual([
      "No visit in 18 months",
      "Open deal older than 30 days with no reply",
      "Lost more than 90 days ago",
      "No reply in 90 days",
    ]);
    for (const preset of WINBACK_PRESETS) expect(segmentFilterSchema.parse(preset.filter)).toEqual(preset.filter);
    expect(new Set(WINBACK_PRESETS.map((p) => p.key)).size).toBe(4);
  });
  test("the database test checks these same filters", () => {
    for (const preset of WINBACK_PRESETS) {
      const found = PGTAP.match(new RegExp(`when '${preset.key}' then '([^']+)'`));
      expect(found, preset.key).not.toBeNull();
      expect(JSON.parse(found![1]!)).toEqual(preset.filter);
    }
  });
  test("each leaves out a visit booked and an open deal made inside its window (M4)", () => {
    for (const { filter } of WINBACK_PRESETS) {
      expect(filter.all).toContainEqual({ field: "next_visit_at", op: "is_empty" });
      expect(filter.all.some((c) => c.field === "last_open_deal_at" && c.op === "older_than_days")).toBe(true);
    }
  });
  // Task R6b-4 (C230): a customer who won a deal after the loss is not lost; a contact who never wrote counts from when it was added, and an
  // imported one from its import date, which the help line says
  test("\"Lost more than 90 days ago\" leaves out a win after the loss; the help lines say how an imported customer is counted", () => {
    const lost = WINBACK_PRESETS.find((p) => p.key === "lost")!;
    expect(lost.filter.all).toContainEqual({ field: "won_after_lost", op: "eq", value: false });
    expect(lost.does).toMatch(/not won a deal since/);
    for (const key of ["open_deal", "no_reply"]) expect(WINBACK_PRESETS.find((p) => p.key === key)!.does).toMatch(/An imported customer who never wrote counts from the day it was imported\./);
  });
  test("their words name no tool, offer no funding and say deal, not estimate", () => {
    for (const { name, does } of WINBACK_PRESETS) expect(`${name} ${does}`).not.toMatch(/\b(AI|funding|fund|loans?|credit|financing|GoHighLevel|GHL|estimates?)\b/i);
  });
});

describe("winbackPreview", () => {
  test("asks the database for the client's split through the given session", async () => {
    const calls: unknown[] = [];
    const supabase = { rpc: async (...args: unknown[]) => (calls.push(args), { data: { match: 312, emailable: 87, call_list: 200, unreachable: 25 }, error: null }) };
    const filter = WINBACK_PRESETS[0].filter;
    expect(await winbackPreview(supabase as never, 7, filter)).toEqual({ match: 312, emailable: 87, callList: 200, unreachable: 25 });
    expect(calls).toEqual([["winback_preview", { p_client_id: 7, p_filter: filter }]]);
  });
  test("a refused count is an error, never a zero", async () => {
    const supabase = { rpc: async () => ({ data: null, error: { code: "42501" } }) };
    await expect(winbackPreview(supabase as never, 7, WINBACK_PRESETS[0].filter)).rejects.toThrow("Could not count the win-back audience.");
  });
});

describe("the preview's sentence", () => {
  test("the four numbers", () => {
    expect(previewSentence({ match: 312, emailable: 87, callList: 200, unreachable: 25 })).toBe(
      "312 match. 87 can be emailed. 200 can be called (call list). 25 can't be reached by email or phone.",
    );
  });
  test("one, and thousands", () => {
    expect(previewSentence({ match: 1, emailable: 0, callList: 1, unreachable: 0 })).toBe(
      "1 matches. 0 can be emailed. 1 can be called (call list). 0 can't be reached by email or phone.",
    );
    expect(previewSentence({ match: 1201, emailable: 1000, callList: 200, unreachable: 1 })).toBe(
      "1,201 match. 1,000 can be emailed. 200 can be called (call list). 1 can't be reached by email or phone.",
    );
  });
});
