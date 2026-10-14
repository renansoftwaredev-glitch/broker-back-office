### Task 33: The AI step, the monthly cap, the review reply, and the E5 gate (LANE 1, feat/automation-engine)

**Plan text:** docs/superpowers/plans/2026-10-09-automation-engine.md "### Task 33" (l.3079–3103). Follow it, with the changes below.

**Renan first:** nothing for this build. All tests use an injected fake Anthropic client; no real call, no key needed. ANTHROPIC_API_KEY goes into Vercel at release time, typed by Renan (never read .env.local).

**Ruling EN213 (models and prices):** do the plan's "Verify first" against the live docs (models overview, pricing, structured outputs) and use the NEWEST current ids at that time: classify on the newest Haiku, draft and summarize on the newest Sonnet, the "opus" option on the newest Opus (at the time of writing the docs list the Claude 5 family: claude-haiku-5-5, claude-sonnet-5-5, claude-opus-5-5 — confirm). Prices in `prices.ts` are only the verified figures, with the source URL and the date in a comment; if a figure cannot be verified, label it an estimate. Record what you verified in the report.

**Carries into this task:**
1. Ledger l.59: AI_NEEDS_APPROVAL covers customer-facing actions that are not email/SMS (gbp.reply): an AI draft never reaches a customer without an approval node.
2. Task 31b: any step that reads a review returns REVIEW_GONE on a purged review run; the run log labels the column "Review" (not "Contact") for review workflows and hides the contact search.
3. EN199 M3: the copy/content check runs on approved drafts posted as Google review replies.
4. Task 32: ai_draft output fits the approval edit rules (≤ 1,600 characters, no tab/CR, no control characters); per-field errors for drafts.
5. Funding offer policy and status-only clients: AI_PACK_EXCLUDED before any call (plan); the AI never writes amounts (AI_AMOUNT).

**Design (ux-priority):** the AI steps are edited in Task 95's side panel with plain words ("Write a reply with AI", "Sort with AI", "Summarize with AI"), show "Needs the AI add-on" and this month's use against the cap; mock the AI step panel and the AI spending cap field first (impeccable, Operate mode), screenshots 1440 + 390 into LEDGER\design\built\33\.

**Rules:** newest bodies for any engine function you re-create (grep; Tasks 31b, 32, 38, 72, 93, 97 re-created several); do NOT re-create send_gate, call_record or health_check; grants restated; no overloads; migrations via `npx supabase migration new`; prompts and outputs never logged; `npm install --save-exact @anthropic-ai/sdk` (check the package is the official one and pin the newest version that is at least two weeks old). E5 gate = the full gate.
