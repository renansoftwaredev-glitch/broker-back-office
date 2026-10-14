# Task 86 re-review, fix round 1 (feat/lane2 fae996d..2b2f2d9; EN166)

### Finding Verdicts

- **I1: ADDRESSED.**
  - The new migration `supabase/migrations/20261014005835_task_timeline_direct_edits.sql:5-25` re-creates `private.task_timeline`. Its body is identical to 20261014001528 (:75-95), except that the early return now reads `pg_trigger_depth() > 1 or (no contact and no deal)` (:16).
  - The function takes no arguments, so `create or replace` cannot leave a second version behind. Its trigger binding (`task_timeline after update of title, due_at, assignee_user_id`, 20261014001528:97) is kept, and `revoke … from public, anon, authenticated, service_role` is restated (:25).
  - pgTAP `owners.test.sql` (plan 31) shows the document-request status change retitling the reminder to "Documents still missing: 0 of 1" while writing 0 "Task edited" lines. The member-edit lines above it still assert "Task edited: Call back (…)".
- **M1: ADDRESSED.**
  - `src/components/contact-sections.tsx` (Timeline, around :203-212) puts `dealNames.get(opportunity_id)` in front of a `system` line only when the stored text starts with "Deal owner". The stored body is unchanged, and an unknown deal leaves the line as stored.
  - The deal page's History (`opportunities/[opportunityId]/page.tsx:485`) passes no `dealNames`, so the deal's own page is not given a redundant prefix.
  - Covered by `tests/unit/contacts/owner-lines.test.ts` and the e2e check "Duct cleaning: Deal owner changed to …".
- **M2: ADDRESSED.**
  - `Collapsible` gains an optional `label`, set as the summary's `aria-label` (`src/components/collapsible.tsx:14,22`). It is used at `contact-sections.tsx:87` and `tasks/page.tsx:85` as `Edit <title>`.
  - The visible word "Edit" starts the accessible name, which meets WCAG 2.5.3. Each disclosure now has its own name.

### New Breakage in the Fix Diff

None found.
- **`pg_trigger_depth() > 1` does not hide edits that should log.**
  - A member's update through the app or the API is a top-level statement, so the after trigger runs at depth 1. An edit made inside a security-definer RPC is also depth 1, because a function call is not a trigger.
  - The engine only inserts tasks (executors.ts:138, the engine_effect bodies), so no engine or service-role task edit is lost.
  - The only paths now silenced are the trigger-driven ones: `document_link_reminder_sync` and the paused `tradeline_check_task`. That is the intent.
- **Collapsible:** `label` is optional, and when it is undefined React leaves out `aria-label`. The only callers passing it are the two task lists, so every other disclosure is unchanged.
- **Timeline:** the prefix logic only changes lines whose text starts with "Deal owner"; every other stored line renders exactly as before.

### Out-of-Scope Observations

- **O1. Migration order against the main lane.**
  - The main lane head is now 2c20eb9. It has added `20261014013557_stripe_customer_relink.sql`, which sorts *after* both lane-2 migrations (`20261014001528`, `20261014005835`).
  - After a cherry-pick, a local `db reset` applies everything in filename order, and the result is the same because the Stripe and owner changes are independent.
  - Any database that has already applied 013557 would see two older pending migrations. That includes the main lane's running local stack and staging, if it has been pushed. `migration up` or `db push` then needs `--include-all`, or the controller can renumber the two lane-2 files on cherry-pick. They have never been applied outside lane 2.
  - The controller should decide before bringing the work across.
- **O2. Other overlap with the main lane.** Since ac3ee7c, the main lane has not touched `collapsible.tsx`, `contact-sections.tsx`, `tasks/page.tsx`, `step-card.tsx` or `src/lib/time.ts`. It adds no task triggers, no `task_timeline`, no CR038 and no `search_contacts` change. The only shared file is still `database.types.ts`, in separate hunks; re-run `gen:types` after the cherry-pick.
- **O3. Deleting a user account (Minor, no fix needed).** When a user account is deleted, the foreign key's `on delete set null` clears that user from tasks. That clear now runs at depth 2, so it writes no "nobody assigned" line, while `owner_timeline`, which has no depth check, still writes "Owner removed". This is consistent enough: nobody edited the task. Record it only.

### Verdict

**ADDRESSED: I1, M1, M2. No new breakage.** **Task quality:** Approved. Before cherry-picking onto feat/automation-engine, the controller must handle the migration order (O1).
