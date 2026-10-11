-- Automation engine refactor audit E1–E3 (rides with Task 15). EN13: re-stamped before the engine merges; nothing depends on the stamp.
--  * E1: the engine's filter check looks at ONE contact. contacts_in_segment gains an optional p_contact_id (the contact's primary key joins
--    the where clause), so engine_contact_matches no longer builds, sorts and spills the client's whole matching list inside the global
--    matcher lock. The body is 20261008062856_segments_empty_string.sql's (the newest) with two lines changed: the where list and the
--    USING list. The 2-argument signature is dropped first, so a 2-argument call (src/lib/actions/segments.ts, named arguments) is not
--    ambiguous and keeps working through the default. MERGE CHECKLIST: main owns contacts_in_segment; re-copy it from the newest body.
--    engine_contact_matches is re-created from 20261010194535_engine_events.sql (its only body) with the call changed.
--  * E2, E3: the history actor and the run starter are set only by a person's action, so their indexes keep only the rows that have one.
--    An = lookup (the foreign keys' ON DELETE SET NULL) implies IS NOT NULL, so both still serve it; the schema test's FK-coverage check
--    reads the key columns, not the predicate. Local only until the merge (EN13), so no CONCURRENTLY.

-- ---------------------------------------------------------------- E1

drop function public.contacts_in_segment(bigint, jsonb);

create function public.contacts_in_segment(p_client_id bigint, p_filter jsonb, p_contact_id bigint default null)
returns setof public.contacts
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  -- one contact (the engine's filter check): its primary key narrows the scan to that row (refactor audit E1)
  v_where text[] := array['c.client_id = $1'] || case when p_contact_id is null then '{}'::text[] else array['c.id = $2'] end;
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
    using p_client_id, p_contact_id;
end;
$$;

-- Functions are executable by PUBLIC (hence anon) unless revoked here; only signed-in users call this.
revoke execute on function public.contacts_in_segment(bigint, jsonb, bigint) from public, anon;
grant execute on function public.contacts_in_segment(bigint, jsonb, bigint) to authenticated;

-- Whether one contact is in a saved filter (a trigger's filter or a branch's; segment filter v1, contacts_in_segment). 22023 for a filter
-- that does not read (a field deleted since), whether or not the contact matches.
create or replace function public.engine_contact_matches(p_client_id bigint, p_contact_id bigint, p_filter jsonb) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.contacts_in_segment(p_client_id, p_filter, p_contact_id));
$$;
revoke execute on function public.engine_contact_matches(bigint, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.engine_contact_matches(bigint, bigint, jsonb) to service_role;

-- ---------------------------------------------------------------- E2, E3

drop index public.enrollment_events_actor_user_id_idx;
create index enrollment_events_actor_user_id_idx on public.enrollment_events (actor_user_id) where actor_user_id is not null;

drop index public.enrollments_started_by_idx;
create index enrollments_started_by_idx on public.enrollments (started_by) where started_by is not null;
