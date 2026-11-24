// Phase 3 Task 54: the model bars on live run L1's recorded answers (live.ts). These show each measured bar can fail and that the quote match
// is neither loose on a stock phrase nor strict on a list label. The stored results are held to baseline.json in replay.test.ts.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { recordedSources, SETS, V1 } from "./baseline";
import { type Live, LIVE_DIR, type LiveAnswer, readLive, RERUN_DIR, reruns, sameQuote, scoreLive, strictQuote } from "./live";

const live = readLive(LIVE_DIR);
const sets = { gold: Object.fromEntries(SETS.map((s) => [s.key, JSON.parse(readFileSync(`${V1}/${s.folder}/gold.json`, "utf8"))])), sources: recordedSources() };
type Items = { items: { part: string; text: string; quote: string; value_json: string | null }[] };
/** L1's answers with the items of the extract answers whose key starts with `prefix` changed. */
const withItems = (prefix: string, change: (items: Items["items"]) => Items["items"]): Live => {
  const answers = new Map<string, LiveAnswer>(live.answers);
  for (const [k, a] of answers) if (k.startsWith(`grant_extract ${prefix}`)) answers.set(k, { ...a, output: { items: change(structuredClone((a.output as Items).items)) } });
  return { recorded: live.recorded, answers };
};
const detail = (l: Live, key: "e3" | "e4") => (scoreLive(l, sets)[key] as { detail: Record<string, number> }).detail;
const bar = (l: Live, key: "e3" | "e4" | "e10") => scoreLive(l, sets)[key];

describe("sameQuote", () => {
  it("matches a quote that drops gold's list label or quotes part of it", () => {
    expect(sameQuote("Grant Funds and Matching funds must be used in equal proportions. This does not mean Funds have to be used equally by line item.", "(c) Grant Funds and Matching funds must be used in equal proportions.")).toBe(true);
    expect(sameQuote("Estimated Available Funds: $253,000,000.", "Estimated Available Funds: $253,000,000. These estimated available funds are the total available for new awards")).toBe(true);
  });
  it("does not match a stock phrase under another heading", () => {
    expect(sameQuote("Who May Serve as PI: There are no restrictions or limits.", "Limit on Number of Proposals per Organization: There are no restrictions or limits.")).toBe(false);
  });
});

// FR-6 (ruling FR-bc): neither spec §17.3 nor gold defines the match, so E3 is also reported under the strict reading
describe("strictQuote", () => {
  it("matches only when one quote holds the other whole, so a list label or a shared half is not enough", () => {
    expect(strictQuote("Estimated Available Funds: $253,000,000.", "Estimated Available Funds: $253,000,000. These estimated available funds are the total available for new awards")).toBe(true);
    expect(strictQuote("Grant Funds and Matching funds must be used in equal proportions. This does not mean Funds have to be used equally by line item.", "(c) Grant Funds and Matching funds must be used in equal proportions.")).toBe(false);
    expect(strictQuote("Who May Serve as PI: There are no restrictions or limits.", "Limit on Number of Proposals per Organization: There are no restrictions or limits.")).toBe(false);
  });
  it("E3's detail counts the requirements found under the strict reading too, never more than under the scored one", () => {
    const d = detail(live, "e3");
    expect(d.found_strict).toBeLessThan(d.found!);
    expect(d.recall_strict_pct).toBe(Math.round((1000 * d.found_strict!) / d.requirements!) / 10);
  });
});

describe("the extract-5 rerun (FR-6 round 3, ruling FR-be)", () => {
  it("is its own folder with its own mark, holds extract and support only, and scoreLive reads E3, E4 and E10 from it", () => {
    const rerun = readLive(RERUN_DIR);
    expect(rerun.recorded).toBe("live 2026-11-24, rerun fr6r3");
    expect([...rerun.answers.keys()].every((k) => /^grant_(extract|support) /.test(k))).toBe(true);
    // every extract call L1 made for E3, E4 and E10, made again (E1's model bar reads no extract answer)
    const extracts = (l: Live) => [...l.answers.keys()].filter((k) => k.startsWith("grant_extract ") && !k.startsWith("grant_extract e1/")).sort();
    expect(extracts(rerun)).toEqual(extracts(live));
    const bars = scoreLive(live, sets, reruns());
    for (const key of ["e3", "e4", "e10"] as const) expect(bars[key]).toMatchObject({ recorded: "live 2026-11-24, rerun fr6r3", measured: true });
    expect(bars.e1).toEqual(scoreLive(live, sets).e1);
  });
});

describe("the measured bars", () => {
  it("E3 recall fails when the model finds less", () => {
    expect(bar(live, "e3")).toMatchObject({ measured: true, pass: true });
    // USDA's 44 requirements are a fifth of the set: with none of its items, recall falls under 90%
    expect(bar(withItems("usda-rcdi-2025#", () => []), "e3")).toMatchObject({ measured: true, pass: false });
  });

  it("E3 does not count an item the quote checks drop", () => {
    const invented = withItems("usda-rcdi-2025#", (items) => items.map((i) => ({ ...i, quote: `${i.quote} and an invented tail no notice says` })));
    expect(detail(invented, "e3").found).toBe(detail(withItems("usda-rcdi-2025#", () => []), "e3").found);
  });

  it("E4 counts a sentence the model calls a criterion that gold does not list", () => {
    // a sentence of the notice that is no criterion, relabelled one: the quote checks keep it, and it matches no gold criterion
    const answer = live.answers.get("grant_extract sba-sbdc-kansas-2027#1")!;
    const plain = (answer.output as Items).items.find((i) => i.part !== "criterion" && !/criteri|review|score/i.test(i.quote))!;
    const more = withItems("sba-sbdc-kansas-2027#1", (items) => [...items, { ...plain, part: "criterion" }]);
    expect(detail(more, "e4").added).toBe(detail(live, "e4").added! + 1);
  });

  // FR-6 round 2 (README E4): gold leaves out DOE's unweighted sub-criteria, so one under a weighted criterion is mapped to it, never added
  it("E4 maps a sub-criterion under a weighted criterion to its parent, and still counts an item under none", () => {
    const sub = "Ability of the project to advance industry adoption";
    const more = withItems("doe-de-foa-0003647-aspect#7", (items) => [...items, { part: "criterion", text: sub, quote: sub, value_json: null }]);
    expect(detail(more, "e4")).toMatchObject({ added: detail(live, "e4").added, sub_criteria_mapped: detail(live, "e4").sub_criteria_mapped! + 1 });
    // the same check under ED, whose gold lists every sub-item with its points: an item there that states no gold criterion is added
    const ed = live.answers.get("grant_extract ed-eir-expansion-2025#2")!;
    const plain = (ed.output as Items).items.find((i) => i.part !== "criterion" && !/criteri|review|score|significance|strategy|design|evaluation/i.test(i.quote))!;
    expect(detail(withItems("ed-eir-expansion-2025#2", (items) => [...items, { ...plain, part: "criterion" }]), "e4").added).toBe(detail(live, "e4").added! + 1);
  });

  it("E10 is not measured once a fact row rewords its quote on a part the support check does not read", () => {
    expect(bar(live, "e10")).toMatchObject({ measured: true, pass: true, detail: { not_judged: 0, inference_shown_as_fact: 0 } });
    const reworded = withItems("e10/P1", (items) => items.map((i) => (i.part === "program_purpose" ? { ...i, text: "The program mainly favors large water systems." } : i)));
    expect(bar(reworded, "e10")).toMatchObject({ measured: false, reason: expect.stringMatching(/a person must judge them/) });
  });
});
