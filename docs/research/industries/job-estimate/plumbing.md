# Plumbing industry pack

Archetype: job / estimate (base pack: [_shared.md](_shared.md)). Build priority: **#2 of 23**, cloned from [hvac.md](hvac.md). It shares the NAICS code and the software, so the build cost on top of HVAC is low. Compliance: **Medium**. Integration: **Medium** (same FSMs as HVAC).

The main difference from HVAC: **emergencies dominate**. The voice agent's emergency triage-and-dispatch script is the key delta.

## 1. Snapshot

| Item | Figure | Source |
|---|---|---|
| US establishments | Shared NAICS 238220 with HVAC: ~111,200 establishments, ~$392B revenue, 1.21M workers (search summary) | Vanta Insights; IBISWorld |
| Software mix | ServiceTitan customers are 20% plumbing (63% HVAC) | Orbital |
| Typical revenue | Not separated from HVAC in the notes | — |
| Average ticket | **Not in the notes** (verified plumbing average ticket was a gap) | — |
| Customer lifetime value | Not in the notes | — |
| Answer rate | Plumbing callers reach a person 74% of the time, the best of the trades measured (Invoca 2026, per-trade split read by a secondary source) | Stealth Agents summary of Invoca |

## 2. What they need and why

| Module | Fit | Pain it solves for a plumber |
|---|---|---|
| 1 Core CRM | Core | Water-heater age, pipe material and sewer type on file, so the next big job is predictable. |
| 2 Conversations inbox | Core | Emergency texts and photos of leaks land in one place. |
| 3 AI agents | Core | Emergencies are time-critical. A burst pipe at 2am goes to whoever answers first. The AI triages and dispatches on-call staff. |
| 4 Campaigns | Core | Water-heater flush and annual inspection reminders, large-ticket estimate follow-up, reviews. |
| 5 Attribution | Core | Cost per booked job by channel. |
| 6 Website / forms | Core | Emergency request form with photo upload. |
| 7 Calendar | Core | Appointment windows; dispatch stays in the FSM. |
| 8 Billing | Core | Maintenance memberships and deposits on large jobs. |
| 9 Integrations | Core | ServiceTitan / Housecall Pro / Jobber sync (see the HVAC file). |

## 3. Money it saves or earns

One residential plumbing contractor on Housecall Pro, Jobber or ServiceTitan, with emergency and after-hours calls.

**Inputs**

| Input | Conservative | Base | Source |
|---|---|---|---|
| Inbound calls per month | 400 | 400 | assumption |
| Share of calls not reaching a person | 14% | 26% | CallRail 2025: 14% (home services); plumbing 74% answer rate (Invoca via secondary) → 26% |
| Share of calls that are leads | 38% | 38% | Invoca 2026 |
| Unanswered callers who go elsewhere | 50% | 50% | assumption (no source measures callbacks; see [hvac.md](hvac.md) §3) |
| Leads that convert when answered | 45% | 45% | Invoca 2026 |
| Value of a recovered job | $250 | $350 | assumption (no plumbing ticket in the notes; HVAC repair figures used as a proxy) |
| Extra large jobs (water heater, repipe, sewer) per month | 0.25 | 0.5 | assumption |
| Large-job value | $2,500 | $4,000 | assumption (not sourced) |
| Maintenance members | 150 | 150 | assumption |
| Extra annual renewal rate | 5% | 10% | assumption |
| Annual plan value | $175 | $262.50 | HVAC maintenance range used as a proxy (HomeAdvisor via Search Sherpa) |
| Office hours saved per month | 20 | 40 | assumption |
| Cost per hour | $20 | $25 | assumption |

**Monthly result** (rounded to $10)

| Driver | Formula | Conservative | Base |
|---|---|---|---|
| Missed / after-hours calls recovered | calls × missed × lead share × lost share × conversion × job value | $1,200 | $3,110 |
| Large-ticket estimate follow-up | extra large jobs × value | $620 | $2,000 |
| Membership renewals | members × extra renewal ÷ 12 × plan value | $110 | $330 |
| Staff hours saved | hours × hourly cost | $400 | $1,000 |
| **Total per month** | | **$2,330** | **$6,440** |
| Suggested Growth tier price (inference, see §4) | | $1,497 | $1,497 |
| **Net gain per month** | | **$833** | **$4,943** |
| Return on Growth price | | 1.6x | 4.3x |

- Plumbing has fewer verified numbers than HVAC. Ticket, large-job value and plan value are all assumptions or HVAC proxies.
- The per-trade answer rate (74%) is a secondary reading of Invoca, not visible in Invoca's public text.

## 4. Offer tiers

Same structure and suggested prices as HVAC: Starter $497, Growth $1,497, Complete $2,997 per month (inference). Plumbing differences:

- **Starter** adds the emergency triage script with on-call escalation.
- **Growth** adds the large-ticket sub-pipeline (water heater, repipe, sewer line).
- **Complete** adds membership billing for annual inspection and flush plans.

Benchmarks are the field-service retainers in `_shared.md` and the HVAC file. No plumbing-specific agency pricing was found.

## 5. Pipelines

- **Service (main):** Emergency Call / Standard Call → Dispatched → On Site → Repair Approved → Completed → Paid → Review.
- **Large-ticket sub-pipeline:** Water Heater / Repipe / Sewer Line Estimate → Camera Inspection → Options Presented → Financing → Sold → Permit → Scheduled → Done.
- **Memberships:** annual inspection and water-heater flush (same stages as the HVAC Memberships pipeline).
- **Unsold Estimates:** same as HVAC.

## 6. Custom fields

Base fields are in `_shared.md`. Plumbing adds:

| Field | Record | Type |
|---|---|---|
| Water Heater Type | Contact | Picklist: tank / tankless / hybrid |
| Water Heater Age | Contact | Number |
| Pipe Material | Contact | Picklist: copper / PEX / galvanized / polybutylene / cast iron |
| Sewer Type | Contact | Picklist: municipal / septic |
| Camera Inspection Done | Deal | Checkbox + file |
| Emergency Type | Deal | Picklist: leak / clog / no hot water / sewer backup |
| Shut-off Location | Contact | Text |
| Membership Plan / Start / Renewal / Visits Remaining | Contact | Picklist / date / number (as HVAC) |

## 7. Tools they use today

Same systems as HVAC: ServiceTitan (partner-gated, paid API add-on), Housecall Pro (full API on MAX), Jobber (GraphQL OAuth, ~$600+/mo tier), Workiz (public REST), and FieldEdge / Successware (unverified). See [hvac.md §7](hvac.md) for access details. Default path: FSM webhooks plus nightly reconciliation; CSV where API tiers are not purchased.

## 8. KPIs for the dashboard

HVAC KPI set (ServiceTitan playbook: average ticket, closing % by lead type, membership closing ratio, call booking %, callback rate), plus:

- Emergency calls answered and dispatched after hours.
- Time to dispatch.
- Large-ticket estimate value and close rate.
- Camera-inspection-to-sale rate.

## 9. AI agent scripts

**Plumbing-specific jobs:**

- Triage emergencies. Collect the leak type, ask whether water is shut off, and get the address.
- Page the on-call plumber and confirm an arrival window to the caller.
- Book standard calls.
- Follow up on water-heater, repipe and sewer estimates with financing links.
- Remind members of annual inspections.

**Must never:**

- Diagnose or quote a repair price before a plumber sees the job.
- Give instructions that could cause injury beyond "locate your main shut-off if safe to do so", per the tenant's approved script (inference).
- State financing payments without Reg Z disclosures.
- Make outbound AI calls without consent.

## 10. Compliance flags

Same as HVAC:

- License display (CA).
- Reg Z financing copy.
- Membership auto-renewal under state law.
- TCPA consent and DNC.
- FTC review rule.

The FTC Cooling-Off Rule exempts emergency repairs, but **extra items sold during an emergency visit are covered**. Upsells made on site need the 3-day cancellation notice where the rule applies.

## 11. Gaps

- No plumbing average ticket, LTV or large-job values. The ROI uses HVAC proxies and assumptions.
- The 74% answer rate is a secondary reading; Invoca's public text did not show the per-trade split.
- An often-repeated "plumbers miss 28.6%" stat had no traceable source and was excluded.
- No after-hours share of inbound calls.
- No plumbing-specific agency pricing.

## 12. Sources

- https://vantainsights.com/reports/238220-plumbing-heating-and-air-conditioning-contractors
- https://www.ibisworld.com/classifications/naics/238220/plumbing-heating-and-air-conditioning-contractors/
- https://www.withorbital.com/servicetitan-customer-landscape-report
- https://invoca.com/reports/the-invoca-home-services-lead-conversion-benchmarks-report-2026
- https://stealthagents.com/research/home-services-missed-call-revenue-statistics-2026
- https://www.servicetitan.com/field-service-management/kpis
- https://thesearchsherpa.com/hvac-seo-cost/
- https://supergood.ai/api-report-card/servicetitan
- https://supergood.ai/api-report-card/housecall-pro
- https://supergood.ai/api-report-card/jobber
- https://consumer.ftc.gov/articles/buyers-remorse-ftcs-cooling-rule-may-help
- https://www.wipfli.com/insights/articles/fi-understand-triggering-terms-to-keep-your-advertising-in-compliance


## Corrections (2026-10-07 fact-check)

- §3 unanswered callers who go elsewhere: 51% (Invoca survey) → 50% [assumption].
- §3 recomputed: missed / after-hours calls recovered $1,220 / $3,170 → $1,200 / $3,110 (400 × 14% × 38% × 50% × 45% × $250 = $1,197; 400 × 26% × 38% × 50% × 45% × $350 = $3,112).
- §3 total per month $2,350 / $6,500 → $2,330 / $6,440; net gain $853 / $5,003 → $833 / $4,943; return on Growth price unchanged (1.6x / 4.3x).
