-- Grant platform Phase 5 Task 10 fix round 1 (task-10-review.md M1, ruling T10-b; M2 is a test only).
--  * M1: public.grant_closeout_record pushes to the retention assignments only the dates given in this call, not the merged closeout row, so
--    recording the closeout date never moves a final-report date an owner or admin corrected on the Retention page since (F5). Only an
--    assignment whose event date differs is passed to grant_retention_assign, and the audit's retention_assignment_ids lists only those it
--    changed. Re-created from 20261125001000_grants_ops_outcomes.sql with its full body and grants; every other line is unchanged.

-- Records the closeout of an award (spec §5.7, §9.12) and returns its id; one row per application, so a later record fills in or changes the
-- dates it gives and keeps the rest. p: application_id, final_report_on and closed_out_on (one at least), closeout_document_id and note
-- (optional); any other key, test_data included, is ignored (C-8). Each date given in this call becomes the event date of the application's
-- retention assignments for its event (final_financial_report, award_closeout) through public.grant_retention_assign, so the keep-until dates
-- are recomputed by the existing rules; a date not given leaves its assignments as they are (M1). The stage stays awarded and nobody is told. 42501 for an application the caller does not reach (or none);
-- GR004 for staff; GR014 for an archived workspace; 22023 with neither date or a note outside 10 to 1,000; 22008 for a date in the future;
-- GR517 unless the application's outcome (the newest row nothing supersedes) is an award; 23503 for a letter that is not this workspace's
-- document (R1); 55000 for one not stored; CR020 for a sensitive number in the note. Audited (ids and dates only).
create or replace function public.grant_closeout_record(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_agency bigint;
  v_report date := (p ->> 'final_report_on')::date;
  v_closed date := (p ->> 'closed_out_on')::date;
  v_document bigint := (p ->> 'closeout_document_id')::bigint;
  v_note text := nullif(btrim(p ->> 'note'), '');
  v_stored boolean;
  v_before public.grant_closeouts;
  v_row public.grant_closeouts;
  v_assignment record;
  v_assignments bigint[] := '{}';
  v_me uuid := (select auth.uid());
begin
  select a.* into v_app from public.grant_applications a
  where a.id = (p ->> 'application_id')::bigint and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  v_agency := (select c.agency_id from public.clients c where c.id = v_app.client_id);
  if not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  if v_report is null and v_closed is null then
    raise exception 'Enter the final financial report date or the closeout date.' using errcode = '22023';
  elsif greatest(v_report, v_closed) > current_date then
    raise exception 'A closeout date cannot be in the future.' using errcode = '22008';
  end if;
  if char_length(v_note) not between 10 and 1000 then
    raise exception 'A note is 10 to 1,000 characters.' using errcode = '22023';
  end if;
  if not exists (
      select 1 from public.grant_outcomes o
      where o.workspace_id = v_app.workspace_id and o.application_id = v_app.id and o.decision = 'awarded'
        and not exists (select 1 from public.grant_outcomes n where n.workspace_id = o.workspace_id and n.supersedes_id = o.id)) then
    raise exception 'A closeout needs the award recorded first.' using errcode = 'GR517';
  end if;
  if v_document is not null then
    select d.status = 'stored' into v_stored
    from public.grant_documents g
    join public.vault_documents d on d.client_id = g.client_id and d.id = g.vault_document_id
    where g.workspace_id = v_app.workspace_id and g.vault_document_id = v_document;
    if not found then
      raise exception 'Choose one of this customer''s grant documents.' using errcode = '23503';
    elsif not v_stored then
      raise exception 'This file is not stored. Finish the upload first.' using errcode = '55000';
    end if;
  end if;

  select c.* into v_before from public.grant_closeouts c where c.application_id = v_app.id;
  insert into public.grant_closeouts as c (client_id, workspace_id, application_id, final_report_on, closed_out_on, closeout_document_id, note,
                                           test_data, recorded_by)
  select v_app.client_id, v_app.workspace_id, v_app.id, v_report, v_closed, v_document, v_note, o.data_origin <> 'live', v_me
  from public.grant_opportunities o where o.id = v_app.opportunity_id
  on conflict (application_id) do update
    set final_report_on = coalesce(excluded.final_report_on, c.final_report_on), closed_out_on = coalesce(excluded.closed_out_on, c.closed_out_on),
        closeout_document_id = coalesce(excluded.closeout_document_id, c.closeout_document_id), note = coalesce(excluded.note, c.note),
        recorded_by = excluded.recorded_by, recorded_at = now()
  returning c.* into v_row;

  -- the retention event dates (P12 §4.3.2), each through the retention writer: its owner-or-admin check (the caller's), its recompute, its
  -- audit. Only the dates given in this call, and only where they differ (M1): a date corrected on the Retention page since stays.
  for v_assignment in
    select a.id, a.workspace_id, a.policy_id, a.vault_document_id, d.event_date
    from public.grant_retention_assignments a
    join public.grant_retention_policies r on r.id = a.policy_id
    cross join lateral (select case r.starts_on_event when 'final_financial_report' then v_report when 'award_closeout' then v_closed end
                          as event_date) d
    where a.workspace_id = v_app.workspace_id and a.application_id = v_app.id
      and d.event_date is not null and a.event_date is distinct from d.event_date
    order by a.id
  loop
    perform public.grant_retention_assign(v_assignment.workspace_id, v_assignment.policy_id, v_assignment.vault_document_id,
                                          v_assignment.event_date, true, v_app.id);
    v_assignments := v_assignments || v_assignment.id;
  end loop;

  perform private.audit(v_agency, v_app.client_id, 'grant_closeout.record', 'grant_closeout', v_row.id::text,
    case when v_before.id is not null then jsonb_build_object('final_report_on', v_before.final_report_on, 'closed_out_on', v_before.closed_out_on,
                                                               'closeout_document_id', v_before.closeout_document_id) end,
    jsonb_build_object('application_id', v_app.id, 'final_report_on', v_row.final_report_on, 'closed_out_on', v_row.closed_out_on,
                       'closeout_document_id', v_row.closeout_document_id, 'retention_assignment_ids', to_jsonb(v_assignments)),
    v_me);
  return v_row.id;
end;
$$;
revoke execute on function public.grant_closeout_record(jsonb) from public, anon;
grant execute on function public.grant_closeout_record(jsonb) to authenticated;
