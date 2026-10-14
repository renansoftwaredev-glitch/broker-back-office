# Task 94a review: partner portal (spec, partners, staff screens, partner sign-in)

Lane 2, `feat/lane2c`, 1843235b..fae88dc1 (6df51717 db, fae88dc1 app). Read: brief, spec, partner-portal-review.md, EN181/EN182/EN207, report, the diff; mockups vs built screenshots (1440 and 390). Outside the diff I checked only: `requireClientAdmin`/`begin` and the proxy's aal2 gate (risk: the service-role `partner_link_issue` runs after a TS-only role check), `businessEmail` and every direct `sender.send` call site (risk: send-gate bypass), `smallBody` and `PRIVATE_LINK` headers, prior `partner_*` objects (overloads), and lane 1's commits since 1843235b (merge overlap). No tests re-run.

## 1. Spec Compliance: ✅

Matches the brief, the spec and EN181/EN182; the "platform sender" deviation is settled by EN207 (client's own connected email plus the staff warning, as built).

⚠️ Could not verify (taken from the report, not re-run): the test counts (pgTAP 5068 with 64 new, unit 4971, int 520 with 5 new, e2e partners 2, design+navigation 49), axe on each screen, the impeccable detector's `[]`, and `gen:types` with no diff. I did not measure response timing for known and unknown emails. Lane 1's 95-3 work is uncommitted, so its overlap is predicted, not seen.

## 2. Strengths

- **Sign-in follows the spec.** Every address gets the same "Check your email" screen. The email goes after the answer through `after()`. The link opens only a button page that stores nothing; `confirm` exports POST only, and the integration test checks `used_at` stays null. Tokens are 256-bit, stored only as SHA-256. A link works once, for 15 minutes, with at most 3 live. The user row is locked FOR UPDATE, so the 3-live cap holds under parallel requests. The confirm step re-checks the program code, the partner being active and the client not deleted.
- **Session.** A fresh random cookie on every sign-in (no fixation) with HttpOnly, SameSite=Lax, Secure on https, Path `/partners/<code>` and a 7-day Max-Age. Only its hash is stored. Every page reads through `partner_session_read`, which re-checks active, unexpired, same program and client not deleted. Pausing a partner or changing the email deletes sessions and links.
- **Origin and CSRF.** The Origin check runs on send, confirm and sign-out. Sign-out also needs a CSRF token derived from the cookie, compared with `timingSafeEqual`. `Referrer-Policy: same-origin` is a good choice: it keeps Origin on posts and never sends the token-bearing path to another site. Headers include noindex, `no-store`, `frame-ancestors 'none'` and DENY.
- **Isolation.** Partners have no `auth.users` row. Links, sessions and tries give no privilege and no policy to anon or authenticated. The partner-side definers belong to the service role only and filter in SQL by code and hash. Staff definers use `require_client_admin` (aal2; CR007 for staff). `partner_link_issue` filters the person by `client_id`, so a user id from another client gives P0002, and the TS admin check plus the proxy's aal2 gate cover the EN153 path. Partner pages show no amounts, fees, rates or tax numbers.
- **Database.** RLS is on all 6 tables. Grants are revoked and then restated. Every function has `search_path=''` and explicit execute grants, and none overloads an existing function. Composite foreign keys tie each child to its client. The tries table stores IP hashes only and is trimmed on every request. Error codes PT001 to PT005 come with plain messages. Every staff change writes an audit row with the member.
- **Tests and screens.** The pgTAP tests cover each acceptance item: cross-program, cross-agency, staff read-only, MFA, one use, 15 minutes, 3 live, the 11th try, pause and email change, grants and audit. The built screens follow the mockups closely, and the copy is plain.

## 3. Issues

### Critical
None.

### Important
None.

### Minor (carry unless noted)

1. **Someone can block a person's sign-in for 15 minutes (the report's concern).**
   - **Judgment: low impact. Carry; no fix needed.** The 3 requests that fill the cap each send that person a working link, so their inbox already holds a usable one. What actually remains is nuisance mail: about 12 emails per hour per person, sent through the client's sender. One IP can keep this up, since it needs 3 requests per 15 minutes against a limit of 10.
   - **Fix:** one line in spec §4: "a 4th request inside 15 minutes sends nothing; the 3 links already sent still work". Add a per-person cool-down only if abuse is ever seen.
   - Staff "Send a sign-in link" says PT005, "wait 15 minutes". That is accurate.
2. **Timing is close, not identical.**
   - In `send/route.ts:503`, the RPC is awaited before the 303. A known email adds a lock, a delete, a count and an insert in the same transaction. The email (the large signal) is deferred, so what is left is in the low milliseconds and below network jitter.
   - **Carry.** Change the spec's "the timing is the same too" to "the email is sent after the answer".
3. **`callerIp` with no x-forwarded-for** (`auth.ts:1500` of the diff): every caller falls into one shared `'unknown'` bucket, so 10 tries per 15 minutes would be the limit for everyone together.
   - On Vercel the header is always set and overwritten (the same as the `/d/` and `/s/` precedent).
   - **Carry.** Note it for any non-Vercel host.
4. **Signing in again leaves the old session row alive** until it expires (`partner_sign_in_confirm` deletes only expired sessions).
   - The rotation requirement is met: each sign-in gets a new token.
   - **Carry.** Optionally, the confirm route could also delete the session of the incoming cookie, if one is present.
5. **Pause and Cancel lose focus.** In `partner-forms.tsx` `StatusButton`, Cancel, Pause and Resume each unmount the focused button, so focus falls to `<body>` (WCAG 2.4.3). Escape does not cancel.
   - **Fix (small):** return focus to the Pause/Resume button after the change, and close on Escape.
6. **Spec drift on an audit name.** The spec says `partner_person_update` → `partner.person_updated`; the build uses `partner_user_update` → `partner.user_updated`, and the labels match the build.
   - **Fix:** update spec §3 to the built names.
7. **The access-test skip is a pattern.** `access.test.sql` now skips any table the role holds no SELECT privilege on (`has_any_column_privilege`), not just the three named tables.
   - A future table with no grants would be skipped silently. The schema grant matrix and the named list in `rls.test.sql` still catch it.
   - **Carry.** Prefer the named list in both places when the file is next touched.
8. **Detail page spacing.** On the Sign-in card at 1440, there is a large empty gap between "Send a sign-in link" and "Edit person". It comes from the empty `min-h-5` status line plus the section gap.
   - **Cosmetic. Carry.** Render the status line only when it has text, or tighten the gap.
9. **Add-a-partner is always open** (report deviation 4). With many partners, a permanent form below the table is noise.
   - **Acceptable for 94a.** Revisit when 94e imports the old partners.
10. **The partner email skips the send gate** (`mail.ts:40` calls `sender.send` directly).
    - **Judgment: correct.** Partners are not contacts. The mail is a requested, transactional sign-in link, and staff alerts in `run.ts` and `executors.ts` already set the precedent. Storing it in `messages` would keep a live link (EN14).
    - Nothing to fix. It is noted so a later reviewer does not flag it.
11. **Token in the request path.** Hosting request logs record `/partners/<code>/sign-in/<token>` and its `/confirm`. This is the same as the existing `/s/` and `/d/` link pattern; the token is single-use and lasts 15 minutes.
    - **Carry** (no change).

### Merge with the engine branch (lane 1)

- **Committed so far.** Since 1843235b, lane 1 has changed only one file 94a also changes: `tests/unit/automation/describe.test.ts`. The hunks are separate (94a edits the migration filter at line 103; lane 1 appends a test at line 391), so it merges cleanly. Lane 1 has added no migration, so `20261014173820_partner_portal.sql` stays in order.
- **Expected conflicts with 95-3** (uncommitted, so predicted):
  - `src/lib/database.types.ts`: regenerate after the merge instead of hand-merging.
  - The shared lists in `supabase/tests/rls.test.sql`, `access.test.sql` and `schema.test.sql` (the grant-matrix string especially), `src/lib/actions/common.ts` CODE_MESSAGES, `src/lib/audit/labels.ts`, `src/lib/nav.ts` and `tests/unit/admin-client-guard.test.ts`.
  - All of these are line additions; keep both sides.

## 4. Assessment

**Task quality:** Approved

**Reasoning:** The sign-in, session, isolation and RLS design meets every security point in the brief and spec, and the pgTAP and integration tests check the real behaviour. What remains is minor: a small focus fix (5) and two spec wording updates (1, 6) can go with the next lane-2 task, and the rest are carries.
