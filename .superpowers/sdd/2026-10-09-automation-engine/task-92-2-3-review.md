# Task 92-2 + 92-3 review (lane 2)

Reviewed: `feat/lane2f` `e2643420` (92-2: C09, C10, C11, C12, C04, C71) and `ce44cea2` (92-3: C119, C120) on `0c58b71a`, from the lane-2 checkout. Inputs: task-92-plan.md rows, task-89-security.md M1/M2/M3/M6, task-92-2-3-report.md, task-92-2-3-package.diff, Ruling EN233, `node_modules/next/dist/docs/01-app/02-guides/content-security-policy.md` and `.../next-config-js/headers.md`, installed `zod` 4.6.5, `@pdfme/pdf-lib` 6.2.1 and `pdfjs-dist` 6.3.289. Read-only: no tests, DB or app runs. Two scratch Node checks only: the SQL digit table against Node's `\p{Nd}`, and regex timings.

## Verdict: Changes needed

The work is careful and mostly right. The CSP shape, header order, C11, C12, the SQL re-creations, C120 and the `redact_json` gap fix are all sound. Two security findings block approval:
- A real bypass of the C71 PDF check (I1).
- An unmeasured worst case in the SQL digit fold, which now sits on every guarded write (I2).

A third item (I3) needs one manual check in a real browser.

## What I checked and found right

- **CSP (C10).** It has `script-src` with no `'unsafe-eval'` in production (only when `NODE_ENV=development`, as the Next guide says). It also has `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'` and `default-src 'self'`.
  - **`'unsafe-inline'` is accepted.** T89 M2 is defence in depth, and `src` has no `dangerouslySetInnerHTML` (grep: 0). Link pages are static, and the Next guide's "Without Nonces" policy is this one. The `ponytail:` note names the upgrade path.
  - **Leaving out `form-action` is correct, not just allowed.** `/c/<token>` posts to `/c/<token>/start`, which 303s to accounts.google.com / Stripe. `/pay/` posts to Authorize.net. Chrome applies `form-action` to redirects after a form post, so `'self'` would break the connect invite.
  - **Third parties.** No Stripe.js, connect-js, Google script, analytics or `next/script` exists in `src` (grep: 0). Stripe, Authorize.net and Google flows are top-level navigations, which CSP does not govern.
  - **`connect-src` and realtime.** The `https:` Supabase origin also matches `wss:` (CSP3 scheme upgrade).
  - **pdf.js** runs with `isEvalSupported: false` (`pdf-pages.tsx:23`) and a same-origin module worker.
- **Header order (C09).** Next's headers doc (headers.md l.47) says the last matching rule overrides the same key. So `/:path*` first, then `/s/:token/document` with `frame-ancestors 'self'` + `SAMEORIGIN`, is right. `signing-signer`/`csp.spec` assert the exact values.
  - The app frames only:
    - the signer document (same origin, own header),
    - the disclosure (`blob:`).
  - No app page is framed by the app.
- **zod eval noise: accepted, no fix.** Installed zod 4.6.5 has both `z.config({ jitless: true })` and a pre-seeded `globalThis.__zod_globalConfig` (`v4/core/core.js:135`). With `jitless`, `allowsEval` skips its probe (`v4/core/util.js:219-222`).
  - The probe runs when the first `z.object()` is built (`v4/core/schemas.js:1166-1168`), not at parse time. So the flag must be set before any client chunk evaluates a schema module.
  - No client file imports zod directly; it arrives through shared lib modules. So no single early module exists, and `instrumentation-client` evaluates too late, as the implementer found.
  - The effect is one refused, swallowed `new Function("")` per page. zod falls back to its plain parser, and there is no report endpoint. Revisit only if a CSP report endpoint is added (filter `blockedURI=eval`).
- **C11.** Reviewing `fromAnotherSite`:
  - It refuses `cross-site` and `same-site` before anything is read or logged, on all 3 routes.
  - Allowing `none` (address bar, bookmark) and a missing header is a safe default. Supabase cookies are `SameSite=Lax`, so a cross-site `<img>`/`<audio>`/`fetch` carries no session anyway. Only a top-level link from a browser too old to send `Sec-Fetch-Site` gets through, and that only logs an open (T89 M3: audit noise).
  - All in-app callers are same-origin: `signing-buttons.tsx:67` fetch, `signing-field-editor.tsx:113` pdf.js, `load.ts:237` `<audio>`. No email or notification links to these routes (grep).
  - Concern 3: accepted.
- **C12.** The only use is `@import "shadcn/tailwind.css"` (`globals.css:3`), which is build time beside `tailwindcss`/`@tailwindcss/turbopack` (devDependencies). There is no runtime import, and the lock diff is only `"dev": true`.
- **C04.** The limit is keyed by `tokenHash(token)`, not by IP or any header, so no header spoofing applies. It counts before any DB read. GET is not counted. The estimate route keeps its behaviour.
  - Concern 2 (per instance) is accepted, but see m1 and the docs item.
- **C71.** Covered:
  - Object streams are parsed by pdf-lib (`dist/index.js:7592`), so objects inside `ObjStm` are walked.
  - Compressed content streams don't matter: the keys sit in dictionaries.
  - `/Next` chains under a GoTo `OpenAction` or link are caught by the recursive walk.
  - A stack overflow on deep nesting lands in the existing `catch` (refused).
- **C119.**
  - **SQL table vs Node.** I parsed the `ascii_digits` bracket class and translate table out of the migration and compared them with Node 26.7 (Unicode 17.0) `\p{Nd}`: 760 code points, identical runs, every mapped value equal to the TS `digitValue`. That covers Arabic-Indic, Devanagari, fullwidth, Osmanya, the mathematical runs 1D7CE-1D7FF, Ol Onal starting at 1E5F1, and Myanmar 116D0-116E3.
  - **TS mapping.** `asciiDigits` position mapping (two-unit digits, end index) is correct.
  - **Unicode drift.** If production Node has an older Unicode than 17, SQL knows more digits than TS. That is the safe direction (the trigger is SQL).
  - Deviations 1-3 are accepted: `hits()` is the one place every caller passes through.
- **C120.** `%(?:25)*2f` holds no nested quantifier over the same characters and no decode loop, so it is bounded and linear in Postgres. The TS cost is covered in m3.
- **`redact_json` gap fix.** The quick test now names `/u/` and `/r/`; this is correct and tested (send_gate 105).
- **SQL hygiene.** Each function body was diffed against its newest source:
  - `sensitive_kind`: v2 (one line).
  - `mask_sensitive`: send_gate (3 lines).
  - `redact_text`, `redact_json`: estimates (patterns and quick test only).
  - Every other migration that defines these functions is older (listed). `feat` has none newer.
  - Revokes match the old ones (public, anon, authenticated, service_role), `ascii_digits` included. There are no overloads and no index, check or generated column using them.
  - `send_gate`, `call_record` and `health_check` are untouched (diff stat).
  - `reject_sensitive` is correctly not re-created.

## Critical

None.

## Important

**I1. `checkPdf` misses names written with lowercase hex escapes, so a script PDF passes (C71 false negative).** Files: `src/lib/signing/pdf.ts:46-57`, with pdf-lib `dist/index.js:1406`.
- **Cause.** pdf-lib decodes `#xx` in names with `/#([\dABCDEF]{2})/g` (uppercase only, no `i`). A name like `/#4aS` therefore stays the PDFName `"/#4aS"`, not `/JS`. PDF viewers decode hex escapes in either case: pdf.js `Lexer.getName`, PDFium.
- **Failure scenario.** A sender uploads a PDF whose page link (or `OpenAction`, or name tree entry) is `<< /S /#4aavaScript /#4aS (app.alert(1)) >>`:
  - `ACTIVE_KEYS` does not match `"/#4aS"`, and `ACTIVE_ACTIONS` does not hold `"/#4aavaScript"`, so `checkPdf` returns `{ pages }`.
  - The signer opens the original in Firefox, whose pdf.js runs PDF scripts. Chrome's PDFium runs a subset.
  - The same works for `/#4caunch`, `/Sub#6ditForm`, `/E#6dbeddedFiles` and `/#4fpenAction`. Only `/AA` and `/EF` cannot be hidden this way: their hex codes are digits only.
- **Second, smaller gap.** Line 56 reads `/S` with `dict.get`, so an indirect `/S 12 0 R` (→ `/Launch`, `/SubmitForm`, `/GoToR`, `/ImportData`) gives `"12 0 R"` and passes. Viewers resolve it. A JavaScript action is still caught by its `/JS` key; these four are not.
- **Fix.**
  - Add one helper that decodes `#xx` case-insensitively from `String(name)`.
  - Compare dictionary keys by iterating `dict.keys()` through it, instead of `dict.has(PDFName.of(...))`.
  - Read `/S` and `/Type` with `dict.lookup` and compare their decoded names.
  - Use the same helper for the catalog's `OpenAction` lookup.
  - Add unit cases: lowercase-hex `/JS` + `/S /JavaScript`, lowercase-hex `/Launch`, and `/S` held by reference. Build them by byte-replacing a saved PDF (`useObjectStreams: false`), because pdf-lib escapes `#` itself when it writes.

**I2. SQL `ascii_digits` worst case is unmeasured and likely about 0.5 s per call on a 190 KB text (C119 performance).** File: `supabase/migrations/20261015204456_sensitive_guards.sql:23-33`.
- **Why the test does not show it.** Postgres `translate()` scans the from-list linearly for every source character (oracle_compat.c). A character that matches nothing, such as any ASCII letter, walks all 760 entries. The new test (`sensitive_guard`, "a 190 KB text of Arabic-Indic digits ...") is close to the best case: Arabic-Indic sits first in the list, and the text is mostly those digits.
- **Worst case.** An ordinary long English body (an inbound HTML email, a pasted document) that holds one other-script digit anywhere. One "𝟭𝟬𝟬% off" in a marketing email is enough; mathematical bold digits are common in promo text. That passes the bracket test and then costs about 190 K × 760 ≈ 145 M comparisons per `translate`.
- **How often it runs.** It runs once in `sensitive_kind` (the CR020 trigger, per JSON string), twice per `mask_sensitive`, and again for every string in `redact_json`. Estimate (not measured): around 0.3-0.6 s per call and a few seconds per stored or redacted message.
- **Fix.**
  - Add the worst-case timing test: about 190 KB of ASCII words plus one U+1FBF9 at the end, under the existing 1 s bar, for `sensitive_kind`, `mask_sensitive` and `redact_json`.
  - If it fails, translate only the runs of other-script digits, so the cost is O(n) plus 760 × the digits found. Split with the existing `private.regexp_tokens(p_text, '([<class>]+)', 'g')`, or with `regexp_matches ... with ordinality`.

**I3. The funding disclosure PDF is a `blob:` frame under a policy with `object-src 'none'`; verify it in a real browser.** Files: `src/components/funding/link-page.tsx:336` (`<iframe src={blob:...}>` and the "open in a tab" link), `next.config.ts:19,33` (`/d/:path*` gets `PRIVATE_LINK` = the full policy).
- **Why it is a risk.** A `blob:` document inherits its creator's policy container, so the PDF viewer's document runs under the `/d/` page's `object-src 'none'`.
- **Gap 1: headless Chromium has no PDF viewer.** Playwright's headless Chromium does not load the built-in viewer, so neither `csp.spec` nor the funding e2e can show whether Chrome or Safari refuses to load the plugin there.
- **Gap 2: the crawl never reaches the page.** `csp.spec` skips `/d/` entirely.
- **What breaks.** The client clicks "Open the disclosure" and sees an empty frame and an empty new tab. Figures are still shown (`disclosure !== null`), so the offer can be chosen without a readable disclosure. That is a compliance problem in the funding flow.
- **Fix.**
  1. Open a disclosure PDF on a `/d/` link in headed Chrome and in Safari, with the policy on.
  2. If either shows "Refused to load plugin data ... object-src", give the `/d/:path*` rule a policy with `object-src 'self' blob:`. Leave every other rule at `'none'`.
  3. Record the result in the report.
- The signer frame is not affected: it is an http(s) same-origin document with its own `frame-ancestors 'self'` header and no `object-src`.

## Minor

**m1. Junk tokens can flush the `/pay/` (and `/e/`) limiter.** Files: `src/lib/rate-limit.ts:10`, `src/app/(public)/pay/[token]/route.ts:131`.
- **Failure scenario.** The count runs before `readPayToken`, and the map is `clear()`ed above 10,000 keys. Someone holding a pay link makes 5 clicks, then posts 10,001 random tokens (each a cheap 404), and the link's count is gone. Repeat.
- **Fix.** It costs no DB read:
  - Count only a token that `readPayToken` accepts (an HMAC check). In the route: `if (!readPayToken(token)) return gone(); if (clicks(tokenHash(token))) return tooMany();`. The estimate route should verify its token before `answerLimited`.
  - Optionally drop expired entries before clearing.

**m2. The TS link patterns are quadratic on long values with no spaces. This is old (pre-existing); C120 doubles one case.** File: `src/lib/automation/redact.ts:18-26`.
- **Measured** (Node 26, one pattern, 50 KB of text with no spaces):
  - plain `a…`: 1.5 s before, 1.7 s after;
  - `%2525…` runs: 1.4 s before, 3.1 s after.
- There are 7 such patterns per value. `redact` runs on outbound webhook step values (`webhooks/send.ts:75`), and a public lead form can fill a contact field.
- SQL is unaffected (Postgres regex is not backtracking).
- **Fix.** Bound the host prefix to `[^\s/]{0,253}` (the longest DNS name) in both twins, while EN233's patterns are added. Otherwise carry it as a new C-row.

**m3. Existing templates are not re-checked.** `sendFromTemplate`, bulk send and the engine's send step use a template's stored PDF, which was checked only when it was saved. A template saved before 92-2 could hold a script. There is no production data, so this is accepted. One line in the release notes is enough.

**m4. Docs (can go to 92-13).** All in `docs/go-live.md`:
- §6 checks `Content-Security-Policy: frame-ancestors 'none'` exactly at l.206, 208 and 210. That must become "the full policy, ending in `frame-ancestors 'none'`".
- Add `curl -I` of `/s/<token>/document` expecting exactly `frame-ancestors 'self'` + `SAMEORIGIN` on the Vercel deploy. That proves the "last rule wins" order holds on Vercel's router, not only in `next dev`/`next start`.
- Add `/pay/*` and `/e/*` to the Firewall rate-limit list. `rate-limit.ts`'s `ponytail:` note names the Firewall as the shared guard, and the doc has no such rule.
- Add one line to run `csp.spec` once against `next start`: dev allows eval, so only a production build shows eval-only violations.

## Rulings on the report's concerns

1. **zod eval noise:** accepted (see above). No fix round.
2. **In-memory limits:** accepted, with m1 and the m4 Firewall line.
3. **Old browsers without `Sec-Fetch-Site`:** accepted (Lax cookies, audit noise only).
4. **`/pay/` tokens not redacted:** already ruled yes (**EN233**), so it is in the fix list.
5. **Wide `checkPdf` refusal:** accepted. The way out is "print to PDF", and the app places its own fields.
6. **Flakes:** to 92-12's list (what-if timeout, connectors-calendar deadline poll, e2e design goto, partners phone navigation, signing fresh MFA).
- **Deviations 1-5:** accepted. Re-stamp `20261015204456_sensitive_guards.sql` after feat's newest migration at cherry-pick.

## Fix-round list

1. **I1** `checkPdf`:
   - Case-insensitive `#xx` name decoding for keys, `/S` and `/Type` (via `lookup`), and `OpenAction`.
   - Unit cases for lowercase-hex `/JS`+`/JavaScript`, lowercase-hex `/Launch`, and `/S` by reference.
2. **I2** SQL digit fold:
   - Worst-case timing test (190 KB ASCII + one U+1FBF9) for `sensitive_kind`, `mask_sensitive` and `redact_json`, under 1 s.
   - If it fails, translate only the other-script digit runs.
3. **I3** Headed Chrome + Safari check of the `/d/` disclosure PDF (frame and new tab) with the policy on. If it is blocked, use `object-src 'self' blob:` on the `/d/:path*` rule only, with a unit-config assertion.
4. **EN233** Mask `/pay/<body>.<tag>` link tokens in both twins, in `redact_text`/`redact`, both with a scheme and as bare, `%2F` or twice-encoded paths, as `[payment link]`. Pattern shape: `[A-Za-z0-9_-]{1,100}\.[A-Za-z0-9_-]{43}`. Also:
   - Add `pay` to `redact_json`'s quick test.
   - Add tests in `redact.test.ts` and `send_gate.test.sql`.
   - This is SQL: re-create `redact_text` and `redact_json` from the 92-3 bodies, in the same or a follow-up migration.
5. **m1** Count `/pay/` clicks only after `readPayToken` accepts the token; do the same for the estimate answer route.
6. **m2** (optional in this round, else carry) Bound the host prefix to `{0,253}` in both twins' bare-link patterns.
7. **m4** go-live lines (or hand to 92-13): full-policy header checks, the signer document header check on Vercel, Firewall rules for `/pay/*` and `/e/*`, and one `csp.spec` run against `next start`.
