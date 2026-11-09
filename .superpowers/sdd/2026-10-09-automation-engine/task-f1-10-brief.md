# Task F1-10: HQ and portal follow-ups (LANE 2; S grown to M; review: fresh reviewer; re-review: yes)

**Why (spec §23, plus the carries that landed on it).** The last screens that wait on lane 1 data: Funding HQ's "numbers waiting to be
confirmed" card (F1-3b's data), and the portal's pieces that F1-2b, F1-3b and F1-2f made possible. **Two items are release conditions:
C440 and C448 must be on feat before anything goes to staging or main.** Start after Merge F1-6b and Merge F1-2f, from the feat that
holds them.

**Read first:**
- the funding spec `LEDGER\funding-f1-spec.md` revision 1.7: §12 (e-sign), §13.2, §13.3, §13.5 (what the client sees), §16.4, §17.2,
  §17.3, §17.4 (step 5), §17.6 (R5), §17.7, §20, §21's F1-10 lines, §23's F1-10 row and the lane table;
- `LEDGER\task-f1-2f-report.md` (the kept signed text, the offer read's new fields, the portal disclosure version and its words, the
  preferences null rule), `LEDGER\task-f1-2b-report.md` (C440's `stopped_at`), `LEDGER\task-f1-3b-report.md` (hq.ts's figures-waiting
  item), `LEDGER\task-f1-5b-review.md` (I1, concern 2), `LEDGER\task-f1-4-review.md` (I2, N2); rulings EN702, EN707, EN710 and carries
  C440, C441, C445, C448, C452 in `LEDGER\progress.md`;
- lane 1 code, read only: `src/lib/vault/link.ts` (`PortalView` as F1-2f left it), `hq.ts`, the signing words (`disclosureText` and the
  portal version);
- skills: `impeccable`, `accessibility`, `react-best-practices`, `test-driven-development`. AGENTS.md: read
  `node_modules/next/dist/docs/` before writing route code.

**The bar:**
- (a) Funding HQ's "numbers waiting to be confirmed" card (§17.2 item 3) from hq.ts's item, one action (open the deal's Review).
- (b) The portal's offer cards with the new offer figures (C445), number over text with "as stated", as the client may see them (§13.5);
  never a commission or money-grant figure.
- (c) The portal's closing line on the reader's read date where §13.3 says so.
- (d) **C440 (release condition):** What you signed shows a permission that stopped as "Stopped on {date}" from `stopped_at`, never as in
  force; a test for granted, revoked, and revoked-then-granted again.
- (e) **C441:** the application's card in What you signed offers View with the exact text the client signed (from F1-2f), and no View for
  signatures made before F1-2f (say nothing false about them).
- (f) **C448 (release condition):** step 5 and the portal's signing show F1-2f's portal disclosure version, exactly (its hash is the
  recorded consent; a unit test and an e2e compare them), so no screen promises a control the portal lacks.
- (g) **C452:** step 2 sends null (leave as it is) for a question the applicant did not touch, so an opt-out made elsewhere while the page
  was open stands; an e2e step for it.
- (h) WCAG 2.2 AA (axe clean at 1440 and 390), no sideways scroll at 390, 200% text, targets; words per §20 (no AI, tool or vendor names,
  no promised results, no state rules; funding offers only to businesses, never by text).

**Scope (lane 2 only):** Funding HQ's components; the portal page, `link-page.tsx`, `portal-file.tsx`, `portal.ts`, `link-copy.ts`; the
apply step components for (f) and (g); `funding-portal.spec.ts`, `funding-apply.spec.ts`, `funding-hq.spec.ts`, `document-link.spec.ts`;
unit tests. Screenshots under `LEDGER\design\built\f1-10\`.

**Out of scope:** every lane 1 file (if a read lacks something, stop and hand back).

**Extras at dispatch:** branch `feat/lane2-f1-10` from `refs/remotes/origin/feat/automation-engine` (the head the controller names),
`npm ci`, db reset, `seed:packs`, `demo:seed`; backup `origin/feat/lane2-f1-10`. Gate (EN501): your own files green; the WHOLE unit suite
once and funding-portal, funding-apply, funding-hq, document-link, submissions and authorizations specs under the lock (EN688: a game may
be open; e2e `--workers=1`; a failure rerun alone at once; passes alone = load flake, listed; fails alone twice = red, stop and hand back;
a setup error is not a test failure); clear `.next` before typecheck and the e2e; typecheck and lint clean; C420 restores. Lock,
never-rules, commits, report (`task-f1-10-report.md`, `task-f1-10-package.diff`): exactly as in `LEDGER\task-f1-5-brief.md`'s "Extras at
dispatch".

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.

**Added (C458, from F1-9's re-review R1):** an e2e step on Funding HQ's no-hub page signed in as a member without the money grant,
checking no funded dollar reaches the HTML or the RSC payload (today only an owner signs in there, so a `money={true}` mutant survives).

**Added (EN724):**
- **C460 (release condition: before feat goes to staging or main):** step 5 never shows the certification sentence ("…true and complete
  to the best of my knowledge.") or the owners and identity lines that the signed PDF carries, so a signer agrees to words the page did
  not show. Step 5 shows them as the PDF does (identity numbers masked as the page masks them), and View (C441) then shows nothing the
  page did not. A unit test compares the page's lines with the kept text's.
- **C462:** "number over text" on the portal's offer cards: pair `OfferView.stated` (F1-2f) with the existing display rows by label, or
  stop and hand back if lane 1 must give the raw text fields.

**Added (EN729):** F1-6b's concern 8 (a React key warning naming `LenderMatchPanel` in the dev log, F1-6a's code) and, after F1-2g, the
deal page's contact line reads Do not disturb from F1-1's loader (one line). Start after Merge F1-2g as well.

**Added (EN731, from F1-6b's re-review):**
- **C464 (release condition):** the deal page's lender conditions use F1-2g's one-approval action, so several conditions asked together make
  one link and one email chain that counts the real items (as I3 did for catalogue items).
- **N4:** after all six numbers are confirmed, a later read that changes no number must not bring back every cross-file flag and leave
  Review amber with only Correct to press.
- **M2 (remaining):** a corrected number shows "Changed" after Read again only when the new read truly differs.

**Added (EN740, named one-time exception, required):** C467: `tests/e2e/calls-transcripts.spec.ts:87` gets a budget that covers its setup
plus one full 20 s summary poll (for example `test.setTimeout(90_000)`), and its wait for the "AI summary" heading gets its own timeout
of at least 45 s; nothing else in that file. C468 (optional, same exception): `plans.spec.ts` and `proposals.spec.ts` clean up their
extra agency in an `afterAll` that runs even when `beforeAll` times out.
