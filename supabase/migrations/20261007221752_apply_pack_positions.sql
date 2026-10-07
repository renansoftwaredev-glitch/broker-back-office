-- Fixes to apply_pack (review of the first version):
-- 1. Positions. A re-apply (a newer pack version) used the pack's array index for new rows while old rows kept their
--    positions, so rows could tie. Rows added now go after the current maximum of their list (pipelines of a client,
--    stages of a pipeline, fields of an object), in pack order. When the list is empty, the pack's array index is kept.
-- 2. A client that already uses a pack cannot take a different pack key.
-- 3. pack_version never goes down: re-applying an older version keeps the newer number.
-- 4. API roles lose UPDATE (setval) on public sequences. create_client_with_pack only needs SELECT on clients_id_seq.
-- create or replace keeps the grants made in the previous migration.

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

  insert into public.pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p_client_id, pl.id, s.value ->> 'key', s.value ->> 'name',
         coalesce(m.next_position, 0) + (row_number() over (partition by pl.id order by s.ordinality))::int - 1,
         s.value ->> 'kind'
  from jsonb_array_elements(v_def -> 'pipelines') p (value)
  cross join lateral jsonb_array_elements(p.value -> 'stages') with ordinality s (value, ordinality)
  join public.pipelines pl on pl.client_id = p_client_id and pl.key = p.value ->> 'key'
  left join lateral (
    select max(e.position) + 1 as next_position from public.pipeline_stages e where e.pipeline_id = pl.id) m on true
  where not exists (
    select 1 from public.pipeline_stages e where e.pipeline_id = pl.id and e.key = s.value ->> 'key')
  on conflict (pipeline_id, key) do nothing;
  get diagnostics v_stages = row_count;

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

-- The default privileges of the Supabase image left API roles UPDATE (setval) on every public sequence. None of
-- them needs it: inserts into identity columns draw ids without sequence privileges. service_role keeps its access.
revoke update on all sequences in schema public from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
