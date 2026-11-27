-- Release 10.23 gate finding 3: the daily grant jobs queue at most once while one waits.
--
-- grants-expire-daily, grants-sync-daily, grants-sam-daily and grants-ca-portal-daily queued their first job under a key with the day in it
-- (<kind>:<date>). grant_jobs_dedupe_key is unique only among queued and running jobs, so while nothing runs the jobs (no grants_worker_url
-- secret yet, or the worker down), one job of each kind was added every day. Once the worker ran again it ran every day's job: every day's
-- full Grants.gov sync and every day's SAM.gov sync against a key allowed 10 calls a day.
--
-- Each of these four first jobs does the same work whatever the day (no payload names a day), so its key now names the kind only
-- (<kind>:daily): a job still queued or running for that kind makes the day's enqueue do nothing (grant_job_enqueue's on conflict). The
-- pages a sync queues after its first keep their own keys (<kind>:<date>:<page>); failure notices keep theirs (grant_job_failed:<kind>:<date>).
-- Scheduling a name that exists replaces its command (as in 20261124100013), so the schedules and times stay as they were.

select cron.schedule('grants-expire-daily', '0 6 * * *',
  $$select private.grant_job_enqueue('expire_facts', '{}', null, 'expire_facts:daily', now())$$);
select cron.schedule('grants-sync-daily', '0 7 * * *',
  $$select private.grant_job_enqueue('sync_grants_gov', '{"page":1}', null, 'sync_grants_gov:daily', now())$$);
select cron.schedule('grants-sam-daily', '30 7 * * *',
  $$select private.grant_job_enqueue('sync_sam', '{}', null, 'sync_sam:daily', now())$$);
select cron.schedule('grants-ca-portal-daily', '30 9 * * *',
  $$select private.grant_job_enqueue('sync_ca_portal', '{"offset":0}', null, 'sync_ca_portal:daily', now()) where private.grant_source_usable('ca_grants_portal')$$);
