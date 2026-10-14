"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FormError, TextAreaField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { replyToReview, setReviewAutoReply } from "@/lib/actions/reviews";
import { ratingWords } from "@/lib/connectors/google/spec";

// The client's Google reviews (engine Task 31): newest first in one scrolling card, each with its rating in words ("5 of 5"), the
// reviewer, the date, the words and the posted reply with Google's moderation state. Under a review with no reply, owners and admins get a
// reply box and "Post reply" (2 steps: type, post). Dates arrive already in the client's own zone.

export type ReviewRow = {
  id: number;
  rating: number | null;
  reviewer: string;
  date: string;
  comment: string | null;
  reply: string | null;
  replyState: string | null;
};

// Google moderates a reply: up to 30 days (task-31-verify.md row 24)
const STATE_WORDS: Record<string, string> = {
  PENDING: "Waiting for Google to approve the reply",
  REJECTED: "Google rejected the reply: it is not shown on Google",
  APPROVED: "Shown on Google",
};

export function ReviewList({ reviews, admin }: { reviews: ReviewRow[]; admin: boolean }) {
  // here, not in the form: a posted reply replaces its form, and the message must outlive it
  const [status, setStatus] = useState("");
  return (
    <section aria-labelledby="reviews-title" className="card flex min-w-0 flex-col">
      <div className="border-b px-5 py-4">
        <h2 id="reviews-title" className="section-title">Reviews, newest first</h2>
        <p role="status" className="min-h-5 text-sm">{status}</p>
      </div>
      <ul className="flex max-h-[70vh] flex-col overflow-y-auto" tabIndex={0} aria-labelledby="reviews-title">
        {reviews.map((review) => (
          <li key={review.id} className="flex flex-col gap-2 border-b px-5 py-4 last:border-b-0">
            <article aria-label={`Review by ${review.reviewer}`} className="flex flex-col gap-1">
              <p className="flex flex-wrap items-baseline gap-x-3">
                <span className="font-semibold">{ratingWords(review.rating)}</span>
                <span>{review.reviewer}</span>
                <span className="meta">{review.date}</span>
              </p>
              {review.comment ? <p className="max-w-prose break-words whitespace-pre-line">{review.comment}</p> : <p className="meta">No words, a rating only.</p>}
              {review.reply && (
                <div className="mt-1 max-w-prose border-l-2 pl-3">
                  <p className="meta">Your reply{review.replyState ? ` · ${STATE_WORDS[review.replyState] ?? review.replyState}` : ""}</p>
                  <p className="break-words whitespace-pre-line">{review.reply}</p>
                </div>
              )}
            </article>
            {!review.reply && admin && <ReplyForm reviewId={review.id} reviewer={review.reviewer} onPosted={setStatus} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ReplyForm({ reviewId, reviewer, onPosted }: { reviewId: number; reviewer: string; onPosted: (status: string) => void }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const id = `reply-${reviewId}`;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onPosted("");
    const text = String(new FormData(event.currentTarget).get("text") ?? "");
    if (!(await submit(() => replyToReview({ review_id: reviewId, text })))) return;
    onPosted(`Your reply to ${reviewer} was posted on Google.`);
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex max-w-prose flex-col gap-2">
      <TextAreaField label={`Reply to ${reviewer}`} id={id} name="text" error={fieldErrors.text ?? null} hint="Everyone sees it on Google, under the review." />
      <div>
        <Button type="submit" disabled={busy}>{busy ? "Posting…" : "Post reply"}</Button>
      </div>
      <FormError id={`${id}-form-error`} message={error} />
    </form>
  );
}

/** "Let workflows post review replies" (EN171): the owner turns it on or off; everyone else reads it and who changed it last. */
export function AutoReplySwitch({ clientId, on, owner, changed }: { clientId: number; on: boolean; owner: boolean; changed: string | null }) {
  const router = useRouter();
  const { formRef, busy, error, submit } = useSubmit();
  const [status, setStatus] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    if (!(await submit(() => setReviewAutoReply({ client_id: clientId, on: !on })))) return;
    setStatus(on ? "Workflows can no longer post review replies." : "Workflows can now post review replies.");
    router.refresh();
  }

  return (
    <section aria-labelledby="auto-reply-title" className="card flex max-w-3xl flex-col gap-2 p-5">
      <h2 id="auto-reply-title" className="section-title">Let workflows post review replies</h2>
      <p className="meta max-w-prose">
        {on ? "On: a workflow's \"Post a reply to the review\" step posts on Google." : "Off: a workflow's \"Post a reply to the review\" step stops without posting."} Google
        requires the business&apos;s consent before replies are posted automatically. Replies typed here never need this.
      </p>
      {changed && <p className="meta">{changed}</p>}
      {owner ? (
        <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-2">
          <div>
            <Button type="submit" variant="outline" disabled={busy}>{on ? "Turn off" : "Turn on"}</Button>
          </div>
          <FormError id="auto-reply-error" message={error} />
          <p role="status" className="min-h-5 text-sm">{status}</p>
        </form>
      ) : (
        <p className="meta">Only the owner can change this.</p>
      )}
    </section>
  );
}
