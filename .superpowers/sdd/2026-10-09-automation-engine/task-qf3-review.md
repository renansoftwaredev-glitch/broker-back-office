VERDICT: CHANGES REQUIRED

# Task QF-3 review: QA-2 round 1, security (fresh security reviewer, 2026-11-11)

Range `858f30b1..f3ea2135` on `feat/automation-engine` (lane 1), 4 commits, six migrations `20261111145000` to `20261111145500`.

The security design is sound. `session_live()` is correct and is reached by every member-access path I could find. SA1, SA3, SA4, SI2, SI4,
SI7, SL4, SL7 and C490 do what the brief asks. Three things block: three tests outside pgTAP still fake claims with no session (they will
go red in the gate), SA5 leaves the INSERT door open, and the new HTML-to-text helper loses text when a capital dotted I (U+0130) comes
before a dropped block. All three fixes are small.

## Critical

None.

## Important

### I1. Three tests outside pgTAP fake JWT claims with no `session_id`. They will fail now.

- **Where:**
  - `tests/e2e/staff-alerts.spec.ts:165`: `appointment_book` under `{"sub":…,"aal":"aal2","role":"authenticated"}`.
  - `tests/integration/calendars.test.ts:289` (`asOwner`), used by the two race tests at `:309` (`schedule_save`) and `:322`
    (`calendar_members_set`).
  - `tests/integration/deadlines.test.ts:196-198`: `state_deadline_done` in the held-open transaction.
- **What is wrong:** commit `b3478ae1` gave a live session to every pgTAP file that sets claims. It missed these three. All four functions
  go through `require_client_access` or `accessible_client_ids`, so after SA2 they refuse a token with no session.
- **Failure case:** the race tests expect the owner's held-open call to succeed. They now get `42501 client not found`, and
  staff-alerts' booking throws the same way. The whole gate would show 3 or 4 red tests. The report says no whole integration or e2e run
  happened, so nothing caught this.
- **Fix:** put a live session id in those claims. These users sign in for real, so read theirs with
  `select id from auth.sessions where user_id = '<id>' and (not_after is null or not_after > now()) order by created_at desc limit 1` and
  add `"session_id":"<that id>"`. If one of them never signs in, insert one `auth.sessions` row for it and delete it in the test's
  clean-up. Then grep again: `git grep -n "request.jwt.claims" -- tests scripts src` must show only claims that carry a session_id.

### I2. SA5 is open through INSERT: an owner or admin can still create a client on any pack, with none of its content.

- **Where:** `supabase/migrations/20261111145300_qf3_client_columns.sql:9` ("Inserts keep their grant") and `:14-16`. `authenticated`
  still holds INSERT on every `clients` column: `pack_key`, `pack_version`, `booking_slug`, `status`, `kept_reason` and the rest.
- **Failure case (run here in a transaction, then rolled back):** an aal2 admin with a live session ran
  `insert into clients (agency_id, name, timezone, pack_key, pack_version) values (<own agency>, 'probe', 'UTC', 'funding', 1)` as
  `authenticated`. It worked: `pack=funding v1 pipelines=0`. Over REST that is `POST /rest/v1/clients {...,"pack_key":"funding"}`. It is
  the harm SA5 names (a client on a pack without that pack's pipelines, workflows and gates), reached by insert instead of update. It is
  limited to the admin's own agency, like SA5.
- **Fix:** in a new migration, `revoke insert on public.clients from authenticated;` and
  `grant insert (agency_id, name, timezone) on public.clients to authenticated;`. Those are the only columns `create_client_with_pack`
  inserts; defaults and triggers fill the rest. No `from("clients").insert` exists in `src`. Add a pgTAP check that the admin's insert
  with `pack_key` gives 42501, that the INSERT column list is exact, and that `create_client_with_pack` still works (the existing
  `qf3_access` test already covers the last one).

### I3. `htmlToText` drops text after a block when a capital dotted I (U+0130) comes before it. Normal email output changes.

- **Where:** `src/lib/html-text.ts:19`: `const lower = html.toLowerCase();`. Indexes found in `lower` then slice `html` (`:36-37`).
  `"İ".toLowerCase()` is two code units, so every U+0130 shifts every later index by one.
- **Failure case (measured on this code):**
  - `htmlToText("<head><title>İİİİ</title></head>STOP")` gives `""`. The STOP is gone.
  - `htmlToText("<html><head><title>Ynt: İşbirliği İçin</title></head><body><div>STOP</div></body></html>")` gives `"ody>STOP\n"`.
  - The old regexes gave `STOP` both times.
  - On the outreach side this text is what the reply reader classifies, so an HTML-only reply with a Turkish subject in its `<title>`
    can lose its stop request. It is rare, but it is a regression on normal email. The brief requires keeping the outputs on normal email.
- **Fix:** lower-case ASCII only, which keeps the length: `const lower = html.replace(/[A-Z]+/g, (s) => s.toLowerCase());`. Tag names
  are ASCII, so nothing else changes. Add the two cases above to `tests/unit/html-text.test.ts`. They fail today.

## Minor (do not block)

1. **SA1 residue is larger than concern 2 says.** The invite words are the same. But the Team table shows three different results:
   - a new address: a row with "Invite sent";
   - an existing account in no agency: a row with "Active";
   - someone of another agency: no row.

   Timing also differs: a new address creates an account and sends an email. A failed invite email only happens for a new or
   unconfirmed address. So an invite still tells whether an account exists. Closing it needs the accept step, which the brief puts out of
   scope. Carry it to the roadmap.
2. **SA1 race.** The one-agency check in `add_agency_member` takes no lock, so two agencies that invite the same new person at the same
   moment can both win. It cannot be used to take an existing member, because the check refuses that. If one agency per account stays the
   rule, a unique index on `agency_members (user_id)` enforces it for every writer, the seed scripts included. The local db has 0 users in
   two agencies. Check staging before adding it.
3. **SA3 now logs nothing for members whose token is dead or password-only.** A member with an aal1 session (a stolen password) or a
   signed-out token used to leave a NO_ACCESS row in their own agency's log. Now they get NO_ACCESS with no row, because the "can reach"
   test uses the token-gated helpers. Those are exactly the attempts an owner wants to see. Option: decide "inside" with
   `v_client_id in (select private.client_ids_of((select auth.uid())))` (membership, whatever the token's state), and keep outsiders
   unlogged.
4. **`statement_read_request` still logs up to 60 refusal rows per call, with no cap.** It is insider-only (it checks reach first), and
   those rows count toward the new vault cap. Apply the same cap there in a later round.
5. **The SL7 caller key.** `getClaims()` can call Auth: on a legacy HS256 secret it calls `getUser`, and on an expired token it
   refreshes, writing cookies from a route outside the proxy. That can happen for every report that carries a cookie. Vercel overwrites
   `x-forwarded-for` and `x-real-ip` with the caller's address ("Vercel overwrites this header and does not forward external IPs",
   vercel.com/docs/headers/request-headers), so on Vercel the first XFF entry cannot be spoofed. Keying by address only would be simpler.
   It would also drop the new import of `@/lib/supabase/server`, which QF-4 is changing. On `next start` the header is spoofable (SL11,
   already in go-live §6).
6. **The SL7 map clean-up** runs over the whole map on every request once it holds 10,000 keys in one minute. That needs 10,000 real
   addresses on Vercel, so it is fine.
7. **`client_pack_mark` called directly** can raise `pack_version` within the same pack without installing that version's content
   (`apply_pack` would install it). It is limited to an admin of the client's own agency, and only to versions in `packs`. Option: allow
   it only while `pack_key` is null, or only for the version `apply_pack` is installing.
8. **SI2 coverage.** `requiredText` (deal, company and partner names) and public pages beyond booking and apply (signing, partner and
   portal pages) do not strip direction controls. Those were outside the brief's list. Also, `src/lib/bidi.ts` holds the controls as
   invisible literal characters. Write them as `‪-‮⁦-⁩‎‏؜`, so a reader and a formatter can see them.
9. **Words.**
   - "Too many tries did not open. Try again in an hour." reads awkwardly. For example: "Too many opens were refused this hour. Try
     again later."
   - `vault_value_review_decide` still says "Verify your sign-in code again first." After C490 that refusal means "no authenticator code
     in this sign-in".
   - `calls.ts` maps the DNC CR007 to the owners-and-admins words (concern 4).
10. **The 256 KB cap** can split a surrogate pair at the cut. At worst that leaves one replacement character at the end of a text over
    256 KB, which the callers cut anyway. No action needed.
11. **The 250 ms timing asserts** in `html-text.test.ts` may flake on a loaded machine. The functions are linear, so 1 s would still
    catch the old quadratic code (18 to 37 s).
12. **Hosted check at Release 9.**
    - `session_live()` reads `auth.sessions` as `postgres`. Locally `postgres` has SELECT on it (checked). If staging differed, every
      helper would error after the db push.
    - Run `select has_table_privilege('postgres', 'auth.sessions', 'select')` on staging (read-only) before the push.
    - The migrations are timestamped after QF-4's `20261111120000`, so both must go in the same push.
13. **Per-row cost.** The `agencies` and `agency_members` select policies call `is_agency_member` per row, so `session_live` (about
    12 µs) now runs per row there too. This is fine at current sizes.
14. **Residue accepted by SL4.** Valid-shaped junk (fake but well-formed applicants or phone numbers) can still use up the per-client
    and per-calendar caps. The Firewall rule and a Turnstile check stay the guard, as the finding says.

## Merge notes for QF-3 + QF-4 (not QF-3 defects)

- **Files both tasks change:**
  - `src/app/api/errors/route.ts`: QF-4 moves `browserReport` to `@/lib/monitoring/browser-report`, in the import line next to QF-3's
    new imports.
  - `src/lib/database.types.ts`.
  - `supabase/tests/owners.test.sql` and `supabase/tests/search_contacts.test.sql`.
  - `tests/e2e/helpers.ts`, `team.spec.ts` and `vault.spec.ts`.
- **QF-4's new `supabase/tests/deals_at_volume.test.sql`** sets claims with no session and has no live-session helper. After the merge it
  will fail until it gets the helper. Any claims line QF-4 changed in `search_contacts` or `owners` must carry `session_id` too.
- **`live_session.test.sql`'s catalog checks** will catch any QF-4 function that reads `aal` itself without a helper. QF-4's
  `search_contacts`, `count_contacts`, `pipeline_board_cards` and `pipeline_stage_totals` should be checked there after the merge.

## Rulings on the report's 10 concerns

1. **The gate.** It must run, with I1 to I3 fixed, before merge. This review does not replace it. Expect more pgTAP fallout only where a
   file updates `clients` as a member outside the grant. A scan found only refusal tests, and they are already updated.
2. **SA1 residue.** Accepted for now, because the accept step is out of scope. It is wider than stated (see Minor 1). Carry it.
3. **STEP_UP unreachable.** Correct: an aal2 session with a TOTP factor always has `totp` in `amr`. No unit test is required for this
   task. The repo has no component-test setup (no testing-library), and the path cannot be reached while TOTP is the only factor. Carry
   it: when a second factor type (phone, passkey) is turned on, or if the dialog is kept long-term, add coverage. Otherwise delete the
   dialog and the `stepUp` branches in a cleanup. Keep the database's STEP_UP refusal either way.
4. **SA4 words.** Accepted. The generic "Only an owner can do this." is correct for the outreach domain calls. Fix the `calls.ts` DNC
   mapping later (Minor 9).
5. **SA5 name, timezone and status.** Accepted. No screen edits them, and a later screen adds its column to the grant. See I2 for the
   INSERT side.
6. **SL7 per instance.** Accepted with the Firewall rule. On Vercel the address cannot be spoofed (Vercel's docs, Minor 5).
7. **SL4 depends on audit rows.** Accepted. The pgTAP pins it (200 saved closes the form; 300 junk does not). Keep the `source: 'form'`
   key stable.
8. **QF-4 conflicts.** Confirmed, and wider than `errors/route.ts`. See the merge notes.
9. **SI1 output changes.** The entity and `</blockquote>` changes are improvements and accepted. The U+0130 regression is not (I3).
10. **Lock wait.** No ruling needed.

## What I checked

- **SA2:**
  - Read `session_live()`: plpgsql, `stable`, security definer, `search_path = ''`, owner `postgres`, EXECUTE only for postgres and
    authenticated.
  - It refuses all of these: no `session_id`, a non-uuid value, an empty value, another user's session (the `sub` check), a session past
    `not_after`, and a deleted session.
  - JWTs are signed and no code mints its own (grepped `src`, `scripts`, `tests` and the functions), so a forged `session_id` is not
    possible.
- **SA2 catalog (lane 1 db):**
  - Every public or private function that reads `aal` and skips `session_live` goes through `require_client_access` or
    `require_client_admin` (both reach `accessible_client_ids`), or through `has_client_access` (`oauth_state_consume`).
  - Every definer that reads `auth.uid()` and none of those helpers is one of these: a trigger or audit writer, a call to
    `require_money` or `is_agency_admin` (session-checked), or `appointment_series_change` (through `appointment_for_change`).
  - Only `accessible_client_ids` calls `client_ids_of` with the token's own user.
  - No policy calls `client_ids_of`. The 3 policies that read `auth.uid()` without a helper (`conversation_stars`) join `conversations`
    under row-level security.
  - There are no public views, and no storage or realtime policies.
  - The 8 settings policies are `to authenticated`, so anon never runs `session_live`.
  - The service role keeps working: it bypasses row-level security, and definers run the helpers as `postgres`.
- **Re-created bodies.** For each function the migrations re-create, I diffed against its newest earlier body. Only the intended changes
  are present (script kept in the scratchpad).
- **The pgTAP helper (`b3478ae1`):**
  - It touches only `supabase/tests`.
  - All 192 files that create the `pg_temp` trigger end in `rollback`, and none commits.
  - Nothing in `supabase/migrations` or `seed.sql` creates a `pg_temp` object or inserts into `auth.sessions`.
  - `live_session.test.sql` does not install the helper, so its "no session" cases are real.
  - The only gaps are the three non-pgTAP tests in I1.
- **SA1:**
  - `add_agency_member` is the only database writer to `agency_members`. Authenticated has no INSERT or UPDATE on it. The app path is
    `inviteToAgency`; the seed scripts use the service role on fresh users.
  - On CR041 no email is sent, no account is deleted and nothing is logged with the address.
- **SA3:**
  - The outsider and unknown-id paths return before any row is written.
  - The cap counts only the caller's own rows, so nobody can fill another user's cap.
  - A good open is never capped.
  - The partial index matches the count's predicate.
- **SA4:**
  - aal2 and the live session come first.
  - No caller of the one-argument form remains in `src`, `scripts`, `tests` or the live database. All 7 database callers are plpgsql.
- **SA5:**
  - The column grant is exact.
  - The app's three `clients` updates (`settings.ts:217`, `connections.ts:1892`, `calendars.ts:142`) use only granted columns. The
    other writers use the service role or definers.
  - The only invoker function that updates `clients` is `apply_pack`, which now goes through `client_pack_mark`.
  - `client_pack_mark` refuses another agency's client and another pack, and `greatest()` keeps the version from going down.
  - The INSERT gap (I2) was proven in a rolled-back transaction.
- **SI1:**
  - Read `dropBlocks`: the search ranges per name do not overlap and the end searches do not overlap, so it is linear. `<[^<>]*>` and
    the other patterns are linear too.
  - Found I3.
- **SI2:** the regex holds exactly U+202A–U+202E, U+2066–U+2069, U+200E, U+200F and U+061C (decoded byte by byte), in the four places
  the brief names.
- **SI4:** IPv4-mapped addresses are converted and checked as IPv4. `::/96`, SIIT, NAT64 (both prefixes), 6to4 and Teredo are blocked. I
  found no bypass left.
- **SI7:** `readCapped` cancels the reader past the cap, and the test streams a body with no length.
- **SL4:** the numbers are unchanged (5/h and 200/day; 20/h for leads and 10/h for bookings and changes; 50/day). The per-address caps
  still count every try, and both per-client caps use existing indexes.
- **SL7:** checked Vercel's documentation on `x-forwarded-for`. The route list matches all 122 `page.tsx` files on disk, and the disk
  matches git.
- **C490:** `mfa_fresh` keeps aal2, a `totp` entry and the live session, and drops the 300 s window. Every open still writes its row.
- **Scope:** QF-3 touches none of QF-4's listed files. The overlaps with lane 2's current branch (`feat/lane2-qf4`) are listed above.
- **Runs (light, one at a time):**
  - pgTAP on the lane 1 db: `live_session` 35/35, `qf3_access` 30/30, `vault` 127/127, `booking_page` 101/101, `funding_f1_intake`
    197/197.
  - vitest on 9 files (html-text, bidi, net, shell-route, errors-route, team actions, invite words, vault actions, access-log): 175/175.
  - `npx tsc --noEmit`: clean.
- **Probes:** the INSERT probe (I2) ran in a transaction that was rolled back. The U+0130 probe (I3) ran from the scratchpad. I also
  created a probe test file in `tests/unit` for a few seconds and deleted it. `git status` is clean for `tests/`.

## What I did not check

- Any whole suite (unit, `test:db`, integration, e2e), any e2e test, demo seed or reset, lint, and `gen:types`.
- That each new test fails on the old code. I read the assertions and they would fail on the old code, but I did not re-run them against
  the old functions.
- Staging: the privileges, Auth settings such as inactivity timeout and single session, and the session cleanup timing.
- The performance numbers in the report (not re-measured), and real Gmail, Resend or Vercel behaviour at runtime.
- The screenshots, and the SDD ledger beyond C490 and EN779.
