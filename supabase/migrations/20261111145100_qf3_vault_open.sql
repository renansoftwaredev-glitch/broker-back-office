-- QF-3: the vault's open (SA3) and the code it asks for (C490, ruling EN779).
--
-- C490 (EN779, Renan 2026-11-11 "Until I log out"): a vault open needs the authenticator once per sign-in session, not a code under
-- 5 minutes old. private.mfa_fresh() keeps aal2 and a TOTP entry in amr, and drops the 300-second window; it checks the live session
-- (SA2) as the other helpers do. Every open is still logged with the person, the reason and the time (vault_open, below).
--
-- SA3 (QA-2 findings-access.md): vault_open wrote a failed_attempt row into the item's client's log before checking that the caller
-- reaches that client, so any signed-in user could write rows into every other tenant's log, without limit. Now:
--   * someone who reaches neither the client nor its vault gets NO_ACCESS and no row (the same answer as for an unknown id);
--   * refusals from people who do reach the client are still logged: staff without the vault grant (NO_ACCESS), REASON, STEP_UP;
--   * a per-user cap: past 20 refused opens in an hour [A], a refused open answers TOO_MANY and writes no row. A good open still opens
--     and is logged.

create or replace function private.mfa_fresh() returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select auth.jwt() ->> 'aal') = 'aal2'
    and (select private.session_live())
    and exists (select 1
                from jsonb_array_elements(case when jsonb_typeof((select auth.jwt()) -> 'amr') = 'array' then (select auth.jwt()) -> 'amr' end) e
                where e ->> 'method' = 'totp'),
    false);
$$;

-- the cap's count: one user's refusals in the last hour
create index vault_access_log_failed_user_idx on public.vault_access_log (user_id, created_at) where action = 'failed_attempt';

-- As in 20261009164124_vault_dispose.sql; new: the reach check before anything is logged, and the cap.
create or replace function public.vault_open(p_kind text, p_id bigint, p_reason text, p_reason_text text) returns jsonb
language plpgsql security definer set search_path = ''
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
  -- SA3: an unknown item, or a client the caller reaches in no way, is the same NO_ACCESS, and nothing goes into that client's log
  if v_client_id is null
     or (v_client_id not in (select private.accessible_client_ids()) and v_client_id not in (select private.vault_client_ids())) then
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

  -- SA3: the cap. ponytail: counted without a lock, so refusals at the same instant can pass it by a few; a lock per user if that matters.
  if v_refusal is not null
     and (select count(*) from public.vault_access_log l
          where l.user_id = (select auth.uid()) and l.action = 'failed_attempt' and l.created_at > now() - interval '1 hour') >= 20 then
    return jsonb_build_object('ok', false, 'code', 'TOO_MANY');
  end if;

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
