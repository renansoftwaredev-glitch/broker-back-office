-- Task R6b-1 fix round 1 (Ruling EN444): outbound_leads.place_id (Google's id, kept for the match only) could never be written. R6a-1's check
-- `place_id ~ '^[A-Za-z0-9_-]{1,300}$'` is not a valid Postgres regular expression (repetition counts stop at 255), so every insert or update
-- with a place id failed with 2201B. No row holds one. The id stays letters, digits, "_" and "-", now at most 255 characters.
alter table public.outbound_leads drop constraint outbound_leads_place_id_check;
alter table public.outbound_leads add constraint outbound_leads_place_id_check check (place_id ~ '^[A-Za-z0-9_-]{1,255}$');
