# Task F1-7b review (fresh reviewer, 2026-11-08)

Lane 2, `feat/lane2-f1-7b`, base a27fa5dd, head 673c5944 (3 commits, 8 files, +319 -93). Read: the F1-7b brief, the report and the
package; F1-7's review (M6); EN672, C422, C426, EN688 in progress.md; spec §7, §17.7, §20, §23 (lane table); every changed file in full
at head; lane 1 read only: `src/lib/data/funding-consents.ts`, `src/lib/funding/authorizations.ts` (`givenGrants`, `inForce`,
`isFundingPack`); also `contact-dnd.tsx`, `contact-forms.tsx` (`ConsentForm`), `collapsible.tsx`, `text-field.tsx` (`FormError`) and all
14 `<Modal>` call sites. Looked at `funding-contact-compare-1440.png` and `funding-contact-after-390.png`.

## Verdict

**Ready to merge.** No Critical or Important finding. Two Minors, both small and both safe to carry. The fold is clean: on a funding
contact everything shows once, on the card. Every action the old sections had is still reachable. Credit-repair and the other packs
render the same DOM as before, and the `Modal` change does nothing unless `busy` is passed.

## Findings

### Critical

None.

### Important

None.

### Minor

**M1. In Chrome, a second Escape still closes the opt-out confirm while its action runs (implementer's concern 2). The card's opt-out
buttons stay live while that action runs.**
- Where: `src/components/calendars/shared.tsx:62-64` (`onCancel` prevents only the `cancel` event);
  `src/components/funding/consent-opt-outs.tsx:43` (`fail` picks the dialog when `dialog.current?.open`), `:85` (the opt-out buttons
  have no `disabled={busy}`), `:64` (`dialog.current?.close()` on success).
- What is wrong: Chrome fires a cancelable `cancel` event only once per user activation. A second Escape with no click in between closes
  the dialog without one. So bar (d)'s "Escape cannot close the confirm while its action runs" holds for the first Escape only. The
  card fallback (`opt-out-refused`) covers the case where the dialog stays closed. The gap is that the four opt-out buttons on the card
  stay clickable while `busy`, so a user can open a second confirm before the first action answers.
- Failure: staff press Stop emails about other funding, then press Escape twice while it runs, so the dialog closes. They then press
  Stop texts, and the "Stop texts to Lee Park?" dialog opens with its buttons disabled. The emails action now refuses. Because a dialog
  is open, `fail` puts the emails refusal inside the texts dialog, and it reads as if texts failed. If the emails action succeeds
  instead, line 64 closes the texts dialog the user just opened, and the status line says the emails stopped.
- Fix (one of these, a few lines in lane 2 files):
  - (a) Add `disabled={busy}` to the card's opt-out buttons (line 85).
  - (b) Better: in `Modal`, reopen the dialog when it closes while busy, for example `onClose={() => { if (busy) dialog.current?.showModal(); else onClose?.(); }}`.
    Bar (d) then fully holds, and the card fallback stays as a safety net. Add one e2e step that presses Escape twice while the
    action runs.

  Not a blocker. It needs a double Escape during a running action and then a second opt-out. Nothing wrong is written to the
  database; only the message is shown in the wrong dialog.

**M2. On a revoked permission, Revoke's wrapper still renders an empty status line and adds a gap.**
- Where: `src/components/funding/consent-card.tsx:103-105`; `link-panel.tsx:704-707`.
- What is wrong: for a grant that is no longer in force, `RevokeGrant` renders only an empty `<p role="status">`. The wrapper `div`
  still takes the row's `gap-2`, so each revoked permission ends with an 8 px empty band and an empty live region. The deal page's
  `GrantItem` had the same empty status line before, so this is a small layout point, not a regression for screen readers.
- Failure: a contact with several revoked permissions shows slightly uneven spacing under each revoked row. Nothing breaks.
- Fix: render the wrapper only when `grant.inForce`. A revocation recorded on the card makes the row "Revoked" after the refresh. The
  status line goes with the wrapper, and the "Revoked" chip says what happened.

## The implementer's concerns, weighed

1. The idle lock: a process lesson, already handled under EN688. Nothing in the code.
2. The second Escape in Chrome: real, see M1. The card fallback means a refusal always shows, which is the part of C426 that matters.
   The wrong-dialog case in M1 is the only gap left.
3. "Keep" is named Cancel: right. That is F1-7's word, and it is disabled while busy.
4. `Modal`'s `busy`: checked. There are 14 call sites. 13 pass no `busy`, so `onCancel` does nothing and Close gets `disabled={false}`,
   which matches the old behaviour. `Modal` spreads no props, so no caller had its own `onCancel` to lose. Safe.
5. 44 px only inside the card: `max-md:[&_button]:h-11` reaches only real `<button>`s. Do not disturb's switches are native checkboxes
   (`contact-dnd.tsx:108-116`), so they are not stretched. The summaries are `<summary>` elements at 28 px, which is at least 24 px.
   Other packs and the deal page keep their sizes.
6. Card length: agreed as a later design pass. The page is 585 px shorter than before.
7. Revoke has no confirm of its own: right for bar (b). The action moved as it was.

## Checked and fine

- **(a) Shown once.** `page.tsx:305-344` draws either the card or Contact rules, never both. The "Consent in force" list is not drawn
  for a funding contact. The card's six channel rows show the same facts plus the evidence: `consents.purpose` allows only
  marketing/transactional and `channel` only sms/email/voice (core_schema.sql:233-234), so the six rows cover every consent there
  can be. `vaultRead` (`page.tsx:79-81`) skips the authorizations read for `FUNDING_PACK`, so Authorizations given is not drawn.
  `loadFundingConsents` reads the same contact's rows (any deal), keeps `status = granted`, and uses the same `inForce` as
  `givenGrants`. The grants, their order and the in-force rule match the old list. No `#rules` or `#authorizations` link exists
  anywhere in src or tests.
- **(b) Every action reachable.** From the diff:
  - Before: the Consent list, Consent history, Record consent (`ConsentForm`) and Do not disturb (`ContactDnd` with its confirm and
    notes) in Contact rules; Revoke per grant in force in Authorizations given; no links in either section.
  - After: history, Record consent and Do not disturb move as one `contactRules` fragment, word for word, onto the card's `rules` slot.
    `RevokeGrant` is lifted out of `GrantItem` with the same form, ids, words and FR25 guard, and placed on each card permission row.
  - Nothing was dropped. IDs stay unique on the page (`dnd-heading`, `revoke_note_<id>` and `grant-<id>-error` each appear once,
    because the old sections are gone for funding).
- **(c) Other packs.** Credit-repair still reads its grants (`isFundingPack` true, pack ≠ funding) and draws Contact rules plus
  Authorizations given. Every other pack draws the same Contact rules DOM: the fragment holds exactly the JSX it replaced. The deal
  page's `GrantItem` produces the same markup (li > div + RevokeGrant's fragment). `design.spec.ts`, which asserts Contact rules, uses
  an HVAC client (`fillNewClient` default), so it is unaffected. No other e2e asserts the old sections on a funding contact.
- **(d) C426.** First Escape: prevented while busy. Close, Cancel and the action button are disabled. A refusal goes to the dialog if it
  is open, otherwise to an `role="alert"` on the card (`FormError`). `ask` clears both. Rest in M1.
- **(e)** No new words. Every moved string is the same, and the card's refusal is the action's own message. No AI, vendor or state
  words. Heading order on the card: h3 Messages and calls, h3 Do not disturb, h3 Permissions given, h3 Record an opt-out. The 390 px
  screenshot shows no sideways overflow; the moved forms wrap. axe and 44 px checks are in the e2e as reported.
- **Security.** No new read; one read fewer (the funding contact's authorizations list). `RevokeGrant` gets only `id`, `label` and
  `inForce`. The fee line still goes through `scopeWords` with the money power (unchanged, server side). Nothing new in URLs or logs.
  `revokeAuthorization` and `recordConsent` are the same server actions as before.
- **Next.js / React.** `ConsentCard` is a server component that renders the client `RevokeGrant` (link-panel.tsx is `"use client"`) and
  a server-built `rules` node. Both are valid. `GrantItem` no longer has hooks; `RevokeGrant` has them unconditionally.
- **Tests.**
  - I ran `consent-card.test.ts` and `consent-words.test.ts` in lane 2 at 673c5944: 16/16 passed.
  - The unit tests check what the change adds: Revoke only on in-force grants, and the rules slot between the channels and the
    permissions. The report's failing-first counts and 11 mutants line up with the assertions.
  - The e2e uses each moved action on its own contact (Lee) and checks the database: Record consent, the Email switch, and Revoke with
    its note.
  - The 673c5944 fix is right and does not weaken the test. `getByLabel("Channel")` also matched the card's "Consent by channel" list
    (its aria-label) and the "All channels" switch. `exact: true` picks only the form's select, and the test still checks the result on
    the channel row ("Agreed", "HowPhone call").
  - `refuseNextOptOut` waits until the server has answered (`came`) before it presses Escape, so the busy window is real.
  - document-link's switch from "No longer in force" to the "Revoked" chip matches the card's words. The deal page's assertions there
    are unchanged.
- **Lanes.** Every changed file is in lane 2's column (`src/components/funding/**`, the contact page, e2e, own unit test), except
  `shared.tsx`. That file is in neither column and is covered by the controller note (EN543). No lane 1 file, migration or types file
  changed.

## Not checked

- No e2e, typecheck, lint or whole unit run (not allowed here). I relied on the report's counts under EN688.
- No browser run. The Chrome double-Escape behaviour in M1 comes from the platform's close-watcher rule and the implementer's own
  observation, not from a run of mine.
- I did not run the unit tests on the old source to see them fail first. I relied on the report.
- I looked at 2 of the 9 screenshots. 200% text was not checked by me.
