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

/** Reads the claimed pages one by one until `notAfter` (epoch ms): a request whose turn comes later is not made, and its page is read by a
 *  later run once its lease ends. Returns how many were read and how many failed. */
export async function refreshKnowledge({ admin, reader, notAfter }: { admin: SupabaseClient<Database>; reader: Reader; notAfter: number }): Promise<{ read: number; failed: number }> {
  const claimed = await admin.rpc("receptionist_knowledge_refresh_claim", { p_limit: REFRESH_PAGES_PER_RUN });
  if (claimed.error) throw new DbError("claim the knowledge pages due", claimed.error.code);
  const done = { read: 0, failed: 0 };
  for (const page of claimed.data ?? []) {
    const result = await readPage(reader, page.source_url, page.business, notAfter);
    if (!result.ok && result.code === "READER_DEFERRED") continue; // not asked: no failure, read once the lease ends
    // the generated types call every argument non-null; a good read has no code, a failed one no title or text
    const saved = await scopedDb(admin, page.client_id).rpc("receptionist_knowledge_refresh_save", {
      p_id: page.id,
      p_title: (result.ok ? result.title : null) as string,
      p_body: (result.ok ? result.body : null) as string,
      p_code: (result.ok ? null : result.code) as string,
    });
    if (saved.error) {
      console.error("knowledge refresh save failed", { code: saved.error.code });
      continue;
    }
    done[result.ok ? "read" : "failed"] += 1;
  }
  return done;
}
