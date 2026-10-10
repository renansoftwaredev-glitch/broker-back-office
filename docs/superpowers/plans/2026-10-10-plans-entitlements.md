# Plans and Entitlements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every client is on a plan from Plans and prices; the app turns add-on modules on or off per client from its plan, its add-ons and the own-account flag, refuses off-plan work on the server, meters AI usage against monthly allowances, and keeps the monthly fee following the plan.

**Architecture:** One SQL rule, `private.client_has_module`, decides whether a module is on; it reads `client_plans` and the plan contents saved in `agency_offer` (with the FR67 defaults when nothing is saved). Every server path uses it: definers through `private.require_module`, tables through a restrictive policy on `private.module_client_ids` and the `module_row_guard` trigger, server actions and pages through `src/lib/plans/entitlements.ts`, which reads `public.client_entitlements`. The registry, defaults and display rules are pure TypeScript in `src/lib/plans/setup.ts`. AI usage is counted in `usage_counters` by `usage_take` under a row lock. The lender hub is the first gated module.

**Tech Stack:** Next.js 16.4 App Router, React 19.3, TypeScript strict, Tailwind 4.3, Supabase Postgres with RLS, zod 4.6, Vitest 5 (`npm test`, `npm run test:int`), Playwright 1.64 with `@axe-core/playwright`, pgTAP. No new dependency.

**Spec:** `docs/superpowers/specs/2026-10-10-plans-entitlements-design.md` is the authority; its rulings FR61–FR68 and Renan's corrections (§1) are binding, and its "Decisions for Renan" defaults apply until he answers. The rulings in `docs/superpowers/rulings/2026-10-07-core-crm-rulings.md` are binding. `AGENTS.md` applies: this Next.js differs from training data. The plan relies on these docs in `node_modules/next/dist/docs/01-app/`, read for it:
- `02-guides/authentication.md` § "Layouts and auth checks": a layout does not re-render on navigation and does not stop its pages from rendering or reaching the RSC payload, so every gated page checks `moduleOn` itself; the client layout only shows the usage notice.
- `02-guides/data-security.md` § "Built-in Server Actions Security features" and § "Authentication and authorization": a server action is reachable by a direct POST and a page check does not extend to it, so every gated action calls `requireModule` itself.
- `03-api-reference/04-functions/forbidden.md` and `03-api-reference/03-file-conventions/forbidden.md`: `forbidden()` is experimental behind `experimental.authInterrupts`. Not used: the locked page is an ordinary render of `<NotInPlan>`.
- `03-api-reference/03-file-conventions/layout.md`: layouts do not re-render on navigation (the sidebar's module list and the usage notice can be one navigation stale; neither decides access).
- `03-api-reference/04-functions/revalidatePath.md`: `revalidatePath("/", "layout")` after a plan change, as `createClientWithPack` already does, so the sidebar re-reads.
- `03-api-reference/04-functions/not-found.md`: staff get `notFound()` at the Plan tab.
- `03-api-reference/03-file-conventions/page.md` § `searchParams`: a Promise; `?plan=` is read as `/clients/new` reads `?pack=`.

## Before Task 1

- Work on branch `feat/plans-entitlements`, created from `main` **after** the funding pack (F) is merged (FR61), so `lender_hub` exists in `MODULE_KEYS` and F's lender tables, pages and actions exist. The automation engine may be merged or not: no task depends on it. If the engine already added an `automations` key, Task 1 keeps its entry and adds `ghl_included`.
- **Execution:** subagent-driven, strictly in order 1 → 9 in one worktree (one local database, one e2e port). Task 9 runs the final gate.
- Local Supabase must be running. After every migration run `npm run gen:types`.
- GR (`.superpowers/sdd/2026-10-09-automation-engine/ghl-providers-research.md` in the main checkout) may land during the build. It changes data, not code: if it says a module's `ghl_included` or a default allowance differs, change `MODULES`, `DEFAULT_PLAN_SETUP` and `private.default_plan_setup` together (the pinning tests in Tasks 1 and 2 must stay equal) and note it in the task's commit message.

## Global Constraints

From the spec (verbatim):
- "The CRM core and automations (builder, workflows, templates) are in every plan and never gated. Plans gate add-on modules only." (FR62) Core is exactly `crm` and `automations`.
- "Enforcement is server-side (server actions, definer checks, and RLS where it fits), never UI-only." "Trifecta's own internal clients on the `funding` and `credit-repair` packs are exempt: they always get everything." (FR61)
- "Trifecta does not charge by use for texts, calls or email." "Per-plan monthly limits remain only for what costs Trifecta money per use: AI features." (FR66)
- "a module that matches something GoHighLevel includes for a sub-account is in every plan; a module Trifecta adds beyond GoHighLevel is a paid add-on." "It stays configurable." (FR67) No code wires which non-core module is base or paid except `ghl_included`, which only seeds the default.
- "The audit tool is internal only ... so it is not a plan module, like Agency HQ and the proposal generator." (§1) Agency-side pages are never gated.
- "No prices are seeded: Renan sets every price (PG §7)." (§5.3)
- "It is never sold as live: proposals keep hiding planned lines" (§5.2); a planned module cannot be a client add-on (§6.2).
- "Staff never see a plan or a price: they learn only which modules are on" (§6.1).
- "nothing is deleted. Rows stay and RLS hides them; writes are refused" (§12).
- "Each counter is locked while it is read and written, so two calls at once cannot both take the last unit." (§7.2)
- "The locked page names no module, so no AI or tool word reaches the client's team" (§8), with its copy word for word. No AI or tool names in client-team copy; the client-team metric labels are "Written replies and drafts" and "Receptionist minutes".
- "Audit rows hold keys only" (§6.2); action names match `^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$` (the live `audit_log_action_check`).
- "`public.usage_take` is for the service role only" (§14).

From the rulings and earlier plans (binding):
- Create migrations only with `npx supabase migration new <name>`; the plan writes `<stamp>_<name>.sql`. A change to an existing function is `create or replace` in a new migration, restating its grants.
- Functions use `set search_path = ''` and schema-qualified names. Private helpers are `security definer`, revoke execute from `public, anon, authenticated` and grant only what policies need (R8, R11, R12). User-called definers live in `public`, start with `private.require_client_access` or `private.require_client_admin` (staff get `CR007`, an unreachable client `42501`), revoke from `public, anon` and grant to `authenticated`. Service-role functions take `p_client_id` first, revoke from `public, anon, authenticated` and grant to `service_role`. Audit rows go through `private.audit(p_agency_id, p_client_id, p_action, p_object_type, p_object_id, p_before, p_after, p_actor)`.
- Policies use `client_id = any (array(select private.<helper>()))` (R8). Tables start closed (`revoke all ... from anon, authenticated, service_role`); every grant is explicit (R6, R7, R11).
- Every new public table gets, in its own task: a fixture row in `rls.test.sql`; its policy verbs in the `rls.test.sql` verb `case` and its grant line in the `schema.test.sql` grant-matrix `case` (each only when it differs from the default; each branch returns the whole expected string, `service_role` included); fixture rows for clients A, B and C in `access.test.sql`; and, when assigned staff cannot read it, its name in `pg_temp.admin_only()` of `access.test.sql`. Every table has `created_at`, `updated_at` and the `set_updated_at` trigger, and every foreign key is covered by an index (`schema.test.sql` guards).
- Every new pgTAP file opens with `begin;`, `select plan(n);`, then the exact guard block `tests/unit/scripts/pgtap-guard.test.ts` checks (copy it from `supabase/tests/rls.test.sql`). Fixture ids go in temp table `fx` with `grant select on fx to authenticated`. Roles switch with `set local request.jwt.claims` and `set local role authenticated`, with the UUIDs of `rls.test.sql`: M owner `1111…`, M2 `2222…` (agency 2), O outsider `3333…`, S staff `4444…` (assigned to A), D admin `5555…`. aal2 is `{"sub": …, "aal": "aal2"}`. The service role is `set local request.jwt.claims = '{"role": "service_role"}'` then `set local role service_role`.
- Server actions validate with zod (`begin`), take the actor from the session (R20), and map database errors with `dbFailure` (code and message only). This plan's codes go into `CODE_MESSAGES` (Task 4).
- E2E: each spec has its own members with their own TOTP factors (R29, R32); `hydrated(page)` before the first fill or click; `workers: 1`; a `test.describe.serial` file runs whole, never with `-g`.
- Stage only the task's own files (`git add <paths>`), never `git add -A`. Logs carry codes and ids only.
- Money is integer cents; allowances are whole units; months are the 1st, as a `date`.

## Error codes

| Code | Raised by | Message (`CODE_MESSAGES`) |
|---|---|---|
| PL001 | `private.require_module`, `private.module_row_guard`, `requireModule` | Not in your plan. This feature is off for this account. |
| PL002 | an `ai_messages` request at the allowance (carry: 2b, 2d, engine) | This month's allowance is used up. More come on the 1st, or sooner if the plan changes. |
| PL003 | `client_internal_set` by an admin | Only an owner can mark an account as Trifecta's own. |

## Review Focus

1. **Off-plan work reaching the database by a path other than the page:** a direct REST write, a definer called by RPC, a server action posted directly, a tab left open across a downgrade. Expected: `PL001` or `42501`, rows hidden, nothing written. Tests: Task 2 pgTAP `a signed-in write is refused once the module is off`, `require_module refuses a module that is off`; Task 8 pgTAP `a direct write for a client without the lender hub is refused`, `a definer's write for a client without the lender hub is refused with PL001`, `lender rows of a client without the lender hub are hidden`; Task 4 unit `requireModule throws the PL001 message when the module is off`; Task 8 unit `every exported action in lender_hub's file <file> calls requireModule` and `a lender action refuses with PL001 for a client without the lender hub`.
2. **A downgrade that deletes or an upgrade that does not restore.** Expected: rows kept and hidden, back on re-upgrade. Tests: Task 2 pgTAP `turning a module off deletes nothing`; Task 8 pgTAP `adding the lender hub shows the rows again`.
3. **Launch taking something away:** an existing client losing a module, an own account limited, an agency with no saved offer reading nothing, a plan saved before this feature. Expected: own accounts for `funding` and `credit-repair`, everyone else on Complete with the default contents, AI never limited for own accounts. Tests: Task 2 pgTAP `the launch backfill …` (three), `an agency with no saved offer reads the default`, `a plan saved without includes reads the default`; Task 1 unit `planSetup fills a plan saved before this feature`; Task 3 pgTAP `an own account is counted and never limited`.
4. **Usage at the edges:** exactly at the allowance, two requests for the last unit, the month turning over in the client's time zone (not UTC), a plan change mid-month, no limit, a usage price, an unregistered metric. Expected: the §7.2 answers, never more than the allowance without a price. Tests: Task 3 pgTAP (each named there); integration `two takes at once for the last unit: one ok, one limit`.
5. **Plan contents in odd shapes:** `includes` not a list, an allowance missing for one metric, a core key in `includes` or add-ons, a repeated add-on, a planned module offered as an add-on, a live module sold on a line the plan does not include. Expected: SQL falls back to the default per part; zod and `client_plan_set` refuse the rest with plain messages. Tests: Task 2 pgTAP `includes that is not a list reads the default`, `a missing metric takes its default`, `a core module is not an add-on`, `an add-on is listed once`; Task 1 unit `a plan cannot list a core module`, `offerSaveProblems flags a live module line the plan does not include`; Task 6 unit `a planned module is refused as an add-on before any call`.

---

## Task map

| Task | Builds (spec) | Type |
|---|---|---|
| 1 | Module registry, plan setup and the offer shape (§4, §5.1, §5.3, §7.1) | logic |
| 2 | `client_plans`, the module rule, plan functions, launch backfill (§6, §9.1, §10, §12) | DB |
| 3 | AI usage meter and `client_entitlements` (§7.2, §9.1) | DB + integration |
| 4 | Entitlements in the app: helper, codes, locked page, usage notice, sidebar (§7.3, §8, §9.2, §9.3) | logic + UI |
| 5 | Plans and prices: includes, allowances, add-on and usage prices (§5.2) | UI |
| 6 | The Plan tab, fee following the plan, usage on Billing (§6.2, §10) | UI |
| 7 | New client on a plan, and from a proposal option (§6.3, §11) | UI |
| 8 | The lender hub as the first gated module (§9.4) | DB + UI |
| 9 | Demo, go-live and the final gate (§15) | script + docs |

## File Structure

```
src/lib/proposals/modules.ts                    T1  automations key, ghl_included
src/lib/plans/setup.ts                          T1  pure: core, metrics, defaults, planSetup, fees, usage, hasModule, visibleNav
src/lib/proposals/offer.ts                      T1  includes, allowances, addons; offerSaveProblems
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
```

---

### Task 1: Module registry, plan setup and the offer shape

**Files:**
- Create: `src/lib/plans/setup.ts`, `tests/unit/plans/setup.test.ts`
- Modify: `src/lib/proposals/modules.ts`, `src/lib/proposals/offer.ts`, `tests/unit/proposals/modules.test.ts`, `tests/unit/proposals/offer.test.ts`, and every test that writes a `ModuleEntry` literal (`npm run typecheck` lists them)

**Interfaces:**
- Consumes: `MODULE_KEYS`, `MODULES`, `ModuleRegistry`, `isLive` (`modules.ts`); `PLAN_KEYS`, `PlanKey`, `OfferPlan`, `AgencyOffer`, `offerSchema`, `offerFormSchema`, `toOfferForm`, `DEFAULT_OFFER`, `OFFER_HELP`, `MAX_PRICE_CENTS` (`offer.ts`).
- Produces (`modules.ts`):
  - `ModuleEntry` gains `ghl_included: boolean`, with the spec §4.1 values (comment on each: the GR row, or "[A] until GR lands").
  - `MODULE_KEYS` gains `"automations"` right after `"crm"`; entry `{ name: "Workflows and automations", roadmap: "the automation engine", status: "planned", delivered_on: null, evidence: null, ghl_included: true }`.
- Produces (`src/lib/plans/setup.ts`, pure, importable by client components):
  - `CORE_MODULE_KEYS = ["crm", "automations"] as const satisfies readonly ModuleKey[]`; `isCore(key: ModuleKey): boolean`.
  - `USAGE_METRICS` (frozen): `ai_messages: { unit: "message", label: "AI messages and drafts", clientLabel: "Written replies and drafts", whenFull: "refuse" }`, `ai_voice_minutes: { unit: "minute", label: "AI receptionist minutes", clientLabel: "Receptionist minutes", whenFull: "hand_off" }`; `type UsageMetric = keyof typeof USAGE_METRICS`; `USAGE_METRIC_KEYS: readonly UsageMetric[]`.
  - `type PlanSetup = { includes: ModuleKey[]; allowances: Record<UsageMetric, number | null> }`; `DEFAULT_PLAN_SETUP: Readonly<Record<PlanKey, PlanSetup>>` (literal below; `includes` sorted).
  - `planSetup(plan: Pick<OfferPlan, "includes" | "allowances">, key: PlanKey): PlanSetup`: a missing `includes` takes the default list; each metric missing from `allowances` takes its default; `null` stays `null`.
  - `sellableAddons(registry: ModuleRegistry, includes: readonly ModuleKey[]): ModuleKey[]`: live, non-core, not included, in `MODULE_KEYS` order.
  - `planFeeCents(input: { monthly_cents: number | null; locations: number; addons: readonly ModuleKey[]; addonPrices: Partial<Record<ModuleKey, number>> }): number | null`: `null` when `monthly_cents` is null; else `monthly_cents * max(1, locations)` plus each add-on's price (none adds 0).
  - `NEAR_SHARE = 0.8` [A]; `usageState(used: number, included: number | null): "ok" | "near" | "full"`.
  - `usageBill(used: number, included: number | null, unitCents: number | null): { billed: number; cents: number }`.
  - `usageNotice(metric: UsageMetric, usage: { used: number; included: number | null; stops: boolean }): string | null`: the spec §7.3 copy for `near` and `full` when `stops`; else `null`. Numbers with thousands commas.
  - `type Entitlements = { client_id: number; all: boolean; modules: ModuleKey[]; usage: Partial<Record<UsageMetric, { used: number; included: number | null; stops: boolean }>> }`; `noEntitlements(clientId: number): Entitlements`.
  - `hasModule(ent: Entitlements | undefined, key: ModuleKey): boolean`: core, else `ent.all`, else listed; `undefined` gives core only.
  - `visibleNav<T extends { module?: ModuleKey }>(items: T[], ent: Entitlements | undefined): T[]`.
  - `defaultFeeChoice(current: number | null, oldPlanFee: number | null): "plan" | "keep"`: `"plan"` when `current` is null or 0 or equals `oldPlanFee`; else `"keep"`.
- Produces (`offer.ts`):
  - `OfferPlan` gains `includes?: ModuleKey[]` and `allowances?: Partial<Record<UsageMetric, number | null>>`. `planSchema`: `includes` is a list of `MODULE_KEYS` without core keys ("Core modules are always included") and without repeats; each allowance a whole number 0–10,000,000 or `null` ("Use a whole number, or leave it blank for no limit").
  - `AgencyOffer` gains `addons: { modules: Partial<Record<ModuleKey, number>>; usage: Partial<Record<UsageMetric, number>> }`. Schema: `z.partialRecord`; module prices use the existing `cents` rule and refuse core keys; usage prices are whole cents 1–100,000; the whole field defaults to `{ modules: {}, usage: {} }`, so a row saved before this feature parses. `DEFAULT_OFFER` gains `addons: { modules: {}, usage: {} }` and, per plan, `DEFAULT_PLAN_SETUP[key]`.
  - `OfferFormValues`: each plan gains `includes: string[]` and `allowances: Record<UsageMetric, string>` ("" is no limit); the offer gains `addon_prices: Record<string, string>` and `usage_prices: Record<string, string>` ("" is none). `toOfferForm` and `offerFormSchema` round-trip them (`toOfferForm` writes `planSetup(...)`, so an old row's form shows the defaults).
  - `offerSaveProblems(offer: AgencyOffer, registry: ModuleRegistry): { path: (string | number)[]; message: string }[]`: one entry per plan line on a live non-core module that `planSetup(plan, key).includes` lacks, at `["plans", key, "includes"]`, message `` `This plan has a line on ${registry[m].name} but does not include it. Tick it under What this plan includes, or remove the line.` ``. Not part of `offerSchema` (an old row must always read).
  - `OFFER_HELP` gains `includes` ("Ticked modules are on for every client on this plan. A module marked Coming soon is included when it ships; proposals never sell it before then."), `allowances` ("Counted per client per calendar month. Trifecta's own accounts are never limited."), `addonPrices` ("The monthly price of each module sold to one client on its own. It is added to that client's fee when the fee follows the plan."), `usagePrices` ("Price per unit beyond the allowance. Leave it blank and the feature stops at the allowance until the 1st.").

- [ ] **Step 1: Write the failing unit tests.**

```ts
// tests/unit/plans/setup.test.ts
// The same literal is pinned in supabase/tests/plans_entitlements.test.sql (Task 2): change both or neither.
const PINNED = {
  starter: { includes: ["attribution", "billing", "calendar", "campaigns", "inbox", "integrations", "website_forms"], allowances: { ai_messages: 500, ai_voice_minutes: 100 } },
  growth: { includes: ["attribution", "billing", "calendar", "campaigns", "inbox", "integrations", "website_forms"], allowances: { ai_messages: 1500, ai_voice_minutes: 300 } },
  complete: { includes: ["attribution", "billing", "calendar", "campaigns", "inbox", "integrations", "website_forms"], allowances: { ai_messages: 3000, ai_voice_minutes: 600 } },
};
test("the core is crm and automations", () => expect(CORE_MODULE_KEYS).toEqual(["crm", "automations"]));
test("the default setup is pinned", () => expect(DEFAULT_PLAN_SETUP).toEqual(PINNED));
test("the default includes every GHL module and nothing else", () =>
  expect(DEFAULT_PLAN_SETUP.growth.includes).toEqual(MODULE_KEYS.filter((k) => MODULES[k].ghl_included && !isCore(k)).sort()));
test("planSetup fills a plan saved before this feature", () => expect(planSetup({}, "growth")).toEqual(PINNED.growth));
test("planSetup keeps what was saved and fills only the missing metric", () =>
  expect(planSetup({ includes: ["calendar"], allowances: { ai_messages: null } }, "starter")).toEqual({ includes: ["calendar"], allowances: { ai_messages: null, ai_voice_minutes: 100 } }));
test("Growth at $297.00 for 2 locations with a $97.00 add-on is $691.00", () =>
  expect(planFeeCents({ monthly_cents: 29700, locations: 2, addons: ["lender_hub"], addonPrices: { lender_hub: 9700 } })).toBe(69100));
test("no locations counts as one, an unpriced add-on adds nothing, no plan price gives null", () => {
  expect(planFeeCents({ monthly_cents: 29700, locations: 0, addons: ["lender_hub"], addonPrices: {} })).toBe(29700);
  expect(planFeeCents({ monthly_cents: null, locations: 2, addons: [], addonPrices: {} })).toBeNull();
});
test.each([[399, 500, "ok"], [400, 500, "near"], [500, 500, "full"], [0, 0, "full"], [10_000, null, "ok"]])("usageState(%i, %s) is %s", (used, included, state) =>
  expect(usageState(used, included)).toBe(state));
test("usageBill bills only beyond the allowance, and nothing without a price", () => {
  expect(usageBill(620, 500, 2)).toEqual({ billed: 120, cents: 240 });
  expect(usageBill(620, 500, null)).toEqual({ billed: 0, cents: 0 });
});
test("usageNotice uses client words and says when more come", () => {
  expect(usageNotice("ai_messages", { used: 412, included: 500, stops: true })).toBe("Written replies and drafts: 412 of 500 used this month.");
  expect(usageNotice("ai_voice_minutes", { used: 600, included: 600, stops: true })).toBe("Receptionist minutes: all 600 for this month are used. Calls go to your usual line until the 1st, or sooner if the plan changes.");
  expect(usageNotice("ai_messages", { used: 2000, included: 500, stops: false })).toBeNull();
});
test("no client-team label or notice names AI or a tool", () => { /* every clientLabel and every usageNotice output at near and full: none matches /\b(AI|GPT|Claude|Anthropic|chatbot|GoHighLevel|HighLevel|Supabase|Vercel|CRM)\b/i */ });
test("hasModule: core always, own account everything, otherwise only what is listed", ...);   // undefined ent → crm true, calendar false
test("visibleNav drops items whose module is off and keeps items with no module", ...);
test("sellableAddons lists live non-core modules the plan does not include", ...);         // a registry copy with lender_hub live
test.each([[null, 69100, "plan"], [0, 69100, "plan"], [69100, 69100, "plan"], [60000, 69100, "keep"]])("defaultFeeChoice(%s, %s) is %s", ...);

// tests/unit/proposals/offer.test.ts (added)
test("a plan cannot list a core module", ...);                  // includes ["crm"] → "Core modules are always included"
test("an add-on price on a core module is refused", ...);
test("allowances take blank as no limit and refuse a negative", ...);
test("a row saved before this feature still reads", ...);      // the existing stored fixture, no includes, allowances or addons → success
test("form values round-trip includes, allowances and prices", ...);
test("offerSaveProblems flags a live module line the plan does not include", ...);  // registry copy with lender_hub live; a Starter line on lender_hub
```

- [ ] **Step 2: Run** `npm test -- tests/unit/plans tests/unit/proposals`. Expected: FAIL (`src/lib/plans/setup.ts` does not exist).
- [ ] **Step 3: Implement** the Interfaces. Add `ghl_included` to every `ModuleEntry` literal the typecheck reports.
- [ ] **Step 4: Run** `npm test && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/plans/setup.ts src/lib/proposals/modules.ts src/lib/proposals/offer.ts tests/unit/plans/setup.test.ts tests/unit/proposals/modules.test.ts tests/unit/proposals/offer.test.ts <the test files the typecheck listed>`, then `git commit -m "feat(plans): module registry with GHL defaults, plan contents, AI allowances and add-on prices in the offer shape"`.

---

### Task 2: `client_plans`, the module rule, plan functions and the launch backfill

**Files:**
- Create: `supabase/migrations/<stamp>_plans_entitlements.sql`, `supabase/tests/plans_entitlements.test.sql`
- Modify: `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `private.require_client_admin(bigint)`, `private.admin_client_ids()`, `private.accessible_client_ids()`, `private.agency_ids_with_role(text[])`, `private.audit(...)`, `private.set_updated_at()`, `private.audit_agency_offer()` (body in `20261009085602_team_audit_gaps.sql`), `agency_offer`, `client_billing`, `locations`.
- Produces (SQL):
  - `alter table public.agency_offer add column addons jsonb not null default '{}' check (jsonb_typeof(addons) = 'object' and octet_length(addons::text) <= 20000)`; `create or replace function private.audit_agency_offer()` with `'addons', new.addons` (and `old.addons`) in its before and after objects; grants restated.
  - Table `client_plans`: `client_id bigint primary key references clients on delete cascade`, `plan_key text check (plan_key in ('starter', 'growth', 'complete'))`, `addons text[] not null default '{}'` with check (no null element, `cardinality <= 30`, every element `~ '^[a-z][a-z0-9_]*$'`, none of `crm`, `automations`), `internal boolean not null default false`, `updated_by uuid references auth.users on delete set null` (indexed), timestamps and `set_updated_at`. Grants: `select` to `authenticated`; `select, insert, update, delete` to `service_role`. Policy select: `client_id = any (array(select private.admin_client_ids()))`. No write grant to `authenticated`.
  - `private.default_plan_setup(p_plan_key text) returns jsonb` (immutable): the Task 1 literal per key; any other key or null gives `{"includes": [], "allowances": {"ai_messages": 0, "ai_voice_minutes": 0}}`. Comment: "Same as DEFAULT_PLAN_SETUP in src/lib/plans/setup.ts; FR67."
  - `private.plan_config(p_agency_id bigint, p_plan_key text) returns jsonb` (stable definer): `{"monthly_cents", "includes", "allowances", "addon_prices", "usage_prices"}` from `agency_offer`. `includes`: the saved list when it is a JSON array, else the default. `allowances`: the default object overlaid with the saved object when it is one (a saved `null` stays `null`). Prices: the `addons -> 'modules'` and `addons -> 'usage'` objects, else `{}`. No row: defaults and no prices.
  - `private.client_has_module(p_client_id bigint, p_module text) returns boolean` (stable definer): `true` for `crm` and `automations` (FR62; comment names `CORE_MODULE_KEYS`); otherwise `internal`, or `p_module = any (addons)`, or `plan_key` set and `plan_config(agency, plan_key) -> 'includes' ? p_module`; `false` when the client has no row or does not exist.
  - `private.module_client_ids(p_module text) returns setof bigint` (stable definer): `accessible_client_ids()` filtered by `client_has_module`. Grant execute to `authenticated` (policies run as the caller).
  - `private.require_module(p_client_id bigint, p_module text) returns void`: raises `PL001` with message `Not in your plan.` when off.
  - `private.module_row_guard() returns trigger` (definer): `before insert or update`, `tg_argv[0]` the key; raises `PL001` when `(select auth.uid()) is not null` and `client_has_module(new.client_id, tg_argv[0])` is false; else `return new`.
  - `public.client_plan_set(p_client_id bigint, p_plan_key text, p_addons text[], p_use_plan_fee boolean) returns boolean` (definer): `require_client_admin` first; `22023` for a plan key outside the three (null included) or add-ons that are null, hold a null, repeat, hold a core key, or break the pattern; locks the client row; upserts `client_plans` (add-ons sorted, `updated_by = auth.uid()`); audits `plan.assigned` (`{"plan_key": old}` → `{"plan_key": new}`, only when it changed), then one `plan.addon_added` (`after {"module"}`) or `plan.addon_removed` (`before {"module"}`) per key that changed, object type `client_plans`, object id the client id; when `p_use_plan_fee` and `monthly_cents` is a number, upserts `client_billing.monthly_fee_cents` to `monthly_cents * greatest(1, locations) + Σ add-on prices` and returns `true`; else returns `false`.
  - `public.client_internal_set(p_client_id bigint, p_internal boolean) returns void` (definer): `require_client_admin`; `PL003` unless the caller owns the client's agency; upserts `internal`; audits `plan.internal_set` (`{"internal": old}` → `{"internal": new}`) only when it changed.
  - `private.backfill_client_plans() returns int`: for each client without a row inserts `internal = pack_key in ('funding', 'credit-repair')` and `plan_key = case when internal then null else 'complete' end`, writes `plan.assigned` with `p_actor` null and `after {"plan_key", "internal"}`, returns the count. No grant. The migration ends with `select private.backfill_client_plans();`.

- [ ] **Step 1: Write the failing pgTAP test** `plans_entitlements.test.sql`. Fixtures (superuser): agency 1 (M owner, D admin, S staff assigned to A) with clients A (no pack, 2 locations) and F (`pack_key 'funding'`); agency 2 (M2) with C; then `private.backfill_client_plans()` runs once (first assertion); then client A0 (agency 1, created after the backfill, no row). Agency 1's `agency_offer`: `growth` `{"monthly_cents": 29700, "includes": ["calendar"], "allowances": {"ai_messages": 10}}`, `starter` with no `includes` or `allowances`; `addons` `{"modules": {"lender_hub": 9700}, "usage": {"ai_messages": 2}}`. Agency 2 has no offer row.

```sql
select is(private.backfill_client_plans(), 3, 'the launch backfill writes one row per client without one');
select is(private.backfill_client_plans(), 0, 'the launch backfill has nothing left to do on its second run');
select is((select row(plan_key, internal)::text from client_plans where client_id = (select f from fx)), '(,t)', 'the launch backfill makes a funding client an own account');
select is((select row(plan_key, internal)::text from client_plans where client_id = (select a from fx)), '(complete,f)', 'the launch backfill puts every other client on Complete');
select is((select count(*) from audit_log where action = 'plan.assigned' and actor_user_id is null), 3::bigint, 'the launch backfill audits each client as the system');
select is(private.default_plan_setup('starter'), '{"includes": ["attribution", "billing", "calendar", "campaigns", "inbox", "integrations", "website_forms"], "allowances": {"ai_messages": 500, "ai_voice_minutes": 100}}'::jsonb, 'the starter default is pinned');
-- the same for growth (1500, 300) and complete (3000, 600): 'the growth default is pinned', 'the complete default is pinned'
select is(private.plan_config((select ag1 from fx), 'starter') -> 'includes', private.default_plan_setup('starter') -> 'includes', 'a plan saved without includes reads the default');
select is(private.plan_config((select ag1 from fx), 'growth') -> 'allowances', '{"ai_messages": 10, "ai_voice_minutes": 300}'::jsonb, 'a missing metric takes its default');
select is(private.plan_config((select ag2 from fx), 'complete') -> 'includes', private.default_plan_setup('complete') -> 'includes', 'an agency with no saved offer reads the default');
-- superuser: agency 1 complete.includes := '"calendar"'
select is(private.plan_config((select ag1 from fx), 'complete') -> 'includes', private.default_plan_setup('complete') -> 'includes', 'includes that is not a list reads the default');
select ok(private.client_has_module((select a0 from fx), 'crm') and private.client_has_module((select a0 from fx), 'automations'), 'the core is on for a client with no plan');
select ok(not private.client_has_module((select a0 from fx), 'calendar'), 'nothing else is on without a plan');
select ok(private.client_has_module((select f from fx), 'lender_hub') and private.client_has_module((select f from fx), 'ai_agents'), 'an own account has every module');
-- as D (aal2)
select is(client_plan_set((select a from fx), 'growth', '{}', true), true, 'an admin puts A on Growth and the fee follows the plan');
select is((select monthly_fee_cents from client_billing where client_id = (select a from fx)), 59400::bigint, 'Growth at $297.00 for 2 locations is $594.00');
select ok(private.client_has_module((select a from fx), 'calendar') and not private.client_has_module((select a from fx), 'inbox'), 'a plan turns on what it includes, and only that');
select is(client_plan_set((select a from fx), 'growth', '{lender_hub}', true), true, 'an admin adds the lender hub');
select is((select monthly_fee_cents from client_billing where client_id = (select a from fx)), 69100::bigint, 'a priced add-on adds its monthly price');
select ok(private.client_has_module((select a from fx), 'lender_hub'), 'an add-on turns its module on');
select is((select array_agg(action order by id) from audit_log where client_id = (select a from fx) and actor_user_id is not null and action like 'plan.%'), '{plan.assigned,plan.addon_added}', 'plan and add-on changes are audited');
select is((select after from audit_log where action = 'plan.addon_added' order by id desc limit 1), '{"module": "lender_hub"}'::jsonb, 'the audit row holds the key only');
-- superuser: client_billing fee of A := 12345
select is(client_plan_set((select a from fx), 'starter', '{lender_hub}', false), false, 'keeping the fee returns false');
select is((select monthly_fee_cents from client_billing where client_id = (select a from fx)), 12345::bigint, 'keeping the fee leaves it as it was');
select is(client_plan_set((select a0 from fx), 'starter', '{}', true), false, 'a plan with no price leaves the fee alone');
select throws_ok($$select client_plan_set((select a from fx), 'gold', '{}', false)$$, '22023', null, 'an unknown plan is refused');
select throws_ok($$select client_plan_set((select a from fx), 'growth', '{crm}', false)$$, '22023', null, 'a core module is not an add-on');
select throws_ok($$select client_plan_set((select a from fx), 'growth', '{lender_hub,lender_hub}', false)$$, '22023', null, 'an add-on is listed once');
select throws_ok($$select client_internal_set((select a from fx), true)$$, 'PL003', null, 'an admin cannot mark an own account');
-- as S (aal2)
select throws_ok($$select client_plan_set((select a from fx), 'growth', '{}', false)$$, 'CR007', null, 'staff cannot change a plan');
select is((select count(*) from client_plans), 0::bigint, 'staff read no plan');
-- as M2 (aal2)
select throws_ok($$select client_plan_set((select a from fx), 'growth', '{}', false)$$, '42501', null, 'another agency cannot reach A');
-- as M (aal2)
select lives_ok($$select client_internal_set((select a0 from fx), true)$$, 'an owner marks an own account');
select is((select after from audit_log where action = 'plan.internal_set' order by id desc limit 1), '{"internal": true}'::jsonb, 'the own-account change is audited');
select is(array(select private.module_client_ids('lender_hub') order by 1), (select array(select x from unnest(array[a, f, a0]) x order by x) from fx), 'module_client_ids lists the reachable clients where the module is on');
-- as M at aal1
select is(array(select private.module_client_ids('lender_hub')), '{}'::bigint[], 'no client without MFA');
-- superuser: create temp table gated (client_id bigint) with trigger module_row_guard('lender_hub'); grant insert on gated to authenticated
-- as M (aal2): insert A's row
select lives_ok($$insert into gated values ((select a from fx))$$, 'a write passes while the module is on');
-- as D: client_plan_set(A, 'starter', '{}', false); as M:
select throws_ok($$insert into gated values ((select a from fx))$$, 'PL001', null, 'a signed-in write is refused once the module is off');
-- superuser, no claims
select lives_ok($$insert into gated values ((select a from fx))$$, 'a job without a user still writes');
select is((select count(*) from gated), 2::bigint, 'turning a module off deletes nothing');
select throws_ok($$select private.require_module((select a from fx), 'lender_hub')$$, 'PL001', null, 'require_module refuses a module that is off');
-- catalog
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r) from unnest(array['public.client_plan_set(bigint,text,text[],boolean)', 'public.client_internal_set(bigint,boolean)']) f, unnest(array['anon', 'authenticated']) r), array[false, true, false, true], 'the plan functions are for authenticated only');
select is((select count(*) from unnest(array['private.default_plan_setup(text)', 'private.plan_config(bigint,text)', 'private.client_has_module(bigint,text)', 'private.require_module(bigint,text)', 'private.module_row_guard()', 'private.backfill_client_plans()']) f, unnest(array['anon', 'authenticated']) r where has_function_privilege(r, f, 'execute')), 0::bigint, 'the private helpers are not executable by API roles');
```

- [ ] **Step 2: Extend the guards** (Global Constraints): `client_plans` verbs `SELECT`, grant `authenticated:SELECT,` with the full `service_role` part; its `rls.test.sql` fixture row `insert into client_plans (client_id, internal) select id, true from clients` (own accounts, so every later gated table stays visible in the per-table loops); `access.test.sql` rows for A, B and C the same way; `pg_temp.admin_only()` gains `client_plans`; the `rls.test.sql` definer-helper lists gain `private.module_client_ids(text)` (expected privileges `false, true` added, count up by one).
- [ ] **Step 3: Run** `npx supabase db reset && npm run test:db`. Expected: FAIL (`client_plan_set` does not exist).
- [ ] **Step 4: Implement** the migration per the Interfaces.
- [ ] **Step 5: Run** `npx supabase db reset && npm run test:db`, then `npm run gen:types && npm run typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `git add supabase/migrations/*_plans_entitlements.sql supabase/tests/plans_entitlements.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql src/lib/database.types.ts`, then `git commit -m "feat(db): client plans, add-ons and own accounts; one module rule with GHL defaults, row guard, audited plan changes, launch backfill"`.

---

### Task 3: AI usage meter and `client_entitlements`

**Files:**
- Create: `supabase/migrations/<stamp>_usage_counters.sql`, `supabase/tests/usage.test.sql`, `tests/integration/usage.test.ts`
- Modify: `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Task 2's `client_plans`, `private.plan_config`, `private.client_has_module`, `private.accessible_client_ids()`; `clients.timezone`; `tests/integration/db.ts`.
- Produces (SQL):
  - Table `usage_counters`: `client_id bigint not null references clients on delete cascade`, `metric text not null check (metric ~ '^[a-z][a-z0-9_]*$')`, `month date not null check (extract(day from month) = 1)`, `used bigint not null default 0 check (used >= 0)`, timestamps and `set_updated_at`; primary key `(client_id, metric, month)`. Grants: `select` to `authenticated`; all four to `service_role`. Policy select: `admin_client_ids()`.
  - `private.usage_month(p_client_id bigint, p_at timestamptz default now()) returns date`: `date_trunc('month', p_at at time zone c.timezone)::date`.
  - `private.usage_take(p_client_id bigint, p_metric text, p_qty int, p_always boolean) returns text` (definer, no grant): `22023` for a quantity outside 1–100,000 or a metric that breaks the pattern; `42501` for an unknown client. Ensures the counter row (`on conflict do nothing`), then reads it `for update`. Allowance: `plan_config(agency, plan_key) -> 'allowances' -> metric` (a JSON `null` is no limit; a missing metric is 0). Own account or no limit or `used + qty <= allowance`: add, `'ok'`. Beyond with a price in `usage_prices`: add, `'billed'`. Beyond without: add only when `p_always`; `'limit'`.
  - `public.usage_take(p_client_id bigint, p_metric text, p_qty int, p_always boolean default false) returns text`: calls the private one; `service_role` only.
  - `public.client_entitlements(p_client_ids bigint[]) returns table (client_id bigint, all_modules boolean, modules text[], usage jsonb)` (stable definer): the listed ids the caller reaches (`accessible_client_ids()`), or every listed id that exists when `(select auth.role()) = 'service_role'`. `all_modules` is `internal`; `modules` the sorted keys that are on (core, the plan's `includes`, add-ons); `usage` one entry per metric in the plan's merged `allowances`: `{"used": this month's count or 0, "included": the allowance (null for an own account), "stops": no usage price and not an own account}`. Grant to `authenticated` and `service_role`.

- [ ] **Step 1: Write the failing tests.** pgTAP fixtures (`grant select on fx to authenticated, service_role`): agency 1 (M, D, S assigned to A) with A on Growth (agency 1's Growth saves `allowances` `{"ai_messages": 10}` and no usage price), F an own account, and Z in `Pacific/Kiritimati` (UTC+14); agency 3 with B on Growth and a saved `addons` `{"usage": {"ai_messages": 2}}` (prices are agency-wide, so B needs its own agency); agency 2 (M2) with C.

```sql
select is(private.usage_take((select a from fx), 'ai_messages', 9, false), 'ok', 'within the allowance is ok');
select is(private.usage_take((select a from fx), 'ai_messages', 1, false), 'ok', 'exactly at the allowance is ok');
select is(private.usage_take((select a from fx), 'ai_messages', 1, false), 'limit', 'beyond the allowance with no price is the limit');
select is((select used from usage_counters where client_id = (select a from fx)), 10::bigint, 'a refused request is not counted');
select is(private.usage_take((select a from fx), 'ai_voice_minutes', 400, true), 'limit', 'minutes beyond the allowance answer limit');
select is((select used from usage_counters where client_id = (select a from fx) and metric = 'ai_voice_minutes'), 400::bigint, 'minutes are counted anyway, because a call already happened');
select is(private.usage_take((select b from fx), 'ai_messages', 11, false), 'billed', 'beyond the allowance with a price is billed and counted');
select is(private.usage_take((select f from fx), 'ai_messages', 100000, false), 'ok', 'an own account is counted and never limited');
select is(private.usage_take((select a from fx), 'texts', 1, false), 'limit', 'an unregistered metric has no allowance');
select throws_ok($$select private.usage_take((select a from fx), 'ai_messages', 0, false)$$, '22023', null, 'a quantity of 0 is refused');
select is(private.usage_month((select z from fx), '2026-10-31 23:30:00+00'), '2026-11-01'::date, 'the month follows the client''s time zone, not UTC');
select is(private.usage_month((select a from fx), '2026-10-31 23:30:00+00'), '2026-10-01'::date, 'a UTC client is still in October');
-- as D: client_plan_set(A, 'complete', '{}', false) (complete: 3000)
select is(private.usage_take((select a from fx), 'ai_messages', 1, false), 'ok', 'a bigger plan mid-month raises the allowance for the month so far');
-- as S (assigned to A, aal2)
select is((select usage -> 'ai_messages' from client_entitlements(array[(select a from fx)])), '{"used": 11, "included": 3000, "stops": true}'::jsonb, 'staff see usage and the allowance, not prices');
select is((select count(*) from client_entitlements(array[(select a from fx), (select c from fx)])), 1::bigint, 'only clients the caller reaches are returned');
select is((select count(*) from usage_counters), 0::bigint, 'staff read no counter');
-- as M on F
select is((select row(all_modules, usage -> 'ai_messages' ->> 'included')::text from client_entitlements(array[(select f from fx)])), '(t,)', 'an own account has everything and no allowance');
-- as service_role
select is((select count(*) from client_entitlements(array[(select a from fx), (select c from fx)])), 2::bigint, 'the service role reads any listed client');
select is(usage_take((select a from fx), 'ai_messages', 1), 'ok', 'the service role takes usage');
-- catalog
select is((select array_agg(has_function_privilege(r, 'public.usage_take(bigint,text,integer,boolean)', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r), array[false, false, true], 'usage_take is for the service role only');
select is((select array_agg(has_function_privilege(r, 'public.client_entitlements(bigint[])', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r), array[false, true, true], 'client_entitlements is for members and the service role');
```

```ts
// tests/integration/usage.test.ts (service role through tests/integration/db.ts)
test("two takes at once for the last unit: one ok, one limit", async () => { /* allowance 10, counter at 9; Promise.all of two rpc("usage_take", { p_qty: 1 }) → sorted ["limit", "ok"]; counter 10 */ });
```

- [ ] **Step 2: Extend the guards:** `usage_counters` verbs `SELECT`, grant `authenticated:SELECT,`; fixture rows in `rls.test.sql` and for A, B, C in `access.test.sql`; `pg_temp.admin_only()` gains `usage_counters`.
- [ ] **Step 3: Run** `npx supabase db reset && npm run test:db && npm run test:int -- tests/integration/usage.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** the migration.
- [ ] **Step 5: Run** the same, then `npm run gen:types && npm run typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `git add supabase/migrations/*_usage_counters.sql supabase/tests/usage.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql tests/integration/usage.test.ts src/lib/database.types.ts`, then `git commit -m "feat(db): AI usage counted per client and month under a row lock, and client_entitlements for members and the engine"`.

---

### Task 4: Entitlements in the app

**Files:**
- Create: `src/lib/plans/entitlements.ts`, `src/components/not-in-plan.tsx`, `src/components/usage-notice.tsx`, `tests/unit/plans/entitlements.test.ts`, `tests/e2e/plans.spec.ts`
- Modify: `src/lib/actions/common.ts`, `src/lib/shell.ts`, `src/app/(app)/layout.tsx`, `src/components/app-sidebar.tsx`, `src/components/client-sections.tsx` (`SettingsSections` items take an optional `module`), `src/app/(app)/clients/[clientId]/layout.tsx`, `tests/unit/shell.test.ts`, `tests/e2e/users.ts`

**Interfaces:**
- Consumes: Task 1's `Entitlements`, `noEntitlements`, `hasModule`, `visibleNav`, `usageNotice`; Task 3's `client_entitlements`; `createServerSupabase`, `getClient`, `getAgencyRole`, `fail`, `CODE_MESSAGES`.
- Produces:
  - `CODE_MESSAGES` gains `PL001`, `PL002`, `PL003` (the Error codes table).
  - `src/lib/plans/entitlements.ts` (`import "server-only"`): `loadEntitlements(supabase: Supabase, clientIds: number[]): Promise<Map<number, Entitlements>>` (one `rpc("client_entitlements")`; a failed call logs the code and returns an empty map, so gated items stay hidden); `getEntitlements = cache(async (clientId: number): Promise<Entitlements>)` (`noEntitlements` when no row); `moduleOn(clientId: number, key: ModuleKey): Promise<boolean>`; `requireModule(clientId: number, key: ModuleKey): Promise<void>` throws `fail(CODE_MESSAGES.PL001)`.
  - `SidebarClient` gains `entitlements?: Entitlements`; the (app) layout fills it from `loadEntitlements` for the listed clients. The sidebar's `Item` gains `module?: ModuleKey`; client items pass through `visibleNav` with the current client's entitlements.
  - `NotInPlan({ clientId, canChange }: { clientId: number; canChange: boolean })`: the spec §8 copy word for word; `canChange` adds the link "Change the plan" to `/clients/<id>/settings/plan`, else the sentence "An owner or admin of your agency can add it." Heading level 1 with `page-title`.
  - `UsageNotice({ usage }: { usage: Entitlements["usage"] })`: one `role="status"` line per metric where `usageNotice` returns text, in `USAGE_METRIC_KEYS` order; nothing otherwise. Rendered by the client layout above `{children}`.
  - `tests/e2e/users.ts`: `putOnPlan(clientId: number, setup: { plan_key?: "starter" | "growth" | "complete" | null; addons?: string[]; internal?: boolean }): Promise<void>` (service-role upsert of `client_plans`); `useAllowance(clientId: number, metric: string, quantity: number): Promise<void>` (service-role `rpc("usage_take", { p_client_id, p_metric, p_qty, p_always: true })`).

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/plans/entitlements.test.ts (fake-supabase)
test("requireModule throws the PL001 message when the module is off", ...);   // client_entitlements → modules ["crm","automations"]; key "calendar"
test("requireModule passes an own account for any module", ...);              // all_modules true
test("loadEntitlements maps rows by client and returns an empty map when the call fails", ...);
test("moduleOn is true for a core key without asking the database", ...);
// tests/unit/shell.test.ts (added)
test("a client item with a module is hidden when the client's plan lacks it", ...);
// tests/e2e/plans.spec.ts (describe.serial; owner M and staff S on a client of their own agency, each with TOTP)
test("a client with no plan keeps its contacts, pipelines and settings", async ({ page }) => { /* putOnPlan(id, { plan_key: null }); staff opens Contacts and Pipelines, both render */ });
test("staff see the near-limit notice in client words", async ({ page }) => { /* putOnPlan(growth); useAllowance(id, "ai_messages", 1200) → "Written replies and drafts: 1,200 of 1,500 used this month." */ });
test("at the allowance the notice says when more come", async ({ page }) => { /* useAllowance to 1,500 → "… all 1,500 for this month are used. More come on the 1st, or sooner if the plan changes." */ });
```

- [ ] **Step 2: Run** `npm test -- tests/unit/plans tests/unit/shell.test.ts` and `npx playwright test tests/e2e/plans.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/plans/entitlements.ts src/components/not-in-plan.tsx src/components/usage-notice.tsx src/lib/actions/common.ts src/lib/shell.ts "src/app/(app)/layout.tsx" src/components/app-sidebar.tsx src/components/client-sections.tsx "src/app/(app)/clients/[clientId]/layout.tsx" tests/unit/plans/entitlements.test.ts tests/unit/shell.test.ts tests/e2e/plans.spec.ts tests/e2e/users.ts`, then `git commit -m "feat(plans): entitlement helper for pages and actions, Not in your plan page, usage notice, sidebar items by module"`.

---

### Task 5: Plans and prices: what each plan includes, allowances, add-on and usage prices

**Files:**
- Modify: `src/components/offer-form.tsx`, `src/lib/actions/offer.ts`, `src/lib/proposals/load.ts`, `tests/unit/proposals/offer-form.test.ts`, `tests/unit/actions/offer.test.ts`, `tests/e2e/plans.spec.ts`

**Interfaces:**
- Consumes: Task 1's form values, `offerSaveProblems`, `OFFER_HELP` lines, `isCore`, `USAGE_METRICS`, `moduleStatusText`; Task 2's `agency_offer.addons`.
- Produces:
  - `loadOfferState` selects `addons` too.
  - `saveAgencyOffer` upserts `addons`, and after the schema passes returns `offerSaveProblems` as field errors (no write) with the overall error "Check the highlighted fields."
  - On each plan card, after its lines: fieldset "What this plan includes" (core modules as text "Always included"; one checkbox per other module, `name` `plans.<key>.includes`, label the module name plus "Coming soon" for a planned one; help `OFFER_HELP.includes`) and fieldset "Monthly allowances" (one number input per metric, label the agency label, help `OFFER_HELP.allowances`). After the plans: card "Add-on prices" (one money field per non-core module, "Coming soon" beside planned ones, help `OFFER_HELP.addonPrices`) and card "Pay per use" (one money field per metric, help `OFFER_HELP.usagePrices`). Read-only for admins, as today.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/actions/offer.test.ts (added)
test("saves addons with the plans", ...);                                  // upsert payload holds addons { modules: { lender_hub: 9700 }, usage: {} }
test("refuses a save whose plan sells a live module it does not include", ...);  // registry with lender_hub live; field error at plans.starter.includes; no upsert
// tests/unit/proposals/offer-form.test.ts (added)
test("core modules show Always included with no checkbox", ...);
test("a planned module's checkbox says Coming soon", ...);
// tests/e2e/plans.spec.ts (added; owner M, admin D)
test("an owner unticks Calendar from Starter, sets an allowance and an add-on price, and they stay after a reload", async ({ page }) => { /* … */ });
test("an admin sees what each plan includes, read-only", async ({ page }) => { /* checkboxes disabled */ });
```

- [ ] **Step 2: Run** `npm test -- tests/unit/actions/offer.test.ts tests/unit/proposals/offer-form.test.ts` and `npx playwright test tests/e2e/plans.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npx playwright test tests/e2e/proposals.spec.ts` (Plans and prices still saves and previews), `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/components/offer-form.tsx src/lib/actions/offer.ts src/lib/proposals/load.ts tests/unit/proposals/offer-form.test.ts tests/unit/actions/offer.test.ts tests/e2e/plans.spec.ts`, then `git commit -m "feat(plans): Plans and prices sets what each plan includes, its AI allowances, add-on prices and pay-per-use prices"`.

---

### Task 6: The Plan tab, the fee following the plan, usage on Billing

**Files:**
- Create: `src/lib/actions/plans.ts`, `src/components/client-plan-form.tsx`, `src/app/(app)/clients/[clientId]/settings/plan/page.tsx`, `tests/unit/actions/plans.test.ts`
- Modify: `src/components/client-sections.tsx` (tab "Plan" after "Billing", same rule), `src/app/(app)/clients/[clientId]/settings/billing/page.tsx`, `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`, `tests/e2e/plans.spec.ts`, `tests/e2e/users.ts`

**Interfaces:**
- Consumes: Task 1's `planSetup`, `sellableAddons`, `planFeeCents`, `defaultFeeChoice`, `usageBill`, `USAGE_METRICS`; Task 2's `client_plan_set`, `client_internal_set`, `client_plans`; Task 3's `client_entitlements`; Task 4's `getEntitlements`; `loadOffer`, `getClient`, `getAgencyRole`, `canManageBilling`, `begin`, `attempt`, `dbFailure`, `recordId`.
- Produces:
  - `setClientPlan(input: { client_id: number; plan_key: PlanKey; addons: ModuleKey[]; fee: "plan" | "keep" }): Promise<ActionResult<{ client_id: number; fee_set: boolean }>>` (`"use server"`): zod refuses a core key ("Core modules are always included") and any key outside `sellableAddons(MODULES, planSetup(...).includes)` ("This module cannot be added yet.") before any call; `rpc("client_plan_set")`; `revalidatePath("/", "layout")`; errors through `dbFailure(error, "change the plan")`.
  - `setClientInternal(input: { client_id: number; internal: boolean }): Promise<ActionResult<{ client_id: number }>>`: `rpc("client_internal_set")`; `PL003` maps through `CODE_MESSAGES`; `revalidatePath("/", "layout")`.
  - Page `/clients/<id>/settings/plan` (title "Plan"): `notFound()` unless `canManageBilling(roles, client.agency_id)`. Shows the spec §6.2 groups; the add-on list is `sellableAddons(...)` plus each planned non-core module the plan lacks, shown with "Coming soon" and no checkbox. Fee radio "Set the monthly fee to the plan price ($691.00)" / "Keep the current fee ($600.00)", chosen at first by `defaultFeeChoice(current fee, the old plan's planFeeCents)`; with no plan price: "This plan has no price yet, so the fee stays as it is." The own-account switch renders for owners only. "On now" lists each module with "Core", "In the plan", "Add-on", "Own account" or "Not in the plan".
  - Billing page (owners and admins) gains "Plan price now: $X" (from `planFeeCents`, or "No plan price yet") and "AI usage this month": per metric the agency label, used, included ("No limit" when null), and, with a usage price, "N beyond the allowance, $Y" from `usageBill`.
  - `tests/e2e/users.ts`: `saveOffer(agencyId: number, prices: { plans?: Partial<Record<PlanKey, number>>; addons?: Partial<Record<ModuleKey, number>> }): Promise<void>` (service-role upsert of `agency_offer` from `DEFAULT_OFFER` with those prices; each priced plan's lines are set to add up to its price, as the schema requires).
  - `AUDIT_LABELS` gains `"plan.assigned": "Changed the plan"`, `"plan.addon_added": "Added an add-on"`, `"plan.addon_removed": "Removed an add-on"`, `"plan.internal_set": "Changed the own-account setting"`.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/actions/plans.test.ts (fake-supabase)
test("sends the plan change for the session's client", ...);   // rpc client_plan_set { p_client_id: 7, p_plan_key: "growth", p_addons: ["lender_hub"], p_use_plan_fee: true }
test("a core module is refused before any call", ...);
test("a planned module is refused as an add-on before any call", ...);   // "ai_agents" → "This module cannot be added yet."
test("staff get the owners-and-admins message", ...);          // CR007 → CODE_MESSAGES.CR007
test("an admin marking an own account gets the owner message", ...);   // PL003
// tests/unit/audit/labels.test.ts (added)
test("plan actions read in words", ...);
// tests/e2e/plans.spec.ts (added; admin D, staff S, owner M)
test("an admin puts a client on Growth with the lender hub add-on and the fee follows the plan", async ({ page }) => { /* saveOffer: Growth $297.00, lender hub add-on $97.00; 1 location → Billing shows $394.00; Audit log shows "Changed the plan" and "Added an add-on" */ });
test("keeping the fee is chosen at first when the fee was negotiated", async ({ page }) => { /* fee 600.00 → "Keep the current fee ($600.00)" checked */ });
test("staff see no Plan tab and get a 404 at its address", async ({ page }) => { /* "This page could not be found." */ });
test("only an owner sees the own-account switch", async ({ page }) => { /* D: absent; M: present */ });
```

- [ ] **Step 2: Run** `npm test -- tests/unit/actions/plans.test.ts tests/unit/audit` and `npx playwright test tests/e2e/plans.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/actions/plans.ts src/components/client-plan-form.tsx "src/app/(app)/clients/[clientId]/settings/plan/page.tsx" "src/app/(app)/clients/[clientId]/settings/billing/page.tsx" src/components/client-sections.tsx src/lib/audit/labels.ts tests/unit/actions/plans.test.ts tests/unit/audit/labels.test.ts tests/e2e/plans.spec.ts tests/e2e/users.ts`, then `git commit -m "feat(plans): Plan tab with plan, add-ons, fee choice and own accounts; Billing shows the plan price and AI usage"`.

---

### Task 7: New client on a plan, and from a proposal option

**Files:**
- Modify: `src/components/new-client-form.tsx`, `src/app/(app)/clients/new/page.tsx`, `src/lib/actions/clients.ts`, `src/components/proposal-section.tsx`, `src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx`, `tests/unit/actions/clients.test.ts`, `tests/e2e/plans.spec.ts`

**Interfaces:**
- Consumes: Task 2's `client_plan_set`; `PLAN_KEYS`, `loadOffer` (plan names); the proposal draft's `option_a`.
- Produces:
  - `createClientWithPack` input gains `planKey: PlanKey` (zod enum, "Choose a plan"); after `create_client_with_pack` it calls `rpc("client_plan_set", { p_client_id, p_plan_key, p_addons: [], p_use_plan_fee: true })`; the result becomes `{ clientId: number; planSet: boolean }`. A failed plan call logs its code and returns `planSet: false`; the form then opens `/clients/<id>/settings/plan` with the notice "The client was created, but its plan could not be set. Set it here." instead of the client page.
  - The New client form gains a required select "Plan" listing the three plans by their saved names, Starter chosen at first; `?plan=<key>` chooses another only when the key is in `PLAN_KEYS` (the `?pack=` rule; anything else is ignored).
  - `ProposalSection` gains `acceptPlans: { key: PlanKey; name: string }[]` (Option A's plan from the draft's `option_a`, then `starter`); once a version is sent it shows one link per entry, "Accepted? Create the client on <name>", to `/clients/new?plan=<key>`.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/actions/clients.test.ts (added)
test("a new client is put on its plan with the plan fee", ...);     // second rpc client_plan_set { p_plan_key: "starter", p_addons: [], p_use_plan_fee: true }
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
- Modify: F's lender-side files as merged: `src/lib/actions/{lenders,programs,submissions,offers}.ts` and the commission actions of `src/lib/actions/money.ts`; `src/app/(app)/clients/[clientId]/funding/{lenders/page,lenders/[lenderId]/page,programs/page,profile/page}.tsx`; the lender sections of the funding deal view and the lender table of `funding/page.tsx` (`src/components/funding/*.tsx`); the nav items or tabs that link to those pages; every F pgTAP file that fails once the gate is on; `supabase/tests/rls.test.sql` (policy expectations); `tests/e2e/plans.spec.ts`

**Interfaces:**
- Consumes: Task 2's `private.module_client_ids`, `private.module_row_guard`; Task 4's `moduleOn`, `requireModule`, `NotInPlan`, `visibleNav`, `putOnPlan`; F's lender tables.
- Produces:
  - For each of `lenders`, `lender_programs`, `lender_agreements`, `lender_commission_rules`, `lender_criteria`, `broker_profiles`, `submissions`, `submission_stips`, `offers`, `commissions` (spec §9.4; confirm the names against F's migrations first and keep this list in the migration's header comment): `create policy <table>_module on public.<table> as restrictive for all to authenticated using (client_id = any (array(select private.module_client_ids('lender_hub')))) with check (client_id = any (array(select private.module_client_ids('lender_hub'))))` and `create trigger module_row_guard before insert or update on public.<table> for each row execute function private.module_row_guard('lender_hub')`.
  - Each exported server action in the lender-side action files calls `await requireModule(clientId, "lender_hub")` right after `begin`. Each lender page renders `<NotInPlan clientId={id} canChange={…} />` when `!(await moduleOn(id, "lender_hub"))`. The lender nav items and tabs carry `module: "lender_hub"`; the deal's lender sections and Funding HQ's lender table render only when it is on.
  - `tests/unit/plans/module-guard.test.ts` holds `GATED_ACTION_FILES: Record<ModuleKey, string[]>` (`lender_hub` → the files above); each later module adds its own entry (spec §4.3).
  - F's pgTAP files that now fail: one line after their fixture clients exist, `insert into public.client_plans (client_id, internal) select id, true from public.clients on conflict (client_id) do update set internal = true;`, nothing else.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/lender_hub_gate.test.sql. Fixtures: agency 1 with A (no lender hub: Starter) and L (Starter plus the lender_hub add-on);
-- one `lenders` row each (superuser, the minimal row F's lenders.test.sql makes).
-- as M (aal2)
select is((select array_agg(client_id) from lenders), (select array[l] from fx), 'lender rows of a client without the lender hub are hidden');
select throws_ok($$insert into lenders (client_id, name) select a, 'X' from fx$$, '42501', null, 'a direct write for a client without the lender hub is refused');   -- columns: the minimal set F's fixture uses
-- superuser with M's claims (what a definer's write looks like)
select throws_ok($$update lenders set name = 'Y' where client_id = (select a from fx)$$, 'PL001', null, 'a definer''s write for a client without the lender hub is refused with PL001');
-- as D: client_plan_set(A, 'starter', '{lender_hub}', false); as M
select is((select count(*) from lenders), 2::bigint, 'adding the lender hub shows the rows again');
-- catalog
select is((select count(*) from pg_policies where schemaname = 'public' and policyname like '%\_module' and permissive = 'RESTRICTIVE'), 10::bigint, 'every lender-side table has its restrictive lender hub policy');
select is((select count(*) from pg_trigger where tgname = 'module_row_guard' and not tgisinternal), 10::bigint, 'every lender-side table has the row guard');
```

```ts
// tests/unit/plans/module-guard.test.ts
test.each(Object.entries(GATED_ACTION_FILES).flatMap(([key, files]) => files.map((file) => [key, file])))(
  "every exported action in %s's file %s calls requireModule", ...);   // source scan: each `export async function` body contains `requireModule(` and the key
test("a lender action refuses with PL001 for a client without the lender hub", ...);   // fake-supabase; client_entitlements without lender_hub; no write call made
// tests/e2e/plans.spec.ts (added; staff S on a client on Starter without the add-on, owner M)
test("staff see no lender pages in the menu and the locked page at a lender address", async ({ page }) => { /* "Not in your plan"; "An owner or admin of your agency can add it." */ });
test("after the add-on, the same staff member opens the lender page", async ({ page }) => { /* putOnPlan(id, { plan_key: "starter", addons: ["lender_hub"] }); reload */ });
test("an owner on the locked page gets the Change the plan link", async ({ page }) => { /* href /clients/<id>/settings/plan */ });
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/plans`, `npx playwright test tests/e2e/plans.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the migration and the app changes.
- [ ] **Step 4: Run** `npx supabase db reset && npm run test:db`. Fix only (a) the F pgTAP files that fail with `PL001` or hidden rows, by the one fixture line above, and (b) the `rls.test.sql` policy checks, whose expected strings for the ten tables gain the restrictive `ALL` policy. Any other failure is a bug in this task.
- [ ] **Step 5: Run** all of Step 2 again, plus the F e2e specs `npx playwright test tests/e2e/{lenders,submissions,funding-money,funding-hq}.spec.ts` (own accounts: unchanged), `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 6: Commit** `git add supabase/migrations/*_lender_hub_gate.sql supabase/tests/lender_hub_gate.test.sql supabase/tests/rls.test.sql <the F test files changed> tests/unit/plans/module-guard.test.ts tests/e2e/plans.spec.ts <the F app files changed>`, then `git commit -m "feat(plans): the lender hub is a gated module: restrictive policies, row guard, locked pages, hidden nav, action checks"`.

---

### Task 9: Demo, go-live and the final gate

**Files:**
- Modify: `scripts/demo-data.ts`, `scripts/seed-demo.ts`, `docs/demo.md`, `docs/go-live.md`, and the docs test in `tests/unit/docs/` if it lists their headings

**Interfaces:**
- Consumes: everything above.
- Produces:
  - The demo agency's offer saves the default plan contents; its clients: one on Starter, the custom roofing build on Growth with a priced add-on, one at 85% of its `ai_messages` allowance (so the notice shows), and the funding and credit repair demo clients as own accounts.
  - `docs/demo.md`: one short section "Plans" saying which demo client shows what.
  - `docs/go-live.md`, before launch: "Open Plans and prices: check what each plan includes and its AI allowances (defaults follow GoHighLevel, [A] until the research lands), and set the add-on and pay-per-use prices." and "After the migration: Trifecta Funding and Trifecta Credit Solutions are own accounts; every other client is on Complete with its fee kept. Move each client to its real plan on its Plan tab."

- [ ] **Step 1: Write the failing check:** extend the demo test (or `tests/unit/docs` if it checks `docs/demo.md` headings) with `the demo has a client near its allowance and an own account`.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run the final gate:** `npx supabase db reset && npm run test:db && npm test && npm run test:int && npm run typecheck && npm run lint && npx playwright test`, then `npm run demo:reset` and open the demo: the notice shows on the near-limit client, the Plan tab shows each client's plan. Expected: every suite PASS, with counts recorded in the commit message body.
- [ ] **Step 5: Commit** `git add scripts/demo-data.ts scripts/seed-demo.ts docs/demo.md docs/go-live.md <the test changed>`, then `git commit -m "chore(plans): demo clients on plans, go-live steps for plans, final gate"`.
