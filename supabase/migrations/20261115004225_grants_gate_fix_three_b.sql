-- Grant intelligence Phase 3 Task 42c, part 4 (gate-3c-review.md M-6, M-7; carry T32). 20261115004220 is unchanged; each function re-created
-- here carries its full newest body with only the change named, its security settings, revokes and grants.
--  * private.grant_consent_in_force (from 20261115003900): callable by Task 51's packet (grant_packet_flags, security invoker, granted to
--    authenticated; plan Task 51), without telling a caller about consents of a workspace they do not reach (M-6).
--  * private.grant_requirement_briefs_stale (new) and its trigger on grant_requirements: a rule a brief cites, rejected or decided again,
--    makes the ready and approved briefs citing it stale and tells the workspace's assigned staff, as the other inputs do (M-7).
--  * private.grant_research_daily (from 20261115001810): a rule that opens drafting whose source's licence term ended by date is marked,
--    and the agency's owners and admins are told once (carry T32).

-- ---------------------------------------------------------------- the consent check fits the invoker packet (M-6)

-- As 20261115003900; new (Task 42c, Gate 3C M-6): execute is granted to authenticated, so Task 51's packet (grant_packet_flags, security
-- invoker) can call it, and a member's call answers only for a document of a workspace they reach (private.grant_workspace_ids, the readers
-- of grant_document_consents), so it never tells a caller of another workspace's consents. With no member session (a definer the worker
-- runs) the reach is not asked. Members have no usage on private, so an invoker caller needs a body bound when it is made (language sql,
-- begin atomic). Otherwise as 3900 (ruling T39-c): whether an unrevoked permission for this document and purpose is in force: one for future
-- applications, or one for this application only when it is p_application_id (no application: future applications only). A disposed
-- document's permission never is (the vault marks it disposed; its link stays).
create or replace function private.grant_consent_in_force(p_document_id bigint, p_purpose text, p_application_id bigint default null) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.grant_document_consents c
    join public.grant_documents g on g.id = c.document_id
    join public.vault_documents d on d.client_id = g.client_id and d.id = g.vault_document_id
    where c.document_id = p_document_id and c.purpose = p_purpose and c.revoked_at is null and d.status = 'stored'
      and (c.scope = 'future_applications' or c.application_id = p_application_id)
      and ((select auth.uid()) is null or g.workspace_id = any (array(select private.grant_workspace_ids()))));
$$;
revoke execute on function private.grant_consent_in_force(bigint, text, bigint) from public, anon, authenticated, service_role;
grant execute on function private.grant_consent_in_force(bigint, text, bigint) to authenticated;

-- ---------------------------------------------------------------- a cited rule rejected or decided again (M-7)

-- Task 42c (Gate 3C M-7): a rule a brief cites (a reference of a claim not removed) that was approved is rejected or set back to pending, or
-- decided again: approved for another version of the grant (approved_hash), or its kind, rule, words or severity changed. The ready and
-- approved briefs citing it are stale and the workspace's assigned staff told once per change (private.grant_briefs_stale, the staleness
-- helper of 20261115003200). No API role calls it.
create function private.grant_requirement_briefs_stale() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.grant_briefs_stale(array(
      select distinct r.brief_id from public.grant_brief_claim_refs r join public.grant_brief_claims c on c.id = r.claim_id
      where r.kind = 'requirement' and r.requirement_id = new.id and c.removed_at is null),
    case when new.review_state = 'approved' then 'A rule this brief cites was decided again.' else 'A rule this brief cites is no longer approved.' end,
    'grant_brief_stale:rule:' || new.id || ':'
      || md5(concat_ws('|', new.review_state, new.approved_hash, new.kind, new.rule::text, new.requirement_text, new.severity)));
  return null;
end;
$$;
revoke execute on function private.grant_requirement_briefs_stale() from public, anon, authenticated, service_role;
create trigger grant_requirements_briefs_stale after update of review_state, approved_hash, kind, rule, requirement_text, severity
  on public.grant_requirements
  for each row when (old.review_state = 'approved' and (new.review_state is distinct from old.review_state or new.approved_hash is distinct from old.approved_hash
                     or new.kind is distinct from old.kind or new.rule is distinct from old.rule
                     or new.requirement_text is distinct from old.requirement_text or new.severity is distinct from old.severity))
  execute function private.grant_requirement_briefs_stale();

-- ---------------------------------------------------------------- a licence term that ended by date (carry T32)

-- As 20261115001810; new (Task 42c, carry T32): first, a rule that opens drafting whose cited document's licence term ended by date is marked
-- (source_changed_at) and its agency's owners and admins are told once. Otherwise as 1810: neither branch queues an open_licence item with an
-- empty or null scope.
create or replace function private.grant_research_daily() returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_docs boolean := private.grant_source_usable('official_documents');
  v_awards boolean := private.grant_source_usable('usaspending');
begin
  -- Task 42c (carry T32): a rule that opens drafting (allowed, disclosure_required, disclosure_encouraged) whose cited document's licence
  -- term ended by date, with no row changed, is marked as its source no longer holding it (the drafting gate already leaves it out by the
  -- date, Task 32 I-2), and the owners and admins of the agency of each approved one are told. The mark is the "once": a term moved later
  -- clears it through grant_ai_rules_source_check, so a later end tells again.
  for r in
    with ended as (
      update public.grant_ai_use_rules u set source_changed_at = now()
      from public.grant_knowledge_items i
      where i.id = u.item_id and u.superseded_at is null and u.source_changed_at is null
        and u.rule in ('disclosure_required', 'disclosure_encouraged', 'allowed') and i.licence_expires_on < current_date
      returning u.approved_at, coalesce(u.owner_agency_id, private.platform_agency_id()) as agency, i.id as item_id, i.opportunity_id
    )
    select distinct e.agency, e.item_id, e.opportunity_id from ended e where e.approved_at is not null
  loop
    perform private.grant_review_notify(r.agency, private.grant_agency_admins(r.agency), 'An AI rule needs checking: its source document''s licence has ended.',
      case when r.opportunity_id is null then '/sources' else '/' || r.opportunity_id || '/research' end, 'grant_ai_rule_licence:' || r.item_id);
  end loop;

  -- carry 18 (T5-a M7): text a licence no longer lets us store (its term ended): the hashes, offsets and headings stay
  update public.grant_knowledge_sections s set text = null
  from public.grant_knowledge_items i
  where s.item_id = i.id and s.text is not null and not private.grant_knowledge_allows(i, 'store');
  update public.grant_knowledge_versions v set text_stored = false
  from public.grant_knowledge_items i
  where v.item_id = i.id and v.text_stored and not private.grant_knowledge_allows(i, 'store');

  for r in
    -- the open applications (spec §6.7: the oldest one's client pays for a scheduled refresh of its grant)
    with open_app as (
      select a.opportunity_id, a.client_id, c.agency_id, a.created_at, a.id
      from public.grant_applications a
      join public.grant_workspaces w on w.id = a.workspace_id
      join public.clients c on c.id = a.client_id
      where private.grant_stage_open(a.stage) and w.status = 'active' and c.deleted_at is null
    ),
    docs as (
      -- a grant's own documents due a check: past their next check, or with none (never checked while the grant was pursued: never fetched,
      -- fetched before the platform owner approved the source, or checked while it had no open application); under the oldest open
      -- application whose client's agency can see the item (M-6)
      select distinct on (i.id) 'fetch_official_document' as kind, jsonb_build_object('item_id', i.id) as payload, a.client_id,
             'fetch_doc:' || i.id as dedupe_key
      from public.grant_knowledge_items i
      join open_app a on a.opportunity_id = i.opportunity_id and (i.owner_agency_id is null or i.owner_agency_id = a.agency_id)
      where v_docs and i.scope = 'program' and i.source_url is not null and i.licence_status not in ('link_only', 'excluded')
        and not (i.licence_status = 'open_licence' and coalesce(cardinality(i.licence_scope), 0) = 0) -- Gate 3A M-2: link only
        and i.doc_type not in ('sample_application', 'playbook') and i.revoked_at is null
        and (i.licence_expires_on is null or i.licence_expires_on >= current_date)
        and (i.next_check_at is null or i.next_check_at <= now())
      order by i.id, a.created_at, a.id
    ),
    shared as (
      -- T13-b: reviewed shared items (global, funder) past their next check, or checked before the source was approved, that may be
      -- retrieved; no client (a fetch makes no model call)
      select 'fetch_official_document' as kind, jsonb_build_object('item_id', i.id) as payload, null::bigint as client_id,
             'fetch_doc:' || i.id as dedupe_key
      from public.grant_knowledge_items i
      where v_docs and i.scope in ('global', 'funder') and i.reviewed_by is not null and i.source_url is not null
        and (i.next_check_at <= now() or (i.next_check_at is null and i.last_check_code = 'source_not_approved'))
        and i.licence_status not in ('link_only', 'excluded') and i.doc_type not in ('sample_application', 'playbook') and i.revoked_at is null
        and not (i.licence_status = 'open_licence' and coalesce(cardinality(i.licence_scope), 0) = 0) -- Gate 3A M-2: link only
        and (i.licence_expires_on is null or i.licence_expires_on >= current_date)
    ),
    listings as (
      -- each listing (NN.NNN, as USAspending and grant_award_listings write one) once, under the oldest open application holding it
      select distinct on (x.listing) x.listing, a.client_id
      from open_app a
      join public.grant_opportunities o on o.id = a.opportunity_id
      cross join lateral unnest(o.assistance_listings) x (listing)
      where v_awards and x.listing ~ '^[0-9]{2}\.[0-9]{3}$'
      order by x.listing, a.created_at, a.id
    )
    select d.kind, d.payload, d.client_id, d.dedupe_key from docs d
    union all
    select s.kind, s.payload, s.client_id, s.dedupe_key from shared s
    union all
    -- AWARD_REFRESH_DAYS: a listing's awards are read again 30 days after its last pass finished, once no step of a pass is still going
    select 'sync_awards', jsonb_build_object('listing', l.listing, 'phase', 'list', 'n', 0), l.client_id, 'sync_awards:' || l.listing || ':list:0'
    from listings l
    left join public.grant_award_listings g on g.listing = l.listing
    where (g.detail_done_at is null or g.detail_done_at < now() - interval '30 days')
      and not exists (select 1 from public.grant_jobs j
                      where j.kind = 'sync_awards' and j.status in ('queued', 'running') and j.payload ->> 'listing' = l.listing)
  loop
    -- a job holding the key (queued or running) is returned instead, so a second run the same day adds none
    perform private.grant_job_enqueue(r.kind, r.payload, r.client_id, r.dedupe_key, now());
  end loop;
end;
$$;
revoke execute on function private.grant_research_daily() from public, anon, authenticated, service_role;

