import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { FileHero, WhatYouSigned } from "@/components/funding/portal-file";
import { claimProblems } from "@/lib/funding/claims";
import { LINK_COPY } from "@/lib/funding/link-copy";
import type { ClientStopView } from "@/lib/funding/portal";
import { textOf } from "../actions/fake-supabase";

// Task F1-5b (funding spec §13.2, §17.0, §17.3, §17.7): the file view's top (the business line, the sentence, the specialist card and the
// client's route) and What you signed, as the page draws them from portal.ts's pieces.

const STOPS: ClientStopView[] = [
  { name: "You applied", state: "done", line: "Signed Oct 30" },
  { name: "Documents in", state: "done", line: LINK_COPY.stopDone },
  { name: "With 3 lenders", state: "done", line: "Sent Nov 3" },
  { name: "Offers", state: "current", line: LINK_COPY.stopChoose },
  { name: "Funding", state: "later", line: LINK_COPY.stopFundingLater },
];
const SPECIALIST = { name: "Maya Castillo", phone: "+12125550139", email: "maya@example.com", hours: "Mon–Fri, 9:00 AM to 6:00 PM (Eastern Time)" };
const hero = (over: Partial<Parameters<typeof FileHero>[0]> = {}) =>
  renderToStaticMarkup(
    createElement(FileHero, {
      company: "Brightline Plumbing LLC",
      title: "Two offers are ready for Brightline Plumbing LLC",
      lead: LINK_COPY.offersLead,
      stops: STOPS,
      current: 3,
      specialist: SPECIALIST,
      ...over,
    }),
  );

describe("the file view's top", () => {
  test("the business line is the page's heading and the sentence the next level (§17.7)", () => {
    const html = hero();
    expect(html).toMatch(/<h1[^>]*>Brightline Plumbing LLC · your funding file<\/h1>/);
    expect(html).toMatch(/<h2[^>]*>Two offers are ready for Brightline Plumbing LLC<\/h2>/);
    expect(textOf(html)).toContain(LINK_COPY.offersLead);
    expect(hero({ company: null })).toMatch(/<h1[^>]*>Your funding file<\/h1>/);
  });

  test("the specialist card: name, Your funding specialist, the phone to call, the email and the hours", () => {
    const html = hero();
    const text = textOf(html);
    for (const words of ["Maya Castillo", LINK_COPY.specialist, "(212) 555-0139", "maya@example.com", SPECIALIST.hours]) expect(text, words).toContain(words);
    expect(html).toMatch(/<a[^>]*href="tel:\+12125550139"/);
    expect(html).toMatch(/<a[^>]*href="mailto:maya@example.com"/);
    expect(textOf(hero({ specialist: { ...SPECIALIST, hours: null } }))).not.toContain("Eastern");
    expect(hero({ specialist: { name: null, phone: null, email: null, hours: null } })).not.toContain(LINK_COPY.specialist);
  });

  test("the route: an ordered list of five stops, You are here on the current one, each state in words (§17.7)", () => {
    const html = hero();
    expect(html).toMatch(/<ol[^>]*aria-label="Your file, step 4 of 5"/);
    expect((html.match(/<li/g) ?? []).length).toBe(5);
    const current = html.match(/<li[^>]*aria-current="step"[^>]*>[\s\S]*?<\/li>/)?.[0] ?? "";
    expect(textOf(current)).toContain("Offers");
    expect(textOf(current)).toContain(LINK_COPY.youAreHere);
    expect(textOf(current)).toContain(LINK_COPY.stopChoose);
    expect((html.match(new RegExp(LINK_COPY.youAreHere, "g")) ?? []).length).toBe(1);
    expect(textOf(html)).toContain("Stop 1 of 5, You applied, done");
    expect(textOf(html)).toContain("Stop 5 of 5, Funding, not yet");
    expect(textOf(html).toLowerCase()).not.toContain("passed");
  });

  test("a lost file: the route is closed and nothing says You are here", () => {
    const html = hero({ title: "Your file is closed", stops: STOPS.map((s) => ({ ...s, state: "closed" as const, line: "" })), current: null });
    expect(html).toMatch(/<ol[^>]*aria-label="Your file: closed"/);
    expect(html).not.toContain("aria-current");
    expect(textOf(html)).not.toContain(LINK_COPY.youAreHere);
  });
});

describe("What you signed (§13.2)", () => {
  const cards = [
    { key: "application", title: LINK_COPY.signedApplication, date: "Oct 30, 2026", stopped: null, text: null },
    { key: "11", title: "Share my application", date: "Oct 30, 2026", stopped: null, text: { body: "Send it, with my bank statements, to business lenders.", version: 3, scope: null } },
  ];
  const html = renderToStaticMarkup(createElement(WhatYouSigned, { cards }));

  test("one card per permission and the application, each with its date", () => {
    expect(html).toMatch(new RegExp(`<h2[^>]*>${LINK_COPY.signedTitle}</h2>`));
    for (const words of [LINK_COPY.signedApplication, "Share my application", "Oct 30, 2026"]) expect(textOf(html)).toContain(words);
    expect((html.match(/<li/g) ?? []).length).toBe(2);
  });

  test("View shows the exact text agreed and its version, never a file", () => {
    const view = html.match(/<details[^>]*>[\s\S]*?<\/details>/)?.[0] ?? "";
    expect(view).toMatch(new RegExp(`<summary[^>]*>${LINK_COPY.view}`));
    expect(textOf(view)).toContain("Send it, with my bank statements, to business lenders.");
    expect(textOf(view)).toContain("Text version 3");
    expect(html).not.toMatch(/href=/);
  });

  test("never says a permission is in force: the view cannot tell a later revocation (C434)", () => expect(textOf(html).toLowerCase()).not.toContain("in force"));

  test("nothing signed yet: no section", () => expect(renderToStaticMarkup(createElement(WhatYouSigned, { cards: [] }))).toBe(""));

  test("its words pass the claims check", () => expect(claimProblems(textOf(html + hero()))).toEqual([]));

  // Task F1-10, C440 (release condition): a permission that stopped says so on its card, in words, never as in force
  test("a stopped permission: Stopped on its date, in words on its card, and its View still there", () => {
    const stopped = renderToStaticMarkup(
      createElement(WhatYouSigned, { cards: [{ ...cards[1]!, stopped: "Stopped on Nov 3, 2026" }, { ...cards[1]!, key: "12", date: "Nov 5, 2026" }] }),
    );
    const [first, second] = [...stopped.matchAll(/<li[\s\S]*?<\/li>/g)].map((m) => m[0]);
    expect(textOf(first!)).toContain("Stopped on Nov 3, 2026");
    expect(first).toMatch(/<details/);
    expect(textOf(second!)).not.toContain("Stopped");
    expect(first).not.toContain("border-success"); // a stopped card loses the agreed card's green rule: shape and words, not colour alone
    expect(second).toContain("border-success");
  });

  // Task F1-10, C441: the application's View shows the exact lines kept at sign, one per line, with no text version (it is not a box's)
  test("the application's View: the text kept at sign, line by line, and no text version", () => {
    const app = renderToStaticMarkup(
      createElement(WhatYouSigned, { cards: [{ key: "application-8", title: LINK_COPY.signedApplication, date: "Nov 6, 2026", stopped: null, text: { body: "Business funding application\nLegal name: Brightline", version: null, scope: null } }] }),
    );
    expect(app).toMatch(/<details/);
    expect(textOf(app)).toContain("Business funding application");
    expect(textOf(app)).toContain("Legal name: Brightline");
    expect(textOf(app)).not.toContain("Text version");
  });
});
