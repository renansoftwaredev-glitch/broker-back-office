// Task R6c-4 (lead engine spec rev 8 "Deliverability plan", "Pilot gates"; EN417, EN420; EN428 C9, C32; carries C224, C226) against the local
// Supabase and the DNS stand-in (mocks/dns.ts): the health job writes cap_today and paused_reason (never send_gate) from each mailbox's signals,
// with Gmail's daily limit never read as a bounce; a person's seed test, spam-rate entry and Resume act at once; Start refuses a run that
// sends email without a mailbox that passed its seed test; moving a paused mailbox's leads makes their next email the new mailbox's; the
// gates job writes gate 1 and gate 2 with gate 2's waiting count. Fix round 1 (Ruling EN463): a bounce is recorded on its send, which stays a
// send (D2); the standing rule stops an address source above 10 hard bounces of a domain's last 200 (D3); the people's actions answer what was
// saved when the check after it fails, and a seed test saved again is one (D10); Resume refuses a mailbox that is not paused (D14).
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
const checks = vi.hoisted(() => ({ fail: false }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("@/lib/automation/kick", () => ({ kickEngine: () => {} }));
vi.mock("next/cache", () => ({ refresh: () => undefined })); // moveRun (Start) refreshes its page; no page here
// the check an action runs after its definer, made to fail on demand (EN463 D10)
vi.mock("@/lib/outreach/jobs/health", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/outreach/jobs/health")>();
  return {
    ...real,
    checkHealth: async (...args: Parameters<typeof real.checkHealth>) => {
      if (checks.fail) throw new Error("Could not read the mailboxes' signals (database error 57014)");
      return real.checkHealth(...args);
    },
  };
});

import { keepDomain, liftSourceStop, moveLeads, recordSeedTest, resumeMailbox, retireDomain, saveRate, saveSpamRate } from "@/lib/actions/deliverability";
import { moveRun } from "@/lib/actions/outreach";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { outreachContext } from "@/lib/automation/outreach-draft";
import { checkHealth } from "@/lib/outreach/jobs/health";
import { judgeGates } from "@/lib/outreach/jobs/gates";
import { scopedDb } from "@/lib/sync/scoped-db";
import { addDays, localDate } from "@/lib/time";
import { Fixture, localAdmin, type Member, ok, superuserQuery } from "./db";
import { publishWorkflow } from "./engine-fixture";
import { type DnsMock, startDnsMock, workspaceDomain } from "./mocks/dns";

const admin = localAdmin();
const DAY = 86_400_000;
const NOW = new Date();
const ZONE = "America/New_York"; // the account's own zone (C297: weeks and days are counted there, never in UTC)
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();
const SEEDS = ["gmail_1", "gmail_2", "google_workspace", "outlook_1", "outlook_2", "microsoft_365", "godaddy", "yahoo"] as const;
const seeds = (spam: string[] = []) => Object.fromEntries(SEEDS.map((s) => [s, spam.includes(s) ? "spam" : "inbox"])) as Record<(typeof SEEDS)[number], string>;
let fx: Fixture;
let owner: Member;
let jordan: Member;
let dns: DnsMock;
let ownerBefore: number | null;
let own: number;
let domainId: number;
let domain: string;
let made = 0;

const as = (member: Member) => void (session.client = member.client);
const box = async (name: string, over: Record<string, unknown> = {}) =>
  ok(await admin.from("sender_mailboxes").insert({
    client_id: own, domain_id: domainId, person_id: owner.id, first_name: "Dana", last_name: "Reyes", address: `${name}@${domain}`, status: "connected", readable: true,
    connected_at: ago(90), ramp_cap: 25, ramp_at: ago(40), cap_today: 25, ...over,
  }).select("id").single(), "make a mailbox").id;
const read = async (id: number) =>
  ok(await admin.from("sender_mailboxes").select("cap_today, paused_reason, paused_kind, slowed_reason, ramp_cap, signals").eq("id", id).single(), "read the mailbox");
// outreach sends of a mailbox, one a minute back from `at`, each to a contact of its own; "bounced": a send with its bounce recorded on it (EN463 D2)
async function sent(mailboxId: number, n: number, status = "sent", code: string | null = null, at = NOW.getTime() - 60_000) {
  const bounced = status === "bounced";
  const contacts = ok(await admin.from("contacts").insert(Array.from({ length: n }, () => ({ client_id: own, first_name: "Pat", email: `pat${++made}@send.example` })))
    .select("id"), "make the contacts");
  ok(await admin.from("messages").insert(contacts.map((c, i) => ({
    client_id: own, contact_id: c.id, channel: "email", direction: "out", purpose: "outreach", status: bounced ? "sent" : status, error_code: bounced ? null : code,
    bounced_at: bounced ? new Date(at - i * 60_000 + 30_000).toISOString() : null, bounce_code: bounced ? code : null, subject: "S", body: "B", mailbox_id: mailboxId,
    content_sha256: createHash("sha256").update(randomUUID()).digest("hex"), address_source: "site", created_at: new Date(at - i * 60_000).toISOString(),
  }))).select("id"), "record the sends");
}

beforeAll(async () => {
  dns = await startDnsMock();
  fx = await Fixture.create(admin);
  own = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Trifecta ${randomUUID().slice(0, 6)}`, pack_key: "ai-agency", pack_version: 1, timezone: ZONE })
    .select("id").single(), "make the account").id;
  await fx.ownAccount(own);
  ownerBefore = (superuserQuery("select own_agency_id from private.platform_settings") as { own_agency_id: number | null }[])[0]!.own_agency_id;
  expect((await admin.rpc("platform_owner_set", { p_agency_id: fx.agencyId })).error).toBeNull();
  owner = await fx.owner();
  jordan = await fx.member("admin");
  ok(await admin.from("messaging_settings").insert({ client_id: own, email_provider: "gmail", postal_address: "PO Box 2210, Tampa, FL 33601", outreach_email_mode: "by_hand" })
    .select("client_id"), "the sending settings");
  domain = `health-${randomUUID().slice(0, 6)}.example`;
  workspaceDomain(dns, domain);
  domainId = ok(await admin.from("sender_domains").insert({ client_id: own, domain, records: { mx: true, spf: true, dkim: true, dmarc: "none" } }).select("id").single(), "the domain").id;
}, 120_000);

beforeEach(() => as(owner));

afterAll(async () => {
  if (ownerBefore !== undefined) expect((await admin.rpc("platform_owner_set", { p_agency_id: ownerBefore as number })).error).toBeNull();
  await fx?.cleanup();
  await dns?.close();
}, 60_000);

test("the health job writes cap_today and paused_reason: steady, ramping, slowed, paused; Gmail's daily limit is never a bounce", async () => {
  const steady = await box("steady");
  const ramping = await box("ramping", { connected_at: ago(21), ramp_cap: 5, ramp_at: ago(7), cap_today: 5 });
  ok(await admin.from("seed_tests").insert({ client_id: own, mailbox_id: ramping, sent_at: ago(2), results: seeds() }).select("id"), "its seed test");
  const limited = await box("limited");
  await sent(limited, 5, "bounced", "GMAIL_BOUNCED");
  await sent(limited, 3, "failed", "GMAIL_DAILY_LIMIT", NOW.getTime() - 3_600_000); // R6c-3 held the mailbox till the next day: no send, no bounce
  await sent(limited, 40, "sent", null, NOW.getTime() - 7_200_000);
  const bouncing = await box("bouncing");
  await sent(bouncing, 6, "bounced", "GMAIL_BOUNCED");
  await sent(bouncing, 40, "sent", null, NOW.getTime() - 7_200_000);
  dns.links.add(`u.${domain}`); // the link address answers the app's unsubscribe page (C226: checked by the health job)
  // C226: a prospecting step held 8 days (6 business days at least) ends, with its lead
  const prospecting: WorkflowDefinition = JSON.parse(readFileSync(join(process.cwd(), "packs/overlays/ai-agency.json"), "utf8")).workflows.prospecting_3.definition;
  const { workflowId, versionId } = await publishWorkflow(fx, { id: own }, prospecting);
  const heldRun = ok(await admin.from("outbound_runs").insert({ client_id: own, kind: "prospecting", name: "Held", status: "running", email_mode: "by_hand", workflow_id: workflowId })
    .select("id").single(), "a running run").id;
  const heldContact = ok(await admin.from("contacts").insert({ client_id: own, first_name: "Held", email: "held@held.example" }).select("id").single(), "a contact").id;
  const heldLead = ok(await admin.from("outbound_leads").insert({ client_id: own, run_id: heldRun, contact_id: heldContact, state: "approved", email: "held@held.example",
    mailbox_id: bouncing, released_at: ago(9) }).select("id").single(), "a released lead").id;
  const enrollment = ok(await admin.from("enrollments").insert({ client_id: own, workflow_id: workflowId, version_id: versionId, contact_id: heldContact, subject_type: "contact",
    subject_id: heldContact, status: "active", node_id: "n_psend001", error_code: "OB011", next_run_at: new Date(NOW.getTime() + 3_600_000).toISOString() }).select("id").single(), "its run").id;
  ok(await admin.from("enrollment_events").insert({ client_id: own, enrollment_id: enrollment, workflow_id: workflowId, node_id: "n_psend001", kind: "held", reason_code: "OB011", created_at: ago(8) })
    .select("id"), "held 8 days ago");

  const report = await checkHealth(admin, NOW);
  // 11 hard bounces of the domain's last 200 sends, all from site addresses: the standing rule stops that source (EN463 D3)
  expect(report).toMatchObject({ checked: 4, paused: 1, slowed: 1, failed: 0, domains: 1, ended: 1, sourcesStopped: 1 });
  expect(ok(await admin.from("outreach_source_stops").select("address_source, reason").eq("client_id", own), "the stopped sources"))
    .toEqual([{ address_source: "site", reason: "bounces" }]);
  expect(ok(await admin.from("enrollments").select("status, error_code").eq("id", enrollment).single(), "the run")).toEqual({ status: "exited", error_code: "HELD_TOO_LONG" });
  expect(ok(await admin.from("outbound_leads").select("state, reason").eq("id", heldLead).single(), "the lead")).toEqual({ state: "ended", reason: "held_too_long:ob011" });
  expect(await read(steady)).toMatchObject({ cap_today: 25, paused_reason: null, ramp_cap: 25 });
  expect(await read(ramping)).toMatchObject({ cap_today: 10, ramp_cap: 10 }); // week 4, a clean week and a passed seed test
  expect(await read(limited)).toMatchObject({ cap_today: 12, slowed_reason: "bounces", paused_reason: null, signals: { sends: 45, bounces: 5 } });
  expect(await read(bouncing)).toMatchObject({ cap_today: 0, paused_kind: "bounces", paused_reason: "6 hard bounces or rejections in the last 50 sends." });
  expect(dns.asked.some((q) => q.endsWith(` ${domain}`))).toBe(true); // the records checked again (Health every 6 hours)
  const checked = ok(await admin.from("sender_domains").select("status, links_aligned_at, checked_at").eq("id", domainId).single(), "the domain");
  expect(checked.status).toBe("passing");
  expect(checked.links_aligned_at).not.toBeNull(); // C226: the link address checked too
  expect(Date.parse(checked.checked_at!)).toBeGreaterThan(NOW.getTime() - 60_000);
  // a second run in the same window reads, and checks nothing again (each was checked within the hour)
  expect(await checkHealth(admin, new Date(NOW.getTime() + 60_000))).toMatchObject({ checked: 0, domains: 0 });
  // the person reads it and resumes: the pause is gone and today's cap comes back at once
  await expect(resumeMailbox({ client_id: own, mailbox_id: bouncing })).resolves.toMatchObject({ ok: true });
  expect(await read(bouncing)).toMatchObject({ cap_today: 25, paused_reason: null });
  await admin.from("sender_mailboxes").delete().in("id", [steady, ramping, limited, bouncing]).then(() => undefined);
}, 60_000);

test("a seed test with two seeds in Spam pauses its mailbox at once; one Gmail seed holds the ramp; a seed in Promotions passes", async () => {
  const id = await box("seeded", { connected_at: ago(21), ramp_cap: 5, ramp_at: ago(7), cap_today: 5 });
  const bystander = await box("bystander"); // another mailbox of the account: a person's action checks only its own mailbox
  as(jordan); // an admin, not the mailbox's person: anyone who reaches the account records seeds
  await expect(recordSeedTest({ client_id: own, mailbox_id: id, sent_at: ago(0.01), results: { ...seeds(), gmail_1: "promotions" } })).resolves.toMatchObject({
    ok: true, data: { passed: true, spam: 0 },
  });
  expect(await read(id)).toMatchObject({ ramp_cap: 10, cap_today: 10 }); // the step it waited for
  expect(ok(await admin.from("sender_mailboxes").select("health_checked_at").eq("id", bystander).single(), "the other mailbox").health_checked_at).toBeNull();
  ok(await admin.from("sender_mailboxes").update({ ramp_at: ago(7) }).eq("id", id).select("id"), "a week on");
  await expect(recordSeedTest({ client_id: own, mailbox_id: id, sent_at: ago(0.005), results: seeds(["gmail_2"]) })).resolves.toMatchObject({ ok: true, data: { passed: false } });
  expect(await read(id)).toMatchObject({ ramp_cap: 10, paused_reason: null }); // held at 10: one Gmail seed in Spam
  await expect(recordSeedTest({ client_id: own, mailbox_id: id, sent_at: ago(0.001), results: seeds(["godaddy", "yahoo"]) })).resolves.toMatchObject({ ok: true });
  expect(await read(id)).toMatchObject({ cap_today: 0, paused_kind: "seeds", paused_reason: "2 seed inboxes put the seed test in Spam." });
  const refused = await recordSeedTest({ client_id: own, mailbox_id: id, sent_at: ago(0), results: { ...seeds(), yahoo: "lost" } });
  expect(refused).toMatchObject({ ok: false });
  await admin.from("sender_mailboxes").delete().eq("id", id).then(() => undefined);
}, 60_000);

test("Google's spam rate of 0.30% or more stops the domain: every mailbox on it pauses at once", async () => {
  const a = await box("rate-a");
  const b = await box("rate-b");
  // last week's Monday in the account's zone, as postmaster_entry_save judges the week (C297: in UTC this failed on Sunday evenings there)
  const today = localDate(NOW, ZONE);
  const week = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7) - 7);
  await expect(saveSpamRate({ client_id: own, domain_id: domainId, week_start: week, rate: "0.12" })).resolves.toMatchObject({ ok: true });
  expect(await read(a)).toMatchObject({ cap_today: 12, slowed_reason: "spam_rate" });
  await expect(saveSpamRate({ client_id: own, domain_id: domainId, week_start: week, rate: "0.31" })).resolves.toMatchObject({ ok: true });
  for (const id of [a, b]) expect(await read(id)).toMatchObject({ cap_today: 0, paused_kind: "spam_rate" });
  await expect(saveSpamRate({ client_id: own, domain_id: domainId, week_start: week, rate: "0.5%" })).resolves.toMatchObject({ ok: false });
  // the person-time rate, entered in dollars, kept in cents (EN428 C21)
  await expect(saveRate({ client_id: own, dollars: "32.50" })).resolves.toEqual({ ok: true, data: { cents: 3250 } });
  expect(ok(await admin.from("messaging_settings").select("rate_cents_per_hour").eq("client_id", own).single(), "the rate").rate_cents_per_hour).toBe(3250);
  await admin.from("sender_mailboxes").delete().in("id", [a, b]).then(() => undefined);
  await admin.from("postmaster_entries").delete().eq("domain_id", domainId).then(() => undefined);
}, 60_000);

test("Start refuses a run that sends email until a readable mailbox passed its seed test (OB004)", async () => {
  const prospecting: WorkflowDefinition = JSON.parse(readFileSync(join(process.cwd(), "packs/overlays/ai-agency.json"), "utf8")).workflows.prospecting_3.definition;
  const { workflowId } = await publishWorkflow(fx, { id: own }, prospecting);
  const run = ok(await admin.from("outbound_runs").insert({ client_id: own, kind: "prospecting", name: "Start test", status: "review", email_mode: "by_hand", workflow_id: workflowId })
    .select("id").single(), "a run in Review").id;
  const id = await box("start");
  const refused = await moveRun({ clientId: own, runId: run, to: "running" });
  expect(refused).toMatchObject({ ok: false, error: expect.stringContaining("passed its latest seed test") });
  ok(await admin.from("seed_tests").insert({ client_id: own, mailbox_id: id, sent_at: ago(1), results: seeds() }).select("id"), "a passed seed test");
  await expect(moveRun({ clientId: own, runId: run, to: "running" })).resolves.toMatchObject({ ok: true });
  await admin.from("outbound_runs").delete().eq("id", run).then(() => undefined);
  await admin.from("sender_mailboxes").delete().eq("id", id).then(() => undefined);
}, 60_000);

test("moving a paused mailbox's waiting leads: the lead's next email is written from the new mailbox", async () => {
  const prospecting: WorkflowDefinition = JSON.parse(readFileSync(join(process.cwd(), "packs/overlays/ai-agency.json"), "utf8")).workflows.prospecting_3.definition;
  const { workflowId, versionId } = await publishWorkflow(fx, { id: own }, prospecting);
  const run = ok(await admin.from("outbound_runs").insert({ client_id: own, kind: "prospecting", name: "Move test", status: "running", email_mode: "by_hand", workflow_id: workflowId })
    .select("id").single(), "a running run").id;
  const paused = await box("paused-box", { person_id: owner.id, paused_reason: "A reply called our email spam.", paused_kind: "spam_reply" });
  const healthy = await box("jordan", { person_id: jordan.id, first_name: "Jordan", last_name: "Hale" });
  const company = ok(await admin.from("companies").insert({ client_id: own, name: "Kestrel Air", domain: "kestrel-move.example" }).select("id").single(), "a company").id;
  const contact = ok(await admin.from("contacts").insert({ client_id: own, first_name: "Maria", email: "maria@kestrel-move.example", company_id: company }).select("id").single(), "a contact").id;
  const lead = ok(await admin.from("outbound_leads").insert({ client_id: own, run_id: run, company_id: company, contact_id: contact, state: "contacted", email: "maria@kestrel-move.example",
    mailbox_id: paused, released_at: ago(3) }).select("id").single(), "a contacted lead").id;
  ok(await admin.from("enrollments").insert({ client_id: own, workflow_id: workflowId, version_id: versionId, contact_id: contact, subject_type: "contact", subject_id: contact,
    status: "active", node_id: "n_pwait001", next_run_at: new Date(NOW.getTime() + DAY).toISOString() }).select("id"), "its run, waiting between steps");
  const db = scopedDb(admin, own);
  expect((await outreachContext(db, lead, 2)).render.sender?.personId).toBe(owner.id); // before: the paused mailbox's person

  // a second lead whose run is paused (EN463 D4): it stays, and the answer says why
  const company2 = ok(await admin.from("companies").insert({ client_id: own, name: "Osprey Heat", domain: "osprey-move.example" }).select("id").single(), "a company").id;
  const contact2 = ok(await admin.from("contacts").insert({ client_id: own, first_name: "Leo", email: "leo@osprey-move.example", company_id: company2 }).select("id").single(), "a contact").id;
  const lead2 = ok(await admin.from("outbound_leads").insert({ client_id: own, run_id: run, company_id: company2, contact_id: contact2, state: "contacted", email: "leo@osprey-move.example",
    mailbox_id: paused, released_at: ago(3) }).select("id").single(), "a contacted lead").id;
  ok(await admin.from("enrollments").insert({ client_id: own, workflow_id: workflowId, version_id: versionId, contact_id: contact2, subject_type: "contact", subject_id: contact2,
    status: "paused", node_id: "n_pwait001", next_run_at: new Date(NOW.getTime() + DAY).toISOString() }).select("id"), "its run, paused");

  const moved = await moveLeads({ client_id: own, from: paused, to: healthy, lead_ids: [lead] });
  expect(moved).toEqual({ ok: true, data: { moved: 1, notMoved: [] } });
  await expect(moveLeads({ client_id: own, from: paused, to: healthy, lead_ids: null }))
    .resolves.toEqual({ ok: true, data: { moved: 0, notMoved: [{ leadId: lead2, business: "Osprey Heat", why: "paused" }] } });
  expect(ok(await admin.from("outbound_leads").select("mailbox_id").eq("id", lead2).single(), "the paused run's lead").mailbox_id).toBe(paused);
  expect(ok(await admin.from("outbound_leads").select("mailbox_id").eq("id", lead).single(), "the lead").mailbox_id).toBe(healthy);
  expect((await outreachContext(db, lead, 2)).render.sender).toMatchObject({ personId: jordan.id, firstName: "Jordan" }); // the next email is Jordan's
  await expect(moveLeads({ client_id: own, from: paused, to: paused, lead_ids: null })).resolves.toMatchObject({ ok: false });
  await admin.from("outbound_runs").delete().eq("id", run).then(() => undefined);
}, 60_000);

test("the gates job: gate 1 judged after 200 sends, gate 2 pending with the cohort still waiting", async () => {
  const other = `gates-${randomUUID().slice(0, 6)}.example`; // a domain of its own: the sends above stay out of its gates
  domainId = ok(await admin.from("sender_domains").insert({ client_id: own, domain: other, records: { mx: true, spf: true, dkim: true, dmarc: "none" } }).select("id").single(), "the domain").id;
  domain = other;
  const id = await box("gated");
  await sent(id, 189, "sent", null, NOW.getTime() - 6 * DAY);
  await sent(id, 11, "bounced", "GMAIL_BOUNCED", NOW.getTime() - 5 * DAY); // the 200th went 5 days ago: past the 2 business days gate 1 waits (Q5)
  const report = await judgeGates(admin, NOW);
  expect(report).toMatchObject({ failed: 0 });
  const gates = ok(await admin.from("outreach_gates").select("gate, result, counts").eq("domain_id", domainId).order("gate"), "the gates");
  expect(gates[0]).toMatchObject({ gate: 1, result: "fail", counts: { sends: 200, bounces: { site: 11 } } }); // 11 of 200 from one address source
  expect(gates[1]).toMatchObject({ gate: 2, result: "pending", counts: { cohort: 200, ready: 0, waiting: 200 } });
  // the failed gate holds the domain's ramp (the health job reads it)
  const r = await box("held-ramp", { connected_at: ago(21), ramp_cap: 5, ramp_at: ago(7), cap_today: 5 });
  ok(await admin.from("seed_tests").insert({ client_id: own, mailbox_id: r, sent_at: ago(1), results: seeds() }).select("id"), "its seed test");
  await checkHealth(admin, NOW, { clientId: own, mailboxIds: [r] });
  expect(ok(await admin.from("sender_mailboxes").select("ramp_cap, ramp_held").eq("id", r).single(), "the mailbox")).toEqual({ ramp_cap: 5, ramp_held: "gate" });
}, 60_000);

test("EN463 D10, D14: an action answers what was saved when the check after it fails; a seed test saved again is one; Resume needs a pause", async () => {
  const id = await box("saved-truth", { paused_reason: "A reply called our email spam.", paused_kind: "spam_reply", cap_today: 0 });
  const at = ago(0.02);
  checks.fail = true;
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await expect(recordSeedTest({ client_id: own, mailbox_id: id, sent_at: at, results: seeds() }))
      .resolves.toEqual({ ok: true, data: { passed: true, spam: 0, checked: false, updated: false } });
    await expect(recordSeedTest({ client_id: own, mailbox_id: id, sent_at: at, results: seeds() })).resolves.toMatchObject({ ok: true, data: { passed: true } });
    expect(ok(await admin.from("seed_tests").select("id").eq("mailbox_id", id), "the seed tests")).toHaveLength(1);
    await expect(resumeMailbox({ client_id: own, mailbox_id: id })).resolves.toEqual({ ok: true, data: { mailbox_id: id, checked: false } });
    expect(await read(id)).toMatchObject({ paused_reason: null });
    expect(log.mock.calls).toContainEqual(["health check after an action failed", { code: "DB_57014", clientId: own }]);
  } finally {
    checks.fail = false;
    log.mockRestore();
  }
  const refused = await resumeMailbox({ client_id: own, mailbox_id: id });
  expect(refused).toMatchObject({ ok: false });
  expect(JSON.stringify(refused)).toContain("This mailbox is not paused");
  await admin.from("sender_mailboxes").delete().eq("id", id).then(() => undefined);
}, 60_000);

test("EN465 N5, N1, N3: a corrected seed test replaces its results; a stopped source is lifted by an admin; an owner keeps or retires a stopped domain", async () => {
  // N5: the same mailbox and time with other results: one seed test, its results replaced, and the answer says so
  const id = await box("corrected");
  const at = ago(0.03);
  await expect(recordSeedTest({ client_id: own, mailbox_id: id, sent_at: at, results: seeds() })).resolves.toMatchObject({ ok: true, data: { passed: true, updated: false } });
  await expect(recordSeedTest({ client_id: own, mailbox_id: id, sent_at: at, results: seeds(["gmail_1", "yahoo"]) }))
    .resolves.toMatchObject({ ok: true, data: { passed: false, spam: 2, updated: true } });
  expect(ok(await admin.from("seed_tests").select("spam").eq("mailbox_id", id), "the seed tests")).toEqual([{ spam: 2 }]);

  // N1: the site source the standing rule stopped (first test) waits for a person; an admin lifts it
  as(jordan);
  await expect(liftSourceStop({ client_id: own, source: "site" })).resolves.toEqual({ ok: true, data: { source: "site" } });
  expect(ok(await admin.from("outreach_source_stops").select("lifted_at, lifted_by").eq("client_id", own).eq("address_source", "site").single(), "the stop"))
    .toMatchObject({ lifted_by: jordan.id });
  const again = await liftSourceStop({ client_id: own, source: "site" });
  expect(again).toMatchObject({ ok: false });
  expect(JSON.stringify(again)).toContain("This address source is not stopped");
  expect(JSON.stringify(await liftSourceStop({ client_id: own, source: "web" }))).toContain("Choose the address source"); // only the four sources

  // N3: a domain gate 1 stopped: an admin cannot decide; an owner keeps one and retires another
  const stopped = async (name: string) => {
    const d = ok(await admin.from("sender_domains").insert({ client_id: own, domain: `${name}-${randomUUID().slice(0, 6)}.example`, records: { mx: true, spf: true, dkim: true, dmarc: "none" },
      gate_stopped_at: new Date().toISOString() }).select("id").single(), "a stopped domain").id;
    const m = ok(await admin.from("sender_mailboxes").insert({ client_id: own, domain_id: d, person_id: owner.id, first_name: "Dana", last_name: "Reyes", address: `${name}@${d}.example`,
      status: "connected", readable: true, connected_at: ago(90), ramp_cap: 25, cap_today: 0 }).select("id, paused_kind").single(), "its mailbox");
    expect(m.paused_kind).toBe("gate_stop"); // added to a stopped domain: paused
    return { d, m: m.id };
  };
  const kept = await stopped("kept");
  const retired = await stopped("retired");
  const refused = await keepDomain({ client_id: own, domain_id: kept.d });
  expect(refused).toMatchObject({ ok: false });
  as(owner);
  await expect(resumeMailbox({ client_id: own, mailbox_id: kept.m })).resolves.toMatchObject({ ok: false });
  await expect(keepDomain({ client_id: own, domain_id: kept.d })).resolves.toEqual({ ok: true, data: { domain_id: kept.d } });
  expect(await read(kept.m)).toMatchObject({ paused_reason: null, paused_kind: null });
  await expect(retireDomain({ client_id: own, domain_id: retired.d })).resolves.toEqual({ ok: true, data: { domain_id: retired.d } });
  expect(await read(retired.m)).toMatchObject({ paused_kind: "gate_stop", paused_reason: "An owner retired this domain, so prospecting email from it is off for good." });
  const twice = await keepDomain({ client_id: own, domain_id: retired.d });
  expect(JSON.stringify(twice)).toContain("Only a domain that gate 1 stopped, and that is not retired, is kept or retired.");
  await admin.from("sender_mailboxes").delete().in("id", [id, kept.m, retired.m]).then(() => undefined);
}, 60_000);
