import { z } from "zod";
import { tokenHash } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { describeScope, linkNotFound, linkReply, linkRoute, smallBody } from "@/lib/vault/link";

const tick = z.object({ requestId: z.int().positive(), accepted: z.literal(true) });

// Records the client's tick on one authorization box (link_authorize, bound to the token's hash), with the request's IP (the first
// x-forwarded-for entry, which the host sets) and user agent. A box the page cannot say in full shows no tick (FR27), so a tick sent for
// one anyway is refused here too. Every refusal is Not found.
export async function POST(request: Request, { params }: RouteContext<"/d/[token]/authorizations">) {
  if (!smallBody(request)) return linkNotFound(); // before anything is read or looked up
  const { token } = await params;
  return linkRoute(createAdminSupabase(), token, "record an authorization", async (link, db) => {
    const input = tick.safeParse(await request.json().catch(() => null));
    if (!input.success) return linkNotFound();
    const { data: asked, error } = await db
      .select("document_requests", "authorization_kind, scope")
      .eq("link_id", link.linkId)
      .eq("id", input.data.requestId)
      .eq("kind", "authorization")
      .maybeSingle();
    if (error) throw Object.assign(new Error("Could not read an authorization"), { code: error.code });
    const box = asked as { authorization_kind: string | null; scope: unknown } | null;
    if (!box || !describeScope(box.scope, box.authorization_kind)) return linkNotFound();
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
    const { error: grantError } = await db.rpc("link_authorize", {
      p_token_hash: tokenHash(token),
      p_request_id: input.data.requestId,
      p_ip: ip as string, // null: the host sent none
      p_user_agent: request.headers.get("user-agent") as string,
    });
    return grantError ? linkNotFound() : linkReply({ ok: true });
  });
}
