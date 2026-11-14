import Link from "next/link";
import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { type SavedAnswer, WizardForm } from "@/components/grants/wizard-form";
import { NotInPlan } from "@/components/not-in-plan";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { getWorkspace, loadFactRecords } from "@/lib/grants/data";
import { factViews } from "@/lib/grants/evidence";
import type { FactKey } from "@/lib/grants/facts";
import { buildProfile } from "@/lib/grants/profile";
import { formValues, isFactStep, wizardSteps } from "@/lib/grants/wizard";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";

type Props = PageProps<"/clients/[clientId]/grants/customers/[workspaceId]/onboarding/[step]">;

export async function generateMetadata({ params }: Props) {
  const { workspaceId, step } = await params;
  const words = wizardSteps().find((s) => s.key === step && isFactStep(step))?.words;
  const workspace = words ? await getWorkspace(parseId(workspaceId)) : null;
  return { title: words && workspace ? `${words}: ${workspace.company}` : "Onboarding" };
}

// An onboarding step (grant spec §9.2, §10; ruling T10-a): the step's questions with the saved answers in them, each saved as a fact in
// Evidence (unconfirmed until someone ticks Confirmed and says how they checked it); Save and continue opens the next step. The steps list
// shows how many questions of each have an answer; step 5 is the Documents tab itself (T10-c), so /onboarding/documents is not a page.
// The layout checks the same as here; this page also renders on its own.
export default async function OnboardingStepPage({ params }: Props) {
  const { clientId, workspaceId, step } = await params;
  if (!isFactStep(step)) notFound();
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const workspace = await getWorkspace(parseId(workspaceId));
  if (!workspace || workspace.clientId !== client.id) notFound();
  const [{ facts, documents }, team] = await Promise.all([loadFactRecords(await createServerSupabase(), workspace.id), getClientTeam(client.id)]);
  const base = `/clients/${client.id}/grants/customers/${workspace.id}`;
  const today = localDate(new Date(), client.timezone);
  const profile = buildProfile(facts, today);
  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const views = new Map(factViews(facts, { documents, emails, timeZone: client.timezone, archived: workspace.archived, today }).map((v) => [v.id, v]));
  const steps = wizardSteps();
  const at = steps.findIndex((s) => s.key === step);
  const current = steps[at]!;
  const next = steps[at + 1]!;
  const saved: Partial<Record<FactKey, SavedAnswer>> = {};
  for (const key of current.keys) {
    const entry = profile.get(key);
    const view = entry && views.get(entry.factId);
    if (!entry || !view) continue;
    saved[key] = { form: formValues(key, entry.value), confirmed: entry.confirmed, line: view.checks[0] ?? view.source, quote: view.quote };
  }

  return (
    <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[14rem_minmax(0,1fr)]">
      <nav aria-label="Onboarding steps" className="min-w-0">
        <ol className="flex flex-col gap-1 max-lg:flex-row max-lg:overflow-x-auto max-lg:pb-1">
          {steps.map((s, i) => {
            const answered = s.keys.filter((key) => profile.has(key)).length;
            return (
              <li key={s.key} className="shrink-0">
                <Link
                  href={base + s.path}
                  aria-current={s.key === step ? "step" : undefined}
                  className="flex min-h-11 flex-col justify-center rounded-md px-3 py-1.5 text-sm hover:bg-accent aria-[current=step]:bg-accent aria-[current=step]:font-medium"
                >
                  <span>
                    {i + 1}. {s.words}
                  </span>
                  <span className="text-xs font-normal text-muted-foreground">
                    {s.key === "documents" ? "Upload in Documents" : `${answered} of ${s.keys.length} answered`}
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      </nav>
      <section aria-labelledby="step-heading" className="card flex min-w-0 flex-col gap-5 p-5 max-md:p-4">
        <div className="flex flex-col gap-1.5">
          <h2 id="step-heading" className="section-title">
            Step {at + 1} of {steps.length}: {current.words}
          </h2>
          <p className="max-w-[65ch] text-sm text-muted-foreground">
            Answer what you know and leave the rest blank. Each answer is saved as a fact in <AppLink href={`${base}/evidence`}>Evidence</AppLink>, not
            confirmed until you tick Confirmed and say how you checked it. Changing a confirmed answer asks for that note too, and the new answer is
            saved as confirmed by you. Eligibility checks use confirmed facts only. Never type an SSN, EIN, UEI or bank account number.
          </p>
          {workspace.archived && <p className="text-sm font-medium">This workspace is archived: its answers can be read, not changed.</p>}
        </div>
        <WizardForm
          workspaceId={workspace.id}
          step={step}
          keys={current.keys}
          saved={saved}
          next={{ href: base + next.path, words: next.key === "documents" ? "Save and go to Documents" : "Save and continue" }}
          archived={workspace.archived}
        />
      </section>
    </div>
  );
}
