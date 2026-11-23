-- Grant intelligence Phase 3 Task 18a: the Gate 3A milestone review's fixes (gate-3a-review.md; rulings G3A-b to G3A-e). Earlier migrations
-- are unchanged; each function re-created here carries its latest full body with only the change named, its security settings, revokes and
-- grants.
--  * I-1 (spec §7.2: a link_only item's quote shown is "None from the source"; a stored quote is never longer than its item's
--    max_quote_words): private.grant_ai_rule_cite (as 20261124000051) holds the item's word limit on the link-only path too (GR032). A
--    link-only document a member added allows 0 words, so its rule is recorded with no quote: the recorder's attestation and the item's
--    link are the evidence. grant_ai_use_rules.quote may be null for an attested rule only; grant_ai_rule_record (as 20261124000050) and
--    grant_ai_rule_supersede (as 20261124000051) store none for a blank quote. A rule cited from stored text still needs its quote (GR031).
--  * M-2 (spec §7.2: an open licence that does not permit commercial use and derivatives is treated as link_only): an open_licence item
--    whose licence_scope is empty or null is never fetched. grant_knowledge_version_save (as 20261124000045) refuses it (GR032) and both
--    branches of private.grant_research_daily (as 20261124000045) skip it, as neverFetched of src/lib/grants/knowledge/licence.ts does.
--  * M-4: the award writers check their source's approval in SQL, as grant_knowledge_version_save does for official_documents (GR029):
--    grant_award_upsert (as 20261124000041) and grant_award_listing_done (as 20261124000043) USAspending's, grant_award_enrich (as
--    20261124000042) the addition's own source (nih_reporter or nsf_awards). A fixture row is not asked: it comes from no source, only the
--    seed writes it (GR008), and the seed runs on a stack where nothing is approved yet.

-- ---------------------------------------------------------------- I-1: an attested rule may hold no quote

alter table public.grant_ai_use_rules
  alter column quote drop not null,
  add constraint grant_ai_use_rules_quote_attested_check check (quote is not null or attested);

-- As 20261124000051; new: on the link-only path a quote is optional, and one given is at most the item's max_quote_words (GR032); on the
-- stored-text path a quote is still required (GR031). A blank quote reads as none.
create or replace function private.grant_ai_rule_cite(p_funder_id bigint, p_opportunity_id bigint, p_agency_id bigint, p_rule text, p_item_id bigint,
                                                      p_section_id bigint, p_quote text, p_disclosure_text text)
returns table (item_id bigint, section_id bigint, source_url text, attested boolean)
language plpgsql stable set search_path = ''
as $$
declare
  v_quote text := nullif(private.grant_fold(p_quote), '');
  v_disclosure text := private.grant_fold(p_disclosure_text);
  v_target_live boolean;
  v_item public.grant_knowledge_items;
begin
  if (v_quote is not null and (char_length(v_quote) < 30 or cardinality(string_to_array(v_quote, ' ')) < 4))
     or (v_disclosure is not null and (char_length(v_disclosure) < 30 or cardinality(string_to_array(v_disclosure, ' ')) < 4)) then
    raise exception 'A quote is at least 30 characters and 4 words. Copy the whole sentence as it is written.' using errcode = 'GR031';
  end if;
  v_target_live := coalesce((select f.data_origin = 'live' from public.grant_funders f where f.id = p_funder_id),
                            (select o.data_origin = 'live' from public.grant_opportunities o where o.id = p_opportunity_id), true);
  select i.* into v_item
  from public.grant_knowledge_items i
  left join public.grant_knowledge_versions v on v.id = i.current_version_id
  where i.id = coalesce(p_item_id, (select s.item_id from public.grant_knowledge_sections s where s.id = p_section_id))
    and i.source_url is not null and i.superseded_by is null and i.revoked_at is null
    and i.licence_status <> 'excluded' and i.doc_type <> 'sample_application' and i.evidence_label <> 'reported'
    and (i.owner_agency_id is null or i.owner_agency_id = p_agency_id)
    and case when p_opportunity_id is not null then i.opportunity_id = p_opportunity_id
             else i.opportunity_id is null and i.scope in ('global', 'funder') and i.funder_id = any (public.grant_funder_chain(p_funder_id)) end
    and (not v_target_live or (i.data_origin = 'live' and coalesce(v.data_origin, 'live') = 'live'));
  if not found then
    raise exception 'These words were not found in the stored text of the official document. Copy the sentence exactly as it is written.'
      using errcode = 'GR031';
  end if;

  if v_item.licence_status = 'link_only' then
    if p_rule not in ('prohibited', 'no_substantial_ai') or p_disclosure_text is not null then
      raise exception 'This document''s text is not stored, so the quote cannot be checked. Only a rule that limits AI can be recorded from it.'
        using errcode = 'GR048';
    end if;
    -- Gate 3A I-1: an attested quote stays within the item's word limit too (0 for a link-only document a member added)
    if v_quote is not null and v_item.max_quote_words is not null and cardinality(string_to_array(v_quote, ' ')) > v_item.max_quote_words then
      raise exception 'This document''s licence does not let us quote these words.' using errcode = 'GR032';
    end if;
    return query select v_item.id, null::bigint, v_item.source_url, true;
    return;
  end if;
  if v_quote is null then
    raise exception 'A quote is at least 30 characters and 4 words. Copy the whole sentence as it is written.' using errcode = 'GR031';
  end if;

  -- carry 5: the licence lets us quote it, and the quoted words stay within its limit (words as the fold leaves them, one space apart)
  if not private.grant_knowledge_allows(v_item, 'quote')
     or (v_item.max_quote_words is not null
         and (cardinality(string_to_array(v_quote, ' ')) > v_item.max_quote_words
              or (v_disclosure is not null and cardinality(string_to_array(v_disclosure, ' ')) > v_item.max_quote_words))) then
    raise exception 'This document''s licence does not let us quote these words.' using errcode = 'GR032';
  end if;

  if not exists (select 1 from public.grant_knowledge_sections s
                 where s.id = p_section_id and s.item_id = v_item.id and s.version_id = v_item.current_version_id and s.text is not null
                   and private.grant_ai_quote_in(s.text, p_quote))
     or (p_disclosure_text is not null and not exists (
           select 1 from public.grant_knowledge_sections s
           where s.item_id = v_item.id and s.version_id = v_item.current_version_id and s.text is not null
             and private.grant_ai_quote_in(s.text, p_disclosure_text))) then
    raise exception 'These words were not found in the stored text of the official document. Copy the sentence exactly as it is written.'
      using errcode = 'GR031';
  end if;
  return query select v_item.id, p_section_id, v_item.source_url, false;
end;
$$;
revoke execute on function private.grant_ai_rule_cite(bigint, bigint, bigint, text, bigint, bigint, text, text) from public, anon, authenticated, service_role;

-- As 20261124000050; new: a blank quote (all whitespace once folded, as the citation reads it) is stored as none.
create or replace function public.grant_ai_rule_record(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_funder bigint;
  v_opportunity bigint;
  v_agency bigint;
  v_name text;
  v_cite record;
  v public.grant_ai_use_rules;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'funder_id', 'opportunity_id', 'agency_id', 'rule', 'section_id', 'item_id', 'quote', 'disclosure_text'))
     or num_nonnulls(p ->> 'funder_id', p ->> 'opportunity_id') <> 1
     or num_nonnulls(p ->> 'section_id', p ->> 'item_id') <> 1
     or (p ->> 'funder_id' is not null and p ->> 'agency_id' is not null)
     or coalesce(p ->> 'rule', '') not in ('prohibited', 'no_substantial_ai', 'disclosure_required', 'disclosure_encouraged', 'allowed')
     or char_length(p ->> 'quote') > 2000 or char_length(p ->> 'disclosure_text') > 2000 then
    raise exception 'An AI rule takes its funder or its grant and agency, the rule, the cited section or document and its quote.' using errcode = '22023';
  end if;
  v_funder := (p ->> 'funder_id')::bigint;
  v_opportunity := (p ->> 'opportunity_id')::bigint;
  if v_funder is not null then
    if not public.is_platform_owner() then
      raise exception 'Only the platform owner can do this.' using errcode = 'GR030';
    end if;
    select f.name into v_name from public.grant_funders f where f.id = v_funder;
    if not found then
      raise exception 'No such funder.' using errcode = 'P0002';
    end if;
  else
    v_agency := (p ->> 'agency_id')::bigint;
    if not private.is_agency_member(v_agency) then
      raise exception 'agency not found' using errcode = '42501';
    end if;
    perform private.grant_knowledge_require_grant(v_opportunity, v_agency);
    select o.title into v_name from public.grant_opportunities o where o.id = v_opportunity;
  end if;

  select c.* into v_cite from private.grant_ai_rule_cite(v_funder, v_opportunity, v_agency, p ->> 'rule', (p ->> 'item_id')::bigint,
    (p ->> 'section_id')::bigint, p ->> 'quote', nullif(btrim(p ->> 'disclosure_text'), '')) c;
  insert into public.grant_ai_use_rules (funder_id, opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, disclosure_text,
                                         attested, recorded_by)
  values (v_funder, v_opportunity, v_agency, p ->> 'rule', v_cite.item_id, v_cite.section_id,
          case when private.grant_fold(p ->> 'quote') <> '' then btrim(p ->> 'quote') end, v_cite.source_url,
          nullif(btrim(p ->> 'disclosure_text'), ''), v_cite.attested, auth.uid())
  returning * into v;

  perform private.audit(coalesce(v_agency, private.platform_agency_id()), null, 'grant_ai_rule.record', 'grant_ai_use_rule', v.id::text, null,
    jsonb_build_object('rule', v.rule, 'funder_id', v.funder_id, 'opportunity_id', v.opportunity_id, 'item_id', v.item_id,
                       'section_id', v.section_id, 'source_url', v.source_url, 'attested', v.attested), auth.uid());
  perform private.grant_review_notify(coalesce(v_agency, private.platform_agency_id()),
    private.grant_agency_admins(coalesce(v_agency, private.platform_agency_id())),
    'An AI rule is waiting for approval: ' || left(v_name, 200) || '.',
    case when v_opportunity is null then '/sources' else '/' || v_opportunity || '/research' end, 'grant_ai_rule_review:' || v.id);
  return v.id;
end;
$$;
revoke execute on function public.grant_ai_rule_record(jsonb) from public, anon, service_role;
grant execute on function public.grant_ai_rule_record(jsonb) to authenticated;

-- As 20261124000051; new: a blank quote (all whitespace once folded, as the citation reads it) is stored as none.
create or replace function public.grant_ai_rule_supersede(p_id bigint, p_new jsonb, p_note text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_old public.grant_ai_use_rules;
  v_cite record;
  v public.grant_ai_use_rules;
  v_agency bigint;
  v_name text;
begin
  if jsonb_typeof(p_new) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p_new) k where k not in (
       'rule', 'section_id', 'item_id', 'quote', 'disclosure_text'))
     or num_nonnulls(p_new ->> 'section_id', p_new ->> 'item_id') <> 1
     or coalesce(p_new ->> 'rule', '') not in ('prohibited', 'no_substantial_ai', 'disclosure_required', 'disclosure_encouraged', 'allowed')
     or char_length(p_new ->> 'quote') > 2000 or char_length(p_new ->> 'disclosure_text') > 2000
     or coalesce(char_length(btrim(p_note)), 0) not between 1 and 1000 then
    raise exception 'A rule is replaced by a newer cited rule and a note saying why.' using errcode = '22023';
  end if;
  v_old := private.grant_ai_rule_reach(p_id);
  if v_old.superseded_at is not null then
    raise exception 'This AI rule was already replaced.' using errcode = '22023';
  end if;

  select c.* into v_cite from private.grant_ai_rule_cite(v_old.funder_id, v_old.opportunity_id, v_old.owner_agency_id, p_new ->> 'rule',
    (p_new ->> 'item_id')::bigint, (p_new ->> 'section_id')::bigint, p_new ->> 'quote', nullif(btrim(p_new ->> 'disclosure_text'), '')) c;
  insert into public.grant_ai_use_rules (funder_id, opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, disclosure_text,
                                         attested, recorded_by, approved_by, approved_at)
  values (v_old.funder_id, v_old.opportunity_id, v_old.owner_agency_id, p_new ->> 'rule', v_cite.item_id, v_cite.section_id,
          case when private.grant_fold(p_new ->> 'quote') <> '' then btrim(p_new ->> 'quote') end, v_cite.source_url,
          nullif(btrim(p_new ->> 'disclosure_text'), ''), v_cite.attested, auth.uid(), auth.uid(), now())
  returning * into v;
  update public.grant_ai_use_rules set superseded_by = v.id, superseded_at = now(), superseded_note = btrim(p_note) where id = v_old.id;

  perform private.audit(coalesce(v_old.owner_agency_id, private.platform_agency_id()), null, 'grant_ai_rule.supersede', 'grant_ai_use_rule',
    v_old.id::text, jsonb_build_object('rule', v_old.rule, 'item_id', v_old.item_id, 'section_id', v_old.section_id),
    jsonb_build_object('superseded_by', v.id, 'rule', v.rule, 'item_id', v.item_id, 'section_id', v.section_id, 'source_url', v.source_url,
                       'attested', v.attested, 'approved', true, 'note', btrim(p_note)),
    auth.uid());
  v_agency := coalesce(v.owner_agency_id, private.platform_agency_id());
  v_name := coalesce((select o.title from public.grant_opportunities o where o.id = v.opportunity_id),
                     (select f.name from public.grant_funders f where f.id = v.funder_id));
  perform private.grant_review_notify(v_agency, private.grant_agency_admins(v_agency),
    'An AI rule was replaced: ' || left(v_name, 200) || '.',
    case when v.opportunity_id is null then '/sources' else '/' || v.opportunity_id || '/research' end, 'grant_ai_rule_replaced:' || v.id);
  return v.id;
end;
$$;
revoke execute on function public.grant_ai_rule_supersede(bigint, jsonb, text) from public, anon, service_role;
grant execute on function public.grant_ai_rule_supersede(bigint, jsonb, text) to authenticated;

-- ---------------------------------------------------------------- M-2: an open licence that allows nothing is never fetched

-- As 20261124000045; new: an open_licence item with an empty or null scope is refused (GR032), as link only.
create or replace function public.grant_knowledge_version_save(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_item public.grant_knowledge_items;
  v_store boolean;
  v_stored boolean;
  v_id bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'item_id', 'url_fetched', 'final_url', 'http_status', 'etag', 'last_modified', 'mime', 'bytes', 'raw_sha256', 'text_hash', 'text_status',
       'pages', 'page_starts', 'retrieved_at', 'retrieved_from', 'data_origin', 'sections'))
     or jsonb_typeof(p -> 'page_starts') is distinct from 'array'
     or (p ? 'sections' and jsonb_typeof(p -> 'sections') is distinct from 'array') then
    raise exception 'A version takes its item, fetch details, page starts and sections.' using errcode = '22023';
  end if;
  perform private.grant_source_require('official_documents');
  select * into v_item from public.grant_knowledge_items i where i.id = (p ->> 'item_id')::bigint for update;
  if not found then
    raise exception 'No such knowledge item.' using errcode = 'P0002';
  end if;
  -- rulings T8-a, T9-e and Gate 3A M-2: neverFetched of knowledge/licence.ts
  if v_item.licence_status in ('link_only', 'excluded') or v_item.doc_type = 'sample_application'
     or (v_item.licence_status = 'open_licence' and coalesce(cardinality(v_item.licence_scope), 0) = 0) then
    raise exception 'This item has no recorded licence, so its text cannot be stored or used.' using errcode = 'GR032';
  end if;
  v_store := private.grant_knowledge_allows(v_item, 'store');

  insert into public.grant_knowledge_versions (item_id, owner_agency_id, url_fetched, final_url, http_status, etag, last_modified, mime, bytes,
                                               raw_sha256, text_hash, text_status, text_stored, pages, page_starts, retrieved_at, retrieved_from,
                                               data_origin)
  values (v_item.id, v_item.owner_agency_id, p ->> 'url_fetched', p ->> 'final_url', (p ->> 'http_status')::int, p ->> 'etag', p ->> 'last_modified',
          p ->> 'mime', (p ->> 'bytes')::bigint, p ->> 'raw_sha256', p ->> 'text_hash', p ->> 'text_status', false, (p ->> 'pages')::int,
          array(select x::int from jsonb_array_elements_text(p -> 'page_starts') x), coalesce((p ->> 'retrieved_at')::timestamptz, now()),
          p ->> 'retrieved_from', p ->> 'data_origin')
  on conflict (item_id, text_hash) do nothing
  returning id into v_id;

  if v_id is null then
    update public.grant_knowledge_versions v
    set etag = p ->> 'etag', last_modified = p ->> 'last_modified', retrieved_at = coalesce((p ->> 'retrieved_at')::timestamptz, now())
    where v.item_id = v_item.id and v.text_hash = p ->> 'text_hash'
    returning v.id, v.text_stored into v_id, v_stored;
    if v_store and not v_stored then
      update public.grant_knowledge_sections s set text = x.text
      from jsonb_to_recordset(coalesce(p -> 'sections', '[]')) as x (section_hash text, text text)
      where s.version_id = v_id and s.section_hash = x.section_hash;
    end if;
  else
    insert into public.grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, section_kind, page_from, page_to,
                                                 char_start, char_end, section_hash, text)
    select v_id, v_item.id, v_item.owner_agency_id, x.section_no, x.heading, coalesce(x.section_kind, 'other'), x.page_from, x.page_to,
           x.char_start, x.char_end, x.section_hash, case when v_store then x.text end
    from jsonb_to_recordset(coalesce(p -> 'sections', '[]')) as x (section_no int, heading text, section_kind text, page_from int, page_to int,
                                                                   char_start int, char_end int, section_hash text, text text);
  end if;
  if v_store then
    update public.grant_knowledge_versions v set text_stored = true
    where v.id = v_id and not v.text_stored and exists (select 1 from public.grant_knowledge_sections s where s.version_id = v_id and s.text is not null);
  end if;
  update public.grant_knowledge_items i set current_version_id = v_id where i.id = v_item.id;
  return v_id;
end;
$$;
revoke execute on function public.grant_knowledge_version_save(jsonb) from public, anon, authenticated;
grant execute on function public.grant_knowledge_version_save(jsonb) to service_role;

-- As 20261124000045; new: neither branch queues an open_licence item with an empty or null scope.
create or replace function private.grant_research_daily() returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_docs boolean := private.grant_source_usable('official_documents');
  v_awards boolean := private.grant_source_usable('usaspending');
begin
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

-- ---------------------------------------------------------------- M-4: the award writers check their source's approval

-- As 20261124000041; new: USAspending must be approved (GR029), unless the award is a fixture (the payload's origin, or a detail call's
-- stored row's).
create or replace function public.grant_award_upsert(p jsonb) returns table (id bigint, created boolean)
language plpgsql security definer set search_path = ''
as $$
declare
  v_list_keys text[] := array['award_number', 'awarding_agency', 'awarding_sub_agency', 'assistance_listings', 'recipient_name', 'recipient_uei',
                              'recipient_state', 'recipient_city', 'title', 'amount_obligated_cents', 'fiscal_year', 'award_date', 'award_type',
                              'official_url', 'raw', 'source_updated_at', 'data_origin', 'retrieved_from'];
  v_detail_keys text[] := array['opportunity_number', 'recipient_classes', 'place_state', 'amount_total_cents', 'start_date', 'end_date'];
  v_detail boolean;
  v_bad text;
  v_exists boolean;
  v_old public.grant_awards;
  v_new public.grant_awards;
  v_id bigint;
begin
  if p is null or jsonb_typeof(p) <> 'object' or nullif(btrim(p ->> 'source_id'), '') is null then
    raise exception 'An award is a JSON object with its source id.' using errcode = '22023';
  end if;
  v_detail := coalesce((p ->> 'detail')::boolean, false);
  select k into v_bad from jsonb_object_keys(p) k
  where k <> all (array['source_id', 'detail'] || v_detail_keys || case when v_detail then '{}'::text[] else v_list_keys end) limit 1;
  if v_bad is not null then
    raise exception 'Unknown field: %', v_bad using errcode = '22023';
  end if;
  if not v_detail and (p ->> 'data_origin' is null or p ->> 'retrieved_from' is null) then
    raise exception 'An award needs its data origin and the origin it was fetched from.' using errcode = '22023';
  end if;
  if coalesce(p ->> 'data_origin', (select a.data_origin from public.grant_awards a where a.source_id = p ->> 'source_id')) is distinct from 'fixture' then
    perform private.grant_source_require('usaspending');
  end if;

  loop
    select * into v_old from public.grant_awards a where a.source_id = p ->> 'source_id' for update;
    v_exists := found;
    if v_detail then
      if not v_exists then
        raise exception 'No such award.' using errcode = 'P0002';
      end if;
      v_new := jsonb_populate_record(v_old, p - 'detail');
      v_new.detail_retrieved_at := now();
    elsif v_exists and v_old.data_origin = p ->> 'data_origin' then
      v_new := jsonb_populate_record(v_old, p - 'detail' - v_detail_keys);
      v_new.retrieved_at := now();
    else
      -- a new award, or one whose origin changes: nothing of the stored row survives (the detail is read again)
      v_new := jsonb_populate_record(null::public.grant_awards,
                 '{"assistance_listings": [], "recipient_classes": [], "keywords": [], "enriched_from": []}'::jsonb || (p - 'detail' - v_detail_keys));
      v_new.retrieved_at := now();
    end if;
    v_new.opportunity_number := private.grant_normalize_opportunity_number(v_new.opportunity_number);
    v_new.funder_id := coalesce(
      (select c.funder_id from public.grant_funder_codes c where c.source_key = 'usaspending' and c.code = v_new.awarding_sub_agency),
      (select c.funder_id from public.grant_funder_codes c where c.source_key = 'usaspending' and c.code = v_new.awarding_agency));
    v_id := v_old.id;
    exit when v_exists;
    -- the row's required columns first (checks and the origin guard run on them), then the update below writes every field
    insert into public.grant_awards as a (source_id, official_url, retrieved_from, data_origin, content_hash)
    values (v_new.source_id, v_new.official_url, v_new.retrieved_from, v_new.data_origin, '')
    on conflict (source_id) do nothing
    returning a.id into v_id;
    exit when v_id is not null;
    -- another writer added it between the two statements: merge into that row
  end loop;

  update public.grant_awards a
  set award_number = v_new.award_number, opportunity_number = v_new.opportunity_number, funder_id = v_new.funder_id,
      awarding_agency = v_new.awarding_agency, awarding_sub_agency = v_new.awarding_sub_agency, assistance_listings = v_new.assistance_listings,
      recipient_name = v_new.recipient_name, recipient_uei = v_new.recipient_uei, recipient_state = v_new.recipient_state,
      recipient_city = v_new.recipient_city, place_state = v_new.place_state, recipient_classes = v_new.recipient_classes,
      detail_retrieved_at = v_new.detail_retrieved_at, title = v_new.title, keywords = v_new.keywords, activity_code = v_new.activity_code,
      program_element = v_new.program_element, enriched_from = v_new.enriched_from, amount_obligated_cents = v_new.amount_obligated_cents,
      amount_total_cents = v_new.amount_total_cents, fiscal_year = v_new.fiscal_year, award_date = v_new.award_date,
      start_date = v_new.start_date, end_date = v_new.end_date, award_type = v_new.award_type, official_url = v_new.official_url,
      raw = v_new.raw, source_updated_at = v_new.source_updated_at, retrieved_at = v_new.retrieved_at,
      retrieved_from = v_new.retrieved_from, data_origin = v_new.data_origin
  where a.id = v_id;
  return query select v_id, not v_exists;
end;
$$;
revoke execute on function public.grant_award_upsert(jsonb) from public, anon, authenticated;
grant execute on function public.grant_award_upsert(jsonb) to service_role;

-- As 20261124000042; new: the addition's own source (nih_reporter or nsf_awards) must be approved (GR029), unless it is a fixture.
create or replace function public.grant_award_enrich(p jsonb) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_bad text;
  v_n int;
begin
  if p is null or jsonb_typeof(p) <> 'object' or nullif(btrim(p ->> 'award_number'), '') is null
     or coalesce(p ->> 'source', '') not in ('nih_reporter', 'nsf_awards')
     or coalesce(p ->> 'data_origin', '') not in ('live', 'simulated', 'fixture') then
    raise exception 'An addition names its award number, its source (nih_reporter or nsf_awards) and its data origin.' using errcode = '22023';
  end if;
  select k into v_bad from jsonb_object_keys(p) k
  where k not in ('award_number', 'source', 'data_origin', 'keywords', 'activity_code', 'program_element', 'amount_total_cents') limit 1;
  if v_bad is not null then
    raise exception 'Unknown field: %', v_bad using errcode = '22023';
  end if;
  if p ->> 'data_origin' <> 'fixture' then
    perform private.grant_source_require(p ->> 'source');
  end if;
  -- case keeps the order: the length is read only from a list (in parentheses, so its then does not end the if)
  if p -> 'keywords' is not null and (case when jsonb_typeof(p -> 'keywords') <> 'array' then true
                                           else jsonb_array_length(p -> 'keywords') > 100
                                                or exists (select 1 from jsonb_array_elements(p -> 'keywords') e
                                                           where jsonb_typeof(e) <> 'string' or char_length(e #>> '{}') > 100) end) then
    raise exception 'Keywords are a list of at most 100 terms of at most 100 characters each.' using errcode = '22023';
  end if;
  update public.grant_awards a
  set keywords = case when p -> 'keywords' is not null then array(select jsonb_array_elements_text(p -> 'keywords')) else a.keywords end,
      activity_code = coalesce(p ->> 'activity_code', a.activity_code),
      program_element = coalesce(p ->> 'program_element', a.program_element),
      amount_total_cents = coalesce((p ->> 'amount_total_cents')::bigint, a.amount_total_cents),
      enriched_from = case when (p ->> 'source') = any (a.enriched_from) then a.enriched_from else a.enriched_from || (p ->> 'source') end
  where a.award_number = p ->> 'award_number' and a.data_origin = p ->> 'data_origin';
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;
revoke execute on function public.grant_award_enrich(jsonb) from public, anon, authenticated;
grant execute on function public.grant_award_enrich(jsonb) to service_role;

-- As 20261124000043; new: USAspending must be approved (GR029), unless the listing row is a fixture.
create or replace function public.grant_award_listing_done(p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_bad text;
  v_grant bigint;
begin
  if p is null or jsonb_typeof(p) <> 'object' or coalesce(p ->> 'listing', '') !~ '^[0-9]{2}\.[0-9]{3}$'
     or jsonb_typeof(p -> 'capped') is distinct from 'boolean' or p ->> 'data_origin' is null or p ->> 'retrieved_from' is null
     or jsonb_typeof(p -> 'listed_at') is distinct from 'string' then
    raise exception 'A finished listing names its listing (NN.NNN), whether it was capped, its data origin, where it was fetched from and when its list pass started.'
      using errcode = '22023';
  end if;
  select k into v_bad from jsonb_object_keys(p) k where k not in ('listing', 'capped', 'data_origin', 'retrieved_from', 'listed_at') limit 1;
  if v_bad is not null then
    raise exception 'Unknown field: %', v_bad using errcode = '22023';
  end if;
  if p ->> 'data_origin' <> 'fixture' then
    perform private.grant_source_require('usaspending');
  end if;
  perform private.grant_instants_check(p, array['listed_at']);
  if (p ->> 'listed_at')::timestamptz > now() then
    raise exception 'A list pass cannot start in the future.' using errcode = '22023';
  end if;
  insert into public.grant_award_listings as l (listing, listed_at, detail_done_at, capped, data_origin, retrieved_from)
  values (p ->> 'listing', (p ->> 'listed_at')::timestamptz, now(), (p ->> 'capped')::boolean, p ->> 'data_origin', p ->> 'retrieved_from')
  on conflict (listing) do update
    set listed_at = excluded.listed_at, detail_done_at = excluded.detail_done_at, capped = excluded.capped,
        data_origin = excluded.data_origin, retrieved_from = excluded.retrieved_from;
  for v_grant in select o.id from public.grant_opportunities o where o.assistance_listings @> array[p ->> 'listing'] order by o.id loop
    perform public.grant_award_links_rebuild(v_grant);
  end loop;
end;
$$;
revoke execute on function public.grant_award_listing_done(jsonb) from public, anon, authenticated;
grant execute on function public.grant_award_listing_done(jsonb) to service_role;
