VERDICT: APPROVED

(Re-review of QF-1 fix round 1, 2026-11-11, lane 2 `1e7cf7d4..14765bc3`, by the same reviewer as task-qf1-review.md.)

Round 1 fixes all six items I sent back (I1, I2, M1, M2, M3(b), M4). Each new check fails on 1e7cf7d4 and passes now. I found two small new problems; neither blocks the merge.

On 14765bc3, typecheck is clean and the four touched unit files pass (86 of 86). The working tree is unchanged.

## Each item

- **I1 (Payment settings): fixed.**
  - The menu label in `src/lib/nav.ts:225` now reads "Payment settings", the heading's override is gone, and the payments page uses the menu's own name.
  - No caller still passes the removed `title` prop; `SettingsHead` is used on 7 pages, all with a slug and an optional `intro`, and typecheck is clean. "Payment providers" no longer appears anywhere in `src` or `tests`.
  - The A12 test now compares every page's heading with the page marked current in Settings' own menu. That is a stronger check than before, and on 1e7cf7d4 it fails for payments ("Payment providers").
- **I2 (scrollbar thumb): fixed.**
  - The thumb now uses `--sidebar-muted`.
  - The new test reads the thumb colour and the ink colour from the page and computes their WCAG contrast ratio, at all four window sizes. That checks what is actually drawn; the old token gives 1.31:1 and fails.
  - It runs in the light theme only. By the token values, dark is about 6.9:1.
- **M1 (deleted client wording): fixed.** The sentence is now "You do not have access to this client, or it was deleted. Ask an owner or admin of your agency." A deleted client and a client that does not exist still get the same words, so the page still reveals nothing about which clients exist.
- **M2 (failed shell read): fixed.** I traced the `null` list through every place it reaches:
  - **Layout:** passes `null` to both the sidebar and the top bar only when the shell read failed. The unit test fails on the old code, which passed `[]`.
  - **Sidebar:** `menuClientId` keeps the address's client, so the client's core menu shows with no crash. The switcher gets an empty list, so it shows "Choose a client". The sidebar asks for its one refresh again.
  - **No loop:** after a failed refresh the list is `null` again, the dependencies do not change, so no second refresh follows.
  - **Top bar:** the demo badge, the page title line and Find anything all get an empty list, the same as before QF-1. The phone sheet's sidebar gets `null` and behaves like the main sidebar.
  - **Not-found page:** unaffected.
- **M3(b) (second visit after a refresh): fixed.**
  - **Code:** a new client list now empties the set of clients already refreshed for, so a later visit asks for the refresh again.
  - **The e2e step, looked at hard:** it renames the client in SQL, refreshes, and waits until the switcher shows the new name. That proves the new list arrived before the second push, so the step does not depend on timing. React runs the clearing effect before it renders the push.
  - **Old code:** the refresh is never asked for, and the step fails on "Home: Expected 0, Received 1", matching the report.
  - **The SQL itself:** `CLIENT` is the name the client was created with ("E2E Find Your Way", no quote marks), the restore in `finally` puts back that exact name, and the step uses the spec's `sql` helper (which adds `returning`).
- **M4 (name with no letter): fixed.** The tile falls back to the building icon. The e2e test (client "360 247", created and deleted inside the test) fails on the old code, where the tile was empty. The new unit lines for `monogram` only describe the expected output; they pass on both versions, as the report says.

## Minor (not blocking)

**m1. When the shell read fails, the two sidebars each ask for a refresh.**
- **Where:** `src/components/app-sidebar.tsx:99-104`.
- **Why:** the main sidebar and the phone sheet's sidebar are both on the page at all times. React runs each one's effects in turn: the main sidebar empties the shared set, records the client and asks for a refresh; then the sheet's sidebar empties the set again and asks too.
- **Failure case:** during a database blip, a full load of `/clients/1/contacts` sends two refreshes at once, each re-running the failing shell read. The comment's claim "once per id and list, however many sidebars" is then not true.
- **Scope:** this happens only while the list is unknown. It stops after one round, and on a normal page load or navigation only one sidebar asks.
- **Fix:** empty the set once per list. For example, keep a module-level `lastList`, and run `if (clients !== lastList) { refreshedFor.clear(); lastList = clients; }` inside the refresh effect instead of a separate effect.

**m2. An interrupted run can leave the renamed client behind.**
- **Where:** `tests/e2e/navigation.spec.ts`, the M3(b) step together with `beforeAll` and `afterAll`, which delete only `CLIENT` by name.
- **Failure case:** if the worker is killed between the rename and the `finally` (Ctrl+C, or the whole run hitting its time limit), "E2E Find Your Way renamed" stays in the local database. No later run deletes it.
- **Fix:** add `await deleteClientsNamed(\`${CLIENT} renamed\`)` to `beforeAll` and `afterAll`.

## The gate

The gate stands. A background process using about 5% of one core can only cause false failures through timeouts, never a false pass, and the run had 313 passed, 0 failed and 0 flaky.

## What I checked

- The diff `1e7cf7d4..14765bc3` and the report's "Fix round 1" section.
- Every place the `null` list reaches (layout, sidebar, top bar, the phone sheet, Find anything, the demo badge).
- Every caller of `SettingsHead`, and any "Payment providers" left in `src` or `tests`.
- `npx tsc --noEmit`, and `npx vitest run` on the shell, app-layout, time and palette test files.

## What I did not check

- No Playwright run, per the lock rule: the red and green e2e results come from the implementer's runs and from my reading of the code.
- No dark-theme screenshot of the new thumb.
- I did not run the whole unit suite.
