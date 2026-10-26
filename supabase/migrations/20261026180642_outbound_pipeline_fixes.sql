-- Task R6a-5 fix round 1 (Ruling EN448; review task-r6a-5-review.md): the finding pipeline's database side, corrected.
--  * C1: business_audit_light_claim with no keys also puts back the site checks its claim holds (p_until: the claim's lock) that were not
--    saved: a read the deadline cut short is queued again as it was, for the worker, never saved as a verdict;
--  * m11: business_audit_light_start can start the checks held (p_hold_until), so the audit worker never takes them before the finder's claim;
--  * m1: outbound_leads_add adds nothing to a run that is not running (a pause that lands during a call);
--  * I3: outbound_leads_add keeps a phone-only lead (state skipped, by nobody, with its reason: refused_reader), waiting for Phone first;
--  * m12: outbound_candidates pulls a named later area of the plan (p_area), so a Texas area while Texas is off is skipped and the others go on;
--  * m4: outbound_lead_ready: a qualified lead's signals and its move to Ready in one step;
--  * m2: outbound_run_plan_set: the plan's current area (by its key) and warning, merged into the plan as it is now, in one update;
--  * m10: outbound_lead_decide starts a business's 12 months again at a person's skip;
--  * m6: find_counts has room for the counts of 50 areas, and the day's pull keeps its own columns (find_day, find_left).
-- Re-created from their newest bodies (grep of supabase/migrations/ at dispatch): business_audit_light_start (20261026035730_business_audit_light.sql);
-- business_audit_light_claim, outbound_leads_add, outbound_candidates (20261026180633_outbound_pipeline.sql); outbound_lead_decide
-- (20261025192817_outbound_core.sql). Grants restated.

-- ---------------------------------------------------------------- m6: the run's counts and the day's pull

alter table public.outbound_runs drop constraint outbound_runs_find_counts_check,
  add constraint outbound_runs_find_counts_check check (jsonb_typeof(find_counts) = 'object' and octet_length(find_counts::text) <= 100000),
  add column find_day date, -- the day whose pull was set
  add column find_left int not null default 0 check (find_left >= 0); -- candidates still to pull that day
update public.outbound_runs set find_day = (find_counts ->> 'day')::date, find_left = coalesce((find_counts ->> 'left')::int, 0)
where find_counts ? 'day';

-- ---------------------------------------------------------------- m11: a light audit's checks held for the finder

-- New: p_hold_until (at most ten minutes) holds the new audit's queued checks for the caller's claim. Otherwise its newest body.
drop function public.business_audit_light_start(bigint, bigint, text, text);
create function public.business_audit_light_start(p_client_id bigint, p_company_id bigint, p_url text, p_pack_key text, p_hold_until timestamptz default null)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  v_id := private.business_audit_start_impl(p_client_id, p_url, p_company_id, null, null, p_pack_key, null, null, false, 'light', null, false);
  if p_hold_until is not null then
    update public.business_audit_checks k set locked_until = least(p_hold_until, now() + interval '10 minutes')
    where k.client_id = p_client_id and k.audit_id = v_id and k.status = 'queued';
  end if;
  return v_id;
end;
$$;
revoke execute on function public.business_audit_light_start(bigint, bigint, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.business_audit_light_start(bigint, bigint, text, text, timestamptz) to service_role;

-- ---------------------------------------------------------------- C1: a cut read goes back to the worker

-- Review m9: claims the queued p_keys checks of a running light audit of this client now, for the pipeline to read through the finder's
-- own reader, until p_until (at least a minute, at most ten); the audit's other queued checks wait until then, so the audit worker never
-- reads the site at the same time. With no keys it lets those waiting checks go (the pipeline's read is done), and new (fix round 1, C1):
-- puts back as they were the checks this claim holds (p_until: the claim's lock) that were not saved, a read the deadline cut short, so the
-- worker reads them; a cut read is never a verdict. Nothing for a full audit, another client's, a client in Deleted or a demo agency.
create or replace function public.business_audit_light_claim(p_client_id bigint, p_audit_id bigint, p_keys text[], p_until timestamptz)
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
    update public.business_audit_checks k set status = 'queued', locked_until = null, attempts = greatest(k.attempts - 1, 0)
    where k.client_id = p_client_id and k.audit_id = p_audit_id and k.status = 'running' and k.locked_until = p_until;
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
revoke execute on function public.business_audit_light_claim(bigint, bigint, text[], timestamptz) from public, anon, authenticated;
grant execute on function public.business_audit_light_claim(bigint, bigint, text[], timestamptz) to service_role;

-- ---------------------------------------------------------------- m1, I3: adding a lead

-- Adds a lead (p_lead: name, domain, place_record_ids, source_refs, state check|finding|skipped, email, email_personal, reason, place_id,
-- facts: [{kind, value, source_kind, source_ref, attribution, personal}]) with the finder's company and its seen keys (offered). Null when the
-- business is seen already (another worker added it). A blocked address is not stored: the lead keeps the reason `blocked`.
-- New (fix round 1): null when the run is not running (m1: a pause lands during a call); state `skipped` with its reason is a phone-only lead,
-- decided by nobody (I3: a site that refuses our reader waits for Phone first).
create or replace function public.outbound_leads_add(p_client_id bigint, p_run_id bigint, p_lead jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids bigint[];
  v_name text := left(btrim(coalesce(p_lead ->> 'name', '')), 200);
  v_email text := private.email_canonical(p_lead ->> 'email');
  v_reason text := p_lead ->> 'reason';
  v_state text := coalesce(p_lead ->> 'state', '');
  v_running boolean;
  v_company bigint;
  v_lead bigint;
begin
  perform private.require_trifecta_account(p_client_id);
  select r.status = 'running' into v_running from public.outbound_runs r where r.client_id = p_client_id and r.id = p_run_id and r.kind = 'prospecting';
  if not found then
    raise exception 'run not found' using errcode = '42501';
  end if;
  if jsonb_typeof(p_lead -> 'place_record_ids') is distinct from 'array' or v_state not in ('check', 'finding', 'skipped') or v_name = ''
     or (v_state = 'skipped' and coalesce(v_reason, '') = '') then
    raise exception 'lead' using errcode = '22023';
  end if;
  v_ids := array(select jsonb_array_elements_text(p_lead -> 'place_record_ids')::bigint);
  if cardinality(v_ids) = 0 then
    raise exception 'lead' using errcode = '22023';
  end if;
  if not v_running then
    return null;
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
                                     email_personal, address_source, email_status, reason, expires_at, decided_at)
  values (p_client_id, p_run_id, coalesce(p_lead -> 'source_refs', '[]'), v_ids,
          -- Google's id, for the match only: one longer than the column allows is kept as none, never a failed lead (R6b-1 re-review)
          case when p_lead ->> 'place_id' ~ '^[A-Za-z0-9_-]{1,255}$' then p_lead ->> 'place_id' end,
          v_company, true, v_state, v_email, v_email is not null and coalesce((p_lead ->> 'email_personal')::boolean, false),
          case when v_email is not null then 'site' end, case when v_email is not null then 'mx_ok' else 'none' end, v_reason, now() + interval '90 days',
          case when v_state = 'skipped' then now() end)
  returning id into v_lead;
  insert into public.lead_facts (client_id, lead_id, kind, value, source_kind, source_ref, attribution, personal)
  select p_client_id, v_lead, f ->> 'kind', f -> 'value', f ->> 'source_kind', f ->> 'source_ref', f ->> 'attribution', coalesce((f ->> 'personal')::boolean, false)
  from jsonb_array_elements(coalesce(p_lead -> 'facts', '[]')) f;
  perform private.outbound_seen_put(p_client_id, v_ids, v_lead, 'offered');
  return v_lead;
end;
$$;
revoke execute on function public.outbound_leads_add(bigint, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.outbound_leads_add(bigint, bigint, jsonb) to service_role;

-- ---------------------------------------------------------------- m12: the candidates of a named area

-- The next p_limit (at most 200) candidates of the plan's current area (new: or of p_area, an area of the plan from the current one on, else
-- 22023) and the run's trades not yet seen, oldest first, each with the reason it is cleaned out (step 2), if any, and the licences of its
-- state and trade it may show (its number, or its name exactly; at most 10): closed (Overture's operating status), chain (a brand),
-- opted_out (the agency's audit opt-outs), blocked (the client's or the platform's blocks), client (one of the agency's live accounts has its
-- name) or in_crm (a company with its domain, a contact with its number or an address at its domain). OB017 when the area is in Texas while
-- Texas is off; nothing when the plan is used up.
-- ponytail: the CRM and name matches scan the account's companies and contacts per candidate; an index on the canonical forms if they
-- grow to tens of thousands.
drop function public.outbound_candidates(bigint, bigint, int);
create function public.outbound_candidates(p_client_id bigint, p_run_id bigint, p_limit int, p_area text default null)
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
  v_current := coalesce((v_run.coverage_plan ->> 'current')::int, 0);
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
revoke execute on function public.outbound_candidates(bigint, bigint, int, text) from public, anon, authenticated;
grant execute on function public.outbound_candidates(bigint, bigint, int, text) to service_role;

-- ---------------------------------------------------------------- m4: Ready with its signals

-- A qualified lead being checked (state finding) goes to Ready with its strength, its tier and its signals ([{kind, strength, finding_id}],
-- each through lead_signal_add's checks) in one step: true; a lead no longer being checked (a person skipped it, or another call moved it):
-- false, and nothing is written.
create function public.outbound_lead_ready(p_client_id bigint, p_lead_id bigint, p_strength smallint, p_tier text, p_signals jsonb) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_lead public.outbound_leads;
  v_signal jsonb;
begin
  perform private.require_trifecta_account(p_client_id);
  select * into v_lead from public.outbound_leads l where l.client_id = p_client_id and l.id = p_lead_id for update;
  if not found then
    raise exception 'lead not found' using errcode = '42501';
  end if;
  if v_lead.state <> 'finding' then
    return false;
  end if;
  if jsonb_typeof(coalesce(p_signals, '[]')) <> 'array' then
    raise exception 'signals' using errcode = '22023';
  end if;
  for v_signal in select s from jsonb_array_elements(coalesce(p_signals, '[]')) s loop
    perform public.lead_signal_add(p_client_id, p_lead_id, v_signal ->> 'kind', (v_signal ->> 'strength')::smallint, (v_signal ->> 'finding_id')::bigint);
  end loop;
  update public.outbound_leads l set state = 'ready', strength = p_strength, tier = p_tier, verdict = 'fits' where l.id = v_lead.id;
  return true;
end;
$$;
revoke execute on function public.outbound_lead_ready(bigint, bigint, smallint, text, jsonb) from public, anon, authenticated;
grant execute on function public.outbound_lead_ready(bigint, bigint, smallint, text, jsonb) to service_role;

-- ---------------------------------------------------------------- m2: the plan's current area by its key

-- Sets the plan's current area to p_area_key's place in the plan as it is now (null: the plan is used up; a key no longer in the plan, which a
-- person removed meanwhile: no move) and its warning (null: unchanged), in one update merged into the plan, so a person's edit of the areas
-- that lands meanwhile is kept and an index it moved is never written.
create function public.outbound_run_plan_set(p_client_id bigint, p_run_id bigint, p_area_key text, p_warn boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_trifecta_account(p_client_id);
  update public.outbound_runs r
  set coverage_plan = r.coverage_plan
        || jsonb_build_object('current', case
             when p_area_key is null then jsonb_array_length(coalesce(r.coverage_plan -> 'areas', '[]'))
             else coalesce((select a.n - 1 from jsonb_array_elements(coalesce(r.coverage_plan -> 'areas', '[]')) with ordinality a (v, n)
                            where a.v ->> 'key' = p_area_key order by a.n limit 1),
                           (r.coverage_plan ->> 'current')::int, 0) end)
        || case when p_warn is null then '{}'::jsonb else jsonb_build_object('warn', p_warn) end
  where r.client_id = p_client_id and r.id = p_run_id and r.kind = 'prospecting';
  if not found then
    raise exception 'run not found' using errcode = '42501';
  end if;
end;
$$;
revoke execute on function public.outbound_run_plan_set(bigint, bigint, text, boolean) from public, anon, authenticated;
grant execute on function public.outbound_run_plan_set(bigint, bigint, text, boolean) to service_role;

-- ---------------------------------------------------------------- m10: a person's skip starts the 12 months

-- New (fix round 1, m10): a person's skip writes its keys' first_seen as now, so the business stays out for 12 months from the skip (the
-- pipeline's offered row kept the day it was found). Otherwise its newest body (20261025192817_outbound_core.sql).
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
    where k.value is not null
    on conflict (client_id, key_hash, key_kind) do update set lead_id = excluded.lead_id, reason = excluded.reason, note = excluded.note, first_seen = now();
  end if;
end;
$$;
revoke execute on function public.outbound_lead_decide(bigint, bigint, text, text, text, text, text) from public, anon;
grant execute on function public.outbound_lead_decide(bigint, bigint, text, text, text, text, text) to authenticated;
