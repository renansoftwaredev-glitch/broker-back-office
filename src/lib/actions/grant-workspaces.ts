"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireModule } from "@/lib/plans/entitlements";
import { isRecord } from "@/lib/record";
import { attempt, begin, dbFailure, email, fail, phone, recordId, requireClientAdmin, requiredText, type Supabase } from "./common";
import { createCompany } from "./companies";
import { createContact } from "./contacts";
import type { ActionResult } from "./result";

// Grant intelligence Task 9 (spec §9.1, §8): grant customers. The database decides (grant_workspace_*: 42501, GR004, GR005, 22023 when archived,
// 23503, 23505); these check the grant desk is on the plan and turn each refusal into the house words (ruling T9-b), never the database's text.

const staffList = z.array(z.guid({ error: "Not a team member" })).max(100, "Choose 100 people or fewer").transform((ids) => [...new Set(ids)]);
const existingSchema = z.object({
  client_id: recordId(),
  company: z.object({ id: recordId("Choose a company") }),
  primary_contact_id: recordId("Choose a contact").optional(),
  staff: staffList,
});
const newSchema = z.object({
  client_id: recordId(),
  company: z.object({
    name: requiredText("Enter the company's name"),
    contact: z.object({
      first_name: requiredText("Enter the contact's first name", 100),
      last_name: requiredText("Enter the contact's last name", 100),
      email,
      phone,
    }),
  }),
  staff: staffList,
});

export type CreateWorkspaceInput = z.input<typeof existingSchema> | z.input<typeof newSchema>;

const ARCHIVED = "This grant workspace is archived. Restore it to change it.";
const NOT_FOUND = "This grant workspace was not found. Open Grant customers again.";

// A house action's failure with its field errors under the form's names (company.name, company.contact.first_name).
const under = (result: Extract<ActionResult<unknown>, { ok: false }>, prefix: string) => ({
  ...result,
  ...(result.fieldErrors && { fieldErrors: Object.fromEntries(Object.entries(result.fieldErrors).map(([key, words]) => [prefix + key, words])) }),
});

// Starts a company's grant workspace (owners and admins): an existing company of the client, or a new company and its contact made
// through createCompany and createContact (the contact is then the primary contact). Each assigned staff member is told by the database.
export async function createGrantWorkspace(input: CreateWorkspaceInput): Promise<ActionResult<{ workspace_id: number }>> {
  return attempt(async () => {
    const existing = isRecord(input) && isRecord(input.company) && "id" in input.company;
    const { data, supabase, userId } = await begin(existing ? existingSchema : newSchema, input);
    await requireModule(data.client_id, "grant_desk");
    await requireClientAdmin(supabase, userId, data.client_id); // before a company is made, so staff never leave one behind
    let companyId: number;
    let contactId: number | undefined;
    if ("id" in data.company) {
      companyId = data.company.id;
      contactId = "primary_contact_id" in data ? data.primary_contact_id : undefined;
    } else {
      const company = await createCompany({ client_id: data.client_id, name: data.company.name });
      if (!company.ok) return under(company, "company.");
      const contact = await createContact({ client_id: data.client_id, company_id: company.data.id, ...data.company.contact });
      if (!contact.ok) {
        // the new company goes again, so a second try does not make a second one
        const { error } = await supabase.from("companies").delete().eq("client_id", data.client_id).eq("id", company.data.id);
        if (error) console.error("could not remove the new company", { code: error.code });
        if (contact.duplicate !== undefined) {
          return {
            ok: false,
            error: "A contact with this email or phone is already in the CRM. Open their contact, give them this company, then start the grant workspace from its Grants card.",
            duplicate: contact.duplicate,
          };
        }
        return under(contact, "company.contact.");
      }
      companyId = company.data.id;
      contactId = contact.data.id;
    }
    const { data: workspaceId, error } = await supabase.rpc("grant_workspace_create", {
      p_client_id: data.client_id,
      p_company_id: companyId,
      ...(contactId !== undefined && { p_primary_contact_id: contactId }),
      p_staff: data.staff,
    });
    if (error?.code === "23505") throw fail("This company already has a grant workspace. Open it from Grant customers.");
    if (error?.code === "23503") throw fail("Choose a company of this client, and a primary contact who works at it.");
    if (error) throw dbFailure(error, "start the grant workspace");
    return { ok: true, data: { workspace_id: workspaceId } };
  });
}

// The workspace's own client, read through row-level security, must have the grant desk on its plan.
async function workspaceClient(supabase: Supabase, workspaceId: number): Promise<void> {
  const { data, error } = await supabase.from("grant_workspaces").select("client_id").eq("id", workspaceId).maybeSingle();
  if (error) throw dbFailure(error, "read the grant workspace");
  if (!data) throw fail(NOT_FOUND);
  await requireModule(data.client_id, "grant_desk");
}

const workspaceOnly = z.object({ workspace_id: recordId() });
const staffSchema = z.object({ workspace_id: recordId(), staff: staffList });
const contactSchema = z.object({ workspace_id: recordId(), contact_id: recordId("Choose a contact").nullable() });

// Makes `staff` the workspace's whole staff list (owners and admins); each person added is told.
export async function setWorkspaceStaff(input: z.input<typeof staffSchema>): Promise<ActionResult<{ workspace_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(staffSchema, input);
    await workspaceClient(supabase, data.workspace_id);
    const { error } = await supabase.rpc("grant_workspace_staff_set", { p_workspace_id: data.workspace_id, p_staff: data.staff });
    if (error?.code === "22023") throw fail(ARCHIVED);
    if (error) throw dbFailure(error, "change who works on the grant workspace");
    refresh();
    return { ok: true, data: { workspace_id: data.workspace_id } };
  });
}

// The person tasks for this customer go to (null: none), a contact of the workspace's company (owners and admins).
export async function setPrimaryContact(input: z.input<typeof contactSchema>): Promise<ActionResult<{ workspace_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(contactSchema, input);
    await workspaceClient(supabase, data.workspace_id);
    const { error } = await supabase.rpc("grant_workspace_contact_set", {
      p_workspace_id: data.workspace_id,
      ...(data.contact_id !== null && { p_contact_id: data.contact_id }), // left out: none (the function's default)
    });
    if (error?.code === "22023") throw fail(ARCHIVED);
    if (error?.code === "23503") throw fail("Choose a contact who works at this company.");
    if (error) throw dbFailure(error, "change the primary contact");
    refresh();
    return { ok: true, data: { workspace_id: data.workspace_id } };
  });
}

export async function archiveWorkspace(input: z.input<typeof workspaceOnly>): Promise<ActionResult<{ workspace_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(workspaceOnly, input);
    await workspaceClient(supabase, data.workspace_id);
    const { error } = await supabase.rpc("grant_workspace_archive", { p_workspace_id: data.workspace_id });
    if (error) throw dbFailure(error, "archive the grant workspace");
    refresh();
    return { ok: true, data: { workspace_id: data.workspace_id } };
  });
}

export async function unarchiveWorkspace(input: z.input<typeof workspaceOnly>): Promise<ActionResult<{ workspace_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(workspaceOnly, input);
    await workspaceClient(supabase, data.workspace_id);
    const { error } = await supabase.rpc("grant_workspace_unarchive", { p_workspace_id: data.workspace_id });
    if (error) throw dbFailure(error, "restore the grant workspace");
    refresh();
    return { ok: true, data: { workspace_id: data.workspace_id } };
  });
}
