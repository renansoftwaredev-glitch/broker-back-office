# Broker Back Office: design

Date: 2026-12-03. Owner: Renan. Status: written, waiting for Renan's review.
Working name: Broker Back Office (final product name is open question 1).

## 1. What we are building and for whom

Back-office software that loan brokers and ISOs (business funding: MCA, term loans, lines of credit, equipment, SBA) use to run every file from intake to funded to commission paid. We sell it to outside businesses as the approved "Back office" packages: $2,997 build + $297 a month, and "Full back office" $4,997 build + $697 a month.

Buyers from day one:

- Small shops (1 to 5 people) where the owner or one processor works their own files.
- Shops with agents (referral partners and sub-ISOs) who send in files that the shop's processors work.

Success: a broker runs every file without spreadsheets or chasing documents by email, and an agent can send a complete file and follow it to their paid commission without calling the broker.

## 2. Decisions already made

All by Renan on 2026-12-03 unless marked.

| Decision | Detail |
|---|---|
| Separate product | "Lets create this seperate from our crm for now ... once we see it works and looks good well add it to ours." Our own CRM does not change until the new features are proven. |
| Build path | Copy our CRM (from origin/main) into a new repo and strip the parts brokers do not need. A brand-new app was rejected: it would mean rebuilding contacts, inbox, texting and workflows. |
| One copy per broker | Each broker gets their own app, database and web address. A shared deployment for all brokers was rejected: brokers compete, and their files hold bank statements, IDs and SSNs. |
| Agents send full files | Agents submit the application and documents, see stage, stips asked of them, offers and their split. |
| Lenders | Each broker brings their own lenders. Trifecta's lenders, ISO agreements and commission terms never leave Trifecta. |
| AI | Each broker uses their own Anthropic key, so AI spend is theirs. |
| Lender names | Hidden from agents on offers by default, so sub-ISOs cannot go around the broker. |
| LendingWise | "Make sure we do all of that." Section 4 maps every LendingWise feature. Lender-side modules get built when we know exactly how they work; the rest are listed and built when a buyer needs them. |

Part 1 of the design was reviewed by Fable 5.2 (extra-high effort) against origin/main; its corrections are in section 5.

## 3. Build order

The whole product is too big for one plan. Each part below gets its own plan; P2 to P5 also get their own short spec before their plan.

| Part | What it delivers | Done when |
|---|---|---|
| P0 Copy and setup | New repo, stripped to the broker product, brand settings, per-broker setup checklist, release script | One test broker copy runs on its own database and web address, all tests pass, no broker screen says "Trifecta" |
| P1 Agents | Agent self-signup and agents sending full files | An agent signs up, gets approved, sends a file, and sees it through to a paid commission |
| P2 Processor desk | The broker gaps found in the LendingWise check that sit on the processor's daily path | Items in section 4 marked P2 are built and tested |
| P3 Integrations | Soft credit pull, ID and fraud check, open API with keys, MCP server | Items marked P3 are built and tested |
| P4 Team and reports | Branches, loan officer role, custom roles, IP allowlist, report builder, data import, application forms per branch, agent and loan officer, formulas and rules on custom fields | Items marked P4 are built and tested |
| P5 Lender suite | Loan servicing, MCA remittance tracking, ACH collections with approval, draw management | Items marked P5 are built and tested |

## 4. LendingWise feature map

Source: https://www.lendingwise.com/pricing/ (read 2026-12-03; plans $119, $600, $1,595 a month and custom), checked against origin/main of our CRM. Read again 2026-12-04: four features missing from this map were added at Renan's request (AI document review and the pricing engine in P2; forms per branch, agent and loan officer, and field formulas and rules in P4). Property analytics stays out: it serves real-estate loans, and this product does business funding. "Have" means it exists in the code we copy.

| Area | Have | Build (part) | Later, on a buyer's order |
|---|---|---|---|
| Users and access | Team seats, owner/admin/staff roles, MFA | Branches, loan officer role, custom roles, IP allowlist (P4) | |
| CRM and messages | Pipeline and dashboard, contacts, tasks, inbox, SMS, follow-ups, workflows | Bulk edit of deals and contacts, bulk email campaigns (P2) | |
| Intake and portals | Quick and full application, borrower status and upload link, agent portal, per-agent referral links | Agent self-signup (P1), agents send full files (P1), mobile checks of funding screens (P2), application forms per branch, agent and loan officer (P4) | Website template with hosting, branch self-registration |
| Origination | Loan programs, lender criteria and matching, conditions (stips), offers | Address lookup on the application, borrower quote app, pricing engine from lender rate sheets, numeric match score (P2), exceptions with recorded approval (P2), soft credit pull, ID and fraud check (P3) | Lender overlays layered on criteria |
| Documents and AI | Document chasing, application and term-sheet PDFs, unlimited e-sign, document templates, AI bank-statement reader | Required documents per program, stage hard stops until documents are in, AI review of every uploaded document (P2) | Legal document vendors |
| Servicing | Records of outside advances, renewals | Servicing, interest, payment order, late fees, payoffs, extensions, statements, borrower servicing portal, portfolio reports, MCA remittance tracking, ACH collections with approval queue (P5) | |
| Draws | | Budget lines, draw requests, line-item review, holdbacks, inspector upload link (P5) | Inspection vendor integration |
| Funds | | | Investor funds, investor portal, distributions, K-1 packages (securities and tax law; goes in the lawyer packet) |
| Marketplace | Lender match with reasons | | Cross-company lender marketplace (needs a central hub across all broker copies; separate product decision) |
| Integrations | Webhooks in and out, Twilio, email, Google, Stripe, Authorize.net, Calendly, GHL import | Open API with self-serve keys, MCP server (P3), import of deals and files from other systems (P4) | Credit tri-merge, flood, AVM, insurance, background vendors |
| Platform | Vault encryption (AES-256-GCM), activity log and field history, custom fields | Report builder, formulas and rules on custom fields (P4) | |
| White label | Email sender domains | Own web address per copy (P0) | |

## 5. P0 Copy and setup (detailed)

### 5.1 New repo

- Clone our CRM repo from origin/main into a new folder and a new private GitHub repo. Cloning keeps the shared git history, so fixes can be cherry-picked both ways and proven features can merge back into our CRM later. Creating the GitHub repo and the first push need Renan's yes.
- Migrations are never deleted or edited. Removed features leave empty tables behind. This keeps the two repos easy to sync and keeps all 738 migrations runnable on an empty database.

### 5.2 What is removed and kept

Removed (code, routes, menu entries and their tests): proposals, audits, the agency offer page, the demo line, Try it, the lead engine, AI-staff packs, grants, and every Agency HQ page except Team.

Kept: contacts, companies, inbox, texting, email, workflows, tasks, calendar, AI receptionist, GHL import (for onboarding brokers who come from GHL), the whole funding module, the agent (partner) portal, signing and the vault.

Each copy holds one agency (the broker) and one funding client (their business). `platform_settings.own_agency_id` points at the broker, so the "our own business" lifts apply in their copy. That switch also removes the monthly AI cap (`supabase/migrations/20261123080644_aio_1a_fix_1.sql`), which is safe only because each copy runs on the broker's own Anthropic key with a spending limit they set at Anthropic.

### 5.3 Brand

- New brand settings in the private settings table: name, logo and support contact. Trifecta sets them at setup; brokers cannot change them in the first version.
- App screens, the agent portal, public links, emails and the browser tab read the brand settings. About 100 lines on origin/main say "Trifecta" today, for example the tab title (`src/app/layout.tsx`), the sign-in logo (`src/app/(auth)/layout.tsx`) and the portal frame (`src/components/partners/portal-frame.tsx`).
- A test fails if "Trifecta" appears on any broker screen.
- The fee agreement in `src/lib/funding/fee-agreement.ts` names Trifecta Credit Solutions, a 10% fee and power of attorney. In the broker product it becomes a template with blanks the broker fills in (name, fee, due days, late fee, non-circumvention days). A copy cannot send a fee agreement until the broker has published theirs.

### 5.4 Secrets, phone and email

- Every copy gets its own secrets; none are reused between copies. Some live in Vercel environment variables, some in the copy's database vault (scheduled-job addresses and secret, the broker's Twilio and email keys), as `docs/go-live.md` section 3 describes.
- The file-encryption key (`VAULT_KEK_V1`) gets an offline backup for each copy. Losing it loses every stored document.
- Each broker registers their own Twilio number and A2P brand and their own email sending domain. Sign-in, invite and password emails go through that domain too. The build fee covers this setup and loading their lenders.

### 5.5 Hosting and cost

- All copies sit in Trifecta's paid Supabase and Vercel accounts. Only Renan holds those logins.
- Cost per copy, from the official pricing pages on 2026-12-03: about $10 a month for a Supabase Micro database (the $25 Pro plan is paid once per organization) plus a few dollars of Vercel usage (Pro is $20 per seat with unlimited projects). Free plans are out: Supabase Free pauses after a week and has no backups, and Vercel Hobby is non-commercial only.

### 5.6 Setup checklist

- Built on the existing go-live steps (`docs/go-live.md`) and commands (`scripts/add-member.ts`): create the database and app, set secrets and web address, create the agency and owner, load packs, set `own_agency_id`, set brand, connect phone and email, load lenders.
- Rehearse it once on a throwaway database before the first broker, because no full run of all migrations on an empty hosted database is on record.

### 5.7 Releases and rollback

- Order: our staging, then the broker product's own test copy, then every broker copy.
- A release script reads a list of copies kept in the repo (names and references only; passwords are typed at run time). It updates each copy's database in turn, stops at the first failure, and says which copies it updated.
- Broker apps deploy from a release branch that moves only after every database update succeeded. Then the script reloads packs. No copy runs new code on an old database.
- Rollback: Vercel's previous deploy for the app; Supabase daily backups (kept 7 days) for data.

### 5.8 Support, leaving and billing

- Trifecta keeps one named support login per copy. It shows on the broker's Team page and receives health alerts.
- When a broker leaves, Trifecta exports their data and files by hand, hands them over, then deletes the copy.
- Each broker is a contact and deal in Trifecta's own CRM, billed through our existing billing: one invoice for the build, one repeating monthly invoice.

### 5.9 Not in P0 (cut on purpose)

Brand colors and themes, a brand page the broker edits, a seed script (the existing commands cover setup), point-in-time recovery ($100 a month per copy), and an export tool for leaving brokers. Each can come later if a buyer needs it.

### 5.10 Flow

- Where results land: a new copy appears in the copies list in the repo and in the Vercel and Supabase accounts.
- Who is told: Renan gets the setup checklist result and the broker owner gets their invite email from their own domain.
- Next step: the broker owner signs in, sees their funding desk, invites staff on Team, and publishes their fee agreement.

## 6. P1 Agents (detailed)

Built on the agent portal (`src/app/(public)/partners/[code]/`) and the borrower link (`src/app/(public)/d/[token]/`) that already exist.

### 6.1 Agent self-signup

Today agents join by invite only. New:

1. A public "Become a partner" page for the broker's program. The agent enters name, company, email and phone.
2. The agent confirms their email through the existing sign-in link mechanism. Their status becomes "Waiting for approval".
3. The broker gets a task and an email. They approve or decline under Funding, Partners.
4. On approval the agent gets a sign-in link and must sign the partner agreement and W-9 (existing documents flow) before they can send files. On decline the agent gets a short email.

Abuse limits: a rate limit per email and per IP address, and a hidden honeypot field. Signup never creates a sign-in session by itself.

### 6.2 Agent sends a full file

1. In the portal the agent enters the business, owner name, email, phone, amount wanted and use of funds. They can upload bank statements, ID or an application they already collected. Uploads go into the encrypted vault.
2. The system creates the contact and the funding file, tagged to that agent, and emails the business owner the existing application link. There the owner fills gaps, signs the authorization and the broker's fee agreement, and uploads missing documents. The agent never signs for the owner.
3. The new file appears in the funding HQ queue as "from agent X" with a list of what is missing. Uploads and signatures alert the assigned processor.
4. When the processor asks for a stip, it goes to the owner the usual way and also shows on the agent's file page as "Waiting on: ..." with an upload button.
5. The agent's file page shows the stage, open stips, offers (amount, term, payment and total cost, without the lender's name), the funded amount and date, and their commission (expected and paid). The agent sees the names of their own uploads but cannot download the owner's documents.
6. On funding, a commission line is created from the existing commission rules, and the agent's earnings and statement update.
7. If two agents send the same business, the existing referral review applies: the first agent keeps it and the processor decides.

Our CRM's portal shows agents only "one of five words; never a stage name, an amount, a fee or a rate". The broker product drops that rule for step 5. Our CRM keeps it.

### 6.3 Who is told

| Event | Agent (email only, no texts) | Processor | Owner |
|---|---|---|---|
| File sent | Receipt | New file in queue, email | Application link |
| Upload or signature | | Alert | |
| Stip asked | "Waiting on" notice | | Existing stip request |
| Offer in | Offer summary | | Existing offer view |
| Funded | Funded notice | | Existing |
| Commission paid | Paid notice | | |

### 6.4 Errors

- Upload fails or the file is too big or the wrong type: the agent sees why and can retry; the rest of the file is kept.
- Owner's link expired: the existing new-link route sends a fresh one.
- Agent deactivated by the broker: sign-in stops, files stay with the broker, earned commissions stay payable.
- Owner withdraws consent: the file stops the way it does today, and the agent sees "Stopped by the business owner".

### 6.5 Security

- An agent can read only files tagged to them. Every portal read and write checks the agent's session against the file's agent tag on the server.
- Agents never see lender names, other agents' files, or the owner's stored documents.
- All agent uploads go through the vault's existing checks and encryption.

### 6.6 Tests

- Unit: what an agent sees for each file state, and lender names never present in agent output.
- Integration: agent A cannot read or change agent B's file by changing addresses or ids; a declined or waiting agent cannot send files.
- End to end: signup, approval, agreement signed, file sent, owner signs, stip asked and uploaded by the agent, offer shown, funded, commission paid and shown on the statement.

## 7. P2 to P5 outlines

Each gets its own short spec, with a Flow section, before its plan.

- P2 Processor desk: required documents per program; stage hard stops until required documents are in; exceptions that move a file past a failed rule with who approved it and why; bulk edit of deals and contacts; bulk email campaigns; address lookup on the application; borrower quote app (an estimate from lender criteria); numeric match score; mobile checks of every funding screen.
  - AI document review: every document a client or agent uploads is read by AI on the broker's own Anthropic key and checked against what was asked for (right kind of document, the business's name, dates in range, every page there, readable). The processor sees "Looks right" or "Check this" with the reason. AI never accepts or rejects a document; the processor still presses Accept or Please replace. Bank statements keep the existing statement reader.
  - Pricing engine: the broker enters each lender's rate sheet (factor rate or rate, points, terms, by credit band, monthly revenue and time in business). The quote app and the Lenders step show priced estimates (amount, term, payment and total cost), each marked as an estimate because the lender sets the final terms. A lender with no rate sheet shows match reasons only, as today.
- P3 Integrations: soft credit pull, ID and fraud check through one vendor (vendor choice and per-pull cost are open question 2); open API with self-serve keys per copy; MCP server over that API.
- P4 Team and reports: branches with their own users, forms and reports; loan officer role that sees only their own files; custom roles; IP allowlist; report builder; import of deals and files from other systems.
  - Application forms per branch, agent and loan officer: each can have its own version of the application (questions added or hidden, its own intro text), picked by the link the client opens. The fee agreement, authorizations and required documents stay the same for every form.
  - Formulas and rules on custom fields: a custom field can be worked out from other fields (for example monthly payment against monthly revenue), and a rule on a field can warn the processor or stop a stage move until it is met. A stopped move goes through the P2 exceptions path.
- P5 Lender suite, for brokers who lend their own money. Business-purpose loans only; no consumer loan servicing. Servicing with daily interest, payment order (fees, then interest, then principal), late fees and default interest, payoff quotes, extensions and changes, statements, a borrower servicing portal and portfolio reports. MCA remittance tracking against the purchased amount. ACH collections through the broker's own Stripe or Authorize.net, where every pull waits in an approvals queue until a person approves it. Draw management with budget lines, draw requests, line-item review, holdbacks and an inspector upload link.

### 7.1 Use before build

Renan, 2026-12-04: before building a feature, use a well-starred open-source project that already does it; build only when none fits. Checked on GitHub the same day (stars, license, last activity, fit with Next.js, Supabase and TypeScript). The license must be MIT, Apache-2.0, BSD or ISC, because every broker copy is closed-source software we sell. GPL, AGPL and "source-available" licenses are out: they would force us to publish the copy's code or buy a license.

| Feature (part) | Use | Why |
|---|---|---|
| MCP server (P3) | `modelcontextprotocol/typescript-sdk` (13.9k stars, MIT moving to Apache-2.0) | The official SDK. |
| Open API description (P3) | `asteasolutions/zod-to-openapi` (1.6k, MIT) | Builds the API description from the zod schemas the actions already use. |
| Formulas on custom fields (P4) | `josdejong/mathjs` (15.1k, Apache-2.0) | A safe parser and evaluator, used with a limited set of functions. `handsontable/hyperformula` is out: proprietary license. |
| Rules on custom fields (P4) | `jwadhams/json-logic-js` (1.5k, MIT) | Rules stored as JSON, checked again in the server action before a stage move. |
| Report builder filters (P4) | `react-querybuilder/react-querybuilder` (1.8k, MIT) | The filter editor. Charts and saved reports are ours. Metabase (AGPL) and Superset (a separate Python service for every copy) are out. |
| AI document review (P2) | Claude through the existing `@anthropic-ai/sdk` | Claude reads PDFs and images directly, like the statement reader. `docling` (71k, MIT) is a Python service and adds nothing here. |
| Address lookup (P2) | Google Places API, called directly | Needs a paid address service in any case; no open-source project gives US addresses without hosting a large dataset. |

Built ourselves, because nothing on GitHub fits:

- Pricing engine, MCA remittance tracking, draw management: the best GitHub results have under 10 stars.
- Forms per branch, agent and loan officer: these are versions of our own application form and custom fields. `rjsf` (16k, Apache-2.0) and SurveyJS (4.9k, MIT) would mean rebuilding the application form.
- Bulk email campaigns: built on our own email sending. `listmonk` (24.6k) is AGPL and a separate Go service.
- Custom roles: these must be enforced by row-level security in Postgres. `casl` (7.1k, MIT) checks only in JavaScript.
- Data import: extends the existing contacts CSV import (`src/lib/actions/import.ts`, papaparse).
- API keys: a hashed key table in Postgres. The key libraries found have few stars.
- Soft credit pull, ID and fraud checks: vendors only (open question 2); there is no open-source option.
- Loan servicing (P5): `apache/fineract` (2.7k, Apache-2.0, active) is a full core-banking server. It would add a Java server and a second database to every broker copy, sit outside our row-level security, and still lack MCA remittance and draws. Recommendation: build servicing in Postgres. The P5 spec makes the final call.

## 8. Risks

- Two codebases drift. Shared git history and a cherry-pick habit keep fixes moving; proven features merge back into our CRM.
- A release reaches some copies and fails on others. The release script stops at the first failure and the app branch moves only after every database succeeded.
- A lost encryption key loses every stored document. Offline key backup per copy.
- AI spend. Each copy runs on the broker's own key with their own spending limit.
- Legal items for the lawyer packet: the broker fee agreement template, the partner agreement, ACH authorization wording, servicing terms for business-purpose loans, and Trifecta's data terms with each broker.

## 9. Open questions for Renan

1. Product name. The approved packages are both called "Back office", which clashes with an existing AI-staff bundle of the same name.
2. Soft credit pull, ID and fraud vendor for P3, and whether the broker or Trifecta pays per pull.
3. Package split. Proposal: "Back office" ($297) gets P0 to P2 for one office; "Full back office" ($697) adds P3 integrations and API, P4 branches and custom roles, and the P5 lender suite. LendingWise charges $119 for one user and $600 for five; both of our packages include unlimited users.
