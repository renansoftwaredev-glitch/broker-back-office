# Task F1-7b report: one place for consents on a funding contact (lane 2; C422, C426)

Status: DONE, no open red (2026-11-08 15:12Z). Run under EN688 (VALORANT open, CPU 79% at the start): the failures seen were load flakes
that passed alone, plus one test bug of mine, fixed and green (see Tests).

- Worktree `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch `feat/lane2-f1-7b` cut from `refs/remotes/origin/feat/automation-engine`
  a27fa5dd (upstream unset). Backup `origin/feat/lane2-f1-7b` = 673c5944 (new branch, no force).
- Package: `LEDGER\task-f1-7b-package.diff` (`git diff a27fa5dd..673c5944`, `.superpowers` and `.claude` excluded): 8 files, +319 −93.
- `git merge-tree` onto today's origin feat 44c745f7 (Merge F1-2e): clean; no file in common since a27fa5dd.

## Commits

| Commit | Subject |
|---|---|
| `b393fc6d` | test(funding): F1-7b failing first: a funding contact's consents and permissions on the card alone, every action the older sections held on it, and the opt-out confirm held while it runs |
| `cfc6b967` | feat(funding): F1-7b one place for consents on a funding contact: the card holds every consent, permission and action; the opt-out confirm stays open while it runs (C422, C426) |
| `673c5944` | test(funding): F1-7b the Record consent form's Channel and Purpose found by their exact labels on the card |

No lane 1 file, no migration, no `database.types.ts`. Files: the contact page, `src/components/funding/consent-card.tsx`,
`consent-opt-outs.tsx`, `link-panel.tsx` (lane 2, `src/components/funding/**`), `src/components/calendars/shared.tsx` (`Modal`, in neither
lane's column; one optional prop, see Concerns), `tests/e2e/funding-consent.spec.ts`, `tests/e2e/document-link.spec.ts`,
`tests/unit/funding/consent-card.test.ts` (new).

## Every action and row, before and after (bar b: none dropped)

A funding contact's page before (a27fa5dd) showed consents and permissions in three places. Where each piece is now:

| Was in | Piece | Kind | Now (funding contact) |
|---|---|---|---|
| Contact rules | "Consent" list ("Consent in force"): each consent in force with channel, purpose, source, date, Granted/Revoked; or "No consent has been recorded" | rows | **Not drawn**: the card's "Messages and calls" shows the same facts for all six channel/purpose pairs (state, since, how, plus the evidence) |
| Contact rules | "Consent history (N entries)" disclosure (every consent row; only when a newer row replaced one) | rows | **Moved** onto the card, right after the six channels, unchanged |
| Contact rules | **Record consent** (disclosure: channel, purpose, granted/revoked, source, evidence; `recordConsent`) | action | **Moved** onto the card after the channels, unchanged |
| Contact rules | **Do not disturb**: All channels, Texts, Email, Calls switches (`setDnd`), the "Yes, turn it off" / Cancel question for an opted-out switch, the notes (who set it, the STOP note, the email unsubscribe note) | action + rows | **Moved** onto the card as its own "Do not disturb" part (same region name), unchanged |
| Consent and permissions (F1-7) | six channel rows; each permission (kind, In force/Revoked, scope, text version, given on, revoked on) | rows | unchanged |
| Consent and permissions (F1-7) | "The text as shown, version n" disclosure per permission | action | unchanged |
| Consent and permissions (F1-7) | Stop emails about other funding, Stop texts, Stop calls, Stop sharing with lenders (each with its confirm) | action | unchanged; the confirm now stays open while the action runs (C426) |
| Authorizations given | each grant: kind, "Given <date> · In force / No longer in force"; or "None yet." | rows | **Not drawn** (not even read): the card lists the same grants (same `status = granted` rows, same in-force rule, FR25) with more detail |
| Authorizations given | **Revoke** per grant in force (optional note, "Record the revocation", `revokeAuthorization`; none on a grant no longer in force) | action | **Moved** onto each permission row of the card, same form and words (`RevokeGrant`, taken out of `GrantItem`) |
| either section | links | — | none existed (neither section offered a link) |

Order on the card now: Messages and calls (6 rows) → Consent history, Record consent → Do not disturb → Permissions given (each with The
text as shown and Revoke) → Record an opt-out.

Unchanged: a **credit-repair** contact keeps Contact rules and Authorizations given exactly as before (`isFundingPack` still reads its grants);
every other pack keeps Contact rules exactly as before (the same JSX, moved into one `contactRules` fragment; same DOM). The deal page's
"Authorizations given" is unchanged (`GrantItem` renders `RevokeGrant`, same markup).

## The bar

- **(a) once, on the card.** `page.tsx`: `consentPart ? <Section consent> : <Section rules>`; for a funding contact the authorizations read is
  `null`, so "Authorizations given" is not drawn. e2e: no Contact rules, Authorizations given or Consent in force region/list on a funding
  contact; Record consent and Do not disturb exist once, inside the card.
- **(b) every action reachable.** Table above. e2e uses each moved action from the card on a second contact (Lee Park): Record consent (the
  channel row turns Agreed, How "Phone call"), the Email switch ("Do not disturb is on for email.", DB row), Revoke (chip Revoked, "Revocation
  recorded.", Revoke gone, DB rows granted + revoked with the note); the consent history shows on the card after Stop texts ("Consent history
  (4 entries)"); document-link's revoke on the contact page now runs from the card.
- **(c) other packs unchanged.** e2e: the credit-repair contact has Contact rules with Record consent and Do not disturb, and Authorizations
  given; no card. `clients-contacts.spec.ts` (HVAC) and `contact-dnd.spec.ts` (no pack) unchanged and green. Before/after screenshots of a
  credit-repair and an HVAC contact.
- **(d) C426.** `Modal` gets `busy`: while set, its `cancel` event (Escape) is prevented and its Close button is disabled; Cancel and the action
  button were already disabled while busy. `ConsentOptOuts` passes `busy`. A refusal goes to the dialog while it is open, else to an alert on
  the card (`opt-out-refused`, under the status line). e2e: while Stop emails runs, Escape leaves the dialog open, Close, Cancel and the action
  button are disabled, and the refusal then shows in the dialog; with the dialog closed while Stop texts runs (closed directly, standing for any
  way a browser may close it), the refusal shows on the card and the card then shows what the database holds ("Texts are stopped.").
- **(e) accessibility.** axe clean at 1440 (card, after Revoke, the held confirm, the card refusal) and 390 (the card with Record consent and
  Revoke open, the confirm); no sideways scroll at 390; the moved buttons (Record consent, Record the revocation, and Do not disturb's
  question) are 44 px tall on phones inside the card only (`max-md:[&_button]:h-11` on the card's wrappers, the pattern
  `workflow-builder.tsx` uses), so other packs and the deal page are untouched; disclosures are 28 px; 200% text still reflows inside the card
  (`fitsAt200`). No new words: every string moved as it was, and the card's refusal is the action's own message; no state rules or
  warnings.

## Tests

**Lock.** Taken 12:32:15Z, released 15:11:56Z by me. It sat idle 12:32–13:52Z (see Concerns 1); the work ran 13:52–15:12Z under EN688
(no wait for a quiet machine; VALORANT running; `--workers=1`). Before it: db reset (410 migrations), `seed:packs` (14 packs).

**Failing first** (on b393fc6d: new tests, old src):
- unit `consent-card.test.ts`: **2 of 2 failed** (no Revoke on the card; the rules slot absent).
- e2e funding-consent "the card shows…": **failed** at `Contact rules` count 0 (Received 1).
- e2e funding-consent "every action Contact rules…": **failed** (the card has no Record consent).
- e2e document-link: **8 passed, 1 failed** (the revoke test: `Authorizations given` count 0, Received 1).
- e2e funding-consent "a contact of a client on another pack": **passed** on the old src, as meant (it guards "unchanged").

**Green (head 673c5944, src = cfc6b967):**
- unit own: `consent-card.test.ts` 2 + `consent-words.test.ts` 14 = **16 of 16**.
- **Whole unit suite** (once, under the lock, VALORANT running): 419 files, 9,795 tests: **9,787 passed, 8 failed**, all timeouts under
  load (six at 5 s, one at 30 s, one timing assert "11,141 to be less than 10,000"), none in a file this task touches. Each file rerun alone
  at once, **all passed** (load flakes):
  - `admin-client-guard.test.ts` (1 failed in the suite) → alone 32/32;
  - `funding/statement-scan.test.ts` (3) → alone 27/27;
  - `outreach/jobs.test.ts` (1) → alone 23/23;
  - `receptionist/knowledge.test.ts` (1) → alone 35/35;
  - `scripts/statement-eval.test.ts` (2) → alone 15/15.
- **Gate e2e** (`.next` cleared; funding-consent, document-link, clients-contacts, contact-dnd, partners, authorizations; 1 worker):
  **22 passed, 2 failed, 5 did not run** (8.9 min). The two:
  - `document-link.spec.ts:253` (expired link, "Email me a new link": status empty, dev server logging `aborted`): **load flake**, alone
    1/1 passed (3.6 min).
  - `funding-consent.spec.ts:282` (my new test): **a test bug**, not load: `getByLabel("Channel")` also matched the card's "Consent by
    channel" list and "All channels" switch (strict mode). Fixed in 673c5944 (exact labels).
  - The 5 not run were the serial tests after those two (document-link's last 4, among them the revoke test I changed; funding-consent's
    Broker profile test). Rerun: **document-link whole 9/9** (2.9 min), **funding-consent whole 4/4** (2.5 min). clients-contacts,
    contact-dnd, partners and authorizations all passed in the gate run (16 tests).
  - The first rerun attempt (14:55Z) never started: for all three runs the dev server failed to load `next/font/google` for
    `src/app/layout.tsx` ("queries have exactly one entry"). Google Fonts answered normally a minute later and the retry (15:02Z) started
    fine. Environment, not this change.
- typecheck (`.next` cleared) exit 0; lint exit 0, 0 errors, the same 2 warnings as F1-7 (untracked `.superpowers/.../mock-src/98-batch1.mjs`,
  `partners.mjs`). Impeccable's detector on the changed UI files: no findings.
- C420: the e2e rewrote the tracked `design/built/f1-7/card-1440.png` and `card-390.png` (twice); restored with `git checkout --` each time.
  Nothing tracked was changed before the runs; 0 tracked changes left.

**Mutants: 11, all killed, each by its intended assertion** (logs read):
- unit (consent-card.test.ts):
  - U1 Revoke on every grant (`inForce={true}`) → KILLED (1 failed)
  - U2 the rules slot dropped → KILLED (1 failed)
  - U3 the rules after the permissions → KILLED (1 failed)
- e2e (funding-consent, one test each, `--workers=1`):
  - (a) Contact rules drawn on a funding contact too → KILLED at `Contact rules` count 0
  - (a) a funding contact's authorizations read again (Authorizations given back) → KILLED at `Authorizations given` count 0
  - (b) the card's rules slot `null` → KILLED (no Record consent on the card)
  - (c) credit repair's authorizations not read (`isFundingPack`) → KILLED at credit repair's `Authorizations given` visible
  - (c) Contact rules without its rules (other packs lose Record consent, Do not disturb) → KILLED at Contact rules' Record consent count 1
  - (d) Escape not prevented while busy → KILLED (the dialog closed after Escape)
  - (d) Close not disabled while busy → KILLED (`Close` enabled)
  - (d) no card fallback (refusal always to the dialog) → KILLED (no alert on the card)

## Screenshots

`LEDGER\design\built\f1-7b\`:
- `funding-contact-before-1440.png`, `funding-contact-after-1440.png` (page 6,029 → 5,444 px tall), `funding-contact-before-390.png`,
  `funding-contact-after-390.png`;
- `funding-contact-compare-1440.png`: the left column before | after, side by side;
- `credit-repair-contact-before-1440.png` / `-after-1440.png`, `hvac-contact-before-1440.png` / `-after-1440.png` (unchanged).
Taken by a temporary spec (`tests/e2e/zz-f1-7b-shots.spec.ts`, never committed, deleted) with funding-consent's data, before on b393fc6d (old
src) and after on the branch. The sticky "Send a message" bar half-way down the 390 shots is the phone header pinned during a full-page capture.

## Concerns

1. **I held the lock idle for 80 minutes (12:32–13:52Z).** I stopped my first wait loop with TaskStop, but only its pipe died; its
   `take-lock.sh` lived on, took the lock at 12:32:15Z when lane 1's gate released it, and exited. My second loop then saw the lock held (by
   that line, mine) and kept waiting. Another agent's loop (`scratchpad\f1-2c\take-lock.sh`, not mine, left alone) was waiting behind it. Found
   and fixed when EN688 came: only my stray processes killed, the holder line rewritten, the work run at once. Lesson: after stopping a wait
   loop, check that its processes are gone.
2. **Chrome can still close a modal dialog on a second Escape.** The `cancel` event can be cancelled only once per user activation, so
   Escape twice with no click between closes the confirm even while busy. That is why the refusal also has the card fallback (bar d's "in
   the dialog or on the card"); the test closes the dialog directly to stand for any such path.
3. "Keep" in the brief: the opt-out confirm's button is named **Cancel** (F1-7's word), and it is disabled while the action runs; I kept the word.
4. `Modal` (`src/components/calendars/shared.tsx`, in neither lane's column) gains an optional `busy` prop, default false: its 13 other uses
   (calendars, receptionist knowledge) render exactly as before.
5. The 44 px phone sizing of the moved buttons is set by the card's wrappers (`max-md:[&_button]:h-11`), not in `ConsentForm`, `ContactDnd`
   or `RevokeGrant`, so other packs' Contact rules and the deal page keep their 36 px buttons. Do not disturb's switches stay 20 px with
   ≥24 px spacing (WCAG 2.5.8's spacing exception), as on every contact page.
6. The card is long on a contact with many permissions (each with The text as shown and Revoke). It replaces three sections and the page
   is 585 px shorter at 1440, but a later design pass could fold each permission's details.
7. Revoke on the card has no confirm of its own (the disclosure plus "Record the revocation" is the step, as in Authorizations given); unchanged
   on purpose (bar b: actions move as they are).
