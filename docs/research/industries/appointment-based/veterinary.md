# Veterinary industry pack

Archetype: appointment-based (base pack: [_shared.md](_shared.md)). Build priority: **#15 of 23**. Compliance: **Medium** (not HIPAA, but 33+ states protect veterinary records). Integration: **High difficulty** (IDEXX partner review with 24–72h batches; AVImark graded F).

## 1. Snapshot

| Item | Figure | Source |
|---|---|---|
| US practices | **Sources conflict:** 27,123 practices with 56,092 practicing vets (Causo, citing AVMA) **vs** ~30,402 active practices and 129,375 licensed vets (Orbital, citing AVMA 2024). The gap probably reflects scope (private-practice sample vs all licensed vets) | Causo; Orbital |
| Ownership | About 30% of companion-animal general practices are corporate-owned and 70% independent (Brakke). Overall estimates run 25% to almost 50%. About 75% of specialty/emergency practices are corporate/PE. Mars (~2,200 locations) holds under 8% | Economic Liberties; dvm360; Orbital |
| Typical revenue | Not in the notes. Companion-animal gross revenue per FTE vet fell in 2025 vs 2024 | AVMA 2026 |
| Average ticket | Not in the notes | — |
| Client lifetime value | $2,000–$5,000 (conservative). Other estimates: $4,000–$10,000 per pet over a 5–7 year window (vendor figures citing AAHA/VetPartners) | ainora; PupPilot |
| Software market | Global vet software $616.0M (2025), projected $984.7M by 2034 | IMARC |

## 2. What they need and why

| Module | Fit | Pain it solves for a vet clinic |
|---|---|---|
| 1 Core CRM | Core | One owner, many pets. The CRM tracks each pet's due dates and stops reminders for pets that have died. |
| 2 Conversations inbox | Core | Owners text about appointments, refills and records. One inbox clears the front desk's phone backlog. |
| 3 AI agents | Core | 25–30% of calls go unanswered (over 60% at peaks) and 85% of those callers don't call back (vendor). The AI answers every call but escalates emergencies and never triages. |
| 4 Campaigns | Core | Per-pet vaccine and wellness reminders, lapsed-client reactivation, reviews. |
| 5 Attribution | Optional | Lower ad spend than dental or med spa. |
| 6 Website + intake | Core | New-client forms and records requests to the prior vet. |
| 7 Calendar | Sync | The PIMS is the schedule. |
| 8 Billing | Optional | Wellness plans usually live in the PIMS or with a third party. |
| 9 Integrations | Core | Patient records, due dates and appointments live in the PIMS. |

## 3. Money it saves or earns

One small-animal general practice (independent) on a PIMS such as Cornerstone, ezyVet or AVImark.

**Inputs**

| Input | Conservative | Base | Source |
|---|---|---|---|
| Inbound calls per month | 600 | 600 | assumption |
| Share of calls unanswered | 25% | 30% | PupPilot: 25–30% unanswered at small/medium clinics (vendor) |
| Share of missed calls that are new clients | 10% | 12% | assumption |
| Missed callers who do not call back | 85% | 85% | PupPilot: 85% don't call back (vendor) |
| Recovered calls the AI books | 25% | 35% | assumption |
| First-year value of a new client | $286 | $583 | Derived: ainora LTV $2,000 ÷ 7 years; $3,500 midpoint of $2,000–$5,000 ÷ 6 years (vendor LTV, 5–7 year window) |
| Appointments per month | 300 | 300 | assumption |
| No-show rate | 10% | 15% | ainora (vendor, citing AAHA/AVMA/VHMA): 10–15%; IDEXX blog: 10–20% |
| No-show reduction from confirmations | 20% | 25% | assumption (salon data from Vagaro via SchedulingKit shows −35%; not vet-specific) |
| Average visit value | $200 | $250 | assumption (average transaction not sourced) |
| Lapsed clients (no visit 12–18 months) | 500 | 500 | assumption |
| Share reactivated per month | 1% | 1% | assumption |
| Front-desk hours saved per month | 20 | 40 | assumption |
| Front-desk cost per hour | $20 | $25 | assumption |
| Software replaced per month | $0 | $199 | Weave from $199/mo (Weave pricing; has vet vaccine reminders); $0 if kept |

**Monthly result** (rounded to $10)

| Driver | Formula | Conservative | Base |
|---|---|---|---|
| Missed calls recovered | calls × missed × new-client share × no-callback × AI booking × first-year value | $910 | $3,750 |
| No-show reduction | appointments × no-show × reduction × visit value | $1,200 | $2,810 |
| Lapsed-client reactivation | lapsed × reactivation rate × visit value | $1,000 | $1,250 |
| Staff hours saved | hours × hourly cost | $400 | $1,000 |
| Software consolidation | replaced subscription | $0 | $200 |
| **Total per month** | | **$3,510** | **$9,010** |
| Suggested Growth tier price (inference, see §4) | | $997 | $997 |
| **Net gain per month** | | **$2,513** | **$8,013** |
| Return on Growth price | | 3.5x | 9.0x |

Sanity check: No sourced revenue per practice (AVMA reports only that revenue per FTE vet fell in 2025). The base revenue lines (missed calls + no-shows + reactivation) stay below PupPilot's own ~$8,300/month vendor claim.

- Not counted: estimate follow-up (dental cleanings, surgery), wellness-plan enrollment, reviews.
- Vendor-biased: PupPilot and ainora sell AI phone tools. PupPilot itself claims '$100,000+/yr' lost for a typical 3-doctor practice (about $8,300/month).

## 4. Offer tiers

| Tier | Modules | Suggested price (inference) |
|---|---|---|
| Starter | AI voice receptionist with emergency escalation (3), inbox (2), review requests (4), CRM with Pet object (1), CSV import (9) | $397/mo + $1,500 setup |
| Growth | Starter + per-pet reminders and lapsed-client campaigns (4), new-client and records-request forms (6), PIMS calendar sync (7) | $997/mo + $2,500 setup |
| Complete | Growth + PIMS partner sync (9), estimate follow-up pipeline, back-office agent (3), wellness-plan billing where not in the PIMS (8) | $1,997/mo + $3,500 setup |

Benchmarks:

- **No sourced veterinary agency pricing.**
- Weave, the main communication incumbent, starts at $199/mo and has vet vaccine reminders.
- AI voice agent packages run $1,500–$5,000 setup plus $300–$800/mo (Ciela, vendor).

## 5. Pipelines

- **P1 New Client:** Inquiry → New Client Appointment Booked → Records Requested from Prior Vet → Confirmed → First Visit Completed → Wellness Plan Offered → Active Client.
- **P2 Preventive Reminders (per pet, not per owner):** Vaccine / Wellness Due → Reminder 1 → Reminder 2 → Overdue 30d → Booked → Completed.
- **P3 Estimate Follow-up** (dental cleaning, surgery, diagnostics): Estimate Given → Follow-up → Scheduled → Completed | Declined.
- **P4 Lapsed Client:** No visit in 12–18 months → Reactivation → Returned.

A "Deceased" status on a pet stops every reminder.

## 6. Custom fields

Contact = owner. **Pet = custom object (one owner to many pets).**

| Field | Record | Type |
|---|---|---|
| PIMS Client ID | Contact | Text (sync key) |
| Number of Active Pets | Contact | Number |
| Preferred Clinic / Location | Contact | Dropdown |
| Preferred Vet | Contact | Dropdown |
| Wellness Plan | Contact | Dropdown |
| Account Balance | Contact | Currency |
| Records Release Authorization | Contact | Boolean + date |
| Pet Name | Pet | Text |
| Species | Pet | Dropdown: dog, cat, exotic, equine |
| Breed | Pet | Text |
| Date of Birth | Pet | Date |
| Sex / Spay-Neuter | Pet | Dropdown |
| Weight | Pet | Number |
| Rabies Due | Pet | Date |
| Core Vaccine Due (DHPP / FVRCP) | Pet | Date |
| Parasite Preventive Due | Pet | Date |
| Dental Due | Pet | Date |
| Pet Insurance | Pet | Dropdown: Trupanion / Nationwide / Healthy Paws / other / none |
| Microchip # | Pet | Text |
| Behavior / Fear-Free Notes | Pet | Text |
| Deceased | Pet | Boolean (suppresses all reminders) |
| PIMS Patient ID | Pet | Text |
| Estimate Type | Deal | Dropdown: dental, surgery, diagnostics |
| Estimate Amount | Deal | Currency |
| Estimate Date | Deal | Date |

## 7. Tools they use today

| System | Position | API access | Import / sync path |
|---|---|---|---|
| Cornerstone (IDEXX, server-based) | "Arguably the most widely used" PIMS | IDEXX Data Services API; integration request form + partnership review; large payloads refresh in **24–72h batches**; no real-time surface | Apply early. Batch data works for reminders, not for live booking |
| ezyVet (IDEXX, cloud) | Growing; integrates IDEXX VetConnect PLUS | Through IDEXX partner programs; partners include CareCredit, Trupanion, Talkatoo, Vello | Partner program |
| AVImark (Covetrus, on-prem) | Reported highest share, 8,500–9,000 customers (**2021 data**) | Graded F (supergood) | CSV export |
| Covetrus Pulse / IDEXX Neo | Cloud | Graded F / D | CSV; verify |
| Vetspire | Cloud-native | Full cloud API sync, fewer third-party connections | Direct API (verify) |
| Provet Cloud, Shepherd, Digitail | Cloud-native challengers | Not verified | Verify |
| Weave | Communication incumbent (covers vet) | Not researched | Coexist or replace ($199/mo) |

Grades come from supergood.ai, which sells unofficial API access and so has a reason to grade harshly.

## 8. KPIs for the dashboard

- New clients per month.
- Active clients and patients (seen in 12–18 months).
- Reminder compliance %.
- No-show %.
- Call answer rate.
- Average transaction charge.
- Revenue per FTE DVM (AVMA metric).
- Wellness-plan enrollment.
- Estimate acceptance %.
- Reviews.

## 9. AI agent scripts

**Chat and voice jobs:**

- Answer every call.
- Book wellness, sick and new-client visits.
- Send the new-client form and request records from the prior vet (with written authorization).
- Send per-pet reminders by name.
- Follow up on open estimates with financing options (e.g., CareCredit).
- Win back lapsed clients.
- Request reviews.

**Must never:**

- Triage, diagnose, or advise on symptoms, medication or dosing.
- Handle an emergency in the script. "Toxin ingestion", "not breathing", seizures or trauma → immediate transfer to staff or referral to the nearest emergency clinic.
- Send reminders for a pet marked deceased.
- Release medical records without the owner's written authorization.
- Take card numbers.

## 10. Compliance flags

- **Not HIPAA.** No BAA is needed. Vet tenants can run outside the healthcare cell.
- **State veterinary-records confidentiality laws (33+ states):**
  - Most treat records as privileged and require written client authorization for release.
  - Exceptions: subpoena or court order, public-health or animal-welfare officials, anonymized research.
  - Examples: Florida 61G18-18.002, Michigan R 338.4921, Indiana 25-38.1-4-5.5.
  - Store a Records Release Authorization flag and date.
- **TCPA (inference):** the healthcare exemption is written around HIPAA providers, so vet reminder texts should not rely on it. Collect express consent at intake. Verify with counsel.
- Outbound AI voice is blocked without consent.
- FTC Consumer Reviews Rule.

## 11. Gaps

- Practice counts conflict, with no reconciled figure.
- No per-practice revenue or average transaction value.
- No sourced vet agency pricing.
- AAHA vaccine-schedule guidelines were not fetched, so reminder intervals are clinic-configured.
- API details for ezyVet, AVImark, Provet, Shepherd and Digitail were not verified.
- All missed-call and no-show stats are vendor figures.
- AAHA/VHMA benchmarks are paywalled.

## 12. Sources

- https://hub.causo.ai/guides/veterinary-clinics-list-2026
- https://www.avma.org/resources-tools/veterinary-economics
- https://www.withorbital.com/data/how-many-veterinarians-in-the-us/
- https://www.economicliberties.us/our-work/the-save-our-pets-act-stopping-the-corporate-takeover-of-veterinary-practices/
- https://www.dvm360.com/view/how-many-practices-have-consolidators-swallowed
- https://ebusiness.avma.org/files/productdownloads/26_AVMA_SOTP_TOC_Intro_PRO.pdf
- https://ainora.lt/blog/veterinary-no-show-statistics-2026
- https://www.puppilot.co/blog/missed-calls-lost-revenue-the-real-cost-of-a-busy-vet-front-desk
- https://www.puppilot.co/blog/are-you-missing-calls-what-is-it-costing-your-veterinary-clinic/
- https://www.puppilot.co/blog/one-and-done-a-data-dive-on-how-a-bad-phone-experience-is-your-1-cause-of-new-client-churn
- https://software.idexx.com/resources/blog/maximizing-veterinary-client-retention-what-to-do-when-pet-owners-miss-appointments
- https://www.imarcgroup.com/report/en/veterinary-software-market
- https://supergood.ai/api-report-card/idexx-cornerstone
- https://software.idexx.com/ezyvet-integrations
- https://www.provet.com/blog/top-10-veterinary-software-solutions-2025
- https://www.puppilot.co/resources/compare-pims/cornerstone-vs-vetspire/
- https://www.getweave.com/pricing/
- https://schedulingkit.com/hub/industry-guides/salon-industry-scheduling-statistics
- https://ciela.ai/blogs/how-much-to-charge-for-ai-voice-agent
- https://www.accountablehq.com/post/does-hipaa-apply-to-animals-no-privacy-rules-for-pet-and-veterinary-records-explained
- https://thehorse.com/136323/unintended-consequences/
- https://www.law.cornell.edu/regulations/florida/Fla-Admin-Code-Ann-R-61G18-18-002
- https://www.law.cornell.edu/regulations/michigan/Mich-Admin-Code-R-338-4921
- https://law.justia.com/codes/indiana/title-25/article-38-1/chapter-4/section-25-38-1-4-5-5
