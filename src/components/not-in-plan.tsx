import { AppLink } from "@/components/app-link";

// The page a module's address shows when the client's plan lacks the module (plans spec §8): a locked page, not a 404, because a 404 would
// look like lost data. It names no module, so no AI or tool word reaches the client's team. `canChange`: the viewer is an owner or admin of
// the client's agency, who gets the link to the Plan tab; everyone else is told whom to ask.
export function NotInPlan({ clientId, canChange }: { clientId: number; canChange: boolean }) {
  return (
    <div className="flex flex-col items-start gap-3">
      <h1 className="page-title">Not in your plan</h1>
      <p>{"This part of the app is not in this account's plan. Nothing was deleted: what was saved here comes back when it is added again."}</p>
      {canChange ? <AppLink href={`/clients/${clientId}/settings/plan`}>Change the plan</AppLink> : <p>An owner or admin of your agency can add it.</p>}
    </div>
  );
}
