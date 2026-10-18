-- Task 101 item 6: the daily summary says what the owner acts on, not one fixed sentence (template research 1.12 and 4.5 [A]).
--  * client_daily_digest (dropped and made again from 20261013004845_digest_and_replied.sql: its columns change, no overload): as before
--    (new leads, deals won and their value yesterday; open tasks due today and overdue), and now
--      - collected_cents: money that came in yesterday (payments paid then, less what was refunded of them since; the step sends it only to
--        the owners and admins, who hold the money grant);
--      - replies_waiting: conversations whose last message is the contact's (not archived), the replies waiting for an answer now.
--    Days are the client's own midnights (clients.timezone). A client in Deleted gets no row (EN100). Service role only; security invoker.

drop function public.client_daily_digest(bigint, date);

create function public.client_daily_digest(p_client_id bigint, p_day date)
returns table (new_leads int, deals_won int, won_cents bigint, tasks_due int, tasks_overdue int, collected_cents bigint, replies_waiting int)
language sql stable set search_path = ''
as $$
  with c as (
    select cl.id,
           (p_day - 1)::timestamp at time zone cl.timezone as y_start,
           p_day::timestamp at time zone cl.timezone as d_start,
           (p_day + 1)::timestamp at time zone cl.timezone as d_end
    from public.clients cl
    where cl.id = p_client_id and cl.deleted_at is null
  )
  select
    (select count(*)::int from public.contacts k
     where k.client_id = c.id and k.imported_at is null and k.created_at >= c.y_start and k.created_at < c.d_start),
    (select count(*)::int from public.opportunities o
     where o.client_id = c.id and o.status = 'won' and o.closed_at >= c.y_start and o.closed_at < c.d_start),
    (select coalesce(sum(o.value_cents), 0)::bigint from public.opportunities o
     where o.client_id = c.id and o.status = 'won' and o.closed_at >= c.y_start and o.closed_at < c.d_start),
    (select count(*)::int from public.tasks t
     where t.client_id = c.id and t.done_at is null and t.due_at >= c.d_start and t.due_at < c.d_end),
    (select count(*)::int from public.tasks t
     where t.client_id = c.id and t.done_at is null and t.due_at < c.d_start),
    (select coalesce(sum(p.amount_cents - p.refunded_cents), 0)::bigint from public.payments p
     where p.client_id = c.id and p.status in ('succeeded', 'partially_refunded', 'refunded') and p.paid_at >= c.y_start and p.paid_at < c.d_start),
    (select count(*)::int from public.conversations v
     where v.client_id = c.id and v.last_direction = 'in' and v.archived_at is null)
  from c;
$$;
revoke execute on function public.client_daily_digest(bigint, date) from public, anon, authenticated, service_role;
grant execute on function public.client_daily_digest(bigint, date) to service_role;
