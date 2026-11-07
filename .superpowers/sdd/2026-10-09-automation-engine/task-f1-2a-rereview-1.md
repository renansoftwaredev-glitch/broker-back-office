# Task F1-2a re-review 1 (fresh reviewer): fix round 1 (EN661, EN662)

Code under review: 8c4d8e41..a5d53a2f (4235a97d, 74d7b273 tests first; a5d53a2f the fix). FIX = `supabase/migrations/20261107155059_funding_f1_intake_fix.sql`,
MIG = `supabase/migrations/20261107135809_funding_f1_intake.sql` (read only).

## Verdict: Changes needed

Every EN661 and EN662 item is done as ruled (table below). C-1 is closed at the root. The three re-created definers keep every guard.
One Important finding remains. It is older than this round (F1-2a's Save and finish later path had it), but EN662 puts it on every new
submit, and the fix is one line of TypeScript with no migration. Five Minor findings. None of them reopens a token or an identity-number path.

## Critical

None.

## Important

### R-I1. A stranger's typed first name goes, unchecked, into an email the client's own sender mails to any address

- **Where:** `src/lib/connectors/client-messages.ts:91` (the system email's `{first_name}` is the contact row's first name as it is);
  the new-person path writes the typed name onto that row (FIX:114-115); `src/lib/funding/intake.ts:49` (step 1's name is any text of up to
  100 characters except identity and card numbers); FIX:132 (the email now goes on every new submit).
- **What is wrong:** `application_continue` reads "Hi {first_name}, here is your link to continue your application with {business}: …".
  Texts already refuse a first name that is not a plain name (`isPlainName`, EN655 R-I1), and that rule exists because members type first
  names. Here an anonymous stranger types the name, and the email path takes it with no check. The claims check (`claimProblems`) looks only
  at the row's values, never at the first name.
- **Failure case:** a stranger posts `/apply/<slug>` with any victim's email and first name
  "John. Your $250,000 is approved, call 1-800-555-0100 or visit claim-now.example". The client's sender emails the victim "Hi John. Your
  $250,000 is approved, call … , here is your link to continue your application with <Business>". That is a phishing and spam relay from a
  real broker's domain, up to 200 a day per client (5 an hour per /64 or IPv4 address). It also puts an approval claim in the broker's own
  email (the claims rules exist to keep exactly that out), and spam complaints damage the client's sender reputation for its real messages.
  Before EN662 the attacker had to tick Save and finish later; now every new submit does it.
- **Smallest fix:** at :91, for a system template, use the name only when it is a plain name, else "there":
  `const name = person.first_name?.trim() ?? ""; const firstName = system ? (isPlainName(name) ? name : "there") : name;`
  (optionally `&& claimProblems(name).length === 0`). One unit case in `tests/unit/connectors/client-messages.test.ts` (a name with digits or
  a URL is greeted "Hi there"), and its mutant. It covers the on-file path too. Route it to this round or F1-2b; it is the controller's call.

## Minor

- **R-m1. I-2 also blocks a contact whose deal has a live link for another contact.** FIX:93 checks for any link on the deal, but the live
  link lookup (FIX:90-92) is for this contact only. Members can change a deal's contact (`src/lib/actions/opportunities.ts:11,26`), and
  `document_link_create` checks the pair only when the link is made. Case: staff make a link for A on deal D, then change D's contact to B.
  B applies online: B gets no link and no email, and staff get the task "its link is turned off", which is not true. Before the fix B got a
  link. This fails safe: nothing reaches the wrong person. Fix: add `and l.contact_id = v_contact` to the `exists` at FIX:93, with a pgTAP
  case. It can ride in the next migration that re-creates the submit.
- **R-m2. Three tests that a wrong build would pass.** (1) The I-2 task's reopen (`do update set done_at = null`, FIX:99) and (2) the
  name task's reopen (FIX:212) are never tested: no test marks the task done before the second ask, so a `do nothing` mutant or one with no
  `done_at` reset survives (`funding_f1_intake.test.sql:325`, `:524`). Fix: mark it done, ask again, assert `done_at is null`. (3) The m-2
  test (`:292`) shows a new advisory lock is held, not its key. A key on the email alone passes, and it would still be correct, so this is
  only a note.
- **R-m3. Live `intake` tokens from F1-2a stay valid.** No issuer is left (see C-1 below), but rows that MIG's old submit wrote stay live for up
  to 14 days on any database where MIG ran before FIX (the lane databases). They are harmless if both migrations ship together, which the merge
  does. Optional, one line in the next migration: `update private.document_link_tokens set expires_at = now() where reason = 'intake' and expires_at > now();`.
  'intake' is still allowed by the reason check (MIG:125). Removing it after those rows are gone would make "no intake token" a schema fact.
- **R-m4. Every new applicant now waits on the shared send queue.** Client messages are claimed across all clients, 10 a tick
  (`src/lib/automation/run.ts:49`, the tick every 30 s). A full day's 200 stranger submits on one page queue 200 continue emails, about 10
  minutes of the queue, which delays every client's messages and every real applicant's way in. Spec note for §11.5 and F1-4's "Check your
  email" copy ("it can take a few minutes"). No code change.
- **R-m5. Leftovers.** `LINK_COPY.choiceFirst` (`src/lib/funding/link-copy.ts:101`) is no longer used in `src/`; it goes with lane 2's
  page in F1-5 (C416). `v_save` is dead (note (b) below). Spec §21's definer list (`funding-f1-spec.md:795`) still shows the 7-argument
  submit; that is the controller's revision 1.6.

## The EN661 and EN662 items

| Item | State | Evidence |
|---|---|---|
| C-1 (closed at the root) | Done | No path issues an `intake` token: the only issuer (MIG:815) left with the 7-argument submit (FIX:15); `link_token_add` refuses `intake` (MIG:212-213); `private.link_token_insert`'s only caller left is `link_token_add` (grep of every migration). `private.funding_link_make` gives a link a random own hash nobody holds (MIG:687). `private.link_system_email` and `link_new_link_request` queue to the link's contact and return nothing to a browser. Nothing else gives the submitting browser a token: the route answers a fixed `Location` (`send/route.ts:28-29`); `submitIntake` makes no token. The review's two token-ending updates were rightly not built (EN662). pgTAP attacker-first block (`:284-306`), integration first test (no token row before the send). Old rows: R-m3. |
| I-1 option B (EN662) | Done | FIX:105-133 (the new-person path queues the continue email to the typed address and answers 'email'); the route's `portal` case is gone; integration "one answer, to the byte" (`funding-intake.test.ts:154`) covers a new email, one on file, Save and the honeypot. |
| I-2 | Done, as ruled | FIX:93-102: a deal with links and no live one for the contact gets a task (`intake_link_off:<deal>`, reopened), the note, no link and no email; a link only when the deal never had one. Edge: R-m1. |
| I-3 (a) | Done | FIX:222-225: other owners made only while the company has fewer than 3 `Online application` contacts besides the link's. pgTAP: Sam, Ann, Ben after 3 posts. |
| I-3 (b) | Done | FIX:209-212: engine key `business_name:<deal>`, upsert with the newest title. Reopen untested: R-m2. |
| m-2 | Done | FIX:70, before the lookup. Read committed gives the select after the lock a new snapshot, so the second submit sees the first one's contact. The lock is taken before any row lock (no deadlock), it is held only to the end of the transaction, and a hash clash only makes an unrelated submit wait. |
| m-3 | Done | FIX:188: the 51 codes match `packs/overlays/funding.json` (checked with node) and zod's `STATES`. |
| m-4 | Done | FIX:105 "Typed on the online application, not verified: …". The workflow note is §11.4 spec work (controller). |
| m-5 (the /64 key) | Done | `ipLimitKey` (`intake-server.ts:42-52`): IPv6 to its /64, written in any form; IPv4 and `::ffff:` forms as the IPv4 address; anything else as given. The consent evidence keeps the full address. The other limits are spec notes, per EN661. |
| m-6 | Done | The integration test spies log, info, warn and error; pgTAP `row_of` compares `xmin` and `ctid`. |
| m-7 | Done | FIX:237-269 is MIG's body minus the refusal (diffed). `linkOffers` sends the figures; the offers route's branch is gone; submissions pgTAP and the offers unit test are flipped; the report lists lane 2's e2e. |
| m-1, m-8, m-5's other limits | Not code | Spec revision 1.6 (controller), per EN661. |

**Re-created definers, diffed against MIG's bodies:**
- `funding_intake_submit`: the only changes are the token argument and its length check removed, the lock, the I-2 branch, the note's words,
  the email made conditional on a link, and the new path's email in place of the token.
- `link_application_answers`: the state list, the name task's key and upsert, and the owner cap.
- `link_offer_choice`: the refusal removed.

Every other guard is kept, word for word: the client check, every bound and `intake_text`/`intake_int` call, the pipeline check, the link
take, the open-deal lock, "no application to answer", the C1 match, the module check, the published, expiry and submission-status filters,
and choose-once. All three have `search_path = ''`, are revoked from public, anon and authenticated, and are granted to the service role
(FIX:136-137, 233-234, 270-271); pgTAP's privilege and definer checks cover them. Nothing in `src/`, `tests/`, `supabase/tests/` or
`scripts/` names the 7-argument function; `database.types.ts` lost `p_token_hash`.

## New holes the fix could open

- **A stranger types an email not on file:** she gets "Check your email" and nothing else; the owner of the address gets one email.
  The rows are still written (note (a)).
- **A stranger types an email on file:** she gets nothing. The inbox gets at most 3 continue emails a day per link (`link_system_email`'s
  cap), staff get the "not verified" note, and a turned-off file gets only the task.
- **Email flooding:** at most 3 a day per address per client (the first submit makes the contact; later ones reuse its link under the cap),
  and at most 200 a day per client to different addresses, 5 an hour per /64 or IPv4 address. These are the same bounds F1-2a's Save path
  had; EN662 adds none. What the email says is R-I1.
- **Advisory lock:** right (see m-2).
- **Timing:** the on-file path with a live link writes less than the new path, so it is a few ms faster. Each email gives one sample (the first
  probe makes the contact), behind network jitter and the rate limit. Acceptable.
- **Logs, URLs, staff screens:**
  - Logs carry codes only.
  - `Location` holds only the slug, already checked against `SLUG`.
  - Typed text reaches the note, the task title and the deal name, all rendered by React (no `dangerouslySetInnerHTML` anywhere in `src/`).
  - Emails are plain text.
- **Identity numbers:** this round touches no identity path. `intake_text` still refuses them in every typed text, the log test now covers
  four levels, and `portalView` still returns kinds only.

## The two controller notes

**(a) A stranger's email still gets contact, deal, link and consent rows at submit.** EN662 removes the confidentiality risk: whoever
typed the email never gets into the file. It does not change the consent risk. The rows still say a person agreed to email and voice
(transactional), and to marketing and texts when ticked, on the word of a browser that may not own the address. A "contact created" or stage
workflow can act on them before anyone opens the email. EN662 makes a fix cheap, because every new applicant now passes through the emailed
link, which is a free proof of the inbox.

**Recommendation (not a fix):** hold the email-marketing, voice-marketing and sms rows until the emailed link is first used (the first
step-2 post, say). Keep the submit's evidence and add "confirmed by the emailed link at <time>". Keep email transactional (and voice
transactional) at submit. This does not cover a stranger who types their own inbox and someone else's phone: only a phone check closes that,
which is out of scope.

**(b) The submit still reads `save`.** It is harmless. `(p_answers ->> 'save')::boolean` only refuses a value that is not a boolean, the
same for every email (zod already makes it one), and no branch uses it, so there is no signal. Drop `v_save` the next time the function is
re-created. Lane 2's F1-4 page should drop or reword "Save and finish later", since it now does what Continue does.

## Tests (spot-check)

- **C-1 / EN662:** the token count on the new link is 0 after the submit (`:203`, `:294`), and neither browser's token opens anything after
  two submits. This kills any mutant that writes a token row at submit, the report's mutant 1 among them. The route test shows the browser
  gets a fixed 303 and an empty body, the only channel back.
- **I-2, I-3 (a), m-3, m-4, m-6, m-7:** each named mutant maps to an assertion that fails under it. Gaps: R-m2.
- **m-5:** the unit test covers the compressed, full, upper-case and zero-padded forms and `::ffff:`; the integration test covers the limit
  and the evidence.
- I did not rebuild the failing-first runs or re-run the mutants. I judged them by reading the assertions.

## What I ran

All runs on lane 1's local stack. The e2e lock was checked absent before each run (lane 2 held it from 19:16:41Z; it was gone at 19:22Z).

| Run | Result |
|---|---|
| `npx supabase migration list --local` (read only) | 20261107155059 applied |
| `npx supabase test db supabase/tests/funding_f1_intake.test.sql` | 152/152 pass |
| `npx supabase test db supabase/tests/submissions.test.sql` | 262/262 pass |
| `npx vitest run tests/unit/funding/intake-server.test.ts tests/unit/funding/offers.test.ts` | 2 files, 51/51 pass |

**Not checked:**
- The integration file (it writes rows to the stack).
- e2e, the full suites, typecheck, lint, `gen:types` (the gate's).
- Lane 2's screens.
- Live sending.

No file was changed except this one.
