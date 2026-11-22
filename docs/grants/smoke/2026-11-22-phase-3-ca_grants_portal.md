# Grants smoke run, 2026-11-22

- Command: `npx tsx --conditions=react-server scripts/grants-smoke.ts --target local --only ca_grants_portal`
- Started 2026-11-22T15:40:21.262Z, finished 2026-11-22T15:40:22.956Z (UTC).
- Database: this worktree's local Supabase stack (the local-only guard passed first).
- Result: 2 pass, 0 fail, 0 not run, 0 owed.
- No key value is written here: keys are reported only as set or not set.

## Checks

| # | Check | Result | Detail |
| --- | --- | --- | --- |
| 1 | ca_grants_portal: the recorded page through the client and mapper | pass | 97 rows mapped of 100 (3 skipped), total 2035; statuses active, closed, forecasted; 13 may be a letter-of-intent deadline |
| 2 | the run removed the rows it wrote (T26-a) | pass | no row was named |

## New award and listing sources

| Source | Endpoint | Time (UTC) | HTTP | Fields present | Missing | Result |
| --- | --- | --- | --- | --- | --- | --- |
| ca_grants_portal | tests/fixtures/grants/ca-portal/page-1.json (recorded 2026-11-22T14:52:15Z, served to the client: data.ca.gov not called) | none | none | source_id, title, funder_name, official_url, instruments, source_status, open_date, close_date, close_date_text, rolling, award_floor_cents, award_ceiling_cents, total_funding_cents, cost_sharing, applicant_codes, eligibility_text, locations, description | none | pass |

## Endpoints called

No endpoint was called.

## Fields per record

| Record | From | Fields present | Present | Missing |
| --- | --- | --- | --- | --- |
| 194916 | ca_grants_portal (recorded page) | 18 | source_id, title, funder_name, official_url, instruments, source_status, open_date, close_date, close_date_text, rolling, award_floor_cents, award_ceiling_cents, total_funding_cents, cost_sharing, applicant_codes, eligibility_text, locations, description | none |

## Rows this run wrote (ruling T26-a)

This run wrote no grant row.

## Notes

- --only ca_grants_portal: only the California Grants Portal check ran; no other source was called.
- The fixture seed (scripts/seed-grants-fixtures.ts, run by the e2e global setup) writes only source ids starting fixture-, and this run writes only the numeric ids search2 returns, so it never writes, replaces or deletes a seed row; the seed rewrites its rows on every run.
