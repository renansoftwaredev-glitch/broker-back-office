-- Funding & Credit pack Task 9 (spec §6): the daily disposal of vault items whose retention date has passed.
--
-- How the job reaches Storage. A file is removed only through the Storage API: "Deleting objects should always be done via the Storage
-- API and NOT via a SQL query. Deleting objects via a SQL query will not remove the object from the bucket and will result in the object
-- being orphaned." (https://supabase.com/docs/guides/storage/management/delete-objects); the local stack refuses a direct delete
-- (storage.protect_delete: "Direct deletion from storage tables is not allowed. Use the Storage API instead."). So pg_cron calls the app:
-- at 04:23 UTC it POSTs to /api/vault/dispose (the address in the Vault secret vault_dispose_url, the bearer the existing worker_secret),
-- and the route (src/lib/vault/dispose.ts, disposeDue) does, per batch:
--   1. vault_dispose_claim: the lease, so two runs never work at once (the sync worker's locked_until pattern, claim_sync_job);
--   2. vault_dispose_due: what is due, across all clients;
--   3. per item, vault_mark_disposed: in one transaction the secret is deleted, then the row is marked disposed (a begun upload whose
--      file never arrived is removed instead) and a 'dispose' row is logged with no user (the system);
--   4. per document, the Storage API removes the file (a file that is not there counts as removed);
--   5. vault_dispose_release.
-- The database step comes first, so a failure in between never leaves a key that opens a missing file, and the row stays while its file
-- does: a disposed document whose file is still in storage.objects is listed again, and the next run finishes it. Every step can be
-- repeated. A legal hold is checked under the row lock in step 3, so a hold set after the listing still stops the disposal (FR22).
--
-- Also here: vault_open refuses a document that is not stored (PENDING), carried from Task 8's review.

-- ---------------------------------------------------------------- the lease

-- One row: until when the running disposal holds the lease (null: free). Out of reach of every API role; the functions below use it.
create table private.vault_dispose_lease (
  id boolean primary key default true check (id),
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
insert into private.vault_dispose_lease default values;
create trigger set_updated_at before update on private.vault_dispose_lease for each row execute function private.set_updated_at();
alter table private.vault_dispose_lease enable row level security; -- no policy: closed even if a grant ever slips
revoke all on private.vault_dispose_lease from public, anon, authenticated, service_role;

-- Takes the lease for 180 seconds (the route stops at 60) and returns its end, the run's lock; null while another run holds it. Two
-- claims at once: the second waits on the row lock, then sees the first one's lease and gets null. A run that dies lets it run out.
create function public.vault_dispose_claim() returns timestamptz
language sql volatile security definer set search_path = ''
as $$
  update private.vault_dispose_lease l set locked_until = now() + interval '180 seconds'
  where l.locked_until is null or l.locked_until < now()
  returning l.locked_until;
$$;

-- Gives the lease back, only when the lock is this run's (a run whose lease ran out never frees the next run's).
create function public.vault_dispose_release(p_lock timestamptz) returns void
language sql volatile security definer set search_path = ''
as $$
  update private.vault_dispose_lease l set locked_until = null where l.locked_until = p_lock;
$$;

-- ---------------------------------------------------------------- what is due

-- Up to p_limit items (at most 1000), none under a legal hold:
--  * a stored document whose date has passed (retain_until before today: on the date itself it is kept);
--  * a pending document begun more than 2 hours ago (VAULT_UPLOAD_TOKEN_HOURS = 2: the signed upload token's fixed lifetime, Task 8);
--  * a disposed document whose file is still in storage.objects (an earlier run stopped before the Storage call);
--  * a value not yet disposed whose date has passed.
-- It lists every client's items, so it takes no p_client_id; each item is then disposed through scopedDb (ruling 54, FC6).
-- ponytail: one listing scans the vault tables; a partial index on the due rows if they ever grow into the millions.
create function public.vault_dispose_due(p_limit int) returns table (client_id bigint, kind text, id bigint, storage_path text)
language sql stable security definer set search_path = ''
as $$
  select d.client_id, 'document', d.id, d.storage_path
  from public.vault_documents d
  where not d.legal_hold
    and ((d.status = 'stored' and d.retain_until < current_date)
         or (d.status = 'pending' and d.created_at < now() - interval '2 hours')
         or (d.status = 'disposed' and exists (select 1 from storage.objects o where o.bucket_id = 'vault' and o.name = d.storage_path)))
  union all
  select v.client_id, 'value', v.id, null
  from public.vault_values v
  where not v.legal_hold and v.disposed_at is null and v.retain_until < current_date
  order by 2, 3
  limit least(p_limit, 1000);
$$;

-- ---------------------------------------------------------------- disposing of one item

-- Disposes of one item of the client, checked again under the row lock: the secret (wrapped key, and a value's ciphertext) is deleted,
-- the row is marked disposed and kept as the disposal record, and a 'dispose' row is logged with no user (the system). A pending upload
-- whose file never arrived (nothing in storage.objects) held nothing, so its row is removed with its secret; the delete guard
-- (vault_values_guard_hold) logs that disposal, also with no user. One whose file did arrive keeps its row, disposed, until the job
-- has removed the file. Already disposed: nothing to do (the job then removes the file, if it is still there). Refused: 55000 under a
-- legal hold or when the item is not due; P0002 for no such item of the client; 22023 for an unknown kind.
create function public.vault_mark_disposed(p_client_id bigint, p_kind text, p_id bigint) returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_doc public.vault_documents;
  v_value public.vault_values;
  v_held boolean;
  v_disposed boolean;
  v_due boolean;
begin
  if p_kind = 'document' then
    select * into v_doc from public.vault_documents d where d.client_id = p_client_id and d.id = p_id for update;
    v_held := v_doc.legal_hold;
    v_disposed := v_doc.status = 'disposed';
    v_due := (v_doc.status = 'stored' and v_doc.retain_until < current_date)
             or (v_doc.status = 'pending' and v_doc.created_at < now() - interval '2 hours');
  elsif p_kind = 'value' then
    select * into v_value from public.vault_values v where v.client_id = p_client_id and v.id = p_id for update;
    v_held := v_value.legal_hold;
    v_disposed := v_value.disposed_at is not null;
    v_due := v_value.retain_until < current_date;
  else
    raise exception 'unknown vault item kind' using errcode = '22023';
  end if;

  if v_held is null then
    raise exception 'no such vault item' using errcode = 'P0002';
  end if;
  if v_held then
    raise exception 'A vault item under legal hold cannot be disposed of.' using errcode = '55000';
  end if;
  if v_disposed then
    return;
  end if;
  if not coalesce(v_due, false) then
    raise exception 'This vault item is not due for disposal.' using errcode = '55000';
  end if;

  if v_doc.status = 'pending'
     and not exists (select 1 from storage.objects o where o.bucket_id = 'vault' and o.name = v_doc.storage_path) then
    delete from public.vault_documents d where d.id = p_id;
    return;
  end if;

  if p_kind = 'document' then
    delete from private.vault_secrets s where s.document_id = p_id;
    update public.vault_documents d set status = 'disposed', disposed_at = now() where d.id = p_id;
  else
    delete from private.vault_secrets s where s.value_id = p_id;
    update public.vault_values v set disposed_at = now() where v.id = p_id;
  end if;
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action) values (p_client_id, null, p_kind, p_id, 'dispose');
end;
$$;

revoke execute on function public.vault_dispose_claim(), public.vault_dispose_release(timestamptz), public.vault_dispose_due(int),
  public.vault_mark_disposed(bigint, text, bigint) from public, anon, authenticated;
grant execute on function public.vault_dispose_claim(), public.vault_dispose_release(timestamptz), public.vault_dispose_due(int),
  public.vault_mark_disposed(bigint, text, bigint) to service_role;

-- ---------------------------------------------------------------- the cron job

-- As private.call_sync_worker (20261008053927_worker_cron_trim.sql), with the address from the Vault secret vault_dispose_url and the
-- same worker_secret: nothing is called while either is missing or empty, and both are trimmed of white space as the route trims
-- WORKER_SECRET. Returns the pg_net request id, or null.
create function private.call_vault_dispose() returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  select btrim(d.decrypted_secret, E' \t\r\n') into v_url from vault.decrypted_secrets d where d.name = 'vault_dispose_url';
  select btrim(d.decrypted_secret, E' \t\r\n') into v_secret from vault.decrypted_secrets d where d.name = 'worker_secret';
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    return null;
  end if;
  return net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000);
end;
$$;

revoke execute on function private.call_vault_dispose() from public, anon, authenticated, service_role;

-- Daily at 04:23 UTC. Scheduling a name that exists replaces its schedule.
select cron.schedule('vault-dispose', '23 4 * * *', 'select private.call_vault_dispose()');

-- ---------------------------------------------------------------- vault_open: a document opens only when stored

alter table public.vault_access_log drop constraint vault_access_log_refusal_check;
alter table public.vault_access_log add constraint vault_access_log_refusal_check
  check (refusal in ('NO_ACCESS', 'STEP_UP', 'REASON', 'DISPOSED', 'PENDING'));

-- As 20261009151253_vault_hardening.sql, plus a last refusal: PENDING for a document whose upload has not finished (status not
-- 'stored'; a disposed one is DISPOSED before it). The order of the others, the log row first and the grants are as before.
create or replace function public.vault_open(p_kind text, p_id bigint, p_reason text, p_reason_text text) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_contact_id bigint;
  v_class text;
  v_path text;
  v_disposed boolean;
  v_status text;
  v_secret private.vault_secrets;
  v_reason text := case when p_reason in ('review', 'submission', 'client_request', 'other') then p_reason end;
  v_text text := nullif(btrim(p_reason_text), '');
  v_text_ok boolean;
  v_refusal text;
begin
  if p_kind = 'document' then
    select d.client_id, d.contact_id, d.class, d.storage_path, d.status = 'disposed', d.status
      into v_client_id, v_contact_id, v_class, v_path, v_disposed, v_status
    from public.vault_documents d where d.id = p_id;
    select * into v_secret from private.vault_secrets s where s.document_id = p_id;
  elsif p_kind = 'value' then
    select v.client_id, v.contact_id, v.kind, v.disposed_at is not null
      into v_client_id, v_contact_id, v_class, v_disposed
    from public.vault_values v where v.id = p_id;
    select * into v_secret from private.vault_secrets s where s.value_id = p_id;
  end if;
  if v_client_id is null then
    return jsonb_build_object('ok', false, 'code', 'NO_ACCESS');
  end if;

  v_text_ok := v_text is null or (char_length(v_text) <= 200 and private.sensitive_kind(v_text) is null);
  v_refusal := case
    when v_client_id not in (select private.vault_client_ids()) then 'NO_ACCESS'
    when v_reason is null or not v_text_ok or (v_reason = 'other' and v_text is null) then 'REASON'
    when not private.mfa_fresh() then 'STEP_UP'
    when v_disposed or v_secret.id is null then 'DISPOSED'
    when v_status <> 'stored' then 'PENDING' -- documents only: a value has no status (null)
  end;

  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action, reason, reason_text, refusal)
  values (v_client_id, (select auth.uid()), p_kind, p_id,
          case when v_refusal is not null then 'failed_attempt' when p_kind = 'document' then 'download' else 'reveal' end,
          case when v_refusal is distinct from 'NO_ACCESS' then v_reason end,
          case when v_refusal is distinct from 'NO_ACCESS' and v_text_ok then v_text end,
          v_refusal);

  if v_refusal is not null then
    return jsonb_build_object('ok', false, 'code', v_refusal);
  end if;
  if p_kind = 'document' then
    return jsonb_build_object('ok', true, 'storage_path', v_path, 'wrapped_key', encode(v_secret.wrapped_key, 'base64'),
                              'kek_version', v_secret.kek_version, 'class', v_class);
  end if;
  return jsonb_build_object('ok', true, 'ciphertext', encode(v_secret.ciphertext, 'base64'), 'wrapped_key', encode(v_secret.wrapped_key, 'base64'),
                            'kek_version', v_secret.kek_version, 'client_id', v_client_id, 'contact_id', v_contact_id, 'kind', v_class);
end;
$$;

revoke execute on function public.vault_open(text, bigint, text, text) from public, anon;
grant execute on function public.vault_open(text, bigint, text, text) to authenticated;
