import { Search } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { FilterForm } from "@/components/filter-form";
import { LoadLenderDirectory } from "@/components/funding/lender-form";
import { FigureRow, type ProgramCardData, ProgramRow } from "@/components/funding/program-card";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { canManageBilling, getClient, getClientPowers, getMemberRoles, one, param, parseId, rows } from "@/lib/data/load";
import { loadBroker } from "@/lib/data/lenders";
import { FUNDING_PRODUCTS } from "@/lib/funding/authorizations";
import { formatCount, plural } from "@/lib/format";
import { figureItems, gatesWords, packAnswers, PROGRAM_TABS, PROGRAM_WORDS, type ProgramTab, readGates, readQuestions } from "@/lib/funding/lenders";
import type { LenderStatus } from "@/lib/funding/match";
import { rankPrograms } from "@/lib/funding/programs";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";

export const metadata = { title: "Programs" };

// The program hub of a funding client (Funding Task 22, spec §5.2): every lender program loaded from the research, in three groups by
// their entry gates (on screen "requirements", UI-1) against the broker's computed figures, "Open now", "Requirements not published" and
// "Not yet" (each gap in words, no score), programs covering more of the funding pack's products first. Each card has its application
// pack. Funding clients only; any other client gets a 404. Owners and admins load the programs (Task 21's loadLenderDirectory, carry 1). The lender hub must be on the
// client's plan (plans spec §9.4): otherwise the locked page. Task 98-3d: the page says once, at the top, what starting an application
// does, and an empty "Open now" says what to do. Its review m2: one group at a time in tabs with counts and a search (the Lenders pattern),
// each program one row whose details open in place; `?program=` (where "see how to join" leads) opens that program's tab and details.
export default async function ProgramsPage({ params, searchParams }: PageProps<"/clients/[clientId]/funding/programs">) {
  const client = await getClient(parseId((await params).clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "lender_hub"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const query = await searchParams;
  const q = (param(query.q) ?? "").trim().slice(0, 80);
  const wanted = param(query.program) ?? null;
  const supabase = await createServerSupabase();
  const mine = { client_id: client.id };
  const [powers, broker, programRows] = await Promise.all([
    getClientPowers(client.id),
    loadBroker(supabase, client.id, localDate(new Date(), client.timezone)),
    supabase
      .from("lender_programs")
      .select(
        "id, key, name, url, verified_on, gates, products, reply_hours, reply_text, reply_source, method, questions, opportunity_id, lenders!lender_programs_client_id_lender_id_fkey(name, status, lender_agreements(status))",
      )
      .match(mine)
      .order("name"),
  ]);
  const programs = rows(programRows, "load the programs");
  const dealIds = programs.flatMap((p) => (p.opportunity_id === null ? [] : [p.opportunity_id]));
  const deals =
    dealIds.length === 0
      ? []
      : rows(await supabase.from("opportunities").select("id, pipeline_stages(key, name)").match(mine).in("id", dealIds), "load the application deals");
  const stageOf = new Map(deals.map((d) => [d.id, one(d.pipeline_stages)]));

  const facts = { ...broker, values: broker.values.filter((v) => v.disposed_at === null) };
  const cards = programs.map((p): ProgramCardData => {
    const lender = one(p.lenders);
    const stage = p.opportunity_id === null ? null : stageOf.get(p.opportunity_id);
    return {
      id: p.id,
      key: p.key,
      name: p.name,
      lender: lender?.name ?? "",
      lenderStatus: (lender?.status ?? "prospect") as LenderStatus,
      hasActiveAgreement: lender?.lender_agreements.some((a) => a.status === "active") ?? false,
      url: p.url,
      verified_on: p.verified_on,
      products: p.products,
      reply_hours: p.reply_hours,
      reply_text: p.reply_text,
      reply_source: p.reply_source,
      method: p.method,
      gaps: [],
      answers: packAnswers(readQuestions(p.questions), facts),
      deal: p.opportunity_id !== null && stage ? { id: p.opportunity_id, stageKey: stage.key, stageName: stage.name } : null,
    };
  });
  const { open, notPublished, notYet } = rankPrograms(
    cards.map((card, i) => ({ card, name: card.name, products: card.products, gates: readGates(programs[i]!.gates) })),
    broker.figures,
    [...FUNDING_PRODUCTS],
  );
  const kit = broker.kit.filter((d) => d.status === "stored").map((d) => ({ id: d.id, file_name: d.file_name }));
  const gateCount = new Map(programs.map((p) => [p.id, readGates(p.gates).length]));
  const groups: Record<ProgramTab, { card: ProgramCardData; gates: string }[]> = {
    open: open.map((r) => ({ card: r.card, gates: gatesWords("open", 0, 0) })),
    "not-published": notPublished.map((r) => ({ card: r.card, gates: gatesWords("not-published", 0, 0) })),
    "not-yet": notYet.map((r) => {
      const total = gateCount.get(r.card.id) ?? r.gaps.length;
      return { card: { ...r.card, gaps: r.gaps }, gates: gatesWords("not-yet", total - r.gaps.length, total) };
    }),
  };
  // a search by program, lender or product (words from the research, never personal data)
  const matches = (c: ProgramCardData) => !q || [c.name, c.lender, ...c.products].some((text) => text.toLowerCase().includes(q.toLowerCase()));
  const found = (tab: ProgramTab) => groups[tab].filter((g) => matches(g.card));
  const asked = param(query.show);
  const holding = wanted ? PROGRAM_TABS.find((t) => groups[t.key].some((g) => g.card.key === wanted))?.key : undefined;
  // the tab asked for, else the one holding ?program=, else the first group with a program in it
  const show: ProgramTab = PROGRAM_TABS.some((t) => t.key === asked) ? (asked as ProgramTab) : (holding ?? PROGRAM_TABS.find((t) => groups[t.key].length > 0)?.key ?? "open");
  const shown = found(show);
  const base = `/clients/${client.id}/funding/programs`;
  const href = (tab: ProgramTab) => `${base}?show=${tab}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  const profile = <AppLink href={`/clients/${client.id}/funding/profile`}>broker profile</AppLink>;
  const words = PROGRAM_TABS.find((t) => t.key === show)!.words;

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <PageHeader title="Programs" intro={PROGRAM_WORDS.intro} actions={powers.admin && <LoadLenderDirectory clientId={client.id} compact />} />
      {/* UI-1 (EN858): the figures programs read, as one compact summary row */}
      <section aria-label="Your figures" className="border-y py-3">
        <FigureRow figures={figureItems(broker.figures)}>Your figures, computed from the records here; the rest is on the {profile}.</FigureRow>
      </section>
      {programs.length === 0 ? (
        <p className="card meta px-5 py-4">No programs yet.{powers.admin ? " Load them from the research with the button above." : " An owner or admin loads them from the research."}</p>
      ) : (
        <>
          <div className="flex min-w-0 flex-wrap items-end justify-between gap-x-6 gap-y-3">
            <nav aria-label="Program views" className="max-w-full min-w-0 overflow-x-auto">
              {/* fix round 1 (EN860, M2): the tabs wrap on a phone, so "Not yet" is never cut off */}
              <ul className="flex flex-wrap gap-x-5 border-b">
                {PROGRAM_TABS.map(({ key, words: tab }) => (
                  <li key={key} className="shrink-0">
                    <Link href={href(key)} aria-current={show === key ? "page" : undefined} className="tab-link -mb-px gap-1.5 text-sm font-medium whitespace-nowrap">
                      {tab}{" "}
                      <span className="text-xs font-normal text-muted-foreground tabular-nums">{formatCount(found(key).length)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
            <FilterForm
              action={base}
              label="Find programs"
              filtered={q !== ""}
              quiet={shown.length === 0}
              result={q === "" ? "" : `${plural(shown.length, "program")} in ${words} ${shown.length === 1 ? "matches" : "match"} “${q}”.`}
              className="w-full md:w-auto"
            >
              <input type="hidden" name="show" value={show} />
              <div className="relative min-w-0 basis-full md:w-64 md:basis-auto">
                <label htmlFor="program-q" className="sr-only">Search programs by name, lender or product</label>
                <Search aria-hidden="true" className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
                <input
                  id="program-q"
                  name="q"
                  type="search"
                  autoComplete="off"
                  maxLength={80}
                  placeholder="Search programs"
                  defaultValue={q}
                  className="h-9 w-full rounded-md border border-input bg-card pr-3 pl-8 text-sm placeholder:text-muted-foreground"
                />
              </div>
            </FilterForm>
          </div>
          {shown.length > 0 ? (
            <section aria-label={words} className="card overflow-hidden">
              {/* the columns' names for a wide screen; each row says its own figures in words */}
              <div aria-hidden="true" className="hidden gap-x-5 border-b px-5 py-2.5 text-[0.78125rem] font-medium text-muted-foreground md:grid md:grid-cols-[minmax(0,1.6fr)_10.5rem_minmax(0,1.2fr)_minmax(0,1.2fr)]">
                <span className="pl-5">Program and lender</span>
                <span>Requirements</span>
                <span>Products (from the research)</span>
                <span>Application</span>
              </div>
              <ul className="divide-y">
                {shown.map(({ card, gates }) => (
                  <ProgramRow key={card.id} clientId={client.id} timeZone={client.timezone} canOpen={powers.vault} kit={kit} program={card} gates={gates} open={card.key === wanted} />
                ))}
              </ul>
            </section>
          ) : q ? (
            <EmptyState icon={Search} title={`No program matches “${q}” here`}>
              {PROGRAM_TABS.some((t) => found(t.key).length > 0) ? "Another tab has a match: its count says how many." : "Try another name, lender or product, or clear the search."}
            </EmptyState>
          ) : show === "open" ? (
            <div className="card flex flex-col gap-1 px-5 py-4">
              <p className="font-medium">{PROGRAM_WORDS.noneOpen}</p>
              <p className="meta">
                {notYet.length > 0 ? `The ${notYet.length === 1 ? "program" : `${notYet.length} programs`} under Not yet each say what is missing. ` : ""}
                Requirements that read your figures change once the {profile} or the funded deals here do.
              </p>
            </div>
          ) : (
            <p className="card meta px-5 py-4">{PROGRAM_WORDS.none}</p>
          )}
        </>
      )}
    </div>
  );
}
