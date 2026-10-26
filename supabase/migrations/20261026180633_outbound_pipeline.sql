-- Task R6a-5 (lead engine spec rev 8 "What runs, every weekday" steps 1-9 and 11-12, the yield gates, "Retention and clean-up"; Rulings
-- EN414, EN415, EN416; EN428 C2, C22, C26): the daily finding pipeline's database side. src/lib/outreach/pipeline.ts (findDay) does the
-- steps; these are its service-role entry points, each called through scopedDb for Trifecta's own account:
--  * outbound_run_lease: one worker per run at a time (the cron and a kick never both work a run);
--  * outbound_find_runs: the running prospecting runs of Trifecta's own account (never a client in Deleted, EN100, or a demo agency);
--  * outbound_supply and outbound_candidates: the plan's areas' candidates not yet seen (the seen ledger, 12 months [A]), and the next ones of
--    the current area with what cleans them out (closed, a chain, an audit opt-out, blocked, a current client, already in the CRM) and the
--    licences that may confirm them. Texas candidates are never pulled while Texas is off; a Texas area raises OB017 (EN416);
--  * outbound_leads_add: the finder's company, the lead, its facts and its seen keys in one step, under a per-client lock, so two workers
--    never add the same business (Review Focus 5); a blocked address is never stored;
--  * outbound_seen_add: a candidate or lead that did not make it stays seen (not_finished), so it is not checked again every day;
--  * lead_signal_add: the one writer of a lead's signals (the finding must be of the lead's company);
--  * outbound_run_notice: the owners' alerts (the yield gate, an area used up, the plan used up), once per event;
--  * business_audit_light_claim (review m9): the pipeline reads a light audit's site through the finder's own reader, so the one-second gap
--    per site holds across both; the audit's other checks wait meanwhile, so the audit worker never reads the site beside it;
--  * outbound_expire (job expire, 03:15 UTC): leads never contacted, 90 days [A] after they were found, with their facts and signals, and the
--    finder's company and its light audit unless anything else points at the company. Blocks are never deleted.
-- outbound_runs gains the yield gate, the day's and each area's counts ("Didn't make it" by reason) and the lease; outbound_leads gains the
-- state `finding` (being checked: a light audit runs); the seen ledger gains the reason `offered` (the business became a lead).
-- Called, not re-created (newest bodies at dispatch): private.require_trifecta_account, is_trifecta_account, require_texas_allowed,
-- outbound_seen_hash, outreach_blocked, email_canonical, free_mail_domains (20261025192817_outbound_core.sql), public.notification_add
-- (20261013094433_team_alerts_fixes.sql). No function is re-created.

-- ---------------------------------------------------------------- columns

alter table public.outbound_runs
  add column yield_gate text not null default 'ok' check (yield_gate in ('ok', 'low_yield', 'low_address')),
  -- {day, left, today: {pulled, finished, didnt: {reason: n}}, skipped, areas: {key: {candidates, qualified, addressed, finished, didnt}}}
  add column find_counts jsonb not null default '{}' check (jsonb_typeof(find_counts) = 'object' and octet_length(find_counts::text) <= 20000),
  add column find_lease uuid,
  add column find_lease_until timestamptz;

-- finding: the finder confirmed the site and started its light audit; the lead is qualified when the audit is done
alter table public.outbound_leads drop constraint outbound_leads_state_check,
  add constraint outbound_leads_state_check check (state in ('check', 'kept', 'finding', 'ready', 'approved', 'skipped', 'contacted', 'done'));
create index outbound_leads_expires_idx on public.outbound_leads (expires_at) where state not in ('contacted', 'done');

-- offered: the business became a lead (any state); not_finished: the pipeline dropped it; the rest a person's skip reasons
alter table public.outbound_seen drop constraint outbound_seen_reason_check,
  add constraint outbound_seen_reason_check check (reason in ('offered', 'not_finished', 'not_our_kind', 'wrong_or_leadgen_site', 'address_looks_wrong',
                                                              'weak_finding', 'already_talking', 'other'));

-- ---------------------------------------------------------------- private helpers

-- A business name for an exact match (the licence files, a client's name): upper case, & as AND, letters and digits only, a trailing LLC,
-- INC, CO, CORP, COMPANY, LTD, LLP, PA or PLLC dropped (R6a-2's live check). Null when nothing is left.
create function private.business_name_key(p_name text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select nullif(replace(regexp_replace(btrim(regexp_replace(upper(replace(p_name, '&', ' AND ')), '[^A-Z0-9]+', ' ', 'g')),
                                       '( (LLC|INC|CO|CORP|COMPANY|LTD|LLP|PA|PLLC))+$', ''), ' ', ''), '');
$$;
-- the candidates' licence match by name (outbound_candidates), per state and trade
create index licence_records_name_key_idx on private.licence_records (state, trade, private.business_name_key(business_name));

-- Seen within 12 months [A]: the client's seen ledger holds the business's domain, number, or name and postal code.
create function private.outbound_place_seen(p_client_id bigint, p_domain text, p_phone text, p_name text, p_postal text) returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from public.outbound_seen s
                 where s.client_id = p_client_id and s.first_seen > now() - interval '12 months'
                   and ((s.key_kind = 'domain' and s.key_hash = private.outbound_seen_hash('domain', p_domain))
                     or (s.key_kind = 'phone' and s.key_hash = private.outbound_seen_hash('phone', p_phone))
                     or (s.key_kind = 'name_postal' and s.key_hash = private.outbound_seen_hash('name_postal', p_name || '|' || coalesce(p_postal, '')))));
$$;

-- Writes the seen keys of these place records (domain, number, name and postal code). A key seen over 12 months ago starts again; a key
-- the pipeline wrote (offered, not_finished) takes the new reason; a person's skip reason is kept.
create function private.outbound_seen_put(p_client_id bigint, p_ids bigint[], p_lead_id bigint, p_reason text) returns void
language sql set search_path = ''
as $$
  insert into public.outbound_seen as s (client_id, key_kind, key_hash, lead_id, reason)
  select distinct on (k.kind, private.outbound_seen_hash(k.kind, k.value)) p_client_id, k.kind, private.outbound_seen_hash(k.kind, k.value), p_lead_id, p_reason
  from (select 'domain' as kind, p.domain as value from private.place_records p where p.id = any (p_ids)
        union all
        select 'phone', p.phone_e164 from private.place_records p where p.id = any (p_ids)
        union all
        select 'name_postal', p.name || '|' || coalesce(p.postal, '') from private.place_records p where p.id = any (p_ids)) k
  where k.value is not null
  on conflict (client_id, key_hash, key_kind) do update
    set reason = excluded.reason, lead_id = coalesce(excluded.lead_id, s.lead_id),
        first_seen = case when s.first_seen <= now() - interval '12 months' then now() else s.first_seen end,
        note = case when s.first_seen <= now() - interval '12 months' then null else s.note end
    where s.reason in ('offered', 'not_finished') or s.first_seen <= now() - interval '12 months';
$$;

-- Removes a lead (its facts and signals go with it; its seen keys stay, unlinked). The finder's company goes too, with its light audits,
-- unless anything else points at it: a contact, a deal, a full audit or another lead.
create function private.outbound_lead_remove(p_client_id bigint, p_lead_id bigint) returns void
language plpgsql set search_path = ''
as $$
declare
  v_company bigint;
  v_finder boolean;
begin
  delete from public.outbound_leads l where l.client_id = p_client_id and l.id = p_lead_id
  returning l.company_id, l.company_created_by_finder into v_company, v_finder;
  if v_finder and v_company is not null
     and not exists (select 1 from public.contacts k where k.client_id = p_client_id and k.company_id = v_company)
     and not exists (select 1 from public.opportunities o where o.client_id = p_client_id and o.company_id = v_company)
     and not exists (select 1 from public.business_audits a where a.client_id = p_client_id and a.company_id = v_company and a.mode = 'full')
     and not exists (select 1 from public.outbound_leads l where l.client_id = p_client_id and l.company_id = v_company) then
    delete from public.companies c where c.client_id = p_client_id and c.id = v_company;
  end if;
end;
$$;

revoke execute on function private.business_name_key(text), private.outbound_place_seen(bigint, text, text, text, text),
  private.outbound_seen_put(bigint, bigint[], bigint, text), private.outbound_lead_remove(bigint, bigint)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the service role's entry points

-- Takes (p_seconds > 0, at most 600) or lets go (0) of a run's lease for p_token. Taken when free, run out or already this token's: the
-- account's time zone; else null.
create function public.outbound_run_lease(p_client_id bigint, p_run_id bigint, p_token uuid, p_seconds int) returns text
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(p_seconds, 0) <= 0 then
    update public.outbound_runs r set find_lease = null, find_lease_until = null
    where r.client_id = p_client_id and r.id = p_run_id and r.find_lease = p_token;
    return null;
  end if;
  update public.outbound_runs r set find_lease = p_token, find_lease_until = now() + make_interval(secs => least(p_seconds, 600))
  where r.client_id = p_client_id and r.id = p_run_id and (r.find_lease is null or r.find_lease = p_token or r.find_lease_until < now());
  if not found then
    return null;
  end if;
  return (select coalesce(nullif(c.timezone, ''), 'UTC') from public.clients c where c.id = p_client_id);
end;
$$;

-- The runs the find job works: running prospecting runs of Trifecta's own account; never a client in Deleted or a demo agency.
create function public.outbound_find_runs() returns table (client_id bigint, run_id bigint)
language sql stable security definer set search_path = ''
as $$
  select r.client_id, r.id from public.outbound_runs r
  join public.clients c on c.id = r.client_id join public.agencies g on g.id = c.agency_id
  where r.kind = 'prospecting' and r.status = 'running' and c.deleted_at is null and not g.is_demo and private.is_trifecta_account(r.client_id)
  order by r.id;
$$;

-- The candidates not yet seen in each area of the plan, from the current one on. A Texas area counts its rows while Texas is off: it is
-- skipped (OB017), not used up, so the plan never moves past it for that.
create function public.outbound_supply(p_client_id bigint, p_run_id bigint) returns table (area text, candidates bigint)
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
    where a.n - 1 >= coalesce((v_run.coverage_plan ->> 'current')::int, 0)
    order by a.n;
end;
$$;

-- The next p_limit (at most 200) candidates of the plan's current area and the run's trades not yet seen, oldest first, each with the reason
-- it is cleaned out (step 2), if any, and the licences of its state and trade it may show (its number, or its name exactly; at most 10):
-- closed (Overture's operating status), chain (a brand), opted_out (the agency's audit opt-outs), blocked (the client's or the platform's
-- blocks), client (one of the agency's live accounts has its name) or in_crm (a company with its domain, a contact with its number or an
-- address at its domain). OB017 when the current area is in Texas while Texas is off; nothing when the plan is used up.
-- ponytail: the CRM and name matches scan the account's companies and contacts per candidate; an index on the canonical forms if they
-- grow to tens of thousands.
create function public.outbound_candidates(p_client_id bigint, p_run_id bigint, p_limit int)
returns table (id bigint, source_id text, release text, area text, name text, category text, address text, city text, state text, postal text,
               phone_e164 text, website text, domain text, brand text, operating_status text, licence_lines text[], drop_reason text, licences jsonb)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_run public.outbound_runs;
  v_area jsonb;
  v_agency bigint := (select c.agency_id from public.clients c where c.id = p_client_id);
  v_texas boolean := coalesce((select (m.state_settings ->> 'texas_prospecting')::boolean from public.messaging_settings m where m.client_id = p_client_id), false);
begin
  perform private.require_trifecta_account(p_client_id);
  select * into v_run from public.outbound_runs r where r.client_id = p_client_id and r.id = p_run_id and r.kind = 'prospecting';
  if not found then
    raise exception 'run not found' using errcode = '42501';
  end if;
  v_area := v_run.coverage_plan -> 'areas' -> coalesce((v_run.coverage_plan ->> 'current')::int, 0);
  if v_area is null then
    return;
  end if;
  perform private.require_texas_allowed(p_client_id, jsonb_build_object('areas', jsonb_build_array(v_area)));
  return query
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
             when exists (select 1 from public.companies co where co.client_id = p_client_id and d.host is not null
                          and regexp_replace(private.email_canonical(co.domain), '^www\.', '') = d.host)
               or exists (select 1 from public.contacts k where k.client_id = p_client_id
                          and ((p.phone_e164 is not null and right(regexp_replace(k.phone, '[^0-9]', '', 'g'), 10) = right(p.phone_e164, 10))
                            or (d.host is not null and not (d.host = any (private.free_mail_domains()))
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
    where p.area = v_area ->> 'key' and p.category = any (v_run.trades) and (v_texas or p.state is distinct from 'TX')
      and not private.outbound_place_seen(p_client_id, p.domain, p.phone_e164, p.name, p.postal)
    order by p.id
    limit least(greatest(coalesce(p_limit, 0), 0), 200);
end;
$$;

-- These candidates (or this lead's place records) did not make it: their keys stay seen (not_finished) for 12 months [A].
create function public.outbound_seen_add(p_client_id bigint, p_place_record_ids bigint[], p_lead_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_trifecta_account(p_client_id);
  if p_lead_id is not null and not exists (select 1 from public.outbound_leads l where l.client_id = p_client_id and l.id = p_lead_id) then
    raise exception 'lead not found' using errcode = '42501';
  end if;
  perform private.outbound_seen_put(p_client_id, coalesce(p_place_record_ids, '{}'), p_lead_id, 'not_finished');
end;
$$;

-- Adds a lead (p_lead: name, domain, place_record_ids, source_refs, state check|finding, email, email_personal, reason, place_id, facts:
-- [{kind, value, source_kind, source_ref, attribution, personal}]) with the finder's company and its seen keys (offered). Null when the
-- business is seen already (another worker added it). A blocked address is not stored: the lead keeps the reason `blocked`.
create function public.outbound_leads_add(p_client_id bigint, p_run_id bigint, p_lead jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids bigint[];
  v_name text := left(btrim(coalesce(p_lead ->> 'name', '')), 200);
  v_email text := private.email_canonical(p_lead ->> 'email');
  v_reason text := p_lead ->> 'reason';
  v_company bigint;
  v_lead bigint;
begin
  perform private.require_trifecta_account(p_client_id);
  if not exists (select 1 from public.outbound_runs r where r.client_id = p_client_id and r.id = p_run_id and r.kind = 'prospecting') then
    raise exception 'run not found' using errcode = '42501';
  end if;
  if jsonb_typeof(p_lead -> 'place_record_ids') is distinct from 'array' or coalesce(p_lead ->> 'state', '') not in ('check', 'finding') or v_name = '' then
    raise exception 'lead' using errcode = '22023';
  end if;
  v_ids := array(select jsonb_array_elements_text(p_lead -> 'place_record_ids')::bigint);
  if cardinality(v_ids) = 0 then
    raise exception 'lead' using errcode = '22023';
  end if;
  -- one business at a time per client, so the seen check below and the writes after it are one step
  perform pg_advisory_xact_lock(hashtextextended('outbound_leads_add:' || p_client_id, 0));
  if exists (select 1 from private.place_records p
             where p.id = any (v_ids) and private.outbound_place_seen(p_client_id, p.domain, p.phone_e164, p.name, p.postal)) then
    return null;
  end if;
  if v_email is not null and private.outreach_blocked(p_client_id, v_email, null, null) is not null then
    v_email := null;
    v_reason := 'blocked';
  end if;
  insert into public.companies (client_id, name, domain) values (p_client_id, v_name, nullif(btrim(coalesce(p_lead ->> 'domain', '')), ''))
  returning id into v_company;
  insert into public.outbound_leads (client_id, run_id, source_refs, place_record_ids, place_id, company_id, company_created_by_finder, state, email,
                                     email_personal, address_source, email_status, reason, expires_at)
  values (p_client_id, p_run_id, coalesce(p_lead -> 'source_refs', '[]'), v_ids,
          -- Google's id, for the match only: one longer than the column allows is kept as none, never a failed lead (R6b-1 re-review)
          case when p_lead ->> 'place_id' ~ '^[A-Za-z0-9_-]{1,255}$' then p_lead ->> 'place_id' end,
          v_company, true, p_lead ->> 'state', v_email, v_email is not null and coalesce((p_lead ->> 'email_personal')::boolean, false),
          case when v_email is not null then 'site' end, case when v_email is not null then 'mx_ok' else 'none' end, v_reason, now() + interval '90 days')
  returning id into v_lead;
  insert into public.lead_facts (client_id, lead_id, kind, value, source_kind, source_ref, attribution, personal)
  select p_client_id, v_lead, f ->> 'kind', f -> 'value', f ->> 'source_kind', f ->> 'source_ref', f ->> 'attribution', coalesce((f ->> 'personal')::boolean, false)
  from jsonb_array_elements(coalesce(p_lead -> 'facts', '[]')) f;
  perform private.outbound_seen_put(p_client_id, v_ids, v_lead, 'offered');
  return v_lead;
end;
$$;

-- A lead's signal: the evidence behind its tier. A finding must be one of the lead's company's.
create function public.lead_signal_add(p_client_id bigint, p_lead_id bigint, p_kind text, p_strength smallint, p_finding_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_company bigint;
  v_id bigint;
begin
  select l.company_id into v_company from public.outbound_leads l where l.client_id = p_client_id and l.id = p_lead_id;
  if not found then
    raise exception 'lead not found' using errcode = '42501';
  end if;
  if p_finding_id is not null and not exists (select 1 from public.business_audit_findings f
                                              where f.client_id = p_client_id and f.id = p_finding_id and f.company_id = v_company) then
    raise exception 'not a finding of this lead''s business' using errcode = '22023';
  end if;
  insert into public.lead_signals (client_id, lead_id, kind, strength, finding_id) values (p_client_id, p_lead_id, p_kind, p_strength, p_finding_id)
  returning id into v_id;
  return v_id;
end;
$$;

-- Tells each owner of the agency once per event (p_key: the day for a gate, the area for a move): low_yield or low_address (free sources
-- are running low), area_moved (the run moved on to its next area by itself), plan_used_up.
create function public.outbound_run_notice(p_client_id bigint, p_run_id bigint, p_kind text, p_key text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_run public.outbound_runs;
  v_text text;
  r record;
begin
  select * into v_run from public.outbound_runs o where o.client_id = p_client_id and o.id = p_run_id;
  if not found then
    raise exception 'run not found' using errcode = '42501';
  end if;
  v_text := case p_kind
    when 'low_yield' then format('Free sources are running low for the run %s: few new businesses make it. Add areas or trades, or turn on paid contact data.', v_run.name)
    when 'low_address' then format('Free sources are running low for the run %s: few businesses publish an email address. Add areas or trades, or turn on paid contact data.', v_run.name)
    when 'area_moved' then format('The run %s used up its area and moved on to %s by itself.', v_run.name,
                                  v_run.coverage_plan -> 'areas' -> coalesce((v_run.coverage_plan ->> 'current')::int, 0) ->> 'name')
    when 'plan_used_up' then format('The run %s has used up every area in its plan. Add areas or trades to this run.', v_run.name)
  end;
  if v_text is null or coalesce(p_key, '') = '' then
    raise exception 'notice' using errcode = '22023';
  end if;
  for r in select m.user_id from public.agency_members m join public.clients c on c.agency_id = m.agency_id where c.id = p_client_id and m.role = 'owner' loop
    perform public.notification_add(p_client_id, r.user_id, v_text, format('/clients/%s/prospecting/runs/%s', p_client_id, p_run_id),
                                    format('outbound:%s:%s:%s:%s', p_run_id, p_kind, p_key, r.user_id));
  end loop;
end;
$$;

-- Review m9: claims the queued p_keys checks of a running light audit of this client now, for the pipeline to read through the finder's
-- own reader, until p_until (at least a minute, at most ten); the audit's other queued checks wait until then, so the audit worker never
-- reads the site at the same time. With no keys it lets those waiting checks go (the pipeline's read is done). Nothing for a full audit,
-- another client's, a client in Deleted or a demo agency.
create function public.business_audit_light_claim(p_client_id bigint, p_audit_id bigint, p_keys text[], p_until timestamptz)
returns table (id bigint, client_id bigint, audit_id bigint, check_key text, locked_until timestamptz, url text, pack_key text)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_until timestamptz := least(greatest(p_until, now() + interval '1 minute'), now() + interval '10 minutes');
begin
  if not exists (select 1 from public.business_audits a join public.clients c on c.id = a.client_id join public.agencies g on g.id = c.agency_id
                 where a.id = p_audit_id and a.client_id = p_client_id and a.mode = 'light' and a.status = 'running' and c.deleted_at is null and not g.is_demo) then
    return;
  end if;
  if cardinality(coalesce(p_keys, '{}')) = 0 then
    update public.business_audit_checks k set locked_until = null
    where k.client_id = p_client_id and k.audit_id = p_audit_id and k.status = 'queued';
    return;
  end if;
  update public.business_audit_checks k set locked_until = v_until
  where k.client_id = p_client_id and k.audit_id = p_audit_id and k.status = 'queued' and not (k.check_key = any (coalesce(p_keys, '{}')));
  return query
    update public.business_audit_checks k set status = 'running', locked_until = v_until, attempts = k.attempts + 1
    from public.business_audits a
    where k.client_id = p_client_id and k.audit_id = p_audit_id and k.status = 'queued' and k.check_key = any (coalesce(p_keys, '{}')) and a.id = k.audit_id
    returning k.id, k.client_id, k.audit_id, k.check_key, k.locked_until, a.url, a.pack_key;
end;
$$;

-- Job expire: leads never contacted whose 90 days [A] are over (at most 1,000 a run; the next day takes the rest). How many went.
create function public.outbound_expire() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_count int := 0;
begin
  for r in select l.client_id, l.id from public.outbound_leads l
           where l.expires_at < now() and l.state not in ('contacted', 'done') order by l.expires_at, l.id limit 1000 loop
    perform private.outbound_lead_remove(r.client_id, r.id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke execute on function public.outbound_run_lease(bigint, bigint, uuid, int), public.outbound_find_runs(), public.outbound_supply(bigint, bigint),
  public.outbound_candidates(bigint, bigint, int), public.outbound_seen_add(bigint, bigint[], bigint), public.outbound_leads_add(bigint, bigint, jsonb),
  public.lead_signal_add(bigint, bigint, text, smallint, bigint), public.outbound_run_notice(bigint, bigint, text, text),
  public.business_audit_light_claim(bigint, bigint, text[], timestamptz), public.outbound_expire()
  from public, anon, authenticated;
grant execute on function public.outbound_run_lease(bigint, bigint, uuid, int), public.outbound_find_runs(), public.outbound_supply(bigint, bigint),
  public.outbound_candidates(bigint, bigint, int), public.outbound_seen_add(bigint, bigint[], bigint), public.outbound_leads_add(bigint, bigint, jsonb),
  public.lead_signal_add(bigint, bigint, text, smallint, bigint), public.outbound_run_notice(bigint, bigint, text, text),
  public.business_audit_light_claim(bigint, bigint, text[], timestamptz), public.outbound_expire()
  to service_role;
