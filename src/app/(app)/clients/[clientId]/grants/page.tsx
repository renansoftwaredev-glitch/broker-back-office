import { Search, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { FinderFilters } from "@/components/grants/finder-filters";
import { SourceLine } from "@/components/grants/source-line";
import { StatusBadge } from "@/components/grants/status-badge";
import { Termed } from "@/components/grants/term-tip";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { RowLink } from "@/components/row-link";
import { buttonVariants } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { DataList } from "@/components/ui/data-list";
import { canManageBilling, getClient, getMemberRoles, param, parseId, rows } from "@/lib/data/load";
import { formatCount, plural } from "@/lib/format";
import { APPLICANT_CODES } from "@/lib/grants/codes";
import { loadServiceMatches } from "@/lib/grants/data";
import { paymentWords } from "@/lib/grants/discovery/services";
import { TERM_TOOLTIPS } from "@/lib/grants/guide/words";
import { detailFiltered, FINDER_PAGE, FINDER_STATUSES, INSTRUMENT_WORDS, INSTRUMENTS, parseFinderQuery, searchOpportunities, SOURCE_NAMES, sourceName } from "@/lib/grants/search";
import { STATUS_WORDS } from "@/lib/grants/status";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Grant Finder" };

// Test data's long words stay on its badge; the filter box says it short
const FILTER_WORDS = FINDER_STATUSES.map((s) => [s, s === "test_data" ? "Test data" : STATUS_WORDS[s]] as const);

// The Grant Finder (grant spec §6, §10; F4; rulings T13-j, T21-a, T21-b): the grants the daily syncs stored and the agency's own, searched by
// their words and filtered, FINDER_PAGE a page, each with its shown status and why, its deadline as the source states it, its award range
// and where it comes from. Funding that is not a grant shows only with "Show other funding types", labelled. Test data always says so and
// never counts as Open. Owners and admins see a line for a source that is unavailable or failing (staff cannot read the sources, T13-j).
// Funding clients only (404 otherwise); without the grant desk on the plan, the locked page. The search and filters are words about public
// grants, never personal data, so they live in the address. Fix wave B (F-B1): a Grants.gov record not read in full yet says "Details not
// read yet"; when a filter on applicant type, funding type, amount or cost sharing leaves such records out, a line says how many and Show
// them runs the same search with them (?unread=1).
export default async function GrantFinderPage({ params, searchParams }: PageProps<"/clients/[clientId]/grants">) {
  const client = await getClient(parseId((await params).clientId));
  if (client.pack_key !== "funding") notFound();
  const admin = canManageBilling(await getMemberRoles(), client.agency_id);
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={admin} />;
  const raw = await searchParams;
  const { query, problems } = parseFinderQuery(raw);
  const supabase = await createServerSupabase();
  const unreadAsked = detailFiltered(query) && !query.unread;
  // Task 47 (spec §12.6): "May cover our services" lists only the programs that pay for what we sell, ranked as without it
  const services = param(raw.services) === "1";
  const matches = await loadServiceMatches(supabase, client.agency_id);
  const only = services ? [...matches.programs.keys()] : undefined;
  const [{ rows: found, total }, failing, wider] = await Promise.all([
    searchOpportunities(supabase, query, { agencyId: client.agency_id, only }),
    // only the sources the Finder lists (Phase 3 Task 3 fix round 1, I1): a source with no records here never puts a line on it
    supabase.from("grant_sources").select("key, status, status_reason").in("key", Object.keys(SOURCE_NAMES)).neq("status", "available").order("key")
      .then((r) => rows(r, "load the grant sources")),
    unreadAsked ? searchOpportunities(supabase, { ...query, unread: true, page: 1 }, { agencyId: client.agency_id, only }) : null,
  ]);
  const leftOut = wider ? wider.total - total : 0;
  const base = `/clients/${client.id}/grants`;
  const pages = Math.max(1, Math.ceil(total / FINDER_PAGE));
  const pageHref = (n: number, unread = query.unread) => {
    const next = new URLSearchParams();
    for (const [key, value] of Object.entries(raw)) for (const v of [value ?? []].flat()) if (key !== "page" && key !== "unread" && v !== "") next.append(key, v);
    if (unread) next.set("unread", "1");
    if (n > 1) next.set("page", String(n));
    return next.size > 0 ? `${base}?${next}` : base;
  };
  const filtered = Boolean(query.q || query.status.length || query.applicant.length || query.instrument || query.funder || query.closes_within_days
    || query.amount_min !== undefined || query.amount_max !== undefined || query.cost_sharing || query.aln || query.source || query.other_types || services);

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <PageHeader
        title="Grant Finder"
        // Task 38 (spec §13.1): what the screen is for, with the first use of each term of art explained
        intro={<Termed text="Find grants for your customers by keyword, funder, Assistance Listing or cost share, then open one to check a customer against its rules." terms={TERM_TOOLTIPS} />}
        meta={total > 0 ? plural(total, query.other_types ? "record" : "grant") : undefined}
        actions={
          <>
            {/* Task 22 (spec §9.7): a grant the federal sources do not carry, entered by any member and reviewed by an owner or admin */}
            <Link href={`${base}/new`} className={buttonVariants({ variant: "outline" })}>
              Add a grant manually
            </Link>
            {/* Task 44 (ruling T44-b): a program someone found, checked on Programs to verify before it can show here; the lead form opens there */}
            <Link href={`${base}/programs#add-lead`} className={buttonVariants({ variant: "outline" })}>
              Add a program lead
            </Link>
          </>
        }
      />
      {failing.map((s) => (
        <p key={s.key} className="flex items-start gap-2 rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>
            {sourceName(s.key)} is {s.status === "failing" ? "failing" : "unavailable"}{s.status_reason ? ` (${s.status_reason})` : ""}. Its records stay as last
            retrieved and show Unverified once 72 hours pass without a check.
          </span>
        </p>
      ))}
      <FinderFilters
        action={base}
        values={{
          q: query.q, status: query.status, applicant: query.applicant[0] ?? "", instrument: query.instrument ?? "", funder: query.funder,
          closes_within_days: query.closes_within_days ? String(query.closes_within_days) : "", amount_min: query.amount_min === undefined ? "" : String(query.amount_min),
          amount_max: query.amount_max === undefined ? "" : String(query.amount_max), cost_sharing: query.cost_sharing ?? "", aln: query.aln ?? "",
          source: query.source ?? "", other_types: query.other_types, services,
        }}
        statuses={FILTER_WORDS}
        applicants={Object.entries(APPLICANT_CODES)}
        instruments={INSTRUMENTS.map((i) => [i, INSTRUMENT_WORDS[i]] as const)}
        sources={Object.entries(SOURCE_NAMES)}
        filtered={filtered}
        result={filtered ? `${plural(total, "result")}.` : ""}
        quiet={total === 0}
      />
      {problems.map((p) => (
        <p key={p} role="alert" className="text-sm text-destructive">{p}</p>
      ))}
      {leftOut > 0 && (
        <p className="text-sm text-muted-foreground">
          {plural(leftOut, "grant")} whose details are not read yet {leftOut === 1 ? "is" : "are"} left out by the applicant type, funding type, amount or cost
          sharing filter. <AppLink href={pageHref(1, true)}>Show them</AppLink>
        </p>
      )}
      {query.unread && detailFiltered(query) && (
        <p className="text-sm text-muted-foreground">
          Grants whose details are not read yet are shown too. <AppLink href={pageHref(1, false)}>Leave them out</AppLink>
        </p>
      )}
      {found.length > 0 ? (
        <>
          <DataList
            caption="Grants"
            rows={found}
            rowKey={(r) => r.id}
            columns={[
              {
                header: "Grant",
                phone: "title",
                className: "md:min-w-72",
                cell: (r) => (
                  <span className="flex min-w-0 flex-col gap-1">
                    <RowLink href={`${base}/${r.id}`} className="row-link font-medium [overflow-wrap:anywhere]">
                      {r.title}
                    </RowLink>
                    {r.funder && <span className="text-sm font-normal text-muted-foreground [overflow-wrap:anywhere]">{r.funder}</span>}
                    {r.funding && <Chip className="w-fit">{r.funding}</Chip>}
                    {!r.detailRead && <Chip className="w-fit">Details not read yet</Chip>}
                    {/* spec §12.6: each program that may cover our services says how it pays, in plain words */}
                    {matches.programs.has(r.id) && (
                      <span className="flex flex-col gap-0.5 text-sm font-normal">
                        <Chip className="w-fit">May cover our services</Chip>
                        <span className="text-muted-foreground">{paymentWords(matches.programs.get(r.id)!)}</span>
                      </span>
                    )}
                  </span>
                ),
              },
              { header: "Status", phone: "below", className: "md:max-w-56", cell: (r) => <StatusBadge status={r.status} lastVerifiedAt={r.lastVerifiedAt} timeZone={client.timezone} /> },
              { header: "Deadline", phone: "meta", className: "md:min-w-44", cell: (r) => r.deadline },
              { header: "Award", phone: "meta", cell: (r) => r.award },
              {
                header: "Source",
                phone: "below",
                cell: (r) => (
                  <span className="text-sm text-muted-foreground">
                    <SourceLine sourceKey={r.sourceKey} dataOrigin={r.dataOrigin} retrievedAt={r.retrievedAt} lastVerifiedAt={r.lastVerifiedAt} timeZone={client.timezone} short />
                  </span>
                ),
              },
            ]}
          />
          {pages > 1 && (
            <nav aria-label="Pages of results" className="flex flex-wrap items-center justify-between gap-3">
              <p className="meta">
                Page {formatCount(query.page)} of {formatCount(pages)}
              </p>
              <div className="flex gap-2">
                {query.page > 1 && (
                  <Link href={pageHref(query.page - 1)} className={buttonVariants({ variant: "outline" })}>
                    Previous page
                  </Link>
                )}
                {query.page < pages && (
                  <Link href={pageHref(query.page + 1)} className={buttonVariants({ variant: "outline" })}>
                    Next page
                  </Link>
                )}
              </div>
            </nav>
          )}
        </>
      ) : query.page > 1 && total > 0 ? (
        // fix round 1 (Minor 1): an address past the last page (a bookmark, or records that left) offers the last one
        <EmptyState icon={Search} title="This page is past the last one">
          {plural(total, "result")} fit on {plural(pages, "page")}. <AppLink href={pageHref(pages)}>Go to page {formatCount(pages)}</AppLink>
        </EmptyState>
      ) : services && matches.services.length === 0 ? (
        // spec §16.3: nothing may cover our services until the list names what we sell
        <EmptyState icon={Search} title="Tell us what you sell first (Sources, Services we sell).">
          {admin ? <AppLink href={`${base}/sources#services`}>Open Services we sell</AppLink> : "An owner or admin names what we sell on Sources."}
        </EmptyState>
      ) : filtered || query.page > 1 ? (
        <EmptyState icon={Search} title={query.q ? `No grant matches “${query.q}”` : "No grant matches these filters"}>
          Try fewer words or filters. Show other funding types adds loans, contracts and other funding that is not a grant.
        </EmptyState>
      ) : (
        <EmptyState icon={Search} title="No grants stored yet">
          The daily sync stores the Grants.gov and SAM.gov records here once the sources are set up.
        </EmptyState>
      )}
    </div>
  );
}
