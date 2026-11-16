import { createAdminSupabase } from "@/lib/supabase/admin";
import { linkNotFound, linkReply, linkRoute, saveAnswers, smallBody } from "@/lib/vault/link";

// Steps 2 to 4 of the online application, inside the portal (Task F1-2a, funding spec §11.4; F2-C1: step 4 is the applicant's home
// address): { step: 2 | 3 | 4, answers } checked by the page's own schema (src/lib/funding/intake.ts) and saved on the file by
// link_application_answers, which finds the link through the one check, never changes a value an existing company holds and refuses once
// the application is signed. Answers { ok }, 400 { error: "invalid", fieldErrors },
// or 409 { error: "closed" } (the page's words are link-copy.ts's); a dead link is Not found. Nothing typed is logged.
export async function POST(request: Request, { params }: RouteContext<"/d/[token]/answers">) {
  if (!smallBody(request, 16384)) return linkNotFound(); // before anything is read or looked up; three owners and four advances fit (F2-C1)
  const { token } = await params;
  return linkRoute(createAdminSupabase(), token, "save an application's answers", async (link, db) => {
    const saved = await saveAnswers(db, token, await request.json().catch(() => null), link.timeZone); // C469: the client's calendar
    if (saved.ok) return linkReply({ ok: true });
    if (saved.error === "invalid") return linkReply({ error: "invalid", fieldErrors: saved.fieldErrors }, 400);
    if (saved.error === "closed") return linkReply({ error: "closed" }, 409);
    return linkNotFound();
  });
}
