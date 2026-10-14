# Merge 94 (Ruling EN214): partner portal (94a, 94b, 94c) onto feat/automation-engine

**Status: DONE**

The merge was done in the main checkout on branch feat/automation-engine, starting from **79832559**. I cherry-picked the 15 commits in `1843235b..feat/lane2c` in order, without `-x`, so each commit keeps its message and its single trailer. After them comes one re-stamp commit. Files were staged by path only, nothing under .superpowers/ was staged, and nothing was pushed.

## Commits (on 79832559)

| New | From | Subject (short) |
|---|---|---|
| 171aa12d | 6df51717 | feat(db): partner portal programs, partners, sign-in links and sessions (94a). Conflict in schema.test.sql, resolved |
| bfa5643b | fae88dc1 | feat(engine): partner portal sign-in, home, staff Partners (94a) |
| 05c38553 | dd8179a6 | fix(engine): pause focus/Escape, sign-in ends older session (94a M4, M5) |
| 4adb053a | 27e7d3ff | feat(db): partner referrals, consent, status words (94b). Conflict in schema.test.sql, resolved |
| d419280b | 6d9df65c | feat(engine): "Partner referral received" trigger and funding template (94b) |
| 9e4e20d4 | 9ece318e | feat(engine): refer form, referral link, confirmation, My referrals, claims (94b) |
| 04d5bfa3 | e6baf82a | fix(engine): referral rows on a phone (94b design) |
| 18b1cf6b | 1a241bf6 | fix(db): double opt-in, opt-outs kept, owner alerts (94b I1–I3, EN209, EN210) |
| 4b658313 | 5007352f | fix(engine): owner confirms by email, named claim buttons, copy (94b I2, I3, minors) |
| bb6c2419 | 7929cddf | feat(db): partner agreement and W-9 (94c) |
| 917a098b | cdb033c4 | fix(db): partner document refusals use PD codes (94c) |
| 47ad6fef | b03dd1ec | feat(engine): agreement and W-9 screens, staff Documents card (94c) |
| aa1bad52 | 646ca996 | fix(db): PD codes in six functions, I2, Earns commission (94c fix 1: EN211, EN212, EN212b) |
| 1c53ce9c | 52624b75 | fix(engine): Earns commission UI, portal links on a phone (94c fix 1) |
| 8d92e72e | c391bb0a | fix(engine): agreement template by commission, re-send after change (94c fix 2: R1, R2) |
| **a7192330** | new | chore(db): partner portal migrations re-stamped after workflow folders (git mv only) |

## Stamp map (a7192330, `git mv`, content unchanged, order kept)

Before this merge, the newest migration on feat was `20261014205808_workflow_folders.sql`.

| Old | New |
|---|---|
| 20261014173820_partner_portal.sql | 20261014205810_partner_portal.sql |
| 20261014185822_partner_sign_in_one_session.sql | 20261014205811_partner_sign_in_one_session.sql |
| 20261014190601_partner_referrals.sql | 20261014205812_partner_referrals.sql |
| 20261014203040_partner_referrals_review.sql | 20261014205813_partner_referrals_review.sql |
| 20261014210405_partner_documents.sql | unchanged |
| 20261014212145_partner_documents_codes.sql | unchanged |
| 20261014215625_partner_fix_round.sql | unchanged |

The `db reset` log shows the migrations applied in this order: 205808 → 205810 → 205811 → 205812 → 205813 → 210405 → 212145 → 215625.

**Where the old stamps still appear:**
- **Source code:** none. A `git grep` over the whole tree outside .superpowers/ found the old stamps only in SQL comments inside migrations:
  - 205811 line 2 and 205813 line 10;
  - 215625 lines 24, 49, 86, 117, 148 and 273 ("As in 20261014173820…" / "…203040…").
  These were left as they are, because a committed migration's content must not be edited.
- **Ledger:** the old stamps appear only in historical files: progress.md and the 94a/94b/94c reports, reviews and diffs. `design/partner-portal-spec.md` does not name them. The controller's uncommitted change to that file was not touched.
- **Staging release order:** use the new names.

## Newest bodies (brief step 2)

Since 1843235b, feat added only one migration: 205808. It creates three functions:
- `private.workflow_folders_check`
- `private.workflow_folders_from_labels`
- `public.workflow_folder_delete`

None of the lane-2 migrations creates or replaces any of these. Lane 2 only creates `partner_*` and `referral_*` functions and adds triggers on its own tables plus `referral_funded` on opportunities. Feat's 205808 does not touch opportunities. No new migration was needed.

## Conflicts and resolutions

- **`supabase/tests/schema.test.sql`** (with Task 97) conflicted twice: at 6df51717 and at 27e7d3ff. Both times both sides were kept:
  - Feat keeps `'workflow_folders'` in the read-only list, and its words "workflows, workflow_folders, messaging_settings" in the description.
  - Lane 2 keeps `partner_programs`, `partners` and `partner_users` (and `referrals` at 94b) in the read-only list, the new `when` for `partner_login_links`, `partner_sessions` and `partner_sign_in_tries`, and its description words.
  - The result differs from lane 2's final file only by Task 97's two additions.
- **Merged by git without conflict:** `workflow-icons.tsx`, `actions/common.ts`, `trigger-picker.ts`, `database.types.ts`, `access.test.sql`, `rls.test.sql`, and the `describe`, `gallery` and `trigger-picker` unit tests. For each of these files, the +/- lines that the merge added are identical to lane 2's own diff (1843235b..lane2c), checked by md5 of the hunks.
- **Conflict markers:** none (`git grep` over src, tests, supabase, packs and docs).

## Packs

- Funding pack: feat has been at **v5** since 1843235b, with no pack commits on feat since then. Lane 2's **v6** is one higher, so it was kept and not renumbered.
- `seed:packs`: 13 packs seeded after the reset.
- **`npm run seed:packs` is needed on staging (funding v6).**

## gen:types

I ran `gen:types` twice: after the reset and seed, and after the build. Both times it produced line-ending changes only, so nothing was committed and the file was restored.

## Gate (lane-1 stack 553xx; unit and e2e never at the same time)

| Check | Result |
|---|---|
| `npx supabase db reset`, then `seed:packs`, then `demo:seed` | OK |
| test:db | **106 files, 5258 tests, PASS** |
| unit | **210 files, 5033 tests, all passed** |
| integration (NODE_OPTIONS 4096) | **56 files, 534 tests, all passed** (489 s) |
| typecheck | clean |
| lint | 0 errors. 1 warning, in the controller's untracked `.superpowers/.../design/mock-src/partners.mjs` (unused `CSS`). This is not app code. |
| build | OK |
| gen:types | no diff (line endings only) |
| e2e (after a `demo:reset`): partners, signing, signing-fields, signing-signer, signing-signers, workflows, design, navigation | **120/120 passed** (11.4 min), first run, no flakes |
| `npm run demo:reset` | done at the end |

The tree is clean apart from the controller's own `partner-portal-spec.md` change.

## Concerns

1. **Release order for staging:** push 205810, 205811, 205812, 205813, 210405, 212145, then 215625, after 205808. The 94b and 94c reports name the old stamps, so use the new names. Then run `seed:packs` (funding v6). Per 94b, partner emails need the funding client's email connection until a platform sender exists (EN207).
2. **Stale comments:** as listed under the stamp map, SQL comments in 205811, 205813 and 215625 still name the old stamps. They have no effect on how the migrations run.
3. **Lane 2 rebuild:** per EN214, lane 2 should rebuild on feat at **a7192330** (EN201 approach) before 94d. The 15 commits have new hashes here.

## Final message

Status: DONE
Commits on feat/automation-engine (from 79832559): 171aa12d, bfa5643b, 05c38553, 4adb053a, d419280b, 9e4e20d4, 04d5bfa3, 18b1cf6b, 4b658313, bb6c2419, 917a098b, 47ad6fef, aa1bad52, 1c53ce9c, 8d92e72e (lane2c 6df51717…c391bb0a in order), then a7192330, which re-stamps 173820/185822/190601/203040 to 205810/205811/205812/205813 (git mv, content unchanged; 210405, 212145 and 215625 kept their stamps). No new migration was needed, because feat's only new migration since 1843235b (205808) shares no function with lane 2. gen:types gave line endings only, so nothing was committed.
Conflicts: schema.test.sql, twice; both sides kept: Task 97's workflow_folders plus lane 2's partner and referral tables and the service-role-only rule. All other shared files merged cleanly, and their hunks are identical to lane 2's.
Packs: funding v6 on top of feat's v5, not renumbered.
Tests: test:db 5258/106 PASS; unit 5033/210; int 534/56; typecheck and build clean; lint 0 errors (1 warning in the controller's untracked mock); e2e partners+signing×4+workflows+design+navigation 120/120; demo:reset done.
Concerns: staging must use the new stamp names and needs seed:packs (funding v6); old stamps remain in SQL comments of 205811/205813/215625 (left unedited); lane 2 should rebuild on a7192330. Not pushed.
