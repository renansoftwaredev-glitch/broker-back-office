# GoHighLevel API for export/import + competitive landscape of agency CRMs and industry templates (as of Oct 2026)

Research notes. Legend: **[OFFICIAL]** = HighLevel docs/help center/pricing page; **[3P]** = third-party blog/affiliate/competitor (treat as claim); **[COMMUNITY]** = GitHub issues, ideas board, Reddit-derived. Many 2026 GHL "pricing/review" blogs are affiliate sites; they are flagged. Note: the session's web-search quota ran out mid-research, so some competitor questions rely on directly fetched pages only (see Gaps).

---

## A1. Auth options: Private Integration Tokens vs OAuth marketplace apps; which fits an agency pushing into client-owned sub-accounts

### Takeaway
Two live auth paths exist: static Private Integration Tokens (PITs, created inside an agency or a sub-account, scoped, no auto-refresh, no webhooks) and OAuth 2.0 Marketplace apps (24-hour access tokens, single-use 1-year refresh tokens, required for webhooks). For sub-accounts the agency does NOT own, the practical options are (a) the client creates a sub-account-level PIT and hands it over, or (b) the client (or its agency admin) installs the platform's OAuth marketplace app on their location; OAuth is the only path that also gives webhooks for two-way sync.

### Cited Findings
- Base URL `https://services.leadconnectorhq.com`; every request needs a `Version` header; current versions listed as `v3`, `2023-02-21`, `2021-07-28`, `2021-04-15`; v1 API keys are end-of-life — [Conduyt summary of GHL docs, 3P](https://conduyt.com/resources/gohighlevel-api/). Named version `v3` dated June 11, 2026 — [dev.to "Getting Started with the GoHighLevel API", 3P, published Oct 7 2026](https://dev.to/autogencrm/getting-started-with-the-gohighlevel-api-auth-webhooks-and-common-gotchas-5fo3). Official pipeline/snapshot/custom-field pages show `Version: v3` — [OFFICIAL Pipelines](https://marketplace.gohighlevel.com/docs/ghl/opportunities/pipelines/), [OFFICIAL Create Snapshot Share Link](https://marketplace.gohighlevel.com/docs/ghl/snapshots/create-snapshot-share-link/index.html).
- **Private Integrations [OFFICIAL]:** "available for both Agencies and Sub-Accounts"; by default all agency admins can create them; you pick scopes at creation; tokens are static until rotated; rotation recommended every 90 days with a 7-day overlap; "Rotate and expire this token now" for compromised tokens; up to 20 tokens per agency and per location. The help article does not say whether an agency-level PIT can act on sub-accounts — [HighLevel Help: Private Integrations](https://help.gohighlevel.com/support/solutions/articles/155000003054-private-integrations-everything-you-need-to-know).
- PITs "do not auto-refresh" and webhooks route to OAuth, not PITs; PIT rate limits are unpublished — [Conduyt, 3P](https://conduyt.com/resources/gohighlevel-api/).
- **OAuth [OFFICIAL]:** access tokens valid 1 day; refresh tokens valid 1 year unless used, and each refresh issues a new 1-year refresh token — [HighLevel OAuth FAQs](https://marketplace.gohighlevel.com/docs/oauth/Faqs/index.html). Access token TTL = 86,399 s; refresh tokens are single-use (reusing the old one fails the next refresh) — [dev.to, 3P](https://dev.to/autogencrm/getting-started-with-the-gohighlevel-api-auth-webhooks-and-common-gotchas-5fo3).
- Webhook setup requires: register an app, configure webhook URL, add scopes, then "location/agency admin install the app via marketplace", then exchange the auth code — [OFFICIAL OAuth FAQs](https://marketplace.gohighlevel.com/docs/oauth/Faqs/index.html). Webhooks are configured "exclusively through the OAuth application marketplace dashboard"; scopes can only be modified while the app is in draft — [OFFICIAL Webhook Integration Guide](https://marketplace.gohighlevel.com/docs/webhook/WebhookIntegrationGuide/index.html).
- Plan gating: Unlimited ($297) lists "basic API access"; Agency Pro ($497) lists "advanced API access" and "automated sub-account creation" — [OFFICIAL pricing page](https://www.gohighlevel.com/pricing). "Agency-level tokens and advanced OAuth features require Agency Pro; Starter and Unlimited offer only basic, location-level access" — [dev.to, 3P](https://dev.to/autogencrm/getting-started-with-the-gohighlevel-api-auth-webhooks-and-common-gotchas-5fo3).
- Sandbox/trial accounts: PITs available; conservative limits of 25 req/10 s and 10,000/day until upgrade to paid — [OFFICIAL Sandbox PIT doc](https://marketplace.gohighlevel.com/docs/oauth/SandboxPIT), [OFFICIAL changelog](https://ideas.gohighlevel.com/changelog/private-integration-tokens-pits-now-available-for-sandbox-trial-accounts) (figures as quoted in search snippet from [grow-highlevel, 3P](https://www.grow-highlevel.com/blog/gohighlevel-api-guide)).
- HighLevel also runs an official MCP server at `services.leadconnectorhq.com/mcp/...` supporting OAuth and PITs — [Conduyt, 3P](https://conduyt.com/resources/gohighlevel-api/); [Supergood report card, 3P, Sep 2026](https://supergood.ai/api-report-card/gohighlevel).

### Inferences
- For "contacts-only export" clients, a sub-account PIT pasted by the client into the platform is the lowest-friction path (no marketplace listing, no daily refresh), but gives no webhooks, so it is one-way push only.
- For "full setup" + two-way sync, build a Marketplace OAuth app with target user = Sub-account; the client's sub-account admin (or the client's agency admin) installs it. This avoids needing the client's agency to be on Agency Pro, since the token is location-scoped.
- Store refresh tokens transactionally (single-use rotation) or tokens will be lost on concurrent refresh.

### Gaps
- Not verified in this session: the exact flow/endpoint for exchanging an agency OAuth token for a location token (commonly cited as `POST /oauth/locationToken`), and whether a *private* (unlisted) marketplace app can be installed by sub-accounts belonging to a different agency. Check marketplace docs "App distribution / target user" before choosing private vs public listing.
- Exact scope strings per endpoint were not rendered on the fetched doc pages (JS-rendered); need to read the per-endpoint pages directly.

---

## A2. Endpoints: contacts, custom fields/values, tags, opportunities, pipelines/stages, tasks, notes, calendars, conversations, users, forms

### Takeaway
As of 2026 the v2/v3 API covers nearly everything needed for a "full setup" push: contacts (create/update/upsert/search/lookup), custom fields (create), tags, opportunities, and — importantly — **pipelines and stages can now be created, updated and deleted via API** (official Pipelines doc, Version v3). Notable gaps/quirks: no bulk contact-create endpoint found, upsert behaviour depends on each location's duplicate setting, tags array replaced on contact update, and several fields silently dropped (gender, additionalEmails).

### Cited Findings
- **Pipelines [OFFICIAL]:** `GET /opportunities/pipelines`, `POST /opportunities/pipelines` (create pipeline with at least one stage), `GET/PUT/DELETE /opportunities/pipelines/{id}`. Pipeline names unique per location (case-insensitive), stage names unique within pipeline; manual win probability via `useOpportunityProbability: true` + `stageWinProbability` 0–100 on every stage; PUT replaces the full stages array (include `id` to keep existing stages; cannot remove all stages; opportunities in removed stages migrate to the lowest-position remaining stage); DELETE "permanently deletes a pipeline and all opportunities within it" — [HighLevel Pipelines API](https://marketplace.gohighlevel.com/docs/ghl/opportunities/pipelines/).
- History: a developer feature request "Create Pipelines and Stages API" (issue #248) was opened Feb 7 2026 and closed as "processed" with no staff comment; it noted devs previously had to rely on agency-owner-only snapshot installs — [GitHub issue #248, COMMUNITY](https://github.com/GoHighLevel/highlevel-api-docs/issues/248). Older guides (pre-2026) stating pipelines are read-only are now outdated.
- Other opportunity endpoints listed: Search Opportunities, Opportunities CRUD, Lost Reason, Followers — [OFFICIAL Pipelines page](https://marketplace.gohighlevel.com/docs/ghl/opportunities/pipelines/).
- **Contacts [OFFICIAL]:** Create, Get, Update, Delete, **Upsert** ("Create or update the contact accordingly" based on duplicate settings), Lookup by email or phone (max 20 per page), Get by BusinessId; sub-resources Tasks, Appointments, Tags, Notes, Campaigns, Workflow (add/remove contact), Bulk (bulk tags, bulk business), Search, Followers; Get Duplicate Contact endpoint exists — [HighLevel Contacts API](https://marketplace.gohighlevel.com/docs/ghl/contacts/contacts/), [Get Duplicate Contact](https://marketplace.gohighlevel.com/docs/ghl/contacts/get-duplicate-contact/).
- Upsert dedupe rule: if "Allow Duplicate Contact" is disabled, the global unique identifier is used; if enabled, search priority is email first then phone — the location-level setting governs behaviour (search snippet of [OFFICIAL Contacts docs](https://marketplace.gohighlevel.com/docs/ghl/contacts/contacts/)); "behavior varies by account configuration; test against actual settings" — [dev.to, 3P](https://dev.to/autogencrm/getting-started-with-the-gohighlevel-api-auth-webhooks-and-common-gotchas-5fo3).
- Conflict: a May 2026 guide claims the API "lacks a native upsert endpoint", that `POST` twice with the same email "may create two contacts", that "the API replaces the whole tags array on update", and that no bulk import API exists — [RocketLauncher contacts recipes, 3P, 2026-05-28](https://rocketlauncher.ai/api/contacts-create-update-recipes). The upsert claim is **contradicted** by the official Contacts page listing Upsert Contact; the duplicate-on-POST and tags-replace claims are plausible but unverified against official docs (official docs also list a dedicated Tags sub-resource for add/remove).
- Known contact field bugs (2026): `additionalEmails` returned but not writable via create/update/upsert (#262); gender silently discarded on upsert (#313, Jul 28 2026); "Multiple phone numbers are missing" (#331, Sep 1 2026); `POST /contacts/search` lacks documented response (#314); Bulk Contact Tags doc errors (#315) — [GitHub issue #262](https://github.com/GoHighLevel/highlevel-api-docs/issues/262), [GitHub issues list, COMMUNITY](https://github.com/GoHighLevel/highlevel-api-docs/issues).
- **Custom fields [OFFICIAL]:** `POST /locations/:locationId/customFields` (Version v3); body `name`, `dataType` (TEXT, LARGE_TEXT, NUMERICAL, PHONE, MONETORY, CHECKBOX, SINGLE_OPTIONS, MULTIPLE_OPTIONS, FLOAT, TIME, DATE, TEXTBOX_LIST + 7 more; Labs-only URL, USER, DATE_TIME, RICH_TEXT), `model` = `contact` or `opportunity`, optional placeholder/position/options etc.; returns 201 — [Create Custom Field](https://marketplace.gohighlevel.com/docs/ghl/locations/create-custom-field/index.html). PUT update also exists; related location endpoints `/locations/{id}/customValues` and `/locations/{id}/tags` — [withone.ai mirror of GHL docs, 3P](https://www.withone.ai/knowledge/high-level?page=8). Contact payload format: `"customFields": [{"id": "...", "value": "..."}]` — [RocketLauncher, 3P](https://rocketlauncher.ai/api/contacts-create-update-recipes).
- Custom-field gaps: "Custom field creation missing documented fields for contacts/opportunities" (#300, Jun 4 2026); "Custom fields API needed for businesses" (#329, Sep 1 2026) — [GitHub issues, COMMUNITY](https://github.com/GoHighLevel/highlevel-api-docs/issues).
- Calendars: free-slots endpoint needs millisecond timestamps and cannot span more than 31 days per call — [dev.to, 3P](https://dev.to/autogencrm/getting-started-with-the-gohighlevel-api-auth-webhooks-and-common-gotchas-5fo3).
- Resource groups in API include Contacts, Conversations, Calendars, Opportunities, Payments, Workflows, Funnels, Snapshots, SaaS, Social Planner, Voice AI, Forms, Custom Fields, Courses, Knowledge Base (40+ groups) — [Conduyt, 3P](https://conduyt.com/resources/gohighlevel-api/).
- Missing/limited per a Sept 2026 audit: no bulk-export; "newer AI Employee surfaces lack API exposure"; "funnel builder components not fully exposed"; "docs lag feature rollout" — [Supergood API report card, 3P, Sep 2026](https://supergood.ai/api-report-card/gohighlevel). Open requests: public API for triggers, reviews, reporting (#319); generic custom conversation provider (#325) — [GitHub issues](https://github.com/GoHighLevel/highlevel-api-docs/issues).

### Inferences
- "Full setup" export is feasible via API in this order: custom fields -> tags -> pipelines (create) -> contacts (upsert) -> opportunities (pipelineId/stageId from created pipeline) -> tasks/notes per contact. Workflows, forms, funnels, AI bots must still come from a snapshot or be rebuilt manually.
- Because upsert matching depends on each client's "Allow Duplicate Contact" setting, the platform should do its own lookup (by email, then phone) and persist GHL contact IDs in a mapping table.
- Treat tags as add-only via the Tags sub-resource rather than sending a full tags array on update.

### Gaps
- Could not confirm via official pages: whether forms can be *created* via API (likely only list forms + submissions), whether users can be created at location level, write endpoints for conversations/messages history (e.g., importing past SMS), and an official bulk contact import endpoint. Official doc pages for Forms, Users, Conversations did not render via fetch.
- Exact pagination parameters (e.g., `searchAfter`, page sizes) for `/contacts/search` and `/opportunities/search` not confirmed.

---

## A3. Snapshots via API: create, share, load; share-link flow

### Takeaway
The API can list snapshots, **generate share links** (one-time, permanent, agency-restricted, sub-account-restricted) and read push status, but there is no documented endpoint to *create/refresh* a snapshot or to *load/push* a snapshot into an existing sub-account; loading into an existing sub-account is a UI flow done by the receiving side. Snapshots never carry contacts, conversations, appointments or integrations.

### Cited Findings
- Snapshots API [OFFICIAL] has four endpoints: Get Snapshots ("all own and imported Snapshots"), Create Snapshot Share Link, Get Snapshot Push between Dates, Get Last Snapshot Push (latest push status for a location id); Version v3 — [HighLevel Snapshots API](https://marketplace.gohighlevel.com/docs/ghl/snapshots/snapshots/index.html).
- Create Snapshot Share Link [OFFICIAL]: `POST /snapshots/share/link?companyId=...`, header `Version: v3`; body `snapshot_id`, `share_type` in {`link`, `permanent_link`, `agency_link`, `location_link`}, optional `relationship_number` (comma-separated agency relationship numbers) and `share_location_id` (comma-separated sub-account IDs); 201 returns `id` and `shareLink` (e.g., `https://affiliates.gohighlevel.com/?share=...`) — [Create Snapshot Share Link](https://marketplace.gohighlevel.com/docs/ghl/snapshots/create-snapshot-share-link/index.html).
- Share-link semantics: permanent = unlimited imports until revoked; one-time = expires after a single import; email link = one-time delivered by email; agency-restricted = specific agencies by relationship ID, reusable; sub-account link = one specific sub-account — [search summary of OFFICIAL docs + help](https://help.gohighlevel.com/support/solutions/articles/155000003380-how-to-get-snapshot-url-).
- Snapshot contents [OFFICIAL]: pipelines, custom fields, custom objects, tags, smart lists, trigger links, workflows, Agent Studio, Conversation AI, Voice AI agents, forms, surveys, funnels, websites, email templates, campaigns, blogs, social planner, calendars, service categories, dashboards/reports, memberships, webinars, documents/contracts, review settings, WhatsApp templates, ad campaigns. Excluded: "Contacts, Appointments, Conversations, Conversation history, Messages, Reputation data, Live account activity, Stripe connections, Integrations and third-party account connections", phone numbers, contact-to-contact associations. Snapshots can create new sub-accounts or be loaded into an existing sub-account with per-asset selection and override/skip conflict review; snapshots don't auto-update — you refresh, then push updates to linked accounts — [HighLevel Help: Snapshots Overview](https://help.gohighlevel.com/support/solutions/articles/48000982511-snapshots-overview).
- Conflict: a Sept 2026 audit says "Snapshot operations unavailable via API" — [Supergood, 3P](https://supergood.ai/api-report-card/gohighlevel); this is overstated given the official share-link and push-status endpoints, but consistent with no create/load endpoint.
- Developers asked for pipeline-creation APIs precisely to avoid "agency-owner-only snapshot installations" — [GitHub issue #248, Feb 2026](https://github.com/GoHighLevel/highlevel-api-docs/issues/248).

### Inferences
- Best hybrid for "full setup" to a client's own GHL: maintain one GHL snapshot per industry pack in the platform's own agency (workflows, forms, funnels, AI bots), generate a `location_link` or `agency_link` via API for the client, client imports it in the UI; then the platform pushes data (fields/pipelines/contacts/opps) via API. Snapshot creation/refresh stays manual.
- Since the API creates pipelines and custom fields, an API-only "CRM structure" push is possible without snapshots for clients who only need structure + data.

### Gaps
- Not confirmed: whether `POST /locations` (create sub-account, Agency Pro) still accepts a `snapshotId` (widely cited, page did not render). Not relevant for client-owned sub-accounts.

---

## A4. Rate limits, pagination, webhooks for two-way sync, known bugs

### Takeaway
100 requests/10 s burst and 200,000/day per marketplace app per location (or company), with rate-limit headers; webhooks (OAuth apps only) cover contacts, tags, opportunities, tasks, notes, appointments, invoices, users etc., with Ed25519 signatures, up to 12 retries and a circuit breaker. Docs lag releases and several webhook payloads miss documented fields.

### Cited Findings
- "Burst limit of 100 API requests per 10 seconds and a daily limit of 200,000 API requests, counted per Marketplace app per resource (Location or Company)" — [OFFICIAL OAuth FAQs](https://marketplace.gohighlevel.com/docs/oauth/Faqs/index.html).
- Headers: `X-RateLimit-Limit-Daily`, `X-RateLimit-Daily-Remaining`, `X-RateLimit-Interval-Milliseconds`, `X-RateLimit-Max`, `X-RateLimit-Remaining`; limits documented for OAuth public v2 endpoints, PIT limits unpublished — [Conduyt, 3P](https://conduyt.com/resources/gohighlevel-api/).
- Sandbox/trial: 25 req/10 s, 10,000/day — [grow-highlevel, 3P, citing official](https://www.grow-highlevel.com/blog/gohighlevel-api-guide).
- Webhooks [OFFICIAL]: contact create/update/delete/tag changes, opportunity lifecycle/status, task create/complete/delete, appointment, invoice, product, association, location and user events "and many more"; configured only via the OAuth app dashboard; `X-GHL-Signature` (Ed25519) is current, RSA `X-WH-Signature` "will be deprecated on September 1, 2026"; non-2xx triggers up to 12 retries with exponential backoff + jitter; manual retry in Webhook Logs; circuit breaker every ~3 days for URLs receiving >10,000 webhooks pauses delivery if success rate <90% for two consecutive checks — [Webhook Integration Guide](https://marketplace.gohighlevel.com/docs/webhook/WebhookIntegrationGuide/index.html). "50+ events" — [Conduyt, 3P](https://conduyt.com/resources/gohighlevel-api/).
- Signature gotcha: verify against raw body bytes, not parsed JSON — [dev.to, 3P](https://dev.to/autogencrm/getting-started-with-the-gohighlevel-api-auth-webhooks-and-common-gotchas-5fo3).
- Webhook bugs (2026): TaskCreate webhook missing contactId and body (#332, Sep 5); Note webhook events missing userId, task title, attachments (#312, Jul 13); attachments not in Contact webhooks (#324); 11 operations reference undeclared path placeholders (#326) — [GitHub issues](https://github.com/GoHighLevel/highlevel-api-docs/issues).
- Audit view: limits "break high-volume sync and AI agent use cases"; v1 deprecation forced rebuilds; docs "POOR", stability "MIXED"; grade D (verified Sep 2026) — [Supergood, 3P](https://supergood.ai/api-report-card/gohighlevel).

### Inferences
- 200k/day per location is ample for a single SMB's sync; the 100/10 s burst is the real constraint for initial full-setup pushes (e.g., 10k contacts + opps + notes ~ 30k+ calls = ~1 hour at the burst cap). Build a per-location token-bucket queue that reads the headers.
- For two-way sync, rely on webhooks for change signals but reconcile by re-fetching the record, because some webhook payloads drop fields.

### Gaps
- Official pagination contract per list endpoint not confirmed (page size caps beyond "max 20" for lookup).

---

## A5. Exporting data out of GHL for migration (import into the new platform)

### Takeaway
Contacts export to CSV natively (per sub-account); everything else is API pagination or manual rebuild. No native bulk export of conversation history (third-party marketplace tool exists), workflows are not portable, and snapshots exclude contacts/conversations. Plan to pull via API (contacts, opportunities, pipelines, tasks, notes, appointments, custom fields, conversations/messages) before the client cancels.

### Cited Findings
- No bulk-export capability; full account export requires paginating every resource individually — [Supergood, 3P, Sep 2026](https://supergood.ai/api-report-card/gohighlevel).
- Contacts can be exported per sub-account to CSV but "automation history is not included"; workflows have no portable external file; integrations/OAuth connections, consent/suppression and audit history need separate preservation — [SeldonFrame guide, 3P competitor](https://www.seldonframe.com/guides/can-you-export-gohighlevel). Competitor bias noted.
- Conversation history export is an open feature request (16 votes, merged with a Dec 2024 thread); no native export; a third-party marketplace app exports SMS, Email, WhatsApp, Messenger, IG DM and GBP messages to CSV/JSON (pay-per-export, posted Mar 1 2026) — [HighLevel Ideas board, COMMUNITY](https://ideas.gohighlevel.com/conversations/p/conversation-history).
- After cancellation, data not saved is gone; archive active threads and anything tied to open deals or compliance — [SeldonFrame switch guide, 3P](https://www.seldonframe.com/guides/how-to-switch-from-gohighlevel) (search snippet).
- Snapshots exclude contacts, appointments, conversations, messages, reputation data — [OFFICIAL Snapshots Overview](https://help.gohighlevel.com/support/solutions/articles/48000982511-snapshots-overview).
- HighLevel's own migration guides cover inbound moves (HubSpot->HL, Zoho->HL) — [HubSpot to HighLevel](https://help.gohighlevel.com/support/solutions/articles/155000003388-hubspot-to-highlevel-migration-guide-), [Zoho to HighLevel](https://help.gohighlevel.com/support/solutions/articles/155000003316-zoho-to-highlevel-migration-guide-).

### Inferences
- Importer should be an OAuth app (client installs it) that paginates: custom fields -> pipelines/stages -> contacts -> opportunities -> tasks/notes -> appointments -> conversations/messages; workflows, funnels, forms, AI bots must be rebuilt from the platform's industry pack (this is the selling point: the pack replaces the snapshot).
- Call recordings, form submission files, and payment/Stripe links likely need separate handling (not verified).

### Gaps
- Not verified: whether conversation/message export via API returns full history for all channels (email bodies, call recordings, transcripts), and whether workflows can be read (structure) via the Workflows API (believed list-only).

---

## B1. How competitors package industry templates; GHL snapshot marketplace contents

### Takeaway
GHL externalises industry packaging to snapshots (built by HighLevel and a third-party seller ecosystem, from under $100 to $1,000+), while vertical SaaS (Weave, ServiceTitan, Podium, Birdeye) bakes the vertical into the product and sells by quote; horizontal CRMs (Keap, Vendasta) ship generic automation templates or resellable product bundles rather than true industry packs.

### Cited Findings
- GHL snapshot = "premade assets such as a website, sales funnel, offers, and custom automations"; HighLevel provides 26 snapshot templates across niches (automotive, finance, coaching/consulting, health & beauty, creative, marketing); niche SaaS examples Enrollio (dance studios), SalonOps (salons); "People will pay upwards of $1,000 for a comprehensive and detailed snapshot, while simple ones will go for under $100"; sold via one-time share link (updated Jan 3 2025) — [SupplyGem, 3P](https://supplygem.com/gohighlevel-snapshots/).
- What a snapshot can carry (officially): pipelines, custom fields, tags, workflows, Conversation AI and Voice AI agents, forms, surveys, funnels, websites, calendars, email templates, dashboards, etc. — [OFFICIAL Snapshots Overview](https://help.gohighlevel.com/support/solutions/articles/48000982511-snapshots-overview).
- **Vendasta:** minimum-spend plans Starter $99/mo (1 seat, 10 Snapshot Reports), Professional $499 (5 seats, 25 reports, white-label portal, API), Premium $999 (10 seats, 50 reports, multi-location), Enterprise custom; unlimited client accounts; "AI Workforce" resellable packages (Conversations AI, Reputation AI, CRM AI, Social AI, Local SEO, Campaigns Pro) count toward the minimum; up to 65% wholesale discount on marketplace products — [Vendasta pricing, official](https://www.vendasta.com/pricing). Conflict: third-party listings cite Professional $649 and Premium $1,279 (older pricing) — [search summary of RevenueGeeks/Capterra](https://revenuegeeks.com/software/vendasta). "Snapshot Report" at Vendasta is a prospect audit report, not a template.
- **Keap:** single plan from $299/mo billed annually ($2,988/yr), 2 users, extra users $39/mo, contact-tiered pricing; "20+ pre-built automation categories" (marketing, sales, service, operations); AI Automation Assistant builds campaigns from templates — generic, not industry packs — [Keap pricing, official](https://keap.com/pricing).
- **Weave:** healthcare-vertical plans Pro (from $199/mo), Elite, Ultimate; per-vertical features (dental insurance verification/practice analytics, optometry eyewear-ready notifications, veterinary vaccine reminders); "Call Intelligence" AI — [Weave pricing, official](https://www.getweave.com/pricing/).
- **ServiceTitan:** quote-based tiers Starter / Essentials / The Works; trades-only (HVAC, plumbing, electrical, roofing, garage door, pest control, landscaping, etc.); per-technician pricing; "AI Virtual Agent" Pro add-on — [ServiceTitan pricing, official](https://www.servicetitan.com/pricing).
- **Podium:** no published prices ("talk to our sales team"); AI Employee add-on to any plan; industry solutions for auto dealerships, aesthetics, home services, retail, enterprise — [Podium pricing, official](https://www.podium.com/pricing).
- **Birdeye:** quote-based by number of locations ("Pricing built around outcomes, not seat counts"); AI "coworkers" (BirdAI, Jay marketing, Myna ops/front desk incl. insurance verification, Robin CX); 13 industry verticals but unified packaging — [Birdeye pricing, official](https://birdeye.com/pricing/).
- **Kommo:** fetched templates page covers WhatsApp message templates and Salesbot examples (veterinary clinic), no packaged industry templates found — [Kommo templates](https://www.kommo.com/templates/).

### Inferences
- Gap the new platform can own: first-party, maintained, versioned industry packs (pipeline + fields + forms + AI scripts + modules) that update across clients, versus GHL snapshots that are static, third-party quality-variable and must be manually refreshed/pushed.
- Vertical SaaS wins on deep domain features (insurance verification, pricebooks, dispatch); a horizontal platform should integrate with them (PMS/FSM) rather than compete head-on.

### Gaps
- Could not research (search quota exhausted): HubSpot, Close, Pipedrive, Mindbody template/industry packaging; current GHL App Marketplace snapshot listings and named sellers' prices (e.g., Extendly, HL Pro Tools); Kommo industry solutions pages.

---

## B2. GHL pricing (2026), SaaS mode, white-label, AI add-ons, resale pricing

### Takeaway
Official 2026 tiers: Starter $97, Unlimited $297, Agency Pro $497 (formerly "SaaS Pro"; SaaS mode lives here), Enterprise custom; annual = 10x monthly. AI is extra: AI Employee $50 (Growth) or $97 (Unlimited) per sub-account/month, or pay-per-use; usage fees typically add 30–50%.

### Cited Findings
- [OFFICIAL pricing page](https://www.gohighlevel.com/pricing): Starter $97/mo or $970/yr, 3 sub-accounts; Unlimited $297/mo or $2,970/yr, unlimited sub-accounts, rebill phone & email at cost (no markup), basic API; Agency Pro $497/mo or $4,970/yr, SaaS mode, automated sub-account creation, rebill with markup, user/agent reporting, advanced API; Enterprise custom (dedicated CSM, custom dev, white-label mobile app, HIPAA, QBRs). Add-ons: AI Employee Growth $50/mo and Unlimited $97/mo per sub-account; premium support $500/mo; HIPAA $297/mo; white-label mobile app $497/mo; dedicated email IP $59/mo per IP; SEO $79/mo per sub-account. Core AI tools (Conversation AI, Voice AI, Content AI, Funnel AI, Reviews AI) on all plans, usage metered separately.
- User/Agent Reporting moved from Unlimited to Agency Pro — [search summary of affiliate pricing blogs, 3P](https://ghlcentral.com/gohighlevel-pricing/).
- AI usage (verified Sep 17 2026, citing HighLevel AI Products Pricing page updated Sep 14 2026) — [NetPartners, 3P affiliate](https://netpartners.marketing/gohighlevel-voice-ai-conversation-ai-pricing-2026/): Voice AI engine $0.045/min (down from $0.06 on May 20 2026) + TTS $0.015/min (OpenAI/Cartesia) to $0.170/min (ElevenLabs V3); speech-to-speech $0.10/min (Gemini Live) or $0.20/min (OpenAI realtime); telephony ~$0.012–0.017/min; Conversation AI token-billed (~$0.002–0.005 short SMS reply; ~$0.02–0.08 chat conversation); AI Employee Growth = 1,000 responses + 100 minutes; Unlimited = unlimited inbound calls, SMS/chat responses, booking (fair use); Content AI $0.063/image, $0.0945 per 1,000 words; premium workflow actions $0.01/execution.
- Q1 2026: AI Employee made a paid add-on (~£47/mo per sub-account) and Voice AI per-minute rates rose for lower-volume accounts — [search summary of 2026 review blogs, 3P](https://www.salesforge.ai/blog/gohighlevel-review) (unverified, contradicts later May 2026 price cut; both may be true at different dates).
- Real cost: modeled lean agency on $297 ≈ $328/mo; growth agency with AI across four accounts ≈ $704/mo; platform cost/client on $297 = $59.40 at 5 clients, $29.70 at 10, $11.88 at 25 — [The Stack Insiders, 3P, Oct 2026, analyzes Reddit threads Aug 2024–Jul 2026](https://www.thestackinsiders.com/blog/gohighlevel-pricing-reddit). Usage adds 30–50%; $497 plan can reach $650–750/mo; agencies pay $400–$1,700/mo — [search summary, 3P](https://netpartners.marketing/gohighlevel-disadvantages/).
- Resale: agencies bill clients $1–3 per voice minute — [search summary of NetPartners, 3P](https://netpartners.marketing/gohighlevel-voice-ai-conversation-ai-pricing-2026/); example AI Employee resale $197/mo per client (2x the $97 cost) — [NetPartners, 3P](https://netpartners.marketing/gohighlevel-voice-ai-conversation-ai-pricing-2026/).

### Inferences
- GHL's unit cost per SMB client for CRM+AI is roughly $12–60 platform share + $50–97 AI Employee + usage; agencies resell at several hundred per month. A replacement platform's cost floor must beat ~$60–160/client/month all-in to win on margin.

### Gaps
- Typical SaaS-mode resale tiers (e.g., $97/$297/$497 client plans) were not confirmed from a sourced page in this session.

---

## B3. Typical AI agency service packages and prices (2025–2026)

### Takeaway
Common pattern: one-time setup $1,500–5,000 per AI agent (more for multi-agent) plus $300–1,500/month retainer per client; database reactivation often sold performance-based; flat monthly fees with usage caps preferred over per-minute billing for SMBs.

### Cited Findings
- AI voice agent (Jan 8 2026): setup $1,500–5,000 single-purpose, $5,000–25,000 multi-agent; retainer $300–800 single, $1,000–3,000 multi. Packages: Starter receptionist $1,500–2,500 + $300–450/mo; Booking agent $2,500–4,000 + $450–650/mo; Full front desk $4,000–5,000 + $650–800/mo; platform cost floor ~$0.07/min; >80% gross margin on retainer; recommends flat fee with usage cap and value-based pricing — [Ciela AI, 3P vendor](https://ciela.ai/blogs/how-much-to-charge-for-ai-voice-agent).
- General AI automation agencies (2026): setup $1,500–15,000 + $300–5,000/mo; "most agencies charge a $1,500 to $3,000 setup fee, then a $500 to $1,500 monthly retainer per client"; done-for-you agent packages $2,000–10,000 setup — [search summary of AllAble / DigitalAgencyNetwork / thecrunch, 3P](https://digitalagencynetwork.com/ai-agency-pricing/).
- Database reactivation: pay-per-appointment, setup + per-appointment, or setup + revenue share — [Ciela database reactivation offer, 3P](https://ciela.ai/blogs/database-reactivation-ai-offer-for-agencies).
- SaaS AI receptionist benchmarks (what SMBs compare against): $25–300/mo; setup $0–$499 (e.g., Smith.ai $95, AgentZap $499) — [search summaries of Ringly, AgentZap, AIRA, 3P](https://agentzap.ai/blog/ai-receptionist-pricing-complete-cost-guide-2025).

### Inferences
- Agency retainers ($300–800/mo for a single voice agent) sit far above self-serve AI receptionists ($25–300/mo), so the agency value must be framed as done-for-you integration + CRM + outcomes; per-location pricing is natural for multi-location clients.

### Gaps
- No primary-source survey of done-for-you CRM-only or website package prices; per-location vs flat pricing prevalence not quantified. Reddit/YouTube breakdowns were not reachable after search quota ran out.

---

## B4. GHL weak spots agencies and SMB owners complain about

### Takeaway
Most-cited pain points: unpredictable usage-based costs and add-on creep (AI Employee per sub-account), steep learning curve/complexity, inconsistent support, frequent minor outages/regressions, weak mobile app, docs/API lag and v1 deprecation, and lack of data portability.

### Cited Findings
- Support is "the number-one complaint"; minor outages/regressions "roughly once every 2 to 4 weeks, lasting 15 minutes to 4 hours"; reports of workflow stalls, inbox issues, calendar sync failures, duplicate emails; learning curve 1–3 weeks to feel natural, 60–90 days to confidence — [search summaries of 2026 review/affiliate blogs, 3P](https://aigohighlevel.com/gohighlevel-review/), [NetPartners disadvantages, 3P](https://netpartners.marketing/gohighlevel-disadvantages-2026-honest-review/) (unverified estimates).
- Agencies report "usage fees really add up", one ~30% over budget after a year — [The Stack Insiders (Reddit-derived), 3P](https://www.thestackinsiders.com/blog/gohighlevel-pricing-reddit).
- Competitor (Inflowave, Apr 16 2026) lists unpredictable usage costs, mobile app problems, inconsistent support (reader-reported, unverified), weak Instagram DM handling, rebilling margin pressure; no specific outage dates or deliverability metrics — [Inflowave, 3P competitor](https://inflowave.io/resources/why-agencies-leaving-gohighlevel-2026).
- API/DX: docs lag releases, community Postman collections fill gaps, frequent unannounced UI changes break agency SOPs, v1 deprecation controversial ("Do NOT deprecate the V1 Api. Ever." among most-voted ideas) — [Supergood, 3P](https://supergood.ai/api-report-card/gohighlevel); ongoing 2026 doc/bug issues — [GitHub issues](https://github.com/GoHighLevel/highlevel-api-docs/issues).
- Portability: no conversation-history export natively — [Ideas board](https://ideas.gohighlevel.com/conversations/p/conversation-history).

### Inferences
- Exploitable positioning: predictable all-in pricing (AI usage included or capped), opinionated industry packs that work out of the box (less complexity than blank GHL + bought snapshot), first-party maintained packs, full data export (including conversations), and reliable support/SLA.

### Gaps
- No independent uptime data (e.g., status-page history) or email/SMS deliverability benchmarks were found; G2/Capterra rating figures not retrieved.
