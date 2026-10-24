# Merge C172 (EN390), lane 2

**Status: DONE.** The merge branch passed the full gate and both pushes are done. `feat/lane2-c172b` = **c0763c79**, and
`origin/feat/automation-engine` was fast-forwarded **c6db351b → c0763c79** (not forced; `main` not touched). Origin feat did
not move during the gate: it was c6db351b before and after.

## Branch

`feat/lane2-c172b` was made from `origin/feat/automation-engine` c6db351b ("chore(sdd): R5a-3 merged (feat 97ecfdfe); Audit
Batch C brief") in `Worktrees\lane2`. The 7 commits of `feat/lane2-c172` (bab3d9d2..09bf1bc4) were cherry-picked in order.
There were no conflicts. `npm ci` was run before the gate.

| feat/lane2-c172b | from feat/lane2-c172 | Subject |
|---|---|---|
| 45e22202 | e0fc2259 | test(e2e): C183 the folder drag waits for the list's refresh after the bulk move |
| d419dc84 | 318f2333 | fix(auth): C172 a factors read that got no answer keeps the person on the code page |
| dd668197 | 6226ceba | fix(auth): C172 the setup, set-password and step-up reads treat no answer as no answer too |
| 3e987350 | 674ec8e4 | test(e2e): C172 the code-page test's note counts the two runs it explains |
| f7fd439b | cf504e56 | fix(auth): C172 review M1 the code page's Verify is off until the page runs |
| 61775c3a | f24ca4d9 | test(e2e): C172 review M2 the set-password and vault step-up failed-read branches |
| c0763c79 | 09bf1bc4 | test(e2e): C172 review M3 a failed Auth or REST request after signIn leaves one line |

The merge diff against c6db351b has 10 files: 5 src files (`(auth)/mfa`, `mfa/enroll`, `set-password`, `funding/step-up.tsx`,
`lib/auth/messages.ts`), 4 e2e files (`auth.spec`, `vault.spec`, `workflows.spec`, `helpers.ts`), and the unit file
`auth-messages.test.ts`. There is no migration, no package change and no config change. The skip-worktree files
(`supabase/config.toml`, `tests/unit/scripts/demo-safety.test.ts`) are still flagged and were not staged.

## Gate

Head c0763c79. The lock was held by "lane 2 merge C172" from 10:16:45 until it was released at 11:26:28. It had been held since
10:10:25 for the review-fix checks, and the holder line was renamed with no gap. Each step ran once, in order, and unit and e2e
never ran at the same time.

| Step | Result |
|---|---|
| `supabase db reset`, `seed:packs`, `demo:seed` | done |
| `test:db` | **PASS, 157 files, 7,584 tests** (219 s) |
| unit | **6,140 / 6,140, 279 files** |
| `test:int` | **875 / 875, 83 files** (20.4 min) |
| `typecheck` | clean |
| `lint` | 0 errors, 2 warnings (both in `.superpowers/.../design/mock-src/*.mjs`, not code) |
| `build` | compiled (Next.js 16.4.2) |
| `gen:types` | no content diff (line endings only, restored) |
| WHOLE e2e | **455 / 455 passed, 39.6 min**, CPU average 58% (130 samples, 1 at 99–100%). No sign-in failure, no C183, no other known flake |
| `npm audit --omit=dev` | **0 vulnerabilities** |
| `demo:reset` | done |

**Push condition (EN381, plus EN385's draft timeout):** there was no failure of any kind, so the push needed no ruling.

**The M3 log in the whole run:** 8 lines, all `requestfailed GET http://127.0.0.1:56321/auth/v1/user net::ERR_CONNECTION_RESET`.
Every one is a reset the new tests make on purpose: 3 from the code page, 2 from set-password, 1 from the setup page and 2 from
the vault step-up. No request was lost by itself in this run.

## After

- Lane 1 rebases its next merge onto c0763c79. R5b-1 (lane 1) is not on feat yet.
- `main` was not touched.
