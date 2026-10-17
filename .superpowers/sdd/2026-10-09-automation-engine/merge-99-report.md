# Merge 99 (Ruling EN249): Task 99 Speed from lane 2 onto feat/automation-engine

**Status: DONE_WITH_CONCERNS.** Every gate step is green except the known C133 load flake in `tests/e2e/loading.spec.ts` (the
300 ms loading-state check, CPU-sensitive in `next dev`), which failed in the full run and again, at a different page, on its one rerun.
The machine was at 90% CPU with lane 2's app server (3200) running beside this one.

Main checkout (lane 1), branch feat/automation-engine, started on **f415c076** (fix(engine): Task 92-8 fix round 1 …). I ran
`git fetch origin` first; the source is origin/feat/lane2h (merge base with feat: **aee13304**). Only the commits the brief lists were
picked, in order, without `-x`; no `git add -A`. f415c076..HEAD touches no file under .superpowers/, .claude/,
docs/design/slogan-options.png, docs/screenshots/, scripts/walkthrough/ or design/built/. The lane-2 worktree and its ports were not
touched. No subagents, no messages to other sessions, nothing pushed. The controller's four modified ledger files (progress.md,
task-92-1-report.md, task-92-1-review.md, task-92-plan.md) were left as they were, unstaged.

## Step 0: Task 92-8 re-review R1-m1

**2ac8e7f0** `test(engine): an unknown send outcome still tags (Task 92-8 R1-m1)` (one trailer). `supabase/tests/engine_steps.test.sql`,
plan 113 → 114. A new run `tu` (workflow `wtu`, same contact `k`) begins a message with `"tag":"asked_unknown"`, `engine_finish` records
it `unknown` (`GMAIL_TIMEOUT`), and the case expects the contact to carry `asked_unknown`
("a message whose outcome is unknown still adds its tag (R1-m1)").

- At head: engine_steps 114/114 PASS.
- Mutant (live `engine_finish` re-created from `pg_get_functiondef` with `p_status in ('done', 'unknown')` → `p_status = 'done'` on the
  tag line): **1 of 114 fails, test 111, the new case**. Restored from the saved definition; the function's md5 is the same before and
  after (e6c998eb…), and the file passed 114/114 again. The gate's `db reset` re-applied everything afterwards anyway.

## Step 1: commit map (on 2ac8e7f0)

| New | From | Subject (short) | patch-id |
|---|---|---|---|
| 2b9ba34c | e71c232f | perf: dev-only Supabase call counter per server render | same |
| a08340e8 | 65fad0a9 | fix(perf): the query counter prints when each call started … | same |
| 869e6753 | eab7a7b2 | perf(db): the app shell's six reads in one call (app_shell …) | differs only by the re-stamped migration path; same without `supabase/migrations` |
| 8605a4ae | 3ee996b2 | perf: a client's team in one read | same |
| a546f7ae | 09087ba8 | perf: a client's workflow facts in one read | same |
| 56cf9cb3 | 9ee0233d | perf: fewer waits in a row on HQ, Home, the contact page and the deal page | same |
| 6bd24e99 | 31bba1f6 | perf: a loading state on every busy page … | same |
| dbb627d1 | 4ad005b9 | perf: the builder's links to Plan and Sending rules are next/link … | same |
| 506bc448 | 3bf7aa27 | perf: HQ asks which clients have a contact in one call … | differs only by the re-stamped migration path; same without `supabase/migrations` |
| 4ed198ff | 75085631 | perf: the team and saved contracts start first and are awaited last … | same |
| 3b5eb62c | e9dc6613 | fix(perf): gated pages answer 404 again under their loading states | same |
| 018333fb | d7e48b5d | test(e2e): wait for streamed content before reading it once … | same |
| 27b467f4 | 786bdf86 | perf: a client's team is read through its agency … | same |
| e1610e2d | df91f098 | test(e2e): hydrated() also waits for a page's loading state …; axe waits for the title … | same |
| 9e050c01 | f710f435 | fix(speed): Task 99 fix round 1 … | differs only in docs/go-live.md's context lines (see Conflicts); every other file same |

Each new commit carries exactly one `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` line (from the source). Author and dates
are the source's.

Checks:
- Every file lane 2 changed (aee13304..origin/feat/lane2h, 100 paths) is byte-identical to origin/feat/lane2h at HEAD, except the two
  re-stamped migrations (identical blobs under their new names) and the 7 files both sides changed (below).
- Every non-ledger file feat changed (aee13304..2ac8e7f0, 175 paths) is byte-identical to 2ac8e7f0 at HEAD, except the same 7 files.

## Step 2: stamp check

Feat's newest migration before the merge: `20261016150426_engine_fix_round_1`. Both Task 99 migrations sorted before it, so both were
re-stamped with `npx supabase migration new <same name>`. The empty new file was removed and the old one moved onto its name with
`git mv`, and the cherry-pick that brought it in was amended (`git commit --amend --no-edit`), so no commit holds the old stamp.

| Old (lane 2) | New (feat) | Blob (old = new) | Bytes | sha256 (old = new) |
|---|---|---|---|---|
| 20261016050035_app_shell.sql (eab7a7b2) | **20261016161204_app_shell.sql** (869e6753) | fb5224ba79d8… | 2020 | 0149d9eec4b86053… |
| 20261016055605_clients_with_contacts.sql (3bf7aa27) | **20261016161240_clients_with_contacts.sql** (506bc448) | 2edd41a5a4a8… | 807 | 2c54dfe09c2acc31… |

- Byte compare: `git show old | cmp - <(git show :new)` equal for both; same blob hash at the source commit, in the index, and from
  `git hash-object` on the working file. (A plain `cmp` of the working file against `git show` differs only because this checkout has
  `core.autocrlf=true`; the stored bytes are identical.)
- Order kept: app_shell (161204) before clients_with_contacts (161240), both after 150426.
- `git log --name-only 2ac8e7f0..HEAD` and `git grep` at HEAD (outside .superpowers) find neither old stamp.
- `db reset` applied … 20261016150426_engine_fix_round_1 → **20261016161204_app_shell** → **20261016161240_clients_with_contacts**.

## Step 3: newest bodies and columns

No clash; no rebuild migration was needed. Both migrations use `create function` (not `or replace`) for two new names that feat does not
have, and re-create nothing.

What they read, and what feat did to it after aee13304 (16 migrations, 20261015204456 … 20261016150426):

| Object read | Used as | Feat after aee13304 |
|---|---|---|
| `clients` (id, agency_id, name, timezone, pack_key, pack_version, status, tag_options) | sidebar list | no column, policy or grant change |
| `agencies.is_demo` | demo flag | unchanged |
| `packs` (key, name, version) | pack names, newest first | unchanged (packs are seeded data, not schema) |
| `agency_members` (agency_id, role, user_id) | caller's roles | unchanged |
| `public.client_entitlements(bigint[])` | plans | not re-created (newest body still 20261011004306_lender_hub_gate) |
| `public.approvals_waiting(bigint default null)` | approvals count | not re-created (newest body still 20261014130224_approvals_since) |
| `tasks` (assignee_user_id, done_at) | open-task count | no schema change; 20261016131806 only *writes* `done_at = now()` when an approval leaves (closes the approver's task), the same meaning "done" |
| `contacts.client_id` | has-a-contact probe | unchanged |

Searched for: `client_entitlements`, `approvals_waiting`, `app_shell`, `clients_with_contacts`, any `create/alter/drop table`, `create/drop
policy`, `grant/revoke … on` for clients, agencies, packs, agency_members, tasks and contacts, and the column names above, across feat's 16
migrations. The only hit is the `tasks.done_at` update above.

Lane 2's PostgREST embeds were also checked against feat's column grants: 92-1 (20261016015223) narrowed member `select` on
`connections` to a column list; clientFacts reads `connections(provider, status, scopes, account_ref)`, all granted. No new select reads
`hook_key` or `connections(*)`.

## Step 4: conflicts

**No cherry-pick stopped.** Git merged every pick by itself. The two sides changed 7 files in common, and each keeps both sides
(`git diff --numstat` of each side's change is the same at HEAD; patch-ids equal except go-live's context):

| File | Lane 2 | Feat | At HEAD |
|---|---|---|---|
| docs/go-live.md | +1 (§11(h): read app errors on Agency HQ, not from a 5xx rate) | +33 −9 (92-1, 92-2/92-3: Health Mark done and more) | both; lane 2's line sits under feat's longer Health bullet (only the context differs, so its patch-id differs) |
| src/components/step-card.tsx | builder's Plan/Sending rules links → `AppLink` | Task 100b and the template-quality fix round 1 | both |
| src/lib/database.types.ts | `app_shell`, `clients_with_contacts` | 92/100/92-8 functions and columns | both; `gen:types` gives no diff |
| tests/e2e/design.spec.ts | waits for the streamed list | 1 line (Task 100c, template-quality fixes, 92-8) | both |
| tests/e2e/hq.spec.ts | waits for HQ's table | +22 (92-1 round 2: Health Mark done) | both |
| tests/e2e/settings.spec.ts | waits for fields after a reload | 3 lines (Task 100c, template-quality fixes, 92-8) | both |
| tests/unit/admin-client-guard.test.ts | allow-list path `funding/partners/(list)/page.tsx` | allow-list edits (92-1, 92-8 C118) | both |

- `src/proxy.ts`, the layouts, `src/lib/data/*`, the funding pages, HQ, the deal page, Payments and Workflows: feat changed none of them
  after aee13304 (its only page edit is `settings/payments/page.tsx`, deposit fields, no gate), so lane 2's versions stand unchanged.
- No route-group rename collided: feat changed none of the 10 old page paths lane 2 moved.
- **404 under loading states (EN246; e9dc6613).** All 38 `loading.tsx` came from lane 2. The pages among them with a role or pack 404
  are Funding (8 pages) and Settings access, authorizations, billing, fees, payments, plan, registrations and vault-log; each has a gate
  `layout.tsx` above its loading state with the same test as its page (checked one by one). Feat added no gate to any of these pages.
- **New pages on feat after aee13304:** none (`git diff --name-status aee13304 2ac8e7f0 -- src/app` adds only renamed hook routes), so
  no new `loading.tsx` was needed.
- No loading or streaming code was changed by me (the Next 16 docs rule did not come into play).

## Step 5: gate (lane-1 stack 553xx, app 3100; unit and e2e never together)

Every step ran on **9e050c01**.

| Check | Result |
|---|---|
| `npx supabase db reset`, `seed:packs`, `demo:seed` | OK. "Seeded 13 new pack(s); 0 already up to date" |
| test:db | **129 files, 6193 tests, PASS** (6172 + R1-m1 + app_shell's 20) |
| unit (`vitest run`) | **234 files, 5384 tests: 5383 passed, 1 failed.** The failure is the known load flake `proposals/what-if.test.ts` ("the browser's math reproduces every sent figure of every pack", 31.7 s against its 30 s timeout). **Rerun once alone: 19/19.** |
| integration (`test:int`, NODE_OPTIONS=--max-old-space-size=4096) | **71 files, 709 tests, all passed** |
| typecheck | First run: errors only in the generated `.next/dev/types/validator.ts` (TS2307/TS2344, old page paths such as `clients/page.js` and `workflows/page.js`, from an earlier `next dev` before the route groups; 0 errors outside it). Same stale-types case as Merge 92. I removed `.next/dev/types` (git-ignored, generated). **Rerun: clean (exit 0).** |
| lint | 0 errors; 2 warnings, both in the untracked controller mocks (.superpowers/…/mock-src `fee`, `CSS`) |
| build | compiled, 32/32 static pages |
| gen:types | no diff (line endings only; the file was restored, nothing committed) |
| `demo:reset`, then full e2e (`npx playwright test`) | **390 tests: 389 passed, 1 failed, 0 did not run** (42.4 min) |
| rerun of the failing file, once: `tests/e2e/loading.spec.ts` | **1 passed, 1 failed** (the same test, at a different page; see below) |
| `npm run demo:reset` | done at the end |

**The e2e failure is named as load flake C133** (92-12: "loading 300 ms e2e check is CPU-load-sensitive").
- Test: `loading.spec.ts:96`, "each page's loading state shows its title within 300 ms of a click" (one test walking 22 pages).
- Full run: the untimed warm-up click from Funding → Partners (to "Pat Loader" or "Commissions") did not change the URL within 5 s
  (`next dev` compiles a route on its first visit; no prefetch in dev).
- Rerun: that page passed; the Settings → Tags case missed its 300 ms bound ("Loading settings" not found within 300 ms). The test's
  second case (not-found pages answer the same status) passed both times.
- Why it is a flake and not the merge: every file these two cases run (the partner pages, the Settings layout and the Tags tab, their
  `loading.tsx`, `page-skeleton.tsx`, `hydrated()`) is byte-identical to lane 2's f710f435, and feat changed none of them after
  aee13304. Task 99's own report (m6) saw the same check fail twice at 100% CPU on different pages, and pass at 91%. CPU here was 90%,
  with lane 2's server on 3200 running.
- Every other page check passed, including the gated 404s under loading states (agency-os, authorizations, the Settings and Funding
  specs).
- The web server logged `Error: aborted` / "destination stream errored" / ECONNRESET lines (aborted client requests), as in earlier
  runs, and the known WorkflowList missing-key warning. No test failed on them.

## Release notes for staging

1. **Push the two migrations after 20261016150426, in order:** 20261016161204_app_shell, 20261016161240_clients_with_contacts. New
   functions only (security invoker, `search_path=''`, execute for `authenticated` only). No pack changed, so no `seed:packs`.
2. Task 99's own staging notes stand (task-99-report.md, Concerns): legacy HS256 signing makes `getClaims` call the Auth server twice per
   request, so move the project to asymmetric JWT signing keys; read app errors on Agency HQ, not from a 5xx rate (go-live §11(h)).
3. URLs did not change (route groups only). A missing or foreign record page answers 200 with noindex (EN246).

## Concerns

1. **C133 failed twice in a row** (full run and its one rerun, at different pages). Both are timing misses in `next dev` under 90% CPU
   with lane 2 running; I did not rerun it a second time, per the brief. A quiet-machine run of `loading.spec.ts` alone would confirm
   it. It belongs to 92-12.
2. A stale `.next/dev/types` from an earlier `next dev` broke `typecheck` again, now on the route-group moves (old `clients/page.js`,
   `workflows/page.js`). Clear it on any checkout that ran `next dev` before this merge, as after Merge 92.
3. Carried from Task 99 (not changed by this merge): legacy HS256 signing on staging makes `getClaims` call Auth twice per request;
   Contacts' `searchContacts` still does one `getUser`; the team's email lookups (C132); `app_shell` cost grows with the client count;
   the shell is all-or-nothing on failure; record-level not-found pages answer 200 with noindex (EN246).

## Final message

Status: DONE_WITH_CONCERNS

Commits on feat/automation-engine (from f415c076): 2ac8e7f0 (R1-m1), then 2b9ba34c, a08340e8, 869e6753, 8605a4ae, a546f7ae, 56cf9cb3,
6bd24e99, dbb627d1, 506bc448, 4ed198ff, 3b5eb62c, 018333fb, 27b467f4, e1610e2d, 9e050c01 (lane 2's e71c232f … f710f435, in order).
Migrations re-stamped to 20261016161204_app_shell and 20261016161240_clients_with_contacts (byte-identical). No rebuild migration, no
conflict stops.

Tests:
- test:db 6193/129 PASS (engine_steps 114; the done-only mutant fails the new case)
- unit 5383/5384 (what-if.test load flake, 19/19 on rerun)
- integration 709/71
- typecheck clean (after clearing stale `.next/dev/types`)
- lint 0 errors (2 warnings in untracked mocks)
- build OK; gen:types no diff
- full e2e 389/390; the 1 failure is C133 (loading.spec 300 ms check), which failed again at a different page on its one rerun
- demo:reset done

Not pushed.
