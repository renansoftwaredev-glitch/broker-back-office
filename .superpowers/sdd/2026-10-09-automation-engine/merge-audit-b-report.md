# Merge Audit B report: feat/lane2-audit-b2 = origin/feat (R5a-2, 5cdb1d39) + zod 4.6.7 + Audit Batch B

**Update after EN385:** DONE. The fix round is green, and both branches are pushed: `feat/lane2-audit-b2` and `feat/automation-engine`
are at **bab3d9d2** (a fast-forward from 5cdb1d39). Details are in "Fix round (EN385)" at the end. The status below is the first gate's.

**Status:** BLOCKED (gate run in full; NOT pushed). Local head **3b2607d9** (24 commits on 5cdb1d39). Neither `feat/lane2-audit-b2` nor
`feat/automation-engine` was pushed. The EN381 push condition is not met: the zod 4.6.7 bump (EN384) changes zod's union error and broke two
tests that are on no known list: unit `signing/document.test.ts` (fixed here in 3b2607d9) and int `signing-bulk.test.ts` (not fixed; fails
alone). `npm audit --omit=dev` is 0 and e2e is 442/442, so a ruling on the zod fallout is the only thing left.

## Commit map (21 picked, none skipped: no Audit B commit touches `.superpowers/`)

| Audit B | Here | Subject (short) |
|---|---|---|
| (new) | 58eb4ea2 | chore(deps): zod 4.6.5 to 4.6.7 (exact pin), GHSA-mrhx-c7xc-m3w5 (EN384) |
| d8a49290 | fa06bbe4 | fix(audits): Batch A re-review Minors A and B |
| d3156851 | d237080a | feat(audits): Task 2 tables |
| ca43b1f5 | ced7ec05 | feat(audits): Task 3 functions and actions (the one conflict, see below) |
| eb0f2bf2 | 4f000def | feat(audits): Task 7 worker, audit_behind on Health |
| 4a329104 | 5662fb23 | feat(nav): Audits, Site opt-outs |
| 804b93c3 | 238fd84a | fix(audits): Task 7 tool link 200 characters |
| 216d3c10 | 63693abe | feat(audits): Task 8 screens and opt-out page |
| 4faa2954 | 26ea9bbc | test(e2e): Task 8 pins |
| ca545902 | 8dde646a | fix round 1 I1 |
| 891bd937 | de3aae7b | fix round 1 M1 |
| a5b8322a | 7e14a0ce | fix round 1 M3 |
| 3da180a0 | 0429d160 | fix round 1 M2 |
| 67786389 | 66a88ac8 | fix round 1 M4 |
| 95ed40d2 | 767f515b | fix round 1 M11 |
| be2bd635 | 3db29486 | fix round 1 M7 |
| ddeda416 | 1550e212 | fix round 1 M8 |
| 721bcd57 | 2a7e81de | fix round 1 M5 |
| a857754e | 636029ce | fix round 1 M6 |
| 35ccb8d2 | 94ce128c | fix round 1 M9 |
| 56df5b7e | d664ea81 | re-review 1 R1 |
| 25b0b5ab | 920f02f8 | re-review 1 R2 |
| (new) | c611e547 | chore(db): re-stamp Audit B's first three migrations |
| (new) | 3b2607d9 | fix(signing): document block picked by its type (zod 4.6.7 fallout, see Gate) |

`npm ci` was run first (the worktree's node_modules predated Audit A's parse5). The branch's upstream was unset after `git switch -c`, so a bare
`git push` cannot reach feat.

## zod bump (58eb4ea2)

`npm install zod@4.6.7 --save-exact`: package.json `"zod": "4.6.7"`, package-lock.json root pin and `node_modules/zod` 4.6.7 (integrity
sha512-g8W2...). `npm ls zod`: every 4.x dependant dedupes to 4.6.7; shadcn's @shadcn/registry keeps its own zod 3.25.76 (a dev tool, unchanged).
4.6.7 is the newest zod (`npm view zod dist-tags`: latest 4.6.7, published 2026-10-12).

## Conflicts (one commit, ca43b1f5)

- `src/lib/actions/common.ts`, `CODE_MESSAGES`: feat's `BK013` (R5a-2) and Audit B's `BA001`-`BA005` both kept: BK012, BK013, BA001-BA005,
  then BA006 (Audit A), then Audit B's BA007.
- `tests/unit/audit/labels.test.ts`, `CODES`: R5a-2's Settings → Calendars codes and Audit B's `business_audit.deleted`, `audit_optout.added`,
  `audit_optout.removed` both kept.
- Auto-merged and checked by reading both sides' diffs: `src/lib/nav.ts` (R5a-2's Calendars and My availability in SETTINGS_GROUPS; Audit B's
  hasAudits, Audits, Site opt-outs in the menus: different blocks), `tests/unit/nav.test.ts`, `tests/e2e/navigation.spec.ts`,
  `src/lib/audit/labels.ts`, `src/lib/database.types.ts`, `tests/unit/automation/describe.test.ts`.
- Not conflicts after all: `docs/go-live.md` (feat did not change it since 365a2214). Settings page-count pins: Audit B adds no Settings page,
  so R5a-2's staff 15 (agency-os.spec) and the nav.test lists stand; Audit B's Records and compliance pins (design.spec 4, navigation.spec) are
  agency-menu pins R5a-2 does not touch. All passed in the gate.

## Migrations

Re-stamped (rename only, byte-identical, c611e547). feat's newest is `20261024010036_calendar_settings_fix`. Three Audit B files sorted
before it. They now sort after it and before Audit B's own `20261024010840`, so Audit B's order is unchanged. The stamps were picked by hand in
that gap; `migration new` would stamp them after `20261024013922` and break Audit B's order.

| Old | New |
|---|---|
| 20261023032950_business_audit_tables.sql | 20261024010100_business_audit_tables.sql |
| 20261023033540_business_audit_functions.sql | 20261024010200_business_audit_functions.sql |
| 20261023034429_business_audit_worker.sql | 20261024010300_business_audit_worker.sql |

Not re-stamped (already after 20261024010036): 20261024010840, 20261024011625, 20261024011745, 20261024013922. Three of them name the old file
names in their header comments (`-- (20261023034429_business_audit_worker.sql)`, and so on). Left as they are (rename only).

Re-created functions checked. feat gained only R5a-2's two migrations since 365a2214. Between them they re-create `calendar_archive`,
`calendar_members_set`, `schedule_save`, `schedule_delete`, `private.audit_settings` and `private.calendar_people_audit_row`, and create
`calendar_delete`, `private.calendar_audit` and `private.schedule_audit_row`. Audit B re-creates only `private.health_check` (from
20261019225124, still the newest on feat) and its own `business_audit_*` functions. Neither side touches the other's functions, and Audit B's
tables have no `audit_settings` trigger. **No new migration.** No pack or `content.test` change on either side, so **no pack bump**.
`db reset --local` applied everything through 20261024013922 with no error.

## Gate (lock `Worktrees\e2e.lock`, holder "lane 2 merge Audit B", 2026-10-23 23:12:14 to 2026-10-24 00:36:33, lane 2 stack)

| Step | Result |
|---|---|
| db reset, seed:packs, demo:seed | done 23:12 to 23:13 ("Seeded 14 new pack(s)"; demo 6 clients, 162 contacts, 159 deals, 155 tasks) |
| test:db | **PASS, 156 files, 7,516 tests** (262 s) |
| unit (on c611e547, before the fix) | **2 failed / 6,105 passed, 277 files** (86 s). See failures 1 and 2 |
| unit on the fix head 3b2607d9 (one run, after the fix) | **6,107 / 6,107, 277 files** (67 s) |
| int (verbose, on 3b2607d9) | **873 passed / 1 failed, 83 files** (1,576 s). See failure 3. C180 and C184 did not fire |
| typecheck | clean |
| lint | 0 errors, 2 warnings (`.superpowers/.../mock-src/98-batch1.mjs` `fee`, `partners.mjs` `CSS`; not code) |
| build | OK (Next.js 16.4.2, Turbopack, compiled in 10.4 s) |
| gen:types | no diff (`git diff --quiet` exit 0; the file showed as touched by line endings only; restored with checkout) |
| WHOLE e2e (on 3b2607d9) | **442 passed, 0 failed, 0 flaky, 0 did not run** (39.7 min, 23:56:20 to 00:36:04). No C172, no C183, no picker |
| npm audit --omit=dev | **0 vulnerabilities** |
| demo:reset | done 00:36:29; lock removed 00:36:33 |

Logs (not in the ledger: this folder takes only the report):
`C:\Users\Renan\AppData\Local\Temp\claude\C--Users-Renan--claude-spares-spare-GrgiN1\c779e422-3cb0-4a44-bf97-bd5ab7386f82\scratchpad\merge-audit-b\`
(testdb.log, unit.log, unit-fixhead.log, int.log, typecheck.log, lint.log, build.log, e2e.log, zodunion.mjs).

CPU: 77% at 23:19:40 (after unit; top processes Roblox Studio and VALORANT), 94% at 23:24:48 (int starting).

### Failures

1. **unit `tests/unit/proposals/draft.test.ts` > "prefillDraft keeps a free price of 0 ..."**: timed out at 5,000 ms (8,390 ms) under load. Alone once:
   **16/16, 1.78 s**. A load timeout. It is not on the EN381 list, but it is not caused by this merge.
2. **unit `tests/unit/signing/document.test.ts` > "Minor 2: ... the line and run limits say what to do in plain words"**: got `"Invalid input"`,
   expected "Use 1,000 lines or fewer in one paragraph or list". Alone once: **fails (1 of 11)**. Deterministic, and **caused by the zod
   bump**. In 4.6.7 the GHSA fix (`capSize` in `zod/v4/core/schemas.js`) checks an array's maximum before reading its items and marks that
   `too_big` issue `continue = false`. A plain `z.union` returns an option's own issues only when exactly one option is not aborted. With the
   text block now aborted as well, every option is aborted, and the union reports `invalid_union`, "Invalid input". On 4.6.5 the same test
   passed (R5a-2 gate: unit 6,049/6,049). **Fixed in 3b2607d9**: `block` in `src/lib/signing/document.ts` is now
   `z.discriminatedUnion("type", [...])`, so the matching block's own issue comes back, and the cap still applies before the items. The file
   then passed 11/11 (signing folder 77/77), and the whole unit suite passed 6,107/6,107 on that head.
3. **int `tests/integration/signing-bulk.test.ts` > "only owners and admins start one, and at most 500 contacts go in one send"**: got
   `fieldErrors: { selection: "Invalid input" }`, expected `{ "selection.ids": "At most 500 contacts go in one send. Narrow the list." }`.
   Alone once: **fails (1 of 3)**. Same cause: `bulkSelection` in `src/lib/actions/signing.ts` is a plain union of `{segment_id}`, `{filter}`
   and `{ids: array.max(500)}`. **Not fixed.** These options have no shared discriminator. Each fix that keeps both the field path (the form
   reads `fieldErrors["selection.ids"]`, `bulk-send-form.tsx:221`) and the cap changes the schema's shape or its exported input type. That is a
   choice for the controller (see below).

### The same zod change, found by reading and a probe (no test covers them)

A probe with these shapes on zod 4.6.7 (`scratchpad\merge-audit-b\zodunion.mjs`) prints "Invalid input" for both:
- `src/lib/actions/workflows.ts:658` `bulkSelection` (`ids` `.max(10_000, WF005)`): Add to workflow with over 10,000 picked contacts loses
  "Pick 10,000 contacts or fewer." and its `selection.ids` path (bulk-add.tsx reads fieldErrors).
- `src/lib/automation/webhooks.ts:84` `personPath` (`z.union([path, z.array(path).max(5, "Use 5 paths or fewer")])`): six paths lose that message.

The other unions in src were checked. `nodeSchema`, `onFailSchema` and `waitSchema` are discriminated unions. The rest hold no capped array.
Outside unions, the only change is that an over-cap array now stops its parent's later refinements. No test caught that.

## Push

Not pushed: failure 2 (now fixed) and failure 3 are not on the EN381 list. Failure 1 is a load timeout, also not on the list.
`origin/feat/automation-engine` stays **5cdb1d39**, unchanged since the start (fetched at 00:36). A push would still fast-forward 24 commits.
Commands once a ruling allows:

- `git push -u origin feat/lane2-audit-b2`
- `git push origin origin/feat/lane2-audit-b2:refs/heads/feat/automation-engine`

## For the controller

- Rule on the zod 4.6.7 fallout. Options:
  - (a) A small lane 2 fix round before the push:
    - signing and workflows `bulkSelection`: three optional keys in one strictObject plus an exactly-one check, or another
      key-picked form that keeps `selection.ids`;
    - `personPath`: the same idea, or a union `error` that names the limit;
    - then rerun unit, int and the touched e2e specs (bulk send, bulk add, webhooks).
  - (b) Accept failure 3 as a known regression and push. Over-cap bulk selections would show no message at the picker until it is fixed.
  - (c) Pin zod back to 4.6.5. That brings back GHSA-mrhx-c7xc-m3w5 (memory exhaustion at every server action's input).
- Accept or drop 3b2607d9 (the discriminated union for document blocks). It is the smallest fix for failure 2, and int and e2e both ran on it.
- C180 and C184 did not fire. No sign-in (C172) or drag-sentence (C183) failure in this full run.
- `client-audits/` was not opened. No skip-worktree file was staged. The lane 1 tree and the 543xx stack were not touched.

## Fix round (EN385)

**Status:** DONE. Pushed. `origin/feat/lane2-audit-b2` and `origin/feat/automation-engine` are both at **bab3d9d2**, 27 commits on
5cdb1d39. feat had not moved, so the push was a fast-forward (`5cdb1d39..bab3d9d2`, no force). main was not touched.

### Search

I searched every zod union in `src/` (`z.union`, `z.xor`, and zod `.or(`; only Supabase query `.or(` calls turned up besides) for a branch
that holds a capped collection. In 4.6.7 a capped array, Map or Set (`.max`, `.length`, `.size`) is checked before its items; strings are
not. `src/` has no `z.map` and no `z.set`.

| Union | Capped collection in a branch? |
|---|---|
| `actions/signing.ts` bulkSelection (`ids` `.max(500)`) | **yes**: fixed (decc4a89) |
| `actions/workflows.ts` bulkSelection (`ids` `.max(10_000)`) | **yes**: fixed (bab3d9d2) |
| `automation/webhooks.ts` personPath (`z.array(path).max(5)`) | **yes**: fixed (ac59ce12) |
| `signing/document.ts` block (`lines` `.max(1_000)`, runs `.max(500)`) | yes: fixed in the gate (3b2607d9, discriminated union) |
| `signing/document.ts` run, `signing/signers.ts` signerSchema, `payments/spec.ts` payAmount, `automation/catalog.ts` workflowRef / `to` / `from` / `amount` / schedule `params`, `automation/definition.ts` approver / goal `then`, `automation/webhooks.ts` source, `automation/conditions.ts` and `segments/schema.ts` value, `actions/calendars.ts` weekStart, `actions/contacts.ts` owner, `actions/payments.ts` amount | no: scalars, strings and objects only |
| `catalog.ts` ownerParams (`users` `.max(20)`), `definition.ts` nodeSchema / onFail / wait | already `z.discriminatedUnion`: they return the matched branch's own issues |
| the `filter` branch of both bulkSelections (`segmentFilterSchema`) | its `all` array has no cap |

### Fixes (one commit each, staged by path)

The three schemas share one pattern. No branch has a mode or type key to discriminate on. So the cap is checked first, on the length
alone, by `z.unknown().refine(...)`, and the value is then piped into the same union. A zod pipe stops on any issue, so the union never
reads an over-cap list, and its items are never parsed (the GHSA protection holds). The refine puts the cap message under the key the
form reads. Every other input reaches the same union as before, so the accepted inputs and the other messages are unchanged. The
exported input types stay the union's own (`BulkSendSelection`, `BulkSelection`); the output types are unchanged (`Mapping`, the
`z.output` types the helpers take).

| Commit | File | Key and message | Test that failed on 4.6.7 without the fix |
|---|---|---|---|
| ac59ce12 | `src/lib/automation/webhooks.ts` personPath | `mapping.fields.<field>`: "Use 5 paths or fewer" (the form reads `mapping.fields.${key}`) | `tests/unit/automation/webhooks.test.ts` "a person's value may name several paths": new assertion `[["fields.email", "Use 5 paths or fewer"]]` (got "Invalid input"), plus an item error still under `fields.email.1` |
| decc4a89 | `src/lib/actions/signing.ts` bulkSelection | `selection.ids`: SG017 "At most 500 contacts go in one send. Narrow the list." (bulk-send-form.tsx reads `selection.ids`) | `tests/integration/signing-bulk.test.ts` "at most 500 contacts" (the gate's failure 3): failed before, 3/3 with the fix |
| bab3d9d2 | `src/lib/actions/workflows.ts` bulkSelection | `selection.ids`: WF005 "Pick 10,000 contacts or fewer." | `tests/unit/actions/workflows.test.ts` "a bulk add refuses ...": new refusal row with 10,001 ids (got `{ selection: "Invalid input" }`) |

The two new assertions were run before the fixes and failed for that reason (got "Invalid input"). A probe of edge inputs for
personPath gave the same results before and after the fix: an explicit `undefined`, `5`, `null`, five paths, one path.

### Checks (lock `Worktrees\e2e.lock`, holder "lane 2 merge Audit B fix", 02:05:05 to 02:33:43; I waited for lane 1's "Task R5a-3" lock, 00:36:40 to about 02:04, whose processes were alive)

| Step | Result |
|---|---|
| unit (full) | **6,107 / 6,107, 277 files** (the two new checks are assertions inside existing tests) |
| int (full, verbose) | **874 / 874, 83 files** (1,121 s, 02:05:41 to 02:24:22); signing-bulk passes |
| typecheck | clean |
| lint | 0 errors, the same 2 warnings (`.superpowers/.../mock-src/98-batch1.mjs`, `partners.mjs`) |
| build | OK (Next.js 16.4.2, compiled in 6.0 s) |
| e2e: signing-handoff.spec.ts (bulk send), workflows.spec.ts (Add contacts), connections.spec.ts (webhooks) | **66 passed, 0 failed, 0 flaky** (3 + 50 + 13; 7.2 min) |
| demo:reset | done 02:33:42 |

No failure, so no CPU sample or single-file rerun was needed. Not rerun in this round, as EN385 listed: test:db, gen:types, the whole e2e and
npm audit. No migration, package or lockfile changed since the first gate, whose results for those steps stand: 7,516, no diff, 442/442 and 0.
During development, outside the lock, I ran a few targeted files and one `tsc --noEmit`.

Logs: `C:\Users\Renan\AppData\Local\Temp\claude\C--Users-Renan--claude-spares-spare-GrgiN1\c779e422-3cb0-4a44-bf97-bd5ab7386f82\scratchpad\merge-audit-b\`
(fix-unit.log, fix-int.log, fix-typecheck.log, fix-lint.log, fix-build.log, fix-e2e.log).

### For the controller

- feat now holds R5a-2, zod 4.6.7 and Audit Batch B. Lane 1's R5a-3 started from 5cdb1d39, so it rebases onto bab3d9d2. Any
  worktree that moves onto feat needs `npm ci` (zod 4.6.7; parse5 since Audit A).
- main still pins zod 4.6.5. It gets this bump and these four fixes with the next release (EN384).
- A new zod union whose branch holds a capped list needs the same treatment: a discriminated union, or the length checked first.
