-- Automation engine Task 17, fix round 1. EN13: this migration is re-stamped before the engine merges.
--  1. EN63: an installed template's version records the providers a publish of it would record, not '{}', so switching it on arms Task
--     16's broken-connection reason. apply_pack is re-created from 20261011084116_apply_pack_workflows.sql (the newest) with one change:
--     it reads the client's sending settings once and passes each template's needs, mapped by connectionProviders' rule
--     (src/lib/automation/needs.ts: email -> the sender's connection, Google when none is chosen; texts -> the SMS provider, Twilio when
--     none; core, webhooks, payments, calendars and e-signatures are not connections), to workflow_publish. The template's needs are
--     neededConnectors of its definition, filled in by loadAllPacks when the pack is seeded. Grants restated.
--  2. Set-aside events follow EN51: a set-aside lead.received or webhook.received event whose match has created: true also counts for a
--     workflow that starts on contact.created, in hq_engine_problems (so agency_hq_summary and workflow_problems, which read it) and in
--     the run log's workflow_set_aside_events. Both re-created from their newest bodies (20261011080303_hq_problems_fixes.sql,
--     20261011041628_workflow_test_log.sql) with only that predicate; same signatures, so create or replace; grants restated.

create or replace function public.apply_pack(p_client_id bigint, p_pack_key text, p_pack_version int) returns jsonb
language plpgsql
set search_path = ''
as $$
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

  -- greatest() skips nulls, so a client without a pack takes p_pack_version.
  update public.clients
  set pack_key = p_pack_key,
      pack_version = greatest(pack_version, p_pack_version),
      tag_options = tag_options || v_new_tags
  where id = p_client_id;

  return jsonb_build_object(
    'pipelines', v_pipelines, 'stages', v_stages, 'fields', v_fields, 'segments', v_segments,
    'tags', cardinality(v_new_tags));
end;
$$;
revoke execute on function public.apply_pack(bigint, text, int) from public, anon;
grant execute on function public.apply_pack(bigint, text, int) to authenticated;

create or replace function public.hq_engine_problems() returns table (client_id bigint, workflow_id bigint, reason text, problems int)
language sql stable security definer set search_path = ''
as $$
  select x.client_id, x.workflow_id, x.reason, count(*)::int
  from (
    -- Test runs are written completed by workflow_test_log today, so none is active; the filter keeps it that way if that changes.
    select s.client_id, s.workflow_id, 'stalled' as reason
    from private.engine_stalled_runs s
    join public.enrollments e on e.id = s.enrollment_id
    join public.workflows w on w.client_id = s.client_id and w.id = s.workflow_id
    where not e.test and w.deleted_at is null
    union all
    select a.client_id, w.id, 'set_aside'
    from private.automation_events a
    join public.workflows w on w.client_id = a.client_id
     and (a.kind = any (w.trigger_kinds)
          -- EN51, as engine_match_events: a delivery that made its contact was also meant for "Contact created"
          or a.kind in ('lead.received', 'webhook.received') and a.payload #> '{match,created}' = 'true'::jsonb
             and 'contact.created' = any (w.trigger_kinds))
    where a.error_code is not null and a.processed_at >= now() - interval '24 hours' and w.deleted_at is null
      and (a.kind <> 'manual' or a.payload -> 'match' ->> 'workflow_id' = w.id::text)
  ) x
  where x.client_id = any (array(select private.accessible_client_ids()))
  group by x.client_id, x.workflow_id, x.reason;
$$;
revoke execute on function public.hq_engine_problems() from public, anon, service_role;
grant execute on function public.hq_engine_problems() to authenticated; -- agency_hq_summary and workflow_problems run as the caller

create or replace function public.workflow_set_aside_events(p_workflow_id bigint)
returns table (id bigint, kind text, error_code text, created_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_kinds text[];
begin
  select w.client_id, w.trigger_kinds into v_client, v_kinds from public.workflows w where w.id = p_workflow_id;
  if v_client is null then
    raise exception 'client not found' using errcode = '42501';
  end if;
  perform private.require_client_access(v_client);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  -- a manual start names its workflow (Task 6), so one set aside shows only on that workflow
  return query
    select a.id, a.kind, a.error_code, a.created_at
    from private.automation_events a
    where a.client_id = v_client and a.error_code is not null
      and (a.kind = any (v_kinds)
           -- EN51, as engine_match_events: a delivery that made its contact was also meant for "Contact created"
           or a.kind in ('lead.received', 'webhook.received') and a.payload #> '{match,created}' = 'true'::jsonb
              and 'contact.created' = any (v_kinds))
      and (a.kind <> 'manual' or a.payload -> 'match' ->> 'workflow_id' = p_workflow_id::text)
    order by a.created_at desc, a.id desc
    limit 50;
end;
$$;
revoke execute on function public.workflow_set_aside_events(bigint) from public, anon;
grant execute on function public.workflow_set_aside_events(bigint) to authenticated;
