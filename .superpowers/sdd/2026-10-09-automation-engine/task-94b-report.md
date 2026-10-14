# Task 94b report: partner portal referrals, consent and status

**Status: DONE_WITH_CONCERNS**

Lane 2, branch `feat/lane2c`, on top of fae88dc1 (Task 94a). Not pushed.

| Commit | Subject |
|---|---|
| dd8179a6 | fix(engine): partner pause keeps focus and Escape cancels; signing in again ends the older session (Task 94a review M4, M5) |
| 27e7d3ff | feat(db): partner referrals, the owner's consent and the partner's status words (Task 94b) |
| 6d9df65c | feat(engine): "Partner referral received" trigger and the funding pack's call-within-the-hour template (Task 94b) |
| 9ece318e | feat(engine): partner referrals: the refer form, the public referral link, the owner's confirmation, My referrals and the claims queue (Task 94b) |
| e6baf82a | fix(engine): a partner's referral rows line up on a phone (Task 94b design pass) |

## Step 0: first commit (Task 94a review carries)
- **StatusButton focus (WCAG 2.4.3).** Cancel, Escape and a finished pause or resume now put focus on the Pause partner or Resume partner button that is shown next. Focus never falls to the page. The e2e test checks all three paths.
- **Signing in again ends the older session.** `partner_sign_in_confirm` was re-created from its only body, in migration `20261014185822_partner_sign_in_one_session.sql`. It now deletes every session the person has, not only expired ones. Two pgTAP tests were added, so `partner_portal.test.sql` now has 66.
- **Spec wording updated** (ledger, `design/partner-portal-spec.md`):
  - §4.1 now reads "the email is sent after the answer".
  - §4.3 names the 15-minute block nuisance.
  - §4.4 adds "one live session per person".
  - §3 uses the built audit names, `partner_user_update` and `partner.user_updated`.

## Step 1: spec and mockups (written before the 94b code)
- The spec has a new **§9 "Task 94b"** with these parts:
  - Data.
  - Consent: business owners only. Email and voice only, never sms. No consent row is written on the partner's word.
  - New contact versus existing contact. An existing contact goes to the claims queue.
  - The five words and when each one shows.
  - Limits.
  - Engine.
  - Screens.
  
  §9.7 was updated afterwards to match the built staff partner page.
- **Mockups** (impeccable, Operate mode, the existing Ink and Brass world): `design/mock-partner-refer.html`, `mock-partner-referrals.html` and `mock-referral-link.html`. Their PNGs at 1440 and 390 are in `design/mocks/partners/`; the source is `design/mock-src/partners-94b.mjs`.
- **Impeccable** gave no PRODUCT.md, so I refined the incumbent world. Its interview step was not run: I am a subagent with no channel to Renan, and the brief and spec served as the direction. The detector over every changed UI file returned `[]`.

## What was built

### Database: `20261014190601_partner_referrals.sql`

**Changes to existing tables**
- `partner_programs.pipeline_keys`: defaults to `{business_funding}`.
- `partners.ref_code`: a random 16-character code. Existing partners each get their own.

**New table: `referrals`**
- Staff read it through `accessible_client_ids`. Nobody writes to it directly.
- `reject_sensitive` runs on notes.
- One partner per deal: `unique (client_id, opportunity_id)`.

**Internal functions**
- `private.partner_word`: gives one of the five words. Funded is sticky through `funded_at`. A deal outside the program pipelines reads "In review", and its stage is never named.
- `private.referral_funded`: a definer trigger on `opportunities` that sets `funded_at` the first time the deal enters a won stage of a program pipeline.
- `private.referral_consent`: writes the email and voice consent rows (`marketing`, `granted`, source `partner_referral`). The evidence is stored as JSON: version, text hash, address, browser and referral id.

**Partner-side functions (service role only)**
- `partner_referral_submit`, for both the form and the link.
  - Limits: 20 per partner per hour, counted under the partner row's lock. On the link, 5 per address per hour.
  - Matching: by email, then by phone.
  - **An existing contact is never changed.** It becomes a claim, and no email goes to it.
  - **A new contact** gets a company, a contact (tag `partner_referral`) and a deal in the first stage, with `use_of_funds` set. The partner's note becomes a note on the deal.
  - On the link, the owner's consent is written at once. On the form, the confirmation link's hash is stored and the owner email is checked by the send gate (transactional, send anyway).
  - `referral.received` is emitted with vars `partner` and `partner_code`.
- `partner_referral_owner_confirm`: one use, 14 days.
- `partner_referral_confirm_read` and `partner_referral_link_read`.
- `partner_referrals_list`: filters by the session's own partner in SQL. It returns the words, the total, this month's sent and funded counts, and the partner's link code.

**Staff function**
- `partner_claim_decide`: owners and admins only (CR007 for staff). Giving credit links the contact's newest open program deal that no referral holds yet, or makes one. It also writes the owner's consent if the owner gave it on the link. Every decision is audited as `partner.claim_approved` or `partner.claim_declined`.

**Codes, labels and catalog tests**
- PT006 has words in CODE_MESSAGES. The audit labels are added.
- The catalog tests now include `referrals`: `access.test.sql`, `rls.test.sql`, `schema.test.sql`, `sensitive_guard.test.sql`, and the describe test's migration filter (`partner_`).

### Engine
- **New trigger:** `referral.received` in `catalog.ts` (core; subjects contact and opportunity; vars `partner` and `partner_code`). It also has a trigger-picker entry ("A partner sends a referral", group Contacts), a Handshake icon, and goal words on the start page.
- **Funding pack v6 (EN64)** adds the template **"Partner referral received"**. It is installed off, like every template. Its subject is the contact, so it works for both a new deal and a claim. It has two steps:
  - "Notify the team": the assigned person, an alert in the app, naming the partner and never the owner.
  - "Create a task": "Call the business owner {{event.partner}} referred", due in 1 hour.
- **seed:packs is needed** (funding v6).

### Partner side (`src/app/(public)/partners/[code]/...`)
- **Portal header:** three new links (Home, Refer a business, My referrals). `PortalFrame` takes `code` and `current`. A new `PublicFrame` is used for the pages an owner opens.
- **Home:**
  - "Send us a business" with the primary button and "Your referral link" with Copy.
  - "Your referrals": the 5 newest, "This month: N sent, N funded", and "See all referrals".
  - Your details.
- **`/refer`** and **`/r/<ref_code>`** are server actions (`src/lib/partners/referral-actions.ts`), so they work without JavaScript.
  - A refusal shows the reason by each field and keeps every entry. Focus moves to the first field to fix.
  - Every post needs the app's Origin. The form also needs the session's CSRF token.
  - The link page has a honeypot. A paused partner's link says "This link is not active".
  - The core logic, which the integration tests drive directly, is in `src/lib/partners/referrals.ts`. The pure checks are in `referral-form.ts`: names, US phone, purpose, sensitive notes, the ticks, and the consent words and their hash.
- **`/referrals`:** search, 25 per page, a table from 768 px and stacked rows below, and an empty state.
- **`/confirm/<token>`:** the page shows only a button. The button posts to `yes/route.ts` (Origin check, one use), then the page shows "Thank you".
- **Emails:** `mail.ts` gains `sendReferralReceived` (to the partner) and `sendOwnerConfirm`. Both are plain text, go through the client's own sender after the answer, are not stored in messages, and are logged by code only.

### Staff side
- **Partners page:** a new "Referrals to check" section (the claims) with Give credit and No credit. The status line says what happened, and focus goes to the heading.
- **Partner page:**
  - The partner's referral link with Copy.
  - Their referrals: the business links to the deal or contact; the owner; how it came in; the date; the deal's real stage or the claim's state; and whether the owner agreed to be contacted.
- **Contact and deal pages:** a "Referred by <partner>" chip, linking to the partner (`components/partners/referred-by.tsx`).

## Acceptance
| # | Where proven |
|---|---|
| (1) Missing business name, owner tick or consent: refused, entries kept | unit `referral-form.test.ts`; integration; e2e (refused screenshot); pgTAP 23514 for an empty business |
| (2) No sms consent; no marketing text can go | pgTAP: send_gate refuses sms marketing before and after the confirmation; only email and voice rows are ever written; "no referral ever writes an sms consent". Integration: consents are email and voice only |
| (3) An existing contact is unchanged, shows "Received", and staff get a claim | pgTAP: contact row byte-identical, by email and by phone; e2e: claim, then Give credit |
| (4) Only the partner's own referrals, even with another id in the request | pgTAP (s1 and s2); integration; e2e (`?partner=1&partner_id=1` still lists 2) |
| (5) A won deal shows Funded and stays so after a later move | pgTAP (the member's move to won runs the definer trigger) |
| (6) A stage outside `pipeline_keys` is never shown | pgTAP: reads "In review"; the list text never contains the stage or pipeline name; a won stage there does not fund |
| (7) The 21st referral in an hour is refused | pgTAP (18 ok, then limited); link 5 per address |
| (8) Notes with an SSN-like number are refused | pgTAP CR020; unit; the action maps CR020 to the notes field |
| (9) No deal value on partner pages | pgTAP; integration; e2e: the rendered HTML has no `7654321` or `76,543`; main text has no `$`, `%`, fee, rate or stage name |

## Tests (exact counts, lane-2 stack)
| Gate | Result |
|---|---|
| `npm run test:db` | 104 files, 5138 tests, all passed. New: `partner_referrals.test.sql` 68. `partner_portal.test.sql` 66 (+2) |
| Unit (`npx vitest run`) | 205 files, 4980 tests, all passed (final run) |
| `npm run test:int` | 54 files: 524 passed, 1 failed. The failure was `connectors-stripe-connect` "invoice chaser", which timed out at 32.8 s under load; alone it passed 17/17. New: `partner-referrals.test.ts`, 5 passed |
| typecheck, lint | clean |
| `npm run build` | compiled; the 5 new partner routes are listed |
| `gen:types` | no diff (regenerated in 27e7d3ff) |
| e2e `partners.spec.ts` | 3/3 (final run after the last change; also 3/3 in two runs before it) |
| e2e `design.spec.ts` + `navigation.spec.ts` | 49/49 |
| e2e `workflows.spec.ts` | 42/42 on its second run alone |
| impeccable detector | `[]` |
| `npm run seed:packs` | 1 new pack (funding v6), 12 up to date |
| `npm run demo:reset` | done at the end |

**Flaky runs seen, none in partner code.**
- One run of all four e2e specs together had 3 failures: `navigation.spec.ts:43`, `partners.spec.ts:59` and `workflows.spec.ts:133`, with 49 tests not run because of them. Each spec passed in full when run on its own.
- In one run of `workflows.spec.ts` alone, `:1088` failed (the cardNames poll after "Move up"). The next run passed 42/42.
- In one full unit run, `proposals/what-if.test.ts` timed out at 31 s. Alone it passed 19/19, and the final full run passed.

**Tests seen failing first**
- pgTAP `partner_portal.test.sql` #63 failed before the session migration (have `{f,f}`, want `{t,f}`).
- `partner_referrals.test.sql` failed before its migration (`column "ref_code" does not exist`, 0 of 62 run).
- 9 unit tests failed before the catalog and pack change: registry, gallery, trigger-picker and content (the template test, the version 6 test and the key list). After that, gallery and goals failed until the template's words were added.
- Written after the code: `referral-form.test.ts` (one failure was in the test's own regex) and the integration test, which passed first time. To check the integration test, I disabled the Origin and CSRF checks on purpose (`false &&` in `referral-actions.ts` and `yes/route.ts`). 3 of 5 tests failed. The checks are back, and grep shows no `false &&`.
- **e2e found a real bug.** After a refused post, React's form reset put the "What are the funds for?" select back to "Choose one", so the second post failed. Fixed with a `key` on the select.

## Screenshots (built, from real e2e runs)
`design/built/94b/` in the ledger:
- Partner side:
  - `partner-home-1440.png`, `partner-home-390.png`
  - `partner-refer-1440.png`, `partner-refer-390.png`, `partner-refer-refused-390.png`
  - `partner-referrals-1440.png`, `partner-referrals-390.png`
- Owner side:
  - `referral-link-1440.png`, `referral-link-390.png`
  - `owner-confirm-390.png`
- Staff side:
  - `staff-partners-claims-1440.png`
  - `staff-partner-referrals-1440.png`, `staff-partner-referrals-390.png`

Design pass, one batched round: the copy-link spacing and wrapping were fixed, and the staff referral rows at 390 px (e6baf82a).

## Deviations
1. **The partner's "Referral received" email is sent by the portal**, through the client's own sender after the answer, not by the pack workflow. The engine's email step writes only to the run's contact, which is the business owner, never a partner. The workflow does the task and the in-app alert.
2. **The owner's confirmation email is not stored in `messages`.** It carries a live link (EN14), like the sign-in email. It is still checked by `send_gate` (transactional, send anyway, so a closed day does not hold it). The gate refuses it on a counsel hold, Do not disturb or a bounced address. Staff see "Waiting for the owner to confirm" on the partner page, and nothing on the contact timeline.
3. **The two forms are server actions, not route handlers**, so a refusal keeps the entries without JavaScript (PII never goes in the URL). Next's own Origin and host check applies, plus ours.
   - The 4 KB body cap of the sign-in routes is not applied. Server actions use Next's 1 MB cap; every field is bounded by zod and the SQL checks.
   - Integration tests drive the actions with mocked `next/headers` and `redirect`.
4. **Staff see the deal's real stage name.** The five words are what partners see. Spec §9.7 is updated.
5. **The status words come from a SQL function**, with the Approved keys (`offer_accepted`, `closing`) named in it (ponytail comment). There is no per-stage `partner_words` column, as the review had sketched.
6. **A claim stays "Received" for the partner**, whether credit was given or not, until a linked deal moves. A declined claim never shows "Not a fit".
7. **The consent rows are `marketing`.** The owner asked to hear about funding, which is a solicitation. Transactional mail needs no row.

## Concerns
- **The template is installed off.** Until someone switches on "Partner referral received", a referral makes no task and no alert for the team. The old portal always emailed the team. Two options: switch it on by default for funding clients, or add a line on the Partners page. This is a decision for Renan or the controller.
- **No platform email sender (EN207).** With no email connected, neither the partner's email nor the owner's confirmation goes out. The owner can then never confirm, so no marketing consent is recorded. Staff can still call.
- **Merge with lane 1 (95-3).** These shared files were edited and may conflict; the changes are line additions:
  - DB tests: `rls`, `access`, `schema` and `sensitive_guard` test lists.
  - CODE_MESSAGES and audit labels.
  - Engine: `catalog.ts`, `trigger-picker.ts`, `workflow-icons.tsx` and `goals.ts`.
  - Unit tests: registry, gallery, trigger-picker, content and describe.
  - `database.types.ts`: regenerate it.
  - `packs/overlays/funding.json` is now **version 6**. If lane 1 also bumps funding, renumber at the merge.
  - Only one existing function was re-created: `partner_sign_in_confirm`, which is lane 2's own.
- **Address limits depend on `x-forwarded-for`** (the existing carry to Task 92). Without that header, all link posts share one "unknown" bucket of 5 an hour. Only stored referrals count toward the link limit; refused posts are not counted.
- **The demo still has no partner program.**
- **New contacts get no owner**, so "assigned" in the template falls back to the owners and admins.

## Release notes
- Migrations to push, in this order: `20261014185822_partner_sign_in_one_session.sql`, `20261014190601_partner_referrals.sql`.
- **`npm run seed:packs` on staging** (the funding pack moves to version 6). Existing funding clients get the template only when v6 is applied to them.
- No environment changes and no cron jobs.
- Partner and owner emails need the funding client's email connection until the platform sender exists (EN207).

## Fix round 1 (review I1–I3, minors 4–8)

**Status: DONE**

| Commit | Subject |
|---|---|
| 1a241bf6 | fix(db): double opt-in on the referral link, no consent from a claim, opt-outs kept, owners and admins alerted (Task 94b review I1-I3, EN209, EN210) |
| 5007352f | fix(engine): the referral link's owner confirms by email; staff see when no confirmation went; named claim buttons; theme color; plainer copy (Task 94b review I2, I3, minors 4-7) |

**Migration `20261014203040_partner_referrals_review.sql`** re-creates, from the newest bodies (all in `20261014190601`), with grants restated:
- `private.referral_consent`: never grants a channel whose newest consent row (any purpose) is revoked, the same guard as the missed-call consent.
- `public.partner_referral_submit`:
  - A new contact keeps the confirmation hash from either source, and the send gate is asked for both.
  - A link referral writes no consent row by itself (EN210).
  - Every referral calls `private.referral_alert`.
  - The result now carries `source`.
- `public.partner_claim_decide`: writes no consent rows (I1).
- New:
  - `referrals.confirm_sent_at`.
  - `private.referral_alert`: `notification_add` for each owner and admin of the client's agency, keyed `referral:<id>:<user>`. The words name the partner and the business; the link goes to the deal, or to Partners for a claim.
  - `public.partner_referral_confirm_sent`: service role only.

**Per item**
- **I1.** Give credit writes no consent rows. An existing contact's revoked email consent stays revoked after Give credit, and the helper itself skips a revoked channel. Both have pgTAP tests.
- **I2 (EN210).** On the link, the owner gets the same server-issued, hash-only, one-use, 14-day confirmation email. Its subject is "Please confirm you want to hear from <Program>", and its body reads "You asked <Program> about funding for <business>, through a link from <partner>." Consent is written only on the button.
  - The link's thank-you page says "If you get an email from <Program>, press the button in it…".
  - A known contact still gets no email and gets a claim.
  - Spec §9.2 is updated.
- **I3 (EN209).** Every referral alerts the owners and admins in the app at once, outside any workflow. Staff and another agency get no alert, and a retry adds nothing. The words never carry the owner's email or phone (pgTAP).
  - The Partners page now says: "Every referral alerts the owners and admins here in the app. To also give the team a call task due within the hour, switch on the Partner referral received workflow." The workflow name links to Workflows.
  - Spec §9.3 and §9.6 are updated.
- **Minor 4.** The server calls `partner_referral_confirm_sent` once the confirmation email went. The partner page reads one of:
  - "Owner agreed to be contacted"
  - "Waiting for the owner to confirm" (sent)
  - "Confirmation email not sent" (no sender, gate refused, or the send failed)
  - "Already a contact: no confirmation asked" (claims)
- **Minor 5.** The claim buttons are now named "Give <partner> credit for <business>" and "No credit for <partner> on <business>".
- **Minor 6.** The Approved word and the "Referred by" chip use `text-brand-strong` on `bg-brand-soft` instead of a hard-coded color. That is oklch 0.44 on 0.962 in the light theme and 0.82 on 0.28 in the dark theme, both far above 4.5:1.
- **Minor 7.** "This updates as we work on each one." The after-send line is now "Referral sent. If we need the owner to confirm, we'll email them." (true for a known contact as well). The staff link line now reads "We email new ones a button to confirm they want to hear from you."
- **Minor 8.** Spec §9.1 now says what the code does: 16 hex characters of a v4 UUID, about 60 random bits.

**Tests (lane-2 stack)**
| Gate | Result |
|---|---|
| `npm run test:db` | 104 files, 5148 tests, all passed. `partner_referrals.test.sql`: 78 |
| Unit | 205 files, 4980 tests, all passed |
| `npm run test:int` | 54 files, 525 tests, all passed (`partner-referrals`: 5) |
| typecheck, lint | clean |
| `npm run build` | compiled |
| `gen:types` | regenerated for `confirm_sent_at` and `partner_referral_confirm_sent`, committed in 1a241bf6 |
| e2e `partners.spec.ts` + `design.spec.ts` | 43/43, then `partners.spec.ts` 3/3 again after one copy change |
| impeccable detector | `[]` |
| `npm run demo:reset` | done |

**Tests seen failing first.** With the new pgTAP file and the old functions:
- Tests 26–29 failed: the link wrote consent at once, with no owner email and no confirmation hash.
- Tests 31–33 failed: no alerts.
- The run then stopped at `private.referral_alert(...) does not exist`.

All passed after the migration. The integration and e2e expectations were changed together with the code.

**Screenshots refreshed** in `design/built/94b/`. They now show:
- the Partners page with the alert line;
- the bell with 3 alerts;
- the partner page's confirmation states;
- the new copy.

**Notes**
- The confirmation email still goes only to a new contact. For an existing contact, a link referral writes no consent at all; staff see "Already a contact: no confirmation asked".
- On the link, `owner_ip` is the submitter's address until the owner confirms; the confirm then replaces it with the confirmer's. The 5-per-address limit counts it, so a confirmed referral counts under the new address.
- Carries 2, 9 and 10 go to Task 92 (EN210).

**Release notes, added to the list above**
- Migration `20261014203040_partner_referrals_review.sql`, after the two 94b migrations.
- No pack change: funding stays at v6, and `seed:packs` is still needed once.
