-- import_contacts, third version: a fill-only mode for the GHL import (controller ruling 42).
--
-- A re-import must never overwrite what someone corrected here. A matched contact already keeps its stored name, email, phone and
-- source (coalesce, stored first) and gets the new tags added; only `custom` let the incoming keys win. With p_fill_only = true
-- the stored custom keys win and the incoming ones only fill keys the contact does not have (or has as null). The CSV import
-- passes nothing, so p_fill_only is false and it keeps today's behaviour (incoming custom keys win).
--
-- A new parameter is a new function: the two-argument version is dropped and this one is created with the same body (see
-- 20261007232148_import_contacts_safer.sql for the notes on the client check, the advisory lock and missing_required), the same
-- security settings (security invoker, empty search_path) and the same grants plus service_role (20261008042803). Callers that pass
-- (p_client_id, p_rows) by name keep working through the default.

drop function public.import_contacts(bigint, jsonb);

create function public.import_contacts(p_client_id bigint, p_rows jsonb, p_fill_only boolean default false)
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
  v_blocked boolean;
  v_id bigint;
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
          custom = case
            when p_fill_only then v_custom || jsonb_strip_nulls(c.custom) -- stored keys win; a stored null counts as empty
            else c.custom || v_custom
          end
      where c.client_id = p_client_id and c.id = v_id;
      created := false;
    elsif v_blocked then
      created := false; -- v_id is null: the row comes back as (idx, null, false)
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

-- Functions are executable by PUBLIC (hence anon) unless revoked here. Signed-in users (CSV import) and the sync worker (GHL import).
revoke execute on function public.import_contacts(bigint, jsonb, boolean) from public, anon;
grant execute on function public.import_contacts(bigint, jsonb, boolean) to authenticated, service_role;
