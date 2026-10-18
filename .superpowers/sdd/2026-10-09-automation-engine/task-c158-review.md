# Task C158 review: small bug bundle (lane 2)

**Verdict: Needs fixes (two, each a line or two).** Commits 8eaea7e4, aec9c0b0, 144b73f7 and db6f47fa on df2525fd (`feat/lane2v`): 7 files, +99/-4. This was a read-only review, with no runs. The working tree is clean apart from the known untracked `.superpowers/…/design/built/33/`. No probe spec was left behind.

## 1. C153: `errorShape` (`src/lib/monitoring/scrub.ts:91-110`)

### I1 (Important, privacy): a computed property name is a value, and it is kept

The `read`/`set` pattern (:96) keeps `m[3]` whenever it is a plain identifier (`IDENT`, :94). In the browser's wording, `m[3]` is the key that was looked up. For `obj.focus` that key is code. For `obj[key]`, where `obj` is null or undefined, it is the value of `key`.

Results, worked out by hand from the regexes:

| Message | Code |
|---|---|
| `Cannot read properties of undefined (reading 'Renan')` (e.g. `byName[contact.first_name]` on an unloaded map) | `read.undefined.Renan`: a person's name is stored |
| `Cannot read properties of null (reading 'deadbeefdeadbeefdeadbeefdeadbeef')` (a key that is a token, starting with a letter, 40 characters at most) | the token is stored. `scrubStack`'s `[token]` scrub does not apply to the code, and `CODE` (:18) at the server and `app_error_record` both accept it. |
| `… (reading 'ann@example.test')`, `… (reading '4111111111111111')`, `… (reading '078-05-1120')`, a UUID | `read.null`: safe. `@`, a leading digit or `-` fails `IDENT`. |
| `… (reading 'a') and 'Renan')` | `read.null`: safe. `[\s\S]*` swallows it all and fails `IDENT`. |

So the guarantee in the comment ("never a value") and in EN178 does not hold for computed keys. A key shaped like an identifier (a name, or a short token or id that starts with a letter) can reach `app_errors.code` and HQ Health.

**Fix: keep the property only when the platform itself defines it,** for example `prop in` `Element.prototype`, `HTMLElement.prototype`, `Node.prototype`, `Array.prototype`, `String.prototype`, `Promise.prototype`, `Response.prototype` or `Object.prototype`, guarded with `typeof … !== "undefined"` for unit tests. Otherwise drop it and use the bare `read.null`.
- That keeps the useful cases (`focus`, `length`, `then`, `json`, `textContent`) and the e2e's `read.null.focus`, and stores no data-derived key.
- Add the two hostile rows above (a name, and a 32-character hex token) to `scrub.test.ts`, expecting a bare `read.null`/`read.undefined`.
- Simpler alternative: always drop the property.

### The rest of `errorShape` is sound

- **`not_a_function` (:98).** Browsers write the expression's source text there, not a value. A computed call (`obj[k] is not a function`), `(intermediate value).x`, and Safari's longer `… (In 'f()', 'f' is undefined)` all fail the anchored pattern and give no code. An email address fails it too (tested).
- **`network` (:95)** and **`read.null` from Safari (:97)** keep nothing from the message.
- **`extension` (:105).** It reads only the top frame after `scrubStack`, which keeps lines shaped like frames. A message cannot inject anything but the fixed word "extension".
- **No ReDoS risk.** Each repeated group in :98 ends in a literal `.`, so the match runs in roughly linear time even on a long hostile message.
- **Never throws.** `errorShape` runs inside `reportBrowserError`'s `try` (`browser.ts:14-25`).

### The hq.spec "make the page throw" hook cannot ship

No source file gained a hook or route. The throw happens inside the test's own `page.evaluate`, which calls `history.replaceState` to `${route}/live` and then `setTimeout(() => null.focus())`, all in the browser under test.
- `removeAppErrors(route)` deletes by prefix (`tests/e2e/users.ts:813-814`), so the `/live` row is cleaned up too.
- The mutation check the report gives (dropping the `code` line brings back the bare "TypeError") is the right red.

### n1 (nit, older than this task)

`/api/errors` accepts any `code` that matches `CODE` from any caller (`browserReport`, :82). It could re-check browser codes against the shape vocabulary: `^(network|extension|(read|set)\.(null|undefined)(\.<ident>)?|not_a_function\.<ident>)$`. That would be defence in depth on the server. Optional.

## 2. C156: the STOP read: analysis right, guard real

- **The analysis matches the function.** `contact_texts_stopped` (`supabase/migrations/20261013053455_contact_dnd_fixes.sql`) raises 42501 "client not found" when the contact row is gone, before it checks access or MFA. A client deleted mid-render (cascading to its contacts) gives exactly that.
  - The reproduction (6/6 with a delete 150 ms in, 3/3 clean without one, the session valid throughout) fits.
  - My C152 guess ("no session yet") was wrong. I accept the correction.
- **The guard test is real.** In `tests/unit/conversations/inbox.test.ts`:
  - A failed RPC must reject with "Could not load the STOP in force.".
  - A `stopped` computed from `data` without `rows()` would resolve `false` and fail the test, as the report shows.
  - The empty and non-empty cases pin both branches.
- **Not covered:** the contact page's own read of the same RPC (`page.tsx:131`) goes through the same `rows()` helper, so the guarantee holds there too, but no test pins that path. Acceptable.

## 3. The IME guard (`composer.tsx:203-204`)

### I2 (Important): `isComposing` alone misses Safari

- Chrome, Edge and Firefox fire the Enter that confirms a word with `isComposing: true`, so the guard covers them.
- Safari on macOS (WebKit, a long-standing bug) fires that keydown **after** `compositionend`, with `isComposing: false` and `keyCode: 229`. A Safari user typing Japanese or Chinese after "/" or "@" still has the confirming Enter insert the picked option.
- **Fix:** `if (event.nativeEvent.isComposing || event.keyCode === 229) return;`.
  - It is safe: 229 is only sent while an input method is handling the key, and an Android keyboard's Enter is 13.
  - Add a second synthetic keydown to the e2e with `keyCode: 229` and `isComposing: false`. `keyCode` is not in the `KeyboardEvent` constructor, so set it on the event with `Object.defineProperty` before dispatching.
  - `text-with-values.tsx:214` has the same gap and could take the same line. That is optional here.

The existing e2e check (a synthetic `isComposing: true` Enter leaves "Hi /on" with the list open, then a real Enter inserts) is correct, and its red was seen.

## 4. C157: the revert is complete

`git diff df2525fd HEAD --stat` lists neither `src/components/text-with-values.tsx` nor `tests/e2e/workflows.spec.ts`, and no untracked probe remains. The Base UI focus analysis is plausible. The press-then-focus fight on the pointer path is a known `FloatingFocusManager` behaviour, and splitting on `event.detail === 0` would be brittle. Not doing it was the right call.

## The rulings made from the report

- **EN323 (teardown noise): agree, if it is kept narrow.** It applies only to a 42501 or PGRST116 logged after a test in that run timed out or failed, while its `afterAll` was deleting clients. The same log in a run where every test passed, or outside teardown, is a defect to chase. It never excuses a test failure in itself.
- **EN324 (C157 parked): agree.** Keep it low priority until Base UI can hand focus to another element when an item is pressed, or an owner reports a lost key.

## The gate (from the report, not re-run)

| Check | Result |
|---|---|
| typecheck | clean |
| lint | 0 errors |
| unit | 5632 |
| int | 757 |
| build | passes |
| conversations + hq e2e | 26 passed |
| `demo:reset` | done |

After I1 and I2: re-run `scrub.test.ts` (with the new hostile rows), the conversations `/` test, and `hq.spec`, under the lock.

**Verdict: Needs fixes: I1 (keep only platform-defined property names in the code) and I2 (add `keyCode === 229` to the IME guard).** Everything else is approved as is.
