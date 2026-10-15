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
