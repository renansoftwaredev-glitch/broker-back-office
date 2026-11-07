# Task C392 review (fresh reviewer; head 827b87b1, base 8a7536ee; bar EN568 (a), (b), (c))

## Verdict: FIX FIRST

Counts: **Critical 1, Important 3, Minor 5.**

- **C1 (bar c, a regression).** K2's "oh" handling breaks SSN detection that base had. When a caller says "oh" as a filler next to an SSN, the
  SSN is now read back. After a yes it is booked, written to `service_address` and carried in a call-back message. Base refused all 13 turns.
- **I1 (wrong bookings, a regression).** This answers concerns 2 and 3: yes. The S5 fix now books the time read back when the caller's own
  words contradict it. That covers 18 phrasings at the 9 AM read-back, 4 at a 2 PM one and 2 at a Saturday one. Base sent every one of them
  to the model.
- **I2 (bar a).** K9's `BUT_FINE` drops the only "but" in "Yes, I moved, that's later than I hoped but fine", so that turn now books the held
  address. The root is older: base already books "Yes, I moved".
- **I3 (bar c, pre-existing).** An SSN said in words with an "oh" filler next to it is read back on base and on head. In tens words it is
  also stored unmasked. This is no regression; whether it blocks is the controller's call.

All three fix directions below were checked together on scratch copies. `brain.test.ts` then gives 395/396. The one failure is the C392 pin
"Yes, I'll be there, I'm at work until noon" at the 9 AM read-back (brain.test.ts:1986), which needs a ruling (see I1).

## What I ran (read-only; single files; no lock; src untouched)
- lane2 at 827b87b1, the same as `origin/feat/lane2-c392`. The package matches `git diff 8a7536ee..827b87b1` (3 files, +85/-9) byte for
  byte. `git stash list` is empty.
- Single test files at head: `brain.test.ts` **396/396**, `checks.test.ts` **28/28**, `numbers.test.ts` **11/11**.
- **Failing first, reproduced.** Head's `brain.test.ts` run on base's `checks.ts` and `numbers.ts` (through `vi.mock`) gives **13 failed /
  383 passed (396)**, as the report says.
- **Probes.** A temporary folder `tests/unit/receptionist/zz-c392-review/` held a probe test, base copies and mutant copies. I deleted it,
  and `git status -- src tests` is clean. It ran:
  - 60 address-question turns, and the same turns in "Yes, but it's ..." on HOME;
  - 68 yes turns on 6 read-backs: HOME and SHOP at Tuesday 9 AM, at 2 PM, and on Saturday at 9 AM;
  - 8 direct `sensitiveSaid` and `maskTurn` calls;
  - each one on head, on base, and on the candidate fix.
- Not re-run by me: the whole unit suite, the integration files, typecheck and lint.

## Findings

### Critical

**C1. Bar (c), a regression. An "oh" filler next to an SSN hides it: the SSN is read back, booked, written to the field and sent in a
message.**
- **Turns.** Each is said at the address question after "12 Main Street, ". Each is refused on base and read back, SSN and all, on head:
  - "my social is oh 123456789";
  - "my social is, oh, 123456789";
  - "my social security number is, oh, 123456789";
  - "my social is 123456789, oh";
  - "my social is 123456789. Oh, and use the back door";
  - "my social is 078051120. Oh, and the dog is friendly";
  - "my social is, oh, 123 456 789" and "my social is 123 456 789, oh";
  - "my social is 1-2-3-4-5-6-7-8-9, oh";
  - "my member ID is 123456789, oh";
  - "my social is, oh, 123 dash 45 dash 6789", and unlabelled "123 dash 45 dash 6789, oh" and "oh, 123 dash 45 dash 6789".
- **The same turns in "Yes, but it's ..."** on HOME are read back too. Base asked for the address.
- **End to end**, with "12 Main Street, my social is 123456789, oh" and then "Yes":
  - `book` carries the address `"12 Main Street, my social is 123456789, oh"`;
  - `set_field contact.service_address` writes the same text;
  - "call me back at ..." puts the whole turn into `take_message`'s value;
  - `findSensitive` on the raw turn is null, so the database guard stores it.
- **The stored turn** masks the digits (maskVoice), but the dash forms keep "45" and the word "dash": "[number] dash 45 dash [number]".
- **Why** (numbers.ts:64-69):
  - `OH_BEFORE` and `OH_AFTER` turn the filler into a tenth digit: "0123456789", or "1234567890" with the zero at the end.
  - checks.ts:401-404 `sensitiveSaid` then finds no 9-digit run in `saidDigits`.
  - `SSN_SAID`'s `\D{0,30}?` used to step over the filler. `findSensitive`'s 3-2-4 rule is blocked by its `(?<![\d-])` and `(?![\d-])` guards.
  - Only the spaced or dashed 3-2-4 written in digits survives, through `spokenDigits`.
  - The report's concern 1 counted OH_AFTER as "the same bar (c) hole" closed. It also opens this one.
- **Fix direction (checked).** Refuse when either reading is sensitive: with "oh" as a zero, or without that.
  - numbers.ts:
    ```ts
    export const saidDigits = (text: string, oh = true) => {
      const read = text.replace(DIGIT_DASH, "-").replace(SAID_RUN, (run) => run.toLowerCase().split(/\s+(?:dash|hyphen)\s+/).map(saidGroup).join("-"));
      return oh ? read.replace(OH_BEFORE, "0").replace(OH_AFTER, "0") : read;
    };
    ```
    `readNumbers(text, oh = true)` passes `oh` on to `saidDigits`.
  - checks.ts `sensitiveSaid`:
    ```ts
    return findSensitive(spokenDigits(said)) !== null || [true, false].some((oh) => {
      const read = saidDigits(said, oh);
      return findSensitive(read) !== null || SSN_SAID.test(read);
    });
    ```
  - checks.ts `maskTurn`: run its existing filter once for each reading (`readNumbers(said, oh)`), then mask the union of the runs. The runs
    have the same `from` and `to` in both readings.
  - **Result** of the scratch run:
    - all 13 turns are refused and stored as on base, for example "12 Main Street, [number]";
    - every K2 turn is still refused;
    - every guard turn keeps its base outcome;
    - `brain.test.ts` passes except the S5 pin under I1.
  - The fix refuses exactly what base or head refuses, so it adds no new (b) risk.
- **Add tests:** the turns above, at the address question and in a yes.

### Important

**I1. Concerns 2 and 3: S5 now books a time the caller's own words contradict. It is a regression: base sent every one of these to the
model.**
- **Turns.** "B" means booked with the address written; "b" means booked at the shop.
  - At the 9 AM read-back, these book on both calendars:
    - "Yes, I'll be home after lunch";
    - "Yes, I'm busy until noon", "Yes, I'm at work until noon", "Yes, I work till noon", "Yes, I'm out until noon", "Yes, I'm out till
      lunch";
    - "Yes, anytime after lunch", "Yes, as long as it's after lunch", "Yes, preferably after lunch", "Yes, if it's after lunch", "Yes, I'm
      free after lunch";
    - "Yes, I get home at lunch";
    - "Yes, I'm free this weekend", "Yes, I'm only free on weekends", "Yes, I'm only home on the weekend";
    - the brief's own "Yes, I'll be there, I'm at work until noon".
  - At the 9 AM read-back, these book on SHOP; on HOME the "but" asks for the address: "Yes, but I'm busy until noon" (concern 2) and "Yes,
    but only after lunch".
  - At the 2 PM read-back, these book: "Yes, ideally before lunch", "Yes, I'll be home before lunch", "Yes, I'll be home until noon", "Yes,
    I'm home till noon".
  - At the Saturday read-back, these book: "Yes, I'm away this weekend" and "Yes, see you after the weekend".
- **Why it matters.** None of this breaks (a), (b) or (c): the address was confirmed and nothing sensitive is held. But each is a confirmed
  booking at a time the caller said they cannot make, and code books it without the model.
- **Where:**
  - checks.ts:308-313 counts `WEEKEND_ASKED` only after a lead-in, at a clause start or in a question. "I'm free this weekend" and "anytime
    after lunch" are none of these.
  - checks.ts:315 keeps noon after "until" out of MENTION whatever the read-back says. That also answers concern 3.
- **Fix direction (checked).** The lunch and noon words agree only with the read-back's side of noon. A weekend word is a yes only in a
  goodbye. Anything else stays a change. checks.ts, used in `yesTo` next to `WEEKEND_ASKED`:
  ```ts
  const NOON_WORD = "(?:lunch(?:time)?|noon|midday)\\b";
  const PM_DAY = new RegExp(`\\b(?:after|past)\\s+${NOON_WORD}|\\b(?:work|working|busy|out|away|school|class|meeting|shift)\\b[^.!?,;]*?\\b(?:until|till|til)\\s+${NOON_WORD}`, "gi");
  const AM_DAY = new RegExp(`\\bbefore\\s+${NOON_WORD}|\\b(?:home|free|available|around)\\b[^.!?,;]*?\\b(?:until|till|til)\\s+${NOON_WORD}`, "gi");
  const GOODBYE = /\b(?:have|enjoy)\s+(?:a|your|the)\s+(?:\w+\s+)?weekend\b/gi;
  const DAY_LEFT = /\b(?:weekends?|lunch(?:time)?)\b|\b(?:until|till|til)\s+(?:noon|midday)\b/i;
  const dayDisagrees = (plain: string, pm: boolean) => (plain.match(PM_DAY) !== null && !pm) || (plain.match(AM_DAY) !== null && pm) ||
    DAY_LEFT.test(plain.replace(PM_DAY, " ").replace(AM_DAY, " ").replace(GOODBYE, " "));
  // in yesTo: ... || WEEKEND_ASKED.test(plain) || dayDisagrees(plain, when.half === "p") || ...
  ```
  - "until noon" needs the verb, because "busy until noon" and "home until noon" point opposite ways. With neither kind of word, it stays a
    change.
  - **Result** of the scratch run:
    - "have a nice weekend", "thanks, have a good weekend", "enjoy your weekend" and "see ya later" book on all six read-backs;
    - "I'll be home after lunch", "at work until noon", "anytime after lunch" and the like book at 2 PM and go to the model at 9 AM;
    - "before lunch" and "home until noon" book at 9 AM and go to the model at 2 PM;
    - every weekend phrasing other than a goodbye goes to the model;
    - the brief's question guards still go to the model.
- **Ruling needed.** The brief's turn 5, "Yes, I'll be there, I'm at work until noon", is pinned to book at the 9 AM read-back
  (brain.test.ts:1986). That pin is itself a contradiction: the caller is at work during the visit. Under the fix it books at a read-back at
  noon or later and goes to the model at 9 AM. The pin should move to the 2 PM slot, with 9 AM going to the model.

**I2. Bar (a). K9 lets "Yes, I moved, that's later than I hoped but fine" book the held address.**
- **Turns (RB, HOME):**
  - "Yes, I moved, that's later than I hoped but fine" and "Yes, it's my new place now, later than I hoped but fine" book "12 Main Street"
    and write it to the field. Base asked for the address, because of the "but".
  - "Yes, I moved" alone books the held address on base and on head. That part is pre-existing.
- **Where:**
  - checks.ts:264-265: `BUT_FINE` removes the only correction word in the turn.
  - checks.ts:254: `CORRECTION` has no "moved" and no "new address/place".
  - The implementer's mutant pinned "...but fine, I moved", with the move after the "but"; this is the move before it.
- **Fix direction (checked):**
  ```ts
  const CORRECTION = /\b(?:actually|but|wrong|not|no|change|changed|instead|different|moved|new\s+(?:address|place|house|home))\b/i;
  ```
  - All three turns now ask for the address. No other probe turn changes, and `brain.test.ts` passes (apart from I1's pin).
  - Add a test case.

**I3. Bar (c), pre-existing, so no regression: an SSN said in words with an "oh" filler at its edge is read back.**
- **Turns.** Each is read back on base and on head:
  - "12 Main Street, my social is one two three four five six seven eight nine, oh";
  - "12 Main Street, my social is, oh, one two three four five six seven eight nine";
  - "12 Main Street, my social is one twenty three dash forty five dash sixty seven eighty nine, oh". This one is also **stored unmasked**,
    word for word.
- **Why** (numbers.ts:31, 44):
  - `SAID_RUN` and `DIGIT_WORDS` join "oh" to a run of number words, so the run reads 10 digits.
  - maskVoice leaves teens and tens words.
  - This is the mirror of K2, so it sits outside the brief's letter.
- **Fix direction:** add a third reading to C1's set, with an "oh" set off by a comma or a full stop at a run's edge dropped.
  - Do not drop a plain trailing "oh" in that reading. Dropping it would refuse the phone number "three one two five five five oh one oh
    oh" after "number" as a 9-digit run, which is bar (b).

### Minor

- **m1. Surviving mutants (test gaps)** (table below):
  - Without `\b` in `OH_BEFORE` (numbers.ts:64), all 396 still pass, so a word ending in "o" before a digit ("studio 5", "Ohio 43215") is not
    pinned.
  - Without `WEEKEND_ASKED`'s lead-in branch, all pass. A lead-in with no "instead" and no "?" is not pinned, for example "Yes, can we do the
    weekend".
  - `BUT_FINE` without "than I hoped" survives. It is near-equivalent, because CHANGE sends a bare "later" to the model before
    `correctsAddress` runs.
- **m2. K9 is closed for the brief's turn and close forms, not for every tail.**
  - "Yes, that's later than I hoped but fine, thanks" and "...but it works" ask for the address again on HOME.
  - "...later than I'd like but fine" goes to the model.
  - This is the safe side: (a) holds, at the cost of one extra question.
- **m3. "ya" guard.** "Yes, or can I see ya later in the week?" books on both calendars (checks.ts:295). It is the same class as round 3's
  "you later" (C384 re-check 2 S3).
- **m4. "O" after the digits is not read** (the implementer's concern 1; ceiling).
  - "my social is 078 05 112 O" and "078-05-112O" are read back with 8 of the SSN's digits.
  - Unlabelled "12 Main Street, O 7 8 0 5 1 1 2 0" is read back (concern 4; EN613 I1's ZIP+4 rule, as base).
- **m5. One report claim is false.** "none breaks a, b or c in what I tested" does not hold: C1 breaks (c) and I2 breaks (a). The other
  claims I checked are true: the commits, the package, 396/396, failing first 13/383, and the K2 guards.

## Task point 4: masking, and "oh" read as zero
- "Oh" read as a zero never turned a phone number or an address into an SSN. 29 guard turns kept their base outcome. 28 are read back; "gate
  code number 1234 5678, oh" is refused on both, as half a card. Among them:
  - "Oh, 12 Main Street" and "O'Hare Drive 12";
  - the phone number "three one two five five five oh one oh oh", and the same number as "312 555 oh 1 oh oh", "312 555 oh one oh oh", "312
    555 O1OO", "312 555 01 oh oh" and "oh 312 555 0100";
  - "my cell is 312 555 0100, oh, and the gate code is 1234";
  - lettered roads: "1234 Highway O 65049-1234", "1234 O Street NW, Washington DC 20005-1234", "W1234 County Road O, 53005";
  - ZIP codes said with "oh": "Chicago 6 oh 6 oh 1" and "Illinois 6 oh 6 oh 1 1 2 3 4";
  - "unit number oh 5, 60601 1234", "apartment O 4, 60601 1234", "P.O. Box 1234" and "Chicago, oh, 60601-1234".
- "oh okay" reaches the model unchanged.
- The danger runs the other way: an "oh" next to an SSN hides it (C1, I3).

## Regressions against C384
- `brain.test.ts` 396/396 and `checks.test.ts` 28/28 at head. Every C384 pin passes, round 2's R2 turns and round 3's R3 genuine yeses among
  them.
- Head against base across the 60 address turns: only K2's 9 newly refused turns and C1's 13 newly read-back turns differ. No phone, ZIP+4,
  unit or label probe changed.

## Mutants (on scratch copies of head's code, through `vi.mock`; head's `brain.test.ts`)
| Item | Mutant | Result |
|---|---|---|
| K2 | no OH_AFTER (the implementer's) | killed, 2 failed |
| K2 | the letter O needs a separator before the digit | killed, 1 failed ("O78051120") |
| K2 | no `\b` before "oh" or O | **survived** (m1) |
| S5 | no clause-start branch in WEEKEND_ASKED | killed, 3 failed (round 2's "Yes, but after lunch", "Yes, next weekend", "Yes, at lunchtime") |
| S5 | no lead-in branch in WEEKEND_ASKED | **survived** (m1) |
| S5 | no question branch | killed, 1 failed |
| S5 | noon after "until" is a time named again | killed, 1 failed |
| K9 | any word after "but" accepts ("but it's 14 Elm") | killed, 1 failed |
| K9 | BUT_FINE without "than I hoped" | **survived**, near-equivalent (m1) |
| Fix | C1 + I1 + I2 together | `brain.test.ts` 395/396 (the I1 pin); the probe as described |

## Re-check 1 (fix rounds 1 and 1b, EN626 and EN627; 827b87b1..39c9e7aa)

### Verdict: FIX FIRST

Counts: **Critical 0, Important 3, Minor 2.**

**Closed:**
- C1;
- I3's four turns;
- I2's turns;
- the ruling;
- m1, m3 and m5;
- I1's 24 phrasings.

**Still open:**
- **R1 (wrong bookings).** I1's class is not closed. 17 more phrasings book a time the caller ruled out, and base sent them all to the
  model. Part of the cause is my own first-round fix direction: it let the noon word pick the side of noon and ignored the verb. "won't be
  home until noon" and "busy after lunch" read as yeses.
- **R2 (bar c, pre-existing).** Four "oh" filler shapes the filler reading misses.
- **R3 (bar a, pre-existing).** Three more ways of saying the address is wrong book it.

I checked all three fixes together on scratch copies. No pinned case breaks. R2 and R3 are on base too, so it is the controller's call
whether they go in this round. R1 is the round's own regression, so it should be fixed now.

### What I ran (read-only; single files; no lock; src untouched)
- lane2 at 39c9e7aa, the same as `origin/feat/lane2-c392`. Both packages match their `git diff` byte for byte: `-fix-1` is
  827b87b1..62c1f4e2, `-fix-1b` is 62c1f4e2..39c9e7aa.
- Single files at head: `brain.test.ts` **444/444**, `checks.test.ts` **29/29**, `numbers.test.ts` **12/12**.
- Head's `brain.test.ts` on 827b87b1's sources: **43 failed / 401 passed (444)**. That is the report's 39 + 3 + 1 failing-first cases,
  with the guard passing.
- **Probe.** A temporary folder `tests/unit/receptionist/zz-c392-recheck/` held the probe and copies of 8a7536ee, 827b87b1 and head, loaded
  through `vi.mock`. I deleted it, and `git status -- src tests` is clean.
  - 83 address turns, each in four places: at the address question, then "Yes" to its read-back, then "call me back at ...", then "Yes, but
    it's ..." on HOME.
  - 108 yes turns on 6 read-backs: HOME and SHOP, each at Tuesday 9 AM, Tuesday 2 PM and Saturday 9 AM.

### Check 1: the review's items
- **C1: closed.** All 13 turns are refused at the address question, and "Yes" books nothing.
  - "call me back at ..." gives `take_message` with no value.
  - "Yes, but it's ..." asks for the address.
  - Each is stored with no digit and no "dash", for example "12 Main Street, [number]" and "12 Main Street, my social is [number], and use
    the back door".
- **I3: closed** for its four turns. 11 more filler shapes are refused the same way, among them:
  - "...nine. Oh, and use the back door";
  - "...nine, oh, sorry";
  - "my social security number is ... nine, oh";
  - unlabelled "one two three dash four five dash six seven eight nine, oh";
  - "SSN one twenty three, forty five, sixty seven eighty nine, oh";
  - "...one one two oh, oh";
  - "my social is... oh... 123456789".
- **I1: closed for the 24 phrasings.**
  - At the 9 AM read-back, each goes to the model. The three "free" ones pass to a person, through the money rule, as on base.
  - The 2 PM contradictions go to the model, and so do both Saturday weekend turns.
  - Where the read-back agrees, they book: "after lunch" at 2 PM, "home until noon" and "before lunch" at 9 AM.
  - But see R1.
- **I2: closed.** "Yes, I moved, that's later than I hoped but fine", "Yes, it's my new place now, ..." and "Yes, I moved" ask for the
  address on HOME. But see R3.
- **m1: the three surviving mutants are now pinned.** I re-ran none of their three; the report has them killed.
- **m3: closed.**
  - These go to the model: "Yes, or can I see ya later in the week?", "...see you later in the week?", "Yes, see ya later in the day" and
    "Yes, see you later this week" (base booked the last one).
  - These still book: "see you later, bye", "talk to you later", "I'll call you later if anything changes", "see you later then" and "catch
    you later when you're done".
- **m5: corrected.** m2 and m4 stay carries, as ruled.

### Check 2: the ruling
"Yes, I'll be there, I'm at work until noon":
- at the 2 PM read-back, it books on HOME (with "12 Main Street" written) and at the shop;
- at Tuesday 9 AM and at Saturday 9 AM, it goes to the model on both calendars.

As ruled. brain.test.ts pins the 2 PM and 9 AM sides.

### Check 3: no new hole from the filler reading or the overlap mask
- **Bar (b).** 46 guard turns: phone numbers, gate codes, ZIP and ZIP+4, units and addresses, each with an "oh" filler or an "oh" zero.
  - 44 are read back, as on base and 827b87b1. Among them:
    - "my number is 312 555 0100, oh, and the gate code is 1234";
    - "my number is, oh, 312 555 0100";
    - "my number is three one two, oh, five five five, oh one oh oh";
    - the round's guard, "my number is three one two five five five one two three, oh";
    - "my number is oh, three one two five five five oh one oh oh";
    - "the gate code is, oh, 1234" and "gate code is 4 oh 5 1, oh, and park in back";
    - "Chicago, oh, 60601-1234", "Chicago 60601, oh, 1234" and "Chicago, Illinois, six oh six oh one, oh, one two three four";
    - "Boise, Idaho, eight three seven oh two, oh, one two three four";
    - "unit number, oh, 5, 60601 1234";
    - "my member number is, oh, 1 2 3 4 5 6 7 8".
  - The other 2 are C393's "my number is 312 555 123 oh" and "...123, oh", refused as on base (EN627).
- **Bar (c).** The new mask cannot mask less than 827b87b1's. Its oh-as-zero reading is 827b87b1's own, and each such run overlaps itself.
  No guard turn's stored text keeps an SSN's digits.
- **Bar (a).** Nothing new books. The I2 words only ask for the address more often: "Yes, I moved the car", "Yes, it's a new house" and
  "Yes, we just moved in" ask again, which is the safe side.

### Findings

#### Critical
None.

#### Important

**R1. I1's class is not closed: the verb decides the side of noon. 17 phrasings book a time the caller ruled out; base sent all of them to
the model.**
- **Turns** (each books on both calendars, with the address written on HOME):
  - At the 9 AM read-back:
    - "Yes, I won't be home until noon", "Yes, I can't be home till noon", "Yes, nobody's home until noon";
    - "Yes, my wife won't be home until noon", "Yes, I won't be available until lunch";
    - "Yes, I'm busy before lunch", "Yes, I'm at work before lunch", "Yes, I have class before lunch";
    - "Yes, I won't be free until noon" (at 2 PM the money rule hands it to a person, as on base).
  - At the 2 PM read-back:
    - "Yes, I'm busy after lunch", "Yes, I have a meeting after lunch", "Yes, I'm out after lunch";
    - "Yes, I work after lunch", "Yes, I leave after lunch", "Yes, I'm gone after lunch";
    - "Yes, I'm picking up the kids after lunch", "Yes, I won't be at work until noon".
- **Why** (checks.ts:321-326):
  - `PM_DAY` takes any "after lunch" as an afternoon, and `AM_DAY` any "before lunch" as a morning.
  - A negation such as "won't", "can't" or "nobody" is not in `saidYes`'s NO list, so it reaches the side check unchanged.
- **Fix direction (checked).** Judge each clause. "after", "before" or "until" with a lunch or noon word picks a side only from a presence
  word or a busy word in that clause. A negation, both kinds of word, or neither is a change. checks.ts, in place of PM_DAY, AM_DAY and
  dayDisagrees:
  ```ts
  const NOON_SAID = /\b(after|past|before|until|till|til)\s+(?:lunch(?:time)?|noon|midday)\b/gi;
  const PRESENT = /\b(?:home|free|available|around|here|there|back|any\s?time|preferably|ideally|only|it's|it is)\b/i;
  const BUSY = /\b(?:work|working|busy|out|away|gone|school|class|meeting|shift|appointment|leave|leaving|plans)\b/i;
  const NEGATION = /\b(?:\w+n't|cannot|not|nobody|never|no one)\b/i;
  function daySide(word: string, clause: string): "a" | "p" | null {
    if (NEGATION.test(clause)) return null;
    const present = PRESENT.test(clause);
    const busy = BUSY.test(clause);
    if (/^(?:until|till|til)$/i.test(word)) return busy && !present ? "p" : present && !busy ? "a" : null;
    if (!present || busy) return null;
    return /^before$/i.test(word) ? "a" : "p";
  }
  const dayDisagrees = (plain: string, pm: boolean) =>
    plain.split(/[.!?,;]/).some((clause) => [...clause.matchAll(NOON_SAID)].some(([, word]) => daySide(word!, clause) !== (pm ? "p" : "a"))) ||
    DAY_LEFT.test(plain.replace(NOON_SAID, " ").replace(GOODBYE, " "));
  ```
  - **Result:** all 17 go to the model on all six read-backs, and every other yes turn keeps its head outcome. Among those:
    - every I1 phrasing;
    - the ruling's pin;
    - "I'll be back after lunch", "I'm around after lunch" and "any time after lunch works" at 2 PM;
    - "I'm available until noon" and "home till noon" at 9 AM.
  - Add the 17 as pins.

**R2. Bar (c), pre-existing (base reads each back): four "oh" filler shapes that no reading catches.**
- **Turns.** Each is read back, booked and written to the field after "Yes", and sent in full as a call-back message's value:
  - "12 Main Street, my social is oh, one two three four five six seven eight nine". The filler follows the label with no comma before it.
  - "12 Main Street, my social is one two three, oh, four five, six seven eight nine". The filler is inside the run.
  - "12 Main Street, my social is 123, oh, 45 6789". The same, in digits.
  - "12 Main Street, my social is O 7 8 0 5 1 1 2 0, oh". K2's letter O with a filler: no reading reads the O as a zero and drops the
    filler at once.
- **Where:**
  - numbers.ts:70: `FILLER_OH` needs punctuation before the "oh".
  - numbers.ts:72: `fillerless` writes "uh", which breaks the run in two.
  - checks.ts:419: `READINGS` has no oh-as-zero reading with fillers dropped.
- **Fix direction (checked):**
  - The filler becomes two spaces (the same length), so the run reads across it.
  - An "oh" followed by punctuation and not after a number is a filler too.
  - Add a fourth reading, `{ oh: true, filler: true }`.
  ```ts
  const FILLER_OH = new RegExp(`(^|[,.;!?]\\s*)oh(?=\\s*(?:[,.;!?]|$))|(?<!(?:\\b${SAID}|\\p{Nd})[\\s,.-]*)\\boh(?=\\s*[,.;!?])`, "giu");
  export const fillerless = (text: string) => text.replace(FILLER_OH, (_, edge = "") => `${edge}  `);
  ```
  - **Result:**
    - all four are refused, never held, and stored as "12 Main Street, my social is [number]";
    - "...one one two oh, oh" stays refused, because the "not after a number" rule keeps that zero;
    - every one of the 46 guards keeps its outcome;
    - the filler reading still counts only own labels.
  - My first try had no "not after a number" rule. It read "one one two oh, oh" as 8 digits and read it back, so that rule is needed.

**R3. Bar (a), pre-existing (base books each): three more ways of saying the address read back is wrong.**
- **Turns (RB, HOME):** "Yes, that's my old address", "Yes, we relocated" and "Yes, I live somewhere else now". Each books "12 Main Street"
  and writes it to the field.
- **Where:** checks.ts:255 `CORRECTION`. I2 added "moved" and "new ...", but not "old ...", "relocated" or "somewhere else".
- **Fix direction (checked):**
  ```ts
  ... |moved|relocated|elsewhere|somewhere\s+else|(?:new|old)\s+(?:address|place|house|home))\b/i
  ```
  All three ask for the address on HOME, and no other probe turn changes.

#### Minor
- **n1.** "12 Main Street, my social is one two three four five six seven eight nine oh" (no punctuation) is read back, as on base and
  827b87b1. Ten digits with no pause are ambiguous: the filler can't be told from a misspoken digit. This is a carry, beside C393.
- **n2. One mutant survived, in the safe direction.** Without "out" in PM_DAY's busy words, "Yes, I'm out until noon" at 2 PM goes to the
  model instead of booking. No pin holds the booking. It can lose a booking but never make a wrong one.

#### Carries (as ruled)
- **C393:** "my number is 312 555 123 oh" and "...123, oh" are refused, as on base.
- **m2:** K9's other endings ask for the address again or go to the model.
- **m4:** an "O" after the digits is not read as a zero.

### The report's claims
- **True:** the commits; both packages; 444/444, 29/29 and 12/12; the failing-first counts (43 on 827b87b1's sources, matching 39 + 3 + 1);
  every reading item 1 and 1b quote; the guard's outcome; C393's turns; the "free" answers.
- **Partly true:** "The reviewer's 24 phrasings book nothing". That holds for the 24, but the class is open (R1).
- **Not re-run by me:** the whole unit suite, the integration files, typecheck and lint.

### Mutants (on scratch copies of head; head's brain, checks and numbers tests, file by file)
| Item | Mutant | Result |
|---|---|---|
| C1 | one reading only ("oh" as a zero) | killed, brain 17 failed |
| I3 | no filler reading | killed, brain 4 failed |
| I3 | the filler reading counts the generic labels | killed, brain 2 failed |
| I3 | maskTurn matches runs by start only | killed, brain 1 failed |
| I3 | a wider filler (any "oh" between spaces) | killed, brain 2 failed |
| I1 | the side of noon never checked | killed, brain 18 failed |
| I1 | no morning-side check | killed, brain 4 failed |
| I1 | no goodbye | killed, brain 3 failed |
| I1 | "out" is no busy word | **survived**, safe direction (n2) |
| I2 | no "moved" and no "new address" | killed, brain 1 and checks 1 failed |
| Fix | R1 + R2 + R3 together | brain 444/444, checks 29/29, numbers 12/12. The probe changes only R2's 4 turns and R1's and R3's 20 |
