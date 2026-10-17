import { Plus } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { TemplateGallery } from "@/components/template-gallery";
import { TriggerPicker } from "@/components/trigger-picker";
import { buttonVariants } from "@/components/ui/button";
import type { FolderPlace } from "@/components/workflow-folders";
import { ListFilters, WorkflowList } from "@/components/workflow-list";
import { triggerSpec } from "@/lib/automation/catalog";
import { buildFolderTree, subtreeIds } from "@/lib/automation/folders";
import { filterWorkflows, type ListParams, type ListStatus, parseListParams } from "@/lib/automation/list-filter";
import { countNotAdded, isAgencyOwnClient, loadFolders, loadReadyMade, loadWorkflows } from "@/lib/automation/load";
import { needsLines, problemLines, type ProblemRow } from "@/lib/automation/problems";
import { getClientPowers, parseId, row, rows as resultRows } from "@/lib/data/load";
import { formatCount } from "@/lib/format";
import { createServerSupabase } from "@/lib/supabase/server";
import { INTROS } from "@/lib/page-intros";

export const metadata = { title: "Workflows" };

// The client's workflows (engine Task 13). Owners and admins switch them on and off; every member who reaches the client builds them.
// While the client's workflows are paused (Settings → Connections, Task 15), a banner says so and why. Another names every reason Agency
// HQ flags "Workflow failing" for this client, with where to act (EN61).
// Task 78: a search by name and selects for folder and trigger, all in the address (names, statuses, folder names and trigger kinds only,
// never contact data), so a bookmark is a saved view; the trash only in the Deleted view.
// Task 95b (direction §2.1): a header with one sentence of purpose and New workflow (pinned to the bottom on a phone), views with how many
// each opens, and under the list a way to the ready-made workflows the client has not added.
// Task 97: folders beside the list. ?folder= is a folder's id (its subfolders' workflows too, unless sub=0) or "none"; the views, their
// counts and the search work inside it. New workflow from inside a folder saves into it.
export default async function WorkflowsPage({ params, searchParams }: PageProps<"/clients/[clientId]/workflows">) {
  const clientId = parseId((await params).clientId);
  const asked = parseListParams(await searchParams);
  const supabase = await createServerSupabase();
  const [all, powers, settings, problems, readyMade, folderRows] = await Promise.all([
    loadWorkflows(clientId, { deleted: asked.status === "deleted" }),
    getClientPowers(clientId),
    supabase.from("messaging_settings").select("paused_reason").eq("client_id", clientId).maybeSingle(),
    supabase.rpc("workflow_problems", { p_client_id: clientId }),
    countNotAdded(clientId),
    loadFolders(clientId),
  ]);
  const live = all.filter((w) => w.deleted === null);
  // a client with no workflow yet gets the start page in place of the list (Task 95m)
  // (or empty folders: then the list and its folders show)
  const startHere =
    live.length === 0 && folderRows.length === 0 && asked.status !== "deleted"
      ? { ready: await loadReadyMade(clientId), agencyOwn: await isAgencyOwnClient(supabase, clientId) }
      : null;
  const label = (kind: string) => triggerSpec(kind)?.label ?? "A trigger";
  const kinds = [...new Set(live.flatMap((w) => w.kinds))].sort((a, b) => label(a).localeCompare(label(b), "en"));
  // workflows per folder, outside the trash; a folder the client does not have, or a trigger no workflow has, is dropped, never echoed back
  const counted = new Map<number | null, number>();
  for (const w of live) counted.set(w.folderId, (counted.get(w.folderId) ?? 0) + 1);
  const tree = buildFolderTree(folderRows, counted);
  const { folder, trigger, sub, ...rest } = asked;
  const node = folder && folder !== "none" ? tree.byId.get(Number(folder)) : undefined;
  const place: FolderPlace = folder === "none" ? { kind: "none" } : node ? { kind: "folder", id: node.id } : { kind: "all" };
  const filters: ListParams = {
    ...rest,
    ...(place.kind === "none" ? { folder: "none" } : node ? { folder: String(node.id), ...(sub === false ? { sub } : {}) } : {}),
    ...(trigger && kinds.includes(trigger) ? { trigger } : {}),
  };
  const scope = place.kind === "none" ? new Set([null]) : node ? new Set(sub === false ? [node.id] : subtreeIds(node)) : undefined;
  const shown = filterWorkflows(all, filters, scope);
  // each view's count is the list that view opens with the same search, selects and folder; Deleted's is not loaded unless it is open
  const count = (status: ListStatus | undefined) => filterWorkflows(all, { ...filters, status }, scope).length;
  const views: { status?: ListStatus; words: string; count: number | null }[] = [
    { words: "All", count: count(undefined) },
    { status: "on", words: "On", count: count("on") },
    { status: "off", words: "Off", count: count("off") },
    { status: "draft", words: "Drafts", count: count("draft") },
    { status: "attention", words: "Needs attention", count: count("attention") },
    { status: "deleted", words: "Deleted", count: filters.status === "deleted" ? shown.length : null },
  ];
  // a count-only read (95-1 M3); with no count, the sentence goes without one
  const notAdded = readyMade?.notAdded ?? 0;
  const industry = readyMade ? `for ${readyMade.packName} businesses` : "for this business";
  const more = notAdded
    ? `${formatCount(notAdded)} more ready-made ${notAdded === 1 ? "workflow" : "workflows"} ${industry}, or build your own in plain steps.`
    : `Ready-made workflows ${industry}, or build your own in plain steps.`;

  // The generated type marks every column non-null; workflow_id and provider are null where they do not apply (ProblemRow).
  const problemRows = resultRows(problems, "load the workflow problems") as ProblemRow[];
  const base = `/clients/${clientId}/workflows`;
  return (
    <div className="flex min-w-0 flex-col gap-6 max-md:pb-20">
      <PageHeader
        title="Workflows"
        intro={INTROS.workflows}
        actions={
          <Link
            href={`${base}/new${node ? `?folder=${node.id}` : ""}`}
            data-pinned-bar
            className={`${buttonVariants()} max-md:fixed max-md:inset-x-4 max-md:bottom-4 max-md:z-20 max-md:h-12 max-md:shadow-md`}
          >
            <Plus aria-hidden="true" />
            New workflow
          </Link>
        }
      />
      <WorkflowList
        clientId={clientId}
        rows={shown}
        total={live.length}
        deleted={filters.status === "deleted"}
        folders={startHere ? null : { records: folderRows, counts: [...counted], place, base, params: filters }}
        canManage={powers.admin}
        pausedReason={row(settings, "load the sending settings")?.paused_reason ?? null}
        problems={[...problemLines(problemRows, live, clientId), ...needsLines(live, clientId)]}
        // C67: the elements given as props carry a key. WorkflowList puts each beside others; when the page's data streams in, an element
        // can arrive after the list renders, and React then checks it as a list child ("unique key" warning in development).
        empty={
          startHere && (
            // Task 95m: nothing yet, so the start page is the list (direction §2.6)
            <section key="start-here" aria-labelledby="start-here" className="flex min-w-0 flex-col gap-5">
              <div className="flex flex-col gap-1">
                <h2 id="start-here" className="font-heading text-xl leading-7 font-medium">
                  Nothing runs on its own yet. Pick what should.
                </h2>
                <p className="meta">
                  Start from a ready-made workflow, or build your own from what starts it. Nothing runs until you switch it on.{" "}
                  <Link href={`${base}?status=deleted`} className="underline underline-offset-4 hover:no-underline">
                    See deleted workflows
                  </Link>
                </p>
              </div>
              <div className="grid min-w-0 items-start gap-8 min-[1100px]:grid-cols-[minmax(0,1fr)_23rem]">
                <TemplateGallery clientId={clientId} heading={`Ready-made ${industry}`} own={startHere.ready.own} other={startHere.ready.other} />
                <TriggerPicker clientId={clientId} agencyOwn={startHere.agencyOwn} />
              </div>
            </section>
          )
        }
        more={more}
        // nothing to filter yet: no views, search or trigger select above the start page (95-3 review m9)
        filters={startHere ? null : (
            <ListFilters
              key="filters"
              base={base}
              filters={filters}
              views={views}
              triggers={kinds.map((kind) => ({ kind, label: label(kind) }))}
              folder={node ? { name: node.name, subfolders: node.children.length > 0 } : null}
            />
          )}
      />
    </div>
  );
}
