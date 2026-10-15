import { expect, test } from "vitest";
import { redact } from "@/lib/automation/redact";

// The signer link (/s/<token>, Task 84a) is masked like a document link: with a scheme, without one, or with %2F for a slash.
test("a signing link is redacted", () => {
  const token = "S".repeat(43);
  expect(redact(`Sign here: https://app.example.test/s/${token} today`)).toBe("Sign here: [signing link] today");
  expect(redact(`app.example.test/s/${token} and app.example.test%2Fs%2F${token}`)).toBe("[signing link] and [signing link]");
  expect(redact("see https://example.test/s/short")).toBe("see https://example.test/s/short");
});

// Task 36: the customer's estimate link (/e/<token>) is masked like the invoice link, so a stored copy never opens it.
test("an estimate link is redacted", () => {
  const token = "E".repeat(43);
  expect(redact(`Accept it here: https://app.example.test/e/${token}`)).toBe("Accept it here: [estimate link]");
  expect(redact(`app.example.test%2Fe%2F${token}`)).toBe("[estimate link]");
  expect(redact("see https://example.test/e/short")).toBe("see https://example.test/e/short");
});

// Task 92-3 (C120): a link encoded twice (%252F, as a form field or a redirect can carry it) or more is masked too, every kind, as SQL does.
test("a link encoded twice or more is redacted", () => {
  const token = "T".repeat(43);
  const kinds = { d: "[document link]", p: "[proposal link]", s: "[signing link]", i: "[invoice link]", e: "[estimate link]" };
  for (const [kind, words] of Object.entries(kinds)) {
    expect(redact(`app.example.test%252F${kind}%252F${token}`), kind).toBe(words);
    expect(redact(`login.test/?next=https%253A%252F%252Fapp.example.test%25252f${kind}%25252f${token}`), kind).toBe(`login.test/${words}`);
  }
  expect(redact(`app.example.test%252Fu%252FeyJjIjoxfQ.${token}`)).toBe("[unsubscribe link]");
  expect(redact(`app.example.test%252Fr%252FeyJjIjoxfQ.${token}`)).toBe("[review link]");
  expect(redact(`100%252 done, see %252Fd%252Fshort`)).toBe(`100%252 done, see %252Fd%252Fshort`); // no token: unchanged
});

// Task 92-3 (C119): a card or SSN written in another script's digits is masked like one in 0-9.
test("a number in another script's digits is redacted", () => {
  expect(redact("card ٤١١١ ١١١١ ١١١١ ١١١١ thanks")).toBe("card [removed] thanks"); // Arabic-Indic
  expect(redact("SSN १२३-४५-६७८९")).toBe("SSN [removed]"); // Devanagari
});
