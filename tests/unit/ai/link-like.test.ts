// Task R4c-2 review I2: the one detector for link-like text in an AI's words (a link, a bare domain, an email address, a phone number).
import { describe, expect, it } from "vitest";
import { EMAIL, linkLike } from "@/lib/ai/link-like";

describe("linkLike", () => {
  it("finds the review's examples and the other shapes of a link, an address or a number", () => {
    expect(linkLike("See acmehvac.com/prep before the visit.")).toBe("domain");
    expect(linkLike("Send photos to help@acmehvac.com and we will look.")).toBe("email");
    expect(linkLike("Call 212 555 0199 to book.")).toBe("phone");
    expect(linkLike("Book at https://example.com")).toBe("link");
    expect(linkLike("Go to HTTP://EXAMPLE.COM")).toBe("link");
    expect(linkLike("Visit www.example.com")).toBe("link");
    expect(linkLike("Book at acme.co.uk/book")).toBe("domain");
    expect(linkLike("Our site is Acme-HVAC.net.")).toBe("domain");
    expect(linkLike("Text us at (212) 555-0199.")).toBe("phone");
    expect(linkLike("Our number is +1 212.555.0199")).toBe("phone");
    expect(linkLike("Write to HELP@ACME.CO")).toBe("email");
  });

  // re-review r1-6: folded first, so look-alike dots count; "dot com" and "[at]" spelled out count too
  it("finds a link or address written with look-alike dots or spelled out", () => {
    expect(linkLike("See acmehvac．com/prep")).toBe("domain");
    expect(linkLike("See acmehvac。com")).toBe("domain");
    expect(linkLike("See acmehvac｡com")).toBe("domain");
    expect(linkLike("Visit acmehvac dot com for the form")).toBe("domain");
    expect(linkLike("Visit acmehvac (dot) net")).toBe("domain");
    expect(linkLike("Write to help [at] acmehvac.com")).toBe("email");
    expect(linkLike("Write to help(at)acmehvac dot com")).toBe("email");
    expect(linkLike("help＠acmehvac.com")).toBe("email");
  });

  it("passes times, decimals, dates, abbreviations and short numbers", () => {
    for (const text of [
      "The technician comes at 9:00 a.m. on Thursday.",
      "We open at 8 a.m. and close at 5 p.m.",
      "About 2.5 feet of space helps, e.g. around the unit.",
      "See you 10/22 between 8 and 10.",
      "Unit 4B, about 3 ft. from the wall.",
      "Version 2.0 of the form is fine, i.e. the new one.",
      "Thanks... we will be there!",
      "Yes, Ana. Thursday works.",
      "Dr. Lee and Mr. Smith are both on the job.",
      "Zip 60601 is in our area.",
    ])
      expect(linkLike(text), text).toBeNull();
  });
});

// Flakes-2 round 2 (C386, EN610): the email shape was quadratic in one unbroken run (60,000 characters took 1.5 s). It now starts only where a
// run of address characters starts, and repeats for an address glued right after another, so it finds what it found before.
describe("EMAIL is linear and finds what it found before", () => {
  const SHAPE = String.raw`[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}`;
  const OLD = new RegExp(SHAPE, "gi"); // the pattern before C386
  const matches = (pattern: RegExp, text: string) => [...text.matchAll(pattern)].map((m) => [m.index, m[0]]);
  // each address character a global replace covers, as "#": the same text means the same characters masked (suggest.ts)
  const covered = (pattern: RegExp, text: string) => text.replace(pattern, (m) => "#".repeat(m.length));

  it("reads a 200,000-character run with no space and no @ in well under a second", () => {
    const run = "y".repeat(200_000);
    const started = performance.now();
    expect(linkLike(run)).toBeNull();
    expect(run.replace(EMAIL, "[removed]")).toBe(run);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
  it("is the old shape, started at a run's start and repeated for a glued address, with the same flags", () => {
    expect(EMAIL.source).toBe(String.raw`(?<![^\s@<>()])` + `${SHAPE}(?:${SHAPE})*`);
    expect(EMAIL.flags).toBe("gi");
  });
  it.each([
    ["plain", "ana@acme.com"],
    ["dotted", "ana.b.cruz@acme.com"],
    ["plus-tagged", "ana+leads@acme.com"],
    ["subdomain", "ana@mail.acme.co.uk"],
    ["at the start of a line", "ana@acme.com is the address"],
    ["in the middle of a line", "Write to ana@acme.com today"],
    ["at the end of a line", "Write to ana@acme.com"],
    ["inside <>", "Ana Cruz <ana@acme.com>"],
    ["inside ()", "Ana Cruz (ana@acme.com)"],
    ["after another @", "a@b@c.com"],
    ["two in one line", "ana@acme.com or bob@x.io"],
    ["glued to punctuation", "Email:ana@acme.com, thanks."],
    ["no top-level label", "user@host"],
    ["a one-letter top-level label", "ab@cd.e"],
    ["a long run, then a real email", `${"y".repeat(5_000)} ana@acme.com`],
    ["a long run glued to a real email", `${"y".repeat(5_000)}ana@acme.com`],
    ["two @ first", "@@ana@acme.com"],
    ["on separate lines", "line one\nana@acme.com\nbob@x.io"],
    ["capitals", "ANA@ACME.COM"],
  ])("%s: the same matches as the old pattern", (_shape, text) => {
    expect(matches(EMAIL, text)).toEqual(matches(OLD, text));
    expect(linkLike(text) === "email").toBe(new RegExp(SHAPE, "i").test(text));
  });
  it.each([
    ["two joined by a comma", "ana@acme.com,bob@x.io"],
    ["two joined by a semicolon", "a@x.com;b@y.io"],
    ["one right after a top-level label", "ana@acme.com.x@b.io"],
  ])("%s: a global replace masks the same characters as the old pattern", (_shape, text) => {
    expect(covered(EMAIL, text)).toBe(covered(OLD, text));
    expect(text.replace(EMAIL, "[removed]")).not.toContain("@");
  });
});
