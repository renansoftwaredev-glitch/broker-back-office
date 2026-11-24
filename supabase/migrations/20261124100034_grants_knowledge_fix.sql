-- Grant intelligence Phase 3 Task 5, fix round 1 (task-5-review.md; ruling T3-c). 20261124100033_grants_knowledge.sql is unchanged; every
-- function re-created here carries its full body and its grants.
--  * I1, M1: source_url and mirror_url are plain https addresses: an ASCII host name (letters, digits, hyphens, dots; no empty label, so no
--    trailing dot), an optional port, then printable ASCII with no backslash. No user info, no percent sign or non-ASCII character in the
--    host. On these, the WHATWG parser (the fetcher) and private.grant_knowledge_host read the same host. The host parser returns null for
--    anything else, and grant_knowledge_item_add and grant_knowledge_item_auto refuse that (22023).
--  * I4: licence_basis may be null only for link_only and excluded. M5: agency_owned only on a playbook (an item with no source_url).
--  * I3, I5, M3, M4, M6: grant_knowledge_item_review records evidence_label (verified or verified_mirror, once a person read the official
--    page; GR045 while it stays reported). It requires spec §7.2's Needs for each status from §4.2's columns, resets max_quote_words to the
--    new status's default unless the review gives one, and refuses an excluded item. grant_knowledge_item_unexclude is the one way back from
--    excluded, and it is audited.
--  * I2, I6: grant_knowledge_playbook_save stores text only while the playbook's licence allows `store` (GR032), and an earlier text saved
--    again makes its version current again.
--  * I7: grant_knowledge_version_save stores the text of an unchanged document once the licence allows `store`.

-- ---------------------------------------------------------------- table checks

alter table public.grant_knowledge_items
  drop constraint grant_knowledge_items_source_url_check,
  drop constraint grant_knowledge_items_mirror_url_check,
  add constraint grant_knowledge_items_source_url_check check (char_length(source_url) <= 2000 and strpos(source_url, chr(92)) = 0
    and source_url ~ '^https://[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*(:[0-9]{1,5})?([/?#][!-~]*)?$'),
  add constraint grant_knowledge_items_mirror_url_check check (char_length(mirror_url) <= 2000 and strpos(mirror_url, chr(92)) = 0
    and mirror_url ~ '^https://[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*(:[0-9]{1,5})?([/?#][!-~]*)?$'),
  add constraint grant_knowledge_items_basis_required_check check (licence_status in ('link_only', 'excluded') or nullif(btrim(licence_basis), '') is not null),
  add constraint grant_knowledge_items_agency_owned_check check (licence_status <> 'agency_owned' or source_url is null);

-- ---------------------------------------------------------------- the host

-- The host of a plain https address (the table's form), lower case, without its port; null for any other address.
create or replace function private.grant_knowledge_host(p_url text) returns text
language sql immutable set search_path = ''
as $$
  select case when x.a ~ '^[a-z0-9-]+(\.[a-z0-9-]+)*(:[0-9]{1,5})?$' then split_part(x.a, ':', 1) end
  from (select lower(substring(p_url from '^https://([^/?#]*)')) as a) x;
$$;
revoke execute on function private.grant_knowledge_host(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- member writers (P7)

-- As 20261124100033; new: an address whose host is not a plain host name is refused (22023), before its origin is read from it.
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
     or p ->> 'doc_type' = 'playbook' or private.grant_knowledge_host(btrim(p ->> 'source_url')) is null then
    raise exception 'A knowledge item takes its description and official address; its licence is recorded by the review.' using errcode = '22023';
  end if;
  v_agency := (p ->> 'agency_id')::bigint;
  perform private.grant_knowledge_require_admin(v_agency);
  perform private.grant_knowledge_require_grant((p ->> 'opportunity_id')::bigint, v_agency);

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
    'A knowledge item is waiting for licence review: ' || left(v.title, 200) || '.', '/knowledge', 'grant_knowledge_review:' || v.id);
  return v.id;
end;
$$;
revoke execute on function public.grant_knowledge_item_add(jsonb) from public, anon, service_role;
grant execute on function public.grant_knowledge_item_add(jsonb) to authenticated;

-- The licence check (spec §7.2). p: licence_status (required) and the fields its Needs name, from spec §4.2's columns:
--  * public_domain_us_gov: licence_basis citing 17 U.S.C. 105, and third_party_flags (the recorded check for third-party text, contractor
--    authorship and logos; an empty list when none was found);
--  * open_licence: licence_basis (the licence's name and version), licence_reference (its https URL) and attribution_text; licence_scope empty
--    (a licence without commercial use and derivatives, which allows nothing) or every use, never part (22023);
--  * licensed: licence_basis, licence_reference (the agreement), licence_scope and licence_expires_on (its term);
--  * permission_on_file: licence_basis, licence_reference (the signed permission), licence_scope and licence_expires_on (its expiry); the
--    grantor and the date signed have no column of their own;
--  * agency_owned: licence_basis (a playbook only: the table refuses it on an item with an address); link_only: nothing more.
-- licensed and permission_on_file are one agency's: refused on a shared item (22023). Missing Needs raise GR032. evidence_label (verified or
-- verified_mirror) records that a person read the official page; GR045 while the label stays reported. max_quote_words, when left out, is kept
-- if the status is unchanged and otherwise takes the status's default (0 for link_only, no limit for the others). An excluded item is taken
-- off the list with grant_knowledge_item_unexclude first; excluding is grant_knowledge_item_exclude. The platform owner's review of a shared
-- item counts for every agency. A status that does not allow `store` drops the stored text (the text guard).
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
    raise exception 'A licence check takes the licence fields and, once the official page was read, verified or verified_mirror.' using errcode = '22023';
  end if;
  v_before := private.grant_knowledge_reach(p_id);
  if v_before.licence_status = 'excluded' then
    raise exception 'This item is excluded. Take it off the excluded list before its licence check.' using errcode = '22023';
  end if;
  v_label := coalesce(p ->> 'evidence_label', v_before.evidence_label);
  if v_label = 'reported' then
    raise exception 'This item was reported by another site. Check it on the official page before it is used.' using errcode = 'GR045';
  end if;
  if v_status is null
     or (v_status <> 'link_only' and v_basis is null)
     or (v_status = 'public_domain_us_gov' and (position('17 U.S.C. 105' in v_basis) = 0 or jsonb_typeof(p -> 'third_party_flags') is distinct from 'array'))
     or (v_status = 'open_licence' and (v_reference is null or v_reference !~ '^https://[^[:space:]]+$' or v_attribution is null))
     or (v_status in ('licensed', 'permission_on_file') and (v_reference is null or coalesce(cardinality(v_scope), 0) = 0 or v_expires is null)) then
    raise exception 'This item has no recorded licence, so its text cannot be stored or used.' using errcode = 'GR032';
  end if;
  if v_status = 'open_licence' and coalesce(cardinality(v_scope), 0) > 0 and not v_scope @> array['store', 'quote', 'summarize', 'model_processing'] then
    raise exception 'An open licence allows every use (it permits commercial use and derivatives) or none; record its scope as all four uses or empty.'
      using errcode = '22023';
  end if;
  if v_status in ('licensed', 'permission_on_file') and v_before.owner_agency_id is null then
    raise exception 'A licence or a permission is one agency''s. Record it on the agency''s own item.' using errcode = '22023';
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

-- Takes an item off the excluded list (M4): back to link_only with no quotes, waiting for a new licence review. Audited with the reason it
-- was excluded. 22023 for an item that is not excluded.
create function public.grant_knowledge_item_unexclude(p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_before public.grant_knowledge_items;
begin
  v_before := private.grant_knowledge_reach(p_id);
  if v_before.licence_status <> 'excluded' then
    raise exception 'This item is not excluded.' using errcode = '22023';
  end if;
  update public.grant_knowledge_items i set licence_status = 'link_only', excluded_reason = null, max_quote_words = 0 where i.id = p_id;
  perform private.audit(coalesce(v_before.owner_agency_id, private.platform_agency_id()), null, 'grant_knowledge.unexclude', 'grant_knowledge_item',
    p_id::text, jsonb_build_object('licence_status', 'excluded', 'excluded_reason', v_before.excluded_reason),
    jsonb_build_object('licence_status', 'link_only'), auth.uid());
end;
$$;
revoke execute on function public.grant_knowledge_item_unexclude(bigint) from public, anon, service_role;
grant execute on function public.grant_knowledge_item_unexclude(bigint) to authenticated;

-- As 20261124100033; new: a playbook saved again must still be agency_owned with a licence that allows `store` (a link_only or revoked one
-- gets no text back, GR032), and a text equal to an earlier version's makes that version current again (its text restored if it was dropped).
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
      raise exception 'This item has no recorded licence, so its text cannot be stored or used.' using errcode = 'GR032';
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
  v_hash := encode(sha256(convert_to(v_text, 'UTF8')), 'hex');
  insert into public.grant_knowledge_versions (item_id, owner_agency_id, mime, bytes, raw_sha256, text_hash, text_status, text_stored, pages,
                                               page_starts, retrieved_from, data_origin)
  values (v_item.id, v_agency, 'text/plain', octet_length(convert_to(v_text, 'UTF8')), v_hash, v_hash, 'read', true, 1, '{0}', 'agency', 'live')
  on conflict (item_id, text_hash) do nothing
  returning id into v_version;
  if v_version is null then
    select v.id, v.text_stored into v_version, v_stored from public.grant_knowledge_versions v where v.item_id = v_item.id and v.text_hash = v_hash;
    if not v_stored then
      update public.grant_knowledge_sections s set text = x.s ->> 'text'
      from jsonb_array_elements(p -> 'sections') x (s)
      where s.version_id = v_version and s.section_hash = encode(sha256(convert_to(x.s ->> 'text', 'UTF8')), 'hex');
      update public.grant_knowledge_versions v set text_stored = true where v.id = v_version;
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

-- ---------------------------------------------------------------- service-role writers (P7)

-- As 20261124100033; new: when the same text comes again and its version kept no text, but the licence now allows `store`, each section's
-- text is stored (matched by section_hash) and the version is marked text_stored.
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
  v_store := private.grant_knowledge_allows(v_item, 'store');

  insert into public.grant_knowledge_versions (item_id, owner_agency_id, url_fetched, final_url, http_status, etag, last_modified, mime, bytes,
                                               raw_sha256, text_hash, text_status, text_stored, pages, page_starts, retrieved_at, retrieved_from,
                                               data_origin)
  values (v_item.id, v_item.owner_agency_id, p ->> 'url_fetched', p ->> 'final_url', (p ->> 'http_status')::int, p ->> 'etag', p ->> 'last_modified',
          p ->> 'mime', (p ->> 'bytes')::bigint, p ->> 'raw_sha256', p ->> 'text_hash', p ->> 'text_status', v_store, (p ->> 'pages')::int,
          array(select x::int from jsonb_array_elements_text(p -> 'page_starts') x), coalesce((p ->> 'retrieved_at')::timestamptz, now()),
          p ->> 'retrieved_from', p ->> 'data_origin')
  on conflict (item_id, text_hash) do nothing
  returning id into v_id;

  if v_id is null then
    select v.id, v.text_stored into v_id, v_stored from public.grant_knowledge_versions v where v.item_id = v_item.id and v.text_hash = p ->> 'text_hash';
    if v_store and not v_stored then
      update public.grant_knowledge_sections s set text = x.text
      from jsonb_to_recordset(coalesce(p -> 'sections', '[]')) as x (section_hash text, text text)
      where s.version_id = v_id and s.section_hash = x.section_hash;
      update public.grant_knowledge_versions v set text_stored = true where v.id = v_id;
    end if;
  else
    insert into public.grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, section_kind, page_from, page_to,
                                                 char_start, char_end, section_hash, text)
    select v_id, v_item.id, v_item.owner_agency_id, x.section_no, x.heading, coalesce(x.section_kind, 'other'), x.page_from, x.page_to,
           x.char_start, x.char_end, x.section_hash, case when v_store then x.text end
    from jsonb_to_recordset(coalesce(p -> 'sections', '[]')) as x (section_no int, heading text, section_kind text, page_from int, page_to int,
                                                                   char_start int, char_end int, section_hash text, text text);
  end if;
  update public.grant_knowledge_items i set current_version_id = v_id where i.id = v_item.id;
  return v_id;
end;
$$;
revoke execute on function public.grant_knowledge_version_save(jsonb) from public, anon, authenticated;
grant execute on function public.grant_knowledge_version_save(jsonb) to service_role;
