# Compliance and hosting checklist (platform rules, US, as of October 2026)

These are platform rules every industry pack inherits. Build them as **primitives**, not per-tenant settings:

- Consent ledger.
- Send-time guard.
- Revocation engine.
- PHI routing guard.
- AI disclosure scripts.
- Audit logs.
- A compliance profile per tenant, keyed by industry.

Labels: **[CHANGED 2024–26]** = changed recently; **[PENDING]** = unresolved as of Oct 7, 2026. This is a summary of research notes, not legal advice. Items marked "verify" need counsel or primary-source confirmation before launch.

## 1. HIPAA: vendors, BAAs and cost

Applies to dental, med spa (medical services), chiro and PT tenants by default.

| Vendor | BAA? | Minimum plan / price for BAA | HIPAA-mode limits | Source |
|---|---|---|---|---|
| Supabase | Yes | Team $599/mo + HIPAA add-on (~$350, secondary) + PITR compute. **Conflict:** the pricing page shows the add-on on Pro and Team; secondary sources say Team is the minimum | High Compliance mode: PITR, SSL enforced, network restrictions, connection logging; Security Advisor | [Supabase HIPAA](https://supabase.com/docs/guides/platform/hipaa-projects); [pricing](https://supabase.com/pricing); [JetAdmin](https://www.jetadmin.io/blog/supabase-pricing-2026-guide-to-plans-limits-and-real-world-costs/) |
| Vercel | Yes, self-serve since Sep 9, 2025 **[CHANGED]** | Pro ($20 + $20/seat) + **$350/mo** HIPAA add-on | Standard BAA only; Secure Compute is Enterprise | [Vercel changelog](https://vercel.com/changelog/hipaa-baas-are-now-available-to-pro-teams); [Pro plan](https://vercel.com/docs/plans/pro-plan) |
| AWS / Google Cloud | Yes | Free to accept | AWS: PHI only in eligible services. GCP: no PHI in metadata, logs or labels | [AWS](https://aws.amazon.com/compliance/hipaa-compliance/); [GCP](https://docs.cloud.google.com/docs/security/compliance/hipaa) |
| Twilio SMS / Voice | Yes | Security or Enterprise Edition, via sales (the Editions page lists HIPAA under Enterprise only, a conflict) | Voice, SIP, SMS, Conversations, link shortening eligible | [Twilio HIPAA](https://www.twilio.com/en-us/hipaa); [Editions](https://www.twilio.com/en-us/editions) |
| Anthropic API | Yes, self-serve in Console **[CHANGED]** | No price listed | Org-level and **permanent**. Batch, Files, code execution, MCP connector, Agent Skills and more are blocked (HTTP 400). No PHI in JSON schemas. Use a separate org for HIPAA | [Claude API data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention) |
| OpenAI API | Yes, on request | Modified Retention per Org / Project | "HIPAA Endpoints" only (list unreachable); SSO is the customer's job; no patient end-user accounts | [OpenAI BAA guide](https://cdn.openai.com/osa/baa-hipaa-guide.pdf) |
| Vapi | Yes | **$2,000/mo** add-on | Org-wide; compliant LLM / voice / transcriber providers only | [Vapi pricing](https://vapi.ai/pricing); [Vapi HIPAA](https://docs.vapi.ai/security-and-privacy/hipaa) |
| Retell AI | Yes, self-serve on every account | No HIPAA fee; PII redaction ~$0.01/min | BAA + redaction + retention config + no PHI in prompts | [Retell](https://www.retellai.com/blog/hipaa-compliant-voice-ai-without-enterprise-contract) |
| ElevenLabs Agents | Yes | Enterprise only | Zero Retention Mode required: no transcripts, audio or logs stored | [ElevenLabs HIPAA](https://elevenlabs.io/docs/eleven-agents/legal/hipaa) |
| Deepgram | Yes | Enterprise / sales | Not detailed | [Deepgram](https://developers.deepgram.com/docs/data-privacy-compliance) |
| SendGrid / Postmark / Resend | **No** | — | **Never send PHI.** Resend's status comes from a competitor (Paubox) | [SendGrid](https://www.twilio.com/docs/sendgrid/ui/account-and-settings/hipaa-compliant); [Postmark](https://postmarkapp.com/support/article/1041-is-postmark-hipaa-compliant); [Paubox](https://docs.paubox.com/email-api/migrate-from-resend) |
| Stripe | **No** (§1179 payment exemption) | — | No PHI in any Stripe field: metadata, invoices, descriptions (secondary) | [HIPAA Journal](https://www.hipaajournal.com/is-stripe-hipaa-compliant/) |

Checklist:

- [ ] **Run a separate "healthcare cell."** Same code, but separate:
  - Supabase project / org (HIPAA add-on).
  - Vercel HIPAA add-on.
  - Anthropic org with HIPAA readiness and/or an OpenAI org with Modified Retention.
  - Twilio HIPAA account.
  - BAA voice vendor.

  Vendor HIPAA modes are org-wide and remove features, so non-healthcare tenants stay on the full stack. The rough fixed floor is ~$949 (Supabase, secondary) + $370 (Vercel) + $0–$2,000 (Retell vs Vapi) + Twilio (undisclosed) per month.
- [ ] Sign a BAA with each healthcare covered-entity tenant and a DPA with every tenant. Keep subcontractor BAAs on file.
- [ ] **Security Rule safeguards:** risk analysis; unique user IDs; audit controls; integrity; authentication; MFA; TLS everywhere; encryption at rest; PITR backups; 6-year retention of policy and audit records. Source: [45 CFR 164 Subpart C](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-45?part=164&subpart=C).
- [ ] **Breach workflow:** the business associate notifies the covered entity within 60 days of discovery. Individuals are notified within 60 days; HHS and media if 500+ are affected. Encrypted PHI is not "unsecured." Source: [Subpart D](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-45?part=164&subpart=D).
- [ ] **[PENDING]** HHS Security Rule NPRM (Jan 6, 2025). It would make encryption and MFA mandatory and add segmentation, 72h restore, annual pen tests and 6-monthly scans. No final rule as of July 2026; OMB targets July 2027. Build to it now. Sources: [Medcurity](https://medcurity.com/hipaa-security-rule-2026-update/); [compliancehub](https://compliancehub.wiki/blog/hipaa-security-rule-final-rule-may-2026-mfa-encryption-uncertainty).
- [ ] **Minimum necessary:** no PHI in SMS bodies, email subjects, Stripe, logs, JSON schemas or vendor metadata. Redact transcripts. Healthcare call recording off or short retention.
- [ ] Med spas and cash-only practices may not be covered entities, but default them into the healthcare cell. They may fall under WA MHMDA (§7).
- [ ] **Vet is not HIPAA.** 33+ states protect vet records and require written release authorization. Source: [AccountableHQ](https://www.accountablehq.com/post/does-hipaa-apply-to-animals-no-privacy-rules-for-pet-and-veterinary-records-explained).

## 2. SMS: A2P 10DLC and toll-free

| Rule | Detail | Source |
|---|---|---|
| ISV model | The agency registers a Primary Customer Profile, then a **Secondary Customer Profile + Brand per client using the client's own legal details**, then Campaigns per Brand (one use case each) | [Twilio ISV onboarding](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/onboarding-isv) |
| Brand data | EIN-exact legal name, business type, industry, EIN, a functional website matching the name, authorized rep (name, title, E.164 phone, business email for 2FA), address | [Twilio business info](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/collect-business-info) |
| Campaign data | Description 40–4,096 chars; opt-in flow 40–2,049 chars; 2–5 sample messages; opt-in / out / help keywords and messages | Same |
| Sole Proprietor (no EIN) | 1 campaign, 1 number, ~1,000 T-Mobile segments a day (~3,000 across carriers); SMS OTP within 24h. Enough for reminders, not blasts | [Twilio Sole Prop](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/direct-sole-proprietor-registration-overview) |
| Throughput | Low-Volume Standard: up to 5 campaigns, 2,000/day to T-Mobile. Standard: 2,000 to unlimited by Trust Score. Unregistered 10DLC traffic to U.S. numbers is blocked (Twilio error 30034) | [Twilio A2P overview](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc); [Twilio error 30034](https://www.twilio.com/docs/api/errors/30034) |
| Fees **[CHANGED]** | Brand $4.50 (TCR raised it from $4.00 on Aug 1, 2025); standard vetting $41.50; campaign vetting $15; $1.50–$10/mo per campaign. GHL pass-through: $22.50 (sole prop / low-volume standard) or $64 (high-volume standard) for brand + first campaign (secondary source). Carrier pass-through per SMS: AT&T $0.0035, T-Mobile $0.0045, Verizon $0.005 | [usagepricing](https://www.usagepricing.com/blueprint/activity/twilio-2025-08-01-price-change); [GHL Scale Up](https://www.ghlscaleup.com/blog/a2p-10dlc-fees-explained); [Twilio SMS pricing](https://www.twilio.com/en-us/sms/pricing/us) |
| Toll-free verification | Business registration number mandatory (except sole props); opt-in image URLs; privacy and T&C URLs; ~3 business-day review; **unverified toll-free numbers cannot send SMS** | [Twilio TFV](https://www.twilio.com/docs/messaging/compliance/toll-free/api-onboarding) |
| Twilio policy | Consent specific to each sender and topic; no blanket or third-party consent; "Reply STOP" in the first message; one confirmation after opt-out; sender identified; no snowshoeing or misspelling to evade filters | [Twilio Messaging Policy](https://www.twilio.com/en-us/legal/messaging-policy) |
| CTIA consent tiers | Conversational (implied); informational, e.g., reminders (express); promotional (express **written**; a coupon can make a reminder promotional). Call to action must disclose program, number, sender, "Msg & data rates", terms. Consent is **not transferable**. No rented or shared lists. Dedicated link shorteners. Keep consent records | [CTIA Principles](https://api.ctia.org/wp-content/uploads/2023/05/230523-CTIA-Messaging-Principles-and-Best-Practices-FINAL.pdf) |
| Content (SHAFT) | Alcohol needs a DOB-entry 21+ age gate (Twilio error 30956). Cannabis and CBD cannot send. T-Mobile Sev-0 fines $500–$2,000 per violation since Feb 15, 2024. **Verify the full prohibited list** (high-risk lending, etc.) from primary sources | [Klaviyo SHAFT](https://www.klaviyo.com/glossary/what-is-shaft); [Twilio 30956](https://www.twilio.com/docs/api/errors/30956); [SendHub](https://support.sendhub.com/hc/en-us/articles/4409175834260-Prohibited-message-content-for-SMS-and-MMS) |

Checklist:

- [ ] 10DLC / TFV intake wizard at tenant onboarding: EIN-exact data, website with hosted SMS terms and privacy pages, opt-in screenshots.
- [ ] Hosted opt-in forms with a CTIA call to action and an unchecked consent box saying consent is not a condition of purchase.
- [ ] Consent ledger **per tenant, per campaign / purpose** (informational vs promotional). Never shared across tenants. Keep 5+ years.
- [ ] Separate reminder / customer-care campaigns from marketing campaigns (required for healthcare).
- [ ] Industry content filters (alcohol age gate, cannabis / CBD / vape / tobacco block); branded link shortener; sender ID in every message.

## 3. TCPA and state rules

| Rule | Status | Source |
|---|---|---|
| One-to-one consent | **Vacated** Jan 24, 2025 (11th Cir., *Insurance Marketing Coalition v. FCC*) **[CHANGED]** | [MoFo](https://www.mofo.com/resources/insights/250130-eleventh-circuit-vacates-fcc-s-tcpa-one-to-one-consent-rule) |
| AI voices | FCC 24-17 (Feb 8, 2024): AI-generated voices are "artificial voice," so AI calls need prior express consent (written for telemarketing) **[CHANGED]** | [WSGR](https://wsgr.com/en/insights/fcc-rules-ai-generated-voices-are-artificial-under-the-tcpa.html) |
| AI-call disclosure rule | Aug 7, 2024 NPRM would require AI disclosure in consent and at call start. **[PENDING]**, no final rule found | [Brownstein](https://www.bhfs.com/insight/fcc-proposes-new-ai-generated-robocall-rules/) |
| Written consent | 47 CFR 64.1200: autodialed or artificial telemarketing to wireless numbers needs prior express **written** consent (e-sign OK; "not a condition of purchase") | [eCFR 64.1200](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-47?part=64&section=64.1200) |
| Revocation | Any reasonable method; honored within 10 business days; one confirmation text within 5 minutes (effective April 11, 2025). **"Revoke-all" delayed to Jan 31, 2027** and may be rewritten (Oct 29, 2025 FNPRM) **[PENDING]** | eCFR; [Burr & Forman](https://www.burr.com/telephone-consumer-protection-act/the-fcc-delays-effective-date-of-tcpa-revoke-all-rule-until-january-31-2027) |
| Quiet hours | Federal: no solicitations before 8am or after 9pm local | eCFR |
| Caller ID / opt-out | Artificial or prerecorded messages identify the caller at the start, give a callback number, and for telemarketing offer an in-call opt-out within 2 seconds | eCFR |
| Internal DNC | Honor within 10 business days; keep records 5 years | eCFR |
| Healthcare exemption | HIPAA-covered healthcare messages: free to the recipient, ≤1/day, ≤3/week, opt-outs honored immediately. Notes also cite ≤160 chars and no marketing content | eCFR; [AccountableHQ](https://www.accountablehq.com/post/tcpa-healthcare-exemption-explained-rules-examples-and-compliance-tips-for-providers) |
| Courts split **[CHANGED]** | *McLaughlin* (2025): courts not bound by FCC interpretations. *Bradford* (5th Cir., Feb 26, 2026): oral consent suffices for robocall telemarketing (TX / LA / MS only). Some district courts hold texts are not "calls." Valid written consent remains a complete defense | [Womble](https://www.womblebonddickinson.com/us/insights/alerts/fifth-circuit-rejects-application-fccs-prior-express-written-consent-requirement); [BMD](https://www.bmdllc.com/resources/blog/quiet-hours-texts-and-tcpa-claims-consent-remains-king-as-courts-divide-on-text-messages/) |
| State mini-TCPAs | **Florida FTSA:** 8am–8pm, max 3 per 24h per subject, $500–$1,500, 15-day text safe harbor (one source says 30 days, a conflict). **Oklahoma:** written consent, 3 per 24h, no holiday solicitations. **Maryland:** 8am–8pm. **Texas SB 140** (Sept 2025): SMS marketing covered, registration with $10,000 security unless consent-based, Sunday noon–9pm. **Virginia** (Jan 1, 2026): 10-year suppression after STOP; 8am–9pm for consented contacts. **Connecticut:** 9am–8pm. FL / OK / MD cap at 3 contacts per 24h (no NJ cap found) | [LeadGen Economy](https://www.leadgen-economy.com/blog/state-mini-tcpa-laws-ftsa-otsa/); [Byte Back](https://www.bytebacklaw.com/2026/07/looking-back-on-the-last-year-of-state-level-tcpa-updates/); [Klaviyo](https://www.klaviyo.com/glossary/what-is-mini-tcpa) |
| Litigation volume | 1,052 TCPA class actions in H1 2025 vs 539 in H1 2024 (+95.2%); Sept 2025 +283% | [TCPAWorld](https://tcpaworld.com/2025/07/25/midyear-litigation-report-tcpa-class-actions-up-staggering-95-2-from-2024-previously-the-highest-year-on-record/) |

Checklist:

- [ ] **Default:** documented prior express *written* consent for any marketing SMS or AI outbound call, nationwide.
- [ ] **Send-time guard by recipient timezone:**
  - Default window 8am–8pm local (our policy **[assumption]**; the federal limit is 8am–9pm per [eCFR 64.1200](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-47?part=64&section=64.1200); FL and MD are 8am–8pm).
  - Connecticut 9am–8pm; Texas Sunday from noon; no Oklahoma holiday solicitations.
  - Max 3 marketing touches per 24h for FL / OK / MD.
  - National + internal DNC scrub.
- [ ] **Revocation engine:**
  - STOP and natural-language opt-outs on every channel, including voice ("stop calling me").
  - One confirmation within 5 minutes.
  - Suppression within minutes.
  - Virginia 10-year suppression.
  - Revoke-all scope switchable by Jan 31, 2027.
- [ ] AI outbound calls: consent on file, identification at start, callback number, in-call opt-out.
- [ ] Texas telemarketing registration check for tenants marketing into Texas (unless consent-based exempt).

## 4. Call recording consent

| Rule | Detail | Source |
|---|---|---|
| All-party consent states | CA, CT, FL, HI (private places), IL, MD, MA, MT, NH, OR (in-person), PA, WA. California law follows Californians even on calls from one-party states (*Kearney*, 2006). Nevada is listed as one-party, an unverified conflict | [Wikipedia: call recording laws](https://en.wikipedia.org/wiki/Telephone_call_recording_laws) |

- [ ] Announce recording at the start of every AI call (combined with §5). Make the disclosure **non-removable** in tenant settings. Let tenants turn recording off (healthcare often should).

## 5. AI disclosure for voice and chat agents

| Law | Rule | Source |
|---|---|---|
| California SB 1001 (B&P §17941) | Unlawful to use a bot online to mislead a Californian to incentivize a sale or influence a vote. Disclosure must be clear and conspicuous | [FindLaw §17941](https://codes.findlaw.com/ca/business-and-professions-code/bpc-sect-17941/) |
| California AB 3030 (HSC §1339.75, Jan 1, 2025) **[CHANGED]** | Health facilities, clinics and practices using genAI for patient communications with clinical information must disclose: written at the beginning, chat throughout, **audio at start and end**, video throughout. Include how to reach a human. Exempt if a licensed provider reviews | [FindLaw §1339.75](https://codes.findlaw.com/ca/health-and-safety-code/hsc-sect-1339-75/) |
| Texas TRAIGA (HB 149, Jan 1, 2026) **[CHANGED]** | Healthcare providers disclose AI use by the date service is first provided. AG enforcement, 60-day cure, $10k–$200k penalties, no private right of action | [Texas HB 149](https://capitol.texas.gov/tlodocs/89R/billtext/html/HB00149F.htm) |
| Colorado **[CHANGED]** | AI Act never took effect. Replaced by SB 26-189 (effective Jan 1, 2027), focused on consequential automated decisions, not chat / voice disclosure | [Proskauer](https://www.lawandtheworkplace.com/2026/05/major-developments-put-colorados-ai-law-on-ice-ahead-of-implementation/) |
| FCC | Start-of-call AI disclosure proposed **[PENDING]** | [Brownstein](https://www.bhfs.com/insight/fcc-proposes-new-ai-generated-robocall-rules/) |
| Utah AI Policy Act | Reported disclosure-on-request plus proactive disclosure for regulated occupations. **Not verified** | — |

- [ ] **Default opening line (all tenants):** "Thanks for calling [Business]. I'm [Business]'s automated AI assistant, and this call may be recorded and transcribed for quality and scheduling. You can ask for a person at any time."
- [ ] Healthcare: repeat the AI disclaimer at the **end** of calls with clinical content (CA). Disclose AI use at intake (TX). Human escalation always available.
- [ ] Chat widgets: a persistent "AI assistant" label and a "talk to a human" option.

## 6. Email

| Rule | Detail | Source |
|---|---|---|
| CAN-SPAM | Accurate headers; truthful subject lines; ad identification; physical postal address; clear opt-out honored within 10 business days and working 30+ days after sending; no B2B exception; liability can't be contracted away; up to **$53,088 per email** | [FTC CAN-SPAM](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business) |
| Gmail (Feb 1, 2024) | All senders: SPF or DKIM, PTR, TLS, spam rate <0.3%. Bulk (5,000+/day): SPF **and** DKIM, DMARC (p=none OK), alignment, one-click unsubscribe (RFC 8058 headers), recommended spam rate <0.1% | [Google sender guidelines](https://support.google.com/a/answer/81126) |
| Yahoo (Feb 2024) | SPF + DKIM, DMARC aligned, one-click unsubscribe, **honor unsubscribes within 2 days**, spam rate <0.3% | [Yahoo Sender Hub](https://senders.yahooinc.com/best-practices/) |
| Microsoft (May 5, 2025) **[CHANGED]** | 5,000+/day: SPF, DKIM, DMARC required. Non-compliant mail is junked, then rejected ("550; 5.7.515") | [Microsoft Tech Community](https://techcommunity.microsoft.com/blog/microsoftdefenderforoffice365blog/strengthening-email-ecosystem-outlook%E2%80%99s-new-requirements-for-high%E2%80%90volume-senders/4399730) |

- [ ] **Per-tenant authenticated sending domains:** DNS checks block marketing sends until SPF / DKIM / DMARC pass. Shared domains spread reputation damage across tenants.
- [ ] Automatic one-click unsubscribe; processing within 48h; postal-address footer.
- [ ] Per-tenant spam-rate monitor with auto-pause around 0.1–0.3%.
- [ ] Separate cold-sending domains for outbound (B2B packs).
- [ ] Healthcare: no PHI via SendGrid / Postmark / Resend. Send PHI-free notices or use a BAA email provider. Paubox has a BAA; AWS SES eligibility is unverified.

## 7. Privacy

| Rule | Detail | Source |
|---|---|---|
| State comprehensive laws **[CHANGED]** | 19 states by the IAPP 2025 chart. 2025–26 effective dates: DE, IA, NE, NH (Jan 1, 2025); NJ (Jan 15, 2025); TN (Jul 1, 2025); MN (Jul 31, 2025); MD (Oct 1, 2025); IN, KY, RI (Jan 1, 2026). Vermont reportedly Jan 1, 2028 (unverified). Most require opt-in for sensitive (incl. health) data | [IAPP chart](https://iapp.org/media/pdf/resource_center/State_Comp_Privacy_Law_Chart.pdf) |
| CCPA thresholds and service providers | Applies over $25M revenue (CPI-adjusted), 100,000+ consumers, or 50%+ revenue from selling / sharing. Service providers process only under a written contract: no combining data across sources; help with deletion. Fines $2,500 / $7,500 (CPI-adjusted). B2B exemption expired Jan 1, 2023 | [CCPA statute](https://cppa.ca.gov/regulations/pdf/ccpa_statute.pdf); [Katten](https://katten.com/california-consumer-privacy-acts-employee-and-b2b-exemptions-to-expire-on-january-1-2023) |
| Washington MHMDA | Consumer health data beyond HIPAA, incl. inferred data. Covers out-of-state processors. Homepage policy link; authorization for sale (records kept 6 years); deletion includes backups; private right of action. Effective Mar 31, 2024 (small businesses June 30, 2024) | [WA AG](https://www.atg.wa.gov/protecting-washingtonians-personal-health-data-and-privacy) |
| Loyalty programs | CCPA "financial incentive" notice. Colorado bona fide loyalty rules: separate consent for selling or targeted-ad use of loyalty data | [BakerHostetler](https://www.bakerlaw.com/insights/privacy-vs-perks-comparing-the-ccpas-notice-of-financial-incentive-and-the-colorado-privacy-acts-bona-fide-loyalty-program-rules) |
| COPPA | Sites / services for under-13s. Amended rule published April 22, 2025; FTC age-verification statement Feb 25, 2026 | [FTC COPPA](https://www.ftc.gov/legal-library/browse/rules/childrens-online-privacy-protection-rule-coppa) |
| GLBA (insurance, mortgage) | Safeguards Rule (written program, qualified individual, encryption, MFA, vendor oversight). FTC breach notice within 30 days for 500+ consumers (since May 2024) | [FTC GLBA](https://www.ftc.gov/business-guidance/privacy-security/gramm-leach-bliley-act) |

Checklist:

- [ ] **Contract stack:**
  1. Master terms + **DPA** (CCPA service-provider and state processor terms) with every tenant.
  2. **BAA** with each healthcare covered entity.
  3. Sub-processor DPAs / BAAs.
  4. Published sub-processor list.
- [ ] **Retention:**
  - Consent and opt-out ledgers 5+ years.
  - HIPAA policy and audit records 6 years.
  - Recordings and transcripts tenant-configurable, with short healthcare defaults.
  - Offboarding purge across Supabase, vendor recordings and LLM orgs.
- [ ] Data-subject request tooling (access, delete, correct, opt-out) that cascades to vendors and backups.
- [ ] MHMDA mode for health-adjacent tenants (med spa, health coaches). The geofencing restriction needs verification.
- [ ] Industry data rules:
  - Vet records release authorization.
  - Minors: guardian as account holder.
  - Fair-housing-safe fields: never store protected characteristics.

## 8. PCI DSS and payments

| Rule | Detail | Source |
|---|---|---|
| Scope | PCI DSS applies to anyone who stores, processes or transmits card data. Raw card handling can mean 300+ controls (SAQ D). Brand, last 4 and expiry from Stripe are out of scope | [Stripe security guide](https://docs.stripe.com/security/guide) |
| SAQ A | Stripe Checkout / Elements (card inputs in a Stripe-hosted iframe) qualify for SAQ A | [Stripe PCI guide](https://stripe.com/guides/pci-compliance) |
| Phone payments | Twilio `<Pay>` captures card data by DTMF and redacts digits from logs, then sends it to Stripe via a Pay Connector. Recording pause during capture is not documented | [Twilio Pay](https://www.twilio.com/docs/voice/twiml/pay) |
| Voice AI | Bots that hear card numbers bring telephony, STT, LLM, transcripts and recordings into PCI scope. v4.0.1 future-dated requirements mandatory since March 31, 2025 (vendor sources) | [Hostie](https://hostie.ai/resources/ai-phone-agent-pci-compliance-2025-checklist-card-payments-voice); [Revmo](https://revmo.ai/blog/pci-compliance-voice-ai) |

Checklist:

- [ ] **AI agents never collect card numbers.** They refuse: "For your security I'll text you a secure payment link." Send a Stripe Checkout or Payment Link (SAQ A), or hand off to Twilio `<Pay>` for voice.
- [ ] Server-side PAN detection (regex + Luhn) on transcripts and chat input that redacts and alerts.
- [ ] Stripe Connect with each tenant as a connected account; store only Stripe IDs.
- [ ] Healthcare: generic invoice descriptions ("Services 10/7").

## 9. Other cross-industry rules

| Rule | Detail | Applies to | Source |
|---|---|---|---|
| FTC Consumer Reviews and Testimonials Rule (16 CFR 465) | Effective **Oct 21, 2024** (one summary said Oct 13, a conflict; the 60-day reading supports Oct 21). Bans fake or AI-generated reviews, buying reviews, sentiment-conditioned incentives, undisclosed insider reviews, company-controlled "independent" sites, suppression, fake social indicators. Up to $53,088 per violation (inflation-adjusted; [16 CFR 1.98(d)](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-16?part=1&section=1.98)). Whether it covers "review gating" was not confirmed; Google's policy was not checked | All packs: send review requests to everyone, never gate | [FTC](https://www.ftc.gov/news-events/news/press-releases/2024/08/federal-trade-commission-announces-final-rule-banning-fake-reviews-testimonials) |
| FTC Endorsement Guides (2023) | Before / after visuals must show typical results or disclose; material connections disclosed | Med spa, salon, coaches | [DJ Holt Law](https://djholtlaw.com/medspa-compliance-2025-your-essential-guide-to-avoiding-costly-penalties/) |
| Negative option / auto-renewal | The FTC click-to-cancel rule was **vacated July 8, 2025** (8th Cir.). ANPRM March 2026; ROSCA still applies. ~30 state auto-renewal laws; NY health-club law; NYC rule (Oct 1, 2026) | Memberships, maintenance plans, cleaning subscriptions, coaching programs | [Latham](https://www.lw.com/en/insights/eighth-circuit-vacates-ftc-click-to-cancel-rule); [Gymdesk](https://gymdesk.com/blog/click-to-cancel-gym-compliance) |
| Reg Z trigger terms | Stating a payment, term, down payment or finance charge requires APR and repayment disclosures. Mortgage ads have extra bans (§1026.24(i)) | Any pack advertising financing (HVAC, roofing, solar, dental, mortgage) | [12 CFR 1026.24](https://www.law.cornell.edu/cfr/text/12/1026.24); [Wipfli](https://www.wipfli.com/insights/articles/fi-understand-triggering-terms-to-keep-your-advertising-in-compliance) |
| FTC Cooling-Off Rule | Home / workplace sales $25+: cancel until midnight of the 3rd business day, with notice + 2 forms; emergency repairs exempt, upsells covered | Home services, solar, roofing | [FTC](https://consumer.ftc.gov/articles/buyers-remorse-ftcs-cooling-rule-may-help) |
| FTC earnings claims | Jan 2025 proposal to cover business coaching (status uncertain). Air AI proposed stipulated order Mar 2026 (in force once the court signs it) | Coaches, AI agencies | [FTC Air AI](https://www.ftc.gov/news-events/news/press-releases/2026/03/air-ai-its-owners-will-be-banned-marketing-business-opportunities-settle-ftc-charges-company-misled) |

## 10. Pack → rule map (which flags each pack switches on)

| Pack | HIPAA cell | Healthcare TCPA exemption | Alcohol / CBD SMS | Auto-renew / cancel kit | Reg Z financing | Special |
|---|---|---|---|---|---|---|
| Dental, chiro / PT | Yes | Yes (within limits) | — | Wellness plans | Financing links | PI solicitation hold (chiro) |
| Med spa | Yes (medical toggle) | If covered entity | — | Memberships | Financing | Photo consent; TX IV law |
| Vet | No (state records law) | No (inference) | — | Wellness plans | — | Records release authorization |
| Salon / barber | No | No | — | Memberships | — | Booth-renter consent per sender (inference) |
| Gym, boutique, MA | No | No | — | **Yes (core)** | — | COPPA / minors (MA) |
| HVAC, plumbing, cleaning | No | No | — | Plans / subscriptions | Yes | License display (CA) |
| Roofing | No | No | — | — | Yes | Deductible-rebate ban; cooling-off |
| Solar | No | No | — | — | Yes | State solar sales laws; no 25D claims |
| Auto repair | No | No | — | Clubs | — | CA written authorization |
| Law | No (confidential intake) | No | — | — | — | No legal advice; Rule 7.3 |
| Real estate | No | No | — | — | — | Fair Housing; RESPA; buyer agreement |
| Insurance, mortgage | No (GLBA) | No | — | — | Mortgage: yes | Licensed producer / NMLS IDs |
| Restaurant, retail | No | No | **Yes** | Clubs | — | PCI pay-links; loyalty notices |
| Coach, consultant, agency | No (MHMDA for health coaches) | No | — | Programs / retainers | — | Earnings-claim linter; CAN-SPAM third-party |

## Gaps to verify before launch

- Supabase HIPAA add-on price and minimum plan; Twilio Edition prices; ElevenLabs / Deepgram Enterprise prices; the OpenAI HIPAA endpoints list (incl. Realtime / voice).
- Carrier prohibited-content rules (primary source).
- 10DLC vetting timelines.
- Utah AI law and California AB 2905.
- Whether AWS SES is HIPAA-eligible.
- CCPA 2025–26 CPI-adjusted thresholds.
- Whether other circuits followed *Bradford*.
- FCC AI-call NPRM outcome.
- PCI SSC telephone-payments guidance.
- Whether voice AI vendors offer PCI modes.


## Corrections (2026-10-07 fact-check)

- §2 throughput: unregistered traffic "filtered and surcharged" → blocked (Twilio error 30034).
- §2 fees: GHL A2P pass-through "$22.50 (sole prop / low volume) or $64 (standard)" → $22.50 (sole prop / low-volume standard) or $64 (high-volume standard); marked secondary source.
- §3 and send-time guard: "max 3 per 24h in FL / OK / MD / NJ" → FL / OK / MD (no NJ cap found).
- §3 send-time guard: default window 8am–8pm stated as the rule → our policy [assumption]; federal is 8am–9pm, FL and MD 8am–8pm.
- §9 FTC review rule penalty: ~$52,000 → $53,088 per violation (16 CFR 1.98(d)).
- §9 Air AI: "settlement Mar 2026" → proposed stipulated order, in force once the court signs it.
