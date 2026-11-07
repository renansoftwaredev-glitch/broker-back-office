# Task F1-2a re-review 2 (fresh reviewer): fix round 2 (EN665)

Code under review: a5d53a2f..337b03c1 (13b8d5fc tests first; 337b03c1 the fix). FIX2 = `supabase/migrations/20261107193227_funding_f1_intake_fix_2.sql`,
FIX = `20261107155059_funding_f1_intake_fix.sql`, MIG = `20261107135809_funding_f1_intake.sql` (both read only).

## Verdict: Changes needed

Every EN665 item is built as ruled (table below), and the three re-created functions keep every guard. One Important hole is left in the
held-consent design: the boxes a stranger ticked are confirmed by the inbox owner's step 2, even when the owner applied herself and left
them unticked. The fix is one statement in the submit, plus one pgTAP case. Three Minor findings. No token or identity-number path is
reopened.

## Critical

None.

## Important

### R2-I1. A stranger's ticked boxes ride on the inbox owner's later step 2

- **Where:** FIX2:85-118 (the on-file path keeps the boxes only in the deal note, :110-112, and leaves the held rows as they are);
  FIX2:95-97 (the continue email reuses the file's live link, the one the held rows are on); FIX2:243-252 (step 2 confirms whatever is
  held on that link).
- **What is wrong:** held rows are written once, by the first submit that makes the contact. Every later submit of the same email takes the
  on-file path, where its boxes are only noted. So the boxes step 2 confirms are the first submitter's, not the person's who posts step 2.
- **Failure case:** a stranger (a lead seller, say) posts `/apply/<slug>` with Vera's email, a phone he picks, and both optional boxes
  ticked. Held: email marketing, voice marketing, sms transactional. Vera then applies herself on the same page and ticks neither box. Her
  submit takes the on-file path: the deal note gets her name and phone and no box words (she ticked none), nothing changes on the held
  rows, and she gets the continue email for the same link. She posts step 2. The confirm writes email and voice marketing granted, and texts
  granted to the phone the stranger typed, each with "confirmed by the emailed link". EN665's reason was that "a stranger cannot sign
  someone else up for funding marketing or texts"; here he can, and against Vera's own unticked form. The same happens to one person who
  submits twice with fewer boxes the second time (R-m4: the email can take ~10 minutes, so a second submit is likely).
- **Smallest fix:** on the on-file path (after FIX2:85), drop each held box this submit did not tick, so a box survives only while every
  submit ticked it:
  ```sql
  delete from private.funding_intake_held_consents h
  where h.client_id = c.id and h.contact_id = v_contact
    and not (case when h.channel = 'sms' then v_texts else v_marketing end);
  ```
  It touches no other contact (only new persons have held rows), adds nothing (a later submit can only shrink what is held), and keeps the
  one answer. One pgTAP case: submit with both boxes, submit again with none, post step 2, then no marketing or sms row and nothing held;
  its mutant (no delete) must fail.
- **Left after the fix (route, not this round):** if Vera never applies herself and simply continues the stranger's email, her step 2 still
  confirms his boxes, because step 2 never shows them. Closing that needs F1-4's step 2 (C417) to show "On step 1 you asked for: ..." with
  each box, or to post the boxes so the confirm writes only those. Phone ownership stays out of scope, as ruled.

## Minor

- **R2-m1. Two confirm guards no test would miss.**
  - (1) Nothing posts step 3 before step 2, so a mutant that confirms on step 3 too (the block moved above FIX2:177) survives.
  - (2) No test changes a link's contact, so a mutant that drops `h.contact_id = v_link.contact_id` (FIX2:245) survives. Members can
    update `document_links.contact_id` (table-level update grant, checked in the catalog), so the guard matters.
  - Fix: one case each. Post step 3 first and assert nothing is confirmed. Point a link with held rows at another contact (and its deal)
    and post step 2: nothing confirmed for either contact.
- **R2-m2. The held boxes are invisible to staff and to the person.**
  - The consent loader reads `consents` only (`src/lib/data/funding-consents.ts:31`), and no member can read the held table. The new
    path writes no note (FIX2:120-141), unlike the on-file path (:110-112). So until step 2 the card and the §20 deal-page line say
    "has not agreed to texts", with nothing to show the applicant ticked it. That is true of what is in force, but the held state is hidden.
  - The portal cannot show the held ticks either. If the person saves Email and text preferences before step 2 as the page shows them
    (off), `link_preferences_set` (MIG:1096-1101) writes two revoked rows, and the confirm then rightly skips both. Her step 1 ticks are
    gone without her knowing.
  - Smallest fix: one deal note on the new path, as the on-file one, e.g. "Ticked on the online application, recorded once the applicant
    posts step 2 from the emailed link: texts; other funding options." Lane 2's preferences page (F1-4/F1-5) and F1-7's card should say
    the same. This is the controller's call.
- **R2-m3. The confirmation does not record who confirmed.** The written row keeps the submit's IP and browser and adds "confirmed by the
  emailed link at <time> (step 2 answers posted)" (FIX2:249). The step-2 request's own IP and browser are not passed to
  `link_application_answers`, so the record cannot show that a different device confirmed. This is as ruled ("the submit's evidence plus
  when and how"). Optional: the answers route passes IP and user agent, as the submit does, and the confirm adds them.

## The EN665 items

| Item | State | Evidence |
|---|---|---|
| R-I1 | Done | `client-messages.ts:93-95`: a system email greets `isPlainName(name) ? name : "there"`. The system templates carry only {first_name}, {business} and {link} (`templates.ts:47-56`). {business} is the client's own name and {link} is the token the send makes. `link_system_email` queues no values (MIG:568-571), and a row value cannot reach a system template: its three placeholders are filled from the records last. The address goes alone (`email.send` `to` is the address). Unit case (four bad names say "Hi there"; "María José" is greeted on `link_new`) and its mutant (`name \|\| "there"`) killed. Residue (no finding): a plain name can still be three letter words, e.g. "Funds Approved Today", but it can carry no digit, URL, dot or `$`, so no callback number or link. |
| R-m1 | Done | FIX2:99 adds `and l.contact_id = v_contact`. pgTAP "Vic": a deal whose only link is Ace's gives Vic his own link and the continue email, and no "turned off" task. |
| R-m2 | Done | The Tia task is closed, then the second ask runs: `done_at` is null. The name task is closed, then step 2 is posted again: reopened. The lock key is read in `pg_locks` (classid/objid = the hash of `funding_intake:<client>:<email>`, objsubid 1), and a second submit of the same email adds no lock. Mutants 8-11 are killed. The test reads the key; it does not run two sessions, and that is enough. |
| R-m5 | Done | `v_save` is gone (diff). Dropping it removes a 22P02 for a non-boolean `save`, which zod already rules out. `LINK_COPY.choiceFirst` and §21 are left as R-m5 said (F1-5, revision 1.6). |
| Note (a) | Done as ruled; hole R2-I1 | FIX2:130-137: at submit only email and voice transactional are written, and the three optional boxes are held with the submit's evidence. FIX2:243-252: the first step 2 through the link deletes and writes them with "confirmed by the emailed link at <UTC> (step 2 answers posted)", and skips a box with a later choice on file. Step 3 returns before the confirm (FIX2:177-190). The held table: schema `private` (no usage for API roles; PostgREST serves `public` only), its ACL `postgres` only (catalog checked), with the API roles' select tested. Never posting step 2 means no marketing and no texts: the 30-day trim (FIX2:267) removes the boxes. |

## Re-created functions, diffed against their previous bodies

- **`funding_intake_submit`** (vs FIX): `create` to `create or replace`; `v_save` removed; R-m1's `l.contact_id = v_contact`; the values
  list split into the two transactional rows plus the held insert, with the same `where x.given`. Everything else is word for word: the
  client check, `jsonb_typeof`, form version and SHA length, every `intake_text`/`intake_int` bound, email and phone checks, the pipeline
  check, the lock, the C1 lookup and order, I-2's task and reopen, the note, the conditional email, the audit, the one answer 'email'.
- **`link_application_answers`** (vs FIX): only the confirm block is added, after the owners loop. The step check, "no application to
  answer", the open-deal lock with the contact match, step 3's bounds, step 2's bounds and state list, the company rule, the name task and
  the owner cap are all unchanged.
- **`private.funding_intake_trim`** (vs MIG): one delete added. It is still `language sql`, not a definer, and revoked from every API role
  including service_role. The cron job (MIG:1178) is kept by `create or replace`.
- All three have `search_path = ''` (catalog: `proconfig`). The two public ones are definers, executable by `postgres` and `service_role`
  only (catalog: `proacl`).

## The held-consent design, point by point

| Question | Answer |
|---|---|
| Who reads the held table | Only `postgres`: the definers and the trim. The ACL holds `postgres` only; `private` gives API roles no usage; PostgREST exposes `public` and `graphql_public`. RLS is off, as on F1-2a's other private tables (`document_link_tokens`, `funding_intake_hits`); no gap while no grant exists. |
| A stranger's link confirming another contact's rows | No. The delete is keyed on the client, the taken link (its token) and the link's contact (FIX2:245); the victim case in pgTAP shows another file's step 2 leaves them. |
| A staff link or token confirming | No staff path holds a token for the online-application link: staff links are new links (`document_link_create` then `issueDocumentLink`), offers reuse the deal's open link without a token (`offers.ts:56-57`), and `link_token_add` is called only by the system send (`client-messages.ts:84`). A staff link has another id, so it confirms nothing. Staff can record consent on the card anyway, so this does not matter. |
| A later opt-out or portal choice overwritten | No for every row written after the submit: the unsubscribe link, STOP, the staff opt-outs and the portal all write `captured_at = now()`, which is at or after the held row's `created_at`. Members can backdate a row (only the 5-minute future cap exists), but no screen does. The portal's "other funding options by email" covers email marketing only, so voice marketing is still confirmed after it (the Pia case); that is the spec (§7, §13.2) and the same end state as before this round. |
| Step 3 before step 2 | Step 3 returns before the confirm, so it confirms nothing (untested: R2-m1). |
| Contact, deal or link deleted or merged | Contact or link deleted: the rows cascade (both foreign keys). Deal deleted: the link's deal goes null, step 2 fails "no open file", and the rows go with the trim. Close my file and the sweep revoke the link: the same. There is no contact merge. A link pointed at another contact confirms nothing (R2-m1 (2)). |
| The consent loader and card | They show what is in force, truthfully, but hide that boxes wait (R2-m2). After step 2 the source reads "online application", since = the confirm time, and the evidence says how it was confirmed. |
| Readers of consents that now arrive later | The send gate reads the newest row at send time. With no row, marketing and any text are blocked `NO_CONSENT` (text falls back to email); email transactional is still written at submit, so the system emails and transactional emails go. `scheduled_on_consent` fires on revokes only. Workflow conditions (`conditions.ts`) read voice consent at run time, and voice transactional is still written at submit. No trigger or workflow event fires on a consent insert. The integration test reads the transactional row's evidence only. |
| Concurrency | Two step-2 posts are serialized by the deal's `for update` lock; the second finds nothing held. A trim racing a confirm deletes once. |

## Tests (spot-check)

- **The failing-first claims match the assertions.** At 9064a5ce the new pgTAP checks fail for the reasons named: no held table, the five
  rows at submit, R-m1's task. The R-m2 guards pass before and after, which is right, since they exist for the mutants.
- **Mutants 1-11 and the TS mutant each map to an assertion that fails under them.** I read the assertions; I did not re-run the mutants.
- **The test runs in one transaction, so `now()` never moves.** The Pia case's portal rows and her held rows have the same time, which
  kills a strict `>` mutant but cannot tell `>=` from no time check at all. That is acceptable, because a new contact has no earlier row.
- **Gaps:** R2-m1, and R2-I1's case.

## What I ran

All runs on lane 1's local stack. The e2e lock was checked before each run.

Lane 2's F1-7 gate held the lock from 20:19:15Z; the runs started after it was gone.

| Run | Result |
|---|---|
| `npx supabase test db supabase/tests/funding_f1_intake.test.sql` (21:09:18Z) | 172/172 pass |
| `npx vitest run tests/unit/connectors/client-messages.test.ts` (21:09:57Z) | 1 file, 15/15 pass |

**Read-only catalog queries** (`docker exec ... psql`, selects only): the held table's ACL and grants; RLS on that table; the schema ACL;
the three functions' `prosecdef`, `proconfig` and `proacl`; the newest applied migration (20261107193227); the column update grants on
`document_links` for `authenticated`.

**Not checked:**
- The integration file (it writes rows) and e2e.
- The full suites, typecheck, lint and gen:types (the gate's).
- Lane 2's pages: step 2, preferences, the card.
- I did not re-run the mutants or rebuild the failing-first run.

No file was changed except this one.
