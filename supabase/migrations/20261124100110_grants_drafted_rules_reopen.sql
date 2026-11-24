-- Grant intelligence Phase 3 Task 26b, fix round 1 (task-26b-review.md I-2; ruling T26b-a). 20261124100106 is unchanged; each function
-- re-created here carries its full body from 20261124100106 with only the change named, its security settings, revokes and grants.
--  * A drafted rule (document_extract) resolves no sentence of the record's eligibility text (grant_requirement_review_save reads staff rules
--    only), so rejecting one no longer reopens the agency's requirement review (C-1) and no longer trips the rejected-after-save GR013 belt
--    ("This grant changed after the review was saved"), which would be false. Both apply to origin = 'staff' only. A rejected staff rule
--    still reopens the review and still needs a new save. GR012 is unchanged: every staff or drafted rule is decided before approval.

-- As 20261124100106; new: the C-1 reopen runs for a rejected staff rule only (T26b-a). A drafted rule (document_extract) is decided as a staff
-- rule is. 42501 for another agency's rule (or none); 22023 for a source-field rule, one decided for this version, no decision or a rejection
-- without a note; GR004 for staff. Audited with the rule, the decision and the note.
create or replace function public.grant_requirement_decide(p_id bigint, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_before text;
  v_state text;
  v_opportunity bigint;
  v_hash text;
  v_origin text;
  v_review public.grant_requirement_reviews;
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
  set review_state = v_state, reviewed_by = v_me, reviewed_at = now(), approved_hash = case when p_approve then o.content_hash end,
      review_note = nullif(btrim(p_note), '')
  from public.grant_opportunities o
  where q.id = p_id and o.id = q.opportunity_id and q.origin in ('staff', 'document_extract')
    and (q.review_state = 'pending' or (q.review_state = 'approved' and q.approved_hash is distinct from o.content_hash))
  returning q.opportunity_id, o.content_hash, q.origin into v_opportunity, v_hash, v_origin;
  if not found then
    raise exception 'Only a pending staff rule is approved or rejected.' using errcode = '22023';
  end if;
  perform private.audit(v_agency, null, 'grant_requirement.decide', 'grant_requirement', p_id::text, jsonb_build_object('review_state', v_before),
    jsonb_build_object('review_state', v_state, 'note', nullif(btrim(p_note), '')), v_me);

  -- C-1 (R2): the sentence the rule resolved is open again; the review waits for a new save, then a new approval. T26b-a: a staff rule only;
  -- a drafted rule resolved no sentence, so its rejection leaves the review as it was saved
  if not p_approve and v_origin = 'staff' then
    select * into v_review from public.grant_requirement_reviews r
    where r.owner_agency_id = v_agency and r.opportunity_id = v_opportunity and r.content_hash = v_hash for update;
    if found and (v_review.eligibility_text_resolved or v_review.outcome = 'complete' or v_review.approved_at is not null) then
      update public.grant_requirement_reviews r
      set eligibility_text_resolved = false, outcome = 'incomplete', approved_by = null, approved_at = null
      where r.id = v_review.id;
      perform private.audit(v_agency, null, 'grant_requirement_review.reopen', 'grant_requirement_review', v_review.id::text,
        jsonb_build_object('outcome', v_review.outcome, 'eligibility_text_resolved', v_review.eligibility_text_resolved,
                           'approved', v_review.approved_at is not null),
        jsonb_build_object('outcome', 'incomplete', 'eligibility_text_resolved', false, 'approved', false, 'rule_id', p_id,
                           'why', 'A staff rule on the grant was rejected'), v_me);
    end if;
  end if;
end;
$$;

revoke execute on function public.grant_requirement_decide(bigint, boolean, text) from public, anon;
grant execute on function public.grant_requirement_decide(bigint, boolean, text) to authenticated;

-- As 20261124100106; new: the GR013 belt counts a staff rule rejected since the save only (T26b-a). A drafted rule (document_extract) counts as
-- a staff rule in the GR012 check, and GR012 names both. 42501 for another agency's review (or none); GR004 for staff; GR013 when the record
-- changed after the review was saved or a staff rule was rejected since; GR007 while no source was read, official documents are missing, the
-- eligibility text is unresolved, the review is incomplete or the record was never read in full; GR012 while the agency has a staff or drafted
-- rule on the record waiting for a decision (pending, or approved for an older version). Approving an approved review changes nothing. Audited.
create or replace function public.grant_requirement_review_approve(p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_review public.grant_requirement_reviews;
  v_record public.grant_opportunities;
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
  select o.* into v_record from public.grant_opportunities o where o.id = v_review.opportunity_id for share;
  if v_review.content_hash is distinct from v_record.content_hash then
    raise exception 'This grant changed after the review was saved. Save the review again before approving it.' using errcode = 'GR013';
  end if;
  -- T26b-a: a staff rule rejected since the save (it reopened the review, C-1); a rejected drafted rule asks for no new save
  if exists (select 1 from public.grant_requirements q
             where q.opportunity_id = v_review.opportunity_id and q.owner_agency_id = v_review.owner_agency_id
               and q.origin = 'staff' and q.review_state = 'rejected' and q.reviewed_at >= v_review.reviewed_at) then
    raise exception 'This grant changed after the review was saved. Save the review again before approving it.' using errcode = 'GR013';
  end if;
  if jsonb_array_length(v_review.sources_read) = 0 or v_review.missing_sources <> '[]' or not v_review.eligibility_text_resolved
     or v_review.outcome <> 'complete' or (v_record.source_key = 'grants_gov' and v_record.detail_retrieved_at is null) then
    raise exception 'This review cannot be approved while official documents are missing.' using errcode = 'GR007';
  end if;
  if exists (select 1 from public.grant_requirements q
             where q.opportunity_id = v_review.opportunity_id and q.owner_agency_id = v_review.owner_agency_id
               and q.origin in ('staff', 'document_extract')
               and (q.review_state = 'pending' or (q.review_state = 'approved' and q.approved_hash is distinct from v_review.content_hash))) then
    raise exception 'Approve or reject each staff or drafted rule on this grant before approving the review.' using errcode = 'GR012';
  end if;
  if v_review.approved_at is not null then
    return;
  end if;

  update public.grant_requirement_reviews r set approved_by = v_me, approved_at = now() where r.id = p_id;
  perform private.audit(v_review.owner_agency_id, null, 'grant_requirement_review.approve', 'grant_requirement_review', p_id::text, null,
    jsonb_build_object('opportunity_id', v_review.opportunity_id, 'content_hash', v_review.content_hash), v_me);
end;
$$;

revoke execute on function public.grant_requirement_review_approve(bigint) from public, anon;
grant execute on function public.grant_requirement_review_approve(bigint) to authenticated;
