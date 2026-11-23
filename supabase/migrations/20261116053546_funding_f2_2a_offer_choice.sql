-- F2-2a (funding F-2 spec §9.2, §9.5; ruling EN881): how often an offer is paid, its "about a month" figure, and the client's choice
-- recorded by staff after a call. The committed migrations stay as they are; each re-created function starts from its newest body, every
-- guard, its security mode, search_path '' and grants kept.
--  * public.offers gains payment_every (null, or one of the four the form offers), chosen_by (the member who recorded the client's choice;
--    a staff-recorded choice is chosen_by is not null) and chosen_note (what the client said, and when: 1 to 300 characters, the
--    reject_sensitive trigger). Both only with a choice on record.
--  * private.monthly_cents (new; G3, the SQL twin of monthlyCents in src/lib/funding/offers.ts, pinned by
--    tests/fixtures/funding/monthly-cents.json): payment × payments in an average month, half up: × 21 daily (business days) [A],
--    × 52/12 weekly, × 26/12 every 2 weeks, × 1 monthly; null without both.
--  * private.offers_guard, re-created from its newest body (20261010061300_submissions_fixes.sql): chosen_by and chosen_note are choice
--    columns too, so no member writes them by hand; only offer_choice_record and offer_choice_undo (the trifecta.offer_choice flag, set
--    for that offer within the call) write a choice on a published offer, and only they take one back to none. chosen_by may still go to
--    null when its member is deleted (the foreign key's set null; no member writes it).
--  * public.offer_choice_record (new): a member with the lender hub records what the client decided on a call, on a published offer that
--    has not expired (the client's own day), whose submission is still open with the lender (not declined, withdrawn, accepted or
--    funded), with what they said, once; it writes the deal's activity. Then the lender's acceptance can be recorded (FR47).
--  * public.offer_choice_undo (new): takes back a staff-recorded choice until the submission is marked accepted; the activity says so.
--  * public.link_portal_view, re-created from its newest body (20261110142407_funding_f1_offer_fees.sql): offer_terms, per published
--    offer the client sees (offer_fees' rule), how often it is paid (payment_every), whether staff recorded the client's choice on a call
--    (chosen_on_call) and when the choice was recorded (chosen_at). Never who recorded it or what they wrote.

alter table public.offers
  add column payment_every text check (payment_every in ('daily', 'weekly', 'every_2_weeks', 'monthly')),
  add column chosen_by uuid references auth.users (id) on delete set null,
  add column chosen_note text,
  add constraint offers_chosen_by_check check (chosen_by is null or client_choice is not null),
  add constraint offers_chosen_note_check check (chosen_note is null or (client_choice is not null and char_length(chosen_note) between 1 and 300));
create index offers_chosen_by_idx on public.offers (chosen_by) where chosen_by is not null;
create trigger reject_sensitive_chosen_note before insert or update of chosen_note on public.offers
  for each row execute function private.reject_sensitive('chosen_note');

-- ---------------------------------------------------------------- the monthly figure (G3)

create function private.monthly_cents(p_payment_cents bigint, p_every text) returns bigint
language sql immutable set search_path = ''
as $$
  -- halfUp(n, d) = floor((2n + d) / (2d)); integer division on n >= 0 is the floor
  select case p_every
           when 'daily' then p_payment_cents * 21
           when 'weekly' then (2 * p_payment_cents * 52 + 12) / 24
           when 'every_2_weeks' then (2 * p_payment_cents * 26 + 12) / 24
           when 'monthly' then p_payment_cents
         end;
$$;
revoke execute on function private.monthly_cents(bigint, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the guard

create or replace function private.offers_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_member boolean := coalesce(current_setting('role', true) = 'authenticated', false);
  v_publishing boolean := coalesce(current_setting('trifecta.offer_publish', true), '') = new.id::text;
  v_calling boolean := coalesce(current_setting('trifecta.offer_choice', true), '') = new.id::text; -- F2-2a: record or undo
  v_choice text[] := array['client_choice', 'chosen_at', 'chosen_user_agent', 'chosen_by', 'chosen_note', 'updated_at'];
begin
  if tg_op = 'INSERT' then
    if v_member and num_nonnulls(new.disclosure_document_id, new.disclosure_sent_at, new.no_disclosure_reason, new.published_at,
                                 new.client_choice, new.chosen_at, new.chosen_user_agent, new.chosen_by, new.chosen_note) > 0 then
      raise exception 'An offer is published with offer_publish.' using errcode = '42501';
    end if;
    return new;
  end if;
  if (new.client_id, new.submission_id, new.opportunity_id) is distinct from (old.client_id, old.submission_id, old.opportunity_id)
     or (old.published_at is not null
         and (to_jsonb(new) - v_choice is distinct from to_jsonb(old) - v_choice
              or (not v_calling
                  and ((new.client_choice is distinct from old.client_choice and (old.client_choice is not null or new.client_choice is null))
                       or (new.chosen_at is distinct from old.chosen_at and (old.chosen_at is not null or new.chosen_at is null))
                       or (new.chosen_user_agent is distinct from old.chosen_user_agent
                           and (old.chosen_user_agent is not null or new.chosen_user_agent is null))
                       or (new.chosen_by is distinct from old.chosen_by and new.chosen_by is not null)
                       or (new.chosen_note is distinct from old.chosen_note)))))
     or (v_member and not v_publishing and not v_calling
         and (new.disclosure_document_id, new.disclosure_sent_at, new.no_disclosure_reason, new.published_at, new.client_choice, new.chosen_at,
              new.chosen_user_agent, new.chosen_by, new.chosen_note)
             is distinct from
             (old.disclosure_document_id, old.disclosure_sent_at, old.no_disclosure_reason, old.published_at, old.client_choice, old.chosen_at,
              old.chosen_user_agent, old.chosen_by, old.chosen_note)) then
    raise exception 'A published offer does not change, and an offer is published with offer_publish.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function private.offers_guard() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the client's choice, recorded by staff

create function public.offer_choice_record(p_offer_id bigint, p_choice text, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_offer public.offers;
  v_status text;
  v_lender text;
  v_contact_id bigint;
  v_first text;
  v_note text := btrim(p_note);
begin
  select o.client_id into v_client_id from public.offers o where o.id = p_offer_id;
  perform private.require_client_access(v_client_id);
  perform private.require_module(v_client_id, 'lender_hub'); -- as the other offer functions (PL1c)
  if coalesce(p_choice, '') not in ('accepted', 'declined') then
    raise exception 'Choose what the client decided.' using errcode = '22023';
  end if;
  if coalesce(v_note, '') = '' or char_length(v_note) > 300 then
    raise exception 'Say what the client said, and when, in 300 characters or fewer.' using errcode = '22023';
  end if;
  select * into v_offer from public.offers o where o.id = p_offer_id for update;
  select s.status, l.name, d.contact_id, coalesce(nullif(btrim(c.first_name), ''), 'the client') into v_status, v_lender, v_contact_id, v_first
  from public.submissions s
  join public.lenders l on l.client_id = s.client_id and l.id = s.lender_id
  join public.opportunities d on d.client_id = s.client_id and d.id = s.opportunity_id
  left join public.contacts c on c.client_id = d.client_id and c.id = d.contact_id
  where s.client_id = v_client_id and s.id = v_offer.submission_id;
  if v_offer.published_at is null or v_offer.expires_on < private.client_today(v_client_id) then
    raise exception 'This offer is not on the client''s link or has expired, so a choice cannot be recorded.' using errcode = '22023';
  end if;
  if v_status in ('declined', 'withdrawn', 'accepted', 'funded') then
    raise exception 'This submission is no longer open with the lender, so a choice cannot be recorded.' using errcode = '22023';
  end if;
  if v_offer.client_choice is not null then
    raise exception 'A choice is already recorded on this offer.' using errcode = '22023';
  end if;
  perform set_config('trifecta.offer_choice', p_offer_id::text, true);
  update public.offers
  set client_choice = p_choice, chosen_at = now(), chosen_by = auth.uid(), chosen_note = v_note
  where id = p_offer_id;
  perform set_config('trifecta.offer_choice', '', true);
  insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
  values (v_client_id, v_contact_id, v_offer.opportunity_id, 'system',
          jsonb_build_object('text', format(case p_choice when 'accepted' then 'Recorded from a call: %s chose %s''s offer. %s'
                                                                         else 'Recorded from a call: %s said no to %s''s offer. %s' end,
                                            v_first, v_lender, v_note)),
          auth.uid());
end;
$$;
revoke execute on function public.offer_choice_record(bigint, text, text) from public, anon;
grant execute on function public.offer_choice_record(bigint, text, text) to authenticated;

create function public.offer_choice_undo(p_offer_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_offer public.offers;
  v_status text;
  v_lender text;
  v_contact_id bigint;
begin
  select o.client_id into v_client_id from public.offers o where o.id = p_offer_id;
  perform private.require_client_access(v_client_id);
  perform private.require_module(v_client_id, 'lender_hub');
  select * into v_offer from public.offers o where o.id = p_offer_id for update;
  select s.status, l.name, d.contact_id into v_status, v_lender, v_contact_id
  from public.submissions s
  join public.lenders l on l.client_id = s.client_id and l.id = s.lender_id
  join public.opportunities d on d.client_id = s.client_id and d.id = s.opportunity_id
  where s.client_id = v_client_id and s.id = v_offer.submission_id;
  if v_offer.chosen_by is null then
    raise exception 'Only a choice recorded from a call can be undone. The client made this choice on their link.' using errcode = '22023';
  end if;
  if v_status in ('accepted', 'funded') then
    raise exception 'The lender''s acceptance is recorded, so this choice stays.' using errcode = '22023';
  end if;
  perform set_config('trifecta.offer_choice', p_offer_id::text, true);
  update public.offers
  set client_choice = null, chosen_at = null, chosen_by = null, chosen_note = null, chosen_user_agent = null
  where id = p_offer_id;
  perform set_config('trifecta.offer_choice', '', true);
  insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
  values (v_client_id, v_contact_id, v_offer.opportunity_id, 'system',
          jsonb_build_object('text', format('Undid the choice recorded from a call on %s''s offer.', v_lender)), auth.uid());
end;
$$;
revoke execute on function public.offer_choice_undo(bigint) from public, anon;
grant execute on function public.offer_choice_undo(bigint) to authenticated;

-- ---------------------------------------------------------------- the portal's offers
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
    'fee_terms', v_fee_terms, -- C477: null with no fee agreed, or once the deal is no longer the link contact's
    -- F2-2a (funding F-2 spec §9.5): per published offer the client sees (offer_fees' rule), how often it is paid, whether staff recorded
    -- the client's choice on a call, and when the choice was recorded. Never who recorded it or what they wrote.
    'offer_terms', case when v_hub and v_deal.id is not null then
      coalesce((select jsonb_agg(jsonb_build_object('offer_id', f.id, 'payment_every', f.payment_every, 'chosen_on_call', f.chosen_by is not null,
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
