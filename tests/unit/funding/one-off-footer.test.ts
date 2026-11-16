// Ruling EN650 (funding spec §9: every email a funding client sends): sendOneOff ends a funding client's email with its footer, on every
// path that sends through it (a member's message from the contact page or the inbox, Send later, an invoice, a booking's email, a client
// message), in the email and its stored copy, exactly once. Warn first, refuse only marketing (every one-off is transactional): with no
// address the email still goes and the owners and admins are told. Texts (Auto-pilot's included) carry no footer; other packs are as
// before and their broker profile is never read.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { type OneOff, type Recipient, sendOneOff } from "@/lib/automation/one-off";
import type { ClientFacts } from "@/lib/automation/step";
import { sendClientMessage } from "@/lib/connectors/client-messages";
import type { Tables } from "@/lib/database.types";

const FOOTER = "Trifecta Funding LLC · 100 Example St, Orlando, FL 32801 · (407) 555-0100";
const PROFILE = { legal_name: "Trifecta Funding LLC", dba: null, address: "100 Example St, Orlando, FL 32801", phone: "+14075550100" };
const settings = { email_provider: "gmail", sms_provider: "ghl" } as Tables<"messaging_settings">;

// the scoped client: the broker profile, the contact and a copy's check read; message_begin lets it go; every rpc and read recorded
function fakeDb(profile: Record<string, unknown> | null = PROFILE) {
  const rpcs: { name: string; args: Record<string, unknown> }[] = [];
  const reads: string[] = [];
  const rows: Record<string, unknown> = { broker_profiles: profile, contacts: { first_name: "Ana", last_name: null, email: "ana@example.test", phone: null } };
  const chain = (table: string) => {
    const c = {
      eq: () => c,
      order: () => c,
      limit: async () => ({ data: [], error: null }),
      maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
    };
    return c;
  };
  const db = {
    select: (table: string) => (reads.push(table), chain(table)),
    update: () => ({ eq: async () => ({ error: null }) }),
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args });
      if (name === "message_begin") return { data: { go: true, message_id: 9, first_sms: false, to: args.p_send && (args.p_send as { channel: string }).channel === "sms" ? "+12125550100" : "ana@example.test" }, error: null };
      if (name === "engine_owners_and_admins") return { data: ["u-1"], error: null };
      if (name === "message_copies_check") return { data: {}, error: null };
      return { data: true, error: null };
    },
  };
  const stored = () => rpcs.filter((r) => r.name === "message_begin").map((r) => String((r.args.p_send as { body: string }).body));
  return { db: db as never, rpcs, reads, stored };
}
const mails: { body: string }[] = [];
const texts: { body: string }[] = [];
const email = { send: vi.fn(async (m: { body: string }) => (mails.push(m), { providerId: "e-1" })) };
const sms = { send: vi.fn(async (m: { body: string }) => (texts.push(m), { providerId: "s-1" })) };
const to = (pack_key: string | null = "funding"): Recipient => ({
  clientId: 7,
  contactId: 3,
  client: { name: "Trifecta", timezone: "America/Chicago", booking_url: null, review_url: null, pack_key, demo: false },
  contact: { first_name: "Ana", last_name: null, email: "ana@example.test" },
  location: { phone: "+14075550199", address: null },
  settings,
});
const once = (body: string) => body.split(FOOTER).length - 1;

beforeEach(() => {
  mails.length = 0;
  texts.length = 0;
});

// the OneOff each path builds (src/lib/actions/messages.ts, src/lib/conversations/drain.ts, src/lib/payments/send.ts, src/lib/booking/pay.ts)
const PATHS: [string, OneOff][] = [
  ["a member's message from the contact page", { channel: "email", subject: "Your file", body: "Hi {{contact.first_name}}, we have your papers.", requestId: "r-1", userId: "u-1" }],
  ["a member's inbox reply with a copy", { channel: "email", subject: "Re: your file", body: "Thanks, we have it.", requestId: "r-2", userId: "u-1", cc: ["partner@example.test"] }],
  ["Send later's message", { channel: "email", subject: "Reminder", body: "Hi {{contact.first_name}}, a reminder.", requestId: "r-3", userId: "u-1" }],
  ["an invoice", {
    channel: "email", subject: "Invoice 1007", body: "Pay here: {{event.link}}", requestId: "r-4", userId: null, system: "invoice", sendAnyway: false,
    values: { link: "https://app.example.test/i/tok" }, masked: { link: "[invoice link]" },
  }],
  ["a booking's email", { channel: "email", subject: "Your refund", body: "Your deposit was refunded.", requestId: "r-5", userId: null, contentClass: "appointment", sendAnyway: false, system: "booking", appointmentId: 55 }],
];

for (const [path, message] of PATHS) {
  test(`${path} ends with the footer once, in the email and its stored copy`, async () => {
    const { db, stored } = fakeDb();
    expect(await sendOneOff(db, to(), message, { email })).toMatchObject({ ok: true });
    expect(mails[0]!.body.endsWith(`\n\n${FOOTER}`)).toBe(true);
    expect(once(mails[0]!.body)).toBe(1);
    expect(stored()[0]!.endsWith(`\n\n${FOOTER}`)).toBe(true);
    expect(once(stored()[0]!)).toBe(1);
  });
}

test("the invoice's stored copy keeps its link masked, the footer after it", async () => {
  const { db, stored } = fakeDb();
  await sendOneOff(db, to(), PATHS[3]![1], { email });
  expect(mails[0]!.body).toBe(`Pay here: https://app.example.test/i/tok\n\n${FOOTER}`);
  expect(stored()[0]).toBe(`Pay here: [invoice link]\n\n${FOOTER}`);
});

test("a client message gets exactly one footer through the real send", async () => {
  const { db, stored } = fakeDb();
  const client: ClientFacts & { demo: boolean } = { name: "Trifecta Funding", timezone: "America/Chicago", bookingUrl: null, reviewUrl: null, packKey: "funding", location: null, settings, footer: FOOTER, demo: false };
  const row = {
    id: 9, client_id: 7, contact_id: 3, opportunity_id: 4, template: "status_update", content_class: "status", values: {}, fallback_title: "Send the client: An update on your file",
    assignee_user_id: null, due_at: "2026-11-07T15:00:00Z", status: "queued", locked_until: "2026-11-07T15:02:00Z", attempts: 1, message_id: null, task_id: null, reason_code: null,
    created_at: "2026-11-07T15:00:00Z", updated_at: "2026-11-07T15:00:00Z",
  } as Tables<"client_messages">;
  expect(await sendClientMessage({ db, providers: { email }, client }, row)).toBe("sent");
  expect(mails).toHaveLength(1);
  expect(mails[0]!.body).toBe(`Hi Ana, Trifecta Funding has an update on your file. Reply to this message or call us to go over it.\n\n${FOOTER}`);
  expect(once(stored()[0]!)).toBe(1);
});

test("with no address the email still goes, without the line, and the owners and admins are told", async () => {
  const { db, rpcs } = fakeDb(null);
  expect(await sendOneOff(db, to(), PATHS[0]![1], { email })).toMatchObject({ ok: true });
  expect(mails[0]!.body).toBe("Hi Ana, we have your papers.");
  // fix round 1 (EN652, review m1): told once the email went, not before the gate decides
  expect(rpcs.map((r) => r.name)).toEqual(["message_begin", "engine_owners_and_admins", "notification_add", "message_finish"]);
  expect(rpcs[2]!.args).toMatchObject({ p_user_id: "u-1", p_link: "/clients/7/funding/profile" });
});

test("an email the gate blocks, or the sender refuses, raises nothing (review m1)", async () => {
  const blocked = fakeDb(null);
  const rpc = (blocked.db as unknown as { rpc: (name: string, args: Record<string, unknown>) => Promise<unknown> }).rpc;
  (blocked.db as unknown as { rpc: unknown }).rpc = async (name: string, args: Record<string, unknown>) =>
    name === "message_begin" ? (blocked.rpcs.push({ name, args }), { data: { go: false, decision: "block", reason: "DND", fallback: "none" }, error: null }) : rpc(name, args);
  expect(await sendOneOff(blocked.db, to(), PATHS[0]![1], { email })).toMatchObject({ ok: false, code: "DND" });
  expect(blocked.rpcs.map((r) => r.name)).toEqual(["message_begin"]);

  const refused = fakeDb(null);
  const failing = { send: vi.fn(async () => Promise.reject(Object.assign(new Error("refused"), { code: "GMAIL_HTTP_400", status: 400 }))) };
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await sendOneOff(refused.db, to(), PATHS[0]![1], { email: failing as never })).toMatchObject({ ok: false });
  expect(refused.rpcs.map((r) => r.name)).not.toContain("notification_add");
});

test("a text carries no footer (Auto-pilot's included), and other packs' email is as before, their broker profile never read", async () => {
  const autopilot: OneOff = { channel: "sms", subject: "", body: "Thanks, we will call you.", requestId: "r-6", userId: null, rendered: true, sendAnyway: false, aiAssist: "auto", replyTo: 5, aiSources: { keys: [], messages: [5] } };
  const text = fakeDb();
  await sendOneOff(text.db, to(), autopilot, { sms });
  expect(texts[0]!.body).toBe("Thanks, we will call you.");
  expect(text.reads).not.toContain("broker_profiles");

  for (const pack of ["credit-repair", null]) {
    mails.length = 0;
    const other = fakeDb();
    await sendOneOff(other.db, to(pack), PATHS[0]![1], { email });
    expect(mails[0]!.body, String(pack)).toBe("Hi Ana, we have your papers.");
    expect(other.reads, String(pack)).not.toContain("broker_profiles");
    expect(other.rpcs.map((r) => r.name), String(pack)).toEqual(["message_begin", "message_finish"]);
  }
});

// Task F1-2a (funding spec §15.5): a system email is final text (rendered), its link a value the stored copy masks, as the invoice's is
test("a rendered message's stored copy masks its values, the footer after them", async () => {
  const { db, stored } = fakeDb();
  const link = "https://app.example.test/d/tok";
  const message: OneOff = {
    channel: "email", subject: "Your new link", body: `Hi Ana, here is a new link to your file with Trifecta: ${link}`, requestId: "r-7", userId: null, rendered: true, sendAnyway: false,
    values: { link }, masked: { link: "[your link]" },
  };
  expect(await sendOneOff(db, to(), message, { email })).toMatchObject({ ok: true });
  expect(mails[0]!.body).toBe(`Hi Ana, here is a new link to your file with Trifecta: ${link}\n\n${FOOTER}`);
  expect(stored()[0]).toBe(`Hi Ana, here is a new link to your file with Trifecta: [your link]\n\n${FOOTER}`);
});

// Task F2-A0 (funding spec G5, F1 §9): an offer email (a client message of class offer, the only one-off that is marketing) carries the
// contact's unsubscribe line and the one-click pair as the engine's marketing email does (step.ts), the footer after them; the stored copy
// is masked by the database (private.redact_text). With no address on the broker profile it is refused (FN001) before the gate.
const OFFER: OneOff = {
  channel: "email", subject: "Checking in about your business funding", body: "Hi Ana, your business has paid down a good part of its current funding.",
  requestId: "r-8", userId: null, rendered: true, sendAnyway: false, purpose: "marketing", contentClass: "offer", queuedTemplate: "renewal_ready",
};

test("a marketing email carries the unsubscribe line above the footer, the one-click pair, and goes to the gate as marketing", async () => {
  vi.stubEnv("APP_URL", "https://app.example.test");
  vi.stubEnv("LINK_TOKEN_SECRET", "s".repeat(32));
  const { db, rpcs } = fakeDb();
  expect(await sendOneOff(db, to(), OFFER, { email })).toMatchObject({ ok: true });
  const mail = mails[0] as unknown as { body: string; headers?: Record<string, string> };
  const link = mail.body.match(/\n\nUnsubscribe: (https:\/\/app\.example\.test\/u\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43})\n\n/)?.[1];
  expect(link).toBeDefined();
  expect(mail.body).toBe(`${OFFER.body}\n\nUnsubscribe: ${link}\n\n${FOOTER}`);
  expect(mail.headers).toEqual({ "List-Unsubscribe": `<${link}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
  expect(rpcs.find((r) => r.name === "message_begin")!.args.p_send).toMatchObject({ purpose: "marketing", template: "renewal_ready" });
  vi.unstubAllEnvs();
});

test("a marketing email with no address on the broker profile is refused (FN001), and nothing reaches the gate", async () => {
  vi.stubEnv("APP_URL", "https://app.example.test");
  vi.stubEnv("LINK_TOKEN_SECRET", "s".repeat(32));
  const { db, rpcs } = fakeDb(null);
  expect(await sendOneOff(db, to(), OFFER, { email })).toMatchObject({ ok: false, code: "FN001" });
  expect(rpcs).toEqual([]);
  expect(mails).toEqual([]);
  vi.unstubAllEnvs();
});

test("a marketing email with no link secret is refused in its own code, and nothing reaches the gate", async () => {
  vi.stubEnv("APP_URL", "https://app.example.test");
  vi.stubEnv("LINK_TOKEN_SECRET", "");
  const { db, rpcs } = fakeDb();
  expect(await sendOneOff(db, to(), OFFER, { email })).toMatchObject({ ok: false, code: "LINK_SECRET_MISSING" });
  expect(rpcs).toEqual([]);
  vi.unstubAllEnvs();
});
