import { z } from "zod";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { closeFile, linkNotFound, linkReply, linkRoute, smallBody } from "@/lib/vault/link";

const confirm = z.object({ confirm: z.literal(true) });

// Close my file (Task F1-2a, funding spec §13.6): { confirm: true } after the page asked; link_close_file closes the deal as Changed Mind,
// cancels what is queued, turns its links off and tells the deal owner. Answers { ok }; a dead link, or a file already closed, is Not found.
export async function POST(request: Request, { params }: RouteContext<"/d/[token]/close">) {
  if (!smallBody(request)) return linkNotFound(); // before anything is read or looked up
  const { token } = await params;
  return linkRoute(createAdminSupabase(), token, "close a file", async (_link, db) => {
    if (!confirm.safeParse(await request.json().catch(() => null)).success) return linkNotFound();
    return (await closeFile(db, token)) ? linkReply({ ok: true }) : linkNotFound();
  });
}
