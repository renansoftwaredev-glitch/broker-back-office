# Task C171 report (hygiene batch, lane 2)

**Status: DONE_WITH_CONCERNS.** Branch `feat/lane2-c171` from origin feat 867da391. Pushed at fc444d1e.

## Commits

| Commit | What |
|---|---|
| 61e1c497 | fix(health) C165: a new job with no run is not late until twice its schedule has passed since the check first saw it. Adds `private.cron_jobs_seen`. |
| 963c3124 | test(e2e) C168: the axe helper scans the settled page, and a violation names its elements. |
| fc444d1e | fix(health) C165 gate fix: the first version used a job's first sighting alone when the check had no run history. Migration edited in place (never pushed before this push). |

Migration: `20261019225124_health_check_new_job_grace.sql`. It sorts after lane 1's 20261019192940 and after every migration on origin feat. Before merging, re-check it against any newer lane-1 migration.

## 1. npm audit (9 high)

**No change was possible.** No fixed version of the root package exists, and none of the 9 findings reaches production.

- **Before and after are the same:** `npm audit` reports 9 high. `npm audit --omit=dev` reports **found 0 vulnerabilities**.
- **One advisory causes all 9:** GHSA-vfj7-8cjw-p6xm, braces stack exhaustion from deeply nested patterns. Its affected range is `*`. braces 3.0.3 (Sep 2024) is the newest release, so no patched version exists.
- **The other 8 are packages that depend on braces:**
  - micromatch (>=0.2.0), then fast-glob (`*`);
  - @next/eslint-plugin-next and eslint-config-next 16.4.0, through fast-glob 3.3.1;
  - shadcn 4.21.4, @shadcn/registry, ts-morph and @ts-morph/common.
- **They are all dev tooling:**
  - `shadcn` and `eslint-config-next` are devDependencies.
  - The app's only use of shadcn is `@import "shadcn/tailwind.css"` in globals.css. That is a static stylesheet read at build time and does not load braces.
  - The glob patterns these tools expand are ours (the eslint config, the shadcn CLI), never user input. The DoS needs a pattern the attacker controls.
- **Upgrading within the majors would not help:** shadcn 4.22.1 still needs fast-glob ^3.3.3, and @next/eslint-plugin-next 16.4.2 pins fast-glob 3.3.1. Both lead back to braces.
- **What `npm audit fix --force` would do:** downgrade shadcn to 1.0.0 and eslint-config-next to 14.2.35. Those are major downgrades and break things. Not done.

## 2. C165: Health flagged a brand-new job as late

**Root cause.** For a job with no run, `health_check` measured lateness from the health check's own oldest run, which can be up to 7 days old. Release 6's invoice-catch-up was therefore late on the first check after the push.

**Fix.**
- New table `private.cron_jobs_seen (jobid pk, first_seen default now())`, with `revoke all` for public, anon, authenticated and service_role.
- On each run the check inserts any job it has not seen (`on conflict do nothing`) and deletes rows for jobs that are gone. A job dropped and scheduled again gets a new jobid, so its clock starts over.
- A job with no run is late only when **both** of these are older than twice its schedule:
  - the check's own watch (unchanged);
  - the job's first sighting.
- A job that has runs is judged by its last run, as before.
- `private.health_check` was re-created from its newest body: `20261019032208_vault_removals_watch.sql`, the newest on every feat, lane and release branch and in lane 1's working tree. Only the seen-row upkeep and the late test changed. The revoke is restated.

**pgTAP** (`release_safety.test.sql`, plan 72 → 76):
- a new hourly job with no run is not flagged;
- it is flagged once 2 h 1 m has passed since it was first seen;
- its seen row goes when the job is unscheduled;
- an existing job first seen long ago is still held back by the check's short watch;
- the old "late once watched" case is still late once both clocks pass.

**Red/green:**
- The new asserts failed first (test 67, then the missing table).
- In the gate, the first version failed 12 tests (37–49) when seen rows were left over from the real health-check cron. With no check history, it counted the first sighting alone, so engine-tick, messages-stuck and sync-worker showed as late.
- fc444d1e fixes that. Re-applying the first version's function body makes tests 66 and 67 fail again. With the fix, the file passes, both alone and with seen rows back-dated 1 hour outside the test transaction.

## 3. C168: signing-fields axe colour-contrast at 375 px

**Artifacts.** None were left (test-results was empty).

**Under a CPU burner** (8 busy threads), with `--repeat-each 6`: 18/18 passed. The failure did not show at normal speed.

**Probe (temporary edit to the spec, reverted):**
- Focusing the field box selects it. The field list's "Choose Signature for signer 1 (Client), page 1" button then switches from the outline variant to the default variant.
- `Button` has `transition-[color,background-color,border-color,…]` (about 150 ms). `document.getAnimations()` showed the color and background-color CSSTransitions running on that button right after the focus.
- With every transition slowed to 4 s, a scan in the middle reported **color-contrast on that button: 1.48:1 (#6f7580 on #8b929f), then 2.25:1**. Scans at the start and the end were clean.
- The colours on both ends pass. So the failure is a scan during the transition, not a bad colour.
- Under load, the end of that short window can line up with the scan.

**The signer page** had no running animations when it was scanned.

**Fix (`tests/e2e/helpers.ts` `axe()`):**
- Before analysing, it waits for every running transition or animation that has an end. It loops until none is left. Endless ones, such as a spinner, are skipped.
- No timeout was raised and no rule was disabled.
- Failures now list each violation's targets and axe's summary, with the colours and the ratio. The next failure names its cause.

**Red/green:** the same 4 s slow-down plus the helper's `axe(page)` mid-transition failed on that button (1.07:1). With the fix the file passed 3/3. signing-fields:177 also passed in the full e2e run.

## 4. C153: browser TypeErrors on /clients/[id]/funding, saved-replies, /hq, /clients

**Reproduction (temporary probe spec, deleted, never committed):**
- Setup: an owner with a funding client.
- Pages: /hq, /clients, /clients/[id]/funding and /clients/[id]/settings/saved-replies.
- Widths 1440 and 390, 3 rounds each, plus history back/forward between the pages.
- Result: **0 page errors from the app and 0 reports to /api/errors.**

**Proof that an injected script is recorded as an app error.** The probe then ran one line of script in the page's own context (the way automation and some extensions run code): `setTimeout(() => null.x)`. It reached `app_errors` as:
- `/hq | TypeError | code read.null`;
- stack `at eval (eval at evaluate (:370:30), <anonymous>:2:31)`.

So C158's `extension` code does not catch code injected into the page's own context. Its top frame is `<anonymous>`, not a `chrome-extension:` address. Such a row looks like a plain app TypeError, but it has no `/_next/` frame.

**Why these rows are most likely not the app:**
- The staging rows predate C158's codes, which shipped in Release 6 today, so they carry no code.
- Their pages and times match the controller's sessions in Renan's Chrome, driven by the browser extension:
  - Release 5 Step 11 visited HQ, Saved replies and Funding HQ (/hq last seen Oct 18 01:30 UTC);
  - the Oct 15 /clients rows fall on the Release 2 and Release 3 click-through day.
- Since codes shipped, the TypeErrors on these pages (my-calls, /hq) are coded `extension`.
- Neither C158 nor this probe found an unguarded access on these pages.

**Not proven:** I cannot read staging. Per the brief, I stopped here with no code change.

**To prove it (read-only SQL, staging SQL editor):**

```sql
select route, name, code, count, first_at, last_at, stack like '%/_next/%' as has_app_frame, split_part(stack, E'\n', 1) as top_frame
from public.app_errors where source = 'browser' and name = 'TypeError' order by last_at desc;
```

- `has_app_frame = false` on those rows: the error is not the app's code.
- `true`: the top frame names the chunk. Send the stack and I can map it with a build of the same commit.

## Gate (one lock hold, lane2 C171, 23:56Z → released after demo:reset)

| Check | Result |
|---|---|
| test:db | 142 files, 6878 tests, **PASS** (after fc444d1e; the first run before it failed 12 in release_safety, see item 2) |
| unit | 254 files, **5741/5741** |
| int | 79 files: **797 passed, 2 failed**. Both are in `engine-window.test.ts`, the dated test that expired today (C167, fixed by lane 1's 4360601e, which is not on origin feat yet). They fail alone too (3/5). Not this task. |
| typecheck | clean |
| lint | 0 errors. 2 warnings, both in untracked `.superpowers/.../design/mock-src/*.mjs`, not code. |
| build | Compiled successfully |
| gen:types | no change (line endings only, restored) |
| full e2e | **421 passed, 1 failed** (39.7 min). Details below. |
| demo:reset | done |

**The e2e failure:** `grants.spec.ts:51` "staff see no Access tab and get a 404 at its address".
- Sign-in stayed on /login with "Could not sign in right now. Try again." That message means an auth error that was neither 429 nor invalid_credentials: the auth service did not answer the browser's sign-in.
- This task does not touch sign-in or grants.
- CPU after the run: 34–58% (TextInputHost, Discord, Docker at the top).
- The file alone passed **2/2** (39.1 s). Accepting it needs a ruling.

## Deviations

- Item 1 changes no files: no fix exists within the majors, so it is written up only.
- `helpers.ts` also improves the axe failure message. Every axe caller benefits.
- The C165 migration was edited in place in fc444d1e, before its first push.

## Concerns

1. The C153 conclusion holds until the SQL above shows `has_app_frame`.
2. C158's `extension` code misses scripts injected into the page's own context (shown above). Future rows from such tools look like app errors.
3. engine-window (C167) stays red on origin feat until lane 1's 4360601e lands.

## Ruling proposals (unnumbered)

- **npm audit:**
  - What: accept the 9 high findings as dev-only, with no fix available.
  - Why: braces has no patched release, and `--omit=dev` reports 0.
  - Re-check: on each release's `npm ci`.
  - Cost: none.
- **grants.spec:51 sign-in failure:**
  - What: accept it as load.
  - Why: the auth service did not answer the sign-in, it passed alone 2/2, and the area is untouched.
  - Cost: none.
- **C153:**
  - What: close it as an extension or automation origin, unless the staging SQL shows an app frame.
  - Follow-up: classify a browser error whose stack has no `/_next/` frame as `foreign`, beside `extension`, so code injected into the page reads as what it is.
  - Cost: one small change to `errorShape` plus its unit rows.
