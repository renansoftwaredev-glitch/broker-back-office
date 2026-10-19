# Task C164 review: carries batch (feat/lane2z, 7 commits on 0ca5bf65, head 44e046fd)

**Verdict: Approved.** I found no Critical and no Important issues. There are five Minor findings. None of them blocks the merge. m1 is a one-line fix and is worth taking in the next lane 2 change. m4 belongs in the EN343 lease task.

Skills applied: security-review, stripe-best-practices, supabase-postgres-best-practices.

## What I ran (lock checked free before each run; nothing written to the code)
- Unit: compose, actions/payments and signing/pdf-pages: **84/84** passed.
- Integration: invoices-run, payments-estimates and payments-schedules: **56/56** passed (121 s).
- pgTAP: vault_removals_watch and vault_removals: **56/56** passed.
- Lane 2 database, in a transaction that was rolled back: deleted a client with 3 documents (each with its object) plus 1 more folder object. The vault_documents trigger fired inside the cascade and the clients trigger fired too. Result: 4 rows listed, 4 distinct paths, no error, and the purged_clients row was made.
- tsx probe of `laterDefault` and `wallClockToIso` across daylight-saving changes (m1). The probe file was put in the checkout for the run and deleted straight after. `git status` shows only the untracked design folder that was already there.
- Node probe of the C159 walk on a scratch tree: a server file nested 3 levels deep that imports `pdfjs-dist` is found and fails the `"use client"` check.
- `git grep` of every local and remote branch for `private.health_check()`. 20261014131503_health_check_held_alerts.sql is the newest body on every ref, feat/automation-engine included. 20261016023446 (EN240) states that it does not re-create it.

## Money paths

**C145 (estimate step, step.ts:789–800): correct.**
- **Claim:** the step claims through `claimDraft` with the claimed row's own columns. `release()` runs only when the open fails, and it only lets go of a fresh claim.
- **Coupon:** `keep()` runs once the estimate is open, and only the coupon the claimed row carries keeps its use. `keep` deletes by `invoice_id` and `coupon_id`, so running it again does nothing.
- **Sends twice?** No. The message goes under the step's own idempotency key. A step taken again finds the estimate open, skips the open and resumes the same step row.
- **Charges twice?** No. An estimate never reaches a provider.
- **Stranded claim?** Only after a process stop between the claim and the open. The estimate then reads "being sent, cannot be changed". A member's Send finishes it (`claimDraft` re-reads it under the same tried time), and Remove works. This is the M-3 class that EN343's lease covers. See m4 for the report's account of the step being taken again.

**C147 (one-off.ts:266–305, send.ts:249–255): correct.**
- **Classing:** `OutcomeNotRecorded` is thrown only for a `sent` or `unknown` outcome. A failure to record a `failed` outcome stays a plain `DbError`.
- **Callers:** `oneOffAction` answers SEND_UNKNOWN. All three callers keep what may have gone on the existing "not known whether" branch:
  - sendInvoice: `noReturn`, then `markSent`
  - sendEstimate: `keep`, then open
  - requestPayment: no `retireLink`
- **The engine and the drain** still see a `DbError`, so the engine keeps its claim. Its next try reuses `requestId(invoice.id)`, so `message_begin` answers the existing message and nothing goes twice.
- **Can a member never resend?** They can. The invoice or estimate is opened, and Send works on an open one: a new request id is a deliberate second message, after "Ask the contact".
- **Same-outage case:** if `markSent` also fails (the outage that broke `message_finish`), `letGo` is already false. The draft stays claimed and is finished by the next Send, never let go.
- **Engine Manual let-go:** `claim` is non-null only on the Manual draft path. `release()` acts only on a fresh claim, so it never drops a claim an earlier try may have sent under.

**C144 N-3 (send.ts:121–124, 234–235): correct.**
- **Clock source:** `provider_tried_at` for every claim is written by `claimDraft` from the app clock (send.ts:85), and the check reads the app clock. The only database `now()` writers (installments_make, at plan split) mark the split parent, which is never hosted. Each installment is claimed fresh.
- **Stripe's window:** every Stripe request under the keys `invoice:<c>:<i>:<suffix>` starts after the claim. So Stripe's 24 h window for each key starts no earlier than `triedAt`, and refusing after 23 h keeps every reuse inside the window with an hour to spare. The parameters are derived from `triedAt` (due date), so reused keys always carry the same body.
- **Callers:** the refusal throws after the claim and leaves it in place, which is right because Stripe may hold the invoice. Send has `letGo=false` before `hostInvoice`. The split plan path has already run `noReturn`. The engine retries, then tells the owners. Remove on the parent voids its hosted installments. Only Stripe needs the guard: Authorize.net's `createInvoice` makes a pay link that bills the row and has no idempotency key that can age out.
- **Engine and a changed provider:** the engine's PROVIDER_CHANGED fires before any claim, and so does Send's matching refusal. Nothing is let go, and the owners are told through `invoice_send_done(failed)`.

**C146 (payments.ts:222): correct.** The words match the PART_OF_PLAN used everywhere else (see m2 for the order of the checks).

## Database

**C150 (20261019032208, lines 22–37): correct.**
- **Every delete is caught:** the statement trigger with a transition table fires for direct deletes and for FK cascade deletes. I verified the client-delete cascade on the lane 2 database.
- **No double listing:** `on conflict (storage_path) do nothing` stops double listing with 92-11's paths (`clients_list_files`, `signing_written_sweep`, orphans), whichever runs first. The purge count is unchanged because the folder listing already holds every document's object.
- **Constraints:** the regex plus `vault_documents`' own `split_part(...) = client_id` check means the insert can never trip `vault_removals_path_check`, so a delete or purge is never aborted. The sweep's own explicit insert keeps its existing 23514 handling.
- **Security:** the function is security definer with `search_path ''`, all names are schema-qualified, and EXECUTE is revoked from public, anon, authenticated and service_role.
- **Performance and access:** the join to storage.objects uses the `(bucket_id, name)` unique index. Reading storage.objects needs the same `rolbypassrls` go-live check as the existing listings.
- **No live object is ever removed:** `vault_removals_due` never returns a path a document still has.

**C151: correct.**
- The new body is the newest body plus one `union all` branch, compared with a diff of the two function bodies.
- `create or replace` keeps the same zero-argument signature (no overload), and the revoke is restated.
- **The 3-day threshold** means about 2–3 failed nightly runs (04:23 UTC) before it raises, which is reasonable.
- **Paths a document still has** are excluded from the check, as in `vault_removals_due`.

## Tests and UI
- **C159:** the walk reads each file once, and `parentPath` is right on Node 26. A planted nested import is still caught (probe above).
- **C160:** links are stripped before the word check, and the words themselves are still checked.
- **C162:** `useLayoutEffect` is SSR-safe here:
  - React 19.3 removed the server warning, and the effect never runs on the server.
  - The header div is rendered unconditionally inside Editor's own subtree, so its ref is attached before Editor's layout effect runs.
  - The e2e poll's `[data-builder-head]` exists (workflow-builder.tsx:731).

## Findings

### Critical
None.

### Important
None.

### Minor

**m1. `laterDefault` falls inside the one-minute cut-off in the hour before clocks fall back.** src/lib/conversations/compose.ts:88
- **Cause:** the default is a wall-clock string. On the fall-back night, `now + 2h` lands in the repeated hour, and `wallClockToIso` (time.ts:36–42) reads the repeated hour as its first occurrence.
- **Failure scenario (measured with the real functions):**
  - America/Chicago, 2026-11-01 05:59:30 UTC (00:59:30 CDT): the default is "01:00", which is 06:00 UTC, **0.5 minutes ahead**.
  - 05:10 UTC gives 50 minutes ahead.
  - The same happens in every zone that falls back, for one hour a year. This is C161's bug coming back once a year.
- **Fix:** if `wallClockToIso(candidate) - now < 3_600_000`, use `now + 3h` truncated the same way. Add a unit test at `2026-11-01T05:59:30Z` America/Chicago.

**m2. `editInvoice` checks the status before the installment guard.** src/lib/actions/payments.ts:221–222
- **Failure scenario:** an open installment gets "Only a draft can be changed. Copy this invoice…". Copy then refuses it with PART_OF_PLAN.
- `saveInvoiceDraft` (476–477) and `sendInvoice` (818) check `installment_of` first.
- **Fix:** swap the two lines.

**m3. The N-3 words say "more than a day ago", but the refusal starts at 23 h.** src/lib/payments/send.ts:124
- **Failure scenario:** a Send at 23 h 05 min after the cut-off tells the owner something that is not literally true.
- **Fix:** "about a day ago" (the test string moves with it).

**m4. A `beforeSend` failure is recorded as "cut off before its outcome was known", not "taken again".** step.ts:1311 and resumeStep:1086–1088
- **What the report says:** "changed meanwhile goes up and the step is taken again".
- **What actually happens:** `begin` has already made the step row `started`. On the next tick, `sendMessage` finds it and `resumeStep` finishes it `unknown`/INTERRUPTED, and the run moves on.
- **Failure scenario:** a member's save lands between the step's read and its claim, or the open hits a database error (this one already existed before C164). Nothing was sent, yet the run log says "the step was cut off before its outcome was known". The estimate is not sent, and nothing is sent twice.
- **Fix:** catch a `beforeSend` throw, finish the step `failed` with a code (nothing went), and let `on_fail` act. Fold this into the EN343 lease task, which already touches every claim path.

**m5. The Health words blame Storage for what can be a slow backlog.** Migration line 113
- **Failure scenario:** a purge of a very large client, or a day with more deleted documents than one 10–50 s run clears, keeps rows older than 3 days. The todo then says "Storage refuses the removals".
- The problem is real either way (the backlog is behind). Only the cause in the words can be wrong.
- **Fix:** "have waited more than 3 days (Storage refusing them, or more than one nightly run can clear)". Optional.

## Rulings asked

**C144 options. I agree with EN343 (option A, as its own task), with three design points for its brief:**
1. **Lease length:** the lease must outlast the longest send that can still be running. The 2-minute [A] lease is shorter than one Stripe `createInvoice` with up to 250 item calls under stripe-node's network retries, or a server action at Vercel's maxDuration. Set it to at least the action's maxDuration plus a margin, or extend it between provider calls. Otherwise a second Send starts while the first is still at Stripe. The keys stop a second Stripe invoice, but the customer still gets two emails.
2. **Atomic take:** take the lease in the same guarded update as the claim (`claim_until is null or claim_until < now()`), using the database clock for both setting and comparing.
3. **Manual let-go after a stop:** with the lease, let go of a lapsed Manual claim only when no message row exists for its request id. This also absorbs m4.

Option B needs the same time limit plus a new invoice–message link, so it is not simpler. Option C would leave the duplicate email for good.

**C149: stays open. Agreed.**
- There is no inbound email handler on this base. Every other writer is bounded: SMS by the carrier at 1,600 characters, the composer and notes at 5,000, workflow texts by the 1 MB server-action body limit.
- Make it an acceptance criterion of the R5 inbound email task: truncate or cap the body before insert. Add a `char_length(body)` check on `messages` in the same migration, so any other oversized body is a clean refusal instead of a tsvector error.

## Fix-round list
No fix round is required to merge. Optional, in the next lane 2 change:
1. m1 (the `laterDefault` fall-back hour, with its test).
2. m2 (swap the two lines).
3. m3 (the words).
4. m5 (optional words).
5. m4 goes to the EN343 lease task.

## Process note
The report's lock slip (one full unit run during Release 6's lock, CPU overlap only) is recorded. It is not a code finding.
