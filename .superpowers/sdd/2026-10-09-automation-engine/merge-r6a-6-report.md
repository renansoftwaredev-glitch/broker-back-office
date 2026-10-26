# Merge report: Task R6a-6 (dialer test calls, phone blocks, the do-not-call registry, state call settings), after fix round 1 (EN443)

Status: **merged**. `origin/feat/automation-engine` moved 8a446a0e..2933274b as a plain fast-forward: no force, nothing pushed to main, no
staging command, no deploy (EN383).

- Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine` (lane 1). Stack: Supabase 553xx, app 3100.
- **Base:** origin `feat/automation-engine` 8a446a0e (R6a-3).
  - `git fetch` under the lock showed no change: R6b-1 had not landed.
  - No rebase was needed (the branch already sat on 8a446a0e).
  - `package-lock.json` unchanged, so no `npm install`.
  - Migration `20261026070325_outreach_calls.sql` sorts after feat's newest (`20261026035730_business_audit_light`): no re-stamp (EN13).

## Commits merged (oldest first)

| Commit | Subject |
|---|---|
| e26f101c | test(int): C184 the suggestion edit picks its new time inside the contact's open hours |
| 83c61dea | feat(outreach): R6a-6 dialer test calls, phone blocks, the do-not-call registry and the Texas and Florida call settings in call_start |
| 409a28de | fix(outreach): R6a-6 after the rebase onto R6a-3: a test call on a lead with a light audit logs its fact only |
| e64fd816 | test(outreach): R6a-6 gate fix: the registry's deletes in their own guarded block (pgtap-guard) |
| d20ab89d | test(int): R6a-6 review M5: reply-suggest's open zone stops at 17:59 |
| d6fc6302 | fix(outreach): R6a-6 fix round 1 (EN443): every contact of a prospect is one, call_connect checks again, full do-not-call lists, the watch on the lead's facts |
| 2933274b | test(e2e): calls-dialer scans with the shared axe, which waits for running animations |

## Gate (once, on the final base 8a446a0e plus these commits, holding the lock)

Lock: `Worktrees\e2e.lock` ("lane 1 Task R6a-6 fix round 1 merge gate").
- I waited while lane 2 held it for its R6b-1 gate (from 04:38:33).
- I took it atomically at 05:06:50 and released it at 06:17:38, after the push.

| Step | Result |
|---|---|
| db reset, seed:packs, demo:seed | ok (14 new pack versions) |
| test:db | 171 files, **8470/8470** PASS |
| unit | 320 files, **6670/6670** |
| int (verbose: `LEDGER\merge-r6a-6-int.log`) | 93 files, **952/952** (1,349 s) |
| typecheck | pass |
| lint | 0 errors, 2 warnings (the two existing `.superpowers` mock-src files) |
| build | pass |
| gen:types | no diff |
| whole e2e | **484 passed**, 0 failed, none flaky (42.2 min). No file needed a rerun; `calls-dialer.spec.ts` and `calls-out.spec.ts` passed in it |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | ok |
| push | `git push origin feat/automation-engine`: 8a446a0e..2933274b, fast-forward |

## The calls-dialer axe contrast failure (asked to find its cause)

- **What happened.** It did not happen again in this gate. The earlier one-off failure (round 0's gate) was `color-contrast: #_r_0_` while
  the top bar's "Make a call" panel opened.
- **Cause.** `calls-dialer.spec.ts` had its own `axe`, which scanned at once. The panel is a Popover whose content opens with a 100 ms
  `data-open:animate-in fade-in-0 zoom-in-95` (`src/components/ui/popover.tsx`). Under load, axe measured the heading (`id` from `useId`,
  `_r_0_`) partway through the fade, at a lower contrast than anyone sees.
- **Fix (2933274b).** The spec now uses the shared `axe` in `tests/e2e/helpers.ts` (Task C171), which waits for every running transition or
  animation that ends before it scans.

## Left for others

- **R6a-5 and R6a-7: a main line for every lead.** Each lead needs a place record with its phone, or a site fact
  `{kind: 'phone', value: {phone}, source_kind: 'site'}`. Otherwise test calls to it are refused (22023).
- **R6d: call-backs are sales calls.** A prospect who asks to be called back is a sales call (EN443). It needs a current do-not-call list
  for the area code (OB022), calling hours and, in Florida, the setting.
- **M3 carried (EN442).** "Do not call ends every task for that business" goes to the task that creates Phone first tasks.
- **What needs a real account.**
  - The SAN download, uploaded as full lists per area code.
  - Trifecta's voice number.
  - `platform_settings.own_agency_id` on staging and production.
  - The Texas and Florida documents.

  See `task-r6a-6-report.md`.
