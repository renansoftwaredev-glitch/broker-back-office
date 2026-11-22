// Task ES-2a (item 9), against the local Supabase and its Storage: two things ending one request at the same moment, run through the real
// routes and actions at once (Promise.all, the database's own locks, no mocked timing). Exactly one wins, the loser is refused with words
// and leaves nothing half done (no signed copy or drawing left behind, no signed status, no emails of its own), and every event of the
// request still chains (each prev_sha256 is the previous event's sha256 in chain_seq order, no gaps). Each race runs a few rounds; the
// rival starts after a different delay each round, so both sides get to win. Scenarios ported from SignuDoc's
// src/lib/certificate-race.dbtest.ts (MIT, Copyright (c) 2026 Nyllon Software), as tests of our own code. Email goes to a fake sender.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { Fixture, localAdmin, type Member, ok } from "./db";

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

import { POST as consentRoute } from "@/app/(public)/s/[token]/consent/route";
import { POST as declineRoute } from "@/app/(public)/s/[token]/decline/route";
import { POST as signRoute } from "@/app/(public)/s/[token]/sign/route";
import { sendForSignature, sendSigningAgain, voidSigning } from "@/lib/actions/signing";
import { resolveSigningLink } from "@/lib/signing/link";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
let fx: Fixture;
let clientId = 0;
let owner: Member;
let round = 0;

// a drawn signature (1 x 1 PNG), so a signing that loses must also take its drawing away again
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const tokenOf = (body: string) => /\/s\/([A-Za-z0-9_-]{43})/.exec(body)?.[1] ?? "";
const ctx = (token: string) => ({ params: Promise.resolve({ token }) });
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
// each round posts from its own address, so the per-address limit (60 a minute) never decides a race
const form = (path: string, fields: Record<string, string>, ip: string) => {
  const body = new URLSearchParams(fields).toString();
  return new Request(`http://localhost:3100${path}`, {
    method: "POST",
    body,
    headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)), "user-agent": "Integration", "x-forwarded-for": ip, accept: "application/json" },
  });
};
const answer = async (r: Response) => ({ status: r.status, body: (await r.json()) as { done?: string; error?: string } });
const mailsAbout = (title: string, prefix: string) => mail.sent.filter((m) => m.subject === `${prefix}: ${title}`);

type Round = { requestId: number; signerId: number; contactId: number; token: string; title: string; email: string; ip: string; files: number };

// a request for one new contact (so its files are this round's alone), sent and consented, and the vault's object count for the client
async function prepare(name: string): Promise<Round> {
  round += 1;
  const email = `race-${stamp}-${round}@example.com`;
  const ip = `198.51.100.${round}`;
  const title = `${name} ${stamp}-${round}`;
  const contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Robin", last_name: `Race ${round}`, email }).select("id").single(), "make a contact").id;
  session.client = owner.client;
  const sent = await sendForSignature({
    client_id: clientId, contact_id: contactId, opportunity_id: null, title, source: "text", body: "The terms.",
    expires_in_days: 30, remind_every_days: 0, not_excluded: true,
  });
  if (!sent.ok) throw new Error(sent.error);
  const token = tokenOf(mail.sent.findLast((m) => m.to === email)!.body);
  const consented = await consentRoute(form(`/s/${token}/consent`, { consent: "on" }, ip), ctx(token));
  expect(consented.status).toBe(200);
  const signer = ok(await admin.from("signing_signers").select("id").eq("request_id", sent.data.request_id).single(), "read the signer");
  return { requestId: sent.data.request_id, signerId: signer.id, contactId, token, title, email, ip, files: await objects() };
}

const objects = async () => ok(await admin.storage.from("vault").list(String(clientId), { limit: 1000 }), "list the vault").length;
const sign = (r: Round, token = r.token, fields: Record<string, string> = {}) =>
  signRoute(form(`/s/${token}/sign`, { method: "drawn", name: "Robin Race", signature: PNG, ...fields }, r.ip), ctx(token)).then(answer);
const voidIt = (r: Round) => {
  session.client = owner.client;
  return voidSigning({ client_id: clientId, request_id: r.requestId, reason: "Sent by mistake" });
};
const requestOf = async (r: Round) => ok(await admin.from("signing_requests").select("status, signed_document_id, signed_sha256").eq("id", r.requestId).single(), "read the request");
const kinds = async (r: Round) => ok(await admin.from("signing_events").select("kind").eq("signer_id", r.signerId).order("id"), "read the events").map((e) => e.kind);
// the signing files this round's contact has: the original typed document (stored by the staff) is not one
const signingFiles = async (r: Round) => ok(await admin.from("vault_documents").select("id, mime, status").eq("contact_id", r.contactId).eq("source", "signing"), "read the files");

// Every event of the request, in chain order: numbered 1..n with no gap or repeat, each linking to the one before it.
async function expectChained(r: Round) {
  const rows = ok(await admin.from("signing_events").select("chain_seq, prev_sha256, sha256").eq("request_id", r.requestId).order("chain_seq"), "read the chain");
  expect(rows.length).toBeGreaterThan(0);
  rows.forEach((e, i) => {
    expect(e.chain_seq).toBe(i + 1);
    expect(e.prev_sha256).toBe(i === 0 ? null : rows[i - 1]!.sha256);
    expect(e.sha256).toMatch(/^\\x[0-9a-f]{64}$/);
  });
}

// The request is signed by this round's one signer, with one sealed copy and one set of emails, and no cancelled email.
async function expectSigned(r: Round) {
  const request = await requestOf(r);
  expect(request.status).toBe("signed");
  expect(request.signed_document_id).not.toBeNull();
  const files = await signingFiles(r);
  expect(files.filter((f) => f.mime === "application/pdf")).toEqual([{ id: request.signed_document_id, mime: "application/pdf", status: "stored" }]);
  expect(files.filter((f) => f.mime === "image/png")).toHaveLength(1); // the one drawing
  expect((await kinds(r)).filter((k) => k === "signed")).toHaveLength(1);
  expect(mailsAbout(r.title, "Signed")).toHaveLength(1);
  expect(mailsAbout(r.title, "Cancelled")).toHaveLength(0);
}

// The signing did not happen: no signed status, no signed event, no file of it left in the vault (rows or objects), no signed-copy email.
async function expectNothingSigned(r: Round) {
  const request = await requestOf(r);
  expect(request.status).not.toBe("signed");
  expect(request.signed_document_id).toBeNull();
  expect(request.signed_sha256).toBeNull();
  expect(await signingFiles(r)).toEqual([]);
  expect(await objects()).toBe(r.files);
  expect(await kinds(r)).not.toContain("signed");
  expect(mailsAbout(r.title, "Signed")).toHaveLength(0);
}

// the delays before the rival starts, one per round: at once, then later and later into the signing (reading, stamping, sealing, storing)
// the words a losing staff action answers with (SG005): never a deadlock's "Please try again"
const GONE = "This document can no longer be signed.";
const DELAYS = [0, 25, 50, 75, 100, 150, 250, 1000];
const won: Record<string, string[]> = {};
const record = (race: string, winner: string) => (won[race] ??= []).push(winner);

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Sign Races ${stamp}`, { connect: false })).id;
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "choose Gmail");
  ok(await admin.from("connections").insert({ client_id: clientId, provider: "google", status: "connected", account_ref: "office@races.example" }).select("id"), "connect Gmail");
  owner = await fx.member("owner");
});

afterAll(async () => {
  process.stdout.write(`signing races: who won each round ${JSON.stringify(won)}
`);
  const files = ok(await admin.from("vault_documents").select("storage_path").eq("client_id", clientId), "list the files");
  if (files.length > 0) await admin.storage.from("vault").remove(files.map((f) => f.storage_path));
  await fx?.cleanup();
});

test("void against the last signature: exactly one wins, and the loser leaves nothing half done", { timeout: 120_000 }, async () => {
  for (const delay of DELAYS) {
    const r = await prepare("Void or sign");
    const [signed, voided] = await Promise.all([sign(r), sleep(delay).then(() => voidIt(r))]);
    expect([signed.status === 200, voided.ok]).toContainEqual(true);
    expect(signed.status === 200 && voided.ok).toBe(false); // exactly one
    if (signed.status === 200) {
      record("void-vs-sign", "sign");
      expect(signed.body).toEqual({ done: "signed" });
      expect(voided).toMatchObject({ ok: false, error: GONE });
      await expectSigned(r);
    } else {
      record("void-vs-sign", "void");
      // the link died with the void: either it no longer opens (404) or the signing is refused at its last step (SG005)
      expect([[404, "Not found"], [409, "SG005"]]).toContainEqual([signed.status, signed.body.error]);
      expect((await requestOf(r)).status).toBe("voided");
      await expectNothingSigned(r);
      expect(mailsAbout(r.title, "Cancelled")).toHaveLength(1); // the void's own email to the signer
    }
    await expectChained(r);
  }
});

test("double submit: the same signer posting twice at once (and two tabs, each with its own consent) signs once", { timeout: 120_000 }, async () => {
  for (const tabs of [false, true, false, true, false]) {
    const r = await prepare("Twice");
    // two tabs: neither had consented before, so each posts consent=on with the signature (the round's consent is taken back)
    if (tabs) ok(await admin.from("signing_signers").update({ status: "viewed" }).eq("id", r.signerId).select("id"), "undo the consent");
    const fields: Record<string, string> = tabs ? { consent: "on" } : {};
    const both = await Promise.all([sign(r, r.token, fields), sign(r, r.token, fields)]);
    expect(both.map((b) => b.status).sort()).toEqual([200, 409]);
    expect(both.find((b) => b.status === 409)!.body).toEqual({ error: "SG005" });
    record("double-submit", tabs ? "two-tabs" : "same-tab");
    await expectSigned(r);
    await expectChained(r);
  }
});

test("void against decline: one ends it, the events agree, and the loser sends nothing", { timeout: 120_000 }, async () => {
  for (const [first, second] of [[0, 0], [0, 0], [80, 0], [200, 0], [0, 40]] as const) {
    const r = await prepare("Void or decline");
    const [declined, voided] = await Promise.all([
      sleep(first).then(() => declineRoute(form(`/s/${r.token}/decline`, { reason: "Not what we agreed." }, r.ip), ctx(r.token))).then(answer),
      sleep(second).then(() => voidIt(r)),
    ]);
    expect((declined.status === 200) !== voided.ok).toBe(true); // exactly one
    const request = await requestOf(r);
    const events = await kinds(r);
    if (voided.ok) {
      record("void-vs-decline", "void");
      expect([[404, "Not found"], [409, "SG005"]]).toContainEqual([declined.status, declined.body.error]);
      expect(request.status).toBe("voided");
      expect(events).toContain("voided");
      expect(events).not.toContain("declined");
      expect(mailsAbout(r.title, "Cancelled")).toHaveLength(1); // the void tells the signer; the decline told no one
    } else {
      record("void-vs-decline", "decline");
      expect(declined.body).toEqual({ done: "declined" });
      expect(voided).toMatchObject({ ok: false, error: GONE });
      expect(request.status).toBe("declined");
      expect(events).toContain("declined");
      expect(events).not.toContain("voided");
      expect(mailsAbout(r.title, "Cancelled")).toHaveLength(0); // the decliner is not told, and the void told no one
    }
    expect(request.signed_document_id).toBeNull();
    await expectChained(r);
  }
});

test("Send again against a signature on the old link: never a signed request with a fresh link, never two live links", { timeout: 120_000 }, async () => {
  for (const delay of DELAYS) {
    const r = await prepare("Again or sign");
    const asked = mailsAbout(r.title, "Please sign").length;
    const [signed, again] = await Promise.all([
      sign(r),
      sleep(delay).then(() => {
        session.client = owner.client;
        return sendSigningAgain({ client_id: clientId, request_id: r.requestId });
      }),
    ]);
    expect(signed.status === 200 && again.ok).toBe(false);
    if (signed.status === 200) {
      record("again-vs-sign", "sign");
      expect(again).toMatchObject({ ok: false, error: GONE });
      await expectSigned(r);
      expect(mailsAbout(r.title, "Please sign")).toHaveLength(asked); // no new link went out
      const events = await kinds(r);
      expect(events.slice(events.indexOf("signed"))).not.toContain("sent");
      expect((await resolveSigningLink(admin, r.token))?.mode).toBe("copy"); // the old link now opens the signed copy only
    } else {
      record("again-vs-sign", "again");
      expect(again).toMatchObject({ ok: true, data: { emailed: true } });
      expect([[404, "Not found"], [409, "SG005"]]).toContainEqual([signed.status, signed.body.error]);
      await expectNothingSigned(r);
      // one live link: the old one is dead, the new one opens; and it signs
      const fresh = tokenOf(mailsAbout(r.title, "Please sign").at(-1)!.body);
      expect(fresh).not.toBe(r.token);
      expect(await resolveSigningLink(admin, r.token)).toBeNull();
      expect((await resolveSigningLink(admin, fresh))?.mode).toBe("open");
      expect(await sign(r, fresh, { consent: "on" })).toEqual({ status: 200, body: { done: "signed" } });
      await expectSigned(r);
    }
    await expectChained(r);
  }
});
