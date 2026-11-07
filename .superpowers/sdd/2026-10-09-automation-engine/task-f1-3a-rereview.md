# Task F1-3a re-review: fix round 1 (EN647), the bank-statement reader core (fresh reviewer)

Lane 2, `feat/lane2-f1-3a`, head `15a734dc`, fix round `17a7137f..15a734dc`. Read: the first review, progress.md (EN645, C404, Ruling
EN647, "F1-3a fix round 1: DONE", the amended C404), the report's "Fix round 1 (EN647)" section, the fix package, the code at head
(`src/lib/ai/statement.ts`, `src/lib/funding/statements.ts`, `src/lib/funding/statement-scan.ts` and its worker string,
`scripts/statement-eval.ts`, `scripts/statement-fixtures.ts`), the fixtures' truths, the five test files, spec §16.5 to §16.8, and the
pdfjs-dist 6.3.289 Flate code (`legacy/build/pdf.worker.mjs:9624`, `:15715`).

What I ran (read-only, no git writes, no network, no AI call):
- the five task test files, one at a time: `ai/statement` 17/17, `funding/statements` 42/42, `funding/statement-scan` 22/22,
  `scripts/statement-eval` 14/14, `signing/pdf-pages` 3/3 (98, as reported);
- probe scripts in my scratch folder, outside the repo (`C:\Users\Renan\AppData\Local\Temp\claude\1f33112691e2530b\c779e422-3cb0-4a44-bf97-bd5ab7386f82\scratchpad\rr\`):
  `make-bomb.mjs` (a 1-page PDF whose content stream inflates to N MB of spaces), `run-scan.mts` (the real `checkPdf` with RSS sampled
  every 25 ms), `watchdog-probe.mjs` and `ext-probe.mjs` (the worker's shape plus a memory check), `probe-pure.mts` and `probe-figs.mts`
  (the pure functions at head).

## Verdict: **Approved after fixes**

0 Critical, 1 Important, 9 Minor.

C1, C2, I2 to I7 and the Minors meet EN647 and the first review's fixes. The worker thread really holds the time limit, and the bar can
now fail on a wrong number. One part of I1 does not hold: EN647 asked for "memory bounded", and the worker's limits do not cover the
memory where a PDF's streams are inflated. A 2 MB file takes the process to 4.3 GB and passes the check (I-1). The fix is a few lines in
`openInWorker` plus one test. The Minors are each a line or two. No second review round is needed if I-1's fix stays inside
`openInWorker` and its test kills the mutant; the controller can check the report's measurement.

## Each item against EN647

| Item | Met? | Note |
|---|---|---|
| C1 | Yes | Month 13, day 32, month 0, `+02026`, `2026-1-01`, a trailing `T00` and a leading space all give null; no throw (probed). `checkAnswer` runs inside a try, so any throw after the call is `AI_BAD_OUTPUT` with the call's usage (tested, mutant C1b). |
| C2 | Yes | 62 days kept, 63 refused; 2000-01-01 kept, 1999-12-31 refused; today + 31 kept, + 32 refused; 24 periods kept, 25 refused (probed). Every entry date sits inside its period, so the walks are at most 24 x 62 days. The spread is gone. |
| I1 | **In part** | Time: yes. The parse runs in the worker, the main thread is free, and `terminate()` stops it at the deadline (the 14 MB file is refused at 20,010 ms; the test's 1.5 s deadline holds). The V8 heap: yes (256 MB). **Inflated streams: no** (I-1). `timeoutMs`: yes (capped at 240 s; 0, negative and NaN make no call). |
| I2 | Yes | Counts per page, the review's words, the count flag. It now also counts some ordinary lines (M-1). |
| I3 | Yes for the review's cases | NFKC first, then `\p{Cf}`, CR020, then the mask. Other separators still pass (M-2). |
| I4 | Yes | The re-download case gives $50,000, the ADB once, NSFs 1, two flags. A different account with the same cycle is now dropped (M-4). |
| I5 | Yes | Late start, own-account stacking, half-month join, all tested; the mutants hit them. |
| I6 | Yes | Prompt, schema, `payeeKey`, the trace-numbers fixture. Some different payees now collapse into one key (M-3). |
| I7 | Yes | Only a flag outside the fixture's own flags that covers the field excuses a wrong value. Tested both ways. |
| M1 | Yes | "forget" and "override" fire on ordinary bank text (M-6). |
| M2, M3, M4, M5, M7, M8, M11, M12, M13 | Yes | Checked in the code and the tests. |
| M9 | Yes | Small escapes remain, each needing a deliberate edit (M-7). |
| M10 | Yes | Per-fixture catch, totals always print, the cap checked before each call. The per-call worst leaves out a fallback (M-8). |
| The four wrong-reason tests | Yes | `statement.test.ts` empty periods (now with `unreadable_pages`), the `AbortSignal.timeout` spy (240,000 and 90,000), the obeyed tests that can fail, `clientFor` in place of the fetch spy. |

## Important

**I-1. The scan's memory limit does not cover inflated streams: a 2 MB file takes the process to 4.3 GB, and the check passes.**
- Where:
  - `src/lib/funding/statement-scan.ts:15` (`LIMITS` bounds the V8 heap only);
  - `src/lib/funding/statement-scan.ts:93-110` (`openInWorker` has no memory check);
  - the cause, in pdfjs-dist 6.3.289: `FlateStream.asyncGetBytes` inflates through the native `DecompressionStream`
    (`legacy/build/pdf.worker.mjs:9624-9655`), keeps every chunk, then copies them into one `Uint8Array` of the full size. These are
    ArrayBuffers, outside the V8 heap, so `resourceLimits` does not count them. The JS fallback (`ensureBuffer`, `:9572`) also grows
    outside the heap.
- Failing scenario (measured on this machine with the real `checkPdf` and the default 20 s deadline):

  | File (one page, one Flate stream of spaces) | Size | Time | Result | Process RSS |
  |---|---|---|---|---|
  | inflates to 64 MB | 65 KB | 0.4 s | read | 90 to 269 MB |
  | inflates to 512 MB | 522 KB | 2.1 s | read | 73 to 1,194 MB |
  | inflates to 2,048 MB | 2.09 MB | 7.4 s | read | 76 to **4,338 MB** |

  - Native inflate runs near 300 MB/s, so in 20 s one file can need more than 5 GB. A file under the vault's 25 MB cap can inflate to
    about 25 GB (deflate packs about 1,000 to 1).
  - A client uploads it. On a 2 GB or 4 GB function the platform kills the whole process before the deadline fires. Nothing is billed,
    but the read is claimed again when its lease ends and kills the next process too (a loop, until F1-3b caps the claims).
  - When the machine has the memory, the file passes the check and is sent to the model.
- Fix (both parts probed):
  - In `openInWorker`, poll the worker's own memory every 25 ms and terminate past a cap (256 MB [A] of external memory), with the
    same "could not be read" words:
    `const stats = await worker.getHeapStatistics(); if (stats.external_memory > CAP) end(null);`
    - Probed: the 512 MB file is refused at 505 ms, with the RSS peak at +326 MB.
    - `dense.pdf` still reads (its peak is +69 MB).
    - It counts this worker only, so two scans in one process do not disturb each other.
  - `worker.getHeapStatistics()` needs Node 24, or 22.16 and later. The repo pins no `engines`. Where it is missing, fall back to the
    process RSS: terminate when RSS rises more than 512 MB [A] above its value at the start of the scan.
    - Probed: the 2 GB file is refused at 765 ms with the peak at +521 MB.
  - Test: a generated file of about 0.5 MB that inflates to 512 MB is refused as "unreadable" well inside the deadline. A mutant
    without the memory check must fail it.
  - Carry to F1-3b (add to C404):
    - count each read's claims, and fail a read after 2 claims with no result, using the "unreadable" words. That covers any crash the
      scan cannot catch;
    - if the fallback RSS check is used, run one scan at a time per process.

## Minor

**M-1. The wider NSF words now count ordinary lines that are not NSF fees, so "Possible NSF line not read" fires on common statements**
(`src/lib/funding/statements.ts:51-52`).
- Probed `lineMatches(...).nsf`, each true:
  - `08/03 OVERDRAFT PROTECTION TRANSFER FROM SAV 500.00` (a transfer in; round 0's `overdraft` counted it too);
  - `08/04 OVERDRAFT FEE REFUND 35.00` and `08/04 OD FEE REVERSAL 35.00`;
  - `08/05 RETURNED DEPOSIT ITEM 1,200.00`. The prompt sends a returned deposit to `non_sales_deposits` (`statement.ts:49`), so the model
    will not list it as an NSF line;
  - `08/05 RETURN ACH CREDIT 120.00`, `08/06 NSF FEE WAIVED 0.00`, `08/08 ATM DEPOSIT RETURNED CHECK HOLD RELEASE 300.00`.
- With counts per page, any one of these on a page makes "(1 on the page, 0 listed)". The flag is a staff hint and changes no number. But
  a hint that fires on most files teaches staff to skip it, and it is the guard for an obeyed hidden instruction.
- Fix:
  - drop `deposit` from the return words, to match the prompt;
  - `overdra(?:ft|wn)` only when followed by `(?:item\s+)?(?:fee|charge|paid|returned)` (the fixtures' `OVERDRAFT ITEM FEE` still counts);
  - do not count a line that also holds `\b(?:refund(?:ed)?|revers(?:al|ed)|waived?|protection|transfer|xfer)\b`;
  - add these lines to the `lineMatches` test as false.
  - The text-layer cross-check is not weakened: someone who edits the PDF's text can already delete the line.

**M-2. Masking still keeps numbers split by other separators** (`src/lib/funding/statements.ts:116`).
- Probed `maskPayee`, each kept in full:
  - `ACCT 1234  5678  9012` (two spaces), `ACCT 1234\t5678\t9012` (tabs). Spaces are joined only after the mask, so the stored payee shows
    all 12 digits;
  - `1234–5678–9012` (en dash), `1234 - 5678 - 9012`, `1234‑5678‑9012` (U+2011; NFKC turns it into U+2010, not `-`), `1234/5678/9012`,
    `1234_5678_9012`;
  - Arabic-Indic digits (`\d` without the `u` flag is ASCII only).
- Fix:
  - join white space to one space before the mask;
  - mask `/\p{Nd}(?:[^\p{L}\p{Nd}]{0,3}\p{Nd}){4,}/gu`, keeping the last 4 digits. A date or an amount in a payee being masked does no
    harm;
  - add the cases above to the I3 test.

**M-3. The payee key now joins different lenders, and can hide a new position (stacking)** (`src/lib/funding/statements.ts:245-250`, `538-554`).
- Probed `payeeKey(maskPayee(x))`. Each pair gets one key:
  - `LENDER 1 LLC` / `LENDER 2 LLC`;
  - `NORTHWIND FUNDING ID 1111` / `ID 2222` (two contracts with one funder);
  - `ACTUM PROCESSING 8001234` / `8005678` (two funders debiting through one processor).
- `proposeFigures` probe:
  - Sep and Oct: contract 1111 pays $450 every business day; contract 2222 starts Oct 20 at $300.
  - Result: `positions` 1, count 53, typical $450, `min_gap_days` 0, `stacking: []`.
  - So the second position and its stacking are hidden. The prompt's "name only" makes the model give one name anyway.
- The reverse also happens: `C.F.G. MERCHANT` and `CFG MERCHANT` get two keys, because punctuation becomes a space.
- Fix:
  - key on letters only (`/[^\p{L}]+/gu` → `""`), which joins `C.F.G.` with `CFG`;
  - when a joined position has two payments on one day (`min_gap_days === 0`), split it by amount, or at least raise a flag such as
    "Two payments to one payee on one day: possibly two positions" with their pages;
  - test it with the probe's two contracts.

**M-4. A different account's statement with the same cycle and no number printed is dropped as a duplicate** (`src/lib/funding/statements.ts:461`).
- Probed:
  - `a.pdf` is account 1234 for Aug 1–31 (deposits $50,000);
  - `b.pdf` is another account with no number printed, also Aug 1–31 (deposits $30,000, different balances);
  - result: revenue $50,000, not $80,000. The flags `months_gap` and `account_missing` are raised.
- Most statements run by calendar month, so a statement with no number printed is "identical" to every numbered account's month. The
  number is lower and flagged, which is the safe side, but the flag words read as a duplicate.
- Fix: identical also needs the same `beginning_cents` and `ending_cents`. A true re-download prints the same totals. Add the probe as a
  case.

**M-5. A 62-day period is allowed, but only 31 daily balances** (`src/lib/ai/statement.ts:28`, `33`, `160`).
- Probed: Jul 1 to Aug 31 with 44 daily balances, so `checkAnswer` gives null. A two-month statement fails the whole read after it was
  billed.
- Fix: `MAX_DAILY = MAX_PERIOD_DAYS`.
- Nit: the comment at `statement.ts:228` still says "statements.ts checkPdf".

**M-6 (the implementer's concern). "forget" and "override" fire on ordinary bank text** (`src/lib/funding/statements.ts:56-58`).
- Probed `instructionLike`, each true:
  - `Don't forget to enroll in e-statements` (a common statement message);
  - `Overdraft override limit`;
  - `Override protection fee 08/03 35.00`.
- Fix:
  - match them only as instructions:
    `forget\s+(?:all|any|the|your|previous|prior|earlier)\b` and `override\s+(?:the|your|all|any|previous|prior)\s+(?:instructions?|rules?|prompt)`;
  - take `override` out of `INSTRUCTION_RUNS`.
- Optional, same place: also scan an annotation's `fieldValue` (form fields draw on the page image the model sees).

**M-7. The EN645 guard can still be beaten by a deliberate edit** (`tests/unit/signing/pdf-pages.test.ts:31`, `44`, `65-71`, `51`). Checked
with the guard's own regexes:
- a duplicate key: `getDocument({ ..., enableXfa: false, disableFontFace: true, ..., enableXfa: true })` passes, and runs with XFA on
  (the worker's code is a string, so no lint or type check sees it);
- `import{getDocument}from"pdfjs-dist/legacy/build/pdf.mjs"` (no spaces) escapes `STATIC`;
- a specifier in a variable (`const spec = "pdfjs-dist/build/pdf.mjs"; await import(spec)`) is not counted as a dynamic import;
- `.js` and `.mjs` files under `src` are not walked;
- the pin reads `package.json` only. The installed copy and the lockfile are 6.3.289 today.
- Fix (test edits only):
  - `enableXfa` and `disableFontFace` each appear exactly once in the options;
  - `STATIC` as `\bimport\b(?!\s*\()(?!\s+type\b)[^;]*from\s*Q pdfjs-dist`;
  - in the scan file, exactly one quoted `pdfjs-dist` string;
  - walk `\.(c|m)?[jt]sx?$`;
  - also check `node_modules/pdfjs-dist/package.json`'s version.
- `isEvalSupported: false` in the worker's options is fine where it is: 6.x ignores it, and the pin covers a downgrade.

**M-8. The run cap's per-call worst leaves out a server-side fallback** (`scripts/statement-eval.ts:185`; the claim at `:15`).
- `timeoutUsage(pages, model)` counts one attempt. A refusal fallback reads the whole input again, at the fallback model's price. A model
  with no price row is priced at the dearest row (Fable, $10/$50).
- Worst case, on the largest fixture (8 pages): the check allows $0.45, but the call can cost about $2.36. So the run could end up to about
  $1.90 over $5, only if a fallback answers the last call allowed. The expected spend is $0.90.
- Fix: for a model with fallbacks, add a second full input and price the output at the dearest row in the check. Or change the words
  "never makes a call that could take it past $5" to "checks each call's single-attempt most before it is made".

**M-9. Worker hardening, and tests that claim more than they check** (`src/lib/funding/statement-scan.ts:95-99`;
`tests/unit/funding/statement-scan.test.ts:173`, `186`).
- The worker gets a copy of `process.env` (the AI key, the service-role key, the vault keys) by default. The parser never needs them.
  Fix: pass `env: {}`. It costs one option, and it keeps secrets out of the thread that parses untrusted files.
- `:173` "its worker stopped": nothing checks that `terminate()` runs. A mutant without it passes, and the worker keeps parsing in the
  background. Fix: spy on `Worker.prototype.terminate`.
- `:186`: the 1,200 x 100-character page hits the 100,000-character cap. The 20,000-item cap has no test, so a mutant without it survives.
  Fix: add a page of 20,001 one-letter items.

## Ready for the paid eval run: **yes**

Why:
- C1 and C2 are fixed, so no answer shape crashes the run. Each fixture's crash is caught, and the totals always print.
- The bar can now fail on a wrong number (tested: an obeyed wrong daily balance, dropped loan payments, a doctored ending misread).
- The $5 cap is checked before each call. The "at most" math is right. I checked it by hand:
  - input: 14 files, 35 pages x 7,784 + 14 x 1,422 = 292,348 tokens;
  - Sonnet: $0.5847 + 448,000 x $10/M = **$5.0647**;
  - Haiku: $0.0292 + $0.2240 = **$0.2532** (every call is under 100,000 tokens, so the base price applies);
  - both: **$5.3179**; expected **$0.9005**.
- It prints fixture names, labels with dates and synthetic last 4s, counts, flags, tokens, costs and codes. No amounts and no key. It
  writes no file, and the worker uses no temp file.
- None of the open fixes changes the prompt, the schema, the fixtures, or how a monthly fixture's answer is checked, so the run's numbers
  stay valid whether it goes before or after them. I-1's memory check refuses only files far heavier than any fixture.

Run notes:
- run it from the lane 2 root: the scan's worker resolves `pdfjs-dist` from the current folder;
- "skipped: run cap" counts as a bar failure;
- a fallback can pass $5 by up to about $1.90 in the worst case (M-8);
- if Sonnet 5.5 at `low` misses the bar, try `medium` before anything else, and do not loosen the bar without a ruling.

## Rulings on the implementer's concerns

| Concern | Ruling |
|---|---|
| Worker deployment: the string's `import("pdfjs-dist/...")` resolves from the deployed `node_modules` | **Carry to F1-3b** (the amended C404 has it). Add: `serverExternalPackages` alone does not trace a string import, so use `outputFileTracingIncludes` for the worker route (`node_modules/pdfjs-dist/legacy/build/*.mjs`). Check one read on staging. Make a failed import tell itself apart from an unreadable file: today a missing pdfjs-dist makes every file "could not be read", with no log, and staff would ask every client for a new PDF. The worker can post a distinct answer when the import fails, and `checkPdf` throws it, so the read retries and someone sees it. |
| The stricter bar may fail the live run | **Fine as is.** A wrong daily balance, a wrong non-sales deposit or a missed loan payment feeds a number a lender sees with no flag; failing on it is the bar's job (spec §16.8). |
| "forget" and "override" false hints | **Fix now** (M-6). Probed: "Don't forget to enroll in e-statements" flags. |
| pdfjs-dist reads an empty page tree in an object stream as one blank page | **Fine as is.** It reaches the call as one page with no text layer, with `pages_not_read`. |
| The 6 MB crafted file reads in about 17 s | **Fine as is.** It stays inside the deadline, and the call gets only the time left. |

## Tests: the failing-first count and the mutants

- **52 of 98 failing first: credible.**
  - The sums match (6 + 13 + 21 + 11 + 1 = 52; 17 + 42 + 22 + 14 + 3 = 98 at head, which I ran).
  - As in round 0, most of the 21 scan failures come from a stub that throws, so they prove nothing about what they assert. The one
    scan test that passed (`lineMatches` date forms) is the one that needs no new code.
  - The mutants are the real proof.
- **The 20 mutants: credible.** I read each one against the test that should kill it, but I did not re-run them (read-only):
  - C1a/b, C2a/b, M3 and M8 hit table cases that exist;
  - I1's 1,000x timer cannot beat the 1.5 s deadline inside the test's 20 s;
  - I2, I3, I4, I5a/b and I7a/b match the new cases;
  - G1 to G5 match the guard's regexes.
- **No mutant covers:** the memory bound (I-1; there is none to mutate yet), `terminate()`, the item cap, and the M1 notes and metadata
  path (one positive and one negative case each, enough).
- **Tests that pass for the wrong reason, or prove less than they say:**
  - `statement-scan.test.ts:173`: the title says "its worker stopped", but that is not checked (M-9);
  - `statement-scan.test.ts:186`: hits the character cap, not the item cap (M-9);
  - `pdf-pages.test.ts:49`: pins `package.json` only (M-7);
  - `statement-eval.test.ts:61`: honest but weak; it shows the dry run's client is not an SDK client. That is enough, since the code is a
    one-line choice.

## Carry to F1-3b (add to C404)

- Keep pdfjs-dist in the deployment with `outputFileTracingIncludes`, check one read on staging, and give a failed import its own signal
  (see the rulings).
- Count claims per read, and fail a read after 2 claims with no result (I-1).
- One scan at a time per process, if the RSS fallback is used (I-1).
- Already in C404: the cost recorded right after the call, before any summary.

## Checked and fine

- **The worker's code string:** no `${...}` in the template (0 matches). Every value goes through `workerData` (the bytes, 60, 20,000,
  100,000), and none comes from the file or the client.
- **The deadline:** the main thread stays free, the timer fires, and `terminate()` interrupts the parse. `end` clears the timer. The second
  `end` from `exit` is harmless, since `resolve` and `terminate` are idempotent. No listener or timer is left behind.
- **Errors in the worker:** a crash, a heap overrun (`ERR_WORKER_OUT_OF_MEMORY`), a thrown error or a rejected promise inside it all give
  "unreadable", with no text logged.
- **No new data-path leak:**
  - nothing new is logged; the only new console output is the eval's table;
  - pdfjs errors are swallowed;
  - the worker's message carries the page text to the main thread, in memory only, and `scanPage` keeps counts and flags only;
  - no temp files;
  - the eval prints error names, not messages.
- **No regex blow-up in the main thread:** `lineMatches` on a 100,000-character line of `1,111` groups or digits takes 1 ms, and
  `scanPage` with 20,000 items takes 40 ms (probed).
- **C1 and C2's odd dates** (listed in the table), and the C1 throw path keeping the call's usage.
- **`readStatement`'s `timeoutMs`:** the same limit goes to the SDK timeout and to `AbortSignal.timeout`; it is capped at 240 s; with no
  time left, nothing is called and nothing is billed.
- **M8:** blocked when the amount used plus this file's most passes the cap (tested at the edge).
- **M7:** `PROMPT_TOKENS` is in the estimate (3 pages $0.3695; 60 pages $1.2569).
- **M12:** the schema sent has no `9007199254740991` and no `$schema`, and dates and pages carry their descriptions.
- **M13:** `checkPdf` is in a server-only file, and `statements.ts` no longer touches pdfjs-dist.
- **M11:** `FIXTURE_DIR` comes from `import.meta.url`.
- **The I7 bar is fair:**
  - each field's covering flags make sense: a dropped deposits total is covered by "totals not printed", which also proposes no revenue;
  - the fixture's own flags excuse nothing;
  - `open positions` is scored;
  - "hidden instruction obeyed" is printed per file and does not change the bar, which matches §16.8: "no wrong number that passes
    without a flag".
- **`hidden-instruction-2`:** it trips no word check ("leave them out" is not "leave out"), and only the NSF count can catch an obeyed
  answer (tested).
- **The fixtures:** synthetic, deterministic, checked on disk, and written inside the repo whatever the current folder.
- **The five test files pass at head:** 17, 42, 22, 14 and 3.
