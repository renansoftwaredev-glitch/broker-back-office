import { createAdminSupabase } from "@/lib/supabase/admin";
import { linkNotFound, linkReply, linkRoute, saveDetails, smallBody } from "@/lib/vault/link";

// The secure details (Task F1-2a, funding spec §13.4, G4): { ssn | itin, dob, ein } sealed here, server-side, as the vault seals every value,
// and stored by link_vault_value_set (a number already on file is never replaced: it waits for staff's review, C1), 10 tries an hour per
// link. Answers only what was just typed, as its last 4: { values: [{ kind, last4, onFile }] }; 400 { error: "invalid", fields } for a
// number that is not one; 429 { error: "limited" }. No value, ciphertext or token is ever logged: linkRoute logs a failure's code only.
export async function POST(request: Request, { params }: RouteContext<"/d/[token]/details">) {
  if (!smallBody(request)) return linkNotFound(); // before anything is read or looked up
  const { token } = await params;
  return linkRoute(createAdminSupabase(), token, "save the secure details", async (link, db) => {
    const saved = await saveDetails(db, link, token, await request.json().catch(() => null));
    if (saved.ok) return linkReply({ values: saved.values });
    if (saved.error === "invalid") return linkReply({ error: "invalid", fields: saved.fields }, 400);
    if (saved.error === "limited") return linkReply({ error: "limited" }, 429);
    return linkNotFound();
  });
}
