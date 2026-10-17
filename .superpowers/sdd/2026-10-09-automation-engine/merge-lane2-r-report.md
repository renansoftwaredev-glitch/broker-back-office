# Merge lane 2 (92-10a + 92-13 + C134) report: feat/lane2r

**Status: BLOCKED.** The full e2e run had one real failure, and it is not from lane 2. `agency-os.spec.ts:144` expects 9 Settings links for staff and gets 10. R4a-2 added Saved replies (`src/lib/nav.ts`, d5a65359, already on feat 66d1c68f), which staff can see. Lane 2 does not touch nav or settings. The file fails the same way alone, so load is not the cause. A one-line fix is committed locally as 3d601b0e, and the file then passes alone (7/7). **Nothing is pushed.** `feat/lane2r` exists only in lane 2: 3d601b0e is the local head and c4f89d78 is the gated head.

## Branch

`feat/lane2r` from `origin/feat/automation-engine` = 66d1c68f (checked). The worktree is lane 2 (`AI CRM Platform Worktrees\lane2`). No ledger-only commits were in the range.

## Commit map (cdbd566a..origin/feat/lane2q, head d743013c)

| lane2q | feat/lane2r | Part |
|---|---|---|
| 8662c625 | 430f9036 | 92-10a C64 |
| 684100d4 | 1a89b66c | 92-10a C61/C65: migration **re-stamped** (amended) |
| cbb2e105 | ab53993d | 92-10a C67 |
| 1001af2c | 0d31d593 | 92-10a C69 |
| 3501f535 | a37ed22e | 92-10a C62/C63/C66/C69/C70/C104 |
| 2cfc319b | dfdf20e0 | 92-10a fix round 1 M1: its in-place migration edit landed on the new name |
| 5f7c1c36 | e22b9d7f | 92-10a fix round 1 M2 |
| e0e67101 | 157b3022 | 92-10a fix round 1 N1 |
| 71f3c07a | f4fc50c6 | 92-13 docs |
| f694c19d | 5f3117a2 | 92-13 go-live lists |
| fed88528 | 0e4f8492 | 92-13 /api 404 (C137) |
| e1e80a42 | 17bef2b9 | 92-13 Release 5 notes stub |
| 71731496 | 8260c9cb | 92-13 fix round 1 |
| 53da7ade | 5cab2a06 | C134 |
| 77ab8308 | 3a64326b | C134 tests |
| f68a9bac | 779c380e | C134 fix round 1 |
| d743013c | 8c8f1789 | C134 fix round 1 lint |
| new | 0a3da43d | Release 5 notes: R4a-2 migrations, Send later, saved replies, re-stamped folders migration |
| new | c4f89d78 | C140: `invoices.spec.ts` test 1 `test.setTimeout(60_000)` with its cause (**gated head**) |
| new | 3d601b0e | agency-os.spec staff Settings count 9 → 10 (Saved replies, R4a-2). Made after the gate, **not pushed, needs a ruling** |

## Stamp map

- `20261017082209_workflow_folders_polish.sql` → `20261017151402_workflow_folders_polish.sql`. The new stamp comes from `npx supabase migration new workflow_folders_polish </dev/null`.
- The committed blob is byte-identical to 684100d4's (cmp). The rename shows 100% similarity with 0 changed lines.
- After dfdf20e0, the file is byte-identical to `origin/feat/lane2q`'s final 082209, so fix round 1's edit is in it.
- It is lane 2's only migration, and it now sorts after feat's newest, `20261017085503_composer_fixes`.

## Newest bodies (step 4)

- The 92-10a migration re-creates only `public.workflow_folder_delete`, drops `workflows.folder` and drops `private.workflow_folders_from_labels()`.
- feat's migrations since cdbd566a are `20261017065032_conversation_composer` and `20261017085503_composer_fixes`. They do not re-create any of these, and they touch no policy or trigger on `workflows`.
- R4a-2's `apply_pack` inserts workflows as `(client_id, key, name, draft)`. It never reads or writes `folder`.
- No new migration was needed.

## Conflicts

There were none. Every pick applied cleanly.
- `tests/e2e/users.ts` auto-merged. Its diff against feat equals lane 2's own diff, so both sides are kept.
- `database.types.ts`: gen:types after the reset gave no content diff.
- `src/proxy.ts`: feat added no `/api` route since cdbd566a (Send later runs in the engine tick), so the route-list test needed nothing.
- Release 5 notes are updated in 0a3da43d.

## Gate (each run once, on c4f89d78; EN292 lock taken for test:db, int, build and e2e; lane 1 held it for its build, waited)

- db reset, seed:packs (13 new), demo:seed: OK
- test:db: 133 files, 6432/6432 PASS (336 s)
- unit: 5540/5540 (47 s)
- int: 72 files, 738/738, verbose log `merge-lane2-r-int.log` (1468 s)
- typecheck: pass
- lint: 0 errors (2 warnings in ledger mock files, `.superpowers/.../mock-src`)
- build: pass (83 s)
- gen:types: no diff
- full e2e (`merge-lane2-r-e2e.log`): **404 passed / 1 failed / 0 not run (57.0 min)**. The failure is agency-os.spec:144: "Expected: 9, Received: 10" Settings links for staff.
  - Run alone on c4f89d78: 6/1, the same failure.
  - With 3d601b0e: agency-os.spec alone 7/7.
- demo:reset: done

The CPU was at 100% during the gate. The top processes by CPU time were TextInputHost, RobloxStudioBeta, Discord, explorer and com.docker.backend. The failure is a fixed count, not a timeout, so load did not cause it.

## Concerns

1. R4a-2's gates never ran agency-os.spec, so the break reached feat 66d1c68f. feat is red on this test until 3d601b0e (or an equal fix) lands.
2. 3d601b0e assumes staff are meant to see Saved replies. The page has no `admin` flag in nav.ts, and the R4a-2 review raised nothing about it.
3. The full e2e was not re-run after 3d601b0e. Only the changed file was re-run, as with EN269 at Merge 92-10b.
