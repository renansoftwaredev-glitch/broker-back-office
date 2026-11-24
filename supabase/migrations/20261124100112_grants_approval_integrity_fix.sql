-- Grant intelligence Phase 3 Task 28a fix round 1 (task-28a-review.md I-A and M-1; ruling T28a-a). 20261124100111 is unchanged; each function
-- re-created here carries its full body from its newest migration with only the changes named, its security settings, revokes and grants.
--  * grant_profile_review_save (as 2810): a non-empty `removed` is refused (22023). A statement is removed only with Remove
--    (grant_profile_item_remove), which resets the agency's drafted rules from it, so no member path hides a statement while its approved rule
--    keeps counting. The stored removals are kept as they are, and the audit counts them.
--  * private.grant_drafted_rules_reset (as 2810): a version that is no longer ready states nothing, so every approved rule goes back to pending.
--  * grant_profile_supersede (as 20261124100057): superseding the grant's ready version resets every agency's drafted rules against the grant's
--    ready version left, or against none, so a later caller cannot leave a stale approved rule counting.

-- As 20261124100111; new: a version that is not ready (superseded, or still building) states nothing (grant_profile_supersede passes one).
-- Otherwise as 2810: p_agency_id's drafted rules on p_profile_id's grant whose statement (the same kind, rule and quote) that version, as the
-- agency keeps it (private.grant_profile_drafts, the one definition of "the same statement"), no longer states. An approved one goes back to
-- pending with the note "The funder research changed. Check this rule again."; a rejected or pending one keeps its state and gets the note
-- (T25-b N-2). With p_quote, only the rules of that one statement (p_kind, p_rule, p_quote: the one staff removed), so a rule a person approved
-- again after its statement left is not reset by an unrelated removal. A live grant never resets for research that is not live (T25-b N-1).
-- When an approved rule went back, the agency's owners and admins are told "Some drafted rules need checking again: the funder research
-- changed." (never the person acting, private.grant_review_notify); the re-check trigger (grant_requirements_recheck) re-checks the agency's
-- open applications, where a pending rule gives NEEDS VERIFICATION. Returns how many went back. No API role calls it.
create or replace function private.grant_drafted_rules_reset(p_profile_id bigint, p_agency_id bigint, p_kind text default null, p_rule jsonb default null,
                                                             p_quote text default null) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_prof public.grant_funder_profiles;
  v_note constant text := 'The funder research changed. Check this rule again.';
  v_reset int;
begin
  select f.* into v_prof from public.grant_funder_profiles f where f.id = p_profile_id;
  if not found or (v_prof.data_origin <> 'live' and (select o.data_origin from public.grant_opportunities o where o.id = v_prof.opportunity_id) = 'live') then
    return 0;
  end if;
  update public.grant_requirements q
  set review_state = 'pending', approved_hash = null, review_note = v_note
  where q.opportunity_id = v_prof.opportunity_id and q.owner_agency_id = p_agency_id and q.origin = 'document_extract' and q.review_state = 'approved'
    and (p_quote is null or (q.kind = p_kind and q.rule = p_rule and q.requirement_text = p_quote))
    and not (v_prof.status = 'ready' and exists (select 1 from private.grant_profile_drafts(p_profile_id, p_agency_id) d
                                                 where d.kind = q.kind and d.rule = q.rule and d.quote = q.requirement_text));
  get diagnostics v_reset = row_count;
  update public.grant_requirements q
  set review_note = v_note
  where q.opportunity_id = v_prof.opportunity_id and q.owner_agency_id = p_agency_id and q.origin = 'document_extract'
    and q.review_state in ('rejected', 'pending') and q.review_note is distinct from v_note
    and (p_quote is null or (q.kind = p_kind and q.rule = p_rule and q.requirement_text = p_quote))
    and not (v_prof.status = 'ready' and exists (select 1 from private.grant_profile_drafts(p_profile_id, p_agency_id) d
                                                 where d.kind = q.kind and d.rule = q.rule and d.quote = q.requirement_text));
  if v_reset > 0 then
    perform private.grant_review_notify(p_agency_id, private.grant_agency_admins(p_agency_id),
      'Some drafted rules need checking again: the funder research changed.',
      '/' || v_prof.opportunity_id || '/requirements', 'grant_review:drafted_rules_reset:' || p_profile_id);
  end if;
  return v_reset;
end;
$$;
revoke execute on function private.grant_drafted_rules_reset(bigint, bigint, text, jsonb, text) from public, anon, authenticated, service_role;

-- As 20261124100057; new (ruling T28a-a, Minor): when a version stops being current, every agency's drafted rules on its grant are reset
-- against the grant's ready version left, or, with none, against this one, which then states nothing (private.grant_drafted_rules_reset).
-- A version stops being current (its documents went, or a refresh replaces it). Superseding a superseded one changes nothing.
create or replace function public.grant_profile_supersede(p_profile_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_opportunity bigint;
  v_ready bigint;
begin
  if not exists (select 1 from public.grant_funder_profiles f where f.id = p_profile_id) then
    raise exception 'No such funder research.' using errcode = 'P0002';
  end if;
  update public.grant_funder_profiles f set status = 'superseded' where f.id = p_profile_id and f.status <> 'superseded'
  returning f.opportunity_id into v_opportunity;
  if v_opportunity is not null then
    select f.id into v_ready from public.grant_funder_profiles f where f.opportunity_id = v_opportunity and f.status = 'ready'
    order by f.version desc limit 1;
    perform private.grant_drafted_rules_reset(coalesce(v_ready, p_profile_id), a.agency_id)
    from (select distinct q.owner_agency_id as agency_id from public.grant_requirements q
          where q.opportunity_id = v_opportunity and q.origin = 'document_extract') a;
  end if;
end;
$$;
revoke execute on function public.grant_profile_supersede(bigint) from public, anon, authenticated;
grant execute on function public.grant_profile_supersede(bigint) to service_role;

-- As 20261124100111; new (ruling T28a-a I-A): p.removed must be empty or left out (22023): a statement is removed only with Remove
-- (grant_profile_item_remove), which resets the agency's drafted rules from it. The stored removals are kept as they are, and the audit counts
-- them. Otherwise as 2810: the notice to the agency's owners and admins after the save; the share lock on the profile before the insert or
-- update. The caller's agency's review of one version (§8.3 step 2). p: licence_checked (each source is the funder's own document), and
-- removed (empty). Saving again keeps every removal, takes the new licence answer and clears the approval; reviewed_at is clock_timestamp(), so
-- an approval can tell a statement added or removed after the save from one before it. Any staff member. P0002 for another agency's private
-- research, GR033 for a version no longer current. Returns its id.
create or replace function public.grant_profile_review_save(p_profile_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_prof public.grant_funder_profiles := private.grant_profile_reach(p_profile_id, v_agency);
  v_removed jsonb := coalesce(p -> 'removed', '[]');
  v_id bigint;
  v_kept int;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in ('removed', 'licence_checked'))
     or jsonb_typeof(v_removed) <> 'array' or jsonb_array_length(v_removed) > 0
     or jsonb_typeof(coalesce(p -> 'licence_checked', 'false')) <> 'boolean' then
    raise exception 'A review saves whether each source is the funder''s own document. Remove a statement with Remove.' using errcode = '22023';
  end if;

  -- for share: item_add and item_remove lock the profile for update, so none of them runs while this save does (N-1, N-2)
  perform 1 from public.grant_funder_profiles f where f.id = v_prof.id for share;
  insert into public.grant_profile_reviews as r (owner_agency_id, profile_id, inputs_hash, removed_item_ids, removed_notes, licence_checked,
                                                 reviewed_by, reviewed_at)
  values (v_agency, v_prof.id, v_prof.inputs_hash, '{}', '{}', coalesce((p ->> 'licence_checked')::boolean, false), (select auth.uid()), clock_timestamp())
  on conflict (owner_agency_id, profile_id) do update
    set inputs_hash = excluded.inputs_hash, licence_checked = excluded.licence_checked, reviewed_by = excluded.reviewed_by,
        reviewed_at = excluded.reviewed_at, approved_by = null, approved_at = null
  returning r.id, cardinality(r.removed_item_ids) into v_id, v_kept;
  perform private.audit(v_agency, null, 'grant_profile_review.save', 'grant_profile_review', v_id::text, null,
    jsonb_build_object('profile_id', v_prof.id, 'opportunity_id', v_prof.opportunity_id, 'removed', v_kept,
                       'licence_checked', coalesce((p ->> 'licence_checked')::boolean, false)), (select auth.uid()));
  -- Task 26b (spec §15.2): the saved review waits for the agency's owners and admins, who approve it on the Funder research page
  perform private.grant_review_notify(v_agency, private.grant_agency_admins(v_agency),
    'Funder research for ' || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = v_prof.opportunity_id)
      || ' is waiting for your approval',
    '/' || v_prof.opportunity_id || '/research', 'grant_review:research:' || v_prof.id);
  return v_id;
end;
$$;
revoke execute on function public.grant_profile_review_save(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_profile_review_save(bigint, jsonb) to authenticated;
