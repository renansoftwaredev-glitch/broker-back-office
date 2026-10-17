# Task 92-11 report: Documents and storage (lane 2)

Implementer, 2026-10-17. Lane 2 (`AI CRM Platform Worktrees\lane2`, stack 563xx, app 3200), branch `feat/lane2s` from origin `feat/automation-engine` at 3d601b0e (checked). Rows C72, C73, C74, C75 and C115. Skills used: karpathy-guidelines (ponytail), TDD, supabase/postgres practices (by the existing patterns), verification-before-completion. No subagents.

## Status: DONE, pushed (`origin/feat/lane2s` = f705b637). The gate has one failure outside this task and two load flakes, with evidence below.

## What changed

| Row | What changed | file:line |
|---|---|---|
| C73 | The saved-contracts list leaves out written files in the query: an anti-join on `signing_written_files` (`!left` embed with `is null`), before `.limit(50)`. The 50 newest are now the 50 newest real uploads. | `src/lib/data/load.ts:263-273` |
| C72 | Nightly sweep `private.signing_written_sweep()` (pg_cron `signing-written-sweep`, `11 4 * * *`): a written-template file that no template has, and that no request (original or signed), document request, registration or submission points at, is deleted, at most 1000 a night, each in a subtransaction that catches 23503/55000/23514 (it stays). The row's key goes with it (cascade); the vault's delete guard logs `dispose` by the system. Its object is listed in `private.vault_removals`. | `supabase/migrations/20261017182834_vault_removals.sql:66-101`, `:144` |
| C115 | A client delete (the purge) lists every object in the client's own vault folder (`<id>/<uuid>` only; `like '<id>/%'` never reaches `<id>0/`), and the client in `private.purged_clients` with its agency, by a statement-level `after delete` trigger on `public.clients`. | same migration `:16-61` |
| C72, C115 | The removal: the daily vault run (`POST /api/vault/dispose`, after `disposeDue`) calls `removeListed`: `vault_removals_due` (unscoped listing, never a path a vault document still has, ≤ 1000) → per client `checkPath` → Storage API `remove` → `vault_removals_done` through scopedDb (drops only that client's paths whose object is gone; a purged client's count grows; when its last is gone, `client.files_removed` is audited with `{"files": n}` only, actor null). Batches, a 10 s budget, a batch that drops nothing ends the run. Idempotent: paths stay listed until the object is gone. | `src/lib/vault/dispose.ts:26`, `:80-130`; migration `:105-140`; `src/app/api/vault/dispose/route.ts:3`, `:20-22` |
| C115 | Audit label "Removed a deleted client's files". | `src/lib/audit/labels.ts:36` |
| C74 | `closeMenu` gives the opener the toolbar's one tab stop (`rove`, shared with the arrow keys) before focusing it. | `src/components/document-writer.tsx:422-431`, `:557-567` |
| C75 | The unprintable-characters note is one always-present `<p role="status" aria-live="polite">` (visually hidden while empty, so no extra gap). The chip nit: copy and cut in the editor leave out a chip's hidden words (`copyWords`); a chip copied and pasted back gives its label only. | `src/components/document-writer.tsx:59-61`, `:233-245`, `:285-286`, `:624-627` |
| docs | go-live §10 and §11 (b): the new job, and when a purged client's files leave Storage. | `docs/go-live.md` |
| guard | The admin-client guard's list notes the daily run's new service-role use and its reason. | `tests/unit/admin-client-guard.test.ts:16-18` |

### What the purge deletes today (C115, found first)

`private.purge_deleted_clients()` (`20261012170749_client_trash.sql:744`, cron `client-purge`, `41 3 * * *`) deletes the `public.clients` row of each client in Deleted for 30 days, in a subtransaction per client. It is SQL-only. By `on delete cascade` that takes 125 tables (105 named directly: every client-scoped public table, `vault_documents`, `vault_values`, the signing tables, and private tables such as `vault_secrets` (the vault's keys), `automation_events`, `oauth_states`, the counters). The Vault-delete triggers on `connections`, `ghl_connections` and `webhook_endpoints` remove their Supabase Vault secrets. It removed nothing from Storage (`storage.objects` refuses SQL deletes). The Storage removal is therefore a **follow-up job**: the step after `disposeDue` in the existing daily vault run (04:23 UTC, 42 minutes after the purge), which already holds the service role, Storage, batching and a time budget. No new route, cron call or secret.

### C72: sweep, not the same transaction

Picked the nightly sweep. Why:
- the Storage object can only go through the Storage API, which the save's transaction cannot call;
- it also clears versions superseded before this change;
- a request is only ever removed with its client, so nothing is lost by waiting a night;
- `signing_template_save` (shared with the other lane) is untouched.

## Delete-safety tests (every delete path)

| Path | Proves | Test |
|---|---|---|
| Purge listing | only P's own `<P>/<uuid>` objects are listed; never `<P>0/…`, a non-vault name, or another client's object; nothing is removed by SQL | `supabase/tests/vault_removals.test.sql` (C115 block) |
| `vault_removals_due` / `_done` | a path a live vault document has is never listed nor dropped; another client's `done` call never drops P's paths; a path is dropped only once its object is gone; partial run finished by the next; audit once, count only; re-run changes nothing | same file (daily run block) |
| Sweep | keeps a template's current file, a sent request's original, a held file, a registration's file, a submission's file and a non-written upload; a file a foreign key still points at (a signer's signature, not in the listing) stays with its row, key and object; second sweep finds nothing | same file (C72 block) |
| `removeListed` | a listed path outside its client never reaches Storage and is logged without the path; a Storage failure drops nothing and keeps Storage's words out of the log | `tests/unit/vault/dispose.test.ts` (4 new tests) |
| Real Storage, C115 | a deleted client's 3 files go; another client's file stays; a failing Storage run removes nothing; a run stopped after Storage and before the database is finished; audit `{files: 3}` by the system, once | `tests/integration/vault.test.ts` (last test) |
| Real Storage, C72 | after save v1, send, save v2, save v3: the sweep deletes only v2 (row and object); v1 (the request's) and v3 (current) stay and still open; the request still signs | `tests/integration/signing-write.test.ts` (last test) |
| C73 | 60 contracts, the newest 50 written: the 10 uploads under them are offered | `tests/integration/signing-write.test.ts` |

E2E: `signing-write.spec.ts` checks the opener's `tabindex="0"` and a single tab stop after Escape (seen failing before the fix: `-1`), the note as a `status`, and a copied chip giving "Contact first name" only.

## Commits (feat/lane2s, on 3d601b0e)

| Commit | Subject |
|---|---|
| bcd485c1 | fix(signing): saved contracts leave out written versions in the query, before the limit of 50 (C73) |
| 03eb27c7 | feat(vault): purged clients' files and unused superseded written versions leave Storage (C72, C115) |
| 665d3e47 | fix(signing): document writer keeps one toolbar tab stop after Escape, a live note, and chip copies without hidden words (C74, C75) |
| b72a6908 | fix(vault): client.files_removed in words on the Audit log; the sweep keeps a file whose path is not a vault path |
| c1b70828 | test(db): the vault's pinned function list names vault_removals_due and vault_removals_done (found at the gate) |
| f705b637 | docs(go-live): signing-written-sweep in the scheduled jobs, and a purged client's files leave Storage at the next vault run (found at the gate) |

## Gate

Run on a fresh `db reset` + `seed:packs` + `demo:seed` of the branch. Every full suite took `e2e.lock` (holder, suite and start time) and released it.

| Step | Result |
|---|---|
| test:db | 1st run: 6468/6469, 1 failure. That was a real finding: `vault.test.sql` #106 pins the list of `public.vault_*` functions, and the two new ones were missing. Fixed in c1b70828, then a full re-run: **PASS, 6469 tests, 134 files**. |
| unit | 1st run: 5544/5545, 1 failure. That was a real finding: `go-live-lists.test.ts` checks that go-live §11 (b) lists every cron job. Fixed in f705b637, then a full re-run: **5545/5545, 242 files**. |
| int (verbose, to a file) | **740/741, 72 files, 1383 s.** The one failure is `client-messages.test.ts` "a text due at 21:00 local waits for 09:00": expected 09:00, got 12:00. Run alone once, it fails the same way, so it is deterministic and not load. The cause is outside this task: it ran on Saturday 19:27 UTC, so the test picked Europe/Moscow (22:27 Saturday), and the next opening is Sunday, when texts start at `sunday_start` 12:00 (`20261011050735_send_gate.sql:108`, `:308`). The test expects 09:00 on every day. It fails each Saturday evening (UTC) and passes on other days. The files this task touches are not involved. |
| typecheck | pass |
| lint | 0 errors (2 warnings, both in untracked `.superpowers/` mock files) |
| build | pass |
| gen:types | no diff |
| e2e (signing ×6, vault, clients-contacts) | **29 passed, 2 failed, 6 did not run** (serial follow-ons), 7.3 min. Both failures were 5 s visibility timeouts: `signing-fields.spec.ts:58` ("Page 2 of 2" after a PDF upload) and `signing.spec.ts:93` (the MFA status after "Download signed copy"). CPU sampled at 100% (Roblox Studio, Discord and Docker running). Each failed file run alone once: signing-fields **3/3 passed**, signing **6/6 passed**. Every one of the 37 tests passed at least once. Before the gate, `signing-write.spec.ts` alone: 5/5 with the fix, and the new C74 check failed without it (`tabindex` `-1`). |
| demo:reset | done |

## Counts

- Migration: 1 (`20261017182834_vault_removals.sql`): 2 private tables, 1 trigger function + statement trigger, 1 private sweep, 2 service-role functions, 1 cron job. No function re-created, no overloads.
- pgTAP: new file 37 assertions; `vault.test.sql` pinned list +2 names.
- Unit: +4 (dispose) and the labels count; integration: +3 tests; e2e: 3 new checks in `signing-write.spec.ts`.

## Concerns

1. **`client-messages.test.ts` fails every Saturday evening (UTC)** (outside this task; see the gate). The fix is in the test: expect 12:00 when the next local day is Sunday, or pick a zone whose next day is not Sunday. Not changed here.
2. **Hosted cron:** the new job `signing-written-sweep` is created by the migration (`cron.schedule`). After the next staging `db push`, `select jobname, schedule from cron.job` must list it once at `11 4 * * *` (go-live §11 (b) now says so). Its objects leave Storage only when `vault-dispose` runs, which needs `vault_dispose_url` and `worker_secret` set (go-live §3).
3. **Load:** the combined e2e run took 2 timeouts at 100% CPU. Both files passed alone.
4. **Backlog:** a client purged before this migration would leave its files unlisted. None can exist on staging yet, because the delete-client release went out 2026-10-12 and the first purge is due 2026-11-11. A client row deleted by hand before this change would also be missed.
5. **Crash window (C72):** the sweep deletes the row and lists the path in one transaction, so a crash leaves the path listed and the next run removes it. The window `removeStored`/`removeSigned` already had (row gone, then the Storage call fails) is unchanged and out of scope.
6. **`removeListed` runs outside the vault lease.** Two runs at once can both call Storage remove. That is harmless: a missing object counts as removed, `vault_removals_done` drops each path once, and the purged-client row lock stops a double audit.
7. **Copy (C75):** plain text comes from `selection.toString()` with the hidden words removed by a pattern, because Chrome drops the space before them. The e2e test checks it in Chromium only.
8. **Local DB:** while building, I re-applied the migration's objects by hand (local only) after editing the file. The gate ran on a fresh `db reset` of the committed migration.

## Ruling proposals (unnumbered)

- Ruling proposal: superseded written-template files are removed by a nightly sweep (`signing-written-sweep`, 04:11 UTC), not in the save's transaction. A file goes only when no template, request (original or signed), document request, registration or submission points at it, and the foreign keys check each delete again. Its object leaves Storage at the next daily vault run. Cost if wrong: an unused earlier version stays up to a day longer.
- Ruling proposal: a deleted client's vault files leave Storage through a follow-up step of the existing daily vault run (`removeListed` after `disposeDue`), not the purge job, because SQL cannot call the Storage API. Every object in the client's own folder (`<id>/<uuid>`) is listed when its row is deleted, and the client's count is audited once as `client.files_removed` (`{"files": n}`, actor null). Cost if wrong: the files leave Storage about 42 minutes after the purge, not at once.

## Fix round 1 (review `task-92-11-review.md`; N-3 parked in C142)

Status: done, pushed (`origin/feat/lane2s` = 63ba4e1f).

| Item | What changed | file:line |
|---|---|---|
| M-1 (EN307) | Orphan pass `private.vault_list_orphans()` lists every vault-bucket object named `<id>/<uuid>` whose client row no longer exists into `private.vault_removals` (on conflict do nothing, so it is idempotent). It runs once in the migration (the backlog) and nightly as `vault-orphans` `5 4 * * *` (after the purge, before the 04:23 run). The digit cap `{0,17}` keeps the cast inside bigint. No API role can run it. An orphan has no agency on record, so it gets no audit row. | `supabase/migrations/20261017200203_vault_orphans.sql` |
| M-2 | `removeListed(admin, limit, deadline)`: the route passes its start + `RUN_BUDGET_MS` (50 s), so the removal gets whatever the disposal leaves. Each batch's checked paths go in one Storage call, then `done` is called per client. A `ponytail:` note names the ceiling (some hundreds of clients a night at about 100 ms per `done`) and the upgrade (its own cron call, or a cross-client `done` pinned like `vault_removals_due`). | `src/lib/vault/dispose.ts:24-27`, `:80-133` |
| N-1 | The drift test comment now says 25 (24 plus `vault-orphans`). | `tests/unit/docs/go-live-lists.test.ts:26` |
| N-2 | The route catches the disposal (500 "Disposal failed", as before) and the removal separately. A removal failure is logged as `vault removals failed` and answered 200 `{disposed, removed: null, error: "Removal failed"}`. go-live §3 says what that body means. | `src/app/api/vault/dispose/route.ts:20-36` |
| N-4 | The sweep's `document_requests` branch has a fixture (w8, a received document request's file), and the test checks w8 stays. | `supabase/tests/vault_removals.test.sql` |
| N-5 | Replaced `Map.groupBy` with a plain loop: the smaller change, with no Node pin and no Vercel setting to depend on. | `src/lib/vault/dispose.ts` (`removeListed`) |
| N-6 | `VAULT_RUN_DIRECT_CALLS` pins `dispose.ts`'s service-role uses, parsed from its syntax tree: the lease, the two listings, two Storage uses and two hand-offs to scopedDb helpers. | `tests/unit/admin-client-guard.test.ts` |
| N-7 | go-live §10 points both listings (the purge's and the orphan pass) to §3's `rolbypassrls` check, and adds the `vault-orphans` row to §11 (b). | `docs/go-live.md` |

Tests:
- pgTAP: `vault_removals.test.sql` 47/47 (was 37).
  - +8 orphan pass: no API role runs it; the schedule; it reports its count; the orphan folders `<P>0` and 999999993 are listed with their folder id; never a folder whose client row exists (K's stray object, documents); never a non-vault name nor another bucket's object; a second pass lists nothing; done drops an orphan once its object is gone, and no audit row is written.
  - +2: the document_requests file stays, checked with the others; no audit for orphans.
  - The pgTAP run of the three files (`vault_removals`, `vault`, `client_trash`): 286/286 pass.
- Unit: 5 files, 37/37 (`vault/dispose`, the new `api/vault-dispose-route`, `admin-client-guard`, `docs/go-live-lists`, `audit/labels`). The M-2 and N-2 tests failed before the change.
- Integration: `vault.test.ts` and `signing-write.test.ts`, 14/14.
- typecheck: pass. lint: 0 errors (the same 2 warnings in untracked `.superpowers/` files). gen:types: no diff.

Commits:
- e9b9675b feat(vault): nightly orphan pass lists vault files whose client row is gone, once at deploy too (M-1 EN307, N-1, N-4, N-7)
- 63ba4e1f fix(vault): listed files go one Storage call a batch within the run's 50 s; a removal failure keeps the disposal's 200 (M-2, N-2, N-5, N-6)

Concerns:
- The new job makes 25 scheduled jobs; go-live §11 (b) lists it, and staging needs it checked after the next `db push`.
- At deploy, the migration lists every existing orphan at once. On staging, that is the files of clients deleted before this change, such as go-live §4's test clients. They leave Storage over the following nights, as fast as the M-2 ceiling allows.
- One Storage call now covers a whole batch, so a Storage failure stops the run and the batch waits a night. Before, a failure skipped only one client.
- Only the touched files were run this round, as asked; no full suite and no e2e.
