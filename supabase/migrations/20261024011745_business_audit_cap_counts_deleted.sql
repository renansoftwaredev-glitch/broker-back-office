-- Audit Batch B fix round 1, M8: deleting audits frees no room under the monthly cap (AUDIT_MONTHLY_CAP, 200 a month per agency, BA003).
--  * business_audit_delete keeps the audit's start in its audit-log row (before: {"started_at": ...});
--  * business_audit_start counts this month's audits as the ones kept plus the ones deleted this month that were started this month.
-- Both are re-created from their newest bodies (business_audit_start: 20261024011625_business_audit_after_hours_due.sql;
-- business_audit_delete: 20261023033540_business_audit_functions.sql) with only that change; the grants are restated.
-- ponytail: an audit removed with its whole client (a client purge) leaves no log row and frees its room; own accounts are not purged.

create or replace function public.business_audit_start(p_client_id bigint, p_url text, p_company_id bigint, p_company_name text, p_opportunity_id bigint,
                                            p_pack_key text, p_place_id text) returns bigint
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
  v_tz text;
  v_after_hours timestamptz;
  v_id bigint;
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
    insert into public.business_audits (client_id, company_id, opportunity_id, url, pack_key, place_id, status, requested_by)
    values (p_client_id, v_company_id, p_opportunity_id, p_url, nullif(p_pack_key, ''), v_place, case when v_demo then 'review' else 'running' end, v_me)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'An audit of this business is still running.' using errcode = 'BA004';
  end;

  -- the 14 checks (CHECK_KEYS): the automated ones queued for the worker, the person ones waiting, the live Google ones done (read when the
  -- page shows them) or skipped with no listing chosen
  insert into public.business_audit_checks (client_id, audit_id, check_key, status, reason_code)
  select p_client_id, v_id, k.key,
         case when k.key in ('response', 'ads') then 'person'
              when k.key = 'reviews' then case when v_place is null then 'skipped' else 'person' end
              when k.key in ('profile', 'competitors') then case when v_place is null then 'skipped' else 'done' end
              when v_demo then 'skipped'
              else 'queued' end,
         case when k.key in ('response', 'ads') then null
              when k.key = 'reviews' then case when v_place is null then 'NO_PLACE' end
              when k.key in ('profile', 'competitors') then case when v_place is null then 'NO_PLACE' else 'LIVE' end
              when v_demo then 'DEMO' end
  from unnest(array['speed', 'search', 'answers', 'booking', 'response', 'reviews', 'profile', 'ads', 'social', 'competitors', 'tools', 'offers',
                    'basics', 'industry']) k (key);

  -- the person tasks (spec §4.3), the caller's, on the deal; AFTER_HOURS_CALL_LOCAL: the next 7:30 pm in the account's time zone [A]
  v_tz := coalesce(nullif(v_client.timezone, ''), 'UTC');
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

-- Owners and admins (CR007). Its evidence files are removed by the retention pass (Task 15). The log row keeps when it started, so the
-- monthly cap still counts it.
create or replace function public.business_audit_delete(p_client_id bigint, p_audit_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_started timestamptz;
begin
  perform private.require_client_admin(p_client_id);
  delete from public.business_audits a where a.id = p_audit_id and a.client_id = p_client_id returning a.started_at into v_started;
  if found then
    perform private.audit((select c.agency_id from public.clients c where c.id = p_client_id), p_client_id, 'business_audit.deleted', 'business_audit',
                          p_audit_id::text, jsonb_build_object('started_at', v_started), null, (select auth.uid()));
  end if;
end;
$$;

revoke execute on function public.business_audit_start(bigint, text, bigint, text, bigint, text, text) from public, anon;
revoke execute on function public.business_audit_delete(bigint, bigint) from public, anon;
grant execute on function public.business_audit_start(bigint, text, bigint, text, bigint, text, text) to authenticated;
grant execute on function public.business_audit_delete(bigint, bigint) to authenticated;
