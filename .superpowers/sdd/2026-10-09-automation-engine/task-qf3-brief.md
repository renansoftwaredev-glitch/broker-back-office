# Task QF-3: QA-2 round 1, security (LANE 1; L; review: fresh reviewer, security-focused; re-review: yes)

**Why.** Renan asked on 2026-11-11 that nobody can do anything malicious, that nothing leaks, and that everything is hardened ("everything
an actual dev would do"). QA-2 found 0 Critical and 1 High (SA1). Ruling EN781 puts the security items below in QF-3, lane 1, before
Release 9, together with carry C490 (ruling EN779). Read each item's full finding (steps, evidence, cause, fix, file:line) in the file
named.

**Read first:**
- `LEDGER\design\qa-2\ranked.md`.
- `findings-access.md`: SA1 to SA5, and SA6 for context.
- `findings-input.md`: SI1, SI2, SI3, SI4 and SI7.
- `findings-leaks.md`: SL4 and SL7.
- `findings-perf.md`, the controller's note under P8: keep `getUser` in server actions.
- `progress.md`: rulings EN779 and EN781, and carry C490.
- Skills: `security-review`, `supabase`, `supabase-postgres-best-practices`, `database-migrations`, `error-handling` and
  `test-driven-development`.

**The bar.** Each item gets a test that fails first: pgTAP for database rules, unit tests for code, and e2e where a user meets it.
1. **SA1 (High):**
   - `add_agency_member`, and every other path that adds a member, refuses a user who already belongs to another agency.
   - The inviter sees the same words whether or not the email has an account, so an invite reveals nothing.
   - The person invited keeps full use of their own agency.
   - An accept step for people in more than one agency is out of scope.
   - pgTAP proves the refusal through the RPC and through the Team page's server action.
2. **SA2:**
   - A signed-out access token loses database access at once, not after up to an hour.
   - Use one shared private function (`auth.sessions` holds a row for the token's `session_id`) inside the access helpers that every
     policy uses: `accessible_client_ids`, `client_ids_of`, `agency_ids_with_role`, `admin_agency_ids`, `module_client_ids` and any other
     helper a grep finds.
   - It must not open a bypass for a real user token, and service-role paths must keep working.
   - Decide how the test helpers that set fake JWT claims get a live session, for example by inserting `auth.sessions` rows. State that
     choice in the report.
   - Measure the added cost per statement with the existing `query_speed` checks and report it.
3. **SA3:**
   - `vault_open` from someone who cannot reach the client returns NO_ACCESS and writes no log row.
   - Refusals from people who do reach the client are still logged: STEP_UP, REASON, and staff without the vault grant.
   - Add a per-user cap on failed opens.
4. **SA4:**
   - `require_client_owner` checks aal2 first, so a password-only session learns nothing about client ids or roles.
   - `dnc_import_*` and `state_setting_save` get their own refusal words, not "Only an owner can delete or restore a client."
5. **SA5:**
   - `authenticated` may update only the `clients` columns the app edits.
   - `pack_key`, `pack_version` and `agency_id` are not among them.
   - Find every app write to `clients` first, so that no screen breaks.
6. **SI1:**
   - One shared HTML-to-text helper that runs in linear time: a linear tag strip, plus parse5 or a size cap before any regex.
   - Use it in all three places the finding names.
   - Add a unit test with 256 KB of `<` and 256 KB of `<script` that finishes in well under a second, and keep the current outputs on
     normal email.
7. **SI2:** strip the bidi controls (U+202A to U+202E, U+2066 to U+2069, U+200E, U+200F and U+061C) where untrusted text comes in:
   - `clean` in `prepare-import.ts`;
   - `blankText` and `optionalText` in `common.ts`;
   - the booking and apply forms.
8. **SI4:** the address guard blocks `2001::/32`, `::ffff:0:0:0/96`, `fec0::/10` and `192.88.99.0/24`.
9. **SI7:** `/api/shell` reads its body with `readCapped`.
10. **SL4:**
    - The apply form's per-address cap counts every try, but the per-client cap counts only valid submissions, so junk can no longer close
      the form for real applicants.
    - Apply the same rule to the booking page's partial-lead cap.
    - Keep each existing cap's numbers unless the finding says otherwise.
11. **SL7 = SI3:**
    - `/api/errors` caps browser reports per client IP, or per session when there is one, before touching the database.
    - It drops browser reports whose route is not one of the app's route patterns.
    - The Origin check stays as a CSRF defence.
12. **C490 (EN779):**
    - `private.mfa_fresh()` keeps aal2 and a `totp` entry in `amr`, and drops the 300-second window. The authenticator is needed once per
      sign-in session.
    - Every open is still logged with the person, reason and time.
    - Update its pgTAP and every test that expects STEP_UP after 5 minutes.
    - Change the user-facing words that say "in the last 5 minutes".
    - Add a dated note in the vault spec.

**Scope (lane 1):**
- New migrations, timestamped after the newest one on feat.
- `src/lib/actions/team.ts`, `src/lib/team/*` and the vault actions and words.
- The HTML-to-text helpers, `prepare-import.ts`, and `blankText` and `optionalText` in `common.ts`.
- `src/lib/automation/net.ts`.
- `/api/shell`, `/api/errors`, the apply send route and the booking partial-lead path.
- Their pgTAP, unit, integration and e2e tests.

**Out of scope:**
- QF-4's files. QF-4 is running on lane 2: `next.config.ts`, `src/proxy.ts`, `src/lib/supabase/*`, the root and `(app)` layouts, `RowLink`
  and its callers, the pipelines page, the contacts list and `search_contacts`, the CSV import page's counts, Funding HQ's words,
  `app-sidebar.tsx` and `navigation.spec.ts`. If an item needs one of these, stop that item and say so.
- Renan's settings (Firewall, JWT expiry, session limits). They are his, not code.
- Anything in the ranked lists not named above.

**Extras at dispatch:**
- **Branch:** commit on `feat/automation-engine` in lane 1, starting from the HEAD the controller names at dispatch (feat after Merge QF-1 +
  QF-2). Backup branch: `origin/feat/lane1-qf3`, fast-forward only. Never push `feat/automation-engine`. Run db reset, `seed:packs` and
  `demo:seed`.
- **Gate (EN501).** Your own files must be green. Then, under the lock:
  - the WHOLE unit suite once;
  - the WHOLE `test:db` (the helper change touches every policy);
  - the WHOLE integration suite;
  - the WHOLE e2e suite once with `--workers=1`. EN688: rerun a failure alone at once. If it passes alone, it is a load flake; if it fails
    alone twice, it is red. A setup error is not a test failure.
  - typecheck and lint clean (clear `.next` first);
  - `gen:types` checked;
  - `demo:seed` and `demo:reset` twice.
- **C420, tightened:** restore ONLY the rewritten `.png` files under `.superpowers/sdd/**/design/built/`, one path at a time. Never restore a
  folder, `.superpowers` itself, or any `.md` or `.diff` file. Compare `git status --short -- .superpowers` before and after.
- **Screenshots:** before and after for each item a user can see (SA1's invite words, the vault code wording, the apply form under the new
  caps), at 1440 and 390, under `LEDGER\design\built\qf-3\`.
- **Lock, never-rules, commits and report:** exactly as in `LEDGER\task-f1-5-brief.md`'s "Extras at dispatch". The report is
  `task-qf3-report.md` and the package diff is `task-qf3-package.diff`, both in LEDGER. If the harness refuses a write to LEDGER, put the
  full text in your final message.
  - Lane 2 may hold the lock (QF-4): wait for it, and never overwrite another holder.
  - The QA production app runs on port 3300 from `Worktrees\release-1`: leave it alone.
- **Attacks only on the local stack.** Staging is look-only.
- **Quiet machine:** run the gate only when no game or other heavy program is busy. Judge an idle one by its CPU use and report it.

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.
