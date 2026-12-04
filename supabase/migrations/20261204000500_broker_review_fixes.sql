-- Broker P0 final review, fix pass. Each change is held by supabase/tests/broker_review_fixes.test.sql.
--  * Important 1: an online application on a copy with no agreement published no longer rolls back (FN014 inside funding_link_make lost
--    the lead): funding_link_make asks for the agreement only once one is published; an explicit ask still refuses in words (FN014).
--  * Important 2: a republish waits only for an unsigned agreement request a client can still sign (a live link of an open deal), not for
--    requests on expired or turned-off links or lost deals, which nothing but a signature ever closed.
--  * Important 3: "another fee" takes a fee text whose hash is none of the published agreement versions', so an old agreement's text is never
--    recorded as another fee's consent.
--  * Important 4: an agreement signed under any published version stays in force (private.fee_agreement_in_force): the non-circumvention
--    watch opens for it, and a signer is not asked again on a new link. Their own signed terms keep binding them.
--  * Important 6: the health alert sends owners to Alerts (System health), not to an Agency HQ the broker product does not have, and the
--    health check, the Stripe webhook failure words and the own-account refusals say "the platform" instead of Trifecta.

-- ---------------------------------------------------------------- an agreement in force, whichever version

create function private.fee_agreement_in_force(p_client_id bigint, p_contact_id bigint) returns bigint
language plpgsql stable set search_path = ''
as $$
declare
  v_current int := coalesce((private.fee_agreement_terms() ->> 'agreement_version')::int, 0);
  v_id bigint;
begin
  for v in reverse v_current..1 loop -- the newest version a grant names first
    v_id := private.authorization_in_force(p_client_id, p_contact_id, 'fee_terms', jsonb_build_object('agreement_version', v));
    if v_id is not null then
      return v_id;
    end if;
  end loop;
  return null;
end;
$$;
revoke execute on function private.fee_agreement_in_force(bigint, bigint) from public, anon, authenticated, service_role;

-- the hashes list is read by document_requests_fee too, which a service-role caller can reach
grant execute on function private.fee_agreement_hashes() to service_role;

-- ---------------------------------------------------------------- the functions, re-created from their own current bodies

do $$
declare
  f record;
  v_def text;
  v_before text;
  v_in_force int := 0;
begin
  -- Important 4 (and 1): the four that asked whether the current version is in force ask whether any version is
  for f in
    select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.proname in ('funding_watch_open', 'fee_agreement_ask', 'funding_link_make', 'link_fee_agreement_check')
  loop
    v_before := pg_get_functiondef(f.oid);
    v_def := regexp_replace(v_before,
      'private\.authorization_in_force\(([^,()]+), ([^,()]+), ''fee_terms'', jsonb_build_object\(''agreement_version'', private\.fee_agreement_terms\(\) -> ''agreement_version''\)\)',
      'private.fee_agreement_in_force(\1, \2)', 'g');
    if v_def = v_before then
      raise exception 'broker review fixes: % no longer asks for the current version in force', f.proname;
    end if;
    if f.proname = 'funding_link_make' then
      v_before := v_def;
      v_def := replace(v_def, 'private.fee_agreement_in_force(p_client_id, p_contact_id) is null;',
                       'private.fee_agreement_in_force(p_client_id, p_contact_id) is null and private.fee_agreement_sha256() is not null;');
      if v_def = v_before then
        raise exception 'broker review fixes: funding_link_make''s agreement ask was not found';
      end if;
    end if;
    execute v_def;
    v_in_force := v_in_force + 1;
  end loop;
  if v_in_force <> 4 then
    raise exception 'broker review fixes: expected 4 functions to re-create, found %', v_in_force;
  end if;

  -- Important 3
  v_before := pg_get_functiondef('private.document_requests_fee'::regproc);
  v_def := replace(v_before, 'x.body_sha256 is distinct from decode(private.fee_agreement_sha256(), ''hex'')', 'x.body_sha256 <> all (private.fee_agreement_hashes())');
  if v_def = v_before then
    raise exception 'broker review fixes: document_requests_fee''s other-fee text pick was not found';
  end if;
  execute v_def;

  -- Important 6
  v_before := pg_get_functiondef('private.health_alert'::regproc);
  v_def := replace(v_before, ' Open Agency HQ for what to do.', ' Open Alerts, System health, for what to do.');
  if v_def = v_before then
    raise exception 'broker review fixes: health_alert''s words were not found';
  end if;
  execute v_def;
  for f in
    select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.proname in ('health_check', 'webhook_failure_record', 'client_internal_set')
  loop
    v_before := pg_get_functiondef(f.oid);
    v_def := replace(replace(v_before, 'Trifecta''''s', 'the platform''''s'), 'disconnected Trifecta in', 'disconnected this app in');
    if v_def = v_before then
      raise exception 'broker review fixes: % holds no Trifecta to reword', f.proname;
    end if;
    execute v_def;
  end loop;
end $$;

-- ---------------------------------------------------------------- Important 2: publish

-- As 20261204000400_broker_fee_agreement_texts.sql, with the open-request check narrowed to requests a client can still sign.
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
  -- only a request a client can still sign holds a republish back: on a live link (not turned off, not expired) of an open deal
  if exists (select 1 from public.document_requests r
             join public.document_links l on l.client_id = r.client_id and l.id = r.link_id
             left join public.opportunities o on o.client_id = l.client_id and o.id = l.opportunity_id
             where r.authorization_kind = 'fee_terms' and r.scope ? 'agreement_version' and r.status = 'needed'
               and l.revoked_at is null and l.expires_at > now() and (l.opportunity_id is null or o.status = 'open')) then
    raise exception 'fee agreement has open requests: a client can still sign the current agreement on a live link. Wait until it is signed, or turn that link off, then publish again.'
      using errcode = 'FN015';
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
