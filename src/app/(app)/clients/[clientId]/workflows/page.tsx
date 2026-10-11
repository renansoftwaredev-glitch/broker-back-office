import { AppLink } from "@/components/app-link";
import { SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { WorkflowList } from "@/components/workflow-list";
import { triggerSpec } from "@/lib/automation/catalog";
import { filterWorkflows, type ListParams, type ListStatus, parseListParams } from "@/lib/automation/list-filter";
import { loadWorkflows } from "@/lib/automation/load";
import { problemLines, type ProblemRow } from "@/lib/automation/problems";
import { getClientPowers, parseId, row, rows as resultRows } from "@/lib/data/load";
import { formatCount } from "@/lib/format";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Workflows" };

const STATUS_WORDS: Record<ListStatus, string> = { on: "On", off: "Off", draft: "Draft only", attention: "Needs attention", deleted: "Deleted" };

// The client's workflows (engine Task 13). Owners and admins switch them on and off; every member who reaches the client builds them.
// While the client's workflows are paused (Settings → Connections, Task 15), a banner says so and why. Another names every reason Agency
// HQ flags "Workflow failing" for this client, with where to act (EN61).
// Task 78: a search by name and selects for status, folder and trigger, all in the address (names, statuses, folder names and trigger kinds
// only, never contact data), so a bookmark is a saved view; links for All · On · Off · Needs attention (N) · Deleted, N being the rows that
// link opens; the trash only in the Deleted view.
export default async function WorkflowsPage({ params, searchParams }: PageProps<"/clients/[clientId]/workflows">) {
  const clientId = parseId((await params).clientId);
  const asked = parseListParams(await searchParams);
  const supabase = await createServerSupabase();
  const [all, powers, settings, problems] = await Promise.all([
    loadWorkflows(clientId, { deleted: asked.status === "deleted" }),
    getClientPowers(clientId),
    supabase.from("messaging_settings").select("paused_reason").eq("client_id", clientId).maybeSingle(),
    supabase.rpc("workflow_problems", { p_client_id: clientId }),
  ]);
  const live = all.filter((w) => w.deleted === null);
  const folders = [...new Set(live.flatMap((w) => (w.folder === null ? [] : [w.folder])))].sort((a, b) => a.localeCompare(b, "en"));
  const label = (kind: string) => triggerSpec(kind)?.label ?? "A trigger";
  const kinds = [...new Set(live.flatMap((w) => w.kinds))].sort((a, b) => label(a).localeCompare(label(b), "en"));
  // a folder or trigger no workflow has is dropped too, never echoed back
  const { folder, trigger, ...rest } = asked;
  const filters: ListParams = { ...rest, ...(folder && folders.includes(folder) ? { folder } : {}), ...(trigger && kinds.includes(trigger) ? { trigger } : {}) };
  const shown = filterWorkflows(all, filters);
  const attention = filterWorkflows(all, { ...filters, status: "attention" }).length;

  const base = `/clients/${clientId}/workflows`;
  // the address for these filters with another status (none: All)
  const href = (status: ListStatus | undefined) => {
    const search = new URLSearchParams();
    if (filters.q) search.set("q", filters.q);
    if (status) search.set("status", status);
    if (filters.folder) search.set("folder", filters.folder);
    if (filters.trigger) search.set("trigger", filters.trigger);
    return search.size ? `${base}?${search}` : base;
  };
  const views: [ListStatus | undefined, string][] = [
    [undefined, "All"],
    ["on", "On"],
    ["off", "Off"],
    ["attention", `Needs attention (${formatCount(attention)})`],
    ["deleted", "Deleted"],
  ];

  // The generated type marks every column non-null; workflow_id and provider are null where they do not apply (ProblemRow).
  const problemRows = resultRows(problems, "load the workflow problems") as ProblemRow[];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h1 className="page-title">Workflows</h1>
      <WorkflowList
        clientId={clientId}
        rows={shown}
        total={live.length}
        deleted={filters.status === "deleted"}
        folders={folders}
        canManage={powers.admin}
        pausedReason={row(settings, "load the sending settings")?.paused_reason ?? null}
        problems={problemLines(problemRows, live, clientId)}
        filters={
          <div className="flex flex-col gap-3">
            <nav aria-label="Workflow views" className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
              {views.map(([status, words]) => (
                <AppLink
                  key={words}
                  href={href(status)}
                  aria-current={filters.status === status ? "page" : undefined}
                  className={filters.status === status ? "font-semibold no-underline" : ""}
                >
                  {words}
                </AppLink>
              ))}
            </nav>
            <p className="meta">Needs attention: failed runs, or something it needs while on.</p>
            {/* a GET form: reading only. Keyed by the filters, so a view link shows its own values in the fields. */}
            <form key={href(filters.status)} role="search" aria-label="Find workflows" action={base} method="get" className="flex flex-wrap items-end gap-3">
              <TextField id="q" label="Search by name" type="search" autoComplete="off" maxLength={80} defaultValue={filters.q ?? ""} />
              <SelectField id="status" label="Status" defaultValue={filters.status ?? ""}>
                <option value="">All</option>
                {(Object.keys(STATUS_WORDS) as ListStatus[]).map((status) => (
                  <option key={status} value={status}>
                    {STATUS_WORDS[status]}
                  </option>
                ))}
              </SelectField>
              <SelectField id="folder" label="Folder" defaultValue={filters.folder ?? ""}>
                <option value="">All folders</option>
                {folders.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </SelectField>
              <SelectField id="trigger" label="Trigger" defaultValue={filters.trigger ?? ""}>
                <option value="">Any trigger</option>
                {kinds.map((kind) => (
                  <option key={kind} value={kind}>
                    {label(kind)}
                  </option>
                ))}
              </SelectField>
              <Button type="submit" variant="outline">
                Show
              </Button>
            </form>
          </div>
        }
      />
    </div>
  );
}
