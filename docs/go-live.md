# Go-live checklist (hosted Supabase, Vercel, GHL)

What has to be set by hand before the first production deployment. `supabase/config.toml` configures the **local** stack only; none of it reaches a hosted project, so every setting below is made in the Supabase dashboard (or with SQL), once per environment.

> **Never run `supabase config push` with this repository's `config.toml`.** It holds local-only values (Site URL `http://localhost:3000`, auth rate limits of 1000 for the e2e tests) that would replace the production settings.

> **Never run `supabase test db --linked` or `supabase test db --db-url ...` against production.** Every file in `supabase/tests/` starts by deleting **all agencies**, and with them every client's data (the delete cascades). **The guard in those files does not stop such a run**: it only refuses the delete outside the file's own transaction (autocommit, or a file pasted into the SQL editor), and `--linked` and `--db-url` execute the files inside that transaction, so the guard lets the delete through. The files roll it back at the end, but a failed connection, a changed file or a wrong connection string must never be able to touch real data, and **this warning is the only protection**. Run `npm run test:db` only against the local stack (`supabase start`). Test on a hosted project only if it is a throwaway one that holds no real data.

Work through the sections in order. Each step says how to check it. To release the automation engine to a project and deployment that already run the app (staging), follow section 9 in its own order instead: the database goes first there.

## 1. Supabase project

1. **PostgreSQL 16 or later.** `contacts_in_segment` uses `pg_input_is_valid`, which PostgreSQL 15 does not have. Check in the SQL editor: `select current_setting('server_version_num')::int >= 160000;` must return `true`.
2. **Apply the migrations.** `npx supabase link --project-ref <ref>`, then `npx supabase db push`. Check: `npx supabase migration list` shows every local migration as applied remotely.

   **Before `db push` on a database that already holds data** (a staging project, a copy of production, any database that ran the earlier migrations): migration `20261008062852_ghl_location_unique` makes a GHL location belong to one client (a unique index on `ghl_connections.ghl_location_id`). If two clients are already connected to the same location, creating the index fails, `db push` stops at that migration, and nothing from it is applied. Look for such locations first (SQL editor):

   ```sql
   select ghl_location_id, count(*) as clients, array_agg(client_id order by client_id) as client_ids
   from public.ghl_connections
   group by ghl_location_id
   having count(*) > 1;
   ```

   It must return **no rows**; on a new, empty database it does. If it returns rows, do not push yet. Two clients share one GHL sub-account, which means one client's contacts may already have been exported into the other client's GHL. For each location listed:
   1. Decide which client really owns the sub-account. Open the other client(s) in GHL and in the app and check what was exported there (contacts, deals, tasks and notes of the wrong client in the sub-account). Nothing in this app deletes records in GHL; clean them up in GHL by hand.
   2. For each client that does **not** own the location, give it its own sub-account: first cancel the client's queued or running sync jobs (Settings, Sync), because a different location is refused while one is queued or running (CR004); then, in its Settings, Sync, GoHighLevel connection, save its own location ID and token. Saving a different location starts that client's GHL mapping over (its `sync_map` rows are cleared; nothing is deleted in either sub-account). If the client has no sub-account of its own yet, remove its connection instead: `delete from public.ghl_connections where client_id = <client id>;` (the trigger also deletes its token from Vault), and connect it later.
   3. Run the query again until it returns no rows, then `db push`. Check: `select indexname from pg_indexes where indexname = 'ghl_connections_location_idx';` returns one row.

   Migration `20261009064258_client_assignments` refuses a client time zone that PostgreSQL does not know and a deal value above $1,000,000,000.00 (either one makes the HQ page, where sign-in lands, fail). A larger deal value makes `db push` stop at that migration; an unknown time zone is not re-checked there, and the client keeps failing HQ. Both queries must return **no rows** before `db push`; otherwise fix those rows by hand first (a real zone name such as `America/Chicago`, and the deal's real value):

   ```sql
   select id, timezone from public.clients where timezone not in (select name from pg_timezone_names);
   select id, client_id, value_cents from public.opportunities where value_cents > 100000000000;
   ```

   **Before a production `db push` that includes `20261011050729_perf_contacts_email_key`**, check the size of the contacts table (`select count(*) from public.contacts;`). That migration adds a stored column, which rewrites the whole table while it holds a lock that blocks every read and write of contacts. Above about 1 million rows, run that `db push` in a maintenance window.

   **Before a `db push` that includes `20261015160232_estimates`** (Task 36) on a database that already holds data, run `select count(*) from public.payment_settings where invoice_prefix = 'EST-';`. It must be **0**. That migration gives every client an estimate prefix `EST-` that must differ from its invoice prefix, so a client whose invoice prefix is already `EST-` makes `db push` stop at that migration. If it is not 0, change that client's invoice prefix in its payment settings first.

   **The funding branch's migrations reach staging only with Renan's go-ahead.** The staging project's `db push` of those migrations runs only after Renan says so, in a terminal linked to the staging project; no one runs it as a side step of other work.

   **A local database that ran the 2000-character version of `20261116230000_custom_value_bound.sql`** (C576, edited in place to 5000 before it shipped) needs `npx supabase db reset` to pick up the 5000 bound. Staging and production never ran it and are unaffected.

   **After `db push` on a database that already has staff members**, open **Team** (`/agency/team`) as an owner. The same migration gave each existing staff member every client of their agency except the agency's own client (pack `ai-agency`, which holds your fees), so staff no longer reach that client. Check which clients each staff member now has, and change them with **Assign clients** where needed; give a staff member the agency's own client only if they should see it.

   **Plans (section 8).** `db push` applies the plans migrations, but the plan steps in section 8 use the app: do them once the app is deployed (section 6) and an owner is signed in (section 5), not right after `db push`.
3. **pg_cron and pg_net.** The `worker_cron` migration creates both extensions and schedules the job. Check: `select jobname, schedule from cron.job;` returns `sync-worker` with `* * * * *`. If `db push` stopped at that migration, enable both under Database, Extensions, then push again.
4. **Realtime for Conversations.** The Conversations page updates live through Supabase Realtime on the `conversations` table only (ruling EN266). The migration of the Conversations live-update step (R4a-3) adds that table to the `supabase_realtime` publication. After the `db push` that brings it, check (SQL editor): `select tablename from pg_publication_tables where pubname = 'supabase_realtime';` lists `conversations`. If it does not, the page shows new messages only after a reload: stop and ask.

## 2. Auth settings (Authentication in the dashboard)

| Setting | Value | Why |
| --- | --- | --- |
| Allow new users to sign up | **Off** | There is no sign-up; members are added on the Team page (**Team**, **Invite member**) or with `npm run add-member`. With it on, anyone holding the publishable key can create an account. |
| Minimum password length | **12** | The hosted default is 6. |
| Multi-factor, TOTP (authenticator app) | **Enroll and verify enabled** | Every screen needs an MFA (aal2) session. |
| Site URL | `https://<public address of the app>` (no trailing slash) | Invite and reset links are built from it. |
| Redirect URLs | `https://<public address of the app>/**` | Keeps Auth redirects on the app. |
| Custom SMTP | Your mail provider | The built-in mail sender is rate-limited and meant for testing; invites and resets would stop arriving. Set it up before inviting anyone from the Team page. |
| JWT Keys (Settings, JWT Keys), staging and production | **An asymmetric signing key in use** (not the legacy HS256 secret) | With it the app verifies a session itself; with the legacy HS256 secret every check is a call to the Auth server, about two per page view (the proxy's check and the page's). |

**Email templates.** Paste the two templates from the repository:

| Template | Subject | Body |
| --- | --- | --- |
| Invite user | `You have been invited` | `supabase/templates/invite.html` |
| Reset password | `Reset your password` | `supabase/templates/recovery.html` |

Both link to `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=invite` (or `type=recovery`). The page at `/auth/confirm` verifies the token and leads to `/set-password`. The links do not use `{{ .RedirectTo }}`, so they work whatever the redirect list holds. There is no `SITE_URL` variable in the app: the Site URL above is the only place the app's address is set for emails.

Check: after section 5, invite a second address with `npm run add-member`; the email's link must start with the Site URL and end on `/set-password`.

**Never invite from the Supabase dashboard** (Authentication, Users, Invite user). It creates an account without a membership, so the person can sign in to nothing. If that happened, invite the same address on the Team page (**Team**, **Invite member**): it adds the membership, and sends the invite again if the person has not accepted the first one.

## 3. Vault secrets for the sync worker and the automation engine

pg_cron calls `POST /api/worker` every minute with two secrets that each environment creates once (SQL editor):

```sql
select vault.create_secret('https://<public address of the app>/api/worker', 'worker_url');
select vault.create_secret('<the same value as WORKER_SECRET on Vercel>', 'worker_secret');
```

Check, a few minutes after the deployment in section 6: `select status_code, created from net._http_response order by created desc limit 3;` shows `200`. While either secret is missing the job does nothing, and `401` means the two values differ.

The vault's daily disposal (job `vault-dispose`, 04:23 UTC) calls `POST /api/vault/dispose` with the same `worker_secret` and one more secret:

```sql
select vault.create_secret('https://<app>/api/vault/dispose', 'vault_dispose_url');
```

It deletes the keys of vault items whose retention date has passed (never one under a legal hold), keeps each item's row as the disposal record, removes the file through the Storage API, and removes uploads begun more than 2 hours ago that never finished. Check once in the SQL editor that `select count(*) from public.vault_dispose_due(1000);` runs without an error, and that `select rolbypassrls from pg_roles where rolname = 'postgres';` returns `true`: the disposal functions are owned by `postgres` and read `storage.objects`, which has row-level security, so without that attribute they would see no file and remove a begun upload's row while its file is still there. Versioning must stay disabled on the `vault` bucket: with it, a removal keeps the old version (and its `storage.objects` row), so a disposed file would survive and be listed again every night. The day after go-live, `select status, start_time from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'vault-dispose') order by start_time desc limit 1;` shows `succeeded`, and Vercel's logs show `POST /api/vault/dispose` answered `200` (`401` means `worker_secret` and `WORKER_SECRET` differ). A `200` whose body says `"error": "Removal failed"` (and the log line `vault removals failed`) means the disposal worked and the files listed for removal (section 10) wait for the next night.

The automation engine (job `engine-tick`) calls `POST /api/engine` with the same `worker_secret` and one more secret:

```sql
select vault.create_secret('https://<app>/api/engine', 'engine_url');
```

While `engine_url` is missing the 30-second tick does nothing and no error shows anywhere. The engine then runs only for a few seconds after each webhook delivery (the kick), so runs, waits and schedules move only when a webhook arrives. Changes to contacts, deals and tasks queue as automation events meanwhile, which is harmless: an event older than a workflow's switch-on starts nothing in it. Check, a few minutes after the deployment in section 6:

1. Versions (EN44): in Supabase, Database, Extensions, read the pg_cron version (or `select extversion from pg_extension where extname = 'pg_cron';`), and read the Postgres version the dashboard shows for the project (15.1.1.61 or later; section 1 already asks for PostgreSQL 16). The engine schedules four jobs; `select jobname, schedule from cron.job order by jobname;` must list each of them once (a job is scheduled by name, so a re-run replaces it): `engine-maintenance` `17 3 * * *`, `engine-tick` `30 seconds` (pg_cron 1.5 and later run jobs every few seconds), `stale-deal-sweep` `35 * * * *` and `workflow-purge` `27 3 * * *`, besides `sync-worker` and `vault-dispose`. If `engine-tick` says `* * * * *`, the project's pg_cron was older than 1.5 when the migration ran: stop and ask: the project's Postgres needs an upgrade (Settings, Infrastructure). Once it is upgraded, run `select cron.schedule('engine-tick', '30 seconds', 'select private.call_engine_tick()');` once.
2. The tick runs every 30 seconds: `select status, start_time from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'engine-tick') order by start_time desc limit 4;` shows `succeeded` about 30 seconds apart, and Vercel's logs show `POST /api/engine` answered `200` (`401` means `worker_secret` and `WORKER_SECRET` differ, `500` "Engine not configured" means `WORKER_SECRET` is not set).
3. Nightly maintenance (job `engine-maintenance`, 03:17 UTC) keeps run history and messages 13 months (a funding or credit-repair client's messages 5 years) and pg_cron's own run history 7 days. Automation events that were matched or set aside are deleted 7 days after they were processed; an event still waiting to be matched keeps only its match keys once it is 7 days old. Old monthly run-history partitions are dropped last, and only if the table can be locked within 5 seconds; on a busy night they wait for the next one (a `WARNING` in the database log) and the rest of the work is kept.
4. The other two jobs: `workflow-purge` (03:27 UTC) deletes workflows that have been in Deleted for more than 90 days, with their versions and runs (their history lines stay until their own 13 months pass); `stale-deal-sweep` (hourly at :35) starts the "Deal has not moved" workflows. If either fails, nothing else shows it: trashed workflows are never purged, or that trigger never fires.
5. The day after go-live, the last run of each job succeeded:

   ```sql
   select distinct on (j.jobname) j.jobname, d.status, d.start_time, d.return_message
   from cron.job j join cron.job_run_details d on d.jobid = j.jobid
   where j.jobname in ('engine-maintenance', 'workflow-purge', 'stale-deal-sweep')
   order by j.jobname, d.start_time desc;
   ```

   Expected: three rows, each `succeeded`; `engine-maintenance` and `workflow-purge` started that night (03:17 and 03:27 UTC), `stale-deal-sweep` within the last hour. If `engine-maintenance` failed, read its `return_message`: it also deletes pg_cron's run history older than 7 days, and a `permission denied` there undoes that night's partition and retention work.

Backups: a disposed item's key and value stay in Supabase's database backups until those age out on Supabase's schedule (verified 2026-10-09 at https://supabase.com/docs/guides/platform/backups): daily backups are kept 7 days on Pro, 14 days on Team and up to 30 days on Enterprise; with point-in-time recovery the window chosen (7, 14 or 28 days) applies instead. Storage files are not in database backups ("Database backups do not include objects you store via the Storage API"), so a removed file is gone at once. Restoring a backup older than a disposal brings the key back without its file.

The audit worker (job `audit-worker`, every minute; Audit Task 7) calls `POST /api/audit-worker` with the same `worker_secret` and one more secret:

```sql
select vault.create_secret('https://<app>/api/audit-worker', 'audit_worker_url');
```

While `audit_worker_url` is missing the job does nothing: an audit's automated checks then run only once, right after it starts (the kick, site checks only, for at most 90 seconds), and its speed check never runs. Once the secret is set, Health raises "The audit worker is behind" when audit checks wait more than 10 minutes. Check, after the first audit: Vercel's logs show `POST /api/audit-worker` answered `200` (`401` means `worker_secret` and `WORKER_SECRET` differ, `500` "Audit worker not configured" means `WORKER_SECRET` is not set). The route declares `maxDuration = 120` (Google's speed test alone can take a minute), and so does the New audit page, whose start runs the kick after its answer; the Vercel plan must allow a 120-second function (Hobby and Pro both do, with Fluid compute).

Audit evidence files (Audit Task 15): screenshots sit in the private `audit-evidence` bucket. The nightly job `audit-evidence-retention` (03:05 UTC) clears the screenshot and quote of evidence older than 13 months (the row and its date stay, so a gap keeps its proof's date) and lists those files, plus every file no evidence row names whose audit is gone (a deleted audit or company) or that is more than a day old (an upload begun and never recorded). A purged client's files are listed when `client-purge` deletes it. The audit worker's runs in the 03:00 UTC hour remove the listed files through the Storage API and drop them from the list; a Storage error leaves them listed for the next run. The listings read `storage.objects` as `postgres`, so they need the `rolbypassrls` check above (`true`), or they list nothing and the files stay. Versioning must stay disabled on the `audit-evidence` bucket, as on `vault`. Check, the day after go-live: `select count(*) from private.audit_evidence_removals where created_at < now() - interval '2 days';` returns `0` once the worker has run in the 03:00 UTC hour (Health does not watch this list yet).

The outreach worker (job `outreach-worker`, every minute; Task R6a-2) calls `POST /api/outreach-worker` with the same `worker_secret` and one more secret:

```sql
select vault.create_secret('https://<app>/api/outreach-worker', 'outreach_worker_url');
```

While `outreach_worker_url` is missing the job does nothing, and no place or licence record is imported. Each run is a dispatcher over the lead engine's jobs; today it holds one, the import: Overture's places monthly for the areas and trades of Trifecta's own prospecting runs (one area at a time, from Overture's public S3 bucket, read with DuckDB), and the licence files weekly (Florida DBPR construction and electrical, Texas TSBPE, and TDLR through the Texas Open Data Portal, one page a second). California is not imported (deferred). The route declares `maxDuration = 300`, so the Vercel plan must allow a 300-second function. **First staging deploy, with Renan's yes (EN430, runner A):** after the secret is set and a prospecting run in Trifecta's own account names an area, check that Vercel's logs show `POST /api/outreach-worker` answered `200` and that the import loaded DuckDB: `select source, area, trade, release, status, error_code from private.import_chunks order by id;` lists the area's chunks `done`. If the Overture chunks fail with `OVERTURE_READ` (DuckDB's native module or its extensions did not load in the function, or it ran out of memory), stop and ask: the fallback is runner B, the same import run by `npx tsx scripts/import-places.ts` from a monthly GitHub Action (one repository secret), added only then. A licence chunk that fails `IMPORT_HTTP_<status>`, `IMPORT_EMPTY_FILE` or `IMPORT_SHORT_FILE` (fewer than half of the board's rows: a truncated download) keeps last week's rows and is tried again 10 minutes later, three times. A failed chunk is due again a day after its third try; to retry at once after fixing the cause (for example an `OVERTURE_READ` deploy), run `update private.import_chunks set status = 'queued', failures = 0, locked_until = null where status = 'failed';` in the SQL editor. One import runs at a time anywhere (the database's import lease, `private.import_runner`). **If runner B is added**, the job's own Overture chunks must be turned off first (take `overture` out of the import job's sources), or the app keeps claiming and failing them every minute; then re-queue the release's failed Overture chunks as above before the script's first run.

The bank-statement reader's worker (job `statement-worker`, every minute; Task F1-3b, funding spec §16) calls `POST /api/statement-worker` with the same `worker_secret` and one more secret. **On staging (funding spec §27, step 2; Renan's step after F1-3b)**, in the SQL editor of the staging project (`uclvrurgjogbrqejpbxr`):

```sql
select vault.create_secret('https://trifecta-crm.vercel.app/api/statement-worker', 'statement_worker_url');
```

and check that `ANTHROPIC_API_KEY` is set in Vercel (server only; section 11 (a)). Without the secret, or without the key, no statement is read: a read pressed with **Read statements** waits queued (no key: it fails with "AI not configured"). The job calls the route only while a read is due, so an idle minute costs nothing. Each run reads one file: the checks before the call (at most 20 seconds), then one call of at most 240 seconds; the route declares `maxDuration = 300`, so the Vercel plan must allow a 300-second function. The file is opened in memory only and goes to Anthropic's API alone, as a base64 block (never the Files API); the read's row keeps no content. Check, two minutes after the first press: Vercel's logs show `POST /api/statement-worker` answered `200` (`401` means `worker_secret` and `WORKER_SECRET` differ, `500` "Statement worker not configured" means `WORKER_SECRET` is not set), and `select status, error_code, model, cost_microcents from public.statement_reads order by id desc limit 1;` shows `read`. A read whose `error_code` is `scanner` on every file means the deployment cannot load the scan's `pdfjs-dist`, and `unreadable` on every file means it cannot open PDFs with it: either way, stop and ask before telling a client to send a new PDF.

The grant job worker (job `grants-worker`, every minute; grants Task 5, grant spec §11 and §14) calls `POST /api/grants/worker` with the same `worker_secret` and one more secret, Renan's step:

```sql
select vault.create_secret('https://<app>/api/grants/worker', 'grants_worker_url');
```

Without it no grant job runs: they wait queued. Each daily job (Grants.gov, SAM.gov and California syncs, fact expiry) waits once, not once a day, so setting the secret late runs one of each, never a backlog (Release 10.23). The job calls the route only while a job is due. Each run starts jobs for 35 seconds; a job started then may run on (one fact read takes up to 240 seconds), so the route declares `maxDuration = 300` and the Vercel plan must allow a 300-second function. Check, a minute after a job is queued: Vercel's logs show `POST /api/grants/worker` answered `200`, and `select kind, status, attempts, last_error_code from public.grant_jobs order by id desc limit 5;` shows the job `done` (a failed job keeps its code; `no_handler` means its kind's handler has not shipped yet).

## 4. Deleting a client deletes its secrets (hosted check)

When a client is deleted, triggers delete its secrets from `vault.secrets`: its GHL token (`private.delete_ghl_secret`, migration `sync_infra`), and, since the automation engine, each connection's secret (`private.delete_connection_secret`) and each webhook's signing secret (`private.webhook_endpoint_deleted`). Locally the database owner is a superuser; on a hosted project `postgres` is not, so check once that these triggers are allowed to delete from Vault, and again after a release that adds such a trigger (section 9). Run the whole block in the SQL editor; it changes nothing (it ends with `rollback`):

```sql
begin;
do $$
declare
  v_agency bigint;
  v_client bigint;
  v_endpoint bigint;
  v_names text[];
begin
  insert into public.agencies (name) values ('go-live vault check') returning id into v_agency;
  insert into public.clients (agency_id, name) values (v_agency, 'go-live vault check') returning id into v_client;
  perform public.ghl_connection_save(v_client, 'go-live-vault-check', 'not-a-real-token');
  insert into public.connections (client_id, provider, status) values (v_client, 'google', 'connected');
  perform vault.create_secret('not-a-real-token', 'conn_google_' || v_client);
  -- calls in the browser (Task R4b-2): the Twilio connection's delete also drops the calling key's secret (private.twilio_disconnected)
  insert into public.connections (client_id, provider, status) values (v_client, 'twilio', 'connected');
  perform vault.create_secret('not-a-real-token', 'conn_twilio_' || v_client);
  perform vault.create_secret('{"api_key_sid": "SKnot-real"}', 'conn_twilio_voice_' || v_client);
  insert into public.webhook_endpoints (client_id, direction, name, url)
    values (v_client, 'out', 'go-live vault check', 'https://example.com/go-live-vault-check') returning id into v_endpoint;
  perform vault.create_secret('not-a-real-secret', 'conn_hook_' || v_endpoint);
  v_names := array['ghl_token_' || v_client, 'conn_google_' || v_client, 'conn_twilio_' || v_client, 'conn_twilio_voice_' || v_client,
                    'conn_hook_' || v_endpoint];
  if (select count(*) from vault.secrets where name = any (v_names)) <> 5 then
    raise exception 'FAILED: the secrets were not stored';
  end if;
  delete from public.clients where id = v_client;
  if exists (select 1 from vault.secrets where name = any (v_names)) then
    raise exception 'FAILED: a secret outlived its client';
  end if;
  raise notice 'OK: deleting a client deletes its GHL token, its connection secrets and its webhook secrets';
end $$;
rollback;
```

Expected: the notice `OK: deleting a client deletes its GHL token, its connection secrets and its webhook secrets`. A `permission denied for table secrets` error means a deleted client would leave its secrets in Vault, and every client delete would fail: stop and fix the grant before go-live. On a database the engine's migrations have not reached yet (no `connections` table, the first engine table the block writes), the block stops with `relation "public.connections" does not exist`: run it after `db push`.

## 5. Agency, first owner and packs

The two scripts below use `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Values already set in the shell win over `.env.local`, so point a terminal at production for these commands only (PowerShell shown):

```powershell
$env:NEXT_PUBLIC_SUPABASE_URL = "https://<ref>.supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY = "<service role key from the dashboard>"
```

1. **Agency and first owner.** The app has one agency. Create it in the SQL editor: `insert into public.agencies (name) values ('Trifecta');`. Then `npm run add-member -- <your email> owner`. The invite email leads to `/set-password`, then to the authenticator set-up.
2. **Industry packs.** Seed only from a checkout of `main` that includes the Proposal Generator, so every industry pack carries its `roi` block (the proposal editor lists only packs that have one). Check the checkout first: `git branch --show-current` prints `main`, `git pull` says it is up to date, and `node -e "process.exit(require('./packs/overlays/hvac.json').roi ? 0 : 1)"` exits with 0 (`echo $LASTEXITCODE` in PowerShell). Then `npm run seed:packs`. Without it the new-client form has no pack to choose. Published pack versions are immutable: re-running is safe, adds only the versions the database lacks and never changes a stored one. A release that ships packs as a new version (the automation engine: every pack is version 2) needs this step again from the released `main` (section 9, step 7).

   **A database that already holds version 1 packs without `roi`** (seeded from an older `main`): the seed stops with `Pack <key> v1 changed; bump its version` and inserts nothing. Never edit the stored rows. Ship these packs as version 2 instead (ruling 17 keeps them at version 1 only while no hosted database holds them): in a pull request, set `"version": 2` in each file under `packs/` that the error names, merge it, then seed again. To see what a database holds (SQL editor): `select key, version, definition ? 'roi' as has_roi from public.packs order by key, version;`
3. Close that terminal so the production key does not stay in its environment.

Check: sign in on the deployed app with the password and an authenticator code, and create a test client with a pack. Then open a deal of a client on the AI agency pack and press **Create proposal**: the editor's **Industry** list must not be empty (HVAC, Plumbing and the other industries). An empty list means the packs in the database have no `roi` block: see the note under step 2.

**Trifecta's own account for the lead engine** (R6a-1, EN434; Renan runs it himself on staging, then production, only when he says so, EN383): in the SQL editor, `update private.platform_settings set own_agency_id = (select id from public.agencies where name = 'Trifecta' and not is_demo);`, then check that `select own_agency_id from private.platform_settings;` shows that agency's id. Until it is set, prospecting (OB001) and open map data (OB018) are off for every account, and nobody sees System health or Errors on Agency HQ or gets their alerts (R6f-3: they are read only by that agency's owners, and never by a demo agency's). The Demo line's prospects are that agency's only too (C608): until it is set, no owner can save a demo prospect. The problems found meanwhile alert its owners on the first health check after it is set, once it has chosen its alert client.

### Before the first proposal is sent

After section 6, once the app is deployed:

1. **Check your prices and save them.** On **Plans and prices** (`/agency/offer`, owners only; section 8 lists the launch prices it shows), check that Starter and the Option A plan (Growth by default) have a monthly fee and a setup fee per location, with lines that add up to the monthly fee, set the booking link and the reply email, and save. Until a saved offer holds them a send with options stays off ("Set your plan prices first"); a breakdown needs only the booking link.
2. **Counsel reviews the guarantee wording** (`docs/offers/starter/FACT-CHECK.md`, "Needs a lawyer", item 7): the guarantee metrics, the refund sentence and the fixed "What we do not promise" text, exactly as a proposal prints them (`src/lib/proposals/build.ts`). The app does not block a send for this review; it is your step, and any change counsel asks for is a code change.
3. **Manual print checks.** Send a proposal on a test deal (opening a link counts as a visit, so not a real prospect's), then open its link and print it on **iOS Safari** and on **Android Chrome**: every section prints, source links print as addresses, the buttons and the what-if panel do not print. Chrome's print preview on a computer shows no address line.

### Before the first funding document link and the first submission

On the funding client, once the app is deployed (section 6):

1. **Publish counsel-reviewed authorization texts** before the first real document link is sent. Each text a link asks the client to agree to is published under the client's **Settings, Authorizations**, with the **Counsel reviewed on** date filled in; the page then shows "Counsel reviewed on <date>" for it. The demo's texts are marked "(demo text)" and are never sent to a real client. Check: every published version the links use shows a counsel review date, and none says "Not reviewed".
2. **Load the state rules** on the hosted agency before the first submission: **State rules** (`/agency/state-rules`, owners and admins), **Load the rules from the research**. The migrations seed none. Without them the disclosure check has no rule to read and accepts only a reason code when an offer is published without a disclosure. Check: the page lists a rule for each state of the research.
3. **Existing funding clients get pack v19's fields from a migration** (Task F2-C1, C580): the `db push` runs `20261117180000_funding_c580_v19_fields.sql`, which gives every client on the funding pack the 21 field definitions v19 added, so the staff form takes the new application fields instead of refusing them as an unknown field. Nothing to run in the SQL editor (`apply_pack` there fails: it needs an owner or admin with a live MFA session). Check: `select c.id, c.name, count(f.id) from public.clients c left join public.field_definitions f on f.client_id = c.id and (f.object, f.key) in (('company', 'business_street'), ('opportunity', 'renewal_of_deal'), ('contact', 'home_phone')) where c.pack_key = 'funding' group by c.id, c.name;` shows 3 for each client. A client's pack version moves to 19 only if pack v19 was already seeded when the migration ran; otherwise it stays 18, which is harmless because v19 adds nothing but these fields. **New** funding clients start on v19 only after `npm run seed:packs` from the released `main` (section 5, step 2, with the service role key).
4. **Accepted risk: a released data key opens a file without a logged open.** Vault files are sealed in the browser; the server hands out a file's data key only after the access check, and that hand-out is what the vault access log records. Anyone who holds a released data key and can also read the vault bucket in Storage can decrypt that file again without a new logged open. Storage access stays with the service role (server only) and the Supabase dashboard's owners; keep both that narrow.

## 6. Vercel

Environment variables (Production), from `.env.example`, plus the optional Google pair. Section 11 (a) is the full list, checked at every release:

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | The project's publishable key |
| `SUPABASE_SERVICE_ROLE_KEY` | The service role key. Server only; never a `NEXT_PUBLIC_` variable |
| `WORKER_SECRET` | A long random value (for example `openssl rand -hex 32`); the same value as the Vault secret `worker_secret` |
| `GHL_BASE_URL` | **Not set.** Empty means GoHighLevel itself; the tests point it at a mock |
| `APP_URL` | `https://<app>` (no trailing slash): every link the app sends or registers (unsubscribe and review links, webhook and OAuth addresses) is built from it (EF14); a step that needs it fails while it is missing |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional: an OAuth client (Web) of the Google Cloud project, with the redirects `https://<app>/api/oauth/google/callback` and `https://<app>/c/callback/google` (the client's invite link, Task 69). Without them the Google card's **Connect Google** says "Google is not set up yet, so it cannot be connected." and nothing else changes. Server only; never a `NEXT_PUBLIC_` variable |
| `GOOGLE_BASE_URL` | **Not set.** Empty means Google itself; the tests point it at a mock |
| `AUDIT_GOOGLE_API_KEY` | Before the first live audit: a Google Cloud API key restricted to the PageSpeed Insights API and Places API (New), server only, Production. Without it the audit's speed check is skipped ("not set up") and the Google listing, Find on Google and Show Google data read "not set up" |
| `VAULT_KEK_V1` | Vercel → Settings → Environment Variables: `VAULT_KEK_V1`, 32 random bytes in base64 (for example `openssl rand -base64 32`), Production only; keep a copy offline; losing it loses every vault item. Never a `NEXT_PUBLIC_` variable |

**Function Region.** Vercel → the project → **Settings** → **Functions** → **Function Region**: **Portland, USA (West) – `pdx1`**, next to the database; Task 99's speed gains assume it. Still pending with Renan: confirm it on each project before the release that relies on it.

`/api/worker` declares `maxDuration = 60`; the Vercel plan must allow a 60-second function. Check: `curl -X POST https://<app>/api/worker -H "Authorization: Bearer <WORKER_SECRET>"` answers `{"processed":0}` (no jobs yet), and without the header it answers 401.

`/api/engine` declares `maxDuration = 60` too. Check: `curl -X POST https://<app>/api/engine -H "Authorization: Bearer <WORKER_SECRET>"` answers `200` with `"started":0` and `"steps":0` while no workflow is on (`{"events":0,"started":0,"steps":0}` on a new database; on one with data, `events` can be above 0 the first times: changes made since `db push`, set aside), and without the header it answers 401.

An `/api` address with no route (Task 92-13, C137): `curl.exe -i -X POST https://<app>/api/nope` answers `404` with `{"error":"Not found"}`, never 200 and never a redirect to `/login`, so a provider posting to an old or wrong webhook address sees a failure and retries. And `curl.exe -i -X POST https://<app>/api/shell` with no session answers `307` to `/login`: the session routes still go through the proxy on the host's router.

Webhooks in and the public links of the automation engine (spec §11, abuse): if the Vercel plan offers Firewall rate limiting, add a rule on each of `/api/hooks/*` (webhooks from forms and providers), `/u/*` (unsubscribe links) and `/r/*` (review links), for example 60 requests a minute per IP. These paths skip the session check (`src/proxy.ts`); each checks its own signature, secret or signed token.

Proposal links (`/p/*`): if the Vercel plan offers Firewall rate limiting, add a rule on `/p/*` (for example 60 requests a minute per IP). Then check that `curl -I https://<app>/p/<any 43 letters>` answers 404 with `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`, a `Cache-Control` containing `private` and `no-store`, a `Content-Security-Policy` that is the app's full policy (it starts `default-src 'self'`, has `object-src 'none'` and no `'unsafe-eval'`, and ends `frame-ancestors 'none'`; Task 92-2) and `X-Frame-Options: DENY`. (`next dev` always sends its own `Cache-Control: no-store`, so only a production deployment can show `private`.)

Document links (`/d/*`, Funding Task 12): the same Firewall rule on `/d/*`, and the same `curl -I https://<app>/d/<any 43 letters>` check (404, the same five headers, no `X-Powered-By`; here the policy has `object-src 'self' blob:`, so the browser's PDF viewer can show an offer's disclosure in its `blob:` frame). Then, on a test client of the hosted project, upload one PDF through a real link and check the page says "We received your file.": the page sends the sealed file straight to Storage's signed upload URL with no key, which the local stack accepts and the hosted gateway must too. The rule on `/d/*` is also the only limit on disclosure downloads: each click on an offer's disclosure writes a download row in the vault access log, and the app sets no per-link limit.

Connect invite links (`/c/*`, engine Task 69): the same Firewall rule on `/c/*` (for example 60 requests a minute per IP); the app also answers "Too many tries" after 120 dead links a minute from one address (per server instance). Then check that `curl -I https://<app>/c/<any 43 letters>` answers 404 with the same five headers (the policy ends `frame-ancestors 'none'`), and `curl -i -X POST https://<app>/c/<any 43 letters>/start` answers 303 to `/c/done` (the same 404 page). The redirects `https://<app>/c/callback/google` and `https://<app>/c/callback/stripe` must be listed with Google and Stripe (the variables above, and section 11 (d)), or the provider refuses the invite's sign-in.

Every page and route (Task 92-2; Task QF-4: the page policy now comes from the proxy, `src/lib/csp.ts`): `curl -I https://<app>/login` twice answers with the app's `Content-Security-Policy` (as above, with Supabase's own `https://<ref>.supabase.co` in `connect-src`), whose `script-src` is `'self' 'nonce-<value>' 'strict-dynamic'` with a different value each time and no `'unsafe-inline'`, and which has `form-action 'self'`; with `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin`. `curl -I https://<app>/api/nope` answers `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`. The signer's document must keep its own: on a test client, send one document for signing to yourself and check that `curl -I "https://<app>/s/<token>/document?in=page"` answers with exactly `Content-Security-Policy: frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN`. A pay link (`/pay/<token>`) sends its own policy with its own nonce and `form-action 'self' https://accept.authorize.net` (`https://test.authorize.net` with `AUTHORIZENET_SANDBOX=true`). Before the first release with a changed policy, run `tests/e2e/csp.spec.ts` and `tests/e2e/prefetch.spec.ts` once against a production build in Chromium, Firefox and WebKit (`next build`, then `next start` on a free port, with the spec's `APP_URL` set to it and `E2E_PRODUCTION=1`): `next dev` allows `eval` and never prefetches, so only a production build shows a page that needs eval or a list that prefetches its rows. No refusal is expected: zod runs jitless in the browser (`src/instrumentation-client.ts`), so it never tries eval.

Pay links (`/pay/*`, engine Task 41) and estimate links (`/e/*`, Task 36): if the Vercel plan offers Firewall rate limiting, add a rule on each (for example 60 requests a minute per IP). The app's own limits (5 "Pay" clicks and 10 estimate answers a minute per link, counted only for a real link) are kept per server instance, so the Firewall rule is the shared guard. The app's count also starts over once 10,000 links are counted within a minute, so someone holding that many real links can clear it; the Firewall rule is the only limit then.

Invoice links (`/i/*`, Task 34a), signer links (`/s/*`, Task 84a) and the partner portal (`/partners/*`, Task 94a): the same Firewall rule on each (for example 60 requests a minute per IP; T89 security M5). Each skips the session check (`src/proxy.ts`): the link's token, or the partner's own sign-in, is the only check.

The Verify page's lookup (`/verify/check`, Task ES-2a; security review M3): add a Firewall rule on `/verify/check` too (for example 10 requests a minute per IP). The app's own limit, 10 lookups a minute per address, is kept in memory on each server instance (keyed by the first `x-forwarded-for` address), so it does not hold across instances; the Firewall rule is the shared guard.

**Hosted anywhere but Vercel** (C34): the host, or the proxy in front of the app, must set `x-forwarded-for` to the caller's address. Three things read it:
- the partner portal's limits (sign-in links and the referral link) count by that address;
- the connect invite links' "Too many tries" limit (`/c/*`, 120 dead links a minute) counts by it, then by `x-real-ip`;
- a document link's agreed authorizations (`/d/*`) record it as the signer's IP.

Without it every caller of the two limits is `unknown`, so all callers share one count and one busy caller blocks everyone, and an authorization is recorded with no IP. Vercel sets it.

The host's request log records `/d/`, `/p/` and `/c/` paths, and with them each link's token. This is accepted (ruling FR57) while access to the Vercel logs is limited to the owner (Renan); turning a link off takes one click. **If anyone else gets log access**, first move the token out of the path: the token in the URL fragment (never sent to the server, so never logged), read by the page and sent in a POST body. Next also carries the token inside the page's own data (the route parameter), as it does for any dynamic route; the proposal markup itself never shows it.

## 7. GoHighLevel

1. **Before the first export of a real client, run `docs/ghl-manual-check.md`** against a GHL test sub-account. It settles what the GHL documentation did not (headers, request shapes, scopes). Renan creates the test token and pastes it into the app himself.
2. A GHL location belongs to one client. If the manual check was run on a real client's record with the test sub-account, saving the client's real location afterwards starts its sync from scratch (the screen warns first); nothing in either sub-account is deleted.
3. **Healthcare clients** (dental, chiropractic and PT, med spa): before syncing any patient data, the agency needs GHL's HIPAA add-on (an agency-wide BAA, about $297 a month at the time of the research), and written confirmation from GHL that the features in use, including Voice AI and Conversation AI, are covered. Until then, do not export healthcare clients' contacts.

## 8. Plans and entitlements

The plans build (`docs/superpowers/specs/2026-10-10-plans-entitlements-design.md`) adds the Plan tab, plan prices, AI tiers with monthly caps, own accounts and the lender hub as a module. Both parts use pages of the app, so do them once the app is deployed (section 6) and an owner is signed in (section 5): the first part before launch, the second after the migrations are applied (section 1). On an empty database the migration marks nothing, because there is no client to mark; a client on the `funding` pack that an owner creates is marked as an own account when it is created (PL12). The second part matters for a database that already holds clients; its step 2 (Trifecta AI Agency) applies whenever that client exists, including on a new database once an owner creates it, because the `ai-agency` pack is not internal and the New client form gives it a plan and a fee.

### Before launch

1. **Open Plans and prices** (`/agency/offer`, owners only): it shows the approved launch prices (docs/offers/pricing.md, FR72): Starter $497, Growth $997, Complete $2,297, AI Plus $50 and AI Pro $97 with their caps, the add-on and service prices. Where Plans and prices was saved before this shipped, a saved blank price stays blank: enter the approved price there. Any later change applies to clients put on a plan from then on; existing clients' fees stay as they are.

### After the migration

On a database that already holds clients, the migration marks the own accounts and puts every other client on Complete, with its fee kept, before anyone opens the app. Then, as an owner:

1. **Check the own accounts.** They are exactly the clients on the `funding` and `credit-repair` packs, which must be Trifecta Funding and, once it exists, Trifecta Credit Solutions (FR70; credit repair is on hold, FR56). Unmark any other on its Plan tab. Check each own account's Billing tab: an own account has no monthly fee. If it has one, remove it (clear the Monthly fee box and save: a blank is $0). Agency HQ leaves own accounts out of recurring revenue, but the fee should still be cleared. Check (SQL editor):

   ```sql
   select c.id, c.name, c.pack_key
   from public.client_plans cp join public.clients c on c.id = cp.client_id
   where cp.internal
   order by c.id;
   ```

   Expected: Trifecta Funding, and Trifecta Credit Solutions once it exists. Nothing else yet.
2. **Mark Trifecta AI Agency as Trifecta's own account (PL6).** Open Trifecta AI Agency's Plan tab and mark it as Trifecta's own account. Check its Billing tab: an own account has no monthly fee. If it has one, remove it. Check: the query above now also lists Trifecta AI Agency, so the own accounts are exactly the `funding` and `credit-repair` clients plus Trifecta AI Agency.
3. **Move each client to its real plan.** Every other client is on Complete with its fee kept. Move each client to its real plan on its Plan tab; for a client with more than one location, keep its fee and record the added-location price by hand (FR81 decision 20).
4. **Later clients.** A client an owner creates later on one of these packs becomes an own account at once; one an admin creates stays unmarked until an owner marks it on its Plan tab.

## 9. Release the automation engine (E1)

For a Supabase project and a Vercel deployment that already run `main` (staging, at `https://trifecta-crm.vercel.app`). The order matters: the database goes first, then `main`, then the switch that starts the engine (`engine_url`). Do each step after the one before it, and do its check before moving on. E1 sends no real email or text yet: a send step without a connection becomes a task for the team. Type every secret where a step says; none goes into this document, a commit or a chat.

The commands are typed in Windows PowerShell. There, `curl` is typed `curl.exe`, as in the steps below: Windows PowerShell 5.1 maps `curl` to `Invoke-WebRequest`, which does not understand curl's options (`-X`, `-i`, `-I`, `-H`). The same holds for every `curl` line in this document (section 6 too).

1. **Vercel, before anything is pushed.** In Vercel, the project, Settings, Environment Variables, Production:
   - `APP_URL` = `https://trifecta-crm.vercel.app` (no trailing slash). Webhook addresses and the Google sign-in's return address are built from it. Without it the Connections page shows "Not available: this app's web address is not set up yet." for every inbound webhook, and a new inbound webhook is refused.
   - `WORKER_SECRET`: already there for the sync worker. The engine uses the same value, which must equal the Vault secret `worker_secret` (section 3).
   - `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`: already there; confirm they are the staging project's. The engine, the webhook route and the short run after each webhook use them; without them `/api/engine` answers `500` "Engine failed".
   - Optional, Google: `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` of an OAuth client (Web) in the Google Cloud project, with the redirects `https://trifecta-crm.vercel.app/api/oauth/google/callback` and `https://trifecta-crm.vercel.app/c/callback/google` (invite links, Task 69). The project needs the Gmail API and the Google Calendar API turned on and its OAuth consent screen filled in (the live domain, the privacy policy and terms, the scopes `gmail.send`, `calendar.events` and `calendar.events.freebusy`, Task R5b-1); while the app is in Testing, only its listed test users (at most 100) can connect. Without the two variables nothing breaks: Google stays "not set up yet", and the card's **Connect Google** says "Google is not set up yet, so it cannot be connected." Leave `GOOGLE_BASE_URL` unset.
   - A variable reaches only deployments made after it is saved. The release deploys in step 5, so saving now is enough; a variable added later needs a redeploy.

   Two settings of the Vercel project itself:
   - **Deployment Protection must not cover the production domain**: pg_cron calls the app from the database and cannot pass Vercel's sign-in. Check: `curl.exe -i -X POST https://trifecta-crm.vercel.app/api/worker` (no header) answers `401` with `{"error":"Unauthorized"}`, the app's own answer. A Vercel sign-in page instead means the production domain is protected: change it under Settings, Deployment Protection.
   - **The plan allows 60-second functions**: `/api/engine` and `/api/worker` declare `maxDuration = 60`, and a webhook's answer is followed by a short run of the engine (`after()`).

   Check: the Production list shows `APP_URL`, `WORKER_SECRET`, `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (and the Google pair if you added it).
2. **pg_cron 1.5 or later, before the database step.** In the staging project's SQL editor: `select extversion from pg_extension where extname = 'pg_cron';` must show 1.5 or later. The engine's migration schedules `engine-tick` every 30 seconds only on 1.5 or later; an older pg_cron gets once a minute. If it is older, do not go on: stop and ask: the project's Postgres needs an upgrade (Settings, Infrastructure).
3. **The database, from the Staging worktree, before `main` is pushed.** The Staging worktree is the checkout linked to the staging project. Check it out, detached, at the release commit that was pushed (its branch name comes with the release):

   ```powershell
   git fetch origin
   git checkout --detach origin/<release branch>
   git log -1 --oneline
   ```

   `git log` shows the release commit. Then, in that worktree:
   1. `npx supabase migration list`. Every migration of `main` shows as applied (a time under Remote). The pending ones (Remote empty) are exactly the engine's: the files `git diff --name-only --diff-filter=A origin/main -- supabase/migrations` lists (51 at this release), and every one sorts after `20261011050730`, the newest migration of `main`, which staging already has. A pending migration listed above an applied one means the release is missing its migration re-stamp: stop and ask.
   2. `npx supabase db push --dry-run`. It lists the same engine migrations and nothing of `main`, and changes nothing. If it stops and suggests `--include-all`, stop and ask.
   3. `npx supabase db push`. It lists the migrations again and asks `Do you want to push these migrations …? [Y/n]` before it applies anything: check the list is the one of the dry run, then type `Y` and press Enter. Check: `npx supabase migration list` shows every migration applied, and in the SQL editor `select to_regprocedure('private.backfill_stage_entered_at()') is null;` returns `true` (a one-time helper the migrations drop again).

   Why before `main`: the app staging runs today keeps working on the new schema (the functions it calls keep their names and arguments), while the new app on the old schema would break the Workflows and Connections pages until the push. Never run `supabase config push` (top of this document).
4. **The cron jobs, right after the push.** SQL editor: `select jobname, schedule, active from cron.job order by jobname;` must show each job once, all `true`:

   | Job | Schedule | What it does |
   | --- | --- | --- |
   | `engine-maintenance` | `17 3 * * *` | Nightly upkeep at 03:17 UTC (section 3) |
   | `engine-tick` | `30 seconds` | Runs the engine every 30 seconds |
   | `stale-deal-sweep` | `35 * * * *` | Starts the "Deal has not moved" workflows, hourly at :35 |
   | `sync-worker` | `* * * * *` | Already there (GHL sync) |
   | `vault-dispose` | `23 4 * * *` | Already there (vault disposal) |
   | `workflow-purge` | `27 3 * * *` | Empties Deleted after 90 days, at 03:27 UTC |

   If `engine-tick` says `* * * * *`, pg_cron was older than 1.5 when the migration ran: stop and ask: the project's Postgres needs an upgrade (Settings, Infrastructure). Once it is upgraded, run `select cron.schedule('engine-tick', '30 seconds', 'select private.call_engine_tick()');` once (a job scheduled by its name is replaced, never doubled).
5. **Push `main`** (Renan's approval). Vercel deploys it. Check: Vercel, Deployments shows a new Production deployment of `main`, Ready, whose commit is the newest commit of `main` (`git log -1 --oneline origin/main` after a `git fetch origin` shows the same short hash). That is the release commit itself if `main` moved straight to it, or a merge commit (a message such as "Merge branch 'release/…'" or "Merge pull request …") if the release came in through a merge; either is right. Then `curl.exe -i -X POST https://trifecta-crm.vercel.app/api/engine` (no header) answers `401` with `{"error":"Unauthorized"}`, the engine's own answer (anything else, such as a redirect to the sign-in page, means the release is not live yet).
6. **Start the engine: the Vault secret `engine_url`.** SQL editor, once:

   ```sql
   select vault.create_secret('https://trifecta-crm.vercel.app/api/engine', 'engine_url');
   ```

   Use the production address, never a per-deployment one. Without this secret the 30-second tick does nothing and no error shows anywhere (section 3). `worker_secret` is already there from the sync worker. Check, a minute later: `select count(*) from private.automation_events where processed_at is null;` falls to near 0 and stays there: the changes queued since the push are read, and set aside (an event older than a workflow's switch-on starts nothing).
7. **Seed the version 2 packs.** Every pack is version 2 in this release: it adds the Speed to lead template for every business, the AI agency's checklist workflows and the `web_lead` tag. Without this step a new client gets no workflow and every client's Workflow templates page is empty.
   1. Before (SQL editor): `select key, version, definition ? 'workflows' as has_templates from public.packs order by key, version;` Expected: version 1 rows only. If any key already has a version 2, stop and ask: the seed would stop with `Pack <key> v2 changed; bump its version` and insert nothing, and the packs must then ship as version 3.
   2. In a checkout of the released `main`: `git switch main`, `git pull` says it is up to date, and `node -e "process.exit(require('./packs/base/b2b.json').version === 2 ? 0 : 1)"` exits with 0 (`echo $LASTEXITCODE` in PowerShell). Point that terminal at staging with the two lines of section 5 (the staging project's address and service role key), then run `npm run seed:packs`. Expected: `Seeded 13 new pack(s); 0 already up to date`. It adds the versions the database lacks and never changes a stored one: the version 1 rows stay as they are. Close the terminal.
   3. Check: the same select now shows, for each of the 13 keys, its version 1 row as before and a version 2 row with `has_templates` `true`.

   Existing clients keep what they have: nothing is installed in them, and their Workflow templates page now offers the templates. A client created from now on is made on version 2, with Speed to lead installed and switched off.
8. **The vault-delete check again.** A client delete now also deletes its connections' and its webhooks' secrets in Vault, through two more triggers that delete from `vault.secrets` as `postgres`. Run the block of section 4 again, even if it passed before. Expected: the notice `OK: deleting a client deletes its GHL token, its connection secrets and its webhook secrets`. A `permission denied for table secrets` means every delete of a client that has a connection or a webhook would fail: stop and fix the grant.
9. **Each client's time zone.** `select id, name, timezone from public.clients order by name;` A client made without one is on `UTC`, the default. Closed days, schedules and "days ago" filters read the client's zone, so set the real one before switching any workflow on. No screen changes it yet; in the SQL editor: `update public.clients set timezone = 'America/Chicago' where id = <client id>;` with the client's real zone (a name PostgreSQL does not know is refused). Check: the select shows no `UTC` for a client that works in another zone.
10. **Checks, a few minutes after step 6.**
    1. `curl.exe -X POST https://trifecta-crm.vercel.app/api/engine -H "Authorization: Bearer <WORKER_SECRET>"` (type the value in the terminal) answers `200` with `"started":0` and `"steps":0` while no workflow is on. `"events"` can be above 0 the first times: changes made since the push, set aside. Without the header it answers `401`.
    2. The tick history: `select status, start_time from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'engine-tick') order by start_time desc limit 4;` shows `succeeded` about 30 seconds apart, and Vercel's logs show `POST /api/engine` answered `200` every 30 seconds. `401` means `worker_secret` and `WORKER_SECRET` differ; `500` "Engine not configured" means `WORKER_SECRET` is not set.
    3. `curl.exe -i -X POST https://trifecta-crm.vercel.app/api/hooks/in/aaaaaaaaaaaaaaaaaaaaaaaa` answers `404` with `Cache-Control: no-store` (no such webhook).
    4. On a test client, never a real one:
       - Settings, Connections: an inbound webhook's address starts with `https://trifecta-crm.vercel.app/api/hooks/in/` (add one with **Add inbound webhook** if there is none), not "Not available".
       - Workflows, **Browse templates**: the Workflow templates page lists Speed to lead under "For every business", and the AI agency's checklist workflows under "AI agency".
       - Create a new test client: its Workflows list shows Speed to lead, Off.
       - Optional: post one test lead to its inbound webhook and switch Speed to lead on. With no email connection in E1, each email step becomes a task for the team ("Email not sent: …"); that is expected.
    5. Optional: if the Vercel plan offers Firewall rate limiting, add the rule on `/api/hooks/*` from section 6 (the rules on `/u/*` and `/r/*` wait until those links exist).
11. **The next day.**
    - The nightly jobs: run the query of section 3, check 5. Expected: `engine-maintenance`, `workflow-purge` and `stale-deal-sweep` each `succeeded`. If `engine-maintenance` failed, read its `return_message` (section 3, check 5) and stop and ask.
    - Vercel, Usage: the engine adds 2,880 calls a day to `/api/engine` (the sync worker makes 1,440 to `/api/worker`), each up to 60 seconds. Check that function calls and duration stay within the plan.

## 10. Delete a client: the `client-purge` job (EN100)

An owner deletes a client from **All clients** (**Delete client**, then the client's name typed to confirm). The client leaves every list at once and waits under **All clients**, **Deleted**, for 30 days, where an owner can **Restore** it (the workflow runs the delete paused stay paused until the owner resumes them from each workflow's runs; what was queued for it stays set aside, a bulk add's waiting batches included, and deals that went stale meanwhile start no "deal has not moved" workflow, so no customer gets a late message); then the nightly job `client-purge` (03:41 UTC) removes it for good, with everything in it, through the same cascade and Vault-delete triggers as section 4. Its vault files are listed for removal then, and the next `vault-dispose` run (04:23 UTC) removes them from Storage; once the last one is gone, the Audit log shows "Removed a deleted client's files" with their count (Task 92-11). The nightly `vault-orphans` job (04:05 UTC) also lists any vault file whose client no longer exists, for the same run to remove. Both listings read `storage.objects` as `postgres`: they need the `rolbypassrls` check of section 3 (`true`), or they list nothing and the files stay. A client whose delete is refused (signed authorizations kept 5 years, a vault item under legal hold) stays in Deleted and says why, and is tried again each night.

The job comes with migration `20261012170749_client_trash`, so it is part of the **next database push**; nothing is set by hand. After that push (SQL editor):

```sql
select jobname, schedule, active from cron.job where jobname = 'client-purge';
```

Expected: one row, `client-purge`, `41 3 * * *`, `true`. Then run the block of section 4 again: the purge deletes clients as `postgres`, as that block does. The day after the push, the job's last run succeeded:

```sql
select d.status, d.start_time, d.return_message
from cron.job j join cron.job_run_details d on d.jobid = j.jobid
where j.jobname = 'client-purge'
order by d.start_time desc
limit 1;
```

Expected: `succeeded`, started that night at 03:41 UTC. Clients the purge keeps, and why: `select id, name, deleted_at, kept_reason from public.clients where kept_reason is not null;`

## 11. Every release: the release checklist (Task 89)

Work through (a) to (h) for **every** release to staging and, later, to production. Sections 1 to 10 say how each piece was set up the first time; this section is the list to repeat. The commands are typed in Windows PowerShell (`curl` is `curl.exe` there, section 9). Type every secret where a step says; none goes into this document, a commit or a chat.

### (a) Environment variables (Vercel)

Vercel → the project → **Settings** → **Environment Variables** → **Production**. A variable reaches only deployments made after it is saved: save first, deploy after. Check after each release that the Production list matches this table: every "Set" row is there, and **no "Never in production" row is there**.

| Variable | Set? | What it is | Where to get it |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Set | The Supabase project's address, `https://<ref>.supabase.co` | Supabase → the project → **Settings** → **API Keys** (Project URL) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Set | The publishable key (safe in the browser) | Same page, **Publishable key** |
| `SUPABASE_SERVICE_ROLE_KEY` | Set, server only | The service role key: bypasses row-level security | Same page, **Secret keys** (or the legacy service_role key). Never a `NEXT_PUBLIC_` name |
| `WORKER_SECRET` | Set | The shared secret of `/api/worker`, `/api/engine` and `/api/vault/dispose`; the same value as the Vault secret `worker_secret` (section 3) | Make one (below, hex is fine) |
| `VAULT_KEK_V1` | Set | The vault's key-encryption key, 32 random bytes in base64. Losing it loses every vault item: keep a copy offline | Make one (below) |
| `APP_URL` | Set | This app's address, no trailing slash (`https://trifecta-crm.vercel.app` on staging). Every link the app sends or registers is built from it | Your domain |
| `LINK_TOKEN_SECRET` | Set | Signs the unsubscribe (`/u/`) and review (`/r/`) links, 32 bytes or more. Without it no such link is made; changing it breaks every link already sent, and replies to Resend email sent before it stop arriving in Conversations (Task R6d-3) | Make one (below) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Set when Google is offered | The OAuth client (Web) of the Google Cloud project (step (d)) | Google Cloud console → **APIs & Services** → **Credentials** |
| `OUTREACH_GOOGLE_CLIENT_ID`, `OUTREACH_GOOGLE_CLIENT_SECRET` | Set when prospecting email is set up | The OAuth client (Web) of the **outreach workspace's own** Internal app (Task R6c-2, the tenancy decision; step (d), "Google, the outreach workspace"), never the main project's. Settings → Sending's **Connect a mailbox** uses it. Without both, Settings → Sending says "Mailboxes cannot be connected yet" and nothing else changes. Server only; never a `NEXT_PUBLIC_` variable | The outreach workspace's Google Cloud project → **APIs & Services** → **Credentials** |
| `ANTHROPIC_API_KEY` | Set when the AI add-on is sold or a funding client reads bank statements | Trifecta's own Anthropic API key: the AI steps (Write a reply with AI, Sort with AI, Summarize with AI) run on it for clients with the AI add-on, each stopped at the client's monthly AI spending cap ($20.00 by default, Sending rules). Without it every AI step fails with "AI not configured" and calls nothing. The audit's assistant-answer sample (Audit Task 11: Claude Haiku 5.5 with web search, about $0.06 an audit) runs on it too, counted against Trifecta's own account's cap; Ruling EN365 raises that account's cap to $50.00 a month (Sending rules, on Trifecta's own account). Without the key the sample is skipped as "not set up". The funding bank-statement reader (Task F1-3b: Claude Sonnet 5.5, at most $1.25 a file) runs on it too, for clients with the lender hub, counted against each funding client's own monthly AI limit; without the key a read fails with "AI not configured". Server only; never a `NEXT_PUBLIC_` variable | Anthropic Console → **API keys** → **Create key** (a workspace for Trifecta CRM, with a monthly spend limit there too) |
| `AUDIT_BOT_INFO_URL` | Set before the first live audit | The public page on Trifecta's site that says what the audit's site reader (TrifectaAuditBot) reads and how a site opts out; the reader names it in its agent string, `TrifectaAuditBot/1.0 (+<address>)`. Without it the agent string carries no address | Trifecta's public website (Renan publishes the page) |
| `SEAL_P12_BASE64`, `SEAL_P12_PASSWORD` | Optional | The signed copy's seal (Task ES-2a): a PKCS#12 bundle, in base64, of a document-signing certificate from a certificate authority, and its password. With it a PDF reader names the business's certificate as verified; without it the app makes its own RSA key and self-signed certificate on first use (stored sealed with `VAULT_KEK_V1`), and readers report the copy as unchanged but the signer's identity as not verified. Server only | A certificate authority's document-signing (AATL) certificate, exported as .p12 |
| `SEAL_TIMESTAMP_URL` | Optional | An RFC 3161 time-stamping service for the seal (PAdES B-T: an independent time on every signed copy). If it is down, the copy is sealed without it and the log says so | The certificate authority's time-stamping address, or a free one (for example `http://timestamp.digicert.com`) |
| `AUDIT_GOOGLE_API_KEY` | Set before the first live audit | The audit's Google key: PageSpeed Insights (the speed check) and Places (Find on Google, Show Google data and the printed report: Text Search Pro, Place Details Enterprise and Text Search Enterprise, counted per agency and month in `business_audit_usage`). Restrict it in the Cloud console to those two APIs and set a budget alert; server only, never a `NEXT_PUBLIC_` variable. Without it the speed check is skipped and the Google parts read "not set up" | The Google Cloud project's Credentials page (Renan) |
| `STRIPE_SECRET_KEY` | Set when Stripe is offered | Trifecta's restricted key (`rk_…`) | Stripe → **Developers** → **API keys** → **Create restricted key** (step (d)) |
| `STRIPE_WEBHOOK_SECRET` | Set with Stripe | The signing secret (`whsec_…`) of the platform webhook | Stripe → **Developers** → **Webhooks** → the `/api/hooks/stripe/platform/<key>` destination |
| `STRIPE_WEBHOOK_PATH_KEY` | Set with Stripe | The last part of both Stripe webhook addresses (`/api/hooks/stripe/platform/<key>` and `/api/hooks/stripe/connect/<key>`), 32 to 128 letters, digits, `-` or `_`. Without it both answer 503; a post to any other key is 404 and never counts toward the health check (Task 92). Changing it means changing both addresses in Stripe | Make one (below, hex) |
| `STRIPE_CONNECT_CLIENT_ID` | Set with Stripe Connect | The Connect client id (`ca_…`; one for test, one for live) | Stripe → **Connect** → **Settings** → **OAuth** |
| `STRIPE_CONNECT_WEBHOOK_SECRET` | Set with Stripe Connect | The signing secret of the connected-accounts webhook | Stripe → **Webhooks** → the `/api/hooks/stripe/connect/<key>` destination |
| `AUTHORIZENET_SANDBOX` | `true` on staging only, never in production | `true` sends every Authorize.net call and the customer's hosted payment form to Authorize.net's sandbox; each client then connects a sandbox account. Unset means the real Authorize.net (Task 41) | — |
| `GHL_BASE_URL`, `GOOGLE_BASE_URL`, `TWILIO_BASE_URL`, `RESEND_BASE_URL`, `STRIPE_BASE_URL`, `A2P_SITE_BASE_URL`, `AUTHORIZENET_BASE_URL`, `CALENDLY_BASE_URL`, `ANTHROPIC_BASE_URL`, `AUDIT_SITE_BASE_URL`, `PLACES_BASE_URL`, `OVERTURE_BASE_URL`, `LICENCE_BASE_URL`, `DNS_BASE_URL`, `GRANTS_GOV_BASE_URL`, `SIMPLER_GRANTS_BASE_URL`, `SAM_BASE_URL`, `USASPENDING_BASE_URL`, `NIH_REPORTER_BASE_URL`, `NSF_AWARDS_BASE_URL`, `CA_GRANTS_BASE_URL`, `GRANT_DOCS_BASE_URL` | **Never in production** | Test-only: they point a connector at a mock | The tests set them. In production the app **refuses** to start that connector while one is set (anything but the vendor's own address): the step fails with "a test-only setting is on in production", and Vercel's log names the variable at start (Task 89) |
| `SIMPLER_GRANTS_API_KEY` | Optional. Set when Renan has a Simpler.Grants.gov key | The grant sync uses the Simpler.Grants.gov API when this is set (spaces around it are ignored) and the keyless Grants.gov API when it is empty or unset. It is sent only as the `X-API-Key` header and never logged. Server only; never a `NEXT_PUBLIC_` variable | A free key from Login.gov at simpler.grants.gov/developer; Renan types it into Vercel himself |
| `SAM_API_KEY` | Optional. Set when Renan has a SAM.gov public API key | The grant sync also reads SAM.gov's federal assistance listings (programs, shown as "Program only") when this is set (spaces around it are ignored); without it SAM.gov shows as unavailable with setup steps. It travels as the `api_key` query parameter of the request, which SAM.gov requires, and is never logged or stored. Without a SAM.gov role the key allows 10 calls a day: the daily refresh takes about 3 calls if SAM.gov accepts 1,000 listings a page (not yet confirmed; its docs also say 100, which needs about 23 calls), otherwise a SAM.gov role (1,000 calls a day) is needed. Server only; never a `NEXT_PUBLIC_` variable | sam.gov/profile/details, field "Public API Key" (the eye icon sends a one-time code by email); Renan types it into Vercel himself |
| `GRANT_MONITOR_AGENT_NAME`, `GRANT_MONITOR_CONTACT_URL` | Optional. Set both before grant pages are watched (milestone 3D-2) | The grant page monitor names itself `<name> (+<contact page>)` to every site it reads: the name (one word of letters, `-` and `_`, for example `TrifectaGrantMonitor`; a space or a version number turns the monitor off, so a site's rules naming it are always matched) and a public page on the agency's own site that says what the monitor is and how to reach you. Until both are set, the monitor is off and pages are checked by hand (spaces around them are ignored). Server only; never a `NEXT_PUBLIC_` variable | Renan picks the name and publishes the page, then types both into Vercel himself (docs/grants/setup.md item 5) |
| `NODE_ENV`, `NEXT_RUNTIME`, `VERCEL_ENV` | Never set by hand | Set by Next and Vercel; the app reads them to know it is in production | — |
| `PORT`, `MAILPIT_URL`, `GHL_MOCK_PORT`, `GOOGLE_MOCK_PORT`, `TWILIO_MOCK_PORT`, `RESEND_MOCK_PORT`, `STRIPE_MOCK_PORT`, `ANET_MOCK_PORT`, `DNS_MOCK_PORT` | **Never in production** | The local stack and the test runs only | — |
| `VAULT_KEK_V2` | Not read by the app yet | The vault's next key-encryption key: only the tests use it today. Rotating the vault's key will need it in production, set by the task that builds the rotation | — |

Make a random value in PowerShell (32 bytes in base64; for hex use `-join ($b | ForEach-Object { $_.ToString("x2") })` instead of the last line):

```powershell
$b = New-Object byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
[Convert]::ToBase64String($b)
```

`.env.example` lists the same names. A new variable in a release is added to this table and to `.env.example` in the same pull request.

**Supabase secret keys.** Production gets its own new secret key, made in the production project (Supabase → **Settings** → **API Keys** → **Secret keys**), never the staging one. Before any real client data lands on staging, rotate staging's service role key (Renan, 2026-10-15): make a new secret key in the staging project, put it in staging's `SUPABASE_SERVICE_ROLE_KEY` in Vercel, redeploy, check that the app works (sign in, open a client), then delete the old key in Supabase. Any terminal or script that held the old key needs the new one.

### (b) The scheduled jobs (pg_cron)

After the `db push` (section 9, step 3), Supabase → **SQL editor**:

```sql
select jobname, schedule, active from cron.job order by jobname;
```

Each job is listed once, `active` = `true`:

| Job | Schedule (UTC) | What it does |
| --- | --- | --- |
| `ai-runs-sweep` | `*/15 * * * *` | AI activity rows with no result 30 minutes after they began are closed as timed out, NO_RESULT (Task AIO-1 fix round 1) |
| `ai-runs-trim` | `19 4 * * *` | AI activity rows (the run ledger, Task AIO-1) older than 13 months go |
| `alerts-trim` | `47 3 * * *` | Team alerts older than 13 months go |
| `appointment-series` | `*/15 * * * *` | Repeating bookings: announces each series' next visit (its confirmation and reminders) and books its next visits ahead (Task R5d-2) |
| `app-errors-trim` | `13 4 * * *` | Errors not seen for 30 days go (newest 500 kept); resolved health problems after 90 days |
| `audit-evidence-retention` | `5 3 * * *` | Audit screenshots and quotes older than 13 months go, their rows kept; lists those files and orphaned ones for the audit worker to remove (section 3) |
| `audit-worker` | `* * * * *` | Runs the audits' automated checks (section 3): the site read, the speed test |
| `calls-trim` | `53 3 * * *` | Call records older than 13 months go (5 years for a funding or credit-repair client) |
| `client-messages-trim` | `57 3 * * *` | Queued reminder messages (Task 72) older than 5 years go |
| `client-purge` | `41 3 * * *` | Clients in Deleted for 30 days removed (section 10) |
| `engine-maintenance` | `17 3 * * *` | The engine's nightly upkeep (section 3) |
| `engine-tick` | `30 seconds` | Runs the engine (section 9) |
| `funding-abandoned-sweep` | `29 * * * *` | Online applications left before Submitted with no action for 60 days close as Did not finish; the owners get the count (Task F1-2a) |
| `funding-intake-trim` | `43 3 * * *` | Portal link tokens 30 days past their expiry and identity numbers left in review 30 days go (Task F1-2a) |
| `estimate-expiry` | `13 * * * *` | Open estimates past their last valid day (the client's own date) expire and start the "Estimate expired" workflows |
| `grants-ca-portal-daily` | `30 9 * * *` | Queues the day's California Grants Portal sync from its first page; each page queues the next a second later. Nothing is queued until the platform owner approves the source on the Sources page (grants Phase 3 Task 45) |
| `grants-expire-daily` | `0 6 * * *` | Queues the day's grant fact expiry: facts past their valid date expire and each workspace's people are told how many (grants Task 18) |
| `grants-jobs-trim` | `30 5 * * *` | Finished grant jobs (done or failed) over 30 days old go (grants Task 18) |
| `grants-ops-daily` | `0 12 * * *` | Reminds staff of grant application deadlines, milestone tasks due or overdue, missing checklist documents, documents that expire before the deadline and versions waiting for approval; never the client (grants Phase 5 Task 5) |
| `grants-programs-daily` | `30 6 * * *` | Tells each agency's owners and admins, and the program's author, of each approved program whose re-check is due within 2 days, and of each program lead still new or in review after 5 business days; once a day per item (grants Phase 3 Task 43a) |
| `grants-watch-hourly` | `20 * * * *` | Queues a check of each watched official page that is due, one page per site at a time, for sources whose terms the platform owner approved with automation allowed. A site whose robots file did not answer is left alone for a day. While `GRANT_MONITOR_AGENT_NAME` and `GRANT_MONITOR_CONTACT_URL` are unset the checks ask nothing of any site (grants Phase 3 Task 50) |
| `grants-recheck-daily` | `0 8 * * *` | Queues an eligibility re-check for every open application whose latest check is older than 20 hours, oldest first, at most 1,000 a day, skipping applications on a closed grant (grants fix wave A F-A4, residual round I-N1) |
| `grants-recheck-retry` | `0 7 * * *` | Queues again the eligibility re-checks that failed in the last two days, of applications still open with no check since, and of changed grant records (at most 500 each; grants Task 20) |
| `grants-research-daily` | `0 8 * * *` | For each grant with an open application: queues a fetch of its own documents that are due a check, and an award records sync for each Assistance Listing not read in the last 30 days (none while a sync of it is still running), each under the client of the grant's oldest open application that can see it; also queues a fetch of each reviewed shared document past its next check. Nothing is queued for a source the platform owner has not approved. First removes stored document text whose licence term has ended (grants Phase 3 Task 13) |
| `grants-sam-daily` | `30 7 * * *` | Queues the day's SAM.gov Assistance Listings sync; without `SAM_API_KEY` the source shows Unavailable, "Key not set" (grants Task 18) |
| `grants-staff-recheck-due` | `0 13 * * *` | Tells the author of each grant entered by hand (no program details) past its re-check, once per due date; one marked Open or Upcoming is told a new check of its official page comes first; the Review page lists it too (grants Task 22; Phase 3 Task 43b) |
| `grants-sync-daily` | `0 7 * * *` | Queues page 1 of the day's Grants.gov sync; each page queues the next, and the last one re-reads records that left the search (grants Task 18) |
| `grants-worker` | `* * * * *` | Runs the grant jobs that are due (fact extraction, the Grants.gov and SAM.gov syncs), only while one is due (section 3; grants Task 5) |
| `health-check` | `*/15 * * * *` | The health check of step (h) |
| `invoice-catch-up` | `23 * * * *` | Starts a switched-on "Invoice sent" workflow that asks for it for the invoices already sent and still open, in the 2 days after it is switched on, hourly at :23 (Task 101) |
| `invoice-late-fees` | `9 * * * *` | Adds the late fee to overdue invoices of clients with a late-fee rule |
| `invoice-overdue-sweep` | `5 * * * *` | Starts the "Invoice overdue" workflows for invoices past their due date, hourly at :05 |
| `messages-stuck` | `*/5 * * * *` | A one-off message stuck in sending for 15 minutes shows as unknown |
| `outreach-worker` | `* * * * *` | Runs the lead engine's due jobs (section 3): today the imports of open map data and the licence files |
| `recurring-invoices` | `11 * * * *` | Makes and queues the next invoice of each repeating invoice that is due |
| `results-emails` | `7 * * * *` | Queues each client's monthly results email to the agency's owners (from the 2nd of the month) |
| `reviews-purge` | `59 3 * * *` | Google reviews kept at most 30 days |
| `signing-expire` | `17 * * * *` | Signing links past their end date expire |
| `signing-stuck` | `47 * * * *` | A signing email stuck in sending for 15 minutes shows as unknown on its request |
| `signing-written-sweep` | `11 4 * * *` | Earlier versions of written templates that no request uses leave the vault; their files go at the next `vault-dispose` |
| `stale-deal-sweep` | `35 * * * *` | Starts the "Deal has not moved" workflows |
| `statement-worker` | `* * * * *` | Reads the bank statements a person asked to read, one file a run, only while a read is due (section 3; Task F1-3b) |
| `subscription-reminders` | `17 * * * *` | Starts the "Subscription charge upcoming" workflows 3 days before a subscription's next charge |
| `sync-worker` | `* * * * *` | The GoHighLevel sync |
| `vault-dispose` | `23 4 * * *` | Vault disposal (section 3), then the files listed for removal: a removed client's, orphans' and earlier written versions' |
| `vault-orphans` | `5 4 * * *` | Lists vault files whose client no longer exists, for `vault-dispose` to remove |
| `workflow-purge` | `27 3 * * *` | Empties the workflows' Deleted after 90 days |

`tests/unit/docs/go-live-lists.test.ts` checks this table against the migrations (every `cron.schedule`, the newest per name), so a release that adds, renames or reschedules a job fails `npm test` until its row is here. Right after a deploy that adds an hourly job (for example `invoice-overdue-sweep`), Health (h) may flag that job once as late, until its first run within the hour; it clears by itself. The next day, check that each job's last run succeeded:

```sql
select distinct on (j.jobname) j.jobname, d.status, d.start_time, d.return_message
from cron.job j left join cron.job_run_details d on d.jobid = j.jobid
order by j.jobname, d.start_time desc;
```

Expected: `succeeded` for each, with a start time inside its schedule (the daily ones that night, the hourly ones within the hour, `engine-tick`, `sync-worker` and `audit-worker` within the minute). A job with no row yet has not had its first run. A `failed` row: read `return_message`, fix what it names, and stop and ask if it is unclear. The health check (h) raises the same problems on Agency HQ by itself, every 15 minutes.

### (c) Packs after the `db push`

Every release, after the `db push` and the deploy: run `npm run seed:packs` from a checkout of the released `main`, pointed at the project as section 5 says (the two `$env:` lines, then close the terminal). It adds only pack versions the database lacks and never changes a stored one, so running it when nothing changed is safe (`0 new pack(s)`). A release once shipped without it and new clients got no workflows (section 9, step 7). Check (SQL editor): `select key, max(version) from public.packs group by key order by key;` shows each pack at the version the release's `packs/` files carry.

### (d) Vendor dashboards

Done once per mode (test, then live) and checked at each release that touches the provider. Each provider's full notes are in its task report in the build ledger (`.superpowers/sdd/2026-10-09-automation-engine/`).

- **Stripe** (Trifecta's own account; Tasks 25 and 26, `task-25-report.md` and `task-26-report.md`, "Release notes"):
  1. Developers → API keys → **Create restricted key**: write Customers, Prices, Products, Payment Links, Invoices, Invoice items, Subscriptions, Refunds; read Checkout Sessions, Charges, Disputes. Put it in `STRIPE_SECRET_KEY`.
  2. Developers → Webhooks → **Add destination**, "Your account", payload **Snapshot**, API version **2026-09-30.endive**, address `https://<app>/api/hooks/stripe/platform/<STRIPE_WEBHOOK_PATH_KEY>`, these 7 events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`. Its `whsec_…` into `STRIPE_WEBHOOK_SECRET`.
  3. Connect → enable, platform profile, **OAuth** on, redirects `https://<app>/api/oauth/stripe/callback` and `https://<app>/c/callback/stripe` (invite links, Task 69), the `ca_…` into `STRIPE_CONNECT_CLIENT_ID`.
  4. Webhooks → **Add destination**, "Connected accounts", Snapshot, the same API version, `https://<app>/api/hooks/stripe/connect/<STRIPE_WEBHOOK_PATH_KEY>`, these 17 events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `invoice.paid`, `invoice.payment_failed`, `invoice.voided`, `invoice.marked_uncollectible`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.closed`, `account.application.deauthorized`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`. Its `whsec_…` into `STRIPE_CONNECT_WEBHOOK_SECRET`.
  5. Billing → Revenue recovery → customer emails: **failed-payment emails off** (the app sends its own). No application fee anywhere.
  6. Both event lists come from the code (`PLATFORM_EVENTS` and `CONNECT_EVENTS` in `src/lib/connectors/stripe/spec.ts`); `tests/unit/docs/go-live-lists.test.ts` keeps them equal to the lists above. Release notes copy them from here.
- **Twilio** (each client's own account; Tasks 27 to 29 and 83): nothing to set in a Trifecta dashboard. The app sets the Messaging Service's inbound address and each text's status address when the client connects, and each number's voice addresses when calls are switched on (it puts them back if someone edits them in the Console). A2P registration is filed by the client in Twilio's Console with the app's guided steps. Trifecta's own number needs Trifecta's own A2P registration (Renan's account step).
- **Resend** (each client's own account; Task 58): the app adds the domain and the webhook in the client's Resend account when the client connects; the client adds the DNS records the card lists. Nothing in a Trifecta dashboard.
  - **Replies into Conversations (Task R6d-3), per client, a DNS step:** Connect also adds a reply subdomain, `reply.<the sending domain>` (for `mail.acme.com`, `reply.mail.acme.com`), to the client's Resend account for receiving only, and the webhook also hears `email.received`. The card lists its one record under "DNS record for replies": an **MX** record on `reply.<domain>`, value and priority exactly as the card shows them (copy them from the card; Resend gives the value, often `inbound-smtp.<region>.amazonaws.com` or a `…forge.rmta.net` host). Add it at the company that hosts the client's DNS, beside the domain's own records, then press **Check again** until the card says "Replies, reply.<domain>: Replies arrive in Conversations". It goes on the subdomain only, so the client's own mailboxes (the MX of `acme.com`) are never touched. Until it is found, the client's email carries no Reply-To (replies go to the From address as before) and nothing changes. Once found, each email to a contact carries a Reply-To on the subdomain that names that contact, and each reply lands in that contact's Conversations thread (a sender the client never had becomes a new contact) and stops a sequence set to stop on a reply. A reply files on the contact its sender's address belongs to only when the mail authenticates (DMARC passes, or DKIM passes for a From domain with no DMARC policy: the Receiving API's `authentication`, R6d-3c C239); otherwise it files on the contact its reply address names, and mail to the subdomain with no reply address whose sender does not authenticate is ignored (it stays in the client's Resend account). A workflow with its own Reply-To keeps it. Connecting again from another sending domain keeps the old reply subdomain on the connection's list (`connections.reply_domains`, the 10 newest; R6d-3c C253), so replies to email sent before the change still file in that client while the old subdomain stays in its Resend account with its MX record; only a reply address whose tag verifies for that client counts there. Once replies are on, the reply subdomain is read again once a day (R6d-3c C254, read only, never verified): Resend re-checks a verified domain's records itself and reads it `temporary_failure` for 72 hours when it cannot find them, then `failed`; only such a lasting read (`failed`, `not_started`, `partially_failed`, or receiving turned off) turns replies off, the Reply-To with them, and the card then says "Replies are not read yet. Press Check again to see the record for replies to add at your domain host." A pending or temporary read, or Resend not answering, changes nothing. The subdomain counts as one of the Resend account's domains (Free plan: 3). The three Resend shapes this relies on are checked against Resend's API reference (2026-10-28): create-domain's `capabilities` (`sending`/`receiving`, `enabled`/`disabled`), `PATCH /webhooks/{id}` with `events`, and the Receiving API's `headers` as an object (`GET /emails/receiving/{id}`; a list of name/value pairs is read too). `LINK_TOKEN_SECRET` must be set (the reply address is signed with it; without it no Reply-To is set). **Rotating `LINK_TOKEN_SECRET` stops replies to email sent before the change from matching:** each reply address carries a tag made with the old secret, so those replies are ignored (never filed in any client, never read), and only email sent after the change gets replies into Conversations again (EN478 R1).
  - **Once, in the release that brings Task R6d-3:** a client connected to Resend before it has no reply subdomain and a webhook without `email.received`. On each such client, an owner or admin presses **Connect again** on the Resend card with the same key, domain and From address (the domain and the webhook are reused; the webhook gains `email.received`; the reply subdomain is added), then adds the MX record as above. **Check:** the card says "Replies to this business's email arrive in Conversations."; send a test email from a workflow to a test contact, reply to it from a mail app, and see the reply in that contact's Conversations thread within a minute.
  - **Check, the first time replies are on for a live client (R6d-3c C239, EN487 F6):** from a Gmail mailbox that is not one of that client's contacts, send an email to `hello@reply.<domain>`. It must open a new contact's thread in that client's Conversations. That proves the live Receiving API gives `authentication` in the shape the sender check reads (`dmarc` and `dkim` as words). If no thread opens, every email typed to the subdomain reads as not verified and is ignored (replies to the client's email still file through their reply address): fix the check before more clients go live.
  - Gmail-sending clients are unchanged: replies land in the connected mailbox, and staff press **Mark replied** on the contact.
- **Google** (one Google Cloud project for the app; Tasks 20, 30, 31, `task-31-report.md` "Release notes"): **APIs & Services** → enable the Gmail API and the Google Calendar API (and, after Google approves Business Profile access, the Business Profile APIs). **OAuth consent screen**: the live domain, privacy policy and terms, scopes `gmail.send`, `calendar.events`, `calendar.events.freebusy` (Task R5b-1: busy times only, "See the availability on Google calendars you have access to"; its class shows in the Data access picker), `openid`, `email` (and `business.manage` once approved). **Credentials** → OAuth client (Web) with the redirects `https://<app>/api/oauth/google/callback` and `https://<app>/c/callback/google` (invite links, Task 69). While the app is in Testing at most 100 test users can connect and their sign-ins expire after 7 days; production needs Google's verification.
  - **Once, in the release that brings Task R5b-1 (Google busy times):** add `calendar.events.freebusy` to the OAuth consent screen's scopes (above) before the deploy. A Google connection made before it keeps working as before (email, calendar events), and Settings → Calendars says "Reconnect Google to block busy times" with a **Reconnect Google** button: until it is pressed, that client's booking times come from each person's hours in the app only. Renan's one step: on each client whose Google card says Connected, an owner or admin presses **Reconnect Google** (or **Connect Google again** on the Google card) and leaves every permission ticked on Google's page. **Check:** the Google card's "Allowed:" line ends "keep busy times in Google Calendar out of booking times", and within 5 minutes each person on a calendar's people step reads "Google busy times: on" (or "not connected" for someone the connected Google account cannot see).

- **Google, the outreach workspace** (Task R6c-2; lead engine spec "Sending setup" and the tenancy decision, EN426; Renan's, in this order, only when prospecting email is set up):
  1. A **separate Google Workspace** on the first outreach domain, the second outreach domain added to it as a secondary domain; never Trifecta's main domain or main workspace. One mailbox for each real person who writes (2 per domain, Renan and a named teammate), and a group or alias `dmarc@<each domain>` for the DMARC reports.
  2. In Trifecta's own account, Settings → Sending → **Add a domain** for each outreach domain: the page lists the four records to add where the domain is registered (MX `smtp.google.com` priority 1; SPF `v=spf1 include:_spf.google.com ~all`; DKIM at `google._domainkey`, a **2048-bit** key made in the workspace's Admin console under Gmail → Authenticate email, then **Start authentication** there; DMARC `v=DMARC1; p=none; rua=mailto:dmarc@<domain>`), then **Check again** until all four pass. Mailboxes cannot be added on a domain whose records do not pass.
  3. In that workspace, its **own Google Cloud project** (not the main app's): enable the **Gmail API**; **OAuth consent screen**, user type **Internal** (no Google review; only the workspace's own users can sign in), scopes `gmail.send`, `gmail.readonly`, `openid`, `email`; **Credentials** → OAuth client (Web) with the redirect `https://<app>/api/oauth/google/callback`. Its id and secret into Vercel as `OUTREACH_GOOGLE_CLIENT_ID` and `OUTREACH_GOOGLE_CLIENT_SECRET` (table (a)), then deploy.
  4. Settings → Sending → **Connect a mailbox**, once per mailbox: choose the domain and the person, type the name prospects see, sign in **as that mailbox** and allow both permissions. **Check:** the mailbox reads "Warming up, day 1 of 14" (Task R6c-4: its ramp counts from this connect). It sends no prospecting email until the health job sets its cap for the day, and only through the outreach gate (R6c-3).
  5. (Task R6c-3) Settings → Sending → **Footer**: the **postal address** every prospecting email's footer names (a street address or a PO Box, one line). Runs cannot start without it, and the gate holds every email until it is set.
  6. (Task R6c-3) The **link address** for each outreach domain, so unsubscribe links are on the domain itself: a CNAME `u.<domain>` where the domain is registered, pointing at the app's hosting, and the same name added to the app's domains in Vercel (Project → Settings → Domains). Then **Check again** on the domain. **Check:** the domain reads "Unsubscribe links on this domain: u.<domain>." Until then links use the app's own address, and Agency HQ's Health says "Links not aligned yet".
  7. (Task R6c-3) Settings → Sending → **Prospecting email**: the account's mode (by hand through gate 1, EN426 Q3 A). Each run's own mode is never above it. **Stop all prospecting email** on the same page holds every email in every run at once.
  8. (Task R6c-4) **The warm-up, by hand**: for its first 14 days each mailbox's person sends 5 to 10 real emails a day from it to people who know them (the team, partners and clients they already talk to, the seed inboxes) and replies to the replies. The app sends no prospecting email from it meanwhile (Sending today, opened from Settings → Sending → **Open Sending today**, says "Warming up, day N of 14"). If nobody can, skip it; never fake it.
  9. (Task R6c-4) **Eight seed inboxes** Renan owns: 2 Gmail, 1 Google Workspace (outside the outreach workspace), 2 Outlook.com, 1 Microsoft 365 business tenant, 1 GoDaddy-hosted mailbox, 1 Yahoo. Before a mailbox's first prospecting email (by day 14), before each step up past 10 a day, and every 2 weeks: send the current first email with a test lead's facts from the mailbox to all eight, then Settings → Sending → **Seed tests** → **Record a seed test** with where each copy landed. **Check:** the result reads "None of 8 in Spam: passed". Without a passed seed test a run cannot start, and the ramp holds; one Gmail or Microsoft seed in Spam holds the ramp, two or more pause the mailbox.
  10. (Task R6c-4) **Google's spam rate**: verify each outreach domain in Google Postmaster Tools (postmaster.google.com, a TXT record where the domain is registered), then every Monday enter the last week's spam rate in Settings → Sending → **Google's spam rate, weekly** (or tick that Google shows no number, which it does below a minimum volume). 0.10% or more slows the domain for 7 days; 0.30% or more pauses every mailbox on it.
  11. (Task R6c-4) The **health** (every 6 hours, 8:45 New York before the window) and **gates** (daily, 7:00 New York) jobs run on the outreach worker's schedule; nothing to set. **Check:** after the first 8:45 run, each connected mailbox's Cap today on Settings → Sending reads its ramp's cap ("None yet" during the warm-up). A paused mailbox opens a Health problem on Agency HQ until a person resumes it on Sending today (Settings → Sending → **Open Sending today**). If gate 1 fails twice on a domain, its mailboxes stop and a Health problem asks an owner to decide within 14 days, on Sending today: **Keep this domain** (gate 1 is judged again on the next 200 sends) or **Retire this domain** (prospecting email from it stays off for good). An address source that bounces too much is stopped for the whole account and listed under **Stopped address sources** on Sending today; an owner or admin selects **Lift the stop** only after the cause is fixed.
- **Authorize.net** (each client's own account; Task 41): nothing to set in a Trifecta dashboard. The app makes the webhook "Trifecta payments" at `https://<app>/api/hooks/authorizenet/<key>` in the client's account when the client connects (since Task 92 the key is random per connection, never its number).
- **Calendly** (each client's own account, a paid plan; Task 48): nothing to set in a Trifecta dashboard. The app makes the webhook at `https://<app>/api/hooks/calendly/<key>` (a random key per connection) when the client connects. Click through once on a real paid account (Task 48 M5, Task 92 C80): a retried delivery is signed with a new `t`; a retried `invitee.created` that arrives after the invitee cancelled carries `payload.status: "canceled"` (the app books nothing for it). If a real retry carries `active` there, report it: the booking would come back. Also check the card's words for where the token is made ("Integrations & apps → API & webhooks", from a third-party guide; Task 48 concern 5).

**Webhook addresses that Task 92 changed (once, in the release that brings Task 92).** Twilio, Resend, Calendly and "Webhooks in" addresses do not change.

| Provider | Old address | New address |
| --- | --- | --- |
| Stripe, "Your account" destination | `https://<app>/api/hooks/stripe/platform` | `https://<app>/api/hooks/stripe/platform/<STRIPE_WEBHOOK_PATH_KEY>` |
| Stripe, "Connected accounts" destination | `https://<app>/api/hooks/stripe/connect` | `https://<app>/api/hooks/stripe/connect/<STRIPE_WEBHOOK_PATH_KEY>` |
| Authorize.net, each client's "Trifecta payments" webhook | `https://<app>/api/hooks/authorizenet/<the connection's number>` | `https://<app>/api/hooks/authorizenet/<the connection's random key>` |

0. **Release gate, before the deploy.** In the target project's SQL editor run `select count(*) from public.connections where provider = 'authorize_net' and hook_key is null;`. On any deployment that takes real payments it must be **0**. If it is not, do not deploy: such a connection's notifications would reach nothing until its client connects again (step 3). First add a grace path for its numbered address (the address's own Signature Key check, never counted toward health; review `task-92-1-review.md`, "Migration path"). On staging (sandbox accounts only) a number above 0 is allowed: step 3 is the fix.
1. Before the deploy: make a hex value ((a), "Make a random value"), save it in Vercel as `STRIPE_WEBHOOK_PATH_KEY` (each deployment that takes Stripe webhooks: staging, later production), then deploy. From then until step 2, Stripe's posts to the old addresses get 404. Live mode retries them for up to 3 days; test mode (staging) retries only a few times over some hours. So do step 2 in the same sitting as the deploy.
2. Stripe, in test mode and again in live mode: Developers → Webhooks → the "Your account" destination → **Edit destination** → the new platform address; the "Connected accounts" destination → the new connect address. The signing secrets stay the same, so `STRIPE_WEBHOOK_SECRET` and `STRIPE_CONNECT_WEBHOOK_SECRET` do not change. Then:
   - **Check:** on each destination, open a recent delivery, press **Resend**, and see it answered **200** at the new address. A 404 means the address or `STRIPE_WEBHOOK_PATH_KEY` differs; a 503 means `STRIPE_WEBHOOK_PATH_KEY` is not set on that deployment; a 400 means the signing secret changed.
   - **Resend** every delivery that failed after the deploy. On staging (test mode) this is required, not optional: Stripe stops retrying them within hours.
3. Authorize.net: on every client whose Authorize.net card says Connected (staging: the sandbox accounts), press **Connect** again with its three current keys. The app makes the webhook at the new address and removes the old numbered one from that account. Until then Authorize.net's notifications reach nothing (answered 200, not recorded): compare the client's Authorize.net transaction list from the deploy until the reconnect with its payments in the app, and record any missing one by hand. Check: the client's Authorize.net account → **Account** → **Webhooks** lists one "Trifecta payments" webhook, Active, whose address ends in a 32-character key; and the step 0 query returns 0.
4. Calendly: nothing to do.

When a signature check keeps failing, the health check (h) raises "… failed their signature check 5 times in a row" for that account only, with its own fix: **Stripe**: a signing secret changed in Stripe's dashboard was not copied into Vercel (copy it, redeploy; if Stripe's dashboard shows its deliveries succeeding, the refused posts did not come from Stripe); **Twilio**: the client's Auth Token was changed in Twilio (connect again on the client's Twilio card); **Resend**: connect again on the client's Resend card (the app manages that secret); **Authorize.net**: the client's Signature Key was changed in Authorize.net (connect again on the client's Authorize.net card with the current keys). Posts without a signature, or naming an account the app does not hold, are never counted, so Twilio's and Resend's alert cannot be raised from outside. Since Task 92 neither can Stripe's nor Authorize.net's without the webhook address itself: Stripe's addresses end in `STRIPE_WEBHOOK_PATH_KEY` and each client's Authorize.net address in a random key of its connection (a post to any other Stripe key is 404; an Authorize.net address that reaches no live connection gets 200 with nothing written, the same answer whether it is unknown, mid-connect, keyless or a client in Deleted; neither is ever counted). If the provider's dashboard shows its own deliveries succeeding, the address has leaked: change `STRIPE_WEBHOOK_PATH_KEY` and both addresses in Stripe, or for Authorize.net press Disconnect, then connect again (a new connection gets a new key; connecting again without Disconnect keeps the address).

### (e) Rollback: a database copy before each push, and the previous deploy

**Before every `db push`** (section 9, step 3), in the Staging folder, save a copy of the staging database. The Staging folder is the one linked to the staging project, so these commands read staging and nothing else. They need Docker running (the Supabase CLI runs `pg_dump` in a container):

```powershell
cd "C:\Users\Renan\Desktop\AI CRM Platform Staging"
$stamp = Get-Date -Format "yyyyMMdd-HHmm"
$dir = "C:\Users\Renan\Desktop\AI CRM Platform Backups\staging-db\$stamp"
New-Item -ItemType Directory -Force $dir | Out-Null
npx supabase db dump -f "$dir\roles.sql" --role-only
npx supabase db dump -f "$dir\schema.sql"
npx supabase db dump -f "$dir\data.sql" --use-copy --data-only
Get-ChildItem $dir
```

Check: three files, none empty (`data.sql` is the largest). The copy holds client data: it stays in the Backups folder on this computer, is never sent or committed, and copies older than the last three releases are deleted. Supabase Free keeps **no backups of its own**, so this copy is the only way back; Supabase Pro adds daily backups (section 3, "Backups").

**Restore** (only when a push broke the data and Renan decides to go back; everything written after the copy is lost). Supabase → **Settings** → **Database** → **Connection string** (URI, "Session pooler"), with the database password. It needs `psql` (PostgreSQL's client, installed with PostgreSQL 16 or later). On a **new, empty** project, the same order Supabase's "Backup and restore using the CLI" guide gives:

```powershell
$db = "<the connection string, with the password>"
psql --single-transaction --variable ON_ERROR_STOP=1 --file "$dir\roles.sql" --file "$dir\schema.sql" --command "SET session_replication_role = replica" --file "$dir\data.sql" --dbname $db
```

Then point Vercel at the new project (step (a), the three Supabase variables), set the Vault secrets of section 3 again, and redeploy. Files in Storage (the vault bucket) are not in the copy. Then check the restored database before anyone uses it:

1. In a folder linked to the new project: `npx supabase migration list` shows every migration applied (a time under Remote), the same list as before the copy.
2. Step (b): every job is listed once, `active`, and runs (the copy carries the jobs in its schema; a missing one means the restore stopped early: stop and ask).
3. Step (c): `npm run seed:packs` says `0 new pack(s)` (the copy carried the packs) or adds the missing ones.

**The app: back to the previous deploy.** Vercel → the project → **Deployments** → the deployment before the release (Production, Ready) → **⋯** → **Instant Rollback** → confirm. Production serves it within a minute; check `curl.exe -i -X POST https://<app>/api/engine` answers `401`. While rolled back, new pushes to `main` do not go live: when the fix is on `main`, open its deployment → **⋯** → **Promote**. An app rollback leaves the database as it is; the order in section 9 (database first) keeps the older app working on the newer schema, so a database restore is needed only when data went wrong.

### (f) Module statuses for the proposal

`src/lib/proposals/modules.ts` says which Trifecta modules a proposal may price and count as replaced: only `live` ones. In the release pull request, for each module the release makes usable for clients, change its entry from `status: "planned", delivered_on: null, evidence: null` to `status: "live", delivered_on: "trifecta", evidence: "<a file that delivers it>"` (for example `automations` with `src/lib/automation/run.ts` when the engine ships). `npm test` checks that the evidence file exists, and `tests/unit/proposals/modules.test.ts` pins some entries (for example `automations` as planned): update the module's pinned line in that test in the same pull request. Leave every other module `planned`; a planned module shows as "coming" and is never priced. Renan confirms the list in the release pull request.

### (g) Two build lanes and migration order (EN170)

Migrations apply in the order of their time stamps, and a hosted database refuses (or skips) a migration stamped older than one it already applied. The rule:

1. A lane-2 migration keeps its name while it lives on `feat/lane2`.
2. When lane 2's work comes onto the engine branch, every lane-2 migration stamped **older than the branch's newest** migration is re-stamped (EN183): `git mv supabase/migrations/<old stamp>_<name>.sql supabase/migrations/<new stamp>_<name>.sql`, with a new stamp later than every migration on the branch, keeping the order of the lane-2 migrations and their content unchanged, in one commit that says "re-stamped". Locally: `npx supabase db reset`, then `npm run seed:packs` and `npm run demo:seed`.
3. **After the first release**, also compare with staging: in the Staging folder, `npx supabase migration list` shows the newest migration staging applied (the last row with a time under Remote). Any migration of the release stamped older than that one is re-stamped the same way **before it reaches `main`**. A migration staging already applied is never renamed.
4. Section 9, step 3's check catches a miss: a pending migration listed above an applied one means stop and re-stamp.

### (h) Health and errors (Task 89)

- **Agency HQ** (owners only) shows **Health**: every problem the 15-minute check finds, in words with what to do: a scheduled job that failed or is late (b), a provider's webhooks failing 5 times in a row (d), the engine behind (section 9). A problem clears by itself once the check stops finding it, except two kinds that only a person closes with **Mark done** (an owner or admin, Task 92): a notification from Stripe or Authorize.net that could not be recorded: a payment, a subscription update, a dispute or a disconnect notice, each in its own words (the provider was told it arrived, so it never sends it again: check what it names by hand), and a webhook that failed the same way more than 3 times within an hour. Both are also counted under Errors as `WebhookNotRecorded`.
- **Errors** on the same page: the latest errors of the server and the browser, with no personal data (where, the kind, a code, how many times). One that keeps coming back needs a fix.
- Read app errors here, not from a 5xx rate (Vercel's function error rate, for example): a page that fails after its loading state has shown (Task 99) answers 200 with the error page, so the host never counts it as a 5xx. The error is still recorded under Errors.
- **Team alert**: each new problem sends one alert to each of the agency's owners in the app, on the agency's alert client. A problem that clears and comes back within 6 hours shows on Agency HQ again without a new alert. Choose that client once: open the agency's own client → **Settings** → **Connections** → **Use this client's email for agency alerts**. Without it the problems still show on Agency HQ, with no alert.
- After each release, open Agency HQ: Health says "No problems found", or each problem's "What to do" is done.
- Anyone can post a browser error report (public link pages report too), so the browser part of Errors can be filled with made-up rows (at most 1,000; the server's own errors are counted apart and never crowded out). A page full of odd browser rows means `/api/errors` is being flooded: the Vercel Firewall rule on `/api/errors` (for example 60 requests a minute per IP) is the guard; add it when the plan offers it.

## 12. Before real money and real messages: sandbox checks and click-throughs

The tests run every provider against a mock. These checks confirm on the provider itself what a mock cannot. Do each once on staging, before the first real client uses that provider, and again when a release changes it. Write down what you saw; anything that differs from the expected answer is a stop-and-ask.

### (a) Stripe, in test mode (Task 37)

On a staging client connected to a Stripe test account through Connect, with a subscription made from the app:

1. **The three subscription calls.**
   - A renewal that failed: the app's retry pays the renewal invoice on the connected account (`invoices.pay`), and the invoice's next automatic attempt (`next_payment_attempt`) reads as Stripe shows it.
   - A cancel from the app: the subscription ends in Stripe, and the app reads the cancelled subscription back in the same call (`expand` on the DELETE).
   - The five `customer.subscription.*` events reach the "Connected accounts" destination (section 11 (d), step 4) and change the subscription in the app: create, change, pause, resume and cancel one in Stripe's dashboard and see each in the app.
2. **No second charge while Stripe retries (EN230).** While Stripe has a next attempt set on a failed renewal, the app's retry sends the customer the pay link and charges nothing. Once Stripe has no next attempt, the app's retry charges the saved card once.
3. **Stripe's own retries.** Stripe's Smart Retries run beside the app's: decide with Renan which one stays on for clients who switch on failed-payment recovery, so a card is not tried twice in a day.
4. **Hard declines (Task 101).** Fail a renewal with Stripe's test card for a stolen card (decline code `stolen_card`): the payment in the app reads `STRIPE_CARD_UNUSABLE`, the invoice's "Card can't be used" is Yes, and the failed-payment workflow asks for another card instead of retrying. With an invoice that has two failed attempts, check that the list `invoice.payments` (expanded on `invoices.retrieve`) gives each payment its `created` time: the app takes the newest attempt by that time, not by the list's order.
5. **A client's payment to the agency after a failure (Task 101).** On Trifecta's own test account, fail a client's subscription renewal, then pay it (update the card in Stripe's hosted invoice page): the platform webhook's `invoice.paid` for that renewal reaches the app, the client's billing reads Active again, and the alert client's dunning run for that client ends (agency.payment_received) without a "Second failed payment" task.

### (b) Authorize.net, in the sandbox (Task 41)

On a staging client connected to an Authorize.net sandbox account (`AUTHORIZENET_SANDBOX=true`, section 11 (a)):

1. **Paying twice (C1).** Check whether `transactionSettings.duplicateWindow` (at most 28800 seconds) in the hosted payment request stops a second payment with the same card, without stopping a new try after a decline. Report the answer; the app does not send it today, and two payments of one invoice are recorded as an overpaid invoice.
2. **A transaction not found (C4).** When a payment notification names a transaction that Authorize.net's details call cannot find (error E00040), the app marks the notification done, so the payment is not recorded. Check on real sandbox notifications whether a new transaction is ever not found right away, then decide: keep this, or answer 500 so Authorize.net sends it again (which risks Authorize.net switching the webhook off for a truly unknown id).
3. **What a real notification looks like (C7).** One real sandbox payment, one void and one refund: the app accepts the signature (the `X-ANET-Signature` header), a body that starts with a byte-order mark, the void notification's transaction id, and the refund's amount (`authAmount`). A refused notification answers 401; five in a row show on Agency HQ's Health (section 11 (d)).
4. **Hard declines (Task 101).** Make a declined sandbox payment with a test card that gives response reason 4 (pick up the card), 6 (an invalid card number) or 8 (an expired card): the transaction details (`getTransactionDetails`) carry `responseReasonCode`, and the payment in the app reads `ANET_CARD_UNUSABLE`. If the field is missing, hard declines there keep reading as soft (`ANET_DECLINED`), today's behaviour: report it.
5. **Release note for clients moving from GoHighLevel.** A new Transaction Key ends the old one after 24 hours. A client whose GoHighLevel still takes payments through the same Authorize.net account must give GoHighLevel the new key the same day, or keep GoHighLevel's key until the cutover.

### (c) Click-throughs on real accounts

The connection guides in the app name menus from the providers' own help pages and third-party guides. Click through each once on a real account and correct any name that differs.

- **Make, n8n and Google Ads lead forms** (Tasks 45 and 47, M7): the menu path to Make's **Break** error handler (`docs/connectors/recipes.md`), and whether Google's lead-form **Key** field takes the 50-character `whsec_…` key with `+`, `/` and `=` in it.
- **Calendly**: section 11 (d).
- **Twilio** (Tasks 27 to 29 and 83): a call recording plays in the app (the app fetches it with the client's Auth Token); forward one call and answer it: the answered leg's `ParentCallSid` equals the inbound call's `CallSid`; text "Stop." and "STOP!!!" to a test number and see whether Twilio itself replies with its stop confirmation (the app counts both as a stop and sends no confirmation of its own, so if Twilio does not reply, nobody confirms the stop: report it). Never share one Twilio account between staging and production. Calls in the browser (Task R4b-2), on a test client with a person in **Both**: a call out from **This browser** reaches a phone, and a call in to the client's number rings that person's open page; both prove Twilio accepts the browser identity (`u<user id without hyphens>_c<client id>`, letters, digits and `_` only). With two people ringing in the browser plus a forward number, one presses **Decline**: the others and the forward number must keep ringing (Decline ignores the call, Ruling EN315). A call out from the browser whose request carries an empty `To` dials only the contact. Deleting a client drops its calling key's secret, but the key and the "Trifecta calls in the browser" TwiML App stay in the client's own Twilio account (harmless without the secret); delete them in the Console when the client leaves.
- **Twilio call transcripts** (Task R4b-3), on a test client with recording on and its number's "Write out recorded calls and voicemails" on (none of these blocks go-live; the engine tick's sweep reads a transcript by its id within about 15 minutes even when its callback is refused):
  - (a) record one call and leave one voicemail: Twilio's "transcript available" request to `/api/hooks/twilio/transcript` passes the signature check (Vercel's log shows no 403 for it), and say whether it came as a form or as JSON with `bodySHA256`;
  - (b) in the client's Twilio Console, under Conversation Intelligence, one Service "Trifecta call transcripts" (`trifecta-call-transcripts`) exists, Auto Transcribe off, PII redaction on, its webhook this app's address; note its SID's first two letters;
  - (c) on a call in, a call out by ring-my-phone and a call out from the browser: the caller's words read "Contact" and the team's "Team" (Twilio's channel numbering);
  - (d) read one real redacted transcript: Twilio's redaction also hides names and dates ("a visit on [DATE]"), which the AI summary then cannot use. Renan decides whether clients that are neither funding, credit nor healthcare read the unredacted text and rely on the app's own masking (cards, SSNs and any run of 8 or more digits or number words); also read how Twilio writes a spoken account number: the app keeps a comma-grouped number (`71,000,013`, as `$1,500` is kept), tens words ("ninety three") and runs that mix digits and words, so if a real transcript uses any of these, widen the masking then;
  - (e) time from hang-up to the summary on screen.
  - Healthcare (hipaa) clients: Twilio's Conversation Intelligence for Voice is HIPAA eligible (since 2025-09-30) under the client's own BAA with Twilio; the switch starts off for them (EN326) and the client turns it on once its BAA covers it. Conversation Intelligence is not PCI compliant.
  - Retention: the app's copy of a transcript goes with its call (13 months, 5 years for funding and credit clients, a deleted client's purge), but Twilio keeps its own Transcript, like the recording, in the client's Twilio account until deleted there.
  - The voice route's `maxDuration` is 60 s (the transcript request runs after its answer).
- **GoHighLevel** (Task 70): the first real send and the first real export confirm two values the GoHighLevel documentation left open: the `status` value in the send body (the app sends `pending`) and the export's date format (the app sends ISO 8601).
- **Google Calendar bookings** (Task R5b-4), on a staging client connected to a real Google account (Gmail, Calendar and busy times), with the engine's cron running. The mock follows Google's documentation; these confirm what the documentation leaves open:
  - (a) book in the app for the account's own person and for someone else: within a minute each is in the account's primary calendar under the id `trb<client>a<appointment>` (Google accepts our base32hex id), titled "<service> — <contact first name>" and "<service> — <person> — <contact first name>", at the right time in the appointment's zone, with the location and the description's link opening the appointment; nothing else of the contact is on the event;
  - (b) move it in the app: the event moves; cancel it: the event is deleted;
  - (c) book the same time again for a cancelled appointment (set it booked again): Google answers our insert with 409 (the documentation names 409 "duplicate" only in its errors guide) and the app's patch with `status: confirmed` brings the deleted event back (the documentation says the organizer's cancelled events can be undeleted). If Google refuses that patch, the appointment reads "Not in Google Calendar": report it;
  - (d) turn on Preferences → "Invite the person booked to the Google event": the person booked gets Google's invitation (`sendUpdates=all`), a move its update and a cancel its cancellation; with it off, nobody gets an email. In a Google Workspace, the invited person's calendar then shows the event as busy too, so their own appointment's time reads busy to busy times (moving that appointment onto an overlapping time is refused until the event moves): report whether that bites;
  - (e) a Google account without write access to its primary calendar (or a Workspace admin's restriction): the write's 403 takes only "add events to Google Calendar" away from the connection (Settings → Calendars shows Reconnect Google; Gmail and busy times go on);
  - (f) a deleted event deleted again: Google answers 410 "deleted" (guides/errors), which the app treats as done;
  - (g) someone else's booking is written as free (`transparency: transparent`) on the connected account's calendar: the account's own
    freeBusy (and its booking times in the app) ignore it, and its own bookings stay busy. With the invite on, check that the person
    booked's own copy still reads busy (they are at that appointment); if Google copies the organizer's transparency to the guest's copy,
    report it (the event would then stay busy whenever the person booked is a guest);
  - (h) delete a contact with a booking ahead: its event goes from Google within a minute; connect Google first without "add events to
    Google Calendar", book, then connect again with it: the booking is added.
