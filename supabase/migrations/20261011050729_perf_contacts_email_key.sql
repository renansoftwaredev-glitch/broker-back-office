-- Refactor & optimize, batch B1 (audit-db.md F4): import_contacts finds a row's contact by email through a stored, indexed contacts.email_key
-- instead of lower(c.email). Earlier migrations stay as committed; each changed function is re-created from its newest body, keeping its
-- signature, security mode and search_path, with its revokes and grants restated.
--  * Why: under row-level security only a leakproof condition can become an index condition, and lower() is not leakproof. So for a
--    signed-in caller (the CSV import, security invoker) contacts_email_idx (client_id, lower(email)) was never used: each row scanned all
--    of the client's contacts (500 new rows into a 50,000-contact client: 12 s). email_key = lower(...) is a plain text equality, which
--    is leakproof, so the lookup reads contacts_email_key_idx (the same 500 rows: 0.4 s; b1-report.md).
--  * Same matches: email_key is generated as lower(email), so `c.email_key = lower(v_email)` is `lower(c.email) = lower(v_email)`; a null
--    email has a null key and matches nothing, as before; the row's email is trimmed as before. CR020 and every other guard are untouched.
--  * The column is generated (stored): no writer sets it, and it follows every change of email. Adding it rewrites contacts once.
--  * contacts_email_key_idx (client_id, email_key, id) also serves import_contacts' `order by c.id limit 1` and find_shared_contact's
--    `min(c.id) ... c.id <> p_exclude`. find_shared_contact (service role) moves to the same column, so contacts_email_idx has no reader
--    left and is dropped: the index count stays the same.

alter table public.contacts add column email_key text generated always as (lower(email)) stored;
create index contacts_email_key_idx on public.contacts (client_id, email_key, id);

-- ---------------------------------------------------------------- import_contacts

-- import_contacts, sixth version: as 20261008143421_contacts_imported_at.sql, except that the email lookup reads c.email_key. The security
-- settings (security invoker, empty search_path) and the grants (not public or anon; authenticated and service_role) are restated.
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
      where c.client_id = p_client_id and c.email_key = lower(v_email)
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

revoke execute on function public.import_contacts(bigint, jsonb, boolean) from public, anon;
grant execute on function public.import_contacts(bigint, jsonb, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------- find_shared_contact

-- As 20261008041308_find_shared_contact.sql, except that the email lookup reads c.email_key (= lower(email)), which
-- contacts_email_key_idx serves. Security invoker, empty search_path, service role only (restated).
create or replace function public.find_shared_contact(
  p_client_id bigint,
  p_exclude bigint,
  p_email text default null,
  p_phone text default null
) returns bigint
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_email text := lower(nullif(btrim(p_email), ''));
  v_phone text := nullif(btrim(p_phone), '');
  v_by_email bigint;
  v_by_phone bigint;
begin
  if v_email is not null then
    select min(c.id) into v_by_email
    from public.contacts c
    where c.client_id = p_client_id and c.id <> p_exclude and c.email_key = v_email;
  end if;
  if v_phone is not null then
    select min(c.id) into v_by_phone
    from public.contacts c
    where c.client_id = p_client_id and c.id <> p_exclude and c.phone = v_phone;
  end if;
  return least(v_by_email, v_by_phone); -- least() ignores a null: null only when both are null
end;
$$;

revoke execute on function public.find_shared_contact(bigint, bigint, text, text) from public, anon, authenticated;
grant execute on function public.find_shared_contact(bigint, bigint, text, text) to service_role;

-- ---------------------------------------------------------------- the old index

drop index public.contacts_email_idx;
