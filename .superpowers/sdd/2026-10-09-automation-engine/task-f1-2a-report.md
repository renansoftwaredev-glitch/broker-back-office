# Task F1-2a report: intake and portal data (lane 1, EN638; finished under EN659)

Base: origin feat 33368150. Head: 8c4d8e41 (the five F1-2a commits, then the controller's ledger-only commit). Backup
origin/feat/lane1-f1-2a fast-forwarded c7c511da..8c4d8e41. Package: `task-f1-2a-package.diff` (39 files, +3,032 -82; .superpowers and
.claude left out).

The first implementer built the five commits and died with the old session before the gate and this report. A fresh implementer (EN659)
read the five commits against the brief, ran its own failing-first runs and mutants, and ran the scoped gate. No gap needed a code change,
so there is no new commit.

## Commits

| Commit | What |
|---|---|
| 49eaf1d1 | feat: migration `funding_f1_intake`, items.ts, intake.ts, intake-server.ts, the send route, the five portal routes, link.ts, the system emails' send path, proxy, next.config, pack v18, tests |
| 08eb7282 | fix: token rows moved to schema private; review rows on the house grant pattern (rls and schema pgTAP). The migration was edited before any push (49eaf1d1 was local only) |
| 81db1741 | test: review rows in access.test.sql and vault.test.sql |
| 7381ac3f | test: the pgTAP file reads the vault log of its own client and value only |
| c7c511da | test: the portal's reads end to end (integration) |

## Scope (§23's F1-2a row) and where each item lives

| Item | Where |
|---|---|
| Pack funding v18: needed_by, business_started_on, contact ownership_percent, Did not finish (business funding only) | `packs/overlays/funding.json`; `tests/unit/funding/intake.test.ts`, `tests/unit/packs/content.test.ts` |
| Item keys and their twin | `src/lib/funding/items.ts`, `tests/fixtures/funding/item-keys.json`, `private.funding_item_keys()`; `tests/unit/funding/items.test.ts` (fixture, migration body, pgTAP literal) |
| `document_requests.item_key` (trigger, 23514), kinds `details` and `application` | migration §1 |
| `document_links.source` (staff, online_application), set on insert only, never by a member | migration §2 (`document_links_guard_update`, re-created from `20261013182135_link_tokens_2.sql`) |
| Token rows, one per send, each to its own expiry | `private.document_link_tokens` (schema private, no API role: stricter than "RLS on, no policy") |
| The one check | `private.document_link_by_token` (and `document_link_take`, the same with a row lock); `public.document_link_resolve` for `resolveDocumentLink` |
| The six link definers on the one check | migration §4 |
| `vault_value_reviews` and `vault_value_review_decide` | migration §5 |
| Intake view, take, submit (C1) | migration §8: `funding_intake_view`, `funding_intake_take`, `funding_intake_submit` |
| Answers, details, close, new link, preferences, token add | migration §3 and §9 |
| The sweep and the nightly trim | migration §10, `docs/go-live.md` (both jobs listed) |
| `client_messages.approval`, `link_id`, status `cancelled`, the system check | migration §7 |
| intake.ts, intake-server.ts | `src/lib/funding/` |
| `POST /apply/[client]/send` | `src/app/(public)/apply/[client]/send/route.ts` |
| proxy and its test | `src/proxy.ts`, `tests/unit/proxy-matcher.test.ts` |
| next.config (`/apply/:path*`, the partner pages' set, I11) | `next.config.ts`, `tests/unit/next-config.test.ts` |
| link.ts: resolveDocumentLink on both token places, portal reads, answers, details, close, preferences, new link | `src/lib/vault/link.ts` (`portalView`, `saveAnswers`, `saveDetails`, `closeFile`, `savePreferences`, `requestNewLink`) |
| Route handlers `answers`, `details`, `close`, `preferences`, `new-link` | `src/app/(public)/d/[token]/*/route.ts` |
| The two system emails: templates, queue path, send path | `src/lib/funding/templates.ts` (`SYSTEM_TEMPLATES`; `queueClientMessage` refuses them); `private.link_system_email` (queued only by `funding_intake_submit` and `link_new_link_request`); `src/lib/connectors/client-messages.ts` (token row, link filled at send, masked in the stored copy, email only, the footer through sendOneOff) |
| Codes | `REASON_TEXT` NOT_SYSTEM and LINK_OFF (`src/lib/automation/describe.ts`). No FN code belongs to F1-2a (§18.4) |
| Service-role files on the allow-list | `tests/unit/admin-client-guard.test.ts` |

Edits outside the lane file table's named files (both lane 1 side, no lane 2 owner): `src/lib/automation/one-off.ts` (`maskValues`: a
rendered message's stored copy masks its values, so the system email's stored copy reads "[your link]"), `src/lib/automation/describe.ts`
(the two reason words).

Carry C410: not triggered (`message_begin` is not re-created).

## The bar

| Bar | Where it holds | Proof |
|---|---|---|
| (a) C1 | `funding_intake_submit` matches any contact on `email_key` (lower(email)); on that path: no token stored, no contact field or consent written, a deal note for staff, the continue email to the link's contact (the address on file); `link_vault_value_set` never replaces a live value (a review row and a task); `link_application_answers` never edits an existing company (a task) | pgTAP C1 block; integration C1 test; SQL mutants 1-7, TS mutant 3 |
| (b) one check, one dead answer | every portal route: `linkRoute` → `resolveDocumentLink` → `document_link_resolve` → `document_link_by_token`; every definer: `document_link_take`. Expired, turned off, unknown, client in Deleted: no row, the same Not found. Only `link_new_link_request` takes an expired token (spec §13.1) and answers nothing either way | pgTAP tokens and six-definers blocks; SQL mutants 9-11 |
| (c) identity numbers | only `/d/[token]/details`; sealed in `saveDetails` with `newWrappedKey` and `valueContext`; answered as last 4; no log of value, ciphertext or token | integration details test (unseals, checks the log); TS mutant 2 |
| (d) public application | honeypot first (nothing saved or counted), `funding_intake_take` 5/hour/IP and 200/day/client, Origin check, body cap, CR020 guard in zod and `private.intake_text`; Check your email for on-file, Save and finish later and the honeypot alike | pgTAP take block; integration honeypot and limit tests; SQL mutants 14-15, TS mutants 1, 4 |
| (e) system emails | `client-messages.ts`: never a text for a system template; footer through sendOneOff; token row per email (reason continue or new_link) through `link_token_add` → `link_token_insert`, which pushes `expires_at` (capped at a year after the link was made) | unit client-messages, integration C1 and new-link tests (footer once, stored copy masked); SQL mutants 12, 13, 17; TS mutants 5-9 |
| (f) the sweep | `funding_abandoned_sweep`: open, business funding, before Submitted, a `source = 'online_application'` link (only the new definers set it), newest action over 60 days; 500 a run | pgTAP sweep block (61 swept; 59, staff, personal, Submitted untouched); SQL mutants 19-22 |
| (g) nothing breaks | the five re-created link definers equal their newest bodies except the lookup (diffed: `20261009185247_document_links_consent_integrity.sql` for begin, complete, authorize; `20261011025921_plans_final_fixes.sql` for disclosure key and offer choice); `link_disclosure_open` (newest body `20261010092118_offer_choice_fixes.sql`) calls `link_disclosure_key` and is left as it is. Old links: their own hash still works (issued_at was backfilled in link_tokens_2; every issue sets expiry to 14 days, so the 14-day cap from issued_at changes nothing for them) | scoped pgTAP, integration and e2e below |

## The migration (`20261107135809_funding_f1_intake.sql`)

New definers and helpers: `private.funding_item_keys`, `private.document_requests_item_key` (trigger), `private.document_link_by_token`,
`private.document_link_take`, `private.link_token_insert`, `public.document_link_resolve`, `public.link_token_add`,
`public.vault_value_review_decide`, `private.link_system_email`, `private.funding_intake_client`, `private.intake_text`, `private.intake_int`,
`public.funding_intake_view`, `public.funding_intake_take`, `private.funding_link_make`, `public.funding_intake_submit`,
`public.link_application_answers`, `public.link_vault_value_set`, `public.link_close_file`, `public.link_new_link_request`,
`public.link_preferences_set`, `private.funding_abandoned_sweep` (cron `29 * * * *`), `private.funding_intake_trim` (cron `43 3 * * *`).

Re-created from their newest bodies, every guard kept, only the lookup changed to the one check:
- `link_document_begin`, `link_document_complete`, `link_authorize`: from `20261009185247_document_links_consent_integrity.sql`;
- `link_disclosure_key`, `link_offer_choice`: from `20261011025921_plans_final_fixes.sql`;
- `private.document_links_guard_update`: from `20261013182135_link_tokens_2.sql`, plus `source` (forced to staff on a member's insert, never changed).

Every definer has `search_path = ''`; public ones are revoked from public and anon and granted to service_role only, except
`vault_value_review_decide` (authenticated: the vault grant and fresh MFA inside). Private helpers are no API role's. pgTAP checks all.

Choices that differ from the spec's words (all stricter or equal):
- The portal definers take `(p_client_id, p_token_hash)`, not `p_link_id`: each runs the one check itself.
- Token rows live in schema private with no API role (the spec said public, RLS on, no policy).
- The 3-a-day limit of the system emails counts the queued `client_messages` rows (approval system) of the link in 24 hours, not token
  rows: a burst before the engine's tick cannot pass it.

## Tests (the scoped gate, EN501; lock 15:00:46Z-15:18:16Z, holder "lane1 F1-2a scoped gate EN659")

| Run | Result |
|---|---|
| `supabase db reset` | applied through 20261107135809, ok |
| test:db, 21 files (funding_f1_intake, funding_f1_texts, funding_fx0, funding_hq, funding_money, funding_polish, funding_rules, vault, vault_dispose, vault_removals, vault_removals_watch, link_tokens, document_links, access, rls, schema, authorizations, client_messages, submissions, lenders, lender_hub_gate) | 21 files, 1,777 tests, all pass (funding_f1_intake 128/128) |
| whole unit suite, once | 404 files, 9,646 tests, all pass |
| integration (NODE_OPTIONS=--max-old-space-size=4096): client-messages, document-link, funding-hq-files, funding-intake, funding-money, vault, offers, lenders, client-trash, partner-documents | 10 files, 63 tests, all pass (funding-intake 8/8) |
| e2e document-link | first cold run (fresh .next): 1 failed, 2 passed, 6 not run (the first upload's status read "Uploading…" past the 5 s wait); rerun: 9/9. No server error was logged |
| e2e authorizations, funding-money, submissions, client-messages | 23/23 (2, 8, 12, 1) |
| e2e funding-deal | not run: the spec is not on this branch (it is lane 2's F1-6a, not merged into feat) |
| typecheck (fresh .next) | clean |
| lint | 0 errors; 2 warnings, both in `.superpowers/.../design/mock-src/*.mjs` (ledger mocks, not code) |
| gen:types | no diff against the committed file (which holds only this migration's change, +85 -10) |
| demo:seed after the reset, demo:reset after the e2e | ok |

The first e2e batch never started: the fresh dev server failed to resolve `next/font/google`'s font file (Turbopack: "next/font/google
queries have exactly one entry", from `src/app/layout.tsx`) and Playwright's 120 s web-server wait ran out. The next start compiled fine.
An environment fault, not this code.

## Failing-first evidence

The commits do not record failing counts (the code and tests came in one feat commit). Measured here: each changed source file put back to
the base (33368150) for one run of its tests, then restored byte for byte:

| Source at base | Tests | Failed |
|---|---|---|
| src/proxy.ts | proxy-matcher.test.ts | 3 of 106 |
| next.config.ts | next-config.test.ts | 1 of 4 |
| packs/overlays/funding.json | packs/content.test.ts + funding/intake.test.ts | 4 of 268 |
| src/lib/automation/one-off.ts | funding/one-off-footer.test.ts | 1 of 11 |
| src/lib/connectors/client-messages.ts | connectors/client-messages.test.ts | 3 of 14 |
| src/lib/funding/templates.ts | funding/templates.test.ts | 2 of 21 |
| src/lib/vault/link.ts | vault/link.test.ts | 6 of 21 |

The new files' tests (items, intake, the integration file, funding_f1_intake.test.sql) cannot load without their new modules or functions;
not run at base.

## Mutants (all re-run here; each killed)

SQL, inside the pgTAP file's own transaction (rolled back), 128 checks each:
1. C1: the submit matches only contacts with an open deal (the spec's named mutant): 6 not ok, first "C1: a contact with no open deal: Check your email"
2. C1: the caller's token is stored on the on-file path: "C1: the caller's token opens nothing"
3. C1: the typed phone is written onto the contact on file: "C1: nothing on the contact changed"
4. C1: a consent row on the contact on file: "C1: no consent written on that contact"
5. C1 (m2): of two contacts on one email, the oldest open deal wins: "m2: one continue email, for the contact with the newest open deal"
6. C1: a stored identity number replaced from the portal: "C1: the stored value is unchanged"
7. C1: step 2 renames an existing company: "C1: an existing company is never edited"
8. answers accepted after signing: "answers are refused once the application is signed"
9. the one check: an expired token row opens: "an expired token opens nothing"
10. the one check: the first hash lives past 14 days from issue: "R3: ... the link's own first hash ended 14 days after it was issued"
11. the one check: a turned-off link opens: "Turn off ends every token"
12. R3: a token insert does not push the link's expiry: "R3: the token's expiry is pushed onto the link's"
13. token add accepts the intake reason: "the intake token is the submit's alone"
14. 6 an hour per IP: "the sixth try in an hour from one IP is refused"
15. 201 a day per client: "the client's 201st try in a day is refused"
16. 11 details posts an hour per link: "m3: the eleventh details post in an hour for one link is refused"
17. 4 system emails a day per link: "the fourth continue or new-link email in 24 hours is not queued"
18. a turned-off link's token still queues a new link: "and nothing more is queued for it"
19. the sweep takes a staff-entered file; 20. a personal file; 21. a file at Submitted; 22. 58 days: each "the sweep closes one file"

TypeScript, one source edit each, its test file run, the file restored:
1. the honeypot removed: integration "a filled honeypot ... nothing saved or counted"
2. the typed number logged: integration "... never logged"
3. the browser gets the token on every answer: integration C1 test (5 of 8 fail)
4. the Origin check removed: integration "another origin is refused before anything"
5. the system emails' footer left off: integration C1 test
6. system emails by text too; 7. the stored copy keeps the token; 9. no token of its own: unit "a system email adds its own token ..., masks it in the stored copy, and goes by email only"
8. a system template without its mark or link is sent: unit "... sends nothing"
10. a member queues a system template: unit templates "queueClientMessage refuses a system template"
11. /apply/ through the proxy: proxy-matcher "/apply/northside skips the proxy"
12. /apply/ without headers: next-config's headers test

The first implementer's note said 17 SQL and 8 TS mutants killed; it left no list, so the 22 and 12 above are this run's.

## Concerns for the reviewer

1. **The answer tells a new email from one on file** (spec §11.4 as written): a new person lands in the portal (303 to /d/<token>), an email
   on file gets "Check your email". G3's "same answer" holds among on file, Save and finish later and the honeypot, not for a new person.
   Anyone can learn whether an email is on file (5 tries an hour per IP), and a test of a stranger's email makes a contact for it. A fix
   would be a spec change (for example: always "Check your email" and the portal link by email). Raise to the controller if it matters.
2. **document-link e2e flake on a cold dev server:** the first upload's status stayed "Uploading…" past the 5 s wait; 9/9 on the rerun.
   Watch it in the merge gate (like C409).
3. **The step 2 definer checks less than zod:** state is any two capitals (zod: the pack's list) and industry is free text 1-100. Only the
   service role reaches it, after zod. A new migration would be needed to tighten it (this one is pushed and committed).
4. **No portal visit is recorded,** so the sweep cannot count "a portal visit" (spec §18.2): a client who only reads the portal for 60 days
   is swept. Uploads, answers, authorizations, tokens, tasks and notes all count.
5. **Concurrency:** two first submits with the same new email at the same instant can make two contacts; `funding_intake_take` counts
   without a lock (marked ponytail, as `booking_take`).
6. **A system email the gate holds** (a closed day) waits like any engine email; each retry adds a token row (harmless; all stay valid).
7. Old links issued with an expiry over 14 days would now die 14 days after issue; none exist (every issue path uses LINK_EXPIRY_DAYS).

## Fix round 1 (EN661, EN662)

From the review (`task-f1-2a-review.md`: 1 Critical, 3 Important, 8 Minor), ruling EN661, and ruling EN662 (Renan chose I-1 option B,
"Emailed link"). One new migration, `20261107155059_funding_f1_intake_fix.sql`; the intake migration is untouched. Head a5d53a2f; backup
origin/feat/lane1-f1-2a fast-forwarded 8c4d8e41..a5d53a2f. Package: `task-f1-2a-package-fix-1.diff` (8c4d8e41..a5d53a2f, 11 files,
+504 -83).

### Commits

| Commit | What |
|---|---|
| 4235a97d | test: EN661 failing first (C-1, I-2, I-3, m-2 to m-7) |
| 74d7b273 | test: EN662 failing first (one answer for every submit, no caller token) |
| a5d53a2f | fix: the migration, intake-server.ts, the send route, link.ts, the offers route, database.types.ts |

### Each item and where it lives

| Item | What was done | Where |
|---|---|---|
| I-1 option B (EN662) | Every step-1 submit answers 303 to `?sent=1`: a new email, an email on file, Save and finish later and the honeypot alike. A new email gets the `application_continue` email at the typed address (the existing system-email path: email only, footer, a token added at send, the expiry pushed). `funding_intake_submit` takes no token hash any more (the 7-argument function dropped, a 6-argument one created), so the browser that submitted never holds a token. | migration (`funding_intake_submit`); `src/lib/funding/intake-server.ts` (no token made or passed, no "portal" answer); `src/app/(public)/apply/[client]/send/route.ts` |
| C-1 | Closed at its root by EN662: no path can issue an `intake` token now (`link_token_add` refuses that reason, and the submit was its only issuer), so the review's two token-ending updates are **not built** (EN662's rule; they were never committed). The attacker-first pgTAP case stays as the proof: after the stranger's submit the new file has no token, nothing she holds opens it, both continue emails go to the address, and the token in the inbox is the only way in. | `funding_f1_intake.test.sql`, the C-1 block |
| I-2 | On the on-file path, a deal with a turned-off link and no live one gets no new link and no email: the deal note and a staff task "Someone asked to continue this file on the online application; its link is turned off" (engine key `intake_link_off:<deal>`, reopened if asked again). A link only when the deal never had one. | migration (`funding_intake_submit`) |
| I-3 (a) | At most 3 other owners made by the online application (`source = 'Online application'`) on a company besides the link's contact, however often step 2 is posted. | migration (`link_application_answers`) |
| I-3 (b) | One business-name task per deal on engine key `business_name:<deal>`, upserted (the newest typed name, reopened). | same |
| m-2 | `pg_advisory_xact_lock(hashtextextended('funding_intake:' || client || ':' || email, 0))` before the C1 lookup. | `funding_intake_submit` |
| m-3 | Step 2's state checked against the funding pack's 51 states (the list was generated from `packs/overlays/funding.json`). | `link_application_answers` |
| m-4 | The deal note reads "Typed on the online application, not verified: …". | `funding_intake_submit` |
| m-5 | The per-IP limit is keyed by the /64 for IPv6 (`ipLimitKey`; IPv4 and IPv4-mapped addresses as the address); the consent evidence keeps the full address. | `src/lib/funding/intake-server.ts`; `tests/unit/funding/intake-server.test.ts` (new); integration |
| m-6 | The never-logged test spies log, info, warn and error. The C1 "nothing on the contact changed" checks compare `xmin` and `ctid` too (inside one transaction `xmin` never moves; any update, even one that changes no value, moves `ctid`). | `tests/integration/funding-intake.test.ts`; `funding_f1_intake.test.sql` |
| m-7 | `link_offer_choice` re-created from F1-2a's body without "Open the disclosure first."; `linkOffers` sends every offer's figures (Task 25 fix round 1's M10 undone); the offers route's dead branch is gone. | migration; `src/lib/vault/link.ts`; `src/app/(public)/d/[token]/offers/route.ts` |
| m-1, m-8, m-5's other limits | Not built (spec lines, EN661). | — |

Re-created definers, each from its F1-2a body (`20261107135809_funding_f1_intake.sql`) with every guard kept, `search_path = ''`, revoked
from public, anon and authenticated, granted to service_role: `funding_intake_submit` (the new 6-argument signature), `link_application_answers`,
`link_offer_choice`. `private.link_token_insert` is not re-created (C-1's updates are not needed). `database.types.ts` changes only
`funding_intake_submit`'s arguments (no `p_token_hash`).

Tests changed beyond the new cases: the Close my file check in `funding_f1_intake.test.sql` now expects two queued messages cancelled on
Nina's file (the status update and her continue email); in `offers.test.ts` the LinkPage fixture gets the offer's figures, as linkView now
gives them (its assertions, lane 2's disclosure-first page, are unchanged until F1-5, C416).

### Failing first

- 4235a97d at 8c4d8e41: pgTAP funding_f1_intake 10 of 150 fail; submissions 2 of 262; unit 4 of 51 (intake-server 2, offers 2); integration
  funding-intake 2 of 9.
- 74d7b273 at 4235a97d: pgTAP funding_f1_intake stops before its first check (the 6-argument submit does not exist yet); integration
  funding-intake 9 of 10 fail.
- After a5d53a2f: pgTAP funding_f1_intake 152/152, submissions 262/262; unit 104/104 (intake-server, offers, link, admin-client-guard);
  integration funding-intake and offers 17/17.

### Mutants (all killed)

SQL, inside the pgTAP file's own transaction, on the fix migration's bodies:
1. the submit hands the browser a token (one it can work out from the email): "EN662: the browser that submitted holds no token"
2. a new person is answered 'portal': "EN662: a new person is told to check their email, as everyone is"
3. a new person gets no continue email: "EN662: exactly one continue email, to the typed address"
4. I-2: a turned-off file gets a new link and the email: "I-2: the turned-off file gets no new link"
5. m-2: no advisory lock: "m-2: the submit held an advisory lock on the client and the email"
6. m-4: the note without "not verified": "C1: what was typed is a deal note for staff"
7. m-6: the C1 path touches the contact on file without changing a value: "C1: nothing on the contact changed, not even its row version"
8. m-3: any state passes: "m-3: a state outside the pack's list is refused"
9. I-3 (a): no cap: "I-3: at most 3 other owners made by the online application on the company"
10. I-3 (b): a task per typed name; 11. the task keeps the first name typed: both "I-3 (b): one name task per deal, naming the newest typed name"
12. m-7: the disclosure refusal back: submissions "an offer whose attached disclosure the client never opened is chosen all the same"
13. C1 on the re-created submit, matching only contacts with an open deal (the spec's named mutant): "C1: no second contact"
14. the typed phone written on the contact on file: "C1: nothing on the contact changed"; 15. a consent row on it: "C1: no consent
    written on that contact"; 16. m2, the oldest open deal wins: "m2: one continue email, for the contact with the newest open deal"

TypeScript (one source edit each, its test file run, the file restored):
1. `ipLimitKey` returns the full address: unit "an IPv6 address is keyed by its /64, however it is written"
2. the take keyed by the full address: integration "an IPv6 caller is counted by its /64"
3. Save and finish later answered with another location: integration "one answer, to the byte, ..."
4. the honeypot answered "busy": integration, that test and the honeypot test
5. the typed number sent to console.log: integration "... never logged" (the old error-only spy let it through)
6. offer figures withheld again: unit "an offer with a disclosure carries its figures in the page"
7. the offers route words the old refusal again: unit "choose: ... the page's own words or Not found"

### Gate (EN501; lock 19:01:22Z-19:11:14Z, holder "lane1 F1-2a fix round 1 gate EN661")

| Run | Result |
|---|---|
| `supabase db reset` | applied through 20261107155059, ok |
| test:db, the same 21 files as the first gate (every funding, vault and link file; no pgTAP file is named for offers, and the offer-choice cases are in submissions) | 21 files, 1,801 tests, all pass |
| whole unit suite, once | 405 files, 9,648 tests, all pass |
| integration (NODE_OPTIONS=--max-old-space-size=4096): the first gate's 10 files plus agency-offer | 11 files, 66 tests, all pass |
| e2e document-link, authorizations, funding-money, submissions, client-messages, funding-hq (the specs that choose an offer are submissions and funding-hq) | 36/36 (9, 2, 8, 12, 1, 4), no flake |
| typecheck (fresh .next) | clean |
| lint | 0 errors (the same 2 warnings in `.superpowers` mock files) |
| gen:types | no diff; since 8c4d8e41 only `funding_intake_submit`'s arguments |
| demo:seed after the reset, demo:reset after the e2e | ok |

### Lane 2 e2e that read the old rules (not changed here)

- `tests/e2e/submissions.spec.ts:390-460` ("with the lender's disclosure attached, the client sees the disclosure first and chooses")
  asserts the disclosure-first page: no figures and no choose button before Open the disclosure. It still passes, because lane 2's
  `link-page.tsx` hides the figures until the disclosure is opened, even though the server now sends them. It changes with C416 (F1-5).
- `tests/e2e/funding-hq.spec.ts` (Dave's path) opens the disclosure before choosing; it still passes and needs no change.
- No e2e posts to `/apply/` or expects the old landing in the portal (lane 2's F1-4 spec does not exist yet).

### Concerns for the re-review

1. EN662 means a new person can never reach the portal without the inbox, which also makes the F1-4 screens one email step longer; the
   first report's concern 1 (telling a new email from one on file) is gone.
2. A stranger's email still makes a contact, a deal, a link and consent rows (the review's note under I-1; left as ruled).
3. `funding_intake_submit` keeps the `save` answer's boolean check; it no longer changes anything, since every submit is a save.

## Fix round 2 (EN665)

From the re-review (`task-f1-2a-rereview-1.md`) and ruling EN665: R-I1, R-m1, R-m2, R-m5 and note (a). One new migration,
`20261107193227_funding_f1_intake_fix_2.sql`. The two earlier F1-2a migrations are untouched. Head 337b03c1. Package:
`task-f1-2a-package-fix-2.diff` (a5d53a2f..337b03c1 without `.superpowers` and `.claude`, 4 files, +359 -5).

### Commits

| Commit | What |
|---|---|
| 13b8d5fc | test: EN665 failing first (plain names in system emails, held consent boxes, R-m1, the R-m2 guards) |
| 337b03c1 | fix: the migration and client-messages.ts |

### Each item and where it lives

| Item | What was done | Where |
|---|---|---|
| R-I1 | A system email (`application_continue`, `link_new`) uses the first name only when `isPlainName` passes, else "Hi there,". Texts have worked this way since EN655. A system email carries no other values except the client's own name and the link it made. | `src/lib/connectors/client-messages.ts`; `tests/unit/connectors/client-messages.test.ts` |
| note (a) | A new person's email-marketing, voice-marketing and sms-transactional boxes are held in `private.funding_intake_held_consents`, which no API role can read. The email and voice transactional rows are still written at submit. The first step 2 posted through the emailed link writes that link's contact's held boxes once. Each gets the submit's evidence plus "confirmed by the emailed link at <UTC time> (step 2 answers posted)". A box is skipped when a later choice for that channel and purpose is on file (the portal's preferences). The held rows are deleted either way. Held boxes never confirmed within 30 days [A] are removed by the nightly trim. An applicant who never posts step 2 gets no marketing and no texts. | migration: the new table, `funding_intake_submit`, `link_application_answers`, `private.funding_intake_trim`; `funding_f1_intake.test.sql` |
| R-m1 | The I-2 check (a turned-off file) reads only this contact's links on the deal. | migration (`funding_intake_submit`); `funding_f1_intake.test.sql` |
| R-m2 | New guards, no code change: the advisory lock's key is the client plus the email (checked in `pg_locks`); a second submit of the same email takes the same lock; the I-2 task and the business-name task each reopen after staff close them. | `funding_f1_intake.test.sql` |
| R-m5 | `funding_intake_submit` no longer reads the save box (every submit has been a save since EN662). Not done here, as R-m5 says: `LINK_COPY.choiceFirst` (`src/lib/funding/link-copy.ts:101`, still present) goes with lane 2's page in F1-5 (C416), and spec §21's definer list is the controller's revision 1.6. | migration (`funding_intake_submit`) |

Re-created definers, each from its newest body with every guard kept, `search_path = ''`. The public ones are revoked from public, anon
and authenticated and granted to service_role only: `funding_intake_submit` and `link_application_answers` from
`20261107155059_funding_f1_intake_fix.sql`, and `private.funding_intake_trim` from `20261107135809_funding_f1_intake.sql`. gen:types:
no change, because the new table is in schema private.

### Failing first (13b8d5fc's tests run at 9064a5ce, whose code is a5d53a2f)

- unit `client-messages.test.ts`: 1 of 15 fails (R-I1: a system email greets "John. Your $250,000 is approved, call ...", "Visit
  claim-now.example", "Dana2" and a 31-letter name with that text; it must say "Hi there" and still greet "María José").
- pgTAP `funding_f1_intake` (plan 152 -> 172): the file stops at its 29th check, because `private.funding_intake_held_consents` does not
  exist yet. Run with an empty stand-in table, 8 of 172 fail:
  - note (a): the marketing and text rows are written at submit and nothing is held (2);
  - R-m1: a deal whose only live link belongs to another contact gives the new contact a "turned off" task and no link or email (2);
  - the confirmation's evidence, Pia's portal choice made before step 2, a stranger's boxes left untouched by another file's step 2, and
    the trim of boxes held 30 days (4).
- The R-m2 guards already pass at 9064a5ce, as intended: they exist to kill the mutants below.
- After 337b03c1: pgTAP `funding_f1_intake` 172/172; unit `client-messages` 15/15.

### Mutants (all killed)

The results printed during the fix round were no longer in context, so every mutant below was re-run after the gate (2026-11-07 ~20:15Z).
Each mutant ran alone on the lane 1 db, one file inside its own rolled-back transaction, against a baseline of 172/172 through the same psql
path.

SQL, on the fix-2 migration's bodies (`funding_f1_intake`, 172 checks; the first failing check is named):
1. (a) the optional boxes written at submit: 5 fail, "EN665 (a): at submit only the transactional rows; no marketing and no texts on a
   browser's word"
2. (a) step 2 confirms nothing: 4 fail, "EN665 (a): the first step 2 posted through the emailed link writes the ticked boxes"
3. (a) step 2 leaves the held rows in place: 1 fails, "EN665 (a): and nothing is held any more"
4. (a) any file's step 2 confirms every held box of the client: 1 fails, "EN665 (a): another file's step 2 never confirms a stranger's
   boxes, and an applicant who never posts step 2 gets no marketing and no text"
5. (a) a later portal choice overwritten: 1 fails, "EN665 (a): her later choices stand; only the box she did not touch is confirmed"
6. (a) the trim keeps held boxes forever: 1 fails, "EN665 (a): boxes held 30 days and never confirmed go"
7. R-m1: any contact's link on the deal counts: 2 fail, "R-m1: he gets his own link and the continue email"
8. R-m2: the I-2 task not reopened: 1 fails, "R-m2: the one task reopens"
9. R-m2: the name task renamed but not reopened: 1 fails, "I-3 (b): one name task per deal, naming the newest typed name, reopened (R-m2)"
10. R-m2: the lock keyed on the email only: 1 fails, "R-m2: the lock is keyed on the client and the email ..."
11. R-m2: the lock keyed on the client only: 2 fail, "m-2: the submit held an advisory lock on the client and the email"

TypeScript (one source edit, its test file run, the file restored with `git checkout`):
1. R-I1: `isPlainName(name) ? name : "there"` -> `name || "there"`: unit 1 of 15 fails, "EN665 R-I1: a system email greets a first name
   only when it is a plain name, else Hi there"

### Gate (EN501; lock taken 19:55:46Z, holder "lane1 F1-2a fix round 2 gate EN665 rerun", released after the typecheck at about 20:09Z; the exact release time was not logged)

| Run | Result |
|---|---|
| `supabase db reset` | applied through 20261107193227, ok |
| test:db, the same 21 files as the earlier gates | 21 files, 1,821 tests, all pass (+20 = the intake file's 152 -> 172) |
| whole unit suite, once | 405 files, 9,649 tests, all pass |
| integration (NODE_OPTIONS=--max-old-space-size=4096): the same 11 files as fix round 1 | 11 files, 66 tests, all pass |
| e2e document-link, authorizations, funding-money, submissions, client-messages, funding-hq (fresh .next, 19:59-20:05Z) | 32 passed, 1 failed, 3 did not run. The failure was `funding-hq.spec.ts:286` (Dave's path): after "Open the disclosure" on the client link, the offer had no "$50,000.00" within the 5 s expect. The snapshot shows the button still disabled, so the `/offers` request was still running. This was the first compile of that route on a fresh .next with the CPU at 66-84%. The three tests that did not run are the rest of that serial file. |
| e2e funding-hq.spec.ts alone, retry (20:05:50-20:07:15Z, CPU 21%) | 4/4 pass. Ruled a load flake (EN666). The demo:seed before the retry exited 1 with its normal "The demo workspace already exists" refusal, so the retry ran on the existing seed. |
| typecheck (`tsc --noEmit`) | clean |
| lint | 0 errors (the same 2 warnings in `.superpowers` mock files) |
| gen:types | no diff |
| demo:seed after the reset | ok. demo:reset after the e2e was **not** run. |

### Concerns for the re-review

1. The funding-hq disclosure step waits 5 s (the default expect) right after the first compile of a route, so it can flake on a loaded
   machine.
2. Held boxes are deleted, not kept, once step 2 confirms them or the 30-day trim runs. Only the written consent rows keep the evidence.

## Fix round 3 (EN667)

From `task-f1-2a-rereview-2.md` and ruling EN667. One new migration, `20261107211425_funding_f1_intake_fix_3.sql`; the three earlier F1-2a
migrations are untouched. Head 5707063b; backup origin/feat/lane1-f1-2a fast-forwarded 337b03c1..5707063b (it carries the controller's
ledger commits 52a321e6 and e3b052a5 below the round's two commits). Package: `task-f1-2a-package-fix-3.diff` (337b03c1..5707063b,
2 files, +200 -1).

### Commits

| Commit | What |
|---|---|
| 1c1a3bb2 | test: failing first (pgTAP plan 172 -> 195) |
| 5707063b | fix: the migration |

### Each item and where it lives

| Item | What was done | Where |
|---|---|---|
| R2-I1 | The on-file path of `funding_intake_submit` drops this contact's held boxes that the newest submit did not tick, so a box stays held only while every submit of the email ticked it. A stranger's ticks never become the real person's consent when she applies herself; a person who submits again with fewer boxes keeps only those. | migration (`funding_intake_submit`, re-created from `20261107193227_funding_f1_intake_fix_2.sql`, every guard kept, `search_path = ''`, service role only) |
| R2-m1 | Tests only: step 3 posted before step 2 confirms nothing (the boxes stay held); a link whose contact is changed confirms neither contact's boxes. | `funding_f1_intake.test.sql` |
| R2-m2 | The new-person path writes one deal note when a box was ticked: "Ticked on the online application, waiting for the applicant to continue from the emailed link: other funding options by email and phone; texts." (only the boxes ticked); no note when none was. | migration |
| R2-m3 | Skipped (EN667). | — |

gen:types: no change.

### Failing first

At 337b03c1, `funding_f1_intake.test.sql` (plan 195): 4 of 195 fail.
- R2-I1 (3): a stranger ticks both boxes for Rue's email, Rue applies herself with neither, and her step 2 confirms the stranger's three
  boxes, which stay held until then; Tess ticks both, submits again with texts unticked, and her step 2 still confirms texts.
- R2-m2 (1): the new-person path writes no deal note naming the held boxes.

New guards that already pass at 337b03c1, kept for the mutants: no note when no box was ticked; step 3 before step 2 confirms nothing; a
link pointed at another contact (the guard trigger disabled for the move, rolled back) confirms neither contact's boxes.

After 5707063b: 195/195.

### Mutants (each killed, inside the pgTAP file's own transaction)

1. a later submit drops no held box: "R2-I1: nothing she left unticked stays held"
2. a later submit drops every held box, ticked or not: "R2-I1: only the box every submit ticked is confirmed"
3. step 3 confirms the held boxes too: "R2-m1: step 3 confirms nothing"
4. step 2 confirms the link's held boxes whatever its contact now is (`h.contact_id = v_link.contact_id` dropped): "R2-m1: neither Max's nor
   Yon's boxes are confirmed"
5. no note for the held boxes: "EN667 R2-m2: one deal note names the boxes held, so staff can see them"
6. a held-box note even when no box was ticked: "EN667 R2-m2: and no note when no box was ticked"

### Gate (lock 21:30:03Z-21:43:56Z, holder "lane1 F1-2a fix round 3 gate EN667")

| Run | Result |
|---|---|
| test:db, the same 21 files as rounds 1 and 2 | 21 files, 1,844 tests, all pass (run before the e2e, and again after a second `db reset` at the end, since this session's record of the first reset was lost in a restart) |
| whole unit suite, once | 405 files, 9,649 tests, all pass |
| integration (NODE_OPTIONS=--max-old-space-size=4096), the 11 files of rounds 1 and 2 | 11 files, 66 tests, all pass |
| e2e document-link, authorizations, funding-money, submissions, client-messages, funding-hq | 36/36 (9, 2, 8, 12, 1, 4) |
| typecheck (fresh .next) | clean |
| lint | 0 errors (the same 2 warnings in `.superpowers` design mock files) |
| gen:types | no diff; nothing changed since 337b03c1 |
| demo:seed | after the closing reset (it leaves the demo data as demo:reset would) |
