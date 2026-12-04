import { z } from "zod";
import { isAgreementShaped } from "@/lib/funding/fee-agreement";
import { LINK_MAX_ITEMS } from "@/lib/funding/thresholds";
import { tokenHash } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { describeScope, linkNotFound, linkReply, linkRoute, smallBody } from "@/lib/vault/link";

const ticks = z.object({ requestIds: z.array(z.int().positive()).min(1).max(LINK_MAX_ITEMS), accepted: z.literal(true) });

// Records the client's ticks from the page's one Confirm (Task 36, FR58): each ticked box is its own authorization (link_authorize, bound
// to the token's hash), in the order sent, with the request's IP (the first x-forwarded-for entry, which the host sets) and user agent.
// A box the page cannot say in full shows no tick (FR27), so a tick sent for one anyway, or for a box that is not this link's, refuses the
// whole answer as Not found before anything is recorded. A box the database then refuses is answered as failed on its own, and the others
// stand: { agreed, failed }, request ids only.
export async function POST(request: Request, { params }: RouteContext<"/d/[token]/authorizations">) {
  if (!smallBody(request)) return linkNotFound(); // before anything is read or looked up
  const { token } = await params;
  return linkRoute(createAdminSupabase(), token, "record an authorization", async (link, db) => {
    const input = ticks.safeParse(await request.json().catch(() => null));
    if (!input.success) return linkNotFound();
    const ids = [...new Set(input.data.requestIds)];
    const { data: asked, error } = await db
      .select("document_requests", "id, authorization_kind, scope")
      .eq("link_id", link.linkId)
      .in("id", ids)
      .eq("kind", "authorization");
    if (error) throw Object.assign(new Error("Could not read an authorization"), { code: error.code });
    const boxes = (asked ?? []) as { id: number; authorization_kind: string | null; scope: unknown }[];
    // F2-B: the fee agreement is initialled and signed on the sign route, never agreed with a tick
    if (boxes.length !== ids.length || boxes.some((box) => !describeScope(box.scope, box.authorization_kind) || isAgreementShaped(box.scope))) return linkNotFound();
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
    const agreed: number[] = [];
    const failed: number[] = [];
    for (const id of ids) {
      const { error: grantError } = await db.rpc("link_authorize", {
        p_token_hash: tokenHash(token),
        p_request_id: id,
        p_ip: ip as string, // null: the host sent none
        p_user_agent: request.headers.get("user-agent") as string,
      });
      (grantError ? failed : agreed).push(id);
    }
    return linkReply({ agreed, failed });
  });
}
