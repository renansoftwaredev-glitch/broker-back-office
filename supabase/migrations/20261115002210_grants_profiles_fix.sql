-- Grant intelligence Phase 3 Task 22, fix round 1 (task-22-review.md; ruling T22-a). 20261115002200 is unchanged; each function re-created
-- here carries its full body with only the changes named, its security settings, revokes and grants.
--  * I-1: approval sees every staff change since the review was saved. grant_profile_reviews.changed_at records when the agency last added
--    or removed a statement of the version (clock_timestamp, so two writes in one transaction still order); review_save records reviewed_at
--    the same way. grant_profile_review_approve takes a share lock on the profile (item_add and item_remove lock it for update, so neither runs
--    while an approval does) and raises GR033 when changed_at is later than reviewed_at: a statement added or removed after the save. As
--    grant_requirement_review_approve's GR013 for a rule decided after its review's save (20261114002500:183-192). item_add now marks and
--    clears the agency's review whether or not it was approved, so no approval can land between the check and the clear.
--  * M-4: grant_profile_save refuses (22023) research that names no document version, or a version that is not of the grant's own documents
--    or its funder's (the documents a statement may cite: shared, or the grant's own agency's).
--  * M-6: each agency numbers its own statements after the worker's (the position key is per agency), so no gap shows one agency what another
--    added.
--  * M-9: a save that changed nothing tells the requester "Funder research for <grant> was checked again; nothing changed", under the same
--    rule as "is ready to review" (the paying client; for a private grant only a client of its agency).

-- ---------------------------------------------------------------- the columns

alter table public.grant_profile_reviews
  add column changed_at timestamptz; -- when this agency last added or removed a statement of the version; null: never

-- M-6: positions are unique per profile and per owner (the worker's, and each agency's own)
alter table public.grant_profile_items drop constraint grant_profile_items_position_key;
create unique index grant_profile_items_position_key on public.grant_profile_items (profile_id, (coalesce(owner_agency_id, 0)), position);

-- ---------------------------------------------------------------- the worker's save

-- As 20261115002200; new: source_version_ids must name at least one version, each of the grant's own documents or of its funder's (M-4), and
-- the same-hash path tells the requester that nothing changed (M-9). One version of a grant's research and its items, in one transaction.
-- p: opportunity_id, data_origin and items (required); each item: position, origin (extract, code or infer), part, claim_type, text, value,
-- section_id, quote, char_start, char_end, page, occurrences, support, award_ids, n, builds_on_positions (other items of this save, by
-- position; stored as their ids) and confidence. Also source_version_ids (required), source_text_hashes, prompt_versions, sections_read,
-- sections_total, as_of, published_count, inferred_count, dropped_unsupported, dropped_unclear, unclear_items; client_id and requested_by,
-- the requester to tell.
-- Refused: versions read that are none, or not of the grant's own or its funder's documents (22023); a quote from a section that is not of a
-- shared document or of the grant's own agency (22023); a quote its document's licence does not allow, or longer than its max_quote_words
-- (GR032; carry 2: no limit counts as none, but as 0 for a link-only document); a label check (23514); a pattern whose award_ids is not the
-- grant's whole linked set (23514); test data outside the seed (GR008).
-- When the items say what the grant's current ready version says (the same inputs_hash) with the same origin, no version is written: that
-- row takes the new source hashes, versions, sections read and award date, its id is returned, so its approvals stand (spec §8.3), and the
-- requester is told "Funder research for <grant> was checked again; nothing changed". Otherwise the new version is ready, the older one
-- superseded, and the requester and the assigned staff of open applications on the grant are told "Funder research for <grant> is ready to
-- review". Returns the profile's id.
create or replace function public.grant_profile_save(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_items jsonb := coalesce(p -> 'items', '[]');
  v_unclear jsonb := coalesce(p -> 'unclear_items', '[]');
  v_grant public.grant_opportunities;
  v_current public.grant_funder_profiles;
  v_bad text;
  v_id bigint;
  v_hash text;
  v_text text;
  v_key text;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'opportunity_id', 'data_origin', 'items', 'source_version_ids', 'source_text_hashes', 'prompt_versions', 'sections_read', 'sections_total',
       'as_of', 'published_count', 'inferred_count', 'dropped_unsupported', 'dropped_unclear', 'unclear_items', 'client_id', 'requested_by'))
     or p ->> 'opportunity_id' is null or jsonb_typeof(v_items) <> 'array' or jsonb_typeof(v_unclear) <> 'array'
     or jsonb_typeof(p -> 'source_version_ids') is distinct from 'array'
     or exists (select 1 from jsonb_array_elements(v_items) e
                where jsonb_typeof(e) <> 'object' or coalesce(e ->> 'origin', '') not in ('extract', 'code', 'infer')
                   or exists (select 1 from jsonb_object_keys(case when jsonb_typeof(e) = 'object' then e else '{}' end) k where k not in (
                        'position', 'origin', 'part', 'claim_type', 'text', 'value', 'section_id', 'quote', 'char_start', 'char_end', 'page',
                        'occurrences', 'support', 'award_ids', 'n', 'builds_on_positions', 'confidence')))
     or exists (select 1 from jsonb_array_elements(v_unclear) u
                where jsonb_typeof(u) <> 'object' or coalesce(u ->> 'answer', '') not in ('no', 'unclear')
                   or not (u ?& array['part', 'text', 'quote', 'section_id'])) then
    raise exception 'Funder research takes its grant, origin, source versions and the worker''s items.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(v_items) e, jsonb_array_elements(coalesce(e -> 'builds_on_positions', '[]')) b
             where b = e -> 'position' or not exists (select 1 from jsonb_array_elements(v_items) o where o -> 'position' = b)) then
    raise exception 'An item builds only on other items of the same research.' using errcode = '22023';
  end if;

  -- one save of a grant's research at a time
  perform pg_advisory_xact_lock(hashtextextended('grant_profile_save', (p ->> 'opportunity_id')::bigint));
  select o.* into v_grant from public.grant_opportunities o where o.id = (p ->> 'opportunity_id')::bigint;
  if not found then
    raise exception 'This grant was not found. Open the Grant Finder again.' using errcode = 'GR021';
  end if;

  -- M-4: the versions read are real ones, of the documents this research may cite (F4: the profile's link to its source rows)
  if jsonb_array_length(p -> 'source_version_ids') = 0 or exists (
       select 1 from jsonb_array_elements_text(p -> 'source_version_ids') x
       where not exists (
         select 1 from public.grant_knowledge_versions v join public.grant_knowledge_items i on i.id = v.item_id
         where v.id = x::bigint and (i.owner_agency_id is null or i.owner_agency_id = v_grant.owner_agency_id)
           and (i.opportunity_id = v_grant.id
                or (i.opportunity_id is null and i.scope in ('global', 'funder')
                    and i.funder_id = any (public.grant_funder_chain(public.grant_funder_of(v_grant.id))))))) then
    raise exception 'Funder research names the versions it read of the grant''s own and its funder''s documents.' using errcode = '22023';
  end if;

  -- every stored quote: its section is of a shared document or of the grant's own agency's, and its licence lets us quote these words
  select case when k.id is null or (k.owner_agency_id is not null and k.owner_agency_id is distinct from v_grant.owner_agency_id) then 'source'
              else 'licence' end
  into v_bad
  from (select e ->> 'section_id' as sid, e ->> 'quote' as q from jsonb_array_elements(v_items) e where e ->> 'quote' is not null
        union all
        select u ->> 'section_id', u ->> 'quote' from jsonb_array_elements(v_unclear) u) x
  left join public.grant_knowledge_sections s on s.id = x.sid::bigint
  left join public.grant_knowledge_items k on k.id = s.item_id
  where k.id is null or (k.owner_agency_id is not null and k.owner_agency_id is distinct from v_grant.owner_agency_id)
     or not private.grant_knowledge_allows(k, 'quote')
     or cardinality(string_to_array(private.grant_fold(x.q), ' '))
        > case when k.licence_status = 'link_only' then coalesce(k.max_quote_words, 0) else k.max_quote_words end
  order by 1 desc
  limit 1;
  if v_bad = 'source' then
    raise exception 'A quote must come from the grant''s own or a shared official document.' using errcode = '22023';
  elsif v_bad = 'licence' then
    raise exception 'This document''s licence does not let us quote these words.' using errcode = 'GR032';
  end if;

  select f.* into v_current from public.grant_funder_profiles f where f.opportunity_id = v_grant.id and f.status = 'ready'
  order by f.version desc limit 1;

  -- the new version (a placeholder hash until its items are in)
  insert into public.grant_funder_profiles (funder_id, opportunity_id, owner_agency_id, version, status, inputs_hash, source_text_hashes,
                                            source_version_ids, prompt_versions, opportunity_hash, sections_read, sections_total, as_of,
                                            published_count, inferred_count, dropped_unsupported, dropped_unclear, unclear_items, data_origin)
  values (public.grant_funder_of(v_grant.id), v_grant.id, v_grant.owner_agency_id,
          coalesce((select max(f.version) from public.grant_funder_profiles f where f.opportunity_id = v_grant.id), 0) + 1, 'building', repeat('0', 64),
          array(select jsonb_array_elements_text(coalesce(p -> 'source_text_hashes', '[]'))),
          array(select jsonb_array_elements_text(p -> 'source_version_ids')::bigint), coalesce(p -> 'prompt_versions', '{}'), v_grant.content_hash,
          coalesce((p ->> 'sections_read')::int, 0), coalesce((p ->> 'sections_total')::int, 0), (p ->> 'as_of')::date,
          coalesce((p ->> 'published_count')::int, 0), coalesce((p ->> 'inferred_count')::int, 0), coalesce((p ->> 'dropped_unsupported')::int, 0),
          coalesce((p ->> 'dropped_unclear')::int, 0), v_unclear, p ->> 'data_origin')
  returning id into v_id;

  -- each item takes its id first, so builds_on is written with the ids of the positions it names in the same statement
  with src as materialized (
    select e, (e ->> 'position')::int as pos, nextval(pg_get_serial_sequence('public.grant_profile_items', 'id')) as new_id
    from jsonb_array_elements(v_items) e
  )
  insert into public.grant_profile_items (id, profile_id, position, origin, part, claim_type, text, value, section_id, quote, char_start, char_end,
                                          page, occurrences, support, award_ids, n, builds_on, confidence)
  overriding system value
  select s.new_id, v_id, s.pos, s.e ->> 'origin', s.e ->> 'part', s.e ->> 'claim_type', s.e ->> 'text', nullif(s.e -> 'value', 'null'::jsonb),
         (s.e ->> 'section_id')::bigint, s.e ->> 'quote', (s.e ->> 'char_start')::int, (s.e ->> 'char_end')::int, (s.e ->> 'page')::int,
         (s.e ->> 'occurrences')::int, s.e ->> 'support', array(select jsonb_array_elements_text(coalesce(s.e -> 'award_ids', '[]'))::bigint),
         (s.e ->> 'n')::int,
         array(select m.new_id from src m
               where m.e -> 'position' in (select jsonb_array_elements(coalesce(s.e -> 'builds_on_positions', '[]'))) order by m.pos),
         s.e ->> 'confidence'
  from src s;

  -- spec §4.4, §9.5: a pattern is computed over the whole retrieved set, never a selection
  if exists (select 1 from public.grant_profile_items i
             where i.profile_id = v_id and i.claim_type = 'historical_pattern'
               and array(select x from unnest(i.award_ids) x order by x)
                   is distinct from array(select l.award_id from public.grant_award_links l where l.opportunity_id = v_grant.id order by l.award_id)) then
    raise exception 'A pattern is computed over every award record linked to the grant, never a selection.' using errcode = '23514';
  end if;

  v_hash := private.grant_profile_inputs_hash(v_id);
  if v_current.id is not null and v_current.inputs_hash = v_hash and v_current.data_origin = p ->> 'data_origin' then
    delete from public.grant_funder_profiles f where f.id = v_id;
    update public.grant_funder_profiles f
    set source_text_hashes = array(select jsonb_array_elements_text(coalesce(p -> 'source_text_hashes', '[]'))),
        source_version_ids = array(select jsonb_array_elements_text(p -> 'source_version_ids')::bigint),
        sections_read = coalesce((p ->> 'sections_read')::int, f.sections_read),
        sections_total = coalesce((p ->> 'sections_total')::int, f.sections_total),
        as_of = coalesce((p ->> 'as_of')::date, f.as_of)
    where f.id = v_current.id;
    v_id := v_current.id;
    v_text := 'Funder research for ' || left(btrim(v_grant.title), 150) || ' was checked again; nothing changed';
    v_key := 'grant_profile_unchanged:' || v_id;
  else
    update public.grant_funder_profiles f set inputs_hash = v_hash, status = 'ready' where f.id = v_id;
    update public.grant_funder_profiles f set status = 'superseded' where f.opportunity_id = v_grant.id and f.status = 'ready' and f.id <> v_id;
    v_text := 'Funder research for ' || left(btrim(v_grant.title), 150) || ' is ready to review';
    v_key := 'grant_profile_ready:' || v_id;
    perform private.grant_profile_notify(v_grant.id, null, v_text, v_key);
  end if;
  -- the requester, under the client that pays (for a private grant, only a client of its own agency)
  perform private.grant_notify(c.id, array[(p ->> 'requested_by')::uuid], v_text, '/clients/' || c.id || '/grants/' || v_grant.id || '/research', v_key)
  from public.clients c
  where c.id = (p ->> 'client_id')::bigint and (v_grant.owner_agency_id is null or c.agency_id = v_grant.owner_agency_id);
  return v_id;
end;
$$;
revoke execute on function public.grant_profile_save(jsonb) from public, anon, authenticated;
grant execute on function public.grant_profile_save(jsonb) to service_role;

-- ---------------------------------------------------------------- member writers (P7)

-- As 20261115002200; new: reviewed_at is clock_timestamp(), so an approval can tell a statement added or removed after the save from one
-- before it (I-1). The caller's agency's review of one version (§8.3 step 2). p: removed (each { item_id, note }: a statement of this version
-- that the agency reads, and why it is wrong; the whole list) and licence_checked (each source is the funder's own document). Saving again
-- replaces the review and clears its approval. Any staff member. P0002 for another agency's private research, GR033 for a version no longer
-- current. Returns its id.
create or replace function public.grant_profile_review_save(p_profile_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_prof public.grant_funder_profiles := private.grant_profile_reach(p_profile_id, v_agency);
  v_removed jsonb := coalesce(p -> 'removed', '[]');
  v_id bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in ('removed', 'licence_checked'))
     or jsonb_typeof(v_removed) <> 'array' or jsonb_typeof(coalesce(p -> 'licence_checked', 'false')) <> 'boolean'
     or exists (select 1 from jsonb_array_elements(v_removed) e
                where jsonb_typeof(e -> 'item_id') is distinct from 'number' or coalesce(char_length(btrim(e ->> 'note')), 0) not between 1 and 1000
                   or not exists (select 1 from public.grant_profile_items i
                                  where i.id = (e ->> 'item_id')::bigint and i.profile_id = v_prof.id
                                    and (i.owner_agency_id is null or i.owner_agency_id = v_agency)))
     or (select count(*) <> count(distinct e -> 'item_id') from jsonb_array_elements(v_removed) e) then
    raise exception 'A review lists the statements it removes, each with a note, and whether each source is the funder''s own document.'
      using errcode = '22023';
  end if;

  insert into public.grant_profile_reviews as r (owner_agency_id, profile_id, inputs_hash, removed_item_ids, removed_notes, licence_checked,
                                                 reviewed_by, reviewed_at)
  values (v_agency, v_prof.id, v_prof.inputs_hash,
          array(select (e ->> 'item_id')::bigint from jsonb_array_elements(v_removed) e order by 1),
          coalesce((select jsonb_object_agg(e ->> 'item_id', btrim(e ->> 'note')) from jsonb_array_elements(v_removed) e), '{}'),
          coalesce((p ->> 'licence_checked')::boolean, false), (select auth.uid()), clock_timestamp())
  on conflict (owner_agency_id, profile_id) do update
    set inputs_hash = excluded.inputs_hash, removed_item_ids = excluded.removed_item_ids, removed_notes = excluded.removed_notes,
        licence_checked = excluded.licence_checked, reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at,
        approved_by = null, approved_at = null
  returning r.id into v_id;
  perform private.audit(v_agency, null, 'grant_profile_review.save', 'grant_profile_review', v_id::text, null,
    jsonb_build_object('profile_id', v_prof.id, 'opportunity_id', v_prof.opportunity_id, 'removed', jsonb_array_length(v_removed),
                       'licence_checked', coalesce((p ->> 'licence_checked')::boolean, false)), (select auth.uid()));
  return v_id;
end;
$$;
revoke execute on function public.grant_profile_review_save(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_profile_review_save(bigint, jsonb) to authenticated;

-- As 20261115002200; new (I-1): a share lock on the profile, so no statement is added or removed while the approval runs, and GR033 when the
-- agency added or removed a statement after the review was saved. An owner or admin approves the caller's agency's saved review (§8.3 step 3;
-- self-approval allowed, both people recorded). GR004 for staff; 22023 before a review is saved; GR033 when the research changed after the
-- review was saved. Approving an approved review changes nothing. The assigned staff of the agency's open applications on the grant are told.
create or replace function public.grant_profile_review_approve(p_profile_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_prof public.grant_funder_profiles := private.grant_profile_reach(p_profile_id, v_agency);
  v_review public.grant_profile_reviews;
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
  perform private.audit(v_agency, null, 'grant_profile_review.approve', 'grant_profile_review', v_review.id::text, null,
    jsonb_build_object('profile_id', v_prof.id, 'opportunity_id', v_prof.opportunity_id, 'inputs_hash', v_prof.inputs_hash), (select auth.uid()));
  perform private.grant_profile_notify(v_prof.opportunity_id, v_agency,
    'Funder research for ' || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = v_prof.opportunity_id) || ' is approved',
    'grant_profile_approved:' || v_prof.id);
end;
$$;
revoke execute on function public.grant_profile_review_approve(bigint) from public, anon, service_role;
grant execute on function public.grant_profile_review_approve(bigint) to authenticated;

-- As 20261115002200; new: the position follows the worker's statements and this agency's own only (M-6), and the agency's review, approved or
-- not, is cleared and marked changed (I-1). A statement the worker missed, quoted from an official document (§8.3 step 2). p: part, text,
-- quote, section_id, value (optional object). The section is of the grant's own document or one of its funder or an ancestor, shared or this
-- agency's, in the item's current version, and not replaced, revoked, excluded, a sample or reported (test data only for test research). The
-- quote is at least 30 characters and 4 words and found word-bounded in the stored section text (private.grant_ai_quote_in; GR031); where no
-- text is stored it is kept as the staff member wrote it with support 'staff'. Its document's licence must allow quoting it (GR032). The item
-- belongs to the caller's agency. Any staff member. Returns the item's id.
create or replace function public.grant_profile_item_add(p_profile_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_prof public.grant_funder_profiles := private.grant_profile_reach(p_profile_id, v_agency);
  v_quote text := private.grant_fold(p ->> 'quote');
  v_section public.grant_knowledge_sections;
  v_item public.grant_knowledge_items;
  v_at int;
  v_start int;
  v_id bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in ('part', 'text', 'quote', 'section_id', 'value'))
     or p ->> 'section_id' is null or char_length(p ->> 'quote') > 2000 or (p ? 'value' and jsonb_typeof(p -> 'value') not in ('object', 'null')) then
    raise exception 'A statement takes its part, its words, and the quote and section it comes from.' using errcode = '22023';
  end if;
  if private.grant_sensitive_kind(p ->> 'text') is not null or private.grant_sensitive_kind(p ->> 'quote') is not null
     or exists (select 1 from private.json_strings(p -> 'value') s (value) where private.grant_sensitive_kind(s.value) is not null) then
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020';
  end if;
  if coalesce(char_length(v_quote) < 30 or cardinality(string_to_array(v_quote, ' ')) < 4, true) then
    raise exception 'A quote is at least 30 characters and 4 words. Copy the whole sentence as it is written.' using errcode = 'GR031';
  end if;

  perform 1 from public.grant_funder_profiles f where f.id = v_prof.id for update; -- one change at a time, and none during an approval
  select s.* into v_section
  from public.grant_knowledge_sections s
  join public.grant_knowledge_items i on i.id = s.item_id and i.current_version_id = s.version_id
  join public.grant_knowledge_versions v on v.id = s.version_id
  where s.id = (p ->> 'section_id')::bigint
    and i.superseded_by is null and i.revoked_at is null and i.licence_status <> 'excluded' and i.doc_type <> 'sample_application'
    and i.evidence_label <> 'reported' and (i.owner_agency_id is null or i.owner_agency_id = v_agency)
    and (i.opportunity_id = v_prof.opportunity_id
         or (i.opportunity_id is null and i.scope in ('global', 'funder') and i.funder_id = any (public.grant_funder_chain(v_prof.funder_id))))
    and (v_prof.data_origin <> 'live' or (i.data_origin = 'live' and v.data_origin = 'live'));
  if not found then
    raise exception 'These words were not found in the official document. Copy the sentence exactly as it is written.' using errcode = 'GR031';
  end if;
  select i.* into v_item from public.grant_knowledge_items i where i.id = v_section.item_id;
  -- carry 2: the licence lets us quote it, within its word limit (none recorded: no limit; a link-only document: 0). The case is in
  -- parentheses: an IF condition ends at its first THEN outside them.
  if not private.grant_knowledge_allows(v_item, 'quote')
     or cardinality(string_to_array(v_quote, ' '))
        > (case when v_item.licence_status = 'link_only' then coalesce(v_item.max_quote_words, 0) else v_item.max_quote_words end) then
    raise exception 'This document''s licence does not let us quote these words.' using errcode = 'GR032';
  end if;
  if v_section.text is not null then
    if not private.grant_ai_quote_in(v_section.text, p ->> 'quote') then
      raise exception 'These words were not found in the official document. Copy the sentence exactly as it is written.' using errcode = 'GR031';
    end if;
    -- the document's own words and offsets: the section text is normalized (single spaces), so the folded quote lines up with it
    v_at := strpos(lower(v_section.text), v_quote);
  end if;
  v_start := case when v_at > 0 then v_section.char_start + v_at - 1 else v_section.char_start end;

  insert into public.grant_profile_items (profile_id, position, owner_agency_id, origin, part, claim_type, text, value, section_id, quote,
                                          char_start, char_end, page, support)
  values (v_prof.id,
          (select coalesce(max(i.position), -1) + 1 from public.grant_profile_items i
           where i.profile_id = v_prof.id and (i.owner_agency_id is null or i.owner_agency_id = v_agency)), v_agency, 'staff',
          p ->> 'part', 'official_requirement', btrim(p ->> 'text'), nullif(p -> 'value', 'null'::jsonb), v_section.id,
          case when v_at > 0 then substr(v_section.text, v_at, char_length(v_quote)) else btrim(p ->> 'quote') end,
          v_start, case when v_at > 0 then v_start + char_length(v_quote) else v_section.char_end end,
          case when v_at > 0 then greatest(1, (select count(*)::int from public.grant_knowledge_versions v, unnest(v.page_starts) x
                                               where v.id = v_section.version_id and x <= v_start))
               else v_section.page_from end,
          case when v_section.text is not null then 'code' else 'staff' end)
  returning id into v_id;
  update public.grant_profile_reviews r set approved_by = null, approved_at = null, changed_at = clock_timestamp()
  where r.owner_agency_id = v_agency and r.profile_id = v_prof.id;
  perform private.audit(v_agency, null, 'grant_profile_item.add', 'grant_profile_item', v_id::text, null,
    jsonb_build_object('profile_id', v_prof.id, 'part', p ->> 'part', 'section_id', v_section.id,
                       'support', case when v_section.text is not null then 'code' else 'staff' end), (select auth.uid()));
  return v_id;
end;
$$;
revoke execute on function public.grant_profile_item_add(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_profile_item_add(bigint, jsonb) to authenticated;

-- As 20261115002200; new (I-1): the profile is locked for update, as item_add locks it, and the review is marked changed. One statement the
-- caller's agency rejects, with why: it joins the agency's review's removed list (made if none is saved yet) and the agency's approval of this
-- version is cleared. A removed statement, and every one whose builds_on chain reaches it, is hidden for that agency only. An AI-use rule
-- pointer goes the same way: the rule itself is grant_ai_use_rules', which no review touches. Any staff member. P0002 for a statement the
-- agency does not read.
create or replace function public.grant_profile_item_remove(p_item_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_item public.grant_profile_items;
  v_prof public.grant_funder_profiles;
begin
  if coalesce(char_length(btrim(p_note)), 0) not between 1 and 1000 then
    raise exception 'A statement is removed with a note saying why.' using errcode = '22023';
  end if;
  select i.* into v_item from public.grant_profile_items i where i.id = p_item_id;
  if not found or (v_item.owner_agency_id is not null and v_item.owner_agency_id <> v_agency) then
    raise exception 'No such funder research.' using errcode = 'P0002';
  end if;
  v_prof := private.grant_profile_reach(v_item.profile_id, v_agency);
  perform 1 from public.grant_funder_profiles f where f.id = v_prof.id for update; -- one change at a time, and none during an approval

  insert into public.grant_profile_reviews as r (owner_agency_id, profile_id, inputs_hash, removed_item_ids, removed_notes, changed_at)
  values (v_agency, v_prof.id, v_prof.inputs_hash, array[v_item.id], jsonb_build_object(v_item.id::text, btrim(p_note)), clock_timestamp())
  on conflict (owner_agency_id, profile_id) do update
    set removed_item_ids = array(select distinct x from unnest(r.removed_item_ids || excluded.removed_item_ids) x order by x),
        removed_notes = r.removed_notes || excluded.removed_notes, approved_by = null, approved_at = null, changed_at = excluded.changed_at;
  perform private.audit(v_agency, null, 'grant_profile_item.remove', 'grant_profile_item', v_item.id::text, null,
    jsonb_build_object('profile_id', v_prof.id, 'part', v_item.part, 'origin', v_item.origin, 'note', btrim(p_note)), (select auth.uid()));
end;
$$;
revoke execute on function public.grant_profile_item_remove(bigint, text) from public, anon, service_role;
grant execute on function public.grant_profile_item_remove(bigint, text) to authenticated;
