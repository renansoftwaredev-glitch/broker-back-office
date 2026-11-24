// Task RXc-1 (spec rx-receptionist-spec.md §8.6, §15.5): the knowledge base's refresh. The audit worker's run (pg_cron, every minute, the
// worker secret) reads the receptionist's pages that are due again in the time it has left, with the same reader: robots.txt, the SSRF guard,
// size and time limits, redirects within the site only. The claim is the one cross-client call (receptionist_knowledge_refresh_claim: a
// lease each, never a client in Deleted or a demo agency's); each page's result is saved through its own client's scopedDb. Logs hold codes
// only: no address, no page text.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DbError } from "@/lib/automation/errors";
import type { Reader } from "@/lib/business-audit/reader";
import type { Database } from "@/lib/database.types";
import { scopedDb } from "@/lib/sync/scoped-db";
import { readPage } from "./knowledge";

export const REFRESH_PAGES_PER_RUN = 5; // [A] a page is a second or two; a run reads at most this many

/** Reads the claimed pages one by one until `notAfter` (epoch ms). Each page's result is saved: its new text, or why it failed. Fix round 1
 *  (EN537, I2): a read not made (its turn came after `notAfter`, a long Crawl-delay) is saved as READER_DEFERRED, which backs the page off an
 *  hour [A] without counting a failure; a text the database refuses is saved again as KNOWLEDGE_SAVE_FAILED, so the 1-day retry and the
 *  two-failure rule apply. No page is left to its 3-minute lease. Returns how many were read and how many failed. */
export async function refreshKnowledge({ admin, reader, notAfter }: { admin: SupabaseClient<Database>; reader: Reader; notAfter: number }): Promise<{ read: number; failed: number }> {
  const claimed = await admin.rpc("receptionist_knowledge_refresh_claim", { p_limit: REFRESH_PAGES_PER_RUN });
  if (claimed.error) throw new DbError("claim the knowledge pages due", claimed.error.code);
  const done = { read: 0, failed: 0 };
  for (const page of claimed.data ?? []) {
    // C608: the claim names the client's pack, so a bare figure ("a 50k BTU unit") counts only on funding, as the first read checks it
    const result = await readPage(reader, page.source_url, page.business, notAfter, page.pack_key === "funding");
    const db = scopedDb(admin, page.client_id);
    // the generated types call every argument non-null; a good read has no code, a failed one no title or text
    const save = (title: string | null, body: string | null, code: string | null) =>
      db.rpc("receptionist_knowledge_refresh_save", { p_id: page.id, p_title: title as string, p_body: body as string, p_code: code as string });
    let saved = result.ok ? await save(result.title, result.body, null) : await save(null, null, result.code);
    let failed = !result.ok;
    if (saved.error && result.ok) {
      console.error("knowledge refresh save failed", { code: saved.error.code });
      saved = await save(null, null, "KNOWLEDGE_SAVE_FAILED");
      failed = true;
    }
    if (saved.error) {
      console.error("knowledge refresh save failed", { code: saved.error.code });
      continue;
    }
    if (!result.ok && result.code === "READER_DEFERRED") continue; // backed off, not counted
    done[failed ? "failed" : "read"] += 1;
  }
  return done;
}
