import { createHash } from "node:crypto";
import { readLinkToken } from "@/lib/automation/links";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { localDate } from "@/lib/time";

// GET /r/<token> (engine Task 21): the tracked review link ({{review.link}}). Outside the proxy (Task 10); the signed token (links.ts: the
// client and the contact, ids only) is the only check. It records the click as a link.clicked event of that contact, once per token and
// day in the client's own zone (external id "<sha256 hex of the token>:<local date>": the live token is stored nowhere), which ends a
// review request on its goal, then sends the person on to the client's review page: https only, else the same 404 words as a token that does not read. A click whose contact is gone still
// goes on to the page. Every answer is no-store and noindex; logs carry a code only.

const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
const gone = () => new Response("This link is no longer active.", { status: 404, headers: { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" } });

export async function GET(_request: Request, { params }: RouteContext<"/r/[token]">) {
  const { token } = await params;
  const ids = readLinkToken(token, "r");
  if (!ids) return gone();
  const admin = createAdminSupabase();
  // a client in Deleted (EN100) answers as an unknown link: no review_url, so the same 404 words, and no click recorded
  const client = await admin.from("clients").select("review_url, timezone").eq("id", ids.c).is("deleted_at", null).maybeSingle();
  if (client.error) console.error("review link: client", { code: client.error.code ?? "UNEXPECTED" });
  const review = client.data?.review_url ?? "";
  if (!/^https:\/\/\S+$/.test(review) || !URL.canParse(review)) return gone();

  const db = scopedDb(admin, ids.c);
  const contact = await db.select("contacts", "id").eq("id", ids.k).maybeSingle();
  if (contact.error) console.error("review link: contact", { code: contact.error.code ?? "UNEXPECTED" });
  if (contact.data) {
    const day = localDate(new Date(), client.data!.timezone);
    const added = await db.rpc("engine_event_add", {
      p_kind: "link.clicked",
      p_source: "link",
      p_external_id: `${createHash("sha256").update(token).digest("hex")}:${day}`, // the live token is stored nowhere
      p_subject_type: "contact",
      p_subject_id: ids.k,
      p_contact_id: ids.k,
      p_payload: {},
    });
    if (added.error) console.error("review link: click not recorded", { code: added.error.code ?? "UNEXPECTED" }); // the person still goes on
  }
  return new Response(null, { status: 302, headers: { ...HEADERS, Location: review } });
}
