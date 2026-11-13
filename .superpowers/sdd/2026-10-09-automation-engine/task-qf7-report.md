# Task QF-7 report: three browsers and real input for every editor spec (lane 2)

Branch `feat/lane2-qf7` in `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, head **8f595ec9** (= backup `origin/feat/lane2-qf7`, fast-forwarded from 505b50cb). Base cd3c3b0a. Tests only: no file under `src/` or `supabase/migrations/` changed. The first implementer committed through 505b50cb and died in the 01:40Z reboot; the gate, one fix (8f595ec9) and this report are EN805's resume.

## Commits (cd3c3b0a..8f595ec9)

| sha | what |
|---|---|
| 4f78eb9b | `playwright.editors.config.ts`, `npm run test:e2e:editors`, the real-input check `tests/unit/editor-specs.test.ts` |
| 16cf79fb | C504: signing-fields and signing wait for the page's refresh before a goto (`refreshed()` in helpers.ts); signing-write copies with the keys, not a synthetic ClipboardEvent |
| 1a9f9e58 | the ported editor specs (13 QA-3 items in 8 files) |
| a9b9710b | C503: funding_f1_hq's session zone pinned to America/New_York; the stale "5 minutes" comments in funding-statements.test.ts |
| 6a33d95c | C506: the three prospecting specs restore the platform owner only when beforeAll set it |
| fd3ff04d | C504: rename the signing spec's refresh wait (`sent` clashed with a later name; typecheck) |
| 560ca335 | C504: signing-write's bold and paste in Firefox; signer page hydrated before its consent box is ticked (signing-fields, signing-write) |
| 505b50cb | steadier editor specs under a full run's load (field drag reads the page's place until two reads agree; crm.editor checks on a new tab; CRM tests 60 s) |
| 8f595ec9 | EN805 gate fix, C504: signing's "Not sent yet" test opens Documents in a new tab (see Tests) |

Package: `task-qf7-package.diff` regenerated at 8f595ec9 (19 files, +1145 / -47).

## The config and the check

- **`playwright.editors.config.ts`**: the base config with Chromium, Firefox and WebKit projects, `testMatch: /\.editor\.spec\.ts$/`, as `playwright.writer.config.ts` does. `npm run test:e2e:editors`. The main config still runs these specs in Chromium: its default testMatch takes `*.editor.spec.ts`.
- **`tests/unit/editor-specs.test.ts`**: parses every `*.editor.spec.ts` with the TypeScript parser and fails on `fill`, `clear`, `selectOption`, `pressSequentially`, `insertText`, `setContent`, `setChecked`, `type` on anything but `page.keyboard`, `setInputFiles` on something not shown to be a file input, `dispatchEvent`, a synthetic event or DataTransfer made with `new`, and a page script (`evaluate` and the like) that sets a value or HTML or clicks. The keyboard, the mouse, a locator's `click`, `press` and `hover`, and the file chooser's `setFiles` pass. 35 tests (34 rule cases plus the scan of the real specs).
- **Plant proof (EN805, again at 8f595ec9):** a planted `tests/e2e/zz-qf7-plant.editor.spec.ts` with `fill` and an `evaluate` that sets `innerHTML` made the check fail, naming the file (1 failed | 34 passed). Plant removed; the check is 35/35 again and the tree has no trace of it.

## Ported specs: browsers and result

Gate run of `npm run test:e2e:editors` at 505b50cb (8f595ec9 touches none of these files): 42 tests, **41 passed, 1 failed** in 7.1 min. The one failure passed alone (EN688: load flake).

| finding | spec | Chromium | Firefox | WebKit |
|---|---|---|---|---|
| AUT-023 | automate.editor.spec.ts:70, a step added by typed words and the keys | pass | pass | pass |
| AUT-026 | automate.editor.spec.ts:101, message editor values, Backspace, Ctrl+B, paste | pass | **flake** (failed in the full run, passed alone) | pass |
| PUB-001 | booking.editor.spec.ts:62, month grid keys | pass | pass | pass |
| PUB-001 | booking.editor.spec.ts:77, keyboard-only booking | pass | pass | pass |
| CRM-059 | crm.editor.spec.ts:89, composer "/" saved reply and draft | pass | pass | pass |
| CRM-060 | crm.editor.spec.ts:123, note with "@" mention by Ctrl+Enter | pass | pass | pass |
| CRM-006 | crm.editor.spec.ts:148, tag picker | pass | pass | pass |
| CRM-032 | crm.editor.spec.ts:178, deals board Move menu by keys | pass | pass | pass |
| CRM-082 | crm.editor.spec.ts:203, calendar grid keys and a booking | pass | pass | pass |
| SET-016 | pipeline-stages.editor.spec.ts:27, stage drag (WebKit: keyboard path) | pass | pass | pass |
| PUB-038 | signature-pad.editor.spec.ts:26, drawn signature | pass | pass | pass |
| PAY-054 | signing-field-drag.editor.spec.ts:39, field drag (WebKit: keyboard path) | pass | pass | pass |
| PUB-024 | uploads.editor.spec.ts:47, sealed uploads on the document link | pass | pass | pass |
| FUN-062 | uploads.editor.spec.ts:83, sealed uploads on a contact's Documents | pass | pass | pass |

In WebKit the two drag tests (SET-016, PAY-054) use the keyboard path, with a comment that Playwright's WebKit on Windows never starts an HTML5 drag.

## fixme

None. No ported spec found an app fault.

## Carries

- **C504:** signing-fields:122 and signing:140 (interrupted loads) and signing-write:68 (synthetic clipboard event) fixed in the tests (16cf79fb, fd3ff04d, 560ca335). The gate found the signing fix made Chromium red: its wait for the deal page's refresh never ended in Chromium, because on next dev that refresh was still streaming when the 30 s ran out. 8f595ec9 opens the Documents tab in a new tab of the same session instead, as crm.editor does for the inbox and the deals board. No app fault found.
- **C503:** funding_f1_hq runs in America/New_York (a9b9710b), so test 47 holds in the last hour before midnight after the DST change. pgTAP file run in the gate: 54/54 PASS. Stale "5 minutes" comments fixed in funding-statements.test.ts (comments only; test:int not run).
- **C506:** prospecting, prospecting-results and prospecting-review restore the platform owner only when beforeAll set it (6a33d95c).

## Tests (gate before review, EN805)

Lock `e2e.lock` taken 2026-11-13T03:18:26Z as `lane2 QF-7 gate 2026-11-13T03:18:26Z`, released 03:54:36Z after checking the holder line. VALORANT not running when the gate started (0 cores); Roblox Studio open and idle.

| step | at | result |
|---|---|---|
| typecheck, `.next` cleared | 505b50cb | exit 0 |
| lint | 505b50cb | exit 0: 0 errors, 2 warnings (both in `.superpowers/.../design/mock-src/`: 98-batch1.mjs:414 `fee`, partners.mjs:5 `CSS`; not QF-7 files) |
| whole unit suite (`npm test`) | 505b50cb | 458 files, **10449 passed** of 10449, 61.07 s; includes editor-specs.test.ts 35/35 |
| `npm run test:e2e:editors` | 505b50cb | 42 tests: 41 passed, 1 failed (Firefox AUT-026), which passed alone in 54.9 s. Per browser: Chromium 14/14, Firefox 13/14 + 1 load flake, WebKit 14/14 |
| `npm run test:e2e:writer` | 505b50cb | **21 passed** of 21 (7 per browser), 2.5 min |
| signing-fields.spec.ts alone, three browsers | 505b50cb | **9 passed** of 9, 2.0 min |
| signing.spec.ts alone, three browsers | 505b50cb | 16 passed, 1 failed (Chromium :137 "a request that was not emailed shows Not sent yet with Send again", timeout at helpers.ts:87 `r.finished()`), 1 did not run (Chromium :170 axe, serial after the failure) |
| signing.spec.ts:137 alone, Chromium | 505b50cb | failed twice (same timeout): red under EN688, test fault in QF-7's own C504 change |
| signing.spec.ts:137 alone, Chromium | 8f595ec9 | 1 passed |
| signing.spec.ts alone, three browsers | 8f595ec9 | **18 passed** of 18, 2.4 min |
| signing-write.spec.ts alone, three browsers | 505b50cb | **15 passed** of 15, 2.1 min |
| prospecting.spec.ts alone, Chromium | 505b50cb | **7 passed** of 7 |
| prospecting-results.spec.ts alone, Chromium | 505b50cb | **4 passed** of 4 |
| prospecting-review.spec.ts alone, Chromium | 505b50cb | **10 passed** of 10 |
| funding_f1_hq.test.sql (pgTAP, extra for C503) | 8f595ec9 | 54/54 PASS |
| typecheck, `.next` cleared | 8f595ec9 | exit 0 |
| lint | 8f595ec9 | exit 0: 0 errors, the same 2 warnings |

The unit, editors and writer results at 505b50cb hold for 8f595ec9: that commit changes only `tests/e2e/signing.spec.ts`. The editor check reads only `*.editor.spec.ts`, and no other unit test reads that file. The prospecting specs ran in Chromium only: C504 does not cover them. C420: no tracked `.png` under `design/built/` was rewritten, so nothing was restored.

## Concerns

1. **AUT-026 in Firefox is a load flake.** In the full run, the Personalize menu's "Contact first name" click left the Message box at `data-value="Hi "` with focus elsewhere (automate.editor.spec.ts:110, `toBeFocused`). Alone it passed. If it recurs under load, the spec could wait for the menu to be ready before the click. That would be a test change; no app fault is shown.
2. **`refreshed()` is still used by signing-fields.spec.ts:129** (the workflows list after Turn on). It passed in all three browsers here. But Chromium can hit the same never-ending refresh stream that made signing:137 red. If it does, the fix is the same new-tab pattern.
3. **CRM-032 in WebKit** (from 1a9f9e58): the board's Move menu takes focus on the menu itself, not its first item. The spec accepts either. A fix round may want to decide whether WebKit should focus the first item.
4. **The refresh that keeps streaming on next dev** (inbox, deals board, now a deal page) is handled in the tests with new tabs. It was not checked on a production build. If it also happens there, it is an app question for a later round.
5. `playwright.c504.config.ts` (untracked, the first implementer's scratch config for the three signing specs in three browsers) is still in the lane 2 worktree, uncommitted. The gate used it; delete it after review.

## Fix round 1 (EN806)

From 8f595ec9, against `task-qf7-review.md` (Changes required: I1, I2, 11 Minor). Tests only. Package: `task-qf7-package-fix-1.diff` (8f595ec9..dac41680, 10 files, +401 / -133).

### Commits

| sha | what |
|---|---|
| 87dfd67f | I1 red: PUB-001's grid test from two start days pinned by its own calendar's notice ("early", and one of the month's last 7 days), old assertions |
| a2f65810 | I1 green + Minor 4: the arrow that keeps the date in the month, then back; Home and End back, with the month-edge clamp |
| 7f9f1e6b | I2 red: the review's cheats as cases the check must find |
| 06f8e39e | I2 green + Minor 11: the check is an allow list and reads imported helpers; the header says focus() skips the Tab order |
| 29ed0642 | Minors 1, 2, 3, 9, 10 (CRM-032 WebKit-only loose focus, AUT-023 `/wait/i`, AUT-026 rich paste, FUN-062 source "staff", PUB-038 comment); `toMatch` listed |
| 0f8f4eca | Minor 5: signing-fields opens the deal in a new tab at both places; `refreshed()` deleted (helpers.ts equals cd3c3b0a again) |
| dac41680 | Minors 6, 8: the writer config also runs signing, signing-fields, signing-write (63 tests in 4 files); the editors config keeps a trace on failure. Untracked `playwright.c504.config.ts` deleted |

### Items

- **I1 (PUB-001):** proof by pinned start day. The old assertions failed the "late" case in Chromium (2026-11-13: start 2026-11-24, expected 2026-11-24, received 2026-11-17) and passed the "early" case. The new ones pass both in Chromium (2 passed). They also pass in all three browsers, in the gate below.
- **I2 (the check):** allow list, failing closed. An editor spec may make only these calls:
  - methods on METHODS, by name;
  - its own functions or parameters;
  - Boolean and Number;
  - imports on MODULES (packages) or IMPORTS (the repo).

  `new` makes only Date, Error, RegExp and Intl.DateTimeFormat. A page script must be a function written in the file that only reads: no assignment, `++`, `delete` or `new`, and calls only to its own functions and a short read list. An imported repo helper is read and checked by the same rules (`hydrated`, `PAGE_LOAD_MS`, `PDF`, `LINK_COPY` through its re-export). A data helper is checked never to take a page-typed parameter. `loginWithMfa` is listed as the sign-in. Type-only imports are skipped.

  The cheats are planted cases: `box["fill"]`, string, template and property-held page scripts, `append`, `Text.data`, `Object.assign`, `addScriptTag`, `addInitScript`, `new window.InputEvent`, `UIEvent`, a computed name, a dynamic import, imports and modules not on a list, `eval`, a fill in an imported helper, and a data helper that gets the page. 21 of the 23 new cases failed against the old check; now 60 of 60 pass.

  Probes: with `waitForFunction` and `startsWith` taken off the lists, every spec failed at helpers.ts:67-68, which shows `hydrated` is read. A planted spec with an unlisted import and `box["fill"]` failed on both lines. Both probes were removed.
- **Minors 1, 2, 3, 4, 5, 6, 8, 9, 10, 11:** done (commits above). **Minor 7** is C511 (not this round).

### Gate under the lock (`lane2 QF-7 fix1 gate 2026-11-13T04:48:03Z`, taken 04:48:03Z after lane 1 released it)

| step | result |
|---|---|
| `tests/unit/editor-specs.test.ts` | 60 passed of 60 |
| `test:e2e:editors`, three browsers, 04:48-04:55Z, quiet machine | **45 passed of 45** (15 per browser), 6.5 min, no flake |
| `test:e2e:writer` (now 63 tests), 04:55-05:03Z | 57 passed, 1 failed, 5 did not run. The failure is WebKit `signing.spec.ts:62` ("an owner sends a PDF from a deal..."): `tick.check()` clicked the exclusions box, the box never read checked, and the test timed out at 30 s; its afterAll timed out too. The 5 that did not run are the rest of that serial group, in WebKit. **VALORANT started at 05:00:42Z, during this run.** This test is unchanged since cd3c3b0a and passed 18/18 in the first gate. Not yet rerun alone (EN688 open). |
| whole unit suite, from 05:03:36Z | stopped: VALORANT at 2 to 4 cores; tests timed out under load (statement-eval fixtures 9.5 s, demo-safety 37-51 s). Stopped by me, not counted |
| typecheck, lint (`.next` cleared) | not run in the gate (the gate stopped first). Before the gate: `tsc --noEmit` and eslint on every changed file passed |

## Paused (EN809)

Paused at 06:29Z on 2026-11-13 for Renan's sales demo on lane 2. Head **dac41680** on `feat/lane2-qf7`, equal to backup `origin/feat/lane2-qf7` (fast-forwarded from 8f595ec9). Every fix-round item is committed; there is no wip commit. The lock was released at 06:29:30Z after checking the holder line was mine. No waiter, test run or dev server of mine is left running. `git status` shows only untracked `.superpowers/` files.

**Done:** I1, I2 and Minors 1-6 and 8-11 (Minor 7 is C511). `editor-specs.test.ts` 60/60. `test:e2e:editors` 45/45 in three browsers on a quiet machine. `task-qf7-package-fix-1.diff` written for 8f595ec9..dac41680.

**Left (under the lock, quiet machine):**
1. EN688 for WebKit `signing.spec.ts:62`: rerun alone, then the whole `signing.spec.ts` in WebKit so the 5 tests that did not run also run. VALORANT was busy when it failed.
2. `test:e2e:writer` green in three browsers (63 tests), or the above plus the remaining files counted.
3. The whole unit suite once.
4. Typecheck and lint with `.next` cleared.
5. Then fill this report's gate table with the counts and hand back for the re-review.
