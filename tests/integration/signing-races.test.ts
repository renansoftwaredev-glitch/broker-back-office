// Task ES-2a (item 9), against the local Supabase and its Storage: two things ending one request at the same moment, run through the real
// routes and actions at once (Promise.all, the database's own locks, no mocked timing). Exactly one wins, the loser is refused with words
// and leaves nothing half done (no signed copy or drawing left behind, no signed status, no emails of its own), and every event of the
// request still chains (each prev_sha256 is the previous event's sha256 in chain_seq order, no gaps). Each race runs a few rounds; the
// rival starts after a different delay each round, so both sides get to win. Scenarios ported from SignuDoc's
// src/lib/certificate-race.dbtest.ts (MIT, Copyright (c) 2026 Nyllon Software), as tests of our own code. Email goes to a fake sender.
import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { promisify } from "node:util";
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
import { POST as paperRoute } from "@/app/(public)/s/[token]/paper/route";
import { POST as signRoute } from "@/app/(public)/s/[token]/sign/route";
import { changeSigningDeadline, sendForSignature, sendSigningAgain, voidSigning } from "@/lib/actions/signing";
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

// ---------------------------------------------------------------- two signers (ES-2a fix round 1, R1)
// Signer 1 signed, so it is signer 2's turn: what signer 2 does also writes signer 1's rows (a decline or paper request stops them, the last
// signature extends them), while staff lock every signer and the request, and signer 1's own link still notes reads. Each side used to lock
// its rows in another order and deadlock (40P01, "Please try again"); one per-request lock taken first now puts them in a queue.

type Pair = Round & { firstId: number; firstToken: string; firstIp: string };

async function preparePair(name: string): Promise<Pair> {
  round += 1;
  const email = `race-${stamp}-${round}a@example.com`;
  const second = `race-${stamp}-${round}b@example.com`;
  const firstIp = `198.51.101.${round}`;
  const ip = `198.51.102.${round}`;
  const title = `${name} ${stamp}-${round}`;
  const contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Robin", last_name: `Race ${round}`, email }).select("id").single(), "make a contact").id;
  session.client = owner.client;
  const sent = await sendForSignature({
    client_id: clientId, contact_id: contactId, opportunity_id: null, title, source: "text", body: "The terms.",
    expires_in_days: 30, remind_every_days: 0, not_excluded: true,
    signers: [{ position: 1, role: "Client", signer: "contact" }, { position: 2, role: "Witness", signer: { name: "Sam Second", email: second } }],
  });
  if (!sent.ok) throw new Error(sent.error);
  const firstToken = tokenOf(mail.sent.findLast((m) => m.to === email)!.body);
  expect((await consentRoute(form(`/s/${firstToken}/consent`, { consent: "on" }, firstIp), ctx(firstToken))).status).toBe(200);
  const first = await signRoute(form(`/s/${firstToken}/sign`, { method: "drawn", name: "Robin Race", signature: PNG }, firstIp), ctx(firstToken)).then(answer);
  expect(first).toEqual({ status: 200, body: { done: "signed" } });
  const token = tokenOf(mail.sent.findLast((m) => m.to === second)!.body);
  expect((await consentRoute(form(`/s/${token}/consent`, { consent: "on" }, ip), ctx(token))).status).toBe(200);
  const signers = ok(await admin.from("signing_signers").select("id, position").eq("request_id", sent.data.request_id).order("position"), "read the signers");
  return { requestId: sent.data.request_id, signerId: signers[1]!.id, firstId: signers[0]!.id, contactId, token, firstToken, firstIp, title, email: second, ip, files: await objects() };
}

const declineSecond = (p: Pair) => declineRoute(form(`/s/${p.token}/decline`, { reason: "Not what we agreed." }, p.ip), ctx(p.token)).then(answer);
const paperSecond = (p: Pair) => paperRoute(form(`/s/${p.token}/paper`, {}, p.ip), ctx(p.token)).then(answer);
const signSecond = (p: Pair) => sign(p);
const moveDeadline = (p: Pair) => {
  session.client = owner.client;
  return changeSigningDeadline({ client_id: clientId, request_id: p.requestId, until: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10) });
};
// signer 1 (signed, between turns) downloading the original on their own link: signing_event_note locks signer 1, then writes an event
const noteFirst = async (p: Pair, hash: string) => {
  const { data, error } = await admin.rpc("signing_event_note", {
    p_client_id: clientId, p_signer_id: p.firstId, p_token_hash: hash, p_kind: "downloaded", p_ip: p.firstIp, p_user_agent: "Integration",
    p_dest: null as unknown as string,
  });
  return { noted: error ? null : data, code: error?.code ?? null };
};
const count = async (p: Pair, kind: string) => (await kinds(p)).filter((k) => k === kind).length;
// [signer 2 starts after, the rival starts after] in ms: at once, the rival later and later, then signer 2 later, so either side gets to go first
const ROUNDS = [[0, 0], [0, 0], [0, 25], [0, 100], [0, 200], [100, 0], [250, 0], [500, 0]] as const;

// R1's window held open, so a round does not depend on timing: a third session holds the request's row ("row": the last signature locks it
// after signer 2's row and before signer 1's) or the event chain's lock ("chain": a decline or paper request takes it after signer 2's row and
// before stopping signer 1's), signer 2's step starts and waits there, the rival starts and waits too, then the session lets go. Without the
// one lock per request taken first, signer 2's step held signer 2's row and the rival signer 1's: a deadlock (40P01) every time.
const run = promisify(execFile);
const query = async <T>(sql: string) =>
  JSON.parse((await run(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "--output-format", "json", sql])).stdout) as T[];
async function until(what: string, sql: string) {
  const end = Date.now() + 60_000;
  while ((await query<{ n: number }>(sql))[0]!.n === 0) {
    if (Date.now() > end) throw new Error(`never ${what}`);
    await sleep(100);
  }
}
async function held<A, B>(p: Pair, at: "row" | "chain", act: () => Promise<A>, rival: () => Promise<B>): Promise<[A, B]> {
  const marker = `60.${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`; // names the holding session in pg_stat_activity
  const lock = at === "row" ? `perform 1 from public.signing_requests where id = ${p.requestId} for update`
    : `perform pg_advisory_xact_lock(hashtextextended('signing_events_chain:' || ${p.requestId}, 0))`;
  const holding = run(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "--output-format", "json",
    `do $hold$ begin ${lock}; perform pg_sleep(${marker}); end $hold$`]).catch(() => undefined); // cancelled below: its locks go with it
  const holder = `select pid from pg_stat_activity where query like '%pg_sleep(${marker})%' and pid <> pg_backend_pid()`;
  // the sessions waiting behind the holder, directly or behind one that waits for it
  const waiting = (n: number) =>
    `with recursive w (pid) as (select a.pid from pg_stat_activity a where exists (select 1 from (${holder}) h where h.pid = any (pg_blocking_pids(a.pid)))
     union select a.pid from pg_stat_activity a join w on w.pid = any (pg_blocking_pids(a.pid))) select (count(*) >= ${n})::int as n from w`;
  await until("held the lock", `select count(*)::int as n from (${holder}) h`);
  const acting = act();
  await until("saw signer 2's step wait", waiting(1));
  const rivalling = rival();
  await until("saw the rival wait", waiting(2));
  await query(`select pg_cancel_backend(pid) from (${holder}) h`);
  await holding;
  return Promise.all([acting, rivalling]);
}
type Start = readonly [number, number] | "held";
const STARTS: readonly Start[] = [...ROUNDS, "held"];
const race = <A, B>(p: Pair, start: Start, at: "row" | "chain", act: (p: Pair) => Promise<A>, rival: (p: Pair) => Promise<B>): Promise<[A, B]> =>
  start === "held" ? held(p, at, () => act(p), () => rival(p)) : Promise.all([sleep(start[0]).then(() => act(p)), sleep(start[1]).then(() => rival(p))]);
const won2 = (start: Start, winner: string) => (start === "held" ? `${winner} (held)` : winner);

// What a losing side left (fix round 2, as the 1-signer races check): a lost signature no drawing, no sealed copy and no Signed email; a
// lost void, decline or paper request no Cancelled email of its own (each says why in its own words)
const WHY = { voided: "The request was cancelled.", declined: "One of the signers declined to sign it.", paper: "One of the signers asked to sign it on paper instead." };
const cancelled = (p: Pair, why: keyof typeof WHY) => mail.sent.filter((m) => m.subject === `Cancelled: ${p.title}` && m.body.includes(WHY[why]));
async function expectSecondUnsigned(p: Pair) {
  const files = await signingFiles(p);
  expect(files.filter((f) => f.mime === "image/png")).toHaveLength(1); // signer 1's drawing only
  expect(files.filter((f) => f.mime === "application/pdf")).toEqual([]);
  expect(await objects()).toBe(p.files);
  expect(await requestOf(p)).toMatchObject({ signed_document_id: null, signed_sha256: null });
  expect(mailsAbout(p.title, "Signed")).toHaveLength(0);
}

test("2 signers: void against signer 2's decline: one ends it, never a deadlock", { timeout: 300_000 }, async () => {
  for (const start of STARTS) {
    const p = await preparePair("Void or decline 2");
    const [declined, voided] = await race(p, start, "chain", declineSecond, voidIt);
    expect((declined.status === 200) !== voided.ok).toBe(true); // exactly one
    const request = await requestOf(p);
    if (voided.ok) {
      record("2-void-vs-decline", won2(start, "void"));
      expect([[404, "Not found"], [409, "SG005"]]).toContainEqual([declined.status, declined.body.error]);
      expect(request.status).toBe("voided");
      expect([await count(p, "voided"), await count(p, "declined")]).toEqual([1, 0]);
      expect(cancelled(p, "declined")).toEqual([]); // the lost decline told no one
    } else {
      record("2-void-vs-decline", won2(start, "decline"));
      expect(declined.body).toEqual({ done: "declined" });
      expect(voided).toMatchObject({ ok: false, error: GONE });
      expect(request.status).toBe("declined");
      expect([await count(p, "voided"), await count(p, "declined")]).toEqual([0, 1]);
      expect(cancelled(p, "voided")).toEqual([]); // the lost void told no one
    }
    await expectSecondUnsigned(p);
    await expectChained(p);
  }
});

test("2 signers: void against signer 2's last signature: one wins, never a deadlock", { timeout: 300_000 }, async () => {
  for (const start of STARTS) {
    const p = await preparePair("Void or sign 2");
    const [signed, voided] = await race(p, start, "row", signSecond, voidIt);
    expect((signed.status === 200) !== voided.ok).toBe(true); // exactly one
    const request = await requestOf(p);
    if (signed.status === 200) {
      record("2-void-vs-sign", won2(start, "sign"));
      expect(voided).toMatchObject({ ok: false, error: GONE });
      expect(request.status).toBe("signed");
      expect([await count(p, "signed"), await count(p, "voided")]).toEqual([1, 0]);
      expect(cancelled(p, "voided")).toEqual([]); // the lost void told no one
      expect((await signingFiles(p)).filter((f) => f.mime === "application/pdf")).toEqual([{ id: request.signed_document_id, mime: "application/pdf", status: "stored" }]);
    } else {
      record("2-void-vs-sign", won2(start, "void"));
      expect([[404, "Not found"], [409, "SG005"]]).toContainEqual([signed.status, signed.body.error]);
      expect(request.status).toBe("voided");
      expect([await count(p, "signed"), await count(p, "voided")]).toEqual([0, 1]);
      await expectSecondUnsigned(p); // the lost signature left no drawing, no sealed copy, no email
    }
    await expectChained(p);
  }
});

// a new deadline does not stop the request: signer 2's press always goes through; the deadline lands first, or is refused (SG005) after it
for (const [what, act, done, status, at] of [
  ["decline", declineSecond, "declined", "declined", "chain"],
  ["last signature", signSecond, "signed", "signed", "row"],
] as const) {
  test(`2 signers: deadline change against signer 2's ${what}: one after the other, never a deadlock`, { timeout: 300_000 }, async () => {
    for (const start of STARTS) {
      const p = await preparePair(`Deadline or ${what}`);
      const [acted, moved] = await race(p, start, at, act, moveDeadline);
      expect(acted).toEqual({ status: 200, body: { done } });
      if (moved.ok) record(`2-deadline-vs-${status}`, won2(start, "both"));
      else {
        record(`2-deadline-vs-${status}`, won2(start, status));
        expect(moved).toMatchObject({ ok: false, error: GONE });
      }
      expect((await requestOf(p)).status).toBe(status);
      expect([await count(p, done), await count(p, "deadline_changed")]).toEqual([1, moved.ok ? 1 : 0]);
      await expectChained(p);
    }
  });
}

for (const [what, act, done, status, kind] of [
  ["decline", declineSecond, "declined", "declined", "declined"],
  ["paper request", paperSecond, "paper", "paper_requested", "paper_requested"],
] as const) {
  test(`2 signers: signer 1's link noting a download against signer 2's ${what}: one after the other, never a deadlock`, { timeout: 300_000 }, async () => {
    for (const start of STARTS) {
      const p = await preparePair(`Note or ${what}`);
      const hash = (await resolveSigningLink(admin, p.firstToken))!.hash; // read before the race: a stop takes the link away
      const [acted, noted] = await race(p, start, "chain", act, (q) => noteFirst(q, hash));
      expect(acted).toEqual({ status: 200, body: { done } });
      // before the stop the note is written (true); after it signer 1's link is dead (SG005); never anything else
      expect([{ noted: true, code: null }, { noted: null, code: "SG005" }]).toContainEqual(noted);
      record(`2-note-vs-${status}`, won2(start, noted.noted ? "both" : status));
      expect((await requestOf(p)).status).toBe(status);
      expect(await count(p, kind)).toBe(1);
      const first = ok(await admin.from("signing_events").select("kind").eq("signer_id", p.firstId).order("id"), "read signer 1's events").map((e) => e.kind);
      expect(first.filter((k) => k === "downloaded")).toHaveLength(noted.noted ? 1 : 0);
      expect(first.filter((k) => k === "voided")).toHaveLength(1); // signer 1's row stopped with the request
      await expectSecondUnsigned(p);
      await expectChained(p);
    }
  });
}

test("2 signers: signer 2 posting the last signature twice at once signs once", { timeout: 240_000 }, async () => {
  for (const [late, delay] of [[0, 0], [0, 0], [0, 25], [0, 100], [100, 0]] as const) {
    const p = await preparePair("Twice 2");
    const both = await Promise.all([sleep(late).then(() => signSecond(p)), sleep(delay).then(() => signSecond(p))]);
    expect(both.map((b) => b.status).sort()).toEqual([200, 409]);
    expect(both.find((b) => b.status === 409)!.body).toEqual({ error: "SG005" });
    record("2-double-submit", "once");
    expect((await requestOf(p)).status).toBe("signed");
    // the losing post left no second drawing or copy: signer 1's drawing, signer 2's one, one sealed copy
    const files = await signingFiles(p);
    expect([files.filter((f) => f.mime === "image/png").length, files.filter((f) => f.mime === "application/pdf").length, await objects()]).toEqual([2, 1, p.files + 2]);
    expect(await count(p, "signed")).toBe(1);
    await expectChained(p);
  }
});

test("2 signers: Send again against signer 2's last signature: never a signed request with a fresh link, never two live links", { timeout: 300_000 }, async () => {
  const toSecond = (p: Pair) => mail.sent.filter((m) => m.to === p.email);
  for (const [late, delay] of [...ROUNDS, [0, 1000], [0, 2000]] as const) {
    const p = await preparePair("Again or sign 2");
    const asked = toSecond(p).length;
    const [signed, again] = await Promise.all([
      sleep(late).then(() => signSecond(p)),
      sleep(delay).then(() => {
        session.client = owner.client;
        return sendSigningAgain({ client_id: clientId, request_id: p.requestId });
      }),
    ]);
    expect(signed.status === 200 && again.ok).toBe(false);
    if (signed.status === 200) {
      record("2-again-vs-sign", "sign");
      expect(again).toMatchObject({ ok: false, error: GONE });
      expect((await requestOf(p)).status).toBe("signed");
      expect(await count(p, "signed")).toBe(1);
      const events = await kinds(p);
      expect(events.slice(events.indexOf("signed")).filter((k) => k === "sent" || k === "link_sent")).toEqual([]); // no new link after it
      expect((await resolveSigningLink(admin, p.token))?.mode).toBe("copy");
      expect(toSecond(p).filter((m) => !m.subject.startsWith("Signed"))).toHaveLength(asked); // the lost Send again emailed no new link
    } else {
      record("2-again-vs-sign", "again");
      expect(again).toMatchObject({ ok: true, data: { emailed: true } });
      expect([[404, "Not found"], [409, "SG005"]]).toContainEqual([signed.status, signed.body.error]);
      expect((await requestOf(p)).status).toBe("partly_signed");
      expect(await count(p, "signed")).toBe(0);
      await expectSecondUnsigned(p); // the lost signature left nothing
      // one live link: the old one is dead, the new one opens; and it signs
      expect(toSecond(p).length).toBe(asked + 1);
      const fresh = tokenOf(toSecond(p).at(-1)!.body);
      expect(fresh).not.toBe(p.token);
      expect(await resolveSigningLink(admin, p.token)).toBeNull();
      expect((await resolveSigningLink(admin, fresh))?.mode).toBe("open");
      expect(await sign(p, fresh, { consent: "on" })).toEqual({ status: 200, body: { done: "signed" } });
      expect((await requestOf(p)).status).toBe("signed");
    }
    await expectChained(p);
  }
});
