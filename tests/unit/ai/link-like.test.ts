// Task R4c-2 review I2: the one detector for link-like text in an AI's words (a link, a bare domain, an email address, a phone number).
import { describe, expect, it } from "vitest";
import { linkLike } from "@/lib/ai/link-like";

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
