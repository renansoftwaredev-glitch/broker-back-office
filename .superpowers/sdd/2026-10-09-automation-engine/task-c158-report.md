# Task C158 report: small bug bundle (lane 2)

**Status: DONE_WITH_CONCERNS.** Branch `feat/lane2v` on df2525fd, not pushed.

| # | Item | Result | Commits |
|---|---|---|---|
| 1 | C153 (browser TypeErrors on /hq and /clients) | Not reproduced; the capture now names the error's shape, so the next one is traceable | 8eaea7e4, db6f47fa |
| 2 | C156 (42501 "STOP in force") | Root cause found: the client is deleted while its page renders (e2e teardown). The product already fails closed; a guard test pins that | aec9c0b0 |
| 3 | C152 review m1 (IME Enter) | Fixed | 144b73f7 |
| 4 | C157 (Personalize caret) | Not done: not a contained change (why below) | none |

Every test run took the e2e lock first (the C154 lesson). Lane 1 held the lock for long stretches; I waited each time.

## 1. C153: browser TypeErrors on /hq (6) and /clients (4)

**What the capture stores.** `instrumentation-client.ts` sends `event.error` or `event.reason` to `reportBrowserError`. That keeps the route, the class name, the digest and up to 20 scrubbed stack frames, but never the message. `app_errors` does store the stack. So the staging rows hold frames, but HQ Health shows only page, kind, code and count, and the browser never sends a code. In a production build the frames point into minified chunks.

**Reproduction, all on lane 2.** A temporary probe spec ran the following. It was deleted afterwards and never committed.
- An owner with a funding client that has no billing record and no contacts (staging's state).
- /hq and /clients at 1440 and at 390 (the phone menu and title watcher).
- Quick back-and-forth through the sidebar.
- The network dropping while the bell, sidebar badges and command palette read.
- The session cleared in the middle, then the bell and badges reading again.

Result: **0 page errors and 0 reports to /api/errors.** Only console errors, which the capture does not record:
- `ERR_INTERNET_DISCONNECTED`;
- the bell's own "could not load the alerts {code: undefined}" after the session ended (it handles the failure).

I read every client component those pages mount: the sidebar badges, the bell, the command palette, the top bar, Getting started, Health and the client list. Each read is caught or guarded. I found no null-unsafe access.

**Leading hypothesis, not proven.** The last /hq error (Oct 18 01:30 UTC) falls in the controller's Release 5 Step 11 session in Renan's Chrome, with the browser extension driving the page. Code an extension runs in the page's own context reaches `window.onerror`. The Oct 15 /clients errors may be the same.

**Fix: the next one is traceable.**
- `src/lib/monitoring/scrub.ts` adds `errorShape(error)`. It turns the error's shape into a code using fixed patterns of the browser's own wording, which name code and never a value:
  - "Failed to fetch", "Load failed" or Firefox's NetworkError → `network`;
  - "Cannot read/set properties of null/undefined (reading 'p')" → `read.null.p` (the property is kept only if it is a plain identifier of at most 40 characters);
  - Safari's "null is not an object" → `read.null`;
  - "a.b is not a function" → `not_a_function.b`;
  - an error whose top frame is a `chrome-extension:`, `moz-extension:` or `safari-web-extension:` address → `extension`;
  - anything else → no code.
- `src/lib/monitoring/browser.ts` sends that code. `browserReport` and `app_error_record` already accept and re-check a code.
- Health already shows "TypeError (code)", so no UI change was needed.

**Tests (red first):**
- `tests/unit/monitoring/scrub.test.ts`: 13 new tests. Red: 12 failed ("errorShape is not a function"). Green: 20/20. They cover:
  - 10 shapes, each checked against the code pattern Health accepts;
  - other messages, including an email address in a property name or function name, giving no code or a bare `read.null`;
  - non-errors giving no code;
  - three extension addresses, including a real 32-character id that the scrubber turns into `[token]`.
- `tests/e2e/hq.spec.ts` (Health test): the page really throws `null.focus()` on a test-only address, and Health must show **"TypeError (read.null.focus)"**. With the one line in `browser.ts` removed, this failed with "…In the browserTypeError1". That is exactly the staging symptom, a bare "TypeError". With the line restored it passes.

**For staging:** once this ships, the next error shows its shape or "extension". The 10 existing rows keep no code. Their stored frames can be read only from the database (no `--linked` from here).

## 2. C156: "could not load the STOP in force { code: '42501' }"

**Cause: the client is deleted while its page is still rendering.** `contact_texts_stopped` answers 42501 in three cases:
- "client not found" when the contact does not exist (on purpose, so the answer does not reveal whether a contact exists);
- `require_client_access` failing;
- a session without MFA.

In the e2e runs at ≥99% CPU, the line appeared only at the end of a test that had timed out. The spec's `afterAll` then deletes the client while the abandoned page is still rendering on the server. The same runs also logged "could not load the texting setup (PGRST116)", meaning the client row was gone.

**Reproduction in the real app** (the same probe, lane 2): each round created a client and opened its inbox on a conversation.
- With no delete: **3/3 clean**.
- With the client deleted 150 ms into the load: **6/6 failed**. Three logged exactly `could not load the STOP in force { code: '42501' }`; three logged `could not load the contact (PGRST116)`, where another read lost the race first.
- No session or MFA path was involved: the session stayed valid throughout. The C152 reviewer's guess ("no session yet") does not match this evidence.

**Product: already safe, now pinned.**
- `readComposer` (and the contact page) pass the result through `rows()`. That throws "Could not load the STOP in force.", so the page shows its error page. It never shows the contact as textable.
- New unit test `tests/unit/conversations/inbox.test.ts`:
  - a failed STOP read must reject;
  - an empty STOP list gives `stopped: false`;
  - a STOP row gives `stopped: true`.
- It passes on the code as it is. With `stopped` computed from the data instead of through `rows()`, it fails: "promise resolved … instead of rejecting".

**No product change.** The 42501 is the right answer for a contact that is gone. The noise comes from test teardown racing an abandoned render.

## 3. C152 review m1: Enter while an input method is composing

- **Fix:** `composer.tsx` `onKeyDown` now begins with `if (event.nativeEvent.isComposing) return;`, as `text-with-values.tsx` already does.
- **Test (conversations.spec, the `/` test):** with the saved-replies list open on "Hi /on", a keydown Enter with `isComposing: true` must leave the box as "Hi /on" with the list still open; then a real Enter inserts.
  - Red: "Received: Hi Hi {{contact.first_name}}, this is…", meaning the reply was inserted.
  - Green: passes.

## 4. C157: Personalize insert with a frame-delayed caret, not done

I tried the contained version: write the value at once (`flushSync`), focus the field at once, and give the field to the menu's `finalFocus`.
- **Keyboard picks:** they would work, but I never saw the keyboard-built workflow test go green. That test runs after the 375 px one in its serial file, so it was skipped once the 375 px test failed.
- **Touch and mouse picks fail:** `workflows.spec` "at 375 px … puts in a value with Personalize" failed with the field not focused.

A focus log showed why. The library involved is `@base-ui/react` 1.8.0, `FloatingFocusManager`:
- The press focuses the menu item.
- My code focuses the field, which Base UI treats as a focus-out close; it sets `preventReturnFocus`, so `finalFocus` is ignored.
- The menu item, still under the pointer, takes focus back.
- When the menu unmounts after its close animation, focus lands on `<body>`.

So a synchronous insert fights the menu's own focus handling on the pointer path. A working version would need a keyboard-versus-pointer split in the click handler (for example `event.detail === 0`), which is brittle, or a change in how the menu closes. Both are beyond "contained".

I reverted both the source and the test, so C157 has no commit. The original frame-delayed code is unchanged, and the 375 px test passes on it, as before. C157 stays as the low-priority follow-up the C152 review described.

## Gate (lane 2, HEAD db6f47fa; every suite under the lock, one hold)

| Check | Result |
|---|---|
| typecheck | clean |
| lint | 0 errors, 2 warnings (the old ledger mock sources) |
| `npm test` (unit) | **247 files, 5632 passed** (was 5619: 12 scrub + 1 inbox) |
| `npm run test:int` | **75 files, 757 passed** |
| `npm run build` | passes |
| e2e `conversations.spec.ts` + `hq.spec.ts`, whole | **26 passed** |
| `npm run demo:reset` | done |

`workflows.spec` was not run whole: `text-with-values.tsx` ends up unchanged. Its two Personalize tests ran in the C157 attempt: on the attempted change the 375 px one failed and the keyboard one was skipped (it never ran).

## Concerns

1. **C153 is not root-caused.** The 10 staging rows predate this change, and I cannot read their frames from here. The extension hypothesis fits the 01:30 UTC timing but is unproven. After this ships, a new row says `extension`, `network`, `read.null.<prop>` or similar.
2. **C157 is unfixed** (see 4). A fast typist on a slow phone can still lose the first key or keys after picking a Personalize value.
3. **The C156 noise will keep appearing** in e2e runs where a test times out, because `afterAll` deletes clients while the abandoned page still renders. It is harmless: the page fails closed.

Ruling proposals (unnumbered):
- C156: a 42501 or PGRST116 logged right after an e2e test timed out is teardown noise, not a defect.
- C157: leave it as a low-priority follow-up until Base UI offers a way to hand focus to another element when an item is pressed, or an owner reports it.

## Fix round 1 (review I1, I2)

**Status: DONE.** Commits **b358afa9** (I1) and **40c22000** (I2) on db6f47fa, not pushed. Everything ran in one lock hold: the red checks, the fix applied, then the green checks.

**I1: keep only property names the platform defines** (`src/lib/monitoring/scrub.ts`)
- The property or function named in a message is kept only when it is a plain identifier and is defined on a built-in prototype: Object, Function, Array, String, Promise, Response, EventTarget, Node, Element or HTMLElement. The types are looked up at call time, and any that is missing is skipped.
- Otherwise the code is the bare `read.null`, `read.undefined`, `set.null` or `not_a_function`.
- This keeps `focus`, `length`, `textContent`, `then` and `json`. It drops a looked-up key that came from data, such as a person's name or a token.
- This applies to `not_a_function` too, as the brief asked. So `router.refresh is not a function` is now a bare `not_a_function`, and `response.json is not a function` stays `not_a_function.json`.
- **Tests (`tests/unit/monitoring/scrub.test.ts`):**
  - The unit tests run in Node.js, which has no DOM, so `Node` and `Element` are stubbed for the DOM cases (`vi.stubGlobal`) and unstubbed after.
  - New rows: `(reading 'Renan')` → `read.undefined`; a 32-character hex token `deadbeef0123abcd…` → `read.null`; `(setting 'Renan')` → `set.null`; `Renan is not a function` → `not_a_function`; `response.json is not a function` → `not_a_function.json`. `router.refresh` changed to a bare `not_a_function`.
  - **Red:** 5 failed of 25 (for example "Received: read.undefined.Renan" and "read.null.deadbeef0123abcd0123abcd0123abcd").
  - **Green:** 25/25.
- The review's n1 (re-check browser codes against this vocabulary on the server) is optional and not done.

**I2: Safari's Enter after composition ends** (`composer.tsx`)
- The guard is now `if (event.nativeEvent.isComposing || event.keyCode === 229) return;`.
- **e2e (the `/` test):** a second synthetic Enter keydown with `isComposing: false` and `keyCode` 229, set with `Object.defineProperty`, must leave "Hi /on" and the list open.
  - **Red:** "Received: Hi Hi {{contact.first_name}}, this is…" at :400.
  - **Green:** passes.

**Runs (lane 2, under the lock):**

| Run | Result |
|---|---|
| `scrub.test.ts`, red | 5 failed of 25 |
| `scrub.test.ts`, green | 25 passed |
| conversations `/` and IME test, red | failed at the 229 check |
| conversations `/` and IME test + `hq.spec.ts` whole, green | **11 passed** (1 + 10, including "TypeError (read.null.focus)") |
| typecheck | clean |
| lint | 0 errors, 2 warnings (as before) |
| `npm run demo:reset` | done |
