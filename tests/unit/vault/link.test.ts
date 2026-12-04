import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";
import { FakeSupabase } from "../actions/fake-supabase";

// The document link (Funding Task 12): the token lookup, the view the page gets, the scope in words (FR27) and the page's markup.
// The service-role client is a fake that records every query.
const admin = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => admin.client }));

import { POST as authorize } from "@/app/(public)/d/[token]/authorizations/route";
import { POST as beginUpload } from "@/app/(public)/d/[token]/files/route";
import { POST as preferences } from "@/app/(public)/d/[token]/preferences/route";
import { LinkPage } from "@/components/funding/link-page";
import type { Database } from "@/lib/database.types";
import { claimProblems } from "@/lib/funding/claims";
import { LINK_COPY } from "@/lib/funding/templates";
import { LINK_MAX_ITEMS } from "@/lib/funding/thresholds";
import { tokenHash } from "@/lib/proposals/token";
import { scopedDb } from "@/lib/sync/scoped-db";
import { describeScope, documentLinkPath, type LinkView, linkView, portalView, resolveDocumentLink, signedApplicationText } from "@/lib/vault/link";
import type { OfferView } from "@/lib/funding/offers";
import type { SupabaseClient } from "@supabase/supabase-js";

const TOKEN = "Doc_link_fixture_token".padEnd(43, "0");
const fake = new FakeSupabase();
const client = () => fake.client() as unknown as SupabaseClient<Database>;
// document_link_resolve's row (Task F1-2a: the link is found through the database's one check)
const LIVE = { link_id: 3, client_id: 7, contact_id: 11, opportunity_id: 13, business: "Hartley Bakery", timezone: "America/Chicago" };

beforeEach(() => {
  fake.reset();
  admin.client = fake.client();
  vi.restoreAllMocks();
});

test("documentLinkPath is /d/<token>", () => {
  expect(documentLinkPath(TOKEN)).toBe(`/d/${TOKEN}`);
});

test("resolveDocumentLink returns null for a malformed, wrong, expired or turned-off token without a second query", async () => {
  for (const bad of ["", "abc", `${TOKEN}0`, TOKEN.slice(1), `${TOKEN.slice(0, 42)}/`, `${TOKEN.slice(0, 42)}.`, `../${TOKEN.slice(3)}`, ` ${TOKEN.slice(1)}`]) {
    expect(await resolveDocumentLink(client(), bad), JSON.stringify(bad)).toBeNull();
  }
  expect(fake.calls).toEqual([]); // a malformed token is never hashed or looked up

  // Wrong, expired, turned off and a client in Deleted (EN100) are the same single call, which finds no row: the database's one check
  // (document_link_resolve over private.document_link_by_token, Task F1-2a) answers all of them alike.
  fake.ok("rpc.document_link_resolve", []);
  expect(await resolveDocumentLink(client(), TOKEN)).toBeNull();
  expect(fake.calls).toHaveLength(1);
  expect(fake.one("rpc.document_link_resolve").payload).toEqual({ p_token_hash: tokenHash(TOKEN) });
  expect(JSON.stringify(fake.calls)).not.toContain(TOKEN); // only the hash is sent
});

test("a live token gives the link, its contact and deal, and the business's name, from that one query", async () => {
  fake.ok("rpc.document_link_resolve", [LIVE]);
  expect(await resolveDocumentLink(client(), TOKEN)).toEqual({ linkId: 3, clientId: 7, contactId: 11, opportunityId: 13, business: "Hartley Bakery", timeZone: "America/Chicago" });
  expect(fake.calls).toHaveLength(1);
});

test("a database failure is thrown, not read as a dead link, and names no token", async () => {
  fake.fail("rpc.document_link_resolve", { code: "57014", message: "canceling statement due to statement timeout" });
  const error = await resolveDocumentLink(client(), TOKEN).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(Error);
  expect(String(error)).not.toContain(TOKEN);
  expect(String(error)).not.toContain("statement timeout");
});

// ---------------------------------------------------------------- FR27: every scope key in words, or no tick

test("describeScope says every key of each kind in words; the attested figures are dollars from cents", () => {
  expect(describeScope({})).toEqual({ details: [], figures: [] });
  expect(describeScope({ lender_classes: ["Banks", "Online lenders"], data_classes: ["Bank statements", "Tax returns"] })).toEqual({
    details: [
      { label: LINK_COPY.scopeDataClasses, value: "Bank statements, Tax returns" },
      { label: LINK_COPY.scopeLenderClasses, value: "Banks, Online lenders" },
    ],
    figures: [],
  });
  expect(describeScope({ pull_type: "soft" })).toEqual({ details: [{ label: LINK_COPY.scopePull, value: LINK_COPY.pullSoft }], figures: [] });
  expect(describeScope({ pull_type: "hard" })).toEqual({ details: [{ label: LINK_COPY.scopePull, value: LINK_COPY.pullHard }], figures: [] });
  expect(describeScope({ attested: { monthly_debt_stated: 125050, monthly_revenue_stated: 4000000, annual_income_stated: 0 }, product: "Term loan", issuer: "First Street Bank" })).toEqual({
    details: [
      { label: LINK_COPY.scopeProduct, value: "Term loan" },
      { label: LINK_COPY.scopeIssuer, value: "First Street Bank" },
    ],
    figures: [
      { label: LINK_COPY.figureMonthlyRevenue, value: "$40,000.00" },
      { label: LINK_COPY.figureAnnualIncome, value: "$0.00" },
      { label: LINK_COPY.figureMonthlyDebt, value: "$1,250.50" },
    ],
  });
  expect(describeScope({ reports: true })).toEqual({ details: [{ label: LINK_COPY.scopeReports, value: LINK_COPY.yes }], figures: [] });
  expect(describeScope({ reports: false })).toEqual({ details: [{ label: LINK_COPY.scopeReports, value: LINK_COPY.no }], figures: [] });
  // FR28: the receiving business is said by the name stored with the request, which the database checked against that client
  expect(describeScope({ target_client_id: 9, target_name: "Trifecta Funding", reports: true })).toEqual({
    details: [
      { label: LINK_COPY.scopeTarget, value: "Trifecta Funding" },
      { label: LINK_COPY.scopeReports, value: LINK_COPY.yes },
    ],
    figures: [],
  });
});

// Task 24 carry 12: the lenders a box names are said by their names, stored with the request (the database checked each against the
// lender of the same id); the ids themselves are never shown.
test("every scope key of a fully filled lender-sharing scope renders in words", () => {
  const lenders = { lender_ids: [4, 5], lender_names: ["Example Capital (Demo)", "Sample Funding (Demo)"] };
  const value = "Example Capital (Demo), Sample Funding (Demo)";
  const full: Record<string, Record<string, unknown>> = {
    data_sharing: { ...lenders, lender_classes: ["Term loan lenders"], data_classes: ["Bank statements"] },
    credit_pull: { ...lenders, pull_type: "soft" },
    application: { ...lenders, issuer: "First Street Bank", product: "Term loan", attested: { monthly_revenue_stated: 4000000 } },
  };
  // fix round 1, M6: each kind says what the client agrees each lender may do
  const heading: Record<string, string> = { data_sharing: LINK_COPY.scopeLenderNames, credit_pull: LINK_COPY.scopeLenderNamesPull, application: LINK_COPY.scopeLenderNamesApplication };
  for (const [kind, scope] of Object.entries(full)) {
    const view = describeScope(scope, kind);
    expect(view, kind).not.toBeNull();
    expect(view!.details[0], kind).toEqual({ label: heading[kind], value });
    const said = [...view!.details, ...view!.figures].map((line) => line.value).join(" ");
    for (const [key, value] of Object.entries(scope)) {
      if (key === "lender_ids") continue; // said by lender_names
      if (key === "attested") expect(view!.figures, kind).toEqual([{ label: LINK_COPY.figureMonthlyRevenue, value: "$40,000.00" }]);
      else if (key === "pull_type") expect(said, kind).toContain(LINK_COPY.pullSoft);
      else for (const word of [value].flat()) expect(said, `${kind}.${key}`).toContain(String(word));
    }
  }
  expect(describeScope({ lender_names: ["Example Capital (Demo)"] }, "data_sharing")).toEqual({ details: [{ label: LINK_COPY.scopeLenderNames, value: "Example Capital (Demo)" }], figures: [] });
  expect([LINK_COPY.scopeLenderNames, LINK_COPY.scopeLenderNamesPull, LINK_COPY.scopeLenderNamesApplication]).toEqual(["Share my file with", "Check my credit for", "Apply on my behalf to"]);
  // lender names on a kind with no heading for them, or with no kind given, cannot be said: no tick
  for (const kind of [null, "share_summary", "texts"]) expect(describeScope({ lender_names: ["Example Capital (Demo)"] }, kind), String(kind)).toBeNull();
});

// FX-0 (C397): the fee consent names the fee, in one line, and that it is billed only after funding (Florida, Georgia and Kansas ban
// advance fees); a fee the page cannot say in full gives no tick
test("the fee consent's fee is said in words: an amount, or a percent of the amount funded or paid out, billed only after funding", () => {
  const fee = (value: string) => ({ details: [{ label: LINK_COPY.scopeFee, value }], figures: [] });
  expect(describeScope({ fee_cents: 150000 }, "fee_terms")).toEqual(fee("$1,500.00, billed only after that deal is funded"));
  expect(describeScope({ fee_cents: 0 }, "fee_terms")).toEqual(fee("$0.00, billed only after that deal is funded"));
  expect(describeScope({ fee_bp: 300, fee_basis: "funded_amount" }, "fee_terms")).toEqual(fee("3% of the amount funded, billed only after that deal is funded"));
  expect(describeScope({ fee_bp: 250, fee_basis: "net_disbursed" }, "fee_terms")).toEqual(fee("2.5% of the amount paid out to you, billed only after that deal is funded"));
  expect(describeScope({ fee_bp: 999, fee_basis: "net_disbursed" }, "fee_terms")!.details[0]!.value).toMatch(/^9\.99% /);
  for (const scope of [{ fee_bp: 300 }, { fee_basis: "funded_amount" }, { fee_bp: 300, fee_basis: "gross" }, { fee_bp: "3", fee_basis: "funded_amount" },
                       { fee_bp: 5001, fee_basis: "funded_amount" }, { fee_cents: -1 }, { fee_cents: 1.5 }, { fee_cents: 100, fee_bp: 300, fee_basis: "funded_amount" }]) {
    expect(describeScope(scope, "fee_terms"), JSON.stringify(scope)).toBeNull();
  }
  expect(LINK_COPY.scopeFee).toBe("Our fee for each deal"); // fix rounds 1 and 2 (M2): one consent covers each deal of the client; never "loan" (an advance is not one)
  expect(`${LINK_COPY.scopeFee} ${LINK_COPY.feeAfterFunding}`).not.toMatch(/loan/i);
});

// F2-B (funding F-2 spec §5.2 (b), G2): the fee agreement's terms in words, the due day and the late fee with its cap; only the exact terms
test("F2-B: the fee agreement's scope is said in full: the fee, when it is due, the late fee and its cap", () => {
  const said = describeScope({ fee_bp: 1000, fee_basis: "funded_amount", due_business_days: 2, late_cents_per_business_day: 2500, late_max_business_days: 100, agreement_version: 1 }, "fee_terms");
  expect(said).toEqual({
    details: [
      { label: LINK_COPY.scopeFee, value: "10% of the amount funded, billed only after that deal is funded" },
      { label: LINK_COPY.scopeDue, value: "2 business days after the money reaches you" },
      { label: LINK_COPY.scopeLate, value: "$25.00 for each business day late, up to 100 business days ($2,500.00)" },
    ],
    figures: [],
  });
  for (const line of said!.details) expect(claimProblems(`${line.label} ${line.value}`)).toEqual([]);
  for (const scope of [{ fee_bp: 1000, fee_basis: "funded_amount", due_business_days: 2 }, { fee_bp: 1000, fee_basis: "funded_amount", agreement_version: 1 }]) {
    expect(describeScope(scope, "fee_terms"), JSON.stringify(scope)).toBeNull();
  }
  // broker P0 Task 13: a later version's terms are said the same way (an agreement signed before a republish keeps its own)
  expect(describeScope({ fee_bp: 1250, fee_basis: "funded_amount", due_business_days: 3, late_cents_per_business_day: 2500, late_max_business_days: 100, agreement_version: 2 }, "fee_terms")?.details.length).toBe(3);
});

test("describeScope fails closed: a key it cannot say in words, or a value of the wrong shape, gives null (the box cannot be ticked)", () => {
  const closed: unknown[] = [
    { lender_ids: [4] }, // no names to say them by: the page reads no lender (ruling 54)
    { lender_ids: [4], product: "Term loan" },
    { lender_ids: [4, 5], lender_names: ["Example Capital (Demo)"] }, // a lender left unsaid
    { lender_ids: "4", lender_names: ["Example Capital (Demo)"] },
    { lender_names: [] },
    { lender_names: ["Example Capital (Demo)", " "] },
    { target_client_id: 9 }, // no name to say it by: the page reads no other client (ruling 54, FR28)
    { target_client_id: 9, target_name: " " },
    { target_client_id: 9, target_name: 9 },
    { signer: { name: "Pat" } },
    { something_new: "x" },
    { pull_type: "medium" },
    { data_classes: "Bank statements" },
    { data_classes: [] }, // would show nothing
    { data_classes: [""] },
    { lender_classes: ["Banks", 5] },
    { reports: "yes" },
    { attested: {} },
    { attested: { monthly_revenue_stated: 1.5 } },
    { attested: { monthly_revenue_stated: -1 } },
    { attested: { monthly_revenue_stated: "400" } },
    { attested: { weekly_revenue_stated: 100 } },
    { attested: [100] },
    { product: "" },
    { issuer: 5 },
    null,
    [],
    "lenders",
  ];
  for (const scope of closed) expect(describeScope(scope), JSON.stringify(scope)).toBeNull();
});

// ---------------------------------------------------------------- the view

test("linkView gives titles and statuses, the published text of each authorization, and nothing of a file", async () => {
  const text = (title: string) => ({ title, body: `${title}: the published words.` });
  fake.ok("document_requests.select", [
    { id: 21, kind: "document", status: "needed", reason: null, title: "Bank statements", class: "bank_statement", authorization_kind: null, scope: {}, vault_document_id: null, authorization_texts: null },
    { id: 22, kind: "stip", status: "replace", reason: "The page is cut off", title: "Voided check", class: "business_document", authorization_kind: null, scope: {}, authorization_texts: null },
    { id: 23, kind: "document", status: "received", reason: null, title: "Your letter", class: "dispute_letter", authorization_kind: null, scope: {}, authorization_texts: null },
    { id: 24, kind: "authorization", status: "needed", reason: null, title: "An older title", class: null, authorization_kind: "data_sharing", scope: { lender_classes: ["Banks"] }, authorization_texts: text("Sharing your application") },
    { id: 25, kind: "authorization", status: "done", reason: null, title: "Texts", class: null, authorization_kind: "texts", scope: {}, authorization_texts: text("Text messages") },
    { id: 26, kind: "authorization", status: "needed", reason: null, title: "Lenders", class: null, authorization_kind: "data_sharing", scope: { lender_ids: [4] }, authorization_texts: text("Sharing with named lenders") },
    { id: 27, kind: "offer", status: "needed", reason: null, title: null, class: null, authorization_kind: null, scope: {}, authorization_texts: null },
  ]);
  const view = await linkView(scopedDb(client(), 7), { linkId: 3, business: "Hartley Bakery", contactId: 11, opportunityId: null, timeZone: "America/Chicago" }); // offers: tests/unit/funding/offers.test.ts
  expect(view).toEqual({
    business: "Hartley Bakery",
    documents: [
      { requestId: 21, title: "Bank statements", status: "needed", reason: null, plainText: false },
      { requestId: 22, title: "Voided check", status: "replace", reason: "The page is cut off", plainText: false },
      { requestId: 23, title: "Your letter", status: "received", reason: null, plainText: true },
    ],
    authorizations: [
      { requestId: 24, kind: "data_sharing", ...text("Sharing your application"), scope: { details: [{ label: LINK_COPY.scopeLenderClasses, value: "Banks" }], figures: [] }, done: false },
      { requestId: 25, kind: "texts", ...text("Text messages"), scope: { details: [], figures: [] }, done: true },
      { requestId: 26, kind: "data_sharing", ...text("Sharing with named lenders"), scope: null, done: false },
    ],
    offers: [],
  });
  const { filters } = fake.one("document_requests.select");
  expect(filters).toContainEqual(["eq", "client_id", 7]);
  expect(filters).toContainEqual(["eq", "link_id", 3]);
  expect(filters).toContainEqual(["order", "position"]);
});

// Task F1-2e (EN673, EN677, C430): the portal's held boxes and file view come from two link reads that check the token's hash again
// (link_held_boxes, link_portal_view), never from the resolved link alone.
const LINK = { linkId: 3, contactId: 11, opportunityId: 13, business: "Hartley Bakery" };
const FILE_VIEW = {
  pack: "funding",
  consents: { email_marketing: { status: "granted", since: "2026-11-01T10:00:00+00:00" }, texts: null },
  specialist: { name: "Maya Torres", phone: "+14075550100", email: "desk@example.test", hours: [{ weekday: 1, opens: "09:00", closes: "17:00" }] },
  logo_url: "https://cdn.example/logo.png",
  privacy_url: "https://example.test/privacy",
  file: {
    pipeline: "business_funding",
    stage: { key: "submitted", kind: "open" },
    stage_order: [{ key: "new_application", kind: "open" }, { key: "submitted", kind: "open" }],
    status: "open",
    accepted: true,
    accepted_lender: "Harbor Capital",
    sent: 3,
    first_sent_at: "2026-11-03T15:00:00+00:00",
    signed_at: "2026-10-30T14:00:00+00:00",
    items_accepted_at: "2026-11-02T16:00:00+00:00",
    funded_on: null,
  },
  items: [
    { request_id: 21, item_key: "bank_statements", due_on: null, lender: null, from_lender: false },
    { request_id: 22, item_key: null, due_on: "2026-11-07", lender: "Bayview Revenue Partners", from_lender: true },
    { request_id: 23, item_key: "voided_check", due_on: null, lender: null, from_lender: true }, // a lender the contact has not authorized
  ],
  // C440: one permission in force, one stopped since (a revocation)
  signed: [
    { request_id: 24, agreed_at: "2026-10-30T14:01:00+00:00", version: 2, stopped_at: null },
    { request_id: 25, agreed_at: "2026-10-30T14:02:00+00:00", version: 1, stopped_at: "2026-11-05T09:00:00+00:00" },
  ],
  // C441 (Task F1-2f): the application signed with the text kept at sign, and one signed before that task (no text, so no View)
  applications: [
    { request_id: 30, signed_at: "2026-10-30T14:00:00+00:00", text: ["Business funding application", "EIN: on file, ending 1234"] },
    { request_id: 31, signed_at: "2026-10-01T10:00:00+00:00", text: null },
  ],
};

test("portalView maps the held boxes and the file view, read by the token's hash for the link's client", async () => {
  fake.ok("rpc.link_held_boxes", [
    { channel: "email", purpose: "marketing", since: "2026-11-07T19:00:00+00:00" },
    { channel: "sms", purpose: "transactional", since: "2026-11-07T19:00:01+00:00" },
  ]);
  fake.ok("rpc.link_portal_view", FILE_VIEW);
  const view = await portalView(scopedDb(client(), 7), LINK, TOKEN);
  expect(view).toMatchObject({
    heldBoxes: [
      { channel: "email", purpose: "marketing", since: "2026-11-07T19:00:00+00:00" },
      { channel: "sms", purpose: "transactional", since: "2026-11-07T19:00:01+00:00" },
    ],
    pack: "funding",
    consents: { emailMarketing: { status: "granted", since: "2026-11-01T10:00:00+00:00" }, texts: null },
    specialist: { name: "Maya Torres", phone: "+14075550100", email: "desk@example.test", hours: [{ weekday: 1, opens: "09:00", closes: "17:00" }] },
    logoUrl: "https://cdn.example/logo.png",
    privacyUrl: "https://example.test/privacy",
    file: {
      pipeline: "business_funding",
      stage: { key: "submitted", kind: "open" },
      stageOrder: [{ key: "new_application", kind: "open" }, { key: "submitted", kind: "open" }],
      status: "open",
      accepted: true,
      acceptedLender: "Harbor Capital",
      sent: 3,
      firstSentAt: "2026-11-03T15:00:00+00:00",
      signedAt: "2026-10-30T14:00:00+00:00",
      itemsAcceptedAt: "2026-11-02T16:00:00+00:00",
      fundedOn: null,
    },
    items: [
      { requestId: 21, itemKey: "bank_statements", dueOn: null, lender: null, fromLender: false },
      { requestId: 22, itemKey: null, dueOn: "2026-11-07", lender: "Bayview Revenue Partners", fromLender: true },
      { requestId: 23, itemKey: "voided_check", dueOn: null, lender: null, fromLender: true },
    ],
    signed: [
      { requestId: 24, agreedAt: "2026-10-30T14:01:00+00:00", version: 2, stoppedAt: null },
      { requestId: 25, agreedAt: "2026-10-30T14:02:00+00:00", version: 1, stoppedAt: "2026-11-05T09:00:00+00:00" },
    ],
    applications: [
      { requestId: 30, signedAt: "2026-10-30T14:00:00+00:00", text: ["Business funding application", "EIN: on file, ending 1234"] },
      { requestId: 31, signedAt: "2026-10-01T10:00:00+00:00", text: null },
    ],
  });
  for (const read of ["rpc.link_held_boxes", "rpc.link_portal_view"]) {
    expect(fake.one(read).payload).toEqual({ p_client_id: 7, p_token_hash: tokenHash(TOKEN) });
  }
  expect(JSON.stringify(fake.calls)).not.toContain(TOKEN); // only the hash is sent
});

test("portalView gives empty lists and nulls when the reads find nothing (a link that died after it was resolved, or nothing held)", async () => {
  fake.ok("rpc.link_held_boxes", []);
  fake.ok("rpc.link_portal_view", null);
  expect(await portalView(scopedDb(client(), 7), LINK, TOKEN)).toMatchObject({
    heldBoxes: [],
    pack: null,
    consents: { emailMarketing: null, texts: null },
    specialist: { name: null, phone: null, email: null, hours: [] },
    logoUrl: null,
    privacyUrl: null,
    file: null,
    items: [],
    signed: [],
    applications: [],
  });
});

// Task F2-D (funding F-2 spec §7.2): step 2 shows again the rows the client posted, read from the deal's advances (the answers route's own,
// the client's and never a person's), oldest first; a key step 2 wrote before the table is never read
test("F2-D: portalView's advances are the deal's rows step 2 posted", async () => {
  fake.ok("rpc.link_held_boxes", []);
  fake.ok("rpc.link_portal_view", null);
  fake.ok("opportunities.select", { name: "Dee Bakery LLC", custom: { advances_stated: [{ lender: "Old Lender", balance_cents: 1 }] }, contacts: null });
  fake.ok("funding_advances.select", [
    { lender_name: "Summit Ridge Capital", balance_cents: 1_420_000, payment_cents: 38_900, payment_every: "daily" },
    { lender_name: "Cedar Funding", balance_cents: 500_000, payment_cents: null, payment_every: null },
  ]);
  const view = await portalView(scopedDb(client(), 7), LINK, TOKEN);
  expect(view.application.answers.advances).toEqual([
    { lender: "Summit Ridge Capital", balance_cents: 1_420_000, payment_cents: 38_900, payment_every: "daily" },
    { lender: "Cedar Funding", balance_cents: 500_000, payment_cents: null, payment_every: null },
  ]);
  expect(fake.one("funding_advances.select").filters).toEqual(
    expect.arrayContaining([["eq", "client_id", 7], ["eq", "opportunity_id", LINK.opportunityId], ["eq", "source", "client"], ["is", "created_by", null], ["order", "id"]]),
  );
});

// Task F1-2h, C470 (funding spec §13.2's closing line, §13.5): the statements line's facts, months and a date, never a number; absent or null
// (an older answer, no read statement, a deal no longer the contact's) reads as null.
test("C470: portalView maps the statements' first and last month and their confirmation date", async () => {
  fake.ok("rpc.link_held_boxes", []);
  fake.ok("rpc.link_portal_view", {
    ...FILE_VIEW,
    statements: { months: ["2026-08", "2026-09", "2026-10"], first_month: "2026-08", last_month: "2026-10", confirmed_at: "2026-11-02T15:00:00+00:00" },
  });
  expect((await portalView(scopedDb(client(), 7), LINK, TOKEN)).statements).toEqual({
    months: ["2026-08", "2026-09", "2026-10"], firstMonth: "2026-08", lastMonth: "2026-10", confirmedAt: "2026-11-02T15:00:00+00:00",
  });
  // fix round 1 (M3): months with a gap come as a list only, never as a range
  fake.ok("rpc.link_portal_view", { ...FILE_VIEW, statements: { months: ["2026-07", "2026-08", "2026-10"], first_month: null, last_month: null, confirmed_at: null } });
  expect((await portalView(scopedDb(client(), 7), LINK, TOKEN)).statements).toEqual({ months: ["2026-07", "2026-08", "2026-10"], firstMonth: null, lastMonth: null, confirmedAt: null });
  for (const raw of [{ ...FILE_VIEW, statements: null }, FILE_VIEW, null]) {
    fake.ok("rpc.link_portal_view", raw);
    expect((await portalView(scopedDb(client(), 7), LINK, TOKEN)).statements).toBeNull();
  }
});

// Task F1-2j, C477 (a release condition; funding spec §13.2, §13.5): per published offer, whether Trifecta's fee is billed if that offer funds,
// by deal_mark_funded's order (noFeeReason on the offer's facts, then a fee consent in force naming a fee: no_fee_agreed), and when it is,
// the agreed terms as numbers with the date agreed. Only those fields: nothing else the read might carry reaches the page. Fix round 1
// (EN761, §13.2's "about $1,800 if $60,000 is funded", M6): each offer also gives its amount in cents, the worked example's base, or null.
// F2-2a (funding F-2 spec §9.5): link_portal_view's offer_terms, per published offer the client sees: how often it is paid, whether its
// choice was recorded on a call and when; only those fields, and none from an older answer
test("F2-2a: portalView maps each offer's How often and a choice recorded on a call", async () => {
  fake.ok("rpc.link_held_boxes", []);
  fake.ok("rpc.link_portal_view", {
    ...FILE_VIEW,
    offer_terms: [
      { offer_id: 41, payment_every: "daily", chosen_on_call: true, chosen_at: "2026-11-06T20:00:00+00:00", chosen_by: "11111111-1111-1111-1111-111111111111" },
      { offer_id: 42, payment_every: null, chosen_on_call: false, chosen_at: null },
    ],
  });
  expect((await portalView(scopedDb(client(), 7), LINK, TOKEN)).offerTerms).toEqual([
    { offerId: 41, every: "daily", chosenOnCall: true, chosenAt: "2026-11-06T20:00:00+00:00" },
    { offerId: 42, every: null, chosenOnCall: false, chosenAt: null },
  ]);
  for (const raw of [FILE_VIEW, null]) {
    fake.ok("rpc.link_portal_view", raw);
    expect((await portalView(scopedDb(client(), 7), LINK, TOKEN)).offerTerms).toEqual([]);
  }
});

test("C477: portalView gives each offer's fee: billed with the agreed terms, or the reason there is none", async () => {
  fake.ok("rpc.link_held_boxes", []);
  const offer = (id: number, facts: Record<string, boolean> = {}, amount: number | null = 6_000_000) => ({ offer_id: id, submitted: true, sba: false, card: false, lender_bars_fee: false, amount_cents: amount, ...facts });
  const rate = { cents: null, bp: 300, basis: "funded_amount", agreed_at: "2026-10-30T14:00:00+00:00" };
  fake.ok("rpc.link_portal_view", {
    ...FILE_VIEW,
    offer_fees: [
      offer(41),
      offer(42, { sba: true, card: true, lender_bars_fee: true }),
      offer(43, { card: true, lender_bars_fee: true }),
      offer(44, { lender_bars_fee: true }),
      offer(45, { submitted: false, sba: true }),
      offer(46, {}, null), // fix round 1: an offer that states no amount
    ],
    fee_terms: rate,
  });
  expect((await portalView(scopedDb(client(), 7), LINK, TOKEN)).offerFees).toEqual([
    // billed with a percentage, on an offer of $60,000: the worked example's base
    { offerId: 41, amountCents: 6_000_000, billed: true, terms: { cents: null, bp: 300, basis: "funded_amount", agreedAt: "2026-10-30T14:00:00+00:00" } },
    { offerId: 42, amountCents: 6_000_000, billed: false, reason: "sba" },
    { offerId: 43, amountCents: 6_000_000, billed: false, reason: "card_product" },
    { offerId: 44, amountCents: 6_000_000, billed: false, reason: "lender_bars_fee" },
    { offerId: 45, amountCents: 6_000_000, billed: false, reason: "never_submitted" },
    // billed, but the offer states no amount: no base to work the fee out on
    { offerId: 46, amountCents: null, billed: true, terms: { cents: null, bp: 300, basis: "funded_amount", agreedAt: "2026-10-30T14:00:00+00:00" } },
  ]);
  // billed with a flat fee (an amount): the offer's own amount is still given
  fake.ok("rpc.link_portal_view", { ...FILE_VIEW, offer_fees: [offer(41, {}, 4_500_000)], fee_terms: { cents: 150000, bp: null, basis: null, agreed_at: "2026-10-02T10:00:00+00:00" } });
  expect((await portalView(scopedDb(client(), 7), LINK, TOKEN)).offerFees).toEqual([
    { offerId: 41, amountCents: 4_500_000, billed: true, terms: { cents: 150000, bp: null, basis: null, agreedAt: "2026-10-02T10:00:00+00:00" } },
  ]);
  // no consent in force names a fee: an offer the facts allow reads no_fee_agreed; one the facts bar keeps its own reason
  fake.ok("rpc.link_portal_view", { ...FILE_VIEW, offer_fees: [offer(41), offer(42, { sba: true })], fee_terms: null });
  expect((await portalView(scopedDb(client(), 7), LINK, TOKEN)).offerFees).toEqual([
    { offerId: 41, amountCents: 6_000_000, billed: false, reason: "no_fee_agreed" },
    { offerId: 42, amountCents: 6_000_000, billed: false, reason: "sba" },
  ]);
  // only the named fields reach the view, whatever else a read carries
  fake.ok("rpc.link_portal_view", { ...FILE_VIEW, offer_fees: [{ ...offer(41), commission_cents: 654321 }], fee_terms: { ...rate, fee_line_cents: 876543 } });
  expect(JSON.stringify((await portalView(scopedDb(client(), 7), LINK, TOKEN)).offerFees)).not.toMatch(/654321|876543|commission|fee_line/);
  // an older answer, or a link that died after it was resolved: no offers
  for (const raw of [FILE_VIEW, null]) {
    fake.ok("rpc.link_portal_view", raw);
    expect((await portalView(scopedDb(client(), 7), LINK, TOKEN)).offerFees).toEqual([]);
  }
});

// Task F1-2g (C463, funding spec §14.3): the portal reads what the deal's vault holds (link_items_held, link_portal_view's held) as the deal
// page and the send do: a request whose item the vault holds reads as accepted, so the client is never asked for it again.
test("C463: on a deal's link, a request whose item the deal's vault holds shows as accepted; the others keep their status", async () => {
  const row = (id: number, kind: string, status: string, itemKey: string | null, reason: string | null = null) =>
    ({ id, kind, status, reason, title: `Request ${id}`, class: "business_document", authorization_kind: null, scope: {}, authorization_texts: null, item_key: itemKey });
  fake.ok("document_requests.select", [
    row(21, "document", "needed", "bank_statements"),
    row(22, "document", "replace", "owner_id", "The page is cut off"),
    row(23, "document", "received", "tax_return"),
    row(24, "stip", "needed", "other"),
    row(25, "document", "needed", "articles"),
    // fix round 1 (EN734, I1): Harbor's condition for the newest statement is a new file: never held
    { ...row(26, "stip", "needed", "bank_statements"), submission_stips: { submissions: { id: 4, status: "stips_requested" } } },
  ]);
  fake.ok("rpc.link_items_held", ["bank_statements", "owner_id", "tax_return"]);
  fake.ok("rpc.client_module_on", false);
  const view = await linkView(scopedDb(client(), 7), { linkId: 3, business: "Hartley Bakery", contactId: 11, opportunityId: 13, timeZone: "America/Chicago" });
  expect(view.documents.map((d) => [d.requestId, d.status, d.reason])).toEqual([
    [21, "accepted", null],
    [22, "accepted", null],
    [23, "accepted", null],
    [24, "needed", null],
    [25, "needed", null],
    [26, "needed", null],
  ]);
  expect(fake.one("rpc.link_items_held").payload).toEqual({ p_client_id: 7, p_link_id: 3 });
});

test("C463: a link with no deal asks nothing of the vault; a failed read of it is thrown", async () => {
  fake.ok("document_requests.select", [{ id: 21, kind: "document", status: "needed", reason: null, title: "A", class: "business_document", authorization_kind: null, scope: {}, authorization_texts: null, item_key: "articles" }]);
  await linkView(scopedDb(client(), 7), { linkId: 3, business: "Hartley Bakery", contactId: 11, opportunityId: null, timeZone: "America/Chicago" });
  expect(fake.all("rpc.link_items_held")).toEqual([]);
  fake.fail("rpc.link_items_held", { code: "57014", message: "canceling statement due to statement timeout" });
  const error = await linkView(scopedDb(client(), 7), { linkId: 3, business: "Hartley Bakery", contactId: 11, opportunityId: 13, timeZone: "America/Chicago" }).catch((e: unknown) => e);
  expect(error).toMatchObject({ code: "57014" });
});

test("C463: the secure details step is done once the deal's vault holds the identity numbers, though the link's request still waits", async () => {
  fake.ok("document_requests.select", [{ kind: "details", status: "needed" }]);
  fake.ok("rpc.link_held_boxes", []);
  fake.ok("rpc.link_portal_view", { ...FILE_VIEW, held: ["details"] });
  expect((await portalView(scopedDb(client(), 7), LINK, TOKEN)).details).toMatchObject({ asked: true, done: true });
  fake.ok("rpc.link_portal_view", { ...FILE_VIEW, held: ["bank_statements"] });
  expect((await portalView(scopedDb(client(), 7), LINK, TOKEN)).details).toMatchObject({ asked: true, done: false });
});

// C441 (Task F1-2f, funding spec §12, §13.2, §13.4): what the sign route keeps with the signature is step 5's own text, line by line: the
// application's words as its PDF prints them (identity numbers only as "on file, ending 1234"), then each box ticked with it in its published
// words and its scope in words, the e-records box with what it means, and the small print. No blank line, no control character.
test("C441: the text kept at sign is step 5's: the application's own words, each box ticked with it, the e-records box and what it means, the small print", () => {
  const lines = signedApplicationText(
    ["Business funding application", "EIN: on file, ending 1234"],
    [
      {
        title: "Share my application",
        body: "Send it, with my bank statements, to business lenders.\r\n\nTrifecta names each lender to me first.",
        scope: { details: [{ label: "Kinds of lenders", value: "Term loan lenders" }], figures: [{ label: "Monthly revenue you stated", value: "$42,000.00" }] },
      },
      { title: "A soft credit check on me", body: "It does not change my credit score.", scope: { details: [], figures: [] } },
    ],
    ["You can have this application on paper.", "Your agreement covers this application only."],
  );
  expect(lines).toEqual([
    "Business funding application",
    "EIN: on file, ending 1234",
    "Share my application",
    "Send it, with my bank statements, to business lenders.",
    "Trifecta names each lender to me first.",
    "Kinds of lenders: Term loan lenders",
    "Monthly revenue you stated: $42,000.00",
    "A soft credit check on me",
    "It does not change my credit score.",
    LINK_COPY.eRecords,
    LINK_COPY.eRecordsMore,
    "You can have this application on paper.",
    "Your agreement covers this application only.",
    LINK_COPY.smallPrint,
  ]);
  expect(lines.every((line) => line.trim() !== "" && !/\p{Cc}/u.test(line))).toBe(true);
});

// Fix round 1 (EN725, review C1): an answer, a box's words or a scope value with a line break or a tab never blocks the signature: every
// line is split on its line breaks as the PDF does, any other control character becomes a space, and blank lines go
test("C1: line breaks split every line, a tab or other control character becomes a space, blank lines go", () => {
  const lines = signedApplicationText(
    ["Business funding application", "Use of the money: Buy a second oven.\r\nHire one\tbaker.\n\n", "State: FL\r"],
    [{ title: "Share\tmy application", body: "Send it\u0007 to lenders.", scope: { details: [{ label: "Lenders", value: "Bayview\nHarbor" }], figures: [] } }],
    ["One line."],
  );
  expect(lines).toEqual([
    "Business funding application",
    "Use of the money: Buy a second oven.",
    "Hire one baker.",
    "State: FL",
    "Share my application",
    "Send it  to lenders.",
    "Lenders: Bayview",
    "Harbor",
    LINK_COPY.eRecords,
    LINK_COPY.eRecordsMore,
    "One line.",
    LINK_COPY.smallPrint,
  ]);
  expect(lines.every((line) => line.trim() !== "" && !/\p{Cc}/u.test(line))).toBe(true);
});

test("portalView throws when a link read fails, naming no token", async () => {
  fake.fail("rpc.link_held_boxes", { code: "57014", message: "canceling statement due to statement timeout" });
  const error = await portalView(scopedDb(client(), 7), LINK, TOKEN).catch((e: unknown) => e);
  expect(error).toMatchObject({ code: "57014" });
  expect(String(error)).not.toContain(TOKEN);
  fake.reset();
  fake.fail("rpc.link_portal_view", { code: "57014", message: "canceling statement due to statement timeout" });
  expect(await portalView(scopedDb(client(), 7), LINK, TOKEN).catch((e: unknown) => e)).toMatchObject({ code: "57014" });
});

// ---------------------------------------------------------------- the page

const sample: Pick<LinkView, "documents" | "authorizations" | "offers"> = {
  offers: [], // Task 25: tests/unit/funding/offers.test.ts
  documents: [
    { requestId: 21, title: "Bank statements", status: "needed", reason: null, plainText: false },
    { requestId: 22, title: "Voided check", status: "replace", reason: "The page is cut off", plainText: false },
    { requestId: 23, title: "Signed letter", status: "needed", reason: null, plainText: true },
    { requestId: 24, title: "Photo ID", status: "received", reason: null, plainText: false },
    { requestId: 25, title: "Tax return", status: "accepted", reason: null, plainText: false },
  ],
  authorizations: [
    { requestId: 31, kind: "data_sharing", title: "Sharing your application", body: "I agree that my application may be shared.", scope: { details: [{ label: LINK_COPY.scopeLenderClasses, value: "Banks" }], figures: [] }, done: false },
    { requestId: 32, kind: "application", title: "Your application", body: "I confirm these figures.", scope: { details: [], figures: [{ label: LINK_COPY.figureMonthlyRevenue, value: "$40,000.00" }] }, done: false },
    { requestId: 33, kind: "texts", title: "Text messages", body: "I agree to receive texts about my file.", scope: { details: [], figures: [] }, done: false },
    { requestId: 34, kind: "data_sharing", title: "Sharing with named lenders", body: "I agree to share with the lenders named.", scope: null, done: false },
    { requestId: 35, kind: "e_records", title: "Electronic records", body: "I agree to receive records electronically.", scope: { details: [], figures: [] }, done: true },
  ],
};
const markup = renderToStaticMarkup(createElement(LinkPage, sample));
const count = (pattern: RegExp) => markup.match(pattern)?.length ?? 0;

test("the page lists what is needed with an upload for each open item, and never offers a received file back", () => {
  expect(count(/<h1/g)).toBe(0); // the page's one h1 is in page.tsx
  expect(markup).toContain(`>${LINK_COPY.needed}</h2>`);
  expect(markup).toContain(`>${LINK_COPY.authorizations}</h2>`);
  expect(count(/type="file"/g)).toBe(3); // needed, replace and the letter
  expect(count(/accept="\.pdf,\.jpg,\.jpeg,\.png,\.heic"/g)).toBe(2);
  expect(count(/accept="\.pdf,\.jpg,\.jpeg,\.png,\.heic,\.txt"/g)).toBe(1); // a letter may be plain text
  expect(markup).toContain(LINK_COPY.replace);
  expect(markup).toContain("The page is cut off");
  for (const status of [LINK_COPY.statusNeeded, LINK_COPY.statusReceived, LINK_COPY.statusAccepted]) expect(markup).toContain(status);
  expect(markup).not.toMatch(/<a |<img|download/); // nothing to open or download
  expect(count(/role="status"/g)).toBeGreaterThanOrEqual(3); // each upload says how it goes, politely
});

test("each authorization is its own unticked box with its text; the texts box says it is not a condition; a box the page cannot say in full has no tick", () => {
  expect(count(/type="checkbox"/g)).toBe(3); // data sharing, application, texts: not the blocked one, not the one already given
  expect(markup).not.toMatch(/checked=""/);
  for (const { body } of sample.authorizations) expect(markup).toContain(body);
  expect(count(new RegExp(LINK_COPY.notConditional, "g"))).toBe(1);
  expect(markup).toContain(LINK_COPY.applicationLead);
  expect(markup).toContain("$40,000.00");
  expect(count(new RegExp(LINK_COPY.cannotAgree, "g"))).toBe(1);
  expect(count(new RegExp(LINK_COPY.agreed, "g"))).toBe(1);
  expect(markup).toContain(LINK_COPY.authorizationLead);
});

// Task 36 (FR58): one Confirm for every ticked box; each box keeps its own tick, its text and its recipients
test("the boxes share one form and one Confirm my choices button; each tick carries its own box's id", () => {
  const start = markup.indexOf('aria-labelledby="link-authorizations"');
  const section = markup.slice(start, markup.indexOf("</section>", start));
  expect(section.match(/<form/g)).toHaveLength(1);
  expect(section).toMatch(/<form[^>]*method="post"/);
  expect(section.match(/type="submit"/g)).toHaveLength(1);
  expect(LINK_COPY.confirm).toBe("Confirm my choices");
  expect(count(new RegExp(LINK_COPY.confirm, "g"))).toBe(1);
  const ticks = [...section.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)].map((m) => m[0]);
  expect(ticks.map((t) => [t.match(/name="([^"]+)"/)?.[1], t.match(/value="([^"]+)"/)?.[1]])).toEqual([["accepted", "31"], ["accepted", "32"], ["accepted", "33"]]);
  expect(count(/role="status"/g)).toBeGreaterThanOrEqual(4); // each upload's, and one for the boxes' result
});

test("a progress line at the top names the link's own steps in order, each done or to do from the link's state", () => {
  const steps = (props: Pick<LinkView, "documents" | "authorizations" | "offers">) => {
    const html = renderToStaticMarkup(createElement(LinkPage, props));
    const list = html.match(/<ol[^>]*aria-label="Your steps"[^>]*>([\s\S]*?)<\/ol>/)?.[1] ?? "";
    return [...list.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, ""));
  };
  expect(markup.indexOf('aria-label="Your steps"')).toBeGreaterThan(-1);
  expect(markup.indexOf('aria-label="Your steps"')).toBeLessThan(markup.indexOf("<section"));
  expect(steps(sample)).toEqual([`${LINK_COPY.stepAgree}: ${LINK_COPY.stepToDo}`, `${LINK_COPY.stepUpload}: ${LINK_COPY.stepToDo}`]);
  const done = {
    documents: sample.documents.map((d) => ({ ...d, status: "received" as const })),
    authorizations: sample.authorizations.map((a) => ({ ...a, done: true })),
    offers: [],
  };
  expect(steps(done)).toEqual([`${LINK_COPY.stepAgree}: ${LINK_COPY.stepDone}`, `${LINK_COPY.stepUpload}: ${LINK_COPY.stepDone}`]);
  expect(steps({ ...done, authorizations: [] })).toEqual([`${LINK_COPY.stepUpload}: ${LINK_COPY.stepDone}`]); // a step the link does not have is not shown
  expect(steps({ documents: [], authorizations: [], offers: [] })).toEqual([]);
  // the sections follow the steps: agree, then upload
  expect(markup.indexOf(`>${LINK_COPY.authorizations}</h2>`)).toBeLessThan(markup.indexOf(`>${LINK_COPY.needed}</h2>`));
});

test("the page copy passes the claims check: no tool name, no promise", () => {
  const words = markup.replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/g, " ");
  expect(claimProblems(words)).toEqual([]);
  expect(claimProblems(LINK_COPY.description)).toEqual([]);
  expect(LINK_COPY.description).toBe("Your document checklist.");
});

// fix round 1, M3: a box the page cannot say in full cannot be agreed here, so it does not hold Agree at To do; the offer step is done once
// an offer is chosen, or once no offer is left open (each declined or expired)
test("the steps line: Agree counts only the boxes the client can agree to; Choose your offer is done once nothing is left to choose", () => {
  const stepsOf = (props: Pick<LinkView, "documents" | "authorizations" | "offers">) => {
    const html = renderToStaticMarkup(createElement(LinkPage, props));
    const list = html.match(/<ol[^>]*aria-label="Your steps"[^>]*>([\s\S]*?)<\/ol>/)?.[1] ?? "";
    return [...list.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, ""));
  };
  const blocked = sample.authorizations.find((a) => a.scope === null)!; // box 34: lenders the page cannot name
  const given = { ...sample.authorizations[0]!, done: true };
  const agree = (done: boolean) => `${LINK_COPY.stepAgree}: ${done ? LINK_COPY.stepDone : LINK_COPY.stepToDo}`;
  const choose = (done: boolean) => `${LINK_COPY.stepOffer}: ${done ? LINK_COPY.stepDone : LINK_COPY.stepToDo}`;
  expect(stepsOf({ documents: [], authorizations: [given, blocked], offers: [] })).toEqual([agree(true)]);
  expect(stepsOf({ documents: [], authorizations: [{ ...given, done: false }, blocked], offers: [] })).toEqual([agree(false)]);

  const none = { lenderFeesCents: null, payoffCents: null, termText: null, factorRate: null, aprBp: null, aprBasis: null, holdbackBp: null };
  const offer = (id: number, choice: OfferView["choice"], expired = false): OfferView => ({ id, lender: `Lender ${id} (Demo)`, hasDisclosure: false, figures: [], stated: none, choice, expired, paymentCents: null, monthly: null, onCall: null });
  const offers = (list: OfferView[]) => stepsOf({ documents: [], authorizations: [], offers: list });
  expect(offers([offer(1, null)])).toEqual([choose(false)]);
  expect(offers([offer(1, "accepted"), offer(2, null)])).toEqual([choose(true)]); // chosen
  expect(offers([offer(1, "declined"), offer(2, null)])).toEqual([choose(false)]); // another is still open to choose
  expect(offers([offer(1, "declined"), offer(2, "declined")])).toEqual([choose(true)]); // every offer declined
  expect(offers([offer(1, "declined"), offer(2, null, true)])).toEqual([choose(true)]); // declined or expired: none left open
  expect(offers([offer(1, null, true)])).toEqual([choose(true)]);
});

// ---------------------------------------------------------------- the authorization route

// A POST as a browser sends it, with the body's length declared.
const posted = (route: string, body: string, headers: Record<string, string> = {}) =>
  new Request(`http://localhost:3000/d/${TOKEN}${route}`, { method: "POST", body, headers: { "content-length": String(Buffer.byteLength(body)), ...headers } });
const tick = (body: unknown, headers: Record<string, string> = {}) =>
  authorize(posted("/authorizations", JSON.stringify(body), headers), { params: Promise.resolve({ token: TOKEN }) });

const BOXES = [
  { id: 24, authorization_kind: "data_sharing", scope: { lender_classes: ["Banks"] } },
  { id: 25, authorization_kind: "texts", scope: {} },
];

test("one Confirm records each ticked box on its own, with the token's hash, the first forwarded IP and the user agent; an unticked box is not sent", async () => {
  fake.ok("rpc.document_link_resolve", [LIVE]);
  fake.ok("document_requests.select", BOXES);
  fake.ok("rpc.link_authorize", 99);
  const response = await tick({ requestIds: [24, 25], accepted: true }, { "x-forwarded-for": "203.0.113.7, 10.0.0.1", "user-agent": "Test browser 1.0" });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ agreed: [24, 25], failed: [] });
  // one record per box: box 26, left unticked on the page, is not in the body and gets none
  expect(fake.all("rpc.link_authorize").map((c) => c.payload)).toEqual(
    [24, 25].map((id) => ({ p_client_id: 7, p_token_hash: tokenHash(TOKEN), p_request_id: id, p_ip: "203.0.113.7", p_user_agent: "Test browser 1.0" })),
  );
  const { filters } = fake.one("document_requests.select");
  expect(filters).toContainEqual(["eq", "link_id", 3]);
  expect(filters).toContainEqual(["in", "id", [24, 25]]);
  expect(filters).toContainEqual(["eq", "kind", "authorization"]);
});

test("a box the database refuses is answered as failed on its own, and the others are still recorded; its text is never sent or logged", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  fake.ok("rpc.document_link_resolve", [LIVE]);
  fake.ok("document_requests.select", BOXES);
  fake.okOnce("rpc.link_authorize", 99);
  fake.fail("rpc.link_authorize", { code: "22023", message: "request not found" });
  const response = await tick({ requestIds: [24, 25], accepted: true });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toEqual({ agreed: [24], failed: [25] });
  expect(JSON.stringify(body)).not.toContain("request not found");
  expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
  expect(JSON.stringify(log.mock.calls)).not.toContain("request not found");
});

test("the route refuses, as Not found and without recording anything, a box the page cannot say in full, one that is not this link's, a body that is not a list of ticks, and a dead link", async () => {
  fake.ok("rpc.document_link_resolve", [LIVE]);
  fake.ok("document_requests.select", BOXES);
  const many = Array.from({ length: LINK_MAX_ITEMS + 1 }, (_, i) => i + 1);
  for (const body of [
    { requestIds: [24], accepted: false },
    { requestIds: ["24"], accepted: true },
    { requestIds: [0], accepted: true },
    { requestIds: [], accepted: true },
    { requestIds: many, accepted: true },
    { requestId: 24, accepted: true }, // the one-box body is gone
    {},
    "tick",
  ]) {
    const response = await tick(body);
    expect(response.status, JSON.stringify(body).slice(0, 60)).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Not found" });
  }
  // a box of another link (or of none) among the ticks: the select finds fewer rows than were sent
  expect((await tick({ requestIds: [24, 25, 77], accepted: true })).status).toBe(404);
  // a box whose lenders the page cannot name
  fake.ok("document_requests.select", [BOXES[0], { id: 26, authorization_kind: "data_sharing", scope: { lender_ids: [4] } }]);
  expect((await tick({ requestIds: [24, 26], accepted: true })).status).toBe(404);
  fake.ok("rpc.document_link_resolve", []);
  expect((await tick({ requestIds: [24], accepted: true })).status).toBe(404);
  expect(fake.all("rpc.link_authorize")).toEqual([]);
});

// F2-B (§5.2 (c)): the fee agreement is initialled and signed (the sign route), never agreed with a tick
test("F2-B: a tick for the fee agreement is Not found, and nothing is recorded", async () => {
  fake.ok("rpc.document_link_resolve", [LIVE]);
  fake.ok("document_requests.select", [BOXES[0], { id: 27, authorization_kind: "fee_terms", scope: { fee_bp: 1000, fee_basis: "funded_amount", due_business_days: 2, late_cents_per_business_day: 2500, late_max_business_days: 100, agreement_version: 1 } }]);
  expect((await tick({ requestIds: [24, 27], accepted: true })).status).toBe(404);
  expect(fake.all("rpc.link_authorize")).toEqual([]);
});

test("the same box ticked twice in one body is recorded once", async () => {
  fake.ok("rpc.document_link_resolve", [LIVE]);
  fake.ok("document_requests.select", [BOXES[1]]);
  fake.ok("rpc.link_authorize", 99);
  expect(await (await tick({ requestIds: [25, 25], accepted: true })).json()).toEqual({ agreed: [25], failed: [] });
  expect(fake.all("rpc.link_authorize")).toHaveLength(1);
});

test("a body with no declared length, or over 4096 bytes, is Not found before anything is read or looked up", async () => {
  fake.ok("rpc.document_link_resolve", [LIVE]);
  const routes = [
    { call: authorize, route: "/authorizations", body: { requestIds: [24], accepted: true } },
    { call: beginUpload, route: "/files", body: { requestId: 21, mime: "application/pdf", size: 100 } },
  ];
  for (const { call, route, body } of routes) {
    const text = JSON.stringify(body);
    const chunked = new Request(`http://localhost:3000/d/${TOKEN}${route}`, { method: "POST", body: text }); // no content-length
    const big = JSON.stringify({ ...body, padding: "x".repeat(5000) });
    for (const request of [
      chunked,
      posted(route, big),
      posted(route, text, { "content-length": "4097" }),
      posted(route, text, { "content-length": "100000" }),
      posted(route, text, { "content-length": "12abc" }),
      posted(route, text, { "content-length": "-1" }),
    ]) {
      const response = await call(request, { params: Promise.resolve({ token: TOKEN }) });
      expect(response.status, `${route} ${request.headers.get("content-length")}`).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({ error: "Not found" });
    }
  }
  expect(fake.calls).toEqual([]); // not even the token was looked up

  // 4096 bytes is still read: the token is looked up (this one is dead, so Not found)
  fake.ok("rpc.document_link_resolve", []);
  const atLimit = posted("/authorizations", JSON.stringify({ requestIds: [24], accepted: true }), { "content-length": "4096" });
  expect((await authorize(atLimit, { params: Promise.resolve({ token: TOKEN }) })).status).toBe(404);
  expect(fake.calls).toHaveLength(1);
});

// ---------------------------------------------------------------- what the page's script carries

// The value imports of a file inside src (types are erased), followed to every file they reach. Packages are not followed: none of
// them holds this app's word lists.
function reached(entry: string): Set<string> {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = readFileSync(file, "utf8");
    const specs = [
      ...source.matchAll(/^(?:import|export)\s+(?!type\s)(?:[^;"'`]*?\sfrom\s+)?["']([^"']+)["']/gm),
      ...source.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g),
    ].map((m) => m[1]!);
    for (const spec of specs) {
      const base = spec.startsWith("@/") ? join("src", spec.slice(2)) : spec.startsWith(".") ? join(dirname(file), spec) : null;
      if (!base) continue;
      const found = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")].find((f) => existsSync(f) && statSync(f).isFile());
      if (!found) throw new Error(`${file} imports ${spec}, which the guard cannot find`);
      visit(found.replaceAll("\\", "/"));
    }
  };
  visit(entry);
  return seen;
}
const WORD_LISTS = ["src/lib/funding/claims.ts", "src/lib/funding/sensitive.ts", "src/lib/proposals/modules.ts"];

test("the link page's browser code reaches none of the modules that hold the tool and module word lists", () => {
  for (const entry of ["src/components/funding/link-page.tsx", "src/app/(public)/d/[token]/error.tsx"]) {
    const files = reached(entry);
    expect([...files].filter((f) => WORD_LISTS.includes(f)), entry).toEqual([]);
    expect(files.has("src/lib/funding/link-copy.ts"), entry).toBe(true); // the walk follows "@/" imports
  }
  expect([...reached("src/components/funding/link-page.tsx")]).toEqual(expect.arrayContaining(["src/lib/vault/files.ts", "src/lib/funding/itin.ts"]));
  // the guard itself: it does find them from the files that use them, through re-exports and relative paths
  expect([...reached("src/lib/funding/templates.ts")]).toEqual(expect.arrayContaining(["src/lib/funding/claims.ts", "src/lib/proposals/modules.ts"]));
  expect([...reached("src/lib/funding/sensitive.ts")]).toContain("src/lib/funding/itin.ts");
});

// C479 (Task F1-2j, task-f1-8-review.md M2): the scope words and the kept signed text are pure and live where the demo seed can import
// them (scripts run outside the Next.js server, where "server-only" throws); link.ts gives the same functions on
const SIGNED_TEXT_MODULE = "src/lib/vault/link-text.ts";
const serverOnly = (file: string) => /^\s*import\s+["']server-only["']/m.test(readFileSync(file, "utf8"));

test("C479: describeScope and signedApplicationText live in a module that reaches no server-only code; link.ts gives the same ones", async () => {
  expect(existsSync(SIGNED_TEXT_MODULE)).toBe(true);
  expect([...reached(SIGNED_TEXT_MODULE)].filter(serverOnly)).toEqual([]);
  expect(readFileSync(SIGNED_TEXT_MODULE, "utf8")).not.toMatch(/["'](server-only|next\/[^"']*|@\/lib\/supabase\/[^"']*)["']/);
  const text = await import("@/lib/vault/link-text");
  expect(text.describeScope).toBe(describeScope);
  expect(text.signedApplicationText).toBe(signedApplicationText);
  // the guard itself: link.ts is server-only
  expect([...reached("src/lib/vault/link.ts")].filter(serverOnly)).toContain("src/lib/vault/link.ts");
});

// C452 (Task F1-2f, F1-4 re-review N2): the preferences save takes null for a question left as it is (step 2 sends null for a question with
// no held box), so an opt-out made elsewhere while the page is open is never answered again; a value that is neither is Not found
test("C452: the preferences route passes null on as leave it as it is; anything but yes, no or null is refused", async () => {
  const save = (body: unknown) => preferences(posted("/preferences", JSON.stringify(body)), { params: Promise.resolve({ token: TOKEN }) });
  fake.ok("rpc.document_link_resolve", [LIVE]);
  fake.ok("rpc.link_preferences_set", null);
  expect(await (await save({ emailMarketing: null, texts: false })).json()).toEqual({ ok: true });
  expect(fake.one("rpc.link_preferences_set").payload).toEqual({ p_client_id: 7, p_token_hash: tokenHash(TOKEN), p_email_marketing: null, p_texts: false });
  fake.calls = [];
  for (const body of [{ emailMarketing: "yes", texts: false }, { texts: false }, { emailMarketing: true, texts: 0 }]) {
    expect((await save(body)).status, JSON.stringify(body)).toBe(404);
  }
  expect(fake.all("rpc.link_preferences_set")).toEqual([]);
});

// C449 (Task F1-2f, F1-4 review M2): the browser code of the private link (/d/) and of the online application (/apply) reaches neither
// server-only list: the module registry (modules.ts: product, roadmap and evidence words) nor the tool words (claims.ts). It does need the
// steps' schemas and notes (intake.ts, §11.2, §11.3) with their own refusal of identity and card numbers (sensitive.ts: patterns the server
// and the database run too, which the forms' messages rely on), so `fold` lives in an import-free module of its own.
const SERVER_ONLY_LISTS = ["src/lib/funding/claims.ts", "src/lib/proposals/modules.ts"];
const isClient = (file: string) => /^\s*["']use client["']/.test(readFileSync(file, "utf8"));

test("C449: no client module of the /d/ or /apply pages reaches the module registry or the tool words", () => {
  const pages = ["src/app/(public)/d/[token]/page.tsx", "src/app/(public)/d/[token]/error.tsx", "src/app/(public)/apply/[client]/page.tsx"];
  const clients = [...new Set(pages.flatMap((page) => [...reached(page)]))].filter(isClient).sort();
  // the walk finds the pages' client modules: the application's steps, the link page, the portal's footer
  expect(clients).toEqual(
    expect.arrayContaining([
      "src/components/funding/apply/step-one.tsx",
      "src/components/funding/apply/application-steps.tsx",
      "src/components/funding/apply/sign-step.tsx",
      "src/components/funding/link-page.tsx",
      "src/components/funding/portal-footer.tsx",
    ]),
  );
  for (const client of clients) expect([...reached(client)].filter((f) => SERVER_ONLY_LISTS.includes(f)), client).toEqual([]);
  // the guard itself: the schemas still reach their sensitive-number check, and claims.ts still reaches fold through modules.ts' re-export
  expect([...reached("src/components/funding/apply/step-one.tsx")]).toContain("src/lib/funding/sensitive.ts");
  expect([...reached("src/lib/funding/claims.ts")]).toContain("src/lib/proposals/modules.ts");
});

// C442: a stip leaves the client's link when its submission ends (declined, withdrawn, or another lender funded the file), so the page never
// asks for an item no lender is waiting for; the funded lender's own conditions stay
test("C442: linkView leaves out a stip whose submission ended; the funded lender's stip stays", async () => {
  const stip = (id: number, title: string, submission: { id: number; status: string }) => ({
    id, kind: "stip", status: "needed", reason: null, title, class: "business_document", authorization_kind: null, scope: {}, authorization_texts: null,
    submission_stips: { submissions: submission },
  });
  fake.ok("document_requests.select", [
    { id: 21, kind: "document", status: "needed", reason: null, title: "Bank statements", class: "bank_statement", authorization_kind: null, scope: {}, authorization_texts: null, submission_stips: null },
    stip(22, "Declined lender's letter", { id: 5, status: "declined" }),
    stip(23, "Withdrawn lender's letter", { id: 6, status: "withdrawn" }),
    stip(24, "Another lender's check", { id: 8, status: "offer" }),
    stip(25, "Funded lender's voided check", { id: 7, status: "funded" }),
  ]);
  fake.ok("submissions.select", [{ id: 7 }]); // the file's funded submission
  fake.ok("rpc.client_module_on", false); // no offers read here
  const view = await linkView(scopedDb(client(), 7), { linkId: 3, business: "Hartley Bakery", contactId: 11, opportunityId: 13, timeZone: "America/Chicago" });
  expect(view.documents.map((d) => d.requestId)).toEqual([21, 25]);
  expect(fake.one("submissions.select").filters).toEqual(expect.arrayContaining([["eq", "opportunity_id", 13], ["eq", "status", "funded"]]));
});
