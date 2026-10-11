# Handoff: Trifecta CRM build (written 2026-10-10 for a new Claude session/account)

Read this first, then the ledger. Renan, the owner, is moving the build to a new Claude account. The code, the git history, the ledger and the memory files all live on this PC and on GitHub, so nothing is lost. Only the old conversation stays behind.

## Where everything is
- **Project folder:** `C:\Users\Renan\Desktop\AI CRM Platform` (Next.js 16 + Supabase).
  - Read `AGENTS.md`: this Next.js has breaking changes, so read `node_modules/next/dist/docs/` before writing page code.
- **GitHub:** `renansoftwaredev-glitch/trifecta-crm`.
  - `main`: pushed at 225ea11. Vercel production (staging) = https://trifecta-crm.vercel.app.
  - `feat/funding-credit`: the funding pack, in progress. Pushed at 19bc5cf (Task 29).
  - `docs/ghl-research`: sanitized notes on how GHL works.
  - `docs/automation-plan-gaps`: automation engine plan amended with the GHL gaps (82 tasks).
  - `docs/pipelines-upgrade-spec`: our own pipelines design and a 16-task plan.
  - `docs/audit-tool-plan`: audit tool design and a 16-task plan (from a cloud session).
- **Staging Supabase:** project ref `uclvrurgjogbrqejpbxr` (us-west-2). It is linked ONLY from the worktree `C:\Users\Renan\Desktop\AI CRM Platform Staging`, using CLI `--workdir "../AI CRM Platform Staging"`. Never link the main checkout.
- **Backups:** git hooks bundle every branch plus `.superpowers` into `C:\Users\Renan\Desktop\AI CRM Platform Backups` after each commit or merge.
- **Memory:** `C:\Users\Renan\.claude\projects\C--Users-Renan-Desktop-AI-CRM-Platform\memory\MEMORY.md` lists every remembered fact. It loads automatically when the new session opens this same folder.

## How the build runs
- Skill: `subagent-driven-development` (SDD).
- Plan: `docs/superpowers/plans/2026-10-09-funding-credit-pack.md`.
- **Ledger, the source of truth:** `.superpowers/sdd/2026-10-09-funding-credit-pack/progress.md`. It holds every task's status and commits, and rulings FR1–FR55 with their reasons.
- **Shared rules:** `dispatch-common.md` (for implementers) and `review-common.md` (for reviewers), in the same folder.
- **Per task:**
  - files: `task-N-brief.md`, `task-N-carries.md` (binding additions from earlier tasks), `task-N-report.md`, `task-N-review.md`;
  - loop: implementer → reviewer → fix rounds → scoped re-review → a "complete" line in the ledger.

## Status on 2026-10-10
- **Done:** Tasks 1–28, each reviewed and green. Phase gates F1, F2 and F3 data passed (Task 28: pgTAP 2131, unit 2799, int 58).
- **Task 29 is built and committed (19bc5cf), with the F3 gate green:** unit 2809, int 58, pgTAP 2131, e2e 174. The working tree is clean.
- **NEXT STEP:** Task 29's review has not run yet.
  1. Dispatch the task reviewer on the most capable model. Give it `task-29-brief.md`, `task-29-carries.md`, `task-29-report.md` and the package `review-52195d8..19bc5cf.diff`.
  2. Follow the SDD fix loop.
  3. Write the "Task 29: complete" line in the ledger.
  4. Push `feat/funding-credit`: Renan has said to push this branch as steps finish.
- **On hold (Renan: "lets hold on the credit repair for now"):** Tasks 30–34. The prep is in `task-30-carries.md` (rulings FR54 and CR029).
- **Next:**
  1. Task 35, with a **funding-only** demo (no credit-repair client). Renan already added `VAULT_KEK_V1` to `.env.local`.
  2. A final whole-branch review on the most capable model.
  3. Ask Renan before merging `feat/funding-credit` into main.
- **After funding:**
  1. The pipelines upgrade (branch `docs/pipelines-upgrade-spec`; rulings in the ledger).
  2. The automation engine (branch `docs/automation-plan-gaps`).
  3. The rest of `docs/product/ROADMAP.md`. The audit tool (2c) has a plan on `docs/audit-tool-plan`.

## Hard rules (Renan's, and safety)
- Never read `.env.local` or `.demo/login.md`. Keys go only into Vercel or the terminal, typed by Renan, never into chat.
- Never run `--linked` or `--db-url` tests against hosted. Never `supabase config push`.
- Ask Renan before:
  - any GitHub push (a push to main redeploys staging);
  - any staging `db push`;
  - merges;
  - anything irreversible or account-related.
- Never `git add -A`. Never stage `docs/design/slogan-options.png` or `docs/screenshots/`.
- Migrations: only through `npx supabase migration new`. Never edit a committed migration.
- No AI or tool names in client-facing funding or credit text. Never copy GHL branding or wording.
- Facts-based: every number is sourced or labelled as an estimate.
- Send no cross-session reports for this project (no AION coordinator).
- Renan's style:
  - plain words, short answers;
  - step-by-step for anything he has to click;
  - he wants it built continuously ("keep going until its all done") and decided ("do whatever you think is best").

## Waiting on Renan
1. **Audit tool:** "yes" to the 5 recommendations: staff can run audits; keep the AI-answer check (~$0.21/audit); name the sources; a cap of 200 a month; med-spa pack for audits only.
2. **Lawyer questions** (later): automation plan Q14 (staff alert texts), and the audit tool's 6 questions (Appendix A).
3. **Plan "For Renan" list** (funding plan, end):
   - ConsumerDirect API (on hold with credit repair);
   - Authorize.net sandbox;
   - lender program applications;
   - Dave's invite, after custom SMTP;
   - `VAULT_KEK_V1` in Vercel before go-live.
4. **Audit tool keys:** already done. `AUDIT_GOOGLE_API_KEY` and `ANTHROPIC_API_KEY` are in Vercel Production, the Google budget is $25 a month, and the Anthropic credit is $36.98.
