# Task F1-2a review (fresh reviewer): intake and portal data

Package: `task-f1-2a-package.diff` (base 33368150, head 8c4d8e41). Migration: `supabase/migrations/20261107135809_funding_f1_intake.sql` (called MIG below).

## Verdict: Changes needed

1 Critical, 3 Important, 8 Minor. The build is careful and most of the bar holds (see "Checked and right"). One hole lets a stranger
read and act on another business's file, and two paths let anonymous requests undo staff decisions or write without bound. Each fix is
small, but it needs a **new migration** (MIG is committed and on origin/feat/lane1-f1-2a), and C-1 and I-1 need **spec changes** (C-1:
§13.1 and §21; I-1: a ruling). Concerns 3 to 5 can ride along in that migration.

## Critical

### C-1. A stranger who types a victim's email first keeps a live token on the link the victim is later emailed

- **Where:** MIG:770-793 (the on-file branch reuses the open deal's newest live link, :779-782, and queues the continue email on it),
  MIG:815 (the intake token, 14 days), MIG:169-181 (`link_token_insert` never ends an older token). `tests/integration/funding-intake.test.ts:110-112`
  asserts this behaviour ("the applicant's first token still does").
- **Scenario (run on lane 1's database in a transaction, rolled back):** Mallory submits `/apply/<slug>` with victim@ (not on file):
  answer `portal`, she holds token T1 on link 478. Days later the victim applies with victim@: answer `email` (C1), the continue email
  is queued on link 478, and the send adds the victim's token. Result: **T1 and the victim's emailed token both open link 478.**
- **What Mallory gets, for up to 14 days from her submit:** the victim's step 2 and 3 answers (`portalView`: legal name, revenue,
  credit range, amount, use of funds), which identity numbers are on file, every offer published to the victim (lender, amount, terms),
  and she can choose or decline an offer (`link_offer_choice`), close the file, change the consent preferences, upload files and push a
  fake SSN into review. In funding, a competing broker or ISO who refers the merchant is the obvious attacker. This breaks §11.4's "Only
  the person who reads that inbox gets in" and §19's "No existing record is reachable from the public page". The same holds when staff
  later send this link to the address on file (Copy link, F1-2b's approved messages).
- **Smallest fix (new migration):**
  1. In `funding_intake_submit`'s on-file branch, end every live intake token of the matched contact's links:
     `update private.document_link_tokens t set expires_at = now() from public.document_links l where l.client_id = c.id and l.contact_id = v_contact and t.client_id = l.client_id and t.link_id = l.id and t.reason = 'intake' and t.expires_at > now();`
  2. In `private.link_token_insert`, when `p_reason <> 'intake'`, end that link's live intake tokens the same way (covers staff and F1-2b sends).
  - pgTAP: attacker first, victim second: the attacker's token opens nothing after the victim's submit; and after a `continue` token is
    added; mutant: drop each update. Flip the integration assertion at :110-112 for the C1 case (the first token now stops; Nina gets back
    in through her inbox).
  - **Spec change:** §13.1 "a new token never ends an older one" and §21 "while the applicant's first token still works" get one
    exception: the intake token ends once the address on file is emailed, since only the inbox proves who the applicant is. A shorter
    intake token (a day) only narrows the window; it does not close it.
  - I-1's option B removes this hole at the root (no unverified browser ever holds a token).

## Important

### I-1. Bar (d) and G3 are not met: the answer tells a new email from one on file (report concern 1)

- **Where:** `src/app/(public)/apply/[client]/send/route.ts:28-31` (303 to `/d/<token>` vs `?sent=1`), MIG:795-816.
- **Scenario:** a stranger posts any email: `/d/...` means "not on file", `?sent=1` means "on file" (or Save, or the honeypot). That tells
  anyone whether a business is a contact of this broker, i.e. is shopping for funding or is a client. Bound: 5 an hour per IP (per full
  address, so IPv6 rotation is free) and 200 a day per client. Each probe of a new email also makes a contact, a business deal, a link and
  consent rows (email and voice transactional; marketing and texts when ticked) for a person who never applied, with consent evidence from
  an unverified browser and a typed, unverified phone.
- **Severity:** a spec conflict, not a coding slip: §11.4 sends a new person straight into the portal; G3, §19 ("one answer for every
  outcome") and bar (d) say the answer must not depend on the email. It needs a ruling.
- **Options:**
  - **A (keep §11.4):** amend G3, §19 and bar (d) to "the same answer for an email on file, Save and finish later and the honeypot; a new
    email opens the portal (an accepted, rate-limited signal)". C-1's fix is then required.
  - **B (smallest fix that ends it, recommended):** always "Check your email". In `funding_intake_submit` treat every submit as Save
    (the continue email to the typed address, no intake token); the route then always answers `?sent=1`. A few lines; it also removes C-1
    at its root and stops a stranger landing in a portal at all. It changes §11.1 ("the browser moves on by itself"), §11.4 step 4 ("No
    email is sent on the new-person path"), §17.4 and lane 2's F1-4 flow: one extra email step for applicants. Renan's call.
  - Under both, a stranger's email still makes a contact; making it only when the emailed link is opened is a bigger change. Leave it
    unless Renan wants it.

### I-2. An anonymous submit undoes staff's Turn off

- **Where:** MIG:779-785 (an open deal with no live link gets a new link with the first requests).
- **Scenario (rolled back run):** a staff deal whose only link staff turned off; anyone submits the contact's email: a new open link
  (staff source) with details, statements, ID and application requests, and the continue email queued. Staff turn a link off when the
  link or the inbox leaked or the client asked; whoever holds that inbox is back in, on a file staff closed off, with new requests (the
  secure details among them). `link_new_link_request` refuses a turned-off link (§13.1); the intake does not.
- **Smallest fix:** in the open-deal branch, when the deal has a turned-off link and no live one, make no link and queue nothing: keep
  the deal note and add a staff task ("Someone asked to continue this file on the online application; its link is turned off"). Make a
  link only when the deal never had one. pgTAP case and mutant.

### I-3. The portal's step 2 writes without bound (contacts and tasks)

- **Where:** MIG:895-899 (a staff task per distinct typed legal name), MIG:903-914 (other-owner contacts on every post, no cap across
  posts); `/d/[token]/answers` has no limit.
- **Scenario (rolled back run):** one portal, 20 step-2 posts: **60 new contacts** at arbitrary addresses and **19 "Check the business
  name" tasks**. A portal is free to get (any new email), so a stranger can fill a client's CRM with contacts at any address, and each
  insert fires `engine_contact_created`, so a client workflow on "contact created" emails or texts strangers from the client's own sender.
  §11.2 says "up to 3" other owners.
- **Smallest fix:** (a) create other owners only while the company has fewer than 3 contacts made by the online application besides the
  link's contact; (b) one name task per deal: `engine_key = 'business_name:' || deal id` with
  `on conflict (client_id, engine_key) do update set title = excluded.title, done_at = null`. Optional: a per-link answers limit like the
  details one. pgTAP case and mutant for each.

## Minor

- **m-1 (concern 4, real):** the sweep cannot see a portal visit (§18.2 lists it). Low harm: before Submitted, with nothing done for 60
  days. Smallest: drop "portal visit" from §18.2, or stamp a `last_seen_at` at most hourly from the page in the fix migration.
- **m-2 (concern 5, real):** two first submits with one new email at the same instant make two contacts. One line in the fix migration:
  `perform pg_advisory_xact_lock(c.id::int, hashtext(v_email));` before the C1 lookup (MIG:762).
- **m-3 (concern 3, real):** the step 2 definer takes any two capitals as a state (MIG:875). Only the service role reaches it after zod;
  tighten it to the pack's list in the fix migration.
- **m-4: C1 side effects on the contact on file.** The deal note (MIG:787-789) also sits on the contact's timeline with a stranger's
  typed name text, a social-engineering line for staff ("name: call 555-… to verify"). And the new deal on the no-open-deal path fires
  the client's `opportunity.stage_entered` workflows on that contact (tags, owner, messages). Neither writes typed data on the contact row,
  so bar (a) holds as written. Suggest the note read "typed on the online application, not verified", and note the workflow effect in §11.4.
- **m-5: the [A] limits are weak against a determined stranger.** The per-IP key is the full address (IPv6: key by /64 in the route);
  200 a day per client lets about 40 IPs lock out a client's real applicants for a day; 3 submits of a victim's email burn that link's
  3-a-day system emails, so the victim's own Save and finish later or new link sends nothing that day; and anyone can make the system send
  3 continue emails a day to any address on file. Spec-level; note in §11.5 beside Vercel Firewall (FR57).
- **m-6: tests that a wrong build would pass.** The integration "never logged" test spies `console.error` only
  (`funding-intake.test.ts:154`); a `console.log`, `warn` or `info` mutant survives: spy all four. The pgTAP "nothing on the contact
  changed" (`funding_f1_intake.test.sql:240,256`) compares `to_jsonb` inside one transaction, where `now()` never moves, so an `updated_at`
  bump is invisible: compare the row's `xmin` too.
- **m-7 (for the controller):** `link_offer_choice` keeps "Open the disclosure first." (MIG:420-425). That is its newest body, rightly
  kept by the brief's rule, but revision 1.5 says choosing never waits on an attached disclosure. Route it to FX-0's follow-up or F1-5;
  not F1-2a's change.
- **m-8:** on the C1 open-deal path the continue email can land on an old staff link that asks no application (the email says "continue
  your application"; the portal has no steps). Words or a fallback for lane 2 or F1-2b. A link more than a year old cannot have its expiry
  pushed (the one-year cap), so a stip or offer then makes a second link (an R3 edge).

## The report's concerns

| # | Real? | What to do |
|---|---|---|
| 1 | Yes | I-1: a ruling (A or B) |
| 2 | An environment flake, not this code | Watch the cold first upload in the merge gate (as C409) |
| 3 | Yes, low | m-3, in the fix migration |
| 4 | Yes, low | m-1: a spec line, or a stamp |
| 5 | Yes, low | m-2: one lock line |
| 6 | Yes, harmless | Nothing: each extra row is valid, held by nobody, and trimmed 30 days after it expires |
| 7 | No | `LINK_EXPIRY_DAYS` has been 14 since its first commit (8278de52), and every issue path uses it (`links.ts`, `offers.ts`, the stip and offer callers); no link expires later than 14 days after issue |

## Checked and right

- **C1, apart from C-1 and I-2:** the match is any contact of this client on `email_key` (= `lower(email)`) against the typed email
  lowered and trimmed (zod and SQL). It ignores open deals (the named mutant is killed). With two contacts on one email it picks the newest
  open business deal, else the most recently updated. On that path: no token stored, no contact field and no consent written, a deal
  note, and the continue email to the contact's own address (the send reads the contact row). A stored identity number is never replaced:
  a live value goes to `vault_value_reviews` with a task; `vault_value_review_decide` needs the vault grant (CR007 for not found too) and
  fresh MFA, respects legal hold, and is audited and vault-logged. Steps 2 and 3 never edit an existing company. Edge cases: other case
  (pgTAP), two contacts (pgTAP), another client (client filter), no contact trash in the schema (client trash: `funding_intake_client`
  checks `deleted_at`). A stored email with stray spaces would miss the match and get a fresh empty contact (no data reachable); imports trim.
- **One check:** every portal route goes `linkRoute` → `resolveDocumentLink` → `document_link_resolve` → `document_link_by_token`; the
  definers use `document_link_take`. I diffed the five re-created definers against their newest bodies (`20261009185247` ×3,
  `20261011025921` ×2, `20261013182135` for the guard): only the lookup changed, plus `source` in the guard. `link_disclosure_open`
  delegates to `link_disclosure_key`. Expired, turned off, unknown and Deleted all give no row or the same 22023 as before. The timing
  differences are tiny and reveal only whether a 256-bit hash exists. `new-link` is the one stated exception and answers `{ ok }` either way.
- **G4:** identity numbers only on `/d/[token]/details`, sealed in `saveDetails` (`newWrappedKey`, `valueContext`); logs carry codes
  only (`linkRoute`, the route's catch); audit and vault log rows hold ids and kinds; the answer is the last 4 of what was typed;
  `portalView` returns kinds only.
- **G3, apart from I-1:** honeypot first (nothing saved or counted), the take before zod, the Origin check, the 8 KB cap, CR020 on every
  text in zod and SQL, no identity fields; `/apply/` skips the proxy; `/apply/:path*` gets PARTNER_PAGES (noindex, same-origin,
  `frame-ancestors 'none'`, no-store).
- **System emails:** email only (the text try skips `system`), the footer through `sendOneOff`, a token row per send through
  `link_token_add` → `link_token_insert` (pushes the expiry, capped at a year), the link filled at send, the stored copy "[your link]".
  The DB check ties `approval = 'system'` to the two templates with a link. Members cannot insert `client_messages` (select only), and
  `client_message_queue` leaves `approval = 'person'`, so a system template fails 23514. `queueClientMessage` refuses too. NOT_SYSTEM and
  LINK_OFF are in place.
- **Sweep (I13):** business funding only, open, before Submitted, a Did not finish stage required, an `online_application` link (set only
  by `funding_link_make`; a member insert is forced to `staff`; `source` never changes), 500 a run with `skip locked`. Staff-entered and
  personal deals are never swept (pgTAP).
- **Grants:** every new public definer is the service role's only (`vault_value_review_decide`: authenticated, with its own checks);
  private helpers and tables belong to no API role; `search_path = ''` everywhere; review rows: RLS on `vault_client_ids()`, sealed
  columns not granted to members.
- **Bar (g):** old links' own hash still works (`issued_at` backfilled or set by every issue, always 14 days); the 50-upload cap,
  authorizations, offers and disclosures are unchanged; the R3 pgTAP case lands a day-20 stip and offer on the client's link.
- **Next.js 16:** `RouteContext` and `proxy.ts` match `node_modules/next/dist/docs` (route handlers, the version-16 upgrade guide).
- **Tests:** the mutant list is believable, and the C1 mutant named in §21 is killed. The gaps: no attacker-first case (C-1; the
  integration test asserts the hole), no bounds on step 2 (I-3), and m-6. Failing-first evidence was rebuilt by putting each source back
  to the base; acceptable, since the new modules cannot load at the base.

## What I ran (nothing kept)

- `supabase test db supabase/tests/funding_f1_intake.test.sql`: 128/128 pass.
- `vitest run` on `tests/unit/connectors/client-messages.test.ts`, `funding/templates.test.ts`, `funding/intake.test.ts`,
  `vault/link.test.ts`: 4 files, 66/66 pass.
- Two SQL scripts in one transaction each, rolled back, on lane 1's database (port 55322, at 20261107135809): the C-1 scenario, and the
  I-2 and I-3 scenarios. No lock taken, no file changed outside this review.

Not checked: the full suites and e2e (the brief keeps them for the gate), `gen:types`, and lane 2's screens.
