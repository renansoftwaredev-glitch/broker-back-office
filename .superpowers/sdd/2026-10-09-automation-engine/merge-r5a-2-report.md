# Merge gate: Task R5a-2 (Settings → Calendars)

Lane 1, `feat/automation-engine`, stack `AI_CRM_Platform_Engine` (553xx), app on 3100. Lock `Worktrees\e2e.lock` (holder "lane 1 merge R5a-2")
held 21:31:14 to 23:00:37 (2026-10-23, local time), removed after.

**Status: gate run in full; NOT pushed.** Every test step is green (e2e 436/436, no flake at all), but `npm audit --omit=dev` reports **1 high**:
zod 4.6.5 (pinned in package.json) is under GHSA-mrhx-c7xc-m3w5 ("Zod can exhaust memory while validating oversized constrained collections",
fixed in 4.6.6; npm offers 4.6.7). The advisory is new since the R5a-1 and Merge Audit A gates (both "0 vulnerabilities"); R5a-2 does not touch
package.json. It is not green and not on the EN381 known list, so the push stopped for a controller ruling. Neither feat nor the backup branch was
pushed (step 6 is held with step 5; see "Push").

## Rebase

Local head b699a0d0 (18 commits on 8ab3b469) rebased onto `origin/feat/automation-engine` 365a2214. New head **68ec2d12**, 18 commits on 365a2214.
No ledger conflict (feat's side changed no `.superpowers` file). One code conflict:

- `src/lib/actions/common.ts`, `CODE_MESSAGES`, in 30e32202 (fix round 1): feat added `BA006` (healthcare pack guard) and R5a-2 added `BK013` after
  `BK012`. Resolved by keeping both: `BK013` after `BK012`, then `BA006`. The rebased diff of the file against feat is exactly the two BK013 lines.

| Old | New | Subject (short) |
|---|---|---|
| 966ce01c | 07e655c6 | feat(db): calendar settings data |
| af06eab4 | 747103bf | feat(calendars): deleteCalendar, saveCalendarPreferences |
| fc362c80 | 27730ddf | feat(calendars): Settings → Calendars and My availability |
| 41f6d457 | 5ceaf3c4 | feat(nav): Calendars and My availability |
| b72548c1 | ab12f223 | test(e2e): calendar-settings.spec, navigation.spec routes |
| fe31c180 | c8b607c2 | test(e2e): agency-os.spec pin (15 Settings pages) |
| 5f635c43 | b0855a7b | chore(sdd): break 2026-10-23 |
| 30e32202 | 743dfd25 | fix(db): fix round 1 I1, m1, m2 (BK013) — the conflict above |
| 503226b9 | e8192e58 | fix(calendars): I1 screen |
| dd0eb4f1 | dfc42626 | fix(calendars): m3 Duplicate |
| 06167664 | f9f66c9d | fix(calendars): m4 step announced |
| cb600455 | 645d6cc8 | fix(calendars): m5 filter words |
| 64ff660c | 617f4107 | fix(settings): m6 staff copy |
| 3b9563b1 | a5cdd16d | fix(calendars): m7 reorderServices |
| 64f5c941 | 4544efb0 | fix(db): fix round 2 race (share lock) |
| 1c015fea | 7ef02687 | fix(audit): owner named in the Audit log |
| 11c90228 | 615ccd34 | chore(sdd): R5a-2 reviewed, rulings EN378–EN380 |
| b699a0d0 | 68ec2d12 | chore(sdd): ruling EN381 |

## Migrations

R5a-2's two, `20261023021619_calendar_settings.sql` and `20261024010036_calendar_settings_fix.sql`, both sort after feat's newest
(`20261022201018_healthcare_pack_guard.sql`, Audit A). **Not re-stamped.**

Re-created functions checked: the only migration feat gained since 8ab3b469 is `20261022201018_healthcare_pack_guard.sql`, which creates only
`private.refuse_healthcare_pack()` and its trigger on `clients`. None of `calendar_archive`, `calendar_members_set`, `schedule_save`,
`schedule_delete`, `calendar_delete`, `private.audit_settings`, `private.calendar_audit`, `private.schedule_audit_row`,
`private.calendar_people_audit_row` was re-created on feat after its source body, so no body needed merging. **No fix commit.**

`db reset --local` applied all migrations through `20261024010036` with no error.

## Gate (each step once, in order, on 68ec2d12)

| Step | Result |
|---|---|
| db reset, seed:packs, demo:seed | done (21:31 to 21:33; "Seeded 14 new pack(s)"; demo workspace 6 clients, 162 contacts, 159 deals, 155 tasks) |
| test:db | **PASS, 153 files, 7,406 tests** (205 s) |
| unit | first run: **5 files failed to load, 268 files / 5,967 tests passed** — `Cannot find package 'parse5'` (fingerprints, parse, pick, reader, site-rules tests). Cause: Audit A added `parse5` 8.0.1 to package.json; this worktree's node_modules predated it. `npm ci` (lockfile, 21:36:40 to 21:37:43; installed parse5 8.0.1; it warned that the esbuild and unrs-resolver install scripts are not in allowScripts). Rerun once: **6,049 / 6,049, 273 files** (20 s) |
| int | **864 / 864, 82 files** (1,301 s). Verbose log: `merge-r5a-2-int.log` (this folder). C180 (payments-subscriptions) and C184 (reply-suggest) did not fire |
| typecheck | clean |
| lint | 0 errors, 2 warnings (both in `.superpowers/.../design/mock-src/*.mjs`: 98-batch1.mjs `fee`, partners.mjs `CSS`; not code) |
| build | OK (Next.js 16.4.2, Turbopack, compiled in 33.0 s) |
| gen:types | no diff (`git diff --quiet` exit 0; git showed the file as touched by line endings only; restored with checkout) |
| WHOLE e2e | **436 passed, 0 failed, 0 did not run, 53.5 min** (22:05:41 to 22:59:14) |
| npm audit --omit=dev | **1 high**: zod <4.6.6, GHSA-mrhx-c7xc-m3w5; installed 4.6.5 (package.json pins `"zod": "4.6.5"`); fix 4.6.7 is not semver-major but is outside the exact pin |
| demo:reset | done (22:59:45) |

CPU: 99% at 21:38:40 (the int suite starting; top process at the sample Roblox Studio 12% of 8 cores; a lane 2 vitest run was also alive);
62% at 22:59:17 (e2e end). No failure needed load evidence.

## Push

Not pushed. HEAD **68ec2d12** (local). `origin/feat/automation-engine` stays 365a2214; the push would be a fast-forward of 18 commits.
`origin/feat/lane1-r5a2` stays **5f635c43** (the break ledger commit): fix rounds 1 and 2 are not on GitHub yet. Held with the feat push because the
controller's correction put both under the EN381 condition. Commands once accepted:

- `git push origin feat/automation-engine`
- `git push --force-with-lease origin HEAD:refs/heads/feat/lane1-r5a2`

## Other

- `.superpowers/sdd/2026-10-09-automation-engine/task-audit-b-fix-1-report.md` was modified in this checkout at 21:41 by another session (51 added
  lines); this gate did not write, stage or revert it.
- `client-audits/` stays untracked and unread.

## For the controller

- Rule on the zod advisory: accept and push R5a-2 as is (the advisory is in a dependency every branch shares, R5a-2 does not change it), or bump zod
  to 4.6.7 first (package.json and package-lock.json, in a separate commit; that needs a fresh gate). zod checks every server action's input, so the
  advisory is a memory exhaustion (denial of service) risk at those trust boundaries; main (local and origin) pins the same 4.6.5.
- Any worktree that moves onto feat after Audit A needs `npm ci` for `parse5`.
