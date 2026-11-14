import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { AddCustomerForm } from "@/components/grants/add-customer-form";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { contactName } from "@/lib/contacts/phone";
import { canManageBilling, getClient, getMemberRoles, param, parseId, row, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { toFieldDefs } from "@/lib/fields/form";
import { positiveInt } from "@/lib/ids";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Add customer" };

// shortcut: the first 1,000 companies by name are offered (the API's row cap); a client with more needs a search picker here, and until
// then reaches the others from a contact page's Grants card (?company=), which is always offered
const COMPANY_LIMIT = 1000;

// Add customer (grant spec §9.1, §10): owners and admins start a company's private grant workspace, with an existing company of the client
// or a new one and its contact, and the staff who work on it. Staff get a 404 (the database refuses them too, GR004); a client off the
// funding pack is a 404 and one whose plan lacks the grant desk the locked page. `?company=<id>` (the contact page's Grants card) chooses
// that company when it is the client's and has no workspace yet; a company that has one is said, with the link to it.
export default async function AddCustomerPage({ params, searchParams }: PageProps<"/clients/[clientId]/grants/customers/new">) {
  const client = await getClient(parseId((await params).clientId));
  if (client.pack_key !== "funding") notFound();
  const admin = canManageBilling(await getMemberRoles(), client.agency_id);
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={admin} />;
  if (!admin) notFound();
  const supabase = await createServerSupabase();
  const mine = { client_id: client.id };
  const asked = positiveInt(param((await searchParams).company));
  // shortcut: the chosen company's first 200 contacts by id are offered as primary contact; a company with more needs a search picker here
  const [companyRows, workspaceRows, team, askedRow, contactRows, fieldRows] = await Promise.all([
    supabase.from("companies").select("id, name").match(mine).order("name").order("id").limit(COMPANY_LIMIT),
    supabase.from("grant_workspaces").select("id, company_id").match(mine), // owners and admins read every one
    getClientTeam(client.id),
    asked ? supabase.from("companies").select("id, name").match({ ...mine, id: asked }).maybeSingle() : null,
    asked ? supabase.from("contacts").select("id, first_name, last_name, email, phone").match({ ...mine, company_id: asked }).order("id").limit(200) : null,
    // the client's own required fields of a company and a contact (Settings, Fields), asked when the form makes them (as FUND/apply, C453)
    supabase.from("field_definitions").select("object, key, label, type, options, required").match({ ...mine, required: true }).in("object", ["company", "contact"]).order("position"),
  ]);
  const defs = rows(fieldRows, "load the custom fields");
  const fields = { company: toFieldDefs(defs.filter((d) => d.object === "company")), contact: toFieldDefs(defs.filter((d) => d.object === "contact")) };
  const workspaceOf = new Map(rows(workspaceRows, "load the grant workspaces").map((w) => [w.company_id, w.id]));
  const companies = rows(companyRows, "load the companies").filter((c) => !workspaceOf.has(c.id));
  const found = askedRow ? row(askedRow, "load the company") : null;
  const taken = found && workspaceOf.has(found.id) ? { name: found.name, workspaceId: workspaceOf.get(found.id)! } : null;
  const chosen =
    found && !taken
      ? { id: found.id, name: found.name, contacts: (contactRows ? rows(contactRows, "load the company's contacts") : []).map((c) => ({ id: c.id, name: contactName(c) })) }
      : null;
  // the chosen company is offered even past the first 1,000
  const offered = chosen && !companies.some((c) => c.id === chosen.id) ? [{ id: chosen.id, name: chosen.name }, ...companies] : companies;
  const staff = team.filter((m) => m.role === "staff").map((m) => ({ userId: m.userId, email: m.email }));
  const base = `/clients/${client.id}/grants/customers`;

  return (
    <div className="flex max-w-xl min-w-0 flex-col gap-6">
      <PageHeader
        back={{ href: base, label: "Grant customers" }}
        title="Add customer"
        intro="Start a private grant workspace for one company and choose who works on it. Its overview opens next, at onboarding step 1."
      />
      {taken && (
        <p role="status" className="card p-4 text-sm">
          {taken.name} already has a grant workspace. <AppLink href={`${base}/${taken.workspaceId}`}>Open its workspace</AppLink>
        </p>
      )}
      <AddCustomerForm clientId={client.id} companies={offered} chosen={chosen} staff={staff} fields={fields} />
    </div>
  );
}
