# Task 32 review: the approval step and approvals (diff 6e5ad37..9320027)

1. **Spec Compliance:** ❌ (one carry-5 / dispatch point open: a decision is tied to the wait, not the visit; everything else matches the brief and carries 1–9)
   - ⚠️ Not verified: no suite re-run by me (per rules); the report's counts (pgTAP 24/24, int 7/7 + full 505/2 → engine.test.ts 41/41, e2e approvals 3/3, design 41/41) are taken as reported. After the full integration run, ffa0a08 and 9320027 touched only `tests/integration/engine.test.ts` and `tests/e2e/design.spec.ts` (checked with `git show --stat`), so no source changed after it.
   - ⚠️ Badge colour contrast (`bg-sidebar-primary` / `text-sidebar`) not measured; the e2e axe pass covers the Approvals page, not the badge in every theme.
   - ⚠️ The approval's own REVIEW_GONE path (`step.ts:625`) has no test (the gbp.reply REVIEW_GONE test in connectors-gbp.test.ts is a different path).

2. **Strengths.**
   - SQL approver checks are complete and in the right order: `require_client_access` first (42501 for another agency, aal1, a client in Deleted via `client_ids_of`/`admin_client_ids` newest bodies), run locked FOR UPDATE, AP001 for not waiting / decided / timed out, AP002 named approver, CR007 staff on owner_or_admin, AP003 keys outside `reviews` or non-object, AP004 type/blank/>1,600/control chars (LF only). History line names the actor, audit row `runs.approved|rejected` with node id and edit count only; no text in history or audit. pgTAP covers each.
   - `locked_until = null` on decision really voids an executor's lease (`engine_lease` requires `locked_until = p_lock`), so the early-wake re-arm cannot overwrite a decision.
   - Carry 1 is enforced three ways: `nextNodeId` never leaves an approval's timeout list (`definition.ts` `closed`), publish refuses APPROVAL_TIMEOUT_JOINS, the executor exits a go_to that leaves the list; plus the send-time EN23 check refuses any `{{draft.X}}` whose text differs from `vars.approved.X` in every customer-facing render (sends and outside steps). Integration tests prove timeout never sends, timeout steps end the run, a rewritten draft is refused.
   - Carry 2/3: drafts used by a send are added to the status-only clientCopyProblem check as authored text (before fill); rendered text still goes through contentCheck and engine_begin → send_gate unchanged; funding test proves an edited claim is refused.
   - Goals/stop-on-reply merge into `wait` with `fired`/`stop`, so a later decision gets AP001; `approval.decided` is not a goal event.
   - No function re-created, no overloads, grants restated (authenticated only; helpers revoked from every API role); send_gate and call_record untouched; one new migration, never edited.
   - Review runs show date and "n of 5", never the reviewer's name; a purged review shows "no longer kept" and the run ends REVIEW_GONE at its next step.
   - Sidebar: count only of approvals the viewer can decide, no badge at zero, accessible name "Approvals (1 waiting)" (e2e clicks it by that name), rail tooltip includes the count, a failed read shows no count.
   - WCAG basics: one h1, labelled textareas, named buttons, one live status region that outlives the last card, 375 px test, axe pass.

3. **Issues.**

   **Critical:** none.

   **Important**
   - **I1. A stale Approvals page decides a later visit, and can approve a draft the person never saw.** `supabase/migrations/20261014121639_approvals.sql:24-33,94-97` (approval_waiting / AP001) identify the decision by (run, node) and "not fired"; `src/components/approval-card.tsx:56-63` sends only changed drafts. After a go_to loop back through the approval (e.g. draft → approve → send → wait 3 days → go back to draft), a card left open from visit 1 decides visit 2; with no edits, `enrollment_approve` approves `vars.draft_*` as they are now (`coalesce(v_edits ->> key, r.vars ->> 'draft_' || key)`), i.e. a new draft nobody read. EN23 cannot catch it because `vars.approved` is set to that same text. The dispatch requires "a stale Approvals page cannot decide a later visit" and carry 5 "one decision per (run, node, visit)"; the report lists it as a known concern. Fix now: in a NEW migration, `drop function public.enrollment_approve(bigint, text, boolean, jsonb)` and create it with one more parameter (the wait's `since`, which `approvals_waiting` already returns and the re-arm keeps; `visit_no` will not do, it moves on every re-arm), raising AP001 when `r.wait ->> 'since' is distinct from p_since`; body copied from the 20261014121639 one; grants restated; no overload left. Pass `since` (raw ISO, not the formatted one) through `Approval`, the card and `decideApproval`; regenerate types. Tests: pgTAP "a decision for an earlier visit is refused" (AP001); optionally the card sends every shown draft so the approved text is always what was on screen. Record the signature change against the brief as a deviation.

   **Minor** (carry; none blocks)
   - M1. Approver task left open when the run ends another way: goal exit / go_to, stop on reply, a person's Remove, REVIEW_GONE (`src/lib/automation/step.ts:625` stops without closing `approval:<run>:%`), workflow deleted. Nothing is sent, but the task points at an empty Approvals page. Carry: close `approval:<run>:%` tasks wherever a run ends (one place in SQL, e.g. the run-end path, is better than each caller).
   - M2. Escalation task "Approval timed out: nothing was sent" is unassigned (`step.ts:656`), so staff on the client see it too; the brief says "owners and admins". Acceptable with one-assignee tasks; carry to whoever adds role-addressed tasks/notifications.
   - M3. Public review replies (gbp.reply) using an approved/edited `{{draft.X}}` get EN23 but no clientCopyProblem/contentCheck for status-only clients. Pre-existing for authored gbp.reply text (Task 31), but approver edits now reach a public post. Carry to Task 33 (its ai_draft feeds review_reply).
   - M4. Goals that jump (go_to) from inside a timeout list to the main line are not refused at publish (report concern). EN23 still refuses any unapproved draft; authored text was written by the owner. Accept; note for Task 33.
   - M5. Named approver who left the client: 42501 instead of the carry's EN001, and no pgTAP case for it. Behaviour is right (cannot decide, run times out); add the test in the I1 fix round.
   - M6. `src/app/(app)/layout.tsx:37` casts `null as unknown as number`; `p_client_id bigint default null` in the I1 migration (if `approvals_waiting` is touched) would remove the cast. Nit; leave if not touched.
   - M7. `contact-automations.tsx:86` shows "Waiting for approval: open Approvals" to staff who cannot decide an owner-or-admin step (they land on "Nothing waiting"). Wording nit; carry.

   Report deviations judged: own `approvals.spec.ts` (fine), AP001–AP004 codes (fine), `vars.approved` object (fine, avoids collisions), timeout with steps ends "completed" (fine; carry 1 is "ends", not a status), design links 7 → 8 (correct per EF41 now), no engine kick (fine, page says "within a minute").

4. **Assessment**
   **Task quality:** Needs fixes
   **Reasoning:** The gates, approver checks, timeout path and send-time EN23 check are solid and tested, but a decision is bound to the wait rather than the visit, so a stale page can approve an unseen draft on a later visit (I1), which the dispatch and carry 5 require closed. The fix is one new migration plus the card/action passing `since`; re-run only pgTAP approvals, integration approvals, e2e approvals, unit, typecheck, lint and gen:types — the full integration suite does not need a re-run (no shared engine code changes).
