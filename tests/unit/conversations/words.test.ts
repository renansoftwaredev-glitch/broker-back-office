import { describe, expect, it } from "vitest";
import { claimProblems } from "@/lib/funding/claims";
import { deliveryWords } from "@/lib/conversations/status";
import { callPreview, dayWords, EMPTY_WORDS, inboxHref, INTRO, readFilters, replySubject, TABS, whenWords } from "@/lib/conversations/words";

const call = (c: Partial<Parameters<typeof callPreview>[0]>) =>
  callPreview({ direction: "in", answered: null, duration_seconds: null, voicemail_seconds: null, voicemail: false, ...c });

describe("callPreview (the same words as private.call_preview in the conversations migration)", () => {
  it.each([
    [{}, "Call in progress"],
    [{ answered: false }, "Missed call"],
    [{ answered: false, direction: "out" as const }, "Call, no answer"],
    [{ answered: false, voicemail: true, voicemail_seconds: 5 }, "Voicemail, 0:05"],
    [{ voicemail: true, voicemail_seconds: 605 }, "Voicemail, 10:05"],
    [{ answered: false, voicemail: true, voicemail_seconds: null }, "Voicemail, 0:00"],
    [{ answered: true }, "Call, answered"],
    [{ answered: true, duration_seconds: 45 }, "Call, 45 sec"],
    [{ answered: true, duration_seconds: 60, direction: "out" as const }, "Call, 1 min"],
    [{ answered: true, duration_seconds: 61 }, "Call, 2 min"],
    [{ answered: true, duration_seconds: 260 }, "Call, 5 min"],
    // Task R4b-1: calls out by ring-my-phone (calls_outbound.sql's call_preview)
    [{ direction: "out" as const, status: "demo" }, "Demo call"],
    [{ direction: "out" as const, status: "ringing_agent" }, "Call in progress"],
    [{ direction: "out" as const, status: "not_connected", answered: false }, "Call, not connected"],
    [{ direction: "out" as const, status: "ended", answered: false }, "Call, no answer"],
    [{ direction: "out" as const, status: "ended", answered: true, duration_seconds: 185 }, "Call, 4 min"],
  ])("%j reads %s", (c, words) => expect(call(c)).toBe(words));
});

describe("whenWords and dayWords (Chicago)", () => {
  const zone = "America/Chicago";
  const now = new Date("2026-10-16T22:29:00Z"); // Friday 5:29 pm
  it.each([
    ["2026-10-16T22:28:40Z", "Now"],
    ["2026-10-16T22:04:00Z", "25 min"],
    ["2026-10-16T20:29:00Z", "3:29 PM"],
    ["2026-10-16T05:30:00Z", "12:30 AM"],
    ["2026-10-16T04:30:00Z", "Yesterday"],
    ["2026-10-14T22:29:00Z", "Wed"],
    ["2026-10-10T22:29:00Z", "Sat"],
    ["2026-10-09T22:29:00Z", "Oct 9"],
    ["2025-10-10T22:29:00Z", "Oct 10, 2025"],
  ])("%s is %s", (iso, words) => expect(whenWords(iso, now, zone)).toBe(words));
  it("names a day of the thread", () => {
    expect(dayWords("2026-10-16T13:00:00Z", now, zone)).toBe("Today");
    expect(dayWords("2026-10-15T13:00:00Z", now, zone)).toBe("Yesterday");
    expect(dayWords("2026-10-14T13:00:00Z", now, zone)).toBe("Wed, Oct 14");
    // a scheduled message's day ahead (Task R4a-2)
    expect(dayWords("2026-10-17T14:00:00Z", now, zone)).toBe("Tomorrow");
    expect(dayWords("2026-10-21T14:00:00Z", now, zone)).toBe("Wed, Oct 21");
    expect(dayWords("2025-12-30T18:00:00Z", now, zone)).toBe("Tue, Dec 30, 2025");
  });
});

describe("the filters in the address", () => {
  it("reads only what it knows; anything else is the default", () => {
    expect(readFilters({})).toEqual({ tab: "all", unread: false, starred: false, awaiting: false, channel: null, tag: null });
    expect(readFilters({ tab: "mine", unread: "1", starred: "1", awaiting: "1", channel: "call", tag: "new_lead" })).toEqual({
      tab: "mine", unread: true, starred: true, awaiting: true, channel: "call", tag: "new_lead",
    });
    expect(readFilters({ tab: "everyone", unread: "yes", channel: "fax", tag: 'a"b', starred: ["1", "1"] })).toEqual(readFilters({}));
    expect(readFilters({ tab: "archived" }).tab).toBe("archived");
  });
  it("builds links that keep the other filters and drop defaults", () => {
    const f = readFilters({ tab: "mine", unread: "1", tag: "new_lead" });
    expect(inboxHref("/clients/7/conversations", f, {})).toBe("/clients/7/conversations?tab=mine&unread=1&tag=new_lead");
    expect(inboxHref("/clients/7/conversations", f, { unread: false, c: 12 })).toBe("/clients/7/conversations?tab=mine&tag=new_lead&c=12");
    expect(inboxHref("/clients/7/conversations", f, { tab: "all", tag: null })).toBe("/clients/7/conversations?unread=1");
  });
});

describe("delivery words", () => {
  it.each([
    [{ direction: "out", status: "sent", error_code: null }, "Sent"],
    [{ direction: "out", status: "delivered", error_code: null }, "Delivered"],
    [{ direction: "out", status: "failed", error_code: "TWILIO_30007" }, "Filtered by the carrier"],
    [{ direction: "out", status: "failed", error_code: "TWILIO_21610" }, "Failed: they unsubscribed from texts"],
    [{ direction: "out", status: "failed", error_code: null }, "Failed: the message was not sent"],
    [{ direction: "out", status: "failed", error_code: "SOMETHING_NEW" }, "Failed: the message was not sent"],
    [{ direction: "out", status: "blocked", error_code: "QUIET_HOURS" }, "Blocked: quiet hours"],
    [{ direction: "out", status: "demo", error_code: null }, "Demo: not sent"],
    [{ direction: "in", status: "received", error_code: null }, null],
  ])("%j: %s", (m, words) => expect(deliveryWords(m)).toBe(words));
});

describe("the copy", () => {
  it("passes the copy rules", () => {
    const all = [INTRO, ...TABS.map((t) => t.words), ...Object.values(EMPTY_WORDS).flatMap((e) => [e.title, e.text])];
    for (const text of all) expect(claimProblems(text), text).toEqual([]);
  });
});

// C600 fix round 1 (M1, ruling EN999): the composer's subject answers the newest email's; one a member reads with "[amount]" is never sent
// back to the customer, so there is no prefill
describe("replySubject", () => {
  it("answers the newest email's subject once, cut to 200", () => {
    expect(replySubject("Your quote")).toBe("Re: Your quote");
    expect(replySubject("RE: Your quote")).toBe("RE: Your quote");
    expect(replySubject("")).toBe("");
    expect(replySubject("x".repeat(250))).toHaveLength(200);
  });
  it("leaves it empty when the subject the member reads is masked", () => {
    expect(replySubject("Invoice INV-7 for [amount]")).toBe("");
  });
});
