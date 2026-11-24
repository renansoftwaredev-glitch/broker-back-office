-- Task C608 (rulings EN1005, EN1006): a typed demo prospect is our own agency's only, and the knowledge re-read knows the client's pack.
--  * Security check F1 of ES-2a fix round 4b: any agency owner could mark one of their own clients internal (client_internal_set) and save it
--    as a typed demo prospect, so that client's signers saw their codes on screen (public.client_code_shown). The demo line is Trifecta's
--    own agency's only (D-a): private.platform_settings.own_agency_id, as private.is_trifecta_account reads it, through
--    private.is_own_agency_client (never a demo agency; nobody while own_agency_id is unset, so it fails closed).
--    - demo_prospect_save: the live body (pg_get_functiondef after 20261123020000), with that test added to D-a's refusal (marked C608).
--    - client_code_shown: the live body (20261122240200), its typed-demo half counted only for our own agency's client; the demo agency's
--      half as it is. A demo_prospects row another agency already holds no longer shows a code.
--    Grants as they are now: CREATE OR REPLACE keeps them (save: authenticated; client_code_shown: the service role's only).
--  * C600 fix 2b left the re-read (src/lib/receptionist/knowledge-refresh.ts) without the client's pack, so it checked every page as a
--    funding client's and could drop an hvac page's "a 50k BTU unit" sentence. receptionist_knowledge_refresh_claim: the live body
--    (20261122104608), also answering the client's pack_key. A new column changes the return type, so it is dropped and created, with its
--    grant put back (the service role's only).

-- ---------------------------------------------------------------- the demo line's save

CREATE OR REPLACE FUNCTION public.demo_prospect_save(p_client_id bigint, p_business_name text, p_business_phone text, p_website text, p_trade text, p_area text, p_fee_cents integer, p_fee_label text, p_urgent_words text[], p_on_call_phone text, p_timezone text, p_calendar_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := (select auth.uid());
  v_agency_id bigint;
  v_id bigint;
begin
  perform private.require_client_access(p_client_id);
  select c.agency_id into v_agency_id from public.clients c where c.id = p_client_id;
  if v_agency_id not in (select private.agency_ids_with_role(array['owner'])) then
    raise exception 'Only an agency owner can set up the demo line.' using errcode = 'DM001';
  end if;
  -- D-a: in the agency's own account, on a client marked as Trifecta's own (never billed), never the demo workspace
  -- C608: and only in Trifecta's own agency (own_agency_id; nobody while it is unset)
  if exists (select 1 from public.agencies a where a.id = v_agency_id and a.is_demo)
     or not private.is_own_agency_client(p_client_id)
     or not coalesce((select p.internal from public.client_plans p where p.client_id = p_client_id), false) then
    raise exception 'a demo prospect needs a client of Trifecta''s own agency marked as its own, outside the demo workspace' using errcode = '22023';
  end if;
  if p_timezone is null or not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = p_timezone) then
    raise exception 'not a time zone' using errcode = '22023';
  end if;
  if p_calendar_id is not null
     and not exists (select 1 from public.calendars k where k.id = p_calendar_id and k.client_id = p_client_id and k.active
                     and k.type in ('personal', 'round_robin', 'service_menu')) then
    raise exception 'calendar not found' using errcode = 'P0002';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('demo_prospects:' || v_agency_id, 0));
  insert into public.demo_prospects as d (agency_id, client_id, business_name, business_phone, website, trade, area, fee_cents, fee_label,
                                          urgent_words, on_call_phone, timezone, created_by)
  values (v_agency_id, p_client_id, btrim(p_business_name), nullif(btrim(p_business_phone), ''), nullif(btrim(p_website), ''), p_trade,
          nullif(btrim(p_area), ''), p_fee_cents, p_fee_label,
          array(select btrim(w) from unnest(coalesce(p_urgent_words, '{}')) with ordinality u (w, n) where btrim(w) <> '' order by n),
          nullif(btrim(p_on_call_phone), ''), p_timezone, v_user)
  on conflict (client_id) do update set
    business_name = excluded.business_name, business_phone = excluded.business_phone, website = excluded.website, trade = excluded.trade,
    area = excluded.area, fee_cents = excluded.fee_cents, fee_label = excluded.fee_label, urgent_words = excluded.urgent_words,
    on_call_phone = excluded.on_call_phone, timezone = excluded.timezone
  returning d.id into v_id;

  if p_calendar_id is not null then
    -- D-e 2: the receptionist's settings for the typed chat; go-live (RXc-3) stays the only way to status live
    insert into public.receptionist_settings as r (client_id, template_key, allowed_calendars, allowed_fields, on_call, message_to)
    values (p_client_id, case when p_trade in ('hvac', 'plumbing', 'roofing') then p_trade else 'generic' end, array[p_calendar_id],
            array['contact.first_name', 'contact.last_name'], array[v_user], v_user)
    on conflict (client_id) do update set
      template_key = excluded.template_key, allowed_calendars = excluded.allowed_calendars, allowed_fields = excluded.allowed_fields,
      on_call = excluded.on_call, message_to = excluded.message_to;
    update public.demo_prospects d set live = false where d.agency_id = v_agency_id and d.live and d.id <> v_id;
    update public.demo_prospects d set live = true where d.id = v_id and not d.live;
  end if;
  return v_id;
end;
$function$;

-- ---------------------------------------------------------------- the on-screen code

CREATE OR REPLACE FUNCTION public.client_code_shown(p_client_id bigint)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- C608: a typed demo client counts only in our own agency; the demo agency's clients as before
  select (exists (select 1 from public.demo_prospects d where d.client_id = p_client_id) and private.is_own_agency_client(p_client_id))
      or exists (select 1 from public.clients c join public.agencies g on g.id = c.agency_id where c.id = p_client_id and g.is_demo);
$function$;

-- ---------------------------------------------------------------- the knowledge re-read's claim

drop function public.receptionist_knowledge_refresh_claim(int);
create function public.receptionist_knowledge_refresh_claim(p_limit int)
returns table (id bigint, client_id bigint, source_url text, business text, pack_key text)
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
  returning k.id, k.client_id, k.source_url, c.name, c.pack_key -- C608: the pack, so the re-read checks a bare figure only on funding
$$;
revoke execute on function public.receptionist_knowledge_refresh_claim(int) from public, anon, authenticated, service_role;
grant execute on function public.receptionist_knowledge_refresh_claim(int) to service_role;
