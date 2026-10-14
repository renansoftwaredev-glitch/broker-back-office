### Task 31: Google Business Profile reviews

**Renan first:** the Business Profile API access request (needs a profile verified and active for 60+ days, with a website); then add `business.manage` to the Google app's consent screen (it joins the verification).

**Verify first:** https://developers.google.com/my-business/content/prereqs (0 QPM before approval, 300 after); https://developers.google.com/my-business/content/review-data: the list-reviews and reply endpoints and fields; https://developers.google.com/my-business/content/limits: 10 edits per minute per profile; the class of `business.manage` in the scope picker.

**Used by:** trigger "Review received"; the review request goal (Task 23); the client dashboard "New reviews this month" with the average rating; the AI review reply (Task 33).

**Files:**
- Create: `supabase/migrations/<stamp>_reviews.sql`, `supabase/tests/reviews.test.sql`, `src/lib/connectors/google/gbp.ts`, `src/lib/actions/reviews.ts`, `src/components/review-list.tsx`, `src/app/(app)/clients/[clientId]/reviews/page.tsx`, `tests/integration/connectors-gbp.test.ts`, `tests/e2e/reviews.spec.ts`
- Modify: `tests/unit/admin-client-guard.test.ts`, `src/lib/automation/{catalog,polls}.ts`, `src/lib/actions/connections.ts` (location choice), `src/lib/dashboard/summary.ts`, `src/components/dashboard-panels.tsx`, `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/database.types.ts`

**Interfaces:**
- Produces (SQL): `public.reviews` (`location_ref text not null`, `review_ref text not null`, `rating int check (rating between 1 and 5)`, `reviewer_name text`, `comment text`, `reviewed_at timestamptz`, `reply_text text`, `replied_at timestamptz`; `unique (client_id, review_ref)`; members select); `public.review_summary(p_client_id bigint, p_from date) returns table (reviews int, average_rating numeric)`; a new review row emits `review.received` (subject client, `payload.vars = {"review_id": id}`), and resumes, as a goal, review-request runs whose contact's full name equals the reviewer name (case-insensitive; the decision below). When the name fits the contacts of two or more such runs, no run ends and owners and admins get one task "Who left this review? <reviewer name> matches 2 customers" (`engine_key 'review_match:<review id>'`; GHL row I5).
- Produces (TS): a poll every 30 minutes per chosen location [A] (Decision 9); 403 or 429 with zero quota → connection note "Waiting for Google's API approval" (not an error); action `gbp.reply` "Post a reply to the review" (at most once; text `{{draft.reply}}`).
- Reviews page `/clients/[clientId]/reviews` (members read): newest first, in a scrolling card: rating in words ("5 of 5"), reviewer, date, comment, the posted reply. Under a review with no reply, owners and admins get a reply box and "Post reply": `replyToReview(input: { review_id: number; text: string /* 1–1,600 */ })` (`requireClientAdmin` first, then the service role for the Google call and the write: `src/lib/actions/reviews.ts` joins the admin-client `ALLOWED` list, EF13; one call to the reply endpoint, at most once: a lost outcome shows "Not sure it was posted: check Google before trying again" and is never retried; stores `reply_text`, `replied_at`; audit `review.replied`, ids only, `p_actor` = the member, EF29). GHL row I4.
- **Usability acceptance:** the dashboard shows "New reviews this month: 4 (average 4.8)" as one cell linking to the reviews list; an owner replies to a review in 2 steps (type, "Post reply") on the same page.

- [ ] **Step 1: Write the failing tests** (mock GBP): `a new review is stored once and emits review.received`, `a review request run whose contact matches the reviewer ends on the goal`, `a reviewer name that fits two contacts makes a "Who left this review?" task and ends no run`, `zero quota before approval reads as waiting, not failed`; pgTAP `review_summary` and RLS (with the `access.test.sql` rows for A, B, C); e2e `the dashboard shows new reviews this month`, `an owner replies to a review from the reviews list and the reply is posted once`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(gbp): reviews polled every 30 minutes, review goal, dashboard numbers"`.

---

