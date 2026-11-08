# Task F1-7 report: consent and footer screens (lane 2)

Status: DONE, gate green (2026-11-08 02:54Z; see "Gate"). Backup pushed: `origin/feat/lane2-f1-7` = `f0f7fe33` (new branch, no force).

- Worktree: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch `feat/lane2-f1-7`, base `5a142e6d` (origin feat after Merge F1-6a).
- Upstream unset (the branch was cut from `refs/remotes/origin/feat/automation-engine`); backup push target `origin/feat/lane2-f1-7` only.

## Commits

| Commit | Subject |
|---|---|
| `91231c09` | feat(funding): F1-7 consent and footer screens: the consent card, Broker profile's footer line, the partner pages' footer |
| `f0f7fe33` | test(funding): F1-7 e2e: the consent card, Broker profile's footer line and the partner pages' footer |

11 files, +784 −5. No lane 1 file, no migration, no `database.types.ts` change (no gen:types change).

## The bar, item by item

- **(a) the card.** `src/components/funding/consent-card.tsx` (server component) on the contact page
  `src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx` (section `consent`, "Consent and permissions", after Contact rules).
  Rows from `consentLines` (`src/components/funding/consent-words.ts`): all six channel/purpose rows (emails, texts, calls × about
  their file / other funding; a marketing text is "Marketing texts", since funding is never offered by text), each with a chip in words
  (Agreed, Stopped, Not recorded), and Since, How (source) and Evidence when recorded. Then every authorization from
  `loadFundingConsents`: kind label + In force/Revoked chip, Scope in words (`scopeWords`, §7.4), Text "Version n", Given on, Revoked on,
  and "The text as shown, version n" (a disclosure with the title and body exactly as stored). The texts are read in the page with the
  member's own session (`authorization_texts` by the grants' `textId`), so no lane 1 change was needed.
- **(b) the four opt-outs.** `src/components/funding/consent-opt-outs.tsx` calls F1-1's `stopFundingEmails`, `stopTexts`, `stopCalls`,
  `stopSharing` after a modal confirm (`Modal` from `src/components/calendars/shared`, a native `<dialog>` opened with `showModal`) whose
  title and body say what stops (`optOutWords`). Cancel and Escape close it and focus returns to its button; a refusal shows the action's
  message in the dialog (`FormError`); on success the dialog closes, the status line says what was recorded and takes focus, and
  `router.refresh()` reads the card again so the new state shows at once. An opt-out already in force shows its words instead of a button
  (`optOutsDone`). Who sees the buttons: the actions check only the session (`begin`), RLS access to the client and MFA (aal2), exactly
  what reaching the contact page needs, so every member who sees the card may use them; nothing is widened.
- **(c) other packs.** The page reads the ledger only when `client.pack_key === FUNDING_PACK`; otherwise `consentPart` is null and no
  section renders. e2e: a credit-repair contact has no "Consent and permissions" region.
- **(d) Broker profile.** `src/components/funding/broker-profile-form.tsx`: a "Footer line" box under the Address field (Phone is in the
  grid above) showing `footerPreview` (`src/components/funding/footer-preview.ts`), which is F1-1's `fundingFooter` over the typed fields
  with the phone normalized as the save stores it and the first location's phone as fallback (read in
  `src/app/(app)/clients/[clientId]/funding/profile/page.tsx`), so the preview equals what the emails send once saved. It updates on
  every keystroke (form `onInput`). **Copy the ad footer** copies it (clipboard failure says so in words). With no address the box shows
  I7's warning (ruling EN660): "Add the business address: until then, funding marketing emails will not go, and other funding emails go
  without this line." The older §17.5 sentence is not used (unit test asserts it).
- **(e) partner pages.** New `src/app/(public)/partners/[code]/layout.tsx`: every partner page ends with the program business's footer
  line (`loadFundingFooter`, the emails' own) and its privacy policy link (http(s) only), each only when the broker profile has it; no
  address and no privacy URL: no footer at all, the page unchanged. Partners have no CRM user, so the read uses the service role scoped to
  the program's client (`scopedDb`), already allowed for `src/app/(public)/partners/**` by `tests/unit/admin-client-guard.test.ts`.
- **(f) accessibility.** e2e: axe at 1440 and 390 on the card, the confirm dialog, Broker profile (with and without an address) and the
  partner footer; no sideways scroll at 390; opt-out and Copy buttons at least 44 px tall at 390; 200% text reflows inside the card and
  the footer box (`fitsAt200`); every chip has words; Escape returns focus to the button.
- **(g) words.** Every opt-out string and the warning pass `claimProblems` (unit); no AI/tool/vendor names, no promised results, no state
  rules or state warnings anywhere.

## Scope items

1. Card: `consent-card.tsx`, `consent-opt-outs.tsx`, `consent-words.ts`; contact page (funding only).
2. Broker profile: `broker-profile-form.tsx`, `footer-preview.ts`, `FUND/profile/page.tsx`.
3. Partner footer: `src/app/(public)/partners/[code]/layout.tsx` (one layout, pages untouched).
4. e2e: `tests/e2e/funding-consent.spec.ts` (3 tests).
5. Screenshots: see below.

## Tests

- Unit (own files): `tests/unit/funding/consent-words.test.ts` (10) and `tests/unit/funding/footer-preview.test.ts` (4): 14 passed
  (rerun 21:15Z).
- Failing first: recorded at the commit as 14 of 14 failing; reproduced 21:16Z by moving the two modules away: both files fail to load
  (2 failed files, 0 of 14 tests can run).
- Mutants (rerun 21:15Z, all six killed):
  - M1 rows: only recorded rows show -> KILLED (1 failed)
  - M2 scope: no class-grant sentence -> KILLED (2 failed)
  - M3 emails done on any stopped email -> KILLED (1 failed)
  - M4 texts/calls done without Do not disturb -> KILLED (2 failed)
  - M5 sharing done ignores in force -> KILLED (1 failed)
  - M6 warning also without a phone -> KILLED (1 failed)
- e2e own spec: `funding-consent.spec.ts` 3 passed (5.1 m), twice.

## Gate

- First gate run under the lock (taken 20:19:15Z): 18 specs (own spec + funding and contact specs), 123 tests, 1 worker:
  **103 passed, 6 failed, 14 did not run (26.5 m)**. The failures: business-credit :95, client-messages :51 (`page.reload` aborted),
  clients-contacts :36, contact-dnd :66, document-link :149, partners :428. All are timing failures (a status left empty, "Uploading…"
  not finished, a note not shown, the dev server logging `aborted`/ECONNRESET), and none is on a funding-pack contact page or the new
  footer. At 21:08Z the machine was running VALORANT and Roblox Player with CPU at 71–91%, so the run was under load. Lock released
  21:09:12Z; a background loop waits for a free lock and a quiet machine (no game, CPU < 50% for a minute) to rerun.
- 23:12Z (machine quiet, CPU 34%, no game): `.next` cleared, `npm run typecheck` exit 0; `npm run lint` exit 0 (0 errors; 2 warnings,
  both in untracked `.superpowers/.../design/mock-src/*.mjs`, not in this change). Own unit files rerun: 10 + 4 passed.
- `git merge-tree` of this branch onto lane 1's Merge F1-2a head `b33831e0`: clean (no shared file; `describeScope` unchanged there).
- A second attempt (about 02:35Z) stopped early with no result and is not counted.
- **Gate 3 under the lock** (taken 02:39:00Z after lane 1 released it, machine quiet: no game, CPU < 50% for a minute; head
  `f0f7fe33`): whole unit suite **407 files, 9707 tests, all passed** (38.9 s); `.next` cleared; the same 18 specs, 1 worker:
  **123 passed, 0 failed, 0 flaky, 0 did not run (14.5 m)**. Lock released 02:54:13Z. The six gate-1 failures did not recur, so they
  were load timing.
- Seen in the dev-server log, not from this change: a React key warning in `LenderMatchPanel` from `FundingDealView` (F1-6a's deal page).

## Screenshots

Written by the e2e into lane 2's `.superpowers/sdd/2026-10-09-automation-engine/design/built/f1-7/` and copied to
`LEDGER\design\built\f1-7\`: `card-1440.png`, `card-390.png`, `broker-profile-no-address-1440.png`, `broker-profile-1440.png`,
`broker-profile-390.png`, `partner-footer-1440.png`, `partner-footer-390.png`.

## Concerns and decisions for review

1. Class-grant scope reads "Business lenders <the funding client's name> chooses with you"; the spec's "Trifecta" is the funding
   client's own name in its example ("Trifecta Funding LLC"), so the card uses the client's name.
2. A refusal in the confirm shows the action's message (code path in `consent-opt-outs.tsx`), but no test forces a refusal (no page
   path makes F1-1's actions refuse for a member who can see the card).
3. The partner layout reads with the service role (no partner has a CRM user), scoped to one client, only public business facts.
4. Full-page screenshots show the sticky sidebar part-way down the page (a capture artifact, not the layout).
