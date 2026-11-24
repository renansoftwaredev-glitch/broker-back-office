-- The owner's choice (2026-11-23): US spelling "license" in the words the database writes for people to read. Commit 6f5ce51b changed every
-- TypeScript string; these are the grant functions whose refusal or notification words still said "licence" (task-license-report.md).
-- Each is re-created whole from its newest body (named above it), with its security setting, search_path '' and privileges as they were.
-- Only words a person reads change: no column, enum value ('open_licence'), reason key ('licence_ended'), notification key
-- ('grant_ai_rule_licence:'), internal marker or comment. Refusals are read by their codes (GR032 and 22023), never by these words.
-- The seeded source reason 'No licence' (grant_sources, licensed_database) reads 'No license' too: no code compares it.

-- public.grant_knowledge_item_add: from 20261124100207_grants_security_fixes.sql
create or replace function public.grant_knowledge_item_add(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v public.grant_knowledge_items;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'agency_id', 'scope', 'funder_id', 'opportunity_id', 'assistance_listings', 'doc_type', 'title', 'publisher', 'version_label', 'effective_date',
       'author_type', 'source_url', 'mirror_url', 'summary_note', 'evidence_label', 'freshness_days'))
     or (p ? 'assistance_listings' and jsonb_typeof(p -> 'assistance_listings') not in ('array', 'null'))
     or p ->> 'doc_type' = 'playbook' or not coalesce(private.grant_knowledge_url_ok(btrim(p ->> 'source_url')), false)
     or (nullif(btrim(p ->> 'mirror_url'), '') is not null and not private.grant_knowledge_url_ok(btrim(p ->> 'mirror_url')))
     or (p ->> 'evidence_label' = 'verified_mirror' and nullif(btrim(p ->> 'mirror_url'), '') is null) then
    raise exception 'A knowledge item takes its description and official address; its license is recorded by the review.' using errcode = '22023';
  end if;
  v_agency := (p ->> 'agency_id')::bigint;
  perform private.grant_knowledge_require_admin(v_agency);
  perform private.grant_knowledge_require_grant((p ->> 'opportunity_id')::bigint, v_agency);
  -- FR-2 L-4: every member of the agency reads the note (a shared item's: the platform's, whose owner adds it)
  perform private.grant_note_names_check(coalesce(v_agency, private.platform_agency_id()), p ->> 'summary_note');

  insert into public.grant_knowledge_items (owner_agency_id, scope, funder_id, opportunity_id, assistance_listings, doc_type, title, publisher,
                                            version_label, effective_date, author_type, source_url, mirror_url, summary_note, licence_status,
                                            max_quote_words, evidence_label, freshness_days, data_origin, retrieved_from, created_by)
  values (v_agency, p ->> 'scope', (p ->> 'funder_id')::bigint, (p ->> 'opportunity_id')::bigint,
          array(select jsonb_array_elements_text(case when jsonb_typeof(p -> 'assistance_listings') = 'array' then p -> 'assistance_listings' end)),
          p ->> 'doc_type', btrim(p ->> 'title'), nullif(btrim(p ->> 'publisher'), ''), nullif(btrim(p ->> 'version_label'), ''),
          (p ->> 'effective_date')::date, coalesce(p ->> 'author_type', 'unknown'), btrim(p ->> 'source_url'), nullif(btrim(p ->> 'mirror_url'), ''),
          nullif(btrim(p ->> 'summary_note'), ''), 'link_only', 0, p ->> 'evidence_label', (p ->> 'freshness_days')::int, 'live',
          'https://' || private.grant_knowledge_host(btrim(p ->> 'source_url')), auth.uid())
  returning * into v;

  perform private.audit(coalesce(v_agency, private.platform_agency_id()), null, 'grant_knowledge.add', 'grant_knowledge_item', v.id::text, null,
    jsonb_build_object('title', v.title, 'doc_type', v.doc_type, 'scope', v.scope, 'source_url', v.source_url, 'evidence_label', v.evidence_label),
    auth.uid());
  perform private.grant_review_notify(coalesce(v_agency, private.platform_agency_id()),
    private.grant_agency_admins(coalesce(v_agency, private.platform_agency_id())),
    'A knowledge item is waiting for license review: ' || left(v.title, 200) || '.', '/knowledge', 'grant_knowledge_review:' || v.id);
  return v.id;
end;
$$;
revoke execute on function public.grant_knowledge_item_add(jsonb) from public, anon, service_role;
grant execute on function public.grant_knowledge_item_add(jsonb) to authenticated;

-- public.grant_knowledge_item_review: from 20261124100142_grants_programs.sql
create or replace function public.grant_knowledge_item_review(p_id bigint, p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_before public.grant_knowledge_items;
  v_after public.grant_knowledge_items;
  v_status text := nullif(btrim(p ->> 'licence_status'), '');
  v_basis text := nullif(btrim(p ->> 'licence_basis'), '');
  v_reference text := nullif(btrim(p ->> 'licence_reference'), '');
  v_attribution text := nullif(btrim(p ->> 'attribution_text'), '');
  v_scope text[] := case when jsonb_typeof(p -> 'licence_scope') = 'array' then array(select jsonb_array_elements_text(p -> 'licence_scope')) end;
  v_expires date := (p ->> 'licence_expires_on')::date;
  v_label text;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'licence_status', 'licence_basis', 'licence_reference', 'licence_scope', 'licence_expires_on', 'third_party_flags', 'attribution_text',
       'max_quote_words', 'evidence_label'))
     or (p ? 'licence_scope' and jsonb_typeof(p -> 'licence_scope') not in ('array', 'null'))
     or (p ? 'third_party_flags' and jsonb_typeof(p -> 'third_party_flags') not in ('array', 'null'))
     or (p ? 'evidence_label' and coalesce(p ->> 'evidence_label', '') not in ('verified', 'verified_mirror'))
     or v_status = 'excluded' then
    raise exception 'A license check takes the license fields and, once the official page was read, verified or verified_mirror.' using errcode = '22023';
  end if;
  v_before := private.grant_knowledge_reach(p_id);
  if v_before.licence_status = 'excluded' then
    raise exception 'This item is excluded. Take it off the excluded list before its license check.' using errcode = '22023';
  end if;
  -- ruling T9-e (spec §5.8 "No text is copied", §7.3): a sample application is its applicant's copyrighted work, so it stays link only
  if v_before.doc_type = 'sample_application' and v_status is distinct from 'link_only' then
    raise exception 'This item has no recorded license, so its text cannot be stored or used.' using errcode = 'GR032';
  end if;
  -- Task 43a (Gate 3A M-3, ruling G3A-d): 17 U.S.C. 105 covers works of the U.S. federal government only, so a state, county or city page is never
  -- recorded as public domain, whoever attests it
  if v_status = 'public_domain_us_gov' and private.grant_knowledge_state_local_host(private.grant_knowledge_host(v_before.source_url)) then
    raise exception 'This item has no recorded license, so its text cannot be stored or used.' using errcode = 'GR032';
  end if;
  v_label := coalesce(p ->> 'evidence_label', v_before.evidence_label);
  if v_label = 'reported' then
    raise exception 'This item was reported by another site. Check it on the official page before it is used.' using errcode = 'GR045';
  end if;
  if v_label = 'verified_mirror' and v_before.mirror_url is null then
    raise exception 'verified_mirror names the mirror that was read, and this item has no mirror address.' using errcode = '22023';
  end if;
  if v_status is null
     or (v_status <> 'link_only' and v_basis is null)
     or (v_status = 'public_domain_us_gov' and (position('17 U.S.C. 105' in v_basis) = 0 or jsonb_typeof(p -> 'third_party_flags') is distinct from 'array'))
     or (v_status = 'open_licence' and (v_reference is null or v_reference !~ '^https://[^[:space:]]+$' or v_attribution is null))
     or (v_status in ('licensed', 'permission_on_file') and (v_reference is null or coalesce(cardinality(v_scope), 0) = 0 or v_expires is null)) then
    raise exception 'This item has no recorded license, so its text cannot be stored or used.' using errcode = 'GR032';
  end if;
  if v_status = 'open_licence' and coalesce(cardinality(v_scope), 0) > 0 and not v_scope @> array['store', 'quote', 'summarize', 'model_processing'] then
    raise exception 'An open license allows every use (it permits commercial use and derivatives) or none; record its scope as all four uses or empty.'
      using errcode = '22023';
  end if;
  if v_status in ('licensed', 'permission_on_file') and v_before.owner_agency_id is null then
    raise exception 'A license or a permission is one agency''s. Record it on the agency''s own item.' using errcode = '22023';
  end if;

  update public.grant_knowledge_items i
  set licence_status = v_status, licence_basis = v_basis, licence_reference = v_reference, licence_scope = v_scope, licence_expires_on = v_expires,
      third_party_flags = array(select jsonb_array_elements_text(case when jsonb_typeof(p -> 'third_party_flags') = 'array' then p -> 'third_party_flags' end)),
      attribution_text = v_attribution, evidence_label = v_label,
      max_quote_words = case when p ? 'max_quote_words' then (p ->> 'max_quote_words')::int
                             when v_status = i.licence_status then i.max_quote_words
                             when v_status = 'link_only' then 0 end,
      reviewed_by = auth.uid(), reviewed_at = now()
  where i.id = p_id
  returning * into v_after;

  perform private.audit(coalesce(v_after.owner_agency_id, private.platform_agency_id()), null, 'grant_knowledge.review', 'grant_knowledge_item',
    p_id::text,
    jsonb_build_object('licence_status', v_before.licence_status, 'licence_basis', v_before.licence_basis, 'licence_scope', v_before.licence_scope,
                       'licence_expires_on', v_before.licence_expires_on, 'evidence_label', v_before.evidence_label, 'reviewed_by', v_before.reviewed_by),
    jsonb_build_object('licence_status', v_after.licence_status, 'licence_basis', v_after.licence_basis, 'licence_scope', v_after.licence_scope,
                       'licence_expires_on', v_after.licence_expires_on, 'licence_reference', v_after.licence_reference,
                       'attribution_text', v_after.attribution_text, 'third_party_flags', v_after.third_party_flags,
                       'evidence_label', v_after.evidence_label, 'max_quote_words', v_after.max_quote_words),
    auth.uid());
end;
$$;
revoke execute on function public.grant_knowledge_item_review(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_knowledge_item_review(bigint, jsonb) to authenticated;

-- public.grant_knowledge_playbook_save: from 20261124100208_grants_security_fixes_2.sql
create or replace function public.grant_knowledge_playbook_save(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := (p ->> 'agency_id')::bigint;
  v_item public.grant_knowledge_items;
  v_text text;
  v_hash text;
  v_version bigint;
  v_stored boolean;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'id', 'agency_id', 'title', 'summary_note', 'scope', 'funder_id', 'opportunity_id', 'sections'))
     or v_agency is null or jsonb_typeof(p -> 'sections') is distinct from 'array' or jsonb_array_length(p -> 'sections') = 0
     or exists (select 1 from jsonb_array_elements(p -> 'sections') s
                where jsonb_typeof(s) <> 'object' or jsonb_typeof(s -> 'text') is distinct from 'string' or btrim(s ->> 'text') = '') then
    raise exception 'A playbook takes its agency, title and sections of text.' using errcode = '22023';
  end if;
  perform private.grant_knowledge_require_admin(v_agency);
  perform private.grant_knowledge_require_grant((p ->> 'opportunity_id')::bigint, v_agency);
  perform private.grant_note_names_check(v_agency, p ->> 'summary_note'); -- FR-2 fix round 1 (FR-x): the agency's staff read it, as L-4's notes
  -- as private.grant_reject_sensitive, on the playbook's own words
  if private.grant_sensitive_kind(p ->> 'title') is not null
     or exists (select 1 from jsonb_array_elements(p -> 'sections') s
                where private.grant_sensitive_kind(s ->> 'heading') is not null or private.grant_sensitive_kind(s ->> 'text') is not null) then
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020';
  end if;

  if p ? 'id' then
    v_item := private.grant_knowledge_reach((p ->> 'id')::bigint);
    if v_item.doc_type <> 'playbook' or v_item.owner_agency_id is distinct from v_agency then
      raise exception 'This is not a playbook of this agency.' using errcode = '22023';
    end if;
    if v_item.licence_status <> 'agency_owned' or not private.grant_knowledge_allows(v_item, 'store') then
      raise exception 'This item has no recorded license, so its text cannot be stored or used.' using errcode = 'GR032';
    end if;
    update public.grant_knowledge_items i
    set title = btrim(p ->> 'title'), summary_note = nullif(btrim(p ->> 'summary_note'), ''), scope = coalesce(p ->> 'scope', 'global'),
        funder_id = (p ->> 'funder_id')::bigint, opportunity_id = (p ->> 'opportunity_id')::bigint, reviewed_by = auth.uid(), reviewed_at = now()
    where i.id = v_item.id
    returning * into v_item;
  else
    insert into public.grant_knowledge_items (owner_agency_id, scope, funder_id, opportunity_id, doc_type, title, author_type, summary_note,
                                              licence_status, licence_basis, evidence_label, reviewed_by, reviewed_at, data_origin, retrieved_from,
                                              created_by)
    values (v_agency, coalesce(p ->> 'scope', 'global'), (p ->> 'funder_id')::bigint, (p ->> 'opportunity_id')::bigint, 'playbook',
            btrim(p ->> 'title'), 'agency', nullif(btrim(p ->> 'summary_note'), ''), 'agency_owned', 'Written by the agency', 'verified',
            auth.uid(), now(), 'live', 'agency', auth.uid())
    returning * into v_item;
  end if;

  v_text := (select string_agg(x.s ->> 'text', E'\n\n' order by x.n) from jsonb_array_elements(p -> 'sections') with ordinality x (s, n));
  -- the sections as stored: the heading trimmed (null when blank) and the kind defaulted, as the insert below writes them
  v_hash := encode(sha256(convert_to((select jsonb_agg(jsonb_build_object('heading', nullif(btrim(x.s ->> 'heading'), ''),
                                                                          'kind', coalesce(x.s ->> 'section_kind', 'other'), 'text', x.s ->> 'text')
                                                       order by x.n)
                                      from jsonb_array_elements(p -> 'sections') with ordinality x (s, n))::text, 'UTF8')), 'hex');
  insert into public.grant_knowledge_versions (item_id, owner_agency_id, mime, bytes, raw_sha256, text_hash, text_status, text_stored, pages,
                                               page_starts, retrieved_from, data_origin)
  values (v_item.id, v_agency, 'text/plain', octet_length(convert_to(v_text, 'UTF8')), encode(sha256(convert_to(v_text, 'UTF8')), 'hex'), v_hash,
          'read', true, 1, '{0}', 'agency', 'live')
  on conflict (item_id, text_hash) do nothing
  returning id into v_version;
  if v_version is null then
    select v.id, v.text_stored into v_version, v_stored from public.grant_knowledge_versions v where v.item_id = v_item.id and v.text_hash = v_hash;
    if not v_stored then
      update public.grant_knowledge_sections s set text = x.s ->> 'text'
      from jsonb_array_elements(p -> 'sections') x (s)
      where s.version_id = v_version and s.section_hash = encode(sha256(convert_to(x.s ->> 'text', 'UTF8')), 'hex');
      update public.grant_knowledge_versions v set text_stored = true
      where v.id = v_version and exists (select 1 from public.grant_knowledge_sections s where s.version_id = v_version and s.text is not null);
    end if;
  else
    insert into public.grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, section_kind, page_from, page_to,
                                                 char_start, char_end, section_hash, text)
    select v_version, v_item.id, v_agency, x.n, nullif(btrim(x.s ->> 'heading'), ''), coalesce(x.s ->> 'section_kind', 'other'), 1, 1, x.start,
           x.start + char_length(x.s ->> 'text'), encode(sha256(convert_to(x.s ->> 'text', 'UTF8')), 'hex'), x.s ->> 'text'
    from (select t.s, t.n::int as n,
                 coalesce(sum(char_length(t.s ->> 'text') + 2) over (order by t.n rows between unbounded preceding and 1 preceding), 0)::int as start
          from jsonb_array_elements(p -> 'sections') with ordinality t (s, n)) x;
  end if;
  update public.grant_knowledge_items i set current_version_id = v_version where i.id = v_item.id;

  perform private.audit(v_agency, null, 'grant_knowledge.playbook_save', 'grant_knowledge_item', v_item.id::text, null,
    jsonb_build_object('title', v_item.title, 'scope', v_item.scope, 'version_id', v_version, 'text_hash', v_hash), auth.uid());
  return v_item.id;
end;
$$;
revoke execute on function public.grant_knowledge_playbook_save(jsonb) from public, anon, service_role;
grant execute on function public.grant_knowledge_playbook_save(jsonb) to authenticated;

-- public.grant_knowledge_version_save: from 20261124100053_grants_gate_fix.sql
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
    raise exception 'This item has no recorded license, so its text cannot be stored or used.' using errcode = 'GR032';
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

-- private.grant_knowledge_seed: from 20261124100039_grants_knowledge_seed.sql
create or replace function private.grant_knowledge_seed() returns int
language plpgsql set search_path = ''
as $fn$
declare
  v_rows jsonb := $seed$
[
  {"title":"Guidance for Federal Financial Assistance (the 2024 revision of 2 CFR)","publisher":"Office of Management and Budget","citation":"89 FR 30046","version_label":"89 FR 30046","source_url":"https://www.govinfo.gov/content/pkg/FR-2024-04-22/html/2024-07496.htm","mirror_url":null,"mirror_label":null,"doc_type":"regulation","scope":"global","funder_key":null,"evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":180},
  {"title":"Proposal and Award Policies and Procedures Guide, Chapter I: Pre-Submission Information","publisher":"National Science Foundation","citation":"NSF 24-1, Chapter I","version_label":"NSF 24-1, Chapter I","source_url":"https://www.nsf.gov/policies/pappg/24-1/ch-1-pre-submission","mirror_url":null,"mirror_label":null,"doc_type":"policy_guide","scope":"funder","funder_key":"us:nsf","evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":90},
  {"title":"Proposal and Award Policies and Procedures Guide, Chapter II: Proposal Preparation Instructions","publisher":"National Science Foundation","citation":"NSF 24-1, Chapter II","version_label":"NSF 24-1, Chapter II","source_url":"https://www.nsf.gov/policies/pappg/24-1/ch-2-proposal-preparation","mirror_url":null,"mirror_label":null,"doc_type":"policy_guide","scope":"funder","funder_key":"us:nsf","evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":90},
  {"title":"Proposal and Award Policies and Procedures Guide, Chapter III: NSF Proposal Processing and Review","publisher":"National Science Foundation","citation":"NSF 24-1, Chapter III","version_label":"NSF 24-1, Chapter III","source_url":"https://www.nsf.gov/policies/pappg/24-1/ch-3-proposal-processing-review","mirror_url":null,"mirror_label":null,"doc_type":"policy_guide","scope":"funder","funder_key":"us:nsf","evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":90},
  {"title":"Proposal and Award Policies and Procedures Guide, Chapter IV: Non-Award Decisions and Transactions","publisher":"National Science Foundation","citation":"NSF 24-1, Chapter IV","version_label":"NSF 24-1, Chapter IV","source_url":"https://www.nsf.gov/policies/pappg/24-1/ch-4-non-award-decisions-transactions","mirror_url":null,"mirror_label":null,"doc_type":"policy_guide","scope":"funder","funder_key":"us:nsf","evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":90},
  {"title":"Proposal and Award Policies and Procedures Guide, Chapter X: Allowability of Costs","publisher":"National Science Foundation","citation":"NSF 24-1, Chapter X","version_label":"NSF 24-1, Chapter X","source_url":"https://www.nsf.gov/policies/pappg/24-1/ch-10-allowability-of-costs","mirror_url":null,"mirror_label":null,"doc_type":"policy_guide","scope":"funder","funder_key":"us:nsf","evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":90},
  {"title":"NSF Small Business Innovation Research and Small Business Technology Transfer solicitation","publisher":"National Science Foundation","citation":"NSF 26-510","version_label":"NSF 26-510","source_url":"https://www.nsf.gov/funding/opportunities/small-business-innovation-research-small-business-technology/nsf26-510/solicitation","mirror_url":null,"mirror_label":null,"doc_type":"nofo","scope":"funder","funder_key":"us:nsf","evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":null},
  {"title":"NSF notice to the research community on generative AI","publisher":"National Science Foundation","citation":"NSF notice on AI","version_label":null,"source_url":"https://www.nsf.gov/news/notice-to-the-research-community-on-ai","mirror_url":null,"mirror_label":null,"doc_type":"notice","scope":"funder","funder_key":"us:nsf","evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":90},
  {"title":"Simplified review framework for NIH research project grant applications","publisher":"National Institutes of Health","citation":"NOT-OD-24-010","version_label":"NOT-OD-24-010","source_url":"https://grants.nih.gov/grants/guide/notice-files/NOT-OD-24-010.html","mirror_url":null,"mirror_label":null,"doc_type":"notice","scope":"funder","funder_key":"us:hhs-nih","evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":90},
  {"title":"NIH policy on AI-written applications and the number of applications per investigator","publisher":"National Institutes of Health","citation":"NOT-OD-25-132","version_label":"NOT-OD-25-132","source_url":"https://grants.nih.gov/grants/guide/notice-files/NOT-OD-25-132.html","mirror_url":null,"mirror_label":null,"doc_type":"notice","scope":"funder","funder_key":"us:hhs-nih","evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":90},
  {"title":"NIH Grants Policy Statement 2.3.11: Availability and Confidentiality of Information","publisher":"National Institutes of Health","citation":"NIH GPS 2.3.11","version_label":null,"source_url":"https://grants.nih.gov/grants/policy/nihgps/HTML5/section_2/2.3.11_availability_and_confidentiality_of_information.htm","mirror_url":null,"mirror_label":null,"doc_type":"policy_guide","scope":"funder","funder_key":"us:hhs-nih","evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":90},
  {"title":"SF424 (R&R) Application Guide, Forms I: G.400 PHS 398 Research Plan Form","publisher":"National Institutes of Health","citation":"G.400","version_label":null,"source_url":"https://grants.nih.gov/grants/how-to-apply-application-guide/forms-i/general/g.400-phs-398-research-plan-form.htm","mirror_url":null,"mirror_label":null,"doc_type":"application_guide","scope":"funder","funder_key":"us:hhs-nih","evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":null},
  {"title":"PHS 2024-2 Omnibus Solicitation of the NIH, CDC and FDA for Small Business Innovation Research Grant Applications (Parent SBIR [R43/R44] Clinical Trial Not Allowed)","publisher":"National Institutes of Health","citation":"PA-24-245","version_label":"PA-24-245","source_url":"https://grants.nih.gov/grants/guide/pa-files/PA-24-245.html","mirror_url":null,"mirror_label":null,"doc_type":"nofo","scope":"funder","funder_key":"us:hhs-nih","evidence_label":"verified","licence_status":"link_only","summary_note":"Expired. Reissued as PA-27-100, the parent SBIR notice posted May 28, 2026; kept for history.","superseded":true,"superseded_by":"PA-27-100","freshness_days":null},
  {"title":"DOE SBIR/STTR Phase I tutorial","publisher":"Department of Energy, Office of Science","citation":"OSTI Phase I tutorial","version_label":null,"source_url":"https://science.osti.gov/SBIRLearning/FAQs/Tutorial-7","mirror_url":null,"mirror_label":null,"doc_type":"guidance_page","scope":"global","funder_key":null,"evidence_label":"verified","licence_status":"link_only","summary_note":"Who wrote it is not yet checked. A contractor may have, so confirm the author before recording it as public domain.","superseded":false,"superseded_by":null,"freshness_days":90},
  {"title":"Grant-related scams","publisher":"Grants.gov","citation":"Grants.gov scam page","version_label":null,"source_url":"https://www.grants.gov/learn-grants/grant-fraud/grant-related-scams.html","mirror_url":null,"mirror_label":null,"doc_type":"guidance_page","scope":"global","funder_key":null,"evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":90},
  {"title":"How to avoid government grant scams that offer free money for personal expenses","publisher":"Federal Trade Commission","citation":"FTC consumer alert, 2026-03-05","version_label":null,"source_url":"https://www.consumer.ftc.gov/consumer-alerts/2026/03/how-avoid-government-grant-scams-offer-free-money-personal-expenses","mirror_url":null,"mirror_label":null,"doc_type":"guidance_page","scope":"global","funder_key":null,"evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":90},
  {"title":"Grants (SBA funding programs)","publisher":"Small Business Administration","citation":"SBA grants page","version_label":null,"source_url":"https://www.sba.gov/funding-programs/grants","mirror_url":null,"mirror_label":null,"doc_type":"guidance_page","scope":"global","funder_key":null,"evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":90},
  {"title":"Uniform Guidance, Subpart A: Acronyms and Definitions","publisher":"Office of Management and Budget","citation":"2 CFR 200.1","version_label":"2 CFR 200.1","source_url":"https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-2?part=200&subpart=A","mirror_url":"https://www.law.cornell.edu/cfr/text/2/200.1","mirror_label":"unofficial mirror","doc_type":"regulation","scope":"global","funder_key":null,"evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":180},
  {"title":"Uniform Guidance, Subpart C: Pre-Federal Award Requirements and Contents of Federal Awards","publisher":"Office of Management and Budget","citation":"2 CFR 200.202–200.211","version_label":"2 CFR 200.202–200.211","source_url":"https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-2?part=200&subpart=C","mirror_url":"https://www.law.cornell.edu/cfr/text/2/part-200/subpart-C","mirror_label":"unofficial mirror","doc_type":"regulation","scope":"global","funder_key":null,"evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":180},
  {"title":"Uniform Guidance, Subpart D: Post Federal Award Requirements","publisher":"Office of Management and Budget","citation":"2 CFR 200.300–200.301","version_label":"2 CFR 200.300–200.301","source_url":"https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-2?part=200&subpart=D","mirror_url":"https://www.law.cornell.edu/cfr/text/2/part-200/subpart-D","mirror_label":"unofficial mirror","doc_type":"regulation","scope":"global","funder_key":null,"evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":180},
  {"title":"Uniform Guidance, Subpart E: Cost Principles","publisher":"Office of Management and Budget","citation":"2 CFR 200.400–200.476","version_label":"2 CFR 200.400–200.476","source_url":"https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-2?part=200&subpart=E","mirror_url":"https://www.law.cornell.edu/cfr/text/2/part-200/subpart-E","mirror_label":"unofficial mirror","doc_type":"regulation","scope":"global","funder_key":null,"evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":180},
  {"title":"Uniform Guidance, Appendix I: Full Text of Notice of Funding Opportunity","publisher":"Office of Management and Budget","citation":"2 CFR 200 Appendix I","version_label":"2 CFR 200 Appendix I","source_url":"https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-2?part=200&appendix=Appendix%20I%20to%20Part%20200","mirror_url":"https://www.law.cornell.edu/cfr/text/2/appendix-I_to_part_200","mirror_label":"unofficial mirror","doc_type":"regulation","scope":"global","funder_key":null,"evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":180},
  {"title":"Department of Education grants, Subpart D: How Grants Are Made (general selection criteria)","publisher":"Department of Education","citation":"34 CFR 75.210","version_label":"34 CFR 75.210","source_url":"https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-34?part=75&subpart=D","mirror_url":"https://www.law.cornell.edu/cfr/text/34/75.210","mirror_label":"unofficial mirror","doc_type":"regulation","scope":"global","funder_key":null,"evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":180},
  {"title":"Definitions that apply to all Department of Education programs","publisher":"Department of Education","citation":"34 CFR 77.1","version_label":"34 CFR 77.1","source_url":"https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-34?part=77","mirror_url":"https://www.law.cornell.edu/cfr/text/34/77.1","mirror_label":"unofficial mirror","doc_type":"regulation","scope":"global","funder_key":null,"evidence_label":"verified","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":180},
  {"title":"Proposal and Award Policies and Procedures Guide 24-1, Supplement 1","publisher":"National Science Foundation","citation":"NSF 26-200","version_label":"NSF 26-200","source_url":"https://www.nsf.gov/policies/document/pappg24-1-supplement-1","mirror_url":null,"mirror_label":null,"doc_type":"policy_guide","scope":"funder","funder_key":"us:nsf","evidence_label":"reported","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":90},
  {"title":"Proposal and Award Policies and Procedures Guide 24-1, Supplement 2","publisher":"National Science Foundation","citation":"NSF 26-202","version_label":"NSF 26-202","source_url":"https://www.nsf.gov/policies/document/pappg24-1-supplement-2","mirror_url":null,"mirror_label":null,"doc_type":"policy_guide","scope":"funder","funder_key":"us:nsf","evidence_label":"reported","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":90},
  {"title":"NIH, CDC and FDA Small Business Innovation Research Grant (Parent SBIR [R43/R44] Clinical Trial Optional)","publisher":"National Institutes of Health","citation":"PA-27-100","version_label":"PA-27-100","source_url":"https://simpler.grants.gov/opportunity/d1ba49e5-3684-4420-849a-ab2330ec493e","mirror_url":null,"mirror_label":null,"doc_type":"nofo","scope":"funder","funder_key":"us:hhs-nih","evidence_label":"reported","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":null},
  {"title":"NIH Small Business Technology Transfer Grant (Parent STTR [R41/R42] Clinical Trial Optional)","publisher":"National Institutes of Health","citation":"PA-27-102","version_label":"PA-27-102","source_url":"https://simpler.grants.gov/opportunity/ee37f2de-b959-4b45-86a9-43d06c944f24","mirror_url":null,"mirror_label":null,"doc_type":"nofo","scope":"funder","funder_key":"us:hhs-nih","evidence_label":"reported","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":null},
  {"title":"SBIR and STTR Policy Directive (May 2023)","publisher":"Small Business Administration","citation":"SBA SBIR/STTR Policy Directive","version_label":null,"source_url":"https://www.sbir.gov/sites/default/files/documents/SBA%20SBIR_STTR_POLICY_DIRECTIVE_May2023.pdf","mirror_url":null,"mirror_label":null,"doc_type":"policy_guide","scope":"global","funder_key":null,"evidence_label":"reported","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":90},
  {"title":"Small Business Innovation and Economic Security Act","publisher":"United States Congress","citation":"P.L. 119-83","version_label":"P.L. 119-83","source_url":"https://www.govinfo.gov/content/pkg/PLAW-119publ83/html/PLAW-119publ83.htm","mirror_url":null,"mirror_label":null,"doc_type":"other","scope":"global","funder_key":null,"evidence_label":"reported","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":null},
  {"title":"DOE SBIR and STTR programs","publisher":"Department of Energy","citation":"DOE SBIR/STTR FOA Part V.A","version_label":null,"source_url":"https://www.energy.gov/technologycommercialization/doe-small-business-innovation-research-sbir-and-small-business","mirror_url":null,"mirror_label":null,"doc_type":"program_page","scope":"global","funder_key":null,"evidence_label":"reported","licence_status":"link_only","summary_note":"Research reported that Part V.A of DOE's current SBIR and STTR funding opportunity sets its merit review criteria; this is not yet read on the official page.","superseded":false,"superseded_by":null,"freshness_days":null},
  {"title":"Small Business Innovation Research and Technology Transfer Programs (SBIR/STTR)","publisher":"National Institute of Food and Agriculture","citation":"USDA NIFA SBIR","version_label":null,"source_url":"https://www.nifa.usda.gov/grants/programs/small-business-innovation-research-program-sbir","mirror_url":null,"mirror_label":null,"doc_type":"program_page","scope":"global","funder_key":null,"evidence_label":"reported","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":null},
  {"title":"Small Business Innovation Research Grants Program","publisher":"National Institute of Food and Agriculture","citation":"7 CFR 3403","version_label":"7 CFR 3403","source_url":"https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-7?part=3403","mirror_url":null,"mirror_label":null,"doc_type":"regulation","scope":"global","funder_key":null,"evidence_label":"reported","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":180},
  {"title":"FY 2025 EDA Public Works and Economic Adjustment Assistance Programs","publisher":"Economic Development Administration","citation":"EDA PWEAA NOFO","version_label":null,"source_url":"https://simpler.grants.gov/opportunity/b5365cea-b07c-4e8d-8313-e23ab0fd3766","mirror_url":null,"mirror_label":null,"doc_type":"nofo","scope":"global","funder_key":null,"evidence_label":"reported","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":null},
  {"title":"Economic Development Administration regulations: eligibility, application requirements and evaluation criteria","publisher":"Economic Development Administration","citation":"13 CFR 301–307","version_label":"13 CFR 301–307","source_url":"https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-13?chapter=III","mirror_url":null,"mirror_label":null,"doc_type":"regulation","scope":"global","funder_key":null,"evidence_label":"reported","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":180},
  {"title":"Rural Business Development Grants","publisher":"USDA Rural Development","citation":"7 CFR 4280 subpart E","version_label":"7 CFR 4280 subpart E","source_url":"https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-7?part=4280&subpart=E","mirror_url":null,"mirror_label":null,"doc_type":"regulation","scope":"global","funder_key":null,"evidence_label":"reported","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":180},
  {"title":"Grants.gov Learning Center","publisher":"Grants.gov","citation":"Grants.gov Learning Center","version_label":null,"source_url":"https://www.grants.gov/learn-grants","mirror_url":null,"mirror_label":null,"doc_type":"guidance_page","scope":"global","funder_key":null,"evidence_label":"reported","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":90},
  {"title":"SF-424 family forms and instructions","publisher":"Grants.gov","citation":"OMB 4040-0004","version_label":"OMB 4040-0004","source_url":"https://www.grants.gov/forms/forms-repository/sf-424-family","mirror_url":null,"mirror_label":null,"doc_type":"form_instructions","scope":"global","funder_key":null,"evidence_label":"reported","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":90},
  {"title":"Improving Oversight of Federal Grantmaking (Executive Order 14332)","publisher":"Executive Office of the President","citation":"EO 14332","version_label":"EO 14332","source_url":"https://www.govinfo.gov/content/pkg/FR-2025-08-12/html/2025-15344.htm","mirror_url":null,"mirror_label":null,"doc_type":"other","scope":"global","funder_key":null,"evidence_label":"reported","licence_status":"link_only","summary_note":null,"superseded":false,"superseded_by":null,"freshness_days":null},
  {"title":"NIAID sample applications and summary statements","publisher":"National Institute of Allergy and Infectious Diseases","citation":"NIAID sample applications","version_label":null,"source_url":"https://www.niaid.nih.gov/grants-contracts/sample-applications","mirror_url":null,"mirror_label":null,"doc_type":"sample_application","scope":"funder","funder_key":"us:hhs-nih","evidence_label":"reported","licence_status":"link_only","summary_note":"Funded NIH applications that NIAID posts with the applicants' permission, with their summary statements. The applicants hold the copyright, so we keep the link and this note only.","superseded":false,"superseded_by":null,"freshness_days":null},
  {"title":"NEH sample narrative: Summer Stipends (American history)","publisher":"National Endowment for the Humanities","citation":"NEH sample narratives","version_label":null,"source_url":"https://essentials.neh.gov/sites/default/files/inline-files/american_history_summer_stipends_sample_application.pdf","mirror_url":null,"mirror_label":null,"doc_type":"sample_application","scope":"global","funder_key":null,"evidence_label":"reported","licence_status":"link_only","summary_note":"A funded applicant's narrative and bibliography that NEH posts as a sample, sometimes redacted; NEH says samples are not models. The applicant holds the copyright, so we keep the link and this note only.","superseded":false,"superseded_by":null,"freshness_days":null}
]$seed$;
  v_added int;
begin
  insert into public.grant_knowledge_items (owner_agency_id, scope, funder_id, doc_type, title, publisher, version_label, source_url, mirror_url,
                                            summary_note, licence_status, max_quote_words, evidence_label, freshness_days, data_origin, retrieved_from)
  select null, r.scope, f.id, r.doc_type, r.title, r.publisher, r.version_label, r.source_url, r.mirror_url, r.summary_note, r.licence_status, 0,
         r.evidence_label, r.freshness_days, 'live', 'https://' || private.grant_knowledge_host(r.source_url)
  from jsonb_to_recordset(v_rows) as r (title text, publisher text, version_label text, source_url text, mirror_url text, doc_type text, scope text,
                                         funder_key text, evidence_label text, licence_status text, summary_note text, freshness_days int)
  left join public.grant_funders f on f.funder_key = r.funder_key
  on conflict ((coalesce(owner_agency_id, 0)), source_url) where source_url is not null do nothing;
  get diagnostics v_added = row_count;

  -- a superseded item names its successor by citation (ruling T9-c); a link a person changed since is left alone
  update public.grant_knowledge_items i
  set superseded_by = n.id
  from jsonb_to_recordset(v_rows) as r (source_url text, superseded_by text)
  join jsonb_to_recordset(v_rows) as s (source_url text, citation text) on s.citation = r.superseded_by
  join public.grant_knowledge_items n on n.owner_agency_id is null and n.source_url = s.source_url
  where i.owner_agency_id is null and i.source_url = r.source_url and i.superseded_by is null;

  -- who is told: the platform's owners and admins, once, as grant_knowledge_item_add tells them of one shared item (nobody while the platform
  -- has no agency of its own, as on a new database)
  if v_added > 0 then
    perform private.grant_review_notify(private.platform_agency_id(), private.grant_agency_admins(private.platform_agency_id()),
      'New shared documents are waiting for license review: ' || v_added || '.', '/knowledge', 'grant_knowledge_seed');
  end if;
  return v_added;
end;
$fn$;
revoke execute on function private.grant_knowledge_seed() from public, anon, authenticated, service_role;

-- private.grant_research_daily: from 20261124100141_grants_gate_fix_seven.sql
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
  -- date, Task 32 I-2), and the owners and admins of the agency of each approved one are told. The mark is the "once". Task 42d fix round 1
  -- (M-4): the mark stores its reason, licence_ended, so the rule's words keep the notice's story; a term moved later does not clear it (the
  -- step below stops storing the text, which grant_ai_rule_source_holds needs) until the document is fetched again and holds the rule.
  for r in
    with ended as (
      update public.grant_ai_use_rules u set source_changed_at = now(), source_changed_reason = 'licence_ended'
      from public.grant_knowledge_items i
      where i.id = u.item_id and u.superseded_at is null and u.source_changed_at is null
        and u.rule in ('disclosure_required', 'disclosure_encouraged', 'allowed') and i.licence_expires_on < current_date
      returning u.approved_at, coalesce(u.owner_agency_id, private.platform_agency_id()) as agency, i.id as item_id, i.opportunity_id
    )
    select distinct e.agency, e.item_id, e.opportunity_id from ended e where e.approved_at is not null
  loop
    perform private.grant_review_notify(r.agency, private.grant_agency_admins(r.agency), 'An AI rule needs checking: its source document''s license has ended.',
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

-- private.grant_ai_rule_cite: from 20261124100054_grants_gate_fix_two.sql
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
    -- Gate 3A I-1: an attested quote stays within the item's word limit too (0 for a link-only document a member added, and when none is
    -- recorded: Task 18a fix round 1)
    if v_quote is not null and cardinality(string_to_array(v_quote, ' ')) > coalesce(v_item.max_quote_words, 0) then
      raise exception 'This document''s license does not let us quote these words.' using errcode = 'GR032';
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
    raise exception 'This document''s license does not let us quote these words.' using errcode = 'GR032';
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

-- public.grant_profile_save: from 20261124100111_grants_approval_integrity.sql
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
    raise exception 'This document''s license does not let us quote these words.' using errcode = 'GR032';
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

-- public.grant_profile_item_add: from 20261124100135_grants_gate_fix_one_b.sql
create or replace function public.grant_profile_item_add(p_profile_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_prof public.grant_funder_profiles := private.grant_profile_reach(p_profile_id, v_agency);
  v_quote text := private.grant_quote_clean(p ->> 'quote');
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
  if not private.grant_claim_numbers_in(p ->> 'text', p ->> 'quote') then
    raise exception 'Every number and number word in the statement must be written in its quote.' using errcode = '22023';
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
    raise exception 'This document''s license does not let us quote these words.' using errcode = 'GR032';
  end if;
  if v_section.text is not null then
    -- the matcher's own position: the section text is normalized, so it is the text's own and the cleaned quote lines up with it
    v_at := private.grant_quote_at(v_section.text, p ->> 'quote');
    if v_at = 0 then
      raise exception 'These words were not found in the official document. Copy the sentence exactly as it is written.' using errcode = 'GR031';
    end if;
  end if;
  -- Task 42a (Gate 3C I-6): a statement is shared research, so it names none of this agency's customers (a grant workspace's company, or its
  -- confirmed legal name) in its own words. A public record may: the name stands when the quote, found in the stored text, names it too.
  if private.grant_names_customer(p ->> 'text', p ->> 'quote', coalesce(v_at, 0) > 0,
       array(select c.name from public.grant_workspaces w join public.clients k on k.id = w.client_id
             join public.companies c on c.id = w.company_id where k.agency_id = v_agency
             union
             select f.value #>> '{}' from public.grant_facts f join public.grant_workspaces w on w.id = f.workspace_id
             join public.clients k on k.id = w.client_id
             where k.agency_id = v_agency and f.field_key = 'legal_name' and f.state = 'confirmed')) then
    raise exception 'Write only what the funder''s document says. This statement names one of your customers.' using errcode = 'GR053';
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

update public.grant_sources set status_reason = 'No license' where key = 'licensed_database' and status_reason = 'No licence';
