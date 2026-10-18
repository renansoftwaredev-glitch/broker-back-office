import { beforeEach, expect, test } from "vitest";
import type { Supabase } from "@/lib/actions/common";
import { PAGE_SIZE, readComposer, readInbox } from "@/lib/conversations/inbox";
import { readFilters } from "@/lib/conversations/words";
import { fake } from "../actions/fake-supabase";

// Task R4a-1 pre-review: Load more shows only when another conversation follows. The list asks for one row more than a page and shows a
// page; at exactly 50 there is no Load more.
const rows = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: n - i, contact_id: 100 + i, last_at: new Date(Date.UTC(2026, 9, 16, 12, 0, 0) - i * 60_000).toISOString(), last_direction: "in", last_channel: "sms",
    preview: `Text ${i}`, unread: 0, last_inbound_at: null, archived_at: null, first_name: `P${i}`, last_name: null, phone: null, email: null,
    owner_user_id: null, tags: [], starred: false,
  }));
const read = () => readInbox(fake.client() as unknown as Supabase, 7, readFilters({}), { timeZone: "America/Chicago", now: new Date("2026-10-16T22:00:00Z") });

beforeEach(() => fake.reset());

test("asks for one row more than a page", async () => {
  fake.ok("rpc.conversation_list", rows(3));
  await read();
  expect(fake.one("rpc.conversation_list").payload).toMatchObject({ p_client: 7, p_tab: "all", p_limit: PAGE_SIZE + 1 });
});
test("exactly 50: the page, and no more", async () => {
  fake.ok("rpc.conversation_list", rows(50));
  const page = await read();
  expect(page.rows).toHaveLength(50);
  expect(page.more).toBe(false);
});
test("51: the first 50, and more", async () => {
  fake.ok("rpc.conversation_list", rows(51));
  const page = await read();
  expect(page.rows).toHaveLength(50);
  expect(page.rows.at(-1)!.preview).toBe("Text 49");
  expect(page.more).toBe(true);
});
test("fewer than a page: no more", async () => {
  fake.ok("rpc.conversation_list", rows(12));
  expect((await read()).more).toBe(false);
});

// Task C158 (C156): when the STOP in force cannot be read (the contact or its client deleted while the page renders: 42501 from
// contact_texts_stopped), the composer is never told the contact may be texted: the read fails and the page shows its error.
test("a STOP that cannot be read fails the composer's read, never 'not stopped'", async () => {
  fake.ok("phone_numbers.select", [{ e164: "+13125550100" }]);
  fake.ok("snippets.select", []);
  fake.ok("contact_dnd.select", []);
  fake.fail("rpc.contact_texts_stopped", { code: "42501" });
  await expect(readComposer(fake.client() as unknown as Supabase, 7, 70, null)).rejects.toThrow("Could not load the STOP in force.");
  fake.ok("rpc.contact_texts_stopped", []);
  expect((await readComposer(fake.client() as unknown as Supabase, 7, 70, null)).stopped).toBe(false);
  fake.ok("rpc.contact_texts_stopped", [{ source: "sms_stop", stopped_at: "2026-10-18T00:00:00Z" }]);
  expect((await readComposer(fake.client() as unknown as Supabase, 7, 70, null)).stopped).toBe(true);
});
