import { z } from "zod";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { linkNotFound, linkReply, linkRoute, savePreferences, smallBody } from "@/lib/vault/link";

const prefs = z.object({ emailMarketing: z.boolean().nullable(), texts: z.boolean().nullable() });

// Email and text preferences (Task F1-2a, funding spec §7, §13.2): other funding options by email, and status texts, on or off; each change
// is a consent row from the portal (link_preferences_set). Null leaves that question as it is (Task F1-2f, C452: step 2 sends null for a
// question it did not ask, so an opt-out made elsewhere stands). Answers { ok }; a dead link is Not found.
export async function POST(request: Request, { params }: RouteContext<"/d/[token]/preferences">) {
  if (!smallBody(request)) return linkNotFound(); // before anything is read or looked up
  const { token } = await params;
  return linkRoute(createAdminSupabase(), token, "save the preferences", async (_link, db) => {
    const input = prefs.safeParse(await request.json().catch(() => null));
    if (!input.success) return linkNotFound();
    return (await savePreferences(db, token, input.data)) ? linkReply({ ok: true }) : linkNotFound();
  });
}
