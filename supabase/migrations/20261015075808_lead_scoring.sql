-- Lead scoring (engine Task 71, GHL A41). A client's rules add or take away points when the engine records an event for a contact; the
-- points add up into one score per contact, and each score keeps the events that made it.
--  * public.scoring_rules: one rule per client and event kind; points from -100 to 100, never 0; on or off. Members read them (staff read
--    the rules, EN16); owners and admins insert, update and delete them (admin_client_ids); the settings audit trigger. The kinds are the
--    ones the engine emits today with a contact: an appointment booked (by hand, or from Calendly, which books through the appointments
--    table), a payment, a click on a tracked link, a reply, a new lead, a Google review matched to a contact. estimate.accepted is left out
--    until something emits it (Task 36); a partner's referral is never scored (brief).
--  * public.contact_scores (one row per contact, a score of 0 or more) and public.score_events (one row per automation event that scored):
--    members read them, nobody writes them through the API. Scores live outside public.contacts, so a score change never touches
--    contacts.updated_at (the GoHighLevel export reads it). A funding client's scores work the same; nothing a customer sees shows them.
--  * private.apply_scoring(): after an automation event is processed (the matcher sets processed_at; an event set aside with an error code
--    is not), the client's enabled rule of that kind adds its points once per event (score_events' unique key; a re-processed event adds
--    nothing), never below 0 [A], and a score that changed adds one "contact.score_changed" event for the contact (source scoring, keyed
--    on the event that caused it). A rule change applies to later events only (no recount).
--  * public.contacts_in_segment gains the field "score" (is, at least, at most; a number; a contact with no row has 0): re-created from
--    its newest body (20261011130111_segments_client_day.sql), the score case the only change. Signature unchanged; grants restated.
--  Not re-created: engine_match_events, send_gate, call_record, health_check.

-- ---------------------------------------------------------------- rules

create table public.scoring_rules (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  event_kind text not null check (event_kind in ('appointment.booked', 'payment.received', 'link.clicked', 'message.replied', 'lead.received', 'review.received')),
  points int not null check (points between -100 and 100 and points <> 0),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  unique (client_id, event_kind)
);
create trigger set_updated_at before update on public.scoring_rules for each row execute function private.set_updated_at();
create trigger audit_settings after insert or update or delete on public.scoring_rules
  for each row execute function private.audit_settings();

alter table public.scoring_rules enable row level security;
revoke all on public.scoring_rules from anon, authenticated, service_role;
grant select, insert, update, delete on public.scoring_rules to authenticated, service_role;
create policy scoring_rules_select on public.scoring_rules for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy scoring_rules_insert on public.scoring_rules for insert to authenticated
  with check (client_id = any (array(select private.admin_client_ids())));
create policy scoring_rules_update on public.scoring_rules for update to authenticated
  using (client_id = any (array(select private.admin_client_ids())))
  with check (client_id = any (array(select private.admin_client_ids())));
create policy scoring_rules_delete on public.scoring_rules for delete to authenticated
  using (client_id = any (array(select private.admin_client_ids())));

-- ---------------------------------------------------------------- scores and the events that made them

create table public.contact_scores (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  contact_id bigint not null,
  score int not null default 0 check (score >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, contact_id),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete cascade
);
create trigger set_updated_at before update on public.contact_scores for each row execute function private.set_updated_at();

create table public.score_events (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  contact_id bigint not null,
  rule_id bigint,
  event_kind text not null,
  points int not null,
  automation_event_id bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, automation_event_id, event_kind),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete cascade,
  foreign key (client_id, rule_id) references public.scoring_rules (client_id, id) on delete set null (rule_id)
);
create index score_events_contact on public.score_events (client_id, contact_id, id);
create index score_events_rule on public.score_events (client_id, rule_id);
create trigger set_updated_at before update on public.score_events for each row execute function private.set_updated_at();

alter table public.contact_scores enable row level security;
alter table public.score_events enable row level security;
revoke all on public.contact_scores, public.score_events from anon, authenticated, service_role;
grant select on public.contact_scores, public.score_events to authenticated;
grant select, insert, update, delete on public.contact_scores, public.score_events to service_role;
create policy contact_scores_select on public.contact_scores for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy score_events_select on public.score_events for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- scoring a processed event

-- Security definer: it runs inside the matcher (service role) and writes tables members only read. Called only as a trigger.
create function private.apply_scoring() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_rule_id bigint;
  v_points int;
  v_old int;
  v_new int;
begin
  select r.id, r.points into v_rule_id, v_points
  from public.scoring_rules r
  where r.client_id = new.client_id and r.event_kind = new.kind and r.enabled;
  if not found then
    return null;
  end if;
  -- a contact deleted since scores nothing (the matcher holds the contact it found for this event)
  if not exists (select 1 from public.contacts k where k.client_id = new.client_id and k.id = new.contact_id) then
    return null;
  end if;
  -- once per event: a re-processed event finds its row and adds nothing
  insert into public.score_events (client_id, contact_id, rule_id, event_kind, points, automation_event_id)
  values (new.client_id, new.contact_id, v_rule_id, new.kind, v_points, new.id)
  on conflict (client_id, automation_event_id, event_kind) do nothing;
  if not found then
    return null;
  end if;
  -- the contact's score, made and locked first so two events never lose each other's points
  insert into public.contact_scores (client_id, contact_id) values (new.client_id, new.contact_id)
  on conflict (client_id, contact_id) do nothing;
  select s.score into v_old from public.contact_scores s where s.client_id = new.client_id and s.contact_id = new.contact_id for update;
  v_new := greatest(v_old + v_points, 0); -- never below 0 [A]
  if v_new = v_old then
    return null;
  end if;
  update public.contact_scores s set score = v_new where s.client_id = new.client_id and s.contact_id = new.contact_id;
  insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
  values (new.client_id, 'contact.score_changed', 'scoring', 'score:' || new.id, 'contact', new.contact_id, new.contact_id, '{"match": {}}')
  on conflict (client_id, source, external_id) do nothing;
  return null;
end;
$$;
revoke execute on function private.apply_scoring() from public, anon, authenticated, service_role;

create trigger apply_scoring after update of processed_at on private.automation_events
  for each row when (old.processed_at is null and new.processed_at is not null and new.contact_id is not null and new.error_code is null)
  execute function private.apply_scoring();

-- ---------------------------------------------------------------- the score as a filter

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
    if v_field !~ '^(email|phone|source|tags|created_at|score|custom\.[a-z0-9_]+)$'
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

-- Functions are executable by PUBLIC (hence anon) unless revoked here; only signed-in users call this.
revoke execute on function public.contacts_in_segment(bigint, jsonb, bigint) from public, anon;
grant execute on function public.contacts_in_segment(bigint, jsonb, bigint) to authenticated;
