-- Task DS-2 (demo-sprint-spec.md §2 D-a to D-h, §3, §4.3, §4.4, §9 DS-2; EN808, EN809): the demo line's data. Only adds (rx spec §15.8).
--  * public.demo_prospects: one row per prospect, each with its own client "{Business} (Demo)" (D-a, D-d): the business's name, phone,
--    website, trade (src/lib/demo/trades.ts's six), area, the fee code says (cents and diagnostic or trip, both or neither), up to 20 urgent
--    phrases of 1 to 60 characters, the on-call number, the zone, live, who made it. One live per agency (a partial unique index). Agency
--    owners read their agency's rows, clients in Deleted left out (accessible_client_ids); only definers write them.
--  * receptionist_sessions.brain: a typed chat's brain state between lines (D-f), an object of at most 60,000 characters. No member grant
--    (members keep their column list); the service role reads it with the table.
--  * public.demo_prospect_save and public.demo_prospect_live (people's: require_client_access first, so MFA and a live session, and a client
--    in Deleted reads as not found; then owners of the client's agency only, DM001). Save writes the row, on a client marked as Trifecta's
--    own and never in the demo workspace (22023); with a calendar (Save, D-e 2) it also upserts receptionist_settings (draft, the trade's
--    template or generic, that one calendar, the contact's names, the owner on call and taking messages) and makes the row the agency's
--    live one. Live makes a client's row the live one (DM002 when it has none). Both under one lock per agency.
--  * public.demo_chat_begin (service role): a typed chat's contact, call and session (D-f). Only on a client with a prospect row outside the
--    demo workspace (DM002); nothing for a client in Deleted (EN100). The contact as receptionist_book makes one (import_contacts under its
--    own per-client lock: source "Typed demo", a lead, no "Contact created" run), with the typed first name or "Demo caller" and the first
--    number +1 610 555-0100 to 0199 no contact of the client holds (DM004 once all 100 are taken), and no email (D-g). The call by
--    call_record, answered in its first write, so no call.missed and no missed-call consent; provider demo, handled by the receptionist,
--    its contact new. The session live, at generation 1 with its key spent and the notice sent, the caller unverified, so the live tools'
--    definers (private.receptionist_live, receptionist_writer, receptionist_gap_add) take it unchanged.
--  * public.receptionist_text_save (service role): a line's masked turns and the brain state, for this client's live session at its
--    generation, not ended (private.receptionist_live: RC023, RC001).
--  * public.receptionist_session_end (service role; RXa-5 re-creates it with minutes, engine_emit and the sweep): once. An ended session, or a
--    client in Deleted, answers null; else at the session's generation (RC023). The end time, seconds, outcome, next, handover reason,
--    life_safety, the final masked turns, the actions (kept when none are given), the AI cost; the brain state dropped; the call's outcome
--    and length; one call_transcripts row (origin receptionist, done, no source_ref) of "Caller: …" and "Receptionist: …" lines, at most
--    60,000 characters, on conflict nothing. Answers the call's id for summarizeCall.
--  * public.receptionist_message_take (service role; RXa-4 adds the alerts): one a session (DM003): a task "Call back {name}: left a message
--    with the receptionist" on the call's contact for message_to while they reach the client, else the agency's first owner; the message
--    (whitespace made single spaces, masked, at most 300 characters) as a note on the contact naming the call (tasks have no body); the
--    action on the session. Answers the task's id.
--  * private.receptionist_turns: a turns list checked ({who: caller or receptionist, text}, else 22023), each text on one line and masked.
-- search_path '' everywhere; explicit grants; no overloads.

-- ---------------------------------------------------------------- prospects

create table public.demo_prospects (
  id bigint generated always as identity primary key,
  agency_id bigint not null references public.agencies (id) on delete cascade,
  client_id bigint not null unique references public.clients (id) on delete cascade,
  business_name text not null check (char_length(business_name) between 1 and 120 and business_name = btrim(business_name)),
  business_phone text check (business_phone ~ '^\+[1-9][0-9]{1,14}$'),
  website text check (char_length(website) <= 2000 and website ~ '^https?://[^[:space:][:cntrl:]]+$'),
  trade text not null check (trade in ('hvac', 'plumbing', 'roofing', 'electrical', 'garage_door', 'other')),
  area text check (char_length(area) between 1 and 160 and area !~ '[[:cntrl:]]'),
  fee_cents int check (fee_cents between 0 and 100000),
  fee_label text check (fee_label in ('diagnostic', 'trip')),
  -- each phrase 1 to 60 characters with no control character (so a line feed between them parts them exactly)
  urgent_words text[] not null default '{}'
    check (array_position(urgent_words, null) is null and cardinality(urgent_words) <= 20
           and array_to_string(urgent_words, E'\n') ~ '^([^[:cntrl:]]{1,60}(\n[^[:cntrl:]]{1,60})*)?$'),
  on_call_phone text check (on_call_phone ~ '^\+[1-9][0-9]{1,14}$'),
  timezone text not null default 'America/New_York' check (char_length(timezone) between 1 and 64),
  live boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint demo_prospects_fee check ((fee_cents is null) = (fee_label is null))
);
create unique index demo_prospects_one_live on public.demo_prospects (agency_id) where live;
create index demo_prospects_agency_id_idx on public.demo_prospects (agency_id);
create trigger set_updated_at before update on public.demo_prospects for each row execute function private.set_updated_at();

alter table public.demo_prospects enable row level security;
revoke all on public.demo_prospects from anon, authenticated, service_role;
grant select on public.demo_prospects to authenticated, service_role; -- only definers write it
create policy demo_prospects_select on public.demo_prospects for select to authenticated
  using (agency_id = any (array(select private.agency_ids_with_role(array['owner']))) and client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- a typed chat's brain state

alter table public.receptionist_sessions
  add column brain jsonb check (brain is null or (jsonb_typeof(brain) = 'object' and char_length(brain::text) <= 60000));
comment on column public.receptionist_sessions.brain is
  'Task DS-2: a typed chat''s brain state between lines (receptionist_text_save); dropped at the end. No member grant.';

-- ---------------------------------------------------------------- the owner's form (DS-4)

create function public.demo_prospect_save(p_client_id bigint, p_business_name text, p_business_phone text, p_website text, p_trade text,
                                          p_area text, p_fee_cents int, p_fee_label text, p_urgent_words text[], p_on_call_phone text,
                                          p_timezone text, p_calendar_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_agency_id bigint;
  v_id bigint;
begin
  perform private.require_client_access(p_client_id);
  select c.agency_id into v_agency_id from public.clients c where c.id = p_client_id;
  if v_agency_id not in (select private.agency_ids_with_role(array['owner'])) then
    raise exception 'Only an agency owner can set up the demo line.' using errcode = 'DM001';
  end if;
  -- D-a: in the agency's own account, on a client marked as Trifecta's own (never billed), never the demo workspace
  if exists (select 1 from public.agencies a where a.id = v_agency_id and a.is_demo)
     or not coalesce((select p.internal from public.client_plans p where p.client_id = p_client_id), false) then
    raise exception 'a demo prospect needs a client marked as Trifecta''s own, outside the demo workspace' using errcode = '22023';
  end if;
  if p_timezone is null or not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = p_timezone) then
    raise exception 'not a time zone' using errcode = '22023';
  end if;
  if p_calendar_id is not null
     and not exists (select 1 from public.calendars k where k.id = p_calendar_id and k.client_id = p_client_id and k.active
                     and k.type in ('personal', 'round_robin', 'service_menu')) then
    raise exception 'calendar not found' using errcode = 'P0002';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('demo_prospects:' || v_agency_id, 0));
  insert into public.demo_prospects as d (agency_id, client_id, business_name, business_phone, website, trade, area, fee_cents, fee_label,
                                          urgent_words, on_call_phone, timezone, created_by)
  values (v_agency_id, p_client_id, btrim(p_business_name), nullif(btrim(p_business_phone), ''), nullif(btrim(p_website), ''), p_trade,
          nullif(btrim(p_area), ''), p_fee_cents, p_fee_label,
          array(select btrim(w) from unnest(coalesce(p_urgent_words, '{}')) with ordinality u (w, n) where btrim(w) <> '' order by n),
          nullif(btrim(p_on_call_phone), ''), p_timezone, v_user)
  on conflict (client_id) do update set
    business_name = excluded.business_name, business_phone = excluded.business_phone, website = excluded.website, trade = excluded.trade,
    area = excluded.area, fee_cents = excluded.fee_cents, fee_label = excluded.fee_label, urgent_words = excluded.urgent_words,
    on_call_phone = excluded.on_call_phone, timezone = excluded.timezone
  returning d.id into v_id;

  if p_calendar_id is not null then
    -- D-e 2: the receptionist's settings for the typed chat; go-live (RXc-3) stays the only way to status live
    insert into public.receptionist_settings as r (client_id, template_key, allowed_calendars, allowed_fields, on_call, message_to)
    values (p_client_id, case when p_trade in ('hvac', 'plumbing', 'roofing') then p_trade else 'generic' end, array[p_calendar_id],
            array['contact.first_name', 'contact.last_name'], array[v_user], v_user)
    on conflict (client_id) do update set
      template_key = excluded.template_key, allowed_calendars = excluded.allowed_calendars, allowed_fields = excluded.allowed_fields,
      on_call = excluded.on_call, message_to = excluded.message_to;
    update public.demo_prospects d set live = false where d.agency_id = v_agency_id and d.live and d.id <> v_id;
    update public.demo_prospects d set live = true where d.id = v_id and not d.live;
  end if;
  return v_id;
end;
$$;
revoke execute on function public.demo_prospect_save(bigint, text, text, text, text, text, int, text, text[], text, text, bigint) from public, anon, service_role;
grant execute on function public.demo_prospect_save(bigint, text, text, text, text, text, int, text, text[], text, text, bigint) to authenticated;

-- Make live (D-e 4): this client's prospect becomes the agency's one live prospect. Answers its id.
create function public.demo_prospect_live(p_client_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency_id bigint;
  v_id bigint;
begin
  perform private.require_client_access(p_client_id);
  select c.agency_id into v_agency_id from public.clients c where c.id = p_client_id;
  if v_agency_id not in (select private.agency_ids_with_role(array['owner'])) then
    raise exception 'Only an agency owner can set up the demo line.' using errcode = 'DM001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('demo_prospects:' || v_agency_id, 0));
  select d.id into v_id from public.demo_prospects d where d.client_id = p_client_id and d.agency_id = v_agency_id;
  if v_id is null then
    raise exception 'This client has no demo line.' using errcode = 'DM002';
  end if;
  update public.demo_prospects d set live = false where d.agency_id = v_agency_id and d.live and d.id <> v_id;
  update public.demo_prospects d set live = true where d.id = v_id and not d.live;
  return v_id;
end;
$$;
revoke execute on function public.demo_prospect_live(bigint) from public, anon, service_role;
grant execute on function public.demo_prospect_live(bigint) to authenticated;

-- ---------------------------------------------------------------- turns

-- A turns list as the brain keeps it ({who, text}), each text on one line (whitespace and control characters made single spaces) and
-- masked (a card or Social Security number removed), whatever the app masked first.
create function private.receptionist_turns(p_turns jsonb) returns jsonb
language plpgsql immutable set search_path = ''
as $$
begin
  if jsonb_typeof(p_turns) is distinct from 'array'
     or exists (select 1 from jsonb_array_elements(p_turns) t
                where jsonb_typeof(t) <> 'object' or coalesce(t ->> 'who' not in ('caller', 'receptionist'), true)
                   or jsonb_typeof(t -> 'text') is distinct from 'string') then
    raise exception 'turns are a list of {who, text}' using errcode = '22023';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('who', t ->> 'who',
                                                       'text', private.mask_sensitive(btrim(regexp_replace(t ->> 'text', '[[:space:][:cntrl:]]+', ' ', 'g'))))
                                    order by n)
                   from jsonb_array_elements(p_turns) with ordinality x (t, n)), '[]'::jsonb);
end;
$$;
revoke execute on function private.receptionist_turns(jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the typed chat (DS-3's driver)

-- Begin (D-f): the contact, the answered call and the live session. Answers {session, gen, call, contact}, or null for a client in Deleted.
create function public.demo_chat_begin(p_client_id bigint, p_first_name text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_client public.clients;
  v_name text := coalesce(nullif(btrim(p_first_name), ''), 'Demo caller');
  v_phone text;
  v_bulk text;
  v_contact bigint;
  v_call bigint;
  v_session uuid;
begin
  if p_client_id is null or v_name !~ '^[[:alpha:]]([[:alpha:]''’ -]{0,48}[[:alpha:]])?$' then
    raise exception 'a client, and a first name of letters (at most 50) or none' using errcode = '22023';
  end if;
  select * into v_client from public.clients c where c.id = p_client_id;
  if v_client.deleted_at is not null then
    return null; -- EN100: nothing is written for a client in Deleted
  end if;
  if not exists (select 1 from public.demo_prospects d join public.agencies a on a.id = d.agency_id
                 where d.client_id = p_client_id and d.agency_id = v_client.agency_id and not a.is_demo) then
    raise exception 'This client has no demo line.' using errcode = 'DM002';
  end if;

  -- D-g: only a fictional number, the first one free, under import_contacts' own per-client lock (taken before the match, as
  -- receptionist_book does), so two chats never share one
  perform pg_advisory_xact_lock(hashtextextended('import_contacts:' || p_client_id, 0));
  select n.phone into v_phone
  from (select '+1610555' || lpad(i::text, 4, '0') as phone, i from generate_series(100, 199) i) n
  where not exists (select 1 from public.contacts k where k.client_id = p_client_id and k.phone = n.phone)
  order by n.i limit 1;
  if v_phone is null then
    raise exception 'This demo has used its 100 chats. Start a new prospect for more.' using errcode = 'DM004';
  end if;
  v_bulk := current_setting('engine.bulk', true);
  select i.contact_id into v_contact
  from public.import_contacts(p_client_id, jsonb_build_array(jsonb_build_object('first_name', v_name, 'phone', v_phone, 'source', 'Typed demo', 'lead', true)), true) i;
  -- the import turns engine.bulk on for the rest of the transaction; the chat's own events must still fire
  perform set_config('engine.bulk', coalesce(v_bulk, ''), true);

  -- answered in its first write: a call never unanswered is no missed call and gives no consent (call_record)
  v_call := public.call_record(p_client_id, jsonb_build_object('provider', 'demo', 'provider_call_id', gen_random_uuid()::text, 'direction', 'in',
                                                             'contact_id', v_contact, 'answered', true, 'contact_new', true, 'started_at', now()));
  update public.calls c set handled_by = 'receptionist' where c.id = v_call and c.client_id = p_client_id;
  insert into public.receptionist_sessions (client_id, call_id, contact_id, kind, caller_sha256, caller_verified, key_sha256, key_used_at,
                                            notice_sent_at, socket_gen)
  values (p_client_id, v_call, v_contact, 'live', private.phone_hash(v_phone), false, sha256(extensions.gen_random_bytes(32)), now(), now(), 1)
  returning id into v_session;
  return jsonb_build_object('session', v_session, 'gen', 1, 'call', v_call, 'contact', v_contact);
end;
$$;
revoke execute on function public.demo_chat_begin(bigint, text) from public, anon, authenticated;
grant execute on function public.demo_chat_begin(bigint, text) to service_role;

-- Each line: the masked turns so far and the brain state.
create function public.receptionist_text_save(p_client_id bigint, p_session uuid, p_gen int, p_turns jsonb, p_brain jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_client_id is null or p_session is null or p_gen is null then
    raise exception 'a client, a session and its generation' using errcode = '22023';
  end if;
  perform private.receptionist_live(p_client_id, p_session, p_gen);
  update public.receptionist_sessions s set turns = private.receptionist_turns(p_turns), brain = p_brain
  where s.id = p_session and s.client_id = p_client_id;
end;
$$;
revoke execute on function public.receptionist_text_save(bigint, uuid, int, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.receptionist_text_save(bigint, uuid, int, jsonb, jsonb) to service_role;

-- The end (§4.3): p_end holds outcome (RECEPTIONIST_OUTCOMES; answered when missing), next, handover_reason, life_safety, turns, actions and
-- ai_cost_microcents. Answers the call's id, or null when nothing was written (ended already, or a client in Deleted).
create function public.receptionist_session_end(p_client_id bigint, p_session uuid, p_gen int, p_end jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  s public.receptionist_sessions;
  v_turns jsonb;
  v_seconds int;
  v_outcome text := coalesce(p_end ->> 'outcome', 'answered');
begin
  if p_client_id is null or p_session is null or p_gen is null or jsonb_typeof(p_end) is distinct from 'object' then
    raise exception 'a client, a session and its generation, and the end' using errcode = '22023';
  end if;
  if exists (select 1 from public.clients x where x.id = p_client_id and x.deleted_at is not null) then
    return null; -- EN100
  end if;
  select * into s from public.receptionist_sessions x where x.id = p_session and x.client_id = p_client_id for update;
  if s.ended_at is not null then
    return null; -- once: the End button, the brain's end and a resumed tab may all ask
  end if;
  s := private.receptionist_live(p_client_id, p_session, p_gen);
  v_turns := private.receptionist_turns(coalesce(nullif(p_end -> 'turns', 'null'::jsonb), s.turns));
  v_seconds := greatest(0, floor(extract(epoch from now() - s.started_at)))::int;

  update public.receptionist_sessions x set
    ended_at = now(), seconds = v_seconds, outcome = v_outcome, next = nullif(p_end -> 'next', 'null'::jsonb),
    handover_reason = p_end ->> 'handover_reason', life_safety = coalesce((p_end ->> 'life_safety')::boolean, false), turns = v_turns,
    actions = coalesce(nullif(p_end -> 'actions', 'null'::jsonb), x.actions),
    ai_cost_microcents = coalesce((p_end ->> 'ai_cost_microcents')::bigint, 0), brain = null
  where x.id = s.id;
  update public.calls c set outcome = v_outcome, duration_seconds = v_seconds where c.id = s.call_id and c.client_id = p_client_id;
  insert into public.call_transcripts (call_id, client_id, origin, status, source_ref, body)
  select s.call_id, p_client_id, 'receptionist', 'done', null,
         left(coalesce(string_agg(case t ->> 'who' when 'caller' then 'Caller: ' else 'Receptionist: ' end || (t ->> 'text'), E'\n' order by n), ''), 60000)
  from jsonb_array_elements(v_turns) with ordinality x (t, n)
  on conflict (call_id) do nothing;
  return s.call_id;
end;
$$;
revoke execute on function public.receptionist_session_end(bigint, uuid, int, jsonb) from public, anon, authenticated;
grant execute on function public.receptionist_session_end(bigint, uuid, int, jsonb) to service_role;

-- A message (§4.4): the take_message tool's live executor (DS-3). p_value is what code carried (the address, or a call back's own words).
create function public.receptionist_message_take(p_client_id bigint, p_session uuid, p_gen int, p_value text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  s public.receptionist_sessions;
  v_to uuid;
  v_name text;
  v_value text := nullif(btrim(left(btrim(private.mask_sensitive(regexp_replace(coalesce(p_value, ''), '[[:space:][:cntrl:]]+', ' ', 'g'))), 300)), '');
  v_task bigint;
begin
  if p_client_id is null or p_session is null or p_gen is null then
    raise exception 'a client, a session and its generation' using errcode = '22023';
  end if;
  s := private.receptionist_live(p_client_id, p_session, p_gen);
  -- message_to while they still reach the client, else the agency's first owner (as receptionist_gap_add picks one)
  select r.message_to into v_to from public.receptionist_settings r
  where r.client_id = p_client_id and p_client_id in (select private.client_ids_of(r.message_to));
  if v_to is null then
    select m.user_id into v_to from public.clients c join public.agency_members m on m.agency_id = c.agency_id and m.role = 'owner'
    where c.id = p_client_id order by m.created_at, m.id limit 1;
  end if;
  select k.first_name into v_name from public.contacts k where k.id = s.contact_id and k.client_id = p_client_id;
  insert into public.tasks (client_id, contact_id, title, assignee_user_id, engine_key)
  values (p_client_id, s.contact_id, format('Call back %s: left a message with the receptionist', coalesce(nullif(btrim(v_name), ''), 'the caller')),
          v_to, 'receptionist_message:' || p_session)
  on conflict (client_id, engine_key) do nothing
  returning id into v_task;
  if v_task is null then
    raise exception 'This call already took a message.' using errcode = 'DM003';
  end if;
  if v_value is not null and s.contact_id is not null then
    perform private.receptionist_note(p_client_id, s.contact_id, s.call_id, 'Message for the team: ' || v_value);
  end if;
  -- shortcut: past the session's 15 actions the action is not listed (the task still is); RXa-4 records actions in one place
  update public.receptionist_sessions x
  set actions = x.actions || jsonb_build_array(jsonb_build_object('tool', 'take_message', 'ok', true, 'at', now(), 'ids', jsonb_build_object('task_id', v_task)))
  where x.id = s.id and jsonb_array_length(x.actions) < 15;
  return v_task;
end;
$$;
revoke execute on function public.receptionist_message_take(bigint, uuid, int, text) from public, anon, authenticated;
grant execute on function public.receptionist_message_take(bigint, uuid, int, text) to service_role;
