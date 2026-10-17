// "Export conversation (CSV)" end to end against the local Supabase (Task R4a-3; GHL-PARITY E17): the route reads the conversation with the
// member's own session (row-level security), writes the texts, emails, calls and internal notes oldest first with the date and time in the
// client's zone, who sent each, and the bodies as stored (masked); every cell that would start a formula gets a leading '. It records
// conversation.exported with the conversation id and the row count only. A conversation the member does not reach is the same 404 as one
// that does not exist, and another origin is refused; neither records anything. The newest 10,000 entries at most, said on the last line.
import { afterAll, beforeAll, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { POST } from "@/app/(app)/clients/[clientId]/conversations/export/route";
import type { Database } from "@/lib/database.types";
import { Fixture, localAdmin, type Member, ok } from "./db";

const admin = localAdmin();
let fx: Fixture;
let owner: Member;
let outsider: Member;
let clientId = 0;
let conversationId = 0;
let contactId = 0;

const exportOf = (id: number | string, { client = clientId, origin = "http://localhost" }: { client?: number; origin?: string | null } = {}) => {
  const form = new FormData();
  form.set("c", String(id));
  return POST(
    new Request(`http://localhost/clients/${client}/conversations/export`, { method: "POST", body: form, headers: origin ? { origin } : {} }),
    { params: Promise.resolve({ clientId: String(client) }) },
  );
};
const audits = async () =>
  ok(await admin.from("audit_log").select("action, object_type, object_id, before, after, actor_user_id").eq("client_id", clientId).eq("action", "conversation.exported").order("id"), "read the audit log");
const parse = (csv: string) => csv.trimEnd().split("\r\n");

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Export Co", timezone: "America/Chicago" }).select("id").single(), "make a client").id;
  owner = await fx.owner();
  const other = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Other Co" }).select("id").single(), "make another client").id;
  outsider = await fx.member("staff", [other]);
  contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ann", last_name: "Ames", phone: "+13125550111", email: "ann@example.com" }).select("id").single(), "add Ann").id;
  const msg = (fields: Omit<Database["public"]["Tables"]["messages"]["Insert"], "client_id" | "contact_id">) => ({ client_id: clientId, contact_id: contactId, provider: "twilio", ...fields });
  ok(
    await admin
      .from("messages")
      .insert([
        msg({ channel: "sms", direction: "in", status: "received", body: '=HYPERLINK("http://evil.example")', created_at: "2026-10-01T15:00:00Z", client_number: "+13125550100" }),
        msg({ channel: "sms", direction: "in", status: "received", body: "My SSN is 123-45-6789", created_at: "2026-10-01T15:01:00Z" }),
        msg({ channel: "email", direction: "out", status: "sent", provider: "resend", purpose: "transactional", subject: "+Your quote", body: "Here it is, Ann", sent_by: owner.id, created_at: "2026-10-01T16:00:00Z" }),
      ])
      .select("id"),
    "store the messages",
  );
  ok(
    await admin.from("calls").insert({ client_id: clientId, contact_id: contactId, provider: "twilio", provider_call_id: `CAexport${clientId}`, direction: "in", answered: false, created_at: "2026-10-01T17:00:00Z" }).select("id"),
    "record a missed call",
  );
  conversationId = ok(await admin.from("conversations").select("id").eq("contact_id", contactId).single(), "find the conversation").id;
  session.client = owner.client;
  ok(await owner.client.rpc("conversation_note_add", { p_conversation_id: conversationId, p_body: "-1 for the quote, call back" }), "add a note");
});

afterAll(async () => {
  await fx.cleanup();
});

test("an export has the columns, the client's zone, who sent each, the notes, the injection guard, and records the audit", async () => {
  session.client = owner.client;
  const response = await exportOf(conversationId);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const disposition = response.headers.get("content-disposition")!;
  expect(disposition).toMatch(/^attachment; filename="conversation-\d{4}-\d{2}-\d{2}\.csv"$/);
  expect(disposition).not.toContain(String(conversationId)); // never an id or a name in what names the file
  expect(disposition).not.toMatch(/ann/i);
  const lines = parse(await response.text());
  expect(lines[0]).toBe("Date and time (Chicago time),Direction,Channel,From,To,Status,Subject,Text,Who sent it");
  expect(lines[1]).toBe(`2026-10-01 10:00,Incoming,Text,(312) 555-0111,(312) 555-0100,Received,,"'=HYPERLINK(""http://evil.example"")",Ann Ames`);
  expect(lines[2]).toBe("2026-10-01 10:01,Incoming,Text,(312) 555-0111,Export Co,Received,,My SSN is [number removed],Ann Ames");
  expect(lines[3]).toMatch(/^2026-10-01 11:00,Outgoing,Email,Export Co,ann@example\.com,Sent,'\+Your quote,"Here it is, Ann",member-owner-/);
  expect(lines[4]).toBe("2026-10-01 12:00,Incoming,Call,(312) 555-0111,Export Co,Not answered,,Missed call,Ann Ames");
  expect(lines[5]).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2},Internal note,Note,member-owner-[^,]+,,Internal note,,"'-1 for the quote, call back",member-owner-/);
  expect(lines).toHaveLength(6);
  expect(await audits()).toEqual([{ action: "conversation.exported", object_type: "conversation", object_id: String(conversationId), before: null, after: { rows: 5 }, actor_user_id: owner.id }]);
});

test("a conversation the member does not reach is the same 404 as an unknown one, and another origin is refused; neither is recorded", async () => {
  const before = (await audits()).length;
  session.client = outsider.client;
  const theirs = await exportOf(conversationId);
  session.client = owner.client;
  const unknown = await exportOf(2_000_000_000);
  expect([theirs.status, await theirs.text()]).toEqual([404, "Not found."]);
  expect([unknown.status, await unknown.text()]).toEqual([404, "Not found."]);
  expect((await exportOf("abc")).status).toBe(404);
  expect((await exportOf(conversationId, { origin: "https://evil.example" })).status).toBe(403);
  expect((await exportOf(conversationId, { origin: null })).status).toBe(403);
  expect((await audits()).length).toBe(before);
});

test("at most the newest 10,000 entries, and the last line says so", async () => {
  // 10,000 answered calls (a text's masking makes 10,000 texts take about 38 s to store; a call is quicker and counts the same)
  const second = (g: number) => new Date(Date.parse("2026-10-02T00:00:00Z") + g * 1000).toISOString();
  for (let from = 1; from <= 10_000; from += 2_000) {
    const calls = Array.from({ length: 2_000 }, (_, i) => from + i).map((g) => ({
      client_id: clientId, contact_id: contactId, provider: "twilio", provider_call_id: `CAbulk${clientId}-${g}`, direction: "in", answered: true, duration_seconds: g, created_at: second(g),
    }));
    ok(await admin.from("calls").insert(calls).select("id").limit(1), "record 2,000 calls");
  }
  session.client = owner.client;
  const response = await exportOf(conversationId);
  expect(response.status).toBe(200);
  const lines = parse(await response.text());
  expect(lines).toHaveLength(1 + 10_000 + 1);
  // the three first messages, the missed call and the first of these calls (1 sec) are the oldest five of 10,005: left out
  expect(lines[1]).toBe("2026-10-01 19:00,Incoming,Call,(312) 555-0111,Export Co,Answered,,\"Call, 2 sec\",Ann Ames");
  expect(lines.at(-2)).toMatch(/,Internal note,Note,/);
  expect(lines.at(-1)).toBe('"This export stopped at the newest 10,000 entries. Older ones are not in it."'); // quoted: it holds a comma
  expect((await audits()).at(-1)?.after).toEqual({ rows: 10_000 });
}, 60_000);
