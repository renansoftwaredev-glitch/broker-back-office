# Task 92-2 and 92-3 report (lane 2)

**Status: DONE_WITH_CONCERNS**

- Branch `feat/lane2f`, checkout `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`. Base `0c58b71a`.
- Commits:
  - `e2643420` feat(security): app and link hardening (Task 92-2: C09, C10, C11, C12, C04, C71)
  - `ce44cea2` feat(guards): sensitive-text guards read every script's digits and twice-encoded links (Task 92-3: C119, C120)
- Not pushed. Nothing staged from `.superpowers/`, `.claude/`, `supabase/config.toml`, `demo-safety.test.ts` or `design/built/`.

## Per-carry outcome

| Carry | Outcome | Where | Test seen failing first |
|---|---|---|---|
| C09: no frame-ancestors / X-Frame-Options on app pages | Fixed. A `/:path*` rule sends `X-Frame-Options: DENY` and a policy with `frame-ancestors 'none'`. It comes first, so each link rule still wins for its own header. The signer's PDF keeps `frame-ancestors 'self'` + `SAMEORIGIN`. | `next.config.ts` | `tests/unit/next-config.test.ts` (2 failed before) |
| C10: no CSP `script-src` | Fixed, **enforced** (choice below). | `next.config.ts` | Same unit test. Plus `tests/e2e/csp.spec.ts`: with `'unsafe-inline'` taken out, its 3 tests failed (violations caught, crawl hung), so the detector works. |
| C11: GET with a side effect (signed copy logs a vault "review" open) | Fixed for all 3 member file routes (signed copy, template PDF, voicemail). `Sec-Fetch-Site: cross-site` or `same-site` gets 403 "Open this from the app." before anything is read or logged. `same-origin`, `none` (address bar) and a missing header (not a browser) are answered as before. Also: the template PDF route logs a vault open too, not only the signed copy as M3 said. | `src/lib/fetch-site.ts`, the 3 `route.ts` | `tests/unit/api/member-downloads.test.ts` (3 failed before) |
| C12: `shadcn` in dependencies (7 high) | Fixed. Moved to devDependencies at the same pinned 4.21.4. The lock diff is only 308 `"dev": true` lines. The only use is `@import "shadcn/tailwind.css"` in `globals.css`, which is build time, the same as `tailwindcss` (already a devDependency). Nothing imports it at runtime. `npm audit --omit=dev`: 7 high before, **0 vulnerabilities** after. | `package.json`, `package-lock.json` | n/a (dependency move; audit is the evidence) |
| C04: `/pay/` POST has no throttle | Fixed. At most 5 clicks a minute per link, keyed by the token hash. The count runs before any read. The 6th gets the 429 page with `Retry-After: 60` and never reaches Authorize.net. GET still shows. The limiter is lifted into `src/lib/rate-limit.ts` (`perMinute`); the estimate answer route now uses it with the same behaviour. | `src/lib/rate-limit.ts`, `src/lib/payments/estimates.ts`, `src/app/(public)/pay/[token]/route.ts` | `payments-authorizenet.test.ts` "a pay link takes at most 5 clicks a minute…" (failed before) |
| C71: `checkPdf` allows script, actions, attached files | Fixed. Every indirect object and its direct values are walked. Refused (as `{ error: "SG007", active: true }`): `/AA`, `/JS`, the `/JavaScript` and `/EmbeddedFiles` name trees, `/EF`, `/Type /EmbeddedFile`, an action `/S` of JavaScript/Launch/SubmitForm/ImportData/GoToR/GoToE/RichMediaExecute, and any `OpenAction` that is not a destination or GoTo. Still allowed: open-at-page, URI links, GoTo links, Dest, plain fill-in fields. The send and template-save actions now say "This PDF has scripts, actions or attached files. Print it to PDF first, then upload it again." | `src/lib/signing/pdf.ts`, `src/lib/actions/signing.ts` | `tests/unit/signing/pdf.test.ts`: 11 new refusal cases failed before. `tests/integration/signing.test.ts` "a PDF with a script is refused when it is sent" (words) failed before. |
| C119: non-ASCII decimal digits (TS + SQL) | Fixed in both twins. See deviation 1 on where. TS `findSensitive`/`stripSensitive` read every `\p{Nd}` as 0-9. Positions map back to the original text, digits beyond U+FFFF included. The SQL side has a new `private.ascii_digits`: 760 digits, Unicode 17, translated one character for one. A bracket test skips it when the text has none, so plain text pays one linear scan. It feeds `private.sensitive_kind`, so the CR020 `reject_sensitive` trigger now catches these numbers too, and `private.mask_sensitive` masks them. | `src/lib/funding/sensitive.ts`, migration `20261015204456_sensitive_guards.sql` | 18 unit tests failed before (sensitive + redact). pgTAP `sensitive_guard` aborted at test 9 (function missing) before the migration. |
| C120: `%252F` double-encoded links | Fixed in both twins. `(?:/\|%2f)` became `(?:/\|%(?:25)*2f)`, so encoded twice or more, all 7 link kinds. Covers TS `redact` and SQL `redact_text` + `redact_json`'s quick test. | `src/lib/automation/redact.ts`, same migration | Unit "a link encoded twice or more is redacted" failed before. pgTAP send_gate tests 103–105 failed before. |

**Found here and fixed (flagged):** `private.redact_json`'s quick test named only `/d/ /p/ /s/ /i/ /e/`. A JSON value holding only an unsubscribe or review link (`/u/`, `/r/` `<ids>.<token>`) kept its token in engine event payloads, vars and step details. The quick test now names them. pgTAP test 105 failed before.

## CSP: what I chose and why

**Choice: enforced on every page.** No report-only phase:
- A report-only header does nothing without a report endpoint, so it would not close C10.
- Instead the policy is verified against the pages: a new crawl spec plus the full e2e suite running with the policy on.

The policy:
`default-src 'self'; script-src 'self' 'unsafe-inline' ['unsafe-eval' in next dev only]; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' <NEXT_PUBLIC_SUPABASE_URL origin>; frame-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`

Why each source is allowed:
- **https: images:** a business's logo on `/i/` and `/e/` (https only).
- **blob: frames:** the disclosure PDF.
- **Supabase in connect-src:** browser sign-in and signed vault upload/download URLs.
- **pdf.js worker:** same origin.

Why `'unsafe-inline'` and no nonce:
- Next writes inline scripts, and a nonce makes every page dynamic.
- The proxy skips the link pages.
- Next's own guide gives this policy "without nonces".
- It still refuses scripts from any other site, plugins, `<base>` hijack and framing. A `ponytail:` note in `next.config.ts` names the upgrade (a nonce from the proxy).

Left out on purpose:
- `form-action`: `/pay/` posts to Authorize.net, and OAuth and Stripe flows redirect after posts.
- `upgrade-insecure-requests`: it would break local http Supabase.

Verification:
1. `tests/e2e/csp.spec.ts`, signed in as the owner with a seeded HVAC client and a funding client. It crawls every link (one page per address shape) and fails on any `securitypolicyviolation` event or console CSP line. **85 page shapes, 0 violations.** It also checks the sign-in page and a signer link with its framed PDF (0 violations), and the headers. The 3 tests failed when `'unsafe-inline'` was removed.
2. The full e2e suite runs with the policy on (all green after the reruns below).
3. **Production build check.** I ran the same spec once against `next start` through a temporary config, deleted afterwards and not committed. All other directives were clean. The only violations were `script-src eval`, one per page (87): zod 4's `allowsEval` probe (`new Function("")` inside try/catch). zod falls back to its plain parsers, so nothing breaks.
   - I tried `z.config({ jitless: true })` and `globalThis.__zod_globalConfig` in `instrumentation-client.ts`. Neither works: page chunks build zod schemas before that file runs. Reverted.
   - See concern 1.

## Gate (exact counts)

| Check | Result |
|---|---|
| `db reset` + `seed:packs` (13 packs) + `demo:seed` | OK |
| `npm run test:db` | 121 files, 6,007 tests, **PASS** |
| Unit (`vitest run`) | **224 files, 5,281 passed**. An earlier run had 1 failure: `what-if.test.ts` "the browser's math reproduces every sent figure of every pack" hit its 30 s timeout under the full-suite load. It passes alone (19/19, about 3 s for that test with or without my `sensitive.ts`; I checked by swapping the file back), and the next full run was green. |
| Integration (`test:int`) | 70 files, **636 passed, 1 failed**: `connectors-calendar.test.ts` "a poll stops at its deadline…" (a timing test; no file of mine). Rerun alone: 7/7 passed. |
| Typecheck | clean |
| Lint | 0 errors. 2 warnings, both in `.superpowers/.../mock-src/*.mjs` (not mine). |
| Build | OK |
| `gen:types` | no diff |
| Full e2e | 382 tests: **347 passed, 6 failed, 29 did not run** (serial blocks after a failure). See below. |
| E2E rerun of the 6 failing files (design, document-link, partners, proposals, signing-signer, signing) | **80 passed, 0 failed** |
| `npm run demo:reset` | done |

The 6 full-run failures:
- 3 were real and mine: `document-link`, `proposals` and `signing-signer` asserted the old exact `frame-ancestors 'none'` header. They now match the full policy ending in `frame-ancestors 'none'`. The fix is folded into the 92-2 commit.
- 3 were load flakes that passed on the rerun:
  - `design` "long client name": `page.goto` timeout.
  - `partners` W-9 phone navigation.
  - `signing` fresh-MFA status.

## Deviations

1. **C119 is fixed in `findSensitive`/`stripSensitive` (the internal `hits()`), not in `fold`.** progress.md l.167 suggested mapping `\p{Nd}` in `fold`. But many callers pass raw text that is never folded: imports, notes, task titles, webhook values, booking titles. The SQL guard folds nothing either. The one place every caller goes through is `hits()`. `fold` is unchanged; folded callers are covered too.
2. **`private.mask_sensitive` now returns a text that held a number with all its digits as 0-9.** Example: "ref ١٢٣ card [number removed]" becomes "ref 123 card [number removed]". The TS `stripSensitive` keeps the other digits as written.
   - A text with no number is unchanged. TS `redact` already returns the folded text in the same case.
   - Exact parity in SQL needed per-character rebuilding, so I left it out.
   - A pgTAP test states the behaviour, and the shared case table has no case that mixes both.
3. **Two existing shared-table cases asserted the C119 gap:** fullwidth card → null, and Arabic-Indic SSN → null ("ASCII digits only, in both checks"). They now expect a hit.
4. **The 92-3 migration re-creates `sensitive_kind`, `mask_sensitive`, `redact_text` and `redact_json` from their newest bodies.** Those are v2, send_gate and estimates. Grants are restated, with no overloads. `reject_sensitive` is not re-created because it calls `sensitive_kind` by name. `send_gate`, `call_record` and `health_check` are untouched.
   - Merge 37 is not on feat/lane2f. Its subscription migrations on feat do not touch these 4 functions (checked).
   - Re-stamp the migration after feat's newest at cherry-pick.
5. **The 92-2 commit was amended once** to fold in the 3 e2e header assertions. It was done with soft resets: the 92-3 commit was re-made with the same message, and its tree matches the earlier commit apart from those 3 files.

## Concerns

1. **Production console noise.**
   - In a production build, every page logs one refused `eval` from zod's capability probe. It is harmless (zod uses its plain parsers).
   - The e2e suite runs `next dev`, where `'unsafe-eval'` is allowed, so it cannot see this or any other eval-only production violation.
   - Fix later in one of two ways:
     - Set zod `jitless` before any schema module loads (this needs an earlier hook than `instrumentation-client`).
     - Accept it, and filter the probe if a CSP report endpoint is ever added.
2. The C04 and estimate limits are in memory, per server instance (ponytail note in `rate-limit.ts`). The Vercel Firewall rules at go-live stay the shared guard.
3. C11 relies on `Sec-Fetch-Site`. Browsers too old to send it (Safari before 16.4) still get the old behaviour.
4. **`/pay/<ref>.<token>` links are not in any redaction list** (`redact_text`/`redact`). A pay link stored in a message body or an event keeps its token. It only lets someone pay that invoice, but it is not masked like `/i/` or `/e/`. Not in scope here; needs a ruling.
5. The `checkPdf` refusal is wide on purpose. An Acrobat form with formatting scripts (`/AA` on fields), or a PDF with attachments, is refused with "print it to PDF first".
6. Flakes seen under full-suite load (not caused here, all passed on rerun): unit `what-if` 30 s timeout, integration `connectors-calendar` deadline poll, and e2e `design` goto, `partners` phone navigation and `signing` fresh MFA. For 92-12's list.

## Release notes

- **New headers on every page and route:**
  - `Content-Security-Policy` (the policy above; the link pages send the same policy).
  - `X-Frame-Options: DENY`.
  - The signer's PDF keeps `frame-ancestors 'self'` and `SAMEORIGIN`.
  - go-live §6's curl check for `/p/` expects `Content-Security-Policy: frame-ancestors 'none'` exactly. It now gets the full policy ending in `frame-ancestors 'none'`. That docs line is for 92-13.
- Production `connect-src` takes Supabase's origin from `NEXT_PUBLIC_SUPABASE_URL` at build time. A Supabase URL change needs a rebuild.
- Member file links (signed copy, template PDF, voicemail) opened from another site now answer 403 "Open this from the app."
- `/pay/` links: at most 5 "Pay" clicks a minute each (429 after).
- Signing uploads with scripts, actions or attachments are refused with new words.
- The sensitive-number guards (CR020 trigger, message masking, imports, webhooks) now catch SSNs and cards written in any script's digits. Stored copies mask link tokens encoded twice or more, and engine JSON masks unsubscribe and review links.
- `shadcn` is now a devDependency, so builds must install dev dependencies (Vercel does). No new dependency was added.
