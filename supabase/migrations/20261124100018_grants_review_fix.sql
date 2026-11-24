-- Grant intelligence Task 22 fix round 1 (review 1: C-1, I-1, I-2, Minors 6, 7, 8; R2). Each function is re-created with its full body and
-- its grants.
--  * C-1 (R2): grant_requirement_decide. Rejecting a staff rule reopens the agency's review of the grant's current version: its eligibility
--    text is unresolved, it is incomplete and it is no longer approved, so the rejected rule's sentence must be resolved again and the review
--    saved again before approval. The reopening is audited (grant_requirement_review.reopen), naming the rule.
--  * C-1 and I-1: grant_requirement_review_approve refuses (1) with GR013 while a staff rule of the agency on the grant was rejected after
--    the review was saved ("Save the review again"), whatever its stored flags say, and (2) with GR007 unless the review is complete (every
--    source read, none missing, every sentence resolved), as before for the other GR007 cases.
--  * I-2: a rejected staff grant's notice tells its author to add it again with the correction (findDuplicates no longer matches it).
--  * Minor 7: private.grant_review_notify tells nobody of their own action.
--  * Minor 6: private.grant_staff_recheck_notices leaves out those already told before its 500 limit, so it never stalls behind them.
--  * Minor 8: public.grant_review_counts no longer counts the rules and reviews of a rejected staff grant.

-- ---------------------------------------------------------------- C-1: a rejected rule reopens its grant's review

-- As 20261124100017_grants_review_notices.sql; new: a rejection reopens the agency's review of the grant's current version (C-1), audited.
-- 42501 for another agency's rule (or none); 22023 for a source-field rule, one decided for this version, no decision or a rejection without
-- a note; GR004 for staff. Audited with the rule, the decision and the note.
create or replace function public.grant_requirement_decide(p_id bigint, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_before text;
  v_state text;
  v_opportunity bigint;
  v_hash text;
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
  where q.id = p_id and o.id = q.opportunity_id and q.origin = 'staff'
    and (q.review_state = 'pending' or (q.review_state = 'approved' and q.approved_hash is distinct from o.content_hash))
  returning q.opportunity_id, o.content_hash into v_opportunity, v_hash;
  if not found then
    raise exception 'Only a pending staff rule is approved or rejected.' using errcode = '22023';
  end if;
  perform private.audit(v_agency, null, 'grant_requirement.decide', 'grant_requirement', p_id::text, jsonb_build_object('review_state', v_before),
    jsonb_build_object('review_state', v_state, 'note', nullif(btrim(p_note), '')), v_me);

  -- C-1 (R2): the sentence the rule resolved is open again; the review waits for a new save, then a new approval
  if not p_approve then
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

-- As 20261124100015_grants_applications.sql; new: GR013 also while a staff rule of the agency on the grant was rejected after the review was
-- saved (C-1), and GR007 also for a review that is not complete (I-1). 42501 for another agency's review (or none); GR004 for staff; GR013
-- when the record changed after the review was saved or a rule was rejected since; GR007 while no source was read, official documents are
-- missing, the eligibility text is unresolved or the review is incomplete; GR012 while the agency has a staff rule on the record waiting for
-- a decision (pending, or approved for an older version). Approving an approved review changes nothing. Audited.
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
  if exists (select 1 from public.grant_requirements q
             where q.opportunity_id = v_review.opportunity_id and q.owner_agency_id = v_review.owner_agency_id and q.origin = 'staff'
               and q.review_state = 'rejected' and q.reviewed_at > v_review.reviewed_at) then
    raise exception 'This grant changed after the review was saved. Save the review again before approving it.' using errcode = 'GR013';
  end if;
  if jsonb_array_length(v_review.sources_read) = 0 or v_review.missing_sources <> '[]' or not v_review.eligibility_text_resolved
     or v_review.outcome <> 'complete' then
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

revoke execute on function public.grant_requirement_review_approve(bigint) from public, anon;
grant execute on function public.grant_requirement_review_approve(bigint) to authenticated;

-- ---------------------------------------------------------------- who is told

-- As 20261124100017_grants_review_notices.sql; new: the person whose action it reports is never told of it (Minor 7). No API role calls it.
create or replace function private.grant_review_notify(p_agency_id bigint, p_users uuid[], p_text text, p_path text, p_key text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.grant_notify(x.c, array[x.u], p_text, '/clients/' || x.c || '/grants' || p_path, p_key)
  from (select y.u, private.grant_agency_client(p_agency_id, y.u) as c
        from (select distinct unnest(p_users) as u) y
        where y.u is not null and y.u is distinct from (select auth.uid())) x
  where x.c is not null;
end;
$$;

-- As 20261124100017_grants_review_notices.sql; new: a rejected grant's author is told to add it again with the correction (I-2).
create or replace function private.grant_review_notices() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_title text;
begin
  if tg_table_name = 'grant_opportunities' then
    v_title := left(btrim(new.title), 150);
    if tg_op = 'INSERT' then
      perform private.grant_review_notify(new.owner_agency_id, private.grant_agency_admins(new.owner_agency_id),
        'A grant is waiting for review: ' || v_title || '.', '/review', 'grant_review:grant:' || new.id);
    else
      perform private.grant_review_notify(new.owner_agency_id, array[new.created_by],
        v_title || ' was rejected in review. Open it to read the reviewer''s note, then add it again with the correction.', '/' || new.id,
        'grant_review:grant_rejected:' || new.id);
    end if;
  elsif tg_table_name = 'grant_requirements' then
    v_title := (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = new.opportunity_id);
    perform private.grant_review_notify(new.owner_agency_id, array[new.created_by],
      'A rule you wrote for ' || v_title || ' was rejected. Its requirement review shows why.', '/' || new.opportunity_id || '/requirements',
      'grant_review:rule_rejected:' || new.id);
  else
    v_title := (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = new.opportunity_id);
    perform private.grant_review_notify(new.owner_agency_id, private.grant_agency_admins(new.owner_agency_id),
      'A requirement review is waiting for approval: ' || v_title || '.', '/review', 'grant_review:review:' || new.id);
  end if;
  return null;
exception when others then
  raise warning 'grant_review_notices: % % not reported: %', tg_table_name, new.id, sqlstate;
  return null;
end;
$$;

-- As 20261124100017_grants_review_notices.sql; new: those already told for their due date are left out before the 500 limit (Minor 6).
create or replace function private.grant_staff_recheck_notices() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v record;
  v_n int := 0;
begin
  for v in
    select o.id, o.owner_agency_id, o.created_by, o.title, 'grant_review:recheck:' || o.id || ':' || (o.recheck_due at time zone 'UTC')::date as key
    from public.grant_opportunities o
    where o.source_key = 'staff' and o.review_state = 'approved' and o.recheck_due <= now() and o.created_by is not null
      and not exists (select 1 from public.notifications n
                      where n.user_id = o.created_by
                        and n.engine_key = 'grant_review:recheck:' || o.id || ':' || (o.recheck_due at time zone 'UTC')::date || ':' || o.created_by)
    order by o.recheck_due, o.id
    limit 500
  loop
    perform private.grant_review_notify(v.owner_agency_id, array[v.created_by],
      left(btrim(v.title), 150) || ' is due for its 30-day re-check. Check its official page; an owner or admin approves it again on Review.',
      '/' || v.id, v.key);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

revoke execute on function private.grant_review_notify(bigint, uuid[], text, text, text), private.grant_review_notices(), private.grant_staff_recheck_notices()
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the Review menu's count

-- As 20261124100017_grants_review_notices.sql; new: the rules and reviews of a rejected staff grant no longer count (Minor 8). 42501 for a
-- client the caller does not reach; GR004 for staff.
create or replace function public.grant_review_counts(p_client_id bigint) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_agency bigint;
begin
  select c.agency_id into v_agency from public.clients c where c.id = p_client_id and c.id in (select private.accessible_client_ids());
  if not found then
    raise exception 'client not found' using errcode = '42501';
  end if;
  if not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  return jsonb_build_object(
    'grants', (select count(*) from public.grant_opportunities o where o.owner_agency_id = v_agency and o.review_state = 'pending'),
    'rules', (select count(*) from public.grant_requirements q join public.grant_opportunities o on o.id = q.opportunity_id
              where q.owner_agency_id = v_agency and q.origin = 'staff' and o.review_state is distinct from 'rejected'
                and (q.review_state = 'pending' or (q.review_state = 'approved' and q.approved_hash is distinct from o.content_hash))),
    'reviews', (select count(*) from public.grant_requirement_reviews r
                join public.grant_opportunities o on o.id = r.opportunity_id and o.content_hash = r.content_hash
                where r.owner_agency_id = v_agency and r.approved_at is null and o.review_state is distinct from 'rejected'),
    'rechecks', (select count(*) from public.grant_opportunities o
                 where o.owner_agency_id = v_agency and o.review_state = 'approved' and o.recheck_due <= now()),
    'disposals', (select count(*) from public.grant_retention_documents(p_client_id) d where d.due));
end;
$$;

revoke execute on function public.grant_review_counts(bigint) from public, anon, service_role;
grant execute on function public.grant_review_counts(bigint) to authenticated;
