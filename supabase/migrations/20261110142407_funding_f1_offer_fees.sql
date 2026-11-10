-- Task F1-2j (ruling EN758; EN756, EN757; carries C477, C480, C481), lane 1's last F-1 follow-ups. The committed migrations stay as they
-- are; each re-created function starts from its newest body, every guard, its security mode, search_path '' and grants kept.
--  * C477 (a release condition; funding spec §13.2, §13.5): public.link_portal_view, re-created from its newest body
--    (20261110084637_funding_f1_followups_fix.sql), gives what the portal's offer card needs to write the fee line without guessing:
--      - offer_fees: per published offer the client sees, deal_mark_funded's no-fee facts (submitted, SBA, card product, the lender bars a
--        client fee), read as deal_mark_funded (20261107020142_funding_fx0_fixes.sql) reads them for that offer's lender and product,
--        and (fix round 1, EN761) the offer's amount in cents as the lender states it, the base of §13.2's worked fee (M6), or null;
--      - fee_terms: the fee the client agreed (the newest fee consent in force for the deal's contact) as numbers, cents or basis points
--        with their basis, and when it was agreed; null when none names a fee.
--    The no-fee order is noFeeReason's (src/lib/funding/money.ts), applied in portalView. Never the commission, the fee line, another
--    contact's or another client's terms. Still the service role's only.
--  * C480 (task-f1-8-review.md M3, the lane 1 part): public.client_message_approve, re-created from its newest body
--    (20261109174008_funding_f1_vault_held_fix.sql): a Remind sent with the stip email for keys the link asks only as the catalogue's
--    requests (F1-2i's "Photo ID, owner 2 of 2" while a lender's condition of the key is still Requested) goes as the documents email,
--    the template of the open request's kind, instead of being refused with FN010. Fix round 2 (EN763, M1): only while none of the keys
--    still waits as a lender's item on an open link.
--  * C481 (EN757; Renan: remove the state deadline cards): the hourly state-deadlines job is unscheduled, so
--    private.state_deadline_alerts makes no more alerts or tasks. The function, the deadline tables, their rows and the audit history
--    stay; markDeadlineDone and setDeadlineSkip and their RPCs stay until lane 2 stops calling them. Fix round 2 (EN763): the unschedule
--    does nothing when the job is already gone (M5), and every task the job made that is still open is closed, never deleted, as
--    state_deadline_done closes a deadline's task (private.state_deadline_tasks_close, new, search_path '', no API role's).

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
    -- force), by private.authorization_in_force's rule: the first revocation naming it, or of its kind for that contact captured after it
    'signed', coalesce((select jsonb_agg(jsonb_build_object('request_id', q.id, 'agreed_at', a.captured_at, 'version', t.version,
                                                            'stopped_at', (select min(r.captured_at) from public.authorizations r
                                                                           where r.client_id = a.client_id and r.status = 'revoked'
                                                                             and (r.revokes_id = a.id
                                                                                  or (r.contact_id = a.contact_id and r.kind = a.kind
                                                                                      and r.captured_at > a.captured_at))))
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
    'fee_terms', v_fee_terms); -- C477: null with no fee agreed, or once the deal is no longer the link contact's
end;
$$;
revoke execute on function public.link_portal_view(bigint, bytea) from public, anon, authenticated;
grant execute on function public.link_portal_view(bigint, bytea) to service_role;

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
  if p_template is null or p_template not in ('documents_missing', 'stip_requested', 'offer_ready', 'application_ready', 'status_update') then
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
  -- fix round 1 (I2): nothing more goes to the client of a closed deal (the send would skip it, DEAL_CLOSED)
  if v_deal.status is distinct from 'open' then
    raise exception 'This deal is closed: nothing more goes to the client.' using errcode = '22023';
  end if;
  if p_template <> 'status_update' then
    -- C480 (Task F1-2j, task-f1-8-review.md M3): a lender's item reminded with the stip email, while none of its keys still waits as a
    -- lender's item on an open link and an open link asks them as the catalogue's requests that wait (F1-2i's "Photo ID, owner 2 of 2"
    -- beside a condition of the key still Requested, or one whose file the client already sent), goes with the template of that open
    -- request's kind: the documents email, which lists them. Fix round 2 (EN763, M1): checked key by key, so mixed keys with a lender's
    -- item still waiting keep the stip email's own refusal (FN010). A key no open link asks is still FN010.
    if p_template = 'stip_requested'
       and not exists (select 1 from public.document_links l
                       where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_deal.contact_id
                         and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
                         and private.client_message_link_waits(l.client_id, l.id, 'stip_requested', v_keys))
       and exists (select 1 from public.document_links l
                   where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_deal.contact_id
                     and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
                     and private.client_message_link_asks(l.client_id, l.id, 'documents_missing', v_keys)
                     and private.client_message_link_waits(l.client_id, l.id, 'documents_missing', v_keys)) then
      v_template := 'documents_missing';
    end if;
    -- the deal's open links for its contact, as stip_ask_client and offer_publish find them (EN154: issued, or made in the last minute), newest
    -- first; fix round 1 (I2): the newest that asks for what the message names (the items the send reads), not just the newest
    select l.id into v_link_id
    from public.document_links l
    where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_deal.contact_id
      and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
      and case v_template
            when 'offer_ready' then true
            when 'application_ready' then exists (select 1 from public.document_requests r
                                                  where r.client_id = l.client_id and r.link_id = l.id and r.kind = 'application' and r.status <> 'done')
            else private.client_message_link_asks(l.client_id, l.id, v_template, v_keys)
                 -- fix round 2 (RR-M3): "every item" goes where an item still waits; items named keep the newest link that asks them
                 and (cardinality(v_keys) > 0 or private.client_message_link_waits(l.client_id, l.id, v_template, v_keys)) end
    order by l.created_at desc, l.id desc
    limit 1;
    if v_link_id is null then
      if not exists (select 1 from public.document_links l
                     where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_deal.contact_id
                       and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')) then
        raise exception 'This deal has no open link for its contact. Make one first.' using errcode = '22023';
      elsif v_template = 'application_ready' then
        raise exception 'This deal''s link has no application to sign.' using errcode = '22023';
      -- fix round 2 (RR-M3): "every item", and links ask for items but none of them waits any more
      elsif cardinality(v_keys) = 0
            and exists (select 1 from public.document_links l
                        where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_deal.contact_id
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
    select v_deal.client_id, v_deal.contact_id, v_deal.id, v_template,
           case v_template when 'stip_requested' then 'stip' when 'documents_missing' then 'document' when 'application_ready' then 'document' else 'status' end,
           v_values - array['business', 'first_name', 'link', 'missing', 'total', 'stip', 'count'],
           'Send the client: ' || case v_template when 'documents_missing' then 'Documents still missing' when 'stip_requested' then 'One more item'
                                                  when 'offer_ready' then 'Your offer is ready to review'
                                                  when 'application_ready' then 'Your application is ready to sign' else 'An update on your file' end,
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

-- ---------------------------------------------------------------- C481: the state deadlines stop reminding

-- fix round 2 (EN763, M5): nothing to do when the job is already gone (removed by hand, or a restore)
do $$ begin
  if exists (select 1 from cron.job where jobname = 'state-deadlines') then
    perform cron.unschedule('state-deadlines');
  end if;
end $$;

-- fix round 2 (EN763, EN757): the job's tasks still open are closed, never deleted, as state_deadline_done closes a deadline's task
-- (done_at), matched by the job's engine_key 'deadline:<state>:<kind>:<date>' of a deadline in private.state_deadlines. Returns how many.
create function private.state_deadline_tasks_close() returns integer
language sql set search_path = ''
as $$
  with closed as (
    update public.tasks t set done_at = now()
    where t.done_at is null
      and exists (select 1 from private.state_deadlines s where starts_with(t.engine_key, 'deadline:' || s.state || ':' || s.kind || ':'))
    returning 1)
  select count(*)::int from closed;
$$;
revoke execute on function private.state_deadline_tasks_close() from public, anon, authenticated, service_role;

select private.state_deadline_tasks_close();
