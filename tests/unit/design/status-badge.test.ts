import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { StatusBadge } from "@/components/status-badge";

const html = (status: string) => renderToStaticMarkup(createElement(StatusBadge, { status }));

test.each([
  ["open", "Open", "bg-secondary text-secondary-foreground"],
  ["won", "Won", "bg-success-soft text-success"],
  ["lost", "Lost", "bg-destructive-soft text-destructive"],
  ["overdue", "Overdue", "bg-destructive-soft text-destructive"],
  ["granted", "Granted", "bg-success-soft text-success"],
  ["revoked", "Revoked", "bg-destructive-soft text-destructive"],
  ["active", "Active", "bg-success-soft text-success"],
  ["archived", "Archived", "bg-secondary text-secondary-foreground"],
  ["past_due", "Past due", "bg-destructive-soft text-destructive"],
  ["paused", "Paused", "bg-secondary text-secondary-foreground"],
  ["canceled", "Canceled", "bg-destructive-soft text-destructive"],
])("%s is the word %s with an aria-hidden icon", (status, word, tone) => {
  const out = html(status);
  expect(out).toContain('data-slot="status-badge"');
  expect(out).toContain(tone);
  expect(out).toMatch(new RegExp(`</svg>${word}</span>$`));
  expect(out.match(/<svg/g)).toHaveLength(1);
  expect(out).toContain('aria-hidden="true"');
});

test("any other status shows its own text on the quiet fill, with no icon", () => {
  const out = html("pending");
  expect(out).toContain("bg-secondary text-secondary-foreground");
  expect(out).not.toContain("<svg");
  expect(out).toMatch(/>pending<\/span>$/);
  expect(html("constructor")).toMatch(/>constructor<\/span>$/); // a property of every object is still just text
});

test("the text is escaped", () => {
  expect(html("<b>x</b>")).not.toContain("<b>");
});
