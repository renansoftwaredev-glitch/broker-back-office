-- import_contacts, fourth version: a contact never gets more than 50 tags (core CRM final review, parked item P5).
--
-- The contact form refuses more than 50 tags and prepareImportRows keeps at most 50 per imported row, but an import that matched an
-- existing contact stored the UNION of its tags and the row's, which could pass 50 (and then the contact's edit form would refuse to
-- save it). Now the union is capped at 50:
--   * the tags the contact already has stay, first and in their order, even when it already has more than 50 (stored before this
--     cap existed): an import never removes a tag;
--   * the row's new tags (the ones the contact does not have) are added in the row's order until the contact has 50;
--   * a new contact is created with the row's first 50 tags.
-- The tags left out are counted in a new result column, tags_dropped, so the CSV screen and the GHL import can say so in a warning
-- (the count only; no tag text, which can be contact data). A row that drops nothing, and a row that creates no contact, report 0.
-- The cap is the same number as MAX_TAGS in src/lib/contacts/prepare-import.ts.
--
-- A matched contact is read with `for update` before its tags are computed, so a tag edit made at the same moment is not lost. Everything
-- else is as in 20261008044754_import_contacts_fill_only.sql (the notes on the client check, the advisory lock, missing_required and
-- p_fill_only are there): p_fill_only still decides only whether stored custom keys win.
--
-- A new result column is a new return type, so the function is dropped and created again with the same signature. The security
-- settings (security invoker, empty search_path) and the grants (not public or anon; authenticated and service_role) are restated.

drop function public.import_contacts(bigint, jsonb, boolean);

create function public.import_contacts(p_client_id bigint, p_rows jsonb, p_fill_only boolean default false)
returns table (idx int, contact_id bigint, created boolean, tags_dropped int)
language plpgsql
set search_path = ''
as $$
declare
  c_max_tags constant int := 50;
  v_row jsonb;
  v_idx int;
  v_first text;
  v_last text;
  v_email text;
  v_phone text;
  v_source text;
  v_tags text[];
  v_custom jsonb;
  v_blocked boolean;
  v_id bigint;
  v_stored text[];
  v_new text[];
  v_room int;
  v_dropped int;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'rows must be a JSON array' using errcode = '22023';
  end if;

  if not exists (select 1 from public.clients where id = p_client_id) then
    raise exception 'client not found' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('import_contacts:' || p_client_id, 0));

  for v_row, v_idx in
    select r.value, r.ordinality::int
    from jsonb_array_elements(p_rows) with ordinality as r (value, ordinality)
    order by r.ordinality
  loop
    if jsonb_typeof(v_row) <> 'object' then
      raise exception 'each row must be a JSON object' using errcode = '22023';
    end if;

    v_first := nullif(btrim(v_row ->> 'first_name'), '');
    v_last := nullif(btrim(v_row ->> 'last_name'), '');
    v_email := nullif(btrim(v_row ->> 'email'), '');
    v_phone := nullif(btrim(v_row ->> 'phone'), '');
    v_source := nullif(btrim(v_row ->> 'source'), '');
    v_custom := case when jsonb_typeof(v_row -> 'custom') = 'object' then v_row -> 'custom' else '{}'::jsonb end;
    -- a required field the row has no value for: such a row may update a contact but not create one
    v_blocked := jsonb_typeof(v_row -> 'missing_required') = 'array' and jsonb_array_length(v_row -> 'missing_required') > 0;
    -- trimmed, blanks dropped, repeats removed, first-seen order kept
    v_tags := case
      when jsonb_typeof(v_row -> 'tags') = 'array' then array(
        select btrim(x.t)
        from jsonb_array_elements_text(v_row -> 'tags') with ordinality as x (t, o)
        where btrim(x.t) <> ''
        group by btrim(x.t)
        order by min(x.o))
      else '{}'::text[]
    end;
    v_dropped := 0;

    v_id := null;
    if v_email is not null then
      select c.id into v_id
      from public.contacts c
      where c.client_id = p_client_id and lower(c.email) = lower(v_email)
      order by c.id
      limit 1;
    end if;
    if v_id is null and v_phone is not null then
      select c.id into v_id
      from public.contacts c
      where c.client_id = p_client_id and c.phone = v_phone
      order by c.id
      limit 1;
    end if;

    if v_id is not null then
      -- the stored tags (repeats removed, order kept), locked so that nothing changes them before the update below
      select c.tags into v_stored from public.contacts c where c.client_id = p_client_id and c.id = v_id for update;
      v_stored := array(
        select u.t from unnest(coalesce(v_stored, '{}'::text[])) with ordinality as u (t, o) group by u.t order by min(u.o));
      -- the row's tags the contact does not have, and how many of them still fit
      v_new := array(
        select n.t from unnest(v_tags) with ordinality as n (t, o)
        where not exists (select 1 from unnest(v_stored) s (t) where s.t = n.t)
        order by n.o);
      v_room := greatest(c_max_tags - cardinality(v_stored), 0);
      v_dropped := greatest(cardinality(v_new) - v_room, 0);

      update public.contacts c
      set first_name = coalesce(c.first_name, v_first),
          last_name = coalesce(c.last_name, v_last),
          email = coalesce(c.email, v_email),
          phone = coalesce(c.phone, v_phone),
          source = coalesce(c.source, v_source),
          tags = v_stored || v_new[1:v_room],
          custom = case
            when p_fill_only then v_custom || jsonb_strip_nulls(c.custom) -- stored keys win; a stored null counts as empty
            else c.custom || v_custom
          end
      where c.client_id = p_client_id and c.id = v_id;
      created := false;
    elsif v_blocked then
      created := false; -- v_id is null: the row comes back as (idx, null, false, 0)
    else
      v_dropped := greatest(cardinality(v_tags) - c_max_tags, 0);
      insert into public.contacts (client_id, first_name, last_name, email, phone, source, tags, custom)
      values (p_client_id, v_first, v_last, v_email, v_phone, v_source, v_tags[1:c_max_tags], v_custom)
      returning id into v_id;
      created := true;
    end if;

    idx := v_idx;
    contact_id := v_id;
    tags_dropped := v_dropped;
    return next;
  end loop;
end;
$$;

-- Functions are executable by PUBLIC (hence anon) unless revoked here. Signed-in users (CSV import) and the sync worker (GHL import).
revoke execute on function public.import_contacts(bigint, jsonb, boolean) from public, anon;
grant execute on function public.import_contacts(bigint, jsonb, boolean) to authenticated, service_role;
