import type { Json } from "@/lib/database.types";

// Bookkeeping columns: they change on every write or name the row, so they are never "what changed".
const IGNORED = new Set(["id", "client_id", "created_at", "updated_at"]);

type Field = Json | undefined;
const fields = (value: Json | null): Record<string, Field> => (value !== null && typeof value === "object" && !Array.isArray(value) ? value : {});
const text = (value: Field): string => (value === undefined || value === null ? "" : typeof value === "string" ? value : JSON.stringify(value));

// What an audit row changed, field by field, as text: every field of `before` or `after` whose value differs. A row that was added or
// deleted (one side null) lists each of its fields. Values are compared as JSON, so null and "" stay different. `person` names a user id:
// a calendar's `people` (Task R5a-2 fix round 1, m2) and its `owner_user_id` (fix round 2) are stored as user ids and shown by it.
export function auditDiff(before: Json | null, after: Json | null, person?: (userId: string) => string): { field: string; from: string; to: string }[] {
  const from = fields(before);
  const to = fields(after);
  const shown = (field: string, value: Field) =>
    !person ? text(value)
    : field === "people" && Array.isArray(value) ? value.map((id) => person(String(id))).join(", ")
    : field === "owner_user_id" && typeof value === "string" ? person(value)
    : text(value);
  return [...new Set([...Object.keys(from), ...Object.keys(to)])]
    .filter((field) => !IGNORED.has(field) && JSON.stringify(from[field] ?? null) !== JSON.stringify(to[field] ?? null))
    .map((field) => ({ field, from: shown(field, from[field]), to: shown(field, to[field]) }));
}
