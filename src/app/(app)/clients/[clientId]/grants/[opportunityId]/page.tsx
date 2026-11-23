import Link from "next/link";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { cache } from "react";
import { AppLink } from "@/components/app-link";
import { Details, Section } from "@/components/contact-sections";
import { CheckForCustomer } from "@/components/grants/check-for-customer";
import { DeadlineCitation, SourceLine, SourceLink } from "@/components/grants/source-line";
import { StatusBadge } from "@/components/grants/status-badge";
import { Termed } from "@/components/grants/term-tip";
import { TestDataNote } from "@/components/grants/test-data-note";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { dayIn, formatCount, formatMoneyShort, humanize } from "@/lib/format";
import { whatChanged } from "@/lib/grants/check-service";
import { APPLICANT_CODES } from "@/lib/grants/codes";
import { loadGrant, loadGrantAiRule, loadResearchApproval, loadWorkspaceNames } from "@/lib/grants/data";
import { queueDetailFetch } from "@/lib/grants/detail-fetch";
import { TERM_TOOLTIPS } from "@/lib/grants/guide/words";
import { awardWords, deadlineSourceWords, detailDue, httpsUrl, INSTRUMENT_WORDS, type Instrument, originWords, plainText, requirementState, sourceName, sourceText } from "@/lib/grants/search";
import { effectiveDeadline, grantStatus, readsAsPosted, type StatusInput } from "@/lib/grants/status";
import { RULE_WORDS } from "@/lib/grants/research/ai-rule";
import { dateWords } from "@/lib/grants/time";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";

const getGrant = cache(async (opportunityId: number, agencyId: number, clientId: number) => loadGrant(await createServerSupabase(), opportunityId, { agencyId, clientId }));

export async function generateMetadata({ params }: PageProps<"/clients/[clientId]/grants/[opportunityId]">) {
  const { clientId, opportunityId } = await params;
  const client = await getClient(parseId(clientId));
  const grant = client.pack_key === "funding" ? await getGrant(parseId(opportunityId), client.agency_id, client.id) : null;
  return { title: grant ? plainText(grant.record.title) || "Grant" : "Grant" };
}

const DECISION: Readonly<Record<string, string>> = { eligible: "Eligible", ineligible: "Ineligible", needs_verification: "Needs verification" };
const GRANT_PURPOSE =
  "Check a customer against this grant using what its record states (who may apply, the award, cost share and its Assistance Listing); Funder research reads its NOFO.";
const yesNo = (v: boolean | null, yes: string, no: string) => (v === null ? "Not stated" : v ? yes : no);

// A grant's page (grant spec §6, §9.4, §10; F2, F4, R1, R3; rulings T13-j, T15 Minor 7, T21-c, T21-d): its status with the reason, its
// deadline as deadlineWords gives it (the agency's approved review's stated deadline first), where it comes from, every field, the
// source's text as plain paragraphs, its attachments and links (https only, opening apart from the app), the requirements with their
// citations, the eligibility text with its review state, the change history, and the customers checked that the viewer reaches. "Check
// eligibility for" lists only the workspaces the viewer reaches and starts an application; a closed grant shows "Closed on <date>" instead.
// Test data carries a banner and never says Open or verified (F4). A live Grants.gov record read in full over 24 hours ago is read again
// after the page is sent (after(): the render never writes). A record the caller does not read, or another agency's, is the house 404.
export default async function GrantPage({ params }: PageProps<"/clients/[clientId]/grants/[opportunityId]">) {
  const { clientId, opportunityId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  const admin = canManageBilling(await getMemberRoles(), client.agency_id);
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={admin} />;
  const grant = await getGrant(parseId(opportunityId), client.agency_id, client.id);
  if (!grant) notFound();
  const { record: r, requirements, changes, review, applications, related, deadlineKind } = grant;
  const now = new Date();
  if (detailDue(r, now)) after(() => queueDetailFetch(r.id, now));
  const supabase = await createServerSupabase();
  const [workspaces, aiRule, research, team] = await Promise.all([
    loadWorkspaceNames(supabase, client.id), loadGrantAiRule(supabase, r.id, client.agency_id), loadResearchApproval(supabase, r.id, client.agency_id), getClientTeam(client.id),
  ]);

  const reviewed = review?.approved_at && review.deadline_at && review.deadline_tz ? { at: review.deadline_at, tz: review.deadline_tz } : null;
  const citation = reviewed ? (review?.deadline_citation ?? null) as { quote?: unknown; url?: unknown } | null : null;
  const input = { ...r, reviewed_deadline: reviewed } as unknown as StatusInput; // the table's checks hold these unions
  const status = grantStatus(input, now);
  const program = r.record_type === "program";
  // as grant_application_start refuses it (private.grant_opportunity_closed): archived or past its archive date, closed, or posted past its deadline
  const closed = !program && (status.underlying === "historical" || (status.underlying === "closed" && (r.source_status === "closed" || readsAsPosted(r))));
  const due = effectiveDeadline(input);
  const closedOn = due ? dateWords(localDate(due.at, due.tz ?? "America/New_York")) : r.close_date ? dateWords(r.close_date) : null;
  const source = sourceName(r.source_key);
  const origin = originWords(r); // test data never names a real source; staff records read as staff's (fix round 1, Minors 2 and 3)
  const official = httpsUrl(r.official_url);
  const moreInfo = httpsUrl(r.additional_info_url);
  const attachments = (Array.isArray(r.attachments) ? r.attachments : []).map((a) => {
    const item = (a !== null && typeof a === "object" && !Array.isArray(a) ? a : {}) as Record<string, unknown>;
    return { name: typeof item.name === "string" && item.name.trim() ? plainText(item.name) : "Attachment", url: httpsUrl(item.url) };
  });
  const description = sourceText(r.description);
  const eligibility = sourceText(r.eligibility_text);
  const identity = [plainText(r.funder_name), r.opportunity_number && `Opportunity ${r.opportunity_number}`].filter(Boolean).join(" · ");
  const companyOf = new Map(workspaces.map((w) => [w.id, w.company]));
  const choices = workspaces.filter((w) => !w.archived);
  const base = `/clients/${client.id}/grants`;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        back={{ href: base, label: "Grant Finder" }}
        title={plainText(r.title)}
        // Task 38 (spec §13.1): what the screen is for, with the first use of each term of art explained; the funder and number go to the meta line
        intro={<Termed text={GRANT_PURPOSE} terms={TERM_TOOLTIPS} />}
        meta={
          <span className="flex flex-col gap-0.5">
            {identity && <span>{identity}</span>}
            <span><SourceLine sourceKey={r.source_key} dataOrigin={r.data_origin} retrievedAt={r.retrieved_at} lastVerifiedAt={r.last_verified_at} timeZone={client.timezone} /></span>
          </span>
        }
        // Phase 3 Task 16: the funder's documents, its AI rule and its past awards (spec §16.1)
        actions={<Link href={`${base}/${r.id}/research`} className={buttonVariants({ variant: "outline" })}>Funder research</Link>}
      />
      <TestDataNote dataOrigin={r.data_origin} source={source} />

      <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Section id="status" title="Status and deadline">
          <StatusBadge status={status} lastVerifiedAt={r.last_verified_at} timeZone={client.timezone} />
          <p className="text-sm">{program ? "A program, not an opportunity: it has no deadline of its own." : deadlineSourceWords(input, r)}</p>
          {/* Task 45 (ruling T45-b): the source does not say which deadline its date is */}
          {!program && deadlineKind === "loi" && (due || r.close_date) && <p className="text-sm">This date may be the letter-of-intent deadline. Check the official page.</p>}
          {!program && citation && typeof citation.quote === "string" && <DeadlineCitation quote={citation.quote} url={citation.url} />}
          {r.close_date_text && <p className="text-sm text-muted-foreground">The source&apos;s own words: “{plainText(r.close_date_text)}”</p>}
          {r.source_key === "staff" && (
            // Task 22 (spec §9.7): a grant entered by hand, and its owner's or admin's review with the note its author reads
            <p className="text-sm [overflow-wrap:anywhere]">
              {r.review_state === "approved"
                ? `Approved by an owner or admin${r.reviewed_at ? ` on ${dayIn(r.reviewed_at, client.timezone)}` : ""}${r.review_note ? `: ${r.review_note}` : "."}${r.recheck_due ? ` Its re-check is due ${dayIn(r.recheck_due, client.timezone)}.` : ""}`
                : r.review_state === "rejected"
                  ? `Rejected in review${r.reviewed_at ? ` on ${dayIn(r.reviewed_at, client.timezone)}` : ""}${r.review_note ? `: ${r.review_note.replace(/[.!?]?$/, (end) => end || ".")}` : "."} To correct it, check its official page again and save the check; an owner or admin then reviews it again.`
                  : "Entered by staff and waiting for an owner's or admin's review against its official page."}
            </p>
          )}
          {/* Task 44: where staff record a check of a staff grant's official page (its re-check reminder and its rejection notice open this page) */}
          {r.source_key === "staff" && <AppLink href={`${base}/programs/grant/${r.id}`} className="w-fit text-sm">Check its official page</AppLink>}
          <div className="border-t pt-4">
            {closed ? (
              <div className="flex flex-col gap-1">
                <p className="font-medium">{closedOn ? `Closed on ${closedOn}` : "This grant is closed."}</p>
                <p className="text-sm text-muted-foreground">No new application can start on a closed grant. Customers already checked keep their result.</p>
              </div>
            ) : choices.length > 0 ? (
              <CheckForCustomer opportunityId={r.id} workspaces={choices.map((w) => ({ id: w.id, company: w.company }))} />
            ) : admin ? (
              <p className="text-sm text-muted-foreground">
                No grant customer to check yet. Add one under <AppLink href={`${base}/customers/new`}>Grant customers</AppLink>, then check it here.
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">No grant workspace is assigned to you. An owner or admin assigns staff to a customer&apos;s workspace.</p>
            )}
          </div>
        </Section>

        <Section id="checked" title="Customers checked">
          {applications.length > 0 ? (
            <ul className="flex flex-col">
              {applications.map((a) => (
                <li key={a.id} className="flex min-w-0 flex-col gap-0.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                  {/* Task 25: the check's result lands on the application (spec §9.4), so each customer opens it; RLS lists only those the viewer reaches */}
                  <AppLink href={`${base}/applications/${a.id}`} className="w-fit font-medium [overflow-wrap:anywhere]">{companyOf.get(a.workspace_id) ?? "A grant customer"}</AppLink>
                  <span className="text-sm text-muted-foreground">
                    {a.eligibility_decision ? DECISION[a.eligibility_decision] : "Not checked yet"} · {humanize(a.stage)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No customer you work with is checked against this grant yet.</p>
          )}
        </Section>
      </div>

      <Section id="about" title="About this grant">
        <Details
          items={[
            ["Funder", plainText(r.funder_name) || "Not stated"],
            ["Funding type", r.instruments.length > 0 ? r.instruments.map((i) => INSTRUMENT_WORDS[i as Instrument] ?? "Other funding").join(", ") : "Not stated"],
            ["Award range", awardWords(r.award_floor_cents, r.award_ceiling_cents)],
            ["Total funding", r.total_funding_cents === null ? "Not stated" : formatMoneyShort(r.total_funding_cents)],
            ["Expected awards", r.expected_awards === null ? "Not stated" : formatCount(r.expected_awards)],
            ["Cost sharing", yesNo(r.cost_sharing, "Required", "Not required")],
            ["Posting date", r.open_date ? dateWords(r.open_date) : "Not stated"],
            ["Locations", r.locations === null ? "Not stated" : r.locations.length > 0 ? r.locations.join(", ") : "None listed"],
            ["Assistance Listings", r.assistance_listings.length > 0 ? r.assistance_listings.join(", ") : "None listed"],
          ]}
        />
        {/* Phase 3 Task 16 (spec §15.10): the strictest AI rule in force for this agency's work on the grant; Funder research records it */}
        <p className="text-sm">
          Rule on AI-written text:{" "}
          {aiRule.stale && aiRule.effective !== "not_stated"
            ? <span className="font-medium text-warning">Recorded as {RULE_WORDS[aiRule.effective].label}. {aiRule.checking}. Check it on Funder research.</span>
            : RULE_WORDS[aiRule.effective].label}
          {aiRule.effective === "not_stated" && <span className="text-muted-foreground"> (record it on Funder research before any section is drafted)</span>}
        </p>
        {/* Phase 3 Task 26 (spec §15.2): the agency's approval of the grant's current funder research; Task 28c (M-10): none yet, when none */}
        <p className="text-sm">
          {research === null
            ? "Funder research: none yet. Start it on Funder research."
            : research.approval
              ? `Research reviewed on ${dayIn(research.approval.at, client.timezone)} by ${team.find((m) => m.userId === research.approval!.by)?.email || "a former team member"}`
              : "Funder research: not reviewed yet. It is reviewed and approved on Funder research."}
        </p>
        {description.length > 0 && <Paragraphs title="Description" lines={description} />}
        {attachments.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <h3 className="text-sm font-medium">Attachments</h3>
            <ul className="flex flex-col gap-1 text-sm">
              {attachments.map((a, i) => (
                <li key={i} className="[overflow-wrap:anywhere]">{a.url ? <SourceLink href={a.url}>{a.name}</SourceLink> : <>{a.name} <span className="text-muted-foreground">(no secure link from the source)</span></>}</li>
              ))}
            </ul>
          </div>
        )}
        {(official || moreInfo) && (
          <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
            {official && <SourceLink href={official}>{origin.link}</SourceLink>}
            {moreInfo && <SourceLink href={moreInfo}>More from the funder</SourceLink>}
          </div>
        )}
      </Section>

      {program && (
        <Section id="opportunities" title="Opportunities under this listing">
          {related.length > 0 ? (
            <ul className="flex flex-col gap-1 text-sm">
              {related.map((o) => (
                <li key={o.id}><AppLink href={`${base}/${o.id}`}>{plainText(o.title)}</AppLink></li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No opportunity in the Grant Finder shares this listing&apos;s number.</p>
          )}
        </Section>
      )}

      <Section id="eligibility" title="Eligibility">
        <Details items={[["Eligible applicants", r.applicant_codes.length > 0 ? r.applicant_codes.map((c) => APPLICANT_CODES[c] ?? `Code ${c}`).join("; ") : "Not stated"]]} />
        {eligibility.length > 0 ? <Paragraphs title="The funder's eligibility text" lines={eligibility} /> : <p className="text-sm text-muted-foreground">The source gives no eligibility text.</p>}
        <p className="text-sm text-muted-foreground">
          {review === null
            ? "The official requirements are not reviewed for this version yet. Until an owner or admin approves a complete review, no check returns Eligible."
            : review.approved_at
              ? `Requirements reviewed for this version${review.reviewed_at ? ` on ${dayIn(review.reviewed_at, client.timezone)}` : ""}, approved on ${dayIn(review.approved_at, client.timezone)}${review.outcome === "complete" ? "" : " as incomplete"}.`
              : `A requirements review of this version is saved${review.reviewed_at ? ` (${dayIn(review.reviewed_at, client.timezone)})` : ""} and waits for an owner's or admin's approval.`}
        </p>
        {/* Task 22 (spec §9.8): the review is done for grants a customer is checked against, or the agency's own staff-entered grant */}
        {(applications.length > 0 || r.owner_agency_id === client.agency_id) && (
          <AppLink href={`${base}/${r.id}/requirements`} className="w-fit text-sm font-medium">
            {review?.approved_at ? "Open the requirement review" : "Review the official requirements"}
          </AppLink>
        )}
      </Section>

      <Section id="requirements" title="Requirements">
        {requirements.length > 0 ? (
          <ul className="flex flex-col">
            {requirements.map((q) => {
              const cite = httpsUrl(q.citation_url);
              const state = requirementState(q, r.content_hash, origin.fields);
              return (
                <li key={q.id} className="flex min-w-0 flex-col gap-1 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
                  <p className="text-sm font-medium [overflow-wrap:anywhere]">{q.requirement_text}</p>
                  <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                    {q.severity === "adjustable" ? "Can be adjusted" : "Must be met"} · {state} · Citation:{" "}
                    {cite ? <SourceLink href={cite}>{q.citation_section || "the source"}</SourceLink> : q.citation_section || "not given"}
                  </p>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No requirement is recorded from the source&apos;s fields yet. The funder&apos;s eligibility text above still applies.</p>
        )}
      </Section>

      <Section id="history" title="Change history">
        {changes.length > 0 ? (
          <ul className="flex flex-col">
            {changes.map((c) => (
              <li key={c.id} className="flex min-w-0 flex-col gap-0.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                <p className="text-sm">{whatChanged("opportunity_change", { fields: c.fields, detected_at: c.detected_at, source: origin.subject })}</p>
                {c.fields.includes("close_date") && (
                  <p className="text-sm text-muted-foreground">
                    Close date: {c.before_close ? dateWords(c.before_close) : "not stated"} to {c.after_close ? dateWords(c.after_close) : "not stated"}
                  </p>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{origin.unchanged}</p>
        )}
      </Section>
    </div>
  );
}

function Paragraphs({ title, lines }: { title: string; lines: string[] }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-sm font-medium">{title}</h3>
      <div className="flex max-w-[75ch] flex-col gap-2 text-sm [overflow-wrap:anywhere]">
        {lines.map((line, i) => (
          <p key={i}>{line}</p>
        ))}
      </div>
    </div>
  );
}
