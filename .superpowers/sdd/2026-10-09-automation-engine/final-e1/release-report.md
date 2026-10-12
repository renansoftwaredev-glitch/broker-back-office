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
