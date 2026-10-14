# Partner portal review (Task 94 input, Ruling EN181)

Read-only review, 2026-10-13. Old portal: `C:\Users\Renan\Desktop\partner-portal` (15 commits, all 2026-09-25, `853aa45` to `978e2a2`). Paths below without a prefix are in the old portal; `CRM:` paths are in this repo. Not read: `app.env`, `dev.env`, `dev.db*`, `videos/`. Nothing was run.

Size: 1,040 lines of source in `src/*.js` (plus `styles.css`), 61 tests in 7 files (admin 12, config 11, db 5, ghl 5, login 9, referrals 12, status 7). One dependency, `nodemailer` 10.0.10 pinned (package.json:15, README.md:9).

---

## 1. What the old portal does today

### 1.1 Runtime and deploy
- Plain `node:http` server, Node 24 or newer (package.json:7-9, server.js:1,33-36). SQLite through `node:sqlite` in WAL mode with foreign keys on (db.js:1,63-67).
- Gmail SMTP on 465 through nodemailer, with file and URL access turned off (server.js:19-27).
- Config comes from the environment and the app will not start on a bad value: DB_PATH, HOST, PORT, BASE_URL (https only, or http on localhost), SMTP_USER/PASS, ADMIN_EMAIL (a list), ALERT_EMAILS (defaults to the first admin), GHL_TOKEN (config.js:6-65).
- DEV_MODE prints emails to the terminal and uses a fake GHL. It is refused unless the platform is Windows, the host is loopback and BASE_URL is localhost (config.js:9-42, server.js:14-18,30-31, ghl-dev.js:1-37).
- Deploy target is a separate Linux VM ("Content Intel VM") with its own system user, code under `/opt` (read-only), data under `/var/lib` (mode 700/600), a hardened systemd unit and a Caddy site with HSTS. The script runs the tests first and installs nothing if they fail (deploy/setup.sh:2-6,24-25,27-35,55-90). It never writes a secret, and it stops if SMTP_PASS or GHL_TOKEN is empty (setup.sh:92-97). `scripts/push-secrets.sh` copies the two secrets to the server over SSH without printing them (push-secrets.sh:1-27).
- Dev helpers: `scripts/seed-dev.js` adds dummy partners and referrals and refuses to run outside DEV_MODE (seed-dev.js:9-13). `scripts/ghl-test-contact.js` creates one real GHL test contact, only when given `--yes`, and prints ids only (ghl-test-contact.js:1-39). `scripts/record-videos.mjs` drives headless Edge against the local dev portal to record two how-to videos (record-videos.mjs:1-5).

### 1.2 Data (SQLite, db.js)
| Table | Fields | Notes |
|---|---|---|
| `partners` (db.js:5-17) | id, partner_code `TP-####`, name, referral_name, email (unique, case-insensitive), is_admin, active, created_at | Admins are rows in this same table and need no code. `referral_name` must match GHL's "Referred By" spelling exactly (db.js:9). |
| `login_tokens` (db.js:20-25) | token_hash (PK), partner_id, expires_at, used_at | Only the hash is stored. |
| `sessions` (db.js:27-33) | id_hash (PK), partner_id, csrf_token, expires_at | |
| `referrals` (db.js:37-54) | id, partner_id, ghl_contact_id, first_name, last_name, interest (credit, funding, both), outcome (created, existing_contact), consent_text_version, consent_at, created_at, cached_status (one of 5 words), status_checked_at | Phone, email and notes are sent to GHL and not stored here (db.js:35-36). Ownership comes from partner_id, never from GHL fields. |

No table exists for commissions, payouts, agreements, W-9s or an audit log.

### 1.3 Screens and routes (app.js, admin.js, referrals.js)
| Route | Who | What |
|---|---|---|
| `GET /healthz`, `GET /styles.css` | anyone | app.js:51-60 |
| `GET/POST /login` | visitor | Asks for an email. Same response whether or not the address belongs to a partner. The mail is sent without awaiting it, so the response time is the same either way. Limit: 10 per IP per 15 minutes (app.js:71-95, 25). |
| `GET /login/confirm?t=` | visitor | Shows only a button, so mail scanners that open the link do not use it up (app.js:97-107). |
| `POST /login/confirm` | visitor | Uses the link once and sets the `pp_session` cookie (HttpOnly, Secure, SameSite=Lax, 7 days) (app.js:109-117, 24; auth.js:30-45). |
| `POST /logout` | signed in | Needs the CSRF token (app.js:119-128). |
| `GET /` | signed in | Tiles: Send a referral, My referrals, and Manage partners for admins (app.js:140-151). |
| `GET/POST /refer`, `GET /refer/thanks` | partner | Referral form and thank-you page (referrals.js:68-160). |
| `GET /referrals` | partner | My referrals, newest 200 only (referrals.js:32-33,195-199). |
| `GET /admin`, `POST /admin/partners` | admin | Partner list and Add partner (admin.js:49-80,106-117). |
| `POST /admin/partners/:id/(deactivate,activate,resend,edit)` | admin | admin.js:22,119-153 |
| `GET /admin/partners/:id/referrals` | admin | One partner's referrals with GHL links (admin.js:32,86-92; referrals.js:202-206). |

### 1.4 Flows
- **Sign-in by email link**: a 15-minute link, one use, at most 3 live links per partner. Expired tokens and sessions are deleted each time a link is issued (auth.js:3-28). The 7-day session is stored hashed, with a per-session CSRF token (auth.js:41-44). Every request re-checks that the partner is active (auth.js:48-53). Partners and admins sign in the same way.
- **Admin**: the email addresses in ADMIN_EMAIL are created or promoted on every start (server.js:11, db.js:58-61). Admin actions:
  - Add a partner. The next code is `max+1` (admin.js:39-41).
  - Deactivate. This also ends the partner's sessions and voids their unused links (admin.js:124-128).
  - Reactivate.
  - Edit name, referral name and email. An email change signs the partner out (admin.js:129-144).
  - Resend a sign-in link (admin.js:147-152).
  - View a partner's referrals.
  - Messages come from a fixed list, so nothing from the URL is echoed back (admin.js:4-15).
- **Referral submit** (referrals.js:94-153):
  - Checks: names of 1 to 50 characters with no control characters and no `<>` (12-15); a US phone stored as +1 (17-24); a valid email; interest; notes up to 1,000 characters; the consent box, whose text is "This person asked me to refer them and agreed to be contacted by Trifecta." (7). The entries stay on the form when it is refused (115).
  - Limit: 20 referrals per partner per hour (117-120, app.js:26).
  - GHL `createReferralContact` (ghl.js:58-76):
    - It searches for a duplicate by email, then by phone (ghl.js:44-53).
    - If the person exists, the contact is not changed and the outcome is `existing_contact`.
    - Otherwise it creates the contact with source "Partner Portal", the tags `partner-referral` and `partner-referral-<interest>`, and the custom fields Referred By and Affiliate Email (ghl.js:62-71).
    - A duplicate reported during create counts as existing (ghl.js:73).
  - If GHL fails, nothing is saved and the partner is asked to retry (referrals.js:122-129).
  - The row is saved with consent version `v1` and the consent time (131-132).
  - "Lead Received" email to the partner, which never says whether the person was new or existing (58-66, 134).
  - Existing contact: an email to the admins, and the partner always sees "Received" (135-136, 186).
  - New contact: a team alert email with name, phone, email and interest, the subject "please call within 1 hour" and a GHL link (48-56, 138). Then a GHL note with the partner's notes (140-141), and Lead Status set to "Lead" unless the interest is funding-only (143-144). If either step fails, the admins get an email asking them to do it by hand (146-148).
  - Redirects to the thank-you page, so a refresh never resubmits (151-152).
- **Status sync with GHL** (referrals.js:162-181, status.js, ghl.js:93-98):
  - Statuses are read when the list is viewed. Each one is cached for 10 minutes, with at most 25 GHL calls per view.
  - The status is the furthest open card across the LEADS and Funding pipelines only (status.js:2-3,7-8,10-28,34-51). Lost or abandoned shows "Not moving forward"; won shows "Enrolled" (43-44).
  - An unknown stage shows "Received" and is logged (45, referrals.js:173). Once "Enrolled", the status never changes, so a later payment or suspension stage is never shown (status.js:35).
  - If a GHL call fails, the last known status stays (referrals.js:176-178).
  - Only pipelineId, stageId and status leave the GHL client (ghl.js:92-98).
- **Alerts**:
  - Team alert and "needs a look" alert go by email to ALERT_EMAILS (referrals.js:44,48-56).
  - The partner gets "Lead Received" (59-66) and sign-in emails (app.js:28-41).
  - A failed email is logged without the address (app.js:38, referrals.js:36-43).

---

## 2. What is good and should be kept

Keep the behaviour and the ideas. The wording below is our own; do not copy the old text one-to-one.

1. **Enumeration-safe sign-in**: the same page and the same timing for unknown, inactive and real addresses (app.js:89-93, auth.js:11-12). Keep it for the CRM partner sign-in.
2. **Link opens a button, the button signs in**, because mail scanners pre-open links (app.js:97-107). The CRM already does this for `/u/` (CRM: src/app/(public)/u/[token]/route.ts header). Use it for partner sign-in links too.
3. **Only hashes stored; one use; 15-minute life; at most 3 live links per address; expired rows trimmed** (auth.js:3-28). This matches the CRM's `newLinkToken`/`tokenHash` (CRM: src/lib/proposals/token.ts:6-15) and EN148's hash-only rule.
4. **Deactivating, or changing the email, ends sessions and voids unused links** (admin.js:124-128,140-143).
5. **Origin check on every POST plus a per-session CSRF token with a timing-safe compare** (app.js:62-66, auth.js:59-64). A strict CSP. `Referrer-Policy: same-origin`, chosen on purpose because `no-referrer` breaks the Origin check (http.js:7-15). A 10 KB form limit that keeps draining the body (http.js:3,40-54).
6. **Ownership decided by our own row, never by external fields**, and every partner read filtered by the signed-in partner (db.js:35, referrals.js:31-34). In the CRM, put that filter inside SQL definers so no page can forget it.
7. **Privacy of status**:
   - Only chosen pipelines can reach a partner, so a client, billing or dispute stage name never leaks (status.js:1-3).
   - "Once won, always won" (status.js:35).
   - An existing contact shows only "Received" and the partner is never told the person was already known (referrals.js:58,186).
8. **Existing contacts are never changed or re-attributed**; the team is alerted instead (ghl.js:55-60, referrals.js:135-136).
9. **The referral never fails because of an email**; failures are logged without addresses or bodies (referrals.js:36-43; ghl.js:19-23 never logs a GHL response body).
10. **Speed to lead**: the team alert asks for a call within 1 hour (referrals.js:51-52). Keep it as a task due in 1 hour plus an in-app alert.
11. **Post-redirect-get after a submit; only the first name is echoed back** (referrals.js:151-160).
12. **Form validation**: names of 1 to 50 characters, no control characters and no `<>`; US phone normalized to +1 (matching the CRM's E.164 check, CRM: core_schema.sql contacts.phone); notes up to 1,000 characters with a hint not to type credit details (referrals.js:12-24,87,108-115). Entries kept when the form is refused.
13. **Rate limits**: 10 sign-in requests per IP per 15 minutes, 20 referrals per partner per hour (app.js:25-26).
14. **Consent captured with a version and a time** (db.js:47-48, referrals.js:6-7,132).
15. **Deploy hygiene worth noting for the lawyer packet and release notes**: tests run before install, secrets typed only on the server, a pinned and reviewed dependency (setup.sh:24-25,92-97; README.md:5-11).
16. **The how-to video recorder** (record-videos.mjs) is a good idea. Use the CRM's Playwright setup (CRM: playwright.config.ts) to record partner how-tos from demo data.

---

## 3. Problems and gaps

| # | Problem | Where | Impact |
|---|---|---|---|
| P1 | **No commissions, payouts, statements, W-9 or partner agreement** of any kind | db.js:4-55 (whole schema) | EN181's core money features do not exist. |
| P2 | **Single tenant, hard-coded to one GHL location**: location id, custom field ids, pipeline and stage ids | ghl.js:9-17, status.js:7-27, ghl-dev.js:6-7 | Cannot serve a second client or EN181's "any industry" programs. |
| P3 | **GHL is the source of truth**. Phone, email and notes live only in GHL. If GHL is down the referral is lost (the partner must retry). Status is polled from GHL with up to 25 calls per page view | db.js:35-36, referrals.js:122-129,163-181 | Fails when GHL fails. The CRM replaces this with its own contacts and deals. |
| P4 | **Consent is the partner's statement, not the business owner's**. Only a version and a time are kept: no IP, no user agent, no copy of the text, no owner confirmation | referrals.js:7,89,114; db.js:47-48 | Weak evidence under funding-offer-policy ("the owner asks or opts in"). |
| P5 | **Not funding-first and not business-only**. "Credit repair" and "Both" are offered, and no business name or owner check is asked for | referrals.js:10,82-86; db.js:43 | Conflicts with funding-offer-policy (business owners only) and credit-repair-hold. |
| P6 | **Wrong status word for funding**: a Funded card shows "Enrolled" | status.js:23,5 | A funded referral reads as a credit enrolment. |
| P7 | **Unknown GHL stages show "Received" silently** (only logged). The Funding map has 5 stages, and stages such as "Sent to Ashley" (memory funding-go-direct) are not in it | status.js:21-27,45 | Partners see a stale status. |
| P8 | **Attribution by free-text name**: `referral_name` must match GHL spelling exactly | db.js:9, admin.js:8,73 | A typo breaks the attribution GHL workflows rely on. |
| P9 | **Admins sign in with an email link only, with no second factor**, yet see every partner's referrals and GHL links | config.js:50-53, server.js:11, admin.js:83-84 | Weaker than CRM staff, who need password + MFA at aal2 (CRM: src/proxy.ts:39-46). |
| P10 | **No audit log** of admin actions (add, edit, deactivate, resend) | admin.js:106-153 | Nobody can see who changed a partner's email. |
| P11 | **Rate limits are kept in process memory** and reset on restart. The IP is taken from the last X-Forwarded-For entry, which is right only behind this Caddy | limits.js:2-3,18-25 | Does not carry over to Vercel serverless (many instances). The CRM reads the first entry (CRM: src/lib/signing/link.ts:168-171). |
| P12 | **The team alert email carries the referred person's phone and email in plain text** to a mailing list | referrals.js:52-53 | In the CRM, use in-app alerts with a link instead. Task 82 alerts are redacted (CRM: 20261013085325_team_alerts.sql:4-6). |
| P13 | **Notes are not checked for sensitive numbers on the server**, only hinted on the form, and go into GHL notes as typed | referrals.js:87,140-141 | The CRM has `private.reject_sensitive` / `redact_text`. |
| P14 | **No claim or attribution review** for existing contacts. The partner sees "Received" forever and staff cannot grant credit | referrals.js:135-136,186 | Lost goodwill and disputes with partners. |
| P15 | **No referral link**, only the signed-in form | app.js:135-138 | EN181 asks for a referral link. |
| P16 | **One user per partner**: an ISO with several reps shares one email | db.js:11 | |
| P17 | **List capped at 200 rows, no paging or search**; the admin table has no search | referrals.js:33, admin.js:36-38 | |
| P18 | **Dates fixed to America/New_York** | referrals.js:26 | The CRM uses the client's time zone (CRM: clients.timezone). |
| P19 | **Separate server to run and patch** (VM, Caddy, systemd, SMTP app password) | setup.sh:2-6, app.env.example:7-9 | Goes away inside the CRM. |
| P20 | **Partner codes stop at TP-9999** (CHECK constraint) | db.js:7, admin.js:40 | Minor. |
| P21 | **README still says "Not built yet"** | README.md:3 | Stale. |

---

## 4. How each piece maps into the CRM

### 4.1 Reuse (no new code beyond wiring)
| Old piece | CRM piece to reuse |
|---|---|
| GHL contact create and duplicate search (ghl.js:44-76) | `contacts` in the program's client (CRM: core_schema.sql contacts, `contacts_email_idx`/`contacts_phone_idx`) and the existing match-one-contact lookup (CRM: 20261011052718_engine_match_one_contact.sql). |
| GHL LEADS/Funding cards (status.js) | `opportunities` in the funding pack's `business_funding` pipeline (CRM: packs/overlays/funding.json; stages new_application … funded:won, declined_by_all/changed_mind/not_qualified:lost). |
| Status mapping | Stage kinds open, won and lost, plus a per-stage partner word (4.2). |
| Consent box | Append-only `consents` rows (CRM: core_schema.sql consents; src/lib/consents.ts:3-14) for the business owner's email, and voice when they ask for a call. **Never sms for a funding referral.** The send gate already limits funding and credit-repair texts to status texts only (CRM: 20261011050735_send_gate.sql:385,403-404). |
| Sign-in link token | `newLinkToken`/`tokenHash`/`isLinkToken` (CRM: src/lib/proposals/token.ts:6-15), the hash-only EN148/EN153 pattern (CRM: 20261013175307_link_tokens.sql:1-12), and a route outside the proxy like `/d/` and `/s/` (CRM: src/proxy.ts:53-61). The service role is reached through `scopedDb` (CRM: src/lib/signing/link.ts:8-11). |
| Referral link | The signed id-only link pattern (CRM: src/lib/automation/links.ts:1-38) with a new kind, or a random public code per partner (4.2). |
| Team alert email | The "Notify the team" step (`internal_notice`, channels task, email and in_app; CRM: src/lib/automation/catalog.ts:57-59,153-173) plus `notification_add` (CRM: 20261013085325_team_alerts.sql:60-70). |
| "Lead Received" email | The client's own email sender (CRM: src/lib/signing/mail.ts:18-20, `emailSenderFor`), sent through the send gate as transactional email. |
| Partner agreement and W-9 | Our e-sign: `signing_create`/templates (CRM: 20261013144804_signing.sql:1-35, 20261013203551_signing_fields.sql:1-24). The signer is read from a contact, so **each partner is also a contact** in the program's client. The signed copy is stored as vault class `contract` (signing.sql:26-31). |
| W-9 TIN | `vault_values` kind `ssn` or `ein` on the partner's contact (CRM: 20261009144235_vault.sql:62-80): encrypted, masked to the last 4, opened only with MFA and a reason. **Do not collect the TIN as a signing text field**: `signing_field_fill` passes text through `redact_text`, which removes SSNs (signing_fields.sql:513). |
| Money rules | `private.money_client_ids()` (CRM: 20261009094940_client_grants.sql:44, newest body 20261012194253_client_trash_grants.sql:17) and `private.audit_money()` (CRM: 20261010094949_funding_money.sql:152). |
| Money mutations | The definer style of `commission_clawback` (CRM: 20261010122426_commission_events.sql:44-70): check the money rule first, then lock the row, then append the event. |
| Free-text guard | `private.reject_sensitive` (CRM: 20261009102656_sensitive_guard.sql:50). |
| Engine | `private.engine_emit` (CRM: 20261011050739_engine_events.sql:64) and new trigger specs beside `document.*` (CRM: src/lib/automation/catalog.ts:458-619). |
| Old GHL ids during import | `sync_map` (record_type `contact`, `ghl_id`) maps an old `ghl_contact_id` to a CRM contact after the GHL import (CRM: core_schema.sql sync_map). |

**Separate from lender money.** Partner commissions must never touch `deal_fees`, `commissions` or `lender_commission_rules` (CRM: funding_money.sql:36-93; lenders.sql:122-137). The memory funding-go-direct says "Do not build a partner or referral split into the funding money section by default". That note is about the lender-side split (Ashley). EN181 orders referral-partner commissions, so they get their own tables that only **read** the fee.

### 4.2 Proposed data model (new tables)
All tables are client-scoped (`client_id` cascades, composite keys `(client_id, id)`, `created_at`/`updated_at` with `set_updated_at`, an index on every foreign key), as the CRM does everywhere.

```
partner_programs      one per client that runs a program
  client_id (unique), public_code (random, unique; used in /partners/<code>), name shown to partners,
  pipeline_keys text[] (only these pipelines are ever shown to partners, as status.js:1-3),
  attribution_days int default 90 [A], earn_on ('fee_paid' | 'funded') default 'fee_paid' [A], active

partners              the partner company or person
  id, client_id, contact_id (not null: e-sign signer and email recipient), code 'P-<n>' unique per client,
  kind ('iso','accountant','agency','past_client','other'), status ('invited','active','paused','ended'),
  ref_code (random 10+ chars, unique; the public referral link), agreement_signer_id / w9_signer_id (signing_signers),
  w9_received_on, tin_on_file boolean (derived from vault_values; never the number), payout_note text (reject_sensitive:
  how they are paid outside the app, never an account number), legacy_id (import), timestamps

partner_users         people who sign in for a partner (P16)
  id, client_id, partner_id, email (unique per client, lower()), name, role ('owner','member'), active, last_sign_in_at, legacy_id

partner_login_links   id, client_id, partner_user_id, token_hash bytea unique, expires_at, used_at          (auth.js:20-25)
partner_sessions      id_hash bytea pk, client_id, partner_user_id, csrf_hash, expires_at, created_at     (auth.js:27-33)

referrals             one row per referral
  id, client_id, partner_id, partner_user_id, contact_id, opportunity_id, business_name, source ('form','link'),
  outcome ('created','existing_contact','claim_approved','claim_declined'), consent_version, consent_text_sha256,
  consent_at, consent_ip, consent_user_agent, owner_confirmed_at (null until the owner confirms, see 5.1),
  legacy_id, created_at
  unique (client_id, opportunity_id)  -- one partner per deal

commission_rules      staff set; money rule
  id, client_id, partner_id (null = program default), pipeline_key, product (null = any),
  kind ('percent_of_fee','flat'), rate_bp (0..10000), flat_cents, earn_on override, starts_on, ends_on

commission_lines      what a partner earned
  id, client_id, partner_id, referral_id, opportunity_id, rule_id, kind ('earned','reversal'),
  amount_cents (reversal negative), status ('pending','approved','paid','void'), earned_on,
  approved_by, approved_at, payout_id, note (reject_sensitive)
  unique (client_id, referral_id, kind) for 'earned'

payouts               recorded, paid outside the app
  id, client_id, partner_id, total_cents (sum of its lines, checked), paid_on, method ('check','ach','wire','other'),
  reference (reject_sensitive), created_by
```

Per-stage partner words: add a nullable `partner_words` column to `pipeline_stages`. The funding pack fills defaults:
- new_application: "Received"
- pre_qualified … docs_complete: "Gathering documents"
- in_review … decisions_in: "With lenders"
- offer_accepted, closing: "Closing"
- funded: "Funded"
- lost kinds: "Not moving forward"

A null value falls back to the stage kind: open is "In progress", won is "Won", lost is "Not moving forward". This fixes P6 and P7.

### 4.3 RLS sketch
- **Staff** (authenticated, MFA through the proxy):
  - Read `partner_programs`, `partners`, `partner_users` and `referrals` where `client_id = any(array(select private.accessible_client_ids()))`.
  - Write `partners` and `partner_users` through definers for owners and admins (`private.admin_client_ids()`, as signing_templates; signing_fields.sql:4-6).
  - `commission_rules`, `commission_lines` and `payouts` are readable only under `private.money_client_ids()`. Writes go only through definers (`commission_line_approve`, `commission_line_void`, `payout_record`), audited by `audit_money`. No member deletes a money row (as funding_money.sql:7-8,111-128).
- **Partners** never get an `auth.users` row. That keeps them out of agency membership, the proxy and every existing policy.
  - `partner_login_links` and `partner_sessions`: all privileges revoked from anon and authenticated; the service role only.
  - The `/partners/*` routes resolve the session hash, then call service-role definers that take `(p_client_id, p_session_hash)` and filter by that session's `partner_id` inside SQL: `partner_referrals_list`, `partner_commission_lines`, `partner_payouts`, `partner_referral_submit`. This is the old "every read filters by partner" rule (referrals.js:31) made impossible to skip.
  - The partner definers return **only**: first name and last initial, business name, date, partner words, commission amount, line status, and payout date. Never `value_cents`, the fee, the rate or the base (EN10, EN181).
- **anon**: nothing. The referral link page posts to a route that uses the service role after a token check and the rate limits.

### 4.4 Screens
**Partner side** (`/partners/<program code>/…`, outside the proxy, light theme, plain HTML that works without JavaScript):
- Sign in: email, then "Check your email", then a confirm button.
- Home: referral link with a copy button, "Refer a business", and counts for this month (sent, funded, earned, paid).
- Refer a business:
  - Owner's first and last name, business name, email, phone, what the funds are for (the pack's `purpose_of_funds` / `use_of_funds` fields), and optional notes.
  - Consent box worded in our own words: the owner asked to be contacted by email and phone, for their business.
  - No texting option.
- My referrals: date, name, business, partner words. Paged, with search.
- Commissions: lines (date, referral, amount, status) and a monthly statement (printable page and CSV).
- Payouts: date, total, method, reference.
- Documents: agreement and W-9 status with a "Sign now" link (the `/s/` link).
- Team (owner role only): add and remove members.

**Staff side** (`/clients/[clientId]/partners/…`):
- Partners list: status, documents, referrals, earned and paid. Search and filters.
- Add or invite a partner: creates the contact, partner, owner user and sends the invite.
- Partner detail: users, referrals, lines, payouts, documents, audit.
- Commission rules (settings, money rule).
- Approvals queue: pending lines, approve or void.
- Record payout: pick approved lines, then date, method and reference. Shows the partner's statement.
- Claims queue: existing-contact referrals, approve or decline credit (P14).
- A "Referred by <partner>" chip on the contact and deal pages.

### 4.5 Engine triggers and actions
- **Trigger `referral.received`**: subject is the deal (else the contact); vars are partner name, partner code and source. The pack workflow on it: `internal_notice` to the assigned person with task and in_app, the task due in 1 hour (keeps referrals.js:51), and a transactional "Lead received" email to the partner.
- **Trigger `partner.commission_earned`**: subject is the deal; vars are partner name and the amount, for staff only. It fires when a line is created as pending. The pack workflow on it alerts the money holders to approve.
- **Optional action** "Email the partner" (transactional, status words only). This can wait until asked; the workflow's `send_email` to the partner's contact already covers it.
- Existing triggers cover the rest: `document.signed` (agreement and W-9 returned) and `opportunity.stage_entered` with stage kind won (CRM: catalog.ts:485-501,600-604).

### 4.6 Migration from the old SQLite (`scripts/import-partner-portal.ts`)
- Run by Renan. Opens the database read-only (`node:sqlite`), is a dry run by default, and writes only with `--apply`. **It prints counts and row ids only, never names, emails or codes.** No network calls, no email.
- Order:
  1. Run the existing GHL contact import for the Trifecta Funding client first, so `sync_map` holds the GHL ids.
  2. For each non-admin `partners` row (admins are skipped; staff are CRM members): find or create a contact by email, create `partners` (keep the old TP code in `code`, `legacy_id` = old id, status active or ended from `active`) and one owner `partner_users`.
  3. For each `referrals` row: contact through `sync_map(contact, ghl_contact_id)`; the deal is the contact's newest deal in a program pipeline, if any. Keep `consent_version` `v1`, `consent_at` and the old consent text's sha256. Outcome is copied as is.
  4. Unmatched referrals are kept with `contact_id` null and listed by legacy id for staff.
- Not copied: `login_tokens` and `sessions` (everyone signs in fresh), and `cached_status` (the CRM computes it).
- Idempotent: `unique (client_id, legacy_id)` on partners, partner_users and referrals.
- Cutover: switch the old service off, redirect `partners.trifectacreditsolutions.com` to the program's sign-in page, and email partners a fresh sign-in link from the staff screen (one by one or "send to all active").

---

## 5. Improvements beyond the old portal (ranked)

| Rank | Improvement | Why | Size |
|---|---|---|---|
| 1 | **Owner's own consent**. The referral link lets the owner fill in their own details with their own consent box (IP, user agent, text hash recorded). A partner-submitted referral sends the owner one transactional email, "<Partner> referred you; confirm you want us to contact you". Staff are told before and after the confirmation; until it, a human call is allowed but no marketing email | funding-offer-policy: "the owner asks or opts in"; fixes P4 | M |
| 2 | **Business owners only, funding first**: business name required, a "for my business" tick, no consumer or credit-repair choice on funding programs, and **never sms** (no sms consent row is written) | funding-offer-policy, credit-repair-hold; EN181; fixes P5 | S |
| 3 | **Commission lines, approvals, payouts and statements**: percent of fee or flat; earned on fee paid by default (no commission on a fee never collected), or on funded per rule; a reversal line when a paid fee is voided; staff approve before a line is payable | The core of EN181; fixes P1 | L |
| 4 | **Partners see only their own lines and amounts** (no deal value, fee, rate or base). Whether to show the rate is a decision for Renan (see the end), because a percent plus an amount reveals the fee | EN10, EN181 | S |
| 5 | **Agreement and W-9 through our e-sign; payouts held until both are on file**: the TIN goes into the vault (MFA to open), "TIN on file" shows as yes or no | EN181; tax reporting; keeps SSNs out of signing fields (signing_fields.sql:513) | M |
| 6 | **Status from our own pipeline, live**, with per-stage partner words and only the program's pipelines shown | Removes GHL polling and fixes P3, P6, P7 | S |
| 7 | **Attribution rules**: one partner per deal; an existing contact goes to a claims queue; an attribution window (90 days [A]) for link clicks; no free-text names | Fixes P8, P14; fewer disputes | M |
| 8 | **Speed to lead inside the CRM**: `referral.received` produces a task due in 1 hour plus an in-app alert to the assigned person, with no contact data in the alert text | Keeps referrals.js:51; fixes P12 | S |
| 9 | **Team members per partner** (owner and members) | ISOs and agencies have reps; fixes P16 | S |
| 10 | **Staff MFA and an audit trail** come free: staff manage partners inside the app; partner admin acts audited (`audit_settings` / `audit_money`) | Fixes P9, P10 | S |
| 11 | **Year-end payout report**: totals paid per partner per year as CSV, with "TIN on file", for 1099 filing (threshold and form checked in Verify first, not assumed) | Tax filing | S |
| 12 | **Rate limits in the database**: login links per user from `partner_login_links` (3 live, as auth.js:21-22); referrals per partner per hour by counting `referrals`; a small per-IP counter for the public link page and sign-in, with a hidden honeypot field (no CAPTCHA library) | Works on serverless; fixes P11 | S |
| 13 | **Partner how-to videos** recorded by Playwright from demo data | Keeps record-videos.mjs's idea | S |
| 14 | **Sensitive-number guard** on notes, references and payout notes | Fixes P13 | S |

Not recommended: multi-tier commissions and PayPal payouts from GHL J14 (CRM: docs/product/GHL-PARITY.md:309). Multi-tier is not asked for and carries MLM-like risk; EN181 says payouts are paid outside the app.

---

## 6. Proposed task split

**94a: Spec, partners and sign-in** (lane after R2; EN181 asks for a short spec first)
- Spec in the ledger (brainstorm, then spec). Migration for `partner_programs`, `partners`, `partner_users`, `partner_login_links`, `partner_sessions` with RLS. Staff screens: list, add or invite, edit, pause or end, resend link. Partner sign-in, home and sign-out.
- Acceptance:
  - (1) An unknown, a paused and a real email get the same page, and only the real one gets a link.
  - (2) Opening the link does not sign in; the button does, once; the link dies after 15 minutes.
  - (3) At most 3 live links per user.
  - (4) Pausing a partner or changing a user's email ends that user's sessions and voids their links.
  - (5) A POST without a matching Origin or CSRF token gets 403.
  - (6) Staff without access to the client see no partners (RLS test as another agency's member).
  - (7) anon and authenticated have no privilege on the session and link tables.
  - (8) Every staff change is audited.

**94b: Referrals, consent and status**
- "Refer a business" form, public referral link page (`/partners/<code>/r/<ref_code>`), owner confirmation email, contact and deal created in the program pipeline (or claim when the contact exists), consent rows (email and voice only), `referral.received` trigger plus a pack workflow (task due in 1 hour, in-app alert, partner "Lead received" email), My referrals with partner words, staff claims queue, the chip on contact and deal.
- Acceptance:
  - (1) Missing business name, owner tick or consent: refused with the entries kept.
  - (2) A funding referral writes no sms consent, and no text can go to it as marketing (send gate test).
  - (3) An existing contact is not changed, the partner sees "Received" only, and staff get a claim.
  - (4) A partner's list shows only their own referrals, even with another partner's id in the request.
  - (5) A won deal shows "Funded" and stays so after a later stage move.
  - (6) A stage in a pipeline outside `pipeline_keys` is never shown.
  - (7) 21 referrals in an hour: the 21st is refused.
  - (8) Notes with an SSN-like number are refused.
  - (9) Partner pages never contain the deal value (string check on the rendered page).

**94c: Agreement and W-9**
- Agreement and W-9 templates sent through `signing_create_from_template` to the partner's contact. W-9 TIN typed into a vault form (not a signing field) as `vault_values` ssn or ein. Documents status on both sides.
- Acceptance:
  - (1) The signed agreement and W-9 are stored as vault `contract` and shown as signed.
  - (2) The TIN is stored encrypted; staff see the last 4 only; opening it needs MFA and a reason and is logged.
  - (3) The TIN never appears in a signing field, an event, a message or a log.
  - (4) The partner sees "Sign now" until signed.

**94d: Commissions and payouts**
- `commission_rules`, `commission_lines`, `payouts`; line creation on fee paid (or funded per rule); reversal on void; approvals; payout record (blocked without agreement and W-9 on file); statements (page and CSV); `partner.commission_earned` trigger; year-end CSV.
- Acceptance:
  - (1) A 10% of fee rule on a paid fee of $2,500.00 makes one pending line of $250.00; a double event makes one line.
  - (2) A flat $300 rule makes $300.00.
  - (3) A void after payout makes a −$300.00 reversal line.
  - (4) A member without the money grant reads no rule, line or payout, and gets 42501 "client not found" from every money definer (no oracle).
  - (5) A payout's total equals its lines, and a line can be in only one payout.
  - (6) A payout is refused while the agreement or W-9 is missing.
  - (7) The partner's commission page and CSV contain no fee, rate, base or deal value.
  - (8) Every rate, amount and status change is audited.

**94e: Import and cutover**
- `scripts/import-partner-portal.ts` as in 4.6, plus a cutover checklist (old service off, redirect, fresh links).
- Acceptance:
  - (1) The dry run writes nothing.
  - (2) `--apply` twice adds nothing the second time.
  - (3) Output contains no email, name or partner code (test on fixture data with known strings).
  - (4) Admin rows are skipped.
  - (5) A referral whose GHL id is not in `sync_map` is kept with no contact and listed by legacy id.
  - (6) Old TP codes are kept.

---

## Decisions for Renan
1. Should partners see their commission **rate**, or only the amount? A percent plus an amount reveals the fee.
2. Is a commission earned on **fee paid** (recommended) or on **funded**?
3. Attribution window for referral links: 90 days [A]?
4. Should the old portal's credit-repair referrals still be accepted, or should programs be funding only until credit repair resumes?
