import { TriangleAlert } from "lucide-react";
import { notFound } from "next/navigation";
import { Fragment, type ReactNode } from "react";
import { Collapsible } from "@/components/collapsible";
import { Section } from "@/components/contact-sections";
import { AiRuleForm } from "@/components/grants/ai-rule-form";
import { AiRuleList } from "@/components/grants/ai-rule-panel";
import { ServicesForm } from "@/components/grants/services-form";
import { SourceApproveForm } from "@/components/grants/source-approve-form";
import { SourceLink } from "@/components/grants/source-line";
import { UnscannedPolicyForm } from "@/components/grants/unscanned-policy-form";
import { WatchedPageForm, WatchedPageToggle } from "@/components/grants/watched-page-form";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { Chip } from "@/components/ui/chip";
import { DataList } from "@/components/ui/data-list";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { formatCount, formatDateTime, plural } from "@/lib/format";
import { stateName } from "@/lib/funding/rules";
import { costWords, workflowWords } from "@/lib/grants/costs";
import { loadFunderAiRules, loadSourcesView, type SourceView } from "@/lib/grants/data";
import { EXPENSE_TYPES } from "@/lib/grants/discovery/services";
import { STATES } from "@/lib/grants/facts";
import { EXPENSE_WORDS, WATCH_OFF, watchCheckWords } from "@/lib/grants/program-words";
import { nextStep, PLATFORM_TEAM_LINE, SETUP_RULE, SETUP_STEPS, type SetupOnlyKey } from "@/lib/grants/setup-steps";
import { errorWords, failureWords, groupFailures, needsAttention, skippedWords, type SourceKey, sourceStateView } from "@/lib/grants/sources";
import { DEADLINE_ZONES } from "@/lib/grants/time";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Sources" };

const NO_DEFAULT = "No official default: times not stated are shown as unknown"; // ruling T15-f
// FR-3 (L39): when a source no sync has tried yet is first read, so "Not synced yet" says what happens next
const FIRST_READ: Readonly<Record<string, string>> = {
  grants_gov: "the daily sync reads it", sam_listings: "the daily sync reads it", ca_grants_portal: "the daily sync reads it",
  usaspending: "funder research reads its award records when it needs them", nih_reporter: "funder research reads its award records when it needs them",
  nsf_awards: "funder research reads its award records when it needs them", official_documents: "funder research fetches a grant's documents when it runs",
};
// Usable with no approval (private.grant_source_usable): Phase 2's sources keep their Phase 2 behaviour, so only the new ones get the form
const PHASE_2_SOURCES: readonly string[] = ["grants_gov", "sam_listings", "staff"];
// fix round 5 (review-fix4.md m-B): the syncs that count the listings with no id (sync-sam.ts, sync-ca-portal.ts)
const COUNTED: readonly string[] = ["sam_listings", "ca_grants_portal"];
const upper = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
const zoneName = (tz: string) => DEADLINE_ZONES.find(([id]) => id === tz)?.[1] ?? tz;

// Setup text: `code` in backticks, an https address in them a link too.
function SetupText({ text }: { text: string }) {
  return text.split("`").map((part, i) =>
    i % 2 === 0 ? (
      <Fragment key={i}>{part}</Fragment>
    ) : part.startsWith("https://") ? (
      <SourceLink key={i} href={part}>{part}</SourceLink>
    ) : (
      <code key={i} className="rounded bg-muted px-1 font-mono text-[0.8125rem] [overflow-wrap:anywhere]">{part}</code>
    ),
  );
}

// `id`: a row the focus is sent to (the Terms row, after an approval)
function Row({ term, id, children }: { term: string; id?: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0 md:grid-cols-[12rem_1fr] md:gap-4">
      <dt className="text-sm font-medium">{term}</dt>
      <dd id={id} tabIndex={id ? -1 : undefined} className="min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function SourceCard({ s, clientId, timeZone, operator }: { s: SourceView; clientId: number; timeZone: string; operator: boolean }) {
  const staff = s.retrieval === "staff_entry";
  const state = sourceStateView(s, { needsKey: s.needsKey, keyPresent: s.keyPresent });
  const step = operator ? nextStep(s.key as SourceKey | SetupOnlyKey | "staff", { keyPresent: s.keyPresent, errorCode: s.errorCode }) : null; // T24-d
  const when = (iso: string | null) => (iso ? formatDateTime(iso, timeZone) : "Never");
  const test = s.rows.fixture + s.rows.simulated;
  return (
    <Section id={`source-${s.key}`} title={s.name} action={<Chip tone={state.tone} dot>{state.words.split(":")[0]}</Chip>}>
      {step && (
        <p className="text-sm">
          {step.words}{" "}
          <a href={`#setup-${step.step.id}`} className="font-medium underline underline-offset-2">
            Setup step {step.number}: {step.step.title.replace(/^Optional: |\.$/g, "")}
          </a>
        </p>
      )}
      {s.rows.live > 0 && test > 0 && (
        <p role="note" className="flex items-start gap-2 rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>
            Live records and test data are both stored for this source. Test data always shows as Test data and is never verified
            {operator ? ", but remove it before customers rely on this source." : "."}
          </span>
        </p>
      )}
      <dl className="flex flex-col">
        <Row term="State">
          {state.words}
          {state.words === "Not synced yet" && (
            <span className="block">
              {s.terms.approvedAt || PHASE_2_SOURCES.includes(s.key) ? `Nothing to do: ${FIRST_READ[s.key] ?? "it is read when it is needed"}.` : "Nothing is read from it until its terms are approved."}
            </span>
          )}
        </Row>
        {s.key === "grants_gov" && (
          <Row term="Simpler.Grants.gov key">{s.keyPresent ? "Set: the sync uses the Simpler.Grants.gov API" : "Not set: the sync uses the keyless Grants.gov API"}</Row>
        )}
        {s.needsKey && <Row term="Key">{s.keyPresent ? "Set" : "Not set"}</Row>}
        {!staff && (
          <>
            <Row term="Last attempt">{when(s.lastAttemptAt)}</Row>
            <Row term="Last success">{when(s.lastSuccessAt)}</Row>
            <Row term="Records at the last sync">{formatCount(s.records)}</Row>
            {/* fix round 4 (review-fix3.md I-1), round 5 (m-B): also when the last sync did not count them */}
            {COUNTED.includes(s.key) && <Row term="Listings with no id at the last sync">{skippedWords(s.lastRunSkipped)}</Row>}
            <Row term="Last error">{s.errorCode ? `${upper(errorWords(s.errorCode))} (${s.errorCode})` : "None"}</Row>
          </>
        )}
        <Row term="Stored records">
          {`${formatCount(s.rows.live)} live · ${formatCount(test)} test data`}
          {test > 0 && ` (${formatCount(s.rows.fixture)} fixture, ${formatCount(s.rows.simulated)} simulated)`}
        </Row>
        <Row term="Default closing time">
          {s.closeDefault ? (
            <>
              {`${s.closeDefault.time.slice(0, 5)} ${zoneName(s.closeDefault.tz)}, from `}
              <SourceLink href={s.closeDefault.citation}>the source&apos;s instructions</SourceLink>
            </>
          ) : (
            NO_DEFAULT
          )}
        </Row>
        {!staff && (
          // Phase 3 Task 3: recorded by the platform owner with the form below; everyone else reads it
          <Row term="Terms" id={`source-${s.key}-terms`}>
            {/* FR-3 (L36): an approval with no terms page leads with the approval, so the line never reads as both */}
            {s.terms.url ? (
              <>
                <SourceLink href={s.terms.url}>{s.terms.url}</SourceLink>
                {s.terms.approvedAt ? `, approved ${formatDateTime(s.terms.approvedAt, timeZone)}` : ", approval not recorded"}
              </>
            ) : s.terms.approvedAt ? `Approved ${formatDateTime(s.terms.approvedAt, timeZone)} (no terms page recorded)` : "No terms page recorded, approval not recorded"}
            {s.terms.note && <span className="block">What the terms allow: {s.terms.note}</span>}
          </Row>
        )}
      </dl>
      {operator && !s.terms.approvedAt && !PHASE_2_SOURCES.includes(s.key) && <SourceApproveForm clientId={clientId} sourceKey={s.key} name={s.name} termsUrl={s.terms.url} />}
    </Section>
  );
}

// Sources (grant spec §5.3, §10, §11, §14; F2, F3, F4; rulings T13-j, T15-f, T24-a, T24-b, Task 18 carry): owners and admins only (staff get
// the house 404 before anything is read, as on Review and Retention; the database refuses them too). Each source's state and why, its last
// attempt and success, its records and last error, whether its key is set (yes or no: the value never leaves the server), its live and test
// records with a warning when both are stored, and its default closing time with its citation or none. The failed grant jobs, public ones
// too (grant_failed_jobs, codes only); this month's AI cost per customer; the malware scanner (none) and the agency's rule for unscanned
// files; and the setup steps, which a failing or unavailable source and the source notices point to. Ruling T24-d (fix round 1): the setup
// steps, their links, the deployment words and the advice to remove test data are the platform operator's only (an owner of the platform's
// own agency, public.is_platform_owner()); every other owner or admin sees the platform-team line instead. Phase 3 Task 3 (spec §20 item 7):
// the platform owner alone also gets "Terms allow this use" on each source whose terms are not yet approved. Phase 3 Task 16: the funders'
// AI rules, which the platform owner records, approves and replaces. Phase 3 Task 47 (spec §12.5, §12.6, §20 item 6): the agency's two lists,
// Services we sell (the filter "May cover our services" and the client disclosure read it) and States to cover (the coverage report's states).
// Phase 3 Task 50 (spec §5.7, §16.1, §16.2): each watched official page with its last check and next one, or, while checks of it are not
// automatic (the monitor's identity unset, its robots file or its source's terms forbid them), the words to check it by hand. Task 48a
// (gate-3d-review.md I-1): the platform owner alone also gets Watch a page, and Stop watching or Watch again on each page.
export default async function SourcesPage({ params }: PageProps<"/clients/[clientId]/grants/sources">) {
  const client = await getClient(parseId((await params).clientId));
  if (client.pack_key !== "funding") notFound();
  const admin = canManageBilling(await getMemberRoles(), client.agency_id);
  if (!admin) notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={admin} />;
  const supabase = await createServerSupabase();
  const [{ sources, failedJobs, costs, workflowCosts, policy, operator, services, states, watched, watchSources, watchPrograms }, aiRules] = await Promise.all([
    loadSourcesView(supabase, client.id, client.agency_id, admin),
    loadFunderAiRules(supabase),
  ]);
  const ruleTarget = { funders: aiRules.funders };
  const mayChange = () => operator;
  const attention = sources.filter(needsAttention).map((s) => s.name); // FR-3 (L35): named, so the count never reads as every Unavailable card
  const total = costs.reduce((sum, c) => sum + c.microcents, 0);
  const workflowTotal = workflowCosts.reduce((sum, c) => sum + c.costMicrocents, 0);
  const failures = groupFailures(failedJobs);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Sources"
        intro={`Where the grants come from and whether each source works: its last sync, its key (set or not, never its value), its records and errors${operator ? ", the setup each one needs and whether its terms allow our use" : ""}.`}
        meta={attention.length > 0 ? `${plural(attention.length, "source")} need${attention.length === 1 ? "s" : ""} attention: ${attention.join(", ")}` : undefined}
      />
      {!operator && <p className="rounded-lg bg-info-soft px-4 py-3 text-sm text-info">{PLATFORM_TEAM_LINE}</p>}

      {sources.map((s) => (
        <SourceCard key={s.key} s={s} clientId={client.id} timeZone={client.timezone} operator={operator} />
      ))}

      <Section id="watched-pages" title="Watched pages">
        <p className="max-w-[70ch] text-sm text-muted-foreground">
          Official pages checked for changes: a program&apos;s own page, or a list of programs. A change never edits a program. When a program&apos;s
          page changes, staff are asked to check it again, and an Open or Upcoming program shows as Unverified in the Grant Finder until it is
          checked again and approved. When a list of programs changes, the platform owner is asked to look for new programs.
        </p>
        {watched.length === 0 ? (
          <p className="text-sm text-muted-foreground">No official page is watched yet.</p>
        ) : (
          <ul className="flex flex-col" aria-label="Watched pages">
            {watched.map((w) => (
              <li key={w.id} className="flex min-w-0 flex-col gap-1 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                <span className="min-w-0 font-medium [overflow-wrap:anywhere]"><SourceLink href={w.url}>{w.url}</SourceLink></span>
                <span className="text-sm text-muted-foreground">{w.source} · {w.forProgram ? "a program's page" : "a list of programs"}{w.active ? "" : " · no longer watched"}</span>
                <dl className="flex flex-col">
                  <Row term="Last check">{w.check ? `${formatDateTime(w.check.at, client.timezone)}: ${watchCheckWords(w.check)}` : watchCheckWords(null)}</Row>
                  {w.automatic && w.active && <Row term="Next check">{formatDateTime(w.nextCheckAt, client.timezone)}</Row>}
                </dl>
                {!w.automatic && w.active && <p className="text-sm font-medium">{WATCH_OFF}</p>}
                {operator && <WatchedPageToggle clientId={client.id} pageId={w.id} active={w.active} url={w.url} retired={w.programRetired} />}
              </li>
            ))}
          </ul>
        )}
        {/* Task 48a (I-1): the platform owner adds a page here; grant_watched_page_add refuses anyone else (GR030) */}
        {operator && (
          <Collapsible title="Watch a page" flat>
            <WatchedPageForm clientId={client.id} sources={watchSources} programs={watchPrograms} />
          </Collapsible>
        )}
      </Section>

      {/* Phase 3 Task 16 (spec §4.4.1, §8.4, §16.1): funder-level AI rules bind every grant of the funder and the bodies under it; the
          platform owner records, approves and replaces them, everyone else reads them */}
      <Section id="funder-ai-rules" title="Funders' AI rules">
        <p className="text-sm text-muted-foreground">
          A funder&apos;s own rule on AI-written text applies to every one of its grants and to the bodies under it. The strictest rule in force
          decides what we may draft{operator ? "" : ". The platform owner records them from the funder's official documents"}.
        </p>
        {aiRules.rules.length === 0 && <p className="text-sm text-muted-foreground">No funder&apos;s rule on AI-written text is recorded yet.</p>}
        <AiRuleList rules={aiRules.rules.filter((r) => r.approvedAt !== null)} title="In force" clientId={client.id} timeZone={client.timezone} may={mayChange}
          replace={{ target: ruleTarget, documents: aiRules.documents }} />
        <AiRuleList rules={aiRules.rules.filter((r) => r.approvedAt === null)} title="Waiting for approval" clientId={client.id} timeZone={client.timezone} may={mayChange} />
        {operator && (
          <Collapsible title="Record a funder's AI rule" flat>
            <AiRuleForm clientId={client.id} target={ruleTarget} documents={aiRules.documents} name="Record a funder's AI rule"
              savedWords="Recorded. It waits for the platform owner's approval." />
          </Collapsible>
        )}
      </Section>

      {/* each list's own anchor (Section names its heading only): the Finder's empty list and the coverage report link here */}
      <div id="services" className="scroll-mt-24">
        <Section id="services" title="Services we sell">
          <p className="max-w-[70ch] text-sm text-muted-foreground">
            A grant whose program pays for something we sell may cover our services. The Grant Finder can list only those, and staff tell the client
            before strategy work starts on one. Nothing may cover our services until you tick what we sell.
          </p>
          <ServicesForm clientId={client.id} field="service_expense_types" legend="Services we sell" hint="Your agency's list, for every client."
            options={EXPENSE_TYPES.map((t) => [t, EXPENSE_WORDS[t]] as const)} selected={services} columns="grid-cols-2 sm:grid-cols-3" />
        </Section>
      </div>

      <div id="states-to-cover" className="scroll-mt-24">
        <Section id="states-to-cover" title="States to cover">
          <p className="max-w-[70ch] text-sm text-muted-foreground">
            The states the coverage report shows, each with how well we cover its kinds of programs. With none ticked it shows the confirmed states of
            your grant customers.
          </p>
          <ServicesForm clientId={client.id} field="coverage_states" legend="States to cover" hint="Your agency's list, for every client."
            options={STATES.map((s) => [s, stateName(s)] as const)} selected={states} columns="grid-cols-2 sm:grid-cols-3 lg:grid-cols-4" />
        </Section>
      </div>

      <Section id="failed-jobs" title="Failed jobs">
        <p className="text-sm text-muted-foreground">
          Background jobs of the last 30 days that stopped after their last try: up to the newest 50 that every client shares (the source syncs and
          record reads) and up to 50 of this client&apos;s own. Repeats of one failure are counted on one line.
        </p>
        {failures.length === 0 ? (
          <p className="text-sm text-muted-foreground">No grant job has failed.</p>
        ) : (
          <ul className="flex flex-col" aria-label="Failed jobs">
            {failures.map((g) => ({ g, w: failureWords(g.kind, g.code) })).map(({ g, w }) => (
              // FR-3 (L37): what the job was, why it stopped and what to do, in words; the code stays for support
              <li key={`${g.kind}|${g.code}|${g.clientJob}`} className="flex min-w-0 flex-col gap-0.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                <span className="font-medium">{w.job}{g.clientJob ? "" : " · shared by every client"}</span>
                <span className="text-sm [overflow-wrap:anywhere]">{w.cause} {w.next}</span>
                <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                  {`${plural(g.count, "failure")}${g.lastAt ? `, ${g.count > 1 ? "the last " : ""}${formatDateTime(g.lastAt, client.timezone)}` : ""}, after ${plural(g.attempts, "try", "tries")}`}
                  {g.code && ` · code ${g.code}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="ai-cost" title="AI cost this month">
        <p className="text-sm text-muted-foreground">Document fact reading for this client&apos;s grant customers since the 1st of the month (UTC).</p>
        {costs.length === 0 ? (
          <p className="text-sm text-muted-foreground">No document was read this month.</p>
        ) : (
          <>
            <DataList
              bare
              className="rounded-lg border"
              caption="AI cost this month by customer"
              rows={costs}
              rowKey={(c) => c.workspaceId}
              columns={[
                { header: "Customer", phone: "title", className: "[overflow-wrap:anywhere]", cell: (c) => <span className="font-medium">{c.company || "A grant customer"}</span> },
                { header: "Runs", phone: "meta", num: true, unit: (c) => (c.runs === 1 ? "run" : "runs"), cell: (c) => formatCount(c.runs) },
                { header: "Cost", phone: "aside", num: true, cell: (c) => costWords(c.microcents) },
              ]}
            />
            <p className="meta tabular-nums">Total {costWords(total)}</p>
          </>
        )}
      </Section>

      <Section id="ai-cost-workflow" title="AI cost by workflow">
        <p className="text-sm text-muted-foreground">Research, strategy and document reading for this client account since the 1st of the month (UTC), by kind of work. This counts against the account&apos;s monthly AI limit.</p>
        {workflowCosts.length === 0 ? (
          <p className="text-sm text-muted-foreground">No AI work was done this month.</p>
        ) : (
          <>
            <DataList
              bare
              className="rounded-lg border"
              caption="AI cost this month by workflow"
              rows={workflowCosts}
              rowKey={(c) => c.workflow}
              columns={[
                { header: "Workflow", phone: "title", className: "[overflow-wrap:anywhere]", cell: (c) => <span className="font-medium">{workflowWords(c.workflow)}</span> },
                { header: "Runs", phone: "meta", num: true, unit: (c) => (c.runs === 1 ? "run" : "runs"), cell: (c) => formatCount(c.runs) },
                { header: "Cost", phone: "aside", num: true, cell: (c) => costWords(c.costMicrocents) },
              ]}
            />
            <p className="meta tabular-nums">Total {costWords(workflowTotal)}</p>
          </>
        )}
      </Section>

      <Section id="malware" title="Malware scanning">
        <p className="text-sm">
          <span className="font-medium">No malware scanner connected.</span> Every file shows Not scanned for malware. One opened in other software could still carry malware;
          {operator ? (
            <>
              {" "}connecting a scanner (<a href="#setup-scanner" className="underline underline-offset-2">setup step 3</a>) closes that gap.
            </>
          ) : (
            " a connected scanner closes that gap, and the platform team sets one up."
          )}
        </p>
        <UnscannedPolicyForm clientId={client.id} policy={policy} />
      </Section>

      {operator && (
        <Section id="setup" title="Setup steps">
          <p className="text-sm text-muted-foreground">Done by whoever runs this deployment. Keys are typed into Vercel or a terminal session, never into this page.</p>
          {/* FR-3 (L40): developer steps, kept but closed; a source's "Setup step N" link opens them (the browser opens a <details> it is sent into) */}
          <Collapsible title="For whoever runs the deployment" flat>
          <ol className="flex list-decimal flex-col gap-4 pl-5">
            {SETUP_STEPS.map((step) => (
              <li key={step.id} id={`setup-${step.id}`} className="scroll-mt-24 text-sm">
                <span className="font-medium">{step.title}</span> <SetupText text={step.lead} />
                {step.items.length > 0 && (
                  <ol className="mt-2 flex list-decimal flex-col gap-1 pl-5">
                    {step.items.map((item) => (
                      <li key={item}>
                        <SetupText text={item} />
                      </li>
                    ))}
                  </ol>
                )}
                {step.note && (
                  <p className="mt-2">
                    <SetupText text={step.note} />
                  </p>
                )}
              </li>
            ))}
          </ol>
          <p className="mt-4 text-sm font-medium">{SETUP_RULE}</p>
          </Collapsible>
        </Section>
      )}
    </div>
  );
}
