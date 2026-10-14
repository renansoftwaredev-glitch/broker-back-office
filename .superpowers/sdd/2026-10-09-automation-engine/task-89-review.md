# Task 89 review: release safety (lane 2, feat/lane2 330c040..214e1e2)

1. **Spec Compliance:** ✅ All five parts are built and match the brief. Two Important defects are below: the "each owner" alert claim, and webhook-failure alerts that anyone can trigger with the wrong "what to do".
   ⚠️ Not verified: `supabase db dump` / psql restore against a hosted project (documented, never run); `after()` in the wrapped routes and `instrumentation-client` on a real Vercel deployment; whether pg_cron logs runs of the `30 seconds` engine-tick on the hosted version (the lateness check assumes it does); real hosted cron failure. No suites re-run; no focused test was needed (each finding below is read straight from the code).

2. **Strengths.**
   - Override refusal is complete. Every reader of the six variables goes through `testBase()`; grep finds no other `*_BASE_URL` read in `src/` and no `process.env[...]`. In production it throws a permanent `TEST_OVERRIDE_IN_PRODUCTION` and logs the variable name only, so a mock is never used silently. Dev and test are unaffected: Playwright runs `npm run dev`, and vitest runs with NODE_ENV=test.
   - §11 (a): every `process.env` name in `src/` (16 names) is in the table and in `.env.example`, and `env-checklist.test.ts` holds that in place. §11 (b): all 15 `cron.schedule` jobs on the branch are listed with their schedules, including the conditional `engine-tick`. The main lane adds no new env var or cron job since 330c040. (c) to (g) are present and step by step.
   - Error capture keeps no personal data. It never stores a message, body, header or query. Fields are allow-listed by regex, and scrubbing happens three times (browser, route, `app_error_record` with `redact_text`). Each source's rows are capped (60 a minute, 1,000 in all), and the daily trim keeps the newest 500 of each. The route checks the origin and caps the body at 8 KB. RLS lets only owners with aal2 read; pgTAP covers staff, admin, aal1 and anon.
   - The health-check math is right. `2 × interval` is computed with a "watched since" fallback for jobs that have no history yet. The engine-behind predicate mirrors `engine_claim` (`20261012191004_client_trash_runs.sql` l.427-431). Problems are deduped by a partial unique index plus `xmax = 0`, and they resolve when the check stops finding them.
   - Migrations: the fixes re-create functions from the newest bodies with only the intended lines changed. Grants are restated, signatures are unchanged (no overloads) and no shared function is re-created. There is no object overlap with the main lane's `20261014034156_stripe_connection_stop` (`refuse_stripe_connection`) or `20261014041844_review_subject` (enrollments subject check, `workflow_publish`, `engine_match_events`, `reviews_record`).
   - e2e: the three failures are fixed on the engine branch by 8d8e09a (connections.spec 6→7 cards, workflows.spec headings and step counts, funding-money.spec). 8d8e09a is not an ancestor of 330c040. Task 89 touches only `hq.spec.ts` and `users.ts`. These failures are outside Task 89.
   - WCAG on HQ: the Health and Errors sections each have a labelled `section` with an h2. The errors table has a caption, `th scope=col`, and a route row header. Icons are `aria-hidden`. Times show "UTC" through `timeZoneName: "short"`. Nothing is conveyed by colour alone.

3. **Issues**

### Critical
None.

### Important

**I1. Only the first owner gets a health alert.** `supabase/migrations/20261014041833_release_safety_stripe_refusal.sql:91` (and `20261014033352_release_safety.sql:218`) call `notification_add(..., 'health:' || v_id)` once for every owner with the same key. `notification_add` dedupes on `private.notification_keys`, whose primary key is `(client_id, engine_key)` with no user (`20261013085325_team_alerts.sql:50-55`; `20261013094433_team_alerts_fixes.sql:26-29`: `if not found then return`). So for an agency with two or more owners, only the first owner the loop reaches gets the alert. That contradicts go-live §11 (h) l.480 ("sends one alert to the agency's owners") and the report ("for each owner"). The pgTAP and integration fixtures each have one owner per alert client, so no test catches it. Other callers already add the user to the key (`signing_fields.sql:687,690`; `reviews_fixes.sql:78`).
**Fix:** a new migration that re-creates `health_check` from 041833 with the key `'health:' || v_id || ':' || v_to.user_id`, plus a pgTAP case with two owners.

**I2. Anyone can raise "webhooks failing", which then re-alerts and gives the wrong remediation.**
- `webhook_outcome` (041833:14) treats every 401/403, every 5xx, and (since S2) every Stripe 400 as a refused signature. Several of those answers need no secret:
  - `POST /api/hooks/twilio/voice/in` with an empty body gets 403 (`src/app/api/hooks/twilio/voice/[step]/route.ts:60`).
  - Any POST to `/api/hooks/stripe/platform` or `/connect` without a `stripe-signature` header gets 400 (`platform/route.ts:28`, `connect/route.ts:41`), or 503 while Stripe is not set up.
  - So five anonymous requests open "Twilio/Stripe webhooks failed 5 times in a row".
- The next real delivery resolves the problem. A repeat then opens a new row with a new id, so a new alert goes out each 15-minute cycle (up to about 96 a day per provider), with no cooldown.
- The reverse also happens. Unauthenticated junk is answered 200 (`twilio/inbound/route.ts:39`, `twilio/status/route.ts:28`), and so is one healthy client's traffic. Either resets the Twilio streak and hides a real run of refusals.
- The "what to do" (041833:65) and go-live §11 (d) l.433 say "copy the signing secret into Vercel" for 403/401. That is wrong for Twilio (each client's Auth Token is in Vault and is fixed by reconnecting on that client's Connections card) and for Resend (the app creates and stores the endpoint secret).
- Security review M4 understates this. It says a "wrong AccountSid" is needed and does not notice that S2 widened it.

**Fix:**
- Classify inside the routes, not by status. Count a Twilio 403 only after a client's AccountSid matched (the signature under that client's token failed), and a Resend 401 only for a known endpoint (already the case). Count a Stripe 400 only when a present header fails `constructEvent`. Do not count a 503 "not set up".
- Give each provider its own "what to do", and for Stripe say the refusals may be forged.
- Do not alert again for the same key within, for example, 24 hours of the last alert.
- Add pgTAP and unit tests for these cases.

### Minor

- **M1 Cherry-pick conflict, one hunk.** `src/app/api/hooks/stripe/connect/route.ts`: a 3-way merge against the engine branch (e5f586b, Task 26 review M5) conflicts where the new `export const POST = watched("stripe", receive)` sits next to the changed `apply(..., connection)` signature. **Resolution:** keep the main lane's `apply` and add the two lines. All other Task 89 files merge cleanly, including `stripe/platform`, `describe.ts` and `describe.test.ts`.
- **M2 Migration stamps.** The three lane-2 migrations (033352, 035944, 041833) are all older than the engine branch's newest, `20261014041844_review_subject`, and interleave with 034156, so §11 (g) step 2 requires re-stamping all three when they come over. They do not depend on or conflict with the main lane's two migrations. The report's release notes name the old stamps; update them after the re-stamp.
- **M3 §11 (f) misses a test edit.** `docs/go-live.md:463` says to flip `automations` to live, and that `npm test` only checks the evidence file. But `tests/unit/proposals/modules.test.ts:23` pins `automations` as planned. Add "update the module's pinned entry in that test" to the step.
- **M4 Restore has no follow-up checks.** §11 (e) l.452 has none after the restore: no `migration list`, no (b) job check (verify the cron jobs came back), no (c) `seed:packs`. The commands are untested. Add those three checks.
- **M5 VAULT_KEK_V2 row.** §11 (a) l.365 lists `VAULT_KEK_V2` as "Never in production", but `src` reads only V1 (`src/lib/vault/server.ts:14`), and a KEK rotation would need V2 in production. Word it as "not read by the app yet".
- **M6 Browser capture can be blinded.** After S1, a sender can still fill the browser source's 1,000 rows. The trim keeps the newest 500, which would be theirs, so real browser errors are dropped. Their chosen 200-character `route` text also shows on owners' HQ (React escapes it). This is accepted with the Firewall rule (§11 (h)); say in (h) that a page full of odd browser rows means the endpoint is being flooded.
- **M7 Stack filter too loose.** `src/lib/monitoring/scrub.ts:40` keeps any stack line that starts with "at ", so the "at least …" line of a multi-line message would pass (still email- and token-scrubbed). Require a frame shape such as `/^at\s.*:\d+:\d+\)?$/`.
- **M8 Formatting.** `src/components/hq-health.tsx:36` has `);` at column 0, and `HqErrors` is mis-indented (l.41, 80-83). Run prettier on the file.
- **M9 Security review sample.** M1, M2, M3, M5, M6, M7, M8 and M9 are rated correctly: M1's SameSite=Lax claim holds and `shadcn` is under `dependencies`. M4 is understated and is now I2.

4. **Assessment**

**Task quality:** Needs fixes

**Reasoning:** The release checklist, the override refusal, error capture and the health math are thorough and correct. But the health alert, the task's main safety signal, reaches only one owner. Anyone can also trigger it with five anonymous requests, it re-fires every cycle, and for Twilio and Resend it sends Renan to fix a Vercel secret that does not exist (I1, I2).
