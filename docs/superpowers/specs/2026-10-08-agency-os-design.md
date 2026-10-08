# Agency OS (sub-project 1d): design

Date: 2026-10-08. Status: draft for Renan's review.

## 1. Why

Renan (2026-10-08): "where's the AI agency part for me, this looks more like the clients side", then "build out all my workflows for my AI agency and anything else I would need, connectors". Everything built so far is the inside of one client's account. Trifecta itself needs a place to run the agency: see every client at once, run its own sales and onboarding, follow the same steps every time, and know which client needs attention before the client says so.

Mission check: Agency OS gives Renan's team back time (the workflow map estimates a ceiling of 62–113 hours a month for a 10-client agency, labelled assumption, `docs/research/agency-ops/workflows.md`) and protects revenue (a client who goes quiet is caught early; churn reasons: lack of perceived value 32%, [S1] in that file).

Research this design rests on, all in `docs/research/agency-ops/`:
- `workflows.md`: 49 agency workflows in 8 stages, pipeline stages, KPIs, compliance.
- `connectors.md`: 30 connectors ranked, approval lead times.
- `automation-engine.md`: GHL Workflows' 89 triggers and 71 actions, its weak spots, build options.

## 2. Scope

In this sub-project (1d):
1. **Agency HQ**: one screen for the whole agency.
2. **Client billing record**: what each client pays Trifecta, visible to owners and admins only.
3. **"AI agency" industry pack**: Trifecta runs its own sales, onboarding, support and renewals in its own CRM.
4. **Stage checklists**: a pack can attach a task checklist to a stage; one click on a deal adds those tasks.
5. **Agency workflow catalog**: every one of the 49 workflows mapped to what covers it now and what the automation engine will run later.
6. **Approval clocks**: the outside approvals Renan must start now, because they take weeks (section 8).

Not in 1d (already on the roadmap, in this order): Proposal Generator (2), automation engine and connectors (4, moved up by Renan on 2026-10-08), GHL parity pack (1a). Client logins stay later.

## 3. Agency HQ

Route `/hq`, first item in the sidebar's Agency section ("HQ"). Signing in lands on `/hq` instead of `/clients`. Members (role `staff`) see only the clients they can reach today (RLS, unchanged) and no money tiles.

**Top row (tiles).** Each tile links to the list behind it.

| Tile | Definition | Who sees it |
|---|---|---|
| Monthly recurring revenue | Sum of `monthly_fee_cents` over clients with billing status `active` or `past_due` | owner, admin |
| Renewals in the next 30 days | Clients whose `term_ends_on` falls within 30 days | owner, admin |
| Clients needing attention | Count of clients with at least one flag (below) | everyone |
| Won for clients this month | Sum of won deal value across reachable clients, this calendar month in each client's time zone | everyone |
| New leads this week | Contacts created since Monday in each client's time zone, excluding imported ones (same rule as the client dashboard) | everyone |

**Client table.** One row per reachable active client:
- name (link to the client dashboard)
- pack
- billing status, as a StatusBadge (owner/admin only)
- monthly fee (owner/admin only)
- new leads in 7 days
- open pipeline value
- won this month
- overdue tasks
- last GHL sync result
- flags

Rows are sorted by number of flags, then by name. On narrow screens the table scrolls inside its card (design-pass rule).

**Flags (attention rules).** Pure function `clientFlags(summary, today)` in `src/lib/hq/flags.ts`, unit-tested. Each flag shows as words plus an icon, never colour alone.

| Flag | Rule | Basis |
|---|---|---|
| No new leads | No new (non-imported) contact in 14 days for a client live 30+ days | assumption; churn signal "call volume drops" ([A] in workflows.md 6.2) |
| Overdue work | 1+ task overdue by more than 3 days | assumption |
| Sync failed | The client's last GHL sync job is `failed` | product fact |
| Payment problem | Billing status `past_due` | Stripe status model ([S24] in workflows.md) |
| Renewal due | `term_ends_on` within 30 days | workflows.md 6.1 (30 days before term end) |
| Onboarding slow | No `went_live_on` 10 business days after `started_on` | 5–10 business-day onboarding target, vendor source ([S18] in workflows.md) |

Thresholds live as named constants beside their basis, so Renan can change them in one place.

**Data.** One SQL function `public.agency_hq_summary()`, `security invoker`, so RLS decides the rows. It returns one row per reachable client with the counts above, computed with grouped queries, never a per-client loop. Indexes are checked with `explain` in the plan. Billing columns come from a separate table (section 4), so staff never receive them. Execute is revoked from `public` and `anon` (ruling 12).

## 4. Client billing record

New table `client_billing` (one row per client):
- `client_id` (primary key, references the client)
- `monthly_fee_cents`
- `setup_fee_cents`
- `term_months`
- `started_on`
- `went_live_on`
- `term_ends_on`
- `billing_status`: `active`, `past_due`, `paused` or `canceled`, the Stripe status words ([S24])
- `notes`

RLS allows select, insert and update to agency owners and admins only. Staff get nothing, not even through HQ.

Until the Stripe connector (sub-project 4) exists, an owner or admin edits these fields in a "Billing" tab in client settings. Stripe later writes the same columns, so HQ does not change.

## 5. "AI agency" industry pack

New overlay `packs/overlays/ai-agency.json` on base `b2b`, version 1 (ruling 17). Trifecta creates one client account, "Trifecta", with this pack. Its contacts are prospects and clients; its deals move through these pipelines (stages from `workflows.md`, "Pipeline stages agencies use"):
- **Sales**: Sourced, Contacted, Replied / Interested, Demo done, Discovery held, Breakdown delivered, Proposal sent, Contract out, Won (won), Lost / Nurture (lost).
- **Onboarding**: Paid, Intake sent, Intake complete, Compliance submitted (A2P / consent), Build, Internal test, Client test, Soft launch, Live (won), Stalled (lost). The 30-day check-ins after go-live are a checklist on Live, not stages.
- **Support**: New, Triaged, In progress, Waiting on client, Resolved (won).
- **Renewals and growth**: Upcoming, Renewal sent, Upsell offered, Renewed (won), Churned (lost).

Fields are added to the b2b set. The b2b set already has lost reason, pricing model, proposal status and renewal date.
- Opportunity fields:
  - industry (HVAC, Plumbing, Roofing, Law firm, Other)
  - locations
  - monthly inbound calls
  - average job value (money)
  - current software spend per month (money)
  - setup fee (money)
  - monthly fee (money)
  - term (months)
  - A2P status (Not started, Submitted, Approved, Rejected)
  - go-live date
  - health (Healthy, Watch, At risk)
- Contact field:
  - lead source detail

Tags: cold email, cold call, referral, inbound, partner, event.

## 6. Stage checklists

Pack format gains an optional `checklists` map: pipeline key → stage key → list of `{ title, due_in_days }`. The pack schema (`src/lib/packs/schema.ts`) validates it, and seeding stores it with the stage. On a deal page, when the deal's current stage has a checklist, one button reads "Add the N tasks for this stage". It creates those tasks on the deal's contact, assigned to the person who clicked, due `due_in_days` from today in the client's time zone. Pressing it again does not duplicate them: a task already created from the same checklist item for the same deal is skipped.

The AI agency pack ships checklists for every Onboarding stage and for Discovery held, Proposal sent, Contract out and Live. The steps come from `workflows.md` 2.2–2.6 and 3.2–3.9: intake form, phone forwarding, calendar, A2P brand and campaign, consent wording, recording notice, knowledge base, test calls, training, and day 1/3/7/14/30 check-ins. Industry packs can use the same mechanism later (for example an HVAC install checklist).

The automation engine (4) will later run checklists on stage entry by itself. This button is the manual version that works today.

## 7. Agency workflow catalog

`docs/product/AGENCY-WORKFLOWS.md`: one row per workflow in `workflows.md` (49 rows). Columns:
- workflow
- what covers it after 1d: pipeline stage, checklist, HQ flag, or nothing yet
- what the engine runs later: trigger → steps
- connector needed
- hours-saved estimate with its label

It becomes the input to the automation-engine spec. Nothing in it is code.

## 8. Approval clocks Renan should start (outside approvals with long waits)

From `connectors.md` and `workflows.md` (lead times carry the labels of those files):
1. **Twilio**: create the account and register Trifecta's own A2P 10DLC brand and campaign. Every text feature waits on this. Campaign vetting typically takes 3–7 business days, vendor-reported (`docs/research/agency-ops/workflows.md` 3.3, [S19][S20]); `connectors.md` lists Twilio's own time as unverified.
2. **Google Cloud project and OAuth consent screen** for Calendar and Gmail send-only (sensitive scopes, verification 3–10 business days; an unverified app is capped at 100 users for life). This needs Trifecta's live domain, privacy policy and terms first, so it follows the hosted go-live (`docs/go-live.md`).
3. **Google Business Profile API access request**: needs a profile verified for 60+ days.
4. **Meta Business Verification**: only needed for native Meta Lead Ads. Zapier covers this until then.

Claude never creates these accounts or enters credentials. Renan does each step himself, and the spec's plan gives him the exact screens.

## 9. Security and rules

- RLS client only in `src` (no service-role code).
- Billing data never reaches staff, enforced in the database, not the UI.
- Links carry ids only, no contact data in URLs or logs (rulings 30, 48).
- Every form uses `method="post"` (ruling 32).
- Migrations are made with `supabase migration new` and never edited after commit.
- Every public function revokes execute from `public` and `anon`.
- The pack stays version 1 until the first production seed.

## 10. Testing

- **pgTAP**:
  - `client_billing` RLS: owner and admin can read and write; staff and other agencies cannot.
  - `agency_hq_summary` returns only reachable clients and correct counts.
- **Unit**:
  - `clientFlags`: every rule, edge days.
  - Checklist due dates across a time zone.
  - Pack schema with and without checklists.
- **E2E**:
  - HQ tiles and table for an owner; a staff member sees no money.
  - Flags appear for seeded conditions.
  - The checklist button adds tasks once, and pressing it again adds nothing.
  - Login lands on `/hq`.
  - The AI agency pack seeds and its pipelines show on the board.

## 11. Decisions for Renan

1. Login lands on HQ instead of the client list. (Recommended: yes.)
2. Money tiles are visible to owners and admins only. (Recommended: yes.)
3. The flag thresholds in section 3: 14 days without leads, 3 days overdue, 30-day renewal window, 10 business days to go live. They are starting points labelled as assumptions where no source exists.
