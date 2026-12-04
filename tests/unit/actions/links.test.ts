import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("@/lib/funding/fee-agreement-server", async () => ({ getFeeAgreement: vi.fn(async () => (await import("../../fixtures/funding/acme-agreement")).ACME_AGREEMENT) }));
// Task 84c (EN153): the new link's token is issued with the service role; the same fake records it
vi.mock("@/lib/supabase/admin", async () => {
  const { fake } = await import("./fake-supabase");
  return { createAdminSupabase: () => fake.client() };
});

import { type LinkRow, LinkPanel } from "@/components/funding/link-panel";
import { startRenewal } from "@/lib/actions/renewals";
import { askApplication, askFeeAgreement, askLenderConsent, createDocumentLink, reviewDocumentRequest, revokeAuthorization, turnOffDocumentLink } from "@/lib/actions/links";
import {
  AUTH_KINDS,
  AUTH_SCOPE_KEYS,
  AUTH_SCOPE_REQUIRED,
  DATA_CLASS_WORDS,
  FUNDING_PRODUCTS,
  givenGrants,
  inForce,
  LENDER_CLASS_WORDS,
} from "@/lib/funding/authorizations";
import { claimProblems } from "@/lib/funding/claims";
import { ACME_AGREEMENT } from "../../fixtures/funding/acme-agreement";
import { getFeeAgreement } from "@/lib/funding/fee-agreement-server";
import { LINK_MAX_ITEMS } from "@/lib/funding/thresholds";
import { isLinkToken, tokenHash } from "@/lib/proposals/token";
import { checklistRequests, classForTitle } from "@/lib/vault/files";
import { fake, textOf } from "./fake-supabase";

// The staff side of the document link (Funding Task 13): make a link with its requested documents and authorizations, review what the
// client uploads, turn a link off, and record a client's revocation.
const M = "11111111-1111-1111-1111-111111111111";
const COPY_REFUSED = "Copy link is for demo clients and clients without the lender hub. Send the email instead.";
const NOW = new Date("2026-10-09T15:00:00Z");
const base = { client_id: 7, contact_id: 5, opportunity_id: 21 };
const documents = [
  { title: "3 to 6 months of business bank statements, all pages", class: "bank_statement" as const },
  { title: "A government ID for every owner", class: "identity" as const },
];
const link = (extra: Partial<Parameters<typeof createDocumentLink>[0]> = {}) => createDocumentLink({ ...base, documents, authorizations: [], ...extra });
const sharing = { kind: "data_sharing" as const, scope: { lender_classes: ["Banks and SBA lenders"], data_classes: ["Bank statements"] } };
const summary = (scope: Record<string, unknown>) => ({ kind: "share_summary" as const, scope: { target_client_id: 9, target_name: "Trifecta Funding", reports: false, ...scope } });
const invalidOnly = (fieldErrors: Record<string, unknown>) => ({ ok: false, error: "Check the highlighted fields.", fieldErrors });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  fake.reset();
  fake.user = { id: M };
  fake.ok("rpc.document_link_create", 41);
  fake.ok("authorization_texts.select", AUTH_KINDS.map((kind) => ({ kind })));
  fake.ok("clients.select", { name: "Trifecta Funding" });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------- making a link

test("a new link expires in 14 days and its reminder is due in 2", async () => {
  expect(await link()).toMatchObject({ ok: true });
  expect(fake.one("rpc.document_link_create").payload).toMatchObject({
    p_expires_at: "2026-10-23T15:00:00.000Z",
    p_due_at: "2026-10-11T15:00:00.000Z",
  });
});

test("the token is returned once, its hash is issued by the server for the new link, and the member's call never names it (EN153)", async () => {
  const error = vi.spyOn(console, "error");
  const log = vi.spyOn(console, "log");
  const result = await link();
  if (!result.ok) throw new Error(result.error);
  const token = /^\/d\/(.+)$/.exec(result.data.link)?.[1] ?? "";
  expect(isLinkToken(token)).toBe(true);
  expect(fake.one("rpc.document_link_create").payload).not.toHaveProperty("p_token_hash");
  expect(fake.one("rpc.document_link_issue_token").payload).toEqual({
    p_client_id: 7,
    p_link_id: 41,
    p_token_hash: tokenHash(token),
    p_expires_at: "2026-10-23T15:00:00.000Z",
  });
  expect(JSON.stringify(fake.calls)).not.toContain(token);
  expect([...error.mock.calls, ...log.mock.calls].flat().join(" ")).not.toContain(token);
  const again = await link();
  expect(again.ok && again.data.link).not.toBe(result.data.link); // every link has its own token
});

// EN154: a link whose token the server could not issue is turned off at once (no later offer or stip lands on it), and the member is
// told in words
test("when the server cannot issue the token, the link is turned off and the member is told", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("rpc.document_link_issue_token", { code: "XX000", message: "boom" });
  expect(await link()).toEqual({ ok: false, error: "The link could not be made, so it was turned off. Try again." });
  const off = fake.one("document_links.update");
  expect(off.payload).toEqual({ revoked_at: NOW.toISOString() });
  expect(off.filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "id", 41], ["is", "revoked_at", null]]));
});

test("the items go to the database as asked: documents in order, then each authorization with its typed scope", async () => {
  await link({ opportunity_id: 21, authorizations: [sharing, { kind: "credit_pull", scope: { pull_type: "soft" } }, { kind: "texts", scope: {} }] });
  expect(fake.one("rpc.document_link_create").payload).toMatchObject({
    p_client_id: 7,
    p_contact_id: 5,
    p_opportunity_id: 21,
    p_items: [
      { kind: "document", title: documents[0]!.title, class: "bank_statement" },
      { kind: "document", title: documents[1]!.title, class: "identity" },
      { kind: "authorization", authorization_kind: "data_sharing", scope: sharing.scope },
      { kind: "authorization", authorization_kind: "credit_pull", scope: { pull_type: "soft" } },
      { kind: "authorization", authorization_kind: "texts", scope: {} },
    ],
  });
});

test("only one reminder task is created: the database function's", async () => {
  await link();
  expect(fake.calls.filter((c) => c.key.startsWith("tasks."))).toEqual([]);
  expect(fake.all("rpc.document_link_create")).toHaveLength(1);
});

test("a requested title or a replace reason that names a tool or promises approval is a field error, before any call", async () => {
  const titled = await link({ documents: [documents[0]!, { title: "Bank statements for our AI review", class: "bank_statement" }] });
  expect(titled).toEqual(invalidOnly({ "documents.1.title": claimProblems("Bank statements for our AI review")[0] }));
  const promised = await reviewDocumentRequest({ id: 3, status: "replace", reason: "Send page 2 and approval is guaranteed" });
  expect(promised).toEqual(invalidOnly({ reason: claimProblems("Send page 2 and approval is guaranteed")[0] }));
  expect(fake.calls).toEqual([]);
});

test("a link asks for 1 to LINK_MAX_ITEMS items, documents and authorizations together", async () => {
  const many = Array.from({ length: LINK_MAX_ITEMS }, (_, i) => ({ title: `Page ${i + 1}`, class: "business_document" as const }));
  expect(await link({ documents: [] })).toMatchObject({ ok: false, fieldErrors: { documents: "Choose at least one document or authorization" } });
  expect(await link({ documents: many, authorizations: [{ kind: "texts", scope: {} }] })).toMatchObject({
    ok: false,
    fieldErrors: { documents: `A link asks for at most ${LINK_MAX_ITEMS} items` },
  });
  expect(fake.calls).toEqual([]);
  expect(await link({ documents: many })).toMatchObject({ ok: true });
});

test("a document is one of the classes a client uploads", async () => {
  expect(await link({ documents: [{ title: "Broker kit", class: "broker_kit" as "identity" }] })).toMatchObject({
    ok: false,
    fieldErrors: { "documents.0.class": "Choose a type" },
  });
  expect(fake.calls).toEqual([]);
});

// ---------------------------------------------------------------- every scope value typed (Task 11 fix round 2, FR27, FR28)

test.each([
  ["a pull type other than soft or hard", { kind: "credit_pull", scope: { pull_type: "medium" } }, "authorizations.0.scope.pull_type"],
  ["no pull type", { kind: "credit_pull", scope: {} }, "authorizations.0.scope.pull_type"],
  ["reports as a word", summary({ reports: "yes" }), "authorizations.0.scope.reports"],
  ["a lender class as a code", { kind: "data_sharing", scope: { lender_classes: ["mca"] } }, "authorizations.0.scope.lender_classes.0"],
  ["a data class off the list", { kind: "data_sharing", scope: { lender_classes: ["Card issuers"], data_classes: ["bank_statement"] } }, "authorizations.0.scope.data_classes.0"],
  ["an empty list of lenders", { kind: "data_sharing", scope: { lender_classes: [] } }, "authorizations.0.scope.lender_classes"],
  ["lender ids with no names to say them by", { kind: "data_sharing", scope: { lender_classes: ["Card issuers"], lender_ids: [4] } }, "authorizations.0.scope.lender_ids"],
  ["lender names with no ids", { kind: "data_sharing", scope: { lender_names: ["Example Capital (Demo)"] } }, "authorizations.0.scope.lender_ids"],
  // fix round 1, M1: the client reads the names
  ["a lender name that names a tool", { kind: "data_sharing", scope: { lender_ids: [4], lender_names: ["Instant Approval AI Capital"] } }, "authorizations.0.scope.lender_names.0"],
  ["a lender name that promises", { kind: "credit_pull", scope: { pull_type: "soft", lender_ids: [4], lender_names: ["Guaranteed Funding Co"] } }, "authorizations.0.scope.lender_names.0"],
  ["more lender ids than names", { kind: "credit_pull", scope: { pull_type: "soft", lender_ids: [4, 5], lender_names: ["Example Capital (Demo)"] } }, "authorizations.0.scope.lender_ids"],
  ["no recipient on a data-sharing box", { kind: "data_sharing", scope: { data_classes: ["Bank statements"] } }, "authorizations.0.scope.lender_classes"],
  ["no issuer and no lender on an application", { kind: "application", scope: { product: "Term loan" } }, "authorizations.0.scope.issuer"],
  ["a card application with lenders but no issuer", { kind: "application", scope: { product: "0% card", lender_ids: [4], lender_names: ["Example Capital (Demo)"] } }, "authorizations.0.scope.issuer"],
  ["a product as a code", { kind: "application", scope: { issuer: "First Street Bank", product: "mca" } }, "authorizations.0.scope.product"],
  ["a product with an underscore", { kind: "application", scope: { issuer: "First Street Bank", product: "Term_loan" } }, "authorizations.0.scope.product"],
  ["an issuer that promises", { kind: "application", scope: { issuer: "Guaranteed Approval Bank", product: "Term loan" } }, "authorizations.0.scope.issuer"],
  ["no product", { kind: "application", scope: { issuer: "First Street Bank" } }, "authorizations.0.scope.product"],
  ["a figure in dollars, not whole cents", { kind: "application", scope: { issuer: "First Street Bank", product: "Term loan", attested: { monthly_revenue_stated: 4500.5 } } }, "authorizations.0.scope.attested.monthly_revenue_stated"],
  ["a negative figure", { kind: "application", scope: { issuer: "First Street Bank", product: "Term loan", attested: { monthly_debt_stated: -1 } } }, "authorizations.0.scope.attested.monthly_debt_stated"],
  ["an unreadable figure", { kind: "application", scope: { issuer: "First Street Bank", product: "Term loan", attested: { monthly_debt_stated: null } } }, "authorizations.0.scope.attested.monthly_debt_stated"],
  ["a figure that is not attested", { kind: "application", scope: { issuer: "First Street Bank", product: "Term loan", attested: { credit_score: 700 } } }, "authorizations.0.scope.attested"],
  ["an empty attestation", { kind: "application", scope: { issuer: "First Street Bank", product: "Term loan", attested: {} } }, "authorizations.0.scope.attested"],
  ["a target that is not an id", summary({ target_client_id: "9" }), "authorizations.0.scope.target_client_id"],
  ["no target name", { kind: "share_summary", scope: { target_client_id: 9, reports: true } }, "authorizations.0.scope.target_name"],
  ["the link's own client as the target", summary({ target_client_id: 7 }), "authorizations.0.scope.target_client_id"],
  ["a scope on a kind that takes none", { kind: "texts", scope: { pull_type: "soft" } }, "authorizations.0.scope"],
  ["an unknown kind", { kind: "payday", scope: {} }, "authorizations.0.kind"],
  // FX-0 (C397): the fee consent names the fee
  ["a fee consent with no fee", { kind: "fee_terms", scope: {} }, "authorizations.0.scope.fee_cents"],
  ["a fee percent without what it is of", { kind: "fee_terms", scope: { fee_bp: 300 } }, "authorizations.0.scope.fee_basis"],
  ["a fee as an amount and a percent", { kind: "fee_terms", scope: { fee_cents: 150000, fee_bp: 300, fee_basis: "net_disbursed" } }, "authorizations.0.scope.fee_cents"],
  ["a fee over 50 percent", { kind: "fee_terms", scope: { fee_bp: 5001, fee_basis: "net_disbursed" } }, "authorizations.0.scope.fee_bp"],
  ["a fee percent finer than a basis point", { kind: "fee_terms", scope: { fee_bp: 250.5, fee_basis: "net_disbursed" } }, "authorizations.0.scope.fee_bp"],
  ["a fee of something else", { kind: "fee_terms", scope: { fee_bp: 300, fee_basis: "requested_amount" } }, "authorizations.0.scope.fee_basis"],
  ["a negative fee", { kind: "fee_terms", scope: { fee_cents: -1 } }, "authorizations.0.scope.fee_cents"],
])("%s is a field error, before any call", async (_, authorization, path) => {
  const result = await link({ authorizations: [authorization as never] });
  expect(result).toMatchObject({ ok: false, fieldErrors: { [path]: expect.any(String) } });
  expect(fake.calls).toEqual([]);
});

test("FX-0 (C397): the fee consent goes as typed, an amount or a percent of what it is of; a caller without money access is told who sets it", async () => {
  const fee = (scope: Record<string, unknown>) => ({ kind: "fee_terms" as const, scope });
  for (const scope of [{ fee_cents: 150000 }, { fee_cents: 0 }, { fee_bp: 300, fee_basis: "net_disbursed" }, { fee_bp: 250, fee_basis: "funded_amount" }]) {
    fake.reset();
    fake.user = { id: M };
    fake.ok("rpc.document_link_create", 41);
    fake.ok("authorization_texts.select", AUTH_KINDS.map((kind) => ({ kind })));
    expect(await link({ authorizations: [fee(scope)] }), JSON.stringify(scope)).toMatchObject({ ok: true });
    expect(fake.one("rpc.document_link_create").payload).toMatchObject({ p_items: expect.arrayContaining([{ kind: "authorization", authorization_kind: "fee_terms", scope }]) });
  }
  fake.fail("rpc.document_link_create", { code: "CR007", message: "Only owners, admins and staff with money access set the client's fee." });
  expect(await link({ authorizations: [fee({ fee_cents: 150000 })] })).toEqual({
    ok: false,
    error: "Only owners, admins and staff with money access set the client's fee. Leave Fee terms out, or ask one of them.",
  });
});

// Broker P0 Task 13: before the broker publishes its agreement, a link that asks for it is refused in words, before any database call
test("refuses the fee agreement before one is published", async () => {
  vi.mocked(getFeeAgreement).mockResolvedValueOnce(null);
  fake.user = { id: M };
  expect(await link({ authorizations: [{ kind: "fee_terms", scope: { ...ACME_AGREEMENT.terms } }] })).toEqual({
    ok: false,
    error: "Publish your fee agreement first. Ask support to set it up.",
  });
  expect(fake.calls).toEqual([]);
});

// F2-B (funding F-2 spec §5.2 (b)): the fee agreement is its exact terms, needing no published fee text (the database makes the agreement's
// own on first use); "Another fee" takes none of the 4 agreement keys, and with no other fee text the database's words are said
test("F2-B: the fee agreement goes as its exact terms with no fee text published; another fee refuses the agreement's keys", async () => {
  const agreement = { kind: "fee_terms" as const, scope: { ...ACME_AGREEMENT.terms } };
  fake.user = { id: M };
  fake.ok("rpc.document_link_create", 41);
  fake.ok("authorization_texts.select", []); // no fee text at all
  expect(await link({ authorizations: [agreement] })).toMatchObject({ ok: true });
  expect(fake.one("rpc.document_link_create").payload).toMatchObject({ p_items: expect.arrayContaining([{ kind: "authorization", authorization_kind: "fee_terms", scope: ACME_AGREEMENT.terms }]) });
  for (const scope of [
    { fee_bp: 300, fee_basis: "funded_amount", due_business_days: 2 },
    { fee_bp: 300, fee_basis: "funded_amount", late_cents_per_business_day: 2500, late_max_business_days: 100 },
    { ...ACME_AGREEMENT.terms, fee_bp: 300 },
    { ...ACME_AGREEMENT.terms, agreement_version: 2 },
    { ...ACME_AGREEMENT.terms, due_business_days: 31 },
    { ...ACME_AGREEMENT.terms, late_max_business_days: 0 },
  ]) {
    fake.reset();
    const result = await link({ authorizations: [{ kind: "fee_terms", scope }] });
    expect(result, JSON.stringify(scope)).toMatchObject({ ok: false, fieldErrors: expect.any(Object) });
    expect(fake.calls).toEqual([]);
  }
  fake.reset();
  fake.user = { id: M };
  fake.ok("authorization_texts.select", [{ kind: "fee_terms" }]);
  fake.fail("rpc.document_link_create", { code: "FN011", message: "No other fee text is published. Ask an owner to publish one in Settings › Authorizations." });
  expect(await link({ authorizations: [{ kind: "fee_terms", scope: { fee_bp: 300, fee_basis: "funded_amount" } }] })).toEqual({
    ok: false,
    error: "No other fee text is published. Ask an owner to publish one in Settings › Authorizations.",
  });
});

test("FX-0 (FR59): only someone who may set the client's fee is offered the Fee terms box; anyone else is told who sets it", () => {
  const panel = (canSetFee: boolean) =>
    textOf(
      renderToStaticMarkup(
        createElement(LinkPanel, {
          clientId: 7, contactId: 5, opportunityId: 21, business: "Trifecta Funding", firstName: "Robin", checklist: [], publishedKinds: ["fee_terms", "texts"],
          targets: [], figures: {}, product: null, canReview: true, canSetFee, links: [], grants: [],
        }),
      ),
    );
  expect(panel(true)).toContain("Fee terms");
  const staff = panel(false);
  expect(staff).toContain("Text messages");
  expect(staff).not.toMatch(/Fee terms(?! are)/);
  expect(staff).toContain("Fee terms are set by owners, admins and staff with money access.");
});

test("attested figures need the deal they are for", async () => {
  const application = { kind: "application" as const, scope: { issuer: "First Street Bank", product: "Term loan", attested: { monthly_revenue_stated: 4500000 } } };
  expect(await link({ opportunity_id: null, authorizations: [application] })).toMatchObject({
    ok: false,
    fieldErrors: { "authorizations.0.scope.attested": "Attested figures need a deal: make the link from the deal." },
  });
  expect(fake.calls).toEqual([]);
  expect(await link({ authorizations: [application] })).toMatchObject({ ok: true });
});

test("the TypeScript allow-list types every key: a key outside it, or a missing required key, is refused (the integration test ties both lists to SQL)", async () => {
  const good: Record<string, Record<string, unknown>> = {
    data_sharing: sharing.scope,
    credit_pull: { pull_type: "hard" },
    application: { issuer: "First Street Bank", product: "Term loan" },
    fee_terms: { fee_cents: 150000 },
    share_summary: summary({}).scope,
  };
  for (const kind of AUTH_KINDS) {
    const scope = good[kind] ?? {};
    expect(await link({ authorizations: [{ kind, scope }] }), kind).toMatchObject({ ok: true });
    expect(await link({ authorizations: [{ kind, scope: { ...scope, signer: { name: "Someone" } } }] }), kind).toMatchObject({ ok: false });
    for (const key of AUTH_SCOPE_REQUIRED[kind]) {
      expect(AUTH_SCOPE_KEYS[kind]).toContain(key);
      const without = Object.fromEntries(Object.entries(scope).filter(([name]) => name !== key));
      expect(await link({ authorizations: [{ kind, scope: without }] }), `${kind} without ${key}`).toMatchObject({ ok: false });
    }
  }
});

test("FR28: the summary names the receiving business by its own name, read from the database", async () => {
  expect(await link({ authorizations: [summary({ reports: true })] })).toMatchObject({ ok: true });
  expect(fake.one("clients.select").filters).toEqual(expect.arrayContaining([["eq", "id", 9], ["eq", "pack_key", "funding"]])); // M3
  expect(fake.one("rpc.document_link_create").payload).toMatchObject({
    p_items: expect.arrayContaining([{ kind: "authorization", authorization_kind: "share_summary", scope: { target_client_id: 9, target_name: "Trifecta Funding", reports: true } }]),
  });
  fake.reset();
  fake.user = { id: M };
  fake.ok("authorization_texts.select", [{ kind: "share_summary" }]);
  fake.ok("clients.select", { name: "Trifecta Funding LLC" });
  expect(await link({ authorizations: [summary({})] })).toEqual(
    invalidOnly({ "authorizations.0.scope.target_client_id": "Choose the business again: its name has changed." }),
  );
  fake.ok("clients.select", null);
  expect(await link({ authorizations: [summary({})] })).toEqual(invalidOnly({ "authorizations.0.scope.target_client_id": "Choose a business you work with." }));
  expect(fake.all("rpc.document_link_create")).toEqual([]);
});

test("an authorization whose text is not published yet is named before any write", async () => {
  fake.ok("authorization_texts.select", [{ kind: "texts" }]);
  expect(await link({ authorizations: [{ kind: "texts", scope: {} }, sharing] })).toEqual(
    invalidOnly({ "authorizations.1.kind": "Publish the Sharing with lenders text first, under Settings, Authorizations." }),
  );
  expect(fake.all("rpc.document_link_create")).toEqual([]);
});

test("database refusals show plain words, never the database text", async () => {
  fake.fail("rpc.document_link_create", { code: "22023", message: "the deal is not the contact's" });
  expect(await link()).toEqual({ ok: false, error: "The link could not be made. Check the deal, the contact and each authorization's details, then try again." });
  fake.fail("rpc.document_link_create", { code: "CR020", message: "sensitive" });
  expect(await link()).toEqual({ ok: false, error: "Sensitive number: store it in the vault" });
  fake.fail("rpc.document_request_review", { code: "22023", message: "accept a received file, or ask to replace it with a reason" });
  expect(await reviewDocumentRequest({ id: 3, status: "accepted", reason: "" })).toEqual({
    ok: false,
    error: "Only a file the client has finished uploading can be accepted or sent back.",
  });
  // FR32: only those who can open the file review it
  fake.fail("rpc.document_request_review", { code: "CR007", message: "only someone who can open the file reviews it" });
  expect(await reviewDocumentRequest({ id: 3, status: "accepted", reason: "" })).toEqual({
    ok: false,
    error: "Only owners, admins and staff with vault access can review files.",
  });
});

// ---------------------------------------------------------------- reviewing, turning off

test("Please replace needs a reason", async () => {
  expect(await reviewDocumentRequest({ id: 3, status: "replace", reason: "  " })).toEqual(invalidOnly({ reason: "Say what to replace and why" }));
  expect(fake.calls).toEqual([]);
  expect(await reviewDocumentRequest({ id: 3, status: "replace", reason: " Page 2 is missing " })).toEqual({ ok: true, data: { id: 3 } });
  expect(fake.one("rpc.document_request_review").payload).toEqual({ p_request_id: 3, p_status: "replace", p_reason: "Page 2 is missing" });
});

test("Turn off link sets the time once; a link already off says so", async () => {
  fake.ok("document_links.update", [{ id: 41 }]);
  expect(await turnOffDocumentLink({ id: 41 })).toEqual({ ok: true, data: { id: 41 } });
  const call = fake.one("document_links.update");
  expect(call.payload).toEqual({ revoked_at: NOW.toISOString() });
  expect(call.filters).toEqual([["eq", "id", 41], ["is", "revoked_at", null]]);
  fake.ok("document_links.update", []);
  expect(await turnOffDocumentLink({ id: 41 })).toEqual({ ok: false, error: "The link is already off." });
});

// ---------------------------------------------------------------- revoking (FR25)

const grant = { id: 30, client_id: 7, contact_id: 5, kind: "data_sharing", status: "granted", revokes_id: null, captured_at: "2026-10-01T10:00:00+00:00" };
const revocation = (at: string, revokes: number) => ({ id: 31, client_id: 7, contact_id: 5, kind: "data_sharing", status: "revoked", revokes_id: revokes, captured_at: at });

test("a grant in force is revoked with the note", async () => {
  fake.okOnce("authorizations.select", grant);
  fake.okOnce("authorizations.select", []);
  fake.ok("rpc.authorization_revoke", 32);
  expect(await revokeAuthorization({ id: 30, note: " Client called " })).toEqual({ ok: true, data: { id: 32 } });
  expect(fake.one("rpc.authorization_revoke").payload).toEqual({ p_authorization_id: 30, p_note: "Client called" });
});

test("FR25: a grant already withdrawn, directly or by a later revocation of its kind, is not revoked again", async () => {
  for (const rows of [[revocation("2026-10-02T10:00:00+00:00", 29)], [revocation("2026-10-01T09:00:00+00:00", 30)]]) {
    fake.reset();
    fake.user = { id: M };
    fake.okOnce("authorizations.select", grant);
    fake.okOnce("authorizations.select", rows);
    expect(await revokeAuthorization({ id: 30, note: "" })).toEqual({ ok: false, error: "This authorization is no longer in force, so there is nothing to revoke." });
    expect(fake.all("rpc.authorization_revoke")).toEqual([]);
  }
  fake.reset();
  fake.user = { id: M };
  fake.okOnce("authorizations.select", grant);
  fake.okOnce("authorizations.select", []);
  fake.fail("rpc.authorization_revoke", { code: "22023", message: "only a grant still in force can be revoked" });
  expect(await revokeAuthorization({ id: 30, note: "" })).toEqual({ ok: false, error: "This authorization is no longer in force, so there is nothing to revoke." });
});

test("inForce reads FR25 as the database does", () => {
  expect(inForce(grant, [])).toBe(true);
  expect(inForce(grant, [revocation("2026-10-01T09:00:00+00:00", 29)])).toBe(true); // an earlier revocation of an older grant
  expect(inForce(grant, [revocation("2026-10-01T09:00:00+00:00", 30)])).toBe(false); // one pointing at it
  expect(inForce(grant, [revocation("2026-10-02T10:00:00+00:00", 29)])).toBe(false); // a later one of the same contact and kind
  expect(inForce(grant, [{ ...revocation("2026-10-02T10:00:00+00:00", 29), kind: "texts" }])).toBe(true);
  expect(inForce({ ...grant, contact_id: null }, [])).toBe(false); // a deleted contact's grant is never in force
  expect(inForce({ ...grant, status: "revoked" }, [])).toBe(false);
});

// EN901 (I1): a fee consent's revocation withdraws only fee consents of its own sort: revoking an older 3% fee after the fee agreement was
// signed leaves the agreement in force, as private.authorization_in_force reads it now
test("EN901 I1: revoking another fee leaves the fee agreement in force, and the reverse", () => {
  const terms = { fee_bp: 1000, fee_basis: "funded_amount", due_business_days: 2, late_cents_per_business_day: 2500, late_max_business_days: 100, agreement_version: 1 };
  const fee = (id: number, at: string, scope: Record<string, unknown>, over: Record<string, unknown> = {}) =>
    ({ id, contact_id: 7, kind: "fee_terms", status: "granted", revokes_id: null as number | null, captured_at: at, scope, ...over });
  const other = fee(1, "2026-10-01T09:00:00+00:00", { fee_bp: 300, fee_basis: "funded_amount" });
  const agreement = fee(2, "2026-10-02T09:00:00+00:00", terms);
  const otherRevoked = fee(3, "2026-10-03T09:00:00+00:00", other.scope, { status: "revoked", revokes_id: 1 });
  expect(inForce(agreement, [other, agreement, otherRevoked])).toBe(true);
  expect(inForce(other, [other, agreement, otherRevoked])).toBe(false);
  const agreementRevoked = fee(4, "2026-10-04T09:00:00+00:00", terms, { status: "revoked", revokes_id: 2 });
  const laterOther = fee(5, "2026-10-01T10:00:00+00:00", { fee_cents: 150000 });
  expect(inForce(laterOther, [laterOther, agreementRevoked])).toBe(true); // the agreement's revocation leaves another fee alone
  expect(inForce(agreement, [agreement, agreementRevoked])).toBe(false);
});

// ---------------------------------------------------------------- the words the client reads, and the checklist prefill

test("the kinds of lender and of data are plain words that pass the claims check", () => {
  for (const words of [...LENDER_CLASS_WORDS, ...DATA_CLASS_WORDS]) {
    expect(claimProblems(words), words).toEqual([]);
    expect(words).toMatch(/^[A-Z]/);
    expect(words.length).toBeLessThanOrEqual(60);
  }
});

test("a requested document's class comes from its title (FC34)", () => {
  expect(classForTitle("3 to 6 months of business bank statements, all pages")).toBe("bank_statement");
  expect(classForTitle("A government ID for every owner")).toBe("identity");
  expect(classForTitle("A photo ID")).toBe("identity");
  expect(classForTitle("The last business tax return")).toBe("tax_return");
  expect(classForTitle("Your credit report")).toBe("credit_report");
  expect(classForTitle("The operating agreement")).toBe("business_document");
  expect(classForTitle("Idaho registration")).toBe("business_document");
});

test("the stage checklist's Collect items become the requests offered, conditional ones unticked", () => {
  expect(
    checklistRequests([
      "Collect the EIN confirmation letter",
      "Collect a government ID for every owner",
      "Get the owner's credit report authorization",
      "SBA deal: collect SBA Forms 1919 and 413 and the lender's list",
      "Send the client the document link",
    ]),
  ).toEqual([
    { title: "The EIN confirmation letter", class: "business_document", checked: true },
    { title: "A government ID for every owner", class: "identity", checked: true },
    { title: "SBA deal: SBA Forms 1919 and 413 and the lender's list", class: "business_document", checked: false },
  ]);
});

// ---------------------------------------------------------------- fix round 1

test("FR29, FR36, FR37: the products are the funding pack's product options, merchant cash advance and revenue-based financing among them", () => {
  const pack = JSON.parse(readFileSync("packs/overlays/funding.json", "utf8")) as { fields: { object: string; key: string; options?: string[] }[] };
  expect([...FUNDING_PRODUCTS]).toEqual(pack.fields.find((f) => f.object === "opportunity" && f.key === "product")!.options);
  expect(FUNDING_PRODUCTS).toEqual(expect.arrayContaining(["Merchant cash advance", "Revenue-based financing"]));
  for (const product of FUNDING_PRODUCTS) expect(claimProblems(product), product).toEqual([]);
});

test("FR36, FR37: an application for a merchant cash advance or revenue-based financing goes through; an off-list product and a promise are still refused before any call", async () => {
  const application = (issuer: string, product: string) => [{ kind: "application" as const, scope: { issuer, product } }];
  expect(await link({ authorizations: application("First Street Bank", "Factoring") })).toEqual(
    invalidOnly({ "authorizations.0.scope.product": "Choose the product from the list" }),
  );
  expect(await link({ authorizations: application("Guaranteed MCA Funding", "Merchant cash advance") })).toEqual(
    invalidOnly({ "authorizations.0.scope.issuer": '"guaranteed" promises a result. Remove it.' }),
  );
  expect(fake.calls).toEqual([]);
  for (const [issuer, product] of [["Fast MCA Funding", "Merchant cash advance"], ["Merchant Cash Partners", "Merchant cash advance"], ["Revenue-based Capital", "Revenue-based financing"], ["chase", "Business credit card"]]) {
    fake.calls = [];
    expect(await link({ authorizations: application(issuer!, product!) }), issuer).toMatchObject({ ok: true });
    expect((fake.one("rpc.document_link_create").payload as { p_items: unknown[] }).p_items, issuer).toContainEqual({ kind: "authorization", authorization_kind: "application", scope: { issuer, product } });
  }
});

test("FR36, FR37: the kinds of lender include merchant cash advance and revenue-based financing providers", () => {
  expect(LENDER_CLASS_WORDS).toEqual(expect.arrayContaining(["Merchant cash advance providers", "Revenue-based financing providers"]));
});

// Task 24 carry 5: a box may name the client's own lenders (ids and the names the client reads); the names are the lenders' names now.
const NAMED = { lender_ids: [4, 5], lender_names: ["Example Capital (Demo)", "Sample Funding (Demo)"] };

test("carry 5: data sharing, credit pull and application may name the client's lenders, by the names the database holds now", async () => {
  fake.ok("lenders.select", [{ id: 4, name: "Example Capital (Demo)" }, { id: 5, name: "Sample Funding (Demo)" }]);
  const boxes = [
    { kind: "data_sharing" as const, scope: { ...NAMED } },
    { kind: "credit_pull" as const, scope: { pull_type: "soft", ...NAMED } },
    { kind: "application" as const, scope: { product: "Merchant cash advance", ...NAMED } },
  ];
  expect(await link({ authorizations: boxes })).toMatchObject({ ok: true });
  expect((fake.one("rpc.document_link_create").payload as { p_items: unknown[] }).p_items).toEqual(
    expect.arrayContaining(boxes.map((b) => ({ kind: "authorization", authorization_kind: b.kind, scope: b.scope }))),
  );
  expect(fake.all("lenders.select")[0]!.filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["in", "id", [4, 5]]]));
});

test("fix round 2: a lender name refused by the claims check names that lender in its message", async () => {
  const result = await link({ authorizations: [{ kind: "data_sharing", scope: { lender_ids: [4], lender_names: ["Instant Approval AI Capital"] } }] });
  expect(result).toEqual(invalidOnly({ "authorizations.0.scope.lender_names.0": `Instant Approval AI Capital: ${claimProblems("Instant Approval AI Capital")[0]}` }));
});

test("carry 5: a lender of another client, or one renamed since the form was opened, is a field error before the link is made", async () => {
  const sharing = [{ kind: "data_sharing" as const, scope: { ...NAMED } }];
  fake.ok("lenders.select", [{ id: 4, name: "Example Capital (Demo)" }]); // 5 is not this client's
  expect(await link({ authorizations: sharing })).toEqual(invalidOnly({ "authorizations.0.scope.lender_ids": "Choose the lenders again: one is not a lender of this client." }));
  fake.ok("lenders.select", [{ id: 4, name: "Example Capital (Demo)" }, { id: 5, name: "Sample Funding LLC" }]);
  expect(await link({ authorizations: sharing })).toEqual(invalidOnly({ "authorizations.0.scope.lender_ids": "Choose the lenders again: a name has changed." }));
  expect(fake.all("rpc.document_link_create")).toEqual([]);
});

test("M6: every key of a fully filled scope is on its kind's allow-list, and the action takes it", async () => {
  fake.ok("lenders.select", [{ id: 4, name: "Example Capital (Demo)" }, { id: 5, name: "Sample Funding (Demo)" }]);
  const full: Record<string, Record<string, unknown>> = {
    data_sharing: { lender_classes: ["Banks and SBA lenders"], data_classes: ["Bank statements", "Tax returns"], ...NAMED },
    credit_pull: { pull_type: "soft", ...NAMED },
    application: {
      issuer: "First Street Bank",
      product: "Term loan",
      ...NAMED,
      attested: { monthly_revenue_stated: 4500000, annual_income_stated: 9000000, monthly_debt_stated: 125050 },
    },
    fee_terms: { fee_bp: 250, fee_basis: "funded_amount" },
    share_summary: summary({ reports: true }).scope,
  };
  for (const kind of AUTH_KINDS) {
    const scope = full[kind] ?? {};
    for (const key of Object.keys(scope)) expect(AUTH_SCOPE_KEYS[kind], `${kind}.${key}`).toContain(key);
    expect(await link({ authorizations: [{ kind, scope }] }), kind).toMatchObject({ ok: true });
  }
});

test("I3: a deal lists its own grants and those given on no deal; the contact lists them all; each in force or not (FR25)", () => {
  const row = (id: number, opportunity_id: number | null, at: string, extra: object = {}) => ({
    id, contact_id: 5, opportunity_id, kind: "data_sharing", status: "granted", revokes_id: null, captured_at: at, ...extra,
  });
  const all = [
    row(1, 21, "2026-10-01T10:00:00+00:00"),
    row(2, null, "2026-10-02T10:00:00+00:00", { kind: "texts" }),
    row(3, 22, "2026-10-03T10:00:00+00:00", { kind: "fee_terms" }),
    row(4, 21, "2026-10-04T10:00:00+00:00", { status: "revoked", revokes_id: 1 }),
  ];
  expect(givenGrants(all, 21)).toEqual([
    { id: 2, kind: "texts", captured_at: "2026-10-02T10:00:00+00:00", inForce: true },
    { id: 1, kind: "data_sharing", captured_at: "2026-10-01T10:00:00+00:00", inForce: false },
  ]);
  expect(givenGrants(all).map((g) => [g.id, g.inForce])).toEqual([[3, true], [2, true], [1, false]]);
});

test("FR32 and M2: Accept only for a received file, and only for those who can open it; the others are told who can", () => {
  const links: LinkRow[] = [
    {
      id: 1,
      made: "Oct 9, 2026",
      expires: "Oct 23, 2026",
      state: "active",
      requests: [
        { id: 11, kind: "document", title: "Lease", status: "received", reason: null },
        { id: 12, kind: "document", title: "Voided check", status: "replace", reason: "Blurry" },
        { id: 13, kind: "document", title: "Photo ID", status: "accepted", reason: null },
        { id: 14, kind: "document", title: "Tax return", status: "needed", reason: null },
      ],
    },
  ];
  const panel = (canReview: boolean) =>
    renderToStaticMarkup(
      createElement(LinkPanel, {
        clientId: 7, contactId: 5, opportunityId: 21, business: "Trifecta Funding", firstName: "Robin", checklist: [], publishedKinds: [],
        targets: [], figures: {}, product: null, canReview, links, grants: [],
      }),
    );
  const reviewer = panel(true);
  expect(reviewer.match(/aria-label="Accept [^"]+"/g)).toEqual(['aria-label="Accept Lease"']);
  expect(reviewer.match(/Please replace/g)).toHaveLength(2); // the received lease and the accepted ID
  expect(reviewer).not.toContain("Ask someone with vault access");
  const staff = panel(false);
  expect(staff).not.toMatch(/aria-label="Accept |Please replace/);
  expect(staff.match(/Ask someone with vault access to review it\./g)).toHaveLength(3); // received, sent back, accepted; not the one still needed
});


// Task F1-2b (funding spec §14.2, §14.3): a document asked from the catalogue carries its item key, so what the client sends can be matched to
// what the file is missing and a reminder to what it asks for; a typed title alone carries none
test("a document from the catalogue carries its item key to the database; one typed by hand carries none", async () => {
  await link({ documents: [{ ...documents[0]!, item_key: "bank_statements" }, documents[1]!] });
  expect((fake.one("rpc.document_link_create").payload as { p_items: unknown[] }).p_items).toEqual([
    { kind: "document", title: documents[0]!.title, class: "bank_statement", item_key: "bank_statements" },
    { kind: "document", title: documents[1]!.title, class: "identity" },
  ]);
});

test("an item key outside the catalogue, or the identity numbers (never an upload), is a field error before any call", async () => {
  for (const item_key of ["selfie", "details"]) {
    fake.reset();
    expect(await link({ documents: [{ ...documents[0]!, item_key }] }), item_key).toMatchObject({ ok: false, fieldErrors: { "documents.0.item_key": "Choose an item from the list, or none" } });
    expect(fake.calls, item_key).toEqual([]);
  }
});

// F2-B (§5.2 (b), §16): Ask Dana asks the fee agreement through fee_agreement_ask (its refusals are its own plain words); on a demo client
// only, the link's path comes back once, a token row of its own (link_token_add), so a link sent before keeps working
test("F2-B: askFeeAgreement asks through fee_agreement_ask; a link to copy only on a demo client", async () => {
  fake.user = { id: M };
  fake.ok("rpc.fee_agreement_ask", 41);
  expect(await askFeeAgreement({ opportunity_id: 21 })).toEqual({ ok: true, data: { link: null } });
  expect(fake.one("rpc.fee_agreement_ask").payload).toEqual({ p_opportunity_id: 21 });
  expect(fake.all("rpc.link_token_add")).toEqual([]);
  fake.ok("opportunities.select", { client_id: 7, contact_id: 5 });
  fake.ok("rpc.client_is_demo", false);
  fake.allModulesOn(7); // EN904: the lender hub on, so the email is the way
  expect(await askFeeAgreement({ opportunity_id: 21, copy: true })).toEqual({ ok: false, error: COPY_REFUSED });
  expect(fake.all("rpc.link_token_add")).toEqual([]);
  fake.ok("rpc.client_is_demo", true);
  fake.ok("rpc.link_token_add", null);
  const made = await askFeeAgreement({ opportunity_id: 21, copy: true });
  expect(made).toMatchObject({ ok: true, data: { link: expect.stringMatching(/^\/d\/[A-Za-z0-9_-]{43}$/) } });
  const token = (made as { data: { link: string } }).data.link.slice(3);
  expect(fake.one("rpc.link_token_add").payload).toEqual({ p_client_id: 7, p_link_id: 41, p_token_hash: tokenHash(token), p_reason: "staff" });
  fake.fail("rpc.fee_agreement_ask", { code: "22023", message: "Dana already signed the fee agreement." });
  expect(await askFeeAgreement({ opportunity_id: 21 })).toEqual({ ok: false, error: "Dana already signed the fee agreement." });
});

// F2-H (Must fix 1): Send the application and the staff form ask through application_ask (the applicant's open link, or one made now); a link
// not issued yet is issued at once by the server (a token nobody holds), one already issued is left as it is; on a demo client (or no lender
// hub) the link's path comes back once instead, as Copy link
test("F2-H: askApplication asks through application_ask and issues a link this press made", async () => {
  fake.user = { id: M };
  fake.ok("opportunities.select", { client_id: 7 });
  fake.ok("rpc.application_ask", 33);
  fake.ok("document_links.select", { issued_at: null, expires_at: "2026-10-23T15:00:00.000Z" });
  fake.ok("rpc.document_link_issue_token", null);
  expect(await askApplication({ opportunity_id: 21 })).toEqual({ ok: true, data: { link: null } });
  expect(fake.one("rpc.application_ask").payload).toEqual({ p_opportunity_id: 21 });
  expect(fake.one("rpc.document_link_issue_token").payload).toMatchObject({ p_link_id: 33, p_expires_at: "2026-10-23T15:00:00.000Z" });
  expect(fake.all("rpc.link_token_add")).toEqual([]);
  fake.calls.length = 0;
  fake.ok("document_links.select", { issued_at: "2026-10-09T14:00:00.000Z", expires_at: "2026-10-23T15:00:00.000Z" });
  expect(await askApplication({ opportunity_id: 21 })).toEqual({ ok: true, data: { link: null } });
  expect(fake.all("rpc.document_link_issue_token")).toEqual([]); // a link already issued keeps its token
  fake.fail("rpc.application_ask", { code: "22023", message: "The application is sent on an open business funding file." });
  expect(await askApplication({ opportunity_id: 21 })).toEqual({ ok: false, error: "The application is sent on an open business funding file." });
});

test("F2-H: askApplication's Copy link, only where no client email can go, checked before anything is asked", async () => {
  fake.user = { id: M };
  fake.ok("opportunities.select", { client_id: 7 });
  fake.ok("rpc.client_is_demo", false);
  fake.allModulesOn(7);
  expect(await askApplication({ opportunity_id: 21, copy: true })).toEqual({ ok: false, error: COPY_REFUSED });
  expect(fake.all("rpc.application_ask")).toEqual([]);
  fake.ok("rpc.client_is_demo", true);
  fake.ok("rpc.application_ask", 33);
  fake.ok("rpc.link_token_add", null);
  expect(await askApplication({ opportunity_id: 21, copy: true })).toMatchObject({ ok: true, data: { link: expect.stringMatching(/^\/d\//) } });
  expect(fake.one("rpc.link_token_add").payload).toMatchObject({ p_link_id: 33, p_reason: "staff" });
  expect(fake.all("rpc.document_link_issue_token")).toEqual([]);
});

// Ruling EN938: Copy link wherever a client email can never really go: a typed demo client, a client without the lender hub, and a demo
// agency's client (agencies.is_demo: its sends are recorded "Demo: not sent", EN283), read as EN283 reads it
test("EN938: a demo agency's client gets the applicant's link to copy, with the lender hub on and no demo prospect", async () => {
  fake.user = { id: M };
  fake.ok("opportunities.select", { client_id: 7 });
  fake.ok("rpc.client_is_demo", false);
  fake.allModulesOn(7);
  fake.ok("clients.select", { agencies: { is_demo: true } });
  fake.ok("rpc.application_ask", 33);
  fake.ok("rpc.link_token_add", null);
  expect(await askApplication({ opportunity_id: 21, copy: true })).toMatchObject({ ok: true, data: { link: expect.stringMatching(/^\/d\/[A-Za-z0-9_-]{43}$/) } });
  expect(fake.one("rpc.link_token_add").payload).toMatchObject({ p_link_id: 33, p_reason: "staff" });
  // the agency is not the demo workspace: the email is the way, and nothing is asked
  fake.calls.length = 0;
  fake.ok("clients.select", { agencies: { is_demo: false } });
  expect(await askApplication({ opportunity_id: 21, copy: true })).toEqual({ ok: false, error: COPY_REFUSED });
  expect(fake.all("rpc.application_ask")).toEqual([]);
});

// F2-H (Must fix 2): Ask Dana to allow these lenders: one lenders_consent_ask for every lender named (a card's, one per issuer); its refusals
// are its own plain words; Copy link as the other asks
test("F2-H: askLenderConsent asks once for every lender, a card once per issuer", async () => {
  fake.user = { id: M };
  fake.ok("opportunities.select", { client_id: 7 });
  fake.ok("rpc.lenders_consent_ask", 41);
  const lenders = [{ lender_id: 3, issuer: null }, { lender_id: 4, issuer: null }];
  expect(await askLenderConsent({ opportunity_id: 21, product: "Merchant cash advance", lenders })).toEqual({ ok: true, data: { link: null } });
  expect(fake.all("rpc.lenders_consent_ask").map((c) => c.payload)).toEqual([{ p_opportunity_id: 21, p_product: "Merchant cash advance", p_lender_ids: [3, 4], p_issuer: null }]);
  fake.calls.length = 0;
  const cards = [{ lender_id: 3, issuer: "Pier Bank" }, { lender_id: 4, issuer: "Cove Bank" }, { lender_id: 5, issuer: "Pier Bank" }];
  await askLenderConsent({ opportunity_id: 21, product: "Business credit card", lenders: cards });
  expect(fake.all("rpc.lenders_consent_ask").map((c) => { const p = c.payload as Record<string, unknown>; return [p.p_lender_ids, p.p_issuer]; })).toEqual([[[3, 5], "Pier Bank"], [[4], "Cove Bank"]]);
  fake.fail("rpc.lenders_consent_ask", { code: "22023", message: "Publish the application authorization text first, under Settings, Authorizations." });
  expect(await askLenderConsent({ opportunity_id: 21, product: "Merchant cash advance", lenders })).toEqual({
    ok: false,
    error: "Publish the application authorization text first, under Settings, Authorizations.",
  });
  // the client reads the issuer as typed (FR29): a promise is refused before anything is asked
  fake.calls.length = 0;
  expect(await askLenderConsent({ opportunity_id: 21, product: "Business credit card", lenders: [{ lender_id: 3, issuer: "Guaranteed approval bank" }] })).toMatchObject({ ok: false });
  expect(fake.all("rpc.lenders_consent_ask")).toEqual([]);
  fake.ok("rpc.lenders_consent_ask", 41);
  fake.ok("rpc.client_is_demo", true);
  fake.ok("rpc.link_token_add", null);
  expect(await askLenderConsent({ opportunity_id: 21, product: "Merchant cash advance", lenders, copy: true })).toMatchObject({ ok: true, data: { link: expect.stringMatching(/^\/d\//) } });
  expect(fake.one("rpc.link_token_add").payload).toMatchObject({ p_link_id: 41, p_reason: "staff" });
});

// EN901 (M11): Copy link is a demo client's only, checked before anything is asked; (M12) the agreement's key is never a document's
test("EN901 M11: a link to copy on a client that is not a demo asks nothing", async () => {
  fake.user = { id: M };
  fake.ok("opportunities.select", { client_id: 7, contact_id: 5 });
  fake.ok("rpc.client_is_demo", false);
  fake.allModulesOn(7);
  expect(await askFeeAgreement({ opportunity_id: 21, copy: true })).toEqual({ ok: false, error: COPY_REFUSED });
  expect(fake.all("rpc.fee_agreement_ask")).toEqual([]);
});

// EN904: a client without the lender hub sends no client email (client_message_approve needs it), so the agreement's link is copied there too
test("EN904: on a client without the lender hub, Ask Dana gives the agreement's link to copy", async () => {
  fake.user = { id: M };
  fake.ok("opportunities.select", { client_id: 7, contact_id: 5 });
  fake.ok("rpc.client_is_demo", false);
  fake.ok("rpc.client_entitlements", [{ client_id: 7, all_modules: false, modules: [], usage: {} }]);
  fake.ok("rpc.fee_agreement_ask", 41);
  fake.ok("rpc.link_token_add", null);
  const made = await askFeeAgreement({ opportunity_id: 21, copy: true });
  expect(made).toMatchObject({ ok: true, data: { link: expect.stringMatching(/^\/d\/[A-Za-z0-9_-]{43}$/) } });
  expect(fake.one("rpc.link_token_add").payload).toMatchObject({ p_link_id: 41, p_reason: "staff" });
});

test("EN901 M12: a document never asks for the fee agreement (it is signed, on its own request)", async () => {
  const result = await link({ documents: [{ title: "Fee agreement", class: "business_document", item_key: "fee_agreement" }] });
  expect(result).toMatchObject({ ok: false, fieldErrors: { "documents.0.item_key": expect.any(String) } });
  expect(fake.calls).toEqual([]);
});

// F2-H (Must fix 1): Start the renewal's new deal has its applicant link (renewal_start makes it); the server issues it at once, and the
// renewal is made whatever the link's answer (no contact, no link: its Send the application makes one later)
test("F2-H: startRenewal issues the renewal's applicant link", async () => {
  fake.user = { id: M };
  fake.ok("rpc.renewal_start", 88);
  fake.ok("opportunities.select", { client_id: 7 });
  fake.ok("rpc.application_ask", 34);
  fake.ok("document_links.select", { issued_at: null, expires_at: "2026-10-23T15:00:00.000Z" });
  fake.ok("rpc.document_link_issue_token", null);
  expect(await startRenewal({ opportunity_id: 21 })).toEqual({ ok: true, data: { id: 88 } });
  expect(fake.one("rpc.application_ask").payload).toEqual({ p_opportunity_id: 88 });
  expect(fake.one("rpc.document_link_issue_token").payload).toMatchObject({ p_link_id: 34 });
  fake.fail("rpc.application_ask", { code: "22023", message: "Add a contact to this deal first." });
  expect(await startRenewal({ opportunity_id: 21 })).toEqual({ ok: true, data: { id: 88 } });
});
