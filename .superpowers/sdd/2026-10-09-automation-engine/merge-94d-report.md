# Merge 94d (Ruling EN219): partner commissions onto feat/automation-engine

**Status: DONE**

I did the merge in the main checkout on branch feat/automation-engine, starting from **a8a07c2e**. `git log --oneline 714f008e..feat/lane2d` lists nine commits. I cherry-picked only the six 94d commits, in order and without `-x`. The three Task 87 commits (0c8412da, 68b0a17f, 43f5d482) stay in lane 2. After the six commits comes one commit that renames the migrations. I staged files by path only, staged nothing under .superpowers/, did not touch the lane-2 worktree, and pushed nothing.

## Commits (on a8a07c2e)

| New | From | Subject (short) |
|---|---|---|
| fac552a0 | 526e07f3 | feat(db): partner commissions and payouts (94d). **Conflict in rls.test.sql and schema.test.sql, resolved** |
| aa0de0e5 | 037520d5 | feat(engine): "Partner commission earned" trigger (94d) |
| 08f151b7 | a80d237a | feat(engine): staff Commissions page, the partner's Commission card and Earnings page (94d). **Conflict in tests/e2e/users.ts, resolved** |
| be5c6ffd | d069cafd | fix(db): void a payout, catch-up line, adjustment, cancel reason (94d fix 1, EN215) |
| 1e327be4 | c4964013 | fix(engine): the same changes in the UI, and the owed total (94d fix 1, EN215) |
| 1f4f1714 | 11751e8a | fix(db): voiding a payout settles a line whose fee was voided (94d fix 2: R1, n1) |
| **2002224a** | new | chore(db): partner commissions migrations re-stamped after AI plan tier (git mv only) |

## Stamp map (commit 2002224a, renamed with `git mv`, content unchanged, order kept)

Before this merge, the newest migration on feat was `20261015010906_ai_plan_tier.sql`.

| Old | New |
|---|---|
| 20261014233331_partner_commissions.sql | 20261015010910_partner_commissions.sql |
| 20261015002441_partner_commissions_fixes.sql | 20261015010911_partner_commissions_fixes.sql |
| 20261015010438_partner_payout_void_fee.sql | 20261015010912_partner_payout_void_fee.sql |

The `db reset` log shows the migrations applied in this order: … 215625 → 232947 → 234021 → 010906 → **010910 → 010911 → 010912**.

**Where the old stamps still appear:**
- **Source code:** I ran `git grep` over the whole tree, leaving out .superpowers/. The old stamps appear only in SQL comments:
  - in 010911, lines 1, 68, 117 and 245 ("As in 20261014233331…");
  - in 010912, lines 1, 2 and 9 ("…20261015002441…").

  I left these as they are, because a committed migration's content must not be edited. No code, test or script names the old files.

## Newest bodies (brief step 2)

Since 714f008e, feat added three migrations:
- 232947 `ai_usage`
- 234021 `ai_status`
- 010906 `ai_plan_tier`

Between them they create or replace only `public.ai_usage_add`, `public.ai_step_facts` and `public.ai_status`. They also add the `ai_usage` table and change `messaging_settings`.

The 94d migrations do the following:
- create the `commission_*`, `payout_*` and `partner_earnings_read` functions, plus `private.commission_amount`, `private.commission_from_fee` and `private.partner_on_file`;
- re-create `public.partner_session_read`;
- add tables `commission_rules`, `commission_lines` and `payouts`;
- add the `commission_from_fee` trigger on `deal_fees`.

Feat did not change any of these after 714f008e, and 94d does not touch any `ai_*` object or `messaging_settings`. So no new migration was needed.

## Conflicts and resolutions (both sides kept)

- **`supabase/tests/rls.test.sql`** and **`supabase/tests/schema.test.sql`** (at 526e07f3): the conflict was in the list of read-only tables.
  - Feat's `'ai_usage'` from Task 33 is kept.
  - Lane 2's `'commission_rules', 'commission_lines', 'payouts'` are appended after `'referrals'`.
- **`tests/e2e/users.ts`** (at a80d237a): both helpers were appended at the same place in the file.
  - Feat's Task 33 helpers `setAiAddon`, `workflowIdByKey` and `seedReviewRun` are kept.
  - Lane 2's `seedPaidReferralFee` follows them.
  - `randomUUID` was already imported.
- **Merged by git without conflict:**
  - `database.types.ts`
  - `catalog.ts`
  - `trigger-picker.ts`
  - `workflow-icons.tsx`
  - `actions/common.ts`
  - `audit/labels.ts`
  - `access.test.sql`
  - `sensitive_guard.test.sql`
  - `partner_portal.test.sql`
  - the gallery, registry and trigger-picker unit tests
- **Check:** for each of the 42 changed files, the +/- lines of `a8a07c2e..HEAD` are identical (by md5) to lane 2's own `714f008e..11751e8a` diff. Renamed migrations were compared against their old paths. This includes the three files that conflicted.
- **Conflict markers:** none.

## Packs

There is no pack change in 94d (no template for the new trigger). After the reset, `seed:packs` seeded 13 packs.

## gen:types

I ran `gen:types` twice: after the reset and seed, and again after the build. Both times `git diff --ignore-cr-at-eol` was empty, meaning only line endings changed. Nothing was committed and the file was restored.

## Gate (lane-1 stack 553xx, NODE_OPTIONS=--max-old-space-size=4096; unit and e2e never run at the same time)

| Check | Result |
|---|---|
| `npx supabase db reset`, then `seed:packs`, then `demo:seed` | OK |
| test:db | **108 files, 5420 tests, PASS** |
| unit | **212 files, 5075 tests, all passed** |
| integration | **57 files, 541 tests, all passed** (569 s) |
| typecheck | clean |
| lint | 0 errors. 1 warning, in the controller's untracked `.superpowers/.../design/mock-src/partners.mjs` (unused `CSS`). This is not app code. |
| build | OK (port 3100 was free) |
| gen:types | no diff (line endings only) |
| e2e (after a `demo:reset`): partners, signing, signing-fields, signing-signer, signing-signers, workflows, design, navigation, ai-steps | **125/125 passed** (12.6 min), no retries |
| `npm run demo:reset` | done at the end |

The tree is clean apart from the controller's two uncommitted ledger files (`partner-portal-spec.md` and `task-94d-fix-1-report.md`), which I did not touch.

## Concerns

1. **Release order for staging:** push 010910, then 010911, then 010912, after 010906. The 94d reports name the old stamps (233331, 002441, 010438), so use the new names.
   - No pack or environment change is needed.
   - Owners set the program rate on Commissions; until then, no commission lines are made.
   - **Release note m5:** if the fee trigger fails during an invoice payment, that fee stays "invoiced". The payment itself stands, and the server logs a warning.
2. **Stale comments:** SQL comments in 010911 and 010912 still name the old stamps (listed above). They have no effect on how the migrations run.
3. **Carried from 94d:**
   - n2, m6, m7 and m8 go to Task 92.
   - The 1099 threshold and form rules go to the lawyer and accountant packet.
4. **Lane 2:** Task 87 (0c8412da, 68b0a17f, 43f5d482) is built on the old 94d hashes and stamps. When it merges, it should rebuild on feat at **2002224a**. Any Task 87 migration must be stamped after 20261015010912.

## Final message

Status: DONE

Commits on feat/automation-engine (from a8a07c2e):
- fac552a0, aa0de0e5, 08f151b7, be5c6ffd, 1e327be4 and 1f4f1714 are lane 2's 526e07f3…11751e8a, in order. The Task 87 commits stay in lane 2.
- 2002224a renames the three 94d migrations with `git mv`, content unchanged: 233331 becomes 010910, 002441 becomes 010911, and 010438 becomes 010912. They now come after 010906.
- No new migration was needed, because feat's changes since 714f008e touch only `ai_*` objects and `messaging_settings`.
- gen:types gave line endings only, so nothing was committed.

Conflicts: rls.test.sql and schema.test.sql (feat's ai_usage plus lane 2's commission tables) and e2e/users.ts (Task 33's helpers plus seedPaidReferralFee). Both sides were kept each time. For all 42 files, the hunks are identical to lane 2's 94d diff.

Tests:

| Check | Result |
|---|---|
| test:db | 5420 tests in 108 files, PASS |
| unit | 5075 tests in 212 files |
| integration | 541 tests in 57 files |
| typecheck and build | clean |
| lint | 0 errors (1 warning, in the controller's untracked mock) |
| e2e: partners, signing ×4, workflows, design, navigation, ai-steps | 125/125 |
| demo:reset | done |

Concerns:
- Staging must push 010910, then 010911, then 010912, after 010906, using the new names.
- Release note m5 applies.
- SQL comments in 010911 and 010912 still name the old stamps; I left them unedited.
- n2, m6, m7 and m8 go to Task 92; the 1099 rules go to the lawyer and accountant packet.
- Lane 2's Task 87 should rebuild on 2002224a, with its migrations stamped after 010912.

Not pushed.
