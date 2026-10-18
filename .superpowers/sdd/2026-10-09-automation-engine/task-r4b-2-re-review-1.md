# Task R4b-2 re-review 1: fix round 1 (calls in the browser)

Fix commits `8b897f67`, `83160b29` and `ef1af713` on `d6221120` (feat/automation-engine, unpushed). Reviewer: opus, 2026-10-18. Read-only.

**Verdict: Approved.** All 17 original findings are fixed or closed. Nothing new is Critical, Important or Minor. There are 4 new Nits; none blocks.

## What I did

- **Tests: none run.** `e2e.lock` is held by lane 2 (C152, since 11:35:33), so per the rules I ran no test.
- **Static review** of the three code commits: 16 files, +345/−77. The two chore(sdd) commits in between hold no code.
- **Catalog read** on lane 1's database (`supabase_db_AI_CRM_Platform_Engine`, 55322): one read-only query, no writes. It matches the report's db reset.
  - The newest migration applied is `20261018012623`.
  - There is exactly one each of `call_voice_store(bigint,uuid,text)`, `call_voice_claim`, `call_browser_members`, `call_start(bigint,bigint,bigint,text,boolean,text)` and `private.twilio_disconnected()`.
  - All are definers with `search_path=""`.
  - Their ACLs are unchanged:
    - the three `call_voice`/`members` functions: postgres and service_role;
    - `call_start`: postgres and authenticated;
    - the trigger: postgres only.
  - The live bodies hold the round's changes: the `call_voice:` lock in the trigger, `p_secret text DEFAULT NULL` with the null branch, and `last_sign_in_at` in the members read.
- **The installed SDK (2.18.5).** I read `Call.prototype.ignore`, `reject` and `accept` in `es5/twilio/call.js`, and Device's `onIgnore` in `es5/twilio/device.js`.
- **send_gate, call_record and health_check are untouched.** No fix commit touches them. The migration's only edits are `call_browser_members`, `call_voice_store` and `twilio_disconnected` (plus the header comment).

## Findings checked

**I-1, fixed.** The identity is built in one place and parsed in one place, and it cannot be spoofed.
- **Built once.** `src/lib/calls/token.ts:14` `voiceIdentity` builds `u<32 hex>_c<id>`, at most 53 characters. Both uses call it:
  - the token, at `src/lib/actions/calls.ts:194`;
  - the inbound `<Identity>`, at `voice/[step]/route.ts:205`.
- **Parsed once.** `identityOf` (`token.ts:18`) has two callers: `voice/out/route.ts:83` and `voice/[step]/route.ts:221`. It requires lowercase hex in the 8-4-4-4-12 groups and puts the hyphens back.
- **Twilio's pattern.** The unit test pins `^[A-Za-z0-9_]{1,121}$` against the longest real identity, and checks that the user and client read back.
- **Not spoofable:**
  - The identity is only a check, never a choice. voice/out finds the call by its id, then checks the per-call key hash, then that the AccountSid matches the call's client.
  - Only then must `From` equal both `placed_by` and that call's `client_id` (`route.ts:84`). The signature is then checked with that client's Auth Token.
  - Nothing in the request picks a client or a number. The Dial is `call_connect`'s stored contact.
  - The inbound side sets `answered_by` only when the leg's `To` names this client (`[step]/route.ts:222`), on a signed request.
  - The identity comes from a server-minted token: the session's user id, and a clientId that passed the RLS read.

**M-1, fixed, and the lock order cannot deadlock on Disconnect.**
- **Disconnect's order.** It locks:
  1. the `connections` row;
  2. its `phone_numbers` rows;
  3. the `messaging_settings` row;
  4. then the `call_voice:` advisory lock (`migration:226`).
- **What store and claim touch.** `call_voice_store` and `call_voice_claim` take the advisory lock first (`:170`, `:194`). After it they touch only `voice_leases`, `vault.secrets` (the `conn_twilio_voice_` row) and `connection_secret_store`'s own per-name advisory lock. None of these is locked by Disconnect before its advisory lock. Their read of `connections` is a plain MVCC `exists`, with no row lock. So there is no cycle.
- **The two orders both end right.**
  - **The store first.** Disconnect's trigger waits on the lock. Its next statement (plpgsql, READ COMMITTED, a new snapshot) sees the committed secret and deletes it.
  - **Disconnect first.** The store waits, then its `exists` sees no connection, and it returns false. The app then deletes its pair at Twilio.
- **One theoretical cycle, no action.** A hard `delete from clients` of a live client while a token is minting for it:
  - the purge locks the client row, and its connection cascade waits on the advisory lock;
  - the claim holds the advisory lock, and its `voice_leases` insert takes the FK `KEY SHARE` on the client row.
  - Postgres detects it and fails one statement. Nothing is left half-done. In practice the purge only removes clients already in Deleted, and `voiceToken` refuses those at its first read.
- **The pgTAP test is acceptable.** It checks that this backend holds the lock (`pg_locks`), not the race itself, which needs two sessions.

**M-2, fixed.** The dialer shows `leaveEnds` (`phone.tsx`, Dialer). Lifting the provider to `(app)` stays a carry.

**M-3, fixed, and it cannot be pointed elsewhere.**
- `follow()` POSTs only `browserAppUrls()`, which is `appUrl()` over the server's `APP_URL` (`voice.ts:93`, `app-url.ts:6`).
- The App SID comes from our own Vault pair, and the credentials are the client's own.
- Twilio's answer is only compared, never used as a value.
- An unread App (a non-404 failure, `{}`) is skipped.
- A side benefit: someone editing the App's Voice URL in the client's Console gets it put back on the next token.

**M-4, fixed.**
- Only the Call button says "Calling …". `connect`'s `onEnd` clears the line, unless another line replaced it.
- The provider's sr-only status still says "Call ended."

**M-5, fixed.** All three strings changed, and `words.test.ts` pins them.

**M-6 / EN315, fixed, and SDK-correct.**
- `ignore()` (`call.js:956`) only closes the call locally, through `mediaHandler.ignore`. It sends nothing on the signalling stream, and Device's `onIgnore` stops the ring sound.
- `reject()` sends `pstream.reject` to Twilio. So Decline now leaves the Dial to the others, as EN315 rules.
- No event fires on ignore, and `decline()` clears the pop-up itself. Twilio's later `cancel` for that CallSid finds no pop-up, which is harmless.
- Go-live §12(c) carries the real check.

**M-7, fixed.**
- `--dialer-h` is measured by a ResizeObserver and removed on unmount.
- `html:has([data-dialer])` gets `scroll-padding-bottom`, and the body gets bottom padding.
- Under 48rem with a pinned bar, the dialer sits at `bottom: 4.5rem`. The bar is `bottom-4 h-12`, so its top is at 4rem. The padding adds the bar's room.
- The `max-h` cap keeps the dialer's top on screen.
- **Conversations on a desktop:** the composer sits inside a `md:overflow-y-auto` section, but focus still clears the dialer. Focusing an element scrolls every scrolling ancestor. The html's scroll-padding applies to the viewport pass, and the body's padding gives the page that room.
- The e2e test asserts both geometry checks at 390.

**N-1, fixed.**
- Only `disconnect`, `cancel` and `reject` end the dialer.
- On `error` the dialer ends only when `call.status() === "closed"`.
- An `over` guard stops a double end.
- If an error leaves the call stuck, Hang up stays, and its `disconnect` ends the dialer.

**N-2, fixed.**
- `micProblem()` runs before `accept()`. A refusal is shown in a `role="alert"` in the pop-up, and the call keeps ringing.
- After the await, `ringingNow` is checked again before accepting.

**N-3, fixed.** Escape on the group, and Cancel, both go through `notNow()`, which puts focus back on the Call button.

**N-4, fixed.**
- `call_voice_store(…, null)` deletes only the caller's own lease, under the same lock. A non-holder is a no-op (pgTAP).
- It is the same signature with a `DEFAULT`, so there is no overload, and the catalog confirms one.
- The app releases the lease before rethrowing (`voice-app.ts:107`). The integration test shows the next token within 5 s.
- An empty-string secret still raises in `connection_secret_store`.

**N-5, fixed.** §4's block stores 5 names, including `conn_twilio_<client>` and `conn_twilio_voice_<client>`. Its existing "outlived its client" check then covers all 5.

**N-6 / EN316 + EN318, fixed.**
- The order is `bool_or(assigned) desc`, then `last_sign_in_at desc nulls last`, then `user_id`, with a limit of 10.
- The `auth.users` join is a `left join` inside a definer owned by postgres. It returns only uuids.
- pgTAP covers the order and the 13-assigned case.

**N-7, fixed.** `await failed()` runs before `browserFailed` is returned.

**N-8, fixed.** §12(c) names the purge's leftovers at Twilio.

**N-9:** process only.

**The go-live additions are right.**
- §4 is above.
- §12(c) covers:
  - a call each way with the new identity;
  - Decline while two browsers and a forward number ring;
  - an empty `To`;
  - the leftovers.
- One detail the doc leaves out: an App URL change is now self-healing (M-3). That needs no go-live step.

**The migration was edited in place.**
- It was never pushed, so the edit is allowed (the same as the original's rules).
- It applies from scratch: the report's gate db reset, plus the live catalog above.
- The grants are restated for the same signatures, and there are no overloads.

## The report's deviations and concerns

**Deviations:**

1. **N-4 reuses `call_voice_store` with no secret.** Accept: the same lock, the same grant, and only the holder.
2. **A failed M-3 update does not fail the token.** Accept: the next token retries it, and a token with a stale App fails at Twilio no worse than before.
3. **N-2 checks the microphone before `accept()`.** Accept. It is better than accepting and failing, because the call keeps ringing for others.
4. **M-7's phone offset is on the element.** Accept. The specificity reason is right, and the e2e asserts the geometry.
5. **The screenshots were not retaken.** Accept for the gate, but see N-12.

**Concerns:**

1. Ruled EN320.
2. **Real Twilio.** Agree. §12(c) is complete.
3. Ruled EN318. Agree.
4. **The M-2 carry.** Agree. Keep it on the carry list: lift PhoneProvider to `(app)`.
5. **The cherry-pick note.** Agree. `globals.css` and `go-live.md` are the overlap points with lane 2.

## New findings (Nits only)

**N-10: Decline in one tab leaves the person's other tabs ringing** (`src/components/phone.tsx:179`).
- `ignore()` is local only, and the BroadcastChannel gets the CallSid only on Answer (`:173`).
- With `reject()`, Twilio ended that identity's leg everywhere. Now the person's second tab keeps ringing until the Dial ends.
- The brief only asks this of Answer, so this is not a spec miss.
- **Fix:** one line, `channel.current?.postMessage(ringing.call.parameters.CallSid)` in `decline()`. The receiver already ignores the call and clears it.

**N-11: Answer can be pressed again while `micProblem()` is pending** (`phone.tsx:165`, `:194`).
- A permission prompt can keep the check pending for seconds.
- A second press runs a second `answer()`. The SDK's second `accept()` is a no-op, because `accept` sets Connecting synchronously.
- But `follow()` and `postMessage` run twice. That means duplicate handlers, and "Call ended." said twice.
- **Fix:** harmless, so optional. Set `aria-disabled` on Answer while it checks, which also tells the person something is happening.

**N-12: The `design/built/r4b-2/` screenshots predate this round.**
- `r4b-2-dialer-390.png` still shows the dialer over the pinned bar, and there is no leave line.
- Given Renan's "show finished results with screenshots" (UX priority), retake `dialer-1440/390` and `incoming-390` (the alert line) at the next e2e slot.
- This does not block the merge.

**N-13: There is a theoretical deadlock** between a hard client delete and a concurrent token claim (M-1 above).
- Postgres detects it, and it cannot happen through the purge of Deleted clients.
- No action. It is recorded only so nobody adds a hard delete of live clients without remembering it.

## Ruling proposals

None needed. EN315–EN320 cover this round. N-10 is a one-line follow-up that can ride with the next touch of `phone.tsx`.

**Approved.**
