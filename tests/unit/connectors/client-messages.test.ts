// sendClientMessage (engine Task 72) with the one-off send faked: what it hands the send and what outcome it records (review m2, m4).
import { beforeEach, expect, test, vi } from "vitest";

const sent = vi.hoisted(() => ({ calls: [] as Record<string, unknown>[], answers: [] as unknown[] }));
vi.mock("@/lib/automation/one-off", () => ({
  sendOneOff: async (_db: unknown, _to: unknown, message: Record<string, unknown>) => {
    sent.calls.push(message);
    return sent.answers.shift();
  },
}));

import { sendClientMessage } from "@/lib/connectors/client-messages";
import type { Tables } from "@/lib/database.types";

const LOCK = "2026-10-14T06:00:00.123456+00:00";
const row = (change: Partial<Tables<"client_messages">> = {}): Tables<"client_messages"> => ({
  id: 9, client_id: 7, contact_id: 3, opportunity_id: 4, template: "status_update", content_class: "status", values: {}, fallback_title: "Send the client: An update on your file",
  assignee_user_id: null, due_at: LOCK, status: "queued", locked_until: LOCK, attempts: 1, message_id: null, task_id: null, reason_code: null,
  created_at: LOCK, updated_at: LOCK, ...change,
});

// the scoped client: the contact read, and each client_message_done call recorded
function fakeDb() {
  const done: Record<string, unknown>[] = [];
  const db = {
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { first_name: "Ana", last_name: null, email: "ana@example.test", phone: "+12125550100" }, error: null }) }) }),
    rpc: async (_name: string, args: Record<string, unknown>) => (done.push(args), { data: true, error: null }),
  };
  return { db: db as never, done };
}
const client = { name: "Trifecta Funding", timezone: "America/Chicago", bookingUrl: null, reviewUrl: null, packKey: "funding", location: null, settings: null, demo: false };

beforeEach(() => {
  sent.calls = [];
  sent.answers = [];
});

test("the message type comes from the template, never from the row (m4)", async () => {
  const { db, done } = fakeDb();
  sent.answers.push({ ok: true, status: "sent", messageId: 21 });
  expect(await sendClientMessage({ db, providers: {}, client }, row({ content_class: "appointment" }))).toBe("sent");
  expect(sent.calls[0]).toMatchObject({ channel: "sms", contentClass: "status", rendered: true, sendAnyway: false, userId: null });
  expect(done).toEqual([{ p_id: 9, p_lock: LOCK, p_status: "sent", p_message_id: 21, p_reason: null, p_until: undefined }]);
});

test("a value written into the row is claims-checked, except the business and first name the records fill (m4)", async () => {
  const { db, done } = fakeDb();
  expect(await sendClientMessage({ db, providers: {}, client }, row({ template: "appointment_reminder", content_class: "appointment", values: { when: "with our AI assistant" } }))).toBe("task");
  expect(sent.calls).toEqual([]);
  expect(done).toEqual([expect.objectContaining({ p_status: "task", p_reason: "CLIENT_COPY_CLAIM" })]);

  const named = fakeDb();
  sent.answers.push({ ok: true, status: "sent", messageId: 22 });
  expect(await sendClientMessage({ db: named.db, providers: {}, client }, row({ values: { business: "Claude Capital", first_name: "Claude" } }))).toBe("sent");
});

test("a send already begun by an earlier try is recorded as unknown, with its message (m2)", async () => {
  const { db, done } = fakeDb();
  sent.answers.push({ ok: true, status: "sending", messageId: 23 });
  expect(await sendClientMessage({ db, providers: {}, client }, row())).toBe("sent");
  expect(done).toEqual([expect.objectContaining({ p_status: "sent", p_message_id: 23, p_reason: "SEND_UNKNOWN" })]);
});

test("a lost outcome keeps the message's id (m2)", async () => {
  const { db, done } = fakeDb();
  sent.answers.push({ ok: false, code: "SEND_UNKNOWN", key: "GHL_TIMEOUT", messageId: 24, emailInstead: false });
  expect(await sendClientMessage({ db, providers: {}, client }, row())).toBe("sent");
  expect(sent.calls).toHaveLength(1); // no email after it
  expect(done).toEqual([expect.objectContaining({ p_status: "sent", p_message_id: 24, p_reason: "SEND_UNKNOWN" })]);
});

// ---------------------------------------------------------------- Task F1-1 (funding spec §9, §10)

// the scoped client with every rpc recorded: the owners, the alert and client_message_done
function recordingDb(phone: string | null = "+12125550100", firstName = "Ana") {
  const rpcs: { name: string; args: Record<string, unknown> }[] = [];
  const db = {
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { first_name: firstName, last_name: null, email: "ana@example.test", phone }, error: null }) }) }),
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args });
      return { data: name === "engine_owners_and_admins" ? ["u-1"] : true, error: null };
    },
  };
  return { db: db as never, rpcs };
}
const FOOTER = "Trifecta Funding LLC · 100 Example St, Orlando, FL 32801 · (407) 555-0100";
const noText = { ok: false, code: "FUNDING_TEXT_NOT_ALLOWED", emailInstead: true };

test("the send carries the queued row's template key, by text and by email (§10: the gate's funding text rule)", async () => {
  const { db } = recordingDb();
  sent.answers.push(noText, { ok: true, status: "sent", messageId: 31 });
  await sendClientMessage({ db, providers: {}, client: { ...client, footer: FOOTER } }, row({ template: "appointment_reminder", content_class: "appointment", values: { when: "Nov 9, 2026, 10:00 AM CST" } })); // formatDateTime's shape (EN652 I1)
  expect(sent.calls.map((m) => [m.channel, m.queuedTemplate])).toEqual([["sms", "appointment_reminder"], ["email", "appointment_reminder"]]);
});

// Ruling EN650: the footer is sendOneOff's, for every email a funding client sends through it, so a client message hands it the plain text
// and gets one footer, never two (tests/unit/funding/one-off-footer.test.ts runs the real send)
test("a client message hands sendOneOff the plain text by text and by email, and tells nobody itself", async () => {
  for (const footer of [FOOTER, null]) {
    sent.calls = [];
    const { db, rpcs } = recordingDb();
    sent.answers.push(noText, { ok: true, status: "sent", messageId: 32 });
    expect(await sendClientMessage({ db, providers: {}, client: { ...client, footer } }, row())).toBe("sent");
    expect(sent.calls.map((m) => m.body)).toEqual([
      "Hi Ana, Trifecta Funding has an update on your file. Reply to this message or call us to go over it.",
      "Hi Ana, Trifecta Funding has an update on your file. Reply to this message or call us to go over it.",
    ]);
    expect(rpcs.map((r) => r.name)).toEqual(["client_message_done"]);
  }
});

// Fix round 1 (EN652, review I1): an appointment reminder goes by text only when its {when} is a time as formatDateTime writes it; words a
// member typed into the row (a direct client_message_queue call) go by email
test("a reminder whose {when} holds typed words is never texted, only emailed", async () => {
  for (const when of ["Nov 9. You are approved", "Nov 9, 2026, 9:00 AM CST. Approved for $50,000", "Nov 9, apply now", "Nov 9, 2026 https://bit.ly/x"]) {
    sent.calls = [];
    const { db } = recordingDb();
    sent.answers.push({ ok: true, status: "sent", messageId: 40 });
    expect(await sendClientMessage({ db, providers: {}, client }, row({ template: "appointment_reminder", content_class: "appointment", values: { when } })), when).toBe("sent");
    expect(sent.calls.map((m) => m.channel), when).toEqual(["email"]);
  }
});

test("a reminder whose {when} is formatDateTime's still texts first", async () => {
  const { db } = recordingDb();
  sent.answers.push({ ok: true, status: "sent", messageId: 41 });
  await sendClientMessage({ db, providers: {}, client }, row({ template: "appointment_reminder", content_class: "appointment", values: { when: "Nov 9, 2026, 9:00 AM CST" } }));
  expect(sent.calls.map((m) => m.channel)).toEqual(["sms"]);
});

// Fix round 2 (EN655, re-review R-I1): the contact's first name is a record any member types, so a funding text carries it only when it is a
// plain name (letters and marks, at most 3 words joined by a space, hyphen or apostrophe, no digits, at most 30 characters); else the whole
// message goes by email
test("a contact whose first name holds typed words is never texted, only emailed", async () => {
  for (const name of ["Bob. You are approved for $50,000, apply now at bit.ly/x", "https://bit.ly/x", "$50,000", "Ana 2", "Ana Maria Luisa Perez"]) {
    sent.calls = [];
    const { db } = recordingDb("+12125550100", name);
    sent.answers.push({ ok: true, status: "sent", messageId: 42 });
    expect(await sendClientMessage({ db, providers: {}, client }, row()), name).toBe("sent");
    expect(sent.calls.map((m) => m.channel), name).toEqual(["email"]);
  }
});

test("a plain first name still texts first: María José, O'Neil, Jean-Luc", async () => {
  for (const name of ["María José", "O'Neil", "Jean-Luc"]) {
    sent.calls = [];
    const { db } = recordingDb("+12125550100", name);
    sent.answers.push({ ok: true, status: "sent", messageId: 43 });
    await sendClientMessage({ db, providers: {}, client }, row());
    expect(sent.calls.map((m) => m.channel), name).toEqual(["sms"]);
    expect(String(sent.calls[0]!.body), name).toContain(`Hi ${name}, `);
  }
});
