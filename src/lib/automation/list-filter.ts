import { triggerSpec } from "./catalog";
import type { WorkflowRow } from "./load";

// The Workflows list's filters (engine Task 78), read from the address: a workflow's name, status, folder or trigger kind, never contact
// data. A bookmark of a filtered list is a saved view. Keys and values that are not the list's own are dropped, never echoed back.
// Task 97: the folder is its id ("none": the workflows in no folder), and its subfolders are shown too unless `sub=0`.

export const LIST_STATUSES = ["on", "off", "draft", "attention", "deleted"] as const;
export type ListStatus = (typeof LIST_STATUSES)[number];
export type ListParams = { q?: string /* 1–80 */; status?: ListStatus; folder?: string /* an id, or "none" */; sub?: false; trigger?: string };

const FOLDER = /^(none|[1-9]\d{0,17})$/;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

export function parseListParams(searchParams: Record<string, string | string[] | undefined>): ListParams {
  const params: ListParams = {};
  const q = first(searchParams.q).trim();
  if (q.length >= 1 && q.length <= 80) params.q = q;
  const status = first(searchParams.status);
  if ((LIST_STATUSES as readonly string[]).includes(status)) params.status = status as ListStatus;
  const folder = first(searchParams.folder);
  if (FOLDER.test(folder)) params.folder = folder;
  if (first(searchParams.sub) === "0") params.sub = false;
  const trigger = first(searchParams.trigger);
  if (triggerSpec(trigger)) params.trigger = trigger;
  return params;
}

/** "Needs attention", as the page says it: failed runs, or something it needs while on. A workflow in the trash never does. */
export const needsAttention = (row: WorkflowRow): boolean => row.deleted === null && (row.failed > 0 || (row.enabled && row.needs.length > 0));

// The trash shows only in its own view, and nothing else does there. `scope`: the folders shown (null for the workflows in no folder); all of
// them when it is left out.
export function filterWorkflows(rows: WorkflowRow[], p: ListParams, scope?: ReadonlySet<number | null>): WorkflowRow[] {
  const q = p.q?.toLocaleLowerCase("en-US");
  return rows.filter(
    (row) =>
      (p.status === "deleted") === (row.deleted !== null) &&
      (p.status !== "on" || row.enabled) &&
      (p.status !== "off" || (!row.enabled && row.version !== null)) && // a draft never published is under Drafts only (Task 95b)
      (p.status !== "draft" || row.version === null) &&
      (p.status !== "attention" || needsAttention(row)) &&
      (scope === undefined || scope.has(row.folderId)) &&
      (p.trigger === undefined || row.kinds.includes(p.trigger)) &&
      (q === undefined || row.name.toLocaleLowerCase("en-US").includes(q)),
  );
}

/** The list's address with these filters, its keys in one order (a bookmark of it is a saved view). */
export function listHref(base: string, p: ListParams): string {
  const search = new URLSearchParams();
  for (const key of ["q", "status", "folder", "trigger"] as const) {
    const value = p[key];
    if (value) search.set(key, value);
  }
  if (p.sub === false && p.folder && p.folder !== "none") search.set("sub", "0");
  return search.size ? `${base}?${search}` : base;
}
