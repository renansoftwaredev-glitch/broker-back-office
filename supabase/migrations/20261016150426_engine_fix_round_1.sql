-- Automation engine Task 92-8, fix round 1 (task-92-8-review.md I-1, I-2, M-1).
--  * I-1: a message whose "tag when it goes" cannot fit (the contact has 50 tags, the most a contact holds, and not this one) is held as
--    the gate holds, reason TAGS_FULL, for a day [A] (as ZONE_NEEDED) with a task for staff: nothing goes, so an ask never goes without its
--    "asked" mark.
--  * M-1: the tag is added when the outcome is recorded (engine_finish, done or unknown), not when the gate lets the message go: a provider
--    refusal, a released step or a reply before then leaves no tag. It rides on the step row (step_runs.tag_when_sent).
--  * I-2: signing_held_due and signing_due_reminders read signing_events by (client_id, signer_id), so signing_events_signer_idx serves
--    them, and signing_held_due reads only requests that ended in its 7-day retry window [A] (a partial index on the ended ones).
-- public.engine_begin (newest body 20261016132753), public.engine_finish (20261011050742), public.signing_held_due (20261016132045) and
-- public.signing_due_reminders (20261013190247) are re-created with only these changes; same signatures; grants restated.

alter table public.step_runs add column tag_when_sent text check (tag_when_sent is null or char_length(tag_when_sent) between 1 and 50);
comment on column public.step_runs.tag_when_sent is
  'A message step''s "tag when it goes" (Task 92-8): engine_finish adds it to the contact once the outcome is done or unknown.';

create index signing_requests_ended_idx on public.signing_requests (updated_at) where status in ('signed', 'declined', 'voided', 'paper_requested');

-- ---------------------------------------------------------------- I-1, M-1: the tag

create or replace function public.engine_begin(p_client_id bigint, p_enrollment_id bigint, p_lock timestamptz, p_node_id text, p_visit_no int,
                                    p_provider text, p_send jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r public.enrollments;
  s public.step_runs;
  v_channel text := p_send ->> 'channel';
  v_purpose text := p_send ->> 'purpose';
  v_users uuid[];
  v_phone text;
  v_email text;
  v_gate jsonb := '{"first_sms": false}';
  v_to jsonb;
  v_step bigint;
  v_message bigint;
begin
  r := private.engine_lease(p_client_id, p_enrollment_id, p_lock);
  -- an expired lease may be claimed again at any moment: no step begins on it
  if r.id is null or r.node_id is distinct from p_node_id or r.visit_no is distinct from p_visit_no or r.locked_until <= now() then
    return '{"applied": false, "reason": "STALE"}';
  end if;
  if r.visit_no >= 500 then
    return private.engine_loop_pause(r);
  end if;

  select * into s from public.step_runs x where x.enrollment_id = r.id and x.node_id = r.node_id and x.visit_no = r.visit_no;
  if found then
    return jsonb_build_object('existing', s.status, 'step_run_id', s.id, 'message_id', s.message_id);
  end if;

  if p_send is not null then
    if jsonb_typeof(p_send) <> 'object' or v_channel is null or v_channel not in ('sms', 'email')
       or v_purpose is null or v_purpose not in ('marketing', 'transactional', 'internal') or p_send ->> 'body' is null then
      raise exception 'p_send is not a message' using errcode = '22023';
    end if;
    if p_send ? 'tag' and (jsonb_typeof(p_send -> 'tag') <> 'string' or char_length(btrim(p_send ->> 'tag')) not between 1 and 50 or v_purpose = 'internal') then
      raise exception 'a message''s tag is 1 to 50 characters, on a message to a customer' using errcode = '22023';
    end if;
    if v_purpose = 'internal' then
      -- a staff notice: no gate and no send lock; members who reach the client only (Task 82 adds texts)
      if v_channel <> 'email' or jsonb_typeof(p_send -> 'to_user_ids') is distinct from 'array' then
        raise exception 'a staff notice is an email to members' using errcode = '22023';
      end if;
      v_users := array(select x::uuid from jsonb_array_elements_text(p_send -> 'to_user_ids') as x);
      if cardinality(v_users) = 0 then
        raise exception 'a staff notice needs a member' using errcode = '22023';
      end if;
      if exists (select 1 from unnest(v_users) as u where r.client_id not in (select private.client_ids_of(u))) then
        raise exception 'That person does not work on this client.' using errcode = 'EN001';
      end if;
      select coalesce(jsonb_agg(u.email order by u.email), '[]'::jsonb) into v_to
      from auth.users u where u.id = any (v_users) and u.email is not null;
      if jsonb_array_length(v_to) = 0 then
        raise exception 'None of these members has an email address' using errcode = '22023';
      end if;
    else
      if r.contact_id is null then
        raise exception 'A message to a customer needs the run''s contact' using errcode = '23514';
      end if;
      perform pg_advisory_xact_lock(hashtextextended('send:' || r.contact_id, 0));
      -- locked for share to the end of this call: the address the gate checks is the one returned
      select k.phone, k.email into v_phone, v_email from public.contacts k where k.id = r.contact_id for share;
      v_gate := private.send_gate(r.client_id, r.contact_id, v_channel, v_purpose, r.workflow_id, p_send ->> 'kind', p_send ->> 'content_class',
                                  coalesce((p_send ->> 'send_anyway')::boolean, false), now());
      -- the gate checks a text's number (NO_PHONE); an email needs an address too
      if v_gate ->> 'decision' = 'send' and v_channel = 'email' and v_email is null then
        v_gate := v_gate || '{"decision": "block", "reason": "NO_EMAIL", "fallback": "task"}';
      end if;
      if v_gate ->> 'decision' is distinct from 'send' then
        return jsonb_build_object('go', false) || v_gate;
      end if;
      v_to := to_jsonb(case when v_channel = 'sms' then v_phone else v_email end);
      -- Task 92-8 fix round 1 (review I-1): the step's "tag when it goes" must fit. A contact with 50 tags (the most a contact holds) who
      -- lacks it is held as the gate holds (TAGS_FULL, a day [A] as ZONE_NEEDED, a task for staff): nothing goes, so the ask is never sent
      -- without its "asked" mark. The tag itself is added when the outcome is recorded (engine_finish, review M-1).
      if p_send ? 'tag' and exists (select 1 from public.contacts k
                                    where k.id = r.contact_id and not btrim(p_send ->> 'tag') = any (k.tags) and cardinality(k.tags) >= 50) then
        return jsonb_build_object('go', false, 'decision', 'hold', 'reason', 'TAGS_FULL', 'until', now() + interval '24 hours', 'fallback', 'task');
      end if;
    end if;
  end if;

  insert into public.step_runs (client_id, enrollment_id, node_id, visit_no, status, attempt, provider, lease_until, tag_when_sent)
  values (r.client_id, r.id, r.node_id, r.visit_no, 'started', r.attempt, p_provider, r.locked_until, btrim(p_send ->> 'tag'))
  returning id into v_step;
  if p_send is not null then
    -- the redact_message trigger stores the masked copy (Task 5)
    insert into public.messages (client_id, contact_id, enrollment_id, step_run_id, channel, direction, purpose, kind, status, provider,
                                 subject, body)
    values (r.client_id, case when v_purpose <> 'internal' then r.contact_id end, r.id, v_step, v_channel, 'out', v_purpose, p_send ->> 'kind',
            'sending', p_provider, p_send ->> 'subject', p_send ->> 'body')
    returning id into v_message;
    update public.step_runs x set message_id = v_message where x.id = v_step;
  end if;
  return jsonb_build_object('go', true, 'step_run_id', v_step, 'message_id', v_message,
                            'first_sms', coalesce((v_gate ->> 'first_sms')::boolean, false), 'to', v_to);
end;
$$;

revoke execute on function public.engine_begin(bigint, bigint, timestamptz, text, int, text, jsonb) from public, anon, authenticated;
grant execute on function public.engine_begin(bigint, bigint, timestamptz, text, int, text, jsonb) to service_role;

create or replace function public.engine_finish(p_client_id bigint, p_enrollment_id bigint, p_lock timestamptz, p_step_run_id bigint, p_status text,
                                     p_provider_ref text, p_error_code text, p_next jsonb) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  r public.enrollments;
  s public.step_runs;
  v_demo boolean := p_status = 'done' and p_provider_ref = 'demo';
  v_contact bigint;
  v_channel text;
begin
  if p_status is null or p_status not in ('done', 'failed', 'unknown') or p_error_code !~ '^[A-Z0-9_]{1,64}$' then
    raise exception 'p_status must be done, failed or unknown, and p_error_code a code' using errcode = '22023';
  end if;
  -- the lease first (contact, workflow, run: the order engine_hold takes before it frees a step run); the outcome is recorded either way
  r := private.engine_lease(p_client_id, p_enrollment_id, p_lock);
  select * into s from public.step_runs x
  where x.id = p_step_run_id and x.client_id = p_client_id and x.enrollment_id = p_enrollment_id and x.status = 'started'
  for update;
  if not found then
    return false;
  end if;

  update public.step_runs x set status = p_status, provider_ref = p_provider_ref, error_code = p_error_code where x.id = s.id;
  if s.message_id is not null then
    update public.messages m
    set status = case when v_demo then 'demo' when p_status = 'done' then 'sent' else p_status end,
        provider_id = case when v_demo then null else p_provider_ref end,
        error_code = p_error_code,
        sent_at = case when p_status = 'done' then now() end
    where m.client_id = p_client_id and m.id = s.message_id
    returning m.contact_id, m.channel into v_contact, v_channel;
    -- Task 92-8 fix round 1 (review M-1): the step's "tag when it goes" is added once the provider took the message (done) or may have
    -- (unknown: it is never sent again), so a refusal, a release or a reply before then leaves no tag. The run is the tag events' cause.
    -- A tag added elsewhere since engine_begin checked the room can leave none at 50 (the message has gone).
    if p_status in ('done', 'unknown') and s.tag_when_sent is not null and v_contact is not null then
      perform set_config('engine.enrollment_id', p_enrollment_id::text, true);
      update public.contacts k set tags = k.tags || s.tag_when_sent
      where k.client_id = p_client_id and k.id = v_contact and not s.tag_when_sent = any (k.tags) and cardinality(k.tags) < 50;
      perform set_config('engine.enrollment_id', '', true);
    end if;
    if p_status = 'done' and v_contact is not null then
      insert into public.activities (client_id, contact_id, opportunity_id, type, body)
      values (p_client_id, v_contact,
              (select case when e.subject_type = 'opportunity' then e.subject_id end from public.enrollments e where e.id = p_enrollment_id),
              v_channel, jsonb_build_object('message_id', s.message_id));
    end if;
  end if;
  -- the history line and the advance need the lease (a run switched off, moved or claimed again since keeps its node)
  if r.id is null or r.node_id is distinct from s.node_id or r.visit_no is distinct from s.visit_no then
    return false;
  end if;
  perform private.engine_history(r.id, 'step_' || p_status, p_error_code, null,
                                 jsonb_strip_nulls(jsonb_build_object('step_run_id', s.id, 'message_id', s.message_id)));
  if p_next is not null then
    perform private.engine_advance(r, p_next);
  end if;
  return true;
end;
$$;

revoke execute on function public.engine_finish(bigint, bigint, timestamptz, bigint, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.engine_finish(bigint, bigint, timestamptz, bigint, text, text, text, jsonb) to service_role;

-- ---------------------------------------------------------------- I-2: the signing claims

create or replace function public.signing_held_due(p_limit int) returns table (client_id bigint, signer_id bigint, kind text)
language sql security definer set search_path = ''
as $$
  with due as (
    select s.id, k.kind
    from public.signing_signers s
    join public.signing_requests r on r.id = s.request_id and r.client_id = s.client_id
    join public.clients c on c.id = s.client_id
    cross join lateral (
      select case when r.status = 'signed' and s.status = 'signed' then 'signing_done'
                  when r.status in ('declined', 'voided', 'paper_requested') then 'signing_cancelled' end as kind,
             case when r.status = 'signed' then r.signed_at
                  else (select max(e.at) from public.signing_events e where e.client_id = s.client_id and e.signer_id = s.id and e.kind = 'voided') end as since) k
    cross join lateral (select e.kind, e.detail ->> 'decision' as decision from public.signing_events e
                        where e.client_id = s.client_id and e.signer_id = s.id and e.kind in ('email_sent', 'email_blocked', 'email_unknown')
                          and e.at >= k.since
                        order by e.at desc, e.id desc limit 1) last
    where k.kind is not null and k.since > now() - interval '7 days' and c.deleted_at is null
      -- review I-2: only requests that ended in the retry window are read (updated_at is at or after the end, so none is missed)
      and r.status in ('signed', 'declined', 'voided', 'paper_requested') and r.updated_at > now() - interval '7 days'
      and last.kind = 'email_blocked' and last.decision = 'hold'
      and not exists (select 1 from private.signing_messages g join public.messages m on m.id = g.message_id
                      where g.signer_id = s.id and m.status in ('sending', 'unknown') and m.created_at >= k.since)
      and (s.last_reminded_at is null or s.last_reminded_at < k.since
           or s.last_reminded_at <= now() - case when k.since > now() - interval '1 day' then interval '1 hour' else interval '1 day' end)
    order by r.updated_at, s.id -- the ended requests by their index (signing_requests_ended_idx), oldest first
    limit greatest(coalesce(p_limit, 0), 0)
    for update of s skip locked
  )
  update public.signing_signers s
  set last_reminded_at = now()
  from due
  where s.id = due.id
  returning s.client_id, s.id, due.kind;
$$;

revoke execute on function public.signing_held_due(int) from public, anon, authenticated;
grant execute on function public.signing_held_due(int) to service_role;

create or replace function public.signing_due_reminders(p_limit int) returns table (client_id bigint, signer_id bigint)
language sql security definer set search_path = ''
as $$
  with due as (
    select s.id, em.emailed
    from public.signing_signers s
    join public.signing_requests r on r.id = s.request_id
    join public.clients c on c.id = s.client_id
    cross join lateral (select max(e.at) as at from public.signing_events e where e.client_id = s.client_id and e.signer_id = s.id and e.kind in ('sent', 'link_sent')) l
    cross join lateral (select exists (select 1 from public.signing_events e where e.client_id = s.client_id and e.signer_id = s.id and e.kind = 'email_sent' and e.at >= l.at) as emailed) em
    left join lateral (select e.kind, e.detail ->> 'decision' as decision from public.signing_events e
                       where e.client_id = s.client_id and e.signer_id = s.id and e.kind in ('email_sent', 'email_blocked', 'email_unknown') and e.at >= l.at
                       order by e.at desc, e.id desc limit 1) last on true
    where s.status in ('sent', 'viewed', 'consented') and s.expires_at > now() and c.deleted_at is null
      and r.status in ('sent', 'viewed', 'partly_signed')
      and not exists (select 1 from private.signing_messages g join public.messages m on m.id = g.message_id
                      where g.signer_id = s.id and m.status in ('sending', 'unknown')
                        and m.created_at >= l.at)
      and case when em.emailed
               then s.expires_at > now() + interval '1 day' and r.remind_every_days > 0 and s.reminders_sent < 3
                    and coalesce(s.last_reminded_at, l.at) + make_interval(days => r.remind_every_days) <= now()
               else coalesce(last.decision, 'hold') <> 'block'
                    and (s.last_reminded_at is null
                         or s.last_reminded_at <= now() - case when (select count(*) from public.signing_events e
                                                                     where e.client_id = s.client_id and e.signer_id = s.id and e.kind = 'email_blocked' and e.at >= l.at) < 24
                                                                then interval '1 hour' else interval '1 day' end)
                    and (l.at <= now() - interval '15 minutes' or last.kind = 'email_blocked') end
    order by s.id
    limit greatest(coalesce(p_limit, 0), 0)
    for update of s skip locked
  )
  update public.signing_signers s
  set last_reminded_at = now(), reminders_sent = s.reminders_sent + case when due.emailed then 1 else 0 end
  from due
  where s.id = due.id
  returning s.client_id, s.id;
$$;

revoke execute on function public.signing_due_reminders(int) from public, anon, authenticated;
grant execute on function public.signing_due_reminders(int) to service_role;
