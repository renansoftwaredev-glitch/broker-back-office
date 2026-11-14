-- Grant intelligence Task 15 (F2, spec §4.4, ruling T15-d): Grants.gov's own default closing time, cited. Grants.gov's release notes
-- R2026-01.5, "Time Zone Update in Search Grants" (production deployment May 18, 2026; slide 2), on grants.gov's own file host:
--   "All users can now apply for packages through midnight Eastern Time (ET) on the given closing date."
--   "Users will be able to apply for grants through the end of the day (the definition of which is consistently "midnight ET") on the
--    package's assigned closing date."
-- https://a.storyblok.grants.gov/f/21/x/9d7010c620/release-notes_r2026-01-5-search-time-zone.pdf (read 2026-11-14)
-- The end of the closing day is its last millisecond in America/New_York, so the instant stays on the close date (the close-day check).
-- A record without a stated time then maps to close_time_basis 'source_default'; the funder's own stated deadline, recorded by the
-- requirement review (Task 22), still wins as 'stated'. Re-runnable.
update public.grant_sources
set default_close_time = '23:59:59.999', default_close_tz = 'America/New_York',
    default_close_citation_url = 'https://a.storyblok.grants.gov/f/21/x/9d7010c620/release-notes_r2026-01-5-search-time-zone.pdf',
    updated_at = now()
where key = 'grants_gov';
