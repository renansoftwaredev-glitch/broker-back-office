# Task 94e report: partner portal import and cutover (lane 2)

**Status: DONE_WITH_CONCERNS**

Branch feat/lane2d (lane-2 checkout), on 23132151. Commit: **1c01aad3** feat(partners): import the old partner portal's partners and referrals, and the cutover checklist (Task 94e).

## Files
- `scripts/import-partner-portal.ts` (new): `npx tsx scripts/import-partner-portal.ts <export.db> --client <id> [--apply] [--target <host>]`.
  - Opens the old SQLite copy with `node:sqlite` `readOnly: true` (path given by Renan). Dry run by default; `--apply` writes.
  - Refuses a non-local `NEXT_PUBLIC_SUPABASE_URL` unless `--target` equals its host. Checked before any request and before the old file is read (`targetProblem`, uses `isLocalUrl` from scripts/shared.ts).
  - Needs an existing partner program for the client.
  - Partners: admin rows are skipped and counted. Each other row becomes a partner with its old TP code, kind `other`, status `active`/`paused`, `earns_commission = false` (EN212b; the old schema has no payment field), no contact or documents. It gets one `partner_users` row with the old email in lower case. Sign-in links and sessions are not copied.
  - Referrals:
    - Contact via `sync_map` (`contact` or `contact_alias`), checked to exist.
    - Deal = the contact's newest deal in a program pipeline that no referral holds. Credit-only referrals never get a deal.
    - `source` is `form`. The outcome is copied. `consent_version` is `v1` and `consent_sha256` is the sha256 of the old v1 text. `owner_consent_at` is null and no `consents` rows are written (EN210). `business_name` is "Not recorded", `purpose` is "Not sure yet", and `created_at` is the old date.
    - Unmatched referrals are kept with `contact_id` null and listed by old id.
    - Referrals of admin or skipped partners are listed as not imported.
  - Idempotent with no migration: a partner is matched by `(client_id, code)`, a person by `(client_id, email)`, a referral by partner + created_at + first and last name.
  - An old row that would break a new check (names, email, code, date, consent version, outcome) is listed by old id, not inserted. An email already used by another partner in the program is a conflict: that partner and its referrals are listed, not imported.
  - Output is counts and old row ids only. Database errors print their code and the step, never their text.
  - No engine event, alert, email or network call besides Supabase.
- `docs/partner-portal-cutover.md` (new): Renan's plain-words checklist (below).
- `tests/integration/partner-import.test.ts` (new, 5 tests): builds a fixture SQLite with the old schema and known fake strings, then runs the real CLI with tsx against the local stack:
  - bad or missing `--client`;
  - non-local URL refused, and `--target` mismatch refused, with 0 rows written;
  - the dry run writes 0 rows;
  - `--apply` checks codes, kinds, statuses, `earns_commission`, lower-case emails, the admin skipped, no links or sessions, matched/unmatched/credit-only/orphan referrals, consent fields, 0 consents;
  - a second `--apply` adds nothing;
  - the old file's hash is unchanged and no journal file appears beside it;
  - every output is checked to contain no name, email (any case), `TP-\d{4}` or `@`.
- `tests/unit/scripts/import-partner-portal.test.ts` (new, 11 cases): `targetProblem`.

## New dependencies
None. SQLite is read through Node's built-in `node:sqlite` (Node 26 here; the old portal's server runs Node 24, which has it too).

## Tests (lane-2 stack)
- Seen failing first: partner-import.test.ts 5/5 failed (script missing), then 5/5 passed. The `targetProblem` unit test was written after the code and passed at once.
- `npm run test:db`: 112 files, 5542 tests, PASS
- Unit (`npx vitest run`): 215 files, 5089 tests passed
- Integration (`npm run test:int`): 60 files, 551 tests passed
- typecheck: clean. lint: 0 errors, 1 warning, which predates this task (`.superpowers/.../mock-src/partners.mjs` unused `CSS`; not my file).
- build: OK. gen:types: no diff.
- e2e `tests/e2e/partners.spec.ts`: 4 passed. The WebServer printed ECONNRESET noise; all tests passed.
- `npm run demo:reset`: done. Working tree clean (skip-worktree files untouched).

## Deviations
1. **No `legacy_id` columns** (the review's §4.6 proposed `unique (client_id, legacy_id)`). The brief expected no migration, so idempotency uses the existing unique keys and a natural key for referrals. Ceiling: two old referrals by the same partner in the same second with the same names import as one, which is in practice a double submit. Already-imported rows are never changed on a re-run.
2. **No contact is made for each partner at import** (review §4.6 step 2). `partners.contact_id` stays null. 94c's `partner_document_send` already finds or makes the contact when the agreement is sent, and an existing contact is never changed.
3. **Credit-repair-only referrals are imported but never linked to a funding deal** (EN182: program is funding only). They are counted in the output. Renan may prefer to drop them (see Decisions).
4. **Old `existing_contact` referrals keep that outcome**, so they appear in staff's "Referrals to check" claims queue (P14). If one is approved, the deal `partner_claim_decide` makes is named after the business, which is "Not recorded" for these.
5. **No "send to all active" button.** The cutover doc says to press "Send a sign-in link" on each partner. The old portal is small; a bulk button is a small later task if wanted.
6. **The import writes no audit rows** (direct service-role inserts; `private.audit` is not reachable from a script). The partners show their own created_at.

## Concerns
- A re-run after a later GoHighLevel sync does not fill in the contact on referrals that were already imported without one. The cutover doc orders the GHL import first and says to re-run the dry run if many are unmatched (before `--apply`).
- The "email already used by another partner" conflict branch and the "row does not fit" branch have no test of their own. Both only skip and list rows.
- The export command (`VACUUM INTO` on a read-only connection) was checked locally on Node 26 with a WAL-mode database: it works and gives a non-WAL copy. It has not been run on the VM (agents never touch it).
- Production run needs the live service-role key typed into Git Bash (`read -rs`, not echoed, not in history). This is Renan's action only.

## Decisions for Renan
1. Keep credit-repair-only old referrals (as built, for the record) or leave them out?
2. Want a "Send to all active partners" button on the Partners page for the cutover day?

## Steps Renan runs at cutover (full text: docs/partner-portal-cutover.md)
1. CRM, Trifecta Funding client:
   - Settings → Sync → **Start import from GoHighLevel**, and wait until it is done.
   - Funding → Partners → **Start the program** if needed.
   - Choose the partner agreement and W-9.
   - Check an email account is connected.
   - Copy the "Partners sign in at" address.
2. On the server: `ssh -i ~/.ssh/content_intel_oracle SERVER`, then `sudo systemctl disable --now partner-portal`.
3. On the server, a read-only copy:
   - `mkdir -m 700 ~/pp-export`
   - `sudo node -e "new (require('node:sqlite').DatabaseSync)('/var/lib/partner-portal/portal.db', { readOnly: true }).exec(\"VACUUM INTO '$HOME/pp-export/portal-export.db'\")"`
   - `sudo chown "$USER" ~/pp-export/portal-export.db`
   - `exit`
4. On the PC (Git Bash):
   - `mkdir -p ~/Documents/partner-portal-export`
   - `scp -i ~/.ssh/content_intel_oracle SERVER:pp-export/portal-export.db ~/Documents/partner-portal-export/portal-export.db`
   - `ssh -i ~/.ssh/content_intel_oracle SERVER 'rm -r ~/pp-export'`
5. In the CRM folder (Git Bash):
   - `export NEXT_PUBLIC_SUPABASE_URL="https://YOUR-PROJECT.supabase.co"`
   - `read -rs SUPABASE_SERVICE_ROLE_KEY && export SUPABASE_SERVICE_ROLE_KEY`, then paste the key.
   - Dry run: `npx tsx scripts/import-partner-portal.ts ~/Documents/partner-portal-export/portal-export.db --client CLIENT --target YOUR-PROJECT.supabase.co`
   - Read the counts, then run the same command with `--apply`. Running it twice is safe.
   - Close the window.
6. On the server, replace `/etc/caddy/sites/partner-portal.caddy` with `partners.trifectacreditsolutions.com { redir https://<the copied address> }`, then run `sudo systemctl reload caddy`. Check in a browser. Never run the old `deploy/setup.sh` again (it restores the old site).
7. Funding → Partners:
   - On each active partner, press **Send a sign-in link**.
   - Set **Earns commission** to Yes where it applies (everyone starts on No).
   - Send the agreement (and the W-9) from each partner's page.
8. After a week with no problems, delete `~/Documents/partner-portal-export`.

Old portal rule kept: only its code and schema were read (src/db.js, src/referrals.js consent text, deploy/setup.sh paths). `app.env`, `dev.env` and `dev.db*` were never opened, listed or queried, and the old portal and its scripts were never run.
