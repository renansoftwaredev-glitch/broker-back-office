import { SearchCheck } from "lucide-react";
import Form from "next/form";
import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { Collapsible } from "@/components/collapsible";
import { Section } from "@/components/contact-sections";
import { SourceLink } from "@/components/grants/source-line";
import { SaveApplication } from "@/components/grants/application-actions";
import { StatusBadge } from "@/components/grants/status-badge";
import { EmptyState } from "@/components/empty-state";
import { NotInPlan } from "@/components/not-in-plan";
import { Button } from "@/components/ui/button";
import { DataList } from "@/components/ui/data-list";
import { canManageBilling, getClient, getMemberRoles, param, parseId } from "@/lib/data/load";
import { formatCount, plural } from "@/lib/format";
import { stateName } from "@/lib/funding/rules";
import { BULK_MAX, type BulkGroup, bulkCheck, type BulkRow, GROUP_ORDER, REASON_WORDS } from "@/lib/grants/bulk";
import { getWorkspace, loadCoverage, loadFacts, loadLastSeen, loadServiceMatches } from "@/lib/grants/data";
import { COVERAGE_KINDS, type CoverageRow, LEVEL_HINT, LEVEL_WORDS } from "@/lib/grants/discovery/coverage";
import { type PaymentBasis, paymentWords } from "@/lib/grants/discovery/services";
import { buildProfile } from "@/lib/grants/profile";
import { COVERAGE_WORDS } from "@/lib/grants/program-words";
import { httpsUrl, plainText } from "@/lib/grants/search";
import { dateWords } from "@/lib/grants/time";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";

export async function generateMetadata({ params }: PageProps<"/clients/[clientId]/grants/customers/[workspaceId]/find">) {
  const workspace = await getWorkspace(parseId((await params).workspaceId));
  return { title: workspace ? `Find grants: ${workspace.company}` : "Find grants" };
}

const GROUPS: readonly BulkGroup[] = ["eligible", ...GROUP_ORDER];
// FR-3 (L17): a group to verify says so first, as the summary counts it ("6 to verify"); the record's own reason says what its group covers
const groupWords = (g: BulkGroup) => (g === "eligible" ? "Eligible" : `To verify: ${g === "source_stale" ? "the grant's record needs a check" : REASON_WORDS[g].charAt(0).toLowerCase() + REASON_WORDS[g].slice(1)}`);

// Find grants for one customer (grant spec §9.5, §10; R2, R3, F4; rulings T21-a, T23-a, T23-b): "Check all open and upcoming grants" runs
// the bounded bulk check (bulkCheck) and lists the eligible ones, then those that need verification grouped by why, each once; Ineligible
// ones are counted, and Show ineligible (closed by default) lists them with the rules they fail. Nothing is stored until Save starts an application (startApplication), which lands in Applications. The check
// runs on this page's address (?check=1), so a Save that refreshes the page shows the grant as saved. The layout checks the same as here.
// Phase 3 Task 46 (spec §12.5; task-46-carries.md carry 2): the coverage level of the customer's confirmed state for each kind of program, and
// each listed program's last-seen day (the day its official page was seen, not the approval day). Task 47 (spec §12.6): "May cover our
// services", the Finder's filter, keeps the programs that pay for what we sell, in the same order; it needs the list of what we sell and the
// customer's confirmed state (state and local programs serve businesses in their state). Each such program says how it pays.
export default async function FindGrantsPage({ params, searchParams }: PageProps<"/clients/[clientId]/grants/customers/[workspaceId]/find">) {
  const { clientId, workspaceId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const workspace = await getWorkspace(parseId(workspaceId));
  if (!workspace || workspace.clientId !== client.id) notFound();
  const asked = await searchParams;
  const run = param(asked.check) === "1" && !workspace.archived;
  const servicesOn = param(asked.services) === "1";
  const supabase = await createServerSupabase();
  const [result, facts] = await Promise.all([run ? bulkCheck(supabase, workspace.id) : null, loadFacts(supabase, workspace.id)]);
  const state = buildProfile(facts, localDate(new Date(), client.timezone)).get("state");
  const home = state?.confirmed && typeof state.value === "string" ? state.value : null;
  const matches = result ? await loadServiceMatches(supabase, client.agency_id) : null;
  const servicesBlock = !servicesOn || !matches ? null : matches.services.length === 0 ? "Tell us what you sell first (Sources, Services we sell)."
    : home === null ? `Confirm ${workspace.company}'s state in Evidence first. State and local programs serve businesses in their state, so this filter needs the confirmed state.` : null;
  // the filter narrows each list and keeps its order; records skipped before the check are not known by id, so it leaves them out of the count
  const keep = (r: BulkRow) => !servicesOn || matches!.programs.has(r.id);
  const shown = result && servicesOn && !servicesBlock
    ? { ...result, groups: Object.fromEntries(GROUPS.map((g) => [g, result.groups[g].filter(keep)])) as typeof result.groups,
        ineligibleRows: result.ineligibleRows.filter(keep), ineligible: result.ineligibleRows.filter(keep).length, skipped: 0 }
    : result;
  const pays = matches?.programs ?? new Map<number, PaymentBasis>();
  const [coverage, seen] = await Promise.all([
    home ? loadCoverage(supabase, client.agency_id, client.timezone, { only: home }) : null,
    result ? loadLastSeen(supabase, [...GROUPS.flatMap((g) => result.groups[g]), ...result.ineligibleRows], client.timezone) : new Map<number, LastSeen>(),
  ]);
  const wsBase = `/clients/${client.id}/grants/customers/${workspace.id}`;
  const listed = shown ? GROUPS.reduce((n, g) => n + shown.groups[g].length, 0) : 0;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {/* Task 38 (spec §13.1): what the screen is for */}
      <p className="max-w-[65ch] text-sm text-muted-foreground">
        Checks every open and upcoming grant against {workspace.company}&apos;s facts at once, so you can save the ones worth pursuing.
      </p>
      {workspace.archived ? (
        <p className="max-w-[65ch] text-sm text-muted-foreground">This workspace is archived, so no application can start. An owner or admin can restore it.</p>
      ) : (
        <Form action={`${wsBase}/find`} className="card flex min-w-0 flex-col gap-3 p-5 max-md:p-4">
          <input type="hidden" name="check" value="1" />
          <p className="max-w-[70ch] text-sm text-muted-foreground">
            Up to {formatCount(BULK_MAX)} are checked, closing soonest first. Only grants whose listed applicant types certainly leave out its confirmed
            type of organization are skipped. Nothing is saved until you choose Save, which starts the application in Applications.
          </p>
          {/* FR-3 (L16): the label and its hint are one text, so a phone wraps the hint under the label, never into a second column */}
          <label className="flex min-h-6 items-start gap-2 text-sm">
            <input type="checkbox" name="services" value="1" defaultChecked={servicesOn} className="mt-0.5 size-4 shrink-0 accent-primary" />
            <span>May cover our services <span className="text-muted-foreground">(programs that pay for what we sell)</span></span>
          </label>
          <div>
            <Button type="submit">{run ? "Check all open and upcoming grants again" : "Check all open and upcoming grants"}</Button>
          </div>
        </Form>
      )}

      {result && servicesBlock && <p role="status" className="max-w-[70ch] text-sm">{servicesBlock}</p>}
      {shown && !servicesBlock && (
        <>
          <p role="status" className="text-sm">
            {listed === 0 && shown.ineligible === 0
              ? "No open or upcoming grant matched."
              : `${plural(shown.groups.eligible.length, "grant")} eligible, ${formatCount(listed - shown.groups.eligible.length)} to verify, ${formatCount(shown.ineligible)} ineligible.`}
            {shown.ineligible > 0 && ` Ineligible grants fail a rule on ${workspace.company}'s confirmed facts: Show ineligible lists them.`}
            {shown.truncated && ` More than ${formatCount(BULK_MAX)} grants matched, so only the ${formatCount(BULK_MAX)} closing soonest were checked.`}
          </p>
          {listed === 0 && shown.ineligible === 0 ? (
            <EmptyState icon={SearchCheck} title="Nothing to list">
              Confirm more of {workspace.company}&apos;s facts in <AppLink href={`${wsBase}/evidence`}>Evidence</AppLink>, or search the{" "}
              <AppLink href={`/clients/${client.id}/grants`}>Grant Finder</AppLink> for a grant by name.
            </EmptyState>
          ) : (
            <>
              {GROUPS.filter((g) => shown.groups[g].length > 0).map((g) => (
                <section key={g} aria-labelledby={`group-${g}-heading`} className="flex min-w-0 flex-col gap-2">
                  <h2 id={`group-${g}-heading`} className="section-title">{groupWords(g)} ({formatCount(shown.groups[g].length)})</h2>
                  <GroupList rows={shown.groups[g]} group={g} caption={groupWords(g)} workspaceId={workspace.id} clientId={client.id} timeZone={client.timezone} seen={seen} pays={pays} />
                </section>
              ))}
              {shown.ineligible > 0 && (
                <Ineligible rows={shown.ineligibleRows} skipped={shown.skipped} company={workspace.company} clientId={client.id} timeZone={client.timezone} seen={seen} />
              )}
            </>
          )}
        </>
      )}

      <Coverage home={home} rows={coverage?.rows ?? []} company={workspace.company} clientId={client.id} evidence={`${wsBase}/evidence`} />
    </div>
  );
}

type LastSeen = { day: string; page: boolean };
// carry 2: the day the program's official page (or, for an open-data source, its official dataset) was last seen
const seenWords = (s: LastSeen) => `Last seen ${s.page ? "on the official page" : "in the official data"} ${dateWords(s.day)}`;

// spec §12.5: every customer match screen shows the level of the customer's state for each kind of program; §16.4's standard line says why
function Coverage({ home, rows, company, clientId, evidence }: { home: string | null; rows: CoverageRow[]; company: string; clientId: number; evidence: string }) {
  const levels = rows.filter((r): r is CoverageRow & { kind: (typeof COVERAGE_KINDS)[number] } => !r.testData && r.kind !== "may_cover_services");
  return (
    <Section id="coverage" title={home ? `How well we cover ${stateName(home)}` : `How well we cover ${company}'s state`}>
      <p className="max-w-[70ch] text-sm text-muted-foreground">Coverage differs by state and by type of program. The coverage report shows what we watch.</p>
      <p className="max-w-[70ch] text-sm text-muted-foreground">Level: {LEVEL_HINT}</p>
      {home ? (
        <ul aria-label="Coverage by kind of program" className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {levels.map((r) => (
            <li key={r.kind} className="flex min-w-0 flex-col">
              <span className="font-medium">{COVERAGE_WORDS[r.kind]}</span>
              <span className="text-muted-foreground">Level {r.level}: {LEVEL_WORDS[r.level]}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="max-w-[70ch] text-sm">Confirm {company}&apos;s state in <AppLink href={evidence}>Evidence</AppLink> to see how well we cover it.</p>
      )}
      <AppLink href={`/clients/${clientId}/grants/coverage`} className="w-fit text-sm">Open the coverage report</AppLink>
    </Section>
  );
}

function GroupList({ rows, group, caption, workspaceId, clientId, timeZone, seen, pays }: {
  rows: BulkRow[]; group: BulkGroup; caption: string; workspaceId: number; clientId: number; timeZone: string; seen: ReadonlyMap<number, LastSeen>;
  pays: ReadonlyMap<number, PaymentBasis>;
}) {
  const grants = `/clients/${clientId}/grants`;
  return (
    <DataList
      caption={caption}
      rows={rows}
      rowKey={(r) => r.id}
      columns={[
        {
          header: "Grant",
          phone: "title",
          className: "md:min-w-72",
          cell: (r) => {
            const also = r.reasons.filter((x) => x !== group).map((x) => REASON_WORDS[x]);
            return (
              <span className="flex min-w-0 flex-col gap-1">
                <AppLink href={`${grants}/${r.id}`} className="font-medium [overflow-wrap:anywhere]">{r.title}</AppLink>
                {r.funder && <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{r.funder}</span>}
                {seen.has(r.id) && <span className="text-sm text-muted-foreground">{seenWords(seen.get(r.id)!)}</span>}
                {also.length > 0 && <span className="text-sm text-muted-foreground">Also: {also.join("; ")}</span>}
                {pays.has(r.id) && <span className="text-sm text-muted-foreground">May cover our services. {paymentWords(pays.get(r.id)!)}</span>}
              </span>
            );
          },
        },
        { header: "Status", phone: "below", className: "md:max-w-56", cell: (r) => <StatusBadge status={r.status} lastVerifiedAt={r.lastVerifiedAt} timeZone={timeZone} /> },
        { header: "Deadline", phone: "meta", className: "md:min-w-44", cell: (r) => r.deadline },
        { header: "Award", phone: "meta", cell: (r) => r.award },
        {
          header: "Application",
          phone: "below",
          cell: (r) => <SaveApplication workspaceId={workspaceId} opportunityId={r.id} title={r.title} applications={`${grants}/applications`} applicationId={r.applicationId} />,
        },
      ]}
    />
  );
}

// Show ineligible (ruling T23-b; spec §9.5): closed by default; each grant with every hard rule it fails, its explanation and its citation.
// Fix wave B (Minor 5): its count includes the grants skipped before the check, whose listed applicant types leave out the customer's type.
function Ineligible({ rows, skipped, company, clientId, timeZone, seen }: { rows: BulkRow[]; skipped: number; company: string; clientId: number; timeZone: string; seen: ReadonlyMap<number, LastSeen> }) {
  return (
    <Collapsible title={`Show ineligible (${formatCount(rows.length + skipped)})`}>
      {skipped > 0 && (
        <p className="mb-3 max-w-[70ch] text-sm text-muted-foreground">
          {plural(skipped, "more grant")} {skipped === 1 ? "lists" : "list"} applicant types that leave out {company}&apos;s confirmed type of organization, so{" "}
          {skipped === 1 ? "it was" : "they were"} skipped before the check and {skipped === 1 ? "is" : "are"} not listed here.
        </p>
      )}
      {rows.length > 0 && (
      <ul aria-label="Ineligible grants" className="flex flex-col">
        {rows.map((r) => (
          <li key={r.id} className="flex min-w-0 flex-col gap-1.5 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
            <AppLink href={`/clients/${clientId}/grants/${r.id}`} className="w-fit font-medium [overflow-wrap:anywhere]">{r.title}</AppLink>
            <span className="flex flex-wrap items-start gap-x-4 gap-y-1 text-sm">
              <StatusBadge status={r.status} lastVerifiedAt={r.lastVerifiedAt} timeZone={timeZone} />
              <span className="text-muted-foreground">{r.deadline}</span>
              {seen.has(r.id) && <span className="text-muted-foreground">{seenWords(seen.get(r.id)!)}</span>}
            </span>
            <ul className="flex flex-col gap-1 text-sm">
              {r.failed.map((f, i) => {
                const cite = httpsUrl(f.citation_url);
                return (
                  <li key={i} className="flex min-w-0 flex-col gap-0.5 [overflow-wrap:anywhere]">
                    <span><span className="font-medium">Not met:</span> {plainText(f.requirement_text)}</span>
                    <span className="text-muted-foreground">
                      {f.explanation}
                      {(cite || f.citation_section) && <> · {cite ? <SourceLink href={cite}>{f.citation_section || "Citation"}</SourceLink> : f.citation_section}</>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
      )}
    </Collapsible>
  );
}
