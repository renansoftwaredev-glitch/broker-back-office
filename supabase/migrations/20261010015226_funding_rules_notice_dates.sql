-- Funding & Credit pack Task 17, fix round 2 (on 20261010013856_funding_rules_fixes.sql): a notice value is a real day.
-- The earlier check let through month or day 00 ("2026-00-10", "2026-01-00"), which datetime() normalizes, and arrays (["2026-10-20"],
-- []), which lax jsonpath unwraps. Now: strict mode, a regex that allows months 01 to 12 and days 01 to 31 only, and the datetime() round
-- trip for a day its month does not have (2025-02-29, 2026-04-31). The keys stay the register's recipients (NOTICE_RECIPIENTS).

alter table public.security_incidents drop constraint security_incidents_notices_check;
alter table public.security_incidents add constraint security_incidents_notices_check check (
  jsonb_typeof(notices) = 'object' and octet_length(notices::text) <= 2000
  and not jsonb_path_exists(notices,
    '$.keyvalue() ? (!(@.key like_regex "^(FTC|Florida|Florida Department of Legal Affairs|California|California attorney general|New York|New York DFS|Texas OCCC)$"))')
  and not jsonb_path_exists(notices,
    'strict $.* ? (@.type() != "string" || !(@ like_regex "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$") || @ starts with "0000" || (@.datetime("YYYY-MM-DD") == @.datetime("YYYY-MM-DD")) is unknown)'));
