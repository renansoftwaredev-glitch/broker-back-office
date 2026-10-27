-- Task R6a-8 fix round 1 (Ruling EN455; review task-r6a-8-review.md I1-I4, M1, M4): win-back audiences, corrected.
--  * public.contacts_in_segment gains last_lost_at (I1: the newest lost deal's close), days_since_heard (I2: the client's days since the newest
--    inbound message, or since the contact was made; never missing), next_visit_at (M4: the next booked or confirmed visit still to come) and
--    last_open_deal_at (M4: when the newest open deal was made; -infinity when none, so it is never missing). A derived number takes a whole JSON
--    number, and a never-missing field takes no is_empty or not_empty (M1: src/lib/segments/schema.ts takes exactly the same). Re-created from
--    its newest body (20261026222017_winback_segments.sql, pinned at dispatch, EN428 C24); grants restated.
--  * private.winback_emailable(p_client_id, p_contact_id, p_email): the one emailable test (an address that is not blank, the newest email
--    marketing consent by capture time granted, no Do not disturb for email, no bounce in this client). winback_preview and winback_start both
--    read it (I4), so one set of fixtures guards both. No API role may call it.
--  * public.winback_preview: re-created from 20261026222017_winback_segments.sql. It now returns
--    {match, emailable, call_list, unreachable} (I3): the call list is the matched contacts that cannot be emailed but have a phone and no Do
--    not disturb for calls (an "all channels" Do not disturb is three rows, calls among them); unreachable is the rest.
--  * public.winback_start: re-created from its newest body (20261026162726_outreach_engine_hooks_fixes.sql); its emailable test is now the
--    shared function. Nothing else changes; grants restated.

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
    if v_field !~ '^(email|phone|source|tags|created_at|score|last_visit_at|last_won_at|last_lost_at|last_inbound_at|next_visit_at|last_open_deal_at|open_deal_age_days|days_since_heard|custom\.[a-z0-9_]+)$'
       or v_op not in ('eq', 'neq', 'contains', 'gte', 'lte', 'older_than_days', 'newer_than_days', 'is_empty', 'not_empty') then
      raise exception 'invalid segment filter' using errcode = '22023';
    end if;
    -- Task 71: the score is a number compared by is, at least or at most
    if v_field = 'score' and (v_op not in ('eq', 'gte', 'lte') or jsonb_typeof(v_value) is distinct from 'number') then
      raise exception 'invalid segment filter' using errcode = '22023';
    end if;
    -- Task R6a-8 fix round 1 (EN455, M1): a derived number takes a whole JSON number; a field that is never missing takes no is_empty or
    -- not_empty (src/lib/segments/schema.ts refuses the same)
    if v_field in ('open_deal_age_days', 'days_since_heard') and v_op not in ('is_empty', 'not_empty')
       and (jsonb_typeof(v_value) is distinct from 'number' or (v_value #>> '{}') !~ '^-?[0-9]+$') then
      raise exception 'invalid segment filter' using errcode = '22023';
    end if;
    if v_field in ('days_since_heard', 'last_open_deal_at') and v_op in ('is_empty', 'not_empty') then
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
    elsif v_field in ('last_visit_at', 'last_won_at', 'last_lost_at', 'last_inbound_at', 'next_visit_at') then
      -- Task R6a-8: when the contact last visited (a completed appointment), last won or lost a deal (its close), last wrote in (the
      -- conversation's newest inbound message) and next visits (a booked or confirmed appointment still to come); missing when there is none,
      -- so a missing value never matches a comparison or a day count, only is_empty
      v_kind := 'timestamp';
      v_left := case v_field
        when 'last_visit_at' then '(select max(a.starts_at) from public.appointments a where a.client_id = c.client_id and a.contact_id = c.id and a.status = ''completed'')'
        when 'last_won_at' then '(select max(o.closed_at) from public.opportunities o where o.client_id = c.client_id and o.contact_id = c.id and o.status = ''won'')'
        when 'last_lost_at' then '(select max(o.closed_at) from public.opportunities o where o.client_id = c.client_id and o.contact_id = c.id and o.status = ''lost'')'
        when 'next_visit_at' then '(select min(a.starts_at) from public.appointments a where a.client_id = c.client_id and a.contact_id = c.id and a.status in (''booked'', ''confirmed'') and a.starts_at > now())'
        else '(select v.last_inbound_at from public.conversations v where v.client_id = c.client_id and v.contact_id = c.id)'
      end;
      v_empty := format('%s is null', v_left);
    elsif v_field = 'last_open_deal_at' then
      -- fix round 1 (EN455, M4): when the newest open deal was made; never missing: with no open deal it is -infinity, older than any day, so
      -- "older_than_days n" reads "no open deal made in the last n days"
      v_kind := 'timestamp';
      v_left := '(select coalesce(max(o.created_at), ''-infinity'') from public.opportunities o where o.client_id = c.client_id and o.contact_id = c.id and o.status = ''open'')';
      v_empty := 'false';
    elsif v_field = 'open_deal_age_days' then
      -- Task R6a-8: how many of the client's days the contact's oldest open deal has been open (EN70); missing when no deal is open
      v_kind := 'number';
      v_left := format('(select %L::date - min((o.created_at at time zone %L)::date) from public.opportunities o where o.client_id = c.client_id and o.contact_id = c.id and o.status = ''open'')',
                       v_today, v_zone);
      v_empty := format('%s is null', v_left);
    elsif v_field = 'days_since_heard' then
      -- fix round 1 (EN455, I2): the client's days since we last heard from the contact (its newest inbound message), or since it was made when
      -- it never wrote (EN70); never missing
      v_kind := 'number';
      v_left := format('(%L::date - (coalesce((select v.last_inbound_at from public.conversations v where v.client_id = c.client_id and v.contact_id = c.id), c.created_at) at time zone %L)::date)',
                       v_today, v_zone);
      v_empty := 'false';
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

-- ---------------------------------------------------------------- the one emailable test

create function private.winback_emailable(p_client_id bigint, p_contact_id bigint, p_email text)
returns boolean
language sql stable set search_path = ''
as $$
  select nullif(btrim(p_email), '') is not null
    and (select c.status from public.consents c
         where c.client_id = p_client_id and c.contact_id = p_contact_id and c.channel = 'email' and c.purpose = 'marketing'
         order by c.captured_at desc, c.id desc limit 1) is not distinct from 'granted'
    and not exists (select 1 from public.contact_dnd d where d.client_id = p_client_id and d.contact_id = p_contact_id and d.channel = 'email')
    and not exists (select 1 from private.email_suppressions x where x.client_id = p_client_id and x.email_sha256 = private.email_hash(p_email));
$$;
revoke execute on function private.winback_emailable(bigint, bigint, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the preview's split

-- The Win-back screen's counts: {match, emailable, call_list, unreachable}. Emailable is private.winback_emailable (winback_start enrols
-- exactly those); the call list is the rest with a phone and no Do not disturb for calls; unreachable is everyone else the filter matches.
create or replace function public.winback_preview(p_client_id bigint, p_filter jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_match int;
  v_emailable int;
  v_call int;
begin
  perform private.require_client_access(p_client_id); -- 42501
  perform private.require_module(p_client_id, 'campaigns'); -- PL001
  select count(*)::int,
         (count(*) filter (where e.emailable))::int,
         (count(*) filter (where not e.emailable and k.phone is not null
           and not exists (select 1 from public.contact_dnd d where d.client_id = p_client_id and d.contact_id = k.id and d.channel = 'voice')))::int
  into v_match, v_emailable, v_call
  from public.contacts_in_segment(p_client_id, p_filter) k
  cross join lateral (select private.winback_emailable(p_client_id, k.id, k.email) as emailable) e;
  return jsonb_build_object('match', v_match, 'emailable', v_emailable, 'call_list', v_call, 'unreachable', v_match - v_emailable - v_call);
end;
$$;
revoke execute on function public.winback_preview(bigint, jsonb) from public, anon;
grant execute on function public.winback_preview(bigint, jsonb) to authenticated;

-- ---------------------------------------------------------------- the start reads the same test

create or replace function public.winback_start(p_client_id bigint, p_template_key text, p_name text, p_definition jsonb, p_needs text[], p_filter jsonb,
                                     p_started_by uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids bigint[];
  v_total int;
  v_workflow bigint;
  v_version bigint;
  v_job bigint;
  v_stamp timestamptz;
begin
  if not exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is null) then
    raise exception 'client not found' using errcode = '42501';
  end if;
  perform private.require_module(p_client_id, 'campaigns'); -- PL001
  if p_started_by is not null and not exists (select 1 from private.client_ids_of(p_started_by) c where c = p_client_id) then
    raise exception 'This person does not work on this business.' using errcode = '22023';
  end if;
  if p_template_key is null or p_template_key !~ '^[a-z][a-z0-9_]{0,39}$'
     or char_length(btrim(coalesce(p_name, ''))) not between 1 and 100 or jsonb_typeof(p_definition) is distinct from 'object'
     or not jsonb_path_exists(p_definition, '$.triggers[*] ? (@.kind == "manual")')
     or coalesce(p_definition #>> '{settings,subject}', 'contact') <> 'contact'
     or p_needs is null or array_position(p_needs, null) is not null then
    raise exception 'A win-back is a workflow started from a contact.' using errcode = '22023';
  end if;

  -- one start of a client's template at a time; a second (a double submit, a retried request) waits here, then finds the first running
  perform pg_advisory_xact_lock(hashtextextended('winback_start:' || p_client_id || ':' || p_template_key, 0));
  select s.workflow_id, j.total into v_workflow, v_total
  from private.winback_starts s
  join public.workflows w on w.client_id = s.client_id and w.id = s.workflow_id
  join public.enrollment_jobs j on j.client_id = s.client_id and j.id = s.job_id
  where s.client_id = p_client_id and s.template_key = p_template_key and w.enabled and w.deleted_at is null and j.cancelled_at is null
    and (exists (select 1 from public.enrollments e where e.client_id = s.client_id and e.workflow_id = s.workflow_id and e.status in ('active', 'paused'))
         or exists (select 1 from private.automation_events a
                    where a.client_id = s.client_id and a.source = 'job:' || s.job_id and a.processed_at is null and a.error_code is null))
  order by s.created_at desc
  limit 1;
  if found then
    return jsonb_build_object('workflow_id', v_workflow, 'enrolled', v_total, 'running', true);
  end if;

  v_ids := array(
    select k.id from public.contacts_in_segment(p_client_id, p_filter) k
    where private.winback_emailable(p_client_id, k.id, k.email) -- fix round 1 (EN455, I4): the one test, shared with winback_preview
    order by k.id);
  v_total := cardinality(v_ids);
  if v_total > 10000 then
    raise exception 'more than 10,000 contacts' using errcode = 'WF005';
  end if;
  if v_total = 0 then
    raise exception 'no contact matches' using errcode = 'WF008';
  end if;

  insert into public.workflows (client_id, name, draft, created_by) values (p_client_id, btrim(p_name), p_definition, p_started_by)
  returning id into v_workflow;
  insert into public.workflow_versions (client_id, workflow_id, version, definition, needs, published_by)
  values (p_client_id, v_workflow, 1, p_definition, p_needs, p_started_by)
  returning id into v_version;
  update public.workflows w
  set current_version_id = v_version,
      trigger_kinds = array(select distinct t ->> 'kind' from jsonb_array_elements(p_definition -> 'triggers') t order by 1),
      enabled = true,
      enabled_at = clock_timestamp()
  where w.id = v_workflow;
  -- stamped after the switch-on, never older than it (EN39)
  v_stamp := clock_timestamp();
  insert into public.enrollment_jobs (client_id, workflow_id, selection_label, total, start_at, created_by, created_at)
  values (p_client_id, v_workflow, 'Win-back', v_total, v_stamp, p_started_by, v_stamp)
  returning id into v_job;
  insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload, not_before, created_at)
  select p_client_id, 'manual', 'job:' || v_job, v_job || ':' || k.id, 'contact', k.id, k.id,
         jsonb_build_object('match', jsonb_build_object('workflow_id', v_workflow), 'actor', p_started_by, 'job_id', v_job), v_stamp, v_stamp
  from unnest(v_ids) as k (id);
  insert into private.winback_starts (client_id, workflow_id, template_key, job_id) values (p_client_id, v_workflow, p_template_key, v_job);

  perform private.audit(c.agency_id, c.id, 'winback.started', 'workflow', v_workflow::text, null,
                        jsonb_build_object('job_id', v_job, 'contacts', v_total, 'template', p_template_key), p_started_by)
  from public.clients c where c.id = p_client_id;
  return jsonb_build_object('workflow_id', v_workflow, 'enrolled', v_total);
end;
$$;

revoke execute on function public.winback_start(bigint, text, text, jsonb, text[], jsonb, uuid) from public, anon, authenticated;
grant execute on function public.winback_start(bigint, text, text, jsonb, text[], jsonb, uuid) to service_role;
