import { describe, expect, test } from "vitest";
import { claimProblems } from "@/lib/funding/claims";
import { askLine, checkDue, either, fundedMax, fundedWith, nothingHint, recordable, takesFee, watchCard, watchCheck, watchRows, WATCH_WORDS, type WatchRow } from "@/lib/funding/watch";

// F2-E (funding F-2 spec §8.3, §8.4): the 120-day watch in words, for Funding HQ's "Closed files we are watching", its needs-you card and
// the deal's dialog. A watch opened on Nov 30, 2026: the midway check Jan 29, 2027, the last day Mar 30, 2027.
const W: WatchRow = {
  watch_id: 7, opportunity_id: 3, business: "Brightline", lenders: [{ id: 1, name: "Harbor" }, { id: 2, name: "Bayview" }],
  starts_on: "2026-11-30", ends_on: "2027-03-30", mid_on: "2027-01-29", mid_done_on: null, outcome: null, outcome_lender: null, outcome_on: null, fee_id: null,
};
const w = (over: Partial<WatchRow>): WatchRow => ({ ...W, ...over });

describe("lists of lenders", () => {
  test("joined with and, or or", () => {
    expect(either(["Harbor"], "or")).toBe("Harbor");
    expect(either(["Harbor", "Bayview"], "and")).toBe("Harbor and Bayview");
    expect(either(["Harbor", "Bayview", "Cedar"], "or")).toBe("Harbor, Bayview or Cedar");
  });
});

describe("a row: which lenders, until when, and the next check", () => {
  test("the row's words and its deal", () =>
    expect(watchRows(4, [W], "2026-12-10")).toEqual([
      { key: 7, watch: W, business: "Brightline", href: "/clients/4/opportunities/3", sent: "Sent to Harbor, Bayview · watching until Mar 30, 2027", check: "Midway check due Jan 29, 2027", due: false },
    ]));

  test("the midway check, then the last; was due once the day has passed", () => {
    expect(watchCheck(W, "2027-01-29")).toBe("Midway check due Jan 29, 2027");
    expect(watchCheck(W, "2027-02-01")).toBe("Midway check was due Jan 29, 2027");
    expect(watchCheck(w({ mid_done_on: "2027-01-29" }), "2027-02-01")).toBe("Last check due Mar 30, 2027");
    expect(watchCheck(W, "2027-04-02")).toBe("Last check was due Mar 30, 2027");
  });

  test("a check is due from its day on, until it is recorded", () => {
    expect(checkDue(W, "2027-01-28")).toBe(false);
    expect(checkDue(W, "2027-01-29")).toBe(true);
    expect(checkDue(w({ mid_done_on: "2027-01-29" }), "2027-03-29")).toBe(false);
    expect(checkDue(w({ mid_done_on: "2027-01-29" }), "2027-03-30")).toBe(true);
  });

  test("ended watches are not listed; a watch whose lenders all declined since says so", () => {
    expect(watchRows(4, [w({ outcome: "none", outcome_on: "2027-03-30" }), w({ watch_id: 8, outcome: "funded_elsewhere", fee_id: 2 })], "2027-04-01")).toEqual([]);
    expect(watchRows(4, [w({ lenders: [] })], "2026-12-10")[0]!.sent).toBe("Watching until Mar 30, 2027");
  });
});

describe("the needs-you card", () => {
  test("none while no check is due", () => expect(watchCard([W], "2027-01-28")).toBeNull());

  test("Watch: 1 check due, with what to ask", () =>
    expect(watchCard([W, w({ watch_id: 8, outcome: "none", outcome_on: "2027-01-02" })], "2027-01-29")).toEqual({
      key: "watches",
      kind: "overdue_work",
      tone: "info",
      who: "Watch",
      title: "1 check due",
      sentence: "Ask Harbor and Bayview whether Brightline funded with them.",
      action: { label: "See the watch", href: "#watches" },
    }));

  test("the last check's words, and the count", () => {
    const card = watchCard([w({ mid_done_on: "2027-01-29" }), w({ watch_id: 9, business: "Lakeshore" })], "2027-03-30");
    expect(card?.title).toBe("2 checks due");
    expect(card?.sentence).toBe("Last check for Brightline: did it fund with Harbor or Bayview?");
  });

  test("what to ask follows the watch's next check", () => {
    expect(askLine(W, "2026-12-01")).toBe("Ask Harbor and Bayview whether Brightline funded with them.");
    expect(askLine(w({ mid_done_on: "2027-01-29" }), "2027-02-01")).toBe("Last check for Brightline: did it fund with Harbor or Bayview?");
  });
});

describe("EN921: the Funded phase, the dialog's hint and its last day", () => {
  test("M2: a watch fee's Funded phase names the lender and the day", () => {
    expect(fundedWith(w({ outcome: "funded_elsewhere", outcome_lender: "Harbor", outcome_on: "2027-02-02", fee_id: 9 }))).toBe("Funded with Harbor on Feb 2, 2027 (120-day watch)");
    expect(fundedWith(W)).toBeNull();
    expect(fundedWith(w({ outcome: "none", outcome_on: "2027-03-30" }))).toBeNull();
  });

  test("M3: once the midway check is saved, Nothing found only ends the watch from the last day on", () => {
    expect(nothingHint(W)).toBe("Before Mar 30, 2027 this records the midway check and the watch stays open. From Mar 30, 2027 on, it ends the watch.");
    expect(nothingHint(w({ mid_done_on: "2027-01-29" }))).toBe("The midway check is saved. From Mar 30, 2027 on, Nothing found ends the watch.");
    expect(WATCH_WORDS.savedAlready).toBe("Already saved: nothing found at the midway check.");
  });

  test("M4: the funded day is at most today and the watch's last day", () => {
    expect(fundedMax(W, "2027-02-01")).toBe("2027-02-01");
    expect(fundedMax(W, "2027-04-02")).toBe("2027-03-30");
  });
});

describe("EN923 (N3): the dialog never dead-ends", () => {
  test("the fee choice shows while a lender is left to name, on an open watch or one ended with nothing found", () => {
    expect(takesFee(W)).toBe(true);
    expect(takesFee(w({ outcome: "none", outcome_on: "2027-03-30" }))).toBe(true);
    expect(takesFee(w({ lenders: [] }))).toBe(false);
    expect(takesFee(w({ outcome: "funded_elsewhere", outcome_on: "2027-02-02", fee_id: 9 }))).toBe(false);
  });

  test("Record what you found: any open watch; one ended with nothing found only for a money holder with a lender to name", () => {
    expect(recordable(w({ lenders: [] }), false)).toBe(true); // Nothing found is still there
    expect(recordable(w({ outcome: "none", outcome_on: "2027-03-30" }), true)).toBe(true);
    expect(recordable(w({ outcome: "none", outcome_on: "2027-03-30" }), false)).toBe(false);
    expect(recordable(w({ outcome: "none", outcome_on: "2027-03-30", lenders: [] }), true)).toBe(false);
    expect(recordable(w({ outcome: "funded_elsewhere", outcome_on: "2027-02-02", fee_id: 9 }), true)).toBe(false);
  });
});

test("every word passes the claims check", () => {
  const all = [
    ...Object.values(WATCH_WORDS).map((v) => (typeof v === "function" ? (v as (a: string, b: string) => string)("Mar 30, 2027", "Harbor") : v)),
    ...watchRows(4, [W], "2026-12-10").flatMap((r) => [r.sent, r.check]),
    askLine(W, "2026-12-01"),
    askLine(w({ mid_done_on: "2027-01-29" }), "2027-02-01"),
    nothingHint(W),
    nothingHint(w({ mid_done_on: "2027-01-29" })),
    fundedWith(w({ outcome: "funded_elsewhere", outcome_lender: "Harbor", outcome_on: "2027-02-02", fee_id: 9 }))!,
  ];
  expect(all.flatMap((t) => claimProblems(t)), all.join(" | ")).toEqual([]);
});
