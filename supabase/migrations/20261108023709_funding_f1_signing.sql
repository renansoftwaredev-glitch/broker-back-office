-- Task F1-2d (funding spec revision 1.5, §12, §14.4, §18.2's F1-2d part; I12, M8, M11, M13, R2; rulings EN662, EN670): the application
-- signing. The applicant signs "Business funding application" inside the portal link's page, through Documents' own records and steps;
-- staff can send it to sign by email. Signing's own definers are untouched (signing_create, signing_start, signing_issue_token,
-- signing_consent, signing_complete and the rest are called as they are); the new definers sit beside them:
--  * signing_requests.purpose: null, or 'funding_application', set in the insert that makes the request (M13: never by a later update).
--  * signing_events kind 'portal': the first event of a request made in the portal, "Signed in the portal, no email sent" (m8), in place of
--    the 'sent' event that names the address an email went to (20261013144804_signing.sql:267). The kind list is re-created from its newest
--    (20261015033710_signing_handoff.sql) plus 'portal'.
--  * private.funding_application_request: the one insert of an application request, the link's or the staff's: the deal's contact signs (the
--    link's contact, EN662), one signer, a first link nobody holds until the server issues one, purpose set.
--  * public.link_application_document_begin and link_application_sign (service role, each finding the link through the one check,
--    private.document_link_take): the portal's original PDF begun as a pending contract on the deal (the route seals and stores it), then the
--    request made with no invite email queued and no reminders. Hash first (bar a): link_application_sign called without a document reuses
--    an unsigned application request of the deal whose document has the same SHA-256, or asks for the document; only then is one begun and
--    stored. A document begun before a reuse was found (two signs at once) is left pending, on no request, and the route removes it. In the
--    reuse case the route issues the new signer hash through signing_issue_token, so any link staff emailed for that request stops (M8).
--  * public.funding_application_send (members): the staff path, with signing_create's own checks (client access, MFA, the member's own fresh
--    upload; never wider: the vault-grant branch is not taken), plus a funding deal of the client that is open.
--  * private.signing_application_done (a trigger on signing_requests): once an application request is signed, by either path, the
--    application request of the deal's links for that contact ends done, so the portal's answers are refused after it (F1-2a).
--  * Retention (M11): private.vault_documents_retain and private.vault_deal_retain re-created from their newest bodies
--    (20261010020151_lenders.sql) with the original and signed copies of an application request kept as identity documents are (2 years
--    after the deal closes, or after receipt if later), never shortening a later date; every other contract keeps signing's rule (no date).
--  * E-records (bar h): a link that asks for the application never also asks the separate e_records authorization (signing's consent is the
--    record), and an application is never added to a link still asking it; existing records stay. private.document_requests_one_record.
-- Every definer: search_path ''; public ones revoked from public and anon (the service role's also from authenticated) and granted only to
-- the role named.

-- ---------------------------------------------------------------- 1. the request's purpose (M13), the portal's first event (m8)

alter table public.signing_requests add column purpose text check (purpose is null or purpose = 'funding_application');

alter table public.signing_events drop constraint signing_events_kind_check;
alter table public.signing_events add constraint signing_events_kind_check
  check (kind in ('sent', 'link_sent', 'email_sent', 'email_blocked', 'email_unknown', 'viewed', 'opened', 'consented', 'signed', 'reminded',
                  'paper_requested', 'declined', 'voided', 'in_person_started', 'fields_filled', 'expired', 'downloaded', 'tamper_detected',
                  'handed_off', 'portal'));

-- ---------------------------------------------------------------- 2. the one insert of an application request

-- The request on an open deal of this client, its contact the one signer: name and email read from the contact (I15 of Task 84a), a first
-- link that nobody holds until the server issues its token, the expiry in 1 to 60 days as signing_start checks it. The portal's (p_portal):
-- no reminders, the first event 'portal' with no address and no timeline line (the signature writes it); the staff's: reminders every 3
-- days [A] as signing's send form defaults, the first event 'sent' naming the address and the timeline's "Document sent for signature".
create function private.funding_application_request(p_client_id bigint, p_deal public.opportunities, p_document_id bigint, p_sha256 bytea,
  p_page_count int, p_expires_at timestamptz, p_sent_by uuid, p_portal boolean) returns public.signing_signers
language plpgsql set search_path = ''
as $$
declare
  k public.contacts;
  r public.signing_requests;
  s public.signing_signers;
  v_email text;
begin
  select * into k from public.contacts x where x.client_id = p_client_id and x.id = p_deal.contact_id;
  if k.id is null then
    raise exception 'contact not found' using errcode = '23503';
  end if;
  v_email := nullif(btrim(k.email), '');
  if v_email is null then
    raise exception 'This contact has no email address.' using errcode = 'SG001';
  end if;
  if octet_length(p_sha256) is distinct from 32 or p_page_count is null or p_page_count not between 1 and 100 then
    raise exception 'not a document' using errcode = '22023';
  end if;
  if p_expires_at is null or p_expires_at < now() + interval '1 day' or p_expires_at > now() + interval '60 days 1 hour' then
    raise exception 'a link lasts 1 to 60 days' using errcode = '22023';
  end if;
  insert into public.signing_requests (client_id, contact_id, opportunity_id, title, source, original_document_id, original_sha256, page_count,
                                       remind_every_days, sent_by, expires_in_days, purpose)
  values (p_client_id, k.id, p_deal.id, 'Business funding application', 'text', p_document_id, p_sha256, p_page_count,
          case when p_portal then 0 else 3 end, p_sent_by, greatest(1, least(60, floor(extract(epoch from p_expires_at - now()) / 86400)::int)),
          'funding_application')
  returning * into r;
  insert into public.signing_signers (client_id, request_id, position, contact_id, name, email, token_hash, expires_at, status)
  values (p_client_id, r.id, 1, k.id, left(nullif(btrim(concat_ws(' ', nullif(btrim(k.first_name), ''), nullif(btrim(k.last_name), ''))), ''), 200), v_email,
          sha256(extensions.gen_random_bytes(32)), p_expires_at, 'sent')
  returning * into s;
  if p_portal then
    perform private.signing_event(p_client_id, s.id, 'portal', null, null, null);
  else
    perform private.signing_event(p_client_id, s.id, 'sent', null, null, v_email);
    perform private.signing_timeline(r, 'sent', p_sent_by);
  end if;
  perform private.audit(c.agency_id, p_client_id, 'signing.sent', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', s.id, 'document_id', p_document_id, 'purpose', 'funding_application', 'portal', p_portal), p_sent_by)
  from public.clients c where c.id = p_client_id;
  return s;
end;
$$;
revoke execute on function private.funding_application_request(bigint, public.opportunities, bigint, bytea, int, timestamptz, uuid, boolean)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 3. the portal (service role)

-- The link's deal, locked, when this link may sign its application now: a funding client's, the link's contact's and open, with the
-- application asked and not yet signed. 22023 with a message the route reads: "not a funding file", "no open file", "already signed" or
-- "no application to sign".
create function private.link_application_check(p_client_id bigint, p_link public.document_links) returns public.opportunities
language plpgsql set search_path = ''
as $$
declare
  o public.opportunities;
begin
  if not exists (select 1 from public.clients c where c.id = p_client_id and c.pack_key = 'funding') then
    raise exception 'not a funding file' using errcode = '22023';
  end if;
  select * into o from public.opportunities x
  where x.client_id = p_client_id and x.id = p_link.opportunity_id and x.contact_id = p_link.contact_id and x.status = 'open'
  for update;
  if not found then
    raise exception 'no open file' using errcode = '22023';
  end if;
  if not exists (select 1 from public.document_requests r where r.client_id = p_client_id and r.link_id = p_link.id and r.kind = 'application' and r.status <> 'done') then
    if exists (select 1 from public.document_requests r where r.client_id = p_client_id and r.link_id = p_link.id and r.kind = 'application') then
      raise exception 'already signed' using errcode = '22023';
    end if;
    raise exception 'no application to sign' using errcode = '22023';
  end if;
  return o;
end;
$$;
revoke execute on function private.link_application_check(bigint, public.document_links) from public, anon, authenticated, service_role;

-- The portal's original: a pending contract on the deal and its contact (source signing: the server made it), its wrapped key and an upload
-- log row, as signing_document_begin starts a signed copy. The route seals the PDF under documentContext(id, 'contract') and puts it at
-- storage_path; link_application_sign stores it with the request.
create function public.link_application_document_begin(p_client_id bigint, p_token_hash bytea, p_size int, p_wrapped_key bytea, p_kek_version text)
returns table (id bigint, storage_path text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.document_links := private.document_link_take(p_client_id, p_token_hash);
  v_deal public.opportunities := private.link_application_check(p_client_id, v_link);
  v_n bigint;
  v_doc public.vault_documents;
begin
  if p_size is null or p_size not between 1 and 10485760 then -- MAX_PDF_BYTES
    raise exception 'not a document' using errcode = '22023';
  end if;
  select count(*) + 1 into v_n from public.vault_documents d
  where d.client_id = p_client_id and d.class = 'contract' and d.mime = 'application/pdf' and d.opportunity_id = v_deal.id;
  insert into public.vault_documents as d (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
  values (p_client_id, v_link.contact_id, v_deal.id, 'contract', 'contract-' || v_n || '.pdf', 'application/pdf', p_size, 'pending', 'signing',
          p_client_id || '/' || gen_random_uuid())
  returning * into v_doc;
  insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) values (p_client_id, v_doc.id, p_wrapped_key, p_kek_version);
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action) values (p_client_id, null, 'document', v_doc.id, 'upload');
  return query select v_doc.id, v_doc.storage_path;
end;
$$;
revoke execute on function public.link_application_document_begin(bigint, bytea, int, bytea, text) from public, anon, authenticated;
grant execute on function public.link_application_document_begin(bigint, bytea, int, bytea, text) to service_role;

-- The portal's signing request, with no invite email queued (I12): {request_id, signer_id, email, reused}. First an unsigned application
-- request of this deal whose document has this SHA-256, still open for the link's contact as its one signer, is reused (M8: the route then
-- issues it a new signer hash, and a link staff emailed for it stops). Else, without p_document_id, {"request_id": null}: hash first, so a
-- document is begun only when nothing is reused. Else the document begun for this link (pending, on the deal, on no request) is stored and
-- the request is made. The route issues the signer's token (signing_issue_token, 1 day, R2) and runs signing's own consent and sign steps.
create function public.link_application_sign(p_client_id bigint, p_token_hash bytea, p_document_id bigint, p_sha256 bytea, p_page_count int) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.document_links := private.document_link_take(p_client_id, p_token_hash);
  v_deal public.opportunities := private.link_application_check(p_client_id, v_link);
  s public.signing_signers;
begin
  if octet_length(p_sha256) is distinct from 32 then
    raise exception 'not a document' using errcode = '22023';
  end if;
  select x.* into s from public.signing_signers x join public.signing_requests r on r.id = x.request_id
  where r.client_id = p_client_id and r.opportunity_id = v_deal.id and r.purpose = 'funding_application' and r.original_sha256 = p_sha256
    and r.status in ('sent', 'viewed') and x.position = 1 and x.status in ('sent', 'viewed', 'consented') and x.contact_id = v_link.contact_id
    and not exists (select 1 from public.signing_signers y where y.request_id = r.id and y.position > 1)
  order by r.id desc
  limit 1
  for update of x;
  if found then
    return jsonb_build_object('request_id', s.request_id, 'signer_id', s.id, 'email', s.email, 'reused', true);
  end if;
  if p_document_id is null then
    return jsonb_build_object('request_id', null);
  end if;
  update public.vault_documents d set status = 'stored', received_on = current_date
  where d.id = p_document_id and d.client_id = p_client_id and d.class = 'contract' and d.mime = 'application/pdf' and d.status = 'pending'
    and d.source = 'signing' and d.opportunity_id = v_deal.id and d.contact_id = v_link.contact_id
    and not exists (select 1 from public.signing_requests q where q.client_id = p_client_id and p_document_id in (q.original_document_id, q.signed_document_id));
  if not found then
    raise exception 'not a document begun for this link' using errcode = '22023';
  end if;
  s := private.funding_application_request(p_client_id, v_deal, p_document_id, p_sha256, p_page_count, now() + interval '1 day 1 minute', null, true);
  return jsonb_build_object('request_id', s.request_id, 'signer_id', s.id, 'email', s.email, 'reused', false);
end;
$$;
revoke execute on function public.link_application_sign(bigint, bytea, bigint, bytea, int) from public, anon, authenticated;
grant execute on function public.link_application_sign(bigint, bytea, bigint, bytea, int) to service_role;

-- ---------------------------------------------------------------- 4. the staff send (members)

-- Send the application to sign (bar e): what signing_create needs (the client, MFA, and the member's own upload of the last 24 hours that no
-- request uses yet: the composed PDF the action just stored through the vault's own upload), plus an open deal of this funding client.
-- The action then issues the signer's link and emails it through signing's own email. Returns the request's id.
create function public.funding_application_send(p_client_id bigint, p_opportunity_id bigint, p_document_id bigint, p_sha256 bytea, p_page_count int,
  p_expires_at timestamptz) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  o public.opportunities;
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  select * into o from public.opportunities x where x.id = p_opportunity_id and x.client_id = p_client_id and x.status = 'open' for update;
  if not found or not exists (select 1 from public.clients c where c.id = p_client_id and c.pack_key = 'funding') then
    raise exception 'not an open funding file of this client' using errcode = '22023';
  end if;
  if not exists (select 1 from public.vault_documents d
                 where d.id = p_document_id and d.client_id = p_client_id and d.class = 'contract' and d.status = 'stored' and d.mime = 'application/pdf'
                   and d.source = 'staff' and d.uploaded_by = (select auth.uid()) and d.created_at > now() - interval '24 hours'
                   and not exists (select 1 from public.signing_requests q
                                   where q.client_id = p_client_id and (q.original_document_id = d.id or q.signed_document_id = d.id))) then
    raise exception 'not a contract this caller may send' using errcode = 'SG002';
  end if;
  return (private.funding_application_request(p_client_id, o, p_document_id, p_sha256, p_page_count, p_expires_at, (select auth.uid()), false)).request_id;
end;
$$;
revoke execute on function public.funding_application_send(bigint, bigint, bigint, bytea, int, timestamptz) from public, anon;
grant execute on function public.funding_application_send(bigint, bigint, bigint, bytea, int, timestamptz) to authenticated;

-- ---------------------------------------------------------------- 5. signed: the link's application ends done

-- Once an application request is signed (the portal's or the staff's), the application request of every link of its deal for its contact
-- ends done (the portal's answers are refused after it). Security definer, owned by postgres, called only as a trigger (FC1).
create function private.signing_application_done() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.document_requests r set status = 'done'
  from public.document_links l
  where l.client_id = new.client_id and l.opportunity_id = new.opportunity_id and l.contact_id = new.contact_id
    and r.client_id = l.client_id and r.link_id = l.id and r.kind = 'application' and r.status <> 'done';
  return null;
end;
$$;
revoke execute on function private.signing_application_done() from public, anon, authenticated, service_role;
create trigger signing_application_done after update of status on public.signing_requests
  for each row when (new.status = 'signed' and old.status is distinct from 'signed' and new.purpose = 'funding_application')
  execute function private.signing_application_done();

-- ---------------------------------------------------------------- 6. retention (M11)

-- Whether a contract is the original or the signed copy of an application request (both by an indexed column).
create function private.vault_application_document(p_client_id bigint, p_document_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from public.signing_requests r
                 where r.client_id = p_client_id and r.purpose = 'funding_application'
                   and (r.original_document_id = p_document_id or r.signed_document_id = p_document_id));
$$;
revoke execute on function private.vault_application_document(bigint, bigint) from public, anon, authenticated, service_role;

-- As 20261010020151_lenders.sql (the newest), plus an application contract (M11): an identity document's date, never falling.
create or replace function private.vault_documents_retain() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_application boolean := new.class = 'contract' and private.vault_application_document(new.client_id, new.id);
begin
  new.retain_until := private.vault_retain_until(case when v_application then 'identity' else new.class end,
    private.vault_basis(new.client_id, new.contact_id, new.opportunity_id, new.received_on));
  if tg_op = 'UPDATE' and (new.class = 'lender_agreement' or v_application) then
    new.retain_until := greatest(old.retain_until, new.retain_until);
  end if;
  return new;
end;
$$;

-- As 20261010020151_lenders.sql (the newest), plus an application contract (M11): an identity document's date, never falling.
create or replace function private.vault_deal_retain() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint := coalesce(new.client_id, old.client_id);
  v_deal_id bigint := coalesce(new.id, old.id);
  v_contacts bigint[] := array_remove(array[old.contact_id, new.contact_id], null);
begin
  if tg_op = 'UPDATE' and (old.status, old.closed_at, old.contact_id) is not distinct from (new.status, new.closed_at, new.contact_id) then
    return null;
  end if;

  update public.vault_documents d
  set retain_until = case
    when d.class = 'lender_agreement'
      then greatest(d.retain_until, private.vault_retain_until(d.class, private.vault_basis(d.client_id, d.contact_id, d.opportunity_id, d.received_on)))
    when d.class = 'contract' and private.vault_application_document(d.client_id, d.id)
      then greatest(d.retain_until, private.vault_retain_until('identity', private.vault_basis(d.client_id, d.contact_id, d.opportunity_id, d.received_on)))
    else private.vault_retain_until(d.class, private.vault_basis(d.client_id, d.contact_id, d.opportunity_id, d.received_on)) end
  where d.client_id = v_client_id
    and (d.opportunity_id = v_deal_id or (d.opportunity_id is null and d.contact_id = any (v_contacts)));

  update public.vault_values v
  set retain_until = private.vault_retain_until('identity', private.vault_basis(v.client_id, v.contact_id, null, v.received_on))
  where v.client_id = v_client_id and v.contact_id = any (v_contacts);
  return null;
end;
$$;

revoke execute on function private.vault_documents_retain(), private.vault_deal_retain() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 7. one e-records record (bar h)

-- A link that asks for the application (its signature step records consent to electronic records, signing's own) asks no separate e_records
-- authorization, and no application is added to a link still asking one (22023). Existing records stay. Any role.
-- shortcut: two inserts on one link at the same instant (one each way) are not serialized; take the link's row lock here if that matters.
create function private.document_requests_one_record() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (new.kind = 'authorization' and new.authorization_kind = 'e_records'
      and exists (select 1 from public.document_requests r where r.client_id = new.client_id and r.link_id = new.link_id and r.kind = 'application'))
     or (new.kind = 'application'
         and exists (select 1 from public.document_requests r where r.client_id = new.client_id and r.link_id = new.link_id
                     and r.kind = 'authorization' and r.authorization_kind = 'e_records' and r.status = 'needed')) then
    raise exception 'A link that asks for the application records electronic-records consent with the signature.' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke execute on function private.document_requests_one_record() from public, anon, authenticated, service_role;
create trigger document_requests_one_record before insert on public.document_requests
  for each row when (new.kind in ('authorization', 'application')) execute function private.document_requests_one_record();
