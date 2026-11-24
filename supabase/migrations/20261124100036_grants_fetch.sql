-- Grant intelligence Phase 3 Task 7, fix round 1 (task-7-review.md): the official-document fetcher's one SQL change. 20261124100033, 510 and
-- 520 are unchanged; the function re-created here carries its full body and its grants.
--  * grant_knowledge_version_save: the same text saved again (item_id, text_hash) reuses its version as before, and now takes the new
--    fetch's etag, last_modified and retrieved_at, so the next check sends the ETag the server holds now and can get a 304. Without it a
--    document whose bytes changed but whose text did not was downloaded in full on every check.

-- As 20261124100035; new: the reused version's etag, last_modified and retrieved_at are the new fetch's.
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
