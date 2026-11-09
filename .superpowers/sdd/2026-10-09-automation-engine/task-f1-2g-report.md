# Task F1-2g report: what is missing counts the vault (lane 1), and C464

Implementer: fresh, lane 1, `C:\Users\Renan\Desktop\AI CRM Platform Automations`, local `feat/automation-engine` from `a1de8d92` (the
controller's ledger commits `4b799640`, `52b575de` and `2a402667` landed on the branch while I worked; none of mine touches `.superpowers/`).
Backup: `origin/feat/lane1-f1-2g` (new branch, fast-forward pushes only). Rulings EN730 (C463, F1-6b concern 1, M9) and EN731 (C464, N2,
N1). Read: the brief, F1-2d's "Extras at dispatch", spec 1.7 §13.4, §14, §16.1, §17.1, `task-f1-6b-review.md` (I1, concern 1, M9),
`task-f1-6b-rereview.md` (N1, N2), `task-f1-2b-report.md`'s stip and cover rules, `missing.ts` and its callers (lane 2's deal view at
`d35442f8`, read only), `link.ts` (linkView, portalView), `connectors/client-messages.ts` (approvedState), `funding-consents.ts`, the
vault, link, stip and statement migrations.

## Commits

| Commit | Subject |
|---|---|
| `38b6ea8b` | test(funding): F1-2g C463 failing first: what the deal's vault holds counts for its item |
| `b6f1307d` | feat(funding): F1-2g C463 what the deal's vault holds counts for its item |
| `e1306f47` | test(funding): F1-2g C464 failing first: a lender's conditions asked in one press |
| `0b6962bf` | feat(funding): F1-2g C464 a lender's conditions asked in one press, one email chain |
| `72d844b6` | test(funding): F1-2g the portal view's pinned keys include held |

Migrations (two, each sorting after feat's newest `20261109132545`; neither edited after commit):
`20261109165647_funding_f1_vault_held.sql` (C463) and `20261109170854_funding_f1_stips_ask.sql` (C464).

## C463 (bar a to e)

### The one rule: `private.funding_items_held(p_client_id, p_opportunity_id) returns text[]` (new)

SQL, stable, `search_path ''`, no API role may call it (revoked from public, anon, authenticated, service_role). It returns item keys
only, in catalogue order:
- `bank_statements`: held at 3 months (§14.1's "last 3 months"). A statement with a saved read counts the months its periods end in; one
  with no saved read (none, queued, reading, failed) counts one month (§16.1: usually one file a month); one read as no statement (no
  period) counts none. So one quarterly PDF, once read, holds; three files read as two months do not.
- `owner_id`: one stored identity file. `tax_return`: one stored tax_return file. The business_document items share one class, so no file
  can say which of them it is: they are never held.
- `details`: the deal's contact has an SSN or ITIN, a date of birth and an EIN, none disposed: the same three-of rule as
  `link_vault_value_set`'s own done.
- A file counts when it is stored (not pending, not disposed) on the deal itself (`opportunity_id`, not the contact only) and either staff
  put it there (`source <> 'link'`: staff, import, demo) or a person accepted it on a request of any link (an old untyped request
  included). A file the client sent does not count while it waits for review, while asked to replace, or once replaced (a replaced file
  stays stored on no request).

### Who reads it (one answer)

| Reader | How | Where |
|---|---|---|
| The deal page | `public.deal_items_held(p_opportunity_id)` (new; security definer, `search_path ''`, authenticated only; `require_client_access`, an unknown deal refused as out of reach), then `missingItems({... , held })` | the read is lane 1's; the call site is lane 2's (see concern 1) |
| `missingItems` | new optional `DealItems.held?: readonly string[]`: a held item (not a title-only stip) is `accepted`; it never adds an item nobody wants. Old calls (no `held`) behave as before | `src/lib/funding/missing.ts` |
| The portal's documents | `linkView` reads `public.link_items_held(p_client_id, p_link_id)` (new; definer, `search_path ''`, service role only; only while the deal is still the link's contact's, as `link_portal_view` shows the deal) for a link with a deal: a request whose item is held shows as `accepted` (no "please replace" reason) | `src/lib/vault/link.ts` |
| The portal's file and details step | `link_portal_view` (re-created) returns `held`; `items_accepted_at` counts a held request as accepted; `portalView.details.done` is true when `details` is held | migration, `link.ts` |
| The send and the approval | `private.client_message_link_items` (re-created): a request whose item the link's deal holds reads `accepted`, so `approvedState` skips a queued email or reminder with `RECEIVED` (F1-2b's skip) | migration |

Both re-created functions come from their newest bodies (`client_message_link_items`: `20261109020516_funding_f1_stips_fix.sql`;
`link_portal_view`: `20261109110024_funding_f1_signed_text.sql`) with every guard and grant kept; the diffs against those bodies are only
the lines named above (checked with `diff`).

**(a)'s choice: held counts as accepted, not received.** The brief says "counts as received". In `missingItems`, `missing` is every item
not accepted, and lane 2's band shows a received item as "Received · accept it in Documents" with no button. A staff upload or numbers
typed into the vault have no request to accept, so that card would never clear: exactly I1's failure (b) and the brief's "the identity
card never clears". At send both are given (`GIVEN` holds received and accepted), so (b)'s skip is the same `RECEIVED` either way. A
client's own upload still waits for a person: it is not held until accepted. If the controller wants received, it is one word in
`missing.ts`, `link.ts` and the two SQL bodies.

### (b) A reminder already queued skips at send

pgTAP: a chain approved for the statements reads `bank_statements:needed`, then `bank_statements:accepted` once staff upload three.
Integration (`funding-messages.test.ts`, C463): the approved chain's first email skips at the tick (`skipped`, `RECEIVED`, no task, no
email); its three reminders wait.

### (c) Do not disturb in F1-1's loader (F1-6b concern 1)

`loadFundingConsents` reads `contact_dnd` for the contact's `sms` channel and returns `dnd: boolean` (texts switched off, which the send gate
obeys). The return type is `FundingConsents & { dnd: boolean }`, so the consent card's own `FundingConsents` type and lane 2's
`consent-card.test.ts` literals are untouched. Lane 2's one-line follow-up (F1-10): the deal page's contact line reads `consents.dnd` and its
own `contact_dnd` read goes.

### (d) M9

`docs/go-live.md`'s statement-worker check now says: `scanner` on every file means the deployment cannot load the scan's `pdfjs-dist`, and
`unreadable` on every file means it cannot open PDFs with it: stop and ask either way. (`scanner` itself is lane 2's F1-6b code, not yet
on feat.)

### (e) Security

- Definers: `deal_items_held`, `link_items_held`, `link_portal_view` with `security definer`, `search_path ''`, explicit revoke and grant
  (pgTAP checks `prosecdef` and `proconfig` for all five functions, and each role's execute right).
- Vault grants: a staff member without the vault grant (`client_powers.vault` false) reads `{bank_statements,details,owner_id,tax_return}`
  for deals that hold them: item keys only, never a file name, a value or its last 4 (pgTAP; integration with a real staff session). A user
  who cannot reach the client, or an unknown deal, is refused `42501`.
- Observation, not changed: `vault_documents` (file names) and `vault_values` (last 4) are readable by every member who reaches the client
  under the Task 7 policies; the new reads add nothing beyond item keys.

## C464 (EN731; task-f1-6b-rereview.md N2, N1)

- **`askClientForStips({ stip_ids, reminders? })`** (new, `src/lib/actions/offers.ts`): 1 to 20 distinct conditions of one deal (zod; then
  every id must be found, "Condition not found."; one deal, "Ask for one deal's conditions at a time."), funding pack and lender hub, each
  title claims-checked. One call to `public.stips_ask_client` (new), then, as `askClientForStip` does, the new link (if any) issued by the
  server and **one** `client_message_approve('stip_requested', keys, reminders)` with the conditions' item keys, `other` once for the
  title-only ones. So F1-2b's rules apply as they are: the newest open link that asks every key, FN010, "The client already sent everything
  this message asks for.", and the cover rule (one chain; it replaces an older chain on the same link whose list it contains). The email's
  `{stip}` and `{count}` come from that one link at send, so it says "needs 3 more items: …". A refused approval keeps the asking and says the
  email did not go (`unsent`), as before. `askClientForStip` is unchanged.
- **`public.stips_ask_client(p_stip_ids bigint[], p_expires_at, p_due_at) returns bigint`** (new): security invoker (as `stip_ask_client`:
  the member's row-level security decides what they reach), `search_path ''`, revoked from public and anon, granted to authenticated.
  Refuses an empty list, more than 20, a null or a repeat ("Choose the conditions to ask for.") and conditions of two deals; then calls
  `stip_ask_client` for each in order, in one transaction: all or nothing. The first call makes the link when the deal has none (and its id
  comes back for the server to issue); the rest find it (stip_ask_client's "made in the last minute" rule).
- **N1's lane 1 part (small, done):** `stip_ask_client`, re-created from its newest body (`20261108232611_funding_f1_stips.sql`) with only the
  status guard changed: a condition `asked_of_client` whose every request sits on a link turned off or expired, each still `needed` or
  `replace`, is asked again on the deal's open link (or a new one). One still asked on an open link, or one the client sent something for on
  a dead link, is still "This condition was already asked of the client." Applied to every condition, keyed or not (a keyed one on a dead
  link has the same problem). The old waiting request stays on its dead link.
- For lane 2 (F1-10): one band-level press calls `askClientForStips` with the deal's conditions still `requested`; one already asked
  refuses the whole press, by design.

## Tests

### Failing first

| Item | Before the code |
|---|---|
| C463 (`38b6ea8b`) | pgTAP `funding_f1_vault_held` planned 23, ran 0 (the functions did not exist); unit `missing` 1 of 9, `funding-consents` 2 of 2, `link` 3 of 32 failed; integration `funding-messages` 1 of 7 failed (the email went) |
| C464 (`e1306f47`) | pgTAP `funding_f1_stips_ask` planned 18, ran 0 (`stips_ask_client` did not exist); unit `offers` 4 of 59 failed; integration `funding-messages` 1 of 8 failed (`askClientForStips is not a function`) |

Test fixes and guards after failing first: `funding_f1_vault_held` test 13 read the deal's id as the outsider, who cannot see it (a setup
bug; the id is now read first); guards added with the code to kill mutants: "a request with no item key still waiting" (S16), "an SSN and
an ITIN are one number" (S8), and in `funding_f1_stips_ask` "with no open link the first makes one, its id comes back" (A4). The C464
integration fixture first failed on a null `phase` (setup), then failed for the right reason.

### Mutants (each alone, the file put back; SQL: the migration's own body with one change, applied in one transaction, then the pgTAP
file, then a rollback; each run's baseline with no change passed)

C463, SQL (`funding_f1_vault_held.test.sql`, 24 tests):

| # | Mutant | Killed by |
|---|---|---|
| S1 | statements held at 2 months | tests 4, 5, 7 |
| S2 | a disposed or unfinished file counts | test 5 |
| S3 | any file the client sent counts | test 6 |
| S4 | an accepted file the client sent does not count | test 6 |
| S5 | a statement not read yet counts no month | tests 4, 6, 7, 12, 18 to 21, 24 |
| S6 | a read statement counts one month, not its months | test 7 |
| S7 | a statement read as none counts a month | test 7 |
| S8 | an ITIN is not an SSN's stand-in | test 8 (after its guard) |
| S9 | a disposed number counts | test 8 |
| S10 | a file on the contact only counts | test 9 |
| S11 | the deal page's read asks no access | tests 13, 14 |
| S12 | the deal page's read granted to anon | test 2 |
| S13 | the portal's read without the contact guard | test 22 |
| S14 | the send ignores what the vault holds | test 18 |
| S15 | the portal's file ignores what the vault holds | test 21 |
| S16 | the portal's file: an untyped request still waiting is skipped (no coalesce) | test 23 (after its guard) |
| S17 | the portal's held without the deal guard | test 22 |
| S18 | a definer without its empty search path | test 3 |

C463, TS:

| # | Mutant | Test | Result |
|---|---|---|---|
| T1 | `missingItems` ignores `held` | unit missing | killed |
| T2 | `held` satisfies a title-only stip | unit missing | killed |
| T3 | `linkView` ignores held | unit link | killed |
| T4 | `linkView` swallows a failed held read | unit link | killed |
| T5 | `linkView` reads held for a link with no deal | unit link | killed |
| T6 | `portalView` ignores held numbers | unit link | killed |
| T7 | Do not disturb for any channel | unit funding-consents | killed |
| T8 | Do not disturb always false | unit funding-consents | killed |

C464, SQL (`funding_f1_stips_ask.test.sql`, 20 tests):

| # | Mutant | Killed by |
|---|---|---|
| A1 | conditions of two deals asked | test 10 |
| A2 | the same condition twice | test 12 |
| A3 | more than 20 | test 13 |
| A4 | the last call's link comes back (null) | tests 14, 15 (after their guard) |
| A5 | granted to anon | test 1 |
| B1 | N1 dropped (never asked again) | the file stops at test 16 (the re-ask raises) |
| B2 | a link still open counts as dead | tests 8, 9, 19 |
| B3 | something sent on a dead link ignored | test 20 |
| B4 | an expired link counts as open | the file stops at test 17 |

C464, TS (unit offers): U1 the item keys not deduplicated, U2 conditions of two deals passed on, U3 only the first title checked, U4 the
approval names only the first condition's item, U5 a missing condition not refused: all killed.

### Gate (EN501; EN688)

Run under EN688 (no quiet-machine wait). After `npx supabase db reset --local` and `npm run seed:packs` (14 packs seeded) on the lane 1 stack.

| Run | Result |
|---|---|
| pgTAP, my files: `funding_f1_vault_held` (new), `funding_f1_stips_ask` (new) | 24/24, 20/20 |
| test:db, 26 files: every `funding*`, `vault*`, `client_messages`, `document_links`, `link_tokens` file (17:15:17Z-17:15:42Z) | 26 files, **1,748 tests, PASS** |
| **whole unit suite, once, under the lock** (17:17:26Z-17:18:37Z) | 435 files, **10,055/10,055** |
| **integration under the lock** (NODE_OPTIONS=--max-old-space-size=4096, 17:18:37Z-17:20:14Z): client-messages, document-link, funding-hq-files, funding-hq-reads, funding-intake, funding-messages, funding-money, funding-signing, funding-statements, offers, vault | 11 files, **82/82** |
| typecheck (`.next` cleared, `npm run typecheck`, after the last code commit) | exit 0 |
| lint | 0 errors; the 2 known warnings in `.superpowers` mock files |
| gen:types after the reset | equals the committed file: only `deal_items_held`, `link_items_held` and `stips_ask_client` (+9 lines) |

**A red caused by my change (EN726), fixed and rerun:** the first 26-file test:db run (17:14:01Z) failed `funding_f1_reads` test 21 (1 of
64): it pins `link_portal_view`'s keys, and C463 adds `held`. Fixed in `72d844b6`; the file alone 64/64, then the 26 files 1,748/1,748.

Lock `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`: a background until-loop waited while lane 2's "F1-6b fix 2" held it, took
it atomically (noclobber) with "lane1 F1-2g 2026-11-09T17:17:26Z", held it without a gap through the unit and integration runs, and removed
it (mine only) at 17:20:21Z.

**Flakes:** none. Every gate run passed first time.

**Not run:** the whole test:db, the whole integration suite, build, any e2e (EN501).

## Untested

- The deal page with `held`: lane 2's call site does not exist yet (concern 1); `missingItems` with `held` is unit-tested, and
  `deal_items_held` with a real staff session.
- M9 is words in `docs/go-live.md` (its doc tests pass); no test reads that sentence.
- No e2e (EN501; no screen changed). The portal page itself was not opened; `linkView`, `portalView` and `link_portal_view` are tested.
- The C464 action with a new link against the database (the integration case uses the deal's open link; the new-link path is unit- and
  pgTAP-tested).

## Concerns

1. **C463 reaches the deal page only with lane 2's one line.** Lane 1 cannot touch `funding-deal-view.tsx` or the deal `page.tsx`. Until
   F1-10 (or the F1-6b merge) passes `held: (await supabase.rpc("deal_items_held", { p_opportunity_id })).data ?? []` into `missingItems`,
   the deal page still shows staff-held items as missing. The portal and the send already read the rule. C463 should stay open until that
   line lands.
2. **Words of an approval refused for a held item.** `client_message_approve` (not re-created here) now refuses a documents or stip
   approval whose every item the vault holds with "The client already sent everything this message asks for.", though staff put it there.
   The band offers no Ask or Remind for a held item, so this needs an older page or "every item". Changing the words means re-creating the
   130-line approve definer; I left it.
3. **Shortcuts, each with a code comment:** the statements count any 3 months, not the latest 3; one photo ID holds "a photo ID for each
   owner". A statement read as "not a statement" counts no month, but one never read counts one even if it is not a statement.
4. **A lender's keyed condition the vault holds** reads accepted on the band and the portal, and its reminders skip; its stip status is not
   changed, so staff still mark it sent to the lender in the stip panel.
5. **C464:** the one approval names only the conditions asked in that press. A condition asked one by one earlier keeps its own chain
   (no item is asked twice; the newer list does not contain it). Lane 2 should fold every not-yet-asked condition into the one press.
6. **N1:** the earlier waiting request stays on its dead link; lane 2's I2 rule (waiting requests on dead links do not count) makes the band
   read the new one. A link never issued and older than a minute still counts as open for this rule (conservative: no re-ask).

## Fix round 1 (EN734)

Same implementer, lane 1, from `72d844b6` (the controller's ledger commits `ddc2e97f` and `43470e78` landed first). Read
`task-f1-2g-review.md` in full. One migration, `20261109174008_funding_f1_vault_held_fix.sql`, made with
`npx supabase migration new funding_f1_vault_held_fix`; no committed migration edited; each re-created function from its newest body.

### Commits

| Commit | Subject |
|---|---|
| `780dc2eb` | test(funding): F1-2g fix round 1 failing first: a lender's condition is never held |
| `58111ed7` | fix(funding): F1-2g fix round 1 a lender's condition is never held; the task and the words follow |

### Items

- **I1 (closed), the review's fix (a).** What the vault holds fills the catalogue's own asks, never a lender's condition:
  - `private.client_message_link_items` (from `20261109165647`): held only when `r.stip_id is null`. A lender's condition for an item the
    deal holds is found waiting, so its approval goes through and the email names and counts it, one condition or several in one press.
  - `public.link_portal_view` (from `20261109165647`): `items_accepted_at` holds only requests with no stip.
  - `linkView` (`link.ts`): only rows with no `submission_stips` read as held, so the portal shows the condition as needed and uploadable.
  - `missingItems` (`missing.ts`): an item is held only while no open lender condition asks for it (`item.stipIds.length === 0`); once the
    condition is cleared, held applies again. The C463 unit case changed with it: Bayview's open `tax_return` condition now keeps its own
    `received`.
- **M2 (closed).** `private.document_link_reminder_recount` (new) counts a waiting request with no stip whose item the deal holds as not
  missing (the same rule); `private.document_link_reminder_sync` (from `20261010081337_offer_choice.sql`) calls it; the new trigger
  function `private.document_link_reminder_vault` recounts the tasks of a deal's links when a statement, photo ID or tax return file is
  stored, disposed or moved on the deal (`vault_documents`), or a statement read is saved or discarded (`statement_reads`, after the worker's
  periods are in). It never reopens a done task. A lender's condition keeps the task open whatever the vault holds.
- **M3 (closed).** `public.client_message_approve` (from `20261109030309_funding_f1_stips_fix_2.sql`, only the two raises' words changed):
  "We already have everything this message asks for." The action's refusal list (`client-messages.ts`) says the same, and the send's skip
  reason `RECEIVED` (`describe.ts`) now reads "everything it asked for was already in hand". The three older pgTAP pins and the unit pin
  were repinned in the failing-first commit.
- **M4 (closed).** `askClientForStips` says, when the new link cannot be issued: "The 3 conditions are asked, but the client's new link could
  not be made, so it was turned off. Press Ask again to send them on a new link." (`OFFER_WORDS.stipsLinkOff`, counted). pgTAP shows the
  press asked again after its link was turned off goes on a new link (N1). The one-condition words are unchanged.
- Not mine (EN734): C465 (latest 3 months; unread files), C466 (one photo ID per owner), M1 (lane 2's one line, F1-10). C463 stays open on
  the deal page until M1 lands.

### Failing first (`780dc2eb`, after db reset and seed:packs)

pgTAP `funding_f1_vault_held_fix` (new) 8 of 15 failed (2, 4 to 7 for I1; 9 and 12 for M2; 13 for M3; tests 1, 3, 8, 10, 11, 14 and 15 are
guards that held before); `funding_f1_stips_fix` 1 of 24 and `funding_f1_stips_fix2` 2 of 21 failed (the repinned words); unit `missing`
2 of 10, `link` 1 of 32, `offers` 1 of 60, `client-message-actions` 1 of 4 failed; integration `funding-messages` 1 of 9 failed: the email
said "needs one more item: The 2025 tax return", leaving out Harbor's statement condition.

### Mutants (each alone; SQL: the fix migration's own body with one change, then the pgTAP file, in one transaction, then a rollback; a
baseline with no change passed 15/15)

| # | Mutant | Killed by |
|---|---|---|
| F1 | I1: the send holds a lender's condition | pgTAP 2, 4, 5, 6 |
| F2 | I1: the portal's file holds a lender's condition | pgTAP 7 |
| F3 | M2: the task ignores what the vault holds | pgTAP 9, 12 |
| F4 | M2: the task holds a lender's condition | pgTAP 10 |
| F5 | M2: no recount when a read lands | pgTAP 12 |
| F6 | M2: no recount when a file is stored | pgTAP 9 |
| F7 | M3: the old words in the approve definer | pgTAP 13 |
| G1 | I1: `missingItems` holds an item a lender asks | unit missing (2) |
| G2 | I1: `linkView` holds a lender's condition | unit link |
| G3 | M4: the batch says the one-condition words | unit offers |
| G4 | M4: the count is wrong | unit offers |
| G5 | M3: the action's list keeps the old words | unit client-message-actions |

### Gate

Run under EN688. After `npx supabase db reset --local` and `npm run seed:packs` (14 packs) on the lane 1 stack.

| Run | Result |
|---|---|
| pgTAP, my files: `funding_f1_vault_held_fix` (new), `funding_f1_vault_held`, `funding_f1_stips_ask`, `funding_f1_stips_fix`, `funding_f1_stips_fix2`, `funding_f1_reads` | 15/15, 24/24, 20/20, 24/24, 21/21, 64/64 |
| test:db, 27 files: every `funding*`, `vault*`, `client_messages`, `document_links`, `link_tokens` file (17:46:09Z-17:46:35Z) | 27 files, **1,763 tests, PASS** |
| **whole unit suite, once, under the lock** (18:22:19Z-18:23:29Z) | 435 files, **10,058/10,058** |
| **integration under the lock** (NODE_OPTIONS=--max-old-space-size=4096, 18:23:29Z-18:25:06Z): client-messages, document-link, funding-hq-files, funding-hq-reads, funding-intake, funding-messages, funding-money, funding-signing, funding-statements, offers, vault | 11 files, **83/83** |
| typecheck (`.next` cleared, `npm run typecheck`, after the last code commit) | exit 0 |
| lint | 0 errors; the 2 known warnings in `.superpowers` mock files |
| gen:types | no change (the fix migration adds no public function; checked after the reset) |

Lock: a background until-loop waited while lane 2's "Merge F1-6b 2026-11-09T17:21:11Z" held it, took it atomically (noclobber) with "lane1
F1-2g fix 1 2026-11-09T18:22:19Z", held it without a gap through the unit and integration runs, and removed it (mine only) at 18:25:11Z.

**Flakes:** none. Every gate run passed first time. **Not run:** the whole test:db, the whole integration suite, build, any e2e (EN501).

### Concerns

1. M2's recount runs only from triggers: a task made after the vault already holds an item (`document_link_create` on a held item) starts
   with its own count, which still counts that item, until the next request or vault change recounts it. The band does not offer Ask for a
   held item, so this needs an old page.
2. A held item with an open lender condition now reads as asked on the band (the condition's own request). Staff who already hold the
   newer file mark the condition received in the stip panel, as before F1-2g.

## Fix round 2 (EN735)

Same implementer, lane 1, from `58111ed7` (the controller's ledger commits `4e8a106d` and `af792aff` landed first). Read
`task-f1-2g-rereview.md` (R1, R2). One migration, `20261109183146_funding_f1_vault_held_order.sql`, made with
`npx supabase migration new funding_f1_vault_held_order`; no committed migration edited.

### Commits

| Commit | Subject |
|---|---|
| `e46a42ce` | test(funding): F1-2g fix round 2 failing first: the recount's trigger order, one condition in the singular |
| `29e3e131` | fix(funding): F1-2g fix round 2 the recount fires after the disposal's deal lock; one condition in the singular |

### Items

- **R1 (closed).** The migration drops `document_link_reminder_vault` on `vault_documents` and makes it again as
  `vault_documents_reminder_recount`: the same function (`private.document_link_reminder_vault()`), timing (after insert or update of
  status, opportunity_id) and condition. The name sorts after `statement_reads_disposed`, and the migration's comment says why the name
  matters. A disposal now locks the deal and its reads before the link task, as every other path does. pgTAP
  (`funding_f1_vault_held_fix` test 16) checks `pg_trigger` on `vault_documents`: `statement_reads_disposed`, then
  `vault_documents_reminder_recount` calling `private.document_link_reminder_vault()`, and no trigger left under the old name. The
  `statement_reads` trigger (`document_link_reminder_read`) is unchanged: that table has no disposal trigger to order against.
- **R2 (closed).** `askClientForStips` with one condition says `OFFER_WORDS.stipLinkOff`, now "The condition is asked, but the client's new
  link could not be made, so it was turned off. Press Ask again to send it on a new link."; two or more keep the counted plural. The
  one-condition action `askClientForStip` uses the same words (N1 makes pressing again enough, as the re-review notes); its tests read the
  constant, so they still pass.

### Failing first (`e46a42ce`)

pgTAP `funding_f1_vault_held_fix` 1 of 16 failed (16: the trigger under its old name); unit `offers` 1 of 61 failed ("The 1 conditions are
asked").

### Mutants (each alone, the file put back; a baseline with no change passed 16/16)

| # | Mutant | Killed by |
|---|---|---|
| H1 | R1: the trigger keeps its old name (dropped and made again as `document_link_reminder_vault`) | pgTAP 16 |
| H2 | R2: one condition said in the plural | unit offers |

### Gate

**Stopped at a red under EN688 (EN525): `tests/unit/admin-client-guard.test.ts` failed alone twice, on timeouts only. Not pushed.**

After `npx supabase db reset --local` and `npm run seed:packs` (14 packs) on the lane 1 stack:

| Run | Result |
|---|---|
| test:db, 27 files: every `funding*`, `vault*`, `client_messages`, `document_links`, `link_tokens` file (18:35:30Z-18:35:51Z) | 27 files, **1,764 tests, PASS** |
| typecheck (`.next` cleared) | exit 0 |
| lint | 0 errors; the 2 known warnings in `.superpowers` mock files |
| gen:types | no change |
| **whole unit suite, once, under the lock** (20:33:09Z-20:39:32Z, 349 s; it took 70 s at 18:22Z) | 435 files: **20 of 10,059 failed in 10 files**, 19 of them `Test timed out` |
| **integration under the lock** (20:39:32Z-20:48:47Z), the 11 files as before | **3 of 83 failed in 2 files**: `funding-statements` (a 30 s timeout; I5's "it waited for the save" timing check, 399 ms against more than 1,000 ms) and `funding-intake` (a 30 s timeout) |

The machine was at 100% CPU through the run: Roblox Studio was open, and two `python.exe -` processes I did not start (started 06:37 and
09:28 local, before this session; 25,000 and 16,000 CPU seconds) were busy. I did not touch them (EN688: run anyway).

EN688 alone runs, one file per run, still under the lock:

| File | Alone, 1st | Alone, 2nd | Verdict |
|---|---|---|---|
| `actions/workflows` | 1 of 51 failed (20:50:07Z) | 51/51 (21:10:21Z) | load flake |
| **`admin-client-guard`** | 5 of 33 failed (20:57:31Z) | **2 of 33 failed** (21:13:48Z), both `Test timed out in 30000ms` | **red by the rule** |
| `automation/redact` | 1 of 10 failed (20:58:16Z) | 10/10 (21:13:51Z) | load flake |
| `funding/statement-scan` | 2 of 27 failed (21:03:18Z) | 27/27 (21:14:20Z) | load flake |
| `funding/statement-server` | 19/19 (21:03:59Z) | — | load flake |
| `outreach/jobs` | 1 of 23 failed (21:05:05Z) | 23/23 (21:14:29Z) | load flake |
| `proposals/draft` | 17/17 (21:05:18Z) | — | load flake |
| `receptionist/knowledge` | 1 of 35 failed (21:06:28Z) | 35/35 (21:14:38Z) | load flake |
| `scripts/demo-data` | 121/121 (21:06:47Z) | — | load flake |
| `scripts/statement-eval` (the unit file, no model call) | 1 of 15 failed (21:09:18Z) | 15/15 (21:14:51Z) | load flake |

`admin-client-guard`'s failing tests scan the whole of `src` for service-role and RPC calls (the receptionist and engine guards; at full
load each ran past 30 s). Nothing in this round touches what they scan: the round changes `src/lib/actions/offers.ts` (one words choice),
`src/lib/funding/offers.ts` (one words constant) and a trigger name. The file passed in the fix round 1 gate (whole suite, 18:22Z, 10,058/
10,058). Its 30 s timeout on a fully loaded machine is the likely cause, but by EN688 two failures alone are a red, so I stopped: the two
integration files (`funding-statements`, `funding-intake`) were not rerun alone, and nothing was pushed. Lock: taken atomically (noclobber)
as "lane1 F1-2g fix 2 2026-11-09T20:33:07Z" once lane 2's Merge F1-6b released it, held without a gap through the suite, the integration
run and the alone runs, removed (mine only) at 21:15:07Z.

**Not done because of the stop:** the alone reruns of the two integration files; the push of `e46a42ce` and `29e3e131` to
`origin/feat/lane1-f1-2g` (it still points at `58111ed7`).

**Rerun (EN739):** after the two runaway `python.exe` processes were ended, lock "lane1 F1-2g fix 2 rerun 2026-11-09T21:31:06Z" (taken
atomically, held 21:31:06Z-21:33:13Z, removed mine only). Alone runs: `admin-client-guard` 33/33 (CPU 65%, 18.9 s) and 33/33 again (CPU 84%,
19.0 s); integration `funding-statements` 9/9 (CPU 80%, 51.1 s) and `funding-intake` 14/14 (CPU 90%, 23.5 s). So the guard's two alone
failures and every other failure of the 20:33Z run were load flakes. Pushed: `origin/feat/lane1-f1-2g` fast-forwarded `58111ed7..29e3e131`.
