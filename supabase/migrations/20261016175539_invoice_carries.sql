-- Task 92-5 (invoices and estimates carries).
--  * C98 (Task 36 review): the hourly estimate sweep (private.estimate_expiry_sweep) reads open estimates by client and valid-until day
--    through a partial index instead of scanning every invoice.
--  * C92 (Task 34b re-review N-3): Settings → Payments counts each coupon's uses in the database (public.coupon_uses), not by loading every
--    use of every coupon. A use counts as coupon_redeem counts it (20261015160233_estimates_fixes.sql): not on a void invoice, nor on a
--    declined or expired estimate. Security invoker: row-level security on coupon_redemptions and invoices applies as the caller (the money
--    rule EN10), so another agency's client, or a session without MFA, counts nothing. Executable by authenticated only.

create index invoices_estimate_open_idx on public.invoices (client_id, expires_on) where kind = 'estimate' and status = 'open';

create function public.coupon_uses(p_client_id bigint) returns table (coupon_id bigint, used int)
language sql
stable
security invoker
set search_path = ''
as $$
  select r.coupon_id, count(*)::int
  from public.coupon_redemptions r
  join public.invoices i on i.client_id = r.client_id and i.id = r.invoice_id
  where r.client_id = p_client_id and i.status not in ('void', 'declined', 'expired')
  group by r.coupon_id
$$;
revoke execute on function public.coupon_uses(bigint) from public, anon;
grant execute on function public.coupon_uses(bigint) to authenticated;
