-- Automation engine Task 87 (Ruling EN175), part 1: hand-off. The signer whose turn it is hands the document to another person (name,
-- email, reason) from the signing page; the sender, owners and admins replace a signer who has not signed. No signing function is
-- re-created: two new functions and two helpers, on the existing link pattern (EN153/154: only hashes are stored; no member-callable
-- function takes one).
--  * The same signer row keeps its place in the order and its fields: its name and email become the new person's, its contact and team
--    member links are cleared (the new person is a name and an email, as a "someone else" signer at send), its status goes back to sent
--    (the new person agrees to electronic records themselves: nothing the earlier person did counts for them) and any in-person session
--    ends. The old link dies in the same statement: the signer's own hand-off sets the server's new hash (service role, as the engine's
--    first link); a Replace stores a hash nobody holds and the server issues the new link with signing_issue_token, as every send does.
--    A signer still waiting for their turn has no link and gets none.
--  * Each hand-off is a `handed_off` event on the signer (who, to whom, by whom, why; the reason through private.redact_text), followed by
--    the new link's `sent` event, so reminders and the email state count from the new person. The certificate prints it (src/lib/signing).
--    Audited (signing.handed_off, actor null; signing.signer_replaced, actor the member; ids only). The sender is told in the app when the
--    signer hands it on.
--  * Refused: an email already on the request (SG015), a team member's address (SG011, as at send), a partner's own document (SG014: the
--    signer must be the partner's current person, Task 94c), the 4th hand-off of one place (SG016, 3 [A]), a request or signer no longer
--    open (SG005), a signer whose turn has not come (SG009, signing_open), and a malformed name, email or reason (22023).

alter table public.signing_events drop constraint signing_events_kind_check;
alter table public.signing_events add constraint signing_events_kind_check
  check (kind in ('sent', 'link_sent', 'email_sent', 'email_blocked', 'email_unknown', 'viewed', 'opened', 'consented', 'signed', 'reminded',
                  'paper_requested', 'declined', 'voided', 'in_person_started', 'fields_filled', 'expired', 'downloaded', 'tamper_detected',
                  'handed_off'));

-- ---------------------------------------------------------------- helpers

-- Whether a request is a partner's own document (Task 94c): the newest agreement or W-9 a partner points at, or any request made from one
-- of the program's partner templates (a superseded one stays a partner document).
create function private.signing_partner_document(p_client_id bigint, p_request_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from public.partners p where p.client_id = p_client_id and p_request_id in (p.agreement_request_id, p.w9_request_id))
      or exists (select 1 from public.signing_requests q join public.partner_programs g on g.client_id = q.client_id
                 where q.id = p_request_id and q.client_id = p_client_id
                   and q.template_id in (g.agreement_template_id, g.w9_template_id, g.unpaid_agreement_template_id));
$$;
revoke execute on function private.signing_partner_document(bigint, bigint) from public, anon, authenticated, service_role;

-- The checks for the person a signer's place goes to, and the handed_off event's detail. `s` is the locked signer row.
create function private.signing_hand_check(s public.signing_signers, p_name text, p_email text, p_reason text) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  v_name text := btrim(p_name);
  v_email text := btrim(p_email);
  v_reason text := btrim(p_reason);
begin
  if private.signing_partner_document(s.client_id, s.request_id) then
    raise exception 'This is a partner''s own document: it cannot be handed to someone else.' using errcode = 'SG014';
  end if;
  if (select count(*) from public.signing_events e where e.signer_id = s.id and e.kind = 'handed_off') >= 3 then -- [A]
    raise exception 'This place was handed on too many times.' using errcode = 'SG016';
  end if;
  if v_name is null or char_length(v_name) not between 1 and 200 or v_name ~ '[[:cntrl:]]' then
    raise exception 'a signer needs a name' using errcode = '22023';
  end if;
  -- as at send: ASCII-printable only, so no address only looks like another one
  if v_email is null or char_length(v_email) > 320 or v_email !~ '^[!-~]+$'
     or v_email !~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+\.[^@[:space:][:cntrl:]]+$' then
    raise exception 'not an email address' using errcode = '22023';
  end if;
  if v_reason is null or char_length(v_reason) not between 1 and 500 or regexp_replace(v_reason, '[\t\n\r]', '', 'g') ~ '[[:cntrl:]]' then
    raise exception 'give a reason in 500 characters or fewer' using errcode = '22023';
  end if;
  if private.signing_member_email(s.client_id, v_email) then
    raise exception 'Choose them as a team member: a team member signs from their own email link.' using errcode = 'SG011';
  end if;
  if exists (select 1 from public.signing_signers x where x.request_id = s.request_id and lower(btrim(x.email)) = lower(v_email)) then
    raise exception 'This person is already on this document.' using errcode = 'SG015';
  end if;
  return jsonb_build_object('from_name', s.name, 'from_email', s.email, 'to_name', private.redact_text(v_name), 'to_email', v_email,
                            'reason', left(private.redact_text(v_reason), 500));
end;
$$;
revoke execute on function private.signing_hand_check(public.signing_signers, text, text, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the signer hands it on (the signer link's route, service role)

-- The signer whose turn it is (signing_open: SG009 out of turn, SG005 not open) hands their place to p_name / p_email with p_reason; the
-- server's new link (p_token_hash, 32 bytes) replaces theirs at once and lasts as long as theirs did, at least a day. Returns its end.
create function public.signing_hand_off(p_client_id bigint, p_signer_id bigint, p_name text, p_email text, p_reason text, p_token_hash bytea,
                                        p_ip text, p_user_agent text) returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
  r public.signing_requests;
  v_detail jsonb;
  v_until timestamptz := greatest(s.expires_at, now() + interval '1 day 1 minute');
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  v_detail := private.signing_hand_check(s, p_name, p_email, p_reason) || jsonb_build_object('by', 'signer', 'by_name', coalesce(s.name, s.email));
  update public.signing_signers x
  set name = btrim(p_name), email = btrim(p_email), contact_id = null, user_id = null, status = 'sent', token_hash = p_token_hash,
      expires_at = v_until, in_person_token_hash = null, in_person_expires_at = null, in_person_host = null
  where x.id = s.id;
  perform private.signing_event(p_client_id, s.id, 'handed_off', p_ip, p_user_agent, s.email, v_detail);
  perform private.signing_event(p_client_id, s.id, 'sent', null, null, btrim(p_email));
  select * into r from public.signing_requests x where x.id = s.request_id;
  perform private.signing_alert(r, left(coalesce(s.name, s.email, 'A signer') || ' handed "' || r.title || '" to ' || btrim(p_name) || '.', 300),
                                'handed_off:' || (select count(*) from public.signing_events e where e.signer_id = s.id and e.kind = 'handed_off'));
  perform private.audit(c.agency_id, p_client_id, 'signing.handed_off', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', s.id, 'by', 'signer'), null)
  from public.clients c where c.id = p_client_id;
  return v_until;
end;
$$;
revoke execute on function public.signing_hand_off(bigint, bigint, text, text, text, bytea, text, text) from public, anon, authenticated;
grant execute on function public.signing_hand_off(bigint, bigint, text, text, text, bytea, text, text) to service_role;

-- ---------------------------------------------------------------- the sender replaces a signer (members, MFA)

-- The request's sender, an owner or an admin (CR007 for other staff) replaces a signer who has not signed, on an open request (SG005).
-- {"current": true, "expires_at"} when it was the signer whose turn it is: their link died and the server now issues the new person's
-- link and emails it (the action); {"current": false} for a signer still waiting for their turn.
create function public.signing_replace_signer(p_client_id bigint, p_signer_id bigint, p_name text, p_email text, p_reason text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s public.signing_signers;
  r public.signing_requests;
  v_current boolean;
  v_by text;
  v_detail jsonb;
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  select * into s from public.signing_signers x where x.id = p_signer_id and x.client_id = p_client_id for update;
  if s.id is null then
    raise exception 'signer not found' using errcode = '42501';
  end if;
  select * into r from public.signing_requests x where x.id = s.request_id;
  if r.sent_by is distinct from (select auth.uid()) and not private.is_client_admin(p_client_id) then
    raise exception 'Only owners, admins or the sender can replace a signer.' using errcode = 'CR007';
  end if;
  if r.status not in ('sent', 'viewed', 'partly_signed') or s.status not in ('waiting', 'sent', 'viewed', 'consented')
     or (s.status <> 'waiting' and s.expires_at <= now())
     or exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is not null) then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  select coalesce(left(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), 200), u.email) into v_by from auth.users u where u.id = (select auth.uid());
  v_current := s.status <> 'waiting';
  v_detail := private.signing_hand_check(s, p_name, p_email, p_reason)
              || jsonb_build_object('by', 'sender', 'by_name', coalesce(v_by, 'A team member'), 'by_user', (select auth.uid()));
  update public.signing_signers x
  set name = btrim(p_name), email = btrim(p_email), contact_id = null, user_id = null,
      status = case when v_current then 'sent' else 'waiting' end,
      token_hash = case when v_current then sha256(extensions.gen_random_bytes(32)) end,
      in_person_token_hash = null, in_person_expires_at = null, in_person_host = null
  where x.id = s.id;
  perform private.signing_event(p_client_id, s.id, 'handed_off', null, null, s.email, v_detail);
  if v_current then
    perform private.signing_event(p_client_id, s.id, 'sent', null, null, btrim(p_email));
  end if;
  perform private.audit(c.agency_id, p_client_id, 'signing.signer_replaced', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', s.id, 'by', 'sender'), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return jsonb_build_object('current', v_current) || case when v_current then jsonb_build_object('expires_at', s.expires_at) else '{}'::jsonb end;
end;
$$;
revoke execute on function public.signing_replace_signer(bigint, bigint, text, text, text) from public, anon;
grant execute on function public.signing_replace_signer(bigint, bigint, text, text, text) to authenticated;
