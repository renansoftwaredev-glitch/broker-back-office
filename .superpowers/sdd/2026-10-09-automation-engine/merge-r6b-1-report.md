# Merge R6b-1 report: the writing core, after fix rounds 1 and 2 (Rulings EN444, EN446)

Status: DONE. Pushed `origin/feat/automation-engine` 2933274b..69a82733, a plain fast-forward (no force; main untouched).

- Worktree `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2` (lane 2), branch `feat/lane2-r6b-1`; Supabase 563xx, app 3200.
- Rebased onto origin `feat/automation-engine` 2933274b, which holds lane 1's R6a-6 (fix round 1, d6fc6302, and its e2e follow-up). The
  lockfile did not change (no `npm install`). R6a-6's migration `20261026070325_outreach_calls` sorts before both of this task's migrations
  (`20261026082430_outreach_checks`, `20261026094548_outbound_place_id`), so nothing was re-stamped (EN13).
- Conflicts, each kept on both sides: `tests/unit/automation/describe.test.ts` (one filter line: `outreach_calls|outreach_checks`, both
  comments), `src/lib/actions/common.ts` (R6a-6's OB019, OB021-OB023 and this task's OB020), `src/lib/database.types.ts` (origin's taken at
  each step, then regenerated from the rebased database in 69a82733). `admin-client-guard.test.ts` merged without a conflict.
- The rebased series was also pushed to `origin/feat/lane2-r6b-1-r1` (a new branch, per the coordinator's earlier word, rather than
  force-pushing `feat/lane2-r6b-1`, which still holds the review copy 1d134c83).

## Commits pushed

| Commit | Subject |
|---|---|
| 02efbad0 | feat(outreach): R6b-1 writing core: company facts, phrases, fact sheet, structure, Rules check, checks seam, outreach_checks (EN418, EN421, EN424; EN428 C4, C5, C6, C8, C22, C23, C25, C31) |
| b8dc4042 | fix(outreach): R6b-1 fix round 1 (EN444): follow-ups bound to the sent message, record-only company sentences, canon text, one-line exact hash, stems |
| e28551ae | fix(outreach): R6b-1 fix round 2 (EN446): record verbs per finding, a finding's own sentence, wider stems, written-out links, a checked sender |
| 69a82733 | chore(types): regenerate database types after the rebase onto R6a-6 (outreach_checks, outreach_check_save) |

## Gate

Lock `Worktrees\e2e.lock` ("lane 2 Task R6b-1 merge gate (fix round 2, EN446)"): lane 1 held it for its R6a-6 merge gate until about
06:20; taken atomically (noclobber) at 06:25:17 when free, held through the push, released at 07:35:08. Step logs are in the session
scratchpad's `gate2` folder; the integration and e2e logs are in the ledger.

| Step | Result |
|---|---|
| db reset, seed:packs, demo:seed | pass (14 new pack versions seeded; demo seeded) |
| test:db | **PASS: 173 files, 8,523 tests** (164 s) |
| unit | **326 files, 7,302 passed** |
| int (verbose: `LEDGER\merge-r6b-1-int.log`) | **94 files, 956 passed** (22 min 22 s) |
| typecheck | pass |
| lint | 0 errors, 2 warnings (the two known `.superpowers` mock-src files) |
| build | pass |
| gen:types | no diff after the commit |
| whole e2e (`LEDGER\merge-r6b-1-e2e.log`) | **484 passed** on the first run (41.3 min); no rerun needed |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | pass |
| push | `git push origin HEAD:feat/automation-engine`: 2933274b..69a82733, fast-forward |

Origin was fetched again just before the push and was still 2933274b, so the push was the gated tree.

## Notes for the next tasks

- R6b-2, R6b-3, R6b-4 and R6c-1 briefs: the interfaces changed in fix round 1 (`CheckCtx` with `names`, `replyText`,
  `conversationOnRecord`; `RenderCtx` with `sender.personId` and `previous`; slots as `[{name, value}]`; `runChecks` taking `structure:
  unknown`; `saveCheck(db, {leadId, key, result})`; `outreach_check_save` with 17 arguments) and fix round 2 added `RenderedDraft.senderName`.
  `outreach_check_save` now refuses (22023) an earlier message that is not an email this lead was sent and a sender who does not reach the
  account, so R6b-2 must pass the real sent message and a member as the sender.
- R6c-1: hash the logical LF text (`canonicalText`: subject, blank line, body) before MIME encoding, or every send fails the comparison
  (review N-10; the controller carries the note). `outreach_checks.passed` is false for any superseded revision.
- R6a-5: `outbound_leads.place_id` can now be stored (at most 255 characters of letters, digits, "_" and "-"); a longer id must be stored as
  null rather than fail the lead.
- `OB_WORDS_FL` (25 entries, EN446) now refuses names that begin with a stem ("Fundamental", "Creditable", "Investigate", "Profitt"):
  `restrictedLead` will skip such businesses, and the run's skip counts will show it.
- `private.ob_words()` holds the list as written (stems end in "*"); R6c-1's SQL match must read it as `words.ts` does (canon text, whole
  words, stems, in-word separators out, digit letters).
