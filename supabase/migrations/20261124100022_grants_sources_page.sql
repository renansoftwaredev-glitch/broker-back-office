-- Grant intelligence Task 24 (spec §8, §10, §11; F4; rulings T13-j, Task 18 carry): the Sources page's two reads.
--  * public.grant_source_rows(): how many records each source holds by data_origin (live, simulated, fixture), counted as the caller reads
--    them (security invoker: grant_opportunities' row-level security, so public records and the caller's own agency's). The page shows live
--    beside test data and warns when both are stored for one source (F4).
--  * public.grant_failed_jobs(p_client_id): the jobs that failed for good that the page lists: the public ones (client_id null: the syncs,
--    fetch_detail, expire_facts and the re-checks a record change queues), which grant_job_status never shows, and the client's own. Owners
--    and admins only (42501 for a client the caller cannot reach, GR004 for staff), as grant_job_status. The newest 50 (a finished job is
--    trimmed after 30 days anyway). Codes, counts and times only: never the payload, which names records (a public re-check can name another
--    agency's staff-entered grant) or documents, and never the dedupe key, which carries the same ids.

create or replace function public.grant_source_rows()
returns table (source_key text, data_origin text, n bigint)
language sql stable security invoker set search_path = ''
as $$
  select o.source_key, o.data_origin, count(*) from public.grant_opportunities o group by o.source_key, o.data_origin;
$$;
revoke execute on function public.grant_source_rows() from public, anon;
grant execute on function public.grant_source_rows() to authenticated;

create or replace function public.grant_failed_jobs(p_client_id bigint)
returns table (id bigint, kind text, attempts int, last_error_code text, created_at timestamptz, finished_at timestamptz, client_job boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  if not private.is_client_admin(p_client_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  return query
  select j.id, j.kind, j.attempts, j.last_error_code, j.created_at, j.finished_at, j.client_id is not null
  from public.grant_jobs j
  where j.status = 'failed' and (j.client_id is null or j.client_id = p_client_id)
  order by j.finished_at desc nulls last, j.id desc
  limit 50;
end;
$$;
revoke execute on function public.grant_failed_jobs(bigint) from public, anon;
grant execute on function public.grant_failed_jobs(bigint) to authenticated;
