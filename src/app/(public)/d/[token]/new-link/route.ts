import { createAdminSupabase } from "@/lib/supabase/admin";
import { linkReply, requestNewLink } from "@/lib/vault/link";

// Email me a new link, and the portal's Save and finish later (Task F1-2a, funding spec §13.1, §15.5): the one portal route that takes an
// expired token, since the dead-link page is where it is pressed. The new link goes only to the email already on the file's contact, at
// most 3 a day per link; the answer is the same { ok } whether or not anything was sent, so it says nothing about the link. No body is read.
export async function POST(_request: Request, { params }: RouteContext<"/d/[token]/new-link">) {
  const { token } = await params;
  try {
    await requestNewLink(createAdminSupabase(), token);
    return linkReply({ ok: true });
  } catch (error) {
    console.error("document link: could not ask for a new link", { code: (error as { code?: unknown })?.code ?? "UNEXPECTED" });
    return linkReply({ error: "Try again" }, 500);
  }
}
