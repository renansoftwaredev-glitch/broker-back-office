-- Task C166 fix round 2 (re-review I-1): the engine's repeating send meets its own claim lease, left by a try the route stopped (EN347:
-- 15 minutes). It waits until that lease ends instead of counting the claim as a try and giving up: invoice_send_claim has just counted
-- this claim (tries + 1), and nothing was tried, so the wait gives that try back (never below 0) and moves the queue lease to the claim
-- lease's end. Every stopped try still counts once (its own claim), so the owners are told after INVOICE_SEND_TRIES stopped tries
-- (src/lib/automation/run.ts). Answers the tries left; null when the row is gone.
create function public.invoice_send_wait(p_client_id bigint, p_invoice_id bigint, p_until timestamptz) returns int
language sql security definer set search_path = ''
as $$
  update private.invoice_send_queue q set lease_until = p_until, tries = greatest(q.tries - 1, 0)
  where q.client_id = p_client_id and q.invoice_id = p_invoice_id
  returning q.tries;
$$;
revoke execute on function public.invoice_send_wait(bigint, bigint, timestamptz) from public, anon, authenticated;
grant execute on function public.invoice_send_wait(bigint, bigint, timestamptz) to service_role;
