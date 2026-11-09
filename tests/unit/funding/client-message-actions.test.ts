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
    "This deal is closed: nothing more goes to the client.", "The client already sent everything this message asks for."]) {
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

test("cancelClientMessages cancels what still waits, and says so when nothing did", async () => {
  fake.ok("rpc.client_message_cancel", 3);
  expect(await cancelClientMessages({ id: 41 })).toEqual({ ok: true, data: { cancelled: 3 } });
  expect(fake.one("rpc.client_message_cancel").payload).toEqual({ p_id: 41 });
  fake.ok("rpc.client_message_cancel", 0);
  expect(await cancelClientMessages({ id: 41 })).toEqual({ ok: false, error: "Nothing is waiting to go: these messages were already sent or cancelled." });
  fake.fail("rpc.client_message_cancel", failure("22023", "Only a message a person approved is cancelled here."));
  expect(await cancelClientMessages({ id: 41 })).toEqual({ ok: false, error: "Only a message a person approved is cancelled here." });
});
