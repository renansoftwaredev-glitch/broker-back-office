-- ES-2a fix round 3 (ruling EN997). Bodies are the live ones (pg_get_functiondef after 20261122230000) with the edits each item names;
-- CREATE OR REPLACE keeps the grants (link_application_text is dropped and made again with p_session_hash: its grant is given again below).
--
-- G1 (security review): a token issued after the lock cleared it for the whole link, the locked token too, and every linked client message
-- mints one, so ordinary reminders unlocked the link (about 5 guesses per token minted, with no end). Now the lock is never cleared: its time
-- is the link's floor, raised to the latest lock (stamped with clock_timestamp, the real time). A token issued at or before the floor answers
-- locked and changes nothing; one issued after it starts fresh (at a lock the tries and the codes count start again, for such tokens only).
-- "Issued" is the token's document_link_tokens.created_at, or the link's own issued_at for its own token_hash (private.link_token_issued).
-- Fresh tokens go only to the contact's address on file, so a link holder who is locked out stays locked out.
-- P1: the three portal definers read the pass (link_identity_passed, through document_link_by_token, no lock) before they take any lock, so
-- a browser that never passed the code queues on nothing; the locked re-check stays. link_application_text gets the session to check.
-- owner_link_ask takes the owner's open link's document_link: lock (found without a lock) before it locks the deal, as the portal's definers
-- take that lock first and then the link row and the deal: staff asking for an owner link while that owner presses Sign no longer deadlock.

-- ---------------------------------------------------------------- G1: the lock is a floor

-- When the server issued this token of the link (its document_link_tokens row, or the link's own token_hash), else -infinity.
create function private.link_token_issued(p_link public.document_links, p_token_hash bytea)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select coalesce((select t.created_at from private.document_link_tokens t
                   where t.client_id = p_link.client_id and t.link_id = p_link.id and t.token_hash = p_token_hash),
                  case when p_link.token_hash = p_token_hash then p_link.issued_at end,
                  '-infinity'::timestamptz);
$$;
revoke execute on function private.link_token_issued(public.document_links, bytea) from public, anon, authenticated, service_role;


CREATE OR REPLACE FUNCTION private.link_identity_fresh(p_link document_links, p_token_hash bytea)
 RETURNS private.link_identities
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  i private.link_identities;
begin
  insert into private.link_identities (link_id, client_id, link_hash) values (p_link.id, p_link.client_id, p_token_hash) on conflict (link_id) do nothing;
  select x.* into i from private.link_identities x where x.link_id = p_link.id for update;
  -- G1: a token issued at or before the lock (the link's floor) answers locked and changes nothing, not even the live code of a newer one
  if i.locked_at is not null and private.link_token_issued(p_link, p_token_hash) <= i.locked_at then
    return i;
  end if;
  -- N1: another live token of the link: only the live code and the pass are the token's; tries and the codes count stay the link's
  if i.link_hash is distinct from p_token_hash then
    update private.link_identities x set link_hash = p_token_hash, code_salt = null, code_hash = null, code_expires_at = null, code_email = null,
      code_demo = false, session_hash = null, session_expires_at = null, passed_at = null, passed_email = null, passed_demo = false
    where x.link_id = p_link.id returning x.* into i;
  end if;
  i.locked_at := null; -- G1: issued after the floor, this token is not locked (the floor stays on the row)
  return i;
end;
$function$;

CREATE OR REPLACE FUNCTION public.link_identity_state(p_client_id bigint, p_token_hash bytea, p_session_hash bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_link public.document_links := private.document_link_by_token(p_client_id, p_token_hash);
  i private.link_identities;
  v_locked boolean;
  v_mine boolean;
  v_live boolean;
begin
  if v_link.id is null then
    raise exception 'link not found' using errcode = '22023';
  end if;
  select x.* into i from private.link_identities x where x.link_id = v_link.id;
  -- G1: locked when this token was issued at or before the link's floor (the latest lock); the live code and the pass are the token's (N1)
  v_locked := i.locked_at is not null and private.link_token_issued(v_link, p_token_hash) <= i.locked_at;
  v_mine := i.link_id is not null and i.link_hash = p_token_hash and not v_locked;
  v_live := v_mine and i.code_hash is not null and i.code_expires_at > now();
  return jsonb_build_object(
    'passed', v_mine and p_session_hash is not null and i.session_hash is not distinct from p_session_hash and i.session_expires_at > now(),
    'locked', v_locked,
    'code_live', v_live,
    'demo', v_live and i.code_demo, -- I1: the live code is shown on screen (a typed demo client)
    'salt', encode(case when v_live then i.code_salt end, 'hex'),
    'tries_left', case when v_locked then 0 when i.link_id is null then 5 else greatest(0, 5 - i.tries) end,
    'email', (select nullif(btrim(k.email), '') from public.contacts k where k.client_id = p_client_id and k.id = v_link.contact_id));
end;
$function$;

CREATE OR REPLACE FUNCTION public.link_identity_try(p_client_id bigint, p_token_hash bytea, p_hash bytea, p_session_hash bytea, p_ip text, p_user_agent text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_link public.document_links;
  i private.link_identities;
  v_agency bigint := (select c.agency_id from public.clients c where c.id = p_client_id);
begin
  if octet_length(p_hash) is distinct from 32 or octet_length(p_session_hash) is distinct from 32 then
    raise exception 'not a hash' using errcode = '22023';
  end if;
  v_link := private.document_link_take(p_client_id, p_token_hash);
  i := private.link_identity_fresh(v_link, p_token_hash);
  if i.locked_at is not null then
    return 'locked';
  end if;
  if i.code_hash is null or i.code_expires_at <= now() then
    return 'no_code';
  end if;
  if p_hash = i.code_hash then
    update private.link_identities x set session_hash = p_session_hash, session_expires_at = now() + interval '12 hours', passed_at = now(),
      passed_email = x.code_email, passed_demo = x.code_demo, -- N2, I1: the address the code went to, and whether it was a demo one
      code_salt = null, code_hash = null, code_expires_at = null
    where x.link_id = v_link.id;
    perform private.audit(v_agency, p_client_id, 'link.identity_passed', 'document_link', v_link.id::text, null,
                          jsonb_build_object('check', 'email_code', 'ip', left(p_ip, 100), 'user_agent', left(p_user_agent, 400)), null);
    return 'passed';
  end if;
  update private.link_identities x set tries = x.tries + 1 where x.link_id = v_link.id returning x.* into i;
  perform private.audit(v_agency, p_client_id, 'link.identity_failed', 'document_link', v_link.id::text, null,
                        jsonb_build_object('tries', i.tries, 'ip', left(p_ip, 100), 'user_agent', left(p_user_agent, 400)), null);
  if i.tries >= 5 then
    -- G1: the floor rises to this lock (the real time): every token issued until now answers locked; a newer one starts with fresh tries and codes
    update private.link_identities x set locked_at = clock_timestamp(), tries = 0, codes_sent = 0, code_sent_at = null, code_salt = null, code_hash = null,
      code_expires_at = null
    where x.link_id = v_link.id;
    perform private.audit(v_agency, p_client_id, 'link.identity_locked', 'document_link', v_link.id::text, null, '{}', null);
    return 'locked';
  end if;
  return 'wrong';
end;
$function$;

CREATE OR REPLACE FUNCTION public.link_application_sign(p_client_id bigint, p_token_hash bytea, p_document_id bigint, p_sha256 bytea, p_page_count integer, p_answers_sha256 bytea DEFAULT NULL::bytea, p_session_hash bytea DEFAULT NULL::bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_link public.document_links;
  v_deal public.opportunities;
  s public.signing_signers;
  v_passed timestamptz; -- fix 1 (item 1)
begin
  -- fix round 3 (P1): a browser that never passed the code takes no lock: its pass is read first, through the token alone (the check
  -- under the locks below stays); a token no link has goes on to document_link_take's own refusal
  perform private.link_identity_passed(l, p_token_hash, p_session_hash) from private.document_link_by_token(p_client_id, p_token_hash) l where l.id is not null;
  -- fix round 2: the link's own lock first, so two presses on one link queue before either reads the request it may reuse
  perform pg_advisory_xact_lock(hashtextextended('document_link:' || l.id, 0)) from private.document_link_by_token(p_client_id, p_token_hash) l;
  -- R1: then the request this press may reuse gets its one lock before any row lock (the link, the deal, the signer), found without locks
  perform private.signing_mutex((select r.id from private.document_link_by_token(p_client_id, p_token_hash) l
                                 join public.signing_requests r on r.client_id = p_client_id and r.opportunity_id = l.opportunity_id
                                 join public.signing_signers x on x.request_id = r.id and x.position = 1 and x.contact_id = l.contact_id
                                 where r.purpose = 'funding_application' and r.original_sha256 = p_sha256 and r.status in ('sent', 'viewed')
                                 order by r.id desc limit 1));
  v_link := private.document_link_take(p_client_id, p_token_hash);
  v_deal := private.link_application_check(p_client_id, v_link);
  if octet_length(p_sha256) is distinct from 32 then
    raise exception 'not a document' using errcode = '22023';
  end if;
  if p_answers_sha256 is not null and octet_length(p_answers_sha256) <> 32 then
    raise exception 'not a digest' using errcode = '22023';
  end if;
  v_passed := private.link_identity_passed(v_link, p_token_hash, p_session_hash); -- fix 1 (item 1)
  select x.* into s from public.signing_signers x join public.signing_requests r on r.id = x.request_id
  where r.client_id = p_client_id and r.opportunity_id = v_deal.id and r.purpose = 'funding_application' and r.original_sha256 = p_sha256
    and r.status in ('sent', 'viewed') and x.position = 1 and x.status in ('sent', 'viewed', 'consented') and x.expires_at > now()
    and x.contact_id = v_link.contact_id
    and not exists (select 1 from public.signing_signers y where y.request_id = r.id and y.position > 1)
  order by r.id desc
  limit 1
  for update of x;
  if found then
    perform private.link_identity_record(p_client_id, v_link.id, s, v_passed, true); -- fix 1 (item 1)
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
  perform private.link_identity_record(p_client_id, v_link.id, s, v_passed, false); -- fix 1 (item 1)
  return jsonb_build_object('request_id', s.request_id, 'signer_id', s.id, 'email', s.email, 'reused', false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.link_fee_agreement_sign(p_client_id bigint, p_token_hash bytea, p_document_id bigint, p_sha256 bytea, p_page_count integer, p_session_hash bytea DEFAULT NULL::bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_link public.document_links;
  v_deal public.opportunities;
  s public.signing_signers;
  v_passed timestamptz; -- fix 1 (item 1)
begin
  -- fix round 3 (P1): a browser that never passed the code takes no lock: its pass is read first, through the token alone (the check
  -- under the locks below stays); a token no link has goes on to document_link_take's own refusal
  perform private.link_identity_passed(l, p_token_hash, p_session_hash) from private.document_link_by_token(p_client_id, p_token_hash) l where l.id is not null;
  -- fix round 2: the link's own lock first, so two presses on one link queue before either reads the request it may reuse
  perform pg_advisory_xact_lock(hashtextextended('document_link:' || l.id, 0)) from private.document_link_by_token(p_client_id, p_token_hash) l;
  -- R1: then the request this press may reuse gets its one lock before any row lock (the link, the deal, the signer), found without locks
  perform private.signing_mutex((select r.id from private.document_link_by_token(p_client_id, p_token_hash) l
                                 join public.signing_requests r on r.client_id = p_client_id and r.opportunity_id = l.opportunity_id
                                 join public.signing_signers x on x.request_id = r.id and x.position = 1 and x.contact_id = l.contact_id
                                 where r.purpose = 'fee_agreement' and r.original_sha256 = p_sha256 and r.status in ('sent', 'viewed')
                                 order by r.id desc limit 1));
  v_link := private.document_link_take(p_client_id, p_token_hash);
  v_deal := private.link_fee_agreement_check(p_client_id, v_link);
  if octet_length(p_sha256) is distinct from 32 then
    raise exception 'not a document' using errcode = '22023';
  end if;
  v_passed := private.link_identity_passed(v_link, p_token_hash, p_session_hash); -- fix 1 (item 1)
  -- EN901 (M1): signed on this deal and no grant written since (its write failed after the signature): the route writes the grant only, so a
  -- retry never makes a second signed copy. A grant written since and then revoked asks for a new signature.
  if exists (select 1 from public.signing_requests r
             where r.client_id = p_client_id and r.opportunity_id = v_deal.id and r.contact_id = v_link.contact_id and r.purpose = 'fee_agreement'
               and r.status = 'signed'
               and not exists (select 1 from public.authorizations a
                               where a.client_id = p_client_id and a.contact_id = v_link.contact_id and a.kind = 'fee_terms'
                                 and a.scope ? 'agreement_version' and a.captured_at >= r.signed_at)) then
    return jsonb_build_object('signed', true);
  end if;
  select x.* into s from public.signing_signers x join public.signing_requests r on r.id = x.request_id
  where r.client_id = p_client_id and r.opportunity_id = v_deal.id and r.purpose = 'fee_agreement' and r.original_sha256 = p_sha256
    and r.status in ('sent', 'viewed') and x.position = 1 and x.status in ('sent', 'viewed', 'consented') and x.contact_id = v_link.contact_id
  order by r.id desc
  limit 1
  for update of x;
  if found then
    perform private.link_identity_record(p_client_id, v_link.id, s, v_passed, true); -- fix 1 (item 1)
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
  s := private.fee_agreement_request(p_client_id, v_deal, v_link.contact_id, p_document_id, p_sha256, p_page_count);
  perform private.link_identity_record(p_client_id, v_link.id, s, v_passed, false); -- fix 1 (item 1)
  return jsonb_build_object('request_id', s.request_id, 'signer_id', s.id, 'email', s.email, 'reused', false);
end;
$function$;

drop function public.link_application_text(bigint, bytea, bigint, text[]);

CREATE FUNCTION public.link_application_text(p_client_id bigint, p_token_hash bytea, p_request_id bigint, p_lines text[], p_session_hash bytea DEFAULT NULL::bytea)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_link public.document_links;
  v_deal public.opportunities;
  v_request public.signing_requests;
begin
  -- fix round 3 (P1): a browser that never passed the code takes no lock: its pass is read first, through the token alone (the check
  -- under the locks below stays); a token no link has goes on to document_link_take's own refusal
  perform private.link_identity_passed(l, p_token_hash, p_session_hash) from private.document_link_by_token(p_client_id, p_token_hash) l where l.id is not null;
  -- fix round 2: the link's own lock first, so two presses on one link queue before either reads the request it may reuse
  perform pg_advisory_xact_lock(hashtextextended('document_link:' || l.id, 0)) from private.document_link_by_token(p_client_id, p_token_hash) l;
  perform private.signing_mutex(p_request_id); -- R1: the request's one lock, before any row lock (the link, the deal, the request)
  v_link := private.document_link_take(p_client_id, p_token_hash);
  v_deal := private.link_application_check(p_client_id, v_link);
  -- the link's own unsigned application request: its deal, its contact, and that contact its one signer (link_application_sign's request)
  select r.* into v_request from public.signing_requests r
  where r.client_id = p_client_id and r.id = p_request_id and r.opportunity_id = v_deal.id and r.contact_id = v_link.contact_id
    and r.purpose = 'funding_application' and r.status in ('sent', 'viewed')
    and exists (select 1 from public.signing_signers x where x.request_id = r.id and x.position = 1 and x.contact_id = v_link.contact_id)
    and not exists (select 1 from public.signing_signers y where y.request_id = r.id and y.position > 1)
  for update;
  if not found then
    raise exception 'not this link''s application to sign' using errcode = '22023';
  end if;
  if coalesce(cardinality(p_lines), 0) not between 1 and 1000
     or exists (select 1 from unnest(p_lines) l where l is null or char_length(l) not between 1 and 20000 or l ~ '[[:cntrl:]]')
     or (select sum(char_length(l)) from unnest(p_lines) l) > 200000 then
    raise exception 'not a text' using errcode = '22023';
  end if;
  if private.sensitive_kind(array_to_string(p_lines, E'\n')) is not null then -- §13.4: only the last 4 the document prints
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020';
  end if;
  insert into private.funding_application_texts (client_id, request_id, original_sha256, lines)
  values (p_client_id, v_request.id, v_request.original_sha256, p_lines)
  on conflict (client_id, request_id) do update set lines = excluded.lines, kept_at = now();
end;
$function$;

revoke execute on function public.link_application_text(bigint, bytea, bigint, text[], bytea) from public, anon, authenticated;
grant execute on function public.link_application_text(bigint, bytea, bigint, text[], bytea) to service_role;

CREATE OR REPLACE FUNCTION public.owner_link_ask(p_opportunity_id bigint, p_contact_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_deal public.opportunities;
  v_owner public.contacts;
  v_first text;
  v_link bigint;
begin
  -- fix round 3: the owner's open links of the deal (found without a lock, after the reach check) get their document_link: lock first, in id
  -- order, as the portal's definers take it before the link row and the deal; the deal and the link rows are locked after it, as before
  perform private.require_client_access((select o.client_id from public.opportunities o where o.id = p_opportunity_id));
  perform pg_advisory_xact_lock(hashtextextended('document_link:' || q.id, 0))
  from (select l.id from public.document_links l join public.opportunities o on o.id = p_opportunity_id and o.client_id = l.client_id
        where l.opportunity_id = o.id and l.contact_id = p_contact_id and l.revoked_at is null order by l.id) q;
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id for update;
  perform private.require_client_access(v_deal.client_id); -- null (no such deal) is refused like a client out of reach
  if v_deal.status <> 'open'
     or not exists (select 1 from public.pipelines p join public.clients c on c.id = p.client_id
                    where p.client_id = v_deal.client_id and p.id = v_deal.pipeline_id and p.key = 'business_funding' and c.pack_key = 'funding') then
    raise exception 'Owners are asked on an open business funding file.' using errcode = '22023';
  end if;
  if v_deal.contact_id is null then
    raise exception 'Add a contact to this deal first.' using errcode = '22023'; -- EN908 M3: no applicant, no application to sign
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
    -- F2-J: their own photo ID, on their own link (the catalogue's item, as the applicant's link asks it)
    insert into public.document_requests (client_id, link_id, kind, position, title, class, item_key)
    values (v_deal.client_id, v_link, 'document', 2, 'Your photo ID', 'identity', 'owner_id');
    -- the applicant's versions: the client's newest text of each kind, as private.funding_link_make asks them
    insert into public.document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
    select v_deal.client_id, v_link, 'authorization', 2 + k.n, t.title, k.kind, t.id, k.scope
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
$function$;
