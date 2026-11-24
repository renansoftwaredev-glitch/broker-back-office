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

// Task DS-10 (C549): the reason shows only where a send was taken out. A moved repeating visit loses its Tell, so the reason stands in for
// it; a held series has no Tell anyway (Confirm new bookers), and a single visit's Move never had a send.
const move = (series: boolean, held = false) =>
  renderToStaticMarkup(
    createElement(BookDialog, {
      ctx: ctx(true),
      move: { id: 5, who: "Dana Reyes", calendarId: 9, member: "", serviceId: null, startsAt: "2026-11-18T15:00:00Z", series, held },
      onClose: () => undefined,
      onDone: () => undefined,
    }),
  );

test("a typed demo client's Move says why only where it took out the series' Tell", () => {
  expect(move(true)).toContain(DEMO_WORDS.noLive);
  expect(move(false)).not.toContain(DEMO_WORDS.noLive);
  expect(move(true, true)).not.toContain(DEMO_WORDS.noLive);
});

// DS-10 fix round 1 (EN852 R2): a new booking says why only where it took out a send too: the one-time link (a record's contact, on a
// calendar whose page books) or the deposit. The receptionist's service menu has no booking page, so with no deposit it says nothing.
const bookOn = (calendar: Partial<BookContext["calendars"][number]>, contact: boolean) =>
  renderToStaticMarkup(
    createElement(BookDialog, {
      ctx: { ...ctx(true), calendars: [{ ...ctx(true).calendars[0]!, ...calendar }], contact: contact ? { id: 3, name: "Dana Reyes" } : null },
      onClose: () => undefined,
      onDone: () => undefined,
    }),
  );

test("a typed demo client's new booking says why only where it took out the one-time link or the deposit", () => {
  expect(bookOn({ type: "service_menu", deposit: false }, true)).not.toContain(DEMO_WORDS.noLive);
  expect(bookOn({ deposit: false }, false)).not.toContain(DEMO_WORDS.noLive);
  expect(bookOn({ deposit: false }, true)).toContain(DEMO_WORDS.noLive); // the one-time link
  expect(bookOn({ deposit: true }, false)).toContain(DEMO_WORDS.noLive); // the deposit
});
