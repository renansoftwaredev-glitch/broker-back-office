-- Grant intelligence Phase 3 Task 24 (spec §4.4, §6.7, §8.3; task-24-carries.md 2 and 5). Each function re-created here carries its full body
-- with only the changes named, its security settings, revokes and grants.
--  * Carry 2: the worker links a sub-criterion to its parent (value.parent_item_id) and reviewer guidance to the criterion it explains
--    (value.criterion_item_id). It knows only positions before the save, so grant_profile_save takes those two links as positions of other
--    items of the same save (as builds_on_positions) and stores the ids; a link to no other item of the save is refused (22023).
--  * private.grant_profile_inputs_hash reads a stored link as the linked item's position, so the hash still changes only when what the
--    profile says changes: two versions that say the same with new ids keep one hash (spec §8.3). A value with no link prints as before.
--  * Carry 5 (T23 M-8, N-4): a research run stopped at the limit tells owners and admins "Raise the limit, then start the research again.":
--    nothing restarts on its own once the limit is raised. The title is cut at 120 characters, so the sentence always fits the notice's 300.

-- As 20261124100057; new: a link in value is hashed as the position of the item it names.
create or replace function private.grant_profile_inputs_hash(p_profile_id bigint) returns text
language sql stable set search_path = ''
as $$
  select encode(sha256(convert_to(coalesce(string_agg(x.e, chr(10) order by x.e collate "C"), ''), 'UTF8')), 'hex')
  from (select jsonb_build_array(i.part, i.claim_type, i.text, i.quote,
                 i.value || coalesce((select jsonb_object_agg(k, (select to_jsonb(l.position) from public.grant_profile_items l
                                                                  where l.id = (i.value ->> k)::bigint and l.profile_id = i.profile_id))
                                      from unnest(array['parent_item_id', 'criterion_item_id']) k
                                      where jsonb_typeof(i.value -> k) = 'number'), '{}'))::text as e
        from public.grant_profile_items i where i.profile_id = p_profile_id and i.owner_agency_id is null) x;
$$;
revoke execute on function private.grant_profile_inputs_hash(bigint) from public, anon, authenticated, service_role;

-- As 20261124100058; new (carry 2): value.parent_item_id and value.criterion_item_id, when numbers, are positions of other items of this save,
-- stored as their ids; a link to no other item of the save is refused (22023). One version of a grant's research and its items, in one
-- transaction. p: opportunity_id, data_origin and items (required); each item: position, origin (extract, code or infer), part, claim_type,
-- text, value, section_id, quote, char_start, char_end, page, occurrences, support, award_ids, n, builds_on_positions (other items of this
-- save, by position; stored as their ids) and confidence. Also source_version_ids (required), source_text_hashes, prompt_versions,
-- sections_read, sections_total, as_of, published_count, inferred_count, dropped_unsupported, dropped_unclear, unclear_items; client_id and
-- requested_by, the requester to tell.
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

-- As 20261124100101_grants_research_notice_fix.sql; new (carry 5): the notice ends "Raise the limit, then start the research again." in place of
-- "An owner or admin can raise it in Settings." (it goes to owners and admins only, and links to the setting), and the grant's title is cut at
-- 120 characters so the whole sentence fits (T23 M-8). Same grants.
create or replace function public.grant_research_run_add(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
  v_client bigint := (p ->> 'client_id')::bigint;
  v_key text := 'grant_research:' || coalesce(p ->> 'opportunity_id', 'none') || ':cap_reached';
  v_title text;
begin
  if jsonb_typeof(p -> 'cost_microcents') is distinct from 'number' then
    raise exception 'A research run records its cost as a number.' using errcode = '22023';
  end if;
  if exists (select 1 from public.grant_opportunities o join public.clients c on c.id = v_client
             where o.id = (p ->> 'opportunity_id')::bigint and o.owner_agency_id is not null and o.owner_agency_id <> c.agency_id) then
    raise exception 'A research run cannot name another agency''s private grant.' using errcode = '22023';
  end if;
  insert into public.grant_research_runs (client_id, workspace_id, workflow, step, prompt_version, source_hash, opportunity_id, application_id,
                                          brief_id, model, input_tokens, output_tokens, cost_microcents, outcome, error_code,
                                          dropped_unsupported, dropped_unclear)
  values (v_client, (p ->> 'workspace_id')::bigint, p ->> 'workflow', p ->> 'step', p ->> 'prompt_version', p ->> 'source_hash',
          (p ->> 'opportunity_id')::bigint, (p ->> 'application_id')::bigint, (p ->> 'brief_id')::bigint, p ->> 'model',
          coalesce((p ->> 'input_tokens')::bigint, 0), coalesce((p ->> 'output_tokens')::bigint, 0), (p ->> 'cost_microcents')::bigint,
          p ->> 'outcome', p ->> 'error_code', coalesce((p ->> 'dropped_unsupported')::int, 0), coalesce((p ->> 'dropped_unclear')::int, 0))
  returning id into v_id;

  if p ->> 'outcome' = 'cap_reached' and not exists (
       select 1 from public.notifications n join public.clients c on c.id = n.client_id
       where n.client_id = v_client and n.engine_key like v_key || ':%'
         and (n.last_at at time zone c.timezone)::date = (now() at time zone c.timezone)::date) then
    select left(btrim(o.title), 120) into v_title from public.grant_opportunities o where o.id = (p ->> 'opportunity_id')::bigint;
    perform private.grant_notify(v_client, private.grant_admins(v_client),
      'Research on ' || coalesce(v_title, 'a grant') || ' paused: '
        || case when jsonb_typeof(p -> 'reserve_microcents') = 'number' and (p ->> 'reserve_microcents')::numeric > 0
             then 'its next step may use up to $' || to_char(ceil((p ->> 'reserve_microcents')::numeric / 1000000) / 100, 'FM999,999,990.00')
                  || ' of AI, which would pass this client account''s monthly AI limit.'
             else 'this client account has reached its monthly AI limit.' end
        || ' Raise the limit, then start the research again.',
      '/clients/' || v_client || '/settings/connections', v_key);
  end if;
  return v_id;
end;
$$;
revoke execute on function public.grant_research_run_add(jsonb) from public, anon, authenticated;
grant execute on function public.grant_research_run_add(jsonb) to service_role;
