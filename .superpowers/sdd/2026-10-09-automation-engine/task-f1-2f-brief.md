# Task F1-2f: portal reads 2 — the text signed, and the offer figures (LANE 1; S; review: fresh reviewer; re-review: yes)

**Why (EN702, C441, C445).** F1-5b's What you signed must offer **View** on the application's card, showing the exact text the client
signed (§13.2). F1-2d's records keep only the signed PDFs' ids, their SHA-256s, the page count and the date, so there is no text to show
(F1-2b's report). And F1-10 will draw the portal's offer cards with F1-2b's new offer figures, which the portal's offer read in
`src/lib/vault/link.ts` does not carry yet (F1-2b's concern 3). Start after Merge F1-4 (its step 5 is the page the client signs), from
the feat that holds it.

**Read first:**
- the funding spec `LEDGER\funding-f1-spec.md` revision 1.7: §12 (e-sign), §13.2 (What you signed: View shows the exact text version),
  §13.5 (what the client sees), §17.6 R5 (offer figures), §18.2's F1-2d, F1-2e and F1-2b parts, §19, §20;
- `LEDGER\task-f1-2d-report.md`, `LEDGER\task-f1-2e-report.md`, `LEDGER\task-f1-2b-report.md` (all rounds), `LEDGER\task-f1-4-report.md`
  (step 5 as built: what the page shows, `disclosureText`), `LEDGER\task-f1-5b-review.md` (I1, concern 2); rulings EN702 and carries
  C440, C441, C445 in `LEDGER\progress.md`;
- code: the signing path (`src/lib/signing/*`, the F1-2d migrations and their fix), `link_portal_view` (F1-2e, F1-2b's C440),
  `src/lib/vault/link.ts` (`PortalView`), the offers table and F1-2b's offer figure columns;
- skills: `supabase`, `supabase-postgres-best-practices`, `security-review`, `test-driven-development`.

**The bar:**
- (a) C441: at sign time, keep the exact text the client signed (the application page's text as step 5 showed it, including the boxes'
  words and `disclosureText`), as a text version tied to the signed request and its PDF's SHA-256. Never the deal's current fields.
  Never identity numbers or other secure details (§13.4): those stay in the vault and the kept text shows them masked as the page did.
  One new migration (from `npx supabase migration new funding_f1_signed_text`); definers `search_path = ''`, explicit revoke and grant.
- (b) `link_portal_view` gives each signed application its text version (or null for signatures made before this task, which then show no
  View); `PortalView` types it. A client sees only their own link's text; staff see it through the deal as today.
- (c) C445: the portal's offer read carries F1-2b's offer figures (lender fees, payoff, term text, factor rate, APR with its basis,
  holdback) as the client may see them per §13.5, never the commission or any money-grant figure.
- (d) Tests: pgTAP for the kept text (written once at sign, never changed after, refused for API roles), the view's new fields, and the
  offer read's fields and absences; unit for `link.ts`'s shaping; one mutant per rule, killed; failing first with counts.

**Scope (lane 1 only):** the migration; `src/lib/database.types.ts` (only your migration's change); the signing path's server code where
the text is kept; `src/lib/vault/link.ts`; pgTAP, unit, integration. If the text the page shows is only known in lane 2's component,
stop and hand back with what you need (do not edit lane 2).

**Out of scope:** every screen (F1-10 draws View and the offer figures; "Stopped on {date}" from C440 too); the statement reader.

**Extras at dispatch:** branch: lane 1, local `feat/automation-engine` at the head the controller names; backup
`origin/feat/lane1-f1-2f`. Gate (EN501): your own files green; test:db for your files and every funding, signing and link pgTAP file; the
WHOLE unit suite once and the funding, signing and link integration files under the lock (EN688: a game may be open; any failure rerun
alone at once; passes alone = load flake, listed; fails alone twice = red, stop and hand back); typecheck and lint clean (clear `.next`
first); gen:types only your migration. Lock, never-rules, commits, report (`task-f1-2f-report.md`, `task-f1-2f-package.diff`): exactly
as in `LEDGER\task-f1-2d-brief.md`'s "Extras at dispatch".

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.

**Added after F1-4's review (EN707):**
- **C448 (release condition: before feat goes to staging or main):** step 5 shows exactly `disclosureText` (C425), and that text tells a
  portal signer to choose "Ask for paper instead" and that "this link will stop working", but the portal has no such control or route.
  Give portal signing its own disclosure version whose words match what the portal offers (for example how to ask for paper copies and
  how to withdraw consent by contacting the business, with the business's email and phone), recorded and hashed like today's; old
  signatures keep their recorded text. If a paper request route is the better answer, stop and hand back with the choice. Lane 2 shows
  the new text (F1-10, or a small lane 2 follow-up).
- **C449:** `intake.ts` pulls `modules.ts` and `sensitive.ts` (their word lists) into every `/d/` and `/apply` browser script. Split
  what the browser needs (the schema and the notes, §11.2, §11.3) from the server-only lists so the word-list guard holds; a test that
  fails if a server-only list reaches a client module.
- **C450:** `intakePage` returns the business phone (when set), so "Too many tries" can say "call us at (phone)" per §11.5; lane 2
  uses it later.
- **C452 (from F1-4's re-review N2):** step 2 sends the page's own record for a question with no held box, so an opt-out made elsewhere
  while the page is open (the unsubscribe link, another tab, staff) can be granted again by step 2's save. `link_preferences_set`
  takes null as "leave as it is"; pgTAP for an opt-out made between page load and save. Lane 2's one-line follow-up (send null for a
  question the applicant did not touch) goes with F1-10.
