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
  lenders: [],
  submissions: [],
  mark: "hidden",
  feeToInvoice: null,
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
const offer = (over: Partial<RouteSubmission["offers"][number]> = {}) => ({ net_disbursed_cents: 5_880_000, published_at: "2026-11-05T15:00:00Z", client_choice: null, ...over });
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

  test("the application signed: its authorization in force", () => {
    expect(r({ grants: [grant("application")] }).records.applicationSigned).toBe(true);
    expect(r({ grants: [grant("application", false)] }).records.applicationSigned).toBe(false);
    expect(r({ grants: [grant("data_sharing")] }).records.applicationSigned).toBe(false);
  });
});

describe("what each phase proves (EN654 (a), review I3)", () => {
  test("nothing on record proves nothing", () => {
    expect(r({ numbers: { typed: 2, total: 6 } }).proved).toEqual({ apply: false, documents: false, review: false, lenders: false, offers: false, funded: false });
  });
  test("each phase by its own record", () => {
    const all = r({
      grants: [grant("application")],
      requests: [{ kind: "document", status: "accepted", title: "Bank statements" }],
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
  test("documents: offers on the link are left out, each item with whether it is accepted (I1)", () => {
    const { documents } = r({
      requests: [
        { kind: "document", status: "accepted", title: "Bank statements" },
        { kind: "document", status: "received", title: "Photo ID" },
        { kind: "offer", status: "needed", title: null },
        { kind: "authorization", status: "done", title: "Sharing your file" },
      ],
    }).facts;
    expect(documents).toEqual({
      received: 1,
      items: [{ title: "Bank statements", accepted: true }, { title: "Photo ID", accepted: false }, { title: "Sharing your file", accepted: true }],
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

  test("the authorizations in force, newest first, as days; the signing day", () => {
    const facts = r({ grants: [grant("application", true, "2026-10-31T03:00:00Z"), grant("texts", false), grant("fee_terms", true, "2026-10-29T15:00:00Z")] }).facts;
    expect(facts.signedOn).toBe("2026-10-30");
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
