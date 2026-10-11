import { describe, expect, it } from "vitest";
import { contactName, formatCustomValue, formatPhone } from "@/lib/contacts/phone";
import { formatDateTime, formatMoney } from "@/lib/format";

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
