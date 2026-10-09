-- agencies.is_demo: marks the demo workspace (npm run demo:seed), so the app can label it "Demo data".
--
-- Who may write it: nobody through the API. 20261007212353_rls_hardening.sql revoked insert, update and delete on agencies from
-- authenticated, and there are no write policies, so a member cannot set or flip the flag, not even on their own agency; only
-- service_role (the demo script, the e2e helpers) writes it. A table-level grant that is absent cannot be narrowed by a column-level
-- revoke, so none is added here. supabase/tests/rls.test.sql checks that a member cannot set it; if a later migration ever grants
-- update on agencies, that test fails until the column is excluded from the grant.
--
-- Who may read it: any agency member with MFA, through the existing agencies_select policy (the select grant is table-wide, so the
-- new column is included). The app shell reads it with the client list to show the badge.
--
-- A constant default on a new column is a metadata-only change, so the table is not rewritten.

alter table public.agencies add column is_demo boolean not null default false;
