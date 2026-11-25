-- Phase 5 bridge B5 (docs/superpowers/specs/2026-11-24-grant-operations-phase-5-bridges-b4-b5.md, B5-a to B5-c): grant_ops_analytics re-created whole from
-- 20261125002000, with the days of finding and strategy (eligibility review to drafting), of writing (drafting to internal review) and of our own review
-- (internal review to client review) beside the pairs it had, and the review rounds finished before each application's first release. Recorded rows
-- only; nothing is projected or scored. Owners and admins only, as before.

create or replace function public.grant_ops_analytics(p_client_id bigint, p_from date, p_to date, p_lead uuid default null) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tz text;
  v_lo date := coalesce(p_from, '-infinity'::date);
  v_hi date := coalesce(p_to, 'infinity'::date);
begin
  perform private.require_client_access(p_client_id);
  if not private.is_client_admin(p_client_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  select c.timezone into v_tz from public.clients c where c.id = p_client_id;

  return (
    with apps as (
      select a.id, a.workspace_id, a.stage, o.funder_name, w.status = 'active' as active, o.data_origin <> 'live' as test,
             case when a.lead_user_id = any (private.grant_ops_reachable_users(a.workspace_id)) then a.lead_user_id end as lead
      from public.grant_applications a
      join public.grant_workspaces w on w.client_id = a.client_id and w.id = a.workspace_id
      join public.grant_opportunities o on o.id = a.opportunity_id
      where a.client_id = p_client_id and a.workspace_id in (select private.grant_workspace_ids())
    ),
    scoped as (select * from apps where p_lead is null or lead = p_lead),
    live as (select * from scoped where not test),
    ms as (
      select g.application_id, t.due_at, t.done_at,
             (g.closed_by_submission_id is not null and t.done_at is not null) -- closed by the submission (ruling F-1); reopened, it is open
               or (t.done_at is null and g.closed_by_submission_id is null and private.grant_milestone_silenced(g.kind, l.stage)) as unticked
      from public.grant_milestones g
      join live l on l.workspace_id = g.workspace_id and l.id = g.application_id
      join public.tasks t on t.client_id = g.client_id and t.id = g.task_id
      where not g.test_data and t.due_at is not null
    ),
    subs as (
      select distinct on (s.application_id) s.submitted_at, s.requested_cents, s.on_time, l.funder_name
      from public.grant_submissions s
      join live l on l.workspace_id = s.workspace_id and l.id = s.application_id
      where not s.test_data
        and not exists (select 1 from public.grant_submissions n where n.workspace_id = s.workspace_id and n.supersedes_id = s.id)
      order by s.application_id, s.submitted_at desc, s.id desc
    ),
    subs_in as (select * from subs where (submitted_at at time zone v_tz)::date between v_lo and v_hi),
    outs_in as (
      select x.* from (
        select distinct on (o.application_id) o.decision, o.decided_on, o.amount_awarded_cents
        from public.grant_outcomes o
        join live l on l.workspace_id = o.workspace_id and l.id = o.application_id
        where not o.test_data
          and not exists (select 1 from public.grant_outcomes n where n.workspace_id = o.workspace_id and n.supersedes_id = o.id)
        order by o.application_id, o.id desc
      ) x
      where x.decided_on between v_lo and v_hi
    ),
    entries as (
      select e.application_id, e.to_stage, e.at
      from public.grant_application_events e
      join live l on l.workspace_id = e.workspace_id and l.id = e.application_id
    ),
    firsts as (select application_id, to_stage, min(at) as at from entries group by application_id, to_stage)
    select jsonb_build_object(
      'workload', (
        select coalesce(jsonb_agg(jsonb_build_object('lead', x.lead, 'open_applications', x.apps, 'open_tasks', x.open,
                                                     'overdue_tasks', x.overdue, 'deadlines_14_days', x.soon) order by x.lead nulls last), '[]')
        from (
          select l.lead,
                 count(*) filter (where l.stage not in ('awarded', 'declined', 'withdrawn')) as apps,
                 sum(m.open) as open, sum(m.overdue) as overdue,
                 count(*) filter (where l.stage not in ('submitted', 'awarded', 'declined', 'withdrawn')
                                    and d.deadline_date between (now() at time zone coalesce(d.deadline_tz, 'America/New_York'))::date
                                                            and (now() at time zone coalesce(d.deadline_tz, 'America/New_York'))::date + 14) as soon
          from live l
          left join lateral private.grant_ops_deadline(l.id) d on true
          cross join lateral (
            select count(*) filter (where ms.done_at is null and not ms.unticked) as open,
                   count(*) filter (where ms.done_at is null and not ms.unticked and ms.due_at < now()) as overdue
            from ms where ms.application_id = l.id
          ) m
          where l.active
          group by l.lead
        ) x
        where x.apps > 0 or x.open > 0),
      'throughput', jsonb_build_object(
        'entries', (
          select coalesce(jsonb_agg(jsonb_build_object('month', y.month, 'stage', y.to_stage, 'applications', y.n) order by y.month, y.to_stage), '[]')
          from (
            select to_char(e.at at time zone v_tz, 'YYYY-MM') as month, e.to_stage, count(distinct e.application_id) as n
            from entries e where (e.at at time zone v_tz)::date between v_lo and v_hi
            group by 1, 2
          ) y),
        'between', (
          select jsonb_agg(jsonb_build_object('from', p.a, 'to', p.b, 'days', coalesce((
                   select jsonb_agg(z.days order by z.days)
                   from (
                     select (t.at at time zone v_tz)::date - (f.at at time zone v_tz)::date as days
                     from firsts f
                     join firsts t on t.application_id = f.application_id and t.to_stage = p.b
                     join live l on l.id = f.application_id
                     where f.to_stage = p.a and t.at >= f.at and (t.at at time zone v_tz)::date between v_lo and v_hi
                       -- a decision counts where it stands: a correction to another decision moved the stage on (review I1)
                       and (p.b not in ('awarded', 'declined', 'withdrawn') or l.stage = p.b)
                   ) z), '[]')) order by p.n)
          -- B5-a: finding and strategy, writing, our own review, then the pairs of 20261125001300
          from (values (1, 'eligibility_review', 'drafting'), (2, 'drafting', 'internal_review'), (3, 'internal_review', 'client_review'),
                       (4, 'drafting', 'submitted'), (5, 'client_review', 'ready_to_submit'), (6, 'submitted', 'awarded'),
                       (7, 'submitted', 'declined')) p (n, a, b)),
        -- B5-b: the review rounds finished before an application's first release, one number per application first released in the period; the
        -- outside track has no writing here, so no proposal and no figure (B5-c)
        'review_rounds', (
          select coalesce(jsonb_agg(z.rounds order by z.rounds), '[]')
          from (
            select (select count(*) from public.grant_reviews r
                    where r.workspace_id = l.workspace_id and r.proposal_id = p.id and r.status = 'done' and r.done_at <= f.at) as rounds
            from firsts f
            join live l on l.id = f.application_id
            join public.grant_proposals p on p.workspace_id = l.workspace_id and p.application_id = l.id
            where f.to_stage = 'client_review' and (f.at at time zone v_tz)::date between v_lo and v_hi
          ) z)),
      'compliance', (
        select jsonb_build_object('on_time', count(*) filter (where on_time), 'late', count(*) filter (where not on_time),
                                  'deadline_unknown', count(*) filter (where on_time is null))
        from subs_in)
        || (
        select jsonb_build_object('tasks_on_time', count(*) filter (where done_at <= due_at and not unticked),
                                  'tasks_late', count(*) filter (where done_at > due_at and not unticked),
                                  'tasks_open', count(*) filter (where done_at is null and not unticked),
                                  'tasks_closed_unticked', count(*) filter (where unticked))
        from ms where (due_at at time zone v_tz)::date between v_lo and v_hi),
      'submitted', (
        select jsonb_build_object('cents', coalesce(sum(requested_cents), 0), 'submissions', count(*),
                                  'no_amount', count(*) filter (where requested_cents is null),
                                  'by_month', (
                                    select coalesce(jsonb_agg(jsonb_build_object('month', y.month, 'cents', y.cents, 'submissions', y.n) order by y.month), '[]')
                                    from (select to_char(submitted_at at time zone v_tz, 'YYYY-MM') as month, coalesce(sum(requested_cents), 0) as cents,
                                                 count(*) as n
                                          from subs_in group by 1) y),
                                  'by_funder', (
                                    select coalesce(jsonb_agg(jsonb_build_object('funder', y.funder_name, 'cents', y.cents, 'submissions', y.n)
                                                              order by y.funder_name nulls last), '[]')
                                    from (select funder_name, coalesce(sum(requested_cents), 0) as cents, count(*) as n
                                          from subs_in group by 1) y))
        from subs_in),
      'awards', (
        select jsonb_build_object('awarded', count(*) filter (where decision = 'awarded'), 'declined', count(*) filter (where decision = 'declined'),
                                  'withdrawn', count(*) filter (where decision = 'withdrawn'), 'cents', coalesce(sum(amount_awarded_cents), 0))
        from outs_in),
      'excluded_test_rows', (select count(*) from scoped where test)
    )
  );
end;
$$;
revoke execute on function public.grant_ops_analytics(bigint, date, date, uuid) from public, anon;
grant execute on function public.grant_ops_analytics(bigint, date, date, uuid) to authenticated;
