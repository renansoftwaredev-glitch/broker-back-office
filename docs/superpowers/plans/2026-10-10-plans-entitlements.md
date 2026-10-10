# Plans and Entitlements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every client is on a plan from Plans and prices, mapped to what GoHighLevel includes for a sub-account; the app turns add-on modules on or off per client from its plan, its add-ons, its AI tier and the own-account flag, refuses off-plan work on the server, caps AI use per month like GoHighLevel's AI add-on, and keeps the monthly fee following the plan.

**Architecture:** One SQL resolver, `private.client_setup`, works out what a client has: it reads `client_plans` and the plan and AI-tier contents saved in `agency_offer`, laid over the GoHighLevel defaults (`private.default_setup`). `private.client_has_module` answers from it, and every server path uses that: definers through `private.require_module`, tables through a restrictive policy on `private.module_client_ids` and the `module_row_guard` trigger, server actions and pages through `src/lib/plans/entitlements.ts`, which reads `public.client_entitlements`. The registry, defaults and display rules are pure TypeScript in `src/lib/plans/setup.ts`. AI usage is counted in `usage_counters` by `usage_take` under a row lock, against the AI tier's fair-use cap. The lender hub is the first gated module.

**Tech Stack:** Next.js 16.4 App Router, React 19.3, TypeScript strict, Tailwind 4.3, Supabase Postgres with RLS, zod 4.6, Vitest 5 (`npm test`, `npm run test:int`), Playwright 1.64 with `@axe-core/playwright`, pgTAP. No new dependency.

**Spec:** `docs/superpowers/specs/2026-10-10-plans-entitlements-design.md` is the authority; its rulings FR61–FR70, FR72 and FR73, EN28 item 15 and Renan's corrections (§1) are binding, and §17 records his answers and the defaults still open. `docs/offers/pricing.md` (PR) is the source of every seeded price, cap and display name (FR72). GR (`.superpowers/sdd/2026-10-09-automation-engine/ghl-providers-research.md` in the main checkout, §6–7) is the source of every `ghl` value and of the AI tiers. The rulings in `docs/superpowers/rulings/2026-10-07-core-crm-rulings.md` are binding. `AGENTS.md` applies: this Next.js differs from training data. The plan relies on these docs in `node_modules/next/dist/docs/01-app/`, read for it:
- `02-guides/authentication.md` § "Layouts and auth checks": a layout does not re-render on navigation and does not stop its pages from rendering or reaching the RSC payload, so every gated page checks `moduleOn` itself; the client layout only shows the usage notice.
- `02-guides/data-security.md` § "Built-in Server Actions Security features" and § "Authentication and authorization": a server action is reachable by a direct POST and a page check does not extend to it, so every gated action calls `requireModule` itself.
- `03-api-reference/04-functions/forbidden.md` and `03-api-reference/03-file-conventions/forbidden.md`: `forbidden()` is experimental behind `experimental.authInterrupts`. Not used: the locked page is an ordinary render of `<NotInPlan>`.
- `03-api-reference/03-file-conventions/layout.md`: layouts do not re-render on navigation (the sidebar's module list and the usage notice can be one navigation stale; neither decides access).
- `03-api-reference/04-functions/revalidatePath.md`: `revalidatePath("/", "layout")` after a plan change, as `createClientWithPack` already does, so the sidebar re-reads.
- `03-api-reference/04-functions/not-found.md`: staff get `notFound()` at the Plan tab.
- `03-api-reference/03-file-conventions/page.md` § `searchParams`: a Promise; `?plan=` is read as `/clients/new` reads `?pack=`.

## Before Task 1

- Work on branch `feat/plans-entitlements`, created from `main` **after** the funding pack (F) is merged (FR61), so `lender_hub` exists in `MODULE_KEYS` and F's lender tables, pages and actions exist. The automation engine may be merged or not: no task depends on it. If the engine already added an `automations` key, Task 1 keeps its entry and adds `ghl` (FR69).
- **Preflight** (`.superpowers/sdd/2026-10-10-plans-entitlements/preflight.md`): checked against main 1ff91ae with F merged; its amendments PE1–PE22 are applied below, and its rulings R1–R4 are applied with their recommended defaults (Renan may change them before the task that uses them).
- **Execution:** subagent-driven, strictly in order 1 → 9 in one worktree (one local database, one e2e port). Task 9 runs the final gate.
- Local Supabase must be running. After every migration run `npm run gen:types`.
- A later change to GR changes data, not code: `MODULES[...].ghl`, `DEFAULT_SETUP` and `private.default_setup` change together (the pinning tests in Tasks 1 and 2 must stay equal), named in the commit message.

## Global Constraints

From the spec (verbatim):
- "The CRM core and automations (builder, workflows, templates) are in every plan and never gated. Plans gate add-on modules only." (FR62) Core is exactly `crm` and `automations`.
- "Enforcement is server-side (server actions, definer checks, and RLS where it fits), never UI-only." "Trifecta's own internal clients on the `funding` and `credit-repair` packs are exempt: they always get everything." (FR61)
- "Trifecta's own accounts are three: Trifecta AI Agency (the agency's own client account), Trifecta Funding and Trifecta Credit Solutions. All three get the own-account flag at launch: every module and the AI add-on on, no limits." "Funding and credit client-facing copy still shows only "Trifecta Funding" or "Trifecta Credit Solutions", with no "AI" in it." (FR70)
- "Trifecta does not charge by use for texts, calls or email." "Monthly limits remain only for what costs Trifecta money per use: AI features." (FR66)
- "a module that matches something GoHighLevel includes for a sub-account is in every plan; a module Trifecta adds beyond GoHighLevel is a paid add-on." "It stays configurable." (FR67) No code wires which non-core module is base or paid except `ghl`, which only seeds the defaults.
- "The AI add-on is billed as GoHighLevel bills its AI add-on: ... in the two tiers GR publishes, each with a fair-use monthly cap rather than a per-unit charge" (FR69). No per-unit price exists anywhere in this plan.
- "AI tiers and add-ons bill per location, the same as the packages ... The AI caps are per location too." (FR73) A client's fee multiplies the plan, each add-on and its AI tier difference by its locations (at least 1); its caps are the tier's caps times its locations (at least 1).
- "The seeded defaults are PR's approved launch prices. They apply wherever nothing is saved, and an owner can change any of them on Plans and prices." (§5.3) "Every price, cap, inclusion and display name on Plans and prices is editable by owners (FR72) ... Every save writes the existing audit row `settings.agency_offer.update` ... A save never changes an existing client's fee" (§5.2). The seeded values are the spec §5.3 tables, copied exactly: Starter $497, Growth $997, Complete $2,297 monthly; setup $497, $1,497, $2,997; AI Plus (`growth`) $50 with caps 1,500 and 300; AI Pro (`unlimited`) $97 with caps 5,000 and 1,500; Starter includes AI Plus, Growth and Complete AI Pro; `annual_discount_bp` 1667.
- "The audit tool is internal only ... so it is not a plan module, like Agency HQ and the proposal generator." (§1) Agency-side pages are never gated.
- "It is never sold as live: proposals keep hiding planned lines" (§5.2); a planned module cannot be a client add-on; AI modules come only with an AI tier (§6.2).
- "Staff never see a plan or a price: they learn only which modules are on" (§6.1).
- "nothing is deleted. Rows stay and RLS hides them; writes are refused" (§12).
- "Each counter is locked while it is read and written, so two calls at once cannot both take the last unit." (§7.2)
- "The locked page names no module, so no AI or tool word reaches the client's team" (§8), with its copy word for word. The client-team metric labels are "Written replies and drafts" and "Receptionist minutes".
- "Audit rows hold keys only" (§6.2); action names match `^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$` (the live `audit_log_action_check`).
- "`public.usage_take` is for the service role only" (§14).

From the rulings after the spec (FR74–FR81, funding ledger; binding):
- FR79 (FR67 overrides its Q1): course and membership content, communities, the affiliate manager, an online store and gift cards are GoHighLevel-included, so they are planned `included` modules in every plan, "Coming soon" until they ship (Task 1).
- FR81: the white-label add-on is $49 a month per location and $297 setup (decision 16), seeded as its add-on price; its "at most 3 locations charged per brand" rule ships with the white-label pull request. Added locations (decision 20: 15% off Starter and Growth, 10% off Complete, half the setup fee) are "recorded as the client's fee until Plans and prices gets an added-location price field": the plan price stays FR73's full price per location, and the Plan tab keeps the current fee by default for a client with more than one location (Task 6).
- Not modeled here, billed by hand: option D, a dedicated CRM per client (FR75, FR81), which is a delivery option and never a module or key; the branded app ($197 a month + $1,497, FR81 decision 17), priced when `branded_app` registers (spec §4.2's $49 row is stale); the gated-connection $100 difference (FR77, FR81 decision 24); option B and C prices; one-time fees.

From the rulings and earlier plans (binding):
- Create migrations only with `npx supabase migration new <name>`; the plan writes `<stamp>_<name>.sql`. Every stamp is later than main's newest, `20261010180450_funding_polish_fixes.sql`; if the engine merges first, re-stamp this branch's migrations per EN13 so they sort after main's newest at merge. A change to an existing function is `create or replace` in a new migration, restating its grants.
- Functions use `set search_path = ''` and schema-qualified names. Private helpers are `security definer`, revoke execute from `public, anon, authenticated, service_role` (F's convention) and grant only what policies need (R8, R11, R12). User-called definers live in `public`, start with `private.require_client_access` or `private.require_client_admin` (staff get `CR007`, an unreachable client `42501`), revoke from `public, anon` and grant to `authenticated`. Service-role functions take `p_client_id` first, revoke from `public, anon, authenticated` and grant to `service_role`. Audit rows go through `private.audit(p_agency_id, p_client_id, p_action, p_object_type, p_object_id, p_before, p_after, p_actor)`.
- Policies use `client_id = any (array(select private.<helper>()))` (R8). Tables start closed (`revoke all ... from anon, authenticated, service_role`); every grant is explicit (R6, R7, R11).
- Every new public table gets, in its own task: a fixture row in `rls.test.sql`; its policy verbs in the `rls.test.sql` verb `case` and its grant line in the `schema.test.sql` grant-matrix `case` (each only when it differs from the default; a table whose verbs or grants match an existing branch joins that branch's `in (...)` list; each branch returns the whole expected string, `service_role` included); fixture rows for clients A, B and C in `access.test.sql`; and, when assigned staff cannot read it, its name in `pg_temp.admin_only()` of `access.test.sql`. Every table has `created_at`, `updated_at` and the `set_updated_at` trigger, and every foreign key is covered by an index (`schema.test.sql` guards).
- Every new pgTAP file opens with `begin;`, `select plan(n);`, then the exact guard block `tests/unit/scripts/pgtap-guard.test.ts` checks (copy it from `supabase/tests/rls.test.sql`). Fixture ids go in temp table `fx` with `grant select on fx to authenticated` (and `service_role` where a test switches to it). Roles switch with `set local request.jwt.claims` and `set local role authenticated`, with the UUIDs of `rls.test.sql`: M owner `1111…`, M2 `2222…` (agency 2), O outsider `3333…`, S staff `4444…` (assigned to A), D admin `5555…`. aal2 is `{"sub": …, "aal": "aal2"}`. The service role is `set local request.jwt.claims = '{"role": "service_role"}'` then `set local role service_role`. The private schema is closed to API roles (`schema.test.sql` "private schema is closed to API roles"), so a test calls a `private.*` function as superuser with the actor's claims (`set local request.jwt.claims = …` then `reset role`), as `access.test.sql` does; a call with no user is `set local request.jwt.claims = '{}'`.
- Server actions validate with zod (`begin`), take the actor from the session (R20), and map database errors with `dbFailure` (code and message only). This plan's codes go into `CODE_MESSAGES` (Task 4).
- E2E: each spec has its own members with their own TOTP factors (R29, R32); `hydrated(page)` before the first fill or click; `workers: 1`; a `test.describe.serial` file runs whole, never with `-g`.
- Stage only the task's own files (`git add <paths>`), never `git add -A`. Logs carry codes and ids only.
- Money is integer cents; caps are whole units; months are the 1st, as a `date`.

## Error codes

| Code | Raised by | Message (`CODE_MESSAGES`) |
|---|---|---|
| PL001 | `private.require_module`, `private.module_row_guard`, `requireModule` | Not in your plan. This feature is off for this account. |
| PL002 | an `ai_messages` request at the cap (carry: 2b, 2d, engine) | This month's allowance is used up. More come on the 1st, or sooner if the plan changes. |
| PL003 | `client_internal_set` by an admin | Only an owner can mark an account as Trifecta's own. |

No CR code is added: CR001–CR035 are taken or reserved (CR026–CR031 for credit repair, paused). PL001–PL003 are used nowhere today, and the engine reserves WF, PY, EN and ZN. In `CODE_MESSAGES` they follow a comment line "Plans and entitlements codes (its plan's Error codes table)".

## Review Focus

1. **Off-plan work reaching the database by a path other than the page:** a direct REST write, a definer called by RPC, a server action posted directly, a tab left open across a downgrade. Expected: `PL001` or `42501`, rows hidden, nothing written. Tests: Task 2 pgTAP `a signed-in write is refused once the module is off`, `require_module refuses a module that is off`; Task 8 pgTAP `a direct write for a client without the lender hub is refused with PL001`, `a definer's write for a client without the lender hub is refused with PL001`, `package_check refuses a client without the lender hub with PL001`, `lender rows of a client without the lender hub are hidden`; Task 4 unit `requireModule throws the PL001 message when the module is off`; Task 8 unit `every gated action of lender_hub in <entry> calls requireModule` and `a lender action refuses with PL001 for a client without the lender hub`.
2. **A downgrade that deletes or an upgrade that does not restore.** Expected: rows kept and hidden, back on re-upgrade. A core delete (a task, contact, deal or vault document a hidden lender row points to) still works. Tests: Task 2 pgTAP `turning a module off deletes nothing`; Task 8 pgTAP `adding the lender hub shows the rows again`, `deleting a contact a hidden lender names still works`; Task 2 pgTAP `a foreign key's set null on a row whose module is off still runs`.
3. **Launch taking something away:** an existing client losing a module, an own account capped, an agency with no saved offer reading nothing, a plan or tier saved before this feature. Expected: own accounts for the `funding` and `credit-repair` clients (FR70; Trifecta AI Agency is marked by an owner, PL6), everyone else on Complete with the GoHighLevel defaults, AI never capped for own accounts. Tests: Task 2 pgTAP `the launch backfill …` (three), `an agency with no saved offer reads the default`, `a plan saved without includes reads the default`, `a tier saved without a price reads the default price`; Task 1 unit `offerSetup fills an offer saved before this feature`; Task 3 pgTAP `an own account is counted and never capped`.
4. **AI use at the edges:** exactly at the cap, two requests for the last unit, the month turning over in the client's time zone (not UTC), an AI tier change mid-month, no AI tier, an unregistered metric. Expected: the §7.2 answers, never more than the cap. Tests: Task 3 pgTAP (each named there); integration `two takes at once for the last unit: one ok, one limit`.
5. **Plan contents in odd shapes:** `includes` not a list, a cap missing for one metric, a core key in `includes` or add-ons, a repeated add-on, an unknown AI tier, a planned or AI module offered as a one-module add-on, a live module sold on a line the plan does not include. Expected: SQL falls back to the default per part; zod and `client_plan_set` refuse the rest with plain messages. Tests: Task 2 pgTAP `includes that is not a list reads the default`, `a missing cap takes its default`, `a core module is not an add-on`, `an add-on is listed once`, `an unknown AI tier is refused`; Task 1 unit `a plan cannot list a core module`, `offerSaveProblems flags a live module line the plan does not include`; Task 6 unit `a planned module is refused as an add-on before any call`, `an AI module is refused as a one-module add-on`.

---

## Task map

| Task | Builds (spec) | Type |
|---|---|---|
| 1 | Module registry with GR defaults, AI tiers, offer shape (§4, §5.1, §5.3, §7.1) | logic |
| 2 | `client_plans`, the resolver and module rule, plan functions, launch backfill (§6, §9.1, §10, §12) | DB |
| 3 | AI usage meter and `client_entitlements` (§7.2, §9.1) | DB + integration |
| 4 | Entitlements in the app: helper, codes, locked page, usage notice, sidebar (§7.3, §8, §9.2, §9.3) | logic + UI |
| 5 | Plans and prices: includes, the AI tier per plan, add-on prices, the AI add-on (§5.2) | UI |
| 6 | The Plan tab, fee following the plan, caps on Billing (§6.2, §10) | UI |
| 7 | New client on a plan, and from a proposal option (§6.3, §11) | UI |
| 8 | The lender hub as the first gated module (§9.4) | DB + UI |
| 9 | Demo, go-live and the final gate (§15) | script + docs |

## File Structure

```
src/lib/proposals/modules.ts                    T1  automations, white_label and the FR79 keys, ghl
src/lib/plans/setup.ts                          T1  pure: core, metrics, AI tiers, defaults, offerSetup, fees, usage, hasModule, visibleNav
src/lib/proposals/offer.ts                      T1  plan includes and ai_tier, addons (modules, ai); offerSaveProblems
src/lib/plans/entitlements.ts                   T4  server-only: getEntitlements, loadEntitlements, moduleOn, requireModule
src/components/{not-in-plan,usage-notice}.tsx   T4
src/components/offer-form.tsx, src/lib/actions/offer.ts, src/lib/proposals/load.ts           T5
src/lib/actions/plans.ts, src/components/client-plan-form.tsx                                T6
src/app/(app)/clients/[clientId]/settings/plan/page.tsx                                      T6
supabase/migrations/<stamp>_{plans_entitlements,usage_counters,lender_hub_gate}.sql          T2, T3, T8
supabase/tests/{plans_entitlements,usage,lender_hub_gate}.test.sql   NEW
supabase/tests/{rls,schema,access}.test.sql     guards, Tasks 2, 3, 8
tests/unit/plans/{setup,entitlements,module-guard}.test.ts, tests/unit/actions/plans.test.ts
tests/integration/usage.test.ts                 T3
tests/e2e/plans.spec.ts                         T4–T8 (one serial file, tests added per task); helpers in tests/e2e/users.ts
F's tests/unit/actions/{lenders,programs,submissions,money}.test.ts, tests/integration/{lenders,offers,funding-money,document-link}.test.ts   T8 (own-account fixtures)
```

---

### Task 1: Module registry with GR defaults, AI tiers and the offer shape

**Files:**
- Create: `src/lib/plans/setup.ts`, `tests/unit/plans/setup.test.ts`
- Modify: `src/lib/proposals/modules.ts`, `src/lib/proposals/offer.ts`, `tests/unit/proposals/modules.test.ts`, `tests/unit/proposals/offer.test.ts`, `tests/unit/proposals/build.test.ts`, every test or fixture that writes a `ModuleEntry` literal or a whole registry (`tests/fixtures/proposal.ts`; `npm run typecheck` lists them), and every test that reads `DEFAULT_OFFER` as having no prices (`npm test -- tests/unit/proposals` lists them: `build.test.ts` "a breakdown sends with no prices set", `offer.test.ts` `offerReady(DEFAULT_OFFER, "growth")` and "DEFAULT_OFFER holds the agreed terms and no price"). A test that checks a price value expects the FR72 price; a test that needs an offer without prices builds its own (`plans` with `monthly_cents` and `setup_cents` null) instead of using `DEFAULT_OFFER`, so the "Set your plan prices first" blocker stays tested. `offerReady(null, …)` stays `false`: a proposal still needs a saved offer.

**Interfaces:**
- Consumes: `MODULE_KEYS`, `MODULES`, `ModuleRegistry`, `isLive` (`modules.ts`); `PLAN_KEYS`, `PlanKey`, `OfferPlan`, `AgencyOffer`, `offerSchema`, `offerFormSchema`, `toOfferForm`, `DEFAULT_OFFER`, `OFFER_HELP`, `MAX_PRICE_CENTS` (`offer.ts`).
- Produces (`modules.ts`):
  - `ModuleEntry` gains `ghl: "included" | "ai" | "extra"`, with the spec §4.1 values and a comment on each naming its GR section (`attribution`: "not in GR §6's list; FR64 and pricing.md §4 put basic reports in every package").
  - `MODULE_KEYS` gains `"automations"` right after `"crm"`; entry `{ name: "Workflows and automations", roadmap: "the automation engine", status: "planned", delivered_on: null, evidence: null, ghl: "included" }`.
  - `MODULE_KEYS` gains, right after `"integrations"`, the GoHighLevel-included keys FR79 adds (names [A], preflight R3), each `{ status: "planned", delivered_on: null, evidence: null, ghl: "included" }`: `courses` (name "Courses and membership content", roadmap "courses and membership content"; GR §6 "courses"), `communities` ("Communities", "communities"; GR §6 "communities"), `affiliates` ("Affiliate manager", "the affiliate manager"; GR §6's client portal "affiliate features"), `online_store` ("Online store", "the online store"; FR79), `gift_cards` ("Gift cards", "gift cards"; FR79). `billing`'s GR comment drops "courses, communities".
  - `MODULE_KEYS` gains `"white_label"` at the end (FR74); entry `{ name: "White-label: your brand and web address in the app", roadmap: "white-label per client", status: "planned", delivered_on: null, evidence: null, ghl: "extra" }`. No default plan; its add-on price is seeded at $49 a month per location and $297 setup (FR81 decision 16). Planned, so no client can take it before it ships.
- Produces (`src/lib/plans/setup.ts`, pure, importable by client components):
  - `CORE_MODULE_KEYS = ["crm", "automations"] as const satisfies readonly ModuleKey[]`; `isCore(key: ModuleKey): boolean`.
  - `USAGE_METRICS` (frozen): `ai_messages: { unit: "message", label: "AI messages and drafts", clientLabel: "Written replies and drafts", atCap: "refuse" }`, `ai_voice_minutes: { unit: "minute", label: "AI receptionist minutes", clientLabel: "Receptionist minutes", atCap: "hand_off" }`; `type UsageMetric`; `USAGE_METRIC_KEYS`.
  - `AI_TIERS = ["growth", "unlimited"] as const`; `type AiTier`.
  - `type Price = { monthly_cents: number | null; setup_cents: number | null }`; `type PlanContents = { monthly_cents: number | null; includes: ModuleKey[]; ai_tier: AiTier | null }`; `type AiTierSetup = { name: string; monthly_cents: number | null; includes: ModuleKey[]; caps: Record<UsageMetric, number | null> }`; `type OfferSetup = { plans: Record<PlanKey, PlanContents>; ai: Record<AiTier, AiTierSetup>; addon_prices: Partial<Record<ModuleKey, Price>> }`.
  - `DEFAULT_SETUP: Readonly<OfferSetup>`: the literal below (FR72 prices, caps and names; plan `includes` are the non-core `included` keys, tier `includes` the `ai` keys, both sorted).
  - `offerSetup(offer: Pick<AgencyOffer, "plans" | "addons">): OfferSetup`: a part the saved offer holds wins, even a blank one; a missing part takes its default (a plan's `includes` or `ai_tier`; a tier's `name`, `monthly_cents`, `includes`; caps and add-on prices key by key). A plan's `monthly_cents` is always the saved one (the schema requires the field).
  - `sellableAddons(registry: ModuleRegistry, setup: OfferSetup, plan: PlanKey): ModuleKey[]`: live, non-core, not in the plan's `includes`, not in either tier's `includes`, in `MODULE_KEYS` order.
  - `clientFeeCents(input: { planMonthly: number | null; locations: number; addons: readonly ModuleKey[]; addonPrices: Partial<Record<ModuleKey, Price>>; ownTierPrice: number | null; planTierPrice: number | null }): number | null`: `null` when `planMonthly` is null; else `max(1, locations) * (planMonthly + Σ add-on monthly_cents (none adds 0) + (ownTierPrice === null ? 0 : max(0, ownTierPrice - (planTierPrice ?? 0))))` (spec §10, FR73: every part is per location; Starter with AI Pro instead of AI Plus pays $47 more per location).
  - `clientCap(tierCap: number | null, locations: number): number | null`: `null` stays `null`; else `tierCap * max(1, locations)` (FR73). Used for display only; SQL computes the enforced cap the same way.
  - `defaultFeeChoice(current: number | null, oldFee: number | null, locations: number): "plan" | "keep"`: `"keep"` when `locations > 1` (FR81 decision 20: added locations are priced by hand until Plans and prices has an added-location price); else `"plan"` when `current` is null or 0 or equals `oldFee`; else `"keep"`.
  - `NEAR_SHARE = 0.8` [A]; `usageState(used: number, included: number | null): "ok" | "near" | "full"`.
  - `usageNotice(metric: UsageMetric, usage: { used: number; included: number | null }): string | null`: the spec §7.3 copy for `near` and `full`, numbers with thousands commas; `null` when `included` is null or 0 (no AI tier) or the state is `ok`.
  - `type Entitlements = { client_id: number; all: boolean; modules: ModuleKey[]; usage: Partial<Record<UsageMetric, { used: number; included: number | null }>> }`; `noEntitlements(clientId: number): Entitlements`.
  - `hasModule(ent: Entitlements | undefined, key: ModuleKey): boolean`: core, else `ent.all`, else listed; `undefined` gives core only.
  - `visibleNav<T extends { module?: ModuleKey }>(items: T[], ent: Entitlements | undefined): T[]`.
- Produces (`offer.ts`):
  - `OfferPlan` gains `includes?: ModuleKey[]` and `ai_tier?: AiTier | null`. `planSchema`: `includes` is a list of `MODULE_KEYS` without core keys ("Core modules are always included") and without repeats.
  - `SERVICE_KEYS = ["connection", "gated_connection", "content_service"] as const`; `type ServiceKey`.
  - `AgencyOffer` gains `addons: { modules: Partial<Record<ModuleKey, Price>>; ai: Partial<Record<AiTier, { name?: string; monthly_cents?: number | null; includes?: ModuleKey[]; caps?: Partial<Record<UsageMetric, number | null>> }>>; services: Partial<Record<ServiceKey, Price>> }`. Schema: `z.partialRecord`; prices use the existing `cents` rule (or `null`); module prices refuse core keys; tier names 1–40 characters; tier `includes` like a plan's; caps whole numbers 0–10,000,000 or `null` ("Use a whole number, or leave it blank for no cap"); the whole field defaults to `{ modules: {}, ai: {}, services: {} }`, so a row saved before this feature parses.
  - `DEFAULT_OFFER` becomes the FR72 offer (spec §5.3, values exactly as there; the comment "Renan sets every price: nothing here is a default price" becomes "FR72: pricing.md's approved launch prices; owners change them on Plans and prices"): per plan `name` as today, `monthly_cents` 49700 / 99700 / 229700, `setup_cents` 49700 / 149700 / 299700, the spec's usage and term texts, one group `{ title: "Your platform", lines: [{ module: "crm", title: "Your CRM, set up for your business type", what: "Contacts and pipelines built from your industry pack, kept up to date by us.", why: "Every lead and job in one place, without setting it up yourself.", monthly_cents: <the plan's monthly> }] }`, and `DEFAULT_SETUP.plans[key]`'s `includes` and `ai_tier`; `addons: { modules: DEFAULT_SETUP.addon_prices, ai: DEFAULT_SETUP.ai, services: { connection: { monthly_cents: 9700, setup_cents: 49700 }, gated_connection: { monthly_cents: 19700, setup_cents: null }, content_service: { monthly_cents: 49700, setup_cents: 19700 } } }`; `annual_discount_bp` 1667 (unchanged).
  - `OfferFormValues`: each plan gains `includes: string[]` and `ai_tier: string` ("" is none); the offer gains `addon_prices: Record<string, { monthly: string; setup: string }>` and `service_prices: Record<ServiceKey, { monthly: string; setup: string }>` ("" is none) and `ai: Record<AiTier, { name: string; monthly: string; includes: string[]; caps: Record<UsageMetric, string> }>` ("" cap is no cap). `toOfferForm` writes `offerSetup(...)`, so an old row's form shows the defaults; `offerFormSchema` round-trips.
  - `offerSaveProblems(offer: AgencyOffer, registry: ModuleRegistry): { path: (string | number)[]; message: string }[]`: one entry per plan line on a live non-core module that neither the plan's `includes` nor its AI tier's `includes` (after `offerSetup`) holds, at `["plans", key, "includes"]`, message `` `This plan has a line on ${registry[m].name} but does not include it. Tick it under What this plan includes, or remove the line.` ``. Not part of `offerSchema` (an old row must always read).
  - `OFFER_HELP` gains `includes` ("Ticked modules are on for every client on this plan. A module marked Coming soon is included when it ships; proposals never sell it before then."), `aiTier` ("An AI tier this plan includes, at no extra price."), `addonPrices` ("The flat monthly price per location of a module sold to one client on its own, and its one-time setup fee. The monthly price is added to that client's fee when the fee follows the plan."), `services` ("Work we do rather than a feature we switch on. Billed by hand."), `aiAddon` ("Sold like GoHighLevel's AI add-on: a flat monthly price per location, with a fair-use cap per location each month instead of a charge per use. Trifecta's own accounts are never capped.").

- [ ] **Step 1: Write the failing unit tests.**

```ts
// tests/unit/plans/setup.test.ts
// The same literal is pinned in supabase/tests/plans_entitlements.test.sql (Task 2): change both or neither.
const INCLUDED = ["affiliates", "attribution", "billing", "calendar", "campaigns", "communities", "courses", "gift_cards", "inbox", "integrations", "online_store", "website_forms"];
const PINNED = {   // FR72: docs/offers/pricing.md
  plans: {
    starter: { monthly_cents: 49700, includes: INCLUDED, ai_tier: "growth" },
    growth: { monthly_cents: 99700, includes: INCLUDED, ai_tier: "unlimited" },
    complete: { monthly_cents: 229700, includes: INCLUDED, ai_tier: "unlimited" },
  },
  ai: {
    growth: { name: "AI Plus", monthly_cents: 5000, includes: ["ai_agents"], caps: { ai_messages: 1500, ai_voice_minutes: 300 } },
    unlimited: { name: "AI Pro", monthly_cents: 9700, includes: ["ai_agents"], caps: { ai_messages: 5000, ai_voice_minutes: 1500 } },
  },
  addon_prices: { ai_agents: { monthly_cents: null, setup_cents: 49700 }, white_label: { monthly_cents: 4900, setup_cents: 29700 } },   // white_label: FR81 decision 16
};
test("the core is crm and automations", () => expect(CORE_MODULE_KEYS).toEqual(["crm", "automations"]));
test("the default setup is pinned", () => expect(DEFAULT_SETUP).toEqual(PINNED));
test("every plan includes each module GoHighLevel includes, and nothing else", () =>
  expect(DEFAULT_SETUP.plans.growth.includes).toEqual(MODULE_KEYS.filter((k) => MODULES[k].ghl === "included" && !isCore(k)).sort()));
test("both AI tiers include each module of GoHighLevel's AI add-on", () =>
  expect(DEFAULT_SETUP.ai.unlimited.includes).toEqual(MODULE_KEYS.filter((k) => MODULES[k].ghl === "ai").sort()));
test("DEFAULT_OFFER carries the approved launch prices and passes the offer schema", ...);   // 49700 / 99700 / 229700, setup 49700 / 149700 / 299700, annual_discount_bp 1667, services as specified; offerSchema.safeParse succeeds
test("offerSetup fills an offer saved before this feature", ...);        // saved plans with prices but no includes or ai_tier, addons {} → PINNED includes, tiers and addon_prices; saved monthly_cents kept
test("offerSetup keeps what was saved, even a blank, and fills only the missing parts", ...);   // ai.growth { caps: { ai_messages: null } } → { ai_messages: null, ai_voice_minutes: 300 }, price 5000; a saved ai_tier null stays null
test("Starter for 1 location with AI Pro instead of its AI Plus is $544.00", () =>
  expect(clientFeeCents({ planMonthly: 49700, locations: 1, addons: [], addonPrices: {}, ownTierPrice: 9700, planTierPrice: 5000 })).toBe(54400));
test("Starter for 2 locations with a $97.00 add-on is $1,188.00", () =>
  expect(clientFeeCents({ planMonthly: 49700, locations: 2, addons: ["lender_hub"], addonPrices: { lender_hub: { monthly_cents: 9700, setup_cents: null } }, ownTierPrice: null, planTierPrice: 5000 })).toBe(118800));
test("the same with AI Pro instead of AI Plus is $1,282.00: every part is per location", () =>
  expect(clientFeeCents({ planMonthly: 49700, locations: 2, addons: ["lender_hub"], addonPrices: { lender_hub: { monthly_cents: 9700, setup_cents: null } }, ownTierPrice: 9700, planTierPrice: 5000 })).toBe(128200));
test("caps are per location: AI Plus at 2 locations allows 3,000 replies; no cap stays no cap; no locations counts as one", () => {
  expect(clientCap(1500, 2)).toBe(3000);
  expect(clientCap(null, 2)).toBeNull();
  expect(clientCap(300, 0)).toBe(300);
});
test("no locations counts as one, an unpriced add-on and a tier below the plan's add nothing, no plan price gives null", () => {
  expect(clientFeeCents({ planMonthly: 49700, locations: 0, addons: ["lender_hub"], addonPrices: {}, ownTierPrice: 5000, planTierPrice: 9700 })).toBe(49700);
  expect(clientFeeCents({ planMonthly: null, locations: 2, addons: [], addonPrices: {}, ownTierPrice: 5000, planTierPrice: null })).toBeNull();
});
test.each([[1199, 1500, "ok"], [1200, 1500, "near"], [1500, 1500, "full"], [0, 0, "full"], [10_000, null, "ok"]])("usageState(%i, %s) is %s", (used, included, state) =>
  expect(usageState(used, included)).toBe(state));
test("usageNotice uses client words and says when more come", () => {
  expect(usageNotice("ai_messages", { used: 1200, included: 1500 })).toBe("Written replies and drafts: 1,200 of 1,500 used this month.");
  expect(usageNotice("ai_voice_minutes", { used: 300, included: 300 })).toBe("Receptionist minutes: all 300 for this month are used. Calls go to your usual line until the 1st, or sooner if the plan changes.");
  expect(usageNotice("ai_messages", { used: 0, included: 0 })).toBeNull();   // no AI tier: nothing to warn about
});
test("no client-team label or notice names AI or a tool", () => { /* every clientLabel and every usageNotice output at near and full: none matches /\b(AI|GPT|Claude|Anthropic|chatbot|GoHighLevel|HighLevel|Supabase|Vercel|CRM)\b/i */ });
test("hasModule: core always, own account everything, otherwise only what is listed", ...);   // undefined ent → crm true, calendar false
test("visibleNav drops items whose module is off and keeps items with no module", ...);
test("sellableAddons leaves out core, included, AI-tier and planned modules", ...);         // a registry copy with lender_hub live and ai_agents live
test.each([[null, 54400, 1, "plan"], [0, 54400, 1, "plan"], [49700, 49700, 1, "plan"], [45000, 49700, 1, "keep"], [0, null, 2, "keep"], [99400, 99400, 2, "keep"]])("defaultFeeChoice(%s, %s, %i) is %s", ...);   // more than one location: keep (FR81 decision 20)

// tests/unit/proposals/modules.test.ts (replaces "the ten module keys are exactly the ones the packs use" and its MODULE_KEYS.at(-1) pin)
test("every key a pack uses is a module key, and the keys no pack uses are the plan-only ones", ...);   // unused = ["automations", "courses", "communities", "affiliates", "online_store", "gift_cards", "white_label"], in MODULE_KEYS order
test("the FR79 keys are planned and GoHighLevel-included", ...);

// tests/unit/proposals/offer.test.ts (added)
test("a plan cannot list a core module", ...);                  // includes ["crm"] → "Core modules are always included"
test("an add-on price on a core module is refused", ...);
test("caps take blank as no cap and refuse a negative", ...);
test("an unknown AI tier on a plan is refused", ...);
test("a row saved before this feature still reads", ...);      // the existing stored fixture, no includes, ai_tier or addons → success
test("form values round-trip includes, the AI tier, add-on and service prices with setup fees, and the AI add-on", ...);
test("offerSaveProblems flags a live module line the plan does not include", ...);  // registry with lender_hub live; a Starter line on lender_hub
test("offerSaveProblems accepts a line on a module the plan's AI tier includes", ...);
```

- [ ] **Step 2: Run** `npm test -- tests/unit/plans tests/unit/proposals`. Expected: FAIL (`src/lib/plans/setup.ts` does not exist).
- [ ] **Step 3: Implement** the Interfaces. Add `ghl` (and the new keys) to every `ModuleEntry` literal and registry the typecheck reports, and update the tests that read `DEFAULT_OFFER` as the Files list says.
- [ ] **Step 4: Run** `npm test && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/plans/setup.ts src/lib/proposals/modules.ts src/lib/proposals/offer.ts tests/unit/plans/setup.test.ts tests/unit/proposals/modules.test.ts tests/unit/proposals/offer.test.ts tests/unit/proposals/build.test.ts <the test and fixture files the typecheck listed>`, then `git commit -m "feat(plans): module registry mapped to GoHighLevel's sub-account features, AI Plus and AI Pro with fair-use caps, approved launch prices in the offer"`.

---

### Task 2: `client_plans`, the resolver and module rule, plan functions and the launch backfill

**Files:**
- Create: `supabase/migrations/<stamp>_plans_entitlements.sql`, `supabase/tests/plans_entitlements.test.sql`
- Modify: `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `private.require_client_admin(bigint)`, `private.admin_client_ids()`, `private.accessible_client_ids()`, `private.agency_ids_with_role(text[])`, `private.audit(...)`, `private.set_updated_at()`, `private.audit_agency_offer()` (body in `20261009085602_team_audit_gaps.sql`), `agency_offer`, `client_billing`, `locations`.
- Produces (SQL):
  - `alter table public.agency_offer add column addons jsonb not null default '{}' check (jsonb_typeof(addons) = 'object' and octet_length(addons::text) <= 20000)`; `create or replace function private.audit_agency_offer()` with `'addons', new.addons` (and `old.addons`) in its before and after objects; grants restated.
  - Table `client_plans`: `client_id bigint primary key references clients on delete cascade`, `plan_key text check (plan_key in ('starter', 'growth', 'complete'))`, `addons text[] not null default '{}'` with check (no null element, `cardinality <= 30`, every element `~ '^[a-z][a-z0-9_]*$'`, none of `crm`, `automations`), `ai_tier text check (ai_tier in ('growth', 'unlimited'))`, `internal boolean not null default false`, `updated_by uuid references auth.users on delete set null` (indexed), timestamps and `set_updated_at`. Grants: `select` to `authenticated`; `select, insert, update, delete` to `service_role`. Policy select: `client_id = any (array(select private.admin_client_ids()))`. No write grant to `authenticated`.
  - `private.default_setup() returns jsonb` (immutable): the Task 1 literal (the twelve `included` keys with FR79's, and the `white_label` add-on price). Comment: "Same as DEFAULT_SETUP in src/lib/plans/setup.ts; GR §6–7, FR67, FR69, FR79; prices, caps and names from docs/offers/pricing.md (FR72, FR81)."
  - `private.offer_setup(p_agency_id bigint) returns jsonb` (stable definer): `{"plans": {<key>: {"monthly_cents", "includes", "ai_tier"}}, "ai": {<tier>: {"monthly_cents", "includes", "caps"}}, "addon_prices"}`. Per part: a plan's `monthly_cents` is the saved value (a number or `null`) when the plan is saved, else the default; its `includes` the saved array, else the default; its `ai_tier` the saved value when the key is present and is `null`, `"growth"` or `"unlimited"`, else the default; a tier's `monthly_cents` the saved value when the key is present (a number or `null`), else the default; its `includes` the saved array, else the default; its `caps` the default object overlaid with the saved one (a saved `null` stays `null`); `addon_prices` the default object overlaid with the saved `addons -> 'modules'` object, key by key. No row: the defaults, FR72 prices included.
  - `private.client_setup(p_client_id bigint) returns jsonb` (stable definer): `{"internal", "plan_key", "ai_tier", "modules", "caps", "fee_cents"}` per spec §9.1. `ai_tier` is the client's own, else its plan's. `modules` is the sorted, distinct union of the plan's `includes`, `addons` and the tier's `includes` (core is not listed). `caps`: an own account has `null` for every metric of the default caps; with a tier, each of the tier's `caps` times `greatest(1, <locations>)` (a `null` cap stays `null`; FR73); without, `0` for every metric. `fee_cents`: `null` without a plan or a plan price; else `greatest(1, <locations>) * (<plan price> + <each add-on's monthly_cents when it is a number> + <when the client's own ai_tier is set, greatest(0, own tier price - price of the plan's tier or 0)>)` (the `clientFeeCents` rule; every part per location, FR73). `null` for an unknown client.
  - `private.client_has_module(p_client_id bigint, p_module text) returns boolean` (stable definer): `true` for `crm` and `automations` (FR62; comment names `CORE_MODULE_KEYS`); otherwise `internal` or `modules ? p_module` from `client_setup`; `false` when that is null.
  - `private.module_client_ids(p_module text) returns setof bigint` (stable definer): `accessible_client_ids()` filtered by `client_has_module`. Grant execute to `authenticated` (policies run as the caller).
  - `private.require_module(p_client_id bigint, p_module text) returns void`: raises `PL001` with message `Not in your plan.` when off.
  - `private.module_row_guard() returns trigger` (definer): `before insert or update`, `tg_argv[0]` the key; raises `PL001` when `(select auth.uid()) is not null`, `pg_trigger_depth() = 1` and `client_has_module(new.client_id, tg_argv[0])` is false; else `return new`. A write another write set off (a foreign key's `on delete set null`, another table's trigger) passes, so a core delete never fails on a hidden row that points to what it deletes (FR62; preflight R2). The guard is a BEFORE trigger, so on a direct insert it answers `PL001` before the RLS check.
  - `public.client_plan_set(p_client_id bigint, p_plan_key text, p_addons text[], p_ai_tier text, p_use_plan_fee boolean) returns boolean` (definer): `require_client_admin` first; `22023` for a plan key outside the three (null included), an AI tier other than `null`, `growth`, `unlimited`, or add-ons that are null, hold a null, repeat, hold a core key, or break the pattern; locks the client row; upserts `client_plans` (add-ons sorted, `updated_by = auth.uid()`); audits, object type `client_plans`, object id the client id, only for what changed: `plan.assigned` (`{"plan_key"}` before and after), one `plan.addon_added` (`after {"module"}`) or `plan.addon_removed` (`before {"module"}`) per key, `plan.ai_tier_set` (`{"ai_tier"}` before and after); when `p_use_plan_fee` and `client_setup(...) ->> 'fee_cents'` is a number, upserts `client_billing.monthly_fee_cents` to it and returns `true`; else returns `false`.
  - `public.client_internal_set(p_client_id bigint, p_internal boolean) returns void` (definer): `require_client_admin`; `PL003` unless the caller owns the client's agency; upserts `internal`; audits `plan.internal_set` (`{"internal"}` before and after) only when it changed.
  - `private.backfill_client_plans() returns int`: for each client without a row inserts `internal = pack_key in ('funding', 'credit-repair')` (FR70, PL6: Trifecta Funding, Trifecta Credit Solutions; an owner marks Trifecta AI Agency with `client_internal_set`; migration 20261010215531 redefines the backfill and moves any `ai-agency` client the first backfill marked to Complete, not own) and `plan_key = case when internal then null else 'complete' end`, writes `plan.assigned` with `p_actor` null and `after {"plan_key", "internal"}`, returns the count. No grant. The migration ends with `select private.backfill_client_plans();`.

- [ ] **Step 1: Write the failing pgTAP test** `plans_entitlements.test.sql`. Fixtures (superuser): agency 1 (M owner, D admin, S staff assigned to A) with clients A (no pack, 2 locations), F (`pack_key 'funding'`), K (`pack_key 'credit-repair'`) and T (`pack_key 'ai-agency'`); agency 2 (M2) with C; then the backfill (first assertion); then client A0 (agency 1, created after the backfill, no row). Agency 1's `agency_offer`: `growth` `{"monthly_cents": 29700, "includes": ["calendar"], "ai_tier": null}`, `complete` `{"monthly_cents": 100000, "ai_tier": "growth"}`, `starter` saved with `"monthly_cents": null` and no `includes` or `ai_tier`; `addons` `{"modules": {"lender_hub": {"monthly_cents": 9700, "setup_cents": null}}, "ai": {"growth": {"caps": {"ai_messages": 10}}}}`. Agency 2 has no offer row.

```sql
select is(private.backfill_client_plans(), 5, 'the launch backfill writes one row per client without one');
select is(private.backfill_client_plans(), 0, 'the launch backfill has nothing left to do on its second run');
select is((select array_agg(client_id order by client_id) from client_plans where internal), (select array(select x from unnest(array[f, k]) x order by x) from fx), 'the launch backfill makes only the funding and credit-repair clients own accounts');
select is((select row(plan_key, internal)::text from client_plans where client_id = (select a from fx)), '(complete,f)', 'the launch backfill puts every other client on Complete');
select is((select count(*) from audit_log where action = 'plan.assigned' and actor_user_id is null), 5::bigint, 'the launch backfill audits each client as the system');
select is(private.default_setup(), '<the PINNED literal of Task 1, as jsonb>'::jsonb, 'the default setup is pinned');
select is(private.offer_setup((select ag1 from fx)) -> 'plans' -> 'starter' -> 'includes', private.default_setup() -> 'plans' -> 'starter' -> 'includes', 'a plan saved without includes reads the default');
select is(private.offer_setup((select ag1 from fx)) -> 'ai' -> 'growth' -> 'caps', '{"ai_messages": 10, "ai_voice_minutes": 300}'::jsonb, 'a missing cap takes its default');
select is((private.offer_setup((select ag1 from fx)) -> 'ai' -> 'growth' ->> 'monthly_cents')::int, 5000, 'a tier saved without a price reads the default price');
select is(private.offer_setup((select ag2 from fx)) -> 'plans', private.offer_setup(null) -> 'plans', 'an agency with no saved offer reads the default');
select is((private.offer_setup((select ag2 from fx)) -> 'plans' -> 'starter' ->> 'monthly_cents')::int, 49700, 'an agency with no saved offer reads the approved launch prices');
-- superuser: agency 1 complete.includes := '"calendar"'
select is(private.offer_setup((select ag1 from fx)) -> 'plans' -> 'complete' -> 'includes', private.default_setup() -> 'plans' -> 'complete' -> 'includes', 'includes that is not a list reads the default');
select ok(private.client_has_module((select a0 from fx), 'crm') and private.client_has_module((select a0 from fx), 'automations'), 'the core is on for a client with no plan');
select ok(not private.client_has_module((select a0 from fx), 'calendar'), 'nothing else is on without a plan');
select ok(private.client_has_module((select f from fx), 'lender_hub') and private.client_has_module((select f from fx), 'ai_agents'), 'an own account has every module');
-- as D (aal2)
select is(client_plan_set((select a from fx), 'growth', '{}', null, true), true, 'an admin puts A on Growth and the fee follows the plan');
select is((select monthly_fee_cents from client_billing where client_id = (select a from fx)), 59400::bigint, 'Growth at $297.00 for 2 locations is $594.00');
select ok(private.client_has_module((select a from fx), 'calendar') and not private.client_has_module((select a from fx), 'inbox'), 'a plan turns on what it includes, and only that');
select is(client_plan_set((select a from fx), 'growth', '{lender_hub}', 'growth', true), true, 'an admin adds the lender hub and AI Plus');
select is((select monthly_fee_cents from client_billing where client_id = (select a from fx)), 88800::bigint, 'Growth at $297.00, a $97.00 add-on and AI Plus on a plan without a tier, for 2 locations, is 2 x $444.00 = $888.00');
select ok(private.client_has_module((select a from fx), 'lender_hub'), 'an add-on turns its module on');
select ok(private.client_has_module((select a from fx), 'ai_agents'), 'the AI tier turns its modules on');
select is((select array_agg(action order by id) from audit_log where client_id = (select a from fx) and actor_user_id is not null and action like 'plan.%'), '{plan.assigned,plan.addon_added,plan.ai_tier_set}', 'plan, add-on and AI tier changes are audited');
select is((select after from audit_log where action = 'plan.addon_added' order by id desc limit 1), '{"module": "lender_hub"}'::jsonb, 'the audit row holds the key only');
-- superuser: client_billing fee of A := 12345
select is(client_plan_set((select a from fx), 'starter', '{lender_hub}', 'growth', false), false, 'keeping the fee returns false');
select is((select monthly_fee_cents from client_billing where client_id = (select a from fx)), 12345::bigint, 'keeping the fee leaves it as it was');
select is(client_plan_set((select a0 from fx), 'starter', '{}', null, true), false, 'a plan saved without a price leaves the fee alone, though the default has one');
select is(client_plan_set((select a0 from fx), 'complete', '{}', 'unlimited', true), true, 'a client takes AI Pro on a plan that includes AI Plus');
select is((select monthly_fee_cents from client_billing where client_id = (select a0 from fx)), 104700::bigint, 'a tier above the plan''s adds only the difference: $1,000.00 + ($97.00 - $50.00)');
select throws_ok($$select client_plan_set((select a from fx), 'gold', '{}', null, false)$$, '22023', null, 'an unknown plan is refused');
select throws_ok($$select client_plan_set((select a from fx), 'growth', '{}', 'gold', false)$$, '22023', null, 'an unknown AI tier is refused');
select throws_ok($$select client_plan_set((select a from fx), 'growth', '{crm}', null, false)$$, '22023', null, 'a core module is not an add-on');
select throws_ok($$select client_plan_set((select a from fx), 'growth', '{lender_hub,lender_hub}', null, false)$$, '22023', null, 'an add-on is listed once');
select throws_ok($$select client_internal_set((select a from fx), true)$$, 'PL003', null, 'an admin cannot mark an own account');
-- as S (aal2)
select throws_ok($$select client_plan_set((select a from fx), 'growth', '{}', null, false)$$, 'CR007', null, 'staff cannot change a plan');
select is((select count(*) from client_plans), 0::bigint, 'staff read no plan');
-- as M2 (aal2)
select throws_ok($$select client_plan_set((select a from fx), 'growth', '{}', null, false)$$, '42501', null, 'another agency cannot reach A');
-- as M (aal2)
select lives_ok($$select client_internal_set((select a0 from fx), true)$$, 'an owner marks an own account');
select is((select after from audit_log where action = 'plan.internal_set' order by id desc limit 1), '{"internal": true}'::jsonb, 'the own-account change is audited');
-- superuser with M's claims (aal2): the private schema is closed to API roles
select is(array(select private.module_client_ids('lender_hub') order by 1), (select array(select x from unnest(array[a, f, k, t]) x order by x) from fx), 'module_client_ids lists the reachable clients where the module is on');
-- superuser with M's claims at aal1
select is(array(select private.module_client_ids('lender_hub')), '{}'::bigint[], 'no client without MFA');
-- superuser: create temp table gated (client_id bigint) with trigger module_row_guard('lender_hub'); grant insert on gated to authenticated
-- as M (aal2)
select lives_ok($$insert into gated values ((select a from fx))$$, 'a write passes while the module is on');
-- as D: client_plan_set(A, 'starter', '{}', 'growth', false); as M:
select throws_ok($$insert into gated values ((select a from fx))$$, 'PL001', null, 'a signed-in write is refused once the module is off');
-- superuser, no user: set local request.jwt.claims = '{}'
select lives_ok($$insert into gated values ((select a from fx))$$, 'a job without a user still writes');
select is((select count(*) from gated), 2::bigint, 'turning a module off deletes nothing');
-- superuser with M's claims (aal2)
select throws_ok($$insert into gated values ((select a from fx))$$, 'PL001', null, 'a signed-in write through a definer is refused');
-- superuser: create temp table gated_parent (id int primary key); gated gains a column parent int references gated_parent on delete set null;
-- one gated row of A points to parent 1 (written with no user); then, with M's claims:
select lives_ok($$delete from gated_parent where id = 1$$, 'a foreign key''s set null on a row whose module is off still runs');
select throws_ok($$select private.require_module((select a from fx), 'lender_hub')$$, 'PL001', null, 'require_module refuses a module that is off');
-- catalog
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r) from unnest(array['public.client_plan_set(bigint,text,text[],text,boolean)', 'public.client_internal_set(bigint,boolean)']) f, unnest(array['anon', 'authenticated']) r), array[false, true, false, true], 'the plan functions are for authenticated only');
select is((select count(*) from unnest(array['private.default_setup()', 'private.offer_setup(bigint)', 'private.client_setup(bigint)', 'private.client_has_module(bigint,text)', 'private.require_module(bigint,text)', 'private.module_row_guard()', 'private.backfill_client_plans()']) f, unnest(array['anon', 'authenticated']) r where has_function_privilege(r, f, 'execute')), 0::bigint, 'the private helpers are not executable by API roles');
```

- [ ] **Step 2: Extend the guards** (Global Constraints): `client_plans` joins the `rls.test.sql` verb list that answers `'SELECT'` and the `schema.test.sql` grant list that answers `'authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE'` (no new branch); its `rls.test.sql` fixture row `insert into client_plans (client_id, internal) select id, true from clients` (own accounts, so every later gated table stays visible in the per-table loops); `access.test.sql` rows for A, B and C the same way; `pg_temp.admin_only()` gains `client_plans`; the `rls.test.sql` definer-helper lists gain `private.module_client_ids(text)` (expected privileges `false, true` added, count up by one).
- [ ] **Step 3: Run** `npx supabase db reset && npm run test:db`. Expected: FAIL (`client_plan_set` does not exist).
- [ ] **Step 4: Implement** the migration per the Interfaces.
- [ ] **Step 5: Run** `npx supabase db reset && npm run test:db`, then `npm run gen:types && npm run typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `git add supabase/migrations/*_plans_entitlements.sql supabase/tests/plans_entitlements.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql src/lib/database.types.ts`, then `git commit -m "feat(db): client plans, add-ons, AI tiers and own accounts; one resolver with GoHighLevel defaults, row guard, audited plan changes, launch backfill"`.

---

### Task 3: AI usage meter and `client_entitlements`

**Files:**
- Create: `supabase/migrations/<stamp>_usage_counters.sql`, `supabase/tests/usage.test.sql`, `tests/integration/usage.test.ts`
- Modify: `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Task 2's `client_plans`, `private.client_setup`, `private.client_has_module`, `private.accessible_client_ids()`; `clients.timezone`; `tests/integration/db.ts` (`localAdmin()`). The pgTAP calls to `private.usage_take` and `private.usage_month` run as superuser (Global Constraints).
- Produces (SQL):
  - Table `usage_counters`: `client_id bigint not null references clients on delete cascade`, `metric text not null check (metric ~ '^[a-z][a-z0-9_]*$')`, `month date not null check (extract(day from month) = 1)`, `used bigint not null default 0 check (used >= 0)`, timestamps and `set_updated_at`; primary key `(client_id, metric, month)`. Grants: `select` to `authenticated`; all four to `service_role`. Policy select: `admin_client_ids()`.
  - `private.usage_month(p_client_id bigint, p_at timestamptz default now()) returns date`: `date_trunc('month', p_at at time zone c.timezone)::date`.
  - `private.usage_take(p_client_id bigint, p_metric text, p_qty int, p_always boolean) returns text` (definer, no grant): `22023` for a quantity outside 1–100,000 or a metric that breaks the pattern; `42501` for an unknown client. Ensures the counter row (`on conflict do nothing`), then reads it `for update`. Cap: `client_setup(...) -> 'caps' -> metric` (a JSON `null` is no cap; a missing metric is 0). Own account, no cap, or `used + qty <= cap`: add, `'ok'`. Beyond: add only when `p_always`; `'limit'`.
  - `public.usage_take(p_client_id bigint, p_metric text, p_qty int, p_always boolean default false) returns text`: calls the private one; `service_role` only.
  - `public.client_entitlements(p_client_ids bigint[]) returns table (client_id bigint, all_modules boolean, modules text[], usage jsonb)` (stable definer): the listed ids the caller reaches (`accessible_client_ids()`), or every listed id that exists when `(select auth.role()) = 'service_role'`. `all_modules` is `internal`; `modules` is core plus `client_setup(...) -> 'modules'`, sorted; `usage` has one entry per metric in `caps`: `{"used": this month's count or 0, "included": the client's cap (per location times locations)}`. Grant to `authenticated` and `service_role`.

- [ ] **Step 1: Write the failing tests.** pgTAP fixtures (`grant select on fx to authenticated, service_role`): agency 1 (M, D, S assigned to A) whose saved Growth plan has `"ai_tier": null` and whose saved AI Plus (`growth`) has `caps` `{"ai_messages": 10}`, with A (1 location) on Growth with its own `ai_tier 'growth'`, A2 (2 locations) the same, N on Growth with no own tier (so no AI tier at all), F an own account, Z in `Pacific/Kiritimati` (UTC+14); agency 2 (M2) with C.

```sql
select is(private.usage_take((select a from fx), 'ai_messages', 9, false), 'ok', 'within the cap is ok');
select is(private.usage_take((select a from fx), 'ai_messages', 1, false), 'ok', 'exactly at the cap is ok');
select is(private.usage_take((select a from fx), 'ai_messages', 1, false), 'limit', 'beyond the cap is the limit');
select is((select used from usage_counters where client_id = (select a from fx) and metric = 'ai_messages'), 10::bigint, 'a refused request is not counted');
select is(private.usage_take((select a from fx), 'ai_voice_minutes', 400, true), 'limit', 'minutes beyond the cap answer limit');
select is((select used from usage_counters where client_id = (select a from fx) and metric = 'ai_voice_minutes'), 400::bigint, 'minutes are counted anyway, because a call already happened');
select is(private.usage_take((select a2 from fx), 'ai_messages', 20, false), 'ok', 'the cap is per location: 2 locations allow 2 x 10');
select is(private.usage_take((select a2 from fx), 'ai_messages', 1, false), 'limit', 'and no more than 2 x 10');
select is(private.usage_take((select n from fx), 'ai_messages', 1, false), 'limit', 'a client without an AI tier gets no AI use');
select is(private.usage_take((select f from fx), 'ai_messages', 100000, false), 'ok', 'an own account is counted and never capped');
select is(private.usage_take((select a from fx), 'texts', 1, false), 'limit', 'an unregistered metric has no cap to use');
select throws_ok($$select private.usage_take((select a from fx), 'ai_messages', 0, false)$$, '22023', null, 'a quantity of 0 is refused');
select is(private.usage_month((select z from fx), '2026-10-31 23:30:00+00'), '2026-11-01'::date, 'the month follows the client''s time zone, not UTC');
select is(private.usage_month((select a from fx), '2026-10-31 23:30:00+00'), '2026-10-01'::date, 'a UTC client is still in October');
-- as D: client_plan_set(A, 'growth', '{}', 'unlimited', false) (AI Pro: 5,000)
select is(private.usage_take((select a from fx), 'ai_messages', 1, false), 'ok', 'a bigger AI tier mid-month raises the cap for the month so far');
-- as S (assigned to A, aal2)
select is((select usage -> 'ai_messages' from client_entitlements(array[(select a from fx)])), '{"used": 11, "included": 5000}'::jsonb, 'staff see usage and the cap, not prices');
select is((select count(*) from client_entitlements(array[(select a from fx), (select c from fx)])), 1::bigint, 'only clients the caller reaches are returned');
select is((select count(*) from usage_counters), 0::bigint, 'staff read no counter');
-- as M on F
select is((select row(all_modules, usage -> 'ai_messages' ->> 'included')::text from client_entitlements(array[(select f from fx)])), '(t,)', 'an own account has everything and no cap');
-- as service_role
select is((select count(*) from client_entitlements(array[(select a from fx), (select c from fx)])), 2::bigint, 'the service role reads any listed client');
select is(usage_take((select a from fx), 'ai_messages', 1), 'ok', 'the service role takes usage');
-- catalog
select is((select array_agg(has_function_privilege(r, 'public.usage_take(bigint,text,integer,boolean)', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r), array[false, false, true], 'usage_take is for the service role only');
select is((select array_agg(has_function_privilege(r, 'public.client_entitlements(bigint[])', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r), array[false, true, true], 'client_entitlements is for members and the service role');
```

```ts
// tests/integration/usage.test.ts (service role through tests/integration/db.ts)
test("two takes at once for the last unit: one ok, one limit", async () => { /* cap 10, counter at 9; Promise.all of two rpc("usage_take", { p_qty: 1 }) → sorted ["limit", "ok"]; counter 10 */ });
```

- [ ] **Step 2: Extend the guards:** `usage_counters` joins the same two lists as `client_plans` (verbs `'SELECT'`; grant `authenticated:SELECT` with the full `service_role` part); fixture rows in `rls.test.sql` and for A, B, C in `access.test.sql`; `pg_temp.admin_only()` gains `usage_counters`.
- [ ] **Step 3: Run** `npx supabase db reset && npm run test:db && npm run test:int -- tests/integration/usage.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** the migration.
- [ ] **Step 5: Run** the same, then `npm run gen:types && npm run typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `git add supabase/migrations/*_usage_counters.sql supabase/tests/usage.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql tests/integration/usage.test.ts src/lib/database.types.ts`, then `git commit -m "feat(db): AI use counted per client and month under a row lock against the AI tier's fair-use cap, and client_entitlements"`.

---

### Task 4: Entitlements in the app

**Files:**
- Create: `src/lib/plans/entitlements.ts`, `src/components/not-in-plan.tsx`, `src/components/usage-notice.tsx`, `tests/unit/plans/entitlements.test.ts`, `tests/e2e/plans.spec.ts`
- Modify: `src/lib/actions/common.ts`, `src/lib/shell.ts`, `src/app/(app)/layout.tsx`, `src/components/app-sidebar.tsx` (its `SidebarContent` also serves the top bar's mobile menu), `src/app/(app)/clients/[clientId]/layout.tsx`, `tests/unit/shell.test.ts`, `tests/unit/app-layout.test.ts`, `tests/e2e/users.ts`. `src/components/client-sections.tsx` is not touched here: no settings tab is gated by a module yet (Task 6 adds the Plan tab).

**Interfaces:**
- Consumes: Task 1's `Entitlements`, `noEntitlements`, `hasModule`, `visibleNav`, `usageNotice`, `USAGE_METRIC_KEYS`; Task 3's `client_entitlements`; `createServerSupabase`, `getClient`, `getAgencyRole`, `getMemberRoles` (`src/lib/data/load.ts`), `fail` (`src/lib/actions/result.ts`), `CODE_MESSAGES`.
- Produces:
  - `CODE_MESSAGES` gains `PL001`, `PL002`, `PL003` (the Error codes table).
  - `src/lib/plans/entitlements.ts` (`import "server-only"`): `loadEntitlements(supabase: Supabase, clientIds: number[]): Promise<Map<number, Entitlements>>` (one `rpc("client_entitlements")`; a failed call logs the code and returns an empty map, so gated items stay hidden); `getEntitlements = cache(async (clientId: number): Promise<Entitlements>)` (`noEntitlements` when no row); `moduleOn(clientId: number, key: ModuleKey): Promise<boolean>`; `requireModule(clientId: number, key: ModuleKey): Promise<void>` throws `fail(CODE_MESSAGES.PL001)`.
  - `SidebarClient` gains `entitlements?: Entitlements`; the (app) layout fills it from `loadEntitlements` for the listed clients, and a load that throws is caught as `getMemberRoles` is (the code is logged; every client keeps only its core items). The sidebar's `Item` gains `module?: ModuleKey`; client items pass through `visibleNav` with the current client's entitlements.
  - `NotInPlan({ clientId, canChange }: { clientId: number; canChange: boolean })`: the spec §8 copy word for word; `canChange` adds the link "Change the plan" to `/clients/<id>/settings/plan`, else the sentence "An owner or admin of your agency can add it." Heading level 1 with `page-title`.
  - `UsageNotice({ usage }: { usage: Entitlements["usage"] })`: one `role="status"` line per metric where `usageNotice` returns text, in `USAGE_METRIC_KEYS` order; nothing otherwise. Rendered by the client layout above `{children}`.
  - `tests/e2e/users.ts`: `putOnPlan(clientId: number, setup: { plan_key?: "starter" | "growth" | "complete" | null; addons?: string[]; ai_tier?: "growth" | "unlimited" | null; internal?: boolean }): Promise<void>` (service-role upsert of `client_plans`); `useAllowance(clientId: number, metric: string, quantity: number): Promise<void>` (service-role `rpc("usage_take", { p_client_id, p_metric, p_qty, p_always: true })`).

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/plans/entitlements.test.ts (fake-supabase)
test("requireModule throws the PL001 message when the module is off", ...);   // client_entitlements → modules ["automations","crm"]; key "calendar"
test("requireModule passes an own account for any module", ...);              // all_modules true
test("loadEntitlements maps rows by client and returns an empty map when the call fails", ...);
test("moduleOn is true for a core key without asking the database", ...);
// tests/unit/shell.test.ts (added)
test("a client item with a module is hidden when the client's plan lacks it", ...);
// tests/unit/app-layout.test.ts (mocks @/lib/plans/entitlements, which imports server-only; the Supabase mock has no rpc)
test("a failed entitlements read leaves the sidebar with core client items only", ...);
// tests/e2e/plans.spec.ts (describe.serial; its own agency from createMemberInEmptyAgency plus addMemberToAgency, as proposals.spec.ts,
// so its Plans and prices edits reach no other spec; owner M and staff S on a client of that agency, each with TOTP)
test("a client with no plan keeps its contacts, pipelines and settings", async ({ page }) => { /* putOnPlan(id, { plan_key: null }); staff opens Contacts and Pipelines, both render */ });
test("staff see the near-cap notice in client words", async ({ page }) => { /* putOnPlan(starter: AI Plus by default); useAllowance(id, "ai_messages", 1200) → "Written replies and drafts: 1,200 of 1,500 used this month." */ });
test("at the cap the notice says when more come", async ({ page }) => { /* useAllowance to 1,500 → "… all 1,500 for this month are used. More come on the 1st, or sooner if the plan changes." */ });
test("a client without an AI tier sees no notice", async ({ page }) => { /* putOnPlan(id, { plan_key: null }): no plan, so no tier and caps of 0 */ });
```

- [ ] **Step 2: Run** `npm test -- tests/unit/plans tests/unit/shell.test.ts tests/unit/app-layout.test.ts` and `npx playwright test tests/e2e/plans.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/plans/entitlements.ts src/components/not-in-plan.tsx src/components/usage-notice.tsx src/lib/actions/common.ts src/lib/shell.ts "src/app/(app)/layout.tsx" src/components/app-sidebar.tsx "src/app/(app)/clients/[clientId]/layout.tsx" tests/unit/plans/entitlements.test.ts tests/unit/shell.test.ts tests/unit/app-layout.test.ts tests/e2e/plans.spec.ts tests/e2e/users.ts`, then `git commit -m "feat(plans): entitlement helper for pages and actions, Not in your plan page, usage notice, sidebar items by module"`.

---

### Task 5: Plans and prices: what each plan includes, the AI tier per plan, add-on prices, the AI add-on

**Files:**
- Modify: `src/components/offer-form.tsx`, `src/lib/actions/offer.ts`, `src/lib/proposals/load.ts`, `tests/unit/proposals/offer-form.test.ts`, `tests/unit/actions/offer.test.ts`, `tests/e2e/plans.spec.ts`

**Interfaces:**
- Consumes: Task 1's form values, `offerSaveProblems`, `OFFER_HELP` lines, `isCore`, `USAGE_METRICS`, `AI_TIERS`, `moduleStatusText`; Task 2's `agency_offer.addons`.
- Produces:
  - `loadOfferState` selects `addons` too.
  - `saveAgencyOffer` upserts `addons`, and after the schema passes returns `offerSaveProblems` as field errors (no write) with the overall error "Check the highlighted fields."
  - On each plan card, after its lines: fieldset "What this plan includes" (core modules as text "Always included"; one checkbox per other module, label the module name plus "Coming soon" for a planned one; help `OFFER_HELP.includes`) and a select "AI tier included" (None and the two tier names; help `OFFER_HELP.aiTier`). After the plans: card "Add-ons" (per non-core module a monthly price and a setup fee, "Coming soon" beside planned ones, help `OFFER_HELP.addonPrices`), card "AI add-on" (per tier: display name, "Monthly, per location", a checkbox per non-core module for what it includes, a whole-number cap per location for each metric labelled with its agency label, blank for no cap; help `OFFER_HELP.aiAddon`) and card "Services" (per `SERVICE_KEYS` entry, labelled "Outside software connection, each system", "Connection to a gated system", "Content done for you", a monthly price and a setup fee; help `OFFER_HELP.services`). Every field is editable by owners and read-only for admins, as today.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/actions/offer.test.ts (added)
test("saves addons with the plans", ...);                                  // upsert payload holds addons { modules: { lender_hub: 9700 }, ai: { growth: { … } } }
test("refuses a save whose plan sells a live module it does not include", ...);  // registry with lender_hub live; field error at plans.starter.includes; no upsert
// tests/unit/proposals/offer-form.test.ts (added)
test("core modules show Always included with no checkbox", ...);
test("a planned module's checkbox says Coming soon", ...);
test("with nothing saved, the page shows the approved launch prices: Starter $497.00, Growth $997.00, Complete $2,297.00, AI Plus $50.00, AI Pro $97.00", ...);
// tests/e2e/plans.spec.ts (added; owner M, admin D)
test("an owner unticks Calendar from Starter, renames AI Pro, lowers a cap, prices an add-on with its setup fee and a service, and they stay after a reload", async ({ page }) => { /* … then the Audit log shows "Changed plans and prices" */ });
test("changing a plan's price leaves an existing client's fee as it was", async ({ page }) => { /* putOnPlan + fee $497.00 on Billing; owner sets Starter to $547.00; the client's Billing still shows $497.00 and "Plan price now: $547.00" */ });
test("an admin sees what each plan includes and the AI add-on, read-only", async ({ page }) => { /* controls disabled */ });
```

- [ ] **Step 2: Run** `npm test -- tests/unit/actions/offer.test.ts tests/unit/proposals/offer-form.test.ts` and `npx playwright test tests/e2e/plans.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npx playwright test tests/e2e/proposals.spec.ts` (Plans and prices still saves and previews), `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/components/offer-form.tsx src/lib/actions/offer.ts src/lib/proposals/load.ts tests/unit/proposals/offer-form.test.ts tests/unit/actions/offer.test.ts tests/e2e/plans.spec.ts`, then `git commit -m "feat(plans): Plans and prices sets what each plan includes, its AI tier, add-on prices and the two-tier AI add-on with fair-use caps"`.

---

### Task 6: The Plan tab, the fee following the plan, caps on Billing

**Files:**
- Create: `src/lib/actions/plans.ts`, `src/components/client-plan-form.tsx`, `src/app/(app)/clients/[clientId]/settings/plan/page.tsx`, `tests/unit/actions/plans.test.ts`
- Modify: `src/components/client-sections.tsx` (tab "Plan" after "Billing", same rule), `src/app/(app)/clients/[clientId]/settings/billing/page.tsx`, `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`, `tests/e2e/plans.spec.ts`, `tests/e2e/users.ts`

**Interfaces:**
- Consumes: Task 1's `offerSetup`, `sellableAddons`, `clientFeeCents`, `defaultFeeChoice`, `USAGE_METRICS`, `AI_TIERS`; Task 2's `client_plan_set`, `client_internal_set`, `client_plans`; Task 3's `client_entitlements`; Task 4's `getEntitlements`; `loadOffer`, `getClient`, `getAgencyRole`, `canManageBilling`, `begin`, `attempt`, `dbFailure`, `recordId`.
- Produces:
  - `setClientPlan(input: { client_id: number; plan_key: PlanKey; addons: ModuleKey[]; ai_tier: AiTier | null; fee: "plan" | "keep" }): Promise<ActionResult<{ client_id: number; fee_set: boolean }>>` (`"use server"`): before any call, zod refuses a core key ("Core modules are always included"), a key in either AI tier ("This comes with an AI tier, not on its own."), and any other key outside `sellableAddons(MODULES, offerSetup(offer), plan_key)` ("This module cannot be added yet."); `rpc("client_plan_set")`; `revalidatePath("/", "layout")`; errors through `dbFailure(error, "change the plan")`.
  - `setClientInternal(input: { client_id: number; internal: boolean }): Promise<ActionResult<{ client_id: number }>>`: `rpc("client_internal_set")`; `PL003` maps through `CODE_MESSAGES`; `revalidatePath("/", "layout")`.
  - Page `/clients/<id>/settings/plan` (title "Plan"): `notFound()` unless `canManageBilling(roles, client.agency_id)`. Shows the spec §6.2 groups; the add-on list is `sellableAddons(...)` plus each planned non-core module the plan lacks, shown with "Coming soon" and no checkbox. AI add-on radio: "None" (or "Included in the plan: <tier name>" when the plan includes one) and each tier with its price. A tier above the plan's shows "<tier> instead of <plan's tier>: $47.00 more a month per location" (the difference, FR73). One-time setup: the plan's and each new add-on's setup fee, shown for billing by hand. Fee radio "Set the monthly fee to the plan price ($544.00)" / "Keep the current fee ($497.00)", chosen at first by `defaultFeeChoice(current fee, the fee the old setup made, the client's locations)`; with no plan price: "This plan has no price yet, so the fee stays as it is."; with more than one location, under the radio: "Added locations are priced by hand for now: record this client's fee on Billing." (FR81 decision 20). The own-account switch renders for owners only. "On now" lists each module with "Core", "In the plan", "Add-on", "AI tier", "Own account" or "Not in the plan"; a planned module the client has reads "In the plan, coming soon" (and so on for its other reasons), since nothing of it is usable yet.
  - Billing page (owners and admins) gains "Plan price now: $X" (from `clientFeeCents`, or "No plan price yet") and "AI use this month": per metric the agency label, used and the cap ("No cap" when null; "No AI tier" when 0).
  - `AUDIT_LABELS` gains `"plan.assigned": "Changed the plan"`, `"plan.addon_added": "Added an add-on"`, `"plan.addon_removed": "Removed an add-on"`, `"plan.ai_tier_set": "Changed the AI add-on"`, `"plan.internal_set": "Changed the own-account setting"`. In `tests/unit/audit/labels.test.ts` the five codes join `CODES` (the test pins the exact key set; the header comment names `client_plan_set`, `client_internal_set` and the launch backfill), and the label pattern allows a hyphen: `/^[A-Z][a-z]+ [a-zA-Z' -]+$/` ("add-on", "own-account"). The `SETTINGS_ACTION` count (21) is unchanged: `plan.*` rows show under all areas.
  - `tests/e2e/users.ts`: `saveOffer(agencyId: number, prices: { plans?: Partial<Record<PlanKey, number>>; addons?: Partial<Record<ModuleKey, number>> }): Promise<void>` (service-role upsert of `agency_offer` from `DEFAULT_OFFER` with those prices; each priced plan's lines are set to add up to its price, as the schema requires).

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/actions/plans.test.ts (fake-supabase)
test("sends the plan change for the session's client", ...);   // rpc client_plan_set { p_client_id: 7, p_plan_key: "growth", p_addons: ["lender_hub"], p_ai_tier: "growth", p_use_plan_fee: true }
test("a core module is refused before any call", ...);
test("a planned module is refused as an add-on before any call", ...);   // a planned extra key → "This module cannot be added yet."
test("an AI module is refused as a one-module add-on", ...);             // "ai_agents" → "This comes with an AI tier, not on its own."
test("staff get the owners-and-admins message", ...);          // CR007 → CODE_MESSAGES.CR007
test("an admin marking an own account gets the owner message", ...);   // PL003
// tests/unit/audit/labels.test.ts (added; CODES and the label pattern as the Interfaces say)
test("plan actions read in words", ...);
// tests/e2e/plans.spec.ts (added; admin D, staff S, owner M)
test("an admin puts a client on Starter with the lender hub add-on and AI Pro, and the fee follows the plan", async ({ page }) => { /* saveOffer: defaults plus a lender hub add-on at $97.00; 1 location → "AI Pro instead of AI Plus: $47.00 more a month per location"; Billing shows $641.00; Audit log shows "Changed the plan", "Added an add-on" and "Changed the AI add-on" */ });
test("keeping the fee is chosen at first when the fee was negotiated", async ({ page }) => { /* fee 450.00 → "Keep the current fee ($450.00)" checked */ });
test("staff see no Plan tab and get a 404 at its address", async ({ page }) => { /* "This page could not be found." */ });
test("only an owner sees the own-account switch", async ({ page }) => { /* D: absent; M: present */ });
```

- [ ] **Step 2: Run** `npm test -- tests/unit/actions/plans.test.ts tests/unit/audit` and `npx playwright test tests/e2e/plans.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/actions/plans.ts src/components/client-plan-form.tsx "src/app/(app)/clients/[clientId]/settings/plan/page.tsx" "src/app/(app)/clients/[clientId]/settings/billing/page.tsx" src/components/client-sections.tsx src/lib/audit/labels.ts tests/unit/actions/plans.test.ts tests/unit/audit/labels.test.ts tests/e2e/plans.spec.ts tests/e2e/users.ts`, then `git commit -m "feat(plans): Plan tab with plan, add-ons, AI tier, fee choice and own accounts; Billing shows the plan price and AI use against its caps"`.

---

### Task 7: New client on a plan, and from a proposal option

**Files:**
- Modify: `src/components/new-client-form.tsx`, `src/app/(app)/clients/new/page.tsx`, `src/lib/actions/clients.ts`, `src/components/proposal-section.tsx`, `src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx`, `tests/unit/actions/clients.test.ts`, `tests/e2e/plans.spec.ts`

**Interfaces:**
- Consumes: Task 2's `client_plan_set`; `PLAN_KEYS`, `loadOffer` (plan names); the proposal draft's `option_a`.
- Produces:
  - `createClientWithPack` input gains `planKey: PlanKey` (zod enum, "Choose a plan"); after `create_client_with_pack` it calls `rpc("client_plan_set", { p_client_id, p_plan_key, p_addons: [], p_ai_tier: null, p_use_plan_fee: true })`; the result becomes `{ clientId: number; planSet: boolean }`. A failed plan call logs its code and returns `planSet: false`; the form then opens `/clients/<id>/settings/plan` with the notice "The client was created, but its plan could not be set. Set it here." instead of the client page.
  - The New client form gains a required select "Plan" listing the three plans by their saved names, Starter chosen at first; `?plan=<key>` chooses another only when the key is in `PLAN_KEYS` (the `?pack=` rule; anything else is ignored).
  - `ProposalSection` gains `acceptPlans: { key: PlanKey; name: string }[]` (Option A's plan from the draft's `option_a`, then `starter`); once a version is sent it shows one link per entry, "Accepted? Create the client on <name>", to `/clients/new?plan=<key>`.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/actions/clients.test.ts (added)
test("a new client is put on its plan with the plan fee", ...);     // second rpc client_plan_set { p_plan_key: "starter", p_addons: [], p_ai_tier: null, p_use_plan_fee: true }
test("a failed plan call still returns the client, with planSet false", ...);
test("a plan outside the three is refused before any call", ...);
// tests/e2e/plans.spec.ts (added; owner M)
test("a new client from a proposal's Option A lands on Growth with the Growth fee", async ({ page }) => { /* send a proposal with Option A Growth; click "Accepted? Create the client on Growth"; Plan select shows Growth; create; Plan tab shows Growth; Billing shows the Growth price */ });
test("an unknown ?plan= is ignored and Starter stays chosen", async ({ page }) => { /* /clients/new?plan=gold */ });
```

- [ ] **Step 2: Run** `npm test -- tests/unit/actions/clients.test.ts` and `npx playwright test tests/e2e/plans.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npx playwright test tests/e2e/clients-contacts.spec.ts tests/e2e/proposals.spec.ts` (client creation and proposals still pass), `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/components/new-client-form.tsx "src/app/(app)/clients/new/page.tsx" src/lib/actions/clients.ts src/components/proposal-section.tsx "src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx" tests/unit/actions/clients.test.ts tests/e2e/plans.spec.ts`, then `git commit -m "feat(plans): new clients start on a plan, and a sent proposal offers to create the client on the accepted option's plan"`.

---

### Task 8: The lender hub as the first gated module

**Files:**
- Create: `supabase/migrations/<stamp>_lender_hub_gate.sql`, `supabase/tests/lender_hub_gate.test.sql`, `tests/unit/plans/module-guard.test.ts`
- Modify: F's lender-side files as merged: `src/lib/actions/{lenders,programs,submissions,offers}.ts` and `markFunded`, `recordCommission`, `recordClawback`, `recordReturned` of `src/lib/actions/money.ts` (its fee actions `setClientFeeDefault` and `updateFee` stay on the funding pack); `src/app/(app)/clients/[clientId]/funding/{lenders/page,lenders/[lenderId]/page,programs/page,profile/page}.tsx`; `src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx` (the lender match, submissions, offer comparison, Mark funded and the commission part of the money section; Task 7 also edits this file); `src/app/(app)/clients/[clientId]/funding/page.tsx` (the lender scorecard and the stuck submissions); `src/components/funding/*.tsx` where a section needs a flag; `src/components/app-sidebar.tsx` (Lenders, Programs, Broker profile; Funding HQ stays on the pack); every F pgTAP file that fails once the gate is on; `supabase/tests/rls.test.sql` (the verb check); F's tests that make clients after the migration: `tests/unit/actions/{lenders,programs,submissions,money}.test.ts`, `tests/integration/{lenders,offers,funding-money,document-link}.test.ts`, `tests/e2e/users.ts` (`createPackClient`); `tests/e2e/plans.spec.ts`

**Interfaces:**
- Consumes: Task 2's `private.module_client_ids`, `private.module_row_guard`; Task 4's `moduleOn`, `requireModule`, `NotInPlan`, `visibleNav`, `putOnPlan`; F's lender tables.
- Produces:
  - For each of the eleven lender-side tables, checked against F's migrations (FR69; preflight): `lenders`, `lender_programs`, `lender_agreements`, `lender_commission_rules`, `lender_criteria`, `broker_profiles` (`20261010020151_lenders.sql`), `submissions`, `submission_stips`, `offers` (`20261010053620_submissions.sql`), `commissions` (`20261010094949_funding_money.sql`) and `commission_events` (`20261010122426_commission_events.sql`, a commission's clawbacks and returns), each with `client_id`, the list kept in the migration's header comment. `deal_fees`, `client_fee_defaults`, the vault, the document link, authorizations, tradelines, readiness inputs and registrations stay on the funding and credit-repair packs (spec §9.4): `create policy <table>_module on public.<table> as restrictive for all to authenticated using (client_id = any (array(select private.module_client_ids('lender_hub')))) with check (client_id = any (array(select private.module_client_ids('lender_hub'))))` and `create trigger module_row_guard before insert or update on public.<table> for each row execute function private.module_row_guard('lender_hub')`.
  - The same migration re-creates `public.package_check` (newest body `20261010065452_credit_pull_recipients.sql`, signature, security mode and grants restated) with `perform private.require_module(v_client_id, 'lender_hub');` right after its `require_client_access`: it reads lender rows past RLS and writes only a core task, so the row guard never sees it. The other lender-side definers (`lender_set_status`, `program_mark_submitted`, `submission_package`, `submission_mark_sent`, `submission_set_status`, `offer_publish`, `commission_record`, `commission_clawback`, `commission_returned`, `deal_mark_funded`) write a lender-side row, so the row guard refuses them with `PL001`; they are not re-created (preflight R1).
  - Each gated server action calls `await requireModule(clientId, "lender_hub")` as soon as it knows the client id (its input, or the first read of the row, which RLS already hides when the module is off) and before any write or RPC. An action whose input is only a row id and that calls an RPC directly (`markProgramSubmitted`, `markSubmissionSent`, `withdrawSubmission`, `markFunded`, `recordCommission`, `recordClawback`, `recordReturned`, and the like) reads that row's `client_id` first. Each lender page renders `<NotInPlan clientId={id} canChange={…} />` when `!(await moduleOn(id, "lender_hub"))`. The lender nav items carry `module: "lender_hub"`; the deal's lender sections and Funding HQ's lender scorecard and stuck submissions render only when it is on.
  - `tests/unit/plans/module-guard.test.ts` holds `GATED_ACTIONS: Partial<Record<ModuleKey, (string | { file: string; actions: string[] })[]>>`: a string is a file whose every export is gated; an object names the gated exports of a mixed file. `lender_hub` → `src/lib/actions/{lenders,programs,submissions,offers}.ts` and `{ file: "src/lib/actions/money.ts", actions: ["markFunded", "recordCommission", "recordClawback", "recordReturned"] }`. Each later module adds its own entry (spec §4.4).
  - F's pgTAP files that now fail: one line after their fixture clients exist, `insert into public.client_plans (client_id, internal) select id, true from public.clients on conflict (client_id) do update set internal = true;`, nothing else.
  - F's tests whose clients are made after the migration (the launch backfill ran before they existed, so the lender hub is off for them): `tests/unit/actions/{lenders,programs,submissions,money}.test.ts` answer `rpc.client_entitlements` with an own account (`[{ client_id, all_modules: true, modules: [], usage: {} }]`) in `beforeEach`; `tests/integration/{lenders,offers,funding-money,document-link}.test.ts` upsert `client_plans (client_id, internal: true)` with the service role right after making the client; `createPackClient` in `tests/e2e/users.ts` does the same for a client on the `ai-agency`, `funding` or `credit-repair` pack (the launch rule, FR70). Nothing else in those files changes.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/lender_hub_gate.test.sql. Fixtures: agency 1 with A (Starter, no add-on) and L (Starter plus the lender_hub add-on);
-- one `lenders` row each (superuser, the minimal row rls.test.sql makes: client_id, name, class), A's naming a contact of A as its
-- manager (`manager_contact_id`, on delete set null) and a deal of A.
-- as M (aal2)
select is((select array_agg(client_id) from lenders), (select array[l] from fx), 'lender rows of a client without the lender hub are hidden');
-- the row guard is a BEFORE trigger, so it answers before the RLS check
select throws_ok($$insert into lenders (client_id, name, class) select a, 'X', 'term' from fx$$, 'PL001', null, 'a direct write for a client without the lender hub is refused with PL001');
select throws_ok($$select package_check((select deal_a from fx), (select lender_a from fx), 'Term loan')$$, 'PL001', null, 'package_check refuses a client without the lender hub with PL001');
select lives_ok($$delete from contacts where id = (select manager_a from fx)$$, 'deleting a contact a hidden lender names still works');
-- superuser with M's claims (what a definer's write looks like)
select throws_ok($$update lenders set name = 'Y' where client_id = (select a from fx)$$, 'PL001', null, 'a definer''s write for a client without the lender hub is refused with PL001');
-- as D: client_plan_set(A, 'starter', '{lender_hub}', null, false); as M
select is((select count(*) from lenders), 2::bigint, 'adding the lender hub shows the rows again');
-- catalog
select is((select count(*) from pg_policies where schemaname = 'public' and policyname like '%\_module' and permissive = 'RESTRICTIVE'), 11::bigint, 'every lender-side table has its restrictive lender hub policy');
select is((select count(*) from pg_trigger where tgname = 'module_row_guard' and not tgisinternal), 11::bigint, 'every lender-side table has the row guard');
select ok((select pg_get_functiondef('public.package_check(bigint, bigint, text, text)'::regprocedure) like '%require_module(v_client_id, ''lender_hub'')%'), 'package_check checks the lender hub');
```

```ts
// tests/unit/plans/module-guard.test.ts
test.each(Object.entries(GATED_ACTIONS).flatMap(([key, entries]) => (entries ?? []).map((entry) => [key, entry])))(
  "every gated action of %s in %o calls requireModule", ...);   // source scan: each gated `export async function` body (every export of a string entry, the named ones of an object entry) contains `requireModule(` and the key
test("a lender action refuses with PL001 for a client without the lender hub", ...);   // fake-supabase; client_entitlements without lender_hub; no write call made
// tests/e2e/plans.spec.ts (added; staff S on a client on Starter without the add-on, owner M)
test("staff see no lender pages in the menu and the locked page at a lender address", async ({ page }) => { /* "Not in your plan"; "An owner or admin of your agency can add it." */ });
test("after the add-on, the same staff member opens the lender page", async ({ page }) => { /* putOnPlan(id, { plan_key: "starter", addons: ["lender_hub"] }); reload */ });
test("an owner on the locked page gets the Change the plan link", async ({ page }) => { /* href /clients/<id>/settings/plan */ });
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/plans`, `npx playwright test tests/e2e/plans.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the migration and the app changes.
- [ ] **Step 4: Run** `npx supabase db reset && npm run test:db`, `npm test`, `npm run test:int`. Fix only (a) the F pgTAP files that fail with `PL001` or hidden rows, by the one fixture line above; (b) the `rls.test.sql` verb check, which reads permissive policies only (`and p.permissive = 'PERMISSIVE'` in its `pg_policies` subquery; this file's catalog lines count the restrictive ones), so no expected string changes; (c) F's unit and integration tests, by the own-account fixtures above. Any other failure is a bug in this task.
- [ ] **Step 5: Run** all of Step 2 again, plus the whole e2e suite `npx playwright test` (`tests/e2e/users.ts` changed; F's funding clients are own accounts through `createPackClient`), `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 6: Commit** `git add supabase/migrations/*_lender_hub_gate.sql supabase/tests/lender_hub_gate.test.sql supabase/tests/rls.test.sql <the F pgTAP files changed> tests/unit/actions/lenders.test.ts tests/unit/actions/programs.test.ts tests/unit/actions/submissions.test.ts tests/unit/actions/money.test.ts tests/integration/lenders.test.ts tests/integration/offers.test.ts tests/integration/funding-money.test.ts tests/integration/document-link.test.ts tests/e2e/users.ts tests/unit/plans/module-guard.test.ts tests/e2e/plans.spec.ts <the F app files changed>`, then `git commit -m "feat(plans): the lender hub is a gated module: restrictive policies, row guard, locked pages, hidden nav, action checks"`.

---

### Task 9: Demo, go-live and the final gate

**Files:**
- Modify: `scripts/demo-data.ts`, `scripts/seed-demo.ts`, `docs/demo.md`, `docs/go-live.md`, `tests/unit/scripts/demo-data.test.ts` (the demo test; `tests/unit/docs/` holds no test of these files)

**Interfaces:**
- Consumes: everything above.
- Produces:
  - The demo agency's offer saves `DEFAULT_OFFER` (the FR72 prices); its clients: one on Starter, the custom roofing build on Growth (no add-on: the only live add-on today is the lender hub, which a roofer would not buy), one on Starter with AI Plus at 85% of its `ai_messages` cap (so the notice shows), and any demo client on the `funding` or `credit-repair` pack as an own account (an `ai-agency` demo client gets a plan, PL6) (the demo is funding-only while credit repair is on hold).
  - `docs/demo.md`: one short section "Plans" saying which demo client shows what.
  - `docs/go-live.md`, before launch: "Open Plans and prices: it shows the approved launch prices (docs/offers/pricing.md, FR72): Starter $497, Growth $997, Complete $2,297, AI Plus $50 and AI Pro $97 with their caps, the add-on and service prices. Where Plans and prices was saved before this shipped, a saved blank price stays blank: enter the approved price there. Any later change applies to clients put on a plan from then on; existing clients' fees stay as they are." and "After the migration: the own accounts are exactly the clients on the `funding` and `credit-repair` packs, which must be Trifecta Funding and, once it exists, Trifecta Credit Solutions (FR70; credit repair is on hold, FR56); unmark any other on its Plan tab. Open Trifecta AI Agency's Plan tab and mark it as Trifecta's own account (PL6). Every other client is on Complete with its fee kept. Move each client to its real plan on its Plan tab; for a client with more than one location, keep its fee and record the added-location price by hand (FR81 decision 20). A client created on one of these packs later is not an own account until an owner marks it."

- [ ] **Step 1: Write the failing check:** extend `tests/unit/scripts/demo-data.test.ts` with `the demo has a client near its AI cap and an own account`.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run the final gate:** `npx supabase db reset && npm run test:db && npm test && npm run test:int && npm run typecheck && npm run lint && npx playwright test`, then `npm run demo:reset` and open the demo: the notice shows on the near-cap client, the Plan tab shows each client's plan and AI tier. Expected: every suite PASS, with counts recorded in the commit message body.
- [ ] **Step 5: Commit** `git add scripts/demo-data.ts scripts/seed-demo.ts docs/demo.md docs/go-live.md tests/unit/scripts/demo-data.test.ts`, then `git commit -m "chore(plans): demo clients on plans and AI tiers, go-live steps for plans, final gate"`.
