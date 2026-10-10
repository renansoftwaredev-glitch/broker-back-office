-- Funding & Credit pack Task 17: state rules, registrations and the incident register (research CD §3.1, §8.2, §11.2 V9, §11.4).
--  * state_rules: the agency's copy of the state commercial-financing disclosure rules. The migration seeds no row: the app loads the
--    research's machine copy (src/lib/funding/state-rules.json) for the caller's agency (seedStateRules). Every member reads them; owners and
--    admins write them. Each row keeps its source URL and the day it was last verified. The offer disclosure gate (Tasks 23, 25) reads them.
--  * registrations: a client's own state registrations and bonds (CD §11.4 D3). Records only: nothing in the CRM is refused because a
--    registration is missing (ruling FR36). Whoever reaches the client reads them; owners and admins write them.
--  * security_incidents: the incident register (CD §11.2 V9), for owners only, every verb. The summary holds no consumer data and no
--    sensitive number (Task 2's guard); counts of consumers are kept by state; notices hold the day each was sent. Every write is audited by
--    a definer trigger, and those audit rows are for owners only as well.

-- ---------------------------------------------------------------- state rules (agency)

create table public.state_rules (
  id bigint generated always as identity primary key,
  agency_id bigint not null references public.agencies (id) on delete cascade,
  state char(2) not null check (state ~ '^[A-Z]{2}$'),
  law text not null check (char_length(law) between 1 and 300),
  -- PRODUCTS (src/lib/funding/rules.ts)
  products text[] not null check (cardinality(products) > 0 and products <@ '{commercial_loan,open_end,factoring,sales_based,lease}'),
  -- the per-transaction threshold in cents; null: no dollar cap. max_inclusive: whether an offer of exactly the cap is covered.
  max_amount_cents bigint check (max_amount_cents > 0),
  max_inclusive boolean,
  broker_registration boolean not null,
  disclosure_by text check (char_length(disclosure_by) <= 2000),
  retention_years int check (retention_years between 1 and 50),
  source_url text not null check (source_url ~ '^https://' and char_length(source_url) <= 500),
  last_verified_on date not null,
  notes text check (char_length(notes) <= 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint state_rules_agency_state_law_key unique (agency_id, state, law),
  constraint state_rules_cap_check check ((max_amount_cents is null) = (max_inclusive is null))
);

create trigger set_updated_at before update on public.state_rules for each row execute function private.set_updated_at();

alter table public.state_rules enable row level security;

revoke all on public.state_rules from anon, authenticated, service_role;
grant select, insert, update, delete on public.state_rules to authenticated, service_role;

create policy state_rules_select on public.state_rules for select to authenticated
  using (agency_id = any (array(select private.agency_ids_with_role(array['owner', 'admin', 'staff']))));
create policy state_rules_insert on public.state_rules for insert to authenticated
  with check (agency_id = any (array(select private.admin_agency_ids())));
create policy state_rules_update on public.state_rules for update to authenticated
  using (agency_id = any (array(select private.admin_agency_ids())))
  with check (agency_id = any (array(select private.admin_agency_ids())));
create policy state_rules_delete on public.state_rules for delete to authenticated
  using (agency_id = any (array(select private.admin_agency_ids())));

-- ---------------------------------------------------------------- registrations (client; records only, FR36)

create table public.registrations (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  state char(2) not null check (state ~ '^[A-Z]{2}$'),
  -- REGISTRATION_KINDS (src/lib/funding/rules.ts)
  kind text not null check (kind in ('commercial_broker', 'sales_based_broker', 'credit_services', 'credit_services_bond')),
  -- the NMLS or state registration number
  number text check (char_length(number) <= 100),
  status text not null default 'active' check (status in ('active', 'pending', 'lapsed')),
  renews_on date,
  -- MAX_VALUE_CENTS, as opportunities.value_cents
  bond_cents bigint check (bond_cents between 0 and 100000000000),
  bond_expires_on date,
  -- the registration or bond certificate in the vault; a disposed-of or deleted document leaves the record standing
  vault_document_id bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint registrations_client_state_kind_key unique (client_id, state, kind),
  foreign key (client_id, vault_document_id) references public.vault_documents (client_id, id) on delete set null (vault_document_id)
);
create index registrations_vault_document_idx on public.registrations (client_id, vault_document_id);

create trigger set_updated_at before update on public.registrations for each row execute function private.set_updated_at();

alter table public.registrations enable row level security;

revoke all on public.registrations from anon, authenticated, service_role;
grant select, insert, update, delete on public.registrations to authenticated, service_role;

create policy registrations_select on public.registrations for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy registrations_insert on public.registrations for insert to authenticated
  with check (client_id = any (array(select private.admin_client_ids())));
create policy registrations_update on public.registrations for update to authenticated
  using (client_id = any (array(select private.admin_client_ids())))
  with check (client_id = any (array(select private.admin_client_ids())));
create policy registrations_delete on public.registrations for delete to authenticated
  using (client_id = any (array(select private.admin_client_ids())));

-- ---------------------------------------------------------------- security incidents (agency; owners only)

create table public.security_incidents (
  id bigint generated always as identity primary key,
  agency_id bigint not null references public.agencies (id) on delete cascade,
  discovered_on date not null,
  -- what happened, in words: no consumer data (no names, no numbers of theirs)
  summary text not null check (char_length(summary) between 1 and 2000 and btrim(summary) <> ''),
  -- consumers affected per state: {"TX": 300}, two capital letters to a whole number from 0 to 1,000,000,000
  consumers_by_state jsonb not null default '{}' check (
    jsonb_typeof(consumers_by_state) = 'object'
    and not jsonb_path_exists(consumers_by_state,
      '$.keyvalue() ? (!(@.key like_regex "^[A-Z]{2}$") || @.value.type() != "number" || @.value < 0 || @.value > 1000000000 || @.value != @.value.floor())')),
  -- Trifecta is a registrant under Texas's sales-based financing rules (the OCCC notice at 250 Texas residents)
  texas_registrant boolean not null default false,
  -- the day each notice was sent, by recipient: {"FTC": "2026-10-20"}
  notices jsonb not null default '{}' check (
    jsonb_typeof(notices) = 'object' and octet_length(notices::text) <= 2000
    and not jsonb_path_exists(notices, '$.* ? (@.type() != "string" || !(@ like_regex "^[0-9]{4}-[0-9]{2}-[0-9]{2}$"))')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index security_incidents_agency_idx on public.security_incidents (agency_id, discovered_on desc);

create trigger set_updated_at before update on public.security_incidents for each row execute function private.set_updated_at();
create trigger reject_sensitive_summary before insert or update of summary on public.security_incidents
  for each row execute function private.reject_sensitive('summary');

alter table public.security_incidents enable row level security;

revoke all on public.security_incidents from anon, authenticated, service_role;
grant select, insert, update, delete on public.security_incidents to authenticated, service_role;

create policy security_incidents_select on public.security_incidents for select to authenticated
  using (agency_id = any (array(select private.agency_ids_with_role(array['owner']))));
create policy security_incidents_insert on public.security_incidents for insert to authenticated
  with check (agency_id = any (array(select private.agency_ids_with_role(array['owner']))));
create policy security_incidents_update on public.security_incidents for update to authenticated
  using (agency_id = any (array(select private.agency_ids_with_role(array['owner']))))
  with check (agency_id = any (array(select private.agency_ids_with_role(array['owner']))));
create policy security_incidents_delete on public.security_incidents for delete to authenticated
  using (agency_id = any (array(select private.agency_ids_with_role(array['owner']))));

-- After every insert, update and delete of an incident: security_incident.created|updated|deleted, with the row's ids, dates, counts and
-- notices (never the summary: free text), in the actor's name (null: the system). Nothing for an update that changes only updated_at, or
-- for a row whose agency is being deleted (its audit rows go with it). Security definer, owned by postgres (FC1): private.audit has no
-- grant.
create function private.audit_security_incident() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) - 'summary' - 'created_at' - 'updated_at' end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) - 'summary' - 'created_at' - 'updated_at' end;
  v_row jsonb := coalesce(v_new, v_old);
begin
  if tg_op = 'UPDATE' and v_old = v_new and old.summary is not distinct from new.summary then
    return null;
  end if;
  if not exists (select 1 from public.agencies a where a.id = (v_row ->> 'agency_id')::bigint) then
    return null;
  end if;
  perform private.audit((v_row ->> 'agency_id')::bigint, null,
    'security_incident.' || case tg_op when 'INSERT' then 'created' when 'UPDATE' then 'updated' else 'deleted' end,
    'security_incident', v_row ->> 'id', v_old, v_new, (select auth.uid()));
  return null;
end;
$$;

revoke execute on function private.audit_security_incident() from public, anon, authenticated, service_role;

create trigger audit_security_incident after insert or update or delete on public.security_incidents
  for each row execute function private.audit_security_incident();

-- The audit log stays for owners and admins, but its incident rows are for owners only, like the incidents themselves.
alter policy audit_log_select on public.audit_log
  using (agency_id = any (array(select private.admin_agency_ids()))
         and (object_type is distinct from 'security_incident'
              or agency_id = any (array(select private.agency_ids_with_role(array['owner'])))));
