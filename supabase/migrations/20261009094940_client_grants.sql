-- Funding & Credit pack Task 1 (spec §3): money and vault grants for assigned staff.
-- Owners and admins hold every power on every client of their agency. A staff member holds `money` (fees and commissions) or `vault`
-- (stored documents and numbers) on a client only through a grant on that client, which needs the member's assignment to it and ends
-- with it (a changed assignment list, a promotion to owner or admin, a removal). Only grant_set writes grants; every grant that is added
-- or ends is audited (grant.added / grant.removed), whatever ended it. Everything needs MFA (aal2).

-- ---------------------------------------------------------------- client_grants

-- `kind`, not `grant`: GRANT is a reserved word.
create table public.client_grants (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  user_id uuid not null,
  kind text not null check (kind in ('money', 'vault')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint client_grants_client_user_kind_key unique (client_id, user_id, kind),
  -- a grant needs the member's assignment to the client and ends with it
  constraint client_grants_assignment_fkey foreign key (client_id, user_id)
    references public.client_assignments (client_id, user_id) on delete cascade
);
create index client_grants_user_client_idx on public.client_grants (user_id, client_id); -- money_client_ids, vault_client_ids
create index client_grants_created_by_idx on public.client_grants (created_by);

create trigger set_updated_at before update on public.client_grants
  for each row execute function private.set_updated_at();

alter table public.client_grants enable row level security;

revoke all on public.client_grants from anon, authenticated, service_role;
grant select on public.client_grants to authenticated;
grant select, insert, update, delete on public.client_grants to service_role;

-- Owners and admins read the grants of their agency's clients; a member reads their own powers through client_powers.
create policy client_grants_select on public.client_grants for select to authenticated
  using (client_id = any (array(select private.admin_client_ids())));
-- No write policy and no write grant for authenticated: grant_set (security definer) writes grants.

-- ---------------------------------------------------------------- who holds money and vault

-- Ids of the clients where the caller holds the money power, after MFA (aal2): every client of the agencies they own or administer, plus
-- the clients where they hold the money grant. Later tables use it as `client_id = any (array(select private.money_client_ids()))`.
create function private.money_client_ids() returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select id from private.admin_client_ids() as id
  union
  select g.client_id
  from public.client_grants g
  where g.user_id = (select auth.uid()) and g.kind = 'money' and (select auth.jwt() ->> 'aal') = 'aal2';
$$;

-- As money_client_ids, for the vault.
create function private.vault_client_ids() returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select id from private.admin_client_ids() as id
  union
  select g.client_id
  from public.client_grants g
  where g.user_id = (select auth.uid()) and g.kind = 'vault' and (select auth.jwt() ->> 'aal') = 'aal2';
$$;

revoke execute on function private.money_client_ids() from public, anon, authenticated;
revoke execute on function private.vault_client_ids() from public, anon, authenticated;
grant execute on function private.money_client_ids() to authenticated; -- policies run as the caller
grant execute on function private.vault_client_ids() to authenticated;

-- The caller's own powers on one client: admin (owner or admin of its agency), money and vault. All false without MFA or without access.
-- Decides what the app shows; the tables enforce the same rules.
create function public.client_powers(p_client_id bigint) returns table (admin boolean, money boolean, vault boolean)
language sql stable security definer set search_path = ''
as $$
  select coalesce(p_client_id in (select private.admin_client_ids()), false),
         coalesce(p_client_id in (select private.money_client_ids()), false),
         coalesce(p_client_id in (select private.vault_client_ids()), false);
$$;

revoke execute on function public.client_powers(bigint) from public, anon;
grant execute on function public.client_powers(bigint) to authenticated;

-- ---------------------------------------------------------------- grant_set (owners and admins, after MFA)

-- Gives (p_on) or takes away a staff member's money or vault grant on a client. CR007 for staff, 42501 for a client the caller cannot
-- reach (require_client_admin); 22023 when p_user_id is an owner or admin of the client's agency (they hold every power already); 23503
-- when p_user_id is not assigned to the client; 23514 for a grant other than money or vault, or no on/off. Giving a grant held already, or
-- taking one not held, changes nothing. The audit row comes from the trigger below.
create function public.grant_set(p_client_id bigint, p_user_id uuid, p_grant text, p_on boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_admin(p_client_id);

  if p_grant is null or p_grant not in ('money', 'vault') or p_on is null then
    raise exception 'a grant is money or vault, given or taken away' using errcode = '23514';
  end if;

  if exists (select 1
             from public.agency_members m
             join public.clients c on c.agency_id = m.agency_id
             where c.id = p_client_id and m.user_id = p_user_id and m.role in ('owner', 'admin')) then
    raise exception 'Owners and admins already have this access.' using errcode = '22023';
  end if;

  if p_on then
    insert into public.client_grants (client_id, user_id, kind, created_by)
    values (p_client_id, p_user_id, p_grant, (select auth.uid()))
    on conflict (client_id, user_id, kind) do nothing;
  else
    delete from public.client_grants g where g.client_id = p_client_id and g.user_id = p_user_id and g.kind = p_grant;
  end if;
end;
$$;

revoke execute on function public.grant_set(bigint, uuid, text, boolean) from public, anon;
grant execute on function public.grant_set(bigint, uuid, text, boolean) to authenticated;

-- ---------------------------------------------------------------- audit

-- After every insert and delete on client_grants: grant.added / grant.removed, object `client_grant` = the member's user id, before/after
-- {"grant": kind}, actor auth.uid() (null: the system or a script). Ids and the kind only. It covers grant_set and every grant that ends
-- with its assignment (assignment list changed, promotion, removal). It writes nothing for a row whose client or agency no longer exists:
-- a client or agency delete is audited by itself (client.deleted), and an agency delete takes its audit rows with it (PF2/PF5).
-- Security definer (it writes audit_log through private.audit, which no API role may call), owned by postgres, called only as a trigger.
create function private.audit_client_grants() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.client_grants;
  v_agency_id bigint;
  v_grant jsonb;
begin
  if tg_op = 'DELETE' then
    v_row := old;
  else
    v_row := new;
  end if;

  select c.agency_id into v_agency_id
  from public.clients c
  join public.agencies a on a.id = c.agency_id
  where c.id = v_row.client_id;
  if not found then
    return null;
  end if;

  v_grant := jsonb_build_object('grant', v_row.kind);
  perform private.audit(v_agency_id, v_row.client_id,
    case tg_op when 'INSERT' then 'grant.added' else 'grant.removed' end,
    'client_grant', v_row.user_id::text,
    case when tg_op = 'DELETE' then v_grant end,
    case when tg_op = 'INSERT' then v_grant end,
    (select auth.uid()));
  return null;
end;
$$;

revoke execute on function private.audit_client_grants() from public, anon, authenticated, service_role;

create trigger audit_client_grants after insert or delete on public.client_grants
  for each row execute function private.audit_client_grants();
