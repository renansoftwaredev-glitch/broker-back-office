-- Broker P0 Task 12: the fee agreement becomes each broker's own. The 7 clauses of the template (src/lib/funding/fee-agreement.ts), filled
-- with the broker's company and numbers, are published once per copy (scripts/publish-fee-agreement.ts, the service role) into the platform
-- settings row, and every function that read Trifecta's fixed text, hash and terms reads the published agreement instead.
--  * public.fee_agreement_publish(clauses, terms): checks the clauses and the terms, refuses while an agreement request is still unsigned,
--    numbers the version (the previous one plus 1), stores the body (the clauses joined by a blank line) and its SHA-256, returns the hex.
--  * public.fee_agreement_current(): {clauses, body, sha256, terms}, or null before the first publish.
--  * private.fee_agreement_body(), fee_agreement_sha256() and fee_agreement_terms() keep their names and revokes and read the published
--    agreement (null when none). They read a table now, so they are stable, not immutable.
--  * private.fee_agreement_text_id(client): the client's text for the agreement in force, titled "Fee agreement"; before any publish it
--    refuses in plain words (FN014), so no link asks for an agreement that does not exist.
--  * The functions that held version 1 or compared hashes with <> are re-created from their own newest bodies with two changes: the
--    agreement in force is the published version (not always 1), and "another fee" picks a text whose hash is not the agreement's with
--    IS DISTINCT FROM, so it still works before any publish. A signed authorization keeps its own text row and hash: a republish makes a
--    new text row for the new hash and never touches the old one.

alter table private.platform_settings add column fee_agreement jsonb check (fee_agreement is null or jsonb_typeof(fee_agreement) = 'object');

-- ---------------------------------------------------------------- the published agreement, read

create or replace function private.fee_agreement_body() returns text
language sql stable parallel safe set search_path = ''
as $$
  select s.fee_agreement ->> 'body' from private.platform_settings s where s.id;
$$;
revoke execute on function private.fee_agreement_body() from public, anon, authenticated, service_role;

create or replace function private.fee_agreement_sha256() returns text
language sql stable parallel safe set search_path = ''
as $$
  select s.fee_agreement ->> 'sha256' from private.platform_settings s where s.id;
$$;
revoke execute on function private.fee_agreement_sha256() from public, anon, authenticated, service_role;

create or replace function private.fee_agreement_terms() returns jsonb
language sql stable parallel safe set search_path = ''
as $$
  select s.fee_agreement -> 'terms' from private.platform_settings s where s.id;
$$;
revoke execute on function private.fee_agreement_terms() from public, anon, authenticated, service_role;

-- As 20261116190000_funding_f2_b_agreement.sql, reading the published agreement; refused before any publish.
create or replace function private.fee_agreement_text_id(p_client_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
  v_sha text := private.fee_agreement_sha256();
  v_hash bytea;
begin
  if v_sha is null then
    raise exception 'Publish your fee agreement first. Ask support to set it up.' using errcode = 'FN014';
  end if;
  v_hash := decode(v_sha, 'hex');
  select t.id into v_id from public.authorization_texts t
  where t.client_id = p_client_id and t.kind = 'fee_terms' and t.body_sha256 = v_hash order by t.id limit 1;
  if v_id is not null then
    return v_id;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fee_agreement:' || p_client_id, 0));
  select t.id into v_id from public.authorization_texts t
  where t.client_id = p_client_id and t.kind = 'fee_terms' and t.body_sha256 = v_hash order by t.id limit 1;
  if v_id is null then
    insert into public.authorization_texts (client_id, kind, title, body, body_sha256, published_by)
    values (p_client_id, 'fee_terms', 'Fee agreement', private.fee_agreement_body(), v_hash, null)
    returning id into v_id;
  end if;
  return v_id;
end;
$$;
revoke execute on function private.fee_agreement_text_id(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the version in force and the other-fee text, in every function

-- Each function that held '{"agreement_version": 1}', "is distinct from '1'::jsonb" or "<> decode(private.fee_agreement_sha256(), 'hex')"
-- is re-created from its own current definition with those three spellings replaced, so no newer body is lost. A function the patterns no
-- longer find (a later rename) is a failed migration, not a silent skip.
do $$
declare
  f record;
  v_def text;
  v_done int := 0;
begin
  for f in
    select p.oid, n.nspname || '.' || p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.prokind = 'f'
      and (p.prosrc like '%''{"agreement_version": 1}''%' or p.prosrc like '%(p_scope -> ''agreement_version'') is distinct from ''1''::jsonb%'
           or p.prosrc like '%<> decode(private.fee_agreement_sha256(), ''hex'')%')
  loop
    v_def := pg_get_functiondef(f.oid);
    v_def := replace(v_def, '''{"agreement_version": 1}''', 'jsonb_build_object(''agreement_version'', private.fee_agreement_terms() -> ''agreement_version'')');
    v_def := replace(v_def, '(p_scope -> ''agreement_version'') is distinct from ''1''::jsonb',
                     '(p_scope -> ''agreement_version'') is distinct from (private.fee_agreement_terms() -> ''agreement_version'')');
    v_def := replace(v_def, '<> decode(private.fee_agreement_sha256(), ''hex'')', 'is distinct from decode(private.fee_agreement_sha256(), ''hex'')');
    execute v_def;
    v_done := v_done + 1;
  end loop;
  -- authorization_scope_valid, document_requests_fee, fee_agreement_ask, funding_link_make, funding_watch_open, link_fee_agreement_check
  if v_done <> 6 then
    raise exception 'broker fee agreement: expected to re-create 6 functions, found %', v_done;
  end if;
end $$;

-- ---------------------------------------------------------------- publish and read, the service role's only

create function public.fee_agreement_publish(p_clauses text[], p_terms jsonb) returns text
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
  set fee_agreement = jsonb_build_object('clauses', to_jsonb(p_clauses), 'body', v_body, 'sha256', v_sha, 'terms', v_terms)
  where id;
  return v_sha;
end;
$$;
revoke execute on function public.fee_agreement_publish(text[], jsonb) from public, anon, authenticated;
grant execute on function public.fee_agreement_publish(text[], jsonb) to service_role;

create function public.fee_agreement_current() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select s.fee_agreement from private.platform_settings s where s.id;
$$;
revoke execute on function public.fee_agreement_current() from public, anon, authenticated;
grant execute on function public.fee_agreement_current() to service_role;

-- ---------------------------------------------------------------- who reads the agreement's texts (C574, M8)

-- Every member reads the agreement's own texts, whichever version; another fee's texts stay behind the money grant. The old policy held
-- Trifecta's hash as a constant. The agreement's texts are the only fee_terms texts nobody published: fee_agreement_text_id makes them,
-- and a member's own insert must carry the member's id (authorization_texts_insert).
drop policy authorization_texts_select on public.authorization_texts;
create policy authorization_texts_select on public.authorization_texts for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids()))
         and (kind <> 'fee_terms' or published_by is null or client_id = any (array(select private.money_client_ids()))));
