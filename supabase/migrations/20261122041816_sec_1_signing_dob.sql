-- Task SEC-1 (Rulings EN965, EN966): the signing emails to a signer who is not a contact, and the date of birth of funding and
-- credit-repair contacts. Earlier migrations stay as committed (G9): the changed function is re-created from its newest body with only the
-- change named, keeping its signature, security mode and search_path, its revokes and grants restated.
--  * public.signing_message_begin, re-created from its newest body (20261030180200_health_privacy.sql): a contact signer's email goes
--    through private.send_gate, as before; a signer with no contact (a team member, or a person a signer handed the document to) skipped
--    it. That branch now runs the gate's checks that need no contact, in the gate's order: a typed demo client's sends nothing
--    (DEMO_CLIENT), the counsel holds (COUNSEL_HOLD, as before), an address that bounced for good (EMAIL_BOUNCED) and a closed day (held,
--    CLOSED_DAY, as a contact signer's email is held and tried again by the tick). The gate's quiet hours are for texts only, and these
--    are emails.
--  * contacts.date_of_birth on a funding or credit-repair client: a new value is refused (FN013). The date of birth of those clients
--    belongs in the vault (vault_value_set, kind 'dob'). A value saved before stays as it is and may be cleared; nothing is deleted.

-- As 20261030180200_health_privacy.sql, plus the SEC-1 branch for a signer who is no contact.
create or replace function public.signing_message_begin(p_client_id bigint, p_signer_id bigint, p_kind text, p_subject text, p_body text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers;
  r public.signing_requests;
  v_gate jsonb;
  v_message bigint;
begin
  if p_kind is null or p_kind not in ('signing_request', 'signing_reminder', 'signing_done', 'signing_turn', 'signing_cancelled') then
    raise exception 'not a signing email' using errcode = '22023';
  end if;
  if p_kind = 'signing_done' then
    select x.* into s from public.signing_signers x join public.signing_requests q on q.id = x.request_id join public.clients c on c.id = x.client_id
    where x.id = p_signer_id and x.client_id = p_client_id and x.status = 'signed' and q.status = 'signed' and c.deleted_at is null;
    if s.id is null then
      raise exception 'This document can no longer be signed.' using errcode = 'SG005';
    end if;
  elsif p_kind = 'signing_cancelled' then
    select x.* into s from public.signing_signers x join public.signing_requests q on q.id = x.request_id join public.clients c on c.id = x.client_id
    where x.id = p_signer_id and x.client_id = p_client_id and q.status in ('declined', 'voided', 'paper_requested') and c.deleted_at is null
      and exists (select 1 from public.signing_events e where e.signer_id = x.id and e.kind in ('sent', 'link_sent'));
    if s.id is null then
      raise exception 'This document can no longer be signed.' using errcode = 'SG005';
    end if;
  else
    s := private.signing_open(p_client_id, p_signer_id);
  end if;
  select * into r from public.signing_requests x where x.id = s.request_id;
  if s.contact_id is not null and s.email is not null then
    perform pg_advisory_xact_lock(hashtextextended('send:' || s.contact_id, 0));
    -- R6f-3 fix round (EN503): a signing email is a system email (a sales step), which the send gate lets reach a prospect (C249)
    v_gate := private.send_gate(p_client_id, s.contact_id, 'email', 'transactional', null, p_kind, 'document', false, now(), '{"system": true}');
  elsif s.email is null or (s.user_id is null and r.contact_id is null) then
    v_gate := '{"decision": "block", "reason": "NO_EMAIL"}';
  -- SEC-1: a signer who is no contact (a team member, or a person a signer handed it to) gets the send gate's checks that need no contact,
  -- in its order: the demo block (1), the counsel holds (1), an address that bounced for good (4b) and a closed day (6; quiet hours are
  -- the gate's for texts only)
  elsif exists (select 1 from public.demo_prospects d where d.client_id = p_client_id) then
    v_gate := '{"decision": "block", "reason": "DEMO_CLIENT"}';
  elsif exists (select 1 from public.messaging_settings m where m.client_id = p_client_id and coalesce((m.holds ->> 'all')::boolean, false)) then
    v_gate := '{"decision": "block", "reason": "COUNSEL_HOLD"}';
  elsif exists (select 1 from private.email_suppressions x where x.client_id = p_client_id and x.email_sha256 = private.email_hash(s.email)) then
    v_gate := '{"decision": "block", "reason": "EMAIL_BOUNCED"}';
  elsif private.closed_until(p_client_id, now()) is not null then
    v_gate := '{"decision": "hold", "reason": "CLOSED_DAY"}';
  else
    v_gate := '{"decision": "send"}';
  end if;
  if v_gate ->> 'decision' is distinct from 'send' then
    perform private.signing_event(p_client_id, s.id, 'email_blocked', null, null, s.email,
                                  jsonb_build_object('code', v_gate ->> 'reason', 'decision', v_gate ->> 'decision'));
    return jsonb_build_object('go', false, 'decision', v_gate ->> 'decision', 'reason', v_gate ->> 'reason');
  end if;
  insert into public.messages (client_id, contact_id, channel, direction, purpose, kind, status, provider, subject, body)
  values (p_client_id, s.contact_id, 'email', 'out', 'transactional', p_kind, 'sending',
          (select m.email_provider from public.messaging_settings m where m.client_id = p_client_id), p_subject, p_body)
  returning id into v_message;
  insert into private.signing_messages (message_id, signer_id) values (v_message, s.id);
  return jsonb_build_object('go', true, 'message_id', v_message, 'to', s.email);
end;
$$;
revoke execute on function public.signing_message_begin(bigint, bigint, text, text, text) from public, anon, authenticated;
grant execute on function public.signing_message_begin(bigint, bigint, text, text, text) to service_role;

-- ---------------------------------------------------------------- the date of birth of funding and credit-repair contacts

create function private.contacts_dob_in_vault() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.date_of_birth is not distinct from old.date_of_birth then
    return new;
  end if;
  if exists (select 1 from public.clients c where c.id = new.client_id and c.pack_key in ('funding', 'credit-repair')) then
    raise exception 'A funding or credit-repair contact''s date of birth is kept in the vault.' using errcode = 'FN013';
  end if;
  return new;
end;
$$;
revoke execute on function private.contacts_dob_in_vault() from public, anon, authenticated, service_role;
create trigger contacts_dob_in_vault before insert or update of date_of_birth on public.contacts
  for each row when (new.date_of_birth is not null) execute function private.contacts_dob_in_vault();
