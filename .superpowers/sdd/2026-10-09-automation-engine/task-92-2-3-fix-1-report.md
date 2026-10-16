# Task 92-2 + 92-3 fix round 1 report (lane 2)

**Status: DONE**

- Commit `fa315d56` fix(security): Task 92-2/92-3 fix round 1 (I1, I2, I3, EN233, m1, m2, m4). It is on `feat/lane2f` after `ce44cea2`, and not pushed.
- New migration `20261015224907_sensitive_guards_fixes.sql`, made with `npx supabase migration new`. The committed `20261015204456_sensitive_guards.sql` is untouched.
- Re-stamp both after feat's newest migration at cherry-pick.

## Per item

| Item | What changed | Test seen failing first |
|---|---|---|
| I1: lowercase `#xx` names and `/S` by reference | `src/lib/signing/pdf.ts`: a new `nameOf` decodes `#xx` in either case, from `PDFName.decodeText()`. pdf-lib keeps a lowercase-hex name as the literal text `#4aS`. Dictionary keys are compared by iterating `dict.keys()`. `/S` and `/Type` are read with `dict.lookup` (through a reference) and compared decoded. The catalog's `OpenAction` is found by its decoded key, and its `/S` is read with `lookup`. | `tests/unit/signing/pdf.test.ts`, 5 failing first: lowercase-hex `/JS`+`/JavaScript`, lowercase-hex `/Launch`, mixed-case `/Sub#6dit#46orm`, lowercase-hex `/OpenAction` (URI on open), and `/S` by reference (`/Launch` refused; a GoTo by reference still allowed). The files are built by byte-replacing a PDF saved with `useObjectStreams: false`. A 6th case, lowercase-hex `/EmbeddedFiles`, already passed: the attachment's `/EF` and `/Type /EmbeddedFile` still caught it. I kept it as a guard. |
| I2: SQL digit fold worst case | The new `private.ascii_digits` keeps the bracket test and the same 760-digit table. When a text holds such a digit, it is cut into runs of other-script digits and runs of anything else in one regex pass (`regexp_matches ... with ordinality`), and only the digit runs go through `translate`. `sensitive_kind` and `mask_sensitive` call it by name and are not re-created. | `sensitive_guard.test.sql` (plan 44 → 47): 3 timing tests on 190 KB of English plus one U+1FBF9 failed against the 92-3 body. Measured: `sensitive_kind` 1,744 ms, `mask_sensitive` 1,992 ms, `redact_json` 2,180 ms. After the fix, psql measured 20 ms, 17 to 44 ms and 29 ms. |
| I3 (ruling): disclosure PDF in a `blob:` frame | `next.config.ts`: the `policy()` helper takes the object sources. The `/d/:path*` rule now uses `DOCUMENT_LINK`, the private-link headers with `object-src 'self' blob:`. Every other rule keeps `object-src 'none'`. I did no manual browser check, per the ruling. | `tests/unit/next-config.test.ts`: the `/d/:path*` header assertion failed first. |
| EN233: `/pay/` link tokens | TS `redact` and SQL `redact_text` mask `/pay/<body>.<tag>` (`[A-Za-z0-9_-]{1,100}\.[A-Za-z0-9_-]{43}`) as `[payment link]`. This covers a link with a scheme, a bare link, `%2F`, and a slash encoded twice or more (`%(?:25)*2f`). `redact_json`'s quick test names `pay` beside `/u/` and `/r/`. `redact_text` and `redact_json` are re-created from the 92-3 bodies, with grants restated and no overloads. | Unit "a payment link is redacted" failed first. pgTAP `send_gate` tests 106 and 107 (plan 121 → 123) failed first. |
| m1: limiter flush | `src/lib/rate-limit.ts`: `perMinute` now returns `{ full, add }`, so a try can be checked without being counted. Expired entries are swept before the old clear. `/pay/`: `readPayToken` (the HMAC check) runs first, and a made-up token is 404 and never counted. Estimate answer route: it checks `answerLimited` (counts nothing) and counts with `answerCounted` only after `estimate_decide` found the estimate (outcome not `not_found`). Made-up tokens never enter the map, so they cannot fill or flush it. | Integration "a made-up pay token is never counted" (the 6th post was 429) and "an estimate link takes at most 10 answers a minute, and a made-up token is never counted" (the 11th made-up post was 429) both failed first. |
| m2: unbounded host prefix | Both twins: `[^\s/]*` / `[^[:space:]/]*` became `{0,253}` in every bare-link pattern (7 old patterns and the new pay one). | Unit "a long value with no space or slash is read quickly" failed first: 50 KB of `a` took 10.4 s through `redact`. It now passes under the 1.5 s bar. |
| m4: docs | `docs/go-live.md` §6. The `/p/` check expects the full policy (starts `default-src 'self'`, has `object-src 'none'`, no `'unsafe-eval'`, ends `frame-ancestors 'none'`), and the `/d/` and `/c/` lines match. New paragraphs: `curl -I /login` for the policy and `DENY`; the signer document `?in=page` must answer exactly `frame-ancestors 'self'` + `SAMEORIGIN` on Vercel; one `csp.spec` run against `next start` before a policy change (zod's eval probe is expected); Firewall rules on `/pay/*` and `/e/*`. `csp.spec.ts` now sets aside a refused `eval` (`script-src eval` / "Refused to evaluate a string as JavaScript"), so it can run against a production build. | n/a (docs). The production run is in the gate below. |

## Gate (exact counts)

| Check | Result |
|---|---|
| `db reset` + `seed:packs` (13) + `demo:seed` | OK |
| `npm run test:db` | 121 files, 6,012 tests, **PASS** |
| Unit | 224 files, **5,288 passed, 1 failed** under full load: `tests/unit/proposals/what-if.test.ts` "the browser's math reproduces every sent figure of every pack", the 30 s timeout, the same load flake as before. Rerun once: **19/19 passed**. |
| Integration | **70 files, 639/639 passed** |
| Typecheck | clean |
| Lint | 0 errors. 2 warnings, both in `.superpowers/.../mock-src` (not mine). |
| Build | OK |
| `gen:types` | no diff |
| `csp.spec.ts` against `next start` (production build, temporary config deleted afterwards) | **3/3 passed**, 85 page shapes, 0 violations other than zod's eval probe (set aside). |
| Full e2e (`next dev`) | 382 tests: **374 passed, 1 failed, 7 did not run**. The failure was `workflows.spec.ts:1882` "the mockup's example is built by keyboard…": a 5 s wait for "Published version 1 and switched it on" under load. |
| E2E rerun once of the load-flaky file `tests/e2e/workflows.spec.ts` | **49/49 passed** |
| `npm run demo:reset` | done |

## Release notes (additions)

- Stored copies (message bodies, alerts, engine events and step details) mask `/pay/` links as `[payment link]`.
- The `/d/` document link's policy allows the browser's PDF viewer (`object-src 'self' blob:`) for the disclosure; every other page keeps `object-src 'none'`.
- **m3 (accepted):** a template saved before 92-2 is not checked again. A template's stored PDF was checked only when it was saved, and sends from a template use it as stored. There is no production data yet.
- `/pay/` and estimate answer limits count only real links.

## Concerns

None new. The flakes seen (the unit what-if timeout, e2e workflows.spec:1882) are load timing and are already on 92-12's list.
