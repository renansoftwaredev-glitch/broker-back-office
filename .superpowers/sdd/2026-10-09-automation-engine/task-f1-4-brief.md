# Task F1-4: the online application (LANE 2; M; review: fresh reviewer; re-review: yes)

**Why now (spec §23).** Lane 2's next task after F1-5b. It draws MC's screen 4: the public step 1 at `/apply/[client]`, and steps 2
to 5 inside the portal link while the application is unfinished, ending in the signing page. F1-2a (intake), F1-2d (signing), F1-2e
(held boxes) and F1-5a/F1-5b (the portal page) are merged; start from the feat that holds Merge F1-5b.

**Read first:**
- the funding spec `LEDGER\funding-f1-spec.md` revision 1.7: §10 (businesses only; texts for status only, with the opt-in words), §11
  (all of it: §11.1 the five steps, §11.2 fields and validation, §11.3 live guideline notes, §11.4 what step 1 does and the held boxes,
  §11.5 abuse guards), §12 (e-sign, the e-records line), §13.1, §13.2's unfinished-application part, §13.4 (secure details), §17.4
  (MC screen 4), §17.7, §20, §21's F1-4 lines, §23's F1-4 row and the lane table;
- `LEDGER\task-f1-5-brief.md`, `LEDGER\task-f1-5b-report.md` and `LEDGER\task-f1-5b-rereview.md` (the page as built, N1);
- rulings EN662, EN665, EN667, EN673 (4) and (5), EN684, EN696, and carries C417, C419, C425, C444 in `LEDGER\progress.md`;
- lane 1 code, read only: the intake and signing actions and definers (`funding_intake_submit`, the step answers, `link_vault_value_set`,
  the signing path), `src/lib/vault/link.ts` (`PortalView`, `heldBoxes`), `src/lib/signing/*` (`disclosureText`), `phases.ts`;
- memories: funding-offer-policy, funding-no-state-rules, three-goals, ux-priority;
- skills: `impeccable`, `accessibility`, `react-best-practices`, `test-driven-development`. AGENTS.md: this Next.js version has breaking
  changes; read `node_modules/next/dist/docs/` before writing route code.

**The bar:**
- (a) `/apply/[client]` (public): the intro and step 1 with layout and not-found; one submit, no Save and finish later (C417); the answer
  is always the same "Check your email" page, whatever happened (a new email, an email on file, a filled honeypot, a turned-off link,
  the day's limit): heading "Check your email", then "If we can continue your application, a link is on its way. It can take a few
  minutes, and it may land in spam." (EN662, EN673 (5)). No browser that submits step 1 gets a token.
- (b) Steps 2 to 5 inside the portal link while the application is unfinished, in the same layout, the route down the side at 1440
  (About you · Your business · What you need · Bank statements · Review and sign, with §17.4's hints) and five dots with "Step 2 of 5"
  at 390; one card per step with its title, one line, the questions, §11.3's notes under the answers they concern, Back and Continue;
  Save and finish later in the header on steps 2 to 5 (posts to `/d/[token]/new-link`).
- (c) C419, EN673 (4): step 2 shows the boxes held from step 1, ticked, each one the applicant can untick before step 2 confirms them;
  the portal's Email and text preferences page shows them the same way and unticks them through the preferences save. Text opt-in words
  per §10 ("Message and data rates may apply. Reply STOP to stop. Not required to apply.").
- (d) Step 4: one upload card per statement month (or "Last 3 months") and the secure details card (§13.4); nothing secret in a URL,
  log or error.
- (e) Step 5: "Application for business funding" as a page with the business and amount and Review answers; the boxes (§12) with the
  e-records line; the typed full name in a script face over a rule labelled "Signature: type your full name"; the date; the small print;
  Sign and send. C425: step 5 shows exactly `disclosureText(...)` (its SHA-256 is the recorded consent; a unit test compares them).
- (f) The staff form `FUND/apply`.
- (g) C444 (from F1-5b's re-review N1): the two checks at `tests/e2e/document-link.spec.ts:186-187` get the 20 s page-load wait, and one
  e2e step chooses an offer on the file view and checks the sentence (the redraw after choosing).
- (h) WCAG 2.2 AA (axe clean at 1440 and 390), no sideways scroll at 390, 200% text, targets 24 px and 44 px for phone actions, errors
  tied to their fields; words per §20 (no AI, tool or vendor names, no promised results, no state rules or warnings; funding offers only
  to businesses, never by text).

**Scope (lane 2 only):** `/apply/[client]` page, layout and not-found; `src/components/funding/apply/*`; the portal page's unfinished
steps (`/d/[token]` and `link-page.tsx` as far as these steps need); the portal's preferences page for the held boxes; `link-copy.ts`;
the staff form `FUND/apply`; `funding-apply.spec.ts`, `document-link.spec.ts` (C444) and `funding-portal.spec.ts` as these steps touch
them; unit tests. Screenshots of each step at 1440 and 390, the Check your email page, and the preferences page with held boxes under
`LEDGER\design\built\f1-4\`.

**Out of scope:** every lane 1 file (if a read or definer is missing, stop and hand back); the file view's revoked and application-View
parts (C440, C441: F1-10 after F1-2b); the deal page (F1-6b); Funding HQ (F1-9).

**Extras at dispatch:** branch `feat/lane2-f1-4` from `refs/remotes/origin/feat/automation-engine` (the head the controller names),
`npm ci`, db reset of the lane 2 stack and `seed:packs` (and `demo:seed` if the screenshots need it); backup `origin/feat/lane2-f1-4`.
Gate (EN501): your own files green; the WHOLE unit suite once and funding-apply, funding-portal, document-link, submissions and
authorizations specs under the lock (EN688: a game may be open; e2e `--workers=1`; any failure rerun alone at once; passes alone = load
flake, listed; fails alone = red, stop and hand back); clear `.next` before typecheck and the e2e; typecheck and lint clean; restore any
tracked file an e2e changed (C420). Lock, never-rules, commits, report (`task-f1-4-report.md`, `task-f1-4-package.diff`): exactly as in
`LEDGER\task-f1-5-brief.md`'s "Extras at dispatch".

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.
