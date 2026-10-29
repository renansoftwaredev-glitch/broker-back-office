// Task R6d-2 (lead engine spec rev 8 R6d "The yes flow"; Screen decisions 4 and 7; Ruling EN418; R6d-1 not built 3): an answer's words on
// the Replies board. A failed Rules or Fact check blocks the send (never a warning); Check again only while the Fact check could not run; a
// fact no longer current blocks it too. What a person's Send did, and the wait a "not now" or out-of-office reply asked for.
import { describe, expect, test } from "vitest";
import { type AnswerOutcome, answerOutcomeWords, answerState, draftedBeforeDay, laterOf, laterWords, taskReplyLink, waitCame, waitWords } from "@/lib/outreach/answer-words";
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

// Task R6f-1 (carry C244): what a Send leaves for later, and its words on the board
describe("laterOf and laterWords", () => {
  const at = "2026-10-29T13:00:00Z";
  test.each([
    [{ status: "sent", messageId: 1 }, { send_at: null, send_code: null }],
    [{ status: "demo", messageId: 1 }, { send_at: null, send_code: null }],
    [{ status: "held", reason: "OUTREACH_WINDOW", until: at }, { send_at: at, send_code: "OUTREACH_WINDOW" }],
    [{ status: "held", reason: "OUTREACH_STOPPED", until: at }, { send_at: at, send_code: "OUTREACH_STOPPED" }],
    [{ status: "held", reason: "OUTREACH_DUPLICATE", until: at }, { send_at: null, send_code: null }], // it went today
    [{ status: "held", reason: "GATE_ERROR", until: null }, { send_at: null, send_code: "GATE_ERROR" }],
    [{ status: "blocked", reason: "OB059" }, { send_at: null, send_code: "OB059" }],
    [{ status: "failed", reason: "GMAIL_SEND_FAILED" }, { send_at: null, send_code: "GMAIL_SEND_FAILED" }],
    [{ status: "unknown", reason: "UNEXPECTED" }, { send_at: null, send_code: "UNEXPECTED" }],
  ] as [AnswerOutcome, unknown][])("%j", (outcome, later) => expect(laterOf(outcome)).toEqual(later));
  // fold (EN492 N3): and until when it may (its deadline, 3 business days after the press)
  test("a later send waiting says when, the hold it waits for, and until when it goes by itself", () =>
    expect(laterWords(at, "OUTREACH_WINDOW", when, "2026-11-03T13:00:00Z")).toBe("Send when the window opens: it goes by itself from [2026-10-29T13:00:00Z], through both "
      + "checks and the sending rules again. Held now: prospecting email goes Monday to Friday, 9 a.m. to 5 p.m. where the business is. It goes by itself until "
      + "[2026-11-03T13:00:00Z]; after that, press Send again."));
  test("back in Needs you: a refusal in its own words, a gate code as the gate says it", () => {
    expect(laterWords(null, "OB033", when, null)).toBe("This answer quotes a fact that is out of date or no longer open. Edit it to leave that fact out.");
    expect(laterWords(null, "OB059", when, null)).toBe("Not sent: an answer goes only to the address the reply came from, and the contact's email is not that address now.");
    // fix round (Ruling EN491): M4 someone else at the business wrote it; M2 it waited too long; M5 they wrote again
    expect(laterWords(null, "OB062", when, null)).toBe("Someone else at the business wrote this reply; add them as a contact to answer them.");
    expect(laterWords(null, "OB060", when, null)).toBe("It waited too long to go by itself (3 business days): press Send again.");
    expect(laterWords(null, "OB061", when, null)).toBe("They wrote again since: answer their newest reply.");
    expect(answerOutcomeWords({ status: "blocked", reason: "OB062" }, when)).toBe("Someone else at the business wrote this reply; add them as a contact to answer them.");
    expect(laterWords(null, "toString", when, null)).toBe("Not sent: something went wrong."); // never a property of the words' object
  });
  test("nothing waiting, nothing said", () => expect(laterWords(null, null, when, "2026-11-03T13:00:00Z")).toBeNull());
});

describe("answerOutcomeWords", () => {
  test("sent, and a demo", () => {
    expect(answerOutcomeWords({ status: "sent", messageId: 1 }, when)).toBe("Answer sent. It is in Waiting on them now.");
    expect(answerOutcomeWords({ status: "demo", messageId: 1 }, when)).toBe("Answer recorded as sent. This is demo data, so nothing left the app.");
  });
  test("held, with when it goes by itself (R6f-1, carry C244: Send when the window opens)", () => {
    expect(answerOutcomeWords({ status: "held", reason: "OUTREACH_WINDOW", until: "2026-10-28T13:00:00Z" }, when))
      .toBe("Not sent yet: prospecting email goes Monday to Friday, 9 a.m. to 5 p.m. where the business is. Send when the window opens: it goes by itself from "
        + "[2026-10-28T13:00:00Z], through both checks and the sending rules again. Cancel stops that.");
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

// fix round (EN479 I3): the day a not-now reply gave has come in the account's zone (that day, not the day after); the task to write again
// links to the reply on Replies
describe("waitCame and the task's link", () => {
  const ny = "America/New_York";
  test("from the day itself, in the account's zone", () => {
    expect(waitCame("2026-11-02", new Date("2026-11-02T04:30:00Z"), ny)).toBe(false); // 11:30 PM Nov 1 in New York
    expect(waitCame("2026-11-02", new Date("2026-11-02T05:30:00Z"), ny)).toBe(true);
    expect(waitCame("2026-11-02", new Date("2026-12-01T05:30:00Z"), ny)).toBe(true);
    expect(waitCame(null, new Date("2026-12-01T05:30:00Z"), ny)).toBe(false);
  });
  test("a write-again task opens its reply on Replies; any other task has no such link", () => {
    expect(taskReplyLink("outreach_wait:812", 7)).toBe("/clients/7/prospecting/replies?reply=812#open-reply");
    expect(taskReplyLink("outreach_prep:9", 7)).toBeNull();
    expect(taskReplyLink("outreach_wait:812; drop", 7)).toBeNull();
    expect(taskReplyLink(null, 7)).toBeNull();
  });
});

// EN484 C-3: an answer drafted before a not-now reply's day (for its earlier positive label) is replaced on that day; one drafted on the day
// or after, a person's included, stays
describe("draftedBeforeDay", () => {
  const ny = "America/New_York";
  const notNow = { reply_label: "not_now", waits_until: "2026-11-02" };
  test("before midnight of the day, in the account's zone", () => {
    expect(draftedBeforeDay("2026-11-02T03:59:00Z", notNow, ny)).toBe(true); // 11:59 PM Nov 1 in New York
    expect(draftedBeforeDay("2026-11-02T05:00:00Z", notNow, ny)).toBe(false); // 12:00 AM Nov 2 (EST)
    expect(draftedBeforeDay("2026-11-05T15:00:00Z", notNow, ny)).toBe(false);
  });
  // the Replies board and draftAnswer share these checks
  test("only a not-now reply with a day", () => {
    expect(draftedBeforeDay("2026-10-01T15:00:00Z", { ...notNow, reply_label: "interested" }, ny)).toBe(false);
    expect(draftedBeforeDay("2026-10-01T15:00:00Z", { ...notNow, reply_label: "out_of_office" }, ny)).toBe(false);
    expect(draftedBeforeDay("2026-10-01T15:00:00Z", { ...notNow, waits_until: null }, ny)).toBe(false);
  });
});

describe("a double press of Send (EN479 M13)", () => {
  test("an answer already gone today says so, never to press Send again", () =>
    expect(answerOutcomeWords({ status: "held", reason: "OUTREACH_DUPLICATE", until: "2026-10-29T04:00:00Z" }, when)).toBe("Already sent or sending today.")); // EN482 M-e
});

test("every word here makes no claim", () => {
  const all = [
    answerState(passed).words, answerState({ ...passed, stale: true }).words, answerState({ ...passed, factResult: null, passed: false }).words,
    answerOutcomeWords({ status: "sent", messageId: 1 }, when), answerOutcomeWords({ status: "demo", messageId: 1 }, when),
    waitWords("not_now", "2027-02-01", true, day), waitWords("not_now", "2027-02-01", false, day),
  ].join(" ");
  expect(claimProblems(all)).toEqual([]);
});
