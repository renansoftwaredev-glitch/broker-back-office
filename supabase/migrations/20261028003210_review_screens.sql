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
--  Fix round 1 (Ruling EN467; review task-r6b-4-review.md), edited in place (the file is not on feat yet):
--  * B1: public.outreach_review_queue(client, limit): To review's drafts, filtered in SQL before the limit (first emails a check flagged or a
--    person edited, of Ready or kept leads; follow-ups whose approval is waiting, private.approval_waiting's test, and the newest visit),
--    with the total and the follow-ups' count.
--  * B4, Q3: public.outreach_draft_approve re-created from its newest body (20261026162726_outreach_engine_hooks_fixes.sql): it refuses an
--    email that quotes a finding measured more than 30 days ago or no longer open (OB033), and a lead no longer waiting says so (OB034).
--  * B7, B9: outreach_checks.fact_input_sha256; public.outreach_check_save dropped and re-created from its newest body (same file) with
--    p_edited_by and p_fact_input_sha256 (21 arguments, both defaulting to null): the editor and the Fact check's input hash go in the one
--    save. Grants restated.
--  * Q1: public.approvals_waiting re-created from its newest body (20261014130224_approvals_since.sql): it leaves out an approval of a
--    prospecting email (one draft, one queue: To review). Grants restated.
--  * B2: private.winback_running and public.winback_running (the screen's read); public.winback_start re-created from its newest body
--    (20261027012626_winback_segments_fixes.sql) on the same test, its running answer with the day it started. Grants restated.
--  * B12: linkedin_note_save's upsert changes a note only while it is not sent (under the row's lock). B18: the voice column holds 64,000
--    bytes. B19: won_after_lost reads a deal with no close date at its last change. Q2: outbound_run_save keeps a run's reviewers unless an
--    owner or admin names them. Q4: a person's fact expires 30 days after the day it was seen.
--  Merge gate (Ruling EN469; re-review N3, N4), edited in place: approval judges every bound fact by the fact sheet's own rule, in one
--  private function, private.outreach_facts_not_current (a finding on the lead company's current sheet, private.business_audit_findings_v2,
--  and not stale; a lead fact not personal, not a sheet field and not expired; a company fact current today, private.outreach_company_facts,
--  a copy of src/lib/outreach/company-facts.ts that an integration test holds equal). outreach_draft_approve's OB033 asks it, and
--  public.outreach_checks_stale(client, check ids) answers it for the screens.

-- ---------------------------------------------------------------- who edited a revision

alter table public.outreach_checks add column edited_by uuid references auth.users (id) on delete set null;
comment on column public.outreach_checks.edited_by is
  'R6b-4: the person whose save wrote this revision (null: the writer''s). Written by the service role after a person''s save.';
create index outreach_checks_edited_by_idx on public.outreach_checks (edited_by) where edited_by is not null;

-- ---------------------------------------------------------------- the writing voice

alter table public.messaging_settings
  add column outreach_voice jsonb check (outreach_voice is null or (jsonb_typeof(outreach_voice) = 'object' and octet_length(outreach_voice::text) <= 64000));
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
  v_at timestamptz := case when p_seen_on = (now() at time zone 'America/New_York')::date then now()
                           else (p_seen_on + time '12:00') at time zone 'America/New_York' end;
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
  -- fix round 1 (EN467, Q4): current for 30 days from the day it was seen, as a finding is
  insert into public.lead_facts (client_id, lead_id, kind, value, source_kind, recorded_by, fetched_at, expires_at)
  values (p_client_id, p_lead_id, 'person_note',
          jsonb_build_object('text', v_text) || case when v_note is null then '{}'::jsonb else jsonb_build_object('note', v_note) end,
          'person', (select auth.uid()), v_at, v_at + interval '30 days')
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
  insert into public.linkedin_notes as n (client_id, lead_id, profile_url, structure, note, rules_problems, fact_result, fact_reasons, saved_by)
  values (p_client_id, p_lead_id, p_profile_url, p_structure, p_note, coalesce(p_rules_problems, '[]'), p_fact_result, coalesce(p_fact_reasons, '[]'), p_saved_by)
  on conflict (client_id, lead_id) do update set
    profile_url = excluded.profile_url, structure = excluded.structure, note = excluded.note, rules_problems = excluded.rules_problems,
    fact_result = excluded.fact_result, fact_reasons = excluded.fact_reasons, saved_by = excluded.saved_by
  where n.sent_at is null -- fix round 1 (EN467, B12): a sent note never changes, decided under the row's lock
  returning n.id into v_id;
  if v_id is null then
    raise exception 'This note was sent already.' using errcode = '55000';
  end if;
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
    -- fix round 1 (EN467, Q2): an owner or admin names the reviewers; anyone else's save keeps them
    reviewers = case when p_run ? 'reviewers' and private.is_client_admin(p_client_id) then v_reviewers else coalesce(v_old.reviewers, '{}') end,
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
      -- R6b-4 (C230): a won deal closed after the contact's newest lost one (a customer who came back); never missing: false with no loss;
      -- fix round 1 (EN467, B19): a deal with no close date counts at its last change
      v_kind := 'boolean';
      v_left := 'exists (select 1 from public.opportunities w where w.client_id = c.client_id and w.contact_id = c.id and w.status = ''won'' and coalesce(w.closed_at, w.updated_at) > (select max(coalesce(l.closed_at, l.updated_at)) from public.opportunities l where l.client_id = c.client_id and l.contact_id = c.id and l.status = ''lost''))';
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

-- ---------------------------------------------------------------- fix round 1 (Ruling EN467)

-- B7, B9: who edited a revision and what its Fact check read, written in the one save
alter table public.outreach_checks add column fact_input_sha256 text check (fact_input_sha256 ~ '^[0-9a-f]{64}$');
comment on column public.outreach_checks.fact_input_sha256 is
  'R6b-4 fix round 1 (EN467, B7): SHA-256 of exactly what the Fact check read (the sheet as passed and the rendered draft); a save reuses an answer only on a match.';
drop function public.outreach_check_save(bigint, bigint, text, int, bigint, text, int, bigint, text, jsonb, text, uuid, bigint, text, jsonb, text, jsonb, text, text);
create function public.outreach_check_save(
  p_client_id bigint, p_lead_id bigint, p_kind text, p_step int, p_enrollment_id bigint, p_node_id text, p_visit_no int, p_reply_message_id bigint,
  p_content_sha256 text, p_structure jsonb, p_company_name text, p_sender_id uuid, p_previous_message_id bigint, p_rules_result text,
  p_rules_problems jsonb, p_fact_result text, p_fact_reasons jsonb, p_subject text, p_body text, p_edited_by uuid default null,
  p_fact_input_sha256 text default null
) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_prev public.outreach_checks;
  v_contact bigint;
  v_state text;
  v_id bigint;
begin
  perform private.require_own_account(p_client_id); -- OB001: prospecting is Trifecta's own account's only
  if exists (select 1 from public.clients where id = p_client_id and deleted_at is not null) then
    raise exception 'This account is in Deleted.' using errcode = '42501';
  end if;
  -- Task R6b-2: the text the hash is of (the table's CHECK binds them)
  if p_subject is null or p_body is null then
    raise exception 'A check keeps the text it checked.' using errcode = '22023';
  end if;
  select contact_id, state into v_contact, v_state from public.outbound_leads where client_id = p_client_id and id = p_lead_id;
  if not found then
    raise exception 'No such lead in this account.' using errcode = '42501';
  end if;
  -- review M6: an engine run or a replied message is this lead's contact's, never another's
  if p_enrollment_id is not null and not exists (select 1 from public.enrollments
                                                 where client_id = p_client_id and id = p_enrollment_id and contact_id = v_contact) then
    raise exception 'This run is not this lead''s.' using errcode = '22023';
  end if;
  if p_reply_message_id is not null and not exists (select 1 from public.messages
                                                    where client_id = p_client_id and id = p_reply_message_id and contact_id = v_contact) then
    raise exception 'This message is not this lead''s.' using errcode = '22023';
  end if;
  -- fix round 2 (EN446, review N-6): the earlier message a follow-up stands on is an email this lead's contact was really sent, and the
  -- sender is a person who reaches this account
  if p_previous_message_id is not null and not exists (select 1 from public.messages
                                                       where client_id = p_client_id and id = p_previous_message_id and contact_id = v_contact
                                                         and direction = 'out' and status in ('sent', 'delivered')) then
    raise exception 'The earlier message is not one this lead was sent.' using errcode = '22023';
  end if;
  if p_sender_id is not null and not exists (select 1 from private.client_ids_of(p_sender_id) c where c = p_client_id) then
    raise exception 'The sender does not work on this account.' using errcode = '22023';
  end if;
  -- R6b-4 fix round 1 (EN467, B7, B9): the person whose edit this is, and a hash of exactly what the Fact check read
  if p_edited_by is not null and not exists (select 1 from private.client_ids_of(p_edited_by) c where c = p_client_id) then
    raise exception 'The editor does not work on this account.' using errcode = '22023';
  end if;
  if p_fact_input_sha256 is not null and p_fact_input_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'fact input hash' using errcode = '22023';
  end if;
  -- the key's newest revision, locked, so two saves of one key queue; the unique keys refuse a race for a key's first revision (23505)
  select * into v_prev from public.outreach_checks c
  where c.client_id = p_client_id
    and case
          when p_kind = 'answer' then c.reply_message_id = p_reply_message_id
          when p_enrollment_id is not null then c.enrollment_id = p_enrollment_id and c.node_id = p_node_id and c.visit_no = p_visit_no
          else c.lead_id = p_lead_id and c.step = p_step
        end
  order by c.revision desc
  limit 1
  for update;
  if v_prev.id is not null and v_prev.lead_id <> p_lead_id then
    raise exception 'This draft belongs to another lead.' using errcode = '22023';
  end if;
  -- fix round 1 (EN450, review M8): a new revision of a lead's approved email takes the approval away and puts the lead back to review;
  -- once the lead was contacted, its approved email stands
  if v_prev.approved_at is not null and v_prev.step is not null then
    if v_state in ('contacted', 'done') then
      raise exception 'This lead was emailed already.' using errcode = '55000';
    end if;
    update public.outreach_checks c set approved_by = null, approved_at = null where c.id = v_prev.id;
    update public.outbound_leads l set state = 'ready' where l.client_id = p_client_id and l.id = p_lead_id and l.state = 'approved';
    perform private.audit(k.agency_id, k.id, 'outreach.approval_cleared', 'outreach_check', v_prev.id::text, null,
                          jsonb_build_object('lead_id', p_lead_id, 'step', v_prev.step, 'approved_by', v_prev.approved_by), null)
    from public.clients k where k.id = p_client_id;
  end if;

  insert into public.outreach_checks (client_id, lead_id, kind, step, enrollment_id, node_id, visit_no, reply_message_id, revision, content_sha256,
                                      structure, company_name, sender_id, previous_message_id, rules_result, rules_problems, fact_result, fact_reasons,
                                      subject, body, edited_by, fact_input_sha256)
  values (p_client_id, p_lead_id, p_kind, p_step, p_enrollment_id, p_node_id, p_visit_no, p_reply_message_id, coalesce(v_prev.revision, 0) + 1,
          p_content_sha256, p_structure, p_company_name, p_sender_id, p_previous_message_id, p_rules_result, coalesce(p_rules_problems, '[]'),
          p_fact_result, coalesce(p_fact_reasons, '[]'), p_subject, p_body, p_edited_by, p_fact_input_sha256)
  returning id into v_id;
  if v_prev.id is not null then
    update public.outreach_checks set superseded_by = v_id where id = v_prev.id;
  end if;
  return v_id;
end;
$$;
revoke execute on function public.outreach_check_save(bigint, bigint, text, int, bigint, text, int, bigint, text, jsonb, text, uuid, bigint, text, jsonb, text, jsonb, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.outreach_check_save(bigint, bigint, text, int, bigint, text, int, bigint, text, jsonb, text, uuid, bigint, text, jsonb, text, jsonb, text, text, uuid, text) to service_role;

-- Merge gate (EN469, N3, N4): the company facts the writer may use, as src/lib/outreach/company-facts.ts COMPANY_FACTS holds them (a sourced,
-- confirmed fact; its last day, or null). ponytail: a copy of a code-owned list; the integration test "the company facts in SQL are the
-- code's" fails when they part. A table once people confirm facts on a screen.
create function private.outreach_company_facts()
returns table (id text, expires_on date)
language sql immutable set search_path = ''
as $$
  values ('company_name', null::date);
$$;
revoke execute on function private.outreach_company_facts() from public, anon, authenticated, service_role;

-- The one rule (N3, N4): the facts bound in a draft's structure (its subject's and its sentences') that are not on its lead's fact sheet
-- today, as src/lib/outreach/fact-sheet.ts builds it: a finding of the lead's company's current findings (open, never dismissed by a done
-- audit, the newest of its key) not measured more than 30 days ago; a fact of the lead, not personal, not a sheet field (trade, area,
-- location) and not expired; a company fact current today (its last day read in UTC, as loadCompanyFacts reads it). Not a definer: its
-- definer callers checked access.
create function private.outreach_facts_not_current(p_client_id bigint, p_lead_id bigint, p_structure jsonb)
returns setof text
language sql stable set search_path = ''
as $$
  with bound as (
    select f #>> '{}' as id from jsonb_path_query(coalesce(p_structure, '{}'), '$.subject.facts[*]') f
    union
    select f #>> '{}' from jsonb_path_query(coalesce(p_structure, '{}'), '$.sentences[*].facts[*]') f
  ), lead as (
    select l.company_id from public.outbound_leads l where l.client_id = p_client_id and l.id = p_lead_id
  )
  select b.id from bound b
  where not (
    (b.id ~ '^finding:[0-9]{1,18}$'
     and exists (select 1 from lead cross join lateral private.business_audit_findings_v2(p_client_id, lead.company_id) v
                 where v.id = substr(b.id, 9)::bigint and not v.stale))
    or (b.id ~ '^fact:[0-9]{1,18}$'
        and exists (select 1 from public.lead_facts f
                    where f.client_id = p_client_id and f.lead_id = p_lead_id and f.id = substr(b.id, 6)::bigint and not f.personal
                      and f.kind not in ('trade', 'area', 'location') and (f.expires_at is null or f.expires_at > now())))
    or exists (select 1 from private.outreach_company_facts() c
               where c.id = b.id and (c.expires_on is null or c.expires_on >= (now() at time zone 'UTC')::date))
  );
$$;
revoke execute on function private.outreach_facts_not_current(bigint, bigint, jsonb) from public, anon, authenticated, service_role;

-- B4, Q3: no approval of an email that quotes a fact no longer current (merge gate N3, N4: every bound fact, by the fact sheet's rule)
create or replace function public.outreach_draft_approve(p_client_id bigint, p_check_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.outreach_checks;
  v_lead public.outbound_leads;
  r public.enrollments;
  v_me uuid := (select auth.uid());
  v_name text;
  v_node jsonb;
  v_reviewer boolean;
begin
  perform private.require_client_access(p_client_id); -- membership, then aal2
  perform private.require_own_account(p_client_id);
  select * into v from public.outreach_checks c where c.client_id = p_client_id and c.id = p_check_id and c.kind = 'draft' for update;
  if not found then
    raise exception 'check not found' using errcode = '42501';
  end if;
  select * into v_lead from public.outbound_leads l where l.client_id = p_client_id and l.id = v.lead_id for update;
  v_reviewer := private.is_client_admin(p_client_id)
                or v_me = any (coalesce((select o.reviewers from public.outbound_runs o where o.client_id = p_client_id and o.id = v_lead.run_id), '{}'));
  if v.step is not null and not v_reviewer then
    raise exception 'Only owners, admins and the run''s reviewers approve its emails.' using errcode = 'CR007';
  end if;
  if v.step is null then
    select * into r from public.enrollments e where e.client_id = p_client_id and e.id = v.enrollment_id for update;
    v_node := private.approval_node(r.version_id, r.node_id);
    -- fix round 1 (EN450, review M6): an approval step that names a person is theirs, or an owner's or admin's
    if v_node -> 'approver' ? 'user_id' then
      if not private.is_client_admin(p_client_id) and v_node #>> '{approver,user_id}' is distinct from v_me::text then
        raise exception 'only the person this step names can decide it' using errcode = 'AP002';
      end if;
    elsif not v_reviewer then
      raise exception 'Only owners, admins and the run''s reviewers approve its emails.' using errcode = 'CR007';
    end if;
  end if;
  if not v.passed or v.subject is null then
    raise exception 'This email has not passed both checks.' using errcode = 'OB024';
  end if;
  -- R6b-4 fix round 1 (EN467, B4, Q3; spec "Stale proof"); merge gate (EN469, N3, N4): every fact the email quotes is on its lead's sheet today
  if exists (select 1 from private.outreach_facts_not_current(p_client_id, v.lead_id, v.structure)) then
    raise exception 'This email quotes a fact that is out of date or no longer open.' using errcode = 'OB033';
  end if;
  if v.approved_at is not null then
    raise exception 'This email was approved already.' using errcode = '55000';
  end if;

  if v.step is not null then
    if v_lead.state not in ('ready', 'kept', 'approved') then
      raise exception 'This lead is not waiting for its email any more.' using errcode = 'OB034'; -- fix round 1 (EN467, B11): its own words
    end if;
    update public.outbound_leads l set state = 'approved' where l.id = v_lead.id;
  else
    -- the run waits at an approval that reviews this draft and its subject, and this check is of the draft step's newest visit
    select jsonb_path_query_first(ver.definition, '$.** ? (@.id == $id && @.kind == "ai_draft" && @.params.mode == "outreach")',
                                  jsonb_build_object('id', v.node_id)) #>> '{params,name}'
      into v_name
    from public.workflow_versions ver where ver.id = r.version_id;
    if v_name is null or v_node is null or not private.approval_waiting(r, r.node_id)
       or not ((v_node -> 'reviews') ? v_name and (v_node -> 'reviews') ? (v_name || '_subject'))
       or exists (select 1 from public.outreach_checks x
                  where x.client_id = p_client_id and x.enrollment_id = v.enrollment_id and x.node_id = v.node_id and x.visit_no > v.visit_no) then
      raise exception 'this message is no longer waiting for approval' using errcode = 'AP001';
    end if;
    update public.enrollments e
    set vars = e.vars || jsonb_build_object('draft_' || v_name, v.body, 'draft_' || v_name || '_subject', v.subject,
                                            'approved', coalesce(e.vars -> 'approved', '{}') || jsonb_build_object(v_name, v.body, v_name || '_subject', v.subject)),
        wait = e.wait || '{"fired": "approval.decided"}'::jsonb,
        next_run_at = now(),
        locked_until = null -- an executor that holds the run cannot write over the decision
    where e.id = r.id;
    update public.tasks t set done_at = now()
    where t.client_id = p_client_id and t.engine_key like 'approval:' || r.id || ':%' and t.done_at is null;
    perform private.engine_history(r.id, 'approved', null, v_me, jsonb_build_object('edited', 0, 'check_id', v.id));
  end if;

  update public.outreach_checks c set approved_by = v_me, approved_at = now() where c.id = v.id;
  perform private.audit(k.agency_id, k.id, 'outreach.email_approved', 'outreach_check', v.id::text, null,
                        jsonb_build_object('lead_id', v.lead_id, 'step', v.step, 'enrollment_id', v.enrollment_id), v_me)
  from public.clients k where k.id = p_client_id;
end;
$$;
revoke execute on function public.outreach_draft_approve(bigint, bigint) from public, anon;
grant execute on function public.outreach_draft_approve(bigint, bigint) to authenticated;

-- Merge gate (EN469, N3, N4): which of these drafts quote a fact no longer current, by the same rule, for To review, Leads, the drawer and
-- the editor (members of Trifecta's own account; another client's ids answer nothing)
create function public.outreach_checks_stale(p_client_id bigint, p_check_ids bigint[]) returns bigint[]
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id); -- 42501
  perform private.require_own_account(p_client_id); -- OB001
  return array(select c.id from public.outreach_checks c
               where c.client_id = p_client_id and c.id = any (coalesce(p_check_ids, '{}'))
                 and exists (select 1 from private.outreach_facts_not_current(p_client_id, c.lead_id, c.structure))
               order by c.id);
end;
$$;
revoke execute on function public.outreach_checks_stale(bigint, bigint[]) from public, anon;
grant execute on function public.outreach_checks_stale(bigint, bigint[]) to authenticated;

-- Q1: the Approvals page leaves prospecting emails to To review
create or replace function public.approvals_waiting(p_client_id bigint default null)
returns table (enrollment_id bigint, client_id bigint, workflow_id bigint, node_id text, contact_id bigint, subject_type text, subject_id bigint,
               reviews jsonb, drafts jsonb, since timestamptz, timeout_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select e.id, e.client_id, e.workflow_id, e.node_id, e.contact_id, e.subject_type, e.subject_id,
         n.node -> 'reviews',
         coalesce((select jsonb_object_agg(k, e.vars -> ('draft_' || k))
                   from jsonb_array_elements_text(n.node -> 'reviews') k
                   where jsonb_typeof(e.vars -> ('draft_' || k)) = 'string'), '{}'),
         (e.wait ->> 'since')::timestamptz, (e.wait ->> 'timeout_at')::timestamptz
  from public.enrollments e
  cross join lateral (select private.approval_node(e.version_id, e.node_id) as node) n
  where e.client_id = any (array(select private.accessible_client_ids()))
    and (p_client_id is null or e.client_id = p_client_id)
    and e.wait ->> 'event' = 'approval.decided'
    and private.approval_waiting(e, e.node_id)
    and n.node is not null
    and private.approval_decider(e.client_id, n.node)
    -- R6b-4 fix round 1 (EN467, Q1): a prospecting email is approved in To review only, where both checks show (one draft, one queue)
    and not exists (select 1 from public.workflow_versions ver
                    cross join lateral jsonb_path_query(ver.definition, '$.** ? (@.kind == "ai_draft" && @.params.mode == "outreach").params.name') nm
                    cross join lateral jsonb_array_elements_text(n.node -> 'reviews') k
                    where ver.id = e.version_id and k in (nm #>> '{}', (nm #>> '{}') || '_subject'))
  order by e.id;
$$;
revoke execute on function public.approvals_waiting(bigint) from public, anon;
grant execute on function public.approvals_waiting(bigint) to authenticated;

-- B1: To review's queue, filtered before its limit. A first email waits when a check flagged it or a person edited it, and its lead is Ready
-- or kept; a follow-up waits when its run waits at the approval that reviews it (private.approval_waiting) and it is its step's newest visit.
-- Answers {total, followups, ids}: every waiting draft counted, the oldest `p_limit` ids (0: the counts only).
create function public.outreach_review_queue(p_client_id bigint, p_limit int default 200) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v jsonb;
begin
  perform private.require_client_access(p_client_id); -- 42501
  perform private.require_own_account(p_client_id); -- OB001
  with q as (
    select c.id, c.created_at, c.enrollment_id is not null as followup
    from public.outreach_checks c
    where c.client_id = p_client_id and c.kind = 'draft' and c.superseded_by is null and c.approved_at is null and c.sent_by is null
      and ((c.step = 1 and (c.passed is not true or c.edited_by is not null)
            and exists (select 1 from public.outbound_leads l where l.client_id = c.client_id and l.id = c.lead_id and l.state in ('ready', 'kept')))
        or (c.enrollment_id is not null
            and exists (select 1 from public.enrollments e
                        join public.workflow_versions ver on ver.id = e.version_id
                        where e.client_id = c.client_id and e.id = c.enrollment_id and private.approval_waiting(e, e.node_id)
                          and (private.approval_node(e.version_id, e.node_id) -> 'reviews')
                              ? (jsonb_path_query_first(ver.definition, '$.** ? (@.id == $id && @.kind == "ai_draft" && @.params.mode == "outreach")',
                                                        jsonb_build_object('id', c.node_id)) #>> '{params,name}'))
            and not exists (select 1 from public.outreach_checks x
                            where x.client_id = c.client_id and x.enrollment_id = c.enrollment_id and x.node_id = c.node_id and x.visit_no > c.visit_no)))
  )
  select jsonb_build_object(
           'total', count(*),
           'followups', count(*) filter (where q.followup),
           'ids', coalesce((select jsonb_agg(t.id order by t.created_at, t.id)
                            from (select q2.id, q2.created_at from q q2 order by q2.created_at, q2.id limit greatest(coalesce(p_limit, 200), 0)) t), '[]'))
    into v
  from q;
  return v;
end;
$$;
revoke execute on function public.outreach_review_queue(bigint, int) from public, anon;
grant execute on function public.outreach_review_queue(bigint, int) to authenticated;

-- B2: whether a client's win-back of a template still runs (switched on, not in Deleted, its job not cancelled, a run active or paused or an
-- event not matched yet): the newest such start, its count and the day it started. The one test, for winback_start and the screen.
create function private.winback_running(p_client_id bigint, p_template_key text)
returns table (workflow_id bigint, total int, started_at timestamptz)
language sql stable set search_path = ''
as $$
  select s.workflow_id, j.total, s.created_at
  from private.winback_starts s
  join public.workflows w on w.client_id = s.client_id and w.id = s.workflow_id
  join public.enrollment_jobs j on j.client_id = s.client_id and j.id = s.job_id
  where s.client_id = p_client_id and s.template_key = p_template_key and w.enabled and w.deleted_at is null and j.cancelled_at is null
    and (exists (select 1 from public.enrollments e where e.client_id = s.client_id and e.workflow_id = s.workflow_id and e.status in ('active', 'paused'))
         or exists (select 1 from private.automation_events a
                    where a.client_id = s.client_id and a.source = 'job:' || s.job_id and a.processed_at is null and a.error_code is null))
  order by s.created_at desc
  limit 1;
$$;
revoke execute on function private.winback_running(bigint, text) from public, anon, authenticated, service_role;

-- The Win-back screen's read: the running "Win-back, 2 emails" start, {workflow_id, enrolled, started_at}, or null (members, the campaigns module)
create function public.winback_running(p_client_id bigint) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id); -- 42501
  perform private.require_module(p_client_id, 'campaigns'); -- PL001
  return (select jsonb_build_object('workflow_id', r.workflow_id, 'enrolled', r.total, 'started_at', r.started_at)
          from private.winback_running(p_client_id, 'winback_2') r);
end;
$$;
revoke execute on function public.winback_running(bigint) from public, anon;
grant execute on function public.winback_running(bigint) to authenticated;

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
  v_started timestamptz;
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
  -- fix round 1 (EN467, B2): the one test of a running start (private.winback_running), answered with the day it started
  select r.workflow_id, r.total, r.started_at into v_workflow, v_total, v_started from private.winback_running(p_client_id, p_template_key) r;
  if v_workflow is not null then
    return jsonb_build_object('workflow_id', v_workflow, 'enrolled', v_total, 'running', true, 'started_at', v_started);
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
