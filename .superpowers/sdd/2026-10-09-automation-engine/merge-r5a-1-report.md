# Merge gate: Task R5a-1 (rerun after the restart)

Lane 1, `feat/automation-engine`, stack `AI_CRM_Platform_Engine` (553xx), app on 3100. Lock `Worktrees\e2e.lock` held 20:57 to 22:08 (2026-10-22), removed after.

**Status: gate run in full; NOT pushed.** Two e2e failures, neither in R5a-1's code and both passing when their files run alone, but neither is on the
briefed known-flake list (C140, C141, C143, C180, the conversations.spec picker), so the push condition was not met. HEAD stays 8ab3b469 local;
`origin/feat/automation-engine` stays 4e4a4b16. The push is a fast-forward (`git push origin feat/automation-engine`) once the controller accepts the two failures.

## Commits (15 on top of origin feat 4e4a4b16; checked: exactly these, no staged or modified code files)

| Commit | Subject (short) |
|---|---|
| f008164e | feat(db): calendars, services, availability; slot engine; appointment_book / move / cancel; calendar module core |
| 93ff167e | feat(packs): packs list services; 8 packs bumped |
| 5341d689 | feat(calendars): server actions; integration (reminders, race) |
| 803a14f2 | feat(demo): Northside's calendars |
| ead511af | perf(db): slot engine counts day totals once (290 to 38 ms) |
| 4cf049a8 | test(db): in-client contact matching pin |
| e009e207 | test(engine): BK codes and SLOT_TAKEN are not run reasons |
| 14bc2ace | test(e2e): HVAC v16 and funding v15 pins; offer tests use Courses |
| 3c211ce9 | fix(db): I1 a move re-checks with its own length |
| 39d43fee | fix(db): I2 one advisory lock per person |
| c93a19a6 | test(calendars): m1 four two-session races |
| 4eb28edf | test(db): m2 Phoenix and email-only pins |
| db5bb54a | fix(db): m3 reasons count the whole asked day |
| 6fdca4a0 | fix(db): m4 appointments column grants |
| 8ab3b469 | fix(calendars): nits n1 to n5 |

Migration: one, `20261022200537_calendars.sql`; it sorts after origin feat's newest (`20261022173009_call_refused_global.sql`). Not re-stamped.

## Gate (each step once, in order)

| Step | Result |
|---|---|
| db reset, seed:packs, demo:seed | done (13 packs seeded; Northside "3 calendars (and Book a visit, off), 3 people, 12 visits") |
| test:db | **PASS, 151 files, 7,348 tests** (208 s) |
| unit | **5,869 / 5,869, 259 files** (23.8 s) |
| int | **862 / 862, 82 files** (1,123 s). Verbose log: `merge-r5a-1-int.log` (this folder). C180 did not fire |
| typecheck | clean |
| lint | 0 errors, 2 warnings (both in `.superpowers/.../design/mock-src/*.mjs`, not code) |
| build | OK (Next.js 16.4.2, Turbopack) |
| gen:types | no diff |
| WHOLE e2e | **413 passed, 2 failed, 16 did not run (431), 36.4 min** (21:22 to 21:58) |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | done |

## The two e2e failures (evidence)

The 16 not run are the serial tests after the two failures: 1 in conversations-autopilot.spec, 15 in workflows.spec. Both files were run alone once after the suite.

1. `conversations-autopilot.spec.ts:116` "asking for a person hands over…" (test 88, about 21:30). `loginWithMfa`: after Sign in, the page stayed on
   `/login` for 20 s (expected `/mfa`). The page snapshot shows the empty sign-in form and no error text. **Alone: 4 / 4 passed** (49.7 s).
   This is the C172 sign-in pattern (grants.spec:51, then design.spec:540 in the Release 7 gate, EN370), now a third time in a full run. R5a-1 does not
   touch sign-in, MFA or conversations. EN370 said that if it recurs, the sign-in step should be root-caused. This is that recurrence.
2. `workflows.spec.ts:1509` "an owner makes folders, nests one, and moves workflows in by keyboard, the bulk bar and a drag" (test 416, the
   suite's last failure, about 21:58). Line 1600: after `speed.dragTo(treeItem("Leads"))`, the sentence `Moved “Speed to lead” to Leads.` was
   not found within 5 s (`toBeFocused`, "element(s) not found"). The page snapshot's folder tree already read "Leads 4 workflows" (Facebook 1, Website
   form 2), so the move itself happened; only the focused sentence was missing. **Alone: 50 / 50 passed** (5.5 min). R5a-1 changes no workflow,
   folder or drag code (`src/components/workflow-list.tsx` and `workflows.spec.ts` are untouched). The ledger has no earlier record of this flake.
   The snapshot was lost: the alone run cleared `test-results/`.

CPU (Renan's apps open: Discord, Roblox Studio, Chrome, Docker Desktop, Battle.net, WSL `vmmemwsl`): 24% before the suite (21:22); 62% at 21:33,
about 2 to 3 minutes after failure 1; 20% about 10 s after failure 2 (21:58:48; the top cumulative CPU users were Discord, RobloxStudioBeta, Chrome
and Docker); 24% at 21:59 (per process, current: vmmemwsl 7%, claude 3 to 5%, Roblox Studio 2%). Failure 2 is not shown to be load: the machine was
at 20% just after it.

## Push

Not pushed. HEAD 8ab3b469 (local), origin feat 4e4a4b16. The push would be a fast-forward of 15 commits.

## For the controller

- Accept or reject the two failures and push: failure 1 as C172 (third recurrence), failure 2 as a new drag-announcement flake.
- C172 has now recurred. Per EN370, root-cause the sign-in step: the form ends empty on `/login` with no error.
- New carry candidate: workflows.spec:1600, where the drag's "Moved …" sentence is missing although the move happened. Look at `moveWorkflows` in
  `workflow-list.tsx` (`say("")`, then the server action, `say(…, focus)`, `router.refresh()`) against the 5 s `said()` wait.
