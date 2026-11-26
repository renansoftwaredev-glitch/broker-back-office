import { BookOpenText } from "lucide-react";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Section } from "@/components/contact-sections";
import { EmptyState } from "@/components/empty-state";
import { pausedWords, reserveCents } from "@/components/grants/ai-limit-notice";
import { AiRulePanel } from "@/components/grants/ai-rule-panel";
import { AwardRecords } from "@/components/grants/award-records";
import { AnalysisSection, PatternSection, PublishedSection, RemovedList } from "@/components/grants/profile-items";
import { ProfileItemForm } from "@/components/grants/profile-item-form";
import { ProfileReviewForm } from "@/components/grants/profile-review-form";
import { nothingToReport, ResearchProgress, researchState } from "@/components/grants/research-progress";
import { ResearchStart } from "@/components/grants/research-start";
import { SourcesRead } from "@/components/grants/sources-read";
import { TestDataNote } from "@/components/grants/test-data-note";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { canManageBilling, getAgencyRole, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { dayIn } from "@/lib/format";
import { ASSISTANCE_LISTING } from "@/lib/grants/awards/normalized";
import { loadProfileView, loadResearchPage } from "@/lib/grants/data";
import { loadResearchProgress } from "@/lib/grants/progress";
import { neverFetched } from "@/lib/grants/knowledge/licence";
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

// The Funder research page (spec §8, §9, §15.1, §15.2, §15.10, §16.1 to §16.3; F4; Tasks 16 and 26). One sentence on what it is for and one
// primary action per state (researchState): Research this funder (a yes in its dialog first, with the most it may cost for owners and admins),
// then Save review (any member), then Approve research (an owner or admin). The research's status: reviewed and by whom or a draft, sections
// read, statements removed, a stop at the monthly AI limit, documents and sections that could not be read, and the next step. The grant's
// rule on AI-written text (the sentence the research found offered, filled in); then the research itself in three regions that never mix:
// what the funder published, what the award records show, and our analysis; the review, next to what it checks; the award records by match
// level; and the documents read. "No research yet." only while there is nothing else to report (nothingToReport: fix round 1, I-2). Test
// data says so, the grant's and the research's own (F4; fix round 1, I-6). Funding clients only (404
// otherwise), the locked page without the grant desk; a grant the caller does not read, or another agency's, is the house 404.
export default async function FunderResearchPage({ params }: PageProps<"/clients/[clientId]/grants/[opportunityId]/research">) {
  const { clientId, opportunityId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  const admin = canManageBilling(await getMemberRoles(), client.agency_id);
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={admin} />;
  const page = await getResearch(client.id, parseId(opportunityId));
  if (!page) notFound();
  const agencyRole = await getAgencyRole(client.agency_id);
  const role = agencyRole === "owner" || agencyRole === "admin" ? agencyRole : "staff";
  const { grant, awards, sources, rules, operator } = page;
  const view = await loadProfileView(await createServerSupabase(), client.id, grant.id);
  const profile = view.profile;
  const complete = profile !== null && profile.sectionsRead >= profile.sectionsTotal && profile.analysed;
  const [progress, team] = await Promise.all([loadResearchProgress(client.id, grant, { complete, figure: role !== "staff", analysed: profile?.analysed ?? false }), getClientTeam(client.id)]);
  const who = (id: string | null) => team.find((m) => m.userId === id)?.email || "a former team member";
  const day = (iso: string) => dayIn(iso, client.timezone);
  // Approve research is offered to owners and admins on a review saved with nothing added or removed since (disabled until its licence tick)
  const approvable = role !== "staff" && view.review?.savedAt != null && !view.review.changed;
  const state = researchState({
    profile: profile !== null, approved: view.approved, saved: view.review?.savedAt != null, changed: view.review?.changed ?? false,
    licence: view.review?.licenceChecked ?? false, paused: progress.paused,
  }, role);
  const base = `/clients/${client.id}/grants`;
  const title = plainText(grant.title);
  // the Sources page is for owners and admins; its setup steps are the platform owner's (ruling T24-d)
  const setup = operator ? `${base}/sources#setup-sam` : admin ? `${base}/sources#source-sam_listings-heading` : null; // fix round 5 (Known 1): the card's heading
  const ruleDocuments = sources.flatMap((s) => (!s.funderLevel && s.citable ? [{ id: s.id, title: s.title, linkOnly: s.citable === "link_only" }] : []));
  // spec §16.2: the grant's own documents never read, whose last try failed
  const unreadable = sources.filter((s) => !s.funderLevel && s.retrievedAt === null && s.lastCheckCode && !["ok", "not_modified"].includes(s.lastCheckCode)
    && !neverFetched(s.licenceStatus, s.docType, s.licenceScope));
  const empty = nothingToReport({ versions: view.versions, awards: awards.m, paused: progress.paused, unreadable: unreadable.length, documents: progress.documents.length });
  const listings = grant.assistance_listings.filter((l) => ASSISTANCE_LISTING.test(l));

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        back={{ href: `${base}/${grant.id}`, label: title || "Grant" }}
        title="Funder research"
        intro="What this grant's funder publishes, its rule on AI-written text, and the public records of its past awards, each with its source. Review it here before any strategy work uses it."
        meta={grant.funder_name ? `Funder: ${plainText(grant.funder_name)}` : undefined}
        actions={<ResearchStart clientId={client.id} opportunityId={grant.id} role={role} reserveCents={progress.reserveMicrocents === null ? null : reserveCents(progress.reserveMicrocents)} primary={state.primary === "research"} />}
      />
      <TestDataNote dataOrigin={grant.data_origin} source={sourceName(grant.source_key)} />
      {profile && <TestDataNote dataOrigin={profile.dataOrigin} source="" research />}

      {empty ? (
        <EmptyState icon={BookOpenText} title="No research yet.">
          Start strategy research on an application, or choose Research this funder.
        </EmptyState>
      ) : (
        <Section id="research-status" title="Research status">
          <ResearchProgress
            state={state}
            approval={view.review?.approvedAt ? { day: day(view.review.approvedAt), by: who(view.review.approvedBy) } : null}
            saved={view.review?.savedAt && !view.review.changed ? { day: day(view.review.savedAt), by: who(view.review.savedBy) } : null}
            sections={profile && { read: profile.sectionsRead, total: profile.sectionsTotal }}
            removed={profile?.removedCount ?? 0}
            documents={progress.documents}
            unreadable={unreadable}
            paused={progress.paused ? pausedWords(role, client.id) : null}
          />
        </Section>
      )}

      <Section id="ai-rule" title="Rule on AI-written text">
        <AiRulePanel clientId={client.id} opportunityId={grant.id} rules={rules} documents={ruleDocuments} admin={admin} operator={operator} timeZone={client.timezone}
          suggestion={view.aiRuleQuote && ruleDocuments.some((d) => d.id === view.aiRuleQuote!.documentId && !d.linkOnly) ? view.aiRuleQuote : null} />
      </Section>

      {profile && (
        <>
          <PublishedSection items={view.published} unclear={view.unclear} clientId={client.id} timeZone={client.timezone} complete={profile.sectionsRead >= profile.sectionsTotal}
            add={<ProfileItemForm clientId={client.id} profileId={profile.id} documents={sources.filter((s) => s.citable === "text").map((s) => ({ id: s.id, title: s.title }))} />} />
          <PatternSection items={view.patterns} asOf={profile.asOf} linked={awards.m}
            refresh={view.newerAwards ? <ResearchStart clientId={client.id} opportunityId={grant.id} role={role} refresh primary={false} reserveCents={role === "staff" ? null : reserveCents(view.refreshMicrocents)} /> : null} />
          <AnalysisSection items={view.analysis} analysed={profile.analysed} clientId={client.id} />
        </>
      )}

      {profile && (
        <Section id="review" title="Review and approval">
          <p className="text-sm text-muted-foreground">
            Any member saves the review once each statement is checked against its sentence. An owner or admin then approves it, and only approved research is used for strategy.
          </p>
          <RemovedList removed={view.removed} />
          {view.approved ? (
            <p className="text-sm">Approved. Removing or adding a statement clears the approval: the review is then saved and approved again.</p>
          ) : (
            <ProfileReviewForm clientId={client.id} profileId={profile.id} licenceChecked={view.review?.licenceChecked ?? false} primary={state.primary === "save"}
              approve={approvable} approvePrimary={state.primary === "approve"} />
          )}
        </Section>
      )}

      <Section id="award-records" title="Award records">
        <AwardRecords data={awards} listings={listings} timeZone={client.timezone} samKey={page.samKey} setup={setup} profiled={profile !== null} />
      </Section>

      <Section id="sources-read" title="Sources read">
        <SourcesRead sources={sources} timeZone={client.timezone} readVersionIds={profile?.sourceVersionIds ?? null} />
      </Section>

    </div>
  );
}
