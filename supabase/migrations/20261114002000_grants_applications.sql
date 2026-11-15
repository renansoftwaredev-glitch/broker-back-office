-- Grant intelligence Task 20 (spec §4.5, §4.3.2, §6, §7.1, §8, §9.4, §9.6; R2, R3, F2; rulings P7, T4-d, T13-l, T18, T19): the work records
-- that join the grant data, the customer's facts and the eligibility engine.
--  * grant_applications: one per workspace and grant, with its stage (the 13 stages; Phases 1–2 move only through discovered,
--    eligibility_review, client_information_needed and withdrawn), its latest check and result, prep_days (21) and the open
--    missing-information task. grant_application_events: the stage history. grant_eligibility_checks: each check as the engine ran it
--    (decision and reasons, the status shown, readiness, the review relied on, the record version, the facts used, the engine version, the
--    trigger, who and when it read its data). grant_eligibility_findings: one per requirement checked; its requirement goes to null when the
--    sync's rule rebuild deletes the rule, and a finding citing a requirement or a fact (of another workspace too, R1) that does not exist
--    is refused (23503). Members read them through private.grant_workspace_ids(); only the functions below write.
--  * grant_application_start (staff of the workspace; owners and admins of every one): 42501 for a workspace or record the caller does not
--    reach, 22023 for an archived workspace, 23505 for one the customer withdrew from, GR006 only when the record is certainly closed
--    (private.grant_opportunity_closed: Task 14's rule). It queues fetch_detail for a live Grants.gov record read in full over 24 hours
--    ago (spec §9.4). grant_application_withdraw: a reason is needed; it completes the open missing-information task. Both audited.
--  * public.grant_check_save (service role only, ruling P7): saves a check and its findings (each text cut to its column); only a check
--    of an open application that read its data after the latest one becomes the result (concurrent re-checks), which moves the stage
--    eligibility_review ↔ client_information_needed with its event, opens one task on the primary contact for NEEDS VERIFICATION (unless
--    one is open; the same columns createTask writes, plus the description), and tells the workspace's staff "What changed" when a
--    re-check changed the decision. The task is the client's (any member reaching the client reads it), so it carries no workspace data
--    (ruling T20-b, R1 over §9.4): "Get missing grant information", the count of items and the application's link.
--  * Re-checks (spec §9.6): a fact confirmed, edited, rejected, added confirmed or expired queues one for each open application of the
--    workspace; an approved review or a decided staff rule, for that agency's open applications on the grant; a staff record's review, for
--    the record's. public.grant_recheck_fanout is the sync's (recheck:<record> jobs, service role only). One job per application waits at a
--    time, and one more after a running one. private.grant_rechecks_retry and cron grants-recheck-retry (07:00 UTC, with the daily sync)
--    queue again, at most 500 of each, the failed re-checks of open applications with no check since and the failed record fan-outs of
--    the last two days, so Task 18's notice ("The check runs again at the next daily sync") holds.
--  * grant_requirements.approved_hash: the record version a staff rule was approved for. Approved for an older version, it counts as pending
--    (ruling T13-l): the engine reads it so, grant_requirement_decide decides it again and grant_requirement_review_approve holds the review
--    for it (GR012); both re-created with their full bodies.
--  * tasks.description (shared table), guarded against sensitive numbers as the title is.
--  * Retention (ruling T4-d): a policy can apply to the documents of a workspace once an application of it reached a stage (applies_to
--    'stage', applies_stage), and an assignment can be one application's (application_id). private.grant_retention_keep,
--    grant_retention_policy_save and grant_retention_assign are re-created with their full bodies and grants; the longest rule still wins,
--    an unknown date still keeps, a legal hold still stops disposal and grant_dispose_confirm stays the only disposal. A stage reached
--    recomputes the workspace's documents.

-- ---------------------------------------------------------------- the version a staff rule was approved for

alter table public.grant_requirements add column approved_hash text;
-- rules approved before this column: the version they were approved for is the current one unless the record changed since
update public.grant_requirements q set approved_hash = o.content_hash
from public.grant_opportunities o
where o.id = q.opportunity_id and q.origin <> 'source_field' and q.review_state = 'approved'
  and not exists (select 1 from public.grant_opportunity_changes c where c.opportunity_id = o.id and c.detected_at > q.reviewed_at);

-- ---------------------------------------------------------------- a task's description

alter table public.tasks add column description text check (char_length(description) <= 4000);
create trigger reject_sensitive_description before insert or update of description on public.tasks
  for each row execute function private.reject_sensitive('description');

-- ---------------------------------------------------------------- tables

create table public.grant_applications (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  -- restrict: a record leaves only after its applications (no product path deletes one), so a stage policy never silently stops applying
  opportunity_id bigint not null references public.grant_opportunities (id) on delete restrict,
  -- the 13 stages of DIR §14 (ruling T20-a)
  stage text not null default 'discovered' check (stage in ('discovered', 'eligibility_review', 'client_information_needed', 'strategy_in_progress',
    'strategy_approval', 'drafting', 'internal_review', 'client_review', 'ready_to_submit', 'submitted', 'awarded', 'declined', 'withdrawn')),
  eligibility_decision text check (eligibility_decision in ('eligible', 'ineligible', 'needs_verification')),
  latest_check_id bigint,
  prep_days int not null default 21 check (prep_days between 1 and 365), -- DEFAULT_PREP_DAYS; drives the readiness warning only (R3)
  missing_task_id bigint, -- the open "Get missing grant information" task, if any
  created_by uuid, -- no foreign key: the record outlives the account
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_applications_workspace_opportunity_key unique (workspace_id, opportunity_id),
  constraint grant_applications_workspace_id_id_key unique (workspace_id, id),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (client_id, missing_task_id) references public.tasks (client_id, id) on delete set null (missing_task_id)
);
create index grant_applications_client_workspace_idx on public.grant_applications (client_id, workspace_id);
create index grant_applications_opportunity_idx on public.grant_applications (opportunity_id);
create index grant_applications_client_task_idx on public.grant_applications (client_id, missing_task_id);

create table public.grant_application_events (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  application_id bigint not null,
  at timestamptz not null default now(),
  actor uuid, -- null: the worker's re-check
  from_stage text check (from_stage in ('discovered', 'eligibility_review', 'client_information_needed', 'strategy_in_progress', 'strategy_approval',
    'drafting', 'internal_review', 'client_review', 'ready_to_submit', 'submitted', 'awarded', 'declined', 'withdrawn')),
  to_stage text not null check (to_stage in ('discovered', 'eligibility_review', 'client_information_needed', 'strategy_in_progress', 'strategy_approval',
    'drafting', 'internal_review', 'client_review', 'ready_to_submit', 'submitted', 'awarded', 'declined', 'withdrawn')),
  note text check (char_length(note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (workspace_id, application_id) references public.grant_applications (workspace_id, id) on delete cascade,
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade
);
create index grant_application_events_application_idx on public.grant_application_events (workspace_id, application_id);
create index grant_application_events_client_workspace_idx on public.grant_application_events (client_id, workspace_id);

create table public.grant_eligibility_checks (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  application_id bigint not null,
  opportunity_id bigint not null references public.grant_opportunities (id) on delete cascade,
  decision text not null check (decision in ('eligible', 'ineligible', 'needs_verification')),
  reasons text[] not null default '{}' check (reasons <@ array['not_reviewed', 'missing_documents', 'text_unresolved', 'missing_facts',
                                                               'facts_to_confirm', 'source_stale', 'rule_pending']),
  opportunity_status text not null check (opportunity_status in ('open', 'upcoming', 'closed', 'historical', 'program_only', 'unverified', 'test_data')),
  readiness text check (readiness in ('on_track', 'tight', 'not_enough_time')), -- null: no deadline, or one passed
  days_left int,
  requirement_review_id bigint references public.grant_requirement_reviews (id) on delete set null,
  opportunity_hash text not null,
  facts_used jsonb not null default '[]' check (jsonb_typeof(facts_used) = 'array'), -- fact ids, keys, states and values
  engine_version text not null check (char_length(engine_version) between 1 and 100),
  trigger text not null check (trigger in ('manual', 'fact_change', 'opportunity_change', 'fact_expired', 'review_approved')),
  checked_by uuid, -- null: the worker
  checked_at timestamptz not null, -- when it read its data
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_eligibility_checks_workspace_id_id_key unique (workspace_id, id),
  foreign key (workspace_id, application_id) references public.grant_applications (workspace_id, id) on delete cascade,
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade
);
create index grant_eligibility_checks_application_idx on public.grant_eligibility_checks (workspace_id, application_id);
create index grant_eligibility_checks_client_workspace_idx on public.grant_eligibility_checks (client_id, workspace_id);
create index grant_eligibility_checks_opportunity_idx on public.grant_eligibility_checks (opportunity_id);
create index grant_eligibility_checks_review_idx on public.grant_eligibility_checks (requirement_review_id);

alter table public.grant_applications add constraint grant_applications_latest_check_fkey
  foreign key (latest_check_id) references public.grant_eligibility_checks (id) on delete set null;
create index grant_applications_latest_check_idx on public.grant_applications (latest_check_id);

create table public.grant_eligibility_findings (
  id bigint generated always as identity primary key,
  workspace_id bigint not null,
  check_id bigint not null,
  requirement_id bigint references public.grant_requirements (id) on delete set null, -- null: a built-in finding, or a rule the sync rebuilt
  kind text not null check (kind in ('applicant_type', 'small_business_size', 'for_profit', 'location', 'naics', 'max_employees', 'min_years',
    'min_revenue', 'max_revenue', 'certification', 'registration', 'cost_share', 'request_range', 'other', 'review', 'eligibility_text', 'source')),
  outcome text not null check (outcome in ('met', 'not_met', 'unknown')),
  severity text not null check (severity in ('hard', 'adjustable')),
  requirement_text text not null check (char_length(requirement_text) between 1 and 20000),
  citation_url text not null check (citation_url ~ '^https://[^[:space:]]+$' and char_length(citation_url) <= 2000),
  citation_section text check (char_length(citation_section) <= 300),
  fact_id bigint,
  explanation text not null check (char_length(explanation) between 1 and 2000),
  missing text check (char_length(missing) <= 500),
  action text check (char_length(action) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (workspace_id, check_id) references public.grant_eligibility_checks (workspace_id, id) on delete cascade,
  -- R1: a finding cites only a fact of its own workspace
  foreign key (workspace_id, fact_id) references public.grant_facts (workspace_id, id)
);
create index grant_eligibility_findings_check_idx on public.grant_eligibility_findings (workspace_id, check_id);
create index grant_eligibility_findings_requirement_idx on public.grant_eligibility_findings (requirement_id);
create index grant_eligibility_findings_fact_idx on public.grant_eligibility_findings (workspace_id, fact_id);

create trigger set_updated_at before update on public.grant_applications
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.grant_application_events
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.grant_eligibility_checks
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.grant_eligibility_findings
  for each row execute function private.set_updated_at();

alter table public.grant_applications enable row level security;
alter table public.grant_application_events enable row level security;
alter table public.grant_eligibility_checks enable row level security;
alter table public.grant_eligibility_findings enable row level security;

revoke all on public.grant_applications, public.grant_application_events, public.grant_eligibility_checks, public.grant_eligibility_findings
  from public, anon, authenticated, service_role;
grant select on public.grant_applications, public.grant_application_events, public.grant_eligibility_checks, public.grant_eligibility_findings
  to authenticated, service_role;

create policy grant_applications_select on public.grant_applications for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
create policy grant_application_events_select on public.grant_application_events for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
create policy grant_eligibility_checks_select on public.grant_eligibility_checks for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
create policy grant_eligibility_findings_select on public.grant_eligibility_findings for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy: the functions below (security definer) write.

-- ---------------------------------------------------------------- helpers (no API role calls them)

-- An application still being worked on: before submission, and not withdrawn or decided by the funder.
create function private.grant_stage_open(p_stage text) returns boolean
language sql immutable set search_path = ''
as $$
  select p_stage not in ('submitted', 'awarded', 'declined', 'withdrawn');
$$;

-- True only when the record is certainly closed at p_now (GR006), by Task 14's rule (src/lib/grants/status.ts grantStatus and
-- effectiveDeadline): a program listing never is; archived, past its archive date (New York) or closed at the source is; a posted or open
-- one is closed at its deadline instant, the agency's approved review's stated deadline for this version first, then close_at (stated or a
-- cited source default); with the time unknown, only once the close date has ended in Pacific/Pago_Pago, the latest US zone. Anything
-- else (forecasted, upcoming, no close date, a status not known) is not certainly closed.
create function private.grant_opportunity_closed(p_opportunity_id bigint, p_agency_id bigint, p_now timestamptz) returns boolean
language sql stable security definer set search_path = ''
as $$
  select case
    when o.record_type = 'program' then false
    when o.source_status = 'archived' or o.archive_date <= (p_now at time zone 'America/New_York')::date then true
    when o.source_status = 'closed' then true
    when o.source_status not in ('posted', 'open') then false
    when r.deadline_at is not null then p_now >= r.deadline_at
    when o.close_time_basis <> 'unknown' and o.close_at is not null then p_now >= o.close_at
    when o.close_date is not null then p_now >= ((o.close_date + 1)::timestamp at time zone 'Pacific/Pago_Pago')
    else false end
  from public.grant_opportunities o
  left join public.grant_requirement_reviews r
    on r.opportunity_id = o.id and r.owner_agency_id = p_agency_id and r.content_hash = o.content_hash and r.approved_at is not null
  where o.id = p_opportunity_id;
$$;

-- Queues one re-check of an application and returns its job. One waits at a time (dedupe key recheck:application:<id>); while one runs, it
-- may have read the data before this change, so one more is queued after it (…:next).
create function private.grant_recheck_enqueue(p_application_id bigint, p_client_id bigint, p_trigger text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_key text := 'recheck:application:' || p_application_id;
begin
  if exists (select 1 from public.grant_jobs j where j.dedupe_key = v_key and j.status = 'running') then
    v_key := v_key || ':next';
  end if;
  return private.grant_job_enqueue('recheck', jsonb_build_object('application_id', p_application_id, 'trigger', p_trigger), p_client_id, v_key, now());
end;
$$;

-- Queues a re-check of each open application on the record (of active workspaces of clients not in Deleted), of p_agency_id's clients only
-- when it is given; returns how many.
create function private.grant_recheck_open(p_opportunity_id bigint, p_agency_id bigint, p_trigger text) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v record;
  v_n int := 0;
begin
  for v in
    select a.id, a.client_id
    from public.grant_applications a
    join public.grant_workspaces w on w.id = a.workspace_id
    join public.clients c on c.id = a.client_id
    where a.opportunity_id = p_opportunity_id and private.grant_stage_open(a.stage) and w.status = 'active' and c.deleted_at is null
      and (p_agency_id is null or c.agency_id = p_agency_id)
    order by a.id
  loop
    perform private.grant_recheck_enqueue(v.id, v.client_id, p_trigger);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

revoke execute on function private.grant_stage_open(text), private.grant_opportunity_closed(bigint, bigint, timestamptz),
  private.grant_recheck_enqueue(bigint, bigint, text), private.grant_recheck_open(bigint, bigint, text)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- start and withdraw (signed-in members, after MFA)

-- Starts the workspace's application for a record and returns its id: at eligibility_review (spec §9.4: discovered, then straight there,
-- one event), prep_days as given or 21. The same record again returns the open application. A live Grants.gov record read in full over 24
-- hours ago is fetched again (DETAIL_MAX_AGE_HOURS; a change re-checks it). 42501 for a workspace the caller does not reach and a record
-- its agency does not read (or none); 22023 for an archived workspace; 23505 when the customer withdrew from it; GR006 when the record is
-- certainly closed; 23514 for prep days outside 1 to 365. Audited.
create function public.grant_application_start(p_workspace_id bigint, p_opportunity_id bigint, p_prep_days int default null) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_ws public.grant_workspaces;
  v_agency bigint;
  v_owner bigint;
  v_id bigint;
  v_stage text;
  v_me uuid := (select auth.uid());
begin
  select w.* into v_ws from public.grant_workspaces w where w.id = p_workspace_id and w.id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;
  if v_ws.status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  v_agency := (select c.agency_id from public.clients c where c.id = v_ws.client_id);
  select o.owner_agency_id into v_owner from public.grant_opportunities o where o.id = p_opportunity_id;
  if not found or (v_owner is not null and v_owner <> v_agency) then
    raise exception 'grant not found' using errcode = '42501';
  end if;

  select a.id, a.stage into v_id, v_stage from public.grant_applications a
  where a.workspace_id = p_workspace_id and a.opportunity_id = p_opportunity_id;
  if v_stage = 'withdrawn' then
    raise exception 'This customer withdrew from this grant.' using errcode = '23505';
  end if;
  if v_id is not null then
    return v_id;
  end if;
  if private.grant_opportunity_closed(p_opportunity_id, v_agency, now()) then
    raise exception 'This grant is closed.' using errcode = 'GR006';
  end if;

  insert into public.grant_applications (client_id, workspace_id, opportunity_id, stage, prep_days, created_by)
  values (v_ws.client_id, p_workspace_id, p_opportunity_id, 'eligibility_review', coalesce(p_prep_days, 21), v_me)
  on conflict (workspace_id, opportunity_id) do nothing
  returning id into v_id;
  if v_id is null then -- another start won the race: that application
    return (select a.id from public.grant_applications a where a.workspace_id = p_workspace_id and a.opportunity_id = p_opportunity_id);
  end if;
  insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
  values (v_ws.client_id, p_workspace_id, v_id, v_me, 'discovered', 'eligibility_review', 'Application started');

  if exists (select 1 from public.grant_opportunities o
             where o.id = p_opportunity_id and o.source_key = 'grants_gov' and o.data_origin = 'live'
               and (o.detail_retrieved_at is null or o.detail_retrieved_at < now() - interval '24 hours')) then
    perform private.grant_job_enqueue('fetch_detail', jsonb_build_object('opportunity_id', p_opportunity_id), null,
      'fetch_detail:' || p_opportunity_id, now());
  end if;

  perform private.audit(v_agency, v_ws.client_id, 'grant_application.start', 'grant_application', v_id::text, null,
    jsonb_build_object('workspace_id', p_workspace_id, 'opportunity_id', p_opportunity_id, 'prep_days', coalesce(p_prep_days, 21)), v_me);
  return v_id;
end;
$$;

-- Withdraws an application by hand, with the reason (at most 500 characters, no ID or card number), and completes its open
-- missing-information task (the task's own task.completed event follows); withdrawing a withdrawn one changes nothing. 42501 for an
-- application the caller does not reach (or none); 22023 for no reason and for one the funder already decided or that was submitted.
-- Audited, with the task it completed.
create function public.grant_application_withdraw(p_application_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_note text := nullif(btrim(p_note), '');
  v_task bigint;
  v_me uuid := (select auth.uid());
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if v_note is null or char_length(v_note) > 500 or private.sensitive_kind(v_note) is not null then
    raise exception 'Say why the customer is withdrawing, in up to 500 characters and with no ID or card number.' using errcode = '22023';
  end if;
  if v_app.stage = 'withdrawn' then
    return;
  end if;
  if not private.grant_stage_open(v_app.stage) then
    raise exception 'This application has ended.' using errcode = '22023';
  end if;

  update public.grant_applications a set stage = 'withdrawn' where a.id = v_app.id;
  insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
  values (v_app.client_id, v_app.workspace_id, v_app.id, v_me, v_app.stage, 'withdrawn', v_note);
  update public.tasks t set done_at = now()
  where t.client_id = v_app.client_id and t.id = v_app.missing_task_id and t.done_at is null
  returning t.id into v_task;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_application.withdraw',
    'grant_application', v_app.id::text, jsonb_build_object('stage', v_app.stage),
    jsonb_build_object('stage', 'withdrawn', 'note', v_note, 'completed_task_id', v_task), v_me);
end;
$$;

revoke execute on function public.grant_application_start(bigint, bigint, int), public.grant_application_withdraw(bigint, text) from public, anon;
grant execute on function public.grant_application_start(bigint, bigint, int), public.grant_application_withdraw(bigint, text) to authenticated;

-- ---------------------------------------------------------------- the check's save (service role, ruling P7)

-- Saves one check of an application (runCheck's p: decision, reasons, opportunity_status, readiness, days_left, requirement_review_id,
-- opportunity_hash, facts_used, engine_version, trigger, checked_by, checked_at with its offset, findings in order, and what_changed) and
-- returns its id. A finding's texts are cut to their columns (the engine quotes source text of any length). Saves run one at a time per
-- application (its row is locked). A check of an application that ended (submitted, decided, withdrawn), or one that read its data no
-- later than the latest one, is kept as history only. Otherwise it becomes the result: the stage moves (discovered, eligibility_review or
-- client_information_needed: NEEDS VERIFICATION asks the customer, else eligibility_review) with its event; NEEDS VERIFICATION opens a task
-- on the workspace's primary contact, assigned to its first assigned staff member or else the person who ran the check, unless the one it
-- opened is still open, titled "Get missing grant information" with only the count of what is missing and the application's link (T20-b:
-- every member of the client reads tasks; the list stays on the application, behind its workspace); and a re-check (any trigger but
-- manual) that changed the decision tells the workspace's staff (none: its owners and admins) once, with what changed. 22023 for an unknown field, a
-- time without its offset or in the future, findings or reasons that are not lists and an application that does not exist; 23503 for a
-- finding citing a requirement or a fact (of this workspace) that does not exist; 23514 as the tables' checks.
create function public.grant_check_save(p_application_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_ws public.grant_workspaces;
  v_bad text;
  v_at timestamptz;
  v_latest timestamptz;
  v_id bigint;
  v_new text := p ->> 'decision';
  v_stage text;
  v_task bigint;
  v_items int;
  v_link text;
  v_company text;
  v_title text;
  v_words constant jsonb := '{"eligible": "Eligible", "ineligible": "Ineligible", "needs_verification": "Needs verification"}';
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'A check is a JSON object.' using errcode = '22023';
  end if;
  select k into v_bad from jsonb_object_keys(p) k
  where k <> all (array['decision', 'reasons', 'opportunity_status', 'readiness', 'days_left', 'requirement_review_id', 'opportunity_hash',
                        'facts_used', 'engine_version', 'trigger', 'checked_by', 'checked_at', 'findings', 'what_changed']) limit 1;
  if v_bad is not null then
    raise exception 'Unknown field: %', v_bad using errcode = '22023';
  end if;
  perform private.grant_instants_check(p, array['checked_at']);
  v_at := (p ->> 'checked_at')::timestamptz;
  if v_at is null or v_at > now() + interval '1 minute' then
    raise exception 'A check needs the time it read its data, and not one in the future.' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p -> 'findings', '[]')) <> 'array' or jsonb_typeof(coalesce(p -> 'reasons', '[]')) <> 'array' then
    raise exception 'Findings and reasons are lists.' using errcode = '22023';
  end if;
  select * into v_app from public.grant_applications a where a.id = p_application_id for update;
  if not found then
    raise exception 'application not found' using errcode = '22023';
  end if;

  insert into public.grant_eligibility_checks (client_id, workspace_id, application_id, opportunity_id, decision, reasons, opportunity_status,
    readiness, days_left, requirement_review_id, opportunity_hash, facts_used, engine_version, trigger, checked_by, checked_at)
  values (v_app.client_id, v_app.workspace_id, v_app.id, v_app.opportunity_id, v_new,
          array(select jsonb_array_elements_text(coalesce(p -> 'reasons', '[]'))), p ->> 'opportunity_status', p ->> 'readiness',
          (p ->> 'days_left')::int, (p ->> 'requirement_review_id')::bigint, p ->> 'opportunity_hash',
          coalesce(nullif(p -> 'facts_used', 'null'), '[]'), p ->> 'engine_version', p ->> 'trigger', (p ->> 'checked_by')::uuid, v_at)
  returning id into v_id;
  insert into public.grant_eligibility_findings (workspace_id, check_id, requirement_id, kind, outcome, severity, requirement_text, citation_url,
    citation_section, fact_id, explanation, missing, action)
  select v_app.workspace_id, v_id, (e.f ->> 'requirement_id')::bigint, e.f ->> 'kind', e.f ->> 'outcome', e.f ->> 'severity',
         left(e.f ->> 'requirement_text', 20000), e.f ->> 'citation_url', left(e.f ->> 'citation_section', 300), (e.f ->> 'fact_id')::bigint,
         left(e.f ->> 'explanation', 2000), left(e.f ->> 'missing', 500), left(e.f ->> 'action', 500)
  from jsonb_array_elements(coalesce(p -> 'findings', '[]')) with ordinality e (f, n)
  order by e.n;

  if not private.grant_stage_open(v_app.stage) then
    return v_id; -- an application that ended keeps its result: this check is history only
  end if;
  -- concurrent re-checks: only a newer reading becomes the result
  select k.checked_at into v_latest from public.grant_eligibility_checks k where k.id = v_app.latest_check_id;
  if v_latest is not null and v_latest >= v_at then
    return v_id;
  end if;
  v_stage := case when v_app.stage in ('discovered', 'eligibility_review', 'client_information_needed')
                  then case when v_new = 'needs_verification' then 'client_information_needed' else 'eligibility_review' end
                  else v_app.stage end;
  update public.grant_applications a set latest_check_id = v_id, eligibility_decision = v_new, stage = v_stage where a.id = v_app.id;
  if v_stage <> v_app.stage then
    insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
    values (v_app.client_id, v_app.workspace_id, v_app.id, (p ->> 'checked_by')::uuid, v_app.stage, v_stage,
            'Eligibility check: ' || (v_words ->> v_new));
  end if;

  select * into v_ws from public.grant_workspaces w where w.id = v_app.workspace_id;
  v_link := '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id;
  -- the missing-information task (spec §9.4, T20-b): one open task per application, with no workspace data in it. An item is each hard
  -- finding not met (or with an action to take), once: by its missing item, else by its action for its rule.
  if v_new = 'needs_verification'
     and not exists (select 1 from public.tasks t where t.client_id = v_app.client_id and t.id = v_app.missing_task_id and t.done_at is null) then
    select count(distinct coalesce(f.missing, f.action || ':' || coalesce(f.requirement_id::text, f.kind))) into v_items
    from public.grant_eligibility_findings f
    where f.check_id = v_id and f.severity = 'hard' and (f.outcome <> 'met' or f.action is not null) and coalesce(f.missing, f.action) is not null;
    insert into public.tasks (client_id, contact_id, title, assignee_user_id, description)
    values (v_app.client_id, v_ws.primary_contact_id, 'Get missing grant information',
            coalesce((private.grant_workspace_audience(v_ws.id))[1], (p ->> 'checked_by')::uuid),
            case v_items when 0 then 'Open the application to see what is missing: '
                         when 1 then '1 item is missing. Open the application to see it: '
                         else v_items || ' items are missing. Open the application to see them: ' end || v_link)
    returning id into v_task;
    update public.grant_applications a set missing_task_id = v_task where a.id = v_app.id;
  end if;

  -- who is told (spec §9.6): a re-check that changed the decision, once per change
  if v_app.eligibility_decision is not null and v_app.eligibility_decision <> v_new and p ->> 'trigger' <> 'manual' then
    select k.name, o.title into v_company, v_title
    from public.companies k, public.grant_opportunities o
    where k.client_id = v_ws.client_id and k.id = v_ws.company_id and o.id = v_app.opportunity_id;
    perform private.grant_notify(v_app.client_id,
      coalesce(nullif(private.grant_workspace_audience(v_ws.id), '{}'), private.grant_admins(v_app.client_id)),
      left(v_company, 60) || ': ' || left(v_title, 120) || ' is now ' || (v_words ->> v_new) || ' (was '
        || (v_words ->> v_app.eligibility_decision) || '). What changed: '
        || left(coalesce(nullif(btrim(p ->> 'what_changed'), ''), 'the data the check uses'), 100) || '.',
      v_link, 'grant_application_decision:' || v_app.id || ':' || v_id);
  end if;
  return v_id;
end;
$$;

-- The sync's re-check of a changed record (recheck:<record> jobs): one per open application on it; returns how many.
create function public.grant_recheck_fanout(p_opportunity_id bigint) returns int
language sql security definer set search_path = ''
as $$
  select private.grant_recheck_open(p_opportunity_id, null, 'opportunity_change');
$$;

revoke execute on function public.grant_check_save(bigint, jsonb), public.grant_recheck_fanout(bigint) from public, anon, authenticated;
grant execute on function public.grant_check_save(bigint, jsonb), public.grant_recheck_fanout(bigint) to service_role;

-- ---------------------------------------------------------------- what queues a re-check

-- A fact confirmed, edited (the new row is confirmed), added confirmed, rejected or expired: each open application of its workspace, once
-- per statement (the daily expiry updates many rows at once). An unconfirmed answer queues nothing.
create function private.grant_facts_recheck() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.grant_recheck_enqueue(a.id, a.client_id, 'fact_change')
    from (select distinct n.workspace_id from new_rows n where n.state = 'confirmed') x
    join public.grant_applications a on a.workspace_id = x.workspace_id
    join public.grant_workspaces w on w.id = a.workspace_id
    where private.grant_stage_open(a.stage) and w.status = 'active';
  else
    perform private.grant_recheck_enqueue(a.id, a.client_id, x.why)
    from (select distinct n.workspace_id, case when n.state = 'expired' then 'fact_expired' else 'fact_change' end as why
          from new_rows n join old_rows o on o.id = n.id
          where n.state is distinct from o.state and n.state in ('confirmed', 'rejected', 'expired')) x
    join public.grant_applications a on a.workspace_id = x.workspace_id
    join public.grant_workspaces w on w.id = a.workspace_id
    where private.grant_stage_open(a.stage) and w.status = 'active';
  end if;
  return null;
end;
$$;
create trigger grant_facts_recheck_insert after insert on public.grant_facts
  referencing new table as new_rows for each statement execute function private.grant_facts_recheck();
create trigger grant_facts_recheck_update after update on public.grant_facts
  referencing old table as old_rows new table as new_rows for each statement execute function private.grant_facts_recheck();

-- An approved requirement review, a staff rule approved or rejected (again, for a new version), or a staff record's own review.
create function private.grant_rules_recheck() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_table_name = 'grant_opportunities' then
    perform private.grant_recheck_open(new.id, null, 'opportunity_change');
  else
    perform private.grant_recheck_open(new.opportunity_id, new.owner_agency_id, 'review_approved');
  end if;
  return null;
end;
$$;
create trigger grant_requirement_reviews_recheck after update of approved_at on public.grant_requirement_reviews
  for each row when (old.approved_at is null and new.approved_at is not null) execute function private.grant_rules_recheck();
create trigger grant_requirements_recheck after update of review_state, approved_hash on public.grant_requirements
  for each row when (new.origin <> 'source_field'
                     and (old.review_state is distinct from new.review_state or old.approved_hash is distinct from new.approved_hash))
  execute function private.grant_rules_recheck();
create trigger grant_opportunities_recheck after update of review_state on public.grant_opportunities
  for each row when (old.review_state is distinct from new.review_state) execute function private.grant_rules_recheck();

revoke execute on function private.grant_facts_recheck(), private.grant_rules_recheck() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- a failed re-check runs again at the next daily sync (Task 18 handover)

-- Queues again, at most 500 of each, (1) the re-check of each open application whose re-check failed in the last two days with no check
-- read since that job was queued, with the failed job's trigger, and (2) the fan-out of each record whose recheck:<record> job failed in
-- the last two days with none queued or done since. Returns how many. A bad payload is never retried; the window bounds a lasting failure
-- to one more try a day while the application stays open.
create function private.grant_rechecks_retry() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v record;
  v_n int := 0;
begin
  for v in
    select a.id, a.client_id, f.trigger
    from (select (j.payload ->> 'application_id')::bigint as application_id, max(j.created_at) as failed_at,
                 (array_agg(j.payload ->> 'trigger' order by j.created_at desc))[1] as trigger
          from public.grant_jobs j
          where j.kind = 'recheck' and j.status = 'failed' and j.finished_at > now() - interval '2 days'
            and j.payload ->> 'application_id' ~ '^[0-9]{1,18}$'
          group by 1) f
    join public.grant_applications a on a.id = f.application_id
    join public.grant_workspaces w on w.id = a.workspace_id
    join public.clients c on c.id = a.client_id
    where private.grant_stage_open(a.stage) and w.status = 'active' and c.deleted_at is null
      and not exists (select 1 from public.grant_eligibility_checks k where k.application_id = a.id and k.checked_at > f.failed_at)
    order by a.id
    limit 500
  loop
    perform private.grant_recheck_enqueue(v.id, v.client_id,
      case when v.trigger in ('manual', 'fact_change', 'opportunity_change', 'fact_expired', 'review_approved') then v.trigger else 'fact_change' end);
    v_n := v_n + 1;
  end loop;

  for v in
    select f.opportunity_id
    from (select (j.payload ->> 'opportunity_id')::bigint as opportunity_id, max(j.created_at) as failed_at
          from public.grant_jobs j
          where j.kind = 'recheck' and j.status = 'failed' and j.client_id is null and j.finished_at > now() - interval '2 days'
            and j.payload ->> 'opportunity_id' ~ '^[0-9]{1,18}$'
          group by 1) f
    where exists (select 1 from public.grant_opportunities o where o.id = f.opportunity_id)
      and not exists (select 1 from public.grant_jobs d where d.kind = 'recheck' and d.dedupe_key = 'recheck:' || f.opportunity_id
                        and d.status <> 'failed' and d.created_at > f.failed_at)
    order by f.opportunity_id
    limit 500
  loop
    perform private.grant_job_enqueue('recheck', jsonb_build_object('opportunity_id', v.opportunity_id), null, 'recheck:' || v.opportunity_id, now());
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function private.grant_rechecks_retry() from public, anon, authenticated, service_role;

-- Scheduling a name that exists replaces its schedule, so this can be applied again safely.
select cron.schedule('grants-recheck-retry', '0 7 * * *', 'select private.grant_rechecks_retry()');

-- ---------------------------------------------------------------- staff rules approved for an older version (ruling T13-l), re-created

-- As 20261114001300_grants_opportunities.sql; new: approval records the record's version (approved_hash), and a rule approved for an older
-- version is decided again like a pending one. 42501 for another agency's rule (or none); 22023 for a source-field rule, one decided for
-- this version, no decision or a rejection without a note; GR004 for staff. Audited with the rule, the decision and the note.
create or replace function public.grant_requirement_decide(p_id bigint, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_before text;
  v_state text;
  v_me uuid := (select auth.uid());
begin
  select q.owner_agency_id into v_agency from public.grant_requirements q where q.id = p_id;
  if not found or (v_agency is not null and not private.is_agency_member(v_agency)) then
    raise exception 'rule not found' using errcode = '42501';
  end if;
  if v_agency is null then
    raise exception 'A rule from an official field is not approved or rejected.' using errcode = '22023';
  end if;
  if not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if p_approve is null or (not p_approve and nullif(btrim(p_note), '') is null) then
    raise exception 'A rule is approved or rejected, and a rejection needs its note.' using errcode = '22023';
  end if;

  select q.review_state into v_before from public.grant_requirements q where q.id = p_id for update;
  v_state := case when p_approve then 'approved' else 'rejected' end;
  update public.grant_requirements q
  set review_state = v_state, reviewed_by = v_me, reviewed_at = now(), approved_hash = case when p_approve then o.content_hash end
  from public.grant_opportunities o
  where q.id = p_id and o.id = q.opportunity_id and q.origin = 'staff'
    and (q.review_state = 'pending' or (q.review_state = 'approved' and q.approved_hash is distinct from o.content_hash));
  if not found then
    raise exception 'Only a pending staff rule is approved or rejected.' using errcode = '22023';
  end if;
  perform private.audit(v_agency, null, 'grant_requirement.decide', 'grant_requirement', p_id::text, jsonb_build_object('review_state', v_before),
    jsonb_build_object('review_state', v_state, 'note', nullif(btrim(p_note), '')), v_me);
end;
$$;

-- As 20261114001300_grants_opportunities.sql; new: GR012 also while a staff rule of the agency on the record was approved for an older
-- version (it counts as pending). Every other line is unchanged.
create or replace function public.grant_requirement_review_approve(p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_review public.grant_requirement_reviews;
  v_me uuid := (select auth.uid());
begin
  select * into v_review from public.grant_requirement_reviews r where r.id = p_id;
  if not found or not private.is_agency_member(v_review.owner_agency_id) then
    raise exception 'review not found' using errcode = '42501';
  end if;
  if not private.is_agency_admin(v_review.owner_agency_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  select * into v_review from public.grant_requirement_reviews r where r.id = p_id for update;
  -- for share: the worker's upsert cannot move the version while this approval runs
  if v_review.content_hash is distinct from (select o.content_hash from public.grant_opportunities o where o.id = v_review.opportunity_id
                                              for share) then
    raise exception 'This grant changed after the review was saved. Save the review again before approving it.' using errcode = 'GR013';
  end if;
  if jsonb_array_length(v_review.sources_read) = 0 or v_review.missing_sources <> '[]' or not v_review.eligibility_text_resolved then
    raise exception 'This review cannot be approved while official documents are missing.' using errcode = 'GR007';
  end if;
  if exists (select 1 from public.grant_requirements q
             where q.opportunity_id = v_review.opportunity_id and q.owner_agency_id = v_review.owner_agency_id and q.origin = 'staff'
               and (q.review_state = 'pending' or (q.review_state = 'approved' and q.approved_hash is distinct from v_review.content_hash))) then
    raise exception 'Approve or reject each staff rule on this grant before approving the review.' using errcode = 'GR012';
  end if;
  if v_review.approved_at is not null then
    return;
  end if;

  update public.grant_requirement_reviews r set approved_by = v_me, approved_at = now() where r.id = p_id;
  perform private.audit(v_review.owner_agency_id, null, 'grant_requirement_review.approve', 'grant_requirement_review', p_id::text, null,
    jsonb_build_object('opportunity_id', v_review.opportunity_id, 'content_hash', v_review.content_hash), v_me);
end;
$$;

-- ---------------------------------------------------------------- retention by application stage and per application (ruling T4-d)

alter table public.grant_retention_policies add column applies_stage text check (applies_stage in ('discovered', 'eligibility_review',
  'client_information_needed', 'strategy_in_progress', 'strategy_approval', 'drafting', 'internal_review', 'client_review', 'ready_to_submit', 'submitted',
  'awarded', 'declined', 'withdrawn'));
alter table public.grant_retention_policies drop constraint grant_retention_policies_applies_to_check,
  add constraint grant_retention_policies_applies_to_check check (applies_to in ('all', 'kind', 'stage')),
  add constraint grant_retention_policies_stage_check check ((applies_to = 'stage') = (applies_stage is not null));

-- an assignment of one application: its workspace's documents (or one of them), for that application's events. No action on delete: an
-- application leaves with its workspace, which takes the assignment too; its record cannot go first (grant_applications.opportunity_id is
-- on delete restrict), so neither a stage policy nor an application's rule silently stops applying.
alter table public.grant_retention_assignments add column application_id bigint;
alter table public.grant_retention_assignments
  add constraint grant_retention_assignments_application_fkey foreign key (workspace_id, application_id)
    references public.grant_applications (workspace_id, id),
  drop constraint grant_retention_assignments_key,
  add constraint grant_retention_assignments_key unique nulls not distinct (workspace_id, application_id, vault_document_id, policy_id);
create index grant_retention_assignments_workspace_document_idx on public.grant_retention_assignments (workspace_id, vault_document_id);

-- As 20261114000400_grants_retention.sql; new: a stage policy applies once an application of the workspace (the assignment's own, when it
-- names one) reached its stage: entered it or left it, by the stage history. Every other line is unchanged.
create or replace function private.grant_retention_keep(p_document_id bigint, out until date, out unknown boolean, out reasons bigint[],
                                                        out applied bigint[])
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_doc public.vault_documents;
  v_ids bigint[];
  v_months int[];
  v_starts date[];
begin
  select * into v_doc from public.vault_documents d where d.id = p_document_id;
  if not private.grant_document_protected(p_document_id) then
    until := v_doc.retain_until; unknown := false; reasons := '{}'; applied := '{}';
    return;
  end if;
  select coalesce(array_agg(p.id order by a.id), '{}'), coalesce(array_agg(p.period_months order by a.id), '{}'),
         coalesce(array_agg(a.event_date order by a.id), '{}')
    into v_ids, v_months, v_starts
  from public.grant_documents g
  join public.grant_retention_assignments a
    on a.workspace_id = g.workspace_id and (a.vault_document_id is null or a.vault_document_id = g.vault_document_id)
  join public.grant_retention_policies p on p.id = a.policy_id
  where g.client_id = v_doc.client_id and g.company_id = v_doc.company_id and g.vault_document_id = v_doc.id
    and p.active
    and (p.applies_to = 'all' or (p.applies_to = 'kind' and p.applies_kind = g.kind)
         or (p.applies_to = 'stage' and exists (
               select 1 from public.grant_application_events e
               where e.workspace_id = a.workspace_id and (a.application_id is null or e.application_id = a.application_id)
                 and p.applies_stage in (e.from_stage, e.to_stage))));
  applied := array(select distinct x from unnest(v_ids) x order by x);
  if v_doc.class <> 'grant_evidence' and v_doc.retain_until is null then
    until := null; unknown := true; reasons := '{}';
    return;
  end if;
  select k.until, k.unknown, k.reasons into until, unknown, reasons
  from private.grant_keep_until(v_ids, v_months, v_starts, case when v_doc.class <> 'grant_evidence' then v_doc.retain_until end) k;
end;
$$;
revoke execute on function private.grant_retention_keep(bigint) from public, anon, authenticated, service_role;

-- a stage reached: the workspace's documents take any stage policy assigned for it at once
create function private.grant_retention_stage_reached() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.grant_retention_assignments a join public.grant_retention_policies p on p.id = a.policy_id
             where a.workspace_id = new.workspace_id and (a.application_id is null or a.application_id = new.application_id)
               and p.active and p.applies_to = 'stage' and p.applies_stage in (new.from_stage, new.to_stage)) then
    perform private.grant_retention_recompute(g.vault_document_id) from public.grant_documents g where g.workspace_id = new.workspace_id;
  end if;
  return null;
end;
$$;
revoke execute on function private.grant_retention_stage_reached() from public, anon, authenticated, service_role;
create trigger grant_application_events_retention after insert on public.grant_application_events
  for each row execute function private.grant_retention_stage_reached();

-- As 20261114000400_grants_retention.sql; new: p_applies_stage, the stage a 'stage' policy waits for (23514 without one, or with one for
-- another kind of policy). Every other line is unchanged.
drop function public.grant_retention_policy_save(bigint, bigint, text, text, text, text, int, text, text, text, boolean);
create function public.grant_retention_policy_save(p_agency_id bigint, p_policy_id bigint, p_name text, p_basis text, p_citation text,
  p_citation_url text, p_period_months int, p_starts_on_event text, p_applies_to text, p_applies_kind text, p_active boolean,
  p_applies_stage text default null) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_before jsonb;
  v_after jsonb;
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  if not private.is_agency_member(p_agency_id) then
    raise exception 'agency not found' using errcode = '42501';
  end if;
  if not private.is_agency_admin(p_agency_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if p_active is null then
    raise exception 'a policy is on or off' using errcode = '22023';
  end if;

  if p_policy_id is null then
    insert into public.grant_retention_policies (owner_agency_id, name, basis, citation, citation_url, period_months, starts_on_event,
                                                 applies_to, applies_kind, applies_stage, active, created_by, approved_by, approved_at)
    values (p_agency_id, btrim(p_name), p_basis, nullif(btrim(p_citation), ''), nullif(btrim(p_citation_url), ''), p_period_months,
            p_starts_on_event, p_applies_to, p_applies_kind, p_applies_stage, p_active, v_me,
            case when p_active then v_me end, case when p_active then now() end)
    returning id into v_id;
  else
    select to_jsonb(p) - 'created_at' - 'updated_at' into v_before
    from public.grant_retention_policies p where p.id = p_policy_id and p.owner_agency_id = p_agency_id for update;
    if v_before is null then
      raise exception 'policy not found' using errcode = '42501';
    end if;
    update public.grant_retention_policies p
    set name = btrim(p_name), basis = p_basis, citation = nullif(btrim(p_citation), ''), citation_url = nullif(btrim(p_citation_url), ''),
        period_months = p_period_months, starts_on_event = p_starts_on_event, applies_to = p_applies_to, applies_kind = p_applies_kind,
        applies_stage = p_applies_stage, active = p_active, approved_by = case when p_active then v_me else p.approved_by end,
        approved_at = case when p_active then now() else p.approved_at end
    where p.id = p_policy_id;
    v_id := p_policy_id;
  end if;

  perform private.grant_retention_recompute(g.vault_document_id)
  from public.grant_retention_assignments a
  join public.grant_documents g on g.workspace_id = a.workspace_id and (a.vault_document_id is null or a.vault_document_id = g.vault_document_id)
  where a.policy_id = v_id;

  select to_jsonb(p) - 'created_at' - 'updated_at' into v_after from public.grant_retention_policies p where p.id = v_id;
  perform private.audit(p_agency_id, null, 'grant_retention.policy_save', 'grant_retention_policy', v_id::text, v_before, v_after, v_me);
  return v_id;
end;
$$;

-- As 20261114000400_grants_retention.sql; new: p_application_id, an assignment of one application of the workspace (42501 for one that is
-- not the workspace's), kept apart from the workspace's own; its audit names the application. Every other line is unchanged.
drop function public.grant_retention_assign(bigint, bigint, bigint, date, boolean);
create function public.grant_retention_assign(p_workspace_id bigint, p_policy_id bigint, p_vault_document_id bigint, p_event_date date,
  p_on boolean, p_application_id bigint default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_agency bigint;
  v_before public.grant_retention_assignments;
  v_app jsonb := case when p_application_id is not null then jsonb_build_object('application_id', p_application_id) else '{}' end;
begin
  select w.client_id, c.agency_id into v_client, v_agency
  from public.grant_workspaces w join public.clients c on c.id = w.client_id
  where w.id = p_workspace_id and w.id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;
  if not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if p_on is null then
    raise exception 'an assignment is on or off' using errcode = '22023';
  end if;
  if not exists (select 1 from public.grant_retention_policies p where p.id = p_policy_id and p.owner_agency_id = v_agency) then
    raise exception 'policy not found' using errcode = '42501';
  end if;
  if p_vault_document_id is not null and not exists (
       select 1 from public.grant_documents g where g.workspace_id = p_workspace_id and g.vault_document_id = p_vault_document_id) then
    raise exception 'document not found' using errcode = '42501';
  end if;
  if p_application_id is not null and not exists (
       select 1 from public.grant_applications a where a.workspace_id = p_workspace_id and a.id = p_application_id) then
    raise exception 'application not found' using errcode = '42501';
  end if;

  select * into v_before from public.grant_retention_assignments a
  where a.workspace_id = p_workspace_id and a.policy_id = p_policy_id and a.vault_document_id is not distinct from p_vault_document_id
    and a.application_id is not distinct from p_application_id
  for update;
  if p_on and v_before.id is null then
    insert into public.grant_retention_assignments (client_id, workspace_id, application_id, vault_document_id, policy_id, event_date, set_by)
    values (v_client, p_workspace_id, p_application_id, p_vault_document_id, p_policy_id, p_event_date, (select auth.uid()));
  elsif p_on and v_before.event_date is distinct from p_event_date then
    update public.grant_retention_assignments a set event_date = p_event_date, set_by = (select auth.uid()) where a.id = v_before.id;
  elsif not p_on and v_before.id is not null then
    delete from public.grant_retention_assignments a where a.id = v_before.id;
  else
    return; -- nothing changes
  end if;

  perform private.grant_retention_recompute(g.vault_document_id)
  from public.grant_documents g
  where g.workspace_id = p_workspace_id and (p_vault_document_id is null or g.vault_document_id = p_vault_document_id);

  perform private.audit(v_agency, v_client, 'grant_retention.assign', 'grant_workspace', p_workspace_id::text,
    case when v_before.id is not null then jsonb_build_object('policy_id', p_policy_id, 'vault_document_id', p_vault_document_id,
                                                              'event_date', v_before.event_date) || v_app end,
    case when p_on then jsonb_build_object('policy_id', p_policy_id, 'vault_document_id', p_vault_document_id, 'event_date', p_event_date) || v_app end,
    (select auth.uid()));
end;
$$;

revoke execute on function public.grant_retention_policy_save(bigint, bigint, text, text, text, text, int, text, text, text, boolean, text),
  public.grant_retention_assign(bigint, bigint, bigint, date, boolean, bigint) from public, anon;
grant execute on function public.grant_retention_policy_save(bigint, bigint, text, text, text, text, int, text, text, text, boolean, text),
  public.grant_retention_assign(bigint, bigint, bigint, date, boolean, bigint) to authenticated;
