# Grant sources: setup

The setup the grant platform needs from whoever runs the deployment. Each key is typed by that person only, into Vercel or a terminal session. The Sources page (Grants → Sources) shows these steps only to the platform operator, an owner of the platform's own agency (`public.is_platform_owner()`, as Agency HQ's System health). Every agency's owners and admins see each source's state and whether its key is set, with: "Sources and their keys are set up by the platform team. If a source stays unavailable, contact support."

The list below is `setupMarkdown()` in `src/lib/grants/setup-steps.ts`, copied here as is. Change the steps there first, then copy them here: `tests/unit/grants/setup-steps.test.ts` fails while the two differ.

Steps 1 to 4 are Phase 2's (spec 2026-11-13 §14). Steps 5 to 11 are the Phase 3 spec's §20 items 1 and 4 to 9; its items 2 and 3 are steps 2 and 1. The Federal Audit Clearinghouse and the licensed database rows on the Sources page link to steps 6 and 7.

1. **Optional: Simpler.Grants.gov key.** Without it, the keyless Grants.gov API is used.
   1. Go to `https://simpler.grants.gov/developer`.
   2. Sign in with Login.gov, or create a Login.gov account.
   3. Choose Manage API Keys, then Create API Key.
   4. In Vercel, add `SIMPLER_GRANTS_API_KEY` to the project's environment variables. For local runs, set it in a terminal session.
2. **SAM.gov key.** Without it, SAM.gov shows Unavailable.
   1. Sign in at `https://sam.gov`.
   2. Open your profile (Workspace → Profile → Public API Key).
   3. Reveal or generate the key. SAM.gov emails a one-time code.
   4. Add `SAM_API_KEY` in Vercel.
   With no SAM.gov role the key allows 10 calls a day: about 3 calls for the daily refresh if SAM.gov accepts 1,000 listings a page, which is not yet confirmed. If it does not, a SAM.gov role (1,000 calls a day) is needed, and SAM_MAX_PAGES in the code must be raised.
3. **A malware scanner (recommended).** Until one is connected, every upload shows "Not scanned for malware", and reading its facts needs a person's click (the `ask` policy). The choice of scanner is yours: a self-hosted ClamAV service or a commercial scanning API. Wiring it in is one adapter behind `scanFile`.
4. **Local and staging configuration.** On the target database, the worker needs the pg_cron Vault secret `grants_worker_url`, set to the deployed `/api/grants/worker` address. The address must start with `https://`; `http://` works only for `localhost` or `127.0.0.1` on a local run. It reuses the existing `WORKER_SECRET`, and AI calls use the existing AI provider key.
   In Vercel, the worker runs for up to 300 seconds (`maxDuration` in its route), so the project's function duration limit must allow 300 seconds.
5. **Monitor identity (only for watched pages).** Set `GRANT_MONITOR_AGENT_NAME` (one word of letters, "-" and "_", for example "TrifectaGrantMonitor": no spaces and no version number) and `GRANT_MONITOR_CONTACT_URL` (a public page on the agency's own site that says what the monitor is and how to reach you) in Vercel. Until both are set, pages are checked by hand.
6. **Federal Audit Clearinghouse key (not used yet).** The connector is not built, so this source shows "Unavailable: key not set".
   1. If you want it, request a key at `https://api.fac.gov` (the signup steps are not confirmed yet).
   2. Tell the build team: the variable will be `FAC_API_KEY`.
7. **Optional: a licensed grant database (costs money).** Nothing is bought without your yes. Until a license is bought, this source shows "Unavailable: no license".
   1. If you buy one, record the agreement on its row on the Sources page: its terms page and what the license allows.
   2. Add its key (`CANDID_API_KEY` or `OPENGRANTS_API_KEY`) in Vercel.
   3. Tell the build team: the connector itself is then a build task.
8. **Services we sell, and states to cover.** On the Sources page, tick the expense types your agency sells and the states you want covered. "May cover our services" and the coverage targets stay empty until you do.
9. **Approve each source's terms.** On the Sources page, for each new source, open its terms page, then choose "Terms allow this use". Only the platform owner sees this button. Until then nothing from that source is fetched, shown or used.
10. **For a reskinned copy.** Set that database's platform operator (`platform_owner_set`), its worker URL secret (`grants_worker_url`), the monitor identity and the services list. No grant data needs changing.
11. **Record the NIH and NSF AI rules (platform owner, once).** On the Sources page, open each funder's reviewed notice, paste the sentence that states the rule, choose the rule and approve it. Until a funder's rule is recorded, the writer gives strategy, outlines and review only for its grants.

No key is ever pasted into chat, committed or printed. The Sources page shows whether each key is present (yes or no), never its value.

## When a source fails

The source notices (owners and admins, once a day) link to the Sources page. The platform's own agency is pointed to each failure's step below; every other agency is told the platform team sets the sources up.

| Error code | Meaning | Step |
|---|---|---|
| `http_401`, `http_403` | The source refused the key | 1 (Simpler.Grants.gov) or 2 (SAM.gov): check the key |
| `quota_exceeded` | SAM.gov's daily call limit was reached | 2: a SAM.gov role raises it |
| `too_many_pages` | SAM.gov lists more pages than the daily sync reads (`SAM_MAX_PAGES`) | 2: a SAM.gov role, then raise `SAM_MAX_PAGES` in `src/lib/grants/jobs/sync-sam.ts` |
