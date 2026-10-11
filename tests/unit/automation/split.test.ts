import { describe, expect, test } from "vitest";
import { equalShares, fmix32, fnv1a, slotOf, SPLIT_PATHS, splitNoun, splitPath, splitSeed } from "@/lib/automation/split";

// 10,000 different contacts (or deals) of one workflow's split
const seeds = (subject = "contact", workflow = 7, node = "n_split1") => Array.from({ length: 10_000 }, (_, i) => splitSeed(workflow, node, subject, i + 1));
// each path's share of those contacts, in percent
const shareOf = (percents: number[], list: string[]) => {
  const counts = percents.map(() => 0);
  for (const seed of list) counts[splitPath(percents, seed)]!++;
  return counts.map((n) => (n / list.length) * 100);
};
// 10,000 contacts put each share within 2 points of its percent, and a thin slice (5% or less) within half a point
const tolerance = (percent: number) => (percent <= 5 ? 0.5 : 2);
const withinTolerance = (percents: number[], list: string[]) =>
  shareOf(percents, list).forEach((share, i) => expect(Math.abs(share - percents[i]!), `${percents} path ${i}: ${share}`).toBeLessThanOrEqual(tolerance(percents[i]!)));

describe("the hash", () => {
  test("it starts as 32-bit FNV-1a: the published test values", () => {
    expect(fnv1a("")).toBe(0x811c9dc5);
    expect(fnv1a("a")).toBe(0xe40c292c);
    expect(fnv1a("foobar")).toBe(0xbf9cf968);
  });

  test("it hashes the seed's bytes, so a name with an accent is the same on every machine", () => expect(fnv1a("é")).toBe(0x1e9de8c1));

  test("and ends with murmur3's fmix32 finalizer: the published values", () => {
    expect(fmix32(0)).toBe(0);
    expect(fmix32(1)).toBe(0x514e28b7);
    expect(fmix32(0xffffffff)).toBe(0x81f16f39);
  });

  test("the slot is the finalized hash mod 100", () => expect(slotOf("7:n_split1:contact:42")).toBe(fmix32(fnv1a("7:n_split1:contact:42")) % 100));

  test("the seed is workflow, step, kind of record and record, so a contact and a deal with the same number draw apart", () => {
    expect(splitSeed(7, "n_split1", "contact", 42)).toBe("7:n_split1:contact:42");
    expect(splitSeed(7, "n_split1", "opportunity", 42)).toBe("7:n_split1:opportunity:42");
  });

  // Written down from the first run of the hash (EN73's, with the finalizer). A change to any of these moves contacts from one path to
  // another, so it is a decision.
  test("pinned: these seeds fall in these slots", () => {
    const ids = [42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53];
    expect(ids.map((id) => slotOf(splitSeed(7, "n_split1", "contact", id)))).toEqual(PINNED_CONTACT);
    expect(ids.map((id) => slotOf(splitSeed(7, "n_split1", "opportunity", id)))).toEqual(PINNED_DEAL);
  });

  test("the nouns of the records a split shares out", () => {
    expect([splitNoun("contact"), splitNoun("opportunity"), splitNoun("invoice"), splitNoun("appointment"), splitNoun("client")]).toEqual(["contact", "deal", "invoice", "appointment", "record"]);
  });
});

describe("splitPath", () => {
  test("the same seed always gets the same path", () => expect(splitPath([50, 50], "7:n_split1:contact:42")).toBe(splitPath([50, 50], "7:n_split1:contact:42")));

  test("the path is the first whose running total is above the slot", () => {
    // each of these seeds is in the slot its name says
    const at = (slot: number) => seeds().find((seed) => slotOf(seed) === slot)!;
    const at42 = at(42);
    const at99 = at(99);
    expect([splitPath([42, 58], at42), splitPath([43, 57], at42), splitPath([41, 2, 57], at42), splitPath([40, 2, 58], at42)]).toEqual([1, 0, 1, 2]);
    expect([splitPath([99, 1], at99), splitPath([98, 1, 1], at99), splitPath([100], at99)]).toEqual([1, 2, 0]);
    expect([splitPath([50, 50], at42), splitPath([70, 30], at42), splitPath([10, 20, 70], at42)]).toEqual([0, 0, 2]);
  });

  test("10,000 seeds split 50/50 and 70/30 within 2 points of their shares", () => {
    withinTolerance([50, 50], seeds());
    withinTolerance([70, 30], seeds());
  });

  test("three, four and five paths and an uneven split, each within 2 points; thin slices within half a point", () => {
    for (const percents of [equalShares(3), equalShares(4), equalShares(5), [10, 20, 70], [5, 95], [97, 1, 1, 1], [1, 99], [99, 1], [3, 97]]) withinTolerance(percents, seeds());
  });

  test("the shares hold for a deal, for another step, and for another workflow", () => {
    for (const list of [seeds("opportunity"), seeds("contact", 7, "n_other01"), seeds("contact", 1234)]) {
      withinTolerance([50, 50], list);
      withinTolerance([1, 99], list);
    }
  });

  test("a 1% path is reachable, within half a point of 1%, and the 99% path takes the rest", () => {
    const [one, rest] = shareOf([1, 99], seeds());
    expect(one).toBeGreaterThan(0);
    expect(Math.abs(one! - 1)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(rest! - 99)).toBeLessThanOrEqual(0.5);
    expect(seeds().some((seed) => splitPath([1, 99], seed) === 0)).toBe(true);
  });

  test("another workflow, step or kind of record is another draw: one contact does not take the same side everywhere", () => {
    const first = seeds().map((seed) => splitPath([50, 50], seed));
    for (const other of [seeds("contact", 7, "n_split2"), seeds("contact", 8)]) {
      const same = other.filter((seed, i) => splitPath([50, 50], seed) === first[i]).length;
      expect(same).toBeGreaterThan(4_500);
      expect(same).toBeLessThan(5_500);
    }
  });

  // EN73: bare FNV-1a links the draws of two splits whose step ids differ only a little (a 50/50 inside a 50/50 ran about 15/85), because
  // the same contact number changes both hashes the same way. The finalizer breaks that link. Step ids are made the way newNodeId makes
  // them (n_ and ten letters or digits), from a fixed generator, so the sweep is the same on every run.
  test("a split inside a path of another draws independently of it: 200 pairs of step ids, 4,000 contacts each (EN73)", () => {
    let state = 12345;
    const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0);
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    const stepId = () => `n_${Array.from({ length: 10 }, () => alphabet[(next() >>> 16) % alphabet.length]).join("")}`;
    let worst = 0;
    for (let pair = 0; pair < 200; pair++) {
      const [outer, inner] = [stepId(), stepId()];
      let inFirst = 0;
      let innerFirst = 0;
      for (let contact = 1; contact <= 4_000; contact++) {
        if (splitPath([50, 50], splitSeed(7, outer, "contact", contact)) !== 0) continue;
        inFirst++;
        if (splitPath([50, 50], splitSeed(7, inner, "contact", contact)) === 0) innerFirst++;
      }
      worst = Math.max(worst, Math.abs((innerFirst / inFirst) * 100 - 50));
    }
    expect(worst).toBeLessThanOrEqual(4);
  });

  test("it never answers a path that does not exist, whatever the shares add up to", () => {
    for (const percents of [[60, 30], [60, 60], [1, 1], [0, 0], [100], [Number.NaN, Number.NaN], []]) {
      for (const seed of seeds().slice(0, 500)) {
        const path = splitPath(percents, seed);
        expect(Number.isInteger(path) && path >= 0 && path <= Math.max(percents.length - 1, 0), `${percents}: ${path}`).toBe(true);
      }
    }
    // shares that fall short leave the rest to the last path (30 + 10); shares that run over cut the last paths short (60, then 40 of 60)
    expect(Math.abs(shareOf([60, 30], seeds())[1]! - 40)).toBeLessThanOrEqual(2);
    expect(Math.abs(shareOf([60, 60], seeds())[1]! - 40)).toBeLessThanOrEqual(2);
  });
});

describe("equalShares", () => {
  test("two to five paths share 100 as evenly as whole numbers allow, the first paths taking the odd points", () => {
    expect([2, 3, 4, 5].map(equalShares)).toEqual([[50, 50], [34, 33, 33], [25, 25, 25, 25], [20, 20, 20, 20, 20]]);
    for (let n = SPLIT_PATHS.min; n <= SPLIT_PATHS.max; n++) expect(equalShares(n).reduce((a, b) => a + b, 0)).toBe(100);
  });

  test("a split has two to five paths", () => expect(SPLIT_PATHS).toEqual({ min: 2, max: 5 }));
});

// ---- values written down from the first run of the finalized hash
const PINNED_CONTACT = [22, 29, 37, 59, 26, 9, 67, 63, 23, 81, 60, 92];
const PINNED_DEAL = [52, 13, 23, 46, 2, 14, 88, 91, 7, 12, 37, 35];
