# Merge 87+88 (Ruling EN221): signing hand-off, bulk send and written documents onto feat/automation-engine

**Status: DONE_WITH_CONCERNS** (the merge itself is clean; the concerns are two flaky tests that already existed and are not in the merged code)

I did the merge in the main checkout, on branch feat/automation-engine, starting from **d3bef3dd**. I cherry-picked only the 17 listed commits, in order and without `-x`. After them comes one commit that only renames migrations.

- I staged files by path and staged nothing under .superpowers/.
- I did not touch the lane-2 worktree or its ports, and I pushed nothing.
- Lane 2's 94a–94d copies and its 94e commit (1c01aad3) were not taken.
- While I worked, the controller added its own `chore(sdd)` ledger commits on top: 230b9ef7, 8ea3d384, b2c018dc, 8d38a270 and 8544ae66. They are not part of this merge.

## Commits (on d3bef3dd)

| New | From | Task | Subject (short) |
|---|---|---|---|
| a8e20b38 | 0c8412da | 87 | feat(db): signing hand-off and bulk send. **Conflict in rls.test.sql, resolved** |
| 56065a6a | 68b0a17f | 87 | feat(signing): "Someone else should sign this", Replace signer |
| f1b63f7b | 43f5d482 | 87 | feat(signing): Send to many and its progress page |
| 331519cf | 0e24dc2c | 87 | fix(signing): a hand-off's name is a person's name |
| 034f3fbc | 8a1bf080 | 87 | test(engine): the tick's cross-client calls include the bulk claim |
| c7942caa | f2875773 | 87 | test(signing): the hand-off pages at 1440 |
| 03c34bef | 1a20101c | 87 | fix(db): fix round 1 (C1, I1, Minors) |
| cdb61559 | 71b77912 | 87 | fix(signing): fix round 1 (C1, I2, Minors) |
| 7e938dfc | 0cf9c6dc | 88 | feat(db): written template content |
| c66dd1b2 | 9512a49c | 88 | feat(signing): written document to a Letter PDF; photos to one PDF |
| 23c1e37c | 6eaebdf4 | 88 | feat(signing): "Write it here" and "Or photos or scans of the pages" |
| 7299362e | 2efb622c | 88 | style(signing): lint |
| 4f32ce8f | a0dc93cf | 88 | test(db): access checks for the written content table |
| 4cebbeb8 | f79672e9 | 88 | fix(db): fix round 1 (I3, Minor 5) |
| 6bae0768 | e76b4359 | 88 | fix(signing): fix round 1 (I2, I3, I4, Minors) |
| 1beaa02f | 8c792a39 | 88 | fix(signing): fix round 1 (I1, Minors) |
| a84e2ab0 | 23132151 | 88 | fix(db): the written files table's updated_at and service-role grant |
| **9163f519** | new | — | chore(db): Task 87's migrations re-stamped after lead source presets (`git mv` only) |

## Stamp map (commit 9163f519, renamed with `git mv`, content unchanged, order kept)

Before this merge, the newest migration on feat was `20261015033708_lead_source_presets.sql` (Task 45).

| Old | New |
|---|---|
| 20261015013544_signing_handoff.sql | 20261015033710_signing_handoff.sql |
| 20261015013939_signing_bulk.sql | 20261015033711_signing_bulk.sql |
| 20261015025327_signing_handoff_fixes.sql | 20261015033712_signing_handoff_fixes.sql |

Task 88's three migrations keep their stamps, as the brief says: `20261015034558_signing_written`, `20261015042924_signing_written_fixes` and `20261015044041_signing_written_files_shape`.

The `db reset` log shows the migrations applied in this order: … 010912 → 033708 → **033710 → 033711 → 033712 → 034558 → 042924 → 044041**.

**Where the old stamps still appear:** I ran `git grep` over the whole tree, leaving out .superpowers/. The old stamps appear only in two SQL comments in 033712: line 392 ("As in 20261015013544_signing_handoff.sql…") and line 429 ("As in 20261015013939_signing_bulk.sql…"). I left them as they are, because a committed migration's content must not be edited. No code, test or script names the old files.

## Newest bodies (brief step 2)

Since the merge base 714f008e, feat added these migrations:
- `ai_usage`, `ai_status` and `ai_plan_tier`. They create or replace only `ai_usage_add`, `ai_step_facts` and `ai_status`, add the `ai_usage` table and alter `messaging_settings`.
- the three 94d migrations (010910–010912). Their content is the same as lane 2's.
- `lead_source_presets` (033708). It drops and re-creates `webhook_endpoint_create` and `webhook_delivery`.

The six 87/88 migrations do the following:
- create or replace only `signing_*` functions, plus `private.reject_sensitive_lines`, `private.signing_held`, `private.signing_partner_document` and `private.signing_hand_check`;
- add the tables `signing_bulk_sends`, `signing_bulk_items`, `signing_template_contents` and `signing_written_files`;
- alter only `signing_events` (its kind check) and `signing_templates` (a version column).

No object overlaps between the two sides, so no new migration was needed.

## Conflicts and resolutions (both sides kept)

- **`supabase/tests/rls.test.sql`** (at 0c8412da): the conflict was in the list of read-only tables. Feat's `'ai_usage'` from Task 33 is kept, and lane 2's `'signing_bulk_sends', 'signing_bulk_items'` are appended after `'payouts'`.
- **Merged by git without conflict:** schema/access tests, engine tick claims, catalog and `database.types.ts`.
- **Check:** for each of the 76 files lane 2 changed (`11751e8a..23132151`), I compared the +/- lines of feat's `d3bef3dd..9163f519`, with renamed migrations mapped to their new names. All 76 are identical by md5, including the one that conflicted.
- **Conflict markers:** none.

## Packs and environment

There is no pack, seed, package or environment change in 87 or 88. After the reset, `seed:packs` seeded 13 packs.

## gen:types

I ran `gen:types` twice: after the reset and seed, and again after the build. Both times `git diff --ignore-cr-at-eol` was empty, meaning only line endings changed. Nothing was committed and the file was restored.

## Gate (lane-1 stack 553xx, NODE_OPTIONS=--max-old-space-size=4096; unit and e2e never run at the same time)

| Check | Result |
|---|---|
| `npx supabase db reset`, then `seed:packs`, then `demo:seed` | OK |
| test:db, run 1 | 113 files, 5577 tests: **1 failure**, `partner_referrals.test.sql` #56 (see concern 1). That file alone then passed 3 times out of 3. |
| test:db, run 2 | **113 files, 5577 tests, PASS** |
| unit (`vitest run`) | **216 files, 5121 tests, all passed** |
| integration | **62 files, 568 tests, all passed** (494 s) |
| typecheck | clean |
| lint | 0 errors. 1 warning, in the controller's untracked `.superpowers/.../design/mock-src/partners.mjs` (unused `CSS`), the same as in Merge 94d. This is not app code. |
| build | OK |
| gen:types | no diff (line endings only) |
| e2e run 1 (after `demo:reset`): connections, design, navigation, partners, signing, signing-fields, signing-handoff, signing-signer, signing-signers, signing-write, workflows (140 tests) | **125 passed, 1 failed, 14 did not run** (11.3 min). Every non-workflows spec passed, 91 tests. The failure was the workflows folder keyboard test (`workflows.spec.ts:1454`): "Move to…" was not focused after End. The spec is `describe.serial`, so the remaining 14 workflows tests were skipped. |
| e2e run 2: workflows, design, navigation | 76 passed, 1 failed (`workflows.spec.ts:1123`, the 375 px step sheet: a dialog was still open; this test passed in run 1), 21 did not run |
| e2e run 3: workflows alone (after `demo:reset`) | **49/49 passed** (5.2 min) |
| e2e run 4: design and navigation | **49/49 passed** (2.6 min) |
| `npm run demo:reset` | done at the end |

The merge changes no workflows file: `git diff --name-only d3bef3dd..HEAD` has no workflow, menu or folder path.

## Concerns

1. **Flaky pgTAP test, existing before this merge (Task 94b):** `partner_referrals.test.sql` #56, "the partner's list never carries the deal value". It checks that the list's text does not match `value|fee|rate|amount`. The list includes the partner's random `ref_code` (`[a-z0-9]{16}`), so a code that happens to contain "fee", "rate" and so on fails the test. This merge does not cause it. **Fix for later (Task 92):** leave `ref_code` out before matching, or seed a fixed ref_code.
2. **Flaky workflows e2e under load:** the folder keyboard test (Task 97, which the Task 87 report also lists as a one-off) and the 375 px step-sheet test each failed once, in different runs. The whole spec passed 49/49 alone. Lane 2 was running Task 94e on the same machine at the same time.
3. **Release order for staging:**
   - After 033708, push 033710, then 033711, then 033712, then 034558, then 042924, then 044041.
   - The 87 reports name the old stamps (013544, 013939, 025327), so use the new names.
   - No pack, environment variable or cron change is needed; the engine tick runs bulk sends.
4. **Stale comments:** two SQL comments in 033712 still name the old stamps. They have no effect on how the migrations run.
5. **Carried from the 87 and 88 reports:**
   - An earlier person's events stay on the same signer row; a reader must look at the latest `handed_off` event.
   - `handOffAllowed` in TypeScript mirrors `private.signing_partner_document`; both must change together.
   - The executor does not re-check the template's file hash per item; it is checked once at send, and SG004 catches a change at signing.
   - `execCommand` is deprecated.
   - Characters outside Windows-1252 print as "?".
   - Superseded written versions stay in the vault.
   - The lawyer packet adds questions on hand-off attribution.

## Final message

Status: DONE_WITH_CONCERNS

Commits on feat/automation-engine (from d3bef3dd):
- a8e20b38 … a84e2ab0 are lane 2's 17 commits for Tasks 87 and 88, in order (0c8412da … 23132151).
- 9163f519 renames Task 87's migrations with `git mv`, content unchanged: 013544 becomes 033710, 013939 becomes 033711, and 025327 becomes 033712. Task 88's 034558, 042924 and 044041 keep their stamps.
- No new migration was needed, because no object overlaps with feat's Task 33, 94d or 45 changes.
- gen:types gave line endings only, so nothing was committed.

Conflict: rls.test.sql only. Feat's ai_usage and lane 2's signing_bulk tables were both kept. All 76 files match lane 2's own diff hunk for hunk.

Tests:

| Check | Result |
|---|---|
| test:db | 5577 tests in 113 files, PASS on the second run (the first run had 1 failure, the flaky partner_referrals #56) |
| unit | 5121 tests in 216 files |
| integration | 568 tests in 62 files |
| typecheck and build | clean |
| lint | 0 errors (1 warning, in the controller's untracked mock) |
| e2e, all signing specs plus partners and connections | 91/91 |
| e2e, workflows | 49/49 when run alone, after one flaky failure in each of two combined runs |
| e2e, design and navigation | 49/49 |
| demo:reset | done |

Concerns:
- partner_referrals #56 can fail when the random ref_code contains "fee" or "rate" (it predates this merge; for Task 92).
- The workflows e2e is flaky under load from lane 2.
- Staging must push 033710–033712, then 034558, 042924 and 044041, after 033708, using the new names.
- SQL comments in 033712 still name the old stamps.

Not pushed.
