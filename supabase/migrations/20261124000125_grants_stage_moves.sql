-- Grant intelligence Phase 3 Task 33 (spec §4.7, §10.4, §13.2, §13.3, §15.3; rulings P3-12, P7; task-33-carries.md): the moves into and out of
-- strategy work, step sign-offs, and the guards on submitting and approving a strategy brief.
--  * grant_step_signoffs: a client's confirmation (objectives, budget, or evidence:<claim_id>, a missing item the client accepted with a note),
--    a grant professional's review, or an owner's or admin's waiver of it, each with who confirmed it, how, and the professional points it
--    covers. A sign-off counts for a brief only when recorded at or after that brief was built, so a rebuilt brief is confirmed again.
--  * private.grant_strategy_guard: GR034 (INELIGIBLE) and GR006 (Closed), the guards of the move into strategy_in_progress and of the submit
--    (spec §4.7: "through the same guards"). Task 47 adds the disclosure guard.
--  * Members (audited): grant_application_stage_move, grant_brief_submit, grant_signoff_add; owners and admins: grant_brief_approve. These are
--    the only functions that move an application into or out of strategy_in_progress and strategy_approval; none moves one past
--    strategy_approval (carry 4: Phase 5 owns the later stages).
--  * A sign-off and an approval each queue the application's recheck (one waits at a time), which assesses again, so readiness and the match
--    read them at once (carry 1, I22).

-- ---------------------------------------------------------------- the table

create table public.grant_step_signoffs (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  application_id bigint not null,
  step_key text not null check (step_key in ('objectives', 'budget', 'professional') or step_key ~ '^evidence:[1-9][0-9]{0,17}$'),
  kind text not null check (kind in ('client_confirmed', 'professional_reviewed', 'professional_waived')),
  person_name text not null check (char_length(btrim(person_name)) between 1 and 200),
  person_role text not null check (char_length(btrim(person_role)) between 1 and 200), -- the reviewer's credential or the client contact's title
  note text not null check (char_length(btrim(note)) between 10 and 1000),
  -- PROFESSIONAL_TRIGGERS keys (needs.ts) a review or a waiver covers
  points_acknowledged jsonb not null default '[]' check (jsonb_typeof(points_acknowledged) = 'array'),
  recorded_by uuid, -- no foreign key: the record outlives the account
  recorded_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- the professional step takes a review or a waiver; every other step a client's confirmation, which covers no point
  constraint grant_step_signoffs_step_kind_check check ((step_key = 'professional') = (kind <> 'client_confirmed')
                                                   and (kind <> 'client_confirmed' or points_acknowledged = '[]')),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, application_id) references public.grant_applications (workspace_id, id) on delete cascade
);
create index grant_step_signoffs_client_workspace_idx on public.grant_step_signoffs (client_id, workspace_id);
create index grant_step_signoffs_application_idx on public.grant_step_signoffs (workspace_id, application_id);
create trigger set_updated_at before update on public.grant_step_signoffs for each row execute function private.set_updated_at();
create trigger reject_sensitive_person_name before insert or update of person_name on public.grant_step_signoffs
  for each row execute function private.grant_reject_sensitive('person_name');
create trigger reject_sensitive_person_role before insert or update of person_role on public.grant_step_signoffs
  for each row execute function private.grant_reject_sensitive('person_role');
create trigger reject_sensitive_note before insert or update of note on public.grant_step_signoffs
  for each row execute function private.grant_reject_sensitive('note');

alter table public.grant_step_signoffs enable row level security;
revoke all on public.grant_step_signoffs from public, anon, authenticated, service_role;
grant select on public.grant_step_signoffs to authenticated, service_role;
create policy grant_step_signoffs_select on public.grant_step_signoffs for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy: grant_signoff_add (security definer) writes.

-- ---------------------------------------------------------------- the guard

-- GR034 for an INELIGIBLE customer, GR006 for a grant certainly closed now (private.grant_application_closed, GR006's own rule). No API role
-- calls it.
create function private.grant_strategy_guard(p_app public.grant_applications) returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_app.eligibility_decision = 'ineligible' then
    raise exception 'This customer is not eligible for this grant, so strategy work cannot start.' using errcode = 'GR034';
  end if;
  if private.grant_application_closed(p_app.id) then
    raise exception 'This grant is closed.' using errcode = 'GR006';
  end if;
end;
$$;
revoke execute on function private.grant_strategy_guard(public.grant_applications) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the member writers

-- Moves an application into or out of strategy work (ruling P3-12): eligibility_review or client_information_needed to strategy_in_progress;
-- strategy_approval back to strategy_in_progress (to rebuild a stale brief); strategy_in_progress back to eligibility_review. strategy_approval
-- is reached only through grant_brief_submit. Any member who reaches the workspace. 42501 for an application the caller does not reach; 22023
-- for an archived workspace, a note over 500 characters or any other move; CR020 for an ID or card number in the note; GR044 for a promise or
-- odds in it; into strategy_in_progress, GR034 and GR006 (private.grant_strategy_guard). Writes the event. Audited.
create function public.grant_application_stage_move(p_application_id bigint, p_to_stage text, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_note text := nullif(btrim(p_note), '');
  v_me uuid := (select auth.uid());
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'A note on a move is at most 500 characters.' using errcode = '22023';
  end if;
  if private.grant_sensitive_kind(v_note) is not null then
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020';
  end if;
  if private.grant_banned_words(v_note) then
    raise exception 'Remove the promise or the odds. We never promise an award or state a chance of winning.' using errcode = 'GR044';
  end if;
  if not ((v_app.stage in ('eligibility_review', 'client_information_needed', 'strategy_approval') and p_to_stage = 'strategy_in_progress')
          or (v_app.stage = 'strategy_in_progress' and p_to_stage = 'eligibility_review')) then
    raise exception 'This application cannot move from % to % here.', v_app.stage, coalesce(p_to_stage, 'no stage') using errcode = '22023';
  end if;
  if p_to_stage = 'strategy_in_progress' then
    perform private.grant_strategy_guard(v_app);
  end if;

  update public.grant_applications a set stage = p_to_stage where a.id = v_app.id;
  insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
  values (v_app.client_id, v_app.workspace_id, v_app.id, v_me, v_app.stage, p_to_stage, v_note);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_application.stage_move',
    'grant_application', v_app.id::text, jsonb_build_object('stage', v_app.stage), jsonb_build_object('stage', p_to_stage, 'note', v_note), v_me);
end;
$$;
revoke execute on function public.grant_application_stage_move(bigint, text, text) from public, anon, service_role;
grant execute on function public.grant_application_stage_move(bigint, text, text) to authenticated;

-- Submits a ready brief for approval (spec §4.7, §15.3): its application moves from strategy_in_progress to strategy_approval through the guards
-- of the move into strategy work, and the client's owners and admins (not the person acting) are told it waits, linking to the Strategy page.
-- Any member who reaches the workspace. 42501 for a brief the caller does not reach; GR035 for a stale brief; 22023 for an archived workspace,
-- another status or an application not in strategy_in_progress; GR034, GR006. Writes the event. Audited.
create function public.grant_brief_submit(p_brief_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
  v_app public.grant_applications;
  v_me uuid := (select auth.uid());
begin
  select b.* into v_brief from public.grant_strategy_briefs b
  where b.id = p_brief_id and b.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'brief not found' using errcode = '42501';
  end if;
  -- the application, then the brief, as grant_brief_request locks them
  select a.* into v_app from public.grant_applications a where a.id = v_brief.application_id for update;
  select b.* into v_brief from public.grant_strategy_briefs b where b.id = p_brief_id for update;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if v_brief.status = 'stale' then
    raise exception 'This brief is out of date. Build it again before approving it.' using errcode = 'GR035';
  end if;
  if v_brief.status <> 'ready' then
    raise exception 'Only a ready brief is submitted for approval.' using errcode = '22023';
  end if;
  if v_app.stage <> 'strategy_in_progress' then
    raise exception 'This application is not in strategy work.' using errcode = '22023';
  end if;
  perform private.grant_strategy_guard(v_app);

  update public.grant_strategy_briefs b set submitted_by = v_me, submitted_at = now() where b.id = v_brief.id;
  update public.grant_applications a set stage = 'strategy_approval' where a.id = v_app.id;
  insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
  values (v_app.client_id, v_app.workspace_id, v_app.id, v_me, 'strategy_in_progress', 'strategy_approval', 'Strategy brief submitted for approval');
  perform private.grant_notify(v_app.client_id, array(select u from unnest(private.grant_admins(v_app.client_id)) u where u is distinct from v_me),
    'The strategy brief for ' || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = v_app.opportunity_id) || ' waits for approval.',
    '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id || '/strategy', 'grant_brief_submitted:' || v_brief.id);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_brief.submit',
    'grant_strategy_brief', v_brief.id::text, null, jsonb_build_object('application_id', v_app.id, 'version', v_brief.version), v_me);
end;
$$;
revoke execute on function public.grant_brief_submit(bigint) from public, anon, service_role;
grant execute on function public.grant_brief_submit(bigint) to authenticated;

-- An owner or admin decides a submitted brief (spec §10.3, §10.4, §13.3), with a note (at most 1,000 characters). 42501 for a brief the caller
-- does not reach; GR004 for staff; GR035 unless the brief is ready; 22023 for an archived workspace, an application not at strategy_approval or
-- a recommendation other than proceed, investigate or decline; GR044 for a promise or odds in the note; GR036 for a recommendation above the
-- brief's cap, or for proceed on test data (carry 2) or when the customer is not ELIGIBLE for the grant as it is now (the latest check Eligible,
-- of the grant's current content_hash); GR040 for proceed unless the client confirmed the objectives and the budget and, when the brief lists
-- points for a grant professional, a review (or an owner's or admin's waiver) acknowledges every one, each recorded since the brief was built.
-- professional_review is recorded when such a review exists, else waived when such a waiver does, else null. An older approved brief of the
-- application is superseded. Nothing else moves: the stage stays strategy_approval. A recheck is queued, and the assessment shown cleared until
-- it runs, so the assessment reads the approved brief at once (I22). Audited.
create function public.grant_brief_approve(p_brief_id bigint, p_recommendation text, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
  v_app public.grant_applications;
  v_note text := nullif(btrim(p_note), '');
  v_review text;
  v_ranks constant text[] := array['decline', 'investigate', 'proceed'];
  v_me uuid := (select auth.uid());
begin
  select b.* into v_brief from public.grant_strategy_briefs b
  where b.id = p_brief_id and b.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'brief not found' using errcode = '42501';
  end if;
  if not private.is_client_admin(v_brief.client_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  select a.* into v_app from public.grant_applications a where a.id = v_brief.application_id for update;
  select b.* into v_brief from public.grant_strategy_briefs b where b.id = p_brief_id for update;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if v_brief.status <> 'ready' then
    raise exception 'This brief is out of date. Build it again before approving it.' using errcode = 'GR035';
  end if;
  if v_app.stage <> 'strategy_approval' then
    raise exception 'Submit the brief for approval first.' using errcode = '22023';
  end if;
  if coalesce(p_recommendation, '') not in ('proceed', 'investigate', 'decline') or char_length(v_note) > 1000 then
    raise exception 'Choose proceed, investigate or decline, with a note of at most 1,000 characters.' using errcode = '22023';
  end if;
  if private.grant_banned_words(v_note) then
    raise exception 'Remove the promise or the odds. We never promise an award or state a chance of winning.' using errcode = 'GR044';
  end if;
  if array_position(v_ranks, p_recommendation) > array_position(v_ranks, coalesce(v_brief.recommendation_cap, 'decline'))
     or (p_recommendation = 'proceed'
         and (v_brief.test_data or v_app.eligibility_decision is distinct from 'eligible'
              or not exists (select 1 from public.grant_eligibility_checks k join public.grant_opportunities o on o.id = k.opportunity_id
                             where k.id = v_app.latest_check_id and k.decision = 'eligible' and k.opportunity_hash = o.content_hash))) then
    raise exception 'This brief cannot be approved as Proceed yet. The page lists what is still open.' using errcode = 'GR036';
  end if;

  -- the sign-offs of this build of the brief (spec §13.2 steps 8 and 9)
  v_review := case
    when exists (select 1 from public.grant_step_signoffs s
                 where s.application_id = v_app.id and s.kind = 'professional_reviewed' and s.recorded_at >= v_brief.built_at
                   and s.points_acknowledged @> v_brief.professional_points) then 'recorded'
    when exists (select 1 from public.grant_step_signoffs s
                 where s.application_id = v_app.id and s.kind = 'professional_waived' and s.recorded_at >= v_brief.built_at
                   and s.points_acknowledged @> v_brief.professional_points) then 'waived' end;
  if p_recommendation = 'proceed'
     and ((select count(distinct s.step_key) from public.grant_step_signoffs s
           where s.application_id = v_app.id and s.kind = 'client_confirmed' and s.step_key in ('objectives', 'budget')
             and s.recorded_at >= v_brief.built_at) < 2
          or (jsonb_array_length(v_brief.professional_points) > 0 and v_review is null)) then
    raise exception 'Record who confirmed this, and how, before going on.' using errcode = 'GR040';
  end if;

  update public.grant_strategy_briefs b
  set status = 'approved', recommendation = p_recommendation, recommendation_note = v_note, professional_review = v_review, approved_by = v_me,
      approved_at = now()
  where b.id = v_brief.id;
  update public.grant_strategy_briefs b set status = 'superseded'
  where b.application_id = v_app.id and b.id <> v_brief.id and b.status = 'approved';
  if private.grant_recheck_enqueue(v_app.id, v_app.client_id, 'review_approved') is not null then
    update public.grant_applications a set latest_assessment_id = null where a.id = v_app.id and a.latest_assessment_id is not null;
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_brief.approve',
    'grant_strategy_brief', v_brief.id::text, null,
    jsonb_build_object('application_id', v_app.id, 'recommendation', p_recommendation, 'note', v_note, 'professional_review', v_review), v_me);
end;
$$;
revoke execute on function public.grant_brief_approve(bigint, text, text) from public, anon, service_role;
grant execute on function public.grant_brief_approve(bigint, text, text) to authenticated;

-- Records a sign-off on the application's current brief (its newest ready or approved one; spec §13.2 steps 8 and 9). p: application_id,
-- step_key, kind, person_name, person_role, note, points_acknowledged. A client's confirmation (client_confirmed) is for objectives, budget
-- or evidence:<claim_id>, a live missing-evidence claim of that brief the client accepted (ruling P3-12); the professional step takes
-- professional_reviewed or professional_waived, acknowledging points the brief lists. Any member who reaches the workspace; a waiver only an
-- owner or admin, and only acknowledging every point. 22023 for a malformed p, a step and kind that do not go together, a point the brief does
-- not list, no built brief or a claim of another brief; 42501 for an application the caller does not reach; GR040 for no person, no role, a
-- note under 10 or over 1,000 characters, a staff waiver or one that leaves a point out; GR044 for a promise or odds in the note; CR020 for an
-- ID or card number. Queues the application's recheck (one waits at a time) and clears the assessment shown until it runs, so readiness
-- counts it (carry 1). Audited. Returns its id.
create function public.grant_signoff_add(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_brief public.grant_strategy_briefs;
  v_step text := p ->> 'step_key';
  v_kind text := p ->> 'kind';
  v_points jsonb := coalesce(p -> 'points_acknowledged', '[]');
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'application_id', 'step_key', 'kind', 'person_name', 'person_role', 'note', 'points_acknowledged'))
     or jsonb_typeof(p -> 'application_id') is distinct from 'number' or jsonb_typeof(v_points) <> 'array' then
    raise exception 'A sign-off names its application, its step, its kind, who confirmed it and how.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(v_points) x where jsonb_typeof(x) <> 'string')
     or (select count(*) <> count(distinct x) from jsonb_array_elements_text(v_points) x)
     -- in parentheses: PL/pgSQL ends an IF's condition at the first THEN outside them
     or not (case when v_step = 'professional' then coalesce(v_kind in ('professional_reviewed', 'professional_waived'), false)
                  else coalesce(v_step in ('objectives', 'budget') or v_step ~ '^evidence:[1-9][0-9]{0,17}$', false)
                       and v_kind is not distinct from 'client_confirmed' and jsonb_array_length(v_points) = 0 end) then
    raise exception 'This step does not take this kind of sign-off.' using errcode = '22023';
  end if;
  select a.* into v_app from public.grant_applications a
  where a.id = (p ->> 'application_id')::bigint and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  select b.* into v_brief from public.grant_strategy_briefs b
  where b.application_id = v_app.id and b.status in ('ready', 'approved') order by b.version desc limit 1;
  if not found then
    raise exception 'Sign-offs are recorded on a built strategy brief.' using errcode = '22023';
  end if;
  if v_step like 'evidence:%' and not exists (
       select 1 from public.grant_brief_claims c
       where c.id = substr(v_step, 10)::bigint and c.brief_id = v_brief.id and c.claim_type = 'missing_evidence' and c.removed_at is null) then
    raise exception 'An accepted item is a missing-evidence statement of this application''s brief.' using errcode = '22023';
  end if;
  if not v_points <@ v_brief.professional_points then
    raise exception 'A review acknowledges only the points the brief lists.' using errcode = '22023';
  end if;
  if coalesce(char_length(btrim(p ->> 'person_name')), 0) not between 1 and 200 or coalesce(char_length(btrim(p ->> 'person_role')), 0) not between 1 and 200
     or coalesce(char_length(btrim(p ->> 'note')), 0) not between 10 and 1000 then
    raise exception 'Record who confirmed this, and how, before going on.' using errcode = 'GR040';
  end if;
  if private.grant_banned_words(p ->> 'note') then
    raise exception 'Remove the promise or the odds. We never promise an award or state a chance of winning.' using errcode = 'GR044';
  end if;
  -- spec §4.7: only an owner or admin waives the review, and only against every listed point
  if v_kind = 'professional_waived' and (not private.is_client_admin(v_app.client_id) or not v_points @> v_brief.professional_points) then
    raise exception 'Record who confirmed this, and how, before going on.' using errcode = 'GR040';
  end if;

  insert into public.grant_step_signoffs (client_id, workspace_id, application_id, step_key, kind, person_name, person_role, note, points_acknowledged,
                                          recorded_by)
  values (v_app.client_id, v_app.workspace_id, v_app.id, v_step, v_kind, btrim(p ->> 'person_name'), btrim(p ->> 'person_role'), btrim(p ->> 'note'),
          v_points, v_me)
  returning id into v_id;
  if private.grant_recheck_enqueue(v_app.id, v_app.client_id, 'review_approved') is not null then
    update public.grant_applications a set latest_assessment_id = null where a.id = v_app.id and a.latest_assessment_id is not null;
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_signoff.add',
    'grant_step_signoff', v_id::text, null,
    jsonb_build_object('application_id', v_app.id, 'brief_id', v_brief.id, 'step_key', v_step, 'kind', v_kind, 'points_acknowledged', v_points), v_me);
  return v_id;
end;
$$;
revoke execute on function public.grant_signoff_add(jsonb) from public, anon, service_role;
grant execute on function public.grant_signoff_add(jsonb) to authenticated;
