# Tasks 45 + 47 re-review 1 (fix round 1, commit 606c7602 on ee645130)

Reviewer, 2026-10-15. Scope: I1–I4, M1, M2, M4, M5, M6 from task-45-47-review.md, plus whether the fixes broke anything. Read-only: no
tests run; the gate numbers are the implementer's. Make's scenario-settings doc was fetched 2026-10-15 for N2.

## Verdict: Changes needed

There is one new Important finding: the `test` flag this round introduced can switch off speed-to-lead while the card shows green. It is
a small fix. Everything else from the round holds.

## Previous findings

| Item | Status | Evidence |
|---|---|---|
| I1 rate limit | Fixed | See the I1 detail below. |
| I2 Google work fields | Fixed | webhooks.ts:290-296 has EMAIL then WORK_EMAIL, and PHONE_NUMBER then PHONE_NUMBER_VERIFIED then WORK_PHONE. `text()` takes the first non-blank value (webhooks.ts:144-150). Doc recipes.md:172-174. Tests in hooks-google-ads and recipes. |
| I3 "saved" when nothing saved | Fixed | route.ts:167: 422 `No name, email or phone` for key senders. A signed sender gets 200 and the endpoint stores 422 (`stored`, route.ts:65). describe.ts REFUSED[422] has words. A source-only row is no longer a lead. |
| I4 live status | Fixed | See the I4 detail below. |
| M1 comment | Fixed | spec.ts:1-3. |
| M2 address twice | Fixed | lead-sources.tsx:190 (`shown ? null : …`). The SecretBox still carries the address for both make and rotate. |
| M4 names as code, message caveat | Fixed | lead-sources.tsx `names`. |
| M5 a tool test is a real lead | Fixed | Copy, plus `test_path: "test"` on the tool presets. This introduced N1 below. |
| M6 rotate warning | Fixed | `between`, with the Google variant. |

**I1 detail.**
- Only 401 and 400 from a resolved, enabled, non-Resend endpoint are counted: `hookRefused` runs after `deliver` (route.ts:64). The check
  runs before the body is read (route.ts:44).
- Over 120 refusals the address answers 503 with Retry-After 60.
- A good-key sender is never counted.
- The map gains entries only for real endpoint ids, so it is bounded by the endpoint count per instance. `clear()` is gone.

**I4 detail.**
- The interval runs only while `open && enabled && tone !== "ok"` and clears itself after 10 minutes (lead-sources.tsx:225-234).
- Its effect depends on `[checking, round, router]`. A refresh that brings an unchanged status, or a change from wait to bad, does not
  restart the 10 minutes. Only "Check again" does. It stops on close, on ok and on unmount, so it cannot loop forever.
- The key lives only in client state (`shown`). `router.refresh()` keeps the state and never sends the key, so nothing leaks and the key
  stays on screen.

## Questions the coordinator asked

- **Can the refusal counter lock out a real sender?** Only someone holding the 144-bit address can trip it. They push that address to 503
  for the rest of the minute, renewed while they keep posting; they cannot create or change data.
  - Google retries 5xx, so its leads are delayed, not refused. The length of Google's retry window is not documented, so a flood that
    lasts longer than that window could still lose leads.
  - Zapier shows the error and the run can be replayed.
  - Make is covered under N2.
  - **Accepted for v1:** the alternative is a Vault read for every key-less post. Vercel Firewall is the shared guard at go-live (spec
    "Abuse"). Recovery from a leaked address is a new endpoint, because rotating the key keeps the address (see N4).
- **Is the map bounded?** Yes: one entry per real endpoint that was ever refused, per instance. Entries are never deleted, but the
  endpoint count bounds them.
- **Multi-path mapping validation.**
  - `personPath` (webhooks.ts:84) accepts a string, or an array of 1 to 5 strings of 1 to 200 characters each.
  - It is used only for first_name, last_name, full_name, email and phone. Source, tags and custom stay single paths.
  - Prototype pollution is not possible: `readPath` only reads, with `Object.hasOwn` at each step, and `mapPayload` writes only fixed row
    keys. A path such as `__proto__.x` reads an own property or nothing.
  - The DB column only checks that the value is an object. All consumers of the stored mapping go through `mappingSchema.safeParse`
    (route.ts:142-149), and an invalid mapping falls back to generic.
- **422 against signed senders.** The `standard` mode answers 200 and stores 422 (route.ts:167), so no Standard Webhooks retry storm
  happens. Key senders get 422. That is correct, apart from Make (N2).
- **Can the live refresh loop forever or leak a shown key?** No; see the I4 detail.
- **Can the test flag skip consent or dedupe?**
  - Consent: no. `webhook_delivery` records the mapped consents before the test return, exactly as for a real lead, and a test lead
    starts no sends anyway.
  - Dedupe: no. A test lead writes no automation event, so a later real post with the same id is processed (correct), and a repeated
    test only refills the same contact.
  - Using the flag needs the key in any case. The real hazard is N1.

## New findings

### Important

**N1. A `test: true` left in a live Zap silently turns every lead into a test lead, while the card shows "Receiving leads ... It was
saved."** route.ts:151-153, webhooks.ts:242 (`test_path: "test"`), describe.ts:616, lead-sources.tsx `realLead`.
- The card now tells owners to add `test` = `true` to try the setup.
- *Scenario:* the owner adds it as a Data field in Zapier, tests, and turns the Zap on without removing it. Every real lead is then saved
  with the tag `test_lead`, starts no workflow and is not marked a new lead. The route answers 200 and stores 200, so the chip goes green
  and the status says "Lead received … It was saved."
- Speed-to-lead never runs, and nothing on screen says why. This is the same silent-failure class as I3, introduced by M5's fix.
- **Fix:**
  - Store a distinct status for a test lead, for example `stored: 202` on the test branch (route.ts, after `webhook_delivery`).
  - Add `leadSourceStatus(202)`: tone `wait` (so the card keeps checking), chip "Test lead received", and the words "Test lead received
    <time>: saved with the tag test_lead, and it started nothing." For the tools, add "Take `test` out before you turn the Zap on."
  - Add a unit test for the words and an integration test checking that `last_status` is 202 after a test post.
  - Google's `is_test` takes the same path; the words fit it too.

### Minor

- **N2 Make turns a webhook-started scenario off at the first error.** Make's scenario settings say an instant-trigger scenario "is
  deactivated immediately once the first error has occurred". The HTTP module treats a non-2xx as an error by default.
  - One 422 (a lead with no name, email or phone), one 500, or an attacker's 503 window switches the client's scenario off, and every
    later lead is lost until someone turns it back on.
  - Fix: add a Make step in recipes.md and in the Make card: add an error handler to the HTTP module, and turn on "Allow storing of
    incomplete executions" so a failed post is kept and can be retried. The exact handler names should be checked during the M7
    click-through.
- **N3 Counting 400 lets a keyed sender lock itself out.** route.ts:64 counts 400 after a good header key (a Zap with Payload Type
  "Form"), so a misconfigured sender can block itself.
  - This is self-inflicted, and the card shows "not JSON", which names the fix.
  - Optional: count 400 only when the key was not yet checked (payload_key mode). Otherwise accept it.
- **N4 A leaked address cannot be recovered without a new endpoint.** Rotating the key does not change the address (see the lockout
  question above). Optional: add one line to recipes.md: "If someone floods your address, delete this lead source and set it up again for
  a new address."
- **N5 Path lists are split on commas.** The mapping editor splits on `,` (webhook-endpoints.tsx:356), so a path whose `[key=value]`
  value contains a comma cannot be entered. Accept it, or document it in the hint.
- **N6 Field errors for one item of a path list show only in the form's general error.** This is the implementer's concern 2. Accepted
  for v1.
- **N7 Polling refetches the whole Connections page every 5 s per open waiting card.** This is the implementer's concern 1. Accepted; it
  is bounded at 10 minutes per round.
- **N8 Flaky test.** `workflows.spec.ts:1454` (Task 97 folders, menu focus) failed once and passed on rerun. Carry it to the Task 97
  owner as a possible flaky test; it does not block this task.

## Fix round 2 list

1. **N1:** store 202 for a test lead. Add `leadSourceStatus(202)` words ("Test lead received …; take `test` out before you turn it on")
   with tone wait. Add a unit test and an integration test.
2. **N2:** a Make error-handler and incomplete-executions step in recipes.md and the Make card.
3. **Optional:** N3 (count 400 only before the key check) and N4 (a doc line on getting a new address).
