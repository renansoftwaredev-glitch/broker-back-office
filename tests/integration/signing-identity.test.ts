// Task ES-2a (item 8), end to end against the local Supabase and its Storage: a signer's identity check before the document opens. An
// access code the sender gives (hashed, never emailed), or a 6-digit code emailed on the signer's request (10 minutes, one a minute); every
// /s/<token> route refuses until this browser passed (its cookie, bound to the link), 5 wrong codes lock the link until Send again, the
// host's device skips it, and the certificate says which check each signer passed. Email goes to a fake sender.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { asOwnAgency, Fixture, localAdmin, type Member, ok, superuserExec } from "./db";
import { pdfText } from "./pdf-text";

process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // FC7: this run's own KEK unless the environment has one

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; body: string }[], n: 0 }));
vi.mock("@/lib/connectors/email", () => ({
  emailSenderFor: () => ({
    send: async (m: { to: string; subject: string; body: string }) => {
      mail.sent.push(m);
      mail.n += 1;
      return { providerId: `fake-${mail.n}` };
    },
  }),
}));

import { POST as codeRoute } from "@/app/(public)/s/[token]/code/route";
import { POST as consentRoute } from "@/app/(public)/s/[token]/consent/route";
import { POST as declineRoute } from "@/app/(public)/s/[token]/decline/route";
import { GET as documentRoute } from "@/app/(public)/s/[token]/document/route";
import { POST as fitRoute } from "@/app/(public)/s/[token]/fit/route";
import { POST as handOffRoute } from "@/app/(public)/s/[token]/hand-off/route";
import { POST as paperRoute } from "@/app/(public)/s/[token]/paper/route";
import { POST as signRoute } from "@/app/(public)/s/[token]/sign/route";
import { POST as viewRoute } from "@/app/(public)/s/[token]/view/route";
import { sendForSignature, sendSigningAgain, startInPerson } from "@/lib/actions/signing";
import { readSealed } from "@/lib/signing/store";
import { scopedDb } from "@/lib/sync/scoped-db";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
let fx: Fixture;
let clientId = 0;
let contactId = 0;
let owner: Member;

const ROBIN = "robin@example.com";
const tokenOf = (body: string) => /\/s\/([A-Za-z0-9_-]{43})/.exec(body)?.[1] ?? "";
const tokenFor = (to: string) => tokenOf(mail.sent.findLast((m) => m.to === to && /\/s\//.test(m.body))!.body);
const ctx = (token: string) => ({ params: Promise.resolve({ token }) });
// each post from its own address (the /s/ limit counts 60 posts a minute per address [A]; this file posts more)
let posts = 0;
const form = (path: string, fields: Record<string, string>, cookie?: string, json = true) => {
  const body = new URLSearchParams(fields).toString();
  posts += 1;
  return new Request(`http://localhost:3100${path}`, {
    method: "POST",
    body,
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "content-length": String(Buffer.byteLength(body)),
      "user-agent": "Integration",
      "x-forwarded-for": `203.0.113.${(posts % 250) + 1}`,
      ...(json && { accept: "application/json" }),
      ...(cookie && { cookie }),
    },
  });
};
const code = (token: string, fields: Record<string, string>, json = true) => codeRoute(form(`/s/${token}/code`, fields, undefined, json), ctx(token));
const check = (token: string, value: string) => code(token, { action: "check", code: value });
// the browser's cookie from a passing answer: name=value only, as a browser sends it back
const cookieOf = (answer: Response) => answer.headers.get("set-cookie")!.split(";")[0]!;
const sign = async (token: string, cookie?: string) => {
  const consented = await consentRoute(form(`/s/${token}/consent`, { consent: "on" }, cookie), ctx(token));
  if (consented.status !== 200) return consented;
  return signRoute(form(`/s/${token}/sign`, { consent: "on", method: "typed", name: "Robin Signer" }, cookie), ctx(token));
};
async function send(check: "access_code" | "email_code", accessCode?: string) {
  session.client = owner.client;
  const sent = await sendForSignature({
    client_id: clientId, contact_id: contactId, opportunity_id: null, title: `Service agreement ${stamp}`, source: "text", body: "The terms.",
    expires_in_days: 30, remind_every_days: 0, not_excluded: true, identity: [{ position: 1, check, ...(accessCode && { code: accessCode }) }],
  });
  if (!sent.ok) throw new Error(sent.error);
  return sent.data.request_id;
}
const signerOf = async (requestId: number) => ok(await admin.from("signing_signers").select("id").eq("request_id", requestId).single(), "read the signer").id;
const events = async (requestId: number) =>
  ok(await admin.from("signing_events").select("kind").eq("signer_id", await signerOf(requestId)).order("id"), "read the events").map((e) => e.kind);

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Sign Identity ${stamp}`, { connect: false })).id;
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "choose Gmail");
  ok(await admin.from("connections").insert({ client_id: clientId, provider: "google", status: "connected", account_ref: "office@identity.example" }).select("id"), "connect Gmail");
  contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Robin", last_name: "Signer", email: ROBIN }).select("id").single(), "make a contact").id;
  owner = await fx.member("owner");
});

afterAll(async () => {
  const files = ok(await admin.from("vault_documents").select("storage_path").eq("client_id", clientId), "list the files");
  if (files.length > 0) await admin.storage.from("vault").remove(files.map((f) => f.storage_path));
  await fx?.cleanup();
});

test("an access code: every route refuses until the code passes, then this browser signs and the certificate says so", async () => {
  mail.sent.length = 0;
  const requestId = await send("access_code", "Blue-7731");
  const token = tokenFor(ROBIN);
  expect(mail.sent.some((m) => /blue-?7731/i.test(m.body))).toBe(false); // the sender gives it themselves; no email carries it

  // before the check, nothing reads the document or acts: a page script gets 403 IDENTITY, a form post (and the document) goes back to the page
  for (const [route, path, fields] of [
    [viewRoute, "view", {}],
    [consentRoute, "consent", { consent: "on" }],
    [signRoute, "sign", { consent: "on", method: "typed", name: "Robin Signer" }],
    [declineRoute, "decline", { reason: "No" }],
    [paperRoute, "paper", {}],
    [handOffRoute, "hand-off", { name: "Bo Other", email: "bo@example.com", reason: "Owner" }],
    [fitRoute, "fit", { name: "Robin Signer" }],
  ] as const) {
    const refused = await route(form(`/s/${token}/${path}`, fields), ctx(token));
    expect([path, refused.status, await refused.json()]).toEqual([path, 403, { error: "IDENTITY" }]);
  }
  const page = await signRoute(form(`/s/${token}/sign`, { consent: "on", method: "typed", name: "Robin Signer" }, undefined, false), ctx(token));
  expect([page.status, page.headers.get("location")]).toEqual([303, `/s/${token}?error=IDENTITY`]);
  const doc = await documentRoute(new Request(`http://localhost:3100/s/${token}/document`), ctx(token));
  expect([doc.status, doc.headers.get("location")]).toEqual([303, `/s/${token}?error=IDENTITY`]);
  expect(await events(requestId)).not.toContain("viewed");

  const wrong = await check(token, "Blue-7732");
  expect([wrong.status, await wrong.json()]).toEqual([400, { error: "CODE_WRONG" }]);
  const passed = await check(token, " blue 7731 "); // case, spaces and dashes do not matter
  expect([passed.status, await passed.json()]).toEqual([200, { done: "identity" }]);
  const cookie = passed.headers.get("set-cookie")!;
  expect(cookie).toMatch(new RegExp(`^signer_check=[A-Za-z0-9_-]{43}; Path=/s/${token}; Max-Age=43200; HttpOnly; SameSite=Lax$`));
  expect((await sign(token)).status).toBe(403); // another browser still has to pass
  const read = await documentRoute(new Request(`http://localhost:3100/s/${token}/document`, { headers: { cookie: cookieOf(passed) } }), ctx(token));
  expect([read.status, read.headers.get("content-type")]).toEqual([200, "application/pdf"]);
  expect((await sign(token, cookieOf(passed))).status).toBe(200);
  expect(await events(requestId)).toEqual(expect.arrayContaining(["identity_failed", "identity_passed", "signed"]));

  const request = ok(await admin.from("signing_requests").select("status, signed_document_id").eq("id", requestId).single(), "read the request");
  expect(request.status).toBe("signed");
  const text = await pdfText(await readSealed(scopedDb(admin, clientId), admin, request.signed_document_id!, null));
  expect(text).toMatch(/Identity check: an access code the sender gave them, passed \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC/);
  expect(text).toContain("Identity check passed");
});

test("5 wrong codes lock the link until the sender sends a new one", async () => {
  mail.sent.length = 0;
  const requestId = await send("access_code", "GREEN42");
  const token = tokenFor(ROBIN);
  for (let i = 0; i < 4; i += 1) expect(await (await check(token, "RED42")).json()).toEqual({ error: "CODE_WRONG" });
  const locked = await check(token, "RED42");
  expect([locked.status, await locked.json()]).toEqual([403, { error: "LOCKED" }]);
  expect(await (await check(token, "GREEN42")).json()).toEqual({ error: "LOCKED" }); // even the right code
  expect((await events(requestId)).filter((k) => k === "identity_failed")).toHaveLength(5);
  expect(await events(requestId)).toContain("identity_locked");
  const again = await sendSigningAgain({ client_id: clientId, request_id: requestId });
  expect(again).toMatchObject({ ok: true, data: { emailed: true } });
  const fresh = tokenFor(ROBIN);
  expect(fresh).not.toBe(token);
  expect(await (await check(fresh, "GREEN42")).json()).toEqual({ done: "identity" }); // a new link starts fresh
});

test("an emailed code: asked for by a post, one a minute, stored without the code, good for 10 minutes and once", async () => {
  mail.sent.length = 0;
  const requestId = await send("email_code");
  const token = tokenFor(ROBIN);
  expect(mail.sent).toHaveLength(1); // the link only: no code goes until the signer asks for one
  expect(await (await check(token, "123456")).json()).toEqual({ error: "CODE_EXPIRED" });

  const asked = await code(token, { action: "send" }, false);
  expect([asked.status, asked.headers.get("location")]).toEqual([303, `/s/${token}?done=code_sent`]);
  const emailed = mail.sent.at(-1)!;
  expect(emailed.to).toBe(ROBIN);
  const digits = /\b(\d{6})\b/.exec(emailed.body)?.[1] ?? "";
  expect(digits).toMatch(/^\d{6}$/);
  const stored = ok(await admin.from("messages").select("body, status").eq("client_id", clientId).eq("kind", "signing_code"), "read the code emails");
  expect(stored).toHaveLength(1);
  expect(stored[0]!.status).toBe("sent");
  expect(stored[0]!.body).not.toContain(digits);
  expect(stored[0]!.body).toContain("[code]");
  expect(await (await code(token, { action: "send" })).json()).toEqual({ error: "CODE_SOON" });

  const wrong = digits === "000000" ? "111111" : "000000";
  expect(await (await check(token, wrong)).json()).toEqual({ error: "CODE_WRONG" });
  const passed = await check(token, digits);
  expect(await passed.json()).toEqual({ done: "identity" });
  expect(await (await check(token, digits)).json()).toEqual({ error: "CODE_EXPIRED" }); // used up
  expect(await events(requestId)).toEqual(expect.arrayContaining(["code_sent", "identity_failed", "identity_passed"]));

  // a code older than 10 minutes no longer opens it
  const signerId = await signerOf(requestId);
  superuserExec(`update private.signing_identities set code_sent_at = now() - interval '11 minutes' where signer_id = ${signerId}`);
  expect((await code(token, { action: "send" })).status).toBe(200);
  const later = /\b(\d{6})\b/.exec(mail.sent.at(-1)!.body)?.[1] ?? "";
  superuserExec(`update private.signing_identities set code_expires_at = now() - interval '1 second' where signer_id = ${signerId}`);
  expect(await (await check(token, later)).json()).toEqual({ error: "CODE_EXPIRED" });

  expect((await sign(token, cookieOf(passed))).status).toBe(200);
  const request = ok(await admin.from("signing_requests").select("signed_document_id").eq("id", requestId).single(), "read the request");
  const text = await pdfText(await readSealed(scopedDb(admin, clientId), admin, request.signed_document_id!, null));
  expect(text).toContain(`Identity check: a code emailed to ${ROBIN}, passed`);
});

test("in person on the business's device, the host is present: no code is asked, and the certificate says so", async () => {
  mail.sent.length = 0;
  const requestId = await send("email_code");
  session.client = owner.client;
  const started = await startInPerson({ client_id: clientId, signer_id: await signerOf(requestId) });
  if (!started.ok) throw new Error(started.error);
  const token = /^\/s\/([A-Za-z0-9_-]{43})$/.exec(started.data.path)?.[1] ?? "";
  expect((await code(token, { action: "send" })).status).toBe(409); // nothing to ask for
  expect((await sign(token)).status).toBe(200);
  const request = ok(await admin.from("signing_requests").select("signed_document_id").eq("id", requestId).single(), "read the request");
  const text = await pdfText(await readSealed(scopedDb(admin, clientId), admin, request.signed_document_id!, null));
  expect(text).toContain("Identity check: not asked, signed in person on the business's device with the host present");
});

test("with no check the link alone opens it, and the certificate says that too", async () => {
  mail.sent.length = 0;
  session.client = owner.client;
  const sent = await sendForSignature({
    client_id: clientId, contact_id: contactId, opportunity_id: null, title: `Plain ${stamp}`, source: "text", body: "The terms.",
    expires_in_days: 30, remind_every_days: 0, not_excluded: true,
  });
  if (!sent.ok) throw new Error(sent.error);
  const token = tokenFor(ROBIN);
  expect((await code(token, { action: "check", code: "1234" })).status).toBe(409);
  expect((await sign(token)).status).toBe(200);
  const request = ok(await admin.from("signing_requests").select("signed_document_id").eq("id", sent.data.request_id).single(), "read the request");
  const text = await pdfText(await readSealed(scopedDb(admin, clientId), admin, request.signed_document_id!, null));
  expect(text).toContain("Identity check: none, the emailed link alone");
});

test("the send form's access code is checked before anything is made", async () => {
  session.client = owner.client;
  for (const bad of ["12", "a".repeat(21), "no+symbols"]) {
    const refused = await sendForSignature({
      client_id: clientId, contact_id: contactId, opportunity_id: null, title: `Bad ${stamp}`, source: "text", body: "The terms.",
      expires_in_days: 30, remind_every_days: 0, not_excluded: true, identity: [{ position: 1, check: "access_code", code: bad }],
    });
    expect(refused).toMatchObject({ ok: false, fieldErrors: { identity: "Use 4 to 20 letters or numbers for each access code." } });
  }
  expect(ok(await admin.from("signing_requests").select("id").eq("client_id", clientId).like("title", "Bad%"), "read")).toHaveLength(0);
});

// ---------------------------------------------------------------- ES-2a fix round 2 (EN996, I1)

// the signed copy's text, its words on one line each
const copyWords = async (requestId: number) => {
  const request = ok(await admin.from("signing_requests").select("signed_document_id").eq("id", requestId).single(), "read the request");
  return (await pdfText(await readSealed(scopedDb(admin, clientId), admin, request.signed_document_id!, null))).replace(/\s+/g, " ");
};

test("fix 2 (I1): on a closed day the code the signer asked for still goes", async () => {
  mail.sent.length = 0;
  const requestId = await send("email_code"); // the request email goes before the business closes (a closed day holds it)
  const token = tokenFor(ROBIN);
  const closed = ok(await admin.from("client_closed_days").insert({ client_id: clientId, label: "Holiday", starts_on: "2000-01-01", ends_on: "2099-12-31" }).select("id").single(), "close the business").id;
  try {
    expect(await (await code(token, { action: "send" })).json()).toEqual({ done: "code_sent" });
    const typed = /\b(\d{6})\b/.exec(mail.sent.at(-1)!.body)![1]!;
    const passed = await check(token, typed);
    expect(await passed.clone().json()).toEqual({ done: "identity" });
    expect((await sign(token, cookieOf(passed))).status).toBe(200);
    expect(await events(requestId)).toContain("signed");
  } finally {
    ok(await admin.from("client_closed_days").delete().eq("id", closed).select("id"), "open the business again");
  }
});

test("fix 2 (I1): a demo client's signer sees the code on the page, never by email; the certificate says so", async () => {
  mail.sent.length = 0;
  const requestId = await send("email_code"); // sent while the client was real (a demo client sends nothing new)
  const token = tokenFor(ROBIN);
  // the service role cannot write demo_prospects: the superuser makes the client a demo for this test
  superuserExec(`insert into public.demo_prospects (agency_id, client_id, business_name, trade) select agency_id, id, 'Demo Plumbing', 'plumbing' from public.clients where id = ${clientId}`);
  // C608: the typed demo path is our own agency's only; this file's agency is an outside one until asOwnAgency names it
  const restore = asOwnAgency(fx.agencyId);
  try {
    const before = mail.sent.length;
    const shown = await code(token, { action: "send" }, false);
    expect([shown.status, shown.headers.get("location")]).toEqual([303, `/s/${token}?done=code_shown`]);
    const cookie = shown.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^signer_demo_code=\d{6}; Path=\/s\/[A-Za-z0-9_-]{43}; Max-Age=600; HttpOnly; SameSite=Lax/);
    expect(cookie).toContain(`Path=/s/${token};`);
    expect(mail.sent.length).toBe(before);
    const typed = /^signer_demo_code=(\d{6})/.exec(cookie)![1]!;
    const passed = await check(token, typed);
    expect(await passed.clone().json()).toEqual({ done: "identity" });
    expect((await sign(token, cookieOf(passed))).status).toBe(200);
    expect(await copyWords(requestId)).toMatch(/Identity check: a demo code shown on screen \(a demo client: no email goes out\), passed/);
  } finally {
    restore();
    superuserExec(`delete from public.demo_prospects where client_id = ${clientId}`);
  }
});

// Fix 4b (EN1003): a client of the demo agency (agencies.is_demo) takes the typed demo client's path; our own agency's client is emailed its
// code and never shown it (this file's agency, an outside one, is the emailed-code test above)
test("fix 4b: a demo agency's signer sees the code on the page; our own agency's never does", async () => {
  mail.sent.length = 0;
  const restore = asOwnAgency(fx.agencyId);
  try {
    await send("email_code");
    const token = tokenFor(ROBIN);
    const asked = await code(token, { action: "send" });
    expect([asked.headers.get("set-cookie"), await asked.json()]).toEqual([null, { done: "code_sent" }]); // emailed: no code in the answer
    expect(mail.sent.at(-1)!.to).toBe(ROBIN);
  } finally {
    restore();
  }

  const requestId = await send("email_code"); // sent while the agency was real (a demo agency's sends are recorded, not sent)
  const token = tokenFor(ROBIN);
  // the service role cannot write agencies (members have no insert or update; the platform sets the flag): the superuser makes this file's
  // agency the demo workspace for this test
  superuserExec(`update public.agencies set is_demo = true where id = ${Number(fx.agencyId)}`);
  try {
    const before = mail.sent.length;
    const asked = await code(token, { action: "send" });
    expect(((await asked.json()) as { done: string; code: string }).code).toMatch(/^\d{6}$/); // a script gets the code
    superuserExec(`update private.signing_identities set code_sent_at = now() - interval '2 minutes' where signer_id = ${await signerOf(requestId)}`);
    const shown = await code(token, { action: "send" }, false); // a form gets it in the 10-minute HttpOnly cookie
    expect([shown.status, shown.headers.get("location")]).toEqual([303, `/s/${token}?done=code_shown`]);
    const cookie = shown.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^signer_demo_code=\d{6}; Path=\/s\/[A-Za-z0-9_-]{43}; Max-Age=600; HttpOnly; SameSite=Lax/);
    expect(mail.sent.length).toBe(before); // no email
    const passed = await check(token, /^signer_demo_code=(\d{6})/.exec(cookie)![1]!);
    expect(await passed.clone().json()).toEqual({ done: "identity" });
    expect((await sign(token, cookieOf(passed))).status).toBe(200);
    expect(await copyWords(requestId)).toMatch(/Identity check: a demo code shown on screen \(a demo client: no email goes out\), passed/);
  } finally {
    superuserExec(`update public.agencies set is_demo = false where id = ${Number(fx.agencyId)}`);
  }
});
