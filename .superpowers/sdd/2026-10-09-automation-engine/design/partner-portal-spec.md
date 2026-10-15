# Partner portal: spec (Task 94a; Rulings EN181, EN182)

Written 2026-10-14 before any 94a code. Inputs: `partner-portal-review.md`, EN181, EN182, memory funding-offer-policy, funding-go-direct, ux-priority, the brand rule ("Trifecta" only). Mode: Operate (partners and staff come to finish a task). Mockups: `mocks/partners/*.png` (1440 and 390), source `mock-src/partners*.mjs`.

94a builds only: programs, partners, partner users, sign-in links, sessions, sign-in rate limits, the staff screens and the partner sign-in and home. 94b referrals, 94c agreement and W-9, 94d commissions and payouts, 94e import and cutover are out of scope and only named here so the model leaves room for them.

---

## 1. Where it lives

| Who | Address | Shell |
|---|---|---|
| Partner | `/partners/<program code>` and below, on the app's own domain | Its own minimal layout under `(public)`: no app shell, always the light theme, the Trifecta logo and the program's name. No CRM navigation, no tool names. Outside the proxy (no Supabase session, no `/login` redirect), like `/s/` and `/d/`. |
| Staff | `/clients/<id>/funding/partners` and `/clients/<id>/funding/partners/<partnerId>` | The app shell. A "Partners" item in the client menu's Funding group (funding clients only). |

- The program code is a random 12-character lowercase code, made by the database. It is the program's public address, not a secret.
- Every `/partners/*` answer sends: `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: same-origin` (not `no-referrer`: that makes browsers send `Origin: null` on a form post, which would break the Origin check; same-origin still never sends the address to another site), `Cache-Control: private, no-store`, `frame-ancestors 'none'`, `X-Frame-Options: DENY`.

## 2. Data model

Client-scoped tables (`client_id` cascades, `created_at`/`updated_at` with `set_updated_at`, an index on every foreign key).

```
partner_programs     one per client (unique client_id)
  id, client_id, code (random, unique), name (shown to partners; defaults to the client's name), kind ('funding' only for now;
  EN182: a setting, so credit repair can return as a new allowed value)

partners             a partner company or person
  id, client_id, code ('P-0001' per client; 94e keeps old TP- codes here), name, kind ('iso','accountant','agency','past_client','other'),
  status ('active','paused')

partner_users        the people who sign in for a partner (94a: one per partner, made with it; team members are a later step)
  id, client_id, partner_id, name, email (stored lower-case, unique per client), last_sign_in_at

partner_login_links  id, client_id, partner_user_id, token_hash bytea unique, expires_at (15 minutes), used_at, created_at
partner_sessions     id_hash bytea primary key, client_id, partner_user_id, expires_at (7 days), created_at
partner_sign_in_tries ip_hash bytea, at   (rate limit: 10 per address per 15 minutes; the address is stored only as a SHA-256)
```

Left for later tasks, on purpose: `contact_id` on partners (94c: the e-sign signer), `ref_code` and attribution (94b), `referrals`, `commission_rules`, `commission_lines`, `payouts` (94b, 94d). Partner commission tables will never touch `deal_fees`, `commissions` or `lender_commission_rules` (funding-go-direct, EN182).

## 3. Access (RLS and functions)

**Partners never get a CRM login** (no `auth.users` row), so no existing policy can ever match them.

- Staff (authenticated, MFA): read `partner_programs`, `partners`, `partner_users` where `client_id = any(array(select private.accessible_client_ids()))`. No member writes a row directly.
- Owners and admins of the client's agency change things only through definers (`private.require_client_admin`: aal2, else 42501; staff get CR007). Each writes an audit row with the member:
  - `partner_program_save` (funding clients only, PT002) → `partner.program_saved`
  - `partner_add` (makes the partner and its first person) → `partner.added`
  - `partner_update` (name, kind) → `partner.updated`
  - `partner_user_update` (name, email; a changed email signs the person out and voids their links) → `partner.user_updated`
  - `partner_set_status` (pause signs everyone out and voids their links; resume) → `partner.paused` / `partner.resumed`
  - `partner_link_issue` (Send a sign-in link) → `partner.link_sent`
- `partner_login_links`, `partner_sessions`, `partner_sign_in_tries`: every privilege revoked from anon and authenticated. Only the service role, and only through the functions below.
- The partner side calls service-role definers that take the program code and a hash, and filter inside SQL by the signed-in person's own partner, so no page can forget the filter:
  - `partner_sign_in_request(code, email, ip, token_hash)` → `sent` (with the address and names for the email), `none`, or `limited`
  - `partner_sign_in_confirm(code, token_hash, session_hash)` → true once, then false
  - `partner_session_read(code, session_hash)` → the person's name and email, their partner's name and code, the program's name; null when the session is unknown, expired, paused, or of another program
  - `partner_sign_out(code, session_hash)`
- Partners never see amounts, fees, rates, deal values, SSNs or tax numbers. 94a stores none.

## 4. Sign-in by email link

Kept from the old portal (review §2), rebuilt on the CRM's link-token pattern (`newLinkToken`/`tokenHash`, hash-only storage, EN148):

1. **Same screen for every address.** An unknown, a paused and a real email all get "Check your email". Only a real, active one gets a link. The email is sent after the answer (Next `after()`), so the answer never waits for it. (A known email still adds a few database steps, a few milliseconds, well below network noise.)
2. **The link opens a button.** `GET /partners/<code>/sign-in/<token>` only shows "Sign in"; mail scanners that open links do not use them up. The button posts to `/partners/<code>/sign-in/<token>/confirm`.
3. **Hash only, one use, 15 minutes, at most 3 live per person.** A 4th request inside 15 minutes sends nothing; the 3 links already sent still work (same screen). Expired links are trimmed when a new one is asked for. Known nuisance: someone who knows a partner's email can make the portal send that person about 12 sign-in emails an hour; a per-person cool-down is added only if abuse is ever seen.
4. **Session:** a random 256-bit cookie `partner_session`, HttpOnly, SameSite=Lax, Secure on https, path `/partners/<code>`, 7 days. Only its SHA-256 is stored. Every page re-checks the person and partner are still active. Signing in again ends the person's older session (one live session per person; Task 94b).
5. **Origin and CSRF:** every POST must carry an `Origin` equal to the app's own origin (`APP_URL`), else 403. Sign-out also needs a CSRF token: the SHA-256 of `"csrf:" + session token`, compared in constant time. It is never stored; only the cookie holder can compute it.
6. **Rate limits in the database** (serverless-safe): 10 sign-in requests per address per 15 minutes; 3 live links per person.
7. **Bodies:** posts over 4 KB are refused.
8. **Email:** sent through the client's own email sender (Resend or Gmail, `businessEmail`). Plain text; it names the program and says the link works for 15 minutes, once, and where to ask for a new one. It is not stored in `messages` (it carries a live sign-in link, EN14) and nothing logs the address or the link.
   - **Deviation:** the brief says "else the platform sender". The app has no platform sender today. With no sender connected, no email goes; the staff page says so in words and the partner sees the same "Check your email" screen. See Decisions.

## 5. Screens

### Partner side (light theme, Trifecta logo, the program's name)

**Sign in** (`/partners/<code>/sign-in`)
- h1 "Partner sign-in"; under it "<Program name> partner portal".
- One field "Email" and the button "Email me a sign-in link". Under it: "No password needed. We'll email you a link that works for 15 minutes."
- After the post: h1 "Check your email", status "If this email belongs to a partner, a sign-in link is on its way. It works once, for 15 minutes." and the link "Use a different email". The typed address is never put in the page's address.
- Messages (fixed list, nothing echoed from the address bar): expired or used link, too many tries ("Too many tries. Wait 15 minutes and try again."), signed out.

**Link page** (`/partners/<code>/sign-in/<token>`)
- h1 "Sign in to <Program name>", "Press the button to sign in on this device.", button "Sign in". An expired link sends the person back to Sign in with "That sign-in link has expired or was already used. Enter your email for a new one."

**Home** (`/partners/<code>`; no session → Sign in)
- Header: logo, program name, the person's name, "Sign out".
- h1 "Welcome, <first name>". Empty state "Your referrals will show here", with "Each business you refer will be listed here with where it stands."
- "Your details": partner, partner code, your email, "To change these, contact <program name>."

### Staff side (app shell)

**Partners** (`/clients/<id>/funding/partners`)
- No program yet: page header "Partners" with "People and firms who send you businesses to fund. They sign in to their own portal with an email link." and a card "Start your partner program": Program name (prefilled), Program type ("Business funding", the only choice now), "Start the program" (owners and admins; staff read "An owner or admin can start the program.").
- With a program: header with the count line ("3 partners · 2 active"), the primary button "Add a partner" (owners and admins).
  - A line "Partners sign in at <full address>" with a Copy button.
  - No email sender: a warning line "Connect an email account in Settings → Connections, or partners will not get their sign-in links." with the link.
  - Table: Partner (name, code) · Type · Person (name, email) · Last sign-in ("Never" or date) · Status (Active / Paused, icon plus word). Each name links to the partner's page. Below 768 px the rows stack.
  - "Add a partner" opens a collapsible form: Partner name, Type, Person's name, Person's email; button "Add and send sign-in link". The status message says whether the email went.
  - "Program settings" collapsible: name and type.
  - Empty list: "No partners yet. Add your first partner and we'll email them a sign-in link."

**Partner detail** (`/clients/<id>/funding/partners/<partnerId>`)
- Back link "Partners"; h1 the partner's name; status badge; meta "P-0001 · ISO or broker · Added Oct 14, 2026".
- Actions (owners and admins): "Send a sign-in link" (primary), "Pause partner" / "Resume partner" (pausing asks to confirm: "Pause <name>? They are signed out and their sign-in links stop working.").
- "Sign-in" section: person, email, last sign-in. "Edit person" collapsible (name, email; "Changing the email signs them out.").
- "Details" section with an "Edit details" collapsible (name, type).
- "Referrals" section: "Referrals will show here once this partner sends them." (94b).

## 6. Copy rules

Plain words, no tool names ("Supabase", "Resend" never shown to partners), no AI, no promises, the brand is "Trifecta" (never "Trifecta Credit Solutions"). Partner pages never mention amounts, fees, rates or approval odds.

## 7. Tests (94a)

- pgTAP: a session reads only its own partner, and never another program's; another agency's staff read no rows; assigned staff read but cannot write (CR007); link one use, 15-minute expiry, 3 live max; 11th try from one address is `limited`; unknown and paused emails get `none` and no link; pause and email change end sessions and void links; anon and authenticated have no privilege on links, sessions and tries and no execute on the partner-side functions; every staff change writes its audit row; a non-funding client cannot start a program.
- Integration: the round trip through the routes with the Resend mock; a scanner's GET does not use the link; an unknown email gets the same answer and no email; a POST with a foreign or missing Origin, or sign-out without the CSRF token, gets 403.
- E2E: an owner adds a partner, the partner opens the emailed link in a fresh browser, presses Sign in and sees the empty home; axe on each screen; 390 px.

## 8. Decisions for Renan

1. **No platform email sender exists.** Partner sign-in links go through the funding client's own connected email (Resend or Gmail). Should Trifecta have a platform sender for system email (sign-in links, invites) so it works before a client connects one? Small task; needs a sending domain.
2. **Session length:** 7 days, as the old portal. Shorter (1 day) once commission amounts appear (94d)?

---

## 9. Task 94b: referrals, consent and status (written before 94b code, 2026-10-14)

Inputs: review §6 "94b" and its acceptance (1)–(9), EN181, EN182, EN207, memory funding-offer-policy (business owners only, with their consent, never by text), funding-go-direct (nothing touches lender money), ux-priority. Mockups: `mocks/partners/mock-partner-refer-*.png`, `mock-partner-referrals-*.png`, `mock-referral-link-*.png` (source `mock-src/partners-94b.mjs`).

### 9.1 Data

- `partner_programs.pipeline_keys text[]` (default `{business_funding}`, at least one key). A referral's new deal goes to the first key's first stage. Partners only ever get a word for a deal in one of these pipelines (acceptance 6).
- `partners.ref_code`: 16 lower-case hex characters taken from a random (v4) UUID, unique, made by the database: about 60 random bits, since one of the 16 is the UUID's fixed version digit. The public referral link is `/partners/<program code>/r/<ref_code>`. Not a secret, but unguessable, so links cannot be enumerated.
- `referrals` (staff read through `accessible_client_ids`; nobody writes directly; every write goes through a definer):
  `id, client_id, partner_id, partner_user_id (null for the link), source ('form','link'), contact_id, opportunity_id (unique per client: one partner per deal), first_name, last_name, business_name (as typed; the partner sees these, never the CRM's contact), purpose, notes (at most 1,000, reject_sensitive), outcome ('created','existing_contact','claim_approved','claim_declined'), consent_version, consent_sha256 (the exact text ticked), owner_consent_at, owner_ip, owner_user_agent (the owner's own consent: at submission on the link, at confirmation for a form referral), confirm_hash, confirm_expires_at (the owner's confirmation link, hash only, 14 days [A]), funded_at, decided_by, decided_at, created_at, updated_at`.

### 9.2 Who refers, and consent

- **Business owners only, funding only (EN182).** Business name is required, plus a tick that the person owns or runs the business. No consumer or credit-repair choice.
- **Partner form** (signed in): the partner ticks "This is a business, and the person I am referring owns or runs it." and "The owner asked me to refer them and agreed that <Program> may contact them by email and phone about funding for their business." **No consent row is written on the partner's word.** A new contact gets one transactional email asking the owner to confirm (link, then a button, like sign-in). Pressing it records the owner's own consent: `consents` rows **email and voice, purpose marketing, granted**, source `partner_referral`, evidence = version, text hash, time, address, browser. Until then staff may call by hand; nothing in the app grants marketing email.
- **Referral link** (the owner fills in their own details): the owner ticks "I own or run this business, and I am asking about funding for the business." and "I agree that <Program> may contact me by email and phone about funding for my business." **Double opt-in (EN210):** the contact and deal (or the claim) are made at once, but no consent row is written until the owner presses the button in the same confirmation email ("You asked <Program> about funding…"), as on the form. The thank-you page says to press the button in the email.
- **Never sms.** No path writes an sms consent row; a funding client's marketing texts are refused by the send gate anyway (acceptance 2 is a send-gate test).
- Consent text version `v2` (the old portal's was `v1`). The hash is of the exact text shown, program name included.

### 9.3 New or existing contact

- The program's client is searched by email, then by phone (US numbers, stored `+1...`). **An existing contact is never changed** and gets no email: the referral is saved as `existing_contact` with no deal, the partner sees "Received", and staff get a claim (acceptance 3).
- New: a company (business name), the contact (names, email, phone, company, source "Partner referral", tag `partner_referral`) and a deal (name = business name, `use_of_funds` = purpose) in the program pipeline's first stage. The partner's note, if any, is a note on the deal.
- **Claims queue** (staff Partners page; owners and admins decide): "Give credit" links the contact's newest open deal in a program pipeline that no referral holds yet, else makes one. It writes **no consent** (review I1): staff decide credit, never consent, and an existing contact is never changed. The consent helper never grants a channel whose newest row is revoked (the missed-call guard). "No credit" closes it. Both audited (`partner.claim_approved` / `partner.claim_declined`). The partner sees "Received" either way until a linked deal moves.

### 9.4 Status words (partner side)

Five words, from the referral's own deal only (no stage names, amounts, fees or rates; acceptance 9):

| Word | When |
|---|---|
| Received | no deal yet (a claim, or the deal was removed), or the deal is in its pipeline's first stage |
| In review | any other open stage, or a deal moved outside the program pipelines (that stage is never named) |
| Approved | stage `offer_accepted` or `closing` |
| Funded | the deal ever entered a won stage of a program pipeline (`funded_at`, set by a trigger; it stays Funded after any later move, acceptance 5) |
| Not a fit | a lost stage |

ponytail: the Approved keys are named in SQL for the funding pack; a per-stage word column comes if a second kind of program needs its own words.

### 9.5 Limits and guards

- 20 referrals per partner per hour (form and link together, counted under a lock on the partner row; acceptance 7).
- Referral link: 5 per address per hour [A] (counted from the stored address) and a hidden honeypot field (a filled one gets the thank-you page and nothing is saved). No CAPTCHA library.
- Notes refuse an SSN or card number (CR020, the same check as notes; acceptance 8). Names refuse control characters and `<>`, at most 50 characters each; business at most 200.
- Every POST: the app's Origin; the partner form also carries the session's CSRF token. A paused partner's link page says the link is not active.

### 9.6 Engine

- New trigger **`referral.received`** ("A partner sends a referral", group Contacts): subject the deal, else the contact (a claim). `{{event.partner}}` (partner name) and `{{event.partner_code}}`; match key `source` (form or link).
- Funding pack **v6** adds the template **"Partner referral received"** (installed off, like every template): "Notify the team" (assigned person, alert in the app; no contact data in the words) and "Create a task" ("Call the business owner {{event.partner}} referred") due in 1 hour.
- **Every referral alerts the client's owners and admins in the app at once (EN209)**, outside any workflow (`notification_add`, key `referral:<id>:<person>`, so a retry adds nothing). The words name the partner and the business typed, never the owner's email or phone; the link goes to the deal, or to Partners for a claim. The Partners page says so, and that the template adds the call task when switched on.
- The partner's **"Referral received"** email is sent by the portal itself through the client's own sender (after the answer), not by the workflow: the engine's email step writes to the run's contact (the business owner), never to a partner. It names the business the partner typed and says where to see its status. It never says whether the person was new or already known.

### 9.7 Screens

Partner side (the portal header gains three links: Home, Refer a business, My referrals):
- **Home**: "Refer a business" (primary), "Your referral link" with Copy, a line "This month: N sent, N funded", the 5 newest referrals with "See all referrals", and Your details.
- **Refer a business** (`/refer`): Owner's first name, last name, Business name, Email, Phone, What are the funds for? (select), Notes (optional; "Do not include Social Security, card or account numbers."), the two ticks, "Send referral". Refused entries stay on the form with the reason by each field. After sending: My referrals with "Referral sent. If we need the owner to confirm, we'll email them." (true for a known contact too, so the partner never learns which)
- **My referrals** (`/referrals`): search by name or business, 25 per page; date, owner (first name and last initial), business, status word. Empty state.
- **Referral link page** (`/r/<ref_code>`, no sign-in): "<Partner> referred you to <Program>", the owner's own form, then "Thank you. <Program> has your details. If you get an email from <Program>, press the button in it to confirm they may contact you." Never mentions AI, rates or approval odds.
- **Owner confirmation** (`/confirm/<token>`): a button "Yes, contact me"; then a thank-you page.

Staff side:
- Partners page: "Referrals to check" (claims) above the table, each with partner, date, the typed names and business, the matched contact (link), Give credit / No credit (owners and admins).
- Partner page: the partner's referral link with Copy, and their referrals (business linking to the deal or contact, owner, how it came in, date, the deal's real stage or the claim's state, and whether the owner agreed to be contacted). Staff see the stage name; only partners are limited to the five words. (As built.)
- Contact and deal pages: a "Referred by <partner>" chip linking to the partner.

---

## 10. Task 94c: agreement and W-9 (written before 94c code, 2026-10-14)

Inputs: review §6 "94c" and its acceptance (1)–(4), EN181, EN182, the e-sign (Tasks 84a–85b) and the vault (Funding Tasks 7, 8). Mode: Operate. Mockups: `mocks/partners/mock-partner-documents-*.png`, `mock-partner-documents-done-*.png`, `mock-staff-partner-documents-*.png` (source `mock-src/partners-94c.mjs`).

### 10.1 Data
- `partner_programs.agreement_template_id`, `w9_template_id`: the client's own signing templates (composite keys, set null when a template is deleted). Owners and admins choose them under "Partner agreement and W-9" on Partners, or press **"Add the starter documents"**, which makes both from Trifecta's starter PDFs (clearly marked "Template — have your lawyer review").
- `partners.contact_id`: the e-sign signer. Each partner's sign-in person becomes a contact of the client (found by email, else made with source "Partner" and tag `partner`; an existing contact is never changed).
- `partners.agreement_request_id`, `w9_request_id`: the newest signing request of each. Status is read from the request and its signer, never stored twice.
- The **taxpayer ID** (TIN) is a vault value (`vault_values` kind `ssn` or `ein`) on the partner's contact: sealed by the server under the vault's own context (client, contact, kind), the last 4 kept for staff, the access log row written. It is never a signing field, an event var, a message, an audit value, a timeline entry, a URL or an error text.

### 10.2 Functions
- `partner_documents_save(client, agreement template, w9 template)`: owners and admins; each a live template of this client or none; audited `partner.documents_set`.
- `partner_document_send(client, partner, kind, expires)`: owners and admins, MFA; partner active (PD002); the program's template for the kind (PD003 when none); a request still open is refused (PD004: use Send again on it). (PD, not PT: PostgREST answers a SQLSTATE PT and three digits with that number as the HTTP status.); makes or finds the contact, then `signing_create_from_template` (unchanged, called as is); records the request; audited `partner.document_sent`. The server then issues the signer's link and emails it, as every send.
- `partner_documents_read(code, session)` (service role): the session's own partner only: each document's state for the partner (`not_sent`, `to_sign`, `signed`, `closed`) and date, whether a TIN is on file and its kind (never digits), plus the ids the server needs.
- `partner_tin_save(code, session, contact, kind, last4, sealed, wrapped key, kek version)` (service role): only once the W-9 was sent; refuses when a TIN is already on file (`on_file`: a partner never replaces it; staff with the vault power replace it on the contact, FR20); writes the value, its secret and an `upload` access-log row (no user: the portal), and audits `partner.tin_saved` with the kind only.

### 10.3 Screens
- **Partner "Documents"** (`/partners/<code>/documents`, a fourth portal link): the agreement and the W-9, each with its word ("Not sent yet", "Ready to sign", "Signed <date>", "Closed: ask <program> to send a new one").
  - "Sign the agreement" / "Sign the W-9" post to `/documents/<kind>/sign` (Origin and CSRF), which issues a fresh signer link (the emailed one stops working, EN152) and opens it (`/s/<token>`).
  - W-9 step 1 "Your taxpayer ID": SSN or EIN (radio), the 9 digits, "Save taxpayer ID". Stored-encrypted note. A refused number is never shown back; the field is empty again. Step 2 waits for step 1.
  - Home shows a line "Documents to sign: N" with a link while any is waiting.
- **Staff partner page, "Documents" card**: per document the state in words (Not sent, Sent, Opened, Signed, Declined, Expired, Voided, Paper copy asked) with its date and a link to the request page (signed copies open there from the vault); "Send the agreement" / "Send the W-9" for owners and admins when none is sent, "Send a new one" when the last one is closed (declined, voided, expired, paper asked). "Taxpayer ID: EIN •••• 6789" with Reveal (the vault's own dialog: a reason and a fresh code, logged) for those with the vault power.
- **Partners page, "Partner agreement and W-9"** (a collapsible beside Program settings): two selects (Partner agreement, W-9) and "Add the starter documents".

### 10.4 Lawyer packet
- The starter partner agreement (placeholder text).
- The substitute W-9: the TIN is collected in a separate encrypted form, not printed on the signed certification; is that an acceptable substitute Form W-9, and must the certification wording match the IRS form word for word?

### 10.5 Fix round 1 (task-94c-review.md; EN211, EN212, EN212b)
- **Codes (EN211):** no partner function raises PT and three digits (PostgREST answers those with that number as the HTTP status). PD001 no program, PD002 paused, PD003 no template chosen, PD004 still waiting to be signed, PD005 not a funding client, PD006 email already used, PD007 3 live links, PD008 the program's pipeline is missing, PD009 no W-9 for a partner who earns no commission.
- **The person signed in (I2):** a document is the partner's only when its signer's email is the session's email, and the taxpayer ID only when the contact's email is; otherwise it reads "Closed: ask … to send a new one". A send after the sign-in email changed goes to the contact of the new email (found or made). The staff card names the email each request went to.
- **Earns commission (EN212, EN212b):** `partners.earns_commission`, No to start (Add partner form, existing partners). No: the agreement goes from the program's "Partner agreement (no commission)" template (starter: no pay clause), and no W-9 or taxpayer ID is shown, saved or sent. Owners and admins change it on the partner page ("Change commission"; audited `partner.commission_set`); Yes shows the W-9 step.
- **Portal links at 390 px (I1):** four equal columns, icon over a short word (Home, Refer, Referrals, Documents), the full name as the accessible name; from 640 px the row of links as before.
- **Staff wording (minor 1):** the taxpayer ID row says "On file", without a source.

---

## 11. Task 94d: commissions and payouts (written before 94d code, 2026-10-14)

Inputs: review §6 "94d" and its acceptance (1)–(8), EN181, EN182 (amounts only, earned on fee paid, never touch lender money), EN10 (money behind the grant), EN212b (only partners with Earns commission = Yes), the 94c carries (payout gate, TIN row after a change of person, review deviation 8). Mode: Operate. Mockups: `mocks/partners/mock-staff-commissions-*.png`, `mock-staff-partner-commission-*.png`, `mock-partner-earnings-*.png`, `mock-partner-earnings-empty-*.png` (source `mock-src/partners-94d.mjs`).

### 11.1 Data (integer cents; basis points; nothing here moves money)
- `commission_rules`: `id, client_id, partner_id (null = the program rate), kind ('percent' | 'flat'), rate_bp (1..10000, percent only), flat_cents (1..MAX, flat only)`; one per partner and one program rate (unique, nulls not distinct). A rule for a partner who earns no commission is refused (PD010).
- `commission_lines`: `id, client_id, partner_id, referral_id, opportunity_id, rule_id (set null), kind ('earned' | 'reversal'), amount_cents (earned > 0, reversal < 0), status ('pending' | 'approved' | 'paid' | 'void'), approved_by, approved_at, payout_id`; at most one earned and one reversal line per referral.
- `payouts`: `id, client_id, partner_id, total_cents (> 0, the sum of its lines), paid_on, method ('check' | 'ach' | 'wire' | 'other'), reference (≤ 100, reject_sensitive), created_by`.
- All three: read only by money holders (`money_client_ids`), written only by definers and the fee trigger; no member deletes a row; every insert, update and delete audited by `private.audit_money` (rate, amount, status, payout).
- They **read** `deal_fees` (status, paid_cents, amount_cents) from a trigger; they never write `deal_fees`, `commissions` or `lender_commission_rules`.

### 11.2 When a line is made (the fee trigger on `deal_fees`, security definer)
- A fee becomes **paid** (insert as paid, or a move to paid; by staff, or by `payment_effects` when its invoice is paid): the deal's referral (outcome `created` or `claim_approved`) whose partner **earns commission** gets one `earned` line, `pending`: percent of the fee paid (`coalesce(paid_cents, amount_cents)`, half up to the cent), or the flat amount. The partner's own rule, else the program rate; none, or a zero amount, makes no line. A second event makes nothing (unique index, `on conflict do nothing`).
- A fee becomes **void**: an earned line still pending or approved becomes `void`; a paid one gets a `reversal` line of minus its amount, `pending` (taken off the next payout once approved).
- Each new earned line emits **`partner.commission_earned`** (subject the deal; vars `partner`, `partner_code`). No amount in the event (EN10: run history is readable without the money grant).
- Earned on fee paid only (EN182). The review's "or on funded per rule" is not built: no rule can choose it.

### 11.3 Functions (money holders; 42501 "client not found" for anyone else, before reading anything: no oracle)
- `commission_rule_save(client, partner|null, kind, rate_bp, flat_cents)`, `commission_rule_clear(client, partner)` (the partner goes back to the program rate).
- `commission_line_approve(client, line)` pending → approved; `commission_line_void(client, line)` pending or approved → void.
- `payout_record(client, partner, line ids, expected total, paid_on, method, reference)`: every line the partner's, approved, in no payout; the sum equals the total shown to the person (else "The lines changed. Reload and try again."); above zero; **the gate** (PD011): the partner earns commission, its agreement is signed from the program's commission template (`agreement_template_id`, so a revised template needs a new signature), the W-9 is signed, both by the current sign-in email, and a taxpayer ID is on file on the contact of that email. Then the payout and the lines `paid`, under the partner row's lock.
- `partner_documents_on_file(client)` (anyone who reaches the client; no money): per partner `agreement`, `w9`, `tin` as true/false with the rule above. Used by the Partners list (the Documents column), the partner page and Commissions.
- Partner side (service role, the session's own partner): `partner_earnings_read(code, session, month)` → `earns`, `ready` (the gate), `owed_cents` (pending + approved), `paid_year_cents`, lines (date, business as typed, amount, status) and payouts (date, total, method). Never a rate, fee, base, deal value or reference.
- `partner_session_read` gains `earns` (re-created from its only body), so the Earnings link shows only for partners who earn commission.

### 11.4 Screens
- **Staff Commissions** (`/clients/<id>/funding/partners/commissions`; money holders; others read "Commissions are shown to people with money access."): To approve (Approve / Cancel line), Ready to pay per partner with the gate's words and "Record payout of $X" (paid on, how, reference), Payouts, Program rate, Year-end report (CSV: partner, code, total paid in the year, taxpayer ID on file yes/no; no TIN digits).
- **Partner page**: a "Commission" card for money holders (the gate, the rate, its own rate or the program's, the lines, a link to Commissions). The taxpayer ID row reads "Needs a new W-9" when the stored contact is not the current person's (94c carry).
- **Partners list**: a "Documents" column (deviation 8): "Ready for payouts", "Agreement signed" (no-commission partners), or what is missing.
- **Partner Earnings** (`/partners/<code>/earnings`, fifth portal link): waiting to be paid, paid this year, the statement (month filter, CSV, printable), payments to you. A note links to Documents while the gate is not met. Words: In review, Approved, Paid, Cancelled, Reversed.

### 11.5 Fix round 1 (task-94d-review.md; EN215)
- **Void a payout (I1):** `payout_void(client, payout, reason)`, money holders. The payout stays, with `voided_at`, `voided_by` and `void_reason` (staff only). Its lines go back to approved. A voided payout counts in no "paid" total, is left out of the year-end report, and is not shown to the partner. A payout that is not voided has a total equal to its lines. On Commissions: "Void payout" on each payout, which asks why.
- **Catch-up line (I2):** `commission_line_catch_up(client, referral, reason)` makes the earned line of a referral whose fee is already paid. This covers a claim credited later, Earns commission switched to Yes later, or a line cancelled by mistake. It uses today's rate through `private.commission_amount`, which the fee trigger shares. On Commissions: "Paid fees with no commission line", with "Add the line".
- **Adjustment (I2):** `commission_line_adjust(client, partner, ±cents, reason)` adds a line of kind `adjustment` with no referral, pending approval. Use it for a fee corrected after it was paid, or partly refunded (m4: a help line on Commissions says so). On the partner page: "Add an adjustment".
- **Never for a partner who earns no commission:** both refuse with PD010. Their reasons (`note`) are staff only and audited as "changed". The partner reads "Adjustment" and the amount.
- **Cancel a line (I3):** "Cancel line" opens in place. It says what changes and asks why (`void_reason`, staff only). "Keep it" changes nothing. A cancelled earned line no longer blocks a new one for its referral.
- **A payout voided after a fee was voided (fix round 2, R1):** for each returned earned line whose fee is void, the partner was never paid and the fee was refunded. If its reversal was paid in a later payout, the line stays approved and gives back what that reversal took off. Otherwise the line and any unpaid reversal are cancelled with "The fee was voided.". Staff do nothing by hand. A voided payout shows no "recorded" banner.
- **Owed total (m1):** the partner card's "Waiting to be paid" sums every open line, not just the newest 50.
