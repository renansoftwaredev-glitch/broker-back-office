# Task F1-5b report (EN691): the client's file view, lane 2

**Lane 2**, `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch `feat/lane2-f1-5b` made at exactly 9b2d2610 (FETCH_HEAD of
origin feat/automation-engine). Backup pushed: `origin/feat/lane2-f1-5b` = 6168a46d (a new branch, no force). feat, main and staging untouched.
No untracked ledger file blocked the checkout, so nothing was moved.

## Commits

| Hash | Subject |
|---|---|
| e510a725 | test(funding): F1-5b (EN691) failing first: the client's file view, the footer's funding parts (C431), what is on record (C430), Documents in's date (C434), and C436 |
| 6168a46d | feat(funding): F1-5b (EN691) the client's file view: the sentence from the records, the specialist, the route, the sections current phase first, What you signed; C431, C430, C434, C436 |

Package: `task-f1-5b-package.diff` (`git diff 9b2d2610..HEAD -- . ':!.superpowers' ':!.claude'`): 16 files, +1,396 -85, all lane 2
(the page, `src/components/funding/**`, `portal.ts`, `link-copy.ts`, e2e and unit tests). No lane 1 file, migration or types file.

The feature commit also holds test-only fixes made after the failing-first commit:
- the e2e fixture: a data-sharing box naming the lenders replaces the seeded one, since `document_requests_guard` forbids changing a
  request's scope; the offer choices go through the link's own `/offers` route; the text version is read from the database; the broker
  phone is a Chicago number, so `formatPhone` gives "(312) 555-0100";
- an attribute-order regex in `link-page.test.ts` (React writes `checked` before `value`);
- two type annotations for typecheck.

## Which page a link gets (`page.tsx`)

- **The file view** shows when all of these hold: the pack is `funding`; the link asks something (not `nothingAsked`); the view has a
  `file` on a route pipeline; and the link does not hold an unfinished application (asked and not signed).
- That includes a staff link, which asks no application (C421). §13.3's tables and the screenshots' phases need it, and staff links are the
  only links today.
- Everything else keeps today's page unchanged: the unfinished application, the empty link and credit-repair links. The dead link is
  F1-5a's not-found page, unchanged.

## Bar items

| Item | Met | Where |
|---|---|---|
| (a) §13.2 top to bottom | Yes, except the revoked half of (c) and the application's View, both below | Header: `BusinessBar` (the business name and logo as `/b/` shows them, Call with the broker's phone). The h1 is the business line "Brightline Plumbing LLC · your funding file" (dba, else the legal name; "Your funding file" without one), and the h2 is the sentence (§17.7). The specialist card (`portal-file.tsx`) shows the deal owner's name, "Your funding specialist", the phone and email as full-width 44 px links on a phone, and the hours ("Mon–Fri, 9:00 AM to 6:00 PM (Central Time)", `hoursLine`). The route has five stops, You are here, done stops with their words and date, and no passed state. Sections come current phase first. Your offers are cheques: "Reaches your bank" is the large number, and each card carries §13.2's sentence (`LINK_COPY.lenderAcceptance` reworded). Still needed is titled by who asked ("We still need", "{lender} asked for these before it decides" only when the view names the lender, else "A lender asked for these before it decides"), with "Due Nov 7" chips, helper lines from `items.ts` and "We received it". Permissions still to agree to are asked here too. What you signed shows each card's date, and View shows the exact text, its scope and "Text version N". Then the closing line (`receivedLine`), then the footer with the privacy link. |
| (b) C431 | Yes | `page.tsx`: on a non-funding link the preferences are `false`, so the footer has no Email and text preferences at all (it cannot post one answer without the other: the route takes both). `canClose` = funding and `file.status === "open"`. `portal-footer.tsx` draws them only so. |
| (c) C434, the date | Yes, with no date | Documents in never shows a date. `itemsAcceptedAt` goes null once a lender asks for one more item, so it cannot give a stable date. The stop reads "Done" behind the current one, and "N documents to go" or "We are reviewing them" while current. |
| (c) C434, a revoked permission | **Not met: needs lane 1** | `signed` joins grants with `status = 'granted'`, and a revocation is a separate row that changes neither the grant nor the request. So the view cannot tell a revoked permission, and showing one as stopped needs a `revoked` flag in `link_portal_view`'s `signed` (lane 1). What I did instead: no card says "in force" (unit and e2e check it); each says only what is true either way, the agreed date and the text. Per the brief, I made no new read and no lane 1 edit. |
| (d) preferences from `consents` | Yes | `Preferences` starts granted as Yes and revoked as No; with nothing on record, nothing is chosen. The held boxes are untouched (F1-4). |
| (e) a lost or closed file | Yes | "Your file is closed", then "Questions? Call us at (312) 555-0100." from the specialist phone, with no line when there is no phone. The route is grey and no stop is current. No offers, uploads or boxes are asked; What you signed and the closing line stay. A file closed on the page itself keeps F1-5a's Closed state. |
| (f) unfinished application, empty link, dead link | Yes | Unit (`portal-page.test.ts`) and e2e (funding-portal's empty-link test unchanged; document-link's dead-link test unchanged). |
| (g) WCAG 2.2 AA and words | Yes | axe clean at 1440 and 390 at all five phases. No sideways scroll at 390, at 320 or at 200% text. Every main button is 44 px at 390, and the View summary is at least 24 px (44 px on a phone). Chips and stop states are in words, with the sr-only "Stop 4 of 5, Offers, you are here." The route is an `ol`. `claimProblems` checks the main text at each phase, and lane 1's `templates.test.ts` claims-checks every new `LINK_COPY` string (it passes). No AI, tool or vendor name, no promise, no state words, and nothing says "portal". |
| (h) pure pieces in `portal.ts` | Yes | `fileSummary` (the §13.3 sentence from `clientPhase`, its line, the five stops, the first section), `neededGroups`, `hoursLine`, `portalDate`; unit tests in `portal.test.ts`. |

## C436 (EN691)

- **M1:** the card's opt-out buttons are `disabled={busy}` (`consent-opt-outs.tsx`).
  - The e2e test (`funding-consent.spec.ts`) closes the confirm while Stop texts runs. It then checks every opt-out button on the card is
    disabled before the answer comes back.
  - Mutant (`disabled` removed): that e2e failed ("Expected: disabled, Received: enabled"). Killed.
  - Modal itself is unchanged (`shared.tsx` is outside this scope).
- **M2:** `consent-card.tsx` draws the Revoke area (wrapper, `RevokeGrant`, its status line) only while `grant.inForce`.
  - Unit: a revoked permission adds no status line and no wrapper.
  - The e2e line that read "Revocation recorded." after the refresh now checks that the revoked row has no status line. Its "Revoked" chip
    says what happened.
  - Mutant M20 below: killed.

## Tests (exact counts)

**Failing first** (e510a725, before any implementation; portal, link-page, portal-page, portal-file and consent-card unit files):
- 5 files failed; **35 failed, 26 passed (61)**.
- `portal-file.test.ts` could not load (its module was missing), so its 9 tests did not run.
- The e2e changes were committed with them. I did not run them failing first: the lock was free, but the unit failures already covered
  each rule.

**My unit files after:** portal 29/29, link-page 22/22, portal-page 7/7, portal-file 9/9, consent-card 3/3. All 37 funding unit files: 964/964.

**Gate, under the lock** (taken 18:09:56Z with noclobber, holder line "lane2 F1-5b 2026-11-08T18:09:56Z"; released 18:37:39Z; run under
EN688, so no quiet-machine wait):
- **Whole unit suite, once:** 421 files; **9,844 passed, 3 failed** of 9,847. Each failed file was rerun alone at once and passed, so these
  are load flakes (see Flakes).
- **Typecheck** (`.next` cleared): exit 0.
- **Lint:** exit 0; 0 errors, 2 warnings, both the known untracked `.superpowers` mock files.
- **E2e** (`.next` cleared, `--workers=1`, 18:29:32Z to 18:36:10Z): **41/41 passed** on the first run, with no rerun needed:
  - funding-portal 6
  - document-link 9
  - submissions 12
  - funding-money 8
  - authorizations 2
  - funding-consent 4
- **C420:** the runs rewrote tracked screenshots under `design/built/f1-5a/` and `design/built/f1-7/`. All were restored with
  `git checkout --`, and nothing was committed.
- **Db:** the lane 2 stack was reset at dispatch (`supabase db reset --local`, exit 0), then `seed:packs` (14 packs). `demo:seed` was not
  run: the e2e fixtures reach every phase.

## Flakes (EN688)

All three are in the whole unit suite run, in files this task did not touch:

| Test | What failed | Rerun alone |
|---|---|---|
| `statement-scan.test.ts` › "a small file whose stream inflates to 512 MB is refused quickly, by the worker's own memory" | ran 23,899 ms | file passed 27/27 at 18:27Z |
| `statement-scan.test.ts` › "where the worker cannot report its memory, the process's own growth stops it" | ran 25,964 ms | the same 27/27 run |
| `statement-eval.test.ts` › "meets the bar on every fixture…" (the dry run with the stand-in, not the paid eval) | ran 5,010 ms | file passed 15/15 at 18:27Z |

These are the same files Merge F1-7b and F1-2c reported as load flakes. No e2e flake.

## Mutants (one per rule; each run on the file, then restored; all killed)

| # | Mutant | Killed by |
|---|---|---|
| M1 | records ignored: a published offer never counts (I14) | portal.test, 3 failed |
| M2 | a lost file with no phone line | portal.test, 1 |
| M3 | "Your file is with 0 lenders" | portal.test, 1 |
| M4 | C434: Documents in dated from `itemsAcceptedAt` | portal.test, 2 |
| M5 | a stop behind the current one with no record is not done (passed-like) | portal.test, 2 |
| M6 | Still needed always first | portal.test, 1 |
| M7 | a lender's items under We still need | portal.test, 1 |
| M8 | an accepted item asked again | portal.test, 2 |
| M9 | hours never merged into ranges | portal.test, 1 |
| M10 | an unfinished application gets the file view | portal-page.test, 1 |
| M11 | C431: the funding question on every link | portal-page.test, 1 |
| M12 | C431: Close my file on a deal that is not open | portal-page.test, 1 |
| M13 | a lost file still asks | link-page.test, 1 |
| M14 | the file view asks agreed boxes again | link-page.test, 1 |
| M15 | no privacy link | link-page.test, 1 |
| M16 | the preferences ignore what is on record | link-page.test, 1 |
| M17 | the cheque has no large number | link-page.test, 1 |
| M18 | the route marks no stop current | portal-file.test, 1 |
| M19 | View without the text version | portal-file.test, 1 |
| M20 | C436 M2: the Revoke area on a revoked permission | consent-card.test, 2 |
| M21 | the file view's closing line gone | link-page.test, 1 |
| M22 | a received item reads "Received", not "We received it" | link-page.test, 1 |
| M23 | no due date on an item | link-page.test, 1 |
| M24 | C436 M1: the opt-out buttons not disabled while one runs | e2e funding-consent, 1 failed (under the lock, after the gate) |

## Screenshots

`LEDGER\design\built\f1-5b\`:
- `file-documents-1440.png`, `file-documents-390.png`
- `file-lenders-1440.png`, `file-lenders-390.png`
- `file-offers-1440.png`, `file-offers-390.png`, `file-offers-200-percent.png`
- `file-funded-1440.png`, `file-funded-390.png`
- `file-lost-1440.png`, `file-lost-390.png`

The e2e fixture (`funding-portal.spec.ts` `fileAt`) draws them all; the demo was not used.

## Untested or not checked

- No screen-reader run; the states are checked through the sr text in unit tests and through axe.
- `funding-hq.spec.ts` also opens `/d/` links. It is not among the specs this brief names (EN501), so I did not run it. Its assertions use
  the same roles the file view keeps (the boxes' articles, Confirm, the authorizations region, item list items, the offer article), so I
  expect it to pass. The merge gate will show it.
- A credit-repair link is tested in unit only (`portal-page.test.ts`). The e2e seed helper builds only business-funding deals.
- The impeccable detector gives one warning: "border accent on a rounded element" for What you signed's `border-t-2` on a `rounded-b` card.
  I kept it on purpose: it is MC's own `r-papers` look (a square top, rounded bottom corners).

## Concerns for the controller

1. **Bar (c)'s revoked half needs lane 1** (see the table): a `revoked` boolean per `signed` row in `link_portal_view`, using
   `private.authorization_in_force`'s rule, and `PortalView.signed[].revoked`. With it, What you signed can read "Stopped on …" in one line.
   Until then no card claims "in force".
2. **The application's View:** the application card shows its signed date with no View. The view gives no application text, and §13.2
   forbids showing a stored file. A text needs a lane 1 read (the signed PDF's answers as text, or the application text version).
3. **Apply from the stage with nothing to sign:** a staff link at New Application or Pre-qualified, whose link asks no application, reads
   as Documents ("We need a few documents", or "We are reviewing your file"). §13.3's "Finish your application" would point at a step the
   page does not have. The unfinished online application never reaches the file view (bar f).
4. **Lender items stay after funding:** on a funded or closing file, Still needed still lists another lender's open item if the view
   gives one (the fixture's Bayview check). Should the file view hide lender items once the file is funded? A one-line rule if wanted.
5. **Non-funding links lose the whole preferences control,** not only the funding question. Posting texts alone would need an
   email-marketing answer the client never gave.
6. The header bar's Call is `BusinessBar`'s outline button, 36 px on a phone. The specialist card under the sentence carries the 44 px
   full-width phone link (§17.3), so I left the shared booking component as it is.
7. The offer amounts show cents ("$58,800.00"), from `offers.ts` (lane 1) as built. MC shows "$58,800"; that is F1-10's (new offer figures).

## Fix round 1 (EN696)

Same implementer, lane 2, from 6168a46d. Per EN696, I1 (the revoked permission) is a lane 1 carry and is not touched here.

**Commits**

| Hash | Subject |
|---|---|
| a7bae4e2 | test(funding): F1-5b fix round 1 (EN696) failing first: the sentence follows the client's actions, a funded file asks no lender's item, You are here on Documents in for a staff link at Apply |
| 8ca40dbd | fix(funding): F1-5b fix round 1 (EN696): the file view draws its sentence and route again after each action, a funded file asks no lender's item, You are here on Documents in for a staff link at Apply |

Backup `origin/feat/lane2-f1-5b` fast-forwarded 6168a46d..8ca40dbd (no force). Package: `task-f1-5b-package-fix-1.diff`
(`git diff 6168a46d..HEAD`, without `.superpowers` and `.claude`): 8 files, +122 -12, all lane 2.

**Each item**

| Item | Fix | Where |
|---|---|---|
| M1 | In the file view, a successful upload, an agreement (at least one box saved) or an offer choice asks the server to draw the page again. The sentence and the route then match the closing line with no reload, and what the client did here stays (each item's state, the boxes asked, the choices). A small `Redraw` component calls `router.refresh()`. It renders only in the file view, so today's page and lane 1's `tests/unit/vault/link.test.ts`, which renders `LinkPage` with no app router, need none (a hook in `LinkPage` itself broke that lane 1 test, so I moved it). One addition the redraw made visible: once the client chooses an offer, no other offer reads as ready (§13.3's "an offer published, none chosen"). The sentence becomes "Lenders are reviewing your file" and the Offers stop "Lenders are reviewing". | `link-page.tsx` (`Redraw`, `redraw` in the three callbacks), `portal.ts` (`open`) |
| M2 | `stillAsked(documents, items, funded)`: on a funded file (`file.status === "won"`), every lender's item leaves Still needed and the closing count, and Trifecta's items stay. `page.tsx` passes the result to `LinkPage` and to `neededGroups`. In the e2e fixture the funded file now reads "We received all 2 of your documents", with no Bayview group. The data rule (a stip leaves the link when its submission ends) stays lane 1's carry. | `portal.ts`, `page.tsx` |
| Concern 3 (ruled) | Apply taken from the stage alone (a staff link with nothing to sign) hands over to Documents in: You are here sits on Documents in beside the Documents sentence, and You applied reads done. | `portal.ts` (`handOver`) |

**Tests (exact counts)**
- **Failing first** (a7bae4e2, before the fix): 2 unit files failed (portal, portal-page); **6 failed, 66 passed (72)**. The e2e lines were
  committed with them; their failing-first evidence is mutant F5 below.
- **My unit files after:** portal 33/33, portal-page 8/8, link-page 22/22, portal-file 9/9, consent-card 3/3 (**75/75**). Lane 1's
  `vault/link.test.ts` and `offers.test.ts`, which render `LinkPage`, pass too (148/148 over those 7 files). All 37 funding unit files plus
  vault: 42 files, 1,170/1,170.
- **Typecheck** (`.next` cleared): exit 0. **Lint:** exit 0; 0 errors, the 2 known warnings in untracked `.superpowers` mocks.
- **E2e under the lock** (`.next` cleared, `--workers=1`, under EN688 with VALORANT running and the CPU at 100%):
  - Run 1, 20:56Z: the dev server did not start within the config's 120 s (`Timed out waiting 120000ms from config.webServer`); no test
    ran. Rerun at once.
  - Run 2, 21:00Z to 21:14Z, funding-portal, document-link and funding-hq: **17 passed, 1 failed, 1 did not run** (19).
    - document-link: 9/9.
    - funding-hq: 4/4 (run once, as the review asked).
    - funding-portal: 4/6. "The file view at each phase" passed the 240 s test timeout (`page.goto` still loading), so the serial
      "fits at 320 px and at 200% text" did not run.
  - Rerun alone at once (21:14Z to 21:23Z), funding-portal's two file-view tests: **2/2 passed**. That makes it a load flake (below).
  - So every spec is green: funding-portal 6, document-link 9, funding-hq 4.
- **C420:** f1-5a's three screenshots that the run rewrote were restored with `git checkout --`; nothing was committed. The refreshed
  f1-5b screenshots are copied to `design\built\f1-5b\`; `file-funded-*` now shows no Bayview group.
- **Lock:** taken 20:55:43Z with noclobber ("lane2 F1-5b fix 1 2026-11-08T20:55:43Z"), after lane 1's Merge F1-2c lock (held from
  18:38:16Z) was released. Released at 21:28:43Z. I waited without touching lane 1's lock.

**Flakes (EN688)**
- The first run's web server start (run 1 above): its 120 s start limit passed while the machine was at 100% CPU. The rerun started it,
  warming 49 of 120 pages in 206 s.
- funding-portal.spec.ts:252, "the file view at each phase…": 240 s test timeout at 21:13Z under the same load; passed alone at 21:23Z
  (the two file-view tests, 2/2). It walks five phases at two widths with axe and screenshots, so it sits near its 240 s limit when the
  machine is loaded. If the merge gate is also under load, raising its `test.setTimeout` is a one-line change. I did not make it here.

**Mutants (each killed)**

| # | Mutant | Killed by |
|---|---|---|
| F1 | `stillAsked` ignores a funded file | portal.test, 2 failed |
| F2 | the page never tells `stillAsked` the file is funded | portal-page.test, 1 |
| F3 | concern 3 undone: You are here stays on You applied | portal.test, 1 |
| F4 | a chosen offer leaves the other one ready | portal.test, 1 |
| F5 | M1 undone: `Redraw` never asks for the page again | e2e document-link, 1 failed (Expected "We are reviewing your file", Received "We need 1 more document"), under the lock |

**Notes**
- After a refresh, a box the client just agreed to stays in its form (marked "You agreed to this.") and also appears in What you
  signed until the next load. Keeping the boxes asked is what lets the confirm's status and the existing e2e checks stay as they were.
- Carries unchanged from the review: I1 (lane 1 `stopped_at`, then lane 2's "Stopped on" card, before staging or main); the application
  card's View text (lane 1, with F1-4); taking a stip off the link when its submission ends (lane 1).
- **EN698 (re-review N2):** da1f5d6b, test only: the file-view phase test's limit is `test.setTimeout(480_000)` (`funding-portal.spec.ts:253`). Typecheck exit 0 and lint exit 0 (0 errors, the 2 known warnings), with `.next` cleared; no e2e run, no lock taken (the merge gate runs it). Backup fast-forwarded 8ca40dbd..da1f5d6b.
