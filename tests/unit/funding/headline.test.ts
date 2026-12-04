import { describe, expect, test } from "vitest";
import { claimProblems } from "@/lib/funding/claims";
import { consentLine, factsText, headline, type HeadlineFacts, mostCash, phaseLines } from "@/lib/funding/headline";
import type { FeeFigures } from "@/lib/funding/money";
import type { WatchRow } from "@/lib/funding/watch";
import { PHASES } from "@/lib/funding/phases";

// F1-6a (spec §17.1 item 2): the headline card's sentence, facts line and actions from today's records, and each phase's line on the route
// and when folded. Rows that need data a later task brings (Missing items, Read statements, numbers proposed, the new offer figures,
// conditions to fund) are not here yet.

const base: HeadlineFacts = {
  phase: "documents",
  status: "stage",
  stageName: "Docs Needed",
  first: "Dana",
  hasContact: true,
  business: "Brightline Plumbing LLC",
  amountCents: 6_000_000,
  phone: "(407) 555-0186",
  hasEmail: true,
  signedOn: null,
  grants: [],
  documents: { received: 0, items: [] },
  numbers: { typed: 0, total: 6 },
  hub: true,
  fits: [],
  declined: [],
  packaged: [],
  open: [],
  sent: { names: [], firstOn: null },
  offers: [],
  chosen: null,
  mark: "hidden",
  fundedOn: null,
  fee: null,
  textsSince: null,
  statements: null,
  conditions: 0,
};
const f = (over: Partial<HeadlineFacts>): HeadlineFacts => ({ ...base, ...over });
// a $6,000 fee (10% of $60,000 funded) under the fee agreement's terms, due Nov 25, 2026, not billed yet
const FEE: FeeFigures = {
  id: 3, status: "to_invoice", rate_bp: 1000, basis: "funded_amount", base_cents: 6_000_000, fixed_cents: null, amount_cents: 600_000, late_fee_cents: 0, paid_cents: null,
  due_on: "2026-11-25", invoiced_on: null, paid_on: null, invoice_ref: null, late_stops_on: null, late: { days: 0, so_far_cents: 0 },
  terms: { due_business_days: 2, late_cents_per_business_day: 2500, late_max_business_days: 100, agreement_version: 1 },
};
// `asked` items, the first `accepted` of them accepted, and `received` files in to look at
const docs = (asked: number, accepted: number, received: number): HeadlineFacts["documents"] => ({
  received,
  items: Array.from({ length: asked }, (_, i) => ({ title: `Item ${i + 1}`, accepted: i < accepted })),
});
const offer = (lender: string, over: Partial<HeadlineFacts["offers"][number]> = {}): HeadlineFacts["offers"][number] => ({
  lender,
  netCents: null,
  published: true,
  offLink: false,
  choice: null,
  waitingItems: 0,
  costPerDollar: null,
  ...over,
});
const said = (facts: HeadlineFacts) => {
  const h = headline(facts);
  return { sentence: h.sentence.join(" "), actions: h.actions.map((a) => `${a.key}: ${a.label}`) };
};

describe("the sentence and its actions, one row at a time", () => {
  test("Apply, not signed", () =>
    expect(said(f({ phase: "apply", stageName: "New Application" }))).toEqual({
      sentence: "Application started. Dana signs next.",
      actions: ["application: Send the application"],
    }));

  test("Documents: none asked, some to go, some in to accept", () => {
    expect(said(f({}))).toEqual({ sentence: "No documents asked yet. Request them next.", actions: ["documents: Request documents"] });
    // F1-6b: the items still to come are asked in the Missing band's Send dialog
    expect(said(f({ documents: docs(5, 1, 1) }))).toEqual({ sentence: "3 documents to go. Dana uploads next.", actions: ["missing: Ask Dana"] });
    expect(said(f({ documents: docs(2, 0, 1) })).sentence).toBe("1 document to go. Dana uploads next.");
    expect(said(f({ documents: docs(3, 1, 2) }))).toEqual({
      sentence: "2 documents in. Accept them next.",
      actions: ["documents: Check the documents"],
    });
  });

  test("Review: numbers to type, all typed, and personal funding's checklist", () => {
    expect(said(f({ phase: "review", numbers: { typed: 4, total: 6 } }))).toEqual({
      sentence: "2 numbers to type. Type them from the statements next.",
      actions: ["edit: Type the numbers"],
    });
    expect(said(f({ phase: "review", numbers: { typed: 6, total: 6 } }))).toEqual({ sentence: "The statement numbers are in. Find the lenders next.", actions: ["lenders: See who fits"] });
    expect(said(f({ phase: "review", numbers: null })).sentence).toBe("Readiness review. Work through the checklist next.");
  });

  test("Lenders, Matching: how many fit, a package to send, none fit, no lender hub", () => {
    expect(said(f({ phase: "lenders", fits: ["Harbor Capital", "Pinecrest", "Bayview"] }))).toEqual({
      sentence: "3 lenders fit. Send the file next.",
      actions: ["lenders: Package for Harbor Capital"],
    });
    expect(said(f({ phase: "lenders", fits: ["Harbor Capital"] })).sentence).toBe("1 lender fits. Send the file next.");
    expect(said(f({ phase: "lenders", fits: ["Harbor Capital"], packaged: ["Harbor Capital"] }))).toEqual({
      sentence: "Packaged for Harbor Capital. Mark it submitted next.",
      actions: ["lenders: Open the package"],
    });
    expect(said(f({ phase: "lenders" }))).toEqual({ sentence: "No lender fits yet. Check the file's fields next.", actions: ["edit: Edit deal"] });
    expect(said(f({ phase: "lenders", hub: false }))).toEqual({ sentence: "Ready for lenders. The lender hub is not on this plan.", actions: [] });
  });

  test("Lenders, Submitted", () =>
    expect(said(f({ phase: "lenders", open: ["Harbor", "Pinecrest", "Bayview"], sent: { names: ["Harbor", "Pinecrest", "Bayview"], firstOn: "2026-11-03" } }))).toEqual({
      sentence: "With 3 lenders. Record an answer next.",
      actions: ["lenders: Record an answer"],
    }));

  test("an offer recorded but not on the client's link: publish it next, in Lenders or Offers", () => {
    for (const phase of ["lenders", "offers"] as const)
      expect(said(f({ phase, open: ["Harbor"], offers: [offer("Harbor", { published: false })] }))).toEqual({
        sentence: "One offer recorded. Publish it to Dana next.",
        actions: ["offers: Open the offers"],
      });
  });

  test("Offers, published, none chosen: call or email the client", () => {
    expect(said(f({ phase: "offers", offers: [offer("Harbor"), offer("Pinecrest"), offer("Bayview", { published: false, waitingItems: 3 })] }))).toEqual({
      sentence: "Two offers in. Dana chooses next.",
      actions: ["call: Call Dana · (407) 555-0186", "email: Email Dana"],
    });
    // no phone, no email: no button that cannot work
    expect(said(f({ phase: "offers", phone: null, hasEmail: false, offers: [offer("Harbor")] }))).toEqual({ sentence: "One offer in. Dana chooses next.", actions: [] });
    // an offer the client turned down, or one off the link, is not "in"
    expect(said(f({ phase: "offers", offers: [offer("Harbor", { choice: "declined" }), offer("Pinecrest", { offLink: true }), offer("Bayview")] })).sentence).toBe(
      "One offer in. Dana chooses next.",
    );
  });

  test("Offers, stips open, nothing published", () =>
    expect(said(f({ phase: "offers", offers: [offer("Bayview", { published: false, waitingItems: 3 })] }))).toEqual({
      sentence: "Bayview needs 3 items. Dana uploads next.",
      actions: ["lenders: Ask Dana"],
    }));

  test("the client chose: Mark funded at the marking stage, else move to Closing", () => {
    expect(said(f({ phase: "funded", status: "closing", chosen: "Harbor", mark: "form" }))).toEqual({
      sentence: "Dana chose Harbor. Mark funded when the money lands.",
      actions: ["mark_funded: Mark funded"],
    });
    expect(said(f({ phase: "offers", status: "closing", chosen: "Harbor", mark: "hidden" }))).toEqual({
      sentence: "Dana chose Harbor. Move the file to Closing next.",
      actions: ["move: Move stage"],
    });
  });

  test("Closing with no conditions open, and Closing still waiting for the client's pick", () => {
    expect(said(f({ phase: "funded", mark: "form" }))).toEqual({ sentence: "Closing. Mark funded when the money lands.", actions: ["mark_funded: Mark funded"] });
    expect(said(f({ phase: "funded", mark: "waiting" }))).toEqual({ sentence: "Closing. Mark funded opens once Dana picks an offer.", actions: [] });
  });

  // F2-A (spec §5.3): the fee's state and its next step after Mark funded, for a money-grant holder only (G8: the page passes no fee to anyone else)
  test("Funded: the fee's state and next step, for money-grant holders only", () => {
    const funded = (over: Partial<FeeFigures>, facts: Partial<HeadlineFacts> = {}) =>
      said(f({ phase: "funded", status: "funded", fundedOn: "2026-11-23", fee: { ...FEE, ...over }, ...facts }));
    const billed = { status: "invoiced", invoiced_on: "2026-11-23" };
    const late = { days: 3, so_far_cents: 7500 };
    expect(funded({})).toEqual({ sentence: "Funded Nov 23, 2026. Bill the $6,000 fee in your invoicing tool next: due Nov 25, 2026.", actions: ["record_bill: Record the bill you sent"] });
    expect(funded({ late })).toEqual({ sentence: "The $6,000 fee is 3 business days late. Bill it in your invoicing tool next.", actions: ["record_bill: Record the bill you sent"] });
    expect(funded(billed)).toEqual({ sentence: "Fee billed Nov 23, 2026: $6,000 due Nov 25, 2026.", actions: ["mark_paid: Mark paid"] });
    expect(funded({ ...billed, late })).toEqual({
      sentence: "The $6,000 fee is 3 business days late. Add the late fee or call Dana.", actions: ["add_late_fee: Add the late fee", "call: Call Dana · (407) 555-0186"],
    });
    expect(funded({ ...billed, late, late_fee_cents: 7500 })).toEqual({ sentence: "The $6,000 fee is 3 business days late. Call Dana to collect it.", actions: ["call: Call Dana · (407) 555-0186"] });
    expect(funded({ ...billed, late }, { phone: null })).toEqual({ sentence: "The $6,000 fee is 3 business days late. Add the late fee next.", actions: ["add_late_fee: Add the late fee"] });
    expect(funded({ ...billed, late, late_fee_cents: 7500 }, { phone: null })).toEqual({ sentence: "The $6,000 fee is 3 business days late. Mark paid when it arrives.", actions: ["mark_paid: Mark paid"] });
    expect(funded({ ...billed, late, late_fee_cents: 7500, paid_cents: 300_000, paid_on: "2026-12-01" })).toEqual({
      sentence: "Part paid: $3,075 of $6,075 still owed. Mark paid when the rest arrives.", actions: ["mark_paid: Mark paid"],
    });
    // the fee itself paid on Nov 27, its late fee still owed: the late count stopped, so the file is no longer called late
    expect(funded({ ...billed, late: { days: 1, so_far_cents: 2500 }, late_fee_cents: 2500, paid_cents: 600_000, paid_on: "2026-11-27", late_stops_on: "2026-11-27" })).toEqual({
      sentence: "Part paid: $25 of $6,025 still owed. Mark paid when the rest arrives.", actions: ["mark_paid: Mark paid"],
    });
    expect(funded({ ...billed, status: "paid", paid_cents: 600_000, paid_on: "2026-12-01", late: null })).toEqual({ sentence: "Funded Nov 23, 2026. Fee paid Dec 1, 2026.", actions: [] });
    // an older consent names no due date
    expect(funded({ due_on: null })).toEqual({ sentence: "Funded Nov 23, 2026. Bill the $6,000 fee in your invoicing tool next.", actions: ["record_bill: Record the bill you sent"] });
    expect(funded({ ...billed, due_on: null })).toEqual({ sentence: "Fee billed Nov 23, 2026: $6,000 owed.", actions: ["mark_paid: Mark paid"] });
    // a void line, or no money grant: none of the fee words
    expect(funded({ status: "void", late: null })).toEqual({ sentence: "Funded Nov 23, 2026.", actions: [] });
    expect(said(f({ phase: "funded", status: "funded", fundedOn: "2026-11-23", fee: null }))).toEqual({ sentence: "Funded Nov 23, 2026.", actions: [] });
  });

  // F2-F (spec §10.3): a funded file's renewal step, once no fee step waits (renewals.ts words it); a renewal deal's first sentence names the
  // funding it renews
  test("F2-F: the renewal's next step on a funded file, and a renewal deal's Apply sentence", () => {
    const renewal = { next: "Email Dana about a renewal next.", action: { key: "renewal" as const, label: "Email Dana about a renewal" } };
    const funded = (over: Partial<HeadlineFacts>) => said(f({ phase: "funded", status: "funded", fundedOn: "2026-11-23", fee: null, renewal, ...over }));
    expect(funded({})).toEqual({ sentence: "Funded Nov 23, 2026. Email Dana about a renewal next.", actions: ["renewal: Email Dana about a renewal"] });
    // a fee step waiting comes first, alone; once the fee is paid, the renewal follows it
    expect(funded({ fee: FEE })).toEqual({ sentence: "Funded Nov 23, 2026. Bill the $6,000 fee in your invoicing tool next: due Nov 25, 2026.", actions: ["record_bill: Record the bill you sent"] });
    expect(funded({ fee: { ...FEE, status: "paid", paid_cents: 600_000, paid_on: "2026-12-01", late: null } })).toEqual({
      sentence: "Funded Nov 23, 2026. Fee paid Dec 1, 2026. Email Dana about a renewal next.", actions: ["renewal: Email Dana about a renewal"],
    });
    expect(funded({ renewal: null })).toEqual({ sentence: "Funded Nov 23, 2026.", actions: [] });
    // fix round 1 (M8): outside HQ's 30 days the check day, with no action
    expect(funded({ renewal: { next: "Renewal check Mar 4, 2027.", action: null } })).toEqual({ sentence: "Funded Nov 23, 2026. Renewal check Mar 4, 2027.", actions: [] });
    const apply = (renewalOf: HeadlineFacts["renewalOf"]) => said(f({ phase: "apply", stageName: "New Application", renewalOf }));
    expect(apply({ fundedOn: "2026-11-23", lender: "Harbor" })).toEqual({ sentence: "Renewal of the Nov 23, 2026 funding with Harbor. Send the application next.", actions: ["application: Send the application"] });
    expect(apply({ fundedOn: null, lender: null }).sentence).toBe("Renewal of an earlier funding. Send the application next.");
    for (const words of [funded({}).sentence, apply({ fundedOn: "2026-11-23", lender: "Harbor" }).sentence]) expect(claimProblems(words), words).toEqual([]);
  });

  test("Lost", () => expect(said(f({ phase: null, status: "lost", stageName: "Changed Mind" }))).toEqual({ sentence: "Closed: Changed Mind.", actions: [] }));

  test("no contact: the client, never an empty name", () => {
    expect(said(f({ phase: "apply", first: "" })).sentence).toBe("Application started. The client signs next.");
    // F2-H fix round 1 (EN933, 2): once the application's email was approved, the headline says so and offers Send again
    expect(said(f({ phase: "apply", emailedOn: "2026-11-17" }))).toEqual({ sentence: "Application emailed Nov 17, 2026. Dana signs next.", actions: ["application: Send again"] });
    expect(said(f({ phase: "offers", first: "", offers: [offer("Harbor")] })).actions).toEqual(["call: Call the client · (407) 555-0186", "email: Email the client"]);
  });
});

describe("the facts line, from records only", () => {
  test("the ask, the most cash so far and an offer waiting on items", () =>
    expect(
      factsText(
        headline(
          f({
            phase: "offers",
            offers: [offer("Harbor", { netCents: 5_880_000 }), offer("Pinecrest", { netCents: 4_900_000 }), offer("Bayview", { netCents: 5_497_500, published: false, waitingItems: 3 })],
          }),
        ).facts,
      ),
    ).toBe("Brightline Plumbing LLC asked for $60,000. The most cash so far is $58,800 from Harbor. Bayview's offer waits on 3 items from Dana."));

  test("drops each part with no data", () => {
    expect(factsText(headline(f({ amountCents: null })).facts)).toBe("");
    expect(factsText(headline(f({ offers: [offer("Harbor", { netCents: null })] })).facts)).toBe("Brightline Plumbing LLC asked for $60,000.");
    // an unpublished offer's net is not "so far" for the client; cents are kept when there are any
    expect(factsText(headline(f({ amountCents: 1_234_567, offers: [offer("Harbor", { netCents: 900_000, published: false })] })).facts)).toBe(
      "Brightline Plumbing LLC asked for $12,345.67.",
    );
  });

  test("the amounts are the strong parts", () => {
    const strong = headline(f({ offers: [offer("Harbor", { netCents: 5_880_000 })] })).facts.flat().filter((p) => p.strong).map((p) => p.text);
    expect(strong).toEqual(["$60,000", "$58,800 from Harbor"]);
  });
});

describe("each phase's line on the route and folded", () => {
  test("lines from today's records", () => {
    const lines = phaseLines(
      f({
        signedOn: "2026-10-30",
        grants: [{ label: "Application authorization", on: "2026-10-30" }, { label: "Sharing with lenders", on: "2026-10-29" }],
        documents: { received: 0, items: [{ title: "Bank statements", accepted: true }, { title: "ID", accepted: true }, { title: "Articles", accepted: true }] },
        numbers: { typed: 4, total: 6 },
        sent: { names: ["Harbor", "Pinecrest", "Bayview"], firstOn: "2026-11-03" },
        offers: [offer("Harbor"), offer("Pinecrest"), offer("Bayview", { published: false })],
      }),
    );
    expect(lines.apply).toMatchObject({ stop: "Signed Oct 30, 2026", folded: "Dana gave application authorization and sharing with lenders, the latest on Oct 30, 2026." });
    expect(lines.documents).toMatchObject({ stop: "3 of 3 accepted", folded: "3 of 3 accepted: Bank statements, ID, Articles." });
    expect(lines.review).toMatchObject({ stop: "4 of 6 numbers typed", folded: "4 of 6 statement numbers typed." });
    expect(lines.lenders).toMatchObject({ stop: "Sent to 3 · Nov 3, 2026", folded: "Sent to Harbor, Pinecrest and Bayview." });
    expect(lines.offers).toMatchObject({ stop: "2 on Dana's link · 1 waiting", folded: "3 offers recorded, 2 on Dana's link." });
    expect(lines.funded).toMatchObject({ stop: "After Dana's pick and closing", folded: "Opens when Dana picks an offer: the lender's funding confirmation, then Mark funded." });
  });

  test("lines with nothing on record yet", () => {
    const lines = phaseLines(f({ numbers: null }));
    expect(lines.apply).toMatchObject({ stop: "Not signed yet", folded: "Nothing signed on the link yet." });
    expect(lines.documents).toMatchObject({ stop: "Not asked yet", folded: "No documents asked yet." });
    expect(lines.review).toMatchObject({ stop: "Readiness checklist", folded: "The readiness checklist." });
    expect(lines.lenders).toMatchObject({ stop: "Not sent yet", folded: "Nothing sent yet." });
    expect(lines.offers).toMatchObject({ stop: "None yet", folded: "No offers yet." });
  });

  test("a fit but nothing sent; a choice; a funded file", () => {
    expect(phaseLines(f({ fits: ["Harbor", "Pinecrest"] })).lenders).toMatchObject({ stop: "2 fit", folded: "2 lenders fit; nothing sent yet." });
    expect(phaseLines(f({ chosen: "Harbor", offers: [offer("Harbor", { choice: "accepted" })] })).offers.stop).toBe("Dana chose Harbor");
    expect(phaseLines(f({ fundedOn: "2026-11-20" })).funded).toMatchObject({ stop: "Funded Nov 20, 2026", folded: "Funded Nov 20, 2026." });
  });

  test("an ahead phase says when it opens", () => {
    const lines = phaseLines(base);
    expect(PHASES.map((p) => lines[p].opens)).toEqual([
      null,
      "Opens when the application is signed.",
      "Opens when the documents are in.",
      "Opens when the file is reviewed.",
      "Opens when a lender answers with an offer.",
      "Opens when Dana picks an offer: the lender's funding confirmation, then Mark funded.",
    ]);
  });
});

// ---------------------------------------------------------------- fix round 1 (EN654)

describe("fix round 1: the rows and lines the review asked for", () => {
  test("I2: every lender that had the file declined and none fits: find more lenders", () => {
    expect(said(f({ phase: "lenders", sent: { names: ["Harbor", "Pinecrest"], firstOn: "2026-11-03" }, declined: ["Harbor", "Pinecrest"] }))).toEqual({
      sentence: "2 lenders declined. Find more lenders next.",
      actions: ["programs: See the programs to join"],
    });
    expect(said(f({ phase: "offers", sent: { names: ["Harbor"], firstOn: "2026-11-03" }, declined: ["Harbor"] })).sentence).toBe("1 lender declined. Find more lenders next.");
    // a lender that still fits comes first
    expect(said(f({ phase: "lenders", declined: ["Harbor"], fits: ["Pinecrest"] })).sentence).toBe("1 lender fits. Send the file next.");
  });

  test("m2: the client turned down every offer in hand: find the next lender", () => {
    expect(said(f({ phase: "offers", open: ["Harbor"], offers: [offer("Harbor", { choice: "declined" })] }))).toEqual({
      sentence: "Dana turned down Harbor's offer. Find the next lender.",
      actions: ["lenders: See who fits"],
    });
    expect(said(f({ phase: "offers", open: ["Harbor"], offers: [offer("Harbor", { choice: "declined" }), offer("Bayview", { choice: "declined" })] })).sentence).toBe(
      "Dana turned down 2 offers. Find the next lender.",
    );
  });

  test("m3: an ask of $0 is no fact", () => expect(factsText(headline(f({ amountCents: 0 })).facts)).toBe(""));

  test("m4: the folded Documents line names what is accepted and what is to come", () => {
    const items = [{ title: "Bank statements", accepted: true }, { title: "ID", accepted: false }, { title: "Lease", accepted: false }];
    expect(phaseLines(f({ documents: { received: 0, items } })).documents.folded).toBe("1 of 3 accepted (Bank statements); ID and Lease to come.");
    expect(phaseLines(f({ documents: { received: 0, items: items.map((i) => ({ ...i, accepted: false })) } })).documents.folded).toBe(
      "0 of 3 accepted; Bank statements, ID and Lease to come.",
    );
  });

  test("m5: a lost file's Funded phase says it closed before funding", () => {
    expect(phaseLines(f({ phase: null, status: "lost", stageName: "Changed Mind" })).funded).toMatchObject({ folded: "Closed before funding.", opens: null });
  });

  test("a stop passed without its record says so", () => {
    const lines = phaseLines(f({ documents: docs(3, 1, 0), numbers: { typed: 2, total: 6 } }));
    expect(PHASES.map((p) => lines[p].passed)).toEqual([
      "Passed without a signed application",
      "Passed with 1 of 3 accepted",
      "Passed with 2 of 6 numbers typed",
      "Passed with nothing sent",
      "Passed with no offer on the link",
      null,
    ]);
    expect(phaseLines(f({ numbers: null })).review.passed).toBe("Passed before the checklist was ready");
    expect(phaseLines(f({})).documents.passed).toBe("Passed with nothing asked");
  });

  test("the most cash: the largest net among the offers in the client's hand", () => {
    expect(mostCash(f({ offers: [offer("Harbor", { netCents: 5_880_000 }), offer("Bayview", { netCents: 6_000_000, published: false }), offer("Pine", { netCents: 4_900_000 })] }))).toMatchObject({
      lender: "Harbor",
      netCents: 5_880_000,
    });
    expect(mostCash(f({ offers: [offer("Harbor", { netCents: 5_880_000, choice: "declined" })] }))).toBeNull();
  });
});

// EN654 (d): the contact line reads the consent the send gate reads (a text needs the contact's text consent in force)
// F1-6b (§17.1's table): the rows that need the reader, the Missing band and the conditions to fund
describe("F1-6b: the rows on the new data", () => {
  const reader = { unread: 0, toCheck: 6, toType: 0, confirmed: 0, proposed: true, flags: 0 };
  test("statements not read: read them next, in Documents and Review, for a person who can read them", () => {
    for (const phase of ["documents", "review"] as const)
      expect(said(f({ phase, documents: docs(5, 1, 1), statements: { ...reader, unread: 2, proposed: false, toCheck: 0 } }))).toEqual({
        sentence: "Statements are in. Read them next.",
        actions: ["review: Read statements"],
      });
    // before Documents and past Review the file's own row wins (mutant H1)
    expect(said(f({ phase: "apply", statements: { ...reader, unread: 2, proposed: false, toCheck: 0 } })).sentence).toBe("Application started. Dana signs next.");
    expect(said(f({ phase: "lenders", fits: ["Harbor"], statements: { ...reader, unread: 2 } })).sentence).toBe("1 lender fits. Send the file next.");
  });

  test("Review, numbers proposed: confirm the ones not yet confirmed", () => {
    expect(said(f({ phase: "review", statements: reader }))).toEqual({ sentence: "Statements read. Confirm 6 numbers next.", actions: ["review: Review the numbers"] });
    expect(said(f({ phase: "review", statements: { ...reader, toCheck: 1, confirmed: 5 } })).sentence).toBe("Statements read. Confirm 1 number next.");
    // fix round 1 (M4): the count is every number not confirmed; with only numbers to type left, it says type
    expect(said(f({ phase: "review", statements: { ...reader, toCheck: 3, toType: 1, confirmed: 3 } })).sentence).toBe("Statements read. Confirm 3 numbers next.");
    expect(said(f({ phase: "review", statements: { ...reader, toCheck: 2, toType: 2, confirmed: 4 } }))).toEqual({
      sentence: "Statements read. Type 2 numbers next.",
      actions: ["review: Review the numbers"],
    });
    expect(said(f({ phase: "review", statements: { ...reader, toCheck: 0, confirmed: 6 } }))).toEqual({
      sentence: "The statement numbers are in. Find the lenders next.",
      actions: ["lenders: See who fits"],
    });
  });

  test("the client chose, with closing conditions open: clear them next", () => {
    expect(said(f({ phase: "funded", status: "closing", chosen: "Harbor", mark: "form", conditions: 2 }))).toEqual({
      sentence: "Dana chose Harbor. Clear 2 closing conditions next.",
      actions: ["missing: Ask Dana"],
    });
    expect(said(f({ phase: "offers", status: "closing", chosen: "Harbor", conditions: 1 })).sentence).toBe("Dana chose Harbor. Clear 1 closing condition next.");
  });

  test("Review's line on the route: the numbers to check, then how many are confirmed", () => {
    expect(phaseLines(f({ statements: { ...reader, toCheck: 2, confirmed: 4 } })).review).toMatchObject({
      stop: "2 numbers to check",
      folded: "4 of 6 numbers confirmed from the statements.",
      passed: "Passed with 4 of 6 numbers confirmed",
    });
    expect(phaseLines(f({ statements: { ...reader, toCheck: 0, confirmed: 6 } })).review.stop).toBe("6 of 6 confirmed");
    expect(phaseLines(f({ statements: { ...reader, unread: 3, proposed: false, toCheck: 0 } })).review.stop).toBe("Statements not read yet");
  });

  test("the facts line names the lowest cost per $1 among the offers in hand", () => {
    const offers = [offer("Harbor", { netCents: 5_880_000, costPerDollar: 0.34 }), offer("Pinecrest", { netCents: 4_900_000, costPerDollar: 0.18 }), offer("Bayview", { published: false, costPerDollar: 0.05 })];
    expect(factsText(headline(f({ phase: "offers", offers })).facts)).toBe(
      "Brightline Plumbing LLC asked for $60,000. The most cash so far is $58,800 from Harbor; the lowest cost is Pinecrest.",
    );
    // one offer in hand: no "lowest" to speak of; none with a cost: no clause
    expect(factsText(headline(f({ phase: "offers", offers: [offers[0]!] })).facts)).toBe("Brightline Plumbing LLC asked for $60,000. The most cash so far is $58,800 from Harbor.");
    expect(factsText(headline(f({ phase: "offers", offers: offers.map((o) => ({ ...o, costPerDollar: null })) })).facts)).toBe(
      "Brightline Plumbing LLC asked for $60,000. The most cash so far is $58,800 from Harbor.",
    );
  });
});

describe("the contact line", () => {
  test("text consent in force, none, and no contact", () => {
    expect(consentLine({ first: "Dana", hasContact: true, textsSince: "2026-10-30" })).toBe("Status updates may also go by text: Dana agreed on Oct 30, 2026.");
    expect(consentLine({ first: "Dana", hasContact: true, textsSince: null })).toBe("Funding updates go by email or a call. Dana has not agreed to texts.");
    expect(consentLine({ first: "", hasContact: true, textsSince: null })).toBe("Funding updates go by email or a call. The client has not agreed to texts.");
    expect(consentLine({ first: "", hasContact: false, textsSince: null })).toBe("No contact on this deal yet.");
  });
});

test("every sentence, fact, action and line passes the claims check", () => {
  const cases: HeadlineFacts[] = [
    f({ phase: "apply" }),
    f({}),
    f({ documents: docs(3, 0, 3) }),
    f({ phase: "review" }),
    f({ phase: "review", numbers: null }),
    f({ phase: "lenders", fits: ["Harbor"] }),
    f({ phase: "lenders", hub: false }),
    f({ phase: "lenders", open: ["Harbor"] }),
    f({ phase: "offers", offers: [offer("Harbor", { netCents: 100 }), offer("Bayview", { published: false, waitingItems: 2 })] }),
    f({ phase: "funded", chosen: "Harbor", mark: "form" }),
    f({ phase: "funded", mark: "waiting" }),
    f({ phase: "funded", status: "funded", fundedOn: "2026-11-20", fee: FEE }),
    f({ phase: "funded", status: "funded", fundedOn: "2026-11-20", fee: { ...FEE, status: "invoiced", invoiced_on: "2026-11-23", late: { days: 3, so_far_cents: 7500 } } }),
    f({ phase: "funded", status: "funded", fundedOn: "2026-11-20", fee: { ...FEE, status: "invoiced", invoiced_on: "2026-11-23", paid_cents: 100 } }),
    f({ phase: "funded", status: "funded", fundedOn: "2026-11-20", fee: { ...FEE, status: "paid", paid_on: "2026-12-01", late: null } }),
    f({ phase: null, status: "lost", stageName: "Not Qualified" }),
    f({ phase: "lenders", sent: { names: ["Harbor"], firstOn: "2026-11-03" }, declined: ["Harbor"] }),
    f({ phase: "offers", open: ["Harbor"], offers: [offer("Harbor", { choice: "declined" })] }),
    f({ phase: "documents", statements: { unread: 2, toCheck: 0, toType: 0, confirmed: 0, proposed: false, flags: 0 } }),
    f({ phase: "review", statements: { unread: 0, toCheck: 3, toType: 0, confirmed: 3, proposed: true, flags: 1 } }),
    f({ phase: "review", statements: { unread: 0, toCheck: 2, toType: 2, confirmed: 4, proposed: true, flags: 0 } }),
    f({ phase: "funded", chosen: "Harbor", mark: "form", conditions: 2 }),
    f({ phase: "offers", offers: [offer("Harbor", { netCents: 100, costPerDollar: 0.3 }), offer("Pinecrest", { netCents: 90, costPerDollar: 0.2 })] }),
  ];
  for (const c of cases) {
    const h = headline(c);
    const lines = phaseLines(c);
    const all = [
      ...h.sentence, factsText(h.facts), ...h.actions.map((a) => a.label), ...PHASES.flatMap((p) => [lines[p].stop, lines[p].folded, lines[p].opens ?? "", lines[p].passed ?? ""]),
      consentLine({ first: c.first, hasContact: true, textsSince: "2026-10-30" }), consentLine({ first: c.first, hasContact: true, textsSince: null }),
    ];
    expect(all.flatMap((t) => claimProblems(t)), all.join(" | ")).toEqual([]);
  }
});

// F2-E (funding F-2 spec §8.4) and C570: the lost headline names the 120-day watch's next step and the growth card's.
describe("F2-E: the lost headline, the watch and the growth card", () => {
  const WATCH: WatchRow = {
    watch_id: 7, opportunity_id: 3, business: "Brightline Plumbing LLC", lenders: [{ id: 1, name: "Harbor" }, { id: 2, name: "Bayview" }],
    starts_on: "2026-11-30", ends_on: "2027-03-30", mid_on: "2027-01-29", mid_done_on: null, outcome: null, outcome_lender: null, outcome_on: null, fee_id: null,
  };
  const lost = (l: HeadlineFacts["lost"], over: Partial<HeadlineFacts> = {}) => f({ phase: null, status: "lost", stageName: "Changed Mind", lost: l, ...over });

  test("an open watch: until when and which lenders, and Record what you found", () => {
    expect(said(lost({ byClient: true, watch: WATCH, growth: null }))).toEqual({
      sentence: "Closed: Changed Mind (closed by the client). Watching until Mar 30, 2027 for funding from Harbor or Bayview.",
      actions: ["watch: Record what you found"],
    });
    // C570: the growth card's next step follows as the second action
    expect(said(lost({ byClient: false, watch: WATCH, growth: "email" }))).toEqual({
      sentence: "Closed: Changed Mind. Watching until Mar 30, 2027 for funding from Harbor or Bayview.",
      actions: ["watch: Record what you found", "growth: See the growth steps"],
    });
  });

  test("a watch that ended: nothing found, or funded elsewhere with the fee's next step", () => {
    expect(said(lost({ byClient: false, watch: { ...WATCH, outcome: "none", outcome_on: "2027-03-30" }, growth: null }))).toEqual({
      sentence: "Closed: Changed Mind. Watch ended Mar 30, 2027: nothing found.",
      actions: [],
    });
    const elsewhere = { ...WATCH, outcome: "funded_elsewhere" as const, outcome_lender: "Harbor", outcome_on: "2027-02-02", fee_id: 9 };
    expect(said(lost({ byClient: false, watch: elsewhere, growth: null }))).toEqual({ sentence: "Closed: Changed Mind. Funded with Harbor on Feb 2, 2027: fee line made.", actions: [] });
    // a money-grant holder sees the fee line's next step (the page passes no fee to anyone else, G8)
    expect(said(lost({ byClient: false, watch: elsewhere, growth: null }, { fee: FEE })).actions).toEqual(["record_bill: Record the bill you sent"]);
    // EN921 (I1): the fee's next step follows the watch's line, then its actions; the growth card's follows as an action only
    expect(said(lost({ byClient: false, watch: elsewhere, growth: "see" }, { fee: FEE }))).toEqual({
      sentence: "Closed: Changed Mind. Funded with Harbor on Feb 2, 2027: fee line made. Bill the $6,000 fee in your invoicing tool next: due Nov 25, 2026.",
      actions: ["record_bill: Record the bill you sent", "growth: See what lenders ask for"],
    });
    expect(said(lost({ byClient: false, watch: elsewhere, growth: "see" })).sentence).toBe(
      "Closed: Changed Mind. Funded with Harbor on Feb 2, 2027: fee line made. See what would get Brightline Plumbing LLC funded next.",
    );
  });

  test("EN921 (I1): a late watch fee and a part-paid one say their state and next step after the watch's line", () => {
    const elsewhere = { ...WATCH, outcome: "funded_elsewhere" as const, outcome_lender: "Harbor", outcome_on: "2027-02-02", fee_id: 9 };
    const billed = { ...FEE, status: "invoiced", invoiced_on: "2027-02-03", due_on: "2027-02-04" };
    expect(said(lost({ byClient: false, watch: elsewhere, growth: null }, { fee: { ...billed, late: { days: 3, so_far_cents: 7500 } } }))).toEqual({
      sentence: "Closed: Changed Mind. Funded with Harbor on Feb 2, 2027: fee line made. The $6,000 fee is 3 business days late. Add the late fee or call Dana.",
      actions: ["add_late_fee: Add the late fee", "call: Call Dana · (407) 555-0186"],
    });
    expect(said(lost({ byClient: false, watch: elsewhere, growth: "see" }, { fee: { ...billed, paid_cents: 100_000 } }))).toEqual({
      sentence: "Closed: Changed Mind. Funded with Harbor on Feb 2, 2027: fee line made. Part paid: $5,000 of $6,000 still owed. Mark paid when the rest arrives.",
      actions: ["mark_paid: Mark paid", "growth: See what lenders ask for"],
    });
    // a paid watch fee says so; with no step left the growth card's step is the sentence's last
    expect(said(lost({ byClient: false, watch: elsewhere, growth: "see" }, { fee: { ...FEE, status: "paid", paid_on: "2027-02-10", late: null } })).sentence).toBe(
      "Closed: Changed Mind. Funded with Harbor on Feb 2, 2027: fee line made. Fee paid Feb 10, 2027. See what would get Brightline Plumbing LLC funded next.",
    );
  });

  test("C570: with no open watch, the growth card's next step is the headline's", () => {
    expect(said(lost({ byClient: false, watch: null, growth: "email" }))).toEqual({
      sentence: "Closed: Changed Mind. Email Dana the growth steps next.",
      actions: ["growth: See the growth steps"],
    });
    expect(said(lost({ byClient: false, watch: null, growth: "see" }, { first: "" }))).toEqual({
      sentence: "Closed: Changed Mind. See what would get Brightline Plumbing LLC funded next.",
      actions: ["growth: See what lenders ask for"],
    });
    expect(said(lost({ byClient: false, watch: { ...WATCH, outcome: "none", outcome_on: "2027-03-30" }, growth: "email" })).sentence).toBe(
      "Closed: Changed Mind. Watch ended Mar 30, 2027: nothing found. Email Dana the growth steps next.",
    );
  });

  test("EN921 (M2): the Funded phase names a watch fee's lender and day, on the route and folded", () => {
    const elsewhere = { ...WATCH, outcome: "funded_elsewhere" as const, outcome_lender: "Harbor", outcome_on: "2027-02-02", fee_id: 9 };
    expect(phaseLines(lost({ byClient: false, watch: elsewhere, growth: null })).funded).toMatchObject({
      stop: "Funded with Harbor on Feb 2, 2027 (120-day watch)",
      folded: "Funded with Harbor on Feb 2, 2027 (120-day watch).",
    });
    expect(phaseLines(lost({ byClient: false, watch: WATCH, growth: null })).funded).toMatchObject({ stop: "Closed before funding", folded: "Closed before funding." });
  });

  test("a watch whose lenders all declined since it opened names none", () =>
    expect(said(lost({ byClient: false, watch: { ...WATCH, lenders: [] }, growth: null })).sentence).toBe("Closed: Changed Mind. Watching until Mar 30, 2027."));

  test("every string passes the claims check", () => {
    for (const growth of [null, "email", "see"] as const)
      for (const watch of [WATCH, { ...WATCH, outcome: "none" as const, outcome_on: "2027-03-30" }, null]) {
        const h = headline(lost({ byClient: true, watch, growth }));
        const all = [...h.sentence, ...h.actions.map((a) => a.label)];
        expect(all.flatMap((t) => claimProblems(t)), all.join(" | ")).toEqual([]);
      }
  });
});
