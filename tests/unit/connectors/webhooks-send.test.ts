// The redaction a webhook's values pass before they leave (Task 12, carry 3): the TypeScript twin of Task 5's private.redact_text, the same
// four link patterns in the same order, then F's stripSensitive for SSNs and card numbers.
import { describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { redact } from "@/lib/connectors/webhooks/send";

const T = `${"A".repeat(20)}_-${"b".repeat(21)}`; // a link token: 43 base64url characters

describe("redact", () => {
  test.each([
    ["a document link with a scheme", `See https://app.example.test/d/${T} today`, "See [document link] today"],
    ["a proposal link with a scheme", `https://app.example.test/p/${T}`, "[proposal link]"],
    ["any case", `HTTPS://APP.EXAMPLE.TEST/D/${T}`, "[document link]"],
    ["a link deeper in a path", `https://app.example.test/x/d/${T}?ref=mail`, "[document link]?ref=mail"],
    ["a document link with no scheme", `app.example.test/d/${T}`, "[document link]"],
    ["a proposal link with no scheme", `go to app.example.test/p/${T}.`, "go to [proposal link]."],
    ["slashes written %2F", `Open ?next=https%3A%2F%2Fapp.example.test%2Fd%2F${T} now`, "Open [document link] now"],
    ["%2f in lower case, a proposal", `x.test%2fp%2f${T}`, "[proposal link]"],
    ["a dashed SSN", "SSN 123-45-6789", "SSN [removed]"],
    ["a card number", "card 4111 1111 1111 1111", "card [removed]"],
    ["a token one character short", `https://app.example.test/d/${T.slice(1)}`, `https://app.example.test/d/${T.slice(1)}`],
    ["a phone and an email", "+12125550123 ana.lima@example.com", "+12125550123 ana.lima@example.com"],
  ])("%s", (_what, value, expected) => expect(redact(value)).toBe(expected));

  test("a card or SSN written in fullwidth digits, with en-dashes or hidden characters, is masked too (EN41)", () => {
    expect(redact("card ４１１１ １１１１ １１１１ １１１１")).toBe("card [removed]");
    expect(redact("SSN 123–45–6789")).toBe("SSN [removed]");
    expect(redact("card 4111​1111​1111​1111")).toBe("card [removed]");
    expect(redact(["Ｖｉｃ", "ｖｉｐ　ｃｌｉｅｎｔ"])).toEqual(["Ｖｉｃ", "ｖｉｐ　ｃｌｉｅｎｔ"]); // no number: as it was typed
  });

  test("lists are redacted item by item; numbers and nulls pass as they are", () => {
    expect(redact(["vip", "card 4111 1111 1111 1111", `app.example.test/d/${T}`])).toEqual(["vip", "card [removed]", "[document link]"]);
    expect(redact(1_250_000)).toBe(1_250_000);
    expect(redact(null)).toBeNull();
  });
});
