# Go-live checklist (hosted Supabase, Vercel, GHL)

What has to be set by hand before the first production deployment. `supabase/config.toml` configures the **local** stack only; none of it reaches a hosted project, so every setting below is made in the Supabase dashboard (or with SQL), once per environment.

> **Never run `supabase config push` with this repository's `config.toml`.** It holds local-only values (Site URL `http://localhost:3000`, auth rate limits of 1000 for the e2e tests) that would replace the production settings.

> **Never run `supabase test db --linked` or `supabase test db --db-url ...` against production.** Every file in `supabase/tests/` starts by deleting **all agencies**, and with them every client's data (the delete cascades). The files roll that back at the end and a guard refuses the delete outside the file's own transaction, but an interrupted run, a changed file or a wrong connection string must never be able to touch real data. Run `npm run test:db` only against the local stack (`supabase start`). Test on a hosted project only if it is a throwaway one that holds no real data.

Work through the sections in order. Each step says how to check it.

## 1. Supabase project

1. **PostgreSQL 16 or later.** `contacts_in_segment` uses `pg_input_is_valid`, which PostgreSQL 15 does not have. Check in the SQL editor: `select current_setting('server_version_num')::int >= 160000;` must return `true`.
2. **Apply the migrations.** `npx supabase link --project-ref <ref>`, then `npx supabase db push`. Check: `npx supabase migration list` shows every local migration as applied remotely.

3. **pg_cron and pg_net.** The `worker_cron` migration creates both extensions and schedules the job. Check: `select jobname, schedule from cron.job;` returns `sync-worker` with `* * * * *`. If `db push` stopped at that migration, enable both under Database, Extensions, then push again.

## 2. Auth settings (Authentication in the dashboard)

| Setting | Value | Why |
| --- | --- | --- |
| Allow new users to sign up | **Off** | There is no sign-up; members are added with `npm run add-member`. With it on, anyone holding the publishable key can create an account. |
| Minimum password length | **12** | The hosted default is 6. |
| Multi-factor, TOTP (authenticator app) | **Enroll and verify enabled** | Every screen needs an MFA (aal2) session. |
| Site URL | `https://<public address of the app>` (no trailing slash) | Invite and reset links are built from it. |
| Redirect URLs | `https://<public address of the app>/**` | Keeps Auth redirects on the app. |
| Custom SMTP | Your mail provider | The built-in mail sender is rate-limited and meant for testing; invites and resets would stop arriving. |

**Email templates.** Paste the two templates from the repository:

| Template | Subject | Body |
| --- | --- | --- |
| Invite user | `You have been invited` | `supabase/templates/invite.html` |
| Reset password | `Reset your password` | `supabase/templates/recovery.html` |

Both link to `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=invite` (or `type=recovery`). The page at `/auth/confirm` verifies the token and leads to `/set-password`. The links do not use `{{ .RedirectTo }}`, so they work whatever the redirect list holds. There is no `SITE_URL` variable in the app: the Site URL above is the only place the app's address is set for emails.

Check: after section 5, invite a second address with `npm run add-member`; the email's link must start with the Site URL and end on `/set-password`.

## 3. Vault secrets for the sync worker

pg_cron calls `POST /api/worker` every minute with two secrets that each environment creates once (SQL editor):

```sql
select vault.create_secret('https://<public address of the app>/api/worker', 'worker_url');
select vault.create_secret('<the same value as WORKER_SECRET on Vercel>', 'worker_secret');
```

Check, a few minutes after the deployment in section 6: `select status_code, created from net._http_response order by created desc limit 3;` shows `200`. While either secret is missing the job does nothing, and `401` means the two values differ.

## 4. Deleting a client deletes its GHL token (hosted check)

When a client is deleted, a trigger (`private.delete_ghl_secret`, migration `sync_infra`) deletes its token from `vault.secrets`. Locally the database owner is a superuser; on a hosted project `postgres` is not, so check once that the trigger is allowed to delete from Vault. Run the whole block in the SQL editor; it changes nothing (it ends with `rollback`):

```sql
begin;
do $$
declare
  v_agency bigint;
  v_client bigint;
begin
  insert into public.agencies (name) values ('go-live vault check') returning id into v_agency;
  insert into public.clients (agency_id, name) values (v_agency, 'go-live vault check') returning id into v_client;
  perform public.ghl_connection_save(v_client, 'go-live-vault-check', 'not-a-real-token');
  if not exists (select 1 from vault.secrets where name = 'ghl_token_' || v_client) then
    raise exception 'FAILED: the token was not stored';
  end if;
  delete from public.clients where id = v_client;
  if exists (select 1 from vault.secrets where name = 'ghl_token_' || v_client) then
    raise exception 'FAILED: the token outlived its client';
  end if;
  raise notice 'OK: deleting a client deletes its GHL token';
end $$;
rollback;
```

Expected: the notice `OK: deleting a client deletes its GHL token`. A `permission denied for table secrets` error means a deleted client would leave its token in Vault, and every client delete would fail: stop and fix the grant before go-live.

## 5. Agency, first owner and packs

The two scripts below use `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Values already set in the shell win over `.env.local`, so point a terminal at production for these commands only (PowerShell shown):

```powershell
$env:NEXT_PUBLIC_SUPABASE_URL = "https://<ref>.supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY = "<service role key from the dashboard>"
```

1. **Agency and first owner.** The app has one agency. Create it in the SQL editor: `insert into public.agencies (name) values ('Trifecta');`. Then `npm run add-member -- <your email> owner`. The invite email leads to `/set-password`, then to the authenticator set-up.
2. **Industry packs.** `npm run seed:packs`. Without it the new-client form has no pack to choose. Published pack versions are immutable: re-running is safe and changes nothing.
3. Close that terminal so the production key does not stay in its environment.

Check: sign in on the deployed app with the password and an authenticator code, and create a test client with a pack.

## 6. Vercel

Environment variables (Production), from `.env.example`:

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | The project's publishable key |
| `SUPABASE_SERVICE_ROLE_KEY` | The service role key. Server only; never a `NEXT_PUBLIC_` variable |
| `WORKER_SECRET` | A long random value (for example `openssl rand -hex 32`); the same value as the Vault secret `worker_secret` |
| `GHL_BASE_URL` | **Not set.** Empty means GoHighLevel itself; the tests point it at a mock |

`/api/worker` declares `maxDuration = 60`; the Vercel plan must allow a 60-second function. Check: `curl -X POST https://<app>/api/worker -H "Authorization: Bearer <WORKER_SECRET>"` answers `{"processed":0}` (no jobs yet), and without the header it answers 401.

## 7. GoHighLevel

1. **Before the first export of a real client, run `docs/ghl-manual-check.md`** against a GHL test sub-account. It settles what the GHL documentation did not (headers, request shapes, scopes). Renan creates the test token and pastes it into the app himself.
2. A GHL location belongs to one client. If the manual check was run on a real client's record with the test sub-account, saving the client's real location afterwards starts its sync from scratch (the screen warns first); nothing in either sub-account is deleted.
3. **Healthcare clients** (dental, chiropractic and PT, med spa): before syncing any patient data, the agency needs GHL's HIPAA add-on (an agency-wide BAA, about $297 a month at the time of the research), and written confirmation from GHL that the features in use, including Voice AI and Conversation AI, are covered. Until then, do not export healthcare clients' contacts.
