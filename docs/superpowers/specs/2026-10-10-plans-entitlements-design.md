# Plans and entitlements: design

Date: 2026-10-10. Status: draft for Renan's review. Base: 225ea11 (head of the funding branch). Builds right after the funding pack merges (FR61).

Short names: **PG** the Proposal Generator spec `docs/superpowers/specs/2026-10-08-proposal-generator-design.md`; **AO** the Agency OS spec; **F** the funding and credit pack spec `docs/superpowers/specs/2026-10-09-funding-credit-pack-design.md` and **FP** its plan; **EN** the automation engine spec and **EP** its plan; **PP** the GHL parity pack spec; **GR** the GoHighLevel included-features research `.superpowers/sdd/2026-10-09-automation-engine/ghl-providers-research.md` (main checkout, being written on 2026-10-10; until it lands, every "included" or "paid" call below is [A]); **R n** ruling n in `docs/superpowers/rulings/2026-10-07-core-crm-rulings.md`. **[A]** marks an assumption: a default Renan can change.

## 1. Why, and the rulings

Renan, 2026-10-10: "if we sell different packages will we be able to choose what each client gets based off the package they bought?" Then "yes please", and "automations should be in every person's package because that's just a given like ghl".

Binding rulings (Renan, 2026-10-10), restated so this spec stands alone:
- **FR61.** Build right after the funding merge, before the pipelines upgrade. Enforcement is server-side (server actions, definer checks, and RLS where it fits), never UI-only. Trifecta's own internal clients on the `funding` and `credit-repair` packs are exempt: they always get everything. The automation engine checks entitlements in its actions, connectors and builder once this ships.
- **FR62.** The CRM core and automations (builder, workflows, templates) are in every plan and never gated. Plans gate add-on modules only. Usage that costs money per use may carry monthly limits per plan.
- **FR64.** "We are making this just like GHL, but also with our own better features too": every plan includes what GoHighLevel includes in its base plan.
- **FR66.** Trifecta does not charge by use for texts, calls or email. Each client connects its own provider accounts (its own Twilio, its own email sender, its own payment processor) and pays them directly; Trifecta helps it get A2P verified. Every plan includes the conversations inbox with calls, texts and email, the website builder, payments, invoices and memberships (on the client's own processor), and client logins and the mobile app for the client's staff. Per-plan monthly limits remain only for what costs Trifecta money per use: AI features.
- **FR67.** "Follow what GHL does; anything else we add is paid." The default setup is mechanical: a module that matches something GoHighLevel includes for a sub-account is in every plan; a module Trifecta adds beyond GoHighLevel is a paid add-on. GR is the source; the mapping is [A] until it lands. It stays configurable.
- **FR68.** "Anything GHL has people paying for is fine, we do it just like them." Paid add-ons are what GoHighLevel charges sub-accounts for (its AI features and other paid add-ons), billed the way GoHighLevel bills them (flat monthly or per use, per GR), plus Trifecta's own extras. Bring-your-own provider accounts stay the default; a resold phone and email service like GoHighLevel's own is a possible later paid option (§2, Out).
- **Corrections (Renan, 2026-10-10).** The audit tool is internal only: Trifecta audits prospects with it and clients never get it, so it is not a plan module, like Agency HQ and the proposal generator. Each plan's contents (which modules, which limits) are fully configurable in settings: Renan is still deciding what is base and what is paid, so no code wires that split beyond FR62.
- FR65 (GHL parity first, then Trifecta's own features) changes only the build order in ROADMAP.md.

Mission check. **Money:** Trifecta can sell plans and add-ons, a client pays for what it bought, and AI costs stay bounded per client per month. **Time:** one Plan tab per client replaces turning features on by hand, and a plan change applies everywhere at once.

## 2. Scope

In: the module registry with its GoHighLevel defaults (§4); plan contents, AI allowances, add-on and per-use prices on Plans and prices (§5); a plan, add-ons and an own-account flag per client, audited (§6); the AI usage meter and its warnings (§7); what an off-plan module looks like on every surface (§8); one shared check enforced in SQL and TypeScript (§9); the monthly fee following the plan (§10); a new client from an accepted proposal option (§11); downgrade, upgrade and launch (§12); the lender hub as the first gated module (§9.4).

Out:
- Reselling texts, calls or email (FR66). Later, possibly: a resold phone and email service like GoHighLevel's own, as a paid option (FR68). Not planned here.
- Charging cards for plan fees, add-ons or AI usage. Staff invoice by hand until memberships and billing (#9) and the engine's payments phase (EP Tasks 24, 41).
- Proration, trials and self-serve plan changes by the client.
- Per-client allowance overrides (Decision 6).
- Gating anything agency-side (§4.2).

## 3. Words

- **Module:** a key in `MODULE_KEYS` (`src/lib/proposals/modules.ts`) naming one sellable part of the app. Proposals already price their lines by module (PG §6).
- **Core:** `crm` and `automations`: in every plan, never gated, never offered as a choice (FR62). Core covers contacts, companies, deals, pipelines, tasks, notes, custom fields, smart lists, import and export, the client dashboard and its basic reports, team logins and roles, and the automation builder, workflows and templates.
- **Plan:** one of the three keys `starter`, `growth`, `complete` (`PLAN_KEYS`, PG §7), with a price per location, the modules it includes and its monthly AI allowances.
- **Add-on:** one module turned on for one client without changing its plan.
- **Own account:** a client that is Trifecta's own business (`internal`). Every module on, no allowance (FR61).
- **Allowance:** the units of one AI usage metric a plan includes per client per calendar month.
- **Usage price:** the price per unit beyond the allowance. None means the feature stops at the allowance.
- **On:** a module is on for a client when it is core, the client is an own account, the client's plan includes it, or the client has it as an add-on.

## 4. Modules

### 4.1 Today's keys and their defaults (FR67)

`ModuleEntry` gains `ghl_included: boolean`: true when GoHighLevel includes the module for a sub-account (cite the GR row in a comment), which puts it in every plan by default. Core keys carry `true`.

| Key | Name (agency side) | Status when this builds | Default | Basis |
|---|---|---|---|---|
| `crm` | CRM and pipelines | live | core | FR62 |
| `automations` (new) | Workflows and automations | planned; the engine's pull request makes it live | core | FR62 |
| `inbox` | Conversations inbox and texting | planned | every plan | FR66; GR [A] |
| `calendar` | Calendar and booking | planned | every plan | FR64; GR [A] |
| `website_forms` | Website and intake forms | planned | every plan | FR66; GR [A] |
| `campaigns` | Reminders, follow-up and review campaigns | planned | every plan | FR64 (review requests); GR [A] |
| `billing` | Memberships and billing | planned | every plan | FR66; GR [A] |
| `attribution` | Lead-source tracking and reports | planned | every plan | FR64 (basic reports); GR [A] |
| `integrations` | Connections to your other tools | planned | every plan | GR [A] |
| `ai_agents` | AI receptionist | planned | paid add-on | FR64, FR68 |
| `lender_hub` | Lender matching, submissions and commissions | live once F2 ships (FP Task 25) | paid add-on | FR67: GoHighLevel has no lender side |

### 4.2 Keys still to come, and what is never a module

Each registers in the pull request that starts its module (§4.3). Names are [A].

| Future key | Module | Default |
|---|---|---|
| `client_app` | Client logins and the mobile app (#11) | every plan (FR66) |
| `assistant` | The side panel that answers questions and drafts (2b) | paid add-on (FR68: AI) |
| `content_studio` | Posts, emails and blog drafts in the client's voice (2d) | paid add-on |
| `get_found` | Get found in AI search and ads (4b) | paid add-on |
| `outbound` | Reactivation runs to the client's own past customers (2e) | paid add-on |
| `money_scan` | The monthly money-left-on-the-table check (flagship 1) | paid add-on |
| `revenue_tracking` | Marketing-to-revenue tracking (flagship 2, #6) | paid add-on; basic reports stay in `attribution` |

Never modules, because they are Trifecta's own tools and sit outside plans: Agency HQ, the proposal generator, Plans and prices, Team, Audit log, the audit tool (2c), and Trifecta's own outbound prospecting.

### 4.3 How a module registers

In the pull request that starts a module:
1. Add its key to `MODULE_KEYS` and its entry to `MODULES` with `status: "planned"` and `ghl_included` from GR.
2. When `ghl_included` is true, a migration replaces `private.default_plan_setup` with the key added and appends the key to `includes` of every saved plan in `agency_offer.plans`, so every plan gets it (FR67). `DEFAULT_PLAN_SETUP` changes in the same commit; the pinning tests (§15) fail if the two differ. A paid key changes neither: no plan includes it until the owner ticks it.
3. Gate every surface by §8 and §9: nav items carry `module`; pages call `moduleOn` and render the locked page; server actions call `requireModule`; definer functions call `private.require_module` after the access check; tables get the restrictive `<table>_module` policy and the `module_row_guard` trigger; public pages answer 404 when the module is off; scheduled jobs skip clients where it is off.
4. A per-use cost to Trifecta registers a usage metric (§7.1).
5. Status turns `live` in the pull request that ships the module (the PG §6 rule, unchanged).

## 5. Plans on Plans and prices

### 5.1 What a plan holds

In `agency_offer.plans`, beside today's name, prices, lines, usage text and term (PG §7):
- `includes`: the non-core modules the plan includes.
- `allowances`: per usage metric, the units included per month; `null` means no limit.

In a new column `agency_offer.addons`, for the whole offer:
- `modules`: the monthly price of each add-on module, flat per client [A, Decision 4]. No price means none set yet.
- `usage`: the price per unit beyond the allowance, per metric. No price means the feature stops at the allowance.

A plan saved before this feature, and an agency with no saved offer, read with the defaults (§5.3). The same rule lives in TypeScript (`planSetup`) and SQL (`private.plan_config`). A metric missing from `allowances` takes its own default, so adding a metric needs no data change.

### 5.2 Editing

On each plan card, owners see two new groups:
- **What this plan includes.** Core modules read "Always included", with no checkbox. Every other module has a checkbox. A planned module shows "Coming soon" beside its name and may be ticked: it is then included when it ships and turns on by itself the day its status becomes live [A, Decision 8]. It is never sold as live: proposals keep hiding planned lines and keep saying "Coming with …" (PG §6, unchanged).
- **Monthly allowances.** One whole number per metric, blank for no limit. Help: "Counted per client per calendar month. Trifecta's own accounts are never limited."

Under the plans, two cards:
- **Add-on prices:** one money field per non-core module, "Coming soon" beside planned ones.
- **Pay per use:** one money field per metric. Help: "Price per unit beyond the allowance. Leave it blank and the feature stops at the allowance until the 1st."

Admins read the page and staff get a 404 (PG §7, unchanged). The existing audit row `settings.agency_offer.update` covers every change, now including `addons`.

Save check, at save time only so an old row always reads: a live module with a line on a plan must be in that plan's `includes`. "This plan has a line on Lender matching, submissions and commissions but does not include it. Tick it under What this plan includes, or remove the line."

### 5.3 Default setup (FR67) [A until GR lands]

No prices are seeded: Renan sets every price (PG §7).

| | Starter | Growth | Complete |
|---|---|---|---|
| Includes | every non-core `ghl_included` key: `attribution`, `billing`, `calendar`, `campaigns`, `inbox`, `integrations`, `website_forms` | the same | the same |
| `ai_messages` allowance | 500 [A] | 1,500 [A] | 3,000 [A] |
| `ai_voice_minutes` allowance | 100 [A] | 300 [A] | 600 [A] |

Paid add-ons (`ai_agents`, `lender_hub`) are in no plan by default. Renan may tick them into Growth or Complete, or sell them to one client as an add-on.

## 6. Clients on plans

### 6.1 The record

`client_plans`, one row per client: `plan_key` (`starter`, `growth`, `complete`, or null for no plan yet), `addons` (module keys), `internal` (own account) and `updated_by`. Owners and admins read it; only the two functions below write it. Staff never see a plan or a price: they learn only which modules are on (§9.1).

### 6.2 The Plan tab

`/clients/<id>/settings/plan`, a "Plan" tab after Billing, for owners and admins; staff get a 404.
- **Plan:** Starter, Growth or Complete, each with its price per location and what it includes. A client with no plan reads "No plan yet: only the CRM and automations are on."
- **Add-ons:** a checkbox per live, non-core module the chosen plan does not include. Planned modules show "Coming soon" and cannot be ticked: they cannot be sold as live.
- **Fee:** "Set the monthly fee to the plan price ($691.00)" or "Keep the current fee ($600.00)", defaulting per §10.
- **Own account** (owners only): "Trifecta's own business: everything on, no allowances."
- **On now:** each module with why it is on (Core, In the plan, Add-on, Own account) or "Not in the plan"; and this month's AI usage.

`client_plan_set` writes the plan, the add-ons and, when asked, the fee, in one transaction; `client_internal_set` writes the flag (owners only). Audit rows hold keys only: `plan.assigned` (`{"plan_key"}` before and after), `plan.addon_added` and `plan.addon_removed` (`{"module"}`), `plan.internal_set` (`{"internal"}`). A fee change writes the existing `settings.client_billing.update` row. Changes apply at once [A].

### 6.3 New clients

The New client form gains a required Plan field, Starter chosen at first [A, Decision 7], or the plan `?plan=` names (§11). Creating the client then puts it on that plan with the plan's fee. A client made any other way (a script, a test) has no plan until an admin sets one, so only the core is on.

### 6.4 Own accounts (FR61)

At launch, every client on the `funding` or `credit-repair` pack becomes an own account. An owner may also mark another client as Trifecta's own, such as the agency's own `ai-agency` client [A, Decision 3]. An own account has every module on; its AI usage is counted but never limited; its plan and add-ons are kept and ignored while the flag is on.

## 7. AI allowances (FR62, FR66)

### 7.1 Metrics

`USAGE_METRICS` in `src/lib/plans/setup.ts`:

| Key | Unit | Agency label | Client-team label | Counted | At the allowance, with no usage price |
|---|---|---|---|---|---|
| `ai_messages` | one message or draft the app writes | AI messages and drafts | Written replies and drafts | before it is written | Refused with `PL002`; the person sees it at once and nothing is lost |
| `ai_voice_minutes` | one started minute | AI receptionist minutes | Receptionist minutes | after each call, always | Calls are never cut; new calls go to the business's usual line until the 1st (receptionist carry, §16) |

Texts, calls and email are not metered: each client pays its own providers (FR66). Registering a metric means adding it to `USAGE_METRICS` and to the allowances of `private.default_plan_setup`, under the same pinning tests.

### 7.2 Counting

Per client, per metric, per calendar month in the client's time zone (`clients.timezone`; it renews on the 1st). `usage_take(client, metric, quantity, always)` answers:
- `ok`: within the allowance, no limit set, or an own account. Counted.
- `billed`: beyond the allowance with a usage price. Counted.
- `limit`: beyond the allowance with no usage price. Counted only when `always` is set (minutes after a call), otherwise not.

Each counter is locked while it is read and written, so two calls at once cannot both take the last unit. A plan change mid-month applies the new allowance to the month's count so far [A].

### 7.3 Warnings

Everyone who works on the client sees a notice above the client's pages for each metric that stops at its allowance (no usage price):
- At 80% [A]: "Written replies and drafts: 412 of 500 used this month."
- At the allowance: "Written replies and drafts: all 500 for this month are used. More come on the 1st, or sooner if the plan changes." For minutes: "Receptionist minutes: all 600 for this month are used. Calls go to your usual line until the 1st, or sooner if the plan changes."

A metric with a usage price never stops, so it shows no notice; the Billing tab (owners and admins) lists, per metric, the units used, the allowance, the units billed beyond it and their amount.

## 8. Off-plan, surface by surface

| Surface | When the module is off | Why |
|---|---|---|
| Sidebar and settings tabs | Hidden | A menu lists only what the account can use, so nobody clicks into a dead end. |
| Buttons and panels inside core pages (a Text button on a contact, a Book button on a deal, the lender sections of a deal) | Hidden | The same; a disabled control offers the client's team no way forward. |
| A module page reached by its address (a bookmark, an old link, a tab left open across a downgrade) | Locked page "Not in your plan" | It says why the page is gone and that nothing was deleted; a 404 would look like lost data. |
| Server actions, definer functions, table reads and writes | Refused with `PL001`; rows hidden by RLS | FR61: server-side, never UI-only. |
| Automation builder | Open (FR62). A trigger or action whose module is off is listed with "Not in your plan" and cannot be added. A published step whose module was turned off fails visibly in the run log with `PL001` and creates a staff task; it is never skipped silently. | Engine carry (§16). |
| Public pages of a module (a booking page, a form, a website) | 404 | The public never learns about plans. |
| The Plan tab (owners and admins) | Every module with its state | The one place to change it. |
| Agency-side tools (§4.2) | Never gated | They are outside plans. |

The locked page names no module, so no AI or tool word reaches the client's team:
- Heading: "Not in your plan"
- Text: "This part of the app is not in this account's plan. Nothing was deleted: what was saved here comes back when it is added again."
- Owners and admins also get the link "Change the plan" (the Plan tab); everyone else reads "An owner or admin of your agency can add it."

## 9. Enforcement

### 9.1 One rule, in SQL

- `private.client_has_module(p_client_id, p_module)`: true for a core key; otherwise true for an own account, an add-on, or a module the client's plan includes (through `private.plan_config`, so the defaults apply), and false for a client with no plan row. Every check below calls it.
- `private.module_client_ids(p_module)`: the clients the caller reaches (aal2) where the module is on. Granted to `authenticated`, because policies run as the caller.
- `private.require_module(p_client_id, p_module)`: raises `PL001`. The first check after the access check in every definer of a gated module.
- A gated module's tables get a restrictive policy, `<table>_module ... as restrictive for all to authenticated using (client_id = any (array(select private.module_client_ids('<key>')))) with check (...)`. Restrictive policies combine with AND, so the table's own policies stay as written.
- `private.module_row_guard()`, a `before insert or update` trigger taking the key: refuses with `PL001` when a signed-in user writes a row for a client where the module is off, including through a definer. Jobs and the service role carry no user and pass, so a downgrade never breaks a background job's bookkeeping.
- `public.client_entitlements(p_client_ids)`: for each listed client the caller reaches, whether everything is on, the module keys that are on, and this month's AI usage with each allowance. No plan name and no price. For `authenticated` and for `service_role` (the engine).

### 9.2 TypeScript

`src/lib/plans/entitlements.ts`, server only: `getEntitlements(clientId)` (one call per request), `moduleOn(clientId, key)` for pages, `requireModule(clientId, key)` for server actions. Pure helpers in `src/lib/plans/setup.ts`: `hasModule(entitlements, key)` and `visibleNav(items, entitlements)`. Every gated page checks for itself, not only its layout, because a layout does not re-render on navigation and does not stop its pages from rendering; every server action checks for itself, because a page check does not cover the actions it uses (§ "Next.js guides" in the plan).

### 9.3 Codes

| Code | Raised by | Message (`CODE_MESSAGES`) |
|---|---|---|
| PL001 | `private.require_module`, `module_row_guard`, `requireModule` | Not in your plan. This feature is off for this account. |
| PL002 | an `ai_messages` request at the allowance | This month's allowance is used up. More come on the 1st, or sooner if the plan changes. |
| PL003 | `client_internal_set` by an admin | Only an owner can mark an account as Trifecta's own. |

A staff member refused by `private.require_client_admin` keeps Team & roles' `CR007`; a client the caller cannot reach keeps `42501`.

### 9.4 The first gated module: the lender hub

F's lender-side tables (as merged: `lenders`, `lender_programs`, `lender_agreements`, `lender_commission_rules`, `lender_criteria`, `broker_profiles`, `submissions`, `submission_stips`, `offers`, `commissions`; F §13) get the restrictive policy and the guard for `lender_hub`; its lender, program and profile pages lock; its nav items and deal sections hide; its lender actions call `requireModule`. Trifecta Funding and Trifecta Credit Solutions are own accounts, so nothing changes for Dave; an outside broker would need the add-on. Funding HQ, the vault, fees, the document link and credit repair stay part of the `funding` and `credit-repair` packs.

## 10. Billing

- **Fee from the plan:** the plan's monthly price times the client's locations (at least 1), plus the monthly price of each add-on that has one. Example: Growth at $297.00, 2 locations and a $97.00 add-on make $691.00.
- **When it applies:** on a plan or add-on change, the admin chooses "Set the monthly fee to the plan price" or "Keep the current fee". The first is chosen at first when the client has no fee yet, or its fee equals what its old plan and add-ons made; otherwise "Keep" is chosen, so a negotiated fee is never overwritten unseen. A plan with no price yet leaves the fee as it is and says so.
- **Price edits:** a new price on Plans and prices does not change existing clients' fees [A, Decision 2]. The Billing tab shows "Plan price now: $X" beside the fee, so a gap is visible.
- The setup fee is not touched [A]. Own accounts are not touched.
- **AI usage:** units beyond the allowance with a usage price show on the Billing tab with their amount, invoiced by hand until #9.
- `client_billing` keeps its shape and its audit trigger.

## 11. Proposals

A prospect accepts by reply or booking (PG §2), so a person records which option was taken. Once a proposal is sent, the deal's Proposal section shows "Accepted? Create the client on Growth" (the Option A plan) and "… on Starter" (Option B). Each opens `/clients/new?plan=<key>`: the plan is chosen at first only when the key is one of `PLAN_KEYS` (the `?pack=` rule), and creating the client puts it on that plan with the plan's fee.

## 12. Downgrade, upgrade and launch

- **Downgrade** (another plan, an add-on removed, the own-account flag off): nothing is deleted. Rows stay and RLS hides them; writes are refused; nav items hide; pages lock; public pages answer 404; workflow steps that need the module fail visibly; jobs skip the client. **Upgrade** brings everything back as it was.
- **Exports:** today's CSV and GHL exports hold core data only and are unchanged; a module's own export follows its gate.
- **Launch:** one idempotent backfill marks every `funding` and `credit-repair` client as an own account and puts every other existing client on Complete, fee kept [A, Decision 1]; each row writes `plan.assigned` with no actor (the system). An agency with no saved offer reads the defaults, so nothing built today disappears.

## 13. Data

Migrations follow R6, R7, R11, R12: created with `supabase migration new`, never edited after commit, explicit grants, `search_path = ''`, `execute` revoked from `public` and `anon`.

| Object | Shape | Who |
|---|---|---|
| `client_plans` | `client_id` (primary key, references `clients` on delete cascade), `plan_key` (null or `starter`, `growth`, `complete`), `addons text[]` (no nulls, no repeats, no core key, at most 30, each `^[a-z][a-z0-9_]*$`), `internal boolean`, `updated_by` (references `auth.users` on delete set null), timestamps | Select: owners and admins (`private.admin_client_ids()`). Writes: only `client_plan_set` and `client_internal_set`. |
| `usage_counters` | `client_id`, `metric` (`^[a-z][a-z0-9_]*$`), `month` (the 1st), `used` (≥ 0), timestamps; primary key `(client_id, metric, month)` | Select: owners and admins. Writes: only `usage_take`. |
| `agency_offer.addons` | jsonb object, at most 20,000 bytes | As `agency_offer` today (PG §7); audited with it. |

Functions: `private.default_plan_setup(text)`, `private.plan_config(bigint, text)`, `private.client_has_module(bigint, text)`, `private.module_client_ids(text)`, `private.require_module(bigint, text)`, `private.module_row_guard()`, `private.backfill_client_plans()`, `private.usage_take(bigint, text, int, boolean)`; user-called `public.client_plan_set(bigint, text, text[], boolean)` and `public.client_internal_set(bigint, boolean)`; `public.client_entitlements(bigint[])` for `authenticated` and `service_role`; `public.usage_take(bigint, text, int, boolean)` for `service_role` only.

## 14. Security

- Plans, add-ons, prices and fees are seen by owners and admins only; staff learn which modules are on and how much of an allowance is used.
- Only owners set the own-account flag, and every change is audited.
- `public.usage_take` is for the service role only, so no member can spend or inflate a client's allowance through the API; a user-facing AI feature calls `private.usage_take` from its own definer after its checks.
- `client_entitlements` returns rows only for clients the caller reaches.
- Audit rows hold ids and keys only. The public sees a 404, never a plan word. No AI or tool name appears in copy the client's team reads (the locked page, the notices, the client-team metric labels).

## 15. Testing

- **Unit (Vitest):** `DEFAULT_PLAN_SETUP` pinned to the literal of §5.3 and equal to the registry's `ghl_included` keys; `planSetup` on old and partial plans; `planFeeCents` with the §10 example, no locations and no price; `usageState` at 79%, 80%, 100% and with no limit; `usageBill`; `hasModule` and `visibleNav`; the offer schema refusing core keys and reading an old row; the save check; `requireModule` and the server actions with the fake client; the audit labels.
- **pgTAP:** `private.default_plan_setup` pinned to the same literal; the fallbacks of `plan_config`; `client_has_module` for core, plan, add-on and own account; `client_plan_set` (fee example, keep, refusals, CR007 for staff, 42501 for another agency, audit rows); `client_internal_set` (PL003 for an admin); the row guard and nothing deleted on downgrade; `module_client_ids` without MFA; the backfill and its second run; `usage_take` at the allowance, with a price, with `always`, for an own account, across a month boundary in the client's zone; `client_entitlements` for staff, another agency and the service role; the lender hub's policies; no new function executable by `anon`.
- **Integration:** two `usage_take` calls at once for the last unit: one `ok`, one `limit`.
- **E2E (Playwright):** an owner edits plan contents; an admin puts a client on Growth with an add-on and the fee follows; staff get a 404 at the Plan tab; the usage notice; a client on no plan keeps its CRM pages; a client without the lender hub sees no lender nav and the locked page; a new client from a proposal option lands on its plan.

## 16. Carries

- **Automation engine (FR61):** every trigger, action and connector declares its module (`automations` for the engine's own, `inbox` for texts and calls, `calendar` for bookings and so on); the builder lists off-plan ones as "Not in your plan" and cannot add them; publish refuses them; at run time a step whose module is off fails visibly with `PL001` and a staff task, and a text is never dropped silently; AI steps call `private.usage_take(client, 'ai_messages', 1, false)` and treat `limit` as a visible failure. Connectors use `client_entitlements` with the service role.
- **AI receptionist (#3):** after each call `usage_take(client, 'ai_voice_minutes', minutes, true)`; on `limit`, hand new calls to the business's usual line until the 1st.
- **Side panel (2b) and content studio (2d):** their definers call `private.usage_take(client, 'ai_messages', 1, false)` before calling the model and raise `PL002` on `limit`.
- **Client logins (#11):** for client users the locked page's last line reads "Ask your account manager to add it."
- **Memberships and billing (#9), engine payments:** invoice the plan fee, add-ons and billed usage.
- **Every future module:** §4.3.

## 17. Decisions for Renan

1. **Existing clients at launch** go on Complete with their fees unchanged; funding and credit repair become own accounts. (Recommended: yes; nothing disappears, and you move each client to its real plan afterwards.)
2. **Price edits** on Plans and prices do not change existing clients' fees; the Billing tab shows the gap. (Recommended: yes; no client's bill rises unseen.)
3. **Own-account flag:** owners may set it on any client, and launch sets it on the funding and credit-repair clients. (Recommended: yes, so the agency's own client counts too. Read strictly, FR61 names only those two packs.)
4. **Add-on prices** are flat per client per month, not per location. (Recommended: yes, until GR shows GoHighLevel's way.)
5. **AI allowances** default to 500, 1,500 and 3,000 messages and 100, 300 and 600 minutes, with no usage price, so AI stops at the allowance until you set one. (Recommended: start there; replace with GR's numbers when it lands.)
6. **No per-client allowance override:** a client that needs more moves to a bigger plan, or you set a usage price. (Recommended: yes.)
7. **New clients start on Starter** in the New client form. (Recommended: yes.)
8. **Planned modules can be ticked into a plan** as "included when it ships", so FR67's default can hold them before they ship. (Recommended: yes; proposals still never sell them as live.)
9. **Warning at 80%** of an allowance. (Recommended: yes.)
