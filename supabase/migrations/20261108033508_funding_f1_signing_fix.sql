-- Task F1-2d fix round 1 (ruling EN674; task-f1-2d-review.md I1, I2, M1, M2, M6). 20261108023709_funding_f1_signing.sql is untouched; each
-- function changed here is re-created from that migration's body (its only one) with every guard kept and only the change listed; the staff
-- send's return type changes, so it is dropped and created again (no overload). Signing's own definers are untouched: the staff send calls
-- signing_void as it is.
--  * I1: an application request's signer stays the applicant. A hand-off (signing_hand_off) or a Replace (signing_replace_signer) clears the
--    signer's contact and puts in another address; on a funding_application request a trigger refuses that (SG020; SG017 is the bulk
--    send's limit), as SG014 does for a partner's own document. A deleted contact (the foreign key's set null keeps the address) still
--    deletes. And the signed request ends the link's application step only when the one who signed is the request's contact.
--  * I2: a deal in use again clears the copies' date, as identity documents' (the vault's disposal never looks at the deal); a close still
--    never shortens a later date.
--  * M1: a request whose signer's link is past its date is not reused (the hourly expiry may not have run yet).
--  * M2: the staff send is hash first too: an unsigned application request staff sent with the same SHA-256, still open for the deal's
--    contact, is sent again (the action re-issues and emails its link; nothing is stored); with other answers the new request is made and
--    every older unsigned one staff sent is stopped through signing_void (the sender, an owner or an admin; CR007 for anyone else, which
--    refuses the whole send). The action emails signing's cancelled email for each.
--  * M6: a copy signed after its deal closed gets its date when it is signed (the close's recompute ran before it existed).
-- Every definer: search_path ''; the staff send revoked from public and anon and granted to authenticated; the portal's from authenticated
-- too and granted to the service role; the private functions to no API role.

-- ---------------------------------------------------------------- I1: the applicant signs their own application

-- Security definer, owned by postgres, called only as a trigger (FC1): the service role (a hand-off) and members (a Replace) fire it.
create function private.signing_application_signer() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- a hand-off or a Replace clears the contact and changes the address; a deleted contact (set null) keeps the address
  if old.contact_id is not null and new.contact_id is null and new.email is distinct from old.email
     and exists (select 1 from public.signing_requests r where r.id = new.request_id and r.purpose = 'funding_application') then
    raise exception 'The applicant signs their own application.' using errcode = 'SG020';
  end if;
  return new;
end;
$$;
revoke execute on function private.signing_application_signer() from public, anon, authenticated, service_role;
create trigger signing_application_signer before update of contact_id, email on public.signing_signers
  for each row execute function private.signing_application_signer();

-- As 20261108023709_funding_f1_signing.sql (its only body), plus I1 (only the applicant's signature ends the link's step) and M6 (a copy
-- signed after the close gets identity's date now, never shorter).
create or replace function private.signing_application_done() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.signing_signers s where s.request_id = new.id and s.contact_id = new.contact_id and s.status = 'signed') then
    update public.document_requests r set status = 'done'
    from public.document_links l
    where l.client_id = new.client_id and l.opportunity_id = new.opportunity_id and l.contact_id = new.contact_id
      and r.client_id = l.client_id and r.link_id = l.id and r.kind = 'application' and r.status <> 'done';
  end if;
  update public.vault_documents d
  set retain_until = greatest(d.retain_until, private.vault_retain_until('identity', private.vault_basis(d.client_id, d.contact_id, d.opportunity_id, d.received_on)))
  where d.client_id = new.client_id and d.id in (new.original_document_id, new.signed_document_id)
    and private.vault_basis(d.client_id, d.contact_id, d.opportunity_id, d.received_on) is not null;
  return null;
end;
$$;
revoke execute on function private.signing_application_done() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- M1: the portal's reuse needs a live link

-- As 20261108023709_funding_f1_signing.sql (its only body), plus the signer's expires_at > now() in the reuse.
create or replace function public.link_application_sign(p_client_id bigint, p_token_hash bytea, p_document_id bigint, p_sha256 bytea, p_page_count int) returns jsonb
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
    and r.status in ('sent', 'viewed') and x.position = 1 and x.status in ('sent', 'viewed', 'consented') and x.expires_at > now()
    and x.contact_id = v_link.contact_id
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

-- ---------------------------------------------------------------- M2: the staff send, hash first, one live request

drop function public.funding_application_send(bigint, bigint, bigint, bytea, int, timestamptz);
-- As 20261108023709_funding_f1_signing.sql (its only body), answering {request_id, reused, voided}: first an unsigned application request
-- staff sent with this SHA-256, still open (and not past its date) for the deal's contact, is sent again ({request_id, reused: true}); else,
-- without p_document_id, {"request_id": null} (hash first: the action stores the PDF only then); else the new request, and each older
-- unsigned one staff sent stopped through signing_void (voided: their ids, for the action's cancelled emails).
create function public.funding_application_send(p_client_id bigint, p_opportunity_id bigint, p_document_id bigint, p_sha256 bytea, p_page_count int,
  p_expires_at timestamptz) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  o public.opportunities;
  v_request bigint;
  v_old bigint;
  v_voided bigint[] := '{}';
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  select * into o from public.opportunities x where x.id = p_opportunity_id and x.client_id = p_client_id and x.status = 'open' for update;
  if not found or not exists (select 1 from public.clients c where c.id = p_client_id and c.pack_key = 'funding') then
    raise exception 'not an open funding file of this client' using errcode = '22023';
  end if;
  if octet_length(p_sha256) is distinct from 32 then
    raise exception 'not a document' using errcode = '22023';
  end if;
  select r.id into v_request from public.signing_requests r join public.signing_signers x on x.request_id = r.id
  where r.client_id = p_client_id and r.opportunity_id = o.id and r.purpose = 'funding_application' and r.original_sha256 = p_sha256
    and r.sent_by is not null and r.status in ('sent', 'viewed') and x.position = 1 and x.status in ('sent', 'viewed', 'consented')
    and x.expires_at > now() and x.contact_id = o.contact_id
    and not exists (select 1 from public.signing_signers y where y.request_id = r.id and y.position > 1)
  order by r.id desc
  limit 1;
  if v_request is not null then
    return jsonb_build_object('request_id', v_request, 'reused', true);
  end if;
  if p_document_id is null then
    return jsonb_build_object('request_id', null);
  end if;
  if not exists (select 1 from public.vault_documents d
                 where d.id = p_document_id and d.client_id = p_client_id and d.class = 'contract' and d.status = 'stored' and d.mime = 'application/pdf'
                   and d.source = 'staff' and d.uploaded_by = (select auth.uid()) and d.created_at > now() - interval '24 hours'
                   and not exists (select 1 from public.signing_requests q
                                   where q.client_id = p_client_id and (q.original_document_id = d.id or q.signed_document_id = d.id))) then
    raise exception 'not a contract this caller may send' using errcode = 'SG002';
  end if;
  v_request := (private.funding_application_request(p_client_id, o, p_document_id, p_sha256, p_page_count, p_expires_at, (select auth.uid()), false)).request_id;
  for v_old in
    select r.id from public.signing_requests r
    where r.client_id = p_client_id and r.opportunity_id = o.id and r.purpose = 'funding_application' and r.sent_by is not null and r.id <> v_request
      and r.status in ('sent', 'viewed', 'partly_signed')
    order by r.id
  loop
    perform public.signing_void(p_client_id, v_old, 'A newer application was sent to sign.');
    v_voided := v_voided || v_old;
  end loop;
  return jsonb_build_object('request_id', v_request, 'reused', false, 'voided', to_jsonb(v_voided));
end;
$$;
revoke execute on function public.funding_application_send(bigint, bigint, bigint, bytea, int, timestamptz) from public, anon;
grant execute on function public.funding_application_send(bigint, bigint, bigint, bytea, int, timestamptz) to authenticated;

-- ---------------------------------------------------------------- I2: a deal in use again clears the copies' date

-- As 20261108023709_funding_f1_signing.sql (the newest), with an application contract's date kept from falling only when there is one
-- (a deal in use again clears it, as an identity document's).
create or replace function private.vault_documents_retain() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_application boolean := new.class = 'contract' and private.vault_application_document(new.client_id, new.id);
begin
  new.retain_until := private.vault_retain_until(case when v_application then 'identity' else new.class end,
    private.vault_basis(new.client_id, new.contact_id, new.opportunity_id, new.received_on));
  if tg_op = 'UPDATE' and (new.class = 'lender_agreement' or (v_application and new.retain_until is not null)) then
    new.retain_until := greatest(old.retain_until, new.retain_until);
  end if;
  return new;
end;
$$;

-- As 20261108023709_funding_f1_signing.sql (the newest), with an application contract cleared while its deal is in use (I2).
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
      then case when private.vault_basis(d.client_id, d.contact_id, d.opportunity_id, d.received_on) is null then null
                else greatest(d.retain_until, private.vault_retain_until('identity', private.vault_basis(d.client_id, d.contact_id, d.opportunity_id, d.received_on))) end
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
