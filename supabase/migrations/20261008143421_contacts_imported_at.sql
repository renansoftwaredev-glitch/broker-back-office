-- contacts.imported_at (design pass ruling D-R2): imported contacts are not "new leads".
--
-- The dashboard's "New leads this week" must not count contacts that came in by import (CSV or GHL). contacts.imported_at is the time an
-- import CREATED the contact; it is null for every contact made another way (the contact form, a direct insert) and for contacts imported
-- before this column existed (there is no record of which those were). import_contacts sets it on the rows it INSERTS and never on a row
-- it only updates, so a manual contact that an import later fills in stays a lead, and an imported contact stays imported.
--
-- Every import goes through import_contacts: the CSV screen (src/lib/actions/import.ts) and the GHL import (src/lib/sync/store.ts,
-- p_fill_only = true). The contact form's insert (src/lib/actions/contacts.ts) is the only other contact insert and leaves the column null.
--
-- Table grants on contacts are column-agnostic, so nothing is granted here. A plain nullable column with no default is a metadata-only
-- change, so the table is not rewritten.

alter table public.contacts add column imported_at timestamptz;

-- import_contacts, fifth version. Same signature and return type as 20261008113918_import_contacts_tag_cap.sql, so this replaces the
-- function in place; the body is the same except that the insert also sets imported_at = now() (the advisory lock, the client check,
-- missing_required, p_fill_only and the 50-tag cap are as there). The security settings (security invoker, empty search_path) and the
-- grants (not public or anon; authenticated and service_role) are restated.
create or replace function public.import_contacts(p_client_id bigint, p_rows jsonb, p_fill_only boolean default false)
returns table (idx int, contact_id bigint, created boolean, tags_dropped int)
language plpgsql
security invoker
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

      -- imported_at is not touched: a matched contact keeps the value it has (null for one made by hand)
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
      insert into public.contacts (client_id, first_name, last_name, email, phone, source, tags, custom, imported_at)
      values (p_client_id, v_first, v_last, v_email, v_phone, v_source, v_tags[1:c_max_tags], v_custom, now())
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
