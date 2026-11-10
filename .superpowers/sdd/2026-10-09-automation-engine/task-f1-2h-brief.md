# Task F1-2h: lane 1 follow-ups — the client's day, the latest statements, an ID per owner (LANE 1; S; review: fresh reviewer; re-review: yes)

**Why (EN734, EN742).** Three carries that make the funding desk count correctly in real use. Start from the feat that holds Merge F1-2g.

**Read first:** the funding spec `LEDGER\funding-f1-spec.md` revision 1.7 §14.1 (the catalogue: how many statement months, whose IDs),
§16, §17.2 (HQ's day on the client's calendar); `LEDGER\merge-f1-2g-report.md` (the funding-hq:392 reproduction), `LEDGER\task-f1-2g-review.md`
(choices 2 and 3), `LEDGER\task-f1-2c-report.md` (how HQ takes "today" in the client's zone); `src/lib/funding/programs.ts`, the vault
held rule (`private.funding_items_held`), `application-pdf.ts` (the owner count); skills `supabase`,
`supabase-postgres-best-practices`, `test-driven-development`.

**The bar:**
- (a) **C469:** `brokerFigures` (`src/lib/funding/programs.ts:110-114`) counts a submission by the client's own day, not its UTC day, so a
  file sent between 6 pm and midnight Chicago time counts at once. Then search the funding code (TS and SQL) for every other comparison of
  "today" or a date window against a UTC timestamp, fix each one that can miscount the same way, and list every place checked in the
  report (fixed or why it is already right). Tests that run at a fixed clock on both sides of UTC midnight (e.g. 23:30 and 00:30 UTC for
  a Chicago client), so the bug can never hide by time of day again.
- (b) **C465:** statements count as held only when they cover the **latest** 3 months (the 3 calendar months before the current one, on
  the client's calendar, per §14.1), not any 3; an unread file no longer counts as a month (it counts once read, or not at all). pgTAP for
  old statements only (not held), the latest 3 (held), and an unread file.
- (c) **C466:** the photo ID item is held only when there is one per owner the application names (the owner count already in
  `application-pdf.ts:67`); a two-owner deal with one ID still asks for the second. pgTAP and unit.
- (d) Security: definers `search_path = ''`, explicit revoke and grant; no vault content leaves the vault.

**Scope (lane 1 only):** `src/lib/funding/programs.ts` and any other lane 1 file (a) finds; a migration for (b) and (c); pgTAP, unit,
integration. If (a) finds a lane 2 file with the same bug, list it in the report for F1-10; do not edit it.

**Extras at dispatch:** branch: lane 1, local `feat/automation-engine` at the head the controller names; backup `origin/feat/lane1-f1-2h`.
Gate (EN501): your own files green; db reset then `seed:packs`; test:db for every funding, vault and lender pgTAP file; under the lock the
WHOLE unit suite once and the funding, vault and lender integration files (EN688; EN726 for own reds; a setup error is not a test
failure); typecheck and lint clean; gen:types only your migration. Lock, never-rules, commits, report (`task-f1-2h-report.md`,
`task-f1-2h-package.diff`): exactly as in `LEDGER\task-f1-2d-brief.md`'s "Extras at dispatch".

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.

**Added (EN744, from F1-10):**
- **C470:** `link_portal_view` gives the statements' first and last month and their confirmation date (for example `statements: { first_month,
  last_month, confirmed_at }`, only "held" facts, no figures), so the portal's closing line can name the reader's read date (F1-10 bar (c),
  §13.3). pgTAP.
- **C471:** `statement_figures` keeps the proposal each confirmation was made against (the proposed value at confirm time), readable by
  the deal page's members with the vault grant, so Review says "Changed" only when a later read truly differs (F1-6b M2's remainder).
  pgTAP and unit.
- **C472 (from F1-10's review M1):** the portal's sign route refuses a signature whose shown document or disclosure differs from what the
  route would build now: the page posts a hash of the lines it showed, and the route compares it with its own (refusal in plain words,
  "This page changed. Reload it and check the application again."). Lane 2's one line (post the hash) goes with F1-8. Unit and integration.
