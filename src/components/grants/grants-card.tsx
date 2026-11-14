import { AppLink } from "@/components/app-link";

/** The Grants card on a contact page (grant spec §3.3): the company's private grant workspace, or, for owners and admins, the way to start one.
 *  The page decides whether to show it at all (a company, the funding client, a workspace the viewer reads or the right to start one). */
export function GrantsCard({ clientId, companyId, workspaceId, canStart }: { clientId: number; companyId: number; workspaceId: number | null; canStart: boolean }) {
  const base = `/clients/${clientId}/grants/customers`;
  if (workspaceId !== null) {
    return (
      <p className="text-sm">
        This company has a grant workspace. <AppLink href={`${base}/${workspaceId}`}>Open the grant workspace</AppLink>
      </p>
    );
  }
  if (!canStart) return null;
  return (
    <p className="text-sm">
      No grant workspace for this company yet. <AppLink href={`${base}/new?company=${companyId}`}>Start a grant workspace</AppLink>
    </p>
  );
}
