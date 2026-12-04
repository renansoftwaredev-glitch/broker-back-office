// Broker P1 Task 5 (spec 6.2, 6.4): "Send a file" in the agent portal against the local Supabase. An agent with no signed agreement is
// turned back; one with it sends a file: the owners and admins get the new-file email, the business owner gets "Finish your application"
// on the engine tick with a working /d/ link, and the agent lands on the file's page. Uploads: a wrong type or a file too big is answered
// in words and nothing else changes; a good one is received. Every post needs the app's Origin and the session's CSRF token.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { fakeEmail, tick } from "./engine-fixture";
import { type MockResendAccount, type ResendMock, startResendMock } from "./mocks/resend";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
const later = vi.hoisted(() => ({ pending: [] as Promise<unknown>[] }));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (run: () => unknown) => {
    later.pending.push(Promise.resolve().then(run));
  },
}));

import { POST as sendRoute } from "@/app/(public)/partners/[code]/send/file/route";
import { POST as beginRoute } from "@/app/(public)/partners/[code]/files/[ref]/upload/route";
import { POST as finishRoute } from "@/app/(public)/partners/[code]/files/[ref]/upload/[documentId]/route";
import { sendPartnerDocument } from "@/lib/actions/signing";
import { addPartnerStarterDocuments } from "@/lib/actions/signing";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { csrfFor } from "@/lib/partners/auth";
import { agentCanSend } from "@/lib/partners/files-server";
import { newLinkToken } from "@/lib/proposals/token";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
const DOMAIN = `send-${stamp}.example.test`;
const ORIGIN = new URL(process.env.APP_URL!).origin;
let fx: Fixture;
let owner: Member;
let ownerEmail = "";
let resend: ResendMock;
let account: MockResendAccount;
let clientId = 0;
let code = "";
const signed = newLinkToken();
const unsigned = newLinkToken();
const other = newLinkToken(); // a second agent with the agreement signed

const FILE = { business_name: `Copperline Bakery ${stamp}`, first_name: "Dana", last_name: "Copperline", email: `dana-${stamp}@copperline.test`,
               phone: "2125550187", amount: "25,000", purpose: "Equipment", owner_tick: "on", consent_tick: "on" };
function post(path: string, body: string, type: string, { token = signed.token, origin = ORIGIN as string | null, csrf = "" } = {}) {
  const headers: Record<string, string> = { "content-type": type, "content-length": String(Buffer.byteLength(body)), cookie: `partner_session=${token}` };
  if (origin) headers.origin = origin;
  if (csrf) headers["x-csrf"] = csrf;
  return new Request(`${ORIGIN}${path}`, { method: "POST", body, headers });
}
const send = (fields: Record<string, string>, options: { token?: string; origin?: string | null; csrf?: string } = {}) => {
  const token = options.token ?? signed.token;
  const body = new URLSearchParams({ ...FILE, csrf: options.csrf ?? csrfFor(token), ...fields }).toString();
  return sendRoute(post(`/partners/${code}/send/file`, body, "application/x-www-form-urlencoded", { token, origin: options.origin }), { params: Promise.resolve({ code }) });
};
const begin = (ref: string, json: object, token = signed.token) =>
  beginRoute(post(`/partners/${code}/files/${ref}/upload`, JSON.stringify(json), "application/json", { token, csrf: csrfFor(token) }), { params: Promise.resolve({ code, ref }) });
const finish = (ref: string, documentId: number, token = signed.token) =>
  finishRoute(post(`/partners/${code}/files/${ref}/upload/${documentId}`, "{}", "application/json", { token, csrf: csrfFor(token) }), {
    params: Promise.resolve({ code, ref, documentId: String(documentId) }),
  });
const settled = async () => void (await Promise.all(later.pending.splice(0)));
let ref = "";

beforeAll(async () => {
  resend = await startResendMock();
  process.env.RESEND_BASE_URL = resend.url;
  account = resend.addAccount();
  account.domains.push({ id: randomUUID(), name: DOMAIN, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
  fx = await Fixture.create(admin);
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Send Funding ${stamp}`, pack_key: "funding" }).select("id").single(), "make a client").id;
  await fx.ownAccount(clientId);
  const secret = `conn_resend_${clientId}`;
  ok(await admin.rpc("connection_secret_store", { p_client_id: clientId, p_name: secret, p_secret: account.key }), "store the key");
  ok(await admin.from("connections").insert({ client_id: clientId, provider: "resend", status: "connected", account_ref: `office@${DOMAIN}`, vault_secret_name: secret }).select("id"), "connect Resend");
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "resend" }, { onConflict: "client_id" }).select("client_id"), "send through Resend");
  ok(await admin.from("broker_profiles").insert({ client_id: clientId, legal_name: "Send Funding LLC", address: "100 Example St, Orlando, FL 32801", phone: "+14075550100" }).select("id"), "the broker profile");
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "business_funding", name: "Business funding" }).select("id").single(), "make the pipeline").id;
  ok(await admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipeline, key: "new_application", name: "New Application", position: 0, kind: "open" }).select("id"), "its stage");
  owner = await fx.owner();
  ownerEmail = (await admin.auth.admin.getUserById(owner.id)).data.user!.email!;
  session.client = owner.client;
  ok(await owner.client.rpc("partner_program_save", { p_client_id: clientId, p_name: "Send Funding", p_kind: "funding" }), "start the program");
  code = ok(await admin.from("partner_programs").select("code").eq("client_id", clientId).single(), "read the code").code;
  expect(await addPartnerStarterDocuments({ client_id: clientId })).toMatchObject({ ok: true });
  // two agents on no commission: the first signs the agreement (marked signed here; the signing flow has its own tests), the second does not
  for (const [name, session_, sign] of [["Lakeshore", signed, true], ["Meridian", unsigned, false], ["Harbor", other, true]] as const) {
    const made = ok(await owner.client.rpc("partner_add", { p_client_id: clientId, p_name: name, p_kind: "iso", p_person_name: `${name} Agent`, p_email: `${name.toLowerCase()}-${stamp}@example.test` }), "add") as { partner_id: number; user_id: number };
    ok(await admin.from("partner_sessions").insert({ id_hash: session_.hash, client_id: clientId, partner_user_id: made.user_id, expires_at: new Date(Date.now() + 86_400_000).toISOString() }).select("client_id"), "sign in");
    if (sign) {
      const sent = await sendPartnerDocument({ client_id: clientId, partner_id: made.partner_id, kind: "agreement" });
      expect(sent).toMatchObject({ ok: true });
      const copy = ok(await admin.from("vault_documents").insert({ client_id: clientId, class: "contract", file_name: "contract-1.pdf", mime: "application/pdf", size_bytes: 10,
        status: "stored", source: "signing", storage_path: `${clientId}/${randomUUID()}` }).select("id").single(), "a signed copy");
      ok(await admin.from("signing_requests").update({ status: "signed", signed_at: new Date().toISOString(), signed_document_id: copy.id, signed_sha256: `\\x${"a".repeat(64)}` })
        .eq("id", (sent as { data: { request_id: number } }).data.request_id).select("id"), "mark it signed");
    }
  }
});

afterAll(async () => {
  await fx?.cleanup();
  await resend?.close();
});

test("an agent with no signed agreement is sent back with the reason; nothing is made", async () => {
  const res = await send({}, { token: unsigned.token });
  expect(res.headers.get("location")).toBe(`/partners/${code}/send?error=agreement`);
  expect(ok(await admin.from("opportunities").select("id").eq("client_id", clientId), "read")).toHaveLength(0);
});

test("a post from another site, or without the session's CSRF token, is refused", async () => {
  expect((await send({}, { origin: "https://evil.example" })).status).toBe(403);
  expect((await send({}, { csrf: "x" })).status).toBe(403);
});

test("an agent sends a file: the broker is emailed, the owner gets Finish your application with a working link", async () => {
  const res = await send({});
  const location = res.headers.get("location") ?? "";
  const hit = new RegExp(`^/partners/${code}/files/(\\d+)\\?sent=1$`).exec(location);
  expect(hit).not.toBeNull();
  ref = hit![1]!;
  await settled();
  expect(account.emails.filter((e) => e.to.includes(ownerEmail)).map((e) => e.subject)).toContain(`New file from Lakeshore: Copperline Bakery ${stamp}`);
  const email = fakeEmail();
  for (let i = 0; i < 3 && email.sent.length === 0; i++) await tick({ providers: { email: email.sender } });
  const mail = email.sent.find((m) => m.to === FILE.email);
  expect(mail?.subject).toMatch(/^Finish your funding application with Send Funding/);
  expect(mail?.body).toMatch(/\/d\/[A-Za-z0-9_-]{43}/);
});

test("uploads: a file too big or of the wrong type is refused in words; a good one is received", async () => {
  const request = ok(await admin.from("document_requests").select("id, document_links!inner(opportunity_id), status").eq("client_id", clientId).eq("class", "bank_statement").single(), "the statements request");
  expect((await (await begin(ref, { requestId: request.id, mime: "application/pdf", size: 30 * 1024 * 1024 })).json())).toEqual({ error: LINK_COPY.uploadSize });
  expect((await (await begin(ref, { requestId: request.id, mime: "application/x-msdownload", size: 1000 })).json())).toEqual({ error: LINK_COPY.uploadType });
  expect((await begin(ref, { requestId: request.id, mime: "application/pdf", size: 1000 }, other.token)).status).toBe(404); // another agent's file
  const started = (await (await begin(ref, { requestId: request.id, mime: "application/pdf", size: 4 })).json()) as { documentId: number; url: string };
  expect(started.documentId).toBeGreaterThan(0);
  const put = await fetch(started.url, { method: "PUT", headers: { "Content-Type": "application/octet-stream", "x-upsert": "false" }, body: new Uint8Array([1, 2, 3, 4]) });
  expect(put.ok).toBe(true);
  expect(await (await finish(ref, started.documentId)).json()).toEqual({ ok: true });
  expect(ok(await admin.from("document_requests").select("status").eq("id", request.id).single(), "read").status).toBe("received");
});

// Final review, Important 1: finishing another agent's pending upload reads like a missing one (404), before Storage is asked
test("agent B cannot finish agent A's pending upload: the same 404 as a missing one", async () => {
  const started = (await (await begin(ref, { requestId: null, mime: "application/pdf", size: 4 })).json()) as { documentId: number };
  expect(started.documentId).toBeGreaterThan(0);
  expect((await finish(ref, started.documentId, other.token)).status).toBe(404);
  expect((await finish(ref, 99_999_999)).status).toBe(404);
});

// Final review, Important 6: the Send a file page asks first whether the agent may send, and why not
test("whether an agent may send: no agreement, or everything on file", async () => {
  expect(await agentCanSend(code, unsigned.token)).toBe("agreement");
  expect(await agentCanSend(code, signed.token)).toBe("ok");
});

