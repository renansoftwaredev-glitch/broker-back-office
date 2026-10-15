# Task 69 fix round 1 report (task-69-review.md "Fix-round list" 1–8)

Status: DONE

## Commits (staged by path, not pushed)
- 857033ae fix(db): an invite state is taken only by its own provider's callback, and a try that did not connect reopens the invite (Task 69 review M1, I1)
- 67a52c08 fix(connections): a try that did not connect reopens the invite and says what to do; Google invites ask only for Gmail and Calendar; branded answers for every /c/ step (Task 69 review I1-I3, M2-M6)
- 61df46e0 docs(go-live): the /c/ start check after Task 69 fix round 1

## What changed, by review item
1. **I1, the invite reopens.**
   - The new migration `20261015095943_connect_invites_fixes.sql` (made with `npx supabase migration new`) adds `connect_invite_reopen(p_client_id, p_invite_id) returns boolean`. It is for the service role only; the revoke from public, anon and authenticated is restated.
   - It reopens only an invite of that client that is used, has no account noted, is not cancelled, is not expired, and has no other open invite for the same client and provider.
   - When the connect fails, the callback's catch calls it and logs `NOT_REOPENED` or a database code if it did not reopen. It then sends the client to `/c/done`:
     - `result=scopes` (every permission unticked): "Google was not allowed to do anything / Open the link you were sent again and leave the boxes ticked."
     - `result=failed` otherwise: "<Provider> could not be connected / Open the link you were sent to try again."
2. **I2, Google scopes.** `INVITE_STARTERS.google.scopes = GOOGLE_CONNECT_SCOPES` (Gmail and Calendar). The uses sentence is "send email from your Gmail and add events to your Google Calendar". The integration and e2e expectations and the 375 screenshot are updated.
3. **I3, a dead state.** A state of the right shape that `finish` does not return now counts as a miss and redirects 303 to the branded `/c/done?result=retry&provider=…`, using the reviewer's words. A bad provider or a malformed state still gets the plain 404 text.
4. **M1, one provider.**
   - The new migration drops `connect_invite_finish(text)` and creates `connect_invite_finish(p_state, p_provider)`, with `x.provider = p_provider` in the delete. That leaves one body and no overload; grants are restated.
   - The route passes its provider.
   - pgTAP adds "a state brought to another provider's callback is not taken". The integration test shows the same state still connects at Google's callback.
   - The committed migration `20261015091446` is unchanged.
5. **M2.**
   - `connect_invite_connected` is tried a second time when the first call fails.
   - The card now reads "Connected through the invite on <date>." when the provider's connection is connected but no account was noted.
6. **M3, branded start answers.** The start route's answers are now 303s to `/c/done`:
   - a dead token → `/c/done`, the branded 404;
   - a database error → `result=failed`;
   - a provider that is not set up → `result=unavailable`: "<Provider> cannot be connected right now / Please try again later. The link you were sent still works."
   - The 429 stays as text, and the `inviteFailed` text helper is gone.
7. **M4, M5, M6.**
   - M4: the heading is now "Connect Google for <business>".
   - M5: `min-h-5` is dropped from the card's status paragraph.
   - M6: after a failed issue, the action cancels the unfinished invite through `clientDb` (service role) with `revoked_at`, not the member session.
   - go-live §6 is updated: the start check now answers 303 to `/c/done`.

## Tests seen failing first
- **pgTAP** `connect_invites.test.sql`, rewritten for the new signatures with nine new tests: reopen guards (another client, never two open invites, used with no account, cancelled, connected), the link works again, the second try finishes, the other provider's state, and grants and 8 bodies.
  - Before the new migration: 21 of 70 ran, and the file stopped at the missing `connect_invite_finish(text, text)`.
  - After the migration: 69 of 69 passed. The plan count was corrected to 69.
- **Integration** `connect-invites.test.ts` (8 tests, 2 new: unticked permissions reopen the invite and a second try connects; an expired state sends the client to retry and the invite stays open). Before the code change: 5 of 8 failed.
  - After the code change, one failed because the Google mock remembered earlier grants. The test now signs in as a fresh Google account.
  - Then 8 of 8 passed.
- **e2e:** the strings were updated and two branded results (retry and scopes) are checked and screenshotted.

## Gate (after 61df46e0)
| Step | Result |
|---|---|
| db reset, seed:packs, demo:seed | 0 / 0 (13 packs) / 0 |
| test:db | 115 files, 5685 tests, PASS |
| unit | 219 files, 5164 passed |
| int | 66 files, 597 passed |
| typecheck | clean |
| lint | 0 errors, 1 pre-existing warning in `.superpowers/.../mock-src/partners.mjs` |
| build | compiled |
| gen:types | no diff (committed in 857033ae) |
| e2e connect-invites + connections + design + navigation | 64 passed (4.0 m) |
| demo:reset | done |

Unit and e2e never ran at the same time. The impeccable detector found nothing in the changed UI files.

## Screenshots (LEDGER\design\built\69\, refreshed)
- Public page: invite-page-375, invite-page-390, invite-page-1440.
- Result pages: invite-connected-375, invite-gone-375, invite-retry-375 (new), invite-scopes-375 (new).
- Connections card: connections-invite-before-1440, connections-invite-link-1440, connections-invite-link-390, connections-invite-open-390, connections-invite-used-1440 (the blank band is gone).

## Notes
- Deviation: the start route's "could not resolve" database error goes to `/c/done?result=failed` with no provider, which reads "Your account could not be connected". At that point the provider is not known. Every other result names the provider.
- A failed reopen (a database error, or a new invite made while the try was in flight) leaves the invite spent, as before. The client sees "could not be connected", and the card offers a new link.
- The working tree also shows `task-35-fix-1-report.md` as modified. It is the other lane's file; I did not touch or stage it.

## Release steps for Renan (unchanged)
1. Google OAuth client: add the redirect `https://trifecta-crm.vercel.app/c/callback/google`. For manual tests, also add `http://localhost:3100/c/callback/google`, plus the 3200 and 3000 versions if those checkouts are used. The Google invite now asks only for Gmail and Calendar, so it needs no consent-screen change.
2. Stripe Connect, OAuth Redirects: add `https://trifecta-crm.vercel.app/c/callback/stripe` in both live and test mode. Add `http://localhost:3100/c/callback/stripe` in test mode.
3. Vercel Firewall: add a rate-limit rule on `/c/*`, then run the go-live §6 checks.

## Final message
DONE. Task 69 fix round 1 is in three commits: 857033ae, 67a52c08 and 61df46e0. Nothing is pushed.

Tests: after a db reset and seeds, every check passed.
- test:db: 5685 tests
- unit: 5164 tests
- integration: 597 tests
- e2e (4 specs): 64 passed
- typecheck and build: clean
- lint: 0 errors
- gen:types: no diff
- demo:reset: run afterwards

New tests failed first (pgTAP stopped after 21 of 70; integration had 5 of 8 failing), then passed.

What changed:
- A failed connect now reopens the invite, and the client is told to open the same link again (a separate message if they unticked every Google permission).
- The Google invite asks only for Gmail and Calendar.
- An expired or replaced state shows a branded "try once more" page.
- An invite's state is used only by its own provider's callback.
- Every start-route answer is now a branded page, except "Too many tries".
- Smaller fixes: the account note is retried once, the heading reads "Connect Google for <business>", the blank band on the card is gone, and an unfinished invite is cancelled through the service role.

All SQL is in a new migration; the committed one is unchanged.
