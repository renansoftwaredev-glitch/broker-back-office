# Task F1-11 report (lane 2)

The implementer's harness refused the report file, so the controller saved the implementer's hand-back here unchanged in substance.

## Part A (EN760): DONE

Part A is done and the gate is green, with one load flake in `funding-portal.spec.ts`. All four part A items are met.
- Head: `f9d1ee67`, pushed as a new branch to `origin/feat/lane2-f1-11`. Nothing went to feat, main or staging.
- Package: `LEDGER\task-f1-11-package.diff` (`4970eb18..f9d1ee67`, 18 files, +328 −390).
- Screenshots: `LEDGER\design\built\f1-11\` (6).

### Commits
| Commit | Subject |
|---|---|
| 35441fbe | test(funding): F1-11 part A failing first: no deadline on either HQ, BOXES reloads step 5, a condition behind a catalogue request asked, history closes never after now |
| f9d1ee67 | feat(funding): F1-11 part A: no deadline on either HQ, BOXES reloads step 5, a condition behind a catalogue request asked, history closes never after now |

### Each item
- **(a) C482, the deadlines off both HQs: met.**
  - Funding HQ no longer reads `state_deadlines_due` or `state_deadlines_skipped`. Needs you has no deadline lines, no Mark as done or Does not apply buttons, no official-source links and no "Not applying" list.
  - Its empty text is now "Nothing needs you today: no file is stuck." With the lender hub it ends "…and no lender needs upkeep."
  - Agency HQ no longer reads `state_deadlines_due` and has no "Open deadlines" line.
  - In `attention.ts`, `DeadlineNeed`, the `deadline` kind and its place in the order are gone. The call is now `needsYou(clients, stuck)`.
  - In `attention-list.tsx`, the deadline icon is gone, along with the props only deadlines used.
  - `components/funding/deadlines.tsx` is deleted. `lib/funding/deadlines.ts` is kept.
  - No screen links to `#needs` for a deadline. The anchor stays for the documents tile.
  - `deadlines.spec.ts` keeps three checks: the install words, the registrations page's "Deadline marked done" and the manifest.
  - A new check covers both HQs, also at 390 px. It uses a client with deadlines due, one marked not applying and one marked done.
  - `funding-hq.spec.ts` gained a check. `hq.spec.ts` is unchanged, because its agency has no funding client.
- **(b) C478, step 5 reloads on BOXES: met.**
  - A pure `signRefusal(code, message)` in `sign-step.tsx` reloads on both CHANGED and BOXES.
  - The e2e adds a fee terms box after the page loads. Sign and send is refused with BOXES and nothing is written. The box then shows unticked with its fee words, and the third press signs.
- **(c) C480, lane 2's band part: met.**
  - A live Requested lender condition now goes in the lenders' press while a catalogue request makes the item read asked. The card keeps its Remind.
  - `stipItem` now counts live conditions only.
  - The e2e uses a co-owner deal with "Photo ID, owner 2 of 2" open. The band offers "Ask Dana for a photo ID for each owner". Send marks the condition `asked_of_client` and queues 4 stip emails on one link.
  - Remind's template is left for part B.
- **(d) C483: met.**
  - Each history file gets a `fundedAt`: 11:00 on the funding day, or now if that is earlier. The seed writes it for the close and the move to Funded.
  - The date-plan unit gains a Jan 1 08:00 New York clock.
  - The demo e2e's order query now flags any record dated after now.

### Failing first (35441fbe, against 4970eb18's code)
- Unit: 4 files, 7 failed and 179 passed.
- e2e, each file alone:
  - deadlines: 1 failed. Agency HQ showed "Texas: register… Open deadlines".
  - funding-hq: 1 failed. It showed "State deadline Texas… Mark as done".
  - funding-deal (C480): 1 failed. The press button was absent.
  - funding-apply (BOXES): 1 failed. The fee box never appeared.
- C483's after-now line cannot fail on Nov 10. It was proven in a rolled-back transaction instead, by moving one close and one move into the future.
- Mutants: 10 of 10 killed (`scratchpad\f1-11\mutants.txt`).

### Gate
- Lock: held 16:59:14Z to 17:32:39Z, with no gap.
- Whole unit: 443 files, 10,230 of 10,230.
- Typecheck: clean. Lint: 0 errors, plus the 2 known warnings.
- `demo:seed` ×2: both refused "already exists" before any write. `demo:reset` ×2: both passed.
- e2e run 1 (9 specs, `--workers=1`): 80 passed, 1 failed, 6 did not run.
  - Clean in run 1: deadlines 2, demo-funding 10, document-link 9, funding-apply 5, funding-deal 19, funding-hq 9, hq 12, navigation 11.
- Flake: `funding-portal.spec.ts` failed twice, on different tests.
  - Run 1: `:204` waited 5 s for the closed heading.
  - First alone run: `:319` hit the 30 s timeout.
  - Second alone run: 10/10. Settled as a load flake; neither test touches the changed code. CPU was 57%.
- C420: 71 screenshots restored, none committed.

### Concerns
1. Two stale comments remain: `lib/funding/hq.ts:208`, and the header of `lib/funding/deadlines.ts`. F1-2j fix round 2 fixed the latter on lane 1.
2. `markDeadlineDone`, `setDeadlineSkip`, `deadlineLine` and `skippedLine` have no screen caller left. A later task drops them.
3. Step 5's BOXES words, "If a box is missing, open the page again", are now slightly stale, since the page reloads itself.
4. Until F1-2j merges and part B fixes the template, Remind on the co-owner item sends the stip email and is refused FN010.
5. No `.superpowers` file was committed by lane 2. The controller commits the report, the package and the screenshots.
6. Not checked: C483's after-now check inside its real window (Jan 1 to 3, before 11:00 New York).

## Part B (EN769): DONE

The harness refused the report file again, so the controller saved the implementer's hand-back here.

F1-11 part B is done and every item is met, including C477, the release condition.
- Head: `0d838aa0`, pushed as the new branch `origin/feat/lane2-f1-11-r`. Nothing went to feat, main or staging.
- The gate was green apart from one load flake. It ran on `39b16630`. `0d838aa0` is a class-only change, checked by the funding-apply spec alone (5/5), typecheck, lint and its unit file, not by the full gate.
- Package: `LEDGER\task-f1-11-package-b.diff` (`a52f5420..0d838aa0`, outside `.superpowers` and `.claude`; 19 files, +501 −55).

**Rebase.** `feat/lane2-f1-11` went onto origin feat `0bc1a21d` with a plain rebase and no conflicts.
- The rebased part A head is `a52f5420`, first pushed as `origin/feat/lane2-f1-11-r` (the backup).
- Feat now tracks 34 F1-8 screenshots that sat untracked in lane 2's `.superpowers` and blocked the checkout. They were moved, not deleted, to `scratchpad\lane2-untracked-f1-8\`.
- No package files changed, so no `npm ci`. Then: db reset, `seed:packs` (14 new packs), `demo:reset`.

### Commits
| Commit | Subject |
|---|---|
| 54539613 | test(funding): F1-11 part B failing first: the fee on the offer cards, the demo's signed scope lines, Remind's real email, the co-owner card, BOXES focus, a dead link's condition |
| 39b16630 | feat(funding): F1-11 part B: the fee on the offer cards, the demo's signed scope lines, Remind's real email, the co-owner card, BOXES focus, a dead link's condition |
| 0d838aa0 | fix(funding): F1-11 part B: a box step 5 marks after BOXES is outlined, so the mark shows as well as being read |

### Each item
- **C477, the fee line (release condition): met.**
  - A new pure `feeLine` in `portal.ts` builds the line. `page.tsx` joins `portal.offerFees` to the offers by offer id and passes the lines to `LinkPage`.
  - The line sits under the figures, above the choice, behind a thin rule so it does not read as a lender figure. It shows on the file view and on the older link page. An expired offer shows no fee line.
  - Billed: "Our fee, as you agreed on Oct 30, 2026: 3% of the amount funded, about $1,800 if $60,000 is funded, billed after your funds arrive." The date is in the client's zone, with the year, like What you signed.
  - The "about" figure appears only for a rate of the amount funded on an offer that states its amount (EN762). It rounds half up, as the fee line does.
  - A rate of the net disbursed reads "2.5% of the amount paid out to you", with no figure. A flat fee reads "$1,500, billed after your funds arrive".
  - Not billed, each line is "No fee from us on this offer" plus the reason: no consent "you have not agreed to a fee"; SBA "it is SBA financing"; card "it is a credit card"; the lender bars a fee "we charge no fee on this lender's offers"; never submitted gives no reason (cannot happen on a portal offer).
  - The staff wording in `NO_FEE_TEXT` is never used, and no commission appears. The page payload carries only the finished sentences.
  - Tests: unit `portal.test.ts` (8 cases); `portal-page.test.ts` (the join by id on both views); e2e `funding-portal` C477 at 1440 and 390 (no consent, then 3% of the amount funded beside an SBA offer, then 2.5% of net; claims check, axe, no sideways scroll, nothing staff-only in the HTML or the RSC payload); `demo-funding` (the demo's Offers cards say no fee and why).
- **C479: met.** `seed-demo.ts` imports `describeScope` and `signedApplicationText` from `@/lib/vault/link-text` and builds each box with `describeScope(b.scope, b.authorization_kind)`, as the sign route does. The seed's own copy of the builder and its `LINK_COPY` import are gone. Bell & Daughters' kept text goes from 40 lines to 43 (the three scope lines). Tests: a unit source scan, and the demo e2e checks every scope line in View.
- **C480's rest and F1-2j review M2: met.**
  - Remind is the stip email while a lender's request of the key waits on an open link, else the documents email while a catalogue request waits there. This mirrors the server's key-by-key rule.
  - The Remind ask carries what the send fills in: `missing`/`total` for the documents email, the open titles and `count` for the stip email. The Send dialog uses them, so it previews the email that actually goes.
  - The e2e presses Remind in both states: before the press the subject is "Documents still missing: 1 of 2" and 4 documents emails queue; after it the subject is "E2E Funding Deal Route needs one more item: A photo ID" and 4 more stip emails queue.
- **F1-11 review M1: met.** The card reads "Asked on Dana's link Nov 10, 2026 · for the application · not asked yet for Example Capital (Demo)", and after the press "· for the application and Example Capital (Demo)". The words do not depend on whether the press button shows. `funding-deal-view.tsx` passes each condition's lender name to the band.
- **F1-11 review M2: met.** `signBoxes` is now "Tick each box to sign and send." BOXES has its own words: "A box was added to this page. Read it and tick it, then sign." After the reload the added box is marked invalid and gets focus; if none was added, focus goes to the first box still to tick, else Sign and send, never the page body. `0d838aa0` gives a marked box a red outline, because Chromium shows no focus ring after a mouse press. The e2e checks the fee box is focused and marked, and that the typed name is kept.
- **F1-11 review M3: met.** A condition asked on a link that has since expired, behind a catalogue request, goes back in the lenders' press. The check is by key (C474), so a condition that shares another's open request is not asked twice.
- **F1-11 review M6: met.** A unit source scan checks that the seed writes both the close and the move to Funded at `h.fundedAt` and casts no fixed-hour timestamp. It passes on the old code, so it pins behaviour rather than failing first; the "fixed 16:00Z" mutant is killed.
- `docs/demo.md`: walk-through rows 11 (the fee words) and 13 (View with the scope lines) updated.

### Failing first (54539613 against a52f5420)
- Unit: 4 files, 24 failed and 232 passed. The 5 new tests that passed are pins (M6's scan, "by key, not asked twice", the M1 line once asked, claims checks).
- e2e, each alone: funding-portal C477 failed (no fee words on Harbor's card); funding-deal C480 failed (the card read "for the application and Example Capital (Demo)"); funding-apply step 5 failed (the new BOXES words did not exist yet, a weak reason: the focus and marking checks were never reached); demo-funding View failed (the scope lines were absent).
- Landed with the fix, not first: the `portal-page.test.ts` mock gained `offerFees` (12 tests threw without it), its C477 join test and the demo e2e's no-fee check.
- Two part A fixtures changed: the band tests for "already asked" now put that condition's request on the open link, because under M3 a condition with no request on an open link counts as asked on a dead link.
- Mutants: 15 of 15 killed (`scratchpad\mutants.txt`). The focus effect is covered by the e2e only.

### Gate
- Lock: held 22:16:57Z to 22:43:22Z with no gap, holder line `lane2 F1-11 part B 2026-11-10T22:16:57Z`, own line removed.
- Whole unit suite: 444 files, 10,261 of 10,261.
- Typecheck (`.next` cleared): clean. Lint: 0 errors, the 2 known ledger mock warnings.
- `demo:seed` ×2: both refused "already exists" before any write. `demo:reset` ×2: both passed.
- e2e run 1 (`.next` cleared, `--workers=1`): 79 passed, 1 failed, 8 did not run. Clean: deadlines 2, demo-funding 10, document-link 9, funding-apply 5, funding-deal 19, funding-portal 11, hq 12, navigation 11.
- Flake: `funding-hq.spec.ts:168` timed out after "Create client", with the dev server logging "Error: aborted"; the 8 serial tests after it did not run. Run alone at once, the whole file passed 9/9: a load flake, none of its code changed.
- C420: 83 tracked screenshots restored (plus 4 after the extra apply run), none committed.

### Screenshots
`LEDGER\design\built\f1-11\`: `part-b-portal-offer-fee-1440.png`, `part-b-portal-offer-fee-390.png`, `part-b-deal-condition-behind-request-1440.png`, `part-b-deal-condition-ask-1440.png`, `part-b-step-5-box-added-390.png`. Part A's shots are unchanged.

### Concerns
1. Flat fee wording: EN762 lists a flat fee next to the "about" figure. The line shows "$1,500, billed after your funds arrive" with no "about", because the figure is exact and does not depend on the amount funded. Changing it is one line in `feeLine`.
2. The client-facing no-fee reason words are the implementer's, not the spec's.
3. The Remind preview is close, not exact: the band has no link id, so if two open links ask the same key the preview counts both while the server lists only the newest link.
4. The lenders' press preview is still off: F1-10's `stipsEmail` lists the card title "A photo ID for each owner" while the server sends the condition title "A photo ID". Older than this task and out of scope; Remind's preview uses the condition's title.
5. The demo shows no agreed fee: its Offers file has no fee consent, so the walk-through shows "No fee … you have not agreed to a fee." Showing an agreed fee needs a demo plan change, not made.
6. Not checked in a browser: the focus fallback when no box was added. Only the added-box path runs in the e2e.
7. The full gate ran before the outline commit `0d838aa0`.

## Fix round 1 (EN771): DONE

Saved by the controller from the implementer's hand-back. B1 to B7 are all met and the gate is green.
- Head: `70c8b211`, fast-forwarded to `origin/feat/lane2-f1-11-r` (`0d838aa0..70c8b211`). Nothing went to feat, main or staging.
- Package: `LEDGER\task-f1-11-package-fix-1.diff` (`0d838aa0..70c8b211`, outside `.superpowers` and `.claude`; 14 files, +220 −27).
- Screenshots in `LEDGER\design\built\f1-11\`: `fix-1-remind-newest-link-1440.png`, `fix-1-deal-condition-ask-1440.png`, `fix-1-step-5-box-added-390.png`.
- The usage limit stopped the implementer once mid-gate (about 00:25Z); it resumed after the reset. Only its own processes had run and none were left.

### Commits
| Commit | Subject |
|---|---|
| 7a59d3c6 | test(funding): F1-11 part B fix round 1 failing first: conditions' own titles, one link previewed, a zero fee, BOXES with nothing added, a sent-in condition, one neutral no-fee reason (EN771) |
| 70c8b211 | fix(funding): F1-11 part B fix round 1: conditions' own titles, one link previewed, a zero fee, BOXES with nothing added, a sent-in condition, one neutral no-fee reason (EN771) |

### Each finding
- **B1 (Major): met.** The lenders' press previews each item by the title its request will carry: the first condition's own title, which is what `stip_ask_client` writes. The button and the dialog title keep the card's title. Unit: two cases, including two lenders sharing one request. e2e: the C480 dialog lists exactly "A photo ID", subject "E2E Funding Deal Route needs one more item: A photo ID" (`fix-1-deal-condition-ask-1440.png`).
- **B2 (Major): met.**
  - `BandRequest` carries `linkId` and `linkMade`, from the `id` and `created_at` the deal page already loads.
  - Remind picks its link as `client_message_approve` does: the newest open link (by creation time, then id) that asks for the item under the chosen template. The preview counts or names that link's requests only.
  - The press's "asked before" lines come from the newest open link, where `stip_ask_client` puts new requests.
  - Units: two title-only items on two links (the preview says "Letter" only); a keyed item on two links ("1 of 1"); a tie on creation time goes to the higher link id; the press's earlier lines from the newest link only; two cases compare the band's values with lane 1's `approvedState` over the same link's items.
  - New e2e "B2": "Lease for the shop" on the older link, "Letter on the March dip" on the newer one. Remind on the Lease card previews "…needs one more item: Letter on the March dip", and 4 messages queue on the newer link.
- **B3: met.** A billed fee of 0% (either basis) or $0 reads "No fee from us on this offer." with no reason. Unit: three cases.
- **B4: met.** BOXES starts with neutral words: "This page changed. Read the boxes again and tick each one, then sign." After the reload, the exported `boxesWords(added)` switches to "A box was added…" only if a box was in fact added. Focus as before; a later refusal clears the BOXES state. Unit: the word choice. e2e: the step 5 test removes the ticked fee box after it was added; the status shows the neutral words, Sign and send gets focus, the typed name is kept, nothing is written, the post count is 4.
- **B5: met.** The re-ask check uses "still open for the client" instead of "waiting". A lender request whose condition was received or sent to the lender no longer blocks a dead link's condition. Unit: one case.
- **B6: met.** `link-page.test.ts`: an expired offer shows no fee line and the live card shows its own (a pin: it passes on the old code). The C480 e2e checks the email's title. Two units compare the band with `approvedState`. B4's fallback now runs in a browser.
- **B7: met.** No consent and a withdrawn one read "No fee from us on this offer: there is no fee agreement between us." Changed in the unit, both e2e files and `docs/demo.md` row 11.
- C485 was not touched.

### Failing first (7a59d3c6 against 0d838aa0's code)
- Unit: 4 files, 10 failed and 148 passed (the expired-offer test passed, as a pin).
- e2e, each alone: C480 failed (the dialog listed "A photo ID for each owner"); B2 failed (the subject listed more than the newer link's one item); funding-portal C477 failed (the old "you have not agreed to a fee" words); step 5 failed at line 425 on the new words' key being undefined (a weak reason, though it reached the state after the box was removed). The demo e2e line was not run red; it checks the same words as the portal test.
- One test change after the failing-first commit: the fee-words unit's ban on "agreement" became a ban on "lender's agreement" or "agreement with", because B7's wording contains "agreement".
- Mutants: 11 of 11 killed (`scratchpad\mutants-fix-1.txt`).

### Gate
- First attempt (23:48Z to 00:14Z) discarded: Roblox and VALORANT ran; unit 10,269 passed, typecheck and lint clean; e2e 44 passed, 1 failed (`funding-portal :466`, a 30 s timeout inside axe), 1 did not run; two alone reruns of funding-portal each failed on a different test, both timeouts (`:69` an EPERM on a `.next` rename; `:320` fixture setup while the route compiled). No test failed twice. The script released the lock after the second rerun, so a third rerun would have left a gap: the implementer ran the whole gate again.
- Fresh gate: lock 00:32:26Z to 00:58:09Z with no gap, holder line `lane2 F1-11 fix 1 2026-11-11T00:32:26Z`, own line removed. Whole unit 444 files, 10,269 of 10,269. Typecheck (`.next` cleared) clean; lint 0 errors, the 2 known warnings. e2e (`.next` cleared, `--workers=1`): 46 of 46 on the first run (funding-deal 20, funding-portal 11, funding-apply 5, demo-funding 10), VALORANT running, CPU about 96%. C420: 71 screenshots restored, none committed.

### Concerns
1. Unissued links: the band treats any link not revoked or expired as open; the server also requires the link to be issued or made in the last minute. An unissued link older than a minute could make the preview differ. Rare.
2. Links with no requests: the band only sees links that have requests. If `stip_ask_client` picked a newer, empty open link, the press could show earlier lines from an older link. Staff links always ask for something. Rare.
3. C485 still stands (lane 1): Remind on an older title-only card reminds only about the newest link's items. The dialog now shows that honestly.
4. The step 5 e2e's first failure was on a missing key, not on the wrong words.
