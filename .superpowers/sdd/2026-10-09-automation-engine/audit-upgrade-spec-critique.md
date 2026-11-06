# Critique: audit-upgrade-spec.md, revision 1 (2026-11-06)

Fresh reviewer, read-only. Checked against the brief, `audit-accuracy-research.md` (RS), the saved pages in `Worktrees\audit-research\`, the
audit spec (AT), the code and migrations at `55566c46`, AR §10 and §16, and progress.md EN618-EN620, C388-C390.

**How the saved pages were tested.** Each `raw/*.html` was parsed as text with the repo's parse5 (as `parsePage` does), or scanned with plain
regex. Nothing from a page was run. The probes sit in my scratchpad, not in any repo. They applied §5.2's form rule, looked for hidden markup
around offer words, and counted the URLs in inline script text.

**Counts:** 1 Critical, 9 Important, 20 Minor. **Verdict:** Ready after fixes (end of file).

---

## Critical

### C1. Passes become printed facts, but four of RS's six false passes survive the spec's rules (measured)

- **What is wrong.** §5.2 says the three form false passes "should go". §5.4 hopes to remove the two hidden-text ones. On the saved pages:
  - **minimale** stays a false pass. `minimale/raw/about.html` has a Squarespace `form.newsletter-form` with First Name, Last Name and Email.
    Under §5.2, email is a reach field and name is a who field, so it counts as a contact form. tribeca (Divi search, `type=search name=s`)
    and huntington (`name=q`) are fixed.
  - **rjmedspa membership** is not hidden text. The hit is the nav link "Members" in a Wix dropdown menu (`rjmedspa/raw/home.html`,
    `p#comp-jq3s0y0k8label`), probably the Wix members login.
  - **schrock membership** is not hidden text either. The hit is "structural members" in a FAQ answer inside `<details>`
    (`schrock/raw/booking.html`), which §5.4 counts as shown.
  - **schrock financing** ("Financing Options Designed Around Your Needs", "Explore Financing", `schrock/raw/home.html`) is in markup with no
    `hidden` attribute and no inline `display:none` or `visibility:hidden`.
  - So §5.4 removes none of the three word false passes.
- **Why it matters.** Today a pass makes no row. Under §8.1 every pass is an `ok` row. It counts in "N of M checks passed", it is listed
  under "What works here", and it is drawn in stop 5 ("Financing: shown"). A false pass then becomes a claim to the prospect that we cannot
  back up (deliver-what-we-promise: "never show proof we don't have"). The brief's decision 1 says "The six false passes are fixed too". §12
  sets no target for false passes and only reports them.
- **Fix direction.**
  1. Newsletter rule in §5.2: a group whose only visible fields are name fields plus one email field, or whose form class or id or submit
     text says newsletter, subscribe or sign up, is a sign-up form, not a contact form. Checked: alea's real form is its Squarespace block
     (Name, Email Address, Subject, a checkbox, "How can we help you?" textarea, `alea/raw/booking.html`), so alea loses no pass and no new
     false gap appears on the 23 sites.
  2. Drop the bare word "members" from `OFFERS.membership.words` (`site-rules.ts`, the `OFFERS` table). beautyfix and skinney still pass on
     "Memberships".
  3. Word-based Found sentences quote the page ("Your page / says: 'Explore Financing'"). Then a hit hidden by a style sheet is still a true
     observed fact.
  4. Drop §5.4, `shown_text` and D4's hidden-text half (YAGNI: on the measured pages they fix nothing). Keep D4's other half (phone and
     texting read all text).
  5. In §12, make "0 false passes for contact form, book online and chat on the 23 sites" a target next to 0 false gaps. Add a fixture: a
     Squarespace-style newsletter form with First Name, Last Name and Email.

---

## Important

### I1. The contact-form rule is not RS's truth rule, and what happens to a group that fits no case is undefined

- **What is wrong.**
  - §5.2 says its rule "is the rendered check RS used for its truth [S1 §0]". It is not. RS §0's truth is "2+ text/email/tel fields
    including email or tel, or a textarea". These differ: an email-plus-phone callback form, an email-plus-zip quote form, or a lone
    question textarea is a contact form in RS's truth and not one under §5.2.
  - §5.2 defines three cases: contact, not contact, and unclear ("none whose words can be read"). It does not say what happens to a group
    whose words can be read but that meets no test. Seen on the saved pages: beautyfix's one-field `<form>` (tel, "Phone Number"), the
    `form#email-form` on `willow/raw/home.html` (one textarea), flawless's shipping form (country, province, zip).
- **Why it matters.** If such a group counts as a Gap, the stricter rule makes new false gaps where RS's truth sees a form.
- **Fix direction.**
  - Correct the citation.
  - Add a case: readable words, 2 or more visible fields, an email or tel field, but no who-or-what field → unclear (Couldn't confirm).
    Anything else is not a contact form.
  - Say how words match: by whole tokens, after splitting names on `_ - [ ] .` and on camelCase. Then `form_fields[name]` and
    `contact[first_name]` read correctly.
  - Say `<label for>` is looked up across the whole page. On GoDaddy and Weebly forms the labels carry the only words
    (`coldmountain/raw/contact.html` inputs `input16634…` with labels Name, Email, Phone; `buchner/raw/home.html`).

### I2. One loose group per page lets a single search or password field hide a real form

- **What is wrong.** §5.2 judges a whole group as not a contact form when it has a password field or a `type="search"` field. D2 puts every
  field outside a `<form>` into one group per page. A header search box or a login widget built without a `<form>` then turns the page's
  loose contact fields into "search" or "login".
- **Why it matters.** That is a new false-gap path on exactly the script-built sites this spec is for. D2's ponytail note covers only the
  other direction (two groups merging into a false pass).
- **Fix direction.** For loose fields, remove search, password and cart fields from the group before judging it, instead of labelling the
  whole group. Keep the whole-group rule for real `<form>` elements. Add a fixture: loose GHL contact fields plus a loose `type=search` box.

### I3. A cap of 100 `code_urls` a page drops URLs on Wix pages (measured)

- **What is wrong.** §5.1 caps `code_urls` at 100 a page [A]. Counted on raw pages (inline script text, unescaped):
  - plumbgurus home: 251 distinct URLs. The Wix Chat URL `engage.wixapps.net/chat-widget-server` is number 128.
  - rjmedspa home: 421 distinct URLs. Wix Chat is number 185.
  - westonmock home: 120 distinct URLs.
- **Why it matters.** The `wix_chat` mark still catches these two sites. But any URL fingerprint past number 100 on a Wix page (Podium,
  Intercom, Drift) is lost, and the false gap comes back.
- **Fix direction.** Match each URL against the fingerprint list while scanning, and keep only the matches (cap the matches, say at 20). This
  is simpler than a capped list of candidates, and it has the same shape as §7.3's `request_paths`.

### I4. The fingerprint data shape cannot hold most of the new entries

- **What is wrong.**
  - §5.5 gives each entry `hosts`, `link_patterns`, `paths` and `marks`. Today `link_patterns` match `<a href>` only
    (`fingerprints.ts:398`), and `hosts` match the host only.
  - Most new entries are a host plus a path, and they must match script src, iframe src and `code_urls`:
    - inline loaders: Podium `connect.podium.com/widget.js`, Intercom `widget.intercom.io/widget/`, Drift `js.driftt.com/include/`, Zendesk,
      Smith.ai, Ruby;
    - wildcard hosts with a path: Wufoo and Formstack `/forms/`, Zenoti `/webstoreNew`;
    - Wix Chat `engage.wixapps.net/chat-widget-server`.
  - Two entries have two kinds (Thryv "booking, form"; Birdeye "chat or reviews"), but `Fingerprint.kind` holds one value
    (`fingerprints.ts:337`).
- **Why it matters.** An implementer who reuses `link_patterns` gets no match from inline loaders. The chat false gaps that P5 fixes then
  come back on sites that use those tools.
- **Fix direction.**
  - Add one `url_patterns` field ("host/path-prefix"), matched on every URL source: script, frame, link, `code_urls` and the request URLs.
  - Make the kind a list: `kinds: Kind[]`.
  - Say that a maybe entry has `tool: null`, so it makes no `tool_seen` and no saving.
  - Say what `host_or_link` stores for a hit in page code: the host plus the matched prefix only, never the rest of the path.

### I5. Signals that booking satisfies do not follow book online's third state

- **What is wrong.**
  - `no_consult_booking` (med spa) and `no_free_consultation_path` (law) carry `met_by: "booking"` (`industries.ts:28`, `:129`, `:208`).
    `site-rules.ts:321` skips them only when booking is Found.
  - Book online can now become Couldn't confirm in three ways: a maybe hit in §5.6 (GHL calendar, LiveSite), a request hit in §7.4, or a
    person's "Yes" in §8.2. None of these touches the signal row.
  - `p_unsure` is limited to three keys under `booking` (§13).
- **Why it matters.** A med spa with a GHL calendar gets "Book online: still to check" next to a printed Gap, "We did not find a way to book
  a consultation". That is a false gap, and it breaks EN618.
- **Fix direction.**
  - A `met_by: booking` signal takes book online's state: Found → no row; Couldn't confirm → `unsure`.
  - `p_unsure` also covers those signal keys under check `industry`.
  - `business_audit_finding_confirm` updates the twin row in the same transaction.
  - Simpler alternative: store no signal row while book online is unsure, and derive the signal's state from the book-online item when the
    page is read.
  - Add a mutant either way.

### I6. The 0-false-gap target cannot be measured for pack signals

- **What is wrong.** RS ran with a synthetic pack: prices, financing and membership on every site, and no signals (RS §0). Its truth covers
  10 lacks (RS §3). §12 runs "the sites' real packs". These add signals that nobody has judged on these sites: before-and-after gallery,
  provider credentials, consultation booking, maintenance plan, emergency service, claim help, practice areas, after-hours intake. They also
  drop the offers on insurance and credit sites.
- **Why it matters.** "0 false gaps" cannot be measured for any gap kind outside RS's 10 lacks.
- **Fix direction.**
  - Say the target covers the 10 lack kinds RS measured.
  - Run the script with RS's synthetic all-offers pack, so the numbers compare with RS.
  - Either add hand truth for signals in `truth-overrides.json`, or report signal gaps as "unjudged", outside the target.

### I7. The cover drops two things page 1 prints today, with no ruling

- **What is wrong.**
  - **The live Google strip.** The print route renders `LiveStrip` (`(print)/…/report/page.tsx:39`), as AT §7 item 5 and §8 require
    ("Nearby on Google Maps (live …)"). §11.4's layout has no place for it. Mock C's cover has none either.
  - **"Not checked".** §9.4 says not-checked items are "named under 'Not checked', as today (`report.ts:206-212`)", but §11.4's layout has
    no such line.
  - `report.ts:207` calls a check that is `person`, `queued` or `running` "not checked". The walk calls the items still waiting on a person
    "still to check". A cover that prints both would say "Test call and text: not checked" and "Still to check: Call answered".
- **Fix direction.**
  - Rule on the live strip: either it stays (say where, within the one-page caps), or the cover drops it (say why, with the AT §7 item 5
    reference).
  - Add a "Not checked" line to the §11.4 layout.
  - For walk reports, build `not_checked` from skipped and failed checks only.

### I8. `walk.ts` is a hot file for both lanes

- **What is wrong.** §9.2 and §13 put two things into `walk.ts` (AU-1, lane 1):
  - The item registry with the Found, Couldn't confirm and answer templates. The site rules (AU-2), the speed save (AU-3) and the confirm
    action write those sentences, all on lane 1.
  - The screen view model (`itemStates`, `tileLevel`, `headline`, `walkPart`, the drawing inputs). Lane 2's AU-4, AU-5 and AU-6 build on it,
    and will tune it (Renan's Q2 words, the design pass).
- **Why it matters.** Two lanes then edit one file, which breaks §18's collisions claim. A copy change on lane 2 can also change sentences
  that lane 1 stores.
- **Fix direction.**
  - Keep each stored sentence template with its rule: `site-rules.ts`, `speed.ts`, `people.ts`, and the confirm answers beside
    `confirmAuditCheck`.
  - Make `walk.ts` screen-only: stops, item names, titles, questions, states, tiles, headline and `walkPart`.
  - Give `walk.ts` to lane 2's first task. AU-1 then keeps the migration, kinds, `load.ts`, actions and passes. Lane 2 starts from AU-1
    once merged, with no hand-off of a types commit from a branch still under review.

### I9. Show to prospect before freezing conflicts with AT §3 rule 1, and Q1 does not say so

- **What is wrong.**
  - AT §3 rule 1: "A person reviews every lack before the report exists."
  - D16 and Q1 (default yes) open the show view in `review`. It is built from the current rows, so a prospect on a sales call sees gaps no
    person has looked at.
  - The show view is not the report, but a prospect reads it.
- **Fix direction.**
  - Put the rule-1 tension into Q1's words for Renan.
  - If the default stays yes, the work view shows "{n} gaps not reviewed yet" next to Show to prospect.
  - Or show only gaps a person has opened or confirmed. One small flag would do.

---

## Minor

- **M1 (a).** `src/lib/outreach/preview.ts:101` also calls `detect(pages, [])`, so D9's split changes it. §5.1 says the outreach callers
  "need no change". Also tell lane 2's lead engine that its preview tier will count fewer gaps, because `unsure` rows are filtered out at
  `preview.ts:103`.
- **M2 (g).** §3 lists "the worker, its claim and lease (`server.ts`, `business_audit_claim`)" as kept as it is. §7.1 and §13 change both.
  Reword §3.
- **M3 (j).** §5.3 reads `<template>` text "as text nodes from parse5". parse5 puts a template's children in `content`, not `childNodes`.
  Today's walker (`parse.ts:37`) never sees them. Say to walk `content`.
- **M4 (j).** Squarespace `formFields` on `goodcircle/raw/contact.html` are `{type, id, title, name: true}`. `name` is a true/false flag,
  not a word. Read `type` and `title`. Read only the top-level `formFields`: the same JSON holds `formFieldFormats` with address and phone
  field lists.
- **M5 (f).** §7.5's "at most about 70 s" leaves out a wait.
  - The speed path first reads the home page again (`server.ts:226`). The reader waits as long as the site's Crawl-delay asks
    (`reader.ts:62`), up to `notAfter`, about 80 s in.
  - Google's run can then take 60 s, past the route's 120 s (`route.ts:15`).
  - This already happens today, but the claim is wrong. Fix: start the Google runs only while at least 65 s remain, or reuse the site
    check's full read of the home page from a few minutes before.
- **M6 (j).** Say how the speed check gets `request_pages`. The claim returns only `url` and `pack_key` (`light.sql:75-78`). The check must
  read the booking row's `result` (and the search row's `read` codes, for "read in full") through scopedDb before the runs.
- **M7 (d).** `walkReady` depends on booking `result.reader`. A booking row that failed or was skipped has `result = {}` (`server.ts`
  sets `result` only on success). So a new audit whose site read failed shows the old layout and has no Show to prospect. Base it on
  something every new audit has, such as the audit's start time after the release, or a reader version on the audit row.
- **M8 (j).** Items with two lack keys: 15 (`no_https`, `certificate_problem`) and 23 (`text_no_reply`, `text_slow_reply`). Say which key
  the `ok` row uses.
- **M9 (j).** §11.4 "Stop {n}, they {line}." with the line "They try to book" prints "they They try to book". Add a phrase per stop ("try
  to {book_what}"), as mock C prints "Stop 5, they try to book a visit."
- **M10 (b).** The maybe list leaves out two of RS's one-site observations: the Boulevard loader `static.joinboulevard.com/injector.min.js`
  (minimale, inline) and Mindbody's `widgets.healcode.com`. Add them, or say why they are left out.
- **M11 (i).** §22 step 1 also turns on the receptionist's knowledge refresh. It runs inside the audit worker once `audit_worker_url` is set
  (`route.ts:205-212`; `release-7c-report.md:567`). Say so in Renan's step.
- **M12 (i).** "Accessibility check" counted as "passed" can read like a compliance claim (AT §3 rule 7). Name the item "Automated
  accessibility score", and keep "Automated checks find only some problems." wherever it is counted for the prospect.
- **M13 (c).** Drawing 4 prints "no reply in 48 hours". 48 hours is our [A] threshold (`thresholds.ts:37`), and AT §3 rule 5 words a
  threshold as "our threshold". Print what was seen instead ("No reply by Wed Nov 4, 10:20 AM"), as mock C's proof line does.
- **M14 (i).** Drawing 1 copies a Google result card with the business name. Draw it plainly as a sketch, with no Google logo or Google
  styling, and a caption such as "A sketch of a search result". Then no one reads it as a screenshot of Google.
- **M15 (c).** The "On Google Maps" `ok` row (§13 `start_impl`) comes from picking a candidate in Google's Text Search results. No person
  viewed the listing, which is what AT §7 item 4 means by an observation. Word the evidence as what happened ("Chose the business's listing
  from Google's search results"), and say it stores no Places value beyond the existing `place_id`.
- **M16 (j).** A Found item cannot become a Gap: Dismiss only removes it from the count. Let the same confirm definer take "It is not there"
  on a Found site item (person evidence, `lack`). A false pass the team spots then becomes a true gap instead of disappearing.
- **M17 (h).** Between AU-1's merge and AU-4's, the old work view prints `unsure` as a raw word (`words.ts:50` `FINDING_KIND` has no entry)
  and lists `ok` rows as "Good" in among the gaps. Add the word, or hide those rows, in AU-1.
- **M18 (h).** AU-7's demo seed must write evidence rows for every seeded `ok` and `unsure` row (BA014). Demo audits skip the automated
  checks (`light.sql`, `v_demo`), so the seed must also write the booking row's `reader: 2`. Say so.
- **M19 (j, YAGNI).** AU-4 keeps a second layout for audits read before this spec. Very few exist (staging audit 1). Simpler: no old-style
  stops view. Old open audits keep today's list, or are run again. Same for §6: the builder table drives one team label. Keep the builders
  whose markers change a state (GHL, Squarespace, Duda with LiveSite, Square Online) and read the generator meta for the label. The other
  signatures each need a fixture for no change in behaviour.
- **M20 (g, h).** Smaller gaps:
  - Mock C's "15 of 23" counts its 3 still-to-check items in M (tile "2 of 5 passed · 1 gap · 2 need you"). Under §9.4 the same audit reads
    "15 of 20 checks passed · 3 still to check". This follows the brief, but §15's table of changes should list it for Renan.
  - Add pgTAP cases for the claim gate with booking `failed`, `skipped` and `person`, and with a light audit held by
    `business_audit_light_claim` (`20261026180642_outbound_pipeline_fixes.sql:54-80`). Add mutants for the gate condition and the
    origin-only delete.
  - The Wix Chat and GHL form entries cite observations that include test sites (plumbgurus and rjmedspa; beautyfix and cisco). Their result
    on those sites is not independent evidence. Note that in §12.
  - The print view signs the picture with the service role. Do it through the allow-listed action file (`auditPictures`), not a new
    admin-client call in a page.

---

## Verified, holds as written

- The code facts F1-F5 and the cited lines are right: `server.ts:155`, `:39-40`, `:226-227`, `:291-303`, `:430`, `:44`; `parse.ts:123-144`;
  `site-rules.ts:102`; `speed.ts:18`, `:70-77`, `:97-101`; `checks.ts:118`; `thresholds.ts:22`, `:29`, `:32`, `:37`, `:44`; tables
  migration `:34`, `:59`, `:112`; `common.ts:250`; `audit-controls.tsx:48`, `:94`; `business-audits.ts:30-33`. The newest `check_save`,
  `claim`, `settle`, `start_impl` and `findings_replace` are in `20261026035730_business_audit_light.sql`. The newest `business_audit_review`
  is in `20261105150100`.
- On the raw pages, the patterns as specified resolve all 9 false gaps:
  - trifecta and prestigious: the loose fields read as a contact form;
  - cisco: the `/widget/form/` iframe;
  - prestigious chat: the escaped loader in `__NUXT_DATA__`;
  - plumbgurus and rjmedspa: the `"appDefinitionName":"Wix Chat"` mark;
  - goodcircle: the Cognito script and a readable `formFields`;
  - trifecta booking and ksk booking become Couldn't confirm (GHL calendar data, white-label `widget/bookings`, and LiveSite).
- Contract v1 and v2 and `business_audit_review` filter `kind = 'lack'`. `ok` and `unsure` never reach 2e, the deal note or the proposal
  feed. `frozenSchema` drops the extra `walk` key.
- Findings change in place (`p_unsure`, confirm) only while an audit is running or in review, which is before contract v2 can read it. So
  `lead_signals.finding_id` never points at a gap that later changed.
- Lock order is the same in both paths: audit first, then findings (`check_save`: check row, audit for update, findings; confirm: audit for
  share, then finding). No deadlock.
- The Next 16 `refresh()` doc supports C389's fix. Report page 2 (AR §10.1) stays as it is: its `open_gaps` come from lack rows only.

## Verdict

**Ready after fixes.** The structure, data model and task split hold. C1 and I1-I5 each change a rule that decides what a prospect reads.
Revision 2 should apply them, then run §12's checks again on the saved pages for false gaps and false passes before the spec goes to Renan.

---

# Re-check 1 (revision 2, scoped)

Scope, as the coordinator asked: (1) C1 and I1-I9; (2) AU-1's data-shape changes; (3) the two corrections to RS's truth; (4) the release
rule and AU-7's move to lane 1; (5) new contradictions. The saved pages were again read as text only (parse5 or regex; nothing run).

**Counts:** 0 Critical, 5 Important, 10 Minor. **Verdict:** Needs revision 3 (end of section).

## (1) The first round's findings

| Finding | State | Evidence |
|---|---|---|
| C1 | **Closed**, with one new edge (R-I3) | §5.2 rule 2 (sign-up), §5.4 (no "members", quotes), §12 target 0 and 0, §12.2 fixture. minimale's about-page form has class `newsletter-form` and a "SIGN UP" button, so it is a sign-up form under either half of rule 2 |
| I1 | Closed | §5.2: RS's truth quoted correctly; three unclear cases; whole-token matching; page-wide `<label for>` |
| I2 | Closed | §5.2 rule 1: loose fields drop their search, password and cart fields first; §12.2 fixture |
| I3 | Closed | §5.3: URLs are matched while scanning, at most 20 hits kept; the fixture puts Wix Chat past the 200th URL |
| I4 | Closed | §5.5: `url_patterns` on every URL source, `kinds[]`, `tool: null` on maybe entries, `host_or_link` is host plus prefix |
| I5 | **Partly closed** | The speed save and a "Yes" or "No" on an `unsure` book online now move the twin rows. "It is not there" on a Found book online does not (R-I2) |
| I6 | Closed | §12.3: RS's synthetic all-offers pack; signals reported "unjudged"; target on RS's 10 lack kinds |
| I7 | Closed (one wording gap, R-M7) | §11.4: `LiveStrip` leaves print for every report (EN621); a "Not checked" line on the cover; §8.4 item 9 |
| I8 | Closed in design; the file table is incomplete (R-I5) | §9.2 and §13: stored sentences stay with their rules; `walk.ts` is lane 2's; lane 2 starts after AU-1 merges |
| I9 | Closed | §11.2: by default Show to prospect opens only once frozen; Q1 restated with the trade-off |

## (3) The two corrections to RS's truth

- **cosmo, membership: confirmed.** `cosmo/raw/about.html` and `services.html` hold "the amazing team members we had the pleasure of
  working with". Neither raw nor rendered pages hold "membership" or "memberships". The only other hit is an image file name,
  `Members-healthplan.jpg`, which is not page text. RS's `cosmo/analysis.json` truth lists membership as present, which fits the bare word
  "members". The cell exists only under RS's synthetic pack: insurance has no real pack.
- **schrock, financing: confirmed, with one caveat.**
  - `schrock/raw/home.html` holds "Financing Options Designed Around Your Needs" and "Explore Financing", with no hiding markup.
  - The block carries `data-anim-extended`. Decoded, it reads `{"desktop":{"trigger":"entrance","animation":"flipInCombo",…}}`.
  - In `schrock/rendered/home.html` that block has `style="visibility: hidden; …"`, as do 2 other animated blocks on the page.
  - **Caveat:** RS's render did scroll (8 steps of 0.5 s, RS §0), and the block was still hidden. "A visitor who scrolls sees it" is
    therefore an inference from the animation's setup, not something seen. Mark it as an inference in `truth-overrides.json` (R-M2).

## Important

### R-I1. The release window is too short, and the `reader` default flips too early

- **What is wrong.**
  - §13 adds `reader` with default 1, then switches the default to 2 in AU-1's migration. To cover the gap it bans releases "between AU-1's
    merge and AU-3's".
  - That window ends too soon. After AU-2, the site rules write `unsure` rows, and AU-1's `check_save` creates the task "Audit: confirm
    what the site reader could not see". But until AU-4 merges, `load.ts` keeps `unsure` rows out of `parts` (§8.1). A release cut after
    AU-3 and before AU-4 would ship items that no screen shows, and a task the team cannot do.
  - The early default also makes every audit that seeds and tests create from AU-1 on a `reader = 2` audit, well before the rules (AU-2)
    and the screens (AU-4) exist. That includes the demo seed (`scripts/seed-demo.ts`, built from `siteFindings` and `personFindings` in
    `scripts/demo-data.ts:1845-1915`) and the e2e fixtures.
  - The rule appears only in §13. The controller plans releases from §18. And the ban stops every other feature's release from feat for
    AU-2 plus AU-3 plus AU-4: about 4 to 5 weeks at the §18 sizes.
- **Why it matters.** Renan can say "ready" during that window (EN383 lets him). The rule then either blocks his release or ships a work
  view that hides items.
- **Fix direction (simplest).** Keep default 1 in AU-1. Switch the default to 2 in a one-line migration in AU-7. AU-7 is already on lane 1
  and already needs AU-2, AU-5 and AU-6 merged, so AU-3 and AU-4 are in by then. Seeds and tests that need the walk-through set
  `reader = 2` themselves.
  - Then no release ban is needed: every `reader = 1` audit keeps today's page.
  - Gate `p_unsure` and the confirm task on `reader = 2` (R-M6), so a `reader = 1` audit never gets an item it cannot show.
  - If the ban is kept instead: extend it to "until AU-3 and AU-4 are both merged", put it in §18 and AU-1's row, and give Renan its cost
    in "What waits on Renan".

### R-I2. "It is not there" on book online leaves its twin rows as passes

- **What is wrong.**
  - §5.6 makes a `met_by: booking` signal (`no_consult_booking`, `no_free_consultation_path`) take book online's state. When book online
    is Found, the twin is an `ok` row: "Your site has a way to book online on your page …".
  - §8.2 and §13 let a person answer "It is not there" on an automatic Found site item. But the confirm definer moves only "the open
    `unsure` twin rows".
  - So after "It is not there" on book online, book online is a Gap, while "Book a consultation" still reads passed, with a sentence the
    person has just shown to be wrong.
  - The row also does not record why a twin is `ok`: from book online, or from its own words. So the definer cannot tell which twin rows
    should move.
- **Why it matters.** It prints a false pass, the very thing C1 closed.
- **Fix direction.**
  - Record the basis on each twin row (one small field, or an evidence row with a fixed note "met by book online").
  - Every change to book online moves the twins whose basis is book online: from the speed save, a "Yes" or "No", and "It is not there".
    Twins Found by their own words stay.
  - pgTAP: "It is not there" on book online turns a booking-based `ok` twin into `lack` and leaves a words-based `ok` twin alone.
  - Add a mutant.

### R-I3. The sign-up rule turns a name-plus-email contact form into a Gap

- **What is wrong.**
  - §5.2 rule 2 calls any group whose visible fields are "only name fields plus one email field" a sign-up form, so not a contact form.
    Rule 2 runs before the unclear rules, so such a group can never be unclear.
  - RS's truth ("2+ text/email/tel fields including email or tel") counts a Name-plus-Email "Contact us" or "Request info" form as a form.
  - So this is a new false-gap path. It comes from my own C1 direction.
  - On the 23 sites it changes nothing. minimale's sign-up form is caught by its wording.
- **Fix direction.**
  - A group is a sign-up form only by its wording: class, id, name or button text with newsletter, subscribe, sign up, signup or join.
  - A name-plus-email group without that wording is unclear (still to check).
  - Add a fixture: a "Request info" form with Name and Email and no sign-up wording → still to check.

### R-I4. The list data cannot give the same counts as the work view

- **What is wrong.**
  - §8.1 and §11.3: `listAudits` adds only each audit's findings (key, kind, status, origin), its `reader` and its picture row.
  - The item states and the "asked when" rules (§9.2) need more:
    - the tests: items 20-23 are still to check while "no matching test" is logged, and item 22 is asked only after a missed call;
    - the booking row's `texting` (item 23) and the social row's `profiles` (item 8);
    - the place choice (item 5) and the pack (items 6, 7 and signals);
    - check-row statuses with their reason codes.
  - Without them, a row's "{N} of {M} passed", its stop marks and its next step can differ from the work view's headline for the same
    audit.
- **Fix direction.**
  - Give `itemStates` one narrow input type, and have `getAudit` and `listAudits` both fill it: tests (channel, outside hours, outcome),
    the two result flags, `place_id`, `pack_key` and check statuses.
  - Frozen audits read their counts from `report.walk`.
  - A unit test pins that a list row's counts equal the work view's headline for the same fixture.

### R-I5. The lane file table leaves out shared seed and test files, and AU-4's e2e needs AU-2

- **What is wrong.**
  - Not in either column:
    - `scripts/seed-demo.ts`, `scripts/demo-audit.json` and `scripts/demo-audit-hvac.json` (the demo seed AU-7 changes);
    - `tests/integration/mocks/site.ts`, the site mock. Lane 2's audit e2e reads it (`tests/e2e/business-audits.spec.ts:5`), and lane 1's
      integration tests use it;
    - the other e2e files that read audits: `demo-audit.spec.ts` (it checks the work view's "On Google Maps now" region and the printed
      report), `demo-readiness.spec.ts`, `readiness-page.spec.ts`, `owner-interview.spec.ts`, `proposals.spec.ts` and `review-fixtures.ts`.
      AU-4 and AU-5 change what these see.
  - The table names `tests/integration/business-audit/**`, which does not exist. The tests are `tests/integration/audit-*.test.ts`, and
    `audit-readiness.test.ts` covers the report, which is lane 2's.
  - AU-4's e2e "answer a still-to-check item" on a fresh audit needs AU-2's rules (no `unsure` row before them), or seeded rows. AU-4
    lists only "AU-1 merged".
- **Fix direction.**
  - Assign each of these files to one lane: the demo seed files to lane 1 (AU-7); the audit e2e files and `review-fixtures.ts` to lane 2.
  - Give the site mock to one lane, and have the other lane only add pages through a new file.
  - Correct the integration paths.
  - Say how AU-4's e2e gets an `unsure` row: seed it in a lane-2 e2e helper through `localQuery` (already used in
    `tests/e2e/demo-audit.spec.ts:3`), or make AU-4 need AU-2.

## Minor

- **R-M1 (2).** The parity test is listed as a Vitest unit test, but a unit test cannot call SQL. Follow
  `tests/unit/outreach/parity.test.ts`: a JSON fixture, a pgTAP literal that checks `private.business_audit_booking_twins()`, and a unit
  test that holds `BOOKING_TWINS` equal to the fixture.
- **R-M2 (3).** Record the schrock financing correction as an inference in `truth-overrides.json`. Quote the entrance-animation setup, and
  note that RS's render scrolled and still showed the block hidden. Optional: one render with a longer scroll to confirm.
- **R-M3 (2).** The definer takes "It is not there" on any automatic `ok` under search, booking, offers, basics or industry. That includes
  code items (page title, description, open to search engines, local business data, https) that a person cannot see by looking at a page.
  Limit it, in the action and the definer, to the visitor items that have a 1-minute question (§9.2).
- **R-M4 (2).** A person's answer appends the person evidence, so `report.ts:128` (`sourceOf`, the first evidence) cites the earlier read.
  That read is dated before the person's look, which the sentence names. Citing the person row instead would print
  `PERSON_SOURCES.booking`, "Our test calls and texts" (`report.ts:79-81`), for a contact form. Fix: cite the person evidence for
  person-origin site findings, under a site source name ("What we saw on your site") with its own date.
- **R-M5 (2).** A `reader = 1` audit still running when AU-3 ships gets `p_unsure` and the confirm task, but its page hides `unsure`
  rows. Gate both on `reader = 2` (see R-I1).
- **R-M6 (5).** §8.1 says "Still to check" everywhere, including the report. §8.4 item 9 limits "Not checked" to skipped and failed rows.
  Say whether item 9 covers walk reports only. If it covers all reports, today's page 1 for `reader = 1` audits (which lists `person`
  checks as "not checked", `report.ts:207`) could no longer be frozen.
- **R-M7 (5).** §5.6 lists "social links" among the visitor items that read still to check on an unreadable site. `no_social_links` is
  information, not an item (§9.3): an `unsure` information row has no item and no question. Say item 8 is "not asked" on an unreadable
  site instead.
- **R-M8 (5).** §7.2 runs Google only when the home page's read row has `code: null`. A home page read in part (`READER_TOO_LARGE`, one of
  `PARTIAL_CODES`) is still a page the reader read and robots allowed, and today it gets a speed run (`server.ts:227` checks `home.html`).
  Allow partial reads for the home run. None of the 23 home pages is over 2 MB; the largest, rjmedspa's, is 1.2 MB.
- **R-M9 (5).** While book online is still to check, its twin rows add their own cards to the to-do strip for one question. Hide twin
  rows from the strip while book online is `unsure`: they are answered with it.
- **R-M10 (2).** If the migration that sets default 2 is pushed before the code deploys (release-7c's order), audits started in between
  read as new but are read by the old code. Flip the default after the deploy, or say the gap is accepted.

## Verdict

**Needs revision 3.** It can be a small, scoped round: R-I1 to R-I5 and the Minors above. No new full critique is needed. A scoped check of
R-I1 (the default and the release window), R-I2 (the twin basis) and R-I3 (the sign-up wording) is enough, because they change the data
shape or a rule that decides a gap or a pass.

---

# Re-check 2 (revision 3, scoped, EN622)

Scope, as the coordinator asked: (1) R-I1 to R-I5; (2) AU-7 back on lane 2, `detect` keeping its signature, and no file in both lanes;
(3) new Critical or Important findings only, plus two Minors that are cheap to state. Checked against the code at `55566c46`.

**Counts:** 0 Critical, 2 Important, 2 Minor. **Verdict:** Needs revision 4 (end of section).

## (1) R-I1 to R-I5

| Finding | State | Evidence |
|---|---|---|
| R-I1 the release window, `reader` | **Closed** | §13: `reader` keeps default 1 in AU-1, and AU-7's own migration sets 2. `check_save` (c) and (d) apply only when `reader = 2`. The confirm definer and `confirmAuditCheck` refuse `reader = 1`. §18 "Releases": no window. §8.1 states the trade-off: a `reader = 1` audit may hold hidden `ok` and `unsure` rows and "shows fewer gaps, never a false one" (see R2-M2) |
| R-I2 the twin basis | **Closed for the case found; one new hole** (R2-I2) | §13: `met_by text check (met_by is null or met_by = 'booking')`. `check_save` (b) carries it, and (c) moves twins only where `met_by = 'booking'`. The definer moves `met_by = 'booking'` twins on all three answers. §16 pgTAP: "It is not there" on book online turns a booking-based `ok` twin into `lack` and leaves a words-based one alone |
| R-I3 sign-up by wording | **Closed** | §5.2 rule 2 decides sign-up by wording only; rule 3 makes a plain name-plus-email group unclear. The §12.2 "Request info" fixture and the §16 cases are there (one edge, R2-M1) |
| R-I4 one count | **Closed** | §8.1: `AuditItemInput` holds findings with `met_by`, tests, `texting`, the profile count, the place choice, the pack, and check statuses with reason codes. Both `getAudit` and `listAudits` fill it. §13 and §16: one `itemStates` for the work view, the list and the report, frozen rows from `report.walk`, and a test that a list row's counts equal the headline. The fields cover every "asked when" rule in §9.2 |
| R-I5 the file table | **Closed as listed**, but the table is not true for AU-1 and AU-7 (R2-I1) | §18 now names the demo seed files, the site mock (lane 1, set from specs through its `pages` map, `tests/integration/mocks/site.ts:42-44`), the seven e2e files and the real integration paths (`tests/integration/audit-*.test.ts` and `outreach-preview.test.ts` exist). AU-4 now needs AU-2 |

## (2) `detect`, AU-7 and the lanes

- **`detect` keeping its signature: true.** `server.ts:155`, `src/lib/outreach/preview.ts:101` and `scripts/demo-data.ts:1853` all call
  `detect(pages, [])`, and §7.1 keeps that call. `SiteInput` does not change. No caller outside `site-rules.ts:102` reads
  `ParsedPage.forms`. `Fingerprint["kind"]` is used only in lane 1 files (`checks.ts:123`, `site-rules.ts:36`, `:73`). So **AU-2 needs no
  edit to `preview.ts` or `demo-data.ts`.**
- **AU-7 on lane 2: sound.** It needs every other task merged; its demo files and demo e2e files are lane 2's; its migration is a new file.
- **No file in both lanes: not true** (R2-I1).

## Important

### R2-I1. AU-1's type changes, and AU-7's default switch, edit files the table gives to the other lane

- **What is wrong.**
  - AU-1 widens `DraftFinding.kind` to include `unsure` (§13, `checks.ts`). But `scripts/demo-data.ts:1777` types `DemoAuditFinding.kind` as
    `"lack" | "ok" | "info"`, and fills it from `d.kind` at `:1870`. So AU-1's typecheck fails unless AU-1 edits `demo-data.ts`, a lane 2
    file. §18 says "AU-1 or AU-2 do not edit" it.
  - AU-1 also adds fields to `AuditDetail` and `AuditFinding` (`origin`, `metBy`, `found`, `unsure`, `picture`, `walkReady`, `builder`,
    `requestPages`, `items`). Unit tests build these as typed literals:
    - lane 2 files: `report.test.ts:21`, `report-readiness.test.ts:25`, `readiness-page.test.ts:24`, `demo-data.test.ts:946-952`;
    - not in the table: `for-proposal.test.ts:29`.
    If the new fields are required, AU-1 must edit all of them.
  - AU-1's person passes add an `ok` `call_not_answered` row for the demo's answered call. Lumen's two calls are both in business hours
    (`scripts/demo-audit.json`: `rang_out` and `answered_live`). That breaks the "one finding of each kind" check in `demo-data.test.ts`
    (`new Set(keys).size === keys.length`).
  - AU-7's switch to default 2 breaks AU-1's pgTAP case "`reader` default 1 after AU-1" (§16). pgTAP is lane 1's in the table.
- **Why it matters.** None of these is a clash between tasks running at the same time: AU-1 merges before lane 2 starts, and AU-7 runs
  after everything else. But the table says "no file in both lanes", which is false as written. An implementer who follows it gets a red
  AU-1 gate.
- **Fix direction.**
  - Make the new `AuditDetail` and `AuditFinding` fields optional, or give AU-1 a shared fixture builder that lane 2's tests then use.
  - Name AU-1's one-time edits as a stated exception, done before lane 2 starts: `demo-data.ts:1777` (type it as `DraftFinding["kind"]`),
    `demo-data.test.ts`'s key-uniqueness check (unique per key and kind, or per item), and any fixture that still needs a field.
  - Put AU-7's default case in its own pgTAP file, and have AU-1's case check only that existing rows read 1.
  - Assign `for-proposal.test.ts` and `tests/unit/actions/business-audits.test.ts` to a lane.

### R2-I2. A twin answered on its own is overwritten by the next answer on book online

- **What is wrong.**
  - The definer moves "every open twin row with `met_by = 'booking'`" whenever book online is answered (§13). It does not look at the twin's
    `origin` or `kind`.
  - A twin can still be answered on its own:
    - §8.2 hides twins from the to-do strip only while book online is still to check;
    - an `ok` twin under check `industry` is a visitor item that offers "It is not there" (§8.2, §13);
    - `confirmAuditCheck` accepts any open `unsure` finding, twins included.
  - Example: a person says "It is not there" on a booking-based "Book a consultation" while book online stays Found. If the team later
    answers book online, the definer moves that twin again and replaces the person's answer and sentence.
- **Why it matters.** It contradicts §7.4's "a Found or a person's answer is never touched", and it loses a person's evidenced answer
  without a trace on screen.
- **Fix direction (either works).**
  - (a) A `met_by = 'booking'` twin is answered only through book online: the action and the definer refuse a direct answer, and the stop
    shows "Answered with Book online".
  - (b) A direct answer on a twin sets its `met_by` to null; the definer moves only twins with `origin = 'automatic'`.
  - Add a pgTAP case: a twin answered directly is not changed by a later answer on book online.

## Minor (cheap to state)

- **R2-M1.** Wording beats a full contact form. Rule 2 (sign-up by wording) runs before rule 4 (contact), so a real contact form with an
  embedded-list id (for example `mc-embedded-subscribe-form`) or a "Join our team" button becomes a sign-up form, then a Gap. Apply the
  wording rule only to groups with no tel field and no message or textarea field. The 23 sites do not change: minimale's sign-up form has
  only names and an email.
- **R2-M2.** Until AU-7, a release after AU-2 hides true gaps that a maybe entry turns `unsure`, from today's page and report alike. The
  confirm task is not made and the definer refuses `reader = 1`, so nobody can answer them. On the 23 sites that is tribeca's chat (the
  HubSpot tracking code; a true gap, §12.4). §8.1 already says "fewer gaps, never a false one"; add for the controller that true gaps can
  drop in that window.

## Verdict

**Needs revision 4.** It is small: R2-I1 is a few lines of table and type notes, and R2-I2 is one rule plus a pgTAP case. Neither changes a
reading rule, so no new run on the saved pages is needed. Once both are applied, the spec is ready for writing-plans.
