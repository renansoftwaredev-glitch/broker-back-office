# Task F1-2j: lane 1's last F-1 follow-ups: the fee on the portal, a required `shown`, the signed text for the demo, the deadline job off (LANE 1; S; review: fresh reviewer; re-review: yes)

**Why (EN756, EN757; F1-8's review).** Five carries that close F-1 on lane 1. **C477 is a release condition: it must be on feat before
anything goes to staging or main.** Start from the feat that holds Merge F1-2i (c4d40e06, plus the controller's ledger commit on top).
**Merge order:** Merge F1-2j runs after Merge F1-8. F1-8 is what makes the portal post `shown`, and C478 below refuses a post without it.

**Read first:**
- the funding spec `LEDGER\funding-f1-spec.md` revision 1.7: §12 (e-sign), §13.2 (the fee row), §13.5 (what the client sees), §5 and
  the EN640 cut;
- `LEDGER\task-f1-8-review.md`: the "C473 (not built)" paragraph, "The follow-ups" C472 bullet, M2, M3; `LEDGER\task-f1-8-report.md` item 6
  (C473); rulings EN756 and EN757 and carries C477 to C482 in `LEDGER\progress.md`;
- code: `src/lib/vault/link.ts` (`portalView`, `OfferView`, `describeScope`, `signedApplicationText`), `src/lib/funding/money.ts`
  (`noFeeReason`), `src/app/(public)/d/[token]/sign/route.ts:96` (`shown`), `link_portal_view`, the fee consent's tables (F1-6b), the
  migration `20261014112206_state_deadlines.sql` (the `state-deadlines` cron job) and `src/lib/actions/rules.ts`;
- skills: `supabase`, `supabase-postgres-best-practices`, `security-review`, `test-driven-development`.

**The bar:**
- (a) **C477 (release condition):** `link_portal_view` / `portalView` gives, per published offer, what lane 2 needs to write the fee line
  without guessing:
  - whether a fee will be billed, from `noFeeReason`'s inputs (submitted, SBA, card product, the lender bars the fee), or the reason there
    is none;
  - when billed, the agreed fee terms as numbers: cents, or basis points with their basis, and the date the client agreed.
  It never gives the commission, any money-grant figure, or another client's terms. pgTAP for each `noFeeReason` case and for no
  commission on the view; unit for the TypeScript mapping. Lane 2's offer-card line follows in F1-11.
- (b) **C478:** the sign route requires `shown`. A post without `shown` answers 409 `CHANGED` (the page's "This page changed. Reload it…"),
  not 400 `invalid`, so a page loaded before the deploy says the right thing. Update the route's own unit tests and the funding-signing
  integration posts. (Lane 2 makes the page reload on `BOXES` too, in F1-11.)
- (c) **C479 (F1-8 M2):** move `describeScope` and `signedApplicationText` (pure) out of the server-only `src/lib/vault/link.ts` into a
  module `scripts/seed-demo.ts` can import. `link.ts` re-exports them or its callers import the new module. Behaviour unchanged: the
  existing unit tests pass as they are, plus one test that the new module imports no server-only code. Lane 2's seed calls it in F1-11.
- (d) **C480 (F1-8 M3), the lane 1 part only:** read why a Remind of a key whose open link request is a catalogue one, while a lender's
  condition of that key is still Requested, is refused with FN010 ("No open link of this deal asks for these items"). If the refusal or
  `client_message_link_items`'s `kind = 'stip'` read is in lane 1, fix it so that Remind sends with the template of the open request's kind,
  and add a pgTAP or integration case: a co-owner deal, F1-2i's "Photo ID, owner 2 of 2" open, a lender photo ID condition Requested,
  Remind succeeds. Write in the report exactly what lane 2's band (`band.ts:84`, `:94`) must still change.
- (e) **C481 (EN757; Renan: remove the state deadline cards):** one migration unschedules the hourly `state-deadlines` cron job, so
  `private.state_deadline_alerts` makes no more alerts or tasks. Keep the tables, rows and audit history; drop nothing. Keep
  `markDeadlineDone`, `setDeadlineSkip` and their RPCs (lane 2 removes their last callers in F1-11; a later task drops them). Update the
  pgTAP and `tests/integration/deadlines.test.ts` for the job's absence: a test that the job is not scheduled.
- (f) Security: definers `search_path = ''`, explicit revoke and grant; the portal view shows a client only its own deal's facts.

**Scope (lane 1 only):** migrations for (a), (d) if needed, and (e); `link.ts`, the new pure module, the sign route, `money.ts` if needed;
pgTAP, unit, integration. No lane 2 file (offer cards, page.tsx, band.ts, HQ pages, the seed): list what lane 2 needs in the report.

**Extras at dispatch:** branch: lane 1, local `feat/automation-engine` at the head the controller names; backup `origin/feat/lane1-f1-2j`.
Gate (EN501): own files green; db reset then `seed:packs`; test:db for every funding, vault, lender and deadline pgTAP file; under the lock
the WHOLE unit suite once and the funding, vault, lender, signing and deadline integration files (EN688; EN726 for own reds; a setup error
is not a test failure); typecheck and lint clean; gen:types only your migrations. Lock, never-rules, commits, report
(`task-f1-2j-report.md`, `task-f1-2j-package.diff`): exactly as in `LEDGER\task-f1-2d-brief.md`'s "Extras at dispatch". Lane 2's F1-8 fix
round may hold the lock: wait for it.

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.
