-- Grant intelligence Phase 3 Task 25, fix round 1 (task-25-review.md I-1, I-2, Minor; ruling T25-a). 20261124100106 is unchanged; each
-- function re-created here carries its full body with only the changes named, its security settings, revokes and grants.
--  * I-1: grant_review_counts' research_waiting counts only research the agency can act on: a ready profile it has not approved, on a grant
--    where it has an open application, or that it has saved a review of. Another agency's research on a grant it does not work on is not
--    counted.
--  * I-2: when an agency approves a version, each of its drafted rules on the grant whose statement (the same kind, rule and quote) is not
--    among that version's kept eligibility statements goes back to pending, approved or rejected, with the note "The funder research
--    changed. Check this rule again." A rule whose statement is still there is left alone. A statement staff remove after an approval clears
--    it (T22), so the next approval does the same. A pending rule never makes a decision INELIGIBLE (rule_pending gives NEEDS VERIFICATION).
--  * Minor (test data): research whose data_origin is not its grant's drafts and resets nothing.
--  * private.grant_profile_drafts: the drafted rules of one version as one agency kept it, read by both the reset and the insert, so the two
--    always agree on what "the same statement" is.

-- The rules p_agency_id's approval of p_profile_id drafts: each eligibility statement the agency kept (its own included; a removed one, and
-- any whose builds_on chain reaches one, left out), an official requirement with its quote. A kind spec §8.3 does not map, or a value that
-- does not fit its kind (private.grant_rule_fits), is `other` with no parameters. As 20261124100106's insert. No API role calls it.
create function private.grant_profile_drafts(p_profile_id bigint, p_agency_id bigint)
returns table (item_id bigint, kind text, rule jsonb, quote text, citation_url text, citation_section text)
language sql stable set search_path = ''
as $$
  select i.id, case when d.fits then i.value ->> 'kind' else 'other' end, case when d.fits then i.value -> 'rule' else '{}'::jsonb end, i.quote,
         coalesce(k.source_url, o.official_url), left(concat_ws(', ', coalesce(nullif(btrim(s.heading), ''), k.title), 'page ' || i.page), 300)
  from public.grant_funder_profiles f
  join public.grant_opportunities o on o.id = f.opportunity_id
  cross join lateral public.grant_profile_visible_items(f.id, p_agency_id) i
  join public.grant_knowledge_sections s on s.id = i.section_id
  join public.grant_knowledge_items k on k.id = s.item_id
  cross join lateral (select private.grant_rule_fits(i.value ->> 'kind', i.value -> 'rule') as fits) d
  where f.id = p_profile_id and i.part = 'eligibility' and i.claim_type = 'official_requirement';
$$;
revoke execute on function private.grant_profile_drafts(bigint, bigint) from public, anon, authenticated, service_role;

-- As 20261124100106; new (I-2, test data): only research of its grant's own data_origin drafts; before the insert, each of the agency's
-- drafted rules on the grant whose statement this version does not keep goes back to pending with its note; the audit records how many were
-- drafted and reset, and the owners and admins are told when either happened. The rules come from private.grant_profile_drafts. A share lock
-- on the profile, so no statement is added or removed while the approval runs, and GR033 when the agency added or removed a statement after
-- the review was saved. An owner or admin approves the caller's agency's saved review (§8.3 step 3; self-approval allowed, both people
-- recorded). GR004 for staff; 22023 before a review is saved; GR033 when the research changed after the review was saved. Approving an
-- approved review changes nothing. The assigned staff of the agency's open applications on the grant are told.
create or replace function public.grant_profile_review_approve(p_profile_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_prof public.grant_funder_profiles := private.grant_profile_reach(p_profile_id, v_agency);
  v_review public.grant_profile_reviews;
  v_drafted int := 0;
  v_reset int := 0;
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

  update public.grant_profile_reviews r set approved_by = (select auth.uid()), approved_at = now() where r.id = v_review.id;
  -- test data never drafts a live grant's rules, nor resets them (the reverse cannot arise: a test grant's research is test data)
  if v_prof.data_origin = (select o.data_origin from public.grant_opportunities o where o.id = v_prof.opportunity_id) then
    -- I-2: a rule whose statement this version no longer keeps waits for a person again; its decision is not carried over
    update public.grant_requirements q
    set review_state = 'pending', approved_hash = null, review_note = 'The funder research changed. Check this rule again.'
    where q.opportunity_id = v_prof.opportunity_id and q.owner_agency_id = v_agency and q.origin = 'document_extract'
      and (q.review_state <> 'pending' or q.review_note is distinct from 'The funder research changed. Check this rule again.')
      and not exists (select 1 from private.grant_profile_drafts(v_prof.id, v_agency) d
                      where d.kind = q.kind and d.rule = q.rule and d.quote = q.requirement_text);
    get diagnostics v_reset = row_count;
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
                       'rules_drafted', v_drafted, 'rules_reset', v_reset), (select auth.uid()));
  perform private.grant_profile_notify(v_prof.opportunity_id, v_agency,
    'Funder research for ' || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = v_prof.opportunity_id) || ' is approved',
    'grant_profile_approved:' || v_prof.id);
  -- carry 5: the agency's owners and admins decide the drafted rules in the requirement review
  if v_drafted + v_reset > 0 then
    perform private.grant_review_notify(v_agency, private.grant_agency_admins(v_agency),
      'Eligibility rules drafted from the funder research for '
        || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = v_prof.opportunity_id) || ' are waiting for review.',
      '/' || v_prof.opportunity_id || '/requirements', 'grant_review:drafted_rules:' || v_prof.id);
  end if;
end;
$$;
revoke execute on function public.grant_profile_review_approve(bigint) from public, anon, service_role;
grant execute on function public.grant_profile_review_approve(bigint) to authenticated;

-- As 20261124100106; new (I-1): research_waiting counts a ready profile the agency has not approved for its current statements only where
-- the agency can act on it: an open application of the agency on the grant (an active workspace, a live client), or a review of it the
-- agency has saved. A rejected staff grant's research is still left out, as the other counts leave it out. 42501 for a client the caller
-- does not reach; GR004 for staff.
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
              where q.owner_agency_id = v_agency and q.origin in ('staff', 'document_extract') and o.review_state is distinct from 'rejected'
                and (q.review_state = 'pending' or (q.review_state = 'approved' and q.approved_hash is distinct from o.content_hash))),
    'reviews', (select count(*) from public.grant_requirement_reviews r
                join public.grant_opportunities o on o.id = r.opportunity_id and o.content_hash = r.content_hash
                where r.owner_agency_id = v_agency and r.approved_at is null and o.review_state is distinct from 'rejected'),
    'rechecks', (select count(*) from public.grant_opportunities o
                 where o.owner_agency_id = v_agency and o.review_state = 'approved' and o.recheck_due <= now()),
    'disposals', (select count(*) from public.grant_retention_documents(p_client_id) d where d.due),
    'judgements', (select count(*) from public.grant_judgements_waiting(p_client_id, null)),
    'research_waiting', (select count(*) from public.grant_funder_profiles f join public.grant_opportunities o on o.id = f.opportunity_id
                         where f.status = 'ready' and (o.owner_agency_id is null or o.owner_agency_id = v_agency)
                           and o.review_state is distinct from 'rejected'
                           and not exists (select 1 from public.grant_profile_reviews r
                                           where r.profile_id = f.id and r.owner_agency_id = v_agency and r.approved_at is not null
                                             and r.inputs_hash = f.inputs_hash)
                           and (exists (select 1 from public.grant_profile_reviews r
                                        where r.profile_id = f.id and r.owner_agency_id = v_agency and r.reviewed_at is not null)
                                or exists (select 1 from public.grant_applications a
                                           join public.grant_workspaces w on w.id = a.workspace_id
                                           join public.clients c on c.id = a.client_id
                                           where a.opportunity_id = o.id and c.agency_id = v_agency and private.grant_stage_open(a.stage)
                                             and w.status = 'active' and c.deleted_at is null))));
end;
$$;

revoke execute on function public.grant_review_counts(bigint) from public, anon, service_role;
grant execute on function public.grant_review_counts(bigint) to authenticated;
