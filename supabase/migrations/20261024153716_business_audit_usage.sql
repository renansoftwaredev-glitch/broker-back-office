-- Audit Task 9 (audit spec §4.1, §5.6, §5.7, §5.10, §7, §12; plan refresh §T9): the Google usage meter and the place step.
--  * business_audit_usage: one row per agency, calendar month (UTC) and Places SKU, counting the live calls (spec §7 item 6). Owners and
--    admins read it (private.admin_agency_ids()); only business_audit_usage_add writes it, for a member who reaches the client.
--    No Places value is kept anywhere: only the count of calls.
--  * business_audits.city: the city the person typed ("Austin, TX"), for the Google search, the report's header and the assistant-answer
--    sample's location. Typed by a person, never copied from Google (spec §7).
--  * business_audit_start is re-created from its newest body (20261024011745_business_audit_cap_counts_deleted.sql) with two new
--    arguments, so the old signature is dropped (no overloads): p_city, and p_not_on_google, the person's "Not on Google" choice (Batch B
--    proposal 1). That choice is the person's observation, so it is stored (spec §5.7): the profile check is done with the lack
--    profile_not_found and its evidence (who searched and when); reviews and competitors stay skipped (NO_PLACE). A listing chosen and
--    "Not on Google" together are refused. With neither (nobody looked), the three checks stay skipped (NO_PLACE) as before.

alter table public.business_audits add column city text check (city is null or char_length(city) between 1 and 100);

create table public.business_audit_usage (
  agency_id bigint not null references public.agencies (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  -- the SKUs the live calls bill (refresh §2 V1, V2): finding the place, the listing's details, and the nearby places
  sku text not null check (sku in ('places_text_search_pro', 'places_details_enterprise', 'places_text_search_enterprise')),
  calls int not null default 0 check (calls >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (agency_id, month, sku)
);
create trigger set_updated_at before update on public.business_audit_usage for each row execute function private.set_updated_at();
alter table public.business_audit_usage enable row level security;
create policy business_audit_usage_select on public.business_audit_usage for select to authenticated
  using (agency_id = any (array(select private.admin_agency_ids())));
revoke all on public.business_audit_usage from public, anon, authenticated, service_role;
grant select on public.business_audit_usage to authenticated;
grant select, insert, update, delete on public.business_audit_usage to service_role;

-- One live Places call of the client's agency this month (UTC). A member who reaches the client (staff assigned to Trifecta's account
-- included); an unknown SKU is refused by the table's check (23514).
create function public.business_audit_usage_add(p_client_id bigint, p_sku text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  insert into public.business_audit_usage (agency_id, month, sku, calls)
  select c.agency_id, date_trunc('month', now(), 'UTC')::date, p_sku, 1 from public.clients c where c.id = p_client_id
  on conflict (agency_id, month, sku) do update set calls = public.business_audit_usage.calls + 1;
end;
$$;
revoke execute on function public.business_audit_usage_add(bigint, text) from public, anon;
grant execute on function public.business_audit_usage_add(bigint, text) to authenticated;

drop function public.business_audit_start(bigint, text, bigint, text, bigint, text, text);

create function public.business_audit_start(p_client_id bigint, p_url text, p_company_id bigint, p_company_name text, p_opportunity_id bigint,
                                            p_pack_key text, p_place_id text, p_city text, p_not_on_google boolean) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_client public.clients;
  v_demo boolean;
  v_host text;
  v_company_id bigint := p_company_id;
  v_company text;
  v_contact_id bigint;
  v_place text := nullif(btrim(coalesce(p_place_id, '')), '');
  v_city text := nullif(btrim(coalesce(p_city, '')), '');
  v_not_on_google boolean := coalesce(p_not_on_google, false);
  v_tz text;
  v_after_hours timestamptz;
  v_id bigint;
  v_evidence bigint;
  v_me uuid := (select auth.uid());
begin
  perform private.require_client_access(p_client_id);
  select * into v_client from public.clients c where c.id = p_client_id;
  if v_client.pack_key is distinct from 'ai-agency'
     or not coalesce((select p.internal from public.client_plans p where p.client_id = p_client_id), false) then
    raise exception 'Audits run in the agency''s own account.' using errcode = 'BA001';
  end if;
  -- the host, lower case, without www. (the action sends a normalised address; this guards the database itself)
  v_host := substring(lower(coalesce(p_url, '')) from '^https?://([a-z0-9.-]+)(?::[0-9]{1,5})?(?:[/?#]|$)');
  if v_host is null or position('.' in v_host) = 0 or length(p_url) > 2048 then
    raise exception 'Enter the website address, like https://example.com' using errcode = '22023';
  end if;
  v_host := regexp_replace(rtrim(v_host, '.'), '^www\.', '');
  if v_place is not null and v_not_on_google then
    raise exception 'Choose a Google listing or Not on Google, not both.' using errcode = '22023';
  end if;
  if char_length(v_city) > 100 then
    raise exception 'Enter the city in 100 characters or fewer.' using errcode = '22023';
  end if;
  -- one start at a time per agency, so the monthly count and the company lookup see each other
  perform pg_advisory_xact_lock(hashtextextended('business_audit_start:' || v_client.agency_id, 0));
  if exists (select 1 from public.business_audit_optouts o
             where o.agency_id = v_client.agency_id and (v_host = o.domain or v_host like ('%.' || o.domain))) then
    raise exception 'This site asked not to be read.' using errcode = 'BA002';
  end if;
  -- AUDIT_MONTHLY_CAP: 200 audits started this calendar month (UTC) across the agency's clients, the deleted ones too (their audit-log rows)
  if (select count(*) from public.business_audits a join public.clients c on c.id = a.client_id
      where c.agency_id = v_client.agency_id and a.started_at >= date_trunc('month', now(), 'UTC'))
     + (select count(*) from public.audit_log l
        where l.agency_id = v_client.agency_id and l.action = 'business_audit.deleted' and l.created_at >= date_trunc('month', now(), 'UTC')
          and (l.before ->> 'started_at')::timestamptz >= date_trunc('month', now(), 'UTC')) >= 200 then
    raise exception 'This month''s audit limit is reached.' using errcode = 'BA003';
  end if;

  -- the company: the one given, else this client's company with that domain, else a new one
  if v_company_id is not null then
    select c.name into v_company from public.companies c where c.id = v_company_id and c.client_id = p_client_id;
    if not found then
      raise exception 'Company not found.' using errcode = '23503';
    end if;
  else
    select c.id, c.name into v_company_id, v_company from public.companies c
    where c.client_id = p_client_id and regexp_replace(rtrim(lower(c.domain), '.'), '^www\.', '') = v_host order by c.id limit 1;
    if v_company_id is null then
      v_company := btrim(coalesce(p_company_name, ''));
      if v_company = '' or char_length(v_company) > 200 then
        raise exception 'Enter the business name.' using errcode = '22023';
      end if;
      insert into public.companies (client_id, name, domain) values (p_client_id, v_company, v_host) returning id into v_company_id;
    end if;
  end if;
  if p_opportunity_id is not null then
    select o.contact_id into v_contact_id from public.opportunities o where o.id = p_opportunity_id and o.client_id = p_client_id;
    if not found then
      raise exception 'Deal not found.' using errcode = '23503';
    end if;
  end if;

  v_demo := coalesce((select g.is_demo from public.agencies g where g.id = v_client.agency_id), false);
  begin
    insert into public.business_audits (client_id, company_id, opportunity_id, url, pack_key, place_id, city, status, requested_by)
    values (p_client_id, v_company_id, p_opportunity_id, p_url, nullif(p_pack_key, ''), v_place, v_city, case when v_demo then 'review' else 'running' end, v_me)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'An audit of this business is still running.' using errcode = 'BA004';
  end;

  -- the 14 checks (CHECK_KEYS): the automated ones queued for the worker, the person ones waiting, the live Google ones done (read when the
  -- page shows them) or skipped with no listing chosen; "Not on Google" makes the profile check done with its lack (below)
  insert into public.business_audit_checks (client_id, audit_id, check_key, status, reason_code)
  select p_client_id, v_id, k.key,
         case when k.key in ('response', 'ads') then 'person'
              when k.key = 'reviews' then case when v_place is null then 'skipped' else 'person' end
              when k.key = 'profile' and v_not_on_google then 'done'
              when k.key in ('profile', 'competitors') then case when v_place is null then 'skipped' else 'done' end
              when v_demo then 'skipped'
              else 'queued' end,
         case when k.key in ('response', 'ads') then null
              when k.key = 'reviews' then case when v_place is null then 'NO_PLACE' end
              when k.key = 'profile' and v_not_on_google then null
              when k.key in ('profile', 'competitors') then case when v_place is null then 'NO_PLACE' else 'LIVE' end
              when v_demo then 'DEMO' end
  from unnest(array['speed', 'search', 'answers', 'booking', 'response', 'reviews', 'profile', 'ads', 'social', 'competitors', 'tools', 'offers',
                    'basics', 'industry']) k (key);

  v_tz := coalesce(nullif(v_client.timezone, ''), 'UTC');
  -- "Not on Google": the person searched Google Maps and found no listing (spec §5.7); a fixed sentence, never the person's words
  if v_not_on_google then
    insert into public.business_audit_evidence (client_id, audit_id, check_key, kind, captured_at, note, recorded_by)
    values (p_client_id, v_id, 'profile', 'person', now(), 'Searched Google Maps for the business: no listing found', v_me)
    returning id into v_evidence;
    insert into public.business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at)
    values (p_client_id, v_id, v_company_id, 'profile', 'profile_not_found', 'lack', 2,
            format('We did not find your business on Google Maps when we searched on %s.', to_char((now() at time zone v_tz)::date, 'Mon FMDD, YYYY')),
            array[v_evidence], now());
  end if;

  -- the person tasks (spec §4.3), the caller's, on the deal; AFTER_HOURS_CALL_LOCAL: the next 7:30 pm in the account's time zone [A]
  v_after_hours := ((now() at time zone v_tz)::date + time '19:30') at time zone v_tz;
  if v_after_hours <= now() then
    v_after_hours := ((now() at time zone v_tz)::date + 1 + time '19:30') at time zone v_tz; -- past it today: tomorrow's
  end if;
  v_company := left(v_company, 80);
  insert into public.tasks (client_id, opportunity_id, title, due_at, assignee_user_id)
  select p_client_id, p_opportunity_id, format('Audit: %s (%s)', t.what, v_company), t.due, v_me
  from (values ('place a test call in business hours', now()),
               ('place a test call after hours', v_after_hours),
               ('check the Google reviews and replies', now()),
               ('check the ad libraries', now()),
               ('check the social profiles', now())) t (what, due)
  where t.what <> 'check the Google reviews and replies' or v_place is not null;

  if p_opportunity_id is not null then
    insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
    values (p_client_id, v_contact_id, p_opportunity_id, 'system', jsonb_build_object('text', 'Audit started'), v_me);
  end if;
  return v_id;
end;
$$;

revoke execute on function public.business_audit_start(bigint, text, bigint, text, bigint, text, text, text, boolean) from public, anon;
grant execute on function public.business_audit_start(bigint, text, bigint, text, bigint, text, text, text, boolean) to authenticated;
