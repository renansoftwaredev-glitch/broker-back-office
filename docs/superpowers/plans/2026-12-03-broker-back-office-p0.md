# Broker Back Office P0 (copy and setup) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn a copy of our CRM into the Broker Back Office product: stripped to the broker desk, branded per copy, with a broker fee-agreement template, a release script for many copies, and a rehearsed setup checklist.

**Architecture:** A new repo cloned from the CRM (shared git history). Removed modules lose every entry point (pages, API routes, menu items, UI, server actions, tests, cron jobs); shared library code that kept code still imports stays, so cherry-picks between the two repos stay clean. Brand and the fee agreement live in the copy's private settings row, read through security-definer functions. One app build serves every copy; each copy has its own Supabase project and Vercel project.

**Tech Stack:** Next.js (this repo's version: read `node_modules/next/dist/docs/` before writing routes or redirects), Supabase (Postgres 17 locally, pg_cron, Storage), TypeScript, vitest (unit, integration), Playwright (e2e), pgTAP (`npm run test:db`).

**Spec:** `docs/superpowers/specs/2026-12-03-broker-back-office-design.md` (sections 5 and 8 are P0).

## Global Constraints

- New repo folder: `C:\Users\Renan\Desktop\Broker Back Office`, cloned from the CRM branch `docs/broker-back-office` (origin/main `ba026cb95` plus the spec). Remote `crm` points at `https://github.com/renansoftwaredev-glitch/trifecta-crm.git`. No `origin` remote and no push until Renan creates the private GitHub repo and says yes.
- Never delete or edit an existing file in `supabase/migrations/`. New migrations only, named `20261204NNNNNN_broker_<topic>.sql`.
- Strip rule: delete the routes, menu entries, UI components, server actions and tests of a removed module. Keep any `src/lib` file that a kept file still imports. Never rename or move a kept file.
- Stay in the repo untouched: the credit-repair pack, win-back, `src/lib/outreach/` with `src/app/api/outreach-worker/`, `src/lib/business-audit/` with `src/app/api/audit-worker/` (it also refreshes receptionist knowledge), every `packs/` JSON file, `src/lib/demo/words.ts`, `src/lib/proposals/{token,figure,modules,plan-keys,offer,load,formula}.ts`, `src/lib/hq/{flags,attention}.ts`.
- Kept Agency pages: Team (`/agency/team`) and Audit log (`/agency/audit`, it is the activity log the spec's feature map counts as "have"), plus `/alerts`. This keeps one more page than spec 5.2 lists; tell Renan in the hand-off.
- Brand fallback when no brand is set: name `Funding desk`, no logo, no support contact.
- No user-visible "Trifecta", "Trifecta Credit Solutions" or "FastAppPros" anywhere in the product. Internal identifiers that are never rendered may keep the word (Task 10 lists them).
- AI keeps running on the env var key as today; each copy's Vercel project holds the broker's own Anthropic key. No change to AI caps.
- Local ports so this repo runs beside the CRM and lane 2: app on 3300; in `supabase/config.toml` every port that starts with `543` starts with `565` instead; `project_id = "broker_back_office"`.
- Reuse the existing test helpers in `tests/e2e/helpers.ts`, `tests/e2e/helpers/` and the integration helpers before writing new ones.
- Commit messages: conventional prefix, plain English body, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Commit with explicit paths, never `git add -A`.

## Review Focus

1. A copy whose fee agreement is not published: sending a document link that asks for the fee agreement must fail with "Publish your fee agreement first. Ask support to set it up." and never a 500. Test in Task 13.
2. A copy with no brand set: every screen shows "Funding desk" and nothing crashes. Test in Task 11.
3. Old links to removed features (`/p/<token>` proposal links, `/agency/offer`, `/clients/<id>/grants`, `/clients/<id>/prospecting`, `/agency/demo`) answer 404, while `/`, `/hq` and `/clients` redirect to the funding desk. Test in Task 7.
4. A release where copy 2 of 3 fails: copy 1 stays updated, copy 3 is not touched, the release branch does not move, and the exit code is 1. Test in Task 14.
5. Republishing the fee agreement while an unsigned fee-agreement request is open is refused, and records signed under the earlier version keep their text and hash. Test in Task 12.

## File structure

- `src/lib/broker/desk.ts`: where a signed-in member lands (the funding desk).
- `src/lib/brand.ts`, `src/components/brand-logo.tsx`: brand reads and the logo or name.
- `src/lib/funding/fee-agreement.ts`: the broker template and renderer (pure). `src/lib/funding/fee-agreement-server.ts`: reads the published agreement (server only).
- `scripts/publish-fee-agreement.ts`, `scripts/release-copies.ts`, `ops/copies.json`: setup and release tools.
- `supabase/migrations/20261204000100_broker_unschedule_grants.sql`, `20261204000200_broker_brand.sql`, `20261204000300_broker_fee_agreement.sql`.
- `docs/broker-setup.md`: the setup checklist and rehearsal log.

---

### Task 1: Product repo and baseline

**Files:**
- Modify: `package.json` (name `broker-back-office`; dev script serves port 3300), `supabase/config.toml` (project_id and ports per Global Constraints)

- [ ] **Step 1: Clone and set remotes**

```bash
git clone --branch docs/broker-back-office "C:/Users/Renan/Desktop/AI CRM Platform" "C:/Users/Renan/Desktop/Broker Back Office"
cd "C:/Users/Renan/Desktop/Broker Back Office"
git checkout -b main
git remote remove origin
git remote add crm https://github.com/renansoftwaredev-glitch/trifecta-crm.git
```

- [ ] **Step 2: Rename the package and move the ports** as listed in Files.
- [ ] **Step 3: Install and record the baseline**

Run: `npm ci && npm run typecheck && npm test`
Expected: PASS. Write the unit test count into the commit body.

- [ ] **Step 4: Start local Supabase and run integration tests once**

Run: `npx supabase start && npm run test:int`
Expected: PASS (same result as the CRM at `ba026cb95`). If something fails here, stop and report it: it is a CRM failure, not a P0 one.

- [ ] **Step 5: Commit** `chore: start broker back office from CRM ba026cb95`
- [ ] **Step 6: Ask Renan** to create a private GitHub repo `broker-back-office`. Only after his yes: `git remote add origin <url> && git push -u origin main`.

### Task 2: Remove grants

**Files:**
- Delete: `src/lib/grants/`, `src/components/grants/`, `src/app/(app)/clients/[clientId]/grants/`, `src/app/api/grants/`, `src/lib/actions/grant-*.ts`, `scripts/{grants-eval-live,grants-eval-live-plan,grants-smoke,grants-writer-eval-live,seed-grants-fixtures,seed-grants-ops,seed-grant-writer}.ts`, `vitest.evals.config.ts`, `playwright.writer.config.ts`, `tests/{unit/grants,grants,integration/grants,e2e/grants}`, `tests/fixtures/grants`, `tests/e2e/grants*.spec.ts`, `tests/unit/actions/grant-*.test.ts`, `tests/unit/scripts/{grants-eval-live,grants-writer-eval-live,seed-grants-fixtures}.test.ts`, `tests/integration/mocks/grants-gov.ts`
- Modify: `src/lib/actions/grants.ts` (keep only `setClientGrant`), `tests/unit/actions/grants.test.ts` (keep only its cases), `src/components/funding/scan-chip.tsx` (copy the `SCAN` constant in from `src/lib/grants/documents`), contacts page `src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx` (drop the grants imports and the `grants` section), `src/lib/nav.ts` (Grants group and `grantAdmin`), `src/lib/palette.ts`, `src/components/app-sidebar.tsx`, `src/lib/shell-client.ts`, `src/lib/shell-reads.ts`, `src/lib/shell.ts`, `src/lib/ai/step.ts` and `src/lib/ai/activity-words.ts` (grant AI kinds), `src/lib/proposals/modules.ts` and `src/lib/plans/*` (`grant_desk`), `src/lib/audit/labels.ts`, `src/lib/actions/common.ts:529`, `src/lib/monitoring/app-routes.ts`, `package.json` (drop `seed:grants`, `seed:grants-ops`, `seed:grant-writer`, `eval:grants*`, `test:e2e:writer`)
- Create: `supabase/migrations/20261204000100_broker_unschedule_grants.sql`, `tests/integration/broker-cron.test.ts`

**Interfaces:** Produces the migration that later strip tasks extend with their own `cron.unschedule` lines only if they delete a worker route (none do in P0).

- [ ] **Step 1: Write the failing tests**

```ts
// tests/integration/broker-cron.test.ts
it("schedules no grants job", async () => {
  // direct SQL through the existing helper in tests/integration/db.ts
  const names = await jobNames(); // select jobname from cron.job
  expect(names.filter((n) => n.startsWith("grants-"))).toEqual([]);
});
```

In `tests/unit/nav.test.ts` add: no menu item's `href` contains `/grants`.

- [ ] **Step 2: Run them and see them fail**

Run: `npm run test:int -- broker-cron && npm test -- nav`
Expected: FAIL (14 grants jobs listed; Grants menu present).

- [ ] **Step 3: Delete and edit** as listed in Files. The migration calls `cron.unschedule(jobname)` for every row of `cron.job` whose `jobname` is one of: `grants-worker`, `grants-jobs-trim`, `grants-expire-daily`, `grants-sync-daily`, `grants-sam-daily`, `grants-recheck-retry`, `grants-staff-recheck-due`, `grants-recheck-daily`, `grants-research-daily`, `grants-programs-daily`, `grants-ca-portal-daily`, `grants-watch-hourly`, `grants-ops-daily`.
- [ ] **Step 4: Verify**

Run: `npx supabase db reset && npm run typecheck && npm run lint && npm test && npm run test:int -- broker-cron`
Expected: PASS.

- [ ] **Step 5: Commit** `feat(broker): remove grants and their scheduled jobs`

### Task 3: Remove proposals and the agency offer page

**Files:**
- Delete: `src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/proposal/`, `src/app/(public)/p/`, `src/app/(app)/agency/offer/`, `src/components/{proposal-actions,proposal-editor,proposal-link,proposal-section,proposal-view,what-if,offer-form}.tsx`, `src/components/proposal-view.css`, `src/lib/actions/{proposals,proposal-view,offer}.ts`, `tests/unit/proposals/*` except `token`, `modules` and `offer.test.ts`, `tests/unit/actions/{proposals,proposal-view,offer}.test.ts`, `tests/integration/{proposal-readiness,agency-offer}.test.ts`, `tests/e2e/proposals.spec.ts`, `tests/fixtures/proposal.ts`, `tests/unit/proposals/{offer-form,offer-page,offer-sections}.test.ts`
- Modify: the deal page `src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/(deal)/page.tsx` (ProposalSection, `acceptPlanKeys`, the `proposals` flag), `src/proxy.ts` (drop `p` from `NO_SESSION`), `next.config.ts` (`/p/:token`), `src/lib/csp.ts:46`, `src/lib/nav.ts` (Plans and prices), `src/lib/home/checklist.ts` (the `offer` step), `src/lib/home/load.ts` (`facts.offer`), `src/lib/audit/labels.ts`, `src/lib/monitoring/app-routes.ts`, `tests/unit/proxy-matcher.test.ts`, `tests/unit/next-config.test.ts`

- [ ] **Step 1: Write the failing tests:** in `tests/unit/proxy-matcher.test.ts`, `/p/abc` is not a no-session path; in `tests/unit/nav.test.ts`, no `href` equals `/agency/offer`; in `tests/unit/next-config.test.ts`, no header rule matches `/p/:token`.
- [ ] **Step 2: Run** `npm test -- proxy-matcher nav next-config`. Expected: FAIL.
- [ ] **Step 3: Delete and edit** as listed. Library files under `src/lib/proposals/` that lose all importers are removed in Task 8, not here.
- [ ] **Step 4: Verify** `npm run typecheck && npm run lint && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(broker): remove proposals and the agency offer page`

### Task 4: Remove the audits screens and site opt-outs

**Files:**
- Delete: `src/app/(app)/clients/[clientId]/business-audits/`, `src/components/business-audit/`, `src/app/(app)/agency/site-optouts/`, `src/lib/actions/{business-audits,business-audit-interview,readiness}.ts`, `tests/unit/business-audit/` (only the tests of deleted UI and actions; keep tests of files Task 8 keeps), `tests/unit/actions/{business-audits,business-audit-interview}.test.ts`, `tests/integration/audit-{answers,readiness}.test.ts`, `tests/e2e/{business-audits,demo-audit,owner-interview,readiness-page}.spec.ts`, `scripts/demo-audit*.json`
- Modify: `src/lib/nav.ts` (`hasAudits`, the `audits` option, the Audits item, Site opt-outs), `src/components/app-sidebar.tsx`, `src/lib/palette.ts`, `src/app/(app)/clients/[clientId]/settings/ai/page.tsx`, the deal page (`AuditSection`), `src/lib/monitoring/app-routes.ts`
- Keep: `src/app/api/audit-worker/` and its cron job; `src/lib/business-audit/`; `src/lib/audit/` (the activity log).

- [ ] **Step 1: Write the failing test:** in `tests/unit/nav.test.ts`, no `href` contains `business-audits` or `site-optouts`.
- [ ] **Step 2: Run** `npm test -- nav`. Expected: FAIL.
- [ ] **Step 3: Delete and edit** as listed.
- [ ] **Step 4: Verify** `npm run typecheck && npm run lint && npm test && npm run test:int -- audit-worker`. Expected: PASS (the receptionist knowledge refresh still runs).
- [ ] **Step 5: Commit** `feat(broker): remove the audits screens and site opt-outs`

### Task 5: Remove the lead engine screens

**Files:**
- Delete: `src/components/prospecting/`, `src/app/(app)/clients/[clientId]/prospecting/`, `src/app/(app)/clients/[clientId]/settings/{sending,data-sources}/`, `src/components/hq-outreach.tsx`, `src/lib/hq/outreach.ts`, `src/lib/actions/{prospecting,outreach,review,sending,deliverability}.ts`, `scripts/{import-places,eval-outreach-check}.ts`, `scripts/spikes/`, `tests/e2e/{prospecting,prospecting-results,prospecting-review,outreach-replies,outreach-sending}.spec.ts`, `tests/unit/actions/{outreach,prospecting}.test.ts`
- Modify: `src/lib/nav.ts` (`prospecting` option, Find customers group, the settings entries for Sending and Data sources), `src/components/app-sidebar.tsx`, `src/lib/shell-client.ts`, `src/lib/shell-reads.ts`, `src/app/(app)/layout.tsx`, `src/lib/monitoring/app-routes.ts`
- Keep: `src/lib/outreach/` (the workflow engine, inbound mail, Google sign-in, tasks, calls and do-not-call lists import it), `src/app/api/outreach-worker/` and its cron job, `src/lib/actions/replies.ts` if any kept file imports it, win-back.

- [ ] **Step 1: Write the failing test:** in `tests/unit/nav.test.ts`, no `href` contains `/prospecting`, `/settings/sending` or `/settings/data-sources`.
- [ ] **Step 2: Run** `npm test -- nav`. Expected: FAIL.
- [ ] **Step 3: Delete and edit** as listed. If `npm run typecheck` shows a kept importer of a file in the Delete list, keep that file and note it in the commit body.
- [ ] **Step 4: Verify** `npm run typecheck && npm run lint && npm test && npm run test:int -- outreach`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(broker): remove the lead engine screens`

### Task 6: Remove the demo line and Try it

**Files:**
- Delete: `src/app/(app)/agency/demo/`, `src/components/demo/`, `src/lib/demo/*` except `words.ts`, `src/lib/actions/{demo-prospects,demo-chat}.ts`, `tests/unit/demo/*` except tests of `words.ts`, `tests/unit/receptionist/demo.test.ts`, `tests/unit/actions/demo*`, `tests/integration/demo{,-chat,-no-sends,-prospects}.test.ts`, `tests/e2e/{demo-line,demo-chat,demo-office,demo-readiness}.spec.ts`
- Modify: `src/lib/nav.ts` (`demoLine` option and the Sales group), `src/app/(app)/layout.tsx` (`getDemoProspectClientIds`, `getDemoLineOpen`, the `demoLine` prop), `src/components/{app-sidebar,top-bar,command-palette}.tsx`, `src/lib/palette.ts`, `src/lib/data/load.ts` (`getDemoLineOpen`, `getDemoProspectClientIds`, `getDemoClient`), `src/lib/shell.ts` (the `prospect` flag), `src/lib/monitoring/app-routes.ts`
- Keep: the demo workspace seed (`scripts/seed-demo.ts`, `scripts/demo-data.ts`, `tests/e2e/demo-badge*`, `tests/e2e/demo-funding*`).

- [ ] **Step 1: Write the failing test:** in `tests/unit/nav.test.ts`, no `href` starts with `/agency/demo`; in `tests/unit/app-layout.test.ts`, the layout passes no `demoLine` prop.
- [ ] **Step 2: Run** `npm test -- nav app-layout`. Expected: FAIL.
- [ ] **Step 3: Delete and edit** as listed.
- [ ] **Step 4: Verify** `npm run typecheck && npm run lint && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(broker): remove the demo line and Try it`

### Task 7: Funding desk landing and the agency layer

**Files:**
- Create: `src/lib/broker/desk.ts`, `tests/unit/broker/desk.test.ts`, `tests/e2e/broker-landing.spec.ts`
- Modify: `src/app/page.tsx`, `src/app/(app)/hq/page.tsx` (becomes a redirect), `src/app/(app)/clients/page.tsx` (becomes a redirect), `src/app/(app)/clients/new/page.tsx` (redirect to the desk when a funding client exists), `src/lib/nav.ts` (Run the agency keeps only Team; Records and compliance keeps only Audit log; `clientFooter` points at the desk), `scripts/seed-packs.ts` (new `--only` flag), `src/lib/monitoring/app-routes.ts`
- Delete: `src/app/(app)/packs/`, `src/components/{pack-list,pack-sections}.tsx` if no kept importer, `src/app/(app)/agency/{incidents,state-rules}/`, the `/hq` panels used only by the old dashboard (`src/components/{hq-health,hq-panels,getting-started}.tsx`) if no kept importer

**Interfaces:**
- Produces: `getDeskPath(): Promise<string>` in `src/lib/broker/desk.ts`: `/clients/<id>/funding` for the lowest id in `getTrifectaClientIds()` (`src/lib/data/load.ts`) whose client is on the funding pack (use the repo's existing `isFundingPack`); `/clients/new` when there is none.
- Produces: `parseOnly(argv: string[]): string[] | null` in `scripts/seed-packs.ts`. No flag gives `null` (seed everything, as today). An unknown slug exits 1 with `Unknown pack: <slug>`.

- [ ] **Step 1: Write the failing tests**

```ts
// tests/unit/broker/desk.test.ts
it("lands on the funding desk", async () => { /* own client ids {7, 9}, 9 is funding */ expect(await getDeskPath()).toBe("/clients/9/funding"); });
it("sends a copy with no funding client to setup", async () => { expect(await getDeskPath()).toBe("/clients/new"); });
// tests/unit/scripts/seed-packs.test.ts
it("reads --only", () => { expect(parseOnly(["--only", "funding"])).toEqual(["funding"]); expect(parseOnly([])).toBeNull(); });
```

```ts
// tests/e2e/broker-landing.spec.ts (signed-in owner, one funding client)
for (const path of ["/", "/hq", "/clients"]) test(`${path} opens the desk`, async ({ page }) => { await page.goto(path); await expect(page).toHaveURL(/\/clients\/\d+\/funding$/); });
for (const path of ["/p/abc", "/agency/offer", "/agency/demo", "/packs"]) test(`${path} is gone`, async ({ page }) => { const r = await page.goto(path); expect(r?.status()).toBe(404); });
test("old client feature pages are gone", async ({ page }) => { for (const part of ["grants", "prospecting", "business-audits"]) { const r = await page.goto(`/clients/${clientId}/${part}`); expect(r?.status()).toBe(404); } });
```

- [ ] **Step 2: Run** `npm test -- desk seed-packs`. Expected: FAIL.
- [ ] **Step 3: Implement** `getDeskPath` and `parseOnly`; switch the pages to `redirect(await getDeskPath())`; delete and edit as listed.
- [ ] **Step 4: Verify** `npm run typecheck && npm run lint && npm test && npm run test:e2e -- broker-landing`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(broker): land on the funding desk; trim the agency layer`

### Task 8: Remove orphaned library files and run every suite

**Files:** delete candidates in `src/lib/{proposals,business-audit,demo,hq,prospecting}/`, `src/lib/actions/`, `src/components/` that no file under `src/` imports any more, plus the unit tests of only those files.

- [ ] **Step 1: List orphans.** A file is an orphan when no file under `src/` imports it by its `@/` path or by a relative path. Delete them, run `npm run typecheck`, and repeat until no orphan is left. Paths in Global Constraints' keep list are never deleted.
- [ ] **Step 2: Run every suite**

Run: `npm run typecheck && npm run lint && npm test && npm run test:int && npm run test:db && npm run test:e2e`
Expected: PASS. A pgTAP test of a removed module still passes, because its tables and functions stay.

- [ ] **Step 3: Commit** `chore(broker): remove library files nothing imports`

### Task 9: Brand settings and the logo

**Files:**
- Create: `supabase/migrations/20261204000200_broker_brand.sql`, `src/lib/brand.ts`, `src/components/brand-logo.tsx`, `src/app/icon.svg` (a neutral rounded square, fill `#1f2937`, no letters), `tests/unit/brand.test.ts`, `tests/integration/broker-brand.test.ts`
- Modify: `src/app/layout.tsx` (`generateMetadata`: title default `brand.name`, template `%s · ${brand.name}`), `src/app/manifest.ts` (name and short_name from the brand; icon `/icon.svg`), `src/components/app-sidebar.tsx:214,223`, `src/app/(auth)/layout.tsx`, `src/app/not-found.tsx`, `src/app/(public)/c/layout.tsx`, `src/components/partners/portal-frame.tsx` (frames take a `brand` prop; the partner pages pass `await getBrand()`), `src/proxy.ts:89` (exempt `/icon.svg` instead of `/brand/`, `favicon.ico`, `apple-icon.png`)
- Delete: `public/brand/`, `src/app/favicon.ico`, `src/app/apple-icon.png`

**Interfaces:**
- Produces: `type Brand = { name: string; logoUrl: string | null; supportEmail: string | null; supportPhone: string | null }`, `BRAND_FALLBACK: Brand` (`name: "Funding desk"`, the rest `null`), `getBrand = cache(async (): Promise<Brand>)` in `src/lib/brand.ts`.
- Produces: `BrandLogo({ brand, tone }: { brand: Brand; tone: "dark" | "light" })`: an `<img alt={brand.name}>` when `logoUrl` is set, else the name as text.
- Produces (SQL): `public.platform_brand() returns table(name text, logo_url text, support_email text, support_phone text)`, security definer, executable by `anon`, `authenticated`, `service_role`; `public.platform_brand_set(p_name text, p_logo_url text, p_support_email text, p_support_phone text) returns void`, security definer, `service_role` only, writes the single settings row.

- [ ] **Step 1: Write the failing tests**

```ts
// tests/unit/brand.test.ts
it("falls back when no brand is set", async () => { /* rpc returns no row */ expect(await getBrand()).toEqual(BRAND_FALLBACK); });
it("falls back when the read fails", async () => { /* rpc returns an error */ expect((await getBrand()).name).toBe("Funding desk"); });
it("shows the name when there is no logo", () => { render(<BrandLogo brand={BRAND_FALLBACK} tone="dark" />); expect(screen.getByText("Funding desk")).toBeTruthy(); });
// tests/integration/broker-brand.test.ts
it("anyone can read the brand", ...);            // anon client: platform_brand() returns the row set by service_role
it("members cannot set the brand", ...);         // authenticated: platform_brand_set raises permission denied
it("refuses a logo that is not https", ...);     // service_role: platform_brand_set('Acme', 'http://x/logo.png', null, null) fails the check
it("refuses a bad support phone", ...);          // '555-1234' fails; '+15551234567' passes
```

- [ ] **Step 2: Run** `npm test -- brand && npm run test:int -- broker-brand`. Expected: FAIL.
- [ ] **Step 3: Implement.** The migration adds to `private.platform_settings`: `brand_name text check (char_length(brand_name) between 1 and 80)`, `brand_logo_url text check (brand_logo_url ~ '^https://')`, `support_email text check (support_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')`, `support_phone text check (support_phone ~ '^\+[1-9][0-9]{7,14}$')`; the two functions; and a public Storage bucket `brand` whose writes are `service_role` only. `getBrand` reads through the anon server client and returns `BRAND_FALLBACK` on an empty result or an error (log the error).
- [ ] **Step 4: Verify** `npx supabase db reset && npm run typecheck && npm test && npm run test:int -- broker-brand`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(broker): brand settings, logo and app name per copy`

### Task 10: Replace every visible "Trifecta" and guard it

**Files:**
- Create: `tests/unit/brand-guard.test.ts`
- Modify: the kept files with visible text, from the inventory: `src/components/{lead-sources,invoice-plan,connections-panel,connect-invite-page,client-plan-form,new-client-form,pack-list,phone-number-settings,scoring-rules-form,ghl-texting-card,twilio-numbers}.tsx`, `src/components/funding/{partner-forms,money-section}.tsx`, `src/app/(public)/c/[token]/page.tsx`, `src/app/(app)/clients/[clientId]/settings/{plan,authorizations}/page.tsx`, `src/lib/funding/{money,headline,readiness}.ts`, `src/lib/connectors/{twilio/spec,twilio/a2p-checks,twilio/numbers,twilio/voice-app,stripe/spec,google/spec,calendly/spec,authorizenet/spec}.ts`, `src/lib/actions/{common,connections}.ts`, `src/lib/plans/setup.ts`, `src/lib/packs/describe.ts`, `src/lib/automation/{trigger-picker,describe,webhooks}.ts`, `src/lib/calls/transcripts.ts`, `src/lib/payments/providers/authorizenet.ts`, `src/lib/sync/export-records.ts`

Rules for each line: copy that names the platform says the brand name (server code calls `getBrand()`; client components get it as a prop) or neutral words ("this app"); "FastAppPros" copy says "your invoicing tool"; Twilio, Authorize.net and transcript names use `${brand.name}`; the webhook check accepts both `x-webhook-key` and `x-trifecta-key`, and the UI shows only `x-webhook-key`. Internal identifiers stay as they are.

- [ ] **Step 1: Write the failing test**

```ts
// tests/unit/brand-guard.test.ts
const BANNED = /trifecta|fastapppros|credit solutions/i;
const ALLOWED = ["is_trifecta_account", "trifecta_client_ids", "getTrifectaClientIds", "trifecta.applying_pack", "trifecta.workflow.step", "trifecta_addon", "x-trifecta-key"];
it("no source line shows Trifecta to a user", () => {
  // every src/**/*.{ts,tsx,css,json} line that is not a comment, matches BANNED and contains no ALLOWED entry
  expect(offendingLines()).toEqual([]);
});
```

An entry may join `ALLOWED` only if it is a code identifier, storage key or header name that no screen, email, PDF or vendor console shows; name the reason next to it.

- [ ] **Step 2: Run** `npm test -- brand-guard`. Expected: FAIL, listing about 130 lines.
- [ ] **Step 3: Edit each listed line** by the rules until the guard passes.
- [ ] **Step 4: Verify** `npm run typecheck && npm run lint && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(broker): no Trifecta on any broker screen`

### Task 11: Brand check in the browser

**Files:** Create `tests/e2e/brand-guard.spec.ts`

- [ ] **Step 1: Write the test.** Set the brand with `platform_brand_set('Acme Funding', null, 'help@acme.test', null)` through the service client. Visit `/login`, the desk, `/agency/team`, a partner program's sign-in page and a borrower link `/d/<token>` (existing helpers). On each: `await expect(page.locator("body")).not.toContainText(/trifecta/i)`. `/login` and the partner sign-in page contain "Acme Funding", and the page title contains "Acme Funding". Then clear the brand (all four values `null`) and check that `/login` shows "Funding desk".
- [ ] **Step 2: Run** `npm run test:e2e -- brand-guard`. Expected: PASS (Tasks 9 and 10 did the work). If it fails, fix the screen, not the test.
- [ ] **Step 3: Commit** `test(broker): browser check that no screen says Trifecta`

### Task 12: Fee agreement template, database side

**Files:**
- Create: `supabase/migrations/20261204000300_broker_fee_agreement.sql`, `scripts/publish-fee-agreement.ts`, `tests/integration/broker-fee-agreement.test.ts`
- Modify: `src/lib/funding/fee-agreement.ts`, `tests/unit/funding/fee-agreement.test.ts`, `supabase/tests/funding_f2_agreement.test.sql` and `tests/fixtures/funding/fee-agreement-terms.json` (they now publish an Acme agreement first instead of pinning Trifecta's hash), `package.json` (`publish:fee-agreement`)

**Interfaces:**
- Produces in `src/lib/funding/fee-agreement.ts` (pure, browser-safe):
  - `type FeeAgreementTerms = { fee_bp: number; fee_basis: "funded_amount"; due_business_days: number; late_cents_per_business_day: number; late_max_business_days: number; agreement_version: number }`
  - `type FeeAgreementInput = { company: string; feePercent: number; dueBusinessDays: number; lateDollarsPerBusinessDay: number; lateMaxBusinessDays: number; nonCircumventionDays: number }`
  - `type FeeAgreement = { clauses: readonly string[]; body: string; sha256: string; terms: FeeAgreementTerms }`
  - `FEE_AGREEMENT_TEMPLATE: readonly string[]` (the 7 clauses below), `renderFeeAgreement(input: FeeAgreementInput, version: number): { clauses: string[]; terms: FeeAgreementTerms }`, `isAgreementScope(scope: unknown, terms: FeeAgreementTerms): boolean`
  - Kept as today: `FEE_AGREEMENT_TITLE` (now `"Fee agreement"`), `AGREEMENT_KEYS`, `MAX_INITIALS`, `initialsProblem`, `stillApplying`. Removed: `CLAUSES`, `FEE_AGREEMENT_BODY`, `FEE_AGREEMENT_SHA256`, `FEE_AGREEMENT_TERMS`, `FEE_AGREEMENT_VERSION`.
- Produces (SQL): `public.fee_agreement_publish(p_clauses text[], p_terms jsonb) returns text` (sha256 hex) and `public.fee_agreement_current() returns jsonb` (`{clauses, body, sha256, terms}` or null), both security definer and `service_role` only. `private.fee_agreement_body()`, `private.fee_agreement_sha256()` and `private.fee_agreement_terms()` keep their names, signatures and revokes and now read the published agreement (null when none).

`FEE_AGREEMENT_TEMPLATE`, exact text. `{company}`, `{fee_percent}`, `{due_days}`, `{late_dollars}` (formatted `$25.00`) and `{noncirc_days}` are replaced by `renderFeeAgreement`. This is Renan's clause wording with the company, numbers and the FastAppPros sentence made generic and two typos fixed ("utilize", "plus and"). It goes in the lawyer packet.

1. `I agree that {company} has a loan funding contingency fee of {fee_percent}% of the total loan amount. The funding contingency fee is due to {company} within {due_days} business days from receiving access to the funds. A late fee of {late_dollars} for each business day will accrue starting {due_days} business days after I receive access to the funds, until {company} receives payment. Once funded you will receive an invoice, payable by check, debit or credit card, or ACH bank transfer.`
2. `I agree that by proceeding with {company} I am granting {company} power of attorney to represent me, only in the act of the application and loan process, either written, electronically, verbally, or otherwise. {company} does not have the authority to either accept or decline any loan on my behalf. I grant {company} the right to communicate with all lenders on my behalf verbally or through e-mail. I also grant access to my credit report and understand that {company} may pull and view my credit report for up to {noncirc_days} days from ending service with {company}. This would only be required to verify if the loan was taken and if the loan funding contingency fee was not paid.`
3. `I understand that {company} may refer me to apply or have me applied with several different financial establishments. Some credit providers have direct relationships with, and some will use their expert placement skills to obtain my approvals. Each individual lender will do its own credit check.`
4. `I will not use the same lenders that {company} has applied or recommended to me for up to {noncirc_days} days regarding an unsecured loan, revenue-based funding, equipment, or credit card lenders. If I decide to accept a loan with any lender that I was recommended or applied to, I understand that the funding contingency fee would be due at that time plus any applicable late charges.`
5. `There will never be any application costs or fees to be paid up front. Fees would only be paid if I take the loan and only then after the loan funded to my account.`
6. `I am under no obligation to accept any loan presented to me from {company}.`
7. `I understand that there will be a late fee of {late_dollars} per business day if I am not able to make payment within {due_days} business days of receiving access to the funds.`

- [ ] **Step 1: Write the failing tests**

```ts
// tests/unit/funding/fee-agreement.test.ts
const ACME = { company: "Acme Funding LLC", feePercent: 10, dueBusinessDays: 2, lateDollarsPerBusinessDay: 25, lateMaxBusinessDays: 100, nonCircumventionDays: 120 };
it("renders the broker's terms", () => {
  const { clauses, terms } = renderFeeAgreement(ACME, 1);
  expect(clauses).toHaveLength(7);
  expect(clauses[0].startsWith("I agree that Acme Funding LLC has a loan funding contingency fee of 10% of the total loan amount.")).toBe(true);
  expect(clauses[6]).toBe("I understand that there will be a late fee of $25.00 per business day if I am not able to make payment within 2 business days of receiving access to the funds.");
  expect(clauses.join(" ")).not.toMatch(/trifecta|fastapppros|\{/i);
  expect(terms).toEqual({ fee_bp: 1000, fee_basis: "funded_amount", due_business_days: 2, late_cents_per_business_day: 2500, late_max_business_days: 100, agreement_version: 1 });
});
it("turns 12.5% into 1250 basis points", () => { expect(renderFeeAgreement({ ...ACME, feePercent: 12.5 }, 1).terms.fee_bp).toBe(1250); });
it("matches only the exact terms", () => { const { terms } = renderFeeAgreement(ACME, 1); expect(isAgreementScope(terms, terms)).toBe(true); expect(isAgreementScope({ ...terms, fee_bp: 900 }, terms)).toBe(false); });
```

```ts
// tests/integration/broker-fee-agreement.test.ts
it("has no agreement until one is published", ...);            // fee_agreement_current() is null; private functions return null
it("stores the text and its hash", ...);                      // publish returns hex equal to sha256 of clauses.join("\n\n"); current() returns the same clauses and terms
it("refuses bad terms", ...);                                 // fee_bp 0, due 0, 6 clauses, an empty clause, an extra terms key: each raises
it("refuses a republish while a request is unsigned", ...);  // open fee-agreement request, publish again: raises 'fee agreement has open requests'
it("keeps signed records on the old version", ...);          // sign under v1, republish v2: the v1 signature row keeps its body and body_sha256
it("only the service role may publish", ...);                // authenticated: permission denied
```

- [ ] **Step 2: Run** `npm test -- fee-agreement && npm run test:int -- broker-fee-agreement`. Expected: FAIL.
- [ ] **Step 3: Implement.** The migration adds `fee_agreement jsonb` to `private.platform_settings` and replaces the three private functions to read it. `fee_agreement_publish` checks: exactly 7 non-empty clauses; terms keys exactly the six in `FeeAgreementTerms`; `fee_bp` 1 to 5000, `fee_basis = 'funded_amount'`, `due_business_days` 1 to 30, `late_cents_per_business_day` 0 to 100000, `late_max_business_days` 0 to 365; no open unsigned fee-agreement request (the same request rows the F2-B triggers check). It sets `agreement_version` to the previous version plus 1 (1 the first time), computes `body = array_to_string(p_clauses, E'\n\n')` and `sha256` hex of its UTF-8 bytes, stores all of it, and returns the hex. `scripts/publish-fee-agreement.ts` takes `--company --fee-percent --due-days --late-dollars --late-max-days --non-circumvention-days`, renders with `renderFeeAgreement`, calls the function through `serviceClient()` from `scripts/shared.ts`, and prints the hash.
- [ ] **Step 4: Verify** `npx supabase db reset && npm test -- fee-agreement && npm run test:int -- broker-fee-agreement && npm run test:db`. Expected: PASS. App code that still imports the removed constants is fixed in Task 13, so run `npm run typecheck` there, not here.
- [ ] **Step 5: Commit** `feat(broker): fee agreement becomes a per-broker template`

### Task 13: Fee agreement, app side

**Files:**
- Create: `src/lib/funding/fee-agreement-server.ts`
- Modify: `src/components/funding/{link-panel,fee-agreement-sign}.tsx`, `src/lib/vault/{link,link-text}.ts`, `src/app/(public)/d/[token]/{sign/route,page,authorizations/route}.ts(x)`, `src/app/(app)/clients/[clientId]/settings/authorizations/page.tsx`, `src/lib/actions/links.ts`, `src/lib/funding/fee-agreement-pdf.ts` (takes `clauses` as a parameter), and their tests: `tests/e2e/funding-apply.spec.ts`, `tests/integration/funding-signing.test.ts`, `tests/unit/funding/{sign-route,fee-agreement-ui}.test.ts`, `tests/unit/actions/links.test.ts`

**Interfaces:**
- Consumes: `FeeAgreement`, `isAgreementScope(scope, terms)` from Task 12.
- Produces: `getFeeAgreement = cache(async (): Promise<FeeAgreement | null>)` in `src/lib/funding/fee-agreement-server.ts` (`import "server-only"`; calls `fee_agreement_current()` with the admin client). Client components receive `clauses` and `terms` as props from their server pages.

- [ ] **Step 1: Write the failing tests**

```ts
// tests/unit/actions/links.test.ts
it("refuses the fee agreement before one is published", async () => {
  // getFeeAgreement mocked to null; create a link that asks for the fee agreement
  expect(await createDocumentLink(input)).toEqual(failure("Publish your fee agreement first. Ask support to set it up."));
});
```

In `tests/unit/funding/sign-route.test.ts`, the route checks the shown hash against the published `sha256` and requires initials for `clauses.length` points. Every existing fee-agreement test publishes the Acme agreement from Task 12 in its setup.

- [ ] **Step 2: Run** `npm test -- links sign-route fee-agreement-ui`. Expected: FAIL.
- [ ] **Step 3: Implement.** Swap every import of the removed constants for `getFeeAgreement()` on the server and props on the client. When it returns `null`: the link action returns the message above, the link panel hides the fee-agreement option and shows that message, the borrower page shows no agreement step, and Settings, Authorizations shows "No fee agreement published yet."
- [ ] **Step 4: Verify** `npm run typecheck && npm run lint && npm test && npm run test:int -- funding-signing && npm run test:e2e -- funding-apply`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(broker): app reads the published fee agreement`

### Task 14: Release script

**Files:**
- Create: `ops/copies.json` (contents `[]`), `scripts/release-copies.ts`, `tests/unit/scripts/release-copies.test.ts`
- Modify: `package.json` (`release:copies`)

**Interfaces:**
- `type Copy = { name: string; projectRef: string; poolerHost: string }`
- `parseCopies(json: unknown): Copy[]`: throws on a name not matching `^[a-z0-9-]{2,40}$`, a duplicate name, a `projectRef` not matching `^[a-z]{20}$`, or a `poolerHost` not ending in `.pooler.supabase.com`.
- `type Runner = (cmd: string, args: string[], env?: Record<string, string>) => Promise<{ code: number; output: string }>`
- `type Ask = (question: string, opts: { secret: boolean }) => Promise<string>`
- `releaseCopies(copies: Copy[], run: Runner, ask: Ask): Promise<{ updated: string[]; failed: string | null; notStarted: string[]; branchMoved: boolean }>`
- For each copy, in order: ask for the database password and the service role key (`secret: true`); run `npx supabase db push --db-url postgresql://postgres.<projectRef>:<encodeURIComponent(password)>@<poolerHost>:5432/postgres`; then run `npm run seed:packs -- --only funding` with the copy's Supabase URL (`https://<projectRef>.supabase.co`) and service key in `env`, under the variable names `scripts/shared.ts` reads. Stop at the first non-zero code. Only after every copy succeeded: `git push origin HEAD:refs/heads/release`.
- The CLI prints `Updated: <names or none>. Failed: <name or none>. Not started: <names or none>.` and then `Release branch moved.` or `Release branch not moved.`, and exits 0 only when the branch moved. Secret prompts do not echo what is typed. Passwords and keys never appear in the output.

- [ ] **Step 1: Write the failing tests**

```ts
it("updates every copy, then moves the release branch", async () => { /* copies a, b; all codes 0 */ expect(calls.map(c => c.label)).toEqual(["db a", "packs a", "db b", "packs b", "git push"]); expect(result).toEqual({ updated: ["a", "b"], failed: null, notStarted: [], branchMoved: true }); });
it("stops at the first failure and leaves the branch", async () => { /* copies a, b, c; db b returns 1 */ expect(result).toEqual({ updated: ["a"], failed: "b", notStarted: ["c"], branchMoved: false }); expect(calls.some(c => c.label === "git push" || c.label === "packs b")).toBe(false); });
it("encodes a password with special characters", async () => { /* password "p@ss/word" */ expect(dbUrl).toContain("p%40ss%2Fword@"); });
it("rejects a duplicate name and a bad ref", () => { expect(() => parseCopies([{ name: "a", projectRef: "x", poolerHost: "aws-0-us-west-1.pooler.supabase.com" }])).toThrow(); });
it("never prints a secret", async () => { expect(printed).not.toContain("p@ss/word"); expect(printed).not.toContain("service-key-value"); });
```

- [ ] **Step 2: Run** `npm test -- release-copies`. Expected: FAIL.
- [ ] **Step 3: Implement** `scripts/release-copies.ts` with the interfaces above. The real `Runner` uses `node:child_process` `spawn` without a shell.
- [ ] **Step 4: Verify** `npm run typecheck && npm test -- release-copies`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(broker): release script for every broker copy`

### Task 15: Setup checklist and rehearsal

**Files:** Create `docs/broker-setup.md`

- [ ] **Step 1: Write the checklist** in plain English. Steps marked **Renan** need his accounts.
  1. **Renan:** create a Supabase project in the Trifecta organization (Micro compute, a US West region near Vercel's `pdx1`), and give the agent the project ref, database password and keys.
  2. Apply `docs/go-live.md` sections 1 to 3 (project settings, auth with the broker's own SMTP, vault secrets).
  3. `npx supabase db push --db-url <copy url>`.
  4. Create the agency (`insert into public.agencies (name) values ('<broker name>')`), the owner (`npm run add-member -- <owner email> owner`), the Trifecta support login (`npm run add-member -- <support email> admin`), and `select public.platform_owner_set(<agency id>)`.
  5. `npm run seed:packs -- --only funding`.
  6. Upload the logo to the `brand` bucket, then `select public.platform_brand_set('<name>', '<logo url>', '<support email>', '<support phone>')`.
  7. `npm run publish:fee-agreement -- --company ... --fee-percent ... --due-days ... --late-dollars ... --late-max-days ... --non-circumvention-days ...` with the broker's numbers.
  8. **Renan:** create the Vercel project, set environment variables from `.env.example` (a fresh `VAULT_KEK_V1` for this copy, plus the broker's Anthropic key), set the production branch to `release`, and add the broker's domain.
  9. Save the copy's `VAULT_KEK_V1` offline (Renan's password manager and one printed copy). Losing it loses every stored document.
  10. The broker connects their own Twilio/A2P and email domain in Settings, Connections; we load their lenders.
  11. Add the copy to `ops/copies.json` (name, project ref, pooler host).
  12. Smoke check: the owner signs in and lands on `/clients/new`, creates the funding desk, and then lands on the desk; Team shows the support login; the partner sign-in page shows the broker's name; no page says Trifecta.

  Also add two short sections: **Rollback** (promote the previous deploy in Vercel; restore a Supabase daily backup, kept 7 days) and **When a broker leaves** (export their data and stored files by hand, hand them over, then delete the Vercel project and the Supabase project, and remove the copy from `ops/copies.json`).
- [ ] **Step 2: Rehearse.** **Renan** creates a throwaway project `broker-rehearsal`. Run steps 2 to 7 and 12 against it with `npm run dev` on port 3300 (skip Vercel). Write each step's result and time under "Rehearsal log" in `docs/broker-setup.md`, fix any step that failed, and rerun it. **Renan** deletes the project afterwards.
- [ ] **Step 3: Commit** `docs(broker): setup checklist and rehearsal log`
