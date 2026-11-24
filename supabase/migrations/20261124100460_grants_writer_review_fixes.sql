-- Grant writer Phase 4 review fix wave (the whole-branch and security reviews; rulings FW-a, FW-c, FW-e). Every re-created function
-- carries its full body and its grants, changed only where a ruling says:
--  * FW-a (WB-I1): private.grant_writer_ready_check (from 20261124100450) counts a section over its limit against the section's limit now,
--    from the version's own counts, never the over_limit it stored when it was saved (a limit applied after the text exists).
--  * FW-c (S-M2): public.grant_writer_signoff_add (from 20261124100450): professional_reviewed is an owner's or admin's (GR113), who
--    records that the named grant professional reviewed the points; staff keep hand_checks_done.
--  * FW-e M3: sign-offs and review rounds also bind the plan: grant_writer_signoffs.plan_hash and grant_reviews.plan_hash, set on insert from
--    the proposal's confirmed plan hash (private.grant_writer_plan_bound, whoever writes the row); private.grant_writer_binding (from
--    20261124100450, dropped and made again: one more out column) returns it, private.grant_writer_signoffs_counting (from 20261124100450)
--    counts a sign-off only on the same plan, and private.grant_writer_release_check (from 20261124100450) refuses GR109 for a round on
--    another plan.
--  * FW-e M5: public.grant_writer_grant_closed (new, a member's read): private.grant_application_closed for a proposal the caller reaches,
--    which the compliance pass turns into the critical code finding deadline_passed.
--  * FW-e M6: private.grant_writer_release_check: an open critical finding of the code pass is the release action's (it runs the pass again
--    and refuses one it still raises and no owner or admin rejected, ruling T17-a), so SQL's GR110 counts the reviewer's only.
--  * FW-e M8: public.grant_plan_notes_save (from 20261124100330) saves no notes off drafting or outside the platform: the request ends with
--    notes_error not_saved and the person who asked is told, as for any request that ends without notes.
--  * FW-e S-Low L1: the service role loses EXECUTE on the five member writers grant_writing_start, grant_plan_build, grant_plan_save,
--    grant_plan_confirm and grant_plan_notes_request (authenticated keeps it).
--  * FW-e S-Low L6: public.grant_writing_stage_move (from 20261124100450) takes the bidi controls out of the account's name before the
--    release's two sign-offs record it (U+202A to U+202E, U+2066 to U+2069, U+200E, U+200F, U+061C: src/lib/bidi.ts's set).

-- ---------------------------------------------------------------- FW-e M3: the plan a sign-off or a round is given on

alter table public.grant_writer_signoffs add column plan_hash text check (plan_hash ~ '^[0-9a-f]{64}$');
alter table public.grant_reviews add column plan_hash text check (plan_hash ~ '^[0-9a-f]{64}$');
update public.grant_writer_signoffs s set plan_hash = p.plan_hash from public.grant_proposals p where p.id = s.proposal_id;
update public.grant_reviews r set plan_hash = p.plan_hash from public.grant_proposals p where p.id = r.proposal_id;

-- The proposal's confirmed plan hash (null while the plan is not confirmed), on every new sign-off and round, whoever writes it.
create function private.grant_writer_plan_bound() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.plan_hash := (select p.plan_hash from public.grant_proposals p where p.id = new.proposal_id);
  return new;
end;
$$;
revoke execute on function private.grant_writer_plan_bound() from public, anon, authenticated, service_role;
create trigger grant_writer_plan_bound before insert on public.grant_writer_signoffs
  for each row execute function private.grant_writer_plan_bound();
create trigger grant_writer_plan_bound before insert on public.grant_reviews
  for each row execute function private.grant_writer_plan_bound();

-- The proposal's current versions' hash, its current budget and that budget's confirmation, and (FW-e M3) its confirmed plan's hash: what a
-- sign-off is bound to.
drop function private.grant_writer_binding(bigint);
create function private.grant_writer_binding(p_proposal_id bigint, out versions_hash text, out budget_id bigint, out budget_confirmed_at timestamptz,
                                             out plan_hash text)
language sql stable set search_path = ''
as $$
  select private.grant_versions_hash(private.grant_proposal_versions(p_proposal_id)), b.id, b.confirmed_at,
         (select p.plan_hash from public.grant_proposals p where p.id = p_proposal_id)
  from (select 1) one left join public.grant_budgets b on b.proposal_id = p_proposal_id and b.current
$$;

-- The proposal's sign-offs that count: given on the current versions, the current budget's current confirmation and (FW-e M3) the plan as
-- confirmed now.
create or replace function private.grant_writer_signoffs_counting(p_proposal_id bigint) returns setof public.grant_writer_signoffs
language sql stable set search_path = ''
as $$
  select s.* from public.grant_writer_signoffs s, private.grant_writer_binding(p_proposal_id) b
  where s.proposal_id = p_proposal_id and s.versions_hash = b.versions_hash and s.budget_id is not distinct from b.budget_id
    and s.budget_confirmed_at is not distinct from b.budget_confirmed_at and s.plan_hash is not distinct from b.plan_hash
$$;

revoke execute on function private.grant_writer_binding(bigint), private.grant_writer_signoffs_counting(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- FW-c: recording a sign-off

-- Records a sign-off of the proposal's current text and budget: p is exactly {kind, personName, personRole, covers, note}. kind is
-- professional_reviewed (an owner or admin only, GR113, recording that the named grant professional reviewed the points it covers; ruling
-- FW-c), professional_waived (an owner or admin only, GR113, acknowledging every point, GR112) or hand_checks_done (the "Check by hand"
-- items ticked); covers names points or hand checks the proposal has now. A one-person agency's owner records each with a note, and the
-- row says who recorded it (spec §16.2). Returns its id. 42501 for a proposal the caller does not reach; 22023 with hint outside (prepared
-- outside the platform), stage (not at drafting or internal review), form, kind (internal_review_passed and client_release_approved: the
-- release's only), person, note (10 to 1,000 characters), covers; CR020 for a sensitive number. Audited.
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

-- ---------------------------------------------------------------- the guards

-- drafting -> internal_review (spec §16.1), and again at the release: the plan confirmed (GR103); the research current, every section's
-- current version on it (T12-d) and the budget on it (T14-b) (GR101, hints input, sections, budget); every required section with text
-- (GR105 hint missing), no flag (GR105 hint flags), no gap (GR106), no section over its limit (GR104; FW-a: counted against the section's
-- limit now); a confirmed budget where the proposal has one or the funder states budget rules (GR107 hints no_budget, not_confirmed), each
-- line explained by a sentence of its section's current text or by its note (T14-b; GR107 hint links). A list is in the detail: section
-- ids, or line ids, comma-separated.
create or replace function private.grant_writer_ready_check(p_p public.grant_proposals) returns void
language plpgsql set search_path = ''
as $$
declare
  v_ids bigint[];
  v_b public.grant_budgets;
  v_packet jsonb;
begin
  if p_p.plan_confirmed_at is null then
    raise exception 'Confirm the application plan before writing sections.' using errcode = 'GR103';
  end if;
  select i.packet into v_packet from public.grant_writer_inputs i where i.id = p_p.input_id and i.superseded_at is null;
  if not found then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101', hint = 'input';
  end if;
  v_ids := array(select s.id from public.grant_proposal_sections s join public.grant_section_versions v on v.id = s.current_version_id
                 where s.proposal_id = p_p.id and v.input_id <> p_p.input_id order by s.position, s.id);
  if cardinality(v_ids) > 0 then
    raise exception 'The research changed since this text was written. Take the new research before going on.'
      using errcode = 'GR101', hint = 'sections', detail = array_to_string(v_ids, ',');
  end if;
  v_ids := array(select s.id from public.grant_proposal_sections s left join public.grant_section_versions v on v.id = s.current_version_id
                 where s.proposal_id = p_p.id and s.required and coalesce(jsonb_array_length(v.body -> 'paragraphs'), 0) = 0 order by s.position, s.id);
  if cardinality(v_ids) > 0 then
    raise exception 'Some sentences are not linked to a verified source, or a required section has no text. Fix them before going on.'
      using errcode = 'GR105', hint = 'missing', detail = array_to_string(v_ids, ',');
  end if;
  v_ids := array(select s.id from public.grant_proposal_sections s join public.grant_section_versions v on v.id = s.current_version_id
                 where s.proposal_id = p_p.id and jsonb_array_length(v.flags) > 0 order by s.position, s.id);
  if cardinality(v_ids) > 0 then
    raise exception 'Some sentences are not linked to a verified source, or a required section has no text. Fix them before going on.'
      using errcode = 'GR105', hint = 'flags', detail = array_to_string(v_ids, ',');
  end if;
  v_ids := array(select s.id from public.grant_proposal_sections s join public.grant_section_versions v on v.id = s.current_version_id
                 where s.proposal_id = p_p.id and jsonb_path_exists(v.body, '$.paragraphs[*].sentences[*] ? (@.kind == "gap")') order by s.position, s.id);
  if cardinality(v_ids) > 0 then
    raise exception 'Some text still says information is needed. Fill it in or remove it before going on.'
      using errcode = 'GR106', detail = array_to_string(v_ids, ',');
  end if;
  -- FW-a: the section's limit now (a page limit is measured at export), never the over_limit the version stored when it was saved
  v_ids := array(select s.id from public.grant_proposal_sections s join public.grant_section_versions v on v.id = s.current_version_id
                 where s.proposal_id = p_p.id
                   and case s.limit_kind when 'words' then v.word_count > s.limit_value when 'characters' then v.char_count > s.limit_value else false end
                 order by s.position, s.id);
  if cardinality(v_ids) > 0 then
    raise exception 'A section is over the funder''s limit. Shorten it before going on.' using errcode = 'GR104', detail = array_to_string(v_ids, ',');
  end if;

  select b.* into v_b from public.grant_budgets b where b.proposal_id = p_p.id and b.current;
  if not found then
    if jsonb_array_length(coalesce(v_packet #> '{packet,requirements,budgetRules}', '[]')) > 0 then
      raise exception 'Every budget line needs an amount and where the amount comes from.' using errcode = 'GR107', hint = 'no_budget';
    end if;
    return;
  end if;
  if v_b.input_id <> p_p.input_id then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101', hint = 'budget';
  end if;
  if v_b.status <> 'confirmed' then
    raise exception 'Every budget line needs an amount and where the amount comes from.' using errcode = 'GR107', hint = 'not_confirmed';
  end if;
  -- as grant_budget_confirm reads it: a line explained by a sentence of its section's current text, or noted
  v_ids := array(
    select l.id from public.grant_budget_lines l
    where l.budget_id = v_b.id
      and not exists (select 1 from public.grant_budget_links k
                      join public.grant_proposal_sections s on s.id = k.section_id
                      join public.grant_section_versions v on v.id = s.current_version_id
                      where k.line_id = l.id
                        and exists (select 1 from jsonb_path_query(v.body, '$.paragraphs[*].sentences[*].id') i where i = to_jsonb(k.sentence_id)))
      and not exists (select 1 from jsonb_array_elements(v_b.unlinked_notes) e where (e ->> 'lineId')::bigint = l.id)
    order by l.position, l.id);
  if cardinality(v_ids) > 0 then
    raise exception 'A budget line is no longer explained by the text. Link it again or note it, then confirm the budget again.'
      using errcode = 'GR107', hint = 'links', detail = array_to_string(v_ids, ',');
  end if;
end;
$$;

-- internal_review -> client_review (spec §16.1), but the stored package (the move's): live data (GR102, first, whatever else holds);
-- everything grant_writer_ready_check asks; the funder's AI rule still allows every AI-derived current version and every AI-derived line of
-- the current budget (GR114, the gate asked again, T10-c, fix round 1 T23-b; detail section:<id> and line:<id>; a rule not recorded keeps
-- the gate's own GR046, M4); the rule and its disclosure wording are the ones the research froze (GR101 hint ai_rule, fix round 1 T23-c:
-- the client's list prints them); the newest review round finished over the current versions and (FW-e M3) the plan as confirmed now
-- (GR109); no open critical finding of the reviewer's in it (GR110 hint critical; FW-e M6: an open critical finding of the code pass is the
-- release action's, which runs the pass again, T17-a) and every human_judgement finding resolved (GR110 hint human_judgement); every point
-- covered by a counting professional_reviewed or professional_waived (GR112, detail the points); every "Check by hand" item by a counting
-- hand_checks_done (GR119, detail the items).
create or replace function private.grant_writer_release_check(p_p public.grant_proposals) returns void
language plpgsql set search_path = ''
as $$
declare
  v_r public.grant_reviews;
  v_text text[];
  v_now record;
  v_missing text[];
begin
  if p_p.data_origin <> 'live'
     or exists (select 1 from public.grant_writer_inputs i where i.id = p_p.input_id and i.data_origin <> 'live')
     or exists (select 1 from public.grant_applications a join public.grant_opportunities o on o.id = a.opportunity_id
                where a.id = p_p.application_id and o.data_origin <> 'live') then
    raise exception 'Test data cannot be released to the client or exported as a client package.' using errcode = 'GR102';
  end if;
  perform private.grant_writer_ready_check(p_p);

  v_text := array(select 'section:' || s.id from public.grant_proposal_sections s join public.grant_section_versions v on v.id = s.current_version_id
                  where s.proposal_id = p_p.id and v.ai_derived order by s.position, s.id)
         || array(select 'line:' || l.id from public.grant_budget_lines l join public.grant_budgets b on b.id = l.budget_id
                  where b.proposal_id = p_p.id and b.current and l.ai_derived order by l.position, l.id);
  if cardinality(v_text) > 0 then
    begin
      perform private.grant_ai_drafting_require(p_p.application_id);
    exception
      when sqlstate 'GR043' then
        raise exception 'This funder''s rule does not allow AI-written text. Rewrite the marked sections by hand.'
          using errcode = 'GR114', detail = array_to_string(v_text, ',');
      when sqlstate 'GR046' then
        raise exception 'This funder''s rule on AI-written text has not been recorded. Find it in the funder''s documents and record it before drafting sections.'
          using errcode = 'GR046', detail = array_to_string(v_text, ',');
    end;
  end if;
  select s.rule, (select r.disclosure_text from public.grant_ai_use_rules r where r.id = s.rule_id) as disclosure into v_now
  from public.grant_ai_drafting_scope(p_p.application_id) s;
  if exists (select 1 from public.grant_writer_inputs i where i.id = p_p.input_id
             and (i.packet #>> '{packet,aiUse,rule}' is distinct from v_now.rule or i.packet #>> '{packet,aiUse,disclosureText}' is distinct from v_now.disclosure)) then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101', hint = 'ai_rule';
  end if;

  select r.* into v_r from public.grant_reviews r where r.proposal_id = p_p.id order by r.round_no desc limit 1;
  if not found or v_r.status <> 'done' or v_r.versions_hash <> private.grant_versions_hash(private.grant_proposal_versions(p_p.id))
     or v_r.plan_hash is distinct from p_p.plan_hash then
    raise exception 'Run the internal review on the current text before this step.' using errcode = 'GR109';
  end if;
  if exists (select 1 from public.grant_review_findings f where f.review_id = v_r.id and f.severity = 'critical' and f.status = 'open' and f.origin <> 'code') then
    raise exception 'Resolve every critical review finding before this step.' using errcode = 'GR110', hint = 'critical';
  end if;
  if exists (select 1 from public.grant_review_findings f where f.review_id = v_r.id and f.severity = 'human_judgement' and f.status = 'open') then
    raise exception 'Note every finding that needs a person''s judgement before this step.' using errcode = 'GR110', hint = 'human_judgement';
  end if;

  v_missing := array(select k from unnest(private.grant_writer_points(p_p.id)) with ordinality x (k, n)
                     where not exists (select 1 from private.grant_writer_signoffs_counting(p_p.id) s
                                       where s.kind in ('professional_reviewed', 'professional_waived') and s.covers ? x.k)
                     order by x.n);
  if cardinality(v_missing) > 0 then
    raise exception 'A grant professional''s review, or an owner''s or admin''s waiver of each listed point, is needed before approval.'
      using errcode = 'GR112', detail = array_to_string(v_missing, ',');
  end if;
  v_missing := array(select k from unnest(private.grant_writer_hand_checks(p_p.id)) with ordinality x (k, n)
                     where not exists (select 1 from private.grant_writer_signoffs_counting(p_p.id) s where s.kind = 'hand_checks_done' and s.covers ? x.k)
                     order by x.n);
  if cardinality(v_missing) > 0 then
    raise exception 'Tick each item that must be checked by hand before approval.' using errcode = 'GR119', detail = array_to_string(v_missing, ',');
  end if;
end;
$$;

revoke execute on function private.grant_writer_ready_check(public.grant_proposals), private.grant_writer_release_check(public.grant_proposals)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the stage move (FW-e S-Low L6)

-- Moves an application between Phase 4's stages (spec §16.1, C-1): to internal_review from drafting (anyone who reaches the workspace;
-- grant_writer_ready_check; the owners and admins told a release waits), to client_review from internal_review ("Release to the client":
-- an owner or admin, GR113; grant_writer_release_check, then a stored client package of exactly the current versions, budget and counting
-- sign-offs, GR111; internal_review_passed and client_release_approved recorded; the workspace's staff told), and back to drafting from
-- internal_review or client_review (the client's "changes needed", R-a; the workspace's staff told why; the sign-offs stay recorded and
-- stop counting once the text changes). A note of 10 to 500 characters is needed to release and to go back, and optional to internal
-- review. prep_track is read through to_jsonb and never written (R-b). 42501 for an application the caller does not reach; 22023 with hint
-- outside, target (anything but drafting, internal_review or client_review: ready_to_submit and later are Phase 5's), not_writing (an
-- application at no stage of Phase 4's), stage (no such move from its stage), no_proposal, note, note_long, note_sensitive; then the codes
-- of the guards. Audited (grant_writing.release for the release, grant_writing.stage_move for the rest).
-- Fix round 1 (ruling T23-a): the release names the package it just made (p_export_id), and the move takes only that one: a client package
-- of this proposal, stored, not taken by a release yet (GR111 hint package_used), the newest such package not yet taken (hint
-- package_other, also for none named), made by the caller within the last 15 minutes (hint package_old), and of the current text (GR111),
-- then marks it consumed. So a package left over from a refused move is never released later around releaseToClient's own checks.
-- FW-e S-Low L6: the name the release's sign-offs record has the bidi controls taken out first (releaseName's twin).
create or replace function public.grant_writing_stage_move(p_application_id bigint, p_to_stage text, p_note text, p_export_id bigint default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_p public.grant_proposals;
  v_note text := nullif(btrim(p_note), '');
  v_title text;
  v_writing text;
  v_export bigint;
  v_e public.grant_exports;
  v_b record;
  v_name text;
  v_role text;
  v_ids bigint[];
  v_me uuid := (select auth.uid());
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if to_jsonb(v_app) ->> 'prep_track' = 'outside' then
    raise exception 'This application is prepared outside the platform.' using errcode = '22023', hint = 'outside';
  end if;
  if p_to_stage is null or p_to_stage not in ('drafting', 'internal_review', 'client_review') then
    raise exception 'Writing moves only to drafting, internal review or client review.' using errcode = '22023', hint = 'target';
  end if;
  if v_app.stage not in ('drafting', 'internal_review', 'client_review') then
    raise exception 'This application is not at a writing stage.' using errcode = '22023', hint = 'not_writing';
  end if;
  if not ((v_app.stage = 'drafting' and p_to_stage = 'internal_review') or (v_app.stage = 'internal_review' and p_to_stage = 'client_review')
          or (v_app.stage in ('internal_review', 'client_review') and p_to_stage = 'drafting')) then
    raise exception 'This move is not allowed from the application''s stage.' using errcode = '22023', hint = 'stage';
  end if;
  select p.* into v_p from public.grant_proposals p where p.application_id = v_app.id for update;
  if not found then
    raise exception 'Start the writing for this application first.' using errcode = '22023', hint = 'no_proposal';
  end if;
  if v_note is null and p_to_stage <> 'internal_review' or char_length(v_note) < 10 then
    raise exception 'Say why, in 10 to 500 characters.' using errcode = '22023', hint = 'note';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'Use 500 characters or fewer for the note.' using errcode = '22023', hint = 'note_long';
  end if;
  if private.grant_sensitive_kind(v_note) is not null then
    raise exception 'Take the ID, card or tax number out of the note.' using errcode = '22023', hint = 'note_sensitive';
  end if;

  if p_to_stage = 'client_review' then
    if not private.is_client_admin(v_p.client_id) then
      raise exception 'Only an owner or admin can do this.' using errcode = 'GR113';
    end if;
    perform private.grant_writer_release_check(v_p);
    select e.* into v_e from public.grant_exports e
    where e.id = p_export_id and e.proposal_id = v_p.id and e.purpose = 'client_package' and e.grant_document_id is not null
    for update;
    if found and v_e.consumed_at is not null then
      raise exception 'This client package was released already.' using errcode = 'GR111', hint = 'package_used';
    end if;
    if not found or exists (select 1 from public.grant_exports x where x.proposal_id = v_p.id and x.purpose = 'client_package' and x.consumed_at is null
                                                                    and x.id > v_e.id) then
      raise exception 'This is not the client package this release made.' using errcode = 'GR111', hint = 'package_other';
    end if;
    if v_e.created_by is distinct from v_me or v_e.created_at < now() - interval '15 minutes' then
      raise exception 'This client package was made more than 15 minutes ago, or by someone else.' using errcode = 'GR111', hint = 'package_old';
    end if;
    if not private.grant_writer_package_current(v_p, v_e.manifest) then
      raise exception 'Build the client package from the current text, and let it pass every check, before releasing it to the client.' using errcode = 'GR111';
    end if;
    v_export := v_e.id;
    update public.grant_exports e set consumed_at = now() where e.id = v_e.id;
  elsif p_to_stage = 'internal_review' then
    perform private.grant_writer_ready_check(v_p);
  end if;

  update public.grant_applications a set stage = p_to_stage where a.id = v_app.id;
  insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
  values (v_app.client_id, v_app.workspace_id, v_app.id, v_me, v_app.stage, p_to_stage, v_note);
  select o.title into v_title from public.grant_opportunities o where o.id = v_app.opportunity_id;
  v_writing := '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id || '/writing';

  if p_to_stage = 'client_review' then
    select coalesce(left(nullif(btrim(regexp_replace(u.raw_user_meta_data ->> 'full_name', U&'[\202A-\202E\2066-\2069\200E\200F\061C]', '', 'g')), ''), 200),
                    left(u.email, 200), 'An owner or admin') into v_name
    from (select 1) one left join auth.users u on u.id = v_me;
    select initcap(m.role) into v_role from public.agency_members m join public.clients c on c.agency_id = m.agency_id
    where c.id = v_p.client_id and m.user_id = v_me;
    select * into v_b from private.grant_writer_binding(v_p.id);
    with made as (
      insert into public.grant_writer_signoffs (client_id, workspace_id, proposal_id, kind, person_name, person_role, covers, versions_hash, budget_id,
                                                budget_confirmed_at, note, recorded_by)
      select v_p.client_id, v_p.workspace_id, v_p.id, k.kind, coalesce(v_name, 'An owner or admin'), coalesce(v_role, 'Owner or admin'),
             jsonb_build_array('export:' || v_export), v_b.versions_hash, v_b.budget_id, v_b.budget_confirmed_at, v_note, v_me
      from unnest(array['internal_review_passed', 'client_release_approved']) k (kind)
      returning id)
    select array_agg(id order by id) into v_ids from made;
    perform private.grant_notify(v_app.client_id,
      coalesce(nullif(private.grant_workspace_audience(v_app.workspace_id), '{}'), private.grant_admins(v_app.client_id)),
      left(v_title, 200) || ' was released to the client.', v_writing || '/approve', 'grant_writing_release:' || v_app.id);
    perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_writing.release',
      'grant_application', v_app.id::text, jsonb_build_object('stage', v_app.stage),
      jsonb_build_object('stage', p_to_stage, 'export_id', v_export, 'signoff_ids', to_jsonb(v_ids), 'note', v_note), v_me);
    return;
  end if;

  if p_to_stage = 'internal_review' then
    perform private.grant_notify(v_app.client_id, private.grant_admins(v_app.client_id),
      left(v_title, 200) || ' is ready for release to the client.', v_writing || '/approve', 'grant_writing_release_waits:' || v_app.id);
  else
    perform private.grant_notify(v_app.client_id,
      coalesce(nullif(private.grant_workspace_audience(v_app.workspace_id), '{}'), private.grant_admins(v_app.client_id)),
      left(v_title, 200) || ' went back to drafting: ' || v_note, v_writing, 'grant_writing_back:' || v_app.id);
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_writing.stage_move',
    'grant_application', v_app.id::text, jsonb_build_object('stage', v_app.stage), jsonb_build_object('stage', p_to_stage, 'note', v_note), v_me);
end;
$$;
revoke execute on function public.grant_writing_stage_move(bigint, text, text, bigint) from public, anon, service_role;
grant execute on function public.grant_writing_stage_move(bigint, text, text, bigint) to authenticated;

-- ---------------------------------------------------------------- FW-e M5: whether the grant is closed

-- Whether the grant of the proposal's application is certainly closed now (private.grant_application_closed: GR006's rule, archived or past
-- its archive date, closed at the source, or past its deadline for the client's agency); null for a proposal the caller does not reach. The
-- compliance pass reads it (the critical finding deadline_passed). A member's read: no write, no audit.
create function public.grant_writer_grant_closed(p_proposal_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.grant_application_closed(p.application_id) from public.grant_proposals p
  where p.id = p_proposal_id and p.workspace_id in (select private.grant_workspace_ids())
$$;
revoke execute on function public.grant_writer_grant_closed(bigint) from public, anon, service_role;
grant execute on function public.grant_writer_grant_closed(bigint) to authenticated;

-- ---------------------------------------------------------------- FW-e M8: plan notes only at drafting

-- The write_outline job's end for a section: with an ok run of this section, its checked notes are saved; with notes null, the request
-- ends without notes and notes_error says why (the run's outcome; not_saved for an ok run whose answer was lost). Either way the request
-- is over, and the person who asked is told once the last of their sections in this plan has ended. No AI gate: the plan is allowed under
-- every AI rule (spec §7.1). P0002 for a section that is gone; 22023 for a run that is not this section's plan run, or notes from a run
-- that did not answer; as private.grant_plan_notes_check for the notes. FW-e M8: off drafting, or for an application prepared outside the
-- platform, no notes are saved: the request ends with notes_error not_saved (T6-d's rule for the plan's writers).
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

-- ---------------------------------------------------------------- FW-e S-Low L1: member writers are the members' only

revoke execute on function public.grant_writing_start(bigint), public.grant_plan_build(bigint, jsonb), public.grant_plan_save(bigint, jsonb, jsonb),
  public.grant_plan_confirm(bigint), public.grant_plan_notes_request(bigint, bigint[]) from service_role;
