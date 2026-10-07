# Law firm industry pack (PI, family, estate planning, immigration, criminal defense)

Archetype: high-ticket consult (base pack: [_shared.md](_shared.md)). Build priority: **#3 of 23**. Compliance: **High** (no legal advice by AI, prospective-client confidentiality, solicitation rules). Integration: **Low difficulty** for Clio (open API); MyCase, Filevine and Smokeball are gated.

## 1. Snapshot

| Item | Figure | Source |
|---|---|---|
| US firms | 463,000+ law firms (456,400 in 2024). 40% are solo; 75% employ six or fewer attorneys. 1.37M lawyers (2025) | ABA 2025 Profile (search snippet); TaxProf Blog |
| AI / tech adoption | 72% of solo and 67% of small-firm professionals use AI in some way, but only 8% and 4% widely (Clio 2025). Tech spend +20%/yr; solos +56% (Clio 2024). ABA 2024: AI tools used by 18% of solos, 30% of 10–49-attorney firms, 46% of 100+ | Clio; ABA Journal; ABA TechReport |
| Typical revenue | Not in the notes. Efficient solo / small firms (2–4 employees) saw ~2x industry revenue growth 2020–2023 | Clio 2025 (search snippet) |
| Average fee / case value | **Not in the notes** (PI contingency value and family, estate, immigration and criminal fees were gaps). 71% of clients prefer flat fees; firms bill 34% more cases flat-fee than in 2016 | ABA Journal on Clio 2024 |
| Client lifetime value | Not in the notes; mostly one matter plus referrals | — |
| Responsiveness | Clio 2024 mystery shop (500 firms): 33% answered emails (40% in 2019); 40% answered phones (56% in 2019); 48% unreachable by phone | 2Civility; ABA Journal |

## 2. What they need and why

| Module | Fit | Pain it solves for a law firm |
|---|---|---|
| 1 Core CRM | Core | An intake pipeline from first call to signed engagement, then a clean hand-off to Clio or MyCase. |
| 2 Conversations inbox | Core | Firms missed 60% of phone inquiries in the mystery shop. Calls, texts, chat and email in one queue. |
| 3 AI agents | Core | The AI receptionist answers every call 24/7. Chat intake replies in under 5 minutes, which only 25% of firms manage today (Hennessey). It never gives legal advice. |
| 4 Campaigns | Core (reviews / referrals / nurture) | Past-client reviews and referral asks; long nurture for estate planning. Cold outbound is risky under solicitation rules. |
| 5 Attribution | Core | Cost per signed case by source, not cost per lead. |
| 6 Website + intake | Core | Practice-area intake forms with conflict data and disclaimers. |
| 7 Calendar | Core | Online consult booking. Only 23% of solos and 18% of small firms offer it. |
| 8 Billing | Core | Retainers, consult fees and flat-fee packages on Stripe. Trust-account (IOLTA) deposits need care. |
| 9 Integrations | Core | Clio / MyCase / Lawmatics / Filevine. |

## 3. Money it saves or earns

One small firm (75% of firms have six or fewer attorneys) in PI, family, criminal, immigration or estate planning.

**Inputs**

| Input | Conservative | Base | Source |
|---|---|---|---|
| New-matter calls per month | 60 | 60 | assumption |
| Share of calls not answered | 30% | 60% | Clio 2024 mystery shop: only 40% of firms answered (base = 60%); conservative 30% (assumption) |
| Unanswered callers who contact another firm | 57% | 57% | Clio 2019 (pre-2024): 57% contact multiple firms |
| Callers who qualify | 30% | 30% | assumption |
| Qualified callers who retain the firm | 25% | 35% | assumption |
| Fee per retained client | $3,000 | $5,000 | assumption (no fee or case value in the notes; PI contingency cases can be far higher) |
| Extra retained clients per month from <5-minute form/chat replies | 0.5 | 1 | assumption (Hennessey 2025: median reply 13 min; 26% never replied in 7 days) |
| Intake hours saved per month | 20 | 40 | assumption |
| Intake staff cost per hour | $25 | $30 | assumption |

**Monthly result** (rounded to $10)

| Driver | Formula | Conservative | Base |
|---|---|---|---|
| Missed calls recovered | calls × missed × lost × qualified × retained × fee | $2,310 | $10,770 |
| Faster form and chat response | extra retained clients × fee | $1,500 | $5,000 |
| Intake hours saved | hours × hourly cost | $500 | $1,200 |
| **Total per month** | | **$4,310** | **$16,970** |
| Suggested Growth tier price (inference, see §4) | | $1,497 | $1,497 |
| **Net gain per month** | | **$2,813** | **$15,473** |
| Return on Growth price | | 2.9x | 11.3x |

- The fee per client is the biggest unknown. Replace it with the firm's own average fee before showing this to a prospect.
- Not counted: reviews, referral-partner revenue, software consolidation (no legal CRM prices in the notes beyond MyCase's $89 API tier).

## 4. Offer tiers

| Tier | Modules (differences from the base tiers) | Suggested price (inference) |
|---|---|---|
| Starter | AI receptionist with "not yet a client" disclaimer, chat intake, missed-call text-back, review requests | $497/mo + $1,500 setup |
| Growth | Starter + practice-area intake with conflict-data capture and SOL alerts, consult booking, nurture, cost per signed case | $1,497/mo + $2,500 setup |
| Complete | Growth + Clio sync (matter hand-off), Stripe consult fees and flat-fee packages, referral-partner pipeline, back-office agent, done-for-you campaigns | $2,997/mo + $5,000 setup |

Benchmarks:

- **No law-firm agency pricing was sourced.**
- Generic local agency retainers run $1,500–$8,000+/mo with $1,000–$5,000 setup.
- AI voice packages run $1,500–$5,000 setup plus $300–$800/mo.
- MyCase's API is only on its top "Advanced" plan, quoted at $89/month.

## 5. Pipelines

- **Intake (main; sub-variant by practice area):** New Inquiry → Contact Attempted → Contacted → Intake Screening (qualified / not a fit) → Conflict Check Pending → Conflict Cleared → Consultation Scheduled → Consultation Held → Fee Agreement / Engagement Letter Sent → Retained (Signed) → Handed Off to Case Management → Closed / Won.
  - Lost reasons: Declined by firm, Conflict, Statute expired, Hired other counsel, No response, Referred out.
- **Practice-area variants:**
  - **PI:** add "Medical Treatment Confirmed" and "Liability / Insurance Verified" before the consult; retainer = contingency agreement.
  - **Criminal defense:** add "Court Date Captured". The cycle is hours to days, so speed matters most.
  - **Immigration:** add "Eligibility Screening" and "Document Checklist Sent".
  - **Estate planning:** Consultation → Design Meeting → Signing Ceremony (flat fee); long nurture.
  - **Family law:** add "Retainer Deposit Paid" (Stripe). The opposing party's name is needed for the conflict check.
- **Second pipelines:**
  - Long-cycle nurture.
  - Referral partners (attorneys, medical providers for PI, CPAs / financial advisors for estate planning).
  - Past-client review / referral.
  - Declined / referred-out (track referral fees only where the rules allow).

## 6. Custom fields

Base fields are in `_shared.md`. Law adds (contact + matter / deal):

| Field | Record | Type |
|---|---|---|
| Practice area | Deal | Single-select: PI, Family, Estate Planning, Immigration, Criminal Defense, Other |
| Case type / sub-type | Deal | Dependent select (e.g., PI: auto, truck, slip-and-fall, med-mal, dog bite) |
| Incident / arrest / event date | Deal | Date |
| **Statute-of-limitations date** | Deal | Date (computed or entered; drives alerts) |
| Jurisdiction / state + county | Deal | Select |
| Court date | Deal | Date |
| **Conflict check status** | Deal | Select: Not started / Pending / Cleared / Conflict found |
| Adverse / opposing party names | Deal | Multi-text |
| Related parties | Deal | Multi-text |
| Injury severity / treatment status (PI) | Deal | Select |
| Insurance carrier and policy limits (PI) | Deal | Text / currency |
| Liability notes | Deal | Long text (restricted) |
| Estimated case value | Deal | Currency |
| Fee type | Deal | Select: contingency %, flat, hourly, hybrid |
| Contingency % / Retainer amount | Deal | Number / currency |
| Immigration status / country of citizenship | Contact | Select / text (**sensitive**) |
| Prior counsel | Contact | Boolean / text |
| "Not yet a client" disclaimer acknowledged | Contact | Boolean + timestamp |
| Engagement letter sent / signed | Deal | Datetime |

## 7. Tools they use today

| System | Position | API access | Import / sync path |
|---|---|---|---|
| Clio | Leader in solo / small. "About 15%" of firms use it (low confidence on what that measures) | **Open:** REST / JSON, OAuth 2.0 authorization code, the full Clio Manage model, regional endpoints, webhooks (matters, contacts, activities, bills, calendar entries, documents, tasks), certified App Directory | Build first; list in the App Directory (owners often choose by Clio compatibility) |
| Lawmatics | Leading legal intake CRM | REST API enabled on request via support; 150 requests/min per firm; webhooks (matter status, invoice payments, signatures, contact updates); Zapier | Migrate from it; API on request |
| MyCase | Solo / small | API since late 2023, **Advanced plan only**; no SDKs; much integration via Zapier or certified consultants. Graded C | Zapier / CSV |
| Filevine | PI-heavy | v2 REST (cases, contacts, documents, billing, tasks, webhooks); personal access tokens; no third-party OAuth; extra API fees; "deliberately limited". Graded D+ | CSV; token from the firm |
| Smokeball | Small firms | Public REST docs with OAuth 2.0, but **vetted partners only** | Partner application |
| PracticePanther, Zola Suite, CosmoLex, TimeSolv, Thomson Reuters, LexisNexis | Named players | Not researched | CSV |

## 8. KPIs for the dashboard

- Leads by source and practice area.
- Speed to first response (median; % under 5 minutes; Hennessey median 13 min).
- Answered-call rate and missed calls.
- Qualified rate.
- Consults booked and show rate.
- Consult → retained %.
- Signed cases per month.
- Cost per lead and per signed case.
- Average fee / case value.
- Reviews.
- Referral-source ROI.
- SOL-risk alerts.
- Clio's lockup metrics in the system of record: utilization, realization, collection.

## 9. AI agent scripts

**Law-specific jobs:**

- Open every call and chat with a disclaimer: AI assistant, not an attorney, no attorney-client relationship yet.
- Run practice-area intake and collect opposing-party names for the conflict check.
- Capture incident and court dates and raise SOL alerts.
- Book consults and explain the firm's fee structure and next steps from approved copy.
- Escalate crises (arrests in progress, safety threats) to a human at once.
- Request reviews and referrals after the matter closes.

**Must never:**

- Give legal advice, evaluate the merits of a case, or predict outcomes.
- Say or imply the caller is a client.
- Make live or AI outbound solicitation calls to cold prospects (ABA Rule 7.3 + TCPA).
- Offer anything of value for a recommendation (Rule 7.2).
- Use intake data for model training.
- Ask for more immigration or criminal detail than intake needs.

## 10. Compliance flags

- `ai_no_legal_advice`, `prospective_client_disclaimer`.
- `confidential_intake`: restricted fields, access logs, no training use. Rule 1.18 gives duties to prospective clients.
- `conflict_check_required_before_consult`.
- `no_cold_outbound_ai_voice` (Rule 7.3 + TCPA).
- `advertising_disclaimer_by_state` (state bar ad rules vary).
- `review_request_no_incentives`.
- `referral_fee_rules`.
- **ABA Formal Opinion 512** (July 29, 2024): generative AI under competence, confidentiality, communication, candor, supervision and fees. Lawyers must review AI output. The intake-specific readings (no merits evaluation, crisis escalation) are vendor interpretations.
- **Florida Bar Opinion 24-1** (2024) covers chatbots with prospective clients. Its content was not verified.
- **Billing:** IOLTA / trust-account deposits through Stripe were not verified. LawPay is the dominant legal payments tool (unverified). Flag for module 8 design.

## 11. Gaps

- No fee or case-value data for any practice area.
- No law-firm agency pricing.
- No independent 2024–2026 legal PM market share (ABA TechReport pages returned 403).
- State bar rules on AI chatbots beyond Florida 24-1 (e.g., Texas, California) were not retrieved.
- IOLTA handling with Stripe was not verified.
- The ABA Model Rules page returned 403; re-verify the rule text.
- Conflict: 2019 Clio figures (60% no email reply; 27% no phone answer) vs 2024 figures (33% email; 40% phone answered). Use 2024.

## 12. Sources

- https://www.americanbar.org/news/abanews/aba-news-archives/2025/12/aba-2025-profile-of-the-legal-profession-report/
- https://taxprofblog.aals.org/2025/12/10/aba-profile-of-the-legal-profession-number-of-lawyers-increase/
- https://www.clio.com/blog/solo-small-law-firms-highlights-2025-legal-trends/
- https://www.canadianlawyermag.com/news/general/solos-and-small-firms-lag-with-ai-adoption-clio-report/392441
- https://abajournal.com/news/article/with-lawyers-being-less-responsive-to-clients-clio-unveils-new-ai-productivity-aide-to-help
- https://www.americanbar.org/groups/law_practice/resources/tech-report/2024/2024-practice-management-techreport
- https://www.2civility.org/2024-clio-legal-trends-report-fixing-the-first-impression-problem-for-law-firms/
- https://www.hennessey.com/2025-lead-form-response-time-study/
- https://www.clio.com/about/press/clios-legal-trends-report-reveals-law-firms-struggle-to-respond-to-client-inquiries/
- https://stealthagents.com/research/legal-intake-response-time-statistics-2026
- https://medium.com/@marcapple/2025-legal-trends-report-the-solo-and-small-firm-efficiency-revolution-3e0cc73dad1e
- https://docs.developers.clio.com/clio-manage/api-reference/
- https://docs.developers.clio.com/guides/clio-manage/webhooks/
- https://www.abajournal.com/web/article/clio-a-global-ai-leader-is-getting-even-bigger
- https://help.lawmatics.com/en/articles/10699983-lawmatics-open-api
- https://help.lawmatics.com/en/articles/10699986-lawmatics-zapier-app-overview
- https://supergood.ai/api-report-card/mycase
- https://supergood.ai/api-report-card/filevine
- https://docs.smokeball.com/docs/api-docs
- https://supergood.ai/api-report-card/smokeball
- https://www.businesswire.com/news/home/20250609645680/en/Legal-Practice-Management-Software-Market-Report-2025-2030-with-Profiles-of-Thomson-Reuters-RELX-Aderant-Intapp-Clio-AbacusNext-MyCase-Rocket-Matter-Zola-Suite-and-more---ResearchAndMarkets.com
- https://www.floridabar.org/the-florida-bar-news/aba-issues-first-ethics-guidance-on-a-lawyers-use-of-ai-tools/
- https://technologylaw.fkks.com/post/102jwnl/aba-issues-comprehensive-formal-ethics-opinion-on-lawyers-use-of-generative-ai
- https://voxbooster.com/blog/ai-voice-generator-law-firm-intake/
- https://www.americanbar.org/groups/professional_responsibility/publications/model_rules_of_professional_conduct/rule_7_3_solicitation_of_clients/
- https://www.floridabar.org/etopinions/opinion-24-1/
- https://clicksgeek.com/lead-generation-service-cost/
