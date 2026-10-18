# Task R4b-2 fix round 1 report (lane 1)

**Status: DONE_WITH_CONCERNS** (all items done and green; one test:db file fails on Sundays, not this task's code: concern 1).

## Commits (feat/automation-engine, unpushed)

- `8b897f67` fix(calls): I-1, the browser identity `u<user id without hyphens>_c<client id>`.
- `83160b29` fix(calls): data: M-1, N-4, M-3, EN316/N-6, go-live N-5, N-8, M-6. Migration `20261018012623_calls_browser` edited in place (never pushed).
- `ef1af713` fix(calls): screens: EN315/M-6, M-2, M-4, M-5, M-7, N-1, N-2, N-3, N-7, and the regenerated types.

(The controller's `5112aae3` and `d7486b61` chore(sdd) commits landed between them.)

## Per item

- **I-1, done.** `voiceIdentity` = `u${userId.replaceAll("-", "")}_c${clientId}` (53 characters at most). `identityOf` parses `^client:u(8)(4)(4)(4)(12 hex)_c([1-9][0-9]{0,17})$` and puts the hyphens back. That is the one place it is parsed: voice/out's `From`, and the `[step]` leg's `To` for `answered_by`.
  - It is built in one place too, `voiceIdentity`: the token and the inbound `<Client><Identity>`.
  - Tests updated: the unit test, the integration test (`ident()` helper: the token, `browserFields`, the Dial, the leg's `To`) and the e2e `From`.
  - A new unit test checks real identities, including the longest (a random uuid, all-f, `Number.MAX_SAFE_INTEGER`), against Twilio's `^[A-Za-z0-9_]{1,121}$` and reads each back.
  - Brief defect: the brief prescribed `u<uuid>-c<id>`.
- **M-1, done.** `private.twilio_disconnected` runs `pg_advisory_xact_lock(hashtextextended('call_voice:' || old.client_id, 0))` before its Vault delete. That is the same lock `call_voice_store` takes.
  - pgTAP: after a Twilio connection's delete, this backend holds that advisory lock (checked through `pg_locks`).
- **M-2, done.** While a call is live the dialer says "Leaving this business's pages ends the call." Lifting the provider to the `(app)` layout stays a carry.
- **M-3, done.** Every token already GETs the App. `follow()` compares `voice_url` and `status_callback` with `browserAppUrls()`. When they differ, it POSTs `VoiceUrl`, `VoiceMethod`, `StatusCallback` and `StatusCallbackMethod` to `Applications/{AP}.json`.
  - It is best effort: a failure is logged as a code and tried again on the next token. An unread App (a non-404 failure) is skipped.
  - The mock gained the App update (POST `Applications/{AP}.json`).
- **M-4, done.** The provider no longer says "Calling …"; only the Call button's line does.
  - `connect` takes `onEnd`. The button clears its "Calling … in this browser." line when the call ends, unless another line replaced it.
- **M-5, done.** Browser, Both and `savedBrowser` now say "…while this business is open in the app."
- **M-6 / EN315, done.**
  - Decline and Escape call `call.ignore()`, never `reject()`.
  - The status says "Call declined here. Anyone else it rings can still answer."
  - Go-live §12(c) adds the real check: two people in the browser plus a forward number; one Declines; the others keep ringing.
- **M-7, done.**
  - The dialer has `data-dialer`. A ResizeObserver measures its height into `--dialer-h`.
  - `globals.css`: `html:has([data-dialer])` gets `scroll-padding-bottom: dialer + 2rem`, and the body gets `padding-bottom: dialer + 1rem`.
  - Under 48rem with a pinned bar, the dialer sits at `bottom: 4.5rem` (a Tailwind arbitrary variant on the element, because a base-layer rule loses to `bottom-4`). The padding there is dialer + 4.5rem and the scroll padding dialer + 6rem.
  - The dialer is capped at `100dvh - 6rem` and scrolls inside.
- **N-1, done.** `disconnect`, `cancel` and `reject` end the dialer. On `error` it ends only when `call.status() === "closed"`.
  - SDK microphone errors 31401 and 31402 say micBlocked or micMissing.
- **N-2, done.** Answer first runs `micProblem()`. If the microphone is blocked or missing, the pop-up shows the reason (role alert) and does not accept, so the call keeps ringing for the others. Decline stays available.
- **N-3, done.** "Call how?" closes on Escape (onKeyDown on the group) or Cancel, and focus returns to the Call button.
- **N-4, done.** `call_voice_store`'s `p_secret` now defaults to null (same signature, no overload). With no secret, the holder's own lease is deleted.
  - `voiceApp` calls it when `make()` fails, then rethrows.
- **N-5, done.** The go-live §4 block also inserts a Twilio connection, `conn_twilio_<client>` and `conn_twilio_voice_<client>`, and expects all 5 names gone. I ran the block locally and got the OK notice.
- **N-6 / EN316, done.** `call_browser_members` orders by assigned to the client first, then by `auth.users.last_sign_in_at desc nulls last`, then by user id, with a limit of 10. "Most recently active" is read as the last sign-in (see the proposals).
- **N-7, done.** `connect`'s catch awaits `browserCallFailed` before "Call from my phone" shows.
  - Note: Next queues server actions one at a time on the client, so the race was unlikely in practice.
- **N-8, done.** The go-live §12(c) Twilio line says that the purge leaves the key and the "Trifecta calls in the browser" App in the client's Twilio account, harmless without the secret, and to delete them in the Console when the client leaves.
- **N-9:** a process note only. No code.

## Tests seen failing first

- **Unit `token.test.ts`:** 3 failed. The identity, the longest identity against Twilio's pattern, and the token's identity.
- **pgTAP `calls_browser.test.sql`** (planned 45, now 53):
  - EN316's two order tests failed: the order was by id.
  - The N-4 block errored ("secret is empty").
  - After the EN316 and N-4 bodies were in, M-1's lock test failed alone (test 46), then passed with the lock.
- **Integration `calls-browser.test.ts`** (8 tests, now 10):
  - N-4 timed out: the held lease meant BUSY.
  - M-3 failed: the App kept the old address.
  - The inbound Dial order was updated for EN316.
- **Unit `words.test.ts`:** the new M-5 test failed.
- **e2e `calls-browser.spec.ts`**, under the lock, with the UI changes reverted. The spec is serial, so I ran each test alone, plus soft-assertion copies of test 1 (temporary files, deleted).
  - N-3: Escape left "Call how?" open.
  - EN315: `rejected` was true, `ignored` false.
  - N-2: no alert in the pop-up.
  - M-5: the old saved words.
  - M-4: 2 status regions said "Calling (312) 555-0111", and the line stayed after Hang up.
  - M-2: no leave line.
  - N-1: the dialer disappeared after a non-closing error.
  - M-7, two failures:
    - the dialer bottom was 828, below the pinned bar's top at 780;
    - the page end was 844, below the dialer top at 475. Measured on `main`'s bottom after scrolling to the end; it was re-run with only `globals.css` reverted.
  - After the fix: 4/4 passed.
- **The shim** gained `status()` and `fail(code, close)`.

## The gate (553xx, app 3100; every full suite under the lock)

- **db reset, seed:packs, demo:seed:** OK.
- **gen:types:** no diff after the reset. The p_secret-optional change itself is committed in ef1af713.
- **test:db:** 137 files, 6739 tests, **7 failed, all in `conversation_composer.test.sql`** (tests 46, 48, 50, 52, 55, 56, 86). It failed the same way alone once (CPU 55–64%). See concern 1. `calls_browser` 53/53.
- **unit:** 249 files, **5628/5628**.
- **int** (verbose to a file): 76 files, **767/767**.
- **typecheck:** OK.
- **lint:** 0 errors. The 2 warnings are in the ledger's `design/mock-src/*.mjs`, not code.
- **build:** OK. `.next/static` holds no `__voiceShim`.
- **e2e** (calls, calls-out, calls-browser, conversations, settings): **38/38 passed** (4.7 min).
- **demo:reset:** OK.

## Deviations

1. **N-4 reuses `call_voice_store`** with no secret, instead of a new release function. It is the same lock and signature with no new grants. Only the holder's own lease goes.
2. **M-3 does not fail the token** when the App update fails. It logs `{code, clientId}` and retries on the next token.
3. **N-2 checks the microphone before `accept()`.** The call stays ringing with the reason shown, rather than accepting and failing. The SDK's 31401 and 31402 on a live call are also put into words (N-1's handler).
4. **M-7's phone offset is on the element** (`max-md:[html:has([data-pinned-bar])_&]:bottom-[4.5rem]`), not in `globals.css`. A base-layer rule loses to Tailwind's `bottom-4` utility.
5. **Screenshots in `design/built/r4b-2/` were not retaken.** The e2e asserts the 390 geometry instead.

## Concerns

1. **`conversation_composer.test.sql` fails on Sundays (not this task).**
   - The fixture's `open` zone needs local 13:00–18:00 on a weekday (`isodow < 7`).
   - On a Sunday between about 06:00 and 23:00 UTC, no zone on Earth is at a weekday afternoon (Saturday afternoon has ended everywhere, and Monday afternoon has not started anywhere). So `open` is null, the contacts get no zone, and the claim answers QUIET_HOURS.
   - The run was at 10:5x EDT Sunday. The failure is deterministic, not load. It comes from R4a-2 (b11524ff/93d9f527).
   - Fix proposal: let `open` fall back to any zone at 13:00–18:00 on Monday to Saturday, or pin `now()` in the file. Needs a ruling or its own small task.
2. **Nothing has run against real Twilio.** The go-live §12(c) line now lists:
   - the identity form (a call each way);
   - Decline = ignore while others ring;
   - an empty `To`;
   - the purge's leftovers.
3. **EN316's "most recently active" is the last sign-in**, which a session refresh does not update. Someone signed in for days ranks by that sign-in.
4. **M-2 is the smallest fix.** Leaving the client's pages still hangs up. The carry: lift PhoneProvider to `(app)` and keep a live call's Device.
5. **Cherry-pick note:** lane 2 overlaps as before. This round touches `globals.css` (one block after the pinned-bar rule) and `docs/go-live.md` (§4's block and the §12(c) Twilio line).

## Ruling proposals (unnumbered)

- **The browser identity** is `u<user id without hyphens>_c<client id>`, letters, digits and underscores only. The brief's hyphenated form is withdrawn. Cost: none.
- **"Most recently active" for the ring cap** means `auth.users.last_sign_in_at`. Cost: a refresh-only session ranks by its old sign-in. Upgrade: stamp a time on each token mint.
- **Decline's words:** "Call declined here. Anyone else it rings can still answer." Cost: none.
- **The composer test's Sunday gap** (concern 1): fix the fixture in a small task. Cost: a red test:db on Sunday mornings until then.

## Rebase and gate (after re-review 1, Approved)

**New head: `118f57c9`.** Unpushed. It is 17 commits on origin/feat/automation-engine `74f617a4`: the R4b-2 code plus the controller's chore(sdd) commits.

**N-10 and N-11:** commit `38cfdda0` before the rebase, `118f57c9` after it.
- **N-10:** `decline()` posts the CallSid on the BroadcastChannel, so the person's other tabs stop ringing too.
- **N-11:** Answer has `aria-disabled` while `micProblem()` runs (`Ringing.checking`), and a second press returns early.
- **Seen failing first:** e2e "a call in shows…", run alone under the lock.
  - N-10 first: the other tab's pop-up stayed (line 198).
  - With N-10 in, N-11 failed: Answer never had `aria-disabled` (line 209).
  - The stand-in gained `__voice.micDelay`, so the microphone check can be held open.
  - After both fixes, calls-browser passed 4/4.

**Rebase:** `git fetch origin && git rebase origin/feat/automation-engine` gave 17/17 with no conflicts. **Re-stamp: no.** `20261018012623_calls_browser.sql` already sorts after feat's newest, `20261017212339_calls_outbound.sql`.

**Gate on `118f57c9`** (553xx, app 3100; every full suite under the lock):
- **db reset, seed:packs, demo:seed:** OK.
- **gen:types:** no diff (identical once line endings are set aside).
- **test:db:** 137 files, 6739 tests, 6732 passed.
  - 7 failed, all in `conversation_composer.test.sql`: tests **46, 48, 50, 52, 55, 56, 86** (the weekday-afternoon tests).
  - The gate ran on Sunday 2026-10-18, so these are **accepted under Ruling EN320**.
  - All other files passed, `calls_browser` 53/53.
- **unit:** 250 files, **5637/5637**.
- **int:** 76 files, **767/767**.
- **typecheck:** OK.
- **lint:** 0 errors. The 2 warnings are in ledger mock files.
- **build:** OK. No `__voiceShim` in `.next/static`.
- **FULL e2e:** 418 tests: **410 passed, 2 failed, 6 did not run** (the 6 skipped after the failures in serial groups), 42.8 min. Both failures are in `conversations.spec.ts`:
  - **:532**, "a demo agency's composer offers Text and records a send as Demo: not sent": `Demo: not sent.` was not visible (line 551).
  - **:647**, "a note with an @mention…": the note read "…staff@example.com bout the rattle…a". This is the known keystroke-order race after the @ picker (C142 (q) / C152, which lane 2 is fixing).
  - The dev server logged repeated `Error: aborted` / ECONNRESET during the run.
  - **CPU right after the run: 76%, 83%, 95%.** Top processes by CPU time: TextInputHost (187k s), Discord, explorer, Docker, Battle.net.
  - **The failed file alone, once, under the lock: `conversations.spec.ts` 16/16 passed.** This is a load finding. Neither test touches R4b-2 code. It needs a ruling.
- **demo:reset:** OK.

**N-12 screenshots** were retaken during the e2e slot, at 1440 and 390, into `LEDGER\design\built\r4b-2\`:
- `my-calls`, `call-how`, `dialer` and `incoming`;
- new: `dialer-end` (scrolled to the end: the page clears the dialer, and the dialer sits above Send a message, with the leave line);
- new: `incoming-mic` (the blocked-microphone alert in the pop-up).

The temporary spec was deleted from `tests/e2e/`. Its new version is kept as `design\mock-src\shots-r4b2.spec.ts.txt`.

**EN321 check of :532** ("a demo agency's composer offers Text and records a send as Demo: not sent"):
- Command: `npx playwright test tests/e2e/conversations.spec.ts:532 --repeat-each=3`, alone, under the lock.
- **Result: 3 passed, 0 failed** (1.4 min).
- CPU before the run: 60%, 70%, 95%. CPU after: 52%, 52%, 44%.
- So :532's failure in the full run counts as load under EN321.
- :647 is the known C152 caret race (a wrong value) and is handled separately.
- demo:reset: OK. Head unchanged at `118f57c9`, unpushed.
