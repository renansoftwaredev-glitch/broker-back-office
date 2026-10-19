# Task C142 (polish sweep): review

Reviewer, 2026-10-18. Scope: `task-c142-package.diff` (66330ff5..ff4694cd, `feat/lane2y`, head ff4694cd confirmed in the lane 2 checkout), the report, the C142 lines in progress.md, plan row C142, EN341, EN342, and the source each item names (task-92-11-review N-3 for (m), the R4a-3 notes for (n)).

**Tests: none run.** `e2e.lock` was held by lane 1 (R4c-1 fix round 1, from 22:53:57). Every "fails on the old code" claim below comes from reading the code. I did not run anything.

## Verdict: Approved

There are no Critical or Important findings, and there are 4 Minor. M-1 is a small regression that this task introduced, and it is a one-selector fix. Fold it in before the merge; it needs no re-review. M-2 to M-4 are optional or can be carried.

## Per item

| Item | Closes it? | Smallest? | New bug? | Notes |
|---|---|---|---|---|
| (a) | Yes | Yes | No | `finalText` is used where nothing tries again. The held rows keep "so it tries again", which is true. The same text on a live run's history line `Blocked:` (describe.ts:724, `reasonText`) cannot get a database-state code, because block reasons come from the gate's decision and not from errors, so the test run and the live run still agree in practice. One awkward pre-existing case remains (M-4). |
| (b) | Yes | Yes | No | |
| (c) | Yes | Yes | See M-1 | 7rem is right for the builder's bar. The same rule also matches the Plans and prices bar, because it carries `data-pinned-bar` too. |
| (d) | Yes | Yes | No | Uses the gallery's words. The test fails on the old code. |
| (e) | Carry is correct | | | You must not edit a migration that already exists. |
| (f) | Yes | Yes (copies `FolderSelect`) | No | `{...commit}` comes before the wrapped `onChange`, so nothing is overridden the wrong way. A pointer pick has no keydown, so it goes at once. An arrow key waits for Enter or blur. After Enter, the select stays mounted (only `?folder` changes) and shows the new choice, so the keyboard choice is not lost. On Windows Chromium the e2e fails on the old code, because an arrow on a closed select sends `change`, which is the C66 premise. |
| (g), (h), (o) | Agree | | | See the rulings. |
| (i) | Yes | Yes | No | `data.kind` is the validated input, and both throws are inside its scope. The integration test's proxy runs the race at the `payment_settings` read, and the old code answers "This invoice changed meanwhile", so the test fails on it. |
| (j) | Yes | Yes | No | `mentionsIn` returns each team member at most once, so the count matches the database's `cardinality(p_mentions) > 50` (20261017204337:87). The check is on the server, so it runs on both add and edit (`mentioned`). The old code reached 22023, which reads as "Write the note first, in 5,000 characters or fewer", so the test fails on it. |
| (k) | Yes | Yes | No | See the details below. |
| (l) | Yes | Yes | No | The status is set to "" before the await, so a repeat result changes the text and is announced again. |
| (m) | Mostly, with a ceiling | Yes | No | See M-2. |
| (n) | Yes | Yes | No regression | See the details below and M-3. |
| (p) | Yes | Yes | No | See the details below. |
| (q), (t), (u) | Agree to close | | | |
| (r) | Yes for scroll containers | Yes | M-1 | `scrollIntoView({block:"nearest"})` follows `scroll-margin` in any scrolling ancestor. |
| (s) | Yes | Yes | No | These are the reviewer's exact words. The panel is for staff, and Twilio is that connection's own name, so the "no AI or tool names" rule (which covers words the client's customer sees) is not broken. |

### (k): the bulk toolbar as one tab stop

- **Roving tab stop:** `rove()` sets exactly one `tabIndex=0`: the control last focused if it is still in the toolbar, otherwise the first one. It runs after every render of the list, so buttons that appear when rows are chosen get -1. It also runs on focus.
  - When the action buttons unmount after an action (`setPicked(new Set())`), `stop` is left detached and the checkbox takes the stop. `act()` focuses that checkbox anyway.
  - No control is natively `disabled`: `BulkButton` and the Assign trigger use `aria-disabled`. So the single tab stop can never land on a control that cannot take focus, and Tab never skips the toolbar.
- **Keys:** Left and Right arrows wrap, and Home and End work. Up and Down are left alone, which is right for a horizontal toolbar, and the Assign trigger keeps ArrowDown to open its menu.
- **Focus inside the open menu:** the menu's content is a React portal, so focus inside it bubbles to the toolbar's `onFocus` and keydown. `stop` then becomes a menu item, and `rove` falls back to the checkbox until focus comes back to the trigger. Escape, and every pick (which focuses the checkbox), handle this. The one leftover case: if the menu is closed by clicking outside, the stop resets to the checkbox and not to Assign. That is cosmetic and not a finding.
- **Names:** each control's `aria-label` is unchanged, and the toolbar's own label stays.
- **The e2e** fails on the old code, where no control has a `tabindex` attribute, so the `[tabindex="0"]` count is 0.

### (n): the live re-read against the person's own search

- `asked` is taken before any await. After the awaits, the open search is read again only if no fetch is in flight and no new fetch was asked for in the meantime.
- **The person's search or Load more started during the awaits:** `latest !== asked`, so the live re-read is skipped. Their request was sent after the change was heard, so its answer includes the change, and its announcement is no longer dropped. This is what M-6 asked for.
- **A fetch already in flight before the event:** the re-read is skipped too, and that fetch may have read the database before the change. This is the same as the old behaviour with `busy`, so it is not a regression. See M-3.
- **Load more without a search:** there is no live fetch (`q` is empty), so that case does not apply.
- **The `fetching` ref:** it is cleared only by the newest ticket or by clearing the search, which is correct.
- **A rejected `loadConversations`:** `fetching` and `busy` stay true. The `busy` part was already like this. See M-3.
- **No test:** this is acceptable. The two awaits have no deterministic hook in e2e. A unit harness would need the server action and the live client mocked, which costs more than it would prove.

### (p): status lines kept in the page while empty

- **The fix:** `empty:sr-only` keeps the region in the accessibility tree. An empty region has no text, so nothing is announced. Content that appears later is a change inside a region that already exists, so it is announced reliably. With `display:none` (`empty:hidden`), the region was effectively inserted together with its text, and some screen readers miss that.
- **Layout:** `sr-only` is absolutely positioned, so the flex gap does not apply and nothing shifts.
- **axe:** no axe rule flags an empty `status`.
- **Other places in `src/` with the same pattern:** `empty:hidden` is left on 5 wrappers, and none of them is a live region. Three wrap a `FormError` (`role=alert` is announced when it is inserted), one is the builder's alert summary, and two are layout boxes. The conditionally mounted `role=status` paragraphs (contacts list page :161, plan settings :53, partner sign-in :39) are rendered by the server with the page, so they are not dynamic.
- **The two e2e lookups:** `.filter({hasText:"Moved"})` is robust. `.last()` depends on DOM order (the header's New deal status comes before the board's). It is acceptable, but a `hasText` filter would have been sturdier.

## Findings

### Critical
None.

### Important
None.

### Minor

**M-1. (c) and (r): on a phone, Plans and prices now reserves about 16rem below a focused field, where the base reserved 9rem.**
- **Where:**
  - `src/app/globals.css:235`: `html:has([data-pinned-bar])`, `scroll-padding-bottom: 7rem` under 48rem.
  - `src/app/globals.css:434`: the form controls' `scroll-margin-bottom: 9rem`.
  - `src/components/offer-form.tsx:677-678`: the save bar has both `data-pinned-bar` and `data-sticky-bar`.
- **Why:** the document is the scrolling area (`main` has no overflow; `(app)/layout.tsx:52`), so the html scroll padding applies. Scroll padding and scroll margin add up, both when the browser scrolls to a focused field and in the helper's `scrollIntoView`.
  - Before C142, both rules set `scroll-padding-bottom` on `html`, so only one value won (9rem, the later rule).
  - The report says moving to scroll margin avoids doubling the room. It does not, because the bar's `data-pinned-bar` keeps the 7rem padding.
- **Failure scenario:** at 390×844, a person tabs down an open plan. Each field that has to scroll lands about 256 px above the bottom, which is twice the bar's height. The page jumps further than needed, and less of the form shows above the field. Nothing is covered, so the e2e at 390 passes.
- **Fix (one selector):** `html:has([data-pinned-bar]:not([data-sticky-bar]))` at globals.css:235. Line 248 (`:has([data-dialer])`) does not apply to this page. Another option is to drop `data-pinned-bar` from the offer bar, but check first what else reads that attribute.

**M-2. (m): the ceiling is real but not marked, and the exact fix the reviewer named does not touch the live DOM.**
- **Where:** `src/components/document-writer.tsx:61-64`.
- **The ceiling:** text typed as exactly "<chip label> (filled in from the record)" still loses the words. That is very unlikely and acceptable.
- **The report's reasoning:** it says an exact fix "would need to change the live DOM". N-3's suggestion was to take the text from the cleaned clone, which `copyWords` already builds as `html`, with `.sr-only` removed. Read as a detached element, the clone loses line breaks, which is presumably the "Chrome spacing" concern. Putting it briefly in an off-screen element and reading its `innerText` would be exact and would never touch the editor or its undo.
- **A smaller gap:** a selection that starts partway into a chip's label keeps the hidden words, because the pattern needs the whole label. The old pattern stripped them.
- **Ask:** at least name the ceiling in a `ponytail:` comment, covering the label plus the words, a partial chip, and the upgrade (the off-screen `innerText` of the clone). The shorter note, "These print as ? in the PDF: Ł ź", is plain and closes the first half of N-3.

**M-3. (n): two edge cases stay open (both pre-existing, so not regressions; carry).**
- **Where:** `src/components/conversations/inbox-list.tsx:126` and `:130-137`.
- **Case 1: a change heard while an earlier fetch is in flight.**
  - When a live change is heard while a search fetch from before it is in flight (`fetching && latest === asked`), the re-read is skipped. If that fetch read the database before the change committed, the open search misses a new match until the next live event.
  - Fix (about 3 lines): note `again = true` there, and have the newest ticket's completion run one quiet re-read (`setFound`, no `setStatus`). That keeps the person's announcement.
- **Case 2: a rejected `loadConversations`.**
  - A rejected call (network loss) leaves `fetching` true, so live re-reads of the open search stop until the next search succeeds. `busy` is also stuck, which was already the case.
  - Fix: `try/finally` around the await, clearing both only when `ticket === latest.current`.

**M-4. (a): a held signing email says "tries again" twice.**
- **Where:** `src/lib/signing/bulk.ts:49`.
- **The text:** "The database was busy, so it tries again. It is tried again within the hour." The new test pins this text. It is pre-existing and true, but redundant.
- **Fix:** use `why(email.last_code, finalText)` there, because the sentence after it already says it is tried again, and update the test's expected string. Optional.

## Tests said to fail on the old code (checked by reading; nothing run)

| Test | Old code gives | Fails on old? |
|---|---|---|
| bulk.test (a) | "The database was busy, so it tries again", "GoHighLevel could not be reached, so it tries again" | Yes |
| test-run.test (a) | "…busy, so it tries again. The run goes on." | Yes. Note: a real gate never blocks with a database-state code, so this pins the wording path, not a reachable case. |
| step-card-words (d) | "a choice that is not available" | Yes |
| payments-estimates (i) | "This invoice changed meanwhile…" | Yes |
| conversation-notes (j) | 22023, which reads as the 5,000-character words | Yes |
| conversations.spec (k) | No `tabindex` attributes, so `[tabindex="0"]` count is 0 | Yes |
| workflows.spec (f) | `router.replace` on ArrowUp, so the address changes within 600 ms | Yes (Windows Chromium) |
| signing-write.spec (m) | "…Łódź. Rate." (the typed words stripped) | Yes. Also the old long note would not match the new `hasText`. |

## Rulings

- **EN341 (accept the e2e as 407 + 15/15 after a test-only fix):** agree. ff4694cd changes only locators in 2 files, and both files were run whole.
- **EN342:** agree on every part:
  - (g) is dev-server noise and also appears on the base.
  - (h): `react-hooks/refs` refuses reading a ref during render, and a lazily initialised `useRef` would be refused too. `useState` is the holder the linter allows.
  - (o) was judged fine already.
  - (q), (t) and (u) had no failure in 3 runs each, and C152 fixed the cause of (q) and (t).
  - (e) stays a carry.
- **Proposals 1 to 5:** EN341 and EN342 cover all of them. I have no disagreement.

## Fix round (fold in before the merge; no re-review needed)

1. **M-1:** `html:has([data-pinned-bar]:not([data-sticky-bar]))` at globals.css:235.
2. **M-2 (minimum):** a `ponytail:` comment at document-writer.tsx:61 naming the ceiling and the off-screen `innerText` upgrade.

**Carry (optional):** M-3 (live re-read after an in-flight fetch, and `try/finally`); M-4 (held line's double "tries again").
