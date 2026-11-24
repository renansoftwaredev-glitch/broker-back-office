import { notFound } from "next/navigation";
import { ManualGrantForm } from "@/components/grants/manual-grant-form";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { moduleOn } from "@/lib/plans/entitlements";

export const metadata = { title: "Add a grant manually" };

// Add a grant manually (grant spec §9.7, §10; F2; Review Focus 4): any member of the agency enters a state, local, foundation or corporate
// grant from its official page. It is the agency's own, pending review, and its owners and admins are told; its verification screen opens next
// (Phase 3 Task 44). A client off the funding pack
// is a 404; without the grant desk on the plan, the locked page.
export default async function NewGrantPage({ params }: PageProps<"/clients/[clientId]/grants/new">) {
  const client = await getClient(parseId((await params).clientId));
  if (client.pack_key !== "funding") notFound();
  const admin = canManageBilling(await getMemberRoles(), client.agency_id);
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={admin} />;
  return (
    <div className="flex max-w-3xl min-w-0 flex-col gap-6">
      <PageHeader
        back={{ href: `/clients/${client.id}/grants`, label: "Grant Finder" }}
        title="Add a grant manually"
        intro="A state, local, foundation or corporate grant the federal sources do not carry, entered from its official page, then checked against that page before an owner or admin approves it."
      />
      <ManualGrantForm clientId={client.id} />
    </div>
  );
}
