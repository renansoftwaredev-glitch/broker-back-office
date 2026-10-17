# Task 92-12 review: flaky and false-pass tests (lane 2)

- Branch `feat/lane2k` at b43f908c, base d077a605, in `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2` (563xx, app 3200).
- Read: the brief, the plan rows (C76, C86, C90, C94, C95, C96, C99, C116, C127, C128, C129, C133, C139, what-if), the report with its pre-review round, and the package diff (22 files).
- Every mutation was reverted. At the end the tree equals b43f908c; the only untracked item is the `design/built/33/` folder that was there before.
- Nothing was committed or pushed.
- Housekeeping: my throwing test pages wrote two `app_errors` rows (1320, 1321). I deleted exactly those two. The e2e runs left no `E2E%` clients and no `e2e-%` users.
- Unit/SQL runs and e2e runs never overlapped.

## Verdicts

- **Spec: met except for one gap.** At 390 px, C99's "nothing shifts" is not true: Repeat still moves 16 px when the editor's options arrive (I1).
- **Quality: Needs fixes.** 0 Critical, 1 Important, 4 Minor, 1 Nit.

## Answers to the five checks

1. **Root causes.** Each row names a cause, and the fix acts on it:
   - C76, C96, C139, estimates:89, pipelines:139: wait for the menu or sheet before keys or negative checks.
   - C94/C128: focus taken in a ref callback, not a requestAnimationFrame.
   - C90: backdate `since`.
   - C95/C129: digits only.
   - C116: shown not to be a race. 0.8^20 = 1.15% of id sets put all 20 contacts on the 80% path, and the loop rules that case out.
   - what-if: the pack fixture is read once.
   - C127: a bounded run.
   - C133: a relative check.

   Every timeout that was raised states its cause: `PAGE_LOAD_MS` in `loginWithMfa`, `createClientInUi`, partners:172/214 and signing:162/165; the 15 s first-build waits in `loading.spec`; the 15 s Title wait behind the 5 s slow header. **The one raised timeout with no stated cause is the warm-up's 180 s per request (M2).**
2. **False passes: both verified by mutation.**
   - C90: with the bug put back, the new test fails and the old test passes. So the old test was a false pass.
   - C99: with the old editor, the position check fails at `invoices.spec.ts:437`, y 501.5 → 481.5.
3. **Product fixes:**
   - **Signing:** "Sent again" survives the refresh. With the old list put back, the test fails.
   - **C127:** the cap is 255 in both twins: 8 scheme patterns each, and the live database function has it.
     - The two twins gave identical output on 15 inputs.
     - Postgres refuses `{0,256}` ("invalid repetition count(s)").
     - Every token link the app builds is `appUrl()` + `/<marker>/<token>`, so the part before the marker is APP_URL's host and port. A DNS name is at most 253 characters, so every real pay, signing and document link is inside 255.
     - Hosts of 256 and 300 characters still lose their tag through the bare pattern. Only "https://aaa…" stays.
     - The migration is `20261015224907`'s `redact_text` body with only the 8 scheme lines changed. The revoke is restated.
   - **C99:**
     - At 1440: usable. The dialog sits at y 45, is 645 px tall, needs no scrolling, and Save draft is visible.
     - At 390: usable. The editor is full screen, Save draft can be reached by scrolling, and there is no horizontal overflow.
     - **But at 390 Repeat still shifts (I1).**
4. **Warm-up (EN258):**
   - It runs once per invocation, in global setup.
   - If the server is down, it fails loudly: Playwright's webServer wait comes first, and neither `loginWithMfa` nor `request.get` is guarded, so a refused connection rejects `Promise.all` and the setup throws.
   - **A page that errors** is logged and the run carries on. A page behind a loading boundary returns 200 even when it throws, so the warm-up never sees it (M1). Neither case hides the error from a spec that visits the page.
   - **It adds 23 s and 24 s** in my two runs. The report's first run took 76 s, and there is no total cap (M2).
5. **No assertion is weakened**, apart from:
   - C133's absolute 300 ms bound, which became relative (the brief allows this);
   - its "Loading X" check, which went from exact to substring (N1);
   - the partners alert filter, which is justified (Next's empty route-announcer alert).

   The other changes add checks or keep them: C76 and C96, the C139/estimates/pipelines menu-first waits, C90, signing, and C95's event count by type and id. The check removed in C116 is guaranteed by the loop before it.

## Findings

### Critical
None.

### Important

**I1. C99: the editor still shifts on a phone.** `src/components/invoice-editor.tsx:461-462`
- **What I measured.** A temporary spec, at 390×844, held the options back with `x-test-slow-render: 5000`. Repeat's box was y 610 before the options arrived and y 626 after.
- **Cause.** The line reserved for tax is `min-h-6` (24 px). At 390 px, "No tax rates yet. Owners and admins add them in Settings → Payments." wraps to two lines, so "How it is paid" moves down 16 px. Screenshots: `390-loading.png`, `390-top.png` in the review scratchpad.
- **Same at any width.** Several rates plus "Prices include tax" wrap onto a second line in the same way (up to 10 rates are allowed).
- **Why the test misses it.** The C99 test checks only at Playwright's default 1280×720.
- **Failure scenario.** On a phone, a client with no tax rates opens New invoice and taps Repeat while the options load. The row moves 16 px under the finger, so a tap on Repeat's upper half lands above it and is lost. This is the product bug C99 was meant to remove.
- **Fix.**
  - Reserve the words' height on small screens, for example `max-sm:min-h-10`, or a placeholder line with the same words before the options arrive.
  - Run the test's before/after check at 390 too.

### Minor

**M1. The warm-up's server-error check logs only, and cannot see pages that stream.** `tests/e2e/global-setup.ts:49-50`
- **What I tried.** Two temporary pages that throw.
  - `/review-throw`: logged as "server errors: /review-throw 500", and the run went on.
  - `/review-throw-loading`, which has a `loading.tsx`: answered 200, and the warm-up said nothing.
  - `onRequestError` wrote both errors to `app_errors`.
- **Reach.** 38 of the 82 warmed pages have a loading state.
- **Failure scenario.** A page that no spec visits starts to throw on every request, for example a settings page behind its loading state. The gate goes green, and the setup prints only "Warmed 82 pages in N s". The report's "with no server errors" is weaker than it reads.
- **What it does not do.** It never makes a failing spec pass.
- **Fix.** Count the `app_errors` rows before and after the warm-up and throw on new ones. That catches streamed errors too. Optionally, also throw on any 5xx.

**M2. The warm-up has no time cap, and its per-request timeout has no stated cause.** `tests/e2e/global-setup.ts:49`
- **Timings.** 23 s and 24 s in my two runs. 76 s in the report's first run (cold Turbopack cache under load), which is over the one-minute budget.
- **Timeout.** Each request may take 180 s, and nothing says why.
- **Failure scenarios.**
  - A cold cache on a busy machine adds more than a minute to every e2e invocation, single-spec runs included.
  - A route that hangs holds the setup for 3 minutes before it fails.
- **Fix.**
  - Give the warm-up a total deadline of about 60 s. When it passes, stop warming and log which pages were skipped.
  - State the per-request budget's cause, or lower it.

**M3. The C127 test does not pin the cap.** `tests/unit/automation/redact.test.ts:62-70`
- **The first check passes without the cap.** The 43-character tag gate makes the 49 KB no-tag case fast with or without the cap, so its `< 100 ms` tests only the gate.
- **Mutations:**
  - All eight caps removed, gate kept: caught only by the output-shape check, and the run takes 4 ms.
  - Only the `/pay/` cap removed: the test passes 7/7 (run twice). That one pattern then costs 140 to 224 ms on 49 KB.
- **Failure scenario.** A later edit drops one cap, the suite stays green, and the slowness that C127 fixed comes back on values that hold a tag.
- **Fix.** Add a tagged value that matches no link, `"http://".repeat(7000) + "x" + tag`. With the fix it takes 30 to 43 ms, so a `< 100 ms` bound fits. Or assert that every scheme pattern's source has `\S{0,255}`.

**M4 (existed before this task, in a component it touched). Focus falls to the page after Send again in the documents list.** `src/components/signing-buttons.tsx:38-45`
- **What happens.** The refresh removes the focused button.
  - The words now stay in `role="status"`, so a screen reader hears them.
  - A keyboard user's focus goes back to the top of the page (WCAG 2.4.3).
  - Before this change the whole component went, so the focus loss is not new.
- **Fix.** When the button leaves, move focus to the status line (`tabIndex={-1}`), as the invoice notices do.

### Nit

**N1.** `tests/e2e/loading.spec.ts:119`: `filter({ hasText: \`Loading ${inside}\` })` is a substring match; the old check was an exact `toHaveText`. Assert the exact text after the `waitFor`.

## Mutations tried (each reverted)

| # | Mutation | Result |
|---|---|---|
| 1 | C90: the trigger's keep branch replaced by `if false`, inside the test's transaction | New test FAILS #2 (have 10-16, want 10-15). Old test (d077a605) with the same bug PASSES 10/10, so it was a false pass. Rolled back; the function was checked unchanged afterwards |
| 2 | C99: `invoice-editor.tsx` from d077a605 | `invoices.spec:421` FAILS at :437 (y 501.5 → 481.5) |
| 3 | Signing: `signing-events.tsx` from d077a605 (the old conditional render) | `signing.spec:140` FAILS at :162 (saw "Sending…", then the status element was gone) |
| 4 | Warm-up: a throwing page, plus a throwing page with `loading.tsx` | First: logged "server errors: /review-throw 500", run continued. Second: 200, not logged. `app_errors` had both (M1). Pages and rows removed |
| 5 | C127: `redact.ts` from d077a605 | New test FAILS (1380 ms > 100) |
| 6 | C127: all eight caps → `\S*`, tag gate kept | FAILS on the output shape only (4 ms) |
| 7 | C127: only the `/pay/` cap → `\S*` | PASSES 7/7, twice (M3) |
| 8 | C95: P-0001's code forced to start "fee" | With the digits line: 78/78. Without it: #56 FAILS |
| 9 | C127 twins: 15 inputs through TS `redact` and SQL `redact_text` (real link shapes, hosts of 255/256/300 chars, host with port, 49 KB run, `%2F` form, glued links, href pairs) | Identical outputs. `{0,256}` refused by Postgres. Worst case with a tag: 26 to 43 ms |
| 10 | C99 usability: a temporary spec at 1440×900 and 390×844 (deleted afterwards) | 1440: dialog at y 45, 645 px tall, no scrolling, Save visible. 390: full screen, Save reachable, no overflow. Repeat y 610 → 626 (I1) |

**Not mutation-checked:**
- C76, C86, C94/C128, C96, C133, C139: their failures need CPU load, so a mutation run without load proves nothing. I reviewed them by reading:
  - the ref-callback focus matches `StatusButton` in the same file;
  - React's batching makes the post-send `close()` one render.
- C116: checked by its arithmetic.
- The warm-up's use of the pages' client scripts: not measured. It requests the HTML only. If Turbopack compiles client chunks lazily, the first browser visit still pays for them.

**Disclosed deviation, accepted:** the e2e 5x proofs ran under CPU load, not beside `test:int`. The two collide on "the single non-demo agency" (report, finding 2). That collision is a test-isolation gap worth its own row.

# Re-review 1 (fix round 1: b43f908c..696bd463)

- Scope: the package `task-92-12-fix-1-package.diff` (8 files) and the report's "Fix round 1" section.
- I ran four e2e runs, one at a time, at about 98% CPU (the other lanes were busy).
- Every mutation was reverted. At the end the tree equals 696bd463, apart from the `design/built/33/` folder that was there before.
- Housekeeping:
  - My throwing pages wrote two `app_errors` rows (1326, 1327). I deleted exactly those two.
  - No `E2E%` clients and no `e2e-%` users are left.
  - `.next/dev/types` has no entry for my temporary pages.

## Verdict: Needs fixes
0 Critical, 1 Important (new), 1 Minor. All six findings of the first review are fixed, and each one was checked by mutation (below).

## Findings

### Important

**R1-I1 (new). The repeat test now runs out of its 30 s.** `tests/e2e/invoices.spec.ts:445-477`
- **Cause.** Fix round 1 runs `steadyWhileLoading` twice in this test (lines 450 and 454). Each run holds the editor's options for 5 s on purpose, so 10 s of every run is fixed hold. The test keeps Playwright's default 30 s budget.
- **What I saw:**
  - Run A: **FAILED**, "Test timeout of 30000ms exceeded" at :475. The snapshot shows "Stop repeating ACME-0008" still `[disabled]`, so the action was in flight and only the budget ran out.
  - Run D: passed in 26.6 s, which is 89% of its budget.
- **Same pattern elsewhere.** Test :106 gained one hold and took 20.7 s.
- **Failure scenario.** A full-suite gate on a busy machine fails on its first run on this test. That is the outcome Task 92-12 exists to remove.
- **Fix.** Either:
  - give the test a stated budget, `test.setTimeout(60_000)`, because the two 5 s holds are deliberate; or
  - measure 1440 where an editor is already held, so the test has one hold, not two.

### Minor

**R1-M1. The warm-up's overall limit is two minutes, not one.** `tests/e2e/global-setup.ts:45`
- **The limit.** `TOTAL_MS = 120_000`. With a page already in flight (up to `PAGE_MS`, 30 s) and the 2 s pause, the worst case is about 2.5 minutes.
- **What I saw.** The warm-up took 63 s, 46 s and 45 s in my runs, so 63 s was already over a minute.
- **Failure scenario.** On a cold cache, every e2e invocation, single-spec runs included, can start up to 2.5 minutes late. The budget was "at most a minute".
- **Fix.** Either `TOTAL_MS = 60_000`, or a ruling that accepts two minutes.

## The first review's findings, checked

| Finding | Check | Result |
|---|---|---|
| I1 at 390 and 1440 | Temporary spec: Repeat's box before and after the options arrive, with 0 and 2 tax rates, at 390, 1440 and 360 px | Fix: all six cases steady; tax block 78 px on a phone, 50 px at 1440. **Old reserve put back** (`c6c656e9^`): 390 and 360 move 16 px in both rate cases, 1440 steady. Tests :106 (390, no rates) and :445 (390 with 2 rates, then 1440) hold the check and passed in runs A and D |
| M1 warm-up 5xx and `app_errors` | A plain throwing page, plus one behind a `loading.tsx` | The setup **throws** and the run stops (exit 1, 44 s): "/review-throw answered 500", "/review-throw recorded Error", and "/[token] recorded Error" (the streamed page; the app scrubs any segment of 20+ characters, and no real static segment is that long). Run again with the rows already there: caught again (count 2, `updated_at` bumped by the trigger) |
| M2 limits | `PAGE_MS` 1.5 s, `TOTAL_MS` 6 s, and a page that sleeps 4 s | The slow pages are named in a warning; the pages not warmed are listed at the limit; the run carries on and its test passes. A refused connection is not a timeout, so it rethrows (read in the code) |
| M3 the 255 pin, per pattern | TS: `/pay/` uncapped; `/d/` cap widened to 300. SQL: `/u/` uncapped (inside the test's transaction) | TS fails "pay at 256" and "d at 256". SQL fails #108. Baselines: TS 8/8, `send_gate` 124/124. The live function was unchanged after the rollback |
| M4 focus after Send again | `signing-buttons.tsx` from `48fb4e23^` | `signing.spec:140` FAILS at :168, `toBeFocused` (received inactive). With the fix it passes (run A) |
| N1 exact words | `PartSkeleton`'s words changed to "Loading settings tab" | `loading.spec:99` FAILS at :122, the exact check (the substring wait matched first) |

**Nothing else newly broken in the diff.**
- The focus effect runs after the batched render that follows the `await`.
- A refused send's button was disabled while it sent, so focus goes back to it.
- `steadyWhileLoading` checks its own preconditions: the "no rates" words, and the "City tax" checkbox.
- Repeated errors are detected through the `set_updated_at` trigger on `app_errors`.

**Out of scope, noted only.** `app_errors` holds stream errors ("PassThrough.<anonymous>") on the workflows, deal and proposal pages, dated 00:55 to 01:09 UTC. That window is the implementer's full e2e run, outside the warm-up's window.
