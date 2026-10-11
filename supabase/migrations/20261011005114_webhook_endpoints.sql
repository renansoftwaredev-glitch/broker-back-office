-- Webhooks in (engine Task 11), plus two Task 10 re-review nits. EN13: this migration is re-stamped before the engine merges.
--  * public.webhook_endpoints: one row per inbound endpoint (a public id in its address) or outbound target (an https URL, Task 12).
--    Members read; owners and admins edit through column grants and delete; nobody inserts but webhook_endpoint_create. The signing
--    secret lives in Vault as conn_hook_<id> (Task 5's connection_secret_store/read name rule), never in the table. Deleting an
--    endpoint deletes its secret and writes webhook.deleted with the id only: an outbound URL can carry a secret path, so no URL is
--    ever audited.
--  * webhook_endpoint_create / webhook_endpoint_rotate (owners and admins, after MFA): the only times a secret leaves the database.
--  * webhook_endpoint_resolve (service role): the route's lookup of an endpoint and its client by public id (ruling 53's exception);
--    everything after it goes through scopedDb. It also returns the endpoint's name and lead flag, which the route needs (consent
--    source, event kind), so one lookup serves the whole delivery.
--  * private.engine_maintenance, re-created from 20261011002348_engine_cron_fixes.sql (the newest): the partition-drop block also
--    catches deadlock_detected. The revokes of engine_maintenance and enrollments_act are restated (rule: revokes restated on re-create).

-- ---------------------------------------------------------------- webhook_endpoints

create table public.webhook_endpoints (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  direction text not null check (direction in ('in', 'out')),
  name text not null check (char_length(name) between 1 and 80),
  -- in: the address /api/hooks/in/<public_id>, 24 base64url characters (144 random bits)
  public_id text unique check (public_id is null or public_id ~ '^[A-Za-z0-9_-]{24}$'),
  -- out: where Task 12 posts
  url text check (url is null or (url ~ '^https://' and char_length(url) <= 2048)),
  preset text check (preset is null or preset ~ '^[a-z][a-z0-9_]{0,39}$'),
  auth_mode text not null default 'standard' check (auth_mode in ('standard', 'header_key', 'payload_key')),
  -- a header name the route can read (Headers.get refuses anything else)
  header_name text check (header_name is null or header_name ~ '^[A-Za-z][A-Za-z0-9-]{0,63}$'),
  payload_key_path text check (payload_key_path is null or char_length(payload_key_path) between 1 and 200),
  id_path text check (id_path is null or char_length(id_path) between 1 and 200),
  mapping jsonb not null default '{}' check (jsonb_typeof(mapping) = 'object'),
  field_list text[] not null default '{}',
  enabled boolean not null default true,
  -- a lead source emits lead.received ("New lead"); any other endpoint emits webhook.received
  lead_source boolean not null default true,
  -- its own Vault secret only, so deleting a row can never delete another secret
  vault_secret_name text,
  -- the last delivery's time and HTTP status, inbound or outbound (GHL row Q2); written by the service role only
  last_delivery_at timestamptz,
  last_status int check (last_status is null or last_status between 100 and 599),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((direction = 'in') = (public_id is not null)),
  check ((direction = 'out') = (url is not null)),
  check (vault_secret_name is null or vault_secret_name = 'conn_hook_' || id)
);
create index webhook_endpoints_client_id_idx on public.webhook_endpoints (client_id);

create trigger set_updated_at before update on public.webhook_endpoints for each row execute function private.set_updated_at();

alter table public.webhook_endpoints enable row level security;

revoke all on public.webhook_endpoints from anon, authenticated, service_role;
grant select, delete on public.webhook_endpoints to authenticated;
grant update (name, url, mapping, field_list, enabled, header_name, payload_key_path, id_path) on public.webhook_endpoints to authenticated;
grant select, insert, update, delete on public.webhook_endpoints to service_role;

create policy webhook_endpoints_select on public.webhook_endpoints for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy webhook_endpoints_update on public.webhook_endpoints for update to authenticated
  using (client_id = any (array(select private.admin_client_ids())))
  with check (client_id = any (array(select private.admin_client_ids())));
create policy webhook_endpoints_delete on public.webhook_endpoints for delete to authenticated
  using (client_id = any (array(select private.admin_client_ids())));

-- The delete_connection_secret pattern. Security definer, owned by postgres: vault and audit_log are closed to the roles that delete
-- endpoints. Removes the secret whoever deletes the row (an admin, or the cascade of a client delete); audits only a delete of the
-- endpoint itself (when the client is going too, its client.deleted row covers it, and its agency may be going with it).
create function private.webhook_endpoint_deleted() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from vault.secrets s where s.name = 'conn_hook_' || old.id;
  perform private.audit(c.agency_id, c.id, 'webhook.deleted', 'webhook_endpoint', old.id::text, null, null, (select auth.uid()))
  from public.clients c
  where c.id = old.client_id;
  return old;
end;
$$;
revoke execute on function private.webhook_endpoint_deleted() from public, anon, authenticated, service_role;

create trigger webhook_endpoint_deleted after delete on public.webhook_endpoints
  for each row execute function private.webhook_endpoint_deleted();

-- ---------------------------------------------------------------- functions

-- Owners and admins, after MFA. Makes the endpoint and its secret, and returns the secret: the only time it leaves the database (the
-- page shows it once). An inbound endpoint gets a public id for its address; an outbound one keeps its https URL (the table's checks
-- refuse anything else, 23514).
create function public.webhook_endpoint_create(p_client_id bigint, p_direction text, p_name text, p_url text default null, p_preset text default null)
returns table (id bigint, public_id text, secret text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
  v_public_id text;
  v_secret text := 'whsec_' || encode(extensions.gen_random_bytes(32), 'base64');
begin
  perform private.require_client_admin(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  if p_direction = 'in' then
    v_public_id := translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_');
  end if;
  insert into public.webhook_endpoints as e (client_id, direction, name, public_id, url, preset)
  values (p_client_id, p_direction, p_name, v_public_id, p_url, p_preset)
  returning e.id into v_id;
  update public.webhook_endpoints e set vault_secret_name = 'conn_hook_' || v_id where e.id = v_id;
  perform public.connection_secret_store(p_client_id, 'conn_hook_' || v_id, v_secret);
  perform private.audit(c.agency_id, c.id, 'webhook.created', 'webhook_endpoint', v_id::text, null, jsonb_build_object('direction', p_direction),
                        (select auth.uid()))
  from public.clients c
  where c.id = p_client_id;
  return query select v_id, v_public_id, v_secret;
end;
$$;

-- Owners and admins, after MFA: a new secret replaces the old one at once (senders using the old one get 401 from now on).
create function public.webhook_endpoint_rotate(p_id bigint) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_secret text := 'whsec_' || encode(extensions.gen_random_bytes(32), 'base64');
begin
  select e.client_id into v_client_id from public.webhook_endpoints e where e.id = p_id;
  perform private.require_client_admin(v_client_id); -- null (no such endpoint) is refused like a client out of reach
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  -- a delete of the endpoint waits, then deletes the new secret with the row
  perform 1 from public.webhook_endpoints e where e.id = p_id for update;
  if not found then
    raise exception 'client not found' using errcode = '42501';
  end if;
  perform public.connection_secret_store(v_client_id, 'conn_hook_' || p_id, v_secret);
  perform private.audit(c.agency_id, c.id, 'webhook.rotated', 'webhook_endpoint', p_id::text, null, null, (select auth.uid()))
  from public.clients c
  where c.id = v_client_id;
  return v_secret;
end;
$$;

-- The webhook route's lookup (service role): the inbound endpoint with this public id, and its client. Invoker: the service role reads
-- the table itself, and no other role is granted.
create function public.webhook_endpoint_resolve(p_public_id text)
returns table (id bigint, client_id bigint, enabled boolean, auth_mode text, header_name text, payload_key_path text, id_path text, mapping jsonb,
               preset text, name text, lead_source boolean)
language sql stable set search_path = ''
as $$
  select e.id, e.client_id, e.enabled, e.auth_mode, e.header_name, e.payload_key_path, e.id_path, e.mapping, e.preset, e.name, e.lead_source
  from public.webhook_endpoints e
  where e.public_id = p_public_id and e.direction = 'in';
$$;

revoke execute on function public.webhook_endpoint_create(bigint, text, text, text, text), public.webhook_endpoint_rotate(bigint) from public, anon;
grant execute on function public.webhook_endpoint_create(bigint, text, text, text, text), public.webhook_endpoint_rotate(bigint) to authenticated, service_role;
revoke execute on function public.webhook_endpoint_resolve(text) from public, anon, authenticated;
grant execute on function public.webhook_endpoint_resolve(text) to service_role;

-- ---------------------------------------------------------------- Task 10 re-review nits (carry 11)

-- As in 20261011002348_engine_cron_fixes.sql, with deadlock_detected caught beside lock_not_available: a drop that deadlocks with a
-- step's history write is a busy night too, and the rest of the night's work is kept.
create or replace function private.engine_maintenance() returns void
language plpgsql set search_path = ''
as $$
declare
  v_name text;
  v_timeout text := current_setting('lock_timeout');
begin
  perform private.ensure_event_partitions(2);

  -- run history, 13 months (Decision 5): rows that landed in the default partition (a month that had none yet) go by their own date;
  -- whole monthly partitions go last (below)
  delete from private.enrollment_events_default d where d.created_at < now() - interval '13 months';

  -- messages, 13 months; a status-only (funding, credit-repair) client's, 5 years
  delete from public.messages m
  where m.created_at < now() - interval '13 months'
    and (m.created_at < now() - interval '5 years' or not private.status_only_sms(m.client_id));

  -- the event queue (spec §4.7): matched or set-aside events go 7 days after; one still waiting keeps only its match keys after 7 days
  delete from private.automation_events a where a.processed_at < now() - interval '7 days';
  update private.automation_events a set payload = jsonb_build_object('match', coalesce(a.payload -> 'match', '{}'::jsonb))
  where a.processed_at is null and a.created_at < now() - interval '7 days' and a.payload - 'match' <> '{}'::jsonb;

  -- pg_cron's own run history, which it never cleans (a 30-second tick adds 2,880 rows a day)
  delete from cron.job_run_details d where d.end_time < now() - interval '7 days';

  -- Last, so its lock is held for the shortest time: a monthly partition goes once its whole month is older than 13 months. Dropping one
  -- takes an ACCESS EXCLUSIVE lock on enrollment_events, which every step's history line needs; when the table is busy for 5 seconds, or
  -- the drop deadlocks with a step, the drops wait for the next night and the work above is kept.
  perform set_config('lock_timeout', '5s', true);
  begin
    for v_name in
      select c.relname
      from pg_catalog.pg_inherits i
      join pg_catalog.pg_class c on c.oid = i.inhrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where i.inhparent = 'public.enrollment_events'::regclass and n.nspname = 'private' and c.relname ~ '^enrollment_events_[0-9]{4}_[0-9]{2}$'
        and ((to_date(right(c.relname, 7), 'YYYY_MM') + interval '1 month') at time zone 'UTC') <= now() - interval '13 months'
    loop
      execute format('drop table private.%I', v_name);
    end loop;
  exception when lock_not_available or deadlock_detected then
    raise warning 'engine_maintenance: run history was busy; old partitions are dropped another night';
  end;
  perform set_config('lock_timeout', v_timeout, true);
end;
$$;
revoke execute on function private.engine_maintenance() from public, anon, authenticated, service_role;
revoke execute on function private.enrollments_act(bigint[], text) from public, anon, authenticated, service_role;
