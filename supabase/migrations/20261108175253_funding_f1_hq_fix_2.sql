-- Task F1-2c fix round 2 (ruling EN693 on re-review 1, R-I1): public.funding_hq_route re-created from its body in
-- 20261108160327_funding_f1_hq_fix.sql (which, like 20261108125618_funding_f1_hq.sql, stays as committed), with every guard kept: the client
-- door (access with MFA, the funding pack, the lender hub), the money grant on the money keys, the owner filter, security definer,
-- search_path '', revoked from public and anon, granted to authenticated.
--  * The stage clock is now the one stuckReasons reads (src/lib/funding/hq.ts), public.funding_files().entered_stage_at: the deal's newest
--    stage_change activity, else when the deal was made. The fix migration read opportunities.stage_entered_at and called the two "equal
--    in use"; they are not: the keep-trigger stamps now() on every insert, so a deal written with its history (the funding demo,
--    scripts/seed-demo.ts, backdates its stage changes) had a route clock of "when it was written" and Funding HQ showed no stuck file
--    where Agency HQ showed one. Every day count of the route moves with it: the stage reason (more than 7 days), each phase's oldest_days
--    and stuck.oldest's order and days. A file with no clock (funding_files gives none) has no days and no stage reason, as in
--    stuckReasons, and sorts after the others for the oldest.
--  * R-M2: the open deals and their funding_files rows are grouped by deal (union all, then group by) instead of joined, so the route's
--    cost grows with the client's files, not with their square (task-f1-2c-report.md, "Fix round 2", has the plans and timings).
--  * Unchanged: the other four reasons, the phases, the money keys, needs (renewals from 90 days back to 30 ahead, renewals_older).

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
        'renewals', coalesce((select jsonb_agg(jsonb_build_object('opportunity_id', w.id, 'name', w.name, 'check_on', w.check_on, 'lender',
                                                 (select l.name from public.submissions x join public.lenders l on l.client_id = x.client_id and l.id = x.lender_id
                                                  where x.client_id = p_client_id and x.opportunity_id = w.id and x.status = 'funded'
                                                  order by x.id desc limit 1))
                                               order by w.check_on, w.id)
                              from w where w.check_on between v_today - 90 and v_today + 30), '[]'),
        'renewals_older', (select count(*) from w where w.check_on < v_today - 90)))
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
