# Task C392 report (lane 2 implementer; EN625; bar EN568 (a), (b), (c))

Base `origin/feat/automation-engine` 8a7536ee. Branch `feat/lane2-c392` in `Worktrees\lane2`. I unset its upstream, so a bare push cannot
reach feat. Pushed `origin/feat/lane2-c392` 827b87b1 as a new branch (no force). Package: `task-c392-package.diff` (8a7536ee..HEAD, 3 files,
+85/-9; .superpowers and .claude left out). No migration. No `business-audit` file is touched. K3 to K8 and C391 are untouched.

## Commits
- `a9f15bd6` test(receptionist): C392 (EN625), the C384 leftovers K2, S5 and K9, failing first
- `7c4fa74f` test(receptionist): C392 (EN625 K2, S5), more 'oh' forms and the weekend in a question, failing first
- `9398c6b7` fix(receptionist): C392 (EN625): 'oh' or O next to a digit is a zero in the SSN checks, weekend and lunch a change only after a lead-in, 'later than I hoped but fine' disputes nothing
- `827b87b1` test(receptionist): C392 (EN625 K9), 'later than I hoped but fine, I moved' still asks for the address

## Items
1. **K2 (bar c): fixed.** numbers.ts `saidDigits` (read by `sensitiveSaid` and `maskTurn`) now reads "oh" or the letter O as a zero joined
   to the digits next to it, after the number words are read:
   - right before a digit (`OH_BEFORE`), at the start of a run or inside one;
   - "oh" right after a digit (`OH_AFTER`), at the end of a run.

   `readNumbers` lets the letter O start or join a run, so `maskTurn` masks the whole SSN.
   - The brief's three turns are refused at the address question. Each is asked twice, never held, and stored as "12 Main Street, my
     social is [number]". In a yes on HOME nothing is booked or held.
   - These are refused and stored the same way too: "my social is O78051120" (the O written against the digits), "oh 78-05-1120"
     with no label (the platform's 3-2-4 rule), "078 05 112 oh", and "my social is 0 7 8 0 5 1 1 2 oh".
   - Stay as they were:
     - read back: "Oh, 12 Main Street" and "O'Hare Drive 12";
     - read back as an address: "12 Main Street, my number is three one two five five five oh one oh oh". It is no SSN;
     - reaches the model and is stored unchanged: "oh okay".
   - The read-back always uses the caller's own words. Only the sensitive checks read "Oh, 12" as "012".
2. **S5: fixed.**
   - **weekend and lunch.** "weekend(s)", "lunch" and "lunchtime" left `CHANGE`. The new `WEEKEND_ASKED` counts them as a change in three
     places:
     - after a `LEAD_IN` ("can we do this weekend");
     - as a clause of their own, where only time words (at, after, over, this, next, the...) come between a clause start (a yes word,
       "but", "or", "and", or punctuation) and the word: "Yes, but after lunch", "Yes, next weekend", "at lunchtime";
     - in a question.
   - **"see ya later".** `later`, `earlier` and `sooner` are no change after "ya", as after "you".
   - **noon after "until".** noon, midday and midnight are no time named after "until", "till" or "til".
   - **Results.**
     - Book the time read back, on HOME (with "12 Main Street" kept and written) and on SHOP: "Yes, have a nice weekend", "Yes, thanks,
       have a good weekend", "Yes, I'll be home after lunch" (to a 2 PM read-back), "Yes, see ya later", and "Yes, I'll be there, I'm at
       work until noon" (to the 9 AM read-back).
     - Go to the model on both calendars: "Yes, but can we do this weekend instead?", "Yes, is anything open this weekend?" and "Yes,
       anything after lunch?".
     - All of round 2's R2 turns still go to the model.
3. **K9: fixed.** `correctsAddress` drops a "but" that accepts the time after "later/earlier/sooner than I hoped/expected...", but only
   when that "but" ends the turn (`BUT_FINE`). `THAN_HOPED` is now one string, shared with `CHANGE`.
   - "Yes, that's later than I hoped but fine" books on HOME with the held address (book plus set_field).
   - These still ask for the address: "Yes, but it's 14 Elm" and "Yes, that's later than I hoped but fine, I moved".

## Tests
- **Failing first:**
  - `a9f15bd6` on 8a7536ee: brain.test.ts **9 failed / 383 passed (392)**. Each failed for the review's reason:
    - K2's three turns were read back;
    - S5's five turns booked nothing;
    - K9 booked nothing.

    The two guard cases passed already.
  - `7c4fa74f`'s tests on 8a7536ee's sources: **13 failed / 383 passed (396)**.
    - The four added K2 forms were read back.
    - The question guard passed already (on base, weekend and lunch were always a change).
  - The "O78051120" case also failed on the partial fix, before the O written against the digits was read. The three later K2 forms also
    failed on that partial fix.
  - `827b87b1`'s pin passes on base by design: base asked for the address after every "but".
- **After the fix:**
  - brain.test.ts **396 / 396**;
  - receptionist unit, run one file at a time: **12 files, 577 / 577**.
- **Under the lock** (`Worktrees\e2e.lock`, holder "lane 2 Task C392 gate 2026-11-06T19:58:11Z"; free when taken; released at 20:03:49Z):
  - whole unit suite: **389 files, 9,327 / 9,327**;
  - receptionist integration: **6 files, 43 / 43**;
  - `npm run typecheck`: clean (exit 0);
  - `npm run lint`: 0 errors (the same 2 warnings in .superpowers mock files);
  - the mutants (below).
- Not run, because the brief puts them outside this gate (EN501): gen:types (no migration), test:db, build, e2e.

## Mutants (run once outside the lock as single-file runs, then again under the lock; each killed both times)
| Item | Mutant | Result |
|---|---|---|
| K2 | no "oh" or O as a zero (`saidDigits` without OH_BEFORE and OH_AFTER) | killed, 7 failed |
| K2 | "oh" after a digit is no zero (no OH_AFTER) | killed, 2 failed |
| K2 | the letter O joins no run (`NUMBER_PART` without o) | killed, 2 failed (the stored mask) |
| S5 | weekend and lunch are a change anywhere (round 2's CHANGE) | killed, 3 failed |
| S5 | the weekend or lunch in a question is no change | killed, 1 failed |
| S5 | "later" after "ya" is a change | killed, 1 failed |
| S5 | noon after "until" is a time named | killed, 1 failed |
| K9 | every "but" is a correction (no BUT_FINE) | killed, 1 failed |
| K9 | BUT_FINE need not end the turn | killed, 1 failed ("...but fine, I moved" booked the held address: bar (a)) |

## Concerns (scratch probe of about 80 turns, now deleted)
Correction (fix round 1, EN626 m5): the heading said "none breaks a, b or c in what I tested". That was false. The review found that OH_AFTER
hides an SSN followed by an "oh" filler (C1, bar c), and that BUT_FINE books the held address in "Yes, I moved, that's later than I hoped but
fine" (I2, bar a). The first point below, which calls OH_AFTER "the same bar (c) hole", missed C1. Both are fixed in fix round 1.
- **Beyond the brief's letter (K2).** The brief says "only inside or right before" a run. I added three forms:
  - "oh" right after a digit ("078 05 112 oh"; an SSN that ends in zero);
  - the letter O written against the digits;
  - the unlabelled 3-2-4 "oh 78-05-1120".

  Each is the same bar (c) hole. The brief's guards hold: "Oh, 12 Main Street", "oh okay", "O'Hare Drive 12" and the phone with "oh". "O"
  after digits is not read, because it may be a unit letter.
- **Unlabelled nine digits with an O** ("12 Main Street, O 7 8 0 5 1 1 2 0") are still read back. "12 Main Street, 078051120" is read back
  the same way, by EN613 I1's ZIP+4 rule. The stored turn is "12 Main Street, O [number]", masked by maskVoice as before.
- **"until noon" is no time named, whatever comes before it.**
  - On SHOP, "Yes, but I'm busy until noon" now books the 9 AM read-back. On HOME, the "but" asks for the address.
  - "Yes, but not until noon" still goes to the model ("not").
  - "until 11" and other hours still go to the model. The brief named only noon.
- **"after lunch" outside a lead-in books whatever the read-back says.**
  - "Yes, I'll be home after lunch" to a 9 AM read-back books.
  - On SHOP, "Yes, but I'll be home after lunch" books. On HOME it asks for the address.
  - This is the brief's lead-in rule. A lead-in, a clause of its own, or a question keeps it a change.
- **The question rule is my addition to S5.** Without it, "Yes, is anything open this weekend?" would book on SHOP: an S3-like regression.
  With it, any turn that asks a question with the weekend or lunch in it goes to the model ("..., have a nice weekend?").
- **Phone digits in a stored turn.** "my number is 3 1 2 5 5 5 oh 1 oh oh" is stored as "[number] oh 1 oh oh". This is maskVoice, as on
  base; a phone number is no sensitive shape.
- **Process.** For the failing-first count on base sources, I once used a named, path-scoped `git stash push -m c392-src-check --
  numbers.ts checks.ts` and popped it at once. It was not a bare stash. Nothing else was stashed.

## Fix round 1 (EN626; review task-c392-review.md: Fix first, C1, I1-I3, m1-m5)

Base 827b87b1. Branch `feat/lane2-c392`. Package: `task-c392-package-fix-1.diff` (827b87b1..HEAD). No migration. No `business-audit` file is
touched.

### Commits
- `19964d76` test(receptionist): C392 fix round 1 (EN626), the review's turns, failing first
- `62c1f4e2` fix(receptionist): C392 fix round 1 (EN626): both readings of 'oh' in the SSN checks, the caller's day against the read-back's side of noon, a move is a correction, 'see ya later' only at a clause end

### Items
1. **C1 (bar c): fixed, as the reviewer checked.**
   - `saidDigits(text, oh = true)` and `readNumbers(text, oh = true)` take a flag. With `oh` false, an "oh" or O next to a digit is left as
     said.
   - `sensitiveSaid` refuses when either reading is sensitive: findSensitive or SSN_SAID, as before.
   - `maskTurn` masks the runs that either reading finds (`ssnRuns`). A run starts at the same place in both readings.
   - All 13 of the reviewer's turns are refused at the address question, asked twice and never held. In a yes on HOME nothing is booked or
     held. In a call back, `take_message` gets no value. Each is stored with no digit or "dash" left, for example "12 Main Street, my social
     is [number]", "12 Main Street, my social is [number], and use the back door" and "12 Main Street, [number]".
   - K2's turns are still refused.
   - Every one of the reviewer's guard turns keeps its outcome, with one exception: the phone number concern below.
2. **I1: fixed, as the reviewer checked.**
   - `dayDisagrees` (PM_DAY, AM_DAY, GOODBYE, DAY_LEFT) runs in `yesTo` next to WEEKEND_ASKED.
   - Lunch and noon words agree only with the read-back's side of noon:
     - with an afternoon: "after lunch", and "at work, busy or out until noon";
     - with a morning: "before lunch", and "home, free or available until noon".
   - A weekend word is a yes only in a goodbye ("have a nice/good weekend", "enjoy your weekend").
   - Any other weekend, lunch or bare "until noon" is a change.
   - The reviewer's 24 phrasings book nothing on either calendar. 21 go to the model.
   - The three "free" phrasings ("I'm free after lunch" at 9 AM, "I'm free this weekend", "I'm only free on weekends") are answered by
     code's money rule. moneyQuestion reads "free" as a price, so the call passes to a person ("Connecting you now."). Base did the same for
     these turns, and that is pinned in the test.
   - Pin moved (EN626). "Yes, I'll be there, I'm at work until noon" books at the 2 PM read-back and goes to the model at 9 AM, where it is
     among the 24.
   - These book on both calendars: "enjoy your weekend" on Saturday, "anytime after lunch" at 2 PM, and "home until noon" and "ideally
     before lunch" at 9 AM.
3. **I2 (bar a): fixed.** CORRECTION gains "moved" and "new address/place/house/home".
   - These ask for the address on HOME: "Yes, I moved, that's later than I hoped but fine", "Yes, it's my new place now, later than I hoped
     but fine" and "Yes, I moved" (the last is pre-existing on base).
   - "Yes, I moved the car" now asks too. That is the safe side.
4. **I3 (bar c, pre-existing): not fixed. Stopped and reported, per EN626.**
   - C1's two readings do not cover it. In both readings SAID_RUN joins an "oh" set off by a comma to the word run, so the run reads 10
     digits.
   - Still read back:
     - "12 Main Street, my social is one two three four five six seven eight nine, oh";
     - "12 Main Street, my social is, oh, one two three four five six seven eight nine";
     - "12 Main Street, my social is one twenty three dash forty five dash sixty seven eighty nine, oh". This one is also stored word for word.
   - **A checked direction, about 6 lines.** It is a third reading. I ran it on a scratch copy of the fix and then restored the fix.
     - numbers.ts `fillerless`: an "oh" standing alone between punctuation or turn edges (`(^|[,.;!?]\s*)oh(?=\s*(?:[,.;!?]|$))`) becomes
       "uh".
     - `sensitiveSaid` also reads `saidDigits(fillerless(said), false)`. It counts only findSensitive or SSN_SAID's own-label branch (group
       1), never the generic labels (number, id, #). Those would refuse a phone number with a pause before a last "oh" ("my number is three
       one two five five five one two three, oh"), which is bar (b).
     - `maskTurn` adds that reading's runs, matched to the turn's runs by overlap rather than by start.
     - Result: all three I3 turns are refused. They are stored as "12 Main Street, my social is [number]", "12 Main Street, my social is,
       [number]" and "12 Main Street, my social is [number]". No other probe turn changed, and `brain.test.ts` passed 439/439.
   - This is beyond C1's two readings, so it is your call.
5. **Minors:**
   - **m1:** each of the three surviving mutants is now killed:
     - numbers.test "studio 5, Ohio 43215, Toledo 1" kills the word boundary;
     - "Yes, how about after lunch" at 2 PM kills the lead-in branch;
     - checks.test `correctsAddress("Yes, that's later but fine")` kills "than I hoped". That needed a unit test: after m3, "see you
       later but that's fine" is a change, so no brain turn reaches BUT_FINE with a bare "later".
   - **m3: fixed.** "later" after "you" or "ya" is no change only where the clause ends or "if", "when" or "then" follows. "Yes, or can I
     see ya later in the week?" and "Yes, or could I see you later in the week?" go to the model on both calendars. Round 3's genuine yeses
     still book: "see you later", "talk to you later", "I'll call you later if anything changes", "catch you later, bye".
   - **m5: corrected.** The first round's concerns heading now says that C1 and I2 broke (c) and (a).
   - **m2 and m4 stay carries:**
     - **m2:** K9's other endings ("...but fine, thanks", "...but it works", "...later than I'd like but fine") ask for the address
       again or go to the model. That is the safe side: (a) holds, at the cost of one question.
     - **m4:** an "O" after the digits ("078 05 112 O") is not read, because after digits it may be a unit letter ("Apt 12 O"). Unlabelled
       nine digits with an O are read back, like any unlabelled nine digits (EN613 I1's ZIP+4 rule).
6. **Two new pins for round 0 mutants.** The new rules made two of round 0's mutants survive, so I added a pin for each:
   - "Yes, anything after lunch?" at 2 PM for the question branch;
   - "Yes, that's later than I hoped but fine, we're on Elm now" for BUT_FINE's end-of-turn anchor. "moved" now catches "...but fine, I
     moved".

### Tests
- **Failing first** (`19964d76` on 827b87b1's sources): brain.test.ts **39 failed / 400 passed (439)**.
  - C1: 13 turns read back.
  - I1: 24 phrasings booked.
  - I2: "Yes, I moved, ..." booked the held address.
  - m3: "see ya later in the week?" booked.
  - The moved S5 pin, the new S5 yeses, the lead-in pin and numbers.test's guard passed already.
- **The final tests on 827b87b1's sources:**
  - brain.test.ts 39 failed / 400 passed;
  - checks.test.ts 1 failed / 28 passed (correctsAddress's move lines);
  - numbers.test.ts 12/12.
- **Test edits in the fix commit:**
  - the "free" lines of I1 (the money rule's answer, as on base);
  - "see you later but that's fine" left I2's list (a change after m3; pinned at unit level instead);
  - the correctsAddress unit test;
  - the two round 0 pins.
- **After the fix:** brain.test.ts **439/439**, checks.test.ts **29/29**, numbers.test.ts **12/12**.
- **Under the lock** (`Worktrees\e2e.lock`, holder "lane 2 Task C392 fix round 1 gate 2026-11-06T20:38:58Z"; free when taken; released at
  20:45:26Z):
  - whole unit suite: **389 files, 9,372 / 9,372**;
  - receptionist integration: **6 files, 43 / 43**;
  - `npm run typecheck`: clean (exit 0);
  - `npm run lint`: 0 errors (the same 2 warnings in .superpowers mock files);
  - the mutants (below).
- **Push.** `origin/feat/lane2-c392` 827b87b1..62c1f4e2, fast-forward, no force.
- Not run, because the brief puts them outside this gate: gen:types (no migration), test:db, build, e2e.

### Mutants (each run file by file on brain, checks and numbers.test; outside the lock and again under it; all killed both times)
| Item | Mutant | Result |
|---|---|---|
| C1 | sensitiveSaid reads only the "oh" as zero reading | killed, 13 failed |
| C1 | maskTurn masks only that reading's runs | killed, 3 failed (the dash forms keep "45 dash") |
| I1 | no dayDisagrees | killed, 24 failed |
| I1 | the side of noon never checked | killed, 18 failed |
| I1 | no goodbye: every weekend word a change | killed, 3 failed |
| I1 | "until noon" needs no verb | killed, 1 failed |
| I2 | CORRECTION without moved and new address | killed, 2 failed |
| m1 | no word boundary before oh or O | killed, 1 failed |
| m1 | no lead-in branch in WEEKEND_ASKED | killed, 1 failed |
| m1 | BUT_FINE without "than I hoped" | killed, 2 failed |
| m3 | "later" after you or ya never a change (round 0's guard) | killed, 1 failed |
| K2 (round 0, re-run) | no "oh" or O as a zero / no OH_AFTER / O joins no run | killed, 8 / 2 / 2 failed |
| S5 (round 0, re-run) | weekend and lunch a change anywhere / no question branch / "ya" / noon after "until" | killed, 14 / 1 / 1 / 2 failed |
| K9 (round 0, re-run) | no BUT_FINE / BUT_FINE need not end the turn | killed, 2 / 1 failed |

Before the two new pins, round 0's "no question branch" and "BUT_FINE need not end the turn" mutants survived the fix: PM_DAY now catches
"anything after lunch?" at 9 AM, and "moved" catches "...but fine, I moved". The pins kill both.

### Concerns
- **I3 is open (bar c, pre-existing).** Three SSNs said in words with an "oh" filler at the edge are read back. One of them, in tens words,
  is also stored word for word. A checked direction is in item 4. It is your call.
- **A phone number with a plain trailing "oh" after a generic label is refused again** (bar b, as on base). "12 Main Street, my number is
  312 555 123 oh" is refused, so said twice at the address question it ends in a message.
  - Head read it back, because OH_AFTER read the zero. Base refused it. C1's "oh as said" reading refuses it again.
  - The same reading is what refuses "my social is 123456789 oh", and the ruling takes either reading.
  - The phone number in words ("three one two five five five one two three, oh"), and with the "oh" inside, are read back.
- **"free" is a price to the money rule** (moneyQuestion, pre-existing). "Yes, I'm free after lunch" at 9 AM, "Yes, I'm free this weekend"
  and "Yes, I'm only free on weekends" pass the call to a person instead of the model, as on base. "I'm free after lunch" at 2 PM books.
- **"Yes, have a good lunch" now goes to the model.** It booked at the first round's head. GOODBYE takes only the weekend. That is the safe
  side.
- **"Yes, I moved the car" and the like ask for the address again** (I2). That is the safe side.
- **"see you later" followed by more words is now a change** (m3). For example: "Yes, see you later this week", and "see you later but
  that's fine", where on HOME the "but" asked for the address before. That is the safe side.
- **Process.** For the failing-first counts on 827b87b1's sources, and for the scratch probe and the I3 check, I copied the fix's
  `checks.ts` and `numbers.ts` aside, checked out head's copies with `git checkout --` on those two paths, and copied the fix back. I
  confirmed each restore with a sha1 check, or with `git diff --stat` and a grep for the prototype. No stash was used. The scratch probe
  files are deleted.

## Fix round 1b (EN627; review I3)

Base 62c1f4e2. Branch `feat/lane2-c392`. Package: `task-c392-package-fix-1b.diff` (62c1f4e2..HEAD, 3 files, +49/-14). No migration. Concern
2 of fix round 1 ("my number is 312 555 123 oh" refused, as on base) is carry **C393** and is left as it is.

### Commits
- `bf00ce6d` test(receptionist): C392 fix round 1b (EN627 I3), an SSN in words with an 'oh' filler, failing first
- `80c498c2` fix(receptionist): C392 fix round 1b (EN627 I3): a stand-alone 'oh' filler is no digit in a third SSN reading, own labels only
- `39c9e7aa` test(receptionist): C392 fix round 1b (EN627 I3), a leading 'oh' filler before an SSN in tens words is stored masked

### The fix (fix round 1's checked direction)
- **numbers.ts `fillerless`.** A stand-alone "oh", between punctuation or the turn's edges (`(^|[,.;!?]\s*)oh(?=\s*(?:[,.;!?]|$))`), becomes
  "uh". It is the same length, so every place in the turn is kept.
- **checks.ts `READINGS`.** Three readings: "oh" or O next to a digit as a zero; left as said; and the filler reading, with oh false.
  - `sensitiveSaid` refuses when any reading is sensitive.
  - In the filler reading only findSensitive and SSN_SAID's own-label branch count (`ssnLabel`, group 1). The generic labels (number, id,
    #) never count there.
  - `maskTurn` masks each run of the turn that a run found in any reading overlaps. The filler reading's runs stop short of the filler.
- **Results.**
  - Refused at the address question, never held, nothing booked or held in a yes, and no value in a call back:
    - "12 Main Street, my social is one two three four five six seven eight nine, oh", stored "12 Main Street, my social is [number]";
    - "12 Main Street, my social is, oh, one two three four five six seven eight nine", stored "..., my social is, [number]";
    - "12 Main Street, my social is one twenty three dash forty five dash sixty seven eighty nine, oh", stored "..., my social is [number]";
    - "12 Main Street, my social is, oh, one twenty three dash forty five dash sixty seven eighty nine", stored "..., my social is, [number]".
  - Still read back (the guard):
    - "12 Main Street, my number is three one two five five five one two three, oh" (a phone number with a pause, after a generic label);
    - "12 Main Street, my cell is 312 555 0100, oh, and the gate code is 1234".
  - Every other probe turn is unchanged. Fix round 1's 105-line probe, re-run on 80c498c2, differs from 62c1f4e2 only in the three I3 lines.

### Tests
- **Failing first:**
  - `bf00ce6d` on 62c1f4e2: brain.test.ts **3 failed / 440 passed (443)**. The three I3 turns were read back; the guard passed already.
  - `39c9e7aa`'s case on 62c1f4e2's sources: read back. With all four I3 cases: **4 failed / 440 passed (444)**.
- **After the fix:** brain.test.ts **444/444**, checks.test.ts **29/29**, numbers.test.ts **12/12**.
- **Under the lock** (`Worktrees\e2e.lock`, holder "lane 2 Task C392 fix round 1b gate 2026-11-06T20:49:54Z"; free when taken; released at
  20:54:37Z):
  - whole unit suite: **389 files, 9,377 / 9,377**;
  - receptionist integration: **6 files, 43 / 43**;
  - `npm run typecheck`: clean (exit 0);
  - `npm run lint`: 0 errors (the same 2 warnings in .superpowers mock files);
  - the mutants (below), run again under the lock with the same results.
- **Push.** `origin/feat/lane2-c392` 62c1f4e2..39c9e7aa, fast-forward, no force.
- Not run, because the brief puts them outside this gate: gen:types (no migration), test:db, build, e2e.

### Mutants (on brain, checks and numbers.test, run file by file)
| Mutant | Result |
|---|---|
| no filler reading (READINGS without it) | killed, 4 failed |
| the filler reading counts the generic labels too | killed, 1 failed (the phone guard is refused) |
| maskTurn matches the filler reading's runs by start only | killed, 1 failed (`39c9e7aa`'s case: the tens-word SSN stored as said) |

The third mutant survived until `39c9e7aa`'s case was added. With a leading filler, "one two three ..." is still masked by maskVoice, so
only the tens-word form shows the gap.

### Concerns
- **C393 is left as ruled.** "my number is 312 555 123 oh" (a plain trailing "oh", in digits, after a generic label) is refused, as on base.
- **Wider than the review's three turns.** The filler reading also catches an unlabelled SSN in words with a filler at its edge, for
  example "one two three dash four five dash six seven eight nine, oh", through findSensitive's 3-2-4. No probe turn of a phone or an
  address changed.

## Fix round 2 (EN629; review task-c392-review.md, Re-check 1: R1, R2, R3, n1, n2)

Base 39c9e7aa. Branch `feat/lane2-c392`. Package: `task-c392-package-fix-2.diff` (39c9e7aa..HEAD, 4 files, +66/-49). No migration. n1
("...eight nine oh" said with no pause) is carry **C394** and is left as it is. n2 is moot: the logic it mutated is gone.

### Commits
- `1fc81692` test(receptionist): C392 fix round 2 (EN629), re-check 1's turns, failing first
- `46380f2d` fix(receptionist): C392 fix round 2 (EN629): every lunch and noon word to the model again, the 'oh' filler blanked with a fourth reading, an old address or a relocation is a correction

Both commits were amended before any push: `1fc81692` for a count in its message (36, not 35), and `46380f2d` for a lost space in the
READINGS line.

### Items
1. **R1: S5 narrowed, as ruled (EN629).**
   - **Removed** from checks.ts: WEEKEND_ASKED, WHEN_WORDS, WEEKEND, NOON_WORD, PM_DAY, AM_DAY, DAY_LEFT, `dayDisagrees`, and MENTION's
     "until noon" guard.
   - **A weekend or lunch word** (`DAY_WORD`) is a change, as on 8a7536ee. The only exception is a goodbye that ends its clause (`GOODBYE`):
     "have a nice/good/great/lovely/wonderful weekend", "enjoy your/the weekend".
   - **Noon** is a time named again, as on base. It is the read-back's own only at 12 PM.
   - **"see you/ya later"** at a clause end (or before "if/when/then") stays a yes, through CHANGE's m3 guard.
   - **Booked, at every read-back where it was probed:** "Yes, have a nice weekend", "Yes, thanks, have a good weekend", "Yes, enjoy your
     weekend", "Yes, see ya later", "Yes, have a great weekend, see you Tuesday" and "Yes, you too, have a nice weekend".
   - **Books nothing on either calendar at the 9 AM, 2 PM and Saturday read-backs:**
     - all 24 of I1's phrasings;
     - all 17 of R1's phrasings;
     - "Yes, I have a busy weekend";
     - "Yes, I have a good weekend shift".
     The model answers each. The four with "free" pass to a person through the money rule, as on base.
   - **The brief's two turns go to the model, by EN629.** "Yes, I'll be home after lunch" and "Yes, I'll be there, I'm at work until noon"
     go to the model at every read-back and are no longer booked.
     - Why: S5's lunch and noon logic kept booking times the caller had ruled out (I1, then R1).
     - Every lunch or noon word now goes to the model, as on base. That replaces EN626's 2 PM ruling.
   - **Probe against base:** every lunch and noon yes has 8a7536ee's outcome. Base differs only in the goodbyes, "see ya later" and K9
     (all booked now), "see you later this week" (now the model, m3), and the moves (I2, R3: now the address question).
2. **R2 (bar c, pre-existing): fixed as the reviewer checked.**
   - numbers.ts `FILLER_OH` also takes an "oh" before punctuation that follows no number. The lookbehind keeps the zero in "...one one two oh,
     oh".
   - `fillerless` blanks a filler with spaces of the same length, so a number reads across it.
   - checks.ts `READINGS` gains `{ oh: true, filler: true }`.
   - Each of these is refused at the address question, never held, nothing is booked or held in a yes, a call back carries no value, and
     each is stored as "12 Main Street, my social is [number]":
     - "my social is oh, one two three four five six seven eight nine";
     - "my social is one two three, oh, four five, six seven eight nine";
     - "my social is 123, oh, 45 6789";
     - "my social is O 7 8 0 5 1 1 2 0, oh".
   - "my social is oh seven eight oh five one one two oh, oh" stays refused. It is pinned.
   - **Probe:** 63 address turns. They include round 1's guards and the 13 guards re-check 1 names by text, among them the phone numbers,
     gate codes, ZIPs and unit with an "oh" filler, and C393's two. Against 39c9e7aa only R2's four changed. I did not have the re-check's
     full list of 46.
3. **R3 (bar a, pre-existing): fixed.** CORRECTION gains relocated, elsewhere, somewhere else, and old address/place/house/home (beside I2's
   moved and new ...).
   - "Yes, that's my old address", "Yes, we relocated", "Yes, I live somewhere else now" and "Yes, I live elsewhere now" ask for the address
     on HOME.
   - checks.test pins correctsAddress for the first three.

### Tests
- **Failing first** (`1fc81692` on 39c9e7aa's sources): brain.test.ts **41 failed / 423 passed (464)**; checks.test.ts **1 failed / 28
  passed**.
  - R1/I1: 36 phrasings book at one or more read-backs.
  - R2: 4 read back.
  - R3: 1 test (three of its turns book).
  - The six weekend-only I1 phrasings and the "two oh, oh" zero pin pass already.
- **The fix commit's added pin** "Yes, I have a good weekend shift" also books on 39c9e7aa. With it, brain.test.ts gives **42 failed / 423
  passed (465)** on head's sources.
- **Test edits** (in `1fc81692`, by EN629):
  - S5's book list keeps only the goodbyes. "after lunch" at 2 PM, "at work until noon" at 2 PM, "anytime after lunch", "home until noon"
    and "ideally before lunch" moved to the books-nothing list.
  - I1's test now covers all three read-backs and R1's 17.
- **After the fix:** brain.test.ts **465/465**, checks.test.ts **29/29**, numbers.test.ts **12/12**.
- **Under the lock** (`Worktrees\e2e.lock`, holder "lane 2 Task C392 fix round 2 gate 2026-11-06T23:57:08Z"; released at 00:04:16Z):
  - Lane 1 held the lock for the AU-1 merge gate from 21:12:16Z. I waited with a background until-loop that took the lock atomically once
    it was free. Outside the lock I ran single test files only.
  - whole unit suite: **389 files, 9,398 / 9,398**;
  - receptionist integration: **6 files, 43 / 43**;
  - `npm run typecheck`: clean (exit 0);
  - `npm run lint`: 0 errors (the same 2 warnings in .superpowers mock files);
  - the mutants (below), run again under the lock with the same counts.
- **Push.** `origin/feat/lane2-c392` 39c9e7aa..46380f2d, fast-forward, no force. origin feat is still 8a7536ee.
- Not run, because the brief puts them outside this gate: gen:types (no migration), test:db, build, e2e.

### Mutants (on brain, checks and numbers.test, run file by file; 506 tests a run; each killed)
| Item | Mutant | Result |
|---|---|---|
| R1 | lunch and weekend words no change (no DAY_WORD) | killed, 35 failed |
| R1 | no goodbye (every weekend word a change) | killed, 4 failed |
| R1 | any word before "weekend" makes a goodbye (round 1's GOODBYE) | killed, 1 failed ("a busy weekend") |
| R1 | a goodbye need not end its clause | killed, 1 failed ("a good weekend shift") |
| R2 | no fourth reading | killed, 1 failed |
| R2 | a filler becomes "uh" (round 1b), not spaces | killed, 2 failed |
| R2 | no "oh" before punctuation as a filler (round 1b's FILLER_OH) | killed, 1 failed |
| R2 | the filler "oh" may follow a number | killed, 1 failed ("...two oh, oh") |
| R3 | CORRECTION without the R3 words | killed, 2 failed |
| earlier, re-run | C1 one reading; I3 no filler readings / generic labels / start-only mask; I2 no moved; m1 boundary / "than I hoped"; m3; K2 three; S5 "ya"; K9 two | each killed (22, 9, 1, 1, 2, 1, 2, 1, 9 / 2 / 3, 1, 2 / 1 failed) |

### Concerns
- **Lost bookings, on the safe side.** S5's lunch and noon yeses no longer book, "Yes, I'll be home after lunch" among them. The model
  answers them, as on base.
- **"Yes, until noon" books again at a 12 PM read-back** (noon is the read-back's own), as on base.
- **C393 and C394 are left as ruled.**
