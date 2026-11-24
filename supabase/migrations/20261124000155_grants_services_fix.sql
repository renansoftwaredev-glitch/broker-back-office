-- Grant intelligence Phase 3 Task 47 fix round 1 (task-47-review.md I-1; ruling T47-b): a built brief goes stale when what it read about our
-- services changes (spec §12.6), so a brief built before cannot be approved without its services risk or the services_federal point.
-- 20261124000154 is unchanged and no existing function is re-created. Two new trigger functions, on the pattern of
-- private.grant_program_details_links (20261124000143), call private.grant_briefs_stale (ready and approved briefs only; each workspace's staff
-- told once). Each fires only when a value it watches really changes, and stales only the briefs that read it:
--  * grant_settings.service_expense_types (an update, or the first save that inserts the agency's row): the agency's briefs on grants whose
--    program pays for a type in the old list or the new one.
--  * grant_program_details.eligible_expense_types, quotes_required, approved_provider_required (an update, or details inserted with expense
--    types): the program's briefs of agencies that sell a type it paid for or now pays for. Briefs of agencies selling none of them read nothing
--    of these (they have no services risk), so they keep their standing.

-- ---------------------------------------------------------------- what the agency sells

create function private.grant_settings_services_stale() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_old text[] := '{}';
begin
  if tg_op = 'UPDATE' then
    v_old := old.service_expense_types;
  end if;
  perform private.grant_briefs_stale(array(
      select b.id from public.grant_strategy_briefs b
      join public.clients c on c.id = b.client_id and c.agency_id = new.agency_id
      join public.grant_program_details d on d.opportunity_id = b.opportunity_id
      where d.eligible_expense_types && (v_old || new.service_expense_types)),
    'What we sell changed since it was built.',
    'grant_brief_stale:services:' || new.agency_id || ':' || md5(new.service_expense_types::text));
  return null;
end;
$$;
revoke execute on function private.grant_settings_services_stale() from public, anon, authenticated, service_role;
create trigger grant_settings_services_stale_new after insert on public.grant_settings
  for each row when (new.service_expense_types <> '{}') execute function private.grant_settings_services_stale();
create trigger grant_settings_services_stale after update of service_expense_types on public.grant_settings
  for each row when (old.service_expense_types is distinct from new.service_expense_types) execute function private.grant_settings_services_stale();

-- ---------------------------------------------------------------- what the program pays for and its buying rules

create function private.grant_program_details_services_stale() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_old text[] := '{}';
begin
  if tg_op = 'UPDATE' then
    v_old := old.eligible_expense_types;
  end if;
  perform private.grant_briefs_stale(array(
      select b.id from public.grant_strategy_briefs b
      join public.clients c on c.id = b.client_id
      join public.grant_settings s on s.agency_id = c.agency_id
      where b.opportunity_id = new.opportunity_id and s.service_expense_types && (v_old || new.eligible_expense_types)),
    'The program''s expense types or buying rules changed since it was built.',
    'grant_brief_stale:program_buying:' || new.opportunity_id || ':'
      || md5(row(new.eligible_expense_types, new.quotes_required, new.approved_provider_required)::text));
  return null;
end;
$$;
revoke execute on function private.grant_program_details_services_stale() from public, anon, authenticated, service_role;
create trigger grant_program_details_services_stale_new after insert on public.grant_program_details
  for each row when (new.eligible_expense_types <> '{}') execute function private.grant_program_details_services_stale();
create trigger grant_program_details_services_stale after update of eligible_expense_types, quotes_required, approved_provider_required
  on public.grant_program_details
  for each row when ((old.eligible_expense_types, old.quotes_required, old.approved_provider_required)
                     is distinct from (new.eligible_expense_types, new.quotes_required, new.approved_provider_required))
  execute function private.grant_program_details_services_stale();
