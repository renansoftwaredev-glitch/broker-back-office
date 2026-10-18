# Merge 98-4 report: feat/lane2u

**Status: DONE, pushed.** `origin/feat/lane2u` = **74f617a4** (gated head 6cfd3fc5 plus one test-count commit).

## Branch

`feat/lane2u` from `origin/feat/automation-engine` = 846b337e (checked). The worktree is lane 2 (`AI CRM Platform Worktrees\lane2`).

## Commit map (851fdc60..origin/feat/lane2t)

| lane2t | feat/lane2u | Part |
|---|---|---|
| 41520e50 | 84b8c55d | 98-4b Clients list |
| 9c229f09 | 0150cb1c | 98-4c Audit log |
| d58d463c | 2b9a474b | 98-4d State rules |
| 23f0cd8f | 02138251 | 98-4e Settings depth (C01, C124, C125) |
| 755f2f27 | 745c0855 | 98-4a Plans and prices |
| 5ad4c9f0 | 6cfd3fc5 | 98-4 fix round 1 (**gated head**) |
| new | 74f617a4 | agency-os.spec: staff Settings count 10 → 11 (My calls, R4b-1) |

98-4 has no migration: `git diff 851fdc60 origin/feat/lane2t -- supabase/` is empty.

## Conflicts

There were no textual conflicts. Every pick applied cleanly.
- These files auto-merged: `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`, `tests/e2e/navigation.spec.ts` and `tests/unit/connectors/twilio-card.test.ts`. Both sides are kept.
- R4a-3's `conversation.exported` label stays, and it reads through 98-4c's new `auditLabel`.
- The navigation list keeps `my-calls`.
- `nav.ts`, the Settings pages and `connections-panel.tsx` did not conflict. 98-4 does not touch `nav.ts` or the My calls page.
- `database.types.ts`: gen:types gave no content diff (line endings only, restored).

## Gate (each step once, on 6cfd3fc5; EN292 lock taken for test:db, unit, int, build and e2e)

- db reset, seed:packs (13 new), demo:seed: OK
- test:db: 136 files, 6686/6686 PASS (227 s)
- unit: 247 files, 5619/5619 (29 s)
- int: 75 files, 757/757, verbose (1052 s)
- typecheck: pass
- lint: 0 errors (2 warnings in ledger mock files)
- build: pass (54 s)
- gen:types: no diff
- full e2e: **407 passed / 2 failed / 5 not run (40.0 min)**
  1. `agency-os.spec.ts:144`: "Expected: 10, Received: 11" Settings links for staff. Alone on 6cfd3fc5 it fails the same way (6/1). R4b-1's My calls has no `admin` flag, so staff see it. 98-4 does not touch nav or this spec. Fixed in 74f617a4: with the fix, agency-os.spec alone passes 7/7.
  2. `conversations.spec.ts:349` (R4a-2's composer): after a reply is inserted, " /" showed 0 saved replies, where 5 were expected. The 5 serial tests after it did not run. Alone on 74f617a4, conversations.spec passes 16/16. 98-4 does not touch the composer or this spec. This is load, not a break.
- demo:reset: done

CPU during the e2e averaged 74.5% (max 100%, 40 one-minute samples). It was 88–100% around the conversations failure. The top processes by CPU time were TextInputHost, RobloxStudioBeta, Discord, explorer and com.docker.backend.

## Concerns

1. feat 846b337e is red on `agency-os.spec:144` until 74f617a4 lands. R4b-1's gate did not catch it, the same way the Saved replies count was missed at Merge lane 2 (R).
2. The full e2e was not re-run after 74f617a4. Only the two failed files were re-run alone (precedent EN269).
3. The first agency-os run alone started right after lane 1 took the lock for its R4b-2 gate (22:34:48), so it overlapped lane 1's opening focused e2e. That broke EN268 (my miss). The two later re-runs waited for the lock and held it.
4. The R4a-2 composer test failed under load. It may flake again on a loaded PC.
