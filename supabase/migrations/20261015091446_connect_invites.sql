-- Automation engine Task 69: connect invite links. An owner or admin sends the client a link (/c/<token>) that lets the client connect its
-- own Google or Stripe account without signing in, making an account or sharing a password. EN13: re-stamped before the engine merges.
--  * public.connect_invites: one row per invite, bound to one client and one provider, for 7 days [A], used once. Only the SHA-256 of the
--    token is kept. connect_invite_create (owners and admins, after MFA) stores a hash nobody holds; the server then issues the token's hash
--    with the service role (connect_invite_issue_token), so no member ever chooses a token (EN153, EN154). A new invite for the same client
--    and provider cancels the open one: one open invite per client and provider (a partial unique index holds it too).
--  * private.oauth_states gains invite_id: a state belongs to a member (Task 20's Connect) or to an invite, never both and never neither.
--    oauth_state_consume (Task 20) is unchanged: its user_id = auth.uid() never matches an invite's state (user_id is null).
--  * Service role only, called by the public /c/ routes: connect_invite_resolve (an open invite by its hash, with the business name),
--    connect_invite_state (a fresh 10-minute state bound to the invite; it replaces the invite's earlier one, so a link holder cannot pile
--    states up), connect_invite_finish (takes the state once and marks the invite used: the first callback wins), and
--    connect_invite_connected (the account the provider named, once, audited as connection.connected_by_invite).
--  * Audit: connection.invite_created, connection.invite_revoked, connection.connected_by_invite: ids and the provider only.

-- ---------------------------------------------------------------- the invites

create table public.connect_invites (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  provider text not null check (provider ~ '^[a-z0-9_]{2,32}$'),
  scopes text[] not null default '{}' check (cardinality(scopes) <= 10),
  token_sha256 bytea not null unique check (octet_length(token_sha256) = 32),
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz,
  -- the account the provider named when the invite connected (a Google address or a Stripe account id); never a secret
  account_ref text check (account_ref is null or char_length(account_ref) between 1 and 320),
  created_by uuid default auth.uid() references auth.users on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index connect_invites_client_id_idx on public.connect_invites (client_id);
create index connect_invites_created_by_idx on public.connect_invites (created_by);
-- one open invite per client and provider
create unique index connect_invites_open_idx on public.connect_invites (client_id, provider) where used_at is null and revoked_at is null;
create trigger set_updated_at before update on public.connect_invites for each row execute function private.set_updated_at();

alter table public.connect_invites enable row level security;
revoke all on public.connect_invites from anon, authenticated, service_role;
grant select on public.connect_invites to authenticated;
grant select, insert, update, delete on public.connect_invites to service_role;
-- owners and admins of the client only; staff see the connection itself through connections
create policy connect_invites_select on public.connect_invites for select to authenticated
  using (client_id = any (array(select private.admin_client_ids())));

-- ---------------------------------------------------------------- states bound to an invite

alter table private.oauth_states
  add column invite_id bigint references public.connect_invites (id) on delete cascade,
  alter column user_id drop not null,
  add constraint oauth_states_owner_check check ((user_id is null) <> (invite_id is null));
create index oauth_states_invite_id_idx on private.oauth_states (invite_id);

-- ---------------------------------------------------------------- members: create and cancel

-- A new invite for the client and provider, 7 days [A], with a hash nobody holds (the server issues the token next). The open invite for
-- the same client and provider, if any, is cancelled. Owners and admins after MFA; never a demo client (EN004).
create function public.connect_invite_create(p_client_id bigint, p_provider text, p_scopes text[]) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  perform private.require_client_admin(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  if p_provider is null or p_provider !~ '^[a-z0-9_]{2,32}$' then
    raise exception 'p_provider must be a provider key' using errcode = '22023';
  end if;
  if p_scopes is null or cardinality(p_scopes) not between 1 and 10
     or exists (select 1 from unnest(p_scopes) s (scope) where s.scope is null or s.scope !~ '^[a-z][a-z0-9_]{0,39}$') then
    raise exception 'p_scopes must be 1 to 10 scope keys' using errcode = '22023';
  end if;
  if exists (select 1 from public.clients c join public.agencies a on a.id = c.agency_id where c.id = p_client_id and a.is_demo) then
    raise exception 'A demo client never connects to an outside account.' using errcode = 'EN004';
  end if;
  update public.connect_invites i set revoked_at = now()
  where i.client_id = p_client_id and i.provider = p_provider and i.used_at is null and i.revoked_at is null;
  insert into public.connect_invites (client_id, provider, scopes, token_sha256, expires_at, created_by)
  values (p_client_id, p_provider, p_scopes, sha256(extensions.gen_random_bytes(32)), now() + interval '7 days', (select auth.uid()))
  returning id into v_id;
  perform private.audit(c.agency_id, c.id, 'connection.invite_created', 'connect_invite', v_id::text, null,
                        jsonb_build_object('provider', p_provider), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return v_id;
end;
$$;

-- Cancels an open invite ("Cancel the invite"). A used or already cancelled one stays as it is. Owners and admins after MFA.
create function public.connect_invite_revoke(p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint := (select i.client_id from public.connect_invites i where i.id = p_id);
  v_provider text;
begin
  perform private.require_client_admin(v_client);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  update public.connect_invites i set revoked_at = now()
  where i.id = p_id and i.used_at is null and i.revoked_at is null
  returning i.provider into v_provider;
  if v_provider is not null then
    perform private.audit(c.agency_id, c.id, 'connection.invite_revoked', 'connect_invite', p_id::text, null,
                          jsonb_build_object('provider', v_provider), (select auth.uid()))
    from public.clients c where c.id = v_client;
  end if;
end;
$$;

revoke execute on function public.connect_invite_create(bigint, text, text[]), public.connect_invite_revoke(bigint) from public, anon;
grant execute on function public.connect_invite_create(bigint, text, text[]), public.connect_invite_revoke(bigint) to authenticated;

-- ---------------------------------------------------------------- the service role: issue, resolve, state, finish, connected

-- The SHA-256 of a token only the server saw becomes the invite's (EN153). The invite must be the client's and open.
create function public.connect_invite_issue_token(p_client_id bigint, p_invite_id bigint, p_token_sha256 bytea) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if octet_length(p_token_sha256) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  update public.connect_invites i set token_sha256 = p_token_sha256
  where i.client_id = p_client_id and i.id = p_invite_id and i.used_at is null and i.revoked_at is null and i.expires_at > now();
  if not found then
    raise exception 'not an open invite of this client' using errcode = '22023';
  end if;
end;
$$;

-- The open invite with this hash (unused, not cancelled, not expired, its client not in Deleted and not a demo client), with the
-- business's name: all the public page shows. Nothing for anything else.
create function public.connect_invite_resolve(p_token_sha256 bytea)
returns table (id bigint, client_id bigint, provider text, scopes text[], business text)
language sql stable security definer set search_path = ''
as $$
  select i.id, i.client_id, i.provider, i.scopes, c.name
  from public.connect_invites i
  join public.clients c on c.id = i.client_id
  join public.agencies a on a.id = c.agency_id
  where i.token_sha256 = p_token_sha256
    and i.used_at is null and i.revoked_at is null and i.expires_at > now()
    and c.deleted_at is null and not a.is_demo;
$$;

-- A fresh state for an open invite: 32 random bytes in base64url, for 10 minutes; only its SHA-256 is kept. It replaces the invite's
-- earlier state (one live state per invite), and expired states are cleared on the way. Null for an invite that is not open.
create function public.connect_invite_state(p_invite_id bigint) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_state text := rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
  r public.connect_invites;
begin
  select i.* into r
  from public.connect_invites i
  join public.clients c on c.id = i.client_id
  join public.agencies a on a.id = c.agency_id
  where i.id = p_invite_id and i.used_at is null and i.revoked_at is null and i.expires_at > now()
    and c.deleted_at is null and not a.is_demo;
  if r.id is null or cardinality(r.scopes) = 0 then
    return null;
  end if;
  delete from private.oauth_states s where s.invite_id = r.id or s.expires_at < now();
  insert into private.oauth_states (state_sha256, invite_id, client_id, provider, scopes, expires_at)
  values (sha256(convert_to(v_state, 'UTF8')), r.id, r.client_id, r.provider, r.scopes, now() + interval '10 minutes');
  return v_state;
end;
$$;

-- The invite's state, once: taken whatever happens next, then the invite is marked used if it is still open (the first callback wins).
-- Nothing for a malformed, unknown, member-bound or expired state, nor for an invite used, cancelled or expired meanwhile.
create function public.connect_invite_finish(p_state text) returns table (id bigint, client_id bigint, provider text, scopes text[])
language plpgsql security definer set search_path = ''
as $$
declare
  s private.oauth_states;
begin
  if p_state is null or p_state !~ '^[A-Za-z0-9_-]{43}$' then
    return;
  end if;
  delete from private.oauth_states x
  where x.state_sha256 = sha256(convert_to(p_state, 'UTF8')) and x.invite_id is not null
  returning x.* into s;
  if s.state_sha256 is null or s.expires_at <= now() then
    return;
  end if;
  return query
  update public.connect_invites i set used_at = now()
  where i.id = s.invite_id and i.used_at is null and i.revoked_at is null and i.expires_at > now()
    and exists (select 1 from public.clients c join public.agencies a on a.id = c.agency_id
                where c.id = i.client_id and c.deleted_at is null and not a.is_demo)
  returning i.id, i.client_id, i.provider, i.scopes;
end;
$$;

-- The account the provider named, noted on the used invite once and audited (no member is the actor: the client connected it). A second
-- call changes nothing; an invite not used yet is refused.
create function public.connect_invite_connected(p_client_id bigint, p_invite_id bigint, p_account_ref text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_provider text;
begin
  if p_account_ref is null or char_length(p_account_ref) not between 1 and 320 then
    raise exception 'p_account_ref must be 1 to 320 characters' using errcode = '22023';
  end if;
  update public.connect_invites i set account_ref = p_account_ref
  where i.client_id = p_client_id and i.id = p_invite_id and i.used_at is not null and i.account_ref is null
  returning i.provider into v_provider;
  if v_provider is null then
    if exists (select 1 from public.connect_invites i where i.client_id = p_client_id and i.id = p_invite_id and i.used_at is not null) then
      return;
    end if;
    raise exception 'not a used invite of this client' using errcode = '22023';
  end if;
  perform private.audit(c.agency_id, c.id, 'connection.connected_by_invite', 'connect_invite', p_invite_id::text, null,
                        jsonb_build_object('provider', v_provider), null)
  from public.clients c where c.id = p_client_id;
end;
$$;

revoke execute on function public.connect_invite_issue_token(bigint, bigint, bytea), public.connect_invite_resolve(bytea),
  public.connect_invite_state(bigint), public.connect_invite_finish(text), public.connect_invite_connected(bigint, bigint, text)
  from public, anon, authenticated;
grant execute on function public.connect_invite_issue_token(bigint, bigint, bytea), public.connect_invite_resolve(bytea),
  public.connect_invite_state(bigint), public.connect_invite_finish(text), public.connect_invite_connected(bigint, bigint, text)
  to service_role;
