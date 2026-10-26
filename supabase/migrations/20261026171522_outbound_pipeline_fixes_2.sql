-- Task R6a-5 fix round 2 (Ruling EN451; re-review task-r6a-5-re-review-1.md): the finding pipeline's database side, corrected again.
--  * M4, M5: one shared-host list (platforms, directories, link pages and site builders' own domains), the SQL copy of
--    src/lib/business-audit/hosts.ts, kept equal through tests/fixtures/outreach/shared-hosts.json: a shared host's domain is never a seen
--    key, never read as one, and never a CRM match, so one Facebook-only business never hides every other one for a year;
--  * N3 (I2 across batches): outbound_candidates returns, with the next candidates, the area's unseen records that share a number (its last
--    10 digits) or an own domain with one of them, so a no-site or platform record never settles without its twin (and never hides it);
--  * m2: the plan's current area by its key (coverage_plan.current_key, written by outbound_run_plan_set): the candidates and the supply
--    read it, so a person's edit of the areas before it never moves the work onto another area.
-- Re-created from their newest bodies (grep of supabase/migrations/): outbound_place_seen, outbound_seen_put, outbound_supply
-- (20261026103745_outbound_pipeline.sql); outbound_candidates, outbound_run_plan_set, outbound_lead_decide
-- (20261026144114_outbound_pipeline_fixes.sql). Grants restated.

-- ---------------------------------------------------------------- the shared hosts (M4, M5)

-- A host matches itself and every subdomain. Google's own sites included (sites.google.com: Overture cuts a website to its origin, which is
-- Google's page, never the business's).
create function private.shared_hosts() returns text[]
language sql immutable parallel safe set search_path = ''
as $$
  select array['facebook.com', 'fb.com', 'fb.me', 'fb.watch', 'm.me', 'messenger.com', 'instagram.com', 'instagr.am', 'ig.me', 'tiktok.com', 'youtube.com',
               'youtu.be', 'google.com', 'goo.gl', 'goo.gle', 'g.page', 'g.co', 'linkedin.com', 'twitter.com', 'x.com', 'pinterest.com', 'threads.net',
               'linktr.ee', 'yelp.com', 'nextdoor.com', 'angi.com', 'angieslist.com', 'homeadvisor.com', 'thumbtack.com', 'bbb.org', 'yellowpages.com',
               'yp.com', 'superpages.com', 'houzz.com', 'porch.com', 'manta.com', 'mapquest.com', 'bark.com', 'networx.com', 'buildzoom.com',
               'alignable.com', 'wix.com', 'godaddy.com', 'squareup.com']
$$;
-- The site builders whose subdomains are each a business's own site (joes.wixsite.com): only the bare domain is shared.
create function private.site_builders() returns text[]
language sql immutable parallel safe set search_path = ''
as $$
  select array['wixsite.com', 'godaddysites.com', 'business.site', 'square.site', 'myshopify.com', 'github.io', 'weebly.com', 'wordpress.com',
               'blogspot.com', 'webflow.io', 'carrd.co', 'squarespace.com']
$$;
-- True for a shared host's domain in any case, with or without a trailing dot or a leading www.; false for none.
create function private.outbound_shared_domain(p_domain text) returns boolean
language sql immutable parallel safe set search_path = ''
as $$
  select coalesce(x.v = any (private.site_builders())
                  or exists (select 1 from unnest(private.shared_hosts()) h where x.v = h or right(x.v, length(h) + 1) = '.' || h), false)
  from (select regexp_replace(rtrim(lower(btrim(p_domain)), '.'), '^www\.', '') as v) x
$$;

-- ---------------------------------------------------------------- m2: the current area by its key

-- The plan's current area: where its current_key is (outbound_run_plan_set writes it), else the number `current` (at most the number of
-- areas, which means used up). A key a person removed from the plan falls back to the number.
create function private.outbound_plan_current(p_plan jsonb) returns int
language sql immutable parallel safe set search_path = ''
as $$
  select coalesce((select (a.n - 1)::int from jsonb_array_elements(coalesce(p_plan -> 'areas', '[]')) with ordinality a (v, n)
                   where p_plan ? 'current_key' and a.v ->> 'key' = p_plan ->> 'current_key' order by a.n limit 1),
                  least(coalesce((p_plan ->> 'current')::int, 0), jsonb_array_length(coalesce(p_plan -> 'areas', '[]'))))
$$;

revoke execute on function private.shared_hosts(), private.site_builders(), private.outbound_shared_domain(text), private.outbound_plan_current(jsonb)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- M4: the seen ledger keeps no shared host

-- Seen within 12 months [A]: the client's seen ledger holds the business's domain, number, or name and postal code. New (fix round 2,
-- M4): never by a shared host's domain. Otherwise its newest body.
create or replace function private.outbound_place_seen(p_client_id bigint, p_domain text, p_phone text, p_name text, p_postal text) returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from public.outbound_seen s
                 where s.client_id = p_client_id and s.first_seen > now() - interval '12 months'
                   and ((s.key_kind = 'domain' and not private.outbound_shared_domain(p_domain) and s.key_hash = private.outbound_seen_hash('domain', p_domain))
                     or (s.key_kind = 'phone' and s.key_hash = private.outbound_seen_hash('phone', p_phone))
                     or (s.key_kind = 'name_postal' and s.key_hash = private.outbound_seen_hash('name_postal', p_name || '|' || coalesce(p_postal, '')))));
$$;

-- Writes the seen keys of these place records (domain, number, name and postal code). A key seen over 12 months ago starts again; a key
-- the pipeline wrote (offered, not_finished) takes the new reason; a person's skip reason is kept. New (fix round 2, M4): never a shared
-- host's domain. Otherwise its newest body.
create or replace function private.outbound_seen_put(p_client_id bigint, p_ids bigint[], p_lead_id bigint, p_reason text) returns void
language sql set search_path = ''
as $$
  insert into public.outbound_seen as s (client_id, key_kind, key_hash, lead_id, reason)
  select distinct on (k.kind, private.outbound_seen_hash(k.kind, k.value)) p_client_id, k.kind, private.outbound_seen_hash(k.kind, k.value), p_lead_id, p_reason
  from (select 'domain' as kind, p.domain as value from private.place_records p where p.id = any (p_ids)
        union all
        select 'phone', p.phone_e164 from private.place_records p where p.id = any (p_ids)
        union all
        select 'name_postal', p.name || '|' || coalesce(p.postal, '') from private.place_records p where p.id = any (p_ids)) k
  where k.value is not null and not (k.kind = 'domain' and private.outbound_shared_domain(k.value))
  on conflict (client_id, key_hash, key_kind) do update
    set reason = excluded.reason, lead_id = coalesce(excluded.lead_id, s.lead_id),
        first_seen = case when s.first_seen <= now() - interval '12 months' then now() else s.first_seen end,
        note = case when s.first_seen <= now() - interval '12 months' then null else s.note end
    where s.reason in ('offered', 'not_finished') or s.first_seen <= now() - interval '12 months';
$$;

revoke execute on function private.outbound_place_seen(bigint, text, text, text, text), private.outbound_seen_put(bigint, bigint[], bigint, text)
  from public, anon, authenticated, service_role;

-- A person's skip writes its keys' first_seen as now, so the business stays out for 12 months from the skip (the pipeline's offered row
-- kept the day it was found). New (fix round 2, M4): never a shared host's domain. Otherwise its newest body
-- (20261026144114_outbound_pipeline_fixes.sql).
create or replace function public.outbound_lead_decide(p_client_id bigint, p_lead_id bigint, p_decision text, p_reason text, p_note text, p_licence_board text,
                                            p_licence_number text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_lead public.outbound_leads;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_board text := nullif(btrim(coalesce(p_licence_board, '')), '');
  v_number text := nullif(btrim(coalesce(p_licence_number, '')), '');
  v_me uuid := (select auth.uid());
begin
  perform private.require_client_access(p_client_id);
  if p_decision = 'keep' then
    if (v_board is null) <> (v_number is null) or char_length(v_board) > 100 or v_number !~ '^[A-Za-z0-9-]{1,40}$' then
      raise exception 'Enter the board and the licence number.' using errcode = '22023';
    end if;
  elsif p_decision = 'skip' then
    if p_reason is null or p_reason not in ('not_our_kind', 'wrong_or_leadgen_site', 'address_looks_wrong', 'weak_finding', 'already_talking', 'other')
       or (p_reason = 'other' and v_note is null) or char_length(v_note) > 300 then
      raise exception 'Choose why, and say why for Other.' using errcode = '22023';
    end if;
  else
    raise exception 'keep or skip' using errcode = '22023';
  end if;

  select * into v_lead from public.outbound_leads l where l.client_id = p_client_id and l.id = p_lead_id for update;
  if not found then
    raise exception 'lead not found' using errcode = '42501';
  end if;
  if (p_decision = 'keep' and v_lead.state <> 'check') or (p_decision = 'skip' and v_lead.state not in ('check', 'kept', 'ready', 'approved')) then
    raise exception 'This lead was decided already.' using errcode = '55000';
  end if;

  update public.outbound_leads l set state = case p_decision when 'keep' then 'kept' else 'skipped' end, decided_by = v_me, decided_at = now()
  where l.id = v_lead.id;
  if v_board is not null then
    insert into public.lead_facts (client_id, lead_id, kind, value, source_kind, attribution, recorded_by)
    values (p_client_id, v_lead.id, 'licence', jsonb_build_object('label', 'Licence', 'board', v_board, 'number', v_number), 'person',
            'Checked by a person', v_me);
  end if;
  if p_decision = 'skip' then
    -- the business's keys: its company's domain, and the domain, number, and name and postal code of the open data it came from
    insert into public.outbound_seen (client_id, key_kind, key_hash, lead_id, reason, note)
    select distinct on (k.kind, private.outbound_seen_hash(k.kind, k.value)) p_client_id, k.kind, private.outbound_seen_hash(k.kind, k.value), v_lead.id,
           p_reason, case when p_reason = 'other' then v_note end
    from (select 'domain' as kind, c.domain as value from public.companies c where c.client_id = p_client_id and c.id = v_lead.company_id
          union all
          select 'domain', p.domain from private.place_records p where p.id = any (v_lead.place_record_ids)
          union all
          select 'phone', p.phone_e164 from private.place_records p where p.id = any (v_lead.place_record_ids)
          union all
          select 'name_postal', p.name || '|' || p.postal from private.place_records p where p.id = any (v_lead.place_record_ids)) k
    where k.value is not null and not (k.kind = 'domain' and private.outbound_shared_domain(k.value))
    on conflict (client_id, key_hash, key_kind) do update set lead_id = excluded.lead_id, reason = excluded.reason, note = excluded.note, first_seen = now();
  end if;
end;
$$;
revoke execute on function public.outbound_lead_decide(bigint, bigint, text, text, text, text, text) from public, anon;
grant execute on function public.outbound_lead_decide(bigint, bigint, text, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------- m2: the plan by its key

-- Not-yet-seen candidates per area of the plan from the current one on (OB018 first). New (fix round 2, m2): the current area by its key.
-- Otherwise its newest body.
create or replace function public.outbound_supply(p_client_id bigint, p_run_id bigint) returns table (area text, candidates bigint)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_run public.outbound_runs;
begin
  perform private.require_trifecta_account(p_client_id);
  select * into v_run from public.outbound_runs r where r.client_id = p_client_id and r.id = p_run_id and r.kind = 'prospecting';
  if not found then
    raise exception 'run not found' using errcode = '42501';
  end if;
  return query
    select a.v ->> 'key', (select count(*) from private.place_records p
                           where p.area = a.v ->> 'key' and p.category = any (v_run.trades)
                             and not private.outbound_place_seen(p_client_id, p.domain, p.phone_e164, p.name, p.postal))
    from jsonb_array_elements(v_run.coverage_plan -> 'areas') with ordinality a (v, n)
    where a.n - 1 >= private.outbound_plan_current(v_run.coverage_plan)
    order by a.n;
end;
$$;
revoke execute on function public.outbound_supply(bigint, bigint) from public, anon, authenticated;
grant execute on function public.outbound_supply(bigint, bigint) to service_role;

-- Sets the plan's current area to p_area_key's place in the plan as it is now, with current_key (new, fix round 2, m2: the readers find the
-- area by it), and its warning (null: unchanged), in one update of the row it locks, merged into the plan, so a person's edit of the areas
-- is kept. Null: the plan is used up (no current_key). A key no longer in the plan, which a person removed meanwhile: no move.
create or replace function public.outbound_run_plan_set(p_client_id bigint, p_run_id bigint, p_area_key text, p_warn boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_plan jsonb;
  v_index int;
begin
  perform private.require_trifecta_account(p_client_id);
  select r.coverage_plan into v_plan from public.outbound_runs r where r.client_id = p_client_id and r.id = p_run_id and r.kind = 'prospecting' for update;
  if not found then
    raise exception 'run not found' using errcode = '42501';
  end if;
  if p_area_key is null then
    v_plan := (v_plan - 'current_key') || jsonb_build_object('current', jsonb_array_length(coalesce(v_plan -> 'areas', '[]')));
  else
    select (a.n - 1)::int into v_index from jsonb_array_elements(coalesce(v_plan -> 'areas', '[]')) with ordinality a (v, n)
    where a.v ->> 'key' = p_area_key order by a.n limit 1;
    if v_index is not null then
      v_plan := v_plan || jsonb_build_object('current', v_index, 'current_key', p_area_key);
    end if;
  end if;
  if p_warn is not null then
    v_plan := v_plan || jsonb_build_object('warn', p_warn);
  end if;
  update public.outbound_runs r set coverage_plan = v_plan where r.client_id = p_client_id and r.id = p_run_id;
end;
$$;
revoke execute on function public.outbound_run_plan_set(bigint, bigint, text, boolean) from public, anon, authenticated;
grant execute on function public.outbound_run_plan_set(bigint, bigint, text, boolean) to service_role;

-- ---------------------------------------------------------------- N3, m2, M4: the candidates

-- The next p_limit (at most 200) candidates of the plan's current area (or of p_area, an area of the plan from the current one on, else
-- 22023) and the run's trades not yet seen, oldest first, each with the reason it is cleaned out (step 2), if any, and the licences of its
-- state and trade it may show (its number, or its name exactly; at most 10): closed (Overture's operating status), chain (a brand),
-- opted_out (the agency's audit opt-outs), blocked (the client's or the platform's blocks), client (one of the agency's live accounts has its
-- name) or in_crm (a company with its domain, a contact with its number or an address at its domain). OB017 when the area is in Texas while
-- Texas is off; nothing when the plan is used up.
-- New (fix round 2): the current area by its key (m2); after the next p_limit, their twins: the area's other unseen records with the same
-- number (its last 10 digits) or the same own domain, at most 200 (N3), so the pipeline dedupes a business with all its records; a shared
-- host's domain is never a twin's or a CRM match's key (M4).
-- ponytail: the CRM and name matches scan the account's companies and contacts per candidate; an index on the canonical forms if they
-- grow to tens of thousands.
create or replace function public.outbound_candidates(p_client_id bigint, p_run_id bigint, p_limit int, p_area text default null)
returns table (id bigint, source_id text, release text, area text, name text, category text, address text, city text, state text, postal text,
               phone_e164 text, website text, domain text, brand text, operating_status text, licence_lines text[], drop_reason text, licences jsonb)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_run public.outbound_runs;
  v_area jsonb;
  v_current int;
  v_agency bigint := (select c.agency_id from public.clients c where c.id = p_client_id);
  v_texas boolean := coalesce((select (m.state_settings ->> 'texas_prospecting')::boolean from public.messaging_settings m where m.client_id = p_client_id), false);
begin
  perform private.require_trifecta_account(p_client_id);
  select * into v_run from public.outbound_runs r where r.client_id = p_client_id and r.id = p_run_id and r.kind = 'prospecting';
  if not found then
    raise exception 'run not found' using errcode = '42501';
  end if;
  v_current := private.outbound_plan_current(v_run.coverage_plan);
  if p_area is null then
    v_area := v_run.coverage_plan -> 'areas' -> v_current;
    if v_area is null then
      return;
    end if;
  else
    select a.v into v_area from jsonb_array_elements(v_run.coverage_plan -> 'areas') with ordinality a (v, n)
    where a.n - 1 >= v_current and a.v ->> 'key' = p_area order by a.n limit 1;
    if v_area is null then
      raise exception 'not an area of the plan from its current one on' using errcode = '22023';
    end if;
  end if;
  perform private.require_texas_allowed(p_client_id, jsonb_build_object('areas', jsonb_build_array(v_area)));
  return query
    with head as (
      select p.id, right(p.phone_e164, 10) as phone10,
             case when private.outbound_shared_domain(p.domain) or regexp_replace(private.email_canonical(p.domain), '^www\.', '') = any (private.free_mail_domains())
                  then null else regexp_replace(private.email_canonical(p.domain), '^www\.', '') end as host
      from private.place_records p
      where p.area = v_area ->> 'key' and p.category = any (v_run.trades) and (v_texas or p.state is distinct from 'TX')
        and not private.outbound_place_seen(p_client_id, p.domain, p.phone_e164, p.name, p.postal)
      order by p.id
      limit least(greatest(coalesce(p_limit, 0), 0), 200)
    ), twins as (
      select p.id
      from private.place_records p
      where p.area = v_area ->> 'key' and p.category = any (v_run.trades) and (v_texas or p.state is distinct from 'TX')
        and p.id not in (select h.id from head h)
        and ((p.phone_e164 is not null and right(p.phone_e164, 10) in (select h.phone10 from head h where h.phone10 is not null))
          or (p.domain is not null and regexp_replace(private.email_canonical(p.domain), '^www\.', '') in (select h.host from head h where h.host is not null)))
        and not private.outbound_place_seen(p_client_id, p.domain, p.phone_e164, p.name, p.postal)
      order by p.id
      limit 200
    )
    select p.id, p.source_id, p.release, p.area, p.name, p.category, p.address, p.city, p.state, p.postal, p.phone_e164, p.website, p.domain, p.brand,
           p.operating_status, p.licence_lines,
           case
             when p.operating_status is not null and p.operating_status <> 'open' then 'closed'
             when p.brand is not null then 'chain'
             when d.host is not null and exists (select 1 from public.business_audit_optouts o
                                                 where o.agency_id = v_agency and (d.host = o.domain or d.host like ('%.' || o.domain))) then 'opted_out'
             when private.outreach_blocked(p_client_id, null, p.domain, p.phone_e164) is not null then 'blocked'
             when exists (select 1 from public.clients o where o.agency_id = v_agency and o.id <> p_client_id and o.deleted_at is null
                          and private.business_name_key(o.name) = private.business_name_key(p.name)) then 'client'
             when exists (select 1 from public.companies co where co.client_id = p_client_id and d.host is not null and not private.outbound_shared_domain(d.host)
                          and regexp_replace(private.email_canonical(co.domain), '^www\.', '') = d.host)
               or exists (select 1 from public.contacts k where k.client_id = p_client_id
                          and ((p.phone_e164 is not null and right(regexp_replace(k.phone, '[^0-9]', '', 'g'), 10) = right(p.phone_e164, 10))
                            or (d.host is not null and not (d.host = any (private.free_mail_domains())) and not private.outbound_shared_domain(d.host)
                                and substring(private.email_canonical(k.email) from '@(.*)$') = d.host))) then 'in_crm'
           end,
           (select coalesce(jsonb_agg(jsonb_build_object('board', m.board, 'type', m.licence_type, 'number', m.licence_number, 'expires_on', m.expires_on,
                                                         'by', case when m.phone_e164 = p.phone_e164 then 'phone' else 'name' end) order by m.id), '[]')
            from (select l.id, l.board, l.licence_type, l.licence_number, l.expires_on, l.phone_e164 from private.licence_records l
                  where l.state = p.state and l.trade = p.category and (l.expires_on is null or l.expires_on >= current_date)
                    and ((p.phone_e164 is not null and l.phone_e164 = p.phone_e164)
                      or private.business_name_key(l.business_name) = private.business_name_key(p.name))
                  order by l.id limit 10) m)
    from private.place_records p
    cross join lateral (select regexp_replace(private.email_canonical(p.domain), '^www\.', '') as host) d
    where p.id in (select h.id from head h union all select t.id from twins t)
    order by p.id;
end;
$$;
revoke execute on function public.outbound_candidates(bigint, bigint, int, text) from public, anon, authenticated;
grant execute on function public.outbound_candidates(bigint, bigint, int, text) to service_role;
