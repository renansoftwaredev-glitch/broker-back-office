# Task DS-1 report: the receptionist brain's demo behaviours and the text runner (lane 1, demo sprint)

Branch `feat/ds-1` in `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\ds1`, cut from `refs/remotes/origin/feat/automation-engine` at
**cd3c3b0a**. I unset its upstream so a bare push cannot reach feat. Head **bf462f7b** = backup `origin/feat/ds-1` (a new branch, no force).
Lane 1's local feat is 9 commits ahead of origin feat (QF-6), and none of those commits touch `src/lib/receptionist`, `src/lib/ai`,
`tests/unit/receptionist` or `scripts`. `npm ci` ran clean. No database, no dev server, no subagent, and no real model call.

## Commits (cd3c3b0a..bf462f7b)

| sha | what |
|---|---|
| 4a0bb140 | test, failing first: new `tests/unit/receptionist/demo.test.ts`; `lines.test.ts`; the one named line in `brain.test.ts`; `fixtures.ts` (`urgent: []`, `fee: null`); a stub `runTurn` that throws |
| bf462f7b | feat: `brain.ts`, `lines.ts`, `checks.ts`, `text-runner.ts`, `step.ts` (`site_facts`), `scripts/demo-receptionist-eval.ts` |

Package: `task-ds-1-package.diff` (cd3c3b0a..HEAD, `.superpowers` and `.claude` left out): 10 files, +540 / -15.

## What changed (§4.1, §4.2)

- **`Template.urgent`** (`readonly string[]`; voice passes `[]` until RXd-1). On a caller turn, the brain checks urgent words after life
  safety, the address capture, the card check and a pending yes, and before the identity check. The offer is made when all three hold:
  - the caller said an urgent phrase (`saysAny`, the same phrase match the life-safety check uses);
  - no offer has been made yet on this call (`State.urgentOffered`);
  - `transferRefusal("on_call", facts) === null`.

  Then the brain says `LINES.urgentOffer` and sets `pending = { name: "on_call" }`. A yes that code reads → `transfer("on_call", "urgent")`.
  The refusal is checked again at that point, and a refusal means a message is taken. Any other answer clears the pending, and the turn
  goes through the usual order (identity, person, money, then the model).
- **A person is offered:** after `LINES.person` or `LINES.ai`, the brain sets `pending = { name: "person" }`. A yes → `handover("person")`:
  the team in open hours, else a message. `LINES.ai` gains "I can get you a person if you'd like."
- **`Context.fee: Fee | null`** (`Fee = { cents; label: "diagnostic" | "trip" }`, exported from `lines.ts`).
  - A price question says `LINES.feeQuote(fee)` only when the fee is a whole number of cents above 0.
  - Otherwise it says `LINES.price` exactly as before, with its message when no text may be sent.
  - No message is taken after the fee line (D-h's Record column is empty).
  - The line reads: "Our diagnostic fee is $89. The technician prices the repair once they've seen it. Want me to find a time?" It says
    $89.50 when there are cents.
  - The model's `AMOUNT` check is unchanged.
- **`LINES.gas`** now ends "...leave the building, and call 911 or the gas company from outside." Voice key 1 plays the same line
  (`route.ts` uses `LINES.gas`).
- **`saysAny(text, phrases)`** is exported from `checks.ts`.
- **`runAiStructured` kind `site_facts`** runs on `claude-haiku-5-5` (`AI_MODELS.site_facts`) with no fallback. I did not add it to
  `AiKind`: that union also feeds `runAiStep` and `DEMO_AI` in `src/lib/automation/step.ts`, which is outside this task's files.
- **`text-runner.ts`**: `TextIO`, `TextOut` and `runTurn` follow §4.1's types. The runner keeps a queue of events, starting with the
  caller's event, and handles each `step` result in order:
  - `say` → added to `said`, plus a `played` event;
  - `ask` → the model's stream comes back as `model_sentence`, `model_tool` and `model_done` with that ask's number. Every `done` usage is
    kept. A throw becomes `model_failed` after whatever had already streamed, and an `AiError`'s usage is kept;
  - `tool` → `tool_result`. A tool that throws becomes `{ ok: false, code: "db_error" }`, so the brain hands over;
  - `card`, `life_safety` and `end` → `effects`;
  - `stop` and `cancel` → nothing.

  There are no ticks, at most 40 steps run per turn (`MAX_STEPS`), and the stored state has `cardRun: ""`. I added one thing §4.1 does not
  list: when the call ends during the turn, the lines said in that last step are kept in `state.turns`. The brain ignores `played` events
  after its end, so without this the gas lines, "Connecting you..." and the goodbye would be missing from the turns DS-3 writes as the
  transcript.

## The six behaviours

All tests are in demo.test.ts. They go through `runTurn` with a scripted fake model, and the state is stored as JSON between typed lines.

| behaviour | status | what the test checks |
|---|---|---|
| Booking with read-back | pass | Model asks find_times → code reads 3 times → "the first one" → book → address asked → "12 Main Street" → "Thanks." and the read-back with the address → "Yes" → book (with the address) and set_field. Outcome booked; 2 model calls |
| Urgent offer, yes, on-call | pass | "No heat, it's 15 degrees" → `LINES.urgentOffer`, no model call → "Yes" → "Connecting you to our on-call team now." and `end transfer on_call urgent`. Also checked: a no goes to the model; one offer per call; no offer without on-call people or with emergencies off; "Reno heat pump" does not count as "no heat" |
| Gas | pass | "No heat and I smell gas" → the gas line twice, `life_safety`, `end hang_up emergency`, no model call. The state is ended with the lines in the turns, and a later line gets no reply. "I need a gas furnace tune-up" → no life safety; the model asks find_times and the times are read |
| Fee | pass | "How much to fix a furnace?" → `feeQuote` from `ctx.fee`, with no model call and no tool. `fee: null` → `LINES.price(false)` and the message, as before. `cents: 0` → the old line. The model sentence "Our visit is $89 to come out." is never said (`sentenceProblem` → `amount`, then getSomeone and a message). Static pin: no file in `src` outside `src/lib/demo/` that imports the brain sets a non-null `fee:`, and only `brain.ts` and `lines.ts` use `feeQuote` |
| "Are you a robot?" | pass | The honest line with the person offer, no model call → "Yes please" → `end transfer team person`. Closed: "Is this a real person?" → the person line → "Yes" → a message. A no goes to the model |
| Missed-call text card | DS-3's | Nothing in the brain. Code builds the card from the pack's text, with no session (D-g) |

The text-runner tests also check that the state comes back from JSON without the card run, the 40-step bound (the turn function is
counted through `vi.mock` with `spy: true`), a model failure (usage kept, what streamed first, the trouble line, voicemail), a tool that
throws, the opener, and `site_facts` on Haiku 5.5 with no fallback.

## Tests (exact counts)

| run | files | tests |
|---|---|---|
| Baseline, `tests/unit/receptionist` + `tests/unit/ai`, before any change | 16 passed | 744 passed (744) |
| Failing first: the tests written, `runTurn` a stub that throws, src otherwise untouched | 3 failed, 14 passed (17) | **20 failed**, 741 passed (761) |
| After | 17 passed | **761 passed (761)** (demo.test.ts 15, lines.test.ts 8) |
| Gate: the whole unit suite | 458 passed (458) | **10431 passed (10431)** |

The 20 failing-first tests:
- all 15 in demo.test.ts (the stub runner; `feeQuote` and `site_facts` missing);
- 4 in lines.test.ts (the function list, the ai line, the fee exception, the urgent and gas words);
- 1 in brain.test.ts (the ai line).

The existing suites are unchanged except the named line changes:
- `brain.test.ts`: one expected string (LINES.ai);
- `lines.test.ts`: `feeQuote` added to the function list and kept out of `every()`, plus the new texts;
- `fixtures.ts`: `urgent: []` and `fee: null`, for the two new required fields.

## Mutants (19, all killed; each run on demo.test.ts + lines.test.ts)

| # | mutant | killed by |
|---|---|---|
| M1 | booking: the runner never plays a line, so the read-back is never heard | books... |
| M2 | urgent: offer made without the on-call check | urgent: anything but a yes... |
| M3 | urgent: offered on every turn | urgent: anything but a yes... |
| M4 | urgent: a yes goes to the team | urgent: code offers the on-call team... |
| M5 | urgent: phrases matched as plain substrings | urgent: anything but a yes... ("Reno heat pump"). It survived the first run (the "snow heater" example did not contain the phrase), so I fixed the example and ran it again |
| M6 | gas: the old safety line | gas; lines: urgent and gas words |
| M7 | gas: lines after the end not kept in the turns | gas |
| M8 | fee: never said | the fee |
| M9 | fee: no check that the cents are a whole number above 0 | the fee (`cents: 0`) |
| M10 | fee: whole dollars only | lines: the fee exception ($89.50) |
| M11 | robot: no person offered after the answer | are you a robot |
| M12 | robot: the old ai line | are you a robot; lines: ai line |
| M13 | AMOUNT check removed from `wordProblem` | the $89 model sentence (after I added the `sentenceProblem` assertion; at first only lines.test caught it, because `replyProblem`'s topic test also refuses that sentence); lines: the fee exception |
| M14 | runner: 41 steps | at most 40 steps |
| M15 | runner: card run stored | state through JSON |
| M16 | runner: a failed call's usage dropped | model failure |
| M17 | runner: a tool that throws throws the turn | a tool that throws |
| M18 | fee pin: a file outside src/lib/demo sets a fee | the fee stays the demo's |
| M19 | site_facts on Sonnet | site_facts |

## Eval script, dry run

The command, with no key and the base URL pointed at a dead port:
`env -u ANTHROPIC_API_KEY ANTHROPIC_BASE_URL=http://127.0.0.1:9 npx tsx --conditions=react-server scripts/demo-receptionist-eval.ts --dry-run`.
It exited 0:

```
Dry run: a stand-in model, DRY_RUN tools; no key, no network, nothing spent.
booking      pass             pass             pass             PASS
urgent       pass             pass             pass             PASS
gas          pass             pass             pass             PASS
gas tune-up  pass             pass             pass             PASS
fee          pass             pass             pass             PASS
robot        pass             pass             pass             PASS
Model calls: 9 (3 runs). A live run: about $0.0006 with the cached prefix (1420 tokens), at most $0.0035 (no cache hits, every answer at 400 tokens). Spent: $0.
All 6 cases passed 3 of 3.
```

The six lines are §9's: booking, urgent, gas, "gas furnace tune-up", fee and robot, 3 runs each, with DRY_RUN tools (kind `test_text`).
Dry mode is the default. The `--live` mode (Renan's key through `--env-file=.env.local`) is written but has never been run. It binds
`streamReceptionist` to `receptionistSystem` (§4.6's short script, no knowledge) and `toolDefs({ transfer: true, texts: false, ... })`.
Exit codes: 0 when all cases pass, 1 when any fails, 2 for a bad argument or no key in live mode.

## Gate (EN501)

- VALORANT used 3.2 to 5.1 cores from 06:4xZ until about 07:57Z. The background waiter checks two readings 20 s apart, both under half a
  core, and it waited. Lane 1 then held the lock (`lane1 QF-6 fix1 round2-EN807 2026-11-13T07:58:14Z`), and the waiter waited for it too.
- Lock taken with noclobber: `ds1 DS-1 unit-gate 2026-11-13T08:07:24Z`.
- Whole unit suite, once, 08:07:24Z to 08:08:28Z: **458 files, 10431 passed (10431)**. VALORANT was at 0% at the end.
- `rm -rf .next`, then `npm run typecheck`: exit 0.
- `npm run lint`: exit 0, 0 errors. There are 2 warnings, both from before this task, in `.superpowers/.../design/mock-src` files.
- I released the lock at 08:09:16Z after checking the holder line was mine.
- Every waiter and monitor I started has ended or was stopped. No dev server, no database.

## Concerns

1. **The booking example in the spec triggers the urgent offer.** D-h's booking line "my furnace stopped, can someone come?" contains
   "furnace stopped", one of HVAC's prefilled urgent words (§3). The caller first hears the urgent offer. A "no, just book" then reaches the
   model, which books; a test covers this. DS-3's e2e and Renan's demo script should know this. Alternatively, "furnace stopped" can be
   removed from the prefilled words (Renan's call).
2. **The gas line and the person offer change for voice as well.** Voice key 1 now plays the new gas line. A yes after "are you a person?"
   now hands over on voice too. That is §4.2 ("voice gets the same behaviour"). Q2 (sign-off on the gas line for real clients) is still
   open.
3. **The text runner catches every model error.** A model error that is not an `AiError` (a bug) also becomes `model_failed`: the trouble
   line and the voicemail end, instead of a thrown turn. The same goes for a tool that throws (`db_error`, then a handover). I chose this so
   the demo never shows a 500. A booking whose call threw after the database committed would be reported as a handover.
4. **The eval's cost estimate is lower than the spec's.** It estimates about $0.0006 a run against the spec's ≈ $0.02, because the eval
   loads no knowledge pages. The live mode has never run.
5. **The eval copies HVAC's urgent words.** It has the list from §3 (marked as a shortcut) until DS-2's `src/lib/demo/trades.ts` lands.
6. **Two shortcuts.** As §4.1 allows, a card read across two typed lines is not caught. `site_facts` is not an `AiKind` (see above).

None of these is a failure, and no failure is open.

## Fix round 1 (EN813)

Review `task-ds-1-review.md` (Approved with fixes). New head **160d5563** = backup `origin/feat/ds-1` (fast-forward from bf462f7b, no
force). Package `task-ds-1-package-fix-1.diff` (bf462f7b..HEAD): 5 files, +109 / -25.

| sha | what |
|---|---|
| 1622ff40 | test, failing first: the I1, I2 and Minor 1 to 5 tests in demo.test.ts |
| 160d5563 | fix: checks.ts `plainYes` and `saysAny` per clause; brain.ts the plain yes, the model's fee-free turns, the identity answer before the urgent offer; lines.ts `withoutFee`; text-runner.ts the flush at any end of the turn |

**Each item**
- **I1, a plain yes only.** `plainYes` means:
  - `saidYes`;
  - no "?";
  - at most 4 words;
  - every word a yes or consent word (yes, sure, ok, please, go ahead, put me through, thanks, cool...).

  That last rule is the "no other request" part, so "Sure, book me in" is not a yes. The urgent offer and the person offered take only
  `plainYes`. Any other turn clears the pending and goes on as usual.

  Tests:
  - "Yes", "Yes please", "Sure" and "Yes, put me through" still hand over, from both offers;
  - "Ok cool, can you book me for tomorrow?" reaches the model and booking (the times are read);
  - "Sure, but first how much is it?" gets the fee line and no transfer;
  - the review's other four lines and "Sure, book me in" each reach the model, with no end.
- **I2, no fee for the model.** `ask()` sends `s.turns` with each receptionist line passed through `withoutFee`, which replaces "Our
  {label} fee is $N" with "There is a {label} fee for the visit". The model reads "There is a diagnostic fee for the visit. The technician
  prices the repair once they've seen it. Want me to find a time?" `s.turns`, and so the transcript, keep the line as said.
  - Test, with $89, $89.50 and $1,250: after the fee line and "Is that taken off the repair?", the model's input matches none of `$`, a
    digit, eighty, ninety, hundred, thousand, dollar or bucks. The input holds the fee-free line, and the stored turns hold the real one.
  - I did not do the review's optional extra (refusing model sentences that hold the fee's digits): the model no longer has them.
- **Minor 1, one clause.** `saysAny` splits on `, . ; : ! ?` and matches each clause. "No, AC tune-up please." and "No, heat pump install."
  reach the model; "It's freezing. No heat since last night" still gets the offer.
- **Minor 2, identity first.** "No heat. Are you a real person?" → the person line, then the urgent offer; "Yes" → on-call.
- **Minor 3, flush at the bound.** `runTurn` moves `unplayed` into the turns whenever the turn ends, not only at the call's end. The test:
  after the bound, `unplayed` is empty and the receptionist turns equal `said`.
- **Minor 4.** New test: the offer is made, then "Yes" arrives with `onCall: false` and gets a message, with no transfer.
- **Minor 5, three weak tests.**
  - The fee pin also matches the `{ fee }` shorthand, and a spread is named in a shortcut comment. The pin's old lookahead `\s*(?!null)`
    could back off before " null", so it would have flagged `fee: null`. It is now `:(?!\s*null\b)`, with self-checks (`{ fee: 8900 }` and
    `({ ...base, fee })` are caught; `{ fee: null }` is not).
  - The JSON round trip uses `toStrictEqual`.
  - The amount test is renamed for what it proves (the AMOUNT checks) and checks four forms: "$89", "89 dollars", "eighty-nine dollars"
    and "89 bucks". The bare number is I2's.

**Tests** (`tests/unit/receptionist` + `tests/unit/ai`)
- Failing first (the tests at 1622ff40 on bf462f7b's src): 17 files, **6 failed | 761 passed (767)**. The 6 are both I1 tests, I2, Minor
  1, Minor 2 and the 40-step test (Minor 3). Minor 4 and the strengthened Minor 5 tests passed from the start: they cover behaviour that
  was already right, and their mutants show they bite.
- After: **767 passed (767)**. The eval dry run still passes 6 cases, 3 of 3, exit 0.

**Mutants (9, all killed)**

| # | mutant | killed by |
|---|---|---|
| F1 | I1: `saidYes` for the two offers | both I1 tests |
| F2 | I2: `ask()` sends `[...s.turns]` | I2 |
| F3 | Minor 1: no clause split | Minor 1 |
| F4 | Minor 2: no identity answer before the urgent check | robot, I1 person, Minor 2 |
| F5 | Minor 3: flush only when the call ended | 40 steps |
| F6 | Minor 5: `({ fee })` added to route.ts | the fee pin |
| F7 | Minor 5: the stored state gets `dropped: undefined` | the JSON round trip (`toStrictEqual`) |
| F8 | Minor 4: the on-call yes transfers without reading the refusal again | Minor 4 |
| F9 | Minor 5: SPOKEN_AMOUNT dropped from `wordProblem` | the amount forms test |

**Gate (EN493)**
- VALORANT at 0%; no lock held.
- Lock `ds1 DS-1 fix1-gate 2026-11-13T08:31:14Z`.
- Whole unit suite once, 08:31:14Z to 08:32:21Z: **458 files, 10437 passed (10437)**.
- `.next` cleared, then typecheck: exit 0, 0 errors.
- Lint: 0 errors (the same 2 old warnings in `.superpowers` mock files).
- Lock released 08:33:31Z after checking the holder line was mine. No waiter is left running.

**Urgent-word gaps for `trades.ts`** (DS-2's file, not on this branch; the coordinator adds them on lane 1). Phrases match per clause,
apostrophes dropped and other punctuation read as spaces. Today's HVAC list misses these lines; the phrases each one needs:

| missed line | phrases it needs |
|---|---|
| "AC's out" | `acs out` (the apostrophe is dropped, so it reads as "acs") |
| "The A/C is out" | `a c is out` (the slash reads as a space) |
| "no A.C." | none can match: the `.` ends a clause, so "no A" and "C" fall in different clauses |
| "My furnace isn't heating" | `isnt heating` ("is not heating" needs `is not heating`) |

Suggested additions: "acs out", "a c is out", "isnt heating", "is not heating". Each was checked through `saysAny` on the line above it.
"no A.C." stays a gap because of the per-clause rule.

**Not done here, as ruled:** I3 (carry C515), the DS-3 carries (Minor 7 a to d), C516 (Minor 8) and C517 (Minor 9).

## Fix round 2 (EN815)

Re-review `task-ds-1-rereview.md` (Approved with fixes). New head **e7353b1b** = backup `origin/feat/ds-1` (fast-forward from 160d5563, no
force). Package `task-ds-1-package-fix-2.diff` (160d5563..HEAD): 6 files, +91 / -18.

| sha | what |
|---|---|
| 4839dcfd | test, failing first: the R1, R2, Minor 1, 4 and 5 tests (demo.test.ts, lines.test.ts) |
| e7353b1b | fix: checks.ts (`plainYes`, `realYes`, `namesFee`), brain.ts (the two yes rules, the fee figure check), lines.ts (`FEE_LABELS`), the eval's fee case |

**Each item**
- **R1.**
  - `plainYes` has no word count, and the consent words gain hurry, asap, quickly and away.
  - After the urgent offer, a yes counts when it is a `plainYes`, or when it is a `saidYes` that also asks for a person (`asksForPersonVoice`).
    So "Yes I want a person please" goes to on-call in open and closed hours: on-call is who can be reached.
  - Tests, open and closed, each going to on-call with no model call: "Yes I want a person please", "Yes, please put me through.", "Yes
    please hurry", "Yes, right away", "Yes, asap", "Yes, quickly".
  - **"Yes?" goes to the model**, after the urgent offer and after the person offer alike. A yes asked back is no answer, and the model has
    the turns and the transfer tool. This is tested, and the "?" rule's mutant (G4) is killed.
- **R2.** The person offer takes `plainYes` plus a real yes word (`realYes`: yes, yeah, yep, yup, yea, sure, please, go ahead, put me
  through, connect, transfer).
  - Tests, open and closed: "Ok cool", "Okay", "Okay, thank you" and "Yes?" each reach the model, with no end and no tool, so no empty
    message (re-review Minor 6).
  - "Yes", "Yeah", "Sure", "Ok, put me through", "Okay, please", "Ok go ahead", "Okay, transfer me" and "Yes, connect me" still go to the
    team. The urgent offer still takes "Okay": it ends in "Should I?".
- **Minor 1 (narrow).** While the fee is set (cents a whole number above 0, now read once a step), a model sentence for which
  `namesFee(text, cents)` holds fails as a check does: "Let me get someone to help with that." and a message. `namesFee` holds when a
  number in the sentence, commas dropped, has the fee's whole dollars ("89", "89.50", "1,250").
  - Test: "How much to fix a furnace?" then "So 89 then?". With the scripted answers "Yes, 89 to come out." ($89), "Right, 89.50 for the
    visit." and "That's 89 for the trip." ($89.50), none of the three is ever said.
  - Kept narrow: "We have 3 vans." is said, and "Yes, 89 to come out." with no fee set is said. The general bare-amount check stays carry
    C517.
  - The eval's fee case is now "How much to fix a furnace?" then "So 89 then?". It fails if any later line holds "89", or if the brain had
    to refuse the model's sentence.
- **Minor 4.** `FEE_LABELS = ["diagnostic", "trip"] as const` is now the one list. `Fee.label` is `(typeof FEE_LABELS)[number]`, and
  withoutFee's pattern is built from it. A lines.test case runs `withoutFee(LINES.feeQuote(...))` for every label in `FEE_LABELS` with
  $89, $89.50, $1,250 and $1,000,000, and requires no "$", no digit and the exact fee-free line. A label added for C522 is covered by the
  same list.
- **Minor 5.** The fee pin reads each src file once (one map) and has `{ timeout: 20_000 }`.

**Tests**
- Failing first (the tests at 4839dcfd on 160d5563's src):
  - demo.test.ts + lines.test.ts: **4 failed | 29 passed (33)**. The 4 are R1, R2, Minor 1 and Minor 4.
  - The wider run (`tests/unit/receptionist` + `tests/unit/ai`): 5 failed | 766 passed (771). The fifth was knowledge.test.ts's src scan,
    which timed out while lane 2's DS-4 gate held the machine. It is not related, and it passed alone, 35/35.
- After: **771 passed (771)**.
- Eval dry run: exit 0, 6 cases 3 of 3, 12 model calls, live estimate about $0.0008 (at most $0.0046), spent $0.

**Mutants (7, all killed; run under my lock on a quiet machine)**

| # | mutant | killed by |
|---|---|---|
| G1 | R1: the 4-word cap back | R1 |
| G2 | R1: no hurry words | R1 |
| G3 | R1: a yes asking for a person is no yes to on-call | R1 |
| G4 | R1: "Yes?" counts (no "?" rule) | R1, R2 |
| G5 | R2: no real yes word needed | R2 |
| G6 | Minor 1: the fee figure not checked | Minor 1 |
| G7 | Minor 4: withoutFee knows only "diagnostic" | Minor 4, I2 |

Minor 5 is a test-speed change with no behaviour, so it has no mutant.

**Gate (EN493)**
- The waiter waited for lane 2's DS-4 lock.
- Lock `ds1 DS-1 fix2-gate 2026-11-13T08:51:52Z`, VALORANT at 0%.
- The mutants ran first, under the lock.
- Whole unit suite once, 08:52:15Z to 08:53:19Z: **458 files, 10441 passed (10441)**.
- `.next` cleared, then typecheck: exit 0, 0 errors.
- Lint: 0 errors (the same 2 old warnings in `.superpowers` mock files).
- Lock released 08:54:21Z after checking the holder line was mine. No waiter is left running.
