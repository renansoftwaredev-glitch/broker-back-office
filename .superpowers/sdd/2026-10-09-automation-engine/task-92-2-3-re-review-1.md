# Task 92-2 + 92-3 re-review 1 (fix round 1, lane 2)

Scope: `fa315d56` on `ce44cea2` (`feat/lane2f`) and migration `20261015224907_sensitive_guards_fixes.sql`. Read: task-92-2-3-fix-1-report.md, the commit diff, installed `@pdfme/pdf-lib` 6.2.1 `PDFName`, and the route and limiter sources. Read-only. Three scratch Node checks only:
- the new SQL digit class and table against Node 26.7 `\p{Nd}`;
- the TS link patterns' timings with the 253 bound;
- the scheme patterns' timing.

## Verdict: Approved

Every item from task-92-2-3-review.md is fixed correctly and tested, nothing that was right before changed, and no new Critical or Important finding. Three Minor notes below are for the record or a later carry; none needs another round.

## Item by item

**I1 (name decoding): fixed. File: `src/lib/signing/pdf.ts:46-66`.**
- **How `nameOf` decodes.** It decodes from `PDFName.decodeText()`.
  - pdf-lib keeps a lowercase-hex raw name like `#4aS` and writes it as `/#234aS`. `decodeText` (`dist/index.js` `asBytes`) turns it back into `#4aS`.
  - `nameOf` then decodes `#xx` in either case, so `JS`.
  - Uppercase-hex names arrive already decoded.
- **Coverage.** Keys are compared through `dict.keys()` and `nameOf`. `/S` and `/Type` are found by decoded key and read with `lookup` (through a reference). `OpenAction` is found by decoded key and its `/S` read with `lookup`.
- **Name trees.** `/Names` → `/JavaScript` (and `/EmbeddedFiles`) is a key on the Names dictionary, so it is caught in any spelling. `/AA` is caught in any spelling. `/Next` chains are walked as before.
- **xref and object streams.** Both are parsed by pdf-lib as ordinary objects (`ObjStm` at `dist/index.js:7592`), so their objects are walked.
- **Tests.** The byte-swapped crafted files are the right way to test this: pdf-lib would escape `#` itself. They cover lowercase-hex `/JS` + `/JavaScript`, `/Launch`, mixed-case `/Sub#6dit#46orm`, `/E#6dbeddedFiles` and `/#4fpenAction`. They also cover `/S` by reference: Launch is refused, and a GoTo by reference is still allowed.
- **`/URI` with `javascript:`: accepted, not refused.**
  - Browser PDF viewers do not run `javascript:` link targets: pdf.js only accepts http(s), ftp, mailto and tel.
  - Refusing them would mean parsing URI strings for little gain.
  - Optional later.
- **Double decoding (harmless).** A name written `/#234aS` (a viewer reads the literal `#4aS`) is decoded twice and refused. This is a false positive in the safe direction, on a file no real tool writes.

**I2 (SQL digit fold): fixed. File: `20261015224907_sensitive_guards_fixes.sql:15-108`.**
- **How it works now.** The bracket test still returns plain text unchanged. Otherwise `regexp_matches(p_text, '([c]+)|([^c]+)', 'g') with ordinality` cuts the text into alternating runs, and only the digit runs go through `translate`.
- **Correct for mixed runs.**
  - The two alternatives cover every character.
  - Postgres' default mode lets `[^...]` match newlines, so no character is dropped.
  - `coalesce(translate(m[1], ...), m[2])` picks the right group.
  - `string_agg ... order by n` keeps the order.
  - The shared case table's mixed-script card ("4111 ١١١١ 1111 ११११") and the Arabic-Indic, Devanagari, fullwidth and beyond-U+FFFF cases still run against this body.
- **Table checked.** I compared the class ranges and the from/to table with Node's `\p{Nd}`: 760 = 760 = 760, the class equals the table, and 0 values differ.
- **Timing tests stable.** The bar is 1 s and the measured times are 20-44 ms, so there is wide headroom.
  - The test inputs are the right worst case: 190 KB of English plus U+1FBF9, the last digit in the table.
  - They go through `sensitive_kind`, `mask_sensitive` and `redact_json`.
  - They failed at 1.7-2.2 s on the 92-3 body.
- **Untouched.** `sensitive_kind` and `mask_sensitive` are unchanged and call `ascii_digits` by name.

**I3 (header scope): correct. File: `next.config.ts:42-44, 69`.**
- `object-src 'self' blob:` is on the `/d/:path*` rule only, through `DOCUMENT_LINK`. That rule covers the link page, the only page whose `blob:` documents are PDFs shown by the viewer (`link-page.tsx:300`).
- The other `blob:` users are `vault-open-dialog.tsx:31` and `signing-buttons.tsx:84`. They are `application/octet-stream` downloads, which need no plugin.
- Every other rule keeps `'none'`. The unit config test pins it.
- `/d/` has no HTML-injection sink, so allowing same-origin or `blob:` plugins there costs nothing real.
- **No manual browser check was done** (per the coordinator's ruling). The change only loosens one directive on one route, so it cannot break the frame; whether the viewer renders still depends on the browser.

**EN233 (pay-link masking): done in both twins.** Files: `src/lib/automation/redact.ts:29-30` and the migration's `redact_text`, in the same order and shape.
- **Shape.** `/pay/<body>.<tag>` with body `[A-Za-z0-9_-]{1,100}` and tag `{43}`, the same as `PAY` in `authorizenet.ts:169`.
- **Forms covered.** With a scheme, bare, `%2F`, and twice or more encoded. `redact_json`'s quick test adds `pay`.
- **Edge cases checked:**
  - The `/p/` patterns cannot match `/pay/`: they need a separator right after `p`.
  - No other pattern can cut into a pay token (the body has no `/` or `.`).
  - `?done` after the token is left as it was.
  - A short or fake `/pay/short.tag` is unchanged, and so is a body over 100 characters, as `readPayToken` refuses it anyway.
  - Several pay links with no space between them are over-masked as one span. That is the safe direction.
- **Tests.** Unit, plus pgTAP send_gate 106-107.

**m1 (limiter): fixed. Files: `src/lib/rate-limit.ts`, `pay/[token]/route.ts:132-134`, `e/[token]/answer/route.ts:24,39`.**
- **`/pay/`.** The HMAC check comes first, so a made-up token is a 404 and never counted. Then `full` (counts nothing), then `add`, then the DB read.
- **Estimate route.** It reads `full` before the DB and counts only when `estimate_decide`'s outcome is not `not_found`.
- **Flushing.** Made-up tokens never enter the map, so they cannot fill or flush it. Expired entries are swept before the fallback clear.
- **Probing.** It cannot be used to probe whether a token is valid:
  - A 429 only appears after `max` accepted tries. That needs a correctly signed /pay/ token, or an estimate token the database knows.
  - A made-up token gets the same 404 (pay) or the same page (estimate) every time.
  - Tokens are 256-bit or HMAC-signed, so there is nothing to enumerate.
- **Small behaviour change.** A 400 (bad choice, reason too long) on the estimate route is no longer counted. It never reaches the database, so this is fine.
- **Overshoot.** Two simultaneous posts can both pass `full` before either `add` runs, so the limit can be exceeded slightly. It is per instance, and the Firewall rule stays the shared guard. Accepted.

**m2 (host bound): fixed.**
- `{0,253}` replaces the unbounded prefix in all 8 bare patterns in both twins. Postgres' bound limit is 255, and the db tests pass.
- **Measured** (Node 26), all 13 TS link patterns on 50 KB, against the unit bar of 1.5 s:

  | Input | Time |
  |---|---|
  | `a`… | 247 ms |
  | `%25`… | 284 ms |
  | `%2525`… runs | 321 ms |
  | `%2Fd%2F` near-misses | 289 ms |

  That is about 5x headroom, so it should hold under full-suite load.

**m4 (docs): done.** go-live §6 now has:
- the full-policy header checks for `/p/`, `/d/` (noting `object-src 'self' blob:`) and `/c/`;
- `curl -I /login`;
- the signer document `?in=page` check proving last-rule-wins on Vercel;
- the `csp.spec` run against `next start`, with zod's probe called out;
- Firewall rules for `/pay/*` and `/e/*`.

**SQL hygiene.**
- `ascii_digits` is re-created from its only body (92-3). `redact_text` and `redact_json` are re-created from the 92-3 bodies. The diffs show only the `{0,253}` bound, the two pay patterns and the quick-test change.
- 3 revokes are restated (public, anon, authenticated, service_role). Same signatures, `create or replace`, no overloads.
- The newer `20261015192707_partner_staff_words.sql` does not touch these functions.
- `send_gate`, `call_record` and `health_check` are untouched.
- The committed 92-3 migration is unchanged.
- Re-stamp both migrations after feat's newest at cherry-pick.

**Nothing new broke.** The reported gate:
- db 6,012 pass;
- integration 639/639;
- unit 5,288 plus the known what-if load timeout, 19/19 on rerun;
- prod `csp.spec` 3/3;
- e2e 374 plus 1 known workflows load flake, 49/49 on rerun.

## Critical

None.

## Important

None.

## Minor (no fix round; record or carry)

- **n1. The scheme link patterns are still quadratic on a long value made of many `http://` with no spaces.** This was there before 92-3; the new pay pattern adds one more. File: `src/lib/automation/redact.ts:16-30`, the `https?:\/\/\S*\/x\/` patterns.
  - **Measured:** 49 KB of repeated `http://` takes 141 ms per pattern, about 1.1 s for the 8 scheme patterns.
  - It only affects outbound webhook values. SQL is unaffected.
  - **Carry** (92-12 or the next redact change): bound `\S*` (for example `\S{0,2048}`) in both twins.
- **n2. `csp.spec`'s `ZOD_PROBE` filter (`tests/e2e/csp.spec.ts:29-33`) sets aside every refused `eval`, not only zod's.**
  - In a production run, a real eval-dependent break would not fail this spec. It would show as a functional failure elsewhere.
  - A violation event cannot tell zod's probe apart from other evals, so this is accepted. The go-live line already says what to expect.
- **n3. `/URI` actions with `javascript:` targets are allowed** (see I1). Accepted; optional later.
