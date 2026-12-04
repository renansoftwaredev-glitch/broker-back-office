-- Broker P1 Task 1 (spec 6.1): agents ask to join a broker's partner program on their own. A request lives here until an owner or admin
-- decides it; approval runs the existing partner_add, so partner statuses stay 'active' and 'paused'. Self-signup is off until the broker
-- turns it on (partner_programs.self_signup). Signup never starts a partner session: the agent signs in later from the invite email.

alter table public.partner_programs add column self_signup boolean not null default false;

create table public.partner_applications (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 120 and name !~ '[[:cntrl:]]'),
  company text not null check (char_length(btrim(company)) between 2 and 160 and company !~ '[[:cntrl:]]'),
  email text not null check (char_length(email) <= 254 and email = lower(btrim(email)) and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  phone text not null check (phone ~ '^\+1[2-9][0-9]{9}$'),
  status text not null default 'unconfirmed' check (status in ('unconfirmed', 'waiting', 'approved', 'declined')),
  token_hash bytea,
  token_expires_at timestamptz,
  ip_hash bytea not null,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz,
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  partner_id bigint,
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  foreign key (client_id, partner_id) references public.partners (client_id, id) on delete set null (partner_id)
);
create trigger set_updated_at before update on public.partner_applications for each row execute function private.set_updated_at();
create unique index partner_applications_token_idx on public.partner_applications (token_hash) where token_hash is not null;
create index partner_applications_email_idx on public.partner_applications (client_id, email, created_at);
create index partner_applications_ip_idx on public.partner_applications (ip_hash, created_at);
create index partner_applications_partner_idx on public.partner_applications (client_id, partner_id);
create index partner_applications_decided_by_idx on public.partner_applications (decided_by);
create index partner_applications_waiting_idx on public.partner_applications (client_id, created_at) where status = 'waiting';

alter table public.partner_applications enable row level security;
revoke all on public.partner_applications from anon, authenticated, service_role;
grant select on public.partner_applications to authenticated;
grant select, insert, update, delete on public.partner_applications to service_role;
create policy partner_applications_select on public.partner_applications for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- A request from /partners/<code>/join. 'sent' (with the address and names for the confirm email) when stored; 'none' for an unknown
-- program, signup off, an email that already belongs to someone in the program or has a request waiting, or a fourth request for one email
-- in 24 hours; 'limited' after 5 stored requests from the address (its SHA-256) in an hour. The route shows one screen for all three.
create function public.partner_application_submit(p_code text, p_name text, p_company text, p_email text, p_phone text, p_ip text,
  p_token_hash bytea) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_ip bytea := extensions.digest(coalesce(nullif(btrim(p_ip), ''), 'unknown'), 'sha256');
  v_email text := lower(btrim(p_email));
  v_program public.partner_programs;
begin
  select p.* into v_program from public.partner_programs p join public.clients c on c.id = p.client_id
  where p.code = p_code and c.deleted_at is null
  for update of p; -- one request at a time per program, so the counts below hold
  if not found or not v_program.self_signup then
    return jsonb_build_object('result', 'none');
  end if;
  if (select count(*) from public.partner_applications a where a.ip_hash = v_ip and a.created_at > now() - interval '1 hour') >= 5 then
    return jsonb_build_object('result', 'limited');
  end if;
  if exists (select 1 from public.partner_users u where u.client_id = v_program.client_id and u.email = v_email)
     or exists (select 1 from public.partner_applications a where a.client_id = v_program.client_id and a.email = v_email and a.status = 'waiting')
     or (select count(*) from public.partner_applications a
         where a.client_id = v_program.client_id and a.email = v_email and a.created_at > now() - interval '24 hours') >= 3 then
    return jsonb_build_object('result', 'none');
  end if;
  insert into public.partner_applications (client_id, name, company, email, phone, token_hash, token_expires_at, ip_hash)
  values (v_program.client_id, btrim(p_name), btrim(p_company), v_email, btrim(p_phone), p_token_hash, now() + interval '24 hours', v_ip);
  return jsonb_build_object('result', 'sent', 'client_id', v_program.client_id, 'to', v_email, 'name', btrim(p_name), 'program', v_program.name);
end;
$$;

-- The button behind the emailed link: an unconfirmed request of this program with that token, unexpired, becomes 'waiting'; the token is
-- used up. One task and an alert for each owner and admin. Null for anything else, the same for every case.
create function public.partner_application_confirm(p_code text, p_token_hash bytea) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.partner_applications;
  v_program public.partner_programs;
  v_link text;
begin
  select p.* into v_program from public.partner_programs p join public.clients c on c.id = p.client_id
  where p.code = p_code and c.deleted_at is null;
  if not found then
    return null;
  end if;
  select a.* into v_app from public.partner_applications a
  where a.client_id = v_program.client_id and a.token_hash = p_token_hash and a.status = 'unconfirmed' and a.token_expires_at > now()
  for update;
  if not found then
    return null;
  end if;
  update public.partner_applications a set status = 'waiting', confirmed_at = now(), token_hash = null, token_expires_at = null
  where a.id = v_app.id;
  v_link := '/clients/' || v_app.client_id || '/funding/partners';
  insert into public.tasks (client_id, title, due_at, engine_key)
  values (v_app.client_id, left('Approve or decline the partner request from ' || v_app.name, 300), now(), 'partner_request:' || v_app.id)
  on conflict (client_id, engine_key) do nothing;
  perform public.notification_add(v_app.client_id, m.user_id, left('New partner request: ' || v_app.name || ', ' || v_app.company, 300), v_link,
                                  'partner_request:' || v_app.id || ':' || m.user_id)
  from public.agency_members m join public.clients c on c.agency_id = m.agency_id
  where c.id = v_app.client_id and m.role in ('owner', 'admin');
  return jsonb_build_object('application_id', v_app.id, 'client_id', v_app.client_id, 'name', v_app.name, 'company', v_app.company,
                            'email', v_app.email, 'phone', v_app.phone, 'program', v_program.name);
end;
$$;

-- An owner or admin decides a waiting request. Approve adds the partner (kind 'iso', earning commission at the program's rate) through
-- partner_add with the request's company, name and email; decline only records it. Either way the request's task is done. PD014 when the
-- request was decided before (or never confirmed).
create function public.partner_application_decide(p_application_id bigint, p_approve boolean) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.partner_applications;
  v_added jsonb;
  v_program text;
begin
  select a.* into v_app from public.partner_applications a where a.id = p_application_id for update;
  if not found then
    raise exception 'request not found' using errcode = 'P0002';
  end if;
  perform private.require_client_admin(v_app.client_id);
  if v_app.status <> 'waiting' then
    raise exception 'This request was already decided.' using errcode = 'PD014';
  end if;
  if p_approve then
    v_added := public.partner_add(v_app.client_id, v_app.company, 'iso', v_app.name, v_app.email, true);
  end if;
  update public.partner_applications a
  set status = case when p_approve then 'approved' else 'declined' end, decided_by = (select auth.uid()), decided_at = now(),
      partner_id = (v_added ->> 'partner_id')::bigint
  where a.id = v_app.id;
  update public.tasks t set done_at = now() where t.client_id = v_app.client_id and t.engine_key = 'partner_request:' || v_app.id and t.done_at is null;
  perform private.audit(c.agency_id, c.id, case when p_approve then 'partner.request_approved' else 'partner.request_declined' end,
                        'partner_application', v_app.id::text, null,
                        jsonb_build_object('name', v_app.name, 'company', v_app.company, 'email', v_app.email), (select auth.uid()))
  from public.clients c where c.id = v_app.client_id;
  select p.name into v_program from public.partner_programs p where p.client_id = v_app.client_id;
  return jsonb_build_object('approved', p_approve, 'partner_id', (v_added ->> 'partner_id')::bigint, 'user_id', (v_added ->> 'user_id')::bigint,
                            'to', v_app.email, 'name', v_app.name, 'program', v_program);
end;
$$;

revoke execute on function public.partner_application_submit(text, text, text, text, text, text, bytea) from public, anon, authenticated;
revoke execute on function public.partner_application_confirm(text, bytea) from public, anon, authenticated;
grant execute on function public.partner_application_submit(text, text, text, text, text, text, bytea) to service_role;
grant execute on function public.partner_application_confirm(text, bytea) to service_role;
revoke execute on function public.partner_application_decide(bigint, boolean) from public, anon, service_role;
grant execute on function public.partner_application_decide(bigint, boolean) to authenticated;
