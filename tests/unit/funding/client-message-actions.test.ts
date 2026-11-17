// The Send dialog's two actions (Task F1-2b, funding spec §15.2, §15.4, I16): approveClientMessage, the person's approval of one message and
// its reminders (client_message_approve), and cancelClientMessages, Cancel reminders (client_message_cancel). The database decides who may
// approve and what; these check the input and say every refusal in words.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { approveClientMessage, cancelClientMessages } from "@/lib/actions/client-messages";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { fake, failure } from "../actions/fake-supabase";

beforeEach(() => fake.reset());
const input = { opportunity_id: 21, template: "documents_missing" as const, item_keys: ["bank_statements", "owner_id"], reminders: true };

test("approveClientMessage hands the approval to the database: the deal, the template, the items, the reminders, and no typed values", async () => {
  fake.ok("rpc.client_message_approve", 40);
  expect(await approveClientMessage(input)).toEqual({ ok: true, data: { id: 40 } });
  expect(fake.one("rpc.client_message_approve").payload).toEqual({
    p_opportunity_id: 21, p_template: "documents_missing", p_values: {}, p_item_keys: ["bank_statements", "owner_id"], p_reminders: true,
  });
});

test("I16: the two system emails and any other template are refused before the database; so is an item outside the catalogue", async () => {
  for (const template of ["application_continue", "link_new", "appointment_reminder", "nope"]) {
    expect(await approveClientMessage({ ...input, template: template as never }), template).toMatchObject({ ok: false, fieldErrors: { template: "Choose a message to send" } });
  }
  expect(await approveClientMessage({ ...input, item_keys: ["selfie"] })).toMatchObject({ ok: false, fieldErrors: { item_keys: expect.any(String) } });
  expect(fake.calls).toEqual([]);
});

test("the database's refusals are said in its words when they are plain words; anything else in general words", async () => {
  for (const words of ["Publish the offer first.", "This deal has no open link for its contact. Make one first.", "Reminders go only with documents, a lender's item or the application.",
    "This deal's link has no application to sign.", "Add a contact to this deal first.", "Messages to clients are for deals of clients on the funding pack.",
    // fix round 1 (EN704, I2): a closed deal, and items the client already sent
    "This deal is closed: nothing more goes to the client.", "We already have everything this message asks for."]) {
    fake.fail("rpc.client_message_approve", failure("22023", words));
    expect(await approveClientMessage(input), words).toEqual({ ok: false, error: words });
  }
  fake.fail("rpc.client_message_approve", failure("22023", "not a message staff approve"));
  expect(await approveClientMessage(input)).toEqual({ ok: false, error: "This message could not be approved. Reload the page and try again." });
  fake.fail("rpc.client_message_approve", failure("23505"));
  expect(await approveClientMessage({ ...input, template: "status_update", item_keys: [], reminders: false })).toEqual({ ok: false, error: "A status update is already waiting to go." });
  fake.fail("rpc.client_message_approve", failure("42501"));
  expect(await approveClientMessage(input)).toEqual({ ok: false, error: "You do not have access to this client. Sign in again with MFA and retry." });
  fake.fail("rpc.client_message_approve", failure("PL001"));
  expect(await approveClientMessage(input)).toEqual({ ok: false, error: CODE_MESSAGES.PL001 });
  // fix round 1 (EN704, I2): no open link of the deal asks for these items
  fake.fail("rpc.client_message_approve", failure("FN010"));
  expect(await approveClientMessage(input)).toEqual({ ok: false, error: "No open link of this deal asks for these items. Ask for them on the client's link first." });
});

// ---------------------------------------------------------------- Task F2-A0 fix round 1 (EN882, I1): the four F-2 templates

const f2 = { opportunity_id: 21, item_keys: [], reminders: false };

test("the four F-2 templates go to the database with their own values only: the owner's id, the growth steps and their day in words", async () => {
  const cases: [string, Record<string, unknown>, Record<string, unknown>][] = [
    ["fee_agreement_ready", {}, {}],
    ["owner_sign_ready", { contact_id: 31 }, { contact_id: 31 }],
    ["renewal_ready", {}, {}],
    ["growth_steps", { steps: "  Reaches 12 months in business on Mar 1, 2027\nPays down to 1 advance or none  ", when: "2027-03-01" },
      { steps: "Reaches 12 months in business on Mar 1, 2027\nPays down to 1 advance or none", when: "Mar 1, 2027" }],
  ];
  for (const [template, values, sent] of cases) {
    fake.reset();
    fake.ok("rpc.client_message_approve", 50);
    expect(await approveClientMessage({ ...f2, template: template as never, values }), template).toEqual({ ok: true, data: { id: 50 } });
    expect(fake.one("rpc.client_message_approve").payload, template).toEqual({ p_opportunity_id: 21, p_template: template, p_values: sent, p_item_keys: [], p_reminders: false });
  }
  fake.reset();
  fake.ok("rpc.client_message_approve", 51);
  expect(await approveClientMessage({ ...f2, template: "status_update" })).toEqual({ ok: true, data: { id: 51 } }); // no values: none
  expect(fake.one("rpc.client_message_approve").payload).toMatchObject({ p_values: {} });
});

test("a template's values are checked before the database: the owner, the steps, a real day, and nothing a template does not take", async () => {
  const refused: [string, Record<string, unknown>, Record<string, string>][] = [
    ["owner_sign_ready", {}, { "values.contact_id": "Choose the owner" }],
    ["owner_sign_ready", { contact_id: "31" }, { "values.contact_id": "Choose the owner" }],
    ["owner_sign_ready", { contact_id: 31, steps: "A step" }, { values: expect.any(String) }],
    ["growth_steps", { steps: " ", when: "2027-03-01" }, { "values.steps": "Add the steps" }],
    ["growth_steps", { steps: "A".repeat(801), when: "2027-03-01" }, { "values.steps": "Use 800 characters or fewer" }],
    ["growth_steps", { steps: "A step", when: "Mar 1" }, { "values.when": "Use a date" }],
    ["growth_steps", { steps: "A step", when: "2027-02-30" }, { "values.when": "Use a date" }],
    ["growth_steps", { steps: "A step" }, { "values.when": "Use a date" }],
    ["renewal_ready", { contact_id: 31 }, { values: expect.any(String) }],
    ["fee_agreement_ready", { when: "2027-03-01" }, { values: expect.any(String) }],
    ["documents_missing", { steps: "A step" }, { values: expect.any(String) }],
  ];
  for (const [template, values, fieldErrors] of refused) {
    expect(await approveClientMessage({ ...f2, template: template as never, values }), `${template} ${JSON.stringify(values)}`).toMatchObject({ ok: false, fieldErrors });
  }
  expect(fake.calls).toEqual([]);
});

test("the F-2 refusals are said in the database's words, the named ones by their pattern; anything else in general words", async () => {
  for (const words of ["This message is for business funding deals only.", "This email goes only on a won or lost deal.", "Only owners with 20% or more are asked.",
    "Pat has not agreed to emails about other funding. Call instead.", "María José has not agreed to emails about other funding. Call instead."]) {
    fake.fail("rpc.client_message_approve", failure("22023", words));
    expect(await approveClientMessage({ ...f2, template: "renewal_ready" }), words).toEqual({ ok: false, error: words });
  }
  for (const words of ["Pat has not agreed to emails about other funding.", "has not agreed to emails about other funding. Call instead.", "Pat\nhas not agreed to emails about other funding. Call instead."]) {
    fake.fail("rpc.client_message_approve", failure("22023", words));
    expect(await approveClientMessage({ ...f2, template: "renewal_ready" }), words).toEqual({ ok: false, error: "This message could not be approved. Reload the page and try again." });
  }
});

test("FN010 keeps its own words for the fee agreement and an owner's signature; every other template keeps the general FN010 words", async () => {
  const own: [string, string][] = [
    ["fee_agreement_ready", "No open link of this deal asks for the fee agreement. Press Ask Dana again."],
    ["owner_sign_ready", "No open link of this deal asks Luis to sign the application. Press Ask Luis again."],
    ["lenders_consent_ready", "No open link of this deal asks Dana to allow the lenders. Press Ask Dana again."], // F2-H
  ];
  for (const [template, words] of own) {
    fake.fail("rpc.client_message_approve", failure("FN010", words));
    expect(await approveClientMessage({ ...f2, template: template as never, values: template === "owner_sign_ready" ? { contact_id: 31 } : {} }), template).toEqual({ ok: false, error: words });
  }
  fake.fail("rpc.client_message_approve", failure("FN010", "No open link of this deal asks for the fee agreement. Press Ask Dana again."));
  expect(await approveClientMessage(input)).toEqual({ ok: false, error: CODE_MESSAGES.FN010 });
  fake.fail("rpc.client_message_approve", failure("FN010", "something else"));
  expect(await approveClientMessage({ ...f2, template: "fee_agreement_ready" })).toEqual({ ok: false, error: CODE_MESSAGES.FN010 });
});

test("M6: an offer email already waiting on the deal says so", async () => {
  for (const template of ["renewal_ready", "growth_steps"] as const) {
    fake.fail("rpc.client_message_approve", failure("23505"));
    const values = template === "growth_steps" ? { steps: "A step", when: "2027-03-01" } : {};
    expect(await approveClientMessage({ ...f2, template, values }), template).toEqual({ ok: false, error: "This email is already waiting to be sent." });
  }
});

// ---------------------------------------------------------------- Task F2-G (C568): the typed growth steps at approval

test("C568: the typed steps get the send's own checks at approval, so a refused line says why before anything is queued", async () => {
  const growth = (steps: string) => approveClientMessage({ ...f2, template: "growth_steps", values: { steps, when: "2027-03-01" } });
  const refused: [string, string][] = [
    // the claims check the send runs (messageProblems)
    ["Reaches 12 months in business on Mar 1, 2027\nour AI says you qualify", '"AI" names a tool. Client copy names only the business.'],
    ["We guarantee your approval", '"guarantee" promises a result. Remove it.'],
    // the content gate the send runs on a marketing email: these made the email a task in silence (REG_Z_TERM, REVENUE_PROMISE, CARD_NUMBER)
    ["Shows $25,000 a month in deposits · now $18,200", "Take out the payment terms, such as an amount a month or a number of payments: an email about other funding cannot carry them."],
    ["Make 12 payments on time", "Take out the payment terms, such as an amount a month or a number of payments: an email about other funding cannot carry them."],
    ["We will make you more revenue", "Take out the promise of results: an email about other funding cannot carry it."],
    ["Pay with card 4242 4242 4242 4242", "Take out the card or Social Security number: no email may carry one."],
    // the stored values hold at most 2,000 bytes: the steps at most 1,500 as stored (JSON, UTF-8: quotes, and each line break as \n),
    // whatever their length in characters
    ["€".repeat(500), "These steps are too long for one email. Shorten them or take one out."],
    [`a${"\n".repeat(750)}a`, "These steps are too long for one email. Shorten them or take one out."],
  ];
  for (const [steps, words] of refused) expect(await growth(steps), steps).toMatchObject({ ok: false, fieldErrors: { "values.steps": words } });
  expect(fake.calls).toEqual([]);
  // the generated lines, and 1,500 bytes exactly as stored, go through
  for (const steps of ["Monthly deposits of $25,000 or more · now $18,200\nPays down to 1 advance or none · now 2", `${"€".repeat(499)}a`]) {
    fake.reset();
    fake.ok("rpc.client_message_approve", 52);
    expect(await growth(steps), steps).toEqual({ ok: true, data: { id: 52 } });
  }
});

test("cancelClientMessages cancels what still waits, and says so when nothing did", async () => {
  fake.ok("rpc.client_message_cancel", 3);
  expect(await cancelClientMessages({ id: 41 })).toEqual({ ok: true, data: { cancelled: 3 } });
  expect(fake.one("rpc.client_message_cancel").payload).toEqual({ p_id: 41 });
  fake.ok("rpc.client_message_cancel", 0);
  expect(await cancelClientMessages({ id: 41 })).toEqual({ ok: false, error: "Nothing is waiting to go: these messages were already sent or cancelled." });
  fake.fail("rpc.client_message_cancel", failure("22023", "Only a message a person approved is cancelled here."));
  expect(await cancelClientMessages({ id: 41 })).toEqual({ ok: false, error: "Only a message a person approved is cancelled here." });
});
