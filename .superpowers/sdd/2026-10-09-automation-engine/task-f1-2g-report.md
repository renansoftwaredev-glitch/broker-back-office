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
