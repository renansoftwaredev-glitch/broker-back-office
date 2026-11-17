import { BookOpenText } from "lucide-react";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Section } from "@/components/contact-sections";
import { EmptyState } from "@/components/empty-state";
import { AiRulePanel } from "@/components/grants/ai-rule-panel";
import { AwardRecords } from "@/components/grants/award-records";
import { ResearchStart } from "@/components/grants/research-start";
import { SourcesRead } from "@/components/grants/sources-read";
import { TestDataNote } from "@/components/grants/test-data-note";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { canManageBilling, getAgencyRole, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { ASSISTANCE_LISTING } from "@/lib/grants/awards/normalized";
import { loadResearchPage } from "@/lib/grants/data";
import { plainText, sourceName } from "@/lib/grants/search";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";

const getResearch = cache(async (clientId: number, opportunityId: number) => loadResearchPage(await createServerSupabase(), clientId, opportunityId));

export async function generateMetadata({ params }: PageProps<"/clients/[clientId]/grants/[opportunityId]/research">) {
  const { clientId, opportunityId } = await params;
  const client = await getClient(parseId(clientId));
  const page = client.pack_key === "funding" ? await getResearch(client.id, parseId(opportunityId)) : null;
  return { title: page ? `Funder research: ${plainText(page.grant.title)}` : "Funder research" };
}

// The Funder research page, first part (spec §9, §15.1, §15.10, §16.1 to §16.3; F4; Task 26 adds the profile, its review and approval). One
// sentence on what it is for and one primary action, Research this funder (a yes in its dialog first). Until a profile is built it says how
// to start one. The grant's rule on AI-written text, with Record this funder's AI rule for any member and Approve for those who may; the
// award records linked to the grant, by match level, with their patterns, their limits and USAspending's failure when it fails; and the
// documents read. Test data says so (F4). Funding clients only (404 otherwise), the locked page without the grant desk; a grant the caller
// does not read, or another agency's, is the house 404.
export default async function FunderResearchPage({ params }: PageProps<"/clients/[clientId]/grants/[opportunityId]/research">) {
  const { clientId, opportunityId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  const admin = canManageBilling(await getMemberRoles(), client.agency_id);
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={admin} />;
  const page = await getResearch(client.id, parseId(opportunityId));
  if (!page) notFound();
  const role = await getAgencyRole(client.agency_id);
  const { grant, awards, sources, rules, operator } = page;
  const base = `/clients/${client.id}/grants`;
  const title = plainText(grant.title);
  // the Sources page is for owners and admins; its setup steps are the platform owner's (ruling T24-d)
  const setup = operator ? `${base}/sources#setup-sam` : admin ? `${base}/sources#source-sam_listings` : null;
  const documents = sources.flatMap((s) => (!s.funderLevel && s.citable ? [{ id: s.id, title: s.title, linkOnly: s.citable === "link_only" }] : []));

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        back={{ href: `${base}/${grant.id}`, label: title || "Grant" }}
        title="Funder research"
        intro="What this grant's funder publishes, its rule on AI-written text, and the public records of its past awards, each with its source."
        meta={grant.funder_name ? `Funder: ${plainText(grant.funder_name)}` : undefined}
        actions={<ResearchStart clientId={client.id} opportunityId={grant.id} role={role === "owner" || role === "admin" ? role : "staff"} />}
      />
      <TestDataNote dataOrigin={grant.data_origin} source={sourceName(grant.source_key)} />

      <EmptyState icon={BookOpenText} title="No research yet.">
        Start strategy research on an application, or choose Research this funder.
      </EmptyState>

      <Section id="ai-rule" title="Rule on AI-written text">
        <AiRulePanel clientId={client.id} opportunityId={grant.id} rules={rules} documents={documents} admin={admin} operator={operator} timeZone={client.timezone} />
      </Section>

      <Section id="award-records" title="Award records">
        <AwardRecords data={awards} listings={grant.assistance_listings.filter((l) => ASSISTANCE_LISTING.test(l))} timeZone={client.timezone} samKey={page.samKey} setup={setup} />
      </Section>

      <Section id="sources-read" title="Sources read">
        <SourcesRead sources={sources} timeZone={client.timezone} />
      </Section>
    </div>
  );
}
