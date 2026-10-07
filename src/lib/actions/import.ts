"use server";

import { z } from "zod";
import { importRowSchema, type ImportRow, prepareImportRows } from "@/lib/contacts/prepare-import";
import { attempt, begin, dbFailure, recordId } from "./common";
import type { ActionResult } from "./result";

const MAX_ROWS = 500;
const schema = z.object({
  clientId: recordId(),
  rows: z.array(importRowSchema).max(MAX_ROWS, `Import ${MAX_ROWS} rows or fewer at a time`),
});

// Imports up to 500 CSV rows into a client, matching existing contacts by email, then phone (import_contacts).
// Warning row numbers count from 1 in `rows`; the caller adds the rows of its earlier chunks.
export async function importCsvChunk(
  clientId: number,
  rows: ImportRow[],
): Promise<ActionResult<{ created: number; updated: number; warnings: { row: number; message: string }[] }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(schema, { clientId, rows });
    const { data: defs, error: defsError } = await supabase
      .from("field_definitions")
      .select("key, type, options, required")
      .eq("client_id", data.clientId)
      .eq("object", "contact");
    if (defsError) throw dbFailure(defsError, "check the custom fields");

    const prepared = prepareImportRows(data.rows, defs ?? []);
    if (prepared.rows.length === 0) return { ok: true, data: { created: 0, updated: 0, warnings: prepared.warnings } };

    const { data: results, error } = await supabase.rpc("import_contacts", { p_client_id: data.clientId, p_rows: prepared.rows });
    if (error) throw dbFailure(error, "import the contacts");
    const created = (results ?? []).filter((result) => result.created).length;
    return { ok: true, data: { created, updated: (results ?? []).length - created, warnings: prepared.warnings } };
  });
}
