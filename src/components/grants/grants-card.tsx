import { AppLink } from "@/components/app-link";
import type { NextStep } from "@/lib/grants/data";
import { NextStepCard, type StartStep, StartStepCard } from "./next-step-card";

/** The Grants card on a contact page (grant spec §3.3): the company's private grant workspace, or, for owners and admins, the way to start one.
 *  The page decides whether to show it at all (a company, the funding client, a workspace the viewer reads or the right to start one).
 *  Task 38 (spec §13.1, §16.1; rulings T38-d, T38-i): with a workspace, the step the Overview names: its open application's guide step
 *  (`step`), or, with none open, onboarding while the profile is incomplete, else that no grant is being pursued now, with Find (`start`).
 *  Neither for an archived workspace, or when the step could not be read: the link alone. */
export function GrantsCard({ clientId, companyId, workspaceId, canStart, step, start }: {
  clientId: number; companyId: number; workspaceId: number | null; canStart: boolean; step?: NextStep; start?: StartStep;
}) {
  const base = `/clients/${clientId}/grants/customers`;
  if (workspaceId !== null) {
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <p className="text-sm">
          This company has a grant workspace. <AppLink href={`${base}/${workspaceId}`}>Open the grant workspace</AppLink>
        </p>
        {step ? <NextStepCard step={step} clientId={clientId} level={3} /> : start && <StartStepCard step={start} level={3} />}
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
