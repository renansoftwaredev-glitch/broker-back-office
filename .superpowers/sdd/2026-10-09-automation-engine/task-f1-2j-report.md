# Task F1-2j report: lane 1's last F-1 follow-ups (C477 to C481)

**Status: DONE.** Lane 1, local `feat/automation-engine` from `562e131b`. Backup `origin/feat/lane1-f1-2j`.
Package: `task-f1-2j-package.diff` (`git diff 562e131b..HEAD`, outside `.superpowers` and `.claude`).

## Commits

| Commit | Subject |
|---|---|
| 3c07daff | test(funding): F1-2j failing first: the fee on the portal, a required shown, the signed-text module, Remind by kind, the deadline job off |
| 6cccb808 | feat(funding): F1-2j the fee on the portal, a required shown, the signed text in a pure module, Remind by kind, the deadline job off |
| 0769f173 | test(funding): F1-2j the portal view's key list gains offer_fees and fee_terms (funding_f1_reads) |
| (report) | docs(ledger): F1-2j report and package |

One migration, `20261110142407_funding_f1_offer_fees`, made with `supabase migration new`. No committed migration was edited.

| Definer | Re-created from | Change | Kept |
|---|---|---|---|
| `public.link_portal_view` | `20261110084637_funding_f1_followups_fix.sql` | two keys: `offer_fees`, `fee_terms` | security definer, stable, search_path `''`, revoke from public, anon, authenticated; service_role only |
| `public.client_message_approve` | `20261109174008_funding_f1_vault_held_fix.sql` | `v_template`: the template the message goes with (C480) | every check and refusal, MFA, lender hub, security definer, search_path `''`, authenticated only |
| (job) | `20261014112206_state_deadlines.sql` | `cron.unschedule('state-deadlines')` | function, tables, rows, audit history |

## The bar

### (a) C477, the fee on the portal (release condition): met

`link_portal_view` gives two new keys:
- `offer_fees`: one row per published offer the portal shows, oldest first. The set is the one `linkView`'s offers use: the deal is still
  the link contact's, the lender hub is on, the offer is published, and its submission is not declined or withdrawn. Each row has
  `offer_id` and `deal_mark_funded`'s no-fee facts for that offer:
  - `submitted`: always true (an offer is a submission's);
  - `sba`: the offer's product is SBA, or the deal's `sba_deal` flag;
  - `card`: the offer's product is Business credit card or 0% card, or the deal's `card_product` flag;
  - `lender_bars_fee`: every active agreement of the offer's lender bars a client fee. "Not stated", no agreement, an ended
    agreement, or one active agreement that allows it do not bar it. This is `deal_mark_funded`'s `bool_and` read.
- `fee_terms`: the fee the client agreed, once for the file. It is the newest fee consent in force for the deal's contact
  (`private.authorization_in_force`, as `deal_mark_funded` reads it): `{cents, bp, basis, agreed_at}`.
  - An amount is `cents`, with `bp` and `basis` null.
  - A rate is `bp` with `basis` (`funded_amount` or `net_disbursed`; `net_disbursed` when unset, the fee line's own default), with
    `cents` null.
  - `agreed_at` is the consent's `captured_at`.
  - Null when no consent in force names a fee, or the deal is no longer the link contact's.

`portalView` (`src/lib/vault/link.ts`) maps them to `offerFees: OfferFee[]`:
- `{ offerId, billed: true, terms: { cents, bp, basis, agreedAt } }`, or
- `{ offerId, billed: false, reason }`.
- `reason` follows `deal_mark_funded`'s order: `noFeeReason` (`money.ts`) on the offer's facts, then `no_fee_agreed` when `fee_terms`
  is null.
- Only the named fields are copied, so nothing else a read carries reaches the page.

Never given: the commission (rule, rate, expected), the fee line (`deal_fees`), another contact's consent, or another client's.

Tests:
- pgTAP `funding_f1_offer_fees`, 23 tests:
  - each fact: allows, bars, not stated, no agreement, mixed, ended, SBA, both card products, the deal's flags;
  - the offer set: unpublished and declined offers left out, nothing without the lender hub;
  - the terms: rate of funded, newest wins (amount), rate of net, revoked, a consent naming no fee, none;
  - the client's own terms on B;
  - a moved deal gives nothing;
  - no number of the commission, the fee line or the other consents anywhere in the view, and no such key;
  - B's token under A finds nothing;
  - definer, search_path, service_role only.
- unit `link.test.ts` C477: each reason, an amount, no_fee_agreed, only named fields, older answer and dead link.

### (b) C478, `shown` required: met

`POST /d/[token]/sign` now checks `parsed.data.shown !== shownHash(...)` with no "when posted" escape. A post without `shown` answers
409 `CHANGED` ("This page changed. Reload it and check the application again."). The zod field stays `.optional()` on purpose, so a
missing hash is never 400 `invalid`. A malformed hash is still 400 `invalid`.

The check sits where C472 put it: after the boxes, the e-records box, the name and the compose, before any write. So an old page that
left a box unticked still hears about the box first.

Tests:
- unit `sign-route.test.ts`:
  - the new C478 test (no `shown`, and `shown: undefined`, give 409 CHANGED, no sign call, no write);
  - every test that goes past the check posts the page's hash (`signable()`);
  - the Origin test now checks it reaches `SIGNED`, instead of passing on any 409.
- integration `funding-signing.test.ts`:
  - `sign()` posts the page's hash unless the body names `shown`;
  - the new C478 test: nothing written, then the reloaded page signs.

I read `node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md` (Route Handlers, `RouteContext`) before the change.
The handler's shape did not change.

### (c) C479, the signed text in a pure module: met

`describeScope`, `signedApplicationText` and the types `ScopeLine` and `ScopeView` moved unchanged to `src/lib/vault/link-text.ts`. That
module imports only `@/lib/funding/authorizations` (type), `@/lib/funding/link-copy`, `@/lib/format` and `@/lib/record`. `link.ts`
re-exports all four, so no caller changed (`consent-words.ts`, the authorizations and sign routes, `portal.ts`, `link-page.tsx`).

Tests:
- The existing unit tests pass as they are.
- New C479 test in `link.test.ts`: the module's import graph reaches no file with `import "server-only"`; it names no `next/` or
  supabase module; `link.ts` gives the same function objects; and, as a guard, `link.ts` itself is server-only.
- Checked by hand under `tsx` (how `scripts/seed-demo.ts` runs): `@/lib/vault/link-text` imports and builds a text, while
  `@/lib/vault/link` throws the server-only error.

### (d) C480, Remind behind a catalogue request: lane 1 part met

**Why it was refused.**
1. On a co-owner deal, F1-2i adds "Photo ID, owner 2 of 2" as a catalogue request (`kind = 'document'`, `owner_id`, no stip).
2. A lender's photo ID condition of the same key is still Requested, so it is not on the link.
3. The band counts that condition (`band.ts:84`, `stipItem`) and so sends Remind as `stip_requested` (`band.ts:94`).
4. `client_message_approve` looks for an open link that asks every key through `client_message_link_asks(..., 'stip_requested', ...)`.
   That read goes through `client_message_link_items`, which reads `r.kind = 'stip'` only for that template.
5. No link asks `owner_id` as a stip, so it raised FN010.

Both the refusal and the read are lane 1's.

**Fix in `client_message_approve`.** For `stip_requested` only: when no open link asks the keys as a lender's item that still waits,
and an open link asks them as requests that wait under `documents_missing` (catalogue requests), the message goes as
`documents_missing`. That is the template of the open request's kind, and it lists the catalogue requests. From then on, `v_template`
drives:
- the link choice;
- the "already have everything" check;
- the row's `template`, `content_class` and `fallback_title`;
- the audit's `template`.

*Corrected in fix round 2 (EN763, review M1).* The first round said "every other case is unchanged". That was true for a single key
only: the round 1 guard read all keys together, so two more cases changed. After fix round 2, exactly this changed against the body
before F1-2j:
- **Changed:** a stip Remind whose keys no open link asks as a waiting lender's item, while an open link asks them as waiting catalogue
  requests, goes as the documents email. That covers the review's case (a Requested condition not on the link) and one more: a
  lender's item the client already sent (received) beside a waiting catalogue request of the key. That second case used to answer "We
  already have everything this message asks for."
- **Unchanged:**
  - a key that waits as a lender's item on an open link keeps the stip email, with one key or with mixed keys (mixed keys with a
    catalogue key are FN010 as before);
  - a key no open link asks is FN010;
  - a lender's Requested condition behind an accepted catalogue request with nothing open is FN010, not "We already have everything".

`client_message_link_items` is not changed: widening `stip_requested` to catalogue requests would word a catalogue item as a lender's.

pgTAP `funding_f1_remind_kind`, 10 tests (14 after fix round 2):
- **CoOwner** (the review's case): the link holds "Photo ID, owner 2 of 2" (needed), and Harbor's condition is Requested.
  - Remind succeeds.
  - It goes as `documents_missing` / `document` on that link, with its three reminders.
  - The email's items are `owner_id:accepted,owner_id:needed`.
- **Asked**: the condition is asked on the link, so the stip email is kept.
- **voided_check**: still FN010.
- **Solo** (guard): one owner, so nothing is open on the link and Harbor's condition is Requested. Still FN010.

### (e) C481, the state-deadlines job off: met

`cron.unschedule('state-deadlines')`. `private.state_deadline_alerts` stays but nothing runs it. These are kept:
- `private.state_deadlines`, `registrations`, `private.state_deadline_skips` and every row;
- the alerts and tasks already made, and the audit history;
- `markDeadlineDone`, `setDeadlineSkip` and their RPCs.

Tests:
- pgTAP `state_deadlines`: test 3 now checks the job is not scheduled (87 tests, the rest still run the function by hand).
- integration `deadlines.test.ts`: the new C481 test checks that no job is named `state-deadlines` or runs `state_deadline_alerts`, and
  that the deadlines' rows are still there.
- `docs/go-live.md` §11 (b): the `state-deadlines` row is removed. `go-live-lists.test.ts` checks that table against the migrations and
  was red without it. The "for example" job in the note below it is now `invoice-overdue-sweep`.

### (f) Security: met

Both definers keep `search_path = ''` and their revokes and grants (pgTAP checks `link_portal_view`'s). The new keys read only through:
- the token's link (`private.document_link_by_token`, with the client id);
- the link's deal while it is the link contact's;
- that contact's fee consents in that client.

The pgTAP numbers test and the B-token test pin it.

## Failing first (3c07daff, against the code before the fix)

| Test | Before |
|---|---|
| pgTAP `funding_f1_offer_fees` (22 then) | 17 of 22 failed (no `offer_fees` or `fee_terms`). The 5 guards passed: no foreign number, no foreign key, B's token, definer, grants |
| pgTAP `funding_f1_remind_kind` (9 then) | 4 of 9 failed: test 3 died with `FN010: No open link of this deal asks for these items...`, then 4 to 6 |
| pgTAP `state_deadlines` | 1 of 87 failed: test 3, have 1, want 0 |
| unit `link.test.ts` | C477 failed (`offerFees` undefined); C479 failed (no module) |
| unit `sign-route.test.ts` | C478 failed: got 409 `RETRY` (the post went on to sign), want `CHANGED` |
| integration `deadlines.test.ts` (C481 alone) | 1 failed: have `[{ n: 1 }]` |
| integration `funding-signing.test.ts` | 1 of 11 failed: C478 signed (200) instead of 409. The other 10 passed with `sign()` posting the hash |

Two pgTAP guard cases landed with the fix in 6cccb808, after the mutants below:
- `offer_fees` test 21: no offer facts on a plan without the lender hub, added because mutant a8 survived;
- `remind_kind` test 10: Solo is still FN010.

Both pass on the old code too; they pin behaviour, not the change.

## Mutants (each killed)

The SQL mutants were applied with `create or replace` from the migration's body and the pgTAP file run against each. The real body
was then restored, both files passed, and a db reset followed.

| Rule | Mutant | Killed by |
|---|---|---|
| an ended agreement does not bar | `status = 'active'` dropped | offer_fees 1, 5 |
| every active agreement must bar | `bool_or` | offer_fees 1, 4 |
| not stated does not bar | `is not true` | offer_fees 1, 3 |
| the deal's SBA flag | flag dropped | offer_fees 8 |
| 0% card is a card | dropped | offer_fees 1, 7 |
| published offers only | filter dropped | offer_fees 1, 9 |
| a declined submission's offer is gone | filter dropped | offer_fees 1, 9 |
| the lender hub | `v_hub` dropped | offer_fees 21 (survived before that case was added; test 23 after fix round 1) |
| revocations stop a consent | newest granted, revocations ignored | offer_fees 15 |
| a consent naming no fee gives no terms | `case when true` | offer_fees 15 |
| the link's own contact only | any contact of the client | offer_fees 12 to 15 |
| C480: the switch | no switch (the old body) | remind_kind 3 to 6 |
| C480: never when a lender's item waits | that guard dropped | remind_kind 8 |
| C480: only when a catalogue request waits | that guard dropped | remind_kind 10 |
| TS: the facts decide | `noFeeReason` ignored | unit C477 |
| TS: billed needs agreed terms | billed with `fee_terms` null | unit C477 |
| TS: only named fields | the raw rows spread in | unit C477 |
| TS: the module stays pure | it imports `@/lib/vault/server` | unit C479 |
| TS: `shown` required | `shown !== undefined &&` back | unit C478 |

## Gate (EN501)

| Step | Result |
|---|---|
| db reset (14:32:48Z to 14:33:55Z) and seed:packs | pass: 443 migrations, the last `20261110142407_funding_f1_offer_fees`; 14 new packs seeded, 0 already up to date |
| gen:types after the reset | no content diff (the migration changes no signature; both definers return jsonb, and the job is not typed). The line-endings-only rewrite was restored, not staged |
| test:db: every funding, vault, lender and deadline pgTAP file (38) plus access, authorizations, client_messages, document_links, engine_cron, link_tokens, query_speed, release_safety, rls, submissions and every signing file (23) | first run (14:34Z) 61 files, 3,194 tests, 1 failed: `funding_f1_reads` 21 pins the view's keys (my own red, EN726: C477 adds two keys). Fixed test-first in 0769f173, then **PASS: 61 files, 3,194 tests** (14:36Z) |
| typecheck (`.next` cleared) | exit 0 (at 6cccb808; 0769f173 is SQL only) |
| lint | exit 0: 0 errors, the 2 known ledger mock warnings |
| Lock | held by lane 2's Merge F1-8 from 14:28:14Z; I waited in a background until-loop and took it atomically (noclobber) at 16:20:37Z as `lane1 F1-2j 2026-11-10T16:20:37Z`, held without a gap through both runs, removed at 16:24:59Z after checking the line was ours |
| WHOLE unit suite (16:20:54Z to 16:21:40Z) | **443/443 files, 10,204/10,204 tests**, 0 failed |
| Integration (deadlines, document-link, funding-hq-files, funding-hq-reads, funding-intake, funding-messages, funding-money, funding-signing, funding-statements, lenders, signing, signing-bulk, signing-fields, signing-handoff, signing-signers, signing-staff, signing-write, vault; 4096 MB; 16:21:48Z to 16:24:45Z) | **18/18 files, 129/129 tests**, 0 failed, first run |
| Flakes | none |

Not run: e2e (not in this gate), and the paid statement eval. No test called the real model. Outside the lock I ran single files only
(the red runs of `deadlines.test.ts` C481 and `funding-signing.test.ts`).

**The deadlines flake from Merge F1-8 (controller's note).** Merge F1-8's integration saw `deadlines.test.ts:51` (now line 58) give 0
alerts where 2 were expected, then pass alone. The likely cause is the real hourly `state-deadlines` job at minute 7. Today is within 60
days of Texas's Dec 31 date, so the job could alert the test's new client before the test's own run. C481 unschedules that job, so that
cause is gone. No test in `deadlines.test.ts` depends on the job's timing any more:
- every test runs `private.state_deadline_alerts` by hand with a fixed date (`run`, `heldOpen`);
- the only read of `cron.job` is the new C481 assertion that the job is absent.

My integration run passed the file on its first run.

## What lane 2 must do (F1-11)

**C477, the fee line on the offer card.**
- Join `portal.offerFees` to `LinkView.offers` by `offerId === offer.id`. Both come from the same offer set.
- When `billed`: the fee words of §13.2 from `terms`.
  - Date: `agreedAt`, as a date in the client's zone.
  - Rate: `bp / 100` percent of "the amount funded" (`funded_amount`) or "the net disbursed" (`net_disbursed`).
  - Amount: `cents` as dollars.
  - The worked example (fix round 1, EN761): each entry's `amountCents` is the offer's amount as the lender states it (null when it
    states none). For a rate, "about" is `feeCents(amountCents, bp)` from `money.ts` (half up, as the fee line rounds). With
    `amountCents` null, write the line without the example.
- When not `billed`: say no fee (for example "No fee from us on this offer"). Never `NO_FEE_TEXT`, which is staff wording, and
  never the reason's internals (a lender's agreement, a commission).
- Nothing about a commission or the fee line is in the view; keep it that way on the card.

**C478, the BOXES reload.** The route now refuses a post with no `shown` (409 `CHANGED`). The page already posts it (F1-8). Lane 2
still has to make the page reload on `BOXES` too (the C472 note).

**C479, the seed.** In `scripts/seed-demo.ts` (the copy the review's M2 cites at `:806-814` on lane 2's F1-8 branch), replace it with
`import { describeScope, signedApplicationText } from "@/lib/vault/link-text"`. Build each box as
`{ title, body, scope: describeScope(scope, kind) }`. That gives the scope lines and the control-character replace the review found
missing.

**C480, the band (`src/components/funding/deal/band.ts`).**
1. `:84` `stipItem` counts every condition of the key, ended ones too. It should count only live conditions:
   `stips.some((s) => !s.ended && (s.status === "requested" || s.status === "asked_of_client"))`, or `item.stipId !== null`.
2. `:94` Remind's template: pick it from the open request's kind on the link, not from `stipItem`.
   - `stip_requested` when the item's open request (`needed` or `replace`) is a stip request (`r.stipId !== null`);
   - `documents_missing` when it is a catalogue request.
   The database now does the same (C480 above), so a band that still sends `stip_requested` here is no longer refused. But until
   `:94` changes, the Send dialog's preview (`missing-band.tsx:55`, `ask.template`) shows the stip email's words while the documents
   email goes out.
3. The press (`toAsk`, `:88`, is only used when the item is not asked): put a live Requested condition in the stips press even
   while a catalogue request makes the item read "asked". The lender's condition then reaches the client as its own request (F1-2h
   keeps base items and conditions separate). Without this the condition stays Requested; the Remind now reaches the client about the
   catalogue item only.

**C482** stays lane 2's: Funding HQ and Agency HQ lose the deadline lines. (The stale comment at `src/lib/funding/deadlines.ts:3-4` was
fixed by lane 1 in fix round 2, M6.)

## Concerns

1. **The worked fee figure: closed in fix round 1 (EN761).** Each `offerFees` entry now carries the offer's `amountCents`. The open
   point is a rate on the net disbursed (`basis: "net_disbursed"`): EN761 gives the amount only, so an "about" figure worked out on the
   amount would overstate that fee. See the fix round's note below.
2. **Merge order matters.** On this branch alone, the portal page does not post `shown` (F1-8 adds it). So step 5's Sign and send
   answers "This page changed" on every press until Merge F1-8 is in. Merge F1-2j must follow Merge F1-8, as the brief says. Any e2e
   that signs through the portal on this branch alone would fail. I ran no e2e (not in this gate).
3. **C480 sends the documents email; the lender's condition is still not asked.** The Remind reaches the client about the catalogue
   photo ID, which is the same file, but Harbor's condition stays Requested until lane 2's band puts it in the stips press (C480
   item 3). The audit row records the template sent (`documents_missing`), not the one the band asked for.
4. **`submitted` is always true** in `offer_fees`: an offer belongs to a submission. It is given so lane 2 can call `noFeeReason`
   with all four inputs.
5. **`fee_terms` is given without the lender hub too** (it is the client's own consent). `offer_fees` is empty then, so no card
   shows it.
6. The working copy has an unstaged change to `.superpowers/.../task-f1-8-report.md` that is not mine. I left it alone.

## Fix round 1 (EN761)

**Status: DONE.** Head `63714f11` on the controller's `9eb9bfe6`, pushed as `origin/feat/lane1-f1-2j` (fast-forward). Package:
`task-f1-2j-package-fix-1.diff` (`git diff 9eb9bfe6..HEAD`, outside `.superpowers` and `.claude`).

| Commit | Subject |
|---|---|
| 6a482891 | test(funding): F1-2j fix round 1 failing first: each offer's amount, the worked fee's base (EN761) |
| 63714f11 | fix(funding): F1-2j fix round 1: each offer's amount on the portal's offer fees, the worked fee's base (EN761) |

**The change.**
- `link_portal_view`'s `offer_fees` rows gain `amount_cents`: the published offer's own `offers.amount_cents`, as the lender states
  it, or null when it states none.
- `portalView` maps it to `amountCents` on every `offerFees` entry, billed or not:
  `OfferFee = { offerId, amountCents } & ({ billed: true, terms } | { billed: false, reason })`.
- `OfferView` is unchanged, so no lane 2 literal breaks.
- As EN761 allows, I edited migration `20261110142407_funding_f1_offer_fees` in place: one line in the `jsonb_build_object` and its
  comments, nothing else. Then a db reset.

**Tests (written first, 6a482891).**
- pgTAP `funding_f1_offer_fees`, now 25 tests:
  - test 9: each row has its id, the four facts and `amount_cents`, nothing else;
  - test 10 (new): Main's nine offers each give their own amount (made distinct at creation);
  - test 11 (new): Net's second offer, a Line of credit stating no amount, gives null.
- unit C477 in `link.test.ts`:
  - billed with a percentage on a $60,000 offer;
  - billed with a flat fee ($1,500) on a $45,000 offer;
  - an offer with no amount (billed, `amountCents` null);
  - every not-billed entry carries its amount too.
- Before the fix: pgTAP 3 of 25 failed (9, 10, 11); unit C477 failed (no `amountCents`).
- One test change landed with the fix in 63714f11. The pgTAP "nor any key of them" check (now test 21) forbade `amount_cents` anywhere
  in the view, meaning the fee line's. It now names the fee line's and the commission's own keys (`base_cents`, `fixed_cents`, `rate_bp`,
  plus `commission`, `expected`, `clawback`, `payout`, `fee_line`), since `amount_cents` is now the offer's.

**Mutants (each killed).**

| Mutant | Killed by |
|---|---|
| SQL: the amount read from `net_disbursed_cents` | offer_fees 10, 11 |
| SQL: the amount left out | offer_fees 9, 10, 11 |
| TS: `amountCents` always null | unit C477 |

**Gate.**

| Step | Result |
|---|---|
| db reset (16:28:24Z, the edited migration) and seed:packs | pass; 14 new packs seeded |
| own files | pgTAP `funding_f1_offer_fees` 25/25 and `funding_f1_reads` 64/64; unit `link.test.ts` and `sign-route.test.ts` 52/52 |
| test:db: every funding and vault pgTAP file | **PASS: 35 files, 1,612 tests** |
| typecheck (`.next` cleared) | exit 0 |
| lint | exit 0: 0 errors, the 2 known ledger mock warnings |
| gen:types | no content diff (the view returns jsonb); the line-endings rewrite restored |
| Lock | free; taken atomically at 16:31:34Z as `lane1 F1-2j fix 1 2026-11-10T16:31:34Z`, removed at 16:32:36Z after checking the line was ours |
| WHOLE unit suite (16:31:39Z to 16:32:27Z) | **443/443 files, 10,204/10,204 tests**, 0 failed |
| Flakes | none |

**Note for the controller.** EN761 makes the base the offer's amount, which fits §13.2's example (a rate of the amount funded). For a fee
agreed as a rate of the net disbursed, an "about" figure worked out on the amount would overstate the fee. In that case lane 2 should
leave the example out, or lane 1 can add the offer's `net_disbursed_cents` beside the amount in a later step. I did not add it: EN761
asked for the amount only.

## Fix round 2 (EN763)

**Status: DONE.** Head `0f9a7cac` plus the report commit, on `caa50256`, pushed as `origin/feat/lane1-f1-2j` (fast-forward). Package:
`task-f1-2j-package-fix-2.diff` (`git diff caa50256..HEAD`, outside `.superpowers` and `.claude`). As EN763 allows, I edited migration
`20261110142407` in place (it is not on feat); no new migration.

| Commit | Subject |
|---|---|
| b933a36c | test(funding): F1-2j fix round 2 failing first: Remind key by key, a withdrawn offer, the deadline job's tasks closed (EN763) |
| 0f9a7cac | fix(funding): F1-2j fix round 2: Remind key by key, a safe unschedule, the deadline job's tasks closed (EN763) |

**Each item.**
- **M1, closed.**
  - In `client_message_approve`'s switch guard, I dropped the `client_message_link_asks(..., 'stip_requested', ...)` part. The
    `not exists` now reads only `client_message_link_waits(..., 'stip_requested', v_keys)`, so any key still waiting as a lender's item
    on an open link blocks the switch.
  - pgTAP `funding_f1_remind_kind`, now 14 tests:
    - (a) Asked with mixed keys (`owner_id`, still waiting as Harbor's item, and a catalogue `voided_check`): refused with FN010 again;
    - (b) Asked after the client sent Harbor's photo ID (received), with "Photo ID, owner 2 of 2" still needed: goes as the documents
      email, its items `owner_id:accepted,owner_id:needed,owner_id:received`.
  - I corrected the report's "every other case is unchanged" (section (d) above): it now says exactly what changed.
- **M4, closed.** Main's fixtures gain Cove's published Revenue-based financing offer on a submission then withdrawn. Test 1 expects it
  missing. The review's mutant (`u.status <> 'declined'`) is now killed (tests 1 and 9).
- **M5, closed.** The unschedule is a `do` block that calls `cron.unschedule('state-deadlines')` only when `cron.job` holds the job.
  - I kept the literal call, not `cron.unschedule(jobid)`, because `tests/unit/docs/go-live-lists.test.ts` reads `cron.unschedule('<name>'`
    to drop a job from the go-live list. With the jobid form, that test would want `state-deadlines` back in `docs/go-live.md`.
  - Checked on the local database, where the job is already gone: the guarded block answers `DO`; a bare
    `select cron.unschedule('state-deadlines')` fails with "could not find valid entry for job 'state-deadlines'".
- **M6, closed.** `src/lib/funding/deadlines.ts:3-4` now says the hourly job is unscheduled (C481) and
  `private.state_deadline_alerts` runs only by hand.
- **EN757 follow-through, closed.** New `private.state_deadline_tasks_close()` (SQL, `search_path = ''`, no API role may run it), run
  once by the migration. It closes every still-open task the job made, never deleting one:
  - same close as `state_deadline_done`: `done_at = now()`, open tasks only;
  - matched by the job's engine_key, `deadline:<state>:<kind>:<date>` for a `(state, kind)` in `private.state_deadlines`
    (`starts_with`, as `state_deadline_done` matches);
  - it returns how many it closed.

  pgTAP `state_deadlines`, now 92 tests (5 new, at the end, after every existing case has made its tasks):
  - B's open deadline tasks are closed (`b-ca-later`, `b-va`, `b-mo`);
  - these stay as they were: a task with no key, another engine's key, a key of no deadline (`TX:commercial_broker`), and tasks already
    closed (their `done_at` unchanged);
  - no job task is open on any client;
  - no task is deleted;
  - the helper's security.

  The deadline alerts (notifications) and every other row are kept.

**Left, as EN763 rules.** M2 (lane 2's F1-11 part B fixes the dialog's template; no audit change) and M3 (EN762: lane 2 shows the
"about" figure only for an amount-funded basis or a flat fee).

**Failing first (b933a36c, against the round 1 body).**
- `funding_f1_remind_kind`: 1 of 14 failed: test 9, case (a). It caught no exception: the old guard switched mixed keys to the documents
  email. Case (b) passed on the old body too; the review found it already switched, and the test pins it.
- `state_deadlines`: stopped after test 87 (`private.state_deadline_tasks_close()` does not exist), so 5 of 92 did not run.
- `funding_f1_offer_fees` M4 case: passes on the old body too (the filter was already there). It is a guard that kills the review's
  mutant.

**Mutants (each killed).**

| Mutant | Killed by |
|---|---|
| M1: the round 1 all-keys guard back | remind_kind 9 |
| M4: `withdrawn` dropped from the offer filter | offer_fees 1, 9 |
| close: any `deadline:` key | state_deadlines 89 |
| close: tasks already closed too | state_deadlines 89 |
| close: delete instead of close | state_deadlines 89, 91 |

**Gate.**

| Step | Result |
|---|---|
| db reset (16:53:59Z to 16:54:33Z) and seed:packs | pass; 443 migrations; 14 new packs seeded |
| gen:types | no content diff (the new function is private; the re-created ones keep their signatures); line endings restored |
| test:db: every funding, vault, lender and deadline pgTAP file, plus client_messages | **PASS: 39 files, 1,899 tests** |
| typecheck (`.next` cleared) | exit 0 |
| lint | exit 0: 0 errors, the 2 known ledger mock warnings |
| Lock | free; taken atomically at 16:55:01Z as `lane1 F1-2j fix 2 2026-11-10T16:55:01Z`, held through both runs, removed at 16:58:15Z after checking the line was ours |
| WHOLE unit suite (16:55:07Z to 16:55:51Z) | **443/443 files, 10,204/10,204 tests**, 0 failed |
| Integration: deadlines and the funding files (funding-hq-files, funding-hq-reads, funding-intake, funding-messages, funding-money, funding-signing, funding-statements; 4096 MB; 16:55:51Z to 16:58:06Z) | **8/8 files, 60/60 tests**, 0 failed |
| Flakes | none |

**A note on staging.** On a database where the job made deadline tasks, the migration closes them once. That is the same `done_at`
update `state_deadline_done` makes, so any task trigger on that update runs as it does for Mark as done.
