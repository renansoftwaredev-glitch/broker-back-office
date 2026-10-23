# Hotfix R6-1: next 16.4.0 -> 16.4.2

Status: DONE (committed locally, not pushed)

- Worktree: C:\Users\Renan\Desktop\AI CRM Platform Worktrees\release-1
- Branch: release/r6-1 (from origin/main 816ce5a4 "deploy release 6")
- Head: b95229376af2754848ef91b5290d687b01b67991 (b9522937)
- Commit: fix(deps): next 16.4.2 (GHSA-2464-fhr4-w9xw image optimizer RCE, GHSA-p3m5-59mp-jv5r server actions DoS)
- Files changed: package.json, package-lock.json (2 files, 51 insertions, 51 deletions). Nothing else staged; .design-scratch/ and .superpowers/ untouched.

## Change
- package.json: "next" 16.4.0 -> "16.4.2", "eslint-config-next" 16.4.0 -> "16.4.2" (exact pins).
- Installed with plain `npm install`.

## Lockfile diff summary
Only these entries changed (versions, resolved, integrity):
- root dependency pins: next, eslint-config-next
- next 16.4.2 and its dependencies: @next/env
- the 8 optional @next/swc-* platform packages (darwin arm64/x64, linux arm64 gnu/musl, linux x64 gnu/musl, win32 arm64/x64)
- eslint-config-next 16.4.2 and its dependency @next/eslint-plugin-next
- next's optional range for sharp: ^0.35.4 -> ^0.35.5 (range text only; the resolved sharp version entry did not change)
No other package changed.

## npm audit --omit=dev
- Before (next 16.4.0): 1 critical (next 16.0.0 - 16.4.0: GHSA-2464-fhr4-w9xw, GHSA-p3m5-59mp-jv5r).
- After (next 16.4.2): found 0 vulnerabilities (0 critical, 0 high).
- Full `npm audit` including dev: before 10 (9 high, 1 critical); after 9 high. The 9 high are dev-only (eslint-config-next / @next/eslint-plugin-next chain) and were already present before the change; not in scope.

## Gate (release stack AI_CRM_Platform_Release, 573xx, app 3300)
- supabase start, db reset, seed:packs (13 packs), demo:seed: ok
- typecheck: exit 0
- lint: exit 0
- npm run build (Next.js 16.4.2, Turbopack): exit 0
- unit suite: 253 files, 5713 tests, all passed
- smoke e2e (npx playwright test navigation conversations signing invoices calls-browser csp design): 109 passed, 0 failed, 0 skipped, 14.5 min
  - calls-browser 4, conversations 16, csp 3, design 41, invoices 8, navigation 11, signing 3+3+4+5+5+6 (fields, handoff, signer, signers, write, signing)
  - "calls-dialer" is not a spec name; calls-browser.spec.ts is the browser dialer spec and was used.
- e2e.lock: held as "release-1 hotfix next 16.4.2" for the e2e run, removed afterwards (verified gone).
- demo:reset: ok. Release stack stopped (supabase stop, with backup).
