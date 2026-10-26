# Task R6a-4 review: site and address finder

Reviewed 2026-10-26 on `feat/automation-engine`: 233c86e4 (C210), b3c8d879 (finder), d32d1a47 (C212) on 5f5ca3b9, unpushed. I read the brief,
the report, the package diff, spec steps 4, 5 and 8 and the EN419/EN424 word-ban sections, plus `reader.ts`, `parse.ts`, `server.ts`,
`free-mail.ts`, `private.email_canonical` (`20261025192817_outbound_core.sql`) and `tests/unit/outreach/parity.test.ts`.

What I ran (single vitest files only; no network, no stack use):
- Two temporary probe files (`tests/unit/outreach/site/zz-review-probe*.test.ts`), deleted afterwards. They put phrasings, addresses, hosts and
  link layouts through the shipped functions. The results are quoted in the findings.
- Four mutants, each reverted (`git status` on `src/` and `tests/` is clean afterwards):
  - M1 `findAddresses`, last notice wins (`if (said) notice = said`): **survives** (`addresses.test.ts` 7/7). See m1.
  - M2 `noTransferNotice` without the CCPA strip: killed (2 failed).
  - M3 `confirmOwnSite` without the registrable-domain check: killed (1 failed).
  - M4 Cloudflare key taken from byte 1 instead of byte 0: killed (2 failed).

## Findings

### Critical

**C1. `noTransferNotice` misses common "will not share" notices and calls personal-information notices SMS-only**
(`src/lib/outreach/site/notice.ts:11-17, 22-27`; the comment at 4-5 says the rule "leans to finding a notice", and the probes show the opposite)

This notice is the one automatic guard behind spec step 8, rule 1. It matters for CAN-SPAM's harvesting rule (15 U.S.C. 7704(b)(1), quoted
from memory and not re-read today; no network). Probe results on the shipped code:

- Returned `null`, so the addresses are kept and emailed:
  - "Under no circumstances will we sell or share your email address."
  - "At no time will we sell your personal information."
  - "We will not, under any circumstances, sell your email address."
  - "We will not under any circumstances share your email address."
  - "Your email address will not be released to third parties."
  - "Your email address will not be provided to anyone."
  - "We will never pass on your email address."
  - "Your information will never be made available to third parties."
  - "We never, ever sell your email."
  - "Nor do we sell your personal information."
- Returned `sms_only` (does not refuse) for notices about personal information:
  - "We will not share your personal information or phone number with third parties."
  - "Your personal information, including your mobile number, will never be sold."
  - "We do not sell your personal information or cell phone number."
  - "We never sell your contact details or mobile number."

The causes, in order:

1. `NEGATED` needs white space straight after the negation, so "not," and "never," fail. It also allows at most 2 words between the negation
   and the verb.
2. `NO_SUBJECT` cannot cross a subject after the auxiliary ("will **we** sell").
3. `VERB` lacks release, provide, pass on, make available and supply.
4. `nor` and `cannot` are not negations.
5. In the loop, `SMS.test` runs before `PERSONAL.test`, so any mention of a phone in a personal-information sentence makes it SMS-only.

Failure scenario: a Tampa HVAC site's privacy page says "Under no circumstances will we sell or share your email address". R6a-5 emails
`service@` automatically. The person who approves sees where the address was found, not the policy.

Fix:
- Allow `[\s,]+` after the negation and up to 5 words before the verb. Add `nor` and `cannot`.
- Add an inverted form: `\b(?:under no circumstances?|at no time|in no event|no)\b[^.]{0,80}?\b(?:will|shall|would|do|does|is|are)\b(?:\s+\S+){0,3}?\s+VERB`.
- Add `releas\w*`, `provid\w*`, `pass(?:es|ed|ing)? on`, `mak\w* available` and `suppl\w*` to the verbs.
- Test `PERSONAL` before `SMS`. Make `PERSONAL` skip "information" or "data" when the word right before it is mobile, opt-in, sms or phone, so
  that the 10DLC sentences in `notice.test.ts:24-26` stay SMS-only.
- Add every probe sentence above as a test case.
- Fix the comment once it is true.

### Important

**I1. The privacy page is often not the first privacy-policy link** (`src/lib/outreach/site/read.ts:4-5, 49`; spec ❌)

The brief asks for "the first privacy-policy link". The code reads the first *same-site* link whose address or words contain "privacy".

- Probe: a home page with `Your Privacy Choices` (`/privacy-choices`) before `Privacy Policy`. Only `/privacy-choices` is read, and the
  notice is `null` although `/privacy-policy` says "We will never sell your email address".
- Probe: a policy hosted at `https://www.iubenda.com/privacy-policy/123`. Nothing is read, so the notice is `null`.

Failure scenario: as C1, the notice on the policy page is never seen. The spec puts all 10 notices it found on the privacy pages it read.

Fix:
- Rank privacy candidates. Prefer words with policy, notice or statement, and skip choices, do-not-sell, opt-out, ccpa and cookie.
- Read the best link even when it is on another host. It still goes through the reader, so robots.txt, the SSRF guard and the 1 s gap apply.
- In `confirmOwnSite` (`confirm.ts:29`), require only `pages[0]` (the home page's final address) on the record's registrable domain, and
  count a phone or licence only on pages on that domain. The reader never follows a redirect off the start host, so this keeps "a redirect to
  another registrable domain fails".
- Add both probes as `read.test.ts` cases.

**I2. A person's free-mail address with a trade word is marked not personal** (`src/lib/outreach/site/addresses.ts:27, 50-52`)

Probe: `mike.hvac@gmail.com` and `joe.plumber@yahoo.com` give `personal: false`. Spec step 8 treats person-looking addresses as personal data,
stored only on the lead and deleted with it. Its measure ("36 of 68 found were not a role word") counts every non-role address as personal.
Report decision 9 says the flag leans safe, but the trade-word exemption leans the other way.

Failure scenario: R6a-5 keeps the address on the company record by this flag, and it outlives the lead's deletion.

Fix: on a free-mail domain only the site's whole name exempts an address (`acmeplumbing@gmail.com`); drop the `TRADE` exemption there. Add
both probes to the role/personal test.

### Minor

**m1. The rule that an email notice beats an SMS-only one across pages is untested** (`addresses.ts:69`, `tests/unit/outreach/site/addresses.test.ts:60-67`)

M1 (last notice wins) survives the unit and integration tests, because the email page is always last. Failure scenario: a regression makes
[privacy page with the email notice, SMS page] give `sms_only`, so nothing is refused. Fix: add `findAddresses([privacy, sms]).notice === "email"`.

**m2. Punctuation is kept at the start of the local part** (`addresses.ts:15-16`)

Probe: "Email us at 'info@h.example' or .joe@h.example" gives `'info@h.example` and `.joe@h.example`. The MX check passes on the domain, so the
send bounces and counts toward the bounce slow-down and pause (4 or 6 of the last 50). Fix: the local part must start and end with a letter
or digit (`[\p{L}\p{N}](?:[\p{L}\p{N}._%+'-]*[\p{L}\p{N}])?`) in `SHAPE` and `IN_TEXT`.

**m3. A Cloudflare email-protection link is read as a contact page** (`read.ts:27-30`; `parse.ts:153-155` puts it in `links`)

Probe: `<a href="/cdn-cgi/l/email-protection#…">Contact us by email</a>` makes the finder ask `/cdn-cgi/l/email-protection`. That spends one
of the five page slots and one request on Cloudflare's own page. Fix: skip `/cdn-cgi/` paths in `sameSite`.

**m4. "Licensed" before any 4-digit number counts as a licence** (`src/lib/outreach/site/leadgen.ts:23`)

Probe: "All technicians licensed since 2005." plus an 11-city list is not flagged, because the year matches the first `LICENCE` pattern.
Failure scenario: a lead-gen site with a city list skips "Check these". `confirmOwnSite` usually still catches it, since such sites show their
own tracking number. Fix: in the generic pattern, require the number to hold at least 5 digits or a board prefix, and not to be 19xx or 20xx.

**m5. Platform-hosted sites read as the platform** (`confirm.ts:8-12`, used by `leadgen.ts:15` and `addresses.ts:60`)

Probe: `joes.wixsite.com`, `acme.github.io` and `acme.myshopify.com` give the platform domain; `acme.tampa.fl.us` gives `fl.us`. The
keyword-domain flag then never fires for `dallas-ac-repair.wixsite.com`. The no-licence plus city-list part still applies. See the concern
verdict below for `confirmOwnSite`. Fix (cheap): treat the known site builders' domains (wixsite.com, godaddysites.com, business.site,
square.site, myshopify.com, github.io) and `<state>.us` as suffixes, or use the PSL later as the comment says.

**m6. A digit next to a banned word hides it** (`src/lib/outreach/words.ts:16`)

Probe: "Profit4U Plumbing" gives `null`; "Loan-Star" gives `loan`. Reading "whole word" with digits as word characters is defensible, but
"Loans4Less" and "Credit2Go" then pass the name check (EN424). Fix: make the lookarounds letters only (`(?<!\p{L})…(?!\p{L})`). "refunds"
and "learn" still pass. Pin the same rule in R6b-1's SQL copy.

**m7. A five-digit licence number can match a ZIP code or street number** (`confirm.ts:21`)

Probe: record licence `40001` and the page text "40001 Main St" give `true`. TSBPE numbers are five digits, and Texas ZIPs are too. Texas is
off (EN416), so this is not urgent. Fix: for a number without a prefix and under 6 digits, require the board prefix (RMP, MPL, …) or "Lic"
next to it.

**m8. 429 and 503 answers count as a dead site** (`src/lib/outreach/site/prescreen.ts:46-47`)

A Cloudflare challenge or a rate limit can answer 503 or 429. Those leads are dropped as dead instead of kept phone-only like a 403. Fix: put
429 and 503 with 401 and 403 (`phoneOnly: true`), or give them their own reason for a later retry under the same agent.

**m9. Two readers on one site, back to back, skip the 1 s gap** (C26; integration test lines 117-120)

The finder's reader and the audit's reader keep separate `last` maps. If R6a-5 runs the light audit straight after the finder, the audit's
first robots.txt request lands milliseconds after the finder's last request to the same host. The integration run did exactly that. Carry to
R6a-5: share one reader per site across the finder and the audit, which is the C26 upgrade path. Also, never call `readSitePages` after
`prescreen` returned `phoneOnly`: that would ask a 403 site again, even under the same agent.

**m10. C210 still fails for about an hour each day** (`tests/e2e/booking-after.spec.ts:152-154`)

This was there before the fix. `bookFirst` books the first time of the first open day. When that day has one start left (about 16:00 to
16:59 Chicago: 08:00 to 18:00 hours, 60-minute visits), the reschedule's first open day offers only the booking's own time. The new predicate
then never matches, and `tabTo` fails after 80 tabs. The old "second time" failed in the same window. Fix: when no other time is on the
focused day, press ArrowRight to the next open day; or book the first time of the second open day.

## Concerns: verdicts

- **Interface additions:**
  - `prescreen(url, reader, dns?)` and `phoneOnly` on failure: accepted. The brief's union could not tell a 403 from a 404, and its rules
    need that difference. The parameter is optional and the field only adds to the result.
  - `ParsedPage.mailto` and `cf_emails`: accepted. They are needed for a pure `findAddresses`, they come from the parse already in hand,
    nothing stores parsed pages, and the typecheck passed.
  - `readSite` exported: accepted (one word, used only by the doubled-fetch measurement). It could carry `/** @internal */`.
- **Cloudflare decoding:** the algorithm is right. The key is the first hex byte; each later byte XOR the key gives a byte, and the bytes are
  read as UTF-8. That matches Cloudflare's `email-decode` script as I know it: `fromCharCode(byte ^ key)` then `decodeURIComponent(escape(…))`.
  Both forms are handled (the `/cdn-cgi/l/email-protection#hex` link and `data-cfemail`); a hex string that is too short or not hex gives
  null, and bad UTF-8 fails `SHAPE`. M4 shows the tests pin the key byte. The fixtures were built with the same algorithm, so a real
  protected page in R6a-5's live check is still the proof (carried, as the report says).
- **Lead-gen flag from the domain and home page only:** accepted for v1. It is a flag, never a drop. A lead-gen site it misses still has to
  pass `confirmOwnSite` with the record's phone or licence, which such sites rarely show. m4 and m5 are its weak spots. The name and
  licence-file parts are rightly carried to R6a-5.
- **Same-site pages only:** accepted for the five contact, about and booking pages; **not accepted for the privacy link** (I1). The notice
  is a legal guard, and an off-site or second-ranked policy is still the site's policy.
- **Registrable domain by a label rule:** low risk for `confirmOwnSite`.
  - The reader refuses any redirect off the start URL's host (only `www.` is ignored), so every page `readSitePages` returns shares one host.
    The domain check only matters when the caller's `rec.host` differs from the URL read.
  - The label rule can only merge too much, never split too much:
    - `co.uk`, `com.au` and the other `TWO_PART` suffixes are right.
    - `ltd.uk`, `*.fl.us`, `wixsite.com` and `github.io` collapse to the suffix ("same").
    - Two hosts the PSL calls one domain always share the rule's last 2 or 3 labels.
  - So a sister site on another `fl.us` name would wrongly count as "same"; it cannot happen through the reader, and the phone or licence
    rule still has to pass.
  - The real cost is the lead-gen and personal heuristics on platform hosts (m5).

## The other review points

- **Every fetch through the reader, no retry after a 403:** yes. `prescreen` and `readSitePages` only call `reader.page`, and robots.txt,
  the SSRF guard and the per-site gap are the reader's. Nothing retries, and the integration test pins one agent (`TrifectaAuditBot`). See m9.
- **DNS:** yes. `node:dns/promises` `Resolver` (timeout 2000, tries 1), plus an outer 2 s race per lookup. A null MX is none, and any error
  is "no". There is no SMTP anywhere. The timeout test uses fake timers.
- **Address finding:**
  - The refused prefixes are matched with startsWith, so `noreply-billing@` is refused too.
  - Disposable and placeholder domains are refused; free-mail is kept through the imported `isFreeMail`; sister domains are kept.
  - Script, style, head, noscript and template text are left out by `parsePage`. The probe confirms that mailto and `data-cfemail` inside a
    template or noscript are not collected either.
  - Gaps: m2 and I2. Note for R6a-5: `FoundAddress` has no own-domain marker. A "website by …" agency address is accepted like a sister
    domain, so R6a-5 should prefer own-domain addresses and show other-domain ones for a person's check.
- **`normaliseAddress` matches `email_canonical`:** yes. Both trim the same white-space set (SQL lists U+00A0, U+1680, U+2000–200A,
  U+2028/2029, U+202F, U+205F, U+3000 and U+FEFF), then lower case, then drop trailing dots, then give null for empty, in the same order. The
  test checks every `addresses.json` pair, and `parity.test.ts` pins the fixture to the pgTAP literal.
- **`noTransferNotice`:** the CCPA link alone is correctly not a notice (M2 is killed). The detection itself fails (C1).
- **`bannedWordIn` on the business name and domain:** works. It folds as contentCheck does, matches whole words, reports the longest entry,
  and splits a domain on its punctuation ("fast_loan", "harbor-air-financing", and TLDs such as `.fund`). There is one fixture per word,
  and the test fails if a word has none. See m6.
- **`saveRun` area-name check:** works and is pinned ("Profit Park" is refused before any call, on field `areas.0.name`). The county is
  offered as a fixed example, since the action has no county data; acceptable. Carry: when R6b-1 adds `private.ob_words()`, have
  `outbound_run_save` refuse such names too, because the RPC can be called around the action.
- **C210:** the time dependence is gone for its own case. The spec reads the booking's Eastern day and time (the page shows Eastern;
  `data-day` is YYYY-MM-DD) and skips that one time. It still tests what it tested: a keyboard-only reschedule to a different time, checked
  in the database. The residual window is m10.
- **C212:** right. The default is the next whole Chicago hour after now plus 1 hour, so 1 to 2 hours ahead, with the contact's local time
  between 12:00 and 17:59. Half an hour earlier lands 30 to 90 minutes ahead and between 12:30 and 19:29 at the contact, including Kolkata
  (+5:30), where Chicago's hour falls at :30. It is never in the quiet hours, which start at 20:00 (Sunday's 12:00 opening included). It
  still tests an edit that changes the words and the time in place (":30" against the default ":00"). The same cause in
  `reply-suggest.test.ts` (proposed C213) is rightly left out.
- **The doubled-fetch numbers** (9 + 16 requests, 8.0 s + 15.0 s, 8 URLs asked by both) match `task-r6a-4-int.log:393`.

## Verdict

C1, I1 and I2 must be fixed; the Minor findings can be fixed in the same round or carried (m9 and m10 are carries).

Spec: ❌ (brief items 1 and 4: the first privacy-policy link is not always read, and personal-information notices that mention a phone are
classed SMS-only, against spec step 8's first rule)

Quality: changes needed
