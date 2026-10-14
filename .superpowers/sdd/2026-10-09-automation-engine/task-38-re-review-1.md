### Finding Verdicts

- **M1 (no live link for a request refused for its words): ADDRESSED.**
  - `src/lib/automation/one-off.ts` moves every check that runs before the database into `prepare`: copy rules, placeholders, the stored (masked) render, `contentCheck`, the 1,600-character limit and a connected sender. `sendOneOff` and the new `oneOffProblem` both run it.
  - `src/lib/actions/payments.ts` builds the message once, then calls `oneOffProblem` with `STAND_IN_LINK` and the real formatted amount, before `provider.createLink` (fix diff lines 290–316).
  - New integration test: a revenue promise and a stray `{{` make zero provider calls, no invoice and no email.
  - Gate refusals (consent, A2P, DND, holds) still come after the link. EN187 carries those to Task 34.
- **M2 (focus after a failed "Send it by email"): ADDRESSED. It has no automated test; I accept that for a Minor.**
  - `src/components/request-payment.tsx` (fix diff lines 106–112 and 126–129) counts failures. An effect then focuses the form's Send button when focus fell to the page body.
  - Traced in `use-submit.ts`: `setBusy(false)` and `setFailures` happen in the same async continuation, before React renders, so the button is enabled when the effect runs.
  - The field-error focus effect in `useSubmit` runs first, so a field in error keeps the focus. The second effect only acts when focus is on the body.
  - EN187 said "focus to the error". The alert is not focusable, but `role="alert"` announces it, and focus lands on the Send button right next to it. That meets WCAG 2.4.3.
- **M3 (a lost send repeated reads "Sent."): ADDRESSED.**
  - `one-off.ts` now answers `existing: "unknown"` with `refused("SEND_UNKNOWN")` (fix diff line 464). `oneOffWords` leaves out the empty "( … )" when there is no key (line 488).
  - The new integration test, a seeded `unknown` row with the same request id, checks the exact words and that nothing is sent.
- **M5 (funding offer policy hint): ADDRESSED.**
  - Both forms show "Texts to this client's contacts are status updates only. Send offers by email." when `statusOnly` is set (`request-payment.tsx`, fix diff lines 152, 190, 230).
  - The contact page passes `isStatusOnly(client.pack_key)` (fix diff lines 41 and 64).
  - The e2e test checks the hint on a funding contact. The gate and content rules are unchanged.
- **M7 (closed day must not block a member's own send): ADDRESSED.**
  - `one-off.ts` adds `send_anyway: true` to `p_send` (fix diff line 457). `message_begin` passes it to `private.send_gate` unchanged.
  - In the newest `send_gate` (`20261013131014_calls.sql`), `p_send_anyway` is read in one place only: `if not coalesce(p_send_anyway, false) then v_until := private.closed_until(...)`. Quiet hours, consent, DND, A2P, gate 2a and caps do not read it.
  - New integration test: an email and a text go on a closed day, and the same text is still held by quiet hours with the email offered.

### New Breakage in the Fix Diff

None found.
- **The stand-in link cannot let through a message the real link would fail.** `sendOneOff` still runs `prepare` again with the real link before `message_begin`, so the stand-in check only adds an earlier refusal. It never replaces the real check.
  - The copy rules read only the authored text, which has no link in it.
  - The stand-in has no digit run for the card-number check to read and no promise words.
  - At 85 characters it is longer than a Stripe Payment Link URL (`stripe.ts` `createLink` returns `paymentLinks.create(...).url`, about 50 characters), so a length refusal shows up early rather than late.
- **`send_anyway` reaches only the closed-day hold.** Confirmed above in the newest `send_gate` body.
- **No re-created functions.** The fix diff has no SQL and no migration. `send_gate`, `call_record`, `message_begin` and `message_finish` are untouched.
- **The refactor keeps behaviour.**
  - `oneOffAction` and `oneOffProblem` both answer through `answer`, which keeps `emailInstead`.
  - `answer` is a module-level `const` used only inside function bodies, so there is no temporal-dead-zone error.
  - In the pre-check, `smsSenderFor` and `emailSenderFor` are synchronous constructors called with `{}` senders, as `sendOneOff` already did. They do no I/O.
- **M1 and the "Send it by email" offer.** A pre-check refusal that offers email (`CONNECTION_MISSING` on a text) still returns `emailInstead`, so the form keeps the request id and the same link.

### Out-of-Scope Observations

- Lane 2's Task 93 re-creates `private.send_gate`. One-off sends now depend on `p_send_anyway` skipping only the closed-day hold, so Task 93 must keep that meaning exactly. Worth a line in the Task 93 carries.
- Two refusal paths still leave an open payment link behind: a refused text whose email offer is ignored, and a gate refusal that does not offer email. EN187 already carries this to Task 34. Noted only so it stays on that list.

### Verdict

**Task quality:** Approved

**Reasoning:** All five ruled items (M1, M2, M3, M5, M7) are addressed with file evidence, and four have tests that failed before the fix. M2's missing test is acceptable for a two-line focus fix that I traced through `useSubmit`. The fix diff adds no SQL. The stand-in check only adds an earlier refusal, and `send_anyway` still skips only the closed-day hold.
