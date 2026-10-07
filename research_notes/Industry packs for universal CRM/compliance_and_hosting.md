# Compliance and Hosting Requirements for a US Multi-Tenant CRM + AI Platform (as of October 2026)

Scope: US federal and state law only. Labels: **[CHANGED 2024-26]** means a rule that changed in 2024-2026; **[PENDING]** means unresolved as of October 7, 2026. Research note: the session's web-search budget ran out partway through, so several items rely on secondary sources (flagged "secondary") or are listed under Gaps. Where a WebFetch summary disagreed with the underlying document, I checked the document text and cite the document.

---

## 1. HIPAA: which vendors sign a BAA, on which plan, at what price, with what limits

### Takeaway
Every core vendor except Stripe (exempt for plain payments), SendGrid, Postmark and Resend will sign a BAA, but almost none do it on the base plan. The real cost of the healthcare tier comes from paid add-ons (Supabase about $350/mo on Team, Vercel $350/mo, Vapi $2,000/mo) and Enterprise-only gates (Twilio Security/Enterprise Edition, ElevenLabs, Deepgram). HIPAA mode also switches features off (Anthropic blocks Files/Batch/MCP connector, ElevenLabs Zero Retention Mode cuts analytics, Vapi restricts providers). Transactional email is the biggest gap: none of the three email providers named signs a BAA.

### Cited Findings

**Supabase (Postgres, Auth, Storage)**
- Organizations "must have a signed BAA with Supabase and have the [HIPAA] add-on enabled when dealing with PHI"; HIPAA projects must run in *High Compliance* mode, which requires Point-in-Time Recovery ("requires at least a small compute add-on"), SSL enforcement, Network Restrictions, and Postgres connection logging kept on; the Security Advisor runs continuous compliance checks and raises alerts. You start BAA negotiation through Supabase's HIPAA form. — [Supabase HIPAA projects](https://supabase.com/docs/guides/platform/hipaa-projects)
- Plan prices: Free $0, Pro $25/mo, Team $599/mo, Enterprise custom. The pricing page lists HIPAA as "Available as paid add-on" but gives no add-on price. — [Supabase pricing](https://supabase.com/pricing)
- Secondary: the HIPAA add-on is $350/mo and needs the Team plan, about $949/mo before compute; "Free and Pro plans do not support HIPAA." — [JetAdmin 2026 guide](https://www.jetadmin.io/blog/supabase-pricing-2026-guide-to-plans-limits-and-real-world-costs/); [gautamkhorana.com](https://gautamkhorana.com/blog/hipaa-compliant-supabase-vercel-2026/). **Conflict:** the official pricing page summary shows the add-on on Pro and Team, but secondary sources say Team is the minimum. Confirm with Supabase sales.

**Vercel (Next.js hosting)** **[CHANGED 2024-26]**
- On September 9, 2025, Vercel started offering BAAs to Pro teams as a self-serve paid add-on with no Enterprise contract needed. Vercel calls itself a business associate, not a "conduit". Changes to the standard BAA require Enterprise. — [Vercel changelog](https://vercel.com/changelog/hipaa-baas-are-now-available-to-pro-teams)
- Pro is a $20/mo platform fee plus $20/seat. The "HIPAA BAA: Healthcare compliance agreements for $350/month" add-on sits alongside SAML SSO ($300/mo) and Static IPs ($100/mo per project). Page updated 2026-09-15. — [Vercel Pro plan docs](https://vercel.com/docs/plans/pro-plan)
- Secure Compute (isolated networks, dedicated IPs, VPC peering) is Enterprise-only and not part of the Pro HIPAA add-on (secondary search summary of Vercel's HIPAA guide). — [Vercel HIPAA guide](https://docs.vercel.com/guides/hipaa-compliance-guide-vercel)

**AWS**
- You accept the BAA in AWS Artifact in the console. You may use any service in a HIPAA-designated account but may only process PHI in HIPAA-eligible services. The page lists no cost for the BAA. — [AWS HIPAA](https://aws.amazon.com/compliance/hipaa-compliance/)

**Google Cloud**
- You review and accept the BAA through Google Cloud's privacy-compliance records. HIPAA customers pay "the same services at the same pricing" as everyone else. The BAA covers 200+ products, including Vertex AI and Cloud Run. Customers must keep PHI out of metadata, logs and resource labels, and must disable unsupported services. — [Google Cloud HIPAA](https://docs.cloud.google.com/docs/security/compliance/hipaa)

**Twilio (SMS and Voice)**
- "Customers wishing to sign a BAA with Twilio must have our Security Edition or Enterprise Edition." There is no self-serve BAA; you go through sales. — [Twilio HIPAA](https://www.twilio.com/en-us/hipaa)
- The Editions page lists "HIPAA Accounts" under Enterprise Edition. Security Edition covers SSO, message redaction and encrypted recordings. No prices are published. **Conflict:** the HIPAA page allows a BAA on Security *or* Enterprise Edition. — [Twilio Editions](https://www.twilio.com/en-us/editions)
- HIPAA-eligible products include Programmable Voice, Elastic SIP Trunking and Programmable SMS. — [Twilio changelog](https://www.twilio.com/en-us/changelog/programmable-voice--sip--and-sms-are-now-hipaa-eligible). Also Conversations, Programmable Chat and Sync — [changelog](https://www.twilio.com/en-us/changelog/twilio-conversations--programmable-chat--and-sync-are-now-hipaa-). Also Link Shortening for Programmable Messaging, from April 19, 2024 — [changelog](https://www.twilio.com/en-us/changelog/effective-april-19--2024-link-shortening-for-programmable-messag)
- **SendGrid:** "not a HIPAA Eligible Service… Twilio is not able to sign Business Associate Agreements for SendGrid, therefore, customers should not use SendGrid for any purpose or in any manner involving Protected Health Information." — [Twilio SendGrid docs](https://www.twilio.com/docs/sendgrid/ui/account-and-settings/hipaa-compliant)

**Anthropic (Claude API)** **[CHANGED 2024-26]**
- There are two arrangements, ZDR and "HIPAA readiness". Eligible organizations can "review and execute the BAA and enable HIPAA readiness directly from the Claude Console" (Settings > Data retention); anyone needing a custom BAA goes through sales. No price is listed. — [Claude API and data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention)
- HIPAA readiness "is enforced at the organization level. If you need both HIPAA-ready and general-purpose API access, use separate organizations." Once enabled it "is permanent and cannot be disabled." Requests that include non-eligible features return HTTP 400. — same source
- **Not HIPAA-eligible:** Batch API, Files API (PDFs are only covered when sent inline in Messages), code execution, programmatic tool calling, MCP connector, Agent Skills, Claude Managed Agents, web fetch, context editing/compaction, tool search, advisor tool, cache diagnostics. Browser use is not blocked but is outside coverage. **Eligible:** Messages API, prompt caching, structured outputs, tool use (bash/text editor/memory/computer use), web search (except dynamic filtering), citations, token counting, data residency. — same source
- "Do not include PHI in JSON schema definitions" for structured outputs or strict tools, because compiled schemas are cached separately. — same source
- HIPAA readiness does not cover the Console UI, Claude Code, Claude Platform on AWS or Microsoft Foundry. On Bedrock and Vertex the cloud provider is the processor. Flagged content may be kept for up to 2 years even under ZDR/HIPAA arrangements. — same source

**OpenAI API**
- The HIPAA Implementation and Configuration Guide (posted July 9, 2026) says: API use under the BAA "requires Customer's account being provisioned for a Modified Retention feature", which must be activated per Org ID and Project. PHI may only be sent to "HIPAA Endpoints" listed in an OpenAI help article. Customers may not create end-user accounts for patients, may not put PHI in support tickets, and must use SSO for access management. OpenAI explicitly allows one customer to manage PHI of multiple covered entities but makes the customer responsible for permissions and deletion. — [OpenAI BAA/HIPAA guide PDF](https://cdn.openai.com/osa/baa-hipaa-guide.pdf)
- ChatGPT Free/Plus/Pro and ChatGPT Business are not eligible services. — same source
- Secondary: you request a BAA via baa@openai.com, with a reply in 1-2 business days. — [Arkenea](https://arkenea.com/blog/is-openai-hipaa-compliant-2025-guide/)
- Note: an automated summary of the guide claimed Assistants, Realtime and image endpoints are excluded. **The guide text does not say this.** The endpoint list lives at help.openai.com/en/articles/20001069, which was unreachable (403).

**Vapi**
- Plans: pay-as-you-go $0.05/min hosting; Core $29/mo; Pro $999/mo minimum; Premier custom. The **HIPAA Compliance add-on is $2,000/month** and includes a "Standard Data Processing Agreement and Business Associate Agreement". — [Vapi pricing](https://vapi.ai/pricing)
- HIPAA mode is an org-wide setting. Recordings, transcripts and logs "are still stored, in Vapi's private HIPAA-compliant storage". Assistants must switch to HIPAA-compliant LLM, voice and transcriber providers. It is available "with Usage only or any Success Package." — [Vapi HIPAA docs](https://docs.vapi.ai/security-and-privacy/hipaa)
- Secondary: compliance add-ons are billed per subscription, not per organization, so one $2,000 fee covers multiple orgs under one master account. A separate ZDR add-on is about $1,000/mo; this does not appear on the pricing page. — [getmacha](https://www.getmacha.com/blog/vapi-ai-pricing-explained)

**Retell AI**
- The BAA is self-serve from the dashboard on every account, including pay-as-you-go, with no HIPAA tier fee. It is usually countersigned within a business day. PII redaction is an add-on of about $0.01/min. Required setup: signed BAA, PII redaction, recording retention configured, no PHI in prompts, and BAAs with downstream tools. Post dated August 11, 2026. — [Retell blog](https://www.retellai.com/blog/hipaa-compliant-voice-ai-without-enterprise-contract); see also [Retell BAA post, July 2026](https://www.retellai.com/blog/do-retell-ais-voice-agents-have-hipaa-compliance-and-baas)

**ElevenLabs (Agents)**
- "Execution of a BAA… is only available for Enterprise tier subscriptions." PHI is allowed only with **Zero Retention Mode** on, which means no storage of transcripts, audio, tool calls, analytics or logs. Analytics are limited to non-sensitive metadata. Only LLMs from providers with which ElevenLabs has a BAA can be selected (Gemini, Claude, OpenAI on Enterprise BAAs, plus ElevenLabs-hosted models), or a custom LLM where you hold the BAA yourself. — [ElevenLabs HIPAA](https://elevenlabs.io/docs/eleven-agents/legal/hipaa)

**Deepgram**
- "To secure a BAA… please contact us." BAAs go to customers that are covered entities providing ePHI. — [Deepgram data privacy](https://developers.deepgram.com/docs/data-privacy-compliance). Secondary: BAA is on Enterprise/sales agreements only. — [AccountableHQ](https://www.accountablehq.com/post/is-deepgram-hipaa-compliant-baas-phi-and-security-explained)

**Email providers**
- Postmark: "We also cannot sign any Business Associate Agreements around HIPAA." — [Postmark support](https://postmarkapp.com/support/article/1041-is-postmark-hipaa-compliant)
- SendGrid: no BAA (see Twilio above).
- Resend: does not sign BAAs. Source is a competitor, Paubox, so treat as secondary. Paubox markets a HIPAA email API with a BAA for every customer. — [Paubox migrate-from-Resend](https://docs.paubox.com/email-api/migrate-from-resend); [Paubox Email API](https://www.paubox.com/products/email-api)

**Stripe**
- Stripe does not sign a BAA for payments. Healthcare organizations rely on the HIPAA §1179 payment-processing exemption and must keep PHI out of Stripe (metadata, invoices, receipts, descriptions). If PHI reaches Stripe, the exemption does not cover it. Secondary. — [HIPAA Journal](https://www.hipaajournal.com/is-stripe-hipaa-compliant/)

### Inferences
- **Vendor matrix for healthcare tenants (as of October 2026):**

| Vendor | BAA? | Minimum plan / price for BAA | Key HIPAA-mode limits |
|---|---|---|---|
| Supabase | Yes | Team $599 + HIPAA add-on (~$350, secondary) + PITR compute | High Compliance config: PITR, SSL, network restrictions, connection logs |
| Vercel | Yes (since Sep 2025) | Pro $20 + $350/mo add-on | Standard BAA only; Secure Compute is Enterprise |
| AWS / GCP | Yes | Free to accept | PHI only in eligible services (AWS); no PHI in labels/logs (GCP) |
| Twilio SMS/Voice | Yes | Security or Enterprise Edition (price via sales) | SendGrid excluded |
| Anthropic API | Yes | Self-serve in Console; no price listed | Org-level, permanent; Files/Batch/MCP connector/code exec blocked |
| OpenAI API | Yes | By request; Modified Retention per Org/Project | HIPAA Endpoints only; SSO is customer's job |
| Vapi | Yes | $2,000/mo add-on | Org-wide; compliant providers only |
| Retell AI | Yes | Pay-as-you-go, self-serve | PII redaction ~$0.01/min recommended |
| ElevenLabs | Yes | Enterprise only | Zero Retention Mode required; limited analytics |
| Deepgram | Yes | Enterprise / sales | Not detailed |
| SendGrid / Postmark / Resend | **No** | n/a | No PHI ever |
| Stripe | **No** (exempt) | n/a | No PHI in any Stripe field |

- The cheapest viable healthcare voice stack is Retell (no HIPAA fee) on a BAA-covered LLM, compared with Vapi's flat $2,000/mo. Vapi's fee becomes reasonable only once many healthcare tenants are aggregated under one subscription.
- Because Anthropic's HIPAA mode is permanent and org-wide, and Vapi's is org-wide, the platform should keep **separate vendor organizations/accounts for healthcare tenants**, so non-healthcare tenants keep features like the Batch and Files APIs.

### Gaps
- No primary-source price for the Supabase HIPAA add-on, and which plan is the minimum is in conflict.
- Twilio Security/Enterprise Edition prices are not published.
- The OpenAI HIPAA Endpoints list (help.openai.com/en/articles/20001069) could not be fetched, so Realtime/voice eligibility is unverified.
- Exact Deepgram and ElevenLabs Enterprise prices are not public.
- Resend's BAA status comes only from a competitor's page.
- Whether AWS SES (a possible BAA-covered email option) is on AWS's HIPAA-eligible list was not verified.
- Anthropic BAA pricing: none stated, so presumably no surcharge, but unconfirmed.

---

## 2. HIPAA technical safeguards for a multi-tenant platform, and shared vs separate infrastructure

### Takeaway
The agency is a business associate of every healthcare tenant that is a covered entity. It needs a BAA with each one and subcontractor BAAs with every vendor that touches PHI. It must also meet the Security Rule's required safeguards: risk analysis, unique user IDs, audit controls, integrity, authentication, and breach reporting to the covered entity within 60 days. Encryption and MFA are technically "addressable" today, but a 2025 rulemaking would make them mandatory **[PENDING]**. HIPAA does not require physical separation. Even so, the vendor HIPAA modes above are org-wide and restrict features, which makes a separate "healthcare cell" the practical design.

### Cited Findings
- Security Rule implementation specifications are "required" or "addressable". For addressable ones, the entity must implement them if reasonable or document an equivalent alternative. — [45 CFR Part 164 Subpart C (eCFR)](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-45?part=164&subpart=C)
- A risk analysis is required (§164.308(a)(1)). Business associates must get written assurances from subcontractors (§164.308(b)). Technical safeguards (§164.312): unique user identification and emergency access (required); automatic logoff and encryption/decryption (addressable); audit controls to "record and examine activity" (required); integrity (required); person/entity authentication (required); transmission security, with encryption addressable. BA contracts must require reporting of security incidents and breaches (§164.314). Documentation must be kept "for 6 years" (§164.316(b)). — same source
- Breach notification: individuals must be notified "without unreasonable delay and in no case later than 60 calendar days after discovery". Media must be notified if more than 500 residents of a state are affected. HHS is notified at the same time as individuals if 500 or more are affected, or annually within 60 days after year-end if fewer than 500. **A business associate must notify the covered entity within 60 days** of discovery with the identities of affected individuals. A four-factor risk assessment can rebut the breach presumption. PHI that is "rendered unusable, unreadable, or indecipherable" (encrypted) is not "unsecured". — [45 CFR Part 164 Subpart D (eCFR)](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-45?part=164&subpart=D)
- **[PENDING]** HHS published a Security Rule NPRM on January 6, 2025 (comments closed March 7, 2025, more than 4,700 comments). It would remove "addressable" and require encryption at rest and in transit, MFA, network segmentation, a 72-hour restore standard, annual penetration tests, vulnerability scans every six months, and annual written BA verification. As of July 2026 there is no final rule, and OMB's agenda targets July 2027 (secondary). — [compliancehub.wiki](https://compliancehub.wiki/blog/hipaa-security-rule-final-rule-may-2026-mfa-encryption-uncertainty); [Medcurity](https://medcurity.com/hipaa-security-rule-2026-update/)
- Vendor HIPAA modes are scoped to the org or account:
  - Anthropic HIPAA readiness is "enforced at the organization level… use separate organizations." — [Anthropic docs](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention)
  - Vapi HIPAA is an org-wide setting. — [Vapi docs](https://docs.vapi.ai/security-and-privacy/hipaa)
  - OpenAI Modified Retention must be activated per Org ID and Project. — [OpenAI guide](https://cdn.openai.com/osa/baa-hipaa-guide.pdf)
  - Supabase requires High Compliance mode per project. — [Supabase](https://supabase.com/docs/guides/platform/hipaa-projects)
- The OpenAI guide permits "multiple Covered Entity data" in one customer account, provided the customer holds the permissions and deletes a covered entity's PHI when permission ends. — [OpenAI guide](https://cdn.openai.com/osa/baa-hipaa-guide.pdf)
- Google Cloud warns against putting PHI in metadata, logs or labels. Anthropic warns against PHI in JSON schemas. Both show that PHI in "non-content" fields is a common failure. — [GCP](https://docs.cloud.google.com/docs/security/compliance/hipaa); [Anthropic](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention)
- Washington's My Health My Data Act covers *non-HIPAA* consumer health data, including inferred data. It applies to processors (even out of state). It requires a homepage link to a consumer-health-data privacy policy and valid authorization for any sale, with copies kept 6 years. Violations are Consumer Protection Act violations, with a private right of action. Effective March 31, 2024 (June 30, 2024 for small businesses). HIPAA PHI is exempt. — [WA AG](https://www.atg.wa.gov/protecting-washingtonians-personal-health-data-and-privacy)

### Inferences
- **Same database or separate infrastructure?** Running healthcare tenants in the shared multi-tenant database with RLS is legally possible, because HIPAA sets safeguards, not a physical-separation rule. But then the *entire* shared stack must be HIPAA-configured and BAA-covered: Supabase Team plus the HIPAA add-on in High Compliance mode, Vercel's HIPAA add-on, and HIPAA-mode org settings at every AI vendor. That puts HIPAA cost and feature limits on non-healthcare tenants too.
- **Recommended model: a "healthcare cell".** Same codebase, but a separate Supabase project/org with the HIPAA add-on, a separate Vercel team (or the add-on on the main team), a separate Anthropic org with HIPAA readiness, separate OpenAI Org/Project with Modified Retention, a Twilio HIPAA account or subaccount, and a HIPAA voice vendor org.
  - Rough fixed vendor floor: about $949 (Supabase, secondary) + $370 (Vercel Pro + HIPAA) + $0-2,000 (Retell vs Vapi) + Twilio edition (undisclosed) per month.
  - Non-healthcare tenants then stay on the cheaper, full-featured stack.
- **Minimum necessary in practice:**
  - Tag healthcare tenants and block PHI from flowing to non-BAA services: email (SendGrid/Postmark/Resend), analytics, error tracking, and Stripe metadata.
  - Keep PHI out of SMS bodies where possible ("You have an appointment tomorrow, reply C to confirm" instead of procedure details).
  - Strip PHI from LLM prompts and logs where the feature allows.
- Med spas and some cash-only practices may not be HIPAA covered entities. They can still fall under Washington MHMDA or state privacy laws' "sensitive data" rules, so the healthcare cell's safeguards should apply to them by default.

### Gaps
- The HHS cloud-computing guidance and minimum-necessary pages (hhs.gov) returned 403, so there are no direct quotes on CSPs as business associates or on §164.502(b).
- No authoritative source was found on whether HIPAA demands logical vs physical tenant isolation (I believe it does not, but did not confirm with an HHS quote).
- Nevada's consumer health data law (SB 370) and Connecticut's health-data provisions were not researched.
- The covered-entity status of med spas (definition at 45 CFR 160.103) was not fetched.

---

## 3. SMS: A2P 10DLC registration (ISV model), fees, sole proprietors, toll-free verification, carrier content rules, throughput

### Takeaway
As an ISV, the agency registers its own Primary Customer Profile and a **Secondary Customer Profile plus Brand per client business, using the client's own legal details**, then one or more Campaigns per Brand. Standard brands need an EIN and a functional website. Sole Proprietor brands (no EIN) are capped at one campaign, one number, and about 1,000 T-Mobile segments a day. Fees are small (about $4.50-$46 per brand plus $15 per campaign and $1.50-$10/mo; carrier pass-through roughly $0.0035-$0.005 per SMS). Most of the real work is consent capture: CTIA expects documented, per-sender, per-campaign opt-in records and universal STOP handling. Toll-free verification is the alternative: it now requires a business registration number and Twilio reviews in about 3 business days.

### Cited Findings
- ISVs must "Create a Primary Customer Profile for your ISV and Secondary Customer Profiles for your customers". When registering a customer brand, "Use that customer's details rather than your own ISV's details". A Brand belongs to a single Customer Profile, and a Campaign is one use case belonging to one Brand. — [Twilio ISV onboarding](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/onboarding-isv)
- **Brand data for Standard/Low-Volume brands:**
  - Exact legal name "as registered with the EIN", business type, industry, tax ID (EIN), a functional website related to the name, social URLs, stock ticker if public.
  - Authorized representative: name, exact title, level, E.164 phone, and a business email used for "authentication and brand personnel attestation via 2FA".
  - Address.
- **Campaign data:**
  - Description of 40-4,096 characters.
  - Message flow / opt-in description of 40-2,049 characters.
  - 2-5 sample messages.
  - Use case, embedded-link and embedded-phone flags.
  - Opt-in, opt-out and help keywords and messages.
  — [Twilio collect business info](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/collect-business-info)
- **Sole Proprietor:** only for US/Canada senders "who do not have a business Tax ID". The applicant must answer an SMS OTP within 24 hours. One 10DLC number per campaign and one campaign per brand. A mobile number can be reused for at most 3 sole-prop brands, and an email/address at most 10 times across all brands. ISVs use a separate sole-prop flow. — [Twilio Sole Proprietor overview](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/direct-sole-proprietor-registration-overview)
- **Throughput and daily caps:**
  - Sole Prop: 1 campaign, "1,000 SMS segments and MMS per day to T-Mobile (approximately 3,000 across US carriers)".
  - Low-Volume Standard: up to 5 campaigns and 2,000/day to T-Mobile (about 6,000 total).
  - Standard: 2,000 to unlimited per day to T-Mobile, depending on Trust Score.
  - Unregistered traffic gets extra carrier fees and filtering.
  — [Twilio A2P 10DLC overview](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc)
- **Fees (secondary; Twilio's fee article could not be fetched):**
  - TCR raised fees on August 1, 2025: brand registration $4.00 to $4.50, standard vetting $40.00 to $41.50 **[CHANGED 2024-26]**. — [usagepricing.com](https://www.usagepricing.com/blueprint/activity/twilio-2025-08-01-price-change) (search snippet)
  - Brand $4.50 one-time for Sole Prop/Low-Volume; $46-48 for Standard with secondary vetting.
  - $15 per-campaign vetting fee; $1.50-$10/mo per campaign by use case.
  - T-Mobile reportedly raised pass-through fees in January 2026 **[CHANGED 2024-26]**. — search snippets from [Bandwidth](https://www.bandwidth.com/blog/how-to-register-with-10dlc-to-avoid-unnecessary-costs-in-2022/) and [dev.to](https://dev.to/alfredo_romero_fc4afdcb68/a2p-10dlc-survival-guide-for-voice-agencies-2026-carrier-filtering-is-now-real-time-29mp)
  - GoHighLevel's pass-through schedule (September 2026): brand plus first campaign $22.50 (Sole Prop/Low-Volume) or $64 (High-Volume Standard); extra campaigns $15; monthly campaign fees of $2 (Sole Prop), $10 (Standard), $1.50 (Low-Volume Mixed), $3 (charity), $5 (emergency); brand appeal $10. — [GHL Scale Up](https://www.ghlscaleup.com/blog/a2p-10dlc-fees-explained)
- **Carrier pass-through per outbound long-code SMS:** AT&T $0.0035, T-Mobile $0.0045, Verizon $0.005, US Cellular $0.005. MMS: AT&T $0.009, T-Mobile $0.01. — [Twilio US SMS pricing](https://www.twilio.com/en-us/sms/pricing/us)
- **Toll-free verification (TFV):**
  - Required fields: business name, website, address, contact, notification email, use-case categories and summary, production message sample, opt-in type, **opt-in image URLs**, monthly volume, privacy policy and T&C URLs.
  - Business registration number plus authority (EIN etc.) and business type are now mandatory for all except sole proprietors.
  - "Twilio reviews TFV requests within three business days".
  - **Unverified toll-free numbers cannot send SMS.**
  - ISVs should link Trust Hub customer profiles to per-customer subaccounts or use the Compliance Embeddable.
  - Page modified September 18, 2026.
  — [Twilio TFV API onboarding](https://www.twilio.com/docs/messaging/compliance/toll-free/api-onboarding)
- **Twilio Messaging Policy:**
  - Prior express consent is required, and consent must be specific to each sender and topic. Blanket or third-party consents are unacceptable.
  - The initial message must include "Reply STOP to unsubscribe" or equivalent, and opt-out must take a single step.
  - Only one confirmation may be sent after an opt-out.
  - The sender must be identified in every message except follow-ups within an ongoing conversation.
  - Prohibited: misspelling to evade filters, "snowshoeing" (spreading identical messages across numbers), and phishing simulations.
  — [Twilio Messaging Policy](https://www.twilio.com/en-us/legal/messaging-policy)
- **CTIA Messaging Principles (May 2023):**
  - Three consent tiers: conversational (implied), informational such as appointment reminders (express consent, which can be verbal, on a form or by text), and promotional (express *written* consent; adding a coupon can make an informational text promotional).
  - The call-to-action must disclose: program description, sending number, sender identity, fees ("Msg & data rates"), and terms (opt-out, customer care, privacy policy).
  - Recurring programs need an opt-in confirmation message that includes frequency.
  - Consent "should not be transferable or assignable" and applies only to the campaign and sender for which it was obtained.
  - Opt-out must accept STOP and natural-language variants (end, unsubscribe, cancel, quit), followed by one confirmation.
  - Do not use rented, sold or shared opt-in lists.
  - Keep consent records: timestamp, medium, the language and capture of the experience, campaign, IP, phone number, and the consenter's identity.
  - Use dedicated (not shared/public) URL shorteners.
  - Content must not fail "age-gating requirements".
  — [CTIA Messaging Principles PDF](https://api.ctia.org/wp-content/uploads/2023/05/230523-CTIA-Messaging-Principles-and-Best-Practices-FINAL.pdf)

### Inferences
- Onboarding every tenant needs a **10DLC/TFV intake wizard** that collects the client's EIN-exact legal name, website (with SMS terms and privacy policy pages that the platform can host), authorized representative, and screenshots or URLs of their opt-in forms. The platform's hosted lead forms should produce compliant opt-in language by default.
- Because consent is "not transferable" and must be per-sender, the consent ledger must be **keyed per tenant (brand) and per campaign/purpose**, never shared across tenants.
- Healthcare tenants: register the appointment-reminder and customer-care campaigns separately from marketing campaigns. Informational and promotional consent differ under CTIA and under TCPA (see section 4).
- Solo practitioners without an EIN (some chiropractors and PTs) are stuck at Sole Proprietor caps (one number, about 1,000 T-Mobile segments a day). That is enough for reminders but not for blasts.

### Gaps
- **Restricted and prohibited content list:** Twilio's forbidden-categories help article and the carrier codes of conduct could not be fetched. The list is commonly reported as SHAFT (sex, hate, alcohol, firearms, tobacco) age-gated or banned on 10DLC, cannabis/CBD banned even where state-legal, and high-risk financial services (payday, third-party lending, debt relief) restricted. **Not verified from primary sources here; confirm before building industry packs for bars, dispensaries or lenders.**
- 10DLC vetting timelines (brand vetting and campaign review in days) were not found in primary sources.
- Exact 2026 T-Mobile and Verizon fee changes are not verified.
- Toll-free daily and monthly volume tiers and toll-free carrier fees were not captured.

---

## 4. TCPA: federal status (one-to-one consent, AI voices, revocation, quiet hours, written consent) and state mini-TCPAs

### Takeaway
As of October 2026:
- The one-to-one consent rule is dead (vacated January 24, 2025).
- AI-generated voices count as "artificial" voices (February 2024), so AI outbound calls need TCPA consent.
- The reasonable-means revocation rules (honor within 10 business days; one confirmation text within 5 minutes) took effect April 11, 2025, but the "revoke-all" scope rule is postponed to **January 31, 2027** and may be rewritten **[PENDING]**.
- Courts are splitting from the FCC after *McLaughlin* (2025): the Fifth Circuit (February 2026) held that written consent is not required for telemarketing robocalls, and several district courts hold texts are not "calls".
- State mini-TCPAs (Florida, Oklahoma, Maryland, Texas, Virginia) are stricter, with 8 p.m. cutoffs, 3-per-24h caps and private suits.

The safe design is to obtain written consent anyway.

### Cited Findings
- **One-to-one consent [CHANGED 2024-26]:** adopted December 13, 2023 and due to take effect January 27, 2025. On January 24, 2025, in *Insurance Marketing Coalition v. FCC*, the 11th Circuit held the FCC exceeded its authority: the restrictions "impermissibly conflict with the ordinary statutory meaning of 'prior express consent.'" — [Morrison Foerster](https://www.mofo.com/resources/insights/250130-eleventh-circuit-vacates-fcc-s-tcpa-one-to-one-consent-rule); [TransNexus](https://transnexus.com/blog/2025/one-to-one-consent-rule-vacated-by-court/)
- **AI voices [CHANGED 2024-26]:** Declaratory Ruling FCC 24-17, adopted February 8, 2024, holds that AI-generated voices are "artificial" under the TCPA. Callers need at minimum prior express consent, plus all other TCPA requirements. — [WSGR](https://wsgr.com/en/insights/fcc-rules-ai-generated-voices-are-artificial-under-the-tcpa.html); [Mayer Brown](https://www.mayerbrown.com/en/insights/publications/2024/02/fcc-declares-authority-and-intent-to-regulate-ai-generated-calls-under-the-tcpa)
- **[PENDING]** The August 7, 2024 NPRM would define "AI-generated call" and require (a) consent disclosures that cover AI-generated calls and (b) disclosure at the start of each call that AI is used. — [Brownstein](https://www.bhfs.com/insight/fcc-proposes-new-ai-generated-robocall-rules/); [TLP](https://www.tlp.law/2024/08/19/fcc-releases-nprm-and-noi-on-ai-generated-robocalls/). I found no evidence of a final rule (see Gaps).
- **Current text of 47 CFR 64.1200 (eCFR):**
  - Autodialed or artificial/prerecorded telemarketing to wireless numbers requires prior express *written* consent: a signed writing (e-signatures valid) that authorizes such calls and states consent is not a condition of purchase (§64.1200(a)(2)-(3), (f)(9)).
  - (a)(10): consent may be revoked "using any reasonable method", honored "within a reasonable time not to exceed ten business days".
  - (a)(11): non-standard methods create a rebuttable presumption.
  - (a)(12): one non-marketing confirmation text is presumed lawful if sent within 5 minutes.
  - (b): artificial/prerecorded messages must identify the caller at the start, give a callback number, and for telemarketing provide an automated voice/key-press opt-out within 2 seconds of identification.
  - (c)(1): no telephone solicitations "before the hour of 8 a.m. or after 9 p.m." in the called party's local time.
  - (d): internal do-not-call policy; honor within 10 business days; keep records 5 years.
  - (a)(9) **healthcare exemption**: HIPAA-covered healthcare messages to wireless numbers are exempt if free to the recipient, limited to one per day and three per week, and opt-outs are honored immediately.
  — [47 CFR 64.1200 (eCFR)](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-47?part=64&section=64.1200)
- **Revocation timeline [CHANGED 2024-26]:**
  - April 7, 2025: an FCC limited waiver delayed only the "revoke-all" part of §64.1200(a)(10). That part requires treating a revocation in response to one type of message as applying to all robocalls and robotexts from the caller on unrelated matters. It was pushed to April 11, 2026. — [Kelley Drye](https://www.kelleydrye.com/viewpoints/blogs/ad-law-access/fcc-issues-one-year-limited-waiver-of-new-tcpa-consent-revocation-rule); [Nixon Peabody](https://nixonpeabody.com/insights/alerts/2025/04/11/fcc-partially-delays-new-tcpa-consent-revocation-rules)
  - January 6, 2026: a further order delayed revoke-all to **January 31, 2027**, while the FCC considers an October 29, 2025 FNPRM on modifying or replacing it. — [Burr & Forman](https://www.burr.com/telephone-consumer-protection-act/the-fcc-delays-effective-date-of-tcpa-revoke-all-rule-until-january-31-2027); [ABA Banking Journal](https://bankingjournal.aba.com/2026/01/fcc-grants-aba-requested-extension-of-revoke-all-rules-effective-date/)
- **Courts after *McLaughlin* / *Loper Bright* [CHANGED 2024-26]:**
  - *McLaughlin Chiropractic* (Supreme Court, 2025, 6-3) held district courts are not bound by FCC TCPA interpretations. — [Fenwick](https://www.fenwick.com/insights/publications/supreme-courts-mclaughlin-decision-creates-new-uncertainty-for-healthcare-text-message-compliance); [Polsinelli](https://www.polsinelli.com/publications/courts-depart-from-fcc-tcpa-guidance-after-loper-bright-mckesson)
  - *Bradford v. Sovereign Pest Control* (5th Cir., February 26, 2026) held the TCPA allows "written or oral" consent for autodialed or prerecorded telemarketing, rejecting the FCC's written-consent rule. It binds only Texas, Louisiana and Mississippi. — [Womble Bond Dickinson](https://www.womblebonddickinson.com/us/insights/alerts/fifth-circuit-rejects-application-fccs-prior-express-written-consent-requirement)
  - District courts in N.D. Ohio, C.D. Ill., N.D. Ga., N.D. Fla. and M.D. Fla. have held texts are not "telephone calls" for DNC/quiet-hours claims. Some Ninth and Fifth Circuit district courts disagree. Valid written consent, including clickwrap, remains "a complete defense". Article dated March 31, 2026. — [BMD](https://www.bmdllc.com/resources/blog/quiet-hours-texts-and-tcpa-claims-consent-remains-king-as-courts-divide-on-text-messages/)
- **State mini-TCPAs:**
  - Florida FTSA (2023 amendments): broad autodialer definition, 8 a.m.-8 p.m. window, max 3 calls per 24h on the same subject, $500-$1,500 per violation. Florida had 330 TCPA-related cases in 2024.
  - Oklahoma OTSA (effective November 1, 2022): prior express written consent for automated calls, 3 per 24h, no holiday solicitations, $500-$1,500.
  - Maryland Stop the Spam Calls Act (effective January 1, 2024): 8 a.m.-8 p.m., consent for automated calls.
  - Texas SB 140 (September 2025): SMS marketing now covered, Secretary of State registration with a $10,000 bond, DTPA private action with treble damages, Sunday window 12 p.m.-9 p.m.
  - Virginia (effective January 1, 2026): 10-year suppression after a STOP/UNSUBSCRIBE text.
  - Connecticut: 9 a.m.-8 p.m.
  - Georgia SB 73 (2024), Washington and New Jersey also have rules.
  - Article dated December 27, 2025 (secondary). — [LeadGen Economy](https://www.leadgen-economy.com/blog/state-mini-tcpa-laws-ftsa-otsa/)
- Florida's 2023 amendment created a **15-day safe harbor**: a plaintiff must reply STOP and wait 15 days before suing over texts. A July 2025 FCCPA amendment clarified that quiet hours do not apply to email. Texas registration: $200 filing plus $10,000 security, with consent-based messaging exempt per an AG settlement. Article dated July 16, 2026. — [Byte Back (Baker Donelson)](https://www.bytebacklaw.com/2026/07/looking-back-on-the-last-year-of-state-level-tcpa-updates/). **Conflict:** LeadGen Economy describes a "30-day" pre-suit cure for Florida. Byte Back says 15 days for texts.
- Florida, Maryland, New Jersey and Oklahoma cap contacts at 3 per recipient per 24h. Virginia SB 1339 (effective January 1, 2026) adjusts allowable hours for consented contacts to 8 a.m.-9 p.m. — [Klaviyo glossary](https://www.klaviyo.com/glossary/what-is-mini-tcpa) (search snippet)

### Inferences
- **Platform default:** require documented prior express *written* consent (e-sign/clickwrap with TCPA disclosure) for any marketing SMS or AI outbound call nationwide. This satisfies the FCC rule, all circuits, and state laws regardless of the *Bradford* split.
- **Send-time guard:** enforce per-recipient-timezone windows, defaulting to the strictest common window, 8 a.m.-8 p.m. local (9 a.m.-8 p.m. for Connecticut, Sunday limits for Texas), plus a 3-per-24h cap per contact per subject for FL/OK/MD/NJ numbers. Infer timezone from area code plus address.
- **Revocation engine:** accept STOP and natural-language opt-outs on any channel (SMS, email, voice "stop calling me", web form); propagate within minutes (the legal max is 10 business days); allow only one confirmation within 5 minutes. Model revocation scope so "revoke-all across the tenant" can be switched on by January 31, 2027 unless the FCC changes the rule.
- **AI outbound calls:** treat them as artificial-voice calls. They need consent on file, caller identification at the start, a callback number and, for telemarketing, an in-call opt-out. Inbound AI receptionist calls are not robocalls, but recording/AI-disclosure rules still apply (section 5).
- Healthcare appointment reminders can use the §64.1200(a)(9) exemption only within its limits (one per day, three per week, free to the recipient). Otherwise get informational consent at intake.

### Gaps
- FCC action on the August 2024 AI-call NPRM after 2024 was not found (search budget exhausted). Treat it as **[PENDING]**.
- Full statutory text of the Maryland and Oklahoma acts was not fetched. Details are from secondary summaries.
- Whether other circuits have followed *Bradford* by October 2026 is unknown.
- Washington, New Jersey and Georgia specifics were not captured.

---

## 5. Call recording consent and AI disclosure for voice and chat agents

### Takeaway
About a dozen states require all-party consent to record calls, and California law follows Californians even on calls from one-party states. An AI receptionist should therefore announce recording (and AI) at the start of every call. Specific AI-disclosure laws:
- California: bot law (SB 1001) for sales and persuasion, and AB 3030 for genAI patient communications in healthcare.
- Texas TRAIGA (January 1, 2026): healthcare providers must disclose AI use in treatment.
- Colorado AI Act: never took effect. Replaced by narrower SB 26-189, effective January 1, 2027 **[CHANGED 2024-26]**.
- FCC: proposed start-of-call AI disclosure **[PENDING]**.

### Cited Findings
- **All-party consent states (Wikipedia list):** California, Connecticut (all parties must be made aware for electronic recordings), Florida, Hawaii (only when the recording device is in a private place), Illinois, Maryland, Massachusetts (secret recordings banned), Montana, New Hampshire, Oregon (all-party for in-person, one-party for electronic), Pennsylvania, Washington. Michigan is listed as one-party with nuance. Under *Kearney v. Salomon Smith Barney* (Cal. 2006), a caller in a one-party state who records a Californian is subject to California's all-party rule. — [Wikipedia: Telephone call recording laws](https://en.wikipedia.org/wiki/Telephone_call_recording_laws)
- **California Bus. & Prof. Code §17941 (SB 1001):** "It shall be unlawful for any person to use a bot to communicate or interact with another person in California online, with the intent to mislead…" (to incentivize a sale or influence a vote). The disclosure must be "clear, conspicuous, and reasonably designed to inform." — [FindLaw §17941](https://codes.findlaw.com/ca/business-and-professions-code/bpc-sect-17941/)
- **California Health & Safety Code §1339.75 (AB 3030, effective January 1, 2025) [CHANGED 2024-26]:**
  - Applies to health facilities, clinics, physician offices and group practices that use genAI for patient communications about clinical information.
  - Required disclaimer by medium: written, at the beginning; chat, throughout; **audio, "stated verbally at start and end"**; video, throughout.
  - Must include clear instructions for contacting a human provider.
  - Exempt if a licensed provider reads and reviews the communication.
  — [FindLaw HSC §1339.75](https://codes.findlaw.com/ca/health-and-safety-code/hsc-sect-1339-75/)
- **Texas HB 149 (TRAIGA), effective January 1, 2026 [CHANGED 2024-26]:**
  - Government agencies must disclose AI interaction.
  - A healthcare service or treatment provider must disclose AI use "not later than the date the service or treatment is first provided" (as soon as reasonably possible in emergencies).
  - Disclosures must be clear, conspicuous, in plain language, without dark patterns.
  - The AG has exclusive enforcement with a 60-day cure period; penalties run $10k-$12k (curable) to $80k-$200k (uncurable).
  - No private right of action.
  — [Texas HB 149 enrolled text](https://capitol.texas.gov/tlodocs/89R/billtext/html/HB00149F.htm)
- **Colorado [CHANGED 2024-26]:**
  - SB25B-004 (signed August 28, 2025) delayed the AI Act to June 30, 2026.
  - On April 27, 2026, a federal magistrate stayed enforcement in *xAI v. Colorado*.
  - SB 26-189 (signed May 14, 2026 per one source; another May article said signing was "expected") repealed and replaced the Act with a transparency-focused automated-decision-making regime effective **January 1, 2027**. It drops risk-management programs and impact assessments.
  - Note: the replacement focuses on "consequential decisions" (e.g., employment), not on chat or voice bot disclosure.
  — [Law and the Workplace (Proskauer)](https://www.lawandtheworkplace.com/2026/05/major-developments-put-colorados-ai-law-on-ice-ahead-of-implementation/); [compliancehub.wiki](https://compliancehub.wiki/colorado-sb-189-ai-act-repeal-replace-2026/); [Troutman Privacy](https://www.troutmanprivacy.com/2026/04/colorado-attorney-general-delays-enforcement-of-colorado-ai-act/)
- **Federal:** AI voices are "artificial" under the TCPA (FCC 24-17). The proposed rule would require disclosure at the start of AI-generated calls **[PENDING]**. — [WSGR](https://wsgr.com/en/insights/fcc-rules-ai-generated-voices-are-artificial-under-the-tcpa.html); [Brownstein](https://www.bhfs.com/insight/fcc-proposes-new-ai-generated-robocall-rules/)

### Inferences
- **Default AI receptionist opening (all tenants, all states):** "Thanks for calling [Business]. I'm [Business]'s automated AI assistant, and this call may be recorded and transcribed for quality and scheduling. You can ask for a person at any time."
  - This covers all-party recording consent (continuing the call after notice is the usual implied-consent basis), California SB 1001 (if used for sales), Utah's disclosure-on-request rules (see Gaps) and the pending FCC proposal.
  - **Healthcare tenants, California:** repeat the AI disclaimer **at the end** of any call that conveys clinical information, plus how to reach a human (AB 3030). Simplest approach: apply this to all healthcare tenants.
  - **Healthcare tenants, Texas:** disclose AI use in patient-facing service before or at first service (TRAIGA). Put it in intake forms and the call opening.
- **Chat widgets:** show a persistent "AI assistant" label (AB 3030 requires "throughout" for chat) and a "talk to a human" option.
- Make the recording disclosure non-removable in tenant settings. Let tenants turn recording off (healthcare tenants often prefer no recording, which lowers HIPAA exposure).

### Gaps
- **Utah AI Policy Act (SB 149, 2024, as amended by SB 226 and SB 332 in 2025):** the le.utah.gov text failed to load (certificate error). It is commonly reported to require disclosure when a consumer asks, and proactive disclosure for "high-risk" interactions in regulated occupations (which include licensed healthcare), with a sunset extended to 2027. **Not verified here.**
- California AB 2905 (2024; AI-voice disclosure in automatic dialing-announcing device calls, Pub. Util. Code §2874) could not be fetched.
- California SB 243 (companion chatbots), Maine's 2025 chatbot-disclosure law, Illinois, New Jersey and New York AI disclosure bills were not verified.
- Any 2025-2026 federal preemption actions on state AI laws were not researched.
- Nevada's all-party rule for phone calls (case law) is listed as one-party on Wikipedia. Unverified conflict.

---

## 6. Email: CAN-SPAM and Gmail/Yahoo/Microsoft bulk sender requirements

### Takeaway
CAN-SPAM requires accurate headers and subjects, an ad disclosure, a physical address, and a working opt-out honored within 10 business days, with penalties up to $53,088 per email. Since February 2024 (Gmail/Yahoo) and May 5, 2025 (Microsoft), bulk senders (5,000+ a day) also need SPF, DKIM, DMARC (at least p=none) with alignment, RFC 8058 one-click unsubscribe honored within 2 days, and a spam rate below 0.3% (target below 0.1%) **[CHANGED 2024-26]**.

### Cited Findings
- **CAN-SPAM:** accurate From/To/Reply-To/routing headers; truthful subject lines; identify the message as an ad; valid physical postal address; clear opt-out; "honor a recipient's opt-out request within 10 business days"; the opt-out must work "for at least 30 days after you send"; you "can't contract away your legal responsibility" when someone else sends for you; "primary purpose" test separates commercial from transactional email; "penalties of up to $53,088" per email. — [FTC CAN-SPAM guide](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business)
- **Gmail (from February 1, 2024):**
  - All senders: SPF or DKIM, valid forward and reverse DNS (PTR), TLS, RFC 5322 format, spam rate below 0.3% in Postmaster Tools.
  - Bulk senders (5,000+ a day): SPF **and** DKIM plus DMARC (p=none allowed), From-domain alignment with SPF or DKIM, one-click unsubscribe via `List-Unsubscribe-Post: List-Unsubscribe=One-Click` and `List-Unsubscribe` headers for marketing messages, and a recommended spam rate below 0.10%.
  — [Google sender guidelines](https://support.google.com/a/answer/81126)
- **Yahoo:** SPF and DKIM; DMARC at least p=none with alignment; one-click list-unsubscribe; "Honor unsubscribes within 2 days"; spam rate below 0.3%. Enforcement began February 2024 and phased in through the first half of 2024. — [Yahoo Sender Hub](https://senders.yahooinc.com/best-practices/)
- **Microsoft Outlook.com:** senders of 5,000+ a day must use SPF, DKIM and DMARC and provide unsubscribe. Effective May 5, 2025. Non-compliant mail goes to junk first, then is rejected. This is from a page-title-level summary only. — [Microsoft Tech Community](https://techcommunity.microsoft.com/blog/microsoftdefenderforoffice365blog/strengthening-email-ecosystem-outlook%E2%80%99s-new-requirements-for-high%E2%80%90volume-senders/4399730)

### Inferences
- Each tenant should send from **its own authenticated domain**: platform-guided SPF/DKIM/DMARC setup, with DNS checks that block marketing sends until they pass. Shared platform domains create cross-tenant reputation contagion.
- Build in: automatic one-click unsubscribe headers on all marketing mail, unsubscribe processing within 48 hours (stricter than CAN-SPAM's 10 business days), a mandatory footer with the tenant's postal address, and per-tenant spam-rate monitoring with auto-pause around 0.1-0.3%.
- For healthcare tenants, no PHI in email through SendGrid, Postmark or Resend. Either send PHI-free notices ("you have a new message in the portal") or route PHI email through a BAA-covered provider (e.g., Paubox, or AWS SES if confirmed HIPAA-eligible).

### Gaps
- The full Microsoft requirements text (including any spam-rate threshold) was not retrieved.
- Gmail's stepped-up enforcement in late 2025 (rejections) is mentioned in prompts but was not confirmed from the fetched page.

---

## 7. Data privacy: state laws applying to the agency as service provider/processor, DPAs, retention and deletion

### Takeaway
About 19 states had comprehensive privacy laws in force or enacted by 2025, with several taking effect in 2025-2026 (Delaware, Iowa, Nebraska, New Hampshire, New Jersey January 2025; Tennessee July 2025; Minnesota July 31, 2025; Maryland October 1, 2025; Indiana, Kentucky and Rhode Island January 1, 2026) **[CHANGED 2024-26]**. Most small tenants fall below the thresholds, but the agency must still be ready to act as a **service provider/processor** under a written DPA with each tenant. The core duties are: use data only to provide the service, no combining data across clients, help with deletion and access requests, and flow terms down to sub-processors. Washington's MHMDA adds health-data duties with a private right of action, even for small businesses and processors.

### Cited Findings
- **IAPP 2025 tracker of comprehensive laws signed, with effective dates:**

| State | Effective date |
|---|---|
| California (CCPA) | January 1, 2020 |
| Virginia | January 1, 2023 |
| Colorado | July 1, 2023 |
| Connecticut | July 1, 2023 |
| Utah | December 31, 2023 |
| Oregon | July 1, 2024 |
| Texas | July 1, 2024 |
| Montana | October 1, 2024 |
| Delaware | January 1, 2025 |
| Iowa | January 1, 2025 |
| Nebraska | January 1, 2025 |
| New Hampshire (SB 255) | January 1, 2025 |
| New Jersey (SB 332) | January 15, 2025 |
| Tennessee | July 1, 2025 |
| Minnesota | July 31, 2025 |
| Maryland (Online Data Privacy Act) | October 1, 2025 |
| Indiana | January 1, 2026 |
| Kentucky | January 1, 2026 |
| Rhode Island | January 1, 2026 |

  Most give opt-in rights for sensitive data, such as health data. — [IAPP State Comprehensive Privacy Law Chart (PDF)](https://iapp.org/media/pdf/resource_center/State_Comp_Privacy_Law_Chart.pdf). The IAPP web tracker was last updated September 8, 2026 but is paywalled. — [IAPP tracker](https://iapp.org/resources/article/us-state-privacy-legislation-tracker/)
- Vermont enacted a Data Privacy and Online Surveillance Act (S.71) with an effective date of January 1, 2028 (Wikipedia; unverified). — [Wikipedia](https://en.wikipedia.org/wiki/State_privacy_laws_of_the_United_States)
- **CCPA applicability (§1798.140(d)):** for-profits doing business in California with gross revenue over $25,000,000 (CPI-adjusted every odd year from January 1, 2025), or that buy, sell or share personal information of 100,000+ consumers or households, or that make 50%+ of revenue from selling or sharing. A service provider "processes personal information on behalf of a business" under a written contract that limits retention, use and disclosure to the contracted services, bars combining the data with other sources, and requires CCPA compliance. Service providers must help businesses honor deletion requests (§1798.105(c)). Administrative fines are $2,500 per violation and $7,500 if intentional (CPI-adjusted). — [CCPA statute (CPPA PDF)](https://cppa.ca.gov/regulations/pdf/ccpa_statute.pdf)
- **Washington MHMDA:** processors are covered even if out of state; deletion must extend to backups; sale requires valid authorization with records kept 6 years; private right of action through the CPA. — [WA AG](https://www.atg.wa.gov/protecting-washingtonians-personal-health-data-and-privacy)
- HIPAA requires security documentation to be kept 6 years (§164.316(b)). — [eCFR](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-45?part=164&subpart=C). TCPA company DNC records must be kept 5 years (§64.1200(d)). — [eCFR](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-47?part=64&section=64.1200). CTIA expects opt-in and opt-out records to be kept and maintained. — [CTIA](https://api.ctia.org/wp-content/uploads/2023/05/230523-CTIA-Messaging-Principles-and-Best-Practices-FINAL.pdf)
- OpenAI's BAA guide makes the customer responsible for deleting a covered entity's PHI once permission ends, which is the offboarding duty for a multi-covered-entity platform. — [OpenAI guide](https://cdn.openai.com/osa/baa-hipaa-guide.pdf)

### Inferences
- **Contract stack:**
  1. Master Terms between agency and tenant, with a **DPA** that meets CCPA service-provider terms and the processor clauses of the other state laws: purpose limitation, confidentiality, sub-processor flow-down and notice, assistance with consumer requests and assessments, deletion or return at end of contract, audit and attestation rights.
  2. A **BAA** with each healthcare tenant that is a covered entity.
  3. Sub-processor DPAs and BAAs with each vendor.
  4. A published sub-processor list.
- **Retention defaults:**
  - Keep consent and opt-out ledgers for at least 5 years (TCPA DNC records). Many keep 5+ years to cover litigation; see Gaps.
  - Keep HIPAA security documentation and audit-policy records 6 years.
  - Make call recordings and transcripts tenant-configurable, with short defaults for healthcare (e.g., 30-90 days) or no recording.
  - Purge within a set SLA after tenant offboarding, including vendor-side deletion (LLM, voice vendor, Twilio recordings).
- Deletion requests must cascade: Supabase rows and storage, backups (on rotation), vendor recordings and transcripts, and email/SMS provider logs where possible.

### Gaps
- The exact CPI-adjusted CCPA revenue threshold for 2025-2026 was not retrieved.
- 2026 enactments beyond the IAPP 2025 PDF (any new states) and per-state applicability thresholds (Texas, Nebraska and others have no revenue/volume threshold except a small-business carve-out) were not verified.
- Whether each state exempts HIPAA covered entities entirely or only PHI was not verified.
- The TCPA statute of limitations (commonly cited as 4 years) was not sourced.
- Nevada and Connecticut health-data laws were not researched.

---

## 8. Payments: PCI DSS scope if AI agents take card details; Stripe-hosted payment links

### Takeaway
If an AI voice or chat agent hears or reads a card number, that card data flows through telephony, speech-to-text, the LLM, transcripts, logs and recordings. All of those systems, and their vendors, come into PCI DSS scope, which is close to SAQ D. The agent should never collect card numbers. It should send a **Stripe Checkout / Payment Link** by SMS or email (SAQ A, since card fields sit in Stripe-hosted pages or iframes) or, for voice, hand off to DTMF capture (Twilio `<Pay>`) that redacts digits.

### Cited Findings
- PCI DSS applies to "all entities that store, process, or transmit cardholder or sensitive authentication data". Handling raw card data directly "might require you to meet more than 300 security controls". Card brand, last 4 digits and expiry returned by Stripe are out of scope and safe to store. — [Stripe integration security guide](https://docs.stripe.com/security/guide)
- **SAQ A** applies to Stripe Checkout and Elements because they "host all card data collection inputs within an iframe served from Stripe's domain". Direct API card handling requires **SAQ D**. Stripe provides prefilled SAQs through the PCI dashboard wizard. — [Stripe PCI guide](https://stripe.com/guides/pci-compliance)
- Twilio `<Pay>` collects card data by DTMF. "<Pay> redacts all digits captured from the logs", and data is sent to the processor through a Pay Connector, including Stripe, which can return a PaymentMethod id for future charges. The docs do not say whether call recordings pause during capture. — [Twilio <Pay> docs](https://www.twilio.com/docs/voice/twiml/pay)
- Stripe does not sign a BAA. Healthcare tenants must keep PHI out of Stripe fields (secondary). — [HIPAA Journal](https://www.hipaajournal.com/is-stripe-hipaa-compliant/)

### Inferences
- **Rule for AI agents:** card numbers must not be spoken to or typed into an AI agent. Prompt the agent to refuse ("For your security I'll text you a secure payment link"). Add server-side PAN detection (regex plus Luhn check) on transcripts and chat input that redacts and alerts, so stray card numbers do not persist in Supabase, LLM logs or recordings.
- Use Stripe Connect with each tenant as a connected account, so each tenant's PCI attestation stays at SAQ A. Store only Stripe IDs.
- For healthcare tenants, keep invoice and line-item descriptions generic ("Services 10/7"), not procedure names.

### Gaps
- PCI SSC's telephone-payments guidance (call recordings, sensitive authentication data/CVV retention, DTMF masking) could not be fetched; the URL returned 404.
- PCI DSS v4.0.1 SAQ A eligibility changes (script integrity, effective March 31, 2025) were not confirmed from the sources fetched.
- Whether voice AI vendors (Vapi, Retell, ElevenLabs) offer PCI-compliant modes was not researched.

---

## 9. What the platform must do: checklist

### Takeaway
Build compliance as platform primitives (consent ledger, send-time guard, revocation engine, PHI routing, disclosure scripts, audit logs, a tenant compliance profile by industry) rather than per-tenant settings. Run healthcare tenants in a BAA-covered "healthcare cell".

### Cited Findings
- Every item below comes from the cited findings in sections 1-8: HIPAA Subparts C and D (eCFR), 47 CFR 64.1200, CTIA Principles, the Twilio ISV and TFV docs, vendor BAA pages, FTC CAN-SPAM, Gmail and Yahoo guidelines, CCPA statute, WA MHMDA, CA HSC §1339.75, Texas HB 149, and the Stripe PCI guide. See those sections for URLs.

### Inferences

**A. Hosting and vendors**
1. Tag every tenant with an industry and a `hipaa: true/false` compliance profile at onboarding. Healthcare (dental, med spa, chiro, PT) defaults to true.
2. **Healthcare cell:**
   - Separate Supabase org/project with the HIPAA add-on in High Compliance mode (PITR, SSL, network restrictions, connection logging).
   - Vercel HIPAA add-on ($350/mo).
   - Separate Anthropic org with HIPAA readiness (no Files/Batch/MCP connector/code execution) and/or OpenAI Org/Project with Modified Retention.
   - Twilio Security/Enterprise Edition HIPAA account or subaccount.
   - BAA voice vendor: Retell (self-serve), Vapi ($2,000/mo) or ElevenLabs Enterprise with Zero Retention Mode.
   - BAA-covered email provider or PHI-free email.
3. Never send PHI to SendGrid, Postmark, Resend, Stripe, analytics or error tracking. Enforce this with a PHI-routing guard on healthcare tenants.
4. Sign a BAA with each healthcare covered-entity tenant and a DPA with every tenant. Keep a sub-processor list with BAAs and DPAs on file.

**B. Security safeguards (HIPAA required now; NPRM-ready)**

5. Unique user IDs, MFA for all staff and tenant admins, role-based access, RLS tenant isolation with tests, automatic session timeout.
6. Encryption in transit (TLS everywhere, SSL enforced on Postgres) and at rest; encrypted backups with PITR.
7. Immutable audit logs of PHI access, exports, admin actions and AI tool calls, retained 6+ years for policy and audit records.
8. Annual risk analysis, vulnerability scans and penetration test (NPRM-ready), documented incident response.
9. Breach workflow: notify the affected tenant (covered entity) without unreasonable delay and within 60 days at most. Support the tenant's notices to individuals, HHS and media. Use the 4-factor risk assessment.
10. Minimum necessary:
    - No PHI in SMS bodies, email subjects, Stripe fields, logs, JSON schemas or vendor metadata.
    - Redact PHI and PAN from transcripts where possible.
    - Configurable recording off and short retention for healthcare.

**C. SMS / A2P**

11. ISV registration wizard: Secondary Customer Profile, Brand and Campaigns per tenant, using the tenant's EIN-exact legal data, authorized rep, website, privacy policy and SMS terms pages. Fall back to Sole Proprietor (no EIN; one number; about 1,000 T-Mobile a day) or toll-free verification (business registration number required; opt-in screenshot; about 3-day review).
12. Hosted opt-in forms with CTIA-compliant call-to-action: program, sender, frequency, "Msg & data rates may apply", STOP/HELP, links to terms and privacy, and an unchecked consent box that states consent is not a condition of purchase.
13. **Consent ledger** per tenant, campaign and purpose (informational vs promotional): timestamp, IP, form version and screenshot, exact language, phone number, identity. Keep at least 5 years. No list imports without proof of consent, and no sharing consent across tenants.
14. Opt-out engine: STOP plus natural-language variants on every channel; one confirmation within 5 minutes; suppression within minutes (legal max 10 business days); Virginia 10-year suppression; revoke-all scope switchable by January 31, 2027.
15. Content filters by industry pack: block or age-gate SHAFT categories, cannabis and high-risk lending (verify carrier rules); dedicated branded link shortener; sender ID in every message.

**D. TCPA / calling**

16. Send-time guard by recipient timezone: default 8 a.m.-8 p.m. local (Connecticut 9 a.m.-8 p.m.; Texas Sunday from noon), no state or federal holiday solicitations for Oklahoma, at most 3 marketing touches per 24h for FL/OK/MD/NJ, and national plus internal DNC scrubbing for marketing.
17. AI outbound voice requires prior express written consent for marketing (prior express consent for informational), identification at the start, a callback number, and an in-call opt-out. Healthcare reminders can use the §64.1200(a)(9) exemption only within its limits.
18. Texas telemarketing registration check for tenants marketing into Texas, unless they qualify for the consent-based exemption.

**E. Voice and chat AI disclosure**

19. A non-removable opening line on inbound and outbound AI calls covering AI identity, recording/transcription notice, and an option to reach a human.
20. Healthcare: AI disclaimer at the start **and end** of calls with clinical content and "throughout" in chat (California AB 3030), AI-use disclosure at intake (Texas TRAIGA), and human escalation always available.
21. Persistent "AI assistant" label on chat widgets (California SB 1001 for sales interactions).

**F. Email**

22. Per-tenant authenticated sending domains (SPF + DKIM + DMARC aligned, PTR, TLS), RFC 8058 one-click unsubscribe, processing within 48 hours, postal address footer, and per-tenant spam-rate monitoring with auto-pause.

**G. Privacy**

23. DPA template meeting CCPA and state processor terms. Data subject request tooling (access, delete, correct, opt-out) that cascades to vendors and backups.
24. Washington MHMDA mode for health-adjacent tenants: separate consent for collecting and sharing consumer health data, a homepage health-privacy link, and no geofencing near care facilities (verify).
25. Retention policies per data class, plus offboarding purge across Supabase, vendor recordings and transcripts, and LLM orgs.

**H. Payments**

26. AI agents never collect card numbers. Use Stripe Checkout or Payment Links (SAQ A) by SMS or email, or Twilio `<Pay>` DTMF for phone. Use Stripe Connect per tenant. Detect and redact PAN on all transcripts.

### Gaps
- Final vendor pricing should be confirmed directly with Supabase (HIPAA add-on), Twilio (Editions), ElevenLabs and Deepgram (Enterprise) before committing to the healthcare-cell budget.
- Carrier prohibited-content rules, the Utah AI law and California AB 2905 need primary-source verification before shipping the industry packs.
