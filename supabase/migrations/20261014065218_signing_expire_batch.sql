-- Engine Task 72 fix round 2 (EN190): a batch cap that always holds. `update … where id in (select … limit n for update skip locked)` lets
-- Postgres run the subquery more than once; each run skips the rows the earlier one locked and takes the next ones, so more than n rows
-- change (signing.test.sql #64 saw 2 for a batch of 1). The ids are now claimed once in a CTE (a CTE with FOR UPDATE is evaluated once),
-- then updated. Bodies otherwise unchanged; grants restated; same signatures, so no overload and the cron jobs stay as they are.

-- As in 20261013154314_signing_fixes.sql (the newest body), with the claim in a CTE.
create or replace function private.signing_expire(p_limit int default 500) returns int
language plpgsql set search_path = ''
as $$
declare
  s public.signing_signers;
  r public.signing_requests;
  v_n int := 0;
begin
  for s in
    with claimed as (
      select y.id from public.signing_signers y join public.clients c on c.id = y.client_id
      where c.deleted_at is null and y.status in ('sent', 'viewed', 'consented') and y.expires_at <= now()
      order by y.id limit greatest(coalesce(p_limit, 0), 0)
      for update of y skip locked
    )
    update public.signing_signers x set status = 'expired'
    where x.id in (select claimed.id from claimed)
    returning x.*
  loop
    update public.signing_requests y set status = 'expired' where y.id = s.request_id returning * into r;
    perform private.signing_event(s.client_id, s.id, 'expired', null, null, s.email);
    perform private.signing_timeline(r, 'expired', null);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function private.signing_expire(int) from public, anon, authenticated, service_role;

-- As in 20261014055449_client_messages.sql, with the claim in a CTE.
create or replace function private.messages_stuck_sweep() returns void
language sql set search_path = ''
as $$
  with claimed as (
    select x.id from public.messages x
    where x.status = 'sending' and x.enrollment_id is null and x.step_run_id is null
      and x.created_at < now() - interval '15 minutes'
    order by x.created_at
    limit 500
    for update skip locked
  )
  update public.messages m set status = 'unknown', error_code = 'INTERRUPTED'
  where m.id in (select claimed.id from claimed);
$$;
revoke execute on function private.messages_stuck_sweep() from public, anon, authenticated, service_role;
