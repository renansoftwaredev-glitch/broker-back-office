-- Task F2-C2 (funding F-2 spec revision 3, r3.1, §6.3 to §6.7; ruling EN906): each owner with 20% or more gets their own link and signs their
-- own copy of the application. The committed migrations stay as they are; each re-created function starts from its newest body, every
-- guard, search_path, revoke and grant restated.
--  * The 20% rule: private.owner_signs (a whole JSON number from 20 to 100, as client_message_approve reads an owner's share;
--    tests/fixtures/funding/owner-sign-shares.json pins it with ownerShare in src/lib/funding/submissions.ts) and private.deal_owner (another
--    contact of the deal's company who signs).
--  * public.owner_link_ask (new, any member who reaches the client): an open business funding file's owner gets their own link (made, or the
--    open one reused) asking their identity numbers (details), the client's newest data sharing and soft credit check texts (the applicant's
--    versions), and their signature (application). No item key: none of these is the applicant's. Never a fee: private.owner_link_fee (a
--    new trigger, every role) refuses a fee consent on a link whose contact is not the deal's.
--  * An owner's link writes only its own contact: private.link_application_check (newest: 20261108023709_funding_f1_signing.sql) takes it,
--    so its copy is begun, signed and its text kept as the applicant's are; public.link_application_answers (newest:
--    20261116220000_funding_f2_c1_fix_2.sql) takes its home address (step 4) only, on a link holding a details request;
--    public.link_vault_value_set (newest: 20261107135809_funding_f1_intake.sql) never takes an EIN on a link whose contact is not the deal's,
--    and the SSN or ITIN and the date of birth end it.
--  * The signature: private.funding_application_request (newest: 20261108023709_funding_f1_signing.sql) signs as the contact named (the
--    link's), and both definers that make a request take the answers' digest (C575, below): public.link_application_sign and
--    public.funding_application_send (newest: 20261108033508_funding_f1_signing_fix.sql) gain p_answers_sha256 (default null), so they are
--    dropped and made again. private.signing_application_done (newest: 20261108033508_funding_f1_signing_fix.sql) also alerts the deal owner
--    in the app when an owner signs ("Luis signed the application").
--  * public.link_portal_view (newest: 20261117010000_funding_f2_b_fix_1.sql) gives an owner's link its own stops only: "owner" {open}, no
--    file view, and its own signed copies.
--  * The item key owner_sign ("Signature from each owner with 20% or more", the Missing band's): private.funding_item_keys (newest:
--    20261116190000_funding_f2_b_agreement.sql; tests/fixtures/funding/item-keys.json), never a lender's or a stip's
--    (private.funding_item_keys_held, same newest) and on no request (private.document_requests_item_key, newest:
--    20261117010000_funding_f2_b_fix_1.sql).
--  * C575: signing_requests.answers_sha256 (nullable, additive): the SHA-256 of the stable JSON of the application's answers, null and empty
--    values dropped (application-pdf.ts answersJson). "Changed since signed" compares it when present, the PDF's bytes otherwise.

-- ---------------------------------------------------------------- C575: the answers' digest

alter table public.signing_requests add column answers_sha256 bytea check (answers_sha256 is null or octet_length(answers_sha256) = 32);

-- ---------------------------------------------------------------- the 20% rule

-- An owner who signs their own copy: a share that is a whole JSON number from 20 to 100 (a string is never cast).
create function private.owner_signs(p_custom jsonb) returns boolean
language sql immutable parallel safe set search_path = ''
as $$
  select coalesce(jsonb_typeof(p_custom -> 'ownership_percent') = 'number'
                  and (p_custom ->> 'ownership_percent')::numeric between 20 and 100
                  and (p_custom ->> 'ownership_percent')::numeric = trunc((p_custom ->> 'ownership_percent')::numeric), false);
$$;
revoke execute on function private.owner_signs(jsonb) from public, anon, authenticated, service_role;

-- The contact is another contact of the deal's company who signs their own copy (never the deal's own contact).
create function private.deal_owner(p_client_id bigint, p_deal public.opportunities, p_contact_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from public.contacts k
                 where k.client_id = p_client_id and k.id = p_contact_id and k.id is distinct from p_deal.contact_id
                   and k.company_id = p_deal.company_id and private.owner_signs(k.custom));
$$;
revoke execute on function private.deal_owner(bigint, public.opportunities, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the catalogue (owner_sign)

-- As 20261116190000_funding_f2_b_agreement.sql, plus owner_sign after the fee agreement (the Missing band's order).
create or replace function private.funding_item_keys() returns text[]
language sql immutable parallel safe set search_path = ''
as $$
  select array['bank_statements', 'owner_id', 'details', 'fee_agreement', 'owner_sign', 'articles', 'ein_letter', 'operating_agreement', 'tax_return', 'pnl_ytd',
               'balance_sheet', 'debt_schedule', 'merchant_statements', 'ar_aging', 'equipment_quote', 'sba_1919', 'sba_413', 'voided_check',
               'landlord_letter', 'payoff_letter', 'other']::text[];
$$;
revoke execute on function private.funding_item_keys() from public, anon, authenticated, service_role;

-- As 20261116190000_funding_f2_b_agreement.sql, except that each owner's signature is never a lender's required item or a stip's either.
create or replace function private.funding_item_keys_held() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_keys text[] := array_remove(array_remove(array_remove(private.funding_item_keys(), 'other'), 'fee_agreement'), 'owner_sign'); -- F2-C2: Trifecta's own
begin
  if tg_table_name = 'lender_criteria' then
    if not (new.required_items <@ v_keys) then
      raise exception 'not an item of the catalogue' using errcode = '23514';
    end if;
  elsif new.item_key is not null and not (new.item_key = any (v_keys)) then
    raise exception 'not an item of the catalogue' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function private.funding_item_keys_held() from public, anon, authenticated, service_role;

-- As 20261117010000_funding_f2_b_fix_1.sql, plus owner_sign on no request: it is the Missing band's item, read from the owners.
create or replace function private.document_requests_item_key() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- EN901 (M12): the fee agreement's key is an authorization request's only (it is signed, never uploaded)
  if new.item_key is not null and (not (new.item_key = any (private.funding_item_keys())) or (new.item_key = 'fee_agreement' and new.kind <> 'authorization')
                                 or new.item_key = 'owner_sign') then -- F2-C2: the band's own item, on no request
    raise exception 'not an item of the catalogue' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function private.document_requests_item_key() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- never a fee on an owner's link

-- A fee consent (the agreement or another fee) is asked only on a link of the deal's own contact, for every role: an owner's link is never
-- asked one. As a trigger, owned by postgres (security definer): the service role and members alike.
create function private.owner_link_fee() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.authorization_kind = 'fee_terms'
     and exists (select 1 from public.document_links l
                 join public.opportunities o on o.client_id = l.client_id and o.id = l.opportunity_id
                 where l.client_id = new.client_id and l.id = new.link_id and o.contact_id is distinct from l.contact_id) then
    raise exception 'A fee is agreed only by the file''s own contact.' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke execute on function private.owner_link_fee() from public, anon, authenticated, service_role;
create trigger document_requests_owner_link_fee before insert or update of authorization_kind, link_id on public.document_requests
  for each row execute function private.owner_link_fee();

-- ---------------------------------------------------------------- owner_link_ask

-- Ask Luis (§6.3, §6.4): any member who reaches the client asks an owner of an open business funding file (another contact of the deal's
-- company with 20% or more, and an email) to add their details and sign their own copy. Their newest open link of the deal that still asks
-- their signature is reused (as client_message_approve finds it: EN154, issued or made in the last minute), else a link of its own asks
-- their identity numbers, the client's newest data sharing and soft credit check texts, and their signature. Then the Send dialog sends
-- owner_sign_ready to them (or, on a demo client or without the lender hub, the page shows its one-time Copy link). Returns the link's id.
create function public.owner_link_ask(p_opportunity_id bigint, p_contact_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_owner public.contacts;
  v_first text;
  v_link bigint;
begin
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id for update;
  perform private.require_client_access(v_deal.client_id); -- null (no such deal) is refused like a client out of reach
  if v_deal.status <> 'open'
     or not exists (select 1 from public.pipelines p join public.clients c on c.id = p.client_id
                    where p.client_id = v_deal.client_id and p.id = v_deal.pipeline_id and p.key = 'business_funding' and c.pack_key = 'funding') then
    raise exception 'Owners are asked on an open business funding file.' using errcode = '22023';
  end if;
  if not private.deal_owner(v_deal.client_id, v_deal, p_contact_id) then
    raise exception 'Only owners with 20%% or more are asked.' using errcode = '22023';
  end if;
  select * into v_owner from public.contacts k where k.client_id = v_deal.client_id and k.id = p_contact_id;
  v_first := coalesce(nullif(btrim(v_owner.first_name), ''), 'the owner');
  if nullif(btrim(v_owner.email), '') is null then
    raise exception '%', format('Add %s''s email to ask them.', v_first) using errcode = '22023';
  end if;
  if exists (select 1 from public.signing_requests r join public.signing_signers g on g.request_id = r.id
             where r.client_id = v_deal.client_id and r.opportunity_id = v_deal.id and r.purpose = 'funding_application' and r.status = 'signed'
               and g.contact_id = p_contact_id and g.status = 'signed') then
    raise exception '%', format('%s already signed the application.', v_first) using errcode = '22023';
  end if;
  select l.id into v_link
  from public.document_links l
  where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = p_contact_id
    and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
    and exists (select 1 from public.document_requests r where r.client_id = l.client_id and r.link_id = l.id and r.kind = 'application' and r.status <> 'done')
  order by l.created_at desc, l.id desc
  limit 1
  for update;
  if v_link is null then
    insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_by)
    values (v_deal.client_id, p_contact_id, v_deal.id, extensions.digest(extensions.gen_random_bytes(32), 'sha256'), now() + interval '14 days',
            (select auth.uid()))
    returning id into v_link;
    insert into public.document_requests (client_id, link_id, kind, position, title)
    values (v_deal.client_id, v_link, 'details', 1, 'Your identity numbers (secure)');
    -- the applicant's versions: the client's newest text of each kind, as private.funding_link_make asks them
    insert into public.document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
    select v_deal.client_id, v_link, 'authorization', 1 + k.n, t.title, k.kind, t.id, k.scope
    from (values (1, 'data_sharing', '{"lender_classes": ["Banks and SBA lenders", "Term loan lenders", "Equipment finance lenders", "Merchant cash advance providers",
                                       "Revenue-based financing providers", "Card issuers", "Lending marketplaces (they pass your file to many lenders)"],
                                       "data_classes": ["Application", "Bank statements", "Business documents", "ID documents"]}'::jsonb),
                 (2, 'credit_pull', '{"pull_type": "soft"}'::jsonb)) k (n, kind, scope)
    join lateral (select x.id, x.title from public.authorization_texts x where x.client_id = v_deal.client_id and x.kind = k.kind order by x.version desc limit 1) t on true;
    insert into public.document_requests (client_id, link_id, kind, position, title)
    select v_deal.client_id, v_link, 'application', count(*) + 1, 'Review and sign your copy of the application'
    from public.document_requests r where r.client_id = v_deal.client_id and r.link_id = v_link;
  end if;
  return v_link;
end;
$$;
revoke execute on function public.owner_link_ask(bigint, bigint) from public, anon;
grant execute on function public.owner_link_ask(bigint, bigint) to authenticated;

-- ---------------------------------------------------------------- an owner's link signs as that owner

-- As 20261108023709_funding_f1_signing.sql (its only body), plus (F2-C2) an owner's own link: another contact of the deal's company with 20%
-- or more, who signs their own copy.
create or replace function private.link_application_check(p_client_id bigint, p_link public.document_links) returns public.opportunities
language plpgsql set search_path = ''
as $$
declare
  o public.opportunities;
begin
  if not exists (select 1 from public.clients c where c.id = p_client_id and c.pack_key = 'funding') then
    raise exception 'not a funding file' using errcode = '22023';
  end if;
  select * into o from public.opportunities x
  where x.client_id = p_client_id and x.id = p_link.opportunity_id and x.status = 'open'
    and (x.contact_id = p_link.contact_id or private.deal_owner(p_client_id, x, p_link.contact_id)) -- F2-C2: or an owner's own link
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

-- As 20261108023709_funding_f1_signing.sql (its only body), with (F2-C2) the contact who signs named (the deal's for the staff send and the
-- applicant's link, the link's own on an owner's link), and (C575) the answers' digest kept with the request. Its two callers below are made
-- again with it.
drop function private.funding_application_request(bigint, public.opportunities, bigint, bytea, int, timestamptz, uuid, boolean);
create function private.funding_application_request(p_client_id bigint, p_deal public.opportunities, p_contact_id bigint, p_document_id bigint,
  p_sha256 bytea, p_answers_sha256 bytea, p_page_count int, p_expires_at timestamptz, p_sent_by uuid, p_portal boolean) returns public.signing_signers
language plpgsql set search_path = ''
as $$
declare
  k public.contacts;
  r public.signing_requests;
  s public.signing_signers;
  v_email text;
begin
  select * into k from public.contacts x where x.client_id = p_client_id and x.id = p_contact_id; -- F2-C2: the applicant, or an owner on their link
  if k.id is null then
    raise exception 'contact not found' using errcode = '23503';
  end if;
  v_email := nullif(btrim(k.email), '');
  if v_email is null then
    raise exception 'This contact has no email address.' using errcode = 'SG001';
  end if;
  if octet_length(p_sha256) is distinct from 32 or p_page_count is null or p_page_count not between 1 and 100
     or (p_answers_sha256 is not null and octet_length(p_answers_sha256) <> 32) then
    raise exception 'not a document' using errcode = '22023';
  end if;
  if p_expires_at is null or p_expires_at < now() + interval '1 day' or p_expires_at > now() + interval '60 days 1 hour' then
    raise exception 'a link lasts 1 to 60 days' using errcode = '22023';
  end if;
  insert into public.signing_requests (client_id, contact_id, opportunity_id, title, source, original_document_id, original_sha256, page_count,
                                       remind_every_days, sent_by, expires_in_days, purpose, answers_sha256)
  values (p_client_id, k.id, p_deal.id, 'Business funding application', 'text', p_document_id, p_sha256, p_page_count,
          case when p_portal then 0 else 3 end, p_sent_by, greatest(1, least(60, floor(extract(epoch from p_expires_at - now()) / 86400)::int)),
          'funding_application', p_answers_sha256)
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
revoke execute on function private.funding_application_request(bigint, public.opportunities, bigint, bigint, bytea, bytea, int, timestamptz, uuid, boolean)
  from public, anon, authenticated, service_role;

-- As 20261108033508_funding_f1_signing_fix.sql, with (F2-C2) the link's own contact as the signer (the applicant, or the owner on their own link:
-- private.link_application_check takes either), and (C575) the answers' digest kept with a new request.
drop function public.link_application_sign(bigint, bytea, bigint, bytea, int);
create function public.link_application_sign(p_client_id bigint, p_token_hash bytea, p_document_id bigint, p_sha256 bytea, p_page_count int,
  p_answers_sha256 bytea default null) returns jsonb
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
  if p_answers_sha256 is not null and octet_length(p_answers_sha256) <> 32 then
    raise exception 'not a digest' using errcode = '22023';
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
  s := private.funding_application_request(p_client_id, v_deal, v_link.contact_id, p_document_id, p_sha256, p_answers_sha256, p_page_count,
                                           now() + interval '1 day 1 minute', null, true);
  return jsonb_build_object('request_id', s.request_id, 'signer_id', s.id, 'email', s.email, 'reused', false);
end;
$$;
revoke execute on function public.link_application_sign(bigint, bytea, bigint, bytea, int, bytea) from public, anon, authenticated;
grant execute on function public.link_application_sign(bigint, bytea, bigint, bytea, int, bytea) to service_role;

-- As 20261108033508_funding_f1_signing_fix.sql, with (C575) the answers' digest kept with a new request; the deal's contact signs, as before.
drop function public.funding_application_send(bigint, bigint, bigint, bytea, int, timestamptz);
create function public.funding_application_send(p_client_id bigint, p_opportunity_id bigint, p_document_id bigint, p_sha256 bytea, p_page_count int,
  p_expires_at timestamptz, p_answers_sha256 bytea default null) returns jsonb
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
  v_request := (private.funding_application_request(p_client_id, o, o.contact_id, p_document_id, p_sha256, p_answers_sha256, p_page_count, p_expires_at,
                                                     (select auth.uid()), false)).request_id;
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
revoke execute on function public.funding_application_send(bigint, bigint, bigint, bytea, int, timestamptz, bytea) from public, anon;
grant execute on function public.funding_application_send(bigint, bigint, bigint, bytea, int, timestamptz, bytea) to authenticated;

-- As 20261108033508_funding_f1_signing_fix.sql, plus (F2-C2) the deal owner's in-app alert when an owner signs their own copy.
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
  -- F2-C2 (§6.4): an owner signed their own copy: the deal owner's alert in the app, once per copy
  perform public.notification_add(o.client_id, o.owner_user_id, left(coalesce(nullif(btrim(k.first_name), ''), 'An owner') || ' signed the application', 300),
                                  '/clients/' || o.client_id || '/opportunities/' || o.id, 'owner_signed:' || new.id)
  from public.opportunities o
  join public.contacts k on k.client_id = o.client_id and k.id = new.contact_id
  where o.client_id = new.client_id and o.id = new.opportunity_id and o.contact_id is distinct from new.contact_id and o.owner_user_id is not null
    and exists (select 1 from public.signing_signers s where s.request_id = new.id and s.contact_id = new.contact_id and s.status = 'signed');
  update public.vault_documents d
  set retain_until = greatest(d.retain_until, private.vault_retain_until('identity', private.vault_basis(d.client_id, d.contact_id, d.opportunity_id, d.received_on)))
  where d.client_id = new.client_id and d.id in (new.original_document_id, new.signed_document_id)
    and private.vault_basis(d.client_id, d.contact_id, d.opportunity_id, d.received_on) is not null;
  return null;
end;
$$;
revoke execute on function private.signing_application_done() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- an owner's link writes only its own contact

-- As 20261116220000_funding_f2_c1_fix_2.sql, plus (F2-C2) an owner's own link: step 4 only, written to the link's own contact.
create or replace function public.link_application_answers(p_client_id bigint, p_token_hash bytea, p_step int, p_answers jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.document_links := private.document_link_take(p_client_id, p_token_hash);
  v_deal public.opportunities;
  v_contact public.contacts;
  v_company public.companies;
  v_legal text;
  v_started text;
  v_owner jsonb;
  v_email text;
  v_name text;
  v_set jsonb;
  v_today date := private.client_today(p_client_id); -- C469: the client's today, not UTC's
  -- the funding pack's states (EN661 m-3)
  v_states text[] := array['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI',
                           'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT',
                           'VA', 'WA', 'WV', 'WI', 'WY'];
  v_place text;
  v_paying boolean;
  v_rows jsonb := '[]';
  v_row jsonb;
  v_firm jsonb;
  v_on jsonb;
  v_fill jsonb;
  v_wrote jsonb; -- EN897 I1: what step 2 last wrote to the company, kept on the deal (application_company)
  v_had text;
  v_domain text;
  v_typed text[] := '{}';
  v_key text;
  v_value text;
begin
  if jsonb_typeof(p_answers) is distinct from 'object' or p_step is null or p_step not in (2, 3, 4) then
    raise exception 'not a step' using errcode = '22023';
  end if;
  if not exists (select 1 from public.document_requests r where r.client_id = p_client_id and r.link_id = v_link.id and r.kind = 'application' and r.status <> 'done') then
    raise exception 'no application to answer' using errcode = '22023'; -- none asked, or signed (a change after signing goes through staff)
  end if;
  select * into v_deal from public.opportunities o
  where o.client_id = p_client_id and o.id = v_link.opportunity_id and o.contact_id = v_link.contact_id and o.status = 'open'
  for update;
  if not found then
    -- F2-C2 (§6.6): an owner's own link (another contact of the deal's company with 20% or more) gives its own home address and phones
    -- (step 4, on the link's own contact below) and nothing else, on a link that asks their identity numbers
    select * into v_deal from public.opportunities o
    where o.client_id = p_client_id and o.id = v_link.opportunity_id and o.status = 'open'
    for update;
    if v_deal.id is null or not private.deal_owner(p_client_id, v_deal, v_link.contact_id)
       or not exists (select 1 from public.document_requests r where r.client_id = p_client_id and r.link_id = v_link.id and r.kind = 'details') then
      raise exception 'no open file' using errcode = '22023';
    end if;
    if p_step <> 4 then
      raise exception 'an owner gives their own details only' using errcode = '22023';
    end if;
  end if;

  if p_step = 3 then
    if p_answers -> 'business_purpose' is distinct from 'true'::jsonb
       or (p_answers ->> 'product' is not null and p_answers ->> 'product' not in ('Term loan', 'Line of credit', 'Equipment', 'SBA', 'Business credit card'))
       or (p_answers ->> 'needed_by' is not null and (p_answers ->> 'needed_by' !~ '^\d{4}-\d{2}-\d{2}$' or (p_answers ->> 'needed_by')::date < v_today)) then
      raise exception 'an answer out of bounds: step 3' using errcode = '22023';
    end if;
    v_set := jsonb_build_object('amount_requested', private.intake_int(p_answers, 'amount_cents', 1, 100000000000),
                                'use_of_funds', private.intake_text(p_answers, 'use_of_funds', 1, 500));
    update public.opportunities o
    set custom = (o.custom - 'needed_by' - 'product') || v_set
                 || jsonb_strip_nulls(jsonb_build_object('needed_by', p_answers ->> 'needed_by', 'product', p_answers ->> 'product'))
    where o.id = v_deal.id;
    return;
  end if;

  -- F2-C1, step 4: the applicant's home address and home phone, on the link's own contact (the one the deal is for, checked above; F2-C2: or
  -- the owner the link is for)
  if p_step = 4 then
    if not (coalesce(p_answers ->> 'home_state', '') = any (v_states)) then
      raise exception 'an answer out of bounds: home_state' using errcode = '22023';
    end if;
    update public.contacts k
    set custom = (k.custom - 'home_phone')
                 || jsonb_build_object('home_street', private.intake_text(p_answers, 'home_street', 1, 200), 'home_city', private.intake_text(p_answers, 'home_city', 1, 100),
                                       'home_state', p_answers ->> 'home_state', 'home_zip', private.intake_zip(p_answers, 'home_zip'))
                 || jsonb_strip_nulls(jsonb_build_object('home_phone', private.intake_phone(p_answers, 'home_phone')))
    where k.client_id = p_client_id and k.id = v_link.contact_id;
    return;
  end if;

  v_legal := private.intake_text(p_answers, 'legal_name', 1, 200);
  v_started := p_answers ->> 'started';
  if v_started is null or v_started !~ '^\d{4}-(0[1-9]|1[0-2])$' or v_started > to_char(v_today, 'YYYY-MM') or v_started < '1900-01'
     or p_answers ->> 'entity_type' is null or p_answers ->> 'entity_type' not in ('LLC', 'Corporation', 'S corporation', 'Partnership', 'Sole proprietorship', 'Nonprofit')
     or not (coalesce(p_answers ->> 'state', '') = any (v_states))
     or not (coalesce(p_answers ->> 'incorporation_state', '') = any (v_states)) -- F2-C1
     or p_answers ->> 'credit_range' is null or p_answers ->> 'credit_range' not in ('Under 550', '550-599', '600-649', '650-699', '700-749', '750 and up')
     or jsonb_typeof(coalesce(p_answers -> 'owners', '[]')) <> 'array' or jsonb_array_length(coalesce(p_answers -> 'owners', '[]')) > 3
     or coalesce(p_answers ->> 'property_type', '') not in ('Rent', 'Mortgage', 'Neither') -- F2-C1
     or jsonb_typeof(coalesce(p_answers -> 'advances', '[]')) <> 'array' or jsonb_array_length(coalesce(p_answers -> 'advances', '[]')) > 4 then
    raise exception 'an answer out of bounds: step 2' using errcode = '22023';
  end if;

  -- F2-C1: the place of business. Rent or a mortgage asks whether its payments are up to date; Neither keeps no payment and no landlord
  v_place := p_answers ->> 'property_type';
  v_paying := private.intake_bool(p_answers, 'property_current', v_place <> 'Neither');
  -- F2-C1: the loans or advances listed now (F2-D's table takes them, §7.2): a yes needs a row, a no keeps none
  if private.intake_bool(p_answers, 'has_advances', true) then
    if jsonb_array_length(coalesce(p_answers -> 'advances', '[]')) = 0 then
      raise exception 'an answer out of bounds: advances' using errcode = '22023';
    end if;
    for v_row in select e from jsonb_array_elements(p_answers -> 'advances') e loop
      if jsonb_typeof(v_row) <> 'object'
         or (coalesce(jsonb_typeof(v_row -> 'payment_every'), 'null') <> 'null' and v_row ->> 'payment_every' not in ('daily', 'weekly', 'every_2_weeks', 'monthly')) then
        raise exception 'an answer out of bounds: advances' using errcode = '22023';
      end if;
      v_rows := v_rows || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'lender', private.intake_text(v_row, 'lender', 1, 120), 'balance_cents', private.intake_int(v_row, 'balance_cents', 0, 100000000000),
        'payment_cents', private.intake_opt_int(v_row, 'payment_cents', 0, 100000000000), 'payment_every', v_row ->> 'payment_every', 'as_of', v_today)));
    end loop;
  end if;

  v_set := jsonb_build_object(
    'entity_type', p_answers ->> 'entity_type', 'industry', private.intake_text(p_answers, 'industry', 1, 100), 'state', p_answers ->> 'state',
    'business_started_on', v_started || '-01',
    'months_in_business', (extract(year from v_today)::int - left(v_started, 4)::int) * 12 + extract(month from v_today)::int - right(v_started, 2)::int,
    'monthly_revenue_stated', private.intake_int(p_answers, 'monthly_sales_cents', 0, 100000000000),
    'existing_advances', least(jsonb_array_length(v_rows), 2), 'credit_range_stated', p_answers ->> 'credit_range',
    'annual_revenue_stated', private.intake_int(p_answers, 'annual_sales_cents', 0, 100000000000), 'property_type', v_place,
    'seasonal_business', private.intake_bool(p_answers, 'seasonal', true));
  -- the optional answers: each one not given now is removed, so a later post can take one back
  v_set := v_set || jsonb_strip_nulls(jsonb_build_object(
    'monthly_card_sales_stated', private.intake_opt_int(p_answers, 'card_sales_cents', 0, 100000000000),
    'property_current', case when v_place <> 'Neither' then v_paying end,
    'property_payment', case when v_place <> 'Neither' then private.intake_opt_int(p_answers, 'property_payment_cents', 0, 100000000000) end,
    'landlord_name', case when v_place <> 'Neither' then private.intake_text(p_answers, 'landlord_name', 0, 120) end,
    'landlord_contact', case when v_place <> 'Neither' then private.intake_text(p_answers, 'landlord_contact', 0, 100) end,
    'landlord_phone', case when v_place <> 'Neither' then private.intake_phone(p_answers, 'landlord_phone') end,
    'advances_stated', case when jsonb_array_length(v_rows) > 0 then v_rows end));
  perform private.intake_text(p_answers, 'dba', 0, 200);
  perform private.intake_text(p_answers, 'landlord_name', 0, 120), private.intake_text(p_answers, 'landlord_contact', 0, 100),
          private.intake_phone(p_answers, 'landlord_phone'), private.intake_opt_int(p_answers, 'property_payment_cents', 0, 100000000000); -- checked for Neither too

  -- F2-C1: the company's answers (its address's state is the file's state) and the website's host
  v_firm := jsonb_strip_nulls(jsonb_build_object(
    'business_street', private.intake_text(p_answers, 'business_street', 1, 200), 'business_city', private.intake_text(p_answers, 'business_city', 1, 100),
    'business_state', p_answers ->> 'state', 'business_zip', private.intake_zip(p_answers, 'business_zip'),
    'location_phone', private.intake_phone(p_answers, 'location_phone'), 'incorporation_state', p_answers ->> 'incorporation_state'));
  if coalesce(jsonb_typeof(p_answers -> 'website'), 'null') <> 'null' then
    v_domain := p_answers ->> 'website';
    if jsonb_typeof(p_answers -> 'website') <> 'string' or char_length(v_domain) > 253
       or v_domain !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$' -- intake.ts websiteHost's rule
       or private.sensitive_kind(v_domain) is not null then -- EN897 M1: no identity number shaped as a host
      raise exception 'an answer out of bounds: website' using errcode = '22023';
    end if;
  end if;

  v_firm := v_firm || jsonb_strip_nulls(jsonb_build_object('domain', v_domain)); -- the website, beside the company's own answers
  select * into v_contact from public.contacts k where k.client_id = p_client_id and k.id = v_link.contact_id for update;
  select * into v_company from public.companies x where x.client_id = p_client_id and x.id = v_contact.company_id for update;
  if v_company.id is null then
    insert into public.companies (client_id, name, domain, custom)
    values (p_client_id, v_legal, v_domain, jsonb_strip_nulls(jsonb_build_object('dba', private.intake_text(p_answers, 'dba', 0, 200))) || (v_firm - 'domain'))
    returning * into v_company;
    update public.contacts k set company_id = v_company.id where k.id = v_contact.id;
    v_wrote := v_firm || jsonb_build_object('company_id', v_company.id); -- EN898: remembered for this company only
  else
    if lower(btrim(v_company.name)) <> lower(v_legal) then
      insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id, engine_key)
      values (p_client_id, v_contact.id, v_deal.id, left(format('Check the business name: typed %s, on file %s', v_legal, v_company.name), 200), now(), v_deal.owner_user_id,
              'business_name:' || v_deal.id) -- EN661 I-3 (b): one task per deal, naming the newest typed name
      on conflict (client_id, engine_key) do update set title = excluded.title, done_at = null;
    end if;
    -- C1 with EN897 I1: each answer is written where the company holds nothing, or holds what this file's step 2 last wrote (the applicant's
    -- own answer, corrected; one left blank now is taken back); a value anyone else put there is kept, and a typed one that differs goes to
    -- staff. v_fill holds what is written, a JSON null for one taken back.
    -- EN898: what this file wrote counts only for the company it wrote it to; after staff relink the contact, it starts again from nothing
    v_wrote := case when v_deal.custom #>> '{application_company,company_id}' = v_company.id::text then v_deal.custom -> 'application_company' else '{}' end;
    v_on := jsonb_strip_nulls(v_company.custom || jsonb_build_object('domain', v_company.domain));
    v_fill := '{}';
    for v_key in select k from unnest(array['business_city', 'business_state', 'business_street', 'business_zip', 'domain', 'incorporation_state', 'location_phone']) k loop
      v_value := v_firm ->> v_key;
      v_had := nullif(btrim(v_on ->> v_key), '');
      if v_had is null or v_had = v_wrote ->> v_key then
        if v_had is distinct from v_value then
          v_fill := v_fill || jsonb_build_object(v_key, v_value);
        end if;
      elsif v_value is not null and lower(v_had) <> lower(v_value) then
        -- EN897 M6: each value cut on its own, so the typed one and the one on file stay side by side within the title's 200 characters
        v_typed := v_typed || format('%s typed %s, on file %s',
          case v_key when 'business_street' then 'street' when 'business_city' then 'city' when 'business_state' then 'state' when 'business_zip' then 'ZIP code'
                     when 'location_phone' then 'business phone' when 'incorporation_state' then 'state formed' else 'website' end,
          case when char_length(v_value) > 24 then left(v_value, 23) || '…' else v_value end,
          case when char_length(v_had) > 24 then left(v_had, 23) || '…' else v_had end);
      end if;
    end loop;
    if v_fill <> '{}' then
      update public.companies x
      set domain = case when v_fill ? 'domain' then v_fill ->> 'domain' else x.domain end,
          custom = (x.custom - array(select e.key from jsonb_each(v_fill - 'domain') e where jsonb_typeof(e.value) = 'null')) || jsonb_strip_nulls(v_fill - 'domain')
      where x.id = v_company.id;
    end if;
    v_wrote := jsonb_strip_nulls(v_wrote || v_fill) || jsonb_build_object('company_id', v_company.id);
    if cardinality(v_typed) > 0 then
      insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id, engine_key)
      values (p_client_id, v_contact.id, v_deal.id, left('Check the business details: ' || array_to_string(v_typed, '; '), 200), now(),
              v_deal.owner_user_id, 'business_details:' || v_deal.id) -- one task per deal, naming the newest typed values
      on conflict (client_id, engine_key) do update set title = excluded.title, done_at = null;
    end if;
  end if;
  update public.opportunities o
  set custom = (o.custom - array['monthly_card_sales_stated', 'property_current', 'property_payment', 'landlord_name', 'landlord_contact', 'landlord_phone', 'advances_stated'])
               || v_set || jsonb_build_object('application_company', v_wrote), -- EN897 I1
      name = v_legal, company_id = coalesce(o.company_id, v_company.id)
  where o.id = v_deal.id;

  for v_owner in select e from jsonb_array_elements(coalesce(p_answers -> 'owners', '[]')) e loop
    v_name := private.intake_text(v_owner, 'name', 1, 100);
    v_email := lower(btrim(coalesce(v_owner ->> 'email', '')));
    if char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      raise exception 'an answer out of bounds: an owner''s email' using errcode = '22023';
    end if;
    if not exists (select 1 from public.contacts k where k.client_id = p_client_id and k.email_key = v_email) -- C1: a contact on file is left as it is
       -- EN661 I-3 (a): at most 3 other owners made by the online application on the company, however many times step 2 is posted
       and (select count(*) from public.contacts k where k.client_id = p_client_id and k.company_id = v_company.id and k.id <> v_contact.id
            and k.source = 'Online application') < 3 then
      insert into public.contacts (client_id, company_id, first_name, last_name, email, source, custom)
      values (p_client_id, v_company.id, split_part(v_name, ' ', 1), nullif(btrim(substr(v_name, char_length(split_part(v_name, ' ', 1)) + 1)), ''), v_email,
              'Online application', jsonb_build_object('ownership_percent', private.intake_int(v_owner, 'ownership_percent', 1, 100)));
    end if;
  end loop;

  -- EN665 note (a): the first step 2 posted through the emailed link is a person's act (a page open is not: mail scanners open links by
  -- themselves), so it confirms the boxes this link's contact ticked at submit. Each is written once, with the submit's evidence and when
  -- and how it was confirmed, unless a later choice for that channel and purpose is already on file (the portal's preferences).
  with held as (
    delete from private.funding_intake_held_consents h
    where h.client_id = p_client_id and h.link_id = v_link.id and h.contact_id = v_link.contact_id
    returning h.*)
  insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
  select h.client_id, h.contact_id, h.channel, h.purpose, 'granted', 'online application',
         left(h.evidence || '; confirmed by the emailed link at ' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') || ' (step 2 answers posted)', 1000)
  from held h
  where not exists (select 1 from public.consents k where k.client_id = h.client_id and k.contact_id = h.contact_id and k.channel = h.channel
                    and k.purpose = h.purpose and k.captured_at >= h.created_at);
end;
$$;
revoke execute on function public.link_application_answers(bigint, bytea, int, jsonb) from public, anon, authenticated;
grant execute on function public.link_application_answers(bigint, bytea, int, jsonb) to service_role;

-- As 20261107135809_funding_f1_intake.sql (its only body), plus (F2-C2) no EIN on a link whose contact is not the deal's, whose request ends
-- with the SSN or ITIN and the date of birth.
create or replace function public.link_vault_value_set(p_client_id bigint, p_token_hash bytea, p_values jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.document_links := private.document_link_take(p_client_id, p_token_hash);
  v jsonb;
  v_kind text;
  v_cipher bytea;
  v_wrapped bytea;
  v_id bigint;
  v_live boolean;
  v_review bigint;
  v_out jsonb := '[]';
  v_name text;
  -- F2-C2: the link's contact is not the deal's (an owner's own link): never the business's EIN, and their own two numbers end the request
  v_owner boolean := exists (select 1 from public.opportunities o where o.client_id = p_client_id and o.id = v_link.opportunity_id
                                                                  and o.contact_id is distinct from v_link.contact_id);
begin
  if not exists (select 1 from public.document_requests r where r.client_id = p_client_id and r.link_id = v_link.id and r.kind = 'details') then
    raise exception 'request not found' using errcode = '22023';
  end if;
  if jsonb_typeof(p_values) is distinct from 'array' or jsonb_array_length(p_values) not between 1 and 3
     or (select count(distinct e ->> 'kind') from jsonb_array_elements(p_values) e) <> jsonb_array_length(p_values)
     or exists (select 1 from jsonb_array_elements(p_values) e
                where e ->> 'kind' is null or e ->> 'kind' not in ('ssn', 'itin', 'dob', 'ein') or coalesce(e ->> 'last4', '-') !~ '^([0-9]{4})?$'
                   or coalesce(e ->> 'kek_version', '') !~ '^v[1-9][0-9]{0,2}$' or jsonb_typeof(e -> 'ciphertext') <> 'string' or jsonb_typeof(e -> 'wrapped_key') <> 'string')
     or (select count(*) from jsonb_array_elements(p_values) e where e ->> 'kind' in ('ssn', 'itin')) > 1 then
    raise exception 'not a set of numbers' using errcode = '22023';
  end if;
  if v_owner and exists (select 1 from jsonb_array_elements(p_values) e where e ->> 'kind' = 'ein') then
    raise exception 'an owner gives no EIN' using errcode = '22023';
  end if;
  delete from private.link_details_hits h where h.client_id = p_client_id and h.link_id = v_link.id and h.at < now() - interval '1 day';
  if (select count(*) from private.link_details_hits h where h.client_id = p_client_id and h.link_id = v_link.id and h.at > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('limited', true);
  end if;
  insert into private.link_details_hits (client_id, link_id) values (p_client_id, v_link.id);
  select nullif(btrim(concat_ws(' ', k.first_name, k.last_name)), '') into v_name from public.contacts k where k.client_id = p_client_id and k.id = v_link.contact_id;

  for v in select e from jsonb_array_elements(p_values) e loop
    v_kind := v ->> 'kind';
    v_cipher := decode(v ->> 'ciphertext', 'base64');
    v_wrapped := decode(v ->> 'wrapped_key', 'base64');
    if octet_length(v_cipher) not between 1 and 1024 or octet_length(v_wrapped) not between 1 and 256 then
      raise exception 'not a sealed number' using errcode = '22023';
    end if;
    select x.id, exists (select 1 from private.vault_secrets s where s.value_id = x.id) into v_id, v_live
    from public.vault_values x where x.client_id = p_client_id and x.contact_id = v_link.contact_id and x.kind = v_kind
    for update;
    if coalesce(v_live, false) then
      insert into public.vault_value_reviews as r (client_id, contact_id, kind, last4, ciphertext, wrapped_key, kek_version, link_id)
      values (p_client_id, v_link.contact_id, v_kind, v ->> 'last4', v_cipher, v_wrapped, v ->> 'kek_version', v_link.id)
      on conflict (client_id, contact_id, kind) do update
        set last4 = excluded.last4, ciphertext = excluded.ciphertext, wrapped_key = excluded.wrapped_key, kek_version = excluded.kek_version,
            link_id = excluded.link_id, received_at = now()
      returning r.id into v_review;
      insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id, engine_key)
      values (p_client_id, v_link.contact_id, v_link.opportunity_id,
              left(format('Check a new %s given on the portal for %s', case v_kind when 'ssn' then 'SSN' when 'itin' then 'ITIN' when 'ein' then 'EIN' else 'date of birth' end,
                          coalesce(v_name, 'this contact')), 200),
              now(), (select o.owner_user_id from public.opportunities o where o.client_id = p_client_id and o.id = v_link.opportunity_id), 'vault_review:' || v_review)
      on conflict (client_id, engine_key) do nothing;
    else
      if v_id is null then
        insert into public.vault_values (client_id, contact_id, kind, last4, received_on) values (p_client_id, v_link.contact_id, v_kind, v ->> 'last4', current_date)
        returning id into v_id;
      else
        update public.vault_values x set last4 = v ->> 'last4', received_on = current_date, updated_by = null, disposed_at = null where x.id = v_id;
      end if;
      insert into private.vault_secrets (client_id, value_id, wrapped_key, ciphertext, kek_version)
      values (p_client_id, v_id, v_wrapped, v_cipher, v ->> 'kek_version')
      on conflict (value_id) do update set wrapped_key = excluded.wrapped_key, ciphertext = excluded.ciphertext, kek_version = excluded.kek_version;
      insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action) values (p_client_id, null, 'value', v_id, 'upload');
    end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object('kind', v_kind, 'last4', v ->> 'last4', 'on_file', coalesce(v_live, false)));
  end loop;

  update public.document_requests r set status = 'done'
  where r.client_id = p_client_id and r.link_id = v_link.id and r.kind = 'details' and r.status <> 'done'
    and (select count(distinct case when k in ('ssn', 'itin') then 'id' else k end)
         from (select x.kind from public.vault_values x join private.vault_secrets s on s.value_id = x.id
               where x.client_id = p_client_id and x.contact_id = v_link.contact_id
               union select y.kind from public.vault_value_reviews y where y.client_id = p_client_id and y.contact_id = v_link.contact_id) q (k)
         where k in ('ssn', 'itin', 'dob') or (k = 'ein' and not v_owner)) = case when v_owner then 2 else 3 end;
  return jsonb_build_object('values', v_out);
end;
$$;
revoke execute on function public.link_vault_value_set(bigint, bytea, jsonb) from public, anon, authenticated;
grant execute on function public.link_vault_value_set(bigint, bytea, jsonb) to service_role;

-- As 20261117010000_funding_f2_b_fix_1.sql, plus (F2-C2) an owner's own link: "owner" with whether the file is open, and its own signed copies.
create or replace function public.link_portal_view(p_client_id bigint, p_token_hash bytea) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_link public.document_links := private.document_link_by_token(p_client_id, p_token_hash);
  v_deal public.opportunities;
  v_broker public.broker_profiles;
  v_hub boolean;
  v_file jsonb;
  v_applications jsonb := '[]';
  v_held text[] := '{}';
  v_statements jsonb; -- C470
  v_fee_terms jsonb; -- C477
  v_owner public.opportunities; -- F2-C2: the deal an owner's own link is for
begin
  if v_link.id is null then
    return null;
  end if;
  v_hub := private.client_has_module(p_client_id, 'lender_hub');
  select * into v_broker from public.broker_profiles b where b.client_id = p_client_id;
  -- the deal only while it is still the link's contact's (as the link's offers, final review M1)
  select * into v_deal from public.opportunities o
  where o.client_id = p_client_id and o.id = v_link.opportunity_id and o.contact_id = v_link.contact_id;
  if v_deal.id is not null then
    v_held := private.funding_items_held(p_client_id, v_deal.id); -- F1-2g (C463)
    select jsonb_build_object(
      'pipeline', p.key,
      'stage', (select jsonb_build_object('key', s.key, 'kind', s.kind) from public.pipeline_stages s where s.client_id = p_client_id and s.id = v_deal.stage_id),
      'stage_order', coalesce((select jsonb_agg(jsonb_build_object('key', s.key, 'kind', s.kind) order by s.position, s.id)
                               from public.pipeline_stages s where s.client_id = p_client_id and s.pipeline_id = v_deal.pipeline_id), '[]'),
      'status', v_deal.status,
      'accepted', v_hub and exists (select 1 from public.submissions u
                                    where u.client_id = p_client_id and u.opportunity_id = v_deal.id and u.status in ('accepted', 'funded')),
      'accepted_lender', case when v_hub then
        (select private.link_lender_name(p_client_id, v_link.contact_id, u.lender_id) from public.submissions u
         where u.client_id = p_client_id and u.opportunity_id = v_deal.id and u.status in ('accepted', 'funded') order by u.id desc limit 1) end,
      'sent', case when v_hub then
        (select count(*) from public.submissions u where u.client_id = p_client_id and u.opportunity_id = v_deal.id and u.submitted_at is not null) else 0 end,
      'first_sent_at', case when v_hub then
        (select min(u.submitted_at) from public.submissions u where u.client_id = p_client_id and u.opportunity_id = v_deal.id) end,
      -- the application request signed by the applicant (F1-2d: only their own signature ends the link's step)
      'signed_at', (select min(r.signed_at) from public.signing_requests r
                    where r.client_id = p_client_id and r.opportunity_id = v_deal.id and r.contact_id = v_link.contact_id
                      and r.purpose = 'funding_application' and r.status = 'signed'
                      and exists (select 1 from public.signing_signers g where g.request_id = r.id and g.contact_id = r.contact_id and g.status = 'signed')),
      -- every item the link asks (documents, conditions, permissions; as the deal page counts them) accepted, or held by the deal's vault
      -- (F1-2g; fix round 1, I1: never a lender's condition): when the last one was
      'items_accepted_at', (select max(q.updated_at) from public.document_requests q
                            where q.client_id = p_client_id and q.link_id = v_link.id and q.kind in ('document', 'stip', 'authorization')
                              and private.funding_stip_asked(p_client_id, q.stip_id) -- C442
                            having count(*) > 0 and bool_and(q.status in ('accepted', 'done') or (q.stip_id is null and coalesce(q.item_key = any (v_held), false)))),
      'funded_on', case when v_deal.custom ->> 'funded_on' ~ '^\d{4}-\d{2}-\d{2}$' then v_deal.custom ->> 'funded_on' end)
    into v_file
    from public.pipelines p where p.client_id = p_client_id and p.id = v_deal.pipeline_id;
    -- C470: the statements line's facts, months and a date only (never a number): the first and last of the newest 3 months read (the
    -- months the six numbers are worked out over), and when the six were confirmed, only while all six are confirmed since the newest read
    -- was saved or discarded (Funding HQ's rule, figuresWaitingFrom), so the portal never says the team confirmed what staff see waiting
    -- fix round 1 (M3): the months as a list, oldest first, and a first and last month only when they run without a gap (never a range
    -- over a month not read)
    select jsonb_build_object('months', jsonb_agg(to_char(m.month, 'YYYY-MM') order by m.month),
                              'first_month', case when private.months_apart(min(m.month), max(m.month)) = count(*) - 1 then to_char(min(m.month), 'YYYY-MM') end,
                              'last_month', case when private.months_apart(min(m.month), max(m.month)) = count(*) - 1 then to_char(max(m.month), 'YYYY-MM') end,
                              'confirmed_at', (select max(f.confirmed_at) from public.statement_figures f
                                               where f.client_id = p_client_id and f.opportunity_id = v_deal.id
                                               having count(*) filter (where f.confirmed_at >= (select max(case r.status when 'read' then r.read_at else r.discarded_at end)
                                                                                                  from public.statement_reads r
                                                                                                  where r.client_id = p_client_id and r.opportunity_id = v_deal.id
                                                                                                    and r.status in ('read', 'discarded'))) = 6))
    into v_statements
    from (select distinct date_trunc('month', p.period_end)::date as month -- the month a statement ends in (M4), as a date
          from public.statement_periods p
          join public.statement_reads r on r.client_id = p.client_id and r.id = p.read_id
          where p.client_id = p_client_id and p.opportunity_id = v_deal.id and r.opportunity_id = v_deal.id and r.status = 'read'
          order by 1 desc limit 3) m
    having count(*) > 0;
    -- C477 (Task F1-2j): the fee the client agreed, as deal_mark_funded reads it: the newest fee consent in force for the deal's contact,
    -- an amount in cents or basis points with what they apply to (the fee line's own default basis), and when it was agreed; null when
    -- none names a fee (no_fee_agreed)
    select case when a.scope ? 'fee_cents' or a.scope ? 'fee_bp' then
             jsonb_build_object('cents', (a.scope ->> 'fee_cents')::bigint, 'bp', (a.scope ->> 'fee_bp')::int,
                                'basis', case when a.scope ? 'fee_bp' then coalesce(a.scope ->> 'fee_basis', 'net_disbursed') end,
                                'agreed_at', a.captured_at) end
    into v_fee_terms
    from public.authorizations a
    where a.client_id = p_client_id and a.id = private.authorization_in_force(p_client_id, v_deal.contact_id, 'fee_terms', '{}'::jsonb);
  elsif v_link.opportunity_id is not null then
    select * into v_owner from public.opportunities o where o.client_id = p_client_id and o.id = v_link.opportunity_id;
    if v_owner.id is not null and not private.deal_owner(p_client_id, v_owner, v_link.contact_id) then
      v_owner := null;
    end if;
  end if;
  -- C441: each application the link's contact signed (signed_at's rule; F2-C2: an owner's own copies on their link), with the exact text
  -- kept at sign, or null for one signed before
  v_applications := coalesce((select jsonb_agg(jsonb_build_object('request_id', r.id, 'signed_at', r.signed_at, 'text', to_jsonb(t.lines))
                                               order by r.signed_at, r.id)
                              from public.signing_requests r
                              left join private.funding_application_texts t on t.client_id = r.client_id and t.request_id = r.id
                              where r.client_id = p_client_id and r.opportunity_id = coalesce(v_deal.id, v_owner.id) and r.contact_id = v_link.contact_id
                                and r.purpose = 'funding_application' and r.status = 'signed'
                                and exists (select 1 from public.signing_signers g where g.request_id = r.id and g.contact_id = r.contact_id and g.status = 'signed')),
                             '[]');

  return jsonb_build_object(
    'pack', (select c.pack_key from public.clients c where c.id = p_client_id),
    -- C430: the two choices the preferences page saves, as on record (the newest row of each), so the form shows them
    'consents', jsonb_build_object(
      'email_marketing', (select jsonb_build_object('status', k.status, 'since', k.captured_at) from public.consents k
                          where k.client_id = p_client_id and k.contact_id = v_link.contact_id and k.channel = 'email' and k.purpose = 'marketing'
                          order by k.captured_at desc, k.id desc limit 1),
      'texts', (select jsonb_build_object('status', k.status, 'since', k.captured_at) from public.consents k
                where k.client_id = p_client_id and k.contact_id = v_link.contact_id and k.channel = 'sms' and k.purpose = 'transactional'
                order by k.captured_at desc, k.id desc limit 1)),
    -- the deal owner's name (never their sign-in address), the broker profile's phone and email, the business hours (§17.6 R7)
    'specialist', jsonb_build_object(
      'name', case when v_deal.id is not null then
        (select left(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), 200) from auth.users u where u.id = v_deal.owner_user_id) end,
      'phone', v_broker.phone,
      'email', v_broker.email,
      'hours', coalesce((select jsonb_agg(jsonb_build_object('weekday', h.weekday, 'opens', to_char(h.opens, 'HH24:MI'), 'closes', to_char(h.closes, 'HH24:MI'))
                                          order by h.weekday, h.opens)
                         from public.client_business_hours h where h.client_id = p_client_id), '[]')),
    'logo_url', (select s.logo_url from public.payment_settings s where s.client_id = p_client_id and s.logo_url ~ '^https://\S+$'), -- as /b/ shows it
    'privacy_url', case when v_broker.privacy_policy_url ~* '^https?://\S+$' then v_broker.privacy_policy_url end,
    'file', v_file,
    -- (g) each document or condition the link asks: its key, its due date, and the lender that asked, named only once authorized
    'items', coalesce((select jsonb_agg(jsonb_build_object(
                                -- fix round 1 (M1): the earliest due date of the request's condition and of the conditions sharing it that
                                -- still wait (C474)
                                'request_id', q.id, 'item_key', q.item_key,
                                'due_on', least(st.due_on, (select min(x.due_on) from public.submission_stips x
                                                            where x.client_id = q.client_id and x.shared_request_id = q.id and x.status = 'asked_of_client'
                                                              and private.funding_stip_asked(x.client_id, x.id))),
                                'lender', case when v_hub then private.link_lender_name(p_client_id, v_link.contact_id, u.lender_id) end,
                                'from_lender', u.id is not null)
                              order by q.position, q.id)
                       from public.document_requests q
                       left join public.submission_stips st on st.client_id = q.client_id and st.id = q.stip_id
                       left join public.submissions u on u.client_id = st.client_id and u.id = st.submission_id
                       where q.client_id = p_client_id and q.link_id = v_link.id and q.kind in ('document', 'stip')
                         and private.funding_stip_asked(p_client_id, q.stip_id)), '[]'), -- C442
    -- (h) each permission given on the link: when the contact agreed, and the version of the text agreed; C440: when it stopped (null while in
    -- force), by private.authorization_in_force's rule: the first revocation naming it, or of its kind (a fee consent: of its sort, EN901 I1)
    -- for that contact captured after it
    'signed', coalesce((select jsonb_agg(jsonb_build_object('request_id', q.id, 'agreed_at', a.captured_at, 'version', t.version,
                                                            'stopped_at', (select min(r.captured_at) from public.authorizations r
                                                                           where r.client_id = a.client_id and r.status = 'revoked'
                                                                             and (r.revokes_id = a.id
                                                                                  or (r.contact_id = a.contact_id and r.kind = a.kind
                                                                                      and r.captured_at > a.captured_at
                                                                                      and (r.kind <> 'fee_terms' or (r.scope ? 'agreement_version') = (a.scope ? 'agreement_version'))))))
                                         order by q.position, q.id)
                        from public.document_requests q
                        join public.authorizations a on a.client_id = q.client_id and a.id = q.authorization_id
                                                     and a.contact_id = v_link.contact_id and a.status = 'granted'
                        join public.authorization_texts t on t.client_id = a.client_id and t.id = a.text_id
                        where q.client_id = p_client_id and q.link_id = v_link.id and q.kind = 'authorization' and q.status = 'done'), '[]'),
    'applications', v_applications,
    'held', to_jsonb(v_held), -- F1-2g (C463): the items the deal's vault holds, never a file or a value
    'statements', v_statements, -- C470: null with no read statement, or once the deal is no longer the link contact's
    -- C477 (Task F1-2j, funding spec §13.2, §13.5): per published offer the client sees (as linkView's offers: the deal still the link
    -- contact's, the lender hub on, the offer's submission not declined or withdrawn), deal_mark_funded's no-fee facts for that offer if
    -- it funds: submitted (an offer is always a submission's), SBA and card product (the offer's product, or the deal's own flags), and
    -- whether every active agreement of its lender bars a client fee (not stated does not bar it); fix round 1 (EN761): the offer's amount
    -- as stated (null when it states none), the base the portal works the agreed fee out on. Never the commission or the fee line.
    'offer_fees', case when v_hub and v_deal.id is not null then
      coalesce((select jsonb_agg(jsonb_build_object(
                         'offer_id', f.id,
                         'amount_cents', f.amount_cents,
                         'submitted', true,
                         'sba', u.product = 'SBA' or coalesce(v_deal.custom -> 'sba_deal' = 'true'::jsonb, false),
                         'card', u.product in ('Business credit card', '0% card') or coalesce(v_deal.custom -> 'card_product' = 'true'::jsonb, false),
                         'lender_bars_fee', (select coalesce(bool_and(a.extra_client_fee_allowed is false), false) from public.lender_agreements a
                                             where a.client_id = p_client_id and a.lender_id = u.lender_id and a.status = 'active'))
                       order by f.id)
                from public.offers f
                join public.submissions u on u.client_id = f.client_id and u.id = f.submission_id
                where f.client_id = p_client_id and f.opportunity_id = v_deal.id and f.published_at is not null
                  and u.status not in ('declined', 'withdrawn')), '[]')
      else '[]' end,
    'fee_terms', v_fee_terms, -- C477: null with no fee agreed, or once the deal is no longer the link contact's
    -- F2-2a (funding F-2 spec §9.5): per published offer the client sees (offer_fees' rule), how often it is paid, whether staff recorded
    -- the client's choice on a call (M2: its note, which only offer_choice_record writes), and when the choice was recorded. Never who
    -- recorded it or what they wrote.
    'offer_terms', case when v_hub and v_deal.id is not null then
      coalesce((select jsonb_agg(jsonb_build_object('offer_id', f.id, 'payment_every', f.payment_every, 'chosen_on_call', f.chosen_note is not null,
                                                    'chosen_at', f.chosen_at)
                                 order by f.id)
                from public.offers f
                join public.submissions u on u.client_id = f.client_id and u.id = f.submission_id
                where f.client_id = p_client_id and f.opportunity_id = v_deal.id and f.published_at is not null
                  and u.status not in ('declined', 'withdrawn')), '[]')
      else '[]' end,
    -- F2-C2 (§6.6): an owner's own link has its own stops only: whether the file is still open, never the applicant's file view
    'owner', case when v_owner.id is not null then jsonb_build_object('open', v_owner.status = 'open') end);
end;
$$;
revoke execute on function public.link_portal_view(bigint, bytea) from public, anon, authenticated;
grant execute on function public.link_portal_view(bigint, bytea) to service_role;
