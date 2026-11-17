import { NotebookPen } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { Details, Section } from "@/components/contact-sections";
import { EmptyState } from "@/components/empty-state";
import { TermTip } from "@/components/grants/term-tip";
import { TestDataNote } from "@/components/grants/test-data-note";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { dayIn, formatCount, formatDateTime, humanize } from "@/lib/format";
import { getWorkspace } from "@/lib/grants/data";
import { plainText } from "@/lib/grants/search";
import { getWriting } from "@/lib/grants/writer/data";
import { moduleOn } from "@/lib/plans/entitlements";
import { StartWriting } from "./start-writing";

type Props = PageProps<"/clients/[clientId]/grants/applications/[applicationId]/writing">;

export async function generateMetadata({ params }: Props) {
  const { clientId, applicationId } = await params;
  const client = await getClient(parseId(clientId));
  const found = client.pack_key === "funding" ? await getWriting(client.id, parseId(applicationId)) : null;
  const title = plainText(found?.opportunity?.title ?? "");
  return { title: title ? `Writing: ${title}` : "Writing" };
}

// What the funder's AI rule says and what it allows here (spec §7.1, §18): words only, naming no tool or vendor.
const AI_RULE: Readonly<Record<string, string>> = {
  prohibited: "The funder does not allow AI in the application.",
  no_substantial_ai: "The funder does not allow substantial AI-written text.",
  disclosure_required: "The funder allows AI help if the application says it was used.",
  disclosure_encouraged: "The funder allows AI help and asks applicants to say it was used.",
  allowed: "The funder allows AI help.",
  not_stated: "The funder's documents we read say nothing about AI.",
};
const AI_SCOPE: Readonly<Record<string, string>> = {
  full_drafting: "Here, sections can be drafted and edited with AI help, and staff check every sentence before approval.",
  strategy_outline_review_only: "Here, AI helps only with the plan and the review. The sections are written by hand.",
};
const LIMIT_UNIT: Readonly<Record<string, string>> = { words: "words", characters: "characters", pages: "pages" };
const CHANGED = "The research changed. Take the new research to go on."; // global constraints, fixed words

// The Writing page (grant writer Phase 4 Task 7, spec §3, §18): the research the application is written from and its AI rule, the plan
// and its state, the sections, and the one primary action of the current step: Start writing, then Open the plan until it is confirmed;
// after that the next step is "Write each section" (the section pages are Task 13's). Test data says so (TestDataNote). The writing guide
// joins at the top in Task 24. Checked in the house order: a funding client, the grant desk on its plan, an application the viewer reaches
// (row-level security on its workspace), else the house 404.
export default async function WritingPage({ params }: Props) {
  const { clientId, applicationId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const found = await getWriting(client.id, parseId(applicationId));
  if (!found) notFound();
  const workspace = await getWorkspace(found.app.workspace_id);
  if (!workspace) notFound();
  const { app, opportunity, proposal, input, sections } = found;
  const base = `/clients/${client.id}/grants/applications/${app.id}`;
  const planHref = `${base}/writing/plan`;
  const grant = plainText(opportunity?.title ?? "") || "this grant";
  const canStart = proposal === null && input !== null && app.stage === "strategy_approval";
  const confirmed = proposal?.plan_confirmed_at ?? null;

  let who = "";
  if (proposal?.plan_confirmed_by) {
    const team = await getClientTeam(client.id);
    who = team.find((m) => m.userId === proposal.plan_confirmed_by)?.email ?? "a former team member";
  }
  const primary = canStart ? <StartWriting clientId={client.id} applicationId={app.id} plan={planHref} />
    : proposal && !confirmed ? <Link href={planHref} className={buttonVariants()}>Open the plan</Link>
    : null;
  const next = canStart ? "Start writing." : !proposal ? null : sections.length === 0 ? "Make the application plan." : confirmed ? "Write each section." : "Check the plan and confirm it.";

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        back={{ href: base, label: "Application" }}
        title="Writing"
        intro={`Write ${workspace.company}'s application for ${grant} from the approved research, one section at a time.`}
        meta={<span>Stage: {humanize(app.stage)}</span>}
        actions={primary}
      />
      {input && <TestDataNote dataOrigin={input.data_origin} source="the grant research" />}
      {/* Task 24: the writing guide goes here */}

      {!proposal && !canStart ? (
        <EmptyState icon={NotebookPen} title="Writing has not started">
          Writing starts after the strategy brief is approved as Proceed.
        </EmptyState>
      ) : (
        <>
          <Section id="research" title="Research and AI rule">
            {input && (
              <p className="text-sm">
                The research was taken on {dayIn(input.taken_at, client.timezone)}.{" "}
                {input.superseded_at === null ? "It is the latest research for this application." : null}
              </p>
            )}
            {input?.superseded_at && <p role="note" className="rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning">{CHANGED}</p>}
            {input && (
              <p className="max-w-[70ch] text-sm">
                <TermTip term="AI rule" tip="What the funder's documents say about using AI to write an application. It decides what may be done here." />:{" "}
                {AI_RULE[input.ai_rule] ?? AI_RULE.not_stated} {AI_SCOPE[input.ai_scope] ?? AI_SCOPE.strategy_outline_review_only}
              </p>
            )}
          </Section>

          <Section id="plan" title="Application plan">
            <p className="text-sm">
              {!proposal ? "Start writing to make the plan from the funder's own instructions and criteria."
                : sections.length === 0 ? "No plan yet."
                : confirmed ? `${formatCount(sections.length)} sections. Confirmed on ${formatDateTime(confirmed, client.timezone)} by ${who}.`
                : `${formatCount(sections.length)} sections. Not confirmed yet.`}
            </p>
            {next && <p className="text-sm font-medium">Next step: {next}</p>}
            {proposal && confirmed && <p className="text-sm"><AppLink href={planHref}>Open the plan</AppLink></p>}
          </Section>

          {sections.length > 0 && (
            <Section id="sections" title="Sections">
              <ul className="flex flex-col">
                {sections.map((s) => (
                  <li key={s.id} className="flex min-w-0 flex-col gap-0.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                    <p className="font-medium [overflow-wrap:anywhere]">{s.title}</p>
                    <p className="meta">
                      {[s.required ? null : "Optional",
                        s.limit_kind && s.limit_value ? `Up to ${formatCount(s.limit_value)} ${LIMIT_UNIT[s.limit_kind]}` : null,
                        "Not written yet."].filter(Boolean).join(" · ")}
                    </p>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {proposal && (
            <Section id="later" title="Budget, review and sign-offs">
              <Details items={[["Budget", "Not started."], ["Review", "Not reviewed yet."], ["Sign-offs", "None yet."]]} />
            </Section>
          )}
        </>
      )}
    </div>
  );
}
