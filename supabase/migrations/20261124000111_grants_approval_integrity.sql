-- Grant intelligence Phase 3 Task 28a, approval integrity (rulings G3B-a and G3B-b; gate-3b-review.md I-1; task-26-review.md M-1;
-- task-26-rereview.md N-1). Each function re-created here carries its full body from its newest migration with only the changes named, its
-- security settings, revokes and grants.
--  * private.grant_drafted_rules_reset (new): an agency's drafted rules whose statement a version no longer states go back to pending with
--    the note "The funder research changed. Check this rule again." (approved ones), or get the note (rejected and pending ones, T25-b N-2).
--  * grant_profile_save (as 20261124000104): a new version resets every agency's drafted rules on the grant whose statement it no longer
--    states, at once, not at the agency's next approval (I-1). It also records the award records its patterns were computed over
--    (pattern_award_ids, T26 N-1) when the worker says it computed them.
--  * grant_profile_item_remove (as 20261124000058): a removed statement's approved drafted rule of the removing agency goes back to pending
--    at once (I-1).
--  * grant_profile_review_save (as 20261124000109): the removals sent are merged with the stored ones, so a colleague's removal made between
--    the action's read and its write is never lost (M-1).
--  * grant_funder_profiles.pattern_award_ids (new column): the award records the version's patterns were computed over, whether they gave a
--    pattern or none (every row masked, or fewer than PATTERN_MIN_AWARDS); carried forward with the patterns. Refresh analysis is offered only
--    when the linked records differ from it (refreshOffered), so a refresh that computed none from a set is not offered again for that set.
--    Null for a version saved before this column, apart from the backfill below.

alter table public.grant_funder_profiles add column pattern_award_ids bigint[];
comment on column public.grant_funder_profiles.pattern_award_ids is
  'The award records this version''s patterns were computed over (none may have given a pattern); null when not recorded (before Task 28a).';
-- a version from before the column: its patterns' records, when it has patterns (each pattern holds the whole linked set it was computed over)
update public.grant_funder_profiles f
set pattern_award_ids = (select array_agg(distinct x order by x) from public.grant_profile_items i cross join unnest(i.award_ids) x
                         where i.profile_id = f.id and i.claim_type = 'historical_pattern' and i.owner_agency_id is null)
where exists (select 1 from public.grant_profile_items i where i.profile_id = f.id and i.claim_type = 'historical_pattern' and i.owner_agency_id is null);

-- G3B-a I-1: p_agency_id's drafted rules on p_profile_id's grant whose statement (the same kind, rule and quote) that version, as the agency
-- keeps it (private.grant_profile_drafts, the one definition of "the same statement"), no longer states. An approved one goes back to pending
-- with the note "The funder research changed. Check this rule again."; a rejected or pending one keeps its state and gets the note (T25-b
-- N-2). With p_quote, only the rules of that one statement (p_kind, p_rule, p_quote: the one staff removed), so a rule a person approved again
-- after its statement left is not reset by an unrelated removal. A live grant never resets for research that is not live (T25-b N-1). When an
-- approved rule went back, the agency's owners and admins are told "Some drafted rules need checking again: the funder research changed."
-- (never the person acting, private.grant_review_notify); the re-check trigger (grant_requirements_recheck) re-checks the agency's open
-- applications, where a pending rule gives NEEDS VERIFICATION. Returns how many went back. No API role calls it.
create function private.grant_drafted_rules_reset(p_profile_id bigint, p_agency_id bigint, p_kind text default null, p_rule jsonb default null,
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
    and not exists (select 1 from private.grant_profile_drafts(p_profile_id, p_agency_id) d
                    where d.kind = q.kind and d.rule = q.rule and d.quote = q.requirement_text);
  get diagnostics v_reset = row_count;
  update public.grant_requirements q
  set review_note = v_note
  where q.opportunity_id = v_prof.opportunity_id and q.owner_agency_id = p_agency_id and q.origin = 'document_extract'
    and q.review_state in ('rejected', 'pending') and q.review_note is distinct from v_note
    and (p_quote is null or (q.kind = p_kind and q.rule = p_rule and q.requirement_text = p_quote))
    and not exists (select 1 from private.grant_profile_drafts(p_profile_id, p_agency_id) d
                    where d.kind = q.kind and d.rule = q.rule and d.quote = q.requirement_text);
  if v_reset > 0 then
    perform private.grant_review_notify(p_agency_id, private.grant_agency_admins(p_agency_id),
      'Some drafted rules need checking again: the funder research changed.',
      '/' || v_prof.opportunity_id || '/requirements', 'grant_review:drafted_rules_reset:' || p_profile_id);
  end if;
  return v_reset;
end;
$$;
revoke execute on function private.grant_drafted_rules_reset(bigint, bigint, text, jsonb, text) from public, anon, authenticated, service_role;

-- As 20261124000104; new (Task 28a): a new version resets, for every agency with drafted rules on the grant, each rule whose statement it no
-- longer states (private.grant_drafted_rules_reset; G3B-a I-1); p.patterns_computed (true when the worker computed the patterns: a first build
-- or a refresh) records the grant's linked award records as the version's pattern_award_ids, otherwise the current version's set is carried,
-- and the same-hash path records a recomputed set on the version it keeps (T26 N-1). Otherwise as 2410: a pattern whose award_ids are those of
-- a pattern of the grant's current ready version is carried forward and stands; only a pattern computed again must cover the whole linked set.
-- value.parent_item_id and value.criterion_item_id, when numbers, are positions of other items of this save, stored as their ids; a link to
-- no other item of the save is refused (22023). One version of a grant's research and its items, in one transaction. p: opportunity_id,
-- data_origin and items (required); each item: position, origin (extract, code or infer), part, claim_type, text, value, section_id, quote,
-- char_start, char_end, page, occurrences, support, award_ids, n, builds_on_positions (other items of this save, by position; stored as their
-- ids) and confidence. Also source_version_ids (required), source_text_hashes, prompt_versions, sections_read, sections_total, as_of,
-- published_count, inferred_count, dropped_unsupported, dropped_unclear, unclear_items, patterns_computed (a boolean); client_id and
-- requested_by, the requester to tell.
-- Refused: versions read that are none, or not of the grant's own or its funder's documents (22023); a quote from a section that is not of a
-- shared document or of the grant's own agency (22023); a quote its document's licence does not allow, or longer than its max_quote_words
-- (GR032; carry 2: no limit counts as none, but as 0 for a link-only document); a label check (23514); a pattern whose award_ids is neither
-- the grant's whole linked set nor a pattern of its current version (23514); test data outside the seed (GR008).
-- When the items say what the grant's current ready version says (the same inputs_hash) with the same origin, no version is written: that
-- row takes the new source hashes, versions, sections read and award date, its id is returned, so its approvals stand (spec §8.3), and the
-- requester is told "Funder research for <grant> was checked again; nothing changed". Otherwise the new version is ready, the older one
-- superseded, every agency's drafted rules whose statement it dropped are reset, and the requester and the assigned staff of open
-- applications on the grant are told "Funder research for <grant> is ready to review". Returns the profile's id.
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
  v_computed boolean;
  v_linked bigint[];
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'opportunity_id', 'data_origin', 'items', 'source_version_ids', 'source_text_hashes', 'prompt_versions', 'sections_read', 'sections_total',
       'as_of', 'published_count', 'inferred_count', 'dropped_unsupported', 'dropped_unclear', 'unclear_items', 'patterns_computed', 'client_id',
       'requested_by'))
     or p ->> 'opportunity_id' is null or jsonb_typeof(v_items) <> 'array' or jsonb_typeof(v_unclear) <> 'array'
     or jsonb_typeof(p -> 'source_version_ids') is distinct from 'array'
     or jsonb_typeof(coalesce(p -> 'patterns_computed', 'false')) <> 'boolean'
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
  if exists (select 1 from jsonb_array_elements(v_items) e, unnest(array['parent_item_id', 'criterion_item_id']) k
             where jsonb_typeof(e -> 'value' -> k) = 'number'
               and (e -> 'value' -> k = e -> 'position' or not exists (select 1 from jsonb_array_elements(v_items) o where o -> 'position' = e -> 'value' -> k))) then
    raise exception 'A statement links only to another statement of the same research.' using errcode = '22023';
  end if;
  v_computed := coalesce((p ->> 'patterns_computed')::boolean, false);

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
  -- T26 N-1: the records the patterns were computed over, given a pattern or not; carried with the patterns otherwise
  -- shortcut: the set is read here, so with no pattern to check it, a record the award sync links between the worker's computation and this
  -- save counts as computed over; pass the computed set if award syncs come to run beside assemblies
  v_linked := case when v_computed then array(select l.award_id from public.grant_award_links l where l.opportunity_id = v_grant.id order by l.award_id)
                   else v_current.pattern_award_ids end;

  -- the new version (a placeholder hash until its items are in)
  insert into public.grant_funder_profiles (funder_id, opportunity_id, owner_agency_id, version, status, inputs_hash, source_text_hashes,
                                            source_version_ids, prompt_versions, opportunity_hash, sections_read, sections_total, as_of,
                                            published_count, inferred_count, dropped_unsupported, dropped_unclear, unclear_items, data_origin,
                                            pattern_award_ids)
  values (public.grant_funder_of(v_grant.id), v_grant.id, v_grant.owner_agency_id,
          coalesce((select max(f.version) from public.grant_funder_profiles f where f.opportunity_id = v_grant.id), 0) + 1, 'building', repeat('0', 64),
          array(select jsonb_array_elements_text(coalesce(p -> 'source_text_hashes', '[]'))),
          array(select jsonb_array_elements_text(p -> 'source_version_ids')::bigint), coalesce(p -> 'prompt_versions', '{}'), v_grant.content_hash,
          coalesce((p ->> 'sections_read')::int, 0), coalesce((p ->> 'sections_total')::int, 0), (p ->> 'as_of')::date,
          coalesce((p ->> 'published_count')::int, 0), coalesce((p ->> 'inferred_count')::int, 0), coalesce((p ->> 'dropped_unsupported')::int, 0),
          coalesce((p ->> 'dropped_unclear')::int, 0), v_unclear, p ->> 'data_origin', v_linked)
  returning id into v_id;

  -- each item takes its id first, so builds_on and the value's links are written with the ids of the positions they name in the same statement
  with src as materialized (
    select e, (e ->> 'position')::int as pos, nextval(pg_get_serial_sequence('public.grant_profile_items', 'id')) as new_id
    from jsonb_array_elements(v_items) e
  )
  insert into public.grant_profile_items (id, profile_id, position, origin, part, claim_type, text, value, section_id, quote, char_start, char_end,
                                          page, occurrences, support, award_ids, n, builds_on, confidence)
  overriding system value
  select s.new_id, v_id, s.pos, s.e ->> 'origin', s.e ->> 'part', s.e ->> 'claim_type', s.e ->> 'text',
         nullif(s.e -> 'value', 'null'::jsonb)
           || coalesce((select jsonb_object_agg(k, (select to_jsonb(m.new_id) from src m where m.e -> 'position' = s.e -> 'value' -> k))
                        from unnest(array['parent_item_id', 'criterion_item_id']) k where jsonb_typeof(s.e -> 'value' -> k) = 'number'), '{}'),
         (s.e ->> 'section_id')::bigint, s.e ->> 'quote', (s.e ->> 'char_start')::int, (s.e ->> 'char_end')::int, (s.e ->> 'page')::int,
         (s.e ->> 'occurrences')::int, s.e ->> 'support', array(select jsonb_array_elements_text(coalesce(s.e -> 'award_ids', '[]'))::bigint),
         (s.e ->> 'n')::int,
         array(select m.new_id from src m
               where m.e -> 'position' in (select jsonb_array_elements(coalesce(s.e -> 'builds_on_positions', '[]'))) order by m.pos),
         s.e ->> 'confidence'
  from src s;

  -- spec §4.4, §9.5: a pattern is computed over the whole retrieved set, never a selection; one carried from the current version keeps the
  -- set it was computed over (T24-b, spec §8.3.5)
  if exists (select 1 from public.grant_profile_items i
             where i.profile_id = v_id and i.claim_type = 'historical_pattern'
               and array(select x from unnest(i.award_ids) x order by x)
                   is distinct from array(select l.award_id from public.grant_award_links l where l.opportunity_id = v_grant.id order by l.award_id)
               and not exists (select 1 from public.grant_profile_items c
                               where c.profile_id = v_current.id and c.claim_type = 'historical_pattern' and c.owner_agency_id is null
                                 and array(select x from unnest(c.award_ids) x order by x) = array(select x from unnest(i.award_ids) x order by x))) then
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
        as_of = coalesce((p ->> 'as_of')::date, f.as_of),
        pattern_award_ids = v_linked
    where f.id = v_current.id;
    v_id := v_current.id;
    v_text := 'Funder research for ' || left(btrim(v_grant.title), 150) || ' was checked again; nothing changed';
    v_key := 'grant_profile_unchanged:' || v_id;
  else
    update public.grant_funder_profiles f set inputs_hash = v_hash, status = 'ready' where f.id = v_id;
    update public.grant_funder_profiles f set status = 'superseded' where f.opportunity_id = v_grant.id and f.status = 'ready' and f.id <> v_id;
    -- G3B-a I-1: no agency's approval covers this version yet, so a drafted rule whose statement it dropped stops counting now
    perform private.grant_drafted_rules_reset(v_id, a.agency_id)
    from (select distinct q.owner_agency_id as agency_id from public.grant_requirements q
          where q.opportunity_id = v_grant.id and q.origin = 'document_extract') a;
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

-- As 20261124000058; new (Task 28a, G3B-a I-1): the removing agency's drafted rules from the removed statement (its kind, rule and quote, as
-- private.grant_profile_drafts maps it) go back to pending at once when no other statement it keeps says the same
-- (private.grant_drafted_rules_reset); its owners and admins are told. Otherwise as 2210: the profile is locked for update, as item_add locks
-- it, and the review is marked changed. One statement the caller's agency rejects, with why: it joins the agency's review's removed list
-- (made if none is saved yet) and the agency's approval of this version is cleared. A removed statement, and every one whose builds_on chain
-- reaches it, is hidden for that agency only. An AI-use rule pointer goes the same way: the rule itself is grant_ai_use_rules', which no
-- review touches. Any staff member. P0002 for a statement the agency does not read.
create or replace function public.grant_profile_item_remove(p_item_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_item public.grant_profile_items;
  v_prof public.grant_funder_profiles;
  v_kind text;
  v_rule jsonb;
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
  -- the rule the statement drafts, read before it is hidden (none for a statement that drafts no rule, or one removed already)
  select d.kind, d.rule into v_kind, v_rule from private.grant_profile_drafts(v_prof.id, v_agency) d where d.item_id = v_item.id;

  insert into public.grant_profile_reviews as r (owner_agency_id, profile_id, inputs_hash, removed_item_ids, removed_notes, changed_at)
  values (v_agency, v_prof.id, v_prof.inputs_hash, array[v_item.id], jsonb_build_object(v_item.id::text, btrim(p_note)), clock_timestamp())
  on conflict (owner_agency_id, profile_id) do update
    set removed_item_ids = array(select distinct x from unnest(r.removed_item_ids || excluded.removed_item_ids) x order by x),
        removed_notes = r.removed_notes || excluded.removed_notes, approved_by = null, approved_at = null, changed_at = excluded.changed_at;
  perform private.audit(v_agency, null, 'grant_profile_item.remove', 'grant_profile_item', v_item.id::text, null,
    jsonb_build_object('profile_id', v_prof.id, 'part', v_item.part, 'origin', v_item.origin, 'note', btrim(p_note)), (select auth.uid()));
  if v_kind is not null then
    perform private.grant_drafted_rules_reset(v_prof.id, v_agency, v_kind, v_rule, v_item.quote);
  end if;
end;
$$;
revoke execute on function public.grant_profile_item_remove(bigint, text) from public, anon, service_role;
grant execute on function public.grant_profile_item_remove(bigint, text) to authenticated;

-- As 20261124000109; new (Task 28a, task-26-review.md M-1): the removals sent join the stored ones (their notes too; a note sent for a
-- statement already removed replaces its note), so a removal another member made between the page's read and this save is never dropped. The
-- notice to the agency's owners and admins after the save. The share lock on the profile before the insert or update. The caller's agency's
-- review of one version (§8.3 step 2). p: removed (each { item_id, note }: a statement of this version that the agency reads, and why it is
-- wrong; added to the agency's removed list, which Remove keeps too) and licence_checked (each source is the funder's own document). Saving
-- again keeps every removal, takes the new licence answer and clears the approval; reviewed_at is clock_timestamp(), so an approval can tell a
-- statement added or removed after the save from one before it. Any staff member. P0002 for another agency's private research, GR033 for a
-- version no longer current. Returns its id.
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

  -- for share: item_add and item_remove lock the profile for update, so none of them runs while this save does (N-1, N-2)
  perform 1 from public.grant_funder_profiles f where f.id = v_prof.id for share;
  insert into public.grant_profile_reviews as r (owner_agency_id, profile_id, inputs_hash, removed_item_ids, removed_notes, licence_checked,
                                                 reviewed_by, reviewed_at)
  values (v_agency, v_prof.id, v_prof.inputs_hash,
          array(select (e ->> 'item_id')::bigint from jsonb_array_elements(v_removed) e order by 1),
          coalesce((select jsonb_object_agg(e ->> 'item_id', btrim(e ->> 'note')) from jsonb_array_elements(v_removed) e), '{}'),
          coalesce((p ->> 'licence_checked')::boolean, false), (select auth.uid()), clock_timestamp())
  on conflict (owner_agency_id, profile_id) do update
    set inputs_hash = excluded.inputs_hash,
        removed_item_ids = array(select distinct x from unnest(r.removed_item_ids || excluded.removed_item_ids) x order by x),
        removed_notes = r.removed_notes || excluded.removed_notes,
        licence_checked = excluded.licence_checked, reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at,
        approved_by = null, approved_at = null
  returning r.id into v_id;
  perform private.audit(v_agency, null, 'grant_profile_review.save', 'grant_profile_review', v_id::text, null,
    jsonb_build_object('profile_id', v_prof.id, 'opportunity_id', v_prof.opportunity_id, 'removed', jsonb_array_length(v_removed),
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
