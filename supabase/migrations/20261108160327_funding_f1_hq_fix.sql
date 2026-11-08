-- Task F1-2c fix round 1 (ruling EN690 on the review): public.funding_hq_route re-created from its body in 20261108125618_funding_f1_hq.sql
-- (which stays as committed), with every guard kept: the client door (access with MFA, the funding pack, the lender hub), the money grant
-- on the money keys, the owner filter, security definer, search_path '', revoked from public and anon, granted to authenticated.
--  * I1: a file is stuck by any of today's five rules (INV §2.6; stuckReasons in src/lib/funding/hq.ts, which Agency HQ's flag, the
--    attention list and the HQ summary use): more than 7 days in its stage (STUCK_STAGE_DAYS); no lender decision after the follow-up time;
--    documents incomplete more than 7 days after the link (DOCS_COMPLETE_DAYS); a lender condition overdue; an offer the client has not
--    chosen expiring within 2 days (OFFER_EXPIRING_DAYS). The four inputs besides the stage clock come from public.funding_files(), the
--    rows stuckReasons reads, so the two agree; the stage clock stays opportunities.stage_entered_at (the keep-trigger's, which the newest
--    stage_change activity that funding_files reads equals). Each phase's stuck, stuck.files and stuck.oldest count them; oldest stays the
--    stuck file with the most days in its stage and now carries its reasons, in stuckReasons' order.
--  * M1: needs.renewals lists every check due within the next 30 days and past ones only from the last 90 days [A]; needs.renewals_older
--    counts the past ones before that, so the answer stays small a year in.

-- Keys as in 20261108125618_funding_f1_hq.sql, except:
--   phases[].stuck, stuck.files: open files stuck by any of the five rules above
--   stuck.oldest {opportunity_id, name, stage, phase, days, reasons}: reasons is an array of stage, no_decision, documents, stip,
--     offer_expiring (StuckReason in hq.ts)
--   needs.renewals: funded files whose renewal check date is from 90 days back to 30 days ahead [A], soonest first, with the lender of the
--     newest funded submission, or null
--   needs.renewals_older: the funded files whose renewal check date is more than 90 days back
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
    -- funding_files is security invoker: called here it reads as this definer, so only the client checked above, every deal of it
    ff as (
      select x.opportunity_id, x.decided, x.follow_up_due_at, x.link_created_at, x.docs_requested, x.docs_complete_at, x.overdue_stips,
             x.offer_expires_on, x.offer_chosen
      from public.funding_files(p_client_id) x
    ),
    f0 as (
      select o.id, o.name, st.key, st.name as stage, st.position, st.phase, private.funding_custom_cents(o.custom, 'amount_requested') as asked,
             v_today - (o.stage_entered_at at time zone c.timezone)::date as days,
             ff.decided, ff.follow_up_due_at, ff.link_created_at, ff.docs_requested, ff.docs_complete_at, ff.overdue_stips, ff.offer_expires_on,
             ff.offer_chosen
      from public.opportunities o
      join st on st.id = o.stage_id
      left join ff on ff.opportunity_id = o.id
      where o.client_id = p_client_id and o.status = 'open' and (p_owner is null or o.owner_user_id = p_owner)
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
                                             from f where cardinality(f.reasons) > 0 order by f.days desc, f.id limit 1)),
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
