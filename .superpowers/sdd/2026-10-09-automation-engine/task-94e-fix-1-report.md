# Task 94e fix round 1 report

**Status: DONE**

All of I1–I6 and M1, M2, M3, M4, M6, M7 are fixed. The full gate passed. No migration and no new dependency.

Branch feat/lane2d (lane-2 checkout), on 1c01aad3. Commits:
- **7f967327** fix(partners): import re-run, existing-contact deals, credit-repair referrals, error lines (I1, I2, I3, M3, M4)
- **556e238b** feat(partners): "Send a sign-in link to all active partners" (I6, EN222). This commit also fixes a type error in the import test that 7f967327 committed: the baseline counts variable is now typed.
- **4a3b3909** docs(partners): cutover checklist fixes (I3, I4, I5, I6, M1, M2, M6, M7)

## What changed, by finding
- **I1 (re-run gave a changed email its sign-in back)**, in `scripts/import-partner-portal.ts`. A person is added only in two cases:
  - with a partner this run adds;
  - for an existing partner that has no person at all (a run that stopped between the two inserts).
  Otherwise the partner's existing person is used for its referrals.
  Test: staff change TP-0417's email, the second `--apply` adds no one, and that partner's only person keeps the new email.
- **I2 (deal linked before the claim was decided).** Only referrals with outcome `created` get a deal. Old `existing_contact` referrals keep their contact, get no deal, and wait in the claims queue.
  Test: a funding `existing_contact` referral whose contact (matched through a `contact_alias` row) has an open funding deal gets no deal, has `decided_at` null, and is the only row in the queue.
- **I3 (credit-repair-only referrals).**
  - Their purpose is "Credit repair (old portal)".
  - A credit-only `existing_contact` referral comes in as `claim_declined`, with `decided_at` set to the import time and `decided_by` null. It never enters the queue and is never linked to a deal.
  - The output line says so. The doc's "What the import does not do" explains it.
  - Test: old referral 23 (credit-only, contact B with an open funding deal) checks all of the above.
- **I4 (Caddy line made `https://https://`).** The doc now says `redir THE-ADDRESS-YOU-COPIED` and notes that the address already starts with `https://`.
- **I5 (Caddy safety and rollback).**
  - Step 6 copies the old site file to `~/partner-portal.caddy.bak` before editing.
  - It runs `sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile` before the reload, and says to reload only on `Valid configuration`.
  - The `setup.sh` rollback sentence is gone. A new "Going back" section restores the backup, validates, reloads, and runs `systemctl enable --now partner-portal`.
- **I6 (EN222 send-to-all button).** New server action `sendAllPartnerSignInLinks` in `src/lib/actions/partners.ts`.
  - It checks owner or admin first (`requireClientAdmin`).
  - With no email account connected it issues nothing and returns `noSender`.
  - For each active partner it sends one link, to the lowest-id person.
  - It goes through the same `partner_link_issue`, so the same limits apply: paused partners (PD002) get none, and people who already have 3 live links (PD007) are counted and get none.
  - The answer is counts only: `{sent, limited, failed, noSender}`.
  - The single-send path now shares `issueAndMail` and keeps its old messages.
  - The page uses a new component, `SendAllLinks`, in `partner-forms.tsx`, shown above the Partners table for owners and admins when at least one partner is active.
    - Button: "Send a sign-in link to all active partners".
    - One confirm: "Email a sign-in link to all N active partners? Each link works once, for 15 minutes." with "Send the links" and "Cancel".
    - Focus goes to "Send the links" when the question opens, and back to the button on Escape, Cancel, or when the send finishes.
    - A status line reads, for example, "Sent 2 sign-in links." It may add "1 partner already had 3 links that still work, so got no new one." or "N emails did not go. Try again in a few minutes."
  - Doc step 7.2 now uses this button.
  - ponytail: the emails go one after another inside the request; a background job only if a program reaches hundreds of active partners.
- **M1.** After the import the doc runs `unset SUPABASE_SERVICE_ROLE_KEY NEXT_PUBLIC_SUPABASE_URL`, then says to close the window and never run the app in a window that still holds them.
- **M2.** The key is found under Project Settings → API Keys (`secret`, or `service_role` on the legacy tab). The doc says to paste with right-click → Paste or Shift+Insert, because Ctrl+V does not paste in Git Bash.
- **M3.** An empty error code now prints "unknown", and every database error line adds "Check the address and the key." It still never prints the error text.
- **M4.**
  - New fixture rows cover both untested branches: old partner 11, whose email already signs in for a CRM partner (P-0001), and old partner 12, with a control character in its name. Both are listed as not imported, and partner 11's referral 26 is listed as an orphan.
  - Old referral 27, named `<b>Bold`, is listed as not imported.
  - The first test is retitled to say what it does.
- **M6.** The doc says to read only the `HOST=` line of `push-secrets.sh` and never run it.
- **M7.** The doc says what to do when the copy fails:
  - The folder already exists: `rm -r ~/pp-export`, then the three lines again.
  - The database file cannot be opened: `sudo grep DB_PATH /var/lib/partner-portal/app.env`, and use the path it shows.
- **M5 (carried to Task 92).** Only a doc line was added: staff will see "Confirmation email not sent" on imported referrals, and that is expected. The UI is unchanged.

## Files
- `scripts/import-partner-portal.ts`
- `tests/integration/partner-import.test.ts`
- `src/lib/actions/partners.ts`
- `src/components/funding/partner-forms.tsx`
- `src/app/(app)/clients/[clientId]/funding/partners/page.tsx`
- `tests/integration/partner-portal.test.ts`
- `tests/e2e/partners.spec.ts`
- `docs/partner-portal-cutover.md`

## Screenshots
In `LEDGER\design\built\94e\`: `send-all-confirm-1440.png`, `send-all-done-1440.png`, `send-all-confirm-390.png`, `send-all-done-390.png`. The e2e spec makes them; the originals are in the untracked `docs/screenshots/partners-94e/`.

## Tests
- **Seen failing first.** I ran the updated `partner-import.test.ts` against the 1c01aad3 script: 2 failed (the `--apply` test on I3 outcome and purpose; the second-run test on I1, with 4 people instead of 3) and 3 passed. With the fix: 5 of 5 passed.
- **Written after the code.** The send-to-all integration and e2e tests were written after the action, and both passed on their first run.
- **Send-to-all integration test** (new, in `partner-portal.test.ts`):
  - staff are refused;
  - with Dana and B active, C paused and D holding 3 live links, the answer is `{sent: 2, limited: 1, failed: 0, noSender: false}`;
  - emails go to Dana and B only;
  - live links per person end as 1, 1, 0, 3;
  - the answer contains no `@` and no names.
- **Send-to-all e2e test** (new, test 5): one confirm, focus back after Escape and after sending, "Sent 2 sign-in links.", the paused partner gets no email, axe passes, it fits 390 px, and the four screenshots are saved.
- **pgTAP:** no database change, so no new pgTAP. The limits the action relies on are already covered in `supabase/tests/partner_portal.test.sql`: 3 live links and PD007 (lines 165–172), paused partner PD002 (line 204).
- **Gate, all passed:**
  - `npm run test:db`: 112 files, 5542 tests, PASS
  - Unit: 215 files, 5089 tests passed
  - Integration: 60 files, 552 tests passed (was 551, plus the send-to-all test)
  - typecheck: clean
  - lint: 0 errors and 1 warning. The warning predates this task (`.superpowers/.../mock-src/partners.mjs`, unused `CSS`).
  - build: OK
  - gen:types: no diff
  - e2e `partners.spec.ts`: 5 passed
  - `npm run demo:reset`: done. Working tree clean.

## Deviations
- No new pgTAP, because there is no database change (see Tests).
- Send-to-all reads the active partners with the staff member's own session, so RLS applies. Links are issued by the service role through `partner_link_issue`, as with a single send.
- M5 got a doc line only; the UI change stays with Task 92.

## Concerns
- When some emails fail, staff cannot see which partners missed out, because the answer names no one. Pressing the button again resends to everyone, capped at 3 live links per person.
- After the I1 change, referrals of an existing partner whose email changed are tied to that partner's current person.

## Steps Renan runs at cutover
These replace the steps in task-94e-report.md. Full text: `docs/partner-portal-cutover.md`.
1. **In the CRM, Trifecta Funding client:**
   - Settings → Sync → **Start import from GoHighLevel**, and wait until it is done.
   - Funding → Partners → **Start the program** if needed.
   - Choose the agreement and W-9.
   - Check that an email account is connected.
   - Copy the "Partners sign in at" address.
2. **Turn the old portal off.** On the server: `ssh -i ~/.ssh/content_intel_oracle SERVER`, then `sudo systemctl disable --now partner-portal`. SERVER is the `HOST=` line of `push-secrets.sh`; read it, never run that script.
3. **Make a read-only copy on the server:**
   - `mkdir -m 700 ~/pp-export`
   - `sudo node -e "new (require('node:sqlite').DatabaseSync)('/var/lib/partner-portal/portal.db', { readOnly: true }).exec(\"VACUUM INTO '$HOME/pp-export/portal-export.db'\")"`
   - `sudo chown "$USER" ~/pp-export/portal-export.db`
   - `exit`
   - If the folder already exists, run `rm -r ~/pp-export` first. If the database file cannot be opened, `sudo grep DB_PATH /var/lib/partner-portal/app.env` gives the path to use.
4. **Bring the copy to the PC (Git Bash):**
   - `mkdir -p ~/Documents/partner-portal-export`
   - `scp -i ~/.ssh/content_intel_oracle SERVER:pp-export/portal-export.db ~/Documents/partner-portal-export/portal-export.db`
   - `ssh -i ~/.ssh/content_intel_oracle SERVER 'rm -r ~/pp-export'`
5. **Import, in the CRM folder (Git Bash):**
   - `export NEXT_PUBLIC_SUPABASE_URL="https://YOUR-PROJECT.supabase.co"`
   - `read -rs SUPABASE_SERVICE_ROLE_KEY && export SUPABASE_SERVICE_ROLE_KEY`, then paste the `secret` key with right-click → Paste and press Enter.
   - Dry run: `npx tsx scripts/import-partner-portal.ts ~/Documents/partner-portal-export/portal-export.db --client CLIENT --target YOUR-PROJECT.supabase.co`
   - Read the counts, then run the same command with `--apply`.
   - `unset SUPABASE_SERVICE_ROLE_KEY NEXT_PUBLIC_SUPABASE_URL`, then close the window.
6. **Redirect the old address (on the server):**
   - `sudo cp /etc/caddy/sites/partner-portal.caddy ~/partner-portal.caddy.bak`
   - `sudo nano /etc/caddy/sites/partner-portal.caddy`, and replace its contents with `partners.trifectacreditsolutions.com { redir THE-ADDRESS-YOU-COPIED }` (the address as copied, already starting with https://).
   - `sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile`; only on `Valid configuration`, `sudo systemctl reload caddy`.
   - Check the old address in a browser. Never run `deploy/setup.sh` again.
7. **Funding → Partners:**
   - Press **Send a sign-in link to all active partners**, then **Send the links**.
   - Set **Earns commission** to Yes where it applies.
   - Send the agreements (and W-9s) from each partner's page.
8. **After a week with no problems,** delete `~/Documents/partner-portal-export` on the PC and `~/partner-portal.caddy.bak` on the server.
9. **Going back**, only if needed (on the server):
   - `sudo cp ~/partner-portal.caddy.bak /etc/caddy/sites/partner-portal.caddy`
   - `sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile`
   - `sudo systemctl reload caddy`
   - `sudo systemctl enable --now partner-portal`

Old portal rule kept: no file of the old portal was read in this round, `app.env`, `dev.env` and `dev.db*` were never touched, and nothing from it was run.
