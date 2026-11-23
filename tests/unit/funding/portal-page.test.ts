import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, expect, test, vi } from "vitest";

// The /d/<token> page (Task F1-5a fix round 1, EN682 M7 (a)): it hands nothingAsked the portal's application and identity-number flags,
// so a link that asks only for those is never "Nothing to do here". Task F1-5b: which page a link gets (the file view, today's page, the
// empty link) and the footer's funding parts (C431). The link's reads are lane 1's, stood in for here. Task F1-4: an unfinished application on
// an open funding file gets the application's steps 2 to 5, with the boxes held from step 1, the notes' summary, the link's boxes and
// exactly portalDisclosure's lines for its e-records box (C448, EN724); the held boxes reach the footer's preferences everywhere (C419).
const FILE = {
  pipeline: "business_funding",
  stage: { key: "docs_needed", kind: "open" },
  stageOrder: [{ key: "docs_needed", kind: "open" }],
  status: "open",
  accepted: false,
  acceptedLender: null,
  sent: 0,
  firstSentAt: null,
  signedAt: null,
  itemsAcceptedAt: null,
  fundedOn: null,
};
const reads = vi.hoisted(() => ({
  application: false,
  signed: false,
  details: false,
  documents: [] as unknown[],
  pack: null as string | null,
  file: null as Record<string, unknown> | null,
  items: [] as unknown[],
  authorizations: [] as unknown[],
  held: [] as unknown[],
  signedRows: [] as unknown[],
  applications: [] as unknown[],
  statements: null as unknown,
  offerFees: [] as unknown[],
  offers: [] as unknown[],
  offerTerms: [] as unknown[],
  owner: null as { open: boolean; signs: boolean; applicant: string | null; business: string | null } | null,
}));
// ES-2a fix round 1 (item 1): every sign stop shows the emailed code step first, with this browser's pass (its cookie); the page reads it only
const cookie = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => (cookie.value ? { value: cookie.value } : undefined) }) }));
const identity = vi.hoisted(() => ({ calls: [] as unknown[][], state: null as Record<string, unknown> | null }));
vi.mock("@/lib/signing/identity", async (actual) => ({
  ...(await actual<typeof import("@/lib/signing/identity")>()),
  linkIdentityState: async (...args: unknown[]) => {
    identity.calls.push(args);
    return identity.state ?? { passed: false, locked: false, codeLive: false, demo: false, salt: null, triesLeft: 5, email: "dana@example.com" };
  },
}));
vi.mock("@/lib/supabase/admin", () => {
  const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: { booking_slug: "example-plumbing" }, error: null }) };
  return { createAdminSupabase: () => ({ from: () => chain }) };
});
const SUMMARY = vi.hoisted(() => ({ lenders: 1, minMonths: 6, maxMinMonths: 6, minMonthlyRevenueCents: null, minScore: null, minMaxPositions: null, excludedStates: [], excludedIndustries: [] }));
vi.mock("@/lib/funding/intake-server", () => ({ intakePage: async (slug: string) => (slug === "example-plumbing" ? { business: "Example Plumbing", summary: SUMMARY, footer: null } : null) }));
// C448 (EN724, EN728): the e-records disclosure is portal signing's own (version 3), the lines the portal's sign route records; its reads
// (the reply-to, the broker profile, the phone) are portalDisclosure's, stood in for here, so the page must not read them on its own
vi.mock("@/lib/signing/steps", async () => {
  const { portalDisclosureText } = await import("@/lib/signing/disclosure");
  return { portalDisclosure: async (_db: unknown, name: string) => ({ version: 3, lines: portalDisclosureText({ name, email: "office@example.com", phone: "(407) 555-0100" }) }) };
});
vi.mock("@/lib/sync/scoped-db", () => {
  const rows: Record<string, unknown> = { messaging_settings: { email_provider: "resend" }, connections: { status: "connected", account_ref: "someone-else@example.com" } };
  const select = (table: string) => {
    const chain = { eq: () => chain, maybeSingle: async () => ({ data: rows[table] ?? null, error: null }) };
    return chain;
  };
  return { scopedDb: () => ({ select }) };
});
vi.mock("@/lib/vault/link", () => ({
  resolveDocumentLink: async () => ({ linkId: 1, clientId: 7, contactId: 3, opportunityId: 5, business: "Example Plumbing", timeZone: "America/Chicago" }),
  linkView: async () => ({ business: "Example Plumbing", documents: reads.documents, authorizations: reads.authorizations, offers: reads.offers }),
  portalView: async () => ({
    source: "online_application",
    application: { asked: reads.application, signed: reads.signed, answers: { legal_name: "Brightline Plumbing LLC" } },
    details: { asked: reads.details, done: false, onFile: { ssn: false, itin: false, dob: false, ein: false } },
    footer: null,
    heldBoxes: reads.held,
    pack: reads.pack,
    consents: { emailMarketing: { status: "granted", since: "2026-10-30T16:00:00Z" }, texts: null },
    specialist: { name: "Maya Castillo", phone: "+12125550139", email: null, hours: [] },
    logoUrl: null,
    privacyUrl: "https://example.com/privacy",
    file: reads.file,
    items: reads.items,
    signed: reads.signedRows,
    applications: reads.applications,
    statements: reads.statements,
    offerFees: reads.offerFees,
    offerTerms: reads.offerTerms,
    owner: reads.owner,
  }),
}));
// Task F1-10, C460: step 5 shows the application's own words, which the sign route composes the same way (lane 1's composeApplication)
const DOCUMENT = vi.hoisted(() => ["Business funding application", "Legal name: Brightline Plumbing LLC", "Sam Partner: 30%", "SSN: on file, ending 4321"]);
const OWNER_DOCUMENT = vi.hoisted(() => ["Business funding application", "Sam Partner: 30%", "SSN: on file, ending 8765", "Signature of Sam Partner"]);
// Task F1-8 (C472): shownHash stood in for by its inputs, so the test sees exactly which lines the page hashed
vi.mock("@/lib/funding/application-server", () => ({
  // F2-C2: an owner's link composes that owner's own copy (the signer, its contact)
  composeApplication: async (_db: unknown, opportunityId: number, _business: string, signer?: number) => ({ text: opportunityId === 5 ? (signer === 3 ? OWNER_DOCUMENT : DOCUMENT) : [] }),
  shownHash: (document: string[], disclosure: string[]) => `hash of ${JSON.stringify([document, disclosure])}`,
}));

import DocumentLinkPage from "@/app/(public)/d/[token]/page";
import { BusinessBar } from "@/components/booking/business-bar";
import { ApplicationSteps } from "@/components/funding/apply/application-steps";
import { OwnerDone, OwnerSteps } from "@/components/funding/apply/owner-steps";
import { heldGroups } from "@/components/funding/apply/steps";
import { DocumentItem, LinkPage } from "@/components/funding/link-page";
import { WhatYouSigned } from "@/components/funding/portal-file";
import { PortalCodeStep } from "@/components/funding/portal-code-step";
import { CERTIFICATION } from "@/lib/funding/application-pdf";
import { portalDisclosureText } from "@/lib/signing/disclosure";

function find(node: ReactNode, type: unknown): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) return node.map((child) => find(child, type)).find(Boolean);
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  return node.type === type ? node : find(node.props.children as ReactNode, type);
}
const render = async (query: Record<string, string> = {}) =>
  (await DocumentLinkPage({ params: Promise.resolve({ token: "t".repeat(43) }), searchParams: Promise.resolve(query) } as never)) as ReactNode;
const linkPage = async () => find(await render(), LinkPage)?.props;
const empty = async () => (await linkPage())?.empty;
const NEEDED = { requestId: 1, title: "Bank statements", status: "needed", reason: null, plainText: false };

beforeEach(() => {
  reads.application = false;
  reads.signed = false;
  reads.details = false;
  reads.documents = [];
  reads.pack = null;
  reads.file = null;
  reads.items = [];
  reads.authorizations = [];
  reads.held = [];
  reads.signedRows = [];
  reads.applications = [];
  reads.statements = null;
  reads.offerFees = [];
  reads.offers = [];
  reads.offerTerms = [];
  reads.owner = null;
});

test("a link with no request, no offer, no application step and no identity numbers asks nothing", async () => expect(await empty()).toBe(true));

test("a link that asks only for the application, or only for the identity numbers, is not empty", async () => {
  reads.application = true;
  expect(await empty()).toBe(false);
  reads.application = false;
  reads.details = true;
  expect(await empty()).toBe(false);
});

test("a funding file on a funding pipeline gets the file view, under the business's own bar", async () => {
  reads.pack = "funding";
  reads.file = FILE;
  reads.documents = [NEEDED];
  const tree = await render();
  const props = find(tree, LinkPage)?.props;
  expect(props?.file).toBeTruthy();
  expect(find(tree, BusinessBar)?.props).toMatchObject({ business: "Example Plumbing", phone: "+12125550139", logoUrl: null });
  // a signed application shows the file view too
  reads.application = true;
  reads.signed = true;
  expect((await linkPage())?.file).toBeTruthy();
});

const HELD = [
  { channel: "email", purpose: "marketing", since: "2026-11-08T10:00:00Z" },
  { channel: "sms", purpose: "transactional", since: "2026-11-08T10:00:00Z" },
];
const BOX = (requestId: number, kind: string) => ({ requestId, kind, title: kind, body: "Text", scope: { details: [], figures: [] }, done: false });

test("Task F1-4: an unfinished application on an open funding file gets its steps 2 to 5, never today's page or the file view", async () => {
  reads.pack = "funding";
  reads.file = FILE;
  reads.documents = [NEEDED];
  reads.application = true;
  reads.details = true;
  reads.held = HELD;
  reads.authorizations = [BOX(4, "data_sharing"), BOX(5, "credit_pull"), BOX(6, "texts")];
  const tree = await render();
  expect(find(tree, LinkPage)).toBeUndefined();
  const steps = find(tree, ApplicationSteps)?.props;
  expect(steps).toMatchObject({
    business: "Example Plumbing",
    startAt: 2,
    summary: SUMMARY,
    held: heldGroups(HELD as never),
    documents: [NEEDED],
    details: { asked: true, done: false },
    footer: { preferences: { emailMarketing: "granted", texts: null }, canClose: true, privacyUrl: "https://example.com/privacy" },
  });
  // the boxes signed with the application (§12): data sharing, the soft credit check and the fee; another kind is not one of them
  expect((steps?.boxes as { requestId: number }[]).map((b) => b.requestId)).toEqual([4, 5]);
  // C448 (EN724): exactly portalDisclosure's lines (the ones the portal's sign route records), for the business the signer's link names
  expect(steps?.disclosure).toEqual(portalDisclosureText({ name: "Example Plumbing", email: "office@example.com", phone: "(407) 555-0100" }));
  // C460: the application's own words for the link's deal, as the sign route composes them, and the certification to show by the signature
  expect(steps?.document).toEqual(DOCUMENT);
  expect(steps?.certification).toBe(CERTIFICATION);
  // Task F1-8 (C472): the hash posted with Sign and send is of the very lines step 5 renders, the document's and the disclosure's
  expect(steps?.shown).toBe(`hash of ${JSON.stringify([steps?.document, steps?.disclosure])}`);
});

// Task F1-8 (C470): the file view's closing line says the months read and the day confirmed, from portal.statements, in the client's zone
test("C470: the file view's closing line from portal.statements; none with nothing read", async () => {
  reads.pack = "funding";
  reads.file = FILE;
  reads.documents = [NEEDED];
  reads.statements = { months: ["2026-08", "2026-09", "2026-10"], firstMonth: "2026-08", lastMonth: "2026-10", confirmedAt: "2026-11-03T03:00:00Z" };
  expect(((await linkPage())?.file as { statements: string | null }).statements).toBe(
    "We read your bank statements for August to October; our team confirmed the figures on Nov 2.",
  );
  reads.statements = null;
  expect(((await linkPage())?.file as { statements: string | null }).statements).toBeNull();
});

// Task F1-11 part B, C477 (release condition): the page joins each offer's fee to its card by offer id, in the client's zone, on both the
// file view and today's page
test("C477: each offer's fee line reaches the cards by offer id", async () => {
  reads.pack = "funding";
  reads.offerFees = [
    { offerId: 4, amountCents: 6_000_000, billed: true, terms: { cents: null, bp: 300, basis: "funded_amount", agreedAt: "2026-10-31T03:30:00Z" } },
    { offerId: 9, amountCents: 5_000_000, billed: false, reason: "sba" },
  ];
  const fees = {
    4: "Our fee, as you agreed on Oct 30, 2026: 3% of the amount funded, about $1,800 if $60,000 is funded, billed after your funds arrive.",
    9: "No fee from us on this offer: it is SBA financing.",
  };
  reads.file = FILE;
  reads.documents = [NEEDED];
  expect((await linkPage())?.fees).toEqual(fees);
  reads.file = null;
  expect((await linkPage())?.fees).toEqual(fees);
  reads.offerFees = [];
  expect((await linkPage())?.fees).toEqual({});
});

// Task F1-10, C440 (release condition) and C441: What you signed from the view's records: a permission that stopped says when, by
// authorization_in_force's rule (the view's stopped_at), never as in force; each application signed, with View on the exact text kept
test("C440, C441: What you signed: granted, revoked, revoked then granted again; the application with its kept text", async () => {
  reads.pack = "funding";
  reads.file = { ...FILE, signedAt: "2026-10-30T16:00:00Z" };
  reads.documents = [NEEDED];
  reads.authorizations = [{ ...BOX(4, "data_sharing"), title: "Share my application", done: true }, { ...BOX(5, "credit_pull"), title: "A soft credit check on me", done: true }];
  reads.applications = [{ requestId: 9, signedAt: "2026-10-30T16:00:00Z", text: ["Business funding application", "Legal name: Brightline Plumbing LLC"] }];
  reads.signedRows = [
    { requestId: 4, agreedAt: "2026-10-30T16:00:00Z", version: 3, stoppedAt: "2026-11-02T16:00:00Z" }, // revoked
    { requestId: 5, agreedAt: "2026-10-30T16:00:00Z", version: 1, stoppedAt: null }, // granted
    { requestId: 4, agreedAt: "2026-11-05T16:00:00Z", version: 3, stoppedAt: null }, // granted again
  ];
  const signed = ((await linkPage())?.file as { signed: ReactElement<{ cards: { title: string; date: string; stopped: string | null; text: unknown }[] }> }).signed;
  expect(signed.type).toBe(WhatYouSigned);
  expect(signed.props.cards.map((c) => [c.title, c.date, c.stopped])).toEqual([
    ["Application", "Oct 30, 2026", null],
    ["Share my application", "Oct 30, 2026", "Stopped on Nov 2, 2026"],
    ["A soft credit check on me", "Oct 30, 2026", null],
    ["Share my application", "Nov 5, 2026", null],
  ]);
  expect(signed.props.cards[0]!.text).toEqual({ body: "Business funding application\nLegal name: Brightline Plumbing LLC", version: null, scope: null });
});

test("Task F1-4: a closed file with an unfinished application shows the file view's closed file, not steps it can no longer save", async () => {
  reads.pack = "funding";
  reads.documents = [NEEDED];
  reads.application = true;
  reads.file = { ...FILE, status: "lost", stage: { key: "changed_mind", kind: "lost" } };
  const tree = await render();
  expect(find(tree, ApplicationSteps)).toBeUndefined();
  expect(find(tree, LinkPage)?.props.file).toMatchObject({ lost: true });
});

test("C419: the boxes held from step 1 reach the footer's preferences on every funding page", async () => {
  reads.pack = "funding";
  reads.file = FILE;
  reads.documents = [NEEDED];
  reads.held = HELD;
  expect((await linkPage())?.held).toEqual(heldGroups(HELD as never));
});

test("the empty link stays F1-5a's page, and a file on a pipeline the route does not draw keeps today's page", async () => {
  reads.pack = "funding";
  reads.file = FILE;
  expect(await linkPage()).toMatchObject({ empty: true });
  expect((await linkPage())?.file ?? null).toBeNull();
  reads.documents = [NEEDED];
  reads.file = { ...FILE, pipeline: "sales" };
  expect((await linkPage())?.file ?? null).toBeNull();
});

test("C431: only a funding link asks the funding question and offers Close my file; the privacy link shows on every link", async () => {
  reads.documents = [NEEDED];
  reads.file = FILE;
  reads.pack = "credit-repair";
  expect(await linkPage()).toMatchObject({ preferences: false, canClose: false, privacyUrl: "https://example.com/privacy" });
  expect((await linkPage())?.file ?? null).toBeNull();
  reads.pack = "funding";
  expect(await linkPage()).toMatchObject({ preferences: { emailMarketing: "granted", texts: null }, canClose: true, privacyUrl: "https://example.com/privacy" });
});

test("C431: Close my file only while the deal is open", async () => {
  reads.pack = "funding";
  reads.documents = [NEEDED];
  for (const status of ["won", "lost"]) {
    reads.file = { ...FILE, status };
    expect((await linkPage())?.canClose, status).toBe(false);
  }
  reads.file = null; // the deal is no longer the link contact's
  expect((await linkPage())?.canClose).toBe(false);
});

// fix round 1 (EN696, M2): once funded, no lender decides anything more: a lender's item is neither asked nor counted; Trifecta's stays
test("a funded file asks no lender's item: Still needed and the closing count keep Trifecta's only", async () => {
  const STIP = { requestId: 2, title: "A voided business check", status: "needed", reason: null, plainText: false };
  reads.pack = "funding";
  reads.documents = [NEEDED, STIP];
  reads.items = [
    { requestId: 1, itemKey: "bank_statements", dueOn: null, lender: null, fromLender: false },
    { requestId: 2, itemKey: "voided_check", dueOn: "2026-11-11", lender: "Bayview Revenue Partners", fromLender: true },
  ];
  reads.file = { ...FILE, status: "won", stage: { key: "funded", kind: "won" }, fundedOn: "2026-11-08" };
  const funded = await linkPage();
  expect((funded?.documents as { requestId: number }[]).map((d) => d.requestId)).toEqual([1]);
  expect((funded?.file as { groups: unknown[] }).groups).toEqual([{ title: "We still need", requestIds: [1] }]);
  reads.file = { ...FILE, status: "open", stage: { key: "closing", kind: "open" } }; // still open: the lender's item is asked
  expect(((await linkPage())?.documents as { requestId: number }[]).map((d) => d.requestId)).toEqual([1, 2]);
});

// F2-2a (funding F-2 spec §9.2): the page joins the portal view's offer terms to the link's offers by id, in the client's zone: How often in
// words, about a month, and a choice recorded on a call
test("F2-2a: each offer's How often, monthly figure and call reach the cards by offer id", async () => {
  const { offerView } = await import("@/lib/funding/offers");
  const figures = {
    amount_cents: 6_000_000, net_disbursed_cents: 5_880_000, total_repayment_cents: 7_920_000, term_months: null, payment_cents: 38_900, payment_frequency: null, fees_text: null,
    prepayment_text: null, personal_guarantee: null, collateral_text: null, holdback_text: null, rate_text: null, expires_on: null, payoff_cents: null, lender_fees_cents: null,
    payment_every: null,
  };
  reads.pack = "funding";
  reads.offers = [
    offerView({ ...figures, id: 4, lender: "Harbor", disclosure_document_id: null, client_choice: "accepted", expired: false }),
    offerView({ ...figures, id: 9, lender: null, disclosure_document_id: null, client_choice: null, expired: false }),
  ];
  reads.offerTerms = [
    { offerId: 4, every: "daily", chosenOnCall: true, chosenAt: "2026-11-07T03:30:00Z" },
    { offerId: 9, every: "weekly", chosenOnCall: false, chosenAt: null },
  ];
  for (const file of [FILE, null]) {
    reads.file = file;
    reads.documents = [NEEDED];
    const offers = (await linkPage())?.offers as { id: number; monthly: string | null; onCall: string | null }[];
    expect(offers.map((o) => [o.id, o.monthly, o.onCall])).toEqual([
      [4, "About $8,169 a month · payment × payments in an average month, an estimate", "You chose Harbor's offer on a call on Nov 6."], // Chicago's day
      [9, "About $1,685.67 a month · payment × payments in an average month, an estimate", null],
    ]);
  }
});

// Task F2-C2 (funding F-2 spec §6.3, §6.4, §6.6): an owner's link, while its application is unsigned on an open file, is that owner's three
// stops: their details, their identity numbers, and their own copy to sign with the two permissions (never a fee, never the file view)
test("F2-C2: an owner's link gets the owner's steps with the owner's own copy, never the applicant's steps or the file view", async () => {
  reads.pack = "funding";
  reads.owner = OWNER;
  reads.application = true;
  reads.details = true;
  reads.authorizations = [BOX(4, "data_sharing"), BOX(5, "credit_pull"), BOX(6, "fee_terms")];
  const tree = await render();
  expect(find(tree, ApplicationSteps)).toBeUndefined();
  expect(find(tree, LinkPage)).toBeUndefined();
  const steps = find(tree, OwnerSteps)?.props;
  expect(steps).toMatchObject({ business: "Example Plumbing", details: { asked: true, done: false }, document: OWNER_DOCUMENT, certification: CERTIFICATION });
  expect((steps?.boxes as { requestId: number }[]).map((b) => b.requestId)).toEqual([4, 5]);
  expect(steps?.shown).toBe(`hash of ${JSON.stringify([OWNER_DOCUMENT, steps?.disclosure])}`);
  expect(find(steps?.identity as ReactNode, PortalCodeStep)?.props).toMatchObject({ base: `/d/${"t".repeat(43)}/code` }); // ES-2a fix 1
  // EN908 (M5): the page leads with who listed them, on which business's application
  expect(steps?.intro).toBe("Dana Whitfield listed you as an owner on Brightline Plumbing LLC's application. Add your details and a photo of your ID, then read it and sign.");
  // EN913: a deal with no company of its own names its contact's (the application's legal name), as the application does
  reads.owner = { ...OWNER, business: null };
  expect(find(await render(), OwnerSteps)?.props.intro).toBe("Dana Whitfield listed you as an owner on Brightline Plumbing LLC's application. Add your details and a photo of your ID, then read it and sign.");
  reads.owner = { ...OWNER, applicant: null };
  expect(find(await render(), OwnerSteps)?.props.intro).toBe("You are listed as an owner on this application. Add your details and a photo of your ID, then read it and sign.");
});

// EN908 (I2): an owner's end states. Signed: the day they signed and what they signed. Closed, or no longer a 20%+ owner: one plain line
// and no boxes, so nothing can be agreed on a file they can no longer sign. Never the applicant's steps, file view or link page.
const OWNER = { open: true, signs: true, applicant: "Dana Whitfield", business: "Brightline Plumbing LLC" };
test("EN908 I2: an owner who signed sees the day and what they signed; a closed file or a lost share is one plain line", async () => {
  reads.pack = "funding";
  reads.application = true;
  reads.signed = true;
  reads.owner = OWNER;
  reads.authorizations = [{ ...BOX(4, "data_sharing"), title: "Share my application", done: true }, { ...BOX(5, "credit_pull"), title: "A soft check", done: true }];
  reads.applications = [{ requestId: 9, signedAt: "2026-10-31T16:00:00Z", text: ["Business funding application"] }];
  reads.signedRows = [{ requestId: 4, agreedAt: "2026-10-31T16:00:00Z", version: 1, stoppedAt: null }, { requestId: 5, agreedAt: "2026-10-31T16:00:00Z", version: 1, stoppedAt: null }];
  let tree = await render();
  for (const page of [OwnerSteps, ApplicationSteps, LinkPage]) expect(find(tree, page)).toBeUndefined();
  let done = find(tree, OwnerDone)?.props;
  expect(done?.line).toBe("You signed your copy on Oct 31, 2026. Nothing more is needed from you.");
  const signed = find(done?.children as ReactNode, WhatYouSigned)?.props as { cards: { title: string }[] };
  expect(signed.cards.map((c) => c.title)).toEqual(["Application", "Share my application", "A soft check"]);
  // F2-J (ruling EN941, 7): their own photo ID, asked on their own link, is what is left once they signed: the item to upload, with no
  // function crossing to the client (the page is the server's)
  reads.documents = [{ requestId: 12, title: "Your photo ID", status: "needed", reason: null, plainText: false }];
  done = find(await render(), OwnerDone)?.props;
  expect(done?.line).toBe("You signed your copy on Oct 31, 2026. One thing is left: a photo of your ID.");
  const photo = find(done?.children as ReactNode, DocumentItem)?.props;
  expect(photo).toEqual({ item: reads.documents[0] });
  reads.documents = [];

  reads.signed = false;
  reads.authorizations = [BOX(4, "data_sharing"), BOX(5, "credit_pull")];
  for (const [owner, line] of [
    [{ ...OWNER, open: false }, "This file is closed. Nothing more is needed from you."],
    [{ ...OWNER, signs: false }, "You are not listed as an owner who signs this application. Nothing more is needed from you."],
  ] as const) {
    reads.owner = owner;
    tree = await render();
    for (const page of [OwnerSteps, ApplicationSteps, LinkPage]) expect(find(tree, page)).toBeUndefined();
    done = find(tree, OwnerDone)?.props;
    expect(done?.line).toBe(line);
    expect(find(done?.children as ReactNode, WhatYouSigned)).toBeUndefined(); // nothing to tick, nothing listed
  }
});

// ES-2a fix round 1 (item 1, security review I1): step 5 shows the emailed code step before Sign and send: this browser's cookie is handed to
// the state read (which writes nothing), the code route's outcome is said in plain words, and no code is sent by the page itself
test("ES-2a fix 1: step 5 carries the code step, with this browser's cookie and the code route's outcome", async () => {
  reads.pack = "funding";
  reads.file = FILE;
  reads.application = true;
  reads.authorizations = [BOX(4, "data_sharing")];
  identity.calls = [];
  cookie.value = "c".repeat(43);
  const steps = find(await render({ code_error: "CODE_WRONG" }), ApplicationSteps)?.props;
  const step = find(steps?.identity as ReactNode, PortalCodeStep)?.props;
  expect(step).toMatchObject({ base: `/d/${"t".repeat(43)}/code`, notice: { error: "That code is not right. Check it and try again.", sent: false } });
  expect(identity.calls.map((c) => c.slice(1))).toEqual([["t".repeat(43), "c".repeat(43)]]);
  // a cookie that is not a token's shape is never looked up; an unknown outcome says nothing
  cookie.value = "not a token";
  identity.calls = [];
  const plain = find(find(await render({ code_error: "ANYTHING", code: "sent" }), ApplicationSteps)?.props.identity as ReactNode, PortalCodeStep)?.props;
  expect(plain?.notice).toEqual({ error: null, sent: true });
  expect(identity.calls.map((c) => c[2])).toEqual([null]);
  cookie.value = undefined;
});

// ES-2a fix round 3 (D1): a typed demo client's live code is on the page (the code route's cookie, while the database says demo); a real
// client's page never shows one, whatever cookie the browser holds
test("fix 3 (D1): step 5's code step shows a demo client's code, never a real client's", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  reads.pack = "funding";
  reads.file = FILE;
  reads.application = true;
  reads.authorizations = [BOX(4, "data_sharing")];
  cookie.value = "123456";
  const stepOf = async () => find(find(await render({ code: "demo" }), ApplicationSteps)?.props.identity as ReactNode, PortalCodeStep);
  identity.state = { passed: false, locked: false, codeLive: true, demo: true, salt: "00112233445566778899aabbccddeeff", triesLeft: 5, email: "dana@example.com" };
  const demo = await stepOf();
  expect(demo?.props.demo).toBe("123456");
  const shown = renderToStaticMarkup(demo!);
  expect(shown).toContain("This is a demo client, so no email goes out. Your code is 123456. A real client gets it by email.");
  expect(shown).toContain("The 6-digit code shown above");
  identity.state = { ...identity.state, demo: false };
  const real = await stepOf();
  expect(real?.props.demo).toBeNull();
  expect(renderToStaticMarkup(real!)).not.toMatch(/\d{6}/);
  identity.state = null;
  cookie.value = undefined;
});

// C607: once a demo code passed, the step says a demo code was shown on the page, never "the code we emailed"; asking for one says it is
// shown, not emailed. A real client's pass and ask are as before.
test("C607: after a demo code passes, the code step says it was shown on the page, not emailed", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const base = { passed: true, locked: false, codeLive: false, demo: false, salt: null, triesLeft: 5, email: "dana@example.com" };
  const html = (state: typeof base & { passedDemo?: boolean }, notice = { error: null, sent: false }, demo: string | null = null) =>
    renderToStaticMarkup(createElement(PortalCodeStep, { base: "/d/t/code", state, notice, demo }));
  const demoPass = html({ ...base, passedDemo: true });
  expect(demoPass).toContain("Done: you typed the code shown here. It was a demo code, so no email went out. You can sign now.");
  expect(demoPass).not.toContain("emailed");
  expect(html(base)).toContain("Done: you typed the code we emailed to d****@example.com. You can sign now.");
  const asked = { ...base, passed: false, codeLive: true, demo: true };
  expect(html(asked, { error: null, sent: true }, "123456")).toContain("Your demo code is shown below. It works for 10 minutes.");
  expect(html({ ...asked, demo: false }, { error: null, sent: true })).toContain("We emailed you a code. It works for 10 minutes.");
});
