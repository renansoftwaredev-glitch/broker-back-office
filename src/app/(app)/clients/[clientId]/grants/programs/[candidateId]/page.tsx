import { notFound, redirect } from "next/navigation";
import { Collapsible } from "@/components/collapsible";
import { Details, Section } from "@/components/contact-sections";
import { LeadClose } from "@/components/grants/program-lead-form";
import { ProgramVerifyForm } from "@/components/grants/program-verify-form";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { dayIn } from "@/lib/format";
import { loadCandidate, programValues } from "@/lib/grants/data";
import { CHECK_PURPOSE, COVERAGE_WORDS, LEAD_SOURCE_WORDS } from "@/lib/grants/program-words";
import { httpsUrl, plainText } from "@/lib/grants/search";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";

export const metadata = { title: "Check a program lead" };

const link = (href: string | null, words: string) =>
  href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 [overflow-wrap:anywhere]">
      {words}<span className="sr-only"> (opens in a new tab)</span>
    </a>
  ) : null;

// A program lead's verification screen (grant spec §12.2 step 2, §12.3, §12.4, §16.1; task-44-carries.md carry 1): the lead as it was found,
// then the seven steps of the checklist and Save, which records the check and lands in the queue. A lead closed as a duplicate or dismissed is
// shown, not checked. Spec §12.3: a lead verified into a grant is that grant now, so its address opens the program's own verification screen.
// Any member of the lead's agency; another agency's lead, or none, is the house 404.
export default async function ProgramLeadPage({ params }: PageProps<"/clients/[clientId]/grants/programs/[candidateId]">) {
  const p = await params;
  const client = await getClient(parseId(p.clientId));
  if (client.pack_key !== "funding") notFound();
  const admin = canManageBilling(await getMemberRoles(), client.agency_id);
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={admin} />;
  const lead = await loadCandidate(await createServerSupabase(), client.id, parseId(p.candidateId));
  if (!lead) notFound();
  const queue = `/clients/${client.id}/grants/programs`;
  if (lead.opportunity_id !== null) redirect(`${queue}/grant/${lead.opportunity_id}`);
  const title = plainText(lead.title);
  const closed = lead.status === "duplicate" || lead.status === "dismissed";

  return (
    <div className="flex max-w-3xl min-w-0 flex-col gap-6">
      <PageHeader
        back={{ href: queue, label: "Programs to verify" }}
        title={title}
        intro={CHECK_PURPOSE}
        meta={`A program lead, added ${dayIn(lead.created_at, client.timezone)}${lead.tries > 0 ? ` · tried ${lead.tries} of 3 times` : ""}`}
      />
      <Section id="lead" title="The lead">
        <Details
          items={[
            ["Funder", lead.funder_name ? plainText(lead.funder_name) : "Not known yet"],
            ["State", lead.jurisdiction ?? "National or not known"],
            ["Kind", lead.coverage ? (COVERAGE_WORDS[lead.coverage as keyof typeof COVERAGE_WORDS] ?? "Other") : "Not known yet"],
            ["Found through", LEAD_SOURCE_WORDS[lead.lead_source as keyof typeof LEAD_SOURCE_WORDS] ?? "Another source"],
            ["Where it was found", link(httpsUrl(lead.lead_url), "The page that mentions it")],
            ["Official page", link(httpsUrl(lead.official_url), "The program's own page") ?? "Not found yet: step 1 finds it"],
            ...(lead.note ? [["Note", lead.note] as [string, string]] : []),
          ]}
        />
      </Section>
      {closed ? (
        <p className="text-sm">
          This lead was {lead.status === "duplicate" ? "closed as a duplicate" : "dismissed"}, so it is not checked. It left Programs to verify.
        </p>
      ) : (
        <>
          <ProgramVerifyForm clientId={client.id} target={{ candidate_id: lead.id }} title={title} values={programValues(null, null, lead)}
            today={localDate(new Date(), client.timezone)} queueHref={queue} />
          <Collapsible title="Close this lead">
            <LeadClose clientId={client.id} candidateId={lead.id} title={title} queueHref={queue} />
          </Collapsible>
        </>
      )}
    </div>
  );
}
