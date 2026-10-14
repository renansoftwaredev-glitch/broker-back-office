// Workflow folders (Task 97, ruling EN206): the client's folders as a tree, with how many workflows each holds (its subfolders' too), the
// path to a folder ("Leads › Facebook ads") and where a folder may move. The database enforces the same rules (workflow_folders_check):
// 3 levels at most, never inside itself or one of its own subfolders. Pure, so the list, the dialogs and the tests read it the same way.

export const FOLDER_LEVELS = 3; // private.workflow_folders_check
export const FOLDER_NAME_MAX = 60; // workflow_folders.name's check, in characters (code points, as char_length counts)

export type FolderRecord = { id: number; parent_id: number | null; name: string; position: number };
export type FolderNode = FolderRecord & {
  depth: number; // 1 at the top
  children: FolderNode[];
  own: number; // workflows right in it
  total: number; // with its subfolders' workflows
};
export type FolderTree = { roots: FolderNode[]; byId: Map<number, FolderNode> };

const bySpot = (a: FolderRecord, b: FolderRecord) => a.position - b.position || a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.id - b.id;

/** The tree, siblings by position then name. `counts`: workflows per folder id (null, those in no folder, is not read here). A folder whose
 *  parent is not in the list sits at the top, so nothing is ever lost from sight. */
export function buildFolderTree(folders: FolderRecord[], counts: ReadonlyMap<number | null, number> = new Map()): FolderTree {
  const byId = new Map<number, FolderNode>(folders.map((f) => [f.id, { ...f, depth: 1, children: [], own: counts.get(f.id) ?? 0, total: 0 }]));
  const roots: FolderNode[] = [];
  for (const node of [...byId.values()].sort(bySpot)) {
    const parent = node.parent_id === null ? undefined : byId.get(node.parent_id);
    (parent && parent !== node ? parent.children : roots).push(node);
  }
  const walk = (node: FolderNode, depth: number, seen: Set<number>): number => {
    seen.add(node.id);
    node.depth = depth;
    node.children = node.children.filter((child) => !seen.has(child.id)); // a loop the database never allows still cannot hang the page
    node.total = node.own + node.children.reduce((sum, child) => sum + walk(child, depth + 1, seen), 0);
    return node.total;
  };
  const seen = new Set<number>();
  for (const root of roots) walk(root, 1, seen);
  return { roots, byId };
}

/** Every folder in the order the tree shows it (each folder, then its subfolders). */
export function flattenTree(roots: FolderNode[]): FolderNode[] {
  return roots.flatMap((node) => [node, ...flattenTree(node.children)]);
}

/** The folders from the top down to `id` (empty when there is no such folder). */
export function folderPath(tree: FolderTree, id: number | null): FolderNode[] {
  const path: FolderNode[] = [];
  for (let node = id === null ? undefined : tree.byId.get(id); node && !path.includes(node); node = node.parent_id === null ? undefined : tree.byId.get(node.parent_id)) {
    path.unshift(node);
  }
  return path;
}

/** "Leads › Facebook ads". */
export const pathWords = (path: FolderNode[]): string => path.map((node) => node.name).join(" › ");

/** The folder's id and every subfolder's, at any level. */
export function subtreeIds(node: FolderNode): number[] {
  return [node.id, ...node.children.flatMap(subtreeIds)];
}

/** How many levels the folder takes with its subfolders: 1 with none. */
export function levels(node: FolderNode): number {
  return 1 + Math.max(0, ...node.children.map(levels));
}

/** Whether `node` may go into `parent` (null: the top): never into itself or one of its own subfolders, never past 3 levels. */
export function canMoveFolder(tree: FolderTree, node: FolderNode, parent: number | null): boolean {
  if (parent === null) return true;
  const target = tree.byId.get(parent);
  if (!target || subtreeIds(node).includes(parent)) return false;
  return target.depth + levels(node) <= FOLDER_LEVELS;
}

/** Whether a new folder may go into `parent` (null: the top). */
export const canAddFolder = (tree: FolderTree, parent: number | null): boolean => parent === null || (tree.byId.get(parent)?.depth ?? FOLDER_LEVELS) < FOLDER_LEVELS;

/** "3 workflows · 1 subfolder", or "Empty". */
export function folderSummary(node: FolderNode): string {
  const words = [node.total > 0 && `${node.total} ${node.total === 1 ? "workflow" : "workflows"}`, node.children.length > 0 && `${node.children.length} ${node.children.length === 1 ? "subfolder" : "subfolders"}`];
  return words.filter(Boolean).join(" · ") || "Empty";
}
