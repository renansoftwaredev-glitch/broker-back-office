-- Webhooks out (engine Task 12). EN13: this migration is re-stamped before the engine merges.
-- An outbound delivery writes the endpoint's last_delivery_at and last_status on every attempt (the service role, through scopedDb), with
-- 0 when no answer came (a refused address, a timeout, a connection that failed). Node reads any three-digit status, so a receiver's 6xx
-- is kept as sent rather than refused. Grants are unchanged: members still have no column grant on last_status or last_delivery_at.
alter table public.webhook_endpoints
  drop constraint webhook_endpoints_last_status_check,
  add constraint webhook_endpoints_last_status_check check (last_status is null or last_status = 0 or last_status between 100 and 999);
