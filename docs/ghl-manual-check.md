# GHL manual check

A checklist for the one check that no automated test can do: the sync against a real GoHighLevel sub-account. Renan runs it, with a GHL **test** sub-account. The code was written from GHL's documentation and its OpenAPI file; every item in section 7 is something the documentation did not settle, so the answer is only known once GHL itself has answered.

Do not use a sub-account that holds real customers, and do not paste the token anywhere except the app's GHL screen (and the hidden prompt of the one optional command in section 7, item 10). Nothing here needs the token in a file, a command line or a chat.

Estimated time: about 90 minutes, most of it waiting for worker runs.

## 1. Prepare GHL

1. Make (or pick) a test sub-account. Note its **Location ID** (Settings, Business Profile, or the `/location/<id>/` part of the address bar).
2. Settings, Private Integrations, create a new integration named `CRM sync test`. Tick these scopes (the labels may differ a little; the ids are what matter):
   - `locations.readonly` (read the location, checks the token)
   - `locations/customFields.readonly` and `locations/customFields.write`
   - `contacts.readonly` and `contacts.write` (contacts, tags, tasks, notes)
   - `opportunities.readonly` and `opportunities.write` (pipelines and deals)
3. Copy the token when GHL shows it. It is shown once.
4. If a later call answers 401 or 403 for a scope that is missing, write the endpoint and the scope in section 8 and add the scope in GHL.

## 2. Prepare the app (local only)

1. `npx supabase start`, then `npm run dev`. In `.env.local` leave `GHL_BASE_URL` empty (the real GHL address) and set `WORKER_SECRET` to any long random value. Restart `npm run dev` after changing it.
2. Make a test client with a pack (for example HVAC) and enter test data by hand or by CSV import:
   - at least 120 contacts, so the import has a second page (GHL pages by 100); the first 3 with name, email, phone, source and two tags; one with only a phone; one with only an email; one whose name has an accent and an emoji; one company
   - one custom field of each type the pack or you add: text, number, money, date, dropdown, multi-select, boolean, phone
   - a pipeline with 3 stages, two deals on different contacts (one open with a value, one won), one task with a due date, one done task, two notes
3. Before you start, write down: contacts N, deals N, tasks N, notes N. The checks below compare against these.

## 3. Connect

1. Client, Settings, **GHL**. Enter the Location ID and the token, press **Save connection**.
2. Expect: "Connected to <the sub-account's name>", badge **Connected**, the token field empty. Reload: the token is not shown.
3. Try a wrong token once (change one character): expect "GHL rejected this token", the connection unchanged. Then save the right one again.

## 4. Running the worker by hand

The cron job is not needed locally. After a job is queued, run this as often as the job needs (each call works for about 35 seconds):

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/worker -Headers @{ Authorization = "Bearer <WORKER_SECRET>" }
```

It answers `{ processed: N }`. Reload **Sync** between calls; the job is **Done** when it says so. Calling without the header must answer 401.

## 5. Export, contacts only, twice

1. Sync, **Start export to GHL**, Contacts only. Run the worker until **Done**.
2. In GHL check: every local contact exists once, with first name, last name, email, phone, source, tags and custom field values; the custom fields were created with the right type (a dropdown has its choices, a boolean has Yes and No). Write the counts of the job next to your list from section 2.3.
3. Start the same export again (nothing changed). Expect no new contacts in GHL (the count stays), and the job's counts say updated or matched, not created.
4. Change a contact's phone and a custom value locally, export again: the same GHL contact changes, no second one appears.

## 6. Export, full, twice, and the import twice

1. Start a **Full** export. Check in GHL: the pipeline with its stages in order; both deals under the right contact, stage, value and status; the task (due date, done or not) and the notes. Run it again: no duplicates anywhere.
2. Import: make a second client in the app, connect it to the same sub-account, and start an import, Contacts only. Expect the contacts of the sub-account, once each. Run the import again: no duplicates, counts say matched or skipped. Then a **Full** import, twice.
3. In GHL, before the import, add by hand: a contact with Do Not Disturb switched on for SMS only, a contact with a tag and a custom field value, a deal, a task and a note on one contact. They must arrive (section 7, item 7 covers the Do Not Disturb result).
4. Open the job's errors on the Sync screen after every run. Each error is a record the sync could not handle; copy the message into section 8. They contain no names or emails.

## 7. What the documentation did not settle

For each item: what the code assumes, how to see the answer, and what a wrong assumption looks like.

| # | Item | The code assumes | How to check | A wrong assumption shows as |
|---|------|------------------|--------------|-----------------------------|
| 1 | Custom field value name | On the way in (create, update) a value is `{ id, fieldValue }`; on the way out it is `{ id, value }`. The old API used `field_value`. | Section 5.2: the custom values exist in GHL after the export. Section 6.3: the values arrive after the import. | Contacts exist but their custom fields are empty in GHL, or empty locally after the import. |
| 2 | `options` on create custom field | A dropdown or multi-select is created with `options: [...]`; GHL returns them as `picklistOptions`. | After the export open the custom field in GHL. | A dropdown field with no choices, or a 422 error naming `options`. |
| 3 | Contact search body and paging | `POST /contacts/search { locationId, pageLimit, searchAfter }`; the next page's `searchAfter` is the last contact's `searchAfter` array. | The import of 120+ contacts: count them locally. | Only 100 contacts arrive, the same page twice, or the job stops with "pagination did not advance" or "no pagination cursor". |
| 4 | Deal search parameters | `GET /opportunities/search?locationId=&contactId=&status=all` and `contactId` really filters. | Full export twice with two deals on two contacts. | A deal appears under the wrong contact, or twice. If `contactId` is ignored the export could attach a deal to a contact that does not own it. |
| 5 | Status for a missing record | Reading or updating a record that was deleted answers 404. | Delete a contact, then a deal, then a task, then a note in GHL by hand (one per run); export again. | The error list says "GHL answered 404 to an update but the record still exists" for a record you deleted, or a different status; or a duplicate is made. Expected: "Deleted in GHL; it will be recreated on the next run", and the next run recreates it. |
| 6 | Date and choice value shapes | A DATE value is sent as `YYYY-MM-DD`; a multi-select value is a list of strings; a boolean is "Yes" or "No". On the way in, GHL's own shapes are read back. | A date, a multi-select and a boolean field on a contact, exported, then imported into the second client. | A date a day off or in another format, a multi-select that arrives as one joined string, a boolean that arrives as text. |
| 7 | Do Not Disturb casing | A contact's `dnd` is true, or `dndSettings.SMS|Email|Call.status` is `"active"`. | The contact with SMS Do Not Disturb (section 6.3): after the import its SMS consent is revoked and the others are not. | The contact arrives with no revoked consent, or with all channels revoked. |
| 8 | Update contact without `companyName` | `PUT /contacts/:id` is accepted without `companyName` (and `locationId`); a company change is not sent. | Change the contact's company locally and export again. | A 422 naming a property, or the company in GHL changed (it should stay as it was). |
| 9 | Update deal without `contactId`, `pipelineId` | `PUT /opportunities/:id` is accepted with `pipelineStageId`, `name`, `status`, `monetaryValue` and no contact. | Change a deal's stage and value locally, export again. | A 400 or 422 asking for `pipelineId` or `contactId`, or the stage not moving. |
| 10 | Task and note under another contact | `GET /contacts/<A>/tasks/<task of B>` answers 404 (and the same for notes), so a task moved to another contact is not mistaken for existing. | Move a task to another contact locally, export again; then ask GHL directly (see below). | The task is updated under the old contact, or exported twice. |
| 11 | The `Version` header | Every call sends `Version: v3` (`GHL_API_VERSION` in `src/lib/ghl/types.ts`). GHL's older documentation uses `2021-07-28`. | Section 3: the very first save of the connection. | Every call answers 400, 401 or 404 with a message about the version, even with a right token. |

For item 10, GHL can be asked directly. Run this yourself in Windows PowerShell 5.1 (the blue one that comes with Windows). It asks for the token at a hidden prompt, so the token is never on the command line, in the shell history or in a file; it is held in memory for the length of the script and read nowhere else. It prints the status only (a 404 raises an error in PowerShell 5.1, which the script catches):

```powershell
$secure = Read-Host "GHL test token" -AsSecureString
$token = [System.Net.NetworkCredential]::new("", $secure).Password
try {
  $response = Invoke-WebRequest -UseBasicParsing -Headers @{ Authorization = "Bearer $token"; Version = "v3" } `
    -Uri "https://services.leadconnectorhq.com/contacts/<contact A id>/tasks/<task of contact B id>"
  "Status: $([int]$response.StatusCode)"
} catch {
  $code = $_.Exception.Response.StatusCode
  if ($code) { "Status: $([int]$code) ($code)" } else { "No answer from GHL" }
}
$token = $null
$secure.Dispose()
```

Expected: `Status: 404 (NotFound)`. Replace the two ids with the ids you copied from GHL (a contact, and a task that belongs to a different contact); they are not secret. Then close the window. If you would rather not use a prompt at all, skip this check: the export screen's result for the moved task (the row above) already shows what the app saw.

Also look at, and write down: the known issues the export screen lists. Does GHL drop gender and additional emails? Does a deal moved to another contact stay on the old one? Does GHL refuse or merge contacts that share an email or phone?

## 8. Where the results go

Copy this table into a note, fill it in, and send it to the controller session with the job counts from each run. Do not paste tokens, emails or names.

| Item | Result (matches / differs) | What GHL answered | Date |
|------|----------------------------|-------------------|------|
| 1 to 11 | | | |
| Missing scope (endpoint, scope) | | | |
| Errors from the job lists | | | |

Anything that differs is a bug in `src/lib/ghl/client.ts` or the phase that uses it. Do not edit data in the app to work around it; send the answer so the code is fixed.

## 9. Clean up

1. Delete the test records in GHL (or the whole test sub-account).
2. In GHL, delete the `CRM sync test` Private Integration, so its token stops working.
3. In the app, delete the test clients (their stored tokens are deleted with them).
4. Remove `WORKER_SECRET` from `.env.local` if you do not need it.
