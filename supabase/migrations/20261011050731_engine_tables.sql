-- Automation engine Task 3: the engine's tables, closed days and the new columns later tasks read. Functions come in Tasks 4-10.
--  * Client tables follow the core conventions: client_id cascades with the client, unique (client_id, id), created_at, updated_at with
--    the set_updated_at trigger, composite (client_id, <parent>_id) foreign keys, and an index on every foreign key.
--  * Members read every engine table of the clients they reach. They write only workflow drafts (column grants) and, owners and admins,
--    closed days. Versions, runs, step runs and run history are written by definer functions and the engine (service role).
--  * enrollment_events is append-only, for the engine as well (spec §4.7). It is partitioned by month; the partitions live in schema
--    private, which no API role can use, so it is read through public.enrollment_events and its policy only.
--  * Values that mirror a TypeScript list or limit name their source; change both together.

-- ---------------------------------------------------------------- workflows

create table public.workflows (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  -- the pack template it came from (Tasks 17, 80; EF22); Task 17's template keys must match this pattern
  key text check (key is null or key ~ '^[a-z][a-z0-9_]{0,39}$'),
  name text not null check (char_length(name) between 1 and 120),
  draft jsonb not null,
  enabled boolean not null default false,
  current_version_id bigint,
  -- the kinds of the current version's triggers (Task 6 matches events on it)
  trigger_kinds text[] not null default '{}',
  next_fire_at timestamptz,
  alerted_on date,
  folder text check (folder is null or char_length(folder) between 1 and 60),
  deleted_at timestamptz,
  created_by uuid default auth.uid() references auth.users on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  unique (client_id, key)
);
comment on column public.workflows.current_version_id is
  'The published version new runs start on. No foreign key: set only by workflow_publish (Task 4), which inserts that version first.';
comment on column public.workflows.deleted_at is 'Set only by workflow_delete (Task 78); restorable for 90 days, then purged.';

create index workflows_trigger_kinds on public.workflows using gin (trigger_kinds) where enabled;
create index workflows_created_by_idx on public.workflows (created_by);

-- ---------------------------------------------------------------- versions

-- A published definition. Written by workflow_publish only; never changed.
create table public.workflow_versions (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  workflow_id bigint not null,
  version int not null check (version >= 1),
  definition jsonb not null,
  needs text[] not null default '{}',
  published_by uuid,
  published_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  unique (workflow_id, version),
  foreign key (client_id, workflow_id) references public.workflows (client_id, id) on delete cascade
);
create index workflow_versions_client_id_workflow_id_idx on public.workflow_versions (client_id, workflow_id);

-- ---------------------------------------------------------------- runs

-- One run of a workflow for one subject. Runs and their step runs go with their workflow (the purge, Task 78); run history stays.
-- version_id is null only for a test run of a draft that was never published (Task 14).
-- An event wait's timeout (timeout_minutes, EN18) is a wake-up time in next_run_at, to the minute.
create table public.enrollments (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  workflow_id bigint not null,
  version_id bigint,
  contact_id bigint,
  -- SUBJECT_TYPES, src/lib/automation/registry.ts
  subject_type text not null check (subject_type in ('contact', 'opportunity', 'invoice', 'appointment', 'client')),
  subject_id bigint not null,
  status text not null default 'active' check (status in ('active', 'paused', 'failed', 'completed', 'exited')),
  node_id text,
  visit_no int not null default 1,
  next_run_at timestamptz,
  locked_until timestamptz,
  attempt int not null default 0,
  first_failed_at timestamptz,
  wait jsonb not null default '{}',
  vars jsonb not null default '{}',
  goto_counts jsonb not null default '{}',
  error_code text,
  reentry_pending boolean not null default false,
  test boolean not null default false,
  caused_by_event_id bigint,
  -- the trigger that started the run; null for a test run. The trigger id pattern of src/lib/automation/definition.ts (triggerId).
  trigger_id text check (trigger_id is null or trigger_id ~ '^t_[a-z0-9]{6,16}$'),
  -- the member who started it by hand or in bulk
  started_by uuid references auth.users on delete set null,
  -- the bulk add that started it (Task 77); no foreign key, like caused_by_event_id
  job_id bigint,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  foreign key (client_id, workflow_id) references public.workflows (client_id, id) on delete cascade,
  foreign key (client_id, version_id) references public.workflow_versions (client_id, id),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete cascade
);
-- One live run per subject; a failed run blocks a new one until a person retries, skips or removes it.
create unique index enrollments_one_live on public.enrollments (workflow_id, subject_type, subject_id)
  where status in ('active', 'paused', 'failed') and not test;
create index enrollments_due on public.enrollments (next_run_at) where status = 'active';
create index enrollments_client_id_contact_id_idx on public.enrollments (client_id, contact_id);
create index enrollments_client_id_workflow_id_status_idx on public.enrollments (client_id, workflow_id, status);
create index enrollments_client_id_version_id_idx on public.enrollments (client_id, version_id);
create index enrollments_started_by_idx on public.enrollments (started_by);

-- ---------------------------------------------------------------- step runs

-- One row per step key (run, node, visit): what makes a step run once.
create table public.step_runs (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  enrollment_id bigint not null,
  node_id text not null,
  visit_no int not null,
  status text not null check (status in ('started', 'done', 'failed', 'unknown', 'skipped')),
  attempt int not null default 0,
  provider text,
  provider_ref text,
  message_id bigint,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  unique (enrollment_id, node_id, visit_no),
  foreign key (client_id, enrollment_id) references public.enrollments (client_id, id) on delete cascade
);
create index step_runs_client_id_enrollment_id_idx on public.step_runs (client_id, enrollment_id);

-- ---------------------------------------------------------------- run history

-- Append-only. No foreign key to the run, workflow or contact: history outlives them (it goes with its client). Never field values or
-- message bodies (spec §4.7). A partitioned table cannot hold unique (client_id, id) without created_at; nothing references it.
create table public.enrollment_events (
  id bigint generated always as identity,
  client_id bigint not null references public.clients (id) on delete cascade,
  enrollment_id bigint,
  workflow_id bigint,
  version int,
  node_id text,
  kind text not null check (kind in ('started', 'step_done', 'step_failed', 'step_unknown', 'held', 'blocked', 'branch', 'waiting', 'resumed',
                                     'goal', 'paused', 'failed', 'completed', 'exited', 'retried', 'skipped', 'removed', 'moved', 'approved',
                                     'rejected')),
  reason_code text,
  detail jsonb not null default '{}' check (jsonb_typeof(detail) = 'object' and octet_length(detail::text) <= 2000),
  actor_user_id uuid references auth.users on delete set null,
  test boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (id, created_at)
) partition by range (created_at);
create index enrollment_events_client_id_enrollment_id_created_at_idx on public.enrollment_events (client_id, enrollment_id, created_at);
create index enrollment_events_actor_user_id_idx on public.enrollment_events (actor_user_id);

-- Makes the default partition and one partition per UTC month, from this month through p_months_ahead months ahead. A new month's
-- partition takes that month's rows out of the default partition (where they landed meanwhile; a plain "partition of" would fail on
-- them). The default partition is locked first, so no row of that month lands in it between the move and the attach. Run by this
-- migration and by the nightly maintenance (Task 10) as postgres; no API role executes it.
create function private.ensure_event_partitions(p_months_ahead int default 2) returns void
language plpgsql set search_path = ''
as $$
declare
  v_month timestamp := date_trunc('month', now() at time zone 'UTC');
  v_from timestamptz;
  v_to timestamptz;
  v_name text;
begin
  if p_months_ahead is null or p_months_ahead < 0 then
    raise exception 'p_months_ahead must be 0 or more' using errcode = '22023';
  end if;
  create table if not exists private.enrollment_events_default partition of public.enrollment_events default;
  for i in 0 .. p_months_ahead loop
    v_name := 'enrollment_events_' || to_char(v_month + make_interval(months => i), 'YYYY_MM');
    continue when to_regclass('private.' || v_name) is not null;
    v_from := (v_month + make_interval(months => i)) at time zone 'UTC';
    v_to := (v_month + make_interval(months => i + 1)) at time zone 'UTC';
    lock table private.enrollment_events_default in share row exclusive mode;
    execute format('create table private.%I (like public.enrollment_events including defaults including constraints)', v_name);
    execute format('with moved as (delete from private.enrollment_events_default where created_at >= %L and created_at < %L returning *) '
                   'insert into private.%I select * from moved', v_from, v_to, v_name);
    execute format('alter table public.enrollment_events attach partition private.%I for values from (%L) to (%L)', v_name, v_from, v_to);
  end loop;
end;
$$;
revoke execute on function private.ensure_event_partitions(int) from public, anon, authenticated, service_role;

select private.ensure_event_partitions();

-- ---------------------------------------------------------------- closed days

-- The business is closed on these dates in its own time zone (A3); the send gate reads them (Task 5). A yearly range is compared by
-- month and day. No cap on how many or how long.
create table public.client_closed_days (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  label text not null check (char_length(label) between 1 and 80),
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),
  repeats_yearly boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  check (not repeats_yearly or ends_on - starts_on < 366)
);

create trigger audit_settings after insert or update or delete on public.client_closed_days
  for each row execute function private.audit_settings();

-- ---------------------------------------------------------------- the event queue (private)

-- Every event a workflow can start on or wait for. Written and read only by service-role definer functions (Task 6 on); no API role
-- reaches it. payload is cut down to its match keys after 7 days (Task 10).
create table private.automation_events (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  kind text not null,
  source text not null,
  external_id text not null,
  subject_type text,
  subject_id bigint,
  contact_id bigint,
  payload jsonb not null default '{}',
  caused_by_enrollment_id bigint,
  -- a bulk add's batch time (Task 77): the event is not matched before it
  not_before timestamptz,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (client_id, source, external_id)
);
create index automation_events_unprocessed on private.automation_events (id) where processed_at is null;
revoke all on private.automation_events from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- new columns

-- An IANA name, checked by the contact actions (timeZone, src/lib/actions/common.ts; Decision 4).
alter table public.contacts add column timezone text check (timezone is null or char_length(timezone) between 1 and 64);
-- {{business.booking_link}} and {{business.review_link}} (src/lib/automation/placeholders.ts)
alter table public.clients
  add column booking_url text check (booking_url is null or booking_url ~ '^https://'),
  add column review_url text check (review_url is null or review_url ~ '^https://');
-- a task the engine makes is made once per key (insert ... on conflict (client_id, engine_key) do nothing)
alter table public.tasks add column engine_key text, add constraint tasks_client_id_engine_key_key unique (client_id, engine_key);

-- ---------------------------------------------------------------- no sensitive number in a draft or a version (CR020)

-- Step texts (messages, task titles, notes) are typed into the draft, and publishing copies it into a version.
create trigger reject_sensitive_draft before insert or update of draft on public.workflows
  for each row execute function private.reject_sensitive('draft');
create trigger reject_sensitive_definition before insert or update of definition on public.workflow_versions
  for each row execute function private.reject_sensitive('definition');

-- ---------------------------------------------------------------- updated_at, RLS, grants, policies

create trigger set_updated_at before update on public.workflows for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.workflow_versions for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.enrollments for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.step_runs for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.enrollment_events for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.client_closed_days for each row execute function private.set_updated_at();

alter table public.workflows enable row level security;
alter table public.workflow_versions enable row level security;
alter table public.enrollments enable row level security;
alter table public.step_runs enable row level security;
alter table public.enrollment_events enable row level security;
alter table public.client_closed_days enable row level security;

revoke all on public.workflows, public.workflow_versions, public.enrollments, public.step_runs, public.enrollment_events,
  public.client_closed_days from anon, authenticated, service_role;
-- Members write a draft's name, steps and folder; switching on, publishing and deleting go through definer functions (Tasks 4, 78).
grant select on public.workflows to authenticated;
grant insert (client_id, key, name, draft, folder), update (name, draft, folder) on public.workflows to authenticated;
grant select on public.workflow_versions, public.enrollments, public.step_runs, public.enrollment_events to authenticated;
grant select, insert, update, delete on public.workflows, public.workflow_versions, public.enrollments, public.step_runs to service_role;
grant select, insert on public.enrollment_events to service_role;
grant select, insert, update, delete on public.client_closed_days to authenticated, service_role;

create policy workflows_select on public.workflows for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy workflows_insert on public.workflows for insert to authenticated
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy workflows_update on public.workflows for update to authenticated
  using (client_id = any (array(select private.accessible_client_ids())))
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy workflow_versions_select on public.workflow_versions for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy enrollments_select on public.enrollments for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy step_runs_select on public.step_runs for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy enrollment_events_select on public.enrollment_events for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy client_closed_days_select on public.client_closed_days for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy client_closed_days_insert on public.client_closed_days for insert to authenticated
  with check (client_id = any (array(select private.admin_client_ids())));
create policy client_closed_days_update on public.client_closed_days for update to authenticated
  using (client_id = any (array(select private.admin_client_ids())))
  with check (client_id = any (array(select private.admin_client_ids())));
create policy client_closed_days_delete on public.client_closed_days for delete to authenticated
  using (client_id = any (array(select private.admin_client_ids())));
