import { Kanban } from "lucide-react";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { PipelineBoard } from "@/components/pipeline-board";
import { StatusBadge } from "@/components/status-badge";
import { one, parseId, rows } from "@/lib/data/load";
import { contactName, formatMoney } from "@/lib/format";
import { positiveInt } from "@/lib/ids";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Pipelines" };

const DEAL_LIMIT = 500;
const VIEWS = [
  { label: "Board", list: false },
  { label: "List", list: true },
];
const param = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

// One pipeline at a time, as a board or a list. The pipeline and the view are ids and words, so they live in the URL.
export default async function PipelinesPage({ params, searchParams }: PageProps<"/clients/[clientId]/pipelines">) {
  const clientId = parseId((await params).clientId);
  const query = await searchParams;
  const list = param(query.view) === "list";
  const base = `/clients/${clientId}/pipelines`;
  const supabase = await createServerSupabase();

  const pipelines = rows(
    await supabase.from("pipelines").select("id, name").eq("client_id", clientId).order("position").order("id"),
    "load the pipelines",
  );
  const wanted = positiveInt(param(query.pipeline));
  const pipeline = pipelines.find((p) => p.id === wanted) ?? pipelines[0];
  if (!pipeline) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="page-title">Pipelines</h1>
        <p>This client has no pipelines yet. They come from its industry pack.</p>
      </div>
    );
  }

  const [stageRows, dealRows] = await Promise.all([
    supabase.from("pipeline_stages").select("id, name, kind").match({ client_id: clientId, pipeline_id: pipeline.id }).order("position").order("id"),
    supabase
      .from("opportunities")
      .select("id, name, value_cents, status, stage_id, contact_id, contacts(first_name, last_name, email, phone)")
      .match({ client_id: clientId, pipeline_id: pipeline.id })
      .order("id", { ascending: false })
      .limit(DEAL_LIMIT + 1), // one more than shown, to know whether there are more
  ]);
  const stages = rows(stageRows, "load the stages");
  const found = rows(dealRows, "load the opportunities");
  const deals = found.slice(0, DEAL_LIMIT).map((deal) => {
    const contact = one(deal.contacts);
    return { ...deal, contact: contact ? contactName(contact) : null };
  });
  const stageName = new Map(stages.map((s) => [s.id, s.name]));
  const link = (id: number, asList: boolean) => `${base}?pipeline=${id}${asList ? "&view=list" : ""}`;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="page-title">Pipelines</h1>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <nav aria-label="Pipelines">
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {pipelines.map((p) => (
              <li key={p.id}>
                {p.id === pipeline.id ? (
                  <span aria-current="page" className="font-semibold">{p.name}</span>
                ) : (
                  <AppLink href={link(p.id, list)}>{p.name}</AppLink>
                )}
              </li>
            ))}
          </ul>
        </nav>
        <nav aria-label="View">
          <ul className="flex gap-4">
            {VIEWS.map(({ label, list: asList }) => (
              <li key={label}>
                {asList === list ? (
                  <span aria-current="page" className="font-semibold">{label}</span>
                ) : (
                  <AppLink href={link(pipeline.id, asList)}>{label}</AppLink>
                )}
              </li>
            ))}
          </ul>
        </nav>
      </div>
      {!(list && deals.length === 0) && <p className="text-sm text-muted-foreground">Add a deal from a contact&apos;s page.</p>}
      {found.length > DEAL_LIMIT && <p className="text-sm">Showing the newest {DEAL_LIMIT} deals.</p>}

      {list ? (
        deals.length === 0 ? (
          <EmptyState icon={Kanban} title="No deals in this pipeline yet">Add a deal from a contact&apos;s page.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <caption className="sr-only">Opportunities in {pipeline.name}</caption>
              <thead>
                <tr>
                  {["Name", "Contact", "Stage", "Status", "Value"].map((heading) => <th key={heading} scope="col" className={heading === "Value" ? "num" : undefined}>{heading}</th>)}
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
                    <td>{stageName.get(deal.stage_id)}</td>
                    <td><StatusBadge status={deal.status} /></td>
                    <td className="num">{formatMoney(deal.value_cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : (
        <PipelineBoard
          key={pipeline.id}
          clientId={clientId}
          stages={stages}
          cards={deals.map((deal) => ({
            id: deal.id,
            name: deal.name,
            value: formatMoney(deal.value_cents),
            status: deal.status,
            stage_id: deal.stage_id,
            contact: deal.contact,
          }))}
        />
      )}
    </div>
  );
}
