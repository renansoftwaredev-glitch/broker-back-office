// Task 94e: the old partner portal's import (scripts/import-partner-portal.ts) end to end against the local Supabase. The old database is a
// fixture SQLite file built here with known fake strings, never Renan's own. Acceptance (1) the dry run writes nothing, (2) --apply twice adds
// nothing the second time, (3) the output holds no email, name or partner code, (4) admin rows are skipped, (5) a referral whose GoHighLevel
// id is not in sync_map is kept with no contact and listed by its old id, (6) old TP codes are kept. Plus: no consent is written (EN210),
// partners import with Earns commission = No (EN212b), and a non-local Supabase is refused unless --target names it. Fix round 1: a re-run
// adds no person to a partner whose email staff changed (I1); an old "already a contact" referral gets no deal until its claim is decided
// (I2); a credit-repair-only referral says so in its purpose and, when it was already a contact, comes in as a declined claim (I3); an
// email used by another partner and a row that does not fit are listed, not imported (M4).
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, expect, test } from "vitest";
import { Fixture, localAdmin, ok } from "./db";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
const dir = mkdtempSync(join(tmpdir(), "partner-import-"));
const oldDb = join(dir, "portal-export.db");
let fx: Fixture;
let clientId = 0;
let dealId = 0;
let contactA = 0;
let contactB = 0;
let contactC = 0;
let base = { partners: 0, users: 0, referrals: 0, consents: 0 };
let oldHash = "";
const hashOf = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

// Every string a run must never print: names, emails (as stored and lower-cased) and partner codes.
const SECRET = {
  adminName: `Ambrosia Adminfixture${stamp}`,
  adminEmail: `Ambrosia.Admin-${stamp}@Example.test`,
  p1Name: `Zebulon Quartermaine${stamp}`,
  p1Email: `Zeb.Quarter-${stamp}@Example.test`,
  p1Code: "TP-0417",
  p2Name: `Philippa Gravesend${stamp}`,
  p2Email: `pgravesend-${stamp}@example.test`,
  p2Code: "TP-0932",
  r1First: `Oswaldine${stamp}`,
  r1Last: "Pettigrewfixture",
  r2First: `Leocadio${stamp}`,
  r2Last: "Wainwrightfixture",
  r3First: `Henrietta${stamp}`,
  r3Last: "Blackthornfixture",
  r4First: `Cornelius${stamp}`,
  r4Last: "Ashdownfixture",
  r5First: `Theodosia${stamp}`,
  r5Last: "Fairweatherfixture",
  r6First: `Barnabas${stamp}`,
  r6Last: "Hollowayfixture",
  p3Name: `Cassius Conflictfixture${stamp}`,
  p3Email: `taken-${stamp}@example.test`,
  p3Code: "TP-0555",
  p4Name: `Bad\u0007Name${stamp}`,
  p4Email: `badname-${stamp}@example.test`,
  p4Code: "TP-0600",
  newEmail: `zeb-new-${stamp}@example.test`,
};
const GHL = { matched: `ghl-a-${stamp}`, existing: `ghl-b-${stamp}`, existingFunding: `ghl-c-${stamp}`, missing: `ghl-missing-${stamp}` };

// The old portal's tables (partners and referrals as in its src/db.js), filled with fake rows.
function buildOldDb() {
  const db = new DatabaseSync(oldDb);
  db.exec(`
    CREATE TABLE partners (id INTEGER PRIMARY KEY, partner_code TEXT UNIQUE, name TEXT NOT NULL, referral_name TEXT,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE, is_admin INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')));
    CREATE TABLE login_tokens (token_hash TEXT PRIMARY KEY, partner_id INTEGER NOT NULL, expires_at TEXT NOT NULL, used_at TEXT);
    CREATE TABLE sessions (id_hash TEXT PRIMARY KEY, partner_id INTEGER NOT NULL, csrf_token TEXT NOT NULL, expires_at TEXT NOT NULL);
    CREATE TABLE referrals (id INTEGER PRIMARY KEY, partner_id INTEGER NOT NULL REFERENCES partners(id), ghl_contact_id TEXT,
      first_name TEXT NOT NULL, last_name TEXT NOT NULL, interest TEXT NOT NULL, outcome TEXT NOT NULL, consent_text_version TEXT NOT NULL,
      consent_at TEXT NOT NULL, created_at TEXT NOT NULL, cached_status TEXT, status_checked_at TEXT);`);
  const partner = db.prepare("INSERT INTO partners (id, partner_code, name, referral_name, email, is_admin, active) VALUES (?, ?, ?, ?, ?, ?, ?)");
  partner.run(1, null, SECRET.adminName, null, SECRET.adminEmail, 1, 1);
  partner.run(7, SECRET.p1Code, SECRET.p1Name, SECRET.p1Name, SECRET.p1Email, 0, 1);
  partner.run(9, SECRET.p2Code, SECRET.p2Name, SECRET.p2Name, SECRET.p2Email, 0, 0);
  partner.run(11, SECRET.p3Code, SECRET.p3Name, SECRET.p3Name, SECRET.p3Email, 0, 1); // its email already signs in for a CRM partner
  partner.run(12, SECRET.p4Code, SECRET.p4Name, SECRET.p4Name, SECRET.p4Email, 0, 1); // a control character in the name
  db.prepare("INSERT INTO login_tokens VALUES ('h1', 7, '2026-09-25T00:00:00Z', NULL)").run();
  db.prepare("INSERT INTO sessions VALUES ('s1', 7, 'c1', '2026-09-30T00:00:00Z')").run();
  const referral = db.prepare(
    "INSERT INTO referrals (id, partner_id, ghl_contact_id, first_name, last_name, interest, outcome, consent_text_version, consent_at, created_at, cached_status) VALUES (?, ?, ?, ?, ?, ?, ?, 'v1', ?, ?, 'Received')",
  );
  referral.run(21, 7, GHL.matched, SECRET.r1First, SECRET.r1Last, "funding", "created", "2026-09-25T14:03:11Z", "2026-09-25T14:03:11Z");
  referral.run(22, 7, GHL.missing, SECRET.r2First, SECRET.r2Last, "both", "created", "2026-09-25T15:00:00Z", "2026-09-25T15:00:00Z");
  referral.run(23, 9, GHL.existing, SECRET.r3First, SECRET.r3Last, "credit", "existing_contact", "2026-09-25T16:00:00Z", "2026-09-25T16:00:00Z");
  referral.run(24, 1, null, SECRET.r4First, SECRET.r4Last, "funding", "created", "2026-09-25T17:00:00Z", "2026-09-25T17:00:00Z");
  referral.run(25, 7, GHL.existingFunding, SECRET.r5First, SECRET.r5Last, "funding", "existing_contact", "2026-09-25T18:00:00Z", "2026-09-25T18:00:00Z");
  referral.run(26, 11, null, SECRET.r6First, SECRET.r6Last, "funding", "created", "2026-09-25T19:00:00Z", "2026-09-25T19:00:00Z");
  referral.run(27, 7, null, "<b>Bold", SECRET.r6Last, "funding", "created", "2026-09-25T20:00:00Z", "2026-09-25T20:00:00Z");
  db.close();
}

// Runs the script as Renan would (it reads .env.local itself); `env` overrides the environment.
function run(args: string[], env: Record<string, string> = {}) {
  const out = spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "scripts/import-partner-portal.ts", oldDb, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout: 120_000,
  });
  return { code: out.status, text: `${out.stdout}\n${out.stderr}` };
}

function expectNothingPrivate(text: string) {
  for (const value of Object.values(SECRET)) {
    expect(text.toLowerCase()).not.toContain(value.toLowerCase());
  }
  expect(text).not.toMatch(/TP-\d{4}/);
  expect(text).not.toMatch(/@/);
}

async function counts() {
  const head = { count: "exact" as const, head: true };
  const [partners, users, referrals, consents] = await Promise.all([
    admin.from("partners").select("id", head).eq("client_id", clientId),
    admin.from("partner_users").select("id", head).eq("client_id", clientId),
    admin.from("referrals").select("id", head).eq("client_id", clientId),
    admin.from("consents").select("id", head).eq("client_id", clientId),
  ]);
  return { partners: partners.count, users: users.count, referrals: referrals.count, consents: consents.count };
}

beforeAll(async () => {
  buildOldDb();
  oldHash = hashOf(oldDb);
  fx = await Fixture.create(admin);
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Import Funding ${stamp}`, pack_key: "funding" }).select("id").single(), "make a client").id;
  ok(await admin.from("partner_programs").insert({ client_id: clientId, name: "Trifecta Funding", kind: "funding" }).select("id"), "start the program");
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "business_funding", name: "Business funding" }).select("id").single(), "make the pipeline").id;
  const stage = ok(await admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipeline, key: "new_application", name: "New Application", position: 0, kind: "open" }).select("id").single(), "make a stage").id;
  // the GoHighLevel import already ran: two of the three GHL ids are in sync_map
  contactA = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Imported", last_name: "A" }).select("id").single(), "make contact A").id;
  contactB = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Imported", last_name: "B" }).select("id").single(), "make contact B").id;
  contactC = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Imported", last_name: "C" }).select("id").single(), "make contact C").id;
  ok(await admin.from("sync_map").insert([
    { client_id: clientId, record_type: "contact", local_id: contactA, ghl_id: GHL.matched },
    { client_id: clientId, record_type: "contact", local_id: contactB, ghl_id: GHL.existing },
    { client_id: clientId, record_type: "contact_alias", local_id: contactC, ghl_id: GHL.existingFunding },
  ]).select("id"), "map the GHL ids");
  dealId = ok(await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline, stage_id: stage, contact_id: contactA, name: "Deal A" }).select("id").single(), "make a deal").id;
  // contact B has a funding deal too, but its old referral was for credit repair only: it is never linked to a funding deal
  ok(await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline, stage_id: stage, contact_id: contactB, name: "Deal B" }).select("id"), "make deal B");
  // contact C has an open funding deal, but its old referral was "already a contact": no deal until staff decide the claim (I2)
  ok(await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline, stage_id: stage, contact_id: contactC, name: "Deal C" }).select("id"), "make deal C");
  // a partner made in the CRM already signs in with old partner 11's email
  const made = ok(await admin.from("partners").insert({ client_id: clientId, code: "P-0001", name: "Existing CRM partner", kind: "iso" }).select("id").single(), "make a CRM partner").id;
  ok(await admin.from("partner_users").insert({ client_id: clientId, partner_id: made, name: "Existing person", email: SECRET.p3Email }).select("id"), "make its person");
  base = await counts();
}, 60_000);

afterAll(async () => {
  await fx?.cleanup();
  rmSync(dir, { recursive: true, force: true });
});

test("a missing --client, or a client with no partner program, is refused and nothing is written", async () => {
  const missing = run([]);
  expect(missing.code).toBe(1);
  expect(missing.text).toContain("--client");
  const unknown = run(["--client", "999999999"]);
  expect(unknown.code).toBe(1);
  expect(unknown.text).toContain("No partner program");
  expect(await counts()).toEqual(base);
});

test("a Supabase that is not on this machine is refused unless --target names it", async () => {
  const away = { NEXT_PUBLIC_SUPABASE_URL: "https://abcdefghijkl.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "not-a-real-key" };
  const refused = run(["--client", String(clientId), "--apply"], away);
  expect(refused.code).toBe(1);
  expect(refused.text).toContain("Refusing to run");
  expect(refused.text).toContain("--target abcdefghijkl.supabase.co");
  const wrong = run(["--client", String(clientId), "--apply", "--target", "other.supabase.co"], away);
  expect(wrong.code).toBe(1);
  expect(wrong.text).toContain("does not match");
  expect(await counts()).toEqual(base);
});

test("the dry run writes nothing and says what it would do, with no name, email or code", async () => {
  const dry = run(["--client", String(clientId)]);
  expect(dry.code, dry.text).toBe(0);
  expect(dry.text).toContain("Dry run");
  expect(dry.text).toMatch(/Partners: 2 to add, 0 already imported, 1 admin row skipped, 2 not imported/);
  expect(dry.text).toMatch(/Referrals: 4 to add, 0 already imported, 3 not imported/);
  expect(dry.text).toMatch(/without a contact[^\n]*: 22\n/);
  expect(dry.text).toMatch(/referred by a row that was not imported[^\n]*: 24, 26\n/);
  expect(dry.text).toContain("Not imported: old partner 11 (its email already signs in for another partner of this program)");
  expect(dry.text).toContain("Not imported: old partner 12 (its code, name or email does not fit the new portal)");
  expect(dry.text).toContain("Not imported: old referral 27 (its names, date, consent version or outcome do not fit the new portal)");
  expect(dry.text).toMatch(/For credit repair only[^\n]*: 1\n/);
  expectNothingPrivate(dry.text);
  expect(await counts()).toEqual(base);
});

test("--apply imports partners with their old codes, skips admins, keeps an unmatched referral, invents no consent", async () => {
  const first = run(["--client", String(clientId), "--apply"]);
  expect(first.code, first.text).toBe(0);
  expect(first.text).toMatch(/Partners: 2 added, 0 already imported, 1 admin row skipped, 2 not imported/);
  expect(first.text).toMatch(/Referrals: 4 added, 0 already imported, 3 not imported/);
  expect(first.text).toMatch(/without a contact[^\n]*: 22\b/);
  expectNothingPrivate(first.text);

  const partners = ok(await admin.from("partners").select("id, code, name, kind, status, earns_commission, contact_id").eq("client_id", clientId).like("code", "TP-%").order("code"), "read partners");
  expect(partners.map((p) => [p.code, p.name, p.kind, p.status, p.earns_commission])).toEqual([
    [SECRET.p1Code, SECRET.p1Name, "other", "active", false],
    [SECRET.p2Code, SECRET.p2Name, "other", "paused", false],
  ]);
  const users = ok(await admin.from("partner_users").select("partner_id, name, email, last_sign_in_at").eq("client_id", clientId).in("partner_id", partners.map((p) => p.id)), "read users");
  expect(users.map((u) => u.email).sort()).toEqual([SECRET.p1Email.toLowerCase(), SECRET.p2Email.toLowerCase()].sort());
  expect(users.every((u) => u.last_sign_in_at === null)).toBe(true);
  expect(users.map((u) => u.email)).not.toContain(SECRET.adminEmail.toLowerCase());
  // no sign-in links or sessions come over: everyone signs in fresh
  const links = await admin.from("partner_login_links").select("id", { count: "exact", head: true }).eq("client_id", clientId);
  const sessions = await admin.from("partner_sessions").select("id_hash", { count: "exact", head: true }).eq("client_id", clientId);
  expect([links.count, sessions.count]).toEqual([0, 0]);

  const referrals = ok(
    await admin.from("referrals").select("partner_id, first_name, contact_id, opportunity_id, outcome, source, consent_version, consent_sha256, owner_consent_at, confirm_hash, business_name, purpose, decided_at, decided_by, created_at").eq("client_id", clientId).order("created_at"),
    "read referrals",
  );
  const byFirst = Object.fromEntries(referrals.map((r) => [r.first_name, r]));
  const p1 = partners.find((p) => p.code === SECRET.p1Code)!.id;
  expect(byFirst[SECRET.r1First]).toMatchObject({ partner_id: p1, contact_id: contactA, opportunity_id: dealId, outcome: "created", source: "form" });
  expect(byFirst[SECRET.r2First]).toMatchObject({ partner_id: p1, contact_id: null, opportunity_id: null, outcome: "created" });
  // I3: credit repair only, already a contact: a declined claim, never in the queue, never linked; its purpose says so
  expect(byFirst[SECRET.r3First]).toMatchObject({ contact_id: contactB, opportunity_id: null, outcome: "claim_declined", decided_by: null, purpose: "Credit repair (old portal)" });
  expect(byFirst[SECRET.r3First]!.decided_at).not.toBeNull();
  // I2: already a contact (funding): the contact, no deal; the claim waits for staff
  expect(byFirst[SECRET.r5First]).toMatchObject({ partner_id: p1, contact_id: contactC, opportunity_id: null, outcome: "existing_contact", decided_at: null });
  const queue = ok(await admin.from("referrals").select("first_name").eq("client_id", clientId).eq("outcome", "existing_contact"), "read the claims");
  expect(queue.map((q) => q.first_name)).toEqual([SECRET.r5First]);
  expect(byFirst[SECRET.r4First]).toBeUndefined(); // referred by the admin row
  expect(byFirst[SECRET.r6First]).toBeUndefined(); // referred by the partner whose email was taken
  expect(referrals.map((r) => r.first_name)).not.toContain("<b>Bold"); // does not fit
  expect(new Date(byFirst[SECRET.r1First]!.created_at).toISOString()).toBe("2026-09-25T14:03:11.000Z");
  for (const r of referrals) {
    expect(r).toMatchObject({ consent_version: "v1", owner_consent_at: null, confirm_hash: null, business_name: "Not recorded" });
    if (r.first_name !== SECRET.r3First) expect(r.purpose).toBe("Not sure yet");
    expect(r.consent_sha256).toMatch(/^[0-9a-f]{64}$/);
  }
  expect((await counts()).consents).toBe(0);
});

test("--apply a second time adds nothing, not even a person for a partner whose email staff changed", async () => {
  // staff changed partner TP-0417's sign-in email after the first run (I1)
  const p1 = ok(await admin.from("partners").select("id").eq("client_id", clientId).eq("code", SECRET.p1Code).single(), "read TP-0417").id;
  ok(await admin.from("partner_users").update({ email: SECRET.newEmail }).eq("client_id", clientId).eq("partner_id", p1).select("id"), "change the email");
  const before = await counts();
  const second = run(["--client", String(clientId), "--apply"]);
  expect(second.code, second.text).toBe(0);
  expect(second.text).toMatch(/Partners: 0 added, 2 already imported, 1 admin row skipped, 2 not imported/);
  expect(second.text).toMatch(/Referrals: 0 added, 4 already imported, 3 not imported/);
  expectNothingPrivate(second.text);
  expect(await counts()).toEqual(before);
  const people = ok(await admin.from("partner_users").select("email").eq("client_id", clientId).eq("partner_id", p1), "read TP-0417's people");
  expect(people.map((u) => u.email)).toEqual([SECRET.newEmail]);
  // the old database was only read: the file is unchanged and no journal file was made beside it
  expect(hashOf(oldDb)).toBe(oldHash);
  expect(readdirSync(dir)).toEqual(["portal-export.db"]);
});
