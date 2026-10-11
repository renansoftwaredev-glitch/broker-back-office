import { describe, expect, test } from "vitest";
import { equalShares, fnv1a, SPLIT_PATHS, splitPath, splitSeed } from "@/lib/automation/split";

// 10,000 different contacts (or deals) of one workflow's split
const seeds = (subject = "contact", workflow = 7, node = "n_split1") => Array.from({ length: 10_000 }, (_, i) => splitSeed(workflow, node, subject, i + 1));
// each path's share of those contacts, in percent
const shareOf = (percents: number[], list: string[]) => {
  const counts = percents.map(() => 0);
  for (const seed of list) counts[splitPath(percents, seed)]!++;
  return counts.map((n) => (n / list.length) * 100);
};
const within2 = (percents: number[], list: string[]) => shareOf(percents, list).forEach((share, i) => expect(Math.abs(share - percents[i]!), `${percents} path ${i}: ${share}`).toBeLessThanOrEqual(2));

describe("the hash", () => {
  test("it is 32-bit FNV-1a: the published test values", () => {
    expect(fnv1a("")).toBe(0x811c9dc5);
    expect(fnv1a("a")).toBe(0xe40c292c);
    expect(fnv1a("foobar")).toBe(0xbf9cf968);
  });

  test("it hashes the seed's bytes, so a name with an accent is the same on every machine", () => expect(fnv1a("é")).toBe(0x1e9de8c1));

  test("the seed is workflow, step, kind of record and record, so a contact and a deal with the same number draw apart", () => {
    expect(splitSeed(7, "n_split1", "contact", 42)).toBe("7:n_split1:contact:42");
    expect(splitSeed(7, "n_split1", "opportunity", 42)).toBe("7:n_split1:opportunity:42");
  });

  // Written down from the first run of the hash. A change to any of these moves contacts from one path to another, so it is a decision.
  test("pinned: these seeds fall in these slots (the hash mod 100)", () => {
    expect([42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53].map((id) => fnv1a(splitSeed(7, "n_split1", "contact", id)) % 100)).toEqual([42, 61, 80, 99, 18, 37, 56, 75, 13, 94, 75, 56]);
    expect([42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53].map((id) => fnv1a(splitSeed(7, "n_split1", "opportunity", id)) % 100)).toEqual([45, 26, 83, 64, 21, 2, 55, 36, 98, 17, 60, 79]);
  });
});

describe("splitPath", () => {
  test("the same seed always gets the same path", () => expect(splitPath([50, 50], "7:n_split1:contact:42")).toBe(splitPath([50, 50], "7:n_split1:contact:42")));

  test("the path is the first whose running total is above the slot", () => {
    // "7:n_split1:contact:42" is in slot 42, contact 45 in slot 99
    const at42 = "7:n_split1:contact:42";
    const at99 = "7:n_split1:contact:45";
    expect([splitPath([42, 58], at42), splitPath([43, 57], at42), splitPath([41, 2, 57], at42), splitPath([40, 2, 58], at42)]).toEqual([1, 0, 1, 2]);
    expect([splitPath([99, 1], at99), splitPath([98, 1, 1], at99), splitPath([100], at99)]).toEqual([1, 2, 0]);
    expect([splitPath([50, 50], at42), splitPath([70, 30], at42), splitPath([10, 20, 70], at42)]).toEqual([0, 0, 2]);
  });

  test("10,000 seeds split 50/50 and 70/30 within 2 points of their shares", () => {
    within2([50, 50], seeds());
    within2([70, 30], seeds());
  });

  test("three, four and five paths, an uneven split and a thin slice, each within 2 points", () => {
    for (const percents of [equalShares(3), equalShares(4), equalShares(5), [10, 20, 70], [5, 95], [97, 1, 1, 1]]) within2(percents, seeds());
  });

  test("the shares hold for a deal, for another step, and for another workflow", () => {
    for (const list of [seeds("opportunity"), seeds("contact", 7, "n_other01"), seeds("contact", 1234)]) within2([50, 50], list);
  });

  test("a 1% path is reachable, and a 99% path takes almost everyone", () => {
    const [one, rest] = shareOf([1, 99], seeds());
    expect(one).toBeGreaterThan(0);
    expect(rest).toBeGreaterThan(97);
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
