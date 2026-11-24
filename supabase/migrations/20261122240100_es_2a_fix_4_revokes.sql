-- ES-2a fix round 4 (ruling EN1001), item 2: the events' hash chain (20261122140000_es_2a_seal.sql) kept Postgres's default execute for
-- PUBLIC on its two private functions, so every role could run them. No API role needs either: the chain trigger fires whoever inserts an
-- event (Postgres checks a trigger function's execute only when the trigger is made), and signing_event_hash is called only from that
-- security-definer trigger, under its owner. Grants only; no body changes.
revoke execute on function private.signing_event_hash(bytea, public.signing_events) from public, anon, authenticated;
revoke execute on function private.signing_events_chain() from public, anon, authenticated;
