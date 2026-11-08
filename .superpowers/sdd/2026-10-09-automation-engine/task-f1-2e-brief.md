# Task F1-2e: portal reads: held boxes and the file view (LANE 1; M; review: fresh reviewer; re-review: yes)

**Why (EN665, EN667, C419, EN673).** Since F1-2a, a new person's marketing and text boxes from step 1 wait in
`private.funding_intake_held_consents` until the first step-2 answer posted through the emailed link. The applicant must see
them, and be able to untick them, on step 2 and on the portal's Email and text preferences (F1-4, lane 2). That screen needs the
portal's view to return them. F1-2e is that read, nothing more. Start after Merge F1-2d (the feat that holds it).

**Read first:**
- the funding spec `LEDGER\funding-f1-spec.md` revision 1.6: the 1.6 note, §7 item 3, §11.4 (the held boxes), §13.2's footer
  item 5, §18 (migration rules), §18.2's F1-2a part (the held table), §19, §23's F1-2e row;
- rulings EN665, EN667, EN673 in `LEDGER\progress.md`;
- `supabase/migrations/20261107193227_funding_f1_intake_fix_2.sql` (the table, its grants, `link_application_answers`' confirm
  step) and `20261107211425_funding_f1_intake_fix_3.sql` (the newest submit); how other link reads take `(p_client_id,
  p_token_hash)` and re-check the link through `document_link_take` or `document_link_resolve`;
- `src/lib/vault/link.ts` (`PortalView`, `portalView`, the preferences save);
- skills: `supabase`, `supabase-postgres-best-practices`, `security-review`, `test-driven-development`.

**The bar:**
- (a) One small migration (`npx supabase migration new funding_f1_held_read`, sorting after feat's newest): a definer, service role
  only, `search_path = ''`, taking `(p_client_id, p_token_hash)` like the other link definers and re-checking the link the same way.
  It returns the link contact's held boxes for that link: channel, purpose and since (`created_at`), oldest first. It leaves out a
  held box that already has a newer consent row for that channel and purpose (unticked through preferences; step 2 skips it too,
  R2-m2), so the screen never shows a box the applicant already dropped. Never the evidence text, never another contact's or
  link's rows. A dead, expired or other client's link returns nothing and says nothing about why.
- (b) `PortalView` gains `heldBoxes: { channel: "email" | "voice" | "sms"; purpose: "marketing" | "transactional"; since: string }[]`,
  filled by `portalView` through (a); an empty list when none. No other change to the view's fields or the preferences save.
- (c) No drop definer and no new write: unticking goes through `link_preferences_set` as today (EN673).
- (d) C425's lane 1 part: the signing certificate (`src/lib/signing/pdf.ts`) words a portal signer's "Opened the document before
  signing" line so it fits reading the answers on the page (for example "Read the application on the page before signing"), only for
  a request whose first event is `portal`; every other certificate unchanged. Unit test and a mutant.

**Scope (lane 1 only):** the migration; `src/lib/database.types.ts` (only your migration's change); `src/lib/vault/link.ts`;
pgTAP; unit; one integration case in the existing link or intake integration file.

**Out of scope:** every screen and e2e file (F1-4 draws the boxes); any change to the held table, the submit or step 2.

**Tests:** pgTAP: the grant (service role only); returns this link contact's rows only; leaves out a row with a newer consent row;
nothing for a dead, expired or other client's link; no evidence column in the result. Unit: `portalView` maps the rows and gives an
empty list with none. Integration: submit with marketing and texts ticked, open the emailed link's view, see both; untick texts
through preferences, see only marketing; post step 2, see none. One mutant per rule, each killed; failing first with counts.

**Extras at dispatch:**
- **Branch.** Lane 1: in `C:\Users\Renan\Desktop\AI CRM Platform Automations`, stay on the local `feat/automation-engine` after
  `git fetch`, at the head the controller names at dispatch. Ports 553xx, app 3100. Backup `origin/feat/lane1-f1-2e`. Push only your
  backup branch: fast-forward only; never feat, main or staging; never force.
- **Gate (EN501).** No whole gate before review. Hand back with: your own files green; test:db for your file and every funding,
  vault and link pgTAP file; the WHOLE unit suite once under the lock; the funding, vault and link integration files under the lock
  (NODE_OPTIONS=--max-old-space-size=4096); typecheck and lint clean (clear `.next` before typecheck); gen:types showing only your
  migration's change. No e2e needed (no screen changes); if one is run, restore the C420 screenshots with `git checkout --`.
- **Quiet machine, lock, never-rules, commits, report:** exactly as in `LEDGER\task-f1-2d-brief.md`'s "Extras at dispatch", with
  `task-f1-2e-report.md` and `task-f1-2e-package.diff`.

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.

## Added by ruling EN677: the file view's data (F1-5b's input)

F1-5's implementer found that `portalView` lacks what the portal's file view needs (spec §13.2, §13.3, §13.5, §14.3, §17.0). The
exact list is in `LEDGER\task-f1-5-report.md` ("What is missing"). Add it to `PortalView` through the link's own checks (the token
hash re-checked like every link read), as one or more service-role definers in this task's migration or in `portalView`'s existing
reads, and nothing beyond what the client may see:
- (e) the deal's pipeline key, stage key and kind and the pipeline's stage order (for `fileStagePhase`), the deal status, whether a
  submission is accepted or funded, the count of submissions sent, the dates the stops need (application signed, all items accepted,
  first submission sent, `custom.funded_on`), and the accepted submission's lender name;
- (f) the header and specialist card: the deal owner's name, the broker profile's phone and email, the client's business hours when
  set, the logo as `/b/` shows it, and the broker profile's `privacy_policy_url` (http(s) only);
- (g) Still needed: for each item, who asked (Trifecta, or the lender's name **only once the client authorized that lender**; never
  before), its due date and item key;
- (h) What you signed: each authorization's agreed date and text version, and the application's signed date (from F1-2d's request).
**Never in the view:** another person's data, a lender the client has not authorized, staff notes, money figures the client is not
shown (commissions, Trifecta's cost), identity numbers beyond what the view already gives. pgTAP: each field present for the link's
own deal and absent for another client's or a dead link; the lender-name rule (before and after authorization) with a mutant. Unit:
the mapping. Integration: one link through each phase the demo data reaches.
- (i) C429's lane 1 part: `handOffAllowed` (`src/lib/signing/link.ts`) answers no hand-off for a `funding_application` request, and the
  `/s/[token]` signer page hides "Hand it to someone else" then (the database already refuses with SG020). Unit test and a mutant.
- (j) C430: the view also gives the client's pack key (the footer's funding preferences show only on a funding link) and the link
  contact's current email-marketing and text consent states (so the preferences form shows what is on record).
