# Task 98 batch 2, fix round 2 report (re-review 1: N-1, N-2)

**Status: DONE**

## Commit (branch feat/automation-engine, not pushed)

| Hash | Subject |
|---|---|
| efbfa059 | fix(design): Task 98-2 fix round 2: the email wrap check can fail, and going back to the saved owner wins |

Files: `src/components/owner-form.tsx`, `tests/e2e/design.spec.ts`, `tests/e2e/pipelines-tasks.spec.ts`. No SQL, money, engine or RLS change. `contact-table.tsx` is unchanged.

## N-1: the I-1 check can now fail (`tests/e2e/design.spec.ts`)

- The I-1 check is now its own test: "an address of up to 32 characters breaks only at its @, and No owner is one line, at 1440 and 1280 px".
  - It runs **before** the 1024 px test that seeds the 133-character unbroken address, so that row is not in the table.
  - It fails if any address longer than 32 characters is in the table ("a longer address widens the column"), so a later reorder cannot hide a narrow column again.
- It checks at **1440 and 1280 px** (the narrowest `xl` width), with the same 32-character contact and five tags.
- **It now checks the wrapping, not the markup.**
  - For every Email cell, it measures each letter's line (a `Range` per character).
  - A new line may start only at the "@".
  - "No owner" cells (found by column and text, not by `data-slot`) must have no line break.
  - It fails if no address was measured.
- The 1024 px test is unchanged except that the I-1 part moved out.

Measured with the fix: Email column 260 px at 1440 and 257 px at 1280 (cell padding 12 px a side). "hannah.nakamura.long@example.com" (241 px) breaks at its "@" at both widths, which the rule allows. The code comment says "about 32 characters on one line": that holds up to about 30 characters. I did not change the CSS.

### Mutations (each reverted; `git diff` was clean on `contact-table.tsx` afterwards)

1. **The pre-fix contact table put back** (`git show e5806364^:src/components/contact-table.tsx`): plain-text address in a `[overflow-wrap:anywhere] md:min-w-56` cell, "No owner" without `whitespace-nowrap`, Source without a min width.
   - **Result: red at 1440.** "hannah.nakamura.long@example.com" is split inside a word, and all 7 "No owner" cells wrap.
2. **The re-review's CSS-only mutation, run first against the old part-based check**: the spans and the `<wbr>` kept, the parts inline with `overflow-wrap:anywhere`, Email back to `md:min-w-56`, Name without `xl:min-w-44`.
   - **Result: passed**, with the long row already removed.
   - Measured: the Email column was 248 px at 1440 and 238 px at 1280. Each part stayed on one line (`getClientRects` = 1), and the address broke at the `<wbr>`.
   - The `<wbr>` alone keeps the break at the "@" while each part (144 px and 97 px) fits in the column. So this mutation does not split any word in this table, and a correct check passes it.
   - The inline-block only matters when a part is wider than the column.
   - The new check is not affected by the markup, so mutation 1 is the one that reproduces the I-1 defect.

## N-2: going back to the saved owner (`src/components/owner-form.tsx`)

- `saved` was replaced by `sent`. A choice is skipped only when it equals the value **last sent**.
- After the newest request fails, `sent` becomes "unknown" (`NONE`), so the next choice is always sent.
- Every request sent takes a ticket. Only the newest ticket's answer sets the status line and refreshes the page.
- Next.js sends Server Actions one at a time (`node_modules/next/dist/docs/01-app/02-guides/server-actions.md`, "Sequential dispatch"). So the newest request also reaches the database last, and the list, the status line and the database agree.

### Test (`tests/e2e/pipelines-tasks.spec.ts`)

New test: "going back to the saved owner while another owner is being saved keeps the saved owner". It runs after the existing owner test, which leaves Pat with No owner saved.

1. Every Server Action request is held.
2. The test chooses the member and blurs (sent at once and held), then waits until 1 request is seen.
3. It chooses "No owner" again and blurs, then releases the held request.
4. It expects:
   - the status line "Owner removed.";
   - 2 requests sent;
   - the select showing No owner;
   - `owner_user_id` null in the database.

**Red first:** with the old `owner-form.tsx` (`git show HEAD:…`) the test failed at the status line: expected "Owner removed.", received "Owner saved: e2e-pipelines@example.com". The run was 1 failed, 2 did not run, 7 passed. The fix was then restored, and the run went 10/10.

## Gate (exact counts, each run once on the final code)

- Unit `npm test`: **227 files, 5274/5274 passed**.
- `npm run typecheck`: clean.
- `npm run lint`: **0 errors**, 2 warnings, both in ledger mock sources (`.superpowers/.../mock-src`), as before.
- E2E:
  - `npx playwright test tests/e2e/design.spec.ts`: **41/41 passed** (2.5 min).
  - `tests/e2e/pipelines-tasks.spec.ts` (the only spec that covers the owner form): **10/10 passed**.
- `npm run demo:reset`: done after the e2e runs.
- Not run: test:db, test:int and build. The brief did not ask for them, and no SQL or server code changed.

## Concerns (not changed)

- `useSubmit` keeps an older request's error. Say an older owner save fails while a newer one is queued: the newer one succeeds, but the error line still shows the older failure next to "Owner saved / Owner removed". Clearing it needs a change to the shared `useSubmit` hook, which is outside this fix.
- Suppose the newest owner save fails while an older one succeeded. The list then shows the failed choice, the database holds the older one, and the error is shown. A blur or Enter sends the choice again, because `sent` is unknown.
- The "about 32 characters on one line" comment in `contact-table.tsx` holds up to about 30 characters at 1280–1440 px with long tag lists. Addresses of 31–32 characters break at the "@".
