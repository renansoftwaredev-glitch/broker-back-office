# QA-2 agent 2, sec-input: injection and untrusted input (OWASP A03, A10)

Saved by the controller from the agent's hand-back (the harness refused the agent's write).

**Target:** the production build of release/r8 (a5d1de2f) on http://localhost:3300 and its local stack (573xx), 2026-11-11.

**Own records only:**
- agency `e2e-qa2-input-agency`;
- its owner `e2e-qa2-input-owner@example.com`, made with `addMemberToAgency` and `enrollTotp` and signed in with `loginWithMfa`;
- client "E2E QA2 Input", made in the UI.

All of these were removed at the end; the SQL check is at the bottom.

**Payloads:** each one only sets a marker on the page (`data-qa2` on `<html>` or `window.qa2`) or carries `data-qa2inj`. None calls out.

**SSRF setup:** a listener of ours on 127.0.0.1:80 and :443, plus a stubbed DNS answer. No third party was contacted.

## Summary

| Severity | Count | Findings |
| --- | --- | --- |
| Critical | 0 | |
| High | 0 | |
| Medium | 1 | SI1 (High once an outreach mailbox is live, if Gmail delivers a large HTML body inline) |
| Low | 2 | SI2, SI3 |
| Info | 4 | SI4, SI5, SI6, SI7 |

What held (each was tried; details are in the table at the end):
- **SQL injection:** none found.
  - The 4 live functions with dynamic SQL all use `format()` with `%I`/`%L` and allow-lists.
  - 10 crafted segment filters, run as a member, were all refused or matched nothing.
  - PostgREST filter text is stripped.
- **Stored or reflected XSS:** none found.
  - 34 page loads: 31 signed-in pages, 3 public pages, plus the palette. No payload ran and none became an element.
  - React escapes everything, there is no `dangerouslySetInnerHTML` in `src`, and React 19 blocks `javascript:` links.
  - URL columns have https-only checks in the database.
- **Hand-written HTML, TwiML and ICS:** `/u`, `/pay`, the signing page, TwiML and ICS all escape their values.
- **CSV exports:** every cell that starts with `=`, `+`, `-`, `@`, tab or CR gets a leading `'`.
- **Templates:** no `{{...}}` value is expanded a second time.
- **Open redirects:** none found.
- **SSRF:** every outbound fetch of a user URL goes through the address guard. It refused 29 of 30 internal targets before opening a socket; the exception was a Teredo address (SI4), which found no route. It also refused both redirect tricks. Our listener saw 0 connections.
- **Uploads:** typed and named by the server.
- **Email headers:** CR/LF, second addresses and overrides of the sender's own headers are refused.

---

## SI1 (Medium): untrusted email HTML is turned into text with quadratic regexes

This is a CPU denial of service, and on the outreach side it can wedge reply reading.

**Where.** Three HTML-to-text helpers use two kinds of regex:
- Tag stripping: `/<[^>]*>/g` (or `+`).
- Block removal: `/<(script|style|head)\b[\s\S]*?<\/\1>/gi`.

On input with many `<` and no `>`, or many `<script` with no closing tag, each match attempt scans to the end of the input. Time grows with the square of the size.

1. **`htmlText`, `src/lib/connectors/resend/inbound.ts:29-49`.**
   - Called at `:68` on the whole HTML part of an HTML-only email, before the 4,000-character cut at `:71`.
   - Who can send it: anyone who emails a client's reply address.
   - Route: `src/app/api/hooks/resend/[publicId]/route.ts:18`, `maxDuration = 20`.
2. **`fromHtml`, `src/lib/outreach/replies/bounce.ts:36-42`.**
   - Called at `:74` from `readMail`, on every reply the outreach poll reads (`src/lib/outreach/replies/poll.ts:127`, Gmail `format: full`).
   - Who can send it: anyone who replies to an outreach email.
   - Worker: `src/app/api/outreach-worker/route.ts:10`, `maxDuration = 300`.
3. **`pageText`, `src/lib/connectors/twilio/a2p.ts:30-38`.**
   - Runs on the business's own website for the A2P review.
   - Input is capped at 64 KB by the address guard.

**Measured (Node 26, this PC).** The regex chains were copied verbatim and timed on adversarial strings. The "alone" runs had nothing else running.

| Input | htmlText (inbound) | pageText (A2P) | fromHtml (outreach) |
| --- | --- | --- | --- |
| 64 KB normal HTML | 1 ms | 1 ms | 1 ms |
| 64 KB of `<` (alone) | 2,263 ms | | 2,182 ms |
| 64 KB of `<`, with other load | 3,838 ms | 4,402 ms | 4,038 ms |
| 128 KB of `<` (alone) | 7,186 ms | | 6,368 ms |
| 256 KB of `<` (alone) | 37,295 ms | | 34,105 ms |
| 256 KB of `<script` | 18,374 ms | 36,142 ms | 19,173 ms |
| 512 KB of `<` (alone) | | | 122,715 ms |
| 1 MB of `<` (alone) | not finished | | not finished |

The 1 MB run of both functions together did not finish within 900 s. The two functions timed within 10% of each other at every size, so each takes about 450 s or more.

**Impact on inbound email.**
- An HTML-only email of about 200 KB of `<` keeps the Resend webhook busy past its 20 s limit. The function is killed, the email is not stored, and Resend's retries repeat the work.
- On a shared (Fluid) instance, the blocked event loop also stalls every other request on that instance.

**Impact on outreach replies.** A reply of about 1 MB blocks `fromHtml` past the worker's 300 s, and the platform kills the run. Because a killed run throws nothing:
- The poll's own "pass over a bad message on its third failure" step (`poll.ts:119-135`) never runs.
- The cursor is not saved.
- The 5-minute lease (`public.outreach_poll_due`) expires, and the next run reads the same message again.

As a result:
- That mailbox's replies, bounces and stop requests stop being read.
- Every job after `poll` in that run dies with it: `grading`, `answers`, `later` and `import` (`src/lib/outreach/jobs/index.ts:23`).
- `private.send_gate` (line 160 of its body) pauses sending only on `poll_failing_since`, which a killed run never sets. So sequences keep sending while stop replies go unread.

**Not verified:** behaviour against real Gmail or Resend, since no third party may be called. I assumed from Gmail's API docs that a non-attachment part carries `body.data` inline. If it does, this is High for a live outreach mailbox.

**Fix.**
1. Make the tag strip linear: `/<[^<>]*>/g`. Measured: 1 ms on 256 KB of `<`.
2. For script, style and head removal, either:
   - parse with parse5, which `src/lib/business-audit/parse.ts` and `src/lib/receptionist/knowledge.ts` already use (measured 144 ms on 256 KB of `<script`); or
   - cut the HTML to about 200 KB before any regex (the stored text is cut to 4,000 characters anyway).
3. Use one shared helper for all three places.
4. Let `send_gate` treat a mailbox as failing when it is due but its `last_poll_at` has not moved for N minutes.

## SI2 (Low): right-to-left override and other bidi controls are kept in names and texts (display spoofing)

**Steps.**
1. Import a CSV on the real import page with a contact whose last name is `qa2` + U+202E + `fdp.exe`. The import keeps it: `contacts.last_name` = `qa2‮fdp.exe`.
2. Open the contact, Conversations, My tasks and the palette.

**Evidence.**
- Every screen shows the name as `qa2exe.pdf` (screenshots `shot-bidi-contact.png` and `shot-bidi-inbox.png` in the scratchpad).
- The name sits inside sentences where an override is not contained by its own element, for example "To <name> (email)" and "<name> cannot get a text or an email from here." (`probe2-result.json`).
- The same text reaches CSV exports, emails, texts and PDFs the app writes.
- The vault already refuses these characters in text files (`src/lib/vault/files.ts:96-105`, `isPlainText`). Names, sources, notes and messages do not.

**Fix.** Strip U+202A–U+202E and U+2066–U+2069 (and U+200E, U+200F, U+061C if wanted) where untrusted text comes in:
- `clean` in `src/lib/contacts/prepare-import.ts:44`, which covers CSV import, webhooks and GHL import;
- `blankText`/`optionalText` in `src/lib/actions/common.ts:442`, which covers forms such as `src/lib/actions/contacts.ts:14`;
- the booking and apply forms.

Alternatively, render person-supplied names inside `<bdi>` (or with `unicode-bidi: isolate`) so an override cannot leave its element.

## SI3 (Low): anyone can write made-up browser error reports

The Origin check on `/api/errors` is not authentication. (Same as sec-leaks SL7.)

**Steps.** Run this three times, with no cookie:

```
curl -X POST http://localhost:3300/api/errors -H "Origin: http://localhost:3300" -H "Content-Type: application/json" --data '{"route":"/clients/1/qa2-input-forged-1","name":"QA2ForgedError","stack":"... <img src=x onerror=qa2=1>\nat forged (qa2.js:1:1)"}'
```

**Evidence.**
- Each post answered 204, and `public.app_errors` gained rows 34–36 (source `browser`, route `/clients/[id]/qa2-input-forged-n`, name `QA2ForgedError`, stack `at forged (qa2.js:1:1)`). I removed them afterwards.
- Without the Origin header the answer is 403. `src/app/api/errors/route.ts:14-15` trusts a header that any non-browser client can set.
- `public.app_error_record` caps browser rows at 60 a minute and 1,000 in all, and the nightly trim keeps the newest 500 per source.

**Impact.**
- About 1,000 requests a day keep the browser half of Agency › Incidents full of made-up rows (shown escaped).
- Real browser errors stop being recorded.
- Server errors are unaffected, because they are a separate source.

**Fix.**
- Count and cap per client IP, or per session cookie when there is one, before touching the database.
- Let a flood replace old browser rows instead of refusing new ones, or keep the cap per route.
- Treat the Origin check as a CSRF defence only.

## SI4 (Info): the address guard's block list misses a few transition IPv6 ranges

**Evidence.**
- `isBlockedAddress` (`src/lib/automation/net.ts:24-30`) returns false for:
  - Teredo `2001::/32`;
  - IPv4-translated `::ffff:0:0:0/96` (SIIT);
  - the deprecated site-local `fec0::/10`;
  - the 6to4 relay `192.88.99.0/24`.
- A webhook post to a host that resolves to a Teredo address was attempted: the result was `WEBHOOK_UNREACHABLE`, meaning a connect was tried and found no route on this PC.
- The other 29 internal targets were refused before any socket opened, and our listener saw 0 connections.

**Impact.** Not reachable from Vercel's functions in practice.

**Fix.** Add `2001::/32` (or `2001::/23`), `::ffff:0:0:0/96`, `fec0::/10` and `192.88.99.0/24` to the lists.

## SI5 (Info): audit evidence is typed by its declared type only

**What happens.**
- `beginEvidenceUpload` (`src/lib/actions/business-audits.ts:291-311`) signs an upload into the `audit-evidence` bucket.
- The bucket allows only `image/png`, `image/jpeg` and `image/webp`, up to 5 MB (checked in `storage.buckets`).
- The path is pinned by `business_audit_evidence_storage_path_check`.
- The bytes are never sniffed, so a member can store any content under an image type.

**Impact.** The file is served from the Supabase origin as that image type, which browsers never run. No XSS path was found.

**Fix if wanted.** Read the first bytes when `business_audit_observe` runs, as `sniffType` does for the vault.

## SI6 (Info): the page policy still allows inline scripts and https images

**What happens.** `next.config.ts:24-27` sets `script-src 'self' 'unsafe-inline'` and `img-src ... https:`.

**Impact.** No injection was found. But if one ever lands, inline handlers run (every payload here used one), and any https image can carry data out.

**Status.** Already known: the file's own `ponytail` note at line 7 records it. (Same as sec-leaks SL1.)

**Fix.** Move to a nonce issued by the proxy.

## SI7 (Info): `/api/shell` reads the whole body before its 2 KB check

**What happens.** `src/app/api/shell/route.ts:13-14` calls `await request.text()` and only then checks `raw.length > MAX_BODY`.

**Impact.** The route is behind the session check and the platform's body cap (4.5 MB on Vercel), so the cost is only memory per request.

**Fix.** Read with a cap, as `/api/errors` and `/api/hooks/in` already do (`readCapped`).

---

## Every input class tried, and where

| Class | What was sent | Where it went in | Where it was checked | Result |
| --- | --- | --- | --- | --- |
| SQL in database functions (review) | — | The 4 live functions with `EXECUTE`, latest definitions read from `pg_proc`: `public.contacts_in_segment`, `public.engine_match_events`, `private.ensure_event_partitions`, `private.engine_maintenance`. No function calls `cron.schedule`, `dblink` or `query_to_xml`. | `format()` with `%I`/`%L`; field and op allow-lists; values validated by type; table name from a fixed `case` | Held |
| SQL in database functions (live) | Value `x'); select pg_sleep(5); --`; field `email is null or 1=1) or (true`; key `custom.qa2_note' or '1'='1`; date `2026-01-01'::timestamptz or true or '...`; tag `t']::text[] or true or c.tags @> array['x`; op `eq) or (true`; extra key `sql`; score `"0 or true"`; another tenant's client id; a 1 MB value | `contacts_in_segment`, called as `authenticated` with the owner's claims (aal2) | Rows returned and time | No sleep (12 ms); 0 rows or `invalid segment filter`; other client: `client not found`; 1 MB value: 76 ms, 0 rows |
| PostgREST filters | `x,status.eq.paid),or(id.gt.0` | `/clients/13/invoices?q=` | `src/lib/data/invoices.ts:57` strips text to letters, digits, spaces and dashes | 200, no error, filter not widened |
| LIKE and full-text search | `<img src=x onerror=qa2=1>`; `%` and `_` (code review) | `/clients/13/contacts?q=`, the palette (`qa2`), `search_contacts`, `palette_search`, `conversation_list`, `private.search_query` | `\`, `%` and `_` escaped; tsquery built by `websearch_to_tsquery`; input cut to 100 characters | Held |
| Stored XSS, CRM screens | `<img onerror>`, `"><svg onload>`, `</script><script>` and `' autofocus onfocus='...`, placed in: contact first and last name, source, tags, custom field value and label; deal name; task title; stage name; calendar name and description; service name; workflow name; client name; inbound email subject and body; text body; internal note; conversation preview; invoice title, description, terms and line; appointment title, notes and place | CSV import page (contacts) and SQL (everything else), client 13 | `/hq`, `/clients`, `/tasks`, `/alerts`, client home, contact list and 3 contacts, board, list, deal, conversations and one thread, calendar (3 views), invoices, workflows and the builder, settings (fields, calendars, pipelines, tags), results, approvals, the palette | No payload ran and 0 injected elements on 31 owner pages; payloads shown as text. One raw-HTML match of the `autofocus` payload was its JSON-escaped copy inside the RSC script, next to `&#x27;`-escaped text (checked) |
| Stored XSS, public pages | The same payloads | Client name, calendar, service, invoice | `/b/e2e-qa2-input/book-a-visit` as a guest; `/i/<token>` as a guest, with the token set the way the server sets it | Escaped, including `<title>` and meta tags; nothing ran |
| Stored XSS in hand-written HTML, XML and ICS | (code review) | `/u/<token>`, `/pay/<token>`, `src/lib/signing/link.ts:228`, TwiML (`src/lib/connectors/twilio/voice.ts:58-60`), ICS (`icsEscape`) | Every interpolated value is escaped | Held |
| Emails and PDFs | (code review) | Resend and Gmail senders; PDF writers | Emails are plain text only (`text:`, `text/plain`); PDFs are drawn as pdf-lib text, with `winAnsi` for signing | No HTML context |
| Reflected XSS | `<img src=x onerror=qa2=1>`, `"><svg onload=qa2=1>` | `?q=`, `?tag=` | Contacts page | Escaped |
| `javascript:` and other link schemes | (code and DB review) | Contact website, lender portal, client booking and review links, appointment meeting link, calendar video link | DB checks require `^https?://` or `^https://`; `meetingLink` is https only; React 19 blocks `javascript:` | Held |
| Template injection | Contact name `{{unsubscribe.link}}{{business.name}}$&$1${7*7}`; AI draft `{{invoice.pay_link}} {{event.secret}}`; event value `{{contact.first_name}}`; keys `constructor`, `__proto__`, `event.__proto__`, `draft.toString` | `renderText` (`src/lib/automation/placeholders.ts:139-157`) | Rendered output | Values are put in once and never read again; `$&` stays literal; prototype keys refused (`Object.hasOwn`) |
| CSV formula injection | `=1+1`, `@SUM(1)`, `+cmd\|' /C calc'!A0`, `-2+3`, `=HYPERLINK("http://127.0.0.1:9/qa2","qa2inj")` | Contact names and source (import), invoice description, email subject and body, text body | `/clients/13/invoices/export`; `/clients/13/conversations/export` (POST) | Every such cell starts with `'` (`csvCell`, `src/lib/payments/invoice-list.ts:68-72`); partner exports use the same helper |
| CSV import limits | A 5,000-character first name, a bidi name, formulas, the XSS payloads | The import page | Stored rows | Name cut to 100 with a warning; 500 rows per chunk (`src/lib/actions/import.ts:8`); bidi kept (SI2) |
| Open redirect | `next=`, `redirect=`, `redirect_to=` on `/login`, `/auth/confirm`, `/mfa`, `/hq`; `//evil.example/`, `/%2F%2Fevil.example/`, `/\evil.example/`; `/e/..%2F..%2F%2Fevil.example/answer` (POST); OAuth callbacks; `/c/done?provider=https://evil.example` | curl as a guest | `Location` header | Nothing leaves localhost:3300. There is no `next` parameter; `/auth/confirm` goes to fixed pages; `/r/<token>` goes only to the client's own https review link |
| SSRF | 30 targets: 127.0.0.1; localhost; ::1; ::ffff:127.0.0.1; 2130706433; 0x7f.1; 0177.0.0.1; 127.1; 0.0.0.0; 169.254.169.254 over https and http; fd00::1; fe80::1%eth0; 10/8; 192.168/16; 100.64/10; port :3300; `user:pw@`; `file:`; `gopher:`; and names resolving to loopback, metadata, a mixed answer, ::1, a mapped address, NAT64 and Teredo | The app's own outbound code, run directly: `createSafePost` (workflow webhooks), `createSafeGet` (A2P site read), `createReader` (business audit, outreach pre-screen, receptionist site read). On the 3300 build the audit reader refuses to start (test override set in production), so the code was run directly. | Our listener on 127.0.0.1:80 and :443 | 0 connections. Everything refused except Teredo (SI4). The reader refused a redirect to metadata and one to loopback (`READER_REDIRECT_REFUSED`) |
| File uploads | Name `invoice<img ...>.pdf`; mime `text/html` | `vault_documents` (SQL insert, rolled back) | DB checks | Both refused (`vault_documents_file_name_check`, `vault_documents_mime_check`) |
| File uploads (code review) | — | Vault, signing PDFs, audit evidence | — | Names and storage paths are made by the server (`<client>/<uuid>`). Vault bytes are sealed in the browser, typed by magic bytes, and opened as `application/octet-stream`. Signing PDFs are checked for `%PDF-`, 10 MB, 100 pages, encryption and XFA (`src/lib/signing/pdf.ts:78-84`). Audit evidence: SI5 |
| PDF reader limits | (code review) | Statement worker; browser PDF viewer | `src/lib/funding/statement-scan.ts:16, 23-24, 53, 61, 111-120`: worker thread, 256 MB heap, no env, eval and XFA off, page and item caps, killed at the deadline. Browser pdf.js: eval off, canvas only (`src/components/pdf-pages.tsx`) | Held (not run live) |
| Email header injection | CR/LF in subject, To, Reply-To, from-name and extra headers; U+2028, NUL and VT in subject; a comma and a display name in To; a `Bcc` extra header; 11 CC addresses | `buildMime` and `checkEmailParts` (`src/lib/connectors/google/gmail.ts:66-110`), which the Resend sender also uses | The built message | All refused, or placed inside a B-encoded word |
| HTTP header injection | (code review) | `Content-Disposition` file names | Names are constants, ids, `statementMonth` (`^\d{4}-(0[1-9]\|1[0-2])$`) or the voicemail `part` enum | Held |
| ReDoS in validators | 200,000-character worst cases | zod email, gmail `ADDRESS`, `MEETING_LINK`, the placeholder pattern; slug and timezone patterns (unambiguous separators, reviewed) | Time | 0–27 ms |
| ReDoS in HTML-to-text | `<` and `<script` repeated | Inbound email, outreach replies, A2P site | Time | Quadratic (SI1) |
| Monitoring input | Forged reports | `/api/errors` | `public.app_errors` | Stored (SI3) |

## Not tested live, and why

- **The proposal page `/p/<token>` and the signer page `/s/<token>`.** Both render through React only, and there is no `dangerouslySetInnerHTML` in `src`. The document writer draws text through `textContent` (`src/components/document-writer.tsx:79-121`).
- **The generic inbound webhook `/api/hooks/in`.** It needs an endpoint's secret. Its rows go through the same `prepareImportRows` as the CSV import tested above, and its body is capped at 256 KB (`route.ts:19`).
- **The statement worker on a real PDF.** Reviewed in code only.
- **Anything at Gmail, Resend, Twilio or staging.** No third party may be called.

## Cleanup

**Removed:**
- client 13, and everything under it (on delete cascade);
- the user `e2e-qa2-input-owner@example.com`, through the e2e helper `deleteUserByEmail`;
- agency 6;
- the 3 forged `app_errors` rows.

**Check run after cleanup:**

```
auth.users where email like 'e2e-qa2-input%'                                  -> 0
public.agencies where name = 'e2e-qa2-input-agency' or id = 6                 -> 0
public.clients where id = 13 or name = 'E2E QA2 Input'                         -> 0
public.contacts where email like 'qa2-csv-%'                                   -> 0
public.app_errors where name = 'QA2ForgedError' or route like '%qa2-input%'    -> 0
messages / conversation_notes / tasks holding 'qa2inj'                         -> 0
every public/private table with client_id = 13 or agency_id = 6                -> 0 rows (scan of all such tables)
public.audit_log by the owner, agency 6, client 13 or holding the payloads     -> 0
public.availability_schedules of the owner                                     -> 0
auth.sessions without a user                                                   -> 0
storage.objects under '13/'                                                    -> 0
```

A broader name match (`'E2E QA2 %'`) also returns clients 9 and 10, "E2E QA2 Scale HVAC" and "E2E QA2 Scale Funding". Those belong to the scale agent's agency 4, not to this run.

The test password, TOTP secret and session cookies in the scratchpad were deleted. No listener or timing process is left running.
