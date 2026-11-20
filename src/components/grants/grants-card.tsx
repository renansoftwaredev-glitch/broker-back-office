import { AppLink } from "@/components/app-link";
import type { NextStep } from "@/lib/grants/data";
import { NextStepCard, noGrantWords } from "./next-step-card";

/** The Grants card on a contact page (grant spec §3.3): the company's private grant workspace, or, for owners and admins, the way to start one.
 *  The page decides whether to show it at all (a company, the funding client, a workspace the viewer reads or the right to start one).
 *  Task 38 (spec §13.1, §16.1; ruling T38-d): with a workspace, its Next step (`step`), or, with no open application (null), that no grant is
 *  being pursued yet and Find grants; nothing more for an archived workspace (undefined). */
export function GrantsCard({ clientId, companyId, workspaceId, canStart, step }: {
  clientId: number; companyId: number; workspaceId: number | null; canStart: boolean; step?: NextStep | null;
}) {
  const base = `/clients/${clientId}/grants/customers`;
  if (workspaceId !== null) {
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <p className="text-sm">
          This company has a grant workspace. <AppLink href={`${base}/${workspaceId}`}>Open the grant workspace</AppLink>
        </p>
        {step ? (
          <NextStepCard step={step} clientId={clientId} level={3} />
        ) : step === null && (
          <p className="text-sm">
            {noGrantWords("this company")} <AppLink href={`${base}/${workspaceId}/find`}>Find grants</AppLink>
          </p>
        )}
      </div>
    );
  }
  if (!canStart) return null;
  return (
    <p className="text-sm">
      No grant workspace for this company yet. <AppLink href={`${base}/new?company=${companyId}`}>Start a grant workspace</AppLink>
    </p>
  );
}
