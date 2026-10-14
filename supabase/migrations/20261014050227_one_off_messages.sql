-- Automation engine Task 38: one-off customer messages (a member's "Send a message" and "Request a payment" on the contact page; later,
-- Task 72's client messages). The same gate as a workflow's send, with no run (spec §5: every customer message passes the gate).
--  * messages.request_id: the sender's idempotency key (a UUID the form makes when it opens), one message per client and key, so a double
--    click sends once. messages.sent_by: the member who sent it (null for a message the engine sends on its own).
--  * public.message_begin (service role): as engine_begin's customer branch (20261011050743_engine_steps_lease.sql): the contact's send
--    lock, the contact's phone and email locked for share, private.send_gate as it is (workflow null), NO_EMAIL for an email with no
--    address; then one messages row ('sending'). A request already made answers {existing, message_id} and writes nothing. A client in
--    Deleted (EN100) or a contact of another client is refused (23503); a sender who does not reach the client is EN001.
--  * public.message_finish (service role): as engine_finish's message part: the one-off message still sending gets its outcome; a sent
--    one writes the contact's timeline line ({"message_id": n}) and, when a member sent it, team.replied for the contact (source db), so
--    an event wait or a goal can wait for a team member's answer (Amendments B3). A reply from the owner's own mailbox is not seen
--    (Gmail is send-only).

alter table public.messages
  add column request_id uuid,
  add column sent_by uuid references auth.users on delete set null,
  add constraint messages_client_id_request_id_key unique (client_id, request_id);
comment on column public.messages.request_id is
  'A one-off message''s idempotency key (Task 38): the sending form''s UUID. One message per client and key.';
comment on column public.messages.sent_by is 'The member who sent this one-off message (Task 38); null for the engine''s own sends.';

-- ---------------------------------------------------------------- begin

create function public.message_begin(p_client_id bigint, p_contact_id bigint, p_send jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_channel text := p_send ->> 'channel';
  v_purpose text := p_send ->> 'purpose';
  v_request uuid;
  v_user uuid;
  v_phone text;
  v_email text;
  v_gate jsonb;
  v_found public.messages;
  v_message bigint;
begin
  if p_send is null or jsonb_typeof(p_send) <> 'object' or v_channel is null or v_channel not in ('sms', 'email')
     or v_purpose is null or v_purpose not in ('marketing', 'transactional') or p_send ->> 'body' is null
     or p_send ->> 'request_id' is null then
    raise exception 'p_send is not a customer message with a request id' using errcode = '22023';
  end if;
  v_request := (p_send ->> 'request_id')::uuid;
  v_user := (p_send ->> 'user_id')::uuid;
  if not exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is null) then
    raise exception 'The client was not found' using errcode = '23503';
  end if;
  if v_user is not null and p_client_id not in (select private.client_ids_of(v_user)) then
    raise exception 'That person does not work on this client.' using errcode = 'EN001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('send:' || p_contact_id, 0));
  select * into v_found from public.messages m where m.client_id = p_client_id and m.request_id = v_request;
  if found then
    return jsonb_build_object('existing', v_found.status, 'message_id', v_found.id);
  end if;
  -- locked for share to the end of this call: the address the gate checks is the one returned
  select k.phone, k.email into v_phone, v_email from public.contacts k where k.id = p_contact_id and k.client_id = p_client_id for share;
  if not found then
    raise exception 'The contact was not found' using errcode = '23503';
  end if;
  v_gate := private.send_gate(p_client_id, p_contact_id, v_channel, v_purpose, null, p_send ->> 'kind', p_send ->> 'content_class',
                              coalesce((p_send ->> 'send_anyway')::boolean, false), now());
  -- the gate checks a text's number (NO_PHONE); an email needs an address too
  if v_gate ->> 'decision' = 'send' and v_channel = 'email' and v_email is null then
    v_gate := v_gate || '{"decision": "block", "reason": "NO_EMAIL", "fallback": "task"}';
  end if;
  if v_gate ->> 'decision' is distinct from 'send' then
    return jsonb_build_object('go', false) || v_gate;
  end if;

  -- the redact_message trigger stores the masked copy (Task 5)
  insert into public.messages (client_id, contact_id, channel, direction, purpose, kind, status, provider, subject, body, request_id, sent_by)
  values (p_client_id, p_contact_id, v_channel, 'out', v_purpose, p_send ->> 'kind', 'sending', p_send ->> 'provider', p_send ->> 'subject',
          p_send ->> 'body', v_request, v_user)
  returning id into v_message;
  return jsonb_build_object('go', true, 'message_id', v_message, 'first_sms', coalesce((v_gate ->> 'first_sms')::boolean, false),
                            'to', to_jsonb(case when v_channel = 'sms' then v_phone else v_email end));
end;
$$;
revoke execute on function public.message_begin(bigint, bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.message_begin(bigint, bigint, jsonb) to service_role;

-- ---------------------------------------------------------------- finish

-- p_status: 'sent' (p_provider_ref 'demo' records a demo agency's message, which nothing sent), 'failed' or 'unknown' (a lost outcome,
-- never sent again). p_error_code is a code. False: no one-off message of this client is still sending under that id.
create function public.message_finish(p_client_id bigint, p_message_id bigint, p_status text, p_provider_ref text, p_error_code text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_demo boolean := p_status = 'sent' and p_provider_ref = 'demo';
  m public.messages;
begin
  if p_status is null or p_status not in ('sent', 'failed', 'unknown') or p_error_code !~ '^[A-Z0-9_]{1,64}$' then
    raise exception 'p_status must be sent, failed or unknown, and p_error_code a code' using errcode = '22023';
  end if;
  update public.messages x
  set status = case when v_demo then 'demo' else p_status end,
      provider_id = case when v_demo then null else p_provider_ref end,
      error_code = p_error_code,
      sent_at = case when p_status = 'sent' then now() end
  where x.client_id = p_client_id and x.id = p_message_id and x.status = 'sending' and x.enrollment_id is null and x.step_run_id is null
  returning x.* into m;
  if not found then
    return false;
  end if;
  if p_status = 'sent' then
    insert into public.activities (client_id, contact_id, type, body)
    values (p_client_id, m.contact_id, m.channel, jsonb_build_object('message_id', m.id));
    if m.sent_by is not null then
      perform private.engine_emit(p_client_id, 'team.replied', 'contact', m.contact_id, m.contact_id,
                                  jsonb_build_object('match', '{}'::jsonb, 'channel', m.channel));
    end if;
  end if;
  return true;
end;
$$;
revoke execute on function public.message_finish(bigint, bigint, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.message_finish(bigint, bigint, text, text, text) to service_role;
