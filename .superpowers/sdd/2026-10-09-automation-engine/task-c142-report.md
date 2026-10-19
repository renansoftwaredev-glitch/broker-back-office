# Task C142 (polish sweep): implementer report

**Status:** DONE_WITH_CONCERNS (one concern: the first full e2e run had 2 failures that my item (p) caused in test locators. I fixed the locators and re-ran the two files, 15/15. I did not re-run the whole suite.)

**Branch:** `feat/lane2y`, from `origin/feat/automation-engine` 66330ff5. Pushed (`origin/feat/lane2y` = ff4694cd). No migration. The skip-worktree edits (`supabase/config.toml`, `demo-safety.test.ts`) were not staged and are still in place.

## Commits

| Hash | Items |
|---|---|
| a632f371 | (a), (b) |
| 28d6bed7 | (d) |
| e85f7127 | (f) |
| 1cb6aa9e | (c), (r) |
| 5547b2c2 | (i) |
| 98748dc1 | (j), (k), (l), (n) |
| f4813821 | (m) |
| 415b20a1 | (p), (s) |
| ff4694cd | (p) follow-up: e2e locators |

## Per item

| Item | Result | What / where | Test |
|---|---|---|---|
| (a) ", so it tries again" on final failures | **Fixed** | `finalText` replaces `reasonText` where nothing tries again: `signing/bulk.ts` (failed, skipped, blocked rows; a held row keeps the words), `signing/state.ts` (only when `last_decision = block`; a pending hold is still true, as the 92-10b re-review noted), `automation/load.ts` set-aside events, `automation/test-run.ts` "Would fail" and "Would not send" | New cases in `bulk.test.ts` and `test-run.test.ts`; both fail on the old code. The `load.ts` line is a one-word swap with no unit test (the loader needs the database). |
| (b) `step.ts` comment with the old step name | **Fixed** | "Send a document to sign" (now at line 841) | none (comment) |
| (c) pinned-bar scroll padding | **Fixed** | `globals.css`: `html:has([data-pinned-bar])` 6rem → 7rem (a 12 px margin above the about 97 px bar with "Nothing to publish") | none (CSS; workflows.spec passed) |
| (d) "not a choice that is not available" | **Fixed** | `step-card.tsx` ConditionSets: a missing `run.trigger` value reads "a trigger it no longer has", as the gallery does | `step-card-words.test.ts` updated; it fails on the old code |
| (e) stale `222251` comment in `20261017031645` | **Still applies, nothing to do in this task** | No migration here re-creates `conversation_list`, and the migration must not be edited. Note: 204337 and 204340 already re-created it without the note. Carry: the next `conversation_list` migration should say that 031645's header names the old 222251 file. | — |
| (f) "Save it in" reloads on every arrow key | **Fixed** | `SaveIn` (`workflow-folders.tsx`) uses `useSelectCommit` plus the shown-choice state, as `FolderSelect` does | workflows.spec: ArrowUp leaves the address alone for 600 ms, Enter changes it, a pointer pick goes at once (passed in the full e2e) |
| (g) 89 "Error: aborted" lines in design.spec | **Checked; nothing to fix** | Alone on this branch: design.spec 41/41 and 63 `Error: aborted` lines, i.e. 21 aborted requests with 3 log lines each (`Error: aborted`, then `uncaughtException` twice, ECONNRESET). This run is the base for these pages, since none of C142's changes touches them. They are `next dev` logging requests the browser dropped when a test navigated away. They cluster around the board, settings and long-client-name page loops, the server stays up, and no test fails. | — |
| (h) `useSelectCommit` mutable object in `useState` | **No longer applies** | I tried `useRef(...).current`. eslint `react-hooks/refs` (plugin 7.1.1) refuses it: "Cannot access refs during render… Passing a ref to a function may read its value during render". The `useState` holder is the form the linter allows. Reverted. | — |
| (i) draft estimate "This invoice changed meanwhile" | **Fixed** | `saveInvoiceDraft`, both places: `changedWords(data.kind)` | New int test in `payments-estimates.test.ts` (another tab claims the draft between read and write); it fails on the old code |
| (j) >50 mentions shown as the 5,000-character words | **Fixed** | `mentioned()` in `actions/conversations.ts` refuses more than 50 under the box: "Mention 50 people or fewer in one note" (the database cap stays) | New int test in `conversation-notes.test.ts` (51-member team mocked); it fails on the old code |
| (k) bulk toolbar: every control in the Tab order | **Fixed** | `inbox-list.tsx`: roving tab stop. A `rove()` helper keeps one control at `tabindex=0` (the last one focused, else the first), it runs after every render and on focus, and arrow keys move it | conversations.spec 390 test: one `[tabindex="0"]`, Tab leaves, Shift+Tab comes back to Unstar (passed) |
| (l) same bulk result twice not re-announced | **Fixed** | `act()` clears the status before its await, as run-log.tsx does | none (an announcement cannot be checked in e2e) |
| (n) "all" re-read overtakes the person's own search or Load more | **Fixed** | The live handler notes `latest.current` before its awaits. After them it re-runs the search only if no fetch is in flight (`fetching` ref, not the stale `busy` state) and the ticket has not moved | No new test: it is a race between two awaits and has no deterministic e2e. conversations.spec passed |
| (o) EXPLAIN pgTAP runs a hand copy of the gate | **Kept as is** | The reviewer judged it "Fine as is". EXPLAIN of the function call shows only a Function Scan, so the inner plan cannot be seen there. The reads counter and the `prosrc` pin are the real proof. | — |
| (p) `role=status` with `empty:hidden` (other places) | **Fixed** | `empty:hidden` → `empty:sr-only` on the 5 listed (move-next-button, new-deal-dialog, new-invoice-button, results-email-toggle, subscription-list) and on 2 more polite regions of the same kind (contact-appointments, invoice-list `aria-live`). Side effect: the board page now has two status regions, so two e2e tests that used a bare `getByRole("status")` hit strict mode. Fixed in ff4694cd (filter / `.last()`). | crm-flow + pipelines-tasks 15/15 after the fix |
| (q) watch: note @mention keystroke race | **No failure in 3 runs** | Root fix already on feat: C152's `flushSync` insert with the caret set synchronously (`composer.tsx` `insert`). `-g` run `--repeat-each=3`: 6/6 together with (t). It also passed in the full e2e. | — |
| (r) save-bar focus helper scroll-container-proof | **Fixed** | `offer-form.tsx`: `target.scrollIntoView({ block: "nearest" })` instead of `window.scrollBy`. `globals.css`: the sticky-bar room moved from `html` scroll-padding to `scroll-margin-bottom` (5.5rem; 9rem under 48rem) on the form's controls outside the bar | plans.spec "tabbing down an open plan…" at 1440 and 390 passed in the full e2e |
| (s) hidden Twilio row's question | **Fixed** | `connections-panel.tsx`: "Disconnect Twilio texting? Texts through Twilio stop. Your numbers stay in your Twilio account." | none (copy) |
| (t) watch: "/" saved-replies picker 0 options | **No failure in 3 runs** | Same C152 root fix ("' /' found no saved reply" was its case) | — |
| (u) watch: connectors-twilio health-count tests | **No failure in 3 runs** | `connectors-twilio.test.ts` alone 3×: 34/34 each (40 s per run, CPU 38–49%). The failures seen before came from a 5 s poll at 99% CPU. | — |
| (v) | done in C158 | — | — |

## Gate (one lock, 21:40:17 to about 22:54, taken with an exclusive create; it named lane 2 before every step and was removed at the end)

| Step | Result |
|---|---|
| watches (u) ×3, (q)+(t) `--repeat-each=3`, (g) design.spec | 34/34 ×3; 6/6; 41/41 (63 aborted lines) |
| demo:reset | ok |
| test:db | 6841/6841 (140 files), PASS |
| unit | 5715/5715 (253 files) |
| int | 790/790 (78 files) |
| typecheck | clean |
| lint | 0 errors (2 warnings, both in `.superpowers` mock files, not this task's) |
| build | ok |
| gen:types | no content diff (line endings only; restored) |
| full e2e | **407 passed, 2 failed, 11 did not run** (39.5 min; CPU 68% at the start of the watches). Both failures were strict-mode `getByRole("status")`, caused by (p) (see above). |
| e2e after the locator fix | crm-flow + pipelines-tasks: 15/15 (both whole files, so the 11 that did not run ran too) |
| demo:reset | ok, after each e2e |

## Deviations

- (p) also covers 2 `aria-live` regions with the same `empty:hidden` defect (contact-appointments, invoice-list). They are beyond the reviewer's five, but they are the same item.
- The full e2e was not re-run after ff4694cd (a test-only change in 2 files). Instead those 2 files were run whole.
- (r) also moves the sticky-bar rule from `html` scroll-padding to scroll-margin on the form's controls. That is the reviewer's suggested fix, and both together would have doubled the room.

## Concerns

- (m)'s copy fix narrows the strip to "<chip label> (filled in from the record)". A user who types exactly a chip label followed by those words still loses them. An exact fix would need to change the live DOM during a copy, which I avoided (contentEditable undo).
- (n) has no automated test (no deterministic race).

## Ruling proposals (unnumbered)

1. Accept the C142 e2e as 407 passed + the 2 failed / 11 not run re-run 15/15 after a test-only locator fix — evidence above — cost: no second 40-minute full run.
2. Close watches (q), (t), (u) with no failure in 3 runs each; (q) and (t) have their root fix in C152 — cost: none.
3. Close (g) as `next dev` noise from navigation aborts, present on the base — cost: noisy dev logs stay.
4. Close (h) as not applicable: the React hooks lint forbids `useRef(...).current` in render, and `useState` is its allowed holder — cost: none.
5. Keep (e) as a carry for the next `conversation_list` migration — cost: none.
