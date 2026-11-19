-- Grant intelligence Phase 3 Task 28c fix round 1 (ruling T28c-a): approving research checks the licence tick in the database.
-- grant_profile_review_approve is re-created whole from its newest body (20261115002520_grants_drafted_rules_origin.sql); the one change is
-- GR049 when the agency's saved review does not have licence_checked, after the existing checks, so approving an approved review still
-- changes nothing. Its security, search_path, revoke and grant are restated as they were.

create or replace function public.grant_profile_review_approve(p_profile_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_prof public.grant_funder_profiles := private.grant_profile_reach(p_profile_id, v_agency);
  v_review public.grant_profile_reviews;
  v_note constant text := 'The funder research changed. Check this rule again.';
  v_drafted int := 0;
  v_reset int := 0;
  v_noted int := 0;
begin
  perform private.grant_knowledge_require_admin(v_agency);
  -- for share: grant_profile_item_add and _remove lock the profile for update, so the review read next is the last word
  perform 1 from public.grant_funder_profiles f where f.id = v_prof.id and f.status = 'ready' for share;
  if not found then
    raise exception 'This research changed after the review was saved. Open it again before approving.' using errcode = 'GR033';
  end if;
  select r.* into v_review from public.grant_profile_reviews r where r.owner_agency_id = v_agency and r.profile_id = v_prof.id for update;
  if not found or v_review.reviewed_at is null then
    raise exception 'Save the review of this research before approving it.' using errcode = '22023';
  end if;
  if v_review.inputs_hash is distinct from v_prof.inputs_hash then
    raise exception 'This research changed after the review was saved. Open it again before approving.' using errcode = 'GR033';
  end if;
  if v_review.approved_at is not null then
    return;
  end if;
  -- a statement this agency added or removed after the save (item_add and item_remove set changed_at)
  if v_review.changed_at > v_review.reviewed_at then
    raise exception 'This research changed after the review was saved. Open it again before approving.' using errcode = 'GR033';
  end if;
  -- Task 28c fix round 1 (ruling T28c-a): approval counts as the licence review (spec §8.3 step 3), so the saved review must say each source
  -- is the funder's own; the page disables Approve on the same tick, and this refuses a stale page or a direct call
  if not v_review.licence_checked then
    raise exception 'Tick that each source is the funder''s own document, then save the review before approving.' using errcode = 'GR049';
  end if;

  update public.grant_profile_reviews r set approved_by = (select auth.uid()), approved_at = now() where r.id = v_review.id;
  -- N-1: a live grant never drafts from, nor resets for, research that is not live; a test grant takes research of any origin
  if v_prof.data_origin = 'live' or (select o.data_origin from public.grant_opportunities o where o.id = v_prof.opportunity_id) <> 'live' then
    -- I-2, N-2: an approved rule whose statement this version no longer keeps waits for a person again
    update public.grant_requirements q
    set review_state = 'pending', approved_hash = null, review_note = v_note
    where q.opportunity_id = v_prof.opportunity_id and q.owner_agency_id = v_agency and q.origin = 'document_extract' and q.review_state = 'approved'
      and not exists (select 1 from private.grant_profile_drafts(v_prof.id, v_agency) d
                      where d.kind = q.kind and d.rule = q.rule and d.quote = q.requirement_text);
    get diagnostics v_reset = row_count;
    -- a rejected or pending one keeps its state and gets the note (once)
    update public.grant_requirements q
    set review_note = v_note
    where q.opportunity_id = v_prof.opportunity_id and q.owner_agency_id = v_agency and q.origin = 'document_extract'
      and q.review_state in ('rejected', 'pending') and q.review_note is distinct from v_note
      and not exists (select 1 from private.grant_profile_drafts(v_prof.id, v_agency) d
                      where d.kind = q.kind and d.rule = q.rule and d.quote = q.requirement_text);
    get diagnostics v_noted = row_count;
    -- each kept eligibility statement as the agency's pending rule, unless it already has one, pending or decided. created_by stays null:
    -- no person wrote it, so no "a rule you wrote" notice.
    insert into public.grant_requirements (opportunity_id, owner_agency_id, kind, rule, requirement_text, citation_url, citation_section, severity,
                                           origin, review_state, derived_from_hash, profile_item_id)
    select v_prof.opportunity_id, v_agency, d.kind, d.rule, d.quote, d.citation_url, d.citation_section, 'hard', 'document_extract', 'pending',
           v_prof.opportunity_hash, d.item_id
    from private.grant_profile_drafts(v_prof.id, v_agency) d
    order by d.item_id
    on conflict (opportunity_id, owner_agency_id, kind, md5(requirement_text), md5(rule::text)) where origin = 'document_extract' do nothing;
    get diagnostics v_drafted = row_count;
  end if;
  perform private.audit(v_agency, null, 'grant_profile_review.approve', 'grant_profile_review', v_review.id::text, null,
    jsonb_build_object('profile_id', v_prof.id, 'opportunity_id', v_prof.opportunity_id, 'inputs_hash', v_prof.inputs_hash,
                       'rules_drafted', v_drafted, 'rules_reset', v_reset, 'rules_noted', v_noted), (select auth.uid()));
  perform private.grant_profile_notify(v_prof.opportunity_id, v_agency,
    'Funder research for ' || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = v_prof.opportunity_id) || ' is approved',
    'grant_profile_approved:' || v_prof.id);
  -- carry 5: the agency's owners and admins decide the drafted rules in the requirement review
  if v_drafted > 0 then
    perform private.grant_review_notify(v_agency, private.grant_agency_admins(v_agency),
      'Eligibility rules drafted from the funder research for '
        || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = v_prof.opportunity_id) || ' are waiting for review.',
      '/' || v_prof.opportunity_id || '/requirements', 'grant_review:drafted_rules:' || v_prof.id);
  elsif v_reset > 0 then
    -- N-4: nothing new was drafted, but an approved rule waits again
    perform private.grant_review_notify(v_agency, private.grant_agency_admins(v_agency),
      'Some drafted rules need checking again: the funder research changed.',
      '/' || v_prof.opportunity_id || '/requirements', 'grant_review:drafted_rules_reset:' || v_prof.id);
  end if;
end;
$$;
revoke execute on function public.grant_profile_review_approve(bigint) from public, anon, service_role;
grant execute on function public.grant_profile_review_approve(bigint) to authenticated;
