-- Task F2-J (ruling EN941): the walk-through's friction, the database's part. Additive; the committed migrations stay as they are.
--  * public.lender_consents_missing (new; security definer, search_path '', members only): the lenders on a list whose application
--    consent for this deal and product (a card's, for its issuer) is not in force for the deal's contact, by package_check's own rule (step
--    3: the lender by id, or by name in a grant naming no ids). Read only: no task, no lock. The several-lenders press asks it first, so it
--    leads with the consent ask and never tries a package that would fail.
--  * private.application_consent_tasks_close (new) and its trigger on public.authorizations: once the contact grants an application
--    consent, package_check's tasks "Get the client's application authorization for {lender}, {product}" for the lenders it names close.
--  * public.owner_link_ask: re-created from its newest body (20261117070000_funding_f2_c2_fix_1.sql), every guard, revoke and grant kept;
--    a new owner link also asks for that owner's own photo ID (item owner_id), so each owner's ID is asked on their own link.
--  * private.owner_id_requests_add and its trigger document_link_owner_ids (20261110115512_funding_f1_owner_id_lock.sql) are dropped:
--    the applicant's link no longer gets "Photo ID, owner 2 of 2" for the other owners once the applicant's own ID is accepted.
--  * private.funding_link_make: re-created from its newest body (20261116190000_funding_f2_b_agreement.sql), every rule and the revoke kept;
--    the applicant's own link asks for "Your photo ID" (item owner_id, as before), not "A photo ID for each owner".

-- ---------------------------------------------------------------- the lenders' consent, before the press

create function public.lender_consents_missing(p_opportunity_id bigint, p_product text, p_lender_ids bigint[], p_issuer text default null)
returns bigint[]
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_contact_id bigint;
  v_card boolean;
  v_match jsonb;
  v_missing bigint[] := '{}';
  l public.lenders;
begin
  select o.client_id, o.contact_id, p_product in ('Business credit card', '0% card') or coalesce(o.custom -> 'card_product' = 'true'::jsonb, false)
  into v_client_id, v_contact_id, v_card
  from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_client_id); -- null (no such deal) is refused like a client out of reach
  perform private.require_module(v_client_id, 'lender_hub');
  v_match := jsonb_build_object('opportunity_id', p_opportunity_id, 'product', p_product) || case when v_card then jsonb_build_object('issuer', p_issuer) else '{}' end;
  for l in select * from public.lenders x where x.client_id = v_client_id and x.id = any (p_lender_ids) order by x.id loop
    if v_contact_id is null
       or coalesce(
            private.authorization_in_force(v_client_id, v_contact_id, 'application', v_match || jsonb_build_object('lender_ids', jsonb_build_array(l.id))),
            (select a.id from public.authorizations a
             where a.id = private.authorization_in_force(v_client_id, v_contact_id, 'application', v_match || jsonb_build_object('lender_names', jsonb_build_array(l.name)))
               and not (a.scope ? 'lender_ids'))) is null then
      v_missing := v_missing || l.id;
    end if;
  end loop;
  return v_missing;
end;
$$;
revoke execute on function public.lender_consents_missing(bigint, text, bigint[], text) from public, anon;
grant execute on function public.lender_consents_missing(bigint, text, bigint[], text) to authenticated;

-- ---------------------------------------------------------------- the consent tasks close on the consent

-- package_check's task for a missing application consent is "Get the client's application authorization for {lender}, {product}"; the grant
-- names its lenders by id and by name (lenders_consent_ask), so each one it names closes its task on the grant's deal.
create function private.application_consent_tasks_close() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal bigint := coalesce(new.opportunity_id, case when new.scope ->> 'opportunity_id' ~ '^[0-9]{1,18}$' then (new.scope ->> 'opportunity_id')::bigint end);
begin
  if v_deal is null or new.scope ->> 'product' is null then
    return null;
  end if;
  update public.tasks t set done_at = now()
  where t.client_id = new.client_id and t.opportunity_id = v_deal and t.done_at is null
    and t.title in (
      select format('Get the client''s application authorization for %s, %s', n.name, new.scope ->> 'product')
      from (select jsonb_array_elements_text(case when jsonb_typeof(new.scope -> 'lender_names') = 'array' then new.scope -> 'lender_names' else '[]' end) as name
            union
            select l.name from public.lenders l
            where l.client_id = new.client_id
              and l.id in (select (e)::bigint from jsonb_array_elements_text(case when jsonb_typeof(new.scope -> 'lender_ids') = 'array' then new.scope -> 'lender_ids' else '[]' end) e
                           where e ~ '^[0-9]{1,18}$')) n);
  return null;
end;
$$;
revoke execute on function private.application_consent_tasks_close() from public, anon, authenticated, service_role;

create trigger application_consent_tasks_close after insert on public.authorizations
  for each row when (new.kind = 'application' and new.status = 'granted')
  execute function private.application_consent_tasks_close();

-- ---------------------------------------------------------------- each owner's photo ID on their own link

-- As 20261117070000_funding_f2_c2_fix_1.sql, plus a new owner link's photo ID request (F2-J 7: each other owner's ID on that owner's link).
create or replace function public.owner_link_ask(p_opportunity_id bigint, p_contact_id bigint) returns bigint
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
$$;
revoke execute on function public.owner_link_ask(bigint, bigint) from public, anon;
grant execute on function public.owner_link_ask(bigint, bigint) to authenticated;

-- ---------------------------------------------------------------- no other owner's ID on the applicant's link

drop trigger document_link_owner_ids on public.document_requests;
drop function private.owner_id_requests_add();

-- ---------------------------------------------------------------- the applicant's own photo ID on the applicant's link

-- As 20261116190000_funding_f2_b_agreement.sql, with the photo ID request titled for the applicant alone (F2-J 7): each other owner's is
-- asked on that owner's own link (owner_link_ask above).
create or replace function private.funding_link_make(p_client_id bigint, p_contact_id bigint, p_deal_id bigint, p_source text) returns public.document_links
language plpgsql volatile set search_path = ''
as $$
declare
  v public.document_links;
begin
  insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, source)
  values (p_client_id, p_contact_id, p_deal_id, extensions.digest(extensions.gen_random_bytes(32), 'sha256'), now() + interval '14 days', p_source)
  returning * into v;
  insert into public.document_requests (client_id, link_id, kind, position, title, class, item_key)
  values (p_client_id, v.id, 'details', 1, 'Your identity numbers (secure)', null, 'details'),
         (p_client_id, v.id, 'document', 2, 'Business bank statements, last 3 months, all pages', 'bank_statement', 'bank_statements'),
         (p_client_id, v.id, 'document', 3, 'Your photo ID', 'identity', 'owner_id');
  insert into public.document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
  select p_client_id, v.id, 'authorization', 3 + row_number() over (order by k.n), t.title, k.kind, t.id, k.scope
  from (values (1, 'data_sharing', '{"lender_classes": ["Banks and SBA lenders", "Term loan lenders", "Equipment finance lenders", "Merchant cash advance providers",
                                     "Revenue-based financing providers", "Card issuers", "Lending marketplaces (they pass your file to many lenders)"],
                                     "data_classes": ["Application", "Bank statements", "Business documents", "ID documents"]}'::jsonb),
               (2, 'credit_pull', '{"pull_type": "soft"}'::jsonb)) k (n, kind, scope)
  join lateral (select x.id, x.title from public.authorization_texts x where x.client_id = p_client_id and x.kind = k.kind order by x.version desc limit 1) t on true;
  insert into public.document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
  select p_client_id, v.id, 'authorization', (select count(*) + 1 from public.document_requests r where r.client_id = p_client_id and r.link_id = v.id),
         'Fee agreement', 'fee_terms', private.fee_agreement_text_id(p_client_id), private.fee_agreement_terms()
  where exists (select 1 from public.opportunities o join public.pipelines p on p.client_id = o.client_id and p.id = o.pipeline_id
                where o.client_id = p_client_id and o.id = p_deal_id and o.contact_id = p_contact_id and p.key = 'business_funding')
    and private.authorization_in_force(p_client_id, p_contact_id, 'fee_terms', '{"agreement_version": 1}') is null;
  insert into public.document_requests (client_id, link_id, kind, position, title)
  select p_client_id, v.id, 'application', count(*) + 1, 'Review and sign your application' from public.document_requests r where r.client_id = p_client_id and r.link_id = v.id;
  return v;
end;
$$;
revoke execute on function private.funding_link_make(bigint, bigint, bigint, text) from public, anon, authenticated, service_role;
