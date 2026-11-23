-- Task F2-C2 fix round 1 (ruling EN908; the fresh review's I2, M3 and M5). 20261117060000_funding_f2_c2_owners.sql is not edited: each
-- function below is re-created from its body there, every guard, search_path, revoke and grant restated.
--  * M3: public.owner_link_ask refuses a deal with no contact, in the words fee_agreement_ask uses ("Add a contact to this deal first.").
--  * I2, M5: public.link_portal_view gives "owner" on every link of a deal for another contact than the deal's: whether the file is open,
--    whether that contact still signs (private.deal_owner), and who listed them on which business's application (the deal's contact's name
--    and the deal's company's). The page draws an owner's end states from it (signed; closed; no longer a 20%+ owner: one plain line and no
--    box), so nothing can be agreed on a file they can no longer sign. Their own signed copies are listed while they are an owner who
--    signs (a deal staff gave to another contact still shows the old contact's link nothing of it, as the portal reads always have).

-- As 20261117060000_funding_f2_c2_owners.sql, plus (M3) a deal with no contact is refused.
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

-- As 20261117060000_funding_f2_c2_owners.sql, plus (I2, M5) the owner object on every link of another contact on the deal.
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
    -- EN908 (I2): another contact's link on the deal, whether or not they still sign (owner below says which)
    select * into v_owner from public.opportunities o where o.client_id = p_client_id and o.id = v_link.opportunity_id;
  end if;
  -- C441: each application the link's contact signed (signed_at's rule; F2-C2: an owner's own copies on their link, while they are one: a
  -- deal staff gave to another contact still shows the old contact's link nothing of it), with the exact text kept at sign, or null for one
  -- signed before
  v_applications := coalesce((select jsonb_agg(jsonb_build_object('request_id', r.id, 'signed_at', r.signed_at, 'text', to_jsonb(t.lines))
                                               order by r.signed_at, r.id)
                              from public.signing_requests r
                              left join private.funding_application_texts t on t.client_id = r.client_id and t.request_id = r.id
                              where r.client_id = p_client_id and r.contact_id = v_link.contact_id
                                and r.opportunity_id = coalesce(v_deal.id, case when private.deal_owner(p_client_id, v_owner, v_link.contact_id) then v_owner.id end)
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
    -- F2-C2 (§6.6): an owner's own link has its own stops only: whether the file is still open, never the applicant's file view; EN908
    -- (I2, M5): whether the link's contact still signs (a 20%+ owner of the deal's company), and who listed them on which business's
    -- application (names only)
    'owner', case when v_owner.id is not null then jsonb_build_object(
      'open', v_owner.status = 'open',
      'signs', private.deal_owner(p_client_id, v_owner, v_link.contact_id),
      'applicant', (select left(nullif(btrim(concat_ws(' ', nullif(btrim(k.first_name), ''), nullif(btrim(k.last_name), ''))), ''), 200)
                    from public.contacts k where k.client_id = p_client_id and k.id = v_owner.contact_id),
      'business', (select left(nullif(btrim(x.name), ''), 200) from public.companies x where x.client_id = p_client_id and x.id = v_owner.company_id)) end);
end;
$$;
revoke execute on function public.link_portal_view(bigint, bytea) from public, anon, authenticated;
grant execute on function public.link_portal_view(bigint, bytea) to service_role;
