-- Calendly (engine Task 48, fix round 1 I1): a connection's webhook address carries a random key instead of the connection's number, so
-- the address cannot be guessed and pushed into the refusal lockout. 24 random bytes as base64url (32 characters), made by the connect
-- action and kept on every reconnect; the route finds the connection by it. Only the service role writes it (connections has no member
-- insert or update grant); members read it with the rest of the row, as they read an inbound webhook's public id.
alter table public.connections
  add column hook_key text unique check (hook_key ~ '^[A-Za-z0-9_-]{32}$');
