# Task 92-12 report: flaky and false-pass tests (lane 2, Ruling EN254)

**Status: DONE_WITH_CONCERNS. The gate is not green, so the branch is not pushed.**
- All 12 listed rows, C139 and the what-if timeout are fixed and proven. 6 of 7 gate items passed on their first run.
- The full e2e run had **1 failure**: `signing.spec.ts:140`, a flake outside the listed rows (finding 1 below).
- As the brief rules, it was not re-run, and `feat/lane2k` was **not pushed**.
- All work is committed locally on `feat/lane2k` at 46cb9230. `demo:reset` was run.

- Branch `feat/lane2k` from `origin/feat/lane2j` at d077a605, in `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2` (563xx, app 3200).
- Before work: `db reset`, `seed:packs`, `demo:seed`.
- One migration: `20261016191756_redact_text_cap.sql`, made with `npx supabase migration new`.
- Coordinator's extra row C139 (`invoices.spec.ts:129-132`) was already found and fixed by the 5x runs (3e122686). It is in the table below.

## Commits (on d077a605, oldest first)

| Commit | What |
|---|---|
| 62bce66f | C90: the tax-change test backdates `since` first, so a trigger that stamps now() again fails it |
| 60d2fd0c | C95: digits-only referral codes after the random-code check; also the claim's event is read by type and id (new finding, below) |
| 93ed3592 | C127: `\S{0,255}` in both redact twins (TS and the new SQL migration), a 43-character tag gate in TS, and the 49 KB test |
| b16935ff | what-if: the proposal fixture reads the packs once per process |
| fa391130 | C116: the moved-split test adds contacts until two paths are in use |
| 74d30bc4 | C129: the referrals integration stamp is digits only |
| 2b0f33d7 | C76, C96: workflows.spec waits for the menu's focus before End, and for the step sheet before Escape |
| 8b26761e | C94, C128: "Send to all" puts focus back from the ref of the button that mounts, not from a requestAnimationFrame |
| 94c6c64e | C99: the invoice editor stays put while its options load (product fix), with a before/after position check in the test |
| 235eef03 | C86: loginWithMfa gives each sign-in step a page load's time |
| dc51cba5 | C133: the loading-state check is timed against the page's own data, not a fixed 300 ms |
| 3e122686 | Found by the 5x runs: partners.spec page-data waits (`PAGE_LOAD_MS`), and C139 (invoices.spec waits for the menu before its check and Escape) |
| 46cb9230 | Found by the 5x runs: partners.spec finds the used-link alert by its words (Next's empty route-announcer alert) |

## Rows: cause, fix, proof

The load: lane 1 and the release worktree ran the whole time. CPU was 79 to 100% in every proof below. In the e2e proofs it averaged 99.1%: 176 samples, one every 30 s, with two `tsc --noEmit` loops added. The e2e proofs ran without `test:int` beside them: see finding 2 for why.

| Row | Cause (one line) | Fix | Proof (5x under load) |
|---|---|---|---|
| C76 workflows "Move to…" focus | A menu opened by keyboard focuses its first item a moment after it shows; End pressed before that went to the ⋮ button | Test waits for "Run log" (first item) to have focus, then presses End | 5/5 (e2e run 1) |
| C86 `loginWithMfa` under load | A timeout is the cause: each wait is a sign-in (Auth's hash check or code verify) plus the next page in `next dev`, which passed the 5 s an assertion gets | The two URL waits get `PAGE_LOAD_MS` (20 s), a page load's budget, documented as for page loads only | No sign-in timeout in 428 e2e test runs at ~99% CPU (runs 1-3) |
| C90 tax-change false pass (`invoice_money_fixes.test.sql:48`) | `now()` is the same all through the test's transaction, so "since = now()" passed whether the tax change kept `since` or stamped it again | Backdate `since` past the trigger (`session_replication_role = replica`), change the tax, expect the backdated value | 5/5 PASS beside `test:int`. **Bug put back** (the trigger's keep branch replaced by `if false`): new test FAILS (have 10-16, want 10-15); the old test PASSES with the same bug, which proves it was a false pass |
| C94 partners send-to-all focus (Escape) and C128 (`partners.spec:792`, after Send) | Focus went back from a `requestAnimationFrame`, which can run before React has mounted the other button, above all after the send's `await` (the update is not flushed at once). Focus then fell to the page | `SendAllLinks`: a `wantFocus` ref, and the button that mounts next takes focus in its ref callback, as `StatusButton` does | 12/12 (runs 1-3: 4 + 3 + 5; in the other repetitions an earlier test of the serial group had failed, so this one did not run) |
| C95 `partner_referrals.test.sql` #56 | The random `ref_code` is hex and can spell "fee", which the acceptance 9 check refuses | Codes set to digits (`lpad(substr(code, 3), 16, '1')`) right after the random-code check | 5/5 PASS beside `test:int`. With a code forced to start "fee": with the fix PASS; without the digits line, test 56 FAILS |
| C96 workflows 375 px step sheet | At 375 px the picker becomes a sheet after the width's change event and an effect; Escape pressed before the sheet opened was lost, and the sheet then stayed open | Test waits for the "Add a step" dialog before Escape | 5/5 (e2e run 1) |
| C99 invoice Repeat click lost while the editor loads (product) | Measured: the dialog was vertically centred, so the options' blocks below (Title, terms, the due date's hint) moved everything above up by half their height: Repeat moved 20 to 33 px. Also the tax line appears above "How it is paid" | `invoice-editor.tsx`: the dialog's top stays put (`mt-[5dvh] mb-auto max-h-[90dvh]`; full screen on a phone as before); the tax line is reserved (`min-h-6`, the "no rates" words inside it); the saved-item box has a set width (`w-48`) so it never wraps onto its own line. The test keeps its wait, and also holds the options back (`x-test-slow-render: 5000`) and checks that Repeat's box is the same before and after they arrive | 14/14 (runs 1-3: 4 + 5 + 5). **Old editor put back:** the new check FAILS (y 501.5 → 481.5) |
| C116 engine split "run moved onto a split…" | Not a race: a contact's path is a hash of the workflow's and contact's ids, so 20 contacts at 10/10/80 all land on the 80% path in 0.8^20 = 1.15% of id sets (114 of 10,000 measured). The test then failed its "more than one path" check | Add one contact at a time until two paths are in use, then expect `ids.length` runs and lines; the now-tautological check is removed | 5/5 beside `test:int` (and in the gate's int run) |
| C127 redact `\S*` | Unbounded `\S*` after the scheme: a long run of "http://" was tried again from every "http://" to the end (1.3 s on 49 KB in TS) | Both twins `\S{0,255}`: 255 is the most Postgres' regex allows in one bound (`\S{0,2048}` and `{0,256}` both give "invalid repetition count(s)"), so 2048 was not possible and the twins stay the same. TS also skips the link patterns when a value has no 43-character tag run (every pattern ends with one). SQL: `20261016191756_redact_text_cap.sql`, from `redact_text`'s newest body (20261015224907); only the 8 scheme lines differ. A link longer than 255 before its marker is still redacted by the bare pattern | New TS test: 49 KB "http://" run < 100 ms; the run plus a document link is still redacted, in < 1 s. Old redact: FAILS (1339 ms). 5/5 under load (the test takes 35-51 ms in all). SQL: the 6 files that use redact_text pass, and so does the full test:db |
| C129 partner-referrals integration stamp | A hex stamp in the business name can spell "fee", which the list check refuses | `String(randomInt(10_000_000, 100_000_000))` | 5/5 beside `test:int` |
| C133 loading 300 ms | A fixed 300 ms from the click measures a `next dev` round trip, which slows with the CPU | Relative: the data is held 2 s, and the loading state must be up at least 1 s before the page replaces it. That is only possible if it did not wait for the data. The times are taken with `waitFor`, which watches the page itself, not a polling `expect`. The first-visit warm-up waits get 15 s, a build's time | 5/5 (e2e run 1), plus the not-found test 5/5 |
| what-if timeout | A big fixture: `roiPack()` read and zod-checked every pack file on each call (about 20 ms), and the test's `input()` called it for each of its 132 proposals even when it was given a pack: 2.5 s of 3 s alone | The fixture loads the packs once per process and returns a `structuredClone` per call | 5/5 at 56-90 ms (CPU 93-100%); the old fixture took 3,835 ms under the same load. The gate's unit run passed |
| C139 (coordinator) `invoices.spec:129-132` | The "no Change" check passed before the menu had opened, and Escape pressed then was lost, so the menu opened afterwards and stayed open (it failed 1 of 5 in run 1) | Wait for `getByRole("menu")` to be visible first, so the check is real | 10/10 after the fix (runs 2 and 3) |
| New: `partners.spec:172/214` page data | A timeout is the cause: after the click, the partner page showed its loading state ("Partner") for more than 5 s at 100% CPU (1 of 5 in run 1) | `toHaveText(…, { timeout: PAGE_LOAD_MS })` on its two page-load waits | 5/5 (run 3) |
| New: `partners.spec:157` used-link alert | Next adds an empty `role="alert"` route announcer once the page has moved; under load it was there in time, and the unfiltered locator matched two alerts (2 of 5 in run 2) | Filter by its words, as every other spec does | 5/5 (run 3) |
| New: `partner_referrals.test.sql` "a claim starts workflows on the contact" | It read `referral.received` by `subject_id` only; when the contact and the deal share an id number (separate sequences: both 171 on this database) it found two rows and the file stopped | Count the contact's event by type and id | Failed on this database before the fix; 5/5 after (C95's runs) |

E2E runs, all at about 99% CPU:
- Run 1: workflows, partners, invoices and loading, `--repeat-each=5`. 308 passed, 2 failed (the two new flakes above), 10 did not run (the rest of those serial groups), in 1.0 h.
- Run 2: partners and invoices ×5 after 3e122686. 55 passed, 2 failed (partners:157, new), 8 did not run.
- Run 3: partners and invoices ×5 after 46cb9230. **65/65 passed.**

## Gate (each once, first run)

All run at 46cb9230, one after another, never unit and e2e at once. The other two lanes ran throughout.

| Item | Result |
|---|---|
| `npm run test:db` | PASS: 130 files, 6200 tests |
| `npm test` (unit) | PASS: 234 files, 5386 tests (27 s) |
| `npm run test:int` | PASS: 71 files, 722 tests (935 s) |
| `npm run typecheck` | PASS |
| `npm run lint` | PASS: 0 errors, 2 warnings (both in `.superpowers/…/design/mock-src`, not mine) |
| `npm run build` | PASS |
| Full e2e (`npx playwright test`) | **FAIL: 388 passed, 1 failed, 1 did not run**, in 40.1 min. CPU averaged 86.9% (40 samples). The failure: `signing.spec.ts:140` (finding 1) |
| `npm run demo:reset` | Done: Trifecta Demo, 6 clients, 162 contacts, 159 deals |

None of the rows this task fixed failed in the gate.

## Findings and concerns

1. **Gate failure, `signing.spec.ts:140` ("a request that was not emailed shows Not sent yet with Send again"). Not re-run.**
   - It waits 5 s for "Sent again. The earlier link no longer works." on the row. It saw "Sending…" 5 times, then no status at all.
   - Cause, from `src/components/signing-buttons.tsx:19-33`: the Send again action ran past 5 s under load. When it ended, `setStatus("Sent again…")` was followed at once by `router.refresh()`.
   - The refreshed row is no longer "Not sent yet", so the component that holds the status is gone, and its message with it.
   - So the test can only pass inside the short window between the two. The message itself is transient: a screen reader may never hear it.
   - This is the "signing ('Sending…' for more than 5 s)" load flake that Task 99's report also saw.
   - Suggested fix (a product change, not made):
     - keep the confirmation where the refresh does not remove it (for example a page-level status, as the invoice notices do);
     - give the test's wait a page load's time for the send round trip.
   - Then prove it 5x under load and re-run the gate.
2. **e2e cannot run beside `test:int` on one stack**, so the e2e proofs used CPU load instead. My first e2e 5x run beside `test:int` failed in every spec's first test:
   - Cause: `createMember` (`tests/e2e/users.ts:381-390`) puts the e2e owner in "the single non-demo agency". With `test:int` running, that was a Fixture's "Integration …" agency. The Fixture's cleanup then deleted it, and the e2e clients and the owner's membership went with it ("Could not find the member's agency", a client missing under its own insert).
   - The int run beside it had 7 failures (authorizenet, subscriptions, twilio-voice) in the files that ran during the overlap. It passed 722/722 alone in the gate.
   - So I ran the e2e proofs under CPU load from the two other lanes plus two `tsc --noEmit` loops (no database), averaging 99.1%.
   - The SQL, unit and integration proofs did run beside `test:int`.
3. **The general "5 s after a click under load" class is still there in other specs.** Every e2e assertion has Playwright's 5 s default. `next dev` at 100% CPU sometimes needs more for a page's data after a click: partners:172 here, invoices:154 and signing in Release 3, the "first-load 5 s timeouts" in Tasks 91, 95-2 and 96.
   - I fixed only the instances I saw, with `PAGE_LOAD_MS` and a stated cause. I did not raise the global expect timeout ("never just raise a timeout").
   - A suite-wide answer needs a ruling: e2e on a production build, or a navigation-aware helper. Without one, a whole-suite gate on a saturated machine can still hit one.
4. **Latent copies of the C76/C139 pattern, not changed** (not observed failing, and outside the listed rows):
   - `estimates.spec.ts:89`: the negative menuitem check comes before the positive one, so it can pass on no menu.
   - `pipelines-tasks.spec.ts:139-144`: Enter, then ArrowDown/Escape with no wait for the menu's focus.
5. **C127 deviation:** the cap is 255, not 2048 (Postgres refuses bounds above 255).
   - A link with more than 255 characters between "http(s)://" and its marker is redacted by the bare pattern instead. Its tag is still removed, and part of its address before the last 253 characters stays.
   - TS worst case with a tag present: about 35 ms on 49 KB (linear), against 1.3 s before.
6. **C99 is a visible change:** on screens taller than the editor, it opens 5% from the top instead of centred. Phones are unchanged (full screen).
7. **Residual odds left as they are:**
   - The other split tests' spread checks: deals 12 at 50/50 is 1 in 2,048; 16 at 50/50 is 1 in 32,768; 20 at 50/50 is 1 in 524,288.
   - C129's digit stamp can contain the refused "42424" (about 4 in 100,000; hex had 4 in 1,000,000).
8. Untouched: the untracked `.superpowers/…/design/built/33/`, `supabase/config.toml`, `tests/unit/scripts/demo-safety.test.ts`, `.env.local`, `.demo/login.md`. No engine SQL other than `redact_text`; no funding deadline files.

# Pre-review round

**Status: DONE.**
- The full e2e passed on its first run: **390/390**.
- `feat/lane2k` is pushed: `origin/feat/lane2k` = b43f908c.
- `demo:reset` was run: Trifecta Demo, 6 clients, 162 contacts, 159 deals.

## Commits (on 46cb9230)

| Commit | What |
|---|---|
| 8451f322 | Ruling 1: "Sent again" stays on the row after the refresh that ends its wait (product), and the test gives the send and the refresh `PAGE_LOAD_MS` with the cause stated |
| a3d05929 | Ruling 2 (EN258): global setup warms every page once before the tests |
| db2eeeda | Ruling 3: the estimate and pipeline menus are open before their checks and keys |
| 4a3e1ad0 | Ruling 4: a `ponytail:` line names the 255 ceiling in `redact.ts` |
| b43f908c | Found by this round's 5x run: `createClientInUi` gives the new client's page `PAGE_LOAD_MS`; `PAGE_LOAD_MS` moved to the top of `helpers.ts` |

## What changed

**1. `signing.spec.ts:140` (product fix).**
- The documents list (`SigningTable`, `src/components/signing-events.tsx`) rendered `SendAgainButton` only while a request waited for its email.
- So the `router.refresh()` after a send removed the component, and its "Sent again" words with it.
- The list now always renders it with `waiting={state.waiting}` (`src/components/signing-buttons.tsx`):
  - the button shows only while the request waits;
  - the status line stays while it has words;
  - a row that never waited renders nothing, as before.
- The request page is unchanged (`waiting` defaults to true).
- The test:
  - waits up to `PAGE_LOAD_MS` for "Sent again…" (cause: a new link, the email, then the list's refresh);
  - waits up to `PAGE_LOAD_MS` for the Send again button to leave (the refresh);
  - checks the row no longer says "Not sent yet";
  - checks the words are still there.

**2. Warm-up (EN258).**
- `tests/e2e/global-setup.ts` lists every page from `src/app/**/page.tsx` (`pageRoutes()`): 82 pages, route groups and `@` slots dropped, each dynamic segment "0".
- "0" fails `parseId` (a 404 before any read) and matches no token, so the warm-up writes nothing and logs no error. `app_errors` had no new row from it.
- Playwright starts the web server before global setup.
- Steps:
  - sign the e2e owner in with a browser (the proxy sends a guest to /login before a page is built);
  - `GET` each page through the context's request API, four at a time, with no redirects followed and no page script run;
  - log the count, the time and any 5xx.
- It took 76 s, 54 s and 23 s in the three runs (the last on a warm Turbopack cache), with no server errors.

**3. Menu races.**
- `estimates.spec.ts:89` checks the visible Withdraw item first.
- `pipelines-tasks.spec.ts:139-144` waits for focus inside the "Move to…" menu before its check and the keys.

**4. Accepted rulings applied:** the `ponytail:` line on the 255 cap.

## Proofs (5x under load)

The load was the other two lanes plus two `tsc --noEmit` loops. CPU averaged 97.7% (46 samples).

| Row | Result |
|---|---|
| `signing.spec:140` | 5/5. The whole of `signing.spec` ran 30/30. **With the old components put back:** it fails at line 167 ("words still there": element not found) |
| `estimates.spec:89` (the estimate link test) | 5/5. `estimates.spec` 10/10 |
| `pipelines-tasks.spec` keyboard "Move to…" test | 9/9 (5 in the first run, 4 in the second) |
| `createClientInUi` (`pipelines-tasks.spec:248`, 1 of 5 in the first run) | Fixed in b43f908c. In the second run that test failed once more, but at a later line (finding 1) |

## Gate: full e2e, once

| | Before (gate 1, 46cb9230) | After (b43f908c, with warm-up) |
|---|---|---|
| Result | 388 passed, 1 failed (`signing.spec:140`), 1 did not run | **390 passed, 0 failed** |
| Time (Playwright) | 40.1 min | 43.9 min (wall 2,636 s; the warm-up 23 s of it) |
| CPU during the run | 86.9% (40 samples) | 92.3% (43 samples) |

- The after-run was 3.8 min longer, with the machine 5 points busier from the other two lanes. So these two runs do not show a speed-up from the warm-up.
- The warm-up costs 23 to 76 s at the start.
- What it removes is the first-visit build inside a test's waits. These two single runs cannot measure that against the load difference.

## Concerns

1. **Under the extra synthetic load (two `tsc` loops on top of both lanes, CPU 97 to 100%), `pipelines-tasks.spec` still failed 3 times in its second 5x run.** These are waits on a server action and the refresh after it, not on a first build:
   - `:86` "Water heater swap" link not shown 5 s after creating the deal;
   - `:191` "$5,000.00" not shown 5 s after the edit;
   - `:248` "Send Pat the quote" still open 5 s after completing it.
   - The warm-up cannot help these. They passed in both gate runs at natural load.
   - Not fixed. Left for a ruling: a page-load budget on post-action waits, or e2e on a production build.
2. The warm-up adds 23 to 76 s to every e2e invocation, including single-spec runs.

# Fix round 1

**Status: DONE.**
- Every finding from `task-92-12-review.md` is fixed: I1, M1, M2, M3, M4, N1.
- The full e2e passed on its first run: **390/390**.
- `feat/lane2k` is pushed: b43f908c..696bd463.
- `demo:reset` was run: Trifecta Demo, 6 clients, 162 contacts, 159 deals.

## Commits (on b43f908c)

| Commit | Finding | What |
|---|---|---|
| c6c656e9 | I1 | The tax line keeps two lines' room below 640 px (`max-sm:min-h-13`, 52 px, one line from 640 px), with a `ponytail:` line naming the ceiling. The position check is a helper, `steadyWhileLoading`, run at 390 with no rates (test 88), and at 390 with two rates and at 1440 (the repeat test) |
| ddafefd3 | M1, M2 | Warm-up: a 5xx answer, or a row it added to `public.app_errors`, stops the run with the pages named. Limits: 30 s per page and 120 s in all, each with its reason. A page past its limit, or the pages left at the overall limit, are named in a warning and left to their specs. The log names the slowest page |
| ef40180f | M3 | For each of the 8 link kinds: a host of 255 gives one scheme link; a host of 256 gives "https://hhh" plus the bare pattern's words. Pinned in the TS unit test and in `send_gate.test.sql` (plan 123 → 124) |
| 48fb4e23 | M4 | Send again: a finished send moves focus to its status line (`tabIndex -1`), and a refused one back to the button. This happens in an effect after React draws the change. `signing.spec:140` checks the status is focused after the refresh |
| 696bd463 | N1 | `loading.spec`: the Settings loading words are checked exactly after the `waitFor` |

## Proofs

**I1, with the old reserve put back** (`invoice-editor.tsx` from c6c656e9^, which is `min-h-6` only):
- Test 88 at 390, no rates: **FAILS**, Repeat y 610 → 626 (16 px, the review's case).
- Repeat test at 390, two rates: **FAILS**, y 610 → 638 (28 px). For this run, test 88's first check ran at 1440 so the serial spec could reach the repeat test; that edit was reverted.
- With the fix, both pass, and so does the check at 1440.

**M1:** two temporary pages under `(app)`, one that throws and one that throws behind a `loading.tsx`.
- The warm-up stopped the run:
  - "/zz-warm-throw answered 500";
  - "/zz-warm-throw recorded Error";
  - "/[token] recorded Error". That row is the loading page: the error scrubber turns path segments of 20 or more characters into `[token]`, and real routes are recorded by their pattern.
- The pages and their 2 `app_errors` rows (1322, 1323) were removed afterwards.
- A stale `.next/dev/types` entry for those pages then broke typecheck. I deleted `.next/dev/types` as the brief allows, and typecheck passed.

**M2:** the warm-up took 38 s (slowest page 2.8 s) and 27 s (slowest 1.7 s); neither limit tripped. The limits' messages are code paths that were not set off.

**M3:**
- TS: 8 mutants, each with one scheme pattern's cap set back to `\S*`. **8 of 8 fail** the new test.
- SQL: the live `redact_text` with the pay cap removed (inside the test's transaction) **fails** the new check (have "[payment link]" at 256).

**M4:** `signing.spec:140` passes with focus on the status line after the refresh.

## Gate

| Item | Result |
|---|---|
| Unit, the redact files (`redact`, `links`, `webhooks-send`) | 27/27 |
| test:db, the redact files (`send_gate`, `sensitive_guard`, `signing`, `email_and_alerts`, `team_alerts`, `invoices_run`) | 6 files, 390 tests, PASS |
| typecheck | PASS (after the stale-types deletion above) |
| lint | 0 errors, 2 warnings (`.superpowers`, not mine) |
| e2e `invoices`, `signing`, `document-link` | 23/23. C99's check runs at 390 and 1440 inside `invoices.spec`; the other tests run at their own sizes |
| Full e2e, once | **390 passed, 0 failed** in 41.8 min (wall 2,509 s; warm-up 27 s). CPU averaged 90.4% (41 samples) |

**Open item: "at 390 and 1440".** I did not run the three specs whole at both widths. Many tests use the desktop sidebar, so a 390 run of the whole spec would fail for reasons unrelated to this task. The widths are covered by the C99 checks above and by the specs' own 390/375/1440 tests.

# Fix round 2

**Status: DONE.** `feat/lane2k` is pushed (696bd463..42da656f), and `demo:reset` was run.

| Commit | Finding | What |
|---|---|---|
| 42da656f | R1-I1 | The repeat test (`invoices.spec.ts:445`) gets `test.setTimeout(60_000)`. The comment names the cause: two deliberate 5 s holds of the editor's options (the C99 checks at 390 and 1440), plus the page builds of a run under load |
| 42da656f | R1-M1 | `TOTAL_MS` stays 120 s (Ruling EN262). Its comment now says why: one warm-up under load took 63 s, so a 60 s limit would trip on a healthy run |

**Proof: `invoices.spec.ts` ×5 under load.** The load was the other two lanes plus two `tsc --noEmit` loops; CPU averaged 99.96% (24 samples).
- Result: **40/40 passed** in 12.7 min.
- The repeat test took 29.1, 30.6, 30.7, 28.4 and 28.9 s. Two of the five would have run out of the old 30 s budget; all five are well inside 60 s.
- The warm-up took 112 s in this run (slowest page 11.6 s, `/clients/0/funding/lenders`). That is close to its 120 s limit, which did not trip.
