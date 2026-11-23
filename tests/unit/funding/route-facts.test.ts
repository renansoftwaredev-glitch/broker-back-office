import { describe, expect, test } from "vitest";
import { type RouteInput, type RouteSubmission, routeFacts } from "@/components/funding/deal/facts";

// F1-6a fix round 1 (EN654, review I8): which records count on the funding deal page. routeFacts reads the loaded rows into the route's
// records (§13.3), what needs a person, what each phase proves, and the headline's facts. Times are UTC instants; the client is in Chicago.

const base: RouteInput = {
  stage: { name: "Matching", kind: "open" },
  dealStatus: "open",
  timeZone: "America/Chicago",
  first: "Dana",
  hasContact: true,
  business: "Brightline Plumbing LLC",
  phone: "(407) 555-0186",
  hasEmail: true,
  custom: { amount_requested: 6_000_000 },
  grants: [],
  requests: [],
  numbers: { typed: 6, total: 6 },
  checklistReady: null,
  hub: true,
  application: { signedAt: null },
  wanted: [],
  statements: null,
  lenders: [],
  submissions: [],
  mark: "hidden",
  fee: null,
  smsConsent: null,
  smsDnd: false,
};
const r = (over: Partial<RouteInput>) => routeFacts({ ...base, ...over });
const sub = (lender: string, over: Partial<RouteSubmission> = {}): RouteSubmission => ({
  lender,
  status: "submitted",
  submitted_at: "2026-11-03T15:00:00Z",
  stips: [],
  offers: [],
  ...over,
});
const offer = (over: Partial<RouteSubmission["offers"][number]> = {}): RouteSubmission["offers"][number] => ({
  amount_cents: null, lender_fees_cents: null, net_disbursed_cents: 5_880_000, total_repayment_cents: null, payoff_cents: null, published_at: "2026-11-05T15:00:00Z", client_choice: null, ...over,
});
const grant = (kind: string, inForce = true, at = "2026-10-30T15:00:00Z") => ({ kind, label: kind, captured_at: at, inForce });

describe("the records (§13.3)", () => {
  test("lost is the stage's kind; marked funded is the deal won", () => {
    expect(r({ stage: { name: "Changed Mind", kind: "lost" } }).records.lost).toBe(true);
    expect(r({}).records.lost).toBe(false);
    expect(r({ dealStatus: "won" }).records.markedFunded).toBe(true);
    expect(r({}).records.markedFunded).toBe(false);
  });

  test("accepted: a submission accepted or funded, or an offer the client chose", () => {
    expect(r({ submissions: [sub("Harbor", { status: "accepted" })] }).records.accepted).toBe(true);
    expect(r({ submissions: [sub("Harbor", { status: "funded" })] }).records.accepted).toBe(true);
    expect(r({ submissions: [sub("Harbor", { status: "offer", offers: [offer({ client_choice: "accepted" })] })] }).records.accepted).toBe(true);
    expect(r({ submissions: [sub("Harbor", { status: "offer", offers: [offer({ client_choice: "declined" })] })] }).records.accepted).toBe(false);
    // F2-H fix round 2 (EN935, 1): a choice counts only while the lender has not declined it (nor the file withdrawn from it), as Mark funded
    for (const status of ["declined", "withdrawn"]) {
      const declined = r({ submissions: [sub("Harbor", { status, offers: [offer({ client_choice: "accepted" })] })] });
      expect(declined.records.accepted, status).toBe(false);
      expect(declined.facts.chosen, status).toBeNull();
    }
  });

  test("an offer published counts only while it is on the client's link", () => {
    expect(r({ submissions: [sub("Harbor", { status: "offer", offers: [offer()] })] }).records.offerPublished).toBe(true);
    expect(r({ submissions: [sub("Harbor", { status: "offer", offers: [offer({ published_at: null })] })] }).records.offerPublished).toBe(false);
    for (const status of ["declined", "withdrawn"]) expect(r({ submissions: [sub("Harbor", { status, offers: [offer()] })] }).records.offerPublished, status).toBe(false);
  });

  test("a submission sent: one with its send time; a package is not sent", () => {
    expect(r({ submissions: [sub("Harbor")] }).records.submissionSent).toBe(true);
    expect(r({ submissions: [sub("Harbor", { status: "packaged", submitted_at: null })] }).records.submissionSent).toBe(false);
  });

  test("every item accepted: documents, stips and authorizations given; an offer on the link is no item (I1)", () => {
    const items = [
      { kind: "document", status: "accepted", title: "Bank statements" },
      { kind: "authorization", status: "done", title: "Sharing your file" },
      { kind: "stip", status: "accepted", title: "Voided check" },
    ];
    expect(r({ requests: items }).records.itemsAccepted).toBe(true);
    expect(r({ requests: [...items, { kind: "offer", status: "needed", title: null }] }).records.itemsAccepted).toBe(true);
    expect(r({ requests: [...items, { kind: "document", status: "received", title: "ID" }] }).records.itemsAccepted).toBe(false);
    expect(r({ requests: [] }).records.itemsAccepted).toBe(false);
  });

  // F1-6b C433: one source, the signing request (as the portal reads it); an application authorization proves nothing any more
  test("the application signed: the signed application request's time", () => {
    expect(r({ application: { signedAt: "2026-10-31T03:00:00Z" } }).records.applicationSigned).toBe(true);
    expect(r({ grants: [grant("application")] }).records.applicationSigned).toBe(false);
    expect(r({}).records.applicationSigned).toBe(false);
  });
});

describe("what each phase proves (EN654 (a), review I3)", () => {
  test("nothing on record proves nothing", () => {
    expect(r({ numbers: { typed: 2, total: 6 } }).proved).toEqual({ apply: false, documents: false, review: false, lenders: false, offers: false, funded: false });
  });
  test("each phase by its own record", () => {
    const all = r({
      application: { signedAt: "2026-10-30T15:00:00Z" },
      requests: [{ kind: "document", status: "accepted", title: "Bank statements" }],
      wanted: [{ title: "Bank statements", state: "accepted" }],
      numbers: { typed: 6, total: 6 },
      submissions: [sub("Harbor", { status: "offer", offers: [offer()] })],
      dealStatus: "won",
    }).proved;
    expect(all).toEqual({ apply: true, documents: true, review: true, lenders: true, offers: true, funded: true });
    expect(r({ submissions: [sub("Harbor", { status: "accepted" })] }).proved.offers).toBe(true); // chosen counts too
  });
  test("Review on personal funding: the readiness checklist ready", () => {
    expect(r({ numbers: null, checklistReady: true }).proved.review).toBe(true);
    expect(r({ numbers: null, checklistReady: false }).proved.review).toBe(false);
    expect(r({ numbers: null, checklistReady: null }).proved.review).toBe(false);
  });
});

describe("the headline's facts", () => {
  // F1-6b (§14.3): the deal page's documents are what the file needs (missingItems), as the portal's "What we still need" reads them
  test("documents: the items the file needs, each with whether it is accepted, the ones received counted", () => {
    const { documents } = r({
      requests: [{ kind: "document", status: "accepted", title: "An old item with no key" }],
      wanted: [
        { title: "Bank statements", state: "accepted" },
        { title: "Photo ID", state: "received" },
        { title: "Articles", state: "asked" },
        { title: "EIN letter", state: "not_asked" },
      ],
    }).facts;
    expect(documents).toEqual({
      received: 1,
      items: [
        { title: "Bank statements", accepted: true },
        { title: "Photo ID", accepted: false },
        { title: "Articles", accepted: false },
        { title: "EIN letter", accepted: false },
      ],
    });
  });

  test("fits: the joined lenders that fit, with no decline and no open submission here (I2); the ones that declined", () => {
    const facts = r({
      lenders: [
        { name: "Harbor", fits: true, declined: true, open: false },
        { name: "Pinecrest", fits: true, declined: false, open: true },
        { name: "Bayview", fits: true, declined: false, open: false },
        { name: "Lakeshore", fits: false, declined: false, open: false },
      ],
      submissions: [sub("Harbor", { status: "declined" }), sub("Pinecrest")],
    }).facts;
    expect(facts.fits).toEqual(["Bayview"]);
    expect(facts.declined).toEqual(["Harbor"]);
  });

  test("packaged, open, sent and the first send day in the client's own zone", () => {
    const facts = r({
      submissions: [
        sub("Bayview", { status: "packaged", submitted_at: null }),
        sub("Pinecrest", { status: "declined", submitted_at: "2026-11-04T15:00:00Z" }),
        sub("Harbor", { submitted_at: "2026-11-04T03:00:00Z" }), // Nov 3, 9 PM in Chicago
      ],
    }).facts;
    expect(facts.packaged).toEqual(["Bayview"]);
    expect(facts.open).toEqual(["Harbor"]);
    expect(facts.sent).toEqual({ names: ["Pinecrest", "Harbor"], firstOn: "2026-11-03" });
  });

  test("an offer waits on its submission's open conditions, never on a closed submission's (I8)", () => {
    const stips = [{ status: "asked_of_client" }, { status: "cleared" }, { status: "requested" }];
    const facts = r({
      submissions: [
        sub("Bayview", { status: "stips_requested", stips, offers: [offer({ published_at: null })] }),
        sub("Harbor", { status: "declined", stips, offers: [offer()] }),
      ],
    }).facts;
    expect(facts.offers.map((o) => [o.lender, o.waitingItems, o.offLink])).toEqual([
      ["Bayview", 2, false],
      ["Harbor", 0, true],
    ]);
  });

  test("the client's pick: the accepted submission's lender", () => {
    expect(r({ submissions: [sub("Bayview"), sub("Harbor", { status: "accepted" })] }).facts.chosen).toBe("Harbor");
    expect(r({ submissions: [sub("Harbor")] }).facts.chosen).toBeNull();
  });

  test("the funded day only from a date field; the amount as stored", () => {
    expect(r({ custom: { funded_on: "2026-11-20", amount_requested: 0 } }).facts).toMatchObject({ fundedOn: "2026-11-20", amountCents: 0 });
    expect(r({ custom: { funded_on: "soon", amount_requested: "lots" } }).facts).toMatchObject({ fundedOn: null, amountCents: null });
  });

  test("the authorizations in force, newest first, as days; the signing day from the signing request (C433)", () => {
    const facts = r({
      application: { signedAt: "2026-10-31T03:00:00Z" },
      grants: [grant("application", true, "2026-10-31T03:00:00Z"), grant("texts", false), grant("fee_terms", true, "2026-10-29T15:00:00Z")],
    }).facts;
    expect(facts.signedOn).toBe("2026-10-30");
    expect(r({ grants: [grant("application")] }).facts.signedOn).toBeNull();
    expect(facts.grants).toEqual([{ label: "application", on: "2026-10-30" }, { label: "fee_terms", on: "2026-10-29" }]);
  });
});

// EN654 (d): the text consent the send gate reads: the contact's newest text consent for status messages, granted, and texts not turned
// off (Do not disturb)
describe("text consent", () => {
  test("granted and no Do not disturb: the day it was given", () => {
    expect(r({ smsConsent: { status: "granted", captured_at: "2026-10-31T03:00:00Z" } }).facts.textsSince).toBe("2026-10-30");
  });
  test("revoked, Do not disturb, or none: no texts", () => {
    expect(r({ smsConsent: { status: "revoked", captured_at: "2026-10-31T03:00:00Z" } }).facts.textsSince).toBeNull();
    expect(r({ smsConsent: { status: "granted", captured_at: "2026-10-31T03:00:00Z" }, smsDnd: true }).facts.textsSince).toBeNull();
    expect(r({}).facts.textsSince).toBeNull();
  });
  test("no contact", () => expect(r({ hasContact: false }).facts.hasContact).toBe(false));
});

// F1-6b (spec §16.4, §17.0, §17.1): the reader's numbers, the conditions to fund, the documents proved by what the file needs, and each
// offer's cost per $1
describe("F1-6b: the new records", () => {
  const reader = { unread: 0, toCheck: 2, toType: 0, confirmed: 4, proposed: true, flags: 0 };
  // fix round 1 (concern 4): `flags` are the ones nobody has looked at (review.ts flagsToLook), so a later read's new flag needs a person
  // even with all six confirmed
  test("Review needs a person while a number is to check, or while a flag is new since the last confirmation", () => {
    expect(r({ statements: reader }).needs.review).toBe(true);
    expect(r({ statements: { ...reader, toCheck: 0, confirmed: 6 } }).needs.review).toBe(false);
    expect(r({ statements: { ...reader, toCheck: 0, confirmed: 6, flags: 1 } }).needs.review).toBe(true);
    expect(r({ statements: null }).needs.review).toBe(false);
  });

  test("Review is proved by the six confirmed once the reader has read; before that by the typed numbers", () => {
    expect(r({ statements: { ...reader, toCheck: 0, confirmed: 6 } }).proved.review).toBe(true);
    expect(r({ statements: reader, numbers: { typed: 6, total: 6 } }).proved.review).toBe(false);
    expect(r({ statements: { ...reader, proposed: false }, numbers: { typed: 6, total: 6 } }).proved.review).toBe(true);
  });

  test("Documents is proved when every item the file needs is accepted", () => {
    expect(r({ wanted: [{ title: "Bank statements", state: "accepted" }] }).proved.documents).toBe(true);
    expect(r({ wanted: [{ title: "Bank statements", state: "accepted" }, { title: "Photo ID", state: "received" }] }).proved.documents).toBe(false);
    expect(r({ wanted: [] }).proved.documents).toBe(false);
  });

  test("conditions to fund: the open funding-phase stips of the accepted submission only", () => {
    const stips = [
      { status: "requested", phase: "funding" },
      { status: "cleared", phase: "funding" },
      { status: "asked_of_client", phase: "underwriting" },
      { status: "received", phase: "funding" },
    ];
    expect(r({ submissions: [sub("Harbor", { status: "accepted", stips })] }).facts.conditions).toBe(2);
    expect(r({ submissions: [sub("Harbor", { status: "stips_requested", stips })] }).facts.conditions).toBe(0);
  });

  test("each offer's cost per $1, computed from the lender's amount, payback and net; null without them", () => {
    const facts = r({
      submissions: [
        sub("Harbor", { status: "offer", offers: [offer({ amount_cents: 6_000_000, total_repayment_cents: 7_920_000, net_disbursed_cents: 5_880_000 })] }),
        sub("Pinecrest", { status: "offer", offers: [offer({ amount_cents: null, total_repayment_cents: 7_000_000 })] }),
        // F2-1: the payoff of a current advance is no cost ($81,000 − $50,400 − $8,400 = $22,200 on $60,000)
        sub("Bayview", { status: "offer", offers: [offer({ amount_cents: 6_000_000, lender_fees_cents: 120_000, total_repayment_cents: 8_100_000, net_disbursed_cents: 5_040_000, payoff_cents: 840_000 })] }),
        // EN868: the same offer with its net typed before the payoff has no cost per $1
        sub("Seaside", { status: "offer", offers: [offer({ amount_cents: 6_000_000, lender_fees_cents: 120_000, total_repayment_cents: 8_100_000, net_disbursed_cents: 5_880_000, payoff_cents: 840_000 })] }),
      ],
    }).facts;
    expect(facts.offers.map((o) => o.costPerDollar)).toEqual([0.34, null, 0.37, null]);
    expect(facts.offers.map((o) => o.netCents)).toEqual([5_880_000, 5_880_000, 5_040_000, null]); // fix round 2 (EN876): Most cash skips Seaside
  });

  test("the reader's facts reach the headline as they are", () => {
    expect(r({ statements: reader }).facts.statements).toEqual(reader);
    expect(r({}).facts.statements).toBeNull();
  });
});

// Fix round 2 (EN731, re-review N3): a file received on a link turned off still waits for a person, as the band says
test("Documents needs a person for a file received on any link, a turned-off one too (N3)", () => {
  expect(r({ wanted: [{ title: "A photo ID", state: "received" }] }).needs.documents).toBe(true);
  expect(r({ wanted: [{ title: "A photo ID", state: "accepted" }] }).needs.documents).toBe(false);
});
