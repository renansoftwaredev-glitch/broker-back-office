# Task R4c-1 rebase gate report

**Status:** DONE. Every step passed. No commit was made: no test needed a fix.

**Head:** 0ca5bf65 (lane 1 rebased onto origin feat c960eb4b, with Task 101 and C142, and the controller's e666edac follow-ups f1, f2, f3
and C163).

## Gate (one lock, taken with an exclusive create per EN337; checked before each step; 2026-10-19 00:04:59 to 00:40:42)

| Step | Result |
|---|---|
| `supabase db reset` (lane-1 stack), `seed:packs` (13 new packs), `demo:seed` | OK |
| `npm run test:db` | **6865 tests / 141 files, PASS** (00:05:57 to 00:09:18) |
| unit (`npm test`) | **5733 / 254 files passed** |
| `npm run test:int` | **794 / 79 files passed** |
| typecheck | 0 errors |
| lint | 0 errors, 2 warnings (the two older ledger mock files, 98-batch1.mjs and partners.mjs) |
| build | compiled |
| `gen:types` | no diff (git showed the file as modified for line endings only; no content change; restored) |
| e2e: conversations-suggest, conversations, calls-browser, calls-out, calls-transcripts, calls, invoices, workflows | **89 passed, 0 failed (89)** in 10.5 min (00:29:42 to 00:40:11) |
| `demo:reset` | done |

e2e per file: conversations-suggest 2, conversations 16, calls-browser 4, calls-out 1, calls-transcripts 2, calls 6, invoices 8,
workflows 50.

CPU during the e2e run: average 61.6% over 59 samples (every 10 s), maximum 100%.

## Notes

- The server log line `readThread` "could not load the contact (PGRST116)" did not appear in this run. C163 (`maybeSingle`, null when
  the contact is gone) is in this head.
- The lock was released after `demo:reset`.
