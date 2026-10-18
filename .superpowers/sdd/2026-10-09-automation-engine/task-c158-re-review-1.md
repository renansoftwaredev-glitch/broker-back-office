# Task C158 fix round 1: scoped re-review (lane 2)

**Verdict: Approved.** b358afa9 fixes I1 and 40c22000 fixes I2, both on db6f47fa (`feat/lane2v`). This was a read-only review with no runs: the run results below are the report's. The working tree is clean apart from the known untracked `design/built/33/`.

## I1: fixed (`src/lib/monitoring/scrub.ts:95-107`)

**No data-derived key can reach the code.**
- A name is kept only if two things hold: it passes the identifier test, and `name in <Platform>.prototype` for one of ten built-in types (`builtIn`, :96-101).
- So a kept name always belongs to a fixed, public vocabulary: the members of Object, Function, Array, String, Promise, Response, EventTarget, Node, Element and HTMLElement.
- A looked-up key from data (a person's name, a token, an id) is never kept unless it happens to equal one of those platform words. Platform words are lowercase or camelCase (`title`, `hidden`, `focus`), so even then the stored word is the platform's word, not personal data.
- The hostile cases now give bare codes, as tested:
  - `Renan` gives `read.undefined`, `set.null` and `not_a_function`;
  - the 32-character hex token gives `read.null`.
- `not_a_function` goes through the same gate (`named`, :102), so `Renan is not a function` gives a bare `not_a_function`.

**The built-in list is sensible.**
- It keeps the names that help diagnosis: `focus` (HTMLElement), `textContent` (Node), `length` (Array, String, Function), `then` (Promise), `json` (Response), `addEventListener` (EventTarget).
- Losing app-specific names such as `refresh` is the right trade under EN178.
- The types are looked up at call time and skipped when missing, so the code is safe under SSR and in Node.

**`prop in` is safe for odd keys.**
- `in` performs a property check (HasProperty) and never calls a getter.
- `"__proto__"`, `"constructor"`, `"toString"` and `"hasOwnProperty"` are all found through `Object.prototype` and kept. They are language words, not data.
- `__proto__` only matters when it is assigned. Here it is only tested for and copied into a string. The result matches the server's `CODE` check, and nothing is ever set on an object.

**The tests are sound.** Node.js has no DOM, so `vi.stubGlobal` gives `Node` and `Element` the two members the cases need, and `unstubAllGlobals` removes them afterwards. The report shows red (5 failed, e.g. `read.undefined.Renan`) and then green (25/25).

**n1 (nit).** If something has replaced a built-in type with a Proxy whose `has` trap throws, or with a throwing `prototype` getter, `errorShape` throws. An extension is the only likely source. That exception is caught by `reportBrowserError`'s `try` (`browser.ts`), so the page never breaks; only that one report is lost.
- Optional fix: a `try { … } catch { return false; }` inside `builtIn`.

## I2: fixed (`composer.tsx:203-205`)

- `isComposing || event.keyCode === 229` covers Safari's Enter that confirms a word, which arrives after `compositionend` with `isComposing` false and key code 229.
- React's keydown `keyCode` reads the native event's `keyCode`, so the e2e's `Object.defineProperty(…, "keyCode", { value: 229 })` exercises the real path.
- The red ("Received: Hi Hi {{contact.first_name}}…" at :400) and the green were both seen.
- A desktop key is never 229 unless an input method is handling it.
- **Not tested: Android keyboards.** Some Android keyboards send 229 for keys while a word is being composed. If one sends the Enter that picks a saved reply that way, it would now confirm the word instead, and a second Enter would insert. Tapping an option (the usual way on a phone, through the mousedown path) is unaffected.

## Runs (from the report, under the lock)

| Run | Result |
|---|---|
| `scrub.test.ts` | red 5/25, then green 25/25 |
| conversations `/` and IME test + `hq.spec.ts` | 11 passed, including "TypeError (read.null.focus)" |
| typecheck | clean |
| lint | 0 errors |
| `demo:reset` | done |

**Verdict: Approved.** n1 is optional. C158 as a whole (8eaea7e4, aec9c0b0, 144b73f7, db6f47fa, b358afa9, 40c22000) is approved to cherry-pick.
