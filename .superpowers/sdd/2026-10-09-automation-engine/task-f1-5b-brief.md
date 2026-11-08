# Task F1-5b: the client's file view (LANE 2; M; review: fresh reviewer; re-review: yes)

**Why now (EN677).** F1-5a drew the portal's first pieces; F1-2e gave `portalView` the file view's data (`file`, `specialist`,
`logoUrl`, `privacyUrl`, `items`, `signed`, `pack`, `consents`, `heldBoxes`). F1-5b draws MC's screen 3: the file view a client sees
once the application is signed. Start after Merge F1-2e and Merge F1-7b, from the feat that holds both.

**Read first:**
- `LEDGER\task-f1-5-brief.md` (bar (a) is this task; its Read first, Scope and Extras apply here unless this brief says otherwise),
  `LEDGER\task-f1-5a-report.md`, `LEDGER\task-f1-5a-review.md`, `LEDGER\task-f1-2e-report.md` (the view's fields as built);
- rulings EN677, EN682, EN684 and carries C431, C434 in `LEDGER\progress.md`;
- the spec revision 1.7: §13.2 (what the portal shows, top to bottom), §13.3 (status words, records first), §13.5, §13.6, §14.3,
  §17.0 (`clientPhase`, five stops, no "passed" on the portal), §17.3, §17.6, §17.7, §20; §23's F1-5b row;
- lane 1 code, read only: `src/lib/vault/link.ts` (`PortalView`), `src/lib/funding/phases.ts` (`clientPhase`, `CLIENT_STOPS`,
  `clientStopWords`, `fileStagePhase`).

**The bar:**
- (a) Once the application is signed, `/d/[token]` shows §13.2 top to bottom: header (the business name and logo), the sentence from
  §13.3's status words with the specialist card (name, "Your funding specialist", phone, email, hours when set), the client's route
  (five stops, "You are here", a stop behind it done with its words and date; no "passed"), the sections current phase first (Your
  offers with "Choosing here tells us your pick…" per §13.2, Still needed titled by who asked: "We still need" for Trifecta's items, the
  lender's name only when the view gives it, with due dates and helper lines; What you signed with View showing the exact text version;
  the closing line using F1-5a's `receivedLine`), and the footer with the privacy link (`privacyUrl`).
- (b) C431: the footer's funding question and Close my file show only on a funding link (`pack`); Close my file only on an open deal.
- (c) C434: the "Documents in" stop never loses its date once reached (do not show a date that moves backwards; if the view's
  `itemsAcceptedAt` cannot give a stable date, show the stop done without a date and say so in the report); a permission later
  revoked shows as stopped in What you signed, never as in force.
- (d) The preferences form shows what is on record (`consents`) as the starting answer; the held boxes stay F1-4's (EN673 (4)).
- (e) Every lost or closed file reads per §13.3, with "Questions? Call us at …" from the specialist phone.
- (f) The unfinished application keeps today's page (F1-4 rebuilds it); the empty link and dead link stay as F1-5a built them.
- (g) WCAG 2.2 AA (axe clean at 1440 and 390), no sideways scroll at 390, 200% text, chips with words, targets 24 and 44 px; words per
  §20 (no AI, tool or vendor names, no promised results, no state rules or warnings; funding offers only to businesses, never by text).
- (h) Pure pieces (section order by phase, status words, stop states and dates) in `src/lib/funding/portal.ts` with unit tests.

**Scope (lane 2 only):** the `/d/[token]` page, layout, not-found and error; `src/components/funding/link-page.tsx`, `portal-footer.tsx`
and new portal components; `src/lib/funding/portal.ts`; `src/lib/funding/link-copy.ts`; e2e `funding-portal.spec.ts`,
`document-link.spec.ts`; unit tests. Screenshots of the file view at each phase the demo or a fixture reaches (Documents, Lenders,
Offers, Funded, a lost file) at 1440 and 390 under `LEDGER\design\built\f1-5b\`.

**Out of scope:** every lane 1 file (if the view lacks something, stop and hand back); the application steps and held boxes (F1-4);
the deal page (F1-6b).

**Extras at dispatch:** branch `feat/lane2-f1-5b` from `refs/remotes/origin/feat/automation-engine` (the head the controller names),
`npm ci`, db reset of the lane 2 stack and `seed:packs` (and `demo:seed` if the screenshots need demo files); backup
`origin/feat/lane2-f1-5b`. Gate (EN501): your own files green; the WHOLE unit suite once and funding-portal, document-link, submissions,
funding-money and authorizations specs under the lock on a quiet machine; clear `.next` before typecheck and the e2e; typecheck and lint
clean; restore any tracked file an e2e changed (C420). Lock, quiet machine, never-rules, commits, report (`task-f1-5b-report.md`,
`task-f1-5b-package.diff`): exactly as in `LEDGER\task-f1-5-brief.md`'s "Extras at dispatch".

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.

**Added at dispatch (C436, from the F1-7b review, lane 2's own files):** (1) M1: the consent card's opt-out buttons
(`src/components/funding/consent-opt-outs.tsx:85`) are disabled while an opt-out runs, or `Modal` reopens itself when the browser
closes it while busy, so a second Escape in Chrome can never let a second opt-out start or route the first one's refusal or success
into the wrong dialog; a unit or e2e test shows it. (2) M2: `consent-card.tsx:103-105` draws the Revoke area and its status line only
while the permission is in force (no empty 8 px gap on a revoked one). Details in `LEDGER\task-f1-7b-review.md`.
