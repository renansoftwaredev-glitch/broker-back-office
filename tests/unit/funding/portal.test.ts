import { describe, expect, test } from "vitest";
import { claimProblems } from "@/lib/funding/claims";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { type FileInput, fileSummary, hoursLine, neededGroups, nothingAsked, receivedLine, stillAsked } from "@/lib/funding/portal";

// The portal's pure pieces (Task F1-5a, funding spec §13.2): whether a link asks the client anything, and the closing line's count.

describe("nothingAsked (§13.2, EN673 (6))", () => {
  const none = { documents: [], authorizations: [], offers: [] };
  const portal = (application: boolean, details: boolean) => ({ application: { asked: application }, details: { asked: details } });

  test("a link with no request and no offer asks nothing", () => expect(nothingAsked(none, portal(false, false))).toBe(true));

  test("any one request or offer is something asked", () => {
    expect(nothingAsked({ ...none, documents: [{}] }, portal(false, false))).toBe(false);
    expect(nothingAsked({ ...none, authorizations: [{}] }, portal(false, false))).toBe(false);
    expect(nothingAsked({ ...none, offers: [{}] }, portal(false, false))).toBe(false);
    expect(nothingAsked(none, portal(true, false))).toBe(false); // the application's steps (F1-4 draws them)
    expect(nothingAsked(none, portal(false, true))).toBe(false); // the identity numbers
  });

  test("its words are EN673's", () => expect(LINK_COPY.nothingAsked).toBe("Nothing to do here right now. We will email you when we need something."));
});

describe("receivedLine: the closing line's count (§13.2), counts only", () => {
  test("nothing received yet, or nothing asked: no line", () => {
    expect(receivedLine(0, 3)).toBeNull();
    expect(receivedLine(0, 0)).toBeNull();
  });

  test("every document received", () => {
    expect(receivedLine(7, 7)).toBe("We received all 7 of your documents; for your privacy they are not shown here again.");
    expect(receivedLine(1, 1)).toBe("We received your document; for your privacy it is not shown here again.");
  });

  test("some received, with the count of each", () => {
    expect(receivedLine(3, 7)).toBe("We received 3 of your 7 documents; for your privacy they are not shown here again.");
    expect(receivedLine(1, 3)).toBe("We received 1 of your 3 documents; for your privacy it is not shown here again.");
  });

  test("its words pass the claims check", () => {
    for (const [r, t] of [[1, 1], [7, 7], [3, 7], [1, 3]] as const) expect(claimProblems(receivedLine(r, t)!)).toEqual([]);
  });
});

// ---------------------------------------------------------------- Task F1-5b: the file view's pure pieces (§13.2, §13.3, §17.0)

const ORDER = (
  [
    ["new_application", "open"], ["pre_qualified", "open"], ["docs_needed", "open"], ["docs_complete", "open"], ["in_review", "open"], ["matching", "open"],
    ["submitted", "open"], ["decisions_in", "open"], ["offer_accepted", "open"], ["closing", "open"], ["funded", "won"], ["declined_by_all", "lost"],
    ["changed_mind", "lost"], ["not_qualified", "lost"], ["did_not_finish", "lost"],
  ] as const
).map(([key, kind]) => ({ key, kind }));
const stageOf = (key: string) => ORDER.find((s) => s.key === key)!;
type Facts = Partial<FileInput["file"]> & { at?: string };
const facts = ({ at = "docs_needed", ...rest }: Facts = {}): FileInput["file"] => ({
  pipeline: "business_funding",
  stage: stageOf(at),
  stageOrder: ORDER,
  status: stageOf(at).kind,
  accepted: false,
  acceptedLender: null,
  sent: 0,
  firstSentAt: null,
  signedAt: null,
  itemsAcceptedAt: null,
  fundedOn: null,
  ...rest,
});
const SIGNED = "2026-10-30T16:00:00Z";
const SENT = "2026-11-03T15:00:00Z";
const OPEN_OFFER = { expired: false, choice: null };
const summary = (file: Facts = {}, over: Partial<FileInput> = {}) =>
  fileSummary({ file: facts(file), offers: [], needed: 0, lenderNeeded: 0, company: "Brightline Plumbing LLC", phone: "+12125550139", timeZone: "America/New_York", ...over });

describe("fileSummary: the sentence from the records first (§13.3)", () => {
  test("Apply, signed: we have the application, and the client is at Documents in", () => {
    const s = summary({ at: "new_application", signedAt: SIGNED }, { needed: 3 });
    expect(s.title).toBe("We have your application");
    expect(s.current).toBe(1);
  });

  test("Documents: a few documents, one more, or none left to upload", () => {
    expect(summary({}, { needed: 3 }).title).toBe("We need a few documents");
    expect(summary({}, { needed: 1 }).title).toBe("We need 1 more document");
    expect(summary({}, { needed: 0 }).title).toBe("We are reviewing your file");
  });

  test("a staff link at Apply, with nothing to sign on it, reads as Documents, never Finish your application", () => {
    const s = summary({ at: "new_application" }, { needed: 2 });
    expect(s.title).toBe("We need a few documents");
    // fix round 1 (EN696, concern 3): the route agrees with the sentence: You are here on Documents in, You applied done behind it
    expect(s.current).toBe(1);
    expect(s.stops.slice(0, 2)).toEqual([
      { name: "You applied", state: "done", line: LINK_COPY.stopDone },
      { name: "Documents in", state: "current", line: "2 documents to go" },
    ]);
    expect(summary({ at: "pre_qualified" }).current).toBe(1);
  });

  test("Documents done, nothing sent: we are reviewing the file", () => {
    expect(summary({ at: "docs_needed", signedAt: SIGNED, itemsAcceptedAt: "2026-11-02T15:00:00Z" }).title).toBe("We are reviewing your file");
    expect(summary({ at: "in_review" }).title).toBe("We are reviewing your file");
  });

  test("Lenders: the count of submissions sent, never zero", () => {
    expect(summary({ at: "submitted", sent: 3, firstSentAt: SENT }).title).toBe("Your file is with 3 lenders");
    expect(summary({ at: "submitted", sent: 1, firstSentAt: SENT }).title).toBe("Your file is with 1 lender");
    expect(summary({ at: "matching" }).title).toBe("We are choosing lenders with you");
  });

  test("Lenders or Offers, a lender asked the client for an item", () => {
    expect(summary({ at: "submitted", sent: 2, firstSentAt: SENT }, { lenderNeeded: 1, needed: 1 }).title).toBe("A lender needs one more item");
    expect(summary({ at: "submitted", sent: 2, firstSentAt: SENT }, { lenderNeeded: 3, needed: 3 }).title).toBe("We need 3 more items for the lenders");
    expect(summary({ at: "decisions_in", sent: 2, firstSentAt: SENT }, { lenderNeeded: 1, needed: 1, offers: [{ expired: false, choice: "declined" }] }).title).toBe(
      "A lender needs one more item",
    );
  });

  test("Offers: open offers are ready for the business, even while the stage still reads Submitted (records first, I14)", () => {
    const two = summary({ at: "submitted", sent: 3, firstSentAt: SENT }, { offers: [OPEN_OFFER, OPEN_OFFER], lenderNeeded: 1, needed: 1 });
    expect(two.title).toBe("Two offers are ready for Brightline Plumbing LLC");
    expect(two.lead).toBe(LINK_COPY.offersLead);
    expect(two.current).toBe(3);
    expect(summary({ at: "submitted", sent: 1 }, { offers: [OPEN_OFFER, { expired: true, choice: null }] }).title).toBe("One offer is ready for Brightline Plumbing LLC");
    expect(summary({ at: "submitted", sent: 1 }, { offers: [OPEN_OFFER], company: null }).title).toBe("One offer is ready for you");
    expect(summary({ at: "decisions_in", sent: 1 }, { offers: [{ expired: false, choice: "accepted" }] }).title).toBe("Lenders are reviewing your file");
  });

  // fix round 1 (EN696, M1): once the client picks one, no offer is "ready" any more (§13.3: "an offer published, none chosen"), so the
  // sentence and the route the page draws again after the choice say so
  test("Offers, one chosen: no other offer reads as ready and the route no longer says choose", () => {
    const s = summary({ at: "decisions_in", sent: 2, firstSentAt: SENT }, { offers: [{ expired: false, choice: "accepted" }, OPEN_OFFER] });
    expect(s.title).toBe("Lenders are reviewing your file");
    expect(s.stops[3]).toEqual({ name: "Offers", state: "current", line: LINK_COPY.stopLendersReviewing });
  });

  test("Closing: with the accepted lender only when the view names it", () => {
    expect(summary({ at: "closing", sent: 1, accepted: true, acceptedLender: "Harbor Capital" }).title).toBe("Closing with Harbor Capital");
    expect(summary({ at: "closing", sent: 1, accepted: true, acceptedLender: null }).title).toBe("Closing with your lender");
  });

  test("Funded: the date it funded on", () => {
    const s = summary({ at: "funded", sent: 1, accepted: true, fundedOn: "2026-11-20" });
    expect(s.title).toBe("Funded on Nov 20");
    expect(s.current).toBe(4);
  });

  test("a lost file is closed, with the specialist's phone, and marks no stop as current (§13.3, §17.0)", () => {
    const s = summary({ at: "changed_mind", signedAt: SIGNED, sent: 2 });
    expect(s.title).toBe("Your file is closed");
    expect(s.lead).toBe("Questions? Call us at (212) 555-0139.");
    expect(s.current).toBeNull();
    expect(s.lost).toBe(true);
    expect(s.stops.map((stop) => stop.state)).toEqual(["closed", "closed", "closed", "closed", "closed"]);
    expect(summary({ at: "declined_by_all" }, { phone: null }).lead).toBeNull();
  });
});

describe("fileSummary: the client's five stops (§17.0, EN673: no passed state)", () => {
  test("the five stops by name, the lenders' count in the third", () => {
    expect(summary({ at: "submitted", sent: 3, firstSentAt: SENT }).stops.map((s) => s.name)).toEqual(["You applied", "Documents in", "With 3 lenders", "Offers", "Funding"]);
  });

  test("a stop behind the current one is done with its words and date; the current one is current; the rest are later", () => {
    const s = summary({ at: "decisions_in", signedAt: SIGNED, sent: 3, firstSentAt: SENT, itemsAcceptedAt: "2026-11-02T15:00:00Z" }, { offers: [OPEN_OFFER] });
    expect(s.stops).toEqual([
      { name: "You applied", state: "done", line: "Signed Oct 30" },
      { name: "Documents in", state: "done", line: LINK_COPY.stopDone },
      { name: "With 3 lenders", state: "done", line: "Sent Nov 3" },
      { name: "Offers", state: "current", line: LINK_COPY.stopChoose },
      { name: "Funding", state: "later", line: LINK_COPY.stopFundingLater },
    ]);
  });

  test("no passed state: a stop behind the current one with no record proving it still reads done", () => {
    for (const at of ["matching", "submitted", "decisions_in", "closing"]) {
      const s = summary({ at });
      expect(s.current, at).toBeGreaterThan(0);
      expect(s.stops.slice(0, s.current!).map((stop) => stop.state), at).toEqual(Array<string>(s.current!).fill("done"));
    }
  });

  test("C434: Documents in never shows a date, so a later lender item can never take its date away", () => {
    const before = summary({ at: "submitted", sent: 1, firstSentAt: SENT, itemsAcceptedAt: "2026-11-02T15:00:00Z" }).stops[1];
    const after = summary({ at: "submitted", sent: 1, firstSentAt: SENT, itemsAcceptedAt: null }, { lenderNeeded: 1, needed: 1 }).stops[1];
    expect(before).toEqual({ name: "Documents in", state: "done", line: LINK_COPY.stopDone });
    expect(after).toEqual(before);
  });

  test("the current Documents in stop counts what is still to upload", () => {
    expect(summary({ at: "docs_needed", signedAt: SIGNED }, { needed: 3 }).stops[1]).toEqual({ name: "Documents in", state: "current", line: "3 documents to go" });
    expect(summary({ at: "docs_needed", signedAt: SIGNED }, { needed: 1 }).stops[1]!.line).toBe("1 document to go");
    expect(summary({ at: "docs_needed", signedAt: SIGNED }).stops[1]!.line).toBe(LINK_COPY.stopReviewing);
  });

  test("a funded file: every stop done, the last with its date", () => {
    const s = summary({ at: "funded", signedAt: SIGNED, sent: 1, firstSentAt: SENT, accepted: true, fundedOn: "2026-11-20" });
    expect(s.stops.map((stop) => stop.state)).toEqual(["done", "done", "done", "done", "done"]);
    expect(s.stops[4]!.line).toBe("Funded Nov 20");
  });
});

describe("fileSummary: the sections, current phase first (§13.2)", () => {
  test("Documents and Lenders: Still needed first; Offers and Funded: Your offers first", () => {
    expect(summary({}, { needed: 2 }).first).toBe("needed");
    expect(summary({ at: "submitted", sent: 2 }).first).toBe("needed");
    expect(summary({ at: "submitted", sent: 2 }, { offers: [OPEN_OFFER] }).first).toBe("offers");
    expect(summary({ at: "closing", sent: 1, accepted: true }).first).toBe("offers");
    expect(summary({ at: "funded", fundedOn: "2026-11-20" }).first).toBe("offers");
  });
});

describe("neededGroups: Still needed, titled by who asked (§13.2, §13.5)", () => {
  const items = [
    { requestId: 1, lender: null, fromLender: false },
    { requestId: 2, lender: "Bayview Revenue Partners", fromLender: true },
    { requestId: 3, lender: null, fromLender: true }, // a lender the client has not authorized: never named
    { requestId: 4, lender: null, fromLender: false },
    { requestId: 5, lender: "Bayview Revenue Partners", fromLender: true },
  ];

  test("Trifecta's items first as We still need, then each lender's; a lender not yet authorized is never named", () => {
    const documents = [
      { requestId: 2, status: "needed" },
      { requestId: 1, status: "needed" },
      { requestId: 3, status: "replace" },
      { requestId: 4, status: "received" },
      { requestId: 5, status: "accepted" },
    ];
    expect(neededGroups(documents, items)).toEqual([
      { title: LINK_COPY.neededOurs, requestIds: [1, 4] },
      { title: "Bayview Revenue Partners asked for these before it decides", requestIds: [2] },
      { title: LINK_COPY.neededSomeLender, requestIds: [3] },
    ]);
  });

  test("an accepted item leaves the list; nothing left, no group", () => expect(neededGroups([{ requestId: 1, status: "accepted" }], items)).toEqual([]));
});

// fix round 1 (EN696, M2): once funded, no lender decides anything more, so a lender's item is no longer asked or counted
describe("stillAsked: what a funded file still asks (§13.2)", () => {
  const items = [
    { requestId: 1, lender: null, fromLender: false },
    { requestId: 2, lender: "Bayview Revenue Partners", fromLender: true },
    { requestId: 3, lender: null, fromLender: true },
  ];
  const documents = [
    { requestId: 1, status: "needed" },
    { requestId: 2, status: "needed" },
    { requestId: 3, status: "received" },
  ];

  test("a funded file drops every lender's item and keeps Trifecta's", () => expect(stillAsked(documents, items, true)).toEqual([documents[0]]));

  test("an open file asks everything", () => expect(stillAsked(documents, items, false)).toEqual(documents));

  test("so Still needed has no lender group once funded", () =>
    expect(neededGroups(stillAsked(documents, items, true), items)).toEqual([{ title: LINK_COPY.neededOurs, requestIds: [1] }]));
});

describe("hoursLine: the specialist card's business hours (§13.2, §17.6 R7)", () => {
  const nine = (weekday: number) => ({ weekday, opens: "09:00", closes: "18:00" });
  test("days in a row with the same hours read as one range, in the client's time zone", () => {
    expect(hoursLine([...[1, 2, 3, 4, 5].map(nine), { weekday: 6, opens: "10:00:00", closes: "14:00:00" }], "America/New_York")).toBe(
      "Mon–Fri, 9:00 AM to 6:00 PM; Sat, 10:00 AM to 2:00 PM (Eastern Time)",
    );
    expect(hoursLine([nine(1), nine(3)], "America/Chicago")).toBe("Mon, 9:00 AM to 6:00 PM; Wed, 9:00 AM to 6:00 PM (Central Time)");
  });

  test("no hours set: no line", () => expect(hoursLine([], "America/New_York")).toBeNull());
});

describe("the file view's words", () => {
  test("pass the claims check and never say portal", () => {
    const words = [
      ...["docs_needed", "matching", "submitted", "decisions_in", "closing", "funded", "changed_mind"].flatMap((at) => {
        const s = summary({ at, sent: 2, signedAt: SIGNED, firstSentAt: SENT, fundedOn: "2026-11-20" }, { offers: [OPEN_OFFER], needed: 2, lenderNeeded: 1 });
        return [s.title, s.lead ?? "", ...s.stops.map((stop) => stop.line)];
      }),
      LINK_COPY.neededOurs, LINK_COPY.neededLender, LINK_COPY.neededSomeLender, LINK_COPY.offersLead, LINK_COPY.lenderAcceptance,
    ];
    for (const text of words) {
      expect(claimProblems(text), text).toEqual([]);
      expect(text.toLowerCase()).not.toContain("portal");
    }
    expect(LINK_COPY.lenderAcceptance).toBe("Choosing here tells us your pick. You accept the offer with the lender, on its own contract.");
  });
});
