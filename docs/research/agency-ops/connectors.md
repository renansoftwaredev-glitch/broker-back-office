# Trifecta connector research (agency and client integrations)

Checked 2026-10-08. US market. Purpose: a ranked, fact-checked connector list that a spec can build from. Trifecta stack: Next.js on Vercel, Supabase (Postgres). A GoHighLevel (GHL) API v2 connector exists already.

## How to read this file

- Facts come from the provider's own docs or pricing pages (URLs in "Sources", tagged by ID such as [G1]).
- No mark = read from the fetched official page. The fetch tool returns a model-written summary of the page, not raw HTML, so re-check any number before it freezes into a spec.
- **†** = seen only in a search-result excerpt from the official domain. The full page could not be fetched or did not show it.
- **unverified** = not found on an official page in this pass.
- Blocked pages (HTTP 403 or 429) were not bypassed. They are listed in "Sources".
- Effort S/M/L is an **assumption**, not a measured estimate. S = one webhook route or API-key module. M = OAuth, token storage, sync job and webhook handler. L = multi-step compliance onboarding, partner program, or a large object model.
- Agency value (A) and client value (C), each 0 to 5, are **assumptions** (judgement). V = A + C. Score = V / effort points (S=1, M=2, L=3).
- Compliance context (TCPA, consent, HIPAA vendor table, PCI) already lives in `docs/research/cross-cutting/compliance-and-hosting.md` [I1]. This file does not repeat it.

## Ranked summary

Rows are ordered by Score. Rows with V below 5 sit at the bottom whatever their Score. "Gate" is the approval or account step that sets the calendar, not the code.

| Rank | Connector | A | C | Effort (assumption) | Score | Gate / lead time | Tier |
|---|---|---|---|---|---|---|---|
| 1 | Generic inbound and outbound webhooks | 5 | 4 | S | 9.0 | none | 1 |
| 2 | Google Ads lead-form webhook (recipe on #1) | 3 | 4 | S | 7.0 | none (key per form) | 1 |
| 3 | Zapier / Make / n8n (via #1 plus templates) | 3 | 3 | S | 6.0 | none for webhook use; native Zapier app has public-listing rules | 1 |
| 4 | Slack alerts (v1 through an incoming-webhook URL on #1) | 4 | 2 | S | 6.0 | none | 1 |
| 5 | Calendly (agency's own bookings into the CRM) | 3 | 2 | S | 5.0 | webhooks need a paid Calendly plan | 2 |
| 6 | Clio Grow lead inbox (push leads only) | 2 | 3 | S | 5.0 | client supplies inbox token | 2 |
| 7 | Stripe (Billing/Invoicing for agency, Connect Standard OAuth for clients) | 5 | 4 | M | 4.5 | none documented; platform profile setup | 1 |
| 8 | Google Calendar plus Gmail send-only | 4 | 5 | M | 4.5 | OAuth verification, sensitive scopes: 3 to 10 business days | 1 |
| 9 | Google Business Profile (reviews, notifications) | 4 | 5 | M | 4.5 | access request form; profile verified 60+ days | 1 |
| 10 | CallRail (call and form tracking) | 4 | 4 | M | 4.0 | none for API key | 2 |
| 11 | Meta Lead Ads (native) | 4 | 4 | M | 4.0 | App Review plus Business Verification | 2 |
| 12 | AI voice: Retell or Vapi | 3 | 5 | M | 4.0 | none; depends on phone numbers | 2 |
| 13 | E-sign: BoldSign first | 4 | 4 | M | 4.0 | none | 2 |
| 14 | Transactional email: Resend (or Postmark) | 4 | 4 | M | 4.0 | per-client DNS (SPF/DKIM) | 2 |
| 15 | DocuSign | 3 | 4 | M | 3.5 | Go-Live review, up to 3 business days | 3 |
| 16 | Twilio SMS plus A2P 10DLC ISV API (Voice later) | 5 | 5 | L | 3.3 | brand and campaign registration per client | 1 (see note) |
| 17 | Jobber | 2 | 4 | M | 3.0 | review only above 5 paying accounts | 3 |
| 18 | Microsoft 365 Outlook (Graph) | 2 | 4 | M | 3.0 | publisher verification (free) | 3 |
| 19 | Dropbox Sign | 3 | 3 | M | 3.0 | app approval for embedded and OAuth | 3 |
| 20 | PandaDoc | 3 | 3 | M | 3.0 | none | 3 |
| 21 | Google Ads API (reporting, Local Services leads) | 5 | 3 | L | 2.7 | developer token: Basic automated, Standard about 10 business days | 3 |
| 22 | Gmail read/modify (restricted scopes) | 4 | 4 | L | 2.7 | restricted verification plus annual CASA | 3 |
| 23 | Telnyx | 2 | 3 | M | 2.5 | 10DLC carrier review | 3 |
| 24 | Housecall Pro | 2 | 3 | M | 2.5 | client needs MAX plan; OAuth only for partners | 3 |
| 25 | QuickBooks Online | 3 | 4 | L | 2.3 | self-attested questionnaire; Intuit tiers | 3 |
| 26 | ServiceTitan | 3 | 4 | L | 2.3 | partner program; Leads platform needs ST setup | 3 |
| 27 | Clio Manage | 2 | 4 | L | 2.0 | developer application review | 3 |
| 28 | Google Drive (`drive.file` scope) | 2 | 2 | S | 4.0 (V=4) | none | 4 |
| 29 | Cal.com | 2 | 1 | M | 1.5 (V=3) | OAuth client admin review | 4 |
| 30 | Xero | 1 | 1 | L | 0.7 (V=2) | certification | 4 |

Note on Twilio: the ratio understates it. Text-back, appointment reminders, review requests and AI voice all need a sender, and 10DLC registration has the longest external wait. It goes in the first five.

## Recommended first 5 (build order)

1. **Generic webhooks, with three recipes (Google Ads lead forms, Slack incoming webhook, Zapier/Make/n8n).** Rank 1, no approval, S effort. One signed ingress route (Standard Webhooks headers, HMAC, event-ID dedupe) is where every later connector's events land. It also covers lead intake from Google Ads, Meta (through Zapier) and field-service tools until their native connectors clear review.
2. **Stripe.** The agency bills its clients with Billing or Invoicing (0.7% pay-as-you-go or 0.4% per paid invoice [ST4]). Clients connect their own Standard account over OAuth for payment links and invoices. No app review is documented for Standard OAuth. Payment Links are included with Payments and keep card data off Trifecta (SAQ A per [I1] section 8).
3. **Google Calendar plus Gmail send-only, one OAuth app.** `gmail.send` is Sensitive, not Restricted [G4], so Trifecta avoids the annual CASA assessment. Calendar and `gmail.send` give booking and "send from the owner's address". Start verification on day 1: an unverified app is capped at 100 new users for the life of the project [G9]. Gmail read/modify waits.
4. **Twilio SMS plus A2P 10DLC ISV API.** Highest value (10/10) and the dependency for text-back, reminders, review requests and AI voice. The ISV model is a Secondary Customer Profile, Brand and Campaign per client [T3]. Start registration in week 0: the wait is outside Trifecta's control.
5. **Google Business Profile.** Review monitoring and replies are the clearest ROI proof for HVAC, plumbing, roofing and law clients. Access needs a request form and a profile verified for 60+ days [B1]; start the request in week 0. Without approval the project quota is 0 QPM; with approval it is 300 QPM [B1].

Not in the first five: Meta Lead Ads (App Review plus Business Verification; Zapier or webhooks bridge it), AI voice (needs Twilio numbers first; pilot Retell), e-sign (decide after the Proposal Generator scope), transactional email (per-client DNS), CallRail.

### Start the clocks in week 0

| Item | Who approves | Documented time |
|---|---|---|
| Google OAuth verification, sensitive scopes (Calendar, `gmail.send`) | Google | 3 to 5 business days [G8] or 10 business days [G9]; brand verification 2 to 3 business days [G7] |
| Twilio brand and campaign registration, per client | The Campaign Registry via Twilio | unverified (not on fetched Twilio pages); Telnyx quotes about 72 business hours for carrier review † [TL3] |
| Google Business Profile API access | Google | "14 days" † [B2]; the fetched page gives no time |
| Meta App Review and Business Verification | Meta | App Review about 24 hours, verification up to 14 business days † |
| Intuit questionnaire (only if QBO is built) | Intuit | unverified |

## Shared build notes

- **Subscription renewal jobs** (use the existing pg_cron worker):

| Source | Renewal rule |
|---|---|
| Gmail `users.watch` | call at least every 7 days; Google recommends daily [G6] |
| Google Calendar watch channels | no automatic renewal [G2] |
| Microsoft Graph Outlook subscriptions | 10,080 minutes max; 1,440 minutes with resource data [M2] |
| Clio webhooks | 3 days default, 31 days max † [CL5] |
| Stripe, Meta leadgen, Calendly, Cal.com | no expiry found in the pages read |

- **Raw body for signature checks.** Stripe verifies against the raw request body; frameworks that re-serialise JSON break it [ST2]. Apply the same rule to every HMAC webhook.
- **Idempotency.** Stripe can deliver an event more than once and out of order [ST2]. Google Ads says a lead is "not guaranteed to be delivered exactly once" and gives `lead_id` for dedupe [GA2]. Retell advises event type plus call ID [R2].
- **Per-tenant isolation.** Twilio subaccounts default to 1,000 per parent † [T7]; Telnyx managed accounts have their own keys and balance † .
- **Compliance.** PHI never goes through email vendors or SMS (see [I1] sections 1, 2, 6, 8).

---

# Connector sections

Format per section: purpose, API and auth, approval, webhooks, rate limits, pricing, data protection, effort.

## 1. Generic inbound and outbound webhooks

- **Purpose.** Agency: alerts to Slack, automation hand-offs to Zapier/Make/n8n, intake from landing-page forms. Clients: lead forms, Google Ads lead forms, field-service tools that can only POST.
- **Spec to follow.** Standard Webhooks: headers `webhook-id`, `webhook-timestamp`, `webhook-signature`; HMAC-SHA256 (symmetric) or ed25519 (asymmetric); retries "spanning multiple days, with exponential backoff" plus jitter; verify the timestamp against a tolerance window (no value mandated) [SW1].
- **Provider patterns Trifecta must accept inbound.**
  - Stripe: `Stripe-Signature` with timestamp and `v1` HMAC-SHA256; library default tolerance 5 minutes; return 2xx before heavy work [ST2].
  - Calendly: `Calendly-Webhook-Signature` `t=...,v1=...` HMAC-SHA256; 3-minute tolerance recommended [CA5].
  - Cal.com: `x-cal-signature-256` HMAC-SHA256 [CC2].
  - Twilio: `X-Twilio-Signature`, HMAC-SHA1 over auth token, URL and parameters [T6].
  - Retell: `x-retell-signature` with the API key [R2]. Telnyx: ed25519 [TL2]. QuickBooks: `intuit-signature`, HMAC-SHA256 with the verifier token [Q3].
- **Approval.** None. **Rate limits and pricing.** Ours; Vercel function cost is unverified.
- **Data protection.** Verify signature before parsing. Log event IDs, not bodies. Do not accept PHI.
- **Effort.** S (assumption).

## 2. Google Ads lead-form webhook

- **Purpose.** Agency: pipe client Google Ads leads into the CRM within seconds. Clients: speed-to-lead.
- **Mechanism.** Per lead form, set a webhook URL and key in Google Ads; Google sends an HTTP POST immediately on submit, with a "Send test data" button [GA5 †]. Body fields: `lead_id`, `google_key`, `form_id`, `user_column_data` (array of `column_id` and `string_value`). Reply 200 on success; 4xx is non-retryable; 5xx is retryable. Ignore unknown fields (Google may add optional ones) [GA2].
- **Retention.** Google Ads stores leads for 60 days; CSV download covers 30 days [GA4].
- **Approval.** None. **Pricing.** No fee stated: unverified.
- **Data protection.** Validate `google_key`. Dedupe on `lead_id`. Leads hold PII; apply the consent ledger from [I1].
- **Effort.** S (assumption), a route on top of #1.

## 3. Zapier, Make, n8n

- **Purpose.** Catch-all for tools Trifecta has no native connector for. Agency: ops glue. Clients: their own stack.
- **Zapier.** A private (invite-only) integration needs no formal review and is allowed indefinitely; publishing to the public App Directory needs HTTPS everywhere, a tested trigger/action set, a non-expiring test account, and an admin with a company-domain email [Z1]. Review time and minimum users: not stated, unverified. Webhooks-based connections are paid-plan only: Free is $0 for 100 tasks/month; Pro from $19.99/month (annual price) for 750 tasks; Team from $69/month for 2,000 tasks [Z2].
- **Make.** Free $0, 1,000 credits/month, 2 active scenarios, 15-minute minimum interval, no API access. Core $12/month, Pro $21/month, Teams $38/month (10k credits each); API access from Core [MK1]. Native Make app review process: unverified.
- **n8n.** Cloud Starter 20 EUR/month (annual) for 2.5K executions, Pro 50 EUR/month for 10K, Business 667 EUR/month for 40K (self-hosted only). Community Edition is under the Sustainable Use License, which restricts commercial use [N1]. Read the licence before embedding n8n in a paid product.
- **Data protection.** Zapier, Make and n8n relay client PII: list them as sub-processors. HIPAA status: unverified.
- **Effort.** S for "webhook plus templates" (assumption). A native Zapier app is M.

## 4. Slack

- **Purpose.** Agency: new-lead, payment-failed and missed-call alerts to the team. Clients: alerts to their own workspace.
- **API and auth.** Incoming webhook: "a unique URL to which you send a JSON payload". During the OAuth install flow, request the `incoming-webhook` scope and the response returns the URL [SL4]. Full Web API with OAuth is the second step.
- **Approval.** Marketplace listing needs at least 10 active workspaces and 10 weekly active users; review time unverified [SL2]. Marketplace review also checks TLS 1.2+, token storage and request verification [SL2].
- **Webhooks and rate limits.** Web API tiers: Tier 1 1+ per minute, Tier 2 20+, Tier 3 50+, Tier 4 100+. `chat.postMessage`: about 1 message per second per channel. Since 2025-05-29, new commercially distributed apps outside the Marketplace face limits on `conversations.history` and `conversations.replies` [SL1]. Posting alerts does not use those methods.
- **Pricing.** API: no fee found. Slack plans: Free (90-day history, up to 10 app integrations), Pro $8.75/month, Business+ $18/month [SL3]. A client on Free can hit the 10-integration cap.
- **Data protection.** Alerts should carry names and links, not full message bodies.
- **Effort.** S for webhook alerts; M for a full OAuth app (assumption).

## 5. Calendly

- **Purpose.** Agency: sales and onboarding calls booked on Calendly create a contact and an opportunity. Clients: lower value if Trifecta ships its own booking.
- **API and auth.** API v2; personal access tokens and OAuth 2.1 † [CA6]. The developer FAQ says GET and POST requests work on any plan including Free, with a few Enterprise-only endpoints [CA3]; webhooks need Professional, Standard, Standard Plus, Teams, Teams Plus or Enterprise [CA2].
- **Webhooks.** Subscribable: `invitee.created`, `invitee.canceled`, `routing_form_submission.created`. Scopes: `user` or `organization`; routing-form events need `organization` [CA4]. Signed with HMAC-SHA256 [CA5].
- **Rate limits.** Unverified (the rate-limit page did not return numbers).
- **Pricing.** Free $0; Standard $10/seat/month; Teams $16/seat/month; Enterprise from $15k/year (pricing page figures) [CA1]. The API itself has no separate fee in the pages read.
- **Approval.** OAuth app registration and public-app review: unverified.
- **Data protection.** Invitee PII. Enterprise has delete-invitee-data endpoints [CA2].
- **Effort.** S with a personal access token on the agency account (assumption); M as a multi-tenant OAuth app.

## 6. Cal.com

- **Purpose.** Open-source scheduling alternative. Low value here.
- **API and auth.** API v2: OAuth, API key, and a deprecated Platform method [CC1]. OAuth clients are created in `pending` status and reviewed by a Cal.com admin; access tokens last 30 minutes; up to 10 redirect URIs [CC4].
- **Webhooks.** 23 trigger events including `BOOKING_CREATED`, `BOOKING_CANCELLED`, `BOOKING_RESCHEDULED`, `BOOKING_PAID`, `MEETING_ENDED`, `FORM_SUBMITTED`; HMAC-SHA256 in `x-cal-signature-256` [CC2]. Standard-delivery retries: not stated.
- **Rate limits.** API key 120 requests/minute, raisable to 200; "800 requests per minute ... may involve extra charges" [CC1].
- **Pricing.** Free $0 (webhooks included), Teams $12/user/month, Organizations $28/user/month (yearly billing), Enterprise custom [CC3]. The pricing page lists "Custom APIs" under Teams, so whether the free tier gets API access is unverified.
- **Effort.** M (assumption). Rank 29.

## 7. Stripe (Billing, Invoicing, Connect)

- **Purpose.** Agency: bill clients (subscriptions, setup fees, invoices) and read payment status. Clients: take deposits and invoice payments, payment links in SMS.
- **API and auth.** Secret-key API. For client accounts, Connect OAuth on Standard accounts: `GET connect.stripe.com/oauth/authorize`, then `POST /oauth/token`. The authorisation code is single-use and expires in 5 minutes. The returned `access_token` and `refresh_token` are deprecated; call with the platform key plus the `Stripe-Account` header. Live redirect URIs must be HTTPS. `read_write` OAuth cannot connect accounts controlled by another platform (since June 2021). Data created for a Standard account is visible on its own Stripe account [ST5].
- **Approval.** No app review documented for Standard OAuth. Platform-profile steps (business name, icon, brand colour) appear in Stripe's embedded Connect guide †. Time: unverified.
- **Webhooks.** HTTPS event destinations, up to 16. Scope `@self` for the platform account, `@accounts` for connected accounts. Retries for up to 3 days with exponential backoff in live mode; sandbox retries 3 times over a few hours. Order is not guaranteed; duplicates happen; verify `Stripe-Signature` on the raw body [ST2].
- **Rate limits.** Live 100 requests/second, sandbox 25; individual endpoints 25/second; Search 20 reads/second; Connect: create 30 accounts/second live. Read allocation: 500 read requests per transaction on a rolling 30 days, minimum 10,000 reads/month per account; Connect platforms get a separate allocation across connected accounts; write requests have no allocation. Limit increases: contact support 6 weeks ahead for large ones [ST1].
- **Pricing.** Card 2.9% + 30 cents domestic. Billing: from $620/month on a 1-year contract, or 0.7% of Billing volume pay-as-you-go. Invoicing 0.4% per paid invoice. ACH Direct Debit 0.8%, $5 cap. Payment Links included with Payments [ST4]. Connect, "Stripe handles pricing": no platform or payout fees. "You handle pricing": $2 per monthly active account plus 0.25% + 25 cents per payout; 1099 e-file $2.99 federal, $1.49 state [ST3].
- **Data protection.** Card data stays with Stripe when Trifecta uses Checkout or Payment Links (SAQ A) and AI agents never collect card numbers ([I1] section 8). Stripe's own PCI pages were not fetched in this pass.
- **Effort.** M (assumption): agency Billing/Invoicing first, Connect OAuth second.

## 8. Google Calendar

- **Purpose.** Agency: discovery-call and onboarding scheduling, availability. Clients: estimate and consultation booking, two-way sync with the owner's calendar, reminders.
- **API and auth.** OAuth 2.0. The scopes page lists 17 scopes, among them `calendar`, `calendar.readonly`, `calendar.events`, `calendar.calendarlist.readonly`, `calendar.freebusy`. It shows no sensitivity column [G3]. Whether each is Sensitive: unverified; read it in the Cloud Console consent-screen scope picker. Use the narrowest scope (`calendar.events` or `freebusy`).
- **Approval.** If any scope is Sensitive: brand verification 2 to 3 business days [G7]; sensitive-scope review "3-5 business days" [G8] versus "10 Business days" in Google's FAQ [G9]. Needs a demo video, a privacy policy on the app's domain, and domain ownership in Search Console [G8]. Unverified apps: 100 new users over the lifetime of the project; the cap cannot be reset [G9].
- **Webhooks.** Yes, push notifications on Acl, CalendarList, Events, Settings. No message body; no event data. No automatic renewal; call `watch` again before expiry. "Notifications are not 100% reliable." One subscription per calendar. Valid HTTPS certificate required [G2]. Pair with a periodic sync.
- **Rate limits.** 10,000 requests/minute per project; 600/minute per user per project; threshold of 1,000,000 requests/day per project "before charges apply". Errors 403 or 429 `usageLimits`; use truncated exponential backoff [G1].
- **Pricing.** No per-call price on the quota page. Price above the daily threshold: unverified.
- **Data protection.** Calendar data is personal data under Google's API user-data policy; sensitive-scope apps are not required to do CASA (CASA applies to Restricted scopes) [G7].
- **Effort.** M (assumption).

## 9. Gmail

- **Purpose.** Agency: send proposals and onboarding mail from the agency address. Clients: send from the owner's address so replies thread; later, two-way inbox sync.
- **Scopes.** `gmail.send` is **Sensitive**. `gmail.readonly`, `gmail.modify`, `gmail.compose`, `gmail.metadata`, `gmail.insert`, `mail.google.com` are **Restricted** [G4]. Note that `gmail.metadata` is also Restricted.
- **Approval.** Restricted scope: verification plus a security assessment by a Google-empanelled assessor; the framework is the App Defense Alliance CASA; levels are AL1 and AL2, assigned from user count, scopes and other signals; the assessor issues a Letter of Validation [G10]. Re-verify and re-assess at least every 12 months after the Letter of Assessment approval date [G7]. A CASA must be submitted within 30 days of initiation [G16]. Google lists restricted verification at "6 weeks" (estimate, not guaranteed) [G9]. Cost: Google charges nothing; the fee is agreed between developer and assessor [G9, G15]; the amount is unverified (a figure of $500 to $4,500 appeared in a search excerpt with no official page behind it).
- **Webhooks.** Cloud Pub/Sub via `users.watch`. Call at least every 7 days (daily recommended). Max one notification per second per watched user; extras are dropped. Payload is only `emailAddress` and `historyId`; follow with `history.list` [G6].
- **Rate limits.** 1,200,000 quota units/minute per project; 6,000/minute per user. Costs: `messages.send` 100, `messages.get` 20, `messages.list` 5, `watch` 100, `history.list` 2. 80,000,000 units/day before charges apply [G5]. Sending cap, Workspace: 2,000 messages/day per user (500 on trial), 2,000 recipients per message with at most 500 external [G14]. Consumer Gmail cap: unverified.
- **Pricing.** Unverified beyond the quota thresholds.
- **Data protection.** Restricted-scope data triggers annual CASA when stored on a server. Email bodies can hold PHI and privileged law-firm material. Do not index bodies for AI without a purpose statement in the consent screen.
- **Effort.** M for send-only (assumption). L for read/sync with CASA. Recommend send-only now.

## 10. Google Drive

- **Purpose.** Store proposals, contracts and reports in the client's Drive. Low value.
- **Scopes.** `drive.file` and `drive.appdata` are non-sensitive (basic verification only). `drive`, `drive.readonly`, `drive.metadata.readonly` are restricted [G12]. Use `drive.file` with the Picker.
- **Rate limits.** 1,000,000 quota units/minute per project; 325,000/minute per user; 400,000,000 units/day before charges. Costs: `files.get` 5, `files.list` 100, download 200, update 50. Upload cap 750 GB/day per user [G13].
- **Webhooks.** Drive push notifications: not fetched, unverified.
- **Effort.** S (assumption). Rank 28.

## 11. Microsoft 365 Outlook (Microsoft Graph)

- **Purpose.** Clients on Microsoft 365 (law firms are the likely case; this is an assumption): calendar and mail sync. Agency: low.
- **API and auth.** Graph, OAuth 2.0 through Entra app registration. `Calendars.ReadWrite` exists as application (admin consent required) and delegated (admin consent **not** required) [M5]. Consent for `Mail.Send` and `Mail.ReadWrite`: not seen, unverified.
- **Approval.** Publisher verification is free, needs a verified Microsoft AI Cloud Partner Program account tied to the app tenant, and "can be verified in minutes" for developers who already meet the prerequisites [M4]. If risk-based step-up consent is enabled in a customer tenant, users cannot consent to most multitenant apps that are not publisher verified [M4]. Microsoft 365 App Certification is separate and optional [M4].
- **Webhooks.** Yes (change notifications) for Outlook message, event and contact. Delivery by webhook, Event Hubs or Event Grid. Max subscription life 10,080 minutes (under 7 days); 1,440 minutes with resource data. Up to 1,000 active subscriptions per mailbox across all apps. Latency: messages average under 1 minute, max 3 minutes. Lifecycle notifications warn of missed events [M1, M2].
- **Rate limits.** Outlook service: 10,000 requests per 10 minutes, 4 concurrent requests, 150 MB uploads per 5 minutes, per app and mailbox † [M3]. Exchange Online sending: 10,000 recipients/day and 30 messages/minute per mailbox; the service is not suited to bulk mail [M6].
- **Pricing.** No Graph API fee found: unverified.
- **Data protection.** Tenant admins control consent; publisher verification affects what users see.
- **Effort.** M (assumption).

## 12. Twilio (SMS, Voice, A2P 10DLC registration)

- **Purpose.** Agency: client onboarding including 10DLC, shared sender infrastructure. Clients: missed-call text-back, speed-to-lead, reminders, review requests, voice.
- **API and auth.** REST API. Account credentials and API keys: unverified in this pass. Subaccounts per client: 1,000 per parent by default, raisable by support † [T7].
- **10DLC through the API (ISV).** Steps: Secondary Customer Profile (TrustHub API), Brand Registration to The Campaign Registry (TCR), Messaging Service, Campaign/Use Case. The Secondary Profile need not be approved before the next steps [T3]. Customer types: Direct Brand (needs a Tax ID), ISV, Sole Proprietor. Daily volume: Sole Proprietor about 3,000 SMS/day across carriers; Low-Volume Standard about 6,000/day (200,000 for Russell 3000 companies); Standard 2,000+ and up to unlimited by Trust Score [T2]. Brand-data intake and error 30034 for unregistered traffic: see [I1] section 2.
- **Approval time.** Not stated on the fetched Twilio pages: unverified. [I1] already lists "10DLC vetting timelines" as a gap.
- **Webhooks.** Inbound-message and status-callback events: names not fetched, unverified. Signature: `X-Twilio-Signature`, HMAC-SHA1; HTTPS with a non-self-signed certificate [T6].
- **Rate limits.** REST API concurrency limit; over it returns 429. Throughput per campaign shared across its numbers: Trust Score 75 to 100: 225 MPS total toward major US networks (75 per carrier); 50 to 74: 120 MPS total (40 per carrier) † [T5]. Exact REST concurrency number: unverified.
- **Pricing.** SMS $0.0083 per segment outbound and inbound, plus carrier fees of $0.0035 to $0.0045 depending on carrier; local number $1.15/month; toll-free $2.15/month [T1]. 10DLC †: brand $4.50 one-time (Sole Prop, Low-Volume Standard), $46 for Standard including secondary vetting; campaign vetting $15, non-refundable; monthly campaign $2 (Sole Prop), $10 (Standard), $1.50 (low-volume mixed), $3 (charity), $5 (emergency) [T4]. [I1] records the same figures ($41.50 standard vetting plus $4.50).
- **Data protection.** Twilio signs a BAA for HIPAA-eligible products (Programmable Messaging SMS/MMS, Voice, Elastic SIP, Conversations, Sync and others) †. [I1] records the BAA as Security or Enterprise Edition through sales and flags a conflict with the Editions page. TCPA, consent and send-time guards: [I1] section 3.
- **Effort.** L (assumption): messaging core is M; per-client 10DLC onboarding wizard and status tracking make it L.

## 13. Telnyx

- **Purpose.** Lower-cost alternative sender. Value only if unit cost matters.
- **API and auth.** Bearer API-key REST API; webhooks verified with ed25519 [TL2]. Managed Accounts: each is an independent Telnyx organisation with its own balance, API keys, usage and settings, overseen by a manager account †.
- **Approval.** 10DLC brand and campaign through portal or API †. Telnyx approval 24 to 48 hours; carrier review about 72 business hours after hand-off †.
- **Rate limits.** General docs state limits exist and vary by product with 429 on excess; no number on that page [TL6]. SMS default 50 messages/second per account, MMS 15 † [TL4].
- **Pricing.** US SMS $0.004 per message part, outbound and inbound, plus carrier fees; local number $1.00/month [TL1]. 10DLC brand $4.50; campaign review $15 (carrier pass-through); monthly $1.50 low-volume mixed, $10 standard, $3 charity, $5 emergency; billed for 3 months initially [TL3].
- **Data protection.** Telnyx marketing pages say a BAA is available on every plan and cite the HIPAA conduit exception for SMS †. Legal terms not verified. [I1] has no Telnyx row.
- **Effort.** M (assumption), cheap once a messaging-provider interface exists.

## 14. AI voice: Vapi and Retell

- **Purpose.** AI receptionist and after-hours answering for HVAC, plumbing, roofing and law. Client value is high; the agency resells.
- **Vapi.**
  - Pricing [V1]: $0.05/minute platform fee on usage-only; Core $29/month; Pro from $999/month (10% of Vapi hosting fee); HIPAA add-on $2,000/month; included concurrency 4 to 30 by plan, extra $10 per line per month; 2 to 10 organisations included, extra $20 each. Default concurrency 10 † [V3] (conflicts with the pricing page range).
  - Webhooks ("server messages") [V2]: `assistant-request`, `tool-calls`, `transfer-destination-request`, `knowledge-base-request`, `status-update`, `end-of-call-report`, `hang`, `conversation-update`, `transcript`, `speech-update`, `model-output`, `transfer-update`, `user-interrupted` and more. How the server URL is authenticated: not found, unverified. API auth and request rate limits: unverified.
- **Retell.**
  - Pricing [R1]: $0.07 to $0.31 per minute; 20 concurrent calls included, extra $8 per concurrency per month; Retell phone numbers $2/month, verified numbers $10/month; Knowledge Base +$0.005/minute; PII removal +$0.01/minute. The pricing page says "Custom BAA" for Enterprise; [I1] says the BAA is self-serve on every account (source: Retell blog). Conflict: confirm before selling to a health client. Not needed for HVAC, plumbing, roofing or law.
  - Webhooks [R2]: `call_started`, `call_ended`, `call_analyzed`, `transcript_updated`, `transfer_started`, `transfer_bridged`, `transfer_cancelled`, `transfer_ended`. Signature: `x-retell-signature` plus API key. 10-second timeout; retried up to 3 times.
  - Concurrency: 20 default on Pay-As-You-Go; burst up to the lower of 3x the limit or limit + 300, at +$0.10/minute for the whole call [R3]. REST limits †: call creation 1,000 per 10 seconds, list endpoints 30 per 10 seconds, other endpoints 100 per 10 seconds.
- **Approval.** None for either. AI-disclosure and call-recording rules: [I1] sections 4 and 5.
- **Data protection.** Recordings and transcripts hold PII. Law-firm calls may be privileged.
- **Effort.** M (assumption). Pick one vendor first; Retell documents webhook signing and per-minute pricing without a platform fee, so start there and keep the call-event table vendor-neutral.

## 15. DocuSign

- **Purpose.** Agency: signed proposals and service agreements. Clients: roofing contracts, law engagement letters.
- **API and auth.** eSignature REST API, OAuth 2.0 † [D2].
- **Approval.** Go-Live moves an integration key from demo to production: the last 20 API calls on that key must succeed (login, `getUserInfo` and web-app activity do not count); needs OAuth 2.0, a paid production account and admin access. Promotion takes "a few minutes, up to three business days" † [D2].
- **Webhooks.** Connect. Account-level Connect configurations are available only on some plans; envelope-level webhooks work on all account types †. Recreate Connect configurations in production [D4 †].
- **Rate limits.** Default 3,000 calls/hour per account across all integrations; 30-second burst of 200 calls in demo, 500 in production † [D3].
- **Pricing (Developer plans)** [D1]: Starter $50/month ($600/year), 40 envelopes/month; Intermediate $300/month, 100; Advanced $480/month, 100+ with PowerForms, Bulk Send; Enhanced custom, 5-user minimum, the only tier the page shows with embedded signing. Confirm that embedded-signing claim before building.
- **Data protection.** Signed documents hold PII and, for law, privileged content. Certifications: not fetched, unverified.
- **Effort.** M (assumption).

## 16. Dropbox Sign

- **API and auth.** API apps with a client ID; OAuth flow optional †.
- **Approval.** Production use of Embedded Signing, Embedded Requesting and Embedded Templates needs app approval (Self Publish or Support Assisted). Any app using Dropbox Sign OAuth must go through Support Assisted approval. Test mode works without approval † [DS2]. Time: unverified.
- **Webhooks.** App callbacks such as `signature_request_signed`, `signature_request_downloadable` †.
- **Rate limits.** Standard endpoints 100/minute, high-tier endpoints 25/minute, test mode 10/minute; account-level † [DS3].
- **Pricing** [DS1]: Test mode free; Essentials $75/month ($900/year), 50+ signature requests; Standard $250/month ($3,000/year), 100+; Premium by quote. The fetched page lists embedded signing and bulk send under Essentials and Standard; a search excerpt puts embedded signing in Standard. Conflict: confirm with Dropbox Sign.
- **Effort.** M (assumption). Rank 19.

## 17. BoldSign

- **Pricing** [BS1]: "Enterprise API" at $0.75 per envelope, minimum $30/month, includes 40 envelopes. Free sandbox with full API access. Embedded requesting, signing, templates and custom branding listed. Webhooks and live production are exclusive to this API plan.
- **Rate limits.** Production 2,000 requests/hour per account; sandbox 50/hour; same for API keys and OAuth †. 429 with `Retry-After` [BS2].
- **Webhooks.** App-level (documents sent through one OAuth app) and account-level (all documents). Events such as document signed and declined †.
- **Approval.** None found.
- **Data protection.** Certifications not fetched: unverified.
- **Effort.** M (assumption). Lowest entry cost of the e-sign options: choose first.

## 18. PandaDoc

- **Pricing** †: Free $0 (API included as of June 2026 according to PandaDoc's blog), API Developer plan $40/month, Enterprise custom. Direct fetch of the API pricing page returned HTTP 429, so these figures come from search excerpts [P1].
- **Keys and limits** †: sandbox key limited to 10 requests/minute per endpoint, with watermarked PDFs; production key 100 requests/minute [P2].
- **Webhooks** †: optional; some plans need Usage Credits.
- **Approval.** None found.
- **Fit.** Overlaps with a Trifecta Proposal Generator; build only if clients ask.
- **Effort.** M (assumption).

## 19. ServiceTitan

- **Purpose.** HVAC and plumbing clients' system of record. Agency: book jobs from marketing leads, show revenue by campaign. Clients: job and invoice data into the CRM.
- **API and auth.** OAuth 2.0 machine-to-machine (client credentials); token used with an App Key. A tenant admin authorises an app under Settings > Integrations > API Application Access > Allow Access [SV2]. Whether partners need ServiceTitan approval to create apps: not stated.
- **Marketplace program.** Five-stage onboarding with certification (integration evaluation, questionnaires, sandbox, final review). Fees: connection-based flat fee per active tenant, or revenue share (percentage of partner net revenue or a minimum, whichever is greater), plus annual tier dues. Silver tier and above get full API docs [SV3]. Time: unverified.
- **Leads Integration Platform.** For Strategic Partners such as marketing agencies and lead-gen vendors: POST `/api/integrations/bookings` with OAuth client credentials; status webhooks (accepted, declined, scheduled, invoiced). "Account configuration is required"; ServiceTitan admins configure it with Technical Support [SV4]. This is the most relevant entry point for an agency.
- **Webhooks.** Configurable per app in the dev portal (URL prefix, ServiceTitan generates each webhook URL) †.
- **Rate limits.** 60 calls per second per application per tenant; reporting APIs 1 call of the same report per minute per tenant [SV1].
- **Pricing.** API fee: unverified; see Marketplace fees above.
- **Data protection.** Tenant data includes customer PII. Certifications: unverified.
- **Effort.** L (assumption).

## 20. Housecall Pro

- **API and auth.** "API is available only to Pros on a MAX plan." Admin users create keys under My Apps > API Key Management, with full-access or read-only permission [HCP1]. OAuth 2.0 is for verified Integration Partners only †. HCP does not support custom integrations; the Pro hires the developer [HCP1].
- **Webhooks.** MAX plan only †. Event names include `job.created`, `customer.created`, `estimate.*`, `lead.*` [HCP3]. For an OAuth application, email the URL to `apideveloper@housecallpro.com` †.
- **Rate limits.** Unverified.
- **Pricing.** Basic $59/month (annual) or $79 monthly; Essentials $149 or $189; MAX $299 or $329; "Open API access" listed on MAX [HCP2].
- **Effort.** M (assumption). Value is gated by the client's plan.

## 21. Jobber

- **API and auth.** GraphQL over HTTPS at `https://api.getjobber.com/api/graphql`; OAuth 2.0 authorization code grant †.
- **Approval.** Marketplace apps pass App Review (time unverified). Custom integrations are private connections to specific accounts with no review "unless connecting to more than 5 paying Jobber accounts" †. An agency serving more than 5 Jobber clients should plan for review. Which Jobber plan includes the Developer Center: unverified.
- **Webhooks.** Configured per app in the Developer Center; must respond within 1 second, so queue the work †. Topic list not fetched: unverified.
- **Rate limits** †: query-cost limit of 10,000 points per app and account pair, restoring at 500 points/second; request limit of 2,500 requests per 5 minutes [J1].
- **Pricing.** API fee: unverified.
- **Data protection.** Client PII. Certifications: unverified.
- **Effort.** M (assumption).

## 22. QuickBooks Online (QBO)

- **Purpose.** Push invoices and payments to the client's books; agency invoices to its own QBO. Value is real for contractors, but see the pricing model.
- **API and auth.** OAuth 2.0 only. Access token 60 minutes; refresh token up to 100 days, and the refresh token value can change every 24 to 26 hours, so always store the newest one †.
- **Approval.** Per the App Partner Program Guide v1.2 (March 2026): publishing requires a self-attested assessment questionnaire; on approval the app goes to production. Listing on the Intuit App Marketplace is optional and adds security, technical and marketing reviews. Review times: unverified [Q1].
- **Pricing (Intuit App Partner Program)** [Q1]: Core calls (mostly data-in: create or update invoices, bills, customers) are unmetered. CorePlus calls (mostly data-out: reads, queries, reports) are metered.

| Tier | Monthly fee | CorePlus credits |
|---|---|---|
| Builder | no charge | 500,000/month; calls above are blocked |
| Silver | $300 | 1 million |
| Gold | $1,700 | 10 million |
| Platinum | $4,500 | 75 million |

  Overage rate card per 1,000 CorePlus calls: Silver $3.50 (1M to 10M) and $1.75 (10M to 75M); Gold $1.40 (10M to 75M); then $0.35, $0.28, $0.25 above 75M for Silver, Gold, Platinum. Only 2xx calls are metered. Billing is per Workspace. Premium APIs start at Silver. Analytics lookback: 30, 90, 180 days, 1 year.
- **Webhooks.** CloudEvents format: `type` as `namespace.entitytype.eventname.version` (example `qbo.account.created.v1`), `intuitentityid`, `intuitaccountid`, `time`. 30+ entities (Account, Bill, Customer, Invoice, Payment, Vendor, ...). Verify `intuit-signature` as HMAC-SHA256 with the app's verifier token. Retry policy: not stated on that page [Q3]. The legacy format retirement was extended to June 30, 2026 for US partners, with some references to July 31, 2026 †; both dates have passed, so build on CloudEvents only. Users reported missed production events in 2026 †; keep a reconciliation poll.
- **Rate limits.** REST: 500 requests/minute per realm ID; 10 requests per second per realm ID and app; batch endpoint 40 requests/minute per realm ID and app, with a ceiling of 120 per realm. 429 means wait 60 seconds [Q2].
- **Data protection.** Financial data. The Intuit assessment covers data privacy, stewardship policies, legal adherence and technical usage [Q1].
- **Effort.** L (assumption).

## 23. Xero

- **API and auth.** OAuth 2.0. Needs `offline_access` for certification †.
- **Pricing (from 2 March 2026, AUD)** [X1, X2]: Starter free, 5 connections; Core A$35/month, 50 connections, 10 GB egress; Plus A$245, 1,000 connections, 50 GB; Advanced A$1,445, 10,000 connections, 250 GB; Enterprise on application. Overage A$2.40 per GB. No USD price is published.
- **Approval.** The pricing page lists "App Certification" as a prerequisite row, and security assessment (initial and annual) for Plus and Advanced [X1]. The FAQ summary says certification applies to Plus and above [X2]. Conflict: unverified for Starter and Core. Journals endpoint, Practice Manager API and Bulk Connections need security assessment and use-case approval and are available from Advanced [X2]. Certification timeline †: security assessment about 5 working days, Xero review 5 to 10 working days, remediation plan within 30 days and fixes within 60 days [X4].
- **Webhooks.** Exist, with an intent-to-receive validation and a signature header. Event categories: unverified [XW].
- **Rate limits** †: 5 concurrent calls; 60 per minute per tenant; 5,000 per day per tenant; 10,000 per minute across the app [X3].
- **Effort.** L (assumption). US contractor share of Xero is unverified (assumption: low). Rank 30.

## 24. Clio (Manage and Grow)

- **Purpose.** Law-firm clients: push intake leads into Clio Grow; later sync matters, contacts and calendar from Clio Manage.
- **Clio Grow lead inbox (S).** POST to `https://grow.clio.com/inbox_leads` (EU, AU, CA have their own hosts). Auth: the account's `inbox_lead_token`. Required: first name, last name, custom message, webpage URL, lead source. `201` on success, `401` bad token, `422` missing fields [CL2]. No partner approval is described for this push endpoint.
- **Clio Manage API v4.** OAuth 2.0 † . Developer account: free; trial of 7 days, then an application that Clio reviews; "Clio does not have a separate sandbox environment" [CL3]. Four data regions (US, CA, EU, AU) † [CL5].
- **App Directory.** Security and compliance questionnaire first, review aimed at 2 business days †; requirements include 99% uptime over 30 days † [CL6]. Fees: unverified.
- **Webhooks.** Models: `activity`, `bill`, `calendar_entry`, `communication`, `contact`, `matter`, `task`; events created, updated, deleted. Default expiry 3 days, max 31 days † [CL5].
- **Rate limits.** 50 requests per minute per access token during peak hours; higher off-peak; peak is 04:00 to 19:00 Pacific Monday to Friday for US and CA. 429 includes `Retry-After` [CL1].
- **Data protection.** Developer security guidelines require HTTPS, hashed passwords (bcrypt work factor 10+), tracking of every country where data is processed or stored, data-residency compliance, public ToS, security and privacy policies, and incident-response documentation [CL4]. Matter data is confidential client data; keep it out of AI prompts unless the firm opts in.
- **Effort.** S for the Grow lead inbox; L for Manage (assumption).

## 25. Google Business Profile (reviews)

- **Purpose.** Clients: new-review alerts, AI-drafted replies, posting. Agency: review volume and rating as proof of results.
- **API and auth.** OAuth 2.0 with the single scope `business.manage` [B2]. Its sensitivity class: unverified.
- **Approval.** Project approval is required; the API shows in the Cloud console only to accounts that submitted the access request form [B2]. Prerequisites: a Business Profile verified and active for 60+ days (the agency's own or a client's) and a website listed on it [B1]. Review time: "within 14 days" in a search excerpt †; the fetched pages give no number, so treat as unverified. Workspace users must have Business Profile turned on or get a 403 [B2].
- **Webhooks.** Notifications API over Cloud Pub/Sub: create a topic, grant publish to `mybusiness-api-pubsub@system.gserviceaccount.com`, subscribe, then call `accounts.updateNotificationSetting`. Covers new or updated reviews, media, location changes and more [B4]. Exact type constants: not listed on the fetched page.
- **Rate limits.** 300 QPM default (0 QPM before approval). Edits: 10 per minute per profile, cannot be raised [B1, B3].
- **Pricing.** No API fee found: unverified.
- **Data protection.** Reviews are public; reviewer names are personal data.
- **Effort.** M (assumption).

## 26. Meta Lead Ads

- **Purpose.** Agency and clients: Facebook and Instagram lead-form submissions create contacts instantly; speed-to-lead SMS.
- **Webhook.** Subscribe to the `leadgen` field on the Page. Payload carries `leadgen_id`, `page_id`, `form_id`, `adgroup_id`, `ad_id`, `created_time`; then fetch the lead with the `leadgen_id`. Needs a long-lived Page access token and the app installed on the Page [MT1, MT2]. Signature header and retry behaviour: not on the fetched pages, unverified.
- **Permissions.** `leads_retrieval` plus `ads_management`, `pages_show_list`, `pages_read_engagement`, `pages_manage_metadata` [MT2]. `leads_retrieval` needs App Review with use-case text and screencast; dependencies also list `ads_read`, `business_management`, `pages_manage_ads` [MT3].
- **Approval †.** Apps in Development mode cannot retrieve live leads. After App Review, Meta asks for Business Verification, which is required for Advanced Access. App Review averages about 24 hours; a verification decision can take up to 14 business days. Tech Provider enrolment: unverified.
- **Rate limits.** Lead retrieval: 200 x 24 x the number of leads created in the past 90 days for the Page [MT1]. Platform: calls in one hour = 200 x number of users; Pages API with page or system-user tokens: calls in 24 hours = 4,800 x engaged users [MT4].
- **Pricing.** No fee found: unverified.
- **Data protection.** Leads are PII; store the consent evidence from the form [I1].
- **Effort.** M (assumption), plus the review calendar. Until approved, route leads through Zapier or the webhook connector.

## 27. Google Ads API (reporting and Local Services Ads leads)

- **Purpose.** Agency: spend, clicks and conversions per client for reports; Local Services Ads leads into the CRM.
- **Access.** A developer token with levels: Test; Explorer (2,880 production operations/day, auto-granted on sign-up); Basic (15,000 operations/day, needs brand verification; automated †); Standard (unlimited, manual audit of about 10 business days, needs Required Minimum Functionality) [GA1].
- **Local Services.** `LocalServicesLead` is a read-only report resource covering calls, messages and bookings, with lead status, type, contact details, and credit and charge status. Methods include `ProvideLeadFeedback` and `AppendLeadConversation` † [GA6]. Which trades Google lets into Local Services Ads: unverified.
- **Webhooks.** None for the API. Lead-form webhooks are in section 2.
- **Rate limits and pricing.** Operation limits above. No fee found: unverified.
- **Data protection.** Needs per-client account linking and OAuth.
- **Effort.** L (assumption).

## 28. CallRail

- **Purpose.** Agency: call and form attribution per campaign, shared across clients. Clients: tracked numbers, recordings, transcripts, lead source.
- **API and auth.** API v3, key sent as `Authorization: Token token="..."`. Keys are user-scoped. Third-party platforms send a `Request-From` header. Agency account hierarchies are supported [CR1].
- **Webhooks.** Ten events †: pre-call, call routing complete, post-call, call modified, text message received, text message sent, form submission (Form Tracking plan only) and others [CR4].
- **Rate limits.** General: 1,000/hour and 10,000/day. SMS send: 150/hour and 1,000/day. Outbound calls: 100/hour and 2,000/day. 429 on excess [CR1].
- **Pricing.** Lead Tracking $50/month (5 numbers, 250 minutes); Lead Tracking Complete $95 (form tracking, 1,000 submissions); Lead Conversion $150; Lead Conversion Complete $195 [CR2]. API access is in all plans; heavy use adds a monthly tier: Free 0 to 1,500 calls, Premium $80 for 1,501 to 12,000, Platinum $200 for 12,001 to 300,000 † [CR3].
- **Data protection.** Recordings and transcripts are PII; recording-consent rules in [I1] section 4. Transcripts need a Premium Conversation Intelligence subscription [CR1].
- **Effort.** M (assumption).

## 29. Transactional email: Resend and Postmark

- **Purpose.** System mail: proposals, receipts, reminders, newsletters; independent of the owner's mailbox.
- **Resend.** Free $0: 3,000 emails/month, 100/day, 3 domains, 1 webhook endpoint. Pro $20/month: 50,000 emails, 10 domains, 5 webhook endpoints, no daily cap ($35/month for 100,000). Scale $90 to $1,150/month, 1,000 domains, 10 webhook endpoints; dedicated IP $30/month [E1]. Add-on of 100 extra domains at $20/month † . API rate limit 10 requests/second per team, raisable for trusted senders [E2]. Domain count matters: one verified domain per client.
- **Postmark** †: 10,000 emails/month $15 (Basic: up to 5 servers), $16.50 (Pro), $18 (Platform: unlimited servers); batch endpoint up to 500 messages per call [E3].
- **Data protection.** [I1] section 1: SendGrid, Postmark and Resend have no BAA; never send PHI. Gmail's bulk-sender rules (SPF/DKIM, DMARC, one-click unsubscribe) in [I1] section 6.
- **Webhooks.** Resend and Postmark offer delivery event webhooks (details not fetched, unverified).
- **Effort.** M (assumption), mostly the per-client DNS verification flow.

## Items not researched in this pass

Yelp, Angi, Thumbtack and Google Local Services as direct lead APIs (other than the Google Ads resource above); WhatsApp Business; SendGrid pricing; Housecall Pro rate limits; Calendly rate limits; Vapi API limits; Twilio REST concurrency number and 10DLC vetting time.

## Conflicts to settle before the spec freezes

- Google sensitive-scope verification: 3 to 5 business days [G8] versus 10 business days [G9].
- Retell BAA: Enterprise "Custom BAA" [R1] versus self-serve [I1].
- Vapi default concurrency: 10 † versus 4 to 30 by plan [V1].
- Xero certification by plan [X1] versus [X2].
- Dropbox Sign embedded signing: Essentials and Standard [DS1] versus Standard only †.
- DocuSign embedded signing: Enhanced only on the Developer pricing page [D1].
- Twilio HIPAA: BAA available † versus Edition via sales [I1].
- Calendly: API on any plan [CA3] versus webhooks on paid plans only [CA2].

---

# Sources

Pages read in full (fetched, summarised) unless marked. IDs match the tags above. "† page" means the page itself could not be fetched or did not carry the fact; the fact came from a search excerpt on the same official domain.

## Internal
- [I1] `C:/Users/Renan/Desktop/AI CRM Platform/docs/research/cross-cutting/compliance-and-hosting.md`

## Google
- [G1] https://developers.google.com/workspace/calendar/api/guides/quota
- [G2] https://developers.google.com/workspace/calendar/api/guides/push
- [G3] https://developers.google.com/workspace/calendar/api/auth
- [G4] https://developers.google.com/workspace/gmail/api/auth/scopes
- [G5] https://developers.google.com/workspace/gmail/api/reference/quota
- [G6] https://developers.google.com/workspace/gmail/api/guides/push
- [G7] https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification
- [G8] https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification
- [G9] https://support.google.com/cloud/answer/13463817
- [G10] https://support.google.com/cloud/answer/13465431
- [G11] https://support.google.com/cloud/answer/7454865
- [G12] https://developers.google.com/workspace/drive/api/guides/api-specific-auth
- [G13] https://developers.google.com/workspace/drive/api/guides/limits
- [G14] https://knowledge.workspace.google.com/admin/gmail/gmail-sending-limits-in-google-workspace
- [G15] https://developers.google.com/workspace/marketplace/get-featured
- [G16] https://appdefensealliance.dev/casa/tier-2/complete-submit
- [B1] https://developers.google.com/my-business/content/prereqs
- [B2] https://developers.google.com/my-business/content/basic-setup (14-day figure: search excerpt of Google Business Profile docs)
- [B3] https://developers.google.com/my-business/content/limits
- [B4] https://developers.google.com/my-business/content/notification-setup
- [GA1] https://developers.google.com/google-ads/api/docs/api-policy/access-levels
- [GA2] https://developers.google.com/google-ads/webhook/docs/implementation
- [GA3] https://developers.google.com/google-ads/webhook/docs/overview
- [GA4] https://support.google.com/google-ads/answer/9423234
- [GA5] https://support.google.com/google-ads/answer/16729613 (excerpt only)
- [GA6] https://developers.google.com/google-ads/api/fields/v22/local_services_lead (excerpt only)

## Microsoft
- [M1] https://learn.microsoft.com/en-us/graph/change-notifications-overview
- [M2] https://learn.microsoft.com/en-us/graph/api/resources/subscription
- [M3] https://learn.microsoft.com/en-us/graph/throttling-limits (Outlook limits: search excerpt; the fetch summary did not surface that section)
- [M4] https://learn.microsoft.com/en-us/entra/identity-platform/publisher-verification-overview
- [M5] https://learn.microsoft.com/en-us/graph/permissions-reference
- [M6] https://learn.microsoft.com/en-us/office365/servicedescriptions/exchange-online-service-description/exchange-online-limits

## Scheduling
- [CA1] https://calendly.com/pricing
- [CA2] https://calendly.com/help/calendly-api-overview
- [CA3] https://developer.calendly.com/frequently-asked-questions
- [CA4] https://developer.calendly.com/receive-data-from-scheduled-events-in-real-time-with-webhook-subscriptions
- [CA5] https://developer.calendly.com/api-docs/overview/webhooks/webhook-signatures
- [CA6] https://developer.calendly.com/getting-started/ (page returned 404 to fetch; auth methods from search excerpt)
- [CC1] https://cal.com/docs/api-reference/v2/introduction
- [CC2] https://cal.com/docs/developing/guides/automation/webhooks
- [CC3] https://cal.com/pricing
- [CC4] https://cal.com/docs/api-reference/v2/oauth

## Payments and accounting
- [ST1] https://docs.stripe.com/rate-limits
- [ST2] https://docs.stripe.com/webhooks
- [ST3] https://stripe.com/connect/pricing
- [ST4] https://stripe.com/pricing
- [ST5] https://docs.stripe.com/connect/oauth-reference
- [Q1] https://static.developer.intuit.com/resources/Intuit_App_Partner_Program_Guide.pdf (v1.2_03.2026, read as text)
- [Q2] https://static.developer.intuit.com/output_html/qbo/docs/learn/limits-and-throttles.html
- [Q3] https://static.developer.intuit.com/output_html/qbo/docs/develop/webhooks/configure-webhooks.html
- [Q4] https://help.developer.intuit.com/s/article/Handling-OAuth-token-expiration (excerpt only)
- [Q5] https://help.developer.intuit.com/s/topic/0TOG00000004qnkOAA/webhooks (excerpt only)
- [X1] https://developer.xero.com/pricing
- [X2] https://developer.xero.com/faq/pricing-and-policy-updates
- [X3] https://developer.xero.com/documentation/best-practices/api-call-efficiencies/rate-limits (excerpt only; direct page returned "Not Authorized")
- [X4] https://developer.xero.com/documentation/xero-app-store/app-partner-guides/certification-checkpoints (excerpt only)
- [XW] https://developer.xero.com/documentation/guides/webhooks/overview (topic list only, no entity detail)

## Messaging and voice
- [T1] https://www.twilio.com/en-us/sms/pricing/us
- [T2] https://www.twilio.com/docs/messaging/compliance/a2p-10dlc
- [T3] https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/onboarding-isv-api
- [T4] https://help.twilio.com/articles/1260803965530-What-pricing-and-fees-are-associated-with-the-A2P-10DLC-service- (fetch 403; search excerpt)
- [T5] https://help.twilio.com/articles/1260803225669-Message-throughput-MPS-and-Trust-Scores-for-A2P-10DLC-in-the-US (fetch 403; search excerpt)
- [T6] https://www.twilio.com/docs/usage/webhooks/webhooks-security
- [T7] https://www.twilio.com/docs/iam/api/subaccounts (excerpt only)
- Twilio HIPAA: https://support.twilio.com/hc/en-us/articles/360059959413-Building-HIPAA-Compliant-Messaging-Applications-with-Twilio (excerpt only)
- [TL1] https://telnyx.com/pricing/messaging
- [TL2] https://developers.telnyx.com/docs/api/v2/overview
- [TL3] https://support.telnyx.com/en/articles/5634625-10dlc-fees-and-charges (carrier-review time: search excerpt)
- [TL4] https://developers.telnyx.com/docs/messaging/messages/rate-limiting (excerpt only)
- [TL5] https://telnyx.com/resources/architecting-hipaa-telnyx (marketing page, excerpt only)
- [TL6] https://developers.telnyx.com/docs/development/api-fundamentals/reliability/rate-limiting
- [V1] https://vapi.ai/pricing
- [V2] https://docs.vapi.ai/server-url/events
- [V3] https://docs.vapi.ai/calls/call-concurrency (excerpt only)
- [R1] https://www.retellai.com/pricing
- [R2] https://docs.retellai.com/features/webhook-overview
- [R3] https://docs.retellai.com/deploy/concurrency (REST limits: search excerpt)

## E-sign and documents
- [D1] https://ecom.docusign.com/plans-and-pricing/developer
- [D2] https://developers.docusign.com/platform/go-live/ (page body not returned; Go-Live details from search excerpt of DocuSign developer FAQ https://support.docusign.com/s/articles/DocuSign-Developer-FAQs-Integration-Keys-and-Go-Live)
- [D3] https://developers.docusign.com/platform/resource-limits/ (excerpt only)
- [D4] https://developers.docusign.com/platform/webhooks/connect/ (excerpt only)
- [DS1] https://sign.dropbox.com/products/dropbox-sign-api/pricing
- [DS2] https://developers.hellosign.com/docs/guides/app-approval/overview (excerpt only)
- [DS3] https://help.dropbox.com/integrations/api-requests-that-count-against-limit (excerpt only)
- [BS1] https://boldsign.com/pricing/
- [BS2] https://developers.boldsign.com/api-overview/rate-limit/ (excerpt only)
- [P1] https://www.pandadoc.com/api/pricing/ (fetch 429; search excerpt)
- [P2] https://developers.pandadoc.com/reference/sandbox-key (excerpt only)

## Team alerts and catch-all
- [SL1] https://docs.slack.dev/apis/web-api/rate-limits
- [SL2] https://docs.slack.dev/slack-marketplace/slack-marketplace-app-guidelines-and-requirements
- [SL3] https://slack.com/pricing
- [SL4] https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks
- [Z1] https://docs.zapier.com/platform/publish/integration-publishing-requirements
- [Z2] https://zapier.com/pricing
- [MK1] https://www.make.com/en/pricing
- [N1] https://n8n.io/pricing/
- [SW1] https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md

## Field service and law
- [SV1] https://help.servicetitan.com/docs/default-api-rate-limitsfor-regular-apis-and-reporting-apis
- [SV2] https://help.servicetitan.com/how-to/get-started-with-apidev-portal-v2
- [SV3] https://www.servicetitan.com/legal/app-marketplace-program-guide
- [SV4] https://help.servicetitan.com/docs/leads-integration-platform
- [HCP1] https://help.housecallpro.com/en/articles/8505035-api-overview
- [HCP2] https://www.housecallpro.com/pricing/
- [HCP3] https://docs.housecallpro.com/docs/housecall-public-api/46e9e1be07621-webhooks (event names only)
- Housecall Pro webhooks (MAX only) and OAuth (partners only): search excerpt of https://docs.housecallpro.com/docs/housecall-public-api/b87d37ae48a0d-authentication and https://help.housecallpro.com/en/articles/5683520-how-to-enable-webhooks
- [J1] https://developer.getjobber.com/docs/using_jobbers_api/api_rate_limits/ (fetch 403; search excerpt)
- Jobber custom integrations (5-account rule): https://developer.getjobber.com/docs/custom_integrations/ (excerpt only); webhooks: https://developer.getjobber.com/docs/using_jobbers_api/setting_up_webhooks/ (fetch 403; excerpt)
- [CL1] https://docs.developers.clio.com/api-docs/clio-manage/rate-limits/
- [CL2] https://docs.developers.clio.com/guides/clio-grow/lead-inbox-api/
- [CL3] https://docs.developers.clio.com/handbook/getting-started/get-a-developer-account/
- [CL4] https://docs.developers.clio.com/handbook/build-your-app/developer-security-and-data-guidelines/
- [CL5] https://developers.support.clio.com/hc/en-us/articles/360004695313 and https://developers.support.clio.com/hc/en-us/articles/1260804093770 (excerpts only)
- [CL6] https://developers.support.clio.com/hc/en-us/articles/4929105874843-How-to-list-your-app-in-Clio-s-App-Directory (fetch 403; search excerpt)

## Leads, call tracking, email
- [MT1] https://developers.facebook.com/documentation/ads-commerce/marketing-api/guides/lead-ads/retrieving
- [MT2] https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-leadgen/
- [MT3] https://developers.facebook.com/docs/permissions/
- [MT4] https://developers.facebook.com/docs/graph-api/overview/rate-limiting
- Meta review times: search excerpt from developers.facebook.com (page not identified)
- [CR1] https://apidocs.callrail.com/
- [CR2] https://www.callrail.com/pricing
- [CR3] https://support.callrail.com/hc/en-us/articles/5711821845389-CallRail-s-API (excerpt only)
- [CR4] https://support.callrail.com/hc/en-us/articles/5711246459149-Webhooks (excerpt only)
- [E1] https://resend.com/pricing
- [E2] https://resend.com/docs/api-reference/rate-limit
- [E3] https://postmarkapp.com/pricing (excerpt only)
