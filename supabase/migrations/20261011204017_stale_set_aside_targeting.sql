-- Engine Task 79, fix round 1b (ruling on concern 2). EN13: re-stamped before the engine merges; nothing depends on the stamp.
-- Set-aside attribution (EN51) follows the matcher's own targeting: since 20261011201030_stale_deals_catch_up.sql, engine_match_events
-- starts an opportunity.stale event that carries match.workflow_id (a catch-up for a workflow switched on later, EN83) only for that
-- workflow, as it always has a manual event. So such an event, when set aside, counts and is listed on that workflow only; a shared stale
-- event (no workflow named) still counts on every workflow with the trigger.
--  * public.hq_engine_problems() (read by agency_hq_summary and workflow_problems) and public.workflow_set_aside_events(bigint) are
--    re-created from their newest bodies (20261011091914_pack_template_needs.sql). The one change in each is the targeting predicate,
--    which mirrors the matcher's (20261011201030) with the same words; every other event, manual ones included, counts as before.
--    Grants restated.
--  * The predicate is mirrored, not shared through a helper: a shared helper would mean re-creating engine_match_events once more.

create or replace function public.hq_engine_problems() returns table (client_id bigint, workflow_id bigint, reason text, problems int)
language sql stable security definer set search_path = ''
as $$
  select x.client_id, x.workflow_id, x.reason, count(*)::int
  from (
    -- Test runs are written completed by workflow_test_log today, so none is active; the filter keeps it that way if that changes.
    select s.client_id, s.workflow_id, 'stalled' as reason
    from private.engine_stalled_runs s
    join public.enrollments e on e.id = s.enrollment_id
    join public.workflows w on w.client_id = s.client_id and w.id = s.workflow_id
    where not e.test and w.deleted_at is null
    union all
    select a.client_id, w.id, 'set_aside'
    from private.automation_events a
    join public.workflows w on w.client_id = a.client_id
     and (a.kind = any (w.trigger_kinds)
          -- EN51, as engine_match_events: a delivery that made its contact was also meant for "Contact created"
          or a.kind in ('lead.received', 'webhook.received') and a.payload #> '{match,created}' = 'true'::jsonb
             and 'contact.created' = any (w.trigger_kinds))
    where a.error_code is not null and a.processed_at >= now() - interval '24 hours' and w.deleted_at is null
      -- as engine_match_events picks workflows: a manual start, and a stale deal's catch-up (match.workflow_id, EN83), name their workflow
      and ((a.kind <> 'manual' and not (a.kind = 'opportunity.stale' and a.payload #> '{match,workflow_id}' is not null))
           or a.payload -> 'match' ->> 'workflow_id' = w.id::text)
  ) x
  where x.client_id = any (array(select private.accessible_client_ids()))
  group by x.client_id, x.workflow_id, x.reason;
$$;
revoke execute on function public.hq_engine_problems() from public, anon, service_role;
grant execute on function public.hq_engine_problems() to authenticated; -- agency_hq_summary and workflow_problems run as the caller

create or replace function public.workflow_set_aside_events(p_workflow_id bigint)
returns table (id bigint, kind text, error_code text, created_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_kinds text[];
begin
  select w.client_id, w.trigger_kinds into v_client, v_kinds from public.workflows w where w.id = p_workflow_id;
  if v_client is null then
    raise exception 'client not found' using errcode = '42501';
  end if;
  perform private.require_client_access(v_client);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  -- a manual start names its workflow (Task 6), and so does a stale deal's catch-up (match.workflow_id, Task 79 EN83), so one set aside
  -- shows only on that workflow
  return query
    select a.id, a.kind, a.error_code, a.created_at
    from private.automation_events a
    where a.client_id = v_client and a.error_code is not null
      and (a.kind = any (v_kinds)
           -- EN51, as engine_match_events: a delivery that made its contact was also meant for "Contact created"
           or a.kind in ('lead.received', 'webhook.received') and a.payload #> '{match,created}' = 'true'::jsonb
              and 'contact.created' = any (v_kinds))
      and ((a.kind <> 'manual' and not (a.kind = 'opportunity.stale' and a.payload #> '{match,workflow_id}' is not null))
           or a.payload -> 'match' ->> 'workflow_id' = p_workflow_id::text)
    order by a.created_at desc, a.id desc
    limit 50;
end;
$$;
revoke execute on function public.workflow_set_aside_events(bigint) from public, anon;
grant execute on function public.workflow_set_aside_events(bigint) to authenticated;
