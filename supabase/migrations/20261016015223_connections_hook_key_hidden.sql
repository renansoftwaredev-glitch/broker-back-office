-- Task 92-1 fix round 1 (review m2): a connection's webhook address key (connections.hook_key, Calendly since Task 48, Authorize.net since
-- Task 92) is no longer readable by members. Members keep reading every other column of the rows their policy shows (connections_select:
-- the clients they can access); the app reads hook_key only as the service role (the connect actions and the webhook routes). The
-- smallest change that keeps the key out of member reads: the table-wide select becomes a column list without hook_key. A column added
-- later is hidden from members until it is granted here too. Grants only; no function is re-created.
revoke select on public.connections from authenticated;
grant select (id, client_id, provider, status, account_ref, scopes, vault_secret_name, last_error_code, next_poll_at, poll_locked_until,
              poll_cursor, connected_by, created_at, updated_at)
  on public.connections to authenticated;
