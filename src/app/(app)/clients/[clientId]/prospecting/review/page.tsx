import { PageHeader } from "@/components/page-header";
import { LinkedInTasks } from "@/components/prospecting/editor/linkedin-tasks";
import { type ReviewItem, ReviewList } from "@/components/prospecting/editor/review-list";
import { parseId } from "@/lib/data/load";
import { loadNotes, loadReviewQueue } from "@/lib/outreach/review";
import { SENDS_WORDS } from "@/lib/outreach/review-rules";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "To review" };

// To review (Task R6b-4; lead engine spec rev 8 "The structured editor"; Screen decisions 2 and 4; the mock to-review.html): the drafts a
// person reviews last, outside Leads (follow-ups, flagged drafts, drafts a person edited), each closed until opened, with the structured
// editor one click away; and the LinkedIn note tasks still open. Trifecta's own account only (the prospecting layout's 404).
export default async function ReviewPage({ params }: PageProps<"/clients/[clientId]/prospecting/review">) {
  const clientId = parseId((await params).clientId);
  const supabase = await createServerSupabase();
  const [queue, notes] = await Promise.all([loadReviewQueue(supabase, clientId), loadNotes(supabase, clientId)]);
  const base = `/clients/${clientId}/prospecting/review`;
  const items: ReviewItem[] = queue.map((q) => ({
    checkId: q.checkId, name: q.name, to: q.to, state: q.state, email: q.email,
    kind: q.first ? (q.edited ? "First email · edited" : "First email") : "Follow-up",
  }));
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        back={{ href: `/clients/${clientId}/prospecting`, label: "Prospecting" }}
        title="To review"
        intro="Every sentence is a phrase from the library or a sentence tied to facts. There is no free-text box, so nothing can say more than the facts."
      />
      <ReviewList clientId={clientId} items={items} editHref={base} sends={SENDS_WORDS} />
      <LinkedInTasks clientId={clientId} notes={notes} editHref={`${base}/note`} />
    </div>
  );
}
