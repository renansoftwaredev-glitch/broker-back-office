-- Task 94a (Rulings EN181, EN182; spec: ledger design/partner-portal-spec.md): the partner portal's programs, partners and the people who
-- sign in for them, with sign-in by emailed link.
--  * partner_programs: one per client (funding clients only for now, EN182; kind is a setting so credit repair can come back as a value),
--    with a random public code: the portal lives at /partners/<code>.
--  * partners and partner_users: staff read them (accessible_client_ids); owners and admins change them only through the definers below,
--    each audited with the member. Partners never get an auth.users row, so no CRM policy can ever match one.
--  * partner_login_links, partner_sessions, partner_sign_in_tries: the service role only (no privilege for anon or authenticated). Only
--    SHA-256 hashes are stored (a link's token, a session's cookie, a caller's address). A link works once, for 15 minutes, at most 3 live
--    per person; a session lasts 7 days; 10 sign-in requests per address per 15 minutes.
--  * The partner side reaches the database only through service-role definers that take the program code and a hash and filter by the
--    signed-in person's own partner inside SQL (partner_session_read, ...), so no page can forget the filter.
-- Codes: PT001 no program yet, PT002 not a funding client, PT003 email already used in the program, PT004 partner paused, PT005 3 live
-- links already; P0002 not found.

-- ---------------------------------------------------------------- tables

create table public.partner_programs (
  id bigint generated always as identity primary key,
  client_id bigint not null unique references public.clients (id) on delete cascade,
  code text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 12) check (code ~ '^[a-z0-9]{8,32}$'),
  name text not null check (char_length(btrim(name)) between 1 and 120 and name !~ '[[:cntrl:]]'),
  kind text not null default 'funding' check (kind in ('funding')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger set_updated_at before update on public.partner_programs for each row execute function private.set_updated_at();

create table public.partners (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  code text not null check (code ~ '^[A-Z]{1,4}-[0-9]{1,9}$'),
  name text not null check (char_length(btrim(name)) between 1 and 200 and name !~ '[[:cntrl:]]'),
  kind text not null check (kind in ('iso', 'accountant', 'agency', 'past_client', 'other')),
  status text not null default 'active' check (status in ('active', 'paused')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, code),
  unique (client_id, id)
);
create trigger set_updated_at before update on public.partners for each row execute function private.set_updated_at();

create table public.partner_users (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  partner_id bigint not null,
  name text not null check (char_length(btrim(name)) between 1 and 200 and name !~ '[[:cntrl:]]'),
  email text not null check (char_length(email) <= 254 and email = lower(btrim(email)) and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  last_sign_in_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, email),
  unique (client_id, id),
  foreign key (client_id, partner_id) references public.partners (client_id, id) on delete cascade
);
create index partner_users_partner_idx on public.partner_users (client_id, partner_id);
create trigger set_updated_at before update on public.partner_users for each row execute function private.set_updated_at();

create table public.partner_login_links (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  partner_user_id bigint not null,
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (client_id, partner_user_id) references public.partner_users (client_id, id) on delete cascade
);
create index partner_login_links_user_idx on public.partner_login_links (client_id, partner_user_id);
create trigger set_updated_at before update on public.partner_login_links for each row execute function private.set_updated_at();

create table public.partner_sessions (
  id_hash bytea primary key check (octet_length(id_hash) = 32),
  client_id bigint not null,
  partner_user_id bigint not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (client_id, partner_user_id) references public.partner_users (client_id, id) on delete cascade
);
create index partner_sessions_user_idx on public.partner_sessions (client_id, partner_user_id);
create trigger set_updated_at before update on public.partner_sessions for each row execute function private.set_updated_at();

-- one row per sign-in request, by the SHA-256 of the caller's address; rows older than 15 minutes are trimmed on each request
create table public.partner_sign_in_tries (
  id bigint generated always as identity primary key,
  ip_hash bytea not null check (octet_length(ip_hash) = 32),
  at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index partner_sign_in_tries_ip_idx on public.partner_sign_in_tries (ip_hash, at);
create index partner_sign_in_tries_at_idx on public.partner_sign_in_tries (at);
create trigger set_updated_at before update on public.partner_sign_in_tries for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------- grants and policies

alter table public.partner_programs enable row level security;
alter table public.partners enable row level security;
alter table public.partner_users enable row level security;
alter table public.partner_login_links enable row level security;
alter table public.partner_sessions enable row level security;
alter table public.partner_sign_in_tries enable row level security;

revoke all on public.partner_programs, public.partners, public.partner_users, public.partner_login_links, public.partner_sessions,
  public.partner_sign_in_tries from anon, authenticated, service_role;
grant select on public.partner_programs, public.partners, public.partner_users to authenticated;
grant select, insert, update, delete on public.partner_programs, public.partners, public.partner_users, public.partner_login_links,
  public.partner_sessions, public.partner_sign_in_tries to service_role;

create policy partner_programs_select on public.partner_programs for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy partners_select on public.partners for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy partner_users_select on public.partner_users for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
-- links, sessions and tries: no policy and no privilege for anon or authenticated

-- ---------------------------------------------------------------- staff: the program

-- Starts or changes the client's program (owners and admins, after MFA). Funding clients only (PT002).
create function public.partner_program_save(p_client_id bigint, p_name text, p_kind text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_before public.partner_programs;
  v_id bigint;
begin
  perform private.require_client_admin(p_client_id);
  if (select c.pack_key from public.clients c where c.id = p_client_id) is distinct from 'funding' then
    raise exception 'Partner programs are for funding clients.' using errcode = 'PT002';
  end if;
  select * into v_before from public.partner_programs p where p.client_id = p_client_id for update;
  insert into public.partner_programs as p (client_id, name, kind)
  values (p_client_id, btrim(p_name), p_kind)
  on conflict (client_id) do update set name = excluded.name, kind = excluded.kind
  returning p.id into v_id;
  perform private.audit(c.agency_id, c.id, 'partner.program_saved', 'partner_program', v_id::text,
                        case when v_before.id is not null then jsonb_build_object('name', v_before.name, 'kind', v_before.kind) end,
                        jsonb_build_object('name', btrim(p_name), 'kind', p_kind), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------- staff: partners and their people

-- Adds a partner (code P-0001, P-0002, ... per client) and the person who signs in for it. Returns {partner_id, user_id}.
create function public.partner_add(p_client_id bigint, p_name text, p_kind text, p_person_name text, p_email text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_code text;
  v_partner bigint;
  v_user bigint;
  v_email text := lower(btrim(p_email));
begin
  perform private.require_client_admin(p_client_id);
  -- the program row's lock makes the next code one at a time
  perform 1 from public.partner_programs p where p.client_id = p_client_id for update;
  if not found then
    raise exception 'Start the partner program first.' using errcode = 'PT001';
  end if;
  select 'P-' || lpad((coalesce(max(substring(x.code from 3)::bigint), 0) + 1)::text, 4, '0') into v_code
  from public.partners x where x.client_id = p_client_id and x.code ~ '^P-[0-9]{1,9}$';
  insert into public.partners (client_id, code, name, kind) values (p_client_id, v_code, btrim(p_name), p_kind) returning id into v_partner;
  begin
    insert into public.partner_users (client_id, partner_id, name, email) values (p_client_id, v_partner, btrim(p_person_name), v_email)
    returning id into v_user;
  exception when unique_violation then
    raise exception 'That email is already used in this program.' using errcode = 'PT003';
  end;
  perform private.audit(c.agency_id, c.id, 'partner.added', 'partner', v_partner::text, null,
                        jsonb_build_object('code', v_code, 'name', btrim(p_name), 'kind', p_kind, 'person', btrim(p_person_name), 'email', v_email),
                        (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return jsonb_build_object('partner_id', v_partner, 'user_id', v_user);
end;
$$;

-- Renames a partner or changes its type.
create function public.partner_update(p_client_id bigint, p_partner_id bigint, p_name text, p_kind text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_before public.partners;
begin
  perform private.require_client_admin(p_client_id);
  select * into v_before from public.partners x where x.client_id = p_client_id and x.id = p_partner_id for update;
  if not found then
    raise exception 'partner not found' using errcode = 'P0002';
  end if;
  update public.partners x set name = btrim(p_name), kind = p_kind where x.id = p_partner_id;
  if (v_before.name, v_before.kind) is distinct from (btrim(p_name), p_kind) then
    perform private.audit(c.agency_id, c.id, 'partner.updated', 'partner', p_partner_id::text,
                          jsonb_build_object('name', v_before.name, 'kind', v_before.kind), jsonb_build_object('name', btrim(p_name), 'kind', p_kind),
                          (select auth.uid()))
    from public.clients c where c.id = p_client_id;
  end if;
end;
$$;

-- Changes the name or email of a person who signs in. A new email signs them out and voids their unused links.
create function public.partner_user_update(p_client_id bigint, p_user_id bigint, p_name text, p_email text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_before public.partner_users;
  v_email text := lower(btrim(p_email));
begin
  perform private.require_client_admin(p_client_id);
  select * into v_before from public.partner_users u where u.client_id = p_client_id and u.id = p_user_id for update;
  if not found then
    raise exception 'person not found' using errcode = 'P0002';
  end if;
  begin
    update public.partner_users u set name = btrim(p_name), email = v_email where u.id = p_user_id;
  exception when unique_violation then
    raise exception 'That email is already used in this program.' using errcode = 'PT003';
  end;
  if v_before.email is distinct from v_email then
    delete from public.partner_sessions s where s.client_id = p_client_id and s.partner_user_id = p_user_id;
    delete from public.partner_login_links l where l.client_id = p_client_id and l.partner_user_id = p_user_id;
  end if;
  if (v_before.name, v_before.email) is distinct from (btrim(p_name), v_email) then
    perform private.audit(c.agency_id, c.id, 'partner.user_updated', 'partner', v_before.partner_id::text,
                          jsonb_build_object('person', v_before.name, 'email', v_before.email), jsonb_build_object('person', btrim(p_name), 'email', v_email),
                          (select auth.uid()))
    from public.clients c where c.id = p_client_id;
  end if;
end;
$$;

-- Pauses or resumes a partner. Pausing signs out everyone who signs in for it and voids their unused links; a paused partner's people
-- get no new link and cannot sign in.
create function public.partner_set_status(p_client_id bigint, p_partner_id bigint, p_status text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_before text;
begin
  perform private.require_client_admin(p_client_id);
  if p_status is null or p_status not in ('active', 'paused') then
    raise exception 'active or paused' using errcode = '22023';
  end if;
  select x.status into v_before from public.partners x where x.client_id = p_client_id and x.id = p_partner_id for update;
  if not found then
    raise exception 'partner not found' using errcode = 'P0002';
  end if;
  if v_before = p_status then
    return;
  end if;
  update public.partners x set status = p_status where x.id = p_partner_id;
  if p_status = 'paused' then
    delete from public.partner_sessions s using public.partner_users u
    where u.client_id = p_client_id and u.partner_id = p_partner_id and s.client_id = u.client_id and s.partner_user_id = u.id;
    delete from public.partner_login_links l using public.partner_users u
    where u.client_id = p_client_id and u.partner_id = p_partner_id and l.client_id = u.client_id and l.partner_user_id = u.id;
  end if;
  perform private.audit(c.agency_id, c.id, case when p_status = 'paused' then 'partner.paused' else 'partner.resumed' end, 'partner',
                        p_partner_id::text, jsonb_build_object('status', v_before), jsonb_build_object('status', p_status), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
end;
$$;

-- "Send a sign-in link" (service role, after the owner's or admin's check in TypeScript; EN153: only the server holds the token). Stores
-- the hash of the server's token for 15 minutes and audits the member. PT004 paused, PT005 3 live links already. Returns the address and
-- the names the email needs.
create function public.partner_link_issue(p_client_id bigint, p_user_id bigint, p_token_hash bytea, p_actor uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user public.partner_users;
  v_status text;
  v_program text;
begin
  select u.* into v_user from public.partner_users u where u.client_id = p_client_id and u.id = p_user_id for update;
  if not found then
    raise exception 'person not found' using errcode = 'P0002';
  end if;
  select x.status into v_status from public.partners x where x.client_id = p_client_id and x.id = v_user.partner_id;
  if v_status <> 'active' then
    raise exception 'This partner is paused.' using errcode = 'PT004';
  end if;
  select p.name into v_program from public.partner_programs p where p.client_id = p_client_id;
  delete from public.partner_login_links l
  where l.client_id = p_client_id and l.partner_user_id = p_user_id and (l.expires_at <= now() or l.used_at is not null);
  if (select count(*) from public.partner_login_links l where l.client_id = p_client_id and l.partner_user_id = p_user_id) >= 3 then
    raise exception '3 sign-in links still work.' using errcode = 'PT005';
  end if;
  insert into public.partner_login_links (client_id, partner_user_id, token_hash, expires_at)
  values (p_client_id, p_user_id, p_token_hash, now() + interval '15 minutes');
  perform private.audit(c.agency_id, c.id, 'partner.link_sent', 'partner', v_user.partner_id::text, null, null, p_actor)
  from public.clients c where c.id = p_client_id;
  return jsonb_build_object('to', v_user.email, 'name', v_user.name, 'program', v_program);
end;
$$;

-- ---------------------------------------------------------------- the partner side (service role)

-- A sign-in request from /partners/<code>/sign-in. 'limited' after 10 requests from the address (its SHA-256) in 15 minutes; 'none' for
-- an unknown program, an unknown email, a paused partner, or a person with 3 live links already; else the link is stored ('sent', with
-- the client, the address and the names for the email). The route shows the same screen for 'sent' and 'none'.
-- ponytail: the count and the insert are not one atomic step, so a burst of parallel requests can pass the limit by a few; a per-address
-- advisory lock fixes it if it ever matters.
create function public.partner_sign_in_request(p_code text, p_email text, p_ip text, p_token_hash bytea) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_ip bytea := extensions.digest(coalesce(nullif(btrim(p_ip), ''), 'unknown'), 'sha256');
  v_program public.partner_programs;
  v_user public.partner_users;
begin
  delete from public.partner_sign_in_tries t where t.at < now() - interval '15 minutes';
  if (select count(*) from public.partner_sign_in_tries t where t.ip_hash = v_ip) >= 10 then
    return jsonb_build_object('result', 'limited');
  end if;
  insert into public.partner_sign_in_tries (ip_hash) values (v_ip);
  select p.* into v_program from public.partner_programs p join public.clients c on c.id = p.client_id
  where p.code = p_code and c.deleted_at is null;
  if not found then
    return jsonb_build_object('result', 'none');
  end if;
  select u.* into v_user
  from public.partner_users u join public.partners x on x.client_id = u.client_id and x.id = u.partner_id
  where u.client_id = v_program.client_id and u.email = lower(btrim(p_email)) and x.status = 'active'
  for update of u;
  if not found then
    return jsonb_build_object('result', 'none');
  end if;
  delete from public.partner_login_links l
  where l.client_id = v_user.client_id and l.partner_user_id = v_user.id and (l.expires_at <= now() or l.used_at is not null);
  if (select count(*) from public.partner_login_links l where l.client_id = v_user.client_id and l.partner_user_id = v_user.id) >= 3 then
    return jsonb_build_object('result', 'none');
  end if;
  insert into public.partner_login_links (client_id, partner_user_id, token_hash, expires_at)
  values (v_user.client_id, v_user.id, p_token_hash, now() + interval '15 minutes');
  return jsonb_build_object('result', 'sent', 'client_id', v_user.client_id, 'to', v_user.email, 'name', v_user.name, 'program', v_program.name);
end;
$$;

-- The button behind the emailed link: uses the link once (it must be this program's, unused, unexpired, its partner active) and starts a
-- 7-day session with the cookie's hash. False for anything else, the same for every case.
create function public.partner_sign_in_confirm(p_code text, p_token_hash bytea, p_session_hash bytea) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_link record;
begin
  select l.id, l.client_id, l.partner_user_id into v_link
  from public.partner_login_links l
  join public.partner_programs p on p.client_id = l.client_id
  join public.clients c on c.id = l.client_id
  join public.partner_users u on u.client_id = l.client_id and u.id = l.partner_user_id
  join public.partners x on x.client_id = u.client_id and x.id = u.partner_id
  where l.token_hash = p_token_hash and p.code = p_code and l.used_at is null and l.expires_at > now() and x.status = 'active'
    and c.deleted_at is null
  for update of l;
  if not found then
    return false;
  end if;
  update public.partner_login_links l set used_at = now() where l.id = v_link.id;
  delete from public.partner_sessions s where s.client_id = v_link.client_id and s.partner_user_id = v_link.partner_user_id and s.expires_at <= now();
  insert into public.partner_sessions (id_hash, client_id, partner_user_id, expires_at)
  values (p_session_hash, v_link.client_id, v_link.partner_user_id, now() + interval '7 days');
  update public.partner_users u set last_sign_in_at = now() where u.client_id = v_link.client_id and u.id = v_link.partner_user_id;
  return true;
end;
$$;

-- Who is signed in on this program with this cookie: the person, their own partner and the program, or null (unknown, expired, paused,
-- another program's session, a client in Deleted). Every partner page reads through this, so a partner only ever sees their own row.
create function public.partner_session_read(p_code text, p_session_hash bytea) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('person', u.name, 'email', u.email, 'partner', x.name, 'partner_code', x.code, 'program', p.name)
  from public.partner_sessions s
  join public.partner_programs p on p.client_id = s.client_id
  join public.clients c on c.id = s.client_id
  join public.partner_users u on u.client_id = s.client_id and u.id = s.partner_user_id
  join public.partners x on x.client_id = u.client_id and x.id = u.partner_id
  where s.id_hash = p_session_hash and p.code = p_code and s.expires_at > now() and x.status = 'active' and c.deleted_at is null;
$$;

-- Ends the session (this program's only).
create function public.partner_sign_out(p_code text, p_session_hash bytea) returns void
language sql security definer set search_path = ''
as $$
  delete from public.partner_sessions s using public.partner_programs p
  where s.id_hash = p_session_hash and p.client_id = s.client_id and p.code = p_code;
$$;

-- ---------------------------------------------------------------- function grants

revoke execute on function public.partner_program_save(bigint, text, text) from public, anon, service_role;
revoke execute on function public.partner_add(bigint, text, text, text, text) from public, anon, service_role;
revoke execute on function public.partner_update(bigint, bigint, text, text) from public, anon, service_role;
revoke execute on function public.partner_user_update(bigint, bigint, text, text) from public, anon, service_role;
revoke execute on function public.partner_set_status(bigint, bigint, text) from public, anon, service_role;
grant execute on function public.partner_program_save(bigint, text, text) to authenticated;
grant execute on function public.partner_add(bigint, text, text, text, text) to authenticated;
grant execute on function public.partner_update(bigint, bigint, text, text) to authenticated;
grant execute on function public.partner_user_update(bigint, bigint, text, text) to authenticated;
grant execute on function public.partner_set_status(bigint, bigint, text) to authenticated;

revoke execute on function public.partner_link_issue(bigint, bigint, bytea, uuid) from public, anon, authenticated;
revoke execute on function public.partner_sign_in_request(text, text, text, bytea) from public, anon, authenticated;
revoke execute on function public.partner_sign_in_confirm(text, bytea, bytea) from public, anon, authenticated;
revoke execute on function public.partner_session_read(text, bytea) from public, anon, authenticated;
revoke execute on function public.partner_sign_out(text, bytea) from public, anon, authenticated;
grant execute on function public.partner_link_issue(bigint, bigint, bytea, uuid) to service_role;
grant execute on function public.partner_sign_in_request(text, text, text, bytea) to service_role;
grant execute on function public.partner_sign_in_confirm(text, bytea, bytea) to service_role;
grant execute on function public.partner_session_read(text, bytea) to service_role;
grant execute on function public.partner_sign_out(text, bytea) to service_role;
