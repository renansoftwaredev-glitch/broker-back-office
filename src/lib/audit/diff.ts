import type { Json } from "@/lib/database.types";

// Bookkeeping columns: they change on every write or name the row, so they are never "what changed".
const IGNORED = new Set(["id", "client_id", "created_at", "updated_at"]);

type Field = Json | undefined;
const fields = (value: Json | null): Record<string, Field> => (value !== null && typeof value === "object" && !Array.isArray(value) ? value : {});
const text = (value: Field): string => (value === undefined || value === null ? "" : typeof value === "string" ? value : JSON.stringify(value));

// What an audit row changed, field by field, as text: every field of `before` or `after` whose value differs. A row that was added or
// deleted (one side null) lists each of its fields. Values are compared as JSON, so null and "" stay different.
export function auditDiff(before: Json | null, after: Json | null): { field: string; from: string; to: string }[] {
  const from = fields(before);
  const to = fields(after);
  return [...new Set([...Object.keys(from), ...Object.keys(to)])]
    .filter((field) => !IGNORED.has(field) && JSON.stringify(from[field] ?? null) !== JSON.stringify(to[field] ?? null))
    .map((field) => ({ field, from: text(from[field]), to: text(to[field]) }));
}
