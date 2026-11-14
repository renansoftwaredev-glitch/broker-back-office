// Grant intelligence Task 9 (spec §9.1; ruling T9-b): the grant workspace actions. The grant desk on the plan and an owner or admin first, a
// new company and contact through the house actions, then grant_workspace_create; every database refusal in the house words, never its text.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { archiveWorkspace, createGrantWorkspace, setPrimaryContact, setWorkspaceStaff, unarchiveWorkspace } from "@/lib/actions/grant-workspaces";
import { failure, fake } from "./fake-supabase";

const S1 = "44444444-4444-4444-4444-444444444444";
const newCompany = { name: " Test Co (synthetic) ", contact: { first_name: "Ada", last_name: "Example", email: "ada@example.com", phone: "" } };

beforeEach(() => {
  fake.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("clients.select", { agency_id: 1 });
  fake.ok("agency_members.select", { role: "owner" });
  fake.ok("grant_workspaces.select", { client_id: 7 });
  fake.ok("rpc.grant_workspace_create", 31);
  fake.ok("client_assignments.select", [{ user_id: S1 }]);
});

test("an existing company: its workspace with the primary contact and staff chosen", async () => {
  expect(await createGrantWorkspace({ client_id: 7, company: { id: 4 }, primary_contact_id: 9, staff: [S1] })).toEqual({ ok: true, data: { workspace_id: 31 } });
  expect(fake.one("rpc.grant_workspace_create").payload).toEqual({ p_client_id: 7, p_company_id: 4, p_primary_contact_id: 9, p_staff: [S1] });
  expect(fake.all("companies.insert")).toHaveLength(0);
  // no primary contact: the argument is left out (its default is none)
  await createGrantWorkspace({ client_id: 7, company: { id: 4 }, staff: [] });
  expect(fake.all("rpc.grant_workspace_create")[1]!.payload).toEqual({ p_client_id: 7, p_company_id: 4, p_staff: [] });
});

test("a new company: the company, then its contact as the primary contact, then the workspace", async () => {
  fake.ok("companies.insert", [{ id: 40 }]);
  fake.ok("contacts.insert", [{ id: 90 }]);
  expect(await createGrantWorkspace({ client_id: 7, company: newCompany, staff: [S1] })).toEqual({ ok: true, data: { workspace_id: 31 } });
  expect(fake.one("companies.insert").payload).toMatchObject({ client_id: 7, name: "Test Co (synthetic)" });
  expect(fake.one("contacts.insert").payload).toMatchObject({ client_id: 7, company_id: 40, first_name: "Ada", last_name: "Example", email: "ada@example.com", phone: null });
  expect(fake.one("rpc.grant_workspace_create").payload).toEqual({ p_client_id: 7, p_company_id: 40, p_primary_contact_id: 90, p_staff: [S1] });
});

test("the form's fields are checked before anything is written, with the field names the form uses", async () => {
  const refused = (await createGrantWorkspace({ client_id: 7, company: { name: " ", contact: { first_name: "", last_name: "", email: "nope" } }, staff: ["x"] })) as { fieldErrors?: object };
  expect(refused.fieldErrors).toEqual({
    "company.name": "Enter the company's name",
    "company.contact.first_name": "Enter the contact's first name",
    "company.contact.last_name": "Enter the contact's last name",
    "company.contact.email": "Email not valid",
    "staff.0": "Not a team member",
  });
  expect(((await createGrantWorkspace({ client_id: 7, company: { id: 0 }, staff: [] })) as { fieldErrors?: object }).fieldErrors).toEqual({ "company.id": "Choose a company" });
  expect(fake.calls.filter((c) => c.key !== "rpc.client_entitlements").map((c) => c.key)).toEqual([]);
});

test("staff are refused before a company is made", async () => {
  fake.ok("agency_members.select", { role: "staff" });
  expect(await createGrantWorkspace({ client_id: 7, company: newCompany, staff: [] })).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(fake.all("companies.insert")).toHaveLength(0);
});

test("without the grant desk on the plan, nothing happens", async () => {
  fake.ok("rpc.client_entitlements", [{ client_id: 7, all_modules: false, modules: [], usage: {} }]);
  expect(await createGrantWorkspace({ client_id: 7, company: { id: 4 }, staff: [] })).toEqual({ ok: false, error: CODE_MESSAGES.PL001 });
  expect(fake.all("rpc.grant_workspace_create")).toHaveLength(0);
});

test("a contact that is refused takes its new company away again, and a same-person match links to that contact", async () => {
  fake.ok("companies.insert", [{ id: 40 }]);
  fake.ok("contacts.select", [{ id: 12, first_name: "Ada", last_name: "Example", email: "ada@example.com", phone: null }]);
  const result = await createGrantWorkspace({ client_id: 7, company: newCompany, staff: [] });
  expect(result).toEqual({
    ok: false,
    error: "A contact with this email or phone is already in the CRM. Open their contact, give them this company, then start the grant workspace from its Grants card.",
    duplicate: 12,
  });
  expect(fake.one("companies.delete").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "id", 40]]));
  expect(fake.all("rpc.grant_workspace_create")).toHaveLength(0);
});

test("the database's refusals of a new workspace come back in words, never its own text", async () => {
  const cases: [string, string][] = [
    ["23505", "This company already has a grant workspace. Open it from Grant customers."],
    ["23503", "Choose a company of this client, and a primary contact who works at it."],
    ["GR004", CODE_MESSAGES.GR004!],
    ["GR005", CODE_MESSAGES.GR005!],
    ["42501", "You do not have access to this client. Sign in again with MFA and retry."],
    ["XX000", "Could not start the grant workspace. Please try again."],
  ];
  for (const [code, words] of cases) {
    fake.fail("rpc.grant_workspace_create", failure(code));
    const result = await createGrantWorkspace({ client_id: 7, company: { id: 4 }, staff: [] });
    expect(result, code).toEqual({ ok: false, error: words });
    expect(JSON.stringify(result)).not.toContain("raw database text");
  }
  expect(CODE_MESSAGES.GR005).toBe("This person is not assigned to this client account.");
});

test("staff, primary contact, archive and restore: the workspace's own client is checked for the grant desk, then the function runs", async () => {
  expect(await setWorkspaceStaff({ workspace_id: 31, staff: [S1, S1] })).toEqual({ ok: true, data: { workspace_id: 31 } });
  expect(fake.one("rpc.grant_workspace_staff_set").payload).toEqual({ p_workspace_id: 31, p_staff: [S1] });
  expect(await setPrimaryContact({ workspace_id: 31, contact_id: 9 })).toEqual({ ok: true, data: { workspace_id: 31 } });
  expect(await setPrimaryContact({ workspace_id: 31, contact_id: null })).toEqual({ ok: true, data: { workspace_id: 31 } });
  expect(fake.all("rpc.grant_workspace_contact_set").map((c) => c.payload)).toEqual([{ p_workspace_id: 31, p_contact_id: 9 }, { p_workspace_id: 31 }]);
  expect(await archiveWorkspace({ workspace_id: 31 })).toEqual({ ok: true, data: { workspace_id: 31 } });
  expect(fake.one("rpc.grant_workspace_archive").payload).toEqual({ p_workspace_id: 31 });
  expect(await unarchiveWorkspace({ workspace_id: 31 })).toEqual({ ok: true, data: { workspace_id: 31 } });
  expect(fake.one("rpc.grant_workspace_unarchive").payload).toEqual({ p_workspace_id: 31 });
  expect(fake.all("grant_workspaces.select")[0]!.filters).toContainEqual(["eq", "id", 31]);
});

test("a workspace the caller does not reach reads as not found, before any function runs", async () => {
  fake.ok("grant_workspaces.select", null);
  for (const run of [() => setWorkspaceStaff({ workspace_id: 31, staff: [] }), () => archiveWorkspace({ workspace_id: 31 }), () => unarchiveWorkspace({ workspace_id: 31 }), () => setPrimaryContact({ workspace_id: 31, contact_id: null })]) {
    expect(await run()).toEqual({ ok: false, error: "This grant workspace was not found. Open Grant customers again." });
  }
  expect(fake.calls.filter((c) => c.key.startsWith("rpc.grant_workspace_"))).toHaveLength(0);
});

test("an archived workspace, a contact of another company and the codes come back in words", async () => {
  const archived = "This grant workspace is archived. Restore it to change it.";
  fake.fail("rpc.grant_workspace_staff_set", failure("22023"));
  expect(await setWorkspaceStaff({ workspace_id: 31, staff: [] })).toEqual({ ok: false, error: archived });
  fake.fail("rpc.grant_workspace_staff_set", failure("GR005"));
  expect(await setWorkspaceStaff({ workspace_id: 31, staff: [S1] })).toEqual({ ok: false, error: CODE_MESSAGES.GR005 });
  fake.fail("rpc.grant_workspace_contact_set", failure("22023"));
  expect(await setPrimaryContact({ workspace_id: 31, contact_id: 9 })).toEqual({ ok: false, error: archived });
  fake.fail("rpc.grant_workspace_contact_set", failure("23503"));
  expect(await setPrimaryContact({ workspace_id: 31, contact_id: 9 })).toEqual({ ok: false, error: "Choose a contact who works at this company." });
  for (const name of ["grant_workspace_archive", "grant_workspace_unarchive"]) fake.fail(`rpc.${name}`, failure("GR004"));
  expect(await archiveWorkspace({ workspace_id: 31 })).toEqual({ ok: false, error: CODE_MESSAGES.GR004 });
  expect(await unarchiveWorkspace({ workspace_id: 31 })).toEqual({ ok: false, error: CODE_MESSAGES.GR004 });
});

// Fix round 1 (ruling T9-g)

test("M2: staff not assigned to the client are refused before a company is made", async () => {
  fake.ok("client_assignments.select", []);
  expect(await createGrantWorkspace({ client_id: 7, company: newCompany, staff: [S1] })).toEqual({ ok: false, error: CODE_MESSAGES.GR005 });
  expect(fake.one("client_assignments.select").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["in", "user_id", [S1]]]));
  expect(fake.all("companies.insert")).toHaveLength(0);
  expect(fake.all("rpc.grant_workspace_create")).toHaveLength(0);
});

test("M2: a coded refusal of the new workspace takes the new contact, then the new company, away again", async () => {
  fake.ok("companies.insert", [{ id: 40 }]);
  fake.ok("contacts.insert", [{ id: 90 }]);
  fake.fail("rpc.grant_workspace_create", failure("GR005"));
  expect(await createGrantWorkspace({ client_id: 7, company: newCompany, staff: [S1] })).toEqual({ ok: false, error: CODE_MESSAGES.GR005 });
  const writes = fake.calls.filter((c) => c.key.endsWith(".delete")).map((c) => [c.key, c.filters]);
  expect(writes).toEqual([
    ["contacts.delete", [["eq", "client_id", 7], ["eq", "id", 90]]],
    ["companies.delete", [["eq", "client_id", 7], ["eq", "id", 40]]],
  ]);
});

test("M2: an answer with no code (the call may have gone through) removes nothing, and an existing company is never removed", async () => {
  fake.ok("companies.insert", [{ id: 40 }]);
  fake.ok("contacts.insert", [{ id: 90 }]);
  fake.fail("rpc.grant_workspace_create", failure(""));
  expect(await createGrantWorkspace({ client_id: 7, company: newCompany, staff: [] })).toMatchObject({ ok: false });
  fake.fail("rpc.grant_workspace_create", failure("GR005"));
  await createGrantWorkspace({ client_id: 7, company: { id: 4 }, staff: [] });
  expect(fake.calls.filter((c) => c.key.endsWith(".delete"))).toHaveLength(0);
});

test("M4: staff, contact, archive and restore check for an owner or admin before any function runs", async () => {
  fake.ok("agency_members.select", { role: "staff" });
  for (const run of [() => setWorkspaceStaff({ workspace_id: 31, staff: [] }), () => setPrimaryContact({ workspace_id: 31, contact_id: null }), () => archiveWorkspace({ workspace_id: 31 }), () => unarchiveWorkspace({ workspace_id: 31 })]) {
    expect(await run()).toEqual({ ok: false, error: "Only owners and admins can do this." });
  }
  expect(fake.calls.filter((c) => c.key.startsWith("rpc.grant_workspace_"))).toHaveLength(0);
  expect(fake.all("clients.select")[0]!.filters).toContainEqual(["eq", "id", 7]); // the workspace's own client
});

test("the client's own required company and contact fields are asked, and refused on the form's own field names", async () => {
  fake.ok("field_definitions.select", [{ key: "region", type: "text", required: true }]);
  fake.ok("companies.insert", [{ id: 40 }]);
  fake.ok("contacts.insert", [{ id: 90 }]);
  const refused = (await createGrantWorkspace({ client_id: 7, company: newCompany, staff: [] })) as { fieldErrors?: object };
  expect(refused.fieldErrors).toEqual({ "company.custom.region": "Required" });
  expect(fake.all("companies.insert")).toHaveLength(0);
  const filled = { name: "Test Co (synthetic)", custom: { region: "West" }, contact: { ...newCompany.contact, custom: { region: "North" } } };
  expect(await createGrantWorkspace({ client_id: 7, company: filled, staff: [] })).toEqual({ ok: true, data: { workspace_id: 31 } });
  expect(fake.one("companies.insert").payload).toMatchObject({ custom: { region: "West" } });
  expect(fake.one("contacts.insert").payload).toMatchObject({ custom: { region: "North" } });
});
