### Task 38: Text-to-pay (and every one-off customer message)

**Used by:** "Request a payment" on the contact page, by text (A2P-gated) or email (GP match 6); it is also the first customer message sent outside a workflow, so it brings the send gate to one-off sends.

**Files:**
- Create: `supabase/migrations/<stamp>_one_off_messages.sql`, `supabase/tests/one_off_messages.test.sql`, `src/components/request-payment.tsx`, `tests/integration/payments-text-to-pay.test.ts`
- Modify: `src/lib/actions/payments.ts` (`requestPayment`), `src/lib/automation/definition.ts` (`GOAL_EVENTS`), the contact page, `tests/e2e/payments.spec.ts`

**Interfaces:**
- SQL (service role): `public.message_begin(p_client_id bigint, p_contact_id bigint, p_send jsonb) returns jsonb` and `public.message_finish(p_client_id bigint, p_message_id bigint, p_status text, p_provider_ref text, p_error_code text) returns boolean`: the same `p_send` shape (with `content_class`), the same advisory lock, the same `private.send_gate`, the same `messages` and `activities` rows as `engine_begin`/`engine_finish`, with no run. For a status-only client the text's authored parts (the fixed sentence and what staff typed, before names are filled) first pass `clientCopyProblem` (EF7); then the rendered text passes `contentCheck`. Every customer message, in or out of a workflow, passes the gate (spec §5). `message_finish` with status `sent` also emits `team.replied` for the contact (source `db`), and `GOAL_EVENTS` adds `team.replied`, so an event wait can wait for a team member's answer (Amendments B3). A reply the owner sends from their own mailbox is not seen (Gmail is send-only).
- `requestPayment(input: { contact_id: number; amount: string; description: string; channel: "sms" | "email"; request_id: string })` (members; `request_id` is a UUID made when the form opens, used as the idempotency key, so a double click makes one link and one message): default provider `createLink` → `message_begin` → send → `message_finish`. A gate block answers in words ("Texts wait for A2P approval. Send it by email instead?"). For a credit-repair client it is refused before any provider call: "Credit repair billing is not available yet." (EN7; Task 24's `PY002`). With Manual as the client's default provider (no link to send) it is refused: "Connect a payment provider to send a payment link." (EF35). The service-role calls run from `src/lib/actions/payments.ts`, on the allow-list since Task 24.
- **Usability acceptance:** "Request a payment" is three fields and Send; a refused text explains why and offers email in one click.

- [ ] **Step 1: Write the failing tests.** pgTAP: `message_begin runs the gate and refuses a contact who opted out`. Integration: `a text-to-pay before A2P approval is refused with the reason and offers email`, `after approval the text goes with the link`, `a double click makes one link and one message`, `a credit-repair client's text-to-pay is refused and calls no provider`, `a one-off message from a member ends a wait for a team reply`. E2E: `staff request a payment by email from the contact page`.
- [ ] **Step 2: Run** them. Expected: FAIL. **Step 3: Implement.** **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(payments): text-to-pay through the send gate; one-off messages share the gate"`.

---

