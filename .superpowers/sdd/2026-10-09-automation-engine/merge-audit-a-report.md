# Merge Audit A report: feat/lane2-audit-a2 = origin/feat (R5a-1) + Audit Batch A (EN252)

**Status:** DONE. Gate green; pushed `origin/feat/lane2-audit-a2` at **365a2214**. Base origin `feat/automation-engine` 8ab3b469 (R5a-1 fix round head), unchanged at push time, so feat fast-forwards to 365a2214.

## Commit map (15 picked, none skipped: no commit was ledger-only)

| Audit A | Here | Subject |
|---|---|---|
| 953aa5e4 | 303bdc8c | docs: audit tool spec and plan |
| fd914370 | 5535bfcc | Task 1 (conflicts resolved, see below) |
| a35053ca | adc2bae1 | Task 4 reader |
| fac01166 | c2b0c298 | Task 6 speed |
| 90866ce4 | d1132fb1 | Task 5 fingerprints and site rules |
| 253ce7de | 36ad7921 | AUDIT_BOT_INFO_URL in go-live and .env.example |
| f6f3b1a6 | d4ca21f3 | fix I1 |
| 8fb6ae51 | c7027350 | fix I2 |
| 21cd8853 | 44ce2afd | fix I3 |
| 5e2208f3 | fedf3ced | fix I4 (EN374) |
| c37d9e82 | 52e3412e | fix M1, M2, M7 |
| 47f9ae9e | 86169048 | fix M3, M4 |
| 25ae694e | 87598fc7 | fix M5 |
| a98ed972 | 8741d008 | fix M6 |
| 94fbe43b | 365a2214 | fix N1-N5 |

## Conflicts (both in fd914370)

- `src/lib/actions/common.ts`: R5a-1's BK001-BK012 and Audit A's BA006 both kept.
- `tests/unit/packs/content.test.ts` (version pin): Audit A's structure (web_lead check first, med-spa early return at version 1) plus R5a-1's `+ (p.services ? 1 : 0)`, with ai-agency's base 16. Result: ai-agency 16 + 1 + 1 + 0 = 18.
- Auto-merged and checked: `src/lib/packs/schema.ts`, `tests/e2e/settings.spec.ts` (R5a-1's hvac 16 / funding 15 pins and Audit A's "Med spa" in the industry dropdown), `tests/unit/automation/describe.test.ts`.

## Pack bumps and stamps

- No re-bump was needed. The two branches touch disjoint packs: R5a-1 bumped hvac 16, plumbing 16, roofing 17, law-firm 15, funding 15, appointment 16, consult 15, visit 16; Audit A bumped ai-agency 17 to 18 (feat had 17, so 18 is already one past) and added med-spa v1. Audit A does not change hvac, plumbing, roofing or law-firm (EN367: their audit content is TypeScript, `src/lib/business-audit/industries.ts`); the brief's list was not borne out by `git diff 4e4a4b16 origin/feat/lane2-audit-a -- packs/`.
- Migration: no re-stamp. `20261022201018_healthcare_pack_guard.sql` already sorts after feat's newest (`20261022200537_calendars.sql`). It creates one new function (`private.refuse_healthcare_pack`) and one trigger on `public.clients`, and re-creates nothing, so there is nothing to rebuild from a newer body.
- database.types.ts, .env.example, docs/go-live.md, nav.ts: feat did not touch them since 4e4a4b16; gen:types gives no diff.

## Gate (EN292 lock 22:10:33 to 23:20:32, lane 2 stack)

| Step | Result |
|---|---|
| db reset, seed:packs (14 new), demo:seed | pass |
| test:db | PASS, 152 files, 7,358 tests |
| unit | 268 files, 6,028 passed |
| int (verbose) | 82 files, 862 passed (1,496 s) |
| typecheck | 0 errors |
| lint | 0 errors, 2 warnings (`.superpowers/.../mock-src/98-batch1.mjs`, `partners.mjs`; not this branch's files) |
| build | pass |
| gen:types | no diff |
| e2e (whole suite) | 431 passed, 0 failed, 0 flaky (37.9 min, 1 worker) |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | pass; lock removed |

No failures, so no CPU samples or single-file reruns were needed. The dev server logged ECONNRESET "aborted" lines (aborted streams when pages closed); no test failed with them.

## Concerns

1. Med-spa lists no `services`. Under R5a-1's merge rule, an overlay that lists none has none, so med-spa does not inherit appointment's "Appointment 60". It cannot be put on a client today (HELD_PACKS and BA006), so nothing books on it. Give it its own services when the healthcare cell opens it.
2. The healthcare trigger fires on every `clients` insert and on updates of `pack_key` or `pack_version`, including R5a-1's apply_pack path. test:db, int and e2e all pass with it. Any future fixture that puts a client on a hipaa pack needs the bypass that Audit A's four fixtures use.
3. Concerns carried from Audit A's report still stand: the shared net.ts change, the 13-of-planned fingerprints, and the membership pack's `.ai` source link outside EN374.
