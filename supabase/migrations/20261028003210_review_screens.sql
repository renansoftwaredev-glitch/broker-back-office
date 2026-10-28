-- Task R6b-4 (lead engine spec rev 8 "The structured editor", "Voice, LinkedIn"; Screen decisions 2, 4, 6; EN428 C5, C17, C23; carries
-- C215, C222, C228, C230): what the review and writing screens add to the database.
--  * outreach_checks.edited_by: the person whose save wrote this revision (null: the writer's). The service role writes it right after a
--    person's save (src/lib/automation/outreach-draft.ts reviseOutreachDraft). To review holds a lead's first email once a person edited it,
--    or while a check flags it (Screen decision 2); Leads → Ready to approve holds the rest.
--  * messaging_settings.outreach_voice and public.outreach_voice_save (EN428 C23; spec "Voice"): 3 to 5 sample emails [A], up to 10 "do" and
--    10 "don't" lines, one voice per account [A]; tone only (the writer reads it as tone, never facts; the Fact check never sees it). Owners
--    and admins of Trifecta's own account; null is Reset. Audited with the count, never the words.
--  * public.lead_fact_add (spec "The structured editor": "Add a fact"): a person types a fact with the day they saw it and how they know it;
--    it is a lead fact of kind person_note, source person, which a sentence can then be bound to. Members of Trifecta's own account.
--  * public.linkedin_notes (spec "Voice, LinkedIn"): a LinkedIn note task per lead, its note built the structured way (at most 300
--    characters [A], the Rules check and the Fact check), the profile link a person typed, "Mark sent" and "Log reply". Saved by the service
--    role after the server checked it (linkedin_note_save); marked by people (linkedin_note_mark): Mark sent only once both checks passed
--    (OB032), Log reply only after it was sent. Copy is the screen's; nothing here sends anything.
--  * public.outbound_run_save is re-created from its newest body (20261025192817_outbound_core.sql; EN428 C24): C228, a prospecting run's
--    email mode is capped at the account's outreach_email_mode (by hand when the account has no settings yet, the column's default), as
--    outreach_mode_set lowers the runs (Screen decision 6). A win-back run is not prospecting email and is not capped. Grants restated.
--  * public.contacts_in_segment is re-created from its newest body (20261027012626_winback_segments_fixes.sql): C230, the derived
--    won_after_lost (a won deal closed after the contact's newest lost one; never missing), so "Lost more than 90 days ago" leaves out a
--    customer who won after the loss. Grants restated.
--  C222 (Start win-back refuses more than 10,000) is winback_start's own WF005 (20261027012626), pinned now by pgTAP; the screen says it.

-- ---------------------------------------------------------------- who edited a revision

alter table public.outreach_checks add column edited_by uuid references auth.users (id) on delete set null;
comment on column public.outreach_checks.edited_by is
  'R6b-4: the person whose save wrote this revision (null: the writer''s). Written by the service role after a person''s save.';
create index outreach_checks_edited_by_idx on public.outreach_checks (edited_by) where edited_by is not null;

-- ---------------------------------------------------------------- the writing voice

alter table public.messaging_settings
  add column outreach_voice jsonb check (outreach_voice is null or (jsonb_typeof(outreach_voice) = 'object' and octet_length(outreach_voice::text) <= 16000));
comment on column public.messaging_settings.outreach_voice is
  'R6b-4 (EN428 C23): the prospecting writer''s voice, {samples, do, dont}; tone only. Written only by outreach_voice_save.';

create function public.outreach_voice_save(p_client_id bigint, p_voice jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_samples jsonb := p_voice -> 'samples';
  v_do jsonb := coalesce(p_voice -> 'do', '[]');
  v_dont jsonb := coalesce(p_voice -> 'dont', '[]');
  v_voice jsonb;
begin
  perform private.require_client_admin(p_client_id); -- CR007
  perform private.require_own_account(p_client_id); -- OB001
  if p_voice is not null then
    if jsonb_typeof(p_voice) <> 'object' or exists (select 1 from jsonb_object_keys(p_voice) k where k not in ('samples', 'do', 'dont')) then
      raise exception 'A voice is sample emails and do and don''t lines.' using errcode = '22023';
    end if;
    if jsonb_typeof(v_samples) is distinct from 'array' or jsonb_array_length(v_samples) not between 3 and 5
       or exists (select 1 from jsonb_array_elements(v_samples) s where jsonb_typeof(s) <> 'string' or char_length(btrim(s #>> '{}')) not between 20 and 2000) then
      raise exception 'Give 3 to 5 sample emails, each 20 to 2,000 characters.' using errcode = '22023';
    end if;
    if jsonb_typeof(v_do) <> 'array' or jsonb_typeof(v_dont) <> 'array' or jsonb_array_length(v_do) > 10 or jsonb_array_length(v_dont) > 10
       or exists (select 1 from jsonb_array_elements(v_do || v_dont) s
                  where jsonb_typeof(s) <> 'string' or char_length(btrim(s #>> '{}')) not between 1 and 200 or (s #>> '{}') ~ '[[:cntrl:]]') then
      raise exception 'Use up to 10 "do" and 10 "don''t" lines, each one line of at most 200 characters.' using errcode = '22023';
    end if;
    v_voice := jsonb_build_object(
      'samples', (select jsonb_agg(btrim(s #>> '{}') order by o) from jsonb_array_elements(v_samples) with ordinality x (s, o)),
      'do', coalesce((select jsonb_agg(btrim(s #>> '{}') order by o) from jsonb_array_elements(v_do) with ordinality x (s, o)), '[]'),
      'dont', coalesce((select jsonb_agg(btrim(s #>> '{}') order by o) from jsonb_array_elements(v_dont) with ordinality x (s, o)), '[]'));
  end if;
  insert into public.messaging_settings as m (client_id, outreach_voice) values (p_client_id, v_voice)
  on conflict (client_id) do update set outreach_voice = excluded.outreach_voice;
  perform private.audit(k.agency_id, k.id, 'outreach.voice_set', 'client', k.id::text, null,
                        jsonb_build_object('reset', v_voice is null, 'samples', coalesce(jsonb_array_length(v_voice -> 'samples'), 0)), (select auth.uid()))
  from public.clients k where k.id = p_client_id;
end;
$$;
revoke execute on function public.outreach_voice_save(bigint, jsonb) from public, anon;
grant execute on function public.outreach_voice_save(bigint, jsonb) to authenticated;

-- ---------------------------------------------------------------- Add a fact

-- A fact a person saw: one line, the day they saw it (today or in the last year, in Eastern time, the fact sheet's zone) and how they know
-- (kept with it, not on the sheet). Its day is the fact's date on the sheet: now for today, else noon that day.
create function public.lead_fact_add(p_client_id bigint, p_lead_id bigint, p_text text, p_seen_on date, p_note text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_text text := btrim(p_text);
  v_note text := nullif(btrim(p_note), '');
  v_today date := (now() at time zone 'America/New_York')::date;
  v_id bigint;
begin
  perform private.require_client_access(p_client_id); -- 42501
  perform private.require_own_account(p_client_id); -- OB001
  if not exists (select 1 from public.outbound_leads l where l.client_id = p_client_id and l.id = p_lead_id) then
    raise exception 'lead not found' using errcode = '42501';
  end if;
  if v_text is null or char_length(v_text) not between 3 and 300 or v_text ~ '[[:cntrl:]]' then
    raise exception 'Say what you saw in one line of at most 300 characters.' using errcode = '22023';
  end if;
  if char_length(v_note) > 1000 then
    raise exception 'Keep how you know to 1,000 characters.' using errcode = '22023';
  end if;
  if p_seen_on is null or p_seen_on > v_today or p_seen_on < v_today - 365 then
    raise exception 'Choose the day you saw it: today or a day in the last year.' using errcode = '22023';
  end if;
  insert into public.lead_facts (client_id, lead_id, kind, value, source_kind, recorded_by, fetched_at)
  values (p_client_id, p_lead_id, 'person_note',
          jsonb_build_object('text', v_text) || case when v_note is null then '{}'::jsonb else jsonb_build_object('note', v_note) end,
          'person', (select auth.uid()),
          case when p_seen_on = v_today then now() else (p_seen_on + time '12:00') at time zone 'America/New_York' end)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.lead_fact_add(bigint, bigint, text, date, text) from public, anon;
grant execute on function public.lead_fact_add(bigint, bigint, text, date, text) to authenticated;

-- ---------------------------------------------------------------- LinkedIn note tasks

create table public.linkedin_notes (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  lead_id bigint not null,
  profile_url text not null check (profile_url ~ '^https://(www\.)?linkedin\.com/(in|company)/[A-Za-z0-9_%-]{1,100}/?$'),
  structure jsonb not null check (jsonb_typeof(structure) = 'object' and octet_length(structure::text) <= 20000),
  note text not null check (char_length(note) between 1 and 300),
  rules_problems jsonb not null default '[]' check (jsonb_typeof(rules_problems) = 'array' and octet_length(rules_problems::text) <= 20000),
  fact_result text check (fact_result in ('supported', 'unsupported', 'unavailable')), -- null: the Fact check has not run
  fact_reasons jsonb not null default '[]' check (jsonb_typeof(fact_reasons) = 'array' and octet_length(fact_reasons::text) <= 10000),
  passed boolean generated always as (coalesce(rules_problems = '[]'::jsonb and fact_result = 'supported', false)) stored,
  saved_by uuid references auth.users (id) on delete set null,
  sent_at timestamptz,
  sent_by uuid references auth.users (id) on delete set null,
  replied_at timestamptz,
  reply_by uuid references auth.users (id) on delete set null,
  reply_note text check (char_length(reply_note) between 1 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint linkedin_notes_client_id_id_key unique (client_id, id),
  constraint linkedin_notes_lead_key unique (client_id, lead_id), -- one note per lead; it also serves the lead's foreign key
  constraint linkedin_notes_reply_check check (replied_at is null or sent_at is not null),
  foreign key (client_id, lead_id) references public.outbound_leads (client_id, id) on delete cascade
);
create index linkedin_notes_saved_by_idx on public.linkedin_notes (saved_by) where saved_by is not null;
create index linkedin_notes_sent_by_idx on public.linkedin_notes (sent_by) where sent_by is not null;
create index linkedin_notes_reply_by_idx on public.linkedin_notes (reply_by) where reply_by is not null;
create trigger set_updated_at before update on public.linkedin_notes for each row execute function private.set_updated_at();
alter table public.linkedin_notes enable row level security;
create policy linkedin_notes_select on public.linkedin_notes for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
revoke all on public.linkedin_notes from anon, authenticated, service_role;
grant select on public.linkedin_notes to authenticated;
grant select, insert, update, delete on public.linkedin_notes to service_role;

-- A lead's note as the server checked it (src/lib/actions/review.ts): the Rules check's problems and the Fact check's result come from the
-- server's own run, never from the browser. One note per lead, replaced until it is marked sent.
create function public.linkedin_note_save(p_client_id bigint, p_lead_id bigint, p_profile_url text, p_structure jsonb, p_note text,
                                          p_rules_problems jsonb, p_fact_result text, p_fact_reasons jsonb, p_saved_by uuid)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  if not exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is null) then
    raise exception 'client not found' using errcode = '42501';
  end if;
  perform private.require_own_account(p_client_id); -- OB001
  if not exists (select 1 from public.outbound_leads l where l.client_id = p_client_id and l.id = p_lead_id) then
    raise exception 'lead not found' using errcode = '42501';
  end if;
  if p_saved_by is not null and not exists (select 1 from private.client_ids_of(p_saved_by) c where c = p_client_id) then
    raise exception 'This person does not work on this business.' using errcode = '22023';
  end if;
  if p_profile_url is null or p_profile_url !~ '^https://(www\.)?linkedin\.com/(in|company)/[A-Za-z0-9_%-]{1,100}/?$' then
    raise exception 'Use the LinkedIn profile''s link, for example https://www.linkedin.com/in/their-name.' using errcode = '22023';
  end if;
  if p_note is null or char_length(p_note) not between 1 and 300 then
    raise exception 'A LinkedIn note is at most 300 characters.' using errcode = '22023';
  end if;
  if exists (select 1 from public.linkedin_notes n where n.client_id = p_client_id and n.lead_id = p_lead_id and n.sent_at is not null) then
    raise exception 'This note was sent already.' using errcode = '55000';
  end if;
  insert into public.linkedin_notes as n (client_id, lead_id, profile_url, structure, note, rules_problems, fact_result, fact_reasons, saved_by)
  values (p_client_id, p_lead_id, p_profile_url, p_structure, p_note, coalesce(p_rules_problems, '[]'), p_fact_result, coalesce(p_fact_reasons, '[]'), p_saved_by)
  on conflict (client_id, lead_id) do update set
    profile_url = excluded.profile_url, structure = excluded.structure, note = excluded.note, rules_problems = excluded.rules_problems,
    fact_result = excluded.fact_result, fact_reasons = excluded.fact_reasons, saved_by = excluded.saved_by
  returning n.id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.linkedin_note_save(bigint, bigint, text, jsonb, text, jsonb, text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.linkedin_note_save(bigint, bigint, text, jsonb, text, jsonb, text, jsonb, uuid) to service_role;

-- "Mark sent" (the person sent it on LinkedIn themselves; only a note both checks passed) and "Log reply" (what they answered, once sent).
create function public.linkedin_note_mark(p_client_id bigint, p_note_id bigint, p_kind text, p_reply text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.linkedin_notes;
  v_reply text := nullif(btrim(p_reply), '');
begin
  perform private.require_client_access(p_client_id); -- 42501
  perform private.require_own_account(p_client_id); -- OB001
  if p_kind is null or p_kind not in ('sent', 'reply') then
    raise exception 'Mark it sent, or log a reply.' using errcode = '22023';
  end if;
  select * into v from public.linkedin_notes n where n.client_id = p_client_id and n.id = p_note_id for update;
  if not found then
    raise exception 'note not found' using errcode = '42501';
  end if;
  if p_kind = 'sent' then
    if v.sent_at is not null then
      raise exception 'This note was marked sent already.' using errcode = '55000';
    end if;
    if not v.passed then
      raise exception 'This note has not passed both checks.' using errcode = 'OB032';
    end if;
    update public.linkedin_notes n set sent_at = now(), sent_by = (select auth.uid()) where n.id = v.id;
  else
    if v.sent_at is null then
      raise exception 'Mark the note sent before you log a reply.' using errcode = '55000';
    end if;
    if v.replied_at is not null then
      raise exception 'A reply was logged already.' using errcode = '55000';
    end if;
    if v_reply is null or char_length(v_reply) > 1000 then
      raise exception 'Say what they answered, in at most 1,000 characters.' using errcode = '22023';
    end if;
    update public.linkedin_notes n set replied_at = now(), reply_by = (select auth.uid()), reply_note = v_reply where n.id = v.id;
  end if;
end;
$$;
revoke execute on function public.linkedin_note_mark(bigint, bigint, text, text) from public, anon;
grant execute on function public.linkedin_note_mark(bigint, bigint, text, text) to authenticated;

-- ---------------------------------------------------------------- a run's email mode, capped at the account's (C228)

create or replace function public.outbound_run_save(p_client_id bigint, p_run jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  c_modes constant text[] := array['off', 'by_hand', 'automatic']; -- lowest first (Screen decision 6)
  v_mode text := coalesce(p_run ->> 'email_mode', 'by_hand');
  v_id bigint;
  v_old public.outbound_runs;
  v_kind text;
  v_plan jsonb;
  v_reviewers uuid[];
begin
  perform private.require_client_access(p_client_id);
  if jsonb_typeof(p_run) is distinct from 'object' then
    raise exception 'run' using errcode = '22023';
  end if;
  v_id := (p_run ->> 'id')::bigint;
  if v_id is not null then
    select * into v_old from public.outbound_runs r where r.client_id = p_client_id and r.id = v_id for update;
    if not found then
      raise exception 'run not found' using errcode = '42501';
    end if;
    if v_old.status = 'done' then
      raise exception 'A finished run cannot change.' using errcode = 'OB005';
    end if;
    if v_old.status in ('running', 'paused') then
      perform private.require_client_admin(p_client_id);
    end if;
  end if;
  v_kind := coalesce(v_old.kind, p_run ->> 'kind');
  if v_mode <> all (c_modes) then
    raise exception 'email mode' using errcode = '22023';
  end if;
  if v_kind = 'prospecting' then
    perform private.require_own_account(p_client_id);
    -- R6b-4 (C228): never above the account's prospecting email mode (by hand when it has no settings yet, the column's default)
    v_mode := c_modes[least(array_position(c_modes, v_mode),
                            array_position(c_modes, coalesce((select s.outreach_email_mode from public.messaging_settings s where s.client_id = p_client_id), 'by_hand')))];
  elsif v_kind = 'winback' then
    perform private.require_module(p_client_id, 'campaigns');
  else
    raise exception 'kind' using errcode = '22023';
  end if;

  -- the keys given replace the plan's (the screen sends the areas); the others (the current area, supply left) stay
  v_plan := coalesce(v_old.coverage_plan, '{"areas": [], "current": 0}') || coalesce(p_run -> 'coverage_plan', '{}');
  if jsonb_typeof(v_plan) is distinct from 'object' or jsonb_typeof(v_plan -> 'areas') is distinct from 'array' then
    raise exception 'coverage plan' using errcode = '22023';
  end if;
  -- at most 50 areas, each a key, a name and a two-letter state; the current area a whole number from 0 to the number of areas (that
  -- number: the plan is used up)
  if jsonb_array_length(v_plan -> 'areas') > 50
     or exists (select 1 from jsonb_array_elements(v_plan -> 'areas') a
                where jsonb_typeof(a) <> 'object' or coalesce(a ->> 'key', '') !~ '^[a-z0-9-]{1,60}$'
                   or char_length(coalesce(a ->> 'name', '')) not between 1 and 100 or coalesce(a ->> 'state', '') !~ '^[A-Z]{2}$')
     or not (case when jsonb_typeof(v_plan -> 'current') = 'number' and v_plan ->> 'current' ~ '^[0-9]{1,2}$'
                  then (v_plan ->> 'current')::int <= jsonb_array_length(v_plan -> 'areas') else false end) then
    raise exception 'coverage plan' using errcode = '22023';
  end if;
  if v_kind = 'prospecting' then
    perform private.require_texas_allowed(p_client_id, v_plan);
  end if;
  v_reviewers := array(select jsonb_array_elements_text(coalesce(p_run -> 'reviewers', '[]')))::uuid[];
  if exists (select 1 from unnest(v_reviewers) r where p_client_id not in (select private.client_ids_of(r))) then
    raise exception 'Choose someone who works on this client.' using errcode = 'CR038';
  end if;

  if v_id is null then
    insert into public.outbound_runs (client_id, kind, name, created_by) values (p_client_id, v_kind, p_run ->> 'name', (select auth.uid()))
    returning id into v_id;
  end if;
  update public.outbound_runs r set
    name = p_run ->> 'name',
    trades = array(select jsonb_array_elements_text(coalesce(p_run -> 'trades', '[]'))),
    coverage_plan = v_plan,
    sources = array(select jsonb_array_elements_text(coalesce(p_run -> 'sources', '[]'))),
    weekly_target = (p_run ->> 'weekly_target')::int,
    min_strength = coalesce((p_run ->> 'min_strength')::smallint, 3),
    email_mode = v_mode,
    daily_cap = (p_run ->> 'daily_cap')::int,
    workflow_id = (p_run ->> 'workflow_id')::bigint,
    calendar_id = (p_run ->> 'calendar_id')::bigint,
    reviewers = v_reviewers,
    ends_on = (p_run ->> 'ends_on')::date
  where r.client_id = p_client_id and r.id = v_id;
  return v_id;
end;
$$;
revoke execute on function public.outbound_run_save(bigint, jsonb) from public, anon;
grant execute on function public.outbound_run_save(bigint, jsonb) to authenticated;

-- ---------------------------------------------------------------- won_after_lost (C230)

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
    if v_field !~ '^(email|phone|source|tags|created_at|score|last_visit_at|last_won_at|last_lost_at|last_inbound_at|next_visit_at|last_open_deal_at|open_deal_age_days|days_since_heard|won_after_lost|custom\.[a-z0-9_]+)$'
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
    if v_field in ('days_since_heard', 'last_open_deal_at', 'won_after_lost') and v_op in ('is_empty', 'not_empty') then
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
    elsif v_field = 'won_after_lost' then
      -- R6b-4 (C230): a won deal closed after the contact's newest lost one (a customer who came back); never missing: false with no loss
      v_kind := 'boolean';
      v_left := 'exists (select 1 from public.opportunities w where w.client_id = c.client_id and w.contact_id = c.id and w.status = ''won'' and w.closed_at > (select max(l.closed_at) from public.opportunities l where l.client_id = c.client_id and l.contact_id = c.id and l.status = ''lost''))';
      v_empty := 'false';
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
