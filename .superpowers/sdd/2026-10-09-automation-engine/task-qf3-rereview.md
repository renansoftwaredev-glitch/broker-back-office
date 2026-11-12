VERDICT: APPROVED

# Task QF-3 re-review: fix round 1 (same reviewer as task-qf3-review.md, 2026-11-12)

Range `f3ea2135..8762500c` on `feat/automation-engine` (lane 1), 4 commits: `fd1ef1e5` (failing tests first), `d7a5ae5d` (migration
`20261112000600_qf3_fix_round_1.sql` and the app code), and two test-only gate commits, `8737eff1` and `8762500c`.

All three Important items are fixed, and so are the six minors EN786 sent back (2, 3, 5, 7, 8, 9 and 11). Each has a test that fails on
`f3ea2135`. The two gate commits fix real test faults and hide no product bug. I found nothing that blocks. Three new Minors follow; none
needs another round.

## The items, one by one

**I1 (claims with no session).**
- `staff-alerts.spec.ts:169`, `calendars.test.ts:293` and `deadlines.test.ts:199-201` now take the member's newest live session from
  `auth.sessions`.
- If no session exists, the subquery gives null, `session_live()` is false and the test fails loudly. It never passes by accident.
- `git grep "request.jwt.claims" -- tests scripts src` shows only these three, and each carries a session_id.
- On `f3ea2135` these tests fail with "client not found" (the report's red runs; it matches my first review).

**I2 (the INSERT side of SA5).**
- `revoke insert … from authenticated; grant insert (agency_id, name, timezone)`. In the live catalog, the INSERT column list is exactly
  `agency_id,name,timezone`.
- No app path breaks:
  - The only member path that inserts into `clients` is `create_client_with_pack` (security invoker). It writes exactly those three
    columns. Triggers fill `booking_slug` and the rest, and trigger-set values need no column grant.
  - No `src` or `scripts` code inserts into `clients` as a member. Every insert in `tests/e2e/users.ts` and `tests/integration` uses the
    service role.
  - The demo seed calls `create_client_with_pack` as the owner. The gate ran it with rc 0.
- The healthcare guard (BA006) is still tested through `create_client_with_pack` and `apply_pack`. Only the direct-insert case now
  answers 42501, earlier.
- `qf3_access` has three new checks (the column list, `pack_key` refused, `booking_slug` refused, plain insert works). They fail on
  `f3ea2135`, where the INSERT grant was table-wide.

**I3 (U+0130).**
- `dropBlocks` lower-cases ASCII only, so the indexes keep their length.
- The two cases I gave are in `html-text.test.ts` as escapes. On `f3ea2135` they gave `""` and `"ody>STOP\n"` (my first review's probe,
  run on that code).

**Minor 2 (the one-agency race).** `pg_advisory_xact_lock(hashtextextended('agency_member:' || p_user_id, 0))` comes before the
one-agency check. This closes the race:
- `add_agency_member` is volatile plpgsql, so under READ COMMITTED (what PostgREST and supabase-js use) each statement takes a new
  snapshot.
- The second caller waits on the lock until the first commits or rolls back. Its `exists` check then sees the first's committed row and
  raises CR041.
- The lock lasts to the end of the transaction, so it covers the insert.
- A hash collision only makes two invites wait for each other.
- `add_agency_member` is the only database function that inserts into `agency_members`. Authenticated has no INSERT or UPDATE on it.
  Only the service-role tools (the demo seed's owner row, the e2e helpers) insert directly, without the lock. That is tooling, not an app
  path. The unique-index alternative cannot hold because of the multi-agency fixtures, as the report says.
- The new test is a check on the function's source, not a two-session race. That is enough for this lock; it fails on `f3ea2135`.

**Minor 3 (the vault's "inside").**
- "Inside" is now `client_ids_of(auth.uid())` (membership, whatever the token's state) or the vault grant.
- `vault.test.sql` (130/130) adds the checks: a member's aal1 try and a signed-out try each write a NO_ACCESS row in their own agency's
  log.
- The earlier tests still prove that another agency's owner and an unknown id leave no row.
- The new checks fail on `f3ea2135`, which wrote no row for either.

**Minor 5 (the `/api/errors` key).**
- The key is the first `x-forwarded-for` entry only. `getClaims` and the `@/lib/supabase/server` import are gone.
- The test sends two sessions behind one address: 10 recorded, and Auth is never asked. On `f3ea2135` it recorded 16.

**Minor 7 (`client_pack_mark`).** It now acts only when `trifecta.applying_pack` equals `<client>:<pack>:<version>`. `apply_pack` sets
that, calls the function, and sets it back to `''`. I checked that no API role can set the mark:
- **No PostgREST path to `set_config`.** It is a `pg_catalog` function, and the API exposes only `public` and `graphql_public`
  (`config.toml`). `/rpc/` cannot reach it, and no public wrapper exists. PostgREST sets only its own fixed `request.*` settings from a
  request, never a name the caller chooses. No role has a pre-request hook (`rolconfig` holds only timeouts and libraries).
- **No function sets it from input.** Across every schema, no function calls `set_config` with a name that is not a literal. Only
  `apply_pack` names `trifecta.applying_pack`. The one API-callable function with dynamic SQL (`contacts_in_segment`) checks field names
  against an allowlist and quotes values with `%L`.
- **pg_graphql cannot run `set_config`.**

The mark cannot outlive the call:
- It is transaction-local, so it never reaches the next request. Checked: set, commit, then the next transaction reads `''`.
- If `client_pack_mark` raises and a caller catches the error, the subtransaction's rollback undoes the mark. Checked: `''` after a
  caught error.
- On success `apply_pack` clears it at once. `qf3_access` checks that no mark is left.
- A direct call to raise the version is refused (CR035, "A pack is set only by applying it."). `apply_pack` still raises the version.
- Both tests fail on `f3ea2135`.

**Minor 8 (direction controls).**
- `requiredText` strips direction controls. None of its fields is a secret or an exact-match value: they are names, titles, notes and
  reasons.
- `bidi.ts` writes them as `\u` escapes. A test fails if a literal control comes back.
- On `f3ea2135` both tests fail.

**Minor 9 (words).**
- TOO_MANY reads "Too many opens were refused this hour. Try again later." in the action and both download routes.
- `vault_value_review_decide` says "Enter a code from your authenticator app first." (pinned in `funding_f1_intake.test.sql:519`).
- The DNC steps map CR007 to the owner-only words. `dnc-words.test.ts` covers all four steps.
- All three fail on the old words.

**Minor 11.** The timing asserts are 1 s.

## The gate commits

**`8737eff1` (`describe.test.ts` leaves out `*_qf3_*` migrations).**
- The test scans every all-caps quoted literal in the engine's migrations and asks for run-log words for each.
- QF-3's files hold only member and public refusal codes: NO_ACCESS, REASON, STEP_UP, DISPOSED, PENDING, TOO_MANY, CR007, CR012, CR035
  and CR041, plus `UTF8`.
- None of these can become a run's reason:
  - No engine function (`engine_*`, `send_gate`) calls any function QF-3 defines.
  - None of those codes appears in `src/lib/automation`, `src/lib/connectors` or `src/lib/results`.
  - The functions QF-3 re-creates (`add_agency_member`, `apply_pack` and the others) moved into the scan window only because they were
    re-created. Their earlier homes sat before it or were already left out.
- So the exclusion hides no code a run really writes. It follows the file's existing pattern (`partner_`, `business_audit`, …). See
  Minor A below on its breadth.

**`8762500c` (`submissions.spec.ts`).**
- The STEP_UP `failed_attempt` row it expected came from the old 5-minute window, which C490 removes on purpose.
- The same test still asserts no code dialog and the one logged download (reason and text). So it still proves the product behaviour.
- Round 0 removed the dialog expectation but missed this log line. It is a real test fault.

## New Minors (do not block)

- **A. The `describe.test.ts` exclusion is by file name.** Any later `*_qf3_*` migration, a future fix round included, is never scanned,
  even if it re-creates an engine function. Listing the ten codes in `NOT_REASONS` with their reason would be narrower. Not needed now:
  QF-3 re-creates no engine function.
- **B. A small oracle for password-only or signed-out tokens.** Now that a member's aal1 or dead-token tries are logged, such a token
  that reaches the 20-an-hour cap gets TOO_MANY for its own agency's vault items and NO_ACCESS for anything else. Before the cap, both are
  NO_ACCESS. So, past the cap, it can tell which item ids are its own agency's. This is the SA4 kind of leak (Low). The same token can
  also use up the member's own cap for an hour. A good open still opens.
  - Fix if wanted: when the caller is not in `accessible_client_ids()` (password-only or dead token), answer NO_ACCESS at the cap instead
    of TOO_MANY.
- **C.** The Minor 2 test reads the function's source rather than racing two sessions. That is accepted, as said above.

## Merge notes (updated)

- `src/app/api/errors/route.ts` no longer imports `@/lib/supabase/server`, so QF-4's cookie changes cannot touch it. The import block
  still conflicts with QF-4's `browser-report` rename (one line).
- The earlier notes stand:
  - `deals_at_volume`, `search_contacts` and `owners` need the live-session helper after the cherry-pick.
  - The shared files are listed in task-qf3-review.md.
- The fix migration `20261112000600` sorts after QF-4's `20261111120000`. Both must ship in the same push.

## What I ran (light, one at a time, lane 1 db with `20261112000600` applied)

- **pgTAP:** `qf3_access` 39/39, `vault` 130/130, `live_session` 35/35, `booking_page` 102/102, `healthcare_pack_guard` 10/10,
  `funding_f1_intake` 197/197, `schema` 35/35, `apply_pack` 68/68.
- **vitest, 8 files:** html-text, bidi, errors-route, dnc-words, describe, vault actions, team actions, shell-route: 107/107.
- **`npx tsc --noEmit`:** clean.
- **Read-only SQL:**
  - the column grants;
  - every insert path into `clients` and its triggers;
  - every `set_config` caller;
  - dynamic SQL in API functions;
  - role settings;
  - `add_agency_member`'s volatility;
  - two rolled-back checks that the pack mark is undone by a caught error and does not cross transactions.
- `git status` is clean for `src`, `tests` and `supabase`. I changed no file except this one.

## What I did not run

- Any whole suite, any e2e, any integration file, demo seed or reset, and lint. I trust the report's gate (EN785) for test:db 235 files,
  unit 10,366, and the e2e specs alone.
- That every new test fails on `f3ea2135`. I re-ran none of them on the old code. I judged it from the assertions against the old code,
  with two exceptions: the U+0130 outputs, which I measured on that code, and the I1 failures, from the report's red runs.
- A live two-session race of `add_agency_member`. I judged it from Postgres's lock and snapshot rules.
