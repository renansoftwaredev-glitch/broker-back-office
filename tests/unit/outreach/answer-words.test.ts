// Task R6d-2 (lead engine spec rev 8 R6d "The yes flow"; Screen decisions 4 and 7; Ruling EN418; R6d-1 not built 3): an answer's words on
// the Replies board. A failed Rules or Fact check blocks the send (never a warning); Check again only while the Fact check could not run; a
// fact no longer current blocks it too. What a person's Send did, and the wait a "not now" or out-of-office reply asked for.
import { describe, expect, test } from "vitest";
import { answerOutcomeWords, answerState, waitWords } from "@/lib/outreach/answer-words";
import { claimProblems } from "@/lib/funding/claims";

const passed = { rulesResult: "passed", factResult: "supported", passed: true, stale: false, problems: [], factReasons: [] };
const when = (iso: string) => `[${iso}]`;
const day = (date: string) => `<${date}>`;

describe("answerState: Send only once both checks passed", () => {
  test("both passed: Send", () => expect(answerState(passed)).toEqual({ state: "ready", words: "Both checks passed.", send: true, checkAgain: false }));
  test("a Rules-check refusal blocks it, with its problems", () => {
    const s = answerState({ ...passed, rulesResult: "refused", passed: false, factResult: null, problems: ["“40%” is on no fact of this lead."] });
    expect(s).toMatchObject({ state: "refused", send: false, checkAgain: false });
    expect(s.words).toBe("The Rules check refused it: “40%” is on no fact of this lead. Edit it to send it.");
  });
  test("an unsupported Fact check blocks it (EN418: not a warning)", () => {
    const s = answerState({ ...passed, factResult: "unsupported", passed: false, factReasons: ["Sentence 3 says more than fact 2."] });
    expect(s).toMatchObject({ state: "unsupported", send: false, checkAgain: false });
    expect(s.words).toContain("Sentence 3 says more than fact 2.");
  });
  test("a Fact check that could not run: Check again, no Send", () => {
    for (const factResult of ["unavailable", null]) {
      expect(answerState({ ...passed, factResult, passed: false })).toMatchObject({ state: "unavailable", send: false, checkAgain: true });
    }
  });
  test("passed is the database's own answer: supported but not passed is no Send", () => expect(answerState({ ...passed, passed: false }).send).toBe(false));
  test("a fact no longer current blocks it", () => expect(answerState({ ...passed, stale: true })).toMatchObject({ state: "stale", send: false }));
});

describe("answerOutcomeWords", () => {
  test("sent, and a demo", () => {
    expect(answerOutcomeWords({ status: "sent", messageId: 1 }, when)).toBe("Answer sent. It is in Waiting on them now.");
    expect(answerOutcomeWords({ status: "demo", messageId: 1 }, when)).toBe("Answer recorded as sent. This is demo data, so nothing left the app.");
  });
  test("held, with when it can go", () => {
    expect(answerOutcomeWords({ status: "held", reason: "OUTREACH_WINDOW", until: "2026-10-28T13:00:00Z" }, when))
      .toBe("Not sent yet: prospecting email goes Monday to Friday, 9 a.m. to 5 p.m. where the business is. It can go from [2026-10-28T13:00:00Z]: press Send again then.");
    expect(answerOutcomeWords({ status: "held", reason: "OUTREACH_STOPPED", until: null }, when)).toBe("Not sent yet: Stop all prospecting email is on (Settings, Sending). Press Send again once that changes.");
  });
  test("blocked and failed say why; unknown says to look first", () => {
    expect(answerOutcomeWords({ status: "blocked", reason: "OUTREACH_ANSWER" }, when)).toMatch(/^Not sent: an answer goes only to a reply from this prospect/);
    expect(answerOutcomeWords({ status: "unknown", reason: "GMAIL_HTTP_500" }, when)).toBe(
      "It is not known whether the answer went (the other side answered with error 500). Look in the mailbox's Sent folder before sending it again.",
    );
  });
});

describe("waitWords (R6d-1 not built 3)", () => {
  test("a date read from a not-now reply", () =>
    expect(waitWords("not_now", "2027-02-01", true, day)).toBe("Asked us to wait until <2027-02-01>: nothing goes before <2027-02-02>, and the run's owner has a task that day to write again."));
  test("no date read: it says so and waits the usual time", () => {
    expect(waitWords("not_now", "2026-11-26", false, day)).toBe(
      "We could not read a date in the reply, so it waits the usual 30 days: nothing goes before <2026-11-27>, and the run's owner has a task that day to write again.",
    );
    expect(waitWords("out_of_office", "2026-11-03", false, day)).toBe("We could not read a date in the reply, so it waits the usual 7 days: nothing goes before <2026-11-04>.");
  });
  test("an out-of-office return day", () => expect(waitWords("out_of_office", "2026-12-21", true, day)).toBe("Away until <2026-12-21>: nothing goes before <2026-12-22>."));
  test("the month's end rolls over", () => expect(waitWords("out_of_office", "2026-12-31", true, day)).toContain("nothing goes before <2027-01-01>"));
  test("no wait stored", () => expect(waitWords("not_now", null, false, day)).toBe("Asked us to write again later. The sequence stopped; a person writes when they asked."));
});

test("every word here makes no claim", () => {
  const all = [
    answerState(passed).words, answerState({ ...passed, stale: true }).words, answerState({ ...passed, factResult: null, passed: false }).words,
    answerOutcomeWords({ status: "sent", messageId: 1 }, when), answerOutcomeWords({ status: "demo", messageId: 1 }, when),
    waitWords("not_now", "2027-02-01", true, day), waitWords("not_now", "2027-02-01", false, day),
  ].join(" ");
  expect(claimProblems(all)).toEqual([]);
});
