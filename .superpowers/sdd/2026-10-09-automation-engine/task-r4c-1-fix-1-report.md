# Task R4c-1 fix round 1 report

**Status:** DONE

**Commit:** 41a224cd fix(conversations): Task R4c-1 fix round 1 (on feat/automation-engine, not pushed, not rebased)

## Per finding

1. **I1 (required).** `src/lib/conversations/suggest.ts`: `replyInput` now runs each message body through `hide`. `hide` applies the
   transcript `mask` first, then replaces email addresses (`/[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/gi`) and phone-like numbers with
   "[removed]". Phone-like means 7 or more digits with `+ ( ) . -` or single spaces between them, with an optional `+` or `(` before
   and `)` after. The mask already removes a long international number like "+13125550199" (8 or more digits) but leaves its "+", so
   a "+[removed]" also becomes "[removed]".
   - Unit tests: "(312) 555-0199", "+1 (312) 555-0199", "555-0199", "312.555.0199", "+13125550199" and "ana.silva+jobs@example.co.uk" are
     removed. "between 8 and 10 am", "10/18/2026", "unit 4B" and "2 units" stay.
   - Integration: the fixture's inbound body now holds "(212) 555-0199" and "ana.silva@example.com". The AI step's input shows
     "[removed]" for both. The Claude mock now keeps request bodies when started with `keepBodies` (off by default, so the e2e use is
     unchanged). The test asserts the body that reached the mock holds none of "4111", "555-0199", "5550199", the email, "example.com"
     or the note, and that it does hold the thread's words. The log check also covers both values.
2. **m1.** `page.tsx`: `suggestOn` now runs in `Promise.all` with `readComposer`. A failed `ai_step_facts` read logs
   `suggest reply: the AI add-on was not read` with its code and the client id, then returns false. The page never fails because of it.
3. **m2.** A demo agency never gets Suggest reply:
   - The page passes `isStatusOnly(...) || demo` to `suggestOn`, so the button is absent.
   - The action reads `agencies!clients_agency_id_fkey(is_demo)` with the conversation, under the member's session. A demo agency is
     refused with `off` before anything else, like a status-only client.
   - Integration test: a demo agency's client with the AI add-on gets the `off` words and no AI call.
4. **m3.** `composer.tsx`: on a refusal, `setSuggesting(false)`, the notice and the error are applied in one `flushSync`, then focus goes to
   the Suggest reply button. The e2e now checks `toBeFocused()` on the button after the refused answer.
5. **m4.** `step.ts`, kind `reply`, sms only:
   - The output's ‘ ’ “ ” become ' and ".
   - The text prompt adds "Plain characters only: straight quotes and apostrophes, no emoji".
   - An email is unchanged.
   - Unit case added (both channels).
6. **m5:** skipped, as told. C161 and C162 not touched. The report's minute arithmetic for conversations.spec:448 (m6) was wrong, as the
   review says. The cause is the slot on the hour's edge, not the 7 minutes.

## TDD

With the lock held, the new tests were run before the code changed. They failed for the right reasons:
- unit: 2 failed / 40 (the phone/email case and the curly-quote case);
- integration: 2 failed / 4 (the thread still held "(212) 555-0199" and the email; the demo agency got an AI suggestion, not `off`).

## Gate (under Worktrees\e2e.lock, exclusive create per EN337, 22:53:57 to 22:58:15; checked before each run)

| Step | Result |
|---|---|
| unit `suggest.test.ts` + `step.test.ts` | **40 / 40 passed** |
| integration `reply-suggest.test.ts` | **4 / 4 passed** |
| e2e `conversations-suggest.spec.ts` | **2 / 2 passed** (run twice: see below) |
| typecheck | 0 errors |
| lint (`npm run lint`) | 0 errors, 2 warnings (the two older ledger mock files) |
| `demo:reset` | done |

No page or composer unit file exists, so there was none to run.

## Notes

- The server log line `readThread` "could not load the contact (PGRST116)" appeared again in the first e2e run of this round (both tests
  passed). It did not appear in a second run straight after. This is its second sighting, so I report it as asked ("watch for it"). The
  first time (task gate) it was logged between the first test's pass and the second's. This time the output does not show which test was
  running. It was not investigated further.
- No migration in this round.
