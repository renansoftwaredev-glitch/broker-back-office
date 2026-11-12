import { z } from "zod";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { tokenHash } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { fromBase64, toBase64 } from "@/lib/vault/crypto";
import { documentContext, type VaultClass } from "@/lib/vault/files";
import { linkNotFound, linkOfferFigures, linkReply, linkRoute, offerLenderShared, smallBody } from "@/lib/vault/link";
import { openDataKey, signedDownload } from "@/lib/vault/server";

const offerId = z.int().positive();
const body = z.discriminatedUnion("action", [
  z.object({ offerId, action: z.literal("disclosure") }),
  z.object({ offerId, action: z.literal("choose"), choice: z.enum(["accepted", "declined"]) }),
]);
type Opened = { document_id: number; class: VaultClass; storage_path: string; wrapped_key: string; kek_version: string };

// The client's offers on the link (Funding Task 25, rulings FR47, FR48), bound to the token's hash. "disclosure": the disclosure's key is
// read (link_disclosure_key), opened, its URL signed and the offer's figures read; then the open is logged (link_disclosure_open, FR48's
// "opened"), and only then the browser gets a 60-second URL of the sealed file, its data key, the context it was sealed under and the
// figures (fix round 1: M1; fix round 2, N1: nothing that fails logs an open). "choose": the client's choice once, with the browser's user
// agent (link_offer_choice), whether or not an attached disclosure was opened (EN661 m-7); acceptance itself happens with the lender. A refusal the client can act on is answered in the page's words (400);
// every other refusal, a dead link and a body that is not one of these is Not found. PL001 (the client's plan has no lender hub, ruling PL17)
// is Not found too: the page lists no offer then. QF-6 fix round 1 (ruling EN804): a disclosure opens only once the client agreed to share
// with the offer's lender (offerLenderShared, the rule that names it on the card); before that it is Not found and nothing is read or logged.
export async function POST(request: Request, { params }: RouteContext<"/d/[token]/offers">) {
  if (!smallBody(request)) return linkNotFound(); // before anything is read or looked up
  const { token } = await params;
  return linkRoute(createAdminSupabase(), token, "answer an offer", async (link, db) => {
    const input = body.safeParse(await request.json().catch(() => null));
    if (!input.success) return linkNotFound();
    if (input.data.action === "disclosure") {
      if (!(await offerLenderShared(db, link.linkId, input.data.offerId))) return linkNotFound();
      const args = { p_token_hash: tokenHash(token), p_offer_id: input.data.offerId };
      const { data, error } = await db.rpc("link_disclosure_key", args);
      if (error?.code === "22023" || error?.code === "PL001") return linkNotFound();
      if (error) throw Object.assign(new Error("Could not read a disclosure"), { code: error.code });
      const opened = data as Opened;
      const key = await openDataKey(fromBase64(opened.wrapped_key), opened.kek_version);
      const url = await signedDownload(link.clientId, opened.storage_path);
      const figures = await linkOfferFigures(db, link, input.data.offerId);
      // the log is the last step before the answer: anything that fails before it leaves no "opened" (fix round 2, N1)
      const { error: logError } = await db.rpc("link_disclosure_open", args);
      if (logError?.code === "22023") return linkNotFound(); // the offer left the link in between
      if (logError) throw Object.assign(new Error("Could not log a disclosure"), { code: logError.code });
      return linkReply({ url, key: toBase64(key), context: toBase64(documentContext(opened.document_id, opened.class)), figures });
    }
    const { error } = await db.rpc("link_offer_choice", {
      p_token_hash: tokenHash(token),
      p_offer_id: input.data.offerId,
      p_choice: input.data.choice,
      p_user_agent: request.headers.get("user-agent") as string, // null: the browser sent none (the database cuts it to 300)
    });
    if (error?.code === "22023" && error.message === "This offer's choice is already recorded.") return linkReply({ error: LINK_COPY.choiceOnce }, 400);
    if (error?.code === "22023" || error?.code === "PL001") return linkNotFound();
    if (error) throw Object.assign(new Error("Could not record a choice"), { code: error.code });
    return linkReply({ ok: true });
  });
}
