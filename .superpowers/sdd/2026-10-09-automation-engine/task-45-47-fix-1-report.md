# Tasks 45 + 47 fix round 1 report (lane 1)

**Status: DONE**

Branch feat/automation-engine, not pushed. One commit:

| Hash | Subject |
|---|---|
| 606c7602 | fix(hooks): lead sources lose no leads and the card follows each post (Tasks 45+47 fix round 1) |

## Fix round list
1. **I1 rate limit.**
   - Only refused posts (401, 400) to a resolved endpoint are counted (`hookRefused`, after `deliver`). The counter is checked before the body is read (`hookBlocked`).
   - Over 120 a minute the address answers **503** with `Retry-After: 60`.
   - A sender with the right key is never throttled.
   - The map holds one entry per real endpoint, so `clear()` is gone.
   - `REFUSED[429]` is removed, and the doc's answers line is fixed (503 explained, 422 added).
2. **I2 Google fallbacks.**
   - A person's mapping value may now be a list of 1 to 5 paths, and the first non-blank value wins (`personPath`).
   - Google email: `EMAIL`, else `WORK_EMAIL`. Phone: `PHONE_NUMBER`, else `PHONE_NUMBER_VERIFIED`, else `WORK_PHONE`.
   - The doc names these column ids.
   - The mapping editor shows a list joined with commas and splits it back on save. Its hint says paths are tried in order.
3. **I3 nothing saved.**
   - A post with no name, email or phone answers **422** `{ "error": "No name, email or phone" }`.
   - A signed (`standard`) sender still gets 200, because it retries any non-2xx, but the endpoint stores `last_status = 422`.
   - A row with only a fixed source (Google's "Google Ads") is no longer saved as a lead.
   - `REFUSED[422]` reads: "no name, email or phone came through. Check the names under Data: first_name, last_name, email, phone."
4. **I4 live status.**
   - While a row is open and its endpoint is on, the card calls `router.refresh()` every 5 s for up to 10 minutes. It stops on close, on "ok", or after 10 minutes. A shown key survives the refresh (client state).
   - A **Check again** button sits next to a waiting or refused status and starts a new 10 minutes.
   - The status line is now `role="status"`.
   - Step copy now says "The status below changes within a few seconds".
   - The e2e waits for "Last post refused", then "Lead received", with no reload, and checks that the key is still on screen.
5. **M1–M6.**
   - M1: the `spec.ts` header comment now says the source is the preset key.
   - M2: while the new key shows, the panel hides its own address, so the address appears once.
   - M4: field names are `code`, with the caveat "add `message` too if you have a contact field named message".
   - M5: each tool step says "It sends a real lead … To try it without that, add `test` with the value `true`". The tool presets now have `test_path: "test"`, and the route accepts `true` or `"true"` (Zapier's Data values are text). The doc says the same.
   - M6: the rotate text adds "Leads sent with the old key in between are refused", and for Google "…, and Google does not send them again."
- **M8 (process).** Each new e2e expectation was watched failing before the code:
  - Zapier: the address appeared twice (M2: received 2, expected 1).
  - Google: "Receiving leads" never showed without a reload (I4: 15 s timeout).
- **M9** carried to the design track (SecretBox's "I have copied it" reads as plain text).
- **M3 and M7:** no change, as ruled.

## TDD evidence (seen failing first)
- **Unit, 4 failed before the code:**
  - `hookBlocked/hookRefused` (missing)
  - person path lists
  - Google WORK_ fallbacks plus the doc column ids
  - `leadSourceStatus(422)` words
- **Integration, 7 failed before the code:**
  - `hooks.test.ts` M6: `last_status` 422
  - hooks-recipes, 4 tests: 121 good-key posts all 200 and 121 contacts; 503 + Retry-After 60 after 120 refusals, even for the right key; 422 for unmapped names, stored 422; `test: "true"` tagged test_lead with no event and no run
  - hooks-google-ads, 2 tests: work email and work phone saved; no person gives 422
- **A bug the new test caught:** a Google lead with only `COMPANY_NAME` saved a source-only contact. Fixed in the route with a "row has a person" check.
- **E2E:** the two red runs above.

## Gate
| Check | Result |
|---|---|
| `npm run test:db` | 108 files, 5,428 tests, PASS |
| Unit | 213 files, 5,087 tests passed |
| `npm run test:int` | 59 files, 556 tests passed |
| typecheck | clean |
| lint | 0 errors; 1 warning that predates this round (`.superpowers/.../mock-src/partners.mjs`) |
| `npm run build` | compiled |
| `npm run gen:types` | no diff (no migration this round) |
| E2E connections + workflows + design + navigation | see below |
| `npm run demo:reset` | run at the end |
| Impeccable detector on `lead-sources.tsx` | `[]` |

E2E detail:
- **Full run of all four specs:** 95 passed, 1 failed. The failure was `workflows.spec.ts:1454` (Task 97 folders: the "Move to…" menu item did not get focus within 5 s). Because the spec is serial, the rest of workflows did not run in that pass.
- **Rerun of workflows + design + navigation:** 98/98 passed, including that folders test.
- **Connections:** 12/12 in the first run. It also passed 12/12 after the fixes, before the gate.
- The folders failure is in a page this round does not touch, and it passed on rerun.

## Screenshots (re-shot)
`LEDGER\design\built\45-47\` holds `lead-sources-1440.png`, `lead-sources-390.png`, `connections-page-1440.png` and `connections-page-390.png`. They show:
- Zapier received.
- Make refused with the 422 words and Check again.
- Google Ads just set up, with its address shown once and Check again.

There is no sideways scroll at 390. A temporary spec took them; it was deleted and never staged.

## Concerns
- Polling refreshes the whole Connections page's server data every 5 s while a card is open and waiting (at most 10 minutes per round). This is acceptable for one owner. If the page grows heavy, switch to a small status endpoint.
- Field errors for one item of a path list (for example a 201-character second path) are keyed `mapping.fields.email.1` and show only in the form's general error, not under the field.
- `workflows.spec.ts` folders test (Task 97) failed once on menu focus timing; this may be a flaky test.
