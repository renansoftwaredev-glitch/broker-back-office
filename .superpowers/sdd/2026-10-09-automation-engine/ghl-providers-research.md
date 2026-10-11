# GoHighLevel providers research: phone, A2P, email, calling, payments, included features, pricing

Researched 2026-10-10 from public pages only (help.gohighlevel.com, gohighlevel.com, ideas.gohighlevel.com, plus Twilio's docs where the plan depends on a Twilio fact). No logged-in account was used. "Modified" dates are the help-center "Modified on" stamps read on 2026-10-10. **[unverified]** = not confirmed on an official page; **[inferred]** = my reading of two or more official facts, not stated outright.

Renan's decisions this research serves: clients bring their own provider accounts and pay those providers directly; Trifecta never resells usage; Trifecta helps clients get A2P 10DLC approved; website builder, payments/invoices/memberships, client logins and the mobile app come with every package.

---

## 1. Phone and SMS: LC Phone vs your own Twilio

### LC Phone (GHL's built-in phone system)
- Default and recommended provider; "no configuration" needed per sub-account; Twilio stays supported. Listed extras: sender ID, opt-out links, DND rules, error monitoring, number ramp-up protection, real-time billing. Modified 11 Sep 2026. https://help.gohighlevel.com/support/solutions/articles/48001223546-what-is-lc-lead-connector-phone-system-
- Agency switches with Settings → Phone Integration → Agency Settings → "Switch to LeadConnector Phone System"; new sub-accounts then land on LC Phone. Existing sub-accounts move one at a time ("Link to LeadConnector") or in bulk (US/Canada only, up to 48 h). Modified 9 Oct 2026. https://help.gohighlevel.com/support/solutions/articles/48001204027-how-do-i-migrate-my-agency-and-sub-account-over-to-lc-phone-
- New sub-accounts are auto-linked by the pre-enabled "Automatically Link Phone System" setting (Agency Settings → Phone Integration → Account Creation). Modified 1 Sep 2026. https://help.gohighlevel.com/support/solutions/articles/155000004593-understanding-default-phone-preferences-for-new-sub-accounts
- Who pays: the **agency wallet** is always charged for all LC usage. With rebilling on, usage then moves to the sub-account wallet, and the **agency's own Stripe** (not HighLevel) charges the sub-account's card. Rebilling needs the $297 or $497 plan; markup needs $497. Modified 30 Sep 2026. https://help.gohighlevel.com/support/solutions/articles/155000002095-rebilling-reselling-and-wallets-explained
- LC Phone rates (US/Canada, modified 29 Sep 2026): local number $1.15/mo, toll-free $2.15/mo; outbound $0.0166/min, inbound $0.01165/min (each includes $0.004/min "client minutes"); SMS $0.00747/segment in or out; MMS out $0.0220; carrier pass-through fees per message (e.g. AT&T $0.0035, T-Mobile $0.0045 out); calls rounded up to whole minutes. A fixed **5% location markup** applies to A2P fees, carrier fees and Verified Caller ID **only when rebilling is on**, before the agency multiplier ($10 → $10.50 → ×2 = $21). Rebilling is set in Agency View → Reselling → Core Services. https://help.gohighlevel.com/support/solutions/articles/48001223556-phone-system-pricing-billing-guide
- The help center also says LC Phone pricing "follows Twilio's underlying rates". https://help.gohighlevel.com/support/solutions/articles/48001204027-how-do-i-migrate-my-agency-and-sub-account-over-to-lc-phone-

### Your own Twilio
GHL has **two** Twilio models, which are easy to confuse:
1. **Agency-managed Twilio:** the agency connects *its own* Twilio account and links each location to a Twilio **subaccount** of it; Phone Integration shows each location's Account SID; phone rebilling charges clients for usage. Modified 18 Sep 2026. https://help.gohighlevel.com/support/solutions/articles/48001179177-what-is-agency-managed-twilio-and-phone-rebilling-in-highlevel- (This is the model the plan's Task 27 copies today, and the one Renan has now ruled out.)
2. **Client's own Twilio account:** a sub-account leaves LC Phone through a "Disable LC Phone" form, one form per sub-account (no bulk), giving the **Location ID, Twilio Account SID and Auth Token**. Numbers must be released from LC Phone first or they are "permanently" lost. Reversible by asking support. Modified 20 Mar 2025. https://help.gohighlevel.com/support/solutions/articles/48001231698
- Credentials entered: **Account SID + Auth Token** only; changed later in Agency Settings → Twilio → (client) → ⋮ → "Update Credentials". No API keys are mentioned. Modified 16 Sep 2024. https://help.gohighlevel.com/support/solutions/articles/48001178719-enabling-twilio-rebilling-for-customers-who-want-use-their-own-twilio-account
- Number purchase on own Twilio: bought **in the Twilio Console**, in the account whose SID matches the location; it then appears in the location's Phone Numbers. The monthly fee is shown in Twilio. Modified 1 Sep 2026. https://help.gohighlevel.com/support/solutions/articles/48001219820-buying-a-twilio-number-in-your-own-twilio-account-connected-to-highlevel
- Who pays on own Twilio: Twilio bills the account owner; GHL's page says only "review the monthly fee in Twilio". [inferred, same URL]
- Own-Twilio troubleshooting uses Twilio's message logs and error codes, not GHL's. Modified 3 Sep 2026. https://help.gohighlevel.com/support/solutions/articles/48000981696-troubleshooting-sms-delivery-issues
- Voice AI agents also work on Twilio-connected numbers and number pools. Modified 25 Aug 2026. https://help.gohighlevel.com/support/solutions/articles/155000005210-how-to-assign-twilio-numbers-to-voice-ai-agents

### Switching between them
- LC → Twilio, Twilio → LC and LC → LC across agencies all go through a **HighLevel Support ticket** (no Twilio ticket): Twilio SID (gaining or losing), Location ID, numbers in E.164, cutover window. Typically "approximately 1–2 business days" after support has everything. **Not moved:** contacts, conversation history, analytics, call recordings, voicemails. A2P and toll-free verification: "do not assume it transfers". Modified 4 Sep 2026. https://help.gohighlevel.com/support/solutions/articles/155000006369-moving-phone-numbers-migration-guide
- Twilio → LC: A2P registration from Twilio "does not automatically migrate"; register again in GHL and pay the fees again. Modified 3 Sep 2026 and 9 Oct 2026. https://help.gohighlevel.com/support/solutions/articles/48001240108 and https://help.gohighlevel.com/support/solutions/articles/48001204027-how-do-i-migrate-my-agency-and-sub-account-over-to-lc-phone-

### Limits
- Throughput by brand type: Sole Proprietor 3,000 segments/day, Low Volume Standard 6,000, High Volume Standard 600,000 (printed "6,00,000"). https://help.gohighlevel.com/support/solutions/articles/48001223556-phone-system-pricing-billing-guide
- Sole Proprietor: 1 campaign, 1 number per campaign. Modified 8 Sep 2026. https://help.gohighlevel.com/support/solutions/articles/155000008316-error-30034-linking-a-phone-number-to-an-approved-a2p-campaign
- One phone provider per sub-account at a time. [unverified: third-party only]

**What this means for Trifecta:** GHL supports a client's own Twilio, but it is a second-class path: a support form to switch, credentials typed by the agency, numbers bought in Twilio's console, A2P done outside GHL, logs read in Twilio. Doing this path well, in-app, is where Trifecta can beat GHL.

---

## 2. A2P 10DLC (and toll-free)

### Where it lives
- GHL's A2P flow is for LC Phone sub-accounts: Settings → Phone System → Trust Center → A2P Messaging (SMS) → Start Registration. Modified 29 Sep 2026. https://help.gohighlevel.com/support/solutions/articles/155000008140
- Own-Twilio sub-accounts register in Twilio (Trust Hub), not in GHL. [inferred from https://help.gohighlevel.com/support/solutions/articles/48001204027-how-do-i-migrate-my-agency-and-sub-account-over-to-lc-phone- (Twilio A2P "does not migrate") and https://help.gohighlevel.com/support/solutions/articles/48000981696-troubleshooting-sms-delivery-issues (BYOT uses Twilio's logs); no GHL page says it outright]

### Brand step (GHL, modified 29 Sep 2026, https://help.gohighlevel.com/support/solutions/articles/155000008140)
1. Get started: country of registration; "has a Tax ID?" decides the path (Standard vs Sole Proprietor).
2. Business details (Tax ID path): legal name, business type, industry, registration ID type and number, business email, region of operations. **Uploading a CP-575 auto-fills name, EIN and address.** No-Tax-ID path: name, industry, a US/Canada **mobile** that can take an OTP (VoIP and CPaaS numbers refused).
3. Address: country, state, street, city, ZIP; no P.O. boxes.
4. Contact: authorized representative first/last name, email, phone, job position, job title, matching carrier records.
5. Verification if prompted: Persona identity check (about once per sub-account) or email OTP (business domains older than 45 days; 3 tries, 2 resends).
- Accepted numbers: US EIN from the CP-575 or 147C letter, **DUNS not accepted**; Canada BN-9; others listed.
- Rules: EINs issued in the last 15 days may be rejected (an older version of the standard-brand article said 45 days, https://help.gohighlevel.com/support/solutions/articles/48001225526 — now 404, seen only in a search excerpt [unverified]); a phone or email can serve at most 5 brands; up to 10 brands per EIN (https://help.gohighlevel.com/support/solutions/articles/155000004539-campaign-registration-step-by-step-guide-and-faqs); after approval, brand changes need support.
- Brand rejection causes listed: legal name or EIN mismatch, wrong address, EIN under 15 days old, Sole Proprietor used by a business with a Tax ID, bad contact info.

### Campaign step (GHL, modified 11 Sep 2026, https://help.gohighlevel.com/support/solutions/articles/155000004539-campaign-registration-step-by-step-guide-and-faqs)
- Volume: Low Volume Standard (6,000/day) or High Volume Standard (600,000/day) with a Tax ID; single number without one.
- Two setup paths: **chat-widget path (default)**: pick Marketing, Informational or Mixed; website URL; age-gate box; paste a generated consent widget onto the site (must be the only SMS consent form on that page); description, two samples, opt-in description and opt-in message are **auto-filled**; Mixed adds two separate unticked consent boxes. **Manual path:** use case, website URL, use-case description, sample messages (sender named, opt-out language, no merge fields), content flags (links, phone numbers, age-gated, financial), DBA line; then consent: opt-in method (web form, paper, lead form, QR, kiosk, verbal), public opt-in form URL or hosted screenshot, opt-in flow description, opt-in message (program name, frequency, rates, HELP and STOP), privacy policy URL, terms URL.
- **AI compliance review before submit** ("Review Application"; fix and "Review Again"; submit only when all checks pass; passing is not approval).
- The widget-first path locks disclosure text, blocks Marketing + financial services, adds date of birth for age-gated or financial content; screenshots dated 2026-03-04. https://ideas.gohighlevel.com/changelog/pre-built-a2p-campaign-widget-first-registration-flow
- After approval: link each local number to the campaign (Phone Numbers → ⋮ → link campaign) and check its verified badge; repeat for every new number. https://help.gohighlevel.com/support/solutions/articles/155000008316-error-30034-linking-a-phone-number-to-an-approved-a2p-campaign
- An older changelog says the campaign is submitted automatically once the brand is approved. https://ideas.gohighlevel.com/changelog/a2p-standard-brand-registration-is-now-live [unverified for today's flow]

### Statuses shown
- Campaign: **Pending** (do not resubmit or create another), **Rejected** (open "required fixes" per reason), **Approved** (then link numbers). https://help.gohighlevel.com/support/solutions/articles/155000002380-what-is-a2p-10-dlc-brand-and-campaign-registration (modified 4 Sep 2026)
- Brand statuses are not listed by GHL. Twilio's brand values: `IN_REVIEW`, `APPROVED`, `FAILED`, `SUSPENDED`; campaigns `pending`. https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/direct-standard-onboarding
- Send errors: 30034 unregistered number, 30033 campaign suspended, 30032 toll-free not verified, 30007 carrier filtering. https://help.gohighlevel.com/support/solutions/articles/48000981696-troubleshooting-sms-delivery-issues

### Timelines
- GHL: standard brand "several business days"; campaign stays Pending until vetting ends; no fixed time; carriers may need several more business days after approval. https://help.gohighlevel.com/support/solutions/articles/155000008140 and https://help.gohighlevel.com/support/solutions/articles/155000002380-what-is-a2p-10-dlc-brand-and-campaign-registration
- Twilio direct: customer profile 72 h or more; brand minutes to 7+ business days; campaign 2–3 weeks, "currently 10–15 days". https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/direct-standard-onboarding

### Fees (LC Phone, modified 29 Sep 2026, https://help.gohighlevel.com/support/solutions/articles/48001223556-phone-system-pricing-billing-guide)
| Type | Daily segments | Monthly campaign fee | One-time fee |
|---|---|---|---|
| Sole Proprietor | 3,000 | up to $2.10 | $22.50 (incl. $3 Fast Track) |
| Low Volume Standard | 6,000 | $1.50–$10.50 | $22.50 (incl. $3 Fast Track) |
| High Volume Standard | 600,000 | $10.50 | $64.00 (incl. $3 Fast Track) |
- Fees start at submission whatever the outcome; deleting a campaign stops monthly fees; Fast Track non-refundable; **resubmissions free since 1 Feb 2026** (was $15).
- Conflict: the campaign article says A2P fees pass through "with no HighLevel markup" (https://help.gohighlevel.com/support/solutions/articles/155000004539-campaign-registration-step-by-step-guide-and-faqs) while the pricing guide lists A2P registration fees among items that get the 5% location markup when rebilling is on (pricing URL above).
- Own Twilio: fees are charged by Twilio to the account that registers. [inferred]

### Rejections and how GHL shows them (modified 9 Sep 2026, https://help.gohighlevel.com/support/solutions/articles/155000007572-a2p-campaign-rejections-required-fixes-vetting-errors)
- Each reason has a "required fixes" link opening four fields: **error code, category, what it means, correction needed**. Several reasons can apply to one campaign.
- Fixable groups (examples): opt-in and consent (30909 call to action unverifiable, 30913 marketing consent not separate, 30923 consent bundled into mandatory terms, 30924 disclosures missing, 30925 checkbox missing or pre-ticked, 30932 privacy policy allows sharing, 30887 opt-out unclear, 30890 HELP reply lacks brand/contact); website (30919, 30920 form-only page, 30921 login wall, 30891 dead URL, 30907 URL mismatch, 30908 no privacy policy); identity (30918 DBA mismatch, 30971 personal-domain email, 30972 contact not an authorized representative); use case (30886 vague description, 30893 bad samples, 30892 shortened or http links, 30911 duplicate text); **30895 direct-lending attribute missing**.
- **Not resubmittable:** SHAFT (30953–30958), disallowed content incl. **30942 loan marketing, 30943 third-party debt collection, 30949 debt reduction, 30950 credit repair**, 30951 lead gen/MLM; high-risk (30959–30964). Granular codes replaced the broad legacy ones on 23 Mar 2026. Appeals go to support with a set subject line.
- Ideas board requests: show Twilio's rejection code in GHL (https://ideas.gohighlevel.com/lcphonesystem/p/add-twilio-rejection-code-when-a2p-registration-fails); one brand and campaign for several sub-accounts under one EIN (https://ideas.gohighlevel.com/ad-reporting-and-attribution/p/ability-to-select-multiple-sub-accounts-when-creating-brand-and-campaigns-for-a2).

### Toll-free verification (LC Phone, modified 17 Sep 2026, https://help.gohighlevel.com/support/solutions/articles/48001222300-us-canada-toll-free-number-registration-for-sms-use)
- No EIN needed. Path: Settings → Phone System → Manage Numbers → "Verification Required" on the number.
- Fields: legal entity name, website, contact (name, email, phone); address; monthly volume, opt-in type (QR, paper, verbal, text, web form), use-case categories, opt-in workflow image URL, description, samples; accept terms; KYC if prompted.
- Statuses: Restricted, Pending Verification (blocked), Verified, Rejected. Review up to **4–6 weeks**. Errors 30032, 30007. Political use cases need a Campaign Verify token since 17 Feb 2026.

---

## 3. Email

- **LC Email:** built into every sub-account and the default for new accounts; third-party SMTP can be added any time. **$0.675 per 1,000** emails on all plans (incoming and outgoing, To/CC/BCC counted), email verification $2.50/1,000, forwarding $0.675/1,000. Billed to the agency; rebillable. Shared domain up to **25,000/day**, dedicated domain up to 550,000/day (the same page also says 450,000: conflict); new sub-accounts ramp from 250/day (day 1) to 10,000/day (day 7). The page cites a Mailgun BAA (so LC Email runs on Mailgun [inferred]). Modified 20 Aug 2026. https://help.gohighlevel.com/support/solutions/articles/48001220605-what-is-lc-email-
- **Dedicated sending domain (LC Email only):** Settings → Email Services → Dedicated Domain and IP → Add Domain (a subdomain such as mg.brand.com) → GHL configures DNS automatically or you add records by hand → verify (up to 24 h) → SSL issued automatically. MX and SPF must not clash with existing records; one DKIM per domain; warm up new domains; Google Postmaster Tools hookup. Shared domains rewrite the From address to a plus-address on GHL's domain; a dedicated domain sends the exact From. Modified 17 Apr 2026. https://help.gohighlevel.com/support/solutions/articles/48001226115-dedicated-email-sending-domains-overview-setup
- Records for a GoDaddy-hosted domain: 2 TXT, 2 MX, 1 CNAME; use a subdomain if the root runs Google Workspace. https://help.gohighlevel.com/support/solutions/articles/48001237513-godaddy-dedicated-sending-domain-setu-lc-email-
- **DMARC:** not required on GHL's shared domains; if the From domain is `p=reject`/`quarantine`, most inboxes reject mail sent without a dedicated domain. Short-term fix `p=none`; long-term a dedicated domain whose SPF return-path or DKIM `d=` matches the From domain. Modified 30 Jun 2026. https://help.gohighlevel.com/support/solutions/articles/48001224630
- **Bring your own Mailgun:** agency level only (Agency View → Settings → Email Services → SMTP Service → Add Service → Mailgun): **Private API key** + a verified domain picked from a list; **US-region domains only**; must "Set as Active"; replies need a separate Mailgun route. Mailgun bills its owner. Modified 19 Sep 2026. https://help.gohighlevel.com/support/solutions/articles/48000981682-mailgun-private-api-key-setup
- **Bring your own SMTP:** sub-account Settings → Email Services → SMTP Service → Add Service; choices Gmail, Yahoo, SendGrid, Other (Mailgun, SES, Postmark, Zoho); fields host, port (587 TLS / 465 SSL), username, password or API key, From name, From email; Gmail and Yahoo use **app passwords** (no OAuth mentioned; Outlook not mentioned); one active service at a time. Lost with SMTP: in-app dedicated domain, Postmaster integrations, risk assessment, bounce classification, inbox placement tests, spam score, blacklist monitor. Modified 27 Apr 2026. https://help.gohighlevel.com/support/solutions/articles/155000007765-how-to-add-your-own-email-service-smtp-
- **Gmail/Outlook two-way sync:** per user, per sub-account (Settings → My Profile → Email (2-way sync) → Connect, sign in, approve). One-to-one emails go out through the user's mailbox; **workflow and bulk email use the sub-account's provider**, not the mailbox. Only CRM-started threads sync; no backfill; attachments ≤ 3 MB. Modified 21 Aug 2026. https://help.gohighlevel.com/support/solutions/articles/48001229663-two-way-email-sync-for-outlook
- Ideas board: Outlook replies not reliably reaching Conversations. https://ideas.gohighlevel.com/conversations/p/outlook-to-actually-two-way-sync-in-conversations-like-gmail-does

---

## 4. Calling

- Inbound and outbound calling are listed as core features with **usage-based charges**. https://www.gohighlevel.com/pricing
- Per-number settings (modified 1 Sep 2026, https://help.gohighlevel.com/support/solutions/articles/48001229976-phone-number-settings-explained): forwarding to an external number, the business phone, Voice AI, or ring up to 6 users at once (FAQ says 7); outbound caller ID from a verified own number; inbound caller ID choice; **call recording toggle** plus an optional recording-notice message; whisper message on forwarded calls; inbound timeout (blank = 60 s, ~20 s = brief ring then CRM voicemail, 1–4 s = straight to voicemail); backup = voicemail (MP3/WAV) or Voice AI.
- **Missed-call text-back:** Settings → Phone System → Voice → Voicemail & Missed Call Text Back; a checkbox plus an editable message; every missed call triggers a text (even repeats), DND respected; picks the sending number in a fixed order; counts as SMS usage; GHL suggests a workflow with a ~20-minute wait to stop repeats. Modified 7 Sep 2026. https://help.gohighlevel.com/support/solutions/articles/48001239140-where-and-how-to-configure-the-missed-call-text-back-feature
- **Base vs extra (LC Phone):** the features are included; every minute and add-on is metered: recording $0.0025/min, storage $0.0005/min/month, transcription $0.024/min, voicemail drops $0.018/min, answering-machine detection $0.0075/call, conference from $0.0018/min/participant, text-to-speech $0.00084/100 chars, number intelligence $0.005–$0.01 per lookup. https://help.gohighlevel.com/support/solutions/articles/48001223556-phone-system-pricing-billing-guide
- On own Twilio the same features run on numbers in the client's Twilio account, and Twilio bills its own rates. [inferred from §1 sources]
- Voice AI calls also pay phone charges on top of AI charges. https://help.gohighlevel.com/support/solutions/articles/155000001156-highlevel-pricing-guide

---

## 5. Payments

- **Where:** sub-account Payments → Integrations; with several gateways connected, one must be the **default**. https://help.gohighlevel.com/support/solutions/articles/48001231144-authorize-net-integration-for-processing-payments
- **Stripe:** "Connect with Stripe", then Stripe's authorization screens (GHL does not name OAuth or the account type); **one Stripe account per sub-account**; separate test and live settings; payments made in Stripe before connecting are not imported. Modified 18 Aug 2026. https://help.gohighlevel.com/support/solutions/articles/155000005073-getting-started-connect-stripe. Connect account type (Standard vs other) and any GHL application fee: [unverified].
- **PayPal:** Client ID + Secret from a PayPal developer app; money settles in that PayPal account; refunds done in PayPal. https://help.gohighlevel.com/support/solutions/articles/155000006712-paypal-in-calendars
- **Authorize.net:** API Login ID + Transaction Key (the article says three keys and names two), live and sandbox fields; merchants in US, Australia or Canada only; cancel works only for subscriptions it created; disconnecting moves running subscriptions to Unpaid. Modified 6 Oct 2025. https://help.gohighlevel.com/support/solutions/articles/48001231144-authorize-net-integration-for-processing-payments
- **NMI:** Gateway ID, Security key, Public key (plus a 3DS checkout key); cards only (no Apple/Google Pay, no checks); refunds in NMI's portal; not used for calendars, SaaS or memberships (those stay on Stripe). Modified 19 Jun 2026. https://help.gohighlevel.com/support/solutions/articles/48001235741-how-to-set-up-the-nmi-integration-
- **Square:** connected with API keys (sandbox via a Connect button); pick which Square location maps to the sub-account; no SaaS or rebilling. Modified 22 Jan 2025. https://help.gohighlevel.com/support/solutions/articles/155000003314-how-to-connect-and-use-square-payment-processor-in-highlevel
- **Product-area matrix** (modified 17 Feb 2026, https://help.gohighlevel.com/support/solutions/articles/155000006075-supported-payment-providers-methods-by-product-area-what-works-where-): Stripe cards work everywhere; Stripe ACH only on invoices and recurring invoices; PayPal on order forms, invoices, payment links, courses, communities but not SaaS, calendars or POS; Authorize.net, NMI and Square cards on almost all areas (NMI and Square not on the service menu); Razorpay and third-party marketplace providers on most checkout areas. Custom providers plug in through GHL's payments marketplace module. https://help.gohighlevel.com/support/solutions/articles/155000002620-how-to-build-a-custom-payments-integration-on-the-platform
- **Invoices and recurring:** recurring invoices with auto-pay; a failed auto-payment is retried twice, 24 h apart. https://help.gohighlevel.com/support/solutions/articles/48001219625-auto-payments-in-recurring-templates
- **Text-to-pay:** from a conversation's SMS channel, "request payment" makes a checkout link; needs a Stripe connection, an active phone number and at least one product. https://help.gohighlevel.com/support/solutions/articles/48001202185-text-to-pay-links. The "Send invoice" workflow action sends by email, text or both (default both). https://help.gohighlevel.com/support/solutions/articles/155000003494-workflow-action-send-invoice
- **Who pays fees:** each merchant's own processor charges its fees; GHL lets the business add a "processing charge" percentage to customer payments and puts surcharging compliance on the business. Modified Mar 2026. https://help.gohighlevel.com/support/solutions/articles/155000005519-adding-processing-charges-or-additional-fees-to-customer-payments. No GHL per-transaction fee is documented. [unverified]
- **Memberships:** offers can be free, one-time or recurring and need a connected payment provider. https://help.gohighlevel.com/support/solutions/articles/48001141015-how-to-build-courses-membership-sites

---

## 6. Websites, forms, memberships, client portal, mobile app, users

- Every plan, including Starter, lists "All Core Features": website and funnel builder, domain management, forms, surveys and quizzes, booking calendars, CRM and pipelines, payments and invoicing, workflow automation, unified conversations, reputation management, courses, communities, the mobile app, API access; **unlimited contacts and unlimited users** on all plans; Starter limited to 3 sub-accounts. https://www.gohighlevel.com/pricing
- **Courses:** Memberships → Courses; videos up to 5 GB; customer magic links authenticate but do not grant course access by themselves. Modified 19 Sep 2026. https://help.gohighlevel.com/support/solutions/articles/48001141015-how-to-build-courses-membership-sites
- **Client portal:** one hub for courses, communities and affiliate features; login by email + password or a one-time secure code; Google sign-in optional; custom domain by A/CNAME; brand colours, logo, favicon, support email. Modified 4 Aug 2026. https://help.gohighlevel.com/support/solutions/articles/155000000193-how-to-set-up-the-client-portal-. A unified portal adds billing and shared files under one login. https://help.gohighlevel.com/support/solutions/articles/155000008455-unified-client-portal-experience [unverified: read through a search excerpt only]
- **Paid extras around this:** branded client-portal app $49/mo per sub-account; white-label mobile app $497/mo; WordPress hosting from $10/mo per site. https://www.gohighlevel.com/pricing
- **Mobile app for the business's staff:** the HighLevel app is a core feature (pricing page above). A gray-label "LeadConnector" app and its features (conversations, calendars, contacts, POS, card scanner) are described at https://help.gohighlevel.com/support/solutions/articles/155000001702-mobile-apps-overview [unverified: page needs a login; read through a search excerpt only].
- **Sub-account users and roles:** each user is **Admin** or **User**; module- and action-level permissions (contacts, conversations, calendars, automation, payments, AI agents and more); **"Only Assigned Data"** limits a user to their own contacts, deals and appointments. Modified 6 Oct 2026. https://help.gohighlevel.com/support/solutions/articles/155000002544-user-roles-permissions-and-assigned-data-subaccount. Account-level users can be given several sub-accounts without agency access. https://help.gohighlevel.com/support/solutions/articles/48001153972-how-to-create-a-user-or-admin-to-manage-multiple-hl-locations-without-giving-them-agency-access-

---

## 7. Pricing model (read 2026-10-10)

| Plan | Monthly | Annual | Adds |
|---|---|---|---|
| Starter | $97 | $970 | 3 sub-accounts, all core features |
| Unlimited | $297 | $2,970 | unlimited sub-accounts, rebill phone and email at cost, basic API |
| Agency Pro | $497 | $4,970 | SaaS mode, automated sub-account creation, rebill with markup, advanced API |
| Enterprise | custom | custom | white-label mobile app and HIPAA included |
Source: https://www.gohighlevel.com/pricing (no "prices as of" date on the page; footer © 2026). The help-center pricing guide (modified 22 Aug 2026) gives the same $297/$497. https://help.gohighlevel.com/support/solutions/articles/155000001156-highlevel-pricing-guide

**Usage-based (all from the pricing guide above unless noted):**
- LC Phone: per-minute, per-segment and number fees (§1, §4); A2P fees (§2).
- LC Email $0.675/1,000; email validation $2.50/1,000.
- AI Employee: Pay-per-use (token cost, no monthly fee), Growth $50/mo per location, Unlimited $97/mo per location (unlimited Conversation, Voice, Reviews and Content AI, fair use); phone charges still apply to Voice AI calls. Agent Studio stays pay-per-use; Content AI pay-per-use $0.063/image and $0.0945/1,000 words. https://help.gohighlevel.com/support/solutions/articles/155000006652-ai-product-pricing [figures read through a search excerpt; plan prices confirmed on the pricing guide]
- WordPress hosting $10/mo (1 site), $220/mo (25), $497/mo (unlimited).
- WhatsApp $10/mo per sub-account plus Meta usage; workflow premium actions $0.01 per run, or Workflow Pro $10/$25/$50 tiers; dedicated email IP $59/mo; branded client-portal app $49/mo; HIPAA $297/mo; premium support $500/mo.

**Rebilling and SaaS mode:** the agency wallet pays all LC usage first; rebilling at cost on $297 and $497, with markup only on $497 (part of SaaS mode); AI rebilling only on $497; on $297, email rebilling is LC Email only at a fixed 1.05× (https://help.gohighlevel.com/support/solutions/articles/48001188579-email-re-billing-on-the-unlimited-297-2970-and-pro-497-4970-plans [unverified: search excerpt]). Sub-accounts are charged by the agency's own Stripe; no card on file means rebilling waits. SaaS v2 can bill clients through Stripe, NMI, Authorize.net or Square. "Rebilling" is being renamed "Usage-based Reselling". https://help.gohighlevel.com/support/solutions/articles/155000002095-rebilling-reselling-and-wallets-explained, https://help.gohighlevel.com/support/solutions/articles/155000001156-highlevel-pricing-guide, https://help.gohighlevel.com/support/solutions/articles/155000008015-getting-started-with-the-saas-configurator [the last one via search excerpt]

**Contrast with Trifecta's model:** GHL's margin engine is the wallet: it pays the provider and the agency marks the usage up. Trifecta's decision removes the wallet entirely: each client's Twilio, email sender and processor bill the client, Trifecta charges a flat package. The included-features list (§6) is the part to match one for one.

---

## Plan amendments (Tasks 25–29, 70, others)

Plan read: `C:\Users\Renan\Desktop\AI CRM Platform Automations\docs\superpowers\plans\2026-10-09-automation-engine.md`, connector table and Tasks 25–29, 70 only.

### Global rule to add (Global Constraints and the connector table header)
- **Client-owned providers:** every texting, email and payment provider a client uses is the client's own account, billed to the client by that provider. Trifecta holds no parent account for client traffic, keeps no wallets, meters no usage and adds no fee. Each client secret lives in Vault under a per-client name, is read only for the call that needs it, never logged, and is deleted on disconnect.
- Every connector card gains one plain line: who bills the client ("Billed by Twilio to your Twilio account"), so nobody expects a Trifecta usage bill.
- Connector table: Twilio row gate becomes "the client's own upgraded Twilio account; its brand and campaign (Trifecta's form submits or guides them)"; drop "Trifecta's profile, brand and campaign" and "per-client vetting" under Trifecta's account. Stripe Connect row adds "the client's own Stripe account; Trifecta takes no fee". GHL texting row adds "the client's GHL location must show its own approved campaign". Resend and Telnyx rows add "the client's own account and key".

### Task 25 (Stripe agency billing, dunning, Proposal pay)
- No structural change: this is Trifecta billing its own clients a flat package price from Trifecta's Stripe, which the decision allows.
- Add to Interfaces: agency subscription prices are flat package prices only; no metered prices and no usage lines (rule: Trifecta never resells usage).
- Add to the billing screen copy (our words): "Texts, calls and emails are billed to you by your own providers, not by us."
- Add a test: `a package price has no metered component` (fails if someone adds usage billing later).

### Task 26 (Stripe Connect for clients, overdue sweep, invoice chaser)
- State the money flow: charges are created **on the client's connected account** (direct charges with `Stripe-Account`), the client pays Stripe's fees, and **no `application_fee_amount`** is ever set. Add a test: `no Stripe create call carries an application fee`.
- Verify first gains: if OAuth for Standard accounts is no longer offered and the Accounts v2 path is used, configure the connected account so that **the account itself pays Stripe fees and has the full Stripe dashboard** (the controller properties), and record the exact settings. The plan's current "OAuth connects existing Standard accounts" stays the first choice; it matches GHL's single "Connect with Stripe" step (§5).
- Add disconnect handling: the `account.application.deauthorized` event (or the Accounts v2 equivalent, verify) marks the `stripe` connection `invalid`, holds payment steps with `CONNECTION_INVALID`, and tells the owner in one sentence. Add `disconnectStripe` (owner only).
- Keep: one Stripe account per client (same as GHL, §5). Payments and invoices stay available on every package: no package check in `startStripeConnect`.

### Task 27 (Twilio): replace subaccounts with the client's own account
- **Renan first:** drop the parent account, Trust Hub primary profile, parent API key and the `TWILIO_*` env vars for client traffic. Keep only a Twilio account for Trifecta's own alert client, connected through the same client flow. For tests, nothing (mock Twilio).
- **Verify first** changes to: (a) whether status and inbound callbacks for numbers in the client's account are signed with **that account's** Auth Token (expected yes); (b) that an API key cannot verify webhook signatures, so the Auth Token is needed anyway; (c) the Account resource fields `status` (`active`/`suspended`/`closed`) and `type` (`Trial`/`Full`); (d) the error code for an empty Twilio balance; (e) Messaging Service create with `InboundRequestUrl` and `StatusCallback`; (f) the `IncomingPhoneNumbers` list and attach-to-service calls.
- **Connect flow** `connectTwilio(input: { client_id, account_sid, auth_token })` (owner or admin, `requireClientAdmin` first): validate the format (`AC` + 32 hex), call `GET /Accounts/{sid}` with those credentials; refuse a `Trial` account ("Upgrade your Twilio account first: trial accounts cannot register for business texting") and a non-`active` one; store the token in Vault `twilio_token_<client id>`, the SID in `messaging_settings.twilio_account_sid` (unique with the Messaging Service SID, see open question 6); create a Messaging Service "Trifecta" in the client's account with our inbound and status URLs (`appUrl`, EF14) and save its SID. Same 2-click goal as Stripe: paste two values, press Connect.
- **Numbers:** two buttons. "Use a number I already have" lists the client's Twilio numbers and attaches the ticked ones to the service, warning in one line that the number's old texting setup stops. "Buy a number" (`buyNumber`, moved here from Task 29) buys in the client's area code **in the client's account** after an explicit confirm that shows Twilio's monthly price and says Twilio bills it.
- `twilioSender` sends with the client's SID and token from Vault (read per call), through the client's Messaging Service; everything else (at most once, `StatusCallback` with our message id only) unchanged.
- Status route: look up the client by `AccountSid`, verify with **that client's** token, then the existing `m` + `MessageSid` match. An unknown `AccountSid` → 403, nothing written.
- **Health:** a daily `PollSpec` reads the Account; 401, `suspended` or `closed` → connection `invalid`, steps held `CONNECTION_INVALID` (Task 9 pattern), card says what to fix. The empty-balance code from Verify first is a held step with "Add funds to your Twilio account", not a permanent failure.
- `disconnectTwilio`: deletes the Vault secret and the connection; tells the owner to rotate the Auth Token in Twilio. Messaging Service left in the client's account (their property).
- Remove "subaccount per client (1,000 by default)" from Used by; remove `client_billing` coupling; `messaging_settings` loses the subaccount column.
- Tests to add: `connect refuses a trial or suspended Twilio account`, `the auth token is stored in Vault and never returned or logged`, `a callback signed with another client's token is refused`, `a 401 from Twilio holds the step and marks the connection invalid`, `buying a number needs an explicit confirm`.

### Task 28 (inbound texts, STOP)
- Inbound route finds the client by `AccountSid` + `MessagingServiceSid` (not by subaccount SID) and verifies with that client's token.
- Verify first adds: whether Advanced Opt-Out is set **per Messaging Service**; `connectTwilio` then sets or reads it on the service it created, so `stop_confirmation` is decided per client from what is actually configured, not assumed.
- Add a test: `an inbound text to a number not on a Trifecta Messaging Service is ignored` (the client may run other apps on the same Twilio account).

### Task 29 (A2P): own-account registration with real help
- **Verify first** must answer one question before any build: can Trifecta, holding the client's own SID and token, create the client's **primary** customer profile, brand, Messaging Service link and campaign through the Trust Hub and Messaging APIs? Twilio's direct-customer guide is Console-driven and creates the primary profile in the Console (https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/direct-standard-onboarding); the ISV API path assigns a *secondary* profile to the ISV's own approved primary profile (https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/onboarding-isv-api), and whether that assignment works across a separately owned account is **[unverified]**.
- Build two submission modes from one form, chosen by that finding: **API mode** (Trifecta submits every step, as planned) and **guided mode** (Trifecta fills what the API allows and, for any Console-only step, shows the client the exact values from our form with a Copy button each and a "Done" tick; the daily poll then picks up the result). Store `a2p_registrations.mode`.
- Keep the one-page form; add, to match GHL (§2): the Tax-ID question first (Standard vs Sole Proprietor path); a **CP-575/147C upload that pre-fills legal name, EIN and address** (stored only as the extracted fields; the file is not kept); authorized-representative fields incl. job title and a business-domain email check; the EIN-under-15-days warning; DUNS refused.
- **Beat GHL** with checks before anything costs money:
  1. A pre-submit review that runs our own rules and names each problem in words: legal name/EIN shape, free-mail email, website reachable over https, privacy policy found, no "share with third parties" wording on it, opt-in text near a checkbox with frequency, rates, STOP and HELP, samples naming the business and containing opt-out text, no link shorteners or http links, description and samples not duplicated. Each rule maps to the carrier codes in §2 so a later rejection shows the same rule.
  2. **A free consent block** Trifecta generates for the client's website and for Trifecta-built forms and sites (they are included in every package): an unticked SMS checkbox, separate marketing and service boxes when both are used, the required disclosures, and a public page Trifecta hosts for the client showing the opt-in flow, so the "opt-in proof URL" always exists. (GHL's equivalent is a widget; ours is our own design and wording.)
  3. A **content-class gate** that refuses to submit use cases carriers never accept (credit repair 30950, loan marketing 30942, debt reduction 30949, third-party debt collection 30943, SHAFT) and explains why, instead of letting the client pay to be rejected; and a "direct lending" flag on the form so 30895 cannot happen.
  4. Fees shown before submit: "Twilio charges your account about $X once and $Y a month for this registration" (figures from Verify first, with the date checked), plus the line that a failed review still costs the one-time fee.
  5. Status in words on the card, with the carrier's code and our fix text side by side (GHL users ask for the code: §2 ideas board), "Fix and resubmit" reopening only the fields named, and a timeline line using Twilio's published ranges, not a promise.
  6. After approval: attach every Trifecta-managed number to the campaign automatically and show any number not attached.
- Statuses stored: brand `IN_REVIEW`/`APPROVED`/`FAILED`/`SUSPENDED`, campaign per Verify first; `a2p_status_set` unchanged.
- Toll-free verification: out of this task; see open question 9.
- `buyNumber` moves to Task 27 (see above).
- Tests to add: `the content-class gate refuses a credit-repair use case before any API call`, `the pre-submit review lists every failed rule`, `guided mode shows copy values for console-only steps and the poll completes the record`, `fees are shown before submit`.

### Task 70 (texting through the client's GHL account)
- Fits the decision as is (the client's own GHL account, billed by GHL). Two amendments:
  1. Replace "Trifecta is already A2P-approved on GoHighLevel" with "the client's GHL location shows an approved campaign". A brand and campaign belong to one business's EIN (§2), so Trifecta's own approval does not cover a client's location. `confirmGhlA2p` (or the poll) must be per client and must be true before gate 5 opens.
  2. Add to the F-rule-14 note: carriers refuse credit repair (30950) and loan marketing (30942) on every 10DLC provider, GHL included, and these are not resubmittable (§2). Status, document, stip and appointment texts must be registered as informational with the direct-lending flag where it applies. Counsel question F23 stays.

### Others
- **Task 21 (Gmail) and Task 53 (Microsoft 365):** already the client's own mailbox. Add a daily-volume note on the card (Workspace and Microsoft send caps: verify figures) and route bulk or workflow email to the client's own ESP when one is connected, mirroring GHL's split (one-to-one through the mailbox, workflows through the account's provider, §3).
- **Task 58 (Resend):** make it explicitly the client's own Resend account and API key (Vault), with Resend's DNS records shown with a Copy button each, a live DNS check, and a DMARC check that warns when the From domain is `p=reject`/`quarantine` and not aligned (the problem GHL documents in §3). Consider moving it into E4 so every client has a bulk sender without Trifecta reselling email (open question 8).
- **Task 59 (Telnyx):** the client's own Telnyx account and key; reuse Task 29's form and checks, with Telnyx's own registration API (verify).
- **Tasks 39–42 (Square, PayPal, Authorize.net, NMI):** already merchant-owned; add the "no Trifecta fee" test from Task 26 to each; note GHL's limits as a checklist only (NMI refunds and Apple/Google Pay, Square location mapping, Authorize.net US/AU/CA) (§5).
- **Task 30 (E4 gate):** run the SMS paths with a mock **client-owned** Twilio account (no parent account in the mocks).
- **Task 33 (AI step):** uses `ANTHROPIC_API_KEY` set by Renan, i.e. Trifecta pays for client AI usage. It is not resold per use, but it is usage Trifecta pays for: open question 15.
- **Task 82 (team alerts by text):** sends through the agency alert client's own Twilio, connected like any client.
- **Missing vs GHL:** no task covers calls (inbound/outbound, recording, voicemail, forwarding) or missed-call text-back; GHL ships them as core (§4). Open question 14.

---

## Open questions for Renan (each with a recommended default)

1. **What the client pastes for Twilio.** Default: **Account SID + Auth Token**, same as GHL. An API key adds nothing because webhook signatures can only be checked with the Auth Token.
2. **If Twilio does not let Trifecta file A2P by API inside a client-owned account.** Default: **guided mode**. The client does the Console-only steps with values Trifecta fills in, and Trifecta does the rest and polls. We do not ask clients to become Twilio subaccounts of Trifecta.
3. **Who pays A2P registration and monthly campaign fees.** Default: **the client's Twilio balance**, shown before submit. Trifecta does not front them.
4. **Buying numbers from inside Trifecta.** Default: **yes**, with an explicit confirm showing Twilio's price. Twilio bills the client's account.
5. **Numbers the client already uses elsewhere** (for example an old GHL or Twilio app). Default: attach only the numbers the client ticks, with a warning that their old texting setup stops.
6. **Two Trifecta clients sharing one Twilio account** (for example a business with several locations). Default: **allow**, one Messaging Service per Trifecta client, and route by Messaging Service SID.
7. **Twilio trial accounts.** Default: **refuse** with an upgrade message. Trial accounts cannot register for 10DLC.
8. **Email sender when a client has no provider connected.** Default: email steps stay blocked until the client connects Gmail/Microsoft 365 (one-to-one) or its own Resend (bulk). There is **no shared Trifecta sender**, because that would be resold usage. Move Task 58 into E4.
9. **Toll-free verification.** Default: **defer** until after 10DLC ships. Later it reuses the same form, because toll-free needs no EIN (useful for clients without one).
10. **Sole Proprietor brands.** Default: **support them** in the form, with a clear limit line (1 number, 3,000 texts a day).
11. **Stripe account type.** Default: **Standard via OAuth**. If only Accounts v2 is offered, the account pays its own fees and has the full dashboard.
12. **Funding and credit-repair texting.** Default: keep the four allowed content classes, registered as informational with the direct-lending flag, and keep F23 with counsel. Carriers reject credit repair and loan marketing on every provider.
13. **What "already A2P-approved on GoHighLevel" means in Task 70.** Default: each client's own GHL location must show its own approved campaign. Trifecta's approval does not carry over to a client.
14. **Calling and missed-call text-back.** Default: add one task after E4. It covers a voice webhook on the client's Twilio number, then a "missed call" event, then the text-back template, with forwarding and voicemail. Recording waits for counsel on consent notices.
15. **AI usage cost (Task 33).** Default: keep Trifecta's key and the monthly cap as an included package feature, not billed per use. Offer bring-your-own key later only if a client asks.
16. **Client credentials after disconnect.** Default: delete them from Vault at once, log it, and tell the owner to rotate the token at the provider.
