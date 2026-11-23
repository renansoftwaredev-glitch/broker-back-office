import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { Section } from "@/components/contact-sections";
import { GrantQueue } from "@/components/grants/manual-grant-form";
import { type ReviewItem, ReviewQueue, type RuleItem, RuleQueue } from "@/components/grants/requirement-editor";
import { TestDataTag } from "@/components/grants/test-data-note";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { dayIn, plural } from "@/lib/format";
import { evidencePages, loadReviewQueue, type ProgramCheck } from "@/lib/grants/data";
import { DOC_TYPE_WORDS, WAITING_WORDS } from "@/lib/grants/knowledge/words";
import { CHECK_WORDS, flagWords } from "@/lib/grants/program-words";
import { ruleSummary } from "@/lib/grants/rule-form";
import { httpsUrl, plainText } from "@/lib/grants/search";
import { reviewSources } from "@/lib/grants/sentences";
import { dateWords } from "@/lib/grants/time";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Review" };

const count = (v: unknown) => (Array.isArray(v) ? v.length : 0);

// Review (grant spec §3.3, §8, §9.7, §9.8, §10; rulings T12-d, T13-l, T22-a): what waits for the agency's owners and admins, as the menu's
// count counts it (grant_review_counts). Grants entered by hand, each approved or rejected with a note after its official page is checked;
// staff rules, each decided on its own (a rejection's note reaches its author); requirement reviews of a grant's current version, approved
// here (the database refuses while official documents are missing, a rule waits or the grant changed, in GR007's, GR012's and GR013's words);
// grants entered by hand past their 30-day re-check; and the client's documents due for disposal (loadDueForDisposal exactly), confirmed on
// Retention; and staff judgements of `other` rules waiting for confirmation (fix round 1, M-1), each linking to its finding on the
// application, where it is confirmed or rejected. Task 26b: the rules drafted from approved funder research wait with the staff rules, so the
// page lists every item the menu's count counts. Task 38: the strategy briefs submitted for approval and the documents waiting for their
// licence check too (briefs_waiting, knowledge_waiting). Task 43b (ruling T43b-b): the programs staff checked against their official page,
// approved or rejected here like a grant entered by hand (Open or Upcoming only with that page's evidence, GR039); the approved programs whose
// page was flagged as changed; and the program leads not yet checked (programs_waiting, programs_flagged, candidates_waiting), the last two as
// lists to open. Task 44 (task-44-carries.md carries 3, 9 to 11): each grant entered by hand and each program says what staff recorded of its
// official page beside Approve and Reject (the page, the sentence, the day seen, who may apply), with a link to its verification screen, where
// staff record the check; a refusal for want of it says so; a re-check due on an Open or Upcoming one waits for staff's new check instead of
// offering an approval that could only be refused; the flagged programs and the leads open their verification screens. Owners and admins only:
// staff get the house 404 before the plan is read, as on Retention;
// a client off the funding pack is a 404 and one without the grant desk the locked page.
export default async function ReviewPage({ params }: PageProps<"/clients/[clientId]/grants/review">) {
  const client = await getClient(parseId((await params).clientId));
  if (client.pack_key !== "funding") notFound();
  const admin = canManageBilling(await getMemberRoles(), client.agency_id);
  if (!admin) notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={admin} />;
  const [q, team] = await Promise.all([loadReviewQueue(await createServerSupabase(), client.agency_id, client.id), getClientTeam(client.id)]);
  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const base = `/clients/${client.id}/grants`;
  const day = (iso: string | null) => (iso ? dayIn(iso, client.timezone) : "");
  const checkHref = (id: number) => `${base}/programs/grant/${id}`;
  // what staff recorded of the official page, beside the decision (carry 10), or that nothing is yet (carry 9)
  const checkOf = (id: number, c: ProgramCheck | null) => (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-md bg-muted px-3 py-2 text-sm">
      {c ? (
        <>
          <p className="font-medium">
            Staff&apos;s check: {CHECK_WORDS[c.status_set as keyof typeof CHECK_WORDS] ?? "recorded"}, on {day(c.verified_at)} by {emails.get(c.verified_by) ?? "a former team member"}
          </p>
          {evidencePages(c.evidence).map((e) => (
            <p key={e.url} className="[overflow-wrap:anywhere]">
              {e.quote ? <>&ldquo;{e.quote}&rdquo; </> : "No sentence pasted. "}
              <a href={e.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                {e.url}<span className="sr-only"> (opens in a new tab)</span>
              </a>
              {e.seenAt ? `, seen ${day(e.seenAt)}` : ", no day seen"}
            </p>
          ))}
          {c.for_profit_quote && <p className="[overflow-wrap:anywhere]">Who may apply: &ldquo;{c.for_profit_quote}&rdquo;</p>}
          {c.contact_note && <p className="[overflow-wrap:anywhere]">Program office: {c.contact_note}</p>}
        </>
      ) : (
        <p>No check of its official page is recorded yet. Staff record it on its verification screen.</p>
      )}
      <AppLink href={checkHref(id)} className="w-fit">Open its verification screen</AppLink>
    </div>
  );

  const rules: RuleItem[] = q.rules.map((r) => ({
    id: r.id, grantTitle: plainText(r.title), grantHref: `${base}/${r.opportunity_id}/requirements`, quote: r.requirement_text, summary: ruleSummary(r.kind, r.rule),
    strict: r.severity === "adjustable" || r.kind === "request_range" ? "Can be adjusted" : "Must be met",
    cite: { href: httpsUrl(r.citation_url), section: r.citation_section }, again: r.review_state === "approved", testData: r.data_origin !== "live",
    drafted: r.drafted, note: r.drafted ? r.review_note : null, // Task 26b: a rule drafted from the funder research
  }));
  const reviews: ReviewItem[] = q.reviews.map((r) => ({
    id: r.id, grantTitle: plainText(r.grant.title), grantHref: `${base}/${r.opportunity_id}`, reviewHref: `${base}/${r.opportunity_id}/requirements`,
    read: count(r.sources_read), total: reviewSources(r.grant).length, missing: count(r.missing_sources), resolved: r.eligibility_text_resolved,
    complete: r.outcome === "complete", note: r.outcome_note, saved: day(r.reviewed_at), testData: r.grant.data_origin !== "live", // F4 (Task 25)
  }));
  const waiting = q.grants.length + q.programs.length + rules.length + reviews.length + q.rechecks.length + q.flagged.length + q.leads.length
    + q.disposals.length + q.judgements.length + q.research.length + q.briefs.length + q.knowledge.length;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Review"
        intro="What waits for an owner or admin: grants entered by hand and programs staff checked against their official page, the rules staff wrote or the funder research drafted, requirement reviews, funder research and strategy briefs to approve, documents whose licence nobody has checked, staff judgements to confirm, grants due for their re-check, programs whose page changed, program leads not yet checked and documents due for disposal."
        meta={waiting > 0 ? `${plural(waiting, "item")} waiting` : "Nothing waiting"}
      />

      <Section id="grants" title={`Grants waiting for review (${q.grants.length})`}>
        <p className="text-sm text-muted-foreground">Open each official page and check the grant against it. One marked Open or Upcoming is approved only once staff have recorded its check on its verification screen, with its sentence and the date they saw it; it then waits under Programs waiting for review. Approving verifies it until its re-check; rejecting tells its author what was missing.</p>
        <GrantQueue
          clientId={client.id}
          items={q.grants.map((g) => ({ id: g.id, title: plainText(g.title), funder: g.funder_name ? plainText(g.funder_name) : null, officialUrl: httpsUrl(g.official_url), when: `Entered ${day(g.created_at)}`,
            check: checkOf(g.id, null), checkHref: checkHref(g.id) }))}
          empty="No grant entered by hand waits for review."
        />
      </Section>

      {/* Task 43b (spec §12.2 step 3; ruling T43b-b): a program staff checked is approved or rejected here, as the notice of Task 43a says */}
      <Section id="programs" title={`Programs waiting for review (${q.programs.length})`}>
        <p className="text-sm text-muted-foreground">Staff checked each program against its official page; what they recorded is beside it. Compare it with that page, then approve it or reject it. Rejecting tells its author what was missing.</p>
        <GrantQueue
          clientId={client.id}
          // Task 48a (M-3): a waiting program whose page changed says so, so a refused approval's real gap (a newer check) is in view
          items={q.programs.map((g) => ({ id: g.id, title: plainText(g.title), funder: g.funder_name ? plainText(g.funder_name) : null, officialUrl: httpsUrl(g.official_url), when: `Entered ${day(g.created_at)}`,
            check: (
              <>
                {g.flag && <p className="text-sm font-medium [overflow-wrap:anywhere]">Flagged {day(g.flag.at)}: {flagWords(g.flag.flags, g.flag.pageSays)}</p>}
                {checkOf(g.id, g.check)}
              </>
            ),
            checkHref: checkHref(g.id) }))}
          empty="No program waits for review."
        />
      </Section>

      <Section id="rules" title={`Rules waiting for a decision (${rules.length})`}>
        <p className="text-sm text-muted-foreground">Each rule quotes the funder&apos;s sentence it comes from. Check the rule says what the sentence says.</p>
        <RuleQueue clientId={client.id} items={rules} />
      </Section>

      <Section id="reviews" title={`Requirement reviews waiting for approval (${reviews.length})`}>
        <p className="text-sm text-muted-foreground">Approve a review once every official source is read and every rule on its grant is decided. Every open application on the grant is then checked again.</p>
        <ReviewQueue clientId={client.id} items={reviews} />
      </Section>

      {/* Phase 3 Task 26 (spec §15.2, §16.1): each grant's funder research waiting for approval opens its Funder research page */}
      <Section id="research" title={`Research waiting for approval (${q.research.length})`}>
        <p className="text-sm text-muted-foreground">Open each grant&apos;s funder research, check its statements against the funder&apos;s sentences, then approve it there. Approving drafts the grant&apos;s eligibility rules for the requirement review.</p>
        {q.research.length === 0 ? (
          <p className="text-sm text-muted-foreground">No funder research waits for approval.</p>
        ) : (
          <ul className="flex flex-col" aria-label="Research waiting for approval">
            {q.research.map((f) => (
              <li key={f.id} className="flex min-w-0 flex-col gap-0.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                <AppLink href={`${base}/${f.opportunityId}/research`} className="w-fit font-medium [overflow-wrap:anywhere]">{plainText(f.title) || "A grant"}</AppLink>
                {f.dataOrigin !== "live" && <TestDataTag />}
                <span className="text-sm text-muted-foreground">
                  Built {day(f.builtAt)}{f.read < f.total ? ` · ${f.read} of ${f.total} sections read` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {/* Task 38 (spec §14, §16.1; ruling T38-f): each brief submitted for approval opens its Strategy page, where it is approved */}
      <Section id="briefs" title={`Briefs waiting for approval (${q.briefs.length})`}>
        <p className="text-sm text-muted-foreground">Open each strategy brief, check its statements against their sources, then approve it there with a recommendation.</p>
        {q.briefs.length === 0 ? (
          <p className="text-sm text-muted-foreground">No strategy brief waits for approval.</p>
        ) : (
          <ul className="flex flex-col" aria-label="Briefs waiting for approval">
            {q.briefs.map((b) => (
              <li key={b.id} className="flex min-w-0 flex-col gap-0.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                <AppLink href={`/clients/${b.clientId}/grants/applications/${b.applicationId}/strategy`} className="w-fit font-medium [overflow-wrap:anywhere]">
                  {plainText(b.title) || "A grant"}
                </AppLink>
                {b.testData && <TestDataTag />}
                <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{b.company} · submitted {day(b.submittedAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {/* Task 38 (spec §7.2, §16.1; ruling T38-f): what the Knowledge page labels Waiting for licence review, for whoever may check it */}
      <Section id="knowledge" title={`Knowledge items waiting for licence review (${q.knowledge.length})`}>
        <p className="text-sm text-muted-foreground">{WAITING_WORDS.tip} Open each on Knowledge and record what its licence allows.</p>
        {q.knowledge.length === 0 ? (
          <p className="text-sm text-muted-foreground">No document waits for its licence check.</p>
        ) : (
          <ul className="flex flex-col" aria-label="Knowledge items waiting for licence review">
            {/* shortcut: the Knowledge page lists the first KNOWLEDGE_LIST_MAX items, so a link past 100 waiting items finds no row; add a filter when an agency holds that many */}
            {q.knowledge.map((k) => (
              <li key={k.id} className="flex min-w-0 flex-col gap-0.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                <AppLink href={`${base}/knowledge#knowledge-item-${k.id}`} className="w-fit font-medium [overflow-wrap:anywhere]">{k.title}</AppLink>
                {k.data_origin !== "live" && <TestDataTag />}
                <span className="text-sm text-muted-foreground">
                  {DOC_TYPE_WORDS[k.doc_type] ?? "Document"} · {k.owner_agency_id === null ? "shared with every agency" : "your agency's"} · added {day(k.created_at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="judgements" title={`Judgements waiting for confirmation (${q.judgements.length})`}>
        <p className="text-sm text-muted-foreground">Staff judge by hand the requirements that fit no standard rule. Open each on its application to confirm it with what you checked, or reject it with why.</p>
        {q.judgements.length === 0 ? (
          <p className="text-sm text-muted-foreground">No judgement waits for confirmation.</p>
        ) : (
          <ul className="flex flex-col" aria-label="Judgements waiting for confirmation">
            {q.judgements.map((j) => (
              <li key={j.fact_id} className="flex min-w-0 flex-col gap-0.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                <span className="font-medium [overflow-wrap:anywhere]">{plainText(j.requirement_text)}</span>
                <span className="text-sm [overflow-wrap:anywhere]">{j.claim}</span>
                {j.testData && <TestDataTag />}
                <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                  {plainText(j.title)} · recorded by {j.created_by ? (emails.get(j.created_by) ?? "a former team member") : "a former team member"}, {day(j.created_at)}
                </span>
                <AppLink href={`${base}/applications/${j.application_id}#judge-${j.requirement_id}`} className="w-fit text-sm" aria-label={`Open the judgement: ${plainText(j.requirement_text)}`}>
                  Open the judgement
                </AppLink>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="rechecks" title={`Re-checks due (${q.rechecks.length})`}>
        <p className="text-sm text-muted-foreground">A grant entered by hand shows Unverified once its re-check is due: 30 days after its review, or 7 days or less after its official page was seen when it is marked Open or Upcoming. One marked Open or Upcoming needs staff&apos;s new check of its official page first; it then waits under Programs waiting for review. Approve a Closed one again here once you have checked its page.</p>
        <GrantQueue
          clientId={client.id}
          again
          // carry 11: an Open or Upcoming one needs staff's new check of its page first (its old evidence is refused, GR039 or GR056)
          items={q.rechecks.map((g) => ({ id: g.id, title: plainText(g.title), funder: g.funder_name ? plainText(g.funder_name) : null, officialUrl: httpsUrl(g.official_url), when: `Re-check due ${day(g.recheck_due)}`,
            checkHref: checkHref(g.id), waiting: g.source_status === "open" || g.source_status === "upcoming" }))}
          empty="No grant is due for its re-check."
        />
      </Section>

      {/* Task 43b (ruling T43b-b): approved programs whose official page was flagged as changed; a newer check, then an approval, clears it */}
      <Section id="flagged" title={`Programs whose page changed (${q.flagged.length})`}>
        <p className="text-sm text-muted-foreground">Each program&apos;s official page changed after it was approved. An Open or Upcoming one shows as Unverified in the Grant Finder until it is checked again and approved. Staff check the page again; it then waits under Programs waiting for review.</p>
        {q.flagged.length === 0 ? (
          <p className="text-sm text-muted-foreground">No program&apos;s page has changed.</p>
        ) : (
          <ul className="flex flex-col" aria-label="Programs whose page changed">
            {q.flagged.map((f) => (
              <li key={f.opportunity_id} className="flex min-w-0 flex-col gap-0.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                <AppLink href={`${base}/${f.opportunity_id}`} className="w-fit font-medium [overflow-wrap:anywhere]">{plainText(f.grant.title) || "A program"}</AppLink>
                {f.grant.data_origin !== "live" && <TestDataTag />}
                <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                  Flagged {day(f.flagged_at)} · {flagWords(f.flags)}
                </span>
                <AppLink href={checkHref(f.opportunity_id)} className="w-fit text-sm" aria-label={`Open its verification screen: ${plainText(f.grant.title) || "a program"}`}>
                  Open its verification screen
                </AppLink>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {/* Task 43b (ruling T43b-b): program leads new or in review; a lead is never a grant until staff check it against its official page */}
      <Section id="leads" title={`Program leads to check (${q.leads.length})`}>
        <p className="text-sm text-muted-foreground">Programs someone found but nobody has checked against the program&apos;s own official page yet. Any staff member checks each one on <AppLink href={`${base}/programs`}>Programs to verify</AppLink>; once checked, it waits under Programs waiting for review. A lead is never shown as a grant.</p>
        {q.leads.length === 0 ? (
          <p className="text-sm text-muted-foreground">No program lead waits to be checked.</p>
        ) : (
          <ul className="flex flex-col" aria-label="Program leads to check">
            {q.leads.map((l) => {
              const links = [["Official page", httpsUrl(l.official_url)], ["Where it was found", httpsUrl(l.lead_url)]] as const;
              return (
                <li key={l.id} className="flex min-w-0 flex-col gap-0.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                  <AppLink href={`${base}/programs/${l.id}`} className="w-fit font-medium [overflow-wrap:anywhere]">{plainText(l.title)}</AppLink>
                  <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{[l.funder_name ? plainText(l.funder_name) : null, `added ${day(l.created_at)}`].filter(Boolean).join(" · ")}</span>
                  {links.map(([label, href]) => href && (
                    <a key={label} href={href} target="_blank" rel="noopener noreferrer" className="w-fit text-sm underline underline-offset-2">
                      {label}
                      <span className="sr-only"> for {plainText(l.title)} (opens in a new tab)</span>
                    </a>
                  ))}
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section id="disposals" title={`Documents due for disposal (${q.disposals.length})`}>
        {q.disposals.length === 0 ? (
          <p className="text-sm text-muted-foreground">No grant document of this client is due for disposal.</p>
        ) : (
          <>
            <ul className="flex flex-col">
              {q.disposals.map((d) => (
                <li key={d.vault_document_id} className="flex min-w-0 flex-col gap-0.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                  <span className="font-medium [overflow-wrap:anywhere]">{d.file_name}</span>
                  <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{d.company}{d.keep_until ? ` · kept until ${dateWords(d.keep_until)}` : ""}</span>
                </li>
              ))}
            </ul>
            <p className="text-sm">
              Confirm each disposal, with your note, on <AppLink href={`${base}/retention`}>Retention</AppLink>.
            </p>
          </>
        )}
      </Section>
    </div>
  );
}
