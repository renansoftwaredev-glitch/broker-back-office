# Task C164 report: carries batch (C144–C147, C149–C151, C159–C162)

**Status: DONE_WITH_CONCERNS.** Nine carries fixed test-first (C145, C146, C147, C150, C151, C159, C160, C161, C162). C144 is partly fixed: N-3 is fixed, M-4 no longer applies, and the in-flight lease is a ruling proposal. C149 cannot be built yet because its inbound email path does not exist. Full gate green on its first run under the lock. Pushed `feat/lane2z` at 44e046fd.

Branch `feat/lane2z` from `origin/feat/lane1-r4c1b` 0ca5bf65, lane 2 checkout. The skip-worktree edits on `supabase/config.toml` and
`tests/unit/scripts/demo-safety.test.ts` survived the checkout and were never staged.

## Commits (on 0ca5bf65)

| Commit | Carry | What |
|---|---|---|
| 9e192d41 | C146 | `editInvoice` refuses an installment with the plan's words |
| 2f3ccc99 | C147, C144 (N-3) | sent-but-unrecorded keeps the claim; engine Manual lets go before its message; no Stripe remake past 23 h; engine refuses a changed provider |
| f262f702 | C145 | the Send an estimate step claims through `claimDraft` |
| 7bc93b29 | C150, C151 | migration `20261019032208_vault_removals_watch.sql`: delete trigger lists the object; Health check on the removal list |
| 8503fdfc | C159, C160 | test-only: pdf.js walk; referral email words without the link |
| 2bb22825 | C161 | Send later default 1 to 2 hours ahead (`laterDefault`) |
| 44e046fd | C162 | builder header height in a layout effect; spec polls it before focus |

## Per carry

### C144: claim time limit — PARTLY FIXED, rest is a ruling proposal
Still applies on this base (claimDraft, send.ts:80–90, uses a tried draft as read).
- **M-4: no longer applies.** Fixed in C134 fix round 1 (EN290): `claimDraft` re-reads a tried draft under the same `provider_tried_at`.
- **N-3 (a), Stripe's 24-hour key: fixed** (2f3ccc99). `hostInvoice` refuses to call Stripe for a claim older than
  `IDEMPOTENCY_SAFE_MS` (23 h [A], the constant the engine already uses for Resend): "Stripe may have made this invoice more than a day ago,
  so it is not made again. An owner or admin can remove the draft and make a new one." Covers Send, the engine, installments and the
  accepted estimate's invoice (all go through `hostInvoice`). Test: invoices-run "a Stripe draft cut off more than a day ago…" (failed on the
  old code: Send finished it with a fresh POST; now no POST, and Remove works).
- **N-3 (b), the engine and a changed default provider: fixed** (2f3ccc99). `sendIssuedInvoice` answers `failed / PROVIDER_CHANGED` for a
  tried draft whose default provider changed (Send already refused it). The owners are told by the existing `invoice_send_done(failed)`.
  Test: payments-schedules "the engine never finishes a draft started on another provider…" (old code emailed it as Manual).
- **Concern 1 (in flight vs cut off) and the process-stop part of M-3: not built — ruling proposal below.** It needs a lease on the
  claim (a new column, every claim path and `hostInvoice`'s inner claim changed, new words): a design change across all five money paths.

### C145: engine "Send an estimate" step — FIXED (f262f702)
Applied: step.ts opened the draft with its own guarded update and never freed stray coupon uses. Now `beforeSend` claims with
`claimDraft` (EN287), lets go if the open fails, and calls `keep()` after the open. "Changed meanwhile" goes up like any step throw (the
lease runs out and the step is taken again, as for the engine's repeating send). The message carries only the number and the /e/ link,
so no amount can differ. Test: payments-estimates "the Send an estimate step claims the draft and keeps only the use of the coupon it
carries" (old code: `provider_tried_at` null and the stray use kept).

### C146: editInvoice installment guard — FIXED (9e192d41)
Applied: an installment (always one line) got "Change it in the invoice editor." while the editor refuses it. Now `PART_OF_PLAN` first.
Unit test fails on the old code.

### C147: claims kept or let go wrongly — FIXED (2f3ccc99)
- **M-5 (message went, record failed):** `finish()` in one-off.ts throws `OutcomeNotRecorded` (a `DbError` subclass) when `message_finish`
  fails after a sent or unknown outcome; `oneOffAction` answers it as SEND_UNKNOWN ("It is not known whether the email was sent…"). The
  callers' existing "not known whether" branch then keeps the claim and opens the invoice/estimate; Request payment keeps its link instead
  of retiring it (the same bug there). The engine and drain still see a `DbError`, unchanged. A failure to record a *failed* outcome stays a
  plain `DbError` (nothing went). Test: invoices-run "a Manual send whose email went but could not be recorded…" (old: "Could not send the
  message", claim let go, draft changeable).
- **Engine Manual send stuck claimed:** a throw before the message (the link cannot be made: missing APP_URL or LINK_TOKEN_SECRET, the
  realistic every-try failure) now lets the Manual claim go. A throw from `sendOneOff` itself still keeps the claim (a message may exist).
  Test: payments-schedules "the engine's Manual send that stops before its message lets the draft go".

### C149: inbound email body cap — STILL APPLIES, NOT BUILDABLE YET (no change)
The path it names does not exist on this base: there is no inbound email handler (only SMS: Twilio route and GoHighLevel poll, both
carrier-limited to 1,600 characters). Other writers are bounded: the composer and notes at 5,000 characters, workflow texts inside the
default 1 MB server-action body limit. Note for R5: a pathological ~500 KB step text of unique short tokens could still make a tsvector
over 1 MB (about 8–10 bytes of tsvector per 4-byte token), so the inbound email handler should cap or truncate before insert, and a
`char_length(body)` check on `messages` would turn any other such case into a clean refusal. Carry stays open for R5.

### C150: vault row deleted, Storage call failed — FIXED (7bc93b29)
Root cause in one place: an `after delete … for each statement` trigger on `vault_documents` (`private.vault_documents_list_files`, security
definer, search_path '') lists every deleted row's object in `private.vault_removals` when the object exists and has the vault path
shape. `removeSigned`, `removeStored`, the sweep, disposal of a begun upload and a purge's cascade all route through it; the nightly
`removeListed` removes what Storage kept. A listed path whose object is already gone is dropped by the same run. pgTAP
`vault_removals_watch.test.sql` (failed first: nothing listed). `vault_removals.test.sql` unchanged and green (the purge count stays the
client's files: only existing objects are listed, `on conflict do nothing`).

### C151: Health check on the vault removal backlog — FIXED (7bc93b29)
`private.health_check` re-created from its newest body (20261014131503_health_check_held_alerts.sql; no later migration re-creates it),
one more problem `vault_removals_behind` when a due path (no vault document has it) has waited more than 3 days [A]; revoke restated.
send_gate and call_record untouched. pgTAP: raises after 3 days, not for a fresh one, not for a path a document still has, clears when empty.

### C159: pdf-pages walk timed out under load — FIXED (8503fdfc, test only)
One `readdirSync(src, { recursive, withFileTypes })` (no stat per entry) and each file read once with `fs/promises` in parallel (it read
every file twice, synchronously). No timeout raised (EN321). Idle 54 ms → 46 ms; not measured under a CPU burner (another lane held the
lock and a burner would have loaded its gate). Mutation: a server file importing pdfjs-dist still fails it.

### C160: partner-referrals regex vs random token — FIXED (8503fdfc, test only)
The owner email's words are checked with every `http(s)://…` link removed (the link carries the random partner code and token).

### C161: Send later default inside the edit cut-off — FIXED (2bb22825, product)
`laterDefault` (compose.ts): the next whole hour after now + 1 h in the client's zone (1 to 2 hours ahead; a half-hour zone still lands on
its own whole hour). Unit tests at 19:53, 19:59:30, on the hour, across midnight, and Asia/Kolkata (failed first). The e2e needs no change:
its edit adds an hour to a default at least an hour away. Quiet hours do not apply to that fixture (no messaging settings row).

### C162: focused card under the builder header — FIXED (44e046fd)
Product: `--builder-head` is set in a `useLayoutEffect` before observing. Test: `workflows.spec:1287` polls until the variable equals the
header's `offsetHeight` before each `focus()`. A timing race; not reproduced on demand.

## Ruling proposals (unnumbered)

### Proposal: a lease on the invoice claim (C144 concern 1 and the process-stop part of M-3)
Today a tried draft cannot tell "another send is in flight" from "a send was cut off", so a second Send (or the engine's next try) that
reads a claimed draft sends its own message: two emails with the same link and amount (no second charge: one Stripe invoice under one key;
Authorize.net and Manual pages bill the row). A Manual claim left by a stopped process stays until someone sends or removes the draft.
- **Option A (recommended): a lease column.** `invoices.claim_until timestamptz`: set to now + 2 min [A] by the claim; a tried draft is
  taken only when the lease is null or past (one guarded update), else "This invoice is being sent. Try again in a minute."; every path
  clears its own lease when it returns (`finally`); `hostInvoice` takes the caller's claim instead of claiming again. After a process stop
  the lease runs out and Send finishes as today. Cost: a migration, `claimDraft` + five callers + `hostInvoice` + installments + accepted
  estimate's invoice, new words, tests on every path; about one to one and a half days with the gate.
- **Option B: use the message row as the in-flight signal.** Refuse a second send while a message for this invoice is `sending`. No new
  column, but invoices and messages are not linked today (needs a column on messages or a lookup by request id), and a stuck `sending` row
  needs a time limit anyway.
- **Option C: accept.** Money is safe; the cost is a duplicate email in a rare race (two sends of one draft within seconds).
- Process stop on a Manual claim (M-3): with A, a Manual claim whose lease ran out and whose request has no message row could also be let
  go automatically; without A it stays "can be sent, not changed".

## Deviations
- None from the rules, except the lock slip below.

## Concerns
1. **Lock slip:** at about 23:27 local (03:27 UTC) an `npx vitest run $(grep …)` whose grep matched nothing ran the whole unit suite
   (5,740 tests, about a minute) while Release 6 held the lock. CPU overlap only; nothing of Release 6's was touched. Every later run named
   its files explicitly.
2. C149 stays open for R5 (see above).
3. The lease (proposal) is the remaining part of C144.

## Gate (under the lock, taken 00:40:48 with an exclusive create, released 01:43; the lock was checked before each suite)
All on 44e046fd, each on its first run:
- test:db: 142 files, **6874/6874** passed
- unit: 254 files, **5740/5740** passed
- int (NODE_OPTIONS=--max-old-space-size=4096): 79 files, **799/799** passed (998 s)
- typecheck: clean
- lint: 0 errors, 2 warnings, both in untracked `.superpowers/.../design/mock-src` files, not this task's
- build: compiled
- gen:types: no content diff (line endings only, restored)
- full e2e: **422 passed**, 0 failed, 0 flaky, 0 did not run (39.2 min). The dev server logged "Error: aborted / ECONNRESET" lines (EN342's dev-server noise).
- demo:reset: done

Focused runs while building (before the lock): unit payments 22/22, compose 60/60; int invoices-run 20/20, payments-schedules 15/15,
payments-estimates 21/21, partner-referrals 5/5, signing-write + vault 14/14; pgTAP vault_removals_watch 9/9 together with
vault_removals, authorize_net_health, release_safety, vault, vault_dispose (all ok). Each new test was seen failing first on the old code, except C162's timing race and C159's timeout, which cannot be reproduced on demand.
