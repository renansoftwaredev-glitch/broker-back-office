# Task R4c-2 brief: Auto-pilot with handover (lane 1) — Rulings EN336, EN339, plus the GHL auto-suggest note

Spec: `docs/superpowers/specs/2026-10-16-conversations-design.md`, "R4c — AI replies" and "Rules". Base: origin feat 891d641d. Builds on
R4c-1 (Suggest reply: `src/lib/conversations/suggest.ts`, `runAiStep` kind `reply`, `messages.ai_assist`, the proof, the throttle).
Load `karpathy-guidelines`, `test-driven-development`, `security-review`, `supabase-postgres-best-practices`, `react-best-practices`,
`accessibility`, `cost-aware-llm-pipeline`, `verification-before-completion`, `impeccable` (mocks). Read HANDOFF.md "Hard rules",
`pc-context.md`, AGENTS.md, the R4c-1 brief, report and reviews (`task-r4c-1-*.md`).

## 1. Business hours (EN339)

- A client's weekly business hours (per weekday: closed, or one or more open–close ranges) in the client's time zone. First check what
  exists (Settings has Locations and Closed days; the composer's quiet hours use a texting window): reuse and extend, do not duplicate.
  Closed days count as closed.
- Settings page section "Business hours" (owners/admins edit). Suggest reply passes them as one more `REPLY_INPUT_KEYS` value
  ("open now" / "opens Monday 9:00 AM") so a reply never promises a time outside them.

## 2. The suggestion nonce and the unlock count (EN339)

- Each suggestion gets a single-use nonce in its proof; `messages` stores it with a unique index, so one suggestion marks at most one
  sent message. Send later carries `ai_assist` and the nonce (`scheduled_messages`), copied when it goes.
- The unlock count: messages with `ai_assist in ('suggested','edited')`, status sent / delivered / demo, one per nonce; rows from before
  the nonce count at most once per (member, contact, channel, day). Shown on the Auto-pilot setting: "14 of 20 suggested replies sent".
- Also fold in the R4c-1 re-review follow-ups if any remain open (check `task-r4c-1-re-review-1.md` f1–f3: done in e666edac).

## 3. Auto-pilot

- **Per-client switch "Auto-pilot for texts"**, off by default, owners/admins only, available only once the unlock count reaches 20 [A]
  (EN339; before that the switch is shown disabled with the count). Never for status-only (funding, credit repair) or hipaa clients, a
  plan without AI, or a demo agency (R4c-1 m2 rule).
- **What it does:** an inbound text in a conversation, during business hours, gets an AI reply sent as the business, through the normal
  send path and every gate (send_gate: consent, quiet hours, DND, opt-out; segments; idempotency). Outside business hours it does
  nothing (no "we're closed" auto-text unless a workflow does that).
- **How it runs:** the inbound webhook never calls the AI inline. It queues the conversation; the engine tick (or a small dedicated
  sweep) takes it, waits a short settle time [A] (e.g. 60 s, so a burst of texts gets one reply), builds the R4c-1 masked input, calls
  `runAiStep` with a new structured output `{ action: "reply" | "handover", text, reason }`, and sends or hands over. One claim per
  conversation (no two replies for one burst). Usage counts against the plan's AI replies exactly like Suggest reply; cap reached →
  handover with reason "AI replies used up".
- **Handover** (stop auto-replying in that conversation until a person replies or turns it back on), with a task for the conversation's
  owner (or the client's owners when unassigned) and a tag (e.g. "needs a person"):
  - the contact asks for a person (the model's `handover`, plus a plain keyword check: person, human, agent, manager, call me…);
  - the model is unsure or the answer fails the output checks (links, amounts, `[removed]`, length) → handover, never a bad send;
  - a staff member replies in the conversation (auto-pilot pauses for that conversation for 24 h [A]);
  - limits: at most 3 [A] auto replies per conversation per day and 1 per inbound burst; past the limit → handover.
  - money, prices, appointments' dates the thread does not hold, funding or credit words → handover (never answered by the AI).
- **Marked and sourced (G1):** every AI-sent message has `ai_assist = 'auto'` and stores what it used (the input keys and the message ids
  of the thread window, not the prompt text). Staff see "Sent by Auto-pilot" and a "What it used" disclosure in the thread. Nothing
  AI-related is shown to the customer.
- **Turn off:** the switch, and a per-conversation "Pause Auto-pilot here" in the thread header menu.

## 4. Auto-suggest (GHL screenshot, 2026-10-19)

- A per-client switch "Suggest a reply when a text comes in", off by default: when on, an inbound text queues one suggestion (same
  queue, same settle time) that shows above the composer as "Suggested reply" with Edit and Send, like a pressed Suggest reply. One AI
  call per inbound burst, counted. Same guards as Suggest reply. Shown only while the suggestion is newer than the last message.
- If this pushes the task past about 3 days, build it last and say so; do not drop sections 1–3 for it.

## Data

Migrations only through `npx supabase migration new <name> </dev/null`. New tables/columns with checks and RLS (members read their
client's; writes by definer functions or the service role); re-create any function from its NEWEST body with grants restated; no
overloads; never touch send_gate / call_record / health_check. The queue is private, with a lease, like the other engine queues.

## Mocks first

1440 and 390 under `LEDGER\design\mock-src\`: Business hours settings; the Auto-pilot settings card (locked with the count / available /
on); a thread with "Sent by Auto-pilot" and "What it used"; a handover (task + tag + paused note); the auto-suggest card above the
composer. Then build; screenshots under `LEDGER\design\built\r4c-2\`. axe clean; no sideways scroll at 390.

## Rules

Never read `.env.local` or `.demo/login.md`. Never `git add -A`; never stage `.superpowers/`, `docs/design/slogan-options.png`,
`docs/screenshots/`, `scripts/walkthrough/`. Never `--linked`/`--db-url` or `supabase config push`. No pushes. Take
`C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock` with an exclusive create (EN337) for every full suite and Playwright run;
check it before focused runs. Never unit and e2e together; `npm run demo:reset` after e2e; EN321; never raise a timeout. Leave rulings
unnumbered. No AI or tool names in customer-facing text (staff-only "Auto-pilot", "Suggested by AI" allowed). Funding offers never by
text.

## Tests

- Unit: business-hours math (zones, DST, closed days, ranges), the handover rules (keywords, limits, output-check failures), the
  output schema, the unlock count rule.
- pgTAP: new tables/columns, RLS, the nonce unique index, the queue claim/lease, the switch's owner/admin function, the unlock count.
- Integration (Claude + Twilio mocks): an inbound text in hours → one reply sent through send_gate; a burst → one reply; outside hours →
  none; STOP/DND/opt-out → none; "can I talk to a person" → handover task + tag, no reply; a staff reply pauses it; the daily limit;
  status-only / hipaa / demo / no-AI → never; cap reached → handover; a model answer with an amount or link → handover, nothing sent;
  auto-suggest queues one suggestion and sends nothing.
- e2e: turn it on after the count (seeded), an inbound text (mock) gets "Sent by Auto-pilot" with "What it used"; handover shows the task
  and pause; auto-suggest card Edit and Send.
- New tests seen failing first.

## Gate and report

Full gate under the lock (db reset + seeds, test:db, unit, int, typecheck, lint, build, gen:types, full e2e, demo:reset). Report
`LEDGER\task-r4c-2-report.md`: status, commits, per section, deviations, concerns, exact gate counts, ruling proposals, cost notes
([A] per-inbound AI cost), go-live checks.
