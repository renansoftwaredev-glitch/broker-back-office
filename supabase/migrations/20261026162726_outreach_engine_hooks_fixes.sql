-- Task R6b-2 fix round 1 (review task-r6b-2-review.md; Ruling EN450): the engine hooks' fixes.
--  * private.outreach_draft_calls (I1, EN428 C11): every model call a prospecting draft makes, against its key (a lead's step, or an engine
--    run's step and visit), its attempt (1 or 2: a draft makes at most 2 calls in all, across runs, ticks and retries; the table refuses a
--    third) and the revision its answer was saved as. Taken before the call (public.outreach_draft_call_take), so a call whose outcome is
--    lost still counts; settled after it (public.outreach_draft_call_settle); read by public.outreach_draft_calls. Service role only.
--  * public.outreach_check_save is re-created from its newest body (20261026120058_outreach_engine_hooks.sql). Review M8: a new revision of an
--    approved lead's email takes the approval away (the superseded revision's approver and time are cleared, recorded in the audit log)
--    and the lead goes back to review ('ready'), never "approved" with nothing to send; once the lead was contacted it is refused (55000).
--  * public.outreach_draft_approve is re-created from its newest body (20261026120058_outreach_engine_hooks.sql). Review M6: an approval
--    step that names a person is decided by that person, or by an owner or admin (AP002 for anyone else); one that names none, by owners,
--    admins and the run's reviewers, as before.
--  * public.winback_start is dropped and made again with p_template_key (review M5): one start per client and template at a time (a
--    transaction lock), and while a win-back of the same template is still running (switched on, not in Deleted, its job not cancelled, with
--    a run going or an event of its start not matched yet) a second start answers that one ({workflow_id, enrolled, running: true}) and makes
--    nothing. private.winback_starts records which workflow each start made. Grants restated.

-- ---------------------------------------------------------------- a draft's model calls (I1)

create table private.outreach_draft_calls (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  lead_id bigint not null,
  step smallint check (step between 1 and 10),
  enrollment_id bigint,
  node_id text check (char_length(node_id) between 1 and 100),
  visit_no int check (visit_no >= 1),
  attempt smallint not null check (attempt between 1 and 2),
  outcome text check (outcome ~ '^[A-Za-z0-9_]{1,40}$'), -- null until settled: passed, refused, or the failed call's code
  check_id bigint, -- the revision the answer was saved as (null: none was)
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  -- one key, as outreach_checks keys a draft: an engine step's (enrollment, node, visit) or a lead's step
  constraint outreach_draft_calls_key_check check (
    (enrollment_id is not null and node_id is not null and visit_no is not null and step is null)
    or (enrollment_id is null and node_id is null and visit_no is null and step is not null)),
  foreign key (client_id, lead_id) references public.outbound_leads (client_id, id) on delete cascade,
  foreign key (client_id, enrollment_id) references public.enrollments (client_id, id) on delete cascade,
  foreign key (client_id, check_id) references public.outreach_checks (client_id, id) on delete set null (check_id)
);
-- one row per attempt of each key; each also serves its foreign key
create unique index outreach_draft_calls_step_key on private.outreach_draft_calls (client_id, enrollment_id, node_id, visit_no, attempt) where enrollment_id is not null;
create unique index outreach_draft_calls_first_key on private.outreach_draft_calls (client_id, lead_id, step, attempt) where step is not null;
create index outreach_draft_calls_lead_idx on private.outreach_draft_calls (client_id, lead_id);
create index outreach_draft_calls_check_idx on private.outreach_draft_calls (client_id, check_id);
revoke all on private.outreach_draft_calls from public, anon, authenticated, service_role;

-- The draft's calls so far, by attempt: [{id, attempt, outcome, check_id}].
create function public.outreach_draft_calls(p_client_id bigint, p_lead_id bigint, p_step int, p_enrollment_id bigint, p_node_id text, p_visit_no int)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_own_account(p_client_id); -- OB001
  return (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'attempt', d.attempt, 'outcome', d.outcome, 'check_id', d.check_id) order by d.attempt), '[]')
          from private.outreach_draft_calls d
          where d.client_id = p_client_id and d.lead_id = p_lead_id
            and case when p_enrollment_id is not null then d.enrollment_id = p_enrollment_id and d.node_id = p_node_id and d.visit_no = p_visit_no
                     else d.enrollment_id is null and d.step = p_step end);
end;
$$;
revoke execute on function public.outreach_draft_calls(bigint, bigint, int, bigint, text, int) from public, anon, authenticated;
grant execute on function public.outreach_draft_calls(bigint, bigint, int, bigint, text, int) to service_role;

-- Takes the draft's next call before it is made: `p_attempt` must be the next one (1, then 2), else 55000 (a call taken meanwhile, or
-- both made). The draft's calls queue on its lead's row. Its id, for the settle.
create function public.outreach_draft_call_take(p_client_id bigint, p_lead_id bigint, p_step int, p_enrollment_id bigint, p_node_id text, p_visit_no int,
                                                p_attempt int) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_made int;
  v_id bigint;
begin
  perform private.require_own_account(p_client_id);
  perform 1 from public.outbound_leads l where l.client_id = p_client_id and l.id = p_lead_id for update;
  if not found then
    raise exception 'No such lead in this account.' using errcode = '42501';
  end if;
  select count(*) into v_made from private.outreach_draft_calls d
  where d.client_id = p_client_id and d.lead_id = p_lead_id
    and case when p_enrollment_id is not null then d.enrollment_id = p_enrollment_id and d.node_id = p_node_id and d.visit_no = p_visit_no
             else d.enrollment_id is null and d.step = p_step end;
  if p_attempt is distinct from v_made + 1 or v_made >= 2 then
    raise exception 'This draft made its calls already.' using errcode = '55000';
  end if;
  insert into private.outreach_draft_calls (client_id, lead_id, step, enrollment_id, node_id, visit_no, attempt)
  values (p_client_id, p_lead_id, p_step, p_enrollment_id, p_node_id, p_visit_no, p_attempt)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.outreach_draft_call_take(bigint, bigint, int, bigint, text, int, int) from public, anon, authenticated;
grant execute on function public.outreach_draft_call_take(bigint, bigint, int, bigint, text, int, int) to service_role;

-- Records how a taken call ended (passed, refused, or its code) and the revision its answer was saved as (a check of the same lead), once.
create function public.outreach_draft_call_settle(p_client_id bigint, p_call_id bigint, p_outcome text, p_check_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_own_account(p_client_id);
  update private.outreach_draft_calls d set outcome = p_outcome, check_id = p_check_id, settled_at = now()
  where d.client_id = p_client_id and d.id = p_call_id and d.outcome is null
    and (p_check_id is null or exists (select 1 from public.outreach_checks c where c.client_id = p_client_id and c.id = p_check_id and c.lead_id = d.lead_id));
  if not found then
    raise exception 'This call was settled already, or the check is not its lead''s.' using errcode = '55000';
  end if;
end;
$$;
revoke execute on function public.outreach_draft_call_settle(bigint, bigint, text, bigint) from public, anon, authenticated;
grant execute on function public.outreach_draft_call_settle(bigint, bigint, text, bigint) to service_role;

-- ---------------------------------------------------------------- saving a check (re-created from 20261026120058_outreach_engine_hooks.sql)

create or replace function public.outreach_check_save(
  p_client_id bigint, p_lead_id bigint, p_kind text, p_step int, p_enrollment_id bigint, p_node_id text, p_visit_no int, p_reply_message_id bigint,
  p_content_sha256 text, p_structure jsonb, p_company_name text, p_sender_id uuid, p_previous_message_id bigint, p_rules_result text,
  p_rules_problems jsonb, p_fact_result text, p_fact_reasons jsonb, p_subject text, p_body text
) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_prev public.outreach_checks;
  v_contact bigint;
  v_state text;
  v_id bigint;
begin
  perform private.require_own_account(p_client_id); -- OB001: prospecting is Trifecta's own account's only
  if exists (select 1 from public.clients where id = p_client_id and deleted_at is not null) then
    raise exception 'This account is in Deleted.' using errcode = '42501';
  end if;
  -- Task R6b-2: the text the hash is of (the table's CHECK binds them)
  if p_subject is null or p_body is null then
    raise exception 'A check keeps the text it checked.' using errcode = '22023';
  end if;
  select contact_id, state into v_contact, v_state from public.outbound_leads where client_id = p_client_id and id = p_lead_id;
  if not found then
    raise exception 'No such lead in this account.' using errcode = '42501';
  end if;
  -- review M6: an engine run or a replied message is this lead's contact's, never another's
  if p_enrollment_id is not null and not exists (select 1 from public.enrollments
                                                 where client_id = p_client_id and id = p_enrollment_id and contact_id = v_contact) then
    raise exception 'This run is not this lead''s.' using errcode = '22023';
  end if;
  if p_reply_message_id is not null and not exists (select 1 from public.messages
                                                    where client_id = p_client_id and id = p_reply_message_id and contact_id = v_contact) then
    raise exception 'This message is not this lead''s.' using errcode = '22023';
  end if;
  -- fix round 2 (EN446, review N-6): the earlier message a follow-up stands on is an email this lead's contact was really sent, and the
  -- sender is a person who reaches this account
  if p_previous_message_id is not null and not exists (select 1 from public.messages
                                                       where client_id = p_client_id and id = p_previous_message_id and contact_id = v_contact
                                                         and direction = 'out' and status in ('sent', 'delivered')) then
    raise exception 'The earlier message is not one this lead was sent.' using errcode = '22023';
  end if;
  if p_sender_id is not null and not exists (select 1 from private.client_ids_of(p_sender_id) c where c = p_client_id) then
    raise exception 'The sender does not work on this account.' using errcode = '22023';
  end if;
  -- the key's newest revision, locked, so two saves of one key queue; the unique keys refuse a race for a key's first revision (23505)
  select * into v_prev from public.outreach_checks c
  where c.client_id = p_client_id
    and case
          when p_kind = 'answer' then c.reply_message_id = p_reply_message_id
          when p_enrollment_id is not null then c.enrollment_id = p_enrollment_id and c.node_id = p_node_id and c.visit_no = p_visit_no
          else c.lead_id = p_lead_id and c.step = p_step
        end
  order by c.revision desc
  limit 1
  for update;
  if v_prev.id is not null and v_prev.lead_id <> p_lead_id then
    raise exception 'This draft belongs to another lead.' using errcode = '22023';
  end if;
  -- fix round 1 (EN450, review M8): a new revision of a lead's approved email takes the approval away and puts the lead back to review;
  -- once the lead was contacted, its approved email stands
  if v_prev.approved_at is not null and v_prev.step is not null then
    if v_state in ('contacted', 'done') then
      raise exception 'This lead was emailed already.' using errcode = '55000';
    end if;
    update public.outreach_checks c set approved_by = null, approved_at = null where c.id = v_prev.id;
    update public.outbound_leads l set state = 'ready' where l.client_id = p_client_id and l.id = p_lead_id and l.state = 'approved';
    perform private.audit(k.agency_id, k.id, 'outreach.approval_cleared', 'outreach_check', v_prev.id::text, null,
                          jsonb_build_object('lead_id', p_lead_id, 'step', v_prev.step, 'approved_by', v_prev.approved_by), null)
    from public.clients k where k.id = p_client_id;
  end if;

  insert into public.outreach_checks (client_id, lead_id, kind, step, enrollment_id, node_id, visit_no, reply_message_id, revision, content_sha256,
                                      structure, company_name, sender_id, previous_message_id, rules_result, rules_problems, fact_result, fact_reasons,
                                      subject, body)
  values (p_client_id, p_lead_id, p_kind, p_step, p_enrollment_id, p_node_id, p_visit_no, p_reply_message_id, coalesce(v_prev.revision, 0) + 1,
          p_content_sha256, p_structure, p_company_name, p_sender_id, p_previous_message_id, p_rules_result, coalesce(p_rules_problems, '[]'),
          p_fact_result, coalesce(p_fact_reasons, '[]'), p_subject, p_body)
  returning id into v_id;
  if v_prev.id is not null then
    update public.outreach_checks set superseded_by = v_id where id = v_prev.id;
  end if;
  return v_id;
end;
$$;
revoke execute on function public.outreach_check_save(bigint, bigint, text, int, bigint, text, int, bigint, text, jsonb, text, uuid, bigint, text, jsonb, text, jsonb, text, text)
  from public, anon, authenticated;
grant execute on function public.outreach_check_save(bigint, bigint, text, int, bigint, text, int, bigint, text, jsonb, text, uuid, bigint, text, jsonb, text, jsonb, text, text)
  to service_role;

-- ---------------------------------------------------------------- approve (re-created from 20261026120058_outreach_engine_hooks.sql)

create or replace function public.outreach_draft_approve(p_client_id bigint, p_check_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.outreach_checks;
  v_lead public.outbound_leads;
  r public.enrollments;
  v_me uuid := (select auth.uid());
  v_name text;
  v_node jsonb;
  v_reviewer boolean;
begin
  perform private.require_client_access(p_client_id); -- membership, then aal2
  perform private.require_own_account(p_client_id);
  select * into v from public.outreach_checks c where c.client_id = p_client_id and c.id = p_check_id and c.kind = 'draft' for update;
  if not found then
    raise exception 'check not found' using errcode = '42501';
  end if;
  select * into v_lead from public.outbound_leads l where l.client_id = p_client_id and l.id = v.lead_id for update;
  v_reviewer := private.is_client_admin(p_client_id)
                or v_me = any (coalesce((select o.reviewers from public.outbound_runs o where o.client_id = p_client_id and o.id = v_lead.run_id), '{}'));
  if v.step is not null and not v_reviewer then
    raise exception 'Only owners, admins and the run''s reviewers approve its emails.' using errcode = 'CR007';
  end if;
  if v.step is null then
    select * into r from public.enrollments e where e.client_id = p_client_id and e.id = v.enrollment_id for update;
    v_node := private.approval_node(r.version_id, r.node_id);
    -- fix round 1 (EN450, review M6): an approval step that names a person is theirs, or an owner's or admin's
    if v_node -> 'approver' ? 'user_id' then
      if not private.is_client_admin(p_client_id) and v_node #>> '{approver,user_id}' is distinct from v_me::text then
        raise exception 'only the person this step names can decide it' using errcode = 'AP002';
      end if;
    elsif not v_reviewer then
      raise exception 'Only owners, admins and the run''s reviewers approve its emails.' using errcode = 'CR007';
    end if;
  end if;
  if not v.passed or v.subject is null then
    raise exception 'This email has not passed both checks.' using errcode = 'OB024';
  end if;
  if v.approved_at is not null then
    raise exception 'This email was approved already.' using errcode = '55000';
  end if;

  if v.step is not null then
    if v_lead.state not in ('ready', 'kept', 'approved') then
      raise exception 'This lead was decided already.' using errcode = '55000';
    end if;
    update public.outbound_leads l set state = 'approved' where l.id = v_lead.id;
  else
    -- the run waits at an approval that reviews this draft and its subject, and this check is of the draft step's newest visit
    select jsonb_path_query_first(ver.definition, '$.** ? (@.id == $id && @.kind == "ai_draft" && @.params.mode == "outreach")',
                                  jsonb_build_object('id', v.node_id)) #>> '{params,name}'
      into v_name
    from public.workflow_versions ver where ver.id = r.version_id;
    if v_name is null or v_node is null or not private.approval_waiting(r, r.node_id)
       or not ((v_node -> 'reviews') ? v_name and (v_node -> 'reviews') ? (v_name || '_subject'))
       or exists (select 1 from public.outreach_checks x
                  where x.client_id = p_client_id and x.enrollment_id = v.enrollment_id and x.node_id = v.node_id and x.visit_no > v.visit_no) then
      raise exception 'this message is no longer waiting for approval' using errcode = 'AP001';
    end if;
    update public.enrollments e
    set vars = e.vars || jsonb_build_object('draft_' || v_name, v.body, 'draft_' || v_name || '_subject', v.subject,
                                            'approved', coalesce(e.vars -> 'approved', '{}') || jsonb_build_object(v_name, v.body, v_name || '_subject', v.subject)),
        wait = e.wait || '{"fired": "approval.decided"}'::jsonb,
        next_run_at = now(),
        locked_until = null -- an executor that holds the run cannot write over the decision
    where e.id = r.id;
    update public.tasks t set done_at = now()
    where t.client_id = p_client_id and t.engine_key like 'approval:' || r.id || ':%' and t.done_at is null;
    perform private.engine_history(r.id, 'approved', null, v_me, jsonb_build_object('edited', 0, 'check_id', v.id));
  end if;

  update public.outreach_checks c set approved_by = v_me, approved_at = now() where c.id = v.id;
  perform private.audit(k.agency_id, k.id, 'outreach.email_approved', 'outreach_check', v.id::text, null,
                        jsonb_build_object('lead_id', v.lead_id, 'step', v.step, 'enrollment_id', v.enrollment_id), v_me)
  from public.clients k where k.id = p_client_id;
end;
$$;
revoke execute on function public.outreach_draft_approve(bigint, bigint) from public, anon;
grant execute on function public.outreach_draft_approve(bigint, bigint) to authenticated;

-- ---------------------------------------------------------------- win-back start, once at a time (M5)

create table private.winback_starts (
  client_id bigint not null references public.clients (id) on delete cascade,
  workflow_id bigint not null,
  template_key text not null check (template_key ~ '^[a-z][a-z0-9_]{0,39}$'),
  job_id bigint not null,
  created_at timestamptz not null default now(),
  primary key (client_id, workflow_id),
  foreign key (client_id, workflow_id) references public.workflows (client_id, id) on delete cascade,
  foreign key (client_id, job_id) references public.enrollment_jobs (client_id, id) on delete cascade
);
create index winback_starts_template_idx on private.winback_starts (client_id, template_key);
create index winback_starts_job_idx on private.winback_starts (client_id, job_id);
revoke all on private.winback_starts from public, anon, authenticated, service_role;

drop function public.winback_start(bigint, text, jsonb, text[], jsonb, uuid);

-- Copies a win-back template (the caller's, from the packs: src/lib/automation/winback-start.ts) into a workflow of its own, version 1
-- published and on, and starts it for the filter's emailable contacts as one bulk start (enrollment_job_create's events, after the switch-on,
-- so the matcher takes them, EN39). Emailable: an address, the newest email marketing consent granted, no Do not disturb for email, no bounce
-- (the send gate's own checks, so nobody is enrolled only to be blocked). At most 10,000 (WF005); none starts nothing (WF008). Fix round 1
-- (M5): one start per client and template at a time, and none while the template's last win-back is still running: that one is answered.
create function public.winback_start(p_client_id bigint, p_template_key text, p_name text, p_definition jsonb, p_needs text[], p_filter jsonb,
                                     p_started_by uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids bigint[];
  v_total int;
  v_workflow bigint;
  v_version bigint;
  v_job bigint;
  v_stamp timestamptz;
begin
  if not exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is null) then
    raise exception 'client not found' using errcode = '42501';
  end if;
  perform private.require_module(p_client_id, 'campaigns'); -- PL001
  if p_started_by is not null and not exists (select 1 from private.client_ids_of(p_started_by) c where c = p_client_id) then
    raise exception 'This person does not work on this business.' using errcode = '22023';
  end if;
  if p_template_key is null or p_template_key !~ '^[a-z][a-z0-9_]{0,39}$'
     or char_length(btrim(coalesce(p_name, ''))) not between 1 and 100 or jsonb_typeof(p_definition) is distinct from 'object'
     or not jsonb_path_exists(p_definition, '$.triggers[*] ? (@.kind == "manual")')
     or coalesce(p_definition #>> '{settings,subject}', 'contact') <> 'contact'
     or p_needs is null or array_position(p_needs, null) is not null then
    raise exception 'A win-back is a workflow started from a contact.' using errcode = '22023';
  end if;

  -- one start of a client's template at a time; a second (a double submit, a retried request) waits here, then finds the first running
  perform pg_advisory_xact_lock(hashtextextended('winback_start:' || p_client_id || ':' || p_template_key, 0));
  select s.workflow_id, j.total into v_workflow, v_total
  from private.winback_starts s
  join public.workflows w on w.client_id = s.client_id and w.id = s.workflow_id
  join public.enrollment_jobs j on j.client_id = s.client_id and j.id = s.job_id
  where s.client_id = p_client_id and s.template_key = p_template_key and w.enabled and w.deleted_at is null and j.cancelled_at is null
    and (exists (select 1 from public.enrollments e where e.client_id = s.client_id and e.workflow_id = s.workflow_id and e.status in ('active', 'paused'))
         or exists (select 1 from private.automation_events a
                    where a.client_id = s.client_id and a.source = 'job:' || s.job_id and a.processed_at is null and a.error_code is null))
  order by s.created_at desc
  limit 1;
  if found then
    return jsonb_build_object('workflow_id', v_workflow, 'enrolled', v_total, 'running', true);
  end if;

  v_ids := array(
    select k.id from public.contacts_in_segment(p_client_id, p_filter) k
    where nullif(btrim(k.email), '') is not null
      and (select c.status from public.consents c
           where c.client_id = p_client_id and c.contact_id = k.id and c.channel = 'email' and c.purpose = 'marketing'
           order by c.captured_at desc, c.id desc limit 1) = 'granted'
      and not exists (select 1 from public.contact_dnd d where d.client_id = p_client_id and d.contact_id = k.id and d.channel = 'email')
      and not exists (select 1 from private.email_suppressions x where x.client_id = p_client_id and x.email_sha256 = private.email_hash(k.email))
    order by k.id);
  v_total := cardinality(v_ids);
  if v_total > 10000 then
    raise exception 'more than 10,000 contacts' using errcode = 'WF005';
  end if;
  if v_total = 0 then
    raise exception 'no contact matches' using errcode = 'WF008';
  end if;

  insert into public.workflows (client_id, name, draft, created_by) values (p_client_id, btrim(p_name), p_definition, p_started_by)
  returning id into v_workflow;
  insert into public.workflow_versions (client_id, workflow_id, version, definition, needs, published_by)
  values (p_client_id, v_workflow, 1, p_definition, p_needs, p_started_by)
  returning id into v_version;
  update public.workflows w
  set current_version_id = v_version,
      trigger_kinds = array(select distinct t ->> 'kind' from jsonb_array_elements(p_definition -> 'triggers') t order by 1),
      enabled = true,
      enabled_at = clock_timestamp()
  where w.id = v_workflow;
  -- stamped after the switch-on, never older than it (EN39)
  v_stamp := clock_timestamp();
  insert into public.enrollment_jobs (client_id, workflow_id, selection_label, total, start_at, created_by, created_at)
  values (p_client_id, v_workflow, 'Win-back', v_total, v_stamp, p_started_by, v_stamp)
  returning id into v_job;
  insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload, not_before, created_at)
  select p_client_id, 'manual', 'job:' || v_job, v_job || ':' || k.id, 'contact', k.id, k.id,
         jsonb_build_object('match', jsonb_build_object('workflow_id', v_workflow), 'actor', p_started_by, 'job_id', v_job), v_stamp, v_stamp
  from unnest(v_ids) as k (id);
  insert into private.winback_starts (client_id, workflow_id, template_key, job_id) values (p_client_id, v_workflow, p_template_key, v_job);

  perform private.audit(c.agency_id, c.id, 'winback.started', 'workflow', v_workflow::text, null,
                        jsonb_build_object('job_id', v_job, 'contacts', v_total, 'template', p_template_key), p_started_by)
  from public.clients c where c.id = p_client_id;
  return jsonb_build_object('workflow_id', v_workflow, 'enrolled', v_total);
end;
$$;
revoke execute on function public.winback_start(bigint, text, text, jsonb, text[], jsonb, uuid) from public, anon, authenticated;
grant execute on function public.winback_start(bigint, text, text, jsonb, text[], jsonb, uuid) to service_role;
