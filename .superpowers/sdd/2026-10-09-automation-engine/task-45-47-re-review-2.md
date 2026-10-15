# Tasks 45 + 47 re-review 2 (fix round 2, commit abeb5c76 on 606c7602)

Reviewer, 2026-10-15. Scope: N1–N5 from task-45-47-re-review-1.md, plus whether the fixes broke anything. Read-only: no tests run; the
gate numbers are the implementer's (unit 5,087, int 557, db 5,428, e2e 110/110). On 2026-10-15 the Make error-handler guidance was checked
against Make's help center and community via search. The Break page URL returned 404, so the claim rests on the Error handlers and
Incomplete executions pages plus community answers.

## Verdict: Approved

N1–N5 are fixed. Two Minor wording items remain; fold them into the next change that touches these files. Neither blocks the merge.

## Previous findings

| Item | Status | Evidence |
|---|---|---|
| N1 test lead shown as live | Fixed | See the N1 detail below. |
| N2 Make deactivation | Fixed | lead-sources.tsx:80 and recipes.md:91 (step 6) tell the user to turn on **Store incomplete executions** and add a **Break** handler to the HTTP module. See the N2 detail below. |
| N3 400 counting | Fixed | See the N3 detail below. |
| N4 leaked address | Fixed | recipes.md:31: a new key keeps the address; delete the source and set it up again. |
| N5 commas in paths | Fixed | webhook-endpoints.tsx:403 hint. |

**N1 detail.**
- route.ts:186: a test lead answers 200 and stores 202. That covers both the tools' `test` (true or "true") and Google's `is_test`.
- describe.ts:623: 202 gives tone wait, chip "Test lead received", and the words "saved with the tag test_lead, and it started nothing."
  The tools also get "Take “test” out before you turn it on." This depends on `testField`, set from `test_path === "test"` in
  connections/page.tsx:143. Google leaves that line out, which is correct, because Google marks its own tests.
- Tone wait keeps polling and "Check again", so a real lead after the test turns the card green.
- A test can never take the duplicate branch, because it writes no event.
- Covered by unit and integration tests seen red, and the e2e was updated.

**N2 detail.**
- Make's docs say an error handler overrides the default stop-on-error behaviour.
- Break stores the failed bundle as an incomplete execution, which can be retried automatically. Storing incomplete executions is off by
  default and must be on.
- So the step is accurate. Leaving out the exact menu path until the M7 click-through is acceptable.

**N3 detail.**
- Only answers marked `refused` count (route.ts:66). They are 401 (route.ts:33), which covers a wrong or missing key, a bad signature, or
  no stored secret.
- They are also the payload-key 400 returned before the key can be read (route.ts:35, 129).
- A header-key sender with a good key that sends form bodies gets 400 every time and never 503. There is a test for this.

## Ruling: can a keyless attacker still lock out a Zapier/Make/n8n address?

Yes. 120 wrong-key posts a minute push that address to 503 for the rest of the minute, renewed while the flood lasts.

That is acceptable, for the same reasons as in re-review 1:
- the address is 144 bits and secret
- the attacker can change no data
- every sender now recovers:
  - Google retries 5xx
  - Make keeps the bundle as an incomplete execution through Break (N2) and stays on
  - Zapier shows the error, and the run can be replayed
  - n8n shows the failed execution
- recovery is a new address (N4)
- Vercel Firewall is the shared guard at go-live

The only alternative is a Vault read for every key-less post, which is worse.

## Minor (non-blocking; fold into the next touch)

- **P1 The doc's 503 line is stale.** recipes.md:29 still says "more than 120 refused posts (wrong key or not JSON)". Since N3, "not JSON"
  counts only for Google lead forms, before the key is read. Suggested wording: "(a wrong key, or for Google Ads a body that is not
  JSON)".
- **P2 The Webhooks section words a stored status as the answer.** `deliveryWords` (describe.ts:597-598) prints "answer <status>"
  from `last_status`. After fix round 1 and fix round 2, that can be a status the sender never received:
  - a test lead shows "Delivered … (answer 202)" when the sender got 200
  - a signed post with nothing to save shows "Failed … (answer 422)" when the sender got 200

  The lead-sources card words it correctly; only the generic Webhooks row says "answer". Suggested fix: words for 202 ("test lead, started
  nothing") and 422 ("no name, email or phone") in `deliveryWords`, or drop the "answer" label for those two.

## Carried, unchanged

- **N6 and N7:** accepted.
- **N8:** the possibly flaky test `workflows.spec.ts:1454` stays with the Task 97 owner.
- **M7:** click through the Make, n8n and Google UIs before go-live. That includes Break's menu path and whether Google's Key field
  accepts the 50-character `whsec_…` key.
- **M9:** SecretBox's "I have copied it" stays with the design track.

## Sources

- [Make: scenario settings](https://help.make.com/scenario-settings)
- [Make: error handlers](https://help.make.com/error-handlers)
- [Make: incomplete executions](https://help.make.com/incomplete-executions)
- [Make Community: Break not creating incomplete executions](https://community.make.com/t/break-error-handler-not-creating-incomplete-executions-status-success-instead-of-warning/107675)
