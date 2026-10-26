# Task R6a-4 report: site and address finder (lane 1, Ruling EN438)

Status: DONE_WITH_CONCERNS (gate passed after an `npm install` and one time-of-day rerun outside this task; see Gate)

- Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`. Dispatched at BASE 5d077f74; rebased onto
  origin 5f5ca3b9 (R6a-2: import runner, `licence_records.trade`, migration `20261025230225_outbound_imports`) before the gate, as the
  coordinator asked. Not pushed: the controller merges after review.
- Stack: Supabase 553xx, app 3100.

## Commits (after the rebase)

| Commit | Subject |
|---|---|
| 233c86e4 | test(e2e): C210 the keyboard reschedule picks a time other than the booking's own |
| b3c8d879 | feat(outreach): R6a-4 site and address finder |
| d32d1a47 | test(e2e): C212 the scheduled-text edit moves half an hour earlier, never into quiet hours |

(Before the rebase the first two were e8ac37a5 and af661ce0.)

## What was built, file by file

### `src/lib/outreach/words.ts`
- `OB_WORDS_FL` (the plan's 27 entries, in order) and `bannedWordIn(text)`: folded with `normalise` (`src/lib/proposals/modules.ts`, the
  fold contentCheck uses: NFKC, hidden characters out, dashes, lower case), whole word (no letter or digit right before or after), a
  phrase's words split by any non-letters ("return-on-investment"). The longest listed entry wins, so "passive income" reports itself.
- `restrictedLead({ name, domain })`: `{ skip: "restricted_word", word }` when the business name or its domain (split on punctuation)
  holds a listed word; null otherwise. A run-together domain ("harboraircredit") is one word and passes (whole words only, as specified).

### `src/lib/outreach/site/`
- `mx.ts`: `hasMx(domain, dns?)` (MX records with an exchange; a null MX, RFC 7505, is none) and `resolves(host, dns?)` (an A or AAAA
  record). Both through `node:dns/promises`' `Resolver` (`timeout: 2000, tries: 1`), and each lookup is also cut at `DNS_TIMEOUT_MS = 2000`
  by a timer, since the resolver's timeout is per server. Any error, timeout or empty answer is "no". Tests pass their own `Dns`. Never SMTP.
- `prescreen(url, reader, dns?)`: in order, (1) a national-brand domain or subdomain (the sample's five: `searshomeservices.com`,
  `trane.com`, `carrierenterprise.com`, `rotorooter.com`, `acerts.us`, appendix rows 74, 102, 122, 123, 144): no lookup, no request;
  (2) DNS; (3) the home page through the reader, which asks robots.txt first: `ROBOTS_DISALLOWED` or `ROBOTS_UNREADABLE` is `robots`,
  `READER_NOT_HTML` is `not_html`, 401 or 403 is `http` with `phoneOnly: true`, anything but a 200 with HTML (404, 5xx, a refused redirect,
  unreachable) is `http`; (4) parked or for sale: marker words ("this domain is for sale", "buy this domain", "related searches", ...) or a
  parking or marketplace host among the page's own host, scripts, frames and links (Sedo, ParkingCrew, Bodis, Afternic, Dan, HugeDomains,
  ...); (5) the lead-gen pattern as `flagged: "leadgen"`, never a failure.
- `leadgen.ts`: `keywordDomain(host)` (a keyword TLD such as `.repair`, `--` in the label, or a trade word with a service word:
  `planohvaccontractor`, `24hourhvacnearme`) and `leadGenPattern(host, home)`: flagged when the home page shows no licence number and the
  domain is a keyword domain or the page lists ten or more names in one comma list. Checked against the sample's appendix: all nine
  lead-gen domains in the test are keyword domains, none of the nine own-site domains in the test is.
- `read.ts`: `readSitePages(url, reader)`: the home page, then up to five same-site pages whose address or link words hold contact, about,
  book, schedul(e), appointment, request, quote or estimate (ranked in that order, as `pickPages` ranks), then the first same-site
  privacy link (from the home page, else from the pages read). No query strings; a page whose final address was read already is kept once;
  a home page that is not HTML gives `[]` and nothing else is asked.
- `confirm.ts`: `confirmOwnSite(pages, { phone10?, licenceNumbers, host })`: false when nothing was read or any page is on another
  registrable domain; true when the record's phone (last 10 digits) is in a tel link or in the text, or one of `licenceNumbers` is on a
  page. Licence numbers are matched as tokens, without spaces or dashes, so the formats `licence_records.licence_number` holds on origin
  (read from the R6a-2 parsers: Florida `CAC1810001`, TDLR `00012345`, TSBPE `40001`) match "Lic. # CAC 1810001", "TACLA00012345C" and
  "RMP-40001". `registrableDomain` is exported.
- `notice.ts`: `noTransferNotice(text)`: per sentence, a negation within two words of a transfer verb ("will never sell", "will not be
  shared", "don't rent") or a "No ... will be shared" sentence; with an email word it is `email`; else with an SMS, mobile, opt-in or phone
  word it is `sms_only`; else with personal information, data, details or contact it is `email`. The CCPA link wording ("Do Not Sell (or
  Share) My Personal Information/Info/Data") is removed first, so the link alone is no notice and a notice beside it still counts.
- `addresses.ts`: `normaliseAddress` (trim, lower case, trailing dots off, null when empty: `private.email_canonical`'s form, checked on
  every `addresses.json` pair) and `findAddresses(pages)` (pure): `mailto:` addresses (several in one link split), Cloudflare-protected ones
  decoded, then visible-text ones, in that order per page, each address once with its first page. Refused: the prefixes `noreply`,
  `no-reply`, `donotreply`, `postmaster`, `abuse`, `mailer-daemon`; eleven disposable domains; seven placeholder domains (example.com/net/org,
  domain.com, yourdomain.com, yoursite.com, website.com); image or file names (`logo@2x.png`); malformed. `role` from a role word in the
  local part (before any `+`); otherwise `personal`, unless the local part holds the site's whole name or a trade word (the safe side:
  `joe@joesplumbing.example` is personal). Free-mail (`isFreeMail`, imported) and sister-domain addresses are kept. `notice` is `email` if
  any page says so, else `sms_only` if any page says so, else null.

### Changes to existing files
- `src/lib/business-audit/parse.ts`: `ParsedPage` gains `mailto: string[]` (the address part of each mailto link) and `cf_emails:
  string[]` (Cloudflare's encoded addresses: an `/cdn-cgi/l/email-protection#...` link's fragment and any `data-cfemail` value). Needed
  because `findAddresses` is pure over pages and `links` keeps only http(s). Nothing else in the parse changes; no caller builds a
  `ParsedPage` by hand, and parsed pages are not stored.
- `src/lib/business-audit/server.ts`: `readSite` exported (one word and a comment), so the integration test measures the audit's real read.
- `src/lib/actions/outreach.ts`: an area name holding a listed word is refused at save (EN428 C16), with "This name has a word outreach
  never uses. Use the county's name instead, for example "Hillsborough County"." (field `areas.N.name`). Checked in the action, before any
  call. No migration: the area check needs none (R6b-1's Rules check refuses any slot value with a listed word when a draft is written, so a
  name saved around the action still never reaches an email), and the SQL copy `private.ob_words()` is R6b-1's.
- `tests/e2e/booking-after.spec.ts` (C210) and `tests/e2e/conversations.spec.ts` (C212): below.

## C210 and C212

- **C210** (`booking-after.spec.ts`, the keyboard reschedule): the spec took "the second time" of the chosen day, which can be the booking's
  own start (the reschedule list offers it). It now reads the booking's day and time in Eastern from the database and tabs to the first time
  that is not that one on that day. Run alone under the lock at 22:07 (before the feature work): **6/6 passed** (1.5 min). Not seen failing
  (time-dependent); the change removes the case.
- **C212** (`conversations.spec.ts:448`): the seed puts Dex in the first zone where it is 12:00-17:59 now. Late in the Chicago evening that
  is Honolulu at 17:xx; the Send later default (two hours ahead, on the hour) is 19:00 there, and the edit "an hour later" is 20:00, inside
  the quiet hours (open 09:00-20:00, Sundays from 12:00, `private.sms_open_at`), so the save was refused. The edit now moves the time half an
  hour earlier: still ahead (the default is at least an hour away) and between 12:30 and 19:30 at the contact on any day. Quiet hours are
  unchanged; the page has no test clock.
  - Red, the old spec at 10:53 PM Chicago (`-g "a refused text keeps its words"`): failed; the thread showed "That time is in this
    contact's quiet hours for texts. The next allowed time is Tomorrow 2:00 PM, Chicago time."
  - Green, the whole file alone under the lock from 10:50 PM Chicago, the same window: **16/16 passed** (2.5 min).

## The doubled fetch (EN428 C26), from the integration run

From `tests/integration/outreach-site.test.ts` in the gate's int run (`LEDGER\task-r6a-4-int.log`), one own site (`harbor-air.example`:
home, contact, about, four booking or request pages, privacy, a blog, services, a "Do Not Sell" page), the audit's real reader against the
site mock, with its politeness (one second between requests to a site):

| Read | Requests | Machine time | What |
|---|---|---|---|
| Finder (prescreen, then readSitePages, one reader) | 9 | 8.0 s | robots.txt; the home page twice (prescreen, then readSitePages); contact, about, book-online, schedule, request-service; privacy |
| Light audit later (the audit worker's `readSite`, its own reader) | 16 | 15.0 s | robots.txt, the home page and every same-site page `pickPages` ranks (up to 15), the http-to-https probe and its robots.txt |
| **Asked by both** | **8 addresses** | | robots.txt, the home page, contact-us, about, book-online, schedule, request-service, privacy-policy |

So each finished lead's site costs 25 requests instead of about 16, and about 23 s, mostly waiting (the one-second gap per
host dominates; the mock answers in milliseconds, so real sites add their own latency: the sample's mean was 3.3 s a site, max 29 s). The
home page is read three times (prescreen, readSitePages, audit). Upgrade path, carried (C26): R6a-5 hands the light audit's pages to
`findAddresses` and `confirmOwnSite` (both are pure over `ParsedPage[]`), or `readSitePages` takes the prescreen's home page; either saves
the 8 repeated requests and about 8 s a site. Not done here: the brief accepts the doubled fetch for v1.

## Tests and TDD evidence

Unit (`tests/unit/outreach/words.test.ts`, `tests/unit/outreach/site/{addresses,notice,mx,confirm,leadgen,prescreen,read}.test.ts`, the
`saveRun` case in `tests/unit/actions/outreach.test.ts`, the parse case in `tests/unit/business-audit/parse.test.ts`), written first and
run before any code (`npx vitest run tests/unit/outreach tests/unit/actions/outreach.test.ts tests/unit/business-audit/parse.test.ts`):
```
 FAIL  tests/unit/outreach/words.test.ts                Error: Cannot find package '@/lib/outreach/words'
 FAIL  tests/unit/outreach/site/addresses.test.ts       Error: Cannot find package '@/lib/outreach/site/addresses'
 (the same for confirm, leadgen, mx, notice, prescreen, read)
 FAIL  tests/unit/actions/outreach.test.ts > an area named with a word outreach never uses is refused before any call, and the county name is offered
   AssertionError: expected { ok: true, data: { runId: null } } to match object { ok: false, fieldErrors: { …(1) } }
 FAIL  tests/unit/business-audit/parse.test.ts > parsePage keeps mailto addresses and Cloudflare-protected ones apart from the links
   AssertionError: expected undefined to deeply equal [ 'Office@Harbor-Air.example' ]
 Test Files  10 failed | 2 passed (12)      Tests  2 failed | 52 passed (54)
```
After the code: 12 files, 150/150. Covered: the brief's seven literal cases; one fixture per `OB_WORDS_FL` word (the test fails if a word
has none); whole words ("refunds", "learn", "Groin" pass); folding (full-width, zero-width); `restrictedLead` on name, hyphen and
underscore domains; `normaliseAddress` on every `addresses.json` pair; Cloudflare decoding (span and link); the order mailto, Cloudflare,
text; scripts and styles left out; each refused prefix, disposable, placeholder, image name and malformed address; role, personal and
business-name addresses; the notice per page (email beats sms_only; the CCPA link alone is none); six email notices, three SMS-only,
six non-notices; `hasMx` (MX, null MX, unknown, empty, lower case without the dot), the 2 s timeout under fake timers, `resolves` on A and
AAAA, the default resolver is `node:dns/promises`' own; `confirmOwnSite` by tel link, text phone, Florida, TDLR and TSBPE licence forms,
another registrable domain (refused even with the phone), a subdomain (accepted); `registrableDomain`; nine lead-gen and nine own-site
domains from the sample; the flag by domain alone, by city list alone, not with a licence shown; the prescreen's every reason, the national
brands with no lookup or request, a 403 asked once; the reader's page choice, ranking, the five-page cap, a repeated final address, the
privacy link from a later page, another site's policy not read, a 403 home page.

Integration (`tests/integration/outreach-site.test.ts`, site mock and the real reader, fake resolver), written after the units:
- first run: 4 passed, 1 failed: `TypeError: readSite is not a function` (the doubled-fetch measure needs the audit's own read). Exporting
  `readSite` made it 5/5. The other four passed on their first run because the code under them was already unit-driven.
- cases: a redirect to another domain is not the business's site (prescreen `http`, no pages, not confirmed, the other domain never asked);
  a 403 site is phone-only, asked once, as TrifectaAuditBot only; robots.txt closing the site is phone-only; a domain that does not resolve
  is asked nothing; a parked page fails; a lead-gen site is flagged, not dropped; an own site is read, confirmed by phone and by licence,
  its addresses found, its privacy notice refuses (`email`), `hasMx` true for its domain and false for the sister domain; then the doubled
  fetch above.

## Gate

Lock `Worktrees\e2e.lock`: waited while lane 2 held it (R6a-2 merge gate, from 22:20:37), taken atomically at 23:45:41 when free. The first
gate start (BASE 5d077f74) was stopped after its db reset when origin moved; rebased onto 5f5ca3b9 under the lock, then the gate ran from the
reset. Released at 00:25:30 (Eastern) after the reruns below; the last rerun (one file) ran at 12:00 AM Chicago.

| Step | Result |
|---|---|
| db reset, seed:packs, demo:seed | ok (354 migrations, `20261025230225_outbound_imports` among them; 14 new pack versions seeded) |
| e2e `conversations.spec.ts` alone (C212) | **16/16** passed (2.5 min, from 10:50 PM Chicago); the old spec failed at 10:53 PM (above) |
| test:db | 168 files, **8299/8299** PASS |
| unit | 315 files, **6584/6584** |
| int (verbose: `LEDGER\task-r6a-4-int.log`) | 92 files, 937/938 (1,267 s); two problems, neither from this task's code: (1) `outreach-imports.test.ts` did not load (`Cannot find package '@duckdb/node-api'`: R6a-2's new dependency, not installed in this worktree after the rebase); (2) `reply-suggest.test.ts` "editing a suggestion sent later ..." expected `edited`, got `suggested` (time of day, below) |
| `npm install` (lockfile unchanged), then reruns | `outreach-imports.test.ts` **8/8**; `reply-suggest.test.ts` 6/7 at 11:24 PM Chicago (the same failure, reproduced), then **7/7** at 12:00 AM Chicago |
| typecheck | gate run failed only on `@duckdb/node-api` (3 errors, the same missing install); after `npm install`: pass |
| lint | 0 errors, 2 warnings (the two existing `.superpowers` mock-src files) |
| build | gate run failed only on `@duckdb/node-api` (module not found); after `npm install`: pass (`/api/outreach-worker` listed) |
| gen:types | no diff (line endings only; restored) |
| npm audit --omit=dev | 0 vulnerabilities |
| e2e `booking-after.spec.ts` alone (C210) | **6/6** passed (1.3 min) |
| demo:reset | ok |

The `reply-suggest` failure has the C212 cause: its `openZone()` takes the first zone at 12:00-18:59 (Honolulu at 18:xx late in the Chicago
evening), schedules an hour ahead and edits to two hours ahead, 20:xx there, inside the quiet hours. The edit then answers
`{ ok: true, data: { quietUntil } }` without saving, so the mark stays `suggested`. It fails from about 11:00 PM to midnight Chicago on feat
without this task's code. Not changed here (not in this task); a candidate carry (C213, proposed): edit to half an hour after the first
time, or pick the zone from 12:00 to 17:59.

## Newest-body pins (EN428 C24)

Nothing in SQL is re-created or called: no migration (none needed, see the area check above). `private.email_canonical` is matched through
`tests/fixtures/outreach/addresses.json` only (its body: `20261025192817_outbound_core.sql`, fix round 1).

## Verify-first

- RFC 7505 (https://www.rfc-editor.org/rfc/rfc7505.html, read 2026-10-25), §3: a null MX is a single MX record with preference 0 and the
  exchange "." (a zero-length label), and a domain with one "MUST NOT advertise any other MX RR". `hasMx` treats an exchange of "" or "." as
  none.
- Cloudflare's email obfuscation (https://developers.cloudflare.com/waf/tools/scrape-shield/email-address-obfuscation/, read 2026-10-25):
  visible addresses are replaced with "[email protected]" links and decoded by an injected script; addresses in `script`, `noscript`,
  `textarea`, `xmp`, `head` and `template` are left alone. **Not verified from a primary source:** the encoding itself (the first byte is
  the key, each next byte XOR the key, in an `/cdn-cgi/l/email-protection#<hex>` link or a `data-cfemail` attribute). The page does not
  describe it; it is the widely known form, and the fixture is built with it. A real protected page is the check.
- Licence number formats: read from R6a-2's parsers on origin (`src/lib/outreach/sources/licences/{florida,tdlr,tsbpe}.ts`) and their
  fixtures, not from the boards.

## Decisions and deviations

1. **`prescreen` takes an optional third argument, `dns`** (the resolver, "overridable in tests"; default `node:dns/promises`), and its
   failure carries **`phoneOnly: boolean`**: true for 401/403 and for robots.txt closing the site (spec step 5, feasibility §6 item 7:
   those leads stay phone-only), false for dead, parked, national-brand and non-HTML sites. The brief's union could not tell a 403 from a
   404. `hasMx` and `resolves` take the same optional `dns`.
2. **`ParsedPage` gains `mailto` and `cf_emails`** (`parse.ts`), since `findAddresses` is pure over pages and `links` holds only http(s).
3. **`readSite` is exported** from `src/lib/business-audit/server.ts` so the doubled fetch is measured on the audit's real read.
4. **`restrictedLead`** is the name of EN424's name-or-domain rule (the brief named only its result, `skip: 'restricted_word'`).
5. **`confirmOwnSite` takes the record's own licence numbers** (as its interface says); R6a-5 reads them from
   `licence_records.licence_number` for the record. Passing a whole state's numbers would let a ZIP code or street number match a five-digit
   TSBPE number.
6. **The lead-gen flag** uses what the pre-screen has (the domain and the home page): no licence number shown, and a keyword domain or a
   broad city list. The spec's "generic or inconsistent name" and "no licence-file match" need the record; R6a-5 holds both (ponytail
   comment in `leadgen.ts`).
7. **Pages read are same-site only**, the privacy page too: a policy hosted by another service is not read (it would also fail the
   own-site check). Ponytail comment in `read.ts`.
8. **Registrable domain** is the last two labels (three under a two-part country suffix), not the Public Suffix List; a site under a shared
   platform domain (example.wixsite.com) reads as the platform's. Ponytail comment in `confirm.ts`.
9. **The personal flag leans safe:** an address is personal unless it holds a role word, the site's whole name or a trade word.
10. **A DNS failure or timeout is "no"** for `resolves` (the pre-screen fails `dns`) and for `hasMx` (the address is not confirmed).
11. **The area check covers every run kind's area names**, not only prospecting runs (win-back runs carry no areas today).
12. **C210 and C212** are spec fixes only; no product code changed for them.

## Concerns

- The gate's first int, typecheck and build runs failed on the missing `@duckdb/node-api` install after the rebase (environment, fixed by
  `npm install`; the lockfile did not change). Any worktree that pulls R6a-2 needs an `npm install`.
- `reply-suggest.test.ts` "editing a suggestion sent later" fails from about 11:00 PM to midnight Chicago on feat (proposed C213, above).
- The Cloudflare encoding is not verified from a primary source (above).
- The finder reads the home page twice before the audit reads it a third time (C26, carried).
- The integration run prints a `MaxListenersExceededWarning` (11 secureConnect listeners) from the reader against the site mock; earlier
  gates' logs have it too (`merge-r6a-1-int.log`, `task-r6a-2-int.log`), so it does not come from this task.

## What still needs a real site or a person

- A live check on real sites (R6a-5's pipeline or by hand): the parked markers, the lead-gen flag's rate, a real Cloudflare-protected page,
  real privacy notices, and real DNS answers (MX and A) under the 2 s timeout. Nothing in this task touched the network.

## Fix round 1 (review `task-r6a-4-review.md`: Spec ❌, Quality: changes needed; Ruling EN441)

| Commit | Subject |
|---|---|
| cc2b69da | fix(outreach): R6a-4 fix round 1 (EN441): notices fail closed, best privacy link read anywhere, first names personal, m1-m8 |
| 6692e30e | test(e2e): C210 (review m10) the keyboard reschedule always moves to another day |

### What changed

- **C1 (fail closed), `notice.ts`.** A sentence (read as its words, punctuation gone, so "not, under any circumstances, sell" reads as one
  run) is a notice when either:
  - a negation (not, never, nor, neither, cannot, can't, don't, doesn't, didn't, won't, wouldn't, shan't, isn't, aren't, wasn't) comes up to
    six words before a transfer verb; or
  - "no" or "none" is followed, within six words, by a verb form (will, shall, would, could, can, may, do, does, did, is, are, was, were,
    be, been) and then, within three words, by a transfer verb ("under no circumstances will we sell", "at no time will", "in no event be
    sold", "no information is ever sold"). Plain "no" alone is not enough, so "No hidden fees: we provide estimates" is no notice.
  - Transfer verbs: sell, share, disclose, provide, release, rent, trade, transfer, give, lease, distribute, supply, exchange, reveal,
    "pass ... on", "make ... available", in their forms.
  - A negation whose next word is want, wish, like, agree, consent, object, opt, choose, accept, guarantee, warrant, control, "knowingly
    collect", responsible or liable governs something else ("if you do not want us to share", "we cannot guarantee ...") and is skipped.
  - Then: email, personal (personally), contact or details in the sentence make it an **email** notice. Otherwise text-messaging data is
    taken out (sms, text message(s), texting, mobile, cell or phone followed within three words by information, info, data or number(s);
    opt-in data); if information, info or data is still there it is an **email** notice (unsure is a notice); if only text-messaging data was
    named it is **sms_only**. So "We will not share your personal information or phone number" is an email notice, and "Mobile opt-in data
    will not be shared" stays sms_only.
  - The CCPA link wording is still removed first. The comment now says what the code does.
  - `tests/fixtures/outreach/notices.json` (52 entries, read by `notice.test.ts`): the brief's 3 cases, the review's 14 phrasings, 12 more
    real-world variants (10 email, 2 SMS-only), 17 cases from round 0's tests and 6 new ones. 13 of the 52 are sentences with no notice
    ("Your Privacy Choices", "If you do not wish to have your information shared ...", "We may share your information with service
    providers ...", "You can opt out of sharing ...", "We cannot guarantee the security of data you send us", "Technicians are not available
    on Sundays. Contact us ...", the CCPA link wordings and the earlier ones). Every one passes.
- **I1, `read.ts`, `confirm.ts`, `addresses.ts`.**
  - The privacy link is the best one among all pages read: rank 0 for privacy policy, notice or statement; rank 2 for choices, do not sell,
    opt-out, ccpa, cookie or privacy rights; rank 1 otherwise. At the same rank the site's own link beats another host's, then page order.
    Platform hosts (the reader's `isPlatformHost`, such as Google's policy page behind a reCAPTCHA notice) are skipped.
  - A link to another host is read through the same reader (robots.txt, the SSRF guard, the per-host gap).
  - `confirmOwnSite`: only the home page (the first page, at its final address) must be on the record's registrable domain, and only pages
    on that domain can confirm by phone or licence.
  - `findAddresses`: addresses only from pages on the home page's registrable domain; the notice from every page.
- **I2, `addresses.ts`.**
  - A word of the local part (outside role words) that is or begins with a common first name makes the address personal, whatever the
    domain. The list is the 100 most common male and 100 most common female first names of the 1990 US census (source note in the code:
    https://www2.census.gov/topics/genealogy/1990surnames/dist.male.first and dist.female.first, read 2026-10-26), plus 43 common short forms
    (ours; "mike" is not in the census top 100).
  - On a free-mail domain only the site's whole name makes an address the business's: the trade-word exemption is gone there.
  - A role address that also holds a name ("joe.sales@") is role and personal.
- **m1:** `findAddresses([home, privacy, sms]).notice` is `email`. The review's mutant M1 (last notice wins) is killed: 1 test fails.
- **m2:** the local part starts and ends with a letter or digit (`SHAPE` and `IN_TEXT`); "sales.@" is not an address.
- **m3:** `/cdn-cgi/` paths are never read.
- **m4:** after a licence word the number needs 5 digits or more, so "licensed since 2005" is no licence.
- **m5:** `registrableDomain` treats wixsite.com, godaddysites.com, business.site, square.site, myshopify.com, github.io and `<state>.us` as
  suffixes. `keywordDomain` judges the site's own label (`dallas-ac-repair.wixsite.com` is a keyword domain; "ac" counts as a trade word
  before repair, service or install).
- **m6:** a banned word's boundaries are letters only: "Loans4Less", "Credit2Go" and "Profit4U" are hits, "Refunds4All" is not. R6b-1's SQL
  copy must read words the same way (comment in `words.ts`).
- **m7:** a licence number of five digits or fewer counts only when written with a board's letters (CAC, CFC, CMC, CGC, CBC, CRC, CCC,
  CPC, EC, ER, RA, RF, TACLA, TACLB, RMP, MPL, M, J) or right after a licence word ("Lic.", "License #", "Reg."); "40001 Main St", "TX
  75201" and "Suite 40001" do not.
- **m8:** 429 and 503 are `http` with `phoneOnly: true`, like 401 and 403.
- **m9:** carried to R6a-5, not built: one reader per site for the finder and the light audit, so the audit's first request waits its turn
  too (noted in `read.ts`'s header), and never call `readSitePages` after `prescreen` answered `phoneOnly` (a note for R6a-5's brief; not
  in the code).
- **m10 (C210):** the keyboard reschedule always moves off the booking's day: ArrowRight to the next day, or Shift+Tab to "Next month" and
  the first open day there when the booking is on the month's last day. Cause, as the review said: when the first open day has one start
  left (about 16:00 to 16:59 Chicago), the reschedule's first open day offers only the booking's own time.

### Failing first (EN413)

Unit, on cc2b69da's parent with the new tests (`npx vitest run tests/unit/outreach`): **31 failed, 149 passed** (14 files):
- notice: the 14 review phrasings and 4 variants ("None of your personal information will be shared, sold, or rented.", "We do not provide
  your email address to marketers.", "Personal data will in no event be sold to third parties.", "We cannot share or sell the information you
  give us."), each `expected null to be 'email'` or `expected 'sms_only' to be 'email'`;
- confirm: "a short licence number needs its board letters or a licence word next to it" (`expected true to be false`), "a home page on
  another registrable domain fails ...; a later off-site page never confirms" (`expected false to be true`), "registrableDomain keeps a site
  under a site builder's domain ..." (`Expected: "joes.wixsite.com"`, `Received: "wixsite.com"`);
- addresses: first names personal, the local-part ends, addresses only from the home page's domain (`expected { …(2) } to deeply equal
  { addresses: [ { …(6) } ], …(1) }`);
- prescreen: "a 429 or 503 is phone-only too"; read: "a privacy policy beats privacy choices ...", "a privacy policy hosted on another domain
  is read ...", "a Cloudflare email-protection link is not read"; words: "digits are not letters ..."; leadgen: "licensed since 2005 ...",
  "a keyword name under a site builder's domain ...".
- Passed on the old code, as expected: m1's new assertion (the code was right; the test kills the mutant now) and "the best privacy link is
  read: a page read later can hold it" (the old first-same-site rule happened to pick it).

After the code: 14 files, **180/180**; `outreach-site.test.ts` 5/5; lint and `tsc --noEmit` clean.

m10, reproduced by leaving the booking's day one start (a temporary line in the spec, never committed, that narrows that weekday's
availability rule to the booking's own hour), under the lock at 01:31:
- old spec: **1 failed**, `booking-after.spec.ts:131`: the move did not happen (`expect(locator).toBeFocused() failed`, "Your booking is
  moved" not found). The failure point differs from the review's prediction (Tab never reaching a time); either way the old spec fails then;
- new spec: **6/6 passed** (1.3 min).
- Not exercised: the month's-last-day branch (Next month) runs only when the booking falls on a month's last day.

### Merge gate and push

Origin had not moved (5f5ca3b9), so no rebase and no `npm install`. Full gate under the lock (01:35:01 to 02:42:56): test:db 8299/8299,
unit 6632/6632, int 946/946 (`LEDGER\merge-r6a-4-int.log`; `reply-suggest.test.ts` passed, it ran at about 00:58 Chicago), typecheck,
lint (0 errors, the 2 known warnings), build, gen:types (no diff), **whole e2e 482/482** first run (`LEDGER\merge-r6a-4-e2e.log`), audit 0
vulnerabilities, demo:reset ok. Pushed `origin/feat/automation-engine` 5f5ca3b9..6692e30e as a fast-forward. Details in
`LEDGER\merge-r6a-4-report.md`.

Status after fix round 1: DONE.
