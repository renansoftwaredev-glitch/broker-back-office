# Merge report: C166 onto R4b-4 (lane 1)

**Status: DONE.** C166's code is on lane 1 and the full gate passed with no failures. Branch feat/automation-engine, HEAD 76930c39. Not
pushed.

## Cherry-pick
- `git fetch origin`, then `git cherry-pick 867da391..origin/feat/lane2-c166` onto lane 1's HEAD 28ee9632 (the controller's
  "R4b-4 and C166 approved" ledger commit, on top of R4b-4 fix round 2's 7073f986).
- 8 commits, in order. No conflicts.
- One file auto-merged: `src/lib/database.types.ts`. The gate's `gen:types` regenerated it with no change in content; only line endings
  were touched in the working copy, and I restored them.
- C166's range has no `.superpowers` commits.

### Commit map
| origin/feat/lane2-c166 | lane 1 | subject |
|---|---|---|
| 8122476d | 087fcb47 | fix(payments): Task C166 (EN343, option A): a lease on the send's claim across every money send path |
| f17cea14 | 4360601e | test(engine): Task C167: the send window test's dates come from the real clock |
| a35f7a79 | f9b1ea43 | fix(workflows): Task C166 review m1: ESTIMATE_NOT_OPENED's words |
| d82003fe | b67250fc | fix(payments): Task C166 review m2: a lapsed Manual or estimate claim is let go |
| 5744a961 | d748b378 | fix(payments): Task C166 review m3: a live lease answers its holder's request id |
| 31b2e3b3 | 23ff6bde | fix(payments): Task C166 review m4: Remove and Void refuse a draft under a live lease |
| 4d4460aa | 21f3a84e | fix(payments): Task C166 review m5: a lease only ever sits on a claim |
| 340571cd | 4ea4097f | fix(payments): Task C166 re-review I-1: the engine waits for its own lease left by a stopped try |

## Re-stamps (own commit 76930c39, `git mv`)
- `20261019193230_invoice_claim_lease.sql` → `20261019221924_invoice_claim_lease.sql`
- `20261019221838_invoice_send_wait.sql` → `20261019221925_invoice_send_wait.sql`
- Both now sort after R4b-4's newest, `20261019221923_call_destinations.sql`.
- Byte-compare: each re-stamped file's blob equals its source on origin/feat/lane2-c166 (`160904d7…` and `06a1b734…`), and `cmp` of the
  two contents is identical.
- No file refers to the old names.

## Full gate
Held under `Worktrees\e2e.lock`, taken with an exclusive create and re-checked before each step. Held 22:49Z to 23:56Z; released after.

| Step | Result |
|---|---|
| `supabase db reset` (every migration, the re-stamped two included), `seed:packs` (13 packs), `demo:seed` | OK |
| `npm run test:db` | **6996 tests / 145 files, PASS** |
| unit (`npm test`) | **5763 / 255 files passed** |
| `npm run test:int` | **820 / 80 files passed** (C167's send window test included; no engine-window failures) |
| typecheck | **0 errors** |
| lint | **0 errors**, 2 warnings (older ledger mock files) |
| build | **compiled** |
| `gen:types` | **no diff** in content |
| full e2e | **426 passed, 0 failed (426)** in 42.5 min. C168 (`signing-fields.spec.ts` axe) passed, so no rerun was needed |
| `demo:reset` | done |

No failures, so nothing to explain under EN321.
