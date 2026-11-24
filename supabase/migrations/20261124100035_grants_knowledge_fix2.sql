-- Grant intelligence Phase 3 Task 5, fix round 2 (task-5-rereview.md; ruling T3-c). 20261124100033 and 20261124100034 are unchanged; every
-- function re-created here carries its full body and its grants.
--  * 1: verified_mirror names the mirror that was read: the table requires mirror_url with it, and grant_knowledge_item_add and
--    grant_knowledge_item_review refuse it first (22023).
--  * 2: text_stored is true only when at least one of the version's sections holds text (grant_knowledge_version_save and
--    grant_knowledge_playbook_save).
--  * 3: private.grant_knowledge_url_ok is the one definition of a plain https address (510's form). The table checks call it, and
--    grant_knowledge_item_add and grant_knowledge_item_auto call it before their insert, so a refused address raises 22023, never 23514.
--  * 5: a playbook version's text_hash covers its headings and section kinds as well as its text, so a save that changes only a heading or a
--    kind is a new version.

-- ---------------------------------------------------------------- addresses and the mirror

-- A plain https address: an ASCII host name (no empty label), an optional port, then printable ASCII with no backslash. Null for null.
create function private.grant_knowledge_url_ok(p_url text) returns boolean
language sql immutable set search_path = ''
as $$
  select char_length(p_url) <= 2000 and strpos(p_url, chr(92)) = 0
     and p_url ~ '^https://[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*(:[0-9]{1,5})?([/?#][!-~]*)?$';
$$;
revoke execute on function private.grant_knowledge_url_ok(text) from public, anon, authenticated, service_role;

alter table public.grant_knowledge_items
  drop constraint grant_knowledge_items_source_url_check,
  drop constraint grant_knowledge_items_mirror_url_check,
  add constraint grant_knowledge_items_source_url_check check (private.grant_knowledge_url_ok(source_url)),
  add constraint grant_knowledge_items_mirror_url_check check (private.grant_knowledge_url_ok(mirror_url)),
  add constraint grant_knowledge_items_mirror_read_check check (evidence_label <> 'verified_mirror' or mirror_url is not null);

-- ---------------------------------------------------------------- member writers (P7)

-- As 20261124100034; new: the addresses are checked with private.grant_knowledge_url_ok, and verified_mirror needs a mirror_url (22023).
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

-- As 20261124100034 (its Needs, codes and defaults are described there); new: verified_mirror on an item with no mirror_url is refused (22023).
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
  if v_label = 'verified_mirror' and v_before.mirror_url is null then
    raise exception 'verified_mirror names the mirror that was read, and this item has no mirror address.' using errcode = '22023';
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

-- As 20261124100034; new: the version's text_hash is the sha-256 of the sections as saved (each one's heading, kind and text, in order), so a
-- changed heading or kind is a new version (raw_sha256 stays the hash of the joined text, the bytes counted). A version whose text was
-- dropped and comes again is marked text_stored only once a section holds text again.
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

-- ---------------------------------------------------------------- service-role writers (P7)

-- As 20261124100034; new: text_stored is set only once a section of the version holds text (a version with no sections, or whose sections
-- carry no text, stays false), on a new version and on the same text saved again.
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
          p ->> 'mime', (p ->> 'bytes')::bigint, p ->> 'raw_sha256', p ->> 'text_hash', p ->> 'text_status', false, (p ->> 'pages')::int,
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

-- As 20261124100033; new: an address that is not a plain https address is refused (22023) before the insert.
create or replace function public.grant_knowledge_item_auto(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner bigint;
  v_url text := btrim(p ->> 'source_url');
  v_host text := private.grant_knowledge_host(btrim(p ->> 'source_url'));
  v_federal boolean;
  v_id bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'opportunity_id', 'source_url', 'title', 'doc_type', 'freshness_days', 'data_origin', 'retrieved_from'))
     or v_host is null or not coalesce(private.grant_knowledge_url_ok(v_url), false) then
    raise exception 'A grant''s document takes its grant, https address, title and origin.' using errcode = '22023';
  end if;
  select o.owner_agency_id into v_owner from public.grant_opportunities o where o.id = (p ->> 'opportunity_id')::bigint;
  if not found then
    raise exception 'This grant was not found. Open the Grant Finder again.' using errcode = 'GR021';
  end if;
  v_federal := private.grant_knowledge_federal_host(v_host);

  insert into public.grant_knowledge_items (owner_agency_id, scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis,
                                            max_quote_words, evidence_label, freshness_days, data_origin, retrieved_from)
  values (v_owner, 'program', (p ->> 'opportunity_id')::bigint, coalesce(p ->> 'doc_type', 'other'), btrim(p ->> 'title'), v_url,
          case when v_federal then 'public_domain_us_gov' else 'link_only' end,
          case when v_federal then '17 U.S.C. 105; federal notice from ' || v_host else 'Not a federal work (' || v_host || '): link only' end,
          case when v_federal then null else 30 end, 'verified', (p ->> 'freshness_days')::int, p ->> 'data_origin', p ->> 'retrieved_from')
  on conflict ((coalesce(owner_agency_id, 0)), source_url) where source_url is not null do nothing
  returning id into v_id;
  if v_id is null then
    select i.id into v_id from public.grant_knowledge_items i where coalesce(i.owner_agency_id, 0) = coalesce(v_owner, 0) and i.source_url = v_url;
  end if;
  return v_id;
end;
$$;
revoke execute on function public.grant_knowledge_item_auto(jsonb) from public, anon, authenticated;
grant execute on function public.grant_knowledge_item_auto(jsonb) to service_role;
