-- Phase 5 bridges B4 and B6, fix round 6 (task-b456-fix-6-brief.md, ruling 4; review-fix5.md m-3), after 20261125004800.
--  * public.grant_opportunities_seen (20261125004800) refuses (22023) a key other than the two sources that list, SAM.gov and the California portal, and
--    more than 1,000 ids, a page of SAM.gov (the portal's page is 100). Its update is as it was; created again in plpgsql so it can raise.

create or replace function public.grant_opportunities_seen(p_source_key text, p_source_ids text[], p_seen_at timestamptz) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_source_key is null or p_source_key not in ('sam_listings', 'ca_grants_portal') or coalesce(cardinality(p_source_ids), 0) > 1000 then
    raise exception 'grant_opportunities_seen takes sam_listings or ca_grants_portal and at most 1000 ids' using errcode = '22023';
  end if;
  update public.grant_opportunities o set source_seen_at = p_seen_at
  where o.source_key = p_source_key and o.source_id = any (p_source_ids) and (o.source_seen_at is null or o.source_seen_at < p_seen_at);
end;
$$;
revoke execute on function public.grant_opportunities_seen(text, text[], timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.grant_opportunities_seen(text, text[], timestamptz) to service_role;
