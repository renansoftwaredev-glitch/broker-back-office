import { Kanban } from "lucide-react";
import Link from "next/link";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { NewDealDialog } from "@/components/new-deal-dialog";
import { PipelineBoard } from "@/components/pipeline-board";
import { StatusBadge } from "@/components/status-badge";
import { getUserId, one, param, parseId, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { contactName } from "@/lib/contacts/phone";
import { toFieldDefs } from "@/lib/fields/form";
import { formatMoney } from "@/lib/format";
import { fileStagePhase, isRoutePipeline, type Phase, PHASE_NAMES, PHASES } from "@/lib/funding/phases";
import { positiveInt } from "@/lib/ids";
import { ownerInitials } from "@/lib/pipelines/board";
import { createServerSupabase } from "@/lib/supabase/server";
import { INTROS } from "@/lib/page-intros";

export const metadata = { title: "Deals" };

// "Deals" on screen (Task 96g, direction §3.6); the address, the tables and the board's pipeline tabs keep their names.
const INTRO = INTROS.deals;

const DEAL_LIMIT = 500;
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

  const board = (pipelineId: number) =>
    Promise.all([
      userId
        ? supabase.from("pipeline_stages").select("id, key, name, kind, pipeline_id").eq("client_id", clientId).order("position").order("id")
        : supabase.from("pipeline_stages").select("id, key, name, kind, pipeline_id").match({ client_id: clientId, pipeline_id: pipelineId }).order("position").order("id"),
      supabase
        .from("opportunities")
        .select("id, name, value_cents, status, stage_id, stage_entered_at, contact_id, owner_user_id, contacts(first_name, last_name, email, phone)")
        .match(userId ? { client_id: clientId, owner_user_id: userId, status: "open" } : { client_id: clientId, pipeline_id: pipelineId })
        .order("id", { ascending: false })
        .limit(DEAL_LIMIT + 1), // one more than shown, to know whether there are more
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
  const [pipelineRows, early] = await Promise.all([
    supabase.from("pipelines").select("id, key, name").eq("client_id", clientId).order("position").order("id"),
    wanted === null ? null : board(wanted),
  ]);
  const pipelines = rows(pipelineRows, "load the pipelines");
  const pipeline = pipelines.find((p) => p.id === wanted) ?? pipelines[0];
  if (!pipeline) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title="Deals" intro={INTRO} />
        <p>This client has no pipelines yet. They come from its industry pack.</p>
      </div>
    );
  }

  const [[stageRows, dealRows], [team, fieldRows]] = await Promise.all([early && pipeline.id === wanted ? early : board(pipeline.id), sideReads]);
  const all = rows(stageRows, "load the stages");
  const asked = param(query.phase);
  const phase = !mine && isRoutePipeline(pipeline.key) && (PHASES as readonly string[]).includes(asked) ? (asked as Phase) : null;
  const stages = phase === null ? all : all.filter((s) => fileStagePhase(pipeline.key, s.key, s.kind, all) === phase);
  const inPhase = new Set(stages.map((s) => s.id));
  const read = rows(dealRows, "load the opportunities");
  // the newest DEAL_LIMIT + 1 deals of the pipeline, whatever their stage, so with a phase the cap is told from that read, before the filter
  // (F1-9 fix round 1 M2): an older file of the phase is never left out without a word
  const capped = read.length > DEAL_LIMIT;
  // with a phase the note stands above the board or its empty state, so it shows even when the phase has nothing left in the newest
  const capNote = phase ? `This phase shows the deals among the pipeline's newest ${DEAL_LIMIT}; older ones are not on this board.` : null;
  const found = read.filter((deal) => phase === null || inPhase.has(deal.stage_id));
  // the owner by email from the client's team (Task 86); one who has left the client is named as such
  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const ownerOf = (user: string | null) => (user ? (emails.get(user) ?? "Someone no longer on this client") : null);
  const deals = found.slice(0, DEAL_LIMIT).map((deal) => {
    const contact = one(deal.contacts);
    return { ...deal, contact: contact ? contactName(contact) : null, owner: ownerOf(deal.owner_user_id) };
  });
  const stageName = new Map(stages.map((s) => [s.id, s.name]));
  const link = (id: number, asList: boolean) => `${base}?pipeline=${id}${asList ? "&view=list" : ""}${phase ? `&phase=${phase}` : ""}`;
  // New deal starts in an open stage of the pipeline shown (on "Your open deals", the first pipeline's)
  const openStages = all.filter((s) => s.pipeline_id === pipeline.id).filter((s) => s.kind === "open");
  const newDeal = openStages.length > 0 && (
    <NewDealDialog
      clientId={clientId}
      pipeline={{ pipelineId: pipeline.id, pipeline: pipeline.name, stages: openStages.map(({ id, name }) => ({ id, name })) }}
      fields={toFieldDefs(rows(fieldRows, "load the deal fields"))}
    />
  );
  const now = new Date().getTime();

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
      {capped && (capNote || list) && <p className="meta">{capNote ?? `Showing the newest ${DEAL_LIMIT} deals.`}</p>}

      {deals.length === 0 ? (
        <EmptyState icon={Kanban} title={mine ? "No open deals are yours" : phase ? "No deals in this phase" : "No deals in this pipeline yet"}>
          {mine ? "Deals you own show here while they are open." : phase ? "Show every stage to see the rest of the pipeline." : "Add one with New deal."}
        </EmptyState>
      ) : list ? (
        <div className="overflow-x-auto">
          <table className="data-table">
            <caption className="sr-only">{mine ? "Your open deals" : `Deals in ${pipeline.name}`}</caption>
            <thead>
              <tr>
                {["Name", "Contact", "Owner", "Stage", "Status", "Value"].map((heading) => <th key={heading} scope="col" className={heading === "Value" ? "num" : undefined}>{heading}</th>)}
              </tr>
            </thead>
            <tbody>
              {deals.map((deal) => (
                <tr key={deal.id}>
                  <th scope="row">
                    <AppLink href={`/clients/${clientId}/opportunities/${deal.id}`}>{deal.name}</AppLink>
                  </th>
                  <td>
                    {deal.contact_id && deal.contact ? <AppLink href={`/clients/${clientId}/contacts/${deal.contact_id}`}>{deal.contact}</AppLink> : "None"}
                  </td>
                  <td className="[overflow-wrap:anywhere]">{deal.owner ?? "No owner"}</td>
                  <td>{stageName.get(deal.stage_id)}</td>
                  <td><StatusBadge status={deal.status} /></td>
                  <td className="num">{formatMoney(deal.value_cents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        // ponytail: the rail and column totals add up the loaded deals (at most DEAL_LIMIT); parity Tasks 28-29 pass server totals instead and drop this note
        <PipelineBoard
          key={pipeline.id}
          clientId={clientId}
          stages={stages}
          note={capped && !capNote ? `Totals cover the newest ${DEAL_LIMIT} deals.` : null}
          cards={deals.map((deal) => ({
            id: deal.id,
            name: deal.name,
            value: formatMoney(deal.value_cents),
            value_cents: deal.value_cents,
            status: deal.status,
            stage_id: deal.stage_id,
            contact: deal.contact,
            owner: deal.owner ? { email: deal.owner, initials: emails.has(deal.owner_user_id ?? "") ? ownerInitials(deal.owner) : "?" } : null,
            days: Math.max(0, Math.floor((now - Date.parse(deal.stage_entered_at)) / 86_400_000)),
          }))}
        />
      )}
    </div>
  );
}
