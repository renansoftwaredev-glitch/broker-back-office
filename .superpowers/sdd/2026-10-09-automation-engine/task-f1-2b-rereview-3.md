# Task F1-2b scoped re-review 3 (fix round 3, EN709; same reviewer, 2026-11-09)

Lane 1, 860cd57b..8364f575 (b3b80388 failing first, 8364f575 fix; 2 files, +122 -5). New migration
`20261109031926_funding_f1_stips_fix_3.sql`, and new cases in `funding_f1_stips_fix2.test.sql`. Read: EN709, the report's "Fix round 3
(EN709)" section, the package diff and both files in full, and round 2's `client_message_items` body. Nothing in code changed after
8364f575; only ledger commits sit above it.

## Verdict

**Ready to merge.** RR2-I1 and RR2-M1 are closed. I tried again to leave an item with no chain, across all four cover tests and the
liveness rule, and could not. F4 is still equivalent. The new helper and the re-created body are clean, and nothing earlier regressed.

## Findings

None new, and none still open. RR-M2's overlap (two lists that overlap may both remind about the shared item) stays as accepted by EN706.

## Each finding of re-review 2

- **RR2-I1: closed.**
  - `private.client_message_covers(p_by, p_of)` =
    `(cardinality(p_by) = 0 and not ('details' = any (p_of))) or (cardinality(p_of) > 0 and p_by @> p_of)`.
  - `client_message_items` calls it in all four places: replaced (`:32`), give way (`:39`), strictly broader (`:40`) and still live (`:46`).
    No inline cover test is left. I diffed it against round 2's body: only those four expressions and the comment changed.
  - pgTAP tests both orders (Ids1, Ids2). The identity-number chain asks `details:needed`, and is neither replaced nor gives way, and both
    "every item" chains run.
  - H1 (the bare `cardinality(p_by) = 0` put back) fails 15 and 16. I re-ran it.
- **"No item is left without a chain": holds now.** Why: a chain is replaced, or gives way, only to a chain on its own link and template
  that covers it. "Covers" now means the covering chain reads every request the covered one reads:
  - A list covers only a list it contains. Both read the same kinds (document, stip, details) for those keys.
  - "Every item" reads every document and stip, whatever the key, so it covers only lists without `details`. `details` is the one key
    whose request (kind `details`) "every item" does not read.
  - Both go through the same C442 and M2 filters.
  - The cover test is transitive, so a chain that gives way to a chain that itself gives way still ends at a covering live chain.
  - A covering chain that skips with RECEIVED, NOTHING_ASKED, LINK_OFF or DEAL_CLOSED implies the same for the chain it covers.

  I tried to break it on the lane 1 stack, each case in a rolled-back transaction, on a link waiting for bank statements and the identity
  numbers:
  - S1: `{bank, details, owner}`, then `{details}`. `{details}` gives way to the list, which asks `details:needed`.
  - S2: "every item", then `{bank, details}`. Neither covers the other, so both run.
  - S3: `{bank, details}`, then "every item". Both run.
  - S4: "every item", then `{bank, details}`, then `{details}`. `{details}` gives way to the live mix; "every item" runs.
  - S5: `{details}`, then `{bank, details}` (it replaces `{details}` and asks `details:needed`), then "every item". The mix and "every
    item" both run.

  Title-only stips: `{other}` on one link reads every open title-only stip there, and a newer `{other}` covers an older one only on the
  same link (RR-I1's case, G1 killed). `{other}` under "every item" is read as a stip. A document typed with key `other` is read as a
  document, so "every item" covers it too.

  The only remaining way to stop an item's reminders is a newer approval with reminders off that covers it, or Cancel reminders on the
  covering approval. The spec calls the first "replaced" and the second is what the member asked for; in both, that approval's own email
  asked for the item.
- **RR2-M1: closed.**
  - G3b (still live reading another link) fails 19 ("Spread").
  - G3c (still live counting a cancelled approval) fails 21 ("Gone").
  - I re-ran both. G1, G2 and G3 are still killed.
- **`private.client_message_covers`: fine.** It is `immutable`, has `search_path=""`, is no definer, and has no execute grant for
  `public`, `anon`, `authenticated` or `service_role` (read from `pg_proc` and the ACL). That matches the revoke pattern of the
  codebase's other private helpers (for example `funding_stip_asked`). `item_keys` is `not null` and approve refuses a null key, so the
  `any`/`cardinality` test never sees a null.
- **F4: still equivalent.** At send, the message's own row is queued, newer than the older chain, on the same link and not cancelled. If
  it covers the older chain, that row already makes the still-live test false. With one helper the two tests are the same expression, so
  dropping "strictly broader" changes nothing. The mutant survives every file, as expected.

## Checked and fine

- **Security.** `client_message_items` is a definer with `search_path=""`, revoked from `public`, `anon`, `authenticated` and
  `service_role`, then granted to `service_role` only. `client_message_approve` is unchanged since round 2.
- **No regressions.** `funding_f1_stips_fix2` 21/21, `funding_f1_stips_fix` 24/24, `funding_f1_stips` 77/77, `funding_f1_reads` 64/64,
  unmutated. Nothing the earlier reviews checked has changed: the {link} check, FN003, FN010, I16, values, email only, no one-time-link
  task, C440, C442, M2, M9, RR-M3 and the plural words. No TypeScript changed.

## Tests run here

- pgTAP: the four files above, all green.
- SQL mutants:
  - killed: H1, G1, G2, G3, G3b and G3c;
  - survived: F4, which is equivalent.
- Scenario checks S1 to S5, each rolled back.

## Not checked

- No e2e, whole unit suite, integration run, typecheck or lint (read only). For those I relied on the report:
  - unit 9,856/9,858, with two lane 2 timing tests that passed alone;
  - integration 104/104;
  - `submissions.spec.ts` 12/12 on the rerun, after an ECONNRESET before any stip step.
- I did not re-run the first review's and round 1's mutants against round 3's body; the report says 71 of 73 were killed.
