-- Grant intelligence Task 1 (spec §4.1, §8, §9.1): a private grant workspace per company of a funding client account, the staff who work
-- on it, the reach rule every later workspace table's policy uses, and the alert to each person assigned.
--  * grant_workspaces: one per company (unique company_id), whose company never changes (trigger). Members read the workspaces they
--    reach; only the functions below write.
--  * grant_workspace_staff: the staff on a workspace. A row needs the member's assignment to the client and ends with it (cascade).
--    Owners and admins are not listed: they reach every workspace of their agency's clients.
--  * private.grant_workspace_ids(): the workspaces the caller reaches after MFA. Policies use it as
--    `id = any (array(select private.grant_workspace_ids()))`.
--  * grant_workspace_create, grant_workspace_staff_set, grant_workspace_archive: owners and admins only (GR004), each audited
--    (grant_workspace.create, .staff, .archive); each newly assigned person is told through private.grant_notify.
--  * private.outbound_finder_company_remove keeps a company that has a grant workspace.
-- Not to confuse with client_grants / grant_set: those are staff access powers (money, vault).

-- ---------------------------------------------------------------- tables

create table public.grant_workspaces (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  company_id bigint not null,
  primary_contact_id bigint, -- tasks attach here: they link to contacts or deals, not companies
  status text not null default 'active' check (status in ('active', 'archived')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  constraint grant_workspaces_company_id_key unique (company_id),
  constraint grant_workspaces_client_id_id_key unique (client_id, id),
  -- target of the company-bound document key (spec §4.3.1, Task 2)
  constraint grant_workspaces_client_company_id_key unique (client_id, company_id, id),
  -- the company's delete is guarded by Task 4 (GR003) while it owns protected documents
  foreign key (client_id, company_id) references public.companies (client_id, id) on delete cascade,
  foreign key (client_id, primary_contact_id) references public.contacts (client_id, id) on delete set null (primary_contact_id)
);
create index grant_workspaces_client_contact_idx on public.grant_workspaces (client_id, primary_contact_id);
create index grant_workspaces_created_by_idx on public.grant_workspaces (created_by);

create table public.grant_workspace_staff (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  user_id uuid not null,
  assigned_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(), -- the house rule for every public table (schema.test.sql)
  constraint grant_workspace_staff_workspace_user_key unique (workspace_id, user_id),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  -- a staff member must be assigned to the client, and losing that assignment removes this one
  foreign key (client_id, user_id) references public.client_assignments (client_id, user_id) on delete cascade
);
create index grant_workspace_staff_user_client_idx on public.grant_workspace_staff (user_id, client_id); -- grant_workspace_ids, the assignment cascade
create index grant_workspace_staff_client_workspace_idx on public.grant_workspace_staff (client_id, workspace_id);
create index grant_workspace_staff_assigned_by_idx on public.grant_workspace_staff (assigned_by);

create trigger set_updated_at before update on public.grant_workspaces
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.grant_workspace_staff
  for each row execute function private.set_updated_at();

-- company_id never changes after creation, whoever writes (members hold no update grant at all)
create function private.grant_workspace_company_fixed() returns trigger
language plpgsql set search_path = ''
as $$
begin
  raise exception 'A grant workspace keeps its company.' using errcode = '42501';
end;
$$;
revoke execute on function private.grant_workspace_company_fixed() from public, anon, authenticated, service_role;

create trigger grant_workspaces_company_fixed before update of company_id on public.grant_workspaces
  for each row when (new.company_id is distinct from old.company_id) execute function private.grant_workspace_company_fixed();

-- ---------------------------------------------------------------- who reaches which workspace

-- Owners and admins: every workspace of their agency's clients. Staff: the workspaces they are on, of clients they reach. Both after MFA
-- with a live session, and never a client in Deleted (admin_client_ids and accessible_client_ids check all three).
create function private.grant_workspace_ids() returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select w.id from public.grant_workspaces w where w.client_id in (select private.admin_client_ids())
  union
  select s.workspace_id from public.grant_workspace_staff s
  where s.user_id = (select auth.uid()) and s.client_id in (select private.accessible_client_ids());
$$;
revoke execute on function private.grant_workspace_ids() from public, anon, authenticated, service_role;
grant execute on function private.grant_workspace_ids() to authenticated; -- policies run as the caller

alter table public.grant_workspaces enable row level security;
alter table public.grant_workspace_staff enable row level security;

revoke all on public.grant_workspaces, public.grant_workspace_staff from public, anon, authenticated, service_role;
grant select on public.grant_workspaces, public.grant_workspace_staff to authenticated, service_role;

create policy grant_workspaces_select on public.grant_workspaces for select to authenticated
  using (id = any (array(select private.grant_workspace_ids())));
create policy grant_workspace_staff_select on public.grant_workspace_staff for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy and no write grant: the functions below (security definer) write.

-- ---------------------------------------------------------------- who is told

-- The agency's owners and admins of a client, oldest first. No API role calls it.
create function private.grant_admins(p_client_id bigint) returns uuid[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(m.user_id order by m.created_at, m.id), '{}')
  from public.clients c
  join public.agency_members m on m.agency_id = c.agency_id
  where c.id = p_client_id and m.role in ('owner', 'admin');
$$;

-- The staff assigned to a workspace, first assigned first. No API role calls it.
create function private.grant_workspace_audience(p_workspace_id bigint) returns uuid[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(s.user_id order by s.created_at, s.id), '{}')
  from public.grant_workspace_staff s
  where s.workspace_id = p_workspace_id;
$$;

-- One alert per person, keyed p_key:<user id>; the same key again counts a repeat, takes the new text and link and makes it unread again.
-- As notification_add (20261013094433_team_alerts_fixes.sql): nothing for a Deleted client or a person who does not reach the client, and
-- the text redacted (never an SSN, a card number or a link token). No API role calls it.
create function private.grant_notify(p_client_id bigint, p_user_ids uuid[], p_text text, p_link text, p_key text) returns void
language sql security definer set search_path = ''
as $$
  insert into public.notifications as n (client_id, user_id, text, link, engine_key)
  select p_client_id, x.u, left(btrim(private.redact_text(p_text)), 300), p_link, p_key || ':' || x.u
  from (select distinct unnest(p_user_ids) as u) x
  where x.u is not null
    and exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is null)
    and p_client_id in (select private.client_ids_of(x.u))
  on conflict (client_id, engine_key) do update
    set text = excluded.text, link = excluded.link, repeats = n.repeats + 1, read_at = null, last_at = now();
$$;

revoke execute on function private.grant_admins(bigint), private.grant_workspace_audience(bigint),
  private.grant_notify(bigint, uuid[], text, text, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the writers (owners and admins, after MFA)

-- Makes the company's workspace and assigns p_staff (grant_workspace_staff_set). 42501 for a client the caller cannot reach, GR004 for
-- staff, 23503 for a company not in the client or a primary contact that is not the company's, 23505 when the company has one already.
create function public.grant_workspace_create(p_client_id bigint, p_company_id bigint, p_primary_contact_id bigint, p_staff uuid[])
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  perform private.require_client_access(p_client_id);
  if not private.is_client_admin(p_client_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  -- before the insert: its unique check (23505) would tell another agency's company id from one that does not exist
  if not exists (select 1 from public.companies k where k.client_id = p_client_id and k.id = p_company_id) then
    raise exception 'This company is not in this client account.' using errcode = '23503';
  end if;
  if p_primary_contact_id is not null and not exists (
       select 1 from public.contacts k where k.client_id = p_client_id and k.id = p_primary_contact_id and k.company_id = p_company_id) then
    raise exception 'The primary contact must be a contact of the company.' using errcode = '23503';
  end if;

  insert into public.grant_workspaces (client_id, company_id, primary_contact_id, created_by)
  values (p_client_id, p_company_id, p_primary_contact_id, (select auth.uid()))
  returning id into v_id;

  perform private.audit((select c.agency_id from public.clients c where c.id = p_client_id), p_client_id, 'grant_workspace.create',
    'grant_workspace', v_id::text, null, jsonb_build_object('company_id', p_company_id, 'primary_contact_id', p_primary_contact_id),
    (select auth.uid()));
  perform public.grant_workspace_staff_set(v_id, p_staff);
  return v_id;
end;
$$;

-- Makes p_staff the workspace's whole staff list, changing only the difference. 42501 for a workspace the caller cannot reach (or none),
-- GR004 for staff, 22023 for a null id, GR005 for a person not assigned to the client. Audited when the list changes; each person
-- added is told.
create function public.grant_workspace_staff_set(p_workspace_id bigint, p_staff uuid[]) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids uuid[] := coalesce(p_staff, '{}');
  v_client bigint;
  v_company text;
  v_before uuid[];
  v_after uuid[];
  v_added uuid[];
begin
  select w.client_id into v_client from public.grant_workspaces w where w.id = p_workspace_id;
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;
  perform private.require_client_access(v_client);
  if not private.is_client_admin(v_client) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if array_position(v_ids, null) is not null then
    raise exception 'staff ids must not be null' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_ids) u
             where not exists (select 1 from public.client_assignments a where a.client_id = v_client and a.user_id = u)) then
    raise exception 'This person is not assigned to this client account.' using errcode = 'GR005';
  end if;

  -- one change at a time per workspace, so two saves cannot interleave
  select k.name into v_company
  from public.grant_workspaces w join public.companies k on k.client_id = w.client_id and k.id = w.company_id
  where w.id = p_workspace_id
  for update of w;

  v_before := private.grant_workspace_audience(p_workspace_id);
  delete from public.grant_workspace_staff s where s.workspace_id = p_workspace_id and s.user_id <> all (v_ids);
  with added as (
    insert into public.grant_workspace_staff (client_id, workspace_id, user_id, assigned_by)
    select distinct v_client, p_workspace_id, u, (select auth.uid()) from unnest(v_ids) u
    on conflict (workspace_id, user_id) do nothing
    returning user_id)
  select coalesce(array_agg(a.user_id), '{}') into v_added from added a;
  v_after := private.grant_workspace_audience(p_workspace_id);

  if v_after is distinct from v_before then
    perform private.audit((select c.agency_id from public.clients c where c.id = v_client), v_client, 'grant_workspace.staff',
      'grant_workspace', p_workspace_id::text, jsonb_build_object('staff', v_before), jsonb_build_object('staff', v_after),
      (select auth.uid()));
  end if;
  -- 40 characters around the name; the alert holds 300
  perform private.grant_notify(v_client, v_added, 'You were assigned to ' || left(v_company, 260) || '''s grant workspace.',
    '/clients/' || v_client || '/grants/customers/' || p_workspace_id, 'grant_workspace:' || p_workspace_id || ':assigned');
end;
$$;

-- Archives the workspace; archiving one already archived changes nothing. 42501 for a workspace the caller cannot reach (or none), GR004
-- for staff.
create function public.grant_workspace_archive(p_workspace_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
begin
  select w.client_id into v_client from public.grant_workspaces w where w.id = p_workspace_id;
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;
  perform private.require_client_access(v_client);
  if not private.is_client_admin(v_client) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;

  update public.grant_workspaces w set status = 'archived', archived_at = now() where w.id = p_workspace_id and w.status = 'active';
  if found then
    perform private.audit((select c.agency_id from public.clients c where c.id = v_client), v_client, 'grant_workspace.archive',
      'grant_workspace', p_workspace_id::text, '{"status": "active"}', '{"status": "archived"}', (select auth.uid()));
  end if;
end;
$$;

revoke execute on function public.grant_workspace_create(bigint, bigint, bigint, uuid[]), public.grant_workspace_staff_set(bigint, uuid[]),
  public.grant_workspace_archive(bigint) from public, anon;
grant execute on function public.grant_workspace_create(bigint, bigint, bigint, uuid[]), public.grant_workspace_staff_set(bigint, uuid[]),
  public.grant_workspace_archive(bigint) to authenticated;

-- ---------------------------------------------------------------- the finder's company clean-up keeps a grant customer

-- As in 20261027102233_prospecting_screens.sql (its newest body), and a company with a grant workspace stays (`grant_workspace`): its
-- delete would take the workspace with it, unaudited. Every other line is unchanged; the revoke is restated.
create or replace function private.outbound_finder_company_remove(p_client_id bigint, p_company_id bigint) returns text
language plpgsql set search_path = ''
as $$
declare
  v_why text;
begin
  v_why := case
    when exists (select 1 from public.contacts k where k.client_id = p_client_id and k.company_id = p_company_id) then 'contact'
    when exists (select 1 from public.opportunities o where o.client_id = p_client_id and o.company_id = p_company_id) then 'deal'
    when exists (select 1 from public.business_audits a where a.client_id = p_client_id and a.company_id = p_company_id and a.mode = 'full') then 'audit'
    when exists (select 1 from public.outbound_leads l where l.client_id = p_client_id and l.company_id = p_company_id) then 'other_lead'
    when exists (select 1 from public.grant_workspaces w where w.client_id = p_client_id and w.company_id = p_company_id) then 'grant_workspace'
  end;
  if v_why is null then
    delete from public.companies c where c.client_id = p_client_id and c.id = p_company_id;
  end if;
  return v_why;
end;
$$;
revoke execute on function private.outbound_finder_company_remove(bigint, bigint) from public, anon, authenticated, service_role;
