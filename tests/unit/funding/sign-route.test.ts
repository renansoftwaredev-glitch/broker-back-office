import { randomBytes } from "node:crypto";
import { beforeEach, expect, test, vi } from "vitest";
import { FakeSupabase } from "../actions/fake-supabase";

// Task F1-2d (funding spec §12, bar d): the portal's POST /d/[token]/sign refuses before it writes anything. The service-role client is a
// fake that records every query: a refusal makes no write, no request, no document and no token.
process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // FC7: this run's own KEK
const admin = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => admin.client }));
// ES-2a fix round 3 (P1): the route's post limit is counted per link and address in the integration tests (funding-signing); here every
// post is the first of its minute
vi.mock("@/lib/funding/fee-agreement-server", async () => ({ getFeeAgreement: vi.fn(async () => (await import("../../fixtures/funding/acme-agreement")).ACME_AGREEMENT) }));
vi.mock("@/lib/signing/link", async (actual) => ({ ...(await actual<typeof import("@/lib/signing/link")>()), portalPostTooMany: () => false }));

import { POST } from "@/app/(public)/d/[token]/sign/route";
import { APPLICATION_TITLE, CERTIFICATION } from "@/lib/funding/application-pdf";
import { composeApplication, shownHash } from "@/lib/funding/application-server";
import { ACME_AGREEMENT } from "../../fixtures/funding/acme-agreement";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { portalDisclosureText } from "@/lib/signing/disclosure";
import { portalDisclosure } from "@/lib/signing/steps";
import { scopedDb } from "@/lib/sync/scoped-db";

const APP = "http://localhost:3100";
const TOKEN = "Portal_sign_fixture_token".padEnd(43, "0");
const fake = new FakeSupabase();
const LIVE = { link_id: 3, client_id: 7, contact_id: 11, opportunity_id: 13, business: "Trifecta Funding", timezone: "America/New_York" };
const BOXES = [
  { id: 21, kind: "authorization", status: "needed", authorization_kind: "data_sharing", scope: { lender_classes: ["Term loan lenders"] }, authorization_texts: { title: "Share my application", body: "Send it to business lenders.\n\nWe name each lender first." } },
  { id: 22, kind: "authorization", status: "needed", authorization_kind: "credit_pull", scope: { pull_type: "soft" }, authorization_texts: { title: "A soft credit check on me", body: "It does not change my credit score." } },
  { id: 23, kind: "application", status: "needed", authorization_kind: null, scope: {}, authorization_texts: null },
];
const GOOD = { requestIds: [21, 22], eRecords: true, name: "Dee Test" };

beforeEach(() => {
  fake.reset();
  admin.client = fake.client();
  vi.stubEnv("APP_URL", APP);
  fake.ok("rpc.document_link_resolve", [LIVE]);
  fake.ok("document_requests.select", BOXES);
  fake.ok("opportunities.select", { contact_id: 11, company_id: null, custom: { amount_requested: 6_000_000 } });
  fake.ok("contacts.select", { id: 11, first_name: "Dee", last_name: "Test", email: "dee@example.test", phone: null, custom: {}, company_id: null });
  fake.ok("vault_values.select", []);
});

function post(body: unknown, headers: Record<string, string> = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return POST(
    new Request(`${APP}/d/${TOKEN}/sign`, {
      method: "POST",
      body: text,
      headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(text)), origin: "null", ...headers },
    }),
    { params: Promise.resolve({ token: TOKEN }) },
  );
}
// C478 (Task F1-2j): `shown` is required, so a post that is to pass the check carries the hash of what the page shows now (the fake's
// answers and disclosure, as the route builds them again); the calls that reads makes are cleared
async function shownNow(): Promise<string> {
  const db = scopedDb(fake.client() as unknown as Parameters<typeof scopedDb>[0], 7);
  const shown = shownHash((await composeApplication(db, 13, "Trifecta Funding")).text, (await portalDisclosure(db, "Trifecta Funding")).lines);
  fake.calls = [];
  return shown;
}
const signable = async () => ({ ...GOOD, shown: await shownNow() });
const WRITES = /\.(insert|update|upsert|delete)$|^rpc\.(link_application_document_begin|link_fee_agreement_begin|signing_issue_token|link_authorize|signing_consent|signing_complete)$/;
const writes = () =>
  fake.calls.filter((c) => WRITES.test(c.key) || (/^rpc\.link_(application|fee_agreement)_sign$/.test(c.key) && (c.payload as { p_document_id: unknown }).p_document_id !== null));

test("a body over the cap, or with no length, is Not found before the token is looked up", async () => {
  const big = await post({ ...GOOD, name: "x".repeat(5000) });
  expect(big.status).toBe(404);
  const chunked = await POST(new Request(`${APP}/d/${TOKEN}/sign`, { method: "POST", body: "{}", headers: { origin: "null" } }), { params: Promise.resolve({ token: TOKEN }) });
  expect(chunked.status).toBe(404);
  expect(fake.calls).toEqual([]);
});

test("another site's Origin is refused before anything; the page's own (null under no-referrer) and the app's are taken", async () => {
  expect((await post(GOOD, { origin: "https://evil.example" })).status).toBe(404);
  expect(fake.calls).toEqual([]);
  for (const origin of ["null", APP]) {
    fake.calls = [];
    fake.ok("rpc.link_application_sign", null);
    fake.failOnce("rpc.link_application_sign", { code: "22023", message: "already signed" });
    const response = await post(await signable(), { origin });
    expect([response.status, ((await response.json()) as { error: string }).error]).toEqual([409, "SIGNED"]);
  }
});

test("a dead link is Not found", async () => {
  fake.ok("rpc.document_link_resolve", []);
  expect((await post(GOOD)).status).toBe(404);
  expect(writes()).toEqual([]);
});

test("the e-records box, the typed name and every box are required; each refusal is plain words and writes nothing", async () => {
  const cases: [unknown, string][] = [
    ["not json", "invalid"],
    [{ ...GOOD, eRecords: false }, "E_RECORDS"],
    [{ requestIds: [21, 22], name: "Dee Test" }, "E_RECORDS"],
    [{ ...GOOD, name: "" }, "NAME"],
    [{ ...GOOD, name: "   " }, "NAME"],
    [{ ...GOOD, name: "x".repeat(201) }, "NAME"],
    [{ ...GOOD, name: "Dee\u0007Test" }, "NAME"],
    [{ ...GOOD, requestIds: [21] }, "BOXES"], // the soft credit check left unticked
    [{ ...GOOD, requestIds: [21, 22, 99] }, "BOXES"], // a box that is not this link's
    [{ ...GOOD, requestIds: [21, 22, 23] }, "BOXES"], // the application is not a box
  ];
  for (const [body, code] of cases) {
    fake.calls = [];
    const response = await post(body);
    const answer = (await response.json()) as { error: string; message: string };
    expect([response.status, answer.error], JSON.stringify(body)).toEqual([400, code]);
    expect(answer.message.length).toBeGreaterThan(10);
    expect(writes()).toEqual([]);
  }
});

test("a fee box set by staff must be ticked too; a box the page cannot say in full refuses", async () => {
  fake.ok("document_requests.select", [...BOXES, { id: 24, kind: "authorization", status: "needed", authorization_kind: "fee_terms", scope: { fee_bp: 300, fee_basis: "funded_amount" } }]);
  expect(((await (await post(GOOD)).json()) as { error: string }).error).toBe("BOXES");
  fake.ok("document_requests.select", [{ ...BOXES[0]!, scope: { unknown_key: true } }, BOXES[1]!, BOXES[2]!]);
  expect(((await (await post(GOOD)).json()) as { error: string }).error).toBe("BOXES");
  expect(writes()).toEqual([]);
});

test("the definer's refusals answer in plain words, with no document, token or permission", async () => {
  for (const [message, code] of [["already signed", "SIGNED"], ["no application to sign", "CLOSED"], ["no open file", "CLOSED"], ["not a funding file", "CLOSED"]] as const) {
    fake.calls = [];
    fake.failOnce("rpc.link_application_sign", { code: "22023", message });
    const response = await post(await signable());
    expect([response.status, ((await response.json()) as { error: string }).error]).toEqual([409, code]);
    expect(fake.one("rpc.link_application_sign").payload).toMatchObject({ p_document_id: null }); // hash first
    expect(writes()).toEqual([]);
  }
  fake.failOnce("rpc.link_application_sign", { code: "22023", message: "link not found" });
  expect((await post(await signable())).status).toBe(404);
});

// bar (a): hash first, so a reuse found at once stores nothing; a document begun before a reuse was found (two signs at once), or begun
// and then refused, is on no request and goes again, its row and its file
test("a document begun and then not used is removed, row and file", async () => {
  const PATH = "7/0b6f2f6e-3f7c-4c1e-9a7e-2a1c3d4e5f60";
  const removed: string[][] = [];
  const uploaded: string[] = [];
  const withStorage = () => ({
    ...fake.client(),
    storage: { from: () => ({ upload: async (path: string) => (uploaded.push(path), { error: null }), remove: async (paths: string[]) => (removed.push(paths), { error: null }) }) },
  });
  for (const second of [{ request_id: 5, signer_id: 6, email: "dee@example.test", reused: true }, null]) {
    fake.calls = [];
    removed.length = 0;
    admin.client = withStorage();
    fake.okOnce("rpc.link_application_sign", { request_id: null });
    if (second) fake.okOnce("rpc.link_application_sign", second);
    else fake.failOnce("rpc.link_application_sign", { code: "22023", message: "no open file" });
    fake.ok("rpc.link_application_document_begin", [{ id: 41, storage_path: PATH }]);
    fake.ok("vault_documents.delete", [{ storage_path: PATH }]);
    const response = await post(await signable());
    expect(uploaded.at(-1)).toBe(PATH); // the document was sealed and stored first
    expect(fake.one("vault_documents.delete").filters).toEqual(expect.arrayContaining([["in", "id", [41]], ["eq", "status", "pending"], ["eq", "source", "signing"]]));
    expect(removed).toEqual([[PATH]]);
    if (!second) expect([response.status, ((await response.json()) as { error: string }).error]).toEqual([409, "CLOSED"]);
  }
});

// EN674 M7: a link with no deal, or a deal (or its contact) no longer there, is answered in plain words, not a 500, before any PDF is made
test("a link with no deal, or a deal no longer there, can no longer be signed here", async () => {
  fake.ok("rpc.document_link_resolve", [{ ...LIVE, opportunity_id: null }]);
  let response = await post(GOOD);
  expect([response.status, ((await response.json()) as { error: string }).error]).toEqual([409, "CLOSED"]);
  expect(fake.all("opportunities.select")).toEqual([]);
  expect(writes()).toEqual([]);
  for (const gone of ["opportunities.select", "contacts.select"]) {
    fake.calls = [];
    fake.ok("rpc.document_link_resolve", [LIVE]);
    fake.ok("opportunities.select", { contact_id: 11, company_id: null, custom: {} });
    fake.ok("contacts.select", { id: 11, first_name: "Dee", last_name: "Test", email: "dee@example.test", phone: null, custom: {}, company_id: null });
    fake.ok(gone, null);
    response = await post(GOOD);
    expect([response.status, ((await response.json()) as { error: string }).error], gone).toEqual([409, "CLOSED"]);
    expect(fake.all("rpc.link_application_sign")).toEqual([]);
  }
});

// C441 (Task F1-2f, funding spec §12, §13.2, §13.4): the exact text step 5 showed is kept for the request it signs before any permission,
// consent or signature is written, so no signature stands without it; when it cannot be kept nothing is signed. It is the application's own
// words (the PDF's, identity numbers only as their last 4), each box ticked with it in its published words and scope, the e-records box with
// the disclosure consentStep hashes, and the small print.
test("C441: the text step 5 showed is kept for the request before any permission, consent or signature", async () => {
  fake.ok("messaging_settings.select", { email_provider: "gmail" });
  fake.ok("connections.select", { status: "connected", account_ref: "office@example.test" });
  fake.ok("broker_profiles.select", { legal_name: null, dba: null, address: null, phone: "+14075550100" });
  fake.okOnce("rpc.link_application_sign", { request_id: 5, signer_id: 6, email: "dee@example.test", reused: true });
  fake.ok("rpc.link_application_text", null);
  fake.fail("rpc.link_authorize", { code: "XX000", message: "stop here" });
  expect((await post(await signable())).status).toBe(500);
  const keys = fake.calls.map((c) => c.key);
  expect(keys.indexOf("rpc.link_application_text")).toBeGreaterThan(-1);
  expect(keys.indexOf("rpc.link_application_text")).toBeLessThan(keys.indexOf("rpc.link_authorize"));
  const kept = fake.one("rpc.link_application_text").payload as { p_request_id: number; p_token_hash: string; p_lines: string[] };
  expect(kept.p_request_id).toBe(5);
  const lines = kept.p_lines;
  expect(lines[0]).toBe(APPLICATION_TITLE);
  expect(lines).toContain("Amount: $60,000.00"); // the deal's answer as the document prints it
  expect(lines).toContain(CERTIFICATION);
  expect(lines).toEqual(expect.arrayContaining(["Share my application", "Send it to business lenders.", "We name each lender first.", "A soft credit check on me"]));
  expect(lines).toContain(`${LINK_COPY.scopeLenderClasses}: Term loan lenders`);
  const at = lines.indexOf(LINK_COPY.eRecords);
  const disclosure = portalDisclosureText({ name: "Trifecta Funding", email: "office@example.test", phone: "(407) 555-0100" }); // C448
  expect(lines.slice(at, at + 2 + disclosure.length)).toEqual([LINK_COPY.eRecords, LINK_COPY.eRecordsMore, ...disclosure]);
  expect(lines.at(-1)).toBe(LINK_COPY.smallPrint);
  expect(lines.indexOf("Share my application")).toBeGreaterThan(lines.indexOf(CERTIFICATION)); // the document first, then the boxes
});

// Fix round 1 (EN725, review C1): a two-line "What is the money for?" answer with a tab signs: the kept lines are the document's words
// split on the line break, the tab a space, so the definer's control-character guard never refuses them
test("C1: a multi-line answer with a tab is kept as the document's lines and signs on", async () => {
  fake.ok("opportunities.select", { contact_id: 11, company_id: null, custom: { amount_requested: 6_000_000, use_of_funds: "Buy a second oven.\nHire one\tbaker." } });
  fake.okOnce("rpc.link_application_sign", { request_id: 5, signer_id: 6, email: "dee@example.test", reused: true });
  fake.ok("rpc.link_application_text", null);
  fake.fail("rpc.link_authorize", { code: "XX000", message: "stop here" });
  await post(await signable());
  const lines = (fake.one("rpc.link_application_text").payload as { p_lines: string[] }).p_lines;
  expect(lines).toEqual(expect.arrayContaining(["Use of the money: Buy a second oven.", "Hire one baker."]));
  expect(lines.some((line) => /\p{Cc}/u.test(line))).toBe(false);
  expect(fake.all("rpc.link_authorize")).not.toEqual([]); // past the text, on to the permissions
});

// Fix round 1 (EN725, review M1): a box agreed on an earlier try (its permission recorded before a later step failed) is still kept with
// the text, as step 5 shows it, in the page's order; only a box still needed is agreed again
test("M1: on a retry the boxes already agreed stay in the kept text, in the page's order; only the needed one is agreed", async () => {
  fake.ok("document_requests.select", [{ ...BOXES[0]!, status: "done" }, BOXES[1]!, BOXES[2]!]);
  fake.okOnce("rpc.link_application_sign", { request_id: 5, signer_id: 6, email: "dee@example.test", reused: true });
  fake.ok("rpc.link_application_text", null);
  fake.ok("rpc.link_authorize", 99);
  fake.fail("rpc.signing_issue_token", { code: "XX000", message: "stop here" });
  expect((await post({ ...(await signable()), requestIds: [22] })).status).toBe(500);
  const lines = (fake.one("rpc.link_application_text").payload as { p_lines: string[] }).p_lines;
  expect(lines.indexOf("Share my application")).toBeGreaterThan(-1);
  expect(lines.indexOf("Share my application")).toBeLessThan(lines.indexOf("A soft credit check on me"));
  expect(fake.all("rpc.link_authorize").map((c) => (c.payload as { p_request_id: number }).p_request_id)).toEqual([22]);
  expect(fake.one("document_requests.select").filters).toContainEqual(["order", "position"]);
});

test("C441: when the text cannot be kept, nothing is signed: no permission, token, consent or signature", async () => {
  fake.okOnce("rpc.link_application_sign", { request_id: 5, signer_id: 6, email: "dee@example.test", reused: true });
  fake.fail("rpc.link_application_text", { code: "CR020", message: "Sensitive number: store it in the vault" });
  expect((await post(await signable())).status).toBe(500);
  expect(fake.calls.filter((c) => /^rpc\.(link_authorize|signing_issue_token|signing_consent|signing_complete)$/.test(c.key))).toEqual([]);
});

test("C441: a box with no published words is never signed with (the page cannot show it, so nothing could keep it)", async () => {
  fake.ok("document_requests.select", [{ ...BOXES[0]!, authorization_texts: null }, BOXES[1]!, BOXES[2]!]);
  expect(((await (await post(GOOD)).json()) as { error: string }).error).toBe("BOXES");
  expect(writes()).toEqual([]);
});

// Task F1-2h, C472 (task-f1-10-review.md M1): the page posts `shown`, the hash of the application's lines and the disclosure's it showed;
// the route builds both again and refuses, before anything is written, when they differ. Task F1-2j (C478): the hash is required.
test("C472: a shown hash that is not what the route builds now is refused in plain words before anything; the same hash goes on", async () => {
  fake.ok("messaging_settings.select", { email_provider: "gmail" });
  fake.ok("connections.select", { status: "connected", account_ref: "office@example.test" });
  fake.ok("broker_profiles.select", { legal_name: null, dba: null, address: null, phone: "+14075550100" });
  const stale = await post({ ...GOOD, shown: "0".repeat(64) });
  expect([stale.status, await stale.json()]).toEqual([409, { error: "CHANGED", message: "This page changed. Reload it and check the application again." }]);
  expect(fake.all("rpc.link_application_sign")).toEqual([]);
  expect(writes()).toEqual([]);

  const db = scopedDb(fake.client() as unknown as Parameters<typeof scopedDb>[0], 7);
  const shown = shownHash((await composeApplication(db, 13, "Trifecta Funding")).text, (await portalDisclosure(db, "Trifecta Funding")).lines);
  expect(shown).toMatch(/^[0-9a-f]{64}$/);
  fake.calls = [];
  fake.failOnce("rpc.link_application_sign", { code: "22023", message: "already signed" }); // stop right after the check
  const same = await post({ ...GOOD, shown });
  expect([same.status, ((await same.json()) as { error: string }).error]).toEqual([409, "SIGNED"]);
  expect(fake.all("rpc.link_application_sign")).toHaveLength(1);
});

// C478 (Task F1-2j, task-f1-8-review.md, the C472 follow-up): a post with no hash is a page loaded before the check, so it is told "This page
// changed. Reload it..." (409 CHANGED), never "Tick each box..." (400 invalid), and nothing is signed or written
test("C478: a post without shown is answered This page changed, before anything is written", async () => {
  fake.ok("rpc.link_application_sign", { request_id: 5, signer_id: 6, email: "dee@example.test", reused: true });
  for (const body of [GOOD, { ...GOOD, shown: undefined }]) {
    fake.calls = [];
    const response = await post(body);
    const answer = (await response.json()) as { error: string; message: string };
    expect([response.status, answer], JSON.stringify(body)).toEqual([409, { error: "CHANGED", message: "This page changed. Reload it and check the application again." }]);
    expect(fake.all("rpc.link_application_sign")).toEqual([]);
    expect(writes()).toEqual([]);
  }
});

test("C472: a shown hash that is not 64 hex characters is the page's input refused", async () => {
  for (const shown of ["abc", "G".repeat(64), 7]) {
    const response = await post({ ...GOOD, shown });
    expect([response.status, ((await response.json()) as { error: string }).error], String(shown)).toEqual([400, "invalid"]);
  }
  expect(writes()).toEqual([]);
});

test("C472: shownHash is one hash of both lists, line by line: a line moved between them, or split, is another hash", () => {
  const h = shownHash(["a", "b"], ["c"]);
  expect(h).toMatch(/^[0-9a-f]{64}$/);
  expect(shownHash(["a", "b"], ["c"])).toBe(h);
  expect(new Set([h, shownHash(["a"], ["b", "c"]), shownHash(["a", "b", "c"], []), shownHash(["a" + String.fromCharCode(10) + "b"], ["c"]), shownHash(["ab"], ["c"])]).size).toBe(5);
});

// ---------------------------------------------------------------- F2-B (funding F-2 spec §5.2 (c)): the fee agreement signed with it

// The fee agreement is the link's fee_terms request with the agreement's text and exact terms: no tick, but the client's own initials next
// to each of the 7 points (INITIALS before any write), signed in the same press as the application; on a link that asks no application to
// sign, the press signs the agreement alone, and what the page showed is the agreement's points and the disclosure.
const AGREEMENT = { id: 25, kind: "authorization", status: "needed", authorization_kind: "fee_terms", scope: { ...ACME_AGREEMENT.terms }, authorization_texts: { title: "Fee agreement", body: ACME_AGREEMENT.body } };
const SEVEN = ["D.T.", "D.T.", "D.T.", "D.T.", "D.T.", "D.T.", "D.T."];

test("F2-B: a fee agreement to sign needs the client's initials next to each of the 7 points; INITIALS writes nothing", async () => {
  fake.ok("document_requests.select", [...BOXES, AGREEMENT]);
  const shown = await shownNow();
  for (const initials of [undefined, SEVEN.slice(0, 6), [...SEVEN.slice(0, 6), " "], [...SEVEN.slice(0, 6), "12"], [...SEVEN, "D.T."]]) {
    fake.calls = [];
    const response = await post({ ...GOOD, requestIds: [21, 22, 25], shown, ...(initials && { initials }) });
    const answer = (await response.json()) as { error: string; message: string };
    expect([response.status, answer], JSON.stringify(initials)).toEqual([400, { error: "INITIALS", message: "Type your initials next to each of the 7 points." }]);
    expect(writes()).toEqual([]);
  }
  // the agreement is a box of the press: left out of the ids, it is BOXES as any other box
  fake.calls = [];
  expect(((await (await post({ ...GOOD, shown, initials: SEVEN })).json()) as { error: string }).error).toBe("BOXES");
  expect(writes()).toEqual([]);
});

test("F2-B: with no application left to sign, the press is the agreement's alone: its own shown hash, else CHANGED before any write", async () => {
  fake.ok("document_requests.select", [{ ...BOXES[2]!, status: "done" }, AGREEMENT]);
  const stale = await post({ requestIds: [25], eRecords: true, name: "Dee Test", initials: SEVEN, shown: await shownNow() }); // the application's hash
  expect([stale.status, ((await stale.json()) as { error: string }).error]).toEqual([409, "CHANGED"]);
  expect(fake.all("rpc.link_application_sign")).toEqual([]);
  expect(writes()).toEqual([]);
  const db = scopedDb(fake.client() as unknown as Parameters<typeof scopedDb>[0], 7);
  const shown = shownHash([...ACME_AGREEMENT.clauses], (await portalDisclosure(db, "Trifecta Funding")).lines);
  fake.calls = [];
  fake.failOnce("rpc.link_fee_agreement_sign", { code: "22023", message: "already signed" }); // stop right after the checks
  const answer = await post({ requestIds: [25], eRecords: true, name: "Dee Test", initials: SEVEN, shown });
  expect([answer.status, ((await answer.json()) as { error: string }).error]).toEqual([409, "SIGNED"]);
  expect(fake.all("rpc.link_application_sign")).toEqual([]); // never the application's
  expect(fake.one("rpc.link_fee_agreement_sign").payload).toMatchObject({ p_document_id: null }); // hash first
  expect(writes()).toEqual([]);
});
