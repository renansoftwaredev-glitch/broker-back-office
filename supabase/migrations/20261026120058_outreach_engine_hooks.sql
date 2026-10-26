-- Task R6b-2 (lead engine spec rev 8 "Sequences"; EN428 C3, C5, C9, C10, C11, C17): the engine hooks for outreach.
--  * private.add_business_days (H10, EN428 C9, C10): `days` business days (Monday to Friday, no holidays [A]) after an instant, at the same
--    wall-clock time in the zone, through private.local_instant (a time the clocks skip is the moment they change; one that happens twice
--    is its first occurrence). src/lib/time/business-days.ts walks the days the same way (wallClockToIso keeps the same rule).
--    Not the rule of the older private.add_business_days(date, int) (20261010003754_business_calendar.sql), which skips US federal
--    holidays for the funding and credit repair deadlines; that one is unchanged and its two-argument callers still resolve to it.
--  * public.engine_next_fire is re-created from its newest body (20261011133619_engine_waits.sql) with a business-days branch:
--    {"business_days": n}, a whole number from 1 to 250 and nothing else. Same signature; grants restated.
--  * outreach_checks keeps the checked text: `subject` and `body`, bound to `content_sha256` by a CHECK (the hash is SHA-256 of the subject,
--    a blank line and the body, as structure.ts canonicalText). The send of step 1 and an approval copy this text, never a run's own vars.
--    The columns are nullable for rows written before this migration (none outside a local database); the save requires them.
--  * public.outreach_check_save is dropped and re-created from its newest body (20261026082430_outreach_checks.sql) with p_subject and
--    p_body (19 arguments); no overload is left; grants restated.
--  * public.outreach_senders (service role): the first name and name of the people who reach Trifecta's own account, for the intro, the
--    footer and a follow-up's colleague.
--  * public.outreach_draft_revise (H5, people's: membership, then aal2): the Rules check is TypeScript, so this authorizes a person's edit
--    of a check (Trifecta's own account; the newest revision of a draft not yet approved or sent) and answers the key and context the new
--    revision is checked and saved with (src/lib/automation/outreach-draft.ts reviseOutreachDraft, through outreach_check_save).
--  * public.outreach_draft_approve (H5, people's): refuses a check that is not passed (OB024); records the approver (owners, admins and the
--    run's reviewers); approving a first email approves its lead; approving an engine step's draft drives the engine's approval with the
--    check's own text (as enrollment_approve does, with no edit).
--  * public.enrollment_approve is dropped and re-created from its newest body (20261014130224_approvals_since.sql): approving a prospecting
--    email there is refused (OB025), since an edit there would pass neither check. Rejecting stays. Grants restated.
--  * public.winback_start (H17, EN428 C17; service role): copies a win-back template into a workflow of its own, published and on, and
--    starts it for the filter's emailable contacts (an address, email marketing consent, no Do not disturb for email, no bounce), as one
--    bulk start. Needs the campaigns module (PL001).

-- ---------------------------------------------------------------- business days

create function private.add_business_days(p_from timestamptz, p_days int, p_tz text) returns timestamptz
language plpgsql stable set search_path = ''
as $$
declare
  v_local timestamp;
  v_day date;
  v_left int := p_days;
begin
  if p_from is null or p_tz is null or p_days is null or p_days < 0 or p_days > 250 then
    raise exception 'not a number of business days' using errcode = '22023';
  end if;
  if p_days = 0 then
    return p_from;
  end if;
  v_local := p_from at time zone p_tz;
  v_day := v_local::date;
  while v_left > 0 loop
    v_day := v_day + 1;
    if extract(isodow from v_day) < 6 then
      v_left := v_left - 1;
    end if;
  end loop;
  return private.local_instant(v_day + v_local::time, p_tz);
end;
$$;
revoke execute on function private.add_business_days(timestamptz, int, text) from public, anon, authenticated, service_role;

-- For the engine (service role): it has no usage on schema private, so this wrapper is a definer. No zone given (p_tz null): the client's.
-- A business-days wait is {"business_days": n}; anything else is a recurring wait's schedule (private.next_fire).
create or replace function public.engine_next_fire(p_client_id bigint, p_params jsonb, p_tz text, p_after timestamptz) returns timestamptz
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tz text;
  v_days jsonb := p_params -> 'business_days';
begin
  select coalesce(p_tz, c.timezone) into v_tz from public.clients c where c.id = p_client_id;
  if not found then
    return null;
  end if;
  if jsonb_typeof(p_params) = 'object' and p_params ? 'business_days' then
    if (select count(*) from jsonb_object_keys(p_params)) <> 1 or jsonb_typeof(v_days) <> 'number'
       or (v_days #>> '{}')::numeric % 1 <> 0 or (v_days #>> '{}')::numeric not between 1 and 250 then
      raise exception 'not a schedule' using errcode = '22023';
    end if;
    return private.add_business_days(p_after, (v_days #>> '{}')::int, v_tz);
  end if;
  return private.next_fire(p_params, v_tz, p_after);
end;
$$;
revoke execute on function public.engine_next_fire(bigint, jsonb, text, timestamptz) from public, anon, authenticated;
grant execute on function public.engine_next_fire(bigint, jsonb, text, timestamptz) to service_role;

-- ---------------------------------------------------------------- the checked text

alter table public.outreach_checks
  -- empty only in a refused draft (an unknown phrase renders as nothing; the Rules check names it)
  add column subject text check (char_length(subject) <= 200),
  add column body text check (char_length(body) <= 20000),
  add constraint outreach_checks_text_check check ((subject is null) = (body is null)),
  add constraint outreach_checks_text_hash_check
    check (subject is null or content_sha256 = encode(sha256(convert_to(subject || E'\n\n' || body, 'UTF8')), 'hex'));

drop function public.outreach_check_save(bigint, bigint, text, int, bigint, text, int, bigint, text, jsonb, text, uuid, bigint, text, jsonb, text, jsonb);

create function public.outreach_check_save(
  p_client_id bigint, p_lead_id bigint, p_kind text, p_step int, p_enrollment_id bigint, p_node_id text, p_visit_no int, p_reply_message_id bigint,
  p_content_sha256 text, p_structure jsonb, p_company_name text, p_sender_id uuid, p_previous_message_id bigint, p_rules_result text,
  p_rules_problems jsonb, p_fact_result text, p_fact_reasons jsonb, p_subject text, p_body text
) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_prev public.outreach_checks;
  v_contact bigint;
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
  select contact_id into v_contact from public.outbound_leads where client_id = p_client_id and id = p_lead_id;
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

-- ---------------------------------------------------------------- the senders' names (service role)

-- Of the people given (at most 20), those who reach Trifecta's own account and have a name: their first name (private.first_name_of) and
-- their name as the footer writes it. Never a sign-in address.
create function public.outreach_senders(p_client_id bigint, p_user_ids uuid[]) returns table (user_id uuid, first_name text, name text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_own_account(p_client_id);
  if p_user_ids is null or cardinality(p_user_ids) > 20 then
    raise exception 'at most 20 people' using errcode = '22023';
  end if;
  return query
  select u.id, private.first_name_of(u.id), left(btrim(u.raw_user_meta_data ->> 'full_name'), 100)
  from auth.users u
  where u.id = any (p_user_ids)
    and exists (select 1 from private.client_ids_of(u.id) c where c = p_client_id)
    and private.first_name_of(u.id) is not null
  order by u.id;
end;
$$;
revoke execute on function public.outreach_senders(bigint, uuid[]) from public, anon, authenticated;
grant execute on function public.outreach_senders(bigint, uuid[]) to service_role;

-- ---------------------------------------------------------------- revise and approve (people's)

-- A person's edit of a draft (the structured editor, R6b-4): who may edit, and which revision. The edit itself is checked in TypeScript and
-- saved through outreach_check_save as the key's next revision; this answers that key and the context it was checked with.
create function public.outreach_draft_revise(p_client_id bigint, p_check_id bigint, p_structure jsonb) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v public.outreach_checks;
begin
  perform private.require_client_access(p_client_id); -- membership, then aal2
  perform private.require_own_account(p_client_id);
  if jsonb_typeof(p_structure) is distinct from 'object' or octet_length(p_structure::text) > 20000 then
    raise exception 'A draft is a subject and its sentences.' using errcode = '22023';
  end if;
  select * into v from public.outreach_checks c where c.client_id = p_client_id and c.id = p_check_id and c.kind = 'draft';
  if not found then
    raise exception 'check not found' using errcode = '42501';
  end if;
  if v.approved_at is not null or v.sent_by is not null then
    raise exception 'This email was approved already.' using errcode = '55000';
  end if;
  if v.superseded_by is not null then
    raise exception 'This version was changed since. Reload to see the newest.' using errcode = '55000';
  end if;
  return jsonb_build_object('lead_id', v.lead_id, 'step', v.step, 'enrollment_id', v.enrollment_id, 'node_id', v.node_id, 'visit_no', v.visit_no,
                            'sender_id', v.sender_id, 'previous_message_id', v.previous_message_id);
end;
$$;
revoke execute on function public.outreach_draft_revise(bigint, bigint, jsonb) from public, anon;
grant execute on function public.outreach_draft_revise(bigint, bigint, jsonb) to authenticated;

-- Approves a passed check (its newest revision, both checks passed, its text kept): owners, admins and the people its run names as
-- reviewers. A first email approves its lead with it ("approved with the lead in Leads"); an engine step's draft is the decision of the
-- approval its run waits at, with the check's own text as the draft and the approved text, so the send step sends exactly what was checked.
create function public.outreach_draft_approve(p_client_id bigint, p_check_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.outreach_checks;
  v_lead public.outbound_leads;
  r public.enrollments;
  v_me uuid := (select auth.uid());
  v_name text;
  v_node jsonb;
begin
  perform private.require_client_access(p_client_id); -- membership, then aal2
  perform private.require_own_account(p_client_id);
  select * into v from public.outreach_checks c where c.client_id = p_client_id and c.id = p_check_id and c.kind = 'draft' for update;
  if not found then
    raise exception 'check not found' using errcode = '42501';
  end if;
  select * into v_lead from public.outbound_leads l where l.client_id = p_client_id and l.id = v.lead_id for update;
  if not (private.is_client_admin(p_client_id)
          or v_me = any (coalesce((select o.reviewers from public.outbound_runs o where o.client_id = p_client_id and o.id = v_lead.run_id), '{}'))) then
    raise exception 'Only owners, admins and the run''s reviewers approve its emails.' using errcode = 'CR007';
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
    select * into r from public.enrollments e where e.client_id = p_client_id and e.id = v.enrollment_id for update;
    select jsonb_path_query_first(ver.definition, '$.** ? (@.id == $id && @.kind == "ai_draft" && @.params.mode == "outreach")',
                                  jsonb_build_object('id', v.node_id)) #>> '{params,name}'
      into v_name
    from public.workflow_versions ver where ver.id = r.version_id;
    v_node := private.approval_node(r.version_id, r.node_id);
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

-- ---------------------------------------------------------------- the generic approval (re-created from 20261014130224_approvals_since.sql)

drop function public.enrollment_approve(bigint, text, timestamptz, boolean, jsonb);

create function public.enrollment_approve(p_enrollment_id bigint, p_node_id text, p_since timestamptz, p_approve boolean, p_edits jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  r public.enrollments;
  v_node jsonb;
  v_edits jsonb := coalesce(p_edits, '{}');
  v_key text;
  v_value jsonb;
  v_text text;
  v_approved jsonb := '{}';
  v_vars jsonb := '{}';
  v_edited int;
begin
  select e.client_id into v_client_id from public.enrollments e where e.id = p_enrollment_id;
  perform private.require_client_access(v_client_id); -- null (no such run) is refused like a client out of reach
  select * into r from public.enrollments e where e.id = p_enrollment_id and e.client_id = v_client_id for update;
  v_node := private.approval_node(r.version_id, p_node_id);
  if v_node is null or not private.approval_waiting(r, p_node_id) or (r.wait ->> 'since')::timestamptz is distinct from p_since then
    raise exception 'this message is no longer waiting for approval' using errcode = 'AP001';
  end if;
  -- Task R6b-2 (EN428 C5): a prospecting email is approved through outreach_draft_approve, which needs both checks passed and sends the
  -- checked text; an approval here, edited or not, would skip them. Rejecting it here stays.
  if p_approve and exists (select 1 from public.workflow_versions ver
                           cross join lateral jsonb_path_query(ver.definition, '$.** ? (@.kind == "ai_draft" && @.params.mode == "outreach").params.name') n
                           cross join lateral jsonb_array_elements_text(v_node -> 'reviews') k
                           where ver.id = r.version_id and k in (n #>> '{}', (n #>> '{}') || '_subject')) then
    raise exception 'approve this prospecting email where both checks show' using errcode = 'OB025';
  end if;
  if v_node -> 'approver' ? 'user_id' then
    if v_node #>> '{approver,user_id}' is distinct from (select auth.uid())::text then
      raise exception 'only the person this step names can decide it' using errcode = 'AP002';
    end if;
  else
    perform private.require_client_admin(v_client_id);
  end if;

  if jsonb_typeof(v_edits) <> 'object' then
    raise exception 'only the drafts this step reviews can be edited' using errcode = 'AP003';
  end if;
  for v_key, v_value in select x.key, x.value from jsonb_each(v_edits) x loop
    if not (v_node -> 'reviews') ? v_key then
      raise exception 'only the drafts this step reviews can be edited' using errcode = 'AP003';
    end if;
    if jsonb_typeof(v_value) <> 'string' or btrim(v_value #>> '{}') = '' or char_length(v_value #>> '{}') > 1600
       or (v_value #>> '{}') ~ '[\x01-\x09\x0b-\x1f\x7f]' then
      raise exception 'an edit must be 1 to 1,600 characters with no control characters' using errcode = 'AP004';
    end if;
  end loop;
  -- the drafts whose text the person changed (the page sends every draft it shows)
  select count(*) into v_edited from jsonb_each_text(v_edits) x where x.value is distinct from r.vars ->> ('draft_' || x.key);

  if p_approve then
    for v_key in select jsonb_array_elements_text(v_node -> 'reviews') loop
      v_text := coalesce(v_edits ->> v_key, r.vars ->> ('draft_' || v_key));
      if v_text is not null then
        v_vars := v_vars || jsonb_build_object('draft_' || v_key, v_text);
        v_approved := v_approved || jsonb_build_object(v_key, v_text);
      end if;
    end loop;
    v_vars := v_vars || jsonb_build_object('approved', coalesce(r.vars -> 'approved', '{}') || v_approved);
  end if;

  update public.enrollments e
  set vars = e.vars || v_vars,
      wait = e.wait || case when p_approve then '{"fired": "approval.decided"}'::jsonb else '{"stop": "REJECTED"}'::jsonb end,
      next_run_at = now(),
      locked_until = null -- an executor that holds the run cannot write over the decision
  where e.id = r.id;
  update public.tasks t set done_at = now()
  where t.client_id = v_client_id and t.engine_key like 'approval:' || r.id || ':%' and t.done_at is null;

  perform private.engine_history(r.id, case when p_approve then 'approved' else 'rejected' end, null, (select auth.uid()),
                                 jsonb_build_object('edited', v_edited));
  perform private.audit(c.agency_id, c.id, case when p_approve then 'runs.approved' else 'runs.rejected' end, 'enrollment', r.id::text, null,
                        jsonb_build_object('node_id', p_node_id, 'edited', v_edited), (select auth.uid()))
  from public.clients c where c.id = v_client_id;
end;
$$;
revoke execute on function public.enrollment_approve(bigint, text, timestamptz, boolean, jsonb) from public, anon;
grant execute on function public.enrollment_approve(bigint, text, timestamptz, boolean, jsonb) to authenticated;

-- ---------------------------------------------------------------- win-back start (service role)

-- Copies a win-back template (the caller's, from the packs: src/lib/automation/winback-start.ts) into a workflow of its own, version 1
-- published and on, and starts it for the filter's emailable contacts as one bulk start (enrollment_job_create's events, after the switch-on,
-- so the matcher takes them, EN39). Emailable: an address, the newest email marketing consent granted, no Do not disturb for email, no bounce
-- (the send gate's own checks, so nobody is enrolled only to be blocked). At most 10,000 (WF005); none starts nothing (WF008).
create function public.winback_start(p_client_id bigint, p_name text, p_definition jsonb, p_needs text[], p_filter jsonb, p_started_by uuid)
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
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 100 or jsonb_typeof(p_definition) is distinct from 'object'
     or not jsonb_path_exists(p_definition, '$.triggers[*] ? (@.kind == "manual")')
     or coalesce(p_definition #>> '{settings,subject}', 'contact') <> 'contact'
     or p_needs is null or array_position(p_needs, null) is not null then
    raise exception 'A win-back is a workflow started from a contact.' using errcode = '22023';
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

  perform private.audit(c.agency_id, c.id, 'winback.started', 'workflow', v_workflow::text, null,
                        jsonb_build_object('job_id', v_job, 'contacts', v_total), p_started_by)
  from public.clients c where c.id = p_client_id;
  return jsonb_build_object('workflow_id', v_workflow, 'enrolled', v_total);
end;
$$;
revoke execute on function public.winback_start(bigint, text, jsonb, text[], jsonb, uuid) from public, anon, authenticated;
grant execute on function public.winback_start(bigint, text, jsonb, text[], jsonb, uuid) to service_role;
