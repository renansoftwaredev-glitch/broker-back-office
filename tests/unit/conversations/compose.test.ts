import { describe, expect, it } from "vitest";
import { claimProblems } from "@/lib/funding/claims";
import { addressList, COMPOSE_WORDS, counterWords, laterDefault, laterWords, quietWords, shortenerIn, smsSegments, textsWords } from "@/lib/conversations/compose";
import { scheduledWords } from "@/lib/conversations/status";

const repeat = (ch: string, n: number) => ch.repeat(n);

describe("smsSegments: GSM-7 (160, then 153 a text)", () => {
  it.each([
    ["", 1, 160],
    [repeat("a", 1), 1, 159],
    [repeat("a", 160), 1, 0],
    [repeat("a", 161), 2, 145],
    [repeat("a", 306), 2, 0],
    [repeat("a", 307), 3, 152],
  ])("%#: %s characters", (text, segments, left) => {
    expect(smsSegments(text)).toMatchObject({ encoding: "gsm", segments, left });
  });
  it("an extension character (€ { } [ ] ~ ^ \\ |) counts twice", () => {
    expect(smsSegments(repeat("a", 158) + "€")).toMatchObject({ encoding: "gsm", segments: 1, left: 0 });
    expect(smsSegments(repeat("a", 159) + "€")).toMatchObject({ encoding: "gsm", segments: 2 });
  });
  it("an extension character is never split across two texts", () => {
    // 152 plain then € (2 units) fills the first text to 154 > 153: the € starts the second
    expect(smsSegments(repeat("a", 152) + "€" + repeat("a", 10))).toMatchObject({ segments: 2, left: 153 - 12 });
  });
});

describe("smsSegments: UCS-2 (70, then 67 a text)", () => {
  it.each([
    [repeat("ж", 70), 1, 0],
    [repeat("ж", 71), 2, 63],
    [repeat("ж", 134), 2, 0],
    [repeat("ж", 135), 3, 66],
  ])("%#: Cyrillic", (text, segments, left) => {
    expect(smsSegments(text)).toMatchObject({ encoding: "ucs2", segments, left });
  });
  it("one character outside GSM-7 makes the whole text UCS-2", () => {
    expect(smsSegments(repeat("a", 69) + "’")).toMatchObject({ encoding: "ucs2", segments: 1, left: 0 });
    expect(smsSegments(repeat("a", 70) + "’")).toMatchObject({ encoding: "ucs2", segments: 2 });
  });
  it("an emoji takes two units and never splits across two texts", () => {
    expect(smsSegments("Thanks 😀")).toMatchObject({ encoding: "ucs2", segments: 1, left: 70 - 9 });
    expect(smsSegments(repeat("a", 68) + "😀")).toMatchObject({ segments: 1, left: 0 });
    expect(smsSegments(repeat("a", 69) + "😀")).toMatchObject({ segments: 2 });
    // 66 then an emoji: 68 > 67, so the emoji starts the second text
    expect(smsSegments(repeat("a", 66) + "😀" + repeat("a", 5))).toMatchObject({ segments: 2, left: 67 - 7 });
  });
});

describe("counterWords", () => {
  it.each([
    ["", "1 text · 160 left"],
    [repeat("a", 62), "1 text · 98 left"],
    [repeat("a", 160), "1 text · 0 left"],
    [repeat("a", 161), "2 texts"],
    [repeat("a", 307), "3 texts"],
    ["Hi 😀", "1 text · 65 left"],
  ])("%#", (text, words) => expect(counterWords(text)).toBe(words));

  // fix round 1, M1: a contact's first text gets the business name and the STOP line at send (firstSmsText, the send path's own rule)
  it.each([
    // "Ace Plumbing: " (14) + 2 + " Reply STOP to opt out." (23) = 39
    ["Hi", "1 text · 121 left (includes the business name and STOP line)"],
    // 14 + 140 + 23 = 177
    [repeat("a", 140), "2 texts (includes the business name and STOP line)"],
    // it names the business and says Reply STOP: counted as typed
    ["Ace Plumbing here. Reply STOP to opt out.", "1 text · 119 left"],
  ])("a first text: %s", (text, words) => expect(counterWords(text, "Ace Plumbing")).toBe(words));
  it("the same text that is not a first one counts as typed", () => expect(counterWords(repeat("a", 140), null)).toBe("1 text · 20 left"));
});

describe("textsWords (M6: what is read out, only when the number of texts changes)", () => {
  it.each([
    ["", null, "1 text"],
    [repeat("a", 161), null, "2 texts"],
    [repeat("a", 140), "Ace Plumbing", "2 texts"],
  ])("%#", (text, business, words) => expect(textsWords(text, business)).toBe(words));
});

describe("shortenerIn (Task 100's list)", () => {
  it.each([
    ["See bit.ly/abc", "bit.ly"],
    ["https://tinyurl.com/x", "tinyurl.com"],
    ["go to t.co/x now", "t.co"],
    ["RB.GY/abc", "rb.gy"],
    ["www.bit.ly/abc", "bit.ly"],
    ["bit.ly.", "bit.ly"],
    ["visit our site", null],
    ["at.com and t.company", null],
    ["rabbit.ly is a name", null],
  ])("%s", (text, found) => expect(shortenerIn(text)).toBe(found));
});

describe("addressList (CC and BCC)", () => {
  it("reads commas, semicolons and spaces, and drops repeats", () => {
    expect(addressList(" a@b.co, c@d.org;  a@b.co ")).toEqual({ ok: true, list: ["a@b.co", "c@d.org"] });
  });
  it("is empty for nothing", () => expect(addressList("  ")).toEqual({ ok: true, list: [] }));
  it("names the first address that is not one", () => {
    expect(addressList("a@b.co, nope, x@")).toEqual({ ok: false, error: "This is not an email address: nope" });
  });
  it("takes at most 10", () => {
    const many = Array.from({ length: 11 }, (_, i) => `p${i}@x.co`).join(",");
    expect(addressList(many)).toEqual({ ok: false, error: "Use 10 addresses or fewer" });
  });
});

describe("laterWords and quietWords (the client's zone)", () => {
  const zone = "America/Chicago";
  const now = new Date("2026-10-16T22:29:00Z"); // Friday 5:29 PM in Chicago
  it.each([
    ["2026-10-16T23:00:00Z", "Today 6:00 PM, Chicago time"],
    ["2026-10-17T14:00:00Z", "Tomorrow 9:00 AM, Chicago time"],
    ["2026-10-21T14:30:00Z", "Wed, Oct 21, 9:30 AM, Chicago time"],
    ["2027-01-04T15:00:00Z", "Mon, Jan 4, 2027, 9:00 AM, Chicago time"],
  ])("%s reads %s", (iso, words) => expect(laterWords(iso, now, zone)).toBe(words));
  it("New York reads its own city", () => expect(laterWords("2026-10-17T13:00:00Z", now, "America/New_York")).toBe("Tomorrow 9:00 AM, New York time"));
  it("quiet hours say so and offer the next time", () => {
    expect(quietWords("2026-10-17T13:00:00Z", now, zone)).toBe("That time is in this contact's quiet hours for texts. The next allowed time is Tomorrow 8:00 AM, Chicago time.");
  });
});

describe("scheduledWords", () => {
  const zone = "America/Chicago";
  const now = new Date("2026-10-16T22:29:00Z");
  const row = { send_at: "2026-10-17T14:00:00Z", status: "scheduled", error_code: null };
  it.each([
    [row, "Scheduled for Tomorrow 9:00 AM, Chicago time"],
    [{ ...row, error_code: "QUIET_HOURS" }, "Scheduled for Tomorrow 9:00 AM, Chicago time (moved: quiet hours)"],
    [{ ...row, status: "sending" }, "Sending"],
    [{ ...row, status: "failed", error_code: "NO_CONSENT" }, "Failed: no consent for this message"],
    [{ ...row, status: "failed", error_code: null }, "Failed: the message was not sent"],
    [{ ...row, status: "cancelled", error_code: "OPTED_OUT" }, "Cancelled: they opted out"],
    [{ ...row, status: "cancelled", error_code: "DND" }, "Cancelled: Do not disturb is on for this channel"],
    [{ ...row, status: "cancelled", error_code: "TOO_LATE" }, "Too late: it was due over a day ago"], // EN280
  ])("%#", (r, words) => expect(scheduledWords(r, now, zone)).toBe(words));
});

it("the composer's words pass claimProblems", () => {
  const all = [...Object.values(COMPOSE_WORDS), counterWords("hi"), laterWords("2026-10-17T14:00:00Z", new Date("2026-10-16T22:29:00Z"), "America/Chicago")];
  for (const words of all) expect(claimProblems(words), words).toEqual([]);
});

// C161: Send later opens on a whole hour 1 to 2 hours ahead, never one in the hour's last minute (inside the one-minute edit cut-off, CV004)
describe("laterDefault", () => {
  it.each([
    ["2026-10-19T00:53:00Z", "2026-10-18T21:00"], // 19:53 in Chicago: 21:00, not 20:00 seven minutes away
    ["2026-10-19T00:59:30Z", "2026-10-18T21:00"],
    ["2026-10-19T00:00:00Z", "2026-10-18T21:00"], // on the hour: two hours ahead
    ["2026-10-19T03:30:00Z", "2026-10-19T00:00"], // across midnight
  ])("%s", (now, want) => {
    expect(laterDefault(Date.parse(now), "America/Chicago")).toBe(want);
  });
  it("the hour before clocks fall back opens past the repeated hour, never minutes away", () => {
    expect(laterDefault(Date.parse("2026-11-01T05:59:30Z"), "America/Chicago")).toBe("2026-11-01T02:00"); // 00:59:30 CDT
  });
  it("a zone half an hour off still opens on its own whole hour", () => {
    expect(laterDefault(Date.parse("2026-10-19T00:53:00Z"), "Asia/Kolkata")).toBe("2026-10-19T08:00"); // 06:23 there
  });
});
