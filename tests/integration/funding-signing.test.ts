// The application signing end to end against the local Supabase and its Storage (Task F1-2d, funding spec §12, §14.4, §21; I12, M8, R2):
// the applicant signs on the portal link's own route (/d/<token>/sign) with the boxes, the e-records box (signing's consent) and the typed
// name; the request is signing's own, made with no invite email, and its done email sends the signed copy; staff send the application to
// sign by email (sendApplicationToSign) and a later portal sign of the same answers reuses that request and ends its emailed link; the deal
// page's read (getApplicationState). Emails go to a fake sender (the client's settings point at a connected Gmail account never called).
import { execFile } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { ACME_AGREEMENT } from "../fixtures/funding/acme-agreement";
import { asOwnAgency, Fixture, localAdmin, type Member, ok, publishAcmeAgreement, superuserQuery } from "./db";
import { pdfText } from "./pdf-text";

process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // FC7: this run's own KEK unless the environment has one

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; body: string }[] }));
vi.mock("@/lib/connectors/email", () => ({
  emailSenderFor: () => ({
    send: async (m: { to: string; subject: string; body: string }) => {
      mail.sent.push(m);
      return { providerId: `fake-${mail.sent.length}` };
    },
  }),
}));

// every token the server mints, so a test can tell the portal's signer token from the signed copy's (it is never sent)
// (fix round 1, M1: `failNext` makes the next mint fail once, as a failure after the permissions were recorded)
const minted = vi.hoisted(() => ({ tokens: [] as string[], failNext: false }));
vi.mock("@/lib/proposals/token", async (actual) => {
  const real = await actual<typeof import("@/lib/proposals/token")>();
  return {
    ...real,
    newLinkToken: () => {
      if (minted.failNext) {
        minted.failNext = false;
        throw Object.assign(new Error("mint failed"), { code: "TEST_MINT" });
      }
      const made = real.newLinkToken();
      minted.tokens.push(made.token);
      return made;
    },
  };
});

import { POST as answersRoute } from "@/app/(public)/d/[token]/answers/route";
import { POST as portalCode } from "@/app/(public)/d/[token]/code/route";
import { POST as portalSign } from "@/app/(public)/d/[token]/sign/route";
import { POST as codeRoute } from "@/app/(public)/s/[token]/code/route";
import { GET as documentRoute } from "@/app/(public)/s/[token]/document/route";
import { POST as consentRoute } from "@/app/(public)/s/[token]/consent/route";
import { POST as signRoute } from "@/app/(public)/s/[token]/sign/route";
import { getApplicationState, sendApplicationToSign } from "@/lib/actions/applications";
import { CERTIFICATION } from "@/lib/funding/application-pdf";
import { composeApplication, shownHash } from "@/lib/funding/application-server";
import { packageDocuments, signedCopies } from "@/lib/funding/submissions";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { newLinkToken, tokenHash } from "@/lib/proposals/token";
import { disclosureSha256, PORTAL_DISCLOSURE_VERSION, portalDisclosureText } from "@/lib/signing/disclosure";
import { resolveSigningLink } from "@/lib/signing/link";
import { portalDisclosure } from "@/lib/signing/steps";
import { readSealed } from "@/lib/signing/store";
import { scopedDb } from "@/lib/sync/scoped-db";
import { issueDocumentLink, portalView, resolveDocumentLink } from "@/lib/vault/link";

const APP = "http://localhost:3100";
const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
let fx: Fixture;
let clientId = 0;
let owner: Member;
const boxTexts: Record<"data_sharing" | "credit_pull", number> = { data_sharing: 0, credit_pull: 0 };

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
// C448: what the portal's step 5 discloses for this client: its reply-to address and its broker profile's phone
const PORTAL_LINES = () => portalDisclosureText({ name: `Trifecta Funding ${stamp}`, email: "office@trifecta.example", phone: "(407) 555-0100" });
const TOKEN = /\/s\/([A-Za-z0-9_-]{43})/;
// a link token: exactly 43 base64url characters (a SHA-256 in hex is a longer run, so it is not one)
const ANY_TOKEN = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/;
const ctx = (token: string) => ({ params: Promise.resolve({ token }) });
let presses = 0;
const json = (path: string, body: unknown, cookie?: string) => {
  const text = JSON.stringify(body);
  return new Request(`${APP}${path}`, {
    method: "POST",
    body: text,
    // each press from its own address (fix round 3, P1: the sign route counts 60 posts a minute per address; this file presses more)
    headers: { origin: "null", "content-type": "application/json", "content-length": String(Buffer.byteLength(text)), "user-agent": "Portal browser", "x-forwarded-for": `203.0.113.${(++presses % 250) + 1}`, ...(cookie && { cookie }) },
  });
};
// each form post from its own address (ES-2a fix round 2, N1: the code step counts 60 posts a minute per address; this file posts more)
let posts = 0;
const form = (path: string, fields: Record<string, string>, cookie?: string) => {
  const body = new URLSearchParams(fields).toString();
  posts += 1;
  return new Request(`${APP}${path}`, {
    method: "POST",
    body,
    headers: {
      "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)), "user-agent": "Integration", accept: "application/json",
      "x-forwarded-for": `198.51.100.${(posts % 250) + 1}`, ...(cookie && { cookie }),
    },
  });
};
// Task ES-2a (item 8): a funding document's /s/ link asks for an emailed code first; this asks for one, types it and returns the cookie
async function passCode(token: string): Promise<string> {
  expect(await (await codeRoute(form(`/s/${token}/code`, { action: "send" }), ctx(token))).json()).toEqual({ done: "code_sent" });
  const code = /\b(\d{6})\b/.exec(mail.sent.at(-1)!.body)![1]!;
  const passed = await codeRoute(form(`/s/${token}/code`, { action: "check", code }), ctx(token));
  expect(await passed.clone().json()).toEqual({ done: "identity" });
  return passed.headers.get("set-cookie")!.split(";")[0]!;
}

// ES-2a fix round 1 (item 1): the portal asks the emailed code before it signs; this asks for one on the portal link, types it and returns
// the browser's cookie (name=value, as a browser sends it back)
async function portalPass(token: string): Promise<string> {
  expect(await (await portalCode(form(`/d/${token}/code`, { action: "send" }), ctx(token))).json()).toEqual({ done: "sent" });
  const code = /\b(\d{6})\b/.exec(mail.sent.at(-1)!.body)![1]!;
  const passed = await portalCode(form(`/d/${token}/code`, { action: "check", code }), ctx(token));
  expect(await passed.clone().json()).toEqual({ done: "passed" });
  return passed.headers.get("set-cookie")!.split(";")[0]!;
}

// the text drawn on every page of a PDF, as a reader extracts it (Task ES-2a: the signed copy draws with Unicode fonts)
const drawnText = pdfText;

// A funding file with its portal link: the deal's answers, the two boxes and the application asked; the token as the emailed link holds it,
// and (ES-2a fix round 1, item 1) the cookie of a browser that passed the emailed code on it, unless `pass` is false.
async function file(first: string, pass = true) {
  const company = ok(await admin.from("companies").insert({ client_id: clientId, name: `${first} Bakery LLC` }).select("id").single(), "make a company").id;
  const contact = ok(
    await admin.from("contacts").insert({ client_id: clientId, first_name: first, last_name: "Reyes", email: `${first.toLowerCase()}.${stamp}@example.test`, company_id: company, custom: { ownership_percent: 60 } }).select("id").single(),
    "make a contact",
  ).id;
  const pipeline = ok(await admin.from("pipelines").select("id").eq("client_id", clientId).eq("key", "business_funding").single(), "find the pipeline").id;
  const stage = ok(await admin.from("pipeline_stages").select("id").eq("pipeline_id", pipeline).eq("key", "new_application").single(), "find the stage").id;
  const custom = { entity_type: "LLC", industry: "Bakery", state: "NY", business_started_on: "2019-03-01", monthly_revenue_stated: 4_200_000, existing_advances: 1, credit_range_stated: "650-699", amount_requested: 6_000_000, use_of_funds: "A second oven" };
  const deal = ok(await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline, stage_id: stage, contact_id: contact, company_id: company, name: `${first} Bakery LLC`, custom }).select("id").single(), "make a deal").id;
  const linkId = ok(
    await admin.from("document_links").insert({ client_id: clientId, contact_id: contact, opportunity_id: deal, token_hash: newLinkToken().hash, expires_at: new Date(Date.now() + 14 * 86_400_000).toISOString(), source: "online_application" }).select("id").single(),
    "make the link",
  ).id;
  const requests = ok(
    await admin
      .from("document_requests")
      .insert([
        { client_id: clientId, link_id: linkId, kind: "authorization", position: 1, title: "Share my application", authorization_kind: "data_sharing", text_id: boxTexts.data_sharing, scope: { lender_classes: ["Term loan lenders"] } },
        { client_id: clientId, link_id: linkId, kind: "authorization", position: 2, title: "A soft credit check", authorization_kind: "credit_pull", text_id: boxTexts.credit_pull, scope: { pull_type: "soft" } },
        { client_id: clientId, link_id: linkId, kind: "application", position: 3, title: "Review and sign your application", authorization_kind: null, text_id: null, scope: {} },
      ])
      .select("id, kind"),
    "ask the boxes and the application",
  );
  const { token } = newLinkToken();
  const issued = await admin.rpc("link_token_add", { p_client_id: clientId, p_link_id: linkId, p_token_hash: tokenHash(token), p_reason: "staff" });
  if (issued.error) throw new Error(`fixture: could not issue the link's token: ${issued.error.code}`);
  const cookie = pass ? await portalPass(token) : undefined;
  return { contact, deal, linkId, token, cookie, boxes: requests.filter((r) => r.kind === "authorization").map((r) => r.id), email: `${first.toLowerCase()}.${stamp}@example.test` };
}
// C478 (Task F1-2j): the page posts the hash of the lines it shows (required now), built here as the page builds it; a body that names
// `shown` (undefined included) posts its own
const shownNow = async (deal: number) => {
  const db = scopedDb(admin, clientId);
  const business = `Trifecta Funding ${stamp}`;
  return shownHash((await composeApplication(db, deal, business)).text, (await portalDisclosure(db, business)).lines);
};
const sign = async (f: Awaited<ReturnType<typeof file>>, body: Record<string, unknown> = {}) =>
  portalSign(
    json(`/d/${f.token}/sign`, { requestIds: f.boxes, eRecords: true, name: "Dee Reyes", ...(Object.hasOwn(body, "shown") ? {} : { shown: await shownNow(f.deal) }), ...body }, f.cookie),
    ctx(f.token),
  );
const requestsOf = async (deal: number) =>
  ok(await admin.from("signing_requests").select("id, status, purpose, original_document_id, signed_document_id, signed_sha256, remind_every_days").eq("opportunity_id", deal).order("id"), "read the requests");
const eventsOf = async (requestId: number) =>
  ok(await admin.from("signing_events").select("kind, email, detail, signing_signers!inner(request_id)").eq("signing_signers.request_id", requestId).order("id"), "read the events");
const contracts = async (deal: number) => ok(await admin.from("vault_documents").select("id, status, source").eq("opportunity_id", deal).eq("class", "contract").order("id"), "read the contracts");
const granted = async (contact: number) => ok(await admin.from("authorizations").select("kind").eq("contact_id", contact).eq("status", "granted").order("kind"), "read the permissions").map((a) => a.kind);
const digestOf = async (requestId: number) => ok(await admin.from("signing_requests").select("answers_sha256").eq("id", requestId).single(), "read the digest").answers_sha256;
const application = async (linkId: number) => ok(await admin.from("document_requests").select("status").eq("link_id", linkId).eq("kind", "application").single(), "read the application").status;

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  publishAcmeAgreement(ACME_AGREEMENT); // broker P0 Task 13: the agreement these links sign
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Trifecta Funding ${stamp}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "choose Gmail");
  ok(await admin.from("connections").insert({ client_id: clientId, provider: "google", status: "connected", account_ref: "office@trifecta.example" }).select("id"), "connect Gmail");
  ok(await admin.from("broker_profiles").insert({ client_id: clientId, phone: "+14075550100" }).select("id"), "the business's phone (C448)");
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "business_funding", name: "Business funding" }).select("id").single(), "a pipeline").id;
  ok(await admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipeline, key: "new_application", name: "New Application", kind: "open", position: 1 }).select("id"), "its first stage");
  for (const [kind, title] of [["data_sharing", "Share my application"], ["credit_pull", "A soft credit check"]] as const) {
    const body = `${title}. Body.`;
    boxTexts[kind] = ok(await admin.from("authorization_texts").insert({ client_id: clientId, kind, title, body, body_sha256: `\\x${sha256(Buffer.from(body))}` }).select("id").single(), "publish a box").id;
  }
  owner = await fx.member("owner");
  session.client = owner.client;
});

afterAll(async () => {
  const files = ok(await admin.from("vault_documents").select("storage_path").eq("client_id", clientId), "list the files");
  if (files.length > 0) await admin.storage.from("vault").remove(files.map((f) => f.storage_path));
  await fx?.cleanup();
  vi.unstubAllEnvs();
});

test("a refused sign leaves nothing behind: no request, no document, no permission, no token", async () => {
  const f = await file("Ria");
  const tokens = () => superuserQuery(`select count(*)::int as n from private.document_link_tokens where link_id = ${f.linkId}`);
  const before = tokens();
  for (const [body, error] of [[{ eRecords: false }, "E_RECORDS"], [{ requestIds: f.boxes.slice(0, 1) }, "BOXES"], [{ name: "" }, "NAME"]] as const) {
    const response = await sign(f, body);
    expect([response.status, ((await response.json()) as { error: string }).error]).toEqual([400, error]);
  }
  // a link turned off: Not found, as on every /d/ route
  ok(await admin.from("document_links").update({ revoked_at: new Date().toISOString() }).eq("id", f.linkId).select("id"), "turn the link off");
  expect((await sign(f)).status).toBe(404);
  expect(await requestsOf(f.deal)).toEqual([]);
  expect(await contracts(f.deal)).toEqual([]);
  expect(await granted(f.contact)).toEqual([]);
  expect(tokens()).toEqual(before);
  expect(ok(await admin.from("signing_signers").select("id").eq("contact_id", f.contact), "read the signers")).toEqual([]);
  expect(await application(f.linkId)).toBe("needed");
});

// ES-2a fix round 1 (as /s/ since item 14, review m8): a name the copy cannot print is refused before anything is written, on both branches
// of link_application_sign (a new request, the reuse of one staff emailed): no request, no portal or code event, no consent, no permission,
// no signature; then a name that prints signs (the fee agreement alone: the F2-B test below)
test("ES-2a fix 1: a portal sign refused for its name (GLYPH) records nothing on either branch; a name that prints then signs", async () => {
  const glyph = async (response: Response) => expect([response.status, ((await response.json()) as { error: string }).error]).toEqual([400, "GLYPH"]);
  const f = await file("Gil");
  await glyph(await sign(f, { name: "Gil 😀 Reyes" }));
  expect([await requestsOf(f.deal), await contracts(f.deal), await granted(f.contact)]).toEqual([[], [], []]);
  expect(await (await sign(f)).json()).toEqual({ done: "signed" });
  const [made] = await requestsOf(f.deal);
  expect(made).toMatchObject({ purpose: "funding_application", status: "signed" });
  expect((await eventsOf(made!.id)).map((e) => e.kind)).toEqual(expect.arrayContaining(["consented", "signed"]));

  const g = await file("Hal");
  session.client = owner.client;
  const sent = await sendApplicationToSign({ opportunity_id: g.deal });
  if (!sent.ok) throw new Error(sent.error);
  const before = (await eventsOf(sent.data.request_id)).map((e) => e.kind);
  await glyph(await sign(g, { name: "Hal כהן" }));
  expect((await eventsOf(sent.data.request_id)).map((e) => e.kind)).toEqual(before);
  expect(await granted(g.contact)).toEqual([]);
  expect(await (await sign(g)).json()).toEqual({ done: "signed" });
  expect((await requestsOf(g.deal)).map((r) => [r.id, r.status])).toEqual([[sent.data.request_id, "signed"]]); // the emailed one, reused
});

// ES-2a fix round 1 (item 1, security review I1): the portal asks the emailed code before it signs, with the signer link's rules, by plain
// form posts (no JavaScript); without a browser that passed, Sign and send is IDENTITY and nothing is written
test("ES-2a fix 1: the portal signs nothing until this browser typed the code emailed to the link's contact", async () => {
  const f = await file("Ivy", false);
  const refused = await sign(f);
  expect([refused.status, ((await refused.json()) as { error: string }).error]).toEqual([403, "IDENTITY"]);
  expect([await requestsOf(f.deal), await contracts(f.deal), await granted(f.contact)]).toEqual([[], [], []]);
  // a form post (no script): 303 back to the page, saying what happened
  const plain = (fields: Record<string, string>) => {
    const request = form(`/d/${f.token}/code`, fields);
    request.headers.delete("accept");
    return portalCode(request, ctx(f.token));
  };
  const sent = await plain({ action: "send" });
  expect([sent.status, sent.headers.get("location")]).toEqual([303, `/d/${f.token}?code=sent`]);
  const email = mail.sent.at(-1)!;
  expect([email.to, email.subject]).toEqual([f.email, `Your code to sign with Trifecta Funding ${stamp}`]);
  const code = /\b(\d{6})\b/.exec(email.body)![1]!;
  const stored = ok(await admin.from("messages").select("kind, body").eq("contact_id", f.contact).eq("kind", "signing_code"), "read the code email");
  expect(stored.map((m) => m.body!.includes(code))).toEqual([false]); // the stored copy never holds the code
  const soon = await plain({ action: "send" });
  expect(soon.headers.get("location")).toBe(`/d/${f.token}?code_error=CODE_SOON`); // one a minute
  const wrong = await plain({ action: "check", code: code === "000000" ? "111111" : "000000" });
  expect([wrong.headers.get("location"), wrong.headers.get("set-cookie")]).toEqual([`/d/${f.token}?code_error=CODE_WRONG`, null]);
  // a cookie from another browser, or none, still signs nothing
  expect((await portalSign(json(`/d/${f.token}/sign`, { requestIds: f.boxes, eRecords: true, name: "Ivy Reyes", shown: await shownNow(f.deal) }, `signer_check=${newLinkToken().token}`), ctx(f.token))).status).toBe(403);
  const passed = await plain({ action: "check", code });
  expect(passed.headers.get("location")).toBe(`/d/${f.token}?code=passed`);
  const cookie = passed.headers.get("set-cookie")!;
  expect(cookie).toContain(`Path=/d/${f.token}`);
  expect(cookie).toContain("HttpOnly");
  const response = await sign({ ...f, cookie: cookie.split(";")[0]! });
  expect(await response.json()).toEqual({ done: "signed" });
  const [request] = await requestsOf(f.deal);
  const pass = (await eventsOf(request!.id)).find((e) => e.kind === "identity_passed");
  expect(pass?.detail).toMatchObject({ check: "email_code", portal: true });
});

test("link to signed: signing's request with no invite email, consent to the portal's own disclosure (C448), the signed copy by its done email", async () => {
  const f = await file("Dee");
  const sent = mail.sent.length;
  const logged: unknown[] = [];
  const spies = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation((...args) => void logged.push(args)));
  let response: Response;
  minted.tokens = [];
  try {
    response = await sign(f);
  } finally {
    spies.forEach((s) => s.mockRestore());
  }
  expect(await response.json()).toEqual({ done: "signed" });
  const [request] = await requestsOf(f.deal);
  expect(request).toMatchObject({ status: "signed", purpose: "funding_application", remind_every_days: 0 });
  // EN908 (M8): the applicant's portal sign keeps the answers' digest (C575), the applicant's own
  expect(await digestOf(request!.id)).toBe(`\\x${(await composeApplication(scopedDb(admin, clientId), f.deal, `Trifecta Funding ${stamp}`)).answersSha256}`);
  const events = await eventsOf(request!.id);
  expect(events.map((e) => e.kind)).toEqual(["portal", "identity_passed", "viewed", "consented", "signed", "email_sent"]);
  expect(events[0]!.email).toBeNull(); // m8: the first event names no address
  expect(events[1]!.detail).toMatchObject({ check: "email_code", portal: true }); // ES-2a fix round 1 (item 1): the code it passed
  // C448: the portal's own disclosure, its version and the SHA-256 of its lines, which name the business's email and phone
  expect(events[3]!.detail).toMatchObject({ disclosure_version: PORTAL_DISCLOSURE_VERSION, disclosure_sha256: disclosureSha256(PORTAL_LINES()) });
  // the permissions as the authorizations route records them, and the application ends done
  expect(await granted(f.contact)).toEqual(["credit_pull", "data_sharing"]);
  expect(await application(f.linkId)).toBe("done");
  // one email: signing's done email with the signed copy; no invite ("Please sign") ever
  const emails = mail.sent.slice(sent);
  expect(emails.map((m) => [m.to, m.subject])).toEqual([[f.email, "Signed: Business funding application"]]);
  expect(emails[0]!.body).not.toContain("replaces the one we sent before"); // the applicant was sent no link before
  const kinds = ok(await admin.from("messages").select("kind, body").eq("contact_id", f.contact), "read the stored emails");
  expect(kinds.map((m) => m.kind).sort()).toEqual(["signing_code", "signing_done"]); // the portal's code email (ES-2a fix round 1), then the copy
  // the signed copy, by the done email's own link: the original's pages, the signature page and the certificate with the portal's words
  const copyToken = TOKEN.exec(emails[0]!.body)![1]!;
  expect((await resolveSigningLink(admin, copyToken))?.mode).toBe("copy");
  const cookie = await passCode(copyToken); // ES-2a (item 8): a funding document's copy link is checked too
  const copy = await documentRoute(new Request(`${APP}/s/${copyToken}/document`, { headers: { "user-agent": "Integration", cookie } }), ctx(copyToken));
  const bytes = new Uint8Array(await copy.arrayBuffer());
  expect(sha256(bytes)).toBe((request!.signed_sha256 as string).replace(/^\\x/, ""));
  const text = await drawnText(bytes);
  expect(text).toContain("Business funding application");
  expect(text).toContain("Signed through the applicant's own portal");
  expect(text).toMatch(new RegExp(`Identity check: a code emailed to ${f.email}, passed [0-9: -]{19} UTC, signed in the applicant's\\s+own portal`)); // the line wraps
  // the signer token was never sent, logged or kept: no stored body, event or log line holds a token
  expect(kinds.every((m) => !ANY_TOKEN.test(m.body ?? ""))).toBe(true);
  expect(events.every((e) => !ANY_TOKEN.test(JSON.stringify(e.detail)))).toBe(true);
  expect(JSON.stringify(logged)).not.toMatch(ANY_TOKEN);
  // the route minted the signer's token first, then signing's done email a fresh one: the signer token went nowhere
  expect(minted.tokens).toHaveLength(3); // and the third, the code step's cookie (ES-2a, item 8)
  expect(copyToken).toBe(minted.tokens[1]);
  expect(mail.sent.some((m) => m.body.includes(minted.tokens[0]!))).toBe(false);
  expect(await resolveSigningLink(admin, minted.tokens[0]!)).toBeNull(); // and it no longer opens anything
  // the answers are refused after signing (F1-2a), and signing again is answered as signed
  const answers = await answersRoute(json(`/d/${f.token}/answers`, { step: 3, answers: { amount_cents: 100, use_of_funds: "x", kind: "Term loan", business_purpose: true } }), ctx(f.token));
  expect(answers.status).toBe(409);
  const again = await sign(f);
  expect([again.status, ((await again.json()) as { error: string }).error]).toEqual([409, "SIGNED"]);
  expect((await contracts(f.deal)).map((d) => d.status)).toEqual(["stored", "stored"]); // the original and the signed copy, nothing else
});

// C441 (Task F1-2f, funding spec §12, §13.2, §13.4): the text step 5 showed is kept with the request and its PDF's SHA-256 at sign time,
// and the portal's view gives it back for What you signed's View: the application's own words, each box signed with it, the e-records box
// with its disclosure, the small print
test("C441: the text the applicant signed is kept with the request and given back to the portal's What you signed", async () => {
  const f = await file("Kay");
  expect(await (await sign(f)).json()).toEqual({ done: "signed" });
  const [request] = await requestsOf(f.deal);
  const link = (await resolveDocumentLink(admin, f.token))!;
  const view = await portalView(scopedDb(admin, clientId), link, f.token);
  expect(view.applications.map((a) => a.requestId)).toEqual([request!.id]);
  const text = view.applications[0]!.text!;
  expect(text[0]).toBe("Business funding application");
  expect(text).toEqual(
    expect.arrayContaining([
      "Legal name: Kay Bakery LLC",
      "Amount: $60,000.00",
      "Use of the money: A second oven",
      CERTIFICATION,
      "Share my application",
      "Share my application. Body.",
      `${LINK_COPY.scopeLenderClasses}: Term loan lenders`,
      "A soft credit check",
      "A soft credit check. Body.",
      LINK_COPY.eRecords,
      LINK_COPY.smallPrint,
    ]),
  );
  const at = text.indexOf(LINK_COPY.eRecordsMore);
  expect(text.slice(at + 1, at + 7)).toEqual(PORTAL_LINES()); // C448: the portal's own disclosure, as consented
  expect(superuserQuery(`select t.original_sha256 = r.original_sha256 as tied from private.funding_application_texts t join public.signing_requests r on r.id = t.request_id where t.request_id = ${request!.id}`)).toEqual([
    { tied: true },
  ]);
  expect(text.join("\n")).not.toMatch(/\d{3}-\d{2}-\d{4}|\d{9}/); // never an identity number in full
});

// Fix round 1 (EN725, review C1): a two-line "What is the money for?" answer with a tab, as step 3's textarea takes it, signs end to end;
// the kept text holds it as the document's lines, the tab a space
test("C1: an application whose use of funds has two lines and a tab signs, and the kept text holds both lines", async () => {
  const f = await file("Ivy");
  const custom = ok(await admin.from("opportunities").select("custom").eq("id", f.deal).single(), "read the answers").custom as Record<string, unknown>;
  ok(await admin.from("opportunities").update({ custom: { ...custom, use_of_funds: "Buy a second oven.\nHire one\tbaker." } }).eq("id", f.deal).select("id"), "two lines");
  expect(await (await sign(f)).json()).toEqual({ done: "signed" });
  const view = await portalView(scopedDb(admin, clientId), (await resolveDocumentLink(admin, f.token))!, f.token);
  expect(view.applications[0]!.text).toEqual(expect.arrayContaining(["Use of the money: Buy a second oven.", "Hire one baker."]));
});

// Fix round 1 (EN725, review M1): a sign that fails after the permissions were recorded, then succeeds: the kept text still holds both
// boxes, as step 5 showed them, though the retry agreed none of them again
test("M1: a retry after a failure that came after the permissions keeps both boxes in the signed text", async () => {
  const f = await file("Ula");
  minted.failNext = true; // the signer token, minted right after the permissions
  expect((await sign(f)).status).toBe(500);
  expect(await granted(f.contact)).toEqual(["credit_pull", "data_sharing"]);
  expect(await (await sign(f, { requestIds: [] })).json()).toEqual({ done: "signed" }); // the page again: both boxes now say Agreed
  const view = await portalView(scopedDb(admin, clientId), (await resolveDocumentLink(admin, f.token))!, f.token);
  expect(view.applications[0]!.text).toEqual(expect.arrayContaining(["Share my application", "Share my application. Body.", "A soft credit check", "A soft credit check. Body."]));
  expect((await requestsOf(f.deal)).map((r) => r.status)).toEqual(["signed"]); // the same request, reused
});

test("staff send the application to sign by email; a portal sign of the same answers reuses it and ends the emailed link (M8)", async () => {
  const f = await file("Sam");
  session.client = owner.client;
  const sent = await sendApplicationToSign({ opportunity_id: f.deal });
  if (!sent.ok) throw new Error(sent.error);
  expect(sent.data.emailed).toBe(true);
  // EN908 (M8): the staff send keeps the answers' digest too (C575)
  expect(await digestOf(sent.data.request_id)).toBe(`\\x${(await composeApplication(scopedDb(admin, clientId), f.deal, `Trifecta Funding ${stamp}`)).answersSha256}`);
  const invite = mail.sent.at(-1)!;
  expect([invite.to, invite.subject]).toEqual([f.email, "Please sign: Business funding application"]);
  const emailed = TOKEN.exec(invite.body)![1]!;
  expect(await resolveSigningLink(admin, emailed)).not.toBeNull();
  const [request] = await requestsOf(f.deal);
  expect(request).toMatchObject({ purpose: "funding_application", status: "sent" });
  expect((await eventsOf(request!.id)).map((e) => [e.kind, e.email])).toEqual([["sent", f.email], ["email_sent", f.email]]);
  expect(await getApplicationState({ opportunity_id: f.deal })).toEqual({ ok: true, data: { state: "sent", request_id: request!.id } });

  expect(await (await sign(f)).json()).toEqual({ done: "signed" });
  expect((await requestsOf(f.deal)).map((r) => [r.id, r.status])).toEqual([[request!.id, "signed"]]); // reused, not a second request
  // ES-2a fix round 1 (item 1): the reuse records that it was signed in the portal, after the emailed code the browser passed there
  const kinds = (await eventsOf(request!.id)).map((e) => e.kind);
  expect(kinds.slice(0, 4)).toEqual(["sent", "email_sent", "portal", "identity_passed"]);
  expect(kinds).toContain("signed");
  expect(await resolveSigningLink(admin, emailed)).toBeNull(); // the emailed link stopped working
  expect((await contracts(f.deal)).map((d) => d.status)).toEqual(["stored", "stored"]); // no orphan: the one original and the signed copy
  expect(await getApplicationState({ opportunity_id: f.deal })).toEqual({ ok: true, data: { state: "signed", request_id: request!.id } });
  // an answer changed since: "changed since signed"; Sign again is the staff send again
  ok(await admin.from("opportunities").update({ custom: { amount_requested: 7_000_000 } }).eq("id", f.deal).select("id"), "change an answer");
  expect(await getApplicationState({ opportunity_id: f.deal })).toEqual({ ok: true, data: { state: "changed", request_id: request!.id } });
});

test("an application staff emailed and the signer signed on /s/ ends the link's application; the /s/ routes sign as before", async () => {
  const f = await file("Lee");
  session.client = owner.client;
  expect(await getApplicationState({ opportunity_id: f.deal })).toEqual({ ok: true, data: { state: "none", request_id: null } });
  const sent = await sendApplicationToSign({ opportunity_id: f.deal });
  if (!sent.ok) throw new Error(sent.error);
  const token = TOKEN.exec(mail.sent.at(-1)!.body)![1]!;
  // ES-2a (item 8): a funding application asks for an emailed code by default; until it passes, the /s/ routes refuse
  expect(await (await consentRoute(form(`/s/${token}/consent`, { consent: "on" }), ctx(token))).json()).toEqual({ error: "IDENTITY" });
  const cookie = await passCode(token);
  expect(await (await consentRoute(form(`/s/${token}/consent`, { consent: "on" }, cookie), ctx(token))).json()).toEqual({ done: "consented" });
  expect(await (await signRoute(form(`/s/${token}/sign`, { name: "Lee Reyes", method: "typed" }, cookie), ctx(token))).json()).toEqual({ done: "signed" });
  expect(mail.sent.at(-1)!.subject).toBe("Signed: Business funding application");
  expect(await application(f.linkId)).toBe("done");
});

test("the staff send needs an open funding deal the member reaches", async () => {
  const f = await file("Kai");
  const staff = await fx.member("staff"); // assigned to no client
  session.client = staff.client;
  const refused = await sendApplicationToSign({ opportunity_id: f.deal });
  expect(refused.ok).toBe(false);
  session.client = owner.client;
  expect(await requestsOf(f.deal)).toEqual([]);
  expect(await contracts(f.deal)).toEqual([]);
  // refused after the PDF was stored (the contact has no email): the stored PDF goes again, no contract is left that no request uses
  ok(await admin.from("contacts").update({ email: null }).eq("id", f.contact).select("id"), "clear the email");
  expect(await sendApplicationToSign({ opportunity_id: f.deal })).toEqual({ ok: false, error: "This contact has no email address." });
  expect(await requestsOf(f.deal)).toEqual([]);
  expect(await contracts(f.deal)).toEqual([]);
});

// EN674 M2: two staff presses with the same answers send the one request again (its earlier link stops); changed answers send a new one
// and void the older one through signing's own void and cancelled email, so only one emailed link to sign is ever live
test("the staff send reuses the same answers' request and voids an older one when the answers changed", async () => {
  const f = await file("Ola");
  session.client = owner.client;
  const first = await sendApplicationToSign({ opportunity_id: f.deal });
  if (!first.ok) throw new Error(first.error);
  const firstLink = TOKEN.exec(mail.sent.at(-1)!.body)![1]!;
  const again = await sendApplicationToSign({ opportunity_id: f.deal });
  expect(again).toEqual({ ok: true, data: { request_id: first.data.request_id, emailed: true } });
  expect(mail.sent.at(-1)!.subject).toBe("Please sign: Business funding application");
  expect(mail.sent.at(-1)!.body).toContain("This link replaces the one we sent before.");
  expect(await resolveSigningLink(admin, firstLink)).toBeNull();
  const secondLink = TOKEN.exec(mail.sent.at(-1)!.body)![1]!;
  expect(await resolveSigningLink(admin, secondLink)).not.toBeNull();
  expect((await contracts(f.deal)).map((d) => d.status)).toEqual(["stored"]); // hash first: the reuse stored nothing

  ok(await admin.from("opportunities").update({ custom: { amount_requested: 9_000_000 } }).eq("id", f.deal).select("id"), "change an answer");
  const sent = mail.sent.length;
  const third = await sendApplicationToSign({ opportunity_id: f.deal });
  if (!third.ok) throw new Error(third.error);
  expect(third.data.request_id).not.toBe(first.data.request_id);
  expect((await requestsOf(f.deal)).map((r) => r.status)).toEqual(["voided", "sent"]);
  expect(mail.sent.slice(sent).map((m) => [m.to, m.subject])).toEqual([
    [f.email, "Cancelled: Business funding application"],
    [f.email, "Please sign: Business funding application"],
  ]);
  expect(await resolveSigningLink(admin, secondLink)).toBeNull();
  expect((await contracts(f.deal)).map((d) => d.status)).toEqual(["stored", "stored"]);
  expect(await getApplicationState({ opportunity_id: f.deal })).toEqual({ ok: true, data: { state: "sent", request_id: third.data.request_id } });
});

// C478 (Task F1-2j): a page loaded before the check posts no hash; it is told the page changed, and nothing is written
test("C478: a sign with no shown hash is answered This page changed, and nothing is written", async () => {
  const f = await file("Uma");
  const refused = await sign(f, { shown: undefined });
  expect([refused.status, await refused.json()]).toEqual([409, { error: "CHANGED", message: "This page changed. Reload it and check the application again." }]);
  expect([await requestsOf(f.deal), await contracts(f.deal), await granted(f.contact), await application(f.linkId)]).toEqual([[], [], [], "needed"]);
  expect(await (await sign(f)).json()).toEqual({ done: "signed" }); // the page reloaded posts its hash
});

// Task F1-2h, C472 (task-f1-10-review.md M1): the page posts the hash of the lines it showed (the application's words and the disclosure),
// and the sign route refuses when what it would build now differs: answers changed by staff, or the business's phone, after the page
// loaded. Refused before anything is written; the page reloaded signs.
test("C472: a sign whose shown application or disclosure changed since the page loaded is refused, and nothing is written", async () => {
  const f = await file("Hal");
  const business = `Trifecta Funding ${stamp}`;
  const db = scopedDb(admin, clientId);
  const page = async () => shownHash((await composeApplication(db, f.deal, business)).text, (await portalDisclosure(db, business)).lines);
  const shown = await page();
  const custom = ok(await admin.from("opportunities").select("custom").eq("id", f.deal).single(), "read the deal").custom as Record<string, unknown>;
  ok(await admin.from("opportunities").update({ custom: { ...custom, amount_requested: 7_500_000 } }).eq("id", f.deal).select("id"), "staff change the amount");
  const refused = await sign(f, { shown });
  expect([refused.status, await refused.json()]).toEqual([409, { error: "CHANGED", message: "This page changed. Reload it and check the application again." }]);
  const again = await page(); // the page reloaded
  ok(await admin.from("broker_profiles").update({ phone: "+14075550199" }).eq("client_id", clientId).select("id"), "the business's phone changes (the disclosure names it)");
  expect((await sign(f, { shown: again })).status).toBe(409);
  expect([await requestsOf(f.deal), await contracts(f.deal), await granted(f.contact), await application(f.linkId)]).toEqual([[], [], [], "needed"]);
  const ok200 = await sign(f, { shown: await page() });
  expect([ok200.status, await ok200.json()]).toEqual([200, { done: "signed" }]);
  ok(await admin.from("broker_profiles").update({ phone: "+14075550100" }).eq("client_id", clientId).select("id"), "the phone back for the other tests");
});

// ---------------------------------------------------------------- F2-B (funding F-2 spec §5.2 (c), §5.6): the fee agreement

// The agreement request on the link (its scope the agreement's terms: the database gives it the agreement's own text, made on first use)
const askAgreement = async (linkId: number) =>
  ok(
    await admin
      .from("document_requests")
      .insert({ client_id: clientId, link_id: linkId, kind: "authorization", position: 4, title: "x", authorization_kind: "fee_terms", text_id: boxTexts.data_sharing, scope: { ...ACME_AGREEMENT.terms } })
      .select("id, title, item_key")
      .single(),
    "ask the fee agreement",
  );
// the client's own, a different one at each point (EN901 M13), never the "DR" signing derives from "Dee Reyes"
const TYPED = ["D.R.", "DR1", "D.Re", "dr", "D-R", "DeeR", "D. R."];
const agreementRequests = async (deal: number) => (await requestsOf(deal)).filter((r) => r.purpose === "fee_agreement");
const originalText = async (documentId: number) => drawnText(await readSealed(scopedDb(admin, clientId), admin, documentId, null));
const agreementGrant = async (contact: number) =>
  ok(await admin.from("authorizations").select("scope, text_sha256").eq("contact_id", contact).eq("kind", "fee_terms").eq("status", "granted"), "read the fee grant");

test("F2-B: one Sign and send signs the application and the fee agreement, the client's typed initials printed, and writes the fee grant", async () => {
  const f = await file("Dee");
  const asked = await askAgreement(f.linkId);
  expect(asked).toMatchObject({ title: "Fee agreement", item_key: "fee_agreement" });
  // INITIALS before anything is written
  const short = await sign(f, { requestIds: [...f.boxes, asked.id], initials: TYPED.slice(0, 6) });
  expect([short.status, ((await short.json()) as { error: string }).error]).toEqual([400, "INITIALS"]);
  expect([await requestsOf(f.deal), await contracts(f.deal)]).toEqual([[], []]);
  const started = performance.now();
  const response = await sign(f, { requestIds: [...f.boxes, asked.id], initials: TYPED });
  const took = performance.now() - started;
  console.info(`F2-B sign press (application and fee agreement): ${Math.round(took)} ms`);
  expect(await response.json()).toEqual({ done: "signed" });
  expect(took).toBeLessThan(30_000); // §5.2 (c) [A]: under maxDuration's 60 s with room
  const requests = await requestsOf(f.deal);
  expect(requests.map((r) => `${r.purpose} ${r.status}`).sort()).toEqual(["fee_agreement signed", "funding_application signed"]);
  const [agreement] = await agreementRequests(f.deal);
  expect(agreement).toMatchObject({ status: "signed", remind_every_days: 0 });
  const text = await originalText(agreement!.original_document_id);
  for (let n = 1; n <= 7; n += 1) expect(text).toContain(`${n}. Initials: ${TYPED[n - 1]}`); // each point its own, in order
  expect(text).toContain("Full name: Dee Reyes");
  expect(text).toContain("I agree that Acme Funding LLC has a loan funding contingency fee of 10%"); // broker P0 Task 13: the published clauses
  // the grant: the agreement's terms on its text, and the request done
  expect(await agreementGrant(f.contact)).toEqual([{ scope: expect.objectContaining(ACME_AGREEMENT.terms), text_sha256: `\\x${ACME_AGREEMENT.sha256}` }]);
  expect(ok(await admin.from("document_requests").select("status").eq("id", asked.id).single(), "read the request").status).toBe("done");
  // never in a lender package: the deal's contracts list only the application's signed copy (F2-2b)
  const stored = ok(await admin.from("vault_documents").select("id, class, file_name, status").eq("opportunity_id", f.deal), "read the files");
  const signed = ok(await admin.from("signing_requests").select("status, signed_document_id, signing_signers(name)").eq("opportunity_id", f.deal).eq("purpose", "funding_application"), "read the application");
  const listed = packageDocuments(stored, ["contract"], signedCopies(signed)).documents.map((d) => d.id);
  expect(listed).toEqual([signed[0]!.signed_document_id]);
  expect(listed).not.toContain(agreement!.signed_document_id);
  expect(listed).not.toContain(agreement!.original_document_id);
});

test("F2-B: on a link holding only the agreement, the press signs it alone; INITIALS, CHANGED and GLYPH write nothing", async () => {
  const f = await file("Ann");
  const linkId = ok(
    await admin.from("document_links").insert({ client_id: clientId, contact_id: f.contact, opportunity_id: f.deal, token_hash: newLinkToken().hash, expires_at: new Date(Date.now() + 14 * 86_400_000).toISOString() }).select("id").single(),
    "make the agreement's link",
  ).id;
  const asked = await askAgreement(linkId);
  const { token } = newLinkToken();
  const issued = await admin.rpc("link_token_add", { p_client_id: clientId, p_link_id: linkId, p_token_hash: tokenHash(token), p_reason: "staff" });
  if (issued.error) throw new Error(`fixture: could not issue the agreement link's token: ${issued.error.code}`);
  const business = `Trifecta Funding ${stamp}`;
  const shown = shownHash([...ACME_AGREEMENT.clauses], (await portalDisclosure(scopedDb(admin, clientId), business)).lines);
  const cookie = await portalPass(token); // ES-2a fix round 1 (item 1)
  const press = (body: Record<string, unknown>) => portalSign(json(`/d/${token}/sign`, { requestIds: [asked.id], eRecords: true, name: "Ann Reyes", initials: TYPED, shown, ...body }, cookie), ctx(token));
  // ES-2a fix round 1 (m8 on the portal): a name the copy cannot print, before the agreement's request, consent or signature
  for (const [body, status, error] of [[{ initials: [...TYPED.slice(0, 6), ""] }, 400, "INITIALS"], [{ shown: await shownNow(f.deal) }, 409, "CHANGED"], [{ name: "Ann 😀 Reyes" }, 400, "GLYPH"]] as const) {
    const refused = await press(body);
    expect([refused.status, ((await refused.json()) as { error: string }).error]).toEqual([status, error]);
  }
  expect([await requestsOf(f.deal), await contracts(f.deal), await agreementGrant(f.contact)]).toEqual([[], [], []]);
  const started = performance.now();
  expect(await (await press({})).json()).toEqual({ done: "signed" });
  console.info(`F2-B sign press (the fee agreement alone): ${Math.round(performance.now() - started)} ms`);
  expect((await requestsOf(f.deal)).map((r) => [r.purpose, r.status])).toEqual([["fee_agreement", "signed"]]);
  expect(await agreementGrant(f.contact)).toHaveLength(1);
  expect(await application(f.linkId)).toBe("needed"); // the application on the other link is untouched
  const again = await press({});
  expect([again.status, ((await again.json()) as { error: string }).error]).toEqual([409, "SIGNED"]);

  // EN901 (M1): signed, but the grant was never written (its write failed after the signature): the next press writes the grant only,
  // with no second signed copy
  superuserQuery(`update public.document_requests set status = 'needed', authorization_id = null where id = ${asked.id} returning id`);
  superuserQuery(`delete from public.authorizations where contact_id = ${f.contact} and kind = 'fee_terms' returning id`);
  const contractsBefore = (await contracts(f.deal)).length;
  expect(await (await press({})).json()).toEqual({ done: "signed" });
  expect((await requestsOf(f.deal)).map((r) => [r.purpose, r.status])).toEqual([["fee_agreement", "signed"]]);
  expect((await contracts(f.deal)).length).toBe(contractsBefore);
  expect(await agreementGrant(f.contact)).toHaveLength(1);
});

// Task F2-C2 (funding F-2 spec §6.3, §6.4, §6.7): owner 2 on their own link: Ask makes it (owner_link_ask, any member), they give their home
// address (written to their own contact only) and sign their own copy as its one signer, with the two permissions and never the fee; the
// request keeps the answers' digest (C575), and the applicant's own application still waits for the applicant.
test("F2-C2: the sign route signs as owner 2 on their own link, and never writes fee_terms there", async () => {
  const f = await file("Lia");
  const company = ok(await admin.from("contacts").select("company_id").eq("id", f.contact).single(), "read the company").company_id;
  const luis = ok(
    await admin.from("contacts").insert({ client_id: clientId, first_name: "Luis", last_name: "Ortiz", email: `luis.${stamp}@example.test`, company_id: company, custom: { ownership_percent: 40 } }).select("id").single(),
    "add owner 2",
  ).id;
  const linkId = ok(await owner.client.rpc("owner_link_ask", { p_opportunity_id: f.deal, p_contact_id: luis }), "ask owner 2") as number;
  const { token } = newLinkToken();
  if ((await admin.rpc("link_token_add", { p_client_id: clientId, p_link_id: linkId, p_token_hash: tokenHash(token), p_reason: "staff" })).error) throw new Error("issue owner 2's token");

  const home = { home_street: "2 Oak Lane", home_city: "Queens", home_state: "NY", home_zip: "11375", home_phone: "" };
  expect((await answersRoute(json(`/d/${token}/answers`, { step: 4, answers: home }), ctx(token))).status).toBe(200);
  expect(ok(await admin.from("contacts").select("custom").eq("id", luis).single(), "read owner 2").custom).toMatchObject({ home_street: "2 Oak Lane", home_zip: "11375" });
  expect(ok(await admin.from("contacts").select("custom").eq("id", f.contact).single(), "read the applicant").custom).toEqual({ ownership_percent: 60 });

  const db = scopedDb(admin, clientId);
  const business = `Trifecta Funding ${stamp}`;
  const copy = await composeApplication(db, f.deal, business, luis);
  expect(copy.text).toContain("Signature of Luis Ortiz");
  const boxes = ok(await admin.from("document_requests").select("id, authorization_kind").eq("link_id", linkId).eq("kind", "authorization").order("position"), "read owner 2's boxes");
  expect(boxes.map((b) => b.authorization_kind)).toEqual(["data_sharing", "credit_pull"]);
  const shown = shownHash(copy.text, (await portalDisclosure(db, business)).lines);
  const response = await portalSign(json(`/d/${token}/sign`, { requestIds: boxes.map((b) => b.id), eRecords: true, name: "Luis Ortiz", shown }, await portalPass(token)), ctx(token));
  expect(await response.json()).toEqual({ done: "signed" });

  const requests = ok(await admin.from("signing_requests").select("id, contact_id, status, answers_sha256, signing_signers(contact_id, status)").eq("opportunity_id", f.deal), "read the requests");
  expect(requests).toEqual([{ id: expect.any(Number), contact_id: luis, status: "signed", answers_sha256: `\\x${copy.answersSha256}`, signing_signers: [{ contact_id: luis, status: "signed" }] }]);
  expect(await granted(luis)).toEqual(["credit_pull", "data_sharing"]); // never fee_terms on an owner link
  expect(await granted(f.contact)).toEqual([]);
  expect(await application(linkId)).toBe("done");
  expect(await application(f.linkId)).toBe("needed"); // the applicant's own signature still waits
  expect(await getApplicationState({ opportunity_id: f.deal })).toEqual({ ok: true, data: { state: "none", request_id: null } }); // the applicant's, not owner 2's
  // owner 2's signed copy is on the deal and every package lists it (F2-2b)
  const signedRows = ok(await admin.from("signing_requests").select("status, signed_document_id, signing_signers(name)").eq("opportunity_id", f.deal), "read the copies");
  expect(signedCopies(signedRows).map((c) => c.name)).toEqual(["Luis Ortiz"]);
  // EN908 (M8): the file's history has his signature, on the deal and his contact
  const history = ok(await admin.from("activities").select("contact_id, body").eq("opportunity_id", f.deal).eq("type", "system"), "read the history");
  expect(history.filter((a) => (a.body as { event?: string }).event === "signed").map((a) => a.contact_id)).toEqual([luis]);
});

// EN908 (I1): one company source, the deal's (as deal_owner, the deal page and client_message_approve read it): an owner of the deal's
// company who is not in the applicant's own company signs a copy naming him, with only his own last 4
test("EN908 I1: an owner of the deal's company, not the applicant's, signs a copy naming him with only his own last 4", async () => {
  const f = await file("Mae");
  const dealCompany = ok(await admin.from("companies").insert({ client_id: clientId, name: `Mae Holdings ${stamp}` }).select("id").single(), "make the deal's company").id;
  ok(await admin.from("opportunities").update({ company_id: dealCompany }).eq("id", f.deal).select("id"), "the deal's own company");
  const ray = ok(
    await admin.from("contacts").insert({ client_id: clientId, first_name: "Ray", last_name: "Stone", email: `ray.${stamp}@example.test`, company_id: dealCompany, custom: { ownership_percent: 30 } }).select("id").single(),
    "add an owner of the deal's company",
  ).id;
  const values = [{ contact_id: f.contact, kind: "ssn", last4: "1234" }, { contact_id: ray, kind: "ssn", last4: "5678" }];
  ok(await admin.from("vault_values").insert(values.map((v) => ({ client_id: clientId, ...v, received_on: "2026-11-01" }))).select("id"), "their numbers on file");
  const db = scopedDb(admin, clientId);
  const copy = await composeApplication(db, f.deal, `Trifecta Funding ${stamp}`, ray);
  expect(copy.text).toContain("Signature of Ray Stone");
  expect(copy.text).toContain(`Legal name: Mae Holdings ${stamp}`);
  expect(copy.text).toContain("SSN: on file, ending 5678");
  expect(copy.text.join("\n")).not.toContain("1234");
  // the applicant's copy lists him as an owner, his number on file; a contact who is not on the application has no copy at all
  expect((await composeApplication(db, f.deal, `Trifecta Funding ${stamp}`)).text).toContain("Ray Stone: 30%");
  await expect(composeApplication(db, f.deal, `Trifecta Funding ${stamp}`, 999_999_999)).rejects.toMatchObject({ code: "NOT_FOUND" });
});

// EN912: a deal whose company is not set yet (the New deal form has no company field) reads its contact's business and owners
test("EN912: a deal with no company yet prints its contact's business and owners", async () => {
  const f = await file("Zoe");
  const company = ok(await admin.from("contacts").select("company_id").eq("id", f.contact).single(), "read the company").company_id;
  ok(await admin.from("opportunities").update({ company_id: null }).eq("id", f.deal).select("id"), "a deal with no company");
  const kit = ok(
    await admin.from("contacts").insert({ client_id: clientId, first_name: "Kit", last_name: "Lane", email: `kit.${stamp}@example.test`, company_id: company, custom: { ownership_percent: 40 } }).select("id").single(),
    "add an owner of the contact's company",
  ).id;
  const db = scopedDb(admin, clientId);
  const applicant = await composeApplication(db, f.deal, `Trifecta Funding ${stamp}`);
  expect(applicant.text).toContain("Legal name: Zoe Bakery LLC");
  expect(applicant.text).toContain("Kit Lane: 40%");
  expect((await composeApplication(db, f.deal, `Trifecta Funding ${stamp}`, kit)).text).toContain("Signature of Kit Lane");
});

// ---------------------------------------------------------------- ES-2a fix round 2 (EN996)

const plainCode = (f: { token: string }, fields: Record<string, string>) => {
  const request = form(`/d/${f.token}/code`, fields);
  request.headers.delete("accept");
  return portalCode(request, ctx(f.token));
};
const words = (text: string) => text.replace(/\s+/g, " ");
const copyText = async (deal: number) => {
  const [request] = (await requestsOf(deal)).filter((r) => r.purpose === "funding_application" && r.status === "signed");
  return drawnText(await readSealed(scopedDb(admin, clientId), admin, request!.signed_document_id!, null));
};

// I1 (re-review): the code the client asked for goes on a closed day (send anyway: only CLOSED_DAY is skipped)
test("fix 2 (I1): on a closed day the portal's code still goes, and the client signs", async () => {
  const closed = ok(await admin.from("client_closed_days").insert({ client_id: clientId, label: "Holiday", starts_on: "2000-01-01", ends_on: "2099-12-31" }).select("id").single(), "close the business").id;
  try {
    const f = await file("Cal"); // file() asks for the code and types it: it would fail with CODE_NOT_SENT
    expect(await (await sign(f)).json()).toEqual({ done: "signed" });
  } finally {
    ok(await admin.from("client_closed_days").delete().eq("id", closed).select("id"), "open the business again");
  }
});

// I1: a typed demo client (the send gate's own test, public.demo_prospects) gets no email: the page shows the code with plain demo words, and
// the certificate says a demo code was shown on screen; a real client never sees the code (no code in the answer, no demo cookie)
test("fix 2 (I1): a demo client's code is shown on the page, never emailed; a real client's never is", async () => {
  const real = await file("Ren", false);
  const sentReal = await plainCode(real, { action: "send" });
  expect([sentReal.headers.get("location"), sentReal.headers.get("set-cookie")]).toEqual([`/d/${real.token}?code=sent`, null]);

  // the service role cannot write demo_prospects: the superuser makes the client a demo for this test
  const demo = (superuserQuery(`insert into public.demo_prospects (agency_id, client_id, business_name, trade) select agency_id, id, 'Demo Bakery', 'other' from public.clients where id = ${clientId} returning id`) as { id: number }[])[0]!.id;
  // C608: the typed demo path is our own agency's only; this file's agency is an outside one until asOwnAgency names it
  const restore = asOwnAgency(fx.agencyId);
  try {
    const f = await file("Dot", false);
    const before = mail.sent.length;
    const shown = await plainCode(f, { action: "send" });
    expect([shown.status, shown.headers.get("location")]).toEqual([303, `/d/${f.token}?code=demo`]);
    const cookie = shown.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^signer_demo_code=\d{6}; Path=\/d\/[A-Za-z0-9_-]{43}; Max-Age=600; HttpOnly; SameSite=Lax/);
    expect(cookie).toContain(`Path=/d/${f.token};`);
    const code = /^signer_demo_code=(\d{6})/.exec(cookie)![1]!;
    expect(mail.sent.length).toBe(before); // no email
    expect(ok(await admin.from("messages").select("id").eq("contact_id", f.contact), "read the messages")).toEqual([]);
    const passed = await plainCode(f, { action: "check", code });
    expect(passed.headers.get("location")).toBe(`/d/${f.token}?code=passed`);
    expect(await (await sign({ ...f, cookie: passed.headers.get("set-cookie")!.split(";")[0]! })).json()).toEqual({ done: "signed" });
    expect(words(await copyText(f.deal))).toMatch(/Identity check: a demo code shown on screen \(a demo client: no email goes out\), passed/);
  } finally {
    restore();
    superuserQuery(`delete from public.demo_prospects where id = ${Number(demo)} returning id`);
  }
});

// C608 (EN1006; security check F1): an outside agency's demo_prospects row (an owner could once save one on a client they marked internal)
// never shows the code: no code in the answer, no demo cookie.
test("C608: an outside agency's typed demo client is never shown its code", async () => {
  const demo = (superuserQuery(`insert into public.demo_prospects (agency_id, client_id, business_name, trade) select agency_id, id, 'Demo Bakery', 'other' from public.clients where id = ${clientId} returning id`) as { id: number }[])[0]!.id;
  try {
    const f = await file("Dut", false);
    const sent = await plainCode(f, { action: "send" });
    expect(sent.headers.get("set-cookie")).toBeNull();
    expect(sent.headers.get("location")).not.toBe(`/d/${f.token}?code=demo`);
    superuserQuery(`update private.link_identities set code_sent_at = now() - interval '2 minutes' where link_hash = decode('${sha256(Buffer.from(f.token))}', 'hex') returning link_id`);
    expect(await (await portalCode(form(`/d/${f.token}/code`, { action: "send" }), ctx(f.token))).json()).not.toHaveProperty("code");
  } finally {
    superuserQuery(`delete from public.demo_prospects where id = ${Number(demo)} returning id`);
  }
});

// Fix 4b (EN1003): a client of the demo agency (agencies.is_demo) takes the typed demo client's path: no email, the code in the page's
// cookie and the script's answer, the certificate's demo line. Our own agency's client and this file's (an outside agency's) never see it.
test("fix 4b: a demo agency's client is shown its code; our own agency's and an outside client never are", async () => {
  const noCode = async (f: { token: string; contact: number }) => {
    const before = mail.sent.length;
    const sent = await plainCode(f, { action: "send" });
    expect([sent.headers.get("location"), sent.headers.get("set-cookie")]).toEqual([`/d/${f.token}?code=sent`, null]);
    expect(mail.sent.length).toBe(before + 1); // emailed
    superuserQuery(`update private.link_identities set code_sent_at = now() - interval '2 minutes' where link_hash = decode('${sha256(Buffer.from(f.token))}', 'hex') returning link_id`);
    expect(await (await portalCode(form(`/d/${f.token}/code`, { action: "send" }), ctx(f.token))).json()).toEqual({ done: "sent" }); // the script's answer: no code
  };
  await noCode(await file("Out", false));
  const restore = asOwnAgency(fx.agencyId);
  try {
    await noCode(await file("Own", false));
  } finally {
    restore();
  }

  // the service role cannot write agencies (rls_hardening revoked it from members; the platform sets the flag): the superuser makes this
  // file's agency the demo workspace for this test
  superuserQuery(`update public.agencies set is_demo = true where id = ${Number(fx.agencyId)} returning id`);
  try {
    const f = await file("Dag", false);
    const before = mail.sent.length;
    const asked = await portalCode(form(`/d/${f.token}/code`, { action: "send" }), ctx(f.token));
    const { code } = (await asked.json()) as { done: string; code: string };
    expect(code).toMatch(/^\d{6}$/); // the script's answer holds the code
    expect(mail.sent.length).toBe(before); // no email
    expect(ok(await admin.from("messages").select("id").eq("contact_id", f.contact), "read the messages")).toEqual([]);
    superuserQuery(`update private.link_identities set code_sent_at = now() - interval '2 minutes' where link_hash = decode('${sha256(Buffer.from(f.token))}', 'hex') returning link_id`);
    const shown = await plainCode(f, { action: "send" }); // the form's answer: the code in the 10-minute HttpOnly cookie
    expect([shown.status, shown.headers.get("location")]).toEqual([303, `/d/${f.token}?code=demo`]);
    const cookie = shown.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^signer_demo_code=\d{6}; Path=\/d\/[A-Za-z0-9_-]{43}; Max-Age=600; HttpOnly; SameSite=Lax/);
    const passed = await plainCode(f, { action: "check", code: /^signer_demo_code=(\d{6})/.exec(cookie)![1]! });
    expect(passed.headers.get("location")).toBe(`/d/${f.token}?code=passed`);
    expect(await (await sign({ ...f, cookie: passed.headers.get("set-cookie")!.split(";")[0]! })).json()).toEqual({ done: "signed" });
    expect(words(await copyText(f.deal))).toMatch(/Identity check: a demo code shown on screen \(a demo client: no email goes out\), passed/);
  } finally {
    superuserQuery(`update public.agencies set is_demo = false where id = ${Number(fx.agencyId)} returning id`);
  }
});

// N2 (security re-review): the certificate names the address the code went to, not the one staff's send used
test("fix 2 (N2): the certificate names the address the code went to", async () => {
  const f = await file("Nia", false);
  session.client = owner.client;
  const sent = await sendApplicationToSign({ opportunity_id: f.deal });
  if (!sent.ok) throw new Error(sent.error);
  const moved = `nia.new.${stamp}@example.test`;
  ok(await admin.from("contacts").update({ email: moved }).eq("id", f.contact).select("id"), "the contact's address changes");
  const cookie = await portalPass(f.token);
  expect(mail.sent.at(-1)!.to).toBe(moved);
  expect(await (await sign({ ...f, cookie })).json()).toEqual({ done: "signed" });
  expect(words(await copyText(f.deal))).toContain(`Identity check: a code emailed to ${moved}, passed`);
});

// N1 (security re-review): /d/<token>/code has the signer link's post limits: 30 a minute per link [A]
test("fix 2 (N1): the portal's code step takes at most 30 posts a minute per link", async () => {
  const f = await file("Lim", false);
  for (let n = 0; n < 30; n += 1) expect((await portalCode(form(`/d/${f.token}/code`, { action: "check", code: "" }), ctx(f.token))).status).toBe(400);
  const slow = await portalCode(form(`/d/${f.token}/code`, { action: "check", code: "" }), ctx(f.token));
  expect([slow.status, slow.headers.get("retry-after"), ((await slow.json()) as { error: string }).error]).toEqual([429, "60", "SLOW"]);
});

// The portal's late lock (re-review): two presses on one link at once queue on the link's own lock: one signs, the other stops with a
// refusal in words when the first got there (never a 500: before, the second's text, permission or link step threw), one signed request and
// no orphan file
test("fix 2: two Sign and send presses on one link at once: one signs, never a deadlock", { timeout: 120_000 }, async () => {
  for (let round = 0; round < 3; round += 1) {
    const f = await file(`Two${round}`);
    const answers = await Promise.all([sign(f), sign(f)]);
    const bodies = (await Promise.all(answers.map((a) => a.json()))) as { done?: string; error?: string; message?: string }[];
    expect(answers.map((a) => a.status).filter((s) => s >= 500)).toEqual([]);
    expect(bodies.filter((b) => b.error).every((b) => typeof b.message === "string" && b.message.length > 0)).toBe(true);
    expect(bodies.filter((b) => b.done === "signed").length).toBeGreaterThanOrEqual(1);
    const requests = await requestsOf(f.deal);
    expect(requests.map((r) => [r.purpose, r.status])).toEqual([["funding_application", "signed"]]);
    expect((await contracts(f.deal)).map((d) => d.status)).toEqual(["stored", "stored"]); // the original and the signed copy, no orphan
  }
});

test("fix 2 (N5): the portal refuses a name with a hidden format character, before anything is written", async () => {
  const f = await file("Hid");
  const refused = await sign(f, { name: "Hid\u200bReyes" });
  expect([refused.status, ((await refused.json()) as { error: string }).error]).toEqual([400, "NAME_HIDDEN"]);
  expect([await requestsOf(f.deal), await contracts(f.deal), await granted(f.contact)]).toEqual([[], [], []]);
});

// ---------------------------------------------------------------- ES-2a fix round 3 (EN997)

const codeSend = async (token: string) => (await portalCode(form(`/d/${token}/code`, { action: "send" }), ctx(token))).json();
// five wrong codes on this token: the code just emailed tells which one is never right
async function lockOn(token: string) {
  const sent = await codeSend(token);
  expect(sent).toEqual({ done: "sent" });
  const right = /\b(\d{6})\b/.exec(mail.sent.at(-1)!.body)![1]!;
  const wrong = right === "000000" ? "111111" : "000000";
  for (let n = 0; n < 5; n += 1) await portalCode(form(`/d/${token}/code`, { action: "check", code: wrong }), ctx(token));
}

// G1 (security review): the lock is never cleared. Its time is the link's floor, raised to the latest lock; a token issued after it starts
// fresh, every token issued at or before it answers locked (the link's own token too), and a routine client message's token unlocks nothing
test("fix 3 (G1): a lock stays: a token issued after it starts fresh, every older one stays locked, a client message's token changes nothing", async () => {
  const f = await file("Gus", false);
  const db = scopedDb(admin, clientId);
  const expires = new Date(Date.now() + 14 * 86_400_000).toISOString();
  const own0 = (await issueDocumentLink(db, f.linkId, expires))!.slice(3); // the link's own token, issued before the lock
  await lockOn(f.token);
  for (const token of [f.token, own0]) expect(await codeSend(token)).toMatchObject({ error: "LOCKED" });
  // a routine client message mints its token as client-messages.ts does (link_token_add, reason email): the old tokens stay locked
  const message = newLinkToken();
  expect((await db.rpc("link_token_add", { p_link_id: f.linkId, p_token_hash: message.hash, p_reason: "email" })).error).toBeNull();
  for (const token of [f.token, own0]) expect(await codeSend(token)).toMatchObject({ error: "LOCKED" });
  // staff send a new link: token 3 starts fresh, token 1 stays locked
  const three = newLinkToken().token;
  expect((await admin.rpc("link_token_add", { p_client_id: clientId, p_link_id: f.linkId, p_token_hash: tokenHash(three), p_reason: "staff" })).error).toBeNull();
  await lockOn(three); // its code goes (fresh), then 5 wrong codes lock it too
  for (const token of [f.token, three, own0, message.token]) expect(await codeSend(token)).toMatchObject({ error: "LOCKED" });
  // the link's own token issued again after the latest lock starts fresh
  const own1 = (await issueDocumentLink(db, f.linkId, expires))!.slice(3);
  expect(await codeSend(own1)).toEqual({ done: "sent" });
  expect(await codeSend(three)).toMatchObject({ error: "LOCKED" });
});

const run = promisify(execFile);
const CLI = ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "--output-format", "json"];
const sql = async <T>(text: string) => JSON.parse((await run(process.execPath, [...CLI, text])).stdout) as T[];

// P1 (security review): a press from a browser that never passed the code reads the pass first, with no lock, so it queues on nothing (here:
// a third session holds the link's own lock, which a press takes first) and writes nothing
test("fix 3 (P1): a press that never passed the code takes no lock and writes nothing", { timeout: 120_000 }, async () => {
  const f = await file("Pia", false);
  const marker = `60.${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`;
  const holding = run(process.execPath, [...CLI, `do $hold$ begin perform pg_advisory_xact_lock(hashtextextended('document_link:' || ${f.linkId}, 0)); perform pg_sleep(${marker}); end $hold$`]).catch(() => undefined);
  const holder = `select pid from pg_stat_activity where query like '%pg_sleep(${marker})%' and pid <> pg_backend_pid()`;
  try {
    for (const end = Date.now() + 60_000; (await sql<{ n: number }>(`select count(*)::int as n from (${holder}) h`))[0]!.n === 0; ) {
      if (Date.now() > end) throw new Error("the holding session never started");
      await new Promise((done) => setTimeout(done, 100));
    }
    const pressed = await Promise.race([
      sign(f).then(async (r) => [r.status, ((await r.json()) as { error: string }).error]),
      new Promise((done) => setTimeout(() => done("waited on a lock"), 15_000)),
    ]);
    expect(pressed).toEqual([403, "IDENTITY"]);
    expect([await requestsOf(f.deal), await contracts(f.deal), await granted(f.contact)]).toEqual([[], [], []]);
  } finally {
    await sql(`select pg_cancel_backend(pid) from (${holder}) h`);
    await holding;
  }
});

// The old lock inversion (correctness review): staff ask for an owner's link (owner_link_ask locked the deal, then the link) while that owner
// presses Sign on it (the link, then the deal). Both take the link's own lock first now: one clear outcome, never a deadlock
test("fix 3: staff asking for an owner's link while that owner presses Sign: one clear outcome, never a deadlock", { timeout: 180_000 }, async () => {
  const db = scopedDb(admin, clientId);
  const business = `Trifecta Funding ${stamp}`;
  for (let round = 0; round < 4; round += 1) {
    const f = await file(`Own${round}`);
    const company = ok(await admin.from("contacts").select("company_id").eq("id", f.contact).single(), "read the company").company_id;
    const luis = ok(
      await admin.from("contacts").insert({ client_id: clientId, first_name: "Luis", last_name: `Ortiz ${round}`, email: `luis.${round}.${stamp}@example.test`, company_id: company, custom: { ownership_percent: 40 } }).select("id").single(),
      "add owner 2",
    ).id;
    const linkId = ok(await owner.client.rpc("owner_link_ask", { p_opportunity_id: f.deal, p_contact_id: luis }), "ask owner 2") as number;
    const { token } = newLinkToken();
    if ((await admin.rpc("link_token_add", { p_client_id: clientId, p_link_id: linkId, p_token_hash: tokenHash(token), p_reason: "staff" })).error) throw new Error("issue owner 2's token");
    const cookie = await portalPass(token);
    const copy = await composeApplication(db, f.deal, business, luis);
    const boxes = ok(await admin.from("document_requests").select("id").eq("link_id", linkId).eq("kind", "authorization").order("position"), "read owner 2's boxes");
    const shown = shownHash(copy.text, (await portalDisclosure(db, business)).lines);
    const press = () => portalSign(json(`/d/${token}/sign`, { requestIds: boxes.map((b) => b.id), eRecords: true, name: `Luis Ortiz ${round}`, shown }, cookie), ctx(token));
    const [signed, asked] = await Promise.all([new Promise((done) => setTimeout(done, round * 30)).then(press), owner.client.rpc("owner_link_ask", { p_opportunity_id: f.deal, p_contact_id: luis })]);
    expect(await signed.json()).toEqual({ done: "signed" });
    // the ask found his open link (before the signature) or was told he signed (after it); never a deadlock
    expect(asked.error?.code).not.toBe("40P01");
    expect(asked.error === null ? asked.data : asked.error.message).toSatisfy((v: unknown) => v === linkId || /already signed the application/.test(String(v)));
  }
});

// P1: Sign and send has the signer link's post limits, shared with the code step: 30 a minute per link [A]
test("fix 3 (P1): Sign and send takes at most 30 posts a minute per link", async () => {
  const f = await file("Lim2", false);
  for (let n = 0; n < 30; n += 1) expect((await sign(f, { eRecords: false })).status).toBe(400);
  const slow = await sign(f, { eRecords: false });
  expect([slow.status, slow.headers.get("retry-after"), ((await slow.json()) as { error: string }).error]).toEqual([429, "60", "SLOW"]);
});
