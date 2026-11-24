-- Task F2-F fix round 1 (ruling EN928, the fresh review's I1 and M1 to M9). 20261118060000_funding_f2_f_renewals.sql is not edited: each
-- function here starts from its body there, every guard, its security mode, search_path '' and grants kept.
--  * private.funded_paid_down (dropped and made again: its columns change) gives paid_pct, the whole percent shown: paid × 100 over the
--    payback, rounded down, from the integers (M3), so 49.996% reads 49% though its bp rounds half up to 5000.
--  * private.funding_renewal_due: our funding marked paid off counts however long ago (M4); a confirmed balance counts while dated in the
--    last 30 days [A] and never after the client's today (M5).
--  * public.funding_hq_route: each Renewals row gives paid_pct beside paid_bp (M3).
--  * public.client_message_approve: the under-50% refusal only for a balance dated in the last 30 days and not after today (M5).
--  * public.renewal_start: our funding is copied as the lender's figure only when a balance was confirmed after the funded day; otherwise as a
--    statements row with no balance (M1).
--  * public.deal_renewal: the funding a renewal renews names no lender when Mark funded had none ("Our funding", no lender hub) (I1).

-- ---------------------------------------------------------------- the paid down

drop function private.funded_paid_down(bigint, bigint, date);
-- As 20261118060000_funding_f2_f_renewals.sql, with paid_pct (M3).
create function private.funded_paid_down(p_client_id bigint, p_opportunity_id bigint, p_on date)
returns table (advance_id bigint, lender text, basis text, payback_cents bigint, paid_cents bigint, paid_bp int, paid_pct int, balance_cents bigint, as_of date)
language sql stable set search_path = ''
as $$
  select a.id, a.lender_name, b.basis, a.payback_cents, p.paid, private.paid_down_bp(p.paid, a.payback_cents),
         case when a.payback_cents > 0 and p.paid >= 0 then (p.paid * 100 / a.payback_cents)::int end, a.balance_cents, a.as_of
  from public.funding_advances a
  join public.opportunities o on o.client_id = a.client_id and o.id = a.opportunity_id
  cross join lateral (select private.funding_custom_date(o.custom, 'funded_on') as funded_on) d
  cross join lateral (select case when a.status = 'paid_off' then 'paid_off'
                                  when a.balance_cents is not null and a.as_of > d.funded_on then 'confirmed'
                                  when a.payback_cents > 0 and a.payment_cents > 0 and a.payment_every is not null and d.funded_on is not null then 'estimate'
                             end as basis) b
  cross join lateral (select case b.basis
                               when 'paid_off' then a.payback_cents
                               when 'confirmed' then a.payback_cents - least(greatest(a.balance_cents, 0), a.payback_cents)
                               when 'estimate' then least(private.funding_payments_made(a.payment_every, d.funded_on, p_on)::bigint * a.payment_cents, a.payback_cents)
                             end as paid) p
  where a.client_id = p_client_id and a.opportunity_id = p_opportunity_id and a.source = 'funded_here'
  order by a.id desc
  limit 1
$$;

-- As 20261118060000_funding_f2_f_renewals.sql, except: paid off counts however long ago (M4); a confirmed balance while dated in the last 30
-- days [A] of the client's today and not after it (M5).
create or replace function private.funding_renewal_due(p_client_id bigint, p_opportunity_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select coalesce(bool_or((p.basis = 'paid_off' or (p.basis = 'confirmed' and p.as_of between private.client_today(p_client_id) - 30 and private.client_today(p_client_id)))
                          and p.payback_cents > 0 and p.paid_cents * 10000 >= 5000 * p.payback_cents), false)
  from private.funded_paid_down(p_client_id, p_opportunity_id, private.client_today(p_client_id)) p
$$;

revoke execute on function private.funded_paid_down(bigint, bigint, date), private.funding_renewal_due(bigint, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- Funding HQ

-- As 20261118060000_funding_f2_f_renewals.sql, except (M3): each row gives paid_pct beside paid_bp.
create or replace function public.funding_hq_route(p_client_id bigint, p_owner uuid default null) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  c public.clients := private.funding_hq_client(p_client_id);
  v_today date := (now() at time zone c.timezone)::date;
  v_money boolean := p_client_id in (select private.money_client_ids());
begin
  return (
    with st as (
      select s.id, s.key, s.name, s.position,
             coalesce(private.funding_phase(p.key, s.key),
                      (select private.funding_phase(p.key, b.key) from public.pipeline_stages b
                       where b.pipeline_id = s.pipeline_id and (b.position, b.id) < (s.position, s.id) and private.funding_phase(p.key, b.key) is not null
                       order by b.position desc, b.id desc limit 1),
                      'apply') as phase
      from public.pipelines p
      join public.pipeline_stages s on s.pipeline_id = p.id
      where p.client_id = p_client_id and p.key in ('business_funding', 'personal_funding')
    ),
    -- One row per open deal (of the owner): the deal's own row and its funding_files row, grouped by deal. Union all, then group by, as
    -- funding_files itself is built (20261011050730, RO6): a join of the two let the owner filter's low estimate pick a nested loop that
    -- compared every open deal with every funding file, a cost that grows with the square of the client's files (re-review R-M2).
    -- funding_files is security invoker: called here it reads as this definer, so only the client checked above.
    g as (
      select u.id, any_value(u.name) filter (where u.deal) as name, any_value(u.stage_id) filter (where u.deal) as stage_id,
             any_value(u.asked) filter (where u.deal) as asked,
             any_value(u.entered_stage_at) filter (where not u.deal) as entered_stage_at, any_value(u.decided) filter (where not u.deal) as decided,
             any_value(u.follow_up_due_at) filter (where not u.deal) as follow_up_due_at,
             any_value(u.link_created_at) filter (where not u.deal) as link_created_at,
             any_value(u.docs_requested) filter (where not u.deal) as docs_requested,
             any_value(u.docs_complete_at) filter (where not u.deal) as docs_complete_at,
             any_value(u.overdue_stips) filter (where not u.deal) as overdue_stips,
             any_value(u.offer_expires_on) filter (where not u.deal) as offer_expires_on,
             any_value(u.offer_chosen) filter (where not u.deal) as offer_chosen
      from (
        select o.id, true as deal, o.name, o.stage_id, private.funding_custom_cents(o.custom, 'amount_requested') as asked,
               null::timestamptz as entered_stage_at, null::boolean as decided, null::timestamptz as follow_up_due_at,
               null::timestamptz as link_created_at, null::int as docs_requested, null::timestamptz as docs_complete_at, null::int as overdue_stips,
               null::date as offer_expires_on, null::boolean as offer_chosen
        from public.opportunities o
        where o.client_id = p_client_id and o.status = 'open' and (p_owner is null or o.owner_user_id = p_owner)
        union all
        select x.opportunity_id, false, null, null, null, x.entered_stage_at, x.decided, x.follow_up_due_at, x.link_created_at, x.docs_requested,
               x.docs_complete_at, x.overdue_stips, x.offer_expires_on, x.offer_chosen
        from public.funding_files(p_client_id) x
        where x.stage_kind = 'open'
      ) u
      group by u.id
      having bool_or(u.deal)
    ),
    f0 as (
      select g.id, g.name, st.key, st.name as stage, st.position, st.phase, g.asked,
             -- stuckReasons' stage clock: the newest stage change, else when the deal was made (null: no days, no stage reason)
             v_today - (g.entered_stage_at at time zone c.timezone)::date as days,
             g.decided, g.follow_up_due_at, g.link_created_at, g.docs_requested, g.docs_complete_at, g.overdue_stips, g.offer_expires_on,
             g.offer_chosen
      from g
      join st on st.id = g.stage_id
    ),
    -- stuckReasons' rules, in its order
    f as (
      select f0.id, f0.name, f0.key, f0.stage, f0.position, f0.phase, f0.asked, f0.days,
             array_remove(array[
               case when f0.days > 7 then 'stage' end,
               case when not f0.decided and now() > f0.follow_up_due_at then 'no_decision' end,
               case when f0.docs_requested > 0 and f0.docs_complete_at is null
                         and v_today - (f0.link_created_at at time zone c.timezone)::date > 7 then 'documents' end,
               case when f0.overdue_stips > 0 then 'stip' end,
               case when not f0.offer_chosen and f0.offer_expires_on - v_today between 0 and 2 then 'offer_expiring' end], null) as reasons
      from f0
    ),
    w as (
      select o.id, o.name, private.funding_custom_cents(o.custom, 'funded_amount') as cents, private.funding_custom_date(o.custom, 'funded_on') as funded_on,
             private.funding_custom_date(o.custom, 'renewal_check_on') as check_on
      from public.opportunities o
      join public.pipelines p on p.id = o.pipeline_id
      where o.client_id = p_client_id and o.status = 'won' and p.client_id = p_client_id and p.key in ('business_funding', 'personal_funding')
        and (p_owner is null or o.owner_user_id = p_owner)
    ),
    -- F2-F (§10.2): the funded files still to renew: none an open or won renewal deal names (renewal_of_deal; a lost one does not count),
    -- none whose own funding (its funded_here row) is paid off
    rn as (
      select private.funding_custom_cents(o.custom, 'renewal_of_deal') as id
      from public.opportunities o
      where o.client_id = p_client_id and o.status in ('open', 'won') and o.custom ? 'renewal_of_deal'
    ),
    rw as (
      select w.* from w
      where not exists (select 1 from rn where rn.id = w.id)
        and not exists (select 1 from public.funding_advances a
                        where a.client_id = p_client_id and a.opportunity_id = w.id and a.source = 'funded_here' and a.status = 'paid_off')
    ),
    lc as (
      select o.id, o.name, l.name as lender, m.expected_cents, m.due_on, m.late_on
      from public.commissions m
      join public.opportunities o on o.client_id = m.client_id and o.id = m.opportunity_id
      join public.lenders l on l.client_id = m.client_id and l.id = m.lender_id
      where m.client_id = p_client_id and v_money and m.received_on is null and m.expected_cents is not null and m.late_on < v_today
        and (p_owner is null or o.owner_user_id = p_owner)
    )
    select jsonb_build_object(
      'today', v_today,
      'money', v_money,
      'open', jsonb_build_object('files', (select count(*) from f), 'asked_cents', (select coalesce(sum(f.asked), 0) from f)),
      'phases', (select jsonb_agg(jsonb_build_object(
                   'phase', ph.phase,
                   'files', (select count(*) from f where f.phase = ph.phase),
                   'asked_cents', (select coalesce(sum(f.asked), 0) from f where f.phase = ph.phase),
                   'stages', coalesce((select jsonb_agg(jsonb_build_object('key', g.key, 'name', g.name, 'files', g.files) order by g.position, g.key)
                                       from (select f.key, (array_agg(f.stage order by f.position))[1] as name, min(f.position) as position, count(*) as files
                                             from f where f.phase = ph.phase group by f.key) g), '[]'),
                   'stuck', (select count(*) from f where f.phase = ph.phase and cardinality(f.reasons) > 0),
                   'oldest_days', (select max(f.days) from f where f.phase = ph.phase)) order by ph.n)
                 from unnest(array['apply', 'documents', 'review', 'lenders', 'offers', 'funded']) with ordinality ph (phase, n)),
      'funded_month', (select jsonb_build_object('files', count(*))
                              || case when v_money then jsonb_build_object('cents', coalesce(sum(w.cents), 0)) else '{}' end
                       from w where date_trunc('month', w.funded_on) = date_trunc('month', v_today)),
      'stuck', jsonb_build_object('files', (select count(*) from f where cardinality(f.reasons) > 0),
                                  'oldest', (select jsonb_build_object('opportunity_id', f.id, 'name', f.name, 'stage', f.stage, 'phase', f.phase, 'days', f.days,
                                                                       'reasons', to_jsonb(f.reasons))
                                             from f where cardinality(f.reasons) > 0 order by f.days desc nulls last, f.id limit 1)),
      'needs', jsonb_build_object(
        'new_applications', (select count(*) from f
                             where f.key = 'new_application'
                               and exists (select 1 from public.document_links l
                                           where l.client_id = p_client_id and l.opportunity_id = f.id and l.source = 'online_application')),
        'message_fallbacks', (select count(*) from public.client_messages q
                              join public.tasks t on t.id = q.task_id and t.client_id = q.client_id
                              left join public.opportunities o on o.client_id = q.client_id and o.id = q.opportunity_id
                              where q.client_id = p_client_id and q.status = 'task' and t.done_at is null
                                and (p_owner is null or o.owner_user_id = p_owner)),
        'broker_address_missing', not exists (select 1 from public.broker_profiles b where b.client_id = p_client_id and b.address ~ '\S'),
        -- F2-F (§10.2): each with how far it is paid down (the estimate, or the lender's figure and its day); fix round 1 (M3): the whole percent
        -- shown, from the integers
        'renewals', coalesce((select jsonb_agg(jsonb_build_object('opportunity_id', w.id, 'name', w.name, 'check_on', w.check_on, 'lender',
                                                 (select l.name from public.submissions x join public.lenders l on l.client_id = x.client_id and l.id = x.lender_id
                                                  where x.client_id = p_client_id and x.opportunity_id = w.id and x.status = 'funded'
                                                  order by x.id desc limit 1),
                                                 'paid_bp', pd.paid_bp, 'paid_pct', pd.paid_pct, 'basis', pd.basis, 'confirmed_on', case when pd.basis = 'confirmed' then pd.as_of end)
                                               order by w.check_on, w.id)
                              from rw w left join lateral private.funded_paid_down(p_client_id, w.id, v_today) pd on true
                              where w.check_on between v_today - 90 and v_today + 30), '[]'),
        'renewals_older', (select count(*) from rw w where w.check_on < v_today - 90)))
      || case when v_money
              then jsonb_build_object('late_commissions', jsonb_build_object(
                     'files', (select count(*) from lc),
                     'newest', (select jsonb_build_object('opportunity_id', lc.id, 'name', lc.name, 'lender', lc.lender, 'cents', lc.expected_cents,
                                                          'due_on', lc.due_on, 'late_on', lc.late_on)
                                from lc order by lc.late_on desc, lc.id desc limit 1)))
              else '{}' end
  );
end;
$$;
revoke execute on function public.funding_hq_route(bigint, uuid) from public, anon;
grant execute on function public.funding_hq_route(bigint, uuid) to authenticated;

-- ---------------------------------------------------------------- C569

-- As 20261118060000_funding_f2_f_renewals.sql, except (M5): the under-50% words only for a balance dated in the last 30 days, never after today.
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
                                              'fee_agreement_ready', 'owner_sign_ready', 'renewal_ready', 'growth_steps') then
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
                           when 'fee_agreement_ready' then 'document' when 'owner_sign_ready' then 'document'
                           when 'renewal_ready' then 'offer' when 'growth_steps' then 'offer' else 'status' end,
           v_values - array['business', 'first_name', 'link', 'missing', 'total', 'stip', 'count', 'contact_id'], -- F2-A0: the owner is the row's contact
           left(case v_template when 'fee_agreement_ready' then format('Send %s the fee agreement', coalesce(v_first, 'the contact'))
                                when 'owner_sign_ready' then format('Ask %s to sign the application', coalesce(v_first, 'the owner'))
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

-- ---------------------------------------------------------------- Start the renewal

-- As 20261118060000_funding_f2_f_renewals.sql, except (M1): our funding unconfirmed is copied as a statements row with no balance.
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
  return v_new.id;
end;
$$;
revoke execute on function public.renewal_start(bigint) from public, anon;
grant execute on function public.renewal_start(bigint) to authenticated;

-- ---------------------------------------------------------------- the deal page's read

-- As 20261118060000_funding_f2_f_renewals.sql, except (I1): the funding a renewal renews names no lender when Mark funded had none.
create or replace function public.deal_renewal(p_opportunity_id bigint) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_of bigint;
begin
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_deal.client_id); -- null (no such deal) is refused like a client out of reach
  v_of := private.funding_custom_cents(v_deal.custom, 'renewal_of_deal');
  return jsonb_build_object(
    'paid', (select to_jsonb(p) from private.funded_paid_down(v_deal.client_id, v_deal.id, private.client_today(v_deal.client_id)) p),
    'due', private.funding_renewal_due(v_deal.client_id, v_deal.id),
    'renewal', (select jsonb_build_object('id', r.id, 'name', r.name) from public.opportunities r
                where r.client_id = v_deal.client_id and r.status in ('open', 'won') and private.funding_custom_cents(r.custom, 'renewal_of_deal') = v_deal.id
                order by r.id desc limit 1),
    'of', (select jsonb_build_object('id', o.id, 'funded_on', private.funding_custom_date(o.custom, 'funded_on'),
                                     'lender', coalesce((select a.lender_name from public.funding_advances a
                                                         where a.client_id = o.client_id and a.opportunity_id = o.id and a.source = 'funded_here'
                                                           and a.lender_name <> 'Our funding' -- fix round 1 (I1): Mark funded's name without the lender hub
                                                         order by a.id desc limit 1),
                                                        (select l.name from public.submissions x join public.lenders l on l.client_id = x.client_id and l.id = x.lender_id
                                                         where x.client_id = o.client_id and x.opportunity_id = o.id and x.status = 'funded'
                                                         order by x.id desc limit 1)))
           from public.opportunities o where o.client_id = v_deal.client_id and o.id = v_of and o.id <> v_deal.id));
end;
$$;
revoke execute on function public.deal_renewal(bigint) from public, anon;
grant execute on function public.deal_renewal(bigint) to authenticated;
