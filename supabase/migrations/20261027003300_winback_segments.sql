-- Task R6a-8 (lead engine spec rev 8 "Win-back audiences", Q9 decided yes by EN426; EN428 C15, C17): win-back audiences for clients.
--  * public.contacts_in_segment gains four derived fields: last_visit_at (the newest completed appointment's start), last_won_at (the newest
--    won deal's close), last_inbound_at (the conversation's newest inbound message) and open_deal_age_days (the client's days since the oldest
--    open deal was made, EN70). The three dates compare as created_at does; the age is a number. Each is missing when it never happened, and
--    a missing value never matches a comparison or a day count (as for every field). Re-created from its newest body (20261015075808_lead_scoring.sql,
--    pinned at dispatch, EN428 C24): the field regex and the derived cases are the only change. Signature unchanged; grants restated.
--  * public.winback_preview(p_client_id, p_filter): how many contacts a filter matches, how many of them can be emailed for marketing (an
--    address, the newest email marketing consent granted, no Do not disturb for email, no bounce: the same test as winback_start, which
--    enrols exactly those) and the rest, the call list. People's: require_client_access first (members of the client, aal2), the campaigns
--    module (PL001). Counts only, no names.
--  Not re-created: winback_start (R6b-2's; it already reads contacts_in_segment).

create or replace function public.contacts_in_segment(p_client_id bigint, p_filter jsonb, p_contact_id bigint default null)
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
  v_zone text;    -- the client's time zone: a day is the client's (EN70)
  v_today date;   -- today there
begin
  select c.timezone into v_zone from public.clients c where c.id = p_client_id;
  if not found then
    raise exception 'client not found' using errcode = '42501';
  end if;
  v_zone := coalesce(v_zone, 'UTC');
  v_today := (now() at time zone v_zone)::date;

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
    if v_field !~ '^(email|phone|source|tags|created_at|score|last_visit_at|last_won_at|last_inbound_at|open_deal_age_days|custom\.[a-z0-9_]+)$'
       or v_op not in ('eq', 'neq', 'contains', 'gte', 'lte', 'older_than_days', 'newer_than_days', 'is_empty', 'not_empty') then
      raise exception 'invalid segment filter' using errcode = '22023';
    end if;
    -- Task 71: the score is a number compared by is, at least or at most
    if v_field = 'score' and (v_op not in ('eq', 'gte', 'lte') or jsonb_typeof(v_value) is distinct from 'number') then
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
    elsif v_field = 'score' then
      -- Task 71: the contact's score (public.contact_scores); a contact with no row has 0
      v_kind := 'number';
      v_left := 'coalesce((select s.score from public.contact_scores s where s.client_id = c.client_id and s.contact_id = c.id), 0)';
      v_empty := 'false';
    elsif v_field in ('last_visit_at', 'last_won_at', 'last_inbound_at') then
      -- Task R6a-8 (win-back audiences): when the contact last visited (a completed appointment), last won a deal (its close) and last wrote
      -- in (the conversation's newest inbound message); missing when it never happened, so a missing value never matches a comparison or a
      -- day count, only is_empty
      v_kind := 'timestamp';
      v_left := case v_field
        when 'last_visit_at' then '(select max(a.starts_at) from public.appointments a where a.client_id = c.client_id and a.contact_id = c.id and a.status = ''completed'')'
        when 'last_won_at' then '(select max(o.closed_at) from public.opportunities o where o.client_id = c.client_id and o.contact_id = c.id and o.status = ''won'')'
        else '(select v.last_inbound_at from public.conversations v where v.client_id = c.client_id and v.contact_id = c.id)'
      end;
      v_empty := format('%s is null', v_left);
    elsif v_field = 'open_deal_age_days' then
      -- Task R6a-8: how many of the client's days the contact's oldest open deal has been open (EN70); missing when no deal is open
      v_kind := 'number';
      v_left := format('(select %L::date - min((o.created_at at time zone %L)::date) from public.opportunities o where o.client_id = c.client_id and o.contact_id = c.id and o.status = ''open'')',
                       v_today, v_zone);
      v_empty := format('%s is null', v_left);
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
    if v_kind in ('number', 'date', 'boolean') and v_field like 'custom.%' then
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
      -- EN70: whole days in the client's zone, for a date field and for the day the contact was made there
      v_test := format('%s %s (%L::date - %L::int)',
                       case v_kind when 'date' then v_left else format('(%s at time zone %L)::date', v_left, v_zone) end,
                       case v_op when 'older_than_days' then '<' else '>=' end, v_today, v_days);
    else -- eq, neq, gte, lte; a date alone, compared with a time, is its midnight in the client's zone (EN70)
      v_test := format('%s %s %s', v_left,
                       case v_op when 'eq' then '=' when 'neq' then '<>' when 'gte' then '>=' else '<=' end,
                       case when v_kind = 'timestamp' and v_text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                            then format('(%L::date::timestamp at time zone %L)', v_text, v_zone)
                            else format('%L::%s', v_text, v_cast) end);
    end if;
    v_where := v_where || format('(%s)', v_test);
  end loop;

  return query execute format('select c.* from public.contacts c where %s order by c.id', array_to_string(v_where, ' and '))
    using p_client_id, p_contact_id;
end;
$$;

revoke execute on function public.contacts_in_segment(bigint, jsonb, bigint) from public, anon;
grant execute on function public.contacts_in_segment(bigint, jsonb, bigint) to authenticated;

-- ---------------------------------------------------------------- the preview's split

-- The Win-back screen's counts: {match, emailable, call_list}. Emailable is winback_start's test (supabase/tests/winback_segments.test.sql
-- pins that the start enrols exactly the contacts counted here); everyone else the filter matches is the call list.
create function public.winback_preview(p_client_id bigint, p_filter jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_match int;
  v_emailable int;
begin
  perform private.require_client_access(p_client_id); -- 42501
  perform private.require_module(p_client_id, 'campaigns'); -- PL001
  select count(*)::int,
         (count(*) filter (where nullif(btrim(k.email), '') is not null
           and (select c.status from public.consents c
                where c.client_id = p_client_id and c.contact_id = k.id and c.channel = 'email' and c.purpose = 'marketing'
                order by c.captured_at desc, c.id desc limit 1) = 'granted'
           and not exists (select 1 from public.contact_dnd d where d.client_id = p_client_id and d.contact_id = k.id and d.channel = 'email')
           and not exists (select 1 from private.email_suppressions x where x.client_id = p_client_id and x.email_sha256 = private.email_hash(k.email))))::int
  into v_match, v_emailable
  from public.contacts_in_segment(p_client_id, p_filter) k;
  return jsonb_build_object('match', v_match, 'emailable', v_emailable, 'call_list', v_match - v_emailable);
end;
$$;
revoke execute on function public.winback_preview(bigint, jsonb) from public, anon;
grant execute on function public.winback_preview(bigint, jsonb) to authenticated;
