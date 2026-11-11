VERDICT: APPROVED

# QF-2 fix round 1: re-review (2026-11-11, same reviewer as task-qf2-review.md)

I reviewed `3943a121..437de5c5` against my first review. The four commits are cdd5e270, 22352085, 6c3ed183 and 437de5c5. HEAD is now 2885ac78, which adds only ledger files.

All six items sent back (I1, I2, I3, M1, M3, M4) are fixed as asked. Each new check would have failed on the first-round code. Nothing new blocks the merge.

## The items

**I1, tags already in use: fixed.**
- `clientTags` in `common.ts` returns the client's tag options first, then the tags its contacts carry.
  - Add contact, Import CSV and both pickers use it. On Edit, the picker gets options plus tags in use, and the server matches stored tags first, then the same list.
  - Matching still goes through `tagWords`: case, spaces, "_" and "-" all fold together, and the first match wins. So an option always wins over a tag in use with the same words.
- **No new split:** Add, Import and Edit pick the same spelling for the same words. When two spellings with the same words are already in use (an old split), every entry point picks the same one, the first A to Z, so nothing new is made.
- **Failed before:** in the two new unit tests, the old code stored `facebook_lead`, never called `client_tags_in_use`, and so failed both.

**I2, the tag picker's keyboard: fixed.** Checked against the manual-selection combobox pattern:
- No option is active until ↑ or ↓ reaches one. ↓ goes to the first option, ↑ to the last.
- `aria-activedescendant` and `aria-selected` are set only on an option the arrows reached.
- Typing or adding resets the selection. Hovering only highlights. Tab adds nothing. Escape closes the list only.
- Enter adds the option reached. With no option reached, it adds the typed words (the tag with those words, else a new one). In an empty field it sends the form.
- **Failed before:** the new e2e check fails on the old picker, which set `aria-activedescendant` on focus and turned Enter into "add the first tag".
- **Nit, not blocking:** ←/→ do not clear an option already reached, as the pattern suggests. It is harmless, because typing clears it.

**I3, Edit keeps stored tags: fixed.**
- The known order on Edit is the contact's stored tags, then the options, then the tags in use. Every stored chip comes back exactly as stored, in the same order.
- `engine_contact_tags` fires only `when old.tags is distinct from new.tags`, so an unrelated save emits nothing for stored tags.
- I confirmed the e2e reads `private.automation_events` from the real database and expects exactly `[tag_added spring_promo]`. The old action would have added `tag_added new_lead` and `tag_removed "New Lead"`.
- **One narrow exception:** a contact can carry two stored tags with the same words, such as `new_lead` plus a "New Lead" that a GHL re-import adds back (the carried C494 / M6). On an unrelated save the second one folds into the first, and a `tag_removed` fires for it. This only occurs with C494's duplicates, so it belongs with that carry and does not block.
- **Trade-off:** someone who removes a stored "New Lead" chip and re-adds the `new_lead` option gets "New Lead" back, because stored tags match first. The tag reads the same and no event fires. This is acceptable.

**M1, a lost deal's rail: fixed as ruled.** A lost deal is done only before the stage it left from (`index < left`). A won deal is done through it. When the stage is unknown, nothing is filled. The new unit cases and the funding-deal e2e (2 stages done, the third not) fail on the old rail.

**M3, the upload hint: fixed.** The plain-text sentence shows only when `dispute_letter` is offered. The unit check fails on the old hint.

**M4, duplicate ids: fixed.**
- VaultUpload's ids now come from `useId`. Form values are read by those names and errors are focused with `getElementById`.
- The unit check renders the Mark funded panel and a second upload together. The e2e checks the whole deal page, with Mark funded open, for repeated ids. Both fail on the old code.
- **The `new-task-title` rename breaks nothing:**
  - `TaskForm` reads `data.get("new-task-title")`, and the server field is still `title`, so its error still shows on the field. Errors are focused through `aria-invalid`.
  - The form's only callers are the contact page and the deal page. Each renders it once.
  - Every test finds the field by its label "Task", and no test or code uses `#title` or `name="title"` for it.
  - The rename also clears a duplicate `title` id that the contact page used to have, between Add task and Send for signature.

## The implementer's concerns

- **3. `client_tags_in_use` caps at 500 tags, A to Z.** This is a real split risk only for a client with more than 500 distinct tags. For such a client, a typed tag that sorts after the 500th would become a new key. No client is near that today; staging has 1 contact. Carry it with C494. When it matters, match typed tags in SQL without the cap.
- **4. Enter after typing adds the typed words, not the first suggestion.** Fine as is. It follows manual selection, and the list shows exactly what Enter will do: the exact match comes first, otherwise "Add new tag". Typing "vi" then Enter makes the tag "vi", which is the same class of stray tag as the ruled M7.

## The gate

The gate stands. The unit run (10,304 passed) is deterministic, and e2e ran with `--workers=1` (75 passed, 0 failed). A game at about 5% of one core can only cause flaky failures, never false passes.

## What I checked

- The full source and test diff of the four commits.
- 6 changed unit files: 144 passed.
- `npx tsc --noEmit`: clean.
- Every caller and test that uses the renamed ids.
- The trigger's `WHEN` clause, against I3's claim that no event fires.
- The cost of the tags-in-use query shape, which `clientTags` now runs on every contact page view and every Add, Edit and import chunk: about 50 ms at 50,000 contacts with 3 tags each, on a synthetic read-only run without the table read or the access check. That is fine for now; watch it with C494.

## What I did not check

- I ran no e2e. For the failing-first evidence I relied on reading the code and on the implementer's runs.
- pgTAP was not needed: this round changes no SQL.
- I did not open any screenshots.
