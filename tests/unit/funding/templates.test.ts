import { expect, test, vi } from "vitest";
import { attempt } from "@/lib/actions/common";
import { claimProblems } from "@/lib/funding/claims";
import { CLIENT_TEMPLATES, LINK_COPY, messageProblems, queueClientMessage, renderTemplate, type TemplateKey } from "@/lib/funding/templates";
import { formatDateTime } from "@/lib/format";
import { FakeSupabase } from "../actions/fake-supabase";

test("every client template and every link string passes the claims check", () => {
  for (const t of Object.values(CLIENT_TEMPLATES)) expect([...claimProblems(t.subject), ...claimProblems(t.body)]).toEqual([]);
  for (const s of Object.values(LINK_COPY)) expect(claimProblems(s)).toEqual([]);
});

// Checking the raw template stands for checking the rendered one only if no value can join a template word.
test("every placeholder sits next to non-letters", () => {
  for (const t of Object.values(CLIENT_TEMPLATES)) for (const text of [t.subject, t.body]) expect(text).not.toMatch(/\p{L}\{|\}\p{L}/u);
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

test("every template has a content class the GHL texting rule allows", () =>
  expect(new Set(Object.values(CLIENT_TEMPLATES).map((t) => t.content_class))).toEqual(new Set(["document", "stip", "status", "appointment"])));

test("queueClientMessage adds one dated task titled with the subject, and needs no link", async () => {
  const fake = new FakeSupabase();
  const input = { client_id: 1, contact_id: 2, opportunity_id: 3, template: "documents_missing" as const, values: { missing: "3", total: "5" }, due_at: "2026-10-11T17:00:00Z", assignee_user_id: "user-1" };
  await queueClientMessage(fake.client() as never, input);
  expect(fake.one("tasks.insert").payload).toEqual({
    client_id: 1, contact_id: 2, opportunity_id: 3, title: "Send the client: Documents still missing: 3 of 5", due_at: "2026-10-11T17:00:00Z", assignee_user_id: "user-1",
  });
});

const stipInput = { client_id: 1, contact_id: null, opportunity_id: null, template: "stip_requested" as const, due_at: "2026-10-11T17:00:00Z", assignee_user_id: "user-1" };
// As an action runs it: attempt turns an ActionError into the action's failure result.
const asAction = (run: () => Promise<void>) => attempt(async () => (await run(), { ok: true as const, data: null }));

test("queueClientMessage refuses a missing subject placeholder or a staff-typed tool word before writing", async () => {
  const fake = new FakeSupabase();
  await expect(queueClientMessage(fake.client() as never, { ...stipInput, values: { business: "B" } })).rejects.toThrow("missing placeholder stip");
  expect(await asAction(() => queueClientMessage(fake.client() as never, { ...stipInput, values: { business: "B", stip: "Your ChatGPT summary" } }))).toEqual({
    ok: false,
    error: '"chatgpt" names a tool. Client copy names only the business.',
  });
  expect(fake.calls).toEqual([]);
});

test("queueClientMessage writes the task when the business is named Claude: names from records are never checked", async () => {
  const fake = new FakeSupabase();
  await queueClientMessage(fake.client() as never, { ...stipInput, values: { business: "Claude Capital", stip: "A voided check" } });
  expect(fake.one("tasks.insert").payload).toMatchObject({ title: "Send the client: Claude Capital needs one more item: A voided check" });
});

test("queueClientMessage turns a database error into the action's failure, logging code and message only", async () => {
  const fake = new FakeSupabase();
  fake.fail("tasks.insert", { code: "XX000", message: "boom" });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await asAction(() => queueClientMessage(fake.client() as never, { ...stipInput, values: { business: "B", stip: "A voided check" } }))).toEqual({
    ok: false,
    error: "Could not add the reminder task. Please try again.",
  });
  expect(log).toHaveBeenCalledWith("could not add the reminder task", { code: "XX000", message: "boom" });
  log.mockRestore();
});
