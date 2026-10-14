### Task 32: The approval step and approvals

**Used by:** AI drafts that reach a customer (spec §8: "AI drafts, a human approves"); any message an owner wants to check first.

**Files:**
- Create: `supabase/migrations/<stamp>_approvals.sql`, `supabase/tests/approvals.test.sql`, `src/lib/actions/approvals.ts`, `src/components/approval-card.tsx`, `src/app/(app)/clients/[clientId]/approvals/page.tsx`, `tests/integration/approvals.test.ts`
- Modify: `src/lib/automation/step.ts` (the `approval` node), `src/components/app-sidebar.tsx` ("Approvals" with a count), `tests/e2e/design.spec.ts:424` (Workspace links 5 → 6, EF41), `src/components/contact-automations.tsx`, `tests/e2e/workflows.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Executor: on reaching an `approval` node, a task for the approver (`engine_key` `approval:<run>:<visit>`, title "Approve a message for {{contact.first_name}}") and `wait = { event: "approval.decided", timeout_at: now + timeout_hours }`. On approve → the next node, with the edited texts in `vars`; on reject → `exited` `REJECTED`; on timeout → a task to owners and admins "Approval timed out: nothing was sent", then `on_timeout` (which can never send, Task 2).
- SQL `public.enrollment_approve(p_enrollment_id bigint, p_node_id text, p_approve boolean, p_edits jsonb) returns void` (definer; approver = owner or admin of the client for `owner_or_admin`, or the named user; aal2; each edit ≤ 1,600 characters, only keys listed in the node's `reviews`): sets `vars`, `wait.fired`, `next_run_at = now()`, event `approved` or `rejected` with the actor.
- Approvals page: pending approvals with contact, workflow, the draft texts in editable textareas, "Approve and send" and "Reject".
- **Usability acceptance:** an owner reads an AI-drafted reply, edits a word, and approves it in one click; the sidebar count tells them something is waiting.

- [ ] **Step 1: Write the failing tests.** pgTAP: `staff cannot approve an owner-or-admin approval`, `a named approver can`, `another agency cannot`, `an edit outside the reviewed keys is refused`. Integration: `an approved draft is sent with the approver's edit`, `a rejected draft exits without sending`, `a timed-out approval never sends and makes an escalation task`. E2E: `an owner approves a waiting message from the Approvals page`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(workflows): approval step with edits, timeout that never sends, approvals page"`.

---

