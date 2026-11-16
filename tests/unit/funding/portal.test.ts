import { describe, expect, test } from "vitest";
import { claimProblems } from "@/lib/funding/claims";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { offerView } from "@/lib/funding/offers";
import { feeLine, type FileInput, fileSummary, hoursLine, neededGroups, nothingAsked, offerRows, receivedLine, signedCards, statementsLine, stillAsked } from "@/lib/funding/portal";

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

// Task F1-8 (C470, F1-10 bar (c)): the closing line's statements part from portal.statements (lane 1's F1-2h): the months read and the day
// the team confirmed the figures, in the client's zone; months and a date only, never a number (§13.5)
describe("statementsLine: the months read and the day the figures were confirmed (§13.2)", () => {
  const s = (months: string[], first: string | null, last: string | null, confirmedAt: string | null) => ({ months, firstMonth: first, lastMonth: last, confirmedAt });
  test("three months in a run, confirmed: the range and the day, as the client's calendar has it", () => {
    // 03:00Z on Nov 3 is still Nov 2 in Chicago
    expect(statementsLine(s(["2026-08", "2026-09", "2026-10"], "2026-08", "2026-10", "2026-11-03T03:00:00Z"), "America/Chicago")).toBe(
      "We read your bank statements for August to October; our team confirmed the figures on Nov 2.",
    );
    expect(statementsLine(s(["2026-08", "2026-09", "2026-10"], "2026-08", "2026-10", "2026-11-03T03:00:00Z"), "UTC")).toContain("on Nov 3.");
  });
  test("nothing confirmed yet (a number still waits): no confirmed part", () =>
    expect(statementsLine(s(["2026-08", "2026-09", "2026-10"], "2026-08", "2026-10", null), "America/Chicago")).toBe("We read your bank statements for August to October."));
  test("a gap (F1-2h's M3): the months themselves, never a range over a month not read", () => {
    expect(statementsLine(s(["2026-07", "2026-08", "2026-10"], null, null, null), "UTC")).toBe("We read your bank statements for July, August and October.");
    expect(statementsLine(s(["2026-08", "2026-10"], null, null, null), "UTC")).toBe("We read your bank statements for August and October.");
  });
  test("one month; across a year end each month names its year", () => {
    expect(statementsLine(s(["2026-10"], "2026-10", "2026-10", null), "UTC")).toBe("We read your bank statements for October.");
    expect(statementsLine(s(["2026-11", "2026-12", "2027-01"], "2026-11", "2027-01", null), "UTC")).toBe("We read your bank statements for November 2026 to January 2027.");
  });
  test("no statement read, or no deal: no line", () => {
    expect(statementsLine(null, "UTC")).toBeNull();
    expect(statementsLine(undefined, "UTC")).toBeNull();
    expect(statementsLine(s([], null, null, null), "UTC")).toBeNull();
  });
  test("its words pass the claims check", () =>
    expect(claimProblems(statementsLine(s(["2026-08", "2026-09", "2026-10"], "2026-08", "2026-10", "2026-11-03T03:00:00Z"), "UTC")!)).toEqual([]));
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

// ---------------------------------------------------------------- Task F1-10

// C445, C462 (§13.2, §13.5, §17.6 R5): the portal's offer cards with F1-2b's figures as the lender states them, each number over the lender's
// own words ("as stated"), paired with the display rows by label; money in one style ("$58,800"); never a commission or a money-grant figure.
describe("offerRows: an offer card's figures, number over text (C445, C462)", () => {
  const RAW = {
    id: 7,
    lender: "Harbor Capital",
    disclosure_document_id: null,
    client_choice: null,
    expired: false,
    amount_cents: 6_000_000,
    net_disbursed_cents: 5_880_000,
    total_repayment_cents: 7_920_000,
    term_months: 12,
    payment_cents: 31_429,
    payment_frequency: "Every business day",
    fees_text: "Origination fee, 2% of the amount",
    prepayment_text: null,
    personal_guarantee: true,
    collateral_text: null,
    holdback_text: "12% of daily card sales",
    rate_text: "1.32 factor",
    expires_on: "2026-11-11",
    lender_fees_cents: 120_000 as number | null,
    payoff_cents: 840_000 as number | null,
    term_text: "About 12 months" as string | null,
    factor_rate: 1.32 as number | null,
    apr_bp: 4599 as number | null,
    apr_basis: "estimate" as string | null,
    holdback_bp: 1200 as number | null,
    payment_every: null,
  };
  type Raw = Omit<typeof RAW, "fees_text" | "holdback_text" | "rate_text" | "term_months"> & { fees_text: string | null; holdback_text: string | null; rate_text: string | null; term_months: number | null };
  const rows = (over: Partial<Raw> = {}) => offerRows(offerView({ ...RAW, ...over }));
  const byLabel = (list: ReturnType<typeof offerRows>, label: string) => list.find((r) => r.label === label);

  test("each new figure as a number over the lender's own words, paired by label", () => {
    const list = rows();
    expect(byLabel(list, LINK_COPY.figureFees)).toEqual({ label: LINK_COPY.figureFees, value: "$1,200", asStated: "as stated: Origination fee, 2% of the amount" });
    expect(byLabel(list, LINK_COPY.figureHoldback)).toEqual({ label: LINK_COPY.figureHoldback, value: "12%", asStated: "as stated: 12% of daily card sales" });
    expect(byLabel(list, LINK_COPY.figureRate)).toEqual({ label: LINK_COPY.figureRate, value: "1.32", asStated: "as stated: 1.32 factor" });
    expect(byLabel(list, LINK_COPY.figureTerm)).toEqual({ label: LINK_COPY.figureTerm, value: "12 months", asStated: "as stated: About 12 months" });
    expect(byLabel(list, LINK_COPY.figurePayoff)).toEqual({ label: LINK_COPY.figurePayoff, value: "$8,400", asStated: null });
    expect(byLabel(list, LINK_COPY.figureAprEstimate)).toEqual({ label: LINK_COPY.figureAprEstimate, value: "45.99%", asStated: null });
    expect(byLabel(list, LINK_COPY.figureApr)).toBeUndefined();
  });

  test("only words stated: the words alone; neither: not stated; an APR the lender states (not an estimate) has its own label", () => {
    const words = rows({ lender_fees_cents: null, holdback_bp: null, factor_rate: null, term_text: null, apr_basis: "stated" });
    expect(byLabel(words, LINK_COPY.figureFees)).toEqual({ label: LINK_COPY.figureFees, value: "Origination fee, 2% of the amount", asStated: null });
    expect(byLabel(words, LINK_COPY.figureRate)).toEqual({ label: LINK_COPY.figureRate, value: "1.32 factor", asStated: null });
    expect(byLabel(words, LINK_COPY.figureTerm)).toEqual({ label: LINK_COPY.figureTerm, value: "12 months", asStated: null });
    expect(byLabel(words, LINK_COPY.figureApr)).toEqual({ label: LINK_COPY.figureApr, value: "45.99%", asStated: null });
    const none = rows({ lender_fees_cents: null, fees_text: null, holdback_bp: null, holdback_text: null, term_months: null, term_text: null });
    expect(byLabel(none, LINK_COPY.figureFees)?.value).toBe(LINK_COPY.notStated);
    expect(byLabel(none, LINK_COPY.figureHoldback)?.value).toBe(LINK_COPY.notStated);
    expect(byLabel(none, LINK_COPY.figureTerm)?.value).toBe(LINK_COPY.notStated);
  });

  test("a payoff or an APR not stated is no row (there may be nothing to pay off; no APR is worked out)", () => {
    const list = rows({ payoff_cents: null, apr_bp: null, apr_basis: null });
    expect(byLabel(list, LINK_COPY.figurePayoff)).toBeUndefined();
    expect(list.some((r) => r.label.includes("APR"))).toBe(false);
  });

  test("the large number is not a row again; money with no cents reads $58,800; the lender's own words are never cut", () => {
    const list = rows({ rate_text: "Paid back at 1.00", factor_rate: null });
    expect(byLabel(list, LINK_COPY.figureNetDisbursed)).toBeUndefined();
    expect(byLabel(list, LINK_COPY.figureAmount)?.value).toBe("$60,000");
    expect(byLabel(list, LINK_COPY.figureTotalRepayment)?.value).toBe("$79,200");
    expect(byLabel(list, LINK_COPY.figurePayment)?.value).toBe("$314.29");
    // F2-1, EN868: $58,800 is $60,000 less the $1,200 fees only, before the $8,400 payoff, so the link shows no total cost (fix round 1:
    // and tells the client we are checking the figures)
    expect(byLabel(list, LINK_COPY.figureTotalCost)?.value).toBe(LINK_COPY.figuresChecking);
    expect(byLabel(rows({ payoff_cents: null }), LINK_COPY.figureTotalCost)?.value).toBe("$20,400");
    expect(byLabel(list, LINK_COPY.figureRate)?.value).toBe("Paid back at 1.00");
    // what reaches the bank not stated: no large number, so its row says so
    expect(byLabel(rows({ net_disbursed_cents: null as unknown as number }), LINK_COPY.figureNetDisbursed)?.value).toBe(LINK_COPY.notStated);
  });

  test("never a commission, our fee or a basis amount, and every word passes the claims check", () => {
    const text = rows().flatMap((r) => [r.label, r.value, r.asStated ?? ""]).join(" ");
    expect(text.toLowerCase()).not.toMatch(/commission|our fee|basis/);
    expect(claimProblems(text)).toEqual([]);
  });
});

// C440 (release condition), C441 (§13.2 What you signed): each application the link's contact signed, with View on the exact text kept at
// sign and none for one signed before it was kept; each permission with its published words, "Stopped on {date}" once it stopped, never as
// in force.
describe("signedCards: What you signed (C440, C441)", () => {
  const BOX = { requestId: 21, title: "Share my application", body: "Send it to business lenders for this request.", scope: null };
  const PULL = { requestId: 22, title: "A soft credit check on me", body: "It does not change my credit score.", scope: null };
  type Signed = { requestId: number; agreedAt: string; version: number; stoppedAt: string | null };
  type Applied = { requestId: number; signedAt: string; text: string[] | null };
  const cards = (signed: Signed[], applications: Applied[] = []) => signedCards({ signed, applications }, [BOX, PULL], "America/Chicago");

  test("granted: its date and View on its words, no stop line", () => {
    expect(cards([{ requestId: 21, agreedAt: "2026-10-30T16:00:00Z", version: 3, stoppedAt: null }])).toEqual([
      { key: "21", title: BOX.title, date: "Oct 30, 2026", stopped: null, text: { body: BOX.body, version: 3, scope: null } },
    ]);
  });

  test("revoked: Stopped on its date (the client's calendar), the words it agreed to still there to read", () => {
    const [card] = cards([{ requestId: 21, agreedAt: "2026-10-30T16:00:00Z", version: 3, stoppedAt: "2026-11-04T03:30:00Z" }]);
    expect(card!.stopped).toBe("Stopped on Nov 3, 2026");
    expect(card!.text?.body).toBe(BOX.body);
  });

  test("revoked, then granted again: the old grant stopped, the new one with no stop line", () => {
    const list = cards([
      { requestId: 21, agreedAt: "2026-10-30T16:00:00Z", version: 3, stoppedAt: "2026-11-02T16:00:00Z" },
      { requestId: 22, agreedAt: "2026-10-30T16:00:00Z", version: 1, stoppedAt: null },
      { requestId: 21, agreedAt: "2026-11-05T16:00:00Z", version: 3, stoppedAt: null },
    ]);
    expect(list.map((c) => [c.title, c.date, c.stopped])).toEqual([
      [BOX.title, "Oct 30, 2026", "Stopped on Nov 2, 2026"],
      [PULL.title, "Oct 30, 2026", null],
      [BOX.title, "Nov 5, 2026", null],
    ]);
    expect(new Set(list.map((c) => c.key)).size).toBe(3); // a key each, the request agreed twice included
  });

  test("a permission the page cannot name (no box on the link) is left out", () => expect(cards([{ requestId: 99, agreedAt: "2026-10-30T16:00:00Z", version: 1, stoppedAt: null }])).toEqual([]));

  test("the application first, each signature with View on the exact text kept; one signed before the text was kept has no View", () => {
    const list = cards([{ requestId: 21, agreedAt: "2026-10-30T16:00:00Z", version: 3, stoppedAt: null }], [
      { requestId: 5, signedAt: "2026-10-30T16:00:00Z", text: null },
      { requestId: 8, signedAt: "2026-11-06T16:00:00Z", text: ["Business funding application", "Legal name: Brightline Plumbing LLC"] },
    ]);
    expect(list.slice(0, 2)).toEqual([
      { key: "application-5", title: LINK_COPY.signedApplication, date: "Oct 30, 2026", stopped: null, text: null },
      {
        key: "application-8",
        title: LINK_COPY.signedApplication,
        date: "Nov 6, 2026",
        stopped: null,
        text: { body: "Business funding application\nLegal name: Brightline Plumbing LLC", version: null, scope: null },
      },
    ]);
    expect(list[2]!.title).toBe(BOX.title);
  });

  test("its words pass the claims check and never say in force", () => {
    expect(LINK_COPY.signedStopped).toBe("Stopped on {date}");
    expect(claimProblems(LINK_COPY.signedStopped)).toEqual([]);
    expect(LINK_COPY.signedStopped.toLowerCase()).not.toContain("in force");
  });
});

// Task F1-11 part B, C477 (release condition; §13.2, §13.5, EN762): each offer card's fee line, from portalView's offerFees. Billed: "Our
// fee, as you agreed on {date}: ..." with the terms the client agreed, and "about $X if $Y is funded" only for a rate of the amount funded
// on an offer that states its amount; a rate of what is paid out has no number to work it out on, and a flat fee is its own figure. Not
// billed: "No fee" with its reason in the client's words, never the staff's NO_FEE_TEXT, never a commission. The client is in Chicago.
describe("feeLine: the fee on an offer card (C477)", () => {
  const TZ = "America/Chicago";
  const agreedAt = "2026-10-30T16:00:00Z";
  const billed = (terms: Partial<{ cents: number | null; bp: number | null; basis: "funded_amount" | "net_disbursed" | null }>, amountCents: number | null = 6_000_000) =>
    ({ offerId: 1, amountCents, billed: true as const, terms: { cents: null, bp: null, basis: null, agreedAt, ...terms } });
  const none = (reason: "never_submitted" | "sba" | "card_product" | "lender_bars_fee" | "no_fee_agreed") => ({ offerId: 1, amountCents: 6_000_000, billed: false as const, reason });

  test("a rate of the amount funded: the terms, the day agreed, and the fee worked out on the offer's amount (§13.2's example)", () =>
    expect(feeLine(billed({ bp: 300, basis: "funded_amount" }), TZ)).toBe(
      "Our fee, as you agreed on Oct 30, 2026: 3% of the amount funded, about $1,800 if $60,000 is funded, billed after your funds arrive.",
    ));

  test("the worked fee rounds half up as the fee line does; an offer that states no amount gives the rate alone", () => {
    expect(feeLine(billed({ bp: 250, basis: "funded_amount" }, 4_550_020), TZ)).toContain("2.5% of the amount funded, about $1,137.51 if $45,500.20 is funded,"); // $1,137.505 up
    expect(feeLine(billed({ bp: 300, basis: "funded_amount" }, null), TZ)).toBe("Our fee, as you agreed on Oct 30, 2026: 3% of the amount funded, billed after your funds arrive.");
  });

  test("a rate of what is paid out (EN762): the rate and its basis in the words the client agreed to, no worked figure", () => {
    const line = feeLine(billed({ bp: 250, basis: "net_disbursed" }), TZ)!;
    expect(line).toBe(`Our fee, as you agreed on Oct 30, 2026: 2.5% ${LINK_COPY.feeOfNet}, billed after your funds arrive.`);
    expect(line).not.toMatch(/about|\$/);
  });

  test("a flat fee is its own figure, with no 'about'", () =>
    expect(feeLine(billed({ cents: 150_000 }), TZ)).toBe("Our fee, as you agreed on Oct 30, 2026: $1,500, billed after your funds arrive."));

  test("the day agreed is the client's own: late evening in Chicago is still that day", () =>
    expect(feeLine({ ...billed({ cents: 150_000 }), terms: { cents: 150_000, bp: null, basis: null, agreedAt: "2026-10-31T03:30:00Z" } }, TZ)).toContain("agreed on Oct 30, 2026:"));

  test("not billed: 'No fee' with its reason in the client's words, never the staff's wording", () => {
    // fix round 1 (EN771, B7): one neutral reason, true with no consent and with one withdrawn
    expect(feeLine(none("no_fee_agreed"), TZ)).toBe("No fee from us on this offer: there is no fee agreement between us.");
    expect(feeLine(none("sba"), TZ)).toBe("No fee from us on this offer: it is SBA financing.");
    expect(feeLine(none("card_product"), TZ)).toBe("No fee from us on this offer: it is a credit card.");
    expect(feeLine(none("lender_bars_fee"), TZ)).toBe("No fee from us on this offer: we charge no fee on this lender's offers.");
    expect(feeLine(none("never_submitted"), TZ)).toBe("No fee from us on this offer.");
  });

  test("no entry for the offer: no line (nothing is said that the records do not hold)", () => expect(feeLine(undefined, TZ)).toBeNull());

  // fix round 1 (EN771, B3): a fee agreed as 0% or $0 is no fee: never "0% ... about $0 ... billed"
  test("B3: a billed fee of 0% or $0 says no fee, with no reason", () => {
    for (const terms of [{ bp: 0, basis: "funded_amount" as const }, { bp: 0, basis: "net_disbursed" as const }, { cents: 0 }]) {
      expect(feeLine(billed(terms), TZ), JSON.stringify(terms)).toBe("No fee from us on this offer.");
    }
  });

  test("every line passes the claims check and never names a commission, a fee line or a lender's agreement", () => {
    const lines = [
      feeLine(billed({ bp: 300, basis: "funded_amount" }), TZ),
      feeLine(billed({ bp: 250, basis: "net_disbursed" }), TZ),
      feeLine(billed({ cents: 150_000 }), TZ),
      ...(["never_submitted", "sba", "card_product", "lender_bars_fee", "no_fee_agreed"] as const).map((r) => feeLine(none(r), TZ)),
    ];
    for (const line of lines) {
      expect(claimProblems(line!), line!).toEqual([]);
      expect(line!.toLowerCase(), line!).not.toMatch(/commission|fee line|lender's agreement|agreement with|points?\b/); // B7's words name no lender's
    }
  });
});
