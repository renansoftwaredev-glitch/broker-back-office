-- Task 34a item 0 (Task 72 re-review, EN190): public.engine_claim_polls claims its batch once. `update … where id in (select … limit n
-- for update skip locked)` lets Postgres run the subquery more than once, each run taking the next unlocked rows, so more than n can be
-- leased. The ids are now claimed once in a CTE (a CTE with FOR UPDATE is evaluated once), then updated, as
-- 20261014065218_signing_expire_batch.sql does. Body otherwise unchanged; grants restated; same signature, so no overload.

-- As in 20261012170749_client_trash.sql (the newest body), with the claim in a CTE.
create or replace function public.engine_claim_polls(p_limit int) returns setof public.connections
language plpgsql security definer set search_path = ''
as $$
begin
  if p_limit is null or p_limit < 1 then
    raise exception 'p_limit must be 1 or more' using errcode = '22023';
  end if;
  return query
  with claimed as (
    select x.id
    from public.connections x
    join public.clients cl on cl.id = x.client_id
    join public.agencies a on a.id = cl.agency_id
    where x.status = 'connected' and x.next_poll_at <= now()
      and (x.poll_locked_until is null or x.poll_locked_until <= now())
      and not a.is_demo
      and cl.deleted_at is null  -- EN100: a client in Deleted is not polled
    order by x.next_poll_at, x.id
    limit least(p_limit, 50)
    for update of x skip locked
  )
  update public.connections c set poll_locked_until = now() + interval '120 seconds'
  where c.id in (select claimed.id from claimed)
  returning c.*;
end;
$$;
revoke execute on function public.engine_claim_polls(int) from public, anon, authenticated;
grant execute on function public.engine_claim_polls(int) to service_role;
