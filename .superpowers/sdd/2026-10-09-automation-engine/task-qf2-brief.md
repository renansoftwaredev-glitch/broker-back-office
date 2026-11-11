# Task QF-2: QA-1 round 1, the Broken data items (LANE 1; M; review: fresh reviewer; re-review: yes)

**Why.** QA-1 ranked 144 findings (`LEDGER\design\qa-1\ranked.md`). Round 1, lane 1, takes the Broken items that need no product decision.
Read each item's full finding (what a user meets, cause, fix, file:line) in the findings file named, and look at its screenshots under
`LEDGER\design\qa-1\shots\`.

**Read first:** `LEDGER\design\qa-1\ranked.md`; `findings-crm.md` (C1, C2, C3), `findings-funding.md` (F2, F3, F4, F5); the funding spec
`LEDGER\funding-f1-spec.md` (§17.1 for the deal page and Mark funded, §17.2 for HQ); memories deliver-what-we-promise, funding-no-state-rules
(C:\Users\Renan\.claude\projects\C--Users-Renan-Desktop-AI-CRM-Platform\memory\); skills `supabase`, `supabase-postgres-best-practices`,
`security-review`, `test-driven-development`, `react-best-practices`. AGENTS.md: read `node_modules/next/dist/docs/` before changing route
or page code.

**The bar (each failing first):**
1. **C1, tags:** a tag typed as words ("Do not contact", "New lead", any case) is stored as the pack's key when its words match
   (`do_not_contact`, `new_lead`), on Add contact, Edit contact and Import CSV; a new tag is stored as a key too; the Tag filter finds them.
   Replace the free-text field with a picker of the client's tags (chips, type to filter, "Add new tag") on Add and Edit contact. Existing
   stored word-tags: a migration maps them to the pack's keys where the words match (count first, nothing deleted).
2. **C2, duplicates:** Add contact checks the client's contacts for the same email (its normalised key) or phone before saving and says
   "<Name> already has this email. Open their page, or add anyway." with both choices; "add anyway" saves as today.
3. **C3, demo stage clock:** the demo seed stamps each deal's stage clock from its back-dated history (run
   `private.backfill_stage_entered_at()` after the deals are seeded, as the finding says), so the board and the deal page show real days
   in stage. Check on the demo after `demo:reset`.
4. **F2, HQ link:** Funding HQ's "Open the deals" for new applications opens the Business funding pipeline at the Apply phase, as the route's
   stops do.
5. **F3, stage rail:** a lost or closed deal fills only the stages it actually passed (up to the stage it left from), never every open stage;
   screen readers hear "(done)" only on those. The rail is shared by every deal page: check a won deal, an open deal and a lost one.
6. **F4, lender agreements:** each lender's page lists only that lender's agreement files (tie the file to its lender; a migration if a
   column is needed, with existing files mapped where the record says which lender, and the rest listed under "Not tied to a lender" for
   the owner to fix, never shown on the wrong lender).
7. **F5, Mark funded:** the Mark funded panel says up front that the lender's funding confirmation is needed, holds its upload (the same
   vault upload, class Funding confirmation, on this deal), and prefills the amounts from the offer the client chose.

**Scope (lane 1 this round):** the contact actions, contact form and import page, `scripts/seed-demo.ts`, `src/lib/funding/hq.ts`,
`src/components/stage-rail.tsx`, the lender page and its data, the Mark funded panel and its action, migrations for 1 and 6, and their tests.
Lane 2 runs Task QF-1 at the same time on the sidebar, layouts, not-found pages, `globals.css`, the booking link-state, the vault log and
calendar list, the new client form, the client Home and the settings pages' headings: do not touch those files.

**Extras at dispatch:**
- **Branch:** lane 1, local `feat/automation-engine` at the head the controller names; backup `origin/feat/lane1-qf2`.
- **Gate (EN501):** own files green; db reset then `seed:packs`; test:db for the files your migrations touch; under the lock the WHOLE unit
  suite once, the integration files your changes touch, and the e2e specs your changes touch (at least `clients-contacts`, `csv-import`,
  `crm-flow`, `pipelines-tasks`, `funding-hq`, `funding-deal`, `funding-money`, `lenders`, `demo-funding`) with `--workers=1` (EN688: a
  failure is rerun alone at once; passes alone = load flake; fails alone twice = red; a setup error is not a test failure); typecheck and
  lint clean; gen:types only your migrations; `demo:seed` and `demo:reset` twice; C420 restores.
- **Screenshots** before and after for each item at 1440 and 390 under `LEDGER\design\built\qf-2\`.
- **Lock, never-rules, commits, report** (`task-qf2-report.md`, `task-qf2-package.diff`): exactly as in `LEDGER\task-f1-2d-brief.md`'s
  "Extras at dispatch". Lane 2's QF-1 may hold the lock: wait for it. QA-1's production app runs on port 3300 from `Worktrees\release-1`;
  `Worktrees\release-2` holds release/r8.1: leave both alone.

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.
