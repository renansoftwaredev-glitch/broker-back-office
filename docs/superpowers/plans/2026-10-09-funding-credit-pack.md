# Funding and Credit Pack (sub-project F) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run Trifecta Funding and Trifecta Credit Solutions on the CRM: two industry packs, an encrypted document vault with a client document link, a funding-readiness checklist, the whole lender side (programs, agreements, criteria, matching, packaging with a consent record, decisions, offers, closing), fees and commissions with a Funding HQ, and credit repair with charges only after the work, dispute clocks, file imports and graduation to funding.

**Architecture:** Every rule lives in the database or a pure function. Access builds on the Team & roles work: owners and admins reach everything, staff reach their assigned clients, and two per-client grants (`money`, `vault`) open fees and documents to a named staff member. Vault contents are encrypted with a per-item AES-256-GCM key wrapped by `VAULT_KEK_V1`, which lives only in the server environment; wrapped keys and ciphertext sit in a `private` table that only `security definer` functions read, and `vault_open` checks role or grant, fresh MFA and a reason and writes its log row before it returns anything. The public document link `/d/<token>` is the one place outside a session: its routes check the token hash, then use the service role through `scopedDb`. Lender matching, readiness, money and claims checks are pure TypeScript; packaging, funding, charges and clocks are enforced in SQL. Until the automation engine ships, every reminder is a dated task.

**Tech Stack:** Next.js 16.4 App Router, React 19.3, TypeScript strict, Tailwind 4.3 (design pass), Supabase Postgres with RLS, Supabase Storage, pg_cron and pg_net, WebCrypto (browser and Node), zod 4.6, Vitest 5 (`npm test`, `npm run test:int`), Playwright 1.64 with `@axe-core/playwright`, pgTAP. No new dependency.

**Spec:** `docs/superpowers/specs/2026-10-09-funding-credit-pack-design.md` is the authority, with its final sections: "Renan's answers (2026-10-09)" (every recommended default approved) and "Correction (Renan, 2026-10-09)", which supersedes Decisions 4–6. The rulings in `docs/superpowers/rulings/2026-10-07-core-crm-rulings.md` are binding. `AGENTS.md` applies: this Next.js differs from training data. The plan relies on these docs in `node_modules/next/dist/docs/01-app/`, read for it:
- `03-api-reference/03-file-conventions/route.md`: Route Handlers; `params` is a Promise; `RouteContext<'/d/[token]/files'>` types it; `POST` handlers are never cached.
- `03-api-reference/05-config/01-next-config-js/serverActions.md` and `02-guides/server-actions.md`: Server Action bodies are capped at 1 MB, so files never pass through an action or a route; the browser uploads ciphertext straight to Storage through a signed upload URL.
- `03-api-reference/05-config/01-next-config-js/headers.md`: `headers()` with `source: "/d/:path*"`; `poweredByHeader: false` drops `X-Powered-By`.
- `03-api-reference/04-functions/generate-metadata.md` § `robots`: `robots: { index: false, follow: false }`.
- `03-api-reference/03-file-conventions/proxy.md` § Matcher: an excluded path skips the session gate, including the POSTs its route handlers receive.
- `03-api-reference/04-functions/not-found.md`: `notFound()` answers 404 with the segment's `not-found.tsx`.

**Amendments (2026-10-09), folded into the task text so each brief carries them:**
- **A1 Correction.** Dave Burgio is an **owner** with full access. Ashley is removed: no `partner` role, no partner functions or grants, no partner login, no split fields, no 40% split, no "payouts owed", no partner RLS tests. The client fee and lender commissions are 100% Trifecta's. `package_check` item 1 loses its partner clause; the "Lender side" deal field is dropped; Funding HQ has no partner tiles.
- **A2 Build order.** "Team & roles" (GHL parity plan Tasks 19, 20 and 24) runs after the Proposal Generator and before F. F consumes, and does not create: `client_assignments`, the changed `private.accessible_client_ids()`, `private.admin_client_ids()`, `private.admin_agency_ids()`, `private.require_client_access(bigint)`, `private.require_client_admin(bigint)` (`CR007` for staff), `audit_log` (actions match `^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$`, at most 100 characters; no fixed list in the database, but every code the database writes has words in `AUDIT_LABELS` (`src/lib/audit/labels.ts`) and in the `CODES` list of `tests/unit/audit/labels.test.ts`, an exact-key test), `private.audit(p_agency_id bigint, p_client_id bigint, p_action text, p_object_type text, p_object_id text, p_before jsonb, p_after jsonb, p_actor uuid)` (no grant to any role: callable only from definer functions and triggers owned by postgres; only the superuser writes `audit_log` rows by hand in pgTAP; the settings audit skips clients created in the same transaction, so a test that reads those rows back-dates its clients), `CODE_MESSAGES` (its test checks presence, so F adds codes without touching `team-check.test.ts`), `requireClientAdmin`, `requireAgencyAdmin`, `getAgencyRole(agencyId?: number)`, `getClientTeam`, the Team and Audit log screens, and `createMember(email, { role, clientIds })` in `tests/e2e/users.ts`. The vault and money grants build on those roles. Dave's login is created by Renan on the Team page.

## Before Task 1

- Work on branch `feat/funding-credit`, created from `main` at `094f895`, after the Proposal Generator (Tasks 1–13, merged at `7fc0179`) and Team & roles (parity Tasks 19, 20, 24, merged at `094f895`). Pre-flight: `.superpowers/sdd/2026-10-09-funding-credit-pack/preflight.md` (findings FC1–FC53 are folded into the task text below; rulings FR1–FR7 are the controller's). The automation engine is **not** built: no task uses `send_gate`, providers, `enrollment_events` or `src/lib/automation/**`.
- **Execution:** subagent-driven. Tasks run strictly in sequence, 1 → 35, one at a time, in one worktree: there is one local database and one e2e port (3000), and most tasks reset the database. Each phase (F1: Tasks 1–15, F2: 16–25, F3: 26–29, F4: 30–34) ends with a full gate in its last task; Task 35 runs the final gate.
- **Ruling 54.** This plan appends ruling 54, the next free number after 53 (Proposal Generator 52, engine 53). Team & roles appends no numbered ruling (its decisions are PF and TR rulings in the parity ledger, pre-flight F5), so the number stays 54. Tell the parity ledger its next ruling takes the number after it.
- **Codes.** F uses `CR020`–`CR032` (§ "Error codes" below); parity uses `CR004` (existing: GHL sync job queued or running) and `CR005`–`CR015` (parity rulings PF1 and TR1: §9 of the parity spec shifted up by one). A staff member refused by `private.require_client_admin` gets **`CR007`** ("Only owners and admins can do this."); `42501` means the client is not reachable.
- Local Supabase must be running. After every migration run `npm run gen:types`. Pack content keeps `version: 1` (ruling 17); a task that changes packs re-seeds with `npx supabase db reset && npm run seed:packs`.
- `VAULT_KEK_V1` in tests: no test depends on `.env.local` for it, and no agent reads or edits `.env.local`. `playwright.config.ts` sets `process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64")` and passes it in `webServer.env`, as it does for `WORKER_SECRET` (Task 8); integration tests set `process.env.VAULT_KEK_V1 ??= …` at the top of their file; unit tests set it in the test. Only `npm run dev` and `npm run demo:seed` need it in `.env.local`, which Renan adds before Task 35 (For Renan 6). `.env.example` gets the empty line `VAULT_KEK_V1=` with a comment (Task 8).

## Global Constraints

From the spec (verbatim):
- "Out: Automatic submission to any lender's form or portal, portal scraping and stored lender passwords (Renan, decision 3; DL §9.9). Lender APIs until one is verified from official documentation; none is today (DL §3.1). Logging in to a client's SmartCredit account; imports are files (§12). AI-written letters or client messages; letters come from fixed templates (§10.4). Authorized-user tradelines and any "credit identity" product (CD §5.4; BC §4.3)." (§2)
- "Until 4 ships, every reminder is a task with a due date, created when its event happens, and a person sends the client link from their own email or phone (the seam PG §2 used)." (§2)
- "Each business is its own seller, so consent given to one is not reused by the other (CD §11.3 C3); credit repair contracts and fees stay apart from funding fees (BC §8.4; CR §6.5); each has its own payment account; and a client holds one pack (R19)." (§3)
- "Both are overlays at version 1 while unpublished (R17)". "Per R16 each pipeline closes at its won stage; money after funding lives in fee and commission records (§9), not in stages." (§4)
- "Client copy calls D-U-N-S free (CD §11.1 G11) and promises no score change (BC §4.5)." (§4.3)
- "An unstated term shows "not stated" and is never filled with a market figure, because market ranges conflict (DL §4.2, §8 item 1)." (§5.3)
- "Vault answers show masked and reveal only with step-up and a reason, logged. Documents are per-file downloads, each logged; no zip." (§5.2)
- "The CRM never attaches vault documents to an email it sends [A]." (§5.5)
- "The comparison shows the lender's figures unchanged; a CRM figure such as total cost (total repayment minus net disbursed) is labelled "computed"." "The threshold uses the lender's basis amount, not the client's request" (§5.6)
- "Normal CRM fields hold only a pointer and metadata: class, status, received date, uploaded by, retention date." "a database or storage leak alone yields ciphertext" (§6)
- "It shows the business's name (Trifecta Funding or Trifecta Credit Solutions) and nothing about how it is built." "Uploaded files are never shown back, so the link cannot be used to read a document." "no anon function is added" (§7)
- The readiness label, word for word: "Trifecta readiness checklist. An internal Trifecta convention. It is not a credit score, not a lender or issuer score, and not a prediction or promise of approval." "No weighted formula, because no source gives weights (BC §8.2)." (§8)
- "Every edit of a rate, amount or status goes to `audit_log` (DL §9.7)." "The base is the amount disbursed and accepted, never a requested amount or an approved card limit" "Nothing is paid automatically (FB §6)." (§9)
- "No setup, consultation, first-work or deposit charge type exists (CR §0 item 4)." "the credit repair client cannot pick Stripe, which lists credit repair as prohibited (CR §2.5)." "No AI drafting (Renan, decision 8)." (§10)
- "Each rule lives in the database or a pure function, with a test. Where the research leaves a question open, the CRM takes the more careful default and the question goes to Appendix A." (§11)
- Rule 12: "The same check blocks "AI", "artificial intelligence", "Claude", "Anthropic", "GPT", "chatbot", "GoHighLevel", "HighLevel", "Supabase", "Vercel" and "CRM" in client-facing copy [A list]. Services the client uses directly (SmartCredit, lenders, the payment page) may be named." In short: **nothing a funding or credit client sees mentions AI or tool names.**
- "Migrations are created with `supabase migration new` and never edited after commit; grants are explicit, public functions revoke execute from `public` and `anon`, definers use `search_path = ''` (R6, R7, R11, R12); children reference parents with composite `(client_id, id)` keys (core spec §5); money is in cents." (§13)
- "Vault: owners and admins open by role, staff only with a vault grant for the client ...; every open needs fresh MFA and a reason and is logged first. No user or browser ever receives the key-encryption key." "Money is hidden in the database from anyone without the money rule, as with `client_billing` (AO §4)." "Nothing sensitive in URLs or logs: links carry ids or a token (R30, R48); uploaded file names become the class and a number (`bank-statement-2.pdf`); errors are codes; vault values, document contents, signed authorization texts and offer terms never reach console logs, and audit rows hold ids and codes (PP §5.5)." "Vault data is not a field, so no CSV or GHL export can include it. Every form uses `method="post"` (R32)." (§14)
- Correction: "The client fee and lender commissions are 100% Trifecta's." Dave is an owner.
- Decision 14: every [A] threshold is a named constant beside its basis (`src/lib/funding/thresholds.ts` for TypeScript; a SQL comment naming the same value where SQL enforces it).

From the rulings and earlier plans (binding):
- Create migrations only with `npx supabase migration new <name>`; the plan writes `<stamp>_<name>.sql`. A change to an existing function is a new migration with `create or replace`.
- Functions use `set search_path = ''` and schema-qualified names. Definer helpers live in `private`, are `stable security definer`, check `aal2`, revoke execute from `public, anon, authenticated` and grant only what they need (rulings 8, 11, 12). User-called definer RPCs live in `public`, start with `private.require_client_access` or `private.require_client_admin`, revoke from `public, anon` and grant to `authenticated`. Service-role functions take `p_client_id` first (so `scopedDb.rpc` can call them), revoke from `public, anon, authenticated` and grant to `service_role`.
- **Definer or invoker (FC1).** The `private` schema is closed to every API role (`schema.test.sql` "private schema is closed to API roles") and `private.audit` has no grant. So: every trigger function is `private.<name>() returns trigger`, `security definer`, `set search_path = ''`, owned by postgres, execute revoked from `public, anon, authenticated` (the `private.guard_deal_delete` pattern); every service-role function, and every user-called function that writes a table its caller has no write grant on or calls a `private.*` function, is `security definer`. Only functions that touch nothing but tables their caller may already use stay `security invoker` (Task 11's `document_link_create`, `document_request_review`; Task 7's `vault_open_bursts`; Task 28's three). An invoker version passes superuser pgTAP fixtures and fails for `authenticated` in the app.
- **pgTAP and `private.*` (FC2).** An assertion that calls a `private.*` function directly runs after `reset role` (as the superuser), or the expected value is computed into `fx` before the role switch: `authenticated` has no usage on `private`.
- Policies use `client_id = any (array(select private.<helper>()))` (ruling 8). Tables start closed; every grant is explicit (rulings 6, 7, 11).
- Every new public table gets, in its own task: a fixture row in `rls.test.sql`, its policy verbs in the `rls.test.sql` verb `case` and its grant line in the `schema.test.sql` grant-matrix `case` (each only when it differs from the default full set; after Team & roles each branch of that `case` returns the whole expected string, `service_role` part included), fixture rows for clients A, B and C in `access.test.sql`, and, when assigned staff without a grant cannot read it, its name in the hidden-table list `pg_temp.admin_only()` of `access.test.sql` (Team & roles starts it as `{audit_log, client_billing, contact_merges, proposal_versions, proposals}`). Both fixture files stay in use: parity ruling TR2 keeps `rls.test.sql`'s fixtures and per-table checks, and `access.test.sql` holds the A/B/C loop. Every table has `created_at`, `updated_at` and the `set_updated_at` trigger, and every foreign key is covered by an index (`schema.test.sql` guards).
- **Guard lines per F table (FC3).** `rls.test.sql`'s verb `case` (`:317–322`) and `schema.test.sql`'s grant `case` (`:125–134`) compare whole strings. Each table joins the branch with its exact string; a new branch is added where none exists:

| Tables | Policy verbs | Grant string |
|---|---|---|
| `client_grants`, `vault_documents`, `vault_values`, `submissions`, `handoffs` | `SELECT` | `authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE` (the `client_assignments` branch) |
| `vault_access_log` (append-only) | `SELECT` | `authenticated:SELECT,service_role:SELECT` (the `audit_log` form; definers write it) |
| `authorizations` (append-only) | `SELECT` | `authenticated:SELECT,service_role:INSERT,service_role:SELECT` (new branch) |
| `authorization_texts` (immutable) | `INSERT,SELECT` | `authenticated:INSERT,authenticated:SELECT,service_role:INSERT,service_role:SELECT` (new branch) |
| `document_links`, `document_requests`, `offers`, `deal_fees`, `commissions`, `credit_repair_charges` | `INSERT,SELECT,UPDATE` | `authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE` (the `client_billing` branch) |
| every other F table | `DELETE,INSERT,SELECT,UPDATE` | the default (`else`) string |

- **Fixture rows (FC47).** Superuser inserts fire triggers too: a fixture row is inserted after its parents and with values its table's triggers accept (Task 30's agreements before rounds, items and charges; Task 10's texts before authorizations). Agency tables (no `client_id`) get a row for agency 1 in `rls.test.sql` and join the `rows_of_client` exclusion list at `rls.test.sql:152` (Task 17).
- Every new pgTAP file opens with `begin;`, then `select plan(n);`, then the exact guard block that `tests/unit/scripts/pgtap-guard.test.ts` checks (copy it from `supabase/tests/rls.test.sql`). Fixture ids go in temp table `fx` with `grant select on fx to authenticated`. Roles switch with `set local request.jwt.claims` and `set local role authenticated`, with the UUIDs of `rls.test.sql`: M owner `1111…`, M2 `2222…` (agency 2), O outsider `3333…`, S staff `4444…` (assigned to A by the `client_assignments` fixture row parity Task 19 adds to `rls.test.sql`; no grants), D admin `5555…`, plus **G** `66666666-6666-6666-6666-666666666666`, staff assigned to A with the `money` and `vault` grants (FC4: Task 1 adds G to `rls.test.sql` as staff of agency 1 assigned to A with one `money` grant, so `rls.test.sql:142` `array[1, 3, 1]` becomes `array[1, 4, 1]`; in `access.test.sql` `6666…` is already S2, staff assigned to A and B, so grant fixtures there use S2 and that file gets no G). A fresh-MFA claim is `{"sub": …, "aal": "aal2", "amr": [{"method": "totp", "timestamp": <epoch seconds>}]}`.
- Server actions validate with zod (`begin`), take the actor from the session (ruling 20) and map database errors with `dbFailure` (code and message only); F's codes are added to `CODE_MESSAGES`.
- Service-role code exists only in the files ruling 54 lists, and each new F file reaches the database through `scopedDb(admin, clientId)`. Exceptions (FC6): `resolveDocumentLink`, which reads one `document_links` row by its unique token hash and that link's `clients.name`; `disposeDue`'s `vault_dispose_due(p_limit)`, which lists due items across clients by design (each item is then disposed through `scopedDb`); the existing `src/lib/actions/ghl.ts` (`ghl_connection_save`) and `src/app/api/worker/route.ts`; and Team & roles' `src/lib/actions/team.ts` and `src/lib/data/team.ts`, which call `auth.admin.*` and (through `inviteToAgency` in `src/lib/team/users.ts`, which takes the client as a parameter) `rpc("add_agency_member")` and, since `43ac520`, a read of `agency_members (agency_id)` by `user_id` (`users.ts:103`), all agency-scoped with no `p_client_id`, so `scopedDb` cannot carry them.
- E2E: each spec has its own members with their own TOTP factors (rulings 29, 32); `hydrated(page)` before the first fill or click; `workers: 1`; a `test.describe.serial` file runs whole, never with `-g`. A spec's funding or credit-repair client comes from `createPackClient(member, name, "funding" | "credit-repair")` (`tests/e2e/users.ts`) unless the test is about the New client form (FC10).
- Stage only the task's own files (`git add <paths>`), never `git add -A`. Logs carry codes and ids only.
- Money is integer cents; rates are basis points (`1000` = 10%); dates are `"YYYY-MM-DD"`; times are `timestamptz`.
- Facts: every number in pack data, the program directory, the state rules and ROI blocks keeps its source and basis from `docs/research/funding/*`. No invented figure: an unstated value is `null` and shows "not stated".

## Error codes

| Code | Raised by | Message (`CODE_MESSAGES`) |
|---|---|---|
| CR020 | sensitive-number trigger | Sensitive number: store it in the vault |
| CR021 | attested-figures trigger | These figures were attested by the client. Ask the client to attest the new figures. |
| CR022 | `submission_package` | The package check did not pass. Open the deal to see what is missing. |
| CR023 | `offer_publish` | Attach the lender's disclosure, or choose why none is needed, before the client sees this offer. |
| CR024 | funding won-stage guard | Use Mark funded to close a funding deal. |
| CR025 | `deal_mark_funded` | Save the lender's funding confirmation in the vault first. |
| CR026 | charge status trigger | This charge is not payable yet: its service is not recorded as performed, or the cancellation window is still open. |
| CR027 | `croa_agreements` trigger | Record the disclosure delivery before the contract is signed. |
| CR028 | credit repair work triggers | No credit repair work before the cancellation window ends. |
| CR029 | agreement activation trigger | No registration or bond is on file for this client's state. |
| CR030 | `dispute_items` trigger | This item's dispute clock is still running. Attach new information to dispute it again. |
| CR031 | import and hand-off functions | The client's written instruction for this is not on file. |
| CR032 | client and agency delete guards (FR26) | This client has authorizations that must be kept for 5 years. |

## Review Focus

1. **Vault contents reached without the right to them:** a staff member without the vault grant, anyone without MFA verified in the last 5 minutes, an open with no reason, an open whose log row is missing, or a wrapped key or ciphertext read through the API. Expected: nothing is returned, a failed attempt is logged, and the log cannot be changed by anyone. Tests: Task 7 pgTAP `staff without the vault grant is refused and the attempt is logged`, `an open with MFA older than 5 minutes is refused with STEP_UP and logged`, `an open without a reason is refused and logged`, `the log row exists before anything is returned`, `no API role can read vault_secrets`, `the access log cannot be updated or deleted, even by an owner`. Task 8 e2e `staff without the vault grant sees the list but no Open button; after step-up the owner opens a document`.
2. **An SSN or card number landing in a normal field** (notes, task titles, custom text, the 27,000-contact GHL import). Expected: refused with CR020 in every guarded column, stripped with a warning on import, and no false hit on phones, EINs, dates or ZIP+4. Tests: Task 2 pgTAP `a dashed SSN is refused in %s`, `a Luhn-valid card number is refused`, `phones, EINs, dates and ZIP+4 pass`; unit `no false hit on %s`; unit `the GHL import removes an SSN from a note and logs it without the value`.
3. **A submission packaged without a consent record:** no data-sharing authorization for this lender or its class, a revoked one, one for another lender, a soft-pull authorization for a hard-pull lender, no application authorization for this lender and product (one per issuer for cards), a fee deal without fee terms, an unregistered state, an SBA deal without Form 159. Expected: `package_check` names the missing item, creates its task once, and `submission_package` refuses with CR022. Tests: Task 23 pgTAP, one per refusal, plus `a revoked authorization does not count`, `an authorization for another lender does not count`, `the passing check returns the authorization ids the submission records`.
4. **Fee and commission maths in cents, a fee line created twice, money shown to staff without the money grant.** Inputs: FB's $50,000 deal, $123,456.78 at 9.99%, $10.05 at 10%, a double click and two concurrent "Mark funded" calls, an SBA deal, a card product, a lender that bars fees, a deal never submitted. Expected: half-up integer cents, one fee line and one commission per deal, no line with a stated reason where the rules say so, and no fee or commission row, tile or section for staff without the grant. Tests: Task 26 unit `FB's $50,000 deal gives a $5,000.00 fee at 10%`, `$123,456.78 at 9.99% is $12,333.33`, `$10.05 at 10% rounds half up to $1.01`, `no fee line on SBA, card products, a lender that bars it, or a deal never submitted`; pgTAP `deal_mark_funded twice creates one fee line and one commission`, `staff without the money grant reads no fee or commission`; integration `concurrent Mark funded calls create one fee line`. Task 27 e2e `staff without the money grant sees no Money section`. Task 29 e2e `staff without the money grant sees no money tiles, and the Agency HQ shows Funding files stuck`.
5. **A credit repair charge payable before its service was performed**, before the cancellation window ends, or (sold by phone) before the time frame and the 6-month report. Expected: CR026, and no setup, consultation, first-work or deposit charge can exist at all. Tests: Task 30 pgTAP `a charge cannot become payable before its event is recorded`, `a charge cannot become payable before the cancellation deadline`, `a phone-sold client's charge needs the time frame ended and a report dated 6 months after the results`, `there is no setup, consultation, first-work or deposit charge kind`.

---

## Task map

| Task | Phase | Builds (spec) | Type |
|---|---|---|---|
| 1 | F1 | Money and vault grants, `client_powers`, Access tab (§3) | DB + UI |
| 2 | F1 | Sensitive-number guard and import stripping (§6, rule CD G14) | logic + DB |
| 3 | F1 | Claims check, no-AI words, client templates and the message seam (§11 rules 10–12, 14) | logic |
| 4 | F1 | `funding` and `credit-repair` packs (§4.1–4.4) | data |
| 5 | F1 | Funding ROI block, `lender_hub` module, `why_basis: business` (§4.5) | logic + data |
| 6 | F1 | Vault crypto and file checks (§6) | logic |
| 7 | F1 | Vault database, `vault_open`, retention (§6) | DB |
| 8 | F1 | Vault in the app, step-up, ruling 54 (§6, §7) | UI + integration |
| 9 | F1 | Daily disposal job (§6) | route + DB |
| 10 | F1 | Authorization texts and records, attestation lock (§7, rule 5) | DB + UI |
| 11 | F1 | Document link database (§7) | DB |
| 12 | F1 | `/d/<token>` page and routes (§7) | UI + integration |
| 13 | F1 | Staff side of the link and the reminder task (§7) | UI |
| 14 | F1 | Tradelines (§4.3, rule 16) | DB + UI |
| 15 | F1 | Readiness checklist; F1 gate (§8) | logic + UI |
| 16 | F2 | Business calendar in SQL (§10.1, §5.2, §9.2) | DB |
| 17 | F2 | State rules, registrations, incident register (rules 6, 7, 15) | DB + UI |
| 18 | F2 | Lender tables (§5.2, §5.3) | DB |
| 19 | F2 | Program directory and ranking (§5.2) | data + logic |
| 20 | F2 | `matchLenders` (§5.4) | logic |
| 21 | F2 | Lender screens, pause and offboard (§5.3, §5.1) | UI |
| 22 | F2 | Broker profile and program hub (§5.2) | UI |
| 23 | F2 | Submissions, stips, offers tables; `package_check` (§5.5, §5.6) | DB |
| 24 | F2 | Matching panel, packaging and submit (§5.4, §5.5) | UI |
| 25 | F2 | Decisions, stips, offers, closing; `lender_hub` live; F2 gate (§5.6) | UI + logic |
| 26 | F3 | Fees, commissions, `deal_mark_funded` (§9.1, §9.2) | DB + logic |
| 27 | F3 | Money on the deal and Mark funded (§9) | UI |
| 28 | F3 | Funding HQ facts, stuck files, scorecards, upkeep (§9.3) | DB + logic |
| 29 | F3 | Funding HQ page, Agency HQ flag, Dave's path; F3 gate (§9.3, §15) | UI + e2e |
| 30 | F4 | Credit repair tables and rules (§10.1–10.3, rules 2–4) | DB |
| 31 | F4 | Agreement and charges screens (§10.1, §10.2) | UI |
| 32 | F4 | Dispute rounds, clocks, letters (§10.3, §10.4) | logic + UI |
| 33 | F4 | Credit report file import (§10.4, §12) | DB + UI |
| 34 | F4 | Graduation hand-off; F4 gate (§10.5) | DB + UI |
| 35 | — | Demo clients and the final gate (§15 Demo) | script + docs |

## File Structure

```
supabase/migrations/<stamp>_{client_grants,sensitive_guard,vault,vault_dispose,authorizations,document_links,tradelines,
  readiness_inputs,business_calendar,funding_rules,lenders,lender_status,program_submit,submissions,offer_choice,
  funding_money,funding_hq,credit_repair,credit_report_import,handoffs}.sql
supabase/tests/{client_grants,sensitive_guard,vault,vault_dispose,authorizations,document_links,tradelines,business_calendar,
  funding_rules,lenders,submissions,funding_money,funding_hq,credit_repair,credit_report_import,handoffs}.test.sql   NEW
supabase/tests/{rls,schema,access}.test.sql                  guards, every DB task
src/lib/funding/{thresholds,sensitive,claims,templates,readiness,programs,match,deal-facts,offers,money,hq,clocks,incidents}.ts
src/lib/funding/program-directory.json                      T19 machine copy of DL §2.2–2.4, §3.1, §3.2
src/lib/funding/state-rules.json                            T17 machine copy of CD §3.1
src/lib/audit/labels.ts, tests/unit/audit/labels.test.ts    T1, T7, T21, T26 audit words (FC11)
src/lib/vault/{crypto,files}.ts                             T6  isomorphic
src/lib/vault/{server,link,dispose}.ts                      T8, T9, T12  server-only, service role (ruling 54)
src/lib/actions/{grants,vault,authorizations,links,tradelines,readiness,rules,lenders,programs,submissions,offers,
  money,credit-repair,credit-reports,handoffs}.ts
src/lib/data/load.ts                                        getClientPowers
src/components/funding/*.tsx                                deal sections, forms, dialogs, Funding HQ panels
src/app/(public)/d/[token]/{layout,page,not-found}.tsx, src/app/(public)/d/[token]/{files,files/[documentId],authorizations,offers}/route.ts
src/app/api/vault/dispose/route.ts                          T9
src/app/(app)/clients/[clientId]/funding/{page,lenders/page,lenders/[lenderId]/page,programs/page,profile/page}.tsx
src/app/(app)/clients/[clientId]/settings/{access,authorizations,registrations}/page.tsx
src/app/(app)/agency/{state-rules,incidents}/page.tsx
src/app/(print)/layout.tsx, src/app/(print)/clients/[clientId]/letters/[disputeItemId]/page.tsx
packs/overlays/{funding,credit-repair}.json                 T4, T5
src/lib/packs/schema.ts, src/lib/proposals/{modules,build,figures}.ts   T3, T5
src/lib/contacts/prepare-import.ts, src/lib/sync/import-records.ts      T2
src/lib/hq/{flags,load,summary}.ts, src/components/hq-panels.tsx, src/components/app-sidebar.tsx, src/lib/shell.ts   T21, T29
src/app/(app)/layout.tsx, src/components/top-bar.tsx         T17 owner flag for the Incidents link
src/proxy.ts, next.config.ts, playwright.config.ts, docs/go-live.md, docs/demo.md, scripts/{seed-demo,demo-data}.ts, .env.example
docs/superpowers/rulings/2026-10-07-core-crm-rulings.md     T8 ruling 54
tests/unit/funding/*.test.ts, tests/unit/vault/*.test.ts, tests/unit/actions/*.test.ts, tests/unit/admin-client-guard.test.ts
tests/integration/{vault,document-link,funding-money,calendar}.test.ts
tests/e2e/{grants,vault,authorizations,document-link,business-credit,rules,lenders,submissions,funding-money,funding-hq,credit-repair}.spec.ts
```

---

## Phase F1

### Task 1: Money and vault grants

**Files:**
- Create: `supabase/migrations/<stamp>_client_grants.sql`, `supabase/tests/client_grants.test.sql`, `src/lib/actions/grants.ts`, `src/components/funding/grants-form.tsx`, `src/app/(app)/clients/[clientId]/settings/access/page.tsx`, `tests/unit/actions/grants.test.ts`, `tests/e2e/grants.spec.ts`
- Modify: `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/data/load.ts`, `src/components/client-sections.tsx` (Access tab), `src/app/(app)/clients/[clientId]/settings/layout.tsx`, `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`, `tests/e2e/design.spec.ts` (`:303` settings tab count), `tests/e2e/users.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `client_assignments` (unique `client_assignments_client_user_key (client_id, user_id)`), `private.admin_client_ids()`, `private.require_client_admin(bigint)` (`CR007` for staff), `private.audit(...)`, `public.set_client_assignments(p_member_id bigint, p_client_ids bigint[])` (changes only the difference, so grants on unchanged assignments survive; a promotion to owner or admin and `remove_member` delete the member's assignment rows, so their grants cascade away), `getClientTeam` (Team & roles).
- Produces (SQL):
  - Table `client_grants`: `id`, `client_id` (FK clients, cascade), `user_id uuid not null`, `kind text not null check (kind in ('money', 'vault'))` (FC12: `grant` is a reserved word), `created_by uuid` (FK auth.users, set null), timestamps; unique `(client_id, user_id, kind)`; FK `(client_id, user_id)` → `client_assignments (client_id, user_id)` on delete cascade (a grant needs an assignment and ends with it); index `(user_id, client_id)`, `(created_by)`. Grants: `select` to `authenticated`, the `client_assignments` grant string for `service_role` (Global Constraints); policy select `client_id = any (array(select private.admin_client_ids()))`. No write grant for `authenticated`: only `grant_set` writes.
  - `private.money_client_ids() returns setof bigint` and `private.vault_client_ids() returns setof bigint`: `admin_client_ids()` union the clients where the caller holds that grant; aal2 only.
  - `public.grant_set(p_client_id bigint, p_user_id uuid, p_grant text, p_on boolean) returns void` (definer): `require_client_admin` first; `22023` when `p_user_id` is an owner or admin of the agency; insert `on conflict do nothing` or delete. It writes no audit row itself.
  - Trigger `audit_client_grants` `after insert or delete` on `client_grants`, function `private.audit_client_grants()` (FC14; the Global Constraints definer form): writes `private.audit(agency, client, 'grant.added' | 'grant.removed', 'client_grant', user_id::text, null | {"grant": kind}, {"grant": kind} | null, auth.uid())` for every row, so a grant that ends with its assignment (assignment change, promotion, member removal) is audited too (spec §3). It skips a row whose client or agency no longer exists (Team & roles PF2/PF5 pattern: a client or agency delete is audited by itself, and an audit row naming a deleted agency would fail the pgTAP guard's `delete from public.agencies`).
  - `public.client_powers(p_client_id bigint) returns table (admin boolean, money boolean, vault boolean)` (definer, stable): the caller's own powers on that client; all false without aal2 or access.
- Produces (TS):
  - `getClientPowers = cache(async (clientId: number): Promise<{ admin: boolean; money: boolean; vault: boolean }>)` in `src/lib/data/load.ts` (`rpc("client_powers")`).
  - `setClientGrant(input: { client_id: number; user_id: string; grant: "money" | "vault"; on: boolean }): Promise<ActionResult<{ client_id: number }>>` (`"use server"`): `23503` → "Assign this person to the client on the Team page first."; `22023` → "Owners and admins already have this access."; else `dbFailure(error, "change the access")`.
  - Page `/clients/<id>/settings/access` (title "Access settings"): `notFound()` unless `getClientPowers(id).admin`. Lists `getClientTeam(id)`: owners and admins as "Full access"; each assigned staff member with two checkbox forms "Money" and "Vault" (`<form method="post">`, one submit per change). The settings tab "Access" shows for owners and admins, on every client (`SettingsSections`' existing `billing` flag decides it).
  - `AUDIT_LABELS` gains `"grant.added": "Gave access"`, `"grant.removed": "Removed access"`; `tests/unit/audit/labels.test.ts`' `CODES` gains both codes (FC11).
  - `grantAccess(clientId: number, email: string, grants: ("money" | "vault")[]): Promise<void>` in `tests/e2e/users.ts` (service-role insert into `client_grants (client_id, user_id, kind)`; the member must already be assigned).

- [ ] **Step 1: Write the failing pgTAP test** `client_grants.test.sql`. Fixtures: agency 1 with clients A and B; M owner, D admin, S and G staff assigned to A, S0 staff with no assignment; agency 2 with M2. G holds `money` and `vault` on A (superuser insert). `fx` also holds `member_s`, S's `agency_members.id`, and `agency1`. The agency delete runs last, before the catalog check.

```sql
-- as M, D, G, S on A (aal2)
select is((select row(admin, money, vault)::text from client_powers((select a from fx))), '(t,t,t)', 'an owner has every power');
select is((select row(admin, money, vault)::text from client_powers((select a from fx))), '(t,t,t)', 'an admin has every power');
select is((select row(admin, money, vault)::text from client_powers((select a from fx))), '(f,t,t)', 'staff with both grants has money and vault');
select is((select row(admin, money, vault)::text from client_powers((select a from fx))), '(f,f,f)', 'assigned staff without a grant has no power');
-- M at aal1; M2 on A
select is((select row(admin, money, vault)::text from client_powers((select a from fx))), '(f,f,f)', 'no power without MFA');
select is((select row(admin, money, vault)::text from client_powers((select a from fx))), '(f,f,f)', 'another agency has no power');
-- as S
select throws_ok($$select grant_set((select a from fx), '44444444-4444-4444-4444-444444444444', 'money', true)$$, 'CR007', null, 'staff cannot grant');
-- as D
select lives_ok($$select grant_set((select a from fx), '44444444-4444-4444-4444-444444444444', 'money', true)$$, 'an admin grants money to assigned staff');
select is((select action || ':' || object_id || ':' || (after ->> 'grant') from audit_log order by id desc limit 1), 'grant.added:44444444-4444-4444-4444-444444444444:money', 'the grant is audited with ids only');
select lives_ok($$select set_client_assignments((select member_s from fx), array[(select a from fx), (select b from fx)])$$, 'an admin adds client B to S''s assignments');
select is((select count(*) from client_grants where user_id = '44444444-4444-4444-4444-444444444444' and client_id = (select a from fx)), 1::bigint, 'changing S''s other assignments keeps S''s grants on A');   -- pre-flight F4: assignment writes change only the difference
select throws_ok($$select grant_set((select a from fx), '11111111-1111-1111-1111-111111111111', 'vault', true)$$, '22023', null, 'owners need no grant');
select throws_ok($$select grant_set((select a from fx), (select s0 from fx), 'vault', true)$$, '23503', null, 'a grant needs an assignment');
select throws_ok($$insert into client_grants (client_id, user_id, kind) select a, '44444444-4444-4444-4444-444444444444', 'vault' from fx$$, '42501', null, 'nobody writes grants directly');
-- as D: set_client_assignments(member_s, array[b]) drops S's assignment to A (FC14)
select is((select count(*) from client_grants where user_id = '44444444-4444-4444-4444-444444444444' and client_id = (select a from fx)), 0::bigint, 'removing the assignment removes the grants');
select is((select (before ->> 'grant') || ':' || actor_user_id from audit_log where action = 'grant.removed' order by id desc limit 1), 'money:55555555-5555-5555-5555-555555555555', 'a grant that ends with its assignment is audited, with the actor');
-- superuser, last: G still holds money and vault on A
select lives_ok($$delete from agencies where id = (select agency1 from fx)$$, 'an agency delete cascades through grant rows without failing on their audit');
-- catalog
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r) from unnest(array['public.grant_set(bigint,uuid,text,boolean)', 'public.client_powers(bigint)']) f, unnest(array['anon', 'authenticated']) r), array[false, true, false, true], 'grant_set and client_powers are for authenticated only');
```

- [ ] **Step 2: Extend the guards** (Global Constraints):
  - `client_grants` joins the `'SELECT'` verb branch (`rls.test.sql:318`) and the `client_assignments` grant branch (`schema.test.sql:127`); hidden-table list `pg_temp.admin_only()` (`access.test.sql:131`) gains `client_grants`; the definer-helper lists in `rls.test.sql:284–298` (11 helpers) gain `money_client_ids()` and `vault_client_ids()`: 26 expected privileges, count `11` → `13`.
  - `rls.test.sql` (FC4): G `66666666-6666-6666-6666-666666666666` joins `auth.users` and agency 1 as staff, with a `client_assignments` row on A next to S's (`:65`) and one `client_grants` row `(A, G, 'money')`; `:142` `array[1, 3, 1]` → `array[1, 4, 1]` (and its comment).
  - `access.test.sql` (FC13): the three `client_grants` fixture rows go **after** the assignments are re-inserted (`:179–183`) and before `tables_without_fixture()` (`:185`): `(A, S2, 'money')`, `(B, S2, 'money')`, `(C, M2, 'vault')` (S2 is `6666…` in this file; M2 holds C's assignment row). Inserted with the other fixtures they would cascade away at `:160`.
- [ ] **Step 3: Write the failing unit and e2e tests.**

```ts
// tests/unit/actions/grants.test.ts (fake-supabase)
test("sends the grant change for the session's client", ...)        // rpc grant_set { p_client_id: 7, p_user_id: S, p_grant: "vault", p_on: true }
test("an unassigned person gets the Team page message", ...)         // 23503 → "Assign this person to the client on the Team page first."
test("an owner or admin gets the full-access message", ...)          // 22023 → "Owners and admins already have this access."
test("a grant other than money or vault is refused before any call", ...)
// tests/e2e/grants.spec.ts: admin + staff (createMember(..., { role: "staff", clientIds: [clientId] })), each with TOTP
test("an admin gives a staff member the vault grant, and it stays after a reload", async ({ page }) => { /* Settings → Access → check "Vault" for staff → reload → checked */ });
test("staff see no Access tab and get a 404 at its address", async ({ page }) => { /* "This page could not be found." */ });
// tests/unit/audit/labels.test.ts: CODES gains "grant.added", "grant.removed" (each label matches /^[A-Z][a-z]+ [a-zA-Z ]+$/)
// tests/e2e/design.spec.ts:303: expect(tops).toHaveLength(8) // the design member is an owner, so Access and Billing are among them (FC15)
```

- [ ] **Step 4: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/actions/grants.test.ts tests/unit/audit/labels.test.ts`, `npx playwright test tests/e2e/grants.spec.ts tests/e2e/design.spec.ts`. Expected: FAIL.
- [ ] **Step 5: Implement** the Interfaces.
- [ ] **Step 6: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 7: Commit** `git add supabase/migrations/*_client_grants.sql supabase/tests/client_grants.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql src/lib/actions/grants.ts src/components/funding/grants-form.tsx "src/app/(app)/clients/[clientId]/settings/access/page.tsx" "src/app/(app)/clients/[clientId]/settings/layout.tsx" src/components/client-sections.tsx src/lib/data/load.ts src/lib/audit/labels.ts src/lib/database.types.ts tests/unit/actions/grants.test.ts tests/unit/audit/labels.test.ts tests/e2e/grants.spec.ts tests/e2e/design.spec.ts tests/e2e/users.ts`, then `git commit -m "feat(access): per-client money and vault grants for assigned staff, audited"`.

---

### Task 2: Sensitive-number guard

**Files:**
- Create: `src/lib/funding/sensitive.ts`, `tests/unit/funding/sensitive.test.ts`, `supabase/migrations/<stamp>_sensitive_guard.sql`, `supabase/tests/sensitive_guard.test.sql`
- Modify: `src/lib/contacts/prepare-import.ts`, `src/lib/sync/import-records.ts`, `src/lib/actions/common.ts` (`CODE_MESSAGES.CR020`), `tests/unit/contacts/prepare-import.test.ts` (FC16: `prepareImportRows`' own tests live there), `tests/unit/sync/import-records.test.ts`, `tests/integration/worker.test.ts`

**Interfaces:**
- Consumes: `CODE_MESSAGES` (Team & roles), `prepareImportRows`, `tasksNotesPhase`, `store.logError`.
- Produces (`sensitive.ts`, pure):
  - `SSN_PATTERN = /(?<![\d-])\d{3}[- ]\d{2}[- ]\d{4}(?![\d-])/g` (dashed or spaced only; nine bare digits are not matched, to spare phones and ids).
  - `CARD_PATTERN = /(?<![\d+])(?<!\d[ -])(?:\d[ -]?){12,18}\d(?![ -]?\d)/g`, a hit only when its digits pass Luhn. A candidate cannot continue into more digits through one space or dash (FC18), so a longer spaced number (a 22-digit mail tracking number) is not cut into a card-length piece. PostgreSQL's ARE supports the same lookarounds.
  - `luhn(digits: string): boolean`; `findSensitive(text: string): "ssn" | "card" | null`; `stripSensitive(text: string): { text: string; removed: number }` (each hit becomes `[removed]`).
  - `SENSITIVE_REMOVED = "A sensitive number was removed; store it in the vault."`
- Produces (SQL): `private.luhn(p_digits text) returns boolean` (immutable), `private.sensitive_kind(p_text text) returns text` (the same two patterns, `'ssn' | 'card' | null`), `private.json_strings(p_value jsonb) returns setof text` (every string value, any depth), and trigger function `private.reject_sensitive()` raising `CR020` with message "Sensitive number: store it in the vault" (never the value). Triggers `reject_sensitive` `before insert or update of <column>` on: `activities` (`body`), `tasks` (`title`), `contacts`, `companies` and `opportunities` (`custom`); on update the check runs only when `new.<column> is distinct from old.<column>` (FC17: a row that already holds a match, from hosted data or an earlier import, must not refuse an unrelated update such as a tag or owner change). Every client, every pack.
- Produces (imports):
  - `prepareImportRows`: a custom **text** value with a hit is left out, warning `custom.<key>: a sensitive number was left out; store it in the vault` (names the field only, ruling 49 pattern). Covers CSV and GHL contacts.
  - `tasksNotesPhase`: task titles and note bodies pass `stripSensitive`; when `removed > 0`, `store.logError("task" | "note", ghlId, SENSITIVE_REMOVED)`.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/funding/sensitive.test.ts
test.each(["123-45-6789", "123 45 6789", "SSN 123-45-6789 on file"])("finds the SSN in %j", (t) => expect(findSensitive(t)).toBe("ssn"));
test.each(["4111 1111 1111 1111", "4111-1111-1111-1111", "4111111111111111"])("finds the card in %j", (t) => expect(findSensitive(t)).toBe("card"));
test.each(["(312) 555-1234", "+13125551234", "+49 1512 3456789", "EIN 12-3456789", "2026-10-09", "60601-1234", "123456789", "4111 1111 1111 1112", "order 1234-5678",
  "9400 1000 0000 0000 0000 00", "tracking 9407 1118 9876 5432 1012 34"])
  ("no false hit on %j", (t) => expect(findSensitive(t)).toBeNull());
test("stripSensitive replaces every hit and counts them", () =>
  expect(stripSensitive("a 123-45-6789 b 4111 1111 1111 1111")).toEqual({ text: "a [removed] b [removed]", removed: 2 }));
// tests/unit/contacts/prepare-import.test.ts
test("a custom text value holding an SSN is left out with a warning that names the field only", ...) // warning text has no digits
// tests/unit/sync/import-records.test.ts
test("the GHL import removes an SSN from a note and logs it without the value", ...) // inserted text "call [removed]"; logError("note", id, SENSITIVE_REMOVED)
// tests/integration/worker.test.ts
test("a GHL note with a card number is imported without it and the job logs it", ...)
```

```sql
-- supabase/tests/sensitive_guard.test.sql (as M, aal2, client A with an hvac-style pipeline: the guard is for every client)
select throws_ok($$insert into activities (client_id, contact_id, type, body) select a, ca, 'note', '{"text": "ssn 123-45-6789"}' from fx$$, 'CR020', 'Sensitive number: store it in the vault', 'a dashed SSN is refused in a note');
-- and the same for: tasks.title, contacts.custom, companies.custom, opportunities.custom, an update of each, a nested jsonb string
select throws_ok($$insert into tasks (client_id, contact_id, title) select a, ca, 'card 4111 1111 1111 1111' from fx$$, 'CR020', null, 'a Luhn-valid card number is refused');
select lives_ok($$insert into activities (client_id, contact_id, type, body) select a, ca, 'note', '{"text": "call (312) 555-1234, EIN 12-3456789, 2026-10-09, 60601-1234"}' from fx$$, 'phones, EINs, dates and ZIP+4 pass');
select lives_ok($$insert into tasks (client_id, contact_id, title) select a, ca, '4111 1111 1111 1112' from fx$$, 'a number that fails Luhn passes');
-- superuser: set local session_replication_role = replica; contact ca's custom gets {"k": "ssn 123-45-6789"} (as old data would hold it); reset it; then as M:
select lives_ok($$update contacts set tags = '{vip}' where id = (select ca from fx)$$, 'a row that already holds a match still takes an unrelated update');
-- reset role (FC2)
select is(private.sensitive_kind('123 45 6789'), 'ssn', 'SQL and TypeScript use the same patterns');
select is(private.sensitive_kind('9400 1000 0000 0000 0000 00'), null, 'a spaced 22-digit tracking number is not cut into a card');
```

- [ ] **Step 2: Run** `npm test -- tests/unit/funding/sensitive.test.ts tests/unit/contacts tests/unit/sync`, `npx supabase db reset && npm run test:db`, `npm run test:int -- tests/integration/worker.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces; add `CR020` to `CODE_MESSAGES`.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/funding/sensitive.ts tests/unit/funding/sensitive.test.ts supabase/migrations/*_sensitive_guard.sql supabase/tests/sensitive_guard.test.sql src/lib/contacts/prepare-import.ts src/lib/sync/import-records.ts src/lib/actions/common.ts tests/unit/contacts/prepare-import.test.ts tests/unit/sync/import-records.test.ts tests/integration/worker.test.ts src/lib/database.types.ts`, then `git commit -m "feat(vault): refuse SSNs and card numbers in normal fields; imports strip them with a warning"`.

---

### Task 3: Claims check, client templates and the message seam

**Files:**
- Create: `src/lib/funding/claims.ts`, `src/lib/funding/templates.ts`, `src/lib/funding/thresholds.ts`, `tests/unit/funding/claims.test.ts`, `tests/unit/funding/templates.test.ts`
- Modify: `src/lib/proposals/modules.ts` (export the existing `normalise`, built on a new exported `fold`)

**Interfaces:**
- Consumes: `normalise`, `fold` (`src/lib/proposals/modules.ts`, exported by this task), `Supabase` (`src/lib/actions/common.ts`).
- Produces (`modules.ts`): `export const fold = (text: string): string => text.normalize("NFKC").replace(INVISIBLE, "").replace(DASHES, "-")` and `export const normalise = (text: string): string => fold(text).toLowerCase()` (same behaviour as today; `TEXT_BACK` unchanged).
- Produces (`claims.ts`, pure):
  - `TOOL_WORDS = ["AI", "artificial intelligence", "Claude", "Anthropic", "GPT", "chatbot", "GoHighLevel", "HighLevel", "Supabase", "Vercel", "CRM"] as const` (rule 12). "AI" matches as a whole word, case-sensitive, on `fold(text)` (FC20: `normalise` lower-cases); the others whole-word, any case, on `normalise(text)`.
  - `type ClaimContext = { cardProduct?: boolean; lenderDocument?: boolean; noUpfrontPolicy?: boolean }`.
  - `claimProblems(text: string, ctx?: ClaimContext): string[]`, one plain message per problem, naming the phrase. Refused (rule 11, CD G9, rule 10, CR §6.4): "guarantee(d)"; "pre-approved"/"preapproved" unless `lenderDocument`; "no upfront fee(s)"/"nothing upfront" unless `noUpfrontPolicy`; "loan" or "line of credit" when `cardProduct`; score promises ("improve/raise/boost/increase your (credit) score") in every context (FC21: no copy F writes may promise a score change, BC §4.5, CR §6.4); government affiliation, as phrases only (FC19: "government program", "government-backed", "government-approved", "government agency", "federal program", "SBA-approved", "approved by the SBA", "affiliated with the SBA", "affiliated with the government"; a bare "government" is not refused, so "government ID" and "government-issued ID" pass); "too late to cancel"; "remove accurate"/"delete accurate"; every `TOOL_WORDS` entry.
- Produces (`templates.ts`, pure, client-facing copy only):
  - `type ContentClass = "status" | "document" | "stip" | "appointment"` (rule 14: the engine's send gate reads it later).
  - `type TemplateKey = "documents_missing" | "stip_requested" | "offer_ready" | "status_update" | "appointment_reminder"`.
  - `CLIENT_TEMPLATES: Record<TemplateKey, { content_class: ContentClass; subject: string; body: string }>` with placeholders `{business}`, `{first_name}`, `{link}`, `{missing}`, `{total}`, `{stip}`. Subjects, exactly: `Documents still missing: {missing} of {total}`, `{business} needs one more item: {stip}`, `Your offer is ready to review`, `An update on your file`, `Your appointment with {business}`. Bodies are short, plain and name only the business.
  - `renderTemplate(key: TemplateKey, values: Record<string, string>): { subject: string; body: string }` throws `Error("missing placeholder <name>")` rather than send a raw `{link}`.
  - `LINK_COPY` (every fixed string the `/d/` page shows: headings, the "Please replace" lead-in, upload help, the upload and network failure messages, the authorization lead-ins, "Agreeing is not a condition of purchase.", the offer section heading, the offer disclosure lead-in, "I choose this offer", "Not for me", "Acceptance itself happens with the lender", the expired-link message). The page shows no other fixed string (FC32).
  - `queueClientMessage(supabase: Supabase, input: { client_id: number; contact_id: number | null; opportunity_id: number | null; template: TemplateKey; values: Record<string, string>; due_at: string; assignee_user_id: string }): Promise<void>`: the seam. Today it inserts one task titled `Send the client: <subject>`; the deal's link panel shows the body with a Copy button. After the engine ships, this is where a send is queued.
- Produces (`thresholds.ts`): every TypeScript [A] constant of this plan, each with its basis comment: `STUCK_STAGE_DAYS = 7`, `NO_REPLY_BUSINESS_DAYS = 3`, `PAYOUT_LATE_BUSINESS_DAYS = 5`, `LINK_EXPIRY_DAYS = 14`, `DOCS_REMINDER_DAYS = 2`, `DOCS_COMPLETE_DAYS = 7` (FB §7), `READINESS_REFRESH_DAYS = 30`, `OFFER_EXPIRING_DAYS = 2`, `UPKEEP_CONTACT_DAYS = 30`, `UPKEEP_DUE_DAYS = 30`, `LINK_MAX_FILE_BYTES = 25 * 1024 * 1024`, `LINK_MAX_FILES = 50`, `VAULT_URL_SECONDS = 60`, `TRADELINE_EXPECTED_DAYS = 90` (Nav, BC §2.3, 3P), `TIER2_MIN_VERIFIED = 2` (Nav, BC §2.1 row 8), `DELIVERY_UNKNOWN_TASK_DAYS = 7`, `AGES_OFF_NOTICE_DAYS = 365`, `DEFAULT_FEE_BP = 1000` (FB §8). SQL-enforced values (`VAULT_MFA_SECONDS = 300`, `VAULT_BURST_PER_HOUR = 20`) live in their migrations with the same names in comments.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/funding/claims.test.ts
test.each([["Approval guaranteed in 24 hours"], ["You are pre-approved"], ["No upfront fees"], ["It is too late to cancel"], ["An SBA-approved partner"],
  ["a government program"], ["We remove accurate negative items"]])("%s is refused", (t) => expect(claimProblems(t)).not.toEqual([]));
test("context allows what the facts support", () => {
  expect(claimProblems("You are pre-approved", { lenderDocument: true })).toEqual([]);
  expect(claimProblems("No upfront fees", { noUpfrontPolicy: true })).toEqual([]);
  expect(claimProblems("Your new line of credit")).toEqual([]);
  expect(claimProblems("Your new line of credit", { cardProduct: true })).not.toEqual([]);
  expect(claimProblems("We will raise your score")).not.toEqual([]);
});
test.each(["Our AI reviews your file", "Powered by Supabase", "your CRM portal", "our chatbot", "GPT", "HighLevel", "A​I checks it", "ＡＩ"])("tool word in %j is refused", (t) => expect(claimProblems(t)).not.toEqual([]));
test.each(["said", "maintain", "paid", "Aidan", "SBA 7(a) loan", "Use SmartCredit to download your report", "Collect a government ID for every owner", "a copy of my government-issued ID"])
  ("no false hit on %j", (t) => expect(claimProblems(t)).toEqual([]));
// tests/unit/funding/templates.test.ts
test("every client template and every link string passes the claims check", () => {
  for (const t of Object.values(CLIENT_TEMPLATES)) expect([...claimProblems(t.subject), ...claimProblems(t.body)]).toEqual([]);
  for (const s of Object.values(LINK_COPY)) expect(claimProblems(s)).toEqual([]);
});
test("renderTemplate fills the subject and refuses a missing placeholder", () => {
  expect(renderTemplate("documents_missing", { business: "Trifecta Funding", first_name: "Ana", link: "https://x/d/t", missing: "3", total: "5" }).subject).toBe("Documents still missing: 3 of 5");
  expect(() => renderTemplate("documents_missing", { business: "B" })).toThrow("missing placeholder");
});
test("every template has a content class the GHL texting rule allows", () =>
  expect(new Set(Object.values(CLIENT_TEMPLATES).map((t) => t.content_class))).toEqual(new Set(["document", "stip", "status", "appointment"])));
test("queueClientMessage adds one dated task titled with the subject", ...) // fake-supabase tasks.insert { title: "Send the client: Documents still missing: 3 of 5", due_at, ... }
```

- [ ] **Step 2: Run** `npm test -- tests/unit/funding/claims.test.ts tests/unit/funding/templates.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same plus `npm test -- tests/unit/proposals`, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/funding/claims.ts src/lib/funding/templates.ts src/lib/funding/thresholds.ts src/lib/proposals/modules.ts tests/unit/funding/claims.test.ts tests/unit/funding/templates.test.ts`, then `git commit -m "feat(funding): claims and no-tool-name check, client templates with content classes, reminder task seam"`.

---

### Task 4: The `funding` and `credit-repair` packs

**Files:**
- Create: `packs/overlays/funding.json`, `packs/overlays/credit-repair.json`
- Modify: `tests/unit/packs/content.test.ts`

**Interfaces:**
- Consumes: the pack and checklist format (`src/lib/packs/schema.ts`); `claimProblems` (Task 3) in its test.
- Produces: pack `funding` v1, name "Funding brokerage", `"base": "b2b"`; pack `credit-repair` v1, name "Credit repair", `"base": "consult"`. Neither has an `roi` block yet (funding inherits b2b's until Task 5; credit-repair keeps consult's, §4.5). Product options carry no revenue-based or MCA product (rule 8).

Pipelines of `funding` (`key "Name"`, open unless marked; all appended after b2b's, except `renewals`, which replaces b2b's):
- `business_funding` "Business funding": `new_application` New Application, `pre_qualified` Pre-qualified, `docs_needed` Docs Needed, `docs_complete` Docs Complete, `in_review` In Review, `matching` Matching, `submitted` Submitted, `decisions_in` Decisions In, `offer_accepted` Offer Accepted, `closing` Closing, `funded` Funded **won**, `declined_by_all` Declined by All Lenders **lost**, `changed_mind` Changed Mind **lost**, `not_qualified` Not Qualified **lost**.
- `personal_funding` "Personal funding": `new_application`, `pre_qualified`, `docs_needed`, `readiness_review` Readiness Review, `soft_pull_shopping` Soft-pull Shopping, `client_confirmed` Client Confirmed Applications, `applied` Applied, `decisions_in`, `funded` Funded **won**, `declined` Declined **lost**, `changed_mind` **lost**, `not_qualified` **lost**.
- `business_credit` "Business credit building": `intake` Intake, `entity_ein` Entity and EIN, `bank_address_listings` Bank, Address and Listings, `duns_requested` D-U-N-S Requested, `starter_tradelines` Starter Tradelines, `reporting_verified` Reporting Verified, `tier_2` Tier 2, `fundable` Fundable **won**, `paused` Paused **lost**, `cancelled` Cancelled **lost**.
- `renewals` "Renewals": `check_due` Check Due, `contacted` Contacted, `re_applied` Re-applied, `renewed` Renewed **won**, `not_now` Not Now **lost**.
- `nurture` "Nurture": `reapply_date_set` Reapply Date Set, `re_engaged` Re-engaged **won**, `dropped` Dropped **lost**.
- `lender_programs` "Lender programs": `target` Target, `eligibility_check` Eligibility Check, `applying` Applying, `submitted` Submitted, `onboarding_call` Onboarding Call, `agreement_review` Agreement Review, `signed` Signed, `portal_access` Portal Access and Test File, `active` Active **won**, `not_a_fit` Not a Fit **lost**, `declined` Declined **lost**.

Pipeline of `credit-repair` (appended after consult's): `credit_repair` "Credit repair": `new_lead` New Lead, `consult_booked` Consult Booked, `consult_held` Consult Held, `credit_review` Credit Review, `agreement_sent` Agreement Sent, `cancellation_window` Signed: Cancellation Window, `onboarding` Onboarding, `active_disputes` Active Disputes, `funding_ready_review` Funding-ready Review, `graduated` Graduated **won**, `cancelled` Cancelled **lost**, `not_a_fit` Not a Fit **lost**.

Fields of `funding` (all `required: false`; `opportunity` unless marked; money is dollars in the form, cents stored):

| key | label | type | options |
|---|---|---|---|
| `lead_source_detail` (contact) | Lead source detail | text | |
| `purpose_of_funds` (contact) | Purpose of funds | dropdown | Business, Personal |
| `product` | Product | dropdown | Line of credit, Term loan, Business credit card, SBA, Equipment, Personal loan, 0% card, Consolidation loan |
| `amount_requested` | Amount requested | money | |
| `use_of_funds` | Use of funds | text | |
| `entity_type` | Entity type | dropdown | LLC, Corporation, S corporation, Partnership, Sole proprietorship, Nonprofit |
| `state` | State (business: principal place of business; personal: where the person lives) | dropdown | the 50 state codes and DC |
| `industry` | Industry | text | |
| `months_in_business` | Months in business | number | |
| `monthly_revenue_stated` | Monthly revenue (client-stated) | money | |
| `credit_range_stated` | Credit range (client-stated) | dropdown | Under 550, 550-599, 600-649, 650-699, 700-749, 750 and up |
| `annual_income_stated` | Annual income (client-stated) | money | |
| `monthly_debt_stated` | Monthly debt payments (client-stated) | money | |
| `existing_advances` | Existing advances | number | |
| `open_bankruptcy` | Open bankruptcy | boolean | |
| `avg_monthly_deposits` | Average monthly deposits | money | |
| `lowest_monthly_deposits` | Lowest monthly deposits | money | |
| `avg_daily_balance` | Average daily balance | money | |
| `nsfs_90d` | NSFs in 90 days | number | |
| `negative_days_90d` | Negative days in 90 days | number | |
| `positions` | Positions | number | |
| `expected_funding_on` | Expected funding date | date | |
| `funded_on` | Funded on | date | |
| `funded_amount` | Funded amount | money | |
| `net_disbursed` | Net disbursed | money | |
| `sba_deal` | SBA deal | boolean | |
| `card_product` | Card product | boolean | |
| `sba_form_159_done_on` | SBA Form 159 completed on | date | |
| `renewal_check_on` | Renewal check date | date | |
| `dnb_found`, `experian_found`, `equifax_found` | D&B file found, Experian file found, Equifax file found | boolean | |
| `paydex`, `intelliscore`, `equifax_business_score` | PAYDEX, Intelliscore Plus, Equifax business score | number | |
| `dnb_report_on`, `experian_report_on`, `equifax_report_on` | D&B report date, Experian report date, Equifax report date | date | |

Fields of `credit-repair` (contact): `state_of_residence` "State of residence" dropdown (state codes and DC), `first_contact_by_phone` "First contact by phone" boolean, `monitoring_service` "Monitoring service" dropdown (SmartCredit, Other), `enrolled_on` "Enrolled on" date, `last_import_on` "Last report import" date.

Tags: funding `lender_contact`, `credit_repair_graduate`, `renewal`; credit-repair `funding_interest`. Compliance flags: funding `glba_safeguards`, `fcra_permissible_purpose`, `commercial_financing_disclosures`, `broker_registration`, `no_card_stacking_bulk_apply`, `sba_form_159`; credit-repair `croa`, `tsr_advance_fee`, `state_credit_services_registration`, `fcra_disputes`, `no_sms_credit_repair_promotion`. Extensions: funding `kpis` = `["funded_volume", "fees_collected", "commissions_received", "complete_docs_7d", "days_to_fund", "approval_rate"]`; credit-repair `kpis` = `["deletions", "rounds_completed", "graduations"]`; `modules` and `ai_scripts` stay the base's.

Checklists (`title | due_in_days`; source in brackets):
- `business_funding.docs_needed` [BO §2.2]: Collect the articles of organization or incorporation | 0 · Collect the EIN confirmation letter | 0 · Collect the operating agreement | 0 · Collect a government ID for every owner | 0 · Collect 3 to 6 months of business bank statements, all pages | 0 · Get the owner's credit report authorization | 0 · Established business (12+ months): collect the last business tax return, year-to-date P&L, balance sheet and debt schedule | 2 · SBA deal: collect SBA Forms 1919 and 413 (413 current within 90 days) and the lender's list | 2 · Send the client the document link | 0
- `business_funding.in_review` [§4.1]: Fill the review fields from the statements | 1 · Check existing positions in the statements | 1 · Confirm the state of the principal place of business | 1
- `business_funding.closing` [§4.1]: Client signs the lender's contract | 1 · Confirm the funding date | 1 · Save the lender's funding confirmation in the vault | 2
- `personal_funding.docs_needed` [BO §2.2]: Collect a photo ID | 0 · Collect proof of income: pay stubs, W-2s, tax returns or bank statements | 0 · Self-employed: collect tax returns, P&L, 1099s and business bank statements | 2 · Consolidation: list existing debts for debt-to-income | 2 · Send the client the document link | 0
- `personal_funding.readiness_review` [§8]: Review the readiness checklist with the client | 0 · Get the client's soft-pull authorization | 0
- `personal_funding.client_confirmed` [BC §8.3; CD G7]: Get the client's confirmation for each application, one per issuer and card | 0
- `business_credit.entity_ein` [BC §2.1 rows 1, 2]: Confirm the entity is an LLC, LLP or corporation in good standing | 0 · Get the EIN from the IRS (free) | 1
- `business_credit.bank_address_listings` [rows 3–5]: Open a business bank account with the EIN | 2 · Use one business address everywhere | 1 · Set a business phone, a directory listing and an email on the business's domain | 3
- `business_credit.duns_requested` [rows 6, 6a]: Request the D-U-N-S number (free) | 0 · Choose the industry code | 1
- `business_credit.starter_tradelines` [row 8]: Open 2 to 3 vendor accounts that report | 7
- `business_credit.reporting_verified` [rows 7, 11]: Check the file at D&B, Experian and Equifax | 0 · Set up monitoring and note its renewal date | 1
- `business_credit.tier_2` [row 8]: Apply for tier 2 accounts | 7
- `renewals.check_due` [BO §2.1 row 11]: Check renewal eligibility against the lender's stated rule | 0
- `lender_programs.eligibility_check`: Compare the program's published gates with the broker profile | 0 · `applying`: Fill the program's application from its application pack | 0 · `onboarding_call`: Hold the onboarding call and note the contact | 0 · `agreement_review`: Save the signed agreement in the vault and enter its key terms | 1 · `portal_access`: Note where the portal login is kept (never the password) | 0 · Submit the test file if the program has one | 2 [DL §2.2, §9.2]
- `credit_repair.agreement_sent` [CR §6.1]: Deliver the disclosure statement before the contract | 0 · `cancellation_window`: Do no dispute work until the cancellation deadline passes | 0 · `onboarding`: Get the client's written instruction to import their report | 0 · Check the client's state has a registration or bond on file | 0 · `funding_ready_review`: Review the readiness checklist with the client | 0 · Ask whether the client wants to share a summary with Trifecta Funding | 0

- [ ] **Step 1: Write the failing tests** in `tests/unit/packs/content.test.ts`:

```ts
// "all wave 1 packs load and validate": the expected keys gain "credit-repair" and "funding".
// "has 8 to 20 fields": the upper bound becomes { "ai-agency": 26, funding: 52 }[p.key] ?? 20, with the comment: spec §4.1 and §4.3 (owner-approved) add 38 fields to b2b's 14.
// "sales pipelines end at the sale": saleStages gains business_funding: ["funded"], personal_funding: ["funded"], credit_repair: ["graduated"].
test("funding: pipelines in order, renewals replaces b2b's, and no MCA or revenue-based product", () => {
  const p = pack("funding");
  expect(p.pipelines.map((x) => x.key)).toEqual(["sales", "delivery", "renewals", "business_funding", "personal_funding", "business_credit", "nurture", "lender_programs"]);
  expect(p.pipelines.find((x) => x.key === "renewals")!.stages.map((s) => s.key)).toEqual(["check_due", "contacted", "re_applied", "renewed", "not_now"]);
  expect(p.fields.find((f) => f.key === "product")!.options!.join(" ")).not.toMatch(/MCA|revenue|advance/i);
  expect(p.fields.some((f) => f.key === "lender_side")).toBe(false);
});
test("funding and credit-repair checklists name only their own stages and promise nothing", () => {
  for (const key of ["funding", "credit-repair"]) for (const stages of Object.values(pack(key).checklists!)) for (const items of Object.values(stages))
    for (const i of items) expect(claimProblems(i.title)).toEqual([]);
});
test("credit-repair: one credit_repair pipeline after consult's, and the five contact fields", ...)
test("business credit copy calls D-U-N-S free", () => expect(pack("funding").checklists!.business_credit!.duns_requested![0]!.title).toMatch(/free/));
```

- [ ] **Step 2: Run** `npm test -- tests/unit/packs`. Expected: FAIL.
- [ ] **Step 3: Write** both overlays exactly as above.
- [ ] **Step 4: Run** the same, then `npx supabase db reset && npm run seed:packs`. Expected: PASS; the seed adds two packs.
- [ ] **Step 5: Commit** `git add packs/overlays/funding.json packs/overlays/credit-repair.json tests/unit/packs/content.test.ts`, then `git commit -m "feat(packs): funding and credit-repair packs with pipelines, fields and stage checklists"`.

---

### Task 5: Funding ROI block, the `lender_hub` module and `why_basis: business`

**Files:**
- Modify: `src/lib/packs/schema.ts`, `src/lib/proposals/modules.ts`, `src/lib/proposals/build.ts`, `src/components/proposal-view.tsx`, `src/components/proposal-editor.tsx` (`:76`), `packs/overlays/funding.json`, `tests/unit/packs/{schema,content}.test.ts`, `tests/unit/proposals/{modules,build,view}.test.ts`

**Interfaces:**
- Consumes: `parseFormula`, `estimateRestsOnAssumption`, `whySource`, `buildProposal` (Proposal Generator); the `funding` overlay (Task 4).
- Produces (`modules.ts`): `MODULE_KEYS` gains `"lender_hub"` (last); `lender_hub: { name: "Lender matching, submissions and commissions", roadmap: "the funding pack (F)", status: "planned", delivered_on: null, evidence: null }`.
- Produces (`schema.ts`):
  - `roiEstimateSchema.why_basis` = `z.enum(["V", "assumption", "business"])`. `business`: the evidence is the prospect's own figure; `why_source` must be `"Your figure"`, no `why_url`, no `why_research_basis`, and every input its formula names has basis `business` (issue text: `estimate "<key>": business evidence rests only on the prospect's figures`). In the `.check` this is its own branch, placed before the existing `else if (e.why_source !== "Assumption" && !e.why_research_basis)` rule (`schema.ts:142`), which would otherwise refuse it (FC23).
  - The time-estimate rule (PG3) changes from "a single input name" (`schema.ts:127–128`) to: a time estimate's formula names at least one input and never `cost_per_hour` (both already checked); a constant is allowed. The builder already labels any non-single formula as computed (`build.ts:189–193`; its comment becomes "A formula that is one input name is labelled by that input; anything else stays computed"). The two existing rows that assert the old rule, "a time formula that is not a single input name" at `tests/unit/packs/schema.test.ts:274` and its message check at `:331`, are removed: `h * 2` is now valid (FC24).
- Produces (`build.ts`, `proposal-view.tsx`, `proposal-editor.tsx`): `whySource` unchanged (no citation for `business`); `ProposalContent.needs[]` rows gain `why_business?: true` when `why_basis === "business"`, and `proposal-view.tsx` (`:326`) shows "Your figure" in the Why cell for such a row, where a row without a cited source reads "No published figure yet" today (PG16) (FC22). Older stored versions without the key render as before. `proposal-editor.tsx:76` leaves `why_basis "business"` out of the `unverified` list, so staff do not see "Not shown to the prospect: source not verified" on it (FC25).
- Produces (`funding.json`): `extensions.modules` = `{ "core": ["crm", "inbox", "campaigns", "calendar", "billing", "lender_hub"], "optional": ["ai_agents", "attribution", "website_forms", "integrations"] }` and this `roi` block (unit input `average_fee_per_deal`, label "funded deal"):

| input | label | unit | cons / base | basis | source, url, research basis |
|---|---|---|---|---|---|
| `funded_deals_per_month` | Funded deals per month | count | null / null | business | "set per client"; `what_if: true` |
| `average_fee_per_deal` | Average client fee per funded deal | money | null / null | business | "set per client" |
| `partner_share_of_fee` | Share of the fee paid to a lender-side partner | share | null / null | business | "set per client" |
| `deals_matched_per_month` | Deals matched to lenders per month | count | null / null | business | "set per client" |
| `hours_matching_one_deal` | Hours to check ten lenders for one deal by hand | hours | 0.5 / 0.5 | sourced | "Heron Data, lender matching (vendor claim: 30+ minutes per deal)", `https://www.herondata.io/brokers/lender-matching`, V (BO §2.1 row 5) |
| `lender_replies_per_month` | Lender replies per month | count | null / null | business | "set per client" |
| `minutes_logging_one_reply` | Minutes to log one lender reply by hand | count | 2 / 5 | sourced | "Heron Data, decision intake (vendor claim: 2-5 minutes per reply)", `https://www.herondata.io/brokers/decision-intake`, V (BO §2.1 row 7) |
| `share_of_matching_time_saved` | Share of matching time saved | share | 0.5 / 0.8 | assumption | "assumption" |
| `share_of_reply_time_saved` | Share of reply-logging time saved | share | 0.5 / 0.8 | assumption | "assumption" |
| `cost_per_hour` | Hourly wage | money | null / null | business | "set per client" |

| estimate | section | module | formula | why_basis |
|---|---|---|---|---|
| `partner_share_kept` (need "Fees paid to a lender-side partner", why "Set from your own split", why_source "Your figure") | money, month | lender_hub | `funded_deals_per_month * average_fee_per_deal * partner_share_of_fee` | business |
| `lender_matching_hours` (need "Checking lenders by hand for every deal", why "Vendor claim: 30+ minutes per deal", why_source "Heron Data (vendor)", why_url the lender-matching URL) | time, month | lender_hub | `deals_matched_per_month * hours_matching_one_deal * share_of_matching_time_saved` | V, research V |
| `reply_logging_hours` (need "Logging lender replies by hand", why "Vendor claim: 2-5 minutes per reply", why_source "Heron Data (vendor)", why_url the decision-intake URL) | time, month | lender_hub | `lender_replies_per_month * minutes_logging_one_reply / 60 * share_of_reply_time_saved` | V, research V |

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/packs/schema.test.ts
test("why_basis business needs 'Your figure', no link and business inputs only", ...)   // valid; then with an assumption input → issue "rests only on the prospect's figures"
test("a time estimate may multiply inputs and a constant, but never names cost_per_hour", ...) // and the rows at :274 and :331 are gone
// tests/unit/proposals/modules.test.ts
// "the nine module keys..." → "the ten module keys are exactly the ones the packs use"
// tests/unit/packs/content.test.ts
test("funding roi: partner_share_kept rests only on business figures, so it is shown; the time estimates rest on assumptions, so they are hidden", () => {
  const roi = pack("funding").roi!;
  const e = (k: string) => roi.estimates.find((x) => x.key === k)!;
  expect(estimateRestsOnAssumption(e("partner_share_kept"), roi.inputs)).toBe(false);
  expect(estimateRestsOnAssumption(e("lender_matching_hours"), roi.inputs)).toBe(true);
  expect(estimateRestsOnAssumption(e("reply_logging_hours"), roi.inputs)).toBe(true);
});
test("the two sourced inputs keep their vendor figures and links", ...) // 0.5/0.5 lender-matching URL; 2/5 decision-intake URL; research_basis "V"
// tests/unit/proposals/build.test.ts
test("a business-evidence need reads Your figure and has no source", ...)  // needs row { why_business: true, source: null }
test("the view shows Your figure for a business-evidence need and No published figure yet for an old version without the key", ...) // tests/unit/proposals/view.test.ts
test("lender_hub estimates are planned until F2 ships: listed, never counted", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/packs tests/unit/proposals`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npx supabase db reset && npm run seed:packs && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/packs/schema.ts src/lib/proposals/modules.ts src/lib/proposals/build.ts src/components/proposal-view.tsx src/components/proposal-editor.tsx packs/overlays/funding.json tests/unit/packs/schema.test.ts tests/unit/packs/content.test.ts tests/unit/proposals/modules.test.ts tests/unit/proposals/build.test.ts tests/unit/proposals/view.test.ts`, then `git commit -m "feat(packs): funding ROI block on the planned lender hub module; business evidence reads Your figure"`.

---

### Task 6: Vault crypto and file checks

**Files:**
- Create: `src/lib/vault/crypto.ts`, `src/lib/vault/files.ts`, `tests/unit/vault/crypto.test.ts`, `tests/unit/vault/files.test.ts`

**Interfaces:**
- Consumes: nothing earlier.
- Produces (`crypto.ts`, isomorphic: `globalThis.crypto.subtle` only, no Node imports, so the browser bundle can use it):
  - `generateDataKey(): Uint8Array` (32 random bytes).
  - `seal(key: Uint8Array, plain: Uint8Array): Promise<Uint8Array>`: AES-256-GCM, a fresh 12-byte IV, output `iv || ciphertext+tag`.
  - `unseal(key: Uint8Array, sealed: Uint8Array): Promise<Uint8Array>`: throws `VaultCryptoError("cannot decrypt")` on a wrong key or changed bytes.
  - `wrapKey(kek: Uint8Array, dataKey: Uint8Array) = seal(kek, dataKey)`; `unwrapKey = unseal`.
  - `toBase64(bytes)`, `fromBase64(text)`.
- Produces (`files.ts`, pure):
  - `VAULT_CLASSES = ["identity", "bank_statement", "tax_return", "credit_report", "business_document", "funding_confirmation", "lender_disclosure", "broker_file", "croa_document", "dispute_letter", "consent_record", "lender_agreement", "broker_kit"] as const`; `type VaultClass`.
  - `VALUE_KINDS = ["ssn", "itin", "ein", "dob", "account_number"] as const`.
  - `UPLOAD_TYPES = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/heic": "heic" } as const`.
  - `sniffType(head: Uint8Array): keyof typeof UPLOAD_TYPES | null` (PDF `%PDF-`; JPEG `FF D8 FF`; PNG `89 50 4E 47 0D 0A 1A 0A`; HEIC `ftyp` at byte 4 with brand `heic`, `heix`, `hevc`, `hevx`, `mif1` or `msf1`).
  - `vaultFileName(cls: VaultClass, n: number, ext: string): string` → `bank-statement-2.pdf` (class with `_` → `-`).
  - `normalizeVaultValue(kind, raw): { value: string; last4: string } | null`: SSN and ITIN 9 digits (dashes and spaces ignored), EIN 9 digits, DOB a valid `YYYY-MM-DD` in the past (last4 = year), account number 4–17 digits.

- [ ] **Step 1: Write the failing tests.**

```ts
test("seal then unseal returns the bytes, and each seal uses a new IV", async () => { /* two seals of the same text differ; both unseal */ });
test("a wrong key or one changed byte cannot decrypt", async () => { await expect(unseal(otherKey, sealed)).rejects.toThrow("cannot decrypt"); /* flip byte 20 → rejects */ });
test("a wrapped data key unwraps only with its KEK", ...)
test.each([["%PDF-1.7", "application/pdf"], ["\xFF\xD8\xFF\xE0", "image/jpeg"], [PNG_MAGIC, "image/png"], [HEIC_HEAD, "image/heic"], ["GIF89a", null], ["<html>", null]])("sniffType %#", ...)
test("file names are the class and a number", () => expect(vaultFileName("bank_statement", 2, "pdf")).toBe("bank-statement-2.pdf"));
test("vault values normalise and keep only the last four for display", () => {
  expect(normalizeVaultValue("ssn", "123-45-6789")).toEqual({ value: "123456789", last4: "6789" });
  expect(normalizeVaultValue("ssn", "12-345")).toBeNull();
  expect(normalizeVaultValue("dob", "2999-01-01")).toBeNull();
});
```

- [ ] **Step 2: Run** `npm test -- tests/unit/vault`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/vault/crypto.ts src/lib/vault/files.ts tests/unit/vault/crypto.test.ts tests/unit/vault/files.test.ts`, then `git commit -m "feat(vault): AES-256-GCM seal and key wrap with WebCrypto, file type sniffing and safe names"`.

---

### Task 7: Vault database

**Files:**
- Create: `supabase/migrations/<stamp>_vault.sql`, `supabase/tests/vault.test.sql`
- Modify: `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `private.vault_client_ids()`, `private.require_client_access`, `private.audit` (Task 1, Team & roles).
- Produces (SQL):
  - Bucket: `insert into storage.buckets (id, name, public, file_size_limit) values ('vault', 'vault', false, 26215424)` (25 MiB plus 1 KiB for the IV and tag). No storage policy: only the service role touches objects.
  - `public.vault_documents`: `id`, `client_id`, `contact_id` (composite FK, set null), `opportunity_id` (composite FK, set null), `class text` (the `VAULT_CLASSES` list), `file_name text`, `mime text` (the four `UPLOAD_TYPES` plus `text/plain` for dispute letters, FC49), `size_bytes int check (size_bytes between 1 and 26214400)` (the plain file's size, at most `LINK_MAX_FILE_BYTES`; the bucket limit covers the sealed size, FC28), `status text check in ('pending', 'stored', 'disposed')`, `source text check in ('staff', 'link', 'import', 'demo')`, `received_on date`, `uploaded_by uuid` (null for the link), `storage_path text unique` (`<client_id>/<uuid>`), `retain_until date`, `legal_hold boolean default false`, `disposed_at timestamptz`, `doc_date date` (the date printed on the document, e.g. a report date), timestamps; unique `(client_id, id)`. Grants: `select` to `authenticated`; select policy `client_id = any (array(select private.accessible_client_ids()))`. Writes only through functions.
  - `public.vault_values`: `id`, `client_id`, `contact_id` (null = the broker profile's own value), `kind text` (`VALUE_KINDS`), `last4 text check (char_length(last4) = 4)`, `retain_until`, `legal_hold`, `disposed_at`, `updated_by`, timestamps; unique `(client_id, contact_id, kind)` (nulls not distinct). Same grants and policy.
  - `private.vault_secrets`: `id`, `client_id`, `document_id bigint unique`, `value_id bigint unique`, `wrapped_key bytea not null`, `ciphertext bytea` (values only), `kek_version text not null`, `check (num_nonnulls(document_id, value_id) = 1)`; FKs to both tables on delete cascade. No grant to any API role.
  - `public.vault_access_log`: `id`, `client_id`, `user_id uuid` (null = the link), `item_kind text check in ('document', 'value')`, `item_id bigint`, `action text check in ('view', 'download', 'reveal', 'upload', 'replace', 'dispose', 'failed_attempt', 'legal_hold')`, `reason text check in ('review', 'submission', 'client_request', 'other')`, `reason_text text check (char_length(reason_text) <= 200)`, `refusal text` (`NO_ACCESS`, `STEP_UP`, `REASON`, `DISPOSED`), timestamps. Grants: `select` to `authenticated`, policy select `client_id = any (array(select private.admin_client_ids()))`. No update or delete grant for anyone but the table owner.
  - `private.mfa_fresh() returns boolean` (stable): an `amr` entry with `method = 'totp'` and `timestamp >= extract(epoch from now()) - 300` (`VAULT_MFA_SECONDS`, [A]).
  - `private.vault_retain_until(p_class text, p_basis date) returns date` (immutable): `identity`, `bank_statement`, `tax_return`, `credit_report`, `business_document` → basis + 2 years (Safeguards 314.4(c)(6)); `lender_disclosure`, `funding_confirmation`, `broker_file` → + 4 years (CA 10 CCR 952(d), NY 600.21, TX 86.311; `ponytail:` the Texas "2 years after the final entry" branch only matters for entries more than 2 years after close); `croa_document`, `dispute_letter`, `consent_record` → + 5 years ([A], TSR 310.5, CR §6.4); `lender_agreement`, `broker_kit` → null (set when the agreement ends, Task 18; the broker kit is Trifecta's own file).
  - Triggers (definer trigger functions, FC1: the `opportunities` one is fired by members, who cannot update `vault_documents`): on `vault_documents` insert, `retain_until = private.vault_retain_until(class, coalesce(<the deal's closed_at date>, received_on))`; on `opportunities` update of `status` to won or lost, recompute `retain_until` for that deal's documents and for `vault_values` of its contact (basis = close date). An open deal's identity documents keep `retain_until` null until it closes. (A document with no deal: see ruling FR2.)
  - `public.vault_document_begin(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_class text, p_mime text, p_size int, p_wrapped_key bytea, p_kek_version text) returns table (id bigint, storage_path text, file_name text)` (definer): `require_client_access`; any member may upload; `file_name` = class slug + count of that class for the deal (or contact) + 1; status `pending`; writes the secret row and an `upload` log row.
  - `public.vault_document_complete(p_document_id bigint) returns void` (definer): `require_client_access` on the document's client and the document must be `pending`, else `42501` (FC27: it takes no client id, so the check is on the row it finds); `pending` → `stored`, `received_on = current_date`.
  - `public.vault_value_set(p_client_id bigint, p_contact_id bigint, p_kind text, p_last4 text, p_ciphertext bytea, p_wrapped_key bytea, p_kek_version text) returns bigint` (definer): upsert by `(client_id, contact_id, kind)`; log `upload` or `replace`.
  - `public.vault_open(p_kind text, p_id bigint, p_reason text, p_reason_text text) returns jsonb` (definer, volatile). It never raises for a refusal, so its log row commits. Order: find the item (none → return `{"ok": false, "code": "NO_ACCESS"}` with no log row: there is no client to log it against, and `vault_access_log.client_id` is required, FC26); the caller's client must be in `vault_client_ids()` (else `NO_ACCESS`); `p_reason` must be one of the four, and `other` needs `p_reason_text` (else `REASON`); `mfa_fresh()` (else `STEP_UP`); a disposed item → `DISPOSED`. Success: insert the log row (`download` for a document, `reveal` for a value) **then** return `{"ok": true, "storage_path", "wrapped_key", "kek_version"}` (document) or `{"ok": true, "ciphertext", "wrapped_key", "kek_version"}` (value), bytea as base64.
  - `public.vault_legal_hold_set(p_kind text, p_id bigint, p_on boolean) returns void` (definer): owners only (`private.agency_ids_with_role(array['owner'])`), logs `legal_hold`, audits `vault.legal_hold`; `AUDIT_LABELS` and the labels test's `CODES` gain `"vault.legal_hold": "Changed a legal hold"` (FC11).
  - `public.vault_open_bursts(p_client_id bigint) returns table (user_id uuid, hour timestamptz, opens int)` (invoker): per user and clock hour in the last 24 hours, the count of `download` and `reveal` rows above 20 (`VAULT_BURST_PER_HOUR`, [A], CD V5).
- **Verify first:** in the Supabase Auth docs (MFA, access token claims), confirm that the access token's `amr` holds `{ "method": "totp", "timestamp": <seconds> }` and that a new TOTP verify issues a token with the new timestamp. If the timestamp does not move, replace `mfa_fresh()` with a lookup of `private.vault_step_ups (user_id, verified_at)`, written by the Task 8 step-up action after `mfa.verify` succeeds, and record the choice in the task report.

- [ ] **Step 1: Write the failing pgTAP test** `vault.test.sql`. Fixtures: clients A and C; a document and a value on A with secret rows; claims helpers for fresh (now − 60 s) and stale (now − 600 s) MFA.

```sql
-- M, fresh MFA
select is((select (vault_open('document', (select doc from fx), 'review', null) ->> 'ok')), 'true', 'an owner with fresh MFA and a reason opens a document');
select is((select action from vault_access_log order by id desc limit 1), 'download', 'the log row exists before anything is returned');
select is((select vault_open('value', (select val from fx), 'other', null) ->> 'code'), 'REASON', 'an open without a reason is refused and logged');
select is((select refusal from vault_access_log order by id desc limit 1), 'REASON', '... with its refusal code');
-- M, stale MFA
select is((select vault_open('document', (select doc from fx), 'review', null) ->> 'code'), 'STEP_UP', 'an open with MFA older than 5 minutes is refused with STEP_UP and logged');
-- S (assigned, no grant), fresh MFA
select is((select vault_open('document', (select doc from fx), 'review', null) ->> 'code'), 'NO_ACCESS', 'staff without the vault grant is refused and the attempt is logged');
select is((select count(*) from vault_documents), 1::bigint, 'staff see the metadata');
-- G (vault grant), fresh MFA
select is((select vault_open('value', (select val from fx), 'client_request', null) ->> 'ok'), 'true', 'staff with the vault grant reveal a value');
-- M2 on A's document
select is((select vault_open('document', (select doc from fx), 'review', null) ->> 'code'), 'NO_ACCESS', 'another agency cannot open');
-- API roles and the private table
select throws_ok($$select * from private.vault_secrets$$, '42501', null, 'no API role can read vault_secrets');
select throws_ok($$update vault_access_log set reason = 'review'$$, '42501', null, 'the access log cannot be updated or deleted, even by an owner');
select throws_ok($$insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path) select a, 'identity', 'x', 'application/pdf', 1, 'stored', 'staff', 'p' from fx$$, '42501', null, 'documents are written only through functions');
-- retention (reset role first: private.* is not reachable as authenticated, FC2)
select is(private.vault_retain_until('bank_statement', '2026-10-09'), '2028-10-09'::date, 'statements: 2 years after last use');
select is(private.vault_retain_until('lender_disclosure', '2026-10-09'), '2030-10-09'::date, 'disclosures: 4 years');
select is(private.vault_retain_until('consent_record', '2026-10-09'), '2031-10-09'::date, 'consents: 5 years');
select ok((select retain_until is null from vault_documents where id = (select doc from fx)), 'an open deal''s statement has no disposal date yet');
-- superuser closes the deal (status won, closed_at 2026-10-09)
select is((select retain_until from vault_documents where id = (select doc from fx)), '2028-10-09'::date, 'closing the deal starts the 2-year clock');
select is((select count(*) from vault_open_bursts((select a from fx))), 1::bigint, 'more than 20 opens in an hour by one user is a burst'); -- after 21 superuser-inserted download rows
select throws_ok($$select vault_legal_hold_set('document', (select doc from fx), true)$$, '42501', null, 'only owners set a legal hold'); -- as D
```

- [ ] **Step 2: Extend the guards:** `vault_documents`, `vault_values`, `vault_access_log` verbs `SELECT`; grant strings from the Global Constraints table (`vault_access_log` is `authenticated:SELECT,service_role:SELECT`); `vault_access_log` joins the hidden-table list; definer-function privilege checks for the new functions; `AUDIT_LABELS` and `tests/unit/audit/labels.test.ts` gain `vault.legal_hold`.
- [ ] **Step 3: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/audit/labels.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** the migration and the label.
- [ ] **Step 5: Run** the same, then `npx supabase db advisors` (fix every security warning) and `npm run gen:types && npm run typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `git add supabase/migrations/*_vault.sql supabase/tests/vault.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql src/lib/audit/labels.ts tests/unit/audit/labels.test.ts src/lib/database.types.ts`, then `git commit -m "feat(db): vault metadata, private wrapped keys, vault_open with fresh MFA, reason and log-first, retention"`.

---

### Task 8: The vault in the app, step-up and ruling 54

**Files:**
- Create: `src/lib/vault/server.ts`, `src/lib/actions/vault.ts`, `src/components/funding/{vault-panel,vault-upload,vault-open-dialog,step-up}.tsx`, `tests/unit/admin-client-guard.test.ts`, `tests/unit/actions/vault.test.ts`, `tests/integration/vault.test.ts`, `tests/e2e/vault.spec.ts`
- Modify: `src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx` and `.../opportunities/[opportunityId]/page.tsx` (Documents section), `docs/superpowers/rulings/2026-10-07-core-crm-rulings.md` (ruling 54), `.env.example`, `docs/go-live.md` (§6 Vercel: `VAULT_KEK_V1`), `tests/e2e/helpers.ts` (`stepUp`), `playwright.config.ts` (`process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64")` next to `WORKER_SECRET`, passed in `webServer.env`, FC7)

**Interfaces:**
- Consumes: Task 6 crypto and files, Task 7 functions, `getClientPowers`, `createAdminSupabase`, `scopedDb`.
- Produces:
  - Ruling 54, appended: "Ruling 54 (extends ruling 9): service-role code may live only in the files listed in `tests/unit/admin-client-guard.test.ts`: the files that imported `@/lib/supabase/admin` before F (`src/app/api/worker/route.ts`, `src/lib/actions/ghl.ts`, and Team & roles' `src/lib/actions/team.ts` and `src/lib/data/team.ts`; `src/lib/team/users.ts` takes the client as a parameter and does not import it; if a search when this task starts finds any other file, stop and report), plus `src/lib/vault/**`, `src/app/(public)/d/**` and `src/app/api/vault/**`; each new F file reaches the database through `scopedDb`, except `resolveDocumentLink`, which reads one link by its unique token hash and that link's client name, and `disposeDue`'s `vault_dispose_due`, which lists due items across clients (each is then disposed through `scopedDb`); the files from before F keep their calls: the worker's runner, `ghl_connection_save` in `ghl.ts`, and in the two Team & roles files `auth.admin.*`, `rpc("add_agency_member")` and `inviteToAgency`'s read of `agency_members (agency_id)` by `user_id` (`src/lib/team/users.ts:103`, since `43ac520`), agency-scoped calls with no `p_client_id` that `scopedDb` cannot carry; the test fails when any other file imports `@/lib/supabase/admin` — the vault needs Storage signed URLs and the document link has no user (spec 2026-10-09 §7) — cost if wrong: a new service-role file needs its own reviewed line. The engine plan's ruling 53 list (EP Task 10) extends this same test file."
  - `tests/unit/admin-client-guard.test.ts`: the files importing `@/lib/supabase/admin` match the `ALLOWED` globs, read with `globSync` from `node:fs` and matched with `matchesGlob` from `node:path` (FC29: `minimatch` is only a transitive package here, and the plan adds no dependency). **Cross-plan:** EP Task 10 extends this file instead of creating `tests/unit/automation/admin-client-guard.test.ts`.
  - `src/lib/vault/server.ts` (`import "server-only"`): `kek(): { version: "v1"; key: Uint8Array }` from `VAULT_KEK_V1` (base64, exactly 32 bytes, else `Error("VAULT_KEK_V1 is missing or not 32 bytes")`, never printing the value); `newWrappedKey(): Promise<{ dataKey: Uint8Array; wrapped: Uint8Array; version: string }>`; `signedUpload(clientId: number, path: string): Promise<{ path: string; uploadToken: string }>`; `signedDownload(clientId: number, path: string): Promise<string>` (`VAULT_URL_SECONDS`); `objectExists(clientId: number, path: string): Promise<boolean>`. Paths must start with `<clientId>/`, else throw.
  - `src/lib/actions/vault.ts` (`"use server"`):
    - `beginVaultUpload(input: { client_id: number; contact_id: number | null; opportunity_id: number | null; class: VaultClass; mime: string; size: number }): Promise<ActionResult<{ id: number; path: string; uploadToken: string; key: string }>>` (`uploadToken` = Storage's signed-upload token; key = base64 data key; size ≤ `LINK_MAX_FILE_BYTES`; mime in `UPLOAD_TYPES`, or `text/plain` for class `dispute_letter` only, FC49).
    - `finishVaultUpload(input: { id: number }): Promise<ActionResult<{ id: number }>>` (refuses unless `objectExists`).
    - `saveVaultValue(input: { client_id: number; contact_id: number | null; kind: ValueKind; value: string }): Promise<ActionResult<{ last4: string }>>` (encrypts on the server; the value never reaches a log or a returned field).
    - `openVaultItem(input: { kind: "document" | "value"; id: number; reason: "review" | "submission" | "client_request" | "other"; reason_text: string }): Promise<ActionResult<{ url: string; key: string; file_name: string } | { value: string } | { stepUp: true }>>`. `STEP_UP` → `{ stepUp: true }`; `NO_ACCESS` → "You cannot open this item."; `REASON` → field error `reason_text` "Say why you are opening it"; `DISPOSED` → "This item was disposed of under the retention schedule."
  - Components: `VaultPanel({ clientId, contactId, opportunityId, documents, values, canOpen })` lists class, file name, received date, uploaded by, retention date, status; an **Open** button only when `canOpen` (`getClientPowers().vault`); values show `•••• 6789`. `VaultUpload` checks `sniffType` and size in the browser, seals with the issued key, uploads with `uploadToSignedUrl`, then finishes. `VaultOpenDialog` asks the reason (Review, Submission to a lender, Client request, Other with text); on `{ stepUp: true }` it shows `StepUp`, which asks the 6-digit code and calls `supabase.auth.mfa.challengeAndVerify({ factorId, code })` in the browser, then retries; a document is fetched, unsealed in the browser and offered as a download named `file_name`; a value shows until the dialog closes.
  - `stepUp(page: Page, creds: Credentials): Promise<void>` in `tests/e2e/helpers.ts`: waits for the next 30-second TOTP period (a code may not be reused), fills "6-digit code" in the dialog and verifies.
- **Verify first:** in the Supabase Storage docs, confirm `createSignedUploadUrl(path)` → `{ signedUrl, token, path }`, `uploadToSignedUrl(path, token, body)` from a client with the publishable key, and `createSignedUrl(path, seconds)`; record the signed upload URL's lifetime in the report.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/admin-client-guard.test.ts
test("only the ruling 54 files import the service-role client", () => {
  const files = globSync("src/**/*.{ts,tsx}").filter((f) => /from "@\/lib\/supabase\/admin"/.test(readFileSync(f, "utf8")));
  expect(files.filter((f) => !ALLOWED.some((g) => matchesGlob(f.replaceAll("\\", "/"), g)))).toEqual([]); // globSync from "node:fs", matchesGlob from "node:path"
});
// tests/unit/actions/vault.test.ts (fake-supabase; VAULT_KEK_V1 set in the test)
test("a step-up refusal asks for the code and returns no key", ...)
test("an Other reason without text is a field error", ...)
test("saveVaultValue sends ciphertext and the last four only", ...)   // rpc args contain no "123456789"; returns { last4: "6789" }
test("a wrong-length KEK fails without printing it", ...)
test("beginVaultUpload accepts text/plain only for a dispute letter", ...)
// tests/integration/vault.test.ts (local Supabase and Storage; two users made with the admin API, TOTP enrolled; sets process.env.VAULT_KEK_V1 ??= a random key at the top, FC7)
test("a staff upload lands encrypted: the stored object is not the file and unseals with the issued key", ...)
test("the owner opens it after a fresh verify; the object at the signed URL unseals to the original bytes", ...)
test("a path outside the client is refused before any Storage call", ...)
// tests/e2e/vault.spec.ts: owner and staff (assigned, no vault grant), each with TOTP; a funding client made with the New client form
test("an owner uploads a bank statement; the list shows bank-statement-1.pdf, never the original name", ...)
test("staff without the vault grant sees the list but no Open button; after step-up the owner opens a document", ...) // download event; suggestedFilename "bank-statement-1.pdf"
test("an owner saves an SSN; the contact shows •••• 6789, and revealing it needs a reason", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/admin-client-guard.test.ts tests/unit/actions/vault.test.ts`, `npm run test:int -- tests/integration/vault.test.ts`, `npx playwright test tests/e2e/vault.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces; add the ruling, the `.env.example` line and the go-live step ("Vercel → Settings → Environment Variables: `VAULT_KEK_V1`, 32 random bytes in base64, Production only; keep a copy offline; losing it loses every vault item").
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/vault/server.ts src/lib/actions/vault.ts src/components/funding/vault-panel.tsx src/components/funding/vault-upload.tsx src/components/funding/vault-open-dialog.tsx src/components/funding/step-up.tsx "src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx" "src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx" docs/superpowers/rulings/2026-10-07-core-crm-rulings.md .env.example docs/go-live.md playwright.config.ts tests/unit/admin-client-guard.test.ts tests/unit/actions/vault.test.ts tests/integration/vault.test.ts tests/e2e/vault.spec.ts tests/e2e/helpers.ts`, then `git commit -m "feat(vault): encrypted uploads straight to Storage, step-up open with a reason, ruling 54"`.

---

### Task 9: Daily disposal job

**Files:**
- Create: `supabase/migrations/<stamp>_vault_dispose.sql`, `supabase/tests/vault_dispose.test.sql`, `src/lib/vault/dispose.ts`, `src/app/api/vault/dispose/route.ts`
- Modify: `src/proxy.ts`, `tests/unit/proxy-matcher.test.ts`, `tests/integration/vault.test.ts`, `docs/go-live.md` (§3 Vault secrets), `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `vault_documents`, `vault_values`, `vault_secrets` (Task 7), `bearerMatches`, `failureCode` (`src/lib/sync/worker.ts`), `scopedDb`, `createAdminSupabase`.
- Produces (SQL, service role only, both `security definer` because they touch `private.vault_secrets`, FC1):
  - `public.vault_dispose_due(p_limit int) returns table (client_id bigint, kind text, id bigint, storage_path text)`: items with `retain_until < current_date`, not on legal hold, not disposed; also `pending` documents older than 1 day. It takes no `p_client_id` (it lists every client's due items), so `disposeDue` calls it with `admin.rpc`, the one unscoped call ruling 54 names.
  - `public.vault_mark_disposed(p_client_id bigint, p_kind text, p_id bigint) returns void`: deletes the secret row, sets `disposed_at = now()` and `status = 'disposed'`, keeps the metadata row, logs `dispose`.
  - `private.call_vault_dispose() returns bigint`: a copy of `private.call_sync_worker` (`20261008053927_worker_cron_trim.sql`) reading Vault `vault_dispose_url` and the existing `worker_secret`; schedule `vault-dispose` at `'23 4 * * *'`.
- Produces (TS): `disposeDue(admin: SupabaseClient<Database>, limit = 200): Promise<{ disposed: number }>` in `src/lib/vault/dispose.ts`: `admin.rpc("vault_dispose_due", { p_limit: limit })`, then for each due row, `storage.from("vault").remove([path])` first (a missing object counts as removed), then `scopedDb(admin, clientId).rpc("vault_mark_disposed", …)`. `POST /api/vault/dispose`: the worker route's bearer check (`bearerMatches`, `WORKER_SECRET`), `maxDuration = 60`; `GET` → 405. Proxy excludes `api/vault/dispose`.
- **Verify first:** confirm in the Supabase Storage docs that objects are deleted through the Storage API (`remove`), not by SQL on `storage.objects`.

- [ ] **Step 1: Write the failing tests.**

```sql
-- vault_dispose.test.sql (superuser sets retain_until)
select is((select count(*) from vault_dispose_due(10)), 2::bigint, 'a document past its date and a stale pending upload are due');
select is((select count(*) from vault_dispose_due(10) where id = (select held from fx)), 0::bigint, 'a legal hold stops disposal');
select lives_ok($$select vault_mark_disposed((select a from fx), 'document', (select due from fx))$$, 'marking disposed works');
select is((select status || ':' || (disposed_at is not null) from vault_documents where id = (select due from fx)), 'disposed:true', 'the metadata row stays as the disposal record');
select is((select count(*) from private.vault_secrets where document_id = (select due from fx)), 0::bigint, 'the wrapped key is gone');
select ok(not has_function_privilege('authenticated', 'public.vault_mark_disposed(bigint,text,bigint)', 'execute'), 'only the service role disposes');
```

```ts
// tests/unit/proxy-matcher.test.ts: "/api/vault/dispose" skips the proxy; "/api/vaults", "/api/vault/other" go through it
// tests/integration/vault.test.ts
test("disposal removes the object and the key and keeps the record", ...)
test("the dispose route answers 401 to a wrong bearer and 405 to GET", ...)
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/proxy-matcher.test.ts`, `npm run test:int -- tests/integration/vault.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces; go-live §3 gains `select vault.create_secret('https://<app>/api/vault/dispose', 'vault_dispose_url');` and the note that backups age out on Supabase's schedule (record the period once verified).
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_vault_dispose.sql supabase/tests/vault_dispose.test.sql src/lib/vault/dispose.ts src/app/api/vault/dispose/route.ts src/proxy.ts tests/unit/proxy-matcher.test.ts tests/integration/vault.test.ts docs/go-live.md src/lib/database.types.ts`, then `git commit -m "feat(vault): daily disposal of due items with legal hold, keeping the disposal record"`.

---

### Task 10: Authorization texts, authorization records and the attestation lock

**Files:**
- Create: `supabase/migrations/<stamp>_authorizations.sql`, `supabase/tests/authorizations.test.sql`, `src/lib/actions/authorizations.ts`, `src/components/funding/authorization-text-form.tsx`, `src/app/(app)/clients/[clientId]/settings/authorizations/page.tsx`, `tests/unit/actions/authorizations.test.ts`, `tests/e2e/authorizations.spec.ts`
- Modify: `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/actions/common.ts` (`CR021`), `src/components/client-sections.tsx`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `claimProblems` (Task 3), `private.agency_ids_with_role` (Proposal Generator), `consents` (core).
- Produces (SQL):
  - `AUTH_KINDS` (check list, link order): `e_records`, `data_sharing`, `credit_pull`, `application`, `fee_terms`, `texts`, `privacy_notice`, `report_import`, `share_summary`.
  - `public.authorization_texts`: `id`, `client_id`, `kind`, `version int`, `title`, `body text check (char_length(body) between 1 and 20000)`, `body_sha256 bytea not null`, `counsel_reviewed_on date`, `published_by uuid`, timestamps; unique `(client_id, kind, version)`. Grants: `select, insert` to `authenticated`; select policy accessible clients; insert policy: the client's agency is in `private.agency_ids_with_role(array['owner'])`, `published_by = auth.uid()`, `body_sha256 = sha256(convert_to(body, 'UTF8'))`, and `version` = the next number (a `before insert` trigger sets it). No update or delete.
  - `public.authorizations`: `id`, `client_id`, `contact_id`, `opportunity_id`, `kind`, `text_id` (composite FK), `text_sha256 bytea`, `status text check in ('granted', 'revoked')`, `revokes_id bigint` (FK self, for a revocation row), `scope jsonb not null default '{}'` (`lender_ids`, `lender_classes`, `data_classes`, `pull_type`, `product`, `issuer`, `attested`, `target_client_id`, `reports`), `ip text`, `user_agent text check (char_length(user_agent) <= 400)`, `captured_at`, `recorded_by uuid` (null = the link), timestamps. Grants: `select` to `authenticated` (accessible clients). Rows come only from `link_authorize` (Task 11) and `authorization_revoke`.
  - `public.authorization_revoke(p_authorization_id bigint, p_note text) returns bigint` (definer): inserts a `revoked` row pointing at it.
  - `private.authorization_in_force(p_client_id bigint, p_contact_id bigint, p_kind text, p_match jsonb) returns bigint` (stable): the newest `granted` row of that kind whose `scope @> p_match` and that no `revoked` row points at; else null. `credit_pull` matches its `pull_type` exactly (a hard-pull authorization does not stand in for a soft one, and the reverse).
  - Attestation lock (rule 5, CD G7): trigger `lock_attested_figures` (definer trigger function, FC1: it calls `private.authorization_in_force`) before update of `custom` on `opportunities`: when the deal has an in-force `application` authorization with `scope.attested`, any change to `monthly_revenue_stated`, `annual_income_stated` or `monthly_debt_stated` must equal the newest attestation's values, else `CR021`. (A new attestation through the link carries the new figures and updates the deal in the same transaction, Task 11.)
- Produces (TS):
  - `publishAuthorizationText(input: { client_id: number; kind: AuthKind; title: string; body: string; counsel_reviewed_on: string }): Promise<ActionResult<{ version: number }>>`: ``claimProblems(`${title}\n${body}`)`` non-empty → field error `body` with the first problem (FC52: joined with a line break, so the last word of the title and the first of the body are never read as one); owners only (42501 → "Only owners publish authorization texts.").
  - Page `/clients/<id>/settings/authorizations` (owners and admins read; owners publish): one row per kind with the latest version, its date and "Counsel reviewed on" (or "Not reviewed"), and a form to publish the next version. Published versions are read-only. Which clients show the "Authorizations" tab follows ruling FR7; when the design spec's HVAC client shows it, `tests/e2e/design.spec.ts:303`'s count rises by one in this task.

- [ ] **Step 1: Write the failing tests.**

```sql
-- as M (owner)
select lives_ok($$insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by) select a, 'data_sharing', 'Sharing', 'Text v1', sha256('Text v1'::bytea), '11111111-1111-1111-1111-111111111111' from fx$$, 'an owner publishes a text');
select is((select version from authorization_texts where kind = 'data_sharing'), 1, 'versions start at 1');
select throws_ok($$update authorization_texts set body = 'changed'$$, '42501', null, 'published versions are immutable');
select throws_ok($$insert into authorization_texts (... body_sha256 = sha256('other'::bytea) ...)$$, '42501', null, 'the stored hash must match the text');
-- as D (admin)
select throws_ok($$insert into authorization_texts (...)$$, '42501', null, 'admins do not publish');
-- superuser (reset role, FC2) inserts a granted data_sharing authorization {lender_ids: [7]} and a revocation of another; the next four run as superuser
select is(private.authorization_in_force((select a from fx), (select ca from fx), 'data_sharing', '{"lender_ids": [7]}'), (select granted from fx), 'a granted authorization naming the lender is in force');
select is(private.authorization_in_force((select a from fx), (select ca from fx), 'data_sharing', '{"lender_ids": [8]}'), null, 'one for another lender does not count');
select is(private.authorization_in_force((select a from fx), (select ca from fx), 'credit_pull', '{"pull_type": "soft"}'), null, 'a hard-pull authorization does not stand in for a soft one');
select is(private.authorization_in_force((select a from fx), (select cb from fx), 'data_sharing', '{"lender_ids": [7]}'), null, 'a revoked authorization does not count');
select throws_ok($$update authorizations set status = 'revoked'$$, '42501', null, 'authorizations are append-only');
-- attestation lock: deal with an application attestation {"attested": {"monthly_revenue_stated": 4000000}}
select throws_ok($$update opportunities set custom = custom || '{"monthly_revenue_stated": 5000000}' where id = (select deal from fx)$$, 'CR021', null, 'attested revenue cannot change without a new attestation');
select lives_ok($$update opportunities set custom = custom || '{"industry": "Retail"}' where id = (select deal from fx)$$, 'other fields still change');
```

```ts
// tests/unit/actions/authorizations.test.ts
test("a text that promises approval is refused before any write", ...)  // body "Approval guaranteed" → fieldErrors.body
test("a text naming a tool is refused", ...)                           // "our CRM" → refused
test("an admin's publish gets the owners-only message", ...)
// tests/e2e/authorizations.spec.ts (owner, funding client)
test("an owner publishes version 1 and then version 2 of the data-sharing text; version 1 stays readable", ...)
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/actions/authorizations.test.ts`, `npx playwright test tests/e2e/authorizations.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces and the guard lines (`authorization_texts` verbs `INSERT,SELECT`, `authorizations` `SELECT`; both grant strings from the Global Constraints table; fixture texts before fixture authorizations).
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_authorizations.sql supabase/tests/authorizations.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql src/lib/actions/authorizations.ts src/components/funding/authorization-text-form.tsx "src/app/(app)/clients/[clientId]/settings/authorizations/page.tsx" src/components/client-sections.tsx src/lib/actions/common.ts src/lib/database.types.ts tests/unit/actions/authorizations.test.ts tests/e2e/authorizations.spec.ts`, then `git commit -m "feat(consent): owner-published authorization texts, append-only authorizations, attested figures locked"`.

---

### Task 11: Document link database

**Files:**
- Create: `supabase/migrations/<stamp>_document_links.sql`, `supabase/tests/document_links.test.sql`
- Modify: `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `authorization_texts`, `authorizations`, `AUTH_KINDS` (Task 10), `vault_documents`, `vault_secrets` (Task 7).
- Produces (SQL):
  - `public.document_links`: `id`, `client_id`, `contact_id` (composite FK, cascade), `opportunity_id` (composite FK, set null), `token_hash bytea unique check (octet_length(token_hash) = 32)`, `expires_at timestamptz not null`, `revoked_at`, `uploads int default 0 check (uploads <= 50)` (`LINK_MAX_FILES`), `created_by uuid`, timestamps. Grants: `select, insert, update` to `authenticated`; policies on accessible clients; update with check allows only `revoked_at` and `expires_at` changes (a `before update` trigger refuses others with `42501`).
  - `public.document_requests`: `id`, `client_id`, `link_id` (composite FK, cascade), `kind text check in ('document', 'authorization', 'stip', 'offer')`, `position int`, `title text check (char_length(title) <= 200)`, `class text` (a vault class, for documents and stips), `authorization_kind text`, `text_id bigint` (the text version shown), `scope jsonb`, `status text check in ('needed', 'received', 'accepted', 'replace', 'done')`, `reason text check (char_length(reason) <= 300)`, `received_at`, `vault_document_id`, `authorization_id`, `stip_id`, `offer_id` (FKs added by Tasks 23 for stips and offers), timestamps. Grants and policies: accessible clients, `select, insert, update`.
  - `public.document_link_create(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_token_hash bytea, p_expires_at timestamptz, p_items jsonb, p_due_at timestamptz) returns bigint` (invoker): inserts the link, one request per item in order (authorizations sorted by the `AUTH_KINDS` order, each pinned to the newest text version of its kind; an authorization kind with no published text raises `22023`), and one task `Documents still missing: <n> of <n>` due `p_due_at` for the caller.
  - `public.document_request_review(p_request_id bigint, p_status text, p_reason text) returns void` (invoker): `accepted`, or `replace` with a reason (required).
  - Service role, each `security definer` (FC1: they write `private.vault_secrets`, `vault_documents`, `authorizations` and `consents` rows the service role is not otherwise trusted to shape), each re-checking that the link belongs to `p_client_id`, is not revoked and has not expired, else raises `22023`:
    - `link_document_begin(p_client_id bigint, p_token_hash bytea, p_request_id bigint, p_mime text, p_size int, p_wrapped_key bytea, p_kek_version text) returns table (id bigint, storage_path text)`: the request must be a `document` or `stip` of this link in `needed` or `replace`; increments `uploads` (51st → `22023`); creates a `pending` vault document (`source 'link'`, the request's class, the link's contact and deal).
    - `link_document_complete(p_client_id bigint, p_token_hash bytea, p_document_id bigint) returns void`: stored; request `received`, `received_at = now()`; logs `upload` with a null user.
    - `link_authorize(p_client_id bigint, p_token_hash bytea, p_request_id bigint, p_ip text, p_user_agent text) returns bigint`: writes a `granted` authorization with the request's text version and hash, scope and contact; for `application` with `scope.attested`, also writes those figures to the deal (the lock trigger accepts them because they equal the new attestation); for `texts`, also inserts a `consents` row (`sms`, `transactional`, `granted`, source `document link`, evidence `authorization #<id>`); marks the request `done`.
- Tests also cover that `authenticated` cannot execute the `link_*` functions.

- [ ] **Step 1: Write the failing pgTAP test** `document_links.test.sql`:

```sql
select isnt_empty($$select document_link_create(a, ca, deal, sha256('tok'::bytea), now() + interval '14 days', '[{"kind":"document","title":"Bank statements","class":"bank_statement"},{"kind":"authorization","authorization_kind":"data_sharing","scope":{"lender_classes":["mca"]}}]', now() + interval '2 days') from fx$$, 'staff create a link');
select is((select title from tasks order by id desc limit 1), 'Documents still missing: 1 of 1', 'creating a link adds the reminder task');
select throws_ok($$select document_link_create(..., '[{"kind":"authorization","authorization_kind":"fee_terms"}]', ...)$$, '22023', null, 'an authorization with no published text cannot be requested');
-- service_role
select isnt_empty($$select * from link_document_begin(a, link, req, 'application/pdf', 1000, '\x00'::bytea, 'v1') from fx$$, 'the link starts an upload for its own request');
select throws_ok($$select * from link_document_begin(c, link, req, ...) from fx$$, '22023', null, 'the link refuses another client');
-- superuser sets expires_at = now() - interval '1 second'
select throws_ok($$select * from link_document_begin(a, link, req, ...) from fx$$, '22023', null, 'an expired link refuses uploads');
select is((select status from document_requests where id = (select req from fx)), 'received', 'completing marks the request received');
select is((select count(*) from consents where evidence like 'authorization #%'), 1::bigint, 'the texts box also writes the consent row');
select is((select custom ->> 'monthly_revenue_stated' from opportunities where id = (select deal from fx)), '5000000', 'a new attestation updates the attested figures');
select throws_ok($$select link_authorize(...)$$, '42501', null, 'authenticated cannot call link functions'); -- as M
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Implement** the migration and the guard lines (both tables `INSERT,SELECT,UPDATE`, the `client_billing` grant string).
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_document_links.sql supabase/tests/document_links.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql src/lib/database.types.ts`, then `git commit -m "feat(db): document links with requested items and service-role link functions"`.

---

### Task 12: The `/d/<token>` page and its routes

**Files:**
- Create: `src/lib/vault/link.ts`, `src/app/(public)/d/[token]/layout.tsx`, `src/app/(public)/d/[token]/page.tsx`, `src/app/(public)/d/[token]/not-found.tsx`, `src/app/(public)/d/[token]/files/route.ts`, `src/app/(public)/d/[token]/files/[documentId]/route.ts`, `src/app/(public)/d/[token]/authorizations/route.ts`, `src/components/funding/link-page.tsx`, `tests/unit/vault/link.test.ts`, `tests/integration/document-link.test.ts`, `tests/e2e/document-link.spec.ts`
- Modify: `src/proxy.ts`, `tests/unit/proxy-matcher.test.ts`, `next.config.ts`, `tests/unit/next-config.test.ts`, `src/lib/funding/templates.ts` (`LINK_COPY` gains the metadata description), `tests/e2e/users.ts`

**Interfaces:**
- Consumes: `isLinkToken`, `tokenHash`, `newLinkToken` (`src/lib/proposals/token.ts`); `LINK_COPY` (Task 3); Task 6 and 11.
- Produces (`src/lib/vault/link.ts`, `import "server-only"`):
  - `documentLinkPath(token: string): string` → `/d/<token>`.
  - `resolveDocumentLink(admin: SupabaseClient<Database>, token: string): Promise<{ linkId: number; clientId: number; contactId: number; opportunityId: number | null; business: string } | null>`: null unless `isLinkToken`, the hash matches, not revoked and not expired. The one unscoped read (ruling 54): the `document_links` row by its unique token hash, then `clients.name` for that row's `client_id` as `business` (FC33: `clients` has no `client_id` column, so `scopedDb` cannot read it).
  - `linkView(db: ScopedDb, linkId: number): Promise<LinkView>`: `{ business: string; documents: { requestId: number; title: string; status: "needed" | "received" | "accepted" | "replace"; reason: string | null }[]; authorizations: { requestId: number; kind: AuthKind; title: string; body: string; figures: Record<string, number> | null; done: boolean }[]; offers: OfferView[] }` (offers filled by Task 25). No file name, no vault id and no uploaded file ever appears.
- Produces (routes; each `POST` resolves the token first, then uses `scopedDb(createAdminSupabase(), clientId)`; any failure answers 404 `{ "error": "Not found" }`; bodies are zod-checked; every response sends `Cache-Control: no-store`):
  - `POST /d/[token]/files` `{ requestId, mime, size }` → `{ documentId, path, uploadToken, key }` (mime in `UPLOAD_TYPES`, size ≤ `LINK_MAX_FILE_BYTES`, else 400 with a plain message).
  - `POST /d/[token]/files/[documentId]` → `{ ok: true }` after `objectExists`.
  - `POST /d/[token]/authorizations` `{ requestId, accepted: true }` → `{ ok: true }`, passing the request's IP (`x-forwarded-for` first entry) and user agent.
- Produces (metadata, FC31, rule 12): the root layout (`src/app/layout.tsx:22–25`) gives every page the title template `%s · Trifecta` and the description "Client and contact management for an AI agency team.", which a messaging app shows in the link preview. `src/app/(public)/d/[token]/layout.tsx` (renders `children` only) exports `metadata = { title: { absolute: "Documents" }, description: "Your document checklist.", robots: { index: false, follow: false } }`, which also covers the 404; the page's `generateMetadata` returns `{ title: { absolute: "Documents for <business>" } }`. `"Your document checklist."` joins `LINK_COPY`.
- Produces (page): light theme through the `(public)` layout; one h1 "Documents for <business>"; sections "What we need", "Your authorizations" (each a separate unticked checkbox with the exact published text; the texts box adds "Agreeing is not a condition of purchase."; the application box shows the figures to attest), and, from Task 25, "Your offers". Uploads: file input `accept=".pdf,.jpg,.jpeg,.png,.heic"`, `sniffType` and size checked before sealing; the item flips to "Received" with no preview. Any failure (a refused type or size, a route error, a Storage or network error) shows a `LINK_COPY` string, never the error's own text (FC32: a Storage error names the service). Expired, turned-off or unknown token → `notFound()` with `LINK_COPY.unavailable`.
- Produces (config): `next.config.ts` gains `poweredByHeader: false` and a `headers()` entry `{ source: "/d/:path*", headers: X-Robots-Tag "noindex, nofollow", Referrer-Policy "no-referrer", Cache-Control "private, no-store" }` beside PG's `/p/:token` entry; the proxy matcher excludes `d/`.
- Produces (tests): `seedDocumentLink(clientId: number): Promise<{ token: string; dealId: number; contactId: number }>` in `tests/e2e/users.ts` (service role: contact, deal, published `data_sharing` and `texts` texts, a link with "Bank statements" and the two authorizations).

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/proxy-matcher.test.ts: "/d/tok", "/d/tok/files" skip the proxy; "/dx", "/docs" go through it
// tests/unit/next-config.test.ts: headers() also returns the /d/:path* entry; poweredByHeader is false
// tests/unit/vault/link.test.ts
test("resolveDocumentLink returns null for a malformed, wrong, expired or turned-off token without a second query", ...)
// tests/integration/document-link.test.ts (local Supabase and Storage)
test("a client uploads through the link: issue, encrypted upload, complete, and the owner opens the same bytes", ...)
test("the link never returns a file: the view has titles and statuses only", ...)   // JSON has no storage_path, file_name or vault id
test("a 51st upload and a 26 MB file are refused", ...)
// tests/e2e/document-link.spec.ts (no login for the client part)
test("the link page names only the business, sends the privacy headers and scores no axe violation", async ({ browser }) => {
  // response headers x-robots-tag "noindex, nofollow", referrer-policy "no-referrer", cache-control /no-store/, no x-powered-by
  // the whole HTML (page.content(), <head> included: title, meta description) matches none of TOOL_WORDS and not /agency/i; title is "Documents for <business>"; AxeBuilder violations []
});
test("the client uploads a PDF and accepts the data-sharing box; a GIF is refused in the browser", ...)
test("at 320 px the page has no sideways scroll", ...)
test("an expired link answers 404 with the one message, and its HTML names no tool either", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/proxy-matcher.test.ts tests/unit/next-config.test.ts tests/unit/vault/link.test.ts`, `npm run test:int -- tests/integration/document-link.test.ts`, `npx playwright test tests/e2e/document-link.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/vault/link.ts "src/app/(public)/d" src/components/funding/link-page.tsx src/lib/funding/templates.ts src/proxy.ts next.config.ts tests/unit/proxy-matcher.test.ts tests/unit/next-config.test.ts tests/unit/vault/link.test.ts tests/integration/document-link.test.ts tests/e2e/document-link.spec.ts tests/e2e/users.ts`, then `git commit -m "feat(link): private /d/ document link with encrypted uploads and authorizations, noindex and no-referrer"`.

---

### Task 13: Staff side of the document link

**Files:**
- Create: `src/lib/actions/links.ts`, `src/components/funding/link-panel.tsx`, `tests/unit/actions/links.test.ts`
- Modify: the deal page (Documents section), `tests/e2e/document-link.spec.ts`

**Interfaces:**
- Consumes: `document_link_create`, `document_request_review` (Task 11), `newLinkToken`, `documentLinkPath`, `renderTemplate`, `claimProblems`, `LINK_EXPIRY_DAYS`, `DOCS_REMINDER_DAYS`, the deal's stage checklist titles. Not `queueClientMessage`: `document_link_create` already inserts the one reminder task (FC34).
- Produces:
  - `createDocumentLink(input: { client_id: number; contact_id: number; opportunity_id: number | null; documents: { title: string; class: VaultClass }[]; authorizations: { kind: AuthKind; scope: Record<string, unknown> }[] }): Promise<ActionResult<{ link: string }>>`: every document title passes `claimProblems` (field error `documents.<i>.title` with the first problem: the client reads it, FC32); expiry now + `LINK_EXPIRY_DAYS`; reminder due now + `DOCS_REMINDER_DAYS`; returns the path once (the token is never stored or logged).
  - `turnOffDocumentLink(input: { id: number })`, `reviewDocumentRequest(input: { id: number; status: "accepted" | "replace"; reason: string })` (reason required for `replace`, and it passes `claimProblems`: the client reads it, FC32).
  - `LinkPanel` on the deal: "Request documents" (checkboxes prefilled from the stage checklist's "Collect …" items, each with a vault-class select prefilled from its title (FC34): "bank statements" → `bank_statement`, "ID" → `identity`, "tax return" → `tax_return`, "credit report" → `credit_report`, anything else → `business_document`; plus authorization kinds), the link with Copy, "Copy message" (the `documents_missing` body), each request with its status and Accept / Please replace (reason), "Turn off link".

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/actions/links.test.ts
test("a new link expires in 14 days and its reminder is due in 2", ...)   // rpc args p_expires_at, p_due_at from a fixed clock
test("the token is returned once and never sent to the database", ...)   // rpc args contain only the hash
test("Please replace needs a reason", ...)
test("a requested title or a replace reason that names a tool or promises approval is a field error, before any call", ...)
test("only one reminder task is created: the database function's", ...) // no tasks.insert from the action
// tests/e2e/document-link.spec.ts
test("staff request documents, the client uploads, staff accept one and ask to replace another; the client sees the reason", ...)
test("the reminder task reads Documents still missing: 2 of 2", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/actions/links.test.ts` and `npx playwright test tests/e2e/document-link.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/actions/links.ts src/components/funding/link-panel.tsx "src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx" tests/unit/actions/links.test.ts tests/e2e/document-link.spec.ts`, then `git commit -m "feat(link): staff request documents and authorizations, review uploads, copy the reminder"`.

---

### Task 14: Tradelines

**Files:**
- Create: `supabase/migrations/<stamp>_tradelines.sql`, `supabase/tests/tradelines.test.sql`, `src/lib/actions/tradelines.ts`, `src/components/funding/tradelines-panel.tsx`, `tests/unit/actions/tradelines.test.ts`, `tests/e2e/business-credit.spec.ts`
- Modify: `supabase/tests/{rls,schema,access}.test.sql`, the deal page, `src/lib/database.types.ts`, `tests/e2e/users.ts`

**Interfaces:**
- Consumes: `vault_documents` (Task 7), `TRADELINE_EXPECTED_DAYS`, `TIER2_MIN_VERIFIED` (Task 3), `checklistOf` and `ChecklistButton` on the deal page.
- Produces (SQL):
  - `public.tradelines`: `id`, `client_id`, `opportunity_id` (composite FK, cascade), `vendor text`, `type text check in ('net_terms', 'revolving', 'installment', 'fleet', 'other')` (no authorized-user type, rule 16), `applied_on`, `approved_on`, `limit_cents`, `terms text`, `fee_cents`, `renewal_on`, `due_on`, `paid_on`, `claimed_bureaus text[] check (claimed_bureaus <@ '{dnb,experian,equifax}')`, `claim_source text`, `check_task_id bigint`, timestamps; unique `(client_id, id)`.
  - `public.tradeline_reports` (the "verified on file" list, kept apart from the claim): `id`, `client_id`, `tradeline_id` (composite FK, cascade), `bureau text check in ('dnb', 'experian', 'equifax')`, `seen_on date not null`, `vault_document_id` (composite FK to `vault_documents`, set null), timestamps; unique `(tradeline_id, bureau)`.
  - Trigger: when `approved_on` is set, a task `Check the business credit files for <vendor>` due `approved_on + 90` days (`TRADELINE_EXPECTED_DAYS`), its id in `check_task_id`; the first `tradeline_reports` row marks that task done.
- Produces (TS): `saveTradeline`, `recordTradelineReport(input: { tradeline_id: number; bureau: "dnb" | "experian" | "equifax"; seen_on: string; vault_document_id: number | null })`. `TradelinesPanel` on business credit deals: two columns per tradeline, "Claimed by the vendor" and "Verified on file", never merged; "Expected to appear by <date> (vendor-reported estimate)"; the Tier 2 checklist button stays hidden until `TIER2_MIN_VERIFIED` tradelines have a report, with the line "Tier 2 opens after 2 verified tradelines (1 so far)".

- [ ] **Step 1: Write the failing tests.**

```sql
select throws_ok($$insert into tradelines (client_id, opportunity_id, vendor, type) select a, deal, 'V', 'authorized_user' from fx$$, '23514', null, 'there is no authorized-user tradeline');
select is((select due_at::date from tasks where id = (select check_task_id from tradelines where vendor = 'Uline')), '2027-01-07'::date, 'approval on 2026-10-09 asks for a file check by 2027-01-07');
select is((select done_at is not null from tasks where id = (select check_task_id from tradelines where vendor = 'Uline')), true, 'the first verified report closes the check task');
select throws_ok($$insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on) select a, t, 'dnb', current_date from fx union all select a, t, 'dnb', current_date from fx$$, '23505', null, 'one verified row per bureau');
```

```ts
// tests/e2e/business-credit.spec.ts
test("claimed and verified bureaus show in separate lists, with the vendor-reported estimate", ...)
test("the Tier 2 checklist appears after the second verified tradeline", ...)
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/actions/tradelines.test.ts`, `npx playwright test tests/e2e/business-credit.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces and the guard lines.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_tradelines.sql supabase/tests/tradelines.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql src/lib/actions/tradelines.ts src/components/funding/tradelines-panel.tsx "src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx" src/lib/database.types.ts tests/unit/actions/tradelines.test.ts tests/e2e/business-credit.spec.ts tests/e2e/users.ts`, then `git commit -m "feat(funding): tradelines with claimed and verified bureaus kept apart, file-check task, Tier 2 gate"`.

---

### Task 15: Funding-readiness checklist and the F1 gate

**Files:**
- Create: `src/lib/funding/readiness.ts`, `supabase/migrations/<stamp>_readiness_inputs.sql`, `src/lib/actions/readiness.ts`, `src/components/funding/readiness-card.tsx`, `tests/unit/funding/readiness.test.ts`
- Modify: `supabase/tests/{rls,schema,access}.test.sql`, the contact and deal pages, `tests/e2e/business-credit.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `tradeline_reports` (Task 14), `authorizations` (Task 10), `TIER2_MIN_VERIFIED`, `READINESS_REFRESH_DAYS` (Task 3).
- Produces (SQL): `public.readiness_inputs`: `id`, `client_id`, `contact_id` (composite FK, cascade), `inputs jsonb not null default '{}'` (≤ 20 KB), `updated_by`, timestamps; unique `(client_id, contact_id)`; accessible clients, all verbs.
- Produces (`readiness.ts`, pure):
  - `READINESS_LABEL` = the §8 label, word for word.
  - `type Dated<T> = { value: T; as_of: string }`.
  - `readinessInputsSchema` (zod): `personal?: { total_utilization?: Dated<number 0..1>; max_card_utilization?: Dated<number 0..1>; open_negative_items?: Dated<int>; report_reviewed_on?: Dated<date>; open_errors?: Dated<int>; hard_inquiries_12m?: Dated<int>; recent_accounts?: Dated<int>; score?: Dated<{ score: int; bureau: string; model: string }> }`, `business?: { entity?: Dated<boolean>; ein?: Dated<boolean>; bank_account?: Dated<boolean>; address_phone_consistent?: Dated<boolean>; duns_issued?: Dated<boolean>; payments_past_terms?: Dated<int>; years_in_business?: Dated<number> }`.
  - `type ReadinessFacts = { verifiedTradelines: number; bureauScorePresent: boolean; softPullAuthorized: boolean; documentsReady: boolean | null; lender: { name: string; max_dti_bp: number | null; min_annual_income_cents: number | null } | null; annualIncomeCents: number | null; monthlyDebtCents: number | null }`.
  - `type Lane = { ready: number; total: number; blockers: string[]; notYet: string[]; shown: { label: string; value: string }[]; stale: string[] }`.
  - `readiness(inputs: ReadinessInputs, facts: ReadinessFacts, today: string, settings?: { minVerified: number; refreshDays: number }): { label: string; personal: Lane; business: Lane }`. Rules (sourced thresholds only): utilization total and per card ≤ 0.30 (Experian, BC §3.1); open negative items = 0; report reviewed and open errors = 0; documents ready for the chosen lender; soft-pull authorization; entity, EIN, bank account; address and phone consistent; D-U-N-S issued; verified tradelines ≥ `minVerified` (default `TIER2_MIN_VERIFIED`); a bureau score present; payments past terms = 0. Shown without pass or fail: hard inquiries, recent accounts, score, years in business. Debt-to-income (monthly debt ÷ monthly income) and minimum income compare only with `facts.lender`'s stored values; with no lender they go to `notYet` ("needs a chosen lender"). An input older than `refreshDays` (`READINESS_REFRESH_DAYS`) goes to `stale` ("needs refresh") and does not count as ready. Lane text: "Personal: N of M ready".
- Produces (`src/lib/actions/readiness.ts`): `saveReadinessInputs(input: { client_id: number; contact_id: number; inputs: unknown }): Promise<ActionResult<{ contact_id: number }>>` (merges over the stored inputs, validated by `readinessInputsSchema`); `loadReadinessFacts(supabase: Supabase, clientId: number, contactId: number, lender: ReadinessFacts["lender"]): Promise<ReadinessFacts>` (RLS reads: tradelines with a `tradeline_reports` row on the contact's business credit deals; a bureau score field on them; a `granted`, unrevoked `credit_pull` authorization with `pull_type` `soft`; `documentsReady` null until Task 24 passes a lender with `required_documents`; stated income and debts from the newest personal funding deal).
- Produces (UI): `ReadinessCard` on the contact and on personal funding, business credit and credit repair deals, the label first; a form to update dated inputs; the word "score" appears only in input names, never as the card's result.

- [ ] **Step 1: Write the failing tests.**

```ts
test("the label is the spec's text, word for word", () => expect(READINESS_LABEL).toBe("Trifecta readiness checklist. An internal Trifecta convention. It is not a credit score, not a lender or issuer score, and not a prediction or promise of approval."));
test("utilization is ready at 30% and a blocker at 31%", ...)
test("hard inquiries, recent accounts, score and years show without pass or fail", ...)  // in shown, not in ready/total
test("an input 31 days old needs refresh and is not ready", ...)
test("debt-to-income waits for a chosen lender, then compares with its stored maximum", ...) // 36% max: 3,000/10,000 ready, 4,000/10,000 blocker
test("business: two verified tradelines are ready, one is a blocker", ...)
test("the result is counts and words, never a number out of 100", () => expect(JSON.stringify(readiness({}, facts, TODAY))).not.toMatch(/"score":\s*\d|percent/));
// tests/e2e/business-credit.spec.ts
test("the readiness card shows the label, Personal: N of M ready and the blockers in words", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/funding/readiness.test.ts`, `npx supabase db reset && npm run test:db`, `npx playwright test tests/e2e/business-credit.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces and the guard lines.
- [ ] **Step 4: F1 gate:** `npm run typecheck && npm run lint && npm test && npm run test:int && npm run test:db && npm run test:e2e`. Expected: all PASS. Record the pass counts per suite in the report.
- [ ] **Step 5: Commit** `git add src/lib/funding/readiness.ts supabase/migrations/*_readiness_inputs.sql src/lib/actions/readiness.ts src/components/funding/readiness-card.tsx supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql "src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx" "src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx" src/lib/database.types.ts tests/unit/funding/readiness.test.ts tests/e2e/business-credit.spec.ts`, then `git commit -m "feat(funding): readiness checklist as counts and blockers with the exact label; F1 complete"`.

---

## Phase F2

### Task 16: Business calendar in SQL

**Files:**
- Create: `supabase/migrations/<stamp>_business_calendar.sql`, `supabase/tests/business_calendar.test.sql`

**Interfaces:**
- Consumes: nothing earlier.
- Produces (SQL, `immutable`, execute revoked from everyone but the definers that call them):
  - `private.us_federal_holidays(p_year int) returns setof date`: New Year's Day, Martin Luther King Jr. Day (3rd Monday of January), Washington's Birthday (3rd Monday of February), Memorial Day (last Monday of May), Juneteenth (June 19), Independence Day (July 4), Labor Day (1st Monday of September), Columbus Day (2nd Monday of October), Veterans Day (November 11), Thanksgiving (4th Thursday of November), Christmas (December 25); a fixed date on Saturday is observed on Friday, on Sunday on Monday.
  - `private.add_business_days(p_from date, p_days int) returns date`: Monday–Friday, skipping those holidays.
  - `private.croa_deadline(p_signed_at timestamptz, p_tz text) returns timestamptz`: midnight at the end of the 3rd business day after the local signing date, in `p_tz` (the client's time zone) [A].

- [ ] **Step 1: Write the failing pgTAP test:**

```sql
select is(array(select private.us_federal_holidays(2026) order by 1), array['2026-01-01','2026-01-19','2026-02-16','2026-05-25','2026-06-19','2026-07-03','2026-09-07','2026-10-12','2026-11-11','2026-11-26','2026-12-25']::date[], '2026 holidays, with July 4 observed on Friday July 3');
select is(private.add_business_days('2026-10-09', 3), '2026-10-15'::date, 'Friday plus 3 business days skips the weekend and Columbus Day');
select is(private.croa_deadline('2026-11-25T15:00:00Z', 'America/Chicago'), '2026-12-02T06:00:00Z'::timestamptz, 'signed the day before Thanksgiving: Fri, Mon, Tue, so midnight ending Tue Dec 1');
select is(private.croa_deadline('2026-07-02T15:00:00Z', 'America/Chicago'), '2026-07-09T05:00:00Z'::timestamptz, 'the observed July 3 holiday is skipped');
select is(private.croa_deadline('2026-11-20T05:30:00Z', 'America/Chicago'), '2026-11-25T06:00:00Z'::timestamptz, 'a late-night signing counts from the local date (Thursday)');
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Implement** the migration.
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_business_calendar.sql supabase/tests/business_calendar.test.sql`, then `git commit -m "feat(db): US federal holiday calendar, business days and the CROA cancellation deadline"`.

---

### Task 17: State rules, registrations and the incident register

**Files:**
- Create: `supabase/migrations/<stamp>_funding_rules.sql`, `supabase/tests/funding_rules.test.sql`, `src/lib/funding/state-rules.json`, `src/lib/funding/incidents.ts`, `src/lib/actions/rules.ts`, `src/app/(app)/agency/state-rules/page.tsx`, `src/app/(app)/agency/incidents/page.tsx`, `src/app/(app)/clients/[clientId]/settings/registrations/page.tsx`, `tests/unit/funding/rules.test.ts`, `tests/e2e/rules.spec.ts`
- Modify: `supabase/tests/{rls,schema,access}.test.sql`, `src/components/app-sidebar.tsx` (Agency group: "State rules" for owners and admins behind the existing `offer` flag; "Incidents" for owners only, FC37), `src/components/top-bar.tsx` and `src/app/(app)/layout.tsx` (pass a new `owner` flag, `getMemberRoles().some(role === "owner")`, beside `offer`), `src/components/client-sections.tsx` ("Registrations" tab, per ruling FR7), `tests/e2e/design.spec.ts` (FC35), `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `private.admin_agency_ids()`, `requireAgencyAdmin` (Team & roles).
- Produces (SQL):
  - `public.state_rules` (agency): `id`, `agency_id`, `state char(2)`, `law text`, `products text[]` (`commercial_loan`, `open_end`, `factoring`, `sales_based`, `lease`), `max_amount_cents bigint` (null = no cap), `max_inclusive boolean`, `broker_registration boolean`, `disclosure_by text`, `retention_years int`, `source_url text not null`, `last_verified_on date not null`, `notes text`, timestamps; unique `(agency_id, state, law)`. Select: agency members; write: owners and admins (`private.admin_agency_ids()`).
  - The migration seeds no agency rows. `src/lib/funding/state-rules.json` is the machine copy of CD §3.1, and `seedStateRules(): Promise<ActionResult<{ added: number }>>` (owners and admins, agency from `requireAgencyAdmin`) upserts it for the caller's agency on `(agency_id, state, law)`, each row with its URL and `last_verified_on '2026-10-08'`: CA (≤ $500,000, 4 years, CA 10 CCR 921), NY (≤ $2,500,000), UT (≤ $1,000,000, providers register), VA (sales-based, ≤ $500,000, brokers register), GA (≤ $500,000), FL (≤ $500,000), CT (sales-based, ≤ $250,000, brokers register), KS (≤ $500,000), MO (≤ $500,000, brokers register with a $10,000 bond), TX (sales-based, under $1,000,000, `max_inclusive false`, brokers register by 2026-12-31), LA (revenue-based, no cap). Values come from CD §3.1 only.
  - `public.registrations` (client): `id`, `client_id`, `state char(2)`, `kind text check in ('commercial_broker', 'sales_based_broker', 'credit_services', 'credit_services_bond')`, `number text`, `status text check in ('active', 'pending', 'lapsed')`, `renews_on date`, `bond_cents bigint`, `bond_expires_on date`, `vault_document_id`, timestamps. Admin clients write; accessible clients read.
  - `public.security_incidents` (agency): `id`, `agency_id`, `discovered_on date`, `summary text check (char_length(summary) <= 2000)` (no consumer data), `consumers_by_state jsonb` (`{"TX": 300}`), `texas_registrant boolean`, `notices jsonb` (sent dates per recipient), timestamps. Owners only, every verb.
- Produces (`incidents.ts`, pure): `noticeDeadlines(i: { discovered_on: string; consumers_by_state: Record<string, number>; texas_registrant: boolean }): { recipient: string; due_on: string; basis: string }[]`: FTC 30 days when the total is 500 or more; FL, CA and NY 30 days when that state has any; TX (OCCC) 30 days for a registrant at 250 or more Texas residents (CD §8.2, §11.2 V9).

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/funding/rules.test.ts
test("eleven state rules, each URL found in the research file and verified 2026-10-08", ...) // readFileSync(compliance-and-data.md) contains every source_url
test("thresholds are CD §3.1's: CA 50000000 inclusive, NY 250000000, TX under 100000000, LA no cap", ...)
test("500 consumers trigger the FTC notice in 30 days; 499 do not", ...)
test("a Texas registrant with 250 Texas residents owes the OCCC in 30 days", ...)
test("Florida, California and New York residents each add a 30-day state notice", ...)
// tests/e2e/rules.spec.ts (owner)
test("an owner loads the state rules from the research and sees CA with $500,000 and its source link", ...)
test("an owner adds a Missouri broker registration with its bond", ...)
test("staff see no Incidents item and get a 404 at its address", ...)
test("an admin sees State rules but no Incidents item", ...)
// tests/e2e/design.spec.ts: :424 the owner's Agency group has 9 links (State rules and Incidents join); :80 ROUTE_WORDS gains "state-rules" and "incidents"
//   (the dashboard's link scan at :374-379 reads the sidebar too); when ruling FR7 shows Registrations on the HVAC design client, :303 rises by one
```

```sql
select is((select count(*) from state_rules), 0::bigint, 'staff of another agency read no state rule');
select throws_ok($$insert into state_rules (...) $$, '42501', null, 'staff cannot write state rules');
select is((select count(*) from security_incidents), 0::bigint, 'admins read no incident; owners only');
```

- [ ] **Step 2: Run** `npm test -- tests/unit/funding/rules.test.ts`, `npx supabase db reset && npm run test:db`, `npx playwright test tests/e2e/rules.spec.ts tests/e2e/design.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces and the guard lines. `state_rules` and `security_incidents` are agency tables (no `client_id`), so `access.test.sql` is not involved, but `rls.test.sql` gives each a fixture row for agency 1 (so "member with MFA sees rows in every public table" stays a real check) and adds both to the exclusion list of "the same check finds the member's own client in every client table" (`rls.test.sql:152`, now `('agencies', 'agency_members', 'packs', 'agency_offer', 'state_rules', 'security_incidents')`, FC36); `registrations` is a client table (default verbs and grants).
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_funding_rules.sql supabase/tests/funding_rules.test.sql src/lib/funding/state-rules.json src/lib/funding/incidents.ts src/lib/actions/rules.ts "src/app/(app)/agency/state-rules/page.tsx" "src/app/(app)/agency/incidents/page.tsx" "src/app/(app)/clients/[clientId]/settings/registrations/page.tsx" src/components/app-sidebar.tsx src/components/top-bar.tsx "src/app/(app)/layout.tsx" src/components/client-sections.tsx tests/e2e/design.spec.ts supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql src/lib/database.types.ts tests/unit/funding/rules.test.ts tests/e2e/rules.spec.ts`, then `git commit -m "feat(rules): state disclosure rules from the research, registrations, owner-only incident register"`.

---

### Task 18: Lender tables

**Files:**
- Create: `supabase/migrations/<stamp>_lenders.sql`, `supabase/tests/lenders.test.sql`
- Modify: `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `private.money_client_ids()` (Task 1), `vault_documents` (Task 7).
- Produces (SQL; every table client-scoped, accessible clients read and write unless noted):
  - `lenders`: `id`, `client_id`, `name`, `class text check in ('mca', 'revenue_based', 'term', 'equipment', 'bank_sba', 'card_issuer', 'personal')`, `status text check in ('prospect', 'applying', 'active', 'paused', 'offboarded')`, `manager_contact_id`, `backup_contact_id` (composite FKs, set null), `support_desk text`, `channel text check in ('portal', 'email', 'api', 'online_application')`, `portal_url text`, `credentials_location text` (where the login is kept; never a password), `turn_time_hours int`, `turn_time_source text`, `bans_double_funding boolean`, `conduct_notes text`, `next_review_on date`, timestamps; unique `(client_id, name)`, `(client_id, id)`. A check refuses `credentials_location` containing the word "password:" (`ponytail:` a guard against pasting, not a detector).
  - `lender_programs`: `id`, `client_id`, `lender_id` (composite FK), `key text`, `name`, `type text check in ('iso', 'referral', 'marketplace', 'bank_referral')`, `url`, `verified_on date`, `gates jsonb` (`[{kind, value, source, url, verified_on}]`), `products text[]`, `reply_hours int`, `reply_text text`, `reply_source text`, `method text`, `questions jsonb` (`[{key, label, profile_field}]`), `opportunity_id` (the tracker deal, composite FK, set null), timestamps; unique `(client_id, key)`.
  - `lender_agreements`: `id`, `client_id`, `lender_id`, `program_id`, `vault_document_id`, `signed_on`, `ends_on`, `term_months`, `auto_renew boolean`, `notice_days int`, `renewal_check_days int`, `clawback_days int`, `clawback_returns_after_repayment boolean`, `extra_client_fee_allowed boolean`, `non_circumvention text`, `prospect_protection text`, `exclusivity text`, `insurance_duty text`, `data_security_duty text`, `volume_minimum_cents bigint`, `section_refs jsonb`, `counsel_reviewed_on date`, `status text check in ('active', 'ended')`, timestamps. Every term is nullable: null shows "not stated". Setting `ends_on` sets the agreement's vault document `retain_until = ends_on + 5 years` ([A]) through a definer trigger (FC1: members cannot update `vault_documents`).
  - `lender_commission_rules` (money rule: select, insert, update, delete for `private.money_client_ids()` only): `id`, `client_id`, `agreement_id`, `product text`, `position int`, `rate_bp int`, `basis text` (`funded_amount`, `net_disbursed`, `other`), `payout_timing text`, `payout_days int`, `renewal_rate_bp int`, `section_ref text`, timestamps.
  - `lender_criteria`: `id`, `client_id`, `lender_id`, `product text`, `min_score int`, `score_model text`, `min_months int`, `min_monthly_revenue_cents bigint`, `min_avg_deposits_cents bigint`, `max_nsfs_90d int`, `max_negative_days_90d int`, `min_avg_daily_balance_cents bigint`, `max_positions int`, `entity_types text[]`, `bankruptcy_rule text check in ('no_open', 'allowed')`, `excluded_states text[]`, `excluded_industries text[]`, `min_amount_cents`, `max_amount_cents`, `min_term_months`, `max_term_months`, `pull_type text check in ('soft', 'hard')`, `hard_pull_when text`, `required_documents text[]` (vault classes), `max_dti_bp int`, `min_annual_income_cents bigint`, `sources jsonb` (`{ "<criterion>": { "source", "verified_on" } }`; a stated criterion without a source is refused by a check function), timestamps; unique `(client_id, lender_id, product)`.
  - `broker_profiles`: `id`, `client_id unique`, `legal_name`, `dba`, `entity_type`, `formed_on date`, `address`, `website`, `privacy_policy_url`, `phone`, `email`, `sales_staff int`, `states_served text[]`, `trade_references jsonb` (FC38: `references` is a reserved word), `insurance_carrier`, `insurance_expires_on date`, timestamps. EIN, owner date of birth and SSN are `vault_values` with `contact_id` null; the broker kit is vault documents of class `broker_kit`.

- [ ] **Step 1: Write the failing pgTAP test:**

```sql
-- S (no money grant) / G (money grant)
select is((select count(*) from lender_commission_rules), 0::bigint, 'staff without the money grant read no commission rule');
select is((select count(*) from lender_commission_rules), 1::bigint, 'staff with the money grant read it');
select throws_ok($$insert into lender_criteria (client_id, lender_id, product, min_months) select a, l, 'Term loan', 6 from fx$$, '23514', null, 'a stated criterion needs its source');
select lives_ok($$insert into lender_criteria (client_id, lender_id, product, min_months, sources) select a, l, 'Term loan', 6, '{"min_months": {"source": "https://www.forafinancial.com/requirements/", "verified_on": "2026-10-08"}}' from fx$$, 'a criterion with its source is accepted');
select throws_ok($$update lenders set credentials_location = 'password: hunter2'$$, '23514', null, 'a password is not a location');
select ok((select retain_until = '2032-12-31' from vault_documents where id = (select agr_doc from fx)), 'an ended agreement keeps its document 5 more years'); -- after ends_on = '2027-12-31'
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Implement** the migration and the guard lines (default verbs and grant string for all six tables; `lender_commission_rules` joins the hidden-table list).
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_lenders.sql supabase/tests/lenders.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql src/lib/database.types.ts`, then `git commit -m "feat(db): lenders, programs, agreements with not-stated terms, money-ruled commission rules, sourced criteria, broker profile"`.

---

### Task 19: Program directory and ranking

**Files:**
- Create: `src/lib/funding/program-directory.json`, `src/lib/funding/programs.ts`, `tests/unit/funding/programs.test.ts`

**Interfaces:**
- Consumes: `usd` (`src/lib/proposals/figure.ts`, the light module; `figures.ts` re-exports it but imports the price catalog, FC39); `claimProblems` (Task 3) in its test.
- Produces (`program-directory.json`): 19 rows, one per DL §2.2 program a broker can join (all of §2.2 except "OnDeck partner portal", "Lendio", "SmartBiz", "Live Oak referral terms" and "SBA itself"). Each row: `key`, `lender`, `lender_class`, `name`, `type`, `url` (the row's V URL), `verified_on: "2026-10-08"`, `gates` (DL §2.3), `products` (only those DL §2.2/§2.6 or BO §3.2 name, mapped to the pack's product options; an MCA- or revenue-based-only program has `[]`), `reply_hours`/`reply_text`/`reply_source` (Greenbox "1 business day", Fora 4 hours, Celtic Bank about 48 hours, DL §2.4; others null), `method` (DL §3.1), `questions` (Kapitus: owner date of birth → vault `dob`, last 4 SSN digits → vault `ssn`, tax ID → vault `ein`, time in business → `months_in_business`, sales staff → `sales_staff`, current lender relationships → `lender_relationships`, monthly volume → `funded_30d`, anticipated monthly applications → `submissions_30d`, two references → `trade_references`; Ameris broker kit: voided check, W-9, driver's license copy), `criteria` (Fora: 6 months, FICO 570, $240,000 a year, no open bankruptcy; Credibly: 6 months, $20,000 average monthly deposits, 550; each with its DL §3.2 URL). Gates exactly: OnDeck `months_in_business 24`, `monthly_funded_volume_cents 100000000`, `insurance`, `secure_site`; Kapitus Sales Partner `12`, `50000000`, `insurance`, `secure_site`; Forward Financing `6`, `50000000`, `monthly_submissions 100`, `secure_site`.
- Produces (`programs.ts`, pure):
  - `type BrokerFigures = { monthsInBusiness: number | null; funded30dCents: number; funded90dCents: number; submissions30d: number; lenderRelationships: number; insured: boolean; secureSite: boolean }`.
  - `brokerFigures(input: { formed_on: string | null; insurance_expires_on: string | null; website: string | null; privacy_policy_url: string | null; funded: { funded_on: string; cents: number }[]; submissions: { submitted_at: string }[]; activeLenders: number }, today: string): BrokerFigures` (computed, never typed).
  - `type Gate = { kind: "months_in_business" | "monthly_funded_volume_cents" | "monthly_submissions" | "insurance" | "secure_site"; value: number | true; source: string; url: string; verified_on: string }`.
  - `gateGap(gate: Gate, f: BrokerFigures): string | null`: null when met; else the gap in words: `needs $500,000 a month; you funded $120,000 in the last 30 days`, `needs 12 months in business; you have 7`, `needs 100 submissions a month; you sent 40 in the last 30 days`, `needs business insurance on file`, `needs a secure website with a privacy policy`.
  - `rankPrograms<P extends { name: string; gates: Gate[]; products: string[] }>(programs: P[], f: BrokerFigures, offered: string[]): { open: P[]; notPublished: P[]; notYet: (P & { gaps: string[] })[] }`: no gates → `notPublished`; every gate met → `open`; else `notYet`. Within a group: more of `offered` products first, then name. No weighted score.

- [ ] **Step 1: Write the failing tests.**

```ts
test("19 programs, each with its research URL and verified date", () => {
  const dl = readFileSync("docs/research/funding/direct-lender-relationships.md", "utf8");
  expect(DIRECTORY).toHaveLength(19);
  for (const p of DIRECTORY) { expect(dl).toContain(p.url); expect(p.verified_on).toBe("2026-10-08"); for (const g of p.gates) expect(dl).toContain(g.url); }
});
test("the three published gates are exactly DL §2.3", ...)       // OnDeck 24 / 100000000; Kapitus 12 / 50000000; Forward 6 / 50000000 / 100
test("the seven programs DL §2.3 names have no published gate", ...) // Credibly, Greenbox, Direct Merchants, Ameris, Celtic Bank, T Bank, Fora → notPublished
test("Kapitus is Not yet, with the spec's sentence", () =>
  expect(rankPrograms(DIRECTORY, { ...f, funded30dCents: 12_000_000, monthsInBusiness: 18 }, OFFERED).notYet.find((p) => p.key === "kapitus_sales_partner")!.gaps)
    .toContain("needs $500,000 a month; you funded $120,000 in the last 30 days"));
test("within a group, more of Trifecta's products come first, then the name", ...)
test("broker figures are computed from records: trailing 30 and 90 days, submissions, insurance in date", ...)
test("no directory text names a tool or promises anything", ...) // claimProblems on name and reply_text
```

- [ ] **Step 2: Run** `npm test -- tests/unit/funding/programs.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces, copying each value from DL with its URL.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/funding/program-directory.json src/lib/funding/programs.ts tests/unit/funding/programs.test.ts`, then `git commit -m "feat(funding): lender program directory from the research and fit ranking with gaps in words"`.

---

### Task 20: Lender matching

**Files:**
- Create: `src/lib/funding/match.ts`, `tests/unit/funding/match.test.ts`

**Interfaces:**
- Consumes: `usd` (`src/lib/proposals/figure.ts`, FC39); `Tables<"lender_criteria">` from `src/lib/database.types.ts` (Task 18) as `Criteria` (FC40).
- Produces (`match.ts`, pure):
  - `type DealFacts = { product: string | null; amount_cents: number | null; months_in_business: number | null; monthly_revenue_cents: number | null; avg_monthly_deposits_cents: number | null; nsfs_90d: number | null; negative_days_90d: number | null; avg_daily_balance_cents: number | null; positions: number | null; entity_type: string | null; state: string | null; industry: string | null; open_bankruptcy: boolean | null; credit_range: string | null; openSubmissionLenderIds: number[]; declinedLenderIds: number[] }`.
  - `type LenderForMatch = { id: number; name: string; status: "prospect" | "applying" | "active" | "paused" | "offboarded"; hasActiveAgreement: boolean; bans_double_funding: boolean | null; criteria: Criteria[] }` (`Criteria` = the `lender_criteria` row type).
  - `type LenderMatch = { lenderId: number; name: string; result: { kind: "fits"; met: string[] } | { kind: "excluded"; reason: string } | { kind: "unknown"; missing: string[] }; stacking: string | null }`.
  - `matchLenders(deal: DealFacts, lenders: LenderForMatch[]): LenderMatch[]`: only `active` lenders (paused and offboarded never match; prospects are not matchable); no criteria row for the product → `unknown` ["criteria for <product> not entered"]; each stated criterion is checked; the first failing one in criterion order excludes, in words (`needs 12 months in business; this file has 7`, `needs $15,000 average monthly deposits; this file has $9,000`, `allows at most 3 NSFs in 90 days; this file has 5`, `does not fund in NV`, `does not fund with an open bankruptcy`, `funds $5,000 to $250,000; this file asks for $300,000`, `needs a 600 score; the client states 550-599`); a missing deal field adds to `missing`; unstated (null) criteria are skipped. A score range below the minimum excludes, at or above it meets, straddling it is unknown. Order: lenders with an active agreement first, then fits, unknown, excluded, then name. `stacking` = "<Lender> bans double funding and this file shows 2 positions" or "... and another submission is open" when `bans_double_funding` and (`positions > 0` or `openSubmissionLenderIds` has another lender).
  - `nextAfterDecline(matches: LenderMatch[], declinedLenderIds: number[]): LenderMatch[]`: the fits that were not declined (BO §10.3).

- [ ] **Step 1: Write the failing tests** (one per criterion, plus):

```ts
test("needs 12 months in business; this file has 7", ...)
test.each(CRITERIA)("%s excludes in words", ...)
test("a missing deal field makes the lender unknown, naming the field", ...)
test("a lender with no criteria for the product is unknown", ...)
test("paused, offboarded and prospect lenders never match", ...)
test("lenders with an active agreement come first", ...)
test("the stacking guard speaks when the lender bans double funding and the file shows positions or another open submission", ...)
test("after a decline, the next lenders that fit are listed", ...)
test("a score range below, straddling and above the minimum", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/funding/match.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/funding/match.ts tests/unit/funding/match.test.ts`, then `git commit -m "feat(funding): rules-only lender matching with a reason for every fit, exclusion or unknown"`.

---

### Task 21: Lender screens, pause and offboard

**Files:**
- Create: `supabase/migrations/<stamp>_lender_status.sql`, `src/lib/actions/lenders.ts`, `src/app/(app)/clients/[clientId]/funding/lenders/page.tsx`, `src/app/(app)/clients/[clientId]/funding/lenders/[lenderId]/page.tsx`, `src/components/funding/{lender-form,agreement-form,commission-rules,criteria-form}.tsx`, `tests/unit/actions/lenders.test.ts`, `tests/e2e/lenders.spec.ts`
- Modify: `supabase/tests/lenders.test.sql`, `src/components/app-sidebar.tsx` (funding clients: "Lenders"), `src/lib/shell.ts` (`SidebarClient.packKey: string | null`, set by `toSidebarClients` from `pack_key`), `tests/unit/shell.test.ts` (FC42: `:4` and `:64–65` fixtures gain `packKey`, `:18`'s `toEqual` gains `packKey: "hvac"`), `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`, `tests/e2e/users.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: the lender tables (Task 18), `private.audit`, `getClientPowers` (Task 1).
- Produces:
  - SQL (`<stamp>_lender_status.sql`): `public.lender_set_status(p_lender_id bigint, p_status text) returns void` (definer, `require_client_access`; sets `set_config('trifecta.lender_status', 'on', true)` before its update; writes `private.audit(..., 'lender.status_changed', 'lender', id, {status}, {status}, auth.uid())`); `lenders` loses its `status` update path for `authenticated`: a `before update of status` trigger refuses a changed status with `42501` unless `current_setting('trifecta.lender_status', true) = 'on'` (FC41; the same transaction-local switch Task 26 uses for CR024). `AUDIT_LABELS` and the labels test's `CODES` gain `"lender.status_changed": "Changed a lender's status"` (FC11).
  - Actions (`"use server"`, each with `begin` and `dbFailure`): `saveLender`, `setLenderStatus(input: { id: number; status: "active" | "paused" | "offboarded" | "prospect" | "applying" })` (calls `lender_set_status`), `saveAgreement`, `saveCommissionRule` (money holders only; 42501 → "Only people with money access can change commission rules."), `saveCriteria` (every stated criterion needs a source and a verified date: field error `sources.<criterion>` "Say where this rule comes from").
  - Lenders list: name, class, status (words and icon), channel, turn time or "not stated", active agreement yes/no. Lender page: contacts (manager and backup, tagged `lender_contact`), portal URL and "Login kept in: <location>", agreement terms with "not stated" for every null and the section reference beside each stated term, commission rules (only with money access), criteria per product with source and verified date, and status buttons "Pause" (leaves matching; open files continue) and "Offboard" (keeps every record).
  - `seedFundingLenders(clientId: number): Promise<{ active: number; paused: number }>` in `tests/e2e/users.ts`: two fictional lenders ("Example Capital (Demo)", "Sample Funding (Demo)") with criteria.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/lenders.test.sql (added)
select lives_ok($$select lender_set_status((select l from fx), 'paused')$$, 'staff pause a lender');
select is((select action || ':' || (after ->> 'status') from audit_log order by id desc limit 1), 'lender.status_changed:paused', 'the status change is audited');
select throws_ok($$update lenders set status = 'active' where id = (select l from fx)$$, '42501', null, 'status changes only through lender_set_status');
```

```ts
test("criteria without a source are refused with a field error", ...)
test("a staff member without money access cannot change a commission rule", ...)
// tests/e2e/lenders.spec.ts
test("an agreement with blank terms shows not stated, never a market figure", ...)
test("pausing a lender keeps its open submission on the deal", ...)
test("staff without money access see no commission rules on the lender page", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/actions/lenders.test.ts tests/unit/shell.test.ts tests/unit/audit/labels.test.ts`, `npx supabase db reset && npm run test:db`, `npx playwright test tests/e2e/lenders.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_lender_status.sql supabase/tests/lenders.test.sql src/lib/actions/lenders.ts "src/app/(app)/clients/[clientId]/funding/lenders" src/components/funding/lender-form.tsx src/components/funding/agreement-form.tsx src/components/funding/commission-rules.tsx src/components/funding/criteria-form.tsx src/components/app-sidebar.tsx src/lib/shell.ts src/lib/audit/labels.ts src/lib/database.types.ts tests/unit/actions/lenders.test.ts tests/unit/shell.test.ts tests/unit/audit/labels.test.ts tests/e2e/lenders.spec.ts tests/e2e/users.ts`, then `git commit -m "feat(funding): lender pages with agreements, sourced criteria, money-ruled commissions, pause and offboard"`.

---

### Task 22: Broker profile and program hub

**Files:**
- Create: `supabase/migrations/<stamp>_program_submit.sql`, `src/lib/actions/programs.ts`, `src/app/(app)/clients/[clientId]/funding/profile/page.tsx`, `src/app/(app)/clients/[clientId]/funding/programs/page.tsx`, `src/components/funding/{broker-profile-form,program-card,application-pack}.tsx`, `tests/unit/actions/programs.test.ts`
- Modify: `supabase/tests/lenders.test.sql`, `src/components/app-sidebar.tsx` ("Programs", "Broker profile"), `tests/e2e/lenders.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `DIRECTORY`, `brokerFigures`, `rankPrograms`, `gateGap` (Task 19), `openVaultItem` (Task 8), `NO_REPLY_BUSINESS_DAYS`.
- Produces:
  - `addProgramDirectory(input: { client_id: number }): Promise<ActionResult<{ added: number }>>`: upserts the directory's lenders (`status 'prospect'`) and programs on `(client_id, name)` and `(client_id, key)`; a second press adds 0.
  - `startProgram(input: { program_id: number })`: creates the tracker deal in `lender_programs` at `applying`, named after the program, and stores it.
  - `markProgramSubmitted(input: { program_id: number })` calls `public.program_mark_submitted(p_program_id bigint) returns bigint` (definer, `<stamp>_program_submit.sql`): moves the tracker deal to `submitted` and returns a follow-up task due `now() + reply_hours` when stated, `add_business_days(today, 1)` 17:00 client-local when `reply_text` is "1 business day", else `add_business_days(today, 3)` 17:00 (`NO_REPLY_BUSINESS_DAYS`).
  - Broker profile page: the §5.2 fields (references in `trade_references`, FC38); EIN, owner date of birth and owner SSN as vault values (masked); the broker kit as vault documents; computed figures shown read-only ("Months in business 7 · Funded in the last 30 days $120,000 · in 90 days … · Submissions in the last 30 days … · Lender relationships …").
  - Program hub: three groups "Open now", "Gates not published", "Not yet" (each gap in words); each card shows source link and "Last verified <date>", products covered, stated reply time or "not stated", and the application pack: each known question with its answer and a Copy button; vault answers masked with "Reveal" (step-up and reason, reason `submission`); kit documents as per-file downloads (each a logged vault open); no zip.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/lenders.test.sql (added; client time zone UTC, so the local date is current_date;
-- fx gains due1 = private.add_business_days(current_date, 1) and due3 = private.add_business_days(current_date, 3), computed as superuser before the role switch, FC2)
select is((select due_at::date from tasks where id = program_mark_submitted((select greenbox from fx))), (select due1 from fx), 'Greenbox replies within 1 business day');
select is((select due_at::date from tasks where id = program_mark_submitted((select ondeck from fx))), (select due3 from fx), 'no stated reply time: 3 business days');
select is((select s.key from opportunities o join pipeline_stages s on s.id = o.stage_id where o.id = (select greenbox_tracker from fx)), 'submitted', 'the tracker deal moves to Submitted');
```

```ts
test("adding the directory twice adds nothing the second time", ...)
test("Mark submitted at Greenbox makes the follow-up due in 1 business day", ...)  // rpc program_mark_submitted; SQL computes the date
// tests/e2e/lenders.spec.ts
test("the hub groups programs and shows Kapitus's gap in words", ...)
test("revealing the owner's SSN in Kapitus's pack needs step-up and a reason", ...)
test("the Ameris kit lists each document for its own download, with no zip", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/actions/programs.test.ts`, `npx supabase db reset && npm run test:db`, `npx playwright test tests/e2e/lenders.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_program_submit.sql supabase/tests/lenders.test.sql src/lib/actions/programs.ts "src/app/(app)/clients/[clientId]/funding/profile/page.tsx" "src/app/(app)/clients/[clientId]/funding/programs/page.tsx" src/components/funding/broker-profile-form.tsx src/components/funding/program-card.tsx src/components/funding/application-pack.tsx src/components/app-sidebar.tsx src/lib/database.types.ts tests/unit/actions/programs.test.ts tests/e2e/lenders.spec.ts`, then `git commit -m "feat(funding): broker profile with computed figures and the ranked program hub with copy-ready application packs"`.

---

### Task 23: Submissions, stips, offers and `package_check`

**Files:**
- Create: `supabase/migrations/<stamp>_submissions.sql`, `supabase/tests/submissions.test.sql`
- Modify: `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/actions/common.ts` (`CR022`, `CR023`), `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `private.authorization_in_force` (Task 10), `state_rules`, `registrations` (Task 17), lender tables (Task 18), `private.add_business_days` (Task 16), `document_requests` (Task 11: adds FKs for `stip_id`, `offer_id`).
- Produces (SQL; accessible clients read):
  - `submissions`: `id`, `client_id`, `opportunity_id`, `lender_id`, `product text`, `issuer text`, `channel text`, `status text check in ('packaged', 'submitted', 'acknowledged', 'in_underwriting', 'stips_requested', 'offer', 'declined', 'accepted', 'funded')`, `decline_code text check in ('credit', 'cash_flow', 'time_in_business', 'industry', 'state', 'stacking', 'incomplete', 'other')`, `packaged_at`, `submitted_at`, `submitted_by`, `decided_at`, `follow_up_due_at`, `follow_up_task_id`, `document_ids bigint[]`, `field_keys text[]`, `authorization_ids bigint[] not null`, `stacking_ack_by uuid`, `stacking_ack_at`, timestamps. Writes only through functions.
  - `submission_stips`: `id`, `client_id`, `submission_id`, `title`, `requested_on`, `due_on`, `status text check in ('requested', 'asked_of_client', 'received', 'sent_to_lender', 'cleared')`, timestamps; accessible clients write.
  - `offers`: `id`, `client_id`, `submission_id`, `opportunity_id`, `amount_cents`, `net_disbursed_cents`, `total_repayment_cents`, `term_months`, `payment_cents`, `payment_frequency`, `fees_text`, `prepayment_text`, `personal_guarantee boolean`, `collateral_text`, `holdback_text`, `rate_text` (as stated), `expires_on`, `basis_amount_cents` (the lender's basis), `disclosure_document_id`, `disclosure_sent_at`, `no_disclosure_reason text check in ('bank_financer', 'over_threshold', 'small_provider', 'no_state_rule')`, `published_at`, `client_choice text check in ('accepted', 'declined')`, `chosen_at`, `chosen_user_agent`, timestamps. Writes through functions except the figures (accessible clients may insert and update while `published_at` is null).
  - `public.package_check(p_opportunity_id bigint, p_lender_id bigint, p_product text, p_issuer text default null) returns jsonb` (definer, volatile): `{ "ok": boolean, "problems": [{ "code", "message" }], "authorization_ids": [...] }`. Problems, in this order, each also adding one open task on the deal (not duplicated while one with the same title is open):
    1. `data_sharing`: no in-force `data_sharing` naming the lender id or its class → "Get the client's authorization to share their file with <lender>".
    2. `credit_pull`: no in-force `credit_pull` with the lender's `pull_type` for the product → "Get the client's <soft|hard> credit pull authorization for <lender>".
    3. `application`: no in-force `application` for this lender and product (and `issuer` for card products) → "Get the client's application authorization for <lender>, <product>".
    4. `fee_terms`: the deal will carry a client fee (not SBA, not a card product, the agreement does not bar extra fees) and no in-force `fee_terms` → "Get the client's acceptance of the fee terms".
    5. `registration`: a `state_rules` row for the deal's state has `broker_registration` and lists this product's kind, and no `active` registration of a broker kind exists for the state → "Register as a broker in <state> before submitting". Product kinds (`private.product_kind(p_product text) returns text`): Line of credit → `open_end`; Term loan, SBA, Equipment → `commercial_loan`; card and personal products → null (no commercial rule applies; personal-loan licensing is a counsel question).
    6. `sba_form_159`: an SBA deal without `sba_form_159_done_on` → "Complete SBA Form 159: agent, payer, amounts, itemization over $2,500, SAM check".
  - `submission_package`, `submission_mark_sent`, `submission_set_status` and `offer_publish` below are `security definer` and start with `require_client_access` on the deal's client (FC1: `submissions` is select-only for members, a published offer is frozen, and they call `private.*`).
  - `public.submission_package(p_opportunity_id bigint, p_lender_id bigint, p_product text, p_issuer text, p_channel text, p_stacking_ack boolean) returns bigint`: runs `package_check`; not ok → `CR022`; a stacking situation (Task 20 rule, recomputed in SQL from `bans_double_funding`, `positions` and open submissions) without `p_stacking_ack` → `CR022`; inserts the `packaged` row with the authorization ids.
  - `public.submission_mark_sent(p_submission_id bigint, p_document_ids bigint[], p_field_keys text[]) returns void`: `submitted`, time, who; `follow_up_due_at` = now + `turn_time_hours` when stated, else `add_business_days(today, 3)` at 17:00 client-local (`NO_REPLY_BUSINESS_DAYS`); a follow-up task; the deal moves to `submitted` when it was earlier.
  - `public.submission_set_status(p_submission_id bigint, p_status text, p_decline_code text) returns void` (decline needs a code); `decided_at` on the first decision.
  - `public.offer_publish(p_offer_id bigint, p_disclosure_document_id bigint, p_no_disclosure_reason text) returns void`: needs a disclosure document of class `lender_disclosure` (sets `disclosure_sent_at` and `published_at`) or a reason; `over_threshold` is refused (`CR023`) when the state's rule covers the product and `basis_amount_cents` is within `max_amount_cents` (inclusive or not); `no_state_rule` is refused when a rule exists for the state and product; adds a `kind 'offer'` request to the deal's newest open link.

- [ ] **Step 1: Write the failing pgTAP test** (fixtures: lender L1 class `term` with a soft pull, lender L2, texts, a link, state rules for CA and MO inserted by the fixture (the migration seeds none; MO: `broker_registration true`, products `{commercial_loan}`, FC43), a deal in CA):

```sql
select is((package_check(deal, l1, 'Term loan') -> 'problems' -> 0 ->> 'code'), 'data_sharing', 'no data-sharing authorization naming the lender or its class: refused');
select is((select count(*) from tasks where title = 'Get the client''s authorization to share their file with Example Capital (Demo)'), 1::bigint, '... with one task');
select is((select count(*) from tasks where title like 'Get the client''s authorization to share%'), 1::bigint, 'a second check adds no second task');
-- superuser: data_sharing for l2 only
select is((package_check(deal, l1, 'Term loan') -> 'problems' -> 0 ->> 'code'), 'data_sharing', 'an authorization for another lender does not count');
-- superuser: data_sharing {lender_classes: ["Online lenders"]}, then revoke it
select is((package_check(deal, l1, 'Term loan') -> 'problems' -> 0 ->> 'code'), 'data_sharing', 'a revoked authorization does not count');
-- grant data_sharing again; credit_pull hard only
select is((package_check(deal, l1, 'Term loan') -> 'problems' -> 0 ->> 'code'), 'credit_pull', 'a hard-pull authorization does not cover a soft-pull lender');
-- grant credit_pull soft; application for (l1, 'Business credit card', 'Issuer B') only
select is((package_check(deal, l1, 'Business credit card', 'Issuer A') -> 'problems' -> 0 ->> 'code'), 'application', 'cards need one application authorization per issuer');
-- grant application for (l1, 'Term loan')
select is((package_check(deal, l1, 'Term loan') -> 'problems' -> 0 ->> 'code'), 'fee_terms', 'a fee deal without fee terms is refused');
-- grant fee_terms; deal_mo is a Term loan in MO, where the fixture's MO rule requires broker registration and none is on file
select is((package_check(deal_mo, l1, 'Term loan') -> 'problems' -> 0 ->> 'code'), 'registration', 'an unregistered state for a registration product is refused');
select is((package_check(deal_sba, l1, 'SBA') -> 'problems' -> 0 ->> 'code'), 'sba_form_159', 'an SBA deal without Form 159 is refused');
-- all present
select is((package_check(deal, l1, 'Term loan') ->> 'ok'), 'true', 'the check passes when every record is on file');
select is((select authorization_ids from submissions where id = submission_package(deal, l1, 'Term loan', null, 'portal', false)), (select array_agg(id order by id) from authorizations where status = 'granted' and ...), 'the passing check returns the authorization ids the submission records');
select throws_ok($$select submission_package(deal, l1, 'Term loan', null, 'portal', false)$$, 'CR022', null, 'a stacking situation needs an acknowledgement'); -- after setting positions = 2 and bans_double_funding = true
select throws_ok($$select offer_publish(offer, null, 'over_threshold')$$, 'CR023', null, 'a $300,000 CA offer is not over the $500,000 threshold');
select lives_ok($$select offer_publish(offer, disclosure, null)$$, 'an attached disclosure publishes the offer');
select is_empty($$update offers set amount_cents = 1 where id = (select offer from fx) returning id$$, 'a published offer cannot change');
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Implement** the migration, the guard lines (`submissions` `SELECT`, `submission_stips` default, `offers` `INSERT,SELECT,UPDATE`; strings from the Global Constraints table) and the two `CODE_MESSAGES`.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_submissions.sql supabase/tests/submissions.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql src/lib/actions/common.ts src/lib/database.types.ts`, then `git commit -m "feat(db): package_check with its six refusals, submissions as the send log, stips, offers behind the disclosure gate"`.

---

### Task 24: Matching panel, packaging and submit

**Files:**
- Create: `src/lib/actions/submissions.ts`, `src/components/funding/{lender-match-panel,package-dialog,submissions-panel}.tsx`, `src/lib/funding/deal-facts.ts`, `tests/unit/actions/submissions.test.ts`, `tests/unit/funding/deal-facts.test.ts`, `tests/e2e/submissions.spec.ts`
- Modify: the deal page (Lenders section on business and personal funding deals), `tests/e2e/users.ts`

**Interfaces:**
- Consumes: `matchLenders`, `nextAfterDecline` (Task 20), Task 23 functions, `openVaultItem` (reason `submission`, text "Submission to <lender>"), `claimProblems`.
- Produces:
  - `dealFacts(custom: Record<string, unknown>, open: number[], declined: number[]): DealFacts` (`deal-facts.ts`, pure): reads the pack's field keys.
  - Actions: `checkPackage(input: { opportunity_id: number; lender_id: number; product: string; issuer: string | null }): Promise<ActionResult<{ ok: boolean; problems: { code: string; message: string }[] }>>`, `packageSubmission(input: { …; channel: "portal" | "email"; stacking_ack: boolean })` (`CR022` → its message), `markSubmissionSent(input: { submission_id: number; document_ids: number[]; field_keys: string[] })`.
  - `LenderMatchPanel`: Fits (criteria met), Unknown (what is missing), Excluded (the reason), each a list in words; the stacking line with an "I acknowledge" checkbox; after a decline, "Next lenders that fit".
  - The readiness card on a funding deal passes the open submission's lender to `loadReadinessFacts` (`max_dti_bp`, `min_annual_income_cents`, and `documentsReady` = every class in its `required_documents` has a `stored` vault document on the deal).
  - `PackageDialog` by channel: **portal**: the answers to type, each with Copy, and the documents to upload, each a per-file logged download; **email**: the document list and a cover note (fixed text, claims-checked) to copy into the person's own mailbox, with no attachment and no send button; **api**: not shown. "Mark submitted" records the documents and field keys actually used.

- [ ] **Step 1: Write the failing tests.**

```ts
test("dealFacts reads the stated figures in cents and the range text", ...)
test("packaging refused by the database shows the check's message", ...)
// tests/e2e/submissions.spec.ts (owner; seedFundingLenders; a deal with figures; authorizations through the link)
test("the matching panel lists a fit, an exclusion in words and an unknown", ...)
test("packaging names the missing authorization until the client accepts it on the link", ...)
test("the email package has no send button and no attachment", ...)
test("each document download in a package is a logged vault open with the lender's name", ...)
test("once a lender is chosen, the readiness card judges debt-to-income and documents against that lender", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/actions/submissions.test.ts tests/unit/funding/deal-facts.test.ts` and `npx playwright test tests/e2e/submissions.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/actions/submissions.ts src/lib/funding/deal-facts.ts src/components/funding/lender-match-panel.tsx src/components/funding/package-dialog.tsx src/components/funding/submissions-panel.tsx "src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx" tests/unit/actions/submissions.test.ts tests/unit/funding/deal-facts.test.ts tests/e2e/submissions.spec.ts tests/e2e/users.ts`, then `git commit -m "feat(funding): matching panel, per-lender packages by channel, logged downloads, mark submitted"`.

---

### Task 25: Decisions, stips, offers and closing; `lender_hub` live; F2 gate

**Files:**
- Create: `supabase/migrations/<stamp>_offer_choice.sql`, `src/lib/funding/offers.ts`, `src/lib/actions/offers.ts`, `src/components/funding/{offer-form,offer-comparison,stips-list}.tsx`, `src/app/(public)/d/[token]/offers/route.ts`, `tests/unit/funding/offers.test.ts`
- Modify: `supabase/tests/submissions.test.sql`, `src/lib/vault/link.ts` (`linkView.offers`), `src/components/funding/link-page.tsx`, `src/lib/funding/templates.ts` (`LINK_COPY` figure labels), `src/lib/proposals/modules.ts`, `tests/unit/proposals/modules.test.ts`, the deal page, `tests/e2e/submissions.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Task 23 tables and functions, `linkView` and `resolveDocumentLink` (Task 12), `queueClientMessage` (Task 3), `VaultUpload` (Task 8).
- Produces (`offers.ts`, pure):
  - `type OfferFigures` (the `offers` figures); `computedTotalCost(o: OfferFigures): { value: number; label: "computed" } | null` = `total_repayment_cents - net_disbursed_cents` when both are stated.
  - `comparisonRows(offers: OfferFigures[]): { label: string; values: (string | null)[]; computed: boolean }[]`: the lender's figures unchanged (null → "not stated"), plus "Total cost (computed)".
  - `type OfferView = { id: number; lender: string; hasDisclosure: boolean; figures: { label: string; value: string }[]; choice: "accepted" | "declined" | null }`.
- Produces (SQL, service role, `security definer` (FC1: it reads `private.vault_secrets`), `<stamp>_offer_choice.sql`): `link_disclosure_open(p_client_id bigint, p_token_hash bytea, p_offer_id bigint) returns jsonb` (a published offer of this link's deal only; logs `download` with a null user, then returns the disclosure's `storage_path`, `wrapped_key`, `kek_version`); `link_offer_choice(p_client_id bigint, p_token_hash bytea, p_offer_id bigint, p_choice text, p_user_agent text) returns void` (a published offer of this link's deal, once; sets `client_choice`, `chosen_at`, `chosen_user_agent`).
- Produces (route): `POST /d/[token]/offers` with `{ offerId, action: "disclosure" }` → `{ url, key }` (the browser unseals and shows the disclosure before the figures) or `{ offerId, action: "choose", choice: "accepted" | "declined" }` → `{ ok: true }`.
- Produces (actions and UI): `setSubmissionStatus`, `saveStip`, `askClientForStip(input: { stip_id: number }): Promise<ActionResult<{ link: string | null }>>` (the stip title passes `claimProblems` first, since the client reads it (FC32); adds a `stip` request to the newest open link and sets `asked_of_client`; when none is open it creates one the way `createDocumentLink` does and returns its path once in `link`, else `link` is null (FC44: the token exists only in that response); then `queueClientMessage(…, "stip_requested", …)`), `saveOffer`, `publishOffer(input: { offer_id: number; disclosure_document_id: number | null; no_disclosure_reason: "bank_financer" | "over_threshold" | "small_provider" | "no_state_rule" | null })` (`CR023` → its message; then `queueClientMessage(…, "offer_ready", …)`). Clocks shown per submission: submit → decision and offer → funded, in days. On the link, "Your offers" shows each published offer with the disclosure first, then the lender's figures; "I choose this offer" and "Not for me" record the choice with time and user agent ("Acceptance itself happens with the lender" is shown). Every one of these fixed strings, and each figure label `comparisonRows` gives the link, comes from `LINK_COPY`, which Task 3's test claims-checks (FC32).
- Closing: the deal's Closing stage shows "Expected funding date" and the checklist from Task 4; nothing else is built for it.
- `MODULES.lender_hub` becomes `{ status: "live", delivered_on: "trifecta", evidence: "src/lib/funding/match.ts" }`; the modules test "only crm is live at the start" becomes `["crm", "lender_hub"]`.

- [ ] **Step 1: Write the failing tests.**

```ts
test("total cost is computed from the lender's figures and labelled computed", () =>
  expect(computedTotalCost({ total_repayment_cents: 6_000_000, net_disbursed_cents: 4_850_000 } as OfferFigures)).toEqual({ value: 1_150_000, label: "computed" }));
test("the comparison keeps the lender's text unchanged and says not stated for a missing figure", ...)
```

```sql
-- supabase/tests/submissions.test.sql (added)
select throws_ok($$select link_offer_choice(a, link, unpublished_offer, 'accepted', 'ua') from fx$$, '22023', null, 'an unpublished offer cannot be chosen');
select lives_ok($$select link_offer_choice(a, link, offer, 'accepted', 'ua') from fx$$, 'the client chooses a published offer');
select throws_ok($$select link_offer_choice(a, link, offer, 'declined', 'ua') from fx$$, '22023', null, 'a choice is recorded once');
select is((select action from vault_access_log order by id desc limit 1), 'download', 'opening the disclosure through the link is logged'); -- after link_disclosure_open
```

```ts
// tests/e2e/submissions.spec.ts
test("a stip asked of the client appears on their link and its upload marks it received", ...)
test("asking for a stip with no open link shows the new link once", ...)
test("an offer without its disclosure cannot reach the client; with it, the client sees the disclosure first and chooses", ...)
test("a decline needs a reason code and lists the next lenders that fit", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/funding/offers.test.ts tests/unit/proposals/modules.test.ts`, `npx supabase db reset && npm run test:db`, `npx playwright test tests/e2e/submissions.spec.ts tests/e2e/document-link.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: F2 gate:** `npm run gen:types && npm run typecheck && npm run lint && npm test && npm run test:int && npm run test:db && npm run test:e2e`. Expected: all PASS; record the counts.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_offer_choice.sql supabase/tests/submissions.test.sql src/lib/funding/offers.ts src/lib/actions/offers.ts src/components/funding/offer-form.tsx src/components/funding/offer-comparison.tsx src/components/funding/stips-list.tsx "src/app/(public)/d/[token]/offers/route.ts" src/lib/vault/link.ts src/components/funding/link-page.tsx src/lib/funding/templates.ts src/lib/proposals/modules.ts "src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx" src/lib/database.types.ts tests/unit/funding/offers.test.ts tests/unit/proposals/modules.test.ts tests/e2e/submissions.spec.ts`, then `git commit -m "feat(funding): decisions, stips to the client link, offers with disclosure first and computed total cost; lender hub live"`.

---

## Phase F3

### Task 26: Fees, commissions and `deal_mark_funded`

**Files:**
- Create: `src/lib/funding/money.ts`, `supabase/migrations/<stamp>_funding_money.sql`, `supabase/tests/funding_money.test.sql`, `tests/unit/funding/money.test.ts`, `tests/integration/funding-money.test.ts`
- Modify: `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/actions/common.ts` (`CR024`, `CR025`), `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `private.add_business_days` (Task 16), `lender_agreements`, `lender_commission_rules` (Task 18), `submissions` (Task 23), `vault_documents` (Task 7), `private.money_client_ids()` (Task 1), `private.audit`.
- Produces (`money.ts`, pure):
  - `feeCents(baseCents: number, rateBp: number): number` = `Math.floor((baseCents * rateBp + 5000) / 10000)` (half up to the cent; the SQL generated column uses the same expression).
  - `type NoFeeReason = "never_submitted" | "sba" | "card_product" | "lender_bars_fee"`; `noFeeReason(d: { submitted: boolean; sba: boolean; card: boolean; lenderBarsFee: boolean | null }): NoFeeReason | null` (that order); `NO_FEE_TEXT: Record<NoFeeReason, string>`: "No fee line: the deal was never submitted to a lender.", "No fee line: SBA deals carry no automatic fee.", "No fee line: card products carry no automatic fee until the fee basis is set.", "No fee line: the lender's agreement bars an extra client fee.".
  - `commissionVariance(expected: number | null, received: number | null): number | null`; `payoutState(c: { expected_cents: number | null; due_on: string | null; late_on: string | null; received_on: string | null }, today: string): "not_stated" | "not_due" | "due" | "late" | "received"`.
- Produces (SQL; select, insert and update for `private.money_client_ids()`; no delete):
  - `deal_fees`: `id`, `client_id`, `opportunity_id`, `base_cents bigint not null check (base_cents > 0)` (net disbursed and accepted), `rate_bp int not null default 1000 check (rate_bp between 0 and 5000)`, `amount_cents bigint generated always as ((base_cents * rate_bp + 5000) / 10000) stored`, `status text check in ('to_invoice', 'invoiced', 'paid', 'void')`, `invoice_ref text`, `invoiced_on`, `paid_on`, `paid_cents`, `created_by`, timestamps; unique `(client_id, opportunity_id)`.
  - `commissions`: `id`, `client_id`, `opportunity_id`, `lender_id`, `rule_id`, `rate_bp int`, `basis text`, `expected_cents bigint` (null = not stated), `due_on`, `late_on` (`add_business_days(due_on, 5)`, `PAYOUT_LATE_BUSINESS_DAYS`), `late_task_id`, `received_cents`, `received_on`, `clawback_ends_on`, `clawback_task_id`, `clawed_back_cents`, `clawed_back_on`, `clawback_reason`, `returned_cents`, `returned_on`, timestamps; unique `(client_id, opportunity_id)`.
  - Audit trigger on both (definer trigger function `private.audit_money()`, FC1: `private.audit` has no grant): an update of `rate_bp`, `base_cents`, `status`, `expected_cents`, `received_cents`, `clawed_back_cents` or `returned_cents` writes `private.audit(..., 'money.deal_fees.update' | 'money.commissions.update', <table>, id::text, {changed keys before}, {after}, auth.uid())`. `AUDIT_LABELS` and the labels test's `CODES` gain `"money.deal_fees.update": "Changed a fee"` and `"money.commissions.update": "Changed a commission"` (FC11). (Whether `lender_commission_rules` and `credit_repair_charges` get this trigger too is ruling FR4.)
  - Won-stage guard (`CR024`): a `before insert or update of status, stage_id` trigger on `opportunities` (definer trigger function) refuses a row that is or becomes `status = 'won'` in `business_funding` or `personal_funding` unless `current_setting('trifecta.marking_funded', true) = 'on'`, which only `deal_mark_funded` sets (`set_config(..., true)`; PostgREST does not expose `set_config`). Insert is covered too (FC45): a deal inserted straight at Funded would otherwise skip the fee line, the commission and the renewal task.
  - `public.deal_mark_funded(p_opportunity_id bigint, p_lender_id bigint, p_funded_on date, p_funded_cents bigint, p_net_disbursed_cents bigint) returns jsonb` (definer): `require_client_access`; locks the deal row (`for update`); an already won deal returns its existing summary and changes nothing; needs a `stored` vault document of class `funding_confirmation` on the deal (`CR025`); writes `funded_on`, `funded_amount`, `net_disbursed` into `custom`, moves to `funded` (stage change activity as `move_opportunity` writes); then:
    - fee: `noFeeReason` in SQL (never submitted = no `submissions` row for the deal; SBA; card product; the lender's active agreement has `extra_client_fee_allowed = false`); else insert `deal_fees` (`to_invoice`, base = net disbursed, rate `1000`) `on conflict do nothing`;
    - commission: the agreement's rule for the product (`rate_bp × basis`, rounded like the fee) and `due_on = p_funded_on + payout_days`, or `expected_cents` null ("not stated") when the agreement or rule does not state it; `late_on` and a task `Check the commission from <lender> arrived` due `late_on`; when `clawback_days` is stated, `clawback_ends_on` and a task `Clawback window ends for <deal>` due then; `on conflict do nothing`;
    - renewal: `renewal_check_on = p_funded_on + renewal_check_days` and a task `Check renewal for <deal>` on that date; when not stated, a task `Set the renewal check date for <deal>` due today;
    - returns `{ "fee": "created" | <NoFeeReason>, "commission": "created" | "not_stated" }`.
  - Receiving and clawback through definers `commission_record(p_commission_id bigint, p_received_cents bigint, p_received_on date)` (closes the late task), `commission_clawback(p_commission_id bigint, p_cents bigint, p_on date, p_reason text)`, `commission_returned(p_commission_id bigint, p_cents bigint, p_on date)`, `fee_update(p_fee_id bigint, p_rate_bp int, p_status text, p_invoice_ref text, p_invoiced_on date, p_paid_on date, p_paid_cents bigint)`, each requiring the money rule.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/funding/money.test.ts
test("FB's $50,000 deal gives a $5,000.00 fee at 10%", () => expect(feeCents(5_000_000, 1000)).toBe(500_000));
test("$123,456.78 at 9.99% is $12,333.33", () => expect(feeCents(12_345_678, 999)).toBe(1_233_333));
test("$10.05 at 10% rounds half up to $1.01", () => expect(feeCents(1005, 1000)).toBe(101));
test("no fee line on SBA, card products, a lender that bars it, or a deal never submitted", ...) // each reason and its text
test("a payout is late after its late date, received ends it, not stated stays not stated", ...)
// tests/integration/funding-money.test.ts
test("concurrent Mark funded calls create one fee line", async () => { /* 5 parallel rpc calls as the owner session; deal_fees count 1, commissions count 1 */ });
```

```sql
select throws_ok($$update opportunities set status = 'won', stage_id = (select funded from fx) where id = (select deal from fx)$$, 'CR024', null, 'a funding deal cannot be won by a plain move');
select throws_ok($$insert into opportunities (client_id, pipeline_id, stage_id, name, status) select a, bf_pipeline, funded, 'x', 'won' from fx$$, 'CR024', null, 'a funding deal cannot be inserted already won');
select throws_ok($$select deal_mark_funded((select deal from fx), (select l1 from fx), '2026-10-09', 5000000, 4850000)$$, 'CR025', null, 'Mark funded needs the funding confirmation in the vault');
-- superuser adds the confirmation document
select is((deal_mark_funded((select deal from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000) ->> 'fee'), 'created', 'Mark funded creates the fee line');
select is((select amount_cents from deal_fees), 500000::bigint, 'the fee is 10% of the disbursed amount, in cents');
select is((deal_mark_funded((select deal from fx), (select l1 from fx), '2026-10-09', 5000000, 5000000) ->> 'fee'), 'created', 'a second call returns the same summary');
select is((select count(*) from deal_fees) + (select count(*) from commissions), 2::bigint, 'deal_mark_funded twice creates one fee line and one commission');
select is((deal_mark_funded((select sba_deal from fx), ...) ->> 'fee'), 'sba', 'an SBA deal gets no fee line');
select is((deal_mark_funded((select unsubmitted from fx), ...) ->> 'fee'), 'never_submitted', 'a deal never submitted gets no fee line');
select is((deal_mark_funded((select greenbox_deal from fx), ...) ->> 'fee'), 'lender_bars_fee', 'a lender that bars fees gets no fee line');
select is((select late_on from commissions where opportunity_id = (select deal from fx)), '2026-11-17'::date, 'funded 2026-10-09, payout_days 31: due 2026-11-09, late after 5 business days skipping Veterans Day');
select is((select expected_cents from commissions where opportunity_id = (select no_rule_deal from fx)), null, 'an unstated commission stays not stated');
-- S (no money grant)
select is((select count(*) from deal_fees) + (select count(*) from commissions), 0::bigint, 'staff without the money grant reads no fee or commission');
-- D: fee_update rate → audit row
select is((select action from audit_log order by id desc limit 1), 'money.deal_fees.update', 'a rate change is audited');
```

- [ ] **Step 2: Run** `npm test -- tests/unit/funding/money.test.ts tests/unit/audit/labels.test.ts`, `npx supabase db reset && npm run test:db`, `npm run test:int -- tests/integration/funding-money.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces, the guard lines (`deal_fees`, `commissions` verbs `INSERT,SELECT,UPDATE`, the `client_billing` grant string; both join the hidden-table list), the two codes and the two labels.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/funding/money.ts supabase/migrations/*_funding_money.sql supabase/tests/funding_money.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql src/lib/actions/common.ts src/lib/audit/labels.ts src/lib/database.types.ts tests/unit/funding/money.test.ts tests/unit/audit/labels.test.ts tests/integration/funding-money.test.ts`, then `git commit -m "feat(money): fee lines and commissions created once by deal_mark_funded, in cents, audited, money-ruled"`.

---

### Task 27: Money on the deal and Mark funded

**Files:**
- Create: `src/lib/actions/money.ts`, `src/components/funding/{mark-funded-form,money-section}.tsx`, `tests/unit/actions/money.test.ts`, `tests/e2e/funding-money.spec.ts`
- Modify: the deal page, `src/components/move-stage-form.tsx` (on funding pipelines the `funded` stage is not offered; the Mark funded form is), `tests/e2e/users.ts`

**Interfaces:**
- Consumes: Task 26 functions, `getClientPowers`, `NO_FEE_TEXT`, `payoutState`, `commissionVariance`.
- Produces:
  - `markFunded(input: { opportunity_id: number; lender_id: number; funded_on: string; funded: string; net_disbursed: string }): Promise<ActionResult<{ fee: string; commission: string }>>` (dollars in, cents out; `CR024`/`CR025` messages).
  - `updateFee`, `recordCommission`, `recordClawback`, `recordReturned` (each `ActionResult<{ id: number }>`).
  - `MarkFundedForm` (lender = the accepted submission's lender, preselected), shown at Closing; `MoneySection` only when `getClientPowers().money`: the fee line (rate editable in percent, base, amount, status, invoice reference, paid), or the deal's no-fee reason in words; the commission (expected or "not stated", due, received, variance, late in words, clawback window end, clawback events, returned after repayment). Until the engine's payment phase, the invoice is made in the current tool and its reference typed here.

- [ ] **Step 1: Write the failing tests.**

```ts
test("Mark funded sends cents and shows the funding-confirmation message on CR025", ...)
test("a rate typed as 9.99 becomes 999 basis points", ...)
// tests/e2e/funding-money.spec.ts (owner, staff without money grant, staff G with it)
test("Mark funded at Closing creates the To invoice fee of $5,000.00 on a $50,000 deal", ...)
test("an SBA deal shows its no-fee reason instead of a fee line", ...)
test("staff without the money grant sees no Money section", ...)
test("recording a payout closes the late-payout task", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/actions/money.test.ts` and `npx playwright test tests/e2e/funding-money.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same plus `npx playwright test tests/e2e/pipelines-tasks.spec.ts tests/e2e/crm-flow.spec.ts`, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/actions/money.ts src/components/funding/mark-funded-form.tsx src/components/funding/money-section.tsx src/components/move-stage-form.tsx "src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx" tests/unit/actions/money.test.ts tests/e2e/funding-money.spec.ts tests/e2e/users.ts`, then `git commit -m "feat(money): Mark funded at closing, fee and commission section for money holders only"`.

---

### Task 28: Funding HQ facts, stuck files, scorecards and upkeep

**Files:**
- Create: `supabase/migrations/<stamp>_funding_hq.sql`, `supabase/tests/funding_hq.test.sql`, `src/lib/funding/hq.ts`, `tests/unit/funding/hq.test.ts`

**Interfaces:**
- Consumes: `submissions`, `submission_stips`, `offers` (Task 23), `document_links`, `document_requests` (Task 11), `deal_fees`, `commissions` (Task 26), `lenders`, `lender_agreements`, `broker_profiles` (Task 18), the thresholds (Task 3).
- Produces (SQL, `security invoker`, RLS applies):
  - `public.funding_files() returns table (client_id bigint, opportunity_id bigint, name text, pipeline_key text, stage_name text, stage_kind text, created_on date, closed_on date, entered_stage_at timestamptz, today date, follow_up_due_at timestamptz, decided boolean, link_created_at timestamptz, docs_requested int, docs_received int, docs_complete_at timestamptz, overdue_stips int, offer_expires_on date, offer_chosen boolean, funded_cents bigint)`: one row per deal in `business_funding` or `personal_funding`; `entered_stage_at` = the newest `stage_change` activity, else `created_at`; no money column beyond the deal's own funded amount.
  - `public.funding_lender_stats(p_client_id bigint, p_from date, p_to date) returns table (lender_id bigint, name text, submitted int, approved int, offers int, funded int, median_days_to_decision numeric, median_days_to_funding numeric, stips_per_deal numeric, decline_codes jsonb, last_contact_on date, next_review_on date, volume_minimum_cents bigint, funded_30d_cents bigint)`.
  - `public.funding_money_stats(p_client_id bigint, p_from date, p_to date) returns table (fees_invoiced_cents bigint, fees_collected_cents bigint, fees_outstanding_cents bigint, commissions_expected_cents bigint, commissions_received_cents bigint, commissions_late int, clawbacks int)`: outstanding = `to_invoice` plus unpaid `invoiced` fees; reads the money tables, so RLS returns zeros for staff without the grant; the page also hides these tiles for them.
- Produces (`hq.ts`, pure):
  - `type StuckReason = "stage" | "no_decision" | "documents" | "stip" | "offer_expiring"`; `stuckReasons(f: FundingFile, now: Date): { reason: StuckReason; text: string }[]`: more than `STUCK_STAGE_DAYS` in one open stage ("7 days in Docs Needed"); `now > follow_up_due_at` with no decision ("No lender decision since <date>"); documents incomplete `DOCS_COMPLETE_DAYS` after the link; an overdue stip; an offer expiring within `OFFER_EXPIRING_DAYS` with no choice.
  - `fundingTiles(files: FundingFile[], today: string): { fundedMonthCents: number; fundedYearCents: number; completeDocs7d: { complete: number; total: number }; medianDaysToFund: number | null }` (FB §7: deals whose requested documents were all received within 7 days of the link, over deals with a link this month).
  - `scorecardRows(stats: LenderStat[]): { name: string; approvalRate: string; offerRate: string; fundedRate: string; … }[]`: components only, no combined score; a rate with 0 submissions shows "no submissions".
  - `upkeepAlerts(stats: LenderStat[], profile: { insurance_expires_on: string | null }, today: string): { lender: string | null; text: string }[]`: last contact over `UPKEEP_CONTACT_DAYS`; review date or insurance expiry within `UPKEEP_DUE_DAYS`; trailing 30-day funded volume below an agreement's volume minimum.

- [ ] **Step 1: Write the failing tests.**

```ts
test("a deal 8 days in Docs Needed is stuck, 7 is not", ...)
test("no lender decision after the follow-up date is stuck", ...)
test("an offer expiring in 2 days without a choice is stuck", ...)
test("complete documents within 7 days counts a link completed on day 7, not day 8", ...)
test("approval rate is approved over submitted, and a lender with no submissions says so", ...)
test("a lender not contacted in 31 days and insurance expiring in 30 days raise upkeep alerts", ...)
test("an offboarded lender still appears in money stats while a commission is open", ...)
```

```sql
select is((select count(*) from funding_files()), 2::bigint, 'one row per funding deal of the reachable clients');
select is((select fees_collected_cents from funding_money_stats((select a from fx), '2026-10-01', '2026-10-31')), 0::bigint, 'staff without the money grant get zeros'); -- as S
select ok((select not prosecdef from pg_proc where proname = 'funding_files'), 'security invoker');
```

- [ ] **Step 2: Run** `npm test -- tests/unit/funding/hq.test.ts` and `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_funding_hq.sql supabase/tests/funding_hq.test.sql src/lib/funding/hq.ts tests/unit/funding/hq.test.ts src/lib/database.types.ts`, then `git commit -m "feat(funding): Funding HQ facts, stuck reasons, lender scorecard components and upkeep alerts"`.

---

### Task 29: Funding HQ page, the Agency HQ flag, Dave's path; F3 gate

**Files:**
- Create: `src/app/(app)/clients/[clientId]/funding/page.tsx`, `src/components/funding/hq-panels.tsx`, `tests/e2e/funding-hq.spec.ts`
- Modify: `src/lib/hq/flags.ts`, `src/lib/hq/summary.ts` (FC46), `src/lib/hq/load.ts`, `src/components/hq-panels.tsx` (`FLAG_ICONS`), `src/components/app-sidebar.tsx` (funding clients: "Funding HQ" first), `tests/unit/hq/flags.test.ts`, `tests/unit/hq/summary.test.ts`, `tests/e2e/users.ts`

**Interfaces:**
- Consumes: Task 28, `getClientPowers`, `vault_open_bursts` (Task 7).
- Produces:
  - Route `/clients/<id>/funding` (title "Funding HQ"), 404 for a client not on the `funding` pack. Sections: "Numbers" (tiles, each a whole link to its list: funded volume this month and year to date; fees invoiced, collected and outstanding; commissions expected, received and late; complete documents within 7 days; median days from application to funded; the money tiles only with the money power), "Stuck files" (reason in words, links to deals), "Lenders" (the scorecard table inside a scrolling card), "Upkeep" (alerts), "Vault alerts" (owners and admins: bursts over 20 opens an hour).
  - `FlagKey` gains `"funding_stuck"`, label "Funding files stuck", icon `FileClock` (`FLAG_ICONS` in `hq-panels.tsx`); `FlagInput` gains `funding_stuck: number`; `clientFlags` adds it when `> 0` (after `sync_failed`). The flags are computed in `summarizeHq` from the `agency_hq_summary` rows that `toHqRows` builds (`src/lib/hq/summary.ts:24,49`), so `toHqRows` sets `funding_stuck: 0` and `loadHq` calls `rpc("funding_files")`, counts the files with `stuckReasons(...).length > 0` per client and sets each client's `funding_stuck` on the rows before `summarizeHq` (FC46). `tests/unit/hq/summary.test.ts`' row fixture gains `funding_stuck: 0`. Staff see the flag, never money.
  - For a `funding` client (`SidebarClient.packKey`, Task 21) the Workspace group starts with "Funding HQ".

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/hq/flags.test.ts
test("funding files stuck fires when any file is stuck, after sync failed in the fixed order", ...)
// tests/e2e/funding-hq.spec.ts (owner Dave-like owner, staff with no money grant; a funding client from the New client form)
test("Dave's path: application, link upload and authorizations, matching, package, submission, offer with its disclosure, funded, and the HQ tiles", async ({ page, browser }) => {
  // staff creates the deal (New Application) → requests documents and the five authorizations → client (second browser context, no login) uploads and accepts
  // → deal to Matching: Example Capital fits → package (portal) → Mark submitted → status Offer → offer with disclosure published → client chooses it on the link
  // → Closing: upload the funding confirmation → Mark funded $50,000 → Funding HQ: "Funded this month $50,000", "Fees outstanding $5,000"
});
test("staff without the money grant sees no money tiles, and the Agency HQ shows Funding files stuck", ...)
test("Funding HQ at 375 px has no sideways scroll and scores no axe violation", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/hq` and `npx playwright test tests/e2e/funding-hq.spec.ts tests/e2e/hq.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: F3 gate:** `npm run typecheck && npm run lint && npm test && npm run test:int && npm run test:db && npm run test:e2e`. Expected: all PASS; record the counts.
- [ ] **Step 5: Commit** `git add "src/app/(app)/clients/[clientId]/funding/page.tsx" src/components/funding/hq-panels.tsx src/lib/hq/flags.ts src/lib/hq/summary.ts src/lib/hq/load.ts src/components/hq-panels.tsx src/components/app-sidebar.tsx tests/unit/hq/flags.test.ts tests/unit/hq/summary.test.ts tests/e2e/funding-hq.spec.ts tests/e2e/users.ts`, then `git commit -m "feat(funding): Funding HQ with tiles, stuck files, lender scorecards and upkeep; Agency HQ flag"`.

---

## Phase F4

### Task 30: Credit repair tables and rules

**Files:**
- Create: `supabase/migrations/<stamp>_credit_repair.sql`, `supabase/tests/credit_repair.test.sql`
- Modify: `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/actions/common.ts` (`CR026`–`CR030`), `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `private.croa_deadline`, `private.add_business_days` (Task 16), `registrations` (Task 17), vault documents.
- Produces (SQL; accessible clients read and write unless noted):
  - `croa_agreements`: `id`, `client_id`, `contact_id`, `opportunity_id`, `disclosure_delivered_at`, `disclosure_document_id`, `contract_version text`, `signed_at`, `contract_document_id`, `cancellation_deadline timestamptz` (set by trigger: `croa_deadline(signed_at, clients.timezone)`; a check keeps it at least 3 days after `signed_at`), `cancelled_at`, `copies_delivered_at`, `state char(2) not null`, `sold_by_phone boolean not null default false`, `service_estimate text`, `estimate_ends_on date`, `ohio_completion_bp int`, `monthly_billing boolean not null default false`, `activated_at`, timestamps. Triggers: `signed_at` without an earlier `disclosure_delivered_at` → `CR027`; `activated_at` set when the state is `GA` or no `active` `credit_services` or `credit_services_bond` registration is on file for the state → `CR029`; `check (monthly_billing = false)` with the comment "monthly billing stays off until counsel answers Appendix A item 2; lifting it is a new migration" (the careful default, §10.2; ruling FR5).
  - `credit_repair_charges` (select, insert, update for `private.money_client_ids()`; ruling FR3 decides whether the whole row or only the amount follows the money rule): `id`, `client_id`, `agreement_id`, `kind text check in ('round_letters_mailed', 'item_deleted', 'item_updated')` (no setup, consultation, first-work or deposit kind), `description`, `amount_cents bigint check (amount_cents > 0)`, `round_id`, `dispute_item_id`, `status text check in ('planned', 'payable', 'invoiced', 'paid', 'void')`, `invoice_ref`, `tsr_report_document_id`, `tsr_report_dated_on date`, `results_on date`, timestamps. Trigger (`CR026`) on status → `payable`, `invoiced` or `paid`: the linked event is recorded (`round_letters_mailed`: every item of the round has `mailed_on`; `item_deleted`/`item_updated`: the item's `outcome` is `deleted`/`updated`), `now() > cancellation_deadline`, and for `sold_by_phone` also `current_date > estimate_ends_on` and `tsr_report_dated_on >= results_on + interval '6 months'` with a report document.
  - `credit_reports`: `id`, `client_id`, `contact_id`, `source text check in ('smartcredit_file', 'other_file', 'typed')`, `report_date date`, `scores jsonb` (`{ "equifax": 612, … }`), `vault_document_id`, `authorization_id`, `imported_by`, timestamps.
  - `credit_items`: `id`, `client_id`, `contact_id`, `bureau text check in ('equifax', 'experian', 'transunion')`, `furnisher text`, `account_last4 text check (account_last4 ~ '^\d{4}$')`, `type text` (`collection`, `charge_off`, `late`, `inquiry`, `public_record`, `bankruptcy`, `other`), `balance_cents`, `status text`, `first_delinquency_on`, `opened_on`, `deleted_on`, `last_report_id`, timestamps; unique `(client_id, contact_id, bureau, furnisher, account_last4)`.
  - `dispute_rounds`: `id`, `client_id`, `agreement_id`, `contact_id`, `number int`, `started_on`, timestamps; unique `(agreement_id, number)`.
  - `dispute_items`: `id`, `client_id`, `round_id`, `credit_item_id`, `recipient text check in ('equifax', 'experian', 'transunion', 'furnisher')`, `letter_template text`, `letter_version int`, `letter_document_id`, `reason text`, `mailed_on`, `tracking_number`, `delivered_on`, `new_info_sent boolean not null default false`, `new_info_document_id`, `due_on date generated always as (delivered_on + case when new_info_sent then 45 else 30 end) stored`, `response_on`, `outcome text check in ('deleted', 'updated', 'verified', 'no_response', 'frivolous', 'reinserted')`, `delivery_task_id`, `due_task_id`, timestamps.
  - Triggers: a round or item insert while `now() <= cancellation_deadline` (or with no signed agreement) → `CR028`; an item for a credit item whose earlier item has no `response_on` and (`delivered_on` null or `due_on >= current_date`) → `CR030` unless `new_info_document_id` is set; `mailed_on` set → task `Record the delivery date for the <recipient> letter` due `mailed_on + 7` (`DELIVERY_UNKNOWN_TASK_DAYS`); `delivered_on` set → that task done and a task `Response due from <recipient>` due `due_on`; `outcome = 'deleted'` sets `credit_items.deleted_on`.

- [ ] **Step 1: Write the failing pgTAP test:**

```sql
select throws_ok($$update croa_agreements set signed_at = now() where id = (select agr0 from fx)$$, 'CR027', null, 'no contract before the disclosure is delivered');
select is((select cancellation_deadline from croa_agreements where id = (select agr from fx)), '2026-12-02T06:00:00Z'::timestamptz, 'the deadline is set from the calendar'); -- signed 2026-11-25 Chicago
select throws_ok($$update croa_agreements set activated_at = now() where id = (select ga from fx)$$, 'CR029', null, 'Georgia is not offered');
select throws_ok($$update croa_agreements set activated_at = now() where id = (select tx_unregistered from fx)$$, 'CR029', null, 'activation needs a registration for the state');
select throws_ok($$insert into dispute_rounds (client_id, agreement_id, contact_id, number, started_on) select a, agr_in_window, ca, 1, current_date from fx$$, 'CR028', null, 'no dispute work inside the cancellation window');
select throws_ok($$insert into credit_repair_charges (client_id, agreement_id, kind, amount_cents, status) select a, agr, 'setup', 9900, 'planned' from fx$$, '23514', null, 'there is no setup, consultation, first-work or deposit charge kind');
select throws_ok($$update credit_repair_charges set status = 'payable' where id = (select ch from fx)$$, 'CR026', null, 'a charge cannot become payable before its event is recorded');
-- superuser: mailed_on on every item of round 1; agreement still in window (second fixture)
select throws_ok($$update credit_repair_charges set status = 'payable' where id = (select ch_window from fx)$$, 'CR026', null, 'a charge cannot become payable before the cancellation deadline');
select throws_ok($$update credit_repair_charges set status = 'payable' where id = (select ch_phone from fx)$$, 'CR026', null, 'a phone-sold client''s charge needs the time frame ended and a report dated 6 months after the results');
select lives_ok($$update credit_repair_charges set status = 'payable' where id = (select ch from fx)$$, 'after the work and the window, the charge is payable');
select is((select due_on from dispute_items where id = (select di from fx)), '2026-10-31'::date, 'delivered 2026-10-01: due in 30 days');
select is((select due_on from dispute_items where id = (select di_new from fx)), '2026-11-15'::date, 'with new information: due in 45 days');
select throws_ok($$insert into dispute_items (client_id, round_id, credit_item_id, recipient) select a, r2, item, 'equifax' from fx$$, 'CR030', null, 'a repeat dispute while the clock runs needs new information');
select is((select title from tasks where id = (select delivery_task_id from dispute_items where id = (select di_mailed from fx))), 'Record the delivery date for the equifax letter', 'mailing without a delivery date asks for it');
-- S (no money grant)
select is((select count(*) from credit_repair_charges), 0::bigint, 'charge amounts follow the money rule');
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Implement** the migration (every trigger function in the definer form, FC1), the guard lines (`credit_repair_charges` `INSERT,SELECT,UPDATE` with the `client_billing` grant string and joins the hidden-table list; the other five tables default) and the codes. The `rls.test.sql` and `access.test.sql` fixture rows must pass this task's triggers (FC47): per client, an agreement with `disclosure_delivered_at` 12 business days ago and `signed_at` 10 business days ago (so `cancellation_deadline` has passed), then a credit item, a round, a dispute item and a `planned` charge.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_credit_repair.sql supabase/tests/credit_repair.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql src/lib/actions/common.ts src/lib/database.types.ts`, then `git commit -m "feat(db): CROA agreements, charges only after the work and the window, dispute rounds with FCRA clocks"`.

---

### Task 31: Agreement and charges screens

**Files:**
- Create: `src/lib/actions/credit-repair.ts`, `src/components/funding/{croa-agreement-form,charges-list}.tsx`, `tests/unit/actions/credit-repair.test.ts`, `tests/e2e/credit-repair.spec.ts`
- Modify: the deal page (credit repair deals: "Agreement", "Charges"), `src/lib/funding/thresholds.ts` (`CREDIT_REPAIR_PROVIDERS`), `tests/e2e/users.ts`

**Interfaces:**
- Consumes: `croa_agreements`, `credit_repair_charges` (Task 30), `VaultUpload` (Task 8), `getClientPowers` (Task 1).
- Produces: `saveAgreement(input)` (disclosure delivered at, its signed copy from the vault, contract version, signed at, signed copy, copies delivered, state, sold by phone, service estimate and its end date, Ohio completion percentage when the state is OH), `cancelAgreement(input: { id: number; received_at: string })`, `activateAgreement(input: { id: number })` (`CR029` message), `saveCharge`, `setChargeStatus` (`CR026` message). The agreement card shows "Cancellation deadline: <local date and time>" and, before it, "No dispute work, imports for disputes or charges until then". Charges show their trigger event and "payable when <event> is recorded"; there is no "Monthly" option; the payment provider list for this client never offers Stripe (`src/lib/funding/thresholds.ts` exports `CREDIT_REPAIR_PROVIDERS = ["authorize_net", "nmi"] as const` with the basis comment "Stripe lists credit repair as prohibited (CR §2.5)", used by the engine's payment phase later; FC48: a `"use server"` file may export only async functions, so the list cannot live in `src/lib/actions/credit-repair.ts`). Signed PDFs from the current tool are uploaded to the vault (class `croa_document`) until e-sign ships.
- `seedCreditRepairClient(clientId: number): Promise<{ contactId: number; dealId: number }>` in `tests/e2e/users.ts` (a TX `credit_services` registration, a contact, a deal at Agreement Sent).

- [ ] **Step 1: Write the failing tests.**

```ts
test("activating in Georgia shows the registration message", ...)
test("CREDIT_REPAIR_PROVIDERS never includes stripe", () => expect(CREDIT_REPAIR_PROVIDERS).not.toContain("stripe"));
// tests/e2e/credit-repair.spec.ts
test("the agreement records the disclosure first and shows the cancellation deadline", ...)
test("a charge stays planned until its round is mailed and the window has passed", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/actions/credit-repair.test.ts` and `npx playwright test tests/e2e/credit-repair.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/actions/credit-repair.ts src/lib/funding/thresholds.ts src/components/funding/croa-agreement-form.tsx src/components/funding/charges-list.tsx "src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx" tests/unit/actions/credit-repair.test.ts tests/e2e/credit-repair.spec.ts tests/e2e/users.ts`, then `git commit -m "feat(credit-repair): agreement record with the cancellation deadline and charges tied to performed work"`.

---

### Task 32: Dispute rounds, clocks and letters

**Files:**
- Create: `src/lib/funding/clocks.ts`, `src/components/funding/{dispute-rounds,letter-editor}.tsx`, `src/app/(print)/layout.tsx`, `src/app/(print)/clients/[clientId]/letters/[disputeItemId]/page.tsx`, `tests/unit/funding/clocks.test.ts`
- Modify: `src/lib/funding/templates.ts` (letters), `tests/unit/funding/templates.test.ts`, `src/lib/actions/credit-repair.ts`, the deal page, `src/components/pipelines/*` card subtitle for credit repair deals, `tests/e2e/credit-repair.spec.ts`

**Interfaces:**
- Consumes: `dispute_rounds`, `dispute_items` (Task 30), `claimProblems` (Task 3), `seal`, `unseal` (Task 6), `VaultUpload`, `openVaultItem` and `StepUp` (Task 8), `AGES_OFF_NOTICE_DAYS` (Task 3).
- Produces (`clocks.ts`, pure, display only; stored dates come from SQL):
  - `disputeDueText(item: { delivered_on: string | null; due_on: string | null; response_on: string | null }): string`: "Due date unknown: record the delivery date" / "Response due Oct 30" / "Answered Oct 20".
  - `roundLabel(number: number, items: { due_on: string | null; response_on: string | null }[]): string` → "Round 2 · response due Oct 30" (the earliest open due date; "Round 2 · due date unknown" when none is known).
  - `agesOffOn(item: { type: string; first_delinquency_on: string | null }): string | null`: `bankruptcy` + 10 years; `collection` and `charge_off` + 180 days + 7 years; other adverse types + 7 years (FCRA 1681c, CR §1.4); `agesOffNotice(item, today)`: "ages off on <date>" within `AGES_OFF_NOTICE_DAYS`.
- Produces (`templates.ts`): `LETTER_TEMPLATES: Record<"bureau_dispute" | "furnisher_dispute", { version: 1; body: string }>` with merge fields `{consumer_name}`, `{consumer_address}`, `{recipient}`, `{furnisher}`, `{account_last4}`, `{reason}`, `{date}`; `DISPUTE_REASONS = ["Not mine", "Wrong balance", "Wrong status", "Wrong date", "Duplicate", "Paid or settled"]` plus staff text. The letter asks the recipient to investigate the item as inaccurate or incomplete and to send the result in writing; it promises nothing. `renderLetter(key, values): string`. No AI drafting.
- Produces (UI and actions): `saveRound`, `saveDisputeItem` (`CR028`/`CR030` messages), `recordMailing`, `recordDelivery`, `recordResponse`; `saveLetter(input: { dispute_item_id: number; text: string })` runs `claimProblems(text)` (any problem blocks saving) and returns the text for the browser to seal and upload to the vault as `text/plain` (UTF-8) class `dispute_letter` through `VaultUpload`/`beginVaultUpload` (Task 8 accepts `text/plain` for this class only), then links `letter_document_id` (FC49). The print page is a client page: it opens the letter with `openVaultItem({ kind: "document", reason: "review" })` (the `StepUp` dialog when MFA is stale; the open is logged like any other), unseals it in the browser and renders it as text (`white-space: pre-wrap`), never as HTML, with the PG §9 print stylesheet, no app shell, light theme. `src/app/(print)/layout.tsx` repeats the `(app)` layout's check (`getClaims`, redirect to `/login` without a session and to `/mfa` below aal2), since the `(print)` group sits outside `(app)` (FC50). Credit repair deal cards show `roundLabel`.

- [ ] **Step 1: Write the failing tests.**

```ts
test("due date unknown until delivery is recorded, then the response date", ...)
test("Round 2 · response due Oct 30", () => expect(roundLabel(2, [{ due_on: "2026-10-30", response_on: null }])).toBe("Round 2 · response due Oct 30"));
test("a collection first delinquent on 2019-03-10 ages off on 2026-09-06", () => expect(agesOffOn({ type: "collection", first_delinquency_on: "2019-03-10" })).toBe("2026-09-06"));
test("a bankruptcy ages off after 10 years", ...)
test("every letter template passes the claims check and promises nothing", ...)
// tests/e2e/credit-repair.spec.ts
test("a round with a mailed and a delivered item shows its due dates and adds the response task", ...)
test("a letter that promises a deletion cannot be saved", ...)
test("the saved letter prints without the app shell, after a step-up, as text", ...) // a letter containing "<b>x</b>" shows the tags as text
test("the print page sends a signed-out visitor to /login", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/funding/clocks.test.ts tests/unit/funding/templates.test.ts` and `npx playwright test tests/e2e/credit-repair.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/funding/clocks.ts src/lib/funding/templates.ts src/components/funding/dispute-rounds.tsx src/components/funding/letter-editor.tsx "src/app/(print)" src/lib/actions/credit-repair.ts src/components/pipelines "src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx" tests/unit/funding/clocks.test.ts tests/unit/funding/templates.test.ts tests/e2e/credit-repair.spec.ts`, then `git commit -m "feat(credit-repair): dispute rounds with due dates, fixed-template letters kept in the vault, printable"`.

---

### Task 33: Credit report file import

**Files:**
- Create: `supabase/migrations/<stamp>_credit_report_import.sql`, `supabase/tests/credit_report_import.test.sql`, `src/lib/actions/credit-reports.ts`, `src/components/funding/report-import-form.tsx`, `tests/unit/actions/credit-reports.test.ts`
- Modify: the contact page, `src/lib/actions/common.ts` (`CR031`), `tests/e2e/credit-repair.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `private.authorization_in_force` (Task 10), `croa_agreements`, `credit_reports`, `credit_items` (Task 30), `VaultUpload` (Task 8), link document requests (Task 13).
- Produces (SQL): `public.credit_report_import(p_client_id bigint, p_contact_id bigint, p_report jsonb, p_items jsonb, p_vault_document_id bigint) returns jsonb` (definer): `require_client_access`; needs an in-force `report_import` authorization for the contact (`CR031`); on a `credit-repair` client, needs a signed agreement past its deadline (`CR028`); inserts the `credit_reports` row and upserts `credit_items` on their natural key; an item that matches one with `deleted_on` set is a reinsertion: it clears `deleted_on` and adds the task `Reinserted item: <bureau> <furnisher> ••<last4>` (FCRA 1681i(a)(5)(B)); sets the contact's `last_import_on`; returns `{ "report_id", "created", "updated", "reinserted" }`. Items carry no full account number (last 4 only).
- Produces (UI): the import form on the contact: the report file (uploaded to the vault, class `credit_report`, from staff or a link request), report date, a score per bureau, and an items table typed from the file. No client SmartCredit login is asked for or stored.
- **Verify first:** if Renan has supplied a real SmartCredit export before this task starts, add `parseSmartCreditExport(bytes: Uint8Array): { report: …; items: … } | null` with that file's format as a fixture test, and prefill the form from it; otherwise the form is typed by hand from the file, and the task report says so.

- [ ] **Step 1: Write the failing tests.**

```sql
select throws_ok($$select credit_report_import(a, ca, '{"report_date":"2026-10-01","scores":{}}', '[]', doc) from fx$$, 'CR031', null, 'an import needs the client''s written instruction');
select is((credit_report_import(...) ->> 'reinserted')::int, 1, 'a deleted item seen again is a reinsertion with a task');
select is((credit_report_import(...) ->> 'created')::int, 2, 'new items are created and known ones updated');
```

```ts
test("the import form sends last 4 digits only and refuses a full account number", ...)
// tests/e2e/credit-repair.spec.ts
test("staff import a report file with typed items after the instruction is on file", ...)
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/actions/credit-reports.test.ts`, `npx playwright test tests/e2e/credit-repair.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_credit_report_import.sql supabase/tests/credit_report_import.test.sql src/lib/actions/credit-reports.ts src/components/funding/report-import-form.tsx "src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx" src/lib/actions/common.ts src/lib/database.types.ts tests/unit/actions/credit-reports.test.ts tests/e2e/credit-repair.spec.ts`, then `git commit -m "feat(credit-repair): report file import with written instruction, items by last four, reinsertion tasks"`.

---

### Task 34: Graduation to funding; F4 gate

**Files:**
- Create: `supabase/migrations/<stamp>_handoffs.sql`, `supabase/tests/handoffs.test.sql`, `src/lib/actions/handoffs.ts`, `src/components/funding/handoff-form.tsx`, `tests/unit/actions/handoffs.test.ts`
- Modify: `supabase/tests/{rls,schema,access}.test.sql`, the deal page (Funding-ready Review), `src/lib/vault/server.ts` (`copyVaultDocuments`), `tests/e2e/credit-repair.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `private.authorization_in_force` (Task 10), `readiness_inputs` (Task 15), `credit_reports` and `credit_items` (Task 30), the won-stage guard flag (Task 26), `vault_secrets` (Task 7).
- Produces (SQL; `handoff_to_funding`, the result trigger's function and `vault_document_copy` are `security definer`, FC1: they write another client's rows and `private.vault_secrets`; `handoffs` verbs `SELECT` with the `client_assignments` grant string):
  - `public.handoffs`: `id`, `client_id` (the credit repair client), `contact_id`, `target_client_id` (FK clients), `target_opportunity_id bigint`, `authorization_id`, `created_by`, timestamps; accessible clients select.
  - `public.handoff_to_funding(p_client_id bigint, p_contact_id bigint, p_target_client_id bigint, p_pipeline_key text, p_authorization_id bigint) returns bigint` (definer): access to both clients; the target uses the `funding` pack; `p_pipeline_key` in `business_funding`, `personal_funding`, `business_credit`; the authorization is an in-force `share_summary` for this contact whose `scope.target_client_id` is the target (`CR031`); creates a contact in the target (name, email, phone, source "Credit repair graduate", tag `credit_repair_graduate`), a deal at the pipeline's first stage, a copy of `readiness_inputs`, and a `system` activity on the deal with the latest scores, open and deleted item counts (no account numbers); writes the `handoffs` row. The credit repair agreement and deal stay open.
  - Trigger on `opportunities` status → `won` or `lost` for a deal named in `handoffs.target_opportunity_id`: a `system` activity on the source contact, `{"text": "Funding result: funded"}` or `"... not funded"`, with the target deal id and no amount (ruling FR6).
  - Service role `vault_document_copy(p_client_id bigint, p_document_id bigint, p_target_client_id bigint, p_new_path text) returns bigint`, used only when `scope.reports = true`: same wrapped key, new path, class `credit_report`.
- Produces (TS): `copyVaultDocuments(sourceClientId: number, documentIds: number[], targetClientId: number): Promise<number>` in `src/lib/vault/server.ts` (Storage `copy` to `<targetClientId>/<uuid>`, then `scopedDb(admin, sourceClientId).rpc("vault_document_copy", …)`; ruling 54 keeps the service role inside `src/lib/vault/**`); `handoffToFunding(input: { client_id: number; contact_id: number; target_client_id: number; pipeline_key: "business_funding" | "personal_funding" | "business_credit"; authorization_id: number }): Promise<ActionResult<{ opportunity_id: number }>>`: calls the function, then `copyVaultDocuments` for the contact's `credit_report` documents when the authorization's `scope.reports` is true. The form at Funding-ready Review shows the readiness card and "No funding outcome is promised."

- [ ] **Step 1: Write the failing tests.**

```sql
select throws_ok($$select handoff_to_funding(cs, ca, tf, 'personal_funding', other_auth) from fx$$, 'CR031', null, 'a hand-off needs the client''s authorization naming Trifecta Funding');
select isnt_empty($$select handoff_to_funding(cs, ca, tf, 'personal_funding', auth) from fx$$, 'a staff member with both clients hands off');
select is((select source from contacts where client_id = (select tf from fx) order by id desc limit 1), 'Credit repair graduate', 'the new deal''s contact carries the source');
select is((select count(*) from credit_reports where client_id = (select tf from fx)), 0::bigint, 'reports stay in Credit Solutions unless the authorization includes them');
-- superuser marks the target deal won through the guard flag
select is((select body ->> 'text' from activities where client_id = (select cs from fx) order by id desc limit 1), 'Funding result: funded', 'the result comes back to the credit repair contact without an amount');
select throws_ok($$select handoff_to_funding(...) $$, '42501', null, 'staff without access to the funding client cannot hand off');
```

```ts
// tests/e2e/credit-repair.spec.ts
test("credit repair from agreement through the window and a round with due dates to graduation", ...) // agreement seeded signed 5 business days ago
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/actions/handoffs.test.ts`, `npx playwright test tests/e2e/credit-repair.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces and the guard lines.
- [ ] **Step 4: F4 gate:** `npm run gen:types && npm run typecheck && npm run lint && npm test && npm run test:int && npm run test:db && npm run test:e2e`. Expected: all PASS; record the counts.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_handoffs.sql supabase/tests/handoffs.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql src/lib/actions/handoffs.ts src/components/funding/handoff-form.tsx src/lib/vault/server.ts "src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx" src/lib/database.types.ts tests/unit/actions/handoffs.test.ts tests/e2e/credit-repair.spec.ts`, then `git commit -m "feat(credit-repair): authorized graduation to Trifecta Funding with the result returned without amounts"`.

---

### Task 35: Demo clients and the final gate

**Files:**
- Modify: `scripts/demo-data.ts`, `scripts/seed-demo.ts`, `tests/unit/scripts/demo-data.test.ts`, `docs/demo.md`

**Interfaces:**
- Consumes: every table above; `generateDemo`, `seedClient`; `seal`, `wrapKey` (Task 6) and `VAULT_KEK_V1` from the environment (the script stops with "Set VAULT_KEK_V1 in .env.local to seed vault documents" when it is missing; Renan adds the line, For Renan 6).
- How the demo writes (FC51): through the demo owner's aal2 session (`owner.session` in `scripts/seed-demo.ts`), the way a member would, because the service role cannot pass `require_client_access` and no API role writes `authorizations` or `vault_secrets` directly: vault documents by `vault_document_begin` → the sealed bytes uploaded to the `vault` bucket with the service-role client at the returned path → `vault_document_complete`; authorization texts published by the owner, a demo link by `document_link_create`, then `link_authorize` (service role) for each authorization the demo needs (`report_import`, `share_summary`, the funding deal's five); the funded deal by `submission_package` and `submission_mark_sent` (a deal never submitted gets no fee line) and then `deal_mark_funded` after its `funding_confirmation` document is stored (so the fee and the commission come from the real function; no direct insert into `deal_fees`, `commissions` or an `opportunities` row at Funded, which CR024 refuses); the import by `credit_report_import`; the graduate by `handoff_to_funding`.
- Produces:
  - Two more `SPECS`: **"Trifecta Funding (Demo)"** (`funding` pack, `America/New_York`) and **"Trifecta Credit Solutions (Demo)"** (`credit-repair` pack, `America/Chicago`). `DemoClient` gains optional `funding` and `creditRepair` plans.
  - Funding demo: three fictional lenders "Example Capital (Demo)", "Sample Funding (Demo)" (bans double funding), "Placeholder Bank (Demo)" (paused), each with criteria sourced "Demo data, not a real lender" and agreements with some terms not stated; the program directory added; one deal per F2 stage of `business_funding`, one funded $50,000 deal with its $5,000 fee `to_invoice` and an expected commission, one stuck deal (8 days in Docs Needed), a personal funding deal with readiness inputs, a business credit deal with two verified tradelines; one open document link (token not printed); placeholder vault documents generated as one-page PDFs reading "Demo placeholder" and sealed with the local KEK.
  - Credit repair demo: a TX `credit_services` registration, one agreement past its window with round 1 mailed and delivered (due dates and tasks), a planned charge and a payable one, a typed report import with a deletion and a reinsertion, and one graduate handed to the funding demo client.
  - `docs/demo.md` gains a section for both clients: what each shows, and that every lender, person and figure is fictional.

- [ ] **Step 1: Write the failing tests** in `tests/unit/scripts/demo-data.test.ts`:

```ts
// "has the five demo clients" → seven, with the two new names, packs and time zones
test("funding demo: a $50,000 funded deal with a $5,000 fee, a stuck deal, a paused lender, every lender marked (Demo)", ...)
test("credit repair demo: the agreement's window has passed before any round, and the payable charge's round was mailed", ...)
test("no demo text names a tool or makes a claim the check refuses", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/scripts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces; run `npm run demo:reset` locally and open both clients.
- [ ] **Step 4: Final gate:** `npm run gen:types && npm run typecheck && npm run lint && npm test && npm run test:int && npm run test:db && npm run test:e2e`. Expected: all PASS; record the pass counts per suite and that `npm run demo:reset` finished.
- [ ] **Step 5: Commit** `git add scripts/demo-data.ts scripts/seed-demo.ts tests/unit/scripts/demo-data.test.ts docs/demo.md`, then `git commit -m "feat(demo): funding and credit repair demo clients with fictional lenders and sealed placeholder documents"`.

---

## For Renan

Outside setups only you can do. Claude never creates these accounts or enters their keys.

1. **ConsumerDirect (SmartCredit) partner API.** Ask ConsumerDirect for partner API terms and documentation ("API access" on its partner page). Until they answer, imports are files. When you have a real SmartCredit export file from a test client, share it before Task 33 so its format can be read.
2. **Authorize.net account details.** Open an Authorize.net sandbox now (the engine plan's Task 41 builds the connector). Keep the API Login ID and Transaction Key in your password manager; they are entered later in the app's Connections screen, never in chat or a file. Both businesses use Authorize.net; credit repair never uses Stripe.
3. **Lender program applications.** Apply first to the programs with no published volume gate: Credibly, Greenbox, Direct Merchants, Ameris Equipment, Celtic Bank, T Bank and Fora (DL §2.3). OnDeck, Kapitus and Forward ask for business or professional liability insurance and a secure website with a privacy policy; the program hub shows when Trifecta's own figures meet their gates. You submit each application on the lender's site and press "Mark submitted".
4. **Dave's login.** After Team & roles is merged: Team → Invite member → Dave's email, role **Owner** (only an owner sees that choice). He sets his password and authenticator from the email. **On the hosted project, set up custom SMTP first** (`docs/go-live.md` §2, "Custom SMTP"): the built-in sender is rate-limited and only reaches addresses of the Supabase organization's members, so the invite would not arrive. If the email fails, the Team page says why and keeps Dave as a member; "Invite again" re-sends it.
5. **`VAULT_KEK_V1` in Vercel** (before the hosted go-live): 32 random bytes in base64, Production only, with an offline copy (losing it loses every vault item). `docs/go-live.md` §6 has the exact steps.
6. **`VAULT_KEK_V1` on your computer** (before Task 35, for the demo and `npm run dev`): run `node -e "require('fs').appendFileSync('.env.local', '\nVAULT_KEK_V1=' + require('crypto').randomBytes(32).toString('base64') + '\n')"` once in the project folder. It is a local-only key, never committed; the test runs make their own. No agent reads or edits `.env.local`.

## Decisions this plan makes where the spec is open

- **A1 and A2 applied.** Everything partner-related is gone (role, functions, `deal_partners`, `partner_splits`, the "Lender side" field, `private.partner_opportunity_ids()`, the partner clause of `package_check` 1, "payouts owed", the quarterly partner-grant review). `audit_log`, roles and assignments come from Team & roles; `private.accessible_client_ids()` and `admin_client_ids()` are not changed by F.
- **`partner_share_kept` stays** in the funding ROI block. It describes a broker prospect who pays a lender-side partner and rests on that prospect's own figures; it is not Trifecta's own split, so the correction does not remove it.
- **Grants need an assignment.** `client_grants` has a foreign key to `client_assignments`, so a grant ends when the assignment does; owners and admins need no grant.
- **Two time estimates, one shown.** PG's builder renders the first time estimate only, so `lender_matching_hours` is the time section and `reply_logging_hours` appears in the needs list. PG3's "single input name" rule becomes "names at least one input, never `cost_per_hour`"; the reply input is in minutes (`minutes_logging_one_reply`, `/ 60` in the formula), because ROI units have no minutes and 2 minutes would read "0 h".
- **Wrapped keys and ciphertext in `private.vault_secrets`,** not in columns of the public tables, so no API path can select them.
- **`vault_open` returns refusals instead of raising,** so the failed-attempt log row commits.
- **Fresh MFA** is the token's `amr` TOTP timestamp, with a fallback table if Supabase does not refresh it (Task 7, Verify first).
- **Retention basis.** "Last use" is the linked deal's close date; a document with no deal counts from its received date (the spec says "the credit file closes": ruling FR2); broker-kit documents and the broker profile's own values are never auto-disposed. Lender agreements: end date + 5 years.
- **Requested items are rows** (`document_requests`), not a JSON column on `document_links`, so each status changes on its own.
- **Readiness inputs** live in one `readiness_inputs` row per contact, with each input dated; computed inputs (tradelines, authorizations, documents) are read from their tables.
- **Tradeline verifications** are a child table, `tradeline_reports`, so the "verified on file" list can never merge with the vendor's claim.
- **Matching:** a lender without a criteria row for the product is Unknown; unstated (null) criteria are skipped, not Unknown.
- **`credit_pull` matches exactly:** a hard-pull authorization does not stand in for a soft pull, and the reverse (the careful default).
- **Funded closes in F3.** `deal_mark_funded` needs the money tables, so it lands in Task 26; from then on a funding deal can reach Funded only through it (CR024).
- **Dates that the database enforces are computed in SQL** (federal holidays, business days, the CROA deadline, FCRA due dates, follow-ups, late payouts); TypeScript only displays them.
- **The CROA deadline uses the client account's time zone** [A].
- **The program directory has 19 rows** (DL §2.2 minus the portal row, Lendio, SmartBiz, Live Oak referral terms and SBA).
- **Letters** are kept in the vault as sealed plain text (class `dispute_letter`, `text/plain`, 5 years; FC49: no stored HTML, so nothing is ever rendered as markup) and printed from a `(print)` route group without the app shell, after a logged vault open.
- **Report import:** typed from the file until a real export is seen (Task 33, Verify first).
- **Rule 13 (reviews):** F builds no review request; the engine's review template carries the rule.
- **Ruling 54** lists F's service-role paths in one guard test that the engine plan extends.

## Self-review

- **Coverage:** §3 → Task 1 (A1, A2 applied); §4.1–4.4 → Task 4; §4.5 → Task 5; §5.1–5.2 → Tasks 19, 21, 22; §5.3 → Tasks 18, 21; §5.4 → Task 20, 24; §5.5 → Tasks 23, 24; §5.6 → Tasks 23, 25; §6 → Tasks 2, 6–9; §7 → Tasks 10–13, 25; §8 → Task 15; §9.1–9.2 → Tasks 26, 27; §9.3 → Tasks 28, 29; §10.1–10.3 → Tasks 30–32; §10.4 → Tasks 32, 33; §10.5 → Task 34; §11 rules 1 (T23, T26), 2 (T30), 3 (T30), 4 (T30), 5 (T10, T23), 6 (T17, T23), 7 (T17, T23), 8 (T4), 9 (T23, T26), 10 (T3), 11–12 (T3, T10, T32), 13 (decision), 14 (T3), 15 (T17), 16 (T14); §12 → T33, For Renan; §13 → every DB task; §14 → Global Constraints, Tasks 1, 7, 8, 12; §15 unit/pgTAP/integration/e2e/demo → per task, Task 29 (Dave's path), Task 34 (credit repair path), Task 35 (demo).
- **Names checked across tasks:** `client_powers`/`getClientPowers`, `money_client_ids`, `vault_client_ids`, `vault_open`, `vault_document_begin`/`complete`, `vault_value_set`, `vault_secrets`, `authorization_in_force`, `link_document_begin`/`complete`, `link_authorize`, `link_offer_choice`, `document_link_create`, `package_check`, `submission_package`, `submission_mark_sent`, `offer_publish`, `deal_mark_funded`, `funding_files`, `croa_deadline`, `add_business_days`, `handoff_to_funding`; TS `feeCents`, `noFeeReason`, `matchLenders`, `rankPrograms`, `gateGap`, `brokerFigures`, `readiness`, `READINESS_LABEL`, `claimProblems`, `TOOL_WORDS`, `queueClientMessage`, `stuckReasons`, `roundLabel`, `agesOffOn`.
- **Existing tests changed on purpose:** `rls`, `schema`, `access` guards (every DB task; `rls.test.sql:142` member count with G and `:152` exclusion list, T1 and T17); `content.test.ts` key list, field cap and sale stages (T4); `packs/schema.test.ts` single-input time rows `:274`, `:331` removed (T5); `modules.test.ts` key count (T5) and live list (T25); `audit/labels.test.ts` `CODES` (T1, T7, T21, T26); `contacts/prepare-import.test.ts` (T2); `design.spec.ts` settings tab count (T1, and T10/T17 per FR7) and Agency group count and route words (T17); `shell.test.ts` `packKey` (T21); `proxy-matcher.test.ts` (T9, T12); `next-config.test.ts` (T12); `hq/flags.test.ts` and `hq/summary.test.ts` (T29); `demo-data.test.ts` client count (T35).
- **Pre-flight (2026-10-09):** `.superpowers/sdd/2026-10-09-funding-credit-pack/preflight.md` checked every task against main `094f895`; its 53 findings (FC1–FC53) are folded into the text above, and rulings FR1–FR7 are open for the controller.

## Appendix: questions for counsel

The spec's Appendix A stands, minus item 13's Ashley parts (A1). Items this plan's defaults depend on: 4 (whether a click-to-accept on the link is the signed CROA contract; F stores uploaded signed PDFs until e-sign), 5 (business-day counting for the CROA deadline; F uses Monday to Friday without federal holidays, in the client's time zone), 9 (card fee basis; F creates no fee line on cards), 8 (SBA fees; none), 17 (wording of each authorization text; owners publish them with a "counsel reviewed on" date), 20 (retention periods in Task 7), 21 (the breach-notice matrix in Task 17), and one new question: the wording of the two dispute letter templates (Task 32).
