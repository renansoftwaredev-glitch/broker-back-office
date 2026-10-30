// Task R6e-1 (lead engine spec rev 8 "Weekly grading", "HQ tile and Health"; the plan's job table: grading, weekly) against the local
// Supabase: the grading job proposes leaving out a phrase whose step-1 emails got replies less than half as often as those without it (each
// side 100 sends), once; an owner's Use leaves it out of the writer's choices for that step (outreachContext, phraseChoices; the Rules
// check's refusal is unit-tested); the scheduled Health check opens the new outreach problems (a mailbox we cannot read, replies not checked
// for an hour, an import part that failed) and Agency HQ's "Outreach needs you" tile names them with the paused mailbox and Stop all.
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { chooseGate2, decideSuggestion } from "@/lib/actions/deliverability";
import { outreachContext, phraseChoices } from "@/lib/automation/outreach-draft";
import { loadOutreachTile } from "@/lib/hq/outreach";
import { loadDraftEditor } from "@/lib/outreach/review";
import { grade } from "@/lib/outreach/jobs/grading";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "./db";

const admin = localAdmin();
const NOW = new Date();
let fx: Fixture;
let owner: Member;
let ownerBefore: number | null | undefined;
let own = 0;
let runId = 0;
let mailbox = 0;
let lead = 0;
let finding = 0; // Task R6f-2 (C263): the "no online booking" finding the emails state, so the booking offer is graded within them
const as = (member: Member) => void (session.client = member.client);
const hash = () => createHash("sha256").update(randomUUID()).digest("hex");

// n leads of the run, each with one sent first email (its check's phrases), the first `replied` of them replied to; in bulk
async function emails(n: number, phrases: string[], replied: number) {
  const body = phrases.includes("offer_booking") ? "Hi Pat team,\n\nYour site has no way to book online. We set up online booking that works any hour." : "Hi Pat team,\n\nYour site has no way to book online.";
  const contacts = ok(await admin.from("contacts").insert(Array.from({ length: n }, () => ({ client_id: own, first_name: "Pat", email: `pat${randomUUID().slice(0, 8)}@grade.example` })))
    .select("id"), "the contacts");
  const leads = ok(await admin.from("outbound_leads").insert(contacts.map((c) => ({ client_id: own, run_id: runId, contact_id: c.id, state: "contacted", strength: 3, tier: "no_booking", mailbox_id: mailbox })))
    .select("id, contact_id"), "the leads");
  lead ||= leads[0]!.id;
  const checks = ok(await admin.from("outreach_checks").insert(leads.map((l) => ({
    client_id: own, lead_id: l.id, kind: "draft", step: 1, revision: 1, content_sha256: createHash("sha256").update(`S\n\n${body}`).digest("hex"),
    structure: { subject: { text: "S", facts: [] }, sentences: [{ phrase: "greet_team", slots: [{ name: "business_name", value: "Pat" }] },
      { text: "Your site has no way to book online.", facts: [`finding:${finding}`] }, ...phrases.map((p) => ({ phrase: p, slots: [] }))] },
    company_name: "Trifecta", sender_id: owner.id, rules_result: "passed", fact_result: "supported", approved_by: owner.id, approved_at: NOW.toISOString(), subject: "S", body,
  }))).select("id, lead_id"), "the first emails");
  const at = (i: number) => new Date(NOW.getTime() - 3 * 3_600_000 + i * 1000).toISOString();
  const contactOf = new Map(leads.map((l) => [l.id, l.contact_id]));
  ok(await admin.from("messages").insert(checks.map((c, i) => ({
    client_id: own, contact_id: contactOf.get(c.lead_id)!, channel: "email", direction: "out", purpose: "outreach", status: "sent", subject: "S", body, mailbox_id: mailbox,
    content_sha256: hash(), check_id: c.id, created_at: at(i),
  }))).select("id"), "the sends");
  if (replied > 0) {
    ok(await admin.from("messages").insert(checks.slice(0, replied).map((c, i) => ({
      client_id: own, contact_id: contactOf.get(c.lead_id)!, channel: "email", direction: "in", status: "received", subject: "Re: S", body: "Yes", mailbox_id: mailbox,
      reply_label: "interested", label_by: "model", created_at: new Date(Date.parse(at(i)) + 60_000).toISOString(),
    }))).select("id"), "the replies");
  }
}

beforeAll(async () => {
  fx = await Fixture.create(admin);
  own = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Trifecta ${randomUUID().slice(0, 6)}`, pack_key: "ai-agency", pack_version: 1, timezone: "America/New_York" })
    .select("id").single(), "make the account").id;
  await fx.ownAccount(own);
  ownerBefore = (superuserQuery("select own_agency_id from private.platform_settings") as { own_agency_id: number | null }[])[0]!.own_agency_id;
  expect((await admin.rpc("platform_owner_set", { p_agency_id: fx.agencyId })).error).toBeNull();
  owner = await fx.owner();
  ok(await admin.from("messaging_settings").insert({ client_id: own, email_provider: "gmail", postal_address: "PO Box 2210, Tampa, FL 33601", outreach_email_mode: "by_hand" })
    .select("client_id"), "the sending settings");
  const domain = ok(await admin.from("sender_domains").insert({ client_id: own, domain: `grade-${randomUUID().slice(0, 6)}.example`, records: { mx: true, spf: true, dkim: true, dmarc: "none" },
    links_aligned_at: NOW.toISOString() }).select("id").single(), "the domain").id;
  mailbox = ok(await admin.from("sender_mailboxes").insert({ client_id: own, domain_id: domain, person_id: owner.id, first_name: "Dana", last_name: "Reyes", address: `dana@grade-${own}.example`,
    status: "connected", readable: true, connected_at: new Date(NOW.getTime() - 90 * 86_400_000).toISOString(), last_poll_at: NOW.toISOString(), ramp_cap: 25, cap_today: 25 })
    .select("id").single(), "the mailbox").id;
  runId = ok(await admin.from("outbound_runs").insert({ client_id: own, kind: "prospecting", name: "Grading run", status: "running", email_mode: "by_hand", created_by: owner.id })
    .select("id").single(), "the run").id;
  // the finding each email states (C263: the booking offer is compared within the emails that state "no online booking")
  const company = ok(await admin.from("companies").insert({ client_id: own, name: "Pat Air", domain: `patair-${randomUUID().slice(0, 6)}.example` }).select("id").single(), "a company").id;
  const audit = ok(await admin.from("business_audits").insert({ client_id: own, company_id: company, url: "https://patair.example/", mode: "light", status: "auto_done" })
    .select("id").single(), "its light audit").id;
  const evidence = ok(await admin.from("business_audit_evidence").insert({ client_id: own, audit_id: audit, check_key: "booking", kind: "pages_read", pages: ["https://patair.example/"],
    captured_at: NOW.toISOString() }).select("id").single(), "its evidence").id;
  finding = ok(await admin.from("business_audit_findings").insert({ client_id: own, audit_id: audit, company_id: company, check_key: "booking", key: "no_online_booking", kind: "lack",
    severity: 3, sentence: "We did not find a way to book online on the pages we read.", evidence_ids: [evidence], measured_at: NOW.toISOString() }).select("id").single(), "its finding").id;
  // step 1: 150 emails with the booking offer, 1 replied (0.7%); 150 without it, 8 replied (5.3%)
  await emails(150, ["offer_booking", "close_reply"], 1);
  await emails(150, ["close_reply"], 8);
}, 600_000);

afterAll(async () => {
  superuserExec("delete from private.import_chunks where release = '2026-10-15.9'");
  if (ownerBefore !== undefined) expect((await admin.rpc("platform_owner_set", { p_agency_id: ownerBefore as number })).error).toBeNull();
  await fx?.cleanup();
}, 120_000);

test("the grading job proposes leaving out the weaker phrase once; an owner's Use leaves it out of the writer's choices on that step", async () => {
  const week = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(NOW); // the job's week mark (EN488 M10)
  superuserExec(`delete from private.outreach_grading_weeks where week = '${week}'`);
  expect(await grade(admin, NOW)).toEqual({ proposed: 1, failed: 0 });
  const [s] = ok(await admin.from("outreach_suggestions").select("run_id, step, phrase, status, counts, sample_now, sample_suggested").eq("client_id", own), "the suggestions");
  expect(s).toMatchObject({ run_id: runId, step: 1, phrase: "offer_booking", status: "open",
    counts: { sends: 300, replies: 9, with_sends: 150, with_replies: 1, without_sends: 150, without_replies: 8 } });
  expect(s!.sample_now).toContain("We set up online booking that works any hour.");
  expect(s!.sample_suggested).toBe("Hi Pat team,\n\nYour site has no way to book online.");
  expect(await grade(admin, NOW)).toEqual({ proposed: 0, failed: 0, read: false }); // the week is read once (EN488 M10)
  superuserExec(`delete from private.outreach_grading_weeks where week = '${week}'`);
  expect(await grade(admin, NOW)).toEqual({ proposed: 0, failed: 0 }); // read again: never proposed twice

  const id = ok(await admin.from("outreach_suggestions").select("id").eq("client_id", own).single(), "the suggestion").id;
  as(owner);
  expect(await decideSuggestion({ client_id: own, suggestion_id: id, use: true })).toEqual({ ok: true, data: { use: true } });
  expect(await decideSuggestion({ client_id: own, suggestion_id: id, use: false })).toMatchObject({ ok: false, error: "This suggestion was already used or ignored. Reload the page to see it." });
  const context = await outreachContext(scopedDb(admin, own), lead, 1, { now: NOW });
  expect(context.ctx.avoid).toEqual(["offer_booking"]);
  // the writer and the editor are offered only the phrases the run keeps on the step (the introduction: offered until it is left out)
  expect(phraseChoices(context).phrases.map((p) => p.id)).toContain("intro");
  expect(phraseChoices({ ...context, ctx: { ...context.ctx, avoid: ["intro"] } }).phrases.map((p) => p.id)).not.toContain("intro");
  const later = await outreachContext(scopedDb(admin, own), lead, 2, { now: NOW });
  expect(later.ctx.avoid).toEqual([]); // the other steps keep it
}, 120_000);

test("the Health check opens the new outreach problems, and HQ's Outreach needs you names them with the paused mailbox and Stop all", async () => {
  const vault = (superuserQuery("select count(*)::int as n from vault.secrets where name = 'outreach_worker_url'") as { n: number }[])[0]!.n;
  if (vault === 0) superuserExec("select vault.create_secret('https://app.example.test/api/outreach-worker', 'outreach_worker_url')");
  try {
    ok(await admin.from("sender_mailboxes").update({ readable: false }).eq("id", mailbox).select("id"), "the mailbox cannot be read");
    const quiet = ok(await admin.from("sender_mailboxes").insert({ client_id: own, domain_id: ok(await admin.from("sender_mailboxes").select("domain_id").eq("id", mailbox).single(), "the domain").domain_id,
      person_id: owner.id, first_name: "Dana", last_name: "Reyes", address: `quiet@grade-${own}.example`, status: "connected", readable: true, ramp_cap: 25, cap_today: 25,
      connected_at: new Date(NOW.getTime() - 9 * 86_400_000).toISOString(), last_poll_at: new Date(NOW.getTime() - 2 * 3_600_000).toISOString(),
      paused_kind: "bounces", paused_reason: "6 hard bounces in the last 50 sends." }).select("id").single(), "a quiet, paused mailbox").id;
    superuserExec("insert into private.import_chunks (source, area, trade, release, spec, status, failures, error_code) values ('tsbpe', '', '', '2026-10-15.9', '{}', 'failed', 3, 'DB_57014')");
    superuserQuery("select private.health_check()");
    const open = superuserQuery(`select key, words from public.health_problems where resolved_at is null and (key in ('outreach_broken:${mailbox}', 'outreach_poll_silent:${quiet}',
      'outreach_import_failed:tsbpe')) order by key`) as { key: string; words: string }[];
    expect(open).toEqual([
      { key: `outreach_broken:${mailbox}`, words: `We can't read dana@grade-${own}.example, so prospecting email from it is held: bounces and stop replies arrive there.` },
      { key: "outreach_import_failed:tsbpe", words: expect.stringMatching(/^The Texas licence records import has 1 part that failed to load, the last on [A-Z][a-z]{2} \d{1,2}\.$/) },
      { key: `outreach_poll_silent:${quiet}`, words: `Replies to quiet@grade-${own}.example have not been checked for more than an hour.` },
    ]);

    as(owner);
    const tile = await loadOutreachTile(NOW);
    expect(tile).toMatchObject({ clientId: own, stopped: false, admin: true });
    const texts = tile!.lines.map((l) => l.text);
    expect(texts).toEqual(expect.arrayContaining([
      "1 mailbox we can't read, so nothing sends from it.",
      "1 mailbox paused.",
      expect.stringMatching(/^The Texas licence records import has 1 part that failed to load/),
      `Replies to quiet@grade-${own}.example have not been checked for more than an hour.`,
    ]));
    expect(tile!.lines.find((l) => l.key === "broken")).toMatchObject({ tone: "danger", href: `/clients/${own}/settings/sending`, label: "Reconnect" });
    expect(tile!.lines.find((l) => l.key === "paused")).toMatchObject({ href: `/clients/${own}/prospecting/sending` });
  } finally {
    if (vault === 0) superuserExec("delete from vault.secrets where name = 'outreach_worker_url'");
    superuserExec("update private.import_chunks set status = 'done' where release = '2026-10-15.9'");
    superuserQuery("select private.health_check()");
    // the problems this test opened go with it (a later pgTAP file reads outreach_paused rows, resolved ones included)
    const mine = superuserQuery(`select id from public.sender_mailboxes where client_id = ${own}`) as { id: number }[];
    superuserExec(`delete from public.health_problems where key = 'outreach_import_failed:tsbpe' or key in (${mine.flatMap((m) =>
      [`'outreach_paused:${m.id}'`, `'outreach_broken:${m.id}'`, `'outreach_poll_silent:${m.id}'`]).join(", ") || "''"})`);
  }
}, 120_000);

// Task R6e-1 fix round 2 (Ruling EN489 R1): an owner's new offer sends a lead released with the old offer, its first email not gone, back to
// Ready: its sequence, which began nothing, is removed (fix round 3, EN490 R3), its first email opens in the editor for a new draft, and HQ says
// what the new round waits for.
test("a new offer sends a released lead back to Ready: its sequence is removed; its first email opens for a new draft; HQ says what the round waits for", async () => {
  const box = ok(await admin.from("sender_mailboxes").select("domain_id, sender_domains(domain)").eq("id", mailbox).single(), "the domain");
  const domainId = box.domain_id;
  const domain = (Array.isArray(box.sender_domains) ? box.sender_domains[0] : box.sender_domains)!.domain;
  ok(await admin.from("outreach_gates").insert([
    { client_id: own, domain_id: domainId, gate: 1, round: 1, result: "pass", counts: { sends: 200 }, decided_at: NOW.toISOString() },
    { client_id: own, domain_id: domainId, gate: 2, round: 1, result: "fail", counts: { sends: 1000, positive: 1, booked: 0 }, decided_at: NOW.toISOString() },
  ]).select("id"), "the gates");
  const workflow = ok(await admin.from("workflows").insert({ client_id: own, name: "Prospecting, 3 emails", draft: {}, enabled: true, trigger_kinds: ["manual"] }).select("id").single(), "the sequence").id;
  const version = ok(await admin.from("workflow_versions").insert({ client_id: own, workflow_id: workflow, version: 1, definition: { nodes: [] } }).select("id").single(), "its version").id;
  ok(await admin.from("outbound_runs").update({ workflow_id: workflow }).eq("id", runId).select("id"), "the run's sequence");
  const contact = ok(await admin.from("contacts").insert({ client_id: own, first_name: "Rae", email: `rae${randomUUID().slice(0, 8)}@grade.example` }).select("id").single(), "a contact").id;
  const lead = ok(await admin.from("outbound_leads").insert({ client_id: own, run_id: runId, contact_id: contact, state: "approved", strength: 3, tier: "no_booking", mailbox_id: mailbox,
    released_at: NOW.toISOString() }).select("id").single(), "the released lead").id;
  const body = "Hi Rae team,\n\nYour site has no way to book online. We set up online booking that works any hour.";
  const first = ok(await admin.from("outreach_checks").insert({
    client_id: own, lead_id: lead, kind: "draft", step: 1, revision: 1, content_sha256: createHash("sha256").update(`S\n\n${body}`).digest("hex"),
    structure: { subject: { text: "S", facts: [] }, sentences: [{ phrase: "greet_team", slots: [{ name: "business_name", value: "Rae" }] },
      { text: "Your site has no way to book online.", facts: ["finding:1"] }, { phrase: "offer_booking", slots: [] }] },
    company_name: "Trifecta", sender_id: owner.id, rules_result: "passed", fact_result: "supported", approved_by: owner.id, approved_at: NOW.toISOString(), subject: "S", body,
  }).select("id").single(), "its first email").id;
  const enrollment = ok(await admin.from("enrollments").insert({ client_id: own, workflow_id: workflow, version_id: version, contact_id: contact, subject_type: "contact", subject_id: contact,
    status: "active" }).select("id").single(), "its sequence").id;
  superuserExec(`insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
    values (${own}, 'manual', 'outreach', 'release:${lead}', 'contact', ${contact}, ${contact}, '{}')`);

  as(owner);
  expect(await chooseGate2({ client_id: own, domain_id: domainId, choice: "new_offer" })).toEqual({ ok: true, data: { choice: "new_offer" } });
  expect(ok(await admin.from("outbound_leads").select("state, released_at, mailbox_id").eq("id", lead).single(), "the lead")).toEqual({ state: "ready", released_at: null, mailbox_id: null });
  expect(ok(await admin.from("enrollments").select("id").eq("id", enrollment), "its sequence")).toEqual([]);
  const checks = ok(await admin.from("outreach_checks").select("id, revision, superseded_by, rules_result, approved_at, body").eq("lead_id", lead).order("revision"), "its first emails");
  expect(checks.map((c) => [c.revision, c.rules_result, c.approved_at !== null, c.body === body])).toEqual([[1, "passed", true, true], [2, "refused", false, true]]);
  expect(checks[0]!.superseded_by).toBe(checks[1]!.id);
  // the editor opens the new revision for a person's new draft (the Rules check names the offer the run leaves out); the first is superseded
  const view = await loadDraftEditor(owner.client as never, scopedDb(admin, own), own, checks[1]!.id);
  expect(view.kind).toBe("open");
  expect((view as { problems: { code: string }[] }).problems.map((p) => p.code)).toContain("PHRASE_UNAVAILABLE");
  expect(await loadDraftEditor(owner.client as never, scopedDb(admin, own), own, first)).toEqual({ kind: "superseded", newest: checks[1]!.id });
  // HQ says what the new round waits for
  const tile = await loadOutreachTile(NOW);
  expect(tile!.lines.map((l) => l.text)).toContain(`Gate 2 on ${domain}: This round waits for first emails written without the old offer: 1 lead ready. Each one approved and sent counts.`);
}, 120_000);

// Task R6f-2 (carry C262): the round the new offer opened, with no first email for 10 business days (the choice and every send moved a month
// back), is a Health line with the round's wait words; a first email in the round clears it
test("a later round with no first email for 10 business days is a Health line saying what it waits for; a first email in it clears it", async () => {
  const box = ok(await admin.from("sender_mailboxes").select("domain_id, sender_domains(domain)").eq("id", mailbox).single(), "the domain");
  const domain = (Array.isArray(box.sender_domains) ? box.sender_domains[0] : box.sender_domains)!.domain;
  const key = `outreach_round_stalled:${box.domain_id}`;
  const open = () => superuserQuery(`select words, split_part(todo, ' Open Sending', 1) as waits from public.health_problems where key = '${key}' and resolved_at is null`);
  try {
    superuserExec(`update public.outreach_gates set chosen_at = chosen_at - interval '31 days' where client_id = ${own} and gate = 2 and choice is not null`);
    superuserExec(`update public.messages set created_at = created_at - interval '32 days' where client_id = ${own} and purpose = 'outreach'`);
    superuserQuery("select private.health_check()");
    // R6f-3 (M3): short fixed words; the wait words lead what to do
    expect(open()).toEqual([{ words: `Gate 2 on ${domain}: no first email in 10 business days.`,
      waits: "This round waits for first emails written without the old offer: 1 lead ready. Each one approved and sent counts." }]);
    // a first email in the round: the line clears
    await emails(1, ["close_reply"], 0);
    superuserQuery("select private.health_check()");
    expect(open()).toEqual([]);
  } finally {
    const mine = superuserQuery(`select id from public.sender_mailboxes where client_id = ${own}`) as { id: number }[];
    superuserExec(`delete from public.health_problems where key = '${key}' or key in (${mine.flatMap((m) =>
      [`'outreach_paused:${m.id}'`, `'outreach_broken:${m.id}'`, `'outreach_poll_silent:${m.id}'`]).join(", ") || "''"})`);
  }
}, 120_000);
