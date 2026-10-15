-- Task 92-6 fix round 1 (task-92-6-review.md). 20261015180740_partner_carries.sql stays as committed; every changed function is re-created
-- from its newest body (there), grants restated, no overloads.
--  * I1: a partner whose contact already holds a number of the kind they give (a funding file's SSN) could never sign the W-9. Now, when
--    the last 4 the partner typed are that number's, partner_tin_save links it as the one the partner gave (partners.tin_value_id), leaves
--    the stored number as it is, logs 'confirm' from the partner portal and audits partner.tin_saved {kind, matched}, and answers 'saved'.
--    Another number of that kind still answers 'on_file' and is never replaced. (The full number cannot be compared in the database, and
--    the service role cannot read the vault's sealed bytes: only vault_open, for members with a reason and a fresh code, hands them out.
--    The contact is already the signed-in person's own, by email.)
--  * I2: the partner's own contact is marked by a transaction-local setting that partner_document_send sets around its insert only, in
--    place of source = 'Partner', so a lead staff label "Partner" still emits contact.created.
--  * m3: the former person's open request is read for update, so one signed meanwhile is not voided.

alter table public.vault_access_log drop constraint vault_access_log_action_check;
alter table public.vault_access_log add constraint vault_access_log_action_check
  check (action in ('view', 'download', 'reveal', 'upload', 'replace', 'dispose', 'failed_attempt', 'legal_hold', 'confirm'));

drop trigger engine_contact_created on public.contacts;
create trigger engine_contact_created after insert on public.contacts
  for each row when (new.imported_at is null and coalesce(current_setting('trifecta.partner_contact', true), '') <> 'on')
  execute function private.engine_contact_events();

-- As in 20261015180740_partner_carries.sql, marking its contact insert (I2) and locking the open request (m3).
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
      -- fix round 1 (I2): marks this insert only, so the contact.created trigger skips the partner's own contact
      perform set_config('trifecta.partner_contact', 'on', true);
      insert into public.contacts (client_id, first_name, last_name, email, source, tags)
      values (p_client_id, split_part(btrim(v_user.name), ' ', 1),
              nullif(btrim(substr(btrim(v_user.name), char_length(split_part(btrim(v_user.name), ' ', 1)) + 1)), ''), v_user.email, 'Partner',
              array['partner'])
      returning id into v_contact;
      perform set_config('trifecta.partner_contact', '', true);
    end if;
  end if;
  -- one open request per document and signer; C49: one still open to a former person is voided, so only the new person's can be signed
  v_last := case p_kind when 'agreement' then v_partner.agreement_request_id else v_partner.w9_request_id end;
  select q.* into v_open from public.signing_requests q where q.id = v_last and q.status in ('sent', 'viewed', 'partly_signed')
  for update; -- m3: a request signed meanwhile is not seen as open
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

-- As in 20261015180740_partner_carries.sql, linking the same number already on file (I1).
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
  v_file public.vault_values;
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
  -- C42: on file once the partner gave one
  if exists (select 1 from public.vault_values v
             where v.client_id = v_partner.client_id and v.contact_id = v_partner.contact_id and v.disposed_at is null
               and v.id = v_partner.tin_value_id
               and exists (select 1 from private.vault_secrets s where s.value_id = v.id)) then
    return 'on_file';
  end if;
  -- the portal never replaces a number of that kind it was not given (a funding file's). Fix round 1 (I1): when its last 4 are the ones the
  -- partner typed, it is theirs, and the partner records it as the one it gave; the stored number is left as it is
  select v.* into v_file from public.vault_values v
  where v.client_id = v_partner.client_id and v.contact_id = v_partner.contact_id and v.kind = p_kind and v.disposed_at is null
    and exists (select 1 from private.vault_secrets s where s.value_id = v.id);
  if v_file.id is not null then
    if v_file.last4 is distinct from p_last4 then
      return 'on_file';
    end if;
    update public.partners x set tin_value_id = v_file.id where x.id = v_partner.id;
    insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action, source)
    values (v_partner.client_id, null, 'value', v_file.id, 'confirm', 'partner_portal');
    perform private.audit(c.agency_id, c.id, 'partner.tin_saved', 'partner', v_partner.id::text, null,
                          jsonb_build_object('kind', p_kind, 'matched', true), null)
    from public.clients c where c.id = v_partner.client_id;
    return 'saved';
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

-- ---------------------------------------------------------------- function grants (restated)

revoke execute on function public.partner_document_send(bigint, bigint, text, timestamptz) from public, anon, service_role;
grant execute on function public.partner_document_send(bigint, bigint, text, timestamptz) to authenticated;
revoke execute on function public.partner_tin_save(text, bytea, bigint, text, text, bytea, bytea, text) from public, anon, authenticated;
grant execute on function public.partner_tin_save(text, bytea, bigint, text, text, bytea, bytea, text) to service_role;
