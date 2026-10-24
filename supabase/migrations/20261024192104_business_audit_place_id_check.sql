-- Audit Batch C fix round 1, M5: the place ID is the only Google value kept (spec §7), and it goes into a request path when the live data is
-- read. It is held to what Google writes (letters, digits, - and _; at most 300 characters, checked apart because Postgres counts a repeat
-- only up to 255), in the table itself, so neither the start nor a direct write can store anything else. The action checks the same before
-- calling (src/lib/actions/business-audits.ts), and google.ts before any request.
alter table public.business_audits add constraint business_audits_place_id_format
  check (place_id is null or (place_id ~ '^[A-Za-z0-9_-]+$' and char_length(place_id) <= 300));
