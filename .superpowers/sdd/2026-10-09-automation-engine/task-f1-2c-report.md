# Task F1-2c report: Funding HQ reads (lane 1)

**Lane 1**, `C:\Users\Renan\Desktop\AI CRM Platform Automations`, local `feat/automation-engine`. Base d200fa47 (origin feat 44c745f7 plus
the controller's ledger commit). Backup `origin/feat/lane1-f1-2c` = 4f3d770b (new branch, pushed after the gate; no open failure).

## Commits

| Hash | Subject |
|---|---|
| 14460f60 | test(funding): F1-2c failing first: Funding HQ's reads and the phase map's SQL twin |
| 4f3d770b | feat(funding): F1-2c Funding HQ reads: the route by phase, the money by month, the lender scorecard; the phase map's SQL twin |

Package: `task-f1-2c-package.diff` (`git diff d200fa47..HEAD`, excluding `.superpowers` and `.claude`): 8 files, +1,363 -2.

## The migration (`20261108125618_funding_f1_hq.sql`, made with `npx supabase migration new`, sorts after feat's newest 20261108091750)

All new; nothing re-created; no table, column, index or table grant changed.

| Function | What |
|---|---|
| `private.funding_phase(p_pipeline text, p_stage text) returns text` | (a) `language sql immutable`, `search_path ''`; a `case` over both pipelines, the twin of `PHASE_STAGES`. Lost stages, a stage the map does not name, another pipeline and nulls give null. |
| `private.funding_custom_cents(jsonb, text)`, `private.funding_custom_date(jsonb, text)` | A deal's custom field as cents (a JSON number that is a whole bigint) or a `YYYY-MM-DD` date, else null: the rules `funding_files` already reads `funded_amount` and `funded_on` by. |
| `private.funding_hq_client(p_client_id) returns public.clients` | The one door of the three reads: `require_client_access` (42501, MFA included), the funding pack (22023 "not a funding client"), `require_module(…, 'lender_hub')` (PL001). |
| `private.funding_hq_period(p_from date, p_to date)` | 22023 unless both dates are given, finite, in order and at most 3,660 days apart (ten years [A]: `generate_series` over the months must never run over an endless range). |
| `public.funding_hq_route(p_client_id bigint, p_owner uuid default null) returns jsonb` | (b) plpgsql stable **definer**, `search_path ''`; revoked from public and anon, granted to authenticated. Keys below. |
| `public.funding_hq_money(p_client_id bigint, p_from date, p_to date) returns jsonb` | (c) the same form; after the client and the period, CR007 unless `p_client_id in (select private.money_client_ids())`. |
| `public.funding_scorecard(p_client_id bigint, p_from date, p_to date) returns jsonb` | (d) the same form; the money keys only with the money grant. |

The private helpers are revoked from public, anon, authenticated and service_role (pgTAP checks every one, and their empty search_path).

**The route's keys** (`hq.ts` `HqRoute` types them):
- `today`, `money` (the caller holds the money grant).
- `open {files, asked_cents}`: every open deal (`status = 'open'`) of the client's two funding pipelines; asked is `amount_requested`, a figure that is no whole number of cents counts nothing.
- `phases`: the six in order, each `{phase, files, asked_cents, stages [{key, name, files}], stuck, oldest_days}`. A stage's phase is `funding_phase`, else the phase of the nearest named stage before it in the pipeline (position, id), else Apply: `fileStagePhase`'s rule for an open stage, so a client's own stage never drops a file from the count. `stages` lists only the stages holding files, by position. `stuck`: more than 7 days in the stage (`STUCK_STAGE_DAYS`), from `opportunities.stage_entered_at` on the client's calendar; `oldest_days`: the most days any file of the phase has sat in its stage (null with none).
- `funded_month {files, cents}`: won funding deals whose `funded_on` is in the client's current month; `cents` only for money holders.
- `stuck {files, oldest {opportunity_id, name, stage, phase, days}}` (oldest: most days, then lowest id).
- `late_commissions {files, newest {opportunity_id, name, lender, cents, due_on, late_on}}`, **money holders only** (the key is absent for others): not received, an amount stated, the late date past (`payoutState`'s late); newest by late date.
- `needs {new_applications, message_fallbacks, broker_address_missing, renewals}`: open files in New Application with a link whose `source = 'online_application'`; client messages with `status = 'task'` whose task is not done; no broker profile address with a non-space character; won funding deals whose `renewal_check_on` is past or within 30 days [A], soonest first, each with the lender of its newest funded submission (or null). **No registrations item, no state deadline.**
- `p_owner`: every part counts only that owner's deals (a message by its deal), except the broker address, which is the client's.

**The money's keys:** `months [{month (YYYY-MM), files, funded_cents, promised_cents, not_stated, paid_cents, late_files, late_cents, clawback_cents, not_due_cents}]`, one per month of the period (an empty month included), over the won funding deals funded in the period and each one's commission; `to_invoice {files, cents}`: those deals' fee lines still `to_invoice`.

**The scorecard's keys:** `lenders [{lender_id, name, status, sent, approved, median_days_to_decision, funded_files}]`, plus for money holders only `funded_cents, promised_cents, not_stated, paid_cents, late_files, late_cents, short_files, short_cents, clawback_cents` (absent, never null, for others). Every active or paused lender and any other one sent to in the period, by name. Counted over the submissions sent in the period on the client's calendar, withdrawn ones out (a packaged one has no sent time): approved = offer, accepted or funded; the median days from sent to decided over offer, accepted, funded and declined (1 decimal); funded files = the deals of its funded submissions; the commission columns = those deals' commissions **with that lender** (short: paid less than promised).

## Bar items

| Item | Where |
|---|---|
| (a) | `private.funding_phase`; `tests/fixtures/funding/phases.json` (both pipelines, every stage in the pack's order, lost ones `null`); `tests/unit/funding/phase-twin.test.ts` checks the fixture against `packs/overlays/funding.json`'s stages and kinds, `phases.ts` (`stagePhase` for every stage and every `PHASE_STAGES` entry; read-only import) and the pgTAP file's literal; `supabase/tests/funding_f1_hq.test.sql` checks `funding_phase` against that literal. `phases.ts` untouched (it already agrees with the fixture). |
| (b) | `public.funding_hq_route` above. |
| (c) | `public.funding_hq_money` above. |
| (d) | `public.funding_scorecard` above. |
| (e) | `src/lib/funding/hq.ts`: types `HqRoute`, `HqMoney`, `HqScorecard`; `hqRoute(db, clientId, owner?)`, `hqMoney(db, clientId, from, to)`, `hqScorecard(db, clientId, from, to)` take the caller's client (as `fundingFiles` does, so `hq.ts` still imports no server module; the e2e imports it); a failed read throws "Could not load …" and logs its code only. `hqNeeds(clientId, route)`: the needs-you cards (`AttentionItem`, one action each) in §17.2's order: the stuck file that has waited longest, the newest late commission (money only), each renewal check, the new online applications, the messages that fell back to a task, the missing business address (`FOOTER_MISSING`'s words). |
| (f) | Plans below; no index added. |
| (g) | Definers with `search_path ''`, explicit revoke and grant (pgTAP catalog cases); X (another agency) and M without MFA get 42501 from each read; staff without the money grant get CR007 from the money, and from the route and scorecard no key with dollars but `asked_cents` (pgTAP walks every key), no late commission, funded this month as a count; the integration file checks the same through the API. |

Database types: `src/lib/database.types.ts` gains only the three functions (+9 lines).

## The plans (bar f): 1,001 files

Measured on the pgTAP fixture: client B with 1,001 open and 1,001 funded files (each with a commission) among 102,028 deals and 21,007
commissions (a hundred background clients of 800 open and 200 funded deals each), after `analyze`; the game running (EN688).

**Deals by client, status and stage** (the route's open files, inside `funding_hq_route`, auto_explain on the real call):
```
CTE f -> Hash Join
  -> Index Scan using opportunities_stale_idx on opportunities o (actual rows=1001)   -- (client_id, stage_entered_at) where status = 'open'
  -> Hash -> Nested Loop -> Seq Scan on pipelines p (actual rows=1)
                         -> Bitmap Heap Scan on pipeline_stages s <- Bitmap Index Scan on pipeline_stages_pipeline_id_id_key
CTE w (won) -> Index Scan using opportunities_pipeline_idx on opportunities o_1 (actual rows=1001)
CTE lc (late) -> Index Scan using commissions_lender_idx on commissions m; Index Scan using opportunities_client_id_id_key
```
The pgTAP case explains the same shape (`o.client_id = B and o.status = 'open'` joined to the funding pipelines' stages):
```
Hash Join  (Hash Cond: o.stage_id = s.id)
  -> Index Scan using opportunities_stale_idx on opportunities o (Index Cond: client_id = B)
  -> Hash -> Nested Loop -> Seq Scan on pipelines p (Filter: key = ANY (...) AND client_id = B)
                         -> Bitmap Heap Scan on pipeline_stages s <- Bitmap Index Scan on pipeline_stages_pipeline_id_id_key
```
**Commissions by client and funded date** (the money read, real call; the pgTAP case gives the same plan):
```
CTE d -> Nested Loop -> Seq Scan on pipelines p (actual rows=1) -> Index Scan using opportunities_pipeline_idx on opportunities o (actual rows=1001)
mm -> Nested Loop -> CTE Scan on d -> Index Scan using commissions_client_deal_key on commissions m (loops=1001)
```
Both paths read deals and commissions through existing indexes, so by the bar's rule no index was added: the plan above is the "before"
and there is no "after". The only sequential scan left is on `pipelines` (one row a client here), which the planner rightly scans at that
size; it has `(client_id, key)` for when it grows. Timings on that fixture (no auto_explain, the game running): route 24-30 ms, money 26
ms; on client A's small file: route 2.6 ms, scorecard 2.0 ms.

**How the plan cases got here (recorded for the reviewer):**
- The first version asserted "no Seq Scan anywhere" and failed on the small `pipelines` and `pipeline_stages` tables; I narrowed the cases
  to "no Seq Scan on opportunities / commissions", what the bar names.
- At that time the background was twenty clients (32,026 deals, B 6% of them). In the gate's test:db run the deals case failed (test 42:
  `Seq Scan on opportunities`, client and status as a filter) and it failed alone right after; it passed alone 3 times later and 12 of 12
  through psql. The plan flipped with table and index bloat left by the earlier files' rolled-back rows and by analyze's sample: B's share
  was too large to make the index plan the clear winner. I made the background a hundred clients (102,028 deals, B 2%), and the cases now
  print the plan when they fail (`doesnt_match`). Since then: the file alone 3 of 3 and the whole gate set 3 of 3 (1,644 tests each).
  The real call's plan above was the index plan at both sizes.

## Tests (exact counts)

Gate (EN501): lock taken 15:12:17Z (noclobber, holder line) after lane 2 released it (it held it from 12:32Z), released 15:32:50Z. Ruling
EN688: run with the game open; a failure is rerun alone at once; one that passes alone is a load flake. No e2e run (no screen changed),
so no C420 screenshots to restore.
- **test:db**, every funding, money and lender pgTAP file (23 files: `funding_*`, `invoice_*`, `lender_hub_gate`, `lenders`,
  `partner_commissions`, `submissions`): first run **1,644 tests, 1 failed** (my test 42, above); after the fixture change **1,644 PASS**
  three times.
- **Whole unit suite**, once: **421 files, 9,810 tests: 9,805 passed, 5 failed**, all in lane 2's F1-3a files and all timeouts under load,
  each passing alone at once (load flakes):
  - `tests/unit/funding/statement-scan.test.ts`: 3 failed in the suite ("the file was changed after it was made" 5,015 ms; "a small file
    whose stream inflates to 512 MB is refused quickly" 12,567 ms; "where the worker cannot report its memory" 25,625 ms); alone **27 of 27
    passed**.
  - `tests/unit/scripts/statement-eval.test.ts`: 2 failed in the suite ("meets the bar on every fixture" 5,070 ms; "I7: an answer that
    obeys a hidden instruction" 5,003 ms); alone **15 of 15 passed**.
- **Integration** (`NODE_OPTIONS=--max-old-space-size=4096`): funding-hq-files, funding-hq-reads (new), funding-intake, funding-money,
  funding-signing, invoice-money, lenders: **7 files, 44 passed, 0 failed**.
- **Typecheck** (`.next` cleared): the first run failed on my own `phase-twin.test.ts` (an implicit any over `PHASE_STAGES`' readonly
  union); fixed with a typed alias, the second run (`.next` cleared again) **exit 0**. **Lint:** 0 errors, 2 warnings (the two untracked
  `.superpowers` mock files, as before); my files clean.
- **gen:types:** only my three functions (+9 lines); a second run after the gate shows the same 9 lines and nothing else.
- The migration was applied with `npx supabase migration up --local` on the lane 1 stack (no db reset); its later edits before the commit
  were re-applied with `create or replace` from the file.

**Failing first** (14460f60, before any implementation):
- pgTAP `funding_f1_hq.test.sql`: planned 43, ran 0 (`funding_hq_route` does not exist).
- Unit `hq-reads.test.ts`: 7 of 7 failed (`hqNeeds is not a function`, the reads missing). `phase-twin.test.ts`: 3 of 3 passed on the
  first run, because `phases.ts` and the new fixture already agree; its teeth are mutants T14–T16, and the SQL twin's failing first is
  the pgTAP file's.
- After the migration's first version: pgTAP 41 of 43 (the two plan cases above).
- `tests/integration/funding-hq-reads.test.ts` (3 tests) was written after the implementation, as the server-path check; with the owner
  filter dropped from `hqRoute` it fails 1 of 3.

**After:** pgTAP `funding_f1_hq` 43/43; unit `hq-reads` 7/7, `phase-twin` 3/3; integration `funding-hq-reads` 3/3.

The mutants below were run again on the final fixture (after the gate): SQL 48 of 48 killed, TypeScript and fixture 16 of 16.

## Mutants (one per rule; all killed)

SQL: the whole migration re-created (`create or replace`) with one change, then the pgTAP file, in one transaction that rolls back
(`C:\Users\Renan\AppData\Local\Temp\claude\1f33112691e2530b\98b76c45-fba0-492d-9fee-6bf3ea830129\scratchpad\f1-2c\mutants.py`). Failed of 43, as counted before the background grew (the rerun on the final fixture killed all 48 again):

| # | Mutant | Killed by |
|---|---|---|
| S1 | map: Closing in Offers | 2 (parity, phases) |
| S2 | no client access check | 4 |
| S3 | no funding pack check | 1 |
| S4 | no lender hub check | 3 |
| S5 | period: an end before the start passes | 2 |
| S6 | period: infinity passes | 1 |
| S7 | period: a null passes | 1 |
| S8 | period: no ten-year cap | 1 |
| S9 | money: no money-grant check | 1 |
| S10 | route: money for everyone | 2 |
| S11 | route: open files ignore the owner | 1 |
| S12 | route: funded files ignore the owner | 2 |
| S13 | route: late commissions ignore the owner | 1 |
| S14 | route: fallbacks ignore the owner | 1 |
| S15 | route: a stage the map does not name is always Apply | 1 |
| S16 | route: not only open files | 4 |
| S17 | route: 7 days is stuck | 2 |
| S18 | route: the newest stuck file as the oldest | 1 |
| S19 | route: funded this month means ever | 3 |
| S20 | route: a paid commission is late | 2 |
| S21 | route: an unstated commission is late | 1 |
| S22 | route: the oldest late commission as the newest | 1 |
| S23 | route: a staff link makes a new application | 1 |
| S24 | route: any stage holds new applications | 2 |
| S25 | route: a done task still counts | 1 |
| S26 | route: a sent message counts | 1 |
| S27 | route: a blank address is an address | 2 |
| S28 | route: every renewal date | 1 |
| S29 | route: open files' renewals | 1 |
| S30 | route: the renewal's lender from any submission | 2 |
| S31 | helper: a figure's bigint check dropped | errors (the run stops) |
| S32 | money: another pipeline's won deals | 1 |
| S33 | money: not stated counts every commission | 1 |
| S34 | money: not due includes the late | 1 |
| S35 | money: every fee line is to invoice | 1 |
| S36 | money: only months with files | 1 |
| S37 | card: money for everyone | 1 |
| S38 | card: withdrawn counted | 1 |
| S39 | card: packaged counted | 1 |
| S40 | card: a decline is an approval | 1 |
| S41 | card: the median over any decision time | 1 |
| S42 | card: a paid-in-full commission is short | 1 |
| S43 | card: every lender listed | 1 |
| S44 | card: another lender's commission credited | 1 |
| S45 | card: the period on UTC's calendar | 1 |
| S46 | grants: anon may read the route | 1 |
| S47 | grants: a private helper for members | 1 |
| S48 | route: no empty search_path | 1 |

Seven first runs survived, each dealt with before the commit: S31 changed only the guarded branch, so it now drops the guard; S32, S36,
S42, S44 and S45 are killed by fixture rows added for them (a won sales deal with funding figures, an empty first month, a commission paid
in full, a deal funded again with another lender, two submissions either side of the scorecard's first day on A's calendar); S39's rule,
`submitted_at is not null`, was redundant (a null never falls in the period) and was dropped, so S39 now counts a packaged one by its
packaged time. `due_on is not null` beside `late_on < today` was dropped the same way (Mark funded sets the late date only with the due
date).

TypeScript and the fixture (the file changed, the unit file run, the file restored, `C:\Users\Renan\AppData\Local\Temp\claude\1f33112691e2530b\98b76c45-fba0-492d-9fee-6bf3ea830129\scratchpad\f1-2c\ts_mutants.py`):

| # | Mutant | Killed by |
|---|---|---|
| T1 | the owner is not sent | hq-reads (1 of 7) |
| T2 | the money period swapped | hq-reads (1) |
| T3 | a failed read answers its data | hq-reads (1) |
| T4 | the error's message logged | hq-reads (1) |
| T5 | one stuck file says "the longest of 1" | hq-reads (1) |
| T6 | the late card without "N more are late" | hq-reads (1) |
| T7 | late since the late date itself | hq-reads (2) |
| T8 | a renewal due today reads "was due" | hq-reads (1) |
| T9 | the renewal's lender dropped | hq-reads (1) |
| T10 | no new-applications card | hq-reads (2) |
| T11 | one message in the plural | hq-reads (1) |
| T12 | the address card always | hq-reads (2) |
| T13 | the late card never shown | hq-reads (2) |
| T14 | the fixture's map drifts (Closing in Offers) | phase-twin (2 of 3) |
| T15 | the fixture loses Did not finish | phase-twin (2) |
| T16 | the pgTAP literal drifts | phase-twin (1) |

## Choices (each tested)

1. **All three reads need the lender hub (PL001).** The brief names it for the route. The money and the scorecard read commissions,
   submissions and lenders, the lender hub's tables whose restrictive policy a definer does not meet, so they repeat the check rather than
   show those rows to a plan without the hub.
2. **Funded dollars are money.** The route gives funded this month in dollars only to money holders (the brief), so the scorecard's funded
   amount is a money key too, absent for others with the commission columns. The brief's (d) names only the commission columns, and today's
   HQ page shows funded amounts to every member (its funded list and tiles): see concern 2.
3. **Stuck is the stage rule:** more than 7 days in the current stage (`stage_entered_at`, the stage clock only a stage change moves), so
   "9 days in Documents" is days in Docs Needed, not in the phase. The other stuck reasons (no decision, documents late, a stip overdue, an
   offer expiring) stay in `stuckReasons` over `funding_files` for the page's existing lines.
4. **The owner filter covers every file-based part, the late commission included** (the brief: "p_owner filters to one owner's files"); the
   money read and the scorecard take no owner, so "money stays client-wide" (§17.2 item 1) holds there.
5. **A stage the map does not name** takes the nearest named stage's phase before it, else Apply (fileStagePhase), so "every open file" holds
   for a client's own stages; a lost stage is never open.
6. **The renewal's lender** is the newest funded submission's (a declined later one does not name it); null with none.
7. **Needs-you kinds** reuse existing `AttentionKind`s (`funding_stuck`, `payment_problem`, `renewal_due`, `overdue_work`, `upkeep`), since
   `src/lib/hq/attention.ts` is in neither lane's list; F1-9 may want kinds of its own.
8. **Words built here:** only the needs-you cards. The headline sentence and each phase's line ("3 new, 2 pre-qualified") are F1-9's to word
   from the route's data (the HQ components are lane 2's).

## Concerns

1. **A plan without the lender hub has no HQ route.** Today's HQ page serves such a funding client with fewer panels; with these reads
   F1-9 must call the route, money and scorecard only when the plan holds the hub, or the controller may want the route to answer without
   the hub's parts. A ruling, if wanted, before F1-9.
2. **Funded dollars to members without the money grant:** hidden by the route (as the brief and §17.2 say) and the scorecard (choice 2),
   while today's HQ page shows funded amounts to everyone. Whichever way the controller rules, the two should agree.
3. The brief cites "§16 (Funding HQ)"; in revision 1.7 Funding HQ is §17.2 (§16 is the statement reader). I read §17.2.
4. §17.2 item 3 lists "today's state deadlines" among the needs-you items and §23's F1-2c row lists "registrations": both left out
   (memory funding-no-state-rules, as the brief says).
5. The 30-day renewal window and the ten-year period cap are [A] values in SQL; no TypeScript threshold reads them.

## Fix round 1 (EN690)

A fresh implementer (the first one's chat is closed), lane 1, local `feat/automation-engine` from aa1c3c8c. Backup
`origin/feat/lane1-f1-2c` fast-forwarded 4f3d770b..c27cbd87 after the gate (no force). Package: `task-f1-2c-package-fix-1.diff`
(`git diff 4f3d770b..HEAD`, `.superpowers` and `.claude` excluded): 5 files, +437 -49.

| Hash | Subject |
|---|---|
| ac5f9e98 | test(funding): F1-2c fix round 1 failing first: every stuck reason, renewal window, client-calendar clocks |
| c27cbd87 | fix(funding): F1-2c fix round 1: the route counts every stuck reason, caps old renewal checks |

**The migration.** `20261108160327_funding_f1_hq_fix.sql` (from `npx supabase migration new funding_f1_hq_fix`; sorts after every existing
one; 20261108125618 untouched). It re-creates only `public.funding_hq_route` (`create or replace`) from its committed body with every guard
kept: `private.funding_hq_client` (access with MFA, the funding pack, the lender hub), the money grant on `funded_month.cents` and
`late_commissions` (absent, not null, without it), the owner filter, security definer, `search_path ''`, revoke from public and anon and
grant to authenticated (restated). The money read and the scorecard are unchanged. `database.types.ts`: no change (same signature;
gen:types after the db reset gives an empty diff).

### Each finding

- **I1, closed (option a).** The route's open files now carry `stuckReasons`' five rules, in its order, as `reasons`: `stage` (more than 7
  days in the stage: the route's clock `opportunities.stage_entered_at` on the client's calendar, as before), `no_decision` (not decided
  and `now()` past the follow-up time), `documents` (documents requested, not complete, the link more than 7 days old on the client's
  calendar), `stip` (a lender condition overdue), `offer_expiring` (not chosen, an offer expiring 0 to 2 days from today). The inputs
  besides the stage clock are `public.funding_files(p_client_id)`'s columns, the rows `stuckReasons` reads (security invoker: inside the
  definer it reads the one client already checked). Each phase's `stuck`, `stuck.files` and `stuck.oldest` count a file with any reason;
  `oldest` stays the stuck file with the most days in its stage (then the lowest id) and now also gives its `reasons`.
  - Why `reasons` on `oldest` (an addition the ruling did not name): without it the needs-you card of a file stuck only by no decision
    reads "2 days in Submitted.", which does not say why it needs you. `hqNeeds` now words each reason ("No lender decision after the
    follow-up time", "Documents incomplete more than 7 days after the link", "A lender condition is overdue", "An offer expires within 2
    days and the client has not chosen"; the stage reason stays "9 days in Docs Needed") and ends "N more files are stuck." when there are
    others (it said "the longest of N stuck files", which fits only the stage reason).
  - The stage clock: the route keeps `stage_entered_at`; `funding_files.entered_stage_at` is the newest stage_change activity. They are
    equal in use (the keep-trigger moves the clock on every stage change, `move_opportunity` writes the activity, the backfill set the
    clock from the activities); the parity test sets both.
  - pgTAP: four files each stuck by one other reason only, each alone in its phase's stuck count: Submitted (no decision, Lenders), New
    staff (documents, Apply; its link made at 23:30 eight days back on A's calendar, 7 days on UTC's), Closing (a condition overdue,
    Funded), Personal deciding (an offer expiring in 2 days, Offers); one case each on `phases[].stuck` and `stuck.files` (6). A case with
    no file over 7 days in its stage (S's files, Docs stuck moved to 3 days): the oldest is Submitted with `["no_decision"]`. Three edges
    that are not stuck: a link exactly 7 days old (Docs seven), an unanswered offer in 3 days (Matching), an unanswered offer expiring
    tomorrow beside one the client accepted (Accepted).
  - Parity (`tests/integration/funding-hq-reads.test.ts`, new test): a second client in New York time with ten open files, one stuck by
    each rule only and five edges that are not (7 days in the stage, documents 7 days after the link, an offer in 3 days, an offer beside
    an accepted one, a calm file), each stage clock equal to its stage_change activity. Through the API as the page reads: `stuckReasons`
    over `fundingFiles`' rows finds exactly the five, and the route's `stuck.files`, each phase's `stuck` and `stuck.oldest` (id, name,
    stage, phase, days, reasons) equal what TypeScript computes from the same rows.
- **M1, closed.** `needs.renewals` lists checks from 90 days back [A] to 30 days ahead, soonest first; the new `needs.renewals_older`
  counts the checks more than 90 days back. `hqNeeds`: one card per renewal while there are at most 3 and none older; otherwise one card
  ("N renewal checks", "2 past due and 3 due within 30 days.", a part with none left out; action "See the renewals" to
  `/clients/{id}/funding#renewals`). pgTAP: a check 90 days back is listed and one 91 days back only counted (the route and the owner
  filter). Unit: 3 give three cards; 4 give the summary; 1 listed plus 2 older give the summary; only older ones read "5 past due."; all
  ahead read "4 due within 30 days."; the summary's words pass the claims check.
- **M2, closed (the comment option).** Above the two plan cases: they explain hand-written queries of the reads' shape, so they only guard
  the indexes; the real check is the auto_explain of the real calls under "The plans" above (no index changed in this round).
- **M3, closed.** Review stuck's clock is 23:30 eight days back and Docs seven's 00:30 seven days back on A's calendar; a case reads them
  through M's route (Docs seven alone in Documents, Review stuck alone in Review): 7 days not stuck, 8 days stuck. The route's `today` is
  also checked with A's zone set to Pacific/Kiritimati (UTC+14) and then Etc/GMT+12 (UTC-12), then restored: between them they differ from
  UTC's date at every hour, so a route reading today on UTC's calendar fails at any hour of the run. Both route time-zone mutants (R14,
  R15) are below, killed.

### Failing first (ac5f9e98, against the committed route)

- pgTAP `funding_f1_hq.test.sql`: planned 51 (was 43), **39 passed, 12 failed** (22, 24-28, 30-34, 41: the stuck counts and reasons, the
  renewal window, `renewals_older`). The M3 clock and today cases passed first, since the committed route already reads the client's
  calendar; their teeth are R14 and R15.
- Unit `hq-reads.test.ts`: **6 passed, 3 failed** of 9 (every item; the stuck card's reasons; the renewal summary).
- Integration `funding-hq-reads.test.ts`: **3 passed, 1 failed** of 4 (parity: the route said 1 stuck file, stuckReasons 5).
- The fix commit also changed the tests: New staff's link moved from "9 days ago" to 23:30 on A's calendar (for R9: at 9 days back a
  UTC day is off by one at most and still over 7; not run as a mutant against the old fixture), the three not-stuck edges and the parity
  client's "Offer chosen" edge (for R10, R11 and R13, which survived the first run); all pass on the fix.

**After (c27cbd87):** pgTAP 51/51; unit `hq-reads` 9/9, `phase-twin` 3/3; integration `funding-hq-reads` 4/4.

### Mutants

SQL: the fix migration with one change, then the pgTAP file, in one transaction its rollback undoes
(`C:\Users\Renan\AppData\Local\Temp\claude\8bcf8740ad7a16eb\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\mutants.py`); failed of 51.
"Integration": the mutant applied, the integration file run, the real migration re-applied (`mutants.py --int`), failed of 4.

| # | Mutant | Killed by |
|---|---|---|
| R1 | no lender decision dropped | 8 (22, 24-28, 33, 41); integration 1 |
| R2 | documents dropped | 6 (22, 24-28) |
| R3 | overdue condition dropped | 6 (22, 24-28) |
| R4 | offer expiring dropped | 6 (22, 24-28) |
| R5 | each phase's stuck by the stage only | 5 |
| R6 | stuck.files by the stage only | 7 |
| R7 | the oldest among stage-stuck files only (the committed rule) | 1 (41) |
| R8 | the oldest without its reasons | 2 |
| R9 | the documents day on UTC's calendar | 6 (New staff's link at 23:30 on A's calendar, set for this mutant before the run) |
| R10 | documents stuck at 7 days | 7 (once the Docs seven edge was added; first survived); integration 1 |
| R11 | an offer within 3 days | 8 (once the Matching edge was added; first survived); integration 1 |
| R12 | `not decided` dropped from no decision | **survives: equivalent** (below) |
| R13 | a chosen offer still stuck | 8 (once the Accepted edge was added; first survived); integration 1 |
| R14 | route: the stage day on UTC's calendar (M3) | 7 (22, 24-28, 40); integration does not (its clocks are at noon) |
| R15 | route: today on UTC's calendar (M3) | 1 (42) |
| R16 | every past renewal listed | 3 |
| R17 | a check 90 days back not listed | 2 |
| R18 | renewals_older counts every past check | 2 |
| R19 | the window 31 days ahead | 2 |

R12 is equivalent: `funding_files` gives `follow_up_due_at` only from submissions still waiting for a decision, and `decided` is false
whenever one waits, so `not decided` never changes the answer. It stays, as `stuckReasons` has it.

The committed route's mutants re-run on the re-created body (same rules, target text adapted where the body moved): S10-S27, S29, S30,
S46 and S48 **all killed** (S10 2, S11 3, S12 2, S13 1, S14 1, S15 1, S16 4, S17 7, S18 2, S19 to S27 1 to 3 each, S29 2, S30 2, S46 1,
S48 1). S28 (every renewal date) is now R16.

TypeScript (`hq.ts` changed once, the unit file run, `hq.ts` restored;
`C:\Users\Renan\AppData\Local\Temp\claude\8bcf8740ad7a16eb\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\ts_mutants.py`), failed of 9:

| # | Mutant | Killed by |
|---|---|---|
| T17 | the stuck card names only the days in the stage | hq-reads (1) |
| T18 | "N more files" counts the oldest too | hq-reads (2) |
| T19 | one card each up to 4 | hq-reads (1) |
| T20 | older checks do not make a summary | hq-reads (1) |
| T21 | older checks not counted as past | hq-reads (1) |
| T22 | a check due today is past | hq-reads (1) |

### Gate (scoped, EN501; EN688: the game open, no quiet-machine wait)

- Own files green before the lock (above). `npx supabase db reset --local` on the lane 1 stack: every migration applied, exit 0.
- Lock: waited from 16:10Z while lane 2's Merge F1-7b gate held it (15:50:27Z, a whole e2e); taken 17:43:56Z (noclobber, holder line
  "lane1 F1-2c fix 1 2026-11-08T17:43:56Z ..."), removed 17:44:27Z after checking it still held that line.
- **test:db**, every funding, money and lender pgTAP file (`funding_*`, `invoice_*`, `lender_hub_gate`, `lenders`,
  `partner_commissions`, `submissions`): **23 files, 1,652 tests, PASS** (1,644 before plus this round's 8).
- **Unit**, `tests/unit/funding`: **37 files, 928 tests, all passed**.
- **Integration**, `tests/integration/funding-hq-reads.test.ts` (`NODE_OPTIONS=--max-old-space-size=4096`): **4 passed**.
- **Typecheck** (`.next` cleared): exit 0. **Lint**: 0 errors, the 2 known warnings in the untracked `.superpowers` mock files.
- **gen:types**: no change to `src/lib/database.types.ts`.
- Flakes: none (every step passed on its first run). No e2e (no screen changed).

### For the controller

1. F1-9: the summary renewal card links to `/clients/{id}/funding#renewals`; HQ's "Renewals coming due" section (§17.2 item 5) should carry
   `id="renewals"`, list `needs.renewals` and can say "and N older" from `needs.renewals_older`.
2. F1-9: `stuck.oldest.reasons` gives the facts line its why; "One has sat 9 days in Documents." fits only when it holds `stage`.
3. Spec §17.2 item 5 says "past or within 30 days"; the route now lists past checks only from the last 90 days [A] (EN690). A spec line,
   if wanted, is a ledger edit. The summary card's "within 30 days" repeats the route's SQL window in words (no TypeScript threshold).

## Fix round 2 (EN693)

Same implementer as fix round 1, lane 1, local `feat/automation-engine` from a967a111. Backup `origin/feat/lane1-f1-2c` fast-forwarded
c27cbd87..ba183d32 after the gate (no force). Package: `task-f1-2c-package-fix-2.diff` (`git diff c27cbd87..HEAD`, `.superpowers` and
`.claude` excluded; the commits between are ledger only): 5 files, +207 -21.

| Hash | Subject |
|---|---|
| d430eb5b | test(funding): F1-2c fix round 2 failing first: the stage clock is the newest stage change; claims on new words |
| ba183d32 | fix(funding): F1-2c fix round 2: the route's stage clock is the newest stage change; open files grouped, not joined |

**The migration.** `20261108175253_funding_f1_hq_fix_2.sql` (from `npx supabase migration new funding_f1_hq_fix_2`; sorts last;
20261108125618 and 20261108160327 untouched) re-creates only `public.funding_hq_route` from its body in 20261108160327, with every guard
kept: the client door (access with MFA, the funding pack, the lender hub), the money grant on the money keys, the owner filter, security
definer, `search_path ''`, revoke from public and anon and grant to authenticated (restated). `database.types.ts`: no change (gen:types
after the db reset gives an empty diff).

### Each finding

- **R-I1, closed.** The route's day count now reads `funding_files.entered_stage_at` (the newest `stage_change` activity, else when the
  deal was made), the clock `stuckReasons` reads, on the client's calendar; `opportunities.stage_entered_at` is no longer read anywhere in
  the route. Every day count used the old clock and moved with it: the stage reason (more than 7 days), each phase's `oldest_days`, and
  `stuck.oldest`'s order and `days`. A file with no clock (funding_files gives none) has no days and no stage reason, as in
  `stuckReasons`, and sorts last for the oldest (`nulls last`; `HqRoute` types `stuck.oldest.days` as `number | null`). Round 1's claim
  that the two clocks are "equal in use" was wrong (the keep-trigger stamps `now()` on every insert); the new migration's header says so.
  - pgTAP: the fixture now writes every open file's clock as a `stage_change` activity, as the funding demo writes a deal's history, and
    leaves the deals' `stage_entered_at` at the insert's `now()`; the M3 clocks (23:30 and 00:30 on A's calendar) and the "Docs stuck moved
    to 3 days" step are stage changes too. Matching has the gap the other way: `stage_entered_at` 20 days back, a stage change 1 day back.
    New case: Docs stuck (a stage change 9 days back, `stage_entered_at` today) is stuck with 9 days in Documents' `oldest_days`; Matching
    is not stuck and Lenders' `oldest_days` stays 2.
  - Integration parity seed: Stage file changed stage 9 days back while its `stage_entered_at` is the insert's `now()`; Calm's
    `stage_entered_at` is 20 days back while it never changed stage. The parity test (route against `stuckReasons` over `fundingFiles`'
    rows, by phase and oldest) passes.
- **R-M1, closed.** New unit test: 18 stuck cards (each reason alone and all five, with 1, 2 and 4 stuck files) and 2 renewal summary
  cards; every `who`, `title`, `sentence` and action label goes through `claimProblems` and gives none. That covers every fixed string
  round 1 added to `hq.ts` (the four reason sentences, "N more file(s) is/are stuck.", "Renewal checks", "N renewal checks", "past due",
  "due within 30 days", "See the renewals"). It passed on first run (the words were clean, as the re-review found); its teeth are T23
  and T24 below.
- **R-M2, closed, with a change.** The route timed on the pgTAP fixture (client B: 1,001 open and 1,001 funded files among 102,028 deals;
  the same fixture with B at 5,001 and at 10,001, 120,028 deals), each in a rolled-back transaction, the game open (EN688), five calls each:

  | Client B | Fix round 1 shape (deals joined to funding_files) | Fix round 2 (grouped) | `funding_files(B)` alone |
  |---|---|---|---|
  | 1,001 open, 2,002 files | 24-31 ms | 27-33 ms | 5-6 ms |
  | 5,001 open, 10,002 files | 113-125 ms | 111-125 ms | 18-24 ms |
  | 10,001 open, 20,002 files | 342-404 ms | 253 ms (417 ms on the first, cold call) | 43-66 ms |

  The plan (auto_explain of the real call, nested statements) showed a scan that grows with the square of a client's files: round 1's
  `f0` joined the open deals to `funding_files(p_client_id)`, and the owner filter (`p_owner is null or owner_user_id = p_owner`) made the
  deals' estimate 4 rows, so the planner chose a nested loop with the function scan inside: `Function Scan on funding_files x (actual
  rows=2002 loops=1001)`; at 5,001 files "Rows Removed by Join Filter: 50,015,001", at 10,001 200,030,001. No index can fix a join order,
  so the fix is the shape `funding_files` itself uses (RO6): the open deals and their `funding_files` rows are `union all`ed and grouped
  by deal (`group by u.id having bool_or(u.deal)`), then joined to the client's stages. After: `GroupAggregate <- Sort (rows=2002) <-
  Append (Index Scan using opportunities_stale_idx on opportunities o, rows=1001; Function Scan on funding_files, rows=1001)`, then a
  hash join to `pipeline_stages`; no join filter over the files. No index added: the deals come through `opportunities_stale_idx`
  (open, by client), the won deals through `opportunities_pipeline_idx`, the late commissions through `commissions_lender_idx`, and
  `funding_files` reads each table by client.
  - What is left is linear, about 25 µs a file. Most of it is probably the private helper calls made per deal
    (`funding_custom_cents` and `funding_custom_date`, not inlined because they carry their own `search_path`; the auto_explain log holds
    one nested statement per call). Not changed here: they are round 0's helpers and the bar's own rule on search paths.
  - For F1-9: `funding_files(B)` costs 5-6 ms at 1,001 files and about 45 ms at 10,001. If HQ also loads `funding_files` for its own
    lines, loading it once and passing it down saves that much a load.

### Failing first (d430eb5b, against the fix round 1 route)

- pgTAP `funding_f1_hq.test.sql`: planned 52 (was 51), **42 passed, 10 failed** (22, 24-29, 34, 41, 42: every day count read 0 days from
  `stage_entered_at`, Matching 20).
- Unit `hq-reads.test.ts`: **10 of 10 passed** (the new claims test guards words that are clean today; teeth: T23, T24).
- Integration `funding-hq-reads.test.ts`: **3 passed, 1 failed** of 4 (parity: the route's oldest was Calm with 20 days).
- The fix commit also changed one test line: the R-M1 test read `AttentionItem.who` (string or null) as a string, which typecheck refused
  (`words ?? ""`).

**After (ba183d32):** pgTAP 52/52; unit `hq-reads` 10/10; integration `funding-hq-reads` 4/4.

### Mutants

SQL, as in round 1 on the fix round 2 migration (`mutants.py`, same scratchpad as round 1), failed of 52: R1-R11, R13-R19 all killed
again (R1 9, R2-R5 6, R6 7, R7 1, R8 2, R9 6, R10 8, R11 9, R13 8, R14 7, R15 1, R16 3, R17-R19 2); S10-S27, S29, S30, S46, S48 all
killed again (S17 8, S16 4, S11 and S19 3, the rest 1 or 2). New:

| # | Mutant | Killed by |
|---|---|---|
| R20 | the stage day from `stage_entered_at` again (R-I1) | 10 (22, 24-29, 34, 41, 42) |
| R21 | `having bool_or(u.deal)` dropped | **survives: equivalent** (below) |

R12 is still equivalent (round 1). R21 is equivalent: a group without the deal's own row (an open file of another owner) has no
`stage_id`, so the inner join to the client's stages drops it anyway; the `having` stays to say what the group is.

TypeScript (`ts_mutants.py`), of 10: T17-T22 killed again (1 or 2 each), and:

| # | Mutant | Killed by |
|---|---|---|
| T23 | a reason sentence promises approval ("A lender condition is overdue; approval is guaranteed") | the claims test and the reason words test (2) |
| T24 | the renewal summary names a tool ("Renewal checks by ChatGPT") | the claims test and the renewals test (2) |

### Gate (scoped; EN688: the game open)

- `npx supabase db reset --local` on the lane 1 stack: every migration applied, exit 0.
- **test:db**, every funding, money and lender pgTAP file (23 files): **1,653 tests, PASS** (1,652 plus this round's 1).
- Lock: free at 18:03Z; taken 18:03:46Z (noclobber, holder line "lane1 F1-2c fix 2 2026-11-08T18:03:46Z ..."), removed 18:04:03Z after
  checking it still held that line.
- Under the lock: **unit** `tests/unit/funding`: **37 files, 929 tests, all passed**; **integration** `funding-hq-reads.test.ts`
  (`NODE_OPTIONS=--max-old-space-size=4096`): **4 passed**.
- **Typecheck** (`.next` cleared): exit 0. **Lint**: 0 errors, the 2 known warnings in the untracked `.superpowers` mock files.
- **gen:types**: no change to `src/lib/database.types.ts`.
- Flakes: none.

### For the controller

1. R-M2 went past "time it": the measured plan was quadratic, so the route's open files are now grouped rather than joined (same shape
   as `funding_files`). If that should have been its own ruling, the commit is ba183d32 and the timings are above.
2. F1-9: `funding_files` can be loaded once per HQ load (above).
3. A deal with no clock (no stage change and a `created_at` that is in the future or not finite) has no days; `nulls last` keeps it from
   heading the oldest. No fixture holds such a deal, so that line is untested.
