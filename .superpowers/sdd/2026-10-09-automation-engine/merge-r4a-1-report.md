# Merge R4a-1 (Ruling EN252): feat/automation-engine = feat/lane2l + Task R4a-1 (the Conversations inbox)

**Status: BLOCKED** (full e2e red on its first run under machine load: 329 passed, 12 failed, 55 did not run; every failed file passes
alone, 81/81. Not pushed: origin/feat/automation-engine stays 93f2ed20, local feat is b6b4f549.)

Checkout: lane 1, `C:\Users\Renan\Desktop\AI CRM Platform Automations` (stack 553xx, app 3100). Lane 2 (Worktrees\lane2, running Task
92-10b) and Worktrees\release-1 were not touched. No subagents, no cross-session messages. No `git add -A`. The only staging: three
`git mv` of the migrations and one `git add src/lib/plans/setup.ts` (section 3). Nothing under `.superpowers/`, nor
`docs/design/slogan-options.png`, `docs/screenshots/` or `scripts/walkthrough/`, was staged; the four ledger files that were already
modified stayed modified and unstaged. `.env.local` and `.demo/login.md` were not read.

## 1. Method

- `git log --oneline 93f2ed20..HEAD`: **15** commits, 295ed131 … 701e906c, as the brief says. Old head:
  701e906cb4d472b30b6a92aaf7ba05c0479ea03f.
- `git fetch origin`: origin/feat/lane2l = **65799a1c** (93f2ed20 + 92-12's 25 commits + the guard-test fix), origin/feat/automation-engine =
  93f2ed20.

I redid the commits with cherry-pick (the brief's second option, as in Merges 92-9 and 92-12) instead of `rebase --onto` plus `--exec`, so
each re-stamp is amended into the commit that added its migration before the next pick, and the later in-place edits land on the new name:

1. `git switch --detach origin/feat/lane2l`.
2. For each of the 15 commits, in order: `git cherry-pick <sha>` (no `-x`). After a pick that adds a migration:
   `npx supabase migration new <same name>` (a 0-byte file), remove that empty file, `git mv <old> <new>`, `git commit --amend --no-edit`.
3. The two later commits that edit a migration in place (f124b603: conversations and conversation_list_peek; a16e760e: conversations)
   were applied by git's rename detection to the new names: no stop, no old name came back (checked after each pick).
4. `git switch -C feat/automation-engine HEAD`; origin/feat/automation-engine (93f2ed20) and origin/feat/lane2l (65799a1c) are both
   ancestors of HEAD.

Process note: the first `npx supabase migration new conversations` hung after it wrote its 0-byte file, because the CLI reads a migration
body from stdin and the shell's stdin stayed open. I stopped that process and used the 0-byte file it had made. The next two ran with
`</dev/null` and exited at once.

## 2. Commit map (on 65799a1c)

| New | From | Subject (short) | patch-id |
|---|---|---|---|
| 1bbcab84 | 295ed131 | feat(conversations): data: one conversation per contact, triggers, read state, archive, stars, list, counts | differs only by the migration path; same without `supabase/migrations` |
| df770b00 | a9681422 | feat(demo): Northside opens Conversations with five customers | same |
| 56770174 | 885cdd96 | test(messaging): Task 102 review: pin the backfill, function security, activity time | same |
| e006d2ba | 6bef6c9c | test(conversations): pin each function's security mode, search_path, owner, grants | same |
| 2938debc | d515e154 | fix(demo): the owner's booking text and its reply fit any service deal | same |
| 6a4556ad | 128bcc5c | feat(conversations): the inbox: list, thread, contact pane, menu badge | same |
| 5e77660b | f6395806 | test(conversations): rls.test covers conversations and stars | same |
| 0817ede3 | e4f11f2a | test(conversations): CV001 is a CODE_MESSAGES refusal | same |
| 332bd397 | e7162a99 | feat(plans): Ruling EN260: Conversations is core | differs by the migration path and the one `setup.ts` comment line (section 3); same without both |
| a968317e | e1801929 | fix(conversations): pre-review: quick presses build on the filters last asked for | same |
| ee9fa884 | a238aa3c | fix(conversations): pre-review: Load more only when another follows (51 asked, 50 shown) | differs only by the migration path |
| d775e861 | f124b603 | fix(conversations): fix round 1 (linear backfill, EN261 read, …) | differs only by the migration paths |
| 42f4a9c2 | 9f489a23 | test(design): fix round 1: conversations is a route word | same |
| d37d5197 | a16e760e | fix(conversations): fix round 2: EN261 by a commit-order inbound counter | differs only by the migration path |
| **b6b4f549** | 701e906c | fix(conversations): fix round 2: Mark unread, Archive, Bring back keep focus; Load more reset pinned | same |

Full SHAs, in order: 1bbcab8458d7b92d6bd1947d23af11949a6a0b35, df770b008e9b5e861d9a3fe68147a6bd90f1b3d5,
5677017421b793ba5dfe6996345695f9a92ba93d, e006d2ba908ac2e2a4d604bde10e11c9b193541d, 2938debc65c2b64b32cd1bfa384a76cd1f15f2af,
6a4556ad5eb34fe41a61bf85a9879c5098f4921d, 5e77660b1c8149944215b29b99713fa6e742d26b, 0817ede3f347cd92b6b65cec2925811bc03dbad5,
332bd397483349f142c27b6763982e77b98fe87d, a968317e0ca54421ba4b85e79fa85bfebb5b4fb6, ee9fa884cd5127ca2625ea167d8eb66600886853,
d775e861c327f76ed428463220f6773229973420, 42f4a9c2d5994bac73d3858eb5a160b0a8193d3f, d37d519726f1976678510e610cf1114e8863189f,
b6b4f5499cfb36e0e7a536b13357c8bc18edae1d.

Each new commit carries exactly one `Co-Authored-By` line (the source's). Author and author date are the source's for all 15.

Checks at HEAD (b6b4f549):
- Of the paths R4a-1 changed (93f2ed20..701e906c, 45 files), every one is byte-identical to 701e906c except the three migrations (same
  blobs under new names) and `src/lib/plans/setup.ts` (one comment line, section 3).
- Of the paths lane2l changed (93f2ed20..65799a1c, 24 files), every one is byte-identical to 65799a1c.
- At every one of the 15 commits, the set of migration blobs equals the source commit's (lane2l's 014903 aside): each in-place edit landed
  on the new file.
- 65799a1c..HEAD: 45 files, +3228 −66. 93f2ed20..HEAD: 69 files, +3565 −141. Nothing under `.superpowers/` or `.claude/`, nor
  `supabase/config.toml`, `demo-safety.test.ts`, `docs/design/slogan-options.png`, `docs/screenshots/` or `scripts/walkthrough/`.

## 3. Stamp map

The brief names only `20261016222251_conversations.sql`, but R4a-1 has **three** migrations and all three sort before lane2l's
`20261017014903_redact_text_cap`, so all three were re-stamped. The CLI stamps in UTC (03:10–03:16 UTC on 10-17), so the new stamps sort
after 014903 and keep their order.

| Old (701e906c line) | New (feat) | Added in | Edited in place by | Blob (old = new) | Bytes | sha256 (first 16) |
|---|---|---|---|---|---|---|
| 20261016222251_conversations.sql | **20261017031025_conversations.sql** | 1bbcab84 (295ed131) | d775e861 (f124b603), d37d5197 (a16e760e) | ffebde3e5e48… | 20491 | bba82ca45df9ca1e |
| 20261016235142_inbox_core.sql | **20261017031624_inbox_core.sql** | 332bd397 (e7162a99) | — | 2fff8c2e63d8… | 12303 | 9058b43686ef17cd |
| 20261016235507_conversation_list_peek.sql | **20261017031645_conversation_list_peek.sql** | ee9fa884 (a238aa3c) | d775e861 (f124b603) | d9bfa1b25dd5… | 4313 | f35ead61ddaf5dc1 |

- Byte compare: `git show 701e906c:<old> | cmp - <(git show HEAD:<new>)`: all three equal; `git rev-parse` gives the same blob.
- `git log --name-only 65799a1c..HEAD` finds the old stamps 0 times.
- References to the old names outside `.superpowers`:
  - `src/lib/plans/setup.ts:9` named `20261016235142_inbox_core.sql`. I changed that comment to `20261017031624_inbox_core.sql` in the
    amended 332bd397 (the commit that added the line), so the pointer names a file that exists. Comment only; patch-id without the
    migrations and setup.ts equals e7162a99's.
  - `20261017031645_conversation_list_peek.sql:2` still says its body comes from `20261016222251_conversations.sql`. The migration stays
    byte-identical, so that comment is stale (Concern 2).
- `db reset` applied … 20261016214710_inbound_text_activity → 20261017014903_redact_text_cap → **20261017031025_conversations** →
  **20261017031624_inbox_core** → **20261017031645_conversation_list_peek**.

## 4. Newest bodies

No clash; no rebuild migration was needed.
- lane2l's only migration, `20261017014903_redact_text_cap`, re-creates one function, `private.redact_text(text)`, and restates its revoke.
- R4a-1 re-creates (`create or replace`): `private.default_setup`, `private.client_setup`, `private.client_has_module`,
  `public.client_entitlements`, `public.client_plan_set` (inbox_core) and its own `public.conversation_list` (peek). None is
  `redact_text`, and 014903 names none of them. Their previous newest definitions are all well before 014903 (plans_entitlements,
  plans_own_accounts, lender_hub_gate, and R4a-1's own conversations), so moving the three migrations after 014903 changes no body they
  were built from.
- R4a-1's migrations do not call or re-create `redact_text` or `redact_message`. The conversation preview reads the stored body, which
  `redact_message` (newest: 20261011050735_send_gate) masks before insert; with 92-12, a link longer than the 255 cap is masked as 92-12
  intends, and the preview shows that masked text.

## 5. Conflicts

**None.** No cherry-pick stopped, and no path was changed by both sides: the intersection of `93f2ed20..701e906c` (45 paths) and
`93f2ed20..65799a1c` (24 paths) is empty. The brief's likely spots:
- `tests/e2e/helpers.ts`, `tests/e2e/global-setup.ts`: changed only by 92-12. R4a-1's e2e changes are its own spec, `users.ts`,
  `navigation.spec.ts` and `design.spec.ts`, none of which 92-12 touched.
- The warm-up finds pages from `page.tsx` files, so it picked up `/clients/[clientId]/conversations` with no change (section 6).
- `src/lib/database.types.ts`: changed only by R4a-1 (92-12's function is in `private`). `gen:types` after the reset gives no diff.

## 6. Gate (lane 1 stack 553xx; each step once on b6b4f549; unit and e2e never together; lane 2 was running beside this)

Gate session (2026-10-17, 04:43–06:37 UTC). Start checks: HEAD b6b4f549; nothing staged; no code file modified; origin/feat/lane2l
(65799a1c) and origin/feat/automation-engine (93f2ed20) both ancestors of HEAD; 15 commits on lane2l. Five ledger files were modified, not
four: `.superpowers/HANDOFF.md` changed at 04:28 UTC, after sections 1–5 were written (not by this session). All five stayed unstaged.

| Step | Result | Time |
|---|---|---|
| `npx supabase db reset` | exit 0; 296 migrations; the last five 214710 → 014903 → 031025 → 031624 → 031645 | 47 s |
| `seed:packs` | exit 0; 13 new packs | — |
| `demo:seed` | exit 0; 6 clients, 162 contacts, 159 deals; Northside: Conversations 5 with texts and calls, 3 unread | — |
| `test:db` | **PASS**: 132 files, 6342 tests | 280 s |
| unit (`npm test`) | **PASS**: 236 files, 5440/5440 | 37 s |
| `test:int` | **PASS**: 71 files, 725/725 (C141's GHL poll test passed) | 1222 s |
| `typecheck` | exit 0 | 15 s |
| `lint` | exit 0: 0 errors, 2 warnings, both in tracked ledger mock scripts (`.superpowers/.../design/mock-src/98-batch1.mjs:414`, `partners.mjs:5`), not in this merge's diff | 42 s |
| `build` | exit 0; `/clients/[clientId]/conversations` built | 26 s |
| `gen:types` | **no diff**: the file's blob is 66698c62, the same as HEAD's. The CLI writes LF and `core.autocrlf=true`, so `git status` showed ` M` with an empty `git diff`; `git checkout -- src/lib/database.types.ts` put back the CRLF copy of the same blob | — |
| full e2e (`npm run test:e2e`, warm-up 83/83 pages in 76 s, slowest 8.2 s) | **FAIL on the first run**: 396 tests, **329 passed, 12 failed, 55 did not run** (later tests of the serial describes) | 58.7 min |
| `demo:reset` | exit 0 (Northside Conversations: 5, 3 unread) | 25 s |

**The 12 failures** (first run):

| # | Spec:line | What failed |
|---|---|---|
| 32 | authorizations.spec:30 | 30 s test timeout; the publish status stayed empty |
| 34 | business-credit.spec:42 | 5 s wait after a save: "Claimed by the vendor" list still empty |
| 37 | calls.spec:54 | 30 s test timeout; "Twilio connected." not shown yet |
| 169 | invoices.spec:106 | 30 s test timeout in `locator.textContent` (invoice row) |
| 176 | lenders.spec:42 | 30 s test timeout in `page.waitForFunction` |
| 191 | navigation.spec:145 | 30 s test timeout in axe's `page.evaluate` |
| 201 | partners.spec:428 | 5 s wait after a save: "Rate saved." shown, "Now:" still "No rate set" (the refresh had not arrived) |
| 209 | payments.spec:249 | 30 s test timeout in `page.goto` |
| 304 | signing-signers.spec:82 | 30 s test timeout; `page.reload` ERR_ABORTED |
| 309 | signing-write.spec:68 | 30 s test timeout in `toHaveURL` |
| 314 | signing.spec:62 | 30 s test timeout; a status text not shown yet |
| 320 | submissions.spec:72 | 30 s test timeout; `page.goto` on a closed page |

Error contexts of the first run are kept in the session scratchpad (`gate/e2e-first-run-results`).

**Cause: machine load, not R4a-1 code.**
- CPU was sampled every 10 s from 05:25 UTC (after the first three failures) to the end of the run: 248 samples, average 96.4%, 196 of
  them at 97% or more. At 05:45 UTC a Blender process outside this build used 45.8% of all 8 cores; Roblox Studio was open, and lane 2 ran
  its own Playwright run (workflows.spec, with its own `next dev`) from 05:23 UTC. The warm-up took 76 s, against 25–51 s in the single-file
  runs below (one outlier at 120 s).
- Shape: 2 of the 12 are C140's exact shape (a 5 s wait right after a server action and its refresh). The other 10 are a wider form of the
  same thing: the whole test ran out of its 30 s while pages loaded (`page.goto`, `page.reload`, `page.evaluate`, `waitForFunction`).
- **Each of the 12 files run alone once** (06:13–06:37 UTC, CPU average 93.2% over 126 samples, lane 2 active in 35 of them):
  authorizations 2/2, business-credit 3/3, calls 6/6, invoices 8/8, lenders 9/9, navigation 11/11, partners 5/5, payments 10/10,
  signing-signers 5/5, signing-write 5/5, signing 6/6, submissions 11/11: **81/81 passed**. `demo:reset` ran again after them (exit 0).
- R4a-1's link: of the 12 specs, R4a-1 changed only navigation.spec, one line at :48 (Conversations in the menu check); the failure was
  at :145 (axe timeout) and the file passes alone. R4a-1's own specs passed in the full run: conversations + design **46/46**. The one thing
  R4a-1 adds to every client page is a background `POST /api/shell` (`unread`: one `conversation_counts` call) for the menu badge; it is a
  Route Handler, not a server action, so it does not queue behind saves, but it is one more request per page for `next dev` under load.
- `next dev` logged 44 `uncaughtException: Error: aborted` (ECONNRESET) and 10 "The destination stream errored while writing data"
  lines: requests the browser dropped when a test timed out or navigated away. They cluster around the failures; the server stayed up.

**Decision.** The brief's bar is a full e2e pass on the first run. 12 failed and 55 did not run, so the gate is red. The cause is load
(C140's class, wider than its row says), and nothing points at R4a-1 code. C141 did not show (int 725/725). **I did not push.** I did not
re-run the full suite. The next step is one full e2e run on b6b4f549 when the PC is quiet (Blender closed, lane 2 idle), then the push, or
a controller ruling that accepts this run with the 81/81 single-file evidence.

## Release notes for staging

1. **Push three migrations after `20261017014903_redact_text_cap`, in this order:** `20261017031025_conversations`,
   `20261017031624_inbox_core`, `20261017031645_conversation_list_peek`. The old 222251/235142/235507 stamps were never on origin
   (origin's feat was 93f2ed20 before this push). I did not check any hosted database.
2. The conversations migration runs `private.conversations_backfill()` in the migration (one set-based statement; R4a-1 timed 20,000
   conversations at 1.17 s).

## Concerns

1. **Not pushed: the full e2e failed its first run** (329 passed / 12 failed / 55 did not run, 58.7 min, CPU ~96%). All 12 files pass
   alone (81/81). Needs one full run on a quiet PC, or a ruling. origin/feat/automation-engine is still 93f2ed20; local feat is b6b4f549,
   a fast-forward from it.
2. **C140 is wider than its row.** At this load, 10 of the 12 failures were whole-test 30 s timeouts on page loads, not only 5 s waits
   after a save. Work outside the build (Blender at ~46% of all cores, Roblox Studio) plus a second lane makes the first-run bar unreliable.
   I did not edit `task-92-plan.md`; the controller may want to widen C140's row.
3. `20261017031645_conversation_list_peek.sql:2` still names its body's source as `20261016222251_conversations.sql` (the migration stays
   byte-identical, so the comment is stale). From section 3.
4. Five ledger files were modified at the start of this session, not four: `.superpowers/HANDOFF.md` changed at 04:28 UTC by someone
   else. None were staged.
5. `gen:types` writes LF; with `core.autocrlf=true`, `git status` shows the types file as modified though its blob equals HEAD's. Restored
   with `git checkout` of the same blob.

## Final message

BLOCKED. feat/automation-engine b6b4f549 = feat/lane2l 65799a1c + the 15 R4a-1 commits; three migrations re-stamped (031025, 031624,
031645), no conflicts, no rebuild. Gate on b6b4f549: test:db 6342 PASS, unit 5440/5440, int 725/725, typecheck/lint/build clean,
gen:types no diff, full e2e **329/12 failed/55 not run** on the first run under ~96% CPU (load: Blender, lane 2); all 12 failed files
pass alone, 81/81; R4a-1's own specs 46/46 in the full run; demo:reset done. Not pushed: origin/feat/automation-engine stays 93f2ed20.
Next: one full e2e on a quiet PC, then `git push origin feat/automation-engine` (fast-forward), or a ruling.
