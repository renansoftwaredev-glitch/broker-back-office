-- import_contacts, second version (review of Task 8). The first migration is left as it was; create or replace keeps
-- its grants (execute for authenticated only; the pgTAP file checks it). Two changes:
--
-- 1. Overlapping imports into one client no longer both insert the same new email (controller ruling 24).
--    After the array check the function verifies that the caller can see the client (row-level security on clients:
--    an agency member after MFA) and raises 42501 when not, before any work. Then it takes a transaction-scoped
--    advisory lock keyed on the client, so a second import waits until the first has committed and then finds the
--    contacts the first created. Checking visibility first keeps outsiders from taking locks on other agencies' clients.
--    The lock does not cover contacts created through the contact form or the API at the same moment.
--
-- 2. Required custom fields apply only when a row creates a contact (controller ruling 25). A row may carry
--    "missing_required": ["field_key", ...], the required fields it has no value for. A row that matches an existing
--    contact is updated as before. A row that would create a contact is not created and comes back as
--    (idx, null, false); the action turns that into a warning. Nothing is stored for it, so a later row of the same
--    call with the same email still creates the contact.

create or replace function public.import_contacts(p_client_id bigint, p_rows jsonb)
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
          custom = c.custom || v_custom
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
