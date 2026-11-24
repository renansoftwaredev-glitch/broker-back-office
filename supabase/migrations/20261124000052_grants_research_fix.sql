-- Grant intelligence Phase 3 Task 16, fix round 1 (task-16-review.md M2; ruling T16-b). grant_sources stays readable by owners and admins
-- only; this reads one source's state and last success for any agency member, so staff on the Funder research page read "Award records from
-- USAspending could not be refreshed since <date>" too (spec §16.2 does not limit that error state by role). Only those two values: never the
-- error code, the reason or the setup steps (ruling T24-d). Nothing for a session in no agency.
create function public.grant_source_state(p_key text) returns table (status text, last_success_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select s.status, s.last_success_at from public.grant_sources s where s.key = p_key and (select private.is_any_agency_member());
$$;
revoke execute on function public.grant_source_state(text) from public, anon, service_role;
grant execute on function public.grant_source_state(text) to authenticated;
