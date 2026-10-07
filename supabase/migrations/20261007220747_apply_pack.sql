-- Apply an industry pack to a client (spec section 6), and create a client with its first location and pack.
-- Both functions are security invoker: row-level security decides what the caller may write, so a member
-- can only touch clients of their own agency, and only after MFA.

-- Copies a pack's pipelines, stages, fields, segments and tags onto a client. Additive and idempotent:
-- existing rows are never renamed, reordered or removed, so a client's edits survive a re-apply or a newer version.
-- Returns how many rows were added, e.g. {"pipelines":2,"stages":9,"fields":4,"segments":1,"tags":3}.
create function public.apply_pack(p_client_id bigint, p_pack_key text, p_pack_version int) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_def jsonb;
  v_tags text[];
  v_new_tags text[];
  v_pipelines int;
  v_stages int;
  v_fields int;
  v_segments int;
begin
  -- Lock the client row so two applies on one client run one after the other (tag_options is read-modify-write).
  -- Row-level security hides other agencies' clients, and clients the caller has no MFA access to, from this select.
  select tag_options into v_tags from public.clients where id = p_client_id for update;
  if not found then
    raise exception 'client not found';
  end if;

  select definition into v_def from public.packs where key = p_pack_key and version = p_pack_version;
  if not found then
    raise exception 'pack not found';
  end if;

  -- jsonb_array_elements is strict: a pack without that list yields no rows.
  insert into public.pipelines (client_id, key, name, position)
  select p_client_id, p.value ->> 'key', p.value ->> 'name', (p.ordinality - 1)::int
  from jsonb_array_elements(v_def -> 'pipelines') with ordinality p (value, ordinality)
  on conflict (client_id, key) do nothing;
  get diagnostics v_pipelines = row_count;

  insert into public.pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p_client_id, pl.id, s.value ->> 'key', s.value ->> 'name', (s.ordinality - 1)::int, s.value ->> 'kind'
  from jsonb_array_elements(v_def -> 'pipelines') p (value)
  cross join lateral jsonb_array_elements(p.value -> 'stages') with ordinality s (value, ordinality)
  join public.pipelines pl on pl.client_id = p_client_id and pl.key = p.value ->> 'key'
  on conflict (pipeline_id, key) do nothing;
  get diagnostics v_stages = row_count;

  insert into public.field_definitions (client_id, object, key, label, type, options, required, position)
  select p_client_id, f.value ->> 'object', f.value ->> 'key', f.value ->> 'label', f.value ->> 'type',
         f.value -> 'options', coalesce((f.value ->> 'required')::boolean, false), (f.ordinality - 1)::int
  from jsonb_array_elements(v_def -> 'fields') with ordinality f (value, ordinality)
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

  update public.clients
  set pack_key = p_pack_key, pack_version = p_pack_version, tag_options = tag_options || v_new_tags
  where id = p_client_id;

  return jsonb_build_object(
    'pipelines', v_pipelines, 'stages', v_stages, 'fields', v_fields, 'segments', v_segments,
    'tags', cardinality(v_new_tags));
end;
$$;

-- Creates a client, its first location (p_location keys: name, address, phone) and applies the pack, in one
-- transaction: any failure rolls everything back. Returns the new client's id.
create function public.create_client_with_pack(
  p_agency_id bigint, p_name text, p_timezone text, p_location jsonb, p_pack_key text, p_pack_version int)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_client_id bigint;
begin
  insert into public.clients (agency_id, name, timezone) values (p_agency_id, p_name, p_timezone);
  -- Not `returning id`: the select policy cannot see a row inserted by the statement that is returning it.
  v_client_id := currval(pg_get_serial_sequence('public.clients', 'id'));

  insert into public.locations (client_id, name, address, phone)
  values (v_client_id, p_location ->> 'name', p_location ->> 'address', p_location ->> 'phone');

  perform public.apply_pack(v_client_id, p_pack_key, p_pack_version);
  return v_client_id;
end;
$$;

-- currval needs select on the sequence (not usage, so callers still cannot draw ids from it).
grant select on sequence public.clients_id_seq to authenticated;

-- Functions are executable by PUBLIC (hence anon) unless revoked here; only signed-in users call these.
revoke execute on function public.apply_pack(bigint, text, int) from public, anon;
revoke execute on function public.create_client_with_pack(bigint, text, text, jsonb, text, int) from public, anon;
grant execute on function public.apply_pack(bigint, text, int) to authenticated;
grant execute on function public.create_client_with_pack(bigint, text, text, jsonb, text, int) to authenticated;
