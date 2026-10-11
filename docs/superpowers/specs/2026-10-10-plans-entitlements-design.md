# Plans and entitlements: design

Date: 2026-10-10. Status: draft for Renan's review, with his answers of 2026-10-10 (FR69, FR70, FR73) and the approved launch prices of `docs/offers/pricing.md` (FR72) folded in. Base: 225ea11 (head of the funding branch). Builds right after the funding pack merges (FR61).

Short names: **PG** the Proposal Generator spec `docs/superpowers/specs/2026-10-08-proposal-generator-design.md`; **AO** the Agency OS spec; **F** the funding and credit pack spec `docs/superpowers/specs/2026-10-09-funding-credit-pack-design.md` and **FP** its plan; **EN** the automation engine spec and **EP** its plan; **PP** the GHL parity pack spec; **GR** the GoHighLevel research `.superpowers/sdd/2026-10-09-automation-engine/ghl-providers-research.md` in the main checkout (read 2026-10-10 from public pages; §6 "Websites, forms, memberships, client portal, mobile app, users" and §7 "Pricing model"); **EN28** the ruling at the end of that folder's `progress.md`; **PR** `docs/offers/pricing.md` (costs, market prices and the approved price list); **R n** ruling n in `docs/superpowers/rulings/2026-10-07-core-crm-rulings.md`. **[A]** marks an assumption: a default Renan can change.

## 1. Why, and the rulings

Renan, 2026-10-10: "if we sell different packages will we be able to choose what each client gets based off the package they bought?" Then "yes please", and "automations should be in every person's package because that's just a given like ghl".

Binding rulings (Renan, 2026-10-10), restated so this spec stands alone:
- **FR61.** Build right after the funding merge, before the pipelines upgrade. Enforcement is server-side (server actions, definer checks, and RLS where it fits), never UI-only. Trifecta's own internal clients on the `funding` and `credit-repair` packs are exempt: they always get everything. The automation engine checks entitlements in its actions, connectors and builder once this ships.
- **FR62.** The CRM core and automations (builder, workflows, templates) are in every plan and never gated. Plans gate add-on modules only. Usage that costs money per use may carry monthly limits.
- **FR64.** "We are making this just like GHL, but also with our own better features too": every plan includes what GoHighLevel includes in its base plan.
- **FR66.** Trifecta does not charge by use for texts, calls or email. Each client connects its own provider accounts (its own Twilio, its own email sender, its own payment processor) and pays them directly; Trifecta helps it get A2P verified. Every plan includes the conversations inbox with calls, texts and email, the website builder, payments, invoices and memberships (on the client's own processor), and client logins and the mobile app for the client's staff. Monthly limits remain only for what costs Trifecta money per use: AI features.
- **FR67.** "Follow what GHL does; anything else we add is paid." The default setup is mechanical: a module that matches something GoHighLevel includes for a sub-account is in every plan; a module Trifecta adds beyond GoHighLevel is a paid add-on. GR is the source. It stays configurable.
- **FR68.** "Anything GHL has people paying for is fine, we do it just like them." Paid add-ons are what GoHighLevel charges sub-accounts for, billed the way GoHighLevel bills them, plus Trifecta's own extras. Bring-your-own provider accounts stay the default; a resold phone and email service like GoHighLevel's own is a possible later paid option (§2, Out).
- **EN28 item 15 (overridden by FR68).** AI features are a paid add-on mirroring GoHighLevel's AI add-on pricing ($50 and $97 per client account) with a monthly cap, on Trifecta's own AI key; a client without the add-on gets no AI.
- **FR69 (Renan's answers, 2026-10-10).** The AI add-on is billed as GoHighLevel bills its AI add-on: flat monthly per client account, in the two tiers GR publishes, each with a fair-use monthly cap rather than a per-unit charge, unless GoHighLevel charges per unit for that item. The other answers are in §17.
- **FR70.** Trifecta's own accounts are three: Trifecta AI Agency (the agency's own client account), Trifecta Funding and Trifecta Credit Solutions. All three get the own-account flag: every module and the AI add-on on, no limits. Trifecta Funding and Trifecta Credit Solutions get it from the launch backfill; an owner marks Trifecta AI Agency on its Plan tab at go-live, because the `ai-agency` pack can also be sold to marketing-agency clients (PL6). Funding and credit client-facing copy still shows only "Trifecta Funding" or "Trifecta Credit Solutions", with no "AI" in it.
- **FR72.** Renan approved every recommendation in PR "for now, with the option to change it": Starter $497 a month with AI Plus included, Growth $997, Complete $2,297; setup fees by business type; the AI tiers shown to clients as "AI Plus" ($50) and "AI Pro" ($97), internal keys unchanged, AI Pro capped at 5,000 written replies and 1,500 receptionist minutes a month; the add-on prices; annual prepay at 2 months free on the monthly fee. These are the seeded defaults (§5.3). Every price, cap, inclusion and display name stays editable on Plans and prices by owners, every edit is audited, and no edit changes an existing client's fee (FR69).
- **FR73.** AI tiers and add-ons bill per location, the same as the packages: a GoHighLevel sub-account is one location, so per location mirrors GoHighLevel's per-sub-account billing. The AI caps are per location too. This replaces "per client account" in EN28 and FR69 above.
- **Corrections (Renan, 2026-10-10).** The audit tool is internal only: Trifecta audits prospects with it and clients never get it, so it is not a plan module, like Agency HQ and the proposal generator. Each plan's contents (which modules, which limits) are fully configurable in settings: no code wires which modules are base and which are paid beyond FR62.
- FR65 (GHL parity first, then Trifecta's own features) changes only the build order in ROADMAP.md.

Mission check. **Money:** Trifecta sells plans and add-ons the way GoHighLevel agencies already sell them, a client pays for what it bought, and AI costs stay bounded per client per month. **Time:** one Plan tab per client replaces turning features on by hand, and a plan change applies everywhere at once.

## 2. Scope

In: the module registry with its GoHighLevel defaults (§4); plan contents, add-on prices and the two AI tiers on Plans and prices (§5); a plan, add-ons, an AI tier and an own-account flag per client, audited (§6); the AI usage meter, its caps and warnings (§7); what an off-plan module looks like on every surface (§8); one shared check enforced in SQL and TypeScript (§9); the monthly fee following the plan (§10); a new client from an accepted proposal option (§11); downgrade, upgrade and launch (§12); the lender hub as the first gated module (§9.4).

Out:
- Reselling texts, calls or email (FR66). Later, possibly: a resold phone and email service like GoHighLevel's own, as a paid option (FR68). Not planned here.
- Per-unit charges of any kind: no GoHighLevel item Trifecta mirrors today is billed per unit once its AI add-on is bought (GR §7). A per-unit price comes with the first feature that needs one.
- Charging cards for plan fees or add-ons. Staff invoice by hand until memberships and billing (#9) and the engine's payments phase (EP Tasks 24, 41).
- Proration, trials and self-serve plan changes by the client.
- Per-client cap overrides (FR69).
- Gating anything agency-side (§4.3).

## 3. Words

- **Module:** a key in `MODULE_KEYS` (`src/lib/proposals/modules.ts`) naming one sellable part of the app. Proposals already price their lines by module (PG §6).
- **Core:** `crm` and `automations`: in every plan, never gated, never offered as a choice (FR62). Core covers contacts, companies, deals, pipelines, tasks, notes, custom fields, smart lists, import and export, the client dashboard, team logins and roles, and the automation builder, workflows and templates.
- **Plan:** one of the three keys `starter`, `growth`, `complete` (`PLAN_KEYS`, PG §7), with a price per location, the modules it includes, and optionally an AI tier it includes.
- **Add-on:** one module turned on for one client without changing its plan, at a flat monthly price per location (FR73).
- **AI tier:** GoHighLevel's AI add-on mirrored (GR §7): internal key `growth` (shown as "AI Plus") or `unlimited` (shown as "AI Pro"), each with a display name, a flat monthly price per location, the AI modules it turns on, and a fair-use monthly cap per location for each AI usage metric (FR72, FR73).
- **Service:** work Trifecta prices but the app does not switch on (an outside software connection, content done for you). Priced on Plans and prices, billed by hand.
- **Cap:** the units of one AI usage metric a client may use per calendar month under its AI tier: the tier's cap per location times the client's locations (at least 1, FR73).
- **Own account:** a client that is Trifecta's own business (`internal`). Every module on, no cap (FR61).
- **On:** a module is on for a client when it is core, the client is an own account, the client's plan includes it, the client has it as an add-on, or the client's AI tier includes it.

## 4. Modules

### 4.1 Today's keys and their defaults (FR67, GR §6–7)

`ModuleEntry` gains `ghl: "included" | "ai" | "extra"`, which only seeds the defaults:
- `included`: GoHighLevel lists it among "All Core Features" on every plan (GR §6, https://www.gohighlevel.com/pricing), so every plan includes it.
- `ai`: part of GoHighLevel's paid AI Employee (GR §7, https://help.gohighlevel.com/support/solutions/articles/155000006652-ai-product-pricing), so both AI tiers include it.
- `extra`: beyond what GoHighLevel offers a sub-account, so it is a paid add-on on its own.

Core keys carry `included`.

| Key | Name (agency side) | Status when this builds | `ghl` | GR basis |
|---|---|---|---|---|
| `crm` | CRM and pipelines | live | core | §6 "CRM and pipelines", "unlimited contacts and unlimited users" |
| `automations` (new) | Workflows and automations | planned; the engine's pull request makes it live | core | §6 "workflow automation"; FR62 |
| `inbox` | Conversations inbox and texting | planned | `included` | §6 "unified conversations"; FR66 |
| `calendar` | Calendar and booking | planned | `included` | §6 "booking calendars" |
| `website_forms` | Website and intake forms | planned | `included` | §6 "website and funnel builder", "domain management", "forms, surveys and quizzes" |
| `campaigns` | Reminders, follow-up and review campaigns | planned | `included` | §6 "reputation management"; reminders and follow-up run on "workflow automation" |
| `billing` | Memberships and billing | planned | `included` | §6 "payments and invoicing", "courses, communities"; FR66 |
| `integrations` | Connections to your other tools | planned | `included` | §6 "API access" [A: the module is wider than API access] |
| `attribution` | Lead-source tracking and reports | planned | `included` | Not in §6's list; FR64 and PR §4 put basic lead-source reports in every package |
| `ai_agents` | AI receptionist | planned | `ai` | §7 AI Employee: Voice and Conversation AI |
| `lender_hub` | Lender matching, submissions and commissions | live once F2 ships (FP Task 25) | `extra` | GoHighLevel has no lender side |
| `white_label` (new) | White-label: the client's logo, colors and business name inside the app, its own web address, branded emails and client links, a branded mobile app later (ROADMAP row WL, builds on 1b) | planned; the white-label pull request makes it live | `extra` | Beyond what GoHighLevel includes for a sub-account (FR67, FR74); price [A] — research before build (PR §5) |

### 4.2 Keys still to come

Each registers in the pull request that starts its module (§4.4), with the plans and prices PR gives it (FR72). Key names are [A].

| Future key | Module | `ghl` | In these plans by default | Add-on price, monthly / setup | Basis |
|---|---|---|---|---|---|
| `client_app` | Client logins and the mobile app for the client's staff (#11) | `included` | all | — | GR §6 "the mobile app"; FR66 |
| `assistant` | The side panel that answers questions and drafts (2b) | `ai` | through its AI tier | — | GR §7 Conversation AI |
| `content_studio` | Drafting posts, emails and blogs in the client's voice (2d) | `ai` | through its AI tier | — | GR §7 Content AI; content done for you is a priced service (§5.3) |
| `revenue_tracking` | Lead-to-paid-job tracking (flagship 2, #6) | `extra` | Growth, Complete | $147 / $397 | PR §5; basic lead-source reports stay in `attribution` |
| `money_scan` | The monthly money-left-on-the-table scan (flagship 1) | `extra` | Growth, Complete | $197 / $297 | PR §5 |
| `get_found` | Getting found in Google and AI search (4b) | `extra` | Complete | $497 / $497 | PR §5 |
| `hiring` | The hiring pack (3b) | `extra` | Complete | $97 / $297 | PR §5 |
| `outbound` | Reactivation runs to the client's own past customers (2e) | `extra` | Complete | $147 / $197 | PR §5 |
| `branded_app` | A client portal app under the client's own brand (not on the roadmap yet) | `extra` | none | $49 / — | GR §6–7 and PR §5: GoHighLevel's price |
| `whatsapp` | WhatsApp in the inbox (not on the roadmap yet) | `extra` | none | $10 / — | GR §7 and PR §5: GoHighLevel's price; Meta's usage is paid by the client directly (FR66) |

### 4.3 What GoHighLevel charges for that Trifecta does not mirror, and what is never a module

- Phone minutes, texts, email volume and A2P fees: each client's own Twilio, email sender and processor bill it directly (FR66; GR §1–4).
- Workflow premium actions ($0.01 a run) and Workflow Pro (GR §7): automations are whole in every plan and never metered (FR62).
- A dedicated email IP ($59 a month, GR §7): email runs on the client's own sender (FR66).
- HIPAA ($297 a month, GR §7): the HIPAA cell is later (ROADMAP). Premium support: a service, not a module. WordPress hosting: no WordPress product. The white-label mobile app ($497 a month): agency-level, not per client.
- Never modules, because they are Trifecta's own tools and sit outside plans: Agency HQ, the proposal generator, Plans and prices, Team, Audit log, the audit tool (2c), and Trifecta's own outbound prospecting.

### 4.4 How a module registers

In the pull request that starts a module:
1. Add its key to `MODULE_KEYS` and its entry to `MODULES` with `status: "planned"` and `ghl` from GR (cite the GR section in a comment).
2. A migration replaces `private.default_setup` and appends the key where §4.2 puts it, in the defaults and in every saved offer: an `included` key to every plan's `includes` (FR67); an `ai` key to both AI tiers' `includes`; an `extra` key to the plans §4.2 names, with its §4.2 price added to `addons.modules` where the owner has not set one (FR72). An owner can untick or reprice it afterwards. `DEFAULT_SETUP` changes in the same commit; the pinning tests (§15) fail if the two differ.
3. Gate every surface by §8 and §9: nav items carry `module`; pages call `moduleOn` and render the locked page; server actions call `requireModule`; definer functions call `private.require_module` after the access check; tables get the restrictive `<table>_module` policy and the `module_row_guard` trigger; public pages answer 404 when the module is off; scheduled jobs skip clients where it is off.
4. A per-use cost to Trifecta registers a usage metric and a cap for each AI tier (§7.1).
5. Status turns `live` in the pull request that ships the module (the PG §6 rule, unchanged).

## 5. Plans on Plans and prices

### 5.1 What is stored

In `agency_offer.plans`, beside each plan's name, monthly and setup prices, lines, usage text and term (PG §7):
- `includes`: the non-core modules the plan includes.
- `ai_tier`: the AI tier the plan includes (`growth`, `unlimited`), or `null`.

In a new column `agency_offer.addons`:
- `modules`: per module, the flat monthly price per location as an add-on and its one-time setup fee (FR73). No price means none set yet.
- `ai`: the two AI tiers, each with `name` (the display name), `monthly_cents` (per location), `includes` (modules) and `caps` (per metric, per location; `null` means no cap).
- `services`: priced work the app does not switch on: `connection`, `gated_connection` and `content_service`, each with a monthly price and a setup fee.

`agency_offer.annual_discount_bp` (PG §7) stays the annual prepay discount on the monthly fee; setup fees are not discounted.

A plan or tier saved before this feature, or an agency with no saved offer, reads with the defaults (§5.3), part by part: a part that was saved wins, even a blank one; a missing part takes its default. The same rule lives in TypeScript (`offerSetup`) and SQL (`private.offer_setup`). Caps and add-on prices are read key by key, so a new metric or a newly registered module takes its default without a data change.

### 5.2 Editing

Every price, cap, inclusion and display name on Plans and prices is editable by owners (FR72); admins read it and staff get a 404 (PG §7, unchanged). Every save writes the existing audit row `settings.agency_offer.update`, now including `addons`. A save never changes an existing client's fee: a client's fee changes only when an admin changes that client's plan, add-ons or AI tier and chooses the plan price (§10, FR69).

On each plan card, owners see two new controls:
- **What this plan includes.** Core modules read "Always included", with no checkbox. Every other module has a checkbox. A planned module shows "Coming soon" beside its name and may be ticked: it is then included when it ships and turns on by itself the day its status becomes live (FR69). It is never sold as live: proposals keep hiding planned lines and keep saying "Coming with …" (PG §6, unchanged).
- **AI tier included:** None, or either tier by its display name.

Under the plans, three cards:
- **Add-ons:** per non-core module, a monthly price and a setup fee; "Coming soon" beside planned ones. Help: "The flat monthly price per location of a module sold to one client on its own, and its one-time setup fee. The monthly price is added to that client's fee when the fee follows the plan."
- **AI add-on:** per tier, its display name, monthly price per location, what it includes (a checkbox per non-core module) and a fair-use cap per location for each metric (blank for no cap). Help: "Sold like GoHighLevel's AI add-on: a flat monthly price per location, with a fair-use cap per location each month instead of a charge per use. Trifecta's own accounts are never capped."
- **Services:** an outside software connection, a connection to a gated system, and content done for you, each with a monthly price and a setup fee. Help: "Work we do rather than a feature we switch on. Billed by hand."

Save check, at save time only so an old row always reads: a live module with a line on a plan must be included by that plan or by the AI tier it includes. "This plan has a line on Lender matching, submissions and commissions but does not include it. Tick it under What this plan includes, or remove the line."

### 5.3 Default setup (FR67, FR72)

The seeded defaults are PR's approved launch prices. They apply wherever nothing is saved, and an owner can change any of them on Plans and prices.

| | Starter | Growth | Complete |
|---|---|---|---|
| Monthly, per location | $497 | $997 | $2,297 |
| Setup by business type (PR §7.1): ready pack, base pack, light, heavy | $497, $997, $497, $1,497 | $1,497, $1,997, $997, $2,997 | $2,997, $3,497, $1,997, $4,997 |
| Setup seeded on the plan | $497 (ready pack: HVAC, plumbing, roofing, law firm) | $1,497 | $2,997 |
| Includes | every non-core `included` key: `attribution`, `billing`, `calendar`, `campaigns`, `inbox`, `integrations`, `website_forms` | the same, plus `revenue_tracking` and `money_scan` once registered | Growth's, plus `get_found`, `hiring` and `outbound` once registered |
| AI tier included | AI Plus | AI Pro | AI Pro |
| Help and services (PR §4) | 1.5 hours of changes a month; support by the next business day | 3 hours of changes a month; 2 outside software connections | 6 hours of done-for-you campaigns and changes a month; 3 outside software connections; content done for you; same-day support |
| Annual prepay | 2 months free on the monthly fee (`annual_discount_bp` 1667, already the default); setup not discounted | the same | the same |

Plans and prices holds one setup fee per plan, so the seeded fee is the ready-pack one, for the business types Trifecta sells to first; for another type the admin uses PR §7.1's fee on the client's Billing tab (a setup fee per business type on Plans and prices is a later change, §17).

Each plan is seeded with one group, "Your platform", holding one line on `crm` priced at the plan's monthly fee (the lines must add up to the fee, PG1): title "Your CRM, set up for your business type", what "Contacts and pipelines built from your industry pack, kept up to date by us.", why "Every lead and job in one place, without setting it up yourself." The usage texts name only what is delivered today: Starter "1.5 hours of changes a month. Support by the next business day.", Growth "3 hours of changes a month. Support by the next business day.", Complete "6 hours of done-for-you changes a month. Same-day support." The term reads "Month-to-month, 30 days' notice. Annual prepay: 2 months free; setup is not discounted." Nothing seeded names a planned module, so no proposal sells one as live (PG §6).

| AI tier | Display name | Monthly, per location | Includes | `ai_messages` cap, per location | `ai_voice_minutes` cap, per location |
|---|---|---|---|---|---|
| `growth` | AI Plus | $50 (GoHighLevel's "Growth $50/mo", GR §7) | every `ai` key: `ai_agents` | 1,500 | 300 |
| `unlimited` | AI Pro | $97 (GoHighLevel's "Unlimited $97/mo … fair use", GR §7) | the same | 5,000 | 1,500 |

PR §2.3 sizes the caps: at 5,000 replies and 1,500 minutes AI Pro costs about $75 at the cap, against $120 at the earlier 10,000 and 2,000. Renan reviews them after three months of real use (PR §11, decision 3). The cost per reply and per minute behind them are PR's estimates [A in PR].

| Add-on or service | Monthly | Setup | Seeded as |
|---|---|---|---|
| AI receptionist | in the AI tier | $497 | `addons.modules.ai_agents` (setup only) |
| Outside software connection, each system | $97 | $497 | `addons.services.connection` |
| Connection to a gated system (ServiceTitan, ABC, Encompass, Tekmetric) | $197 | quoted per system | `addons.services.gated_connection` (setup blank) |
| Content done for you (12 posts, 2 emails, 1 blog a month) | $497 | $197 | `addons.services.content_service` |
| Lead-to-paid-job tracking, money scan, getting found, hiring pack, reactivation runs | §4.2 | §4.2 | seeded when each key registers (§4.4) |
| `lender_hub` | none | none | not sold: only Trifecta's own accounts use it today |
| `white_label` | [A] — research before build | [A] — research before build | no price seeded; shown "Coming soon" until it ships (FR74) |

PR §6 also prices delivery options B (inside the client's own GoHighLevel) and C (services only); only option A, the Trifecta CRM, runs through this feature.

## 6. Clients on plans

### 6.1 The record

`client_plans`, one row per client: `plan_key` (`starter`, `growth`, `complete`, or null for no plan yet), `addons` (module keys), `ai_tier` (`growth`, `unlimited` or null), `internal` (own account) and `updated_by`. Owners and admins read it; only the two functions below write it. Staff never see a plan or a price: they learn only which modules are on (§9.1).

The client's AI tier is its own `ai_tier` when set, else the one its plan includes. An own account ignores both.

### 6.2 The Plan tab

`/clients/<id>/settings/plan`, a "Plan" tab after Billing, for owners and admins; staff get a 404.
- **Plan:** Starter, Growth or Complete, each with its price per location and what it includes. A client with no plan reads "No plan yet: only the CRM and automations are on."
- **Add-ons:** a checkbox per live module that is not core, not included by the chosen plan, and not in an AI tier. Planned modules show "Coming soon" and cannot be ticked: they cannot be sold as live. AI modules come only with an AI tier (PR §5, FR72), as GoHighLevel sells its AI features only as the AI Employee (GR §7).
- **AI add-on:** None (or "Included in the plan: AI Plus"), AI Plus and AI Pro, by their saved display names and prices. A tier above the one the plan includes shows the difference: "AI Pro instead of AI Plus: $47.00 more a month per location".
- **Fee:** "Set the monthly fee to the plan price ($544.00)" or "Keep the current fee ($497.00)", defaulting per §10.
- **One-time setup:** the plan's setup fee and the setup fee of each add-on being added, shown for the admin to bill by hand; this feature never writes setup fees to `client_billing` [A].
- **Own account** (owners only, FR69): "Trifecta's own business: everything on, no caps."
- **On now:** each module with why it is on (Core, In the plan, Add-on, AI tier, Own account) or "Not in the plan"; and this month's AI usage against the caps.

`client_plan_set` writes the plan, add-ons, AI tier and, when asked, the fee, in one transaction; `client_internal_set` writes the flag (owners only). Audit rows hold keys only: `plan.assigned` (`{"plan_key"}` before and after), `plan.addon_added` and `plan.addon_removed` (`{"module"}`), `plan.ai_tier_set` (`{"ai_tier"}` before and after), `plan.internal_set` (`{"internal"}`). A fee change writes the existing `settings.client_billing.update` row. Changes apply at once [A].

### 6.3 New clients

The New client form gains a required Plan field, Starter chosen at first [A, Decision 1], or the plan `?plan=` names (§11). Creating the client then puts it on that plan with the plan's fee. A client made any other way (a script, a test) has no plan until an admin sets one, so only the core is on.

### 6.4 Own accounts (FR61, FR69, FR70)

At launch, every client on the internal `funding` or `credit-repair` pack becomes an own account: Trifecta Funding and Trifecta Credit Solutions. The `ai-agency` pack can be sold to marketing-agency clients, so it never makes an own account; an owner marks Trifecta AI Agency with `client_internal_set` at go-live (PL6). The go-live check confirms that exactly these three carry the flag [A]. An owner, and only an owner, may mark or unmark any client. An own account has every module and the AI add-on on; its AI usage is counted but never capped; its plan, add-ons and AI tier are kept and ignored while the flag is on.

This feature adds no copy that a funding or credit client reads: the locked page and the usage notice are seen only by people working in the account, and an own account never sees either. Funding and credit client-facing copy keeps F's rule 12: it names only "Trifecta Funding" or "Trifecta Credit Solutions", never "AI".

## 7. AI caps (FR62, FR66, FR69)

### 7.1 Metrics

`USAGE_METRICS` in `src/lib/plans/setup.ts`:

| Key | Unit | Agency label | Client-team label | Counted | At the cap |
|---|---|---|---|---|---|
| `ai_messages` | one message or draft the app writes | AI messages and drafts | Written replies and drafts | before it is written | Refused with `PL002`; the person sees it at once and nothing is lost |
| `ai_voice_minutes` | one started minute | AI receptionist minutes | Receptionist minutes | after each call, always | Calls are never cut; new calls go to the business's usual line until the 1st (receptionist carry, §16) |

Texts, calls and email are not metered: each client pays its own providers (FR66). Voice minutes count only the AI's own time: the call itself rides on the client's Twilio (GR §4: "Voice AI calls also pay phone charges"). A client with no AI tier has a cap of 0 on every metric, so it gets no AI (EN28). Registering a metric means adding it to `USAGE_METRICS` and to each tier's caps in `private.default_setup`, under the same pinning tests.

### 7.2 Counting

Per client, per metric, per calendar month in the client's time zone (`clients.timezone`; it renews on the 1st). Use is counted for the whole client, against the tier's cap per location times the client's locations (at least 1, FR73): a 2-location client on AI Plus may write 3,000 replies a month, from either location. `usage_take(client, metric, quantity, always)` answers:
- `ok`: within the cap, no cap set, or an own account. Counted.
- `limit`: beyond the cap. Counted only when `always` is set (minutes after a call), otherwise not.

Each counter is locked while it is read and written, so two calls at once cannot both take the last unit. An AI tier change or a location added mid-month applies the new cap to the month's count so far [A].

### 7.3 Warnings

Everyone who works on the client sees a notice above the client's pages for each capped metric:
- At 80% [A, Decision 2]: "Written replies and drafts: 1,200 of 1,500 used this month."
- At the cap: "Written replies and drafts: all 1,500 for this month are used. More come on the 1st, or sooner if the plan changes." For minutes: "Receptionist minutes: all 300 for this month are used. Calls go to your usual line until the 1st, or sooner if the plan changes."

A client with no AI tier sees no notice (it has no AI to warn about). The Billing tab (owners and admins) lists, per metric, the units used and the cap.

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
| Agency-side tools (§4.3) | Never gated | They are outside plans. |

The locked page names no module, so no AI or tool word reaches the client's team:
- Heading: "Not in your plan"
- Text: "This part of the app is not in this account's plan. Nothing was deleted: what was saved here comes back when it is added again."
- Owners and admins also get the link "Change the plan" (the Plan tab); everyone else reads "An owner or admin of your agency can add it."

## 9. Enforcement

### 9.1 One rule, in SQL

- `private.default_setup()`: the §5.3 defaults as one JSON literal. `private.offer_setup(p_agency_id)`: the agency's saved offer laid over the defaults, part by part.
- `private.client_setup(p_client_id)`: everything about one client in one place: `internal`, `plan_key`, the AI tier in force, the `modules` that are on (core, the plan's `includes`, add-ons, the tier's `includes`), the `caps` (the tier's cap per location times the client's locations, at least 1; 0 for every metric with no tier; `null` for an own account) and the `fee_cents` the plan gives (§10).
- `private.client_has_module(p_client_id, p_module)`: true for a core key; otherwise true for an own account or a key in `client_setup(...).modules`, and false for a client with no plan row. Every check below calls it.
- `private.module_client_ids(p_module)`: the clients the caller reaches (aal2) where the module is on. Granted to `authenticated`, because policies run as the caller.
- `private.require_module(p_client_id, p_module)`: raises `PL001`. The first check after the access check in every definer of a gated module.
- A gated module's tables get a restrictive policy, `<table>_module ... as restrictive for all to authenticated using (client_id = any (array(select private.module_client_ids('<key>')))) with check (...)`. Restrictive policies combine with AND, so the table's own policies stay as written.
- `private.module_row_guard()`, a `before insert or update` trigger taking the key: refuses with `PL001` when a signed-in user writes a row for a client where the module is off, including through a definer. Jobs and the service role carry no user and pass, so a downgrade never breaks a background job's bookkeeping.
- `public.client_entitlements(p_client_ids)`: for each listed client the caller reaches, whether everything is on, the module keys that are on, and this month's AI usage with each cap. No plan name and no price. For `authenticated` and for `service_role` (the engine).

### 9.2 TypeScript

`src/lib/plans/entitlements.ts`, server only: `getEntitlements(clientId)` (one call per request), `moduleOn(clientId, key)` for pages, `requireModule(clientId, key)` for server actions. Pure helpers in `src/lib/plans/setup.ts`: `hasModule(entitlements, key)` and `visibleNav(items, entitlements)`. Every gated page checks for itself, not only its layout, because a layout does not re-render on navigation and does not stop its pages from rendering; every server action checks for itself, because a page check does not cover the actions it uses (the plan's "Next.js guides" list).

### 9.3 Codes

| Code | Raised by | Message (`CODE_MESSAGES`) |
|---|---|---|
| PL001 | `private.require_module`, `module_row_guard`, `requireModule` | Not in your plan. This feature is off for this account. |
| PL002 | an `ai_messages` request at the cap | This month's allowance is used up. More come on the 1st, or sooner if the plan changes. |
| PL003 | `client_internal_set` by an admin | Only an owner can mark an account as Trifecta's own. |

A staff member refused by `private.require_client_admin` keeps Team & roles' `CR007`; a client the caller cannot reach keeps `42501`.

### 9.4 The first gated module: the lender hub

F's lender-side tables (as merged: `lenders`, `lender_programs`, `lender_agreements`, `lender_commission_rules`, `lender_criteria`, `broker_profiles`, `submissions`, `submission_stips`, `offers`, `commissions`; F §13; the names are checked against F's migrations first, FR69) get the restrictive policy and the guard for `lender_hub`; its lender, program and profile pages lock; its nav items and deal sections hide; its lender actions call `requireModule`. Trifecta Funding and Trifecta Credit Solutions are own accounts (FR70), so nothing changes for Dave; an outside broker would need the add-on. Funding HQ, the vault, fees, the document link and credit repair stay part of the `funding` and `credit-repair` packs. Without the lender hub, Mark funded still records a deal as Funded with its client fee line (closing a deal is core, FR62) and skips the lender commission (PL16); the document link shows no offers and accepts no offer choice, because lender data is off everywhere when the module is off (PL17). Every lender-side definer that could reveal a hidden row checks the module after its access check (PL1, PL1b, PL1c).

## 10. Billing

- **Fee from the plan:** everything is per location (FR73), times the client's locations (at least 1): the plan's monthly price, plus the monthly price of each priced add-on, plus, when the client has its own AI tier, that tier's price less the price of the tier its plan includes (never below 0). Examples: Starter for 1 location with AI Pro instead of its AI Plus is $497 + ($97 − $50) = $544 (PR §4); Starter for 2 locations with a $97 add-on is 2 × ($497 + $97) = $1,188; the same with AI Pro instead of AI Plus is 2 × ($497 + $97 + $47) = $1,282.
- **When it applies:** on a plan, add-on or AI tier change, the admin chooses "Set the monthly fee to the plan price" or "Keep the current fee". The first is chosen at first when the client has no fee yet, or its fee equals what its old setup made; otherwise "Keep" is chosen, so a negotiated fee is never overwritten unseen. A plan with no price yet leaves the fee as it is and says so.
- **Price edits:** a new price on Plans and prices never changes an existing client's fee (FR69, FR72). The Billing tab shows "Plan price now: $X" beside the fee, so a gap is visible.
- The setup fee is not touched [A]. Own accounts are not touched. No usage is billed (FR69). Annual prepay (2 months free, `annual_discount_bp`) is agreed and invoiced by hand until #9.
- `client_billing` keeps its shape and its audit trigger.

## 11. Proposals

A prospect accepts by reply or booking (PG §2), so a person records which option was taken. Once a proposal is sent, the deal's Proposal section shows "Accepted? Create the client on Growth" (the Option A plan) and "… on Starter" (Option B). Each opens `/clients/new?plan=<key>`: the plan is chosen at first only when the key is one of `PLAN_KEYS` (the `?pack=` rule), and creating the client puts it on that plan with the plan's fee.

## 12. Downgrade, upgrade and launch

- **Downgrade** (another plan, an add-on or AI tier removed, the own-account flag off): nothing is deleted. Rows stay and RLS hides them; writes are refused; nav items hide; pages lock; public pages answer 404; workflow steps that need the module fail visibly; jobs skip the client. **Upgrade** brings everything back as it was.
- **Exports:** today's CSV and GHL exports hold core data only and are unchanged; a module's own export follows its gate.
- **Launch:** one idempotent backfill marks every `funding` and `credit-repair` client as an own account (Trifecta Funding, Trifecta Credit Solutions; FR70), and an owner marks Trifecta AI Agency at go-live (PL6) and puts every other existing client on Complete, fee kept (FR69); each row writes `plan.assigned` with no actor (the system). An agency with no saved offer reads the defaults, so nothing built today disappears.

## 13. Data

Migrations follow R6, R7, R11, R12: created with `supabase migration new`, never edited after commit, explicit grants, `search_path = ''`, `execute` revoked from `public` and `anon`.

| Object | Shape | Who |
|---|---|---|
| `client_plans` | `client_id` (primary key, references `clients` on delete cascade), `plan_key` (null or `starter`, `growth`, `complete`), `addons text[]` (no nulls, no repeats, no core key, at most 30, each `^[a-z][a-z0-9_]*$`), `ai_tier` (null or `growth`, `unlimited`), `internal boolean`, `updated_by` (references `auth.users` on delete set null), timestamps | Select: owners and admins (`private.admin_client_ids()`). Writes: only `client_plan_set` and `client_internal_set`. |
| `usage_counters` | `client_id`, `metric` (`^[a-z][a-z0-9_]*$`), `month` (the 1st), `used` (≥ 0), timestamps; primary key `(client_id, metric, month)` | Select: owners and admins. Writes: only `usage_take`. |
| `agency_offer.addons` | jsonb object, at most 20,000 bytes: `modules` (`{monthly_cents, setup_cents}` per key), `ai` (`{name, monthly_cents, includes, caps}` per tier), `services` (`{monthly_cents, setup_cents}` per service) | As `agency_offer` today (PG §7); audited with it. |

Functions: `private.default_setup()`, `private.offer_setup(bigint)`, `private.client_setup(bigint)`, `private.client_has_module(bigint, text)`, `private.module_client_ids(text)`, `private.require_module(bigint, text)`, `private.module_row_guard()`, `private.backfill_client_plans()`, `private.usage_take(bigint, text, int, boolean)`; user-called `public.client_plan_set(bigint, text, text[], text, boolean)` and `public.client_internal_set(bigint, boolean)`; `public.client_entitlements(bigint[])` for `authenticated` and `service_role`; `public.usage_take(bigint, text, int, boolean)` for `service_role` only.

## 14. Security

- Plans, add-ons, AI tiers, prices and fees are seen by owners and admins only; staff learn which modules are on and how much of each cap is used.
- Only owners set the own-account flag, and every change is audited.
- `public.usage_take` is for the service role only, so no member can spend or inflate a client's cap through the API; a user-facing AI feature calls `private.usage_take` from its own definer after its checks.
- `client_entitlements` returns rows only for clients the caller reaches.
- Audit rows hold ids and keys only. The public sees a 404, never a plan word. No AI or tool name appears in copy the client's team reads (the locked page, the notices, the client-team metric labels).

## 15. Testing

- **Unit (Vitest):** `DEFAULT_SETUP` pinned to the literal of §5.3, with plan `includes` equal to the registry's `included` keys and tier `includes` equal to its `ai` keys; `offerSetup` on old and partial rows; `clientFeeCents` with both §10 examples, no locations, no plan price and a tier below the plan's; `usageState` at 79%, 80%, 100% and with no cap; `hasModule` and `visibleNav`; the offer schema refusing core keys and reading an old row; the save check; `requireModule` and the server actions with the fake client; the audit labels.
- **pgTAP:** `private.default_setup` pinned to the same literal; the fallbacks of `offer_setup`; `client_setup` and `client_has_module` for core, plan, add-on, AI tier and own account; `client_plan_set` (fee example, keep, refusals, CR007 for staff, 42501 for another agency, audit rows); `client_internal_set` (PL003 for an admin); the row guard and nothing deleted on downgrade; `module_client_ids` without MFA; the backfill and its second run; `usage_take` at the cap, with `always`, with no AI tier, for an own account, across a month boundary in the client's zone; `client_entitlements` for staff, another agency and the service role; the lender hub's policies; no new function executable by `anon`.
- **Integration:** two `usage_take` calls at once for the last unit: one `ok`, one `limit`.
- **E2E (Playwright):** an owner edits plan contents and an AI tier; an admin puts a client on Starter with an add-on and AI Pro and the fee follows; staff get a 404 at the Plan tab; the usage notice; a client on no plan keeps its CRM pages; a client without the lender hub sees no lender nav and the locked page; a new client from a proposal option lands on its plan.

## 16. Carries

- **Automation engine (FR61, EN28):** every trigger, action and connector declares its module (`automations` for the engine's own, `inbox` for texts and calls, `calendar` for bookings and so on); the builder lists off-plan ones as "Not in your plan" and cannot add them; publish refuses them; at run time a step whose module is off fails visibly with `PL001` and a staff task, and a text is never dropped silently; AI steps call `private.usage_take(client, 'ai_messages', 1, false)` and treat `limit` as a visible failure, so a client without an AI tier gets no AI steps. Connectors use `client_entitlements` with the service role.
- **AI receptionist (#3):** after each call `usage_take(client, 'ai_voice_minutes', minutes, true)`; on `limit`, hand new calls to the business's usual line until the 1st.
- **Side panel (2b) and content studio (2d):** their definers call `private.usage_take(client, 'ai_messages', 1, false)` before calling the model and raise `PL002` on `limit`.
- **Client logins (#11):** for client users the locked page's last line reads "Ask your account manager to add it."
- **Memberships and billing (#9), engine payments:** invoice the plan fee, add-ons and the AI tier.
- **Every future module:** §4.4.

## 17. Renan's answers and the decisions left

Answered 2026-10-10 (FR69, FR70, FR72), now part of the design above:
- Existing clients go on Complete at launch with their fees unchanged; Trifecta Funding and Trifecta Credit Solutions become own accounts, and an owner marks Trifecta AI Agency (§12, FR70, PL6).
- Price edits on Plans and prices never change existing clients' fees; the Billing tab shows the gap (§10).
- The own-account flag is set by owners only, on any client (§6.4).
- AI tiers and add-ons are flat monthly prices per location, and the AI caps are per location (§5.1, §7.2, §10, FR73).
- No per-client cap override (§2).
- Planned modules may be ticked into a plan as "included when it ships" (§5.2).
- The `automations` key is added here, or kept as the engine added it (§4.1).
- F's lender table names are checked against its migrations before the gate is written (§9.4).
- Roadmap rows for the pipelines upgrade and the industry demos are added when their specs exist.
- The included and paid mapping follows GR §6–7, and the AI add-on mirrors GoHighLevel's: two flat tiers per location with fair-use caps (§4, §5.3, §7).
- The launch prices, setup fees, AI tier display names (AI Plus, AI Pro) and caps (1,500 and 300; 5,000 and 1,500), add-on and service prices and annual prepay are PR's (§5.3, FR72). Starter includes AI Plus, Growth and Complete include AI Pro, and AI modules come only with an AI tier. All of it stays editable on Plans and prices.

Still open, each with the default this spec uses:
1. **New clients start on Starter** in the New client form. (Recommended: yes.)
2. **Warning at 80%** of a cap. (Recommended: yes.)
3. **A setup fee per business type on Plans and prices.** (Recommended: later; until then the admin uses PR §7.1's fee on the client's Billing tab.)
