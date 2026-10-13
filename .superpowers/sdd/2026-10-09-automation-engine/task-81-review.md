1. **Spec Compliance:** ✅ The send window (zod, SQL function plus service-role wrapper, executor hold before `engine_begin`, test-run line, builder fields and summary) and the default sender (settings, step params, `EmailSender.send` fields, `buildMime` From and Reply-To with the existing guards) match the brief and carries 1–5.
   ⚠️ Could not verify:
   - The suite counts in the report. I did not re-run any suites.
   - The From name hint with a real connected address. The e2e test covers only the no-sender case.
   - A text held by the window end to end. The integration tests cover email only, though texts go through the same `sendMessage` path.
   - What happens at a start time inside the spring-forward gap. The implementer flagged this; Postgres `at time zone` moves such a start by the gap.

2. **Strengths.**
   - Correct gate order (carry 3). The window check (step.ts:821) sits after `stepAt`/`resumeStep`, so a lost outcome is never re-sent or skipped. It comes before `engine_begin`, so nothing is written before the hold, and the unchanged gate runs afterwards. Internal steps and `internal_notice` never reach it, and the integration test shows a tag and a staff notice going through while the email is held.
   - The From address cannot change (carry 1). `buildMime` always uses `connection.account_ref`. The name is a quoted string with `\` and `"` escaped, or RFC 2047 words for non-ASCII. Reply-To passes the one-address `ADDRESS` check. `reply-to` was added to `OWN`, so a caller cannot slip it in as an extra header. Zod (`FROM_NAME`, `REPLY_TO`) refuses CR/LF at the boundary for both the settings and the step params (carry 2).
   - The SQL fails closed. It refuses no days, a day outside 0–6, or end ≤ start (22023). The loop is bounded to 8 candidates (carry 5). `search_path=''` is set and grants are explicit: the private function is revoked from every API role, and the wrapper is revoked from public, anon and authenticated and granted to service_role. pgTAP covers the brief's four cases plus edges, the zone fallback and the grants. No existing function is re-created (carry 4).
   - The deviations are sound: `p_client_id` follows the scopedDb convention from Task 74; holding texts follows the brief's "customer message"; refusing a bad window in drafts is safe because the builder never writes one. `workflowZone` was pulled out of `nextFire`, so Task 74's wait and the window read the zone the same way.
   - The UI meets the usability bar: five ticks and two times, "Sends Mon–Fri 9:00 AM–5:00 PM", no provider names, and axe plus a 375 px check in the e2e test.

3. **Issues**

   **Critical:** none.

   **Important:** none.

   **Minor:**
   - **The from-name skips the copy checks.** `src/lib/automation/step.ts:854` (with :792–800). For status-only clients, `clientCopyProblem` checks only the subject and body. The from-name is customer-facing (it shows in the recipient's inbox), but it never goes through `clientCopyProblem` or `contentCheck`, so a name like "Guaranteed Approval Team" would go out for a funding or credit client. Fix: add `senderDetails(...).fromName` to the texts checked by `clientCopyProblem` (and the test-run equivalent).
   - **The test run can disagree with the live run after a gate hold.** `src/lib/automation/test-run.ts:208`. The window is checked once, before the gate loop. If the gate then holds (quiet hours, closed day), `now` moves and the window is not checked again. The live run does re-check on every claim, so the test can say "would send" at a time the live run would hold. Fix: put the window check inside the `holds` loop, or re-check after each gate hold.
   - **A weekend-spanning window reads oddly.** `src/lib/automation/describe.ts:286`. `windowWords` sorts with Sunday first and does not wrap around the week, so Fri–Sun reads "Sun, Fri, Sat" and Sat+Sun reads "Sun, Sat". The builder lists Monday first. Fix: order the days Monday first (as `WEEK` does) before grouping runs.
   - **The SQL wrapper fails open if the client row is missing.** `supabase/migrations/20261013000439_send_window.sql:28`. The wrapper returns null when no client row matches, and the executor reads null as "inside the window". This cannot happen while the run exists, so the risk is low. Fix if touched again: `coalesce` to an error or select `strict`.
   - **A time error shows with no window.** `src/components/workflow-builder.tsx:416`. `timeError` shows when no day is ticked, even though no window is being saved. Fix: show it only when `days.length > 0`.
   - **A gate-error hold followed by a window hold resets the fail-closed count.** `src/lib/automation/step.ts:821` with :868. A GATE_ERROR hold that crosses the window's end is re-held as SEND_WINDOW, which resets the "second GATE_ERROR in a row blocks" streak. The run still never sends without the gate's yes, so this only costs extra retries. Noted, no fix needed.

4. **Assessment**

   **Task quality:** Approved

   **Reasoning:** The window only narrows sending: it holds before `engine_begin`, never touches internal steps or a lost outcome, and the gate runs unchanged afterwards. The sender details cannot change the From address or inject a header. The remaining items are small consistency fixes (a copy check on the from-name, test-run accuracy, wording).
