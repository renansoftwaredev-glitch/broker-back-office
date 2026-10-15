# Task 69 re-review 1 (fix round 1: 857033ae, 67a52c08, 61df46e0 on 0615c601; migration 20261015095943)

Reviewer: opus, read-only. No tests run; the report's gate is taken as reported (test:db 5685, unit 5164, int 597, e2e 64).

## Verdict: Approved

Every item on the review's fix-round list is resolved, and nothing new is broken. Three Minors below can ride with a later task. None blocks the merge.

## Checks by item

- **I1, reopen: resolved.** `connect_invite_reopen` is at migration 20261015095943:36-48.
  - It reopens only the named client's invite (`i.client_id = p_client_id`, with the client taken from the invite through scopedDb at callback route:70).
  - The invite must be used, with `account_ref is null`, not revoked, and `expires_at > now()`, so it cannot outlive its 7 days.
  - It is refused when another open invite exists for the same client and provider. Under a race with a concurrent create, the partial unique index (20261015091446:35) still refuses the second open row: one side gets 23505, which is logged "not reopened" or shown as a retryable error.
  - A connected invite cannot be reopened: `account_ref` is set, and pgTAP :228 covers it. Reopen is called only from the catch, and `finish` cannot throw after the store reports "saved", so a successful connect never reaches it.
  - First-callback-wins still holds: the state is deleted before the exchange, so a reload or replay cannot try twice. A new try needs a new POST to start, which makes a new state.
  - The function is service-role only, with the revoke from public, anon and authenticated restated (:50-51). pgTAP covers the grant matrix and the body count.
- **I2, Google scopes: resolved.** `INVITE_STARTERS.google.scopes = [...GOOGLE_CONNECT_SCOPES]`, the `uses` sentence matches, and Business Profile keeps its own Connect.
- **I3, dead state: resolved.** A well-shaped state that `finish` does not return now counts as a miss and goes 303 to a branded `/c/done?result=retry` (callback route:53-55). The words are correct whether the link still works or not (invite-retry-375.png). A malformed state or an unknown provider still gets the plain 404.
- **M1, provider-bound finish: resolved.**
  - `drop function public.connect_invite_finish(text)`, then create `(text, text)` with `x.provider = p_provider` in the delete (:8-33). There is one body and no overload. A null provider matches nothing.
  - Grants are restated. The route passes `p_provider` (:47).
  - No caller of the 1-argument form remains in src, tests or types.
  - pgTAP :186 shows another provider's state is not taken, and the integration test shows the same state still connects at its own callback.
  - The committed migration 20261015091446 is unchanged.
- **M2: resolved.** `connect_invite_connected` is retried once (callback route:73-75). The card says "Connected through the invite on <date>." when the provider is connected but no account was noted (connections page.tsx:39-42).
- **M3: resolved.** The start route's dead token, database errors and not-set-up provider are all 303s to `/c/done`, and only the 429 stays as text. `/c/done` validates `result` against `INVITE_RESULTS`. An unknown provider falls back to "Your account" and no caller text is reflected.
- **M4, M5, M6: resolved.**
  - M4: the heading is "Connect Google for <business>".
  - M5: `min-h-5` is gone, so there is no blank band (connections-invite-used-1440.png).
  - M6: an unfinished invite is revoked through `clientDb` (service role, scoped to the client, `.is("revoked_at", null)`).
- **Nothing new broke.**
  - The owner's own callbacks are untouched by this round.
  - `oauth_state_consume` is unchanged, and send_gate, call_record and health_check are untouched.
  - no-store and noindex still apply: `inviteDone` goes through `inviteRedirect`, and next.config covers `/c/done`.
  - Logs carry codes and the client id only.

## Minor (non-blocking; can ride with a later task)

**N1. An owner's Cancel during a failing try is lost.**
- Where: `connect_invite_revoke` updates only `used_at is null` (20261015091446:102-104).
- Failure scenario:
  1. The owner's card still shows the invite open.
  2. The client's try has just taken the state, so `used_at` is set.
  3. The owner presses "Cancel the invite". The update is a no-op, but the action returns ok and the card says "The invite is cancelled. Its link no longer works."
  4. The exchange fails, and `connect_invite_reopen` opens the invite again, so the link works after the owner was told it was cancelled.
- The window is seconds wide and needs a stale card.
- Fix: in the revoke, match `(used_at is null or account_ref is null) and revoked_at is null`. Reopen already refuses revoked invites. Add one pgTAP test.

**N2. No pgTAP test for the reopen's expiry guard.** The guard `expires_at > now()` (20261015095943:42) has no test of its own. Add "a used invite past its 7 days is not reopened".

**N3. Missing full stop in go-live.** In `docs/go-live.md:210`, "…answers 303 to `/c/done` (the same 404 page) The redirects…" needs a full stop before "The".

## Fix-round list

None required for approval. N1–N3 are optional and can be carried into the next task that touches connections.
