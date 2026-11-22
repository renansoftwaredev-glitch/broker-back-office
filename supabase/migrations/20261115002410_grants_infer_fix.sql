-- Grant intelligence Phase 3 Task 24 fix round 1 (task-24-review.md; rulings T24-a, T24-b). Each function re-created here carries its full body
-- with only the change named, its security settings, revokes and grants.
--  * grant_job_requeue (T24-a, the crash window): a job that must run again later (the award sync is still going, or another assembly of the
--    grant is running) ends done with its code and its copy is queued, under the same key and for the same client, in one transaction. A
--    crash can no longer leave the job ended with no copy to run.
--  * grant_infer_begin (T24-a, I-2): one assembly of a grant runs at a time. A job begins only when no other assembly of the grant has begun
--    and still holds its lock. A final or refresh that begins gives up its dedupe key, so a final or refresh asked for while it runs is a job
--    of its own, run after it, never merged into a run that read the documents before. A batch's assembly keeps its key: Task 23's batch check
--    reads it.
--  * grant_profile_save (T24-b, spec §8.3.5): patterns are computed at the first build and again only on a refresh, so a version may carry the
--    current version's patterns forward although the award sync linked more records since. A pattern stands when its award_ids are the
--    grant's whole linked set, or those of a pattern of the grant's current ready version; any other selection is refused (23514).

create function public.grant_job_requeue(p_id bigint, p_code text, p_run_after timestamptz) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_job public.grant_jobs;
begin
  if p_run_after is null then
    raise exception 'A job queued again needs its time.' using errcode = '22023';
  end if;
  update public.grant_jobs j
  set status = 'done', last_error_code = p_code, locked_until = null, finished_at = now()
  where j.id = p_id and j.status = 'running'
  returning j.* into v_job;
  if not found then
    return null;
  end if;
  return private.grant_job_enqueue(v_job.kind, v_job.payload - 'began', v_job.client_id, v_job.dedupe_key, p_run_after);
end;
$$;
revoke execute on function public.grant_job_requeue(bigint, text, timestamptz) from public, anon, authenticated;
grant execute on function public.grant_job_requeue(bigint, text, timestamptz) to service_role;

create function public.grant_infer_begin(p_id bigint) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_job public.grant_jobs;
begin
  select j.* into v_job from public.grant_jobs j where j.id = p_id and j.kind = 'infer_profile' and j.status = 'running';
  if not found then
    return false;
  end if;
  -- two jobs of one grant that begin at once see each other in turn
  perform pg_advisory_xact_lock(hashtextextended('grant_infer_begin', (v_job.payload ->> 'opportunity_id')::bigint));
  if exists (select 1 from public.grant_jobs j
             where j.kind = 'infer_profile' and j.status = 'running' and j.id <> p_id and j.locked_until > now() and j.payload ? 'began'
               and j.payload ->> 'opportunity_id' = v_job.payload ->> 'opportunity_id') then
    return false;
  end if;
  update public.grant_jobs j
  set payload = j.payload || '{"began": true}',
      dedupe_key = case when coalesce((j.payload ->> 'final')::boolean, false) or coalesce((j.payload ->> 'refresh')::boolean, false) then null
                        else j.dedupe_key end
  where j.id = p_id;
  return true;
end;
$$;
revoke execute on function public.grant_infer_begin(bigint) from public, anon, authenticated;
grant execute on function public.grant_infer_begin(bigint) to service_role;

-- As 20261115002400; new (T24-b): a pattern whose award_ids are those of a pattern of the grant's current ready version is carried forward and
-- stands; only a pattern computed again must cover the whole linked set. Otherwise as 2400: value.parent_item_id and value.criterion_item_id,
-- when numbers, are positions of other items of this save, stored as their ids; a link to no other item of the save is refused (22023). One
-- version of a grant's research and its items, in one transaction. p: opportunity_id, data_origin and items (required); each item: position,
-- origin (extract, code or infer), part, claim_type, text, value, section_id, quote, char_start, char_end, page, occurrences, support,
-- award_ids, n, builds_on_positions (other items of this save, by position; stored as their ids) and confidence. Also source_version_ids
-- (required), source_text_hashes, prompt_versions, sections_read, sections_total, as_of, published_count, inferred_count, dropped_unsupported,
-- dropped_unclear, unclear_items; client_id and requested_by, the requester to tell.
-- Refused: versions read that are none, or not of the grant's own or its funder's documents (22023); a quote from a section that is not of a
-- shared document or of the grant's own agency (22023); a quote its document's licence does not allow, or longer than its max_quote_words
-- (GR032; carry 2: no limit counts as none, but as 0 for a link-only document); a label check (23514); a pattern whose award_ids is neither
-- the grant's whole linked set nor a pattern of its current version (23514); test data outside the seed (GR008).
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
  if exists (select 1 from jsonb_array_elements(v_items) e, unnest(array['parent_item_id', 'criterion_item_id']) k
             where jsonb_typeof(e -> 'value' -> k) = 'number'
               and (e -> 'value' -> k = e -> 'position' or not exists (select 1 from jsonb_array_elements(v_items) o where o -> 'position' = e -> 'value' -> k))) then
    raise exception 'A statement links only to another statement of the same research.' using errcode = '22023';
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
