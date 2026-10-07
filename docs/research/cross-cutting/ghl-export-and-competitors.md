# GoHighLevel export / import and competitor benchmarks (as of October 2026)

The platform needs two GHL jobs:

- **Export:** push a pack (structure + data) into a client's own GHL sub-account.
- **Import:** migrate a client out of GHL.

Source labels: **[OFFICIAL]** = HighLevel docs, help center or pricing page; **[3P]** = third-party (often affiliate sites or competitors; treat as claims); **[COMMUNITY]** = GitHub issues or the ideas board.

## 1. Authentication: which path for which client

| | Private Integration Token (PIT) | OAuth 2.0 Marketplace app |
|---|---|---|
| Created by | Agency or sub-account admin, scopes picked at creation [OFFICIAL] | Platform registers the app; a location / agency admin installs it [OFFICIAL] |
| Lifetime | Static until rotated (rotate every 90 days with 7-day overlap; up to 20 per agency and per location) [OFFICIAL] | Access token 1 day (86,399 s); refresh token 1 year, **single-use** (each refresh issues a new one) [OFFICIAL; 3P] |
| Webhooks | **No** (webhooks route only to OAuth apps) [3P] | **Yes**, configured only in the marketplace app dashboard; scopes editable only while the app is in draft [OFFICIAL] |
| Rate limits | Unpublished [3P] | 100 requests / 10 s burst; 200,000 / day per app per location (or company) [OFFICIAL] |
| Best for | **"Contacts-only" export:** the client pastes a sub-account PIT. One-way push, lowest friction | **"Full setup" + two-way sync:** target user = sub-account. The client's sub-account admin installs it, so the client's agency does not need Agency Pro |

Notes:

- Plan gating: Unlimited ($297) has "basic API access"; Agency Pro ($497) has "advanced API access" and automated sub-account creation [OFFICIAL]. Agency-level tokens need Agency Pro [3P].
- Base URL `https://services.leadconnectorhq.com`. Every request needs a `Version` header (current `v3`, dated June 11, 2026). v1 API keys are end-of-life [3P; OFFICIAL pages show `Version: v3`].
- Sandbox / trial accounts get PITs at 25 requests / 10 s and 10,000 / day [OFFICIAL via 3P].
- An official MCP server exists at `services.leadconnectorhq.com/mcp/` (OAuth and PITs) [3P].
- **Engineering rule:** store refresh tokens transactionally. Single-use rotation loses tokens on concurrent refresh.
- **Unverified:** the agency → location token exchange (`POST /oauth/locationToken`), and whether a *private* marketplace app can be installed by sub-accounts of a different agency. Check "App distribution / target user" before choosing private vs public listing.

Sources: [Private Integrations help](https://help.gohighlevel.com/support/solutions/articles/155000003054-private-integrations-everything-you-need-to-know); [OAuth FAQs](https://marketplace.gohighlevel.com/docs/oauth/Faqs/index.html); [Webhook guide](https://marketplace.gohighlevel.com/docs/webhook/WebhookIntegrationGuide/index.html); [pricing](https://www.gohighlevel.com/pricing); [Conduyt](https://conduyt.com/resources/gohighlevel-api/); [dev.to](https://dev.to/autogencrm/getting-started-with-the-gohighlevel-api-auth-webhooks-and-common-gotchas-5fo3); [Sandbox PIT](https://marketplace.gohighlevel.com/docs/oauth/SandboxPIT).

## 2. What the API can write (export capability)

| Resource | Create / update via API? | Limits and quirks | Source |
|---|---|---|---|
| **Custom fields** | Yes: `POST /locations/:locationId/customFields` (v3) | Types: TEXT, LARGE_TEXT, NUMERICAL, PHONE, MONETORY, CHECKBOX, SINGLE_OPTIONS, MULTIPLE_OPTIONS, FLOAT, TIME, DATE, TEXTBOX_LIST + more; Labs-only: URL, USER, DATE_TIME, RICH_TEXT. `model` = `contact` or `opportunity` only (no custom-object model listed). Doc gaps (#300, #329) | [Create Custom Field](https://marketplace.gohighlevel.com/docs/ghl/locations/create-custom-field/index.html); [GitHub issues](https://github.com/GoHighLevel/highlevel-api-docs/issues) |
| Custom values, tags | Yes (`/locations/{id}/customValues`, `/tags`) | — | [withone.ai mirror, 3P](https://www.withone.ai/knowledge/high-level?page=8) |
| **Pipelines + stages** | **Yes, new in 2026:** `POST/PUT/DELETE /opportunities/pipelines` | Names unique per location; stage names unique per pipeline; PUT **replaces the whole stages array** (include `id` to keep stages; opportunities in removed stages move to the lowest remaining stage); **DELETE removes the pipeline and all its opportunities**. Pre-2026 guides saying "read-only" are outdated | [Pipelines API](https://marketplace.gohighlevel.com/docs/ghl/opportunities/pipelines/); [issue #248](https://github.com/GoHighLevel/highlevel-api-docs/issues/248) |
| **Contacts** | Yes: create, update, delete, **upsert**, lookup by email / phone (max 20 per page), search, duplicate check | Upsert matching follows each location's "Allow Duplicate Contact" setting. No bulk-create endpoint found. Bugs: `additionalEmails` not writable (#262); gender dropped on upsert (#313); multiple phones missing (#331). A 3P guide claims no upsert (contradicted by official docs) and that updates replace the whole tags array (plausible, unverified) | [Contacts API](https://marketplace.gohighlevel.com/docs/ghl/contacts/contacts/); [RocketLauncher, 3P](https://rocketlauncher.ai/api/contacts-create-update-recipes) |
| Opportunities | Yes: CRUD, search, lost reason, followers | Needs pipelineId / stageId from the created pipeline | [Pipelines page](https://marketplace.gohighlevel.com/docs/ghl/opportunities/pipelines/) |
| Tasks, notes, appointments (per contact) | Yes (contact sub-resources) | Calendar free-slots need millisecond timestamps, max 31 days per call | [Contacts API](https://marketplace.gohighlevel.com/docs/ghl/contacts/contacts/); [dev.to, 3P](https://dev.to/autogencrm/getting-started-with-the-gohighlevel-api-auth-webhooks-and-common-gotchas-5fo3) |
| Workflows, forms, funnels, AI bots | **No reliable API create.** Workflows list-only (believed); forms create unconfirmed; funnel components not fully exposed; newer AI Employee surfaces lack API | Must come from a **snapshot** or be rebuilt | [Supergood, 3P](https://supergood.ai/api-report-card/gohighlevel) |
| Conversation / message history import | Unconfirmed | — | — |

**Recommended export order (full setup):**

1. Custom fields
2. Tags
3. Pipelines (create)
4. Contacts (upsert, after the platform's own lookup by email then phone)
5. Opportunities
6. Tasks / notes

**Mapping rules:**

- Persist GHL IDs in a mapping table.
- Treat tags as **add-only** through the Tags sub-resource.

## 3. Snapshots: the hybrid for workflows, forms and AI bots

**What the API can do** [OFFICIAL]:

- List snapshots.
- Create a share link: `POST /snapshots/share/link`, with `share_type` = `link` (one-time), `permanent_link`, `agency_link` (restricted to agency relationship numbers) or `location_link` (one sub-account).
- Read push status (between dates, and the last push per location).

**What it cannot do:** create or refresh a snapshot, or load one into an existing sub-account. Loading is a UI flow done by the receiving side. (A 3P audit says "snapshot operations unavailable via API", which overstates it.)

**Contents:**

- **Included:** pipelines, custom fields, custom objects, tags, smart lists, trigger links, workflows, Agent Studio, Conversation AI, Voice AI agents, forms, surveys, funnels, websites, email templates, campaigns, calendars, dashboards, memberships, documents / contracts, review settings, WhatsApp templates, ad campaigns.
- **Excluded:** contacts, appointments, conversations and history, messages, reputation data, live activity, Stripe connections, integrations / third-party connections, phone numbers, contact-to-contact associations.
- Snapshots don't auto-update. You refresh, then push to linked accounts. Loading into an existing sub-account offers per-asset override / skip.

**Recommended flow:**

1. Keep **one GHL snapshot per industry pack** in the platform's own agency (workflows, forms, funnels, AI bots). Refresh it manually.
2. Generate a `location_link` or `agency_link` via the API for the client.
3. The client imports it in the UI.
4. The platform pushes fields, pipelines, contacts and opportunities via the API.

For clients who only need structure + data, an API-only push works without a snapshot.

Sources: [Snapshots API](https://marketplace.gohighlevel.com/docs/ghl/snapshots/snapshots/index.html); [Create share link](https://marketplace.gohighlevel.com/docs/ghl/snapshots/create-snapshot-share-link/index.html); [Snapshots overview](https://help.gohighlevel.com/support/solutions/articles/48000982511-snapshots-overview); [share URL help](https://help.gohighlevel.com/support/solutions/articles/155000003380-how-to-get-snapshot-url-).

## 4. Rate limits, webhooks and known bugs

- **Limits:** 100 requests / 10 s burst; 200,000 / day per app per location.
  - Headers: `X-RateLimit-Limit-Daily`, `X-RateLimit-Daily-Remaining`, `X-RateLimit-Interval-Milliseconds`, `X-RateLimit-Max`, `X-RateLimit-Remaining`.
  - The burst cap is the real constraint. 10k contacts + opportunities + notes ≈ 30k+ calls ≈ ~1 hour.
  - Build a per-location token-bucket queue that reads the headers (inference).
- **Webhooks** (OAuth only):
  - 50+ events: contacts, tags, opportunities, tasks, notes, appointments, invoices, products, associations, locations, users.
  - Ed25519 `X-GHL-Signature`. RSA `X-WH-Signature` was scheduled for deprecation on **Sept 1, 2026**.
  - Up to 12 retries with backoff. A circuit breaker pauses URLs that get >10,000 webhooks and <90% success over two ~3-day checks.
  - Verify signatures against **raw body bytes**.
- **Known webhook bugs (2026):**
  - TaskCreate missing contactId and body (#332).
  - Note events missing userId, title and attachments (#312).
  - Attachments missing in Contact webhooks (#324).
  - Undeclared path placeholders (#326).
  - Rule: **use webhooks as change signals, then re-fetch the record.**
- **Developer experience:**
  - Docs lag releases.
  - Unannounced UI changes.
  - The v1 deprecation was controversial.
  - A 3P audit grades the API "D" (docs poor, stability mixed).

Sources: [OAuth FAQs](https://marketplace.gohighlevel.com/docs/oauth/Faqs/index.html); [Webhook guide](https://marketplace.gohighlevel.com/docs/webhook/WebhookIntegrationGuide/index.html); [GitHub issues](https://github.com/GoHighLevel/highlevel-api-docs/issues); [Supergood](https://supergood.ai/api-report-card/gohighlevel).

## 5. Import: migrating a client out of GHL

| Data | How it comes out | Source |
|---|---|---|
| Contacts | Native CSV export per sub-account (no automation history) or API pagination | [SeldonFrame, 3P competitor](https://www.seldonframe.com/guides/can-you-export-gohighlevel) |
| Custom fields, pipelines, opportunities, tasks, notes, appointments | API pagination. **No bulk-export endpoint**; paginate each resource | [Supergood, 3P](https://supergood.ai/api-report-card/gohighlevel) |
| Conversation history | **No native export** (open idea, merged with a Dec 2024 thread). A third-party marketplace app exports SMS, email, WhatsApp, Messenger, IG DM and GBP messages to CSV / JSON, pay per export (posted Mar 1, 2026). Whether the API returns full history for all channels is unverified | [Ideas board](https://ideas.gohighlevel.com/conversations/p/conversation-history) |
| Workflows, funnels, forms, AI bots | Not portable. **Rebuild from the platform's industry pack.** This is the selling point: the pack replaces the snapshot | [SeldonFrame, 3P](https://www.seldonframe.com/guides/can-you-export-gohighlevel) |
| Consent / suppression lists, audit history, integrations | Preserve separately. **Consent records matter for TCPA**, so import opt-outs first | Same |
| After cancellation | Data not saved is gone. Archive active threads and anything tied to open deals or compliance | [SeldonFrame switch guide, 3P](https://www.seldonframe.com/guides/how-to-switch-from-gohighlevel) |

**Importer design:**

1. Use an OAuth app the client installs.
2. Paginate in this order:
   1. Custom fields
   2. Pipelines / stages
   3. Contacts
   4. Opportunities
   5. Tasks / notes
   6. Appointments
   7. Conversations / messages
3. Handle call recordings, form-submission files and payment links separately (unverified).

## 6. Competitor and pricing benchmarks

### GoHighLevel (the platform being replaced) [OFFICIAL unless noted]

| Plan / add-on | Price | Notes |
|---|---|---|
| Starter | $97/mo ($970/yr) | 3 sub-accounts |
| Unlimited | $297/mo ($2,970/yr) | Unlimited sub-accounts; rebill phone / email at cost; basic API |
| Agency Pro (formerly SaaS Pro) | $497/mo ($4,970/yr) | SaaS mode; rebill with markup; automated sub-account creation; advanced API; user / agent reporting (moved from Unlimited, 3P) |
| Enterprise | Custom | Dedicated CSM, custom dev, white-label mobile app, HIPAA, QBRs |
| AI Employee | $50/mo (Growth: 1,000 responses + 100 minutes) or $97/mo (Unlimited, fair use) per sub-account | Q1 2026 reports of it becoming a paid add-on and Voice AI rate rises (3P), then a May 2026 price cut. Both may be true at different dates |
| Other add-ons | HIPAA $297/mo; white-label app $497/mo; premium support $500/mo; dedicated email IP $59/mo; SEO $79/mo per sub-account | — |
| AI usage (3P, citing HL page updated Sept 14, 2026) | Voice AI engine $0.045/min (from $0.06 on May 20, 2026) + TTS $0.015–$0.170/min; speech-to-speech $0.10–$0.20/min; telephony ~$0.012–$0.017/min; Conversation AI ~$0.002–$0.005 per short SMS reply, ~$0.02–$0.08 per chat; Content AI $0.063/image | [NetPartners, 3P](https://netpartners.marketing/gohighlevel-voice-ai-conversation-ai-pricing-2026/) |
| Real cost (3P, Reddit-derived) | Lean agency on $297 ≈ $328/mo; growth agency with AI on 4 accounts ≈ $704/mo; platform cost per client on $297: $59.40 at 5 clients, $29.70 at 10, $11.88 at 25. Usage adds 30–50%; agencies pay $400–$1,700/mo | [The Stack Insiders](https://www.thestackinsiders.com/blog/gohighlevel-pricing-reddit); [NetPartners](https://netpartners.marketing/gohighlevel-disadvantages/) |
| Resale | Agencies bill $1–$3 per voice minute; AI Employee resold at ~$197/mo (2x cost) | [NetPartners, 3P](https://netpartners.marketing/gohighlevel-voice-ai-conversation-ai-pricing-2026/) |

**Inference:**

- GHL's unit cost per SMB client for CRM + AI is roughly $12–$60 of platform share + $50–$97 AI Employee + usage.
- A replacement must beat roughly **$60–$160 per client per month all-in** to win on margin.

### How competitors package industries

| Competitor | Packaging | Price | Source |
|---|---|---|---|
| GoHighLevel | Industry setup outsourced to **snapshots**. 26 HighLevel templates; third-party snapshots sell from under $100 to $1,000+; niche SaaS on GHL (Enrollio for dance, SalonOps for salons) | Snapshots one-time | [SupplyGem, 3P](https://supplygem.com/gohighlevel-snapshots/) |
| Vendasta | Resellable "AI Workforce" bundles (Conversations AI, Reputation AI, CRM AI, Social AI, Local SEO, Campaigns Pro); up to 65% wholesale discount. Its "Snapshot Report" is a prospect audit, not a template | Starter $99, Professional $499, Premium $999, Enterprise custom (minimum-spend plans). **Conflict:** older listings $649 / $1,279 | [Vendasta pricing](https://www.vendasta.com/pricing); [RevenueGeeks](https://revenuegeeks.com/software/vendasta) |
| Keap | Generic automation templates (20+ categories), not industry packs | From $299/mo annual, 2 users, +$39/user | [Keap pricing](https://keap.com/pricing) |
| Weave | Healthcare vertical built in (dental insurance verification, optometry notifications, vet vaccine reminders); Call Intelligence AI; 39,625 locations (end 2025) | Pro from $199/mo; Elite; Ultimate | [Weave pricing](https://www.getweave.com/pricing/) |
| ServiceTitan | Trades only; per-technician; AI Virtual Agent add-on | Quote-based: Starter / Essentials / The Works | [ServiceTitan pricing](https://www.servicetitan.com/pricing) |
| Podium | Solutions for auto dealers, aesthetics, home services, retail; AI Employee add-on | No published prices | [Podium pricing](https://www.podium.com/pricing) |
| Birdeye | 13 verticals, unified packaging; AI "coworkers" (incl. front desk / insurance verification) | Quote-based by locations | [Birdeye pricing](https://birdeye.com/pricing/) |
| Kommo | WhatsApp templates and Salesbot examples; no packaged industry templates found | — | [Kommo templates](https://www.kommo.com/templates/) |

Positioning gap (inference): **first-party, maintained, versioned industry packs** (pipelines + fields + forms + AI scripts + compliance flags) that update across clients. GHL snapshots, by contrast, are static, vary in third-party quality and must be refreshed by hand. Integrate with vertical systems (PMS / FSM / AMS) rather than compete with their deep features.

### Vertical incumbents the packs meet (from the industry notes)

| Industry | Incumbent marketing / CRM tool | Price anchor |
|---|---|---|
| Dental / vet | Weave | From $199/mo |
| Med spa / salon / studios | Mindbody Messenger[ai], Zenoti HyperConnect, Vagaro reminders | Not given |
| Gyms / boxes / MA | PushPress Grow; Zen Planner; Spark; Kicksite | $329; $198–$348; $199 (or $239); $49–$199 |
| Auto repair | Steer | $189 / $479 / $629 (+$100 websites) |
| Cleaning | ZenMaid; Launch27 | $19/user (+$4/seat); free up to 10 users |
| Real estate | Follow Up Boss | $69/user; $499 (10 users); $1,000 (30 users) |
| Insurance | AgencyZoom | $99 single-location; $149 / $199 / $349 |
| Retail (e-com) | Klaviyo | ~$30–$45 at 1,000 contacts; $360–$510 at 25,000 |
| Coaches | Kajabi; GoHighLevel | $149–$399; $97–$497 |
| Consultants / creatives | HoneyBook (~55k paying); Dubsado (120k+ users) | Not given; **no public API, no bulk export** |

### AI agency service packages (what SMBs are quoted)

| Package | Setup | Monthly | Source |
|---|---|---|---|
| AI voice: starter receptionist | $1,500–$2,500 | $300–$450 | [Ciela, 3P vendor](https://ciela.ai/blogs/how-much-to-charge-for-ai-voice-agent) |
| AI voice: booking agent | $2,500–$4,000 | $450–$650 | Ciela |
| AI voice: full front desk | $4,000–$5,000 | $650–$800 | Ciela |
| AI voice: multi-agent | $5,000–$25,000 | $1,000–$3,000 | Ciela (platform cost floor ~$0.07/min; >80% gross margin on retainer) |
| General AI automation | Most $1,500–$3,000 (range $1,500–$15,000) | Most $500–$1,500 (range $300–$5,000) | [DigitalAgencyNetwork et al., 3P](https://digitalagencynetwork.com/ai-agency-pricing/) |
| Database reactivation | Pay-per-appointment, setup + per-appointment, or setup + revenue share | — | [Ciela](https://ciela.ai/blogs/database-reactivation-ai-offer-for-agencies) |
| Self-serve AI receptionists (what SMBs compare to) | $0–$499 (Smith.ai $95; AgentZap $499) | $25–$899 | [AgentZap, vendor](https://agentzap.ai/blog/ai-receptionist-pricing-complete-cost-guide-2025) |

Agency retainers for a single voice agent ($300–$800/mo) sit above the usual self-serve price (AgentZap, a vendor: most small businesses pay $109–$299/mo for 24/7 with booking; full range $25–$899/mo). The value must be framed as done-for-you integration + CRM + outcomes. Flat fees with usage caps are preferred over per-minute billing for SMBs (Ciela).

## 7. GHL weak spots → positioning

| Complaint | Evidence | Positioning |
|---|---|---|
| Unpredictable usage costs and add-on creep | Agencies report usage "really adds up"; one was ~30% over budget after a year; the AI Employee is per sub-account | Predictable all-in pricing with AI usage included or capped |
| Complexity / learning curve | 1–3 weeks to feel natural, 60–90 days to confidence (3P estimates) | Opinionated industry packs that work on day one |
| Support and reliability | Support is "the number-one complaint"; minor outages every 2–4 weeks lasting 15 min–4 h (3P, unverified) | SLA and reliable support |
| Weak mobile app, weak Instagram DM handling | Competitor-reported (Inflowave) | Strong unified inbox |
| API / docs lag; v1 deprecation | 3P audit; "Do NOT deprecate the V1 Api. Ever." among top ideas | Stable, documented API |
| Poor portability | No native conversation-history export | **Full data export, including conversations** |

Sources: [The Stack Insiders](https://www.thestackinsiders.com/blog/gohighlevel-pricing-reddit); [aigohighlevel](https://aigohighlevel.com/gohighlevel-review/); [NetPartners](https://netpartners.marketing/gohighlevel-disadvantages-2026-honest-review/); [Inflowave, 3P competitor](https://inflowave.io/resources/why-agencies-leaving-gohighlevel-2026); [Supergood](https://supergood.ai/api-report-card/gohighlevel).

## 8. Gaps

- Not confirmed:
  - The location-token exchange endpoint.
  - Private-app installs across agencies.
  - Per-endpoint scope strings.
  - Pagination contracts for `/contacts/search` and `/opportunities/search`.
  - Forms, users and conversation write endpoints.
  - Whether `POST /locations` still accepts `snapshotId`.
- Not researched: HubSpot, Close, Pipedrive and Mindbody industry packaging; current GHL marketplace snapshot sellers and prices; Kommo industry pages.
- No independent GHL uptime or deliverability data; G2 / Capterra ratings not retrieved.
- Typical SaaS-mode resale tiers (e.g., $97 / $297 / $497 client plans) not sourced.
- No primary survey of done-for-you CRM or website package prices; per-location vs flat pricing prevalence not quantified.


## Corrections (2026-10-07 fact-check)

- Self-serve AI receptionist price: $25–$300/mo → $25–$899/mo (AgentZap, vendor); source relabeled from "3P" to vendor.
- "Agency retainers ($300–$800/mo) sit far above self-serve ($25–$300/mo)" → "sit above the usual self-serve price" (most small businesses pay $109–$299/mo; full range $25–$899/mo). "Far above" no longer holds against the full range.
