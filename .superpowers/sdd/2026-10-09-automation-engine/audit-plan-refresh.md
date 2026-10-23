# Audit tool (2c): plan refresh, 2026-10-22 (Ruling EN359)

**Sources.**
- Spec: `origin/docs/audit-tool-plan:docs/superpowers/specs/2026-10-10-audit-tool-design.md` (SPEC).
- Plan: `origin/docs/audit-tool-plan:docs/superpowers/plans/2026-10-10-audit-tool.md` (PLAN). Both were written on main at 225ea113.
- **The code was read from the ref `feat/automation-engine` at 85038a6d**, which is lane 1's head: R4c-2 fix round 2 on top of lane2-c171m, with part of C174 picked. origin feat is 891d641d. Every file:line below is at that ref.
- Everything was read with `git show` and `git grep` on refs only, and nothing was edited. The `node_modules` folder was read once, for the SDK's types.
- **Decisions in force:**
  - the "5 choices" approved on 2026-10-12 (ledger l.544): staff run audits, the AI-answer check is kept, sources are named, the cap is 200 audits a month, and the med-spa pack serves audits only;
  - EN238: the counsel questions go to the lawyer packet and are not a gate;
  - EN359: lane 2 builds the audit while lane 1 builds calendars.

**Labels.** [R date] means the official page was read today (or the official endpoint answered). "still [S]" means it was not confirmed on an official page.

---

## 0. What changed since 225ea113 that touches the whole plan

| # | Plan says | Now | Fix in the plan |
|---|---|---|---|
| G1 | "Before Task 1: the Claude panel (2b) must be merged" | 2b was never built. `@anthropic-ai/sdk` 0.129.0 is in `package.json`, `ANTHROPIC_API_KEY` is in `.env.example:23`, and the AI step is `src/lib/ai/step.ts` | Drop the 2b gate. Task 11 uses `src/lib/ai/*` directly |
| G2 | "one e2e port (3000)" | Lane 2 uses `Worktrees\lane2`, Supabase on 563xx and the app on 3200. Every full suite and every Playwright run takes `Worktrees\e2e.lock` (EN268/EN292) | Use lane 2's ports and the lock |
| G3 | "Ruling 55" in `docs/superpowers/rulings/2026-10-07-core-crm-rulings.md` | That file ends at ruling 54. Rulings are now ENnnn lines in the LEDGER, and the last one is EN364 | The controller numbers one EN ruling for the service-role files (EN365 or the next free number) |
| G4 | "Pack content keeps `version: 1` (ruling 17)" | Packs are on staging. `scripts/seed-packs.ts:33-38` refuses changed content at the same version ("bump its version"). Today ai-agency is v17, hvac v15, plumbing v15, roofing v16 and law-firm v14 | Bump every changed pack **one past feat's version at merge time**. That is the same rule as R5a's "services" bump |
| G5 | Cost columns `cost_micros` (micro-dollars) | The codebase counts AI cost in **microcents** (`ai_usage.cost_microcents`, migration 20261014232947_ai_usage.sql:8-14; `aiCostMicrocents`, `src/lib/ai/prices.ts:16`) | Name the columns `cost_microcents` everywhere |
| G6 | `AUDIT_SERVICES=fixtures`, a switch of the audit's own | The codebase has one test-override mechanism: `TEST_OVERRIDES` and `testBase()` (`src/lib/connectors/test-override.ts:8-62`), with mock servers in `tests/integration/mocks/*.ts`, wired through `playwright.config.ts:32-56` and `tests/e2e/app-url.ts` | Replace the switch with overrides: add `PLACES_BASE_URL` (origin `https://places.googleapis.com`) and `AUDIT_SITE_BASE_URL` (origins `[]`, like `A2P_SITE_BASE_URL`); add `https://pagespeedonline.googleapis.com` to `GOOGLE_BASE_URL`; reuse `ANTHROPIC_BASE_URL`. Production refusal comes free (`TEST_OVERRIDE_IN_PRODUCTION`). Keep one JSON fixture set for the demo seed only |
| G7 | The agency's own account is "pack `ai-agency`" | PL6 (`20261010215531_plans_own_accounts.sql:4-7`) says the ai-agency pack can be sold to marketing agencies and no longer makes a client an own account. The flag is `private.client_setup(id)->>'internal'` (newest body `20261017031624_inbox_core.sql:44`), set by `client_internal_set` | BA001 = pack `ai-agency` **and** own account. See question Q4 |
| G8 | — | Client trash (EN100, `20261012170749_client_trash.sql:1-30`): every service-role claim skips a client in Deleted, and `accessible_client_ids` and `admin_client_ids` already leave such clients out | `business_audit_claim` and the retention listing skip `clients.deleted_at is not null` |
| G9 | `parse5@8.0.1` | Still the latest version, published 2026-04-19, MIT, one dependency (`entities`) [R 2026-10-22, npm registry] | Keep it |

---

## 1. The 16 tasks

### Task 1: industry audit blocks, the med-spa overlay and the healthcare guard

**What it uses, and whether it exists now:**
- `roiSchema`: exists, `src/lib/packs/schema.ts:108`.
- `packSchema` and `overlaySchema`: exist, `schema.ts:263` and `:302`, with `lists` at `:244`.
- `uniqueKeys`: exists, `schema.ts:11`. `httpsLink` was not checked.
- `mergePack`: exists. `roi` is merged at `src/lib/packs/merge.ts:25` and `:44`.
- `claimProblems` and `TOOL_WORDS`: exist, `src/lib/funding/claims.ts:90` and `:9`.
- `computeEstimate` and `resolveInputs`: exist, `src/lib/proposals/figures.ts:80` and `:36`.
- The pack hipaa test already exists as `private.pack_hipaa(client_id)` (`20261018184723_call_transcripts_switch.sql:11`). It reads the stored pack, so the BEFORE trigger still needs its own `exists` on `new.pack_key`.
- `HELD_PACKS`: `schema.ts:328`. The New client form and its action already refuse a held pack (`src/lib/actions/clients.ts:23`, `src/app/(app)/clients/new/page.tsx:25`).

**What is stale, and the corrected value:**
- **Versions.** The plan keeps `version: 1`. Instead, `packs/overlays/med-spa.json` is new at v1, and every edited overlay goes one past feat's version (G4).
- **Where the audit content lives** (recommended change, for the controller to rule).
  - The recommendation is to put the `audit` blocks in **`src/lib/business-audit/industries.ts`** (a zod-checked TS record keyed by pack key) instead of `packSchema`, `overlaySchema` and `merge.ts`.
  - Why:
    - audit content describes prospects, not client accounts, so it gains nothing from pack versioning;
    - it avoids bumping hvac, plumbing, roofing and law-firm;
    - it avoids `seed:packs` on staging for those four packs;
    - it removes the collision with R5a, which edits the same `lists` object and bumps every pack for `services`.
  - The unit test still checks each block against that pack's ROI estimate keys, loaded with `loadAllPacks`.
  - If the controller keeps the plan's way, `schema.ts:244-302` and `merge.ts:25-44` must change. That is a high clash with R5a.
- **The med-spa pack also goes in `HELD_PACKS`**, one line. Without it the New client form offers med-spa and then fails with BA006. Keep the DB trigger as well: `clients_insert` (`20261009064258_client_assignments.sql:181`) lets an owner insert a client through the API.
- **ai-agency `industry` options** (`packs/overlays/ai-agency.json:64`): add "Med spa" and bump the version. This is still needed, because `prefillDraft` matches the pack by name (`src/lib/proposals/draft.ts:150`).

**Can it be dropped or merged?** No.

### Task 2: audit tables, RLS and the evidence bucket

**What it uses, and whether it exists now:**
- `private.accessible_client_ids()`: exists. Newest body `20261009064258_client_assignments.sql:61`, rooted in `private.client_ids_of` (`20261012170749_client_trash.sql:61`, which skips Deleted). It requires `aal2`.
- `private.admin_client_ids()`: exists, newest `client_trash.sql:77`.
- `private.admin_agency_ids()`: exists, `client_assignments.sql:77`.
- `private.set_updated_at()`: exists, `20261007210134_core_schema.sql:8`.
- `companies.domain` and the composite keys: exist (`src/lib/database.types.ts:748`).

**What is stale, and the corrected value:**
- **Storage.**
  - The plan writes the codebase's first `storage.objects` policies.
  - The established pattern has **no storage policy**: the service role signs upload and download URLs after an RLS check (`vault` bucket, `20261009144235_vault.sql:20-23`; `signedUpload`, `src/lib/vault/server.ts:61-66`; the browser's `uploadToSignedUrl`, `src/lib/signing/upload.ts:28`).
  - Recommended: the same pattern for `audit-evidence`. Keep the bucket row (5 MB, png/jpeg/webp) and drop the three policies and their "Verify first" step.
  - The cost is one reviewed allow-list line for `src/lib/actions/business-audits.ts`, in Task 10.
- `cost_micros` becomes `cost_microcents` (G5).

**Can it be dropped or merged?** No.

### Task 3: functions for people and the opt-out list

**What it uses, and whether it exists now:**
- `private.require_client_access` and `private.require_client_admin`: exist, `client_assignments.sql:106` and `:117`.
- `private.is_agency_admin`: exists, `:83`.
- `private.audit(agency, client, action, type, id, before, after, actor)`: exists with the same signature, `20261009070917_audit_log.sql:74`.
- `tasks`: exists, with `due_at`, `assignee_user_id`, `opportunity_id` and `engine_key` (`database.types.ts:2960`).
- `activities` with type `'system'`: exists (the proposal functions use it, `20261009030206_proposal_functions.sql:60`; the timeline renders it, `src/components/contact-sections.tsx:248`).
- `clients.timezone`: exists, used for the after-hours task.
- `CODE_MESSAGES`, `dbFailure` and `begin`: exist, `src/lib/actions/common.ts:35`, `:181` and `:214`. No `BA0xx` code is in use.

**What is stale, and the corrected value:**
- **BA001** uses the G7 rule.
- **New audit-log actions need words.**
  - `business_audit.deleted`, `audit_optout.added` and `audit_optout.removed` go into `AUDIT_LABELS` (`src/lib/audit/labels.ts:28`) and `tests/unit/audit/labels.test.ts`.
  - Otherwise they read "Another change"; C174 added labels the same way.

**Can it be dropped or merged?** No.

### Task 4: the reader

**What it uses, and whether it exists now:**
- `isBlockedAddress`: exists, `src/lib/automation/net.ts:31`.
- The checked lookup: exists, but as the inner `guard` (`net.ts:101-111`) inside `createSafeRequest` (`:63`).
- **There is already a guarded GET**: `createSafeGet` and `safeGet` (`net.ts:164-171`). It allows https on port 443 only, reads 64 KB, follows no redirect and returns `location`. The A2P review uses it (`src/lib/connectors/twilio/a2p.ts:42-46`).

**What is stale, and the corrected value:**
- **The pinned lookup.** The plan exports `checkedLookup` and writes a second request loop. Instead, extend `createSafeRequest`'s options with:
  - `allowHttp` (http on port 80);
  - `maxBytes` (it already exists);
  - a `headers` return (content-type, HSTS);
  - a certificate-error code.

  `reader.ts` then calls one guarded GET. The existing `net.test.ts` cases stay green, and new ones cover http and headers. The diff is smaller and there is one door to the network.
- **robots.txt redirects.** RFC 9309 says to follow at least 5 redirects for robots.txt [R 2026-10-22]. Keep `READER_MAX_REDIRECTS = 3` for pages and add `ROBOTS_MAX_REDIRECTS = 5`.
- **Cache robots.txt for at most 24 hours** (RFC 9309) [R]. Per audit, this holds already.

**Can it be dropped or merged?** No. Only the `net.ts` part shrinks.

### Task 5: fingerprints, signals and site rules

**What it uses, and whether it exists now:**
- `CATALOG`: exists, `src/lib/proposals/catalog.ts:48`. Its 62 tools were last changed 2026-10-08, and there is still no med-spa booking tool.
- `normalise`: exists, `src/lib/proposals/modules.ts:88`, with `fold` at `:87`.
- `FINDINGS` comes from Task 1.

**What is stale, and the corrected value:**
- **`TOOL_WORDS` names "GoHighLevel", "HighLevel" and "CRM"** (`claims.ts:9-10`), and the catalog prices "HighLevel (GoHighLevel)".
  - The test "every finding sentence passes the claims check" must keep tool names out of the sentence and in the `tool_seen` value only. SPEC Decision 3 names the prospect's own tools.
  - The same applies to Task 12's `auditFactsCheck`: run `claimProblems` on the sentences, never on `save[].tool`.
  - Need sentences must avoid the word "CRM".

**Can it be dropped or merged?** No.

### Task 6: the speed service

**What it uses, and whether it exists now:** nothing from the codebase beyond Task 5's types.

**What is stale, and the corrected value:**
- **Endpoint.** The reference gives `GET https://pagespeedonline.googleapis.com/pagespeedonline/v5/runPagespeed`. The get-started page uses `www.googleapis.com/pagespeedonline/v5/runPagespeed`. Both are official [R 2026-10-22].
  - Use the reference host and add its origin to `GOOGLE_BASE_URL` (G6).
  - Category enums are `ACCESSIBILITY`, `BEST_PRACTICES`, `PERFORMANCE` and `SEO`, and strategy is `MOBILE` [R]. Repeating `category` is not documented (still [S]).
- **Timeout.** PSI runs a real browser and often takes 20–60 s (still [S]). Use a 60 s timeout, and run speed in the worker route only (Task 7), never in the after-start kick.

**Can it be dropped or merged?** No.

### Task 7: the worker

**What it uses, and whether it exists now:**
- `bearerMatches` and `failureCode`: exist, `src/lib/sync/worker.ts:54` and `:74`.
- `scopedDb`: exists, `src/lib/sync/scoped-db.ts:20`.
- `createAdminSupabase`: exists, `src/lib/supabase/admin.ts:7`.
- The kick pattern: exists as `kickEngine` (`src/lib/automation/kick.ts:12`).
- The cron-to-route pattern: the newest model is `private.call_engine_tick()` (`20261011050745_engine_cron.sql:457-479`), which reads Vault `engine_url` and `worker_secret`.
- The route model is `src/app/api/engine/route.ts` (`maxDuration = 60`, POST only, 405 on GET).

**What is stale, and the corrected value:**
- **`src/proxy.ts` needs no change.**
  - The matcher already leaves out every `api/` path except `api/shell` and the OAuth callbacks (`src/proxy.ts:65`).
  - Only `tests/unit/proxy-matcher.test.ts` gains `/api/audit-worker`, next to `/api/engine` at `:82`.
- **Allow-list.**
  - Add `src/app/api/audit-worker/route.ts` and `src/lib/business-audit/server.ts` to `ALLOWED` in `tests/unit/admin-client-guard.test.ts`, each with a comment line (the file's own pattern).
  - Also add an `AUDIT_WORKER_DIRECT_CALLS` pin list for the cross-client calls (`business_audit_claim` and the retention listing), like `ENGINE_DIRECT_CALLS` (`:218`) and `VAULT_RUN_DIRECT_CALLS` (`:332`).
- **The claim skips** clients in Deleted (G8) and demo agencies (`agencies.is_demo`, `database.types.ts:78`).
- **Duration.**
  - Vercel Hobby and Pro with Fluid compute default to 300 s; the maximum is 300 s on Hobby and 800 s on Pro [R 2026-10-22, vercel.com/docs/functions/configuring-functions/duration].
  - Set `maxDuration = 120` [A] and `budgetMs = 90_000`, with pg_net `timeout_milliseconds := 120000`.
  - Claim at most one slow check (speed or answers) per tick, plus the site checks.
  - The after-start kick runs only the site checks, with a 20 s budget.
- **Health.**
  - Every active pg_cron job is watched by itself, failed or late (`private.health_check`, newest `20261019225124_health_check_new_job_grace.sql:15`).
  - A route that answers 401 or 500 does not fail the job.
  - Add an `audit_behind` problem, mirroring `engine_behind` (`:93-104`): queued audit checks more than 10 minutes old [A], only when Vault `audit_worker_url` exists. Re-create `private.health_check` from its newest body.
- **Docs.** `docs/go-live.md` needs:
  - §3, the Vault secret `audit_worker_url`;
  - §6 and §11(a), `AUDIT_GOOGLE_API_KEY` and `AUDIT_BOT_INFO_URL`;
  - **§11(b), the cron list gains `audit-worker`.**
- The ruling goes in the LEDGER (G3).

**Can it be dropped or merged?** No. It loses the proxy edit and gains Health.

### Task 8: audit screens and the opt-out page

**What it uses, and whether it exists now:**
- `hydrated`: exists, `tests/e2e/helpers.ts:65`.
- The shared `axe(page)`: exists, `tests/e2e/helpers.ts:26`. C176 asks new specs to use it.
- `createMember`: exists, `tests/e2e/users.ts:371`. `createMemberInDemoAgency` is at `:460`.

**What is stale, and the corrected value:**
- **Navigation.**
  - The menu is no longer built in `app-sidebar.tsx` and `shell.ts`. It is `src/lib/nav.ts`, built in Task 96:
    - `clientMenu(clientId, { funding })` at `:26`;
    - `agencyMenu({ offer, owner })` at `:89`, whose "Records and compliance" group holds "Audit log" at `:116`.
  - Its readers are `src/components/app-sidebar.tsx:105` and `src/lib/palette.ts:54`, and its test is `tests/unit/nav.test.ts:43`.
  - Changes:
    - "Audits" needs a new flag on `clientMenu` (own ai-agency account);
    - "Site opt-outs" goes under "Records and compliance" for owners and admins.
- **Billing on page views (cost bug).**
  - The plan refreshes the audit page every 10 s while checks run, and Task 9 renders the live Google panel on every render. **That bills Place Details and Text Search Enterprise on each refresh.**
  - Fix: the refresh reloads only the check list. The live panel loads on an explicit "Show Google data" button, counted and rate-limited, and on the print page.

**Can it be dropped or merged?** No.

### Task 9: Google live data, the usage meter and the place step

**What it uses, and whether it exists now:**
- `AUDIT_GOOGLE_API_KEY`: on Vercel (Renan, never read).
- `perMinute`: exists, `src/lib/rate-limit.ts:5`.
- Google mocks exist (`tests/integration/mocks/google.ts`, `gbp.ts`), but none serves Places.

**What is stale, and the corrected value:**
- **Facts, checked against the official pages** [R 2026-10-22]:
  - Text Search is `POST https://places.googleapis.com/v1/places:searchText`, with headers `X-Goog-Api-Key` and `X-Goog-FieldMask`.
  - **`pageSize` (1–20) replaces the deprecated `maxResultCount`.**
  - `photos` bills Place Details at Essentials (IDs Only), so it is safe in the Enterprise details mask. In Text Search it is Pro.
  - The plan's masks bill as written: candidates on Text Search Pro, details on Place Details Enterprise, competitors on Text Search Enterprise.
- **Attribution.** "When displaying Places API data without a Google Map, you must include the Google logo". The text "Google Maps" is allowed only when the interface has no room for the logo [R 2026-10-22, places policies].
  - Fix the plan: show the logo by default and the text on narrow layouts.
  - Credit the author whenever reviews or photos are shown. The audit shows neither, so this only needs to be kept true.
- **Mock.** Add `tests/integration/mocks/places.ts` with marker values, behind `PLACES_BASE_URL`.
- **Rate limit.** `findBusinessPlaces` and "Show Google data" each get a per-member `perMinute` limit [A: 10 a minute].
- Demo agencies make no call.

**Can it be dropped or merged?** No.

### Task 10: person checks

**What it uses, and whether it exists now:**
- The Task 3 functions.
- The signed-upload pattern: exists (see Task 2).

**What is stale, and the corrected value:**
- **The import test's provider list.**
  - The texting and calling code now lives in `src/lib/connectors/**`, `src/lib/calls/**`, `src/lib/conversations/**`, `src/lib/automation/providers.ts`, `src/lib/actions/{messages,calls,conversations}.ts` and `@twilio/voice-sdk`.
  - The test must refuse an import of any of them.
- **The app now has its own Call button and dialer** (R4b-1 and R4b-4).
  - App calls follow the number's `record_calls` setting, with a spoken notice (`src/app/api/hooks/twilio/voice/out/route.ts:106-109`).
  - They also create or find a contact in the agency's own account.
  - The test-call form must say "Call from an ordinary phone, not the app's Call button". See Q6.
- **Evidence upload.** Use `beginEvidenceUpload`, which returns the path and token, instead of `evidenceUploadPath`. It adds the `ALLOWED` line for `src/lib/actions/business-audits.ts` (Task 2).

**Can it be dropped or merged?** No.

### Task 11: the assistant-answer check

**What it uses, and whether it exists now:**
- **`AI_MODELS`:** exists, `src/lib/ai/step.ts:27-35`. Haiku 5.5 handles classify, call, reply and autopilot; Sonnet 5.5 handles draft and summarize; Opus 5.5 handles `opus`.
- **`aiCostMicrocents` and the prices:** exist, `src/lib/ai/prices.ts:5-19`. Prices were verified 2026-10-14 and again today [R].
- **`aiConfigured`:** exists, `step.ts:165`.
- **`testBase("ANTHROPIC_BASE_URL")`:** exists, `step.ts:176`.
- **A dollar cap per client:** exists.
  - `ai_step_facts` (`20261015010906_ai_plan_tier.sql:37`) returns `used_microcents` and `cap_cents`.
  - The cap is `messaging_settings.ai_monthly_cap_cents`, $20 by default (`20261014232947_ai_usage.sql:29`).
  - `aiBlocked` returns `AI_CAP_REACHED` (`step.ts:80-89`).
  - `ai_usage_add(client, model, cost)` records the cost (`ai_usage.sql:36`, service role).
- **The Anthropic mock:** exists, `tests/integration/mocks/anthropic.ts`.
- `runAiStep` itself does **not** fit: it has fixed kinds, a whitelist of input keys and no tools.

**What is stale, and the corrected value:**
- "2b's setting" becomes a constant `ANSWER_MODEL` from `AI_MODELS` (see Q1).
- **Tool.**
  - `web_search_20260209` and later default to dynamic filtering through code execution (`allowed_callers: ["code_execution_20260120"]`).
  - Use **`web_search_20250305`** (basic, direct), or `web_search_20260318` with `allowed_callers: ["direct"]`. The SDK has all three types.
  - Keep `max_uses: 2`. `user_location` takes `{type: "approximate", city, region, country: "US", timezone}` [R 2026-10-22].
- **Cost.**
  - Read `usage.server_tool_use.web_search_requests` and price it at $10 per 1,000 [R].
  - Add a `WEB_SEARCH_MICROCENTS = 1_000_000` constant (1 cent) to `prices.ts`.
  - Write the total through `ai_usage_add` on the own account, so it counts against that client's monthly cap.
  - Gate on the cap only, not on `addon`. An own account without an AI tier has `addon = false` (`ai_plan_tier.sql:41`), and that rule is about selling AI to clients.
- **Citations.** "When displaying API outputs directly to end users, citations must be included to the original source" [R]. The plan already keeps answers on the internal page with their cited pages.

**Can it be dropped or merged?** No. The "per-agency AI cap?" question is answered: one exists per client.

### Task 12: the report builder and `auditFactsCheck`

**What it uses, and whether it exists now:**
- `isProposalSource`, `priceLabel` and `BASIS_WORDS`: exist, `catalog.ts:54`, `:61` and `:67`.
- `MODULES`, `isLive` and `moduleStatusText`: exist, `modules.ts:72`, `:98` and `:100`.
- `computeEstimate`, `resolveInputs` and `estimateShown`: exist, `figures.ts:80`, `:36` and `:137`.
- `Labelled` and `SourceRef`: exist, `figures.ts:15` and `:18`.
- `labelWord`: exists, `figures.ts:21`.
- `RoiPack`: exists, `draft.ts:10`.

**What is stale, and the corrected value:**
- **`usd` and `showValue` moved** to `src/lib/proposals/figure.ts:14` and `:16`. `figures.ts:25` re-exports them.
- `Kind` is at `figures.ts:13`.
- **The proposal's `KINDS` set** (`src/lib/proposals/build.ts:398`) gains `"observed"` only if `found` ever carries labelled numbers. The plan's `found` carries sentences only, so leave it alone.
- **The module registry is stale.** `automations`, `inbox`, `billing`, `campaigns` and others still read "planned" (`modules.ts:31-45`), although the engine, Conversations and payments have shipped.
  - So no tool replaced by them is ever "counted", in the audit or in proposals. See Q3.
  - Tests must use a registry fixture, never `MODULES`, because `calendar` flips when R5a ships.
- The claims check skips tool names (see Task 5).

**Can it be dropped or merged?** No.

### Task 13: the report page, print, review and freeze, and the deal section

**What it uses, and whether it exists now:**
- The print approach: exists as `PROPOSAL_PRINT_CSS`, a constant for one page with `@page { size: letter; margin: 0 }` (`src/components/proposal-view.tsx:156`), and `window.print()` (`src/components/proposal-actions.tsx:28`).
- **`src/app/(print)/layout.tsx` does not exist.** F Task 32 never shipped.

**What is stale, and the corrected value:**
- **The `(print)` group.** Create `src/app/(print)/layout.tsx` (no app shell, light theme). Its page reads through RLS and calls `notFound()`; the proxy still gates the session, because `/clients/...` is matched.
- **Print rules** go in a page constant, like `PROPOSAL_PRINT_CSS`, **not in `globals.css`**.
- **The deal page moved** to `src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/(deal)/page.tsx`.
  - Put the audit section next to `<ProposalSection` (`:429`).
  - `<ContactAppointments` (`:561`) is R5a's spot.

**Can it be dropped or merged?** No.

### Task 14: the proposal feed

**What it uses, and whether it exists now:**
- `draftSchema`: exists as a `strictObject` (`draft.ts:91`). `missed_call_test` is still in the draft (`:39`).
- `prefillDraft`: exists, `:148`.
- `buildProposal`: exists, `build.ts:158`.
- `factsCheck`: exists, `:405`.
- `SECTION_TITLES`: exists, `:36`.
- `CITABLE_KINDS`: exists, `:401`.
- `TEST_KIND`: exists, `:57`.

**What is stale, and the corrected value:**
- **`buildProposal`'s input is now** `{ number, draft, pack, offer, agencyName, catalog, modules, today, payUrl, payLinkId }`. Add `audit` to it.
- **The prospect sees proposals at `src/app/(public)/p/[token]/page.tsx`**, through `ProposalView`. `found` lives in the frozen snapshot, so that page needs no audit read. Only `proposal-view.tsx` renders it.
- **`src/lib/actions/proposals.ts` is on the service-role allow-list** for proposal links. Load the audit with the **member's RLS client** before any admin call, and pin that order in a test, as `admin-client-guard.test.ts` does for the other actions.

**Can it be dropped or merged?** No.

### Task 15: the 2e finding contract, the retention pass and the cost panel

**What it uses, and whether it exists now:**
- **The storage removal path exists, for the vault only.**
  - `private.vault_removals` (`20261017182834_vault_removals.sql:16`): its path check and its bucket are both the vault's.
  - The delete trigger `clients_list_files` (`:61`) lists a deleted client's vault objects.
  - The orphan pass `private.vault_list_orphans()` (`20261017200203_vault_orphans.sql:11`) reads `storage.objects` as postgres, which needs `rolbypassrls` (go-live §3).
  - The database cannot delete an object (`storage.protect_delete`), so the app removes listed objects through the Storage API (`src/lib/vault/dispose.ts`).

**What is stale, and the corrected value:**
- **Removals.**
  - The plan's `business_audit_expired_evidence` reads object paths directly.
  - Follow the vault pattern instead: a `private.audit_evidence_removals` list, filled by:
    - the 13-month expiry;
    - a `clients` after-delete trigger, because the purge cascades rows but leaves objects;
    - an orphan pass for `audit-evidence/<client>/<audit>/…`.
  - The worker's daily pass removes listed objects and drops them through `scopedDb`.
  - Leave the vault code untouched.
- **Cost panel.** Use the [R] free amounts and prices from section 2.

**Can it be dropped or merged?** No.

### Task 16: the demo prospect and the final gate

**What it uses, and whether it exists now:**
- `scripts/demo-data.ts` (1,691 lines; the demo's own account is marked `plan: "own"` at `:997`).
- `scripts/seed-demo.ts`, `tests/unit/scripts/demo-data.test.ts` and `docs/demo.md`: exist.

**What is stale, and the corrected value:**
- The demo seed writes the reviewed audit from the JSON fixture directly (G6), with no services.
- **Lane 2 never stages** `supabase/config.toml` or `tests/unit/scripts/demo-safety.test.ts` (skip-worktree). If the demo-safety test must change, the controller does it on feat.

**Can it be dropped or merged?** No.

**Count after the refresh: 16 tasks.** None drops, because the code does not already do any of them. Parts of tasks shrink:
- T4: one guarded GET instead of a second loop.
- T7: no proxy edit.
- T11: no 2b dependency, and the cap exists.
- T2: no storage policies, if the signed-URL pattern is taken.

If Renan says yes to Q3, add an optional **Task 0** (flip the module statuses that have shipped, with their evidence).

---

## 2. Verify first: facts about outside services

| # | Fact the build depends on (task) | Status |
|---|---|---|
| V1 | Places SKUs and free monthly caps (T9, T15):<br>• Text Search Pro: 5,000 free, then $32 per 1,000<br>• Text Search Enterprise: 1,000 free, then $35<br>• Place Details Enterprise: 1,000 free, then $20<br>• Place Details Pro: 5,000 free, $17<br>• Place Details Essentials: 10,000 free, $5<br>• Text Search Essentials (IDs Only): unlimited and free | **[R 2026-10-22]** maps billing-and-pricing (page updated 2026-10-21) |
| V2 | Field tiers (T9):<br>• `rating`, `userRatingCount`, `regularOpeningHours`, `websiteUri` and `nationalPhoneNumber` are Enterprise<br>• `businessStatus`, `googleMapsUri`, `primaryType` and `displayName` are Pro<br>• `photos` is Details Essentials (IDs Only) and Text Search Pro<br>• `reviews` and `editorialSummary` are Enterprise + Atmosphere | **[R 2026-10-22]** data-fields |
| V3 | At most 5 reviews, sorted by relevance; the Review object has no owner-reply field; the `businessStatus` enum (T9, T10) | **[R 2026-10-22]** places REST reference |
| V4 | Text Search endpoint, `X-Goog-FieldMask`, `X-Goog-Api-Key`, and `pageSize` 1–20 replacing the deprecated `maxResultCount` (T9) | **[R 2026-10-22]** text-search |
| V5 | Caching (T9, T13):<br>• the place ID may be stored indefinitely<br>• no other Places content may be "pre-fetched, cached, or stored"<br>• the Service Specific Terms name `place_id` as cacheable | **[R 2026-10-22]** places policies (updated 2026-10-21); Service Specific Terms, last modified 2026-10-15 |
| V6 | Attribution: the Google logo by default, the text "Google Maps" only when there is no room, and authors credited whenever reviews or photos are shown (T9, T13) | **[R 2026-10-22]** places policies |
| V7 | Whether a PDF the prospect keeps may show live Places data (T13; Appendix A item 1) | still [S]: a legal reading, in the lawyer packet (EN238) |
| V8 | PSI endpoint, parameters `url`, `category`, `strategy` and `locale`; category enums ACCESSIBILITY, BEST_PRACTICES, PERFORMANCE and SEO; response fields `loadingExperience`, `originLoadingExperience` and `lighthouseResult` (T6) | **[R 2026-10-22]** runpagespeed reference (updated 2024-09-03) and get-started (2025-08-28) |
| V9 | Repeating `category=` in one request (T6) | still [S]: not documented; the first live call shows it |
| V10 | Response paths (T6):<br>• `lighthouseResult.categories.*.score`<br>• `audits['final-screenshot'].details.data`<br>• `audits.viewport`<br>• `audits['network-requests'].details.items[].url`<br>• `audits['is-on-https']`<br>• `loadingExperience.metrics` keys for LCP, INP and CLS | still [S]: a keyless call today answered **429, quota 0 a day** (see V11), so the shape was not seen. Save `psi-real.json` from the first run with Renan's key |
| V11 | Is a key needed? The page says "can be used with or without an API key" | **[R 2026-10-22], by observation:** the keyless call answered 429 RESOURCE_EXHAUSTED, `quota_limit_value: '0'` per day. **In practice a key is required**, and tests can only use mocks |
| V12 | PSI daily and per-minute quota (T7, T15) | still [S]: third-party pages say 25,000 a day and 400 per 100 s, and no official page states it. Renan reads it on the Cloud Quotas page (Q2) |
| V13 | Lighthouse performance bands: 0–49 poor, 50–89 needs improvement, 90–100 good; scores vary from run to run (T6) | **[R 2026-10-22]** performance-scoring |
| V14 | Core Web Vitals at the 75th percentile: LCP good ≤ 2,500 ms, poor > 4,000 ms; INP good ≤ 200 ms, poor > 500 ms; CLS good ≤ 0.1, poor > 0.25 (T6) | **[R 2026-10-22]** web.dev (updated 2025-05-07) |
| V15 | The Lighthouse accessibility score is a weighted average of binary audits, weighted by axe user impact (T6, T12 wording) | **[R 2026-10-22]** (updated 2025-10-22) |
| V16 | Anthropic web search (T11):<br>• versions 20250305, 20260209 (dynamic filtering) and 20260318<br>• `max_uses`, `user_location` and `allowed_callers`<br>• `usage.server_tool_use.web_search_requests`<br>• $10 per 1,000 searches, with results counted as input tokens<br>• citations required when outputs are shown | **[R 2026-10-22]** web-search-tool and pricing |
| V17 | Token prices: Haiku 5.5 $0.10 in / $0.50 out (up to 100k tokens); Sonnet 5.5 $2 / $10; Opus 5.5 $4 / $20 (T11) | **[R 2026-10-22]** pricing (matches `prices.ts`) |
| V18 | **Whether Claude Haiku 5.5 supports web search, and with which tool version** (T11) | still [S]: the docs point to the Models API's `capabilities.server_tools.web_search.supported`. Read it once with the key (from a terminal Renan types in) or through the mock-free integration run |
| V19 | Custom Search JSON API: "closed to new customers", and existing customers must move off it by 2027-01-01 (SPEC §5.2, wording only) | **[R 2026-10-22]** (updated 2026-02-18) |
| V20 | Google's spam policy: "scraping results for rank-checking purposes" is machine-generated traffic (SPEC §5.2) | **[R 2026-10-22]** (updated 2026-08-28) |
| V21 | RFC 9309 (T4):<br>• parse at least 500 KiB<br>• a 4xx answer means the crawler may access everything<br>• a 5xx answer or no answer means a complete disallow<br>• the longest match wins, and allow wins a tie<br>• case-insensitive user-agent matching that falls back to `*`<br>• follow at least 5 redirects for robots.txt<br>• cache for at most 24 h<br>• "not a form of access authorization" | **[R 2026-10-22]** rfc-editor.org |
| V22 | Ads Transparency Center: API access to non-EEA ads only for regulators and self-regulatory bodies (T10, wording) | **[R 2026-10-22]** support.google.com 13733850 |
| V23 | Meta Ad Library API covers political and issue ads, plus UK and EU delivery only (T10, wording; no code depends on it) | still [S]: facebook.com answered 403 |
| V24 | Business Profile API replies need the owner's OAuth; Facebook Page Public Content Access; Instagram Business Discovery; YouTube quota (SPEC §5.6, §5.9, wording only) | still [S], and no code depends on them. Drop them from the build's gate |
| V25 | Vercel function duration: with Fluid compute the default is 300 s; the maximum is 300 s on Hobby and 800 s on Pro (T7) | **[R 2026-10-22]** (page updated 2026-08-24) |
| V26 | `parse5` 8.0.1, MIT (T4) | **[R 2026-10-22]** npm registry |
| V27 | Supabase `storage.foldername` and bucket columns (T2) | **No longer needed** if the signed-URL pattern is taken. Otherwise still [S] |
| — | Wappalyzer and BuiltWith prices, Safe Browsing and SSL Labs terms | Not used, so nothing depends on them. Left out |

---

## 3. Corrected order and lane plan

**Lane.**
- **Folder and stack:** `Worktrees\lane2`, Supabase on 563xx, the app on 3200.
- **Branch:** a fresh branch per batch, cut from **origin feat after Release 7's contents land** (R4c-2 and C174; the lane 1 merge is running now).
- **Full suites:** one at a time across lanes, under `e2e.lock`.
- **Migrations:** lane-2 migrations keep their names and are re-stamped on the pick when they are older than feat's newest (EN170/EN183). Feat's newest today is `20261022173009_call_refused_global.sql`.
- **Packs:** bump one past feat's version at the pick.
- **Generated types:** regenerate `database.types.ts` after every pick; never hand-merge it.

**Order:** the PLAN's dependency order is kept, cut into 4 batches. Each batch is reviewed, gated and picked onto feat before the next starts, so lane 1 rebases onto small steps.

| Batch | Tasks | Why this order |
|---|---|---|
| A | T1, T4, T6, T5 | Pure logic plus one tiny migration. It lands before R5a touches packs and before any shared guard file moves |
| B (A1 gate) | T2, T3, T7, T8 | Tables, functions, the worker and screens. Try to land T8's `nav.ts` edit before R5a adds "Calendar" |
| C (A2 gate) | T9, T10, T11, T12, T13 | Google, person checks, answers, the report. T13 waits for R5a's deal-page edit if that is in flight; rebase onto it |
| D (final gate) | T14, T15, T16 | Proposal feed, retention, demo. T16 last, because R5a also edits the demo seed |

**Files each task touches, and where it clashes.** Clash levels: **H** means the same lines or function are edited, so expect a conflict. **M** means the same file in other places, so a textual merge is likely. **L** means only an adjacent append.

| Task | Creates | Modifies | Clash with calendars (R5a/R5b) | Clash with Conversations |
|---|---|---|---|---|
| T1 | `packs/overlays/med-spa.json`; `src/lib/business-audit/{checks,industries}.ts`; migration `*_healthcare_pack_guard.sql`; `supabase/tests/healthcare_pack_guard.test.sql`; `tests/unit/business-audit/{checks,industries}.test.ts` | `packs/overlays/ai-agency.json` (Med spa, version); `src/lib/packs/schema.ts` (`HELD_PACKS` only); `src/lib/actions/common.ts`; `tests/unit/packs/content.test.ts`; `database.types.ts` | **M**: R5a gives every pack `services` and bumps ai-agency's version; on the plan's way (`audit` in `schema.ts`/`merge.ts`) this becomes **H**. **L**: `CODE_MESSAGES` | none |
| T2 | `*_business_audit_tables.sql`; `supabase/tests/business_audits.test.sql` | `supabase/tests/{rls,schema,access}.test.sql`; `database.types.ts` | **H (mechanical)**: R5a adds calendars, services and availability tables to the same guard `case` lines | none |
| T3 | `*_business_audit_functions.sql`; its test; `src/lib/actions/business-audits.ts`; `tests/unit/actions/business-audits.test.ts` | `common.ts`; `src/lib/audit/labels.ts`; `tests/unit/audit/labels.test.ts` | **L/M**: labels if R5a audits calendar settings | none |
| T4 | `src/lib/business-audit/{thresholds,robots,parse,pick,reader}.ts`; tests; `tests/fixtures/business-audit/pages/*` | `src/lib/automation/net.ts`; `tests/unit/automation/net.test.ts`; `package.json`; `package-lock.json` | **L**: lockfile | none (C174 did not touch `net.ts`) |
| T5 | `{fingerprints,signals,site-rules}.ts`; tests | fixture pages | none | none |
| T6 | `speed.ts`; tests; `psi-*.json` | — | none | none |
| T7 | `*_business_audit_worker.sql` (claim, save, `call_audit_worker`, cron, `health_check` with `audit_behind`); its test; `src/app/api/audit-worker/route.ts`; `src/lib/business-audit/{server,services}.ts`; `tests/integration/audit-worker.test.ts`; `tests/integration/mocks/{pagespeed,site}.ts` | `src/lib/connectors/test-override.ts`; `tests/unit/{proxy-matcher,admin-client-guard}.test.ts`; `playwright.config.ts`; `tests/e2e/app-url.ts`; `docs/go-live.md`; `.env.example`; `src/lib/actions/business-audits.ts` | **M**: R5b adds `/b/` to the allow-list, the proxy and its test. **M**: `private.health_check`, if R5 adds a problem. **M**: `go-live.md` and the Playwright env | **L**: `test-override.ts` |
| T8 | `src/lib/business-audit/load.ts`; `src/components/business-audit/*`; `src/app/(app)/clients/[clientId]/business-audits/**`; `src/app/(app)/agency/site-optouts/page.tsx`; `tests/e2e/business-audits.spec.ts`; `load.test.ts` | **`src/lib/nav.ts`** (`clientMenu` flag, `agencyMenu` item); `src/components/app-sidebar.tsx`; `src/lib/palette.ts`; `tests/unit/nav.test.ts` | **H**: R5a adds "Calendar" to `clientMenu` (Customers) and "Calendars" to `SETTINGS_GROUPS`, both in `nav.ts` | **L**: Conversations is a `clientMenu` item (`:60`) |
| T9 | `*_business_audit_usage.sql`; its test; `src/lib/business-audit/{google,live}.ts`; `place-picker.tsx`; `live-google-panel.tsx`; `tests/integration/mocks/places.ts`; `audit-google.test.ts`; `live.test.ts` | `rls` and `schema` guard tests; the new-audit form; the audit page; actions; `test-override.ts` | **H (mechanical)**: guard tests | none |
| T10 | `people.ts`; `test-log-form`, `observation-form` and `evidence-upload` components; `people.test.ts`; `imports.test.ts` | actions; the audit page; e2e; `admin-client-guard.test.ts` (signed upload) | **M**: allow-list | none (reads only) |
| T11 | `src/lib/business-audit/{answers,match}.ts`; `match.test.ts`; `audit-answers.test.ts` | `src/lib/ai/prices.ts` (one constant); `tests/integration/mocks/anthropic.ts`; `server.ts`; `services.ts`; the audit page | none | **M**: `prices.ts` and the Anthropic mock belong to the R4c AI work. Keep the audit code in its own files |
| T12 | `src/lib/business-audit/report.ts`; `report.test.ts` | `src/lib/proposals/figures.ts`; `tests/unit/proposals/figures.test.ts` | none (Task 0 would touch `modules.ts`) | none |
| T13 | `audit-report`, `audit-section` and `freeze-form` components; `src/app/(print)/layout.tsx`; `src/app/(print)/clients/[clientId]/business-audits/[auditId]/report/page.tsx`; `audit-report.test.ts` | **`.../opportunities/[opportunityId]/(deal)/page.tsx`**; the audit page; actions; e2e | **M/H**: R5a puts "Book" on the deal page, at the `ContactAppointments` area (`:561`) | **L**: the deal page also hosts `CallButton` |
| T14 | `src/lib/business-audit/for-proposal.ts`; its test | `src/lib/proposals/{draft,build}.ts`; `src/components/{proposal-view,proposal-editor}.tsx`; `src/lib/actions/proposals.ts`; `tests/unit/proposals/{draft,build}.test.ts`; e2e | none | none |
| T15 | `*_business_audit_contract.sql` (contract, removals list, delete trigger, orphan pass); its test; `cost-panel.tsx` | `server.ts` (daily pass); the audits list page; `audit-worker.test.ts`; e2e; `go-live.md` | **L** | none |
| T16 | — | `scripts/demo-data.ts`; `scripts/seed-demo.ts`; `tests/unit/scripts/demo-data.test.ts`; `docs/demo.md` | **M/H**: R5a seeds demo calendars and appointments in the same files | **L** |

Files every batch shares: `src/lib/database.types.ts` (regenerate) and `CODE_MESSAGES` (append in code order).

---

## 4. Risks and decisions for Renan

**Cost per audit at list prices**, from the [R] prices in section 2:
- **Google:** finding the place is 1 Text Search Pro call; then about 2 views each of Place Details Enterprise and Text Search Enterprise [A]. That comes to **$0.14 after the free amounts and $0 inside them** (1,000 free Enterprise calls a month is about 500 audits).
- **Speed test:** $0.
- **Answer sample** (3 questions, up to 2 searches each):
  - about **$0.06 on Haiku 5.5**: searches are $0.06 of it, tokens under $0.01;
  - about **$0.14 on Sonnet 5.5**;
  - about **$0.21 on Opus 5.5**.
- **Total:** about **$0.20 a time** (Haiku, after Google's free calls) or **$0.06** inside them.
- **At the approved cap of 200 audits a month**, the worst case is about $40 (Haiku) to $70 (Opus).

**Questions:**
1. **Q1. Which AI should run the "assistant answers" sample, and may it count against the Trifecta account's monthly AI limit (today $20, shared with suggested replies and Auto-pilot there)?**
   - Recommended: Haiku 5.5, if Anthropic's web search tool works on it (V18), else Sonnet 5.5.
   - Yes, count it, and raise that account's limit to $50.
   - On Opus, the $20 limit stops the sample after about 95 audits a month.
2. **Q2. On the Google Cloud project behind `AUDIT_GOOGLE_API_KEY`:**
   - Is billing on, with a budget alert?
   - Is the key limited to Places API (New) and PageSpeed Insights only?
   - What daily quota does the Quotas page show for PageSpeed?
   - Recommended: yes, yes, and a $25 a month alert; tell us the quota number.
   - Without the key's quota, PageSpeed answers "quota 0" (V11).
3. **Q3. The proposal's module list still says Workflows, Conversations and Payments are "coming", though they are live. So neither proposals nor audits count the tools they replace. May a small task mark them live, with evidence?**
   - Recommended: yes, as Task 0 before audit Task 12.
   - Calendars flips when R5a ships.
4. **Q4. Audits should run only in Trifecta's own account. Is "Trifecta AI Agency" marked as an own account (`client_internal_set`; the PL6 go-live step) on staging? And should marketing agencies that buy the ai-agency setup get audits later as a paid feature?**
   - Recommended: mark it now. Own account only in v1, and a paid feature later.
5. **Q5. Live Google data costs money each time it is shown. Is "Show Google data" on a button (plus the printed report) acceptable, instead of on every page load?** Recommended: yes.
6. **Q6. Test calls: an ordinary phone only, never the app's Call button?**
   - Recommended: yes.
   - App calls may be recorded with a spoken notice, and they create a contact. Both break the test script.
7. **Q7. The reader's info page.** Can you publish a short "TrifectaAuditBot" page with an opt-out email on Trifecta's public site, and give us its address (`AUDIT_BOT_INFO_URL`)?
   - Recommended: yes, before the first live audit.
   - The build works without it.
8. **Q8. Lane 1 has your three hand-made prospect audit PDFs (`client-audits/`, never committed). May the build read them, without copying them anywhere, so the one-page report matches what you do by hand?** Recommended: yes.

**Risks the controller handles, no question for Renan:**
- **Clashes with R5a** in `nav.ts`, the pack versions, the guard tests, the deal page and the demo seed. They are handled by the batching in section 3.
- **The proposal action is on the service-role allow-list.** The audit must be loaded with the member's own session first (T14).
- **PSI can take up to a minute.** That is why the worker uses `maxDuration = 120` and one slow check per tick (T7).
- **`audit_behind`** is a new Health problem; without it a 401 from the route is silent (T7).
- **Storage removal** follows the vault pattern, including clients purged by the nightly job (T15).
- **The real PSI and Places response fixtures** need one live run with the key. Until then they are built from the documented shape (V10).

---

## 5. Verdict

**Ready to build**, with no blocker, once:
- the amendments above are folded into the PLAN's "Amendments" line (G1–G9 and the per-task changes);
- the controller logs the EN ruling for the service-role files and the "audit content in TS" call.

Start Batch A in lane 2 as soon as C174 and R4c-2 are on feat. Q1–Q8 have recommended defaults, so the build does not wait for them. Q2, Q4 and the Vault secret `audit_worker_url` are needed only before the first live audit on staging.
