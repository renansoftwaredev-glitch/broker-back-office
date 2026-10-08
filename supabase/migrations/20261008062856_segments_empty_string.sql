-- segments_empty_string (ruling 26): an empty string counts as missing for every field kind. The first version
-- (segments_fn) treated '' in email, phone, source and text custom fields as a value, so neq, gte and lte could match it;
-- people cannot tell '' from an empty field on screen. Now eq, neq, gte, lte, older_than_days, newer_than_days and contains
-- never match '', and only is_empty does (is_empty already counted ''). Number, date and boolean fields already read ''
-- as missing (it is not a valid value of their type). Everything else is as in segments_fn, including the settings and grants,
-- which are restated here.
--
-- contacts_in_segment (spec section 5): the contacts of one client that match a saved segment filter
--   {"all": [{"field": ..., "op": ..., "value": ...}, ...]}   (conditions are and-ed; zod: src/lib/segments/schema.ts)
--
-- Security invoker: row-level security on contacts and clients applies as the caller, so a client the caller cannot
-- reach (another agency, or no MFA) raises 42501 "client not found" before any work, as import_contacts does.
-- The function also filters on client_id itself, so a caller who reaches several clients gets only the asked one.
--
-- The where clause is built with format(), from a whitelist: field and op are checked against fixed lists, a custom key
-- must have a field definition for the client, a value is checked against the field's type, and every value reaches
-- the SQL through %L (or %I for a whitelisted column name). Anything else raises 22023 "invalid segment filter".
--
-- Semantics:
--   * custom.<key> is cast by field_definitions.type: number and money -> numeric, date -> date, boolean -> boolean,
--     multi-select -> a JSON array, everything else -> text. A stored value that does not read as its type counts as
--     missing (it never breaks the segment).
--   * A contact whose value is missing, null or an empty string never matches eq, neq, gte, lte, older_than_days,
--     newer_than_days or contains; only is_empty matches it.
--   * is_empty: key absent, JSON null, empty string or empty array (email, phone, source: null or empty string; tags: no
--     tags). not_empty is its exact negation.
--   * older_than_days n: value < current_date - n (dates) or < now() - n days (created_at); newer_than_days n is >=.
--     n is a whole number from 1 to 999999999, and a window longer than 100000 days is cut to that (no date range error).
--   * Multi-select (and tags): eq means the stored array contains the value; neq means it does not (the key must be
--     present). tags contains is the same test as tags eq.
--   * An op that makes no sense for the field (gte on tags or a boolean, older_than_days on a number, contains outside
--     tags) is an invalid filter.
-- Results are ordered by id.

create or replace function public.contacts_in_segment(p_client_id bigint, p_filter jsonb)
returns setof public.contacts
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_where text[] := array['c.client_id = $1'];
  v_cond jsonb;
  v_field text;
  v_op text;
  v_value jsonb;
  v_text text;    -- the condition's value as text
  v_key text;     -- the custom key
  v_type text;    -- field_definitions.type
  v_kind text;    -- text | number | date | boolean | timestamp | array
  v_cast text;    -- the SQL type of a value of this kind
  v_raw text;     -- SQL: the custom value as jsonb
  v_txt text;     -- SQL: the field's value as text
  v_left text;    -- SQL: the field's value in its own type (null when missing, empty or unreadable)
  v_empty text;   -- SQL: true when the field has no value (never null)
  v_days int;
  v_test text;
begin
  if not exists (select 1 from public.clients where id = p_client_id) then
    raise exception 'client not found' using errcode = '42501';
  end if;

  if p_filter is null or jsonb_typeof(p_filter) is distinct from 'object' then
    raise exception 'invalid segment filter' using errcode = '22023';
  end if;
  if jsonb_typeof(p_filter -> 'all') is distinct from 'array' or (select count(*) from jsonb_object_keys(p_filter)) <> 1 then
    raise exception 'invalid segment filter' using errcode = '22023';
  end if;

  for v_cond in select e.value from jsonb_array_elements(p_filter -> 'all') as e loop
    -- shape
    if jsonb_typeof(v_cond) is distinct from 'object' then
      raise exception 'invalid segment filter' using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_object_keys(v_cond) k where k not in ('field', 'op', 'value'))
       or jsonb_typeof(v_cond -> 'field') is distinct from 'string'
       or jsonb_typeof(v_cond -> 'op') is distinct from 'string' then
      raise exception 'invalid segment filter' using errcode = '22023';
    end if;
    v_field := v_cond ->> 'field';
    v_op := v_cond ->> 'op';
    v_value := v_cond -> 'value';
    if v_field !~ '^(email|phone|source|tags|created_at|custom\.[a-z0-9_]+)$'
       or v_op not in ('eq', 'neq', 'contains', 'gte', 'lte', 'older_than_days', 'newer_than_days', 'is_empty', 'not_empty') then
      raise exception 'invalid segment filter' using errcode = '22023';
    end if;
    if v_op not in ('is_empty', 'not_empty') then
      if v_value is null or jsonb_typeof(v_value) not in ('string', 'number', 'boolean') then
        raise exception 'invalid segment filter' using errcode = '22023';
      end if;
      v_text := v_value #>> '{}';
    end if;

    -- what the field is: its kind, its value, and when it counts as empty
    if v_field = 'created_at' then
      v_kind := 'timestamp';
      v_left := 'c.created_at';
      v_empty := 'c.created_at is null';
    elsif v_field = 'tags' then
      v_kind := 'array';
      v_empty := 'cardinality(c.tags) = 0';
    elsif v_field like 'custom.%' then
      v_key := substr(v_field, 8);
      select d.type into v_type
      from public.field_definitions d
      where d.client_id = p_client_id and d.object = 'contact' and d.key = v_key;
      if not found then
        raise exception 'invalid segment filter' using errcode = '22023';
      end if;
      v_kind := case v_type
        when 'number' then 'number'
        when 'money' then 'number'
        when 'date' then 'date'
        when 'boolean' then 'boolean'
        when 'multi-select' then 'array'
        else 'text'
      end;
      v_raw := format('(c.custom -> %L)', v_key);
      v_txt := format('(c.custom ->> %L)', v_key);
      v_empty := format('coalesce(%s in (''null''::jsonb, ''""''::jsonb, ''[]''::jsonb), true)', v_raw);
    else -- email, phone or source: the regex above allows no other name
      v_kind := 'text';
      v_empty := format('(c.%1$I is null or c.%1$I = '''')', v_field);
      v_left := format('nullif(c.%I, '''')', v_field); -- '' is missing (ruling 26)
    end if;
    v_cast := case v_kind when 'number' then 'numeric' when 'date' then 'date' when 'boolean' then 'boolean'
                          when 'timestamp' then 'timestamptz' else 'text' end;
    if v_kind in ('number', 'date', 'boolean') then
      v_left := format('(case when pg_input_is_valid(%1$s, %2$L) then %1$s::%2$s end)', v_txt, v_cast);
    elsif v_field like 'custom.%' and v_kind = 'text' then
      v_left := format('nullif(%s, '''')', v_txt); -- '' is missing (ruling 26)
    end if;

    -- which ops fit the field, and which values fit the op and the kind
    if (v_op = 'contains' and v_field <> 'tags')
       or (v_op in ('gte', 'lte') and v_kind not in ('text', 'number', 'date', 'timestamp'))
       or (v_op in ('older_than_days', 'newer_than_days') and v_kind not in ('date', 'timestamp')) then
      raise exception 'invalid segment filter' using errcode = '22023';
    end if;
    if v_op in ('older_than_days', 'newer_than_days') then
      if jsonb_typeof(v_value) <> 'number' or v_text !~ '^[1-9][0-9]{0,8}$' then
        raise exception 'invalid segment filter' using errcode = '22023';
      end if;
      v_days := least(v_text::int, 100000);
    elsif v_op not in ('is_empty', 'not_empty') then
      if (case v_kind
           when 'number' then jsonb_typeof(v_value) in ('number', 'string') and pg_input_is_valid(v_text, 'numeric')
           when 'date' then jsonb_typeof(v_value) = 'string' and v_text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                            and pg_input_is_valid(v_text, 'date')
           when 'timestamp' then jsonb_typeof(v_value) = 'string' and v_text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}([ T]|$)'
                                 and pg_input_is_valid(v_text, 'timestamptz')
           when 'boolean' then jsonb_typeof(v_value) in ('boolean', 'string') and v_text in ('true', 'false')
           else true
         end) is not true then
        raise exception 'invalid segment filter' using errcode = '22023';
      end if;
    end if;

    -- the condition
    if v_op = 'is_empty' then
      v_test := v_empty;
    elsif v_op = 'not_empty' then
      v_test := format('not (%s)', v_empty);
    elsif v_field = 'tags' then -- contains, eq and neq: is the tag among the tags
      v_test := format('c.tags @> array[%L]::text[]', v_text);
      if v_op = 'neq' then v_test := format('not (%s)', v_test); end if;
    elsif v_kind = 'array' then -- a multi-select value: an array that holds (eq) or lacks (neq) the option
      v_test := format('jsonb_typeof(%1$s) = ''array'' and %2$s(%1$s @> jsonb_build_array(%3$L::text))',
                       v_raw, case v_op when 'neq' then 'not ' else '' end, v_text);
    elsif v_op in ('older_than_days', 'newer_than_days') then
      v_test := format('%s %s %s', v_left, case v_op when 'older_than_days' then '<' else '>=' end,
                       case v_kind when 'date' then format('(current_date - %L::int)', v_days)
                                   else format('(now() - make_interval(days => %L::int))', v_days) end);
    else -- eq, neq, gte, lte
      v_test := format('%s %s %L::%s', v_left,
                       case v_op when 'eq' then '=' when 'neq' then '<>' when 'gte' then '>=' else '<=' end,
                       v_text, v_cast);
    end if;
    v_where := v_where || format('(%s)', v_test);
  end loop;

  return query execute format('select c.* from public.contacts c where %s order by c.id', array_to_string(v_where, ' and '))
    using p_client_id;
end;
$$;

-- Functions are executable by PUBLIC (hence anon) unless revoked here; only signed-in users call this.
revoke execute on function public.contacts_in_segment(bigint, jsonb) from public, anon;
grant execute on function public.contacts_in_segment(bigint, jsonb) to authenticated;
