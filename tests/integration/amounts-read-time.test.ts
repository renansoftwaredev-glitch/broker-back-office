// C600 (rulings EN994, EN998) against the local Supabase: on our own agency's funding client (Release 10.16 keeps real amounts in its stored
// invoice, estimate and text-to-pay copies) a member without the money grant reads "[amount]" for each figure on every app read of a stored
// message: the Conversations thread, the list's preview and a search's snippet (a search for the figure finds nothing), the contact
// timeline and the CSV export. A member with the grant and the owner read the figures; our hvac client and another agency's funding client
// read as stored. No member reads a subject, a body or a preview from the tables through the API.
import { afterAll, beforeAll, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { POST } from "@/app/(app)/clients/[clientId]/conversations/export/route";
import type { Supabase } from "@/lib/actions/common";
import { readInbox, readThread } from "@/lib/conversations/inbox";
import { readFilters } from "@/lib/conversations/words";
import { timelineMessages } from "@/lib/data/load";
import { asOwnAgency, Fixture, localAdmin, type Member, ok } from "./db";

const admin = localAdmin();
const SUBJECT = "Invoice INV-7 for $1,200.00";
const BODY = "Hi Ana, your invoice for $1,200.00 is due Friday. Pay $400.00 now.";
const IN = "I can send 50 dollars today, room 101 at 3:30";
const MASKED = { subject: "Invoice INV-7 for [amount]", body: "Hi Ana, your invoice for [amount] is due Friday. Pay [amount] now.", in: "I can send [amount] today, room 101 at 3:30" };
let fx: Fixture;
let other: Fixture;
let restore: () => void;
let owner: Member;
let staff: Member; // ours, without the money grant
let money: Member; // ours, with it
let theirs: Member; // another agency's staff, without it
type Seeded = { clientId: number; contactId: number; conversationId: number; activities: { type: string; body: unknown }[] };
let funding: Seeded;
let hvac: Seeded;
let outside: Seeded;

// A client with a contact, the invoice email out to them (its timeline line as message_finish writes one) and their text in.
async function seed(fixture: Fixture, name: string, pack: string | null): Promise<Seeded> {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fixture.agencyId, name, pack_key: pack, timezone: "America/Chicago" }).select("id").single(), "make a client").id;
  const contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", last_name: "Silva", phone: "+13125550142" }).select("id").single(), "add Ana").id;
  const [out] = ok(
    await admin
      .from("messages")
      .insert([
        { client_id: clientId, contact_id: contactId, channel: "email", direction: "out", purpose: "transactional", status: "sent", provider: "resend", subject: SUBJECT, body: BODY, created_at: "2026-11-22T15:00:00Z" },
        { client_id: clientId, contact_id: contactId, channel: "sms", direction: "in", status: "received", provider: "twilio", body: IN, created_at: "2026-11-22T15:05:00Z" },
      ])
      .select("id")
      .order("id"),
    "store the messages",
  );
  ok(await admin.from("activities").insert({ client_id: clientId, contact_id: contactId, type: "email", body: { message_id: out!.id } }).select("id"), "its timeline line");
  const conversationId = ok(await admin.from("conversations").select("id").eq("contact_id", contactId).single(), "find the conversation").id;
  const activities = ok(await admin.from("activities").select("type, body").eq("contact_id", contactId).order("id"), "read the timeline");
  return { clientId, contactId, conversationId, activities };
}

const as = (m: Member) => m.client as unknown as Supabase;
const thread = async (m: Member, s: Seeded) => (await readThread(as(m), s.clientId, s.conversationId))!.messages.map((x) => [x.subject, x.body]);
const listed = (m: Member, s: Seeded, q = "") => readInbox(as(m), s.clientId, readFilters({}), { q, timeZone: "America/Chicago", now: new Date("2026-11-22T16:00:00Z") });
const timeline = async (m: Member, s: Seeded) => [...(await timelineMessages(as(m), s.clientId, s.activities)).values()].map((x) => [x.subject, x.body]);
const exported = async (m: Member, s: Seeded) => {
  session.client = m.client;
  const form = new FormData();
  form.set("c", String(s.conversationId));
  const response = await POST(new Request(`http://localhost/clients/${s.clientId}/conversations/export`, { method: "POST", body: form, headers: { origin: "http://localhost" } }), {
    params: Promise.resolve({ clientId: String(s.clientId) }),
  });
  expect(response.status).toBe(200);
  return response.text();
};

beforeAll(async () => {
  fx = await Fixture.create(admin);
  other = await Fixture.create(admin);
  restore = asOwnAgency(fx.agencyId);
  funding = await seed(fx, "C600 Our funding", "funding");
  hvac = await seed(fx, "C600 Our hvac", null);
  outside = await seed(other, "C600 Their funding", "funding");
  owner = await fx.owner();
  staff = await fx.member("staff", [funding.clientId, hvac.clientId]);
  money = await fx.member("staff", [funding.clientId]);
  ok(await admin.from("client_grants").insert({ client_id: funding.clientId, user_id: money.id, kind: "money" }).select("client_id"), "give the money grant");
  theirs = await other.member("staff", [outside.clientId]);
});

afterAll(async () => {
  restore?.();
  await fx?.cleanup();
  await other?.cleanup();
});

test("the thread: staff without the money grant read [amount] on our funding client; the grant, the owner and the other clients read the figures", async () => {
  expect(await thread(staff, funding)).toEqual([[null, MASKED.in], [MASKED.subject, MASKED.body]]);
  expect(await thread(money, funding)).toEqual([[null, IN], [SUBJECT, BODY]]);
  expect(await thread(owner, funding)).toEqual([[null, IN], [SUBJECT, BODY]]);
  expect(await thread(staff, hvac)).toEqual([[null, IN], [SUBJECT, BODY]]);
  expect(await thread(theirs, outside)).toEqual([[null, IN], [SUBJECT, BODY]]);
});

test("the list's preview and a search's snippet are masked the same way, and a search for the figure finds nothing", async () => {
  expect((await listed(staff, funding)).rows.map((r) => r.preview)).toEqual([MASKED.in]);
  expect((await listed(staff, funding, "invoice")).rows.map((r) => r.match)).toEqual([MASKED.body]);
  expect((await listed(staff, funding, "1,200.00")).rows).toEqual([]);
  expect((await listed(money, funding)).rows.map((r) => r.preview)).toEqual([IN]);
  expect((await listed(money, funding, "1,200.00")).rows.map((r) => r.match)).toEqual([BODY]);
  expect((await listed(owner, funding)).rows.map((r) => r.preview)).toEqual([IN]);
  expect((await listed(staff, hvac, "1,200.00")).rows.map((r) => [r.preview, r.match])).toEqual([[IN, BODY]]);
  expect((await listed(theirs, outside, "1,200.00")).rows.map((r) => [r.preview, r.match])).toEqual([[IN, BODY]]);
  // the row says when it last changed, which the live updates compare (Realtime sends no preview)
  expect((await listed(staff, funding)).rows[0]!.updatedAt).toEqual(expect.any(String));
});

test("the contact timeline", async () => {
  expect(await timeline(staff, funding)).toEqual(expect.arrayContaining([[MASKED.subject, MASKED.body], [null, MASKED.in]]));
  expect(await timeline(staff, funding)).toHaveLength(2);
  expect(await timeline(money, funding)).toEqual(expect.arrayContaining([[SUBJECT, BODY], [null, IN]]));
  expect(await timeline(staff, hvac)).toEqual(expect.arrayContaining([[SUBJECT, BODY], [null, IN]]));
  expect(await timeline(theirs, outside)).toEqual(expect.arrayContaining([[SUBJECT, BODY], [null, IN]]));
});

test("the CSV export", async () => {
  const masked = await exported(staff, funding);
  expect(masked).toContain(MASKED.subject);
  expect(masked).toContain(MASKED.body);
  expect(masked).toContain(MASKED.in);
  expect(masked).not.toMatch(/\$|dollars/);
  for (const [m, s] of [[money, funding], [staff, hvac], [theirs, outside]] as const) {
    const csv = await exported(m, s);
    expect(csv).toContain(SUBJECT);
    expect(csv).toContain(BODY);
    expect(csv).toContain(IN);
  }
});

test("no member reads a subject, a body or a preview from the tables; the rest of the row reads as before", async () => {
  for (const m of [staff, money, owner]) {
    expect((await m.client.from("messages").select("body").eq("client_id", funding.clientId)).error?.code).toBe("42501");
    expect((await m.client.from("messages").select("subject").eq("client_id", hvac.clientId)).error?.code).toBe("42501");
    expect((await m.client.from("conversations").select("preview").eq("client_id", funding.clientId)).error?.code).toBe("42501");
  }
  expect(ok(await staff.client.from("messages").select("id, status").eq("client_id", funding.clientId), "read the rows")).toHaveLength(2);
  expect(ok(await staff.client.from("conversations").select("id, unread").eq("client_id", funding.clientId), "read the conversation")).toHaveLength(1);
});

// AIO-1 C610: a Send later message not yet sent is masked like a sent one, in the thread; editing it keeps the figure unless the words change
test("Send later: staff without the money grant read a scheduled message masked; its time can change, its hidden figure cannot", async () => {
  const send = new Date(Date.now() + 2 * 86_400_000).toISOString();
  const add = async (s: Seeded) =>
    ok(
      await admin
        .from("scheduled_messages")
        .insert({ client_id: s.clientId, conversation_id: s.conversationId, contact_id: s.contactId, channel: "email", subject: SUBJECT, body: BODY, send_at: send, created_by: staff.id })
        .select("id")
        .single(),
      "schedule the invoice email",
    ).id;
  const [ours, plain] = [await add(funding), await add(hvac)];
  const scheduled = async (m: Member, s: Seeded) => (await readThread(as(m), s.clientId, s.conversationId))!.scheduled.map((x) => [x.subject, x.body]);
  expect(await scheduled(staff, funding)).toEqual([[MASKED.subject, MASKED.body]]);
  expect(await scheduled(money, funding)).toEqual([[SUBJECT, BODY]]);
  expect(await scheduled(owner, funding)).toEqual([[SUBJECT, BODY]]);
  expect(await scheduled(staff, hvac)).toEqual([[SUBJECT, BODY]]);
  expect((await staff.client.from("scheduled_messages").select("body").eq("id", ours)).error?.code).toBe("42501");
  // the words as shown and a new time: the stored figure stays; changed words over it are refused
  const later = new Date(Date.now() + 3 * 86_400_000).toISOString();
  expect((await staff.client.rpc("scheduled_message_edit", { p_id: ours, p_subject: MASKED.subject, p_body: MASKED.body, p_cc: [], p_bcc: [], p_send_at: later })).error).toBeNull();
  expect(ok(await admin.from("scheduled_messages").select("subject, body, send_at").eq("id", ours).single(), "read it")).toEqual({ subject: SUBJECT, body: BODY, send_at: expect.any(String) });
  expect((await staff.client.rpc("scheduled_message_edit", { p_id: ours, p_subject: MASKED.subject, p_body: `${MASKED.body} Thanks!`, p_cc: [], p_bcc: [], p_send_at: later })).error?.code).toBe("CV010");
  expect((await staff.client.rpc("scheduled_message_edit", { p_id: plain, p_subject: SUBJECT, p_body: `${BODY} Thanks!`, p_cc: [], p_bcc: [], p_send_at: later })).error).toBeNull();
  // fix round 1 (security M1): over a figure they cannot see, the copies stay as they are, or a new bcc would receive the real words
  for (const copies of [{ p_cc: [], p_bcc: ["staff-own@example.test"] }, { p_cc: ["staff-own@example.test"], p_bcc: [] }]) {
    expect((await staff.client.rpc("scheduled_message_edit", { p_id: ours, p_subject: MASKED.subject, p_body: MASKED.body, ...copies, p_send_at: later })).error?.code).toBe("CV010");
  }
  expect(ok(await admin.from("scheduled_messages").select("cc, bcc").eq("id", ours).single(), "read the copies")).toEqual({ cc: [], bcc: [] });
  expect((await money.client.rpc("scheduled_message_edit", { p_id: ours, p_subject: SUBJECT, p_body: BODY, p_cc: [], p_bcc: ["books@example.test"], p_send_at: later })).error).toBeNull();
  expect((await staff.client.rpc("scheduled_message_edit", { p_id: plain, p_subject: SUBJECT, p_body: BODY, p_cc: [], p_bcc: ["staff-own@example.test"], p_send_at: later })).error).toBeNull();
});
