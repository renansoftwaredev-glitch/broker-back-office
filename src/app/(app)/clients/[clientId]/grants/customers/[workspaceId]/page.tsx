import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AppLink } from "@/components/app-link";
import { Section } from "@/components/contact-sections";
import { CompletenessPanel, ONBOARDING_STEPS, stepOf } from "@/components/grants/completeness-panel";
import { NextStepCard, noGrantWords } from "@/components/grants/next-step-card";
import { ArchiveControl, PrimaryContactForm, RefocusAfterChange, RestoreButton, StaffForm } from "@/components/grants/workspace-settings";
import { NotInPlan } from "@/components/not-in-plan";
import { buttonVariants } from "@/components/ui/button";
import { contactName } from "@/lib/contacts/phone";
import { canManageBilling, getClient, getMemberRoles, parseId, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { formatCount, plural } from "@/lib/format";
import { countApplications, getWorkspace, loadFacts, loadJudgementsWaiting, loadNextSteps } from "@/lib/grants/data";
import { ELIGIBILITY_KEYS, FACT_CATALOGUE, type FactKey } from "@/lib/grants/facts";
import { buildProfile, completeness, factsToReview, reviewWords } from "@/lib/grants/profile";
import { plainText } from "@/lib/grants/search";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";

export async function generateMetadata({ params }: PageProps<"/clients/[clientId]/grants/customers/[workspaceId]">) {
  const workspace = await getWorkspace(parseId((await params).workspaceId));
  return { title: workspace?.company || "Grant customer" };
}

// A grant workspace's overview (grant spec §9.1, §9.2, §10): the one next step (Task 38, spec §13.1: the guide's step of the open application
// loadNextSteps chooses; with none open, onboarding then Find grants), what eligibility checks still need, the facts waiting for
// review, the documents and applications, and for owners and admins who works on it, its primary contact and archiving. The counts are
// the workspace's own rows; applications are counted open (not submitted, awarded, declined or withdrawn) and in all (Task 23b). A primary
// contact who moved to another company is flagged (ruling T9-a). The layout checks the same as here; this page also renders on its own.
export default async function WorkspaceOverviewPage({ params }: PageProps<"/clients/[clientId]/grants/customers/[workspaceId]">) {
  const { clientId, workspaceId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  const admin = canManageBilling(await getMemberRoles(), client.agency_id);
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={admin} />;
  const workspace = await getWorkspace(parseId(workspaceId));
  if (!workspace || workspace.clientId !== client.id) notFound();
  const supabase = await createServerSupabase();
  // shortcut: the company's first 200 contacts by id are offered as primary contact (the current one always is, below); a company with more
  // needs a search picker here
  const [facts, documents, contactRows, team, applications, judgements, steps] = await Promise.all([
    loadFacts(supabase, workspace.id),
    supabase.from("grant_documents").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id),
    admin ? supabase.from("contacts").select("id, first_name, last_name, email, phone").match({ client_id: client.id, company_id: workspace.companyId }).order("id").limit(200) : null,
    admin ? getClientTeam(client.id) : [],
    countApplications(supabase, workspace.id),
    loadJudgementsWaiting(supabase, client.id, workspace.id), // fix round 1 (M-1)
    loadNextSteps(supabase, client.id, [workspace.id]), // Task 38
  ]);
  const guide = steps.get(workspace.id) ?? null;
  if (documents.error) throw new Error("Could not load the grant documents.");
  const base = `/clients/${client.id}/grants/customers/${workspace.id}`;
  const profile = buildProfile(facts, localDate(new Date(), client.timezone));
  const { missing, unconfirmed } = completeness(profile, ELIGIBILITY_KEYS);
  const toReview = factsToReview(facts);
  const documentCount = documents.count ?? 0;
  const next = nextStep({ base, company: workspace.company, started: facts.length > 0, missing, unconfirmed: unconfirmed.length });
  const moved = workspace.contact !== null && !workspace.contact.atCompany ? workspace.contact : null;
  // fix round 1 (M3): the current primary contact is always offered, so a save never clears it by accident (one who left the company is
  // not: the notice above asks for another)
  const companyContacts = (contactRows ? rows(contactRows, "load the company's contacts") : []).map((c) => ({ id: c.id, name: contactName(c) }));
  const current = workspace.contact?.atCompany ? workspace.contact : null;
  const contactChoices = current && !companyContacts.some((c) => c.id === current.id) ? [...companyContacts, { id: current.id, name: current.name }] : companyContacts;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {/* remounts when the archived state flips, to focus the control that took the pressed one's place (fix round 1, M1) */}
      <RefocusAfterChange key={workspace.archived ? "archived" : "active"} />
      {workspace.archived && (
        <Section id="archived" title="This workspace is archived">
          <p className="text-sm">Its facts and documents are kept and can be read. Nothing in it changes until an owner or admin restores it.</p>
          {admin && <RestoreButton workspaceId={workspace.id} />}
        </Section>
      )}
      {moved && !workspace.archived && (
        <Section id="contact-moved" title="Choose another primary contact">
          <p className="text-sm">
            {moved.name} no longer works at {workspace.company}. Tasks about this customer&apos;s grants go to the primary contact,{" "}
            {admin ? "so choose one of the company's contacts in Workspace settings below." : "so an owner or admin needs to choose one of the company's contacts."}
          </p>
        </Section>
      )}
      {!workspace.archived && guide && (
        // the profile step's own page is this one: its action goes to what eligibility checks still need, below
        <NextStepCard step={guide} clientId={client.id} here={base} anchor="#needed-heading" actionId="next-step-action" primary />
      )}
      {!workspace.archived && !guide && (
        <Section id="next" title="Next step">
          <div className="flex flex-col gap-1">
            <p className="font-medium">{next.title}</p>
            <p className="max-w-[65ch] text-sm text-muted-foreground">{next.text}</p>
          </div>
          <div>
            <Link id="next-step-action" href={next.href} className={buttonVariants()}>
              {next.action}
            </Link>
          </div>
        </Section>
      )}
      <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <CompletenessPanel base={base} profile={profile} />
        <Section id="contents" title="In this workspace">
          <dl className="flex flex-col">
            <Row term="Facts to review">
              {toReview === 0 && judgements.length === 0 ? (
                "Nothing to review."
              ) : (
                <span className="flex flex-col gap-1">
                  {judgements.length > 0 && <span>{reviewWords(toReview, judgements.length)}.</span>}
                  {toReview > 0 && (
                    <span>
                      {plural(toReview, "fact")} wait for someone to confirm or reject them. <AppLink href={`${base}/evidence`}>Review facts</AppLink>
                    </span>
                  )}
                  {judgements.map((j) => (
                    <span key={j.fact_id} className="[overflow-wrap:anywhere]">
                      A judgement on {plainText(j.title)} waits for an owner or admin.{" "}
                      <AppLink href={`/clients/${client.id}/grants/applications/${j.application_id}#judge-${j.requirement_id}`}>Open the judgement</AppLink>
                    </span>
                  ))}
                </span>
              )}
            </Row>
            <Row term="Documents">
              {documentCount > 0 ? <>{plural(documentCount, "document")} linked. <AppLink href={`${base}/documents`}>Open documents</AppLink></> : "None yet. The last onboarding step uploads them; facts read from them come here to review."}
            </Row>
            <Row term="Applications">
              {applications.all > 0 ? (
                <>
                  {applications.open > 0 ? `${plural(applications.open, "open application")}, ${formatCount(applications.all)} in all.` : `None open, ${formatCount(applications.all)} in all.`}{" "}
                  <AppLink href={`${base}/applications`}>See the applications</AppLink>
                </>
              ) : (
                "None yet. They start from Find grants once the profile has the facts eligibility checks need."
              )}
            </Row>
          </dl>
        </Section>
      </div>
      {admin && !workspace.archived && (
        <Section id="settings" title="Workspace settings">
          <div className="grid min-w-0 gap-8 md:grid-cols-2">
            <StaffForm workspaceId={workspace.id} staff={team.filter((m) => m.role === "staff").map((m) => ({ userId: m.userId, email: m.email }))} chosen={workspace.staff} />
            <PrimaryContactForm
              workspaceId={workspace.id}
              contacts={contactChoices}
              current={workspace.contact?.id ?? null}
            />
          </div>
          <div className="border-t pt-4">
            <ArchiveControl workspaceId={workspace.id} company={workspace.company} />
          </div>
        </Section>
      )}
    </div>
  );
}

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
      <dt className="text-sm font-medium">{term}</dt>
      <dd className="text-sm text-muted-foreground">{children}</dd>
    </div>
  );
}

// The one thing to do next while no grant is pursued (Task 38: once one is, the guide's Next step card): start onboarding, fill what
// eligibility checks still need (at its step), confirm those that were entered, then find grants. Each says where its result lands.
function nextStep({ base, company, started, missing, unconfirmed }: { base: string; company: string; started: boolean; missing: readonly FactKey[]; unconfirmed: number }) {
  const at = (i: number) => `Step ${i + 1} of ${ONBOARDING_STEPS.length}: ${ONBOARDING_STEPS[i]!.words}`;
  if (!started) {
    return {
      title: at(0),
      text: "Enter what the company is, where it is and when it was founded. Each answer is saved as a fact in Evidence, unconfirmed until someone confirms how they checked it.",
      href: `${base}/onboarding/${ONBOARDING_STEPS[0]!.key}`,
      action: "Start onboarding",
    };
  }
  if (missing.length > 0) {
    const i = stepOf(missing[0]!);
    return {
      title: at(i),
      text: `Eligibility checks still need ${missing.map((key) => FACT_CATALOGUE[key].label.toLowerCase()).join(", ")}. Answers are saved as facts in Evidence.`,
      href: `${base}/onboarding/${ONBOARDING_STEPS[i]!.key}`,
      action: "Continue onboarding",
    };
  }
  if (unconfirmed > 0) {
    return {
      title: "Confirm the facts",
      text: "Eligibility checks decide on confirmed facts only. In Evidence, confirm each one with a note on how you checked it, or correct or reject it.",
      href: `${base}/evidence`,
      action: "Review facts",
    };
  }
  return {
    title: noGrantWords(company), // ruling T38-d
    text: "The profile has every fact eligibility checks need. Find grants lists the open and upcoming grants and checks each against these facts.",
    href: `${base}/find`,
    action: `Find grants for ${company}`,
  };
}
