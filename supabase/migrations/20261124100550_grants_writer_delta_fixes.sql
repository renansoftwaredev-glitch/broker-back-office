-- Grant writer Phase 4 delta review fixes (delta-review.md M3; task-delta-fix-brief.md item 4): the two remaining saves of model-written
-- text and the three approvals that asked only the TypeScript twin now ask the SQL twin, private.grant_writer_input_current, as every other
-- model save and the move and the release do (ruling S3-d). Research that is not current refuses GR101 hint versions. Each function
-- re-created here carries its newest body with only that change, and keeps its security settings, search_path and grants:
--  * public.grant_review_save (from 20261124100430): before any result of the round is saved. The review_proposal job ends its round stale
--    for this refusal (review-proposal.ts), as for its own check before the call.
--  * public.grant_plan_notes_save (from 20261124100460): before notes are saved (a request ended without notes asks nothing). The
--    write_outline job then ends the request stale (write-outline.ts), as for its own check before the call.
--  * public.grant_plan_confirm (from 20261124100370), public.grant_budget_confirm (from 20261124100390) and
--    public.grant_writer_signoff_add (from 20261124100460): first, once the caller's reach is known (confirmPlan, confirmBudget and
--    recordSignoff refuse the same research in TypeScript first).
-- For a fixture input private.grant_writer_input_current answers as before: current while nothing supersedes it.

-- ---------------------------------------------------------------- the model saves

-- As 20261124100430 (its comment there holds); new: GR101 hint versions while the round's research is not current.
create or replace function public.grant_review_save(p_review_id bigint, p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_r public.grant_reviews;
  v_c public.grant_review_criteria;
  v_run bigint;
  v_w numeric;
  v_level text := p ->> 'level';
  v_score jsonb;
  v_critical int;
  v_major int;
begin
  select x.* into v_r from public.grant_reviews x where x.id = p_review_id for update;
  if not found then
    raise exception 'review not found' using errcode = 'P0002';
  end if;
  if v_r.status <> 'running' then
    raise exception 'This review round is over.' using errcode = '22023';
  end if;
  if not private.grant_writer_input_current(v_r.input_id) then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101', hint = 'versions';
  end if;
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'A result is a JSON object.' using errcode = '22023';
  end if;
  if array(select k from jsonb_object_keys(p) k order by k collate "C")
     <> array['criterionRefKey', 'findings', 'level', 'reason', 'runId', 'sectionId', 'weightPoints'] then
    raise exception 'This result is not in the expected form.' using errcode = '22023';
  end if;
  select c.* into v_c from public.grant_review_criteria c
  where c.review_id = v_r.id
    and case when jsonb_typeof(p -> 'criterionRefKey') = 'string' and jsonb_typeof(p -> 'sectionId') = 'null' then c.criterion_ref_key = p ->> 'criterionRefKey'
             when jsonb_typeof(p -> 'criterionRefKey') = 'null' and jsonb_typeof(p -> 'sectionId') = 'number' and (p ->> 'sectionId') ~ '^[1-9][0-9]{0,17}$'
               then c.section_id = (p ->> 'sectionId')::bigint
             else false end
  for update;
  if not found or v_c.level is not null then
    raise exception 'This result is not one the round waits for.' using errcode = '22023';
  end if;
  v_run := case when jsonb_typeof(p -> 'runId') = 'number' and (p ->> 'runId') ~ '^[1-9][0-9]{0,17}$' then (p ->> 'runId')::bigint end;
  if v_run is null
     or not exists (select 1 from public.grant_writing_runs w
                    where w.id = v_run and w.workspace_id = v_r.workspace_id and w.review_id = v_r.id and w.workflow = 'review' and w.outcome = 'ok'
                      and w.criterion_ref_key is not distinct from v_c.criterion_ref_key and w.section_id is not distinct from v_c.section_id)
     or exists (select 1 from public.grant_review_criteria c where c.workspace_id = v_r.workspace_id and c.run_id = v_run) then
    raise exception 'This is not an answered review run of this result, or its result is saved already.' using errcode = '22023';
  end if;
  if v_level is null or v_level not in ('meets', 'partly', 'does_not_meet', 'cannot_judge')
     or jsonb_typeof(p -> 'reason') is distinct from 'string' or char_length(btrim(p ->> 'reason')) not between 1 and 600
     or jsonb_typeof(p -> 'weightPoints') not in ('number', 'null') or jsonb_typeof(p -> 'findings') is distinct from 'array' then
    raise exception 'This result is not in the expected form.' using errcode = '22023';
  end if;
  v_w := case when jsonb_typeof(p -> 'weightPoints') = 'number' then (p ->> 'weightPoints')::numeric end;
  if v_w <= 0 or v_w > 1000000 or (v_c.section_id is not null and v_w is not null)
     or jsonb_array_length(p -> 'findings') > 30
     or exists (select 1 from jsonb_array_elements(p -> 'findings') f where not private.grant_review_finding_ok(v_r, f)) then
    raise exception 'This result is not in the expected form.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p -> 'findings') f, jsonb_array_elements_text(f -> 'evidenceRefKeys') k (key)
             where not exists (select 1 from public.grant_writer_refs x where x.input_id = v_r.input_id and x.ref_key = k.key)
               and not exists (select 1 from public.grant_budget_lines l join public.grant_budgets b on b.id = l.budget_id
                               where b.proposal_id = v_r.proposal_id and b.current and 'budget:' || l.id = k.key)) then
    raise exception 'This source is not part of the research this text was written from.' using errcode = 'GR117';
  end if;
  perform private.grant_writer_banned_refuse(array[p ->> 'reason']
                                             || array(select f ->> 'text' from jsonb_array_elements(p -> 'findings') f)
                                             || array(select f ->> 'advice' from jsonb_array_elements(p -> 'findings') f)
                                             || array(select f ->> 'suggestedText' from jsonb_array_elements(p -> 'findings') f));

  update public.grant_review_criteria c
  set weight_points = v_w, level = v_level, reason = btrim(p ->> 'reason'), run_id = v_run,
      -- fix round 1 (M10): the criterion's own share through the twin, so the half-points rule is written once
      points = case when v_w is not null and v_level <> 'cannot_judge'
                    then (private.grant_practice_score(jsonb_build_array(jsonb_build_object('weightPoints', v_w, 'level', v_level))) ->> 'points')::numeric end
  where c.id = v_c.id;
  insert into public.grant_review_findings (client_id, workspace_id, review_id, criterion_ref_key, severity, kind, section_id, sentence_ids, evidence_ref_keys,
                                            text, advice, suggested_text, origin, run_id)
  select v_r.client_id, v_r.workspace_id, v_r.id, v_c.criterion_ref_key, x.f ->> 'severity', x.f ->> 'kind', (x.f ->> 'sectionId')::bigint,
         private.grant_json_int_array(x.f -> 'sentenceIds'), private.grant_json_text_array(x.f -> 'evidenceRefKeys'), btrim(x.f ->> 'text'),
         btrim(x.f ->> 'advice'), nullif(btrim(coalesce(x.f ->> 'suggestedText', '')), ''), 'model', v_run
  from jsonb_array_elements(p -> 'findings') with ordinality x (f, n)
  order by x.n;

  if exists (select 1 from public.grant_review_criteria c where c.review_id = v_r.id and c.level is null) then
    return;
  end if;
  v_score := (select private.grant_practice_score(jsonb_agg(jsonb_build_object('weightPoints', c.weight_points, 'level', c.level)))
              from public.grant_review_criteria c where c.review_id = v_r.id and c.weight_points is not null
              having count(*) > 0);
  select count(*) filter (where f.severity = 'critical'), count(*) filter (where f.severity = 'major') into v_critical, v_major
  from public.grant_review_findings f where f.review_id = v_r.id and f.status = 'open';
  update public.grant_reviews x
  set status = 'done', done_at = now(), open_critical_major = v_critical + v_major, points = (v_score ->> 'points')::numeric,
      points_possible = (v_score ->> 'possible')::numeric, not_judged_points = (v_score ->> 'notJudged')::numeric
  where x.id = v_r.id;
  perform private.grant_notify(v_r.client_id, array[v_r.requested_by] || private.grant_admins(v_r.client_id),
    'Review round ' || v_r.round_no || ' is done: ' || v_critical || ' critical, ' || v_major || ' major findings.',
    '/clients/' || v_r.client_id || '/grants/applications/' || (select x.application_id from public.grant_proposals x where x.id = v_r.proposal_id)
      || '/writing/review',
    'grant_review:' || v_r.proposal_id);
end;
$$;
revoke execute on function public.grant_review_save(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.grant_review_save(bigint, jsonb) to service_role;

-- As 20261124100460 (its comment there holds); new: notes are saved only on current research, else GR101 hint versions.
create or replace function public.grant_plan_notes_save(p_section_id bigint, p_notes jsonb, p_run_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_s public.grant_proposal_sections;
  v_p public.grant_proposals;
  v_run public.grant_writing_runs;
  v_app jsonb;
begin
  select s.* into v_s from public.grant_proposal_sections s where s.id = p_section_id for update;
  if not found then
    raise exception 'section not found' using errcode = 'P0002';
  end if;
  select r.* into v_run from public.grant_writing_runs r
  where r.id = p_run_id and r.workspace_id = v_s.workspace_id and r.section_id = v_s.id and r.workflow = 'plan';
  if not found or (p_notes is not null and v_run.outcome <> 'ok') then
    raise exception 'This is not an answered plan run of this section.' using errcode = '22023';
  end if;
  select p.* into v_p from public.grant_proposals p where p.id = v_s.proposal_id;
  select to_jsonb(a) into v_app from public.grant_applications a where a.id = v_p.application_id;

  if p_notes is not null and (v_app ->> 'stage' is distinct from 'drafting' or v_app ->> 'prep_track' = 'outside') then
    update public.grant_proposal_sections s set notes_error = 'not_saved', notes_requested_at = null where s.id = v_s.id;
  elsif p_notes is not null then
    if not private.grant_writer_input_current(v_p.input_id) then
      raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101', hint = 'versions';
    end if;
    perform private.grant_plan_notes_check(v_p.input_id, p_notes);
    update public.grant_proposal_sections s set plan_notes = p_notes, notes_error = null, notes_requested_at = null where s.id = v_s.id;
  else
    update public.grant_proposal_sections s
    set notes_error = case when v_run.outcome = 'ok' then 'not_saved' else v_run.outcome end, notes_requested_at = null
    where s.id = v_s.id;
  end if;

  if v_s.notes_requested_at is not null then -- this call ended an open request
    perform private.grant_plan_notes_told(v_p.id, v_s.notes_requested_by);
  end if;
end;
$$;
revoke execute on function public.grant_plan_notes_save(bigint, jsonb, bigint) from public, anon, authenticated;
grant execute on function public.grant_plan_notes_save(bigint, jsonb, bigint) to service_role;

-- ---------------------------------------------------------------- the approvals

-- As 20261124100370 (its comment there holds); new: GR101 hint versions first while the proposal's research is not current.
create or replace function public.grant_plan_confirm(p_proposal_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_p public.grant_proposals := private.grant_plan_proposal(p_proposal_id);
  v_hash text;
  v_me uuid := (select auth.uid());
begin
  if not private.grant_writer_input_current(v_p.input_id) then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101', hint = 'versions';
  end if;
  if not exists (select 1 from public.grant_proposal_sections s where s.proposal_id = v_p.id and cardinality(s.source_ref_keys) > 0) then
    raise exception 'The funder''s documents we read list no application questions or criteria.' using errcode = 'GR118';
  end if;
  if exists (select 1 from jsonb_array_elements(v_p.plan_unplaced) u
             where u ->> 'note' is null
               and not exists (select 1 from public.grant_proposal_sections s where s.proposal_id = v_p.id and u ->> 'refKey' = any (s.criterion_ref_keys))) then
    raise exception 'Place each criterion not yet placed in a section, or say how the sections answer it.' using errcode = '22023';
  end if;
  perform private.grant_plan_refs_require(v_p.input_id,
    array(select k from public.grant_proposal_sections s,
            unnest(s.source_ref_keys || s.criterion_ref_keys || array_remove(array[s.limit_ref_key], null)) k
          where s.proposal_id = v_p.id));
  v_hash := private.grant_plan_hash(v_p.id);
  update public.grant_proposals p set plan_confirmed_by = v_me, plan_confirmed_at = now(), plan_hash = v_hash, plan_changed_refs = '[]' where p.id = v_p.id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_p.client_id), v_p.client_id, 'grant_plan.confirm',
    'grant_proposal', v_p.id::text, jsonb_build_object('plan_hash', v_p.plan_hash), jsonb_build_object('plan_hash', v_hash), v_me);
end;
$$;
revoke execute on function public.grant_plan_confirm(bigint) from public, anon, service_role;
grant execute on function public.grant_plan_confirm(bigint) to authenticated;

-- As 20261124100390 (its comment there holds); new: GR101 hint versions first while the budget's research is not current (grant_budget_open
-- has refused a budget on research the proposal moved off).
create or replace function public.grant_budget_confirm(p_budget_id bigint, p_unlinked_notes jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_b public.grant_budgets := private.grant_budget_open(p_budget_id);
  v_notes jsonb := coalesce(p_unlinked_notes, '[]');
  v_request bigint;
  v_floor bigint;
  v_ceiling bigint;
  v_unlinked bigint[];
  v_app bigint;
  v_title text;
  v_me uuid := (select auth.uid());
begin
  if not private.grant_writer_input_current(v_b.input_id) then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101', hint = 'versions';
  end if;
  if not exists (select 1 from public.grant_budget_lines l where l.budget_id = v_b.id) then
    raise exception 'Add a line before confirming the budget.' using errcode = '22023', hint = 'no_line';
  end if;
  if exists (select 1 from public.grant_budget_lines l where l.budget_id = v_b.id and (l.amount_cents is null or l.basis_kind = 'client_to_provide')) then
    raise exception 'Every budget line needs an amount and where the amount comes from.' using errcode = 'GR107';
  end if;
  select coalesce(sum(l.amount_cents) filter (where l.funding_source = 'request'), 0) into v_request
  from public.grant_budget_lines l where l.budget_id = v_b.id;
  select (i.packet #>> '{opportunity,awardFloorCents}')::bigint, (i.packet #>> '{opportunity,awardCeilingCents}')::bigint into v_floor, v_ceiling
  from public.grant_writer_inputs i where i.id = v_b.input_id;
  if v_request < v_floor or v_request > v_ceiling then
    raise exception 'The budget total is outside the award range the funder states.' using errcode = 'GR108';
  end if;

  v_unlinked := array(
    select l.id from public.grant_budget_lines l
    where l.budget_id = v_b.id
      and not exists (select 1 from public.grant_budget_links k
                      join public.grant_proposal_sections s on s.id = k.section_id
                      join public.grant_section_versions v on v.id = s.current_version_id
                      where k.line_id = l.id
                        and exists (select 1 from jsonb_path_query(v.body, '$.paragraphs[*].sentences[*].id') i where i = to_jsonb(k.sentence_id))));
  if jsonb_typeof(v_notes) <> 'array' or jsonb_array_length(v_notes) > 500
     or exists (select 1 from jsonb_array_elements(v_notes) e
                where case when jsonb_typeof(e) <> 'object' then true
                           else array(select k from jsonb_object_keys(e) k order by k collate "C") <> array['lineId', 'note']
                                or jsonb_typeof(e -> 'lineId') <> 'number' or jsonb_typeof(e -> 'note') <> 'string'
                                or (e ->> 'lineId') !~ '^[0-9]{1,18}$' or char_length(btrim(e ->> 'note')) not between 10 and 1000 end)
     or (select count(*) <> count(distinct e -> 'lineId') from jsonb_array_elements(v_notes) e) then
    raise exception 'These notes are not in the expected form.' using errcode = '22023', hint = 'notes';
  end if;
  if exists (select 1 from jsonb_array_elements(v_notes) e where not (e ->> 'lineId')::bigint = any (v_unlinked))
     or exists (select 1 from unnest(v_unlinked) u where not exists (select 1 from jsonb_array_elements(v_notes) e where (e ->> 'lineId')::bigint = u)) then
    raise exception 'Each line the narrative does not explain needs a note saying the budget justification explains it.' using errcode = '22023',
      hint = 'note_missing';
  end if;
  perform private.grant_writer_banned_refuse(array(select e ->> 'note' from jsonb_array_elements(v_notes) e));

  update public.grant_budgets b
  set status = 'confirmed', confirmed_by = v_me, confirmed_at = now(),
      unlinked_notes = (select coalesce(jsonb_agg(jsonb_build_object('lineId', (e ->> 'lineId')::bigint, 'note', btrim(e ->> 'note'))
                                                  order by (e ->> 'lineId')::bigint), '[]')
                        from jsonb_array_elements(v_notes) e)
  where b.id = v_b.id;

  select p.application_id, o.title into v_app, v_title
  from public.grant_proposals p join public.grant_applications a on a.id = p.application_id join public.grant_opportunities o on o.id = a.opportunity_id
  where p.id = v_b.proposal_id;
  perform private.grant_notify(v_b.client_id,
    coalesce(nullif(private.grant_workspace_audience(v_b.workspace_id), '{}'), private.grant_admins(v_b.client_id)),
    'The budget for ' || left(v_title, 200) || ' is confirmed.',
    '/clients/' || v_b.client_id || '/grants/applications/' || v_app || '/writing',
    'grant_budget_confirm:' || v_b.id);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_b.client_id), v_b.client_id, 'grant_budget.confirm', 'grant_budget',
    v_b.id::text, jsonb_build_object('status', v_b.status),
    jsonb_build_object('status', 'confirmed', 'request_cents', v_request, 'unlinked', cardinality(v_unlinked)), v_me);
end;
$$;
revoke execute on function public.grant_budget_confirm(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_budget_confirm(bigint, jsonb) to authenticated;

-- As 20261124100460 (its comment there holds); new: GR101 hint versions while the proposal's research is not current, once its reach, its
-- track and its stage are known.
create or replace function public.grant_writer_signoff_add(p_proposal_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_p public.grant_proposals;
  v_app jsonb;
  v_kind text := p ->> 'kind';
  v_covers text[];
  v_has text[];
  v_b record;
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  select x.* into v_p from public.grant_proposals x where x.id = p_proposal_id and x.workspace_id in (select private.grant_workspace_ids()) for update;
  if not found then
    raise exception 'proposal not found' using errcode = '42501';
  end if;
  select to_jsonb(a) into v_app from public.grant_applications a where a.id = v_p.application_id;
  if v_app ->> 'prep_track' = 'outside' then
    raise exception 'This application is prepared outside the platform.' using errcode = '22023', hint = 'outside';
  end if;
  if coalesce(v_app ->> 'stage', '') not in ('drafting', 'internal_review') then
    raise exception 'Sign-offs are recorded at drafting or internal review.' using errcode = '22023', hint = 'stage';
  end if;
  if not private.grant_writer_input_current(v_p.input_id) then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101', hint = 'versions';
  end if;
  if jsonb_typeof(p) is distinct from 'object'
     or array(select k from jsonb_object_keys(case jsonb_typeof(p) when 'object' then p else '{}' end) k order by k collate "C")
        <> array['covers', 'kind', 'note', 'personName', 'personRole']
     or jsonb_typeof(p -> 'kind') <> 'string' or jsonb_typeof(p -> 'personName') <> 'string' or jsonb_typeof(p -> 'personRole') <> 'string'
     or jsonb_typeof(p -> 'note') <> 'string' or jsonb_typeof(p -> 'covers') <> 'array' then
    raise exception 'This sign-off is not in the expected form.' using errcode = '22023', hint = 'form';
  end if;
  if v_kind in ('internal_review_passed', 'client_release_approved') then
    raise exception 'This sign-off is recorded by the release to the client only.' using errcode = '22023', hint = 'kind';
  end if;
  if v_kind not in ('professional_reviewed', 'professional_waived', 'hand_checks_done') then
    raise exception 'This sign-off is not in the expected form.' using errcode = '22023', hint = 'form';
  end if;
  -- FW-c: an owner or admin records a grant professional's review, as a waiver
  if v_kind in ('professional_reviewed', 'professional_waived') and not private.is_client_admin(v_p.client_id) then
    raise exception 'Only an owner or admin can do this.' using errcode = 'GR113';
  end if;
  if char_length(btrim(p ->> 'personName')) not between 1 and 200 or char_length(btrim(p ->> 'personRole')) not between 1 and 200 then
    raise exception 'Name the person and their role, in 200 characters or fewer each.' using errcode = '22023', hint = 'person';
  end if;
  if char_length(btrim(p ->> 'note')) not between 10 and 1000 then
    raise exception 'Say what was checked, in 10 to 1,000 characters.' using errcode = '22023', hint = 'note';
  end if;
  if jsonb_array_length(p -> 'covers') not between 1 and 200
     or exists (select 1 from jsonb_array_elements(p -> 'covers') e where jsonb_typeof(e) <> 'string')
     or (select count(*) <> count(distinct e) from jsonb_array_elements(p -> 'covers') e) then
    raise exception 'Choose what this sign-off covers, each once.' using errcode = '22023', hint = 'covers';
  end if;
  v_covers := array(select e #>> '{}' from jsonb_array_elements(p -> 'covers') with ordinality x (e, n) order by x.n);
  v_has := case v_kind when 'hand_checks_done' then private.grant_writer_hand_checks(v_p.id) else private.grant_writer_points(v_p.id) end;
  if not (v_covers <@ v_has) then
    raise exception 'Choose points or items this application has now. Open the page again.' using errcode = '22023', hint = 'covers';
  end if;
  if v_kind = 'professional_waived' and not (v_has <@ v_covers) then
    raise exception 'A grant professional''s review, or an owner''s or admin''s waiver of each listed point, is needed before approval.' using errcode = 'GR112';
  end if;

  select * into v_b from private.grant_writer_binding(v_p.id);
  insert into public.grant_writer_signoffs (client_id, workspace_id, proposal_id, kind, person_name, person_role, covers, versions_hash, budget_id,
                                            budget_confirmed_at, note, recorded_by)
  values (v_p.client_id, v_p.workspace_id, v_p.id, v_kind, btrim(p ->> 'personName'), btrim(p ->> 'personRole'), to_jsonb(v_covers), v_b.versions_hash,
          v_b.budget_id, v_b.budget_confirmed_at, btrim(p ->> 'note'), v_me)
  returning id into v_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_p.client_id), v_p.client_id, 'grant_writer_signoff.add', 'grant_writer_signoff',
    v_id::text, null, jsonb_build_object('proposal_id', v_p.id, 'kind', v_kind, 'covers', to_jsonb(v_covers), 'versions_hash', v_b.versions_hash,
                                         'budget_id', v_b.budget_id), v_me);
  return v_id;
end;
$$;
revoke execute on function public.grant_writer_signoff_add(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_writer_signoff_add(bigint, jsonb) to authenticated;
