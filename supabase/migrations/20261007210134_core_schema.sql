-- Core CRM schema (spec section 5).
-- Tenancy: every business table carries client_id. Children reference parents with
-- composite foreign keys on (client_id, id), so the database rejects cross-tenant links.
-- RLS is enabled here with no policies (nothing is readable by API roles); policies come in the next migration.

create schema if not exists private; -- not in [api] schemas, so never exposed

create function private.set_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------- tenancy

create table agencies (
  id bigint generated always as identity primary key,
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table agency_members (
  id bigint generated always as identity primary key,
  agency_id bigint not null references agencies (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'staff')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (agency_id, user_id)
);
create index agency_members_user_id_idx on agency_members (user_id);

create table clients (
  id bigint generated always as identity primary key,
  agency_id bigint not null references agencies (id) on delete cascade,
  name text not null,
  pack_key text,
  pack_version int,
  timezone text not null default 'UTC',
  status text not null default 'active' check (status in ('active', 'archived')),
  tag_options text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index clients_agency_id_idx on clients (agency_id);

create table locations (
  id bigint generated always as identity primary key,
  client_id bigint not null references clients (id) on delete cascade,
  name text not null,
  address text,
  phone text check (phone ~ '^\+[1-9][0-9]{1,14}$'),
  timezone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id)
);

create table companies (
  id bigint generated always as identity primary key,
  client_id bigint not null references clients (id) on delete cascade,
  name text not null,
  domain text,
  custom jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id)
);

-- ---------------------------------------------------------------- contacts

create table contacts (
  id bigint generated always as identity primary key,
  client_id bigint not null references clients (id) on delete cascade,
  location_id bigint,
  company_id bigint,
  first_name text,
  last_name text,
  email text,
  phone text check (phone ~ '^\+[1-9][0-9]{1,14}$'),
  source text,
  owner_user_id uuid references auth.users (id) on delete set null,
  tags text[] not null default '{}',
  custom jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  foreign key (client_id, location_id) references locations (client_id, id) on delete set null (location_id),
  foreign key (client_id, company_id) references companies (client_id, id) on delete set null (company_id)
);
create index contacts_email_idx on contacts (client_id, lower(email));
create index contacts_phone_idx on contacts (client_id, phone);
create index contacts_location_idx on contacts (client_id, location_id);
create index contacts_company_idx on contacts (client_id, company_id);
create index contacts_owner_user_id_idx on contacts (owner_user_id);
create index contacts_custom_idx on contacts using gin (custom);
create index contacts_tags_idx on contacts using gin (tags);

create table field_definitions (
  id bigint generated always as identity primary key,
  client_id bigint not null references clients (id) on delete cascade,
  object text not null check (object in ('contact', 'company', 'opportunity')),
  key text not null,
  label text not null,
  type text not null check (type in (
    'text', 'number', 'money', 'date', 'boolean', 'dropdown', 'multi-select', 'phone', 'email', 'url')),
  options jsonb,
  required boolean not null default false,
  position int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, object, key)
);

create table segments (
  id bigint generated always as identity primary key,
  client_id bigint not null references clients (id) on delete cascade,
  key text,
  name text not null,
  filter jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, key)
);

-- ---------------------------------------------------------------- pipelines

create table pipelines (
  id bigint generated always as identity primary key,
  client_id bigint not null references clients (id) on delete cascade,
  key text not null,
  name text not null,
  position int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, key),
  unique (client_id, id)
);

create table pipeline_stages (
  id bigint generated always as identity primary key,
  client_id bigint not null references clients (id) on delete cascade,
  pipeline_id bigint not null,
  key text not null,
  name text not null,
  position int not null default 0,
  kind text not null default 'open' check (kind in ('open', 'won', 'lost')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (pipeline_id, key),
  unique (pipeline_id, id),
  foreign key (client_id, pipeline_id) references pipelines (client_id, id) on delete cascade
);
create index pipeline_stages_client_pipeline_idx on pipeline_stages (client_id, pipeline_id);

create table opportunities (
  id bigint generated always as identity primary key,
  client_id bigint not null references clients (id) on delete cascade,
  location_id bigint,
  pipeline_id bigint not null,
  stage_id bigint not null,
  contact_id bigint,
  company_id bigint,
  name text not null,
  value_cents bigint not null default 0 check (value_cents >= 0),
  status text not null default 'open' check (status in ('open', 'won', 'lost')),
  owner_user_id uuid references auth.users (id) on delete set null,
  custom jsonb not null default '{}',
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  foreign key (client_id, location_id) references locations (client_id, id) on delete set null (location_id),
  foreign key (client_id, pipeline_id) references pipelines (client_id, id),
  foreign key (pipeline_id, stage_id) references pipeline_stages (pipeline_id, id),
  foreign key (client_id, contact_id) references contacts (client_id, id) on delete set null (contact_id),
  foreign key (client_id, company_id) references companies (client_id, id) on delete set null (company_id)
);
create index opportunities_pipeline_idx on opportunities (client_id, pipeline_id);
create index opportunities_stage_idx on opportunities (pipeline_id, stage_id);
create index opportunities_contact_idx on opportunities (client_id, contact_id);
create index opportunities_company_idx on opportunities (client_id, company_id);
create index opportunities_location_idx on opportunities (client_id, location_id);
create index opportunities_owner_user_id_idx on opportunities (owner_user_id);

-- ---------------------------------------------------------------- contact and deal history

create table tasks (
  id bigint generated always as identity primary key,
  client_id bigint not null references clients (id) on delete cascade,
  contact_id bigint,
  opportunity_id bigint,
  title text not null,
  due_at timestamptz,
  assignee_user_id uuid references auth.users (id) on delete set null,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (client_id, contact_id) references contacts (client_id, id) on delete cascade,
  foreign key (client_id, opportunity_id) references opportunities (client_id, id) on delete set null (opportunity_id)
);
create index tasks_contact_idx on tasks (client_id, contact_id);
create index tasks_opportunity_idx on tasks (client_id, opportunity_id);
create index tasks_assignee_user_id_idx on tasks (assignee_user_id);

create table activities (
  id bigint generated always as identity primary key,
  client_id bigint not null references clients (id) on delete cascade,
  contact_id bigint,
  opportunity_id bigint,
  type text not null check (type in ('note', 'call', 'sms', 'email', 'stage_change', 'import', 'system')),
  body jsonb not null default '{}',
  actor_user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (client_id, contact_id) references contacts (client_id, id) on delete cascade,
  foreign key (client_id, opportunity_id) references opportunities (client_id, id) on delete set null (opportunity_id)
);
create index activities_contact_idx on activities (client_id, contact_id, created_at desc);
create index activities_opportunity_idx on activities (client_id, opportunity_id);
create index activities_actor_user_id_idx on activities (actor_user_id);

-- History is kept: each change is a new row. Latest row per (contact, channel, purpose) wins.
create table consents (
  id bigint generated always as identity primary key,
  client_id bigint not null references clients (id) on delete cascade,
  contact_id bigint not null,
  channel text not null check (channel in ('sms', 'email', 'voice')),
  purpose text not null check (purpose in ('marketing', 'transactional')),
  status text not null check (status in ('granted', 'revoked')),
  source text,
  captured_at timestamptz not null default now(),
  evidence text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (client_id, contact_id) references contacts (client_id, id) on delete cascade
);
create index consents_contact_idx on consents (client_id, contact_id, channel, purpose, captured_at desc);

-- ---------------------------------------------------------------- packs (global)

create table packs (
  id bigint generated always as identity primary key,
  key text not null,
  version int not null check (version >= 1),
  archetype text not null,
  name text not null,
  definition jsonb not null,
  published_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (key, version)
);

-- ---------------------------------------------------------------- GHL sync

create table ghl_connections (
  id bigint generated always as identity primary key,
  client_id bigint not null unique references clients (id) on delete cascade,
  ghl_location_id text not null,
  auth_type text not null default 'pit' check (auth_type in ('pit', 'oauth')),
  vault_secret_id uuid,
  status text not null default 'connected' check (status in ('connected', 'invalid')),
  last_checked_at timestamptz,
  requests_today int not null default 0,
  requests_day date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table sync_jobs (
  id bigint generated always as identity primary key,
  client_id bigint not null references clients (id) on delete cascade,
  direction text not null check (direction in ('export', 'import')),
  mode text not null check (mode in ('contacts_only', 'full')),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'cancelled')),
  cursor jsonb,
  counts jsonb not null default '{}',
  error text,
  created_by uuid references auth.users (id) on delete set null,
  started_at timestamptz,
  finished_at timestamptz,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id)
);
create unique index sync_jobs_one_active_idx on sync_jobs (client_id) where status in ('queued', 'running');
create index sync_jobs_created_by_idx on sync_jobs (created_by);

create table sync_errors (
  id bigint generated always as identity primary key,
  client_id bigint not null references clients (id) on delete cascade,
  job_id bigint not null,
  record_type text not null,
  record_id text,
  message text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (client_id, job_id) references sync_jobs (client_id, id) on delete cascade
);
create index sync_errors_job_idx on sync_errors (client_id, job_id);

create table sync_map (
  id bigint generated always as identity primary key,
  client_id bigint not null references clients (id) on delete cascade,
  record_type text not null,
  local_id bigint not null,
  ghl_id text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, record_type, local_id),
  unique (client_id, record_type, ghl_id)
);

-- ---------------------------------------------------------------- every public table
-- updated_at trigger; RLS on (policies follow in the next migration);
-- API grants: select/insert/update/delete for authenticated and service_role, nothing for anon.
-- (config.toml sets auto_expose_new_tables = false, but default privileges still hand anon and
-- authenticated truncate/references/trigger on new tables, so everything is revoked first.)

do $$
declare
  t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('create trigger set_updated_at before update on public.%I for each row execute function private.set_updated_at()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated, service_role', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated, service_role', t);
  end loop;
end;
$$;
