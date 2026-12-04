import { expect, test, vi } from "vitest";
import { globSync, readFileSync } from "node:fs";
import { attempt, CODE_MESSAGES } from "@/lib/actions/common";
import { claimProblems } from "@/lib/funding/claims";
import { CLIENT_TEMPLATES, isFormattedWhen, isPlainName, LINK_COPY, messageProblems, queueClientMessage, renderTemplate, SYSTEM_TEMPLATES, type TemplateKey } from "@/lib/funding/templates";
import { formatDateTime } from "@/lib/format";
import { FakeSupabase } from "../actions/fake-supabase";

test("every client template and every link string passes the claims check", () => {
  for (const t of Object.values(CLIENT_TEMPLATES)) {
    for (const text of [t.subject, t.body, ...(t.many ? [t.many.subject, t.many.body] : [])]) expect(claimProblems(text)).toEqual([]);
  }
  for (const s of Object.values(LINK_COPY)) expect(claimProblems(s)).toEqual([]);
});

// Checking the raw template stands for checking the rendered one only if no value can join a template word.
test("every placeholder sits next to non-letters", () => {
  for (const t of Object.values(CLIENT_TEMPLATES)) {
    for (const text of [t.subject, t.body, ...(t.many ? [t.many.subject, t.many.body] : [])]) expect(text).not.toMatch(/\p{L}\{|\}\p{L}/u);
  }
});

test("messageProblems checks the template and staff-typed values, never names from records", () => {
  for (const key of Object.keys(CLIENT_TEMPLATES) as TemplateKey[]) expect(messageProblems(key, {})).toEqual([]);
  expect(messageProblems("status_update", { business: "Claude Capital", first_name: "Claude" })).toEqual([]);
  expect(messageProblems("stip_requested", { business: "B", stip: "The report from our AI" })).toEqual(['"AI" names a tool. Client copy names only the business.']);
});

test("the appointment reminder says when, as formatDateTime writes it", () => {
  const when = formatDateTime("2026-10-12T15:00:00Z", "America/Chicago");
  expect(renderTemplate("appointment_reminder", { business: "Trifecta Funding", first_name: "Ana", when }).body).toContain(`with Trifecta Funding on ${when}.`);
  expect(CLIENT_TEMPLATES.appointment_reminder.subject).toBe("Your appointment with {business}");
  expect(() => renderTemplate("appointment_reminder", { business: "B", first_name: "Ana" })).toThrow("missing placeholder when");
});

test("renderTemplate fills the subject and refuses a missing placeholder", () => {
  const values = { business: "Trifecta Funding", first_name: "Ana", link: "https://x/d/t", missing: "3", total: "5" };
  const rendered = renderTemplate("documents_missing", values);
  expect(rendered.subject).toBe("Documents still missing: 3 of 5");
  expect(rendered.body).toContain("https://x/d/t");
  expect(rendered.body).not.toMatch(/[{}]/);
  expect(() => renderTemplate("documents_missing", { business: "B" })).toThrow("missing placeholder");
  expect(() => renderTemplate("documents_missing", { ...values, link: "" })).toThrow("missing placeholder link");
});

test("a value is inserted as text, never read as another placeholder", () =>
  expect(renderTemplate("stip_requested", { business: "B", first_name: "Ana", link: "L", stip: "{link}" }).subject).toBe("B needs one more item: {link}"));

// Task F2-A0 (funding spec §5.2 h, G5): the two "other funding" emails are class offer, which the gate's text list (gate 2a) never holds:
// every other template has a class it allows
test("every template has a content class the GHL texting rule allows, except the two offer emails", () => {
  expect(new Set(Object.values(CLIENT_TEMPLATES).map((t) => t.content_class))).toEqual(new Set(["document", "stip", "status", "appointment", "offer"]));
  expect((Object.keys(CLIENT_TEMPLATES) as TemplateKey[]).filter((key) => CLIENT_TEMPLATES[key].content_class === "offer")).toEqual(["renewal_ready", "growth_steps"]);
  const gate = globSync("supabase/migrations/*.sql").sort().map((file) => readFileSync(file, "utf8")).filter((sql) => sql.includes("function private.send_gate(")).at(-1)!;
  const texted = gate.match(/p_content_class not in \(([^)]*)\)/)?.[1];
  expect([...(texted ?? "").matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort()).toEqual(["appointment", "document", "status", "stip"]);
});

// Task F2-A0 (funding spec §5.2 h, §5.4, §6.5, §10.4, §11.4): the four new templates, in the spec's words
test("the four F-2 templates: the fee agreement, an owner's signature, a renewal and the growth steps", () => {
  expect(CLIENT_TEMPLATES.fee_agreement_ready).toEqual({
    content_class: "document",
    subject: "Please sign our fee agreement",
    body: "Hi {first_name}, please read and sign {business}'s fee agreement for your funding file here: {link}",
  });
  expect(CLIENT_TEMPLATES.owner_sign_ready).toEqual({
    content_class: "document",
    subject: "Please add your details and sign",
    body: "Hi {first_name}, you are listed as an owner on a business funding application with {business}. Please add your details and sign here: {link}",
  });
  expect(CLIENT_TEMPLATES.renewal_ready).toEqual({
    content_class: "offer",
    subject: "Checking in about your business funding",
    body: "Hi {first_name}, your business has paid down a good part of its current funding. Many lenders look at new funding at this stage. If you would like {business} to check what is open to you, reply to this email or call us. This is not an offer or an approval.",
  });
  expect(CLIENT_TEMPLATES.growth_steps).toEqual({
    content_class: "offer",
    subject: "What lenders look for next",
    body: "Hi {first_name}, here is what the lenders we work with look for, and where your business stands today:\n{steps}\nIf you want, we can check again on {when}. Lenders decide on their own; this is not a promise of approval.",
  });
  const steps = "Reaches 12 months in business on Mar 1, 2027\nPays down to 1 advance or none · now 2";
  expect(renderTemplate("growth_steps", { first_name: "Dana", business: "Trifecta Funding", steps, when: "Mar 1, 2027" }).body).toBe(
    `Hi Dana, here is what the lenders we work with look for, and where your business stands today:\n${steps}\nIf you want, we can check again on Mar 1, 2027. Lenders decide on their own; this is not a promise of approval.`,
  );
  expect(() => renderTemplate("growth_steps", { first_name: "Dana", business: "B", when: "Mar 1, 2027" })).toThrow("missing placeholder steps");
});

// The growth steps are filled at approval and stored in the message (spec §11.2): the claims check reads them as typed values
test("messageProblems reads the growth steps filled in", () => {
  expect(messageProblems("growth_steps", { steps: "Reaches 12 months in business on Mar 1, 2027" })).toEqual([]);
  expect(messageProblems("growth_steps", { steps: "Our AI says you are approved" })).not.toEqual([]);
});

// A message with no contact is a dated task titled with the subject (the reminder below, with its time typed).
const taskInput = {
  client_id: 1, contact_id: null, opportunity_id: null, template: "appointment_reminder" as const, due_at: "2026-10-11T17:00:00Z", assignee_user_id: "user-1",
};
// As an action runs it: attempt turns an ActionError into the action's failure result.
const asAction = (run: () => Promise<void>) => attempt(async () => (await run(), { ok: true as const, data: null }));

test("queueClientMessage adds one dated task titled with the subject when there is no contact", async () => {
  const fake = new FakeSupabase();
  await queueClientMessage(fake.client() as never, { ...taskInput, opportunity_id: 3, values: { business: "B", when: "Nov 9, 2026, 9:00 AM CST" } });
  expect(fake.one("tasks.insert").payload).toEqual({
    client_id: 1, contact_id: null, opportunity_id: 3, title: "Send the client: Your appointment with B", due_at: "2026-10-11T17:00:00Z", assignee_user_id: "user-1",
  });
});

test("queueClientMessage refuses a missing subject placeholder before writing", async () => {
  const fake = new FakeSupabase();
  await expect(queueClientMessage(fake.client() as never, { ...taskInput, values: { when: "Nov 9, 2026, 9:00 AM CST" } })).rejects.toThrow("missing placeholder business");
  expect(fake.calls).toEqual([]);
});

test("queueClientMessage writes the task when the business is named Claude: names from records are never checked", async () => {
  const fake = new FakeSupabase();
  await queueClientMessage(fake.client() as never, { ...taskInput, values: { business: "Claude Capital", when: "Nov 9, 2026, 9:00 AM CST" } });
  expect(fake.one("tasks.insert").payload).toMatchObject({ title: "Send the client: Your appointment with Claude Capital" });
});

test("queueClientMessage turns a database error into the action's failure, logging code and message only", async () => {
  const fake = new FakeSupabase();
  fake.fail("tasks.insert", { code: "XX000", message: "boom" });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await asAction(() => queueClientMessage(fake.client() as never, { ...taskInput, values: { business: "B", when: "Nov 9, 2026, 9:00 AM CST" } }))).toEqual({
    ok: false,
    error: "Could not add the reminder task. Please try again.",
  });
  expect(log).toHaveBeenCalledWith("could not add the reminder task", { code: "XX000" }); // SEC-1 fix round 1 (M1): the code only
  log.mockRestore();
});

// Task 72: the seam goes live: a message with no contact is a staff task; every other one is queued for the engine with its content class
// and without any link. Task F1-2b (funding spec §15.2, §15.3, FN003): a template whose body needs the document link goes only after a
// person approves it in the Send dialog (client_message_approve), so queueClientMessage refuses it, and it never becomes a one-time-link task.
const queued = { client_id: 1, contact_id: 2, opportunity_id: 3, due_at: "2026-10-11T17:00:00Z", assignee_user_id: "user-1" };

test("FN003: queueClientMessage refuses every template that needs the link, writing nothing (no task, no queue)", async () => {
  const linked = (Object.keys(CLIENT_TEMPLATES) as TemplateKey[]).filter((key) => CLIENT_TEMPLATES[key].body.includes("{link}") && !SYSTEM_TEMPLATES.includes(key as never));
  expect(linked).toEqual(["documents_missing", "stip_requested", "offer_ready", "application_ready", "fee_agreement_ready", "owner_sign_ready", "lenders_consent_ready"]);
  for (const template of linked) {
    for (const contact_id of [2, null]) {
      const fake = new FakeSupabase();
      expect(await asAction(() => queueClientMessage(fake.client() as never, { ...queued, contact_id, template, values: { missing: "3", total: "5", stip: "A check" } })), template).toEqual({
        ok: false,
        error: CODE_MESSAGES.FN003,
      });
      expect(fake.calls).toEqual([]);
    }
  }
  expect(CODE_MESSAGES.FN003).toBe("This message needs a person's approval before it goes.");
});

// Task F2-A0 (funding spec G5): the two offer emails go only after a person approves them in the Send dialog, never queued here
test("queueClientMessage refuses the two offer emails, writing nothing (no task, no queue)", async () => {
  for (const template of ["renewal_ready", "growth_steps"] as const) {
    for (const contact_id of [2, null]) {
      const fake = new FakeSupabase();
      expect(await asAction(() => queueClientMessage(fake.client() as never, { ...queued, contact_id, template, values: { business: "B", steps: "A step", when: "Mar 1, 2027" } })), template).toEqual({
        ok: false,
        error: CODE_MESSAGES.FN003,
      });
      expect(fake.calls).toEqual([]);
    }
  }
});

// The SQL twin: client_messages_link_check (its newest migration, F2-A0's) lists exactly the templates whose body holds {link}.
test("the {link} check's template list is the templates whose body holds the link", () => {
  const sql = globSync("supabase/migrations/*.sql").sort().map((file) => readFileSync(file, "utf8")).filter((text) => text.includes("add constraint client_messages_link_check")).at(-1);
  const check = (sql ?? "").match(/add constraint client_messages_link_check check \(\s*template not in \(([^)]*)\)/)?.[1];
  const listed = [...(check ?? "").matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
  expect(listed).toEqual((Object.keys(CLIENT_TEMPLATES) as TemplateKey[]).filter((key) => CLIENT_TEMPLATES[key].body.includes("{link}")).sort());
});

// Task F2-H (Must fix 2): the lenders' application consent, a document email with the link, no lender named in it (the page names them)
test("lenders_consent_ready asks the client to read who the lenders are and agree, on the link", () => {
  expect(CLIENT_TEMPLATES.lenders_consent_ready).toEqual({
    content_class: "document",
    subject: "Please allow us to send your application",
    body: "Hi {first_name}, {business} would like to send your application to the lenders named at this link. Please read who they are and agree here: {link}",
  });
});

// Task F1-2b (funding spec §15.1): the application to sign, approved by a person, in the spec's words
test("application_ready asks to review and sign, with the link and no amount, offer or figure", () => {
  expect(CLIENT_TEMPLATES.application_ready).toEqual({
    content_class: "document",
    subject: "Your application with {business} is ready to sign",
    body: "Hi {first_name}, your application with {business} is ready to sign. You can review and sign it here: {link}",
  });
  const t = CLIENT_TEMPLATES.application_ready;
  expect(`${t.subject} ${t.body}`).not.toMatch(/\$|\d|offer|approv|rate|amount/i);
});

test("other templates are queued with their content class and no link", async () => {
  const fake = new FakeSupabase();
  fake.ok("rpc.client_message_queue", 7);
  await queueClientMessage(fake.client() as never, { ...queued, template: "status_update", values: { business: "B", link: "https://x/d/t" } });
  expect(fake.calls.map((c) => c.key)).toEqual(["rpc.client_message_queue"]);
  expect(fake.one("rpc.client_message_queue").payload).toEqual({
    p_client_id: 1, p_contact_id: 2, p_opportunity_id: 3, p_template: "status_update", p_content_class: "status", p_values: { business: "B" },
    p_fallback_title: "Send the client: An update on your file", p_due_at: "2026-10-11T17:00:00Z", p_assignee: "user-1",
  });
});

test("a message with no contact stays a staff task", async () => {
  const fake = new FakeSupabase();
  await queueClientMessage(fake.client() as never, { ...queued, contact_id: null, template: "status_update", values: {} });
  expect(fake.calls.map((c) => c.key)).toEqual(["tasks.insert"]);
});

test("a queue the database refuses is the action's failure, logged by code and message only", async () => {
  const fake = new FakeSupabase();
  fake.fail("rpc.client_message_queue", { code: "XX000", message: "boom" });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await asAction(() => queueClientMessage(fake.client() as never, { ...queued, template: "status_update", values: {} }))).toEqual({
    ok: false,
    error: "Could not queue the message. Please try again.",
  });
  expect(log).toHaveBeenCalledWith("could not queue the client message", { code: "XX000" }); // SEC-1 fix round 1 (M1): the code only
  log.mockRestore();
});

// Review m3 (FR80, carry 4): an offer never goes by text, even if its template stops needing the link.
test("offer_ready never calls client_message_queue", async () => {
  const offer = CLIENT_TEMPLATES.offer_ready as { body: string };
  const body = offer.body;
  offer.body = "Hi {first_name}, {business} has an offer for you to review.";
  try {
    const fake = new FakeSupabase();
    await queueClientMessage(fake.client() as never, { ...queued, template: "offer_ready", values: {} });
    expect(fake.calls.map((c) => c.key)).toEqual(["tasks.insert"]);
  } finally {
    offer.body = body;
  }
});

test("a second status update while one waits says so (m5)", async () => {
  const fake = new FakeSupabase();
  fake.fail("rpc.client_message_queue", { code: "23505", message: "duplicate key" });
  expect(await asAction(() => queueClientMessage(fake.client() as never, { ...queued, template: "status_update", values: {} }))).toEqual({
    ok: false,
    error: "A status update is already waiting to go.",
  });
});

// Task F1-1 (funding spec §10, M13): the two templates a funding client may text are fixed, so their words are checked here instead of a
// word list in content.ts: no link, no amount, no offer word (funding is never offered by text, funding-offer-policy)
test("the two texted templates hold no link, amount or offer word", () => {
  for (const key of ["status_update", "appointment_reminder"] as const) {
    for (const words of [CLIENT_TEMPLATES[key].subject, CLIENT_TEMPLATES[key].body]) {
      expect(words, key).not.toMatch(/\{link\}|https?:|www\.|\/d\//i);
      expect(words, key).not.toMatch(/[$%€£\d]|\b(?:dollars?|cents?|percent|thousand|million)\b/i);
      expect(words, key).not.toMatch(/\b(?:offers?|rates?|apr|interest|approv\w*|pre-?approv\w*|qualif\w*|apply|application|loans?|funding|funded|fund|cash|advance|credit|capital|amount|limit|terms?|guarantee\w*|0%)\b/i);
    }
  }
});

// Fix round 1 (EN652, review I1) and fix round 2 (EN655, re-review R-I1): what a texted template can carry. Its placeholders are the
// business (clients.name, which only agency admins change), the contact's first name and, for the reminder, {when}. The first name is a
// record any member of the client types, and {when} is typed into the queued row, so client-messages.ts texts the message only when the
// first name is a plain name (isPlainName) and {when} is a time exactly as formatDateTime writes it (isFormattedWhen); else it goes by email.
test("a texted template carries only the business, a plain first name and, for the reminder, formatDateTime's time", () => {
  for (const key of ["status_update", "appointment_reminder"] as const) {
    for (const text of [CLIENT_TEMPLATES[key].subject, CLIENT_TEMPLATES[key].body]) {
      const others = (text.match(/\{[a-z_]+\}/g) ?? []).filter((p) => p !== "{first_name}" && p !== "{business}");
      expect(others, key).toEqual(key === "appointment_reminder" && text === CLIENT_TEMPLATES[key].body ? ["{when}"] : []);
    }
  }
  const at = ["2026-11-09T15:00:00Z", "2026-05-09T03:05:00Z", "2026-12-31T23:59:00Z"];
  for (const zone of ["America/Chicago", "America/New_York", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu", "America/Puerto_Rico", "Asia/Kolkata", "Europe/London", "UTC"]) {
    for (const iso of at) expect(isFormattedWhen(formatDateTime(iso, zone)), `${iso} ${zone}`).toBe(true);
  }
  expect(isFormattedWhen("Nov 9, 2026, 9:00\u202fAM CST")).toBe(true); // an older ICU's narrow no-break space before AM
  expect(isFormattedWhen("Nov 9, 2026, 9:00\u00a0AM CST")).toBe(true); // or a no-break space
  for (const typed of ["Nov 9. You are approved", "Nov 9, 2026, 9:00 AM CST. Approved for $50,000", "apply now", "https://bit.ly/x",
    "Nov 9, 2026, 9:00 AM CST https://bit.ly/x", "Nov 9, 2026, 9:00 AM CASH", "", " Nov 9, 2026, 9:00 AM CST", "Nov 9, 2026, 9:00 AM CST\n"]) {
    expect(isFormattedWhen(typed), JSON.stringify(typed)).toBe(false);
  }
  for (const name of ["Ana", "Claude", "María José", "O'Neil", "O’Neil", "Jean-Luc", "Zoe" + "\u0308", "Mary Ann Lee", "Nguyễn"]) {
    expect(isPlainName(name), name).toBe(true);
  }
  for (const typed of ["Bob. You are approved for $50,000, apply now at bit.ly/x", "bit.ly/x", "https://x.example", "$50,000", "Ana 2",
    "R2D2", "Ana Maria Luisa Perez", "Jean-Luc-Pierre-Marc", "Ana  Lee", " Ana", "Ana ", "Ana,", "", "-Ana", "Ana@example.test",
    "A".repeat(31)]) {
    expect(isPlainName(typed), JSON.stringify(typed)).toBe(false);
  }
});

// Task F1-2a (funding spec §15.5, I16): the two system emails, a named exception to FN003. They carry the link and nothing else of the file:
// no amount, offer or figure; only the two service-role definers queue them, so a member's queue is refused before anything is written.
// broker P1 Task 5: application_from_partner is the third (an agent sent the owner's file)
test("the system templates carry the link and no amount, offer or figure", () => {
  expect(SYSTEM_TEMPLATES).toEqual(["application_continue", "link_new", "application_from_partner"]);
  for (const key of SYSTEM_TEMPLATES) {
    const t = CLIENT_TEMPLATES[key];
    expect(t.body).toContain("{link}");
    expect(`${t.subject} ${t.body}`).not.toMatch(/\$|\d|offer|approv|rate|amount|fund(?:ed|ing) (?:is|of)/i);
    expect(renderTemplate(key, { first_name: "Dana", business: "Trifecta Funding", link: "https://x/d/t" }).body).toContain("Trifecta Funding");
  }
  expect(CLIENT_TEMPLATES.application_continue.body).toBe(
    "Hi {first_name}, here is your link to continue your application with {business}: {link}\n\nIf you did not ask for this, ignore this email.",
  );
  expect(CLIENT_TEMPLATES.link_new.body).toBe("Hi {first_name}, here is a new link to your file with {business}: {link}");
});

test("queueClientMessage refuses a system template: only their definers queue them", async () => {
  for (const template of SYSTEM_TEMPLATES) {
    const fake = new FakeSupabase();
    expect(await asAction(() => queueClientMessage(fake.client() as never, { ...queued, template, values: {} }))).toEqual({ ok: false, error: "The system sends this message itself." });
    expect(fake.calls).toEqual([]);
  }
});

// Fix round 1 (EN704, concern 4): a lender's email that names more than one item counts them ({count} is filled at send, as {stip} is)
test("stip_requested for more than one item says how many, and for one says one more item", () => {
  const values = { business: "B", first_name: "Ana", link: "https://x/d/t", stip: "A menu, A letter" };
  expect(renderTemplate("stip_requested", { ...values, count: "2" })).toEqual({
    subject: "B needs 2 more items: A menu, A letter",
    body: "Hi Ana, B needs 2 more items for your file: A menu, A letter\n\nYou can upload them here: https://x/d/t",
  });
  expect(renderTemplate("stip_requested", { ...values, stip: "A menu", count: "1" }).subject).toBe("B needs one more item: A menu");
  expect(renderTemplate("stip_requested", { ...values, stip: "A menu" }).subject).toBe("B needs one more item: A menu"); // the staff screens' copy
  expect(messageProblems("stip_requested", { stip: "A menu", count: "2" })).toEqual([]);
});
