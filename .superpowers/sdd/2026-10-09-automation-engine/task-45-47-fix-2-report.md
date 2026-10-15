# Tasks 45 + 47 fix round 2 report (lane 1)

**Status: DONE**

Branch feat/automation-engine, not pushed. One commit:

| Hash | Subject |
|---|---|
| abeb5c76 | fix(hooks): a test lead is never shown as a live one; Make keeps its scenario on (Tasks 45+47 fix round 2) |

## Fixes
- **N1, test lead stored as 202.**
  - Route: a test lead still answers 200, but the endpoint stores `last_status = 202`. This covers both the tools' `test` true / `"true"` and Google's `is_test`.
  - `leadSourceStatus(at, 202, zone, { testField })`:
    - tone `wait`, so the card keeps checking and shows "Check again"
    - chip and title "Test lead received"
    - text "<time>: saved with the tag test_lead, and it started nothing."
    - For Zapier, Make and n8n (presets with `test_path: "test"`), the page passes `testField`, which adds " Take “test” out before you turn it on." Google's card leaves that line out, because Google marks its own tests.
- **N2, Make error handling.**
  - The Make card and recipes.md get a step: turn on **Store incomplete executions** in the scenario settings, then add a **Break** error handler to the HTTP module.
  - Source: https://help.make.com/scenario-settings, fetched 2026-10-15. The setting is named "Store incomplete executions", and the page says a scenario that starts with an instant trigger "is deactivated immediately once the first error has occurred".
  - The Break handler stores the failed bundle as an incomplete execution (Make help "Break error handler" and "automatic retry of incomplete executions", found by search 2026-10-15).
  - The exact menu path for adding the handler (third-party guides say right-click the module, then "Set up error handling") is left for the M7 click-through, so the copy names only the handler.
- **N3, rate-limit counting.**
  - `Answer.refused` is set on 401 and on the 400 returned before the key is read (payload-key mode, `INVALID_JSON_UNKEYED`). Only those count.
  - A header-key sender with a good key that sends form bodies gets 400 every time and never 503.
- **N4:** recipes.md says that a new key keeps the same address, so after a flood you delete the lead source and set it up again. It also explains test leads and says to take `test` out before going live.
- **N5:** the mapping editor's hint says a path with a comma in it cannot be entered.

## Tests seen failing first
Before the code, 4 tests failed:
- **Unit:** `describe.test.ts`, the lead source status test (202 words, `testField` line, 200 unchanged).
- **Integration:**
  - hooks-recipes "a tool's own test record…": `last_status` 202
  - hooks-recipes "400s after a good key are not counted…": 121 form-body posts with a good key are all 400, then a good post gets 200
  - hooks-google-ads "test data is accepted and tagged test_lead": `last_status` 202

All 4 passed after the code. The Google e2e expectation changed from "Receiving leads" to "Test lead received", "…started nothing." and a visible Check again, with no "Take “test” out". It was updated along with the code, so it was not watched red this round.

## Gate
| Check | Result |
|---|---|
| `npm run test:db` | 108 files, 5,428 tests, PASS |
| Unit | 213 files, 5,087 tests passed |
| `npm run test:int` | 59 files, 557 tests passed |
| typecheck | clean |
| lint | 0 errors; 1 warning that predates this round (`.superpowers/.../mock-src/partners.mjs`) |
| `npm run build` | compiled |
| `npm run gen:types` | no diff |
| E2E connections + workflows + design + navigation | 110/110 passed in one run |
| `npm run demo:reset` | run at the end |

## Screenshots (re-shot)
`LEDGER\design\built\45-47\` holds `lead-sources-1440.png`, `lead-sources-390.png`, `connections-page-1440.png` and `connections-page-390.png`. They show:
- Zapier with a `test` lead: "Test lead received", with the take-out line and Check again.
- Make with the new error-handler step, refused with the 422 words.
- Google Ads with "Send test data": "Test lead received", without the take-out line.

There is no sideways scroll at 390. A temporary spec took them; it was deleted and never staged.

## Carried, unchanged
- **N6 and N7:** accepted.
- **N8:** the possibly flaky test `workflows.spec.ts:1454` belongs to the Task 97 owner. It passed in this round's run.
- **M7:** click through the Make, n8n and Google UIs before go-live. That includes the Break handler's menu path, and whether Google's Key field accepts the 50-character `whsec_…` value.
- **M9:** SecretBox's "I have copied it" is for the design track.
