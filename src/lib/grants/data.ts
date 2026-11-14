import "server-only";
import { cache } from "react";
import type { Supabase } from "@/lib/actions/common";
import { contactName } from "@/lib/contacts/phone";
import { allRows, one, row } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";
import type { FactRow } from "./facts";

// Grant intelligence Task 9: the server reads of the grant customer pages, all through row-level security (private.grant_workspace_ids()):
// owners and admins read every workspace of their agency's clients, staff only the ones they are assigned to. A workspace the caller does
// not reach reads as none, so its page is the house 404.

const FACT_COLUMNS = "id, field_key, value, state, created_at, valid_until, supersedes_id";

export type WorkspaceListRow = {
  id: number;
  company: string;
  archived: boolean;
  staff: string[]; // user ids
  facts: FactRow[];
};

// The client's workspaces the caller reaches, active first, then by company name; each with its staff and its facts (for completeness).
export async function loadWorkspaces(supabase: Supabase, clientId: number): Promise<WorkspaceListRow[]> {
  const found = await allRows(
    (from, to) =>
      supabase
        .from("grant_workspaces")
        .select(`id, status, companies(name), grant_workspace_staff(user_id), grant_facts(${FACT_COLUMNS})`)
        .eq("client_id", clientId)
        .order("id")
        .range(from, to),
    "load the grant customers",
  );
  return found
    .map((w) => ({
      id: w.id,
      company: one(w.companies)?.name ?? "",
      archived: w.status === "archived",
      staff: w.grant_workspace_staff.map((s) => s.user_id),
      facts: w.grant_facts as FactRow[], // the field_key check list is the catalogue's keys (facts.test.ts); buildProfile checks each value
    }))
    .sort((a, b) => Number(a.archived) - Number(b.archived) || a.company.localeCompare(b.company, "en"));
}

export type Workspace = {
  id: number;
  clientId: number;
  companyId: number;
  company: string;
  archived: boolean;
  archivedAt: string | null;
  createdAt: string;
  staff: string[];
  // the primary contact, and whether it still works at the company (a contact can move to another company; the overview flags it)
  contact: { id: number; name: string; atCompany: boolean } | null;
};

// One workspace, or null when the caller does not reach it.
export async function loadWorkspace(supabase: Supabase, workspaceId: number): Promise<Workspace | null> {
  const found = row(
    await supabase
      .from("grant_workspaces")
      .select("id, client_id, company_id, status, archived_at, created_at, companies(name), contacts(id, first_name, last_name, email, phone, company_id), grant_workspace_staff(user_id)")
      .eq("id", workspaceId)
      .maybeSingle(),
    "load the grant workspace",
  );
  if (!found) return null;
  const c = one(found.contacts);
  return {
    id: found.id,
    clientId: found.client_id,
    companyId: found.company_id,
    company: one(found.companies)?.name ?? "",
    archived: found.status === "archived",
    archivedAt: found.archived_at,
    createdAt: found.created_at,
    staff: found.grant_workspace_staff.map((s) => s.user_id),
    contact: c ? { id: c.id, name: contactName(c), atCompany: c.company_id === found.company_id } : null,
  };
}

// The layout and the page of one render share the read.
export const getWorkspace = cache(async (workspaceId: number) => loadWorkspace(await createServerSupabase(), workspaceId));

// Every fact of the workspace, oldest first (paged past the API's row cap).
export async function loadFacts(supabase: Supabase, workspaceId: number): Promise<FactRow[]> {
  const facts = await allRows(
    (from, to) => supabase.from("grant_facts").select(FACT_COLUMNS).eq("workspace_id", workspaceId).order("id").range(from, to),
    "load the grant facts",
  );
  return facts as FactRow[];
}
