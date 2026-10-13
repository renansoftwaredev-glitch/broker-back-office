### Finding Verdicts

- **Re-review-1 Important (the stuck check firing on a plain cursor's overlap): ADDRESSED.**
  - **The fix.** In `src/lib/connectors/ghl-sms/inbound.ts:84-87`, the check `more && latest === since.at` now splits on the cursor kind:
    - On a plain cursor (`!since.more`, `:86`) it returns `{"at": since.at, "more": true}`, which drops the overlap once.
    - Only a read that already started at a "more" cursor throws `GHL_ANSWER_INVALID` (`:87`).
  - **Traced from the code:** the third poll of the bound test reads from T minus 2 minutes and fills 10 pages with texts at or before T. It now writes "more" at T. The fourth poll reads from T exactly and picks up the newer text.
  - **Test:** the integration test now runs that third and fourth poll. It checks that no error code is set, that the cursor is a "more" cursor at T, and that 1,006 texts are stored. The report says this failed before the fix and passes after it.
- **Card sentence order: ADDRESSED.**
  - **The fix.** In `src/lib/connectors/ghl-sms/spec.ts:55-59`, the campaign sentence and the replies sentence are built as a list and joined, with the campaign step first. Neither sentence hides the other any more.
  - **Test:** a unit assertion pins the case where both show.

### New Breakage in the Fix Diff

None found. Each path the coordinator named, traced through the code:

- **A "more" cursor at T, then pages that end exactly at T because of equal timestamps.**
  - The read starts at T. Every text listed is at T or later. So `latest` stays at T only when every text across the whole bound is at exactly T, which means 1,000 or more texts sharing one instant.
  - If any later text is read, `latest` moves past T and the poll returns a new "more" cursor.
  - A short bound caused by the deadline leaves `latest` at T only if every text read so far is at T. That throws once, and the next poll, with more time, goes further.
  - So the only state that stays stuck for good is 1,000 or more texts at one instant. That case comes from round 1, not this diff; it is listed under Out-of-Scope.
- **Texts exactly at since.at when the overlap is dropped once.**
  - A plain cursor T means the previous poll finished every page, so texts at T were already read. The new "more" read starts at T and re-reads any text at T; repeats are stored as duplicates.
  - Nothing at T is lost, provided GoHighLevel's `startDate` includes texts at that exact time. The mock includes them (`tests/e2e/mock-ghl.ts:167`, `>= start`). GHL's real behaviour is undocumented (verify row 38, already marked [A]).
- **Losing the overlap once.**
  - For that one poll, a text that GoHighLevel lists late with a time in [T − 2 min, T) and that was not on the pages just read is not re-checked. This is the cost of the fix, and it happens only after a burst of 1,000 or more texts.
  - It is consistent with the existing [A] that the overlap is 2 minutes.
- **No new path skips a text.** No new path writes a cursor past a text that was not read. Both return points use either `since.at` itself or the newest time actually read.
- **The card change is safe.** It is words only, and the order of checks before it (not connected, then texting off, then invalid) is unchanged.

### Out-of-Scope Observations

- **One stuck state remains from round 1.** If 1,000 or more texts in a location share exactly one `dateAdded` instant, a "more" cursor at that instant throws on every poll for good. The card shows "GoHighLevel did not return this client's replies" and the DND read still covers keyword STOPs, but nothing clears the state automatically. That is plausible only if GHL's export times have second precision and a bulk campaign is large. If it ever shows up, the fix is to repeat that read once with a larger page limit (the export allows more per page), rather than move the cursor past texts it has not read.
- **The real `startDate` behaviour is still unverified.** Whether GHL includes texts at exactly `startDate`, and which format it takes, is still [A]. The first real poll settles it.

### Verdict

**Approved** for this round's scope. The overlap regression is fixed so that the poll always makes progress (unless 1,000 or more texts share one instant), it never writes a cursor past an unread text, and the card shows both sentences. No new breakage was found. I ran no tests and changed nothing in the worktree.
