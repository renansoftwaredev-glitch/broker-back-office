# Task 92 "Carries and polish": plan (read-only compile, 2026-10-15)

Planner, lane 2. I read the ledger, every review and re-review that progress.md points to for a Task 92 carry, and the code. No code was changed.

- **Ledger:** progress.md, every line that names Task 92, "polish pass", "copy pass" or an unowned "later" carry. Also the review, re-review, report and security files those lines name, and final-e1/review-D-packs-triage.md (the E1 list of 38 "CAN WAIT" items).
- **Code:** feat/automation-engine at c4b09bdc. The working tree also holds Task 98 batch 1's uncommitted files (HQ, packs, data-list).
- **Lane 2:** feat/lane2e at af765a62, for Task 37, which is not on feat yet.
- **Missing source:** the roadmap audit's "ledger §4 list in the internal audit" exists only in that session's transcript. I rebuilt the list from progress.md. Every line there that names Task 92 or an unowned polish/later carry is in the table.

Status values:
- **open:** still in the code today.
- **done-by:** fixed by a later task (cite given).
- **obsolete:** accepted with no change, or no longer applies (reason given).
- **98:** Task 98 already covers it.
- **Renan:** Renan decides.
- **go-live:** a release-checklist line only.

Severity values: security, money, data, correctness, UX, a11y, copy, flake, docs, perf.

## 1. Every carry

| id | Source | What (one line) | Status | Area | Severity | Files (current) | Part |
|---|---|---|---|---|---|---|---|
| C01 | T26 re-review 1 | A Stripe row on a client later moved to funding/credit repair has no Disconnect (card hidden by `hiddenForPacks`) | open | Connections | correctness | `src/lib/connectors/stripe/spec.ts:101`, `src/components/connections-panel.tsx:118` | hand to 98-4e (same file) |
| C02 | T31b review M3 | A DbError with no code becomes `DB_unknown`, fails the code regex and reads "Google did not answer" | open | Reviews | correctness | `src/lib/connectors/google/gbp.ts:63` | 92-8 |
| C03 | T41 review C3 (EN193) | Authorize.net reconciliation on reconnect and in health (apply our T-ref transactions); "webhook inactive" on the card | open | Payments | money | `src/lib/payments/providers/authorizenet.ts`, connect action, health | 92-4 |
| C04 | T41 review C5 | `/pay/` POST has no throttle (each click calls Authorize.net) | open | Public links | security | `src/app/(public)/pay/[token]/route.ts:115`; limiter in `src/lib/payments/estimates.ts` | 92-2 |
| C05 | Merge 89 review M1 | A pending/keyless Authorize.net connection reaches the Vault read and answers 500, not 404/401 | open | Webhooks | security | `src/app/api/hooks/authorizenet/[connectionId]/route.ts:45-54` | 92-1 |
| C06 | Merge 89 review M2 / report | Random per-connection webhook path token, so alerts cannot be forged (Authorize.net uses a sequential id; Stripe's endpoints count any signed-looking post) | open | Webhooks | security | the hooks above + `stripe/platform`, `stripe/connect` routes; connections migration | 92-1 |
| C07 | Merge 89 review M3 / T93 review | R2-1 for Authorize.net: the anonymous 200 (deleted-client branch, :48) clears the `app` streak through `watched()` | open | Webhooks | security | same route `:48`, `:113`; `src/lib/monitoring/webhooks.ts:26-36` | 92-1 |
| C08 | Merge 89 review M3 | R2-2 for Authorize.net (alert held problems after the cooldown) | done-by Task 93: `20261014131503_health_check_held_alerts.sql` is provider-generic | Health | — | — | — |
| C09 | T89 security M1 | No `frame-ancestors`/`X-Frame-Options` on signed-in app pages | open | App | security | `next.config.ts:34-42` (link pages only) | 92-2 |
| C10 | T89 security M2 | No Content-Security-Policy `script-src` on app pages | open | App | security | `next.config.ts` | 92-2 |
| C11 | T89 security M3 (unowned) | A GET with a side effect: opening the signed copy logs a vault "review" open (cross-site link) | open | Documents | security | `src/app/(app)/clients/[clientId]/documents/[requestId]/signed/route.ts` (+ voicemail, template PDF) | 92-2 |
| C12 | T89 security M6 (unowned) | `shadcn` CLI in `dependencies` brings 7 high advisories | open | Build | security | `package.json:39` | 92-2 |
| C13 | T89 security M5 | No in-app rate limit on public endpoints; needs Vercel Firewall rules | go-live | Hosting | security | `docs/go-live.md` §6 | §4 |
| C14 | T89 security M7 (unowned) | Platform health rows readable by owners of any agency | obsolete: one agency today; revisit with white-label (R7) | Health | security | — | §3 |
| C15 | T89 security M8 | The local health check can alert test agencies | obsolete: watch only, no test affected | Tests | — | — | — |
| C16 | T89 security M9 | Staging dumps hold personal data | done-by Task 89: go-live §11 (e) | Docs | — | — | — |
| C17 | ledger l.695 / l.761 | Test-only base-URL overrides trusted in production | done-by Task 89 `d903979` (`testBase()`) | Connectors | — | — | — |
| C18 | T72 review m6 | Tick: `clientMessages()` claims a fixed 10 after the main loop (can starve); skipped rows still +1 attempts | open | Engine | correctness | `src/lib/automation/run.ts:39-41, 202-243` | 92-8 |
| C19 | T72 re-review 1 | `engine_claim_polls` CTE claim with a batch cap | done-by Task 34a: `20261014070316_claim_polls_batch.sql` | Engine | — | — | — |
| C20 | T32 review M1 | The approver's `approval:<run>:%` task stays open when a run ends any other way | open | Engine | correctness | only `enrollment_approve` closes it (`20261014130224_approvals_since.sql:76`) | 92-8 |
| C21 | T32 review M4 | A goal's go_to can pull a run out of an approval's timeout list into the main line; not refused at publish (EN23 still blocks unapproved drafts) | open | Engine | correctness | `src/lib/automation/publish-check.ts:95-102, 124` | 92-8 |
| C22 | T93 re-review 1 gap 1 | The Missed-call-only rule counts only `wait` as a wait; a text after an approval passes as "the reply" | open | Engine | correctness (one-text rule) | `publish-check.ts:86` | 92-8 |
| C23 | T93 re-review 1 gap 2 | A go_to at or before the reply step can loop the reply again | open | Engine | correctness | `publish-check.ts:83-87, 120-122` | 92-8 |
| C24 | T90 review M3 | `state_deadlines_open` computes every funding client, then filters (a ponytail note is in place) | open | Funding | perf | `20261014115057_state_deadline_skips.sql:108` | 92-9 |
| C25 | T90 review M7 | `updated_by` is "who last wrote", not "who marked done"; show it, plus an audit row | open | Funding | UX/audit | registrations page, deadline mark action | 92-9 |
| C26 | T90 review concern 3 | A passed yearly date rolls silently to next year; keep "Past due" until it is marked or lapsed | open | Funding | correctness | `20261014115057:90-97`, `src/lib/funding/deadlines.ts:74` | 92-9 |
| C27 | T90 review | One digest per deadline for agencies with many funding clients | Renan | Funding | UX | — | §3 |
| C28 | T90 review concern 4 | Health may flag the new hourly job once after deploy (deploy checklist line) | go-live | Docs | docs | `docs/go-live.md` (no state-deadlines line) | 92-13 / §4 |
| C29 | T90 fix 1 / re-review 1 | Skipping a deadline leaves its `deadline:<state>:<kind>:*` task open | open | Funding | correctness | `state_deadline_skip` (20261014115057) | 92-9 |
| C30 | T90 re-review 1 | `state_deadlines_skipped` does not filter on `pack_key` | open | Funding | UX | 20261014115057 :59-72 | 92-9 |
| C31 | T90 re-review 1 | "Does not apply" is offered on renewals of held registrations (`if_registered`) | open | Funding | UX | `src/components/funding/deadlines.tsx:75-81` | 92-9 |
| C32 | T90 re-review 1 | Show who skipped (`skipped_by` is stored, not shown) and who marked | open | Funding | UX | `deadlines.tsx:89-100` | 92-9 |
| C33 | T96 review M12 | Agency HQ "x of y clients set up" (direction §3.2) is not built | open | HQ | UX | `src/components/hq-panels.tsx`, `src/lib/hq/load.ts` (busy in 98-1) | hand to 98-1c fix round |
| C34 | T94a review #3 | `callerIp` with no `x-forwarded-for` puts everyone in one `unknown` bucket (fine on Vercel) | go-live | Hosting | docs | `src/lib/partners/auth.ts` | 92-13 / §4 |
| C35 | T94a review #11 | Partner sign-in token in hosting request logs | obsolete: accepted, same pattern as `/s/`, `/d/`; single use, 15 min | Partners | — | — | — |
| C36 | T94b review m2 | Link spam uses up the partner's own 20-an-hour count, which blocks their form | open | Partners | security (abuse) | `20261014215625_partner_fix_round.sql:203-207` | 92-6 |
| C37 | T94b review m9 | Business and person names on a referral have no sensitive-number check (notes only) | open | Partners | data | `src/lib/partners/referral-form.ts:82`; submit SQL | 92-6 |
| C38 | T94b review m10 | Partner search goes in `?q=` (names reach hosting logs) | open | Partners | security (privacy, low) | `src/app/(public)/partners/[code]/referrals/page.tsx:54-57` | 92-7 |
| C39 | T94b re-review 1 #1 | The referral opt-out guard reads the newest row across purposes; add `purpose = 'marketing'` | open | Partners | data (consent) | `private.referral_consent`, `20261014205813_partner_referrals_review.sql:22-24` | 92-6 |
| C40 | T94b re-review 1 #2 | `owner_ip` holds both the submitter and the confirmer; keep the submitter's address in its own column | open | Partners | security (limit bypass) | `20261014215625:205, 216-248` | 92-6 |
| C41 | T94b re-review 1 #3 + T94e review M5 | "Confirmation email not sent" shows for a few seconds after a submit, and on every imported referral | open | Partners | UX | `src/app/(app)/clients/[clientId]/funding/partners/[partnerId]/page.tsx:265` | 92-7 |
| C42 | T94c review m1 | Record which TIN value the partner gave (`partners.tin_value_id`), so they can give a different kind | open | Partners | data | partner documents SQL, portal documents page | 92-6 |
| C43 | T94c review m2 | No throttle on the partner Sign route or the TIN action | open | Partners | security | `src/app/(public)/partners/[code]/documents/[kind]/sign/route.ts`, `src/lib/partners/document-actions.ts` | 92-6 |
| C44 | T94c review m3 | SSN shape is "9 digits" only (vault and portal); refuse area 000/666/900-999, group 00, serial 0000 | open | Vault | data | `src/lib/vault/files.ts:152-154` | 92-6 |
| C45 | T94c review m4 | A TIN can be saved after the W-9 was declined or voided (checks only that one was sent) | open | Partners | data | `partner_tin_save`, `20261014215625` (`w9_request_id is null`) | 92-6 |
| C46 | T94c review m5 | "Add the starter documents" twice makes duplicates; a failure leaves an orphan template | open | Partners | data | `src/lib/actions/signing.ts:678-712` | 92-6 |
| C47 | T94c review m6 | The partner's new contact fires `contact.created` (lead workflows run on partners) | open | Partners/Engine | correctness | contact insert in `partner_document_send`; trigger `20261011122555_engine_tags_on_create.sql:30` | 92-6 |
| C48 | T94c concern 3 | A partner portal upload is logged as "Client link" | open | Vault | data (audit) | `src/lib/vault/files.ts:71-74` (+ source column) | 92-6 |
| C49 | T94c re-review 1 m2 | An open request to the former person stays open after the new one is sent; void it | open | Partners | data | `partner_document_send` (`20261014215625`, PD004 block) | 92-6 |
| C50 | T94c re-review 2 m1 | "Send a new one" shows, then PD004 refuses, when staff also edited the old contact's email | open | Partners | UX | `src/lib/partners/documents.ts:178-182` | 92-7 |
| C51 | T94c re-review 2 m3 | No hint when an open request is not the needed template (No → Yes switch) | open | Partners | UX | same | 92-7 |
| C52 | T94d review m6 | "Partner commission earned" runs on the deal's contact (the referred business); picker text or warning | open | Builder | correctness (wrong recipient) | `src/lib/automation/catalog.ts:715-722`, trigger picker | 92-10b |
| C53 | T94d review m7 | The Commissions gate sentence names `partner_users[0]` (no order); SQL uses the lowest id | open | Partners | UX | `.../funding/partners/commissions/page.tsx:222` | 92-7 |
| C54 | T94d review m8 | The `?paid=` line looks only in the newest 50 payouts | open | Partners | UX | `commissions/page.tsx:55-59` | 92-7 |
| C55 | T94d re-review 1 n2 | "Paid fees with no commission line" keeps listing a line staff cancelled on purpose (no reason, never clears) | open | Partners | UX | `commissions/page.tsx:63-85, 157-163` | 92-7 |
| C56 | T94d re-review 1 n3 | Inputs capped at 1,000 referrals and 1,000 paid fees, with no "more" note | obsolete: accepted; listed under Known caps below | Partners | — | — | — |
| C57 | T94d re-review 2 o1 | After a chained void, both +L and −R lines stay open on a voided fee (net right, two lines shown) | open | Partners | money (display) | commission SQL (`payout void` path) | 92-4 |
| C58 | T94d review concern 3 | Repayment by a partner who leaves while owing | obsolete: "if it comes up", and it has not | Partners | — | — | §3 |
| C59 | T94e re-review 1 N2 | Imported credit-only referrals read "Already a contact: no credit"; the purpose is shown nowhere | open | Partners | UX | `[partnerId]/page.tsx:256` | 92-7 |
| C60 | T94e re-review 1 N3 | An active partner with no person is skipped silently in "send to all" | open | Partners | UX | `src/lib/actions/partners.ts:180` | 92-7 |
| C61 | T97 review m6 | Folder delete reads the folder before the client lock; possible 40P01 deadlock with a move | open | Folders | correctness | new folder migration (`select … for update`) | 92-10a |
| C62 | T97 review m7 | Folder chevron hit area is 16 px (WCAG 2.5.8) | open | Folders | a11y | `src/components/workflow-folders.tsx:185` (`size-4`) | 92-10a |
| C63 | T97 review m8 | Status sentences put workflow names in without quotes or bold | open | Folders | copy | `src/components/workflow-list.tsx` | 92-10a |
| C64 | T97 review m9 | Dragging rows from another client's tab moves them; pass `client_id` | open (optional) | Folders | correctness | `moveToFolder` / `moveFolder` | 92-10a |
| C65 | T97 review | Drop `workflows.folder` (kept, not written) | open | Folders | data | migration; `src/lib/database.types.ts:2968` | 92-10a |
| C66 | T97 review | The phone Folder select and the trigger select navigate on every arrow key (Windows Chrome) | open | Folders | a11y | both selects | 92-10a |
| C67 | T97 review | React "unique key" dev warning (existed before Task 97) | open | Workflows | correctness | find the list in the e2e server log | 92-10a |
| C68 | T97 review | Demo seed makes no folders | done-by Task 97 fix round 1 (`5768f9ca`, `efd360dd`) | Demo | — | — | — |
| C69 | T97 re-review 1 n1 | The delete status line says "moved up to the top" even when only one kind moved | open | Folders | copy | `workflow-list.tsx:418` | 92-10a |
| C70 | T97 re-review 1 n2 | "Every workflow is in a folder." shows when the client has no workflows | open | Folders | copy | `workflow-list.tsx:225` | 92-10a |
| C71 | T88 review m6 | `checkPdf` does not refuse `/OpenAction`, `/AA`, `/Names /JavaScript`, `/EmbeddedFiles` (since 84a) | open | E-sign | security | `src/lib/signing/pdf.ts:42-71` | 92-2 |
| C72 | T88 fix 1 report | Superseded written-template PDFs stay in the vault (hidden); delete when no request uses them | open | E-sign | data (storage) | `src/lib/signing/store.ts`, `signing_written_files` | 92-11 |
| C73 | T88 re-review 1 m1 | The written-files filter runs after `.limit(50)`, so the contracts list can come up empty | open | E-sign | correctness | `src/lib/data/load.ts:195-199` | 92-11 |
| C74 | T88 re-review 1 m2 | The toolbar's roving tabindex is not moved when Escape closes a panel | open | E-sign | a11y | `src/components/document-writer.tsx` `closeMenu` | 92-11 |
| C75 | T88 re-review 1 m3 | The unprintable-characters note is not a live region; the chip paste-text nit | open | E-sign | a11y | `document-writer.tsx:595-599` | 92-11 |
| C76 | T45/47 re-review 1 N8 | `workflows.spec` "Move to…" focus test flakes (3 times) | open | Tests | flake | `tests/e2e/workflows.spec.ts:1497-1504` | 92-12 |
| C77 | T45/47 re-review 2 P1 | The recipes 503 line is stale ("not JSON" now counts only for Google) | open | Docs | docs | `docs/connectors/recipes.md:29` | 92-13 |
| C78 | T45/47 re-review 2 P2 | `deliveryWords` prints the stored status as "answer 202/422" (the sender got 200) | open | Connections | copy | `src/lib/automation/describe.ts:617-623` | 92-10b |
| C79 | T48 review M2 | Two Connect presses at once can leave Vault with a key that no live Calendly subscription uses | open | Connections | correctness | Calendly connect in `src/lib/actions/connections.ts` (per-client advisory lock) | 92-1 |
| C80 | T48 review M3 | A create after its cancel books a cancelled booking (skip when `payload.status` is `canceled`; confirm on a real account) | open | Connections | correctness | `src/lib/connectors/calendly/webhook.ts:59-62` | 92-1 |
| C81 | T48 review M4 | Deterministic failures (SQLSTATE 22/23) answer 500 forever; on every hook route, answer 200 and log a code | open | Webhooks | correctness | `src/app/api/hooks/**` (Calendly `route.ts:69-71`) | 92-1 |
| C82 | T33 fix 1 concern 3 | The card says "Wait for an approval"; the picker says "Wait for approval" | open | Builder | copy | `describe.ts:415`, `step-picker.ts:28` | 92-10b |
| C83 | T33 re-review 1 m1 | The AI note's "plan" link is a 404 for staff | open | Builder | UX | `src/components/step-card.tsx:1117` | 92-10b |
| C84 | T33 re-review 1 m2 | `usage_take` runs before the key check, so a reply is counted with no `ANTHROPIC_API_KEY` | open | AI | money (plan count) | `src/lib/automation/step.ts:953`; `src/lib/ai/step.ts:132-133` | 92-8 |
| C85 | T33 re-review 1 m3 | `pounds?` matches weight, so AI_AMOUNT fails falsely | open | AI | correctness | `src/lib/ai/step.ts:78` | 92-8 |
| C86 | Release 2 prep | `loginWithMfa` times out under load; needs a longer wait | open | Tests | flake | `tests/e2e/helpers.ts:78-83` | 92-12 |
| C87 | T34b review M6 | Stripe `charge.refunded` is keyed on the payment_intent and never matches an `in_…:paid` payment | open | Payments | money | `src/lib/payments/providers/stripe.ts:191-197`, payment_record | 92-4 |
| C88 | T34b review M-4 | The late-fee job drafts on `default_provider` even when it is not connected; send-time words should say why | open | Invoices | copy | late-fee draft / send refusal words | 92-5 |
| C89 | T34b review M-5 | The editor heading lost the customer's name; a sticky total at 390 (optional) | open | Invoices | UX | `src/components/invoice-editor.tsx:230` | 92-5 |
| C90 | T34b re-review 1 N-1 | The "a tax change keeps since" test cannot fail on the bug it guards | open | Tests | flake (false pass) | `supabase/tests/invoice_money_fixes.test.sql:48` | 92-12 |
| C91 | T34b re-review 1 N-2 | Coupon: the update after a redeem does not check rows changed, and a lost answer leaves a use counted | open | Invoices | money | `src/lib/actions/payments.ts:545-557` | 92-5 |
| C92 | T34b re-review 1 N-3 | Settings loads every use of every coupon to count them | open | Invoices | perf | `src/app/(app)/clients/[clientId]/settings/payments/page.tsx:32` | 92-5 |
| C93 | T34b review | Stripe's hosted page shows one line (send lines, discount, tax) | done-by Task 35 (`providers/stripe.ts:83`, an invoice item per line) | Payments | — | — | — |
| C94 | T34b fix 1 | `partners.spec:746` send-to-all focus test flakes under load | open | Tests | flake | `tests/e2e/partners.spec.ts` | 92-12 |
| C95 | Merge 87+88 | `partner_referrals.test.sql` #56 fails when the random `ref_code` contains fee/rate/value/amount | open | Tests | flake | `supabase/tests/partner_referrals.test.sql:254` | 92-12 |
| C96 | Merge 34b+35 | The workflows 375 px step-sheet test flakes in full runs | open | Tests | flake | `tests/e2e/workflows.spec.ts` | 92-12 |
| C97 | T36 review | Copy an expired/declined estimate, or extend an open one (`copyInvoice` refuses non-invoices) | open | Estimates | UX | `src/lib/actions/payments.ts:621` | 92-5 |
| C98 | T36 review | Partial index for the hourly estimate sweep `(client_id, expires_on) where kind='estimate' and status='open'` | open | Estimates | perf | new migration | 92-5 |
| C99 | T91 fix 1 | `invoices.spec:375` "First due date" times out under load; T92-5 re-review 1: the Repeat click is lost while the editor loads — likely layout shift from the tax-rate/saved-item blocks above "How it is paid"; reserve their space | open | Tests | flake | `tests/e2e/invoices.spec.ts` | 92-12 |
| C100 | T36 re-review 2 ("next payments task") | Reuse an invoice's `hosted_url` instead of making a second payment link | done-by Task 37 (lane 2 `af765a62`, `executors.ts:411`); on feat after Merge 37 | Payments | — | — | — |
| C101 | T35 review M-4 ("later", unowned) | Enroll open invoices when the reminder template is turned on | open (optional) | Invoices | correctness | gallery/switch-on path | 92-5 |
| C102 | EN180 | Re-mark the GHL-PARITY SKIP rows as LATE (R8); vendor-model skips stay | open | Docs | docs | `docs/product/GHL-PARITY.md` (50 SKIP, 0 LATE) | 92-13 |
| C103 | EN208 ("copy pass") | Picker vs card step names; older setup words ("Connect Twilio", "A2P approval") in builder needs; Publish enabled after a no-change publish | open | Builder | copy/UX | `step-picker.ts`, `describe.ts`, builder header | 92-10b |
| C104 | ledger l.311 (accessibility pass) | Keep focus on Duplicate/Switch after a failed action | obsolete for Duplicate (a row ⋮ menu item since Task 95-1); check the Switch in 92-10a | Workflows | a11y | `workflow-list.tsx:782-816` | 92-10a (check only) |
| C105 | ledger l.366 (T76 M4) | A gone or trashed target workflow gets "turn it on" words | open | Builder | copy | add/remove-from-workflow step words | 92-10b |
| C106 | ledger l.366 (T76 M5) | The last-failure 40001 words say "tries again" | open | Engine | copy | failure words | 92-10b |
| C107 | ledger l.366 (T76 M6) | A crashed executor after a removal leaves a run "started" | obsolete: accepted (needs a crash at one instant; no double send) | Engine | — | — | — |
| C108 | ledger l.402 (T78 M4) | Race at the purge minute reads "Sign in again with MFA" | obsolete: accepted at E1 triage (03:27 UTC, day 90 only) | Workflows | — | — | — |
| C109 | ledger l.416/428 (T79 M3), E1 triage | Trigger summaries show keys ("Deal has not moved: 14, sales, quote_sent"); a deleted stage shows "Choose a stage" | open | Builder | copy | `describe.ts:432-443` (run log "Started when", `step-card.tsx:762`) | 92-10b |
| C110 | ledger l.428 | Stale-deal sweep cost grows; a catch-up's `created_at` can be ms in the future | obsolete: accepted (ponytail note; harmless) | Engine | — | — | — |
| C111 | ledger l.434 | Copies (Duplicate, gallery "(copy)") have no key, so a step that names a workflow reaches only the original | open (low) | Workflows | correctness | `src/lib/actions/workflows.ts:183` | 92-10b |
| C112 | ledger l.441 | Gallery and builder wording differ for missing pipelines/fields | open | Builder | copy | gallery Needs, builder words | 92-10b |
| C113 | ledger l.485 (T19 M1) | No test compares the seed's sample runs with real engine output | obsolete: accepted at E1 triage (local demo) | Demo | — | — | — |
| C114 | ledger l.518 | A receiver that keeps sending Retry-After 72 h can hold a run about 6 × 72 h (`engine_hold` sets no `first_failed_at` for RATE_LIMIT) | open | Engine | correctness | `engine_hold` (newest body) | 92-8 |
| C115 | ledger l.576 | Purged clients' unreadable vault files remain in Storage | open | Vault | data (privacy) | client purge job; Storage API removal | 92-11 |
| C116 | ledger l.763 | Engine split test "a run moved onto a split whose paths changed…" failed once | open (watch) | Tests | flake | engine integration test | 92-12 |
| C117 | ledger l.857 (T30) | A date condition's "now" shows as an empty date box; filling it in silently drops the N2 guard | open | Builder | correctness | `step-card.tsx:849-850`; `conditions.ts:239-240` | 92-10b |
| C118 | ledger l.932 (T85a M9) | The reminders tick does not retry held signed-copy and cancelled emails | open | E-sign | correctness | signing reminders in the tick | 92-8 |
| C119 | E1 triage l.167 | `fold`/`findSensitive` miss non-ASCII decimal digits (TS + SQL twins together) | open | Guards | security | `src/lib/proposals/modules.ts:87`, `private.mask_sensitive`, `reject_sensitive` | 92-3 |
| C120 | E1 triage l.122 | Double-encoded `%252F` link tokens are not redacted (TS + SQL twins) | open | Guards | security | `src/lib/automation/redact.ts`, `private.redact_text` | 92-3 |
| C121 | E1 triage l.54 | `describe` drops `stage_kind` when `stage_key` is set | open (low) | Builder | copy | `catalog.ts:597-602` | 92-10b |
| C122 | E1 triage | The other 30 CAN-WAIT rows (test hygiene, comments, local demo, ruled limits, EN28 counsel item) | obsolete: accepted at E1 triage (final-e1/review-D-packs-triage.md) | Mixed | — | — | — |
| C123 | ledger l.918 | Turn off staging document/offer/stip/proposal links made before the deploy? | Renan | Release | — | — | §3 |
| C124 | T45/47 review M9 | SecretBox "I have copied it" reads as plain text, weak as a button | open | Connections | UX | SecretBox in the connections panel | hand to 98-4e |
| C125 | T96 review M1 ("Settings polish") | Connections as one row per provider | 98 (98-4e "Connections rows collapsed to status + Connect") | Settings | UX | — | — |

**Known caps** (from C56; keep them visible, fix the ones marked):
- Commissions inputs: 1,000 referrals, 1,000 paid fees, 5,000 lines (accepted).
- `?paid=`: newest 50 payouts (C54).
- Saved contracts: 50 before the filter (C73).
- Coupon uses counted by loading rows (C92).
- Stale-deal sweep cost (C110, accepted).

## 2. Open carries in parts

Rules for every part:
- Re-create any SQL function from its newest body, restate grants and add no overloads.
- Never edit a committed migration.
- Re-stamp migrations after feat's newest at the cherry-pick.
- Write tests first for logic; keep the existing gate.

**Ride-alongs.** Ledger "next touch" carries apply when a part re-creates these functions:
- `payment_effects`: T34b M-6, cap a fee's commission at `least(v_paid, total - tax)`. Applies if 92-4 touches it.
- `engine_match_events`: T31b M2, review runs never carry a contact.
- `apply_pack` or the gallery: T26 M7 needs; T33 concern 4, skip AI-step templates for status-only packs.
- Any action that emits a scored kind: T71, pass `caused_by_enrollment_id`.

**Hold for Merge 37.** Merge 37 is pending (lane 2 `af765a62`). It changes:
- `src/lib/actions/payments.ts`
- `src/lib/payments/providers/stripe.ts`
- `src/app/api/hooks/stripe/connect/route.ts`
- `src/lib/automation/{executors,step,describe,step-picker,goals,registry}.ts`
- `tests/e2e/workflows.spec.ts`

Parts marked **[after Merge 37]** start only once it is on feat.

### Order (security and money first, then correctness, flaky tests, UX/copy)

| Part | Name | Carries | Size | Shared files (do not run beside) |
|---|---|---|---|---|
| **92-1** | Webhook hardening **[after Merge 37]** | C05, C06, C07, C81, C79, C80 | 1 task | All of `src/app/api/hooks/**`, `src/lib/monitoring/webhooks.ts`, `src/lib/actions/connections.ts` (Calendly connect), a connections migration (path token). **Not with 92-4** (connections.ts, Authorize.net/Stripe code). |
| **92-2** | App and link hardening | C09, C10, C11, C12, C04, C71 | 1 task | `next.config.ts`, `package.json`/lock, `src/app/(public)/pay/**`, shared limiter (lift from `src/lib/payments/estimates.ts`), the 3 member download routes, `src/lib/signing/pdf.ts` |
| **92-3** | Sensitive-text guards | C119, C120 | ½ task | `src/lib/proposals/modules.ts` (`fold`), `src/lib/funding/sensitive.ts`, `src/lib/automation/redact.ts`, SQL `mask_sensitive`/`reject_sensitive`/`redact_text` (newest bodies: `redact_text` was re-created in Task 36). **Not with 92-6** (it adds `reject_sensitive` calls on names). |
| **92-6** | Partner data and abuse | C36, C37, C39, C40, C42, C43, C44, C45, C46, C47, C48, C49 | 1 task | One migration re-creating `partner_referral_submit`, `referral_consent`, `partner_tin_save`, `partner_document_send` and the `engine_contact_created` trigger (skip source "Partner"), plus a `referrals.submit_ip` column, `partners.tin_value_id` and a vault upload source. Also `src/lib/vault/files.ts`, `src/lib/actions/signing.ts` (starter docs), the partner sign route and TIN action, and `referral-form.ts`. Watch the double opt-in confirmation spam (T94b re-review) with C36. |
| **92-4** | Money matching **[after Merge 37]** | C03, C87, C57 | 1 task | `src/lib/payments/providers/{authorizenet,stripe}.ts`, `payment_record`/`payment_refund_once` (and `payment_effects` only with the M-6 ride-along), commission void SQL, the reconnect path in `connections.ts`, and the connection card words. It does not edit the hook routes (92-1 owns them). **Not with 92-1.** |
| **92-5** | Invoices and estimates **[after Merge 37]** | C91, C92, C88, C89, C97, C98, C101 (optional) | 1 task | `src/lib/actions/payments.ts`, `src/components/invoice-editor.tsx`, `settings/payments/page.tsx`, one migration (index; estimate copy/extend if SQL). **Not with Task 98-2e** if that batch moves into the invoice editor. |
| **92-8** | Engine correctness **[after Merge 37]** | C18, C20, C21, C22, C23, C02, C114, C84, C85, C118 | 1 task | `src/lib/automation/{run,step,publish-check,goals}.ts`, `src/lib/ai/step.ts`, `src/lib/connectors/google/gbp.ts`, SQL run-end path (close `approval:` tasks once, where every run ends) and `engine_hold`. **The only part that touches the engine core.** |
| **92-9** | Funding deadlines | C24, C25, C26, C29, C30, C31, C32 | 1 task | One migration (`state_deadlines_open`/`_due`/`_skipped`/`_skip`), `src/lib/funding/deadlines.ts`, `src/components/funding/deadlines.tsx`, `src/lib/actions/rules.ts`, registrations page. Starts **after Task 98 batch 1 merges** (Agency HQ shows deadlines). **Never at the same time as Task 98 batch 3** (98-3a edits `deadlines.tsx`). |
| **92-12** | Flaky and false-pass tests | C76, C86, C90, C94, C95, C96, C99, C116 | ½–1 task | `tests/e2e/{workflows,partners,invoices}.spec.ts`, `tests/e2e/helpers.ts`, `supabase/tests/{partner_referrals,invoice_money_fixes}.test.sql`, the engine split integration test. **Not with 92-10a/10b** (workflows.spec). |
| **92-7** | Partner staff screens and words | C38, C41, C50, C51, C53, C54, C55, C59, C60 | 1 task | `funding/partners/[partnerId]/page.tsx`, `commissions/page.tsx`, `src/lib/partners/documents.ts`, `src/lib/actions/partners.ts`, `partners/[code]/referrals/page.tsx`. **After 92-6** (same feature, its data). |
| **92-10a** | Workflow folders polish | C61, C62, C63, C64 (optional), C65, C66, C67, C69, C70, C104 (Switch check) | 1 task | `src/components/workflow-list.tsx`, `workflow-folders.tsx`, one folder migration (lock order + drop `workflows.folder`, then gen:types) |
| **92-10b** | Builder words and small correctness **[after Merge 37]** | C52, C78, C82, C83, C103, C105, C106, C109, C111, C112, C117, C121 | 1 task | `src/lib/automation/{describe,catalog,step-picker,trigger-picker}.ts`, `src/components/step-card.tsx`, `src/lib/actions/workflows.ts` (copy keys), gallery words. Can run beside 92-10a (no shared file), not beside 92-12. |
| **92-11** | Documents and storage | C72, C73, C74, C75, C115 | 1 task | `src/lib/signing/store.ts`, `src/lib/data/load.ts` (`signingContracts`), `src/components/document-writer.tsx`, the client purge (SQL + a Storage removal step) |
| **92-13** | Docs and go-live doc | C77, C102, C28, C34 + every §4 line not yet in `docs/go-live.md` | ½ task | `docs/**` only, so any lane, any time |

**Hand to the Task 98 lane** (same files Task 98 is editing; not separate 92 parts):
- C01 (Stripe Disconnect for a moved pack) and C124 (SecretBox) go with 98-4e (`connections-panel.tsx`).
- C33 (HQ "x of y clients set up") goes with the 98-1c fix round (`hq-panels.tsx`, `hq/load.ts`, uncommitted in the working tree now).

**Excluded because Task 98 covers it:**
- C125 (Connections one row per provider: 98-4e).
- Also not 92's (Task 98 or the audit owns them): Funding HQ month filter (98 batch 3, EN227); the four settings links that 404 for non-funding clients (98-4e); "Not sent yet" offering "Send again" (98 batch 5).
- 98 batch 5's empty states do not reach the Workflows screens, so C70 stays in 92-10a.

### Two-lane schedule (no shared files inside a wave)

| Wave | Lane A | Lane B | Why safe |
|---|---|---|---|
| 1 (now) | 92-2 | 92-6 | No Merge 37 file. Disjoint: next.config/pay/pdf vs partner SQL/vault/signing actions. |
| 2 (after Merge 37) | 92-1 | 92-3 | Hook routes and connections.ts vs sensitive/redact twins |
| 3 | 92-4 | 92-5 | Providers and payment SQL vs payment actions and editor. 92-4 runs after 92-1, never with it. |
| 4 | 92-8 | 92-7 | Engine core vs partner screens |
| 5 | 92-9 (after 98-1 merges, not during 98-3) | 92-12 | Funding deadlines vs tests (92-12 must finish before 92-10a/b) |
| 6 | 92-10a | 92-10b | Folders vs builder words, no shared file. Add any new e2e to separate spec blocks and run workflows.spec once at the end. |
| 7 | 92-11 | 92-13 | Documents/storage vs docs |

If only one lane is free, follow the "Order" table top to bottom.

## 3. Needs Renan or a lawyer (never blocks a part)

**Renan:**
- C27: a digest per deadline for agencies with many funding clients. Build only if he wants it.
- C58: repayment when a partner leaves owing (net below zero). Only if it ever happens.
- C123: turn off staging document/offer/stip/proposal links made before the old deploy? Staging has no real client data, so the default is no action.
- T91 (EN227): a cross-client digest and a "stop all" switch for the monthly results email. Admins and business-side staff never get that email (product note).
- C14: platform health rows visible to every agency's owners. Decide only if white-label (R7) brings other agencies.
- EN180: the marketing kit lists the SKIP items as "coming later", not "in every package now" (his kit).
- EN207: the Trifecta platform email sender (partner links, monthly emails) waits on the production domain (his account step #1).

**Lawyer or accountant** (add to the one packet):
- T94c m1: the W-9 certification wording when the TIN on file was given elsewhere (C42 changes only the data).
- T94c m3: ITIN handling for partners (C44 refuses only impossible SSNs).
- T94c: the starter agreement, the substitute W-9 questions, and countersignature.
- T94d concern 6: 1099 rules for partner commissions.
- T90: California annual-report applicability for brokers; Missouri in force. Both lines stay shown under EN179.
- T28 minor: whether "stop sending …" should read as an opt-out.
- T69 concern 3: a misleading client business name on the connect-invite page.

## 4. Go-live checklist lines that came up as carries (for the release notes)

**Stripe sandbox (T37):**
- The three subscription paths.
- The five `customer.subscription.*` events on the Connect webhook.
- No second charge while Stripe retries (EN230).

**Authorize.net sandbox (T41):**
- C1 `duplicateWindow`.
- C4: the E00040 decision.
- C7: signature with a BOM, void id, refund amount.
- Release note: a new Transaction Key ends GoHighLevel's after 24 hours.

**Click-throughs on real accounts:**
- Make, n8n, Google Ads lead forms: Break's menu path; the 50-character key (T45/47 M7).
- Calendly: each retry signed with a new `t` (T48 M5); card wording (concern 5); does a retried `invitee.created` carry `status: canceled` (C80)?
- Twilio: recording media streams with the Auth Token; one answered forward (ParentCallSid = inbound CallSid); "Stop." and "STOP!!!" replies; never share one Twilio account between staging and production.
- GoHighLevel: the first real call confirms the send body's status value and the export date format.

**Firewall rules (Vercel Pro; T89 security M5):**
- Already in go-live.md: `/api/hooks/*`, `/api/errors`, `/u/*`, `/r/*`, `/p/*`, `/d/*`, `/c/*`.
- **Not yet in go-live.md:** `/e/*` (T36: the in-memory limit is per instance and `answers.clear()` can be sprayed), `/i/*`, `/pay/*`, `/s/*`, `/partners/*`. Add them in 92-13.

**Redirect URLs (T69):** `https://<app>/c/callback/google` and `/c/callback/stripe`, registered with Google and Stripe (already in go-live.md :210), besides the existing OAuth callbacks.

**Migration pre-check (T36):** before Task 36's migration on any hosted database, run `select count(*) from payment_settings where invoice_prefix = 'EST-'`. It must be 0.

**Deploy checks:**
- Health may flag the new hourly `state-deadlines` job once after deploy (T90).
- New cron jobs: invoice-late-fees, recurring-invoices, estimate-expiry.
- Run `seed:packs` after each pack bump.

**Hosting:**
- Off Vercel, `x-forwarded-for` must be set, or partner sign-in and referral-link limits share one bucket (T94a #3).
- Production gets its own new Supabase secret key, never the staging one.
- Rotate the staging service-role key before any real client data lands on staging (Renan, 2026-10-15).

## Summary

- **Rows:** 125.
  - open: 101, of which 5 are optional or low.
  - done-by: 7 (C08, C16, C17, C19, C68, C93, C100).
  - obsolete: 11.
  - Renan: 2 (C27, C123).
  - go-live only: 3 (C13, C28, C34).
  - Task 98: 1 (C125).
- **Parts in order:** 92-1 webhooks, 92-2 app and link hardening, 92-3 sensitive-text guards, 92-6 partner data, 92-4 money matching, 92-5 invoices and estimates, 92-8 engine, 92-9 funding deadlines, 92-12 flaky tests, 92-7 partner screens, 92-10a folders, 92-10b builder words, 92-11 documents and storage, 92-13 docs.
- **Hand-offs to Task 98:** C01, C124 (98-4e); C33 (98-1c).

## Added after the plan
| C126 | T98-1 re-review 1 (C33 ruling) | Agency HQ "x of y set up" does one "has a contact" query per client and reads switched-on workflows under the 1,000-row limit; add a per-client "has a contact" and workflow fact to `agency_hq_summary` at its next SQL change and drop the per-client reads (required before an agency nears ~50 clients) | open | Agency HQ | performance | `src/lib/hq/setup.ts`, `agency_hq_summary` | 92-8 or the next HQ SQL change |
| C127 | T92-2/3 re-review 1 n1 | Scheme link patterns in redact.ts slow on a long run of "http://" with no spaces (~1.1 s on 49 KB, TS only); cap \S* (e.g. \S{0,2048}) in both twins | open | Redaction | performance | src/lib/automation/redact.ts:16-30; SQL redact_text | 92-12 or next redact change |
| C128 | Merge 92 gate | partners.spec:792 "Send the links" focus-return flake under full-run load (new with 98-3 partner list) | open | Tests | flake | `tests/e2e/partners.spec.ts:792` | 92-12 |
| C129 | Task 100 fix 1 | partner-referrals integration: random business stamp (hex) can contain a refused word ("fee") — use digits only | open | Tests | flake | `tests/integration/partner-referrals*.test.ts` | 92-12 |
| C133 | Task 99 fix 1 | e2e loading-state 300 ms check fails at ~100% CPU (passes at 91%) — widen to a relative check or run it in its own project | open | Tests | flake | `tests/e2e/*loading*` | 92-12 |
| C134 | T92-5 re-review 1 (concerns 1, 3) | Three sends still work from their first read: the engine repeat-invoice send, "Mark as sent", `sendEstimate` — move them to the claimed row; add the test that pins the Stripe amount to the claimed row; "Mark as sent" refusal words call a cut-off Manual draft "not Manual" | open | Invoices | money/copy | `src/lib/actions/payments.ts` (markSent, sendEstimate), engine repeat send | next payments change |
| C135 | Release 4 prep | `docs/go-live.md` §11 (b) lists 17 cron jobs; staging has 23 | open | Docs | docs | `docs/go-live.md` §11 (b) | 92-13 |
| C136 | Release 4 prep | `CONNECT_EVENTS` in `src/lib/connectors/stripe/spec.ts` is unused and lacks Release 3's five customer.subscription.* events — delete it or make it the source of the notes' list | open | Payments | dead code | `src/lib/connectors/stripe/spec.ts` | 92-13 |
| C137 | Release 4 step 11 | A POST to an unmatched `/api/...` path answers **200** with the not-found HTML (Next 16, `X-Matched-Path: /_not-found`), so a provider posting to an old or wrong webhook address sees success and never retries (the old Stripe address answered 200, not the 404 the notes expected). Add `src/app/api/[...rest]/route.ts` answering 404 JSON for every method; e2e for POST/PUT/DELETE | open | Webhooks | correctness | `src/app/api/` | 92-13, before Stripe goes live |
| C138 | R4 code map (2026-10-16) | **Inbound texts are saved to `messages` but no activity row is written, so a customer's reply never shows on the contact page** (`handleInboundSms`, src/lib/connectors/sms-inbound.ts:138); GHL-polled texts the same. Write the activity (and the team.replied notice if wanted) for every inbound message | open | Messaging | correctness | `src/lib/connectors/sms-inbound.ts`, `ghl-sms/inbound.ts` | Task 102 (hotfix, next free lane) |
| C139 | Merge 92-9 gate | `invoices.spec.ts:129-132`: the "Change" menu-gone check passes before the menu opens; under load the menu opens after Escape and stays | open | Tests | flake | `tests/e2e/invoices.spec.ts:129` | 92-12 (sent to its implementer) |
| C140 | 92-12 pre-review | Under 97–100% CPU, 5 s waits right after a server action and its refresh still fail (`pipelines-tasks.spec:86,191,248`); the warm-up only removes first-build delays. Options: a longer wait after actions, or e2e on a production build (needs a test-only switch that production refuses, as the mocks have) | open (watch) | Tests | flake | `tests/e2e/*` | later |
| C141 | R4a-1 fix round 1 | GHL texting poll integration test read 600 of 1,000 texts at 87–93% CPU (the poll stops near its deadline by design); assert the next poll picks up the rest instead of one poll reading all | open | Tests | flake | GHL poll integration test | next 92-12-style sweep |
| C142 | 92-10b review/re-review, Merge R4a-1, 92-10a | Polish sweep: (a) final failures still end ", so it tries again" at `bulk.ts:30`, `signing/state.ts:58`, `load.ts:776` and the test run's "Would not send"; (b) `step.ts:838` comment uses the old step name; (c) pinned-bar `scroll-padding-bottom` 7rem keeps the 12 px margin when "Nothing to publish" shows; (d) the builder says "not a choice that is not available" for a deleted trigger where the gallery says "a trigger it no longer has"; (e) `20261017031645_conversation_list_peek.sql:2` names the old 222251 file (comment only; never edit the migration — note it in the next migration that re-creates `conversation_list`); (f) the start page's "Save it in" select reloads on every arrow key (C66 class); (g) 89 dev-server "Error: aborted" lines in design.spec page loops — check the base | open | Workflows/Docs | copy/a11y | as listed | next polish sweep |
| C143 | Merge 92-10b gate | `tests/integration/payments-subscriptions.test.ts` failed 6 tests once (232 s) under load; alone 17/17 (60 s) twice; failure text not captured. Integration runs now write the verbose reporter to a file | open (watch) | Tests | flake | payments-subscriptions int | watch |
| C144 | C134 concern 1 | A second Send that reads a draft after another send claimed it treats it as a cut-off send and sends its own message: two emails, one Stripe invoice (pre-existing). Add a claim time limit. Also (C134 review N-3): Stripe's idempotency key ages out after 24 h, so Send again a day after a lost write can make a second (never-emailed) Stripe invoice; the engine does not refuse a claimed draft whose default provider changed between tries | open | Invoices | correctness | `src/lib/payments/send.ts` claim | next payments change |
| C145 | C134 concern 2 | The engine's "Send an estimate" step sends its first read with no claim | open | Engine | money | `src/lib/automation/step.ts` estimate step → the shared claim (EN287) | next engine change |
| C146 | C134 concern 3 | `editInvoice` has no guard against changing an installment (the lines check refuses it today) | open | Invoices | correctness | `src/lib/actions/payments.ts` editInvoice | next payments change |
| C147 | C134 concern 4 | A draft whose engine Manual sends all fail stays claimed: it can be sent but not changed. Also (C134 review M-5): when a message went but recording it failed, Send and the estimate's Send let the claim go (one-off.ts:235/268, payments.ts:885/1143), so a later send can carry a different amount | open | Invoices | UX | engine Manual send let-go | next payments change |
| C148 | R4a-3 review M-1 (EN303) | Realtime DELETE events skip RLS: a crafted unfiltered subscriber on `conversations` can see deleted conversations' ids (and replica-identity columns) across agencies. Move to private broadcast channels or soft delete | open | Conversations | security (low) | Realtime publication, `conversations` deletes | before production |
| C149 | R4a-3 review M-5 | With the GIN expression index on `messages.body`, a body whose tsvector exceeds 1 MB cannot be inserted. Inbound email (R4b/R5) must cap or truncate bodies before insert | open | Messaging | correctness | inbound email path | R4b / inbound email |
| C150 | 92-11 concern 5 | An older vault removal path deletes a file's row and then calls Storage; if that call fails, the object stays in Storage with no row (pre-existing) | open | Vault | data (privacy) | older removal path in `src/lib/vault/*` | next vault change |
| C151 | 92-11 re-review N-8 | Nothing watches the vault removal backlog: add a Health check on `private.vault_removals` rows older than about 3 days (Storage failing night after night) | open | Vault | monitoring | Health checks | next Health change |
