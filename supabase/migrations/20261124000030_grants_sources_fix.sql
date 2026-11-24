-- Grant intelligence Phase 3 Task 3 fix round 1 (review: Minors 1 and 3; ruling T3-b).
--  * private.grant_source_usable is re-created (20261124000029_grants_sources.sql) with its grants: a null key is not usable (it gave null,
--    and private.grant_source_require's `if not null` let it through). The gate now fails closed.
--  * official_documents' Cornell LII mirror is seeded on its real host, www.law.cornell.edu. It stays an unofficial fallback mirror; the eCFR
--    API and govinfo.gov bulk data are the official CFR (ruling P3-13).

create or replace function private.grant_source_usable(p_key text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(p_key in ('grants_gov', 'sam_listings', 'staff')
                  or exists (select 1 from public.grant_sources s where s.key = p_key and s.approved_at is not null), false);
$$;
revoke execute on function private.grant_source_usable(text) from public, anon, authenticated, service_role;

update public.grant_sources set allowed_hosts = array['www.ecfr.gov', 'www.govinfo.gov', 'www.law.cornell.edu'] where key = 'official_documents';
