-- QF-3 SA5 (QA-2 findings-access.md): an owner or admin could change a client's pack straight through the API
-- (PATCH /rest/v1/clients {"pack_key": ...}): the client kept the old pack's pipelines, workflows and gates. Now `authenticated` updates
-- only the client columns the app edits:
--   * tag_options (Settings, Tags: src/lib/actions/settings.ts);
--   * booking_url and review_url (Settings, Connections: src/lib/actions/connections.ts);
--   * calendar_timezone, calendar_week_start, calendar_slot_interval_min, calendar_google_busy, calendar_google_invite and
--     calendar_default_id (Calendar preferences: src/lib/actions/calendars.ts).
-- pack_key, pack_version and agency_id are not among them (nor name, timezone, status or the trash columns, which the definers write).
-- Inserts keep their grant (create_client_with_pack inserts as the member).
-- The one member path that sets a pack, apply_pack (security invoker, from create_client_with_pack), now sets it through
-- client_pack_mark: a definer for owners and admins of the client that sets a pack once (a client with another pack is refused, CR035)
-- and only raises the version. Called directly it adds nothing apply_pack does not already allow.

revoke update on public.clients from authenticated;
grant update (tag_options, booking_url, review_url, calendar_timezone, calendar_week_start, calendar_slot_interval_min, calendar_google_busy,
              calendar_google_invite, calendar_default_id) on public.clients to authenticated;

create function public.client_pack_mark(p_client_id bigint, p_pack_key text, p_pack_version int) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_key text;
begin
  perform private.require_client_admin(p_client_id);
  select c.pack_key into v_key from public.clients c where c.id = p_client_id for update;
  if v_key is not null and v_key <> p_pack_key then
    raise exception 'client already uses pack %', v_key using errcode = 'CR035';
  end if;
  if not exists (select 1 from public.packs p where p.key = p_pack_key and p.version = p_pack_version) then
    raise exception 'pack not found' using errcode = '22023';
  end if;
  update public.clients c set pack_key = p_pack_key, pack_version = greatest(c.pack_version, p_pack_version) where c.id = p_client_id;
end;
$$;
revoke execute on function public.client_pack_mark(bigint, text, int) from public, anon, authenticated, service_role;
grant execute on function public.client_pack_mark(bigint, text, int) to authenticated;

-- apply_pack, re-created from its newest body (20261022200537_calendars.sql) with one change: the pack through client_pack_mark.
create or replace function public.apply_pack(p_client_id bigint, p_pack_key text, p_pack_version int) returns jsonb
language plpgsql set search_path = ''
as $function$
declare
  v_def jsonb;
  v_pack_key text;
  v_tags text[];
  v_new_tags text[];
  v_next_pipeline int;
  v_pipelines int;
  v_stages int;
  v_fields int;
  v_segments int;
  v_key text;
  v_name text;
  v_definition jsonb;
  v_workflow_id bigint;
  v_updated_at timestamptz;
  v_email text;
  v_sms text;
  v_needs text[];
begin
  -- Lock the client row so two applies on one client run one after the other (tag_options is read-modify-write).
  -- Row-level security hides other agencies' clients, and clients the caller has no MFA access to, from this select.
  select pack_key, tag_options into v_pack_key, v_tags from public.clients where id = p_client_id for update;
  if not found then
    raise exception 'client not found';
  end if;

  select definition into v_def from public.packs where key = p_pack_key and version = p_pack_version;
  if not found then
    raise exception 'pack not found';
  end if;

  if v_pack_key is not null and v_pack_key <> p_pack_key then
    raise exception 'client already uses pack %', v_pack_key;
  end if;

  -- Each insert numbers only the rows it adds (the where not exists), after the list's current maximum.
  -- jsonb_array_elements is strict: a pack without that list yields no rows.
  select coalesce(max(position) + 1, 0) into v_next_pipeline from public.pipelines where client_id = p_client_id;

  insert into public.pipelines (client_id, key, name, position)
  select p_client_id, p.value ->> 'key', p.value ->> 'name',
         v_next_pipeline + (row_number() over (order by p.ordinality))::int - 1
  from jsonb_array_elements(v_def -> 'pipelines') with ordinality p (value, ordinality)
  where not exists (
    select 1 from public.pipelines e where e.client_id = p_client_id and e.key = p.value ->> 'key')
  on conflict (client_id, key) do nothing;
  get diagnostics v_pipelines = row_count;

  -- The checklist is copied like every other column: only for the stages this apply adds (ruling 19).
  insert into public.pipeline_stages (client_id, pipeline_id, key, name, position, kind, checklist)
  select p_client_id, pl.id, s.value ->> 'key', s.value ->> 'name',
         coalesce(m.next_position, 0) + (row_number() over (partition by pl.id order by s.ordinality))::int - 1,
         s.value ->> 'kind',
         v_def #> array['checklists', p.value ->> 'key', s.value ->> 'key']
  from jsonb_array_elements(v_def -> 'pipelines') p (value)
  cross join lateral jsonb_array_elements(p.value -> 'stages') with ordinality s (value, ordinality)
  join public.pipelines pl on pl.client_id = p_client_id and pl.key = p.value ->> 'key'
  left join lateral (
    select max(e.position) + 1 as next_position from public.pipeline_stages e where e.pipeline_id = pl.id) m on true
  where not exists (
    select 1 from public.pipeline_stages e where e.pipeline_id = pl.id and e.key = s.value ->> 'key')
  on conflict (pipeline_id, key) do nothing;
  get diagnostics v_stages = row_count;

  -- Workflow templates the client has none of yet, each published as version 1 and left switched off (engine Task 17). Its version's
  -- needs are the providers a publish would record (EN63): the template's needs (neededConnectors, filled by loadAllPacks) through
  -- connectionProviders' rule, with the client's sending settings (none yet: Google for email, Twilio for texts).
  select ms.email_provider, ms.sms_provider into v_email, v_sms from public.messaging_settings ms where ms.client_id = p_client_id;
  for v_key, v_name, v_definition, v_needs in
    select t.key, t.value ->> 'name', t.value -> 'definition',
           array(select distinct x.provider collate "C"
                 from (select case n.need
                                when 'email_provider' then case v_email when 'microsoft' then 'microsoft' when 'resend' then 'resend' else 'google' end
                                when 'sms_provider' then coalesce(v_sms, 'twilio')
                                -- not connections: core and webhooks; payments, calendars and e-signatures join when their tasks build them
                                when 'core' then null when 'webhooks' then null
                                when 'payment_provider' then null when 'calendar_provider' then null when 'esign_provider' then null
                                else n.need
                              end as provider
                       from jsonb_array_elements_text(coalesce(t.value -> 'needs', '[]')) n (need)) x
                 where x.provider is not null
                 order by 1)
    from jsonb_each(coalesce(v_def -> 'workflows', '{}')) t
    where not exists (select 1 from public.workflows w where w.client_id = p_client_id and w.key = t.key)
    order by t.key
  loop
    insert into public.workflows (client_id, key, name, draft) values (p_client_id, v_key, v_name, v_definition)
    returning id, updated_at into v_workflow_id, v_updated_at;
    perform public.workflow_publish(v_workflow_id, v_updated_at, v_needs);
  end loop;

  -- Task R4a-2: the pack's saved replies the client has none of by that name yet
  insert into public.snippets (client_id, folder, name, body, channel)
  select p_client_id, s.value ->> 'folder', s.value ->> 'name', s.value ->> 'body', coalesce(s.value ->> 'channel', 'any')
  from jsonb_array_elements(coalesce(v_def -> 'snippets', '[]')) s (value)
  on conflict (client_id, name) do nothing;

  -- Fields: an object with no fields yet keeps the pack's array index; otherwise new fields follow its last one.
  insert into public.field_definitions (client_id, object, key, label, type, options, required, position)
  select p_client_id, f.value ->> 'object', f.value ->> 'key', f.value ->> 'label', f.value ->> 'type',
         f.value -> 'options', coalesce((f.value ->> 'required')::boolean, false),
         case when m.next_position is null then (f.ordinality - 1)::int
              else m.next_position + (row_number() over (partition by f.value ->> 'object' order by f.ordinality))::int - 1
         end
  from jsonb_array_elements(v_def -> 'fields') with ordinality f (value, ordinality)
  left join lateral (
    select max(e.position) + 1 as next_position
    from public.field_definitions e where e.client_id = p_client_id and e.object = f.value ->> 'object') m on true
  where not exists (
    select 1 from public.field_definitions e
    where e.client_id = p_client_id and e.object = f.value ->> 'object' and e.key = f.value ->> 'key')
  on conflict (client_id, object, key) do nothing;
  get diagnostics v_fields = row_count;

  insert into public.segments (client_id, key, name, filter)
  select p_client_id, s.value ->> 'key', s.value ->> 'name', coalesce(s.value -> 'filter', '{}')
  from jsonb_array_elements(v_def -> 'segments') s (value)
  on conflict (client_id, key) do nothing;
  get diagnostics v_segments = row_count;

  -- Tags the client lacks, once each, in pack order.
  select coalesce(array_agg(t.tag order by t.first_at), '{}') into v_new_tags
  from (
    select e.tag, min(e.n) as first_at
    from jsonb_array_elements_text(v_def -> 'tags') with ordinality e (tag, n)
    where e.tag <> all (v_tags)
    group by e.tag) t;

  -- QF-3 SA5: members may not update a client's pack columns, so the pack is set through client_pack_mark (owners and admins; set once,
  -- the version only up); the tags as before. greatest() skips nulls, so a client without a pack takes p_pack_version.
  perform public.client_pack_mark(p_client_id, p_pack_key, p_pack_version);
  if cardinality(v_new_tags) > 0 then
    update public.clients set tag_options = tag_options || v_new_tags where id = p_client_id;
  end if;

  -- Task R5a-1: the pack's services and its "Book a visit" calendar, once the client is on the pack
  if jsonb_typeof(v_def -> 'services') = 'array' and jsonb_array_length(v_def -> 'services') > 0 then
    perform public.apply_pack_services(p_client_id, p_pack_key, p_pack_version);
  end if;

  return jsonb_build_object(
    'pipelines', v_pipelines, 'stages', v_stages, 'fields', v_fields, 'segments', v_segments,
    'tags', cardinality(v_new_tags));
end;
$function$;
revoke execute on function public.apply_pack(bigint, text, int) from public, anon;
grant execute on function public.apply_pack(bigint, text, int) to authenticated;
