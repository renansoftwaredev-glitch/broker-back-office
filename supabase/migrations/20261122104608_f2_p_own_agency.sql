-- Task F2-P (Ruling EN970; Renan: the CRM is "for me and my business", "were adding clients for funding/ai", "not using it as a place where
-- other people can run their business" yet). The limits built for outside businesses stay in the code and switch off ONLY for clients of
-- Trifecta's own agency: private.platform_settings.own_agency_id, never a demo agency (private.platform_agency_id), and nobody while it is
-- unset (Renan sets it himself, docs/go-live.md section 5). Not client_plans.internal (an outside owner could set it on their own client)
-- and not the agency's alert client. Every other client keeps today's behaviour exactly.
--  1. AI help on our funding client: AI replies (AR001), the receptionist and its knowledge (RC001) where a status-only pack was refused,
--     through private.ai_off. Credit repair keeps every limit, ours too.
--  2. Our funding client's Auto-pilot texts (message_begin hands the gate {"auto": body}) go as a person's own (EN968); its workflow's own
--     texts (engine_begin hands the gate {"workflow_text": body}) go to a contact with a deal; both through the offer check
--     (private.funding_offer_match), the content class, consent, STOP, quiet hours, the caps and the demo block. Gate 2a, re-created.
--  3. No AI add-on and no monthly cap on our own agency's clients (ai_step_facts, ai_status: cap_cents null); usage_take counts but never
--     stops them; the receptionist's minutes as for an internal account.
--  4. The month's results have the revenue, recovered and installment lines for our funding client (results_month; money readers only).
-- New: private.is_own_agency_client, private.own_funding_client, private.ai_off (definers only) and public.own_agency_client (the service
-- role's only: the app's server reads it, never the browser). Re-created from their newest bodies with only these changes (grants as
-- they are now): ai_step_facts, ai_status, usage_take, ai_replies_set, receptionist_live, receptionist_blocked, receptionist_knowledge_save,
-- receptionist_knowledge_refresh_claim, receptionist_gap_add, send_gate, message_begin, engine_begin, results_month; send_gate_preview gains
-- p_body (a test run of a workflow text meets the offer check as its run does).

-- ---------------------------------------------------------------- the switch

-- Whether the client's agency is Trifecta's own (private.platform_agency_id: own_agency_id, never a demo agency). False while it is unset,
-- for no client and for an unknown id (fail closed).
create function private.is_own_agency_client(p_client_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select coalesce((select c.agency_id = private.platform_agency_id() from public.clients c where c.id = p_client_id), false);
$$;
revoke execute on function private.is_own_agency_client(bigint) from public, anon, authenticated, service_role;
comment on function private.is_own_agency_client(bigint) is
  'Ruling EN970 (F2-P): the client is one of Trifecta''s own agency''s (private.platform_agency_id; never a demo agency, nobody while own_agency_id is unset).';

-- A funding client of Trifecta's own agency: the one status-only client the EN970 lifts reach (credit repair keeps its limits, ours too).
create function private.own_funding_client(p_client_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select coalesce((select c.pack_key = 'funding' from public.clients c where c.id = p_client_id), false) and private.is_own_agency_client(p_client_id);
$$;
revoke execute on function private.own_funding_client(bigint) from public, anon, authenticated, service_role;

-- No AI for a status-only client (private.status_only_sms), but a funding client of our own agency. The TypeScript twin is aiOff
-- (src/lib/automation/content.ts).
create function private.ai_off(p_client_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select private.status_only_sms(p_client_id) and not private.own_funding_client(p_client_id);
$$;
revoke execute on function private.ai_off(bigint) from public, anon, authenticated, service_role;

-- The server's read of the switch (src/lib/clients/own-agency.ts), the service role's only.
create function public.own_agency_client(p_client_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_own_agency_client(p_client_id);
$$;
revoke execute on function public.own_agency_client(bigint) from public, anon, authenticated, service_role;
grant execute on function public.own_agency_client(bigint) to service_role;

-- ---------------------------------------------------------------- re-created from their newest bodies

-- public.ai_step_facts: as in 20261015010906_ai_plan_tier.sql (its newest body), with the F2-P change only.
create or replace function public.ai_step_facts(p_client_id bigint) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'addon', s.v ->> 'ai_tier' is not null or b.ai_addon is not null or a.alert_client_id is not distinct from c.id or private.is_own_agency_client(c.id),
    'tier', coalesce(s.v ->> 'ai_tier', b.ai_addon),
    'plan_counts', s.v ->> 'ai_tier' is not null or coalesce((s.v ->> 'internal')::boolean, false),
    'hipaa', coalesce(p.definition -> 'compliance_flags', '[]'::jsonb) ? 'hipaa',
    'never', case when jsonb_typeof(p.definition #> '{extensions,ai_scripts,never}') = 'array' then p.definition #> '{extensions,ai_scripts,never}' else '[]'::jsonb end,
    'jobs', case when jsonb_typeof(p.definition #> '{extensions,ai_scripts,jobs}') = 'array' then p.definition #> '{extensions,ai_scripts,jobs}' else '[]'::jsonb end,
    'used_microcents', coalesce(u.cost_microcents, 0),
    -- Ruling EN970 (F2-P): no monthly cap on our own agency's clients (null); ai_usage_add and usage_take still count their use
    'cap_cents', case when private.is_own_agency_client(c.id) then null else coalesce(m.ai_monthly_cap_cents, 2000) end)
  from public.clients c
  join public.agencies a on a.id = c.agency_id
  cross join lateral (select private.client_setup(c.id) as v) s
  left join public.client_billing b on b.client_id = c.id
  left join public.packs p on p.key = c.pack_key and p.version = c.pack_version
  left join public.messaging_settings m on m.client_id = c.id
  left join public.ai_usage u on u.client_id = c.id and u.month = private.usage_month(c.id)
  where c.id = p_client_id;
$$;
revoke execute on function public.ai_step_facts(bigint) from public, anon, authenticated, service_role;
grant execute on function public.ai_step_facts(bigint) to service_role;

-- public.ai_status: as in 20261015010906_ai_plan_tier.sql (its newest body), with the F2-P change only.
create or replace function public.ai_status(p_client_id bigint) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v jsonb;
begin
  perform private.require_client_access(p_client_id);
  select jsonb_build_object(
      'addon', s.v ->> 'ai_tier' is not null or b.ai_addon is not null or a.alert_client_id is not distinct from c.id or private.is_own_agency_client(c.id),
      -- the agency's saved name for the tier, else the default's (offerSetup in src/lib/plans/setup.ts)
      'tier', case when private.is_client_admin(c.id)
                   then coalesce(nullif(btrim(o.addons -> 'ai' -> coalesce(s.v ->> 'ai_tier', b.ai_addon) ->> 'name'), ''),
                                 private.default_setup() -> 'ai' -> coalesce(s.v ->> 'ai_tier', b.ai_addon) ->> 'name') end,
      'used_microcents', coalesce(u.cost_microcents, 0),
      'cap_cents', case when private.is_own_agency_client(c.id) then null else coalesce(m.ai_monthly_cap_cents, 2000) end) -- Ruling EN970 (F2-P)
    into v
  from public.clients c
  join public.agencies a on a.id = c.agency_id
  cross join lateral (select private.client_setup(c.id) as v) s
  left join public.client_billing b on b.client_id = c.id
  left join public.agency_offer o on o.agency_id = c.agency_id
  left join public.messaging_settings m on m.client_id = c.id
  left join public.ai_usage u on u.client_id = c.id and u.month = private.usage_month(c.id)
  where c.id = p_client_id;
  return v;
end;
$$;
revoke execute on function public.ai_status(bigint) from public, anon, authenticated, service_role;
grant execute on function public.ai_status(bigint) to authenticated;

-- private.usage_take: as in 20261010220614_usage_counters.sql (its newest body), with the F2-P change only.
create or replace function private.usage_take(p_client_id bigint, p_metric text, p_qty int, p_always boolean) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_month date;
  v_used bigint;
  v_setup jsonb;
  v_cap jsonb;
  v_fits boolean;
begin
  if p_qty is null or p_qty not between 1 and 100000 then
    raise exception 'Choose a quantity from 1 to 100,000.' using errcode = '22023';
  end if;
  if p_metric is null or p_metric !~ '^[a-z][a-z0-9_]*$' then
    raise exception 'Choose a usage metric by its key.' using errcode = '22023';
  end if;
  v_month := private.usage_month(p_client_id);
  if v_month is null then
    raise exception 'client not found' using errcode = '42501';
  end if;

  insert into public.usage_counters (client_id, metric, month) values (p_client_id, p_metric, v_month) on conflict do nothing;
  select u.used into v_used from public.usage_counters u
  where u.client_id = p_client_id and u.metric = p_metric and u.month = v_month
  for update;
  if not found then
    raise exception 'client not found' using errcode = '42501'; -- the client was deleted while this call waited
  end if;

  v_setup := private.client_setup(p_client_id);
  v_cap := v_setup -> 'caps' -> p_metric;
  -- Ruling EN970 (F2-P): our own agency's clients have no cap either (counted all the same)
  if coalesce((v_setup ->> 'internal')::boolean, false) or private.is_own_agency_client(p_client_id) or jsonb_typeof(v_cap) = 'null' then
    v_fits := true;
  elsif jsonb_typeof(v_cap) = 'number' then
    v_fits := v_used + p_qty <= (v_cap #>> '{}')::numeric;
  else
    v_fits := false;
  end if;

  if v_fits or coalesce(p_always, false) then
    update public.usage_counters u set used = u.used + p_qty
    where u.client_id = p_client_id and u.metric = p_metric and u.month = v_month;
  end if;
  return case when v_fits then 'ok' else 'limit' end;
end;
$$;
revoke execute on function private.usage_take(bigint, text, int, boolean) from public, anon, authenticated, service_role;

-- public.ai_replies_set: as in 20261020000632_ai_replies.sql (its newest body), with the F2-P change only.
create or replace function public.ai_replies_set(p_client_id bigint, p_auto_pilot boolean, p_auto_suggest boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_facts jsonb;
  v_pack text;
  v_demo boolean;
  v_pilot boolean;
  v_suggest boolean;
begin
  perform private.require_client_admin(p_client_id);
  if p_auto_pilot is null or p_auto_suggest is null then
    raise exception 'both switches are required' using errcode = '22023';
  end if;
  select r.auto_pilot, r.auto_suggest into v_pilot, v_suggest from public.client_ai_replies r where r.client_id = p_client_id for update;
  if (p_auto_pilot and not coalesce(v_pilot, false)) or (p_auto_suggest and not coalesce(v_suggest, false)) then
    select c.pack_key, a.is_demo into v_pack, v_demo from public.clients c join public.agencies a on a.id = c.agency_id where c.id = p_client_id;
    v_facts := public.ai_step_facts(p_client_id);
    -- Ruling EN970 (F2-P): a funding client of our own agency may have AI replies (private.ai_off); credit repair and any other agency's never
    if private.ai_off(p_client_id) or v_demo or not coalesce((v_facts ->> 'addon')::boolean, false) or coalesce((v_facts ->> 'hipaa')::boolean, false) then
      raise exception 'AI replies are not available for this client' using errcode = 'AR001';
    end if;
  end if;
  if p_auto_pilot and not coalesce(v_pilot, false) and private.ai_unlock_count(p_client_id) < 20 then -- [A] EN339
    raise exception 'Auto-pilot unlocks after 20 suggested replies are sent' using errcode = 'AR002';
  end if;
  insert into public.client_ai_replies as r (client_id, auto_pilot, auto_suggest)
  values (p_client_id, p_auto_pilot, p_auto_suggest)
  on conflict (client_id) do update set auto_pilot = excluded.auto_pilot, auto_suggest = excluded.auto_suggest;
end;
$$;
revoke execute on function public.ai_replies_set(bigint, boolean, boolean) from public, anon, authenticated, service_role;
grant execute on function public.ai_replies_set(bigint, boolean, boolean) to authenticated;

-- private.receptionist_live: as in 20261104180214_receptionist_booking.sql (its newest body), with the F2-P change only.
create or replace function private.receptionist_live(p_client_id bigint, p_session uuid, p_gen int) returns public.receptionist_sessions
language plpgsql security definer set search_path = ''
as $$
declare
  s public.receptionist_sessions;
begin
  select * into s from public.receptionist_sessions x where x.id = p_session and x.client_id = p_client_id for update;
  if not found or s.kind <> 'live' or s.ended_at is not null or s.key_used_at is null or s.socket_gen is distinct from p_gen
     or exists (select 1 from public.clients x where x.id = p_client_id and x.deleted_at is not null) then
    raise exception 'This call has ended.' using errcode = 'RC023';
  end if;
  if private.ai_off(p_client_id) or private.pack_hipaa(p_client_id) then -- Ruling EN970 (F2-P)
    raise exception 'The receptionist isn''t available for this kind of business.' using errcode = 'RC001';
  end if;
  return s;
end;
$$;
revoke execute on function private.receptionist_live(bigint, uuid, int) from public, anon, authenticated, service_role;

-- private.receptionist_blocked: as in 20261101201147_receptionist_data.sql (its newest body), with the F2-P change only.
create or replace function private.receptionist_blocked(p_client_id bigint) returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_setup jsonb;
  v_facts jsonb;
  v_internal boolean;
  v_cap jsonb;
begin
  if private.ai_off(p_client_id) or private.pack_hipaa(p_client_id) then -- Ruling EN970 (F2-P)
    return 'RC001';
  end if;
  v_setup := private.client_setup(p_client_id);
  v_facts := public.ai_step_facts(p_client_id);
  if v_setup is null or not private.client_has_module(p_client_id, 'ai_agents') or not coalesce((v_facts ->> 'addon')::boolean, false) then
    return 'RC002';
  end if;
  v_internal := coalesce((v_setup ->> 'internal')::boolean, false) or private.is_own_agency_client(p_client_id); -- EN970: no minutes cap on ours
  v_cap := v_setup -> 'caps' -> 'ai_voice_minutes'; -- a JSON null is no limit; missing is 0 (usage_take's rules)
  if not v_internal and jsonb_typeof(v_cap) = 'null' then
    return 'RC018';
  end if;
  if (v_facts ->> 'used_microcents')::bigint >= (v_facts ->> 'cap_cents')::bigint * 1000000 then
    return 'RC006';
  end if;
  if not v_internal
     and coalesce((select u.used from public.usage_counters u
                   where u.client_id = p_client_id and u.metric = 'ai_voice_minutes' and u.month = private.usage_month(p_client_id)), 0)
         >= coalesce(case when jsonb_typeof(v_cap) = 'number' then (v_cap #>> '{}')::numeric end, 0) then
    return 'RC005';
  end if;
  return null;
end;
$$;
revoke execute on function private.receptionist_blocked(bigint) from public, anon, authenticated, service_role;

-- public.receptionist_knowledge_save: as in 20261102150845_receptionist_knowledge.sql (its newest body), with the F2-P change only.
create or replace function public.receptionist_knowledge_save(p_client_id bigint, p_id bigint, p_kind text, p_title text, p_question text, p_body text,
                                                   p_source_url text, p_refresh text, p_on boolean) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_admin boolean;
  v_row public.receptionist_knowledge;
  v_site text;
  v_id bigint;
  v_status text;
begin
  perform private.require_client_access(p_client_id);
  if private.ai_off(p_client_id) or private.pack_hipaa(p_client_id) then -- Ruling EN970 (F2-P)
    raise exception 'the receptionist is not for this kind of business' using errcode = 'RC001';
  end if;
  if p_kind is null or p_kind not in ('page', 'faq', 'note') then
    raise exception 'not a kind of entry' using errcode = '22023';
  end if;
  v_admin := private.is_client_admin(p_client_id);
  -- §15.2 [A]: staff add questions and notes, off until an owner or admin turns them on; everything else is owners' and admins'
  if not v_admin and (p_id is not null or p_kind = 'page') then
    raise exception 'owners and admins only' using errcode = 'RC014';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('receptionist_knowledge:' || p_client_id, 0));
  if p_id is not null then
    select * into v_row from public.receptionist_knowledge k where k.client_id = p_client_id and k.id = p_id for update;
    if not found or v_row.kind <> p_kind then
      raise exception 'entry not found' using errcode = 'P0002';
    end if;
    if p_kind = 'page' and v_row.source_url is distinct from p_source_url then
      raise exception 'a page keeps its address' using errcode = '22023';
    end if;
  end if;
  if p_kind = 'page' then
    v_site := private.receptionist_knowledge_site(p_source_url);
    if private.receptionist_knowledge_opted_out(p_client_id, v_site) then
      raise exception 'This site asked not to be read.' using errcode = 'BA002';
    end if;
    if v_site is null or private.outbound_shared_domain(v_site)
       or exists (select 1 from public.receptionist_knowledge k
                  where k.client_id = p_client_id and k.kind = 'page' and k.id is distinct from p_id
                    and private.receptionist_knowledge_site(k.source_url) is distinct from v_site) then
      raise exception 'only pages on the client''s own website' using errcode = 'RC011';
    end if;
    if p_id is null and (select count(*) from public.receptionist_knowledge k where k.client_id = p_client_id and k.kind = 'page') >= 20 then
      raise exception 'at most 20 pages' using errcode = 'RC010';
    end if;
  end if;
  if not private.receptionist_knowledge_fits(p_client_id, p_id,
                                             coalesce(char_length(p_title), 0) + coalesce(char_length(p_question), 0) + coalesce(char_length(p_body), 0)) then
    raise exception 'the knowledge base is full' using errcode = 'RC010';
  end if;
  v_status := case when v_admin and coalesce(p_on, true) then 'active' else 'off' end;
  if p_id is null then
    insert into public.receptionist_knowledge (client_id, kind, title, question, body, source_url, refresh, status, fetched_at, checked_at, created_by, updated_by)
    values (p_client_id, p_kind, p_title, p_question, p_body, p_source_url, p_refresh, v_status,
            case when p_kind = 'page' then now() end, case when p_kind = 'page' then now() end, auth.uid(), auth.uid())
    returning id into v_id;
    return v_id;
  end if;
  update public.receptionist_knowledge k set
    title = p_title, question = p_question, body = p_body, refresh = p_refresh, status = v_status,
    fetched_at = case when k.kind = 'page' then now() else k.fetched_at end,
    checked_at = case when k.kind = 'page' then now() else k.checked_at end,
    failure = null, failures = 0, updated_by = auth.uid()
  where k.client_id = p_client_id and k.id = p_id;
  return p_id;
end;
$$;
revoke execute on function public.receptionist_knowledge_save(bigint, bigint, text, text, text, text, text, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.receptionist_knowledge_save(bigint, bigint, text, text, text, text, text, text, boolean) to authenticated;

-- public.receptionist_knowledge_refresh_claim: as in 20261102150845_receptionist_knowledge.sql (its newest body), with the F2-P change only.
create or replace function public.receptionist_knowledge_refresh_claim(p_limit int)
returns table (id bigint, client_id bigint, source_url text, business text)
language sql security definer set search_path = ''
as $$
  with due as (
    select k.id
    from public.receptionist_knowledge k
    join public.clients c on c.id = k.client_id
    join public.agencies a on a.id = c.agency_id
    where k.kind = 'page' and k.refresh <> 'never' and k.status <> 'off'
      and (k.locked_until is null or k.locked_until < now())
      and c.deleted_at is null and not a.is_demo
      and not private.ai_off(k.client_id) and not private.pack_hipaa(k.client_id) -- Ruling EN970 (F2-P)
      and not private.receptionist_knowledge_opted_out(k.client_id, private.receptionist_knowledge_site(k.source_url))
      and coalesce(k.checked_at, k.fetched_at, k.created_at)
          + case when k.failure is not null then interval '1 day' when k.refresh = 'weekly' then interval '7 days' else interval '1 month' end <= now()
    order by coalesce(k.checked_at, k.fetched_at, k.created_at), k.id
    limit greatest(least(coalesce(p_limit, 0), 50), 0)
    for update of k skip locked
  )
  update public.receptionist_knowledge k set locked_until = now() + interval '3 minutes'
  from due, public.clients c
  where k.id = due.id and c.id = k.client_id
  returning k.id, k.client_id, k.source_url, c.name
$$;
revoke execute on function public.receptionist_knowledge_refresh_claim(int) from public, anon, authenticated, service_role;
grant execute on function public.receptionist_knowledge_refresh_claim(int) to service_role;

-- public.receptionist_gap_add: as in 20261103010415_receptionist_gaps.sql (its newest body), with the F2-P change only.
create or replace function public.receptionist_gap_add(p_client_id bigint, p_source text, p_question text, p_session uuid, p_gen int, p_message_id bigint)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_key bytea;
  v_id bigint;
  v_opened boolean;
begin
  if p_client_id is null or p_source is null or p_source not in ('voice', 'autopilot', 'chat')
     or (case when p_source = 'voice' then p_session is null or p_gen is null or p_message_id is not null
              else p_message_id is null or p_session is not null or p_gen is not null end) then
    raise exception 'a gap comes from a call''s session or from a text' using errcode = '22023';
  end if;
  if exists (select 1 from public.clients x where x.id = p_client_id and x.deleted_at is not null) then
    return null; -- EN100: nothing is written for a client in Deleted
  end if;
  if private.ai_off(p_client_id) or private.pack_hipaa(p_client_id) then -- Ruling EN970 (F2-P)
    raise exception 'the receptionist is not for this kind of business' using errcode = 'RC001';
  end if;
  if p_source = 'voice' then
    -- a live call's session of this client, claimed by a socket, written with that socket's generation (C288, NI1)
    perform 1 from public.receptionist_sessions s
    where s.id = p_session and s.client_id = p_client_id and s.kind = 'live' and s.key_used_at is not null and s.socket_gen = p_gen;
    if not found then
      raise exception 'This call has ended.' using errcode = 'RC023';
    end if;
  else
    perform 1 from public.messages m where m.id = p_message_id and m.client_id = p_client_id and m.direction = 'in';
    if not found then
      raise exception 'not a text this client received' using errcode = '22023';
    end if;
  end if;
  v_key := private.receptionist_gap_key(p_question);
  if v_key is null then
    return null; -- nothing but filler words
  end if;
  insert into public.receptionist_gaps as g (client_id, question, key_sha256, source, session_id, message_id)
  values (p_client_id, btrim(p_question), v_key, p_source, p_session, p_message_id)
  on conflict (client_id, key_sha256) do nothing
  returning g.id into v_id;
  v_opened := v_id is not null; -- a new gap
  if not v_opened then
    -- one more ask of a gap already there: counted, holding the newest words and where they came from, unless the same session or text asked
    -- it again (counted once). [A] an answered gap asked again opens again; a dismissed one stays dismissed.
    select g.id, g.status = 'answered' into v_id, v_opened from public.receptionist_gaps g
    where g.client_id = p_client_id and g.key_sha256 = v_key for update;
    update public.receptionist_gaps g set
      times_asked = g.times_asked + 1,
      last_at = now(),
      question = btrim(p_question), source = p_source, session_id = p_session, message_id = p_message_id,
      status = case when g.status = 'answered' then 'open' else g.status end,
      knowledge_id = case when g.status = 'answered' then null else g.knowledge_id end,
      closed_by = case when g.status = 'answered' then null else g.closed_by end,
      closed_at = case when g.status = 'answered' then null else g.closed_at end
    where g.id = v_id and (g.session_id, g.message_id) is distinct from (p_session, p_message_id);
    v_opened := v_opened and found; -- an answered gap asked again, now open
  end if;
  if v_opened then
    -- a gap opened (new, or answered and asked again): the client's one task for its agency's first owner, open while the client has an open
    -- gap: a fixed title with no caller's words, on no contact, no due date; a done one opens again (§8.6; EN542 decision 1, EN545). Its engine
    -- key makes it one per client; on My tasks it links to the Knowledge page. A count of a gap still open makes nothing new.
    insert into public.tasks as t (client_id, title, due_at, assignee_user_id, engine_key)
    select c.id, 'Add answers to the questions the receptionist couldn''t answer', null, m.user_id, 'receptionist_gaps'
    from public.clients c join public.agency_members m on m.agency_id = c.agency_id and m.role = 'owner'
    where c.id = p_client_id
    order by m.created_at, m.id limit 1
    on conflict (client_id, engine_key) do update set done_at = null, due_at = null where t.done_at is not null;
    update public.receptionist_gaps g set task_id = t.id
    from public.tasks t where g.id = v_id and t.client_id = p_client_id and t.engine_key = 'receptionist_gaps';
  end if;
  return v_id;
end;
$$;
revoke execute on function public.receptionist_gap_add(bigint, text, text, uuid, int, bigint) from public, anon, authenticated, service_role;
grant execute on function public.receptionist_gap_add(bigint, text, text, uuid, int, bigint) to service_role;

-- private.send_gate: as in 20261122032353_funding_f2_n_fix_2.sql (its newest body), with the F2-P change only.
create or replace function private.send_gate(p_client_id bigint, p_contact_id bigint, p_channel text, p_purpose text, p_workflow_id bigint,
                                  p_kind text, p_content_class text, p_send_anyway boolean, p_at timestamptz, p_outreach jsonb,
                                  p_template text default null) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  c_counted constant text[] := array['sending', 'sent', 'delivered', 'unknown', 'demo'];
  c_modes constant text[] := array['off', 'by_hand', 'automatic'];
  v_sms boolean := p_channel = 'sms';
  v_s public.messaging_settings;
  v_phone text;
  v_email text;
  v_zone text;
  v_first boolean;
  v_consent text;
  v_until timestamptz;
  v_marketing int;
  v_marketing_oldest timestamptz;
  v_texts int;
  v_texts_oldest timestamptz;
  v_chase_oldest timestamptz;
  v_check public.outreach_checks;
  v_lead public.outbound_leads;
  v_run public.outbound_runs;
  v_box public.sender_mailboxes;
  v_domain public.sender_domains;
  v_site text;
  v_mode text;
  v_day timestamptz;
  v_prefix text;
  v_suffix text;
  v_rest text;
  v_at int;
  v_link text;
  v_read text;
  v_reply public.messages;
  v_thread text;
  v_booking text;
  v_wait date;
  v_typed boolean;
  v_match text;
  v_own boolean;
  v_auto boolean;
  v_flow boolean;
begin
  if p_client_id is null or p_contact_id is null or p_at is null or p_channel is null or p_channel not in ('sms', 'email', 'voice')
     or p_purpose is null or p_purpose not in ('marketing', 'transactional', 'outreach') then
    raise exception 'not a customer message' using errcode = '22023';
  end if;
  -- Task DS-9 (C541): a typed demo client's contacts hold made-up numbers and its calls rang the owner's own phone: nothing goes, whoever sends
  if exists (select 1 from public.demo_prospects d where d.client_id = p_client_id) then
    return private.gate_result('block', 'DEMO_CLIENT', null, 'none', false);
  end if;
  select k.phone, k.timezone, k.email into strict v_phone, v_zone, v_email from public.contacts k where k.id = p_contact_id and k.client_id = p_client_id;
  select * into v_s from public.messaging_settings m where m.client_id = p_client_id;

  -- ---------------------------------------------------------------- Task R6c-3: the outreach branch, in the spec's order
  if p_purpose = 'outreach' then
    if p_channel <> 'email' or jsonb_typeof(p_outreach) is distinct from 'object' then
      raise exception 'outreach is an email with its check and mailbox' using errcode = '22023'; -- a gate error: held, then blocked
    end if;
    select * into v_check from public.outreach_checks c where c.client_id = p_client_id and c.id = (p_outreach ->> 'check_id')::bigint;
    select * into v_lead from public.outbound_leads l where l.client_id = p_client_id and l.id = v_check.lead_id;
    select * into v_run from public.outbound_runs r where r.client_id = p_client_id and r.id = v_lead.run_id;
    select * into v_box from public.sender_mailboxes b where b.client_id = p_client_id and b.id = (p_outreach ->> 'mailbox_id')::bigint;
    select * into v_domain from public.sender_domains d where d.client_id = p_client_id and d.id = v_box.domain_id;
    select k.domain into v_site from public.companies k where k.client_id = p_client_id and k.id = v_lead.company_id;
    -- 1 holds: Stop all (EN428 C7), then the counsel holds
    if coalesce(v_s.outreach_stopped, false) then
      return private.gate_result('hold', 'OUTREACH_STOPPED', p_at + interval '1 hour', null, false);
    end if;
    if coalesce((v_s.holds ->> 'all')::boolean, false) or coalesce(v_s.holds -> 'workflows' @> to_jsonb(v_run.workflow_id), false) then
      return private.gate_result('block', 'COUNSEL_HOLD', null, 'task', false);
    end if;
    -- 2 Do not disturb for email
    if exists (select 1 from public.contact_dnd d where d.client_id = p_client_id and d.contact_id = p_contact_id and d.channel = 'email') then
      return private.gate_result('block', 'DND', null, 'none', false);
    end if;
    -- 3 a revoked email consent, of either purpose (its newest row); no consent row at all does not block outreach
    if exists (select 1 from (select distinct on (c.purpose) c.status from public.consents c
                              where c.client_id = p_client_id and c.contact_id = p_contact_id and c.channel = 'email'
                              order by c.purpose, c.captured_at desc, c.id desc) n
               where n.status = 'revoked') then
      return private.gate_result('block', 'OPTED_OUT', null, 'none', false);
    end if;
    -- 4 an address to send to, its bounces, and the outreach blocks (address, its domain; the client's and the platform's)
    if v_email is null then
      return private.gate_result('block', 'NO_EMAIL', null, 'task', false);
    end if;
    if exists (select 1 from private.email_suppressions x where x.client_id = p_client_id and x.email_sha256 = private.email_hash(v_email)) then
      return private.gate_result('block', 'EMAIL_BOUNCED', null, 'none', false);
    end if;
    -- (fix round 1, EN457 M2: and the business's own website domain, "Do not contact this business")
    if private.outreach_blocked(p_client_id, v_email, v_site, null) is not null then
      return private.gate_result('block', 'OUTREACH_BLOCKED', null, 'none', false);
    end if;
    -- Task R6c-4 fix round 3 (EN466 P1): a lead's first email waits while its address source is stopped (released before the stop or
    -- not): a hold that retries, so C226 ends it after 5 business days unless an owner or admin lifts the stop first
    if exists (select 1 from public.outreach_source_stops s where s.client_id = p_client_id
               and s.address_source = coalesce(v_lead.address_source, 'unknown') and s.lifted_at is null)
       and not exists (select 1 from public.messages m where m.client_id = p_client_id and m.contact_id = p_contact_id and m.purpose = 'outreach'
                       and m.direction = 'out' and m.status = any (c_counted)) then
      return private.gate_result('hold', 'OB049', p_at + interval '1 hour', null, false);
    end if;
    -- Task R6d-2 (carry C227): an answer goes only to a reply from this contact, from the mailbox that received it, in the Gmail thread of
    -- the send that reply answered (private.outreach_answer_thread), and its booking link is on the app's own address, an unused, unexpired
    -- one-time link of the run's calendar made for this contact
    if v_check.kind = 'answer' then
      select * into v_reply from public.messages m where m.client_id = p_client_id and m.id = v_check.reply_message_id;
      v_thread := private.outreach_answer_thread(p_client_id, v_reply.id);
      if v_reply.direction is distinct from 'in' or v_reply.contact_id is distinct from p_contact_id or v_reply.mailbox_id is distinct from v_box.id
         or v_thread is null or (p_outreach ->> 'thread_id') is distinct from v_thread then
        return private.gate_result('block', 'OUTREACH_ANSWER', null, 'task', false);
      end if;
      -- Task R6f-1 (carry C248): and only to the address that wrote it (its sender's hash, kept with the reply). Fix round (EN491 M4): a reply
      -- someone else at the business wrote (the contact's address is still the one the email it answers went to) is OB062; an address edited
      -- since, or a reply whose sender was not kept, OB059
      if not exists (select 1 from private.outreach_reply_origin o where o.client_id = p_client_id and o.message_id = v_reply.id
                     and o.email_sha256 = private.email_hash(private.email_canonical(v_email))) then
        return private.gate_result('block',
          case when exists (select 1 from private.outreach_reply_origin o where o.client_id = p_client_id and o.message_id = v_reply.id and o.email_sha256 is not null)
                    and private.email_hash(private.email_canonical(v_email))
                        = (select private.outreach_send_address(s) from public.messages s where s.client_id = p_client_id and s.id = v_reply.answered_id)
               then 'OB062' else 'OB059' end, null, 'task', false);
      end if;
      v_booking := substring(p_outreach ->> 'booking_link' from '/b/t/([A-Za-z0-9_-]{43})$');
      if p_outreach ->> 'booking_link' is not null
         and (v_booking is null
              or (p_outreach ->> 'booking_link') is distinct from (select ps.app_origin from private.platform_settings ps) || '/b/t/' || v_booking
              or not exists (select 1 from private.booking_once o
                             where o.client_id = p_client_id and o.contact_id = p_contact_id and o.calendar_id = v_run.calendar_id and o.used_at is null
                               and o.expires_at > p_at and o.token_hash = sha256(convert_to(v_booking, 'UTF8')))) then
        return private.gate_result('block', 'OUTREACH_ANSWER', null, 'task', false);
      end if;
    end if;
    -- Task R6d-2 (carry C236): a first email or an answer waits while a fact it quotes is no longer on its lead's sheet (a finding measured
    -- more than 30 days ago or no longer open, an expired fact), by R6b-4's one rule; a lead held so long ends after 5 business days (C226)
    if (v_check.step = 1 or v_check.kind = 'answer')
       and exists (select 1 from private.outreach_facts_not_current(p_client_id, v_check.lead_id, v_check.structure)) then
      return private.gate_result('hold', 'OB033', p_at + interval '1 day', null, false);
    end if;
    -- Task R6d-2 (R6d-1 not built 3): a follow-up waits until the day after the one the contact's newest reply asked us to wait until (an
    -- out-of-office return, a "not now" date, or the default when no date could be read: outreach_reply_wait). Task R6f-1 (C252): read by
    -- private.outreach_wait_of, which a new reply compares to wake the follow-ups held for it
    v_wait := private.outreach_wait_of(p_client_id, p_contact_id);
    if v_check.kind = 'draft' and v_wait is not null then
      v_until := (v_wait + 1)::timestamp at time zone coalesce(v_zone, (select c.timezone from public.clients c where c.id = p_client_id));
      if v_until > p_at then
        return private.gate_result('hold', 'OB054', v_until, null, false);
      end if;
    end if;
    -- 5 the mode: the account's is a ceiling over the run's (Screen decision 6); by hand, the person who pressed Send for this email. Task
    -- R6d-2: an answer is always by hand, whatever the mode (it answers a person who wrote to us: Phone first still answers them)
    if v_check.kind = 'answer' then
      if v_check.sent_by is null or (p_outreach ->> 'user_id') is distinct from v_check.sent_by::text then
        return private.gate_result('hold', 'WAITING_FOR_SEND', p_at + interval '1 day', null, false);
      end if;
    else
      v_mode := c_modes[least(coalesce(array_position(c_modes, v_s.outreach_email_mode), 2), coalesce(array_position(c_modes, v_run.email_mode), 1))];
      if v_mode = 'off' then
        return private.gate_result('hold', 'OB015', p_at + interval '1 day', null, false);
      end if;
      if v_mode = 'by_hand' and (v_check.sent_by is null or (p_outreach ->> 'user_id') is distinct from v_check.sent_by::text) then
        return private.gate_result('hold', 'WAITING_FOR_SEND', p_at + interval '1 day', null, false);
      end if;
    end if;
    -- 6 a mailbox the app can read (OB015), not paused (OB011, EN428 C32); R6d-1 fix round 2 (EN470 Z6): and whose poll has not failed for
    -- the last 30 minutes (OB015); (Z5, fix round 1's review Y11) once the poll read the mail it missed (a reconnect's or an out-of-date
    -- cursor's: OB052)
    if v_box.id is null or v_box.status <> 'connected' or not v_box.readable or v_box.poll_failing_since <= p_at - interval '30 minutes' then
      return private.gate_result('hold', 'OB015', p_at + interval '1 hour', null, false);
    end if;
    if v_box.backlog_pending then
      return private.gate_result('hold', 'OB052', p_at + interval '1 hour', null, false);
    end if;
    if v_box.paused_reason is not null then -- fix round 1 (EN457 M3): with the pause's reason
      return private.gate_result('hold', 'OB011', p_at + interval '1 hour', null, false) || jsonb_build_object('detail', jsonb_build_object('reason', v_box.paused_reason));
    end if;
    -- 7 closed days, then the window in the lead's zone (the account's when the contact has none)
    v_until := private.closed_until(p_client_id, p_at);
    if v_until is not null then
      return private.gate_result('hold', 'CLOSED_DAY', v_until, null, false);
    end if;
    v_until := private.outreach_window_opens(p_at, coalesce(v_zone, (select c.timezone from public.clients c where c.id = p_client_id)));
    if v_until is not null then
      return private.gate_result('hold', 'OUTREACH_WINDOW', v_until, null, false);
    end if;
    -- 8 the three caps, under the lock. Task R6d-2 (Screen decision 7): an answer counts in the mailbox's day (it is an outreach message)
    -- but is never held by the caps; cold sends yield to it
    v_day := private.outreach_day(p_client_id, p_at);
    if v_check.kind is distinct from 'answer' and not public.sender_mailbox_take(v_box.id, p_at) then
      return private.gate_result('hold', 'OUTREACH_CAP', v_day + interval '1 day', null, false);
    end if;
    -- 9 the content: one recipient; no same-day duplicate from this mailbox; the sender the draft was written for (C225); the exact footer
    -- with this message's token (C217); no "Re:" on a first message
    if coalesce((p_outreach ->> 'extra')::boolean, true) or v_email ~ '[,;<>[:space:]]' then
      return private.gate_result('block', 'OUTREACH_RECIPIENTS', null, 'task', false);
    end if;
    if exists (select 1 from public.messages m
               where m.client_id = p_client_id and m.mailbox_id = v_box.id and m.purpose = 'outreach' and m.direction = 'out'
                 and m.status = any (c_counted) and m.content_sha256 = v_check.content_sha256 and m.created_at >= v_day) then
      return private.gate_result('hold', 'OUTREACH_DUPLICATE', v_day + interval '1 day', null, false);
    end if;
    if v_box.person_id is distinct from v_check.sender_id
       or exists (select 1 from jsonb_path_query(v_check.structure, '$.**.slots[*] ? (@.name == "sender_first_name")') s
                  where s ->> 'value' is distinct from v_box.first_name) then
      return private.gate_result('block', 'OB029', null, 'task', false);
    end if;
    -- the footer, exactly (spec "Footer"; EN424): the mailbox's person, the check's company_name, the account's postal address, the lead's
    -- site, the day we read it (fix round 1, EN457 M1: the newest site-read finding of the lead's company, its day in New York as the fact
    -- sheet dates it, written as the renderer writes it), and this message's own link: on u.<domain> once that alias answered, else on the
    -- app's own origin (EN457 M1). Task R6d-2 fix round 2 (EN482 R1): an answer names the newest read whatever its age, so a reply answered
    -- weeks after its site was read still says the day we looked (the facts it quotes still go through OB033 above)
    -- ponytail: the site checks are src/lib/business-audit/checks.ts LIGHT_CHECKS, copied (the integration send test fails if they part)
    select to_char((max(f.measured_at) at time zone 'America/New_York')::date, 'Mon FMDD, YYYY') into v_read
    from private.business_audit_findings_v2(p_client_id, v_lead.company_id) f
    where (not f.stale or v_check.kind = 'answer') and f.check_key = any (array['speed', 'search', 'booking', 'tools', 'offers', 'basics', 'industry']);
    v_prefix := v_box.first_name || ' ' || v_box.last_name || ', ' || v_check.company_name || ', ' || v_s.postal_address
                || '. This is a sales email from ' || v_check.company_name || '. Why you got it: we looked at ' || v_site || ' on ';
    v_suffix := '. Not interested? Reply "stop" or use this link and we will not email you again: ';
    v_rest := substr(p_outreach ->> 'footer', char_length(v_prefix) + 1);
    v_at := coalesce(strpos(v_rest, v_suffix), 0);
    v_link := case when v_at > 0 then substr(v_rest, v_at + char_length(v_suffix)) end;
    if v_prefix is null or left(p_outreach ->> 'footer', char_length(v_prefix)) is distinct from v_prefix or v_at = 0
       or left(v_rest, v_at - 1) is distinct from v_read
       or coalesce(p_outreach ->> 'token', '') !~ '^[A-Za-z0-9_-]{43}$'
       or v_link is distinct from ((case when v_domain.links_aligned_at is not null then 'https://u.' || v_domain.domain
                                         else (select ps.app_origin from private.platform_settings ps) end) || '/u/' || (p_outreach ->> 'token') || '.') then
      return private.gate_result('block', 'OUTREACH_FOOTER', null, 'task', false);
    end if;
    if (p_outreach ->> 'subject') ~* '^\s*(re|fwd?)\s*:'
       and not exists (select 1 from public.messages m where m.client_id = p_client_id and m.contact_id = p_contact_id and m.purpose = 'outreach'
                                                         and m.direction = 'out' and m.status = any (c_counted)) then
      return private.gate_result('block', 'OUTREACH_RE_FIRST', null, 'task', false);
    end if;
    -- 10 the sending name (EN424)
    if private.outreach_name_restricted(v_check.company_name) then
      return private.gate_result('block', 'OB020', null, 'task', false);
    end if;
    return private.gate_result('send', null, null, null, false);
  end if;

  -- EN189: only a text that went counts as the first one (sent, delivered, demo); one stuck in sending or unknown does not cost the next
  -- text its business name and STOP line. The caps below still count c_counted.
  v_first := not exists (select 1 from public.messages m
                         where m.client_id = p_client_id and m.contact_id = p_contact_id and m.channel = 'sms' and m.direction = 'out'
                           and m.status in ('sent', 'delivered', 'demo'));

  -- 1 (Task 93, EN179: a transactional text in a workflow that only a missed call starts is the missed-call reply and passes; every gate
  -- below still applies to it. Task R4b-1: After a call (call.outcome) is no call trigger here: its texts meet the gates below as any other)
  if v_sms and not (p_purpose = 'transactional' and exists (select 1 from public.workflows w
                                                             where w.id = p_workflow_id and w.client_id = p_client_id
                                                               and cardinality(w.trigger_kinds) > 0 and w.trigger_kinds <@ array['call.missed']))
     and (exists (select 1 from public.workflows w, unnest(w.trigger_kinds) t (kind)
                        where w.id = p_workflow_id and w.client_id = p_client_id and t.kind like 'call.%' and t.kind <> 'call.outcome')
                or exists (select 1 from public.enrollments r
                           where r.client_id = p_client_id and r.workflow_id = p_workflow_id and r.contact_id = p_contact_id and r.from_call
                             and r.status in ('active', 'paused', 'failed'))) then
    return private.gate_result('block', 'TEXT_BACK_BLOCKED', null, 'task', v_first);
  end if;
  -- 2
  if coalesce((v_s.holds ->> 'all')::boolean, false) or coalesce(v_s.holds -> 'workflows' @> to_jsonb(p_workflow_id), false) then
    return private.gate_result('block', 'COUNSEL_HOLD', null, 'task', v_first);
  end if;
  -- 2b Do not disturb (Task 28b): the contact's switch for this channel blocks every customer message on it; consents stay as they are
  if exists (select 1 from public.contact_dnd d where d.client_id = p_client_id and d.contact_id = p_contact_id and d.channel = p_channel) then
    return private.gate_result('block', 'DND', null, case when v_sms then 'email' else 'none' end, v_first);
  end if;
  -- 2a
  if v_sms and private.status_only_sms(p_client_id) then
    -- Ruling EN962 (F2-N): a funding client may text through its own Twilio too; credit repair through GoHighLevel only (private.twilio_off).
    -- The content rules below are unchanged for every provider
    if v_s.sms_provider is distinct from 'ghl' and (v_s.sms_provider is distinct from 'twilio' or private.twilio_off(p_client_id)) then
      return private.gate_result('block', 'SMS_PROVIDER_NOT_ALLOWED', null, 'email', v_first);
    end if;
    if p_purpose <> 'transactional' or p_content_class is null or p_content_class not in ('status', 'document', 'stip', 'appointment') then
      return private.gate_result('block', 'SMS_CONTENT_CLASS', null, 'email', v_first);
    end if;
    -- Ruling EN968 (F2-N fix round 1): a person's own typed text on a funding account ({"typed": its body}, which only message_begin
    -- passes, for a member's own Send or Send later) goes to anyone who agreed to texts, with or without a deal, unless it reads as an offer
    -- (private.funding_offer_words: FUNDING_TEXT_OFFER, by email). Consent, STOP and every later gate still apply; credit repair is not touched
    v_typed := coalesce(jsonb_typeof(p_outreach -> 'typed') = 'string' and (select c.pack_key from public.clients c where c.id = p_client_id) = 'funding', false);
    -- Ruling EN970 (F2-P): on a funding client of Trifecta's own agency (private.own_funding_client; any other agency's is unchanged),
    -- Auto-pilot's text ({"auto": its body}, which only message_begin passes) goes as a person's own does, with or without a deal, and a
    -- workflow's own text ({"workflow_text": its body}, which only engine_begin passes, with its workflow) to a contact with a deal; both
    -- through the offer check below. The content class, consent, STOP, quiet hours, the caps and the demo block still apply
    v_own := private.own_funding_client(p_client_id);
    v_auto := coalesce(v_own and jsonb_typeof(p_outreach -> 'auto') = 'string', false);
    v_flow := coalesce(v_own and p_workflow_id is not null and jsonb_typeof(p_outreach -> 'workflow_text') = 'string', false);
    if not v_typed and not v_auto and not exists (select 1 from public.opportunities o where o.client_id = p_client_id and o.contact_id = p_contact_id) then
      return private.gate_result('block', 'SMS_NOT_A_CLIENT', null, 'email', v_first);
    end if;
    -- Task F1-1 (§10): any other funding text is a status update or an appointment reminder from its fixed template (the queued client
    -- message's key, which only message_begin passes), else email; credit repair is not touched. Consent and STOP are gates 3 and 4 below
    if (select c.pack_key from public.clients c where c.id = p_client_id) = 'funding'
       and p_template is distinct from 'status_update' and p_template is distinct from 'appointment_reminder' then
      if not (v_typed or v_auto or v_flow) then
        return private.gate_result('block', 'FUNDING_TEXT_NOT_ALLOWED', null, 'email', v_first);
      end if;
      -- fix round 2 (re-review M3): with what tripped it, the first match, for the refusal's words
      -- EN970: the typed, Auto-pilot or workflow text's own body
      v_match := private.funding_offer_match(case when v_typed then p_outreach ->> 'typed' when v_auto then p_outreach ->> 'auto' else p_outreach ->> 'workflow_text' end);
      if v_match is not null then
        return private.gate_result('block', 'FUNDING_TEXT_OFFER', null, 'email', v_first) || jsonb_build_object('detail', jsonb_build_object('match', v_match));
      end if;
    end if;
  end if;
  -- 3 (Ruling EN311: the missed-call reply's consent never counts for a workflow After a call; the exception is one reply)
  select c.status into v_consent
  from public.consents c
  where c.client_id = p_client_id and c.contact_id = p_contact_id and c.channel = p_channel and c.purpose = p_purpose
    and not (coalesce(c.source, '') = 'missed_call' and exists (select 1 from public.workflows w
                                                   where w.id = p_workflow_id and w.client_id = p_client_id and 'call.outcome' = any (w.trigger_kinds)))
  order by c.captured_at desc, c.id desc
  limit 1;
  if v_consent = 'revoked' then
    return private.gate_result('block', 'OPTED_OUT', null, case when v_sms then 'email' else 'none' end, v_first);
  end if;
  -- Task RXb-2 (§10.8; C2, NI3): a receptionist's text on a call ({"receptionist_session": id}, which only message_begin passes, for the
  -- receptionist's live text tool) goes only under that call's own yes: that session, live, to the same contact and phone, at most 3,
  -- whatever other consent the contact holds; a revoke (above), Do not disturb, a STOP and every later gate still apply. A workflow never
  -- carries it (engine_begin passes its own last argument).
  if p_outreach ? 'receptionist_session' then
    if not (v_sms and p_purpose = 'transactional'
            and private.receptionist_text_ok(p_client_id, p_contact_id, v_phone, (p_outreach ->> 'receptionist_session')::uuid)) then
      return private.gate_result('block', 'NO_CONSENT', null, 'task', v_first);
    end if;
  elsif v_consent is null and (v_sms or p_purpose = 'marketing') then
    return private.gate_result('block', 'NO_CONSENT', null, case when v_sms then 'email' else 'task' end, v_first);
  end if;
  -- 4 (a text needs a number to check)
  if v_sms and v_phone is null then
    return private.gate_result('block', 'NO_PHONE', null, 'email', v_first);
  end if;
  if v_sms and exists (select 1 from private.sms_suppressions x
                       where x.client_id = p_client_id and x.phone_sha256 = private.phone_hash(v_phone) and x.lifted_at is null) then
    return private.gate_result('block', 'OPTED_OUT', null, 'email', v_first);
  end if;
  -- 4b (Task 58, EN139) an address that bounced for good: no email to it from this client until the contact's address changes
  if p_channel = 'email' and v_email is not null and exists (select 1 from private.email_suppressions x
                                                   where x.client_id = p_client_id and x.email_sha256 = private.email_hash(v_email)) then
    return private.gate_result('block', 'EMAIL_BOUNCED', null, 'none', v_first);
  end if;
  -- 4c Task R6f-3 (carry C249): an email to a prospect of Trifecta's own account who is no customer and has booked no call goes only as the
  -- answer on Replies (the prospecting engine's own, above), whoever sends it: a workflow's email step or Auto-pilot too, in OB053's words,
  -- with a task for a person (a person's own is refused before this, by message_begin). Fix round (EN503): but a system email that the
  -- prospect's own action or a sales step starts (p_outreach {"system": true}, which only trusted callers pass: the signing emails, the
  -- engine's invoice send, a run the contact's own form or a booking event started)
  if p_channel = 'email' and (p_outreach -> 'system') is distinct from 'true'::jsonb and private.outreach_answered_only(p_client_id, p_contact_id) then
    return private.gate_result('block', 'OB053', null, 'task', v_first);
  end if;
  -- 5
  if v_sms and not coalesce(v_s.a2p_status = 'approved' and v_s.a2p_provider = v_s.sms_provider, false) then
    return private.gate_result('block', 'A2P_NOT_APPROVED', null, 'email', v_first);
  end if;
  -- 6
  if not coalesce(p_send_anyway, false) then
    v_until := private.closed_until(p_client_id, p_at);
    if v_until is not null then
      return private.gate_result('hold', 'CLOSED_DAY', v_until, null, v_first);
    end if;
  end if;
  if v_sms then
    v_until := private.quiet_until(v_zone, v_phone, p_at, v_s);
    if v_until is not null then
      return private.gate_result('hold', 'QUIET_HOURS', v_until, null, v_first);
    end if;
  end if;
  -- 7
  if v_sms or p_kind = 'chase' then
    select count(*) filter (where m.channel = 'sms' and m.purpose = 'marketing'),
           min(m.created_at) filter (where m.channel = 'sms' and m.purpose = 'marketing'),
           count(*) filter (where m.channel = 'sms'),
           min(m.created_at) filter (where m.channel = 'sms'),
           min(m.created_at) filter (where m.kind = 'chase')
    into v_marketing, v_marketing_oldest, v_texts, v_texts_oldest, v_chase_oldest
    from public.messages m
    where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'out' and m.status = any (c_counted)
      and m.created_at > p_at - interval '24 hours';
    -- a cap of 0 with nothing counted holds a day at a time
    if v_sms and p_purpose = 'marketing' and v_marketing >= v_s.marketing_sms_per_day then
      return private.gate_result('hold', 'CAP_MARKETING', coalesce(v_marketing_oldest, p_at) + interval '24 hours', null, v_first);
    end if;
    if v_sms and v_texts >= v_s.sms_per_day then
      return private.gate_result('hold', 'CAP_SMS', coalesce(v_texts_oldest, p_at) + interval '24 hours', null, v_first);
    end if;
    if p_kind = 'chase' and v_chase_oldest is not null then
      return private.gate_result('hold', 'CAP_CHASE', v_chase_oldest + interval '24 hours', null, v_first);
    end if;
  end if;
  return private.gate_result('send', null, null, null, v_first);
exception
  when sqlstate 'ZN001' then
    return private.gate_result('hold', 'ZONE_NEEDED', p_at + interval '24 hours', 'task', v_first);
  when others then
    return private.gate_result('hold', 'GATE_ERROR', coalesce(p_at, now()) + interval '15 minutes', null, v_first);
end;
$$;
revoke execute on function private.send_gate(bigint, bigint, text, text, bigint, text, text, boolean, timestamptz, jsonb, text) from public, anon, authenticated, service_role;

-- public.message_begin: as in 20261122032353_funding_f2_n_fix_2.sql (its newest body), with the F2-P change only.
create or replace function public.message_begin(p_client_id bigint, p_contact_id bigint, p_send jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_channel text := p_send ->> 'channel';
  v_purpose text := p_send ->> 'purpose';
  v_assist text := p_send ->> 'ai_assist';
  v_request uuid;
  v_user uuid;
  v_phone text;
  v_email text;
  v_gate jsonb;
  v_found public.messages;
  v_message bigint;
  v_check public.outreach_checks;
  v_lead public.outbound_leads;
  v_parts text[];
  v_booking text;
  v_system boolean;
  v_lifecycle boolean;
  v_session uuid;
begin
  if p_send is null or jsonb_typeof(p_send) <> 'object' or v_channel is null or v_channel not in ('sms', 'email')
     or v_purpose is null or v_purpose not in ('marketing', 'transactional', 'outreach') or p_send ->> 'body' is null
     or p_send ->> 'request_id' is null then
    raise exception 'p_send is not a customer message with a request id' using errcode = '22023';
  end if;
  -- Ruling EN968 (F2-N fix round 1): `typed` marks a person's own typed text (the composer's and the contact page's Send, and Send later;
  -- server code only: src/lib/actions/messages.ts, src/lib/conversations/drain.ts): a member's transactional text of no kind, never
  -- Auto-pilot's, a template's, a system's or a receptionist's. The gate reads it for a funding client only (its body, for the offer words).
  -- Fix round 2 (re-review M5): checked first, before the Auto-pilot, receptionist and template checks, so its own words answer each case
  if p_send ? 'typed' and ((p_send -> 'typed') is distinct from 'true'::jsonb or (p_send ->> 'user_id') is null or v_assist is not null
                           or v_channel <> 'sms' or v_purpose <> 'transactional' or p_send ? 'template' or p_send ? 'system'
                           or p_send ? 'receptionist_session' or p_send ->> 'kind' is not null) then
    raise exception 'a typed text is a person''s own transactional text, from server code only' using errcode = '22023';
  end if;
  -- Task R6c-1: outreach is email only
  if v_purpose = 'outreach' and v_channel <> 'email' then
    raise exception 'Outreach is sent by email only.' using errcode = '22023';
  end if;
  -- fix round 1 (EN454 M5): an outreach email never goes as send anyway
  if v_purpose = 'outreach' and coalesce((p_send ->> 'send_anyway')::boolean, false) then
    raise exception 'Outreach never goes as send anyway.' using errcode = '22023';
  end if;
  -- Task R4c-2: only Auto-pilot's own send (no member) is marked here, with what it used
  if v_assist is not null and (v_assist <> 'auto' or p_send ->> 'user_id' is not null or coalesce(jsonb_typeof(p_send -> 'ai_sources'), '') <> 'object'
                               or coalesce(p_send ->> 'reply_to', '') !~ '^[0-9]{1,18}$') then
    raise exception 'only Auto-pilot''s own send is marked as it begins, with what it used and the text it answers' using errcode = '22023';
  end if;
  v_request := (p_send ->> 'request_id')::uuid;
  v_user := (p_send ->> 'user_id')::uuid;
  -- R6f-3 fix round (EN503): the engine's own invoice send (src/lib/payments/send.ts, server code) is a system email, which the send gate
  -- lets reach a prospect (C249); never Auto-pilot's (a person's own email to a prospect is refused below, before the gate)
  -- R5d-1 (EN505 (6)): so is a booking's own lifecycle email (its refund; its deposit link, a member's Ask included), from server code
  -- only (booking/pay.ts, actions/calendars.ts), and only for the contact's own appointment that holds a deposit; never Auto-pilot's
  v_lifecycle := coalesce(p_send ->> 'system' = 'booking', false) and v_assist is null;
  if v_lifecycle and not (coalesce(p_send ->> 'appointment_id', '') ~ '^[1-9][0-9]{0,17}$'
                          and exists (select 1 from public.appointments a join public.booking_payments b on b.appointment_id = a.id
                                      where a.client_id = p_client_id and a.id = (p_send ->> 'appointment_id')::bigint and a.contact_id = p_contact_id)) then
    raise exception 'a booking email names the contact''s own booking that holds a deposit' using errcode = '22023';
  end if;
  v_system := (coalesce(p_send ->> 'system' = 'invoice', false) and v_assist is null) or v_lifecycle;
  -- Task RXb-2 (§10.8; C2, Nm4): a receptionist's text on a call, which only the receptionist's live text tool asks for (server code,
  -- src/lib/receptionist/texts.ts): never with a person, Auto-pilot or a system mark; a transactional text, from the number the call came in
  -- on. The gate takes the call's yes for it only, and it is counted after the gate's send (below, NI3)
  if p_send ? 'receptionist_session' then
    if v_user is not null or v_assist is not null or p_send ? 'system' or v_channel <> 'sms' or v_purpose <> 'transactional'
       or coalesce(p_send ->> 'receptionist_session', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'a receptionist''s text is the call''s own, from server code only' using errcode = '22023';
    end if;
    v_session := (p_send ->> 'receptionist_session')::uuid;
    if (p_send ->> 'from') is distinct from (select n.e164 from public.receptionist_sessions s
                                             join public.calls c on c.id = s.call_id and c.client_id = s.client_id
                                             join public.phone_numbers n on n.id = c.phone_number_id and n.client_id = c.client_id
                                             where s.id = v_session and s.client_id = p_client_id) then
      raise exception 'a receptionist''s text goes from the number the call came in on' using errcode = '22023';
    end if;
  end if;
  -- Task F1-1 (§10): the template key is server code's own, a queued client message's (src/lib/connectors/client-messages.ts): never with a
  -- person or Auto-pilot, and text
  if p_send ? 'template' and (v_user is not null or v_assist is not null or jsonb_typeof(p_send -> 'template') <> 'string') then
    raise exception 'a template key is a queued client message''s own, from server code only' using errcode = '22023';
  end if;
  if not exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is null) then
    raise exception 'The client was not found' using errcode = '23503';
  end if;
  if v_user is not null and p_client_id not in (select private.client_ids_of(v_user)) then
    raise exception 'That person does not work on this client.' using errcode = 'EN001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('send:' || p_contact_id, 0));
  select * into v_found from public.messages m where m.client_id = p_client_id and m.request_id = v_request;
  if found then
    return jsonb_build_object('existing', v_found.status, 'message_id', v_found.id);
  end if;
  -- locked for share to the end of this call: the address the gate checks is the one returned
  select k.phone, k.email into v_phone, v_email from public.contacts k where k.id = p_contact_id and k.client_id = p_client_id for share;
  if not found then
    raise exception 'The contact was not found' using errcode = '23503';
  end if;
  -- Task R6d-2 (R6d-1 concern 5): a person's own email to a prospect of Trifecta's own account who has booked no call goes only as the
  -- answer on Replies, from the outreach mailbox and through its gate
  -- R5d-1 (EN505 (6)): a booking's own deposit link a member asks for is its lifecycle, not a person's own email: it goes through the gate
  if v_user is not null and v_channel = 'email' and v_purpose <> 'outreach' and not v_lifecycle and private.outreach_answered_only(p_client_id, p_contact_id) then
    raise exception 'This prospect is answered from Prospecting, Replies.' using errcode = 'OB053';
  end if;
  -- Task R6c-1 (EN428 C4): an outreach email is the text of a passed check of this contact's lead, from a mailbox, with the footer
  if v_purpose = 'outreach' then
    if coalesce(p_send ->> 'check_id', '') ~ '^[1-9][0-9]{0,17}$' then
      select * into v_check from public.outreach_checks c where c.client_id = p_client_id and c.id = (p_send ->> 'check_id')::bigint for share;
      select * into v_lead from public.outbound_leads l where l.client_id = p_client_id and l.id = v_check.lead_id;
    end if;
    -- fix round 1 (EN453, EN454 I1): approved by a person (approved_at; approved_by is set null when a login is removed)
    if v_check.id is null or not v_check.passed or v_check.approved_at is null or v_lead.contact_id is distinct from p_contact_id then
      raise exception 'Outreach needs a passed and approved check of this contact''s lead.' using errcode = 'OB010';
    end if;
    -- the footer is the body's last paragraph; the hash is of the subject, a blank line and the body above it. Task R6d-2: an answer may
    -- carry its one-time booking link as a paragraph of its own just above the footer (made when it is sent, so never checked or stored
    -- in the clear); the gate checks the link
    if v_check.kind = 'answer' then
      v_parts := regexp_match(p_send ->> 'body', '^(.*)\n\n(If it helps to talk it through, pick a time that suits you: (https?://[^[:space:]]+)\. The link works for one booking within 7 days\.)\n\n([^\n]*)$');
      if v_parts is not null then
        v_booking := v_parts[3];
        v_parts := array[v_parts[1], v_parts[4]];
      end if;
    end if;
    v_parts := coalesce(v_parts, regexp_match(p_send ->> 'body', '^(.*)\n\n([^\n]*)$'));
    if v_parts is null or v_check.content_sha256 is distinct from
         encode(sha256(convert_to((p_send ->> 'subject') || E'\n\n' || v_parts[1], 'UTF8')), 'hex') then
      raise exception 'Outreach is sent exactly as checked.' using errcode = 'OB010';
    end if;
    if coalesce(p_send ->> 'mailbox_id', '') !~ '^[1-9][0-9]{0,17}$' then
      raise exception 'Outreach is sent from a mailbox.' using errcode = 'OB010';
    end if;
    -- spec "Footer": "{Person}, {company_name}, {postal address}. This is a sales email from {company_name}. Why you got it: we looked at
    -- {site} on {date}. Not interested? Reply "stop" or use this link and we will not email you again: {link}." (R6c-3 checks its token)
    if v_parts[2] ~ '[[:cntrl:]]' or strpos(v_parts[2], ', ' || v_check.company_name || ', ') < 2
       or strpos(v_parts[2], '. This is a sales email from ' || v_check.company_name || '. Why you got it: we looked at ') = 0
       or v_parts[2] !~ '\. Not interested\? Reply "stop" or use this link and we will not email you again: https?://[^[:space:]]+\.$'
       -- fix round 1 (EN454 M1): the postal address, between the sender line and the sales sentence, is not blank (carry C217: R6c-3
       -- compares the whole footer, the postal address and the site and day included, and checks its words)
       or btrim(split_part(substr(v_parts[2], strpos(v_parts[2], ', ' || v_check.company_name || ', ') + char_length(v_check.company_name) + 4),
                           '. This is a sales email from ', 1)) = '' then
      raise exception 'Outreach ends with the footer.' using errcode = 'OB010';
    end if;
  end if;
  if v_assist = 'auto' and exists (select 1 from public.messages m
                                   where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'out'
                                     and m.sent_by is not null and m.id > (p_send ->> 'reply_to')::bigint) then
    return jsonb_build_object('go', false, 'decision', 'block', 'reason', 'STAFF_REPLIED');
  end if;
  -- Task R6c-3: the gate's outreach branch reads the outreach email (its check, mailbox, subject, footer and token, who pressed Send); Task
  -- R6d-2: an answer's Gmail thread and booking link
  v_gate := private.send_gate(p_client_id, p_contact_id, v_channel, v_purpose, null, p_send ->> 'kind', p_send ->> 'content_class',
                              coalesce((p_send ->> 'send_anyway')::boolean, false), now(),
                              case when v_purpose = 'outreach' then
                                jsonb_build_object('check_id', v_check.id, 'mailbox_id', (p_send ->> 'mailbox_id')::bigint, 'subject', p_send ->> 'subject',
                                                   'footer', v_parts[2], 'token', p_send ->> 'unsubscribe_token', 'user_id', v_user,
                                                   'extra', p_send ?| array['to', 'cc', 'bcc'], 'thread_id', p_send ->> 'thread_id', 'booking_link', v_booking)
                              when v_system then '{"system": true}'::jsonb
                              when v_session is not null then jsonb_build_object('receptionist_session', v_session)
                              when p_send ? 'typed' then jsonb_build_object('typed', p_send ->> 'body') -- Ruling EN968
                              -- Ruling EN970 (F2-P): Auto-pilot's text, for the gate's offer check on our own agency's funding client
                              when v_assist = 'auto' and v_channel = 'sms' then jsonb_build_object('auto', p_send ->> 'body')
                              end,
                              p_send ->> 'template');
  -- the gate checks a text's number (NO_PHONE); an email needs an address too
  if v_gate ->> 'decision' = 'send' and v_channel = 'email' and v_email is null then
    v_gate := v_gate || '{"decision": "block", "reason": "NO_EMAIL", "fallback": "task"}';
  end if;
  if v_gate ->> 'decision' is distinct from 'send' then
    return jsonb_build_object('go', false) || v_gate;
  end if;
  -- Ruling EN363: Auto-pilot never takes the contact's last text of the day (send_gate's CAP_SMS count over 24 hours), so the person it hands
  -- over to can always reply ({go: false, reason: LAST_TEXT})
  if v_assist = 'auto' and v_channel = 'sms'
     and (select count(*) from public.messages m
          where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'out' and m.channel = 'sms'
            and m.status = any (array['sending', 'sent', 'delivered', 'unknown', 'demo']) and m.created_at > now() - interval '24 hours') + 1
         >= (select s.sms_per_day from public.messaging_settings s where s.client_id = p_client_id) then
    return jsonb_build_object('go', false, 'decision', 'block', 'reason', 'LAST_TEXT');
  end if;
  -- Task RXb-2 (NI3): the call's texts are counted here, after the gate's send and under the contact's lock (so the gate's "fewer than 3"
  -- holds), never in the gate and never on a hold
  if v_session is not null then
    update private.receptionist_text_consents t set texts_sent = t.texts_sent + 1
    where t.client_id = p_client_id and t.session_id = v_session and t.contact_id = p_contact_id;
  end if;

  -- the redact_message trigger stores the masked copy (Task 5)
  insert into public.messages (client_id, contact_id, channel, direction, purpose, kind, status, provider, subject, body, request_id, sent_by,
                               ai_assist, ai_sources, check_id, content_sha256, mailbox_id, address_source)
  values (p_client_id, p_contact_id, v_channel, 'out', v_purpose, p_send ->> 'kind', 'sending', p_send ->> 'provider', p_send ->> 'subject',
          p_send ->> 'body', v_request, v_user, v_assist, case when v_assist is not null then p_send -> 'ai_sources' end,
          v_check.id, v_check.content_sha256, case when v_purpose = 'outreach' then (p_send ->> 'mailbox_id')::bigint end, v_lead.address_source)
  returning id into v_message;
  -- Task R6c-3: the message's unsubscribe link (its token's hash and the block hash of the address it goes to; never expires). The lead is
  -- contacted once the email went (fix round 1, EN457 M10: private.outreach_lead_contacted)
  if v_purpose = 'outreach' and coalesce(p_send ->> 'unsubscribe_token', '') ~ '^[A-Za-z0-9_-]{43}$' then
    insert into private.outreach_links (token_sha256, client_id, message_id, email_sha256)
    values (sha256(convert_to(p_send ->> 'unsubscribe_token', 'UTF8')), p_client_id, v_message, private.email_hash(private.email_canonical(v_email)));
  end if;
  -- carry C216: a demo agency's outreach is recorded as a demo send, as every demo send is (message_finish's demo path: status demo, sent_at,
  -- the timeline line), and is never handed to a sender: no go and no address
  if v_purpose = 'outreach' and exists (select 1 from public.clients c join public.agencies g on g.id = c.agency_id where c.id = p_client_id and g.is_demo) then
    perform public.message_finish(p_client_id, v_message, 'sent', 'demo', null);
    return jsonb_build_object('go', false, 'decision', 'demo', 'message_id', v_message);
  end if;
  return jsonb_build_object('go', true, 'message_id', v_message, 'first_sms', coalesce((v_gate ->> 'first_sms')::boolean, false),
                            'to', to_jsonb(case when v_channel = 'sms' then v_phone else v_email end));
end;
$$;
revoke execute on function public.message_begin(bigint, bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.message_begin(bigint, bigint, jsonb) to service_role;

-- public.engine_begin: as in 20261105045804_engine_first_email_mark.sql (its newest body), with the F2-P change only.
create or replace function public.engine_begin(p_client_id bigint, p_enrollment_id bigint, p_lock timestamptz, p_node_id text, p_visit_no int,
                                    p_provider text, p_send jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r public.enrollments;
  s public.step_runs;
  v_channel text := p_send ->> 'channel';
  v_purpose text := p_send ->> 'purpose';
  v_users uuid[];
  v_phone text;
  v_email text;
  v_gate jsonb := '{"first_sms": false}';
  v_to jsonb;
  v_step bigint;
  v_message bigint;
  v_begun jsonb;
begin
  r := private.engine_lease(p_client_id, p_enrollment_id, p_lock);
  -- an expired lease may be claimed again at any moment: no step begins on it
  if r.id is null or r.node_id is distinct from p_node_id or r.visit_no is distinct from p_visit_no or r.locked_until <= now() then
    return '{"applied": false, "reason": "STALE"}';
  end if;
  if r.visit_no >= 500 then
    return private.engine_loop_pause(r);
  end if;

  select * into s from public.step_runs x where x.enrollment_id = r.id and x.node_id = r.node_id and x.visit_no = r.visit_no;
  if found then
    return jsonb_build_object('existing', s.status, 'step_run_id', s.id, 'message_id', s.message_id);
  end if;

  if p_send is not null then
    if jsonb_typeof(p_send) <> 'object' or v_channel is null or v_channel not in ('sms', 'email')
       or v_purpose is null or v_purpose not in ('marketing', 'transactional', 'internal', 'outreach') or p_send ->> 'body' is null then
      raise exception 'p_send is not a message' using errcode = '22023';
    end if;
    if p_send ? 'tag' and (jsonb_typeof(p_send -> 'tag') <> 'string' or char_length(btrim(p_send ->> 'tag')) not between 1 and 50 or v_purpose = 'internal') then
      raise exception 'a message''s tag is 1 to 50 characters, on a message to a customer' using errcode = '22023';
    end if;
    if v_purpose = 'outreach' then
      -- Task R6c-3: the one way out for prospecting email (message_begin: the check, the footer, the gate); a new request each try, since a
      -- step begins once (its step run) and a freed step's message failed
      if r.contact_id is null or p_send ? 'tag' or p_send ? 'request_id' then
        raise exception 'an outreach email is to the run''s contact, with no tag, and begins with its own request' using errcode = '22023';
      end if;
      v_begun := public.message_begin(r.client_id, r.contact_id, p_send || jsonb_build_object('request_id', gen_random_uuid()));
      if v_begun ->> 'decision' = 'demo' then
        v_to := null; -- recorded as a demo send by message_begin; nothing to hand over
      elsif coalesce((v_begun ->> 'go')::boolean, false) then
        v_message := (v_begun ->> 'message_id')::bigint;
        v_to := v_begun -> 'to';
      else
        return jsonb_build_object('go', false) || (v_begun - 'go');
      end if;
    elsif v_purpose = 'internal' then
      -- a staff notice: no gate and no send lock; members who reach the client only (Task 82 adds texts)
      if v_channel <> 'email' or jsonb_typeof(p_send -> 'to_user_ids') is distinct from 'array' then
        raise exception 'a staff notice is an email to members' using errcode = '22023';
      end if;
      v_users := array(select x::uuid from jsonb_array_elements_text(p_send -> 'to_user_ids') as x);
      if cardinality(v_users) = 0 then
        raise exception 'a staff notice needs a member' using errcode = '22023';
      end if;
      if exists (select 1 from unnest(v_users) as u where r.client_id not in (select private.client_ids_of(u))) then
        raise exception 'That person does not work on this client.' using errcode = 'EN001';
      end if;
      select coalesce(jsonb_agg(u.email order by u.email), '[]'::jsonb) into v_to
      from auth.users u where u.id = any (v_users) and u.email is not null;
      if jsonb_array_length(v_to) = 0 then
        raise exception 'None of these members has an email address' using errcode = '22023';
      end if;
    else
      if r.contact_id is null then
        raise exception 'A message to a customer needs the run''s contact' using errcode = '23514';
      end if;
      perform pg_advisory_xact_lock(hashtextextended('send:' || r.contact_id, 0));
      -- locked for share to the end of this call: the address the gate checks is the one returned
      select k.phone, k.email into v_phone, v_email from public.contacts k where k.id = r.contact_id for share;
      -- R6f-3 fix round (EN503): a run the contact's own form (lead.received) or a booking event started sends its first customer email (the
      -- auto-confirmation, the cancellation confirmation) as a system email, which the send gate lets reach a prospect (C249): read from the
      -- run's event, which only the engine records, never from the step's send. Fix round 2 (EN504 R1): only while the run has no earlier
      -- email to a customer (a staff notice does not count). Carry C279 (EN550): every such email counts, one that went and then bounced
      -- (undelivered) and another step's failed one too, but a failed one at this step, so a failed send's own retry is still the first
      v_gate := private.send_gate(r.client_id, r.contact_id, v_channel, v_purpose, r.workflow_id, p_send ->> 'kind', p_send ->> 'content_class',
                                  coalesce((p_send ->> 'send_anyway')::boolean, false), now(),
                                  -- Ruling EN970 (F2-P): a text's body, for the gate's offer check on our own agency's funding client (the system mark
                                  -- below is read for email only)
                                  case when v_channel = 'sms' then jsonb_build_object('workflow_text', p_send ->> 'body')
                                       when exists (select 1 from private.automation_events e
                                                    where e.id = r.caused_by_event_id and e.client_id = r.client_id and e.contact_id = r.contact_id
                                                      and (e.kind = 'lead.received' or e.kind like 'appointment.%'))
                                            and not exists (select 1 from public.step_runs x join public.messages m on m.id = x.message_id
                                                            where x.client_id = r.client_id and x.enrollment_id = r.id and m.channel = 'email'
                                                              and m.purpose <> 'internal'
                                                              and (m.status <> 'failed' or x.node_id <> r.node_id))
                                       then '{"system": true}'::jsonb end);
      -- the gate checks a text's number (NO_PHONE); an email needs an address too
      if v_gate ->> 'decision' = 'send' and v_channel = 'email' and v_email is null then
        v_gate := v_gate || '{"decision": "block", "reason": "NO_EMAIL", "fallback": "task"}';
      end if;
      if v_gate ->> 'decision' is distinct from 'send' then
        return jsonb_build_object('go', false) || v_gate;
      end if;
      v_to := to_jsonb(case when v_channel = 'sms' then v_phone else v_email end);
      -- Task 92-8 fix round 1 (review I-1): the step's "tag when it goes" must fit. A contact with 50 tags (the most a contact holds) who
      -- lacks it is held as the gate holds (TAGS_FULL, a day [A] as ZONE_NEEDED, a task for staff): nothing goes, so the ask is never sent
      -- without its "asked" mark. The tag itself is added when the outcome is recorded (engine_finish, review M-1).
      if p_send ? 'tag' and exists (select 1 from public.contacts k
                                    where k.id = r.contact_id and not btrim(p_send ->> 'tag') = any (k.tags) and cardinality(k.tags) >= 50) then
        return jsonb_build_object('go', false, 'decision', 'hold', 'reason', 'TAGS_FULL', 'until', now() + interval '24 hours', 'fallback', 'task');
      end if;
    end if;
  end if;

  insert into public.step_runs (client_id, enrollment_id, node_id, visit_no, status, attempt, provider, lease_until, tag_when_sent)
  values (r.client_id, r.id, r.node_id, r.visit_no, 'started', r.attempt, p_provider, r.locked_until, btrim(p_send ->> 'tag'))
  returning id into v_step;
  if v_purpose = 'outreach' then
    -- Task R6c-3: message_begin wrote the email; it joins this run and step
    if v_message is not null then
      update public.messages m set enrollment_id = r.id, step_run_id = v_step where m.client_id = r.client_id and m.id = v_message;
      update public.step_runs x set message_id = v_message where x.id = v_step;
    end if;
  elsif p_send is not null then
    -- the redact_message trigger stores the masked copy (Task 5)
    insert into public.messages (client_id, contact_id, enrollment_id, step_run_id, channel, direction, purpose, kind, status, provider,
                                 subject, body)
    values (r.client_id, case when v_purpose <> 'internal' then r.contact_id end, r.id, v_step, v_channel, 'out', v_purpose, p_send ->> 'kind',
            'sending', p_provider, p_send ->> 'subject', p_send ->> 'body')
    returning id into v_message;
    update public.step_runs x set message_id = v_message where x.id = v_step;
  end if;
  return jsonb_build_object('go', true, 'step_run_id', v_step, 'message_id', v_message,
                            'first_sms', coalesce((v_gate ->> 'first_sms')::boolean, false), 'to', v_to);
end;
$$;
revoke execute on function public.engine_begin(bigint, bigint, timestamptz, text, int, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.engine_begin(bigint, bigint, timestamptz, text, int, text, jsonb) to service_role;

-- public.results_month: as in 20261015152741_monthly_results_fixes.sql (its newest body), with the F2-P change only.
create or replace function public.results_month(p_client_id bigint, p_month date) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  c public.clients;
  v_money boolean;
  v_status_only boolean;
  v_from timestamptz;
  v_to timestamptz;
  v_last date;
  v_leads jsonb;
  v_revenue jsonb;
  v_recovered jsonb;
  v_installments jsonb;
  v_done jsonb;
  v_funding jsonb;
begin
  if p_client_id is null or p_month is null or p_month <> date_trunc('month', p_month)::date then
    raise exception 'a month is given by its first day' using errcode = '22023';
  end if;
  if (select auth.role()) = 'service_role' then
    v_money := true;
  else
    perform private.require_client_access(p_client_id);
    v_money := p_client_id in (select private.money_client_ids());
  end if;
  select * into c from public.clients x where x.id = p_client_id;
  if not found then
    raise exception 'client not found' using errcode = '42501';
  end if;
  v_status_only := coalesce(c.pack_key in ('funding', 'credit-repair'), false);
  -- the client's local month, as instants
  v_from := p_month::timestamp at time zone c.timezone;
  v_to := (p_month + interval '1 month')::timestamp at time zone c.timezone;
  v_last := (p_month + interval '1 month' - interval '1 day')::date;

  -- Leads in: contacts made in the month that came in as leads, by the source saved on the contact (its first touch: Tasks 45/47 fill it
  -- from the UTM when no source was sent). As the dashboard counts new leads: an import is not a lead; nor is a lead tool's test lead.
  select jsonb_build_object('total', coalesce(sum(s.n), 0),
                            'sources', coalesce(jsonb_agg(jsonb_build_object('source', s.source, 'leads', s.n) order by s.n desc, s.source nulls last), '[]'))
  into v_leads
  from (select nullif(btrim(k.source), '') as source, count(*)::int as n
        from public.contacts k
        where k.client_id = p_client_id and k.imported_at is null and not ('test_lead' = any (k.tags))
          and k.created_at >= v_from and k.created_at < v_to
        group by 1) s;

  -- Revenue by source (money; not for a funding or credit-repair client, whose deal values stay off the board, EN159): the totals of the
  -- invoices paid in the month, by the source of the deal's contact (an installment takes its parent's deal; no deal, the invoice's own
  -- contact). A parent split into installments is left out: its installments are counted as each is paid (invoice_totals' rule).
  -- Ruling EN970 (F2-P): our own agency's funding client has them too (money readers only, as before)
  if v_money and (not v_status_only or private.own_funding_client(p_client_id)) then
    select jsonb_build_object('cents', coalesce(sum(r.cents), 0), 'invoices', coalesce(sum(r.n), 0),
                              'sources', coalesce(jsonb_agg(jsonb_build_object('source', r.source, 'cents', r.cents, 'invoices', r.n) order by r.cents desc, r.source nulls last), '[]'))
    into v_revenue
    from (select nullif(btrim(k.source), '') as source, sum(i.total_cents)::bigint as cents, count(*)::int as n
          from public.invoices i
          left join public.invoices par on par.id = i.installment_of
          left join public.opportunities o on o.id = coalesce(i.opportunity_id, par.opportunity_id)
          left join public.contacts k on k.id = coalesce(o.contact_id, i.contact_id, par.contact_id)
          where i.client_id = p_client_id and i.status = 'paid' and i.kind in ('invoice', 'payment_link')
            and i.paid_at >= v_from and i.paid_at < v_to
            and not exists (select 1 from public.invoices x where x.installment_of = i.id)
          group by 1) r;

    -- Money recovered (money): payment_summary's recovered_cents for the month, Task 24's rule as EN227 tightened it (payment_effects: a
    -- message from the invoice's run went before the payment); its payments counted by the same rule. Net of refunds, by payment time.
    -- Deposits and installments collected (money) are their own line, never summed into recovered (EN227): payments on an installment
    -- invoice (Task 35), net of refunds, the payments that counted, by payment time.
    select jsonb_build_object('cents', (select s.recovered_cents from public.payment_summary(p_client_id, p_month, v_last) s),
                              'payments', count(*) filter (where p.recovered_by_enrollment_id is not null)),
           jsonb_build_object('cents', coalesce(sum(p.amount_cents - p.refunded_cents) filter (where i.installment_of is not null), 0),
                              'payments', count(*) filter (where i.installment_of is not null))
    into v_recovered, v_installments
    from public.payments p
    left join public.invoices i on i.id = p.invoice_id
    where p.client_id = p_client_id and p.status in ('succeeded', 'partially_refunded', 'refunded')
      and p.paid_at >= v_from and p.paid_at < v_to;
  end if;

  -- Done for you: what the CRM did in the month without a person doing it.
  select jsonb_build_object(
           -- texts and emails to customers that workflows sent (accepted by the provider, or recorded for a demo client), test runs left out
           'messages', count(*),
           'texts', count(*) filter (where m.channel = 'sms'),
           -- one-to-one: the transactional ones (a reply, a reminder, a confirmation), the only ones Time given back counts (EN227 c)
           'messages_one_to_one', count(*) filter (where m.purpose = 'transactional'),
           -- missed calls answered: the runs of a workflow only a missed call starts (Task 93's text-back) that sent a text
           'text_back', count(distinct m.enrollment_id) filter (where m.channel = 'sms' and cardinality(w.trigger_kinds) > 0
                                                               and w.trigger_kinds <@ array['call.missed'])
         )
  into v_done
  from public.messages m
  join public.enrollments e on e.id = m.enrollment_id and not e.test
  join public.workflows w on w.id = e.workflow_id
  where m.client_id = p_client_id and m.enrollment_id is not null and m.direction = 'out' and m.contact_id is not null
    and m.purpose in ('marketing', 'transactional') and m.status in ('sent', 'delivered', 'demo')
    and m.created_at >= v_from and m.created_at < v_to;

  v_done := v_done || jsonb_build_object(
    -- review replies posted on Google through Trifecta (Task 31 audits each one; actor null when a workflow posted it)
    'review_replies', (select count(*) from public.audit_log a
                       where a.client_id = p_client_id and a.action = 'review.replied' and a.created_at >= v_from and a.created_at < v_to),
    'review_replies_auto', (select count(*) from public.audit_log a
                            where a.client_id = p_client_id and a.action = 'review.replied' and a.actor_user_id is null
                              and a.created_at >= v_from and a.created_at < v_to),
    -- messages a person approved at an approval step (Task 32), test runs left out
    'approvals', (select count(*) from public.enrollment_events v
                  where v.client_id = p_client_id and v.kind = 'approved' and not v.test and v.created_at >= v_from and v.created_at < v_to),
    -- appointments customers booked online (Calendly, Cal.com; Task 48), made in the month and not cancelled
    'appointments', (select count(*) from public.appointments a
                     where a.client_id = p_client_id and a.source in ('calendly', 'calcom') and a.status <> 'cancelled'
                       and a.created_at >= v_from and a.created_at < v_to));

  -- A funding client's results in its own words (Funding HQ's rules): applications in = deals made in the funding pipelines; funded =
  -- won funding deals by their funding date; fees collected (money) = funding_money_stats, by each fee's last payment date.
  if c.pack_key = 'funding' then
    select jsonb_build_object(
             'applications', count(*) filter (where o.created_at >= v_from and o.created_at < v_to),
             'funded', count(*) filter (where s.kind = 'won' and o.custom ->> 'funded_on' ~ '^\d{4}-\d{2}-\d{2}$'
                                          and pg_input_is_valid(o.custom ->> 'funded_on', 'date')
                                          and (o.custom ->> 'funded_on')::date between p_month and v_last),
             'fees_cents', case when v_money then (select f.fees_collected_cents from public.funding_money_stats(p_client_id, p_month, v_last) f) end)
    into v_funding
    from public.opportunities o
    join public.pipelines p on p.id = o.pipeline_id and p.key in ('business_funding', 'personal_funding')
    join public.pipeline_stages s on s.id = o.stage_id
    where o.client_id = p_client_id;
  end if;

  return jsonb_build_object('month', p_month, 'money', v_money, 'leads', v_leads, 'revenue', v_revenue, 'recovered', v_recovered, 'installments', v_installments,
                            'done', v_done, 'funding', v_funding);
end;
$$;
revoke execute on function public.results_month(bigint, date) from public, anon, authenticated, service_role;
grant execute on function public.results_month(bigint, date) to authenticated, service_role;

-- public.send_gate_preview: as in 20261011050752_workflow_test_log.sql (its newest body), with p_body (Ruling EN970, F2-P): a test run of a
-- workflow's text hands its body to the gate as engine_begin does ({"workflow_text": body}), so our own agency's funding client's test meets
-- the offer check as its run will; every other client's answer is as before (the gate reads it for that client only). A new argument, so the
-- old signature is dropped first (no overload).
drop function public.send_gate_preview(bigint, bigint, text, text, bigint, text, boolean, timestamptz);
create function public.send_gate_preview(p_client_id bigint, p_contact_id bigint, p_channel text, p_purpose text, p_workflow_id bigint,
                                         p_content_class text, p_send_anyway boolean default false, p_at timestamptz default null,
                                         p_body text default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  return private.send_gate(p_client_id, p_contact_id, p_channel, p_purpose, p_workflow_id, null, p_content_class, coalesce(p_send_anyway, false),
                           coalesce(p_at, now()), case when p_channel = 'sms' and p_body is not null then jsonb_build_object('workflow_text', p_body) end);
end;
$$;
revoke execute on function public.send_gate_preview(bigint, bigint, text, text, bigint, text, boolean, timestamptz, text) from public, anon, authenticated, service_role;
grant execute on function public.send_gate_preview(bigint, bigint, text, text, bigint, text, boolean, timestamptz, text) to authenticated;
