-- Agency OS: one billing record per client, readable and writable by the agency's owners and admins only (after MFA).
-- Staff, other agencies and members without MFA get no row and cannot write one. The API never deletes a record;
-- it goes away with its client (on delete cascade) or through service_role.

-- Ids of the clients whose agency the caller owns or administers, and only after MFA (aal2).
-- Used as `client_id = any (array(select private.admin_client_ids()))`; the array() is an
-- uncorrelated InitPlan, so it runs once per statement, not once per row.
create function private.admin_client_ids() returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select c.id
  from public.clients c
  join public.agency_members m on m.agency_id = c.agency_id
  where m.user_id = (select auth.uid())
    and m.role in ('owner', 'admin')
    and (select auth.jwt() ->> 'aal') = 'aal2';
$$;

revoke execute on function private.admin_client_ids() from public, anon, authenticated;
grant execute on function private.admin_client_ids() to authenticated; -- policies run as the caller

create table public.client_billing (
  client_id bigint primary key references public.clients (id) on delete cascade,
  monthly_fee_cents bigint not null default 0 check (monthly_fee_cents >= 0),
  setup_fee_cents bigint not null default 0 check (setup_fee_cents >= 0),
  term_months int check (term_months between 1 and 120),
  started_on date,
  went_live_on date check (went_live_on >= started_on),
  term_ends_on date check (term_ends_on >= started_on),
  billing_status text not null default 'active' check (billing_status in ('active', 'past_due', 'paused', 'canceled')),
  notes text check (char_length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger set_updated_at before update on public.client_billing
  for each row execute function private.set_updated_at();

alter table public.client_billing enable row level security;

revoke all on public.client_billing from anon, authenticated, service_role;
grant select, insert, update on public.client_billing to authenticated;
grant select, insert, update, delete on public.client_billing to service_role;

create policy client_billing_select on public.client_billing for select to authenticated
  using (client_id = any (array(select private.admin_client_ids())));

create policy client_billing_insert on public.client_billing for insert to authenticated
  with check (client_id = any (array(select private.admin_client_ids())));

create policy client_billing_update on public.client_billing for update to authenticated
  using (client_id = any (array(select private.admin_client_ids())))
  with check (client_id = any (array(select private.admin_client_ids())));
-- No delete policy and no delete grant for authenticated.
