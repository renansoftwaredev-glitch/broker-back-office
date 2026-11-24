import { Kanban } from "lucide-react";
import Link from "next/link";
import { APP_LINK, AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { NewDealDialog } from "@/components/new-deal-dialog";
import { PipelineBoard } from "@/components/pipeline-board";
import { RowLink } from "@/components/row-link";
import { StatusBadge } from "@/components/status-badge";
import { DataList } from "@/components/ui/data-list";
import { getClient, getUserId, one, param, parseId, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { contactName } from "@/lib/contacts/phone";
import { toFieldDefs } from "@/lib/fields/form";
import { formatMoney } from "@/lib/format";
import { fileStagePhase, isRoutePipeline, type Phase, phaseGroups, PHASE_NAMES, PHASES } from "@/lib/funding/phases";
import { positiveInt } from "@/lib/ids";
import { defaultPipeline } from "@/lib/pipelines/board";
import { toBoardCard } from "@/lib/pipelines/cards";
import { createServerSupabase } from "@/lib/supabase/server";
import { INTROS } from "@/lib/page-intros";

export const metadata = { title: "Deals" };

// "Deals" on screen (Task 96g, direction §3.6); the address, the tables and the board's pipeline tabs keep their names.
const INTRO = INTROS.deals;

// Task QF-4 (QA-2 SC1, SC3): the list pages at 50 deals, newest first, by keyset (`after` the last deal shown, `before` the first; `page` is
// only the number shown); the board reads each column's newest 20 cards (pipeline_board_cards, "Show more" for older ones) and each
// column's count and value over every deal of the pipeline (pipeline_stage_totals). Every deal of a pipeline is reachable from Deals.
const LIST_PAGE = 50;
const VIEWS = [
  { label: "Board", list: false },
  { label: "List", list: true },
];

// One pipeline at a time, as a board or a list. The pipeline and the view are ids and words, so they live in the URL. `?mine=1` (Home's
// "Deals waiting on you", Task 96 review M7): the list of the viewer's own open deals in every pipeline, the same set Home counts.
// `?phase=` (Funding HQ's route, Task F1-9): on a funding pipeline, only the stages of that phase of the route (phases.ts, as the route counts
// them: a stage the client added takes the phase of the nearest named one before it), with a line that says so and a way back to every stage.
export default async function PipelinesPage({ params, searchParams }: PageProps<"/clients/[clientId]/pipelines">) {
  const clientId = parseId((await params).clientId);
  const query = await searchParams;
  const mine = param(query.mine) === "1";
  const list = mine || param(query.view) === "list";
  const base = `/clients/${clientId}/pipelines`;
  const supabase = await createServerSupabase();
  const userId = mine ? await getUserId() : null;
  const after = list ? positiveInt(param(query.after)) : null;
  const before = list && !after ? positiveInt(param(query.before)) : null;
  const asked = param(query.phase);

  // The stages, and the board's cards and totals or one page of the list. A phase's list reads its stages' deals only (the stage ids of the
  // phase are known once the stages are, so that list waits for them).
  const stagesOf = (pipelineId: number) =>
    userId
      ? supabase.from("pipeline_stages").select("id, key, name, kind, pipeline_id").eq("client_id", clientId).order("position").order("id")
      : supabase.from("pipeline_stages").select("id, key, name, kind, pipeline_id").match({ client_id: clientId, pipeline_id: pipelineId }).order("position").order("id");
  const listPage = (pipelineId: number, stageIds: number[] | null) => {
    let read = supabase
      .from("opportunities")
      .select("id, name, value_cents, status, stage_id, contact_id, owner_user_id, contacts(first_name, last_name, email, phone)")
      .match(userId ? { client_id: clientId, owner_user_id: userId, status: "open" } : { client_id: clientId, pipeline_id: pipelineId });
    if (stageIds) read = read.in("stage_id", stageIds);
    if (after) read = read.lt("id", after);
    if (before) read = read.gt("id", before);
    return read.order("id", { ascending: before !== null }).limit(LIST_PAGE + 1); // one more than shown, to know whether there are more
  };
  const board = (pipelineId: number) =>
    Promise.all([
      stagesOf(pipelineId),
      list ? null : supabase.rpc("pipeline_board_cards", { p_client_id: clientId, p_pipeline_id: pipelineId }),
      list ? null : supabase.rpc("pipeline_stage_totals", { p_client_id: clientId, p_pipeline_id: pipelineId }),
      // a list with no phase asked for needs no stages first
      list && !(asked && !mine) ? listPage(pipelineId, null) : null,
    ]);
  // Every tab link names its pipeline (?pipeline=<id>), so that board is read beside the pipeline list; it is used only when the id is one
  // of this client's pipelines, else the board is read after the list as before.
  const wanted = positiveInt(param(query.pipeline));
  // The team (who owns each deal: three reads in a row) and the deal fields need no pipeline: they start now and are awaited with the board,
  // so they never hold up the pipeline list (Task 99).
  const sideReads = Promise.all([
    getClientTeam(clientId),
    // the deal fields New deal asks for (Task 98-2d)
    supabase.from("field_definitions").select("key, label, type, options, required").match({ client_id: clientId, object: "opportunity" }).order("position"),
  ]);
  sideReads.catch(() => {}); // awaited below; a client with no pipeline returns first
  const [pipelineRows, early, client] = await Promise.all([
    supabase.from("pipelines").select("id, key, name").eq("client_id", clientId).order("position").order("id"),
    wanted === null ? null : board(wanted),
    getClient(clientId),
  ]);
  const pipelines = rows(pipelineRows, "load the pipelines");
  // UI-1 (EN858): with none asked for, a funding client opens on Business funding (defaultPipeline), as Home's card does
  const pipeline = pipelines.find((p) => p.id === wanted) ?? defaultPipeline(pipelines, client.pack_key);
  if (!pipeline) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title="Deals" intro={INTRO} />
        <p>This client has no pipelines yet. They come from its industry pack.</p>
      </div>
    );
  }

  const [[stageRows, cardRows, totalRows, firstPage], [team, fieldRows]] = await Promise.all([early && pipeline.id === wanted ? early : board(pipeline.id), sideReads]);
  const all = rows(stageRows, "load the stages");
  const phase = !mine && isRoutePipeline(pipeline.key) && (PHASES as readonly string[]).includes(asked) ? (asked as Phase) : null;
  const stages = phase === null ? all : all.filter((s) => fileStagePhase(pipeline.key, s.key, s.kind, all) === phase);
  // the owner by email from the client's team (Task 86); one who has left the client is named as such
  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const ownerOf = (user: string | null) => (user ? (emails.get(user) ?? "Someone no longer on this client") : null);
  const now = new Date().getTime();
  const shownStages = new Set(stages.map((s) => s.id));
  const cards = cardRows ? rows(cardRows, "load the deals").filter((row) => shownStages.has(row.stage_id)).map((row) => toBoardCard(row, emails, now)) : [];
  const totals = totalRows ? rows(totalRows, "load the stage totals") : [];
  // the list: a phase's deals once its stages are known; newest first whichever way it was read; one row more says another page follows
  const pageRows = list ? rows(firstPage ?? (await listPage(pipeline.id, phase ? stages.map((s) => s.id) : null)), "load the opportunities") : [];
  const more = pageRows.length > LIST_PAGE;
  const ordered = before ? pageRows.slice(0, LIST_PAGE).reverse() : pageRows.slice(0, LIST_PAGE);
  const deals = ordered.map((deal) => {
    const contact = one(deal.contacts);
    return { ...deal, contact: contact ? contactName(contact) : null, owner: ownerOf(deal.owner_user_id) };
  });
  // which list pages follow: after a cursor newer deals are there; before one, older deals are (and the extra row says newer ones are)
  const newer = before ? more : after !== null;
  const older = before ? true : more;
  const shown = positiveInt(param(query.page)) ?? 1;
  const listPageNo = before && !newer ? 1 : after || before ? shown : 1;
  const stageName = new Map(stages.map((s) => [s.id, s.name]));
  // UI-1 (EN858): a funding board's columns under the route's phases, each stage keeping its name; read over the whole pipeline, so a stage
  // the client added keeps its phase when ?phase= shows only some
  const phases = list
    ? undefined
    : phaseGroups(pipeline.key, all)
        ?.map((g) => ({ name: g.name, stages: g.stages.filter((s) => shownStages.has(s.id)).map((s) => s.id) }))
        .filter((g) => g.stages.length > 0);
  const link = (id: number, asList: boolean) => `${base}?pipeline=${id}${asList ? "&view=list" : ""}${phase ? `&phase=${phase}` : ""}`;
  const listLink = (cursor: string, to: number) => `${link(pipeline.id, true)}${mine ? "&mine=1" : ""}${cursor}${to > 1 ? `&page=${to}` : ""}`;
  const previousPage = !newer || deals.length === 0 ? null : listPageNo > 2 ? listLink(`&before=${deals[0]!.id}`, listPageNo - 1) : listLink("", 1);
  const nextPage = !older || deals.length === 0 ? null : listLink(`&after=${deals.at(-1)!.id}`, listPageNo + 1);
  // New deal starts in an open stage of the pipeline shown (on "Your open deals", the first pipeline's)
  const openStages = all.filter((s) => s.pipeline_id === pipeline.id).filter((s) => s.kind === "open");
  const newDeal = openStages.length > 0 && (
    <NewDealDialog
      clientId={clientId}
      pipeline={{ pipelineId: pipeline.id, pipeline: pipeline.name, stages: openStages.map(({ id, name }) => ({ id, name })) }}
      fields={toFieldDefs(rows(fieldRows, "load the deal fields"))}
    />
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Deals" intro={INTRO} actions={newDeal} />
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b">
        <nav aria-label="Pipelines">
          <ul className="flex flex-wrap gap-x-5">
            {pipelines.map((p) => (
              <li key={p.id} className="-mb-px">
                {p.id === pipeline.id && !mine ? (
                  <span aria-current="page" className="tab-link font-medium">{p.name}</span>
                ) : (
                  <Link href={link(p.id, list)} className="tab-link rounded-sm">{p.name}</Link>
                )}
              </li>
            ))}
          </ul>
        </nav>
        {/* Board and List: a segmented control, the chosen half a card-colored chip */}
        <nav aria-label="View">
          <ul className="flex gap-0.5 rounded-md border bg-muted p-0.5 text-sm">
            {VIEWS.map(({ label, list: asList }) => (
              <li key={label}>
                {asList === list && !mine ? (
                  <span aria-current="page" className="inline-flex h-7 items-center rounded-sm bg-card px-3 font-medium shadow-xs">{label}</span>
                ) : (
                  <Link href={link(pipeline.id, asList)} className="inline-flex h-7 items-center rounded-sm px-3 text-muted-foreground hover:text-foreground">{label}</Link>
                )}
              </li>
            ))}
          </ul>
        </nav>
      </div>
      {mine && (
        <p className="text-sm">
          Your open deals, in every pipeline. <AppLink href={base}>Show every deal</AppLink>
        </p>
      )}
      {phase && (
        <p className="text-sm">
          {`Showing the ${PHASE_NAMES[phase]} phase: ${stages.map((s) => s.name).join(", ")}. `}
          <AppLink href={`${base}?pipeline=${pipeline.id}${list ? "&view=list" : ""}`}>Show every stage</AppLink>
        </p>
      )}
      {(list ? deals.length === 0 && !previousPage : cards.length === 0) ? (
        <EmptyState icon={Kanban} title={mine ? "No open deals are yours" : phase ? "No deals in this phase" : "No deals in this pipeline yet"}>
          {mine ? "Deals you own show here while they are open." : phase ? "Show every stage to see the rest of the pipeline." : "Add one with New deal."}
        </EmptyState>
      ) : list ? (
        <div className="flex flex-col gap-3">
          {/* Task QF-4 (QA-2 SC9): under 768 px each deal is one stacked row (its name and value, then its stage, status, contact and owner),
              never wider than the screen; "No owner" stays one word and is read, not shown, on a phone, as on Contacts */}
          <DataList
            caption={mine ? "Your open deals" : `Deals in ${pipeline.name}`}
            rows={deals}
            rowKey={(deal) => deal.id}
            columns={[
              {
                header: "Name",
                phone: "title",
                className: "[overflow-wrap:anywhere]",
                cell: (deal) => <RowLink href={`/clients/${clientId}/opportunities/${deal.id}`} className="row-link">{deal.name}</RowLink>,
              },
              { header: "Stage", phone: "meta", cell: (deal) => stageName.get(deal.stage_id) },
              { header: "Status", phone: "meta", cell: (deal) => <StatusBadge status={deal.status} /> },
              {
                header: "Contact",
                phone: "meta",
                className: "[overflow-wrap:anywhere]",
                // above the row's own link, so it keeps its click
                cell: (deal) =>
                  deal.contact_id && deal.contact ? (
                    <RowLink href={`/clients/${clientId}/contacts/${deal.contact_id}`} className={`${APP_LINK} relative z-10`}>{deal.contact}</RowLink>
                  ) : (
                    <span className="max-md:sr-only">None</span>
                  ),
              },
              {
                header: "Owner",
                phone: "meta",
                className: "[overflow-wrap:anywhere]",
                cell: (deal) => deal.owner ?? <span data-slot="no-owner" className="meta whitespace-nowrap max-md:sr-only">No owner</span>,
              },
              { header: "Value", phone: "aside", num: true, className: "whitespace-nowrap", cell: (deal) => formatMoney(deal.value_cents) },
            ]}
          />
          {(previousPage || nextPage) && (
            <nav aria-label="Pages" className="flex items-center gap-4 text-sm">
              {previousPage && <AppLink href={previousPage} rel="prev">Previous page</AppLink>}
              <span>Page {listPageNo}</span>
              {nextPage && <AppLink href={nextPage} rel="next">Next page</AppLink>}
            </nav>
          )}
        </div>
      ) : (
        <PipelineBoard key={pipeline.id} clientId={clientId} pipelineId={pipeline.id} stages={stages} cards={cards} totals={totals} phases={phases} />
      )}
    </div>
  );
}
