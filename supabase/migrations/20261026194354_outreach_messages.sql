-- Task R6c-1 (lead engine spec rev 8 "The one gate", first part; EN428 C4): outreach on the send record.
--  * messages.purpose gains 'outreach'. New columns: check_id (the outreach_checks revision the email was sent as), mailbox_id (the outreach
--    mailbox that sent or received it; R6c-2 makes sender_mailboxes and adds its foreign key), address_source (where the address came from,
--    the lead's: site, paid or upload), reply_label and label_by (an inbound reply's label from the spec's closed list and who gave it: the
--    stop-word rule, the model or a person; R6d-1 writes them).
--  * messages_outreach_check: an outreach row is an outbound email with its check and its mailbox; no other row has a check.
--  * check_id cascades with its check: a lead erased (outbound_lead_erase) takes its checks and the emails sent from them.
--  * message_begin, re-created from its newest body (20261020000632_ai_replies.sql) with its grants restated: purpose outreach is email only
--    (22023 otherwise) and is refused (OB010) unless it names a passed check (Rules check passed, Fact check supported, the newest revision;
--    EN428 C4) of the lead of this contact, whose content_sha256 is the hash of the subject, a blank line and the body above the footer, all
--    as the plain line-feed text sent (R6b-1 re-review N-10: never an encoded body), a mailbox, and the footer as the body's last paragraph,
--    naming the check's company. The check row is read for share, so a revision saved meanwhile waits for this send or is seen by it. Then
--    the gate, as for every purpose: private.send_gate has no outreach branch until R6c-3, so until then it refuses outreach (22023).
--    The message keeps its check, mailbox and the lead's address source. Other purposes are unchanged.

alter table public.messages drop constraint messages_purpose_check;
alter table public.messages add constraint messages_purpose_check check (purpose in ('marketing', 'transactional', 'internal', 'outreach'));
alter table public.messages
  add column check_id bigint,
  add column mailbox_id bigint check (mailbox_id > 0),
  add column address_source text check (address_source in ('site', 'paid', 'upload')),
  add column reply_label text check (reply_label in ('interested', 'wants_time', 'question', 'not_now', 'not_interested', 'wrong_person',
                                                     'out_of_office', 'auto_reply', 'spam', 'stop')),
  add column label_by text check (label_by in ('rule', 'model', 'person')),
  add constraint messages_check_id_fkey foreign key (client_id, check_id) references public.outreach_checks (client_id, id) on delete cascade,
  add constraint messages_outreach_check check (
    case when purpose = 'outreach' then channel = 'email' and direction = 'out' and check_id is not null and mailbox_id is not null
         else check_id is null end),
  add constraint messages_reply_label_by_check check ((reply_label is null) = (label_by is null) and (reply_label is null or direction = 'in'));
create index messages_check_idx on public.messages (client_id, check_id) where check_id is not null;
-- the caps and the health windows count a mailbox's outreach sends (spec "Data", indexes)
create index messages_outreach_mailbox_idx on public.messages (client_id, mailbox_id, created_at) where purpose = 'outreach';

-- message_begin, re-created from its newest body (20261020000632_ai_replies.sql) with its grants restated; the Task R6c-1 lines are marked.
create or replace function public.message_begin(p_client_id bigint, p_contact_id bigint, p_send jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_channel text := p_send ->> 'channel';
  v_purpose text := p_send ->> 'purpose';
  v_assist text := p_send ->> 'ai_assist';
  v_request uuid;
  v_user uuid;
  v_phone text;
  v_email text;
  v_gate jsonb;
  v_found public.messages;
  v_message bigint;
  v_check public.outreach_checks;
  v_lead public.outbound_leads;
  v_parts text[];
begin
  if p_send is null or jsonb_typeof(p_send) <> 'object' or v_channel is null or v_channel not in ('sms', 'email')
     or v_purpose is null or v_purpose not in ('marketing', 'transactional', 'outreach') or p_send ->> 'body' is null
     or p_send ->> 'request_id' is null then
    raise exception 'p_send is not a customer message with a request id' using errcode = '22023';
  end if;
  -- Task R6c-1: outreach is email only
  if v_purpose = 'outreach' and v_channel <> 'email' then
    raise exception 'Outreach is sent by email only.' using errcode = '22023';
  end if;
  -- Task R4c-2: only Auto-pilot's own send (no member) is marked here, with what it used
  if v_assist is not null and (v_assist <> 'auto' or p_send ->> 'user_id' is not null or coalesce(jsonb_typeof(p_send -> 'ai_sources'), '') <> 'object'
                               or coalesce(p_send ->> 'reply_to', '') !~ '^[0-9]{1,18}$') then
    raise exception 'only Auto-pilot''s own send is marked as it begins, with what it used and the text it answers' using errcode = '22023';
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
  -- Task R6c-1 (EN428 C4): an outreach email is the text of a passed check of this contact's lead, from a mailbox, with the footer
  if v_purpose = 'outreach' then
    if coalesce(p_send ->> 'check_id', '') ~ '^[1-9][0-9]{0,17}$' then
      select * into v_check from public.outreach_checks c where c.client_id = p_client_id and c.id = (p_send ->> 'check_id')::bigint for share;
      select * into v_lead from public.outbound_leads l where l.client_id = p_client_id and l.id = v_check.lead_id;
    end if;
    if v_check.id is null or not v_check.passed or v_lead.contact_id is distinct from p_contact_id then
      raise exception 'Outreach needs a passed check of this contact''s lead.' using errcode = 'OB010';
    end if;
    -- the footer is the body's last paragraph; the hash is of the subject, a blank line and the body above it
    v_parts := regexp_match(p_send ->> 'body', '^(.*)\n\n([^\n]*)$');
    if v_parts is null or v_check.content_sha256 is distinct from
         encode(sha256(convert_to((p_send ->> 'subject') || E'\n\n' || v_parts[1], 'UTF8')), 'hex') then
      raise exception 'Outreach is sent exactly as checked.' using errcode = 'OB010';
    end if;
    if coalesce(p_send ->> 'mailbox_id', '') !~ '^[1-9][0-9]{0,17}$' then
      raise exception 'Outreach is sent from a mailbox.' using errcode = 'OB010';
    end if;
    -- spec "Footer": "{Person}, {company_name}, {postal address}. This is a sales email from {company_name}. Why you got it: we looked at
    -- {site} on {date}. Not interested? Reply "stop" or use this link and we will not email you again: {link}." (R6c-3 checks its token)
    if v_parts[2] ~ '[[:cntrl:]]' or strpos(v_parts[2], ', ' || v_check.company_name || ', ') < 2
       or strpos(v_parts[2], '. This is a sales email from ' || v_check.company_name || '. Why you got it: we looked at ') = 0
       or v_parts[2] !~ '\. Not interested\? Reply "stop" or use this link and we will not email you again: https?://[^[:space:]]+\.$' then
      raise exception 'Outreach ends with the footer.' using errcode = 'OB010';
    end if;
  end if;
  if v_assist = 'auto' and exists (select 1 from public.messages m
                                   where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'out'
                                     and m.sent_by is not null and m.id > (p_send ->> 'reply_to')::bigint) then
    return jsonb_build_object('go', false, 'decision', 'block', 'reason', 'STAFF_REPLIED');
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
  -- Ruling EN363: Auto-pilot never takes the contact's last text of the day (send_gate's CAP_SMS count over 24 hours), so the person it hands
  -- over to can always reply ({go: false, reason: LAST_TEXT})
  if v_assist = 'auto' and v_channel = 'sms'
     and (select count(*) from public.messages m
          where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'out' and m.channel = 'sms'
            and m.status = any (array['sending', 'sent', 'delivered', 'unknown', 'demo']) and m.created_at > now() - interval '24 hours') + 1
         >= (select s.sms_per_day from public.messaging_settings s where s.client_id = p_client_id) then
    return jsonb_build_object('go', false, 'decision', 'block', 'reason', 'LAST_TEXT');
  end if;

  -- the redact_message trigger stores the masked copy (Task 5)
  insert into public.messages (client_id, contact_id, channel, direction, purpose, kind, status, provider, subject, body, request_id, sent_by,
                               ai_assist, ai_sources, check_id, mailbox_id, address_source)
  values (p_client_id, p_contact_id, v_channel, 'out', v_purpose, p_send ->> 'kind', 'sending', p_send ->> 'provider', p_send ->> 'subject',
          p_send ->> 'body', v_request, v_user, v_assist, case when v_assist is not null then p_send -> 'ai_sources' end,
          v_check.id, case when v_purpose = 'outreach' then (p_send ->> 'mailbox_id')::bigint end, v_lead.address_source)
  returning id into v_message;
  return jsonb_build_object('go', true, 'message_id', v_message, 'first_sms', coalesce((v_gate ->> 'first_sms')::boolean, false),
                            'to', to_jsonb(case when v_channel = 'sms' then v_phone else v_email end));
end;
$$;
revoke execute on function public.message_begin(bigint, bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.message_begin(bigint, bigint, jsonb) to service_role;
