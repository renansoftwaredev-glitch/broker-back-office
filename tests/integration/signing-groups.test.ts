// Task ES-2b (item 3), against the local Supabase and its Storage: parallel signing groups through the real routes and actions. Two owners sign
// at the same time, then the client: both owners get their own link at once, the client only once both signed; Send again during a group
// gives each owner still to sign a new link; a template carries the groups. Then the races, in the ES-2a style (Promise.all, the database's
// own locks, no mocked timing, a rival that starts later each round): both of a group signing at once, a void during a group and Send again
// during a group, each with one clear outcome and an event chain with no gap. Email goes to a fake sender.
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
import { POST as signRoute } from "@/app/(public)/s/[token]/sign/route";
import { replaceSigner, sendForSignature, sendSigningAgain, voidSigning } from "@/lib/actions/signing";
import { resolveSigningLink } from "@/lib/signing/link";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
let fx: Fixture;
let clientId = 0;
let owner: Member;
let round = 0;

const tokenOf = (body: string) => /\/s\/([A-Za-z0-9_-]{43})/.exec(body)?.[1] ?? "";
const ctx = (token: string) => ({ params: Promise.resolve({ token }) });
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const form = (path: string, fields: Record<string, string>, ip: string) => {
  const body = new URLSearchParams(fields).toString();
  return new Request(`http://localhost:3100${path}`, {
    method: "POST",
    body,
    headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)), "user-agent": "Integration", "x-forwarded-for": ip, accept: "application/json" },
  });
};
const answer = async (r: Response) => ({ status: r.status, body: (await r.json()) as { done?: string; error?: string } });
const mailsTo = (to: string, subject: string) => mail.sent.filter((m) => m.to === to && m.subject === subject);
const GONE = "This document can no longer be signed.";
const DELAYS = [0, 0, 25, 50, 100, 250];
const won: Record<string, string[]> = {};
const record = (race: string, winner: string) => (won[race] ??= []).push(winner);

type People = { title: string; requestId: number; emails: [string, string, string]; ips: [string, string, string] };

// Ann and Bo, two owners, sign at the same time (group 1); Cy, the client, after them (group 2); or `groups` as given
async function send(name: string, groups: [number, number, number] = [1, 1, 2]): Promise<People> {
  round += 1;
  const emails: [string, string, string] = [`ann-${stamp}-${round}@example.com`, `bo-${stamp}-${round}@example.com`, `cy-${stamp}-${round}@example.com`];
  const ips: [string, string, string] = [`198.51.110.${round}`, `198.51.111.${round}`, `198.51.112.${round}`];
  const title = `${name} ${stamp}-${round}`;
  const contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ann", last_name: `Owner ${round}`, email: emails[0] }).select("id").single(), "make a contact").id;
  session.client = owner.client;
  const sent = await sendForSignature({
    client_id: clientId, contact_id: contactId, opportunity_id: null, title, source: "text", body: "The terms.", expires_in_days: 30, remind_every_days: 0, not_excluded: true,
    signers: [
      { position: 1, role: "Owner", signer: "contact", group: groups[0] },
      { position: 2, role: "Owner", signer: { name: "Bo Owner", email: emails[1] }, group: groups[1] },
      { position: 3, role: "Client", signer: { name: "Cy Client", email: emails[2] }, group: groups[2] },
    ],
  });
  if (!sent.ok) throw new Error(sent.error);
  expect(sent.data.emailed).toBe(true);
  return { title, requestId: sent.data.request_id, emails, ips };
}
const linkOf = (p: People, i: number) => tokenOf(mail.sent.findLast((m) => m.to === p.emails[i])?.body ?? "");
const consent = async (p: People, i: number, token = linkOf(p, i)) => expect((await consentRoute(form(`/s/${token}/consent`, { consent: "on" }, p.ips[i]!), ctx(token))).status).toBe(200);
const sign = (p: People, i: number, token = linkOf(p, i)) =>
  signRoute(form(`/s/${token}/sign`, { method: "typed", name: ["Ann Owner", "Bo Owner", "Cy Client"][i]! }, p.ips[i]!), ctx(token)).then(answer);
const statuses = async (p: People) => ok(await admin.from("signing_signers").select("status").eq("request_id", p.requestId).order("position"), "read the signers").map((s) => s.status);
const requestOf = async (p: People) => ok(await admin.from("signing_requests").select("status, signed_document_id").eq("id", p.requestId).single(), "read the request");

async function expectChained(p: People) {
  const rows = ok(await admin.from("signing_events").select("chain_seq, prev_sha256, sha256").eq("request_id", p.requestId).order("chain_seq"), "read the chain");
  rows.forEach((e, i) => {
    expect(e.chain_seq).toBe(i + 1);
    expect(e.prev_sha256).toBe(i === 0 ? null : rows[i - 1]!.sha256);
  });
}

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Sign Groups ${stamp}`, { connect: false })).id;
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "choose Gmail");
  ok(await admin.from("connections").insert({ client_id: clientId, provider: "google", status: "connected", account_ref: "office@groups.example" }).select("id"), "connect Gmail");
  owner = await fx.member("owner");
});

afterAll(async () => {
  process.stdout.write(`signing groups: who won each round ${JSON.stringify(won)}
`);
  const files = ok(await admin.from("vault_documents").select("storage_path").eq("client_id", clientId), "list the files");
  if (files.length > 0) await admin.storage.from("vault").remove(files.map((f) => f.storage_path));
  await fx?.cleanup();
});

test("two owners sign at the same time, then the client; each gets their own link when their group's turn comes", { timeout: 120_000 }, async () => {
  const p = await send("Owners then client");
  expect(mailsTo(p.emails[0], `Please sign: ${p.title}`)).toHaveLength(1);
  expect(mailsTo(p.emails[1], `Please sign: ${p.title}`)).toHaveLength(1); // the request email, both of group 1
  expect(mail.sent.filter((m) => m.to === p.emails[2])).toHaveLength(0);
  expect(linkOf(p, 0)).not.toBe(linkOf(p, 1));
  expect(await statuses(p)).toEqual(["sent", "sent", "waiting"]);

  // Bo signs first: alone, nothing goes to the client
  await consent(p, 1);
  expect(await sign(p, 1)).toEqual({ status: 200, body: { done: "signed" } });
  expect(await statuses(p)).toEqual(["sent", "signed", "waiting"]);
  expect((await requestOf(p)).status).toBe("partly_signed");
  expect(mail.sent.filter((m) => m.to === p.emails[2])).toHaveLength(0);
  expect((await resolveSigningLink(admin, linkOf(p, 1)))?.mode).toBe("between");

  // then Ann: the client's turn, with the turn email
  await consent(p, 0);
  expect(await sign(p, 0)).toEqual({ status: 200, body: { done: "signed" } });
  expect(await statuses(p)).toEqual(["signed", "signed", "sent"]);
  expect(mailsTo(p.emails[2], `Your turn to sign: ${p.title}`)).toHaveLength(1);

  await consent(p, 2);
  expect(await sign(p, 2)).toEqual({ status: 200, body: { done: "signed" } });
  expect((await requestOf(p)).status).toBe("signed");
  for (const to of p.emails) expect(mailsTo(to, `Signed: ${p.title}`)).toHaveLength(1);
  await expectChained(p);
});

test("a later group of two both get their own link at once when the group before signed", { timeout: 120_000 }, async () => {
  const p = await send("Client then owners", [1, 2, 2]);
  await consent(p, 0);
  expect(await sign(p, 0)).toEqual({ status: 200, body: { done: "signed" } });
  expect(mailsTo(p.emails[1], `Your turn to sign: ${p.title}`)).toHaveLength(1);
  expect(mailsTo(p.emails[2], `Your turn to sign: ${p.title}`)).toHaveLength(1);
  expect(linkOf(p, 1)).not.toBe(linkOf(p, 2));
  for (const i of [1, 2]) expect((await resolveSigningLink(admin, linkOf(p, i)))?.mode).toBe("open");
  expect(await statuses(p)).toEqual(["signed", "sent", "sent"]);
});

test("Send again during a group gives each owner still to sign a new link; the old ones stop working", { timeout: 120_000 }, async () => {
  const p = await send("Again in a group");
  const before = [linkOf(p, 0), linkOf(p, 1)];
  session.client = owner.client;
  expect(await sendSigningAgain({ client_id: clientId, request_id: p.requestId })).toEqual({ ok: true, data: { emailed: true } });
  for (const i of [0, 1]) {
    expect(linkOf(p, i)).not.toBe(before[i]);
    expect(await resolveSigningLink(admin, before[i]!)).toBeNull();
    expect((await resolveSigningLink(admin, linkOf(p, i)))?.mode).toBe("open");
  }
  // one owner signs; Send again then goes to the other one only
  await consent(p, 0);
  expect(await sign(p, 0)).toEqual({ status: 200, body: { done: "signed" } });
  const sentBefore = mail.sent.length;
  session.client = owner.client;
  expect(await sendSigningAgain({ client_id: clientId, request_id: p.requestId })).toEqual({ ok: true, data: { emailed: true } });
  expect(mail.sent.slice(sentBefore).map((m) => m.to)).toEqual([p.emails[1]]);
});

// fix round 1 (correctness 4): Replace signer on one owner of a group: the new person gets a link of their own, the other owner keeps theirs,
// the replaced one's link stops working, and the client's turn still comes only once both owners signed
test("a signer replaced inside a group gets their own link; the group still signs together, then the client", { timeout: 120_000 }, async () => {
  const p = await send("Replaced in a group");
  const [annLink, boLink] = [linkOf(p, 0), linkOf(p, 1)];
  const bo = ok(await admin.from("signing_signers").select("id").eq("request_id", p.requestId).eq("position", 2).single(), "read Bo");
  const di = `di-${stamp}-${round}@example.com`;
  session.client = owner.client;
  expect(await replaceSigner({ client_id: clientId, signer_id: bo.id, name: "Di Owner", email: di, reason: "Bo sold his share" })).toEqual({ ok: true, data: { emailed: true } });
  expect(mailsTo(di, `Please sign: ${p.title}`)).toHaveLength(1);
  const diLink = tokenOf(mail.sent.findLast((m) => m.to === di)!.body);
  expect(await resolveSigningLink(admin, boLink)).toBeNull();
  expect((await resolveSigningLink(admin, diLink))?.mode).toBe("open");
  expect(linkOf(p, 0)).toBe(annLink); // Ann's own link is untouched
  expect((await resolveSigningLink(admin, annLink))?.mode).toBe("open");
  expect(await statuses(p)).toEqual(["sent", "sent", "waiting"]);
  // Di signs, then Ann: only then the client's turn
  await consent(p, 1, diLink);
  expect(await sign(p, 1, diLink)).toEqual({ status: 200, body: { done: "signed" } });
  expect(mail.sent.filter((m) => m.to === p.emails[2])).toHaveLength(0);
  await consent(p, 0);
  expect(await sign(p, 0)).toEqual({ status: 200, body: { done: "signed" } });
  expect(mailsTo(p.emails[2], `Your turn to sign: ${p.title}`)).toHaveLength(1);
  await expectChained(p);
});

// ---------------------------------------------------------------- races

test("race: both of a last group sign at once: both signed, one sealed copy, each told once", { timeout: 300_000 }, async () => {
  for (const delay of DELAYS) {
    const p = await send("Both at once", [1, 2, 2]);
    await consent(p, 0);
    expect(await sign(p, 0)).toEqual({ status: 200, body: { done: "signed" } });
    await consent(p, 1);
    await consent(p, 2);
    const [bo, cy] = await Promise.all([sign(p, 1), sleep(delay).then(() => sign(p, 2))]);
    expect([bo, cy]).toEqual([{ status: 200, body: { done: "signed" } }, { status: 200, body: { done: "signed" } }]);
    const request = await requestOf(p);
    expect(request.status).toBe("signed");
    expect(await statuses(p)).toEqual(["signed", "signed", "signed"]);
    const copies = ok(await admin.from("vault_documents").select("id").eq("client_id", clientId).eq("source", "signing").eq("mime", "application/pdf").in("id", [request.signed_document_id!]), "read the copy");
    expect(copies).toHaveLength(1);
    // no copy left behind by the one who signed first (they made none) or the second (theirs is the one kept)
    const signedEvents = ok(await admin.from("signing_events").select("kind").eq("request_id", p.requestId).eq("kind", "signed"), "read the signed events");
    expect(signedEvents).toHaveLength(3);
    for (const to of p.emails) expect(mailsTo(to, `Signed: ${p.title}`)).toHaveLength(1);
    record("both-at-once", delay === 0 ? "same moment" : `+${delay} ms`);
    await expectChained(p);
  }
});

test("race: both of a first group sign at once: the next group gets one link each, never two", { timeout: 300_000 }, async () => {
  for (const delay of DELAYS) {
    const p = await send("First group at once");
    await consent(p, 0);
    await consent(p, 1);
    const [ann, bo] = await Promise.all([sign(p, 0), sleep(delay).then(() => sign(p, 1))]);
    expect([ann.status, bo.status]).toEqual([200, 200]);
    expect(await statuses(p)).toEqual(["signed", "signed", "sent"]);
    expect(mailsTo(p.emails[2], `Your turn to sign: ${p.title}`)).toHaveLength(1);
    expect((await resolveSigningLink(admin, linkOf(p, 2)))?.mode).toBe("open");
    const linkSent = ok(await admin.from("signing_events").select("kind").eq("request_id", p.requestId).eq("kind", "link_sent"), "read the link events");
    expect(linkSent).toHaveLength(1);
    record("first-group-at-once", delay === 0 ? "same moment" : `+${delay} ms`);
    await expectChained(p);
  }
});

test("race: a void while the second owner signs: one clear outcome, never half a group", { timeout: 300_000 }, async () => {
  for (const delay of DELAYS) {
    const p = await send("Void in a group");
    await consent(p, 0);
    expect(await sign(p, 0)).toEqual({ status: 200, body: { done: "signed" } });
    await consent(p, 1);
    const [bo, voided] = await Promise.all([
      sign(p, 1),
      sleep(delay).then(() => {
        session.client = owner.client;
        return voidSigning({ client_id: clientId, request_id: p.requestId, reason: "Sent by mistake" });
      }),
    ]);
    // the void always wins in the end (the client has not signed); what differs is whether Bo signed before it
    expect(voided.ok).toBe(true);
    expect((await requestOf(p)).status).toBe("voided");
    if (bo.status === 200) {
      record("void-in-group", "Bo signed, then the void");
      expect((await statuses(p))[1]).toBe("signed");
      // the client's turn came and went: their link was made and then stopped
      expect(await statuses(p)).toEqual(["signed", "signed", "voided"]);
    } else {
      record("void-in-group", "void first");
      expect([[404, "Not found"], [409, "SG005"]]).toContainEqual([bo.status, bo.body.error]);
      expect(await statuses(p)).toEqual(["signed", "voided", "voided"]);
    }
    expect(mailsTo(p.emails[2], `Signed: ${p.title}`)).toHaveLength(0);
    await expectChained(p);
  }
});

test("race: Send again while the second owner signs: never a signed place with a fresh link, never two live links", { timeout: 300_000 }, async () => {
  for (const delay of DELAYS) {
    const p = await send("Again while signing");
    await consent(p, 0);
    expect(await sign(p, 0)).toEqual({ status: 200, body: { done: "signed" } });
    await consent(p, 1);
    const old = linkOf(p, 1);
    const [bo, again] = await Promise.all([
      sign(p, 1, old),
      sleep(delay).then(() => {
        session.client = owner.client;
        return sendSigningAgain({ client_id: clientId, request_id: p.requestId });
      }),
    ]);
    if (bo.status === 200) {
      // Bo signed first: Send again found the client's turn and gave them a new link, never Bo
      record("again-in-group", "sign first");
      expect(await statuses(p)).toEqual(["signed", "signed", "sent"]);
      expect(again.ok).toBe(true);
      expect((await resolveSigningLink(admin, old))?.mode).toBe("between");
      const live = linkOf(p, 2);
      expect((await resolveSigningLink(admin, live))?.mode).toBe("open");
    } else {
      record("again-in-group", "again first");
      expect(again).toMatchObject({ ok: true, data: { emailed: true } });
      expect([[404, "Not found"], [409, "SG005"]]).toContainEqual([bo.status, bo.body.error]);
      expect(await resolveSigningLink(admin, old)).toBeNull();
      const fresh = linkOf(p, 1);
      expect(fresh).not.toBe(old);
      expect((await resolveSigningLink(admin, fresh))?.mode).toBe("open");
      expect(await statuses(p)).toEqual(["signed", "sent", "waiting"]);
    }
    expect(again.ok || again.error === GONE).toBe(true);
    await expectChained(p);
  }
});
