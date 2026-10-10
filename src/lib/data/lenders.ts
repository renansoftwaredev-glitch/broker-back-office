// The program directory (Funding Task 19) loaded into a funding client's lender tables (Task 21, ruling FR37(b), carry 2). Not a
// "use server" file: it takes the caller's Supabase client, and an export there would be callable from the browser.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { DIRECTORY, type DirectoryProgram } from "@/lib/funding/programs";

type DbError = { code?: string; message?: string };

// What the directory becomes: one lender per distinct lender name (status prospect, with its class), one program per directory row and
// one criteria row per criteria item, each named by its lender until the lender ids are known. Sources are copied as the research gives
// them ({ source, url, verified_on }); the table's check reads source and verified_on.
export function directoryRows(programs: readonly DirectoryProgram[]) {
  const classes = new Map<string, DirectoryProgram["lender_class"]>();
  for (const p of programs) if (!classes.has(p.lender)) classes.set(p.lender, p.lender_class);
  return {
    lenders: [...classes].map(([name, cls]) => ({ name, class: cls, status: "prospect" })),
    programs: programs.map(({ lender, key, name, type, url, verified_on, gates, products, reply_hours, reply_text, reply_source, method, questions }) => ({
      lender,
      row: { key, name, type, url, verified_on, gates, products, reply_hours, reply_text, reply_source, method, questions },
    })),
    criteria: programs.flatMap((p) => p.criteria.map((item) => ({ lender: p.lender, row: item }))),
  };
}

// Adds the directory's programs this client does not have yet (by program key), with their lenders and criteria. Every insert only adds
// what is missing (on conflict do nothing on each table's unique key), so a lender, program or criteria row already there, edited or
// not, is left as it is; a program already loaded brings nothing back, so a lender renamed since is not added again. `added` counts the
// programs added.
export async function addLenderDirectory(
  db: SupabaseClient<Database>,
  clientId: number,
  programs: readonly DirectoryProgram[] = DIRECTORY,
): Promise<{ added: number; error: null } | { added: 0; error: DbError }> {
  const loaded = await db.from("lender_programs").select("key").eq("client_id", clientId).in("key", programs.map((p) => p.key));
  if (loaded.error) return { added: 0, error: loaded.error };
  const have = new Set(loaded.data.map((p) => p.key));
  const rows = directoryRows(programs.filter((p) => !have.has(p.key)));
  if (rows.programs.length === 0) return { added: 0, error: null };

  const mine = { client_id: clientId };
  const lenders = await db.from("lenders").upsert(rows.lenders.map((l) => ({ ...mine, ...l })), { onConflict: "client_id,name", ignoreDuplicates: true });
  if (lenders.error) return { added: 0, error: lenders.error };
  const named = await db.from("lenders").select("id, name").eq("client_id", clientId).in("name", rows.lenders.map((l) => l.name));
  if (named.error) return { added: 0, error: named.error };
  const ids = new Map(named.data.map((l) => [l.name, l.id]));
  const lenderId = (name: string) => ids.get(name) ?? 0; // every name was just added or already there; 0 would fail the foreign key

  const added = await db
    .from("lender_programs")
    .upsert(rows.programs.map((p) => ({ ...mine, lender_id: lenderId(p.lender), ...p.row })), { onConflict: "client_id,key", ignoreDuplicates: true })
    .select("id");
  if (added.error) return { added: 0, error: added.error };
  if (rows.criteria.length > 0) {
    const criteria = await db
      .from("lender_criteria")
      .upsert(rows.criteria.map((c) => ({ ...mine, lender_id: lenderId(c.lender), ...c.row })), { onConflict: "client_id,lender_id,product", ignoreDuplicates: true });
    if (criteria.error) return { added: 0, error: criteria.error };
  }
  return { added: added.data.length, error: null };
}
