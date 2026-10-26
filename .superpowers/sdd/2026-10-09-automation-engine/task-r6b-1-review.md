# Task R6b-1 review: the writing core (lane 2, `feat/lane2-r6b-1` 1d134c83 on feat 8a446a0e)

Reviewer: independent review, 2026-10-26. Read: the brief, the report, the package diff, spec "Structured writing", "The company-subject
rule (EN421)", "Footer" (EN424), rulings EN418/EN419/EN421/EN424 and EN428 C4, C5, C6, C8, C22, C23, C25, C31 (`r6-plan-preflight.md`), and
every new source file in the lane 2 worktree.

What I ran (lane 2 stack, 563xx; nothing committed; the tree is as I found it):
- A temporary probe test (`tests/unit/outreach/zz-review-probe.test.ts`, deleted) that runs `renderDraft` + `rulesCheck` on 46 adversarial
  inputs built on the fixture sheets. Results are quoted below as "probe".
- 28 of my own mutants on `rules-check.ts` (script in the session scratchpad; the file was restored byte for byte, `git status` clean),
  each run against `npx vitest run tests/unit/outreach`.
- `npx supabase test db supabase/tests/outreach_checks.test.sql`: 37/37 pass.
- `psql` in the lane 2 db container for the R6a-1 `place_id` check.
- No model call, no full suite, no Playwright, no reset.

## Verdicts on the implementer's choices

| Choice | Verdict |
|---|---|
| `runChecks` takes `render: RenderCtx`; `saveCheck` added to the seam | **Accept.** The renderer cannot build the intro check or the footer without the sender, postal address and link; keeping the save in lane 2's file is what C5 wants. Two fixes (Minor M3, M4): validate before rendering, and take the structure from the result. R6b-2 and R6b-3's briefs must be updated to the new signature. |
| Exact thank-you carve-out, answers only | **Accept.** C31's own fixture contradicts EN421's word list ("me"); a two-line exact list, answers only, refused in drafts and when bound to a fact that is not ours, is the least permissive way to honour both. Mutant X14 (prefix match) is killed by company_claim-13. Ask the coordinator to record it as the reading of C31. |
| Stricter company-subject rule (record-shaped only; `company_name` backs nothing) | **Accept the direction, not enough as built.** `company_name` backing nothing is right: otherwise "We work with HVAC businesses around Tampa Bay." bound to `company_name` passes, since HVAC and Tampa are allowlisted. But "told as a record" only removes modal words, so present- and past-tense claims bound to any of our findings pass (Important I1), and lead facts widen "our recorded action" beyond the spec (I6). |
| `ask_send` needs 2 findings or more | **Accept.** True and grammatical. The `{n}` value is checked exactly (probe: 6 on a 6-finding sheet passes, 3 is `SLOT`), but no fixture pins it (mutant X11 survives, I8). |
| `ai_scripts.never` left to the writer's prompt | **Accept in substance, record it as a deviation.** The lines are instructions (b2b pack: "Make income or earnings promises", "Automate LinkedIn actions; the AI drafts and a human sends"), not words to match. The spec's code-check list names them (Structured writing 7, last bullet), so this needs a ruling on record, and R6b-2's brief must carry the lines into the writer prompt. |
| Phrase texts `greet_team`, `greet_name`, `close_reply`, `followup_colleague`, the two subjects | **Texts accept; backing does not.** All are plain, name no tool, carry no listed word and say nothing about Trifecta. But `followup` and `followup_colleague` are not tied to the message they claim was sent (Critical C1), and `subject_question` promises a question the body may not hold (Minor M8). |

## Findings

### Critical

**C1. Follow-up phrases are not backed by the sent message: "I wrote on {day} about {topic}" can name a topic we never wrote about, and "I wrote" passes when a colleague wrote.**
`src/lib/outreach/rules-check.ts:200-203` (`slotValues`: `previous_send_day` is any `r.previousSendDay`, `finding_topic` is any finding's topic on the sheet), `src/lib/outreach/phrases.ts:34-35`, `src/lib/outreach/structure.ts:45-51` (`RenderCtx` has no record of what the earlier step said or who sent it).
- Failure: the sequence's step 2 brings "a new fact" (spec Sequences). The writer picks `followup` with the new finding's topic: "I wrote on Tuesday, Oct 20 about reviews." when step 1 was about online booking. Probe P17a: passes. After a mailbox move (`colleagueFirstName` = "Sam"), the writer picks `followup` instead of `followup_colleague`: "I wrote on Tuesday, Oct 20 about online booking and after-hours." from Sam's colleague's mailbox. Probe P17b: passes. The Fact check sees only the fact sheet, never our sent messages, so nothing later can catch either; this happens in normal operation, not only under attack. EN421 3 allows these phrases only as "backed by the sent message".
- Fix: add to `RenderCtx` the earlier sent step's record: `previous: {sentDay: string; topics: string[]; senderPersonId: string} | null` (topics = the finding topics bound in that step's passed check structure). In `slotValues`, for `later` phrases take `finding_topic` only from `previous.topics` and `previous_send_day` only from `previous.sentDay`; refuse `followup` when the earlier step's sender is not this sender, and `followup_colleague` when it is. Fixtures: wrong topic, `followup` after a move, `followup_colleague` without a move.

### Important

**I1. A claim about Trifecta passes the code layer when bound to any of our findings, as long as it has no modal word.**
`src/lib/outreach/rules-check.ts:223` (`backed`), `:56-57` (`NOT_RECORDED`).
- Failure (probe, all draft sentences, all PASS): "Our clients around Tampa get more booked jobs." bound to `finding:5001`; "We set up online booking for HVAC companies around Tampa."; "We helped HVAC businesses around Tampa answer every call." bound to the call finding; "We noticed your reviews have no replies." bound to the booking finding. EN421 4 allows company words only for "sentences about the prospect that mention us only as the actor of a recorded action … bound to that finding"; these are not about the prospect and not that finding's action. The Fact check is the only backstop, with a bounded but non-zero miss rate (spec: about 3/n).
- Fix (cheap, mechanical): a company-subject sentence backed by a finding must have its company words only as the subject of a closed list of observation verbs, and no other company word: `/(?<!\p{L})(?:we|i)\s+(?:called|read|looked at|checked|visited|tried|tested|noticed|found|saw|did not find|could not find|did not see)(?!\p{L})/`, and none of `our|ours|us|me|my|mine|ourselves|let's` or the company name. Optionally also require the verb to match the bound finding's kind (call verbs for call findings). Add the four probes above as `company_claim` fixtures.

**I2. Restricted words, company words and tool words slip through with accents, combining marks, small capitals, dotless i and lowercase "ai".**
`src/lib/outreach/rules-check.ts:140` (`LOOKALIKE` allows every Latin-script letter and every combining mark), `src/lib/outreach/words.ts:21` and `src/lib/proposals/modules.ts:87` (NFKC only: no mark stripping, no confusables), `src/lib/funding/claims.ts:85` ("AI" in capitals only).
- Failure (probe, all in answers, all PASS): "You can get crédit here."; "You can get credi̇t here." (a combining dot above the i, which renders as "credit"); "You can get ꜰᴜɴᴅɪɴɢ here." (small capitals, Latin script); "ᴡᴇ cut missed calls for HVAC companies around Tampa."; "ı can fix this for you in a day." (dotless i); "So wé fixed this for HVAC companies around Tampa."; "An ai receptionist answers every call.". The send gate checks only `company_name` for listed words, and the Fact check judges support, not words, so for the body nothing after this check refuses a listed word (EN419's default relies on it).
- Fix: in `wordProblems` refuse any combining mark left after NFC (`\p{M}`) and any letter that is not ASCII after `NFKD` + removing `\p{M}` (keeps "José", refuses small capitals and "ı"); match `bannedWordIn`, `isCompanySubject` and `unlisted` on `normalise(text).normalize("NFKD").replace(/\p{M}/gu, "")`; in outreach also refuse whole-word "ai" in any case. Fixtures for each form above.

**I3. Changed dates and times in words pass: lowercase month names and relative times.**
`src/lib/outreach/rules-check.ts:131` (a month counts only when capitalised), `:68-72` (`NUMBER_WORDS` has today, tomorrow, yesterday, tonight but no relative day or time words).
- Failure (probe, PASS, all bound to the call or booking finding): "We called your main line last night and it rang out." (the finding is Tuesday, Oct 20 at 7:40 PM); "We called your main line this morning and it rang out."; "We called your main line over the weekend and it rang out."; "We read your site in september and found no way to book online." (finding dated Oct 25). "A changed weekday or time" is a code-layer class in the spec.
- Fix: check unambiguous month names in any case (all but "may", "march", "august") and the abbreviations; add `morning afternoon evening night overnight weekend weekends week weeks month months year years ago recently lately last` to the checked words (allowed when in the bound facts). Fixtures for each.

**I4. A subject or sentence can hold line breaks and control characters; the spec's subject is "one fact-bound line".**
`src/lib/outreach/structure.ts:14, 27` (`text` has no character rule), `src/lib/outreach/rules-check.ts:212` (only slot values are checked for line breaks).
- Failure (probe, PASS): step 2, fact subject `"your booking page\r\nbcc: someone@example.com"` bound to `finding:5001`; a sentence `"Your site has no way to book online.\n\n-- \ndana, owner"`. `canonicalText` collapses the whitespace, so the hash of the checked text matches either layout: if R6c builds the subject from the structure, a header can be injected while the hash still matches.
- Fix: refuse `\p{Cc}`, U+0085, U+2028 and U+2029 in the subject and in every sentence (`STRUCTURE` or `LOOKALIKE`), and add `.regex(/^[^\p{Cc}\u{85}\u{2028}\u{2029}]*$/u)` to both `text` fields in the schema.

**I5. "As we discussed", "we spoke", "per our call" pass once an earlier email was sent, though the code says they are false at any step.**
`src/lib/outreach/rules-check.ts:147-153` (the comment) and `:225` (checked only when `!ctx.earlierStepSent`).
- Failure (probe, PASS): step 2, `earlierStepSent: true`: "As we discussed, your site has no way to book online." and "When we spoke, your site had no way to book online." bound to the booking finding. No conversation happened; only an email was sent.
- Fix: split the pattern. Email follow-up wording ("following up", "I wrote", "my last email") is allowed after a send; conversation wording ("as we discussed/agreed/promised", "we spoke/talked", "our conversation/call/chat", "per our call/conversation", "last time we") is refused in drafts at every step unless the context records a call or reply (`ctx.conversationOnRecord`). Fixtures at step 2.

**I6. Lead facts from the site, an audit or a person count as "our own recorded action"; the spec allows only findings.**
`src/lib/outreach/fact-sheet.ts:43, 115` (`OURS` = site, audit, person), used by `rules-check.ts:223`.
- Failure (probe, PASS): a site fact whose text is the prospect's own words, "About: We have served 500 Tampa homes since 1998", and the sentence "We have served 500 Tampa homes since 1998." bound to it. Every word, the number and the year are in the fact, and the sentence reads as Trifecta's claim. EN421 3 says "a fact sentence bound to a lead finding whose evidence is our own action"; a site fact's content is the prospect's statement, not our action.
- Fix: `ours` true only for findings and for `person` facts a person of ours recorded as an observation; `site` facts are `ours: false` (their content is theirs). I1's verb rule also closes this.

**I7. Free text may carry links, email addresses and lowercase names.**
`src/lib/outreach/rules-check.ts:116-135` (`unlisted` checks only digits, signs, a.m./p.m., date words and capitalised words).
- Failure (probe, answers, PASS): "You can see the full list at bit.ly/harbor-list."; "You can also write to dana.reyes@gmail.com instead."; "your neighbor cool breeze air answers every call.". A prospect's reply sits in the answer writer's prompt, so a link or address is the obvious injection payload, and a link in a cold email also hurts deliverability. Lowercase names are inside the spec's literal rule ("a capitalised word"), links and addresses are names the rule cannot see.
- Fix: refuse any token with "@", "://", "www." or a dotted host (`[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+` with a letter-only last label) unless it is the business's domain or appears in a bound fact. Fixtures in drafts and answers.

**I8. The tests do not fail for several broken rules: 12 of my 28 mutants survive, 9 of them real gaps.**
`tests/fixtures/outreach/adversarial.json`, `tests/unit/outreach/*.test.ts`. Survivors:
- X1: "?" removed from `NOT_RECORDED` (a question bound to our finding counts as a record);
- X2: follow-up wording not checked in answers;
- X3: lowercase weekdays pass;
- X7: no listed-word check on the footer (sender name, postal address, domain);
- X8: hidden characters (`\p{Default_Ignorable_Code_Point}`) not refused. `fold` deletes them before word matching, so only `LOOKALIKE` refuses them, and no fixture has one;
- X11: `{n}` accepts any digit;
- X18: money and percent signs not checked when the digits are allowed (for example "$7 pages" bound to the 7-pages finding);
- X34: an unknown fact id is ignored when another id in the same sentence is known (another lead's id rides along);
- X38: the company name not detected when masks are present.
The other three survivors are X31c ("ourselves" dropped from the company words, trivial), and X35 (a.m./p.m. without a space) and X39 (`FIRST_SUBJECT` for library subjects), which are near-equivalent. 16 were killed: X4, X5, X6, X9, X10, X14, X19, X24, X25, X31a, X31b, X32, X33, X36, X37, X40. The spec asks for "each mutant killed by a fixture".
- Fix: one fixture per survivor (X31c "ourselves" too).

### Minor

**M1. Reply masks also hide unquoted text.**
`src/lib/outreach/rules-check.ts:35-44` (every `ctx.masks` entry is removed as whole words, quoted or not).
- Failure (probe Q3, PASS): with the reply "We fixed our missed calls last year." as a mask, the answer sentence "We fixed our missed calls last year." (no quotes) is not company-subject. EN421 1 masks the prospect's words only "inside quotation marks that matches their reply".
- Fix: split the context into `names` (masked as words) and `replyText` (masked only inside quotes).

**M2. The footer gets only the listed-word and vendor checks.**
`src/lib/outreach/rules-check.ts:260-265`.
- Failure (probe P20, PASS): a prospect domain "chatbot-hvac.example" puts a `TOOL_WORDS` word in the footer ("anywhere", spec 7). `LOOKALIKE` and `claimProblems` never see the sender name or postal address.
- Fix: run `wordProblems(r.footer, "footer")` minus `CONTENT`.

**M3. `runChecks` renders before it validates: malformed model output throws.**
`src/lib/outreach/checks-pipeline.ts:15-18`.
- Failure (probe P19): `{subject: {text: "x", facts: []}}` with no `sentences` throws "Cannot read properties of undefined (reading 'map')" instead of returning `STRUCTURE`. R6b-2's retry-on-refusal path then sees an exception, not a refusal.
- Fix: `safeParse` first; on failure return `{rendered: null, rules: STRUCTURE problems, fact: 'pending'}` (or make `input.structure: unknown` and parse inside).

**M4. `saveCheck` takes the structure and the result separately.**
`src/lib/outreach/checks-pipeline.ts:30-50`.
- Failure: a caller that saves an edited structure with an older result stores a structure whose hash and problems belong to another text.
- Fix: put `structure` (the parsed one) in `ChecksResult` and drop the separate argument.

**M5. A superseded revision keeps `passed = true`.**
`supabase/migrations/20261026082430_outreach_checks.sql:34`.
- Failure: a send that names an old check id (C6 says "newest passed revision", which reads two ways) can send the version a person edited away.
- Fix: `passed` generated as `… and superseded_by is null`, or a pgTAP case that pins the gate's choice now so R6c-1 cannot read it the other way.

**M6. `outreach_check_save` does not tie a first revision's enrollment or reply message to the lead.**
Same file, `:102-118`.
- Failure: a caller bug saves lead A's check under lead B's enrollment, and the gate later finds a passed check for B's step written from A's facts.
- Fix: for an enrollment, require `enrollments.contact_id = outbound_leads.contact_id`; for an answer, require the replied message's contact to be the lead's (22023).

**M7. The slot record does not fit the documented structured-output forms.**
`src/lib/outreach/structure.ts:12` (`slots: z.record(...)`).
- Problem: strict tool use and `output_config.format` need `additionalProperties: false` on every object (claude-api skill, Structured Outputs, JSON Schema limitations). On Claude Opus 5.5 and Sonnet 5.5, forced `tool_choice` returns a 400, so R6b-2 needs `strict: true` or `messages.parse` + `zodOutputFormat`, and a record cannot be expressed in either.
- Fix: `slots: z.array(z.strictObject({name: id, value: z.string().max(200)}))`, or one object per phrase.

**M8. `subject_question` ("A question for {business_name}") can head an email with no question.**
`src/lib/outreach/phrases.ts:47`.
- Problem: a subject that misdescribes the body is the one body-content item CAN-SPAM names.
- Fix: offer it only when a sentence ends with "?" (today only `ask_send`).

**M9. The footer's "we looked at {site} on {date}" uses the newest finding of any kind.**
`src/lib/outreach/structure.ts:65`.
- Failure: when the newest finding is a test call or a reviews check, the date is not a day we looked at the site.
- Fix: take the newest site-read finding's day (light or full audit site checks).

**M10. Small boundaries of the token rule.**
- Numbers are matched as single digit runs, so "40 times" passes beside "7:40 PM" (probe Q8). Read `\d+(?::\d+)?` and `\d+(?:[.,]\d+)*` as units.
- "May" and "Will" are exempt as sentence starters even when they are a month or a name (probe P21: "May is when the 7 pages of your site were read." passes). Do not exempt `DATE_NAMES`.
- Spaced letters ("f u n d s") pass. A rule refusing four or more single letters in a row is enough.

**M11. Fixture ids repeat.**
`tests/fixtures/outreach/adversarial.json`: `en421_edge-1` to `-8` are used by both a passing and a refused case, so a failure report is ambiguous. Number them once.

**M12. The listed words miss their inflections ("financial", "lenders", "investors", "credits", "funded"); spec gap, a ruling is needed.**
- Failure (probe P13, PASS): "You can get financial help from lenders, investors and credits once funded.".
- `OB_WORDS_FL` is the spec's literal list (R6a-4, whole words), so this is not R6b-1's defect. EN419's default ("funding, credit, income, profit and investment words refused") reads wider. Ask Renan whether to add the inflections (one line in `words.ts` and `private.ob_words()`, the parity test follows).

## The questions asked

- **`passed` in SQL, both checks (C4).** Yes: a stored generated column, `coalesce(rules_result = 'passed' and fact_result = 'supported', false)`. A null Fact check is never passed, nobody can write the column (pgTAP: 428C9 even for the service role), and the `(rules_result = 'passed') = (rules_problems = '[]')` check keeps the two Rules fields honest. The pgTAP file passes 37/37 on lane 2.
- **Revisions and `superseded_by` (C6).** Correct. There are three partial unique keys, the newest revision is locked `for update`, the next revision is computed in SQL, the previous one points at the new id, and a key held by another lead is refused (22023). Gaps: M5 and M6.
- **`company_name` on each row (C8).** Yes, `not null`, 1 to 100 characters, from the sheet's company facts. A missing name makes the insert fail (23514), which fails closed.
- **`private.ob_words()` parity.** It is the same 27 words in the same order (checked by eye and by the pgTAP literal, which `parity.test.ts` compares with `OB_WORDS_FL`). It is executable by no API role. It is a plain list: R6c-1 must fold and match whole words as `words.ts` does (Postgres 13+ has `normalize(text, NFKC)`), and should also apply I2's mark stripping.
- **The Claude call.** Not applicable: R6b-1 makes no model call, as the brief says (no SDK import in the diff). `rulesCheck` validates the structure with the zod schema before using it, but `runChecks` renders before that validation (M3). For R6b-2, from the claude-api skill:
  - forced `tool_choice` returns a 400 on Claude Opus 5.5 and Sonnet 5.5: use `auto` + `strict: true`, or `messages.parse` with `zodOutputFormat`;
  - check `stop_reason` for `refusal` and `max_tokens` before reading the tool input;
  - catch the SDK's typed errors, most specific first;
  - the slot record is not expressible in strict schemas (M7).
- **Logging.** Nothing is logged: there is no `console` call in the diff. `DbError` carries only an action name and a code. `RuleProblem` messages quote offending tokens into `rules_problems`, which Trifecta members can read under RLS; that is fine.
- **Does the hash cover what is sent?** It covers the subject and every sentence, in paragraphs, NFC and whitespace-collapsed; the footer is excluded as the spec says. Two gaps:
  - Collapsing whitespace hides line breaks and control characters, so the refusal must happen in the check (I4).
  - The sender is in the hash only through the `intro` slot. The check row does not record which person or mailbox it was checked for, so after a mailbox move an approved "I'm Dana at Trifecta." still matches its hash when sent from Sam's mailbox. Record the sender person or mailbox on `outreach_checks` (or in the C1 `previous` record) so R6c-1 can compare.
- **Would the tests fail if the logic broke?** For the classes the spec names, mostly yes: the implementer's 32 mutants plus 16 of mine are killed. 12 of mine survive, 9 of them real gaps (I8), and the probes found whole classes with no fixture at all (I1 to I7).

## R6a-1 finding confirmed

`outbound_leads.place_id`'s check is `CHECK ((place_id ~ '^[A-Za-z0-9_-]{1,300}$'::text))` (read from `pg_constraint` on the lane 2 database). On lane 2's Postgres 17:
- `select 'x' ~ '^[A-Za-z0-9_-]{1,300}$'` gives `ERROR: 2201B: invalid regular expression: invalid repetition count(s)` (RE_compile_and_cache);
- `select 'x' ~ '^[a-z]{1,255}$'` gives `t`.

Postgres caps repetition counts at 255, so every insert or update with a non-null `place_id` fails with 2201B. No row holds one today (count 0). Fix in a new migration: drop the constraint and add `check (char_length(place_id) between 1 and 300 and place_id ~ '^[A-Za-z0-9_-]+$')`, with a pgTAP case that stores a 27-character and a 300-character id and refuses 301. It blocks R6a-5's Google match.

## Spec compliance

Present and right:
- company facts and the loader (OB020, expiry, source and confirmer; C22's optional argument);
- the phrase library with the spec's texts word for word and no `greet_plain` (C25);
- the fact sheet with no Google value and `place_id` not read;
- the schema limits; the renderer and the footer word for word (EN424);
- the canonical text and hash without the footer;
- every listed refusal code;
- C31's answer kind; the C5 seam; the table with C4, C6 and C8; `private.ob_words()` and its parity;
- the `VoiceSection` stub (C23);
- the fixture classes and counts.

Missing or wrong:
- `followup` / `followup_colleague` not backed by the sent message (C1; EN421 3);
- the fact-bound subject not held to one line (I4; Structured writing 4);
- EN421's "lead finding whose evidence is our own action" widened to site, audit and person lead facts (I6);
- reply masks applied outside quotation marks (M1; EN421 1);
- the date and time rule missing lowercase months and relative times (I3; Structured writing 7, third bullet);
- `ai_scripts.never` not matched, without a ruling on record (Structured writing 7, last bullet).

Extra, accepted: `render` in `runChecks`, `saveCheck`, the thank-you carve-out, the stricter company rule.

Spec: ❌

Quality: changes needed

---

## Re-review 1 (fix round 1, d8734486 on 1d134c83; Ruling EN444)

Read: the fix diff, the report's "Fix round 1" section, EN444 in `progress.md`, and the new `words.ts`, `rules-check.ts`, `structure.ts`,
`checks-pipeline.ts`, `fact-sheet.ts` and both migrations at d8734486.

What I ran on lane 2 (563xx; no reset, no full suite, no model call; lane 2's tree was left as found, `git status` clean apart from the
untracked `design/built/33/` that was already there):
- baseline `npx vitest run tests/unit/outreach`: 20 files, 695/695;
- a temporary probe test with 56 new adversarial inputs (deleted after the run);
- 37 mutants on `rules-check.ts` and `words.ts` (each file restored byte for byte after every run);
- pgTAP `outreach_checks.test.sql` 42/42 and `outbound_place_id.test.sql` 5/5;
- the live constraint and migration list read from the lane 2 database.

### Per finding

| Finding | Status | Where | Note |
|---|---|---|---|
| C1 follow-ups not backed by the sent message | **Fixed** | `structure.ts:51-60` (`PreviousSend`, `RenderCtx.previous`), `rules-check.ts:243-246` (the day, topic and colleague come only from `previous`), `:287-291` (`followup` only for the same sender, `followup_colleague` only for another), migration `:33-34` (`sender_id`, `previous_message_id`), `checks-pipeline.ts:56-57` | Probe F1 passes when it should and F2 is refused. Mutant Y32 killed. What remains is the caller filling `previous` correctly (R6b-2), and N-6 below. |
| I1 claims bound to any finding | **Partly fixed** | `rules-check.ts:61-73`, `:266-270` | All of round 0's probes are now refused. Still passing: a claim joined to a record verb, the present tense of "read" (N-9), and a record verb that does not match its finding (N-2). |
| I2 accents, marks, small capitals, dotless i, "ai" | **Fixed** for every form named | `words.ts:13-44` (`canon`), `rules-check.ts:169-172` (`lookalike`), `:175` (`AI`), `:199` (claims on canon text) | Circled letters, superscripts, double-struck, Cherokee and Cyrillic are all refused. New split forms are open (N-4). |
| I3 lowercase months, relative times | **Fixed** | `rules-check.ts:83-95`, `:145`, `:153-156` | Mutants Y13a and Y13b killed. |
| I4 line breaks, control characters, hash | **Fixed** | `structure.ts:14, 18, 34` (`oneLine`), `:97-113` (`body`, `canonicalText`) | Vertical tab and U+0085 are `STRUCTURE`, LRM is `LOOKALIKE`. Two small residuals (N-7). |
| I5 conversation claims after a send | **Partly fixed** | `rules-check.ts:181-192`, `:272-273` | First-person conversation wording is refused. Second-person claims of contact still pass (N-1). |
| I6 lead facts as our action | **Fixed** | `fact-sheet.ts` (`ours` removed), `rules-check.ts:268` (findings only) | Mutant Y5 killed. |
| I7 links and addresses | **Partly fixed** | `rules-check.ts:162`, `:274` | "@", "://", "www." and dotted hosts are refused. Links written out pass (N-11). Lowercase names remain the boundary the implementer declared. |
| I8 surviving mutants | **Fixed** | fixtures and tests | All 9 real gaps from round 0 are now killed (X1, X2, X3, X7, X8, X11, X18, X34, X38), and so is X31c. X35 still survives but is near-equivalent. New survivors on the new rules: N-8. |
| M1 reply masks | **Fixed** | `rules-check.ts:43-53` | |
| M2 footer checks | **Fixed** | `rules-check.ts:317-319` | |
| M3 render before validate | **Fixed** | `checks-pipeline.ts:20-28` | The malformed probe returns `STRUCTURE` with `structure` null; nothing is thrown. |
| M4 structure and result apart | **Fixed** | `checks-pipeline.ts:42-62` | |
| M5 superseded revision passed | **Fixed** | migration `:39`; pgTAP `:130` | |
| M6 key of another contact | **Fixed** for enrollments and replies | migration `:116-124`; pgTAP `:146-151` | `previous_message_id` is not checked the same way (N-6). |
| M7 slot record | **Fixed** | `structure.ts:15-16`; `structure.test.ts:60` (walks `z.toJSONSchema`) | |
| M8 subject promises a question | **Fixed** | `rules-check.ts:307-310` | |
| M9 footer day | **Fixed** | `structure.ts:73-79` | |
| M10 token boundaries | **Fixed** | `rules-check.ts:106-107`, `:154`, `:170` | |
| M11 repeated ids | **Fixed** | `adversarial.test.ts:41` | |
| M12 inflections | **Fixed as ruled** | `words.ts:8-11`, `:49-54`; migration `ob_words` | Plurals and derivations of the entries EN444 kept whole still pass (N-5). |
| R6a-1 `place_id` | **Fixed** | `20261026094548_outbound_place_id.sql:4-5` | Live constraint `CHECK ((place_id ~ '^[A-Za-z0-9_-]{1,255}$'::text))`; migration applied (newest version 20261026094548). pgTAP 5/5 covers a Google id, 255 stored, 256 refused, a space refused. Google documents no maximum place-id length: R6a-5 must store null for a longer id rather than fail the lead (23514). |

### Mutants on the new code (my second set; `npx vitest run tests/unit/outreach`)

Killed (25): X1, X2, X3, X7, X8, X11, X18, X31c, X34, X38, Y2 (prospect need not be named), Y4 (only the first company word needs a verb),
Y5, Y6 (conversation allowed after a send), Y8 (dotted hosts), Y9 (stems read whole, 44 failing), Y10 (no mark stripping), Y11 (letters
outside a-z), Y12 (spaced letters), Y13a, Y13b, Y20 ("a.i."), Y21 (claims on raw text only), Y32, Y34.

Survived (12). Five are near-equivalent:
- X35: digits and the capital "AM" still catch it.
- Y3: only another company word placed right before a record verb.
- Y29, Y30, Y31: the conversation alternatives that contain "our" or "we" are refused by the company rule anyway.

Seven are real test gaps (N-8):
- Y1: the record verbs widened to "set up" or "helped";
- Y33: the company name allowed inside a record sentence;
- Y7: "@" no longer a link (an "@handle" is not caught);
- Y18: U+2028 allowed in a slot value;
- Y24: other names taken off the allowlist;
- Y28: "as I mentioned" no longer follow-up wording;
- (Y29 and Y30 also have no fixture of their own.)

### New adversarial attempts (probe; "passes" means no problem returned)

- **Normalisation.** Refused: double-struck C, Cherokee C, superscript letters, circled "We". These pass: "cred-it", "cre dit", "cred'it",
  "fin/ancing", "lo an", and "cr7dit" when 7 is an allowed number.
- **Record verbs.** These pass:
  - "We looked at your site and booked more jobs for HVAC businesses around Tampa.";
  - "We checked your site, having set up booking for …";
  - "We visited your site, then helped …";
  - "We read your site, as with every HVAC site around Tampa.";
  - "We read sites for HVAC businesses like yours.";
  - "We called your main line and it rang out." bound to the booking finding.

  The control "On the 7 pages we read on your site on Oct 25, there was no way to book online." passes, as it should.
- **Conversation.** These pass at step 2 with no conversation on record: "As you asked, …", "As requested, …", "Good talking with you; …",
  "Thanks for the call; …", "You mentioned your site …".
- **Links.** These pass: "harbor-list dot com", "dana at gmail dot com", "harbor-list[.]com", "harbor-list(dot)com", "harbor-list。com"
  (U+3002) and "harbor . com". "@harborair" is refused.
- **Stems.** "credit*", "earn*", "lend*", "profit*" and "invest*" catch their forms. "Credible" and "Accredited" pass, as they should. These
  pass because EN444 keeps their entries whole: "funded", "fundraiser", "revenues", "incomes", "make more money". The stems also refuse
  "Earnest Roofing", "Lendl Air", "Profitt HVAC", "Earnhardt Plumbing" and "investigate".
- **Control characters.** Vertical tab and U+0085 are `STRUCTURE`, LRM is `LOOKALIKE`. A tab inside a business-name slot value passes, and so
  does U+FFF9 (interlinear annotation anchor, a format character that is not default-ignorable).

### Open and new findings

**Important**

**N-1. Second-person claims of contact pass in cold drafts.**
`rules-check.ts:188-192`. EN444 refuses conversation claims unless a reply or call is on record, but `CONVERSATION` lists only first-person
forms.
- Failure: at step 2 with no conversation, "As you asked, your site has no way to book online.", "Thanks for the call; …", "Good talking
  with you; …", "You mentioned your site …" and "As requested, …" all pass. Each tells the prospect a contact happened that did not.
- Fix: add `as (?:you )?(?:asked|requested|mentioned|said)|as requested|you (?:asked|mentioned|said|told|requested|wanted)|per your|your
  (?:call|request|question|message|reply)|thanks? (?:you )?for (?:the|your) (?:call|chat|time|reply|message)|(?:good|great|nice) (?:talking|speaking|chatting)`,
  each with a fixture. In answers they stay allowed, since a reply is on record.

**N-2. A record verb need not match the finding it is bound to.**
`rules-check.ts:64, 268`.
- Failure: "We called your main line and it rang out." bound to the online-booking finding passes, and so would any call claim on a lead we
  never called. EN444's "a record of our own action on that prospect" means the action the bound finding records.
- Fix: map verbs to checks. "called" needs a call or test-call finding (`call_not_answered`, `no_callback`, `after_hours_not_answered`). "read",
  "looked at", "visited" and "checked" need a site-reading finding (`LIGHT_CHECKS`, already used for the footer). Add one fixture each way.

**N-3. EN444's verb list refuses the audit's own finding sentences.**
New with the fix. `rules-check.ts:64-73`; the sentences come from `business-audit/site-rules.ts:71, 79, 113`, `answer-rules.ts:35` and
`people.ts:148-155`.
- Problem: the code-owned sentences read "We did not find {what} on the 7 pages we read on {date}.", "We saw …" and "We could not read your
  pages …". Quoted verbatim and bound to their own finding, they are now `COMPANY_CLAIM` (probe with finding 5001's own text). The reasons
  are that "did not find" and "saw" are not listed verbs, and the sentence names no "you", "your" or business.
- Effect: the writer must paraphrase the most trustworthy text we have, which shifts risk to the Fact check and spends the 2 drafting
  attempts on refusals. EN421's own example "We noticed your site has no booking page." is refused too (the fixtures were reworded to match).
- Fix (needs the coordinator's ruling, since EN444 fixed the verb list): pass a fact sentence whose canon text equals its bound finding's
  own sentence. Or add "did not find", "could not find", "could not read" and "saw" to the list, and accept "on the {n} pages we read" as
  naming the prospect. Record that EN444 supersedes EN421's "We noticed …" example, and amend the spec text.

**Minor**

**N-4. Restricted words split inside a word, and digits for letters, pass.**
- Failure: "cred-it", "cre dit", "cred'it", "fin/ancing", "lo an" pass; "cr7dit" passes when 7 is an allowed number. `SPACED` catches only
  single letters.
- Fix: also test `bannedWordIn` on adjacent letter runs joined across one "-", "'", "/", "." or space. Apply it only when the joined form
  equals a listed entry or begins with a stem (fail closed). Refuse a digit inside a run of letters.

**N-5. Plurals and derivations of entries EN444 kept whole pass.**
- Failure: "funded", "fundraiser", "revenues", "incomes" and "make more money" pass. Per the ruling's literal list this is compliant.
- Fix: ask for a one-line ruling to add "revenues", "incomes", "funded", "funder*", "fundrais*", "wealth*" and "make … money" (up to two
  words between).
- Also note the yield side: the stems now skip leads such as "Earnest Roofing", "Lendl Air", "Profitt HVAC" and "Earnhardt Plumbing"
  through `restrictedLead`. That is fail closed, but the run's skip counts will show it.

**N-6. `previous_message_id` and `sender_id` are stored but not checked.**
Migration `:33-34`, `:138-144`.
- Problem: `outreach_check_save` does not check that the earlier message is this lead's contact's, outbound and sent, or that the sender is
  the mailbox's person. M6 now guards the enrollment and the reply the same way.
- Fix: refuse (22023) a `previous_message_id` whose message is not `contact_id = v_contact` and outbound and sent. R6c-1 compares
  `sender_id` with the sending mailbox's person.

**N-7. A tab in a slot value and a non-ignorable format character pass.**
- Failure: a business name holding a tab passes in a subject or greeting slot (`rules-check.ts:256` refuses only CR, LF, U+0085, U+2028 and
  U+2029). U+FFF9 passes in a sentence.
- Fix: in slot values refuse all `\p{Cc}` (as `oneLine` does), and add `\p{Cf}` to `ODD_CHARS`.

**N-8. The new rules have test gaps.**
- Problem: mutants Y1, Y33, Y7, Y18, Y24 and Y28 survive.
- Fix: add one fixture each:
  - "We set up online booking for HVAC businesses like yours." bound to a finding (Y1);
  - "We checked your site for Trifecta." (Y33);
  - an "@handle" (Y7);
  - a U+2028 business-name slot (Y18);
  - a sentence using one of `ctx.names` (Y24);
  - "As I mentioned, …" before a send (Y28).

**N-9. Coordinated, participle and present-tense claims after a record verb pass the code layer.**
- Failure: "… and booked more jobs …", "… having set up …", "… then helped …", "as with every HVAC site …", and "We read sites for HVAC
  businesses like yours." The Fact check is the backstop.
- Fix (cheap tightening): a record sentence may not hold "having", "then", "as with", or "and"/"," followed directly by a past-tense verb with
  no new subject. Or simply forbid a second verb phrase after the record clause unless it starts with "it", "there", "no", "nobody" or "your".

**N-10. Notes for later tasks.**
- The hash now covers the exact NFC text (EN444 overrides the spec's "collapsing whitespace"; the spec text should say so). R6c-1 must hash the
  logical LF text before MIME encoding (CRLF, quoted-printable), or every send fails the comparison.
- `outreach_checks.sql` was edited in place after 1d134c83 was pushed to `origin/feat/lane2-r6b-1`. There is precedent for in-place edits on
  unmerged lane branches and only lane-2 local databases applied it, but the report should say "edited after push to the review branch".
- With the ASCII-letter rule, a sender or business name holding "Ł", "ß", "Ø" or "Đ" refuses every email that names it. That is fail closed
  and rare in Florida; the Rules check message is the only place it shows.

**N-11. Links written out pass.**
`rules-check.ts:162`.
- Failure: "harbor-list dot com", "dana at gmail dot com", "harbor-list[.]com", "harbor-list(dot)com", "harbor-list。com" (U+3002) and
  "harbor . com" pass as free text. EN444 refuses links in free text. These need a writer told to obfuscate (a prompt injection), so they rank
  Minor.
- Fix: before `LINK`, map U+3002, U+FF61, "[.]", "(.)", "(dot)", "[dot]" and " dot " to ".", and remove the spaces around "."; then match
  `LINK` (which already catches "x at y.com" through its dotted-host branch). Map "(at)" and "[at]" to "@", but not a bare " at ", which is
  ordinary English. Add one fixture per form.

### Verdicts

All of round 0's spec items are now implemented as the spec and EN444 write them:
- follow-ups bound to the sent message;
- one-line subjects;
- findings only;
- quoted reply masks;
- the date and time rule;
- `ai_scripts.never` on record;
- the exact hash per EN444.

The remaining items are adversarial variants of rules that exist (N-1, N-2, N-4, N-9, N-11) and one ruling question (N-3), so they count
against quality, not the spec.

Spec: ✅

Quality: changes needed
