# Merge 34b+35 (Ruling EN223): invoice money, deposits, installments and recurring invoices onto feat/automation-engine

**Status: DONE_WITH_CONCERNS.** The merge is clean and every gate step is green. The concerns are below. The main one: the first full e2e run found 2 stale expectations that are not caused by the cherry-picks themselves, and 1 flaky test. I fixed the 2 stale expectations in one test-only commit.

I did the merge in the main checkout, on branch feat/automation-engine, starting from **b8a81c24**.
- I cherry-picked only the 16 listed commits, in order and without `-x`. Then I added one commit that only renames migrations, and one commit that only changes e2e expectations.
- I staged files by path. I staged nothing under .superpowers/ or .claude/.
- I did not touch the lane-2 worktree or its ports, and I pushed nothing.
- I did not take Task 36 (7c0471f7) or anything after it.

## Commits (on b8a81c24)

| New | From | Task | Subject (short) |
|---|---|---|---|
| a88687b5 | 40002416 | 34b | feat(db): invoice lines, discounts, coupons, taxes, late fees. **Conflicts in rls.test.sql and schema.test.sql, resolved** |
| 7a4c961b | a8370f10 | 34b | feat(payments): invoice lines, discounts, coupons, taxes, late fees |
| 317f4633 | 3a7df7b2 | 34b | feat(payments): invoice editor and money settings. **Conflict in the contact page, resolved** |
| 2133019f | cef07914 | 34b | test(payments): a fee line invoiced in another tool |
| fb1b468d | d6b834f9 | 34b | fix(db): fix round 1 (I-1, I-2, I-4, M-3) |
| 283e0af0 | e7f55cd2 | 34b | fix(payments): fix round 1. **Conflict in the contact page, resolved** |
| 03fed0be | f51337f8 | 35 | feat(payments): installments and repeating dates (part 1) |
| 1e52da38 | d80a58c2 | 35 | feat(db): installments, recurring invoices, send queue (part 2). **Conflicts in rls.test.sql and schema.test.sql, resolved** |
| a1d233b3 | ca7449aa | 35 | feat(payments): deposits, installments, recurring, reminders (part 3) |
| 6160f533 | a90f1fd6 | 35 | feat(payments): Split into payments and Repeat in the editor (part 4). **Conflict in the contact page, resolved** |
| 41c7d190 | 4bff521f | 35 | fix(payments): design round |
| 2abea73d | c18894aa | 35 | fix(payments): a repeating invoice the provider did not make yet is tried again |
| 4bd2551d | 8244ae37 | 35 | test(payments): pack version and gallery count after the pack bump |
| da262bbd | 3be2a0d5 | 35 | fix(db): fix round 1 (M-1, M-2) |
| 61656dc6 | e22dd615 | 35 | fix(payments): fix round 1 |
| 56356f58 | 1e349a35 | 35 | fix(payments): re-review N-1, N-2, N-3 |
| **458f2e13** | new | — | chore(db): Tasks 34b and 35's migrations re-stamped (`git mv` only) |
| **b1ccd5a3** | new | — | test(e2e): Scoring settings tab for staff (Task 71); HVAC and funding packs at v7 (Task 35) |

## Stamp map (commit 458f2e13: `git mv`, content unchanged, order kept)

Before this merge, the newest migration on feat was `20261015112606_connect_invite_revoke_in_flight.sql` (Task 69).

| Old | New |
|---|---|
| 20261015062201_invoice_money.sql | 20261015112610_invoice_money.sql |
| 20261015074739_invoice_money_fixes.sql | 20261015112611_invoice_money_fixes.sql |
| 20261015085339_payment_schedules.sql | 20261015112612_payment_schedules.sql |
| 20261015094342_invoice_view_plan_late_fee.sql | 20261015112613_invoice_view_plan_late_fee.sql |
| 20261015103454_payment_schedules_fixes.sql | 20261015112614_payment_schedules_fixes.sql |
| 20261015110549_invoice_void_after_installments.sql | 20261015112615_invoice_void_after_installments.sql |

The `db reset` log shows them applied in this order: … 112606 → **112610 → 112611 → 112612 → 112613 → 112614 → 112615**.

**Where the old stamps still appear:** I ran `git grep` over the whole tree, leaving out .superpowers/. The old stamps appear only in SQL comments inside the renamed migrations, for example "As in 20261015062201_invoice_money.sql…" and "newest body: 20261015085339". I left them as they are, because a committed migration's content must not be edited. No code, test or script names the old files.

## Newest bodies (brief step 2)

Since 1f66e239, feat added these migrations: `calendly_hook_key`, `lead_scoring`, `lead_scoring_rule_lock`, `connect_invites`, `connect_invites_fixes` and `connect_invite_revoke_in_flight`. They create, alter or drop only the following:
- the `connect_invite_*` functions, `apply_scoring` and `contacts_in_segment`;
- the tables `connect_invites`, `scoring_rules`, `contact_scores` and `score_events`, plus alters to `connections` and `oauth_states`.

The six lane-2 migrations touch only invoice, coupon, payment-settings, recurring and installment objects. These include `invoice_view`, `invoice_totals`, `fee_invoice`, `private.deal_fees_guard`, `invoices_money_guard`, `invoices_plan_guard`, `installments_sync`, `recurring_invoice_sweep`, `invoice_late_fees` and the send queue.

The only name both sides use is the `set_updated_at` trigger. Each side creates it on its own new tables, using the existing `private.set_updated_at()`, and neither side re-creates that function. Feat has not re-created `invoice_view` or `invoice_totals` since the base, which answers the 35 report's concern. No overlap, so I wrote no new migration.

## Conflicts and resolutions (both sides kept)

- **`supabase/tests/rls.test.sql`** (at 40002416 and d80a58c2): the conflict was in the list of read-only tables.
  - Feat's `'contact_scores', 'score_events', 'connect_invites'` are kept.
  - Lane 2's `'coupon_redemptions', 'recurring_invoices'` are appended after them.
  - Lane 2's `'coupons'` on the INSERT,SELECT,UPDATE line and its fixture inserts merged without conflict.
- **`supabase/tests/schema.test.sql`** (at 40002416 and d80a58c2):
  - The read-only list is now `…, 'contact_scores', 'score_events', 'connect_invites', 'coupons', 'coupon_redemptions', 'recurring_invoices'`.
  - The grant-matrix message text is merged the same way: "…signing_bulk_items, contact_scores, score_events, connect_invites, coupon_redemptions and recurring_invoices (written…" and "…notifications, payment_settings and coupons (members write only…".
- **`src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx`** (at 3a7df7b2, e7f55cd2 and a90f1fd6): lane 2 widened the invoices `select`, and feat (Task 71) added three score queries right after it. Each time I took lane 2's invoices line and kept feat's three score lines after it.
- **Merged by git without conflict:** `access.test.sql`, `database.types.ts`, `catalog.ts` and the packs.
- **Check:** for each of the 88 files lane 2 changed (`1f66e239..1e349a35`), I compared the +/- lines of feat's `b8a81c24..458f2e13`, with renamed migrations mapped to their new names.
  - 86 files are identical by md5, including the contact page.
  - The other 2 are rls.test.sql and schema.test.sql. They differ only by the kept feat entries listed above.
- **Conflict markers:** none.

## Packs

Feat changed no pack file since 1f66e239, so lane 2's versions stand and I added no extra bump.

| Pack | Version |
|---|---|
| appointment | 6 |
| b2b | 6 |
| consult | 6 |
| job-estimate | 7 |
| membership | 6 |
| visit | 6 |
| ai-agency | 9 |
| credit-repair | 6 |
| funding | 7 |
| hvac | 7 |
| law-firm | 6 |
| plumbing | 7 |
| roofing | 7 |

After the reset, `seed:packs` seeded 13 new packs.

## gen:types

I ran it after the build. `git diff` was empty, with and without `--ignore-cr-at-eol`. Nothing was committed and the file was restored.

## Gate (lane-1 stack 553xx, NODE_OPTIONS=--max-old-space-size=4096; unit and e2e never run at the same time)

| Check | Result |
|---|---|
| `npx supabase db reset`, then `seed:packs`, then `demo:seed` | OK (13 packs seeded) |
| test:db | **118 files, 5806 tests, PASS** (first run) |
| unit (`vitest run`) | **221 files, 5186 tests, all passed** |
| integration | **68 files, 615 tests, all passed** (666 s) |
| typecheck | clean |
| lint | 0 errors. 1 warning, in the controller's untracked `.superpowers/.../design/mock-src/partners.mjs` (unused `CSS`), the same as in Merges 94d and 87+88 |
| build | OK |
| gen:types | no diff |
| full e2e, run 1 (after `demo:reset`, 371 tests) | **344 passed, 3 failed, 24 did not run** (32.3 min). The 24 are the serial tests that follow the 3 failures. |
| e2e: agency-os and settings, after the fix b1ccd5a3 (after `demo:reset`) | **18/18 passed** |
| e2e: workflows alone (after `demo:reset`) | **49/49 passed** (6.4 min) |
| `npm run demo:reset` | done at the end |

The 3 failures in run 1:

1. **`agency-os.spec.ts:142`** expected 8 Settings links for staff and found 9. Feat's own Task 71 added the "Scoring" settings tab without updating this count, so it fails on feat before the merge too. Fixed in b1ccd5a3: the count is now 9.
2. **`settings.spec.ts:262`** expected `/packs/hvac/5` and the page was `/packs/hvac/7`.
   - Task 35's pack bumps moved HVAC from 5 to 7. Lane 2 did not run settings.spec.
   - Fixed in b1ccd5a3: the expected URL is now `/packs/hvac/7`.
   - The same test's later `goto("/packs/funding/6")` was also stale, because funding is now at 7 and only the newest version is seeded after a reset. It now goes to `/packs/funding/7`.
3. **`workflows.spec.ts:1123`**, the 375 px step sheet ("a dialog was still open"). This is the same flaky test as in Merge 87+88, and it passed in the workflows-alone re-run (49/49). The merge changes no workflows file.

## Concerns

1. **The extra test commit b1ccd5a3 is outside the listed commits.** It only updates the 3 stale expectations above (2 files, 3 lines), and the CRLF line endings are kept. Drop it if the controller prefers to fix them in a task.
2. **The workflows 375 px step-sheet e2e is still flaky** under full-suite load (Task 95/97 area). It passes alone.
3. **Release order for staging:**
   - After 20261015112606, push 112610, then 112611, 112612, 112613, 112614 and 112615.
   - The 34b and 35 reports name the old stamps (062201, 074739, 085339, 094342, 103454, 110549), so use the new names.
   - Run `npm run seed:packs`, because all 13 packs were bumped.
   - Two new cron jobs come with the migrations: `invoice-late-fees` (:09 each hour) and `recurring-invoices` (:11 each hour).
   - No new environment value is needed. The engine route sends the repeating invoices.
4. **Stale comments:** SQL comments in 112611–112615 still name the old stamps. They have no effect on how the migrations run.
5. **Carried from the 34b and 35 reports:**
   - A new late-fee policy applies to invoices that are already overdue.
   - Late fees are drafts, and the team is told about them.
   - The coupon race is tested only in pgTAP.
   - A Stripe refund of a snapshot payment is not matched (M6 is only partly closed).
   - Reminders cover only invoices sent while the workflow is on.
   - Repeating invoices go by email only.
   - The deal moves to won at the last installment.
   - deposit_on_won is only in the job-estimate packs.
   - The packs' chasers still use `{{invoice.pay_link}}`.
   - A law-firm trust-account question is parked for the lawyer packet.

## Final message

Status: DONE_WITH_CONCERNS

Commits on feat/automation-engine (from b8a81c24):
- a88687b5 … 56356f58 are lane 2's 16 commits for Tasks 34b and 35, in order (40002416 … 1e349a35).
- 458f2e13 renames the 6 migrations with `git mv`, content unchanged: 062201 becomes 112610, 074739 becomes 112611, 085339 becomes 112612, 094342 becomes 112613, 103454 becomes 112614, and 110549 becomes 112615.
- b1ccd5a3 fixes 3 stale e2e expectations: the Scoring tab count (feat's Task 71), and hvac/7 and funding/7 (Task 35's bump).

Other results:
- No new migration was needed: there is no object overlap with feat's Tasks 48, 71 and 69.
- gen:types gave no diff.

Conflicts, all resolved by keeping both sides:
- rls.test.sql and schema.test.sql: feat's scoring and connect_invites tables, plus lane 2's coupons, coupon_redemptions and recurring_invoices.
- The contact page: lane 2's invoices select, plus feat's score queries.
- 86 of the 88 files match lane 2's own diff hunk for hunk. The 2 that differ are the two test files, by the kept feat lines only.

Packs: lane 2's versions stand, because feat changed no pack. hvac, plumbing, roofing, job-estimate and funding are at 7, ai-agency at 9, and the rest at 6. 13 packs were seeded.

Tests:

| Check | Result |
|---|---|
| test:db | 5806 tests in 118 files, PASS |
| unit | 5186 tests in 221 files |
| integration | 615 tests in 68 files |
| typecheck and build | clean |
| lint | 0 errors (1 warning, in the controller's untracked mock) |
| gen:types | no diff |
| full e2e, run 1 | 344 passed, 3 failed, 24 did not run |
| e2e re-runs after the fix | agency-os and settings 18/18, workflows alone 49/49 |
| demo:reset | done |

Concerns:
- b1ccd5a3 is an extra test-only commit.
- The workflows 375 px sheet test is still flaky under load.
- Staging must push 112610–112615 after 112606, using the new names, and must run seed:packs. Two new cron jobs arrive: invoice-late-fees and recurring-invoices.
- SQL comments still name the old stamps.

Not pushed.
