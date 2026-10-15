# Moving partners from the old portal to the CRM

This is the checklist for the day you switch partners from the old partner portal (partners.trifectacreditsolutions.com) to the partner
portal inside the CRM. Only you run these steps. Plan about an hour. Partners cannot send referrals between step 2 and step 7, so pick a
quiet time.

In the commands below:

- **SERVER** is the server address in `partner-portal/scripts/push-secrets.sh` (the `HOST=` line), the same one you used to set up the
  old portal. Only read that line; do not run the script (it starts the old portal again).
- **CLIENT** is the number of the Trifecta Funding client in the CRM. Open the client; it is the number after `/clients/` in the address bar.
- Run the commands in **Git Bash** on your PC, unless a step says "on the server".

## 1. Get the CRM ready (the day before is fine)

1. Open the Trifecta Funding client, then **Settings → Sync**, and run **Start import from GoHighLevel**. Wait until it says it is done.
   The import below uses it to find each old referral's contact. Referrals it cannot match are still brought over, just without a contact.
2. Open **Funding → Partners**. If the program is not started yet, press **Start the program**.
3. Under **Partner agreement and W-9**, choose the documents (or press **Add the starter documents**).
4. Check that the client has an email account connected (**Settings → Connections**). Without one, partners get no sign-in links.
5. Copy the address next to **Partners sign in at**. You need it in step 6.

## 2. Turn the old portal off (on the server)

```bash
ssh -i ~/.ssh/content_intel_oracle SERVER
sudo systemctl disable --now partner-portal
```

From now on the old portal takes no new referrals, so nothing is missed in the copy.

## 3. Make a copy of the old database (on the server)

Still signed in to the server:

```bash
mkdir -m 700 ~/pp-export
sudo node -e "new (require('node:sqlite').DatabaseSync)('/var/lib/partner-portal/portal.db', { readOnly: true }).exec(\"VACUUM INTO '$HOME/pp-export/portal-export.db'\")"
sudo chown "$USER" ~/pp-export/portal-export.db
exit
```

This only reads the old database. The copy goes into a folder only you can open.

If it fails:

- It says `File exists` or the copy cannot be made: an earlier try left the folder. Run `rm -r ~/pp-export`, then the three lines again.
- It says it cannot open the database file: run `sudo grep DB_PATH /var/lib/partner-portal/app.env` and, in the second line, put the path
  it shows in place of `/var/lib/partner-portal/portal.db`.

## 4. Bring the copy to your PC and remove it from the server

```bash
mkdir -p ~/Documents/partner-portal-export
scp -i ~/.ssh/content_intel_oracle SERVER:pp-export/portal-export.db ~/Documents/partner-portal-export/portal-export.db
ssh -i ~/.ssh/content_intel_oracle SERVER 'rm -r ~/pp-export'
```

The copy holds partners' names and emails. Keep it in that folder, and do not email it or put it in a shared drive.

## 5. Import into the CRM

Open Git Bash in the CRM folder (the one that has `scripts/import-partner-portal.ts`). The script talks to the live CRM database only
when you name it, so you type its address and key for this one window. Find both in the Supabase dashboard of the live project:
**Project Settings → API Keys** (the project URL, and the `secret` key; on the "Legacy API keys" tab it is called `service_role`).

```bash
export NEXT_PUBLIC_SUPABASE_URL="https://YOUR-PROJECT.supabase.co"
read -rs SUPABASE_SERVICE_ROLE_KEY && export SUPABASE_SERVICE_ROLE_KEY
```

After the second line, paste the key with **right-click → Paste** (or Shift+Insert; Ctrl+V does not paste in Git Bash) and press Enter. Nothing shows while you paste, and the key is not saved in your command history.

First a dry run. It writes nothing; it only says what it would do:

```bash
npx tsx scripts/import-partner-portal.ts ~/Documents/partner-portal-export/portal-export.db --client CLIENT --target YOUR-PROJECT.supabase.co
```

Read what it prints. It shows numbers and old row numbers only, never a name, email or partner code:

- **Partners: N to add.** Every partner of the old portal. Admin rows are skipped on purpose (your team signs in to the CRM, not the portal).
- **Referrals: N to add.**
- **Kept without a contact.** Old referrals whose GoHighLevel contact is not in the CRM. They still come over and show in the partner's
  list. If there are many, the GoHighLevel import in step 1 probably did not finish. Run it again, then run the dry run again.
- **For credit repair only.** Old referrals for credit repair. They come over for the record and never link to a funding deal.
- **Not imported.** Rows that do not fit the new portal, by old row number. Tell Claude the numbers if you want them looked at.

If it looks right, run the same command with `--apply` at the end:

```bash
npx tsx scripts/import-partner-portal.ts ~/Documents/partner-portal-export/portal-export.db --client CLIENT --target YOUR-PROJECT.supabase.co --apply
```

Running it twice is safe: the second run adds nothing. If it stops halfway (for example the internet drops), run it again.

When it is done, clear the key, then close the Git Bash window:

```bash
unset SUPABASE_SERVICE_ROLE_KEY NEXT_PUBLIC_SUPABASE_URL
```

Never start the app or another script in a window that still has them: it would work on the live database.

## 6. Send old addresses to the new portal (on the server)

First keep a copy of the old site file, then open it:

```bash
ssh -i ~/.ssh/content_intel_oracle SERVER
sudo cp /etc/caddy/sites/partner-portal.caddy ~/partner-portal.caddy.bak
sudo nano /etc/caddy/sites/partner-portal.caddy
```

Replace everything in the file with these lines, putting the address you copied in step 1 after `redir`. That address already starts with
`https://`; do not type it twice:

```
partners.trifectacreditsolutions.com {
	redir THE-ADDRESS-YOU-COPIED
}
```

Save (Ctrl+O, Enter, Ctrl+X). Then check the file before Caddy uses it. This Caddy also serves the other sites on that server, so only
reload when the check says `Valid configuration`:

```bash
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
exit
```

If the check shows an error, open the file again and fix the lines (or put the copy back, as in "Going back" below) before reloading.

Open partners.trifectacreditsolutions.com in your browser. It should land on the new partner sign-in page. Never run the old portal's
`deploy/setup.sh` again.

## 7. Send everyone a fresh sign-in link

Old sign-in links and sessions are not carried over, so every partner signs in fresh, with the same email as before.

1. Open **Funding → Partners**. The imported partners are there with their old codes (TP-...). Partners who were turned off in the old
   portal show as **Paused**.
2. Press **Send a sign-in link to all active partners**, then **Send the links**. Each active partner gets one link by email; paused
   partners get none. The line under the button says how many went. If it says some did not go, press it again a few minutes later.
3. If a partner should earn commission, set **Earns commission** to Yes on their page. Everyone starts on No, because the old portal
   recorded no payments.
4. Send each partner their agreement (and the W-9 if they earn commission) from their page. Nothing they signed before is carried over.

## What partners see

- A sign-in page that asks for their email. They get a link by email; it works once, for 15 minutes.
- Their partner code is the same as before.
- **My referrals** lists their old referrals. The business shows as "Not recorded", because the old portal did not ask for it. The status
  comes from the deal in the CRM; a referral with no deal shows "Received".
- **Documents**: the agreement (and the W-9) to sign.
- New referrals go straight into the CRM, not into GoHighLevel.

## What the import does not do

- It writes no consent. The old checkbox was the partner's word, not the business owner's own confirmation, so no one is marked as agreeing
  to marketing. You may still call them by hand.
- It sends no email, alert or workflow. Old referrals are history, not new leads.
- Referrals that were for credit repair only come over for the record, marked "Credit repair (old portal)", and are never linked to a
  funding deal. Those the old portal marked as "already a contact" come in as already decided (no credit), so they never show under
  **Referrals to check**.
- Other old referrals that the old portal marked as "already a contact" get no deal yet. They show under **Referrals to check** on the
  Partners page. Choose **Give credit** or **No credit** for each when you have time.
- Staff see "Confirmation email not sent" on imported referrals. That is expected: the old portal never asked the owner to confirm.

## When it is all done

After a week with no problems, delete `~/Documents/partner-portal-export` on your PC, and `~/partner-portal.caddy.bak` on the server.

## Going back (only if the new portal cannot be used)

On the server, put the old site file back, check it, reload Caddy and start the old portal:

```bash
ssh -i ~/.ssh/content_intel_oracle SERVER
sudo cp ~/partner-portal.caddy.bak /etc/caddy/sites/partner-portal.caddy
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
sudo systemctl enable --now partner-portal
exit
```

Referrals sent in the new portal meanwhile stay in the CRM; the old portal does not know them.
