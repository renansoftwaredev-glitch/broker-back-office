import { MessageSquareText } from "lucide-react";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { AutoReplySwitch, ReviewList } from "@/components/review-list";
import { locationNote } from "@/lib/connectors/google/spec";
import { googleRatings, REVIEW_DAYS } from "@/lib/dashboard/summary";
import { getAgencyRole, getClient, getClientPowers, getUserId, parseId, row, rows } from "@/lib/data/load";
import { formatDateTime } from "@/lib/format";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Reviews" };

const LIMIT = 200;

// The client's Google reviews (engine Task 31): Google's own rating per chosen location, the reviews kept (at most 30 days after Google last
// returned them, EN172), newest first, and the owner's switch for workflow replies (EN171). Every member who reaches the client reads it;
// owners and admins reply. Locations are chosen on the Connections page.
export default async function ReviewsPage({ params }: PageProps<"/clients/[clientId]/reviews">) {
  const clientId = parseId((await params).clientId);
  const supabase = await createServerSupabase();
  const now = new Date(); // read when the page is rendered, which is on every request
  const since = new Date(now.getTime() - REVIEW_DAYS * 86_400_000).toISOString();
  const [client, powers, userId, locations, reviews, recent, setting] = await Promise.all([
    getClient(clientId),
    getClientPowers(clientId),
    getUserId(),
    supabase.from("review_locations").select("title, average_rating, total_reviews, note_code").eq("client_id", clientId).order("title").order("id"),
    supabase
      .from("reviews")
      .select("id, rating, reviewer_name, anonymous, comment, reviewed_at, reply_text, reply_state")
      .eq("client_id", clientId)
      .order("reviewed_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false })
      .limit(LIMIT),
    supabase.from("reviews").select("id", { count: "exact", head: true }).eq("client_id", clientId).gte("reviewed_at", since),
    supabase.from("review_settings").select("auto_reply, changed_by, changed_at").eq("client_id", clientId).maybeSingle(),
  ]);
  const role = await getAgencyRole(client.agency_id);
  const chosen = rows(locations, "load the locations");
  const list = rows(reviews, "load the reviews");
  if (recent.error) rows({ data: null, error: recent.error }, "count the new reviews");
  const switchRow = row(setting, "load the review reply switch");
  const changed = switchRow?.changed_at
    ? `Turned ${switchRow.auto_reply ? "on" : "off"} by ${switchRow.changed_by === userId ? "you" : "the owner"} on ${formatDateTime(switchRow.changed_at, client.timezone)}.`
    : null;
  const notes = [...new Set(chosen.flatMap((l) => (l.note_code ? [`${chosen.length > 1 ? `${l.title}: ` : ""}${locationNote(l.note_code)}`] : [])))];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Reviews"
        intro="What customers say about this business on Google, and the replies to them."
        meta={
          chosen.length > 0 &&
          `New reviews (last ${REVIEW_DAYS} days): ${recent.count ?? 0} · ${googleRatings(chosen.map((l) => ({ ...l, average_rating: l.average_rating === null ? null : Number(l.average_rating) }))).join(" · ")}`
        }
        actions={<AppLink href={`/clients/${clientId}/settings/connections`} className="text-sm">Business Profile locations</AppLink>}
      />
      {notes.length > 0 && (
        <ul role="status" className="card flex max-w-3xl flex-col gap-1 p-4 text-sm font-medium">
          {notes.map((note) => <li key={note}>{note}</li>)}
        </ul>
      )}
      {chosen.length === 0 ? (
        <EmptyState icon={MessageSquareText} title="No Business Profile locations chosen">
          Connect Business Profile and choose its locations in Connection settings. New reviews then come in every 30 minutes.
        </EmptyState>
      ) : list.length === 0 ? (
        <EmptyState icon={MessageSquareText} title="No reviews kept">Reviews Google returned in the last {REVIEW_DAYS} days show here.</EmptyState>
      ) : (
        <ReviewList
          admin={powers.admin}
          reviews={list.map((r) => ({
            id: r.id,
            rating: r.rating,
            reviewer: r.anonymous ? "Anonymous" : (r.reviewer_name ?? "A Google user"),
            date: r.reviewed_at ? formatDateTime(r.reviewed_at, client.timezone) : "Date not given",
            comment: r.comment,
            reply: r.reply_text,
            replyState: r.reply_state,
          }))}
        />
      )}
      {list.length === LIMIT && <p className="meta">Showing the newest {LIMIT}.</p>}
      {chosen.length > 0 && <AutoReplySwitch clientId={clientId} on={switchRow?.auto_reply === true} owner={role === "owner"} changed={changed} />}
    </div>
  );
}
