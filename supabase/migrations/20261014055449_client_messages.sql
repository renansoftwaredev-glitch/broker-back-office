-- Automation engine Task 72: F's reminder seam goes live. queueClientMessage (src/lib/funding/templates.ts) queues a funding or
-- credit-repair client's message here instead of adding a task, unless the template needs the document link (EN1: the link's token is
-- never stored) or there is no contact; the engine sends it (text first through GoHighLevel within gate 2a, else email) through
-- message_begin and message_finish (Task 38), and anything it cannot send becomes the same "Send the client: ..." task F gives staff.
--  * public.client_messages: one queued message. values never hold a link (F returns the link once and keeps only its hash) nor a
--    sensitive number (reject_sensitive); every row belongs to a status-only client, so rows are kept 5 years (EN2, EF47).
--  * public.client_message_queue (members who reach the client, aal2).
--  * public.engine_claim_client_messages / client_message_done (service role): the engine's claim (120 s lease, a paused or Deleted
--    client skipped) and outcome (sent; held until a time; task, made once by engine_key 'client_message:<id>'). A sent message's
--    timeline line goes on the deal too.
--  * Task 38 review M4 (EN187): one-off messages left 'sending' (a process that died between message_begin and message_finish) become
--    'unknown' after 15 minutes [A], every 5 minutes, 500 a run: never sent again, and still counted by the gate (they may have gone).
-- private.send_gate and call_record are not touched.

-- ---------------------------------------------------------------- the table

create table public.client_messages (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  contact_id bigint not null,
  opportunity_id bigint,
  template text not null check (template ~ '^[a-z_]{1,40}$'),
  content_class text not null check (content_class in ('status', 'document', 'stip', 'appointment')),
  "values" jsonb not null default '{}'
    check (jsonb_typeof("values") = 'object' and not "values" ? 'link' and octet_length("values"::text) <= 2000),
  fallback_title text not null check (char_length(fallback_title) between 1 and 200),
  assignee_user_id uuid references auth.users (id) on delete set null,
  due_at timestamptz not null,
  status text not null default 'queued' check (status in ('queued', 'sent', 'task')),
  locked_until timestamptz,
  -- claims since the last outcome: a send that keeps failing before any outcome becomes the task after 5 (TypeScript)
  attempts int not null default 0,
  message_id bigint,
  task_id bigint,
  reason_code text check (reason_code is null or reason_code ~ '^[A-Z0-9_]{1,64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete cascade,
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete set null (opportunity_id)
);
comment on table public.client_messages is
  'A funding or credit-repair client''s message the engine sends (Task 72): F''s templates, no link stored; the task is the fallback.';
create index client_messages_due_idx on public.client_messages (due_at) where status = 'queued';
create index client_messages_client_id_contact_id_idx on public.client_messages (client_id, contact_id);
create index client_messages_client_id_opportunity_id_idx on public.client_messages (client_id, opportunity_id);
create index client_messages_assignee_user_id_idx on public.client_messages (assignee_user_id);
create trigger set_updated_at before update on public.client_messages for each row execute function private.set_updated_at();
create trigger reject_sensitive before insert or update of "values" on public.client_messages
  for each row execute function private.reject_sensitive('values');
create trigger reject_sensitive_title before insert or update of fallback_title on public.client_messages
  for each row execute function private.reject_sensitive('fallback_title');

alter table public.client_messages enable row level security;
revoke all on public.client_messages from anon, authenticated, service_role;
grant select on public.client_messages to authenticated;
grant select, insert, update, delete on public.client_messages to service_role;
create policy client_messages_select on public.client_messages for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- queue (members)

-- A member who reaches the client queues one message for a contact of a status-only client; the assignee (of the fallback task) must
-- work on the client (EN001). The template's text and values were checked by queueClientMessage (messageProblems) before this call.
create function public.client_message_queue(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_template text,
                                            p_content_class text, p_values jsonb, p_fallback_title text, p_due_at timestamptz,
                                            p_assignee uuid) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  if not private.status_only_sms(p_client_id) then
    raise exception 'client messages are for funding and credit-repair clients' using errcode = '22023';
  end if;
  if p_assignee is not null and p_client_id not in (select private.client_ids_of(p_assignee)) then
    raise exception 'That person does not work on this client.' using errcode = 'EN001';
  end if;
  insert into public.client_messages (client_id, contact_id, opportunity_id, template, content_class, "values", fallback_title, assignee_user_id, due_at)
  values (p_client_id, p_contact_id, p_opportunity_id, p_template, p_content_class, coalesce(p_values, '{}'), p_fallback_title, p_assignee, p_due_at)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.client_message_queue(bigint, bigint, bigint, text, text, jsonb, text, timestamptz, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.client_message_queue(bigint, bigint, bigint, text, text, jsonb, text, timestamptz, uuid) to authenticated;

-- ---------------------------------------------------------------- claim and outcome (service role)

-- Due queued messages whose lease is free, of clients neither paused (messaging_settings.paused_reason) nor in Deleted (EN100), oldest
-- first; each leased 120 s and its attempts counted. Cross-client (ruling 53): the engine route's tick only.
create function public.engine_claim_client_messages(p_limit int) returns setof public.client_messages
language plpgsql security definer set search_path = ''
as $$
begin
  if p_limit is null or p_limit < 1 then
    raise exception 'p_limit must be 1 or more' using errcode = '22023';
  end if;
  return query
  with due as (
    select m.id from public.client_messages m
    where m.status = 'queued' and m.due_at <= now() and (m.locked_until is null or m.locked_until < now())
      and not exists (select 1 from public.clients c where c.id = m.client_id and c.deleted_at is not null)
      and not exists (select 1 from public.messaging_settings s where s.client_id = m.client_id and s.paused_reason is not null)
    order by m.due_at, m.id
    limit p_limit
    for update of m skip locked
  )
  update public.client_messages m
  set locked_until = now() + interval '120 seconds', attempts = m.attempts + 1
  from due
  where m.id = due.id
  returning m.*;
end;
$$;
revoke execute on function public.engine_claim_client_messages(int) from public, anon, authenticated, service_role;
grant execute on function public.engine_claim_client_messages(int) to service_role;

-- The outcome of one claimed message, under its lease (p_lock = the claimed locked_until; a stale lock changes nothing and answers false):
-- 'sent' (p_message_id: the message; its timeline line goes on the deal too), 'held' (queued again for p_until), 'task' (the fallback
-- task: fallback_title, due now, the assignee while they still work on the client, engine_key 'client_message:<id>', made once).
create function public.client_message_done(p_client_id bigint, p_id bigint, p_lock timestamptz, p_status text, p_message_id bigint,
                                           p_reason text, p_until timestamptz default null) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  m public.client_messages;
  v_task bigint;
begin
  if p_status is null or p_status not in ('sent', 'held', 'task') or (p_status = 'held' and p_until is null) then
    raise exception 'p_status must be sent, held (with p_until) or task' using errcode = '22023';
  end if;
  select * into m from public.client_messages x
  where x.client_id = p_client_id and x.id = p_id and x.status = 'queued' and x.locked_until = p_lock
  for update;
  if not found then
    return false;
  end if;
  if p_status = 'sent' then
    update public.client_messages x set status = 'sent', message_id = p_message_id, reason_code = p_reason, locked_until = null
    where x.id = m.id;
    if p_message_id is not null and m.opportunity_id is not null then
      update public.activities a set opportunity_id = m.opportunity_id
      where a.client_id = p_client_id and a.contact_id = m.contact_id and a.type in ('sms', 'email') and a.opportunity_id is null
        and a.body = jsonb_build_object('message_id', p_message_id);
    end if;
  elsif p_status = 'held' then
    update public.client_messages x set due_at = p_until, reason_code = p_reason, locked_until = null, attempts = 0 where x.id = m.id;
  else
    insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id, engine_key)
    values (p_client_id, m.contact_id, m.opportunity_id, m.fallback_title, now(),
            case when p_client_id in (select private.client_ids_of(m.assignee_user_id)) then m.assignee_user_id end,
            'client_message:' || m.id)
    on conflict (client_id, engine_key) do nothing
    returning id into v_task;
    if v_task is null then
      select t.id into v_task from public.tasks t where t.client_id = p_client_id and t.engine_key = 'client_message:' || m.id;
    end if;
    update public.client_messages x set status = 'task', task_id = v_task, message_id = p_message_id, reason_code = p_reason, locked_until = null
    where x.id = m.id;
  end if;
  return true;
end;
$$;
revoke execute on function public.client_message_done(bigint, bigint, timestamptz, text, bigint, text, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.client_message_done(bigint, bigint, timestamptz, text, bigint, text, timestamptz) to service_role;

-- ---------------------------------------------------------------- the daily trim (EN2, EF47)

create function private.client_messages_trim() returns void
language sql set search_path = ''
as $$
  delete from public.client_messages m where m.created_at < now() - interval '5 years';
$$;
revoke execute on function private.client_messages_trim() from public, anon, authenticated, service_role;
select cron.schedule('client-messages-trim', '57 3 * * *', 'select private.client_messages_trim()');

-- ---------------------------------------------------------------- Task 38 M4: one-off messages stuck in 'sending'

create index messages_one_off_sending_idx on public.messages (created_at)
  where status = 'sending' and enrollment_id is null and step_run_id is null;

create function private.messages_stuck_sweep() returns void
language sql set search_path = ''
as $$
  update public.messages m set status = 'unknown', error_code = 'INTERRUPTED'
  where m.id in (select x.id from public.messages x
                 where x.status = 'sending' and x.enrollment_id is null and x.step_run_id is null
                   and x.created_at < now() - interval '15 minutes'
                 order by x.created_at
                 limit 500);
$$;
revoke execute on function private.messages_stuck_sweep() from public, anon, authenticated, service_role;
select cron.schedule('messages-stuck', '*/5 * * * *', 'select private.messages_stuck_sweep()');
