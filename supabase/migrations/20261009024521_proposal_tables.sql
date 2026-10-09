-- Proposal Generator (spec §11): the agency's plans and prices, one proposal per deal, and its immutable sent versions.
-- These tables follow client_billing (Agency OS §4): owners and admins only, after MFA. Staff, other agencies and members
-- without MFA get no row and cannot write one. Plans and prices are changed by owners only. The API never deletes a row;
-- a proposal goes with its deal or client (on delete cascade), a version with its proposal, or through service_role.
--
-- Carried to the GHL parity pack (preflight F24):
--  * proposals_update lets an owner or admin write link_expires_at, visit_count and created_by through the API (an admin could stretch a
--    link past 90 days). Accepted for these trusted roles; the send and view functions (Task 8) are the intended writers.
--  * Once parity lands, the proposal tables join admin_only() like client_billing, and "Delete permanently" on a contact removes
--    that contact's proposals (and, with them, their versions).

-- Ids of the agencies where the caller holds one of the given roles, and only after MFA (aal2).
-- Used as `agency_id = any (array(select private.agency_ids_with_role(array['owner'])))`; the array() is an
-- uncorrelated InitPlan, so it runs once per statement, not once per row.
create function private.agency_ids_with_role(p_roles text[]) returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select m.agency_id
  from public.agency_members m
  where m.user_id = (select auth.uid())
    and m.role = any (p_roles)
    and (select auth.jwt() ->> 'aal') = 'aal2';
$$;

revoke execute on function private.agency_ids_with_role(text[]) from public, anon, authenticated;
grant execute on function private.agency_ids_with_role(text[]) to authenticated; -- policies run as the caller

-- ---------------------------------------------------------------- plans and prices (one row per agency)

create table public.agency_offer (
  agency_id bigint primary key references public.agencies (id) on delete cascade,
  plans jsonb not null default '{}' check (jsonb_typeof(plans) = 'object'),
  guarantee jsonb not null default '{}' check (jsonb_typeof(guarantee) = 'object'),
  terms jsonb not null default '{}' check (jsonb_typeof(terms) = 'object'),
  -- the approved answers for the later Ask Claude panel (FaqEntry[])
  faq jsonb not null default '[]' check (jsonb_typeof(faq) = 'array' and octet_length(faq::text) <= 50000),
  annual_discount_bp int not null default 0 check (annual_discount_bp between 0 and 5000),
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index agency_offer_updated_by_idx on public.agency_offer (updated_by);

create trigger set_updated_at before update on public.agency_offer
  for each row execute function private.set_updated_at();

alter table public.agency_offer enable row level security;

revoke all on public.agency_offer from anon, authenticated, service_role;
grant select, insert, update on public.agency_offer to authenticated;
grant select, insert, update, delete on public.agency_offer to service_role;

create policy agency_offer_select on public.agency_offer for select to authenticated
  using (agency_id = any (array(select private.agency_ids_with_role(array['owner', 'admin']))));

create policy agency_offer_insert on public.agency_offer for insert to authenticated
  with check (agency_id = any (array(select private.agency_ids_with_role(array['owner'])))
              and updated_by = (select auth.uid()));

create policy agency_offer_update on public.agency_offer for update to authenticated
  using (agency_id = any (array(select private.agency_ids_with_role(array['owner']))))
  with check (agency_id = any (array(select private.agency_ids_with_role(array['owner'])))
              and updated_by = (select auth.uid()));
-- No delete policy and no delete grant for authenticated.

-- ---------------------------------------------------------------- proposals (one per deal)

create table public.proposals (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  opportunity_id bigint not null,
  draft jsonb not null default '{}' check (jsonb_typeof(draft) = 'object' and octet_length(draft::text) <= 100000),
  link_token_hash bytea unique check (octet_length(link_token_hash) = 32),
  link_expires_at timestamptz,
  link_revoked_at timestamptz,
  first_viewed_at timestamptz,
  last_viewed_at timestamptz,
  visit_count int not null default 0 check (visit_count >= 0),
  -- Only marks the last follow-up task, with no foreign key: a deleted task reads as "not open".
  followup_task_id bigint,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, opportunity_id), -- one proposal per deal (opportunity ids are unique, so this is also the spec's unique opportunity_id)
  unique (client_id, id), -- target of proposal_versions' key
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete cascade
);
create index proposals_created_by_idx on public.proposals (created_by);

create trigger set_updated_at before update on public.proposals
  for each row execute function private.set_updated_at();

alter table public.proposals enable row level security;

revoke all on public.proposals from anon, authenticated, service_role;
grant select, insert, update on public.proposals to authenticated;
grant select, insert, update, delete on public.proposals to service_role;

create policy proposals_select on public.proposals for select to authenticated
  using (client_id = any (array(select private.admin_client_ids())));

create policy proposals_insert on public.proposals for insert to authenticated
  with check (client_id = any (array(select private.admin_client_ids()))
              and created_by = (select auth.uid()));

create policy proposals_update on public.proposals for update to authenticated
  using (client_id = any (array(select private.admin_client_ids())))
  with check (client_id = any (array(select private.admin_client_ids())));
-- No delete policy and no delete grant for authenticated.

-- ---------------------------------------------------------------- sent versions (immutable)

create table public.proposal_versions (
  id bigint generated always as identity primary key,
  proposal_id bigint not null,
  client_id bigint not null references public.clients (id) on delete cascade,
  version int not null check (version >= 1),
  content jsonb not null check (jsonb_typeof(content) = 'object' and octet_length(content::text) <= 1000000),
  valid_until date not null, -- the "prices valid until" day of this version
  sent_by uuid references auth.users (id) on delete set null,
  sent_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(), -- the schema guard wants it on every table; no update grant exists
  unique (proposal_id, version),
  foreign key (client_id, proposal_id) references public.proposals (client_id, id) on delete cascade
);
create index proposal_versions_proposal_idx on public.proposal_versions (client_id, proposal_id);
create index proposal_versions_sent_by_idx on public.proposal_versions (sent_by);

create trigger set_updated_at before update on public.proposal_versions
  for each row execute function private.set_updated_at();

alter table public.proposal_versions enable row level security;

revoke all on public.proposal_versions from anon, authenticated, service_role;
grant select, insert on public.proposal_versions to authenticated;
grant select, insert, update, delete on public.proposal_versions to service_role;

create policy proposal_versions_select on public.proposal_versions for select to authenticated
  using (client_id = any (array(select private.admin_client_ids())));

create policy proposal_versions_insert on public.proposal_versions for insert to authenticated
  with check (client_id = any (array(select private.admin_client_ids()))
              and sent_by = (select auth.uid()));
-- No update or delete policy and no update or delete grant for authenticated: a sent version never changes.
