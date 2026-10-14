-- Automation engine Task 90, fix round 1 (review M1, M3, M4; ruling EN196). EN13: re-stamped before the engine merges; nothing depends on
-- the stamp.
--  * M1: the Texas deadline says whom it covers (research line 73: sales-based financing only, MCA-style).
--  * M4: a yearly date must exist in every year: 02-29, 02-30, 02-31 and the 31st of a 30-day month are refused.
--  * "Does not apply" (EN196): private.state_deadline_skips, one row per client, state and kind, with who and when. Owners and admins
--    write it through public.state_deadline_skip (security definer: private.require_client_admin, so aal2 and CR007 for staff); members
--    read it through public.state_deadlines_skipped (the clients they reach after MFA). A skipped deadline is not listed and gets no alert
--    and no task; undoing the skip brings it back. No registration is written.
--  * private.state_deadlines_open (newest: 20261014113056_state_deadlines_private.sql): leaves skipped deadlines out; every other line is
--    unchanged. public.state_deadlines_due (same file): the same body with a ponytail note (M3); grants restated.

update private.state_deadlines set applies_to = 'Only for businesses that broker sales-based financing, such as merchant cash advances.'
where state = 'TX' and kind = 'sales_based_broker';

alter table private.state_deadlines drop constraint state_deadlines_every_year_check,
  add constraint state_deadlines_every_year_check
    check (every_year ~ '^((0[13578]|1[02])-(0[1-9]|[12][0-9]|3[01])|(0[469]|11)-(0[1-9]|[12][0-9]|30)|02-(0[1-9]|1[0-9]|2[0-8]))$');

-- ---------------------------------------------------------------- does not apply

create table private.state_deadline_skips (
  client_id bigint not null references public.clients (id) on delete cascade,
  state char(2) not null,
  kind text not null,
  skipped_by uuid references auth.users (id) on delete set null,
  skipped_at timestamptz not null default now(),
  primary key (client_id, state, kind),
  foreign key (state, kind) references private.state_deadlines (state, kind) on delete cascade
);
create index state_deadline_skips_skipped_by_idx on private.state_deadline_skips (skipped_by);
revoke all on private.state_deadline_skips from public, anon, authenticated, service_role;

-- Says that a deadline does not apply to a funding client (p_skip true), or that it does again (false). Owners and admins of the client's
-- agency, after MFA. Returns whether anything changed.
create function public.state_deadline_skip(p_client_id bigint, p_state text, p_kind text, p_skip boolean) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_admin(p_client_id);
  if not exists (select 1 from public.clients c where c.id = p_client_id and c.pack_key = 'funding')
     or not exists (select 1 from private.state_deadlines d where d.state = p_state and d.kind = p_kind)
     or p_skip is null then
    raise exception 'not a deadline of this client' using errcode = '22023';
  end if;
  if p_skip then
    insert into private.state_deadline_skips (client_id, state, kind, skipped_by) values (p_client_id, p_state, p_kind, (select auth.uid()))
    on conflict do nothing;
  else
    delete from private.state_deadline_skips s where s.client_id = p_client_id and s.state = p_state and s.kind = p_kind;
  end if;
  return found;
end;
$$;
revoke execute on function public.state_deadline_skip(bigint, text, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.state_deadline_skip(bigint, text, text, boolean) to authenticated;

-- The deadlines marked as not applying, of the clients the caller reaches after MFA (or of one client), with who and when.
create function public.state_deadlines_skipped(p_client_id bigint default null)
returns table (client_id bigint, agency_id bigint, client_name text, state text, state_name text, kind text, what text, skipped_by uuid,
               skipped_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.agency_id, c.name, d.state::text, d.state_name, d.kind, d.what, s.skipped_by, s.skipped_at
  from private.state_deadline_skips s
  join public.clients c on c.id = s.client_id
  join private.state_deadlines d on d.state = s.state and d.kind = s.kind
  where c.deleted_at is null and (p_client_id is null or c.id = p_client_id)
    and c.id = any (array(select private.accessible_client_ids()))
  order by c.name, d.state, d.kind;
$$;
revoke execute on function public.state_deadlines_skipped(bigint) from public, anon, authenticated;
grant execute on function public.state_deadlines_skipped(bigint) to authenticated, service_role;

-- ---------------------------------------------------------------- the open deadlines, without the skipped ones

create or replace function private.state_deadlines_open(p_client_id bigint, p_today date)
returns table (client_id bigint, agency_id bigint, client_name text, state text, state_name text, kind text, what text, due_on date,
               applies_to text, source_url text)
language sql stable set search_path = ''
as $$
  select c.id, c.agency_id, c.name, d.state::text, d.state_name, d.kind, d.what, x.due, d.applies_to, d.source_url
  from public.clients c
  cross join private.state_deadlines d
  cross join lateral (select coalesce(p_today, (now() at time zone c.timezone)::date) as today) t
  cross join lateral (
    select coalesce(d.due_on,
                    case when make_date(extract(year from t.today)::int, md.m, md.dd) >= t.today
                         then make_date(extract(year from t.today)::int, md.m, md.dd)
                         else make_date(extract(year from t.today)::int + 1, md.m, md.dd) end) as due
    from (select split_part(d.every_year, '-', 1)::int as m, split_part(d.every_year, '-', 2)::int as dd) md
  ) x
  where c.pack_key = 'funding' and c.deleted_at is null and (p_client_id is null or c.id = p_client_id)
    and (not d.if_registered
         or exists (select 1 from public.registrations r where r.client_id = c.id and r.state = d.state and r.kind = d.kind and r.status <> 'lapsed'))
    and not exists (select 1 from public.registrations r
                    where r.client_id = c.id and r.state = d.state and r.kind = d.kind and r.status <> 'lapsed'
                      and (d.every_year is null or r.renews_on > x.due))
    and not exists (select 1 from private.state_deadline_skips s where s.client_id = c.id and s.state = d.state and s.kind = d.kind)
  order by x.due, c.name, d.state;
$$;
revoke execute on function private.state_deadlines_open(bigint, date) from public, anon, authenticated, service_role;

create or replace function public.state_deadlines_due(p_client_id bigint default null, p_today date default null)
returns table (client_id bigint, agency_id bigint, client_name text, state text, state_name text, kind text, what text, due_on date,
               applies_to text, source_url text)
language sql stable security definer set search_path = ''
as $$
  -- ponytail: the open lines are worked out for every funding client on the platform, then filtered to the caller's (the definer is not
  -- inlined), so an Agency HQ load grows with all funding clients; filter c.id inside state_deadlines_open when that count grows.
  select d.* from private.state_deadlines_open(p_client_id, p_today) d
  where d.client_id = any (array(select private.accessible_client_ids()))
  order by d.due_on, d.client_name, d.state;
$$;
revoke execute on function public.state_deadlines_due(bigint, date) from public, anon, authenticated;
grant execute on function public.state_deadlines_due(bigint, date) to authenticated, service_role;
