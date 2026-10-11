# Task 8 carries (binding, on top of task-8-brief.md)

1. **Funding copy (funding Task 3 review, ledger line 11):** `clientCopyProblem` checks the AUTHORED step text, before merge fields are filled, never the rendered text. A contact or business named "Claude" (or any tool word) must never block a message. Test: authored "Hi {{contact.first_name}}" with contact first name "Claude" passes; authored text containing a claim or "AI" for a status-only client returns `CLIENT_COPY_CLAIM`.
2. **One source of truth:** reuse F's `claimProblems` (`src/lib/funding/claims.ts`) and `findSensitive` (`src/lib/funding/sensitive.ts`) — no second pattern list, no second Luhn (EF31). Read their current signatures in this worktree; main was merged in at 120e079.
3. **STATUS_ONLY_PACKS** must equal the SQL `private.status_only_sms` list (Task 5). Add a test that reads the newest migration body defining `private.status_only_sms` and asserts the same pack keys, so the twins cannot drift.
4. **Funding offer policy (Renan, FR80):** no change to the gate in this task; do not add any funding-offer copy anywhere.
5. Rules: dispatch-common.md. Pure TypeScript task — no migration.
