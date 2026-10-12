# E1 release copy — report (EN13, EN92, EN93)

Implementer: opus. BASE (feat HEAD at start) = af1a625. Written as the work goes (the container can restart).

## Start state
- feat/automation-engine at af1a625, tree clean. Engine stack (553xx, AI_CRM_Platform_Engine) running.
- `git diff --name-only --diff-filter=A origin/main -- supabase/migrations`: 51 files; 22 sort before origin/main's newest `20261011050730` (all 22 in the brief's map).

## Part 0 — go-live doc corrections (feat): DONE, commit 9a05185
`docs/go-live.md` only:
- §4 note (`:149`): the block stops at `relation "public.connections" does not exist` (connections is the first engine table it writes), not webhook_endpoints.
- Old pg_cron: §3 check 1 (`:98`), §9 step 2 (`:260`, the "upgrade it under Database, Extensions" line) and §9 step 4 (`:286`) now say "stop and ask: the project's Postgres needs an upgrade (Settings, Infrastructure)"; :98/:286 keep the one-time `cron.schedule('engine-tick', '30 seconds', …)` re-run "once it is upgraded". `:44` ("enable both under Database, Extensions" for a stopped worker_cron push) is enabling, not upgrading, and stays.
- curl: one paragraph at the top of §9 (Windows PowerShell types `curl.exe`; 5.1 maps `curl` to Invoke-WebRequest; holds for every curl line, §6 included); §9's four curl lines (step 1, step 5, step 10.1, 10.3) now use `curl.exe`. §6's lines keep `curl` (the note covers them).
- §9 step 3.3: `db push` lists the migrations and asks `Do you want to push these migrations …? [Y/n]` (prompt text confirmed in the CLI 2.120.0 bundle); check the list matches the dry run, type `Y`.
- §9 step 5: the Production deployment is main's newest commit (compare `git log -1 --oneline origin/main`): the release commit if main fast-forwarded, or the merge commit that brought it in; either is right.
- No test reads go-live.md (grep). Doc-only commit; the full gate runs in Part 1 on top of it.

## Part 1 — EN13 re-stamp on feat: STOPPED at step 3 (NEEDS_CONTEXT). The schema diff is not empty. Nothing is committed.

### Done
1. **Baseline** (before any rename, engine DB at 149 migrations, newest 20261012061651), in the scratchpad `…/scratchpad/restamp/`, by `dump.sh`:
   - `docker exec supabase_db_AI_CRM_Platform_Engine pg_dump -U postgres -d postgres --schema-only --schema=public --schema=private --restrict-key=restampfixedkey` (owners and privileges kept: 626 GRANT/REVOKE lines, 332 OWNER TO; the fixed restrict key stops pg_dump 17.11's random `\restrict` key from making false diffs);
   - `select jobname, schedule, command from cron.job order by jobname`;
   - `select n.nspname, p.proname, pg_get_functiondef(p.oid) … where n.nspname in ('public','private') order by 1,2,3`.
   - Bytes: schema 894,769; cron 369; functions 404,530. A second baseline run was byte-identical (the dumps are deterministic).
2. **Renames**: the brief's 22-line map, applied with `git mv`. Before applying, I checked that its left side equals the 22 files of `git diff --name-only --diff-filter=A origin/main` that sort before `20261011050730`. The name suffixes are unchanged, the new stamps sort in map order, and no new stamp collides with an existing file. `git hash-object` of the 22 files is identical before and after the rename. `git diff -M --stat`: 22 renames, 0 insertions, 0 deletions.
3. **References** (src, tests, scripts, supabase/tests and docs, excluding docs/superpowers). I searched for the full 14-digit stamps, the 6-digit time parts and the whole 2026-10-10 16:00 to 2026-10-11 04:59 window:
   - `tests/unit/automation/describe.test.ts:49`: the scan bound `>= "20261010165720"` becomes `>= "20261011050731"`, and its comment is updated. The scan now covers exactly the 51 engine migrations. With the old bound on the renamed tree it covered 53, which included main's `20261011050128_perf_module_client_ids` and `20261011050729_perf_contacts_email_key`. The exclusion regex is kept and has no effect today.
   - `supabase/tests/import_contacts_bulk.test.sql:18` (a comment): `20261010194535_engine_events.sql` becomes `20261011050739_engine_events.sql`.
   - `supabase/tests/funding_hq.test.sql:481` names two funding migrations, not engine ones, so it is unchanged. docs/ outside docs/superpowers has no hit; go-live §9 names only `20261011050730`.
   - About 60 comment references to old engine stamps remain inside migrations (for example "As in 20261010205103_engine_steps.sql"). They are migration content, so they are left as they are (rule: renames only).
4. `npx supabase db reset` (engine stack) applied the 149 migrations, `engine_tables` now at `20261011050731`. Then I ran the same three dumps.

### The diff (NOT empty)
```
$ diff before.cron.txt after.cron.txt            -> exit 0, 0 bytes
$ diff before.functions.txt after.functions.txt  -> exit 0, 0 bytes
$ diff before.schema.sql after.schema.sql        -> exit 1, 62 bytes:
5112d5111
<     timezone text,
5113a5113
>     timezone text,
```
That is `CREATE TABLE public.contacts`. The column `timezone` moved from just before `email_key` to just after it (live attnum now `… 15 imported_at, 16 email_key, 17 timezone`). Every function body, cron job, grant, owner, policy, index, constraint and trigger is byte-identical.

**Cause.** `ADD COLUMN` appends, so column order follows migration order. `contacts.timezone` is added by the engine's `engine_tables` (`:241`, formerly 20261010165720, before main's `20261011050729_perf_contacts_email_key`). It is now `20261011050731`, after it. No other table changed.

**Why I think it is the expected result, not a defect** (the controller's call):
- Staging already has `email_key` (main through `20261011050730`). Whether it gets the re-stamped files or `db push --include-all`, `timezone` is appended after it there. The new local order is staging's order. The old local order (timezone before email_key) can never exist on staging.
- No code depends on the column positions of contacts. In the live functions, the only composite use is `contacts_in_segment … RETURNS SETOF contacts`. It returns the table's own rowtype, and its three callers select `c.id` or `exists(…)` by name. Row-to-JSON uses `to_jsonb`, which does not keep key order. tests/, supabase/tests, scripts and src have no positional insert, `%rowtype` or `null::contacts`. PostgREST and supabase-js return objects.
- `npx supabase gen types typescript --local` (written to the scratchpad) is byte-identical to the committed `src/lib/database.types.ts`, because the types list columns alphabetically.
- On the reset, re-stamped schema: `npm run test:db`: Files=60, Tests=3499, PASS. `npx vitest run tests/unit/automation/describe.test.ts`: 23/23.

### State left
- feat HEAD = 9a05185 (Part 0). No Part 1 commit.
- The working tree holds the 22 renames and the 2 reference edits, UNSTAGED on purpose. The index equals HEAD, so a ledger commit cannot pick them up. `git status`: 22 D, 22 ??, 2 M.
- The engine DB matches the working tree: it was reset from the re-stamped files, then `npm run seed:packs` ("Seeded 13 new pack(s); 0 already up to date") and `npm run demo:seed` (6 clients, 162 contacts, 159 deals, 155 tasks …).
- **To continue if the column move is accepted:** `git add -- supabase/migrations tests/unit/automation/describe.test.ts supabase/tests/import_contacts_bulk.test.sql` (git shows 22 R), then the step-4 gate and the step-5 commit.
- **To back out:** `git restore --staged --worktree -- supabase/migrations tests/unit/automation/describe.test.ts supabase/tests/import_contacts_bulk.test.sql`, `git clean -n -- supabase/migrations` (must list exactly the 22 new names `20261011050731`…`20261011050752`), then `git clean -f -- supabase/migrations`, then `npx supabase db reset` + `npm run seed:packs` + `npm run demo:seed`.
- Evidence files (scratchpad `restamp/`): `before.*`, `after.*`, `diff.schema.sql.txt`, `map.txt`, `hash-before.txt`/`hash-after.txt`, `types-after.ts`.

## Part 2 — release/engine-e1: NOT STARTED
It needs Part 1's commit (`git worktree add … <feat HEAD after Part 1>`). No worktree, no branch, no 543xx stack was created. The release env file was not copied.

## Part 1 — resumed under Ruling EN94
EN94 (progress.md:528) accepts the contacts.timezone column-position change (the 62-byte schema diff above) as the one exception to the empty-diff rule. Functions (0-byte diff), cron (0-byte diff), grants, owners and policies are byte-identical. The controller committed 950d919 and a09b872 (ledger only) on feat in the meantime.
- Re-staged by path: `git add -- supabase/migrations tests/unit/automation/describe.test.ts supabase/tests/import_contacts_bulk.test.sql`. That gives 22 × R100 plus 2 M (3 insertions and 3 deletions in total).
- Gate on feat (engine stack, re-stamped DB from the reset above):
  - `npm run seed:packs`: Seeded 0 new pack(s); 13 already up to date. The 13 were seeded right after the reset.
  - `npm run demo:seed`: the demo workspace already exists, seeded right after the reset.
  - `npm run test:db`: Files=60, Tests=3499, PASS.
  - `npm test`: 155 files, 4159/4159.
  - `npm run test:int`: 23 files, 193/193.
  - `npm run gen:types`: no change to src/lib/database.types.ts.
  - typecheck: exit 0. lint: exit 0.
  - Whole e2e (`npx playwright test`, Chromium 156, app on 3100): 254 passed (27.4m), first run, no retries, no flaky tests. The log shows the known "destination stream errored" dev-server line 4 times (pre-existing since Task 13, progress.md:510).
  - `npm run demo:reset`: done.
- **Commit 3de20da** `chore(db): re-stamp the 22 engine migrations after main's newest (EN13)`, staged by path: 22 × R100 plus 2 M (3 insertions and 3 deletions in total). The map was applied exactly as in the brief. **Part 1: DONE.**

## Part 2 — release/engine-e1 (worktree /home/user/release-e1)
1. `git worktree add /home/user/release-e1 -b release/engine-e1 3de20da`. 3de20da is feat HEAD after Part 1 and includes the controller's ledger commits 950d919 and a09b872.
2. `git revert --no-edit dca4a38`: clean, with no conflict. I checked beforehand that no commit after dca4a38 touches either file and that 1bebacf equals dca4a38^ there. I amended only the message to add the cloud-context trailer and a checklist line, giving **bf2fd7e** `Revert "chore(local): engine worktree ports"`. `git diff 1bebacf -- supabase/config.toml tests/unit/scripts/demo-safety.test.ts | wc -c`: **0** (merge checklist 1). config.toml is now project `AI_CRM_Platform`, API 54321, DB 54322.
3. `git rm -r -q .superpowers .claude/skills/subagent-driven-development` removed 152 files (17,748 deletions), none outside those two paths. That is **9184fbb** `chore(release): drop the build ledger and the SDD skill from the release`. `git diff origin/main --stat -- .superpowers .claude | wc -c`: **0**.
4. Environment:
   - `ln -s /home/user/trifecta-crm/node_modules …/release-e1/node_modules` was done as the brief says.
   - `cp …/scratchpad/release.env.local /home/user/release-e1/.env.local` (not read or printed). `git check-ignore` confirms that `.env.local` and `node_modules` are both ignored.
   - `npx supabase start` from /home/user/release-e1 started the stack: project AI_CRM_Platform, 12 containers, API 54321, DB 54322, Mailpit 54324. The engine stack's 11 containers were not touched.
   - **Deviation: the symlink breaks the dev server.** The first e2e attempt never started the app. Turbopack in Next 16 panicked: `Symlink node_modules could not be resolved: the symlink target leaves the filesystem root`. Playwright then reported `Process from config.webServer was not able to start. Exit code: 1`, and no test ran.
   - Fix: I replaced the symlink with a full independent copy, `cp -a /home/user/trifecta-crm/node_modules /home/user/release-e1/node_modules` (876 MB). It is a real copy, not hard links, so the release run cannot write into feat's tree. It holds no absolute symlinks, matches feat's tree at depth 2, and is still git-ignored. No tracked file changed.
   - I re-ran the fast checks on the real copy (below).
5. Gate on the release stack (from /home/user/release-e1):
   - `npx supabase db reset`: 149 migrations, newest 20261012061651.
   - `npm run seed:packs`: Seeded 13 new pack(s); 0 already up to date.
   - `npm run demo:seed`: 6 clients, 162 contacts, 159 deals, 155 tasks, 100 notes, 326 stage changes, 180 consents, all in the release DB (checked on 54322: 6 "(Demo)" clients, 13 packs).
   - `npm run test:db`: Files=60, Tests=3499, PASS.
   - `npm test`: 155 files, 4159/4159 (symlink), then 4159/4159 again (real copy).
   - `npm run test:int`: 23 files, 193/193 (symlink). On the real copy it went 192/193 once, then 193/193 twice in full runs, and hooks.test.ts alone passed 20/20.
     - The one failure was `tests/integration/hooks.test.ts` "an old timestamp is refused, and so is an unsigned delivery". I did not capture which assertion failed.
     - The test signs one delivery `floor(now)+301` s ahead, and `verifyStandardWebhook` refuses only `Math.abs(nowSec - ts) > 300` (`src/lib/automation/webhooks.ts:41`). So if the server's second is 2 or more past the test's, the "ahead" delivery is accepted.
     - That is a timing margin of about 1 s in a test file identical on feat. It is unrelated to the release (concern below).
   - `npm run gen:types`: no change.
   - typecheck: exit 0 (twice). lint: exit 0 (twice).
6. `npx supabase migration list --local` (JSON output, parsed): 149 listed, local equals remote for all of them. 98 are origin/main's versions, newest `20261011050730`. **51 engine migrations**, all sorting after it (first `20261011050731`, last `20261012061651`), and every main version is listed before every engine one. `git diff --name-only --diff-filter=A origin/main -- supabase/migrations`: 51. **go-live §9's "51" is correct, so no doc commit was needed on either branch.**
5. (cont.) The whole e2e (`npx playwright test` in /home/user/release-e1, Chromium 156, app on 3000, GHL mock on 4599) passed 254/254 in 29.9 min on its first run that started, with no retries and no flaky tests. The known "destination stream errored" dev-server line appears 3 times. `npm run demo:reset` was run in the release worktree afterwards.
7. `npx supabase stop` from /home/user/release-e1 stopped project AI_CRM_Platform only: 0 release containers are left, and its volumes are kept, which is the CLI default. The engine stack still has its 11 containers running.

**Part 2: DONE.** release/engine-e1 = 3de20da + bf2fd7e (revert dca4a38) + 9184fbb (drop ledger and skill). Compared with 3de20da, it changes only `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` (the revert) and removes `.superpowers/` and `.claude/skills/subagent-driven-development/` (154 files: 14 insertions, 17,762 deletions). Nothing is pushed.

## Summary
- **Commits on feat/automation-engine:**
  - 9a05185 `docs(go-live): E1 release section corrections (…)` (Part 0).
  - 3de20da `chore(db): re-stamp the 22 engine migrations after main's newest (EN13)` (Part 1).
  - The controller's ledger commits 950d919 and a09b872 sit between them.
- **Commits on release/engine-e1** (on top of 3de20da):
  - bf2fd7e `Revert "chore(local): engine worktree ports"`.
  - 9184fbb `chore(release): drop the build ledger and the SDD skill from the release`.
- **Gate on feat** (engine stack, 553xx): pgTAP 3499/60, unit 4159/155, int 193/23, gen:types no change, typecheck and lint clean, e2e 254/254, then demo:reset.
- **Gate on release** (own stack, 543xx): pgTAP 3499/60, unit 4159/155, int 193/23 (one flaky 192/193 in four full runs, see concern 2), gen:types no change, typecheck and lint clean, e2e 254/254, then demo:reset. The stack is now stopped.
- **The two empty diffs:**
  - `git diff 1bebacf -- supabase/config.toml tests/unit/scripts/demo-safety.test.ts`: 0 bytes.
  - `git diff origin/main --stat -- .superpowers .claude`: 0 bytes.
- **Engine migrations:** 51, all after `20261011050730`. go-live §9's 51 is correct, so no count commit was needed.

## Concerns
1. **Turbopack refuses a `node_modules` symlink that points outside the project** (Next 16 dev). The brief's `ln -s` step cannot serve the e2e. I used a real `cp -a` copy (876 MB, git-ignored) in /home/user/release-e1. Any later release worktree needs a copy or `npm ci`, not a symlink.
2. **`tests/integration/hooks.test.ts` "an old timestamp is refused, and so is an unsigned delivery" has a timing margin of about 1 s.**
   - It signs `floor(now)+301` against a `> 300` check, so a 2-second step between the test's clock and the server's lets the "ahead" delivery through.
   - It failed once in 5 full int runs (4 release, 1 feat), and the file is identical on both branches.
   - Fix when the file is next touched: use ±360, or pass a fixed `nowSec` into the check.
3. **EN94:** on the hosted database, `contacts.timezone` comes after `email_key`, as it now does locally. This is the one accepted difference from the pre-re-stamp schema. Nothing reads contacts by column position, and the gate confirms it on both branches.
4. **Old engine stamps in migration comments:** about 60 comments inside migrations still name old engine stamps (for example "As in 20261010205103_engine_steps.sql"). Migration content is frozen, so they stay. 3de20da's 22 renames are the map from old names to new ones.
5. **The revert's commit message:** `git revert --no-edit` wrote the default message, and I amended only the message to add the cloud-context trailer and a checklist line. Its tree is exactly the revert.
6. **The release worktree is still in place:** /home/user/release-e1 has its ignored `.env.local`, `.demo/` and `node_modules`. The release stack's Docker volumes are kept, because `supabase stop` keeps them by default. Remove them after the push if they are not needed.
