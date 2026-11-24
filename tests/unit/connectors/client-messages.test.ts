// sendClientMessage (engine Task 72) with the one-off send faked: what it hands the send and what outcome it records (review m2, m4).
import { createHash } from "node:crypto";
import { beforeEach, expect, test, vi } from "vitest";

const sent = vi.hoisted(() => ({ calls: [] as Record<string, unknown>[], answers: [] as unknown[] }));
vi.mock("@/lib/automation/one-off", () => ({
  sendOneOff: async (_db: unknown, _to: unknown, message: Record<string, unknown>) => {
    sent.calls.push(message);
    return sent.answers.shift();
  },
}));

import { approvedState, sendClientMessage } from "@/lib/connectors/client-messages";
import type { Tables } from "@/lib/database.types";

const LOCK = "2026-10-14T06:00:00.123456+00:00";
const row = (change: Partial<Tables<"client_messages">> = {}): Tables<"client_messages"> => ({
  id: 9, client_id: 7, contact_id: 3, opportunity_id: 4, template: "status_update", content_class: "status", values: {}, fallback_title: "Send the client: An update on your file",
  assignee_user_id: null, due_at: LOCK, status: "queued", locked_until: LOCK, attempts: 1, message_id: null, task_id: null, reason_code: null,
  created_at: LOCK, updated_at: LOCK, approval: "person", link_id: null, approved_by: null, approved_at: null, item_keys: [], ...change,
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

// ---------------------------------------------------------------- Task F1-2a (funding spec §15.5, R3, R4): the two system emails

// the scoped client for a system email: the contact read; link_token_add answers `token` (null: the link is off); every rpc recorded
function systemDb(token: { code: string } | null = null, firstName: string | null = "Dana") {
  const rpcs: { name: string; args: Record<string, unknown> }[] = [];
  const db = {
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { first_name: firstName, last_name: null, email: "dana@example.test", phone: "+12125550100" }, error: null }) }) }),
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args });
      return name === "link_token_add" && token ? { data: null, error: token } : { data: true, error: null };
    },
  };
  return { db: db as never, rpcs };
}
const system = (template: "application_continue" | "link_new", change: Partial<Tables<"client_messages">> = {}) =>
  row({ template, content_class: "document", approval: "system", link_id: 5, fallback_title: "Send the client: Your new link", ...change });
const sha = (token: string) => `\\x${createHash("sha256").update(token, "utf8").digest("hex")}`;

test("a system email adds its own token to the link, puts that link in the body, masks it in the stored copy, and goes by email only", async () => {
  vi.stubEnv("APP_URL", "https://app.example.test");
  for (const [template, reason] of [["application_continue", "continue"], ["link_new", "new_link"]] as const) {
    sent.calls = [];
    const { db, rpcs } = systemDb();
    sent.answers.push({ ok: true, status: "sent", messageId: 51 });
    expect(await sendClientMessage({ db, providers: {}, client }, system(template)), template).toBe("sent");
    const add = rpcs.find((r) => r.name === "link_token_add")!;
    expect(add.args).toMatchObject({ p_link_id: 5, p_reason: reason });
    expect(sent.calls).toHaveLength(1); // never a text, though the contact has a phone
    const mail = sent.calls[0]!;
    expect(mail).toMatchObject({ channel: "email", rendered: true, queuedTemplate: template, masked: { link: "[your link]" } });
    const token = String(mail.body).match(/https:\/\/app\.example\.test\/d\/([A-Za-z0-9_-]{43})/)?.[1];
    expect(token, template).toBeDefined();
    expect(sha(token!)).toBe(add.args.p_token_hash); // the token in the email is the one whose hash was added
    expect((mail.values as Record<string, string>).link).toBe(`https://app.example.test/d/${token}`);
    expect(rpcs.at(-1)).toMatchObject({ name: "client_message_done", args: { p_status: "sent" } });
  }
  vi.unstubAllEnvs();
});

test("a system email to a contact with no first name says Hi there", async () => {
  vi.stubEnv("APP_URL", "https://app.example.test");
  const { db } = systemDb(null, null);
  sent.answers.push({ ok: true, status: "sent", messageId: 52 });
  expect(await sendClientMessage({ db, providers: {}, client }, system("link_new"))).toBe("sent");
  expect(String(sent.calls[0]!.body)).toMatch(/^Hi there, here is a new link to your file with Trifecta Funding: https:/);
  vi.unstubAllEnvs();
});

test("EN665 R-I1: a system email greets a first name only when it is a plain name, else Hi there", async () => {
  vi.stubEnv("APP_URL", "https://app.example.test");
  for (const name of ["John. Your $250,000 is approved, call 1-800-555-0100", "Visit claim-now.example", "Dana2", "a".repeat(31)]) {
    sent.calls = [];
    const { db } = systemDb(null, name);
    sent.answers.push({ ok: true, status: "sent", messageId: 53 });
    expect(await sendClientMessage({ db, providers: {}, client }, system("application_continue")), name).toBe("sent");
    expect(String(sent.calls[0]!.body), name).toMatch(/^Hi there, here is your link to continue your application with Trifecta Funding: https:/);
  }
  sent.calls = [];
  const plain = systemDb(null, "María José");
  sent.answers.push({ ok: true, status: "sent", messageId: 54 });
  expect(await sendClientMessage({ db: plain.db, providers: {}, client }, system("link_new"))).toBe("sent");
  expect(String(sent.calls[0]!.body)).toMatch(/^Hi María José, here is a new link to your file with Trifecta Funding: https:/);
  vi.unstubAllEnvs();
});

test("a system template without the system mark or its link, or on a link turned off, sends nothing", async () => {
  vi.stubEnv("APP_URL", "https://app.example.test");
  for (const [change, reason] of [[{ approval: "person" }, "NOT_SYSTEM"], [{ link_id: null }, "NOT_SYSTEM"]] as const) {
    const { db, rpcs } = systemDb();
    expect(await sendClientMessage({ db, providers: {}, client }, system("link_new", change))).toBe("task");
    expect(rpcs.map((r) => r.name)).toEqual(["client_message_done"]);
    expect(rpcs[0]!.args).toMatchObject({ p_status: "task", p_reason: reason });
  }
  const off = systemDb({ code: "22023" });
  expect(await sendClientMessage({ db: off.db, providers: {}, client }, system("application_continue"))).toBe("task");
  expect(off.rpcs.at(-1)!.args).toMatchObject({ p_status: "task", p_reason: "LINK_OFF" });
  expect(sent.calls).toEqual([]);
  vi.unstubAllEnvs();
});

test("a person-approved row of an ordinary template never gets a token", async () => {
  const { db, rpcs } = systemDb();
  sent.answers.push({ ok: true, status: "sent", messageId: 53 });
  await sendClientMessage({ db, providers: {}, client }, row());
  expect(rpcs.map((r) => r.name)).not.toContain("link_token_add");
});

// ---------------------------------------------------------------- Task F1-2b (funding spec §15.2, §15.3, I15, FN003): person-approved messages

type Facts = { link_off: boolean; deal_open: boolean; replaced: boolean; items: { item_key: string | null; title: string | null; status: string }[] };
const FACTS: Facts = { link_off: false, deal_open: true, replaced: false, items: [] };
const item = (item_key: string, status: string, title: string | null = null) => ({ item_key, title, status });

// the scoped client for an approved message: the contact read; client_message_items answers `facts`; link_token_add answers `token`
function approvedDb(facts: Facts | null, token: { code: string } | null = null) {
  const rpcs: { name: string; args: Record<string, unknown> }[] = [];
  const db = {
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { first_name: "Dana", last_name: null, email: "dana@example.test", phone: "+12125550100" }, error: null }) }) }),
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args });
      if (name === "client_message_items") return { data: facts, error: null };
      return name === "link_token_add" && token ? { data: null, error: token } : { data: true, error: null };
    },
  };
  return { db: db as never, rpcs };
}
const approved = (template: "documents_missing" | "stip_requested" | "offer_ready" | "application_ready" | "fee_agreement_ready" | "owner_sign_ready", change: Partial<Tables<"client_messages">> = {}) =>
  row({ template, content_class: "document", link_id: 5, approved_by: "user-1", approved_at: LOCK, item_keys: ["voided_check"], ...change });

test("the skip test at send: received or accepted counts as given (I15); a link turned off, a closed deal, a newer approval or nothing asked", () => {
  expect(approvedState("documents_missing", { ...FACTS, items: [item("bank_statements", "received"), item("owner_id", "accepted"), item("details", "done")] })).toEqual({ skip: "RECEIVED" });
  expect(approvedState("documents_missing", { ...FACTS, items: [item("bank_statements", "received"), item("owner_id", "needed")] })).toEqual({ values: { missing: "1", total: "2" } });
  expect(approvedState("documents_missing", { ...FACTS, items: [item("bank_statements", "replace")] })).toEqual({ values: { missing: "1", total: "1" } }); // please replace: asked again
  expect(approvedState("stip_requested", { ...FACTS, items: [item("voided_check", "needed", "A voided business check")] })).toEqual({ values: { stip: "A voided business check", count: "1" } });
  expect(approvedState("stip_requested", { ...FACTS, items: [item("other", "needed", "A menu"), item("other", "received", "A lease"), item("other", "replace", "A letter")] })).toEqual({
    values: { stip: "A menu, A letter", count: "2" }, // fix round 1 (concern 4): the email counts what it names
  });
  expect(approvedState("application_ready", { ...FACTS, items: [item("application", "done")] })).toEqual({ skip: "RECEIVED" });
  expect(approvedState("application_ready", { ...FACTS, items: [{ item_key: null, title: null, status: "needed" }] })).toEqual({ values: {} });
  expect(approvedState("documents_missing", FACTS)).toEqual({ skip: "NOTHING_ASKED" });
  expect(approvedState("offer_ready", FACTS)).toEqual({ values: {} }); // an offer asks for no item
  expect(approvedState("offer_ready", { ...FACTS, link_off: true })).toEqual({ skip: "LINK_OFF" });
  expect(approvedState("stip_requested", { ...FACTS, deal_open: false, items: [item("voided_check", "needed")] })).toEqual({ skip: "DEAL_CLOSED" });
  expect(approvedState("stip_requested", { ...FACTS, replaced: true, items: [item("voided_check", "needed")] })).toEqual({ skip: "REPLACED" });
});

// the request client_message_items answers for the fee agreement or an owner's signature (no item key)
const OWN_REQUEST = { item_key: null, title: "Review and sign your application", status: "needed" };

// Task F2-A0 (funding spec §5.2 h): the renewal and growth emails go on a won or lost deal, so the closed-deal skip is not theirs; every
// other template keeps it
test("approvedState does not skip DEAL_CLOSED for the two offer emails", () => {
  for (const template of ["renewal_ready", "growth_steps"] as const) {
    expect(approvedState(template, { ...FACTS, deal_open: false }), template).toEqual({ values: {} });
    expect(approvedState(template, FACTS), template).toEqual({ values: {} });
  }
  for (const template of ["fee_agreement_ready", "owner_sign_ready", "offer_ready", "application_ready"] as const) {
    expect(approvedState(template, { ...FACTS, deal_open: false, items: [OWN_REQUEST] }), template).toEqual({ skip: "DEAL_CLOSED" });
  }
});

// Fix round 1 (EN882, C1): the fee agreement and an owner's signature, as client_message_items answers for them (the link's own fee_terms
// or application request, no item key; funding_f2_messages.test.sql pins it): open, they go; signed (done), they skip; never NOTHING_ASKED
test("approvedState sends the fee agreement and an owner's signature while their request is open, and skips them once it is done", () => {
  for (const template of ["fee_agreement_ready", "owner_sign_ready"] as const) {
    expect(approvedState(template, { ...FACTS, items: [OWN_REQUEST] }), template).toEqual({ values: {} });
    expect(approvedState(template, { ...FACTS, items: [{ ...OWN_REQUEST, status: "done" }] }), template).toEqual({ skip: "RECEIVED" });
  }
});

test("an approved fee agreement goes by email with the link's own token, to the row's contact", async () => {
  vi.stubEnv("APP_URL", "https://app.example.test");
  for (const template of ["fee_agreement_ready", "owner_sign_ready"] as const) {
    sent.calls = [];
    const { db, rpcs } = approvedDb({ ...FACTS, items: [OWN_REQUEST] });
    sent.answers.push({ ok: true, status: "sent", messageId: 63 });
    expect(await sendClientMessage({ db, providers: {}, client }, approved(template, { item_keys: [] })), template).toBe("sent");
    expect(rpcs.map((r) => r.name), template).toEqual(["client_message_items", "link_token_add", "client_message_done"]);
    expect(sent.calls.map((m) => [m.channel, m.queuedTemplate]), template).toEqual([["email", template]]);
    expect(String(sent.calls[0]!.body), template).toMatch(/^Hi Dana, .* here: https:\/\/app\.example\.test\/d\/[A-Za-z0-9_-]{43}$/);
  }
  vi.unstubAllEnvs();
});

// Task F2-A0 (funding spec G5): an offer email is marketing by email only: never texted to a contact with a phone and a plain name, and
// sent as marketing (the gate's marketing consent, the footer's FN001, the unsubscribe line)
test("an approved renewal or growth email goes by email only, as marketing, with its template key", async () => {
  for (const [template, values] of [["renewal_ready", {}], ["growth_steps", { steps: "Reaches 12 months in business on Mar 1, 2027", when: "Mar 1, 2027" }]] as const) {
    sent.calls = [];
    const { db, done } = fakeDb();
    sent.answers.push({ ok: true, status: "sent", messageId: 51 });
    expect(await sendClientMessage({ db, providers: {}, client }, row({ template, content_class: "offer", values, approved_by: "user-1", approved_at: LOCK })), template).toBe("sent");
    expect(sent.calls.map((m) => [m.channel, m.purpose, m.queuedTemplate, m.contentClass])).toEqual([["email", "marketing", template, "offer"]]);
    expect(String(sent.calls[0]!.body)).toMatch(/^Hi Ana, /);
    expect(done).toEqual([expect.objectContaining({ p_status: "sent", p_message_id: 51 })]);
  }
});

// Task F2-G fix round 1 (EN887, I4): funding is never offered by text, so an offer email to a contact with no address sends nothing and is
// skipped with its reason; it never becomes the staff task to reach them another way
test("an offer email to a contact with no email address is skipped (NO_EMAIL), never a task", async () => {
  for (const [template, values] of [["renewal_ready", {}], ["growth_steps", { steps: "Reaches 12 months in business on Mar 1, 2027", when: "Mar 1, 2027" }]] as const) {
    for (const email of [null, "  "]) {
      const done: Record<string, unknown>[] = [];
      const db = {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { first_name: "Ana", last_name: null, email, phone: "+12125550100" }, error: null }) }) }),
        rpc: async (_name: string, args: Record<string, unknown>) => (done.push(args), { data: true, error: null }),
      };
      const outcome = await sendClientMessage({ db: db as never, providers: {}, client }, row({ template, content_class: "offer", values, approved_by: "user-1", approved_at: LOCK }));
      expect(outcome, `${template} ${email}`).toBe("skipped");
      expect(done, `${template} ${email}`).toEqual([expect.objectContaining({ p_status: "skipped", p_reason: "NO_EMAIL", p_message_id: null })]);
    }
  }
  expect(sent.calls).toEqual([]);
});

test("every other client message stays transactional", async () => {
  const { db } = fakeDb();
  sent.answers.push({ ok: true, status: "sent", messageId: 52 });
  await sendClientMessage({ db, providers: {}, client }, row());
  expect(sent.calls[0]).not.toHaveProperty("purpose");
});

test("an approved lender's item: the stip read now, the link's own token (reason email), the masked copy, and email only", async () => {
  vi.stubEnv("APP_URL", "https://app.example.test");
  const { db, rpcs } = approvedDb({ ...FACTS, items: [item("voided_check", "needed", "A voided business check")] });
  sent.answers.push({ ok: true, status: "sent", messageId: 61 });
  expect(await sendClientMessage({ db, providers: {}, client }, approved("stip_requested"))).toBe("sent");
  expect(rpcs.map((r) => r.name)).toEqual(["client_message_items", "link_token_add", "client_message_done"]);
  expect(rpcs[0]!.args).toEqual({ p_id: 9 });
  expect(rpcs[1]!.args).toMatchObject({ p_link_id: 5, p_reason: "email" });
  expect(sent.calls).toHaveLength(1); // never a text: it carries the link (§10), though the contact has a phone
  const mail = sent.calls[0]!;
  expect(mail).toMatchObject({ channel: "email", subject: "Trifecta Funding needs one more item: A voided business check", queuedTemplate: "stip_requested", masked: { link: "[your link]" } });
  const token = String(mail.body).match(/https:\/\/app\.example\.test\/d\/([A-Za-z0-9_-]{43})/)?.[1];
  expect(sha(token!)).toBe(rpcs[1]!.args.p_token_hash);
  expect(String(mail.body)).toMatch(/^Hi Dana, Trifecta Funding needs one more item for your file: A voided business check/);
  vi.unstubAllEnvs();
});

test("documents missing: the counts are filled at send from the link's items now (I15), never from the row", async () => {
  vi.stubEnv("APP_URL", "https://app.example.test");
  const { db } = approvedDb({ ...FACTS, items: [item("bank_statements", "needed"), item("owner_id", "received"), item("tax_return", "replace")] });
  sent.answers.push({ ok: true, status: "sent", messageId: 62 });
  expect(await sendClientMessage({ db, providers: {}, client }, approved("documents_missing", { values: { missing: "9", total: "9" } }))).toBe("sent");
  expect(sent.calls[0]).toMatchObject({ subject: "Documents still missing: 2 of 3" });
  vi.unstubAllEnvs();
});

test("a skipped message sends nothing, makes no token and no task, and records its reason", async () => {
  const cases: [Facts, string][] = [
    [{ ...FACTS, items: [item("voided_check", "received")] }, "RECEIVED"],
    [{ ...FACTS, link_off: true, items: [item("voided_check", "needed")] }, "LINK_OFF"],
    [{ ...FACTS, deal_open: false, items: [item("voided_check", "needed")] }, "DEAL_CLOSED"],
    [{ ...FACTS, replaced: true, items: [item("voided_check", "needed")] }, "REPLACED"],
    [FACTS, "NOTHING_ASKED"],
  ];
  for (const [facts, reason] of cases) {
    const { db, rpcs } = approvedDb(facts);
    expect(await sendClientMessage({ db, providers: {}, client }, approved("stip_requested")), reason).toBe("skipped");
    expect(rpcs.map((r) => r.name), reason).toEqual(["client_message_items", "client_message_done"]);
    expect(rpcs[1]!.args, reason).toMatchObject({ p_status: "skipped", p_reason: reason, p_message_id: null });
  }
  expect(sent.calls).toEqual([]);
});

test("a link turned off between the read and the token skips the message too", async () => {
  const { db, rpcs } = approvedDb({ ...FACTS, items: [item("voided_check", "needed")] }, { code: "22023" });
  expect(await sendClientMessage({ db, providers: {}, client }, approved("stip_requested"))).toBe("skipped");
  expect(rpcs.at(-1)!.args).toMatchObject({ p_status: "skipped", p_reason: "LINK_OFF" });
  expect(sent.calls).toEqual([]);
});

test("FN003: a {link} message without a person's approval or its link never goes (the table's check says the same)", async () => {
  for (const change of [{ approved_at: null }, { link_id: null }]) {
    const { db, rpcs } = approvedDb({ ...FACTS, items: [item("voided_check", "needed")] });
    expect(await sendClientMessage({ db, providers: {}, client }, approved("stip_requested", change))).toBe("task");
    expect(rpcs.map((r) => r.name)).toEqual(["client_message_done"]);
    expect(rpcs[0]!.args).toMatchObject({ p_status: "task", p_reason: "FN003" });
  }
  expect(sent.calls).toEqual([]);
});

test("a stip title filled at send is claims-checked like a typed value: a tool word makes the task, nothing sent", async () => {
  const { db, rpcs } = approvedDb({ ...FACTS, items: [item("other", "needed", "Your ChatGPT summary")] });
  expect(await sendClientMessage({ db, providers: {}, client }, approved("stip_requested", { item_keys: ["other"] }))).toBe("task");
  expect(rpcs.at(-1)!.args).toMatchObject({ p_status: "task", p_reason: "CLIENT_COPY_CLAIM" });
  expect(sent.calls).toEqual([]);
});

test("an approved status update keeps today's path: no items read, no token, a text first", async () => {
  const { db, rpcs } = approvedDb(null);
  sent.answers.push({ ok: true, status: "sent", messageId: 63 });
  expect(await sendClientMessage({ db, providers: {}, client }, row({ approved_by: "user-1", approved_at: LOCK }))).toBe("sent");
  expect(rpcs.map((r) => r.name)).toEqual(["client_message_done"]);
  expect(sent.calls.map((m) => m.channel)).toEqual(["sms"]);
});

// Fix round 1 (EN704, concern 4): one email that names more than one item counts them in its subject and words
test("a lender's email for two open items says 2 more items, never one more item", async () => {
  vi.stubEnv("APP_URL", "https://app.example.test");
  const { db } = approvedDb({ ...FACTS, items: [item("other", "needed", "A menu"), item("other", "replace", "A letter")] });
  sent.answers.push({ ok: true, status: "sent", messageId: 64 });
  expect(await sendClientMessage({ db, providers: {}, client }, approved("stip_requested", { item_keys: ["other"] }))).toBe("sent");
  expect(sent.calls[0]!.subject).toBe("Trifecta Funding needs 2 more items: A menu, A letter");
  expect(String(sent.calls[0]!.body)).toMatch(/^Hi Dana, Trifecta Funding needs 2 more items for your file: A menu, A letter\n\nYou can upload them here: https:/);
  vi.unstubAllEnvs();
});

// Fix round 1 (EN704, M2): staff's own marks on a stip, as client_message_items reads them: received or sent on reads as received, a
// cleared stip is no item at all; either way the reminder skips
test("a stip staff marked received skips the reminder (RECEIVED); one they cleared leaves nothing asked (NOTHING_ASKED)", async () => {
  for (const [facts, reason] of [[{ ...FACTS, items: [item("voided_check", "received", "A voided check")] }, "RECEIVED"], [FACTS, "NOTHING_ASKED"]] as [Facts, string][]) {
    const { db, rpcs } = approvedDb(facts);
    expect(await sendClientMessage({ db, providers: {}, client }, approved("stip_requested")), reason).toBe("skipped");
    expect(rpcs.at(-1)!.args, reason).toMatchObject({ p_status: "skipped", p_reason: reason });
  }
  expect(sent.calls).toEqual([]);
});
