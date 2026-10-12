-- Automation engine Task 20: the Google connection (one OAuth app for every client) and the engine's poll seam. EN13: re-stamped before
-- the engine merges; nothing depends on the stamp.
--  * private.oauth_states: one row per "Connect" click, kept by the SHA-256 of its state (the state itself is never stored), bound to the
--    member who clicked and to the client, for 10 minutes. oauth_state_create (owners and admins, after MFA; staff get CR007, a member
--    who cannot reach the client 42501) makes one; oauth_state_consume takes it once, for that same member only (spec §11: "OAuth state is
--    single-use and bound to the session"). A demo client never connects to an outside account (EN004; the demo never reaches Google).
--  * engine_claim_polls / engine_poll_done: the engine's poll seam (src/lib/automation/polls.ts). A connection whose next_poll_at has come
--    is leased for 120 s, as a run is by engine_claim; only the lease holder saves the cursor, so a stale lease cannot save one. Demo
--    agencies' connections are never polled. A failed poll keeps its cursor and stores a code, never a provider's words.
--  * connection.connected is audited (provider only, never the scopes, the account or a secret; the member who connected it as the actor,
--    EF29) whenever a connection is written as connected by a member: the connect code writes connected_by, the engine never does.

-- ---------------------------------------------------------------- the states

create table private.oauth_states (
  state_sha256 bytea primary key check (octet_length(state_sha256) = 32),
  user_id uuid not null references auth.users on delete cascade,
  client_id bigint not null references public.clients (id) on delete cascade,
  provider text not null check (provider ~ '^[a-z][a-z0-9_]{0,39}$'),
  -- the app's own scope keys (gmail, calendar, gbp), never a provider's scope address
  scopes text[] not null check (cardinality(scopes) between 1 and 10),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index oauth_states_user_id_idx on private.oauth_states (user_id);
create index oauth_states_client_id_idx on private.oauth_states (client_id);
create index oauth_states_expires_at_idx on private.oauth_states (expires_at);
alter table private.oauth_states enable row level security; -- no policy: closed even if a grant ever slips
revoke all on private.oauth_states from public, anon, authenticated, service_role;

-- A new state for the client: 32 random bytes in base64url (43 characters, no padding), returned once; only its SHA-256 is kept. Expired
-- states are cleared on the way.
create function public.oauth_state_create(p_client_id bigint, p_provider text, p_scopes text[]) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_state text := rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
begin
  perform private.require_client_admin(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  if p_provider is null or p_provider !~ '^[a-z][a-z0-9_]{0,39}$' then
    raise exception 'p_provider must be a provider key' using errcode = '22023';
  end if;
  if p_scopes is null or cardinality(p_scopes) not between 1 and 10
     or exists (select 1 from unnest(p_scopes) s (scope) where s.scope is null or s.scope !~ '^[a-z][a-z0-9_]{0,39}$') then
    raise exception 'p_scopes must be 1 to 10 scope keys' using errcode = '22023';
  end if;
  if exists (select 1 from public.clients c join public.agencies a on a.id = c.agency_id where c.id = p_client_id and a.is_demo) then
    raise exception 'A demo client never connects to an outside account.' using errcode = 'EN004';
  end if;
  delete from private.oauth_states s where s.expires_at < now();
  insert into private.oauth_states (state_sha256, user_id, client_id, provider, scopes, expires_at)
  values (sha256(convert_to(v_state, 'UTF8')), (select auth.uid()), p_client_id, p_provider, p_scopes, now() + interval '10 minutes');
  return v_state;
end;
$$;

-- The state's client, provider and scopes, once, for the member who made it. Nothing for anyone else (their attempt leaves the state as it
-- was), and nothing for a state that was used, never made, or is past its 10 minutes, nor for a member who no longer runs the client or has
-- no MFA right now: those spend the state. A malformed state is refused without an error. The lookup is by hash, so nothing compares the
-- state itself.
create function public.oauth_state_consume(p_state text) returns table (client_id bigint, provider text, scopes text[])
language plpgsql security definer set search_path = ''
as $$
declare
  r private.oauth_states;
begin
  if p_state is null or p_state !~ '^[A-Za-z0-9_-]{43}$' then
    return;
  end if;
  delete from private.oauth_states s
  where s.state_sha256 = sha256(convert_to(p_state, 'UTF8')) and s.user_id = (select auth.uid())
  returning s.* into r;
  if r.state_sha256 is null or r.expires_at <= now() or (select auth.jwt() ->> 'aal') is distinct from 'aal2'
     or not private.is_client_admin(r.client_id) then
    return;
  end if;
  return query select r.client_id, r.provider, r.scopes;
end;
$$;

revoke execute on function public.oauth_state_create(bigint, text, text[]), public.oauth_state_consume(text) from public, anon;
grant execute on function public.oauth_state_create(bigint, text, text[]), public.oauth_state_consume(text) to authenticated;

-- ---------------------------------------------------------------- the poll seam (service role)

-- Connected connections whose poll is due, outside demo agencies, oldest due first, each leased for 120 s (at most 50 a call). A lease
-- another transaction holds, or one that has not run out, is skipped.
create function public.engine_claim_polls(p_limit int) returns setof public.connections
language plpgsql security definer set search_path = ''
as $$
begin
  if p_limit is null or p_limit < 1 then
    raise exception 'p_limit must be 1 or more' using errcode = '22023';
  end if;
  return query
  update public.connections c set poll_locked_until = now() + interval '120 seconds'
  where c.id in (select x.id
                 from public.connections x
                 join public.clients cl on cl.id = x.client_id
                 join public.agencies a on a.id = cl.agency_id
                 where x.status = 'connected' and x.next_poll_at <= now()
                   and (x.poll_locked_until is null or x.poll_locked_until <= now())
                   and not a.is_demo
                 order by x.next_poll_at, x.id
                 limit least(p_limit, 50)
                 for update of x skip locked)
  returning c.*;
end;
$$;

-- A claimed poll's outcome, by the lease holder only (the lock it was given, still live): the next poll time, the cursor (a failed poll,
-- p_error_code set, keeps the old one) and the code of the failure or none; the lease is freed. False when the lease is not the caller's.
create function public.engine_poll_done(p_client_id bigint, p_connection_id bigint, p_lock timestamptz, p_next_poll_at timestamptz,
                                        p_cursor text, p_error_code text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  if p_error_code is not null and p_error_code !~ '^[A-Z0-9_]{1,64}$' then
    raise exception 'p_error_code must be a code' using errcode = '22023';
  end if;
  if p_cursor is not null and char_length(p_cursor) > 4096 then
    raise exception 'p_cursor is too long' using errcode = '22023';
  end if;
  update public.connections c
  set poll_locked_until = null,
      next_poll_at = p_next_poll_at,
      poll_cursor = case when p_error_code is null then p_cursor else c.poll_cursor end,
      last_error_code = p_error_code
  where c.client_id = p_client_id and c.id = p_connection_id
    and c.poll_locked_until = p_lock and p_lock > now()
  returning c.id into v_id;
  return v_id is not null;
end;
$$;

revoke execute on function public.engine_claim_polls(int), public.engine_poll_done(bigint, bigint, timestamptz, timestamptz, text, text)
  from public, anon, authenticated;
grant execute on function public.engine_claim_polls(int), public.engine_poll_done(bigint, bigint, timestamptz, timestamptz, text, text)
  to service_role;

-- ---------------------------------------------------------------- connection.connected

-- Security definer, owned by postgres: audit_log is closed to the roles that write connections. Fires on an insert, and on an update that
-- writes connected_by (the connect code always does, the engine never does), while the connection is connected.
create function private.connection_connected_audit() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'connected' and new.connected_by is not null then
    perform private.audit(c.agency_id, c.id, 'connection.connected', 'connection', new.id::text, null,
                          jsonb_build_object('provider', new.provider), new.connected_by)
    from public.clients c
    where c.id = new.client_id;
  end if;
  return null;
end;
$$;
revoke execute on function private.connection_connected_audit() from public, anon, authenticated, service_role;

create trigger connection_connected_audit after insert or update of connected_by on public.connections
  for each row execute function private.connection_connected_audit();
