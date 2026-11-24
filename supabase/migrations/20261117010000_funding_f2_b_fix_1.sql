-- Task F2-B fix round 1 (ruling EN901; the fresh review's I1 and M1 to M12). The committed migrations stay as they are; each re-created function
-- starts from its newest body, every guard, search_path, revoke and grant restated.
--  * I1: a fee consent's revocation withdraws only fee consents of its own sort, the fee agreement's (scope has agreement_version) or another
--    fee's: revoking an older 3% fee after the agreement was signed leaves the agreement in force, and Mark funded makes its 10% line.
--    private.authorization_in_force (newest: 20261009175413_authorizations_hardening.sql), public.authorization_revoke (newest:
--    20261009211538_document_link_recipients.sql) and public.link_portal_view's stopped_at (newest: 20261116063000_funding_f2_2a_fix_1.sql)
--    read the one rule; src/lib/funding/authorizations.ts (inForce) is its twin.
--  * M1: public.link_fee_agreement_sign answers {"signed": true} when the link's contact signed the agreement on this deal and no agreement
--    grant was written since, so a retry after a failed grant write writes the grant only (no second signed copy).
--  * M2: private.link_fee_agreement_check answers "already signed" while the contact's agreement is in force.
--  * M3: private.document_requests_fee refuses an agreement-flagged scope that is not exactly private.fee_agreement_terms(), for every role.
--  * M4: private.document_requests_guard asks the agreement only on a business funding deal of a funding client.
--  * M8 (C574): authorization_texts rows of another fee are read only with the money grant (the agreement's text, by its hash, by everyone);
--    authorization_revoke records another fee's revocation only for a holder of the money grant (CR007). public.document_link_create (newest:
--    20261116190000_funding_f2_b_agreement.sql) no longer checks a fee box's text itself, as its maker may not read it now.
--  * M12: private.document_requests_item_key (newest: 20261107135809_funding_f1_intake.sql) allows the fee_agreement key on authorization
--    requests only.

-- ---------------------------------------------------------------- I1: a fee consent's revocation withdraws its own sort only

-- As 20261009175413_authorizations_hardening.sql, plus (EN901, I1) a fee consent's revocation withdraws a grant of its own sort only.
create or replace function private.authorization_in_force(p_client_id bigint, p_contact_id bigint, p_kind text, p_match jsonb) returns bigint
language sql stable set search_path = ''
as $$
  select a.id
  from public.authorizations a
  where a.client_id = p_client_id and a.contact_id = p_contact_id and a.kind = p_kind and a.status = 'granted'
    and a.scope @> p_match
    and (p_kind <> 'credit_pull' or a.scope -> 'pull_type' = p_match -> 'pull_type')
    and not exists (select 1 from public.authorizations r
                    where r.client_id = a.client_id and r.status = 'revoked'
                      and (r.revokes_id = a.id or (r.contact_id = a.contact_id and r.kind = a.kind and r.captured_at > a.captured_at
                                                and (r.kind <> 'fee_terms' or (r.scope ? 'agreement_version') = (a.scope ? 'agreement_version')))))
  order by a.captured_at desc, a.id desc
  limit 1;
$$;

revoke execute on function private.authorization_in_force(bigint, bigint, text, jsonb) from public, anon, authenticated, service_role;

-- As 20261009211538_document_link_recipients.sql, plus the same rule for the in-force check (I1), and (M8) another fee's revocation is a
-- money holder's.
create or replace function public.authorization_revoke(p_authorization_id bigint, p_note text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_grant public.authorizations;
  v_id bigint;
begin
  select * into v_grant from public.authorizations a where a.id = p_authorization_id for update;
  if not found or not private.has_client_access(v_grant.client_id) then
    raise exception 'authorization not found' using errcode = '42501';
  end if;
  -- EN901 (M8): another fee's consent is money (G8): only a holder of the money grant records its revocation
  if v_grant.kind = 'fee_terms' and not v_grant.scope ? 'agreement_version' and not (v_grant.client_id in (select private.money_client_ids())) then
    raise exception 'Only owners, admins and staff with money access change the client''s fee.' using errcode = 'CR007';
  end if;
  if v_grant.status <> 'granted'
     or exists (select 1 from public.authorizations r
                where r.client_id = v_grant.client_id and r.status = 'revoked'
                  and (r.revokes_id = v_grant.id
                       or (r.contact_id = v_grant.contact_id and r.kind = v_grant.kind and r.captured_at > v_grant.captured_at
                           and (r.kind <> 'fee_terms' or (r.scope ? 'agreement_version') = (v_grant.scope ? 'agreement_version'))))) then
    raise exception 'only a grant still in force can be revoked' using errcode = '22023';
  end if;

  insert into public.authorizations (client_id, contact_id, opportunity_id, kind, status, revokes_id, scope, note, recorded_by)
  values (v_grant.client_id, v_grant.contact_id, v_grant.opportunity_id, v_grant.kind, 'revoked', v_grant.id, v_grant.scope,
          nullif(btrim(p_note), ''), (select auth.uid()))
  returning id into v_id;

  if v_grant.kind = 'texts' and v_grant.contact_id is not null then
    insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
    values (v_grant.client_id, v_grant.contact_id, 'sms', 'transactional', 'revoked', 'authorization revoked', 'authorization #' || v_id);
  end if;
  return v_id;
end;
$$;

revoke execute on function public.authorization_revoke(bigint, text) from public, anon;
grant execute on function public.authorization_revoke(bigint, text) to authenticated;

-- As 20261116063000_funding_f2_2a_fix_1.sql, with (I1) the same rule for a permission's stopped_at.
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
    -- C441: each application the applicant signed (signed_at's rule), with the exact text kept at sign, or null for one signed before
    v_applications := coalesce((select jsonb_agg(jsonb_build_object('request_id', r.id, 'signed_at', r.signed_at, 'text', to_jsonb(t.lines))
                                                 order by r.signed_at, r.id)
                                from public.signing_requests r
                                left join private.funding_application_texts t on t.client_id = r.client_id and t.request_id = r.id
                                where r.client_id = p_client_id and r.opportunity_id = v_deal.id and r.contact_id = v_link.contact_id
                                  and r.purpose = 'funding_application' and r.status = 'signed'
                                  and exists (select 1 from public.signing_signers g where g.request_id = r.id and g.contact_id = r.contact_id and g.status = 'signed')),
                               '[]');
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
  end if;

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
      else '[]' end);
end;
$$;
revoke execute on function public.link_portal_view(bigint, bytea) from public, anon, authenticated;
grant execute on function public.link_portal_view(bigint, bytea) to service_role;

-- ---------------------------------------------------------------- M3, M4, M12: what a fee request may be

-- As 20261116190000_funding_f2_b_agreement.sql, plus (M3) the agreement's exact terms for every role.
create or replace function private.document_requests_fee() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  t public.authorization_texts;
begin
  if new.scope ?| array['due_business_days', 'late_cents_per_business_day', 'late_max_business_days', 'agreement_version'] then
    -- EN901 (M3): an agreement-flagged scope is the agreement's exact terms, whoever inserts it (a member's are checked again by the guard)
    if new.scope is distinct from private.fee_agreement_terms() then
      raise exception 'a scope value is not valid' using errcode = '22023';
    end if;
    new.text_id := private.fee_agreement_text_id(new.client_id); -- made on first use, before any read of it
    new.title := 'Fee agreement';
    new.item_key := 'fee_agreement';
  else
    select * into t from public.authorization_texts x
    where x.client_id = new.client_id and x.kind = 'fee_terms' and x.body_sha256 <> decode(private.fee_agreement_sha256(), 'hex')
    order by x.version desc
    limit 1;
    if t.id is null then
      raise exception 'No other fee text is published. Publish one in Settings › Authorizations first.' using errcode = 'FN011';
    end if;
    new.title := t.title;
    new.text_id := t.id;
  end if;
  return new;
end;
$$;
revoke execute on function private.document_requests_fee() from public, anon, authenticated, service_role;

-- As 20261116190000_funding_f2_b_agreement.sql, plus (M4) the agreement on a business funding deal of a funding client only.
create or replace function private.document_requests_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_member boolean := current_setting('role') = 'authenticated';
  -- F1-2h fix round 1 (I1): private.stip_request_handoff names the request it hands to another condition; only stip_id may change then
  v_handoff text := case when tg_op = 'UPDATE' and coalesce(current_setting('trifecta.stip_handoff', true), '') = old.id::text then 'stip_id' else '' end;
begin
  if tg_op = 'INSERT' then
    if v_member and not (new.client_id = any (array(select private.accessible_client_ids()))) then
      raise exception 'new row violates row-level security policy for table "document_requests"' using errcode = '42501';
    end if;
    if v_member and (new.status <> 'needed'
                     or num_nonnulls(new.received_at, new.vault_document_id, new.authorization_id, new.reason) > 0
                     or (new.offer_id is not null
                         and coalesce(current_setting('trifecta.offer_publish', true), '') is distinct from new.offer_id::text)) then
      raise exception 'A request starts as needed.' using errcode = '42501';
    end if;
    if v_member and new.stip_id is not null
       and not exists (select 1
                       from public.submission_stips s
                       join public.submissions u on u.client_id = s.client_id and u.id = s.submission_id
                       join public.document_links l on l.client_id = new.client_id and l.id = new.link_id
                       where s.client_id = new.client_id and s.id = new.stip_id and u.opportunity_id = l.opportunity_id) then
      raise exception 'a stip is asked on a link of its deal' using errcode = '22023';
    end if;
    if v_member and not private.authorization_scope_valid(new.scope, new.client_id) then
      raise exception 'a scope value is not valid' using errcode = '22023';
    end if;
    if v_member and new.authorization_kind = 'fee_terms' then
      if new.scope ? 'agreement_version' then
        -- F2-B: the fee agreement, which any member may ask, on a link of the deal's own contact only; EN901 (M4): a business funding deal
        -- of a funding client
        if not exists (select 1 from public.document_links l
                       join public.opportunities o on o.client_id = l.client_id and o.id = l.opportunity_id and o.contact_id = l.contact_id
                       join public.pipelines p on p.client_id = o.client_id and p.id = o.pipeline_id and p.key = 'business_funding'
                       join public.clients c on c.id = l.client_id and c.pack_key = 'funding'
                       join public.authorization_texts t on t.client_id = l.client_id and t.id = new.text_id
                                                         and t.body_sha256 = decode(private.fee_agreement_sha256(), 'hex')
                       where l.client_id = new.client_id and l.id = new.link_id) then
          raise exception 'The fee agreement is asked only of a business funding file''s own contact.' using errcode = '22023';
        end if;
      else
        if not (new.scope ? 'fee_cents' or new.scope ? 'fee_bp') then
          raise exception 'a fee consent names the fee' using errcode = '22023';
        end if;
        if not (new.client_id in (select private.money_client_ids())) then
          raise exception 'Only owners, admins and staff with money access set the client''s fee.' using errcode = 'CR007';
        end if;
      end if;
    end if;
    return new;
  end if;
  if not exists (select 1 from public.clients c where c.id = old.client_id) then
    return new;
  end if;
  if (new.client_id, new.link_id, new.kind, new.position, new.authorization_kind, new.text_id, new.scope)
       is distinct from (old.client_id, old.link_id, old.kind, old.position, old.authorization_kind, old.text_id, old.scope)
     or (old.kind = 'authorization' and (new.class, new.title) is distinct from (old.class, old.title))
     or (v_member
         and (to_jsonb(new) - array['status', 'reason', 'updated_at', v_handoff] is distinct from to_jsonb(old) - array['status', 'reason', 'updated_at', v_handoff]
              or ((new.status, new.reason) is distinct from (old.status, old.reason)
                  and not (old.kind in ('document', 'stip') and old.status in ('received', 'accepted', 'replace')
                           and new.status in ('accepted', 'replace'))))) then
    raise exception 'What a client is asked does not change; staff review a received file only.' using errcode = '42501';
  end if;
  if v_member and (new.status, new.reason) is distinct from (old.status, old.reason)
     and not (old.client_id in (select private.vault_client_ids())) then
    raise exception 'Only someone who can open the file reviews it.' using errcode = 'CR007';
  end if;
  if v_member and new.status = 'accepted' and old.status is distinct from 'accepted'
     and not exists (select 1 from public.vault_documents d
                     where d.client_id = new.client_id and d.id = new.vault_document_id and d.status = 'stored') then
    raise exception 'accept a stored file' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke execute on function private.document_requests_guard() from public, anon, authenticated, service_role;

-- As 20261116190000_funding_f2_b_agreement.sql, except (M8) that no fee box needs a fee text its maker can read: document_requests_fee
-- chooses it, and the guard answers a member without the money grant (CR007).
create or replace function public.document_link_create(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint,
  p_expires_at timestamptz, p_items jsonb, p_due_at timestamptz) returns bigint
language plpgsql security invoker set search_path = ''
as $$
declare
  v_item jsonb;
  v_scope jsonb;
  v_link_id bigint;
  v_documents bigint;
  v_task_id bigint;
begin
  insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_by)
  values (p_client_id, p_contact_id, p_opportunity_id, extensions.digest(extensions.gen_random_bytes(32), 'sha256'), p_expires_at, (select auth.uid()))
  returning id into v_link_id;

  if not (p_expires_at > now()) then
    raise exception 'a link expires in the future' using errcode = '22023';
  end if;
  if p_opportunity_id is not null
     and not exists (select 1 from public.opportunities o
                     where o.client_id = p_client_id and o.id = p_opportunity_id and o.contact_id = p_contact_id) then
    raise exception 'the deal is not the contact''s' using errcode = '22023';
  end if;
  if coalesce(case when jsonb_typeof(p_items) = 'array' then jsonb_array_length(p_items) end, 0) not between 1 and 50 then
    raise exception 'a link asks for 1 to 50 items' using errcode = '22023';
  end if;

  for v_item in select e from jsonb_array_elements(p_items) e loop
    if coalesce(v_item ->> 'kind', '') not in ('document', 'stip', 'authorization') then
      raise exception 'a link asks for documents, stips and authorizations' using errcode = '22023';
    end if;
    if v_item ->> 'kind' = 'authorization'
       -- F2-B: a fee box's text is document_requests_fee's (the agreement's, else another fee's or FN011); EN901 (M8): a member without the
       -- money grant no longer reads another fee's text, so the guard answers them (CR007), not this check
       and v_item ->> 'authorization_kind' is distinct from 'fee_terms'
       and not exists (select 1 from public.authorization_texts t where t.client_id = p_client_id and t.kind = v_item ->> 'authorization_kind') then
      raise exception 'no published text for this authorization' using errcode = '22023';
    end if;
    v_scope := coalesce(v_item -> 'scope', '{}');
    if jsonb_typeof(v_scope) <> 'object' then
      raise exception 'a scope is an object' using errcode = '22023';
    end if;
    if v_scope - public.authorization_scope_keys(case when v_item ->> 'kind' = 'authorization' then v_item ->> 'authorization_kind' end)
       <> '{}'::jsonb then
      raise exception 'a scope key that is not on the list for this item' using errcode = '22023';
    end if;
    if v_scope -> 'attested' is not null and p_opportunity_id is null then
      raise exception 'attested figures need the deal they are for' using errcode = '22023';
    end if;
  end loop;

  insert into public.document_requests (client_id, link_id, kind, position, title, class, authorization_kind, text_id, scope, item_key)
  select p_client_id, v_link_id, i.e ->> 'kind',
         row_number() over (order by i.e ->> 'kind' = 'authorization',
                                     array_position(array['e_records', 'data_sharing', 'credit_pull', 'application', 'fee_terms', 'texts',
                                                          'privacy_notice', 'report_import', 'share_summary'], i.e ->> 'authorization_kind'),
                                     i.n),
         case when i.e ->> 'kind' = 'authorization' then t.title else nullif(btrim(i.e ->> 'title'), '') end, -- an authorization: its text's
         i.e ->> 'class', i.e ->> 'authorization_kind', t.id,
         coalesce(i.e -> 'scope', '{}'),
         case when i.e ->> 'kind' in ('document', 'stip') then i.e ->> 'item_key' end
  from jsonb_array_elements(p_items) with ordinality i (e, n)
  left join lateral (select t.id, t.title from public.authorization_texts t
                     where i.e ->> 'kind' = 'authorization' and t.client_id = p_client_id and t.kind = i.e ->> 'authorization_kind'
                     order by t.version desc
                     limit 1) t on true;

  select count(*) into v_documents from public.document_requests r where r.link_id = v_link_id and r.kind in ('document', 'stip');
  if v_documents > 0 then
    insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id)
    values (p_client_id, p_contact_id, p_opportunity_id, format('Documents still missing: %s of %s', v_documents, v_documents), p_due_at,
            (select auth.uid()))
    returning id into v_task_id;
    perform set_config('trifecta.link_reminder', v_link_id::text, true);
    update public.document_links set reminder_task_id = v_task_id where id = v_link_id;
    perform set_config('trifecta.link_reminder', '', true);
  end if;
  return v_link_id;
end;
$$;
revoke execute on function public.document_link_create(bigint, bigint, bigint, timestamptz, jsonb, timestamptz) from public, anon;
grant execute on function public.document_link_create(bigint, bigint, bigint, timestamptz, jsonb, timestamptz) to authenticated;

-- As 20261107135809_funding_f1_intake.sql, plus (M12) the fee agreement's key on an authorization request only.
create or replace function private.document_requests_item_key() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- EN901 (M12): the fee agreement's key is an authorization request's only (it is signed, never uploaded)
  if new.item_key is not null and (not (new.item_key = any (private.funding_item_keys())) or (new.item_key = 'fee_agreement' and new.kind <> 'authorization')) then
    raise exception 'not an item of the catalogue' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function private.document_requests_item_key() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- M1, M2: signing it in the portal

-- As 20261116190000_funding_f2_b_agreement.sql, plus (M2) already signed while the contact's agreement is in force.
create or replace function private.link_fee_agreement_check(p_client_id bigint, p_link public.document_links) returns public.opportunities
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
  if not exists (select 1 from public.document_requests r
                 where r.client_id = p_client_id and r.link_id = p_link.id and r.authorization_kind = 'fee_terms' and r.scope ? 'agreement_version'
                   and r.status = 'needed') then
    if exists (select 1 from public.document_requests r
               where r.client_id = p_client_id and r.link_id = p_link.id and r.authorization_kind = 'fee_terms' and r.scope ? 'agreement_version') then
      raise exception 'already signed' using errcode = '22023';
    end if;
    raise exception 'no fee agreement to sign' using errcode = '22023';
  end if;
  -- EN901 (M2): the client's fee agreement already in force (signed on another link): nothing to sign here
  if private.authorization_in_force(p_client_id, p_link.contact_id, 'fee_terms', '{"agreement_version": 1}') is not null then
    raise exception 'already signed' using errcode = '22023';
  end if;
  return o;
end;
$$;
revoke execute on function private.link_fee_agreement_check(bigint, public.document_links) from public, anon, authenticated, service_role;

-- As 20261116190000_funding_f2_b_agreement.sql, plus (M1) signed already, with no grant since: the grant only.
create or replace function public.link_fee_agreement_sign(p_client_id bigint, p_token_hash bytea, p_document_id bigint, p_sha256 bytea, p_page_count int) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.document_links := private.document_link_take(p_client_id, p_token_hash);
  v_deal public.opportunities := private.link_fee_agreement_check(p_client_id, v_link);
  s public.signing_signers;
begin
  if octet_length(p_sha256) is distinct from 32 then
    raise exception 'not a document' using errcode = '22023';
  end if;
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
  return jsonb_build_object('request_id', s.request_id, 'signer_id', s.id, 'email', s.email, 'reused', false);
end;
$$;
revoke execute on function public.link_fee_agreement_sign(bigint, bytea, bigint, bytea, int) from public, anon, authenticated;
grant execute on function public.link_fee_agreement_sign(bigint, bytea, bigint, bytea, int) to service_role;

-- ---------------------------------------------------------------- M8 (C574): another fee's texts behind the money grant

-- As 20261009172644_authorizations.sql, plus: a fee_terms text is read only with the money grant, unless it is the fee agreement's own (its
-- SHA-256, private.fee_agreement_sha256(), spelled out here), which every member reads.
drop policy authorization_texts_select on public.authorization_texts;
create policy authorization_texts_select on public.authorization_texts for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids()))
         and (kind <> 'fee_terms'
              or body_sha256 = '\x4c1447ea87c939aa86d3b9ace34d478c7b4f062e8d845ddd87c6c3b75f61c18c'::bytea
              or client_id = any (array(select private.money_client_ids()))));
