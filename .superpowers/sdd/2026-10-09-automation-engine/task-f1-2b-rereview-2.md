# Task F1-2b scoped re-review 2 (fix round 2, EN706; same reviewer, 2026-11-09)

Lane 1, 68c2188e..860cd57b (16e0a986 failing first, 860cd57b fix; 2 files, +348). New migration
`20261109030309_funding_f1_stips_fix_2.sql` and its pgTAP file `funding_f1_stips_fix2.test.sql`. Read:
- EN706 and the report's "Fix round 2 (EN706)" section;
- the package diff and both files in full;
- round 1's bodies, which round 2 re-creates (`20261109020516`). Nothing in code changed after 860cd57b.

## Verdict

**Another fix round needed: one Important finding (RR2-I1), a one-predicate change in `client_message_items`.**
- RR-I1, RR-M3 and the asked-for part of RR-M1 are closed.
- F4 is truly equivalent.
- The re-created bodies are clean, and nothing earlier regressed.

But the answer to "can it ever leave an item with no live chain?" is yes, for one item: the identity numbers. "Every item" covers a list
that names them, yet never asks for them. That came in with round 1's cover rule, and my re-review 1 missed it.

## Findings

### Important

**RR2-I1. "Every item" covers a list that names the identity numbers, which "every item" never asks for, so that item is left with no chain.**
- Where: the four cover tests in `client_message_items` (`20261109030309_funding_f1_stips_fix_2.sql:155`, `:162`, `:163`, `:169`). Each
  says an empty `item_keys` covers every list. But `private.client_message_link_items` (`20261109020516:32-34`) reads "every item" as
  documents and stips only. It reads the `details` request only when a message names `details`. `client_message_approve` accepts
  `documents_missing` with `{details}`, and `details` is one of `missingItems`' base items, which the Missing band will offer.
- What is wrong: "every item" is said to cover `{details}`, yet its email never asks for the identity numbers.
- Failure (run here, rolled back, on `funding_f1_stips`' fixture: the Ask link waits for bank statements and the identity numbers):
  - "Every item" with reminders, then `{details}` with reminders. The identity-number reminders read `false,true,true,true`: they give way
    to a chain whose items are `bank_statements, owner_id`. The client gets one email about the identity numbers, then nothing for 7 days.
  - The other order: `{details}` with reminders, then "every item". The whole identity-number chain reads `true,true,true,true`, so its
    first email is skipped too if it has not gone yet. The client is never emailed about the identity numbers.
  - So the migration's comment (`:149-150`) and the report's "No item on any link is ever left without a chain" are not true yet. RR-M2's
    wording becomes right once this is fixed.
- Fix: in a new migration, re-create `client_message_items` from round 2's body with one cover rule: "every item" covers a list only when
  the list names no `details`. For example, add a private helper `private.client_message_covers(p_by text[], p_of text[])` =
  `(cardinality(p_by) = 0 and not ('details' = any (p_of))) or (cardinality(p_of) > 0 and p_by @> p_of)`. Use it in all four places
  (replaced, give way, strictly broader, live) so they cannot drift. Then F4 stays equivalent, since its proof needs the four to be the
  same test. pgTAP: both orders above (the identity-number chain is neither replaced nor gives way, and its items are `details:needed`),
  plus a killed mutant that puts back the bare `cardinality(...) = 0`.

### Minor

**RR2-M1. Two clauses of the new liveness rule are untested; two mutants survive.**
- Where: the liveness test (`:165-169`). Dropping `p.link_id = o.link_id` (G3b) survives every F1-2b pgTAP file, and so does dropping
  `p.status <> 'cancelled'` (G3c). I ran each against `funding_f1_stips_fix2`, `funding_f1_stips_fix` and `funding_f1_stips`.
- What is wrong: neither is equivalent. Each makes a live older chain look dead, so a narrower newer chain on the same link stops giving
  way and both remind about the same item.
- Failure:
  - G3b: an older "every item" chain on link 1 and a newer "every item" approval on link 2. Then a one-item chain on link 1 runs beside the
    older chain, so the item is reminded twice.
  - G3c: a newer approval on the same link whose messages were all cancelled before they went. That cancelled approval would count as
    covering the older chain, with the same double reminder.
- Fix: two pgTAP cases, one for each scenario. Each mutant is then killed.

## Each finding of re-review 1

- **RR-I1: closed.**
  - Both cover tests now need the same link: `n.link_id = m.link_id` in replaced, `o.link_id = m.link_id` in give way. The liveness test
    compares links too (`p.link_id = o.link_id`).
  - pgTAP covers both orders across two links and the title-only stip case. Mutants G1 and G2 are killed (I re-ran them).
  - Offers stay link-scoped (the optional point was not taken). Only a second offer email can follow; that is acceptable.
- **RR-M1: closed for the case raised, with RR2-I1 and RR2-M1 open.** A reminder now gives way only to an older chain that has a queued
  row and that no newer, not-cancelled approval on its link covers. That is exactly "not replaced", so liveness and replaced cannot
  disagree. I walked every order I could think of:
  - The broader chain ends: its rows are sent, skipped or cancelled, and the narrower reminders go again.
  - The broader chain is cancelled: its rows are no longer queued, so the narrower reminders go again.
  - The broader chain is held by the gate: it still sends later, so giving way is right.
  - The broader chain itself gives way to an even broader live chain: that one covers the narrow chain too, by transitivity.
  - The broader chain is replaced: then the replacing approval covers the narrow chain too. If that approval is newer than the narrow
    chain, the narrow one is replaced by spec. If older and finished, nothing is queued, so the narrow one runs.
  - The broader chain's items are all given: by the cover rule the narrow chain's items are given too, so it skips anyway. The identity
    numbers break this step (RR2-I1).
  - The broader chain's link is turned off: same link, so the narrow chain skips too.

  The only way left for an item to lose its reminders is a newer approval with reminders off that covers it. The spec calls that
  "replaced", and that approval's own email still asked for the item.
- **RR-M2: wording.** The comment (`:147-151`) and the report now say overlapping lists both run, which is right and accepted (EN706).
  Their last claim, "no item is left without a chain", holds only once RR2-I1 is fixed.
- **RR-M3: closed.**
  - "Every item" goes on the newest open link that asks for an item and still waits for one (`private.client_message_link_waits`).
  - It is refused "already sent" only when open links ask but none waits. With no link asking it gets FN010, and with no open link the
    old words.
  - Named items keep the newest link that asks for them all, refused "already sent" if nothing waits there. Those words are true: the
    client did send each named item, on that link.
  - G4 and G5 are killed (G4 by the abort the report describes).
- **F4: equivalent, as claimed.** Dropping "strictly broader" changes nothing at send. If the newer message covers the older one, the newer
  message's own row (queued while it is being sent, same link, approved later, same test) is a newer, not-cancelled approval covering the
  older one, so the liveness test already says the older chain is not live. The mutant survives every file, as expected. This depends on
  the four cover tests staying the same, which RR2-I1's helper keeps.

## Checked and fine

- **Re-created bodies.** I diffed both functions against round 1's (`20261109020516`).
  - `client_message_approve` differs only by the RR-M3 wait condition in the finder, the every-item "already sent" branch, and the old
    inline wait read replaced by `client_message_link_waits` (same test).
  - `client_message_items` differs only by the two link conditions, the liveness clause and the comment.
- **Security.**
  - Approve is a definer with `search_path=""`, `authenticated` only; items is a definer with `search_path=""`, `service_role` only.
  - The new `private.client_message_link_waits` is no definer, has `search_path=""`, and belongs to no API role (read from `pg_proc` and
    `has_function_privilege`).
- **No regressions.** The four F1-2b pgTAP files pass unmutated. Nothing the first review or re-review 1 checked has changed: the {link}
  check, FN003, I16, values, email only, no one-time-link task, C440, C442, M2, M9, FN010 and the plural words. No TypeScript changed.
  I did not re-run round 1's mutants on round 2's bodies; the report says it did (68 of 70 killed).

## Tests run here

- pgTAP, unmutated: `funding_f1_stips_fix2` 13/13, `funding_f1_stips_fix` 24/24, `funding_f1_stips` 77/77, `funding_f1_reads` 64/64.
- SQL mutants:
  - killed: G1, G2, G3 (no liveness), G4 (by abort) and G5;
  - survived: G3b and G3c (RR2-M1), and F4 (equivalent).
- Scenario checks, each rolled back: RR2-I1 in both orders.

## Not checked

- No e2e, whole unit suite, integration run, typecheck or lint (read only). For those I relied on the report: unit 9,858/9,858,
  integration 104/104, `submissions.spec.ts` 12/12.
