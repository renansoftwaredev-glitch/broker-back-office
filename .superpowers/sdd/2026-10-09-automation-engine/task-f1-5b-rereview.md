# Task F1-5b re-review 1 (scoped, fix round 1, EN696; same reviewer, 2026-11-08)

Lane 2, `feat/lane2-f1-5b`, 6168a46d..8ca40dbd (2 commits: a7bae4e2 failing first, 8ca40dbd fix; 8 files, +122 -12).
`task-f1-5b-package-fix-1.diff` is byte for byte `git diff 6168a46d..8ca40dbd` without `.superpowers` and `.claude`. Read: EN696 as given
by the coordinator, the report's "Fix round 1 (EN696)" section, the package, every changed file, and Next 16.4.2's `useRouter` and refresh
code (`node_modules/next/dist/client/components/navigation.js:145-172`, `render-tree.js:171-235`, `:803-813`). I ran the five F1-5b unit
files plus lane 1's `tests/unit/vault/link.test.ts` and `tests/unit/funding/offers.test.ts` at 8ca40dbd: 7 files, 148/148 passed.

## Verdict

**Ready to merge.** M1, M2 and concern 3 are fixed as EN696 ruled, with no regression to the first review's checks. I1 stays open as the
lane 1 carry C440, with its release condition. Two new Minor findings, both test-only. N2 (one line) is worth doing before the merge gate
runs, because EN688 gates run under load. N1 can go with F1-4. Neither needs a re-review.

## Findings

### Important

**I1 (still open, carried as C440; not part of this round).** A revoked permission still looks the same as one in force in What you signed.
Unchanged from the first review: lane 1 adds `stopped_at`, then lane 2 shows "Stopped on {date}". Both must land before feat goes to
staging or main.

### Minor

**N1. Only the upload path of the redraw is tested, and its new e2e line waits only 5 s for a server round trip.**
- Where: `src/components/funding/link-page.tsx:486` (`onAgreed`) and `:500` (`onChosen`) call `redraw()`. The only test of the redraw is
  `tests/e2e/document-link.spec.ts:186-187`, after an upload. Those two lines use the default 5 s expect timeout (`playwright.config.ts`
  sets none).
- What is wrong: removing `redraw()` from `onChosen` or `onAgreed` passes every test. No test checks the sentence after a choice made in
  the page (funding-portal's fixture chooses through the route; funding-hq and submissions click "I choose this offer" but never read the
  sentence). Also, the document-link line waits for a `router.refresh()`, which re-runs the page's server reads. Under the 100% CPU load
  that EN688 gates run with, that can take longer than 5 s. The line before it already allows `PAGE_LOAD_MS` for the same reason.
- Failure: a later change drops `redraw()` from `onChosen`. A client who picks Harbor still reads "Two offers are ready for Brightline
  Plumbing LLC" and "Your turn to choose", and no test notices. Separately, a loaded merge gate fails document-link at :186 on timing alone.
- Fix: add `{ timeout: PAGE_LOAD_MS }` to the two new assertions at `document-link.spec.ts:186-187`. Add one UI choice with no reload to
  the offers phase in `funding-portal.spec.ts`, then check that the first h2 reads "Lenders are reviewing your file". Do it in a copy of
  the phase, or after the screenshots, so the offers screenshot keeps its open offers.

**N2. "The file view at each phase" will keep hitting its 240 s limit in loaded merge gates.**
- Where: `tests/e2e/funding-portal.spec.ts:252-253` (`test.setTimeout(240_000)`).
- What is wrong: one test walks five phases, two widths each, with fixture setup, axe and a screenshot for every page. It finished inside
  240 s on a quiet machine, but it ran over the limit at 100% CPU (report, 21:13Z), and EN688 gates run under load. Since the describe
  block is serial, the timeout also skips "fits at 320 px and at 200% text".
- Failure: the next merge gate under game load fails funding-portal on time alone. It needs a rerun, and the 320 px and 200% checks are
  skipped in the failed run.
- Fix: raise it to `test.setTimeout(480_000)`. It cannot hide a hang: every step keeps its own limit (5 s per expect, the page loads),
  so the limit only bounds the total. If the controller prefers, splitting it into one test per phase would also name the phase that
  failed. That is a bigger change and not needed now.

## The questions asked

- **The Redraw component: correct and safe.**
  - No loop: the effect depends on `[changes, router]`. In Next 16.4.2, `useRouter()` returns a memo keyed on the app router (a
    singleton) and the segment's `bfcacheId`. A refresh keeps that id ("Refreshing data preserves the identity of the active segment",
    `render-tree.js:229-230`). So the router object stays the same, `changes` stays the same, and the effect does not run again.
    React's double effect run in dev mode sees `changes` 0, which does nothing.
  - No double submit: the refresh only re-reads the page; it posts nothing.
  - No lost message: it runs only after a success (an upload done, at least one box saved, a choice saved). The refresh keeps the client
    components and their state. So each item's status line and error, the Authorizations result and its failed boxes, and each offer's
    status stay as they were.
  - It sits inside the `file ?` branch, after `closed ?`. So Close my file can never trigger a refresh of a link that has just been
    turned off.
  - Lane 1's `vault/link.test.ts` renders the page without a file, so it never calls the router (148/148 above).
- **"Once one offer is chosen, no other reads as ready."** Right per §13.3: "Offers, an offer published, none chosen" gives "Two offers
  are ready". With one chosen, the row "Offers, otherwise" applies: "Lenders are reviewing your file". A declined offer does not count as
  chosen, so after "Not for me" on one of two, the other still reads "One offer is ready". That is right too. §13.2 is unchanged: the
  cards stay, and the lead line goes once nothing is open. Unit test plus mutant F4.
- **The side effect: a just-agreed box shows both in its form ("You agreed to this.") and in What you signed until the next load.** Not
  confusing enough to fix, and no carry is needed. Both places say the same true thing. Keeping the box in the form keeps the confirm's
  status line, which a screen reader has just announced, and focus where the client acted. Removing it would take both away. It clears
  on the next load. At most, note it for F1-4's design pass.
- **The timeout: yes, raise it now.** See N2.
- **M2.** `stillAsked` drops every item a lender asked for on a won file, and `page.tsx` passes the result to both `LinkPage` (so the
  closing count) and `neededGroups`. Trifecta's items stay. An open file, Closing included, is unchanged. Unit tests (`portal.test.ts`,
  `portal-page.test.ts`) and the e2e funded phase cover it ("We received all 2 of your documents", no lender group). Mutants F1 and F2
  are killed. `nothingAsked` still counts the link's full list, so a funded file never turns into "Nothing to do here".
- **Concern 3.** `handOver` applies only when no record proves anything (`status === "stage"`) and the stage gives Apply. You applied then
  reads done and You are here sits on Documents in, matching the Documents sentence. A signed application, any later record and a lost file
  are unchanged. Unit tests cover New Application and Pre-qualified; mutant F3 is killed.
- **Test quality.**
  - The failing-first counts (6 failed of 72) fit the new assertions.
  - The page test checks both the funded and the open case.
  - Mutant F5 (no redraw) was killed by the e2e line under the lock.
  - The `next/navigation` mock in `link-page.test.ts` only stubs the router so the file view can render. It hides nothing, since a static
    render never runs effects. The gaps are in N1.

## No regressions

- No new words, data or reads. §13.5 and §20 hold: lender names still come only through `link_lender_name`, and no money or commission
  figure was added.
- C431 is unchanged: `common`'s `canClose` and `preferences`; only `documents` is overridden, and only in the file view.
- C434 is unchanged: no date on Documents in.
- C436 is unchanged.
- All 8 files are lane 2's: the page, `link-page.tsx`, `portal.ts`, e2e and unit tests. No lane 1 file changed.

## Not checked

- No e2e, typecheck or lint run (not allowed here). I relied on the report: funding-portal 6, document-link 9 and funding-hq 4 green, after
  one load flake.
- The new f1-5b screenshots were not looked at again.
