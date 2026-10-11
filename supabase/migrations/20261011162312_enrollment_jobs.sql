-- Automation engine Task 77: add contacts to a workflow in bulk, now, at a set time or in batches (Amendments B4; GHL-PARITY H9).
-- EN13: re-stamped before the engine merges; nothing depends on the stamp.
--  * public.enrollment_jobs: one row per bulk add. Members read it (the run log's "Bulk adds"); only the definers below write it.
--  * The selection (a saved list, a filter with the contact list's own rules, or chosen ids) is resolved once, at the add (a snapshot),
--    to the client's contacts that exist. Each contact gets one `manual` automation event naming the workflow, the person and the job,
--    with not_before = its batch's time; the matcher (Task 6) starts nothing before it, and copies actor and job_id into the run.
--  * Rulings: EN75, turning the workflow off (or off and on) ends the remaining batches: the matcher starts nothing for their events as
--    they come due (EN39), and the status counts them as skipped, so started + skipped + waiting (+ cancelled) = total. EN76, the last
--    batch must start within a year (WF006).
--  * Lock order (Task 4 carry): the add locks the workflow (FOR KEY SHARE, as the matcher does) and touches no run; Cancel locks its job
--    and takes the waiting events with SKIP LOCKED (an event the matcher holds right now is the matcher's to finish); the status locks
--    nothing.

-- ---------------------------------------------------------------- the table

create table public.enrollment_jobs (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  workflow_id bigint not null,
  -- the list's name, or the filter's conditions in words: shown in the run log, never contact data
  selection_label text not null check (char_length(selection_label) between 1 and 100),
  total int not null check (total between 1 and 10000), -- [A]
  start_at timestamptz not null,
  batch_size int check (batch_size between 1 and 1000), -- [A]
  every_minutes int check (every_minutes between 5 and 10080), -- [A] 5 minutes to 7 days
  cancelled_at timestamptz,
  -- how many contacts Cancel took out before their batch (so the status adds up after a cancel)
  cancelled_contacts int not null default 0 check (cancelled_contacts between 0 and total),
  created_by uuid default auth.uid() references auth.users on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  check ((batch_size is null) = (every_minutes is null)),
  foreign key (client_id, workflow_id) references public.workflows (client_id, id) on delete cascade
);
create index enrollment_jobs_workflow_idx on public.enrollment_jobs (client_id, workflow_id);
create index enrollment_jobs_created_by_idx on public.enrollment_jobs (created_by);
create trigger set_updated_at before update on public.enrollment_jobs for each row execute function private.set_updated_at();

-- the runs a job started (the status counts them)
create index enrollments_job_idx on public.enrollments (job_id) where job_id is not null;

alter table public.enrollment_jobs enable row level security;
revoke all on public.enrollment_jobs from anon, authenticated, service_role;
grant select on public.enrollment_jobs to authenticated;
grant select, insert, update, delete on public.enrollment_jobs to service_role;
create policy enrollment_jobs_select on public.enrollment_jobs for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- the selection

-- The contact ids a selection holds, in id order, each once: { "segment_id": n } (a saved list of the client), { "filter": <segment
-- filter> } (contacts_in_segment's own rules, so it agrees with the contact list) or { "ids": [...] } (another client's id, or one that does
-- not exist, is left out and never named). Called only by the definers below, after they checked the caller reaches p_client_id.
-- ponytail: contacts_in_segment in its 2-argument form; parity Task 25 (filters v2) re-creates this on its 3-argument form.
create function private.enrollment_job_contacts(p_client_id bigint, p_selection jsonb) returns setof bigint
language plpgsql stable set search_path = ''
as $$
declare
  v_filter jsonb;
  v_ids bigint[];
begin
  if jsonb_typeof(p_selection) is distinct from 'object' or (select count(*) from jsonb_object_keys(p_selection)) <> 1 then
    raise exception 'a selection is one of segment_id, filter or ids' using errcode = '22023';
  end if;
  if p_selection ? 'segment_id' then
    if jsonb_typeof(p_selection -> 'segment_id') <> 'number' or (p_selection ->> 'segment_id') !~ '^[0-9]{1,18}$' then
      raise exception 'invalid segment_id' using errcode = '22023';
    end if;
    select s.filter into v_filter from public.segments s where s.client_id = p_client_id and s.id = (p_selection ->> 'segment_id')::bigint;
    if not found then
      raise exception 'that saved list does not exist' using errcode = '23503';
    end if;
    return query select c.id from public.contacts_in_segment(p_client_id, v_filter) c order by c.id;
  elsif p_selection ? 'filter' then
    return query select c.id from public.contacts_in_segment(p_client_id, p_selection -> 'filter') c order by c.id;
  elsif p_selection ? 'ids' then
    if jsonb_typeof(p_selection -> 'ids') is distinct from 'array'
       or exists (select 1 from jsonb_array_elements(p_selection -> 'ids') x where jsonb_typeof(x) <> 'number' or x::text !~ '^[0-9]{1,18}$') then
      raise exception 'invalid ids' using errcode = '22023';
    end if;
    if jsonb_array_length(p_selection -> 'ids') > 10000 then
      raise exception 'more than 10,000 contacts' using errcode = 'WF005';
    end if;
    v_ids := array(select x::text::bigint from jsonb_array_elements(p_selection -> 'ids') x);
    return query select k.id from public.contacts k where k.client_id = p_client_id and k.id = any (v_ids) order by k.id;
  else
    raise exception 'a selection is one of segment_id, filter or ids' using errcode = '22023';
  end if;
end;
$$;
revoke execute on function private.enrollment_job_contacts(bigint, jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the preview (any member who reaches the client)

-- How many contacts the selection holds; how many already have a live run of this workflow (re-entry skips them); how many have not
-- agreed to marketing texts, and to marketing emails: their latest row (newest captured_at, then highest id) is not `granted`, or they have
-- none. It informs only: the send gate decides every message when it is sent.
create function public.enrollment_job_preview(p_workflow_id bigint, p_selection jsonb)
returns table (total int, already_in int, no_marketing_sms int, no_marketing_email int)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_client bigint;
begin
  select w.client_id into v_client from public.workflows w where w.id = p_workflow_id and w.deleted_at is null;
  perform private.require_client_access(v_client);
  return query
  select count(*)::int,
         count(*) filter (where exists (select 1 from public.enrollments r
                                        where r.workflow_id = p_workflow_id and r.subject_type = 'contact' and r.subject_id = s.id
                                          and r.status in ('active', 'paused', 'failed') and not r.test))::int,
         count(*) filter (where (select c.status from public.consents c
                                 where c.client_id = v_client and c.contact_id = s.id and c.channel = 'sms' and c.purpose = 'marketing'
                                 order by c.captured_at desc, c.id desc limit 1) is distinct from 'granted')::int,
         count(*) filter (where (select c.status from public.consents c
                                 where c.client_id = v_client and c.contact_id = s.id and c.channel = 'email' and c.purpose = 'marketing'
                                 order by c.captured_at desc, c.id desc limit 1) is distinct from 'granted')::int
  from private.enrollment_job_contacts(v_client, p_selection) s (id);
end;
$$;
revoke execute on function public.enrollment_job_preview(bigint, jsonb) from public, anon;
grant execute on function public.enrollment_job_preview(bigint, jsonb) to authenticated;

-- ---------------------------------------------------------------- the add (owners and admins)

-- The workflow must be on, not deleted, with a "Started from a contact" trigger, and run for contacts (WF004). The selection is resolved
-- once: more than 10,000 contacts is WF005, none is WF008. p_start_at null is now; a start more than a year away is 22023 (the action
-- refuses it first, in words), and a last batch more than a year away is WF006 (EN76). Nothing is written on any refusal. One event per
-- contact, in one statement; the n-th contact's batch is (n - 1) / batch_size, released every_minutes apart from start_at.
create function public.enrollment_job_create(p_workflow_id bigint, p_selection jsonb, p_selection_label text, p_start_at timestamptz,
                                             p_batch_size int, p_every_minutes int) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_w public.workflows;
  v_start timestamptz := coalesce(p_start_at, now());
  v_ids bigint[];
  v_total int;
  v_job bigint;
  v_stamp timestamptz;
begin
  select w.client_id into v_client from public.workflows w where w.id = p_workflow_id;
  perform private.require_client_admin(v_client);
  -- the workflow first, as the matcher locks it: a switch or publish in progress is waited for, and none happens while this adds
  select * into v_w from public.workflows w where w.id = p_workflow_id for key share;
  -- the job and its events are stamped with the time after that wait, not the transaction's start: never older than a switch-on this
  -- add saw, which would make the matcher pass them by (EN39), as run_start's events are (Task 76)
  v_stamp := clock_timestamp();
  if not (v_w.enabled and v_w.deleted_at is null and 'manual' = any (v_w.trigger_kinds)
          and coalesce((select v.definition #>> '{settings,subject}' from public.workflow_versions v where v.id = v_w.current_version_id), 'contact') = 'contact') then
    raise exception 'this workflow cannot be started by hand' using errcode = 'WF004';
  end if;
  if v_start > now() + interval '365 days' then
    raise exception 'the start is more than a year away' using errcode = '22023';
  end if;

  v_ids := array(select x.id from private.enrollment_job_contacts(v_client, p_selection) x (id));
  v_total := cardinality(v_ids);
  if v_total > 10000 then
    raise exception 'more than 10,000 contacts' using errcode = 'WF005';
  end if;
  if v_total = 0 then
    raise exception 'no contact matches' using errcode = 'WF008';
  end if;
  if p_batch_size is not null and p_every_minutes is not null
     and v_start + make_interval(mins => (v_total - 1) / p_batch_size * p_every_minutes) > now() + interval '365 days' then
    raise exception 'the last batch would start more than a year from now' using errcode = 'WF006';
  end if;

  insert into public.enrollment_jobs (client_id, workflow_id, selection_label, total, start_at, batch_size, every_minutes, created_by, created_at)
  values (v_client, p_workflow_id, p_selection_label, v_total, v_start, p_batch_size, p_every_minutes, (select auth.uid()), v_stamp)
  returning id into v_job;
  -- exactly once: the queue's unique (client_id, source, external_id) holds one event per job and contact
  insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload, not_before, created_at)
  select v_client, 'manual', 'job:' || v_job, v_job || ':' || k.id, 'contact', k.id, k.id,
         jsonb_build_object('match', jsonb_build_object('workflow_id', p_workflow_id), 'actor', (select auth.uid()), 'job_id', v_job),
         v_start + make_interval(mins => coalesce(((k.n - 1) / p_batch_size * p_every_minutes)::int, 0)), v_stamp
  from unnest(v_ids) with ordinality as k (id, n);

  perform private.audit(c.agency_id, c.id, 'workflow.bulk_started', 'workflow', p_workflow_id::text, null,
                        jsonb_build_object('job_id', v_job, 'contacts', v_total), (select auth.uid()))
  from public.clients c where c.id = v_client;
  return v_job;
end;
$$;
revoke execute on function public.enrollment_job_create(bigint, jsonb, text, timestamptz, int, int) from public, anon;
grant execute on function public.enrollment_job_create(bigint, jsonb, text, timestamptz, int, int) to authenticated;

-- ---------------------------------------------------------------- cancel the rest (owners and admins)

-- Deletes the job's events still waiting for their batch and returns how many; runs already started go on. A second cancel finds nothing
-- left and keeps the first time.
create function public.enrollment_job_cancel(p_job_id bigint) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_job public.enrollment_jobs;
  v_n int;
begin
  select * into v_job from public.enrollment_jobs j where j.id = p_job_id;
  perform private.require_client_admin(v_job.client_id);
  perform 1 from public.enrollment_jobs j where j.id = p_job_id for update;
  with gone as (
    delete from private.automation_events a
    where a.id in (select e.id from private.automation_events e
                   where e.client_id = v_job.client_id and e.source = 'job:' || p_job_id and e.processed_at is null
                   for update skip locked)
    returning 1)
  select count(*)::int into v_n from gone;
  update public.enrollment_jobs j
  set cancelled_at = coalesce(j.cancelled_at, now()), cancelled_contacts = j.cancelled_contacts + v_n
  where j.id = p_job_id;
  perform private.audit(c.agency_id, c.id, 'workflow.bulk_cancelled', 'workflow', v_job.workflow_id::text, null,
                        jsonb_build_object('job_id', p_job_id, 'contacts', v_n), (select auth.uid()))
  from public.clients c where c.id = v_job.client_id;
  return v_n;
end;
$$;
revoke execute on function public.enrollment_job_cancel(bigint) from public, anon;
grant execute on function public.enrollment_job_cancel(bigint) to authenticated;

-- ---------------------------------------------------------------- the status (any member who reaches the client)

-- pending: events still waiting; started: runs this job started; skipped: the rest that were not cancelled (already in, re-entry, the
-- workflow off or switched off since (EN75), the contact deleted, an event set aside), so started + skipped + pending + cancelled = total.
-- Skipped is worked out, not counted: matched events are deleted 7 days after (Task 10). next_at: the earliest waiting batch time. One
-- statement, so one snapshot.
create function public.enrollment_job_status(p_job_id bigint)
returns table (pending int, started int, skipped int, next_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_job public.enrollment_jobs;
begin
  select * into v_job from public.enrollment_jobs j where j.id = p_job_id;
  perform private.require_client_access(v_job.client_id);
  return query
  select w.n, r.n, greatest(v_job.total - w.n - r.n - v_job.cancelled_contacts, 0), w.soonest
  from (select count(*)::int as n, min(e.not_before) as soonest from private.automation_events e
        where e.client_id = v_job.client_id and e.source = 'job:' || p_job_id and e.processed_at is null) w,
       (select count(*)::int as n from public.enrollments x where x.client_id = v_job.client_id and x.job_id = p_job_id) r;
end;
$$;
revoke execute on function public.enrollment_job_status(bigint) from public, anon;
grant execute on function public.enrollment_job_status(bigint) to authenticated;
