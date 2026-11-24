// The monthly results email (engine Task 91, EN224), end to end against the local Supabase: a queued row (the sweep's, made here as the
// superuser) is claimed by the engine tick and sent once to the owner through the agency's alert client's sender, with the month's numbers
// and the page's link; nothing goes without a sender, to an owner who turned it off, or twice. A failed send is tried again later. The
// sender is a fake that records what it was given.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { ProviderError } from "@/lib/automation/errors";
import type { EmailSender } from "@/lib/connectors/email";
import { asOwnAgency, Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "./db";
import { tick } from "./engine-fixture";

const admin = localAdmin();
const APP = process.env.APP_URL!.replace(/\/+$/, "");
let fx: Fixture;
let owner: Member;

type Sent = Parameters<EmailSender["send"]>[0];
function email(failures = 0): { sender: EmailSender; sent: Sent[] } {
  const sent: Sent[] = [];
  let left = failures;
  return {
    sent,
    sender: {
      async send(input) {
        if (left-- > 0) throw new ProviderError("EMAIL_NETWORK", null, false, null);
        sent.push(input);
        return { providerId: `fake-${randomUUID()}` };
      },
    },
  };
}

const addressOf = (id: string) => `owner-${id.slice(0, 8)}@example.test`;
const emailsOf = async (ids: string[]) => ids.map(addressOf);

async function client(name: string, pack: string | null = null): Promise<number> {
  return ok(
    await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: "America/Chicago", pack_key: pack }).select("id").single(),
    "make a client",
  ).id;
}
// the agency's alert client, with an email sender
async function alertClient(): Promise<number> {
  const c = await client("Agency desk");
  ok(await admin.from("messaging_settings").upsert({ client_id: c, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "give it a sender");
  ok(await admin.from("agencies").update({ alert_client_id: c }).eq("id", fx.agencyId).select("id"), "choose it for the agency's mail");
  return c;
}
const queue = (clientId: number, userId: string, month = "2026-09-01") =>
  superuserExec(`insert into private.results_emails (client_id, user_id, month) values (${clientId}, '${userId}', '${month}')`);
const rowOf = (clientId: number) =>
  superuserQuery(`select status, code, tries, sent_at is not null as sent from private.results_emails where client_id = ${Number(clientId)}`)[0];

beforeAll(async () => {
  fx = await Fixture.create(admin);
  owner = await fx.owner();
});

afterEach(async () => {
  ok(await admin.from("agencies").update({ alert_client_id: null }).eq("id", fx.agencyId).select("id"), "clear the alert client");
  await fx.resetClients();
});

afterAll(async () => {
  await fx?.cleanup();
});

test("an owner gets the month's results once, through the agency's sender, with the page's link", async () => {
  const from = await alertClient();
  const c = await client("Northside");
  ok(await admin.from("contacts").insert({ client_id: c, first_name: "Zed", email: "zed@example.test", source: "Google Ads", created_at: "2026-09-10T15:00:00Z" }).select("id"), "a lead");
  queue(c, owner.id);
  const mail = email();

  await tick({ providers: { email: mail.sender }, alertEmails: emailsOf });
  expect(mail.sent).toHaveLength(1);
  const [sent] = mail.sent;
  expect(sent!.clientId).toBe(from);
  expect(sent!.to).toBe(addressOf(owner.id));
  expect(sent!.subject).toMatch(/^Northside [0-9a-f]{6}: your September 2026 results$/);
  expect(sent!.body).toContain("Leads in: 1 (0)");
  expect(sent!.body).toContain("Top sources: Google Ads 1");
  expect(sent!.body).toContain("Revenue from paid invoices: $0.00 ($0.00)");
  expect(sent!.body).toContain(`${APP}/clients/${c}/results?month=2026-09`);
  expect(sent!.body).not.toMatch(/Zed|zed@/); // no contact data
  expect(sent!.idempotencyKey).toBe(`results:${c}:${owner.id}:2026-09`);
  expect(sent!.fromName).toMatch(/^Integration \d+$/); // M-3: the agency's name beside the sending client's address
  expect(sent!.body.split("\n")[0]).toMatch(/^Northside [0-9a-f]{6}: your September 2026 in numbers, from your own records\. August is in brackets\.$/);
  expect(rowOf(c)).toEqual({ status: "sent", code: null, tries: 0, sent: true }); // M-1: tries count failures, not claims

  await tick({ providers: { email: mail.sender }, alertEmails: emailsOf });
  expect(mail.sent).toHaveLength(1); // one email per owner per month
});

test("no sender, or an owner who turned it off, gets nothing; the row says why", async () => {
  const c = await client("No sender");
  queue(c, owner.id);
  const mail = email();
  await tick({ providers: { email: mail.sender }, alertEmails: emailsOf });
  expect(mail.sent).toHaveLength(0);
  expect(rowOf(c)).toMatchObject({ status: "skipped", code: "NO_SENDER" });

  await alertClient();
  const d = await client("Turned off");
  queue(d, owner.id);
  expect((await owner.client.rpc("results_email_set", { p_client_id: d, p_on: false })).error).toBeNull();
  await tick({ providers: { email: mail.sender }, alertEmails: emailsOf });
  expect(mail.sent).toHaveLength(0);
  expect(rowOf(d)).toMatchObject({ status: "skipped", code: "UNSUBSCRIBED" });
});

test("a failed send is tried again after its wait, then sent once", async () => {
  await alertClient();
  const c = await client("Flaky");
  queue(c, owner.id);
  const mail = email(1);
  await tick({ providers: { email: mail.sender }, alertEmails: emailsOf });
  expect(mail.sent).toHaveLength(0);
  expect(rowOf(c)).toMatchObject({ status: "queued", code: "EMAIL_NETWORK", tries: 1 }); // the failure is the try
  await tick({ providers: { email: mail.sender }, alertEmails: emailsOf });
  expect(mail.sent).toHaveLength(0); // still waiting its 15 minutes
  superuserExec(`update private.results_emails set lease_until = now() - interval '1 second' where client_id = ${c}`);
  await tick({ providers: { email: mail.sender }, alertEmails: emailsOf });
  expect(mail.sent).toHaveLength(1);
  expect(rowOf(c)).toMatchObject({ status: "sent", tries: 1 });
});

test("a funding client's email is in its own words: no sources, no revenue, nothing about lenders or AI", async () => {
  await alertClient();
  const c = await client("Summit", "funding");
  ok(await admin.from("contacts").insert({ client_id: c, first_name: "Zed", source: "Referral from Big Lender", created_at: "2026-09-10T15:00:00Z" }).select("id"), "a lead");
  queue(c, owner.id);
  const mail = email();
  await tick({ providers: { email: mail.sender }, alertEmails: emailsOf });
  expect(mail.sent).toHaveLength(1);
  const body = mail.sent[0]!.body;
  expect(body).toContain("Leads in: 1 (0)");
  expect(body).toContain("Applications in: 0 (0)");
  expect(body).toContain("Funded deals: 0 (0)");
  expect(body).toContain("Fees collected: $0.00 ($0.00)");
  expect(body).not.toMatch(/sources|Revenue|recovered|lender|\bAI\b|Zed/i);
});

// Task F2-P (Ruling EN970): our own agency's funding client's email has the money lines too (owners hold the money power); no sources
test("our own funding client's email has the revenue, recovered and installment lines", async () => {
  const restore = asOwnAgency(fx.agencyId);
  try {
    await alertClient();
    const c = await client("Our Summit", "funding");
    queue(c, owner.id);
    const mail = email();
    await tick({ providers: { email: mail.sender }, alertEmails: emailsOf });
    expect(mail.sent).toHaveLength(1);
    const body = mail.sent[0]!.body;
    expect(body).toContain("Applications in: 0 (0)");
    expect(body).toContain("Revenue from paid invoices: $0.00 ($0.00)");
    expect(body).toContain("Money recovered after a reminder: $0.00 ($0.00)");
    expect(body).toContain("Deposits and installments collected: $0.00 ($0.00)");
    expect(body).not.toMatch(/sources|lender|\bAI\b/i);
  } finally {
    restore();
  }
});

test("an alert client in Deleted sends nothing: skipped NO_SENDER (review I-4)", async () => {
  const from = await alertClient();
  ok(await admin.from("clients").update({ deleted_at: new Date().toISOString() }).eq("id", from).select("id"), "move the alert client to Deleted");
  const c = await client("Orphaned");
  queue(c, owner.id);
  const mail = email();
  await tick({ providers: { email: mail.sender }, alertEmails: emailsOf });
  expect(mail.sent).toHaveLength(0);
  expect(rowOf(c)).toMatchObject({ status: "skipped", code: "NO_SENDER" });
});
