// Notes through the inbox's actions against the local Supabase (Task R4a-3 fix round 1, review M-2): words that fit 5,000 characters as
// typed but not once their SSNs or card numbers are masked are refused under the note's box with plain words (CV009), never as the
// table's raw check failure; a note that fits is saved and stored masked.
import { afterAll, beforeAll, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined })); // the page refresh; no page here
// the real team, unless a test hands one of its own (C142 j: more people than a note may mention)
const team = vi.hoisted(() => ({ fake: null as { userId: string; email: string }[] | null }));
vi.mock("@/lib/data/team", async (real) => {
  const actual = await real<typeof import("@/lib/data/team")>();
  return { ...actual, getClientTeam: async (clientId: number) => team.fake ?? actual.getClientTeam(clientId) };
});

import { CODE_MESSAGES } from "@/lib/actions/common";
import { addConversationNote, editConversationNote } from "@/lib/actions/conversations";
import { Fixture, localAdmin, type Member, ok } from "./db";

const admin = localAdmin();
let fx: Fixture;
let owner: Member;
let conversationId = 0;

beforeAll(async () => {
  fx = await Fixture.create(admin);
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Notes Co" }).select("id").single(), "make a client").id;
  owner = await fx.owner();
  const contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ann", phone: "+13125550111" }).select("id").single(), "add Ann").id;
  ok(await admin.from("messages").insert({ client_id: clientId, contact_id: contactId, channel: "sms", direction: "in", status: "received", provider: "twilio", body: "Hello" }).select("id"), "her text");
  conversationId = ok(await admin.from("conversations").select("id").eq("contact_id", contactId).single(), "find the conversation").id;
  session.client = owner.client;
});

afterAll(async () => {
  await fx.cleanup();
});

const tooLongOnceMasked = "SSN 123-45-6789 ".repeat(312); // 4,992 characters typed; 6,552 once each SSN reads "[number removed]"

test("a note that only masking makes too long is refused under its box with plain words", async () => {
  expect(tooLongOnceMasked.length).toBeLessThanOrEqual(5000);
  expect(await addConversationNote({ conversationId, body: tooLongOnceMasked })).toEqual({ ok: false, error: expect.any(String), fieldErrors: { body: CODE_MESSAGES.CV009 } });
  expect(CODE_MESSAGES.CV009).toBe("This note is too long once private numbers are hidden. Shorten it.");
  const { count } = await admin.from("conversation_notes").select("id", { count: "exact", head: true }).eq("conversation_id", conversationId);
  expect(count).toBe(0);
});

test("a note that fits is saved masked, and an edit that masking makes too long is refused the same way", async () => {
  const added = await addConversationNote({ conversationId, body: "Her SSN is 123-45-6789, call after 3" });
  expect(added).toMatchObject({ ok: true });
  const id = (added as { data: { id: number } }).data.id;
  expect(ok(await admin.from("conversation_notes").select("body").eq("id", id).single(), "read the note").body).toBe("Her SSN is [number removed], call after 3");
  expect(await editConversationNote({ id, body: tooLongOnceMasked })).toEqual({ ok: false, error: expect.any(String), fieldErrors: { body: CODE_MESSAGES.CV009 } });
});

// C142 (j), Task R4a-3 review N-2: more than 50 mentions is said as such, never as "in 5,000 characters or fewer"
test("a note that mentions more than 50 people is refused under its box with words that say so", async () => {
  team.fake = Array.from({ length: 51 }, (_, i) => ({ userId: crypto.randomUUID(), email: `p${i}@example.test` }));
  try {
    const body = team.fake.map((m) => `@${m.email}`).join(" ");
    expect(await addConversationNote({ conversationId, body })).toEqual({ ok: false, error: expect.any(String), fieldErrors: { body: "Mention 50 people or fewer in one note" } });
  } finally {
    team.fake = null;
  }
});
