# Task F1-7 review: consent and footer screens (lane 2)

Reviewer: fresh reviewer (read only). Branch `feat/lane2-f1-7`, head `f0f7fe33`, base `5a142e6d`. Worktree
`C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`.

## Verdict

**Fix round needed.** One Important finding: the card shows the agreed fee to members who do not have money access. Everything
else is Minor. The bar (a) to (g) is met as written apart from that one leak and the "link to each text" reading noted below.

## Findings

### Important

**I1. The card shows the fee to members without money access.**
- Where: `src/components/funding/consent-words.ts:37-42` (`scopeWords` returns every `describeScope` line, the fee line too, for
  every kind), rendered by `src/components/funding/consent-card.tsx:59` for anyone who opens the contact page
  (`src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx:314`, no power passed in).
- What is wrong: a `fee_terms` permission's scope comes out as "Our fee for each deal: 3% of the amount funded, billed only after that
  deal is funded" (the unit test at `tests/unit/funding/consent-words.test.ts:61` pins this exact line). The rest of the app hides the
  fee from members without the money grant. The deal page reads its fee line "only for holders of the money power, so nobody else's page
  carries any of it" (`(deal)/page.tsx:198-203`). §20 says "Fee and commission rows show only to people with money access." FR59 lets only
  owners, admins and money-grant staff set the fee (`link-panel.tsx:273, 315`). This same contact page already hides invoices from them
  (`canPay`, page.tsx:208).
- Failure scenario: a staff member is assigned to a funding client but has no money grant. They open Dana's contact. Under Permissions
  given → Fee terms → Scope they read "3% of the amount funded". On Dana's deal page that same fee is hidden from them.
- Fix: pass `money={clientPowers.money}` to `ConsentCard`. When it is false, drop the `LINK_COPY.scopeFee` line from `scopeWords`'s
  output and show "Shown to people with money access" in its place. The card is a server component, so a line dropped at render never
  reaches the browser. Add a unit case and a mutant (keep the fee line without money → killed).

### Minor

**M1. When an opt-out is refused partway, the card shows the old state.**
- Where: `src/components/funding/consent-opt-outs.tsx:42` (the `!result.ok` branch returns before `router.refresh()` at :48).
- What is wrong: F1-1's actions keep what they recorded before a refusal ("what was recorded before it stays", `consents.ts:56`).
  `stopTexts` revokes texts marketing, then texts transactional, then turns on Do not disturb.
- Failure scenario: the second insert fails. The dialog shows the refusal, but the card still says Marketing texts "Agreed" although the
  database holds "revoked". The staff member thinks nothing was recorded.
- Fix: call `router.refresh()` on a refusal too (for example in `finally` when the action ran).

**M2. The scope sentence for "lenders the business chooses" shows when the grant names lenders the card cannot name.**
- Where: `src/components/funding/consent-words.ts:42`.
- What is wrong: the class sentence is the fallback whenever `lender_names` cannot be said. The doc comment calls the function "fail
  closed", but this fallback does the opposite. `authorization_scope_valid` allows `lender_ids` without `lender_names`
  (`supabase/migrations/20261107020142_funding_fx0_fixes.sql:72-88`). `describeScope` then returns null, so the result is only
  "Business lenders X chooses with you".
- Failure scenario: a sharing grant names lender 4 by id only. The card says the business chooses the lenders with the client, which
  is the opposite of the real scope. This cannot happen today: the link page cannot tick such a box, and members cannot insert grants.
  It becomes possible once F1-2a adds new places that write grants.
- Fix: show the class sentence only when the scope has neither `lender_ids` nor `lender_names`. Otherwise show "Lenders not recorded
  in words", or nothing. Add one unit case.

**M3. "Sharing with lenders is stopped." shows for a contact who never agreed to sharing.**
- Where: `consent-words.ts:58` (`sharing` counts as done when no sharing grant is in force, zero grants included), shown at
  `consent-opt-outs.tsx:64`.
- Failure scenario: a new funding contact with no permissions. The opt-out list says "Sharing with lenders is stopped.", which
  states a stop that never happened (deliver-what-we-promise).
- Fix: tell "none given" apart from "stopped". With no `data_sharing` grant at all, say "No sharing permission to stop."

**M4. The confirm dialog's name and description are not reliable for screen readers.**
- Where: `consent-opt-outs.tsx:30-32` and `:76`.
- What is wrong: `ask` calls `setChosen(item)` and then `showModal()` at once. The dialog opens, and focus moves into it, before React
  renders the new title: on the first open the heading is empty, and on later opens it holds the previous opt-out's title. Also, the
  "what stops" sentence is plain children, not the dialog's `aria-describedby` (`Modal` sets that only for `sub`).
- Failure scenario: a screen reader user presses "Stop calls" after cancelling "Stop texts". They may hear "Stop texts to Dana Reyes?
  dialog", and they do not hear the sentence that says what stops unless they read on.
- Fix: open the dialog in an effect after `chosen` changes (or use `flushSync(() => setChosen(item))`), and pass the body as `sub`.
  Small related edge: Escape while the action is busy closes the dialog, and a refusal then lands in the closed dialog. Consider
  disabling cancel while busy.

**M5. A failed footer read breaks every partner page.**
- Where: `src/app/(public)/partners/[code]/layout.tsx:19, :26, :27` (`loadFundingFooter` throws too).
- What is wrong: any read error sends the page to `(public)/error.tsx`, because a segment's error boundary wraps the nested layout
  (Next 16 `error.md`). That includes the public referral link `r/[ref]` and sign-in. The pages already fail on their own program read,
  so a full outage changes nothing. But the footer adds four reads of its own: the program again, the locations, and `broker_profiles`
  twice (once for the privacy URL, once inside `loadFundingFooter`), and a failure in any one of them alone now takes the page down.
- Judgment: the brief says the page works without an address, and I7 is "warn first". The partner pages are not the place to refuse.
  A footer read error should not break the page.
- Fix: catch in `programFooter`, log `{ code, clientId }` (no data), and return null. Optionally read `broker_profiles` once (legal
  name, dba, address, phone and privacy URL) and call `fundingFooter` directly.

**M6. The same facts show twice on a funding contact page (UX, not a bar item).**
- Seen in `LEDGER\design\built\f1-7\card-1440.png`: "Contact rules" lists the consents, the new card lists them again, and "Authorizations
  given" at the bottom lists the same three permissions with Revoke.
- Risk: Renan's UX-priority memory ("app confusing").
- Not a simple removal: "Authorizations given" holds the per-grant Revoke for kinds the card cannot stop (credit pull, texts and others)
  and serves credit-repair too.
- Suggest a controller note for a later design pass, or folding Revoke into the card. Not blocking.

**M7. Test gaps.**
- No e2e covers a revoked permission row (the "Revoked" chip and "Revoked on <date>"), so "each row kind" is only partly shown.
- The refusal path is untested (the implementer's concern 2).
- The confirm dialog at 390 px has no axe run and no button-height check.
- M2's case has no unit test.
- Fix: seed one revoked sharing grant in the spec's `beforeAll` and assert its row. Add axe and the 44 px check on the open dialog at 390.

**M8. Word nits.**
- `src/components/funding/footer-preview.ts:9` says "…go without this line", but no line shows while the warning does. "…without the
  footer line" reads clearer.
- `consent-card.tsx:91` renders the text with `whitespace-pre-wrap`, while the client's link page uses `whitespace-pre-line`
  (`link-page.tsx:175`). Runs of spaces show differently from what the client saw. Use `whitespace-pre-line` to match.

## The implementer's concerns

1. Using the client's name in the class sentence: **agree**. On the client's link, `business` is `clients.name`
   (`src/lib/vault/link.ts:61`), so the card matches what the client read. "Trifecta" in the spec is the example client's name.
2. Refusal not tested: **agree it is a gap** (M7). The code path itself is right (`FormError` with `role="alert"` in the dialog).
   See M1 for the refresh after a refusal.
3. Service-role read in the partner layout: **fine**. It is scoped to one client and reads only the business's public facts (details
   under Security below). See M5 for its error handling.
4. Sidebar in the full-page shots: a capture artifact, not a layout fault. Fine.

## Checked and found fine

- **Package:** `task-f1-7-package.diff` is byte-equal to `git diff 5a142e6d..f0f7fe33` with `.superpowers` and `.claude` excluded.
  11 files. No lane 1 file, no migration, no `database.types.ts`.
- **(a) The card:**
  - all six channel and purpose rows, each with a chip in words, and Since, How and Evidence only when recorded;
  - each permission with its kind label, In force or Revoked chip, scope, "Version n", Given on and Revoked on;
  - the texts are read with the member's session and scoped to the client (`.match(mine)`); `authorization_texts` has select and insert
    only, no update, so the stored body is exactly what was shown.
  - "A link to each text" is drawn as an in-place disclosure. No route shows a single text, and the settings page is for admins, so
    this reading is acceptable. The controller may want to note it.
- **(b) Who may press the buttons:**
  - the actions check sign-in (`begin`), plus RLS client access on `consents` (the generic policy), `contact_dnd_set`
    (`require_client_access` and aal2) and `authorization_revoke` (`has_client_access`);
  - that is what reaching the contact page needs, so showing the buttons to every member does not widen anything;
  - the button-to-action map is correct, the success flow closes, focuses the status line and refreshes, and the e2e proves texts are
    stopped and Do not disturb is on for texts.
- **(c) Other packs:** the card uses `FUNDING_PACK`, not `isFundingPack` (which includes credit-repair). The credit-repair e2e confirms
  there is no card.
- **(d) Broker profile:**
  - the preview is `fundingFooter`, with the phone normalized as `saveBrokerProfile`'s `phone` field stores it;
  - the first-location fallback is the same read as `run.ts:110` and `footedPlain`, so preview and sent line match once saved;
  - I7's warning shows while the address is empty; the old §17.5 sentence is absent;
  - no phone-only warning, which is right under I7 and funding-no-state-rules;
  - a copy failure is said in words.
- **(e) Partner layout:**
  - checks `isProgramCode`, excludes deleted clients, checks the pack, and reads through `scopedDb` for one client only;
  - reads only the legal name, DBA, address, phone, location phone and privacy URL;
  - `href` is re-checked as http(s) only;
  - the admin guard allows `src/app/(public)/partners/**`;
  - every page under `[code]` uses cookies or `searchParams`, so there is no stale cached footer;
  - one `contentinfo` landmark.
- **Next 16.4.2:** `LayoutProps<"/partners/[code]">` and the awaited `params` follow `layout.md`. Server actions are called from event
  handlers and followed by `router.refresh()`. The `server-only` import in `link.ts` reaches only server components; the client
  component imports types only.
- **Contact page safety:** `consentRead` is attached to `Promise.all` in the same tick, so no unhandled rejection. Another client's
  contact reads as not found and returns null. No secrets or sealed values are shown.
- **Accessibility:** Escape returns focus to the button (e2e); 44 px phone buttons; 200% text reflow; axe at 1440 and 390 on the card,
  Broker profile and the partner footer; every chip has words; the disclosure's `aria-label` starts with its visible text (label in name).
- **Words:** no AI, tool or vendor names; no promised results; no state rules or warnings; funding is never offered by text ("Marketing
  texts"). Every opt-out string and the warning pass `claimProblems`.
- **Tests:** I ran the two unit files: **14 passed** (consent-words 10, footer-preview 4). The six mutants each target a real rule
  (rows, class sentence, emails done, Do not disturb for texts and calls, in-force sharing, the warning).

## Not checked

- No e2e run, whole unit suite, typecheck or lint (forbidden outside the lock, or already reported by the implementer).
- No live browser check: no screen reader, no dark theme, no 320 px.
- Of the screenshots, I viewed only `card-1440.png`.
- RLS select policies on `authorization_texts` and `locations` were not traced line by line; the e2e reads them as a member.
- `humanize` and `formatDateTime` taken as is.
