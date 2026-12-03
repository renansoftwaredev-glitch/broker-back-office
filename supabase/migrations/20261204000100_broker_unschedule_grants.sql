-- Broker back office P0 Task 2: the broker product has no grants, so the grants jobs stop running. The grants tables and functions stay
-- (earlier migrations are never edited); no screen, route or job calls them any more.
select cron.unschedule(jobname)
from cron.job
where jobname in (
  'grants-worker', 'grants-jobs-trim', 'grants-expire-daily', 'grants-sync-daily', 'grants-sam-daily', 'grants-recheck-retry',
  'grants-staff-recheck-due', 'grants-recheck-daily', 'grants-research-daily', 'grants-programs-daily', 'grants-ca-portal-daily',
  'grants-watch-hourly', 'grants-ops-daily'
);
