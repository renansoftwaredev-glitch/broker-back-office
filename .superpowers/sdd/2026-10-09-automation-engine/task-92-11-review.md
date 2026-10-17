# Task 92-11 review: Documents and storage (C72, C73, C74, C75, C115)

Reviewer, 2026-10-17. Lane 2, `feat/lane2s` 3d601b0e..f705b637 (HEAD and origin agree). Read the brief, the report, the package diff, progress.md EN304–EN306 and C150, task-92-plan rows C72–C75 and C115, and Task 88's fix-1 report and re-review 1. Read the live definitions on the 563xx database (FKs into `vault_documents`, its triggers and guard, `vault_document_begin`, `link_document_begin`, `signing_document_begin`, `client_ids_of`, the `audit_log` policy). No code edited, no Playwright.

## Verdict

- **Spec: met.** All five rows are done as the brief asks, and they follow EN304 (a nightly sweep) and EN305 (a follow-up step of the daily vault run).
- **Quality: Approved.** No Critical or Important findings. 2 Minor and 7 Nit, listed below. They can be carried.

## What I ran (563xx, focused, no lock needed per EN292)

| Run | Result |
|---|---|
| pgTAP `vault_removals.test.sql` | 37/37 |
| pgTAP `vault.test.sql` | 117/117 |
| unit: `vault/dispose`, `admin-client-guard`, `audit/labels`, `docs/go-live-lists` | 4 files, 32/32 |
| int: `vault.test.ts`, `signing-write.test.ts` | 2 files, 14/14 (18 s) |

## The focus questions

### 1. Can any path delete a file that is still in use? No.

- **Purge listing (trigger `clients_list_files`).**
  - It runs in the same transaction, and the same subtransaction, as the client delete, so a refused or rolled-back purge lists nothing.
  - It is bounded twice: `like '<id>/%'` and the anchored `^<id>/[0-9a-f-]{36}$`.
  - The table check also requires `split_part(path,'/',1) = client_id`.
  - `vault_documents_check` ties every document's path to its own client id, and `storage_path` is unique. So a folder's objects can only be that client's.
- **The sweep.** It deletes only `signing_written_files` rows that meet all of these:
  - not under a legal hold;
  - not a template's current file;
  - not a request's original or signed copy;
  - not used by a document request, a registration or a submission.

  I listed every FK into `vault_documents` on the database:
  - `signing_requests` (×2), `signing_signers`, `signing_templates`, `offers` and `tradeline_reports` are NO ACTION, not deferrable. The delete itself rechecks them, inside a per-row subtransaction that catches 23503.
  - `document_requests`, `registrations` and `lender_agreements` are SET NULL. The first two are checked by name. `lender_agreement_retain` refuses any class other than `lender_agreement`, so a contract file can never be one.
  - `vault_secrets` and `signing_written_files` CASCADE, as intended.
  - Nothing else refers to a document id, apart from `signing_events.detail` (audit only).
- **Sends racing the sweep.** A send that read an old document id inserts the request either before the delete (the FK refuses the delete; the row is kept) or after it (the FK refuses the send). No request can point at a deleted file.
- **Removal (`vault_removals_due`).** It never lists a path that any vault document still has, and paths are random UUIDs that are never reused. `vault_removals_done` drops only the caller's client's listed paths whose object is gone. The pgTAP file pins both rules.
- **Late uploads to a purged client.** A Deleted client takes no new upload:
  - the document link is dead (`src/lib/vault/link.ts:51`);
  - `require_client_access` leaves out deleted clients (`client_ids_of`);
  - `signing_open` refuses them.

  A signed upload URL lives 2 h and the purge waits 30 days. So nothing reaches a purged folder after its listing. For deletes outside the purge, see M-1.
- **Two sweeps at once.** The second delete waits on the row lock, then finds nothing (`found` false), so nothing is counted twice.
- **Two vault runs at once** (`removeListed` runs outside the lease).
  - Storage removal is idempotent.
  - The `purged_clients` update serialises the two `done` calls. Under READ COMMITTED, the later one sees the earlier one's commit, so exactly one of them audits. That holds for the same batch and for disjoint batches.

### 2. Service role. Holds.

- The admin-client guard notes the new use, with a reason (`tests/unit/admin-client-guard.test.ts:16-18`). It already sits under `src/app/api/vault/**`, and `dispose.ts` only receives the client.
- `checkPath(clientId, path)` checks every path per client before Storage is called. Then `done` goes through `scopedDb`, which injects `p_client_id`.
- A crafted path cannot get in:
  - only definers write `private.vault_removals` (all roles revoked, RLS on, no policy);
  - its check regex has no `.`, `%` or a second `/`;
  - `checkPath` anchors on the client's own id.
- The unit test proves that `8/../7/x` and another client's path never reach Storage, and that the log carries no path.

### 3. Is every file of a purged client removed? Yes, for the purge.

- **Buckets.** There is only one: `vault` (migrations `20261009144235`; config.toml has none).
- **Where vault files come from.** Every object path comes from a database function (`vault_document_begin`, `link_document_begin` or `signing_document_begin`) as `<client>/<uuid>`. The demo seed and the server writes use the path the row was given. Locally, all 5 objects match the shape.
- **What the purge removes.**
  - Database rows go by cascade, keys included.
  - Supabase Vault secrets go through the existing triggers.
  - Storage objects present at delete time are listed, then removed by the 04:23 run.
- **What it misses.** Objects that were never listed: see M-1.

### 4. Audit. Holds.

- The audit row is `client.files_removed`, with `{"files": n}`, actor null, object = the client id. It is written once, and the pgTAP and int tests check both the count and that it appears once.
- It is visible to agency admins (`audit_log_select` is by agency).
- The logs carry the client id, an HTTP status or a code, and never a path. The Storage error text is kept out (unit and int tests).

### 5. SQL. Holds.

- **Definer settings.** All four functions are `security definer set search_path = ''`, with explicit revokes. Only `vault_removals_due` and `vault_removals_done` are granted to `service_role`, and pgTAP checks it.
- **No function re-created.** Each of the four is new (no `create or replace`, no overload), so there is no newest-body diff to check.
- **Cron.** The named `cron.schedule('signing-written-sweep', '11 4 * * *', …)` is the idempotent form.
- **24 jobs.** The local `cron.job` table has 24 rows, the go-live §11 (b) table has 24 rows, and `go-live-lists.test.ts` matches the set (passes). See N-1 for its stale sanity comment.

### 6. C73. Holds, and the test is real.

- The query is `signing_written_files!left(document_id)` with `.is("signing_written_files", null)`, before `.order().limit(50)`, for both the vault and the non-vault branch.
- **The 60-row test.** The 50 newest of the 60 inserted ids are written. The old code would have taken exactly those 50 and filtered them all out, so `offered ∩ made` would be `[]` and the test would fail. The new code returns the 10 uploads, newest first. Checked by reading; I did not run the old code.

### 7. C74 and C75. Holds.

- **C74.**
  - `closeMenu` now calls `rove(opener)`, the same helper the arrow keys use, so the opener takes `tabindex=0` and the other tools take `-1`.
  - Both openers carry `data-tool`.
  - The e2e checks that the opener has `tabindex="0"` and that it is the toolbar's only tab stop. The report says this check failed before the fix; I did not run it (no Playwright here).
- **C75.**
  - The note is a single, always-present `<p role="status" aria-live="polite">`, visually hidden while empty. React leaves the text node alone while the set of characters is unchanged, so it is not re-announced on every keystroke.
  - Copy and cut strip the chip's hidden words, and the e2e checks that "Contact first name" is all that is copied. Details in N-3.

## Findings

### Minor

**M-1. A vault object not listed when its client row is deleted is never removed.** (`20261017182834_vault_removals.sql:45-58`)
- **Where the trigger falls short.** It lists only the objects that exist at that moment. The purge itself is safe: a Deleted client takes no uploads for 30 days. These cases are not covered:
  - clients deleted before this migration reaches a database. That includes test clients deleted by the go-live §4 block on staging. Also, if the migration reaches staging after the first real purge, due 2026-11-11, those clients' files are missed;
  - a client row deleted outside the purge (for example by an agency delete) while a signed upload URL (2 h) is still in flight.
- **Impact.** The orphans are sealed, and their keys are gone, so they are storage space and an incomplete C115 rather than readable data.
- **Fix (short).** Have the nightly sweep, or a one-time insert in this migration plus the sweep, list every vault object whose folder id has no client row:

  ```sql
  insert into private.vault_removals (storage_path, client_id)
  select o.name, split_part(o.name, '/', 1)::bigint
  from storage.objects o
  where o.bucket_id = 'vault' and o.name ~ '^[1-9][0-9]*/[0-9a-f-]{36}$'
    and not exists (select 1 from public.clients c where c.id = split_part(o.name, '/', 1)::bigint)
  on conflict do nothing;
  ```

  Client ids are never reused, so this is safe. It clears the backlog and late arrivals in one place. Otherwise, carry it, and make sure the migration reaches staging before 2026-11-11.

**M-2. `removeListed` has a capacity ceiling that is not marked.** (`src/lib/vault/dispose.ts:89-130`)
- **The ceiling.** Each client in a batch costs one Storage call plus one RPC, one after the other. The window is a fixed 10 s that starts only after the disposal. At hosted latency that is roughly 50–100 distinct clients a day.
- **The risk.** The sweep can list up to 1000 files a night, mostly one per client. If more distinct clients are listed each day than one run clears, the backlog grows. It grows safely (idempotent), but without limit, and nothing says so.
- **Fix.** Either:
  - add a `ponytail:` line naming the ceiling; or
  - count the deadline from the route's start (for example 50 s in total, since the disposal rarely uses its 40 s), and/or send one Storage `remove` per batch (the paths are already checked per client), then call `done` per client.

### Nit

**N-1.** `tests/unit/docs/go-live-lists.test.ts:26` still says "23 on 2026-10-17". There are 24 now. The check is `>= 23`, so it still passes.

**N-2.** `src/app/api/vault/dispose/route.ts:20-22`: an error in `removeListed` answers 500 "Disposal failed" and logs "vault disposal failed", even though the disposal already succeeded. A separate log line would keep the signal clear.

**N-3.** C75, `src/components/document-writer.tsx`:
- **The note is long.** Re-review 1 asked to keep it short. A status region is read whole, so each new unprintable character re-reads the full sentence of about 110 characters.
- **The copy pattern also strips user text.** `HIDDEN_COPIED` strips the words "(filled in from the record)" even when the user typed them. Taking the text of the cloned fragment after its `.sr-only` nodes are removed would be exact. The report gives Chrome's spacing as the reason for the pattern.

**N-4.** The sweep's `document_requests` branch has no fixture in `vault_removals.test.sql`; the registration and submission branches do. It cannot be reached for written files today, but one row would pin it.

**N-5.** `Map.groupBy` (`dispose.ts:94`) is the first ES2024 runtime call in `src/`, so it needs Node 21 or later. Nothing pins Node (no `engines`, no `.nvmrc`), so Vercel's Node setting must not be 20.x. A plain loop would avoid the question.

**N-6.** The guard comment names `vault_removals_due` as the run's second unscoped call, but no test pins the direct `admin.rpc` names in `dispose.ts`, as `ENGINE_DIRECT_CALLS` does for the engine.

**N-7.** go-live §3's `rolbypassrls = true` check now also protects the purge's listing. `clients_list_files` reads `storage.objects` as `postgres`; without that attribute it would list nothing, and every purged file would stay, silently. §10 could point to that check.

## Not findings (checked)

- **Trigger performance.** The trigger's `like` with a non-constant pattern scans the vault bucket once per delete statement. It is marked with a `ponytail:` line that names the upgrade (a `collate "C"` range).
- **The new removal path keeps C150's old order apart.** The sweep deletes the row and lists the path in one transaction, so a crash leaves the path listed.
- **Response shape.** The route now answers `{disposed, removed}`. No code or doc parses the old shape.
- **Disposed or pending written files.** The sweep may delete a disposed row; its object is already gone, so `done` drops it.

---

# Re-review: fix round 1 (f705b637..63ba4e1f)

Reviewer, 2026-10-17. Scope: `task-92-11-fix-1-package.diff`, the report's "Fix round 1" section, EN307 and the parked N-3. I checked that HEAD and `origin/feat/lane2s` are both 63ba4e1f. The lane 2 database has `20261017200203` applied. Its `vault_list_orphans` body matches the file, and `cron.job` has 25 rows.

## Verdict: Approved

There are no Critical or Important findings. There is 1 new Minor (M-3), plus 1 Nit. All 7 items from the first round are addressed (M-1, M-2, N-1, N-2, N-4 to N-7), and N-3 is parked in C142.

## What I ran (563xx, focused)

| Run | Result |
|---|---|
| pgTAP `vault_removals.test.sql` | 47/47 |
| pgTAP `vault.test.sql` | 117/117 |
| pgTAP `client_trash.test.sql` | 122/122 |
| unit: `vault/dispose`, `api/vault-dispose-route`, `admin-client-guard`, `docs/go-live-lists`, `audit/labels` | 5 files, 37/37 |
| int: `vault.test.ts`, `signing-write.test.ts` | 2 files, 14/14 |
| A rolled-back probe of `vault_list_orphans()` with odd names in the vault bucket: `abc/<uuid>`, `logo.png`, `0/<uuid>`, 20 digits, 19 digits (bigint max), `x/y/z`, `12/../13/<uuid>`, and 18 digits | No error. Only the 18-digit `<id>/<uuid>` was listed. |

## 1. Can `private.vault_list_orphans()` list a live file? No.

- **A folder whose client row exists.** `not exists (… clients c where c.id = …)` keeps it out, and pgTAP checks K's stray object and the documents.
- **A client in trash.** Its row still exists (`deleted_at` set), so its folder is never listed.
- **Another bucket.** `o.bucket_id = 'vault'` keeps it out (pgTAP: `not-vault`).
- **Names that are not `<id>/<uuid>`.** The anchored `^[1-9][0-9]{0,17}/[0-9a-f-]{36}$` keeps them out. `{0,17}` keeps the cast inside bigint. The probe above shows no cast error on non-numeric folders: the plan filters the scan before the anti-join computes `split_part(...)::bigint`.
- **Anything that is not a client.** The vault holds nothing else:
  - `vault_documents.client_id` is NOT NULL;
  - `vault_documents_check` ties every path to its client;
  - the bucket's only writers use a database-made `<client>/<uuid>` path (`vault_document_begin`, `link_document_begin`, `signing_document_begin`, the demo seed). No agency or partner path exists.
- **A client created after the listing.** `clients.id` is `generated always as identity`, so ids are never chosen and never reused. Every object arrives through a vault row, and that row's FK needs a committed client, so a folder without a client row never takes a new upload.
  - Even if an id were reused (say, after a backup restore), the removal is safe. `vault_removals_due` never returns a path any vault document has, and paths are random UUIDs. So only the old unreferenced object would go.
- **SQL settings.**
  - `security definer`, `search_path = ''`.
  - Execute is revoked from public, anon, authenticated and service_role (pgTAP checks this).
  - `on conflict do nothing`, so it is idempotent, both as the one-time call at deploy and nightly.
  - The named `cron.schedule('vault-orphans', '5 4 * * *', …)` is idempotent.
  - Orphans get no audit row, because they have no agency.

## 2. M-2: holds, with one gap (M-3)

- The route passes `started + RUN_BUDGET_MS` (50 s). One Storage call covers each batch's checked paths, then `done` runs per client. The ceiling now has a `ponytail:` note.
- **Is it acceptable that one Storage failure stops the whole run?** Yes.
  - The bulk remove fails only as a whole (service, auth or 5xx). A missing object is not an error, and every path is checked first.
  - A failed batch drops nothing, and every path stays listed. The cost is a one-night delay.
  - The old per-client isolation is gone. Head-of-line blocking would need a persistent per-path Storage error, and I know of none. Keep it as is, and add a per-client fallback only if the log line `vault removals could not remove files` ever repeats.

## 3. N-2: the honest 200 is right

- **Health cannot tell the difference.** Health reads `cron.job_run_details` (`cron_failed`, `cron_late`). For `vault-dispose`, that is the pg_net enqueue, which succeeds whatever the HTTP status. Nothing reads `net._http_response` or the body. So neither the old 500 nor the new 200 reached Health, and the change hides nothing that was visible.
- **The new pieces.** The body `{disposed, removed: null, error: "Removal failed"}`, its own log line, and go-live §3's sentence describe the outcome accurately.
- **SQL jobs are watched.** A failure of the SQL jobs `vault-orphans` and `signing-written-sweep` does show as `cron_failed`.

## 4. N-1, N-4, N-5, N-6, N-7: done

- **N-1.** The comment now says 25. The `>= 23` floor stays as a sanity check.
- **N-4.** Fixture w8 is a received document request's file, and the test checks that it stays. Without the `document_requests` branch, the FK is SET NULL, so the sweep would delete w8 and the `array[2..8]` assertion would fail.
- **N-5.** `Map.groupBy` is replaced by a plain loop.
- **N-6.** `VAULT_RUN_DIRECT_CALLS` pins `dispose.ts` through the existing syntax-tree scan, which covers both Storage uses and the two hand-offs to scopedDb.
- **N-7.** go-live §10 points both listings to §3's `rolbypassrls` check, and §11 (b) has the `vault-orphans` row. The drift test passes.

## 5. Regressions

None found, except M-3 below. The route keeps the 500 for a disposal failure (unit test). The int tests are unchanged and pass. Removing the per-client `if (Date.now() > deadline)` is what opened M-3.

## Findings (fix round 1)

**M-3 (Minor). The per-client `done` loop has no deadline check** (`src/lib/vault/dispose.ts:115`).
- **What can happen.** A batch that starts just before the 50 s mark can still make up to 200 `done` calls. The ponytail note's own estimate is about 100 ms each, so that is about 20 s, past the route's `maxDuration` of 60 s. Vercel then stops the invocation.
- **No harm to the files.** The objects are already gone, and the clients whose `done` did not run stay listed. The next run's Storage call does nothing for them, and its `done` drops them. Idempotent.
- **What it costs.** It is a timed-out invocation, and it undoes the point of M-2's budget.
- **Fix.** Add `if (Date.now() > deadline) break;` inside that loop, or carry it.

**N-8 (Nit).** Nothing watches the removal backlog, before or after this fix. A Health check on rows in `private.vault_removals` older than about 3 days would surface a Storage that fails every night. Optional.
