import { describe, expect, it } from "vitest";
import { contactName, formatCustomValue, formatPhone } from "@/lib/contacts/phone";
import { formatDateTime, formatMoney, formatMoneyShort, humanize, plural } from "@/lib/format";

describe("formatCustomValue", () => {
  it("shows stored cents as dollars", () => {
    expect(formatCustomValue("money", 125050)).toBe("$1,250.50");
    expect(formatMoney(0)).toBe("$0.00");
  });

  it("prints the other types as people read them", () => {
    expect(formatCustomValue("boolean", true)).toBe("Yes");
    expect(formatCustomValue("boolean", false)).toBe("No");
    expect(formatCustomValue("multi-select", ["AC", "Furnace"])).toBe("AC, Furnace");
    expect(formatCustomValue("number", 2015)).toBe("2015");
    expect(formatCustomValue("phone", "+12124567890")).toBe("(212) 456-7890");
    expect(formatCustomValue("date", "2026-10-07")).toBe("2026-10-07");
  });

  it("shows nothing for an empty or unexpected value", () => {
    expect(formatCustomValue("text", null)).toBe("");
    expect(formatCustomValue("text", "")).toBe("");
    expect(formatCustomValue("text", { a: 1 })).toBe("");
  });
});

describe("formatPhone", () => {
  it("formats US numbers nationally and others internationally", () => {
    expect(formatPhone("+12124567890")).toBe("(212) 456-7890");
    expect(formatPhone("+442079460958")).toBe("+44 20 7946 0958");
    expect(formatPhone(null)).toBe("");
    expect(formatPhone("not a number")).toBe("not a number");
  });
});

describe("contactName", () => {
  const blank = { first_name: null, last_name: null, email: null, phone: null };
  it("falls back from the name to the email, the phone and a placeholder", () => {
    expect(contactName({ ...blank, first_name: "Pat", last_name: "Rivera" })).toBe("Pat Rivera");
    expect(contactName({ ...blank, last_name: "Rivera" })).toBe("Rivera");
    expect(contactName({ ...blank, email: "pat@example.com" })).toBe("pat@example.com");
    expect(contactName({ ...blank, phone: "+12124567890" })).toBe("(212) 456-7890");
    expect(contactName(blank)).toBe("Unnamed contact");
  });
});

describe("formatDateTime", () => {
  it("uses the given time zone", () => {
    expect(formatDateTime("2026-10-07T18:30:00Z", "America/New_York")).toBe("Oct 7, 2026, 2:30 PM EDT");
  });
});

// Task 95l: the run log's times read as people say them ("5 minutes ago", "in 2 hours"); a date past a week.
describe("relativeTime", async () => {
  const { relativeTime } = await import("@/lib/format");
  const now = Date.parse("2026-10-14T15:00:00Z");
  const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
  it("says the past and the future in words", () => {
    expect(relativeTime(at(0), now, "UTC")).toBe("just now");
    expect(relativeTime(at(-0.5), now, "UTC")).toBe("just now");
    expect(relativeTime(at(-1), now, "UTC")).toBe("1 minute ago");
    expect(relativeTime(at(-59), now, "UTC")).toBe("59 minutes ago");
    expect(relativeTime(at(-60), now, "UTC")).toBe("1 hour ago");
    expect(relativeTime(at(-23 * 60), now, "UTC")).toBe("23 hours ago");
    expect(relativeTime(at(-24 * 60), now, "UTC")).toBe("1 day ago");
    expect(relativeTime(at(-6 * 24 * 60), now, "UTC")).toBe("6 days ago");
    expect(relativeTime(at(5), now, "UTC")).toBe("in 5 minutes");
    expect(relativeTime(at(120), now, "UTC")).toBe("in 2 hours");
    expect(relativeTime(at(3 * 24 * 60), now, "UTC")).toBe("in 3 days");
  });
  it("gives the date past a week, in the client's time zone", () => {
    expect(relativeTime("2026-09-30T02:00:00Z", now, "America/Chicago")).toBe("Sep 29");
    expect(relativeTime("2025-12-30T12:00:00Z", now, "UTC")).toBe("Dec 30, 2025");
  });
});

// Task 98-1: large sums in whole dollars (S8), keys in words (S7).
describe("formatMoneyShort and humanize", () => {
  it("is whole dollars at every size (review I-1: one column, one precision)", () => {
    expect(formatMoneyShort(14_251_450)).toBe("$142,515");
    expect(formatMoneyShort(1_000_000)).toBe("$10,000");
    expect(formatMoneyShort(49_700)).toBe("$497");
    expect(formatMoneyShort(377_049)).toBe("$3,770");
    expect(formatMoneyShort(0)).toBe("$0");
  });
  it("reads a key as words", () => {
    expect(humanize("do_not_contact")).toBe("Do not contact");
    expect(humanize("new_lead")).toBe("New lead");
    expect(humanize("VIP")).toBe("VIP");
    expect(humanize("vip")).toBe("VIP");
    expect(humanize("ai_lead")).toBe("AI lead");
    expect(humanize("")).toBe("");
  });
});

// Task QF-4 (QA-2 SC11): a count past 999 keeps its thousands separator, as money does
describe("plural", () => {
  it("says the count with its separator and the word for one or many", () => {
    expect(plural(1, "file")).toBe("1 file");
    expect(plural(0, "day")).toBe("0 days");
    expect(plural(1157, "file")).toBe("1,157 files");
    expect(plural(2, "number waits", "numbers wait")).toBe("2 numbers wait");
  });
});
