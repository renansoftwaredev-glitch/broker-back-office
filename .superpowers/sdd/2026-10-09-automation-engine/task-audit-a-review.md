# Audit Batch A review: Tasks 1, 4, 6, 5 (industry checks, med-spa pack and healthcare guard, reader, speed service, fingerprints and site rules)

Reviewer: task reviewer, 2026-10-22. Lane 2, `feat/lane2-audit-a` 4e4a4b16..253ce7de (6 commits, pushed). Read: the spec and plan (branch
copies), `audit-plan-refresh.md`, the brief, the report, the package, rulings EN365–EN367 and EN374 (progress.md), and every changed file
except the spec and plan copies. Probes and mutations ran in `Worktrees\lane2` and on the lane 2 database (563xx); every database probe ran
inside one `begin; … rollback;` file under `ON_ERROR_STOP=1`, and afterwards the database still held one agency, the trigger as migrated and
no API grant. No Playwright: lane 1's R5a-1 gate holds `e2e.lock`. My probe test files were deleted; every mutation was reverted (the tree
shows only the untracked `design/built/33/` that was there before). Nothing staged or committed.

## Verdicts

- **Spec: compliant except two gaps.** Every planned file and interface of T1, T4, T6 and T5 is built, with the refresh's changes (one
  door in `net.ts`, audit content in TypeScript, `HELD_PACKS`, `ROBOTS_MAX_REDIRECTS`, the reference PSI host). The report's deviations are
  smaller or safer and acceptable. The gaps: spec §3 rule 4 / §2 Out ("never fetches third-party platform pages") is not enforced by the
  reader (I2), and EN374 is not applied yet (I4; ruled after the build).
- **Quality: Needs fixes.** Four Important findings: the reader takes a body cut short by a timeout or a reset as a whole page (I1), it
  reads Facebook, Yelp and Google Maps pages when given one (I2), `no_consult_booking` is a false lack (with a dollar gain) on a med spa that
  books online (I3), and the EN374 link (I4).

Counts: Critical 0, Important 4, Minor 7, Nit 5.

## What was checked, and passed

**1. The reader's security.**
- SSRF: literals and lookups go through `isBlockedAddress` and the pinned lookup on the http path too (`net.ts:132` keeps `lookup: guard`
  and drops only `servername` for http). Verified: `http://127.0.0.1/`, `https://[::ffff:10.0.0.1]/`, port 8080, `ftp:`, a host resolving to
  169.254.169.254 (tests); a same-site redirect to `www.` whose DNS answers 10.0.0.5 is refused before connecting, and a robots.txt that
  redirects to `http://169.254.169.254/…` is refused and closes the site (my probes). Rebinding: one DNS answer, the socket pinned to it
  (unchanged guard). Port 80: only with `allowHttp`, only `""` port (mutations M1, M2, M5 killed).
- Caps: 2 MB cut and marked (M4 killed); 10 s per call; robots.txt 500 KiB; 3 page redirects, 5 for robots.txt. But see I1 (a cut by time
  or reset is not marked) and M1 (Crawl-delay has no ceiling).
- robots.txt: our token over `*`, merged groups, longest match, Allow wins a tie, `*` and `$`, 4xx open, 5xx and no answer closed, too many
  redirects closed, each origin's own file after a redirect, cached for the reader's life (one audit; under RFC 9309's 24 h). Mutations
  M6, M9, M13, M16–M21 run; M13 survived (Minor M7).
- Public pages only: no query string, no fragment, no cookie, no auth header, no form, `text/html` only, credentials refused. Platform pages:
  I2.
- `net.ts` for the webhooks and the A2P review: the diff is additive. `createSafePost` and `createSafeGet` pass `SafePostOptions` (no
  `allowHttp`), `certificateCode` defaults to false, `servername`, port 443, the `secureConnect` flag and every error branch are as before;
  `lookup`/`request` are now read after the URL check, which changes nothing. Every pre-existing `net.test.ts` case is byte-identical and
  passes. Run: unit `tests/unit/business-audit` + `net` + twilio (13 files, 211 passed); unit `automation`, `a2p-checks`, `webhooks-send`,
  `twilio-card`, `ai/step`, `packs`, `actions/clients` (54 files, 1,794 passed); integration `hooks-out`, `connectors-twilio-a2p`, `engine`
  (3 files, 72 passed).

**2. parse5.** Named by the plan (`npm install --save-exact parse5@8.0.1`) and kept by the refresh (G9, V26). Pinned exactly (`"8.0.1"` in
`dependencies`, not dev; lockfile with integrity). MIT; its one dependency `entities@8.1.0` is BSD-2-Clause (permissive). Imported only by
`parse.ts`. `npm audit --omit=dev`: 0 vulnerabilities (run today).

**3. The healthcare guard (BA006).** Blocks a superuser insert, a move by update (`pack_key` or `pack_version`), an owner's API insert,
`create_client_with_pack` and `apply_pack`; definer with `search_path = ''`; execute revoked. pgTAP `healthcare_pack_guard`, `ai_usage`,
`call_transcripts`: 3 files, 82 passed. Mutations G1 (insert only), G2 (grant to authenticated), G3 (flag ignored) killed; G4 survived
(Nit N3). The four fixture changes are narrow: the two pgTAP files disable only `refuse_healthcare_pack`, around one insert, inside their
rolled-back transaction; the two integration files create their own (random-keyed) pack without the flag, put the client on it, then add
the flag, which is the state a client would be in once the healthcare cell exists. `createClientWithPack` now shows any `CODE_MESSAGES`
code: every entry is an app code with a plain sentence, so nothing leaks.

**4. The PageSpeed service.** The key travels only in the query string to Google; `providerFetch` errors carry codes only, the 400 that
echoes the key is tested, and M26 (key in an error code) was killed. Batch A reads no environment for the key (`runSpeedTest` takes it as an
argument) and `SpeedFacts` holds none, so nothing can reach a client yet; Task 7's `services.ts` must stay server-only. Bands: LCP > 4,000
ms, INP > 500 ms, CLS > 0.25 at p75 (web.dev) and Lighthouse 0–49 / 50–89 / 90–100 match the cited pages (M22–M25 killed). Fixture shape
matches the documented structure (`loadingExperience.metrics.*.percentile/category`, `lighthouseResult.categories.*.score/auditRefs`,
`audits.*.score/details`). Still [S] until the first keyed run: repeated `category` (V9), every response path (V10), CLS's percentile as 100
times the score, the INP key name `INTERACTION_TO_NEXT_PAINT`, and whether `loadingExperience` falls back to origin data.

**5. Fingerprints and signals.** All 13 entries carry a vendor URL and a checked date (accepted by the controller); `source_url` is used
nowhere else, so the HighLevel help-page URL never prints (not a finding source under EN374). Tool names stay in `tool`; every sentence,
need, label and audit string passes `claimProblems` (tests; M31 killed). Whole-label host matching and whole-word matching hold (M35, M36
killed). False lacks: I3, M4, M5; a false "tool seen": M6.

**6. The pack.** `med-spa` new at v1 (held; flags `hipaa`, `before_after_media`; estimates pinned in `content.test.ts`); `ai-agency` 17 → 18
with "Med spa"; hvac, plumbing, roofing and law-firm untouched; the audit content is in `industries.ts`, zod-checked at load, with a test
that it is not in pack JSON (EN367). Pack content tests and schema pass.

## Findings

### Important

**I1. A page cut short by the 10 s timer or a dropped connection comes back as a whole page.**
`src/lib/automation/net.ts:107`, `:155`, `:165`; `src/lib/business-audit/reader.ts:157`.
Once the headers arrive, the timer, a body `error` and a request `error` all resolve with the bytes read so far, and `cut` stays false
(`cut` is set only at `maxBytes`). The reader then returns `html` with `code: null`. Reproduced: a 200 whose body sends
`<html><body><h1>Lumen</h1>` then resets gives `{ code: null, html: "<html><body><h1>Lumen</h1>" }`; a body still trickling at the timeout
gives the same at the `createSafePage` level.
Failure scenario: a slow site serves its home page over 12 s; the reader keeps the first half, and the site rules write "We did not find a
way to book online … / a privacy policy / a phone number on the N pages we read", with the page in the evidence, about things in the half
it never read.
Fix: record whether `end` was reached (for example `complete` beside `cut` in `answered()`), return `cut: true` from `createSafePage` when it
was not, and map that in the reader (READER_TIMEOUT when the timer fired, else READER_TOO_LARGE or a new code) so no absence is drawn from
it. Webhooks and `safeGet` can keep their behaviour.

**I2. The reader reads third-party platform pages it is given.**
`src/lib/business-audit/reader.ts:130-139` (no host check before robots.txt and the page).
Spec §3 rule 4 and §2 Out: the reader "never fetches third-party platform pages (Google Maps, Google Search, Yelp, Facebook, Instagram,
TikTok)". Reproduced with the fake network: `reader.page("https://www.facebook.com/lumenmedspa")`, `https://www.yelp.com/biz/lumen` and
`https://www.google.com/maps/place/lumen` each fetch the host's robots.txt and then the page (`code: null`, status 200).
Failure scenario: a small business with no website lists its Facebook page as its site (common, and Places' `websiteUri` will hand it to
Task 7/9); the audit reads facebook.com, against the spec and the brief, and writes site findings about Facebook's page.
Fix: one refusal in `page()` (all callers route through it) for a short host list matched on whole labels (facebook.com, fb.com,
instagram.com, tiktok.com, yelp.*, google.* with /maps or /search, maps.google.*, maps.app.goo.gl, g.page), returning a code such as
READER_PLATFORM_REFUSED before robots.txt is asked; one test per host. Cross-site redirects are already refused.

**I3. `no_consult_booking` is a lack on a med spa that books online.**
`src/lib/business-audit/site-rules.ts:125-128` with `src/lib/business-audit/industries.ts:121-133`.
The signal is words only and ignores the booking evidence that `no_online_booking` uses. Reproduced: a med-spa page with an Acuity link
detected and "Book your treatment online any time" gives no `no_online_booking` but does give "We did not find a way to book a
consultation online on the 1 page we read on Oct 22, 2026." It carries the `faster_lead_response` gain (money at stake).
Failure scenario: on the sales call the report tells a spa with a working Boulevard or Acuity booking page that it cannot be booked online,
with a dollar figure; one weak signal contradicts a stronger one.
Fix: draft `no_consult_booking` only when no booking was seen (`!seen("booking") && !links.some(isBooking)`), or let a booking link whose
text or path says "consult" count; add the case above as a test.

**I4. EN374 is not applied: the `no_consult_booking` source still names AI.**
`src/lib/business-audit/industries.ts:127-131` (`why_url: https://www.zenoti.com/thecheckin/ai-receptionist-medspa-survey-results`,
`why_basis: "V"`).
The ruling came after the build (report concern 4). Note when fixing: dropping only the link leaves "79% of 1,107 Americans…" as an
unsourced number, which spec §3 rule 5 and Task 12's `auditFactsCheck` refuse. Set `why_basis: "assumption"`, remove `why_url` (the schema
then requires it), and drop or reword the `why` so it carries no survey figure; update `industries.test.ts:96` ("the booking why is the
vendor survey read on its page"). A small test that every `why_url` in `INDUSTRY_AUDITS` and every `url`/`why_url` in the med-spa pack has
no `ai` path token or `TOOL_WORDS` word (case-insensitive) would keep the ruling enforced; `claimProblems` passes this URL because its "AI"
rule is case-sensitive. The other URLs in this batch are clean; the HighLevel fingerprint URL never prints.

### Minor

**M1. A Crawl-delay has no ceiling, and the reader has no deadline.** `src/lib/business-audit/robots.ts:37`, `:74-77`;
`src/lib/business-audit/reader.ts:94-95`. `Crawl-delay: 86400` makes the reader sleep 24 h before each page (probe: `slept [86400000,
86400000]`). The spec asks for the delay "if longer", so this follows it, but the refresh gives the worker `maxDuration = 120`: even
`Crawl-delay: 10` over 15 pages outlasts one run, and a page call cannot be cut short, so the check is killed and re-claimed each tick. Before
Task 7: cap the delay (for example over 10 s, read the home page only and say so) or give `page()` a deadline.

**M2. Concurrent `page()` calls on one site skip the gap.** `src/lib/business-audit/reader.ts:90-98`: `last` is written after the sleep,
so calls that start together all wait for the same slot. Probe: four parallel pages went out at 2 s, 3 s, 3 s and 3 s. Task 7 must read
pages one at a time, or `ask` should reserve the slot before sleeping.

**M3. A deeply nested JSON-LD block throws out of `parsePage`.** `src/lib/business-audit/parse.ts:63-68`: `JSON.parse` copes with 200,000
nested arrays (and `@graph` chains), then the recursive `jsonLdNodes` throws `RangeError: Maximum call stack size exceeded`. A hostile or
broken page fails the whole parse instead of reading as "no data". Make the walk iterative or cap the depth, and keep it inside the
existing `try`.

**M4. Local business data in microdata, or with an IRI `@type`, reads as missing.** `src/lib/business-audit/parse.ts:27-30`, `:111-116`;
`src/lib/business-audit/site-rules.ts:81-83`. Probe: `itemscope itemtype="https://schema.org/LocalBusiness"` with name, phone and address,
and JSON-LD with `"@type": "https://schema.org/LocalBusiness"`, both give `no_local_data` ("We did not find business name, address and
phone marked up for search engines"). Google reads both forms. Strip a `schema.org/` prefix from types and read `itemtype`, or word the
absence as "in the JSON-LD form".

**M5. A page that builds itself with scripts yields a page full of lacks.** `src/lib/business-audit/site-rules.ts:61-128`. Probe: a
`<div id="root">` shell with a title and description gives 11 lacks for a med spa (phone, booking, form, chat, financing, membership,
privacy, gallery, credentials, consult, local data). Every lack is reviewed, but one weak signal (an empty body) produces all of them.
Suggest Task 7 (or `siteFindings`) skip absence findings when the pages read hold almost no visible text, and say "the site needs a browser
to read" instead.

**M6. A link to a vendor's own site counts as the tool installed.** `src/lib/business-audit/fingerprints.ts:67` with `hosts:
["acuityscheduling.com"]` (`:29`) and `link_patterns: ["calendly.com/"]` (`:26`): a blog link to `https://acuityscheduling.com/` or
`https://calendly.com/` gives `tool_seen` ("We saw an online booking tool on your page /blog") and suppresses `no_online_booking`; Task 12
would list it under savings. Require a subdomain for Acuity (`*.acuityscheduling.com` except `www`) and a non-empty path for Calendly links.

**M7. No test that a robots.txt with no answer closes the site.** `src/lib/business-audit/reader.ts:107-108`. Mutation M13 (a robots.txt
fetch error opens the site, code null) survived all 16 reader cases: each existing failure case fails the page too. Add a case where
robots.txt resets or times out while the page itself would answer 200, and assert the page is not requested.

### Nit

- **N1.** `src/lib/business-audit/speed.ts:98-102`: the 60 s abort firing during `response.json()` reports SPEED_BAD_RESPONSE, not
  SPEED_TIMEOUT.
- **N2.** `tests/unit/business-audit/speed.test.ts`: no score of exactly 90 for accessibility; M27 (`<` to `<=`) survived.
- **N3.** `supabase/tests/healthcare_pack_guard.test.sql`: "any version of the pack counts" (migration comment) is untested; G4 (only the
  client's version) survived.
- **N4.** `tests/unit/business-audit/reader.test.ts`: the reader's own refusal of `user:pass@` URLs is untested (M15 survived); low risk,
  since `net.ts` never sends userinfo and `normaliseAuditUrl` refuses it.
- **N5.** `src/lib/business-audit/robots.ts:43`: a 429 on robots.txt opens the site. RFC 9309 allows it (4xx), but Google treats 429 as a
  server error; a site that is rate-limiting us is asking us to wait. Consider closing on 429.

## Mutations (each reverted with the original file restored)

Unit (focused files; "killed" = at least one test failed):
- `net.ts`: M1 http path skips the guard, killed; M2 any port for http, killed; M3 certificate code for webhooks, killed (5); M4 `cut`
  never set, killed (2); M5 http allowed without `allowHttp`, killed (4).
- `reader.ts`: M6 no robots check, killed (3); M7 cross-site redirect allowed, killed; M8 query kept, killed; M9 robots of the first
  origin only, killed; M10 https to http allowed, killed; M11 redirect cap off by one, killed; M12 no gap, killed (2); **M13 robots fetch
  error opens the site, survived (M7)**; M14 non-HTML kept, killed; **M15 credentials kept, survived (N4)**.
- `robots.ts`: M16 Disallow wins a tie, killed; M17 `*` over our token, killed (4); M18 4xx closes, killed (8); M19 no 500 KiB cap,
  killed; M20 `$` ignored, killed; M21 Crawl-delay ignored, killed (2).
- `speed.ts`: M22 LCP `>=`, killed; M23 INP band 600, killed; M24 CLS not divided by 100, killed; M25 lab poor `<= 50`, killed; M26 key
  in an error code, killed; **M27 accessibility `<= 90`, survived (N2)**; M28 mixed content on an http page, killed.
- `site-rules.ts`: M29 signal lack without pages-read evidence, killed; M30 offers ignore the pack's list, killed (2); M31 tool name in
  the sentence, killed (2); M32 booking widget ignored, killed.
- `industries.ts`: M33 `{city}` unchecked, killed; M34 V signal without a link, killed; M38 a gain on a review finding, killed.
- `fingerprints.ts` M35 suffix host match, killed; `signals.ts` M36 substring words, killed; `parse.ts` M37 script text visible, killed.

pgTAP (`healthcare_pack_guard.test.sql` with the mutant applied first, inside the file's transaction): G0 baseline, 9 passed; G1 trigger on
insert only, killed (3); G2 execute granted to authenticated, killed; G3 flag ignored, killed (3); **G4 only the client's own version,
survived (N3)**; G5 `security invoker`, survived (equivalent: members can read `packs`, so definer is not needed; harmless).

## Probes (deleted after)

Truncated body (createSafePage and reader), timeout mid-body, Crawl-delay 86400, Facebook/Yelp/Google Maps/Search URLs, four parallel
pages, a same-site redirect to a private address, a robots.txt redirect to the metadata address, a 429 robots.txt, deep JSON-LD arrays and
`@graph` chains, a med spa with online booking and no consult words, microdata and IRI-typed LocalBusiness, a script-built page shell.

---

## Re-review 1: fix round 1 (253ce7de..94fbe43b, 9 commits)

Reviewer: task reviewer, 2026-10-22. Scope: the fix-round package, the report's "Fix round 1" section, and every changed file at
94fbe43b. Probes and mutations ran in `Worktrees\lane2` and on the lane 2 database (563xx). The one write probe was the pgTAP file with a
mutant, inside its own `begin; … rollback;` under `ON_ERROR_STOP=1`. Afterwards the database still held one agency, no `ba006%` pack and
the migrated function body. No Playwright: lane 1's R5a-1 gate still holds `e2e.lock`. My probe files are deleted and every mutation is
reverted; the tree is clean except the untracked `design/built/33/` that was there before. Nothing staged or committed.

### Verdict

**Approved.** I1–I4, M1–M7 and N1–N5 are fixed, each with a test that fails without it (mutations below). Nothing that worked before is
broken. Two new Minors and six Nits remain. Neither Minor blocks the pick. Both are worth fixing before Task 7 starts feeding start URLs
and pages to the reader.

Counts: Critical 0, Important 0, Minor 2, Nit 6.

### The earlier findings

- **I1 fixed.** `net.ts` returns `partial` when the timer fires, the body errors, or the request errors after the headers. Webhooks and
  `safeGet` drop the flag, so they behave as before. The reader marks such a page READER_PARTIAL; READER_PARTIAL and READER_TOO_LARGE
  make up `PARTIAL_CODES`. `siteFindings` treats what a partial page shows as seen, but never treats its absence as missing. An absence
  names only the pages read in full. Title and description need a home page read in full. My probe (a partial home page plus a full
  /about) gives absences judged on /about only, with /about as the evidence. Mutations R9, R10, R11, S1, S3 and S5 were killed. R12
  survived (Nit N4).
- **I2 fixed, with gaps (Minor A).** `ask` is the one funnel: the page, its robots.txt and every robots.txt redirect check
  `isPlatformHost` first, and nothing is sent.
  - Refused, as they should be: `m.`, `l.`, `lm.`, `web.` and `business.facebook.com`; `l.instagram.com`; `vm.tiktok.com`; `m.yelp.com`,
    `yelp.to`, `yelp.co.uk` and `www.yelp.com.au`; `maps.google.co.uk`, `www.google.com.br` and `maps.app.goo.gl`; a trailing dot and
    capitals.
  - Read, as they should be: `sites.google.com`, `notfacebook.com` and `facebook.com.evil.example`.
  - A chain http → https → robots.txt → cdn → `l.instagram.com` closes the site after the cdn hop, with no request to Instagram.
  - A page redirect into any platform host was already refused as cross-site.
  - Mutations R1, R2 and R3 were killed.
- **I3 fixed.** `met_by: "booking"` is set on `no_consult_booking` and on law's `no_free_consultation_path`. The Acuity case is tested.
  Mutations S4 and I1 (the flag dropped from the consult signal) were killed.
- **I4 fixed (EN374).** The link and the 79% figure are gone. The why is now our assumption and carries no number. The new test runs
  every audit why_url and the audit packs' urls through the tool rule in capitals. Mutation I2 (the old link and V restored) was killed (2
  failures). The report also flags the membership pack's `keepme.ai` source, outside this batch. That one is for the controller to rule
  on, if proposals print it.
- **M1 fixed (with Nit N2).** `page(url, notAfter)` and `robots(origin, notAfter)`: a request whose turn comes after the deadline is not
  made (READER_DEFERRED). It reserves no turn, and a deferred robots.txt is not cached. Probe: Crawl-delay 86400 with a 60 s deadline gives
  READER_DEFERRED and no sleep. Mutations R5, R6 and R7 were killed.
- **M2 fixed.** The turn is reserved before the sleep. Probe: four parallel pages with a deadline at +2.5 s take turns at 1 s and 2 s;
  the other two are deferred; a later call takes 3 s. The repository's own test uses fake timers for real concurrency. Mutation R4 was
  killed.
- **M3 and M4 fixed.** The JSON-LD walk is iterative and capped. `https://schema.org/X` reads as X. LocalBusiness-family microdata
  counts. Mutations P1 and P2 were killed. P3 and P4 survived (Nit N4).
- **M5 fixed, but only site-wide (Minor B).** When the pages read in full hold fewer than 100 characters in total, the info finding
  `site_not_readable` appears and no absence is drawn. Mutations S2, S6 and S7 were killed.
- **M6 fixed.** `*.acuityscheduling.com` excludes the vendor's apex and www, and a link pattern needs a path past its prefix. Mutations F1,
  F2 and F3 were killed.
- **M7 fixed.** A robots.txt that fails or breaks off closes the site, and the page is not asked. A partial robots.txt reads as no
  answer. Mutation R8 was killed.
- **N1 to N5 fixed.**
  - N1: a timeout during the body read is SPEED_TIMEOUT (mutation SP1 killed).
  - N2: an accessibility score of exactly 90 is information (SP2 killed).
  - N3: the pgTAP "any version" case kills the old G4 mutant (1 of 10 fails).
  - N4: the reader itself refuses a URL with credentials (R14 killed).
  - N5: a 429 robots.txt closes the site (R13 killed).

Runs at 94fbe43b:
- unit `business-audit`, `automation`, `connectors`, `packs`, `actions/clients` and `ai/step`: 81 files, 2,216 passed;
- integration `hooks-out`, `connectors-twilio-a2p` and `engine`: 72 passed;
- pgTAP `healthcare_pack_guard`, `ai_usage` and `call_transcripts`: 83 passed;
- `typecheck`: 0 errors;
- `eslint` on the 13 changed .ts files: 0 problems.

### Minor

**A. The platform list misses some short and alternate domains of the platforms the spec names.**
`src/lib/business-audit/reader.ts:75-80`.

The probe shows these are read:
- Instagram's short domain `instagr.am`;
- Facebook's `fb.watch`, `m.me` and `messenger.com`;
- `m.google.com`;
- Google's share redirector `share.google`.

The Google pattern only refuses `google.<tld>` itself and its `www.` and `maps.` hosts. That is deliberate, so that `sites.google.com`
stays readable. Each miss can only arrive as an audit's start URL. It costs one robots.txt request and one page request to that
platform's server, and the redirect to the main host is then refused as cross-site.

Failure scenario: a listing whose website is `instagr.am/lumenspa` gets two requests to Instagram, against spec §3 rule 4.

Fix: add the short domains to `PLATFORM_HOSTS`, and refuse every `*.google.<tld>` host except `sites.google.com` (and any other Google
host a business's own site can live on). Add one test case per added host.

**B. The "no readable text" guard counts all pages together, so one plain page lets a script-built home page be judged.**
`src/lib/business-audit/site-rules.ts:48-50`.

Probe: a home page that is only a `<div id="root">` shell, plus a /privacy page with about 280 characters of text, gives 11 med-spa
lacks. One of them is `no_privacy_policy` (see Nit N3). All of them say "on the 2 pages we read", which counts the empty shell as a page
read. The M5 case comes back whenever any single page has text.

Fix: judge absences only on full pages that each hold at least `READABLE_TEXT_MIN` characters,
`fullPages.filter((p) => p.text.length >= READABLE_TEXT_MIN)`, and show `site_not_readable` when that list is empty. Content that was
seen still counts from every page.

### Nit

- **N1.** `src/lib/business-audit/reader.ts:150-152`: callers that share one robots.txt fetch while it is in flight share its outcome. A
  call with no deadline that joins a fetch started under an early deadline also gets READER_DEFERRED (probe). This is harmless if Task 7
  gives every call in a run the same deadline. Otherwise, key the cache entry so that a deferral does not reach a caller whose own deadline
  allows the request.
- **N2.** `src/lib/business-audit/reader.ts:5`, `:119`: `notAfter` is the latest time a request may *start*. A request can still run
  `READER_TIMEOUT_MS` past it. The parameter is also optional, and without it the 24 h Crawl-delay sleep remains. The Task 7 brief should
  say to always pass a deadline of the route's budget minus 10 s. Making the parameter required would enforce that.
- **N3.** `src/lib/business-audit/site-rules.ts:114`: `no_privacy_policy` looks only at links, so a privacy page that was itself read
  (for example, picked from the sitemap) does not count. Also count a page read whose path contains "privacy". This predates the round;
  my Minor B probe surfaced it.
- **N4.** Some branches have no test. Each of these mutations survived:
  - R12: `net.ts:167`, a request error after the headers marked as not partial. This is probably unreachable in Node, because the body's
    own error fires first.
  - P3: `parse.ts:64`, a step cap of 5. No test pins a realistic `@graph` (Yoast emits about 6 to 8 nodes) with LocalBusiness last.
  - P4: `parse.ts:153-154`, JSON-LD against microdata precedence.
- **N5.** `src/lib/business-audit/site-rules.ts:44-52`: when the home page is partial, site-wide absences (phone, booking, privacy,
  social) rest on inner pages only. The sentences are literally true and name those pages. Consider treating a partial home page like an
  unreadable site.
- **N6.** `src/lib/business-audit/fingerprints.ts:26`, `:30`: vendor subdomains such as `help.` or `developers.acuityscheduling.com`, and
  vendor paths such as `calendly.com/pricing`, still count as the tool being installed. This is rare on a business site. A short exclusion
  list would close it.

### Mutations in this round (each reverted)

- `reader.ts`, all killed:
  - R1 (no platform check, 15 failed), R2 (exact host only, 6), R3 (any `*.google`);
  - R4 (turn set after the sleep), R5 (no deadline), R6 (deferred robots.txt cached), R7 (a deferral reserves its turn);
  - R8 (partial robots.txt parsed), R9 (page not marked partial), R14 (credentials allowed).
- `robots.ts`: R13 (429 opens the site), killed.
- `net.ts`: R10 (timer) and R11 (body error) not marked partial, killed; **R12 (request error after the answer), survived (N4)**.
- `site-rules.ts`, all killed: S1 (partial pages judged), S2 (always readable), S3 (title on a partial home page), S4 (`met_by`
  ignored), S5 (evidence lists every page), S6 (signals judged with no full page), S7 (no `site_not_readable`).
- `fingerprints.ts`, all killed: F1 (www counts), F2 (a bare prefix link counts), F3 (the vendor's apex counts).
- `parse.ts`: P1 (the IRI type is not stripped) and P2 (no microdata), killed; **P3 (step cap 5) and P4 (microdata over whole JSON-LD),
  survived (N4)**.
- `speed.ts`: SP1 (a body timeout read as a bad response) and SP2 (accessibility `<= 90`), killed.
- `industries.ts`: I1 (consult `met_by` dropped) and I2 (the EN374 link and V restored), killed.
- pgTAP: G0, the baseline, passes all 10; G4 (only the client's own version) is now killed (1 of 10 fails).
