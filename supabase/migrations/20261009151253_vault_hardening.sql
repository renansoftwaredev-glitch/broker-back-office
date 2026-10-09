-- Funding & Credit pack Task 7, fix round 1 (security review). 20261009144235_vault.sql stays as committed; changed functions are
-- `create or replace` with their security mode, search_path and grants as before (restated below).
--  * I1, ruling FR20: replacing a stored value (one with a live secret) needs the vault power (CR007). Saving a new value, or storing
--    one again after its disposal, still needs only access to the client.
--  * I2: a legal hold cannot be got round by deleting the client or the document (55000).
--  * I3, ruling FR21: deleting a contact that has a stored value destroys it, so it needs the vault power (CR007), and every vault item
--    deleted while its client exists is logged as 'dispose'.
--  * M1: the access log outlives its client (no foreign key); the select policy still shows only rows of the reader's own clients.
--  * M2: a NO_ACCESS refusal keeps no reason or reason text (the caller had no right to state one on that client).
--  * M3: vault_deal_retain does nothing on an update that leaves status, close date and contact as they were.
--  * M4: kek_version is "v" and a number, so Task 8 picks the KEK from an allow-list.
--  * M5: the vault bucket takes sealed bytes only (application/octet-stream).

-- ---------------------------------------------------------------- M1, M4, M5

alter table public.vault_access_log drop constraint vault_access_log_client_id_fkey;
alter table private.vault_secrets add constraint vault_secrets_kek_version_check check (kek_version ~ '^v[1-9][0-9]{0,2}$');
update storage.buckets set allowed_mime_types = array['application/octet-stream'] where id = 'vault';

-- ---------------------------------------------------------------- I1: vault_value_set

-- As 20261009144235_vault.sql, plus FR20: CR007 when the value is stored (it has a live secret) and the caller has no vault power on
-- the client. A value disposed of (no secret) is stored again by any member who reaches the client.
create or replace function public.vault_value_set(p_client_id bigint, p_contact_id bigint, p_kind text, p_last4 text, p_ciphertext bytea,
  p_wrapped_key bytea, p_kek_version text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
  v_held boolean;
  v_action text := 'replace';
begin
  perform private.require_client_access(p_client_id);

  select v.id, v.legal_hold into v_id, v_held
  from public.vault_values v
  where v.client_id = p_client_id and v.contact_id is not distinct from p_contact_id and v.kind = p_kind
  for update;
  if v_id is not null
     and exists (select 1 from private.vault_secrets s where s.value_id = v_id)
     and p_client_id not in (select private.vault_client_ids()) then
    raise exception 'Only owners, admins and staff with the vault grant can replace a stored value.' using errcode = 'CR007';
  end if;
  if v_held then
    raise exception 'A vault item under legal hold cannot be changed.' using errcode = '55000';
  end if;

  if v_id is null then
    v_action := 'upload';
    insert into public.vault_values (client_id, contact_id, kind, last4, received_on, updated_by)
    values (p_client_id, p_contact_id, p_kind, p_last4, current_date, (select auth.uid()))
    returning id into v_id;
  else
    update public.vault_values v
    set last4 = p_last4, received_on = current_date, updated_by = (select auth.uid()), disposed_at = null
    where v.id = v_id;
  end if;

  -- a disposed value has no secret row any more, so this is an insert or an update
  insert into private.vault_secrets (client_id, value_id, wrapped_key, ciphertext, kek_version)
  values (p_client_id, v_id, p_wrapped_key, p_ciphertext, p_kek_version)
  on conflict (value_id) do update set wrapped_key = excluded.wrapped_key, ciphertext = excluded.ciphertext, kek_version = excluded.kek_version;

  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action)
  values (p_client_id, (select auth.uid()), 'value', v_id, v_action);
  return v_id;
end;
$$;

revoke execute on function public.vault_value_set(bigint, bigint, text, text, bytea, bytea, text) from public, anon;
grant execute on function public.vault_value_set(bigint, bigint, text, text, bytea, bytea, text) to authenticated;

-- ---------------------------------------------------------------- M2: vault_open

-- As 20261009144235_vault.sql, except that a NO_ACCESS refusal stores no reason and no reason text.
create or replace function public.vault_open(p_kind text, p_id bigint, p_reason text, p_reason_text text) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_contact_id bigint;
  v_class text;
  v_path text;
  v_disposed boolean;
  v_secret private.vault_secrets;
  v_reason text := case when p_reason in ('review', 'submission', 'client_request', 'other') then p_reason end;
  v_text text := nullif(btrim(p_reason_text), '');
  v_text_ok boolean;
  v_refusal text;
begin
  if p_kind = 'document' then
    select d.client_id, d.contact_id, d.class, d.storage_path, d.status = 'disposed'
      into v_client_id, v_contact_id, v_class, v_path, v_disposed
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

-- ---------------------------------------------------------------- M3: vault_deal_retain

-- As 20261009144235_vault.sql, except that an update leaving status, closed_at and contact_id as they were does nothing.
create or replace function private.vault_deal_retain() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint := coalesce(new.client_id, old.client_id);
  v_deal_id bigint := coalesce(new.id, old.id);
  v_contacts bigint[] := array_remove(array[old.contact_id, new.contact_id], null);
begin
  if tg_op = 'UPDATE' and (old.status, old.closed_at, old.contact_id) is not distinct from (new.status, new.closed_at, new.contact_id) then
    return null;
  end if;

  update public.vault_documents d
  set retain_until = private.vault_retain_until(d.class, private.vault_basis(d.client_id, d.contact_id, d.opportunity_id, d.received_on))
  where d.client_id = v_client_id
    and (d.opportunity_id = v_deal_id or (d.opportunity_id is null and d.contact_id = any (v_contacts)));

  update public.vault_values v
  set retain_until = private.vault_retain_until('identity', private.vault_basis(v.client_id, v.contact_id, null, v.received_on))
  where v.client_id = v_client_id and v.contact_id = any (v_contacts);
  return null;
end;
$$;

revoke execute on function private.vault_deal_retain() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- I2, I3 + FR21: deletes

-- Before a vault document or value is deleted while its client exists (a contact delete cascading to its values, or a direct delete by
-- the service role): 55000 under a legal hold; CR007 for a value with a live secret when the caller has no vault power on the client
-- (FR21; the service role and scripts, with no member session, have none); else a 'dispose' log row with the caller (null: the system).
-- A client or agency delete passes: by then the client row is gone, and vault_client_guard_hold has already refused one with a held item.
-- Security definer, owned by postgres, called only as a trigger (FC1). It reads only old.client_id, old.id and old.legal_hold, so one
-- function serves both tables.
create or replace function private.vault_values_guard_hold() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_kind text := case tg_table_name when 'vault_documents' then 'document' else 'value' end;
begin
  if not exists (select 1 from public.clients c where c.id = old.client_id) then
    return old;
  end if;
  if old.legal_hold then
    raise exception 'A vault item under legal hold cannot be deleted.' using errcode = '55000';
  end if;
  if v_kind = 'value'
     and exists (select 1 from private.vault_secrets s where s.value_id = old.id)
     and old.client_id not in (select private.vault_client_ids()) then
    raise exception 'Only owners, admins and staff with the vault grant can delete a contact with stored identity values.' using errcode = 'CR007';
  end if;
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action)
  values (old.client_id, (select auth.uid()), v_kind, old.id, 'dispose');
  return old;
end;
$$;

-- A client (or its agency) with a held document or value cannot be deleted (55000): the cascade would destroy what the hold keeps.
create function private.vault_client_guard_hold() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.vault_documents d where d.client_id = old.id and d.legal_hold)
     or exists (select 1 from public.vault_values v where v.client_id = old.id and v.legal_hold) then
    raise exception 'A client with vault items under legal hold cannot be deleted.' using errcode = '55000';
  end if;
  return old;
end;
$$;

revoke execute on function private.vault_values_guard_hold(), private.vault_client_guard_hold() from public, anon, authenticated, service_role;

create trigger vault_documents_guard_hold before delete on public.vault_documents
  for each row execute function private.vault_values_guard_hold();
create trigger vault_client_guard_hold before delete on public.clients
  for each row execute function private.vault_client_guard_hold();
