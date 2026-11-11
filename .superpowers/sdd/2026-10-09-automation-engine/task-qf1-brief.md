# Task QF-1: QA-1 round 1, the shell and the looks (LANE 2; M; review: fresh reviewer; re-review: yes)

**Why.** QA-1 (Renan, 2026-11-11: "make sure everything works the way it should, looks great, and the ease of use is simple") ranked
144 findings (`LEDGER\design\qa-1\ranked.md`). Round 1, lane 2, takes the shell and look items that need no product decision. Read each
item's full finding (what a user meets, cause, fix, file:line) in the findings file named.

**Read first:** `LEDGER\design\qa-1\ranked.md`; `findings-agency.md` (G1 to G5, G19, G20, G24, G25), `findings-crm.md` (C6, C16, C22),
`findings-automate.md` (A12, A20, A25), `findings-funding.md` (F36); the screenshots they cite under `LEDGER\design\qa-1\shots\`; memories
deliver-what-we-promise and ux-priority (C:\Users\Renan\.claude\projects\C--Users-Renan-Desktop-AI-CRM-Platform\memory\); skills
`impeccable`, `accessibility`, `react-best-practices`, `test-driven-development`. AGENTS.md: read `node_modules/next/dist/docs/` before
adding `not-found.tsx` files or changing layouts.

**The bar (each with a test that fails first where a test can; e2e where it is about layout):**
1. **G1 = C6:** when the address names a client the user cannot see (after the one refresh the sidebar already asks for), the sidebar draws
   the agency menu, not that client's 12 dead links; the not-found page then says the user has no access to that client and who to ask.
2. **G2 = C16:** an app not-found page inside the shell (`src/app/(app)/not-found.tsx`: the page header "We could not find that page", one
   sentence, buttons to Agency HQ and Clients, right in light and dark) and a root `src/app/not-found.tsx` with the logo for pages outside
   the shell (for example `/partners/<unknown>`). Keep the public token pages' own not-found pages.
3. **G19 (C488):** the dark sidebar reaches the window's bottom on every page and window size; no light strip; the menu's scrollbar is thin
   and in the sidebar's colours (G19 gives the measured cause: `relative` on the nav, and the scrollbar classes).
4. **G3:** Settings and Agency HQ stay pinned at the bottom of a client's menu at 1366×768 and 1440×900 (out of the scrolling list).
5. **G20:** on phones, the pinned buttons never cover the end of the page (the padding rule applies).
6. **C22:** the expired or spent booking link's call button wraps inside its card at 390 (no sideways scroll), on `/b/cancel`,
   `/b/reschedule` and `/b/t/`.
7. **A20 = F36:** the vault log reads well at 390 (the app's phone rows) and its table is reachable by keyboard (axe clean).
8. **A25:** the calendar list's name buttons meet the 24 px target size (axe clean on Settings → Calendars).
9. **G4:** a new client opens on its Home (the setup checklist), not on Contacts.
10. **G5:** New client's time zone is preselected (the agency's or the browser's) with the US zones first in the words the Clients list uses;
    the empty error says "Choose a time zone".
11. **A12:** every client Settings page starts with its menu name as its heading (Plan, Access, Billing, Authorizations, Vault log, State
    registrations, Payment providers as "Payment settings").
12. **G25:** each client's Home has the client's name as its h1; the greeting goes under it.
13. **G24:** the switcher and Find anything show "Chicago · HVAC" (no "pack v20"); monograms skip words that do not start with a letter
    ("TD", not "T(").

**Scope (lane 2):** the sidebar, top bar, switcher, the `(app)` and root layouts and not-found pages, `globals.css`, the booking link-state
component, the vault log and calendar list pages and components, the new client form and page, the client Home page, the settings pages'
headings, `src/lib/shell.ts`, and their unit and e2e tests. **Out of scope:** every server action, database file and lane 1 file; anything
in the ranked list not named above. If an item needs a lane 1 file, stop that item and say so.

**Extras at dispatch:**
- **Branch:** `feat/lane2-qa1-r1` from `refs/remotes/origin/feat/automation-engine` (90c021c8, the code of Merge F1-11 plus ledger
  commits); `npm ci` if needed; db reset; `seed:packs`; `demo:seed`. Backup `origin/feat/lane2-qa1-r1`.
- **Gate (EN501):** own files green; under the lock: the WHOLE unit suite once, then the e2e specs your changes touch (at least
  `navigation`, `hq`, `clients-contacts`, `settings`, `design`, `booking-page`, `calendar-settings`, `funding-hq`, `demo-funding`,
  `loading`) with `--workers=1` (EN688: a failure is rerun alone at once; passes alone = load flake; fails alone twice = red; a setup error
  is not a test failure); clear `.next` before typecheck and the e2e; typecheck and lint clean; `demo:seed` and `demo:reset` twice; C420
  restores.
- **Screenshots** before and after for each item at 1440 and 390 under `LEDGER\design\built\qf-1\`.
- **Lock, never-rules, commits, report** (`task-qf1-report.md`, `task-qf1-package.diff`): exactly as in `LEDGER\task-f1-5-brief.md`'s
  "Extras at dispatch". Lane 1 may hold the lock (Merge C487, then Release 8.1): wait for it. QA-1's production app runs on port 3300 from
  `Worktrees\release-1`: leave it alone.

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.
