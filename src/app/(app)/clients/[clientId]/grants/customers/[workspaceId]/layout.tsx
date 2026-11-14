import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { WorkspaceTabs } from "@/components/grants/workspace-tabs";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { dayIn } from "@/lib/format";
import { getWorkspace } from "@/lib/grants/data";
import { moduleOn } from "@/lib/plans/entitlements";

// A grant workspace's pages (grant spec §10): the company's name, its primary contact, who is assigned and since when, then the six tabs.
// Checked here, above every page of the workspace, so an address the viewer does not reach answers the house 404 (a staff member not
// assigned, another client's workspace, one that does not exist: row-level security reads them all as none). Each page checks the same.
export default async function WorkspaceLayout({ children, params }: LayoutProps<"/clients/[clientId]/grants/customers/[workspaceId]">) {
  const { clientId, workspaceId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const workspace = await getWorkspace(parseId(workspaceId));
  if (!workspace || workspace.clientId !== client.id) notFound();
  const team = await getClientTeam(client.id);
  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const base = `/clients/${client.id}/grants/customers/${workspace.id}`;
  const contact = workspace.contact;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex min-w-0 flex-col gap-4">
        <PageHeader
          back={{ href: `/clients/${client.id}/grants/customers`, label: "Grant customers" }}
          title={workspace.company}
          intro="This company's private grant workspace. Only owners, admins and the staff assigned to it can open it."
          meta={
            <span className="flex flex-wrap gap-x-3 gap-y-1">
              <span>
                Primary contact:{" "}
                {contact ? <AppLink href={`/clients/${client.id}/contacts/${contact.id}`}>{contact.name}</AppLink> : "none"}
              </span>
              <span>
                Assigned: {workspace.staff.length > 0 ? workspace.staff.map((id) => emails.get(id) ?? "a former team member").join(", ") : "no staff, owners and admins only"}
              </span>
              <span>{workspace.archived && workspace.archivedAt ? `Archived ${dayIn(workspace.archivedAt, client.timezone)}` : `Started ${dayIn(workspace.createdAt, client.timezone)}`}</span>
            </span>
          }
        />
        <WorkspaceTabs base={base} />
      </div>
      {children}
    </div>
  );
}
