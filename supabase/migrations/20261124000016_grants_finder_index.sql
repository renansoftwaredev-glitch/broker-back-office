-- Grant intelligence Task 21 fix round 1 (review 1, Minor 8; ruling T21-d): a grant's page asks for its record's detail again at most once per
-- DETAIL_MAX_AGE_HOURS (src/lib/grants/detail-fetch.ts): it looks for a fetch_detail job of the record's key made in that time, whatever its
-- end. grant_jobs_dedupe_key covers queued and running jobs only, and finished jobs stay 30 days (grants-jobs-trim), so the lookup gets its own
-- index instead of a scan of the table on each page view that is due one.
create index if not exists grant_jobs_dedupe_created_idx on public.grant_jobs (dedupe_key, created_at);
