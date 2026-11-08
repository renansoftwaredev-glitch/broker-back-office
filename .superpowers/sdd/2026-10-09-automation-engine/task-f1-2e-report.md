# Task F1-2e report: portal reads, the held boxes and the file view (lane 1)

**Lane 1**, `C:\Users\Renan\Desktop\AI CRM Platform Automations`, local `feat/automation-engine`. Base 3f76b3b1 (the controller's ledger
commit 84360ea7 landed on the branch while I worked; my two commits sit on it). Backup `origin/feat/lane1-f1-2e` = 1609f72a (new branch, pushed after the gate; no open failure).

## Commits

| Hash | Subject |
|---|---|
| 346a9946 | test(funding): F1-2e failing first: the portal's held boxes and file view, read by the token's hash; C425's portal line; C429's hand-off |
| 1609f72a | feat(funding): F1-2e portal reads: the held boxes and the file view, by the token's hash; C425's portal certificate line; C429 no hand-off |

Package: `task-f1-2e-package.diff` (`git diff 3f76b3b1..HEAD`, excluding `.superpowers` and `.claude`): 10 files, +764 -11.

## The migration (`20261108083845_funding_f1_held_read.sql`, made with `npx supabase migration new`, sorts after feat's newest 20261108033508)

All new; nothing re-created, nothing written, no grant on the held table changed.

| Function | What |
|---|---|
| `public.link_held_boxes(p_client_id bigint, p_token_hash bytea) returns table (channel, purpose, since)` | (a) service role only; `language sql stable security definer set search_path = ''`; joins `private.document_link_by_token` (the one check: not turned off, own hash within 14 days or a live token row, this client's), so a dead, expired or other client's link returns no rows. Rows of `private.funding_intake_held_consents` with this link's id **and** this link's contact, oldest first (`created_at, id`); a row is left out when a `consents` row for the same contact, channel and purpose was captured at or after it was held (`captured_at >= created_at`, the same test step 2 uses, R2-m2). Result columns: channel, purpose, since. No evidence, no id. |
| `public.link_portal_view(p_client_id bigint, p_token_hash bytea) returns jsonb` | (e) to (h), (j): the same form (plpgsql, stable definer, `search_path = ''`, service role only); null for a dead link. Keys, and only these: `pack`, `consents` {`email_marketing`, `texts`: newest row's status and since}, `specialist` {`name` (deal owner's `full_name`, never the sign-in address), `phone`, `email` (broker profile), `hours` (weekday, opens, closes as HH:MM, ordered)}, `logo_url` (as `/b/`: `payment_settings.logo_url` matching `^https://\S+$`), `privacy_url` (`^https?://\S+$` only), `file` (null unless the deal is still the link contact's: pipeline key, stage {key, kind}, stage_order [{key, kind}] by position, status, accepted, accepted_lender, sent, first_sent_at, signed_at, items_accepted_at, funded_on), `items` (the link's `document` and `stip` requests by position: request_id, item_key, due_on (the stip's), lender, from_lender), `signed` (each `done` authorization request on the link with its granted authorization of this contact: request_id, agreed_at (`captured_at`), version (the text's)). |
| `private.link_lender_name(p_client_id, p_contact_id, p_lender_id) returns text` | The lender rule: the name only when this contact has a data-sharing grant in force covering that lender, exactly as `package_check` decides it can be sent the file (by id; by name in a grant naming no ids; by its class in words), through `private.authorization_in_force` (so a later revocation withdraws it). No API role. |

Choices inside `link_portal_view` (each tested):
- **Lender hub:** without `lender_hub` on the plan the submission facts read as none (accepted false, sent 0, no dates, no lender names), as the link's offers already do (PL17). `from_lender` still says a lender asked.
- **signed_at:** the earliest `signed_at` of a `funding_application` request of the deal for the link's contact whose signer row is that contact and signed (F1-2d: only the applicant's own signature ends the step).
- **items_accepted_at:** over the link's own `document`, `stip` and `authorization` requests (the kinds the deal page counts), set only when there is at least one and every one is accepted or done: the newest `updated_at` among them.
- **sent / first_sent_at:** submissions of the deal with `submitted_at` (a packaged one is not sent).
- **accepted / accepted_lender:** a submission `accepted` or `funded`; the newest one's lender, through the lender rule.
- **funded_on:** `custom.funded_on` only when it is a `YYYY-MM-DD` date.

## Bar items

| Item | Where |
|---|---|
| (a) the held read | `link_held_boxes` above. |
| (b) `PortalView.heldBoxes` | `src/lib/vault/link.ts`: `heldBoxes: { channel; purpose; since }[]`, filled from `link_held_boxes`, `[]` with none. `portalView` now takes the token (`portalView(db, link, token)`) and sends only `tokenHash(token)`; the existing fields and the preferences save are unchanged. |
| (c) no drop definer, no new write | None added; `link_preferences_set` untouched. The integration case unticks texts through the `/preferences` route. |
| (d) C425 | `src/lib/signing/pdf.ts` `certificateLines`: when the signer's first event is `portal`, the line reads "Read the application on the page before signing" (the brief's example words) in place of "Opened the document before signing: …"; every other certificate unchanged (a `portal` event that is not the first changes nothing). |
| (e) the route's facts | `PortalView.file` (`PortalFile`): pipeline, stage, stageOrder, status, accepted, acceptedLender, sent, firstSentAt, signedAt, itemsAcceptedAt, fundedOn. |
| (f) header and specialist card | `PortalView.specialist` {name, phone, email, hours: `HoursRange[]`}, `logoUrl`, `privacyUrl`. |
| (g) still needed | `PortalView.items`: requestId (joins `linkView.documents`), itemKey, dueOn, lender (only once authorized), fromLender. |
| (h) what you signed | `PortalView.signed` {requestId (joins `linkView.authorizations`), agreedAt, version}; the application's date is `file.signedAt`. |
| (i) C429 | `src/lib/signing/link.ts` `handOffAllowed` reads `purpose` and answers `"application"` for a `funding_application` request; the `/s/[token]` page shows its hand-off block only for `"ok"` (and a line for partner and used), so it shows nothing then. Page unchanged. |
| (j) C430 | `PortalView.pack` (the client's pack key) and `PortalView.consents` {emailMarketing, texts}: the newest row of each, status and since, or null. |

## Tests (exact counts)

Gate (EN501, no whole gate): lock taken 08:58:04Z (noclobber, holder line) after lane 2 released it; CPU 22% over a minute, no game running.
Released 09:01:02Z. No e2e run (no screen changed), so no C420 screenshots to restore.
- **test:db**, every funding, vault and link pgTAP file (15 files, mine included): **1,305 tests, PASS**.
- **Whole unit suite**, once, under the lock: **415 files, 9,776 passed, 0 failed**.
- **Integration** under the lock (`NODE_OPTIONS=--max-old-space-size=4096`): document-link, funding-hq-files, funding-intake, funding-money,
  funding-signing, vault, and the seven signing files (C425 and C429 touch signing): **13 files, 86 passed, 0 failed**.
- **Typecheck** (`.next` cleared): exit 0. **Lint:** 0 errors, 2 warnings (the two untracked `.superpowers` mock files, as before).
- **gen:types:** only my two functions (`link_held_boxes`, `link_portal_view`, +8 lines); a second run after the gate shows no diff.
- The migration was applied with `npx supabase migration up --local` on the lane 1 stack (no db reset).

**Failing first** (tests committed in 346a9946 before any implementation):
- pgTAP `funding_f1_reads.test.sql`: planned 49, ran 0 (`link_held_boxes` does not exist).
- Unit (`tests/unit/vault/link.test.ts`, `tests/unit/signing/pdf.test.ts`, new `tests/unit/signing/hand-off.test.ts`): 3 files failed; 5 failed, 59 passed (64).
- Integration `funding-intake.test.ts` (the migration applied, `link.ts` as at 3f76b3b1): 2 failed, 10 passed (12).

**After:** pgTAP `funding_f1_reads` 49/49; those 3 unit files 64/64; `funding-intake.test.ts` 12/12.

## Mutants (one per rule; each run in a rolled-back transaction or on a copy restored after; all killed)

SQL (the whole migration re-created with one change, then the pgTAP file, inside one transaction that rolls back):

| # | Mutant | Killed by (failed of 49) |
|---|---|---|
| S1 | held: any link of the contact | 4 |
| S2 | held: a newer consent row ignored | 2 |
| S3 | held: any consent row, however old, drops the box | 4 |
| S4 | held: newest first | 3 |
| S5 | held: the link found by its hash alone (no turn-off, expiry or client check) | 2 |
| S6 | view: the same | 3 |
| S7 | view granted to members | 1 |
| S8 | a lender named with no grant | 7 |
| S9 | the class grant ignored | 2 |
| S10 | the name grant (no ids) ignored | 1 |
| S11 | any contact's grant names the lender | 3 |
| S12 | the lender hub ignored | 1 |
| S13 | a deal moved to another contact still shown | 1 |
| S14 | items accepted: the first date, not the last | 2 |
| S15 | items accepted: any, not all | 2 |
| S16 | sent counts the packaged one | 1 |
| S17 | signed date from the request's creation | 1 |
| S18 | texts on record: the oldest row | 1 |
| S19 | the owner's sign-in address as the name | 2 |
| S20 | the privacy link unchecked | 1 |
| S21 | from_lender always false | 2 |
| S22 | funded_on unchecked | 1 |
| S23 | the agreed date from the request | 1 |
| S24 | the text version not read | 1 |
| S25 | stage order by id | 1 |
| S26 | another link's items | 1 |

TypeScript (the file changed, the unit file run, the file restored):

| # | Mutant | Killed by |
|---|---|---|
| T1 | the held read sends the token, not its hash | link.test (1 failed of 24) |
| T2 | the held boxes dropped | link.test |
| T3 | firstSentAt read from the signed date | link.test |
| T4 | fromLender taken from the name (survived first; I added an unauthorized lender's item to the unit fixture, then killed) | link.test |
| T5 | a failed file read ignored | link.test |
| T6 | the two consents swapped | link.test |
| T7 | C425: any portal event, not the first | pdf.test (1 of 38) |
| T8 | C425: the old line for a portal signer | pdf.test |
| T9 | C429: purpose not read | hand-off.test (1 of 2) |

Not killable, kept on purpose: the `logo_url ~ '^https://\S+$'` filter (the table's own check already refuses any other logo; it mirrors `/b/`'s read).

## Concerns

1. **The voice-marketing held box cannot be unticked (affects F1-4 and C419; needs a ruling).** Step 1's "Send me other funding options by email
   or phone" holds two boxes, email marketing and voice marketing. `link_preferences_set` saves email marketing and texts only, so an applicant
   who unticks that box on step 2 or in preferences revokes email marketing, while the voice-marketing box stays held and the first step 2 confirms
   it as a granted consent. Bar (c) forbids a new write here, so I changed nothing. The integration case shows it: after a preferences save,
   `heldBoxes` is `["voice:marketing"]`. Possible fixes: `link_preferences_set`'s email-marketing choice also writes voice marketing (the box
   covers both), or the held read pairs the two.
2. **`portalView` takes the token now.** Lane 2's F1-5a `page.tsx` calls `portalView(db, link)`, so whichever merges second needs
   `portalView(db, link, token)` (one line; typecheck catches it).
3. **The deal page's "application signed" (F1-6a `facts.ts`) reads an `application` authorization in force, while F1-2d's signing writes none.**
   For an online applicant, the portal (`file.signedAt`, from the signing request) and the deal page can disagree on Apply. F1-6b's.
4. **The lender rule counts class grants** (as `package_check` does). The online application asks a class grant, so every lender of that class
   is named on the portal once a stip or an accepted submission comes from it. Requiring a grant by id or name would name no lender for any
   online applicant.
5. **`items_accepted_at` counts this link's items only** (the deal page counts every live link of the deal). The portal shows this link's items.
6. **`signed` lists a permission given and later revoked** (its agreed date stays true). F1-5b may want a revoked flag; not in the brief.
7. **The specialist's name comes from `raw_user_meta_data.full_name`**, as other customer pages read names: display only, never access.

## Fix round 1 (EN684; task-f1-2e-review.md I1, M1, M2)

Same implementer, lane 1, from 1609f72a. One new migration; 20261108083845 untouched. M3 and M4 go to F1-5b's brief (C434), no code.

**Commits**

| Hash | Subject |
|---|---|
| 423c6d25 | test(funding): F1-2e fix round 1 (EN684) failing first: a no to other funding options covers the calls box held; M1's privacy fixtures; M2's words |
| 0a1613b5 | fix(funding): F1-2e fix round 1 (EN684): a no to other funding options also revokes the calls box held for the link (I1); "Shown" (M2) |

Backup `origin/feat/lane1-f1-2e` fast-forwarded 1609f72a..0a1613b5. Package: `task-f1-2e-package-fix-1.diff` (1609f72a..HEAD without
`.superpowers` and `.claude`): 6 files, +135 -22.

**I1.** `20261108091750_funding_f1_held_read_fix.sql` re-creates `public.link_preferences_set` from its only body
(`20261107135809_funding_f1_intake.sql:1086-1107`; a grep of every migration confirms no later one re-created it). It keeps the same
signature, guards (`document_link_take`, the null check, "write only when the newest row says otherwise") and grants (service role only,
`search_path ''`). The loop gains the review's third row: a "no" to email marketing also writes `voice marketing revoked` (source portal),
only while a voice-marketing box is held for this link and its contact. The newer row takes the box off `link_held_boxes`, and step 2 leaves
it. A "yes", or a link holding no calls box, writes no calls row.

Old expectations corrected:
- `funding_f1_intake.test.sql:566`: Pia's case now expects `voice:marketing:revoked:portal`, with a new label.
- `funding-intake.test.ts:257-258`: the comment of the "yes" case now says a yes leaves the calls box held until step 2. Its expectation at
  `:269` (`voice:marketing:granted:online application` after step 2) stays true: that person said yes. I kept it.

**M1.** New `funding_f1_reads.test.sql` fixtures, each of which makes one of the three "never another person's data" rules fail without it:
- Ann's email-marketing "no" (1 hour ago) is newer than Dee's grant; and a new check, made before Dee's save, that Dee's texts on record
  are her own (Ann's text consent is newer).
- Ann's held row on Dee's link. I first made it an email box, and the mutant survived: Ann's newer email "no" hid the row through the
  consent filter. It is now a calls box, a channel Ann has no consent row for, and the mutant is killed.
- A done request on Dee's link that points at Ann's own privacy-notice grant.

**M2.** `src/lib/signing/pdf.ts`: the portal line reads "Shown the application on the page before signing".

**Tests (exact counts)**
- **Failing first** (423c6d25, before the fix):
  - pgTAP `funding_f1_reads`: 2 failed of 59. `funding_f1_intake`: 1 failed of 195.
  - Unit `pdf.test.ts`: 1 failed, 37 passed (38).
  - Integration `funding-intake`: 1 failed, 12 passed (13).
  - The M1 fixtures pass on today's code by design. Their failing-first evidence is the mutants below.
- **After:**
  - `funding_f1_reads` 59/59; `funding_f1_intake` 195/195.
  - `pdf.test.ts` 38/38; `funding-intake` 13/13. Its new Ivy case: a "no" leaves an empty held list, and after step 2 the rows are
    email revoked, texts granted and voice revoked, all from the portal, with no calls grant.
- **Gate:** lane 2's Merge F1-5a gate held the lock from 09:01 to 10:40Z, and I waited. I took the lock at 10:41:24Z (noclobber, holder
  line), with CPU at 24.5% over a minute and no game running, and released it at 10:44:33Z.
  - test:db over 15 funding, vault and link files: **1,315 PASS**.
  - Whole unit suite: **415 files, 9,776/9,776**.
  - Integration, 13 files (funding, vault, link and signing): **87/87**.
  - Typecheck exit 0 (`.next` cleared). Lint: 0 errors, the 2 known warnings in the untracked mocks.
  - gen:types: no diff (the signature is unchanged).
  - No e2e run. The migration was applied with `migration up --local`.

**Mutants.** Each runs in a rolled-back transaction against both pgTAP files. All killed. The first round's 26 were re-run on the new
fixtures and all are still killed.

| # | Mutant | Killed by |
|---|---|---|
| S27 | consents on record: any contact's (both reads) | reads, 3 failed |
| S27b | texts on record: any contact's | reads, 1 failed (the new check before the save) |
| S28 | held: another contact's row on this link | reads, 3 failed (after the fixture change above) |
| S29 | signed: another contact's grant | reads, 1 failed |
| F1 | I1: voice revoked on every no, held or not | reads, 3 failed; intake, 1 failed |
| F2 | I1: voice revoked on a yes too | reads, 1 failed (Dee's yes) |
| F3 | I1: the held check keyed on the contact only, not the link | reads, 3 failed (Pia's second link, Ann) |
| F4 | I1 undone: the old body | reads, 2 failed; intake, 1 failed |
| T7, T8 | C425/M2 words: any portal event; the old line | pdf.test, 1 failed each |

**Notes for later briefs (as the review proposes; not code here).**
- F1-4: the box shows ticked while email or voice marketing is held, or while email marketing is granted on record.
- A "yes" saves email marketing at once and leaves voice held until step 2.
- The save takes both answers, so unticking one box saves the other box's answer at once.
- Spec §11.4 item 3 could gain one sentence: unticking the box saves a revoked row for both channels it held.
