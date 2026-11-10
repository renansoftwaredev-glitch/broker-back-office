# Task F1-8: the funding demo (LANE 2; S; review: fresh reviewer; re-review: yes)

**Why (spec §23).** The last F-1 task: a funding demo that shows every F-1 screen with real-looking records, so Renan can walk a client
through the funding desk (Renan's priority: AI and funding first, "everything to run a full funding business", amazing UI). Start after
Merge F1-10, from the feat that holds every F-1 task.

**Read first:**
- the funding spec `LEDGER\funding-f1-spec.md` revision 1.7: §9 (footers), §13, §16, §17 (every screen in look C), §20, §21's F1-8
  lines, §23's F1-8 row;
- every F-1 merge report (`LEDGER\merge-f1-*-report.md`) for what each task built; `docs/demo.md`; `scripts/demo-data.ts`,
  `scripts/seed-demo.ts` and the demo safety guard (`tests/unit/scripts/demo-safety.test.ts` is skip-worktree in lane 2: read it, never
  stage it); `.demo/` is never read;
- memories: deliver-what-we-promise (never show proof we don't have), three-goals (no promised results), funding-offer-policy,
  funding-no-state-rules, priority-ai-funding;
- skills: `impeccable`, `accessibility`, `test-driven-development`.

**The bar (§23's row):**
- (a) The demo funding client has a broker profile with a business address and phone (§9), so every footer and the portal disclosure
  read real contact lines.
- (b) Records that light up every screen: an online application in progress and one signed (with its kept signed text, so View works);
  a portal link with items asked and two published offers carrying the new figures; statements read with six numbers confirmed and one
  flag (seeded as rows, **never by calling the model**); a contact with text consent and one with a revoked permission ("Stopped on");
  Funding HQ with months of commissions (paid, late, a clawback), a stuck file, a renewal due, new applications; the deal page at each
  phase.
- (c) Demo data stays inside the demo agency and the demo guard; `demo:reset` removes all of it; nothing touches a real client.
- (d) Words per §20 and the deliver-what-we-promise rule: demo names and numbers are plainly sample data; no claim of real results.
- (e) `docs/demo.md` gains the funding walk-through (which screen to open in which order, what each shows).
- (f) The demo e2e: `demo:seed`, then each F-1 screen opens with its seeded content, axe clean at 1440 and 390; `demo:reset` leaves
  nothing.

**Scope (lane 2 only):** `scripts/demo-data.ts`, `scripts/seed-demo.ts`, `docs/demo.md`, the demo e2e; unit tests of the seed's pure
pieces. If the seed needs a lane 1 definer it cannot call, stop and hand back.

**Out of scope:** every lane 1 file; any change to a screen (log what looks wrong as a concern instead).

**Extras at dispatch:** branch `feat/lane2-f1-8` from `refs/remotes/origin/feat/automation-engine` (the head the controller names),
`npm ci`, db reset, `seed:packs`; backup `origin/feat/lane2-f1-8`. Gate (EN501): your own files green; `demo:seed` and `demo:reset` twice
each (idempotent); the WHOLE unit suite once and the demo e2e plus funding-hq, funding-deal, funding-portal under the lock (EN688; a
failure rerun alone at once; passes alone = load flake; fails alone twice = red; a setup error is not a test failure); typecheck and lint
clean; C420 restores. Never a real model call or the paid eval. Lock, never-rules, commits, report (`task-f1-8-report.md`,
`task-f1-8-package.diff`): exactly as in `LEDGER\task-f1-5-brief.md`'s "Extras at dispatch".

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.

**Added (EN744, lane 2 follow-ups that land with F1-8, after Merge F1-2h):** the portal's closing line on the reader's read date from
F1-2h's C470 (F1-10 bar (c)); Review's "Changed" from F1-2h's C471 (M2's remainder). Each with a unit and an e2e line.
- **C472's lane 2 line:** step 5 posts the hash of the lines it showed with Sign and send (after Merge F1-2h).
- **C473:** the portal's offer cards show "Our fee, as you agreed" only where a fee is billed, using F1-6b's `noFeeReason` rule ("No fee"
  with its reason otherwise); unit and e2e.
- **C474's lane 2 line:** after F1-2h's C474, the band's press passes every open condition of a key (not one per key), so the second
  lender's condition is marked asked too; unit and e2e (two lenders, one item: one card, both conditions asked).
- **C475 (test-only, from Merge F1-10):** `tests/e2e/funding-portal.spec.ts:367` writes a revocation at `now() - interval '2 hours'` and
  expects "Stopped on" today's Chicago date, so it fails whenever it runs between 06:00Z and 08:00Z (the page is right). Compute the
  expected date from the written timestamp in the client's zone, or write the revocation at a fixed time inside today's Chicago day.
- **After F1-2h (from its report):** `tests/e2e/funding-deal.spec.ts:188-190` uses fixed months (Aug-Oct 2026); make them relative to
  the client's month so C465 does not fail it from Dec 1; any e2e or demo deal with co-owners gets one photo ID each (C466); re-check the
  Send dialog's count after C474 (each item once); read `portal.statements` (C470) and `statement_figures.proposed` (C471); post `shown`
  (C472).
- **From F1-2h's review (lane 2 follow-ups, in order):** (1) before 2026-12-01 06:00Z, `funding-deal.spec.ts:188-190` statement months
  relative to the client's month (else the C463 case at :659 fails every gate); (2) C472: `page.tsx` computes the hash on the server from
  the exact lines shown, posts it as `shown`, handles the 409 "This page changed" (then lane 1 makes `shown` required); (3) C474 after
  F1-2h's I1: drop the stopgap, pass every live condition of the key, the Send dialog counts each key once (including one already open);
  (4) C470: the closing line from `portal.statements`, the date in the client's zone, no "confirmed" part while null, gaps worded as F1-2h's
  M3 gives them; (5) C471: "Changed" only when the newest proposal differs from `proposed` (null keeps today's rule); (6) C466: co-owner
  deals in e2e and the demo store one ID per owner where a test expects the item held.
