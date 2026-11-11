# Task F1-11 part B fix round 1: scoped re-review (lane 2)

**Verdict: APPROVED.** B1 to B7 are met. I found no new Critical or Major finding, and one new Minor (N1). C477 is still met.

Reviewed: lane 2 at `70c8b211` (fix round `0d838aa0..70c8b211`: 7a59d3c6 tests first, 70c8b211 fix; 14 files), the report's "Fix round 1
(EN771)" with its 4 concerns, ruling EN771 and carry C485 in `progress.md`, my own `task-f1-11-review-b.md`, and the SQL on 0bc1a21d the
fixes mirror: `client_message_approve` (20261110142407), `stip_ask_client` (20261110064901), `stips_ask_client` (20261109170854),
`offer_publish` (20261107020142), `client_message_link_items`, `_asks`, `_waits`, and the deal page's link loader.

## Each finding

**B1 (Major): met.**
- What changed: `stipsEmail` (`band.ts`) lists each item asked now by `stips.find((x) => x.id === s.ids[0])?.title ?? s.title`. The button
  and the dialog title keep the card's title.
- Checked against the server: `stip_ask_client` inserts the request with `v_stip.title`. `stips_ask_client` runs the ids in array order
  (`foreach v_id in array p_stip_ids`), and the band passes `batch.flatMap((s) => s.ids)` unchanged. So `ids[0]` makes the request, and
  the other conditions of the key share it (C474). Title-only items never share and carry one id, so each keeps its own title.
- When the key already waits on the newest open link, the new condition joins that request. The item is then a `before` line with that
  request's condition title, as the send lists it.
- Evidence: unit (one keyed condition; two lenders sharing one request, listed by the first condition's title); the C480 e2e now expects
  exactly ["A photo ID"] and the subject "… needs one more item: A photo ID".

**B2 (Major): met.**
- `BandRequest` carries `linkId` and `linkMade` from the `id` and `created_at` that `linkData` already selects for every link of the deal.
- Remind: `newestLink(asks)` picks the newest link (creation time, then the higher id) among the open links holding a request of the key
  under the chosen template. For the stip email that is a live lender's request; for the documents email it is any request of the key.
- This is `client_message_approve`'s pick: `order by l.created_at desc, l.id desc limit 1` over open links where
  `client_message_link_asks(l, template, [key])`. That function reads the same request sets (kind `stip` for the stip email; `document`,
  `stip` and `details` for the documents email; ended and cleared conditions left out) and does not require them to still wait.
- The values are then filled from that link alone, as `approvedState` fills them. The template choice still looks across all open
  links, as the server's switch does, so it is unchanged and right.
- Press: `before` reads only the newest open link with any request. That is the link `stip_ask_client` and `offer_publish` choose
  (`order by l.created_at desc, l.id desc`). The deal page loads requests of every kind (offer, application, authorization), so a link
  made by `offer_publish` (it adds an `offer` request) counts as a link.
- Evidence:
  - Units: two title-only items on two links; a keyed item on two links; a tie on creation time; the press's lines from the newest link.
    Two of them compare the band's values with lane 1's `approvedState` over that link's items.
  - New e2e: the queued messages sit on the newer link, as previewed.
- Precision note, no action: `Date.parse` keeps milliseconds while Postgres orders by microseconds. Two links made in the same
  millisecond fall back to the id order, which only differs from the server's order under concurrent creation.

**B3: met.** `feeLine` returns "No fee from us on this offer." for `cents === 0` or `bp === 0`, before any terms are built (EN771's
words). Unit: 0% of either basis and $0.

**B4: met.**
- Words: BOXES now shows "This page changed. Read the boxes again and tick each one, then sign." while the page reloads. After the reload,
  `boxesWords(added)` shows "A box was added…" only when a box was in fact added. The words have no "added" claim and no "open the page".
  They pass the claims check (EN771).
- State: `stop()` clears the BOXES state, and the BOXES branch sets it after `stop()`. Both updates are batched in the same continuation,
  so the final state holds the shown boxes. Any later refusal, or the in-page check, shows its own words.
- Focus is unchanged: the added box, else the first unticked box, else Sign and send. When the text changes after the reload, the live
  region announces it.
- Evidence: unit (`boxesWords` both ways); e2e: the ticked fee box is deleted after it was ticked, the route answers BOXES, the page shows
  the neutral words, Sign and send has focus, the typed name stays, nothing is written, and the fourth press signs. This also covers my
  first review's concern 6 (the fallback now runs in a browser).

**B5: met.** `offLink` now uses `!asLender.some(isOpen)`. A lender's request whose condition is `received` or `sent_to_lender` no longer
blocks re-asking a condition asked on a dead link. That matches `stip_ask_client`, whose share check needs the sharing condition to still
be `asked_of_client`. Unit: Bayview goes in the press, and the card says its link is no longer open.

**B6: met.**
- `link-page.test.ts` renders an expired offer next to a live one: the expired card shows only "expired" and no fee; the live card shows
  its own line. It is a pin, and it passes on the old code too.
- The C480 e2e checks the email's title.
- Two units compare the band with `approvedState`.
- B4's fallback runs in a browser.

**B7: met.** "No fee from us on this offer: there is no fee agreement between us." It is true with no consent and with a withdrawn one.
A fee-terms consent always names a fee (`document_requests_guard`), so `no_fee_agreed` means exactly "no agreement in force". The words name
no lender agreement or commission and pass the claims check. Updated in the unit test, both e2e files and `docs/demo.md` row 11.

**C477 still met.** The fix touches only `feeLine`'s zero case and the no-consent words. The join by offer id, the date in the client's
zone, the "about" figure (only for a rate of the amount funded), the hidden fee on expired offers, both views and the
finished-sentences-only payload are unchanged. The funding-portal C477 e2e passed in the gate with the new words.

## The implementer's concerns

1. **Unissued links older than a minute: accept as Minor, no fix now.**
   - The difference: the band's "open" is `state === "active"` (not revoked, not expired). The server also requires the link to be
     issued or made in the last minute, and to belong to the deal's current contact (the deal page loads links by deal only).
   - When it matters: a link stays unissued only when issuing failed after the link was made.
   - Why not now: that wider "open" predates this task and also drives `missingItems` and `bandRequests`. Changing it only for the
     preview would make the band disagree with itself.
   - Later carry (lane 2): select `issued_at` and the link's `contact_id` in `linkData`, and use the server's rule for `state`.
2. **Empty newer links: accept as Minor.** Every path that makes a link adds a request in the same call: `stip_ask_client`,
   `offer_publish` (an `offer` request), `createDocumentLink` and the intake (the application). The deal page reads requests of every kind,
   so the only way to get an open link with no request is to delete all its requests by hand.
3. **C485 stands (lane 1).** The dialog now shows what goes; see N1 for the one case where what "goes" is a refusal.
4. **Step 5's failing-first reason was a missing key: accept.** The e2e now asserts the words, the focus and the kept name, and it passed
   in the gate.

## New finding

**N1 (Minor). Remind can preview an empty email when the newest link has nothing open.**
- Where: `band.ts`, Remind's `values` after `listed = asks.filter((r) => r.linkId === link)`.
- What happens: the template is chosen across every open link (as the server's switch is), but the values come only from the newest link
  that asks the key. If that link's request no longer waits, `waiting` is empty.
- Scenario: Harbor's "Lease" waits on link B. Bayview's "Letter" was asked on the newer link C and has been received. Remind on the Lease
  card previews "… needs one more item: " with no title (for a keyed item it would read "Documents still missing: 0 of 1"). Send is then
  refused with "We already have everything this message asks for.", because the approval picks link C. No wrong email goes. Before this
  round the preview named Lease and was refused the same way. This is C485's case.
- Fix (small; fine in the C485 carry or Merge F1-11's notes): when `waiting` is empty on the chosen link, have the dialog say that this
  email cannot go yet, instead of rendering an empty one. Either show the server's refusal words with Send disabled, or leave Remind off
  that card until C485 lands.

## Aside for the controller

Lane 2 has an untracked `tests/unit/funding/zz-scratch-claims.test.ts` dated Nov 10 15:46. It is not in any commit, asserts nothing (it
only logs `claimProblems`), and is older than part B. It is harmless, but it runs in lane 2's whole-unit suite. Its owner should delete it.
I left it alone.

## What I ran

In lane 2 at `70c8b211` (read-only; nothing changed, staged or committed):
- `npx vitest run` on `tests/unit/funding/portal.test.ts`, `deal-band.test.ts`, `portal-page.test.ts`, `application-steps.test.ts`,
  `link-page.test.ts`, `templates.test.ts`, `money.test.ts`, `tests/unit/scripts/demo-data.test.ts`, `tests/unit/hq/attention.test.ts`,
  `tests/unit/vault/link.test.ts`, `tests/unit/connectors/client-messages.test.ts`: **11 files, 401 of 401 passed.**

Not run: e2e, the whole unit suite, typecheck, lint, `db reset`, the demo scripts. For those I relied on the report's fresh gate: whole unit
444 files 10,269 of 10,269, typecheck and lint clean, and e2e 46 of 46 on the first run under the lock. B1's and B2's server
behaviour comes from reading the SQL on 0bc1a21d, not from a database run. N1 comes from reading the code. I did not read `.env.local`,
`.demo/login.md` or `client-audits/`, and did not touch the e2e lock.
