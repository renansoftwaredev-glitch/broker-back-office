# Task F1-2j review: lane 1's last F-1 follow-ups (C477 to C481)

Fresh reviewer. Lane 1, `feat/automation-engine` at `caa50256` (code head `63714f11`, on the controller's `9eb9bfe6`), compared with
`562e131b`. Read: the brief, both rounds of the report, both package diffs, spec revision 1.7 §12, §13.2, §13.5 and M6, and
task-f1-8-review.md (M2, M3, the C472 bullet, C473).

## Verdict: ready to merge

C477 (the release condition) is met on lane 1. C478, C479 and C481 are right as built. C480 does what the brief asked for the review's
case. I found no Critical and no Important finding. There are six Minor findings. M1 and M3 are worth a small carry. None of them blocks
the merge.

Counts: Critical 0, Important 0, Minor 6.

Merge order still holds. This branch does not hold Merge F1-8 (`4970eb18` is not an ancestor of HEAD), so on its own the portal's Sign and
send gets 409 `CHANGED` on every press. Merge F1-2j must rebase onto `4970eb18`. I checked that none of F1-2j's 13 files changed between
`562e131b` and `4970eb18`, and F1-8 adds no migration, so I expect no conflict.

## Findings

### Minor

**M1. C480's switch reads all keys together, so two cases changed that the report says did not.**
- Where: `20261110142407_funding_f1_offer_fees.sql:248-260`, the `not exists (... client_message_link_asks(..., 'stip_requested', v_keys)
  and client_message_link_waits(..., 'stip_requested', v_keys))` guard.
- What is wrong: `client_message_link_asks` is true only when every key is a stip request on the link. So when the keys are mixed, the
  guard passes even while one key's lender item still waits. The report says "a key a link asks as a waiting lender's item keeps the stip
  email", but that is only true for a single key. I ran both cases in rolled-back transactions against the old body (`20261109174008`)
  and the new one:
  - (a) Mixed keys. Asked's stip request for `owner_id` is needed and a catalogue `voided_check` is needed. `stip_requested` with
    `[owner_id, voided_check]` used to be FN010. It now goes as `documents_missing`, and the lender's waiting item is listed in the
    documents email.
  - (b) A lender's item that was already received. Asked's stip request is received and "Photo ID, owner 2 of 2" is needed. Remind of
    `owner_id` used to answer "We already have everything this message asks for." It now goes as `documents_missing`.
- Failure scenario: (a) cannot happen from today's screens, because the stips press only sends stip keys and the band's Remind sends one
  key. A direct RPC call or a future dialog that mixes keys would still have its stip email swapped quietly. (b) can happen from the
  band. It fits the brief's rule (the template of the open request's kind), but no test pins it.
- Fix: drop the `client_message_link_asks(..., 'stip_requested', ...)` part from the `not exists`, so that any of these keys still
  waiting as a lender's item blocks the switch. Add pgTAP cases for (a), which stays FN010, and (b), which goes as the documents email. I
  tried this in a rolled-back transaction: `funding_f1_remind_kind` stays 10/10, (a) gives FN010 again, and (b) still switches.

**M2. After the switch, neither the Send dialog nor the audit says which template the person approved.**
- Where: the same function. The audit's `template` is `v_template`, and the function returns only the first message id.
- What is wrong: §15.2 says the Send dialog shows the exact email and Send is the approval. Until lane 2 changes `band.ts:94` and
  `missing-band.tsx:55`, a member previews the stip email ("One more item") and the client gets the documents email ("Documents still
  missing"). The audit row then records only `documents_missing`, so nobody can see that the template was switched.
- Failure scenario: on feat between Merge F1-2j and F1-11 part B, a Remind from the band shows one email and sends another.
- Fix: lane 1, one line: also record `asked_template` (`p_template`) in the audit's JSON when it differs. For the controller: F1-11's C480
  template change (`:94` and the dialog's preview) must be on feat before staging, like C477.

**M3. For a fee agreed as a rate of the net disbursed, the portal gets no net figure to work the "about" amount out on.** (This answers
the implementer's open question.)
- Where: `link_portal_view`'s `offer_fees` and `portalView`'s `OfferFee`, which carry `amountCents` only (EN761).
- What is wrong: nothing lane 1 returns is wrong, but it is not enough for this case. §13.2's example and EN761 use the offer's amount,
  which is right for `funded_amount`. For `net_disbursed`, a figure worked out on the amount is too high. `OfferView` gives the net
  disbursed only as display text ("Reaches your bank"), so lane 2 has no number to work it out on. §13.5 says the client sees "the agreed
  fee worked out for that offer", which applies to both bases.
- Failure scenario: a client agreed to "2.5% of the net disbursed" on a $60,000 offer that reaches the bank as $57,000. If lane 2 uses
  `amountCents`, the card says "about $1,500" when the fee would be $1,425.
- Fix: either (a) lane 1 adds `net_disbursed_cents` to each `offer_fees` row and `netDisbursedCents` to `OfferFee`. It is already
  client-visible, so nothing new is exposed. The change is one line in the view plus the type, the mapping, one pgTAP and one unit
  assertion. Or (b) lane 2 leaves the "about" figure out for `net_disbursed`. (a) gives the client what §13.5 promises. The controller
  should choose. Until then, lane 2 must not use `amountCents` for a `net_disbursed` rate.

**M4. The offer set's "withdrawn" filter is not tested.**
- Where: `supabase/tests/funding_f1_offer_fees.test.sql`. The only off-link submission in the fixtures is a declined one (Bayview
  Equipment).
- What is wrong: I changed `u.status not in ('declined', 'withdrawn')` to `u.status <> 'declined'` and ran the file in a rolled-back
  transaction. The mutant survived (25/25 ok).
- Failure scenario: a later rewrite drops `withdrawn`, and `offer_fees` then lists an offer the card no longer shows. The extra entry would
  not be displayed, since lane 2 joins by id, but it is no longer "only what the portal shows".
- Fix: add a withdrawn submission's published offer to Main's fixtures and expect it to be missing from test 1.

**M5. `cron.unschedule('state-deadlines')` fails if the job is already gone.**
- Where: `20261110142407_funding_f1_offer_fees.sql:336`.
- What is wrong: pg_cron raises an error for a job name it cannot find. A target database where someone removed the job by hand (staging,
  or a restore) would fail `db push` on this migration. This is the first `cron.unschedule` in the repo.
- Failure scenario: an operator stops the noisy job by hand before the release, and the release migration then fails.
- Fix: `select cron.unschedule(jobid) from cron.job where jobname = 'state-deadlines';` does nothing when the job is missing. The pgTAP and
  integration checks stay as they are.

**M6. A stale comment that no lane owns.**
- Where: `src/lib/funding/deadlines.ts:3-4`, which still says "the hourly job (private.state_deadline_alerts) alerts the owners 60, 30 and
  7 days before".
- What is wrong: the report hands this comment to lane 2 "with the file", but EN760 says lane 2 keeps `lib/funding/deadlines.ts` for lane
  1. So nobody is set to fix it.
- Fix: whoever next touches the file changes it to say the job is unscheduled (C481) and the function only runs by hand.

## The numbered checks

**1. C477: what `offer_fees` and `fee_terms` give, and parity with Mark funded.** Right.
- What it gives:
  - per offer: `offer_id`, `amount_cents`, and the four facts `submitted`, `sba`, `card` and `lender_bars_fee`;
  - once for the file, `fee_terms`: `cents`, or `bp` with `basis`, plus `agreed_at` (the consent's `captured_at`).
  - `portalView` copies only those named fields. The unit test proves that extra keys in the answer are dropped.
- What it never gives:
  - Commission and money-grant figures: the view reads no `lender_commission_rules`, `commissions` or `deal_fees`. pgTAP tests 20 and 21
    look for every number and key of those tables in the whole view and find none. `lender_bars_fee` comes from
    `lender_agreements.extra_client_fee_allowed`, which any member may read (it is not behind the money grant), and it is a yes or no,
    not a figure.
  - Another contact's, deal's or client's terms: the deal is read only while `o.contact_id = v_link.contact_id`. The terms come from
    `private.authorization_in_force(p_client_id, v_deal.contact_id, 'fee_terms', '{}')`, which is the read Mark funded uses. The
    Stranger, Other (client B), Moved and "B's token under A" cases pin this. A fee consent belongs to a contact, not a deal. So a contact
    with two deals sees the same terms on both, which is what Mark funded would bill.
  - Offers that are unpublished or not shown: the set matches `linkView`'s `offerViews`. It requires `published_at` not null and a
    submission not declined or withdrawn (`OFF_LINK_STATUSES`). The deal must still be the link contact's. The composite foreign key
    `offers (client_id, opportunity_id, submission_id) -> submissions` means the submission's deal is the offer's deal. Without the lender
    hub the set is empty. Expired offers are in both lists, as they should be (the card marks them expired). The withdrawn half of the
    filter is untested (M4).
- Parity: the billed decision matches `deal_mark_funded` (`20261107020142_funding_fx0_fixes.sql:343-357`).
  - The order is never_submitted, SBA, card product, lender bars the fee, then no fee agreed. `noFeeReason` gives the first four in that
    order, and `offerFees` adds `no_fee_agreed` only when that is null and `fee_terms` is null.
  - SBA and card use the same tests: the product, or the deal's `sba_deal` / `card_product` flag compared with JSON `true`.
  - The lender-bars test is the same `coalesce(bool_and(extra_client_fee_allowed is false), false)` over that lender's active agreements.
  - "Names a fee" is the same `scope ? 'fee_cents' or scope ? 'fee_bp'` test.
  - The product is the offer's submission's. Mark funded takes the accepted or funded submission of the lender being marked, which is the
    one whose offer the client chose. `submissions.product` is not null, so `sba` and `card` are never JSON null.
  - The default basis `net_disbursed` never applies to a valid consent, because `authorization_scope_valid` requires `fee_basis` with
    `fee_bp`.

**2. C478: `shown` is required.** Right. `route.ts:97` compares `parsed.data.shown` with the rebuilt hash without the old escape, and
the zod field stays `.optional()`, so a missing hash is 409 `CHANGED`, never 400 `invalid`. The check stays after the boxes, the e-records
box, the name and the compose, and before any write. Other callers: only `src/components/funding/apply/sign-step.tsx`. At `4970eb18`
(Merge F1-8) it posts `shown: String(data.get("shown"))`, so after the rebase it works. On this branch alone it posts none: that is the
merge-order point above. No e2e, script or other integration test posts to `/d/[token]/sign`. In `funding-signing.test.ts`, every
`sign()` posts the hash unless the body names `shown`. I found no broken caller.

**3. C479: `link-text.ts`.** Right. The moved code is the same text as the code removed from `link.ts`. I diffed them; the only
difference is the closing brace that the diff's hunk boundary moved. The module imports `@/lib/funding/link-copy` (which imports only
`./thresholds`), `@/lib/format`, `@/lib/record` and one type import. None of them is server-only. `link.ts` re-exports all four names,
so no caller changed, and the unit test checks they are the same function objects. Behaviour is unchanged: the existing unit tests pass as
they are.

**4. C480: Remind behind a catalogue request.** The review's case is right. FN010 for a key no link asks is unchanged
(`remind_kind` test 9). Solo's lender condition, still Requested with nothing open on the link, stays FN010 (test 10). A key asked as a
waiting lender's item keeps the stip email (tests 7 and 8).
- Audit row: `funding.message_approve` with `template = documents_missing`, the keys, the reminders flag and the message ids. The template
  the member approved is not kept (M2).
- Email items: `client_message_items` gives `owner_id:accepted,owner_id:needed`, so "1 of 2 still missing", on the link that asks it,
  with the 3 reminders (tests 4 to 6). The row's `content_class` is `document` and its fallback title is "Documents still missing".
- Every guard and refusal of the old body is kept. I diffed the bodies: the only changes are `v_template` and the new `if` block. MFA, the
  funding pack, `require_module('lender_hub')`, the closed-deal refusal, the key checks, the RR-M3 and I2 fixes, and the grants
  (`authenticated` only, revoked from `public`, `anon` and `service_role`) are all there.
- Two cases outside the review's case also changed (M1).

**5. C481: the deadline job.** Right. The job is unscheduled and nothing is dropped: the function, the deadline tables, the
registrations, the skips, the rows and the audit history all stay. In the database, the only function that inserts alerts or tasks for
deadlines is `private.state_deadline_alerts`. No function, trigger or cron job calls it now (I searched `pg_proc.prosrc` and `cron.job`).
`state_deadline_done` writes only `registrations`, `state_deadline_skip` writes only `state_deadline_skips`, and `registration_first`
writes only `registration_firsts`. No TypeScript calls it; only `deadlines.test.ts` runs it by hand. The HQ reads `state_deadlines_due`
and `state_deadlines_skipped` still show the lines until lane 2's C482. One question for Renan or the controller: any deadline tasks the
job already made stay open in task lists, because EN757 keeps the data.

**6. Security.**
- Both definers keep `security definer` and `search_path = ''`, and every new reference is schema-qualified.
- `link_portal_view` keeps its revoke from `public`, `anon` and `authenticated` and its grant to `service_role` (pgTAP test 25), and is
  still called only through `scopedDb` on the server.
- `client_message_approve` keeps its grants.
- No table, policy or RLS change.
- No vault read was added; `v_held` is unchanged and nothing new reads `vault_values` or files.
- The `fee_cents` and `fee_bp` casts cannot fail on a valid consent, because `authorization_scope_valid` limits them to whole numbers in
  range.

**7. Tests.**
- They prove each item as the brief describes it. The SQL mutants the report lists were killed, and the C480 failing-first run is real
  (FN010 before the fix).
- Plausible bugs that would survive:
  - dropping `withdrawn` from the offer filter (M4; I ran this mutant and it survived);
  - the mixed-key and received-stip C480 cases (M1);
  - a mismatch between the SQL keys and `RawPortal`'s names. The unit test mocks the RPC, so only reading the code catches it. The names
    match today. Lane 2's part B or a later task could add one integration assertion that reads `portalView(...).offerFees` for a deal
    with a published offer.
- Weaker spot: `remind_kind` pins the template and items, but not the audit row's JSON.

**8. A rate of the net disbursed (the implementer's question).** Nothing in lane 1 returns a wrong value: `fee_terms.basis` says
`net_disbursed`, and `amountCents` is the offer's amount, as EN761 asked. Lane 1 cannot fully meet §13.5's "the agreed fee worked out for
that offer" for a net-basis rate, because it gives no net base as a number. Whether lane 2 just words it differently or lane 1 adds a
field is the controller's choice (M3). Until then, lane 2 must not work the example out on `amountCents` when `basis` is
`net_disbursed`.

## What lane 2's F1-11 part B must know

- **Join and fail closed.** Match `portal.offerFees` to `LinkView.offers` by `offerId === offer.id`; the two come from the same set. If
  an offer has no entry, show no fee line rather than guess.
- **Billed: an amount.** `terms.cents` as dollars (`formatMoney`).
- **Billed: a rate.** `bp / 100` percent of "the amount funded" (`funded_amount`) or "the net disbursed" (`net_disbursed`).
- **The "about" figure.** Only for `funded_amount` and only when `amountCents` is not null: `feeCents(amountCents, bp)` from `money.ts`.
  For `net_disbursed`, leave it out unless lane 1 adds the net figure (M3).
- **The date.** `terms.agreedAt` is a timestamp. Show it as a date in the client's zone, as the portal does elsewhere.
- **A zero fee.** `authorization_scope_valid` allows `fee_bp = 0` and `fee_cents = 0`. Decide the words, for example the no-fee line, and
  not "0% … about $0".
- **Not billed.** Use client words such as "No fee from us on this offer". Never `NO_FEE_TEXT`, which is staff wording.
  - `reason` names internal facts (the lender's agreement). Turn it into words on the server, or pass only `billed` to client components,
    so the reason does not travel in the page payload.
  - `fee_terms` is filled even without the lender hub, but `offerFees` is then `[]`. Nothing to show.
- **Test mocks.** `tests/unit/funding/portal-page.test.ts` mocks `portalView` without `offerFees`. Add it to the mock when the page starts
  reading it.
- **C478.** The route refuses a post with no `shown` with 409 `CHANGED`. `sign-step.tsx` posts `String(data.get("shown"))`, so the hidden
  field must always be rendered; without it the post would be the string "null" and get 400 `invalid`. The `BOXES` reload is part A.
- **C479.** In `scripts/seed-demo.ts`, import `describeScope` and `signedApplicationText` from `@/lib/vault/link-text`, and build each box
  as `{ title, body, scope: describeScope(scope, kind) }`.
- **C480.**
  - `band.ts:84`: count only live conditions.
  - `band.ts:94`: choose the template from the open request's kind.
  - `missing-band.tsx:55`: the preview must show the template that will actually be sent. The database now switches the stip email to
    the documents email for keys asked only as catalogue requests, so until this lands the preview and the sent email differ (M2). This
    should be on feat before staging.
  - Put live Requested conditions in the stips press even while a catalogue request makes the item read "asked". Otherwise the lender's
    condition never reaches the client.

## Tests I ran (lane 1's stack, AI_CRM_Platform_Engine, 553xx)

| What | Result |
|---|---|
| Local database matches HEAD | 443 migrations, last `20261110142407`; the deployed bodies of `link_portal_view` and `client_message_approve` match the migration text; no `state-deadlines` job |
| pgTAP: every funding, vault, lender, deadline, client_messages, document_links, link_tokens, signing, engine_cron, rls, access, authorizations, submissions, query_speed and release_safety file (16:38:55Z to 16:40:03Z) | **PASS: 61 files, 3,196 tests** |
| Unit: `tests/unit/vault/link.test.ts`, `tests/unit/funding/sign-route.test.ts`, `tests/unit/docs/go-live-lists.test.ts`, `tests/unit/funding/money.test.ts` | **4 files, 65/65 passed** |
| Integration: `deadlines`, `funding-signing`, `funding-messages`, `document-link`, `funding-intake` (4096 MB; 16:42:20Z to 16:43:57Z) | **5 files, 50/50 passed** |
| Lock | taken atomically (noclobber) at 16:42:09Z as `lane1 F1-2j review 2026-11-10T16:42:09Z`; removed at 16:44:00Z after checking the line was mine |
| Probes (each in one transaction, rolled back) | C480 (a) and (b) against the old and new bodies (M1); the tighter guard against `funding_f1_remind_kind` (10/10) and both cases; the `withdrawn` mutant against `funding_f1_offer_fees` (survived, 25/25: M4). Afterwards the deployed bodies were checked and are intact |

Not run: e2e, the whole unit suite, typecheck, lint, the paid eval. For those I relied on the report's gate (whole unit 443 files 10,204,
typecheck and lint clean, both rounds). No test called the real model. I did not read `.env.local`, `.demo/login.md` or `client-audits/`.
I committed, staged and pushed nothing.
