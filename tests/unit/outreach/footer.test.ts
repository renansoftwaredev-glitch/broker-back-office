// Task R6c-3 (spec "Footer"; Ruling EN424; carry C217): the footer every prospecting email ends with, rendered in one place for the draft
// and for the send.
import { expect, test } from "vitest";
import { renderFooter } from "@/lib/outreach/footer";
import { bannedWordIn } from "@/lib/outreach/words";

const ctx = {
  person: "Dana Reyes",
  companyName: "Trifecta",
  postal: "PO Box 2210, Tampa, FL 33601",
  site: "harborair.example",
  date: "2026-10-26",
  link: "https://u.trifectateam.example/u/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde",
};

test("the footer is the spec's sentence, with Trifecta, the postal address, the site, the day and the link", () => {
  expect(renderFooter(ctx)).toBe(
    "Dana Reyes, Trifecta, PO Box 2210, Tampa, FL 33601. This is a sales email from Trifecta. Why you got it: we looked at harborair.example on " +
      'Oct 26, 2026. Not interested? Reply "stop" or use this link and we will not email you again: ' +
      "https://u.trifectateam.example/u/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde.",
  );
});

test("it contains Trifecta and the postal address, and no word prospecting email never uses", () => {
  const footer = renderFooter(ctx);
  expect(footer).toContain("Trifecta");
  expect(footer).toContain("PO Box 2210, Tampa, FL 33601");
  expect(bannedWordIn(footer)).toBeNull();
});

test("the day reads as the calendar day given, whatever the zone", () => {
  expect(renderFooter({ ...ctx, date: "2027-01-01" })).toContain("on Jan 1, 2027.");
});

test("one line: a part with a line break or a control character is refused", () => {
  expect(() => renderFooter({ ...ctx, postal: "PO Box 2210\nTampa" })).toThrow("FOOTER_PART");
  expect(() => renderFooter({ ...ctx, person: "" })).toThrow("FOOTER_PART");
  expect(() => renderFooter({ ...ctx, date: "Monday" })).toThrow("FOOTER_PART");
});
