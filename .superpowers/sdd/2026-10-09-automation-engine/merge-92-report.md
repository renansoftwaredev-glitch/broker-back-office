# Merge 92 (Ruling EN242): security parts 92-2, 92-3 and 92-1 from lane 2 onto feat/automation-engine

**Status: DONE.** Every gate step is green. The full e2e run had 1 load flake (partners.spec:792), which passed on its one rerun.

Main checkout, branch feat/automation-engine, started on **aee13304** (chore(sdd): Task 98 batch 3 complete …). I ran `git fetch origin`
first; the source is origin/feat/lane2g. Only the eight listed commits were cherry-picked, in order, without `-x`. Every pick applied
cleanly, so nothing was staged by hand. aee13304..HEAD touches 78 files, none under .superpowers/, .claude/,
docs/design/slogan-options.png, docs/screenshots/, scripts/walkthrough/ or design/built/. The lane-2 worktree and its ports were not
touched. No subagents, no messages to other sessions, nothing pushed. The controller's three modified ledger files
(progress.md, task-92-1-report.md, task-92-1-review.md) were left as they were, unstaged.

## Commit map (on aee13304)

| New | From | Subject (short) | Files |
|---|---|---|---|
| a6ad0c37 | b65c86e7 | feat(security): app and link hardening (Task 92-2: C09, C10, C11, C12, C04, C71) | 21 |
| 574d0d21 | 27dfe101 | feat(guards): sensitive-text guards read every script's digits and twice-encoded links (Task 92-3) | 7 |
| 6984432a | a6ade600 | fix(security): Task 92-2/92-3 fix round 1 (I1, I2, I3, EN233, m1, m2, m4) | 17 |
| 9fe91702 | 032a0fbe | feat(security): webhook hardening (Task 92-1: C05, C06, C07, C79, C80, C81) | 33 |
| dee6e3f9 | 39bb74ce | fix(security): Task 92-1 fix round 1 (I1, m1, m2, m4, m5, m7, m8; EN236) | 18 |
| 11bb4dc6 | eee65a8a | fix(security): Task 92-1 fix round 2 (EN240): lasting Health alert for webhook failures a retry repeats | 30 |
| b3715322 | 0ba813a6 | fix(security): Task 92-1 fix round 3 (re-review R1-I1, R1-m1..m4) | 24 |
| 4b50f2b3 | a508cf63 | fix(security): Task 92-1 fix round 4 (re-review 2 R2-m1): connection_secret_drop takes only a Calendly token name | 2 |

No new commit was needed: no re-stamp, no rebuild migration, no conflict fix.

Checks:
- `git patch-id --stable` is identical for each old/new pair (8 of 8).
- The 78 files lane 2 changed (6a6b3842..a508cf63) are byte-identical to a508cf63 at HEAD.
- The 65 non-ledger files feat changed since the merge base (6a6b3842..aee13304) are byte-identical to aee13304 at HEAD.
- Each new commit message has exactly one `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` line (carried from the source).

## Stamp check (brief step 1)

- Merge base of feat and lane2g: **6a6b3842** (lane 2's last "drop before merge" ledger commit), parent of b65c86e7.
- Feat changed nothing under `supabase/` after it (`git diff --name-only 6a6b3842 aee13304 -- supabase` is empty).
- Feat's newest migration stayed **20261015192707_partner_staff_words.sql**. Lane 2's six sort after it, so no re-stamp:
  20261015204456_sensitive_guards, 20261015224907_sensitive_guards_fixes, 20261016015223_connections_hook_key_hidden,
  20261016023446_webhook_failure_alerts, 20261016033709_webhook_alert_kinds, 20261016043443_connection_secret_drop_calendly_only.
- `db reset` applied … 192707 → 204456 → 224907 → 015223 → 023446 → 033709 → **043443**.

## Newest bodies (brief step 2)

No rebuild migration was needed. What the six migrations create or re-create:

| Migration | Objects |
|---|---|
| 204456 | `private.ascii_digits` (new); re-creates `private.sensitive_kind`, `private.mask_sensitive`, `private.redact_text`, `private.redact_json` |
| 224907 | re-creates `private.ascii_digits`, `private.redact_text`, `private.redact_json` (its own 204456 bodies) |
| 015223 | grants only (`connections` column grants; `hook_key` hidden from `authenticated`) |
| 023446 | new `public.webhook_failure_record`, `public.health_problem_done`, `private.health_problems_keep_manual` + its trigger on `health_problems` |
| 033709 | drops and re-creates `public.webhook_failure_record` (5 arguments, its own 023446 body); new `public.connection_secret_drop` |
| 043443 | re-creates `public.connection_secret_drop` (its own 033709 body) |

- The four sensitive functions were copied from the newest bodies in the repo: `sensitive_kind` from 20261009110510 (v2),
  `mask_sensitive` from 20261011050735 (send_gate), `redact_text`/`redact_json` from 20261015160232 (estimates).
- Feat re-created none of them after the merge base: Task 98 batches 2 and 3 have no SQL, and `git grep` finds no other body in
  the partner migrations (180740, 185740, 192707).
- `health_check`, `send_gate` and `call_record` are not re-created by any of the six.
- The connection and webhook functions were not re-created on feat either.

## Conflicts (brief step 3)

None. The two sides share no file: lane 2's 78 files and feat's 65 non-ledger files do not overlap. That includes connections.ts,
the `api/hooks/**` routes (renamed to `[hookKey]`), monitoring/webhooks.ts, the Calendly webhook, the Stripe client,
docs/go-live.md, .env.example, the schema/rls/access tests and database.types.ts. Git merged every pick by itself, so there was
nothing to keep from both sides.

## Gate (lane-1 stack 553xx; unit and e2e never together)

Every step ran on 4b50f2b3.

| Check | Result |
|---|---|
| `npx supabase db reset`, `seed:packs`, `demo:seed` | OK. "Seeded 13 new pack(s); 0 already up to date" |
| test:db | **126 files, 6117 tests, PASS** |
| unit (`vitest run`) | **229 files, 5334 tests, all passed** |
| integration (`test:int`, NODE_OPTIONS=--max-old-space-size=4096) | **71 files, 681 tests, all passed** |
| typecheck | First run: 3 TS2307 errors, all in the generated `.next/dev/types/validator.ts`. They named the old route paths (`authorizenet/[connectionId]`, `stripe/connect`, `stripe/platform`), left by an earlier dev server. This is the same stale-types case the 92-1 report met. I removed `.next/dev/types` (git-ignored, generated). **Rerun: clean (exit 0).** |
| lint | 0 errors; 2 warnings, both in the untracked controller mocks (.superpowers/…/mock-src `fee`, `CSS`) |
| build | compiled, 32/32 static pages |
| gen:types | no diff: `git diff` was empty, line endings only. The file was restored and nothing was committed |
| `demo:reset`, then full e2e (`npx playwright test`) | **388 tests: 387 passed, 1 failed, 0 did not run** (33.4 min) |
| rerun of the failing file, once: `tests/e2e/partners.spec.ts` | **5/5 passed**, including :792 |
| `npm run demo:reset` | done at the end |

**The e2e failure is named as a load flake.**
- Test: `partners.spec.ts:792`, "an owner sends a sign-in link to all active partners at once".
- What failed: `expect(open).toBeFocused()` after "Sent 2 sign-in links." (5 s wait; received "inactive").
- Why it is a flake: the file is feat's own (Task 98-3), no lane-2 commit touches partners, and the rerun passed.
- partners.spec is also on 92-12's flake list (92-2/92-3 report).
- The web server logged `Error: aborted` / ECONNRESET lines (aborted client requests), as in earlier runs. No test failed on them.

## Release notes for Release 4 (staging)

1. **Push the six migrations after 20261015192707, in order:** 20261015204456_sensitive_guards, 20261015224907_sensitive_guards_fixes,
   20261016015223_connections_hook_key_hidden, 20261016023446_webhook_failure_alerts, 20261016033709_webhook_alert_kinds,
   20261016043443_connection_secret_drop_calendly_only. The stamps are unchanged from lane 2. No pack changed, so no `seed:packs` is
   needed for this merge.
2. **Stripe: a new environment value and two new webhook URLs.**
   - Before the deploy, make a hex value (go-live 11 (a)) and set it as **`STRIPE_WEBHOOK_PATH_KEY`** in Vercel (staging, later
     production). It must be 32 to 128 of `[A-Za-z0-9_-]`. Unset means 503 for every Stripe event; a wrong key means 404.
   - In the same sitting, in test mode (and later live mode), go to Developers → Webhooks → **Edit destination** on both destinations:
     - "Your account": `https://<app>/api/hooks/stripe/platform/<STRIPE_WEBHOOK_PATH_KEY>`
     - "Connected accounts": `https://<app>/api/hooks/stripe/connect/<STRIPE_WEBHOOK_PATH_KEY>`

     The signing secrets stay the same. Resend any delivery that got 404 after the deploy.
3. **The "one delivery shows 200" check.** On each Stripe destination, open a recent delivery, press **Resend**, and see it answered
   **200** at the new address. What the other answers mean:
   - 404: the address or the key differs;
   - 503: `STRIPE_WEBHOOK_PATH_KEY` is not set on that deployment;
   - 400: the signing secret changed.
4. **Authorize.net: every client presses Connect again.** Each client whose Authorize.net card says Connected (staging: the sandbox
   accounts) presses **Connect** again with its three current keys. The app then makes the webhook at
   `/api/hooks/authorizenet/<32-character key>` and removes the old numbered one.
   - Until then, notifications are answered 200 and not recorded. Compare that client's Authorize.net transactions from the deploy
     to the reconnect, and add any missing payment by hand.
   - Check: Account → Webhooks shows one Active "Trifecta payments" webhook ending in a 32-character key.
5. **Gate before real payments:** `select count(*) from public.connections where provider = 'authorize_net' and hook_key is null;`
   must be **0** on any deployment that takes real payments. If it is not, do not deploy there until the grace path from the 92-1
   review exists. On staging a number above 0 is allowed, and step 4 is the fix.
6. **New Health alert kinds** (Agency HQ → Health; owners see them):
   - `payment_unrecorded:<provider>.<md5>` opens at once for each Stripe or Authorize.net notification that could not be recorded.
     Its words are by kind: payment, subscription update, dispute notice, Stripe disconnect notice, or other notification. Trifecta's
     own Stripe account gets a "for Trifecta's own account" variant. The owners get one alert.
   - `webhook_repeat:<provider>.<code>` opens when any other provider's webhook fails the same way more than 3 times in a clock
     hour.
   - Both stay open until an owner or admin (with MFA) presses **Mark done**; `health_check` does not close them. Both count under
     Errors as `WebhookNotRecorded`.
   - New RPCs: `webhook_failure_record` (service role) and `health_problem_done` (authenticated, audited as `health.problem_done`).
7. **`object-src 'self' blob:` on /d/.** Every page now sends an enforced Content-Security-Policy and `X-Frame-Options: DENY`. The `/d/`
   document link's policy alone allows `object-src 'self' blob:` for the disclosure PDF; every other page keeps `object-src 'none'`.
   - The signer's framed PDF keeps `frame-ancestors 'self'` + `SAMEORIGIN`.
   - Production `connect-src` takes the Supabase origin from `NEXT_PUBLIC_SUPABASE_URL` at build time, so a URL change needs a rebuild.
   - A production build logs one refused `eval` per page (zod's probe; harmless).
8. **`/pay/` masking.**
   - Stored copies (message bodies, alerts, engine events and step details) mask `/pay/<ref>.<token>` links as `[payment link]`,
     including encoded and twice-encoded slashes.
   - `/pay/` takes at most 5 Pay clicks a minute per real link (429 after); made-up tokens are 404 and never counted.
9. **Other changes visible to people:**
   - Member file links (signed copy, template PDF, voicemail) opened from another site answer 403 "Open this from the app."
   - Signing uploads with scripts, actions or attached files are refused with new words.
   - The sensitive-number guards catch SSNs and cards written in any script's digits.
   - Members can no longer read `connections.hook_key`.
   - Calendly Connect and Disconnect share one lease with the daily check.
   - `shadcn` is now a devDependency, so builds must install dev dependencies (Vercel does).
10. Calendly, Twilio, Resend and Webhooks-in addresses are unchanged.

## Concerns

1. The e2e flake `partners.spec.ts:792` (focus after "Send the links") is new on feat's 98-3 partner list. It passed on its rerun.
   It belongs on 92-12's flake list.
2. A stale `.next/dev/types` from an earlier dev server breaks `typecheck` after the hook routes were renamed. Clear it on any
   checkout that ran `next dev` before this merge.
3. Carried and still open from the 92 reports:
   - the Authorize.net gap until each client reconnects;
   - the Stripe "Edit destination" step and the Calendly C80 click-through, both not verified against the real providers;
   - Health stays owners-only (admins can Mark done but cannot see Health);
   - the limits are kept in memory per server instance;
   - zod's eval console line in production.

## Final message

Status: DONE

Commits on feat/automation-engine (from aee13304): a6ad0c37, 574d0d21, 6984432a, 9fe91702, dee6e3f9, 11bb4dc6, b3715322, 4b50f2b3.
These are lane 2's b65c86e7 … a508cf63, in order, with identical patches. No re-stamp, no rebuild migration and no conflicts.

Tests:
- test:db 6117/126 PASS
- unit 5334/229
- integration 681/71
- typecheck clean (after clearing stale `.next/dev/types`)
- lint 0 errors (2 warnings in untracked mocks)
- build OK; gen:types no diff
- full e2e 387/388, with the 1 load flake (partners.spec:792) passing 5/5 on rerun
- demo:reset done

Not pushed.
