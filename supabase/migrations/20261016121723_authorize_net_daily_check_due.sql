-- Task 92-4 fix round 1 (review m9): every Authorize.net connection made before the daily check (Task 92-4, C03) has no next_poll_at,
-- so it would never be checked until it connects again. Its first check is due now: with no cursor, it applies what the webhook missed
-- in the last 30 days. Data only; no function is created or re-created.

update public.connections
set next_poll_at = now()
where provider = 'authorize_net' and status = 'connected' and next_poll_at is null;
