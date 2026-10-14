-- Task 94c (Rulings EN181, EN182; spec: ledger design/partner-portal-spec.md §10): the partner agreement and the W-9.
--  * partner_programs.agreement_template_id / w9_template_id: the client's own signing templates for each (owners and admins choose them).
--  * partners.contact_id: the e-sign signer (each partner's sign-in person is a contact of the client); agreement_request_id /
--    w9_request_id: the newest signing request of each. A document's state is read from the request and its signer, never stored twice.
--  * The taxpayer ID (TIN) is a vault value (ssn or ein) on that contact, sealed by the server before it reaches the database. Only the
--    last 4 are ever stored in the open; the vault's own vault_open (vault power, a reason, MFA in the last 5 minutes, logged) opens it.
--    It is never a signing field, an engine event, a message, an audit value or a timeline entry: partner_tin_save audits the kind only.
--  * No signing or vault function is re-created: partner_document_send calls signing_create_from_template as it is (the member's own
--    checks: client access, aal2), and partner_tin_save writes the vault's tables the way vault_value_set does, for a partner, who has no
--    CRM login (the access log's user is null, as the document link's uploads).
-- Codes: PT007 the program has no template for this document yet; PT008 one is still waiting to be signed.

-- ---------------------------------------------------------------- columns

alter table public.partner_programs
  add column agreement_template_id bigint,
  add column w9_template_id bigint,
  add constraint partner_programs_agreement_template_fkey foreign key (client_id, agreement_template_id)
    references public.signing_templates (client_id, id) on delete set null (agreement_template_id),
  add constraint partner_programs_w9_template_fkey foreign key (client_id, w9_template_id)
    references public.signing_templates (client_id, id) on delete set null (w9_template_id);
create index partner_programs_agreement_template_idx on public.partner_programs (client_id, agreement_template_id);
create index partner_programs_w9_template_idx on public.partner_programs (client_id, w9_template_id);

alter table public.partners
  add column contact_id bigint,
  add column agreement_request_id bigint,
  add column w9_request_id bigint,
  add constraint partners_contact_fkey foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete set null (contact_id),
  add constraint partners_agreement_request_fkey foreign key (client_id, agreement_request_id)
    references public.signing_requests (client_id, id) on delete set null (agreement_request_id),
  add constraint partners_w9_request_fkey foreign key (client_id, w9_request_id)
    references public.signing_requests (client_id, id) on delete set null (w9_request_id);
create index partners_contact_idx on public.partners (client_id, contact_id);
create index partners_agreement_request_idx on public.partners (client_id, agreement_request_id);
create index partners_w9_request_idx on public.partners (client_id, w9_request_id);

-- ---------------------------------------------------------------- staff

-- Chooses the program's two templates (owners and admins, after MFA). Each is a live template of this client, or none (22023 otherwise).
create function public.partner_documents_save(p_client_id bigint, p_agreement_template_id bigint, p_w9_template_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_before public.partner_programs;
begin
  perform private.require_client_admin(p_client_id);
  select * into v_before from public.partner_programs p where p.client_id = p_client_id for update;
  if not found then
    raise exception 'Start the partner program first.' using errcode = 'PT001';
  end if;
  if exists (select 1 from unnest(array[p_agreement_template_id, p_w9_template_id]) x (id)
             where x.id is not null
               and not exists (select 1 from public.signing_templates t where t.id = x.id and t.client_id = p_client_id and t.archived_at is null)) then
    raise exception 'not a template of this client' using errcode = '22023';
  end if;
  update public.partner_programs p set agreement_template_id = p_agreement_template_id, w9_template_id = p_w9_template_id where p.id = v_before.id;
  if (v_before.agreement_template_id, v_before.w9_template_id) is distinct from (p_agreement_template_id, p_w9_template_id) then
    perform private.audit(c.agency_id, c.id, 'partner.documents_set', 'partner_program', v_before.id::text,
                          jsonb_build_object('agreement_template_id', v_before.agreement_template_id, 'w9_template_id', v_before.w9_template_id),
                          jsonb_build_object('agreement_template_id', p_agreement_template_id, 'w9_template_id', p_w9_template_id), (select auth.uid()))
    from public.clients c where c.id = p_client_id;
  end if;
end;
$$;

-- Sends the agreement or the W-9 to the partner (owners and admins, after MFA): the program's template for it (PT007 when none), through
-- signing_create_from_template to the partner's contact, which is found by the sign-in person's email or made (source "Partner", tag
-- partner; an existing contact is never changed). PT004 for a paused partner; PT008 while the last one is still open. Returns the request;
-- the server then issues the signer's link and emails it (as every send).
create function public.partner_document_send(p_client_id bigint, p_partner_id bigint, p_kind text, p_expires_at timestamptz) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_partner public.partners;
  v_user public.partner_users;
  v_template bigint;
  v_last bigint;
  v_contact bigint;
  v_request bigint;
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
    raise exception 'This partner is paused.' using errcode = 'PT004';
  end if;
  select case p_kind when 'agreement' then p.agreement_template_id else p.w9_template_id end into v_template
  from public.partner_programs p where p.client_id = p_client_id;
  if v_template is null then
    raise exception 'Choose the partner documents in Program settings first.' using errcode = 'PT007';
  end if;
  v_last := case p_kind when 'agreement' then v_partner.agreement_request_id else v_partner.w9_request_id end;
  if exists (select 1 from public.signing_requests q where q.id = v_last and q.status in ('sent', 'viewed', 'partly_signed')) then
    raise exception 'This document is still waiting to be signed.' using errcode = 'PT008';
  end if;

  v_contact := v_partner.contact_id;
  if v_contact is null then
    select u.* into v_user from public.partner_users u where u.client_id = p_client_id and u.partner_id = p_partner_id order by u.id limit 1;
    if not found then
      raise exception 'Nobody signs in for this partner.' using errcode = 'P0002';
    end if;
    select k.id into v_contact from public.contacts k where k.client_id = p_client_id and k.email_key = v_user.email order by k.id limit 1;
    if v_contact is null then
      insert into public.contacts (client_id, first_name, last_name, email, source, tags)
      values (p_client_id, split_part(btrim(v_user.name), ' ', 1),
              nullif(btrim(substr(btrim(v_user.name), char_length(split_part(btrim(v_user.name), ' ', 1)) + 1)), ''), v_user.email, 'Partner',
              array['partner'])
      returning id into v_contact;
    end if;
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

-- ---------------------------------------------------------------- the partner side (service role)

-- One document's state for its partner's contact (partner_documents_read).
create function private.partner_document_state(p_client_id bigint, p_contact_id bigint, p_request_id bigint) returns jsonb
language sql stable set search_path = ''
as $$
  select coalesce(
    (select jsonb_build_object(
       'state', case when x.status = 'signed' then 'signed'
                     when x.status in ('sent', 'viewed', 'consented') and x.expires_at > now() then 'to_sign'
                     when x.status = 'waiting' then 'not_sent'
                     else 'closed' end,
       'signed_at', x.signed_at, 'signer_id', x.id, 'expires_at', x.expires_at)
     from public.signing_signers x
     where x.client_id = p_client_id and x.request_id = p_request_id and x.contact_id = p_contact_id
     order by x.position limit 1),
    '{"state": "not_sent"}'::jsonb);
$$;

-- The signed-in partner's documents, or null (unknown, expired, paused, another program's session, a client in Deleted). Each document's
-- state for the partner: not_sent, to_sign (their turn, link not expired), signed (with the day) or closed (declined, voided, expired, paper
-- asked); the signer and the link's end, for the server to issue a fresh link. tin: 'ssn' or 'ein' when one is on file, never a digit.
create function public.partner_documents_read(p_code text, p_session_hash bytea) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'client_id', x.client_id,
    'contact_id', x.contact_id,
    'agreement', (select private.partner_document_state(x.client_id, x.contact_id, x.agreement_request_id)),
    'w9', (select private.partner_document_state(x.client_id, x.contact_id, x.w9_request_id)),
    'tin', (select v.kind from public.vault_values v
            where v.client_id = x.client_id and v.contact_id = x.contact_id and v.kind in ('ssn', 'ein') and v.disposed_at is null
              and exists (select 1 from private.vault_secrets s where s.value_id = v.id)
            order by v.updated_at desc limit 1))
  from public.partner_sessions s
  join public.partner_programs p on p.client_id = s.client_id
  join public.clients c on c.id = s.client_id
  join public.partner_users u on u.client_id = s.client_id and u.id = s.partner_user_id
  join public.partners x on x.client_id = u.client_id and x.id = u.partner_id
  where s.id_hash = p_session_hash and p.code = p_code and s.expires_at > now() and x.status = 'active' and c.deleted_at is null;
$$;

-- The W-9's taxpayer ID from the partner's portal, sealed by the server under the vault's value context (client, contact, kind). Only
-- after the W-9 was sent ('not_ready' before), only onto the session's own partner's contact ('none' otherwise, the same for every other
-- case), and only once: 'on_file' when an SSN or EIN is already stored (staff with the vault power replace it on the contact, FR20).
-- 22023 for a kind other than ssn or ein, or a last4 that is not 4 digits; 55000 under a legal hold. Writes the value, its secret and the
-- access log's upload row (no user: the portal), and audits the kind only.
create function public.partner_tin_save(p_code text, p_session_hash bytea, p_contact_id bigint, p_kind text, p_last4 text, p_ciphertext bytea,
  p_wrapped_key bytea, p_kek_version text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_partner public.partners;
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
  if not found or v_partner.contact_id is distinct from p_contact_id then
    return 'none';
  end if;
  if v_partner.w9_request_id is null then
    return 'not_ready';
  end if;
  if exists (select 1 from public.vault_values v
             where v.client_id = v_partner.client_id and v.contact_id = v_partner.contact_id and v.kind in ('ssn', 'ein') and v.disposed_at is null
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
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action)
  values (v_partner.client_id, null, 'value', v_id, v_action);
  perform private.audit(c.agency_id, c.id, 'partner.tin_saved', 'partner', v_partner.id::text, null, jsonb_build_object('kind', p_kind), null)
  from public.clients c where c.id = v_partner.client_id;
  return 'saved';
end;
$$;

-- ---------------------------------------------------------------- function grants

revoke execute on function private.partner_document_state(bigint, bigint, bigint) from public, anon, authenticated, service_role;
revoke execute on function public.partner_documents_save(bigint, bigint, bigint) from public, anon, service_role;
revoke execute on function public.partner_document_send(bigint, bigint, text, timestamptz) from public, anon, service_role;
grant execute on function public.partner_documents_save(bigint, bigint, bigint) to authenticated;
grant execute on function public.partner_document_send(bigint, bigint, text, timestamptz) to authenticated;
revoke execute on function public.partner_documents_read(text, bytea) from public, anon, authenticated;
revoke execute on function public.partner_tin_save(text, bytea, bigint, text, text, bytea, bytea, text) from public, anon, authenticated;
grant execute on function public.partner_documents_read(text, bytea) to service_role;
grant execute on function public.partner_tin_save(text, bytea, bigint, text, text, bytea, bytea, text) to service_role;
