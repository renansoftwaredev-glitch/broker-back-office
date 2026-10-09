import { expect, test, vi } from "vitest";
import { claimProblems } from "@/lib/funding/claims";
import { CLIENT_TEMPLATES, LINK_COPY, queueClientMessage, renderTemplate } from "@/lib/funding/templates";
import { FakeSupabase } from "../actions/fake-supabase";

test("every client template and every link string passes the claims check", () => {
  for (const t of Object.values(CLIENT_TEMPLATES)) expect([...claimProblems(t.subject), ...claimProblems(t.body)]).toEqual([]);
  for (const s of Object.values(LINK_COPY)) expect(claimProblems(s)).toEqual([]);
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

test("queueClientMessage refuses a missing subject placeholder before writing, and fails on a database error", async () => {
  const fake = new FakeSupabase();
  const input = { client_id: 1, contact_id: null, opportunity_id: null, template: "stip_requested" as const, values: { business: "B" }, due_at: "2026-10-11T17:00:00Z", assignee_user_id: "user-1" };
  await expect(queueClientMessage(fake.client() as never, input)).rejects.toThrow("missing placeholder stip");
  expect(fake.calls).toEqual([]);
  fake.fail("tasks.insert", { code: "XX000", message: "boom" });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(queueClientMessage(fake.client() as never, { ...input, values: { business: "B", stip: "A voided check" } })).rejects.toThrow("Could not add the reminder task.");
  expect(log).toHaveBeenCalledWith("could not add the reminder task", { code: "XX000", message: "boom" });
  log.mockRestore();
});
