-- Task F2-H (ruling EN932; task-f2-h-brief.md): the walk-through's dead ends. The committed migrations stay as they are; each function
-- re-created below starts from its newest body, every guard, its security mode, search_path '' and grants kept.
--  * Must fix 1: public.application_ask (new): Send the application's link and the staff form's, on an open business funding file: the
--    contact's newest open link of the deal (EN154: issued, or made in the last minute) whose application still waits, else one made by
--    private.funding_link_make (source staff). public.renewal_start (newest: 20261118080000_funding_f2_f_fix_1.sql) makes the renewal's.
--  * Should fix 4: public.funding_intake_submit (newest: 20261107211425_funding_f1_intake_fix_3.sql) continues on the contact's link only when
--    it asks for the application; else it makes its own, so a link that asks only the fee agreement never swallows the application.
--  * Must fix 2: public.lenders_consent_ask (new): one application authorization request naming every lender asked (by id and by name, a
--    card's issuer as package_check matches it) on the deal's newest open link of its contact, as fee_agreement_ask finds it; with none open,
--    on a link of its own. The Send dialog then approves lenders_consent_ready (new template): client_messages_link_check,
--    private.client_message_link_items (newest: 20261116042202_funding_f2_a0_fix_1.sql) and public.client_message_approve (newest:
--    20261118080000_funding_f2_f_fix_1.sql) take it. The consent stays per lender, by name.
--  * Must fix 3: public.deal_mark_funded (newest: 20261118060000_funding_f2_f_renewals.sql): the lender's submission counts as chosen when it
--    is accepted or funded, or when one of its offers is the client's choice; Mark funded sets it to funded.

-- ---------------------------------------------------------------- Must fix 1: the applicant's link

-- Send the application (the Apply phase) and the staff form's save: any member who reaches the client, on an open business funding file
-- with a contact. Returns the link: the contact's newest open link of the deal whose application request still waits (EN154: issued, or
-- made in the last minute), else one private.funding_link_make makes now, as the online application's (a member's insert: source staff, and
-- the server issues its token right after, askApplication). Then the Send dialog approves application_ready on it, or Copy link shows it.
create function public.application_ask(p_opportunity_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_link bigint;
begin
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id for update;
  perform private.require_client_access(v_deal.client_id); -- null (no such deal) is refused like a client out of reach
  if v_deal.status <> 'open'
     or not exists (select 1 from public.pipelines p join public.clients c on c.id = p.client_id
                    where p.client_id = v_deal.client_id and p.id = v_deal.pipeline_id and p.key = 'business_funding' and c.pack_key = 'funding') then
    raise exception 'The application is sent on an open business funding file.' using errcode = '22023';
  end if;
  if v_deal.contact_id is null then
    raise exception 'Add a contact to this deal first.' using errcode = '22023';
  end if;
  select l.id into v_link
  from public.document_links l
  where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_deal.contact_id
    and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
    and exists (select 1 from public.document_requests r where r.client_id = l.client_id and r.link_id = l.id and r.kind = 'application' and r.status <> 'done')
  order by l.created_at desc, l.id desc
  limit 1
  for update;
  if v_link is null then
    v_link := (private.funding_link_make(v_deal.client_id, v_deal.contact_id, v_deal.id, 'staff')).id;
  end if;
  return v_link;
end;
$$;
revoke execute on function public.application_ask(bigint) from public, anon;
grant execute on function public.application_ask(bigint) to authenticated;

-- As 20261118080000_funding_f2_f_fix_1.sql, plus (Must fix 1) the renewal's applicant link.
create or replace function public.renewal_start(p_opportunity_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_stage_id bigint;
  v_business text;
  v_open int;
  v_new public.opportunities;
  v_funded date; -- fix round 1 (M1)
begin
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_deal.client_id); -- null (no such deal) is refused like a client out of reach
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id for update;
  if v_deal.status <> 'won'
     or not exists (select 1 from public.pipelines p join public.clients c on c.id = p.client_id and c.pack_key = 'funding'
                    where p.id = v_deal.pipeline_id and p.key = 'business_funding') then
    raise exception 'Start a renewal from a funded business funding deal.' using errcode = '22023';
  end if;
  if exists (select 1 from public.opportunities r
             where r.client_id = v_deal.client_id and r.status in ('open', 'won') and private.funding_custom_cents(r.custom, 'renewal_of_deal') = v_deal.id) then
    raise exception 'This file already has a renewal deal.' using errcode = '22023';
  end if;
  select s.id into v_stage_id from public.pipeline_stages s where s.pipeline_id = v_deal.pipeline_id and s.key = 'new_application';
  if v_stage_id is null then
    raise exception 'This pipeline has no New Application stage.' using errcode = '22023';
  end if;
  v_business := private.funding_deal_business(v_deal.client_id, v_deal.id);
  v_funded := private.funding_custom_date(v_deal.custom, 'funded_on');
  select count(*)::int into v_open from public.funding_advances a where a.client_id = v_deal.client_id and a.opportunity_id = v_deal.id and a.status = 'open';
  insert into public.opportunities (client_id, pipeline_id, stage_id, contact_id, company_id, owner_user_id, name, custom)
  values (v_deal.client_id, v_deal.pipeline_id, v_stage_id, v_deal.contact_id, v_deal.company_id, v_deal.owner_user_id, 'Renewal: ' || v_business,
          (select coalesce(jsonb_object_agg(e.key, e.value), '{}') from jsonb_each(coalesce(v_deal.custom, '{}')) e
           where e.key in ('product', 'industry', 'state', 'entity_type', 'business_started_on', 'monthly_revenue_stated', 'annual_revenue_stated',
                           'monthly_card_sales_stated'))
          || jsonb_build_object('renewal_of_deal', v_deal.id, 'existing_advances', least(v_open, 2)))
  returning * into v_new;
  -- the open advances, so the new deal never holds two funded_here rows: our funding as the lender's figure when a balance was confirmed
  -- after the funded day; else (fix round 1, M1) as a statements row with no balance, since its payback is no balance anyone gave
  insert into public.funding_advances (client_id, opportunity_id, lender_name, lender_id, balance_cents, original_cents, payback_cents, payment_cents,
                                       payment_every, terms_text, source, as_of)
  select a.client_id, v_new.id, a.lender_name, a.lender_id, case when c.unconfirmed then null else a.balance_cents end, a.original_cents, a.payback_cents,
         a.payment_cents, a.payment_every, a.terms_text,
         case when a.source <> 'funded_here' then a.source when c.unconfirmed then 'statements' else 'lender' end, a.as_of
  from public.funding_advances a
  cross join lateral (select a.source = 'funded_here' and not coalesce(a.balance_cents is not null and a.as_of > v_funded, false) as unconfirmed) c
  where a.client_id = v_deal.client_id and a.opportunity_id = v_deal.id and a.status = 'open'
  order by a.id;
  insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
  values (v_deal.client_id, v_deal.contact_id, v_deal.id, 'system',
          jsonb_build_object('text', format('Started the renewal of %s''s funding as a new deal.', v_business)), (select auth.uid())),
         (v_deal.client_id, v_deal.contact_id, v_new.id, 'system', jsonb_build_object('text', format('Opened as the renewal of %s.', v_deal.name)), (select auth.uid()));
  -- F2-H (Must fix 1): the renewal is a new application, so it gets the applicant's link as the online application makes one (the server
  -- issues its token: startRenewal)
  if v_new.contact_id is not null then
    perform private.funding_link_make(v_new.client_id, v_new.contact_id, v_new.id, 'staff');
  end if;
  return v_new.id;
end;
$$;
revoke execute on function public.renewal_start(bigint) from public, anon;
grant execute on function public.renewal_start(bigint) to authenticated;

-- ---------------------------------------------------------------- Should fix 4: the online application continues on the application's link

-- As 20261107211425_funding_f1_intake_fix_3.sql, except that the on-file path continues only on a link of the contact that asks for the application.
create or replace function public.funding_intake_submit(p_client text, p_answers jsonb, p_ip text, p_user_agent text, p_form_version int, p_form_sha256 bytea)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  c public.clients := private.funding_intake_client(p_client);
  v_first text;
  v_last text;
  v_email text := lower(btrim(coalesce(p_answers ->> 'email', '')));
  v_phone text := btrim(coalesce(p_answers ->> 'phone', ''));
  v_share bigint;
  v_texts boolean := coalesce((p_answers ->> 'texts')::boolean, false);
  v_marketing boolean := coalesce((p_answers ->> 'marketing')::boolean, false);
  v_utm text;
  v_evidence text;
  v_pipeline bigint;
  v_stage bigint;
  v_contact bigint;
  v_deal bigint;
  v_link public.document_links;
  v_name text;
begin
  if c.id is null then
    return 'gone';
  end if;
  if jsonb_typeof(p_answers) is distinct from 'object' or p_form_version is null or octet_length(p_form_sha256) is distinct from 32 then
    raise exception 'not an application' using errcode = '22023';
  end if;
  v_first := private.intake_text(p_answers, 'first_name', 1, 100);
  v_last := private.intake_text(p_answers, 'last_name', 1, 100);
  if char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or v_phone !~ '^\+[1-9][0-9]{1,14}$' then
    raise exception 'an answer out of bounds: email or phone' using errcode = '22023';
  end if;
  v_share := private.intake_int(p_answers, 'ownership_percent', 1, 100);
  v_utm := concat_ws(' / ', private.intake_text(p_answers, 'utm_source', 0, 100), private.intake_text(p_answers, 'utm_medium', 0, 100),
                     private.intake_text(p_answers, 'utm_campaign', 0, 100));
  select p.id, s.id into v_pipeline, v_stage from public.pipelines p join public.pipeline_stages s on s.pipeline_id = p.id and s.key = 'new_application'
  where p.client_id = c.id and p.key = 'business_funding';
  if v_stage is null then
    raise exception 'the client has no business funding pipeline' using errcode = '22023';
  end if;

  -- EN661 m-2: two first submits of one new email at the same instant run in turn, so the second finds the first's contact
  perform pg_advisory_xact_lock(hashtextextended('funding_intake:' || c.id || ':' || v_email, 0));
  -- C1: any contact of this client with this email, whatever it has
  select k.id into v_contact
  from public.contacts k
  left join lateral (select max(o.created_at) as newest from public.opportunities o
                     where o.client_id = k.client_id and o.contact_id = k.id and o.pipeline_id = v_pipeline and o.status = 'open') d on true
  where k.client_id = c.id and k.email_key = v_email
  order by d.newest desc nulls last, k.updated_at desc, k.id desc
  limit 1;

  if v_contact is not null then
    -- EN667 R2-I1: a held box stays held only while every submit of this email ticked it, so boxes a stranger ticked first never ride on
    -- the person's own later submit (only a new person's submit holds boxes; a later one can only drop them)
    delete from private.funding_intake_held_consents h
    where h.client_id = c.id and h.contact_id = v_contact and not (case when h.channel = 'sms' then v_texts else v_marketing end);
    select o.id into v_deal from public.opportunities o
    where o.client_id = c.id and o.contact_id = v_contact and o.pipeline_id = v_pipeline and o.status = 'open'
    order by o.created_at desc, o.id desc limit 1;
    if v_deal is null then
      select coalesce(nullif(btrim(concat_ws(' ', k.first_name, k.last_name)), ''), 'Online application') into v_name from public.contacts k where k.id = v_contact;
      insert into public.opportunities (client_id, pipeline_id, stage_id, contact_id, name) values (c.id, v_pipeline, v_stage, v_contact, left(v_name, 200))
      returning id into v_deal;
      v_link := private.funding_link_make(c.id, v_contact, v_deal, 'online_application');
    else
      -- F2-H (Should fix 4): only a link of this contact that asks for the application is the one continued, so a link that asks only the
      -- fee agreement (fee_agreement_ask) never takes the application's place
      select l.* into v_link from public.document_links l
      where l.client_id = c.id and l.opportunity_id = v_deal and l.contact_id = v_contact and l.revoked_at is null
        and exists (select 1 from public.document_requests r where r.client_id = l.client_id and r.link_id = l.id and r.kind = 'application')
      order by l.created_at desc, l.id desc limit 1;
      -- EN665 R-m1: only this contact's links on the deal count (members can change a deal's contact)
      if v_link.id is null and exists (select 1 from public.document_links l where l.client_id = c.id and l.opportunity_id = v_deal and l.contact_id = v_contact
                                         and exists (select 1 from public.document_requests r
                                                     where r.client_id = l.client_id and r.link_id = l.id and r.kind = 'application')) then
        -- EN661 I-2: staff turned this file's link off; no new link and no email, a staff task instead (and the note below, as always)
        insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id, engine_key)
        select c.id, v_contact, v_deal, 'Someone asked to continue this file on the online application; its link is turned off', now(), o.owner_user_id,
               'intake_link_off:' || v_deal
        from public.opportunities o where o.client_id = c.id and o.id = v_deal
        on conflict (client_id, engine_key) do update set done_at = null;
      elsif v_link.id is null then
        v_link := private.funding_link_make(c.id, v_contact, v_deal, 'staff'); -- a deal with no application link; a staff-entered file stays one (I13)
      end if;
    end if;
    insert into public.activities (client_id, contact_id, opportunity_id, type, body)
    values (c.id, v_contact, v_deal, 'note', jsonb_build_object('text', left(format('Typed on the online application, not verified: name %s, phone %s%s.', concat_ws(' ', v_first, v_last), v_phone,
      concat(case when v_texts then '; texts box ticked' end, case when v_marketing then '; other funding options box ticked' end)), 2000)));
    if v_link.id is not null then
      perform private.link_system_email(v_link, 'application_continue');
    end if;
    perform private.audit(c.agency_id, c.id, 'funding.intake', 'opportunity', v_deal::text, null, jsonb_build_object('source', 'form', 'path', 'on_file'), null);
    return 'email';
  end if;

  insert into public.contacts (client_id, first_name, last_name, email, phone, source, custom)
  values (c.id, v_first, v_last, v_email, v_phone, 'Online application',
          jsonb_build_object('ownership_percent', v_share, 'lead_source_detail', concat_ws(' · ', 'Online application', nullif(v_utm, ''))))
  returning id into v_contact;
  insert into public.opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  values (c.id, v_pipeline, v_stage, v_contact, left(concat_ws(' ', v_first, v_last), 200))
  returning id into v_deal;
  v_link := private.funding_link_make(c.id, v_contact, v_deal, 'online_application');
  v_evidence := left(format('online application form v%s, text sha256 %s, ip %s, browser %s', p_form_version, encode(p_form_sha256, 'hex'),
                            coalesce(left(nullif(btrim(p_ip), ''), 100), 'unknown'), coalesce(left(nullif(btrim(p_user_agent), ''), 300), 'unknown')), 1000);
  insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
  select c.id, v_contact, x.channel, x.purpose, 'granted', 'online application', v_evidence
  from (values ('email', 'transactional'), ('voice', 'transactional')) x (channel, purpose);
  -- EN665 note (a): the optional boxes wait for the inbox: written when the first step 2 is posted through the emailed link
  insert into private.funding_intake_held_consents (client_id, contact_id, link_id, channel, purpose, evidence)
  select c.id, v_contact, v_link.id, x.channel, x.purpose, v_evidence
  from (values ('email', 'marketing', v_marketing), ('voice', 'marketing', v_marketing), ('sms', 'transactional', v_texts)) x (channel, purpose, given)
  where x.given;
  -- EN667 R2-m2: one deal note names the boxes held, so staff can see them before the applicant continues
  if v_marketing or v_texts then
    insert into public.activities (client_id, contact_id, opportunity_id, type, body)
    values (c.id, v_contact, v_deal, 'note', jsonb_build_object('text', 'Ticked on the online application, waiting for the applicant to continue from the emailed link: '
      || concat_ws('; ', case when v_marketing then 'other funding options by email and phone' end, case when v_texts then 'texts' end) || '.'));
  end if;
  perform private.audit(c.agency_id, c.id, 'funding.intake', 'opportunity', v_deal::text, null, jsonb_build_object('source', 'form', 'path', 'new'), null);
  -- EN662 (I-1 option B): a new person continues from the emailed link, as Save and finish later always did: the browser that submitted
  -- holds no token, so whoever typed the email gets nothing the inbox does not
  perform private.link_system_email(v_link, 'application_continue');
  return 'email';
end;
$$;
revoke execute on function public.funding_intake_submit(text, jsonb, text, text, int, bytea) from public, anon, authenticated;
grant execute on function public.funding_intake_submit(text, jsonb, text, text, int, bytea) to service_role;

-- ---------------------------------------------------------------- Must fix 2: the lenders' application consent

-- "Ask Dana to allow these lenders" (the package's refusal): any member who reaches the client, on an open funding file with a contact and
-- the lender hub. One application authorization request names every lender asked, in the order given, by id and by the name the client
-- reads (FR28), with the product and, for a card, the issuer (one per issuer, as package_check matches it); the capture adds the deal's id.
-- It goes on the deal's newest open link of its contact (EN154: issued, or made in the last minute), as fee_agreement_ask finds it, unless
-- that link already asks exactly this; with none open, on a link of its own. Returns the link's id. The Send dialog then approves
-- lenders_consent_ready on it (or, where no client email can go, Copy link shows it).
create function public.lenders_consent_ask(p_opportunity_id bigint, p_product text, p_lender_ids bigint[], p_issuer text default null) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_issuer text := nullif(btrim(coalesce(p_issuer, '')), '');
  v_card boolean;
  v_ids bigint[];
  v_names text[];
  v_text_id bigint;
  v_title text;
  v_scope jsonb;
  v_link bigint;
begin
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id for update;
  perform private.require_client_access(v_deal.client_id); -- null (no such deal) is refused like a client out of reach
  perform private.require_module(v_deal.client_id, 'lender_hub'); -- PL001: the lenders are the lender hub's (plans spec §9.4)
  if v_deal.status <> 'open' or not exists (select 1 from public.clients c where c.id = v_deal.client_id and c.pack_key = 'funding') then
    raise exception 'The lenders are asked for on an open funding file.' using errcode = '22023';
  end if;
  if v_deal.contact_id is null then
    raise exception 'Add a contact to this deal first.' using errcode = '22023';
  end if;
  if not coalesce(p_product = any (public.funding_product_options()), false) then
    raise exception 'Choose a funding product.' using errcode = '22023';
  end if;
  -- each lender once, in the order given, every one this client's
  select array_agg(l.id order by x.n), array_agg(l.name order by x.n) into v_ids, v_names
  from (select distinct on (u.id) u.id, u.n from unnest(p_lender_ids) with ordinality u (id, n) order by u.id, u.n) x
  join public.lenders l on l.client_id = v_deal.client_id and l.id = x.id;
  if coalesce(cardinality(p_lender_ids), 0) not between 1 and 20 or array_position(p_lender_ids, null) is not null
     or coalesce(cardinality(v_ids), 0) <> (select count(distinct u) from unnest(p_lender_ids) u) then
    raise exception 'Choose the lenders again: one is not a lender of this client.' using errcode = '22023';
  end if;
  v_card := p_product in ('Business credit card', '0% card') or coalesce(v_deal.custom -> 'card_product' = 'true'::jsonb, false);
  if v_card and (v_issuer is null or char_length(v_issuer) > 120) then
    raise exception 'Enter the card issuer: one application per issuer.' using errcode = '22023';
  end if;
  select t.id, t.title into v_text_id, v_title from public.authorization_texts t
  where t.client_id = v_deal.client_id and t.kind = 'application' order by t.version desc limit 1;
  if v_text_id is null then
    raise exception 'Publish the application authorization text first, under Settings, Authorizations.' using errcode = '22023';
  end if;
  v_scope := jsonb_build_object('product', p_product, 'lender_ids', to_jsonb(v_ids), 'lender_names', to_jsonb(v_names))
             || case when v_card then jsonb_build_object('issuer', v_issuer) else '{}' end;
  select l.id into v_link
  from public.document_links l
  where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_deal.contact_id
    and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
  order by l.created_at desc, l.id desc
  limit 1
  for update;
  if v_link is null then
    insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_by)
    values (v_deal.client_id, v_deal.contact_id, v_deal.id, extensions.digest(extensions.gen_random_bytes(32), 'sha256'), now() + interval '14 days',
            (select auth.uid()))
    returning id into v_link;
  end if;
  if not exists (select 1 from public.document_requests r
                 where r.client_id = v_deal.client_id and r.link_id = v_link and r.kind = 'authorization' and r.authorization_kind = 'application'
                   and r.scope = v_scope and r.status = 'needed') then
    insert into public.document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
    select v_deal.client_id, v_link, 'authorization', coalesce(max(r.position), 0) + 1, v_title, 'application', v_text_id, v_scope
    from public.document_requests r where r.client_id = v_deal.client_id and r.link_id = v_link;
  end if;
  return v_link;
end;
$$;
revoke execute on function public.lenders_consent_ask(bigint, text, bigint[], text) from public, anon;
grant execute on function public.lenders_consent_ask(bigint, text, bigint[], text) to authenticated;

-- lenders_consent_ready carries the link, so it goes only with it and a person's approval (as fee_agreement_ready)
alter table public.client_messages
  drop constraint client_messages_link_check,
  add constraint client_messages_link_check check (
    template not in ('documents_missing', 'stip_requested', 'offer_ready', 'application_ready', 'application_continue', 'link_new',
                     'fee_agreement_ready', 'owner_sign_ready', 'lenders_consent_ready')
    or (link_id is not null and (approval = 'system' or approved_at is not null)));

-- As 20261116042202_funding_f2_a0_fix_1.sql, plus lenders_consent_ready: the link's application authorization requests.
create or replace function private.client_message_link_items(p_client_id bigint, p_link_id bigint, p_template text, p_item_keys text[]) returns jsonb
language sql stable set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('item_key', r.item_key, 'title', r.title,
                                               -- F1-2g (C463): the deal's vault holds the item; fix round 1 (I1): never a lender's condition
                                               'status', case when r.item_key = any (h.held) and r.stip_id is null and r.status <> 'done' then 'accepted'
                                                              when st.status in ('received', 'sent_to_lender') and r.status in ('needed', 'replace')
                                                              then 'received' else r.status end)
                            order by r.position, r.id), '[]')
  from public.document_requests r
  cross join (select private.funding_items_held(p_client_id, (select l.opportunity_id from public.document_links l
                                                              where l.client_id = p_client_id and l.id = p_link_id)) as held) h
  left join public.submission_stips st on st.client_id = r.client_id and st.id = r.stip_id
  where r.client_id = p_client_id and r.link_id = p_link_id
    and case p_template
          when 'application_ready' then r.kind = 'application'
          when 'owner_sign_ready' then r.kind = 'application' -- F2-A0 fix round 1 (C1): the owner signs on their own link
          when 'fee_agreement_ready' then r.kind = 'authorization' and r.authorization_kind = 'fee_terms' -- F2-A0 fix round 1 (C1)
          when 'lenders_consent_ready' then r.kind = 'authorization' and r.authorization_kind = 'application' -- F2-H (Must fix 2)
          when 'stip_requested' then r.kind = 'stip' and r.item_key = any (p_item_keys)
          when 'documents_missing' then
            case when cardinality(p_item_keys) = 0 then r.kind in ('document', 'stip')
                 else r.kind in ('document', 'stip', 'details') and r.item_key = any (p_item_keys) end
          else false end
    and private.funding_stip_asked(r.client_id, r.stip_id)
    and st.status is distinct from 'cleared';
$$;
revoke execute on function private.client_message_link_items(bigint, bigint, text, text[]) from public, anon, authenticated, service_role;

-- As 20261118080000_funding_f2_f_fix_1.sql, plus lenders_consent_ready: its link is the one whose application authorization waits (the send's
-- helper), else FN010 in the Ask's words; class document; its own fallback title.
create or replace function public.client_message_approve(p_opportunity_id bigint, p_template text, p_values jsonb, p_item_keys text[], p_reminders boolean)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_keys text[] := coalesce(p_item_keys, '{}');
  v_values jsonb := coalesce(p_values, '{}');
  v_reminders boolean := coalesce(p_reminders, false);
  v_approved timestamptz := clock_timestamp();
  v_link_id bigint;
  v_ids bigint[];
  v_template text := p_template; -- C480: the template the message goes with
  v_contact bigint; -- F2-A0: who the message goes to (the deal's contact, or the owner of owner_sign_ready)
  v_first text; -- F2-A0: the recipient's first name, as the refusals and fallback titles say it
  v_paid record; -- F2-F (C569): the file's paid down, for the refusal's words
begin
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_deal.client_id); -- null (no such deal) is refused like a client out of reach
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  if not exists (select 1 from public.clients c where c.id = v_deal.client_id and c.pack_key = 'funding') then
    raise exception 'Messages to clients are for deals of clients on the funding pack.' using errcode = '22023';
  end if;
  perform private.require_module(v_deal.client_id, 'lender_hub');
  if p_template in ('application_continue', 'link_new') then
    raise exception 'The system sends this message itself.' using errcode = '22023';
  end if;
  if p_template is null or p_template not in ('documents_missing', 'stip_requested', 'offer_ready', 'application_ready', 'status_update',
                                              'fee_agreement_ready', 'owner_sign_ready', 'renewal_ready', 'growth_steps', 'lenders_consent_ready') then
    raise exception 'not a message staff approve' using errcode = '22023';
  end if;
  if v_reminders and p_template not in ('documents_missing', 'stip_requested', 'application_ready') then
    raise exception 'Reminders go only with documents, a lender''s item or the application.' using errcode = '22023';
  end if;
  if jsonb_typeof(v_values) is distinct from 'object' then
    raise exception 'values are an object' using errcode = '22023';
  end if;
  if not (v_keys <@ private.funding_item_keys()) or cardinality(v_keys) > 20 or array_position(v_keys, null) is not null
     or (p_template = 'stip_requested' and cardinality(v_keys) = 0)
     or (p_template not in ('documents_missing', 'stip_requested') and cardinality(v_keys) > 0) then
    raise exception 'Choose the items this message asks for.' using errcode = '22023';
  end if;
  if v_deal.contact_id is null then
    raise exception 'Add a contact to this deal first.' using errcode = '22023';
  end if;
  -- F2-A0 (§5.2 h, G5): the four F-2 messages are business funding documents and offers; funding is never offered to consumers
  if p_template in ('fee_agreement_ready', 'owner_sign_ready', 'renewal_ready', 'growth_steps')
     and not exists (select 1 from public.pipelines p where p.client_id = v_deal.client_id and p.id = v_deal.pipeline_id and p.key = 'business_funding') then
    raise exception 'This message is for business funding deals only.' using errcode = '22023';
  end if;
  v_contact := v_deal.contact_id;
  -- F2-A0 (§5.2 h, §6.3): an owner's signature goes to that owner, another contact of the deal's company with a whole share of 20% or more
  -- (a JSON number, as private.funding_items_held counts owners)
  if p_template = 'owner_sign_ready' then
    v_contact := case when v_values ->> 'contact_id' ~ '^[1-9][0-9]{0,17}$' then (v_values ->> 'contact_id')::bigint end;
    if not exists (select 1 from public.contacts k
                   cross join lateral (select case when jsonb_typeof(k.custom -> 'ownership_percent') = 'number' then (k.custom ->> 'ownership_percent')::numeric end as share) s
                   where k.client_id = v_deal.client_id and k.id = v_contact and k.id <> v_deal.contact_id
                     -- EN913: the deal's company, else its contact's (a deal made from New deal has none yet), as private.deal_owner reads it
                     and k.company_id = coalesce(v_deal.company_id, (select a.company_id from public.contacts a
                                                                     where a.client_id = v_deal.client_id and a.id = v_deal.contact_id))
                     and s.share = trunc(s.share) and s.share between 20 and 100) then
      raise exception 'Only owners with 20%% or more are asked.' using errcode = '22023';
    end if;
  end if;
  select nullif(btrim(k.first_name), '') into v_first from public.contacts k where k.client_id = v_deal.client_id and k.id = v_contact;
  if p_template in ('renewal_ready', 'growth_steps') then
    -- F2-A0 (§5.2 h, G5): the two "other funding" emails go on a won or lost deal, under the contact's email marketing consent
    if v_deal.status not in ('won', 'lost') then
      raise exception 'This email goes only on a won or lost deal.' using errcode = '22023';
    end if;
    if coalesce((select c.status from public.consents c
                 where c.client_id = v_deal.client_id and c.contact_id = v_contact and c.channel = 'email' and c.purpose = 'marketing'
                 order by c.captured_at desc, c.id desc limit 1), '') <> 'granted' then
      raise exception '%', format('%s has not agreed to emails about other funding. Call instead.', coalesce(v_first, 'This contact')) using errcode = '22023';
    end if;
    -- F2-F (C569, §10.2, D7): a renewal email only once the renewal is due: a balance the lender confirmed in the last 30 days [A] that reaches
    -- 50% paid down, never on the estimate alone
    if p_template = 'renewal_ready' and not private.funding_renewal_due(v_deal.client_id, v_deal.id) then
      select p.* into v_paid from private.funded_paid_down(v_deal.client_id, v_deal.id, private.client_today(v_deal.client_id)) p;
      if v_deal.status <> 'won' or v_paid.lender is null then
        raise exception 'A renewal email goes only on a funded file.' using errcode = '22023';
      -- fix round 1 (M5): a balance dated after today is not a fresh one
      elsif v_paid.basis = 'confirmed' and v_paid.as_of between private.client_today(v_deal.client_id) - 30 and private.client_today(v_deal.client_id) then
        raise exception '%', format('%s''s confirmed balance is under 50%% paid down. Email about a renewal once it reaches 50%%.', v_paid.lender) using errcode = '22023';
      end if;
      raise exception '%', format('Confirm the balance with %s first.', v_paid.lender) using errcode = '22023';
    end if;
  -- fix round 1 (I2): nothing more goes to the client of a closed deal (the send would skip it, DEAL_CLOSED)
  elsif v_deal.status is distinct from 'open' then
    raise exception 'This deal is closed: nothing more goes to the client.' using errcode = '22023';
  end if;
  if p_template not in ('status_update', 'renewal_ready', 'growth_steps') then
    -- C480 (Task F1-2j, task-f1-8-review.md M3): a lender's item reminded with the stip email, while none of its keys still waits as a
    -- lender's item on an open link and an open link asks them as the catalogue's requests that wait (F1-2i's "Photo ID, owner 2 of 2"
    -- beside a condition of the key still Requested, or one whose file the client already sent), goes with the template of that open
    -- request's kind: the documents email, which lists them. Fix round 2 (EN763, M1): checked key by key, so mixed keys with a lender's
    -- item still waiting keep the stip email's own refusal (FN010). A key no open link asks is still FN010.
    if p_template = 'stip_requested'
       and not exists (select 1 from public.document_links l
                       where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_contact
                         and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
                         and private.client_message_link_waits(l.client_id, l.id, 'stip_requested', v_keys))
       and exists (select 1 from public.document_links l
                   where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_contact
                     and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
                     and private.client_message_link_asks(l.client_id, l.id, 'documents_missing', v_keys)
                     and private.client_message_link_waits(l.client_id, l.id, 'documents_missing', v_keys)) then
      v_template := 'documents_missing';
    end if;
    -- the deal's open links for its contact (F2-A0: the recipient's), as stip_ask_client and offer_publish find them (EN154: issued, or made
    -- in the last minute), newest first; fix round 1 (I2): the newest that asks for what the message names (the items the send reads), not
    -- just the newest
    select l.id into v_link_id
    from public.document_links l
    where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_contact
      and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
      and case v_template
            when 'offer_ready' then true
            when 'application_ready' then exists (select 1 from public.document_requests r
                                                  where r.client_id = l.client_id and r.link_id = l.id and r.kind = 'application' and r.status <> 'done')
            -- F2-A0 fix round 1 (EN882, C1): owner_sign_ready and fee_agreement_ready take this branch too, the send's own helper
            -- (client_message_link_items): the owner's link whose application request waits, the link whose fee_terms request waits
            else private.client_message_link_asks(l.client_id, l.id, v_template, v_keys)
                 -- fix round 2 (RR-M3): "every item" goes where an item still waits; items named keep the newest link that asks them
                 and (cardinality(v_keys) > 0 or private.client_message_link_waits(l.client_id, l.id, v_template, v_keys)) end
    order by l.created_at desc, l.id desc
    limit 1;
    if v_link_id is null then
      -- F2-A0 (§5.2 h): the Ask button made the link, so pressing it again is the way out
      if v_template = 'fee_agreement_ready' then
        raise exception '%', format('No open link of this deal asks for the fee agreement. Press Ask %s again.', coalesce(v_first, 'the contact')) using errcode = 'FN010';
      -- F2-H (Must fix 2): the consent's Ask made the link too
      elsif v_template = 'lenders_consent_ready' then
        raise exception '%', format('No open link of this deal asks %s to allow the lenders. Press Ask %s again.', coalesce(v_first, 'the contact'),
                                    coalesce(v_first, 'the contact')) using errcode = 'FN010';
      elsif v_template = 'owner_sign_ready' then
        raise exception '%', format('No open link of this deal asks %s to sign the application. Press Ask %s again.', coalesce(v_first, 'the owner'), coalesce(v_first, 'the owner'))
          using errcode = 'FN010';
      elsif not exists (select 1 from public.document_links l
                     where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_contact
                       and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')) then
        raise exception 'This deal has no open link for its contact. Make one first.' using errcode = '22023';
      elsif v_template = 'application_ready' then
        raise exception 'This deal''s link has no application to sign.' using errcode = '22023';
      -- fix round 2 (RR-M3): "every item", and links ask for items but none of them waits any more
      elsif cardinality(v_keys) = 0
            and exists (select 1 from public.document_links l
                        where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_contact
                          and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
                          and private.client_message_link_asks(l.client_id, l.id, v_template, v_keys)) then
        raise exception 'We already have everything this message asks for.' using errcode = '22023';
      end if;
      raise exception 'No open link of this deal asks for these items. Ask for them on the client''s link first.' using errcode = 'FN010';
    end if;
    -- a message whose every item the client already sent would skip itself at once (RECEIVED): the member is told now; F1-2g fix round 1
    -- (M3): in plain words, whoever sent it (staff may hold it in the vault)
    if v_template in ('documents_missing', 'stip_requested')
       and not private.client_message_link_waits(v_deal.client_id, v_link_id, v_template, v_keys) then
      raise exception 'We already have everything this message asks for.' using errcode = '22023';
    end if;
  end if;
  if p_template = 'offer_ready'
     and not exists (select 1 from public.offers f
                     join public.submissions u on u.client_id = f.client_id and u.id = f.submission_id
                     where f.client_id = v_deal.client_id and f.opportunity_id = v_deal.id and f.published_at is not null
                       and u.status not in ('declined', 'withdrawn')) then
    raise exception 'Publish the offer first.' using errcode = '22023';
  end if;

  with made as (
    insert into public.client_messages (client_id, contact_id, opportunity_id, template, content_class, "values", fallback_title, assignee_user_id, due_at,
                                        approval, approved_by, approved_at, link_id, item_keys)
    select v_deal.client_id, v_contact, v_deal.id, v_template,
           case v_template when 'stip_requested' then 'stip' when 'documents_missing' then 'document' when 'application_ready' then 'document'
                           when 'fee_agreement_ready' then 'document' when 'owner_sign_ready' then 'document' when 'lenders_consent_ready' then 'document'
                           when 'renewal_ready' then 'offer' when 'growth_steps' then 'offer' else 'status' end,
           v_values - array['business', 'first_name', 'link', 'missing', 'total', 'stip', 'count', 'contact_id'], -- F2-A0: the owner is the row's contact
           left(case v_template when 'fee_agreement_ready' then format('Send %s the fee agreement', coalesce(v_first, 'the contact'))
                                when 'owner_sign_ready' then format('Ask %s to sign the application', coalesce(v_first, 'the owner'))
                                when 'lenders_consent_ready' then format('Ask %s to allow the lenders', coalesce(v_first, 'the contact'))
                                when 'renewal_ready' then format('Call %s about a renewal', coalesce(v_first, 'the contact'))
                                when 'growth_steps' then format('Call %s about the growth steps', coalesce(v_first, 'the contact'))
                else 'Send the client: ' || case v_template when 'documents_missing' then 'Documents still missing' when 'stip_requested' then 'One more item'
                                                            when 'offer_ready' then 'Your offer is ready to review'
                                                            when 'application_ready' then 'Your application is ready to sign' else 'An update on your file' end end, 200),
           -- the deal owner while they work on the client, else the member who approved
           case when v_deal.client_id in (select private.client_ids_of(v_deal.owner_user_id)) then v_deal.owner_user_id else (select auth.uid()) end,
           now() + d.n * interval '1 day', 'person', (select auth.uid()), v_approved, v_link_id, v_keys
    from unnest(case when v_reminders then array[0, 1, 3, 7] else array[0] end) d (n)
    returning id
  )
  select array_agg(made.id order by made.id) into v_ids from made;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_deal.client_id), v_deal.client_id, 'funding.message_approve', 'opportunity',
                        v_deal.id::text, null,
                        jsonb_build_object('template', v_template, 'item_keys', to_jsonb(v_keys), 'reminders', v_reminders, 'messages', to_jsonb(v_ids)),
                        (select auth.uid()));
  return v_ids[1];
end;
$$;
revoke execute on function public.client_message_approve(bigint, text, jsonb, text[], boolean) from public, anon, authenticated, service_role;
grant execute on function public.client_message_approve(bigint, text, jsonb, text[], boolean) to authenticated;

-- ---------------------------------------------------------------- Must fix 3: the client's choice opens Mark funded

-- As 20261118060000_funding_f2_f_renewals.sql, except that the lender's submission counts as chosen once the client chose one of its offers.
create or replace function public.deal_mark_funded(p_opportunity_id bigint, p_lender_id bigint, p_funded_on date, p_funded_cents bigint,
  p_net_disbursed_cents bigint, p_fee_bp int default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_hub boolean;
  v_deal public.opportunities;
  v_tz text;
  v_lender_name text;
  v_marked_lender bigint;
  v_marked_reason text;
  v_marked boolean;
  v_submitted boolean;
  v_submission_id bigint;
  v_submission_status text;
  v_product text;
  v_bars_fee boolean;
  v_position int;
  v_reason text;
  v_fee_id bigint;
  v_fee jsonb;
  v_rule public.lender_commission_rules;
  v_agreement public.lender_agreements;
  v_funded_stage_id bigint;
  v_expected bigint;
  v_due date;
  v_late date;
  v_clawback_ends date;
  v_renewal date;
  v_fee_made boolean := false;
  v_offer public.offers; -- F2-D: the funded offer (none without the lender hub or an accepted offer)
  v_eligible date; -- F2-F: the day of the payment that brings the funded offer to 50% paid down (none without its schedule)
  v_ask date; -- F2-F: when the balance task is due
  v_task bigint;
begin
  select o.client_id into v_client_id from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_client_id); -- null (no such deal) is refused like a client out of reach
  -- PL16: the lender and its commission are the lender hub's (plans spec §9.4): a lender given without it is refused with PL001
  if p_lender_id is not null then
    perform private.require_module(v_client_id, 'lender_hub');
  end if;
  v_hub := private.client_has_module(v_client_id, 'lender_hub');
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id for update;
  if not exists (select 1 from public.pipelines p join public.clients c on c.id = p.client_id and c.pack_key = 'funding'
                 where p.id = v_deal.pipeline_id and p.key in ('business_funding', 'personal_funding')) then
    raise exception 'Mark funded is for deals in a funding pipeline.' using errcode = '22023';
  end if;
  -- F2-E (§8.2): the watch already made this file's one fee line (void or not); this funding is a new file's
  if exists (select 1 from public.funding_watches w where w.client_id = v_client_id and w.opportunity_id = p_opportunity_id and w.fee_id is not null) then
    raise exception 'This file already has a fee from the 120-day watch. Start a new file for this funding.' using errcode = '22023';
  end if;
  -- FR59: only a holder of the money power chooses the fee rate (no oracle: 42501 "client not found"), within deal_fees' range
  if p_fee_bp is not null then
    perform private.require_money(v_client_id);
    if p_fee_bp not between 0 and 5000 then
      raise exception 'Enter a client fee from 0 to 50 percent.' using errcode = '22023';
    end if;
  end if;

  -- already marked: only the same lender and figures. With the hub the commission row marks it; without it, the deal won or its fee line
  -- (F2-A: a void fee line is no fee)
  if v_hub then
    select m.lender_id, m.fee_reason into v_marked_lender, v_marked_reason
    from public.commissions m where m.client_id = v_client_id and m.opportunity_id = p_opportunity_id;
    v_marked := found;
  else
    v_marked := v_deal.status = 'won'
                or exists (select 1 from public.deal_fees f where f.client_id = v_client_id and f.opportunity_id = p_opportunity_id and f.status <> 'void');
  end if;
  if (v_deal.status = 'won' or v_marked)
     and (not v_marked or v_marked_lender is distinct from p_lender_id
          or v_deal.custom ->> 'funded_on' is distinct from to_char(p_funded_on, 'YYYY-MM-DD')
          or v_deal.custom -> 'funded_amount' is distinct from to_jsonb(p_funded_cents)
          or v_deal.custom -> 'net_disbursed' is distinct from to_jsonb(p_net_disbursed_cents)) then
    raise exception 'This deal is already marked funded with other figures.' using errcode = '22023';
  end if;

  -- the facts of the fee rule: the submissions and the lender's agreements with the hub; the deal's own fields always
  if v_hub then
    v_submitted := exists (select 1 from public.submissions s where s.client_id = v_client_id and s.opportunity_id = p_opportunity_id);
    select s.id, s.status, s.product into v_submission_id, v_submission_status, v_product
    from public.submissions s
    where s.client_id = v_client_id and s.opportunity_id = p_opportunity_id and s.lender_id = p_lender_id
      -- F2-H (Must fix 3): chosen is accepted or funded, or one of its offers the client chose (markFundedState reads the same)
      and (s.status in ('accepted', 'funded')
           or exists (select 1 from public.offers f where f.client_id = s.client_id and f.submission_id = s.id and f.client_choice = 'accepted'))
    order by s.status = 'accepted' desc, s.id desc
    limit 1
    for update;
    -- F2-D: the funded offer is the accepted offer of the funded submission
    select f.* into v_offer from public.offers f
    where f.client_id = v_client_id and f.submission_id = v_submission_id and f.client_choice = 'accepted'
    order by f.id desc
    limit 1;
    v_bars_fee := (select coalesce(bool_and(a.extra_client_fee_allowed is false), false) from public.lender_agreements a
                   where a.client_id = v_client_id and a.lender_id = p_lender_id and a.status = 'active');
  end if;
  v_product := coalesce(v_product, v_deal.custom ->> 'product');
  v_reason := case
    when v_hub and not v_submitted then 'never_submitted'
    when v_product = 'SBA' or coalesce(v_deal.custom -> 'sba_deal' = 'true'::jsonb, false) then 'sba'
    when v_product in ('Business credit card', '0% card') or coalesce(v_deal.custom -> 'card_product' = 'true'::jsonb, false) then 'card_product'
    when v_bars_fee then 'lender_bars_fee'
  end;
  -- C397, C398: the fee is the one the client agreed to, named in the newest fee consent in force for the deal's contact; none is figured
  if v_reason is null then
    v_fee_id := private.authorization_in_force(v_client_id, v_deal.contact_id, 'fee_terms', '{}'::jsonb);
    select a.scope into v_fee from public.authorizations a where a.client_id = v_client_id and a.id = v_fee_id;
    if not coalesce(v_fee ? 'fee_cents' or v_fee ? 'fee_bp', false) then
      v_reason := 'no_fee_agreed';
      v_fee := null;
    end if;
  end if;

  select s.id into v_funded_stage_id from public.pipeline_stages s where s.pipeline_id = v_deal.pipeline_id and s.key = 'funded';
  if v_marked then
    if v_deal.status <> 'won' then -- moved off Funded since: back to Funded, the money rows as they are
      if v_funded_stage_id is null then
        raise exception 'This pipeline has no Funded stage.' using errcode = '22023';
      end if;
      perform set_config('trifecta.marking_funded', 'on', true);
      update public.opportunities o set stage_id = v_funded_stage_id, status = 'won', closed_at = now() where o.id = p_opportunity_id;
      perform set_config('trifecta.marking_funded', 'off', true);
      insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
      values (v_client_id, v_deal.contact_id, p_opportunity_id, 'stage_change',
              jsonb_build_object('from_stage_id', v_deal.stage_id, 'to_stage_id', v_funded_stage_id), (select auth.uid()));
    end if;
    if not v_hub then
      return jsonb_build_object('fee', 'exists', 'commission', 'off');
    end if;
    return jsonb_build_object(
      'fee', case when exists (select 1 from public.deal_fees f where f.client_id = v_client_id and f.opportunity_id = p_opportunity_id)
                  then 'exists' else v_marked_reason end,
      'commission', case when exists (select 1 from public.commissions m
                                      where m.client_id = v_client_id and m.opportunity_id = p_opportunity_id and m.expected_cents is not null)
                         then 'exists' else 'not_stated' end);
  end if;

  select c.timezone into v_tz from public.clients c where c.id = v_client_id;
  if p_funded_on is null or p_funded_on > (now() at time zone v_tz)::date
     or p_funded_cents is null or p_funded_cents not between 1 and 100000000000
     or p_net_disbursed_cents is null or p_net_disbursed_cents not between 1 and p_funded_cents then
    raise exception 'Enter the funded date (today or earlier), the funded amount and the net disbursed (at most the funded amount).' using errcode = '22023';
  end if;
  if p_fee_bp is not null and p_fee_bp is distinct from (v_fee ->> 'fee_bp')::int then
    raise exception 'This is not the fee the client agreed to. Their fee consent names the fee; ask for a new one to change it.' using errcode = 'CR039';
  end if;
  if v_hub then
    select l.name into v_lender_name from public.lenders l where l.client_id = v_client_id and l.id = p_lender_id;
    if not found then
      raise exception 'lender not found' using errcode = '22023';
    end if;
    if v_submitted and v_submission_id is null then
      raise exception 'Record the client''s choice first: Mark funded opens once the client has chosen this lender''s offer.' using errcode = '22023';
    end if;
  end if;
  if not exists (select 1 from public.vault_documents d
                 where d.client_id = v_client_id and d.opportunity_id = p_opportunity_id and d.class = 'funding_confirmation' and d.status = 'stored') then
    raise exception 'Save the lender''s funding confirmation in the vault first.' using errcode = 'CR025';
  end if;
  if v_funded_stage_id is null then
    raise exception 'This pipeline has no Funded stage.' using errcode = '22023';
  end if;

  if v_hub then
    -- the commission rule: the lender's active agreements' rules for this product (else for any product) and this funding position (else
    -- any position); the position is the deal's existing positions plus one, when they are on file. F2-D (§7.2): with advances listed, it is
    -- the open ones the funded offer does not pay off, plus one
    v_position := case when exists (select 1 from public.funding_advances a where a.client_id = v_client_id and a.opportunity_id = p_opportunity_id)
                       then (select count(*)::int + 1 from public.funding_advances a
                             where a.client_id = v_client_id and a.opportunity_id = p_opportunity_id and a.status = 'open'
                               and a.id is distinct from v_offer.payoff_advance_id)
                       when jsonb_typeof(v_deal.custom -> 'positions') = 'number' then (v_deal.custom ->> 'positions')::numeric::int + 1 end;
    select r.* into v_rule
    from public.lender_commission_rules r
    join public.lender_agreements a on a.client_id = r.client_id and a.id = r.agreement_id
    where a.client_id = v_client_id and a.lender_id = p_lender_id and a.status = 'active'
      and (r.product is null or r.product = v_product) and (r.position is null or r.position = v_position)
    order by r.product is null, r.position is null, r.id
    limit 1;
    -- its agreement, else the lender's newest active one, states the clawback window and the renewal check
    select a.* into v_agreement
    from public.lender_agreements a
    where a.client_id = v_client_id and a.lender_id = p_lender_id and a.status = 'active'
    order by a.id = v_rule.agreement_id desc, a.id desc
    limit 1;
    v_expected := (case v_rule.basis when 'funded_amount' then p_funded_cents when 'net_disbursed' then p_net_disbursed_cents end * v_rule.rate_bp + 5000) / 10000;
    v_due := p_funded_on + v_rule.payout_days;
    v_late := private.add_business_days(v_due, 5); -- PAYOUT_LATE_BUSINESS_DAYS
    v_clawback_ends := p_funded_on + v_agreement.clawback_days;
    v_renewal := p_funded_on + v_agreement.renewal_check_days;
    -- F2-F (§10.2): with the funded offer's payment schedule, the renewal check is the day of the payment that reaches 50% paid down; the
    -- agreement's days only without one
    select r.eligible_on, r.ask_on into v_eligible, v_ask
    from private.funding_renewal_dates(v_offer.payment_every, p_funded_on, v_offer.total_repayment_cents, v_offer.payment_cents) r;
    v_renewal := coalesce(v_eligible, v_renewal);
  end if;

  -- the deal: funded, with its figures, at Funded
  perform set_config('trifecta.marking_funded', 'on', true);
  update public.opportunities o
  set stage_id = v_funded_stage_id, status = 'won', closed_at = now(),
      custom = coalesce(o.custom, '{}') || jsonb_build_object('funded_on', to_char(p_funded_on, 'YYYY-MM-DD'), 'funded_amount', p_funded_cents,
                                                              'net_disbursed', p_net_disbursed_cents)
               || case when v_renewal is null then '{}' else jsonb_build_object('renewal_check_on', to_char(v_renewal, 'YYYY-MM-DD')) end
  where o.id = p_opportunity_id;
  perform set_config('trifecta.marking_funded', 'off', true);
  insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
  values (v_client_id, v_deal.contact_id, p_opportunity_id, 'stage_change',
          jsonb_build_object('from_stage_id', v_deal.stage_id, 'to_stage_id', v_funded_stage_id), (select auth.uid()));
  if v_submission_status = 'accepted' then
    perform public.submission_set_status(v_submission_id, 'funded', null);
  -- F2-H: a submission the client chose but nobody marked accepted is set to funded here, as submission_set_status sets an accepted one
  elsif v_submission_id is not null and v_submission_status <> 'funded' then
    update public.submissions s
    set status = 'funded', decided_at = coalesce(s.decided_at, now()), offer_at = coalesce(s.offer_at, now()), funded_at = now()
    where s.client_id = v_client_id and s.id = v_submission_id;
  end if;

  -- F2-D (§7.2): the advance the funded offer pays off is paid off on the funded day, and our funding is a row of its own (renewals read
  -- its balance, F2-F): the lender (without the lender hub there is none to name), original = funded, payback and payment from the offer,
  -- balance = payback (none without an offer), as of the funded day. The flag lets this function write the row no member may.
  perform set_config('trifecta.marking_funded', 'on', true);
  update public.funding_advances a set status = 'paid_off', paid_off_offer_id = v_offer.id, as_of = p_funded_on
  where a.client_id = v_client_id and a.opportunity_id = p_opportunity_id and a.id = v_offer.payoff_advance_id and a.status = 'open';
  insert into public.funding_advances (client_id, opportunity_id, lender_name, lender_id, balance_cents, original_cents, payback_cents, payment_cents,
                                       payment_every, source, as_of)
  values (v_client_id, p_opportunity_id, coalesce(v_lender_name, 'Our funding'), p_lender_id, v_offer.total_repayment_cents, p_funded_cents,
          v_offer.total_repayment_cents, v_offer.payment_cents, v_offer.payment_every, 'funded_here', p_funded_on);
  perform set_config('trifecta.marking_funded', 'off', true);

  -- the fee line: the agreed amount, or the agreed rate of the base it names; F2-A: due the consent's due_business_days after funding
  if v_reason is null then
    insert into public.deal_fees (client_id, opportunity_id, base_cents, rate_bp, basis, fixed_cents, authorization_id, due_on)
    values (v_client_id, p_opportunity_id, case when v_fee ->> 'fee_basis' = 'funded_amount' then p_funded_cents else p_net_disbursed_cents end,
            (v_fee ->> 'fee_bp')::int, coalesce(v_fee ->> 'fee_basis', 'net_disbursed'), (v_fee ->> 'fee_cents')::bigint, v_fee_id,
            case when jsonb_typeof(v_fee -> 'due_business_days') = 'number'
                 then private.add_business_days(p_funded_on, (v_fee ->> 'due_business_days')::int) end)
    on conflict (client_id, opportunity_id) do nothing;
    v_fee_made := found; -- fix round 1 (EN894, minor 1): no row when the deal's one fee line is already there (void: the no-hub check skips it)
  end if;

  -- the commission, with the no-fee reason (null: the fee line above) and its late-payout and clawback tasks
  if v_hub then
    insert into public.commissions (client_id, opportunity_id, lender_id, fee_reason, rule_id, rate_bp, basis, expected_cents, due_on, late_on,
      late_task_id, clawback_ends_on, clawback_task_id)
    values (v_client_id, p_opportunity_id, p_lender_id, v_reason, v_rule.id, v_rule.rate_bp, v_rule.basis, v_expected, v_due, v_late,
            case when v_late is not null
                 then private.deal_task(v_client_id, p_opportunity_id, format('Check the commission from %s arrived', v_lender_name), v_late) end,
            v_clawback_ends,
            case when v_clawback_ends is not null
                 then private.deal_task(v_client_id, p_opportunity_id, format('Clawback window ends for %s', v_deal.name), v_clawback_ends) end)
    on conflict (client_id, opportunity_id) do nothing;
  end if;

  -- the renewal check. F2-F (§10.2): with the schedule, one task for the deal's owner (while they work on the client) to ask the lender for
  -- the balance 5 business days before, in place of "Check renewal for" and "Set the renewal check date for"; without one, as before
  if v_eligible is not null then
    v_task := private.deal_task(v_client_id, p_opportunity_id,
                                format('Ask %s for %s''s balance', v_lender_name, private.funding_deal_business(v_client_id, p_opportunity_id)), v_ask);
    update public.tasks t set assignee_user_id = v_deal.owner_user_id
    where t.client_id = v_client_id and t.id = v_task and v_client_id in (select private.client_ids_of(v_deal.owner_user_id));
  elsif v_renewal is not null then
    perform private.deal_task(v_client_id, p_opportunity_id, format('Check renewal for %s', v_deal.name), v_renewal);
  else
    perform private.deal_task(v_client_id, p_opportunity_id, format('Set the renewal check date for %s', v_deal.name), (now() at time zone v_tz)::date);
  end if;

  return jsonb_build_object('fee', case when v_reason is not null then v_reason
                                       when v_fee_made then 'created'
                                       when exists (select 1 from public.deal_fees f
                                                    where f.client_id = v_client_id and f.opportunity_id = p_opportunity_id and f.status = 'void') then 'fee_void'
                                       else 'exists' end,
                            'commission', case when not v_hub then 'off' when v_expected is null then 'not_stated' else 'created' end);
end;
$$;
revoke execute on function public.deal_mark_funded(bigint, bigint, date, bigint, bigint, int) from public, anon;
grant execute on function public.deal_mark_funded(bigint, bigint, date, bigint, bigint, int) to authenticated;
