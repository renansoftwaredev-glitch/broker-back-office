"use server";

import { z } from "zod";
import { importRowSchema, type ImportRow, prepareImportRows, tagsNotAdded } from "@/lib/contacts/prepare-import";
import { tagKeys } from "@/lib/contacts/tags";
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
    const [{ data: defs, error: defsError }, { data: client, error: clientError }] = await Promise.all([
      supabase.from("field_definitions").select("key, type, options, required").eq("client_id", data.clientId).eq("object", "contact"),
      supabase.from("clients").select("tag_options").eq("id", data.clientId).maybeSingle(),
    ]);
    if (defsError) throw dbFailure(defsError, "check the custom fields");
    if (clientError) throw dbFailure(clientError, "read the client's tags");

    const prepared = prepareImportRows(data.rows, defs ?? []);
    if (prepared.rows.length === 0) return { ok: true, data: { created: 0, updated: 0, warnings: prepared.warnings } };
    // Task QF-2 (QA-1 C1): a tag typed as words is the client's key when the words match; a new tag is stored as a key
    for (const row of prepared.rows) row.tags = tagKeys(row.tags, client?.tag_options ?? []);

    const { data: results, error } = await supabase.rpc("import_contacts", { p_client_id: data.clientId, p_rows: prepared.rows });
    if (error) throw dbFailure(error, "import the contacts");

    // A row the database matched is updated; a row that would have created a contact but lacks a required field
    // comes back as (idx, null, false, 0) and is reported against its row in the file. Tags the 50-tag cap left out are reported too.
    let created = 0;
    let updated = 0;
    const warnings = [...prepared.warnings];
    for (const result of results ?? []) {
      if (result.tags_dropped > 0) warnings.push({ row: prepared.rowNumbers[result.idx - 1]!, message: tagsNotAdded(result.tags_dropped) });
      if (result.created) created++;
      else if (result.contact_id !== null) updated++;
      else {
        const missing = prepared.rows[result.idx - 1]!.missing_required;
        warnings.push({ row: prepared.rowNumbers[result.idx - 1]!, message: `New contact not created: missing required field ${missing.join(", ")}` });
      }
    }
    warnings.sort((a, b) => a.row - b.row);
    return { ok: true, data: { created, updated, warnings } };
  });
}
