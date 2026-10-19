# Task R4c-1 re-review 1 (fix round 1, commit 41a224cd)

**Verdict: Approved.** All five items close their failure scenarios, and none adds a blocking bug. Three small follow-ups are listed at
the end; none of them blocks R4c-1.

I read the fix diff (`git show 41a224cd`, the same content as `task-r4c-1-fix-1-package.diff`), the fix report and my review.

**No tests were run.** `Worktrees\e2e.lock` was held by "Release 6 (release/r6 …)", start 22:58:27. The only thing I ran was a
standalone `node -e` check of the new regexes against sample strings: no database, no app, no suite. The pass counts in the fix report
are the implementer's.

## Per item

### I1: phone numbers and emails in bodies (closed)

`suggest.ts` `hide` runs four steps: the transcript `mask`, then `EMAIL`, then `PHONE`, then it folds a "+[removed]" left by the mask
into "[removed]". `replyInput` uses it before the 1,000-character cut.

**The failure scenario is closed.** "(312) 555-0199", "+1 (312) 555-0199", "555-0199", "312.555.0199", "312 555 0199", "5550199",
"(312)555-0199 ext 12" and "ana.silva+jobs@example.co.uk" all become "[removed]". I checked these myself, beyond the unit cases.

The integration test now proves the input to the model, not just the log:
- The mock's captured request body is checked for "4111", "555-0199", "5550199", the email, "example.com" and the note, and none is
  there.
- The thread's own words are still present.
- The log check covers both new values.

**Common forms it misses** (Minor, f1):
- Separators other than an ASCII hyphen. "312–555–0199" (en dash) stays as written; I confirmed this. The non-breaking hyphen U+2011 and
  the em dash would stay too.
- These come from Word, Outlook and pasted signatures, not from typed SMS.
- Spelled-out 7-digit numbers ("five five five oh one nine nine") stay, because the mask's SPOKEN catches 8 or more words. That is
  rare in writing.
- Vanity numbers ("1-800-FLOWERS") stay. Those are business numbers.

**Over-masking** (checked, and acceptable):

| Input | Result |
|---|---|
| "8 and 10 am", "9:30-10:30", "5-7pm, 7 days" | kept |
| "10/18/2026", "Oct 18 2026 at 9" | kept |
| "$1,250.00", "Order #123456", "ZIP 60601", "Suite 100" | kept |
| dotted UK times "9.30-10.30" | removed |
| 7+-digit references ("Order 1234567", "Invoice 2026-001", "ref 12-34-56-7") | removed |
| space-separated digit lists ("rooms 1 2 3 4 5 6 7") | removed |

None of the removed forms is something a suggested reply should repeat; quoting an order number is not needed to answer. 8+-digit dates
like "2026-10-18" were already removed by the transcript mask before this round. Privacy over a small loss of quality is the right
trade for an input whose output a person edits anyway.

**Cost:** `PHONE` (`[().+-]*\s?[().+-]*` between digits) is quadratic on a long run of separators. My check took 24 ms on a
5,000-character "1-----…-1" body. Bodies are capped at 5,000 by the composer and 1,600 for an inbound SMS, so this is bounded and not a
DoS. No change needed.

**Mock body capture is off by default.** `startAnthropicMock({ keepBodies = false })`. Only `reply-suggest.test.ts` passes
`keepBodies: true`; both e2e callers (`calls-transcripts.spec.ts:72`, `conversations-suggest.spec.ts:37`) pass only `port`. The e2e
mock still keeps model names only.

### m1: inbox page check (closed)

`suggestOn` now runs in `Promise.all` with `readComposer`, and returns false with `{ code, clientId }` logged on a failed read.
`composerData!` is safe because both are guarded by `thread`. No new bug.

### m2: demo agency (closed)

- **Page:** `suggestOn(..., isStatusOnly || demo)`, so the button is absent.
- **Action:** `is_demo` is read in the same RLS read of the conversation (`clients!inner(…, agencies!clients_agency_id_fkey(is_demo))`)
  and refused with `off` before the throttle, the facts and the call.
- **Readability:** `agencies_select` lets every agency member read the agency, staff included, so the embed is never null for a member.
  The check `?.is_demo === true` would fail open if it were null. That is a nit only: `!== false` would fail closed.
- **Test:** an integration case covers it. It flips the shared fixture agency to demo and back in a `finally`.

### m3: focus after a refusal (closed)

`setSuggesting(false)`, the notice and the error are applied in one `flushSync`, so the button is enabled before
`suggestButton.current?.focus()` runs. The success path keeps its order. The e2e asserts `toBeFocused()` after the refused answer.

### m4: straight quotes for SMS (closed)

- **Scope:** `reply` + `sms` only, after parsing and before the length, control, link and amount checks. ‘ ’ “ ” become ' and ", and an
  email is untouched.
- **Prompt:** the SMS line adds "Plain characters only … no emoji".
- **Remaining (Minor, f2):** an em dash "—", an en dash or "…" still force UCS-2, and Haiku writes em dashes often. Optional: also map
  `[–—]` to "-" and "…" to "..." for SMS, before the length check.

## New observation (Minor, f3)

Masked text can come back in the reply. The customer texts "call me at (312) 555-0199", and the model may write "We will call you at
[removed]". It is caught by the person before Send, but it is a visible wart.

Fix: add to the reply task "Text shown as [removed] was hidden on purpose; never write it", and refuse an SMS or email output that holds
"[removed]" as unusable.

## C163: "could not load the contact (PGRST116)"

**Where it comes from.**
- The line is thrown at `src/lib/conversations/inbox.ts:134` in `readThread`. The contact read there uses `.single()` (`inbox.ts:94`),
  and PGRST116 means it returned no row.
- `readThread`'s only caller is the inbox page (`page.tsx:51`).
- It is not the suggest path: `suggestReply` reads the contact with `maybeSingle()` and logs as "suggest reply: …" or a dbFailure code,
  never this line.

**Why the contact is missing.** RLS cannot be the cause:
- `conversations_select` uses `accessible_client_ids()`, and `contacts_select` uses `has_client_access()`, which is derived from it.
- Both carry the same aal2 rule, and there is no restrictive policy on either table.
- So readThread finding the conversation but not its contact means the contact was deleted between the two reads.

**Who deletes:** only the spec's `afterAll` (`deleteClientsNamed(CLIENT)` and `(FUNDING)`, which cascade through contacts to
conversations). Nothing in either test deletes.

**What is still rendering then.**
- The inbox's live updates (`inbox-list.tsx` `useLiveConversations` → `router.refresh()`) and the composer's `router.refresh()` after
  Send start server renders.
- The server keeps running them after Playwright closes the context.
- If one of them is still between the conversation read and the contact read when `afterAll` deletes the client, this exact line is
  logged.
- The browser is already gone, so nothing fails, which matches "all green".

**Verdict on C163: test timing (teardown racing a late server render), not a Suggest reply or product data bug.** It shows only in this
spec because this spec deletes its clients in `afterAll` right after a page that refreshes on its own.

One small product robustness gap remains: `readThread` answers "not found" (null) for a missing conversation but throws (an error page)
when the contact vanishes mid-render. A member can hit the same window when a colleague deletes a contact whose thread they have open.

Recommended fix, as its own small task, not R4c-1:
- In `inbox.ts:94`, change `.single()` to `.maybeSingle()`, and return null when `contact.data` is null. The page then shows "not
  found", like a missing conversation, and the e2e log line disappears.
- Optional test-side alternative: close the page and wait for the server to go quiet before `deleteClientsNamed`. The product fix makes
  that unnecessary.

## Follow-ups (none blocks R4c-1)

- **f1:** add `‐-―` (the hyphen and dash family) to `PHONE`'s separator class, with a unit case "312–555–0199".
- **f2:** for SMS replies, map `–`/`—` to "-" and "…" to "..." as well.
- **f3:** tell the model never to write "[removed]", and refuse such an output.
- **C163:** `readThread` uses `maybeSingle()` for the contact and returns null when it is gone (inbox.ts:94/134).

f1 to f3 can ride in R4c-2 or a small follow-up. C163 is a separate one-line product fix.
