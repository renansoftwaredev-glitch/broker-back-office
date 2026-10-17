# Task 92-5 report: invoices and estimates (C88, C89, C91, C92, C97, C98; C101 not built), lane 2

**Status: DONE_WITH_CONCERNS.** Six of the seven carries are built and tested, and every gate step is green. C101 (optional) is not built, because it needs the engine's matcher SQL, which lane 1 owns right now (see below). The concerns are at the end.

Checkout: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch feat/lane2i, cut from 2caa3936. The lane-2 stack was used (563xx, app 3200).
- Before any work: `npx supabase db reset`, then `seed:packs` ("Seeded 13 new pack(s)") and `demo:seed`.
- Files were staged by path only. Nothing from `.superpowers/`, `.claude/`, `supabase/config.toml` or `tests/unit/scripts/demo-safety.test.ts` was staged, and nothing was pushed. The untracked `design/built/33/` folder was there before this task and was left alone.
- No subagents were used and no cross-session messages were sent.
- `step.ts`, `run.ts` and the engine SQL were not touched. No shared function was re-created: the one migration adds an index and a new function.
- 92-4's provider changes were not touched (`providers/*`, `payment_record`, the hook routes).

## Commits
| Hash | Subject |
|---|---|
| 54b4e3a0 | fix(payments): a coupon whose answer was lost is found and kept; a draft sent meanwhile frees its use (Task 92-5, C91) |
| 75986af6 | feat(db): coupon uses counted in the database for Settings; a partial index for the hourly estimate sweep (Task 92-5, C92, C98) |
| 10c1fac0 | fix(payments): a draft on a default provider that is not connected names the provider and what to do when it is made or sent (Task 92-5, C88) |
| 496a16ee | feat(payments): an estimate is copied into a new draft estimate, and an open one is extended by the client's default days (Task 92-5, C97) |
| 335ec29e | feat(payments): the invoice editor's heading names the customer, and the total stays in view at the bottom on a phone (Task 92-5, C89) |

## Built, by carry

### C91: coupon, rows changed and a lost answer (T34b re-review 1, N-2)
`src/lib/actions/payments.ts` (`saveInvoiceDraft`):
- **Lost answer.** When `coupon_redeem` errors or throws, the draft now reads `coupon_redemptions` for (invoice, coupon) with the service role. If the use was recorded, the coupon goes on the draft, so a counted use is never left without its discount. If that read also fails, the coupon stays off (`couponDropped`), and the next save finds the use and keeps it, as before.
- **Rows changed.** The update that puts the coupon on now also requires `provider_tried_at is null` and checks that it changed a row. If it changed none, because another tab sent the draft or started it at the provider at the total without the coupon, the use is deleted and the member reads "This invoice changed meanwhile. Reload the page and try again." The editor no longer shows a total that includes a coupon the invoice does not have.
- Tests: two new integration tests in `tests/integration/invoice-money.test.ts`:
  - "a coupon whose answer is lost after its use was recorded still goes on the draft, used once" (a proxy runs the real `coupon_redeem`, then returns 08006);
  - "a draft sent from another tab while its coupon is being used keeps no coupon, and the use is freed".

### C92: coupon uses counted in the database (T34b re-review 1, N-3)
- Migration `supabase/migrations/20261016151735_invoice_carries.sql` (made with `npx supabase migration new`) adds `public.coupon_uses(p_client_id bigint) returns table (coupon_id, used)`.
  - It is a SQL function, `stable`, `security invoker`, `search_path ''`.
  - It counts uses the way `coupon_redeem` counts them (newest body, 20261015160233): a use on a void invoice, or on a declined or expired estimate, does not count.
  - Execute is revoked from public and anon and granted to authenticated.
  - Row-level security applies as the caller, so another agency's owner, or a session without MFA, counts nothing.
- `settings/payments/page.tsx` no longer embeds `coupon_redemptions(invoices(status))`. It calls `rpc("coupon_uses")` (a POST) and reads each coupon's count from a map, with 0 for a coupon that has no use.
- `src/lib/database.types.ts`: regenerated with `npm run gen:types`. The only change is `coupon_uses`.
- Tests:
  - new pgTAP file `supabase/tests/invoice_carries.test.sql` (7 tests): it is security invoker; anon cannot call it and authenticated can; the counts with five kinds of use; another agency counts nothing; aal1 counts nothing;
  - e2e `invoices.spec.ts`, coupon test: Settings shows "Used 1" after the send.

### C98: partial index for the estimate sweep (T36 review)
- The same migration adds `create index invoices_estimate_open_idx on public.invoices (client_id, expires_on) where kind = 'estimate' and status = 'open'`.
- pgTAP test 1 checks the index and its predicate.

### C88: words when the default provider is not connected (T34b review M-4)
- `payments.ts` has a new helper, `notConnected(db, pack)`. Every place where `defaultProvider` returns null now uses it in place of the generic NOT_CONNECTED: createInvoice, saveInvoiceDraft, copyInvoice, sendInvoice, invoiceFee and requestPayment. This is the late-fee send path and every sibling.
- The words:
  - **A built provider that is not connected:** "Stripe, this client's default payment provider, is not connected, so nothing can be made or sent through it. Connect it on the Connections page, or choose another default in Settings → Payments."
  - **Stripe on a funding client:** PY001's words plus "Choose another default in Settings → Payments."
  - **A provider that is not built:** "<Name> cannot be used here yet. …"
  - **Manual or an unknown key:** the old words.
- The late-fee job itself is unchanged. It still drafts on `default_provider`, and sending still fails closed.
- Test: integration test "a late fee drafted on a default provider that is not connected says why when it is sent". The job runs with Stripe as the default and no connection; the draft is on Stripe, and `sendInvoice` returns the exact words above.

### C97: copy or extend an estimate (T36 review)
- **`copyInvoice`** now copies an estimate in any state.
  - The copy is a new **draft estimate**, with its own EST- number. It has no due date and is valid from today for the client's `estimate_expiry_days`.
  - Lines, discount, taxes, contact, deal, title and terms are copied. The coupon and any split plan are not; this matches invoice copies.
- **New `extendEstimate({ invoice_id })`** follows the money rule (`requireMoney`) and works only on an estimate still open in the database.
  - Its valid-until day becomes (the later of that day and today) plus the client's default days.
  - The update is guarded with `status = 'open'`. An answer or a sweep that happens at the same moment wins, and the member then reads "This estimate changed meanwhile…".
  - An answered, expired or withdrawn estimate is refused: "Only an open estimate can be extended. Make a copy of it instead."
  - The link stays the same, and the customer's page shows the new day.
- **UI** (`invoice-actions.tsx`, `invoice-list.tsx`):
  - An estimate gets "Make a copy" and, while open in the database, "Extend". The list passes `extendable` (DB status open), because the row may show Expired before the hourly sweep.
  - The visible next action is "Make a copy" for a declined estimate or a swept expired one, and "Extend" for one shown Expired that is still open in the database.
  - The notice reads "EST-0003 is now valid until Nov 20, 2026."
- Tests:
  - integration `payments-estimates.test.ts`, "an open estimate is extended; a declined one is copied into a new draft estimate": extended from its day (+21), extended from today once the day passed, the page open again, refused once declined, and the copy's columns checked;
  - e2e `estimates.spec.ts`: Extend from the ⋮ menu (notice focused); after a decline, "Make a copy" makes a Draft estimate row.

### C89: editor heading and sticky total (T34b review M-5)
- `invoice-editor.tsx` takes `contactName`. The heading now reads "New invoice for Ivy Invoice", "New estimate for …" or "Change INV-0012 for …".
- The name is passed from the contact page (`contactName(contact)`), the deal page (its contact) and Payments' New invoice (the picked row's name), through `InvoiceList`'s new `contactName` prop.
- Below `lg`, a sticky bar at the bottom of the dialog shows "Total $X" while typing.
  - It is `aria-hidden`: the totals column already announces the total.
  - It is marked `data-pinned-total` for the test.
- Tests:
  - e2e `invoices.spec.ts`: the heading is checked; at 390 px the bar shows "Total$313.70" and is in the viewport with line 1 in view;
  - e2e `estimates.spec.ts`: the heading is checked.

### C101 (optional): enroll open invoices when the reminder template is turned on. Not built.
- Runs are created only by the engine's matcher (`engine_match_events`) from emitted events. `setWorkflowEnabled` calls only `workflow_set_enabled`.
- Starting `invoice_reminders` for invoices already open would need one of two things:
  - a new invoice-subject enrollment path in the engine SQL, which lane 1 is changing now and this brief forbids;
  - or synthetic `invoice.sent` events, which would also start every other `invoice.sent` workflow of the client again.
- Carry: build it with the engine's next SQL change, after 92-8 merges. It should be "start for open invoices due 3 or more days away" on switch-on, targeted to that one workflow.

## TDD evidence (seen failing first)
- **C91:** both new integration tests failed before the change.
  - The lost-answer test got `couponDropped: true` and `total_cents: 30000`.
  - The race test got `ok: true` with a total of 29500.
  - Both passed after the change, and the file passed 9/9.
- **C92/C98:** before the migration, `invoice_carries.test.sql` failed test 1 (no index) and stopped at `coupon_uses` ("function does not exist"). After it, 7/7.
- **C88:** the integration test failed with the old words ("The default payment provider is not connected. Choose one in Settings → Payments."). After the change, it passed.
- **C97:** the integration test failed with "extendEstimate is not a function". After the change, it passed.
- **C89:** e2e only, written with the change; it was not seen red.
- **C97 UI and the C92 "Used 1" check:** e2e only, written with the change; not seen red.

## Gate (lane-2 stack; each step once; unit and e2e never together)
| Step | Result |
|---|---|
| `npm run test:db` | **129 files, 6170 tests, PASS** |
| unit (`npx vitest run`) | **232 files, 5376 tests: 5375 passed, 1 failed.** The failure is `tests/unit/proposals/what-if.test.ts` "with nothing changed, the browser's math reproduces every sent figure of every pack". Run alone it passes 19/19. This task does not touch it. Task 36's report noted the same 30 s load timeout in this file. |
| integration (`npm run test:int`, NODE_OPTIONS=--max-old-space-size=4096) | **71 files, 713 tests, all passed** (1238 s) |
| typecheck (`next typegen && tsc --noEmit`) | clean, exit 0. A stale `.next/dev/types` folder, generated by another branch's dev server, made tsc fail on routes that do not exist here. It was deleted (build output, untracked) before the run. |
| lint | 0 errors; 2 warnings, both in untracked `.superpowers/…/mock-src` files (`fee`, `CSS`), as at 92-4 |
| `demo:reset`, then e2e `invoices.spec.ts` + `payments.spec.ts` + `estimates.spec.ts` | **20 passed** (2.8 min) |
| `npm run demo:reset` | done at the end |

## Deviations and choices
- **C88 is words only,** as the review says ("Note only"). The late-fee job still drafts on a provider that is not connected. Sending, and every other draft-making action, now says which provider and what to do.
- **"Extend" is one click** (the client's default days), not a date picker. Fewer clicks; a member who needs a specific day can withdraw the estimate and make a copy. The notice says the new day.
- **An estimate copy leaves out the split plan and the coupon,** as an invoice copy does. The member sets them again in Change.
- **C91 race:** the editor shows "changed meanwhile" even though the draft row was saved (without a coupon) a moment earlier by this same save. The other tab's send wins, which is correct; the member reloads.
- **The sticky total is aria-hidden** (it duplicates the announced total). It shows below `lg`, including tablets, where the totals column also sits under the form.

## Concerns
1. **C101 is not built** (reason above). It goes to the next engine SQL change.
2. **Unit:** one load failure in `what-if.test.ts` in the full run (passes alone 19/19; not touched).
3. **`.next/dev/types` was stale** from another branch's dev server, so typecheck failed until it was removed. Any lane that switches branches in this folder will hit this again.
4. **The C89 sticky bar** is checked only at 390 px in one e2e test. It was not reviewed on screenshots (no mock round for a two-line change).
5. **Migration order:** `20261016151735_invoice_carries.sql` sits after lane 1's 20261016132753. Re-stamp it after feat's newest at the cherry-pick if lane 1 adds a later one. It re-creates no function.

## Release notes
- Apply migration `20261016151735_invoice_carries` (index `invoices_estimate_open_idx`; function `public.coupon_uses`). There is no pack change, no seed:packs and no new environment value.
- Members can now copy any estimate and extend an open one from its ⋮ menu.

## Final message
Status: DONE_WITH_CONCERNS. Commits 54b4e3a0, 75986af6, 10c1fac0, 496a16ee, 335ec29e.
Tests: pgTAP 6170/129; unit 5375/5376 (1 load failure in what-if.test.ts, passes alone 19/19); integration 713/71; typecheck clean; lint 0 errors; e2e invoices+payments+estimates 20/20; demo:reset done.

## Fix round 1 (task-92-5-review.md: I-1, I-2, M-1 to M-6; Ruling EN250 for M-5)

**Status: DONE_WITH_CONCERNS.** Every finding is fixed, and each has a test. The commits are one per group, on feat/lane2i, in lane 2.
- Files were staged by path only. Nothing under `.superpowers/` or `.claude/`, and neither `supabase/config.toml` nor `tests/unit/scripts/demo-safety.test.ts`, was staged.
- Nothing was pushed, and the lane-1 checkout and stack were not touched.
- No migration was added and no function was re-created.

| Hash | Subject |
|---|---|
| 3c3f75c3 | fix(payments): a coupon use is freed only when the invoice went without that coupon; a failed check of a lost answer is said in words (I-1, I-2, M-4) |
| bb52e45f | fix(payments): a send claims the draft and works from the row it claimed, Manual too; only the coupon that goes out keeps a use (M-5, EN250) |
| b5d53088 | fix(payments): the not-connected words say an owner or admin can fix it; the funding-Stripe and not-built words are tested (M-2, M-3) |
| d0f2fd88 | test(payments): an estimate swept or answered while it is being extended keeps its day (M-1) |
| 6149fabd | fix(payments): the invoice editor's scroll padding keeps a focused field clear of the pinned total on a phone (M-6) |
| 33310e1e | test(payments): the repeat test waits for the editor's options before choosing Repeat (C99, found in this gate) |

**Cherry-pick note:** 3c3f75c3 alone fails typecheck. Its test helper `oneLine` was typed `as const`; bb52e45f types it as `InvoiceDraftInput`. Cherry-pick the six together.

### What changed
- **I-1** (`saveInvoiceDraft`, the zero-row branch): the invoice's `coupon_id` is read first (service role), and the use is deleted only when it is not this coupon. The review's probe is now a test: "a lost answer while another tab puts the same coupon on and sends the draft keeps that coupon's one use". It expects the invoice open with KEEP5 at $295.00, and KEEP5 keeps 1 use.
- **I-2:** new test "a draft another tab started at the provider while its coupon is being used keeps no coupon, and the use is freed". The proxy sets `provider_tried_at = now()` and leaves the status draft. Mutation check: with `.is("provider_tried_at", null)` removed from the coupon update, the test fails; restored.
- **M-4:** after a lost answer, the check for the use is now read through the member's session. If that read itself errors, the member reads "Could not put the coupon on the invoice. Please try again."; the coupon is no longer dropped silently. Saving again finds the use and keeps it. Test: "a lost answer whose check also fails is said in words; saving again puts the coupon on, used once".
- **M-5 (EN250):**
  - `sendInvoice` now calls a new `claimDraft` before anything is worked out for a draft not yet at a provider.
    - The claim is one guarded update (`status = 'draft'`, `provider_tried_at is null`). It sets `provider` and `provider_tried_at` and returns the row with `.select(INVOICE_COLUMNS)`.
    - Everything after it uses that row: the plan words, the message and its amount, `makeInstallments`, `hostInvoice` and `keepRepeat`.
    - Manual drafts are claimed the same way. A draft already tried (a send cut off before) cannot be saved any more, so it is used as read.
  - Right after the claim, every `coupon_redemptions` row of the invoice whose coupon is not the claimed row's `coupon_id` is deleted (all of them when it has no coupon).
  - **Release:** while nothing has reached a provider, a refusal lets the claim go. "Nothing reached a provider" means: for Manual, until the message may have gone or its installments were made; for Stripe, until `hostInvoice` is called. A refusal is a message-rule problem, a plan or date refusal, a failed link, or a refused send. The release (`provider_tried_at` back to null, guarded on the claim's own time) means a refused Manual send leaves the draft changeable, as before.
  - **`hostInvoice` (send.ts):** its own claim now returns `SEND_COLUMNS`, and the provider gets the claimed row's amount, description, due date and items. This covers every caller: installments, the accepted estimate's invoice and the engine's repeating send.
  - **New words** while a Manual draft is claimed: "This invoice is being sent, so it cannot be changed. Send it again to finish it." (`triedWords`, in editInvoice and saveInvoiceDraft).
  - Tests (`invoices-run.test.ts`):
    - a save between the read and the claim on Stripe: Stripe's `amount_due`, the email and the row all say $999.00;
    - the same on Manual: the email says $999.00. A refused send (contact with no email) leaves `provider_tried_at` null, and `editInvoice` still works;
    - two coupons recorded on one draft, then a send: exactly one use, the coupon on the invoice.
  - The first two failed before the change (Stripe got 125000; the email had the old amount). The two-coupon test failed with two uses.
- **M-1:** test "an estimate swept to expired while it is being extended keeps its day". A session proxy runs the sweep's update when the extend reads `payment_settings`, which is between its read and its write. Mutation check: with `.eq("status", "open")` removed, it fails; restored.
- **M-2:** test "a funding client's Stripe default and a provider not built yet are each said in their own words".
  - Stripe is set as the default first, then the client moves to funding. CR035 forbids moving back, so the Square case uses a second client.
  - Both failed on the old words before M-3.
- **M-3:** every `notConnected` string, and NOT_CONNECTED (in payments.ts and send.ts), now says "An owner or admin can …". `claimProblems` returns `[]` for all six new or changed strings (checked with a temporary tsx script, removed afterwards).
- **M-6:** the editor dialog has `max-lg:[scroll-padding-bottom:4.5rem]`. Test (invoices.spec, coupon test, 390 px): the Title field is scrolled so its bottom is 10 px above the dialog's bottom, under the bar; then it takes focus, and its bottom must be at or above the bar's top.
  - Without the class: 834 > 791, fails. With it: passes.
  - The review's suggested field ("Terms and notes") sits inside a closed `<details>`, so the test uses Title.
- **C99 (gate finding, 92-12's row):** the repeat e2e timed out on "First due date" in this gate, in full runs and alone.
  - The click on Repeat did not take while the editor's options were still loading (the radio stayed "one" right after the click). This machine was under load from lane 1's merge at the time.
  - The test now waits for the Title field (it comes with the options) before choosing Repeat. invoices.spec then passed 8/8, and the three specs 20/20.

### Gate (lane-2 stack; unit and e2e never together)
| Step | Result |
|---|---|
| integration (`npm run test:int`, NODE_OPTIONS=--max-old-space-size=4096) | **71 files, 721 tests, all passed** (1198 s) |
| unit: `tests/unit/actions` + `tests/unit/payments` | **42 files, 800 tests, all passed** |
| typecheck | clean, exit 0 |
| lint | 0 errors; the same 2 warnings in untracked `.superpowers` mock files |
| `demo:reset`, then e2e invoices + payments + estimates | first run **19/20**: the repeat test (C99, above). After 33310e1e: invoices.spec alone 8/8, then the three specs again **20/20** (2.9 min) |
| `npm run demo:reset` | done at the end |

### Concerns (fix round 1)
1. **No claim on two Manual paths.** The engine's repeating send (`sendIssuedInvoice`) builds its email from its own first read. Stripe's amount now comes from the claimed row, but a Manual repeating invoice is not claimed there. "Mark as sent" (`markInvoiceSent`) has no claim either. A save in that short window could make the email or the made rule differ from the row.
2. **M-4's failure leaves an orphan draft risk.** The new draft is saved (without the coupon), but the editor shows the error and never learns the draft's id. A second Save then makes another draft. This is the same as the existing update-error path.
3. **A Manual send cut off mid-way leaves the draft claimed.** It can be sent again but not changed or marked as sent; an owner or admin can remove it.
4. **C99's cause in the editor was not traced to its root.** The Repeat click did not register while the options loaded, probably because the layout shifts when they arrive. The test now waits; a person clicking that fast under a slow load may need a second click.

## Fix round 2 (re-review 1: R-4 and R-1; R-2, R-3 and R-5 carried as ruled)

**Status: DONE.** Both items are fixed and tested, on feat/lane2i in lane 2.
- Files were staged by path only. Nothing under `.superpowers/` or `.claude/`, and neither `supabase/config.toml` nor `tests/unit/scripts/demo-safety.test.ts`, was staged.
- Nothing was pushed, and the lane-1 checkout and stack were not touched.
- The carried items were not touched: the first-read paths, the Mark-as-sent words (C134), and the Repeat click (C99).

| Hash | Subject |
|---|---|
| baa54628 | fix(payments): a failed coupon check leaves the coupon off on the same draft again, so Save again changes that draft (R-4) |
| 3235776e | test(payments): two sends of one draft at once: the second finds it claimed or marked as sent and sends nothing (R-1) |

### What changed
- **R-4 (concern 2):** the M-4 throw is undone.
  - When the check after a lost `coupon_redeem` answer fails, the error code is logged and `used` stays false. The draft is returned with its id and `couponDropped: true`, which is the earlier "coupon left off" result. The editor keeps `savedId`, so Save again changes that same draft.
  - That save finds the held use and puts the coupon on.
  - A use the draft does not carry is still freed at send by `claimDraft` (bb52e45f).
  - Test (`invoice-money.test.ts`, rewritten from the M-4 test): "a lost answer whose check also fails leaves the coupon off on the same draft; saving it again puts the coupon on, used once".
    - It uses a one-use coupon. The first save returns `{ total 30000, couponDropped: true }`, and the second save goes through the **returned id**.
    - It then checks that the client has exactly one invoice, carrying the coupon, and that the coupon's only use is on that invoice (none on an orphan).
    - Before the fix it failed (`ok: false`).
- **R-1:** new test in `invoices-run.test.ts`, "two sends of one draft at once: the second finds it claimed (or marked as sent) and sends nothing". It covers two Manual drafts. A session proxy runs another tab's work between the send's read and its claim:
  - (a) another send's claim (`provider_tried_at = now()`): this send answers "This invoice changed meanwhile…", and the row keeps the other send's claim;
  - (b) another tab's Mark as sent (status open, `sent_at`, no try): the same answer.
  - Neither case sends any email.
  - Mutation checks: with `.is("provider_tried_at", null)` removed from the claim, the test fails; with `.eq("status", "draft")` removed, it also fails. Both were restored, and `git status` was clean afterwards.

### Gate (lane-2 stack 563xx; unit and e2e never together)
| Step | Result |
|---|---|
| integration (`npm run test:int`, NODE_OPTIONS=--max-old-space-size=4096) | **71 files, 722 tests, all passed** (966 s) |
| unit: `tests/unit/actions` + `tests/unit/payments` | **42 files, 800 tests, all passed** |
| typecheck | clean, exit 0 |
| lint | 0 errors; the same 2 warnings in untracked `.superpowers` mock files |
| `demo:reset`, then e2e invoices + payments + estimates | **20 passed** (2.3 min) |
| `npm run demo:reset` | done at the end |

### Concerns
None new. The carried items stay as ruled: R-2 (`hostInvoice`'s claimed row is untested), R-3 (stray uses are freed before a refusal can let the claim go) and R-5, with concern 1, go to C134; the Repeat click goes to C99.
