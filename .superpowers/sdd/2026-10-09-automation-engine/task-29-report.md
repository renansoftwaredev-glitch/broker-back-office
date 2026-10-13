# Task 29 report: A2P help for the client's own Twilio account

Status: DONE_WITH_CONCERNS (all built and green; the concerns are hand-offs and unverified Console addresses, below).
Checkout `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch feat/automation-engine, BASE 917ae8b. Not pushed.
Staged by path only; nothing under .superpowers/, .claude/ or .env.local staged.

## Commits
- 56ee3e2 feat(twilio): A2P form rules, the review before any fee, the content-class gate, fees and rejection codes in our words, prefill
- 2874768 feat(engine): safeGet reads a business's own page through the webhook address guard: GET, 64 KB, no redirects
- 479a365 feat(db): A2P registrations (owners and admins write the form), the onboarding deal, a2p_status_set telling the client and the agency's deal once per change
- 704b1f6 feat(twilio): A2P guided filing: the fee tick before any step, I did this with the SID read back, the owner's own status, the daily status read, Fix and resubmit, the agency A2P step
- 7a3ba70 feat(twilio): an A2P registration belongs to its Twilio account: another account starts the steps over, the same one is read back at once on Connect
- dc2914e feat(twilio): the A2P section of the Twilio card: the prefilled form with examples, the review, the fees before the one Submit, Copy buttons per Console step; staff read the status in words; the billing record's Onboarding deal
- a5f58ea test(twilio): A2P e2e: an owner fixes what the review names, sees the fees and submits once; staff read the status in words; the fees follow the chosen registration type
- 702759f fix(twilio): Submit saves what is on the screen first; a rejection entered by hand without a code can be fixed and resubmitted; blank sample boxes stay put
- 9541157 test(packs): the AI agency setup page and the template gallery read pack version 4 with the A2P status template

The brief's single commit subject was split into these parts (pc-context: commit each green part at once).

## Rulings applied
- EN123: `A2P_STEP_MODES` = console for profile, brand, service_link, campaign. No Trust Hub, BrandRegistrations or Usa2p POST code exists; only GET reads (CustomerProfiles/{BU}, Services/{MG}, a2p/BrandRegistrations/{BN}, Services/{MG}/Compliance/Usa2p/{QE}). `mode` is always 'guided'. The brief's "API mode" test is "every step is guided: … nothing is filed by API" (the mock refuses and records any POST to those paths; tests assert none). A SID the API does not return (404/403) is stored with `steps.<step>.read = false` ("entered by the owner"); the owner then sets "Twilio shows: In review / Approved / Rejected" (+ optional codes) by hand; the daily read keeps trying and takes over when a read works.
- EN124: `a2pStatus()` — PENDING/IN_REVIEW/DELETION_* → submitted (DELETION_* also gets a plain note); FAILED → rejected; SUSPENDED → suspended; approved only when brand APPROVED (+ identity VERIFIED for a sole proprietor) and campaign VERIFIED.
- EN125: `A2P_FEES` checkedOn 2026-10-12 with the ruled cents; the tick line is the brief's sentence verbatim with the figures; `feeNotes` adds the $4.50/$46 brand fee + $15 vetting, rejected-still-costs (brand fee and vetting), monthly from approval, three free brand resubmissions, free campaign edit vs $15 recreate, LVS $1.50 vs $10 standard use case, Trifecta never pays. The tick happens before any step.
- EN126: new EIN warning with Twilio's 30–90 days (from the date the owner gives; warns within 90 days); free mail a warning (30971); http → 30964 + 30892; shorteners → 30963 + 30892; HELP reply → 30890; lead generation refused only when third-party (30951).
- Carries: Deleted clients — polls skip them; a2p_status_set emits nothing for a Deleted client and nothing to a Deleted alert client (pgTAP). Re-created functions: none (send_gate not re-created). Funding/credit packs: the card (and so the section) stays hidden. 30942–30962 not resubmittable; 30915 needs a new brand; 30914/30918 "fix the brand first (… a new $15 …)". Form gained privacy URL, terms URL, links/phone boxes, brand contact email (public), opt-in ≤ 2,048, EIN normalised NN-NNNNNNN. Order: service link needs the brand approved and ≥1 number on the client's service (sole proprietor: exactly 1); campaign after it. OTP rules in words on the brand step. No hard-coded campaigns-per-brand limit. "Add to texting" follows service membership only.

## Built, file by file

### SQL
- `supabase/migrations/20261013060609_a2p.sql`
  - `public.a2p_registrations`: client_id PK (cascade), form jsonb (object, ≤ 64 KB), brand_type check, mode check, `steps` jsonb (per step {at, read}), profile/brand/campaign SIDs with Twilio shapes (BU/BN/QE), brand_status, brand_identity_status, campaign_status (unchecked text ≤ 40, so a new Twilio value never stops the read), rejection_codes text[] (≤ 50), last_error_code, fees_accepted_at, fees_accepted_by (FK set null; index, EF28), submitted_at, checked_at, created/updated_at (+ set_updated_at). RLS: select/insert/update for `admin_client_ids()` (owners and admins after MFA); grants: authenticated SELECT, INSERT (client_id, form, brand_type), UPDATE (form, brand_type); service_role full.
  - `client_billing.onboarding_opportunity_id` FK → opportunities (set null) + index (EF28).
  - `public.a2p_status_set(p_client_id, p_status, p_label) returns boolean`: definer, postgres-owned, `search_path=''`, service_role only; 22023 for an unknown status or a label outside 1–40 chars; upserts messaging_settings with `a2p_provider 'twilio'`; on a change emits `a2p.status_changed` through `private.engine_emit` in the client (subject client) and, when the agency's alert client (not Deleted) holds the client's onboarding deal, in the alert client (subject that deal, contact = the deal's contact), payload `{"match": {}, "vars": {"status_label": …}}`.
- `supabase/migrations/20261013061945_a2p_account.sql` (follow-up; the first was already committed): `a2p_registrations.twilio_account_sid` (AC shape), set when the fees are ticked.
- `supabase/tests/a2p.test.sql` (new, 39), and guards: `rls.test.sql` (fixture row per client; verbs INSERT,SELECT,UPDATE), `schema.test.sql` (grant-matrix read-only branch + description), `access.test.sql` (fixture rows A, B, C; `a2p_registrations` in `pg_temp.admin_only()`).

### TypeScript
- `src/lib/connectors/twilio/a2p-checks.ts` (no server imports; the card reads it): BRAND_TYPES and words; `A2P_STEPS`, `A2P_STEP_MODES`, `STEP_SID`; `A2P_STATUSES`, `A2P_STATUS_LABELS` (the deal field's options), `A2P_STATUS_WORDS`, `a2pStatus` (EN124); `A2P_FEES`, `dollars`, `feeLine`, `feeNotes`, `TIMELINE` (Twilio's published ranges with the date read, "not a promise"); the form: `a2pDraftSchema` (what is stored, every field optional), `formIssues` (every rule per path), `a2pFormSchema` (strict + EIN normalised), `A2P_LABELS`; `RESTRICTED` (declared or found in the texts); `reviewA2p(form, site, now)` → `A2pProblem[]`; `A2P_CODES` (59 codes in our words), `codeInfo` (unknown → "Twilio code <n>" + its page, reopens every field), `reopenFields`; `prefillFrom` (pure) and `prefillA2p(db, me)` (first location's address split when it reads "street, city, ST zip", its phone; the member's email; up to 5 send_sms bodies from published workflows with `{{business.name}}` → the name and every other value → `[brackets]`, the name prefixed and "Reply STOP to opt out." added when missing; two plain samples when none; a description, opt-in wording, HELP and STOP replies built from the name); `CONSOLE_PAGES`, `STEP_WORDS`, `stepGuide` (per step: the Console page, what to do, every value to copy).
- `src/lib/connectors/twilio/a2p.ts` (server-only): `pageText`, `readSite` (home page and privacy policy through `safeGet`; a 3xx → `{movedTo}`; `A2P_SITE_BASE_URL` test override, read at call time, unset in production), `readStep` (the four GET reads; 404/403 → not found; "not active" → asHold), `stepsOf`, `brandApproved`, `stepRefusal` (fee tick, codes, order, brand approval), `registrationStatus`, `statusLabel`, `pollA2p` (reads only steps marked done; a record not returned keeps the owner's status; saves statuses, codes, steps.read, last_error_code, checked_at; calls `a2p_status_set` unless not_started).
- `src/lib/connectors/twilio/account.ts`: the daily Twilio poll calls `pollA2p` after the stuck-text re-check (one PollSpec per provider: `pollSpec` takes the last one registered, so a second "twilio" spec would replace the account check).
- `src/lib/connectors/twilio/client.ts`: host `trusthub` (https://trusthub.twilio.com).
- `src/lib/automation/net.ts`: one internal guarded request; `createSafePost` unchanged in behaviour; `createSafeGet`/`safeGet`: GET, https:443 only, every resolved address checked, socket pinned to the checked address, 64 KB of the body as text, no redirect followed (status + Location back).
- `src/lib/actions/connections.ts` (owners and admins via `twilioAdmin`): `loadA2p` (view: form or prefill, fees, steps with guide and open/waiting/byHand, status words, rejection rows, reopen, off-service numbers after approval, timeline), `saveA2pForm` (member session write through RLS; after Twilio has it only a rejection's reopened fields change; answers the review), `submitA2p` (refuses until the fee line is ticked and the review has only warnings; records fees_accepted_at/by, the account, mode 'guided'; on a resubmittable rejection it is Fix and resubmit: review again, the failed step and later ones open again, codes cleared; a non-resubmittable code refuses in words), `markA2pStepDone` (order, SID prefix, service must be the client's own with its numbers, read back, statuses, gate 5), `setA2pStatusByHand`; Connect: another account than the registration's resets its account-bound fields (the form is kept), the same account is read back at once (Disconnect had reset gate 5).
- `src/lib/automation/catalog.ts`: trigger `a2p.status_changed` ("A2P status changed", subjects client and opportunity, `vars: ["status_label"]`).
- `packs/overlays/ai-agency.json` → version 4: template `agency_a2p_status` (trigger a2p.status_changed; set_field opportunity a2p_status "{{event.status_label}}" → create_task "A2P is {{event.status_label}}: check the next step"); the deal field's options gain "Suspended".
- UI: `src/components/a2p-form.tsx` (A2pSection: status words, note, timeline, rejection rows with Twilio's page and Fix and resubmit, the form with an example under each field, the sole-proprietor limit line verbatim, Save and check with the problem list, the fee box (tick = the fee line, notes under it) before the one Submit, then the four Console steps with Copy per value and "I did this" + SID, "Twilio shows" by hand, "Add to texting"); `twilio-card.tsx` renders it when connected; `connections-panel.tsx` + the Connections page: "Texting registration (A2P): <words>" for every member once Twilio is connected; `billing-form.tsx` + billing page: "Onboarding deal" select of the alert client's deals (newest 500, plus the linked one), or a line saying to choose the agency's alert client first; `src/lib/actions/billing.ts`: `onboarding_opportunity_id` ("" clears, left out keeps; must be a deal of the agency's alert client, else "Choose a deal from the list").

### Tests
- Unit: `tests/unit/connectors/a2p-checks.test.ts` (36, incl. the brief's named ones), `tests/unit/automation/net.test.ts` (+4 safeGet), `tests/unit/actions/billing.test.ts` (+1), `tests/unit/connectors/twilio-card.test.ts` (+1 "staff see the A2P status in words and no Submit button"), and updated guards: registry (trigger + sample), gallery (trigger sentence, AI agency templates), packs content (ai-agency v4, template shape, options = A2P_STATUS_LABELS), describe (NOT_REASONS: Twilio's APPROVED/VERIFIED/SUSPENDED, use cases, EIN).
- Integration: `tests/integration/connectors-twilio-a2p.test.ts` (15): prefill + review in words; fees before Submit = A2P_FEES; credit repair refused before any fee; every step guided (nothing filed by API); guided copy values + the poll completes; entered by the owner + status by hand; failed brand stops with reasons; rejection codes + Fix and resubmit reopens only those fields; credit-repair rejection offers no resubmit; poll emits once per change; approval unblocks gate 5 (send_gate_preview); off-service number listed after approval; the agency template writes the deal field and adds a task; reconnect same/other account; by-hand rejection without codes. After every test: no log line holds an Auth Token or the EIN. Mock (`mocks/twilio.ts`): profiles, brands, campaigns (GET only; POSTs refused and recorded), `/__site` pages. `db.ts`: `Fixture.a2pEvents`.
- E2E: `tests/e2e/a2p.spec.ts` (2, the brief's): owner connects, the form is prefilled with examples, fills the rest, sees the fees, Save and check names 30932, Submit disabled, fixes the site, Submit once → step 1 with Copy buttons and I did this, no API filing, axe clean, 375 px no sideways scroll; staff read the status in words, no buttons, no fields, no fee line. `playwright.config.ts`: `A2P_SITE_BASE_URL` = the Twilio mock.

## TDD evidence
- Unit a2p-checks: RED = could not import the module (0 ran); GREEN 34/34 first run; the EN124 status tests then RED 2 (a2pStatus missing) with registry/gallery/content RED 6 → GREEN.
- net safeGet: RED 4 failed (createSafeGet not a function) / 68 passed → GREEN 72/72.
- pgTAP a2p.test.sql: RED "column onboarding_opportunity_id … does not exist" (planned 38, ran 0) → GREEN 38/38; guards RED (rls 3, schema 1, access 4) → GREEN; follow-up column: RED test 6 (42703) → GREEN 39/39.
- Integration: RED 13/13 (loadA2p is not a function) → GREEN 13/13 first run; reconnect test RED (status not_started, wanted approved) → GREEN; the by-hand-rejection test was written after its fix (order honesty: the old `reopen` rule gave [] and would fail it).
- Billing unit: RED 1 → GREEN 23/23.
- E2E: first run failed on a real bug (the fee line did not follow the registration type chosen on screen) → fixed (fees computed from the form on screen) → 2/2.
- Order honesty: the twilio-card staff unit test and the describe NOT_REASONS were written after the code that needed them.

## Counts (one run each, after `npx supabase db reset && npm run seed:packs && npm run demo:seed`, all exit 0)

| Check | Result |
|---|---|
| `npm run test:db` | 70 files, 3946 tests, PASS |
| `npm test` | 166 files, 4418 passed |
| `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096) | 32 files, 300 passed |
| `npm run typecheck` / `npm run lint` | exit 0 / exit 0 |
| `npm run gen:types` | no diff |
| `npm run build` | success |
| whole e2e (`npx playwright test`; playwright.config.ts changed) | 269 tests: 255 passed, 3 failed, 11 did not run (17.3 m). Two failures were mine (pack version 4): settings.spec.ts:336 opened `/packs/ai-agency/3` and read "Version 3"; workflows.spec.ts:1342 counted 7 gallery templates (now 8) and the AI agency category's two names. Fixed in 9541157. The third, lenders.spec.ts:74 ("Added the agreement." status not shown), does not touch this task's code. The 11 not run were the rest of serial describes after those failures. |
| re-run: settings + workflows + lenders + a2p + twilio + connections specs | 74 passed (6.6 m) |
| `npm run demo:reset` | exit 0 (after the e2e) |

## Deviations (and why)
1. EN123 over the brief: no API steps; `mode` always 'guided'; the brief's API-mode tests became "every step is guided". `A2P_STEP_MODES` lives in `a2p-checks.ts` (client-safe) and is re-exported from `a2p.ts`.
2. `src/lib/automation/polls.ts` unchanged: the A2P read rides on Twilio's daily account poll (`pollSpec` keeps one spec per provider).
3. `reviewA2p`'s `site` pages are `string | null | { movedTo }` (the brief's `string | null` plus the redirect, so it can say "use the final address").
4. A second migration (`a2p_account`): the registration's Twilio account, needed to tell "same account again" from "another account" after a Disconnect (which clears messaging_settings' account). The first migration was already committed, so it was not edited.
5. Content-class gate: a declared list (checkboxes) and a keyword scan of the texts [A]; a false hit names the words found and says to change them. Brief codes only (plus 30940/30941/30883–30885 in A2P_CODES as not resubmittable, from verify section D).
6. Samples: every sample must name the business; at least one carries opt-out text (30893).
7. "Submitted" timing: the fee tick opens the steps; gate 5 becomes `submitted` when the brand step is marked done; `submitted_at` is when the campaign step is marked done.
8. Fix and resubmit keeps gate 5 at `rejected` until the reopened step is marked done again (Twilio still says FAILED until the Console resubmission).
9. The billing "Onboarding deal" lists the alert client's newest 500 deals (any status) plus the linked one (ponytail comment).
10. Prefill uses the acting owner or admin's email as the representative (members have no names, EN42); the pack templates are email-only, so a new client gets two plain samples.
11. `A2P_SITE_BASE_URL` (test-only, like TWILIO_BASE_URL): unset in production; when set, site reads go to that server without the address guard.

## Concerns for later tasks
- [A] `CONSOLE_PAGES` addresses (Onboarding, Services, Campaigns) are the Console's usual paths but were not on the verify list: re-check before release.
- Fees must be re-checked before each release (EN125); the card prints "Prices checked 2026-10-12".
- No per-number carrier registration status (verify row 39): "Add to texting" covers service membership only.
- Disconnect resets gate 5 (Task 27) without telling the agency's deal; a reconnect to the same account restores it and tells the deal again.
- A client that texts through GHL (sms_provider ghl) and registers on Twilio would have a2p_provider switched to 'twilio' by a2p_status_set (the card is hidden for the GHL-only packs, so not reachable today).
- The engine trims a processed event's payload to its match keys, so `{{event.status_label}}` is read from the run's vars (copied at start), as Task 6 designed.
- Lawyer packet: the content-class keyword list [A].
