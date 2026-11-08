# Task F1-5 report: STOPPED before code (data gap, per the brief's out-of-scope rule)

**State.** Lane 2 (`C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`): branch `feat/lane2-f1-5` made from origin feat a4554263
(Merge F1-7), upstream unset; `npm ci` done (689 packages). No db reset, no commits, no push, no lock taken, no files moved (nothing
untracked blocked the switch; the untracked `.superpowers/.../design/built/*` folders stay in place).

**Why stopped.** The brief: "if the page needs data `portalView` does not give, stop and hand back". Bar (a) needs data that neither
`portalView` nor `linkView` (`src/lib/vault/link.ts`, lane 1) returns. Today they give: link source; application asked/signed and the
step 2-3 answers; details asked/done/on-file kinds; the footer line; documents (title, status, replace reason); authorizations (title,
body, scope, done); published offers with figures, choice, expired, hasDisclosure.

**Missing, by bar item:**

| Need (spec) | What is missing |
|---|---|
| The sentence and route from `clientPhase` (§13.3, §17.0) | the deal's stage (pipeline key, stage key and kind, the pipeline's stage order for `fileStagePhase`'s fallback); deal status (won = Marked funded; lost); an accepted or funded submission; submissions sent (count, for "With 3 lenders" / "Your file is with 3 lenders") |
| Stop lines and titles (§13.2 item 3, §13.3) | dates: application signed, all items accepted ("All 7, Nov 2"), first submission sent ("Sent Nov 3"), `custom.funded_on` ("Funded on Nov 20"); the accepted submission's lender ("Closing with Harbor Capital") |
| Header and specialist card (§13.2 items 1-2, §17.6 R7) | the deal owner's name; broker profile phone and email; the client's business hours when set (`client_business_hours`); the business logo as `/b/` shows it (`logoUrl`) |
| Lost title (§13.3) | the phone for "Questions? Call us at (phone)." (broker phone) |
| Still needed (§13.2, §14.3) | per item: who asked (Trifecta or the lender's name, only once the client authorized that lender, §13.5), due date, item key (for the catalogue helper line) |
| What you signed (§13.2) | each authorization's agreed date; the application's signed date and its text version (signing is F1-2d, not merged) |
| Footer (§13.2 item 5) | the privacy policy link (`broker_profiles.privacy_policy_url`) |
| Email and text preferences (§7, §13.2; found while building F1-5a) | the link contact's consent in force for the two choices the page saves, email marketing and sms transactional (status and since), so the page can show what is on record; F1-5a asks yes or no for each with nothing chosen, since it cannot read them |

**Ruling EN677 (controller, after this report):** F1-5 splits. F1-5a (the items buildable now) is built on `feat/lane2-f1-5`, report
`task-f1-5a-report.md`. F1-5b (bar (a), the file view) waits for lane 1's F1-2e "portal reads", whose input is the table above.

**Buildable now with today's data:** (b) unfinished application keeps today's page; (c) the empty link (no requests and no offers);
(d) C416 drop of the disclosure-first step and `LINK_COPY.choiceFirst`, with `submissions.spec.ts:390-460`; (e) preferences save as
built; (g) C423 `signing-events.tsx` `portal` words; (h) the dead-link page; (f) and (j) for those pieces; the closing line's document
count. A possible split: F1-5a now (b, c, d, e, g, h), F1-5b after a lane 1 read task extends `portalView`.

**Tests, mutants, screenshots:** none (no code written).
