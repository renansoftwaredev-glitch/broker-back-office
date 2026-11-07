# Funding F-1 spec, revision 1.1: fresh critique (2026-11-06)

Reviewer: fresh, read-only. Checked against the brief, progress.md EN633/EN634 and Renan's answers, the inventory, research §3 and §6,
FS, FX-0's brief, the memories (funding-offer-policy, funding-go-direct, priority-ai-funding, lawyer-later), mock C, and the code at
`4a95eeb7` (lane 1 worktree). The claude-api skill (cached 2026-10-06) was used for model, price and PDF limits. Nothing was run.

Short paths as the spec: `MIG` = `supabase/migrations`, `FUND`, `DEAL`.

**Counts:** Critical 1 · Important 16 · Minor 16. **Verdict: Needs another revision** (1.2), then a short re-check of the changed
sections. Most fixes are concrete; the Critical and four Important ones (I1, I2, I5, I6) change the data model.

**Checked and sound (keep):** Renan's three answers are applied in the rules and words (Texas warns and never blocks, package_check is
untouched, no counsel gate, the fee is per client and named in the consent with no automatic percent anywhere in F-1, funding is never
offered by text); the 11-stage to 6-phase map matches `packs/overlays/funding.json` (business 11 open/won stages, personal 9); the cost
arithmetic is right against `src/lib/ai/prices.ts:11-12` and the skill (Sonnet 5.5 $2/$10 with no long-context tier and a 1M context,
so 467,040 tokens fits; Haiku 5.5 $0.50/$2.50 over 100K); citations cannot be combined with structured output (skill: 400); Sonnet 5.5
refuses `thinking: disabled` (skill); identity numbers never touch the public page; the reader starts only on a person's press with
fresh MFA; one migration per data task, all in lane 1, in order.

---

## Critical

### C1. The public form can write into an existing person's vault record

- **What is wrong.** Step 1 "creates or reuses the contact (same email, same client)" when no open funding deal has that email, then
  sends the anonymous submitter straight into the portal (§11.4 item 2, "None"). From there step 4 writes identity numbers through
  `link_vault_value_set` for that contact (§13.4), and steps 2–3 write "the company and the deal fields" (§11.4).
- **Evidence.** `vault_values` holds one row per contact and kind (`MIG/20261009144235_vault.sql:77`,
  `vault_values_client_contact_kind_key`), so a new SSN, DOB or EIN replaces the stored one. Any contact matches: a past client, a
  renewal prospect, or a lender rep (lender people are contacts, INV §1). The inventory's open carry says "never re-point vault
  values silently" (INV §6, "Contact merge").
- **Why it matters.** Anyone who knows a past client's email can replace that person's SSN and EIN and the company's facts, and upload
  files to them. Staff would later send the wrong numbers to lenders under the real client's name.
- **Fix direction.**
  - Treat any existing contact with that email like the open-deal case: email that address a link and give the submitter no access.
  - Or always make a new contact marked "from the online application, may match contact #id" for staff to merge.
  - `link_vault_value_set` writes only where no value exists for that contact and kind; otherwise it makes a staff task.
  - Steps 2–3 write only to a company that this application created.
  - pgTAP case: an existing contact's email gets no portal, and its stored values stay unchanged.

---

## Important

### I1. The send gate cannot see a template key, so the text rule cannot be built as written

- **What is wrong.** §10 and §18.1 say the gate passes a funding text "only with the template key `status_update` or
  `appointment_reminder`". The gate has no template argument. Its funding branch filters on a content class the caller supplies.
- **Evidence.**
  - `private.send_gate`'s 10 arguments: `MIG/20261105045807_receptionist_texts.sql:78-79`.
  - Gate 2a allows `status`, `document`, `stip` and `appointment`: `:337-347`.
  - `offer_ready` has content class `status`: `src/lib/funding/templates.ts:26-29`.
  - A staff one-off text to a status-only client defaults to `status`: `src/lib/automation/one-off.ts:205`.
  - Workflow steps set their own `content_class`: `src/lib/automation/definition.ts:59`.
- **Why it matters.** If the builder just narrows the class list, staff-typed and workflow texts labelled "status" still go out.
  That breaks "no offers by text" and "everything else by email" (§10; funding-offer-policy).
- **Fix direction.**
  - Carry a `template` key in `p_send`, set only by `src/lib/connectors/client-messages.ts`. This is safe because `message_begin` is
    service-role only (`:638-639`).
  - In gate 2a, refuse funding-pack sms unless that key is `status_update` or `appointment_reminder`.
  - Give `offer_ready` its own class.
  - The text consent and STOP need no new check: gate 3 already refuses sms with no consent (`:368-369`) and suppressed phones
    (`:375-377`). Say so, and drop the "consent in force" wording from the new rule.
  - Tests: a staff one-off text is refused; a workflow "status" text is refused; `offer_ready` is refused; credit repair is unchanged.

### I2. One token per link: every email kills the last link, and an expired link cannot get a new one

- **What is wrong.**
  - Each system email mints the link's single token (§13.1, §15.2), so each send kills the link sent before it. That includes the
    applicant's open tab in the middle of steps 2–5 (§11.4 sends the browser to `/d/<token>`), staff's "Copy link (shown once)", and
    two link emails sent the same day (a stip and a document reminder).
  - The "One exists" path (§11.4) lets anyone kill a victim's live link by typing the victim's email.
  - The dead-link page promises a new link for an expired token (§13.1), but `document_link_issue_token` updates only a link whose
    `expires_at > now()` (`MIG/20261013182135_link_tokens_2.sql:263-264`). §18.2 does not lift that guard.
- **Why it matters.** Clients hit "This link has expired or was replaced" in normal use, and the recovery path fails for expired links.
- **Fix direction (simpler, and it removes a table).**
  - Add `document_link_tokens (client_id, link_id, token_hash unique, expires_at, sent_by)`, one row per send, each valid until its own
    expiry. Turn off revokes them all.
  - This replaces `document_link_old_hashes`, `last_emailed_at` (the link already stamps `issued_at`, `:263`) and the "This link
    replaces the one we sent before" line.
  - "Email me a new link" adds a row and sends it only to the email on file, so the expiry guard no longer matters.

### I3. A 25 MB statement breaks the API's 32 MB request limit

- **What is wrong.** §16.5 checks page count and encryption but not size. §29 (S14) says the PDF limit is 128 MB.
- **Evidence.** The skill's limits are "32 MB request, 600 pages". The vault takes files up to 25 MB (`MIG/20261009144235_vault.sql:41`,
  `size_bytes` ≤ 26,214,400). Base64 adds a third, so a 25 MB file is about 33.3 MB and the call returns 413.
- **Why it matters.** Large scanned statements fail with a paid-for attempt and no clear words for staff.
- **Fix direction.** Refuse files over about 22 MB [A] before the call, with its own code and words ("This file is too large to read.
  Ask for the bank's own PDF download."). Add a boundary test. F1-3a confirms the live limit and corrects §29.

### I4. The checks do not catch lines the model leaves out, which is what an injected or doctored statement would do

- **What is wrong.** §16.3 lists the prompt rule, a narrow schema, the arithmetic checks and the person's check. The arithmetic checks
  (§16.5) catch made-up totals. They do not catch NSF lines, lender payments or own-account transfers that the model never lists.
  Those three are picked by the model alone.
- **Why it matters.** Hidden text in a doctored PDF (white or tiny type) can steer the model to drop NSFs or positions, the numbers
  lenders decline on. A person cannot "confirm 0 NSFs against its page": a zero has no page.
- **Fix direction.**
  - Add a code cross-check on the PDF's own text layer with the installed `pdfjs-dist` (`package.json:38`): per page, a fixed keyword
    list (NSF, returned item, overdraft, known funder words).
  - Raise a "Check this" flag when code finds a line the model did not list, and when the text layer holds text that is not drawn
    visibly (where feasible).
  - Count cards say "None found on pages 1–18" and list the pages that were scanned.
  - Add fixtures: a hidden-instruction statement and an omitted-NSF statement.

### I5. Figures across several files: a race, an undefined window, and six figures against five cards

- **What is wrong.**
  - **The race.** One read per file (§16.1 step 3); step 4 asks for one upload per month (§17.4), so a deal has three reads.
    Figures span all of them, yet the worker saves figures per read (`statement_read_save(p_read_id, …, p_figures, …)`, §18.3). With
    a one-minute cron and 6-minute leases, two saves for the same deal can each compute from a set that misses the other's read.
  - **The window.** The 90-day window (§16.2) is undefined when statement periods do not line up with it. Revenue comes from printed
    period totals, which cannot be cut mid-period.
  - **Six against five.** §16.1 says six numbers and §18.3 says "the six fields". §17.1 draws five cards ("Confirm 5 numbers next",
    "3 of 5 confirmed") with the lowest month inside the revenue card. It is unclear whether `lowest_monthly_deposits` needs its own
    Confirm.
- **Why it matters.** Proposed numbers can be wrong or flip after a confirm. A number could reach a deal field without its own confirm,
  against the brief's "a person confirms each number".
- **Fix direction.**
  - Compute figures under a per-deal lock (`select … for update` on the opportunity) from every saved period and line. Or compute
    proposals on read in `statements.ts` from the stored rows and store only confirmations.
  - Define the window: revenue over the newest 3 whole periods; NSFs and negative days over the newest 90 calendar days.
  - One card per figure, or say that one Confirm writes both revenue figures and the audit row records both.

### I6. The reader's output is stored unencrypted

- **What is wrong.** `statement_lines` (dates, amounts, payees, descriptions), `statement_periods` and the daily balances sit in plain
  tables under RLS (§18.3). §8 says only that plaintext stays in the worker's memory.
- **Evidence.** The vault's principle is "a database or storage leak alone yields ciphertext" (FS §6). This review's brief asks for
  "statement files and their reader output encrypted".
- **Why it matters.** A database leak would expose every applicant's bank activity summary, though the statements themselves stay sealed.
- **Fix direction.**
  - Seal the reader's full output as one vault item tied to its statement (same data-key model, opened with MFA and a reason, same
    class and retention).
  - Keep in plain tables only the proposed and confirmed numbers, the flags (fixed sentences) and the page labels.
  - Or drop `statement_lines` (YAGNI) and keep period totals plus the few lines a card names.
  - `vault_documents`' mime and class checks (`MIG/20261009144235_vault.sql:33-39`) need an entry for a sealed result.

### I7. FN001 stops every funding email from F1-1 on, and the spec does not plan for it

- **What is wrong.** F1-1 refuses any funding email whose broker profile lacks a legal name, address or phone (§9, FN001). That covers
  engine, client-message and signing emails. Nothing in F1-1 fills a profile for the demo, for staging or for the e2e clients. Those
  files are lane 2 (`scripts/demo-data.ts`, `tests/e2e/**`, §23). §23's hand-off covers "a lane 2 e2e asserting a funding text" only.
- **Evidence.** A per-client postal address already exists and the outreach footer uses it (`messaging_settings.postal_address`,
  `MIG/20261027064349_outreach_gate.sql:44-50`, `:305`). The spec adds a second address source and does not mention the first.
- **Why it matters.** "feat stays releasable between tasks" (§23 Releases) fails: funding emails in the demo and e2e stop on F1-1's
  merge.
- **Fix direction.**
  - F1-1 seeds an address and phone for the demo broker profile, as a stated exception or by moving that seed line to lane 1.
  - F1-1 lists the funding e2e specs that send email.
  - Say which address the funding footer reads, and why there are two.

### I8. The registration deadline rules the spec adds already exist

- **What is wrong.** §18.1 re-creates `public.state_deadlines_due` "so a registration-kind deadline counts as done once an active
  registration … exists". R10 and D43 say "Mark as done" would leave Texas files warning. F3 says renewal dates "alert no one".
- **Evidence.**
  - Done already means "the client holds a registration (not lapsed) of that state and kind": `MIG/20261014112206_state_deadlines.sql:6-9`.
  - "Mark as done" inserts an active registration row: `MIG/20261016205754_deadline_done_closes_task.sql:27-30`.
  - Virginia, Connecticut and Missouri renewals already alert as yearly `if_registered` rows in `src/lib/funding/state-rules.json`.
    Only Texas lacks its Jan 31 renewal row.
- **Why it matters.** F1-1 re-creates a definer for no change, and the R10 reason is wrong. The real gap is smaller: bond expiry, and a
  registration's own `renews_on` where it differs from the yearly row.
- **Fix direction.**
  - Drop the `state_deadlines_due` re-creation.
  - Add Texas's yearly Jan 31 renewal (`if_registered`) to the JSON's `deadlines` (data only).
  - Alert only on `bond_expires_on`.
  - Keep "Mark as done", or relabel it "Add the registration" for the real reason: it records a registration with no number or
    certificate. Decide which.

### I9. The new `state_rules` check fails on existing rows

- **What is wrong.** §18.1 adds the check `broker_registration = (registration_kind is not null)`. Rows already loaded on staging and
  dev for TX, VA, CT and MO have `broker_registration = true` (`state-rules.json`) and would have a null kind.
- **Why it matters.** `state_rules` rows are seeded by the app's loader, not by migrations
  (`MIG/20261010010329_funding_rules.sql:2-4`). So test:db passes on an empty table, and `db push` to staging fails.
- **Fix direction.**
  - Backfill `registration_kind` (and the new booleans) by state in the same migration before adding the check, or add the check
    `not valid` and validate it after the backfill.
  - The booleans are `not null default false`.
  - pgTAP case with pre-existing rows.

### I10. Hidden dependencies and files no lane owns

- **What is wrong.**
  - **Numbers waiting to be confirmed.** HQ's "needs you" item (F1-2c `hq.ts`, F1-9 screen) needs `statement_figures`, which only
    F1-3b makes, later. No task adds it after F1-3b.
  - **The portal's offer cards.** They need F1-2b's offer columns, but F1-5 can finish before F1-2b. "Shown once merged" (§23 MC
    table) belongs to no task.
  - **The portal's preferences.** The footer's "Email and text preferences" (§13.2 item 5, §7) has no route among F1-2a's five
    (answers, sign, details, close, new-link).
  - **Three opt-outs.** §7 lists four opt-out actions, but F1-1 assigns only "Stop texts". "Stop emails about other funding" and
    "Stop calls" have no task.
  - **Files in neither lane.** `next.config.ts`, where the `/d/` headers live (`next.config.ts:48-58`, `:95`); and
    `src/lib/funding/link-copy.ts`, the portal's fixed strings, which F1-5 must change and which lane 1's `templates.test.ts` checks
    (`src/lib/funding/templates.ts:69-71`); and the partner portal pages that §9 says get the footer.
- **Fix direction.** Add each to a task and to the lane file table: a small lane 2 follow-up after F1-3b for HQ and the portal
  figures; a preferences route in F1-2a; the opt-outs in F1-1. Name the owner of `link-copy.ts` and its test as a stated exception.

### I11. The `/apply` headers would break its own form post

- **What is wrong.** §11.5 says `/apply/` "joins the proxy's public paths … with noindex, no-referrer and frame-ancestors 'none'".
  Those headers come from `next.config.ts`, not the proxy. And the repo's rule is that a public form post under `no-referrer` sends
  "Origin: null", which the Origin check refuses, so the booking and partner pages use `same-origin` (`next.config.ts:70-78`).
- **Why it matters.** Step 1 posts a form and answers with a 303 (§11.4). Under no-referrer it is refused.
- **Fix direction.** Give `/apply/:path*` the booking pages' set (same-origin, noindex kept) in `next.config.ts`, and assign that file
  to lane 1 for F1-2a.

### I12. Inline signing skips the signer token, and F1-2a is too big for one review

- **What is wrong.**
  - **The signer token.** Signing's consent and sign steps take the signer link's token hash (`signing_consent(… p_token_hash …)`,
    `src/app/(public)/s/[token]/sign/route.ts:112-118`). The portal has no signer token. "Making a signing request through signing's
    own path" (§12) may also send signing's invite email.
  - **A second e-records consent.** The link already has an `e_records` authorization kind (`src/lib/funding/authorizations.ts:3-4`,
    `:18`; FS §7). The spec adds signing's ESIGN consent beside it and does not say which one is the record.
  - **The size of F1-2a.** It holds the public definers, identity numbers, tokens, the application PDF and a refactor of a 329-line
    signing route, under one L review.
- **Fix direction.**
  - The portal's sign route mints a signer token server-side, never sends it, suppresses the invite email, then runs the shared steps.
  - Say whether the link's `e_records` grant is reused (simplest) or replaced.
  - Split signing (the PDF, the inline sign route, the moved signing steps) into its own task with its own re-review.

### I13. The "Did not finish" sweep closes old files on its first run

- **What is wrong.** §18.2 moves "a funding deal in a stage before Submitted" with 60 idle days to "Did not finish", cancels its
  messages and turns off its link.
  - On deploy, that closes every older staff-entered file worked by phone without logged activity.
  - The lost stage is added to `business_funding` only (§18.2 F1-2a), yet the sweep covers every funding deal.
  - The personal pipeline has no "Submitted" stage (`packs/overlays/funding.json`: personal funding has "Applied").
- **Why it matters.** It changes real deals without warning, and the personal case is undefined.
- **Fix direction.**
  - Apply the sweep only to deals the online application made (a source marker), or to deals made after F1-2a ships.
  - Define "before submission" per pipeline, and add the lost stage to `personal_funding` or exclude that pipeline.
  - pgTAP: an old staff deal is untouched. Owners' first digest gives the count.

### I14. Stage drift now reaches the client

- **What is wrong.** The portal's "You are here", its titles (§13.3) and the deal route (§17.0) read the stage. Stages drift from the
  records: only Submitted and Funded move by themselves (INV §3 steps 3, 6, 7; INV §5 item 14), and FX-0 leaves drift out of scope.
- **Why it matters.** A client can read "Your file is with 3 lenders" while an offer waits on the link. That breaks
  deliver-what-we-promise.
- **Fix direction.** Work out the phase from the records first (an offer published, so Offers; one accepted, so Funded/Closing; every
  item accepted, so Documents done), with the stage as the fallback. Or move stages in the definers that already write those records.
  Cover both in `portal` and `phases` tests.

### I15. Reminders go after the upload, and their counts go stale

- **What is wrong.** "Missing" means wanted minus accepted (§14.3), and a reminder skips only when nothing is missing (§15.2). So a
  reminder still goes after the client uploads, while staff have not accepted yet. The dialog promises "until it is uploaded".
  `p_values` are stored at approval, so `{missing}` and `{total}` on day 7 are the day-0 counts.
- **Fix direction.** Skip when every item is received or accepted. Fill system values (`missing`, `total`, `stip`) at send time.

### I16. The no-approval emails contradict FN003, and nothing says how they are sent

- **What is wrong.**
  - §15.5 sends the continue and new-link emails with no approval. Both carry a link.
  - §15.2 refuses any `{link}` template with no approval (FN003), and §18.2 adds a check that such a message has `approved_at` and
    `link_id`.
  - No sender path, template file or gate rule is named for these two.
  - "3 a day per link" (§13.1) has no column or table to count in.
- **Fix direction.**
  - Name the path, for example two fixed templates that only service-role definers may queue with a `system` approval and the
    contact's own email.
  - Count from that queue, or from `messages`, in the last 24 hours.
  - Add tests for both emails and the limit.

---

## Minor

- **M1. Line drift (a).** `aiBlocked` is at `src/lib/ai/step.ts:91-100`, not 88–99 (F7). `ask` is at `:213-242`, not 195–215 (F8).
- **M2. Counts in §5.1 and D1.** §5.1 says "four columns" and lists five. D1 says "four flags": there are three flags plus a kind and a
  bond.
- **M3. The warning ignores each rule's cap.** Each rule has a `max_amount_cents` (Texas $1,000,000 in `state-rules.json`). Say the
  warning ignores it on purpose, or check it.
- **M4. Lost stages are not in the map.** "Every stage of both pipelines maps to exactly one phase" (§17.0) cannot hold: three lost
  stages per pipeline, plus "Did not finish". Say that lost stages map to none and where "You are here" sits on a lost file.
- **M5. "Never by text" is left in two places.** §17.1 phase 1 and §20 still print "Funding updates go by email or a call, never by
  text." R18 replaces that line with the consent-ledger line.
- **M6. Fee words.** The fee box says "As agreed with Maya Castillo on Oct 28" (§20; mock C). That claims an agreement before the
  client ticks; use "Set by Maya Castillo on Oct 28". The portal's "$1,800" is worked out on the offer amount, so label it "about
  $1,800 if $60,000 is funded".
- **M7. A promised offer.** "Still needed for a third offer" (§13.2) and mock C's "will make its final offer once it has these" read
  as a promised offer. Use "Bayview asked for these before it decides".
- **M8. max_tokens and timeouts.** 16,000 can cut off a busy 60-page file, which ends as `AI_BAD_OUTPUT`, is not retried, and loses
  its cost. A streamed call can take more (skill: about 64K when streaming; 32K adds at most $0.16). A timed-out call is billed and
  never counted (`step.ts:55-56`); record an estimate from the page count so the cap never under-counts.
- **M9. Offer columns twice.** The new numeric offer columns duplicate `fees_text`, `holdback_text`, `rate_text` and `term_months`
  (`MIG/20261010053620_submissions.sql:129-137`). Say which one shows when both are set, and whether the new ones lock after publish.
- **M10. Read again and disposal.** **Read again** collides with the partial unique index on `(client_id, vault_document_id, reader)`
  for queued, reading and read (§18.3). Say that it discards the old read first. On disposal, clear unconfirmed `proposed` values
  too.
- **M11. The signed application is kept forever.** It is class `contract`, kept with no end date (F13), and it holds owners' personal
  data. Set its `retain_until` from the deal (2 years after close) for `purpose = 'funding_application'`. That needs no counsel
  answer.
- **M12. Vault log checks.** Re-create `vault_access_log`'s action and reason checks from their newest lists (later migrations touch
  them). Say whether `machine_read` counts toward the 20-opens-an-hour alert.
- **M13. YAGNI.** Fold `funding_application_mark` into `link_application_sign` and the staff action. The `content.ts` word list
  guards two fixed templates; a unit test on those two is enough. Drop `last_emailed_at` (see I2).
- **M14. Gaps to state.** Other owners with 20% or more give no identity numbers, consents or signatures (lenders often want each
  guarantor). **Close my file** after submission leaves open submissions with no rule. A statement with no printed totals has no
  failure path: propose no revenue and flag "Totals not printed".
- **M15. Logs and rate limits.** FR57 (tokens in request logs) was accepted for an upload page. The portal now takes identity numbers
  and signatures, so re-assess it or record why it still holds. Keep the "10 tries an hour" details limit in SQL;
  `src/lib/rate-limit.ts` is per instance.
- **M16. Retention claim and fallback.** §16.6's "not retained by default" is not in the skill (it states only that Covered Models
  need 30-day retention); keep it as an unknown in §28, not a fact for lenders. Sonnet 5.5's `fallbacks: "default"` sends cyber and
  frontier declines to Claude Sonnet 5 (still Anthropic). `prices.ts` has no row for it, so it is billed at the dearest row
  (an over-count). Record the served model, as `ask` does.

---

## Verdict

**Needs another revision.** Fix C1 and I1–I16 in revision 1.2. C1, I1, I2, I5 and I6 change the data model, I7, I10 and I12 change the
task split, and the rest are local edits. Then a short re-check of §§10–16, 18 and 23 is enough; the screens (§17) and Renan's answers
need no new round.

---

## Re-check 1: revision 1.2 (EN635, 2026-11-06)

Scope: closure of C1 and I1–I16; §§10–16, 18 and 23 for new Critical or Important findings (including F1-2d, F1-10 and the lane
order); the request-size question. Checked against the code at `4a95eeb7` and Anthropic's live docs (read 2026-11-06).

**Counts:** Critical 0 · Important 4 · Minor 9. **Verdict: Needs revision 1.3.** All four Important fixes are small (one line to one
short paragraph each). After them the spec is ready with no further critique round: the controller or the writer can check the four
by diff.

### (1) Closure of the first round

| # | State | Evidence |
|---|---|---|
| C1 | **Closed** | §11.4: any contact with the typed email gets no access; the continue email goes to the address on file; nothing typed lands on that contact (a deal note instead, no consent rows). §13.4: a stored number is never replaced from the portal; `vault_value_reviews` waits for a person with the vault grant and fresh MFA (`vault_value_review_decide`, §18.2). Steps 2–3 never edit an existing company. pgTAP and a named mutant (§21). Minor m2 below. |
| I1 | **Closed** | `message_begin` (service-role only, `MIG/20261105045807_receptionist_texts.sql:638-639`) passes `p_send ->> 'template'` to a new `send_gate` argument. Only `client-messages.ts` sets it (unit test). Gate 2a refuses any funding text without `status_update` or `appointment_reminder`. Consent and STOP stay at gates 3 and 4. Tests cover a staff one-off, a workflow "status" text and `offer_ready`. Minor m1 below. |
| I2 | **Partly closed** | `document_link_tokens` gives one row per send; `document_link_by_token` is the one check; the six token-hash definers named in §13.1 are the right six (`link_authorize`, `link_disclosure_key`, `link_disclosure_open`, `link_document_begin`, `link_document_complete`, `link_offer_choice`: every `p_token_hash` link definer in `MIG`). The new-link request no longer needs `document_link_issue_token`. **Open: R3.** |
| I3 | **Closed, but on a wrong number** | See (3): the live limit is 128 MB, so the 22 MB cap is not needed. Minor m9. |
| I4 | **Closed** | `pdfjs-dist` text-layer scan before the call (§16.5): NSF and funder words per page, text under 2 pt, instruction-like phrases, pages with no text layer. Flags fire when the model listed nothing on a page where code found a word. Count cards list the pages scanned. The scan keeps no text. Two new fixtures. Minor m4 below. |
| I5 | **Closed** | `proposeFigures` runs on read over every saved period and stores no proposal (§16.1 step 5). Saves write only their own read's rows under the opportunity lock. A confirm takes the same lock and refuses with FN008 when a read changed after `p_seen_at` (§16.4, §18.3). Windows defined (§16.2). Six numbers, each with its own Confirm. A parallel-save integration test. Minors m6 and m7 below. |
| I6 | **Closed** | No transaction lines are stored (§16.2, §18.3). Only per-period totals, NSF and negative-day dates, masked payee summaries, pages and flags. `statement_lines` is dropped. |
| I7 | **Not closed: R1** | The chosen address column cannot be written for the funding client. |
| I8 | **Closed** | `state_deadlines_due` is not re-created. Only Texas's yearly renewal row (data) and the bond-expiry alerts are added. Mark as done stays, for the real reason (§6, §18.1). |
| I9 | **Closed** | §5.1 and §18.1: columns, then a backfill by state, then the check. Unknown owner edits get `commercial_broker` and an owner alert. pgTAP with old rows first. |
| I10 | **Closed** | F1-10 owns HQ's numbers-to-confirm card and the portal's new offer figures. `/d/[token]/preferences` is in F1-2a. The four opt-outs are in F1-1. `next.config.ts` is lane 1 and `link-copy.ts` lane 2, with a stated read-only import. The partner pages' footer is F1-7's. |
| I11 | **Closed** | `/apply/:path*` gets `PARTNER_PAGES` (same-origin) in `next.config.ts` (§11.5, §19). |
| I12 | **Not closed: R2** | The design is right: a server-minted signer token, no invite, signing's shared steps, signing's consent as the one e-records record, F1-2d split out. But the 15-minute token is refused by the existing definer. |
| I13 | **Closed** | Only `source = 'online_application'` deals made after F1-2a, business funding only; owners get the count; pgTAP at 59 and 61 days (§18.2, §21). |
| I14 | **Closed** | `clientPhase` works the phase out from the records first, with the stage as the fallback (§13.3); tests cover records ahead of the stage. |
| I15 | **Closed** | A reminder skips once every item it asks for is received or accepted; system values are filled at send (§15.2, §18.2). |
| I16 | **Closed** | Two system templates, queued only by two service-role definers. `client_message_approve` refuses both. `approval = 'system'` is allowed for those two only. Limit: 3 a day per link, counted from token rows (§15.5, §18.2). |

### Important

#### R1. The funding client cannot set the postal address that the footer now reads (I7 not closed)

- **What is wrong.** §9 now reads `messaging_settings.postal_address`. That column is written only by `outreach_postal_set`, which runs
  `private.require_own_account` (`MIG/20261027064349_outreach_gate.sql:823-830`). That check passes only for Trifecta's own account on
  the `ai-agency` pack (`private.is_trifecta_account`, `MIG/20261025192817_outbound_core.sql:404-420`). Trifecta Funding is on the
  `funding` pack, so the setter refuses it with OB001. The Sending page's Footer card belongs to prospecting.
- **Why it matters.** The funding client can never have an address. Every marketing funding email is refused for good (FN001).
  Transactional mail never carries the footer, so Florida's ad rule and CAN-SPAM are never met. HQ shows the warning for ever. §27's
  "fill the postal address" step cannot be done.
- **Fix direction.** Read `broker_profiles.address` for funding. It already exists, belongs to the funding client, and is edited on
  Broker profile (`MIG/20261010020151_lenders.sql:231`); this keeps one address per funding client. If one shared address is wanted,
  add a funding-pack setter instead (a definer without `require_own_account`, plus a field on Broker profile). Either way, update
  §9, FN001's words, §27 step 1 and F1-8.

#### R2. The 15-minute signer token is refused by `signing_issue_token` (I12 not closed)

- **What is wrong.** §12, §18.2 (F1-2d: "No change to signing's own definers") and §19 mint the portal's signer token through
  `issueSigningHash` with a 15-minute expiry. `issueSigningHash` calls `signing_issue_token` (`src/lib/signing/link.ts:29-31`), which
  raises 22023 unless the expiry is 1 to 60 days away (`MIG/20261015033712_signing_handoff_fixes.sql:382-383`).
- **Why it matters.** Every portal signature fails at the token step.
- **Fix direction.** Use 1 day, the definer's minimum. The token is never sent or stored in the clear, and `signing_complete` locks
  the signer after the signature, so a longer life adds no exposure. Otherwise state a change to signing's definer. Add a pgTAP or
  integration case that runs the real `signing_issue_token`.

#### R3. "The deal's open link" still means the link's own expiry, so a second link appears after day 14 (I2 partly open)

- **What is wrong.** Stip ask and offer publish find "the deal's open link" with `l.expires_at > now()` on `document_links`
  (`MIG/20261013182135_link_tokens_2.sql:99-109`, `:206-214`). That is the link's own first expiry. Token rows (§13.1) now outlive it,
  but the finders still read only the link. So after day 14 a stip or an offer makes a second link for the deal, while the first
  link's later tokens still open the first.
- **Why it matters.** The file splits across two links: items asked on the new one never show on the link the client already has.
  "One link per deal" (§13.1) breaks, and so do the missing list and reminders that read one link.
- **Fix direction (one line).** Every token insert (`link_token_add`, the intake and the new-link request) also sets
  `document_links.expires_at = greatest(expires_at, the token's expires_at)`. The link guard already lets definers change
  `expires_at`. Every existing finder then stays right without being re-created. Add pgTAP: a stip asked on day 20, after a day-10
  email, uses the same link.

#### R4. F1-2a's system emails have no send path until F1-2b

- **What is wrong.** F1-2a queues `application_continue` and `link_new` (§15.5; §23 F1-2a: "templates and queue path"). The send
  that adds a token row and fills `{link}` is F1-2b's change to `client-messages.ts` (§15.2; §23 F1-2b). Today the connector cannot
  send a link template: `values` may not hold `link` (`MIG/20261014055449_client_messages.sql:24-25`), and `fill` throws on a missing
  value (`src/lib/funding/templates.ts:44-49`). F1-2d and F1-2c sit between F1-2a and F1-2b in lane 1.
- **Why it matters.** For weeks, Save and finish later, C1's whole existing-contact path and "Email me a new link" end as staff tasks
  carrying a link nobody can see. Lane 2's F1-5 (which needs only F1-2a) and F1-4 run their e2e on these flows before F1-2b merges
  (§21: "the dead link's new-link page", Save and finish later, an existing contact's email).
- **Fix direction.** Move the system-email send into F1-2a: in `client-messages.ts`, for the two system templates only, add a token
  row, fill the link, send email only, add the footer. F1-2b then extends the same path to approved messages. Both are lane 1, so no
  lane change is needed. Move the integration case "a system email adds a token that opens the portal" into F1-2a.

### (3) The request limit: use 128 MB, from Anthropic's live docs

- **The live pages say 128 MB** for Messages on the first-party API: `platform.claude.com/docs/en/api/overview`, "Request size
  limits" ("Messages, Token Counting | 128 MB"); the PDF support page says the same, "128 MB on the first-party Claude API".
- **Where 32 MB comes from.** It is the limit on Claude Platform on AWS, Claude Models on Google Cloud (Anthropic managed) and Microsoft
  Foundry. Bedrock is 20 MB and Google-managed Vertex 30 MB. The skill's "32 MB" is its cached figure (2026-10-06) and is stale for the
  first-party API. My first-round I3 rested on it, and that was my error.
- **What the spec should use.** Trifecta calls the first-party API (`src/lib/ai/step.ts:198-207`, no platform client), so 128 MB.
  The vault already caps files at 25 MB (`MIG/20261009144235_vault.sql:41`), which is about 33.3 MB in base64, far under 128 MB.
- **So:** drop FN009's 22,000,000-byte refusal. It now refuses 22–25 MB statements that would read fine. Keep the 60-page check.
  Map a 413 `request_too_large`, or a large-PDF 400, to plain words, since the PDF page warns that dense PDFs can fail before the
  limits. Record in §28 that a move to a partner platform (20–32 MB) needs a size cap.

### Minor (cheap to state)

- **m1. Re-create only `message_begin`.** After `send_gate` is dropped and re-created with a defaulted 11th argument, the other callers'
  10-argument calls still resolve: `engine_begin`, `receptionist_text_begin`, `signing_message_begin`, the outreach and booking
  functions. Only `message_begin` must be re-created. "Callers re-pointed" (§18.1) would re-create functions other features own.
- **m2. Matching an existing contact.** Contacts' email is plain text, indexed on `lower(email)`, and not unique
  (`MIG/20261007210134_core_schema.sql:84`, `:96`). The C1 match must use `lower(email)` and say which deal gets the continue email
  when several contacts share the address.
- **m3. The details limit has no link to count by.** §13.4 counts the 10-an-hour limit from `vault_access_log` "upload rows for that
  link", but the log has no link column (`user_id` null means any link; `MIG/20261009144235_vault.sql:102-116`). Count in a small
  hits table keyed by link, as `funding_intake_hits` is.
- **m4. The NSF flag will fire on boilerplate.** Statements print "NSF" and "overdraft" in fee schedules, so the flag fires on nearly
  every file. Match only text lines that also hold a date and an amount.
- **m5. "Any token this link ever had" is too strong.** Token rows are deleted 30 days after expiry (§18.2), so a token older than
  about 44 days cannot ask for a new link. Say so; the page still answers "Check your email".
- **m6. Confirm trusts the browser.** With no stored proposal, `corrected` and the audited "proposed" value now come from the browser.
  Let `src/lib/actions/statements.ts` recompute `proposeFigures` on the server and set `corrected` itself.
- **m7. The revenue window wording.** §16.2's revenue row says "per calendar month" and "the newest 3 whole statement periods". Say
  per period, with periods matched across accounts by end month.
- **m8. The signing record says an email went.** `signing_create`-style inserts write a `sent` event naming the email
  (`MIG/20261013144804_signing.sql:267`), but the portal sends nothing. Give `link_application_sign` its own event detail ("signed in
  the portal, no email"). Also, in the reuse case a new signer hash replaces a link staff already emailed; say so.
- **m9. Drop FN009's cap.** Size cap and FN009: per (3), drop the 22 MB refusal, or keep it with the partner-platform reason only.

### Lane order (§23)

No hidden dependency other than R4. F1-4 waits on F1-2d and F1-5, and lane 2 may idle for about a week before F1-9 while F1-2c follows
F1-2d. That is acceptable and needs no change.

### Verdict

**Needs revision 1.3.** It needs R1 (the address column), R2 (the 1-day signer token), R3 (extend the link's expiry with each token)
and R4 (move the system-email send into F1-2a), plus the request-size answer in (3). Minors as convenient. These are local edits; a
diff check is enough to accept 1.3.
