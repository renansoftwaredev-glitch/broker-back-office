### Finding Verdicts

- **I1, ADDRESSED.** The fix is at the root, in `src/lib/connectors/sms-inbound.ts`:
  - `InboundText.receivedAt` is now required, so the type system forces every caller to pass it. `git grep` at 9ce3b49 finds two callers: the GHL poll and the Twilio route.
  - `CONFIRM_WITHIN_MS = 4 * 60_000`.
  - The confirmation check reads `age = Date.now() - Date.parse(input.receivedAt)` and sends only `if (!(age <= CONFIRM_WITHIN_MS))` is false.

  **It fails safe.** A missing or unreadable time gives `NaN`, and `NaN <= x` is false, so nothing is sent and only `CONFIRM_TOO_LATE` is logged. `sms_opt_out` runs earlier in the function and is not touched, so the suppression is still recorded. The poll passes `message.dateAdded ?? ""` (`ghl-sms/inbound.ts:70`). Integration tests pin both cases: a late phrase opt-out is suppressed with no text sent, and a fresh one gets exactly one confirmation.

  **Twilio is unchanged.** The route passes `new Date().toISOString()` (`twilio/inbound.ts:33`), so the age is only the handling time. Its existing tests still pass, 16/16 by the report.
- **M1, ADDRESSED.** `ghl-sms/sms.ts` (`toProviderError`) now maps 30034 to `GHL_A2P_UNREGISTERED` only when `400 <= status < 500`. A 5xx carrying 30034 falls through to `GHL_HTTP_5xx`, which is reached and therefore unknown. A unit test row covers the 502 case.
- **M2, ADDRESSED.** `ghl-sms/sms.ts` adds `THROTTLES`, a module-level `Map<string, Throttle>` keyed by location id, and `throttleFor(locationId)`. `ghlTexting` uses `countRequests(throttleFor(connection.ghl_location_id))`, so each call still counts its own requests while sharing one window.
  - **Bounded:** the map has one entry per GHL location the process has served, and each window holds at most 80 timestamps.
  - **No leak:** the key is the location id from the client's own `ghl_connections` row, so one location never uses another's window.
  - **Ceiling noted:** the `ponytail:` comment says the window is per process and names the upgrade path.

  The sync worker still keeps its own throttle. That is the stated ceiling, so I accept it.
- **M3, ADDRESSED for the cases named, but it adds a regression (see New Breakage).** In `ghl-sms/inbound.ts`:
  - A page that is not empty but has no readable `dateAdded` throws `GHL_ANSWER_INVALID`. The throw is inside the `try`, so the `finally` still counts requests. `engine_poll_done` keeps the cursor when it gets an error code.
  - A poll that read no page returns `connection.poll_cursor` unchanged.
  - `if (more && latest === since.at) throw unreadable()` catches a stuck "more" cursor. Tests pin all three.
- **M4, ADDRESSED.** In `ghl-sms/spec.ts` (`ghlTextingMissing`), a connected switch with a `last_error_code` now gives "GoHighLevel did not return this client's replies; texts still go out." A successful poll clears the code (`engine_poll_done` sets it to `p_error_code`, which is null on success). It is unit-tested only.
- **M5, ADDRESSED.** In `actions/connections.ts`, `confirmGhlA2p` now calls `requireClientAdmin(supabase, userId, data.client_id)` before the RPC. The test covers staff and an unknown client id.

### New Breakage in the Fix Diff

**Important: the M3 stuck check also fires on a plain cursor, and can stop the reply and STOP poll for good.**

**Where:** `src/lib/connectors/ghl-sms/inbound.ts`, `if (more && latest === since.at) throw unreadable();`.

**How it gets stuck** (traced from the code; I did not run it, because proving it needs a test edit in the read-only worktree):
1. On a plain cursor T, the poll reads from T minus 2 minutes, which is the overlap.
2. The previous poll that ended at T had read every text up to and including T.
3. Suppose at least 1,000 texts sit in the window [T − 2 min, T]. These count every SMS in the location, inbound and outbound, including the client's own GoHighLevel campaigns.
4. The poll's 10 pages then all have `dateAdded <= T`. So `latest === since.at` and `more === true`, and the check throws.
5. The engine keeps cursor T, and every later poll reads the same first 1,000 texts and throws again. Texts after them are never read.

**Example from the existing tests:** in "the poll reads every page up to its bound and goes on from where it stopped", 1,005 texts are spread over about 1 second. After its two polls the cursor is plain, at the last text. A third poll reads from 2 minutes before that, fills all 10 pages with already-seen texts, and throws on every poll from then on. Before the fix, that poll wrote `{"at": T, "more": true}` and moved on.

**Effect:**
- Replies and opt-out phrases are lost for good.
- Keyword STOPs are blocked only by GHL's DND read before each send.
- The M4 sentence shows on the card, but nothing the owner can do clears it. Turning texting on again keeps the cursor.

**Fix:**
- Throw only when the read started at the cursor itself: `if (since.more && more && latest === since.at)`.
- On a plain cursor that fills the bound without moving, return `{ at: since.at, more: true }`, dropping the overlap once.
- Add the third `pollNow` to the bound test, plus one text newer than the burst that must be stored.

**Checked and found clean:**
- **I1:** the age check fails safe. The suppression and the stored text are written before the check. The duplicate return comes before it too, so a re-read never sends a second confirmation.
- **M1:** limited to 4xx.
- **M2:** the map is bounded and kept per location.
- **M3:** the throws in the unreadable-time case and the `since.more` case keep the cursor. Each poll fails once and is visible on the card; neither loops inside a tick.
- **M5:** clean. No SQL changed.

### Out-of-Scope Observations

- **A timestamp with no timezone would be read as server-local time.** If GHL's `dateAdded` ever came without a zone, `Date.parse` would treat it as server-local, which skews the 4-minute check. A GHL clock running ahead gives a negative age, which counts as fresh. On a UTC server both effects are small. This is [A] in the same way as verify row 38.
- **The new poll message hides the campaign step.** The M4 sentence comes before the A2P check in `ghlTextingMissing`. While the poll is failing, an owner who has not confirmed the campaign sees the replies message instead of "Confirm below…". The checkbox is still shown, so this is low impact.

### Verdict

**Needs fixes.** I1, M1, M2, M4 and M5 are addressed and clean, and M3 handles the cases it named. However, the M3 check for a "more" poll that does not move also fires on a plain cursor's overlap. After any burst of 1,000 or more texts within 2 minutes, the reply and STOP poll would stop for good. Fix it by limiting the throw to `since.more` and writing a "more" cursor otherwise, with a third poll added to the bound test.
