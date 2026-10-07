-- Contact import with dedupe (CSV import, Task 8).
-- One transaction. Each row of p_rows is {first_name, last_name, email, phone, source, tags, custom}; the caller
-- (the importCsvChunk action) has already normalized phones to E.164 and validated `custom`.
-- A row is matched to an existing contact of the same client, by lower(email) first and then by phone. Rows created
-- earlier in the same call are matched too. On a match, empty columns are filled, tags are unioned and `custom` is
-- merged with the incoming keys winning; otherwise the row is inserted. A row with neither email nor phone has no
-- dedupe key and is always inserted.
-- Security invoker: row-level security decides which clients the caller may read and write, so rows of another
-- client (or another agency) are never matched or changed; the explicit client_id filter keeps matches inside p_client_id.
-- Returns one row per input row: idx (1-based position in p_rows), the contact it landed on, and whether it was created.
-- Two imports running at the same moment into one client can both insert the same new email; chunks of one import
-- run one after the other.

create function public.import_contacts(p_client_id bigint, p_rows jsonb)
returns table (idx int, contact_id bigint, created boolean)
language plpgsql
set search_path = ''
as $$
declare
  v_row jsonb;
  v_idx int;
  v_first text;
  v_last text;
  v_email text;
  v_phone text;
  v_source text;
  v_tags text[];
  v_custom jsonb;
  v_id bigint;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'rows must be a JSON array' using errcode = '22023';
  end if;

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
      update public.contacts c
      set first_name = coalesce(c.first_name, v_first),
          last_name = coalesce(c.last_name, v_last),
          email = coalesce(c.email, v_email),
          phone = coalesce(c.phone, v_phone),
          source = coalesce(c.source, v_source),
          tags = array(
            select u.t from unnest(c.tags || v_tags) with ordinality as u (t, o) group by u.t order by min(u.o)),
          custom = c.custom || v_custom
      where c.client_id = p_client_id and c.id = v_id;
      created := false;
    else
      insert into public.contacts (client_id, first_name, last_name, email, phone, source, tags, custom)
      values (p_client_id, v_first, v_last, v_email, v_phone, v_source, v_tags, v_custom)
      returning id into v_id;
      created := true;
    end if;

    idx := v_idx;
    contact_id := v_id;
    return next;
  end loop;
end;
$$;

-- Functions are executable by PUBLIC (hence anon) unless revoked here; only signed-in users call this.
revoke execute on function public.import_contacts(bigint, jsonb) from public, anon;
grant execute on function public.import_contacts(bigint, jsonb) to authenticated;
