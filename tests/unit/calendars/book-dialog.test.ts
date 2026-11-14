import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { type BookContext, BookDialog } from "@/components/calendars/book-dialog";
import { DEMO_WORDS } from "@/lib/demo/words";

// Task DS-9 fix round 1 (EN846 I1): the Book dialog of a typed demo client (contact, deal, Conversations or Calendar) offers no send: no
// "Send a one-time link", no deposit to ask for, and a moved repeating visit tells no one. The booking itself still works. Every other
// client keeps all three.
const ctx = (demo: boolean): BookContext => ({
  clientId: 7,
  timeZone: "America/Chicago",
  business: "Comfort Air",
  calendars: [{ id: 9, name: "Visits", color: "blue", type: "personal", minNoticeMin: 0, maxDaysAhead: 60, lengthMin: 60, services: [], deposit: true, members: [] }],
  contact: { id: 3, name: "Dana Reyes" },
  ...(demo && { demo: true }),
});
const book = (demo: boolean) => renderToStaticMarkup(createElement(BookDialog, { ctx: ctx(demo), onClose: () => undefined, onDone: () => undefined }));
const moveSeries = (demo: boolean) =>
  renderToStaticMarkup(
    createElement(BookDialog, {
      ctx: ctx(demo),
      move: { id: 5, who: "Dana Reyes", calendarId: 9, member: "", serviceId: null, startsAt: "2026-11-18T15:00:00Z", series: true },
      onClose: () => undefined,
      onDone: () => undefined,
    }),
  );

test("a plain client's Book dialog offers the one-time link, the deposit and the series' Tell", () => {
  expect(book(false)).toContain("Send a one-time link");
  expect(book(false)).toContain('id="book-deposit"');
  expect(moveSeries(false)).toContain("Tell Dana Reyes");
  expect(book(false)).not.toContain(DEMO_WORDS.noLive);
});

test("a typed demo client's Book dialog sends nothing and says why", () => {
  expect(book(true)).not.toContain("Send a one-time link");
  expect(book(true)).not.toContain('id="book-deposit"');
  expect(book(true)).toContain(DEMO_WORDS.noLive);
  expect(moveSeries(true)).not.toContain("Tell Dana Reyes");
});
