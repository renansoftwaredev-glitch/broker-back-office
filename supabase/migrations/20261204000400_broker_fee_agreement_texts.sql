-- Broker P0 Task 13: the texts of every fee agreement version this copy published are the agreement's, read by every member (C574, M8).
-- 20261204000300 told them apart as the fee_terms texts nobody published, but a service-role insert (a seed, a script) leaves published_by
-- empty too. publish now keeps every hash it stored (fee_agreement.history), and the read policy and Settings ask that list.

-- As 20261204000300_broker_fee_agreement.sql, plus the history.
create or replace function public.fee_agreement_publish(p_clauses text[], p_terms jsonb) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_keys text[] := array['agreement_version', 'due_business_days', 'fee_basis', 'fee_bp', 'late_cents_per_business_day', 'late_max_business_days'];
  v_version int;
  v_terms jsonb;
  v_body text;
  v_sha text;
begin
  if p_clauses is null or coalesce(array_length(p_clauses, 1), 0) <> 7 or array_ndims(p_clauses) <> 1
     or exists (select 1 from unnest(p_clauses) c where c is null or btrim(c) = '' or c ~ '[[:cntrl:]]') then
    raise exception 'The fee agreement needs exactly 7 clauses, none of them empty.' using errcode = '22023';
  end if;
  if p_terms is null or jsonb_typeof(p_terms) <> 'object'
     or (select array_agg(k order by k) from jsonb_object_keys(p_terms) k) is distinct from v_keys then
    raise exception 'The fee agreement''s terms need exactly these keys: %.', array_to_string(v_keys, ', ') using errcode = '22023';
  end if;
  -- the ranges authorization_scope_valid takes, so a published agreement can always be signed
  if not (jsonb_typeof(p_terms -> 'fee_bp') = 'number' and (p_terms ->> 'fee_bp') ~ '^[1-9][0-9]{0,3}$' and (p_terms ->> 'fee_bp')::int <= 5000)
     or p_terms -> 'fee_basis' is distinct from '"funded_amount"'::jsonb
     or not (jsonb_typeof(p_terms -> 'due_business_days') = 'number' and (p_terms ->> 'due_business_days') ~ '^[1-9][0-9]?$'
             and (p_terms ->> 'due_business_days')::int <= 30)
     or not (jsonb_typeof(p_terms -> 'late_cents_per_business_day') = 'number' and (p_terms ->> 'late_cents_per_business_day') ~ '^[1-9][0-9]{0,5}$'
             and (p_terms ->> 'late_cents_per_business_day')::int <= 100000)
     or not (jsonb_typeof(p_terms -> 'late_max_business_days') = 'number' and (p_terms ->> 'late_max_business_days') ~ '^[1-9][0-9]{0,2}$'
             and (p_terms ->> 'late_max_business_days')::int <= 365)
     or jsonb_typeof(p_terms -> 'agreement_version') is distinct from 'number' then
    raise exception 'The fee agreement''s terms are out of range: a fee of 1 to 5000 basis points of the funded amount, due in 1 to 30 business days, a late fee of 1 to 100000 cents a business day for 1 to 365 business days.'
      using errcode = '22023';
  end if;
  perform 1 from private.platform_settings s where s.id for update; -- one publish at a time
  if exists (select 1 from public.document_requests r
             where r.authorization_kind = 'fee_terms' and r.scope ? 'agreement_version' and r.status = 'needed') then
    raise exception 'fee agreement has open requests: wait until they are signed or closed, then publish again.' using errcode = 'FN015';
  end if;
  v_version := coalesce((private.fee_agreement_terms() ->> 'agreement_version')::int, 0) + 1;
  v_terms := p_terms || jsonb_build_object('agreement_version', v_version);
  v_body := array_to_string(p_clauses, E'\n\n');
  v_sha := encode(sha256(convert_to(v_body, 'UTF8')), 'hex');
  update private.platform_settings
  set fee_agreement = jsonb_build_object('clauses', to_jsonb(p_clauses), 'body', v_body, 'sha256', v_sha, 'terms', v_terms,
                                         'history', coalesce(fee_agreement -> 'history', '[]'::jsonb) || to_jsonb(v_sha))
  where id;
  return v_sha;
end;
$$;
revoke execute on function public.fee_agreement_publish(text[], jsonb) from public, anon, authenticated;
grant execute on function public.fee_agreement_publish(text[], jsonb) to service_role;

-- The hashes of every agreement version published, oldest first; for the read policy, which runs as the member (a definer: the settings
-- row is private).
create function private.fee_agreement_hashes() returns bytea[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array(select decode(h, 'hex') from private.platform_settings s, jsonb_array_elements_text(s.fee_agreement -> 'history') h where s.id),
                  '{}'::bytea[]);
$$;
revoke execute on function private.fee_agreement_hashes() from public, anon, service_role;
grant execute on function private.fee_agreement_hashes() to authenticated;

drop policy authorization_texts_select on public.authorization_texts;
create policy authorization_texts_select on public.authorization_texts for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids()))
         and (kind <> 'fee_terms' or body_sha256 = any (private.fee_agreement_hashes()) or client_id = any (array(select private.money_client_ids()))));

-- an agreement published before this migration joins its own history
update private.platform_settings set fee_agreement = fee_agreement || jsonb_build_object('history', jsonb_build_array(fee_agreement ->> 'sha256'))
where id and fee_agreement is not null and not fee_agreement ? 'history';
