import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { Collapsible } from "@/components/collapsible";
import { Section } from "@/components/contact-sections";
import { FactReviewRow } from "@/components/grants/fact-review-row";
import { NotInPlan } from "@/components/not-in-plan";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { plural } from "@/lib/format";
import { getWorkspace, loadFactRecords } from "@/lib/grants/data";
import { evidenceGroups, type FactView, factViews } from "@/lib/grants/evidence";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";

export async function generateMetadata({ params }: PageProps<"/clients/[clientId]/grants/customers/[workspaceId]/evidence">) {
  const workspace = await getWorkspace(parseId((await params).workspaceId));
  return { title: workspace ? `Evidence: ${workspace.company}` : "Evidence" };
}

// The evidence library (grant spec §9.3, §10; ruling T10-b): every fact of the workspace, from onboarding and from documents, grouped by
// state with the current ones first: to confirm, confirmed, expired. Each says where it came from (a document fact with its file, page and
// quote) and who confirmed or rejected it, and offers what may be done to it. Replaced and rejected facts stay in the history, never
// deleted. The layout checks the same as here; this page also renders on its own.
export default async function EvidencePage({ params }: PageProps<"/clients/[clientId]/grants/customers/[workspaceId]/evidence">) {
  const { clientId, workspaceId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const workspace = await getWorkspace(parseId(workspaceId));
  if (!workspace || workspace.clientId !== client.id) notFound();
  const [{ facts, documents }, team] = await Promise.all([loadFactRecords(await createServerSupabase(), workspace.id), getClientTeam(client.id)]);
  const base = `/clients/${client.id}/grants/customers/${workspace.id}`;
  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const views = factViews(facts, { documents, emails, timeZone: client.timezone, archived: workspace.archived, today: localDate(new Date(), client.timezone) });
  const { toConfirm, confirmed, expired, history } = evidenceGroups(views);

  if (views.length === 0) {
    return (
      <Section id="empty" title="No facts yet">
        <p className="max-w-[65ch] text-sm text-muted-foreground">
          The answers given in onboarding and the facts read from this company&apos;s documents come here, each with where it came from, to be
          confirmed before eligibility checks use it.
        </p>
        <AppLink href={`${base}/onboarding/organization`} className="w-fit text-sm">
          Start onboarding
        </AppLink>
      </Section>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <p className="max-w-[65ch] text-sm text-muted-foreground">
        {workspace.archived
          ? "This workspace is archived: its facts can be read, not changed."
          : toConfirm.length > 0
            ? `${plural(toConfirm.length, "fact waits", "facts wait")} for review. Eligibility checks use confirmed facts only: confirm each with how you checked it, edit it, or reject it. Nothing is deleted; replaced and rejected facts stay in History.`
            : "Every current fact is confirmed. Eligibility checks use these. Replaced and rejected facts stay in History."}{" "}
        {!workspace.archived && toConfirm.length === 0 && <AppLink href={`${base}/find`}>Find grants for {workspace.company}</AppLink>}
      </p>
      <Part id="to-confirm" title="To confirm" facts={toConfirm} empty="Nothing waits for review." />
      <Part id="confirmed" title="Confirmed" facts={confirmed} empty="No fact is confirmed yet. Eligibility checks need confirmed facts." />
      {expired.length > 0 && <Part id="expired" title="Expired" facts={expired} empty="" intro="Past the date they stop holding. Edit each with the current answer." />}
      {history.length > 0 && (
        <Section id="history" title={`History (${history.length})`}>
          <p className="text-sm text-muted-foreground">Facts an edit replaced and facts rejected, kept as they were.</p>
          <Collapsible flat title={`Show ${plural(history.length, "replaced or rejected fact")}`}>
            <ul className="flex flex-col">
              {history.map((fact) => (
                <FactReviewRow key={fact.id} fact={fact} />
              ))}
            </ul>
          </Collapsible>
        </Section>
      )}
    </div>
  );
}

function Part({ id, title, facts, empty, intro }: { id: string; title: string; facts: FactView[]; empty: string; intro?: string }) {
  return (
    <Section id={id} title={`${title} (${facts.length})`}>
      {intro && <p className="text-sm text-muted-foreground">{intro}</p>}
      {facts.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="flex flex-col">
          {facts.map((fact) => (
            <FactReviewRow key={fact.id} fact={fact} />
          ))}
        </ul>
      )}
    </Section>
  );
}
