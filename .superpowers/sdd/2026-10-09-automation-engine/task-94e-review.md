# Task 94e review: partner portal import and cutover

Commit 1c01aad3 on 23132151 (feat/lane2d). Read-only review: no tests run, no database touched. The old portal's `app.env`, `dev.env` and `dev.db*` were not opened; only its source was read (src/db.js, src/referrals.js, src/config.js, deploy/setup.sh, scripts/push-secrets.sh).

**Verdict: Changes needed.** No Critical. Six Important (one is EN222's ruled button), seven Minor.

## Acceptance (partner-portal-review.md, 94e)

| # | Check | Result |
|---|---|---|
| 1 | Dry run writes nothing | Proven. Every insert is under `if (apply)` (import-partner-portal.ts:134, 140, 201); the integration test counts partners, people, referrals and consents before and after. |
| 2 | `--apply` twice adds nothing | Proven for an untouched database (test "a second time adds nothing"). Not true once staff change a person's email: see I1. |
| 3 | No email, name or code in the output | Proven. `formatReport` prints counts and old row ids; `dbError` prints the code and the step, never the text; `main` prints `e.message` only, and no thrown message carries a value. The test checks names, emails in any case, `TP-\d{4}` and `@` on every run. |
| 4 | Admin rows skipped | Proven (`is_admin` check at :113; test checks the admin's email is not a person). |
| 5 | Unmatched referral kept with no contact, listed by old id | Proven (:183, :234; test checks referral 22). |
| 6 | Old TP codes kept | Proven (:135; test). New partners get `P-` codes (fix_round.sql:67), so an old `TP-` code cannot collide with one made in the CRM. |

## Checked and sound

- **Non-local refusal.** `serviceClient()` only loads `.env.local` (which never overrides the environment) and builds a client with no request; `targetProblem` then runs before `readOldPortal` and before any query (:250-253). The client and the check use the same `process.env` value and the same WHATWG parser as `fetch`, so no parsing gap. `isLocalUrl` compares the exact hostname: `localhost.evil.com`, `localhost.` (trailing dot), `localhost@evil.com`, `[::ffff:127.0.0.1]` are refused; `LOCALHOST`, `[0:0:0:0:0:0:0:1]`, `127.1` normalise to real loopback names. `--target` must equal `new URL(url).host` exactly (an upper-case or `https://` target is refused: safe side). A local URL with a `--target` is refused, so forgetting the `export` of the live URL while passing `--target` stops the run.
- **SQL injection.** SQLite reads are two fixed statements with no input. Every Supabase call goes through postgrest-js filters (`eq`/`in`), which encode values; `in` lists are numbers or the program's own keys. No string-built SQL.
- **Consent (EN210).** `owner_consent_at` null, no `confirm_hash`, no `consents` rows (tested). Version `v1` and the old text's hash are kept; the hash matches the old portal's text exactly (src/referrals.js:7). No trigger on `referrals` emits events; the referral path's `engine_emit` lives in `partner_referral_submit`, which the import does not call. No resend path for the owner email exists, so an imported referral is never mailed.
- **EN212b / EN182.** `earns_commission = false`; no agreement or W-9 state; the program kind is funding only.
- **Old schema fit.** Old `created_at` is `%Y-%m-%dT%H:%M:%SZ` (db.js:14, 49), so `Date.parse` reads UTC; old emails are unique `COLLATE NOCASE`, so lower-casing cannot merge two old partners.
- **Export copy.** `VACUUM INTO` works on a read-only connection and includes any WAL content; the service is stopped first; the source path matches setup.sh's `DB_PATH`; a missing file fails loudly instead of creating an empty one. The copy lands in a 700 folder and is removed from the server after `scp`. `$HOME` expands in Renan's shell before `sudo`, so the copy goes to his folder. `sudo node` works because setup.sh found node on root's PATH (setup.sh:18).
- **Key handling.** `read -rs ... && export` is not echoed and the key is not in history. See M1 for the clearing step.

## Important

**I1. A re-run gives a sign-in back to an email staff changed.** import-partner-portal.ts:124-142. The person is looked up by the old email only; when the partner already exists and that email is not found, the person is inserted again.
Scenario: TP-0417 imported with `zeb@old.com`. The partner asks staff to change the sign-in to `zeb@new.com` (partner_user_save, fix_round.sql:100). Later Renan re-runs `--apply` (the doc says "Running it twice is safe", and concern 1 invites a re-run after a GHL sync). `zeb@old.com` is not found, so a second person with the old address is added to TP-0417: a mailbox the partner gave up can sign in and see the partner's referrals and commission.
Fix: add a person only when this run added the partner, or when the partner has no person at all (that still resumes a run that stopped between the two inserts). Integration test: change the person's email, re-run, no person added.

**I2. Imported "already a contact" referrals get a deal before the claim is decided; approving then makes a duplicate deal.** import-partner-portal.ts:185-198 picks a deal for every non-credit referral, whatever the outcome. The new portal never does this: `partner_referral_submit` inserts `existing_contact` referrals with no deal (fix_round.sql:216-221), and `partner_claim_decide` links one only on approval.
Scenario A (approve): an imported `existing_contact` referral holds deal D. Staff press **Give credit**. `partner_claim_decide` looks for an open deal "that no referral holds" (fix_round.sql:293-296); D is held by this same referral, so it is skipped and a new deal named "Not recorded" is created in the first stage, then `opportunity_id` is overwritten (:307). The contact now has a duplicate empty deal and D loses its partner link.
Scenario B (before decision): `partner_referrals_list` computes the partner's word from `opportunity_id` regardless of outcome (partner_referrals.sql:346), so the partner sees D's stage for a claim staff have not accepted. The old portal deliberately showed only "Received" for these (old db.js:44-45).
Fix: no deal for `outcome = 'existing_contact'` (contact still linked). Test with a funding-interest `existing_contact` row whose contact has an open deal.

**I3. Credit-repair-only referrals lose the one fact that makes them credit-only, and the claims queue can still link them to a funding deal (EN222).** EN222: "data kept, never linked to a funding deal". :186 only counts them; the row stores `purpose` "Not sure yet" (:212), so after import nobody can tell which referrals were for credit repair (staff pages do not show purpose either). And a credit-only row with `outcome = 'existing_contact'` lands in **Referrals to check**; **Give credit** runs `partner_claim_decide`, which links the contact's open funding deal or makes one. The test fixture has exactly this row (referral 23: credit, existing_contact, contact B with open funding deal B): one click by staff links deal B and, once Earns commission is Yes, a commission can follow.
Fix (no migration): store the interest in a field staff can read, e.g. `purpose` "Credit repair (old portal)" (fits the 60-character, no-`<>` check), and import credit-only `existing_contact` rows already decided as `claim_declined` with `decided_at` = the import time, so they never enter the queue. Say both in the doc's "What the import does not do". Test: referral 23 is not in the claims queue and its purpose says credit repair.

**I4. The Caddy redirect line produces `https://https://...`.** docs/partner-portal-cutover.md:103. The copied "Partners sign in at" address is already a full URL (`appUrl(partnerPath(code, "/sign-in"))`, partners/page.tsx:114; app-url.ts:9 returns `APP_URL` with its scheme). `redir https://THE-ADDRESS-YOU-COPIED` sends browsers to `https://https://app.../partners/.../sign-in`, which fails. Renan finds out mid-cutover with the old portal already off.
Fix: `redir THE-ADDRESS-YOU-COPIED` (it starts with https://), and say so.

**I5. The Caddy step has no backup and no check, and the rollback text contradicts itself and the brief.** Doc lines 94-112 and 146-149.
- No copy of the old file is kept, and `systemctl reload caddy` runs without `caddy validate`. setup.sh validates before reloading (setup.sh:89) for a reason: this Caddy serves the other apps on the Content Intel VM. A typo leaves the running config in place (old file, now a 502), and on the next Caddy restart or VM reboot Caddy refuses to start, taking every site on that VM down.
- Line 115 says never run `deploy/setup.sh` again; line 149 gives running it as the way back. The brief says never re-run setup.sh. It also needs the extracted source folder on the server, runs the old tests, re-syncs `/opt/partner-portal` and rewrites the systemd unit.
Fix: before editing, `sudo cp /etc/caddy/sites/partner-portal.caddy ~/partner-portal.caddy.bak`; after editing, `sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile` then reload. Rollback: copy the backup back, validate, reload, `sudo systemctl enable --now partner-portal`. Remove the setup.sh rollback sentence.

**I6. EN222: "Send a sign-in link to all active partners" button.** Ruled into this fix round (deviation 5 overruled). Owners and admins only, one confirm, the same rate limits and at most one link per partner (the 3-live-links rule applies per person), no partner data in the result text. Update doc step 7.2 to use it.

## Minor

**M1. Clear the key explicitly.** Doc :90 relies on closing the window. If Renan keeps it open and runs `npm run dev` or another script there, the environment beats `.env.local` (`process.loadEnvFile` never overrides), so the local app talks to the live database with the service-role key. Add `unset SUPABASE_SERVICE_ROLE_KEY NEXT_PUBLIC_SUPABASE_URL` as the last command, then close the window.

**M2. Pasting and finding the key.** Doc :59-66. In Git Bash, Ctrl+V does not paste (with `read -s` it becomes a control character); say "right-click → Paste, or Shift+Insert". The current dashboard lists keys under **Project Settings → API Keys** (the `secret` key, or `service_role` under the legacy tab); name both.

**M3. Error lines without a code are unhelpful.** :91. A network failure gives `code: ""`, printed as "database error  while ..."; a wrong key gives an auth code with no hint. Print "unknown" for an empty code and add "check the address and the key" to the message. Still no error text.

**M4. Tests.** Report concern 2: the "email already used by another partner" branch (:126-129) and the "does not fit" branches (:120, :156) have no test; one fixture row each. The test title "refused before anything is read" (partner-import.test.ts:130) is wrong for the unknown-client case (the old file is read first); retitle.

**M5. Staff see "Confirmation email not sent" on every imported referral.** consentWords, partners/[partnerId]/page.tsx:265. It reads like a failure. Either a doc line under "What the import does not do", or (smaller UI change) "From the old portal: no confirmation asked" when `consent_version = 'v1'`.

**M6. `push-secrets.sh` starts the old portal.** Doc :9 sends Renan to that file for the server address; the script ends with `sudo systemctl restart partner-portal` (push-secrets.sh:24), which starts a disabled service. Add "only read the HOST= line; do not run it".

**M7. If the copy step fails.** Doc :38. Add one line: if it says it cannot open the file, run `sudo grep DB_PATH /var/lib/partner-portal/app.env` and use that path (setup.sh's default is the one in the command; Renan may have changed it). And if `~/pp-export` already exists from an earlier try, remove it first (`VACUUM INTO` refuses an existing file).

## Deviations and concerns: rulings

- Deviation 1 (no `legacy_id`, natural key for referrals): **accept**. Ceiling (same partner, same second, same names import as one) is a double submit in practice and is written in the header.
- Deviation 2 (no contact per partner at import): **accept**; 94c's agreement send finds or makes it.
- Deviation 3 (credit-only kept, never linked): **accept per EN222**, with I3 so the link stays impossible and the fact is kept.
- Deviation 4 (old `existing_contact` keep their outcome): **accept the outcome**, but **change** the deal linking (I2).
- Deviation 5 (no bulk button): **overruled by EN222** (I6).
- Deviation 6 (no audit rows): **accept**. The rows carry their created_at; the run is Renan's own one-off.
- Concern 1 (a re-run does not fill contacts on referrals already imported): **accept**; the doc orders the GHL import first and the dry run catches it. I1 must land before re-runs are advertised as safe.
- Concern 2 (two branches untested): **fix** (M4).
- Concern 3 (export not run on the VM): **accept**; checked locally on a WAL database, the command is read-only, and M7 covers the likely failure.
- Concern 4 (live key typed by Renan): **accept**, with M1 and M2.

Plain words: the doc is plain and in order. The `VACUUM INTO` line is opaque but is copy-and-paste with a sentence saying it only reads.

## Fix round

1. I1: add a person only for a partner this run added or one with no person; test.
2. I2: no deal for `existing_contact` referrals; test.
3. I3: keep the credit-repair interest readable (purpose) and import credit-only `existing_contact` rows as `claim_declined`; doc; test.
4. I4: `redir THE-ADDRESS-YOU-COPIED`.
5. I5: Caddy backup, `caddy validate`, and a rollback without setup.sh.
6. I6 (EN222): "Send a sign-in link to all active partners" button (owners/admins, one confirm, same limits, one link per partner); doc step 7.
7. M1, M2, M3, M4, M6, M7 (small, same files).

Carry → Task 92: M5.
