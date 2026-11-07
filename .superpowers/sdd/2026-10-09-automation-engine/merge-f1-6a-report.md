# Merge F1-6a report (lane 2, EN658, EN659, EN663, EN664)

**Status: green after two test-path fixes.** The whole merge gate ran on df83bc81 (rerun 2, EN659). Everything that failed failed
under machine load and passed alone, except one invoices e2e test. That test hit two real problems, fixed in 49794899 (EN663) and
5a142e6d (EN664). The scoped specs then passed: 8 specs, 78 of 78 tests. Nothing was pushed to feat, main or staging; the controller
fast-forwards feat.

## Refs

- **Head:** `5a142e6d39e40421a7043df3520e683ecad68de1` (5a142e6d) on `feat/lane2-f1-6a`, lane 2 (`Worktrees\lane2`).
- **Commits on top of origin feat 33368150:**
  - the F1-6a commits up to df83bc81 (rebased onto 33368150 in EN658);
  - `49794899` test(e2e): F1-6a merge gate (EN663): invoices.spec's Money region is matched exactly;
  - `5a142e6d` fix(funding): F1-6a merge gate (EN664): Go to Invoices opens More and brings Invoices into view.
- **Base:** origin `feat/automation-engine` = 33368150 (Merge F1-1), an ancestor of HEAD, so feat can fast-forward.
- **Backup:** `origin/feat/lane2-f1-6a-b` fast-forwarded df83bc81..5a142e6d, no force.
- **Package:** `task-f1-6a-package-fix-2.diff` (df83bc81..5a142e6d, 4 files, +29 -5).
- **Migration:** none (404 migrations on reset, the same as Merge F1-1).

## Earlier runs that died (not the code)

1. **First gate (old session, before 14:50Z):**
   - test:db 206/11,809 and unit 405/9,692 passed.
   - Integration then crashed with "Worker exited unexpectedly with exit code 3221225794" (0xC0000142, a Windows process-start failure) in calendars.test.ts, as the old Claude session closed.
2. **Rerun 1 (EN659), lock taken 14:52:21Z:**
   - Reset, seed:packs, gen:types, test:db 206/11,809 and unit 405/9,692 passed.
   - The Claude app restarted at about 14:57Z and Docker Desktop died with it. Integration then failed calendars.test.ts 4 of 12 with "TypeError: fetch failed" (the local API was gone).
   - The controller stopped the script and removed the lock, and the run was voided.

Neither failure involves F1-6a code: one was the session ending, the other the stack going away.

## Gate, rerun 2 (EN659), head df83bc81

- Lock "lane 2 Merge F1-6a gate rerun 2 EN659 (feat/lane2-f1-6a df83bc81)": taken at 15:18:42Z, after lane 1's F1-2a scoped gate let it go. Released at 19:01:19Z.

| Step | Result | Time (Z) |
|---|---|---|
| db reset | 404 migrations | 15:18:56–15:19:29 |
| seed:packs | 14 new packs | 15:19:30 |
| gen:types | line endings only; file restored, not staged | 15:19:32 |
| test:db | Files=206, Tests=11,809, PASS | to 15:23:04 |
| unit | 405 files, 9,692 passed | to 15:23:43 |
| integration (NODE_OPTIONS=--max-old-space-size=4096) | 122 files, **1,249 of 1,251**; 2 failed in receptionist-knowledge.test.ts (below) | 15:23:44–16:07:02 |
| typecheck (.next cleared first) | exit 0 | 16:07:10 |
| lint | 0 errors; 2 warnings, both in the untracked `.superpowers` mock-src files | 16:07:44 |
| build (.next cleared first) | exit 0, compiled in 12.6 s, 37 static pages | 16:08:48 |
| demo:seed | exit 0 | 16:09:09 |
| e2e run 1 (NODE_OPTIONS unset, .next cleared, port 3200 free) | 575 tests: **535 passed, 8 failed, 32 did not run**, 1.6 h; warm-up 120/120 in 60 s | 16:09:10–17:47:21 |
| e2e run 2 | **568 passed, 3 failed, 4 did not run**, 1.2 h; warm-up 120/120 in 116 s | 17:47:21–19:00:44 |
| npm audit --omit=dev | 0 vulnerabilities | 19:00:45 |
| demo:reset | exit 0 | 19:01:00 |
| worktree after | 0 changes; port 3200 free | 19:01:00 |

- **Integration failures:**
  - `receptionist-knowledge.test.ts` "the refresh reads the pages due…": a 30 s test timeout.
  - "loadKnowledge: the facts read live…": a `supabase db query --local` insert died at "Connecting to local database...".
  - F1-6a touches no receptionist, knowledge or calendar file.
- **e2e run 1 failures:** booking-pay:202 (axe timeout), business-audits:89 (URL wait), invoices:273, outreach-sending:187 (click timeout), plans:508 (timeout), receptionist-knowledge.spec:199 (dialog still visible), team:70, twilio:41.
- **e2e run 2 failures:** business-credit:134 (one extra "Score on file" item in the list), calls-transcripts:87 (timeout), invoices:273.
- **Only invoices:273 failed in both runs.** Every other test failed in one run and passed in the other.

## Reruns alone (quiet machine)

| Rerun | Result | Lock (Z) |
|---|---|---|
| `receptionist-knowledge.test.ts` (integration, alone, CPU 32%) | **3/3 passed** in 15.4 s | 19:11:33–19:12:04 |
| `business-credit.spec.ts` (EN663) | **3/3 passed** (1.0 min) | 19:16:41–19:21:35 |
| `calls-transcripts.spec.ts` (EN663) | **2/2 passed** (1.0 min) | same lock |

## The two invoices problems (invoices.spec.ts:273, "a funding fee line is invoiced in one click…")

1. **Name clash (EN663).**
   - `getByRole('region', { name: 'Money' })` (line 277) is not exact. It also matched F1-6a's headline region (`headline-card.tsx:30`), named "Closing. Mark funded when the money lands." (`headline.ts:104/108`), so strict mode failed.
   - F1-6a had already made `plans.spec.ts:733` exact, but this spec was not in the fix round's 16.
   - Fix 49794899: `{ name: "Money", exact: true }`.
2. **Invoices folded under More (EN664).**
   - With the clash gone, line 281 found no `region "Invoices"`. On the funding route, F1-6a puts Invoices inside the folded More block (`funding-deal-view.tsx:416`, `phase.tsx` `hidden={!open}`).
   - The fee block still told staff "Send it from Invoices on this page", so it pointed to a section they could not see.
   - Fix 5a142e6d:
     - `MORE_PARTS` gains "invoices", so `#invoices` opens More and scrolls to `invoices-heading`.
     - `MoneySection` shows a "Go to Invoices" link (`href="#invoices"`, `inline-flex min-h-6`, a 24 px target, the plain underline style) on the invoice line and after the "Invoice this fee" message. The MONEY_WORDS copy is unchanged.
     - invoices.spec presses the link and expects the Invoices heading in view.
   - No DOM id was added: MoneySection renders only in the funding route branch (`page.tsx:576`).
   - Tests:
     - New unit test (exactly one `#invoices` link with `min-h-6`; no fee, no link): failed first 1 of 38, now 38/38.
     - Mutant (drop "invoices" from MORE_PARTS): invoices:273 fails at `toBeInViewport()`, so it is killed.

## EN664 checks

- Whole unit suite 405 files / 9,693 passed (19:27:27Z).
- With .next cleared: typecheck exit 0, lint 0 errors (the same 2 `.superpowers` warnings), build exit 0 (13.7 s).
- **Lock** "lane 2 Merge F1-6a EN664 specs (feat/lane2-f1-6a 49794899+fix)": 19:31:32Z–19:47:20Z, taken after CPU samples 26/25/26/12% with no game running. Lane 1 took it at 19:47:25Z.
- **Specs**, each run alone (NODE_OPTIONS unset, .next cleared after the mutant run):

| Spec | Result |
|---|---|
| invoices | 8/8 (2.6 min) |
| plans | 27/27 (2.6 min) |
| funding-deal | 9/9 (1.3 min) |
| funding-money | 8/8 (1.4 min) |
| funding-hq | 4/4 (1.5 min) |
| submissions | 12/12 (2.3 min) |
| client-messages | 1/1 (54.5 s) |
| document-link | 9/9 (1.3 min) |
| **Total** | **78/78**, axe checks included |

- demo:reset exit 0; worktree clean after the commit; port 3200 free.

## CPU (cpu.log, a sample every 60 s, rerun 2: 211 samples)

| Window | Median | Min | Max |
|---|---|---|---|
| Whole gate | 85% | 3% | 100% |
| Before 15:52Z | 34% | 3% | 64% |
| Integration | 40% | 3% | 100% |
| e2e run 1 | 97% | 42% | 100% |
| e2e run 2 | 76% | 35% | 100% |

- Valorant (valorant-win64-shipping, with its vgc service) ran from about 15:52Z: it is in 99 of the top-5 lists taken at 90% or more, usually first. It was last seen at 18:14:07Z and was gone by 19:01Z.
- The load explains the timeouts and the flakes above. No process I did not start was stopped.

## Odd things

- The Claude app restart at 14:57Z ended rerun 1 and my first monitor tasks.
- A leftover `tail -F` from an expired monitor (pid 263555) was refused at first by the auto-mode classifier, then stopped later (EN663).
- business-credit:134's extra list item in run 2 passed alone. Watch it if it comes back.
