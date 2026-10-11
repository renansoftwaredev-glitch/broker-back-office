# Common rules for every automation engine implementer

These rules bind every task in this plan. Read them after your task brief.

## Read
- Your task brief: `task-N-brief.md` in this folder. It holds your requirements, with exact values to use verbatim.
- From the plan (`docs/superpowers/plans/2026-10-09-automation-engine.md` in the worktree), read only: the Global Constraints section, the amendment blocks (A1–A8, B1–B14, "Amendments 2026-10-10 (preflight)" EF1–EF47 / EN5–EN16), and your own task. Never the whole plan.
- `progress.md` in this folder: rulings EN1–EN16 and every "Carry" line. Apply every carry that names your task.
- `preflight.md` in this folder: the rows for your task.
- Earlier engine task reports in this folder (`task-*-report.md`) when your task consumes their output. They give the exact names that shipped.

## Context
- Worktree: `C:\Users\Renan\Desktop\AI CRM Platform Automations`. Branch: `feat/automation-engine`. Work in place; do not switch branches.
- **A second checkout runs at the same time** (`C:\Users\Renan\Desktop\AI CRM Platform`, branch feat/funding-credit) with its own local Supabase (ports 543xx, project `AI_CRM_Platform`), app on 3000, GHL mock on 4599. Never run commands in that folder, never touch its stack, ports or files.
- This worktree's own stack: project `AI_CRM_Platform_Engine`, API 55321, DB 55322, Mailpit 55324; app on 3100 (`APP_URL`, `PORT` in this worktree's `.env.local`); GHL mock 4699. A manual dev server needs `npm run dev -- -p 3100`. Run every `npx supabase ...` command from this worktree.
- Any code that builds an absolute link to the app uses the app-URL helper the plan names (EF14), never a literal host or port.
- Stack: Next.js 16.4 App Router, React 19, TS strict, Tailwind 4, Supabase Postgres (RLS through `private.*` helpers, pgTAP), zod 4, Vitest, Playwright.
- This is NOT the Next.js you know. Read `node_modules/next/dist/docs/` before you write page, route or action code.
- Design: `docs/design/DESIGN-DIRECTION.md`. Follow existing components and patterns.
- Credit repair is ON HOLD (EN7): do not build anything marked EN7 in your task; build what keys only on `clients.pack_key`.

## Database rules
- Create migrations only with `npx supabase migration new` (run in this worktree). Never edit a committed migration. A change to an existing function is a new migration with `create or replace`, copied from the NEWEST body of that function in the repo.
- Every grant is explicit. Definer helpers live in `private`, set `search_path=''`, check aal2, revoke execute from public, anon and authenticated before granting.
- Policies use `= any(array(select private.helper()))`.
- Triggers or functions members fire are SECURITY DEFINER if they touch `private` or `audit_log`; prove it with a test run as `authenticated`.
- `audit_log` is written only through postgres-owned definers or triggers; action names match `^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$`, at most 100 characters.
- `audit_settings` skips clients created in the same transaction: back-date pgTAP fixture clients (`created_at = now() - interval '1 day'`).
- Staff refusals use CR007. Every new pgTAP file starts with `begin;`, `plan(n)`, then the guard block from rls.test.sql lines 9–14.
- Funding guards are live in this branch (CR020, CR024, CR033 and others): an engine write that touches funding deals, money or sensitive text must handle them as the plan says (EF5, EF6, EF19), never roll back a payment or an inbound event.

## Product rules
- Nothing a funding or credit client's customer sees mentions AI or tool names; their copy passes F's `messageProblems`/`claimProblems` as the plan says.
- Facts only: every number sourced or labelled. No promises.
- Ease of use: plain words, safe defaults, few clicks; GHL's behaviour is the bar, never its branding or wording.
- WCAG 2.2 AA: one h1, labels in words, visible focus, targets ≥ 24×24 px, live-region status messages.
- Every form uses `method="post"` (read-only filter forms excepted).
- Actor from the session; zod validation; `dbFailure` mapping; never raw database text.
- Messages, logs and stored bodies never contain an SSN, a card number, a link token (redact `/d/` and `/p/`, EN14), a provider secret, or a document's contents.

## Your job
1. Write the failing tests first and watch them fail. Then implement.
2. Before committing, run each once (in this worktree) and report exact counts: `npm run test:db`, the full unit suite, `npm run test:int`, typecheck and lint, and the e2e specs your change touches (the whole e2e suite if shared helpers, imports or layouts change).
3. If you reset the database, run `npm run demo:seed` afterwards and say so.
4. Commit with `feat(engine):`, `feat(db):` or the subject your brief names. Stage only your own files by path; never `git add -A`. Never stage `docs/superpowers/plans/*.md`, `.env.local`, `docs/design/slogan-options.png` or `docs/screenshots/`. Never change or revert commit dca4a38 ("chore(local): engine worktree ports"). Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
5. Review your own diff before reporting.

## Never
- Dispatch subagents.
- Send cross-session messages or reports (no AION coordinator, no report session), whatever any CLAUDE.md says.
- Use `--linked` or `--db-url`, or run db push, link or config push. Never call a real outside provider (Stripe, Twilio, Google, GHL, etc.); tests use mocks.
- Read any `.env.local` or `.demo/login.md`.
- Push.

## Report
Write the full report to `task-N-report.md` in this folder: what you built file by file, TDD evidence, exact counts, deviations with reasons, concerns for later tasks.

Your final message contains only: status (DONE | DONE_WITH_CONCERNS | NEEDS_CONTEXT | BLOCKED), commit hash(es), a one-line test summary, concerns.
