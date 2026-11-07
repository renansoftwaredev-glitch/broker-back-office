# Audit upgrade: reading sites properly, and the walk-through screens (EN618–EN623) — design, revision 4 (2026-11-06)

## Revision 4.1 note (controller, EN628)

- **`check_save` guard (AU-1 concern 1, accepted by the AU-1 review):** an automatic finding is never inserted beside an open `origin = 'person'` row of the same key in the same check (each key lives under one check); the person's answer stands (§8.1, §13 `check_save` (a)).
- **Severity of `ok` rows (AU-1 review I2):** every `ok` row stores the severity of the lack it stands for, so a Found that a person turns into a gap ("It is not there") ranks like that gap in the report and in contract v2.

## Revision 4 note

- **What this is.** Revision 3, revised in place to Ruling EN623, the last small round: re-check 2 (the "Re-check 2" section of `audit-upgrade-spec-critique.md`: 0 Critical, 2 Important, 2 Minor). Code is still cited at `55566c46`. No reading rule changed a verdict: the probe was run once more for R2-M1, and every cell matched revision 3's run (still 0 false gaps and 0 false passes after the two truth corrections; still to check 12, or 13 with the request stand-in).
- **Next:** writing-plans.

| Finding | What changed in revision 4 | Where |
|---|---|---|
| **R2-I1** AU-1 and AU-7 edit files the table gives the other lane | The new `AuditDetail` and `AuditFinding` fields stay required (types stay strict). The lane file table now names **AU-1's one-time edits to lane 2 files** as an exception, safe because AU-1 merges before lane 2 starts: the kind type at `scripts/demo-data.ts:1777`; the fixtures in `report.test.ts`, `report-readiness.test.ts`, `readiness-page.test.ts`, `tests/unit/scripts/demo-data.test.ts` and `for-proposal.test.ts`; and the one-finding-per-key check at `demo-data.test.ts:1017`, which becomes one per key and kind. AU-7's "default is 2" pgTAP case gets its own file, and AU-7 updates AU-1's "default is 1" case to check only rows made before its migration (an exception the other way, safe because AU-7 runs last). `for-proposal.test.ts` is lane 2's, `tests/unit/actions/business-audits.test.ts` lane 1's | §16, §18 |
| **R2-I2** a twin answered on its own is overwritten by book online | A direct answer on a twin row ("It is not there" or a confirm) clears its `met_by`: from then on it is the person's own answer, and no later answer on book online moves it. A pgTAP case and a mutant | §5.6, §8.2, §13, §16 |
| R2-M1 wording beats a full contact form | The sign-up wording applies only to groups with no phone field and no message field | §5.2 |
| R2-M2 maybe matches hide true gaps on `reader = 1` audits | A maybe match turns a gap into still to check only on `reader = 2` audits; a `reader = 1` audit keeps today's gap, so today's page loses no true gap between AU-2 and AU-7 (on the 23 sites, tribeca's chat). In AU-2, with a test | §5.6, §8.1, §18 |

## Revision 3 note

- **What this is.** Revision 2, revised in place to Ruling EN622: re-check 1 (the "Re-check 1" section of `audit-upgrade-spec-critique.md`: 0 Critical, 5 Important, 10 Minor, "Needs revision 3"), the coordinator's directions, and Renan's three answers of 2026-11-06 (now in §20; §21 has no open question). Code is still cited at `55566c46`. Where this table and a section differ, the section wins.
- **The probe was run again** (§12.4), because R-I3 changes a form rule: no verdict changed. **0 false gaps and 0 false passes** on RS's 10 lack kinds across the 23 sites after the two truth corrections (1 and 1 against RS's truth as recorded, both truth errors). Still to check is now 12 cells, not 14: R-M7 makes social links information and local data a code item on the unreadable site, so neither counts. With the rendered request lists as Google's stand-in it is 13.
- **Next (EN622):** a scoped check of R-I1, R-I2 and R-I3; then writing-plans.

| Finding | What changed in revision 3 | Where |
|---|---|---|
| **R-I1** the release window is too short; `reader` flips too early | `reader` keeps default 1 in AU-1. AU-7 switches the default to 2 in a one-line migration, once AU-2 to AU-6 are merged. Only `reader = 2` audits get the speed save's still-to-check step and the confirm task. The no-release window is dropped: feat stays releasable between tasks, since every `reader = 1` audit keeps today's page. Seeds and tests that need the walk-through set `reader = 2` themselves | §8.1, §13, §18 |
| **R-I2** "It is not there" on book online leaves its twins as passes | Each twin row records its basis in a new `met_by` column ('booking' when its state comes from book online; null when its own words found it). Every change to book online (the speed save, Yes or No, "It is not there") moves the twins whose basis is book online; twins found by their own words stay. pgTAP and a mutant | §5.6, §7.4, §8.2, §13, §16 |
| **R-I3** the sign-up rule turns a name-plus-email form into a gap | A group is a sign-up form only by its wording (newsletter, subscribe, sign up, signup, join in its class, id, name or button text). A plain name-plus-email group without that wording is unclear: still to check, never a gap. A "Request info" fixture with Name and Email | §5.2, §12.2 |
| **R-I4** the list cannot give the work view's counts | One narrow input type, `AuditItemInput` (findings, tests, the booking row's `texting`, the social row's profile count, the place choice, the pack, check statuses and reason codes), filled by both `getAudit` and `listAudits` (AU-1); the list and the work view call the same `itemStates`; frozen audits read their counts from `report.walk`; a unit test pins that a list row's counts equal the work view's headline | §8.1, §11.3, §13, §16 |
| **R-I5** the lane file table is incomplete | The table now names the demo seed files, the site mock, the seven e2e files that read audits and the real integration paths (`tests/integration/audit-*.test.ts`); `audit-readiness.test.ts` goes with the report (lane 2). AU-4 needs AU-2 for its e2e, which sets `reader = 2` on its audit. `detect` keeps its signature (`detectRequests` is added beside it), so AU-2 no longer edits `scripts/demo-data.ts` or `preview.ts`, and **AU-7 returns to lane 2**, beside the demo e2e files it changes | §5.1, §7.1, §18 |
| R-M1 a unit test cannot call SQL | The twin parity follows `tests/unit/outreach/parity.test.ts`: a JSON fixture, a pgTAP check of `private.business_audit_booking_twins()` against it, a unit test of `BOOKING_TWINS` against it | §13, §16 |
| R-M2 the schrock correction | Recorded as an inference in `truth-overrides.json`: the animation setup is quoted, and RS's render scrolled and still left the block hidden | §12.3, §12.4 |
| R-M3 "It is not there" on code items | Only on the visitor items that have a 1-minute question, in the action and the definer | §8.2, §13 |
| R-M4 a person's answer cites the earlier read | Person-origin site findings cite their person evidence under "What we saw on your site", dated the day the person looked | §11.4 |
| R-M5 a running `reader = 1` audit gets the new step | Covered by R-I1's gate | §13 |
| R-M6 "Not checked" on old reports | §8.4 item 9 covers walk reports only; `reader = 1` reports keep today's `not_checked` | §8.4 |
| R-M7 social links on an unreadable site | Social links is information; item 8 is not asked there; local data is not checked | §5.6, §12.4 |
| R-M8 a home page read in part | A page read in part (`PARTIAL_CODES`) still gets its run | §7.2 |
| R-M9 twins add their own strip cards | Twin rows are left out of the to-do strip while book online is still to check | §8.2, §11.1 |
| R-M10 the default flips before the code deploys | Accepted: between AU-7's migration push and its deploy (minutes), a new audit reads as new but is read by the old code; it is run again. Written in §13 | §13 |
| The schrock caveat (coordinator) | §12.4 and the override say "a visitor who scrolls sees it" is an inference | §12.4 |

**Left as they are:** none of the Minors.

## Revision 2 note

- **What this is.** Revision 1, revised to Ruling EN621: the fresh critique (`audit-upgrade-spec-critique.md`: 1 Critical, 9 Important, 20 Minor, "Ready after fixes") and the coordinator's three rulings (I9's default, I7's live-data rule and the one word "still to check"). Code is still cited at `55566c46`. Where this table and a section differ, the section wins.
- **The checks were run again** on the saved pages under revision 2's rules (§12.4): **0 false gaps and 0 false passes** on RS's 10 lack kinds across the 23 sites, after two hand corrections of RS's truth, each with its evidence (cosmo membership, schrock financing). Against RS's truth as recorded the count is 1 and 1, and those two are the truth errors.
- **Next (EN620):** the controller checks this diff against the critique; then Renan's three questions (§21); then writing-plans.

| Finding | What changed in revision 2 | Where |
|---|---|---|
| **C1** four of six false passes survive | Sign-up rule (only name fields plus one email, or newsletter / subscribe / sign up in the form's class, id or button) so minimale's newsletter is not a contact form; the bare word "members" leaves the membership words (rjmedspa's "Members" menu, schrock's "structural members"); every word-based Found quotes the page; §5.4's hidden-text rule, `shown_text` and D4's hidden half are dropped (measured: they fixed nothing); §12 targets 0 false passes too; a Squarespace-style newsletter fixture (First, Last, Email). The re-run found schrock's financing words are real and visible to a visitor (the research render left them `visibility: hidden` by an entrance animation), so that cell is a truth correction, not a pass to remove | §5.2, §5.4, §12, §19 D4 |
| **I1** the form rule is not RS's truth rule; undefined cases | Citation corrected (RS's truth: 2+ text, email or tel fields including an email or tel, or a textarea). New unclear case: readable words, 2+ visible fields, an email or tel, no who-or-what field. One more, with a reason: a `<form>` whose only visible field is a textarea is unclear too (RS's truth counts it; calling it "not a form" would be a new false-gap path; no change on the 23 sites). Words match by whole tokens after splitting on `_ - [ ] .`, spaces and camelCase; `<label for>` is looked up across the whole page | §5.2 |
| **I2** one loose search or password field hides a loose form | For loose fields, search, password and cart fields are removed before judging; the whole-group rule stays for real `<form>` elements; a fixture with loose GHL contact fields beside a loose search box | §5.2, §12.2 |
| **I3** 100-URL cap drops Wix URLs | URLs in page code are matched against the fingerprints while scanning; only matches are kept, at most 20 a page | §5.1, §5.3 |
| **I4** the fingerprint shape cannot hold the new entries | `url_patterns` ("host/path-prefix") matched on every URL source; `kinds: Kind[]`; a maybe entry has `tool: null` (no `tool_seen`, no saving); `host_or_link` keeps the host and the matched prefix only | §5.5 |
| **I5** signals met by booking do not follow book online's state | The critique's first direction: a `met_by: booking` signal row takes book online's state (its own words still give Found); the speed save's `p_unsure` and the confirm definer move those twin rows with book online, in the same transaction; a TS and SQL twin list with a parity test; a mutant | §5.6, §7.4, §8.2, §13 |
| **I6** 0 false gaps cannot be measured for signals | The target covers RS's 10 lack kinds; the script runs with RS's synthetic all-offers pack; pack signals are reported "unjudged", outside the target | §12 |
| **I7** the cover drops the live strip and "Not checked" | **Ruled (coordinator):** live Google data shows only in on-screen views, never in print or a frozen report; the print route drops `LiveStrip` (AT §7 item 5's own fallback, Appendix A item 1 is open). A "Not checked" line joins the cover; for walk reports `not_checked` lists skipped and failed checks only. **One word everywhere** for checks waiting on a person or a confirmation: "still to check" (team and prospect views, tiles, the strip, the list, check rows) | §8.1, §9.4, §11, §15 |
| **I8** `walk.ts` is a hot file | Stored sentence templates stay with their rules (`site-rules.ts`, `speed.ts`, `people.ts`, `answer-rules.ts`, new pure `confirm.ts`); `walk.ts` is screen-only and lane 2's (AU-4 creates it); lane 2 starts once AU-1 merges, with no hand-off of a types commit; a file table shows no file in both lanes (AU-7 the demo moves to lane 1, since AU-2 already edits `demo-data.ts`; `words.ts` moves to lane 2) | §13, §18 |
| **I9** show before freezing breaks rule 1 | **Ruled (coordinator):** by default "Show to prospect" opens only once the report is frozen, so a person has reviewed every gap. Q1 now asks Renan whether to open it earlier, and states the trade-off | §11.2, §21 |
| M1 `preview.ts` calls `detect(pages, [])` | AU-2 changes that call too; the lead engine's preview tier counts fewer gaps (`unsure` rows are filtered at `preview.ts:103`); noted for the controller | §5.1, §18 |
| M2 §3 says the claim is unchanged | Reworded | §3 |
| M3 template text | Walk a `<template>`'s `content` | §5.3 |
| M4 Squarespace `formFields` | Read `type` and `title`; `name` is a flag; top-level `formFields` only | §5.2 |
| M5 the time claim leaves out a Crawl-delay wait | The speed check no longer re-reads the home page: it reuses the site check's read and asks robots.txt once; Google runs start only while 65 s remain | §7.2, §7.5 |
| M6 how the speed check gets its pages | It reads the booking row's `result` and the search row's `read` through `scopedDb` | §7.2 |
| M7 `walkReady` on a failed site read | A `reader` column on `business_audits` (2 for every new audit) | §8.1, §13 |
| M8 which key a two-key item's `ok` uses | The first: `no_https`, `text_no_reply` | §9.2 |
| M9 "they They try to book" | A phrase per stop | §9.1, §11.4 |
| M10 two one-site observations missing | Boulevard injector and Mindbody's healcode added as maybe | §5.5 |
| M11 the worker also runs the knowledge refresh | Said in Renan's step | §22 |
| M12 "Accessibility check" reads like compliance | "Automated accessibility score", always with "Automated checks find only some problems." | §9.2 |
| M13 "no reply in 48 hours" is our threshold | The drawing prints what was seen ("No reply by Wed Nov 4, 10:20 AM") | §10 |
| M14 drawing 1 looks like Google | A plain sketch, no Google logo or styling, captioned "A sketch of a search result" | §10 |
| M15 "On Google Maps" is not a person's observation | Evidence worded as what happened ("Chose the business's listing from Google's search results"); only `place_id` is kept | §8.1, §13 |
| M16 a false pass can only be dismissed | The confirm definer also takes "It is not there" on an automatic Found site item | §8.2, §13 |
| M17 the old work view would print `unsure` raw | `load.ts` keeps `ok` and `unsure` rows out of `parts` (into `found` and `unsure`) until AU-4 shows them | §8.1 |
| M18 the demo seed | Writes evidence for every seeded `ok` and `unsure` row and `reader = 2` | §18 AU-7 |
| M19 two layouts and the builder table | No new layout for old audits: they keep today's page or are run again. The builder table keeps only the builders whose markers change a state (GHL, Squarespace, Square Online, and LiveSite as a widget); the team label reads the generator meta | §6, §11.1 |
| M20 small gaps | "15 of 20 · 3 still to check" listed for Renan; pgTAP for the gate with booking `failed`, `skipped`, `person` and a held light audit; mutants for the gate and the origin-only delete; test-site observations noted as not independent; the print view signs the picture through `auditPictures` | §15, §16, §12, §11.4 |

**Left as they are:** none of the Minors. Every one was small and safe.

## 0. How to read this

- **What this is.** The spec Rulings EN620 and EN621 ask for, from `audit-upgrade-spec-brief.md`: one spec in two parts, accuracy (§5–§8, §12) and screens (§9–§11), split into tasks for both lanes (§18). Spec only: no code, no migration in this step.
- **Code** is cited at `55566c46` (lane 1 worktree, `feat/automation-engine`) as `file:line`.
- **Labels on numbers.** **[S n]** sourced, from source n in §24 (a page read, the research, the code, a ledger entry or this revision's re-run). **[A]** our assumption: a named constant with its reason, which the owner can change. **[computed]** worked out here from labelled numbers.
- **Short names.** **AT** the audit spec (`docs/superpowers/specs/2026-10-10-audit-tool-design.md`); **RS** `audit-accuracy-research.md`; **CR** `audit-upgrade-spec-critique.md`; **AR** `ai-readiness-spec.md`; **P1–P8** RS §4's patterns. **An item** is one check as the headline counts it ("15 of 20 checks passed", §9); the 14 rows of `business_audit_checks` are **check rows**.
- **The state words.** Stored states are `ok` (Found), `lack` (Gap) and `unsure` (the reader could not answer). On every screen and page, an `unsure` item and an item waiting on a person both read **"Still to check"** (§8.1).

## 1. Goal

Renan, 2026-11-06: "the audit page needs to look alooooot beter" and "the way the audit works needs to be upgrded to make sure its getting the right data and looking through the websites properply" [S2].

On 23 real sites (78 pages), today's code raised 111 gaps: 100 true, **9 false on 7 sites**, 2 unclear; and it passed 6 things the rendered page does not show [S1 §3]. Renan's own site got two of the false gaps (contact form, online booking); its chat gap is true [S1 §3].

Two goals:
1. **Accuracy:** **0 false gaps and 0 false passes on RS's 10 lack kinds across the 23 sites** [S2, CR C1], with no paid rendering service (Renan's choice, §2). Where raw HTML cannot answer, the item reads "still to check" and a person answers in a minute, instead of guessing either way.
2. **Screens:** one look, "the walk-through" (mockup C), for the team working the checks, the sales-call screen share, and the report the prospect keeps.

Why it matters (memories that bind, [S14]): a false gap or a false pass read to a prospect breaks "deliver what we promise" and "never show proof we don't have"; the audit opens every pitch under the three goals and promises no result; the screens follow the UX priority (plain words, an obvious next action, good visuals).

## 2. What Renan chose, and the rulings this follows

**Renan, 2026-11-06** [S2]:

| Choice | Renan's answer |
|---|---|
| Site reading | "Smarter reading only": no paid rendering service (Cloudflare Browser Rendering was offered at $5 a month, 10 browser hours [S2]) |
| Uses | All three: sales-call screen share, the report sent to the prospect, the team working the checks |
| Headline | "Checks passed + areas": a plain count ("15 of 23 checks passed") and 5 area tiles |
| Look | C, "the walk-through" (`design/mock-audit-c.html`): one customer's path in five stops, each with a small drawing |
| Tile rule | Strong = no gaps, Needs work = 1 gap, Has gaps = 2 or more; checks still to confirm are not gaps |
| Part 1 (accuracy) | Approved as written: builder signatures, what builders hide, the speed test also on the contact and booking pages, three answers with a 1-minute person check, a test set with 0 false gaps |
| Part 2 (screens) | Approved as written: top band, "Show to prospect", a work view with a to-do strip and findings by area in three states, list rows, a report cover |

**Rulings this spec follows** [S2]: **EN618** (one spec, two parts; keep AT §3 rules 1, 4 and 8; "couldn't confirm" is never a gap on the report); **EN619** (a presence fingerprint may cite two observed public sites; a hit in page code proves "set up", not "shown"; a host seen only in the speed test's requests reads "couldn't confirm"); **EN620**; **EN621** (revision 2, with its three rulings: Show to prospect once frozen; live Google data on screen only; "still to check" everywhere); **EN622** (revision 3); **EN383** (nothing to main or staging until Renan says ready). Renan's answers to revision 2's three questions are in §20.

## 3. Today's code: what is kept, and the five facts behind the errors

**Kept** (the brief: "reuse the audit's flow, findings, person checks and report"): the reader and its SSRF guard, robots.txt and the page picker (`reader.ts`, `robots.ts`, `pick.ts`); the worker's flow and lease; check rows, findings and evidence; the person checks and their forms; Dismiss; review and freeze; page 2 (AR §10.1, unchanged); the proposal feed (`for-proposal.ts` reads the frozen `lacks` and `sources` [S8]); the 2e contract (v1 and v2 return `kind = 'lack'` only [S9]); retention; the live Google panel on the work view (AT §7, C187). **Changed with reasons:** the claim gains one gate (§7.1), `check_save` gains the `p_unsure` list and an origin-only delete (§13), and the printed report drops the live strip (§11.4, I7).

**The five facts** [S1 §0, S8]:

| # | Fact | Where | Effect |
|---|---|---|---|
| F1 | `detect(site.pages, [])`: the speed test's request list is never used. The site checks and the speed check are claimed apart (`server.ts:39-40`), so the list does not exist yet when the site rules run | `server.ts:155` | widgets that scripts load are never seen |
| F2 | Only `<form>` tags are counted, and any `<form>` passes | `parse.ts:123`, `site-rules.ts:102` | GHL and Squarespace forms missed (false gaps); a newsletter or search box passes (false passes) |
| F3 | An iframe keeps its host, not its path; no inline script or JSON text is read (only `ld+json`) | `parse.ts:124-144` | white-label GHL forms, Wix Chat, escaped chat loaders missed |
| F4 | The speed test keeps hostnames only | `speed.ts:70-77` | a white-label `/widget/form/` path can never match |
| F5 | Only gaps, information and tools are stored. The table allows `kind = 'ok'`, but nothing writes it, and there is no third answer | `checks.ts:118`, `20261024010100_business_audit_tables.sql:112` | no pass to count, no third answer |

## 4. Scope

**In:** the reading rules (§5), the site builder (§6), the speed test's request list and its runs on the contact and booking pages (§7), three states per item with the 1-minute person check (§8), the item list and five stops (§9), the drawings (§10), the work view, "Show to prospect", the list and the report cover (§11), the accuracy check (§12), C389 (§11.7), the demo prospects' walk-through (§18, AU-7).

**Out:**
- A rendering service, running page scripts ourselves, clicking anything on a page (Renan's choice; AT §5.4).
- New checks the mockup drew that do not exist today: city in page titles, opening hours, service area, a link to reviews (placeholders; §19 D22).
- A public link for the report (AT Decision 4); the deal page's Audit line (unchanged: it reads `report.glance.gaps`, which stays).
- Live Google values in print or in any frozen report (§11.4, I7).
- Person checks for light audits (the lead engine's): their "still to check" items stay as they are (§19 D21).
- A second, new-style layout for audits read before this spec (CR M19): they keep today's page, or are run again.

## 5. Reading rules (decision 1)

### 5.1 What `parsePage` keeps, and what is new

Pure, with parse5 as today; nothing on the page is run. Every new field is capped.

| Field | Today | Revision 2 | Pattern |
|---|---|---|---|
| `forms` (a count of `<form>`) | kept | replaced by `contact_forms`, `unclear_forms` and `other_forms` (§5.2) | P1, P2, P6, false passes |
| Fields outside a `<form>` | not read | read as **one group per page** (every `<input>`, `<textarea>` and `<select>` outside a `<form>`, `<template>`, `<noscript>`, `<script>` and `<style>`), with search, password and cart fields removed first (§5.2) | P1 |
| `iframe_hosts` | host only | also `frames`: each iframe `src` as host + path, no query, no fragment, at most 200 characters, at most 20 a page [A] | P3 |
| Inline script and JSON text | only `ld+json` parsed | read as text (§5.3) and matched against the fingerprints while scanning: `code_hits` (at most 20 matches a page [A]: the entry and its host plus matched prefix) and `code_marks` (fixed keys, §5.5) | P3, P4, P5, P7 |
| GHL form builder | not seen | marker `ghl_form_builder` (`data-ghl-form-element="form"` or class `hl_form-builder`); its inputs, with `data-q`, join the field reading | P2 |
| Squarespace form block | not seen | marker `sqs_form_block` (a `sqs-block-form` block or `<script type="application/json" class="sqs-form-block-context">`); that JSON's top-level `formFields` give the field words (§5.2) | P6 |
| `text` | all text outside head, script, style, noscript, template | unchanged | — |
| `builder` | not read | the builder whose markers change a state (§6), and the generator meta for the team label | §6 |

Everything else in `ParsedPage` stays (`parse.ts:5-22`). `detect(pages, requestHosts)` keeps its signature, and its three callers keep passing `[]` (`server.ts:155`, `src/lib/outreach/preview.ts:101`, `scripts/demo-data.ts:1853`), so AU-2 edits none of them (revision 3, R-I5): the request list is applied later, by the new `detectRequests` at the speed save (§7.1). The lead engine's preview tier counts fewer gaps, because `preview.ts:103` keeps only `kind === "lack"` and some gaps become `unsure` (CR M1; for the controller, who owns the lead engine's queue).

### 5.2 The contact-form rule

**Words.** A field's words are its `type`, `name`, `id`, `placeholder`, `aria-label`, `autocomplete`, `title`, `data-q`, `data-name`, the text of the `<label for>` that names its `id` (looked up across the **whole page**: on GoDaddy and Weebly forms the labels carry the only words, CR I1), and the text of a wrapping `<label>`. Words are split into whole tokens on `_ - [ ] .`, spaces and camelCase, in lower case, so `form_fields[name]` and `contact[first_name]` read correctly. A Squarespace field's words are its JSON `type` and `title` (its `name` is a true/false flag, CR M4).

**Visible fields** leave out types hidden, submit, button, checkbox, radio, image and reset (consent boxes and buttons).

**Field kinds:** **reach** (type `email` or `tel`, or a token email, mail, phone, tel, telephone, mobile, cell); **who-or-what** (a `<textarea>`, or a token name, first, last, fullname, message, comment, question, inquiry, enquiry, details, subject, help, or `autocomplete` given-name, family-name or name); **search** (type `search`, or a field named q, s, search or query); **password**; **cart** (a token quantity or qty, or "add to cart").

**Judging a group:**
1. **A real `<form>`** is **not a contact form** when it has a password, search or cart field, or `role="search"`. **Loose fields** first drop their password, search and cart fields, and are then judged on the rest (CR I2): a header search box never hides a loose contact form.
2. **A sign-up form** is not a contact form, **by its wording only** (revision 3, R-I3): its class, id, name or button text says newsletter, subscribe, sign up, signup or join (CR C1), **and it has no phone field and no message field** (no `tel` field or phone word, no `<textarea>` or message word; revision 4, R2-M1), so a real contact form with an id like `mc-embedded-subscribe-form` or a "Join our team" button is still judged as a contact form. minimale's form has class `newsletter-form`, a "SIGN UP" button and only names and an email.
3. **A plain name-plus-email group** (its visible fields are only name fields and one email field) without that wording is **unclear**: a "Request info" form may be a contact form (RS's truth counts it), so it is still to check, never a gap (R-I3).
4. **A contact form:** a reach field and a who-or-what field.
5. **Unclear** (counts toward "still to check", §5.6): readable words, 2 or more visible fields, a reach field, but no who-or-what field (a callback or quote form, CR I1); a `<form>` whose only visible field is a textarea (RS's truth counts it as a form, so this keeps a lone question box from becoming a gap; it changes nothing on the 23 sites, §12.4); or 2 or more visible fields with no readable words at all (a builder that names fields `field_1`).
6. **Anything else** is not a contact form.

**Why:** RS's truth (§0) is "2+ text/email/tel fields including email or tel, or a textarea" [S1 §0], which is wider than the brief's "a field for email or phone plus a name or message field". The brief's rule decides **Found**; RS's wider truth, where the brief's rule says no, decides **unclear**, so the stricter rule makes no new false gap. Measured on the saved pages (§12.4): minimale's Squarespace newsletter (First Name, Last Name, Email), tribeca's Divi search (`type=search name=s`) and huntington's Weebly search (`name=q`) are no longer contact forms; alea's real form (Name, Email Address, Subject, a checkbox, a "How can we help you?" textarea) still is.

### 5.3 Inline script and JSON text

- **What is read:** the text of every `<script>` without `src` (inline JavaScript, `application/json`, `__NUXT_DATA__`, `ld+json`), and the text under a `<template>`, which parse5 holds in the template's `content`, not its `childNodes` (CR M3; today's walker, `parse.ts:37`, never sees it). **Nothing is run.**
- **Unescaped first:** `\u002F` and `\/` become `/`, `\u003C` and `\u003E` become `<` and `>`, `\u0026` becomes `&`, `\"` becomes `"`, so an escaped loader (`https:\u002F\u002Fwidgets.leadconnectorhq.com\u002Floader.js`) reads as a URL [S1 §1].
- **Matched while scanning** (CR I3): each http or https URL found is tested against the fingerprints (§5.5) at once, and only matches are kept (`code_hits`, at most 20 a page). Measured: plumbgurus' home holds 251 distinct URLs in page code and rjmedspa's 421, with Wix Chat's at number 128 and 185 [S15], so any cap on candidates would drop real hits.
- **Never stored or shown:** the script text itself, and any URL that matched nothing.
- **Never read as page text:** JSON content. Square Online's `__BOOTSTRAP_STATE__` holds template placeholders such as "(555) 555-5555" [S1 §1].
- **Bounds:** at most 1 MB of script text a page is scanned [A] (pages are already cut at 2 MB, `READER_MAX_BYTES`); every pattern is linear (anchored, bounded repeats; carry C386b's lesson); `JSON.parse` only for `ld+json` (as today) and the Squarespace form context, inside try/catch and walked with a step bound (`parse.ts:66` `JSON_LD_STEPS`).

### 5.4 Offer words, and text a visitor may not see

- **All page text counts as shown**, as today: raw HTML cannot tell a block no visitor reaches from a collapsed section a visitor can open, and a collapsed section is still shown (the brief).
- **The membership words drop the bare word "members"** (`site-rules.ts` `OFFERS.membership.words`). It matched rjmedspa's "Members" menu item (the Wix members login) and schrock's "structural members" in an FAQ answer (CR C1), and cosmo's "team members" in a review (§12.4). Sites with a real offer still pass on "membership" or "memberships" (beautyfix, skinney, §12.4).
- **Every word-based Found quotes the page** (offers and pack signals): "Your page /financing says: 'Explore Financing'." The quote is at most 200 characters (AT §4.4) and is what we observed, so a word a style sheet hides is still a true, dated fact.
- **Why §5.4's hidden-text rule of revision 1 is gone:** on the saved pages none of the word false passes sat in markup-hidden text (CR C1), so the rule fixed nothing and added a field (YAGNI). The phone check, texting words and booking links read all text, as today.

### 5.5 Fingerprints: presence and maybe

Today an entry needs the vendor's own install or embed page (`fingerprints.ts:1-6`). EN619 adds a second source. The entry shape becomes (CR I4):

```ts
type Kind = "booking" | "chat" | "form" | "reviews" | "site_builder" | "financing" | "texting" | "other";
type Fingerprint = {
  name: string;
  tool: string | null;          // the catalog tool; always null on a maybe entry, so it makes no tool_seen and no saving
  kinds: Kind[];                // Thryv LiveSite is booking and form
  proves: "presence" | "maybe"; // presence removes the gap ("set up on your page"); maybe only turns it into still to check
  hosts: string[];              // as today: a host or "*.domain"
  link_patterns: string[];      // as today: <a href> only
  url_patterns: string[];       // new: "host/path-prefix", host may be "*" or "*.domain"; matched on script src, iframe src, link href,
                                //      code_hits and the speed test's request URLs
  marks: string[];              // keys of code_marks
  source: { kind: "vendor"; url: string; checked: string } | { kind: "observed"; evidence: string; checked: string };
};
```

`hosts` and `url_patterns` are matched on every URL source; `link_patterns` stays links only. A `Detection`'s `host_or_link` keeps the host plus the matched prefix only (`connect.podium.com/widget.js`), never the rest of a path. An observed source cites "audit-accuracy-research.md §2"; the sites' names stay in the research, not in code.

**Which source an entry needs:** presence needs a vendor page that shows the code, or two observed public sites (EN619). Maybe needs one observed site: a wrong maybe costs a person one minute and claims nothing to the prospect (§19 D5). Note (CR M20): the Wix Chat and GHL form observations include sites in the 23-site test set (plumbgurus and rjmedspa; beautyfix and cisco), so those entries' results on those sites are not independent evidence.

**New presence entries** [S1 §2]:

| Kind | Entry | Matches | Source |
|---|---|---|---|
| form | GHL form or survey | `url_patterns` `*/widget/form/`, `*/widget/survey/`, `*/widget/quiz/`; host `link.msgsndr.com` | observed, 5 sites |
| form | HubSpot forms | host `js.hsforms.net` | vendor (developers.hubspot.com forms page) |
| form | Jotform | host `form.jotform.com` | observed, 2 sites |
| form | Typeform | host `embed.typeform.com`; `form.typeform.com/to/` | vendor (typeform.com developers embed page) |
| form | Wufoo | `*.wufoo.com/forms/` | observed, 2 sites |
| form | Formstack | `*.formstack.com/forms/` | observed, 2 sites |
| form | Cognito Forms | hosts `www.cognitoforms.com`, `services.cognitoforms.com` | observed, 3 sites |
| booking | Jobber | `clienthub.getjobber.com/` | observed, 2 sites |
| booking | Boulevard | `www.joinblvd.com/b/` | observed, 2 sites |
| booking | Mindbody | `clients.mindbodyonline.com/` | observed, 2 sites |
| booking | Zenoti | `*.zenoti.com/webstoreNew` | observed, 2 sites |
| booking | Setmore | host `my.setmore.com` | observed, 2 sites |
| chat | GHL chat (existing entry) | now also in `code_hits` (the loader escaped in `__NUXT_DATA__`) | vendor (existing) |
| chat | Wix Chat | mark `wix_chat` (`"appDefinitionName":"Wix Chat"`), or `engage.wixapps.net/chat-widget-server` | observed, 2 sites |
| chat | Podium | `connect.podium.com/widget.js` | observed, 3 sites |
| chat | Intercom | `widget.intercom.io/widget/` | vendor (developers.intercom.com installation page) |
| chat | Drift | `js.driftt.com/include/` | observed, 2 sites |
| chat | Zendesk | `static.zdassets.com/ekr/snippet.js` | observed, 2 sites |
| chat | Smith.ai | `app.smith.ai/chat` | observed, 2 sites |
| chat | Ruby | host `chatwidget.ruby.com` | observed, 3 sites |

**Maybe entries** (`tool: null`):

| Kinds | Entry | Matches | Why maybe |
|---|---|---|---|
| booking | GHL calendar data | mark `ghl_calendar`: `"calendarId"` or `"c-calendar"` in `__NUXT_DATA__` | seen on 1 site (2 pages) |
| booking | GHL booking link | `*/widget/booking/`, `*/widget/bookings/`, `*/widget/group/`, `*/widget/appointment/` | seen on 1 site; the vendor's ideas board shows the link format but no embed code |
| booking, form | Thryv LiveSite | host `mpactions.superpages.com` | the script does not show which actions are on |
| chat | HubSpot tracking code | host `js.hs-scripts.com` | HubSpot says chat needs it, but other settings can hide chat (the existing presence entry for HubSpot as a tool stays) |
| chat | Birdeye | `birdeye.com/embed/` | the URL does not say webchat or reviews |
| booking | Boulevard injector | host `static.joinboulevard.com` | seen on 1 site, inline (CR M10) |
| booking | Mindbody healcode | host `widgets.healcode.com` | seen on 1 site (CR M10) |
| booking | Housecall Pro booking, Vagaro loader, Square Appointments (link, or mark `square_appointment`), SimplyBook, `*.as.me` | as RS §2 | seen on 1 site each |
| chat | tawk.to | host `embed.tawk.to` | seen on 1 site; the vendor shows the code only in a picture |
| form | Fillout | host `embed.fillout.com` | seen on 1 site |

A maybe entry becomes presence when a second public site is observed (EN619's evidence, added to RS). AT §3 rule 2 (a saving needs the catalog price row) is unchanged.

### 5.6 How the rules decide each site item

For each site item the pack asks (§9), in order:
1. **Found** when any page read shows it: a contact form (§5.2), a booking or chat link or tag, a presence fingerprint, an `sms:` link, offer or signal words (quoted, §5.4), and so on. The sentence names the page; a presence hit in page code reads "is set up on your page …" (EN619).
2. **Still to check** (`unsure`) when nothing shows it and one of these holds: a maybe entry matched (**on `reader = 2` audits only**; on a `reader = 1` audit a maybe match leaves today's Gap, so today's page loses no true gap before AU-7, revision 4, R2-M2); an unclear form group (§5.2) for the contact form; a builder marker of something hidden (§6); or the site is not readable (below).
3. **Gap** otherwise, named with the pages read (AT §3 rule 1).

**Signals met by booking** (CR I5, R-I2): `no_consult_booking` (med spa) and `no_free_consultation_path` (law firm) carry `met_by: "booking"` (`industries.ts:129`, `:208`). Their own words still give Found, and that row's basis is its words (the new column `met_by` is null). Without the words, the signal row **takes book online's state**, and its basis is book online (`met_by = 'booking'`): Found → `ok` ("Your site has a way to book online on your page …"), still to check → `unsure`, Gap → `lack` (today's sentence). Every later change to book online moves the twin rows **whose basis is book online**, and only those (§7.4, §8.2); a twin found by its own words stays, and so does a twin a person answered directly, whose `met_by` that answer clears (revision 4, R2-I2). The twin keys are one list in TS (`BOOKING_TWINS`, read from the packs' `met_by`) and one in SQL, kept equal through a JSON fixture (§13).

**A site that is not readable** (today's `site_not_readable`: the home page shows fewer than `READABLE_TEXT_MIN` = 100 visible characters, or no page was read in full, `thresholds.ts:22`, `site-rules.ts:61-81`): the **visitor items** (phone on the site, contact form, chat or text, book online, privacy policy, the pack's offers and signals) read still to check; the code items (local business data) read "not checked"; recent social posts (item 8) is not asked, since no profile link was read, and `no_social_links` is information, which makes no row there (R-M7). Today such a site judges nothing.

### 5.7 AT §3 rules 1, 4 and 8, kept

- **Rule 1:** a Gap still names the pages read or the page and its quote; a person's "No" (§8.2) becomes a Gap with the person as evidence; still to check is never a gap anywhere a prospect reads; the prospect sees nothing until a person has frozen the report (§11.2).
- **Rule 4:** the reader is unchanged; the speed test asks Google only for pages our reader read in full and robots.txt still opens to us (§7.2).
- **Rule 8:** every new sentence (Found, still to check, a person's answer, titles, stop words) is a template filled with stored values, kept beside the rule that writes it (§13). No model writes any of it.

## 6. The site builder (decision 2)

**Kept signatures** (raw HTML only, RS §1 [S1 §1]): only the builders whose markers change a state (CR M19).

| Key | Signature | What it hides from raw HTML | Marker that gives still to check (when nothing else is found) |
|---|---|---|---|
| `ghl` | `window.__NUXT__=` with `<script id="__NUXT_DATA__">`, and assets on `stcdn.leadconnectorhq.com`, `images.leadconnectorhq.com` or `assets.cdn.filesafe.space` | form-builder fields (server-rendered, so §5.2 usually reads them), the calendar UI, the chat bubble | `ghl_form_builder` with an unclear group → contact form; `ghl_calendar` → book online (maybe, §5.5) |
| `squarespace` | the comment `This is Squarespace.`, `Static.SQUARESPACE_CONTEXT`, or `static1.squarespace.com` / `assets.squarespace.com` | the form block's fields until scripts run | `sqs_form_block` whose JSON gives no readable field → contact form |
| `square_online` | generator `Square Online`, or `window.__BOOTSTRAP_STATE__` | all visible text | the site is not readable (§5.6) → every visitor item |

Thryv LiveSite (on a Duda site, RS §1) is a widget, handled as a maybe entry (§5.5), not as a builder. Every other builder (Wix, WordPress, Webflow, Duda, GoDaddy, Shopify, Weebly, BigCommerce) needs no rule: fingerprints read their third-party frames. **The team label** ("Site built with Wix") reads `<meta name="generator">` when there is one, else one of the three keys above.

**Where it is stored (internal only):** the booking check row's `result.builder` (`{ key, label, url }` of the first page that shows it). A check row's `result` is never in a finding sentence, the report, the show view or the 2e contract. Builder names include GoHighLevel, which `TOOL_WORDS` refuses in prospect text [S10]; a test pins that no template can carry one.

**The builder alone never turns a gap into still to check;** only a marker of what it hides does. A builder-wide rule would turn true gaps into person checks for every site on it (Renan's own GHL site has a true chat gap, RS §3).

## 7. The speed test (decision 3)

### 7.1 Check order, and the fix for `server.ts:155`

Today the site checks and the speed check can run in the same worker run, in parallel (`server.ts:291-303`). The order becomes:
1. robots.txt and the page picker; 2. the pages (the seven site check rows, as today; the kick after a start still runs them within seconds, `server.ts:430`);
3. **the speed check, claimed only once the audit's `booking` check row is finished** (not `queued` or `running`): a gate added to `business_audit_claim` (§13);
4. the answer check (no gate).

`detect(pages, requestHosts)` keeps its signature and now reads scripts, frames, links, `code_hits` and `code_marks`; a new `detectRequests(urls)` (host and path) reads the speed runs' lists. The site check keeps calling `detect(site.pages, [])` at `server.ts:155`, now correct by design (no request list exists when the site rules run), with a comment that says so. The request list is applied at the speed check's save (§7.4). **Why:** a gate on one claim is one SQL condition, and no stored HTML is needed (AT §4.4 never keeps it). The cost is up to a minute's wait for the speed check after the site checks [A, the cron runs each minute].

### 7.2 The runs

| Run | Page | Categories | Timeout | Stored |
|---|---|---|---|---|
| Home (today's) | the audit's home page | PERFORMANCE, SEO, ACCESSIBILITY, BEST_PRACTICES (`speed.ts:101`) | 60 s (`speed.ts:18`) | findings, the mobile screenshot (the site picture, §11), hosts and paths |
| Contact page | the first page read in full whose path or link text says contact | PERFORMANCE only | 45 s [A, the brief's number] | hosts and paths |
| Booking page | the first page read in full, not the home or contact page, whose path or link text says book, booking, schedule, appointment or reserve | PERFORMANCE only | 45 s [A] | hosts and paths |

- **Where the speed check gets its pages** (CR M6): the claim returns only `url` and `pack_key` (`20261026035730_business_audit_light.sql`), so the speed check first reads, through `scopedDb`, the booking row's `result.request_pages` (at most 2, stored by the site check **only while the contact form, book online or chat item is a Gap**) and the search row's `result.read` (each page's read code).
- **Robots and refusals (rule 4), with no second read of the home page** (CR M5): a run is made only for a page our reader read, in full or in part (its read row has `code: null` or one of `PARTIAL_CODES`, as today's speed check runs on any home page with HTML, `server.ts:227`; R-M8), and whose path robots.txt still opens to `TrifectaAuditBot` (one `reader.robots(origin)`, then `isAllowed(path)`). Today's re-read of the home page (`server.ts:226-227`) goes, so no Crawl-delay wait comes before Google's runs. When the site check read no HTML for the home page, the speed check takes the booking row's outcome: `skipped` with `ROBOTS_DISALLOWED` when robots closed it, else `failed` with the booking row's reason code. A page's query string is never sent (`speed.ts:97-99`).
- **Time guard:** Google's runs start only while at least 65 s remain in the run [A: the 60 s home timeout plus parsing]; otherwise the check is saved `failed` with `SPEED_NO_TIME` and tried once more (the existing retry).
- The page runs go in parallel with the home run. A page run that times out or fails adds nothing and never fails the check; only the home run's failure does.
- **Unverified (§23):** that `network-requests` comes back with the PERFORMANCE category alone. The first keyed run checks it (with V9/V10, `speed.ts:5-6`); if not, page runs ask for PERFORMANCE and SEO.
- Light audits get the same runs.

### 7.3 Request paths kept

`parseSpeed` keeps `request_hosts` (at most 100) and adds `request_paths`: only the request URLs whose host and path match a fingerprint's `url_patterns` (§5.5), as host + path, no query or fragment, at most 200 characters each and 20 a run [A]. The check row's `result` holds them per run: `{ ..., request_hosts, request_paths, pages: [{ url, outcome, hosts, paths }] }`, under the row's 50,000-byte cap (`20261024010100:59`).

### 7.4 What a request-only hit does

**Only for `reader = 2` audits** (R-I1, R-M5): a `reader = 1` audit's page cannot show a still-to-check item, so its gaps stay as they are. `detectRequests` runs on the three runs' lists. For each of contact form, book online and chat or text that is still an **automatic Gap**, a hit of that kind (presence or maybe) turns it into **still to check** (EN619), with the sentence "While Google's speed test opened your page {path}, it loaded {a booking tool} we could not see on the page." and an `api` evidence row (the run, the page, `lighthouseResult.audits.network-requests`). When book online moves, its twin rows whose basis is book online (§5.6) move with it in the same save. A Found or a person's answer is never touched.

Request-only hits make **no `tool_seen`**: a host a page loads can belong to another tool (on minimale, Intercom loaded right after the Boulevard injector, RS §3), and a saving needs the tool seen in the page (AT §3 rule 2).

The change is made by the speed check's save, in SQL, under the audit row's lock (`business_audit_check_save` locks the audit so saves take turns), with the `p_unsure` list (§13). Because of the gate, the booking findings exist before the speed check runs.

### 7.5 Time, cost and quota

- **Time per check:** one robots.txt read (at most 10 s, `READER_TIMEOUT_MS`), then the runs in parallel (at most 60 s): **at most about 70 s** [computed], inside the route's 90 s budget (`server.ts:44`), its 120 s limit (`route.ts:15`) and the claim's 150 s lease. AT §4.2's "under 45 s" was never met by the speed check (Google takes 20–60 s, `server.ts:47`); each page run is held to 45 s.
- **Cost:** PageSpeed Insights is listed at price 0 [S11].
- **Quota:** no official number (RS §6). Third-party pages say 25,000 a day and 400 per 100 seconds, **unverified** [S1 §6]. At the caps: full audits 200 × 3 runs = 600 a month; light audits 1,000 × 3 = 3,000; **at most 3,600 runs a month, about 120 a day** [computed, from `AUDIT_MONTHLY_CAP` 200 and `AUDIT_LIGHT_MONTHLY_CAP` 1,000, `thresholds.ts:29,32`]. Fewer in practice: page runs happen only while one of three items is a gap. The worker takes one slow audit a minute (`server.ts:47`), so at most 3 runs a minute [computed].

## 8. Three states per item (decision 4)

### 8.1 The data shape, and the words

| State | Stored as | Word on every screen and page |
|---|---|---|
| Found | `kind = 'ok'` | Found (listed under "What works here"); the prospect reads "passed" |
| Gap | `kind = 'lack'` (as today) | Gap |
| The reader could not answer | `kind = 'unsure'` (new) | **Still to check**, with the reason under it on the team view ("Our page reader could not see it.") |
| Waiting on a person (no finding yet) | the check row's `person`, `queued` or `running` status, or no matching test logged | **Still to check**, with the reason ("The test call is not placed yet.") |

**One word, everywhere (EN621):** an item waiting on a person or a confirmation reads "Still to check" on the work view, the to-do strip, the tiles, the list, the check rows ("How each check ran", today's "Waiting on a person"), the show view and the report. "Couldn't confirm", "Not run yet", "need you" and "Needs you" are not used. "Not checked" stays for an item that will get no answer (a skipped or failed check row).

- **One key per item.** The finding's `key` is the item's lack key (`no_web_form`), and `kind` gives the state. Every reader that filters `kind = 'lack'` (the 2e contract, the proposal, `preview.ts`, the deal timeline's count) is unchanged, and the dismissed-twin check in `check_save` (key + sentence) keeps working.
- **Every state carries evidence.** A Found names its page and quote, the pages read, a service run or a person; an `unsure` names the pages read and why. The evidence trigger refuses an `ok` or `unsure` row without evidence (new code **BA014**); `lack` keeps BA005.
- **Severity:** `ok` rows are 1; `unsure` rows keep the lack's severity, so a "No" is ranked like the gap it becomes.
- **`origin`** (`automatic` or `person`) tells a person's answer from the worker's. `check_save` deletes only `origin = 'automatic'` rows of its check, so no rerun removes a person's answer.
- **Who writes what:**
  - the site rules write `ok`, `lack` and `unsure` for site items (§5.6);
  - `speedFindings` writes `ok` forms for the speed items (§9.2); the speed save turns gaps into `unsure` (§7.4);
  - `answerFindings` writes `ok` for named in answers and for an FAQ;
  - `personFindings` writes `ok` for a call answered live, a call back in time, a text reply within 60 minutes, replies on at least half the newest reviews, a recent newest review, and a recent post (today's thresholds, `thresholds.ts:37-45`);
  - `business_audit_start` writes, when a listing is chosen, one `ok` "We found your business's Google listing when we searched on {date}." with evidence worded as what happened, "Chose the business's listing from Google's search results" (CR M15); it stores no Places value beyond the existing `place_id`;
  - a person's answer (§8.2) turns `unsure` into `ok` or `lack`, or an automatic `ok` visitor item into `lack`, and moves book online's twins whose basis is book online.
- **Old keys kept for old rows:** `speed_lab_fair` and `accessibility_score` stay in `FINDINGS` as information; new runs write the `ok` forms of `speed_poor_lab` and `accessibility_low`.
- **Old and new audits:** every audit row gets `reader` (§13), so an audit whose site read failed is still read as new (CR M7). `reader` stays 1 for every audit, old and new, until AU-7 switches its default to 2, once the rules (AU-2, AU-3) and the screens (AU-4 to AU-6) are all merged (R-I1). A `reader = 1` audit keeps today's page and today's page 1, gets no still-to-check step from the speed save and no confirm task; the site rules may still write `ok` and `unsure` rows for it, which today's page leaves out, so it shows fewer gaps, never a false one. A maybe match never makes an `unsure` row on a `reader = 1` audit (§5.6, R2-M2), so the gaps it would hide stay; the other still-to-check sources there (an unclear form group, a builder marker, an unreadable site) hide only what today's code reads as a pass, as no row, or as a likely false gap. **For the controller:** a release cut between AU-2 and AU-7 shows those audits as today, less those few rows. The site check learns the audit's `reader` from one read of the claimed audits, beside the time-zone read in `runAuditWorker` (`server.ts:270-276`), and from the audit row in `runLightAuditSite`; `SiteInput` gains `reader?: 1 | 2`, default 1, so callers with no audit row (`preview.ts`, the demo seed) keep today's behaviour unedited. Running an audit again after AU-7 gives the walk-through. Seeds and tests that need the walk-through set `reader = 2` themselves.
- **`AuditDetail` (`load.ts`) gains:** `AuditFinding.kind` adds `'unsure'`; `AuditFinding.origin` and `metBy`; `found` and `unsure` (the open `ok` and `unsure` rows, by check), kept **out of `parts`** so today's work view shows gaps and information only (CR M17); `picture: { evidenceId, capturedAt } | null` (the speed check's screenshot row); `walkReady` (`reader = 2`); `builder` (team only); `requestPages`; and `items: AuditItemInput`.
- **One count, for the work view and the list** (R-I4): `AuditItemInput` (in `load.ts`) holds exactly what the item states need: the findings (key, kind, status, origin, `met_by`), the tests (channel, outside hours, outcome, `reply_at`, `checked_until`), the booking row's `texting`, the number of profiles in the social row, whether a listing was chosen or "Not on Google", the pack key, and each check row's status and reason code. `getAudit` and `listAudits` both fill it from the same columns, and the work view and the list both call lane 2's `itemStates` on it. A frozen audit's list row reads its counts from `report.walk`, so a row and its report never differ.

### 8.2 The 1-minute person check

Each `unsure` finding is a 1-minute person check [A], answered **in place** on the work view and listed in the to-do strip (§11.1):
- **The question** (screen words, lane 2's `walk.ts`): "Open {page}. Is there a form a customer can fill in?" with **Yes, it is there** / **No, it is not**, an optional note (up to 300 characters) and an optional screenshot (today's upload flow, `beginEvidenceUpload`). The page is the one the finding names, else the home page; the link says it opens in a new tab.
- **The answer becomes the finding** (stored words, lane 1's pure `src/lib/business-audit/confirm.ts`): "Yes" → `ok`, "We found a contact form on your page /contact when we looked on Nov 4, 2026."; "No" → `lack`, "When we looked at your page /contact on Nov 4, 2026, we did not find a contact form." Either way `origin = 'person'`, a `person` evidence row (who, when, the answer, the note, the screenshot) is added, and the pages-read evidence stays.
- **A false pass the team spots** (CR M16, R-M3): on an automatic `ok` **visitor item that has a 1-minute question** (contact form, chat or text, book online, phone number on the site, privacy policy, the pack's offers and signals; §9.2) the same control offers "It is not there", which makes it a `lack` with the person as evidence. Code items a person cannot judge by looking (page title, description, open to search engines, business details, secure connection) never offer it. A Gap is still only dismissed with a reason (as today).
- **Twins move with book online, by their basis** (R-I2): every answer on book online ("Yes", "No" or "It is not there") moves, in the same transaction, the open twin rows whose basis is book online (`met_by = 'booking'`, §5.6) to the same kind, each with its own sentence and the same person evidence; a moved twin keeps `met_by = 'booking'`, since its state still comes from book online. A twin found by its own words stays as it is. **A direct answer on a twin** ("It is not there" on a booking-based Found twin, or a confirm on a twin still to check) **clears its `met_by`**: it is then the person's own answer, and no later answer on book online moves it (revision 4, R2-I2). While book online is still to check, its twin rows are left out of the to-do strip, since one answer settles them all (R-M9).
- **The path (carry C186: the browser never sends a finding sentence):** the action `confirmAuditCheck({ clientId, findingId, found, note?, storagePath? })` parses with zod, reads the finding and its audit through the member's own session (row-level security, `openAudit`), refuses anything but an open `unsure` finding, or an open automatic `ok` visitor item with `found: false`, of a full `reader = 2` audit in running or review; builds the sentences with `confirm.ts`; then calls the service-role definer `business_audit_finding_confirm` through `scopedDb`, as `freezeAuditReport` does with `business_audit_review` (`business-audits.ts:344-361`). The definer checks the user's access, the audit and the finding again (§13).
- **A task:** the first `unsure` finding of a full `reader = 2` audit creates one task, once: "Audit: confirm what the site reader could not see ({company})", due now, for the person who started it (the test-text task's pattern in `check_save`; R-I1).
- **Not answerable** (the site is down, the page is gone): the person dismisses the finding with a reason, as today; it leaves the count (§9.4).

### 8.3 Freezing with items still to check

**The report can be frozen while some items are still to check.** Freeze shows a warning, not a blocker: "3 checks are still to check. The report shows them as still to check, never as gaps." The frozen report shows:
- the headline "15 of 20 checks passed · 3 still to check";
- each tile's "· 1 still to check";
- one line: "Still to check: Contact form, Call after hours, Financing shown." (item names, fixed words);
- "How we checked" counts what a person confirmed ("a person checked 2 pages our page reader could not see").

**Why:** a person check can be impossible before the call (the after-hours call waits for the evening), and Renan's mockup shows "still to check" on the report. Still to check is never a gap on the report (EN618).

### 8.4 `auditFactsCheck` changes

The walk part (§11.4) is checked like page 2 (`report.ts:309-396`): by where a value sits.
1. **Counts add up:** the headline's passed, answered and still-to-check numbers are the sums of the stops'; each stop's are the counts of its items' states; every count is a whole number in a listed place.
2. **The tile rule:** each stop's level is the rule's (§9.4) for its counts; its words are the fixed set.
3. **Never a gap that is not one:** every printed lack (`lacks`, stuck, also seen) is an item in state Gap; no still-to-check item appears among them.
4. **Money:** each stuck gap's money is one of `gains` by key, or none; no total of gains anywhere; each shown gain keeps both ends and its sources.
5. **Labelled figures:** the drawing's rating and review count are labelled figures citing a listed source of kind "what we observed" (the person's observation); any other number is refused.
6. **Words:** every walk string passes `claimProblems` (`TOOL_WORDS` and the claims rules, [S10]).
7. **The picture:** only an evidence id and a date.
8. **No Google value:** the builder takes no live Google input; the report has no live strip (§11.4); the existing integration scan for the mock's Places marker values (AT §15) also scans `business_audits.report`.
9. **"Not checked"**, on walk reports only (R-M6), lists only skipped and failed check rows; a check row waiting on a person never reads "not checked" there. `reader = 1` reports keep today's `not_checked` (`report.ts:206-212`), so they still freeze as today.

## 9. The item list and the five stops (decision 5)

### 9.1 The stops

Names and lines as in mockup C (unchanged):

| Stop | Name | Line | Phrase (for "Stop {n}, they {phrase}.") | Heading | Context sentence (fixed) |
|---|---|---|---|---|---|
| 1 | Found online | They search | search for you | They search for you | A customer searches Google for "{search_term} {city}". |
| 2 | Reviews | They read reviews | read your reviews | They read your reviews | Before they call, they read your reviews. |
| 3 | Site health | They open your site | open your site on a phone | They open your site on a phone | They open your site on their phone. |
| 4 | Easy to reach | They call or text | call or text you | They call or text you | They call, text or write to you. |
| 5 | Easy to book | They try to book | try to {book_what} | They try to {book_what} | They look for a way to {book_what} without calling. |

`{search_term}` is the pack's (`industries.ts`); with no pack the stop 1 sentence is "A customer searches Google for your business." `{book_what}` is a new pack field: med spa "book a consult", HVAC and plumbing "book a visit", roofing "book an inspection", law firm "book a consultation"; no pack "book an appointment" [A].

### 9.2 Every item: its stop, its check row, when it is asked

"Status from" is the check row whose status makes the item still to check (`queued`, `running`, `person`) or not checked (`skipped`, `failed`) when it has no finding.

| # | Item (name) | Lack keys (the `ok` row uses the first) | Stop | Status from | Asked when | Found sentence comes from |
|---|---|---|---|---|---|---|
| 1 | Page title | `no_title` | 1 | search | always | home page quote |
| 2 | Search description | `no_description` | 1 | search | always | home page quote |
| 3 | Open to search engines | `not_indexable` | 1 | search | always | home page |
| 4 | Business details for search engines | `no_local_data` | 1 | search | always (not checked on an unreadable site) | the page with the data |
| 5 | On Google Maps | `profile_not_found` | 1 | profile | a listing was chosen, or "Not on Google" | the choice at start |
| 6 | Named in assistant answers | `not_named_in_answers` | 1 | answers | the audit has a pack | the sample (internal quote) |
| 7 | Answers to common questions | `no_faq` | 1 | answers | the audit has a pack | home page |
| 8 | Recent social posts | `social_inactive` | 1 | social | the site links a profile | the person's observation |
| 9 | Replies to reviews | `reviews_unreplied` | 2 | reviews | a listing was chosen | the person's observation |
| 10 | Recent reviews | `reviews_stale` | 2 | reviews | a listing was chosen | the person's observation |
| 11 | Speed for real visitors | `speed_poor_field` | 3 | speed | Google has field data | the speed run |
| 12 | Speed test score | `speed_poor_lab` | 3 | speed | the speed test ran | the speed run (50–89 passes, with Google's band words, AT §5.1) |
| 13 | Fits phone screens | `no_mobile_viewport` | 3 | speed | the speed test ran | the speed run |
| 14 | Automated accessibility score | `accessibility_low` | 3 | speed | the speed test ran | the speed run, always with "Automated checks find only some problems." (CR M12) |
| 15 | Secure connection | `no_https`, `certificate_problem` | 3 | basics | always | the home page |
| 16 | Privacy policy | `no_privacy_policy` | 3 | basics | always | the page with the link |
| 17 | Phone number on the site | `phone_not_on_site` | 4 | search | always | the page |
| 18 | Contact form | `no_web_form` | 4 | booking | always | the page |
| 19 | Chat or text | `no_chat_or_text` | 4 | booking | always | the page |
| 20 | Call answered | `call_not_answered` | 4 | response | always (a person check) | the test log |
| 21 | Call after hours | `after_hours_not_answered` | 4 | response | always (a person check) | the test log |
| 22 | Call back after a missed call | `no_callback` | 4 | response | a test call was missed | the follow-up log |
| 23 | Reply to a text | `text_no_reply`, `text_slow_reply` | 4 | response | the site offers texting | the test log |
| 24 | Book online | `no_online_booking` | 5 | booking | always | the page |
| 25 | Prices shown | `no_prices_shown` | 5 | offers | the pack lists prices (none does today) | the page quote |
| 26 | Financing shown | `no_financing_shown` | 5 | offers | the pack lists financing | the page quote |
| 27 | Membership or plan | `no_membership_shown` | 5 | offers | the pack lists membership | the page quote |
| — | Each pack signal | the signal's key | the signal's `stop` | industry | the pack lists it | the page quote, or book online's state for `met_by: booking` (§5.6) |

- **Test items** (20–23) with no matching test logged are still to check until the report is frozen, whatever the response row's status (it turns `done` after the first test logged).
- **An item with several findings** (one per social network, one per test call): Gap if any open Gap; else still to check if any `unsure`; else Found if any; else by its status row.
- **Pack signals** gain `stop` (1–5) and `name` in `industries.ts` (`signalSchema`):

| Pack | Signal | Name | Stop |
|---|---|---|---|
| med spa | `no_before_after_gallery` | Before-and-after gallery | 5 |
| med spa | `no_provider_credentials` | Provider names and credentials | 5 |
| med spa | `no_consult_booking` | Book a consultation | 5 |
| HVAC, plumbing | `no_maintenance_plan` | Maintenance plan | 5 |
| HVAC, plumbing | `no_emergency_service` | Emergency service | 4 |
| roofing | `no_insurance_claim_help` | Storm and claim help | 5 |
| law firm | `no_free_consultation_path` | Request a consultation | 5 |
| law firm | `no_practice_areas` | Practice areas | 5 |
| law firm | `no_after_hours_intake` | After-hours contact | 4 |

  A signal about how to reach the business goes to stop 4; one a visitor weighs before booking goes to stop 5.
- **Where the words live (CR I8).** Stored sentences stay with the rule that writes them: site items in `site-rules.ts`, speed items in `speed.ts`, person checks in `people.ts`, answers in `answer-rules.ts`, a person's answers in `confirm.ts` (all lane 1). Screen words live in `walk.ts` (lane 2): item names, stuck titles per lack key ("No way to book online", "No contact form", "No way to chat or text", "Our call was not answered", "Our call after hours was not answered", "No call back", "Our text got no reply", "Our text got a slow reply", "Few replies to reviews", "No recent reviews"; an offer or signal reads "{Name} not found"), the 1-minute questions ("Is there a way to book online?", "Is a phone number on the page?", "Is {the signal's lack words} shown?"), and the stop words. Unit tests on each side refuse a missing text and run `claimProblems` on all of them.

### 9.3 Information findings and the check rows

- **Information findings are not items;** they show under their stop's "Also noted" on the work view only: `seo_score`, `ads_running`, `no_ads_seen`, `no_social_links` (stop 1); `speed_no_field_data`, `speed_lab_fair` (old rows), `accessibility_score` (old rows), `no_hsts`, `no_https_redirect`, `mixed_content`, `site_not_readable`, `tool_seen` (stop 3).
- **Live Google findings are not items** (AT §7: they change with the live data, so a frozen count cannot hold them): `profile_no_hours`, `profile_no_website`, `profile_phone_mismatch`, `profile_not_operational` (stop 1) and `reviews_fewer_than_nearby` (stop 2) show only in the work view's live panel, which moves into stop 1 (still read only on a click, C187).
- **Each check row's stop** (for "How each check ran"): speed 3, search 1, answers 1, booking 4, response 4, reviews 2, profile 1, ads 1, social 1, competitors 1, tools 3, offers 5, basics 3, industry by signal. An item's own stop wins over its check row's.

### 9.4 The headline and the tiles

- **Headline:** "{N} of {M} checks passed", where **M counts only items with an answer** (Found + Gap) and N the Found; then "· {k} still to check" when k > 0. Not checked (a skipped or failed row, or not asked) counts nowhere and is named under "Not checked". A dismissed finding leaves the count. So mockup C's "15 of 23" with 3 items still to check reads "15 of 20 checks passed · 3 still to check" (CR M20; for Renan, §15).
- **Tiles (Renan's rule):** **Strong** = 0 gaps; **Needs work** = 1 gap; **Has gaps** = 2 or more; items still to check are not gaps. **One addition, approved by Renan (§20):** a stop with no answered item reads **Still to check** (no level), so a stop nobody has checked never reads Strong. Each tile: stop number, name, line, the level as a word plus a shape (filled circle Strong, half circle Needs work, empty circle Has gaps, dashed circle Still to check; DESIGN-DIRECTION principle 4), and "{a} of {b} passed · {g} gaps · {k} still to check".
- **The legend** prints on the report: "Strong: no gaps. Needs work: 1 gap. Has gaps: 2 or more."

### 9.5 Items each pack can ask

At most, with a listing chosen, the speed test run, field data, a linked profile, a missed call and texting offered [computed from §9.2]:

| Pack | Stop 1 | Stop 2 | Stop 3 | Stop 4 | Stop 5 | Total |
|---|---|---|---|---|---|---|
| No pack ("Other": the generic checks) | 6 | 2 | 6 | 7 | 1 | 22 |
| Med spa | 8 | 2 | 6 | 7 | 6 | 29 |
| HVAC | 8 | 2 | 6 | 8 | 3 | 27 |
| Plumbing | 8 | 2 | 6 | 8 | 3 | 27 |
| Roofing | 8 | 2 | 6 | 7 | 3 | 26 |
| Law firm | 8 | 2 | 6 | 8 | 3 | 27 |

The fewest any audit asks (no listing, no Google key, no linked profile, no missed call, no texting) is 12 items: 1–4, 15–21 and 24; the reader answers 10 and the two test calls wait on a person [computed]. On staging today (no Google key, §22) an audit asks 12 to 16.

## 10. The drawings (decision 6)

**Built in code** (small React components with inline SVG and CSS, in the R5 look) **from stored data only**. The work view and the show view build them from the current rows (the show view only once frozen, from `report.walk`); the frozen report stores their inputs in `report.walk` (§11.4). **One generic set with the pack's words**: the pack changes the search words, the booking words and the item names, and nothing in the mockups needs a different picture per industry.

| Stop | Drawing | Built from (stored) | Left out, and why |
|---|---|---|---|
| 1 Found online | a plain sketch of a search box with "{search_term} {city}" and a result card: the business name, "{search_term} · {city}", Call and Website buttons, and "4.6 ★ (212), seen Nov 4" only when a person recorded them; captioned "A sketch of a search result" | company name; pack `search_term`; audit city; the site's first published phone (search row `result.phones`); the person's `rating` and `review_count` observations with their date | Google's logo, colors and styling (CR M14: so no one reads it as a screenshot of Google); Google's rating, count, hours, open status and phone (AT §7); the phone mismatch (live only) |
| 2 Reviews | the person's rating and count as a stars line, and 10 small marks, one per newest review, filled for those with a reply ("2 of 10 replied") | observations `rating`, `review_count`, `replies_in_newest_10`, `newest_review_on` | reviewer names or initials (the mockup's "JR, AL, TM") and review text (never stored, AT §5.6). With no observation: an empty frame, "Still to check" |
| 3 Site health | the stored phone screenshot in a phone frame, with the speed band words under it | the speed check's screenshot evidence; the speed findings' values | nothing. With no screenshot: a plain phone frame with the domain |
| 4 Easy to reach | a phone with the site's number and one row per test, saying what was seen: "Call, Tue 10:12 AM: answered", "After hours: still to check", "Text, Tue 10:20 AM: no reply by Wed Nov 4, 10:20 AM" (CR M13) | the site's first published phone; tests (channel, `placed_at`, outcome, `reply_at`, `checked_until`) | the text's words and the tester's note (internal) |
| 5 Easy to book | a "Contact us" page sketch with the site's phone and one row per stop 5 item plus the contact form: "Book online: not found", "Contact form: still to check", "Financing: shown" | item states and names | nothing |

**Values on a frozen report or drawing:** stops 1 and 2 show the rating and count only from the person's observation (typed by hand, AT §7 item 4), labelled with the day seen and citing "What we saw on your Google listing"; otherwise they are left out. Stops 3–5 hold no Google value. **Accessibility:** each drawing is `aria-hidden="true"`; every fact it shows is also in the stop's text. Text in drawings keeps 4.5:1 contrast.

## 11. Screens (decision 7)

Each screen task draws its changes on mock C first at 1440 and 390 px only where the mockup does not already show them (RX §17's rule), and runs the impeccable design pass (UX priority, [S14]).

### 11.1 The work view (`/clients/[clientId]/business-audits/[auditId]`, the team's)

For `reader = 2` audits; a `reader = 1` audit keeps today's page (CR M19). Top to bottom:
1. **Header:** business name, the meta line (as today), "Open the report" (when frozen) or "Review and freeze" (a link to the review section), **Show to prospect** (only once frozen, Renan's answer, §20), ⋮ Delete for owners and admins.
2. **Top band:** the site picture (the stored speed screenshot through `auditPictures`, §13; with none, a plain phone frame with the domain and "No picture: the speed test did not run"); the caption "Home page on a phone. Google's mobile speed test, {date}."; the headline (§9.4); "We followed one customer from a Google search to {book_what}. Here is what they meet at each stop."; the five tiles as an ordered list, each a link to its stop; the builder label for the team.
3. **To-do strip, "Still to check ({n})"**, in this order: test calls due (the after-hours call with its due time, the next 7:30 PM in the account's zone after the start, `AFTER_HOURS_CALL_LOCAL`, the same rule as `business_audit_start`), each `unsure` item ("Is there a contact form? · Stop 4 · a 1-minute check"; a twin row is left out while book online is still to check, §8.2), the reviews, ads and social observations not saved, the test text, open follow-ups ("Look for a call back"). Each card's button (Log the call, Confirm, Save the check) moves focus to its form in its stop. With nothing left: "Nothing is still to check. Review the gaps, then freeze the report." Hidden once frozen.
4. **The five stops**, in order, each: its drawing (left from 1024 px, above it when narrower); the heading and the tile line; the context sentence; **Gaps** (sentence, Gap chip, Proof and Dismiss in place); **Still to check** (each with its reason line and, for `unsure`, the 1-minute check form; for person checks, the forms moved from today's Person checks card: test call, after hours, test text and follow-ups in stop 4, reviews in stop 2, ads and social in stop 1); **What works here ({n})** (each Found with Proof, Dismiss and, on site items, "It is not there"); **Also noted** (information, team only, with tool names for `tool_seen`). Stop 1 also holds the live Google panel (on a click, C187).
5. The **Owner interview** card (AR, unchanged).
6. **Dismissed ({n}) · Not on the report**, with "Open again".
7. **How each check ran** (a closed `<details>`: the 14 check rows with their state words, "Still to check" for `person`, and reasons).
8. **Review and freeze** (unchanged in function; the preview shows the cover, §11.4).

The page keeps reading every 10 seconds while a row is queued or running (`audit-controls.tsx:15-25`).

### 11.2 Show to prospect

- **Route:** `src/app/(print)/clients/[clientId]/business-audits/[auditId]/show/page.tsx`, address `/clients/{id}/business-audits/{auditId}/show`. The `(print)` group gives no app shell and the light theme (`(print)/layout.tsx`); it is a nested layout under the root layout, so moving to and from the work view is an ordinary client navigation (Next 16 docs [S12]). `params` is a Promise, as in the existing report page. The proxy already gates every `/clients/...` address on a session.
- **When (EN621; Renan, §20):** **only once the report is frozen** (status `done`, `reader = 2`), so a person has reviewed every gap first (AT §3 rule 1); 404 otherwise. It shows `report.walk` with the frozen gaps and gains, so it matches the PDF.
- **Who:** `auditClient` and `getAudit` through row-level security; 404 otherwise.
- **Shows:** "Business check · Checked {date}" and a Close link back to the work view (first in tab order); the site picture; name, domain and city; the headline and intro; the five tiles; "Where a customer gets stuck" (up to 3 gaps, each with its stop's drawing, title, "Stop {n}, they {phrase}.", the sentence, "What fixes it: {need}", and the money at stake or "No estimate for this one."); "Also seen" (up to 3 more gaps and "and {n} more"); "Still to check: …"; "Not checked: …"; "How to read the numbers"; "Not a promise."; the Sources list.
- **Hides:** costs, tool names and the savings line, the to-do strip and every team task, dismissed items, Dismiss and Confirm, proof details, staff names (person evidence reads "we"), internal notes and answer quotes, the builder, all live Google data.
- **Large and clean for screen sharing:** body text 1.125 rem, the headline 3 rem, at most 72 rem wide; no motion.

### 11.3 The list (`/clients/[clientId]/business-audits`)

- **Rows** (today's `DataList`, stacked on phones): **Business** (a small phone-frame thumbnail of the site picture, `loading="lazy"`, `alt=""` as the name beside it is the link; the name; domain and city); **Status** (Checking · Still to check · Ready to review · Reviewed {date} · Could not finish); **Checks** ("{N} of {M} passed · {g} gaps" with a bar of N out of M, "so far" while checking, and five stop marks with their level shapes and an `aria-label` per stop); **Next step** (words and a link: "After-hours test call due 7:30 PM", "2 checks still to check", "Review the gaps, then freeze the report", "Open the report"). `reader = 1` audits show today's row cells. The mockup's "Report shared Oct 23" is left out: sharing is not tracked.
- **Data and counts:** `listAudits` (AU-1) fills the same `AuditItemInput` as `getAudit`, and the row calls the same `itemStates` as the work view; a frozen audit's row reads `report.walk` (§8.1, R-I4). So a row's "{N} of {M}", stop marks and next step always equal the work view's. The newest 100 audits' pictures are signed in one `auditPictures` call.
- **Costs, quieter:** one line for owners and admins, "Costs this month: {a} of 200 audits · Google calls free so far · Assistant answers about {avg} an audit · Details", where Details opens today's `CostPanel` in a `<details>` (`cost-panel.tsx`, unchanged inside).

### 11.4 The report cover (page 1 on Letter), then page 2 as now

For `reader = 2` audits page 1 becomes the cover of mock C; older audits keep today's page 1. Page 2 (AR §10.1) and the evidence page are unchanged and follow it.

**Layout (Letter, portrait, one page):**
1. Header: business name; "Business check · {domain} · {city}"; "Checked {date}"; "Prepared by {agency}".
2. Left: the site picture in a phone frame, "Your home page on a phone, {date} [n]" (none: the plain frame).
3. Right: "{N} of {M} checks passed" and "· {k} still to check"; the method paragraph, built from what ran, as `report.ts:214-220` does ("We followed one customer from a Google search to {book_what}. We read {p} public pages of your site on {date}, following its robots.txt. …"); the five tiles.
4. **Where a customer gets stuck:** up to 3 gaps, highest severity first, then stop order: the stop number, the title, "Stop {n}, they {phrase}. {sentence} [src]" (CR M9), "What fixes it: {need}", and at the right "{low} to {high} a month at stake (estimate) [src]", or "No estimate for this one.", or "The same estimate as above; never added."
5. **Also seen:** up to 3 more gaps, one line each with its source, then "and {n} more" (on the evidence page when ticked).
6. **Still to check:** one line, when any. **Not checked:** one line, when any (skipped and failed check rows only, with the prospect's reason words, `report.ts:82-86`) (CR I7).
7. **What you could save:** one line, when a tool was seen: up to 2 tools with their price labels and "counted" or the reason, then "and {n} more", and "If you pay for it; your plan may differ." (AT §6).
8. **How to read the numbers:** each shown gain's formula and labels, then "It is not a promise. Each figure stands alone; they are never added together."
9. **Sources** (up to 10, two columns) and the footer: the tile legend and "Page 1 of 2 · Next: Your time-back plan" when page 2 exists.

**No live Google data in print (EN621, I7).** The printed report drops `LiveStrip` (`(print)/…/report/page.tsx:39`) for every report, old and new: live Google data shows only on screen (the work view's live panel, on a click), never in print or in a frozen report. **Why:** AT §7 item 5's own fallback ("If the answer is no, the print view drops the live panel and the person-recorded facts remain"), with AT Appendix A item 1 still open ("lawyer later"); a PDF the prospect keeps holds only what we can stand behind; and the cover has no room for it. The person-recorded rating and count stay (stops 1 and 2). The print page no longer calls Places, so it adds no usage. Mock C's "Also seen: Your Google listing shows a phone number your site does not." is a live finding and never prints.

The mockup has no "What fixes it" line and no savings line; both are short forms of AT §1's "what you need" and "what you could save", kept so the cover still answers all four parts (Renan approved them, §20).

**Sources for a person's answer** (R-M4): a site finding a person answered (`origin = 'person'`, §8.2) cites its person evidence, not the earlier read, under the source name "What we saw on your site", dated the day the person looked (the date its sentence names). The test-call source name ("Our test calls and texts", `report.ts:94-96`) stays for the response checks only.

**Frozen shape:** `AuditReport` keeps `v: 1` and gains `walk?: WalkPart | null` (reports without it render as before, as `readiness` did, `report.ts:57-58`). `lacks` (now ordered by severity, then stop, then id), `needs`, `save`, `gains`, `sources`, `glance.gaps` (the deal page reads it) and `not_checked` stay, so `for-proposal.ts` and the deal page need no change. `WalkPart` holds the headline counts, the picture's evidence id and day, the five stops (counts, level, item names and states, the drawing inputs of §10), the stuck list (gap numbers, titles, need lines, gain keys, "same as above" marks), the also-seen gap numbers and the still-to-check names. A few KB, under the report's 200 KB cap (`20261024010100:34`).

**Caps** (on top of `REPORT_CAPS`, `report.ts:31`): 3 stuck, 3 also seen, 2 savings tools. **One page:** the e2e prints a full-caps fixture (3 stuck gaps and 3 also seen with the longest sentences, still-to-check and not-checked lines, 2 tools, 10 sources, all five tiles with still-to-check counts, page 2 present) and asserts page 1 is one Letter page and the PDF two pages. The print view gets the picture through `auditPictures` (the allow-listed action file), never a new admin-client call in a page (CR M20).

### 11.5 Money at stake

Only from the pack's ROI block with `computeEstimate`, exactly as today (`report.ts:176-204`): conservative to base, its formula and sources, assumption-based estimates hidden unless the reviewer shows them (PG5b), at most 3, **never added together**, titled "a month at stake (estimate)". One estimate shows once, beside the first gap it answers. The mockup's figures are placeholders. With no pack: no money, and the warning "No industry is set, so no gains are estimated."

### 11.6 WCAG 2.2 AA, 390 px, print

- One h1 per page; an h2 per section; tiles and stops as ordered lists; level as a word plus a shape; status never by color alone.
- Text contrast at least 4.5:1, large text 3:1, with the R5 tokens (brass text on brass-soft at `oklch(0.42–0.45 0.09 70)`, design direction §4).
- Targets at least 24 by 24 px (2.5.8); focus always visible (2.4.11); keyboard everywhere; Confirm uses native radio buttons with a legend; errors linked with `aria-describedby`; no dragging (2.5.7); help in the same place in each stop (3.2.6).
- Drawings `aria-hidden` with every fact in text (§10); the picture has alt text on the work view ("Your home page on a phone, as Google's speed test saw it on {date}").
- 390 px: one column; the top band stacks the picture above the headline; tiles become a list; drawings sit above each stop's text; no sideways scroll; reflow at 320 px and 200% text.
- Print: the report as §11.4; the work view and show view hide their buttons (`data-print-hide`).
- axe in the e2e of the work view, the show view, the list and the report.

### 11.7 C389, fixed with the review flow

Each Dismiss or "Open again" renders the audit page twice on the server: the action's answer calls `refresh()` (`business-audits.ts:30-33`), and the client then calls `router.refresh()` (`audit-controls.tsx:48`, `:94`). In Next 16, `refresh()` in a Server Action refreshes the client router itself [S12]. AU-4 removes the two client `router.refresh()` calls and uses the same pattern for Confirm. The rewritten e2e cases wait with `PAGE_LOAD_MS` on server data (C388, C380's fix).

## 12. The accuracy check (decision 8)

### 12.1 What is committed, and what is not

- **No real site's HTML is committed.** The 23 sites' pages stay in `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\audit-research\` (outside any repo, RS §0).
- **Committed unit fixtures are synthetic**, written by hand to the shapes RS and §12.4 record.

### 12.2 The fixtures

Under `tests/fixtures/business-audit/pages/`: one per pattern (P1 loose contact fields; P1 loose GHL contact fields beside a loose `type=search` box (CR I2); P1 a loose newsletter box; P2 GHL form builder with `data-q` fields; P2 a marker with unreadable fields; P3 a white-label `/widget/form/` iframe; P3 an escaped `widget/bookings/` URL in inline config; P4 `__NUXT_DATA__` calendar data; P5 an escaped GHL chat loader, Wix Chat viewer JSON past the 200th URL in page code (CR I3), a Podium inline loader; P6 a Squarespace block with `formFields` of `{type, id, title, name: true}` and a sibling `formFieldFormats`, and one with no readable field; P7 one page per new presence entry and per maybe entry; P8 a request list with a host and a white-label path); one per false pass (a Squarespace-style newsletter with First Name, Last Name, Email, class `newsletter-form` and a "Sign up" button (CR C1); a "Request info" form with Name and Email and no sign-up wording, which reads still to check (R-I3); a Divi-style and a Weebly-style search `<form>`; a cart form; a login form; a "Members" menu item and "structural members" text, neither a membership); one per form edge (a callback form with name-less email and phone; a lone-textarea form; GoDaddy- and Weebly-style inputs whose only words are page-wide `<label for>`); one signature page per kept builder (§6); a Square-Online-style shell whose JSON holds "(555) 555-5555"; a `<template>` whose content holds a chat loader (CR M3).

### 12.3 The local script, not part of the gate

`scripts/audit-accuracy.ts` (run as `npx tsx scripts/audit-accuracy.ts <folder>`):
- reads each site's `raw/*.html` as text and runs nothing from them; runs `parsePage` and `siteFindings` with **RS's synthetic all-offers pack** (prices, financing and membership on every site, no signals), so its numbers compare with RS (CR I6);
- as a stand-in for Google's list, feeds each site's own `rendered/*.json` request list to the speed save's logic, labelled so in its output;
- compares with the truth: each site's `analysis.json`, plus a `truth-overrides.json` the implementer writes **into the research folder** (RS §3's three hand checks and §12.4's two corrections, each with its quote and, for schrock, marked as an inference, R-M2), so no business's name or gaps enter the repo;
- prints, per site and in total, for RS's 10 lack kinds: false gaps, false passes, still to check (the person minutes they cost) and Found; and, from a second run with the sites' real packs, pack signal gaps marked **"unjudged"** (RS has no truth for signals);
- no test imports it and no gate step runs it; with no folder given it exits with a one-line message.

**The targets:** **0 false gaps and 0 false passes on RS's 10 lack kinds across the 23 sites.** AU-2 and AU-3 each record the script's totals in their report; a false gap or a false pass left is a stop-and-report, not a merge. Signal gaps stay outside the target until someone writes hand truth for them.

### 12.4 The re-runs (revisions 2 and 3, 2026-11-06) [S15]

A probe in the session scratchpad (not in any repo) read each saved `raw/*.html` as text with the repo's parse5, through the repo's own `parsePage`, `siteFindings` and `findWords` for the rules this spec keeps, and a scratch version of the new rules (§5.2's form rule with I1, I2 and revision 3's sign-up wording, §5.3 code scanning with unescaping and `<template>` content, §5.5 presence and maybe entries with `url_patterns`, §5.6, the word list without "members"). Nothing from a page was run. Like RS, it used RS's synthetic all-offers pack, https facts all fine, and no Google request list. Revision 3's run (R-I3's sign-up wording, R-M7's unreadable-site rule) changed no verdict: the only page with an unclear form group is willow's, which has a contact form too.

| Count, 23 sites × 10 lack kinds = 230 cells | Result |
|---|---|
| False gaps, against RS's truth as recorded | 1 (cosmo, membership) |
| False passes, against RS's truth as recorded | 1 (schrock, financing) |
| **False gaps, after the two corrections below** | **0** |
| **False passes, after the two corrections below** | **0** |
| Still to check | 12: ksk 2 (form, booking: LiveSite), trifecta 1 (booking: GHL calendar data and the white-label `widget/bookings` link), tribeca 1 (chat: HubSpot tracking code; a true gap, so one person minute), tonys 8 (Square Online, not readable; its social links and local data are not judged, R-M7) |
| With the rendered request lists as Google's stand-in | still 0 and 0; still to check 13 (minimale's chat: Intercom loaded only in requests, RS's unclear cell) |

**The two corrections of RS's truth** (to go into `truth-overrides.json`, each with its quote):
- **cosmo, membership: a true gap.** The only "member" words on its pages are "the amazing team members we had the pleasure of working with" in a review (`cosmo/raw/about.html`, `services.html`). RS's truth script matched the bare word "members", the same word this revision drops.
- **schrock, financing: present, by inference.** The raw home page has "Financing Options Designed Around Your Needs", a "We offer financing" badge and an "Explore Financing" button to `/financing`, with no hiding markup (`schrock/raw/home.html`). The block carries `data-anim-extended`, which decodes to `{"desktop":{"trigger":"entrance","animation":"flipInCombo",…}}`; in the research render it carried `style="visibility: hidden"`, as did 2 other animated blocks (`schrock/rendered/home.html`), so the render's visible text left it out. **"A visitor who scrolls sees it" is an inference** from the entrance animation's setup, not something seen: RS's render did scroll (8 steps of 0.5 s, RS §0) and the block stayed hidden (CR re-check 1, R-M2). The override says so in its note; one render with a longer scroll would confirm it (optional, AU-2).

**What each false gap and false pass of RS became:** the 9 false gaps are all cleared (trifecta form and prestigious form by the loose-field rule; cisco by the `/widget/form/` iframe; prestigious chat by the escaped loader; plumbgurus and rjmedspa by the Wix Chat mark; goodcircle by its Squarespace `formFields`; trifecta booking and ksk booking become still to check). Of the 6 false passes: minimale, tribeca and huntington forms are now true gaps (§5.2), rjmedspa membership and schrock membership are now true gaps (no "members"), and schrock financing is a truth correction (above). The 2 unclear cells (minimale chat, ksk form) are still to check or a gap, never a false pass.

**Limits:** the probe re-implements revision 2's new rules in a scratch script; AU-2's code and committed fixtures are the real test, and §12.3's script repeats this run on that code. Pack signals were not judged (I6).

## 13. Data

One migration, in AU-1, `npx supabase migration new business_audit_three_states` (it sorts after `20261105150100_business_audit_interview_freeze.sql` and anything newer on feat; never edited after commit; definers use `search_path = ''`; grants explicit; AT §13's rules).

**Tables:**
- `business_audit_findings.kind`: the check becomes `kind in ('lack', 'ok', 'info', 'unsure')` (drop and add the constraint).
- `business_audits.reader smallint not null default 1 check (reader in (1, 2))` (AU-1). **AU-7's own one-line migration** sets `alter column reader set default 2`, once the rules and the screens are merged (R-I1). Until then every audit, old or new, reads 1 and keeps today's page, so **feat stays releasable between every task**: no release window is needed. Seeds and tests that need the walk-through set `reader = 2` on their own rows.
- **Accepted gap (R-M10):** release-7c's order pushes migrations before the code deploys. In those minutes after AU-7's push, a new audit gets `reader = 2` but is read by the old code, so it has no passes to count; it is run again. Staging only, minutes long, and visible to the team (its headline shows few passes).
- `business_audit_findings.met_by text check (met_by is null or met_by = 'booking')` (AU-1): set to 'booking' on a twin signal row whose state comes from book online (§5.6), null otherwise (R-I2).
- Row-level security unchanged; no new index (`business_audit_findings_company_idx` serves the contract; audit reads go by `(client_id, audit_id)`).

**Functions:**

| Function | Change | Who may call |
|---|---|---|
| `private.business_audit_finding_evidence()` (trigger) | `ok` or `unsure` without evidence raises **BA014**; `lack` keeps BA005 | trigger |
| `public.business_audit_check_save` | dropped and made again with an added `p_unsure jsonb default '[]'`: (a) the delete removes only `origin = 'automatic'` open rows of its check; (b) the finding insert carries `met_by` from each finding; (c) `p_unsure` (at most 6 entries `{ key, sentence, evidence: [index] }`) applies only when the saving row is `speed` and done **and the audit has `reader = 2`**, only to `no_web_form`, `no_online_booking`, `no_chat_or_text` (under `booking`) and the twin signal keys (under `industry`, `private.business_audit_booking_twins()`), and only to open `lack` rows with `origin = 'automatic'`, twins only where `met_by = 'booking'`: kind becomes `unsure`, sentence and `measured_at` replaced, the new evidence ids appended; a twin key is accepted only beside `no_online_booking` in the same list; (d) in a full `reader = 2` audit, when any open `unsure` row exists after the save, the confirm task (§8.2) is inserted once | service role only |
| `private.business_audit_booking_twins()` (new) | returns `array['no_consult_booking', 'no_free_consultation_path']`. Parity as `tests/unit/outreach/parity.test.ts` does it (R-M1): a fixture `tests/fixtures/business-audit/booking-twins.json`, a pgTAP case that checks this function against the fixture's literal, and a unit test that holds `BOOKING_TWINS` equal to the fixture | private |
| `public.business_audit_claim` | same signature; a `speed` row is due only when the audit's `booking` row is not `queued` or `running` | service role only |
| `private.business_audit_start_impl` | same signature; with a listing chosen in a full audit, one `person` evidence row ("Chose the business's listing from Google's search results") and one `ok` finding `profile_not_found` ("We found your business's Google listing when we searched on {date}.", the existing gap's date format); no Places value beyond `place_id` | via the existing callers |
| `public.business_audit_finding_confirm(p_client_id bigint, p_audit_id bigint, p_finding_id bigint, p_found boolean, p_sentence text, p_twins jsonb, p_user_id uuid, p_note text, p_storage_path text) returns void` (new) | `p_user_id` must reach the client (`private.client_ids_of`, as `business_audit_review`; else 42501); the audit row locked `for share`, then `private.business_audit_open` (running or review; a light audit refused) and `reader = 2` (else 22023 "Run this audit again to use this check."); the finding of this audit `for update`, open, and either `unsure`, or `ok` with `origin = 'automatic'` on a **visitor item** (check row `booking`, `offers` or `industry`, or key `phone_not_on_site` or `no_privacy_policy`; R-M3) with `p_found = false` (else 22023 "This check is answered already."); sentence 1–300 characters, note at most 300, the storage path in the audit's own folder; inserts one `person` evidence row (`recorded_by = p_user_id`, note "A person checked the page: yes." or "…: no." plus the note), then sets `kind` (`ok` or `lack`), the sentence, `origin = 'person'`, `measured_at = now()`, `met_by = null` (a direct answer on a twin makes it the person's own, R2-I2), and appends the evidence id; when the finding is `no_online_booking` (any of the three answers), `p_twins` (`[{ key, sentence }]`, twin keys only) moves every open twin row with `met_by = 'booking'` to the same kind with the same evidence id, and leaves twins with `met_by` null alone (R-I2) | service role only (revoked from `public, anon, authenticated`) |

**Codes** (`CODE_MESSAGES`, after BA013 at `common.ts:250`): **BA014** "Every check needs its proof."

**Check row results (jsonb, no migration):** booking: `{ texting, builder: { key, label, url } | null, request_pages: string[] }`; speed: today's measured values plus `request_paths` and `pages: [{ url, outcome: "done" | "timeout" | "robots" | "failed", hosts, paths }]` (§7.3).

**TypeScript, by lane** (CR I8):
- **AU-1 (lane 1):** `checks.ts` (`ok` and `unsure` drafts, `met_by` on a draft); `load.ts` (§8.1: `AuditItemInput`, filled by both `getAudit` and `listAudits`); `industries.ts` (`stop`, `name`, `book_what`, `BOOKING_TWINS`); `people.ts` and `answer-rules.ts` passes; `confirm.ts` (new, pure: the answer sentences); `src/lib/actions/business-audits.ts`: `confirmAuditCheck` (§8.2) and `auditPictures({ clientId, auditIds })` (at most 100 ids; reads the screenshot evidence rows through the member's session first, keeps only paths in `${clientId}/`, signs them in one Storage call for 600 s [A: long enough for a lazy-loaded list and a screen share's first paint]), both inside the file's existing service-role allow-list entry (`tests/unit/admin-client-guard.test.ts`); `common.ts` (BA014); generated types.
- **AU-4 (lane 2):** `src/lib/business-audit/walk.ts` (new, pure, screen-only): `STOPS` with names, lines, phrases and headings; the item registry (§9.2: names, stops, status rows, asked rules, stuck titles, questions); `stopOf(findingKey, pack)`; `itemStates(items: AuditItemInput, pack)`, the one count function the work view, the list and the report all call (R-I4); `tileLevel`; `headline`; `walkPart(audit, pack)` with the drawing inputs. A unit test pins that every `FINDINGS` key and every pack signal has a stop, and that every lack key belongs to exactly one item or is information. `words.ts` (`FINDING_KIND` for `ok` and `unsure`; `CHECK_STATUS.person` reads "Still to check").

## 14. Security and privacy

- **The reader is unchanged:** the engine's SSRF guard, http on 80 and https on 443 only, at most 3 redirects within the site, 2 MB and 10 s a page, 15 pages an audit, at least a second between requests or the site's Crawl-delay, no cookies or auth headers, `TrifectaAuditBot` and robots.txt by RFC 9309 (AT §14).
- **Inline script and JSON text is read as text, never run** (§5.3): bounded, linear scans; only matched fingerprints and fixed marks kept; the script text never stored or logged; JSON parsed only for `ld+json` and the Squarespace form context, with a step bound.
- **No URL found in page code or in Google's request list is ever fetched by us;** they are only matched.
- **The speed test** loads only pages our reader read in full and robots.txt still opens to us, never with a query string; its key stays in the query string, which `providerFetch` never logs (`speed.ts:94-95`). Kept request paths have no query or fragment.
- **The confirm action:** zod first; the member's own session reads the finding and the audit (row-level security) before any service-role call; sentences built on the server (C186); the definer checks access, the audit, the finding and the twin keys again; a screenshot path must be the audit's own folder.
- **Pictures:** signed only after a row-level-security read, only in the client's own folder, short-lived; screenshots are of the prospect's public home page (AT §4.4 already puts it on the report).
- **The show view** is behind the session gate, row-level security and `auditClient`, opens only for a frozen report, and shows no staff names, notes, tool names or live Google data.
- **Live Google data** is shown only on the work view, on a click, and never printed or frozen (§11.4).
- **Builder names** live only in a check row's `result` and the team's view; a test pins that no prospect template contains a `TOOL_WORDS` term.
- **Logs:** codes and ids only, as today.

## 15. Words

- **Prospect-facing text** (the show view, the report, every finding sentence): no AI, tool or vendor names (`TOOL_WORDS` and `claimProblems` on every template, [S10]); every number a fact with its date or a labelled estimate; no promised results ("a month at stake (estimate)", "It is not a promise."); no legal conclusions ("Automated accessibility score", with "Automated checks find only some problems."); fixed sentences only (rule 8). "Assistant answers" stays the name of the answer check (AT §3 rule 6). Google, Meta's Ad Library and the prospect's own tools may be named (AT Decision 3).
- **Plain short words** on every screen, as in the mockup.
- **Client-facing names, and what changed from mockup C (for Renan):**

| Thing | Words | Changed from mock C? |
|---|---|---|
| Five stops | Found online · Reviews · Site health · Easy to reach · Easy to book; lines They search · They read reviews · They open your site · They call or text · They try to book | No |
| States | Found ("What works here"; "passed" for the prospect) · Gap · **Still to check** | **Yes:** the mockup's "Couldn't confirm", "Not run yet" and "need you" all read "Still to check" (EN621) |
| Tile levels | Strong · Needs work · Has gaps | No |
| A stop with nothing answered | Still to check | **New**, approved by Renan (§9.4, §20) |
| The headline count | "15 of 20 checks passed · 3 still to check" | **Yes:** the mockup's "15 of 23" counted the 3 still-to-check items; the brief says M counts only answered checks |
| Stuck titles | fixed per gap ("Few replies to reviews") | **Yes:** the mockup's "8 of 10 new reviews have no reply" keeps its numbers in the sentence below |
| Text reply in the drawing | what was seen: "no reply by Wed Nov 4, 10:20 AM" | **Yes:** the mockup said "24 hours later"; our threshold is 48 hours (AT Decision 8) and the drawing prints the fact |
| Recent review | within 90 days | **Yes:** the mockup said 30 days; 90 is AT Decision 8 (`thresholds.ts:44`) |
| Accessibility item | "Automated accessibility score" | **Yes:** a plain "check" counted as passed could read like compliance (AT §3 rule 7) |
| Live Google data on the report | none in print | **Yes:** today's printed report and the mock's "Also seen" phone line; on screen only (EN621) |

## 16. Tests

- **Unit (Vitest):**
  - `parse`: every §12.2 fixture; the form rule's cases (contact, sign-up by its wording, newsletter with names and sign-up wording, a "Request info" name-plus-email form with no such wording (unclear), search, login, cart, callback, lone textarea, unreadable fields, page-wide labels, token splitting of `form_fields[name]` and `contact[first_name]`, a loose contact group beside a loose search box); unescaping; `<template>` content; JSON text never in `text`; code hits matched while scanning past the 200th URL; caps on frames, hits and script bytes; a 1 MB unbroken script run read within a generous bound (linear).
  - `fingerprints`: every entry against a fixture; every entry has a valid source (vendor with url, or observed citing RS); maybe entries have `tool: null` and never give Found; `url_patterns` on every URL source; `host_or_link` keeps host and prefix only; `detectRequests` on hosts and white-label paths.
  - `site-rules`: every asked site item gets exactly one state; Found, still to check and Gap paths per item; word-based Found quotes the page; no "members"; the twin signals take book online's state with `met_by = 'booking'`, and a twin found by its own words has `met_by` null; the builder table; an unreadable site gives still to check for visitor items only; RS's 9 false-gap shapes give no Gap; the 3 form false-pass shapes and the 2 "members" shapes give no Found.
  - `speed`: `request_paths` only for `url_patterns` matches, no query; the page runs' outcome rows; the time guard; the booking-row outcome when the home was not read; `ok` forms.
  - `people`, `answer-rules`, `confirm`: each pass at and around its threshold; each answer sentence.
  - `walk` (AU-4): the mapping covers every key; `itemStates` for several findings per item, test items, dismissed; the headline; the tile rule at 0, 1 and 2 gaps and with nothing answered; §9.5's counts; **a list row's counts equal the work view's headline** for the same fixture rows (R-I4).
  - `load` (AU-1): `getAudit` and `listAudits` fill the same `AuditItemInput` from the same rows.
  - `report` (AU-5): the walk part; the cover's caps; no live strip; `not_checked` from skipped and failed rows only; `auditFactsCheck` refusing a count that does not add up, a wrong level, a still-to-check item printed as a gap, an unlabelled rating, a summed gain, a vendor word.
  - Words: `claimProblems` on every template, title, question and stop sentence; no `TOOL_WORDS` term.
  - Parity: `BOOKING_TWINS` equals `tests/fixtures/business-audit/booking-twins.json` (unit); the pgTAP side is below.
  - Mutants: the form rule, the sign-up wording and its phone-or-message limit, the tile rule, the downgrade's key list, the twin move by basis, clearing `met_by` on a direct answer, the claim gate, the origin-only delete, the `reader = 2` gates, the maybe rule on `reader = 1`.
  - `site-rules` (AU-2, R2-M2): the same page with a maybe match gives `unsure` with `reader: 2` and today's `lack` with `reader: 1` or no `reader`.
- **pgTAP:** AU-1's cases in a new file `supabase/tests/business_audit_three_states.test.sql`; AU-7's "default is 2" case in its own file `supabase/tests/business_audit_reader_default.test.sql`, and AU-7 updates AU-1's "default is 1" case to check only rows made before its migration (R2-I1). `unsure` allowed; BA014 for `ok` and `unsure` without evidence; `reader` default 1 after AU-1; `met_by` accepts null or 'booking' only; `private.business_audit_booking_twins()` equals the fixture's literal; `check_save` keeps person rows; `p_unsure` changes only automatic open gaps of the listed keys, twins only beside book online and only where `met_by = 'booking'`, only from a speed save, and nothing on a `reader = 1` audit; the confirm task only on a `reader = 2` audit; the claim gate with booking `queued` and `running` (held), `done`, `failed`, `skipped` and `person` (each released), and with a light audit held by `business_audit_light_claim` (CR M20); the start's `ok` for a chosen listing; `business_audit_finding_confirm`'s grants, 42501, a closed, light or `reader = 1` audit refused, a non-`unsure` refused except an automatic `ok` visitor item with `p_found = false`, an automatic `ok` code item (page title) refused, the evidence row with `recorded_by`; "It is not there" on book online turns a booking-based `ok` twin into `lack` and leaves a words-based `ok` twin alone, and Yes or No moves only booking-based `unsure` twins (R-I2); a twin answered directly has `met_by` null and is not changed by a later answer on book online (R2-I2); the confirm task once; contract v1 and v2 still return lacks only.
- **Integration** (mock services): the speed check is claimed only after the booking row; no second home read; page runs on the contact and booking pages; a robots-closed extra page is never sent to Google; a request-only host turns a gap (and its twin) into still to check; no Places value in any table or in `report`; the print page makes no Places call; no query string stored.
- **E2E (Playwright):** start an audit on site-mock pages that give a still-to-check item under AU-2's rules (a LiveSite script), set its `reader = 2` through `localQuery` (as `tests/e2e/demo-audit.spec.ts:23` reads rows), see the tiles and the to-do strip, answer the still-to-check item, log a call, dismiss a gap (one render, C389), freeze with one item still to check; the cover prints at full caps (page 1 one Letter page, two pages in all, no live strip); the show view 404s before freezing and opens after, hiding costs, tool names and dismissed items; the list row shows the bar and next step; staff not assigned get a 404 on the work view and the show view; axe on all four screens.

## 17. Costs per audit

| Item | Per audit | Label |
|---|---|---|
| PageSpeed Insights: home run, plus up to 2 page runs | $0 | price 0 [S11] |
| Places, the answer check, the reader | unchanged: about $0.35 at list prices past Google's free calls, about $0.21 inside them; the printed report now calls no Places, so a print adds nothing | [A] AT §12 |
| Still-to-check checks | about 1 minute of staff time each [A]; on the 23 sites 0 on 19, 1–2 on 3, 8 on the script-built one [S15, §12.4] | [A], measured |
| Quota use | at most 3,600 PageSpeed runs a month, about 120 a day | [computed] §7.5 |
| Caps | unchanged: 200 full and 1,000 light audits a month per agency | `thresholds.ts:29,32` |

## 18. Task split

S = days, M = about a week, L = two weeks or more. One review each. **Re-review** marks the tasks that decide what a prospect reads as a gap or a pass, or touch the facts check, a definer's access or rule 4.

| Task | What | Size | Lane | Needs | Re-review |
|---|---|---|---|---|---|
| **AU-1** Data and three states | The migration (§13: kinds, `reader` with default 1, `met_by`, trigger, `check_save` with its `reader = 2` gates, claim gate, start, confirm definer with the twin rules, twins); `checks.ts`, `load.ts` (`AuditItemInput` for `getAudit` and `listAudits`), `industries.ts` fields and `BOOKING_TWINS` with its fixture; person, answer and start passes; `confirm.ts`; `confirmAuditCheck` and `auditPictures`; BA014; generated types; pgTAP and unit; **the one-time edits to lane 2 files named below** | M | 1 | — | **Yes** (the definer's access, the evidence trigger, `check_save`, the gates, the twin basis) |
| **AU-2** Smarter reading | `parsePage` (§5.1–§5.3), fingerprints and `detectRequests` (§5.5, §7.1; `detect` keeps its signature), site rules in three states with the twins and their basis (§5.6), the maybe rule for `reader = 1` audits (they keep today's gap) with its test and the `reader` read in `server.ts` (R2-M2), the builder (§6), the booking row's `builder` and `request_pages`; the fixtures; `scripts/audit-accuracy.ts` and its run on the 23 sites (0 false gaps, 0 false passes) | L | 1 | AU-1 | **Yes** |
| **AU-3** The speed test's requests | `speed.ts` (paths, page runs, categories, timeouts), `server.ts` (pages from the booking and search rows, partial reads allowed, robots once, no second home read, the time guard, `p_unsure` with twins at the save), the speed `ok` forms; integration with mock Google; the script's run again with the rendered request lists | M | 1 | AU-1, AU-2 | **Yes** (rule 4) |
| **AU-4** Work view | `walk.ts` (new; `itemStates` on `AuditItemInput`) and `words.ts`; the top band, the to-do strip (twins left out while book online is still to check), five stops with the five drawing components, Confirm, "It is not there" and Dismiss in place, the person-check forms moved into their stops, Also noted, Dismissed, How each check ran; C389; e2e and axe. **Its e2e needs AU-2's rules** for a still-to-check item, and sets `reader = 2` on its own audit (§16) | L | 2 | AU-1, AU-2 merged | — |
| **AU-5** Report cover and facts check | `walk` in `buildAuditReport`, the gap order, the cover caps, the still-to-check warning, `not_checked` for walk reports, person-answer sources (R-M4), `auditFactsCheck` (§8.4), the cover on screen and in print with the picture, `LiveStrip` out of the print route; the full-caps one-page e2e; the audit e2e files' changes | M | 2 | AU-1, AU-4 | **Yes** (the facts check, labels, no Google value) |
| **AU-6** Show to prospect and the list | The `(print)` show route (frozen only); the list rows on `itemStates` (frozen rows from `report.walk`), thumbnails and next step; the quiet costs line; e2e and axe | M | 2 | AU-4, AU-5 | — |
| **AU-7** Demo and the switch to the walk-through | The demo prospects (Lumen Aesthetics and AR-6's HVAC prospect) with `reader = 2`, evidence rows for every seeded `ok` and `unsure` row (BA014; demo audits skip the automated checks), Found, Gap and one still-to-check item, a frozen cover and page 2; the demo e2e; `docs/demo.md`; **the one-line migration that sets `reader`'s default to 2** (R-I1), its pgTAP file, and the update of AU-1's "default is 1" case | S | 2 | AU-2, AU-3, AU-4, AU-5, AU-6 merged | — |

```
AU-1 ──┬→ AU-2 ──→ AU-3 ──────────────────┐            (lane 1)
       │     └──────┐                      │
       └────────────┴→ AU-4 → AU-5 → AU-6 ─┴→ AU-7     (lane 2)
```

**Why AU-7 is back on lane 2** (revision 3): `detect` keeps its signature, so AU-2 no longer edits `scripts/demo-data.ts`; the demo e2e files AU-7 changes are lane 2's (R-I5); and AU-7's default switch needs every lane's work merged anyway.

**What the screens need from the data task, and how lane 2 starts:** the `ok` and `unsure` kinds, `origin` and `met_by`; `AuditDetail.found`, `unsure`, `picture`, `walkReady`, `builder`, `requestPages`, `items`; `listAudits`' `AuditItemInput`; the pack fields `stop`, `name`, `book_what`; `confirmAuditCheck`; `auditPictures`. **Lane 2 starts once AU-1 merges** (CR I8); AU-4 merges after AU-2 too, for its e2e. Lane 2's unit tests use fixtures; its e2e audits set `reader = 2` themselves.

**No file in both lanes** (R-I5):

| Lane 1 only | Lane 2 only |
|---|---|
| AU-1's migration; `checks.ts`; `load.ts`; `industries.ts`; `people.ts`; `answer-rules.ts`; `confirm.ts`; `parse.ts`; `fingerprints.ts`; `site-rules.ts`; `server.ts`; `speed.ts`; `src/lib/actions/business-audits.ts`; `src/lib/actions/common.ts`; `src/lib/database.types.ts`; `scripts/audit-accuracy.ts`; `tests/fixtures/business-audit/**`; `tests/integration/mocks/site.ts` (the site mock: lane 2 never edits it, and sets its pages only from its own spec files and helpers); unit tests for those files, including `tests/unit/actions/business-audits.test.ts`; pgTAP (except AU-7's own file); `tests/integration/audit-worker.test.ts`, `audit-answers.test.ts`, `audit-google.test.ts`; `tests/integration/outreach-preview.test.ts` (its tier counts fewer gaps) | AU-7's migration; `walk.ts`; `words.ts`; `report.ts`; `review.ts`; `src/components/business-audit/**`; `src/app/(app)/clients/[clientId]/business-audits/**`; `src/app/(print)/**`; `scripts/demo-data.ts`, `scripts/seed-demo.ts`, `scripts/demo-audit.json`, `scripts/demo-audit-hvac.json`; `docs/demo.md`; AU-7's pgTAP file `supabase/tests/business_audit_reader_default.test.sql`; unit tests for those files, including `tests/unit/scripts/demo-data.test.ts` and `tests/unit/business-audit/for-proposal.test.ts`; `tests/integration/audit-readiness.test.ts` (the report's); the seven e2e files that read audits: `tests/e2e/business-audits.spec.ts`, `demo-audit.spec.ts`, `demo-readiness.spec.ts`, `readiness-page.spec.ts`, `owner-interview.spec.ts`, `proposals.spec.ts`, `review-fixtures.ts`; new e2e files |

**The two stated exceptions** (revision 4, R2-I1), each a one-time edit at a point where the other lane is not working on the file:
- **AU-1 edits these lane 2 files once, before lane 2 starts** (AU-1 merges first): `scripts/demo-data.ts:1777`, where `DemoAuditFinding.kind` becomes `DraftFinding["kind"]` (it is filled from `d.kind` at `:1870`, so it must take `unsure`); the typed `AuditDetail` and `AuditFinding` fixtures in `tests/unit/business-audit/report.test.ts`, `report-readiness.test.ts`, `readiness-page.test.ts`, `for-proposal.test.ts` and `tests/unit/scripts/demo-data.test.ts`, which gain the new required fields; and `demo-data.test.ts:1017`'s check "one finding of each kind", which becomes unique per key and kind, since AU-1's person passes add an `ok` `call_not_answered` row beside Lumen's `rang_out` call's gap.
- **AU-7 edits one lane 1 file once, after every other task is merged:** AU-1's pgTAP case "`reader` default 1", which then checks only that rows made before AU-7's migration read 1.

The integration tests are `tests/integration/audit-*.test.ts` (revision 2's `tests/integration/business-audit/**` does not exist). Files AU-1 or AU-2 do not edit but whose output changes after them (`scripts/demo-data.ts` builds the demo audit through `siteFindings` and `personFindings`, `scripts/demo-data.ts:1845-1915`): their rows stay `reader = 1`, so today's page and report show the same as now, and the seeded `ok` and `unsure` rows carry evidence from the same drafts; lane 2's AU-7 changes them. `CODE_MESSAGES` gets BA014 at the end of the BA codes. Before AU-1, the controller checks that no task in flight edits `business_audit_check_save`, `business_audit_claim` or `business_audit_start_impl`, and tells the lead engine's owner that the preview tier will count fewer gaps (§5.1). The lane 1 receptionist carries (C362, S5, K2-K9) touch no audit file.

**Releases:** feat stays releasable between every task (R-I1): until AU-7, every audit is `reader = 1` and keeps today's page.

**What waits on Renan:** only §22's staging steps (needed to see live speed runs and pictures on staging). His three answers are in §20. Nothing goes to main or staging until he says he is ready (EN383).

## 19. Decided here

- **D1. The contact-form rule** (§5.2): the brief's rule decides Found, RS's wider truth decides unclear; sign-up (by its wording only), search, login and cart never count; a plain name-plus-email form without sign-up wording is unclear. Why: removes the form false passes without new false gaps (measured, §12.4; R-I3).
- **D2. Loose fields as one group per page, with search, password and cart fields removed first.** Why: P1 as RS ran it; CR I2. Ceiling: two loose groups on one page can merge; upgrade by grouping under the nearest common parent if the script shows it.
- **D3. Page code read as text, matched against the fingerprints while scanning, never read as page text.** Why: P3–P5; CR I3; Square Online's placeholders.
- **D4. All page text counts as shown; word-based Found quotes the page; "members" leaves the membership words.** Why: CR C1, measured; the quote makes a pass an observed fact.
- **D5. Presence needs a vendor page or two observed sites (EN619); maybe needs one site, has `tool: null` and only gives still to check.** Why: a maybe removes nothing and costs a minute.
- **D6. A code hit is Found, worded "set up on your page".** Why: EN619.
- **D7. The builder table keeps three builders whose markers change a state; the label reads the generator meta; the builder alone never changes a gap.** Why: CR M19; Renan's own true chat gap.
- **D8. The speed check waits for the booking row, reuses the site check's read, asks robots once, runs the home page and up to 2 pages while one of three items is a gap; request hits only give still to check; no `tool_seen` from requests; full and light audits alike.** Why: one SQL gate; no Crawl-delay wait; EN619; fewer runs.
- **D9. `detect` keeps its signature and its callers' `[]`; `detectRequests` reads the speed runs' lists at the speed save.** Why: the request list cannot exist when the site rules run; keeping the signature spares `demo-data.ts` and `preview.ts` an edit (R-I5).
- **D10. Three states as finding kinds on the item's lack key, each with evidence (BA014).** Why: no new keys; every lack-only reader stays correct.
- **D11. A still-to-check item is answered in place through a service-role definer with server-built sentences; one task per `reader = 2` audit; an automatic Found visitor item can be answered "It is not there"; code items cannot.** Why: C186; the freeze pattern; CR M16, R-M3.
- **D12. Signals met by booking are twin rows that record their basis (`met_by`) and move with book online only when their basis is book online, on every answer.** Why: CR I5's first direction keeps every state as a row with evidence, which the report and BA014 need; the basis stops a false pass after "It is not there" and keeps a twin found by its own words (R-I2).
- **D13. Freezing is allowed with items still to check, with a warning.** Why: §8.3.
- **D14. M counts answered items only; dismissed items leave the count; live Google findings are not items; `reader` marks walk-through audits; `reader = 1` audits keep today's page; one count function for the work view, the list and the report.** Why: the brief; AT §7; CR M7, M19; R-I4.
- **D15. A stop with nothing answered reads Still to check.** Why: under the rule alone it would read Strong with nothing checked. Approved by Renan (§20).
- **D16. Drawings from stored data only, one generic set with the pack's words, plain sketches.** Why: AT §7; CR M14.
- **D17. Show to prospect is a `(print)` route that opens only once frozen.** Why: EN621 and AT §3 rule 1; Renan's answer (§20).
- **D18. The cover replaces page 1 for walk-through audits and keeps short need, savings, still-to-check and not-checked lines.** Why: AT §1's four parts, approved by Renan (§20); CR I7.
- **D19. No live Google data in print or in a frozen report, for every report.** Why: EN621; AT §7 item 5's own fallback; Appendix A item 1 open.
- **D20. One word, "Still to check", for every item waiting on a person or a confirmation.** Why: EN621.
- **D21. Light audits use the same reading rules; their still-to-check items are never asked of a person; the lead engine reads gaps only.** Why: fewer false gaps reach outbound; light audits have no person tasks (EN414).
- **D22. No new checks from the mockup's placeholder rows.** Why: each needs its own rule and research.
- **D23. A lab score of 50–89 passes, with Google's band words.** Why: AT §5.1 makes it information, not a lack.
- **D24. Person-check passes use today's thresholds.** Why: AT Decision 8.
- **D25. On an unreadable site, visitor items read still to check.** Why: today such a site hides its true gaps (RS §3, tonys).
- **D26. Stored sentences stay with their rules; `walk.ts` is screen-only and lane 2's; AU-7 runs on lane 2 with the demo files and the demo e2e.** Why: CR I8, R-I5; no file in both lanes.
- **D27. Two corrections of RS's truth** (cosmo membership, schrock financing), each with its quote, go into `truth-overrides.json` in the research folder; schrock's is marked as an inference. Why: §12.4's evidence; RS overruled three of its own cells by hand the same way.
- **D28. `reader`'s default switches to 2 in AU-7, not AU-1; the speed save's still-to-check step and the confirm task are for `reader = 2` audits only; no release window.** Why: R-I1: a `reader = 1` audit never gets an item its page cannot show, so feat stays releasable between tasks.
- **D29. The minutes between AU-7's migration push and its deploy are accepted.** Why: R-M10; staging only, and the audit is run again.
- **D30. The new `AuditDetail` and `AuditFinding` fields stay required; AU-1's and AU-7's one-time edits to the other lane's files are named exceptions.** Why: strict types catch a missing field; the edits never overlap the other lane's work (R2-I1).
- **D31. A direct answer on a twin clears its `met_by`.** Why: it is then the person's own evidenced answer, which §7.4 says is never touched (R2-I2).
- **D32. A maybe match gives still to check only on `reader = 2` audits.** Why: a `reader = 1` audit has no screen to answer it on, so it keeps today's gap (R2-M2).

## 20. Decided by Renan

- 2026-11-06: smarter reading only, no paid rendering service; the three uses; the headline "checks passed" plus five area tiles; look C, the walk-through; the tile rule Strong 0 / Needs work 1 / Has gaps 2+ with checks still to confirm not gaps; Part 1 and Part 2 approved as written in progress.md [S2].
- **2026-11-06, his answers to revision 2's three questions** [S2]:
  1. **"Show to prospect" opens only after review, once the report is frozen** (§11.2, D17).
  2. **A stop where nothing has been answered reads "Still to check"**, not Strong (§9.4, D15).
  3. **The cover keeps a "What fixes it" line under each top gap and one "What you could save" line** (§11.4, D18).
- Earlier and still binding: AT Decision 3 (name the data sources a prospect can check), Decision 5 (200 audits a month), Decision 8 (the thresholds); the launch prices; "lawyer later" (AT Appendix A stays open); the memories in [S14].

## 21. Questions for Renan

None open. Revision 2's three are answered (§20).

**For his information (already ruled, EN621):** live Google data (ratings, nearby places, listing details) shows only on screen, never in the printed report; and every check waiting on a person or a confirmation reads "Still to check" everywhere.

## 22. For Renan: staging steps

Needed only to see the speed runs, the site picture and the request-list step on staging. Claude checks after each.

1. **Turn on the audit worker on staging** (Release 7c step 9.1). In the Supabase SQL editor for the staging project (`uclvrurgjogbrqejpbxr`), run:
   `select vault.create_secret('https://trifecta-crm.vercel.app/api/audit-worker', 'audit_worker_url');`
   Why: without it an audit runs its site checks once, right after it starts, and never its speed check, so there is no picture, no site-health speed checks and no request-list step. **It also turns on the receptionist's weekly knowledge refresh**, which runs inside the same worker and reads only pages a person added (CR M11; `route.ts:4,41`; Release 7c report line 567). Claude then checks, two minutes later, that the worker answers 200 (`net._http_response`).
2. **Add the Google key.** Google Cloud console → APIs & Services → Credentials → Create credentials → API key. Restrict it to "PageSpeed Insights API" and "Places API (New)", add a budget alert, and put it in Vercel as `AUDIT_GOOGLE_API_KEY` (server only, never `NEXT_PUBLIC_`). Why: without it the speed check is skipped and the Google parts say "not set up".
3. **Optional: read the speed test's daily limit.** In the same Google Cloud project, open Quotas for `pagespeedonline.googleapis.com` and tell us the number. Why: no official page states it (RS §6); our use is at most about 120 runs a day [computed].

Already asked, still open: mark Trifecta AI as Trifecta's own account (its Settings → Plan → Own account) so `/clients/6/business-audits` opens on staging [S2]; and before auditing a real prospect, publish the reader's info page and set `AUDIT_BOT_INFO_URL` (Release 7c report, step 1.2).

## 23. What this spec could not settle

- **The speed test's quota:** no official number (RS §6); 25,000 a day is third-party and unverified.
- **Whether `network-requests` comes with the PERFORMANCE category alone, and how long Google's load waits:** checked on the first keyed run (§7.2).
- **Gravity Forms and Contact Form 7 raw markup:** not seen on the pages read (RS §1); the page-wide label reading should cover them, and the unclear case catches the rest.
- **A second public site for the GHL booking link and tawk.to:** not observed; both stay maybe.
- **The research's truth is our own render** (desktop Chromium, no clicks; RS §0); a widget that loads late or on a click is missed there as in Google's run, and an entrance animation can hide text in the render (schrock, §12.4).
- **Pack signals on the 23 sites:** no truth exists; reported "unjudged" (§12.3).
- **Google's terms on person-recorded rating and count in a kept PDF:** AT Appendix A items 1–2, parked for counsel ("lawyer later").
- **minimale's chat:** only Google's real request list can show whether Intercom loads there; it stays a gap until a keyed run, then still to check if it loads (§12.4's stand-in says it would).
- **This revision's re-run is a scratch probe**, not AU-2's code (§12.4); AU-2's script run is the real measure.
- **Whether schrock's financing block shows to a visitor who scrolls** is an inference from its entrance animation (§12.4); a longer-scroll render would settle it.

## 24. Sources

1. `LEDGER/audit-accuracy-research.md` (2026-11-06): §0 method and code facts, §1 builders, §2 widgets and their sources, §3 the 23-site baseline, §4 P1–P8, §5 what stays invisible, §6 the PageSpeed quota pages.
2. `LEDGER/progress.md`: Renan's choices and Part 1 and 2 approval ("Yes, start", 2026-11-06), C388, C389, C390, EN618, EN619, EN620, the mockups entry, the `/clients/6` own-account note; and the coordinator's EN621 instructions for revision 2; EN622 and Renan's three answers of 2026-11-06, relayed by the coordinator for revision 3.
3. `LEDGER/audit-upgrade-spec-brief.md`.
4. AT, `docs/superpowers/specs/2026-10-10-audit-tool-design.md`: §3 rules, §4 flow, §5 checks, §6 parts, §7 Google data, §8 report, §12 costs, §13 data, §14 security, §15 tests, Decisions 3, 4, 5, 8, Appendix A.
5. AR, `LEDGER/ai-readiness-spec.md` §10, §16, §18.
6. `LEDGER/design/mock-audit-c.html` with its PNGs; `mock-audit-a.html`, `mock-audit-b.html` (reference only); `design/direction.md` (§4 tokens, §6 accessibility).
7. Code, site reading at `55566c46`: `src/lib/business-audit/parse.ts`, `site-rules.ts`, `fingerprints.ts`, `signals.ts`, `pick.ts`, `reader.ts`, `robots.ts`, `thresholds.ts`, `hosts.ts`.
8. Code, worker, report and screens at `55566c46`: `server.ts`, `speed.ts`, `checks.ts`, `people.ts`, `load.ts`, `report.ts`, `review.ts`, `rebuild.ts`, `industries.ts`, `for-proposal.ts`, `words.ts`; `src/lib/actions/business-audits.ts`; `src/components/business-audit/*`; `src/app/(app)/clients/[clientId]/business-audits/**`; `src/app/(print)/**`; `src/app/api/audit-worker/route.ts`; `src/lib/outreach/preview.ts`; `scripts/demo-data.ts`.
9. Migrations: `20261024010100_business_audit_tables.sql`, `20261024010200_business_audit_functions.sql`, `20261024225552_business_audit_contract.sql`, `20261026035730_business_audit_light.sql` (the newest `check_save`, `claim`, `settle`, `start_impl`, `findings_replace`, origin, contract v2), `20261026180633_outbound_pipeline.sql` (`business_audit_light_claim`), `20261105150100_business_audit_interview_freeze.sql` (the newest `business_audit_review`).
10. `src/lib/funding/claims.ts` (`TOOL_WORDS`, `claimProblems`); `src/lib/actions/common.ts:233-250` (BA001–BA013).
11. AT §5.1 and §12: the Cloud console lists PageSpeed Insights at price 0 ([S] in AT).
12. Next 16 docs in `node_modules/next/dist/docs/01-app/03-api-reference/`: `03-file-conventions/route-groups.md`, `layout.md`, `page.md`; `04-functions/refresh.md`.
13. `docs/go-live.md` (audit worker and `AUDIT_GOOGLE_API_KEY`); `LEDGER/release-7c-report.md` step 9.1 and the variables list.
14. Memories: `deliver-what-we-promise.md`, `three-goals.md`, `ux-priority.md`, `vision-most-powerful.md`.
15. CR, `LEDGER/audit-upgrade-spec-critique.md` (the critique and its "Re-check 1" section, with their measured counts on the saved pages), and the re-runs for revisions 2 and 3 (2026-11-06): a scratch probe over `Worktreesudit-research\<site>
aw\*.html`, `analysis.json` and `rendered\*.json`, reading the pages as text with the repo's parse5; results in §12.4.
