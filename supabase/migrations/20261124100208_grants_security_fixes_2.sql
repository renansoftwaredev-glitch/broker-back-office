-- Grant intelligence Phase 3, FR-2 fix round 1 (fr2-review.md Minor 2 and its out-of-scope note 1; ruling FR-x; task-fr2-fix1-brief.md).
-- 20261124100205, 20261124100206 and 20261124100207 are unchanged. Each function below is re-created whole from its newest body (named above
-- it), with its security, empty search path, revokes and grants.
--  * Minor 2: public.grant_host_turn takes the caller's limit on the wait (p_max_ms). A turn whose wait would pass it is not booked, and the
--    wait is returned all the same: the job gives it up with a transient retry (hostTurn in knowledge/fetch.ts) and holds no other request
--    to the host off. Without a limit (null) every turn is booked, as before.
--  * Out-of-scope note 1 (FR-x): public.grant_knowledge_playbook_save's summary note, which the agency's staff read like any knowledge item's,
--    names none of the agency's customers (private.grant_note_names_check, GR059), as L-4's three notes.

-- As 20261124100207, and (Minor 2) p_max_ms, which replaces the two-argument function (its comment there holds the rest).
drop function public.grant_host_turn(text, integer);
create function public.grant_host_turn(p_host text, p_gap_ms integer, p_max_ms integer default null) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_gap interval := make_interval(secs => p_gap_ms / 1000.0);
  v_at timestamptz;
begin
  if coalesce(p_host, '') !~ '^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$' or coalesce(p_gap_ms, -1) not between 0 and 86400000
     or p_max_ms not between 0 and 86400000 then
    raise exception 'A host''s turn takes the host in lower case, a gap and a limit of 0 to 86400000 milliseconds.' using errcode = '22023';
  end if;
  insert into private.grant_host_turns as t (host, last_at) values (p_host, v_now)
  on conflict (host) do update set last_at = greatest(v_now, t.last_at + v_gap)
    where p_max_ms is null or greatest(v_now, t.last_at + v_gap) <= v_now + make_interval(secs => p_max_ms / 1000.0)
  returning t.last_at into v_at;
  if v_at is null then -- fix round 1: past p_max_ms nothing is booked; the turn it would have been, so the caller knows when to try again
    select greatest(v_now, t.last_at + v_gap) into v_at from private.grant_host_turns t where t.host = p_host;
  end if;
  return ceil(extract(epoch from v_at - v_now) * 1000)::integer;
end;
$$;
revoke execute on function public.grant_host_turn(text, integer, integer) from public, anon, authenticated;
grant execute on function public.grant_host_turn(text, integer, integer) to service_role;

-- As 20261124100035, and (FR-x) a summary note naming one of the agency's customers is refused (GR059), after the role and the grant are
-- checked. Its comment there holds the rest.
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
