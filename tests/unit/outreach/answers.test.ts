// Task R6d-2 (lead engine spec rev 8 R6d "The yes flow", Screen decisions 7 and 8; EN418; EN428 C31; R6d-1 not built 3): the answer's pure
// parts: its structure (the greeting, a thank-you, the three strongest findings as their own sentences, one offer whose company fact exists,
// the close), the Rules check on it and on a person's free sentences, the booking link's paragraph, the 2-business-hour clock in Trifecta's
// own hours and zone, and the date a "not now" or out-of-office reply gives.
import { describe, expect, test } from "vitest";
import { ANSWER_WAIT_DAYS, answerBody, answerDueAt, answerStructure, BOOKING_LINE, bookingParagraph, waitsUntil } from "@/lib/outreach/answers";
import { rulesCheck } from "@/lib/outreach/rules-check";
import { type DraftStructure, renderDraft } from "@/lib/outreach/structure";
import { answerCtx, RENDER, sheetOf } from "./writing";

const local = sheetOf("harbor", "local"); // the offers' company facts exist
const plain = sheetOf("harbor", "default"); // only company_name
const SUBJECT = { text: "About the Harbor Air website", facts: [] };
const SEVERITY = { "finding:5001": 3, "finding:5002": 1, "finding:5003": 4, "finding:5004": 2, "finding:5005": 2, "finding:5006": 3 };
const REPLYING = { ...RENDER, replying: true as const };
const check = (s: DraftStructure, sheet = local) => rulesCheck(s, renderDraft(s, sheet, REPLYING), sheet, answerCtx({ replyText: "Sure, what did you find?" }));
const withFree = (s: DraftStructure, text: string): DraftStructure => ({ ...s, sentences: [...s.sentences.slice(0, -1), { text, facts: [] }, s.sentences.at(-1)!] });

describe("the drafted answer", () => {
  const s = answerStructure(local, { subject: SUBJECT, severity: SEVERITY });

  test("greets by name, thanks them, states the three strongest findings word for word, offers one answer to them, and closes", () => {
    expect(s.subject).toEqual(SUBJECT);
    expect(s.sentences[0]).toEqual({ phrase: "greet_name", slots: [{ name: "first_name", value: "Maria" }] });
    expect(s.sentences[1]).toEqual({ text: "Thanks for getting back to me.", facts: [] });
    // severity 4, then 3 and 3 (the newer day first), never a weaker one
    expect(s.sentences.slice(2, 5)).toEqual([
      { text: "We called your main line on Tuesday, Oct 20 at 7:40 PM and it rang out.", facts: ["finding:5003"] },
      { text: "We did not find a way to book online on the 7 pages we read on Oct 25, 2026.", facts: ["finding:5001"] },
      { text: "Real visitors on phones waited 8.2 seconds for the home page to load, measured on Oct 25, 2026.", facts: ["finding:5006"] },
    ]);
    expect(s.sentences[5]).toEqual({ phrase: "offer_answering", slots: [{ name: "trade", value: "HVAC" }] });
    expect(s.sentences.at(-1)).toEqual({ phrase: "close_reply", slots: [] });
    expect(s.sentences).toHaveLength(7);
  });

  test("passes the Rules check as an answer", () => expect(check(s)).toEqual([]));

  test("offers nothing whose company fact does not exist (EN418)", () => {
    const bare = answerStructure(plain, { subject: SUBJECT, severity: SEVERITY });
    expect(bare.sentences.some((x) => "phrase" in x && x.phrase.startsWith("offer_"))).toBe(false);
    expect(check(bare, plain)).toEqual([]);
  });

  test("an offer only for a finding the answer states", () => {
    // the strongest three without a missed call: the answering offer has nothing to answer, so the booking one comes instead
    const s2 = answerStructure(local, { subject: SUBJECT, severity: { ...SEVERITY, "finding:5003": 0 } });
    expect(s2.sentences.filter((x) => "phrase" in x && x.phrase.startsWith("offer_"))).toEqual([{ phrase: "offer_booking", slots: [] }]);
    expect(check(s2)).toEqual([]);
  });

  test("greets the team with no first name, and stands with no finding at all", () => {
    const none = answerStructure({ ...plain, contactFirstName: null, facts: [] }, { subject: SUBJECT, severity: {} });
    expect(none.sentences.map((x) => ("phrase" in x ? x.phrase : x.text))).toEqual(["greet_team", "Thanks for getting back to me.", "close_reply"]);
  });

  test("the subject is the thread's, as Re:", () => expect(renderDraft(s, local, REPLYING).subject).toBe("Re: About the Harbor Air website"));
  // fix round 2 (EN482 R1): the answer to a not-now reply opens and closes for the time they asked for, and passes the Rules check
  test("a not-now reply's answer: You asked to hear back around now, and If now is a better time to talk", () => {
    const later = answerStructure(local, { subject: SUBJECT, severity: SEVERITY, notNow: true });
    expect(later.sentences[1]).toEqual({ text: "You asked to hear back around now.", facts: [] });
    expect(later.sentences.at(-1)).toEqual({ text: "If now is a better time to talk, just reply to this email.", facts: [] });
    expect(later.sentences.some((x) => "text" in x && x.text === "Thanks for getting back to me.")).toBe(false);
    expect(check(later)).toEqual([]);
    const bare = answerStructure({ ...plain, facts: [] }, { subject: SUBJECT, severity: {}, notNow: true });
    expect(bare.sentences.map((x) => ("phrase" in x ? x.phrase : x.text))).toEqual(["greet_name", "You asked to hear back around now.", "If now is a better time to talk, just reply to this email."]);
    const old = { ...plain, facts: [] }; // weeks later: no finding is current, so the footer's day is the newest read (R1)
    expect(rulesCheck(bare, renderDraft(bare, old, { ...REPLYING, siteReadOn: "2026-09-01" }), old, answerCtx({ replyText: "Not now, write in a month." }))).toEqual([]);
  });
  // fix round 2 (EN482 R1): an answer's footer names the newest day we read the site, whatever its age (the sheet keeps only current ones)
  test("an answer's footer names the newest site read even when the sheet has none current", () => {
    const old = { ...plain, facts: [] };
    expect(renderDraft(s, old, REPLYING).footer).toBeNull();
    expect(renderDraft(s, old, { ...REPLYING, siteReadOn: "2026-09-01" }).footer).toContain("we looked at harbor-air.example on Sep 1, 2026.");
    expect(check(answerStructure(old, { subject: SUBJECT, severity: {} }), old)).toContainEqual(expect.objectContaining({ code: "FOOTER" }));
    expect(rulesCheck(answerStructure(old, { subject: SUBJECT, severity: {} }), renderDraft(answerStructure(old, { subject: SUBJECT, severity: {} }), old, { ...REPLYING, siteReadOn: "2026-09-01" }),
      old, answerCtx({ replyText: "Sure" }))).toEqual([]);
  });
  test("a library subject stays the library line with its slots, so the business's name in it is no unlisted name", () => {
    const phrased = answerStructure(local, { subject: { phrase: "subject_site", slots: [{ name: "business_name", value: "Harbor Air" }] }, severity: SEVERITY });
    expect(renderDraft(phrased, local, REPLYING).subject).toBe("Re: About the Harbor Air website");
    expect(check(phrased)).toEqual([]);
  });
});

describe("a person's free sentences (EN428 C31; Screen decision 7 as EN418 revised it)", () => {
  const s = answerStructure(local, { subject: SUBJECT, severity: SEVERITY });
  test('"We cut missed calls 40%" is refused, so the answer cannot be sent', () => {
    const codes = check(withFree(s, "We cut missed calls 40%.")).map((p) => p.code);
    expect(codes).toContain("COMPANY_CLAIM");
    expect(codes).toContain("UNLISTED");
  });
  test('"Thanks for getting back to me." passes', () => expect(check(withFree(s, "Thanks for getting back to me."))).toEqual([]));
  test("a free sentence with no number, date or name that is not about us passes", () => expect(check(withFree(s, "Most mornings are easiest for a call."))).toEqual([]));
  test("a free sentence naming a day not on the sheet is refused", () => expect(check(withFree(s, "Does Thursday work?")).map((p) => p.code)).toContain("UNLISTED"));
});

describe("the booking link's paragraph", () => {
  // fix round (EN479 M5): its 7 days are said, so the sentence stays true after a week (calendars.ts's words)
  test("the words the gate reads", () => {
    expect(BOOKING_LINE).toBe("If it helps to talk it through, pick a time that suits you: {link}. The link works for one booking within 7 days.");
    expect(bookingParagraph("https://app.example.test/b/t/abc")).toBe("If it helps to talk it through, pick a time that suits you: https://app.example.test/b/t/abc. The link works for one booking within 7 days.");
  });
  test("goes between the checked text and the footer, or not at all", () => {
    expect(answerBody("Hi Maria,", "https://app.example.test/b/t/abc", "FOOTER")).toBe(
      "Hi Maria,\n\nIf it helps to talk it through, pick a time that suits you: https://app.example.test/b/t/abc. The link works for one booking within 7 days.\n\nFOOTER",
    );
    expect(answerBody("Hi Maria,", null, "FOOTER")).toBe("Hi Maria,\n\nFOOTER");
  });
});

describe("answerDueAt: 2 business hours in Trifecta's own hours and zone (Screen decision 8)", () => {
  const weekdays = { hours: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, opens: "09:00", closes: "17:00" })), closed: [], timeZone: "America/New_York" };
  test("within the day", () => expect(answerDueAt(new Date("2026-10-27T14:00:00Z"), weekdays).toISOString()).toBe("2026-10-27T16:00:00.000Z"));
  test("skips the night", () => expect(answerDueAt(new Date("2026-10-27T20:30:00Z"), weekdays).toISOString()).toBe("2026-10-28T14:30:00.000Z"));
  test("skips the weekend", () => expect(answerDueAt(new Date("2026-10-30T20:00:00Z"), weekdays).toISOString()).toBe("2026-11-02T15:00:00.000Z"));
  test("reads the account's zone, not the prospect's", () => {
    const chicago = { ...weekdays, timeZone: "America/Chicago" };
    expect(answerDueAt(new Date("2026-10-27T13:30:00Z"), chicago).toISOString()).toBe("2026-10-27T16:00:00.000Z");
  });
  test("a closed day is skipped", () => {
    const closed = { ...weekdays, closed: [{ starts_on: "2026-10-28", ends_on: "2026-10-28", repeats_yearly: false }] };
    expect(answerDueAt(new Date("2026-10-27T20:00:00Z"), closed).toISOString()).toBe("2026-10-29T14:00:00.000Z");
  });
  test("no hours set: 2 hours", () => expect(answerDueAt(new Date("2026-10-27T03:00:00Z"), { ...weekdays, hours: [] }).toISOString()).toBe("2026-10-27T05:00:00.000Z"));
});

describe("waitsUntil: the date a reply asks us to wait until (R6d-1 not built 3)", () => {
  const at = new Date("2026-12-14T15:00:00Z"); // Monday, Dec 14, 10:00 in New York
  const read = (label: "not_now" | "out_of_office", text: string) => waitsUntil(label, text, at, "America/New_York");
  test.each([
    ["out_of_office", "I am out of the office until Dec 21 with limited access to email.", "2026-12-21"],
    ["out_of_office", "Back on Monday, December 21st.", "2026-12-21"],
    ["out_of_office", "Back on Monday, December 28th.", "2026-12-28"], // EN482 R3: a weekday then its date is that date, not the next Monday
    ["out_of_office", "Away until 12/28.", "2026-12-28"],
    ["out_of_office", "I'm away until 2027-01-04.", "2027-01-04"],
    ["out_of_office", "Out until 4 January.", "2027-01-04"],
    ["not_now", "Not right now. Try us again in February.", "2027-02-01"],
    ["not_now", "Busy season. Write again next month.", "2027-01-01"],
    ["not_now", "Can you reach out next week?", "2026-12-21"],
    ["not_now", "Check back in 3 weeks.", "2027-01-04"],
    ["not_now", "Ask me again in two months.", "2027-02-14"],
    ["not_now", "Not until after March 15.", "2027-03-15"],
  ] as const)("%s %j: %s", (label, text, day) => expect(read(label, text)).toEqual({ day, read: true }));

  test("a day already past this year is next year's", () => expect(read("not_now", "Try again Oct 1.")).toEqual({ day: "2027-10-01", read: true }));
  test("a date it cannot read says so and waits the default", () => {
    expect(read("not_now", "Not now, maybe later.")).toEqual({ day: "2027-01-13", read: false });
    expect(read("out_of_office", "I am travelling with no email.")).toEqual({ day: "2026-12-21", read: false });
    expect(ANSWER_WAIT_DAYS).toEqual({ not_now: 30, out_of_office: 7 });
  });
  test("a date over 400 days away is not read", () => {
    expect(read("not_now", "Write again in 2029.").read).toBe(false);
    expect(read("not_now", "Write again on March 1, 2029.")).toEqual({ day: "2027-01-13", read: false });
  });
  test("a number that is no date is not one", () => expect(read("out_of_office", "Call 813 555 0100 if urgent.").read).toBe(false));
  test("the date after until, back and the like wins, whatever way each is written", () => {
    expect(read("out_of_office", "Out until Dec 18, back for good Jan 4.")).toEqual({ day: "2026-12-18", read: true });
    expect(read("out_of_office", "Back 12/28, or Jan 4 at the latest.")).toEqual({ day: "2026-12-28", read: true });
  });
  test("through decides even when a later date follows", () =>
    expect(waitsUntil("out_of_office", "Out through Nov 2, all caught up by Nov 9.", new Date("2026-10-28T14:00:00Z"), "America/New_York")).toEqual({ day: "2026-11-02", read: true }));
  test("with no such word, the latest date", () => expect(read("out_of_office", "Away Dec 15, Dec 16 and Dec 17.")).toEqual({ day: "2026-12-17", read: true }));
  // fix round (EN479 I2): the review's three out-of-office texts, received Wednesday, Oct 28, 2026 (a range's end, never its start)
  test.each([
    ["I am out of the office from October 27 until November 3.", "2026-11-03"],
    ["I'm out of the office Oct 28 - Nov 3, returning Nov 4.", "2026-11-03"],
    ["on vacation from 10/26 through 11/2", "2026-11-02"],
  ])("%j: %s", (text, day) => expect(waitsUntil("out_of_office", text, new Date("2026-10-28T14:00:00Z"), "America/New_York")).toEqual({ day, read: true }));
  // fix round 2 (EN482 R3): only the words above a signature and outside list-footer lines are read; a word date after an end word is an
  // end; the first end in range wins; the latest date only when nothing says when they are back
  test.each([
    ["Out this week, back Monday.\n--\nJane, est. March 3", "2026-11-02"],
    ["Out of office until next Monday. Join our open house Dec 5!", "2026-11-02"],
    ["I will return Monday. Office closed Nov 11 for Veterans Day.", "2026-11-02"],
    ["I was out until Oct 27 and now I'm traveling again until Nov 5.", "2026-11-05"],
    ["Out of office from Oct 26 to Oct 27; back Nov 3.", "2026-11-03"],
    ["Back tomorrow. Our showroom sale ends Dec 1.", "2026-10-29"],
    ["I am out and will be back next week. Holiday hours start Dec 20.", "2026-11-02"],
    ["Away until Nov 9.\nTo unsubscribe from our newsletter by Dec 31, click here.", "2026-11-09"],
  ])("%j: %s", (text, day) => expect(waitsUntil("out_of_office", text, new Date("2026-10-28T14:00:00Z"), "America/New_York")).toEqual({ day, read: true }));
  // EN484 C-1: a weekday is passed over only when an explicit date starts right after it; a time or "the 2nd" after it keeps the weekday
  test.each([
    ["Out until Friday 5pm.", "2026-10-30"],
    ["Back Monday 8 AM.", "2026-11-02"],
    ["Back Monday the 2nd.", "2026-11-02"],
    ["Back Monday, 2 November.", "2026-11-02"],
    ["Back Monday, all caught up by Nov 9.", "2026-11-02"], // a date later in the text is not the weekday's
  ])("%j: %s", (text, day) => expect(waitsUntil("out_of_office", text, new Date("2026-10-28T14:00:00Z"), "America/New_York")).toEqual({ day, read: true }));
  // Task R6f-1 (carry C256): "next week" right before or after a weekday reads that weekday in the week that starts next Monday; apart from
  // it (another sentence), the weekday is this week's (received Wednesday 2026-10-28)
  test.each([
    ["Back Friday, next week.", "2026-11-06"],
    ["Back Friday next week.", "2026-11-06"],
    ["Back on Friday of next week.", "2026-11-06"],
    ["Back next week Friday.", "2026-11-06"],
    ["Back next week, on Friday.", "2026-11-06"],
    ["Back Monday next week.", "2026-11-02"],
    ["Out until Tuesday next week, back Wednesday.", "2026-11-03"],
    ["Back Friday.", "2026-10-30"],
    ["Back next week.", "2026-11-02"],
    ["Back Friday. Next week the office is open as usual.", "2026-10-30"],
  ])("C256 %j: %s", (text, day) => expect(waitsUntil("out_of_office", text, new Date("2026-10-28T14:00:00Z"), "America/New_York")).toEqual({ day, read: true }));
  // a closure's "Friday next week" is one date passed over whole: neither its weekday nor its "next week" is read alone
  test.each(["Closed Friday next week for inventory.", "The shop is closed next week, on Friday."])("C256 closed %j: the usual wait", (text) =>
    expect(waitsUntil("out_of_office", text, new Date("2026-10-28T14:00:00Z"), "America/New_York")).toEqual({ day: "2026-11-04", read: false }));
  test("C256: a not-now \"Friday next week\" reads that Friday too", () =>
    expect(waitsUntil("not_now", "Call me Friday next week.", new Date("2026-10-28T14:00:00Z"), "America/New_York")).toEqual({ day: "2026-11-06", read: true }));
  test("a date in words right after a weekday keeps the weekday (only an explicit date names it)", () =>
    expect(waitsUntil("out_of_office", "Back Thursday, tomorrow if my flight is early.", new Date("2026-10-26T14:00:00Z"), "America/New_York"))
      .toEqual({ day: "2026-10-29", read: true }));
  // EN484 C-2: out of office, a date right after closed, since, est., sale or ends is no return day (a closure, a signature, a promotion)
  test.each([
    "I'm out of the office this week. Our office will be closed Nov 27-28 for Thanksgiving.",
    "I'm out of the office with limited access to email. Please note our office is closed Nov 11.",
    "I'm out of the office this week. Acme Plumbing, serving Tampa since 06/15",
    "Out this week. Jane Reyes, est. March 3",
    "I'm out today. Our fall sale ends Nov 30!",
    "Away today. Sale Dec 5 only.",
  ])("out of office %j: no return day", (text) =>
    expect(waitsUntil("out_of_office", text, new Date("2026-10-28T14:00:00Z"), "America/New_York")).toEqual({ day: "2026-11-04", read: false }));
  test("only right before the date: one of those words earlier on keeps the return day", () =>
    expect(waitsUntil("out_of_office", "The office is closed today. I am back Nov 3.", new Date("2026-10-28T14:00:00Z"), "America/New_York"))
      .toEqual({ day: "2026-11-03", read: true }));
  test("a not-now reply still reads a date after those words (C-2 is out of office only)", () =>
    expect(waitsUntil("not_now", "Try us after the sale ends Nov 30.", new Date("2026-10-28T14:00:00Z"), "America/New_York")).toEqual({ day: "2026-11-30", read: true }));
  test("a date only below the signature is never read", () =>
    expect(waitsUntil("out_of_office", "I'm out of the office this week.\n--\nAcme Plumbing, serving Tampa since 06/15", new Date("2026-10-28T14:00:00Z"), "America/New_York"))
      .toEqual({ day: "2026-11-04", read: false }));
  // fix round 2 (EN482 M-a): the recent-past rule is for out of office only: a not-now reply's day with no year is the next one
  test("a not-now reply's day with no year is the next one, however recently it passed", () => {
    expect(waitsUntil("not_now", "Try again Oct 1.", new Date("2026-10-28T14:00:00Z"), "America/New_York")).toEqual({ day: "2027-10-01", read: true });
    expect(waitsUntil("not_now", "Reach out Sept 15.", new Date("2026-10-28T14:00:00Z"), "America/New_York")).toEqual({ day: "2027-09-15", read: true });
  });
  test("a day with no year that passed within 60 days is past, so not read", () => {
    expect(waitsUntil("out_of_office", "Back Oct 20.", new Date("2026-10-28T14:00:00Z"), "America/New_York")).toEqual({ day: "2026-11-04", read: false });
    expect(waitsUntil("out_of_office", "Back Aug 1.", new Date("2026-10-28T14:00:00Z"), "America/New_York")).toEqual({ day: "2027-08-01", read: true }); // 88 days ago: next year's
  });
});
