-- Grant writer Phase 4 Task 26c (rulings T26a-c, S3-d, S3-e, S3-h; contract §5.1, §8.2): the take goes live, and every approval and model
-- save asks whether the research is still current. Each function re-created here carries its newest body with only the changes named, and
-- keeps its security settings and revokes.
--  * private.grant_writer_input_check (from 20261124100510): its fact rules (on or before the last day, the newest fact of a key) use the
--    client's day, as Phase 3's builder does, not current_date (ruling S3-e). Otherwise as 20261124100510.
--  * public.grant_writer_input_take (from 20261124100310, which raised GR120 for every call): the service role's, with the client
--    (scopedDb names it) and the acting member passed in (ruling T26a-c). Under the service role auth.uid() is null, so the body checks that
--    p_actor reaches the application by grant_writing_start's rule (grant_workspace_ids for p_actor: an owner or admin of the client's
--    agency, or staff assigned to the workspace and the client); the member's own session did the full check (aal2, a live session) and
--    read the packet first. Then private.grant_writer_input_check, private.grant_writer_input_add and the audit row grant_writing.input_take.
--  * private.grant_writer_release_check (from 20261124100460): the release's compare of the input's AI rule and disclosure wording with the
--    gate rule's own disclosure_text becomes private.grant_writer_input_current, which compares the join of every fresh rule's wording, each
--    cut to its licence (ruling S3-h), and everything else the research's currency holds; GR101 hint versions. The release and a client
--    package (grant_export_create) both run it.
--  * public.grant_writing_stage_move (from 20261124100460): the move to internal review refuses research that is not current (GR101 hint
--    versions), after grant_writer_ready_check; the release asks it in grant_writer_release_check (above).
--  * public.grant_section_version_save_model (from 20261124100350): GR101 hint versions for research that is not current, where it
--    refused only research a newer input replaced (ruling S3-d: the re-read before each section). For a fixture input
--    private.grant_writer_input_current answers as before: current while nothing supersedes it.
-- Fix round 1 (task-26c-round1-findings.md; edited in place, nothing has merged this migration):
--  * the take locks the application first (review M3), as grant_writing_start and the stage move do, so two takes at once run one after the
--    other and each audit row names the input it replaced;
--  * review I1, and the sweep of every caller of private.grant_ai_drafting_require: every other save of model-written text, and the request
--    and the restore that refused only research a newer input replaced, refuse research that is not current (GR101 hint versions):
--    public.grant_budget_proposal_request (from 20261124100410), public.grant_budget_proposal_save (from 20261124100450),
--    public.grant_finding_apply (from 20261124100430) and private.grant_section_version_write's restore (from 20261124100470).

-- ---------------------------------------------------------------- the take's check on the client's day (ruling S3-e)

-- As 20261124100510; new: the fact rules use the client's day (v_today). Otherwise as 20261124100510; its words there, and 20261124100500's, hold.
create or replace function private.grant_writer_input_check(p_application_id bigint, p_input jsonb) returns void
language plpgsql stable set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_o public.grant_opportunities;
  v_agency bigint;
  v_today date;
  v_profile bigint;
  v_close jsonb := p_input #> '{opportunity,closeAt}';
  v_close_at timestamptz;
  v_known bigint[];
  v_bad text[];
begin
  select a.* into v_app from public.grant_applications a where a.id = p_application_id;
  select o.* into v_o from public.grant_opportunities o where o.id = v_app.opportunity_id;
  v_profile := public.grant_profile_current(v_o.id);
  if v_o.data_origin is distinct from 'live'
     or exists (select 1 from public.grant_funder_profiles f where f.id = v_profile and f.data_origin <> 'live') then
    raise exception 'The research for this application is not ready for writing.' using errcode = 'GR100', hint = 'data_origin';
  end if;

  if jsonb_typeof(v_close) = 'string' then
    begin
      v_close_at := v_close #>> '{}';
    exception when others then
      raise exception 'The research for this application is not ready for writing.' using errcode = 'GR100', hint = 'versions';
    end;
  elsif v_close is distinct from 'null'::jsonb then
    raise exception 'The research for this application is not ready for writing.' using errcode = 'GR100', hint = 'versions';
  end if;
  if p_input #> '{packet,application}' is distinct from jsonb_build_object('id', v_app.id, 'workspaceId', v_app.workspace_id, 'opportunityId', v_o.id)
     or (p_input -> 'opportunity') - 'closeAt' is distinct from private.grant_writer_header(v_o) - 'closeAt'
     or v_close_at is distinct from v_o.close_at
     or not exists (select 1 from public.grant_ai_drafting_scope(v_app.id) g
                    where p_input #> '{packet,aiUse,scope}' = to_jsonb(g.scope)
                      and p_input #> '{packet,aiUse,ruleId}' = coalesce(to_jsonb(g.rule_id), 'null'::jsonb))
     or not private.grant_writer_research_current(v_app.id, p_input) then
    raise exception 'The research for this application is not ready for writing.' using errcode = 'GR100', hint = 'versions';
  end if;

  select c.agency_id, (now() at time zone c.timezone)::date into v_agency, v_today from public.clients c where c.id = v_app.client_id;
  v_known := private.grant_known_fact_ids(
    (select coalesce(jsonb_agg(to_jsonb(f)), '[]') from public.grant_facts f where f.workspace_id = v_app.workspace_id), v_today);
  v_bad := array(
    with vis as (select i.* from public.grant_profile_visible_items(v_profile, v_agency) i),
    r as (
      select w.ref_key, w.kind, w.claim_type, w.usable_for, w.text_hash,
             case when w.ref_key ~ '^[a-z]+:-?[0-9]{1,18}$' then split_part(w.ref_key, ':', 2)::bigint end as id
      from private.grant_writer_refs_of(p_input) w
    )
    select r.ref_key
    from r left join lateral (
      select 'verified_fact', 'fact', concat_ws(E'\n', f.claim, f.quote)
      from public.grant_facts f
      where r.kind = 'fact' and f.id = r.id and f.workspace_id = v_app.workspace_id and f.state = 'confirmed'
        and (f.valid_until is null or f.valid_until >= v_today) and not private.grant_fact_evidence_gone(f)
        and not exists (select 1 from public.grant_facts n where n.workspace_id = f.workspace_id and n.supersedes_id = f.id)
        and (f.field_key is null or f.id = any (v_known))
      union all
      select 'verified_fact', 'fact', f.explanation
      from public.grant_eligibility_findings f
      where r.kind = 'finding' and f.id = r.id and f.workspace_id = v_app.workspace_id and f.check_id = v_app.latest_check_id
      union all
      select 'official_requirement', 'fact',
             concat_ws(E'\n', q.requirement_text, (select i.quote from vis i where i.id = q.profile_item_id and i.section_id is not null))
      from public.grant_requirements q
      where r.kind = 'requirement' and q.id = r.id and q.opportunity_id = v_o.id and (q.owner_agency_id is null or q.owner_agency_id = v_agency)
        and q.review_state = 'approved' and (q.origin = 'source_field' or q.approved_hash = v_o.content_hash)
      union all
      select i.claim_type, case when i.claim_type = 'official_requirement' then 'fact' else 'basis_only' end,
             concat_ws(E'\n', i.text, case when i.section_id is not null then i.quote end)
      from vis i
      where r.kind = 'item' and i.id = r.id
      union all
      -- refs.ts claimUse (ruling T2-d)
      select c.claim_type,
             case when c.claim_type in ('historical_pattern', 'missing_evidence') then 'basis_only' when c.section = 'objectives' then 'plan'
                  when c.claim_type in ('verified_fact', 'official_requirement') then 'fact' else 'basis_only' end,
             concat_ws(E'\n', c.text, (select string_agg(x.quote, E'\n' order by x.id) from public.grant_brief_claim_refs x
                                       where x.claim_id = c.id and x.kind = 'section'))
      from public.grant_brief_claims c
      where r.kind = 'claim' and c.id = r.id and c.workspace_id = v_app.workspace_id and c.removed_at is null
        and p_input #> '{packet,strategy,briefId}' = to_jsonb(c.brief_id)
      union all
      select 'verified_fact', 'fact', concat_ws(E'\n', w.title, w.recipient_name, w.amount_obligated_cents::text, to_char(w.award_date, 'YYYY-MM-DD'))
      from public.grant_awards w
      where r.kind = 'award' and w.id = r.id
        and exists (select 1 from public.grant_award_links l where l.award_id = w.id and l.opportunity_id = v_o.id
                      and (l.owner_agency_id is null or l.owner_agency_id = v_agency))
      union all
      select case when p.example then 'document' else 'official_requirement' end, case when p.example then 'document' else 'fact' end,
             case when p.example then coalesce(t.text, '') when p.guidance then concat_ws(E'\n', s.heading, t.text) else '' end
      from public.grant_knowledge_sections s
      join public.grant_knowledge_items k on k.id = s.item_id
      -- the text as Phase 3's builder sends it (textOf): none where the licence bans quoting or model processing on the client's day
      cross join lateral (select case when private.grant_writer_usable_words(k, v_today) = 0 then null else s.text end as text) t
      cross join lateral (
        select exists (select 1 from jsonb_array_elements(coalesce(p_input #> '{packet,guidance,examples}', '[]')) e
                       where e -> 'sectionId' = to_jsonb(s.id)) as example,
               exists (select 1 from jsonb_array_elements(coalesce(p_input #> '{packet,guidance,sections}', '[]')) e
                       where e -> 'id' = to_jsonb(s.id)) as guidance) p
      where r.kind = 'section' and s.id = r.id and private.grant_knowledge_retrievable(k, v_agency) and k.superseded_by is null
        and (k.opportunity_id is null or k.opportunity_id = v_o.id)
      union all
      select 'document', 'document', ''
      from public.grant_documents d
      where r.kind = 'document' and d.id = r.id and d.workspace_id = v_app.workspace_id
    ) x (claim_type, usable_for, text) on true
    where x.text is null
       or (r.claim_type, r.usable_for, r.text_hash)
          is distinct from (x.claim_type, x.usable_for, encode(sha256(convert_to(normalize(x.text, NFC), 'UTF8')), 'hex'))
    order by r.ref_key);
  if cardinality(v_bad) > 0 then
    raise exception 'The research for this application is not ready for writing.'
      using errcode = 'GR100', hint = 'refs', detail = array_to_string(v_bad, ',');
  end if;
end;
$$;
revoke execute on function private.grant_writer_input_check(bigint, jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the take (ruling T26a-c)

-- Takes Phase 3's research for an application (spec §5.1) and returns the new input's id: the input (the whole WriterInputV1 the server action
-- parsed, re-serialized by supabase-js, Task 3 M1) is checked against the rows (private.grant_writer_input_check: GR100 hints data_origin,
-- versions, refs), frozen as the application's current input, superseding the one before (private.grant_writer_input_add; 22023 for a
-- packet over 2 MB), and audited with p_actor as the actor. 42501 for an application that is not p_client_id's, or that p_actor does not reach
-- by grant_writing_start's rule (anyone who reaches the workspace starts the writing): an owner or admin of the client's agency, or staff
-- assigned to the workspace and to the client. GR100 hint data_origin for an input that is not Phase 3's live research (the take never takes a
-- fixture: grant_writer_input_seed does). Service role only (ruling T26a-c).
drop function public.grant_writer_input_take(bigint, jsonb);
create function public.grant_writer_input_take(p_client_id bigint, p_application_id bigint, p_input jsonb, p_actor uuid) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_old bigint;
  v_id bigint;
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.client_id = p_client_id
    and (exists (select 1 from public.clients c join public.agency_members m on m.agency_id = c.agency_id
                 where c.id = a.client_id and c.deleted_at is null and m.user_id = p_actor and m.role in ('owner', 'admin'))
         or exists (select 1 from public.grant_workspace_staff s
                    where s.workspace_id = a.workspace_id and s.user_id = p_actor and s.client_id in (select private.client_ids_of(p_actor))))
  for update; -- fix round 1 (M3): two takes at once run one after the other, so the input each replaces is read once the other committed
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if p_input ->> 'origin' is distinct from 'phase3' or p_input ->> 'dataOrigin' is distinct from 'live' then
    raise exception 'The research for this application is not ready for writing.' using errcode = 'GR100', hint = 'data_origin';
  end if;
  perform private.grant_writer_input_check(v_app.id, p_input);
  select i.id into v_old from public.grant_writer_inputs i where i.application_id = v_app.id and i.superseded_at is null;
  v_id := private.grant_writer_input_add(v_app.id, p_input, p_actor);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_writing.input_take',
    'grant_application', v_app.id::text, jsonb_build_object('input_id', v_old),
    jsonb_build_object('input_id', v_id, 'packet_hash', (select i.packet_hash from public.grant_writer_inputs i where i.id = v_id)), p_actor);
  return v_id;
end;
$$;
revoke execute on function public.grant_writer_input_take(bigint, bigint, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.grant_writer_input_take(bigint, bigint, jsonb, uuid) to service_role;

-- ---------------------------------------------------------------- the currency check at the approvals (ruling S3-h)

-- As 20261124100460; new (ruling S3-h): where it compared the input's AI rule and disclosure wording with the gate rule's own
-- disclosure_text (GR101 hint ai_rule), it asks private.grant_writer_input_current (GR101 hint versions), in the same place: after the
-- AI gate's GR114, before the review round's GR109. Otherwise as 20261124100460; its words there hold.
create or replace function private.grant_writer_release_check(p_p public.grant_proposals) returns void
language plpgsql set search_path = ''
as $$
declare
  v_r public.grant_reviews;
  v_text text[];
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
  -- ruling S3-h: the research's currency, its AI rule and the join of every fresh rule's wording among it
  if not private.grant_writer_input_current(p_p.input_id) then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101', hint = 'versions';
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
revoke execute on function private.grant_writer_release_check(public.grant_proposals) from public, anon, authenticated, service_role;

-- As 20261124100460; new: the move to internal review refuses research that is not current (private.grant_writer_input_current: GR101 hint
-- versions), after grant_writer_ready_check's guards; the release asks it in grant_writer_release_check. Otherwise as 20261124100460; its words there
-- hold.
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
    if not private.grant_writer_input_current(v_p.input_id) then
      raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101', hint = 'versions';
    end if;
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

-- ---------------------------------------------------------------- the currency check at the model save (ruling S3-d)

-- As 20261124100350; new: GR101 hint versions for research that is not current now (private.grant_writer_input_current: replaced by newer
-- research, or for a phase3 input no longer the application's research, ruling S3-d), where it refused only research a newer input
-- replaced. Otherwise as 20261124100350; its words there hold.
create or replace function public.grant_section_version_save_model(p_section_id bigint, p_body jsonb, p_action text, p_run_id bigint, p_parent_version_id bigint,
                                                        p_trace_flags jsonb, p_dropped int) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_s public.grant_proposal_sections;
  v_p public.grant_proposals;
  v_app jsonb;
  v_w record;
begin
  select s.* into v_s from public.grant_proposal_sections s where s.id = p_section_id;
  if not found then
    raise exception 'section not found' using errcode = 'P0002';
  end if;
  select p.* into v_p from public.grant_proposals p where p.id = v_s.proposal_id for update;
  perform private.grant_ai_drafting_require(v_p.application_id);
  if not private.grant_writer_input_current(v_p.input_id) then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101', hint = 'versions';
  end if;
  if v_p.plan_confirmed_at is null then
    raise exception 'Confirm the application plan before writing sections.' using errcode = 'GR103';
  end if;
  select to_jsonb(a) into v_app from public.grant_applications a where a.id = v_p.application_id;
  if v_app ->> 'prep_track' = 'outside' or v_app ->> 'stage' is distinct from 'drafting' then
    raise exception 'Sections are written only while the application is at drafting, on the platform.' using errcode = '22023';
  end if;
  select s.* into v_s from public.grant_proposal_sections s where s.id = p_section_id for update;

  if p_action is null or p_action not in ('draft', 'regenerate', 'improve_clarity', 'strengthen_evidence', 'align_criteria') then
    raise exception 'The model saves a draft, a new draft or an edit.' using errcode = '22023';
  end if;
  if v_s.current_version_id is distinct from p_parent_version_id then
    raise exception 'This section changed while it was being written.' using errcode = '40001';
  end if;
  if coalesce(p_dropped, -1) < 0
     or not exists (select 1 from public.grant_writing_runs r
                    where r.id = p_run_id and r.workspace_id = v_s.workspace_id and r.section_id = v_s.id and r.outcome = 'ok'
                      and r.workflow = case when p_action in ('draft', 'regenerate') then 'section_write' else 'section_edit' end)
     or exists (select 1 from public.grant_section_versions v where v.workspace_id = v_s.workspace_id and v.run_id = p_run_id) then
    raise exception 'This is not an answered writing run of this section, or its text is saved already.' using errcode = '22023';
  end if;

  select * into v_w from private.grant_section_version_write(v_s, v_p, p_body, p_action, 'model', p_run_id, p_parent_version_id, p_trace_flags,
                                                             p_dropped, v_s.write_requested_by);
  update public.grant_proposal_sections s set write_requested_at = null, write_error = null where s.id = v_s.id;
  perform private.grant_notify(v_s.client_id, array[v_s.write_requested_by],
    'Section ' || left(v_s.title, 180) || ' is ready to review.' || case
      when p_dropped = 1 then ' 1 sentence was removed because it could not be traced to a source.'
      when p_dropped > 1 then ' ' || p_dropped || ' sentences were removed because they could not be traced to a source.'
      else '' end,
    '/clients/' || v_s.client_id || '/grants/applications/' || v_p.application_id || '/writing/sections/' || v_s.id,
    'grant_section_write:' || v_s.id);
  return v_w.o_id;
end;
$$;
revoke execute on function public.grant_section_version_save_model(bigint, jsonb, text, bigint, bigint, jsonb, int) from public, anon, authenticated;
grant execute on function public.grant_section_version_save_model(bigint, jsonb, text, bigint, bigint, jsonb, int) to service_role;

-- ---------------------------------------------------------------- fix round 1: every other save of model-written text (review I1)

-- As 20261124100410 (its comment there holds); new: research that is not current now refuses (GR101 hint versions), where only research a
-- newer input replaced did.
create or replace function public.grant_budget_proposal_request(p_budget_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_b public.grant_budgets;
  v_me uuid := (select auth.uid());
begin
  select b.* into v_b from public.grant_budgets b where b.id = p_budget_id and b.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'budget not found' using errcode = '42501';
  end if;
  perform private.grant_ai_drafting_require((select p.application_id from public.grant_proposals p where p.id = v_b.proposal_id)); -- before anything is queued
  v_b := private.grant_budget_open(p_budget_id); -- reach, drafting, the platform's track and the current budget, locked
  if not private.grant_writer_input_current(v_b.input_id) then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101', hint = 'versions';
  end if;
  if exists (select 1 from public.grant_budget_lines l where l.budget_id = v_b.id) then
    raise exception 'A proposed structure is a budget''s first lines. Start a new budget for one.' using errcode = '22023', hint = 'has_lines';
  end if;
  if v_b.proposal_requested_at is not null then
    raise exception 'A structure for this budget is being proposed. It appears here when it is ready.' using errcode = '55000';
  end if;

  update public.grant_budgets b set proposal_requested_by = v_me, proposal_requested_at = now(), proposal_error = null where b.id = v_b.id;
  perform private.grant_job_enqueue('build_budget', jsonb_build_object('proposalId', v_b.proposal_id, 'budgetId', v_b.id), v_b.client_id, null, null);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_b.client_id), v_b.client_id, 'grant_budget.proposal_request',
    'grant_budget', v_b.id::text, null, jsonb_build_object('proposal_id', v_b.proposal_id), v_me);
end;
$$;
revoke execute on function public.grant_budget_proposal_request(bigint) from public, anon, service_role;
grant execute on function public.grant_budget_proposal_request(bigint) to authenticated;

-- As 20261124100450 (and its comment, as 20261124100420); new: research that is not current now refuses (GR101 hint versions), where only
-- research a newer input replaced did; a budget on other research than the proposal's still refuses, with the same hint.
create or replace function public.grant_budget_proposal_save(p_budget_id bigint, p_lines jsonb, p_run_id bigint) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_b public.grant_budgets;
  v_p public.grant_proposals;
  v_app jsonb;
  v_n int;
  v_key text;
begin
  select b.* into v_b from public.grant_budgets b where b.id = p_budget_id;
  if not found then
    raise exception 'budget not found' using errcode = 'P0002';
  end if;
  select p.* into v_p from public.grant_proposals p where p.id = v_b.proposal_id for update;
  perform private.grant_ai_drafting_require(v_p.application_id);
  if v_b.input_id <> v_p.input_id or not private.grant_writer_input_current(v_p.input_id) then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101', hint = 'versions';
  end if;
  select to_jsonb(a) into v_app from public.grant_applications a where a.id = v_p.application_id;
  if v_app ->> 'prep_track' = 'outside' or v_app ->> 'stage' is distinct from 'drafting' then
    raise exception 'A budget changes only while the application is at drafting, on the platform.' using errcode = '22023';
  end if;
  select b.* into v_b from public.grant_budgets b where b.id = p_budget_id for update;
  if not v_b.current or exists (select 1 from public.grant_budget_lines l where l.budget_id = v_b.id) then
    raise exception 'This budget changed while its structure was being proposed.' using errcode = '40001';
  end if;
  if not exists (select 1 from public.grant_writing_runs r
                 where r.id = p_run_id and r.workspace_id = v_b.workspace_id and r.proposal_id = v_p.id and r.workflow = 'budget' and r.outcome = 'ok')
     or exists (select 1 from public.grant_budget_lines l where l.workspace_id = v_b.workspace_id and l.run_id = p_run_id) then
    raise exception 'This is not an answered budget run of this proposal, or its lines are saved already.' using errcode = '22023';
  end if;

  -- the form: no amount or quantity of any kind, and every field as the answer schema has it
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 60
     or exists (select 1 from jsonb_array_elements(p_lines) e
                where case when jsonb_typeof(e) <> 'object' then true
                           else array(select k from jsonb_object_keys(e) k order by k collate "C")
                                  <> array['amountFrom', 'category', 'description', 'justification', 'links', 'period', 'quantityUnit']
                                or jsonb_typeof(e -> 'category') <> 'string'
                                or e ->> 'category' not in ('personnel', 'fringe', 'travel', 'equipment', 'supplies', 'contractual', 'construction',
                                                            'other_direct', 'indirect')
                                -- each cast only after its form is known (a case fixes the order the or chain leaves open)
                                or case when jsonb_typeof(e -> 'period') = 'number' and (e ->> 'period') ~ '^[0-9]{1,2}$'
                                        then (e ->> 'period')::int not between 1 and v_b.periods else true end
                                or jsonb_typeof(e -> 'description') <> 'string' or char_length(btrim(e ->> 'description')) not between 1 and 300
                                or case jsonb_typeof(e -> 'quantityUnit') when 'null' then false
                                        when 'string' then char_length(btrim(e ->> 'quantityUnit')) not between 1 and 100 else true end
                                or case jsonb_typeof(e -> 'justification') when 'null' then false
                                        when 'string' then char_length(btrim(e ->> 'justification')) not between 1 and 1000 else true end
                                or case when e -> 'amountFrom' = '"client_to_provide"' then false
                                        when jsonb_typeof(e -> 'amountFrom') = 'object'
                                        then array(select k from jsonb_object_keys(e -> 'amountFrom') k) <> array['factKey']
                                             or jsonb_typeof(e #> '{amountFrom,factKey}') is distinct from 'string'
                                        else true end
                                or case when jsonb_typeof(e -> 'links') = 'array'
                                        then jsonb_array_length(e -> 'links') > 10
                                             or exists (select 1 from jsonb_array_elements(e -> 'links') k
                                                        where case when jsonb_typeof(k) <> 'object' then true
                                                                   else array(select x from jsonb_object_keys(k) x order by x collate "C") <> array['sectionId', 'sentenceId']
                                                                        or jsonb_typeof(k -> 'sectionId') <> 'number' or jsonb_typeof(k -> 'sentenceId') <> 'number'
                                                                        or (k ->> 'sectionId') !~ '^[0-9]{1,18}$' or (k ->> 'sentenceId') !~ '^[0-9]{1,15}$' end)
                                        else true end
                                -- a money amount in the words: the model writes none (checkProposal drops such a line first, with the same pattern,
                                -- MONEY_IN_WORDS in prompt.ts)
                                or concat_ws(' ', e ->> 'description', e ->> 'quantityUnit', e ->> 'justification')
                                     ~* '[$€£][[:space:]]*[0-9]|[0-9][[:space:]]*(dollars|usd)([^[:alpha:]]|$)' end) then
    raise exception 'These lines are not in the expected form.' using errcode = '22023';
  end if;
  perform private.grant_plan_refs_require(v_b.input_id, array(select e #>> '{amountFrom,factKey}' from jsonb_array_elements(p_lines) e
                                                               where jsonb_typeof(e -> 'amountFrom') = 'object')); -- GR117
  select k into v_key from (select e #>> '{amountFrom,factKey}' as k from jsonb_array_elements(p_lines) e where jsonb_typeof(e -> 'amountFrom') = 'object') x
  where not exists (select 1 from public.grant_writer_refs r where r.input_id = v_b.input_id and r.ref_key = x.k and r.kind = 'fact')
  limit 1;
  if found then
    raise exception 'An amount comes only from a confirmed client fact.' using errcode = '22023';
  end if;
  perform private.grant_writer_banned_refuse(array(select x from jsonb_array_elements(p_lines) e,
                                                    unnest(array[e ->> 'description', e ->> 'quantityUnit', e ->> 'justification']) x
                                                    where x is not null)); -- GR044

  with proposed as (
    select e.v, e.n, e.v #>> '{amountFrom,factKey}' as fact_key,
           row_number() over (partition by e.v #>> '{amountFrom,factKey}' order by e.n) as nth
    from jsonb_array_elements(p_lines) with ordinality e (v, n)
  ),
  -- the cents a line takes from its fact: a matching_funds fact of the input's packet with a whole value a unit cost can hold, first line
  -- only; review M3: the cast only once the value's form is known, so any other value is not copied rather than failing the save
  priced as (
    select x.*, (select case when jsonb_typeof(f -> 'value') = 'number' and (f ->> 'value') ~ '^[0-9]{1,10}$'
                             then case when (f ->> 'value')::bigint <= 1000000000 then (f ->> 'value')::bigint end end
                 from public.grant_writer_inputs i, jsonb_array_elements(coalesce(i.packet #> '{packet,client,facts}', '[]')) f
                 where i.id = v_b.input_id and x.nth = 1 and 'fact:' || (f ->> 'id') = x.fact_key and f ->> 'fieldKey' = 'matching_funds'
                 limit 1) as cents
    from proposed x
  ),
  saved as (
    insert into public.grant_budget_lines (client_id, workspace_id, budget_id, position, period, category, description, quantity_unit, quantity_hundredths,
                                           unit_cost_cents, funding_source, basis_kind, basis_ref_key, justification, author_kind, run_id, created_by, ai_derived)
    select v_b.client_id, v_b.workspace_id, v_b.id, x.n, (x.v ->> 'period')::int, x.v ->> 'category', btrim(x.v ->> 'description'),
           nullif(btrim(x.v ->> 'quantityUnit'), ''),
           case when x.cents is not null then 100 end,
           x.cents,
           case when x.cents is not null then 'cost_share' else 'request' end,
           case when x.cents is not null then 'fact' else 'client_to_provide' end,
           case when x.cents is not null then x.fact_key end,
           nullif(btrim(x.v ->> 'justification'), ''), 'model', p_run_id, v_b.proposal_requested_by, true
    from priced x
    order by x.n
    returning id, position
  )
  insert into public.grant_budget_links (client_id, workspace_id, line_id, section_id, sentence_id)
  select distinct v_b.client_id, v_b.workspace_id, s.id, (k ->> 'sectionId')::bigint, (k ->> 'sentenceId')::bigint
  from saved s
  join proposed x on x.n = s.position
  cross join lateral jsonb_array_elements(x.v -> 'links') k
  where exists (select 1 from public.grant_proposal_sections c join public.grant_section_versions v on v.id = c.current_version_id
                where c.id = (k ->> 'sectionId')::bigint and c.proposal_id = v_p.id
                  and exists (select 1 from jsonb_path_query(v.body, '$.paragraphs[*].sentences[*].id') i where i = k -> 'sentenceId'));
  select count(*) into v_n from public.grant_budget_lines l where l.budget_id = v_b.id;

  update public.grant_budgets b set proposal_requested_at = null, proposal_error = null where b.id = v_b.id;
  perform private.grant_notify(v_b.client_id, array[v_b.proposal_requested_by],
    'A budget structure is ready. Fill in the amounts marked for the client.',
    '/clients/' || v_b.client_id || '/grants/applications/' || v_p.application_id || '/writing/budget',
    'grant_budget_proposal:' || v_b.id);
  return v_n;
end;
$$;
revoke execute on function public.grant_budget_proposal_save(bigint, jsonb, bigint) from public, anon, authenticated;
grant execute on function public.grant_budget_proposal_save(bigint, jsonb, bigint) to service_role;

-- As 20261124100430 (its comment there holds); new: research that is not current now refuses (GR101 hint versions), where only research a
-- newer input replaced did.
create or replace function public.grant_finding_apply(p_finding_id bigint, p_trace_flags jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_f public.grant_review_findings;
  v_r public.grant_reviews;
  v_p public.grant_proposals;
  v_s public.grant_proposal_sections;
  v_body jsonb;
  v_new jsonb;
  v_w record;
  v_me uuid := (select auth.uid());
begin
  select f.* into v_f from public.grant_review_findings f where f.id = p_finding_id and f.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'finding not found' using errcode = '42501';
  end if;
  select x.* into v_r from public.grant_reviews x where x.id = v_f.review_id;
  v_p := private.grant_plan_proposal(v_r.proposal_id); -- reach, drafting and the platform's track; the proposal locked
  perform private.grant_ai_drafting_require(v_p.application_id); -- GR043, GR046: before anything else is checked
  select f.* into v_f from public.grant_review_findings f where f.id = p_finding_id for update;
  if v_f.origin <> 'model' or v_f.suggested_text is null or v_f.section_id is null or cardinality(v_f.sentence_ids) <> 1 then
    raise exception 'This finding has no wording to use.' using errcode = '22023', hint = 'no_suggestion';
  end if;
  if v_f.status <> 'open' then
    raise exception 'This finding is closed already.' using errcode = '22023', hint = 'not_open';
  end if;
  if not private.grant_writer_input_current(v_p.input_id) then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101', hint = 'versions';
  end if;
  select s.* into v_s from public.grant_proposal_sections s where s.id = v_f.section_id for update;
  select v.body into v_body from public.grant_section_versions v where v.id = v_s.current_version_id;
  if v_s.current_version_id is null or not (v_s.current_version_id = any (v_r.version_ids))
     or not exists (select 1 from jsonb_path_query(v_body, '$.paragraphs[*].sentences[*].id') i where i = to_jsonb(v_f.sentence_ids[1])) then
    raise exception 'This section changed since the review. Ask for a new review, or change it by hand.' using errcode = '40001';
  end if;
  select jsonb_build_object('paragraphs', jsonb_agg(jsonb_build_object('sentences',
           (select jsonb_agg(case when x.s -> 'id' = to_jsonb(v_f.sentence_ids[1]) then jsonb_set(x.s, '{text}', to_jsonb(v_f.suggested_text)) else x.s end
                             order by x.m)
            from jsonb_array_elements(g.v -> 'sentences') with ordinality x (s, m))) order by g.n))
  into v_new
  from jsonb_array_elements(v_body -> 'paragraphs') with ordinality g (v, n);

  select * into v_w from private.grant_section_version_write(v_s, v_p, v_new, 'review_suggestion', 'model', v_f.run_id, v_s.current_version_id,
                                                             p_trace_flags, 0, v_me);
  update public.grant_review_findings f
  set status = 'fixed', fixed_version_id = v_w.o_id, status_note = null, status_by = v_me, status_at = now()
  where f.id = v_f.id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_f.client_id), v_f.client_id, 'grant_finding.apply', 'grant_review_finding',
    v_f.id::text, jsonb_build_object('status', v_f.status, 'version_id', v_s.current_version_id),
    jsonb_build_object('status', 'fixed', 'version_id', v_w.o_id, 'version_no', v_w.o_no, 'flags', v_w.o_flags), v_me);
  return v_w.o_id;
end;
$$;
revoke execute on function public.grant_finding_apply(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_finding_apply(bigint, jsonb) to authenticated;

-- As 20261124100470 (its comment there holds); new: a restore refuses research that is not current now (GR101 hint versions, T12-d's
-- words), where it refused only research a newer input replaced; restoreVersion asks inputCurrent first, so the two agree.
create or replace function private.grant_section_version_write(p_s public.grant_proposal_sections, p_p public.grant_proposals, p_body jsonb, p_action text,
                                                               p_author text, p_run_id bigint, p_parent_version_id bigint, p_trace_flags jsonb, p_dropped int,
                                                               p_by uuid, out o_id bigint, out o_no int, out o_flags int, out o_over boolean, out o_asked int)
language plpgsql set search_path = ''
as $$
declare
  v_trace jsonb := coalesce(p_trace_flags, '[]');
  v_flags jsonb;
  v_words int;
  v_chars int;
  v_parent public.grant_section_versions;
  v_ai boolean;
  v_cleared bigint;
  v_drafted boolean;
begin
  select v.* into v_parent from public.grant_section_versions v where v.id = p_parent_version_id and v.section_id = p_s.id;
  v_ai := p_author = 'model' or coalesce(v_parent.ai_derived, false);
  if v_ai then
    perform private.grant_ai_drafting_require(p_p.application_id);
  end if;
  -- Task 13 fix round 1 (review I2, T12-d): nothing is restored onto research that newer research has replaced; take the new research first
  if p_action = 'revert' and not private.grant_writer_input_current(p_p.input_id) then
    raise exception 'The research changed. Take the new research to go on.' using errcode = 'GR101', hint = 'versions';
  end if;
  if p_action not in ('rebase', 'revert') and v_parent.input_id <> p_p.input_id then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101';
  end if;
  v_flags := private.grant_writer_body_valid(p_body, p_p.input_id, p_p.id);
  if p_author = 'model' and exists (select 1 from jsonb_array_elements(v_flags) f where f ->> 'rule' = 'cite_unknown') then
    raise exception 'This source is not part of the research this text was written from.' using errcode = 'GR117';
  end if;
  perform private.grant_writer_banned_refuse(array(select x ->> 'text' from jsonb_path_query(p_body, '$.paragraphs[*].sentences[*]') x)
                                             || array(select x #>> '{gap,other}' from jsonb_path_query(p_body, '$.paragraphs[*].sentences[*]') x));
  if jsonb_typeof(v_trace) <> 'array' then
    raise exception 'These flags are not in the expected form.' using errcode = '22023';
  end if;
  if jsonb_array_length(v_trace) > 2000
     or exists (select 1 from jsonb_array_elements(v_trace) f
                where case when jsonb_typeof(f) <> 'object' then true
                           else array(select k from jsonb_object_keys(f) k order by k collate "C") <> array['detail', 'rule', 'sentenceId']
                                or not coalesce(f ->> 'rule' in ('number_untraced', 'name_untraced')
                                                or (p_action in ('rebase', 'revert') and f ->> 'rule' = 'source_changed'), false)
                                or jsonb_typeof(f -> 'detail') <> 'string' or char_length(f ->> 'detail') not between 1 and 2000
                                or not exists (select 1 from jsonb_path_query(p_body, '$.paragraphs[*].sentences[*].id') i where i = f -> 'sentenceId') end)
     or (select count(*) <> count(distinct (f -> 'sentenceId', f ->> 'rule')) from jsonb_array_elements(v_trace) f) then
    raise exception 'These flags are not in the expected form.' using errcode = '22023';
  end if;
  -- T12-c (fix round 1): a parent's source_changed flag goes to every sentence of the new body with the flagged sentence's text (spaces
  -- made single), kind and cites, whatever its id (a model answer numbers its sentences afresh), as verbatim in edits.ts matches (T11-d)
  v_trace := v_trace || coalesce((
    select jsonb_agg(m.f order by m.id)
    from (select distinct on ((n ->> 'id')::bigint) (n ->> 'id')::bigint as id,
                 jsonb_build_object('sentenceId', n -> 'id', 'rule', 'source_changed', 'detail', f -> 'detail') as f
          from jsonb_array_elements(coalesce(v_parent.flags, '[]')) f
          join jsonb_path_query(v_parent.body, '$.paragraphs[*].sentences[*]') o on o -> 'id' = f -> 'sentenceId'
          join jsonb_path_query(p_body, '$.paragraphs[*].sentences[*]') n
            on btrim(regexp_replace(n ->> 'text', '[' || private.grant_js_space() || ']+', ' ', 'g'), ' ')
               = btrim(regexp_replace(o ->> 'text', '[' || private.grant_js_space() || ']+', ' ', 'g'), ' ')
           and n -> 'kind' = o -> 'kind'
           and array(select jsonb_array_elements_text(n -> 'cites') order by 1) = array(select jsonb_array_elements_text(o -> 'cites') order by 1)
          where f ->> 'rule' = 'source_changed'
            and not exists (select 1 from jsonb_array_elements(v_trace) t where t ->> 'rule' = 'source_changed' and t -> 'sentenceId' = n -> 'id')
          order by (n ->> 'id')::bigint, f -> 'sentenceId') m), '[]');

  -- the flags of both halves, sentences in order and rules in the order of check.ts's Flag
  select coalesce(jsonb_agg(f.v order by o.n, array_position(array['cite_unknown', 'basis_only_cited', 'cite_missing', 'number_untraced', 'name_untraced',
                                                                    'banned_word', 'quote_too_long', 'link_only_quoted', 'gap_shape', 'source_changed'],
                                                              f.v ->> 'rule')), '[]')
  into v_flags
  from (select e as v from jsonb_array_elements(v_flags) e union all select e from jsonb_array_elements(v_trace) e) f
  join jsonb_path_query(p_body, '$.paragraphs[*].sentences[*].id') with ordinality o (id, n) on o.id = f.v -> 'sentenceId';

  select c.words, c.characters into v_words, v_chars from private.grant_writer_counts(p_body) c;
  o_over := case p_s.limit_kind when 'words' then v_words > p_s.limit_value when 'characters' then v_chars > p_s.limit_value else false end;
  select coalesce(max(v.version_no), 0) + 1 into o_no from public.grant_section_versions v where v.section_id = p_s.id;
  insert into public.grant_section_versions (client_id, workspace_id, section_id, version_no, parent_version_id, input_id, action, author_kind,
                                             run_id, created_by, body, body_hash, word_count, char_count, dropped, flags, over_limit, ai_derived)
  values (p_s.client_id, p_s.workspace_id, p_s.id, o_no, p_parent_version_id, p_p.input_id, p_action, p_author, p_run_id, p_by, p_body,
          encode(sha256(convert_to(private.grant_json_canonical(p_body), 'UTF8')), 'hex'), v_words, v_chars, p_dropped, v_flags, o_over, v_ai)
  returning id into o_id;

  insert into public.grant_section_cites (client_id, workspace_id, version_id, input_id, sentence_id, ref_key)
  select p_s.client_id, p_s.workspace_id, o_id, p_p.input_id, (x ->> 'id')::bigint, c.key
  from jsonb_path_query(p_body, '$.paragraphs[*].sentences[*]') x, jsonb_array_elements_text(x -> 'cites') c (key)
  where exists (select 1 from public.grant_writer_refs r where r.input_id = p_p.input_id and r.ref_key = c.key);
  -- T14-a: a cite of a line of the proposal's current budget
  insert into public.grant_section_cites (client_id, workspace_id, version_id, input_id, sentence_id, budget_line_id)
  select p_s.client_id, p_s.workspace_id, o_id, p_p.input_id, (x ->> 'id')::bigint, l.id
  from jsonb_path_query(p_body, '$.paragraphs[*].sentences[*]') x
  cross join lateral jsonb_array_elements_text(x -> 'cites') c (key)
  join public.grant_budget_lines l on c.key = 'budget:' || l.id
  join public.grant_budgets b on b.id = l.budget_id and b.proposal_id = p_p.id and b.current;
  update public.grant_proposal_sections s set current_version_id = o_id where s.id = p_s.id;

  -- FW-d2: a budget link names a sentence by its id, so a save that does not keep the parent's sentence ids (a model answer, numbered from
  -- 1; a restored version, with its own; a start over, with no parent) clears the section's links, and a confirmed budget a line of which
  -- lost one goes back to draft. A hand edit, a rebase and "Use this wording" keep each kept sentence's id: their links stay, but
  -- (FW-d2-b) a link to a sentence the save took out goes too, by id only, so a sentence added later with that id (the editor gives the
  -- next one the highest id plus one) never inherits it. Audited when a link is cleared, with the links the section keeps.
  with gone as (delete from public.grant_budget_links k
                where k.section_id = p_s.id
                  and (not (p_action in ('manual_edit', 'rebase', 'review_suggestion') and p_parent_version_id is not null)
                       or not exists (select 1 from jsonb_path_query(p_body, '$.paragraphs[*].sentences[*].id') i where i = to_jsonb(k.sentence_id)))
                returning k.line_id),
       drafted as (update public.grant_budgets b set status = 'draft', confirmed_by = null, confirmed_at = null
                   where b.proposal_id = p_p.id and b.current and b.status = 'confirmed'
                     and exists (select 1 from gone join public.grant_budget_lines l on l.id = gone.line_id where l.budget_id = b.id)
                   returning b.id)
  select (select count(*) from gone), exists (select 1 from drafted) into v_cleared, v_drafted;
  if v_cleared > 0 then
    perform private.audit((select c.agency_id from public.clients c where c.id = p_s.client_id), p_s.client_id, 'grant_budget.links_clear', 'grant_section',
      p_s.id::text, jsonb_build_object('links', v_cleared),
      jsonb_build_object('links', (select count(*) from public.grant_budget_links k where k.section_id = p_s.id), 'version_id', o_id, 'action', p_action,
                         'budget_to_draft', v_drafted), p_by);
  end if;

  -- spec §10.2: a gap sentence opens a request for its need, once while one is open
  insert into public.grant_writer_requests (client_id, workspace_id, proposal_id, section_id, needed_fact_key, needed_doc_kind, needed_other, question,
                                            created_by)
  select distinct on (g.fact_key, g.doc_kind, g.other) p_s.client_id, p_s.workspace_id, p_p.id, p_s.id, g.fact_key, g.doc_kind, g.other, g.question, p_by
  from (select x.v #>> '{gap,factKey}' as fact_key, x.v #>> '{gap,docKind}' as doc_kind, btrim(x.v #>> '{gap,other}') as other,
               left(btrim(x.v ->> 'text'), 500) as question, x.n
        from jsonb_path_query(p_body, '$.paragraphs[*].sentences[*]') with ordinality x (v, n)
        where x.v ->> 'kind' = 'gap' and private.grant_writer_gap_ok(x.v -> 'gap')) g
  where not exists (select 1 from public.grant_writer_requests r
                    where r.section_id = p_s.id and r.status = 'open' and r.needed_fact_key is not distinct from g.fact_key
                      and r.needed_doc_kind is not distinct from g.doc_kind and r.needed_other is not distinct from g.other)
  order by g.fact_key, g.doc_kind, g.other, g.n;
  get diagnostics o_asked = row_count;
  o_flags := jsonb_array_length(v_flags);
end;
$$;
revoke execute on function private.grant_section_version_write(public.grant_proposal_sections, public.grant_proposals, jsonb, text, text, bigint, bigint,
  jsonb, int, uuid) from public, anon, authenticated, service_role;
