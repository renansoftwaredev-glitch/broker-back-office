### Finding Verdicts

- **M1 (the from-name goes through the copy checks): ADDRESSED.**
  - In the live engine, `src/lib/automation/step.ts` (fix diff lines 162–172) works out the from-name with `senderDetails`, so a step's own `from_name` wins over the workflow default. That name joins the authored subject and body for `clientCopyProblem` (status-only clients) and the rendered texts for `contentCheck`. The send uses the same value, so what is checked is what is sent.
  - The test run does the same: `src/lib/automation/test-run.ts` (fix diff lines 248–256).
  - The step override is covered. The unit test "a funding client's from-name with a claim is refused…" (`tests/unit/automation/test-run.test.ts`) refuses the claim in the subject, in the step's `from_name` and in the workflow's `from_name` alike, and a revenue promise goes through `contentCheck`.
  - A refused from-name sends nothing. The integration test "a funding client's from-name with a claim is refused…" (`tests/integration/engine-window.test.ts`) shows no email sent, no message row, a `step_failed` CLIENT_COPY_CLAIM line, and the task "Email not sent: the message breaks the funding copy rules. Contact them another way." That task names no provider.
  - The report claims RED 1 failed / 4, GREEN 5/5. I did not re-run it.

- **M2 (the test run checks the window again after a gate hold): ADDRESSED.**
  - In `src/lib/automation/test-run.ts` (fix diff lines 265–278), the window check now runs at the top of each pass of the existing `holds` loop, before each call to the gate.
  - The loop stays bounded by `MAX_HOLDS`: each pass adds at most one window hold and one gate call, and `windowOpenAt` itself is bounded to 8 days.
  - Test "quiet hours that end outside the sending hours wait for the next opening": SEND_WINDOW → QUIET_HOURS → SEND_WINDOW (Tue 14:00Z) → send, and the gate is last asked at the Tuesday opening.

- **M3 (days read Monday first): ADDRESSED.**
  - `src/lib/automation/describe.ts` `windowWords` (fix diff lines 93–100) sorts by Monday-first place and joins consecutive days by that place.
  - The test in `tests/unit/automation/describe.test.ts` covers "Fri–Sun", "Sat, Sun", "Mon, Sun", Mon–Fri, Mon/Wed/Fri and "Every day".

- **M5 (time error only with a day ticked): ADDRESSED.**
  - In `src/components/workflow-builder.tsx:417` (fix diff line 29), `timeError` is null when no day is ticked.
  - It has no dedicated test. It is a one-line UI condition, and the report says the workflows e2e spec was re-run (38 passed).

### New Breakage in the Fix Diff

None found.
- **`contentCheck` on a from-name.** I read `src/lib/automation/content.ts:53–67`. For email it checks only for card numbers, Reg Z terms (marketing) and revenue promises, so an ordinary from-name is not wrongly refused. The SMS first-message rewrite cannot apply: the from-name is checked only on the email channel, and only the `ok` result is used.
- **SMS-to-email fallback.** A blocked text that falls back to email re-enters `sendMessage` with channel "email". It now runs the workflow default from-name through the same checks before sending, which is correct.
- **`senderDetails` moved to `definition.ts`.** It is pure and needs no server imports. `connectors/email.ts` re-exports it, so existing imports (`gmail.test.ts`) still work.
- **The sender is now worked out earlier in `sendMessage`.** It is still the same value that reaches `email.send`, and the window hold, `resumeStep` order and gate order are unchanged.

### Out-of-Scope Observations

- M4 (the SQL wrapper returns null for a missing client) and M6 (a SEND_WINDOW hold resets the GATE_ERROR streak) are deferred by the controller and unchanged.
- The live step-override path is covered by unit tests and shared code only. The integration test exercises the workflow default only. That is acceptable, because both paths go through the same `senderDetails` call.

### Verdict

**Fix round:** All findings addressed, no new Critical/Important breakage.
