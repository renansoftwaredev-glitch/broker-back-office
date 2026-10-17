-- Task R4a-2 (Ruling EN257; docs/superpowers/specs/2026-10-16-conversations-design.md, "Composer" and "Data"): the Conversations composer.
--  * public.snippets: the client's saved replies (Settings, Saved replies; "/" in the composer). Members of the client read and write them
--    (owners, admins and staff alike); who made one is the database's (created_by, never a column a member writes). A pack may ship some
--    (packs/shared/snippets.json, the pack's `snippets`): apply_pack seeds them like the workflow templates, once per name.
--  * public.scheduled_messages: Send later. Members read them; every write goes through a definer that checks the caller reaches the
--    contact (scheduled_message_add) or the row (edit, cancel), and refuses another client's row with the same CV002 as an unknown id. An
--    edit or a cancel only while the row is still scheduled, and an edit only until a minute before it goes (CV004). The engine's tick drains
--    them (scheduled_messages_claim, then scheduled_message_done) through the same one-off send as the composer's Send.
--  * messages.client_number: the business's number a text came in on or went out from, so the composer starts from the number this contact
--    last texted with. Set by the inbound route (Twilio's To) and by a send with a chosen number; null otherwise. Its check is NOT VALID, so
--    adding it reads no existing row.
--  * public.apply_pack re-created from its newest body (20261011091914_pack_template_needs.sql) with one addition: the pack's snippets.
--    Grants restated.

-- ---------------------------------------------------------------- messages.client_number

alter table public.messages add column client_number text;
alter table public.messages add constraint messages_client_number_check check (client_number ~ '^\+[1-9][0-9]{1,14}$') not valid;

-- ---------------------------------------------------------------- snippets

create table public.snippets (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  folder text check (folder is null or char_length(btrim(folder)) between 1 and 60),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  body text not null check (char_length(btrim(body)) between 1 and 5000),
  channel text not null default 'any' check (channel in ('sms', 'email', 'any')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, name)
);
create trigger set_updated_at before update on public.snippets for each row execute function private.set_updated_at();
alter table public.snippets enable row level security;

revoke all on public.snippets from anon, authenticated, service_role;
grant select, delete on public.snippets to authenticated;
grant insert (client_id, folder, name, body, channel), update (folder, name, body, channel) on public.snippets to authenticated;
grant select, insert, update, delete on public.snippets to service_role;

create policy snippets_select on public.snippets for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy snippets_insert on public.snippets for insert to authenticated
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy snippets_update on public.snippets for update to authenticated
  using (client_id = any (array(select private.accessible_client_ids())))
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy snippets_delete on public.snippets for delete to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- scheduled_messages

create table public.scheduled_messages (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  conversation_id bigint not null references public.conversations (id) on delete cascade,
  contact_id bigint not null,
  channel text not null check (channel in ('sms', 'email')),
  -- a text's chosen number (one of the client's phone_numbers); an email always goes from the connected address
  from_number text check (from_number is null or (from_number ~ '^\+[1-9][0-9]{1,14}$' and channel = 'sms')),
  subject text not null default '' check (char_length(subject) <= 200),
  body text not null check (char_length(btrim(body)) between 1 and 5000),
  cc text[] not null default '{}' check (cardinality(cc) <= 10),
  bcc text[] not null default '{}' check (cardinality(bcc) <= 10),
  send_at timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled', 'sending', 'sent', 'failed', 'cancelled')),
  -- why it failed, was cancelled by a STOP or Do not disturb, or was moved (QUIET_HOURS, or the gate's hold while still scheduled)
  error_code text check (error_code ~ '^[A-Z0-9_]{1,64}$'),
  -- the one-off send's request id: a claim after a lost outcome finds the message message_begin already made, never a second send
  request_id uuid not null default gen_random_uuid() unique,
  locked_until timestamptz,
  attempts int not null default 0 check (attempts >= 0),
  created_by uuid not null,
  sent_message_id bigint references public.messages (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (channel = 'email' or (cardinality(cc) = 0 and cardinality(bcc) = 0 and subject = '')),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete cascade
);
create index scheduled_messages_due_idx on public.scheduled_messages (send_at) where status in ('scheduled', 'sending');
create index scheduled_messages_conversation_idx on public.scheduled_messages (conversation_id);
create index scheduled_messages_contact_idx on public.scheduled_messages (client_id, contact_id);
create index scheduled_messages_sent_message_idx on public.scheduled_messages (sent_message_id) where sent_message_id is not null;
create trigger set_updated_at before update on public.scheduled_messages for each row execute function private.set_updated_at();
alter table public.scheduled_messages enable row level security;

revoke all on public.scheduled_messages from anon, authenticated, service_role;
grant select on public.scheduled_messages to authenticated;
grant select, insert, update, delete on public.scheduled_messages to service_role;

create policy scheduled_messages_select on public.scheduled_messages for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- What a member may schedule, the same for a new row and an edit: the words, the copies, the number and the time. Raises 22023 for a
-- value the composer never sends, CV005 for a number that is not the client's, CV003 for a time that is not in the next year.
create function private.scheduled_message_check(p_client_id bigint, p_channel text, p_from_number text, p_subject text, p_body text,
                                                p_cc text[], p_bcc text[], p_send_at timestamptz) returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_channel is null or p_channel not in ('sms', 'email') or p_body is null or char_length(btrim(p_body)) not between 1 and 5000
     or char_length(coalesce(p_subject, '')) > 200 or (p_channel = 'email' and btrim(coalesce(p_subject, '')) = '')
     or cardinality(coalesce(p_cc, '{}')) > 10 or cardinality(coalesce(p_bcc, '{}')) > 10
     or (p_channel = 'sms' and (cardinality(coalesce(p_cc, '{}')) > 0 or cardinality(coalesce(p_bcc, '{}')) > 0 or coalesce(p_subject, '') <> ''))
     or (p_channel = 'email' and p_from_number is not null)
     or exists (select 1 from unnest(coalesce(p_cc, '{}') || coalesce(p_bcc, '{}')) a (address)
                where a.address is null or a.address !~ '^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$' or char_length(a.address) > 254) then
    raise exception 'not a message the composer sends' using errcode = '22023';
  end if;
  if p_from_number is not null and not exists (select 1 from public.phone_numbers n where n.client_id = p_client_id and n.e164 = p_from_number) then
    raise exception 'not one of the client''s numbers' using errcode = 'CV005';
  end if;
  if p_send_at is null or p_send_at <= now() or p_send_at > now() + interval '1 year' then
    raise exception 'send_at is not in the next year' using errcode = 'CV003';
  end if;
end;
$$;

-- The next time a text to this contact may go when p_at is in their quiet hours (private.quiet_until, the gate's own), else null. A contact
-- whose zone the gate needs first is left to the gate (ZONE_NEEDED at send time).
create function private.scheduled_quiet_until(p_client_id bigint, p_contact_id bigint, p_at timestamptz) returns timestamptz
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_s public.messaging_settings;
  v_zone text;
  v_phone text;
begin
  select * into v_s from public.messaging_settings m where m.client_id = p_client_id;
  select k.timezone, k.phone into v_zone, v_phone from public.contacts k where k.id = p_contact_id and k.client_id = p_client_id;
  if v_s.client_id is null then
    return null;
  end if;
  return private.quiet_until(v_zone, v_phone, p_at, v_s);
exception
  when sqlstate 'ZN001' then
    return null;
end;
$$;
revoke execute on function private.scheduled_message_check(bigint, text, text, text, text, text[], text[], timestamptz) from public, anon, authenticated, service_role;
revoke execute on function private.scheduled_quiet_until(bigint, bigint, timestamptz) from public, anon, authenticated, service_role;

-- Send later: one message to the contact at p_send_at, by the caller. {"id": <new row>}, or {"quiet_until": <next allowed time>} when a
-- text's time is in the contact's quiet hours (nothing is stored: the composer says so and offers that time). A contact the caller does not
-- reach, or one with no conversation, is CV001.
create function public.scheduled_message_add(p_contact_id bigint, p_channel text, p_from_number text, p_subject text, p_body text,
                                             p_cc text[], p_bcc text[], p_send_at timestamptz) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_conversation public.conversations;
  v_until timestamptz;
  v_id bigint;
begin
  select c.* into v_conversation from public.conversations c
  where c.contact_id = p_contact_id and c.client_id = any (array(select private.accessible_client_ids()));
  if v_conversation.id is null or auth.uid() is null then
    raise exception 'conversation not found' using errcode = 'CV001';
  end if;
  perform private.scheduled_message_check(v_conversation.client_id, p_channel, p_from_number, p_subject, p_body, p_cc, p_bcc, p_send_at);
  if p_channel = 'sms' then
    v_until := private.scheduled_quiet_until(v_conversation.client_id, p_contact_id, p_send_at);
    if v_until is not null then
      return jsonb_build_object('quiet_until', v_until);
    end if;
  end if;
  insert into public.scheduled_messages (client_id, conversation_id, contact_id, channel, from_number, subject, body, cc, bcc, send_at, created_by)
  values (v_conversation.client_id, v_conversation.id, p_contact_id, p_channel, p_from_number, coalesce(p_subject, ''), p_body,
          coalesce(p_cc, '{}'), coalesce(p_bcc, '{}'), p_send_at, auth.uid())
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end;
$$;

-- The row, locked, when the caller reaches its client; anything else is CV002, the same for an id that does not exist. CV004 when it is no
-- longer scheduled, or (p_edit) goes within a minute.
create function private.scheduled_message_mine(p_id bigint, p_edit boolean) returns public.scheduled_messages
language plpgsql security definer set search_path = ''
as $$
declare
  r public.scheduled_messages;
begin
  select s.* into r from public.scheduled_messages s
  where s.id = p_id and s.client_id = any (array(select private.accessible_client_ids()))
  for update;
  if r.id is null then
    raise exception 'scheduled message not found' using errcode = 'CV002';
  end if;
  if r.status <> 'scheduled' or (p_edit and r.send_at < now() + interval '1 minute') then
    raise exception 'scheduled message can no longer change' using errcode = 'CV004';
  end if;
  return r;
end;
$$;
revoke execute on function private.scheduled_message_mine(bigint, boolean) from public, anon, authenticated, service_role;

-- Edit: the words, the copies and the time (the channel and the number stay). The same answer as add: {"id"} or {"quiet_until"}.
create function public.scheduled_message_edit(p_id bigint, p_subject text, p_body text, p_cc text[], p_bcc text[], p_send_at timestamptz)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r public.scheduled_messages := private.scheduled_message_mine(p_id, true);
  v_until timestamptz;
begin
  perform private.scheduled_message_check(r.client_id, r.channel, r.from_number, p_subject, p_body, p_cc, p_bcc, p_send_at);
  if r.channel = 'sms' then
    v_until := private.scheduled_quiet_until(r.client_id, r.contact_id, p_send_at);
    if v_until is not null then
      return jsonb_build_object('quiet_until', v_until);
    end if;
  end if;
  update public.scheduled_messages s
  set subject = coalesce(p_subject, ''), body = p_body, cc = coalesce(p_cc, '{}'), bcc = coalesce(p_bcc, '{}'), send_at = p_send_at, error_code = null
  where s.id = r.id;
  return jsonb_build_object('id', r.id);
end;
$$;

create function public.scheduled_message_cancel(p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r public.scheduled_messages := private.scheduled_message_mine(p_id, false);
begin
  update public.scheduled_messages s set status = 'cancelled', error_code = null, locked_until = null where s.id = r.id;
end;
$$;

revoke execute on function public.scheduled_message_add(bigint, text, text, text, text, text[], text[], timestamptz),
  public.scheduled_message_edit(bigint, text, text, text[], text[], timestamptz), public.scheduled_message_cancel(bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.scheduled_message_add(bigint, text, text, text, text, text[], text[], timestamptz),
  public.scheduled_message_edit(bigint, text, text, text[], text[], timestamptz), public.scheduled_message_cancel(bigint)
  to authenticated;

-- ---------------------------------------------------------------- the drain (the engine's tick)

-- The due rows across clients, each taken once (for update skip locked: two ticks at once never take the same row), with a 2-minute lease.
-- Before a row is handed out: Do not disturb on its channel or a STOP for the contact's number cancels it (DND, OPTED_OUT); a text whose
-- time is now in the contact's quiet hours moves to the next allowed time (QUIET_HOURS) and stays scheduled. A row whose send stopped before
-- its outcome was recorded ('sending', lease run out) is taken again (message_begin answers the request already made), up to 5 tries [A],
-- then fails as SEND_UNKNOWN. Clients in the trash, or whose sending the owner paused, wait.
create function public.scheduled_messages_claim(p_limit int) returns setof public.scheduled_messages
language plpgsql security definer set search_path = ''
as $$
declare
  r public.scheduled_messages;
  v_phone text;
  v_dnd text;
  v_until timestamptz;
begin
  if p_limit is null or p_limit < 1 then
    raise exception 'p_limit must be 1 or more' using errcode = '22023';
  end if;
  for r in
    select s.* from public.scheduled_messages s
    where ((s.status = 'scheduled' and s.send_at <= now()) or (s.status = 'sending' and s.locked_until < now()))
      and not exists (select 1 from public.clients c where c.id = s.client_id and c.deleted_at is not null)
      and not exists (select 1 from public.messaging_settings m where m.client_id = s.client_id and m.paused_reason is not null)
    order by s.send_at, s.id
    limit p_limit
    for update of s skip locked
  loop
    if r.status = 'sending' and r.attempts >= 5 then
      update public.scheduled_messages s set status = 'failed', error_code = 'SEND_UNKNOWN', locked_until = null where s.id = r.id;
      continue;
    end if;
    if r.status = 'scheduled' then
      select k.phone into v_phone from public.contacts k where k.id = r.contact_id and k.client_id = r.client_id;
      v_dnd := (select d.source from public.contact_dnd d where d.client_id = r.client_id and d.contact_id = r.contact_id and d.channel = r.channel);
      -- a STOP (the number's suppression, or the switch it turned on) says the contact opted out; any other switch is Do not disturb
      if v_dnd in ('sms_stop', 'carrier_opt_out')
         or (r.channel = 'sms' and v_phone is not null
             and exists (select 1 from private.sms_suppressions x
                         where x.client_id = r.client_id and x.phone_sha256 = private.phone_hash(v_phone) and x.lifted_at is null)) then
        update public.scheduled_messages s set status = 'cancelled', error_code = 'OPTED_OUT' where s.id = r.id;
        continue;
      end if;
      if v_dnd is not null then
        update public.scheduled_messages s set status = 'cancelled', error_code = 'DND' where s.id = r.id;
        continue;
      end if;
      if r.channel = 'sms' then
        v_until := private.scheduled_quiet_until(r.client_id, r.contact_id, now());
        if v_until is not null then
          update public.scheduled_messages s set send_at = v_until, error_code = 'QUIET_HOURS' where s.id = r.id;
          continue;
        end if;
      end if;
    end if;
    update public.scheduled_messages s
    set status = 'sending', locked_until = now() + interval '120 seconds', attempts = s.attempts + 1
    where s.id = r.id
    returning s.* into r;
    return next r;
  end loop;
end;
$$;
revoke execute on function public.scheduled_messages_claim(int) from public, anon, authenticated, service_role;
grant execute on function public.scheduled_messages_claim(int) to service_role;

-- The outcome of one claimed row, under its lease (p_lock = the claimed locked_until; a stale lock changes nothing and answers false):
-- 'sent' (p_message_id: the message it became), 'failed' (with its code; p_message_id when a message was made), or 'scheduled' again for
-- p_until with the hold's code (the gate held it: quiet hours, a cap, a zone to set).
create function public.scheduled_message_done(p_client_id bigint, p_id bigint, p_lock timestamptz, p_status text, p_error_code text,
                                              p_message_id bigint, p_until timestamptz) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if p_status is null or p_status not in ('sent', 'failed', 'scheduled') or (p_status = 'scheduled' and p_until is null)
     or (p_status <> 'sent' and p_error_code is null) or p_error_code !~ '^[A-Z0-9_]{1,64}$' then
    raise exception 'p_status must be sent, failed (with a code) or scheduled (with p_until and a code)' using errcode = '22023';
  end if;
  update public.scheduled_messages s
  set status = p_status, error_code = p_error_code, locked_until = null,
      sent_message_id = coalesce(p_message_id, s.sent_message_id),
      send_at = case when p_status = 'scheduled' then p_until else s.send_at end,
      attempts = case when p_status = 'scheduled' then 0 else s.attempts end
  where s.client_id = p_client_id and s.id = p_id and s.status = 'sending' and s.locked_until = p_lock;
  return found;
end;
$$;
revoke execute on function public.scheduled_message_done(bigint, bigint, timestamptz, text, text, bigint, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.scheduled_message_done(bigint, bigint, timestamptz, text, text, bigint, timestamptz) to service_role;

-- ---------------------------------------------------------------- apply_pack: the pack's saved replies

create or replace function public.apply_pack(p_client_id bigint, p_pack_key text, p_pack_version int) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_def jsonb;
  v_pack_key text;
  v_tags text[];
  v_new_tags text[];
  v_next_pipeline int;
  v_pipelines int;
  v_stages int;
  v_fields int;
  v_segments int;
  v_key text;
  v_name text;
  v_definition jsonb;
  v_workflow_id bigint;
  v_updated_at timestamptz;
  v_email text;
  v_sms text;
  v_needs text[];
begin
  -- Lock the client row so two applies on one client run one after the other (tag_options is read-modify-write).
  -- Row-level security hides other agencies' clients, and clients the caller has no MFA access to, from this select.
  select pack_key, tag_options into v_pack_key, v_tags from public.clients where id = p_client_id for update;
  if not found then
    raise exception 'client not found';
  end if;

  select definition into v_def from public.packs where key = p_pack_key and version = p_pack_version;
  if not found then
    raise exception 'pack not found';
  end if;

  if v_pack_key is not null and v_pack_key <> p_pack_key then
    raise exception 'client already uses pack %', v_pack_key;
  end if;

  -- Each insert numbers only the rows it adds (the where not exists), after the list's current maximum.
  -- jsonb_array_elements is strict: a pack without that list yields no rows.
  select coalesce(max(position) + 1, 0) into v_next_pipeline from public.pipelines where client_id = p_client_id;

  insert into public.pipelines (client_id, key, name, position)
  select p_client_id, p.value ->> 'key', p.value ->> 'name',
         v_next_pipeline + (row_number() over (order by p.ordinality))::int - 1
  from jsonb_array_elements(v_def -> 'pipelines') with ordinality p (value, ordinality)
  where not exists (
    select 1 from public.pipelines e where e.client_id = p_client_id and e.key = p.value ->> 'key')
  on conflict (client_id, key) do nothing;
  get diagnostics v_pipelines = row_count;

  -- The checklist is copied like every other column: only for the stages this apply adds (ruling 19).
  insert into public.pipeline_stages (client_id, pipeline_id, key, name, position, kind, checklist)
  select p_client_id, pl.id, s.value ->> 'key', s.value ->> 'name',
         coalesce(m.next_position, 0) + (row_number() over (partition by pl.id order by s.ordinality))::int - 1,
         s.value ->> 'kind',
         v_def #> array['checklists', p.value ->> 'key', s.value ->> 'key']
  from jsonb_array_elements(v_def -> 'pipelines') p (value)
  cross join lateral jsonb_array_elements(p.value -> 'stages') with ordinality s (value, ordinality)
  join public.pipelines pl on pl.client_id = p_client_id and pl.key = p.value ->> 'key'
  left join lateral (
    select max(e.position) + 1 as next_position from public.pipeline_stages e where e.pipeline_id = pl.id) m on true
  where not exists (
    select 1 from public.pipeline_stages e where e.pipeline_id = pl.id and e.key = s.value ->> 'key')
  on conflict (pipeline_id, key) do nothing;
  get diagnostics v_stages = row_count;

  -- Workflow templates the client has none of yet, each published as version 1 and left switched off (engine Task 17). Its version's
  -- needs are the providers a publish would record (EN63): the template's needs (neededConnectors, filled by loadAllPacks) through
  -- connectionProviders' rule, with the client's sending settings (none yet: Google for email, Twilio for texts).
  select ms.email_provider, ms.sms_provider into v_email, v_sms from public.messaging_settings ms where ms.client_id = p_client_id;
  for v_key, v_name, v_definition, v_needs in
    select t.key, t.value ->> 'name', t.value -> 'definition',
           array(select distinct x.provider collate "C"
                 from (select case n.need
                                when 'email_provider' then case v_email when 'microsoft' then 'microsoft' when 'resend' then 'resend' else 'google' end
                                when 'sms_provider' then coalesce(v_sms, 'twilio')
                                -- not connections: core and webhooks; payments, calendars and e-signatures join when their tasks build them
                                when 'core' then null when 'webhooks' then null
                                when 'payment_provider' then null when 'calendar_provider' then null when 'esign_provider' then null
                                else n.need
                              end as provider
                       from jsonb_array_elements_text(coalesce(t.value -> 'needs', '[]')) n (need)) x
                 where x.provider is not null
                 order by 1)
    from jsonb_each(coalesce(v_def -> 'workflows', '{}')) t
    where not exists (select 1 from public.workflows w where w.client_id = p_client_id and w.key = t.key)
    order by t.key
  loop
    insert into public.workflows (client_id, key, name, draft) values (p_client_id, v_key, v_name, v_definition)
    returning id, updated_at into v_workflow_id, v_updated_at;
    perform public.workflow_publish(v_workflow_id, v_updated_at, v_needs);
  end loop;

  -- Task R4a-2: the pack's saved replies the client has none of by that name yet
  insert into public.snippets (client_id, folder, name, body, channel)
  select p_client_id, s.value ->> 'folder', s.value ->> 'name', s.value ->> 'body', coalesce(s.value ->> 'channel', 'any')
  from jsonb_array_elements(coalesce(v_def -> 'snippets', '[]')) s (value)
  on conflict (client_id, name) do nothing;

  -- Fields: an object with no fields yet keeps the pack's array index; otherwise new fields follow its last one.
  insert into public.field_definitions (client_id, object, key, label, type, options, required, position)
  select p_client_id, f.value ->> 'object', f.value ->> 'key', f.value ->> 'label', f.value ->> 'type',
         f.value -> 'options', coalesce((f.value ->> 'required')::boolean, false),
         case when m.next_position is null then (f.ordinality - 1)::int
              else m.next_position + (row_number() over (partition by f.value ->> 'object' order by f.ordinality))::int - 1
         end
  from jsonb_array_elements(v_def -> 'fields') with ordinality f (value, ordinality)
  left join lateral (
    select max(e.position) + 1 as next_position
    from public.field_definitions e where e.client_id = p_client_id and e.object = f.value ->> 'object') m on true
  where not exists (
    select 1 from public.field_definitions e
    where e.client_id = p_client_id and e.object = f.value ->> 'object' and e.key = f.value ->> 'key')
  on conflict (client_id, object, key) do nothing;
  get diagnostics v_fields = row_count;

  insert into public.segments (client_id, key, name, filter)
  select p_client_id, s.value ->> 'key', s.value ->> 'name', coalesce(s.value -> 'filter', '{}')
  from jsonb_array_elements(v_def -> 'segments') s (value)
  on conflict (client_id, key) do nothing;
  get diagnostics v_segments = row_count;

  -- Tags the client lacks, once each, in pack order.
  select coalesce(array_agg(t.tag order by t.first_at), '{}') into v_new_tags
  from (
    select e.tag, min(e.n) as first_at
    from jsonb_array_elements_text(v_def -> 'tags') with ordinality e (tag, n)
    where e.tag <> all (v_tags)
    group by e.tag) t;

  -- greatest() skips nulls, so a client without a pack takes p_pack_version.
  update public.clients
  set pack_key = p_pack_key,
      pack_version = greatest(pack_version, p_pack_version),
      tag_options = tag_options || v_new_tags
  where id = p_client_id;

  return jsonb_build_object(
    'pipelines', v_pipelines, 'stages', v_stages, 'fields', v_fields, 'segments', v_segments,
    'tags', cardinality(v_new_tags));
end;
$$;
revoke execute on function public.apply_pack(bigint, text, int) from public, anon;
grant execute on function public.apply_pack(bigint, text, int) to authenticated;
