import { notFound } from "next/navigation";
import { after } from "next/server";
import { cache } from "react";
import { AppLink } from "@/components/app-link";
import { Section } from "@/components/contact-sections";
import {
  type Deadline, type DraftedItem, DraftedRules, type ExtraItem, RequirementEditor, type ReviewItem, ReviewQueue, type RuleItem, RuleQueue, type SentenceItem,
} from "@/components/grants/requirement-editor";
import type { SourceItem } from "@/components/grants/review-sources";
import { TestDataNote } from "@/components/grants/test-data-note";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { dayIn, plural } from "@/lib/format";
import { type AgencyRule, loadRequirementReview } from "@/lib/grants/data";
import { queueDetailFetch } from "@/lib/grants/detail-fetch";
import { decisionPrimary, ruleSummary } from "@/lib/grants/rule-form";
import { detailDue, httpsUrl, plainText, sourceName } from "@/lib/grants/search";
import { eligibilityTooLong, reviewSentences, reviewSources } from "@/lib/grants/sentences";
import { zonedParts } from "@/lib/grants/time";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";

const getReview = cache(async (opportunityId: number, agencyId: number, clientId: number) =>
  loadRequirementReview(await createServerSupabase(), opportunityId, { agencyId, clientId }));

export async function generateMetadata({ params }: PageProps<"/clients/[clientId]/grants/[opportunityId]/requirements">) {
  const { clientId, opportunityId } = await params;
  const client = await getClient(parseId(clientId));
  const data = client.pack_key === "funding" ? await getReview(parseId(opportunityId), client.agency_id, client.id) : null;
  return { title: data ? `Requirement review: ${plainText(data.record.title)}` : "Requirement review" };
}

const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x !== null && typeof x === "object") : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");

// A staff or drafted rule's state, as the grant's page words it (T13-l: approved for an older version counts as waiting)
const stateOf = (q: AgencyRule, hash: string) =>
  q.review_state === "pending" ? "waiting for review" : q.approved_hash === hash ? "approved" : "approved for an earlier version: waiting for review again";

// The requirement review of a grant's current version (grant spec §7.1, §9.8, §10; R2, F2; rulings T13-l, T19-b, T19-c, T22-a, T22-b): the
// sources to read, the eligibility text sentence by sentence (each a rule or "no requirement"), the funder's stated deadline and a note;
// any member of the agency prepares it. Owners and admins decide each staff rule and approve the review here or on Review. A rule's author
// reads why it was rejected on its sentence. The review is done for grants a workspace is pursuing (spec §9.8): one a customer of this
// client the viewer works with is checked against, or the agency's own staff-entered grant; any other says so and links to its page. A
// record the caller does not read, or another agency's, is the house 404. Fix wave A: requirements from the other sources are added here
// (F-A2); a Grants.gov record never read in full says so, cannot be completed, and is asked for in full after the page is sent (F-A1, as
// the grant's page does); an eligibility text too long to review says so (Minor 6). Task 26b: the rules approving the funder research drafted
// are listed with their document and page, and wait among the owners' and admins' decisions beside the staff rules.
export default async function RequirementReviewPage({ params }: PageProps<"/clients/[clientId]/grants/[opportunityId]/requirements">) {
  const { clientId, opportunityId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  const admin = canManageBilling(await getMemberRoles(), client.agency_id);
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={admin} />;
  const data = await getReview(parseId(opportunityId), client.agency_id, client.id);
  if (!data) notFound();
  const { record: r, rules, fullReview: review, applications } = data;
  const base = `/clients/${client.id}/grants`;
  const title = plainText(r.title);
  const header = (
    <>
      <PageHeader
        back={{ href: `${base}/${r.id}`, label: title }}
        title="Requirement review"
        intro={`${title}. Every official source read and every eligibility sentence turned into a rule or marked as no requirement: until an owner or admin approves a complete review of this version, no check returns Eligible.`}
      />
      {/* Task 25 (F4, spec §6): a test record's review page carries the banner its own page does */}
      <TestDataNote dataOrigin={r.data_origin} source={sourceName(r.source_key)} />
    </>
  );
  if (r.owner_agency_id !== client.agency_id && applications.length === 0) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        {header}
        <Section id="pursued" title="No customer is pursuing this grant yet">
          <p className="text-sm">
            The requirement review is done for grants a customer is checked against. Check a customer on{" "}
            <AppLink href={`${base}/${r.id}`}>the grant&apos;s page</AppLink> first, then review its requirements.
          </p>
        </Section>
      </div>
    );
  }

  const now = new Date();
  if (detailDue(r, now)) after(() => queueDetailFetch(r.id, now));
  const unreadRecord = r.source_key === "grants_gov" && r.detail_retrieved_at === null; // F-A1: a search hit only
  const read = list(review?.sources_read);
  const missing = list(review?.missing_sources);
  const sources: SourceItem[] = reviewSources(r).map((s) => {
    const same = (x: Record<string, unknown>) => (x.url ?? null) === s.url && x.name === s.name;
    const wasRead = read.find(same);
    const wasMissing = missing.find(same);
    return { ...s, state: wasRead ? "read" : wasMissing ? "missing" : "unread", retrievedOn: str(wasRead?.retrieved_on), reason: str(wasMissing?.reason) };
  });
  const none = new Set(list(review?.no_requirement).map((n) => str(n.quote)));
  const quotes = reviewSentences(r.eligibility_text);
  // Task 26b: only a staff rule resolves a sentence (the database's rule, task-25-review.md §5); drafted rules are listed on their own
  const staffRules = rules.filter((q) => q.origin === "staff");
  const sentences: SentenceItem[] = quotes.map((quote) => {
    const own = staffRules.filter((q) => q.requirement_text === quote);
    const live = own.filter((q) => q.review_state !== "rejected");
    return {
      quote,
      resolution: live.length > 0 ? "existing" : none.has(quote) ? "none" : "open",
      rules: live.map((q) => ({ id: q.id, summary: ruleSummary(q.kind, q.rule), state: stateOf(q, r.content_hash) })),
      rejected: own.filter((q) => q.review_state === "rejected").map((q) => ({ id: q.id, summary: ruleSummary(q.kind, q.rule), note: q.review_note })),
    };
  });
  // F-A2: the staff rules that quote no sentence came from another source
  const extras: ExtraItem[] = staffRules.filter((q) => !quotes.includes(q.requirement_text)).map((q) => ({
    id: q.id, quote: q.requirement_text, summary: ruleSummary(q.kind, q.rule), section: q.citation_section,
    state: q.review_state === "rejected" ? "rejected" : stateOf(q, r.content_hash), rejected: q.review_state === "rejected", rejectedNote: q.review_note,
  }));
  // Task 26b (spec §8.3 step 4): the rules approving the funder research drafted, decided or not
  const drafted: DraftedItem[] = rules.flatMap((q) => (q.drafted ? [{
    id: q.id, summary: ruleSummary(q.kind, q.rule), quote: q.requirement_text, href: httpsUrl(q.citation_url), drafted: q.drafted, note: q.review_note,
    state: q.review_state === "rejected" ? "rejected" : stateOf(q, r.content_hash), rejected: q.review_state === "rejected",
  }] : []));
  const citation = (review?.deadline_citation ?? null) as Record<string, unknown> | null;
  const deadline: Deadline = review?.deadline_at && review.deadline_tz
    ? { ...zonedParts(review.deadline_at, review.deadline_tz), tz: review.deadline_tz, quote: str(citation?.quote), url: str(citation?.url) }
    : { date: "", time: "", tz: "", quote: "", url: "" };

  // what the saved review says of this version
  const resolved = sentences.filter((s) => s.resolution !== "open").length;
  const unread = sources.filter((s) => s.state === "unread").length;
  const gaps = [
    missing.length > 0 && `${plural(missing.length, "source")} could not be got`,
    unread > 0 && `${plural(unread, "source")} not read yet`,
    resolved < sentences.length && `${plural(sentences.length - resolved, "sentence")} not resolved`,
  ].filter(Boolean);
  const reviewHref = `${base}/${r.id}/requirements`;
  const waitingRules: RuleItem[] = rules
    .filter((q) => q.review_state === "pending" || (q.review_state === "approved" && q.approved_hash !== r.content_hash))
    .map((q) => ({
      id: q.id, grantTitle: title, grantHref: `${base}/${r.id}`, quote: q.requirement_text, summary: ruleSummary(q.kind, q.rule),
      strict: q.severity === "adjustable" || q.kind === "request_range" ? "Can be adjusted" : "Must be met",
      cite: { href: httpsUrl(q.citation_url), section: q.citation_section }, again: q.review_state === "approved",
      drafted: q.drafted, note: q.drafted ? q.review_note : null,
    }));
  const waitingReview: ReviewItem[] = review && !review.approved_at
    ? [{
        id: review.id, grantTitle: title, grantHref: `${base}/${r.id}`, reviewHref, read: read.length, total: sources.length, missing: missing.length,
        resolved: resolved === sentences.length, complete: review.outcome === "complete", note: review.outcome_note, saved: review.reviewed_at ? dayIn(review.reviewed_at, client.timezone) : "",
      }]
    : [];

  // Task 28c (T26b M-8; fix round 1, T28c-a): exactly one primary action in each state, the next step (decisionPrimary)
  const primary = decisionPrimary({ admin, rulesWaiting: waitingRules.length > 0, reviewWaiting: waitingReview.length > 0 });

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {header}
      <Section id="summary" title="This version's review">
        {unreadRecord && (
          <p className="text-sm font-medium">
            The full record has not been read from Grants.gov yet, so its applicant types, eligibility text and documents are not here. The review can
            be saved but not completed until it is read. It was asked for when this page opened; open the page again later.
          </p>
        )}
        {review ? (
          <>
            <p className="text-sm">
              <span className="font-medium">{review.outcome === "complete" ? "Complete" : "Incomplete"}</span>
              {review.outcome === "complete" ? ": every source read and every sentence resolved." : gaps.length > 0 ? `: ${gaps.join("; ")}.` : "."}
            </p>
            <p className="text-sm text-muted-foreground">
              {review.reviewed_at ? `Saved ${dayIn(review.reviewed_at, client.timezone)}. ` : ""}
              {review.approved_at ? `Approved ${dayIn(review.approved_at, client.timezone)}: every check of this version reads these rules.` : "Waiting for an owner's or admin's approval."}
            </p>
          </>
        ) : (
          <p className="text-sm">Not saved yet for this version. Read every source and resolve every sentence, then save the review.</p>
        )}
      </Section>

      {admin && (waitingRules.length > 0 || waitingReview.length > 0) && (
        <Section id="decisions" title="Your decisions">
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Rules waiting for a decision</h3>
            <RuleQueue clientId={client.id} items={waitingRules} showGrant={false} primary={primary === "rules"} />
          </div>
          {waitingReview.length > 0 && (
            <div className="flex flex-col gap-2 border-t pt-4">
              <h3 className="text-sm font-medium">The review</h3>
              <ReviewQueue clientId={client.id} items={waitingReview} showGrant={false} primary={primary === "review"} />
            </div>
          )}
        </Section>
      )}

      {drafted.length > 0 && (
        <Section id="drafted" title="Rules drafted from the funder research">
          <p className="text-sm text-muted-foreground">
            Approving the funder research drafted these rules from the funder&apos;s documents. An owner or admin decides each one, as with the
            rules staff write, before the review can be approved.
          </p>
          <DraftedRules items={drafted} />
        </Section>
      )}

      <RequirementEditor
        clientId={client.id}
        opportunityId={r.id}
        contentHash={r.content_hash}
        sources={sources}
        sentences={sentences}
        extras={extras}
        textTooLong={eligibilityTooLong(r.eligibility_text)}
        codes={r.applicant_codes}
        closeDate={r.close_date}
        deadline={deadline}
        outcomeNote={review?.outcome_note ?? ""}
        today={localDate(new Date(), client.timezone)}
        primary={primary === "save"}
      />
    </div>
  );
}
