-- Automation engine Task 84b, fix round 1 (task-84b-review.md). Earlier migrations stay as committed; every function changed here is
-- re-created from its newest body (named above each), with its grants restated.
--  * I2: public.signing_email_states gives each signer's email outcome since its latest link in SQL (the lists no longer read every event
--    through PostgREST's 1,000-row cap). An email_blocked event now keeps the gate's decision: a hold (closed day, quiet hours) is tried
--    again, hourly for 24 tries [A] and then daily [A]; a block (Do not disturb, no consent, no address) is not, and the page says why. A
--    provider's refusal ("failed") is tried again like a hold.
--  * M1: public.signed_document_counts, each client's signed documents as one count (the delete question's line).
--  * M2: no reminder within a link's last day (signing_issue_token would stretch the link to a day).
--  * M4: the sender's alert opens the request page.
--  * M5: signing_event_note takes the member who found a changed file (p_actor), for the audit row.

-- ---------------------------------------------------------------- I2: the decision on a held or blocked email

-- As in 20261013144804_signing.sql (its only body), with the gate's decision kept on the email_blocked event.
create or replace function public.signing_message_begin(p_client_id bigint, p_signer_id bigint, p_kind text, p_subject text, p_body text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers;
  r public.signing_requests;
  v_gate jsonb;
  v_message bigint;
begin
  if p_kind is null or p_kind not in ('signing_request', 'signing_reminder', 'signing_done') then
    raise exception 'not a signing email' using errcode = '22023';
  end if;
  if p_kind = 'signing_done' then
    select * into s from public.signing_signers x where x.id = p_signer_id and x.client_id = p_client_id and x.status = 'signed';
    if s.id is null then
      raise exception 'This document can no longer be signed.' using errcode = 'SG005';
    end if;
  else
    s := private.signing_open(p_client_id, p_signer_id);
  end if;
  select * into r from public.signing_requests x where x.id = s.request_id;
  if r.contact_id is null or s.email is null then
    v_gate := '{"decision": "block", "reason": "NO_EMAIL"}';
  else
    perform pg_advisory_xact_lock(hashtextextended('send:' || r.contact_id, 0));
    v_gate := private.send_gate(p_client_id, r.contact_id, 'email', 'transactional', null, p_kind, 'document', false, now());
  end if;
  if v_gate ->> 'decision' is distinct from 'send' then
    perform private.signing_event(p_client_id, s.id, 'email_blocked', null, null, s.email,
                                  jsonb_build_object('code', v_gate ->> 'reason', 'decision', v_gate ->> 'decision'));
    return jsonb_build_object('go', false, 'decision', v_gate ->> 'decision', 'reason', v_gate ->> 'reason');
  end if;
  insert into public.messages (client_id, contact_id, channel, direction, purpose, kind, status, provider, subject, body)
  values (p_client_id, r.contact_id, 'email', 'out', 'transactional', p_kind, 'sending',
          (select m.email_provider from public.messaging_settings m where m.client_id = p_client_id), p_subject, p_body)
  returning id into v_message;
  insert into private.signing_messages (message_id, signer_id) values (v_message, s.id);
  return jsonb_build_object('go', true, 'message_id', v_message, 'to', s.email);
end;
$$;
revoke execute on function public.signing_message_begin(bigint, bigint, text, text, text) from public, anon, authenticated;
grant execute on function public.signing_message_begin(bigint, bigint, text, text, text) to service_role;

-- As in 20261013162311_signing_staff.sql (the newest), with a provider's refusal marked decision 'failed' on its email_blocked event.
create or replace function public.signing_message_finish(p_client_id bigint, p_message_id bigint, p_provider_id text, p_error_code text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  m public.messages;
  s public.signing_signers;
  r public.signing_requests;
  v_first boolean;
begin
  select x.* into m from public.messages x where x.id = p_message_id and x.client_id = p_client_id and x.status = 'sending' for update;
  select x.* into s from public.signing_signers x join private.signing_messages g on g.signer_id = x.id where g.message_id = m.id;
  if m.id is null or s.id is null then
    raise exception 'not a signing email being sent' using errcode = '22023';
  end if;
  if p_error_code = 'OUTCOME_UNKNOWN' then
    perform private.signing_unknown(m.id, 'OUTCOME_UNKNOWN');
    return;
  end if;
  if p_error_code is not null then
    update public.messages x set status = 'failed', error_code = left(p_error_code, 64) where x.id = m.id;
    perform private.signing_event(p_client_id, s.id, 'email_blocked', null, null, s.email,
                                  jsonb_build_object('code', left(p_error_code, 64), 'decision', 'failed'));
    return;
  end if;
  update public.messages x set status = 'sent', provider_id = p_provider_id, sent_at = now() where x.id = m.id;
  v_first := not exists (select 1 from public.signing_events e where e.signer_id = s.id and e.kind = 'email_sent');
  perform private.signing_event(p_client_id, s.id, 'email_sent', null, null, s.email, jsonb_build_object('kind', m.kind));
  if m.kind = 'signing_reminder' then
    perform private.signing_event(p_client_id, s.id, 'reminded', null, null, s.email);
  end if;
  if v_first then
    select * into r from public.signing_requests x where x.id = s.request_id;
    perform private.signing_emit(r, 'document.sent');
  end if;
end;
$$;
revoke execute on function public.signing_message_finish(bigint, bigint, text, text) from public, anon, authenticated;
grant execute on function public.signing_message_finish(bigint, bigint, text, text) to service_role;

-- As in 20261013162311_signing_staff.sql (the newest), with: no signer whose link ends within a day (M2); and the request email that has
-- not gone yet retried only after a hold or a provider's refusal (an email_blocked with no decision, from before this, counts as a hold),
-- never after a block, hourly for the first 24 tries and daily after that (I2); the latest outcome and the tries count since the signer's
-- latest link (a Send again starts them again).
create or replace function public.signing_due_reminders(p_limit int) returns table (client_id bigint, signer_id bigint)
language sql security definer set search_path = ''
as $$
  with due as (
    select s.id, exists (select 1 from public.signing_events e where e.signer_id = s.id and e.kind = 'email_sent') as emailed
    from public.signing_signers s
    join public.signing_requests r on r.id = s.request_id
    join public.clients c on c.id = s.client_id
    cross join lateral (select max(e.at) as at from public.signing_events e where e.signer_id = s.id and e.kind = 'sent') l
    left join lateral (select e.kind, e.detail ->> 'decision' as decision from public.signing_events e
                       where e.signer_id = s.id and e.kind in ('email_sent', 'email_blocked', 'email_unknown') and e.at >= l.at
                       order by e.at desc, e.id desc limit 1) last on true
    where s.status in ('sent', 'viewed', 'consented') and s.expires_at > now() + interval '1 day' and c.deleted_at is null
      and not exists (select 1 from private.signing_messages g join public.messages m on m.id = g.message_id
                      where g.signer_id = s.id and m.status in ('sending', 'unknown')
                        and m.created_at >= l.at)
      and case when exists (select 1 from public.signing_events e where e.signer_id = s.id and e.kind = 'email_sent')
               then r.remind_every_days > 0 and s.reminders_sent < 3
                    and coalesce(s.last_reminded_at, r.sent_at) + make_interval(days => r.remind_every_days) <= now()
               else coalesce(last.decision, 'hold') <> 'block'
                    and (s.last_reminded_at is null
                         or s.last_reminded_at <= now() - case when (select count(*) from public.signing_events e
                                                                     where e.signer_id = s.id and e.kind = 'email_blocked' and e.at >= l.at) < 24
                                                                then interval '1 hour' else interval '1 day' end)
                    and (r.sent_at <= now() - interval '15 minutes' or last.kind = 'email_blocked') end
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

-- Each signer's email outcome since its latest link, for the requests given (at most 500): whether an email went, and the latest email
-- event and its code. Security invoker: row-level security on the signers and events decides, so a member reads only their clients'.
create function public.signing_email_states(p_client_id bigint, p_request_ids bigint[])
returns table (request_id bigint, emailed boolean, last_kind text, last_code text, last_decision text)
language sql stable security invoker set search_path = ''
as $$
  select s.request_id,
         exists (select 1 from public.signing_events e where e.signer_id = s.id and e.kind = 'email_sent' and e.at >= l.at),
         last.kind, last.detail ->> 'code', last.detail ->> 'decision'
  from public.signing_signers s
  cross join lateral (select max(e.at) as at from public.signing_events e where e.signer_id = s.id and e.kind = 'sent') l
  left join lateral (select e.kind, e.detail from public.signing_events e
                     where e.signer_id = s.id and e.kind in ('email_sent', 'email_blocked', 'email_unknown') and e.at >= l.at
                     order by e.at desc, e.id desc limit 1) last on true
  where s.client_id = p_client_id and s.request_id = any (p_request_ids[1:500]);
$$;
revoke execute on function public.signing_email_states(bigint, bigint[]) from public, anon;
grant execute on function public.signing_email_states(bigint, bigint[]) to authenticated;

-- ---------------------------------------------------------------- M1: signed documents per client

-- Each client's signed documents as one count. Security invoker: row-level security on signing_requests decides.
create function public.signed_document_counts() returns table (client_id bigint, signed bigint)
language sql stable security invoker set search_path = ''
as $$
  select r.client_id, count(*) from public.signing_requests r where r.status = 'signed' group by r.client_id;
$$;
revoke execute on function public.signed_document_counts() from public, anon;
grant execute on function public.signed_document_counts() to authenticated;

-- ---------------------------------------------------------------- M4: the alert opens the request page

-- As in 20261013144804_signing.sql (its only body), linking to the request's page.
create or replace function private.signing_alert(p_request public.signing_requests, p_text text, p_event text) returns void
language sql set search_path = ''
as $$
  select public.notification_add(p_request.client_id, p_request.sent_by, p_text, '/clients/' || p_request.client_id || '/documents/' || p_request.id,
                                 'signing:' || p_request.id || ':' || p_event)
  where p_request.sent_by is not null;
$$;
revoke execute on function private.signing_alert(public.signing_requests, text, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- M5: who found a changed file

drop function public.signing_event_note(bigint, bigint, text, text, text, text);

-- As in 20261013154314_signing_fixes.sql (the newest), with p_actor: the member whose download found a changed file (the staff route), the
-- audit row's actor; null for the signer link.
create function public.signing_event_note(p_client_id bigint, p_signer_id bigint, p_kind text, p_ip text, p_user_agent text, p_dest text,
                                          p_actor uuid default null)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers;
  v_detail jsonb := case when p_kind = 'opened' and p_dest in ('iframe', 'document') then jsonb_build_object('dest', p_dest) else '{}'::jsonb end;
begin
  if p_kind is null or p_kind not in ('opened', 'downloaded', 'tamper_detected') then
    raise exception 'not a link note' using errcode = '22023';
  end if;
  select * into s from public.signing_signers x where x.id = p_signer_id and x.client_id = p_client_id for update;
  if s.id is null then
    return false;
  end if;
  if p_kind <> 'tamper_detected'
     and exists (select 1 from public.signing_events e
                 where e.signer_id = s.id and e.kind = p_kind and e.at > now() - interval '1 hour' and e.detail ->> 'dest' is not distinct from v_detail ->> 'dest') then
    return false;
  end if;
  perform private.signing_event(p_client_id, s.id, p_kind, p_ip, p_user_agent, s.email, v_detail);
  if p_kind = 'tamper_detected' then
    perform private.audit(c.agency_id, p_client_id, 'signing.tamper_detected', 'signing_request', s.request_id::text, null,
                          jsonb_build_object('signer_id', s.id), p_actor)
    from public.clients c where c.id = p_client_id;
  end if;
  return true;
end;
$$;
revoke execute on function public.signing_event_note(bigint, bigint, text, text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.signing_event_note(bigint, bigint, text, text, text, text, uuid) to service_role;
