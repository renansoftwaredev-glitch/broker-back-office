-- Task 92-6, partner data and abuse carries (task-92-plan.md; reviews task-94b-review.md, task-94b-re-review-1.md, task-94c-review.md,
-- task-94c-re-review-1.md). Every changed function is re-created from its newest body (named above each), grants restated, no overloads.
--  * C36: a partner's public link and their own form count apart (20 an hour each), so link spam never blocks the partner's form.
--  * C37: a referral's first, last and business names refuse an SSN or a card number (CR020), as the notes do.
--  * C39: private.referral_consent's opt-out guard reads the newest MARKETING row per channel, as the send gate does.
--  * C40: referrals.submit_ip keeps the link submitter's address for the 5-an-hour limit; owner_ip becomes the confirmer's, as before.
--  * C42: partners.tin_value_id records the taxpayer ID the partner gave. The portal reads that one, and the partner can give another kind
--    than a number already in the file (a funding client's SSN); the portal never replaces a number of the same kind it was not given.
--  * C43: partner_portal_try counts a session's Sign and taxpayer ID posts: 10 in 15 minutes (the app refuses the 11th).
--  * C45: a taxpayer ID is saved only while the W-9 waits for the person's signature.
--  * C47: a partner's contact (source Partner, made by partner_document_send) emits no contact.created or tag event: it is not a lead.
--  * C48: vault_access_log.source 'partner_portal' marks the portal's saves, so the owners' log says "Partner portal", not "Client link".
--  * C49: sending a document to the partner's new person voids the one still open to the former person.

-- ---------------------------------------------------------------- columns

alter table public.referrals add column submit_ip text check (char_length(submit_ip) <= 100);
-- an unconfirmed link referral's owner_ip is still its submitter's; only the last hour counts
update public.referrals x set submit_ip = x.owner_ip where x.source = 'link' and x.owner_consent_at is null;
drop index public.referrals_link_ip_idx;
create index referrals_link_submit_ip_idx on public.referrals (submit_ip, created_at) where source = 'link';

create trigger reject_sensitive_first_name before insert or update of first_name on public.referrals
  for each row execute function private.reject_sensitive('first_name');
create trigger reject_sensitive_last_name before insert or update of last_name on public.referrals
  for each row execute function private.reject_sensitive('last_name');
create trigger reject_sensitive_business_name before insert or update of business_name on public.referrals
  for each row execute function private.reject_sensitive('business_name');

alter table public.partners
  add column tin_value_id bigint,
  add constraint partners_tin_value_fkey foreign key (client_id, tin_value_id)
    references public.vault_values (client_id, id) on delete set null (tin_value_id);
create index partners_tin_value_idx on public.partners (client_id, tin_value_id);
-- a partner that saved its taxpayer ID through the portal before this column: the newest number on its contact
update public.partners x
set tin_value_id = (select v.id from public.vault_values v
                    where v.client_id = x.client_id and v.contact_id = x.contact_id and v.kind in ('ssn', 'ein') and v.disposed_at is null
                    order by v.updated_at desc limit 1)
where exists (select 1 from public.audit_log a where a.client_id = x.client_id and a.action = 'partner.tin_saved' and a.object_id = x.id::text);

-- ponytail: a counter on the session row, not a table of tries: one atomic update, nothing to trim
alter table public.partner_sessions add column tries int not null default 0, add column tries_from timestamptz;

-- null: as user_id says (a member, or the client's document link)
alter table public.vault_access_log add column source text check (source in ('partner_portal'));

drop trigger engine_contact_created on public.contacts;
create trigger engine_contact_created after insert on public.contacts
  for each row when (new.imported_at is null and new.source is distinct from 'Partner') execute function private.engine_contact_events();

-- ---------------------------------------------------------------- functions

-- As in 20261014205813_partner_referrals_review.sql, reading marketing rows only (C39).
create or replace function private.referral_consent(p_client_id bigint, p_contact_id bigint, p_referral_id bigint, p_evidence jsonb) returns void
language sql set search_path = ''
as $$
  insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
  select p_client_id, p_contact_id, ch, 'marketing', 'granted', 'partner_referral',
         (jsonb_build_object('referral_id', p_referral_id) || coalesce(p_evidence, '{}'::jsonb))::text
  from unnest(array['email', 'voice']) as ch
  where p_contact_id is not null
    and (select x.status from public.consents x where x.client_id = p_client_id and x.contact_id = p_contact_id and x.channel = ch and x.purpose = 'marketing'
         order by x.captured_at desc, x.id desc limit 1) is distinct from 'revoked';
$$;
revoke execute on function private.referral_consent(bigint, bigint, bigint, jsonb) from public, anon, authenticated, service_role;

-- As in 20261014215625_partner_fix_round.sql, with the link and the form counted apart (C36) and submit_ip (C40).
create or replace function public.partner_referral_submit(p_code text, p_session_hash bytea, p_ref_code text, p_referral jsonb, p_consent jsonb, p_confirm_hash bytea)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_program public.partner_programs;
  v_partner public.partners;
  v_user public.partner_users;
  v_source text;
  v_ip text := left(nullif(btrim(p_consent ->> 'ip'), ''), 100);
  v_email text := lower(btrim(p_referral ->> 'email'));
  v_phone text := btrim(p_referral ->> 'phone');
  v_first text := btrim(p_referral ->> 'first_name');
  v_last text := btrim(p_referral ->> 'last_name');
  v_business text := btrim(p_referral ->> 'business_name');
  v_purpose text := btrim(p_referral ->> 'purpose');
  v_notes text := nullif(btrim(p_referral ->> 'notes'), '');
  v_contact bigint;
  v_company bigint;
  v_deal bigint;
  v_pipeline bigint;
  v_stage bigint;
  v_referral bigint;
  v_gate jsonb;
  v_owner_mail boolean := false;
begin
  if v_email is null or char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
     or v_phone is null or v_phone !~ '^\+1[2-9][0-9]{9}$' then
    raise exception 'invalid referral' using errcode = '22023';
  end if;
  select p.* into v_program from public.partner_programs p join public.clients c on c.id = p.client_id
  where p.code = p_code and c.deleted_at is null;
  if not found then
    return jsonb_build_object('result', 'none');
  end if;
  if p_session_hash is not null then
    v_source := 'form';
    select u.* into v_user from public.partner_sessions s
    join public.partner_users u on u.client_id = s.client_id and u.id = s.partner_user_id
    where s.id_hash = p_session_hash and s.client_id = v_program.client_id and s.expires_at > now();
    select x.* into v_partner from public.partners x
    where x.client_id = v_program.client_id and x.id = v_user.partner_id and x.status = 'active'
    for update;
  else
    v_source := 'link';
    select x.* into v_partner from public.partners x
    where x.client_id = v_program.client_id and x.ref_code = p_ref_code and x.status = 'active'
    for update;
    select u.* into v_user from public.partner_users u where u.client_id = v_partner.client_id and u.partner_id = v_partner.id order by u.id limit 1;
  end if;
  if v_partner.id is null then
    return jsonb_build_object('result', 'none');
  end if;
  -- the partner row's lock makes the count and the insert one step per partner
  -- C36: the link and the partner's own form count apart, so posts on the public link never block the partner's form
  if (select count(*) from public.referrals r where r.client_id = v_partner.client_id and r.partner_id = v_partner.id and r.source = v_source
      and r.created_at > now() - interval '1 hour') >= 20
     or (v_source = 'link' and (select count(*) from public.referrals r where r.source = 'link' and r.submit_ip = coalesce(v_ip, 'unknown')
                                and r.created_at > now() - interval '1 hour') >= 5) then
    return jsonb_build_object('result', 'limited');
  end if;

  select k.id into v_contact from public.contacts k where k.client_id = v_partner.client_id and k.email_key = v_email order by k.id limit 1;
  if v_contact is null then
    select k.id into v_contact from public.contacts k where k.client_id = v_partner.client_id and k.phone = v_phone order by k.id limit 1;
  end if;

  if v_contact is not null then
    -- an existing contact is never changed and gets no email: the referral waits as a claim. submit_ip: the link's address, for its limit (C40).
    insert into public.referrals (client_id, partner_id, partner_user_id, source, contact_id, first_name, last_name, business_name, purpose, notes,
                                  outcome, consent_version, consent_sha256, owner_ip, owner_user_agent, submit_ip)
    values (v_partner.client_id, v_partner.id, case when v_source = 'form' then v_user.id end, v_source, v_contact, v_first, v_last, v_business,
            v_purpose, v_notes, 'existing_contact', p_consent ->> 'version', p_consent ->> 'sha256',
            case when v_source = 'link' then coalesce(v_ip, 'unknown') end,
            case when v_source = 'link' then left(p_consent ->> 'user_agent', 500) end,
            case when v_source = 'link' then coalesce(v_ip, 'unknown') end)
    returning id into v_referral;
    perform private.engine_emit(v_partner.client_id, 'referral.received', 'contact', v_contact, v_contact,
                                jsonb_build_object('match', jsonb_build_object('source', v_source),
                                                   'vars', jsonb_build_object('partner', v_partner.name, 'partner_code', v_partner.code)));
    perform private.referral_alert(v_partner.client_id, v_referral,
                                   v_partner.name || ' referred ' || v_business || '. They are already a contact: decide the credit on Partners.',
                                   '/clients/' || v_partner.client_id || '/funding/partners');
  else
    select p.id into v_pipeline from public.pipelines p where p.client_id = v_partner.client_id and p.key = v_program.pipeline_keys[1];
    select s.id into v_stage from public.pipeline_stages s where s.pipeline_id = v_pipeline order by s.position, s.id limit 1;
    if v_stage is null then
      raise exception 'The program''s pipeline is missing.' using errcode = 'PD008';
    end if;
    insert into public.companies (client_id, name) values (v_partner.client_id, v_business) returning id into v_company;
    insert into public.contacts (client_id, company_id, first_name, last_name, email, phone, source, tags)
    values (v_partner.client_id, v_company, v_first, v_last, v_email, v_phone, 'Partner referral', array['partner_referral'])
    returning id into v_contact;
    insert into public.opportunities (client_id, pipeline_id, stage_id, contact_id, company_id, name, custom)
    values (v_partner.client_id, v_pipeline, v_stage, v_contact, v_company, v_business, jsonb_build_object('use_of_funds', v_purpose))
    returning id into v_deal;
    if v_notes is not null then
      insert into public.activities (client_id, contact_id, opportunity_id, type, body)
      values (v_partner.client_id, v_contact, v_deal, 'note', jsonb_build_object('text', 'Note from partner ' || v_partner.name || ': ' || v_notes));
    end if;
    insert into public.referrals (client_id, partner_id, partner_user_id, source, contact_id, opportunity_id, first_name, last_name, business_name,
                                  purpose, notes, outcome, consent_version, consent_sha256, owner_ip, owner_user_agent, confirm_hash, confirm_expires_at,
                                  submit_ip)
    values (v_partner.client_id, v_partner.id, case when v_source = 'form' then v_user.id end, v_source, v_contact, v_deal, v_first, v_last,
            v_business, v_purpose, v_notes, 'created', p_consent ->> 'version', p_consent ->> 'sha256',
            case when v_source = 'link' then coalesce(v_ip, 'unknown') end, case when v_source = 'link' then left(p_consent ->> 'user_agent', 500) end,
            p_confirm_hash, case when p_confirm_hash is not null then now() + interval '14 days' end,
            case when v_source = 'link' then coalesce(v_ip, 'unknown') end)
    returning id into v_referral;
    if p_confirm_hash is not null then
      -- the confirmation is a requested transactional email (send anyway: a closed day does not hold it); the gate still refuses it on a
      -- counsel hold, a bounced address or Do not disturb
      v_gate := private.send_gate(v_partner.client_id, v_contact, 'email', 'transactional', null, 'referral_confirm', null, true, now());
      v_owner_mail := v_gate ->> 'decision' = 'send';
    end if;
    perform private.engine_emit(v_partner.client_id, 'referral.received', 'opportunity', v_deal, v_contact,
                                jsonb_build_object('match', jsonb_build_object('source', v_source),
                                                   'vars', jsonb_build_object('partner', v_partner.name, 'partner_code', v_partner.code)));
    perform private.referral_alert(v_partner.client_id, v_referral, v_partner.name || ' referred ' || v_business || '. Call the business owner soon.',
                                   '/clients/' || v_partner.client_id || '/opportunities/' || v_deal);
  end if;

  return jsonb_build_object('result', 'ok', 'referral_id', v_referral, 'client_id', v_partner.client_id, 'program', v_program.name,
                            'partner', v_partner.name, 'partner_to', v_user.email, 'partner_person', v_user.name, 'source', v_source,
                            'owner_to', case when v_owner_mail then v_email end, 'owner_first', v_first);
end;
$$;

-- As in 20261014215625_partner_fix_round.sql, voiding the former person's open request (C49).
create or replace function public.partner_document_send(p_client_id bigint, p_partner_id bigint, p_kind text, p_expires_at timestamptz) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_partner public.partners;
  v_user public.partner_users;
  v_template bigint;
  v_last bigint;
  v_contact bigint;
  v_request bigint;
  v_open public.signing_requests;
begin
  perform private.require_client_admin(p_client_id);
  if p_kind is null or p_kind not in ('agreement', 'w9') then
    raise exception 'the agreement or the W-9' using errcode = '22023';
  end if;
  select * into v_partner from public.partners x where x.client_id = p_client_id and x.id = p_partner_id for update;
  if not found then
    raise exception 'partner not found' using errcode = 'P0002';
  end if;
  if v_partner.status <> 'active' then
    raise exception 'This partner is paused.' using errcode = 'PD002';
  end if;
  if p_kind = 'w9' and not v_partner.earns_commission then
    raise exception 'This partner earns no commission, so no W-9 is asked for.' using errcode = 'PD009';
  end if;
  -- EN212: a partner who earns no commission signs the agreement without the pay clause
  select case when p_kind = 'w9' then p.w9_template_id when v_partner.earns_commission then p.agreement_template_id
              else p.unpaid_agreement_template_id end into v_template
  from public.partner_programs p where p.client_id = p_client_id;
  if v_template is null then
    raise exception 'Choose the partner documents first.' using errcode = 'PD003';
  end if;
  -- review I2: the signer is the contact of the current sign-in email; a stale one (the email changed) is replaced, never changed
  select u.* into v_user from public.partner_users u where u.client_id = p_client_id and u.partner_id = p_partner_id order by u.id limit 1;
  if not found then
    raise exception 'Nobody signs in for this partner.' using errcode = 'P0002';
  end if;
  v_contact := v_partner.contact_id;
  if v_contact is null or not exists (select 1 from public.contacts k where k.id = v_contact and k.email_key = v_user.email) then
    v_contact := null;
    select k.id into v_contact from public.contacts k where k.client_id = p_client_id and k.email_key = v_user.email order by k.id limit 1;
    if v_contact is null then
      insert into public.contacts (client_id, first_name, last_name, email, source, tags)
      values (p_client_id, split_part(btrim(v_user.name), ' ', 1),
              nullif(btrim(substr(btrim(v_user.name), char_length(split_part(btrim(v_user.name), ' ', 1)) + 1)), ''), v_user.email, 'Partner',
              array['partner'])
      returning id into v_contact;
    end if;
  end if;
  -- one open request per document and signer; C49: one still open to a former person is voided, so only the new person's can be signed
  v_last := case p_kind when 'agreement' then v_partner.agreement_request_id else v_partner.w9_request_id end;
  select q.* into v_open from public.signing_requests q where q.id = v_last and q.status in ('sent', 'viewed', 'partly_signed');
  if v_open.contact_id = v_contact then
    raise exception 'This document is still waiting to be signed.' using errcode = 'PD004';
  elsif v_open.id is not null then
    perform public.signing_void(p_client_id, v_open.id, 'Sent again to the partner''s new person.');
  end if;

  v_request := public.signing_create_from_template(p_client_id, v_template, v_contact, null, p_expires_at, null, true);
  update public.partners x
  set contact_id = v_contact,
      agreement_request_id = case when p_kind = 'agreement' then v_request else x.agreement_request_id end,
      w9_request_id = case when p_kind = 'w9' then v_request else x.w9_request_id end
  where x.id = p_partner_id;
  perform private.audit(c.agency_id, c.id, 'partner.document_sent', 'partner', p_partner_id::text, null,
                        jsonb_build_object('kind', p_kind, 'request_id', v_request), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return v_request;
end;
$$;

-- As in 20261014215625_partner_fix_round.sql, with the taxpayer ID the partner gave (C42).
create or replace function public.partner_documents_read(p_code text, p_session_hash bytea) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'client_id', x.client_id,
    'contact_id', x.contact_id,
    'earns_commission', x.earns_commission,
    'agreement', (select private.partner_document_state(x.client_id, x.contact_id, x.agreement_request_id, u.email)),
    'w9', case when x.earns_commission then (select private.partner_document_state(x.client_id, x.contact_id, x.w9_request_id, u.email)) end,
    'tin', case when x.earns_commission then
             (select v.kind from public.vault_values v join public.contacts k on k.client_id = v.client_id and k.id = v.contact_id
              where v.client_id = x.client_id and v.id = x.tin_value_id and v.contact_id = x.contact_id and v.disposed_at is null
                and k.email_key = u.email
                and exists (select 1 from private.vault_secrets s where s.value_id = v.id)) end)
  from public.partner_sessions s
  join public.partner_programs p on p.client_id = s.client_id
  join public.clients c on c.id = s.client_id
  join public.partner_users u on u.client_id = s.client_id and u.id = s.partner_user_id
  join public.partners x on x.client_id = u.client_id and x.id = u.partner_id
  where s.id_hash = p_session_hash and p.code = p_code and s.expires_at > now() and x.status = 'active' and c.deleted_at is null;
$$;

-- As in 20261014215625_partner_fix_round.sql, with the W-9 waiting (C45), the value the partner gave (C42) and the log's source (C48).
create or replace function public.partner_tin_save(p_code text, p_session_hash bytea, p_contact_id bigint, p_kind text, p_last4 text, p_ciphertext bytea,
  p_wrapped_key bytea, p_kek_version text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_partner public.partners;
  v_email text;
  v_id bigint;
  v_held boolean;
  v_action text := 'replace';
begin
  if p_kind is null or p_kind not in ('ssn', 'ein') or p_last4 is null or p_last4 !~ '^[0-9]{4}$' then
    raise exception 'an SSN or an EIN' using errcode = '22023';
  end if;
  select x.* into v_partner
  from public.partner_sessions s
  join public.partner_programs p on p.client_id = s.client_id
  join public.clients c on c.id = s.client_id
  join public.partner_users u on u.client_id = s.client_id and u.id = s.partner_user_id
  join public.partners x on x.client_id = u.client_id and x.id = u.partner_id
  where s.id_hash = p_session_hash and p.code = p_code and s.expires_at > now() and x.status = 'active' and c.deleted_at is null
  for update of x;
  select u.email into v_email
  from public.partner_sessions s join public.partner_users u on u.client_id = s.client_id and u.id = s.partner_user_id
  where s.id_hash = p_session_hash;
  if v_partner.id is null or v_partner.contact_id is distinct from p_contact_id or not v_partner.earns_commission
     -- review I2: only onto the contact of the person signed in
     or not exists (select 1 from public.contacts k where k.id = v_partner.contact_id and k.email_key = v_email) then
    return 'none';
  end if;
  -- C45: only while the W-9 waits for this person's signature (not before it is sent, nor after it was signed, declined, voided or expired)
  if v_partner.w9_request_id is null
     or private.partner_document_state(v_partner.client_id, v_partner.contact_id, v_partner.w9_request_id, v_email) ->> 'state' <> 'to_sign' then
    return 'not_ready';
  end if;
  -- C42: on file once the partner gave one; and the portal never replaces a number of that kind it was not given (a funding file's)
  if exists (select 1 from public.vault_values v
             where v.client_id = v_partner.client_id and v.contact_id = v_partner.contact_id and v.disposed_at is null
               and (v.id = v_partner.tin_value_id or v.kind = p_kind)
               and exists (select 1 from private.vault_secrets s where s.value_id = v.id)) then
    return 'on_file';
  end if;

  select v.id, v.legal_hold into v_id, v_held
  from public.vault_values v
  where v.client_id = v_partner.client_id and v.contact_id = v_partner.contact_id and v.kind = p_kind
  for update;
  if v_held then
    raise exception 'A vault item under legal hold cannot be changed.' using errcode = '55000';
  end if;
  if v_id is null then
    v_action := 'upload';
    insert into public.vault_values (client_id, contact_id, kind, last4, received_on, updated_by)
    values (v_partner.client_id, v_partner.contact_id, p_kind, p_last4, current_date, null)
    returning id into v_id;
  else
    update public.vault_values v set last4 = p_last4, received_on = current_date, updated_by = null, disposed_at = null where v.id = v_id;
  end if;
  insert into private.vault_secrets (client_id, value_id, wrapped_key, ciphertext, kek_version)
  values (v_partner.client_id, v_id, p_wrapped_key, p_ciphertext, p_kek_version)
  on conflict (value_id) do update set wrapped_key = excluded.wrapped_key, ciphertext = excluded.ciphertext, kek_version = excluded.kek_version;
  update public.partners x set tin_value_id = v_id where x.id = v_partner.id;
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action, source)
  values (v_partner.client_id, null, 'value', v_id, v_action, 'partner_portal');
  perform private.audit(c.agency_id, c.id, 'partner.tin_saved', 'partner', v_partner.id::text, null, jsonb_build_object('kind', p_kind), null)
  from public.clients c where c.id = v_partner.client_id;
  return 'saved';
end;
$$;

-- A Sign or taxpayer ID post from the portal (C43): true for the session's first 10 in 15 minutes, false after; null for no live session.
create function public.partner_portal_try(p_code text, p_session_hash bytea) returns boolean
language sql security definer set search_path = ''
as $$
  update public.partner_sessions s
  set tries = case when s.tries_from > now() - interval '15 minutes' then s.tries + 1 else 1 end,
      tries_from = case when s.tries_from > now() - interval '15 minutes' then s.tries_from else now() end
  from public.partner_programs p
  where s.id_hash = p_session_hash and p.code = p_code and p.client_id = s.client_id and s.expires_at > now()
  returning s.tries <= 10;
$$;

-- As in 20261010180450_funding_polish_fixes.sql, with the log's source (C48). The return type changes, so it is dropped first.
drop function public.vault_access_page(bigint, int, int);
create function public.vault_access_page(p_client_id bigint, p_offset int, p_limit int)
returns table (id bigint, created_at timestamptz, user_id uuid, action text, reason text, reason_text text, refusal text, item_kind text,
               item_class text, item_number bigint, deal_name text, contact_name text, source text)
language sql stable security invoker set search_path = ''
as $$
  with page as (
    select g.id, g.created_at, g.user_id, g.action, g.reason, g.reason_text, g.refusal, g.item_kind, g.item_id, g.source
    from public.vault_access_log g
    where g.client_id = p_client_id
    order by g.created_at desc, g.id desc
    offset greatest(coalesce(p_offset, 0), 0)
    limit least(greatest(coalesce(p_limit, 0), 0), 101)
  )
  select p.id, p.created_at, p.user_id, p.action, p.reason, p.reason_text, p.refusal, p.item_kind,
         coalesce(d.class, v.kind),
         case when d.id is not null then substring(d.file_name from '-([1-9][0-9]*)\.[a-z]+$')::bigint
              when v.id is not null
                then (select count(*) from public.vault_values x where x.client_id = v.client_id and x.kind = v.kind and x.id <= v.id) end,
         o.name,
         nullif(btrim(concat_ws(' ', k.first_name, k.last_name)), ''),
         p.source
  from page p
  left join public.vault_documents d on p.item_kind = 'document' and d.client_id = p_client_id and d.id = p.item_id
  left join public.vault_values v on p.item_kind = 'value' and v.client_id = p_client_id and v.id = p.item_id
  left join public.opportunities o on o.client_id = p_client_id and o.id = d.opportunity_id
  left join public.contacts k on k.client_id = p_client_id and k.id = coalesce(d.contact_id, v.contact_id)
  order by p.created_at desc, p.id desc
$$;

-- ---------------------------------------------------------------- function grants (restated)

revoke execute on function public.partner_document_send(bigint, bigint, text, timestamptz) from public, anon, service_role;
grant execute on function public.partner_document_send(bigint, bigint, text, timestamptz) to authenticated;
revoke execute on function public.vault_access_page(bigint, int, int) from public, anon;
grant execute on function public.vault_access_page(bigint, int, int) to authenticated;

revoke execute on function public.partner_referral_submit(text, bytea, text, jsonb, jsonb, bytea) from public, anon, authenticated;
revoke execute on function public.partner_documents_read(text, bytea) from public, anon, authenticated;
revoke execute on function public.partner_tin_save(text, bytea, bigint, text, text, bytea, bytea, text) from public, anon, authenticated;
revoke execute on function public.partner_portal_try(text, bytea) from public, anon, authenticated;
grant execute on function public.partner_referral_submit(text, bytea, text, jsonb, jsonb, bytea) to service_role;
grant execute on function public.partner_documents_read(text, bytea) to service_role;
grant execute on function public.partner_tin_save(text, bytea, bigint, text, text, bytea, bytea, text) to service_role;
grant execute on function public.partner_portal_try(text, bytea) to service_role;
