export type GrantsCardState = "link" | "start" | "none";

/** What the Grants card shows on a contact page: a link to a workspace the viewer reads, "Start a grant workspace" for owners and admins, or
 *  nothing (no company, not the funding pack, or a plan without the grant desk). */
export function grantsCardState({ companyId, funding, hasModule, canStart, workspaceId }: { companyId: number | null; funding: boolean; hasModule: boolean; canStart: boolean; workspaceId: number | null }): GrantsCardState {
  if (companyId === null || !funding || !hasModule) return "none";
  return workspaceId !== null ? "link" : canStart ? "start" : "none";
}
