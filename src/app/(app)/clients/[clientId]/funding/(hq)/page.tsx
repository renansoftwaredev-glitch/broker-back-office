import { notFound } from "next/navigation";
import { AgentFiles } from "@/components/funding/agent-files";
import { AppLink } from "@/components/app-link";
import { AttentionList } from "@/components/attention-list";
import { Commissions } from "@/components/funding/hq/commissions";
import { FeesOwed } from "@/components/funding/hq/fees-owed";
import { HqHeader } from "@/components/funding/hq/header";
import { HqHeadline } from "@/components/funding/hq/headline";
import { CopyLink } from "@/components/partners/copy-link";
import { NextLender } from "@/components/funding/hq/next-lender";
import { Renewals } from "@/components/funding/hq/renewals";
import { Scorecard } from "@/components/funding/hq/scorecard";
import { Watches } from "@/components/funding/hq/watches";
import {
  asOfWords, feesOwedCard, figuresCard, HQ_WORDS, headlineFacts, headlineSentence, hqOwner, hqPeriod, ledgerRows, nextProgram, periodWords, scoreRows, upkeepLines,
  withFigures,
} from "@/components/funding/hq/words";
import { type FundedFile, FundedFiles, FundingNumbers, type MoneyFigures, numberCells, vaultBursts } from "@/components/funding/hq-panels";
import { fundingFiles, loadBroker } from "@/lib/data/lenders";
import { getClient, getClientPowers, one, param, parseId, row, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { FUNDING_PRODUCTS } from "@/lib/funding/authorizations";
import {
  figuresWaiting, fundingBoardHref, type FundingFile, fundingNeeds, fundingTiles, hqMoney, hqNeeds, hqRoute, hqScorecard, type LenderStat, stuckReasons,
} from "@/lib/funding/hq";
import type { Phase } from "@/lib/funding/phases";
import { dayWords, readGates } from "@/lib/funding/lenders";
import { rankPrograms } from "@/lib/funding/programs";
import { watchCard, watchRowsOf } from "@/lib/funding/watch";
import type { AttentionItem } from "@/lib/hq/attention";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { addDays, daysBetween, localDate } from "@/lib/time";
import { ACCESS_WORDS } from "@/lib/vault/access-log";
import { appUrl } from "@/lib/app-url";

export const metadata = { title: "Funding HQ" };

// The two funding pipelines, and the word Funding HQ says for each when it splits the open files (fix round 1, EN860 M1).
const FUNDING_BOARDS = [
  { key: "business_funding", word: "business" },
  { key: "personal_funding", word: "personal" },
] as const;

// A funding client's Funding HQ (Task F1-9, funding spec §17.2: MC's screen 2, "The route"; Funding Task 29 and Task 98-3a before it).
// Funding clients only; any other client gets a 404. With the lender hub on the plan, top to bottom:
//  * the header: the date and time on the client's calendar, All processors (`?owner=`: the route, the sentence, the stuck lines and the
//    needs follow one deal owner; the commissions and the scorecard stay client-wide) and New deal (the staff form, FUND/apply);
//  * the headline card: the month's sentence (dollars for money-grant holders, a count for everyone else), the facts line and the route,
//    counted in SQL over every open file (funding_hq_route; F1-2c);
//  * Needs you: a vault alert (owners and admins), then hqNeeds's cards in §17.2's order with the statement numbers waiting to be confirmed
//    (F1-10, vault holders only: G1; one owner's under All processors), then lender upkeep (existing). Task F1-11 (C482, EN757; Renan on
//    the state deadline cards: "Remove them"): no state deadline line, button or "Not applying" list; the data stays; F2-E: a watch card
//    when a 120-day check is due;
//  * "Fees owed" (F2-A, money grant), then "Closed files we are watching" (F2-E, every member: funding_watches_list's open watches);
//  * "Commissions, promised and paid" (funding_hq_money, this year, read only for holders of the money grant) beside "Renewals coming due";
//  * the lender scorecard over its period (`?from=&to=`, default Jan 1 to today; funding_scorecard leaves the money keys out for anyone
//    without the money grant) with "Next lender to join".
// Each read is made once per request (C438); the route answers every stuck rule itself, so funding_files is not read on this path.
// Without the lender hub the three reads refuse (PL001), so the page keeps its earlier panels from funding_files: the needs, the numbers
// and this year's funded files, the stuck files with every reason stuckReasons gives (as Agency HQ counts them).
export default async function FundingHqPage({ params, searchParams }: PageProps<"/clients/[clientId]/funding">) {
  const id = parseId((await params).clientId);
  // The viewer's powers need only the id: read beside the client, not after it (Task 99, fix round 1). Awaited below; a client of another
  // pack returns first.
  const powersRead = getClientPowers(id);
  powersRead.catch(() => {});
  const client = await getClient(id);
  if (client.pack_key !== "funding") notFound();
  const query = await searchParams;
  const now = new Date();
  const today = localDate(now, client.timezone);
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const supabase = await createServerSupabase();
  const mine = { client_id: id };
  const [powers, lenderHub] = await Promise.all([powersRead, moduleOn(id, "lender_hub")]);

  // What both paths read: the vault alerts (owners and admins) and the team (who opened the vault, the processors).
  const shared = Promise.all([powers.admin ? supabase.rpc("vault_open_bursts", { p_client_id: id }) : null, getClientTeam(id)]);
  shared.catch(() => {});

  // Needs you: a vault alert first, then `others`.
  async function needsList(others: AttentionItem[], empty: string) {
    const [bursts, team] = await shared;
    const emails = new Map(team.map((m) => [m.userId, m.email]));
    const vault = fundingNeeds(id, { stuck: [], upkeep: [], bursts: bursts ? vaultBursts(rows(bursts, "load the vault alerts"), emails) : [], timeZone: client.timezone });
    return (
      <AttentionList
        id="needs"
        anchor="needs"
        title={HQ_WORDS.needs}
        items={[...vault, ...others]}
        // owners and admins: the full vault access log (Task 36, FR58), whether or not an alert is open
        aside={
          powers.admin && (
            <AppLink href={`/clients/${id}/settings/vault-log`} className="inline-flex min-h-6 items-center text-sm">
              {ACCESS_WORDS.link}
            </AppLink>
          )
        }
        empty={empty}
      />
    );
  }

  const asOf = asOfWords(now, client.timezone);
  if (!lenderHub) {
    // Without the lender hub: the files the page reads (open ones for the stuck lines, funded this year, links made since the day before
    // this month began, every one of them in pages under the API's 1,000-row cap, C399) and, for money holders, the fee figures.
    const monthStart = `${today.slice(0, 7)}-01`;
    const [fileRows, moneyRows, fees, owedRows] = await Promise.all([
      fundingFiles(supabase, id, yearStart, addDays(monthStart, -1)),
      powers.money ? supabase.rpc("funding_money_stats", { p_client_id: id, p_from: monthStart, p_to: today }) : null,
      powers.money ? supabase.from("deal_fees").select("id", { count: "exact", head: true }).match(mine) : null,
      powers.money ? supabase.rpc("funding_fees_owed", { p_client_id: id }) : null, // F2-A: the money grant only
    ]);
    const owed = owedRows ? rows(owedRows, "load the fees owed") : null;
    const feesCard = owed ? feesOwedCard(owed) : null;
    const files = fileRows as FundingFile[]; // the generated types mark every column of funding_files non-null
    let money: MoneyFigures | null = null;
    if (moneyRows && fees) {
      const [m] = rows(moneyRows, "load the fee figures");
      row(fees, "count the fee lines"); // a failed count is an error page, as any failed query
      if (m) money = { ...m, hasFees: (fees.count ?? 0) > 0, hasCommissions: false };
    }
    // every stuck reason, as Agency HQ counts a file stuck (F1-9 (i)), oldest in its stage first
    const stuck: AttentionItem[] = files
      .map((f) => ({ f, reasons: stuckReasons(f, now).map((r) => r.text) }))
      .filter(({ reasons }) => reasons.length > 0)
      .sort((a, b) => (a.f.entered_stage_at ?? "~").localeCompare(b.f.entered_stage_at ?? "~") || a.f.opportunity_id - b.f.opportunity_id)
      .flatMap(({ f, reasons }) => fundingNeeds(id, { stuck: [{ id: f.opportunity_id, name: f.name, stage: f.stage_name, reasons }], upkeep: [], bursts: [], timeZone: client.timezone }));
    const fundedThisYear = files.filter((f) => f.stage_kind === "won" && f.funded_cents !== null && f.funded_on !== null && f.funded_on >= yearStart);
    const funded: FundedFile[] = fundedThisYear
      .sort((a, b) => b.funded_on!.localeCompare(a.funded_on!) || b.opportunity_id - a.opportunity_id)
      .map((f) => ({ id: f.opportunity_id, name: f.name, cents: f.funded_cents!, fundedOn: dayWords(f.funded_on!), days: f.created_on === null ? null : daysBetween(f.created_on, f.funded_on!) }));
    return (
      <div className="flex min-w-0 flex-col gap-7">
        <HqHeader clientId={id} asOf={asOf} owner={null} team={null} period={null} />
        <p className="meta -mt-4">{HQ_WORDS.noHub}</p>
        {await needsList([...stuck, ...(feesCard ? [feesCard] : [])], "Nothing needs you today: no file is stuck.")}
        {owed && <FeesOwed clientId={id} fees={owed} />}
        {/* fix round 1 M4: without the money power the funded tiles count files and the list has no amount column */}
        <FundingNumbers
          cells={numberCells(id, fundingTiles(files, today), money, false, {
            month: fundedThisYear.filter((f) => f.funded_on!.startsWith(today.slice(0, 7))).length,
            year: fundedThisYear.length,
          })}
        />
        <FundedFiles clientId={id} files={funded} money={money !== null} />
      </div>
    );
  }

  const owner = hqOwner(param(query.owner));
  const asked = { from: param(query.from), to: param(query.to) };
  const period = hqPeriod(asked.from, asked.to, today);
  // fix round 1 (EN860, M1): each funding pipeline's open files (the route's own filter: open, and one processor's under All processors), so
  // the headline's count opens a board whose count is its own
  const openIn = (key: string) => {
    const read = supabase.from("opportunities").select("id, pipelines!inner(key)", { count: "exact", head: true }).match({ ...mine, status: "open", "pipelines.key": key });
    return owner ? read.eq("owner_user_id", owner) : read;
  };
  const [route, card, money, owedRows, statRows, programRows, broker, pipelineRows, [, team], waiting, openCounts, watchRead, slugRead, agentRead] = await Promise.all([
    hqRoute(supabase, id, owner),
    hqScorecard(supabase, id, period.from, period.to),
    powers.money ? hqMoney(supabase, id, yearStart, today) : null, // the money grant only: nobody else's page or payload carries it
    powers.money ? supabase.rpc("funding_fees_owed", { p_client_id: id }) : null, // F2-A: Fees owed, the money grant only too
    // lender upkeep (existing): the active lenders' contact and review dates and volume; the broker's insurance comes with loadBroker's
    // profile below (fix round 1 M3: the broker profile is read once)
    supabase.rpc("funding_lender_stats", { p_client_id: id, p_from: yearStart, p_to: today }),
    // Next lender to join: the programs, by their entry gates against the broker's computed figures (as Programs groups them)
    supabase.from("lender_programs").select("id, name, gates, products, opportunity_id, lenders!lender_programs_client_id_lender_id_fkey(name, status)").match(mine).order("name"),
    loadBroker(supabase, id, today),
    supabase.from("pipelines").select("id, key").match(mine).in("key", FUNDING_BOARDS.map((b) => b.key)),
    shared,
    // F1-10 (§17.2 item 3): only a vault holder reads statement rows (G1); All processors keeps one owner's deals, as the route does
    powers.vault ? figuresWaiting(supabase, id).then((w) => ownersOnly(supabase, id, owner, w.deals)) : [],
    Promise.all(FUNDING_BOARDS.map((b) => openIn(b.key))),
    // F2-E (§8.3): the open 120-day watches, for every member (no money in them)
    supabase.rpc("funding_watches_list", { p_client_id: id }), // EN921 (M7): without a deal, the open watches only
    supabase.from("clients").select("booking_slug").eq("id", id).maybeSingle(), // F2-H: the online application's address
    supabase.rpc("agent_files_new", { p_client_id: id }), // broker P1 Task 7: Sent by agents
  ]);
  const slug = row(slugRead, "load the client")?.booking_slug ?? null;
  const owed = owedRows ? rows(owedRows, "load the fees owed") : null;
  const feesCard = owed ? feesOwedCard(owed) : null;
  const watches = watchRowsOf(rows(watchRead, "load the watches"));
  const watchesCard = watchCard(watches, today);
  const stats = rows(statRows, "load the lender figures") as unknown as LenderStat[]; // decline_codes is typed Json
  const upkeep = fundingNeeds(id, {
    stuck: [],
    // fix round 1 M4: a lender's funded dollars and volume minimum are money; others read the line with no figure
    upkeep: upkeepLines(stats, { insurance_expires_on: broker.profile?.insurance_expires_on ?? null }, today, powers.money),
    bursts: [],
    timeZone: client.timezone,
  });
  const ranked = rankPrograms(
    rows(programRows, "load the programs").map((p) => ({ ...p, lender: one(p.lenders), gates: readGates(p.gates) })),
    broker.figures,
    [...FUNDING_PRODUCTS],
  );
  const next = nextProgram(ranked.open); // fix round 1 I2: not started, of a prospect lender, in Programs' order
  const fundingPipelines = rows(pipelineRows, "load the funding pipelines");
  const pipelineId = fundingPipelines.find((p) => p.key === "business_funding")?.id ?? null;
  const boards = FUNDING_BOARDS.flatMap(({ key, word }, i) => {
    const pipeline = fundingPipelines.find((p) => p.key === key);
    const files = row({ data: openCounts[i]!.count, error: openCounts[i]!.error }, "count the open files") ?? 0;
    return pipeline ? [{ href: `/clients/${id}/pipelines?pipeline=${pipeline.id}`, files, word }] : [];
  });
  const boardHref = (phase: Phase) => fundingBoardHref(id, pipelineId, phase);

  return (
    <div className="flex min-w-0 flex-col gap-7">
      <HqHeader clientId={id} asOf={asOf} owner={owner} team={team} period={asked.from || asked.to ? asked : null} />
      {/* UI-1 (EN858): the open files' count opens their board, or one per funding pipeline (fix round 1, EN860 M1) */}
      <HqHeadline sentence={headlineSentence(route)} facts={headlineFacts(id, route, boards)} route={route} boardHref={boardHref} />
      {/* F2-H (Nice to have 1): the public online application (/apply/<slug>, open with the lender hub), for every member who reaches the client */}
      {slug && (
        <section aria-labelledby="hq-apply" className="flex flex-col gap-2">
          <h2 id="hq-apply" className="section-title">
            {HQ_WORDS.applyLink}
          </h2>
          <p className="meta">{HQ_WORDS.applyLinkLead}</p>
          <CopyLink url={appUrl(`/apply/${slug}`)} label={HQ_WORDS.applyLinkCopy} />
        </section>
      )}
      <AgentFiles clientId={id} files={rows(agentRead, "load the agents' files")} timeZone={client.timezone} />
      {await needsList(
        [...withFigures(hqNeeds(id, route, pipelineId), figuresCard(id, waiting, client.timezone)), ...(feesCard ? [feesCard] : []), ...(watchesCard ? [watchesCard] : []), ...upkeep],
        "Nothing needs you today: no file is stuck and no lender needs upkeep.",
      )}
      {owed && <FeesOwed clientId={id} fees={owed} />}
      <Watches clientId={id} watches={watches} today={today} money={powers.money} />
      <div className={money ? "grid items-start gap-6 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]" : "grid"}>
        {money && <Commissions rows={ledgerRows(money, today)} />}
        <Renewals clientId={id} route={route} />
      </div>
      <Scorecard
        clientId={id}
        rows={scoreRows(card)}
        period={periodWords(period)}
        from={period.from}
        to={period.to}
        asked={Boolean(asked.from || asked.to)}
        refused={period.refused}
        owner={owner}
        join={<NextLender clientId={id} program={next.program} more={next.more} />}
      />
    </div>
  );
}

// The deals waiting for their statement numbers that the chosen processor owns (All processors: one owner's needs, as funding_hq_route counts
// them by owner_user_id); every one with no processor chosen.
async function ownersOnly<T extends { opportunity_id: number }>(supabase: Awaited<ReturnType<typeof createServerSupabase>>, clientId: number, owner: string | null, deals: T[]): Promise<T[]> {
  if (owner === null || deals.length === 0) return deals;
  const theirs = rows(
    await supabase.from("opportunities").select("id").match({ client_id: clientId, owner_user_id: owner }).in("id", deals.map((d) => d.opportunity_id)),
    "load the processor's deals",
  );
  return deals.filter((d) => theirs.some((o) => o.id === d.opportunity_id));
}
