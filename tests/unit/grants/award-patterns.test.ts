// Phase 3 Task 14 (spec §9.5; Review Focus 2; rulings T14-a to T14-e): award patterns. The numbers come from SQL (pgTAP
// supabase/tests/grants_p3_patterns.test.sql proves them against pattern-set.expected.json); here the 212-row fixture is recounted by hand
// in plain loops, then the templates, the withheld recipient pattern and the banned words are pinned.
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import { computePatterns, formatDollars, PATTERN_KINDS, type PatternValue, patternScope, refreshOffered } from "@/lib/grants/awards/patterns";

type Row = { source_id: string; recipient_uei: string; recipient_state: string | null; recipient_classes: string[]; amount_obligated_cents: number | null; fiscal_year: number };
const rows: Row[] = JSON.parse(readFileSync("tests/fixtures/grants/awards/pattern-set.json", "utf8"));
const expected = JSON.parse(readFileSync("tests/fixtures/grants/awards/pattern-set.expected.json", "utf8"));
const PREFIX = "In the 212 award records retrieved (Assistance Listing 47.084, fiscal years 2022 to 2026)";

type Numbers = { n: number; numbers: Record<string, number> };
type Kinds = Record<(typeof PATTERN_KINDS)[number], Numbers>;
/** What the SQL function returns, here from a stub; `rpc` is the only call computePatterns makes. */
function stub(over: Record<string, unknown> = {}, kinds: Partial<Kinds> = {}): SupabaseClient<Database> {
  const body = { award_ids: Array.from({ length: expected.m }, (_, i) => i + 1), as_of: "2026-01-02T00:00:00+00:00", ...expected, ...over, kinds: { ...expected.kinds, ...kinds } };
  return { rpc: async () => ({ data: body, error: null }) } as unknown as SupabaseClient<Database>;
}
/** The fixture's counts scaled so they fit a set of m records (every count at most m). */
const bigKinds = (m: number): Partial<Kinds> => ({
  recipient_class_share: { n: m, numbers: { small_business: m, no_class: 0 } },
  state_share: { n: m, numbers: { TX: m, no_state: 0 } },
  awards_per_fiscal_year: { n: m, numbers: { "2025": m, no_year: 0 } },
  repeat_recipients: { n: 0, numbers: { recipients: m, repeat_recipients: 0, no_recipient: 0 } },
});
const sentenceOf = async (db: SupabaseClient<Database>, pick: (v: PatternValue) => boolean) =>
  (await computePatterns(db, 1)).filter((p) => pick(p.value)).map((p) => p.text);

describe("the fixture and its hand count", () => {
  it("holds 212 rows, 58 small businesses and 31 with no class", () => {
    expect(rows).toHaveLength(212);
    expect(rows.filter((r) => r.recipient_classes.includes("small_business"))).toHaveLength(58);
    expect(rows.filter((r) => r.recipient_classes.length === 0)).toHaveLength(31);
    expect(expected.kinds.recipient_class_share.numbers).toMatchObject({ small_business: 58, no_class: 31 });
  });

  it("every number of every kind equals pattern-set.expected.json", () => {
    const count = (f: (r: Row) => boolean) => rows.filter(f).length;
    const k = expected.kinds as Kinds;
    for (const [c, n] of Object.entries(k.recipient_class_share.numbers)) if (c !== "no_class") expect(count((r) => r.recipient_classes.includes(c))).toBe(n);
    expect(k.recipient_class_share.n).toBe(212 - count((r) => r.recipient_classes.length === 0));
    for (const [s, n] of Object.entries(k.state_share.numbers)) if (s !== "no_state") expect(count((r) => r.recipient_state === s)).toBe(n);
    expect(k.state_share.numbers.no_state).toBe(count((r) => r.recipient_state === null));
    for (const [y, n] of Object.entries(k.awards_per_fiscal_year.numbers)) if (y !== "no_year") expect(count((r) => r.fiscal_year === Number(y))).toBe(n);
    const per = new Map<string, number>();
    for (const r of rows) per.set(r.recipient_uei, (per.get(r.recipient_uei) ?? 0) + 1);
    expect(k.repeat_recipients.numbers).toMatchObject({ recipients: per.size, repeat_recipients: [...per.values()].filter((c) => c > 1).length });
    // percentile_cont: linear interpolation between the two nearest ordered values, then rounded to whole cents (half away from zero)
    const a = rows.map((r) => r.amount_obligated_cents).filter((x): x is number => x !== null).sort((x, y) => x - y);
    const pct = (p: number) => {
      const x = (a.length - 1) * p, lo = Math.floor(x), hi = Math.ceil(x), v = a[lo]! + (x - lo) * (a[hi]! - a[lo]!);
      return Math.sign(v) * Math.round(Math.abs(v));
    };
    expect(k.amount_range).toEqual({ n: a.length, numbers: { p10_cents: pct(0.1), median_cents: pct(0.5), p90_cents: pct(0.9) } });
  });

  it("the pgTAP file loads exactly the fixture's rows and numbers", () => {
    const sql = readFileSync("supabase/tests/grants_p3_patterns.test.sql", "utf8");
    expect(sql).toContain(JSON.stringify(rows));
    expect(sql).toContain(JSON.stringify(expected));
  });
});

describe("patternSentence and computePatterns on the fixture", () => {
  it("gives the exact sentence of the spec for the small-business share", async () => {
    const [text] = await sentenceOf(stub(), (v) => v.query.filters.recipient_class === "small_business");
    expect(text).toBe(`${PREFIX}, 58 had a recipient recorded as a small business. 31 records had no recipient type.`);
  });

  it("writes one class pattern per class, named in query.filters.recipient_class, largest first", async () => {
    const ps = (await computePatterns(stub(), 1)).filter((p) => p.value.pattern_kind === "recipient_class_share");
    expect(ps.map((p) => p.value.query.filters.recipient_class)).toEqual(["small_business", "nonprofit", "higher_education", "government", "for_profit", "individual", "tribal"]);
    expect(ps[1]!.value).toMatchObject({ m: 212, n: 52, capped: false, numbers: { no_class: 31, with_class: 181 } });
    expect(ps[1]!.text).toBe(`${PREFIX}, 52 had a recipient recorded as a nonprofit organization. 31 records had no recipient type.`);
  });

  it("writes the amount range in whole dollars", async () => {
    expect(await sentenceOf(stub(), (v) => v.pattern_kind === "amount_range")).toEqual([
      `${PREFIX}, 208 had an amount obligated. The 10th percentile was $22,700, the median was $107,000 and the 90th percentile was $191,300.`,
    ]);
  });

  it("writes one state pattern per state for the five largest, ties by state code", async () => {
    const ps = (await computePatterns(stub(), 1)).filter((p) => p.value.pattern_kind === "state_share");
    expect(ps.map((p) => `${p.value.query.filters.state} ${p.value.n}`)).toEqual(["CA 28", "FL 28", "TX 28", "MA 27", "NY 27"]);
    expect(ps[0]!.text).toBe(`${PREFIX}, 28 had a recipient in CA. 20 records had no recipient state.`);
  });

  it("writes the count for each fiscal year", async () => {
    expect(await sentenceOf(stub(), (v) => v.pattern_kind === "awards_per_fiscal_year")).toEqual([
      `${PREFIX}, the records fell in these fiscal years: 2022 (43 records), 2023 (43 records), 2024 (42 records), 2025 (42 records), 2026 (42 records).`,
    ]);
  });

  it("writes how many recipients have more than one record", async () => {
    expect(await sentenceOf(stub(), (v) => v.pattern_kind === "repeat_recipients")).toEqual([`${PREFIX}, 22 of the 190 recipients had more than one record.`]);
  });

  it("gives every pattern the ids of the whole set", async () => {
    const ps = await computePatterns(stub(), 1);
    expect(ps).toHaveLength(15);
    for (const p of ps) expect(p.award_ids).toHaveLength(212);
  });

  it("a capped set says 'the 500 most recent award records retrieved'", async () => {
    const texts = (await computePatterns(stub({ m: 500, capped: true }), 1)).map((p) => p.text);
    expect(texts.length).toBeGreaterThan(0);
    for (const t of texts) expect(t.startsWith("In the 500 most recent award records retrieved (Assistance Listing 47.084")).toBe(true);
  });

  // T14-f: "500 most recent" only for one capped listing holding exactly 500 records; any other capped set gives m and a closing note
  const NOTE = "For an Assistance Listing with more than 500 awards, only the 500 most recent were retrieved.";
  it("T14-f: a capped set of other than 500 records gives its own count and the closing note", async () => {
    const two = await computePatterns(stub({ m: 873, capped: true, listings: ["47.084", "47.041"] }, bigKinds(873)), 1);
    const few = await computePatterns(stub({ m: 430, capped: true, listings: ["47.084"] }, bigKinds(430)), 1);
    const exact = await computePatterns(stub({ m: 500, capped: true, listings: ["47.084"] }, bigKinds(500)), 1);
    expect(two.length).toBeGreaterThan(0);
    for (const p of two) {
      expect(p.text.startsWith("In the 873 award records retrieved (Assistance Listings 47.084 and 47.041, fiscal years 2022 to 2026), ")).toBe(true);
      expect(p.text.endsWith(` ${NOTE}`)).toBe(true);
      expect(p.text.split(NOTE)).toHaveLength(2);
    }
    for (const p of few) {
      expect(p.text.startsWith("In the 430 award records retrieved (Assistance Listing 47.084, ")).toBe(true);
      expect(p.text.endsWith(` ${NOTE}`)).toBe(true);
    }
    for (const p of exact) {
      expect(p.text.startsWith("In the 500 most recent award records retrieved (")).toBe(true);
      expect(p.text).not.toContain(NOTE);
    }
    // not capped: no note, whatever m is
    for (const p of await computePatterns(stub(), 1)) expect(p.text).not.toContain(NOTE);
  });

  it("no sentence holds a word that speaks for all awards or promises a result", async () => {
    const banned = /all awards|%|percent\b|winners|winning|successful|chance|likely/i;
    const texts = [
      ...(await computePatterns(stub(), 1)),
      ...(await computePatterns(stub({ m: 500, capped: true }), 1)),
      ...(await computePatterns(stub({ listings: ["47.084", "47.041"], fiscal_years: [2026] }), 1)),
      ...(await computePatterns(stub({ m: 873, capped: true, listings: ["47.084", "47.041"] }, bigKinds(873)), 1)),
      ...(await computePatterns(stub({ m: 430, capped: true }, bigKinds(430)), 1)),
    ].map((p) => p.text);
    expect(texts.length).toBeGreaterThan(30);
    for (const t of texts) expect(t).not.toMatch(banned);
  });
});

describe("the query words (T14-e) and dollars (T14-c)", () => {
  it("names one listing, or two or more, and one fiscal year or a range", async () => {
    const one = await sentenceOf(stub({ listings: ["47.084"], fiscal_years: [2026] }), (v) => v.pattern_kind === "repeat_recipients");
    expect(one[0]!.startsWith("In the 212 award records retrieved (Assistance Listing 47.084, fiscal year 2026), ")).toBe(true);
    const two = await sentenceOf(stub({ listings: ["47.084", "47.041"] }), (v) => v.pattern_kind === "repeat_recipients");
    expect(two[0]!.startsWith("In the 212 award records retrieved (Assistance Listings 47.084 and 47.041, fiscal years 2022 to 2026), ")).toBe(true);
    const bare = await sentenceOf(stub({ listings: [], fiscal_years: [] }), (v) => v.pattern_kind === "repeat_recipients");
    expect(bare[0]!.startsWith("In the 212 award records retrieved, ")).toBe(true);
  });

  it("rounds to whole dollars with separators and a minus sign", () => {
    expect(formatDollars(123_456_789)).toBe("$1,234,568");
    expect(formatDollars(-250_000)).toBe("-$2,500");
    expect(formatDollars(-50)).toBe("-$1");
    expect(formatDollars(49)).toBe("$0");
    expect(formatDollars(0)).toBe("$0");
  });
});

describe("few records and Review Focus 2", () => {
  // a set of m records whose every count fits it; `kinds` replaces some of them
  const small = (m: number, kinds: Partial<Kinds> = {}) =>
    stub({ m, award_ids: Array.from({ length: m }, (_, i) => i + 1), listings: ["47.084"], fiscal_years: [2025] }, {
      recipient_class_share: { n: m, numbers: { small_business: m, no_class: 0 } },
      amount_range: { n: m, numbers: { p10_cents: 1, median_cents: 2, p90_cents: 3 } },
      state_share: { n: m, numbers: { TX: m, no_state: 0 } },
      awards_per_fiscal_year: { n: m, numbers: { "2025": m, no_year: 0 } },
      repeat_recipients: { n: 0, numbers: { recipients: m, repeat_recipients: 0, no_recipient: 0 } },
      ...kinds,
    });

  it("gives no pattern for two linked awards and patterns with m = 3 for three", async () => {
    expect(await computePatterns(small(2), 1)).toEqual([]);
    const ps = await computePatterns(
      small(3, {
        recipient_class_share: { n: 3, numbers: { small_business: 2, nonprofit: 1, no_class: 0 } },
        amount_range: { n: 3, numbers: { p10_cents: 1, median_cents: 2, p90_cents: 3 } },
        state_share: { n: 3, numbers: { TX: 3, no_state: 0 } },
        awards_per_fiscal_year: { n: 3, numbers: { "2025": 3, no_year: 0 } },
        repeat_recipients: { n: 0, numbers: { recipients: 3, repeat_recipients: 0, no_recipient: 0 } },
      }),
      1,
    );
    expect(ps.length).toBeGreaterThan(0);
    for (const p of ps) expect(p.value.m).toBe(3);
  });

  it("an award set with no award ids or an empty result gives no pattern", async () => {
    const db = { rpc: async () => ({ data: null, error: { message: "x" } }) } as unknown as SupabaseClient<Database>;
    await expect(computePatterns(db, 1)).rejects.toThrow();
  });

  it("T14-a: the recipient pattern is not assessed when fewer than half of the records have a class (3 of 8)", async () => {
    const ps = await computePatterns(
      small(8, {
        recipient_class_share: { n: 3, numbers: { small_business: 3, no_class: 5 } },
        amount_range: { n: 8, numbers: { p10_cents: 1, median_cents: 2, p90_cents: 3 } },
      }),
      1,
    );
    expect(ps.some((p) => p.value.pattern_kind === "recipient_class_share")).toBe(false);
    expect(ps.some((p) => p.value.pattern_kind === "amount_range")).toBe(true);
  });

  it("T14-a: exactly half is assessed (4 of 8)", async () => {
    const ps = await computePatterns(small(8, { recipient_class_share: { n: 4, numbers: { small_business: 4, no_class: 4 } } }), 1);
    expect(ps.filter((p) => p.value.pattern_kind === "recipient_class_share")).toHaveLength(1);
  });

  it("T14-b: a negative amount stays in the range as given and no share is below 0 or above m", async () => {
    const ps = await computePatterns(
      small(3, {
        amount_range: { n: 3, numbers: { p10_cents: -160_000, median_cents: 200_000, p90_cents: 280_000 } },
        recipient_class_share: { n: 3, numbers: { small_business: 3, no_class: 0 } },
      }),
      1,
    );
    const range = ps.find((p) => p.value.pattern_kind === "amount_range")!;
    expect(range.value.numbers.p10_cents).toBe(-160_000);
    expect(range.text).toContain("The 10th percentile was -$1,600");
    for (const p of ps) expect(p.value.n).toBeGreaterThanOrEqual(0);
    for (const p of ps.filter((p) => p.value.pattern_kind !== "amount_range" && p.value.pattern_kind !== "awards_per_fiscal_year")) expect(p.value.n).toBeLessThanOrEqual(p.value.m);
  });

  it("refuses a count above m or below 0 from the database", async () => {
    await expect(computePatterns(small(3, { state_share: { n: 5, numbers: { TX: 5, no_state: 0 } } }), 1)).rejects.toThrow();
    await expect(computePatterns(small(3, { state_share: { n: 3, numbers: { TX: -1, no_state: 0 } } }), 1)).rejects.toThrow();
  });
});

// Task 26 fix round 1 (I-4, ruling T26-b): Refresh analysis is a paid choice that voids every approval, so it is offered only when the award
// records linked to the grant are not the set the version's patterns were computed over. A re-sync that re-reads the same records offers nothing.
// Task 28a (T26 N-1): the version records that set whether or not it gave a pattern (pattern_award_ids), so a refresh that computed none
// from three or more records is not offered again until the set changes.
describe("refreshOffered", () => {
  it("offers nothing when the linked set is the set the patterns were computed over, whatever was re-read", () => {
    expect(refreshOffered([3, 1, 2], [1, 2, 3])).toBe(false);
  });
  it("offers a refresh when a record was linked or unlinked since the patterns were computed", () => {
    expect(refreshOffered([1, 2, 3, 4], [1, 2, 3])).toBe(true);
    expect(refreshOffered([1, 2], [1, 2, 3])).toBe(true);
    expect(refreshOffered([1, 2, 4], [1, 2, 3])).toBe(true);
  });
  it("after a refresh that computed no pattern from three records (every row masked), offers none again until the set changes", () => {
    expect(refreshOffered([1, 2, 3], [1, 2, 3])).toBe(false);
    expect(refreshOffered([1, 2, 3, 4], [1, 2, 3])).toBe(true);
  });
  it("a first build under three records offers one once a third is linked, and none while both sets are too few for a pattern", () => {
    expect(refreshOffered([1, 2], [1, 2])).toBe(false);
    expect(refreshOffered([1, 2, 3], [1, 2])).toBe(true);
    expect(refreshOffered([1, 3], [1, 2])).toBe(false);
  });
  it("a version from before the set was recorded offers one only once there are enough records for a pattern", () => {
    expect(refreshOffered([1, 2], null)).toBe(false);
    expect(refreshOffered([], null)).toBe(false);
    expect(refreshOffered([1, 2, 3], null)).toBe(true);
  });
});

// FR-3 (L32): patterns over one set of records say that set once, above the list, and each pattern only what it found
describe("patternScope", () => {
  const scope = "In the 12 award records retrieved (Assistance Listing 47.084, fiscal years 2023 to 2026)";
  it("states a shared opening once and keeps each pattern's own words, capitalized", () => {
    expect(patternScope([`${scope}, 5 had a recipient in TX.`, `${scope}, the records fell in these fiscal years: 2024 (12 records).`])).toEqual({
      scope: `${scope}:`, items: ["5 had a recipient in TX.", "The records fell in these fiscal years: 2024 (12 records)."],
    });
    expect(patternScope(["In the 500 most recent award records retrieved (Assistance Listing 10.351), 9 had a recipient in TX."]))
      .toEqual({ scope: "In the 500 most recent award records retrieved (Assistance Listing 10.351):", items: ["9 had a recipient in TX."] });
  });
  it("keeps every sentence whole when the openings differ or one has none", () => {
    const texts = [`${scope}, 5 had a recipient in TX.`, "In the 5 award records retrieved, 5 had an amount obligated."];
    expect(patternScope(texts)).toEqual({ scope: null, items: texts });
    expect(patternScope(["Five records."])).toEqual({ scope: null, items: ["Five records."] });
    expect(patternScope([])).toEqual({ scope: null, items: [] });
  });
});
