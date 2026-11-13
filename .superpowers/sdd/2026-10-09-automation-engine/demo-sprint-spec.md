# Demo sprint: the demo line and the full office (EN808) — spec, 2026-11-13

Part 1 by Sat 14 Nov: a one-form demo setup and a typed "Try it" chat through the real receptionist brain, with real records in the CRM.
Part 2 by Mon 16 Nov: the full office, 9 parts, one click each, from the same prospect row. Voice comes later on the same setup.

Inputs read: EN808 (progress.md:3222), BUILD-BRIEF-november-sprint.md (P1, P1b, client-facing rules), rx-receptionist-spec.md rev 2.2
(§3, §7, §8, §9.3–9.4, §11.2, §14, §15, §16.2, §18), lane 1 code at 2a92ad5d, the AI-staff artifact (saved as scratchpad
`ai-staff-demo.html`), docs/demo.md, the Next.js 16 bundled docs (layouts-and-pages, route-handlers, server-actions), memories
working-systems, deliver-what-we-promise, three-goals, ux-priority.

## 1. What exists and what is missing

| Need | Today | Gap |
|---|---|---|
| Brain | `brain.ts step()` pure; gas end-call phrases (`END_CALL_PHRASES`), 911 danger line, "are you a person / a robot" (`identityQuestion`), price question (`moneyQuestion`), booking read-back, `take_message`, `transfer(on_call)` as a model tool | No code-first urgent offer ("no heat"); price line says no price (EN514 Q2); `LINES.ai` offers no person |
| Model call | `streamReceptionist` (Haiku 5.5, tools, cached system, no thinking, effort low), `receptionistSystem`, `toolDefs` | No driver calls it (RXa-3b and RXc-3 not built) |
| Tools | LIVE: `find_times`, `book`, `set_field`, `start_workflow`, `note_gap`, `text_link`; DRY_RUN for test kinds | No live `take_message` (RXa-4): a message ends the call with the trouble line |
| Data | `receptionist_sessions` (kind `live` needs a call), `receptionist_settings` (no writer yet), knowledge, gaps, `receptionist_book` | No way to start a session without Twilio; no session end; no stored brain state between typed turns |
| After the call | `call_transcripts` (one row per call, origin `receptionist`), `summarizeCall` writes "Wanted / Agreed / Next step" (`runAiStep` kind `call`), `call-notes.tsx` shows both | Nothing writes the receptionist's transcript |
| Knowledge | `loadKnowledge` reads hours, services, calendars, entries; RXc-1 `readPage` through the audit reader (robots, SSRF guard) | No form pre-fill from a website |
| Demo workspace | `is_demo` agency, `npm run demo:reset`, local only | A demo agency never calls the AI and records every send; reset wipes it. Not usable here |

## 2. Decisions

**D-a Where it lives.** In the agency's own, real account (the one Renan signs in to as owner; local now, staging later), never the
`is_demo` workspace (AI is blocked there by design and a reset wipes the prospects). Each prospect gets its own client,
"{Business} (Demo)". Why: every record, name and calendar stays with its prospect, switching back rewrites nothing (no deletes of
services or calendars that visits point at), and Part 2 reads one row. The client is created with `create_client_with_pack` (pack by
trade, §3), marked Trifecta's own (`client_internal_set`, owners only, PL003) so it never bills or counts in recurring revenue, and given
the AI tier through `client_plan_set` so `ai_step_facts(client).addon` is true (if `client_plan_set` refuses an internal client, DS-2's
definer sets `client_plans.ai_tier = 'growth'` itself; a test proves `addon` either way). Its $20 monthly AI cap stays.

**D-b Routes** (under `src/app/(app)/agency/demo/`, inside the shell and the proxy's session check; `params` is a Promise, awaited):
- `/agency/demo` — the prospect list, live one first; New, Edit, Make live, Try it, Full office.
- `/agency/demo/new` — step 1: name, phone, website, trade, town. `/agency/demo/[prospectId]/edit` — the full form.
- `/agency/demo/[prospectId]/receptionist` — Try it (Part 1, live).
- `/agency/demo/[prospectId]` — the office overview (Part 2); `/agency/demo/[prospectId]/[part]` — the 8 sample parts.
- "Demo line" in the agency menu, owners only.

**D-c Who opens it.** Agency owners only (Renan). Why: it creates clients marked as Trifecta's own (owner-only today) and spends AI.
Every server action checks the signed-in user is an owner of the prospect's agency (read `demo_prospects` through the user's client,
RLS owner-only) before any service-role call. Server actions are public POST endpoints (Next 16 guide): authenticate, validate with
zod, and return only what the screen shows. Staff and admins get 404, as for other owner pages.

**D-d The prospect row.** `public.demo_prospects`: id, agency_id, client_id (unique), business_name, business_phone (E.164), website,
trade (`hvac`, `plumbing`, `roofing`, `electrical`, `garage_door`, `other`), area (text), fee_cents and fee_label (`diagnostic` or
`trip`), urgent_words text[] (≤ 20 phrases, prefilled per trade), on_call_phone (E.164), timezone (default America/New_York), live,
created_by, timestamps. One live per agency (partial unique index). RLS: agency owners read; only definers write. Hours and services are
not copied into the row: they live in the client's own `client_business_hours` and `services`, which the brain already reads.

**D-e What saving writes** (DS-4's action, each through the app's own function, as the demo seed does):
1. Step 1 "Start": `create_client_with_pack`, `client_internal_set`, AI tier, `demo_prospect_save` (row, not live). Then the website is
   read (§4.5): up to 3 own-site pages saved as knowledge pages (`receptionist_knowledge_save`; a refused page is skipped with its reason),
   and the form opens pre-filled ("From the website: check these").
2. Step 2 "Save": `business_hours_set`; `service_save` per top service (≤ 8, 60 minutes, no price: the fee is code's, §2 D-h); one
   service-menu calendar "Service visits" hosted by the owner, open in the business hours, at the customer's address (`calendar_save`);
   a knowledge note "Service area: {area}"; `demo_prospect_save` again, which also upserts `receptionist_settings` (status `draft`,
   template_key = trade pack key or `generic`, allowed_calendars = [that calendar], allowed_fields = contact first and last name,
   on_call = [the owner's user id], message_to = the owner) and makes the row live (all others in the agency not live).
3. Edit: the same calls update in place (no duplicates: services matched by name, the one calendar by id). Save again repairs a half-made
   prospect. `shortcut: several calls, not one transaction; Save is idempotent, so a retry finishes it.`
4. Switch back: "Make live" on any row (`demo_prospect_live`). Nothing else changes, since each prospect keeps its own client.

**D-f How the typed chat runs the real brain with real tools.** A typed chat is a `live` session in the demo client, with a call row
of provider `demo`, so the LIVE executors book, write fields and note gaps for real, and the existing definers
(`private.receptionist_live`, `receptionist_writer`, `receptionist_gap_add`, all `kind = 'live'`) need no change.
- Begin (`demo_chat_begin`, service role): the contact, made as `receptionist_book` makes one (`import_contacts`, source "Typed demo",
  lead), with the typed first name or "Demo caller" and the first fictional number 555-0100…0199 (area 610) free in this client
  (refused with DM004 after 100); the call by `call_record` with `answered: true` first (so no `call.missed`, no missed-call consent
  row), `handled_by = 'receptionist'`, `contact_new = true`; the session (`key_sha256` random, `key_used_at` and `notice_sent_at` now,
  `socket_gen` 1, `caller_verified` false). Returns session, gen, call and contact ids.
- Each caller line: one server action → the text runner (§4.1) with the session's stored brain state → saved
  (`receptionist_text_save`). Next 16 dispatches actions one at a time per browser, which is the brain's own one-turn-at-a-time rule.
- End (the End button, or the brain's `end`): `receptionist_session_end` (§4.3), then `summarizeCall`, then the panel.
- A tab closed mid-chat: opening Try it again resumes a session under 30 minutes old, else ends it from its saved turns first.

**D-g Shown, not sent.** Nothing in the demo can reach a stranger, and nothing texts at all:
- The missed-call text-back is never sent. It is an on-screen card ("Shown, not sent") built by code from the pack's own text
  ("Sorry we missed your call at {Business}. How can we help? Reply STOP to opt out.", `packs/shared/workflows.json:638`) plus "Book
  online: {the demo client's booking page}" when one exists. It opens from a "Missed call" button on Try it; no session is needed.
- The on-call alert is never sent as a text or a call. It is an on-screen card plus an in-app notification to the owner
  (`notification_add`, members only), with the on-call number shown as its last 4 digits. Same for a gas call and a message taken.
- `text_link` is never offered: the demo context has `texting: false`, and `receptionist_text_begin` refuses an unverified caller anyway.
- Demo contacts hold only a 555-01xx number and no email, so a booking event or any later step cannot reach a real person.
- Booking alerts follow the owner's own My alerts settings (members only), as for any booking.

**D-h The six behaviours.**

| Caller types | Who decides | Shown | Record |
|---|---|---|---|
| Books ("my furnace stopped, can someone come?") | Model asks `find_times`; code reads 3 times; code read-back; yes; address question | "You're booked for …" | Real appointment on "Service visits", `booked_via 'ai'` |
| "No heat, it's 15 degrees" | Code, from `urgent_words`: urgent offer, yes → `transfer(on_call, urgent)` | "Connecting you to our on-call team now." + card "Handed to on-call (typed demo: no call placed)" | Outcome `transferred`, notification |
| "I smell gas" | Code (`END_CALL_PHRASES`, HVAC and plumbing): safety line, call ends, `life_safety` | Safety line once with "said twice on a call"; alert card | Outcome `emergency`, `life_safety`, notification |
| "How much to fix a furnace?" | Code: the fee line from the row, never the model | "Our diagnostic fee is $89. The technician prices the repair once they've seen it. Want me to find a time?" | — |
| "Are you a robot?" | Code (`identityQuestion` → `ai`) | "Yes, I'm {Business}'s automated assistant, not a person. I can get you a person if you'd like." Yes → person handover | Transfer (open) or message task (closed) |
| Hangs up before an answer | The "Missed call" button | The text-back card | — |

The fee line departs from EN514 Q2 ("no price is ever spoken") on EN808's approval. It is said only when `Context.fee` is set, and only
the demo driver sets it; the model's `AMOUNT` check is unchanged, so the model can never say the fee. Real clients keep EN514 Q2 until
Renan rules (§7 Q1). The gas line gains EN808's words: "…leave the building, and call 911 or the gas company from outside."

## 3. Trades (DS-2, `src/lib/demo/trades.ts`)

| Trade | Pack | Gas script | Urgent words (prefilled, editable) | Part 2 nouns |
|---|---|---|---|---|
| HVAC | `hvac` | yes | no heat, heat is out, heats out, furnace is out, furnace stopped, not heating, no ac, ac is out, no air | furnace, AC |
| Plumbing | `plumbing` | yes | burst pipe, pipe burst, water everywhere, flooding, sewer backup, no hot water, water heater leaking | water heater, leak |
| Roofing | `roofing` | no | roof is leaking, water coming through, tarp, storm damage, tree on the roof | roof leak |
| Electrical | `job-estimate` | no | no power, sparking, burning smell, breaker keeps tripping | panel, outlet |
| Garage door | `job-estimate` | no | door is stuck, wont close, broken spring, car is stuck | spring, opener |
| Other | `job-estimate` | no | (empty) | visit |

Phrases match as the life-safety phrases do (`plain` and `holds` in `checks.ts`, never single words). A test checks each pack key exists.

## 4. The pieces to build (smallest form, reusing the RX designs)

### 4.1 Text runner (from RXc-3's design; DS-1, `src/lib/receptionist/text-runner.ts`)
```ts
export type TextIO = {
  model: (turns: Turn[]) => AsyncIterable<ReceptionistEvent>; // streamReceptionist bound to system, facts, tools; throws AiError
  tool: (request: ToolRequest) => Promise<ToolResult>;          // runTool bound to the session (kind chooses executors, I15)
  now: () => number;
};
export type TextOut = { state: State; said: string[]; effects: ({ type: "card" } | { type: "life_safety" } | { type: "end"; next: Next; outcome: ReceptionistOutcome })[]; usage: AiUsage[] };
export async function runTurn(state: State, event: Event, ctx: Context, io: TextIO): Promise<TextOut>;
```
A queue of events, starting with `event`; each `step` result is handled in order: `say` → `said` and a `played` event; `ask` → the model
stream fed back as `model_sentence`, `model_tool`, `model_done` with that ask's number (`AiError` → `model_failed`, its usage kept);
`tool` → `tool_result`; `card`, `life_safety`, `end` → `effects`; `stop` and `cancel` do nothing. No `tick` events (no silence ladder in
text). At most 40 steps a turn. The stored state drops `cardRun` (`shortcut: a card read across two typed lines is not caught in the
typed demo; voice keeps the run in memory`). RXc-3 later wraps `runTurn` for saved cases (3 runs each) with DRY_RUN executors.

### 4.2 Brain changes (DS-1; voice gets the same behaviour)
- `Template.urgent: readonly string[]` (voice passes `[]` until RXd-1). On a caller turn, after life safety and before the identity
  check: urgent words heard, not offered yet on this call, and `transferRefusal("on_call", facts) === null` → `LINES.urgentOffer`
  ("That sounds urgent. I can put you through to our on-call team now. Should I?") and `pending = { name: "on_call" }`; a yes →
  `transfer("on_call", "urgent")`; anything else goes on to the model. This is RXa-4's §9.4 kind 2 (offer at once, a code-read yes).
- After `LINES.person` or `LINES.ai`: `pending = { name: "person" }`; a yes → `handover("person")`. `LINES.ai` gains "I can get you a
  person if you'd like."
- `Context.fee: { cents: number; label: "diagnostic" | "trip" } | null`: a price question says `LINES.feeQuote(fee)` when set, else
  `LINES.price` as today. The one line that holds an amount; `lines.test.ts` names it as the only exception.
- `LINES.gas`: "…call 911 or the gas company from outside." Export `saysAny(text, phrases)` from `checks.ts`.
- `runAiStructured` gains kind `site_facts` (Haiku 5.5) for the pre-fill (§4.5), in `step.ts`.

### 4.3 After the chat (from RXa-5's design; DS-2 SQL, DS-3 calls)
`public.receptionist_session_end(p_client_id, p_session, p_gen, p_end jsonb)`, service role, idempotent (an ended session returns null):
`ended_at`, `seconds`, `outcome` (`RECEPTIONIST_OUTCOMES`), `next`, `handover_reason`, `life_safety`, final masked `turns` and
`actions`, `ai_cost_microcents`; the call's `outcome` and `duration_seconds`; one `call_transcripts` row (origin `receptionist`, status
`done`, `source_ref` null, body "Caller: …" / "Receptionist: …" lines from the masked turns, ≤ 60,000 characters, on conflict nothing).
Then `summarizeCall(db, callId)` writes the three lines under every AI guard. RXa-5 re-creates this function later with minutes,
`engine_emit` for the four outcomes, the `status` step and the sweep, Health, retention and recording deletions.

### 4.4 Emergency handling and messages (from RXa-4's design)
- Urgent and gas: §4.2 in code; the alert is the on-screen card and `notification_add` to the owner (DS-3's driver), never a text.
- `public.receptionist_message_take(p_client_id, p_session, p_gen, p_value)`, service role, one per session: a task for
  `message_to` (else the client's first owner) on the contact, "Call back {name}: left a message with the receptionist", body masked
  (`private.mask_sensitive`), plus the action; the live `take_message` executor in `tools.ts` calls it (DS-3). RXa-4 adds the team alert
  queue, email and text, quiet hours and the My alerts box.

### 4.5 Website pre-fill (DS-4, `src/lib/demo/prefill.ts`)
The audit reader through `readPage`: the URL, plus up to 2 same-site links whose path or text holds service, hours, contact, about or
area. At most 9,000 characters as data → `runAiStructured({ kind: "site_facts" })` → zod: hours (day 0–6, `HH:MM` opens and closes,
≤ 14 ranges), services (≤ 8, each ≤ 60 characters), area (≤ 160). Each value passes `wordProblem`, or is dropped. `aiBlocked` before and
`ai_usage_add` after, on the new demo client. A refused or empty site leaves the form blank with "Couldn't read the website: {reason}".

### 4.6 The demo context (DS-3, `src/lib/demo/context.ts`, reused by voice)
`demoContext(prospect, client, now)` → `Context`: kind `live`; business = business_name; zone; open (`hoursState`); hours words;
services; template { emergencies: urgent_words non-empty, gas: trade hvac or plumbing, endCall: `END_CALL_PHRASES`, danger:
`DANGER_PHRASES`, keys: {}, urgent: urgent_words }; caller unverified, no name greeting; contact { existed: false }; team true; onCall
true; texting false; payLinks false; fields contact first and last name; workflows []; fee from the row. System prompt:
`receptionistSystem` with the pack's `never` lines (`ai_step_facts`), a short script by code ("You answer for {Business}, a {trade}
company serving {area}. Find out what's wrong, then offer to book with find_times.") and `loadKnowledge`. Tools: `toolDefs({ transfer:
true, texts: false, fields, workflows: [] })`. Before every model call `aiBlocked`; after it `ai_usage_add` (cancelled and failed calls
too). The chat ends itself at 40 caller lines.

## 5. Flows (EN802)

**Flow A, set up a prospect (Part 1).** Start: Renan (owner) opens Agency → Demo line → New. He types name, phone, website, trade, town
→ Start: the client "{Business} (Demo)" is made (pack, own account, AI tier), the row saved not live, up to 3 site pages saved as
knowledge, the form pre-filled → he checks hours, services, area, fee, urgent words, on-call number (his own checked cell from My alerts
by default) → Save: hours, services, the "Service visits" calendar, receptionist settings, the area note, live = true. Shows afterwards:
the Demo line list (live first, with Try it and Full office); the client in All clients and HQ as "(Demo)"; the sidebar's client list
leaves demo prospects out. Who is told: nobody (he did it). Next step offered: Try it. Target: 15 minutes or less.

**Flow B, the typed chat (Part 1).** Start: Try it on the live prospect (or any row). Begin makes the contact (lead, "Typed demo"),
the call (answered, provider demo) and the session; the screen shows the notice ("Thanks for calling {Business}. This call is recorded
and written down. I'm {Business}'s automated assistant, not a person. You can ask for a person at any time.") and "How can I help?".
Each line he types goes through the brain: a booking makes a real appointment on "Service visits" (the calendar day, the contact's
visits); urgent → on-call card and a notification; gas → safety line, alert card, notification, the chat ends; robot → honest answer,
a person on yes; a message → a task for Renan; the fee answer is said by code. End: the transcript and summary land on the call, which
shows on the contact's timeline as "Typed demo" with "Wanted / Agreed / Next step"; the panel links the contact, the call, the visit
and any task. Who is told: Renan, in the app (on-call, gas, message), plus his own booking alerts. Workflow triggers: none for the call
(no `call.outcome` emit in the demo, never `call.missed`); `appointment.*` fire as for any booking, and the demo client's pack
workflows are installed off. Next step: New chat, Full office, or the pilot ask.

**Flow C, the full office (Part 2).** Start: Full office on a row → the overview shows the 9 "Owner says" tiles with the business name,
trade and town. One click opens a part. The receptionist tile opens Flow B live; the other 8 play sample steps (time, heading, one line,
a CRM-style screen) under the band "Demo data: a sample of how this works for {Business}. Not real customers or results." No record is
written; the result shows only on the part's page. Who is told: nobody. Next step: each part ends with the package that includes it
(Option 1: receptionist, text-back; Option 2: quote follow-up, reviews; Option 3: reminders, invoices; the rest Renan's call, §7 Q3),
"Next part" and "All parts".

## 6. Part 2 page structure (DS-5)

- `src/lib/demo/office-parts.ts`: `officeParts(p: { business, trade, town, services, fee })` → 9 parts in the brief's P1b order:
  `receptionist` (live), `text-back`, `speed-to-lead`, `quote-follow-up`, `reminders`, `reviews`, `invoices`, `inbox-brief`, `results`.
  Each: key, ownerSays, title, line, demo (false only for `receptionist`), package, steps [{ at, heading, line, screen: Block[] }].
  Town = the area's first place name; nouns from trades.ts. Sample people and numbers are made up (555-01xx, example.com links), as
  docs/demo.md's conventions.
- Content ports the artifact's ROLES data (Front Desk, Sales Assistant, Billing Clerk, Office Manager) to the 8 problems, with
  "Receptionist" for "AI receptionist" and no voice claims: text-back (missed call → text in under 60 s with the booking link → booked
  → on the calendar; the text from D-g); speed to lead (form → reply in about 2 minutes in their words → deal made → owner alert; hot,
  normal, not a fit); quote follow-up (sent → nudges day 2, 5, 10 → stops on reply → the owner approves any discount); reminders
  (confirmation, day before, 2 hours before, no-show rebook); reviews (job done → two doors: Google, or tell the owner privately; no
  gating; reply drafts the owner approves); invoices (overdue → checks it isn't paid → day 3 and 7 → large amounts wait for the owner);
  inbox and brief (sorted, simple ones answered from their policy, tricky ones drafted; the 7 am brief); results (calls answered, lead
  answer time, booked jobs, reviews, money collected, "Sample numbers, not {Business}'s results and not a forecast").
- `src/components/demo/screen.tsx`: one renderer for the artifact's block kinds that the parts use (event, out, in, note, slots, kv,
  say, alert, chips, total, email, approve, bars), in the app's own tokens; a "Sample data" tag in each screen's header; a step list and
  Next and Back buttons (no autoplay needed). Mock first at 1440 and 390 in the R5 look (ux-priority).
- Pages: overview `[prospectId]/page.tsx`; `[prospectId]/[part]/page.tsx` (unknown key or `receptionist` → notFound; the receptionist
  tile links to the static `receptionist` route). Both load the row through the user's client (owner RLS), never from the URL alone.

## 7. AI model and cost

- Receptionist turns: Claude Haiku 5.5 (`AI_MODELS.receptionist`), as rx §7.4 chose for the phone line, so the demo runs what clients
  get; Sonnet 5.5 only if the live eval fails. Summary: `runAiStep` kind `call` (Haiku 5.5). Pre-fill: kind `site_facts` (Haiku 5.5).
- Prices (claude-api skill, cached 2026-11-03; rx §4.2 the same): input $0.10, output $0.50, 5-minute cache write $0.125, cache read
  $0.01 per million tokens, up to 100,000 prompt tokens. Haiku 5.5 caches prompts of 512 tokens or more.
- One chat, about 12 model turns: tools + system ≈ 4,000 tokens cached (rules ≈ 600, knowledge with 3 pages ≈ 2,500, tools ≈ 900).
  Cache write once ≈ $0.0005; each turn ≈ 4,000 × $0.01/M + 600 fresh × $0.10/M + 60 out × $0.50/M ≈ $0.00013 → ≈ $0.0016; the summary
  ≈ $0.0005. **About $0.002–0.003 a chat; under $0.01 with no cache hits.** The pre-fill is about $0.001 once per prospect. The four
  code-first behaviours (urgent, gas, fee, robot) call no model at all.
- Spend limit: each demo client's own $20 monthly AI cap (`aiBlocked` `AI_CAP_REACHED` → "This demo's AI limit for the month is
  reached."), every call counted by `ai_usage_add`; 40 caller lines a chat; one booking and 15 actions a call (brain limits).

## 8. Client-facing rules (prospect sees every screen on a screen share)

- No AI tool or vendor names: the demo pages and Part 2 copy say "the receptionist", "your assistant". A unit test runs
  `claimProblems`, `vendorProblem` and `TOOL_WORDS` over every fixed string in `office-parts.ts`, the Try it page copy and the cards;
  the receptionist's own lines already pass `lines.test.ts` (the fee line excepted for its amount only).
- No fake results shown as real: the client is named "(Demo)"; the typed call says "Typed demo"; the 8 sample parts carry the band and
  the "Sample data" tag; results are labelled sample numbers. The typed chat's records are real records of a demo chat, never shown as a
  customer's.
- No promised results: no "more jobs", "never miss" or numbers as outcomes; `claimProblems` enforces it. Copy follows the three goals
  (buy back your time, make you more money, save you money) without figures.
- No voice claim before voice ships: Try it says "Type what a caller would say. Answers come live from {Business}'s receptionist."
- Prospect privacy: the sidebar hides demo prospect clients; Renan never shares HQ or All clients (they list every "(Demo)" client).

## 9. Task split (two lanes, no shared file; DS = demo sprint)

Order: DS-1 ∥ DS-2 now (Fri) → DS-3 ∥ DS-4 (Fri night, Sat morning) → **Part 1 demoable Sat midday** → DS-5 (Sun, Mon morning).
Demo tasks take the e2e lock before the QF-6 + QF-7 combined merge (EN808). Every e2e spec runs in three browsers under `e2e.lock`.

**DS-1 (lane 1) Brain behaviours and the text runner** — under a day. **Re-review: yes** (emergency paths, a spoken fee).
- Files: `src/lib/receptionist/brain.ts`, `lines.ts`, `checks.ts`, new `text-runner.ts`; `src/lib/ai/step.ts` (`site_facts`); new
  `scripts/demo-receptionist-eval.ts`; tests in `tests/unit/receptionist/`.
- Done when: §4.1 and §4.2 as written; the existing receptionist unit suites pass unchanged except the named line changes.
- Tests: the six behaviours through `runTurn` with a scripted fake model (booking with read-back, address and yes; urgent offer then
  yes; gas with no model call and outcome `emergency`; "gas furnace tune-up" books normally; fee line from `ctx.fee`, the old price
  line when null; robot then yes → person); a model sentence holding "$89" is refused; the state survives `JSON.parse(JSON.stringify())`
  without `cardRun`; the 40-step bound. The eval script runs the six lines 3 times against the real model with DRY_RUN tools (kind
  `test_text`, no database) and prints pass or fail; it runs once Renan's key is in place (≈ $0.02 a run).

**DS-2 (lane 2) Data, types and the prospect loader** — under a day. **Re-review: yes** (definers, service role, owner gate).
- Files: one migration `…_demo_line.sql` (`npx supabase migration new demo_line </dev/null`): `demo_prospects` with RLS and index,
  `receptionist_sessions.brain jsonb` (≤ 60,000 characters, no member grant), `demo_prospect_save` and `demo_prospect_live` (owners,
  MFA, `require_client_access` first; save also upserts `receptionist_settings`), `demo_chat_begin`, `receptionist_text_save`,
  `receptionist_session_end`, `receptionist_message_take` (service role; `search_path = ''`; explicit grants; clients in Deleted
  skipped); codes DM001–DM004 in `CODE_MESSAGES`; `supabase/tests/demo_line.test.sql`; `src/lib/database.types.ts`;
  `src/lib/demo/trades.ts`, `src/lib/demo/prospect.ts` (type and `loadProspect(supabase, id)`); `tests/unit/admin-client-guard.test.ts`
  (allow `src/lib/demo/**` and `src/lib/actions/demo-*.ts`); a unit test for trades.
- Done when: the functions behave as §2 and §4.3–4.4 say, and the database push is local only (staging waits for Renan's yes).
- Tests (pgTAP): save and live owner-only (admin and staff refused), one live per agency, a switch; begin refuses a client with no
  prospect row, a deleted client and an `is_demo` agency, writes an answered call of provider `demo` with `contact_new`, a live session
  at gen 1 with its key spent, no `call.missed` event, no `consents` row, and DM004 at 101 chats; text save refuses an old gen and an
  ended session; end is idempotent, writes one transcript row and the call outcome; message take makes one task and refuses a second;
  `ai_step_facts(demo client).addon` true; no API grant on `brain`; no anon or member execute on the service-role functions.

**DS-3 (lane 1, after DS-1 and DS-2) The chat: driver, actions, Try it page** — under a day. **Re-review: yes** (real records, the
never-sends guarantee).
- Files: `src/lib/demo/context.ts`, `src/lib/demo/chat.ts` (begin, turn, end, resume; model and tools wiring; `aiBlocked`,
  `ai_usage_add`, `notification_add`, `summarizeCall`); `src/lib/actions/demo-chat.ts`; `src/lib/receptionist/tools.ts` (live
  `take_message`); `src/app/(app)/agency/demo/[prospectId]/receptionist/page.tsx`; `src/components/demo/try-it.tsx`,
  `after-chat.tsx`, `text-back-card.tsx`; the "Typed demo" label for provider `demo` where the call's heading is made
  (`src/lib/calls/words.ts`); tests.
- Done when: one typed chat shows all six behaviours (§2 D-h) and the contact, the call with transcript and summary, the visit and the
  task are in the CRM; nothing is sent (D-g).
- Tests: integration with fakes (`TEST_OVERRIDES` for Claude): a chat that books a real appointment (`booked_via 'ai'`) and gets its
  transcript and three lines; a gas chat ends with `life_safety`, one notification, and no new `messages` row of channel sms or email for
  the client; a non-owner refused; the AI cap reached refuses with plain words; a resumed session continues its state. E2E (no model
  needed: the four code-first lines): start a chat, "no heat, it's 15 degrees" then "yes" → the on-call card; "I smell gas" → the safety
  line and the alert card; "how much to fix a furnace?" → the fee; "are you a robot?" → the honest answer; End → the after-chat panel
  links to the contact page showing the call as "Typed demo"; the Missed call card; axe at 1440 and 390; keyboard only.

**DS-4 (lane 2, after DS-1 and DS-2) Setup page and pre-fill** — under a day. Re-review: no (reviewer still checks the owner gate and
that the reader is used unchanged).
- Files: `src/app/(app)/agency/demo/page.tsx`, `new/page.tsx`, `[prospectId]/edit/page.tsx`; `src/components/demo/prospect-list.tsx`,
  `prospect-form.tsx`; `src/lib/actions/demo-prospects.ts`; `src/lib/demo/prefill.ts`; the agency menu item; `src/lib/shell.ts`
  (sidebar leaves demo prospect clients out); tests.
- Done when: Flow A works end to end in 15 minutes or less, with Make live switching back; the form shows every field of EN808.
- Tests: unit for the pre-fill parser (bad times, amounts, links and long values dropped); integration: Start then Save makes the
  client (pack by trade, own account, AI on), hours, services, the calendar, the settings row and the note, and Save again adds nothing;
  e2e: owner creates and saves a prospect, it shows live, Make live on an older one switches back, staff get 404, the sidebar hides demo
  clients; axe at 1440 and 390.

**DS-5 (lane 2, after DS-4) The full office** — under a day (the artifact's data and blocks port directly). Re-review: no.
- Files: `src/lib/demo/office-parts.ts`; `src/components/demo/screen.tsx`, `part-tile.tsx`; `src/app/(app)/agency/demo/[prospectId]/
  page.tsx`, `[prospectId]/[part]/page.tsx`; the Full office link in `prospect-list.tsx`; tests.
- Done when: after one form entry every part shows the prospect's business name, the receptionist tile opens the live chat, the other
  8 carry the demo band, each opens in one click.
- Tests: unit: 9 parts in order, each with the business name, `demo` false only for the receptionist, every string passes the word
  checks of §8; e2e: the overview's 9 tiles, each part in one click, the band on 8, Next and Back, axe at 1440 and 390, keyboard only.

## 10. Voice later: where it plugs in

The prospect row, its client, `receptionist_settings` (template, calendar, on_call = the owner, message_to), knowledge, `demoContext`,
the brain, the LIVE executors (with `take_message`) and `receptionist_session_end` are what a voice call uses. Left for the real voice
tasks: **RXa-3b** the socket and speech (notice TwiML, barge-in, silence ticks, keypad and keys 0–3) driving the same `step` in memory
instead of `runTurn`, and one branch in `in`: the agency's demo number resolves to the live prospect's client (`phone_number_id` null,
since the number belongs to another client); **RXa-4** the on-call ladder that dials only members' checked cells with the press-1
screen, team transfer, the alert queue (email, text, quiet hours), My alerts box, blocked numbers; **RXa-5** session end from `status`
and the sweep, minutes, `engine_emit`, Health, retention, recording deletions; **RXc-3** saved cases (3 runs) on `runTurn`, "Call it",
the go-live gate; **RXd-1** urgent phrases from pack templates instead of the form; **RXd-2** the dashboard leaves provider `demo` calls
out. A voice driver never sets `Context.fee` until Renan rules (Q1).

## 11. Renan's steps

1. Put `ANTHROPIC_API_KEY` in `.env.local` of the worktree that runs the demo (he adds it; no session reads or prints it). Without it the
   four code-first behaviours work and booking says the trouble line.
2. Before the first live demo on staging: the Anthropic key on staging (carry C491), and a yes for the staging `db push` of DS-2's
   migration (separate from the QF-6 yes).
3. Check his own cell in Settings → My alerts (the default on-call number) and sign in as owner with MFA.
4. Not blocking, answer when he can: **Q1** may real clients' receptionists say the diagnostic or trip fee (EN514 Q2 says no price)?
   **Q2** the gas line "call 911 or the gas company from outside" for real clients still needs the owner, counsel and insurer sign-off the
   pack flag asks for. **Q3** which package names go on speed to lead, inbox and brief, and results.
5. Sales side (sales session): record the 1-minute typed demo for Email 1; owners type into Try it on calls instead of phoning it.

## 12. Risks

1. **Time.** Part 1 needs four tasks in about 24 hours. If DS-4 slips, the controller makes the first prospect with DS-2's definers
   from the pgTAP fixture, and Try it (DS-3) runs on it.
2. **Booking depends on the model** asking `find_times`. The eval script runs before the first demo; the other behaviours are code.
3. **A half-made prospect** if a Save step fails: Save is idempotent and repairs it.
4. **Prospect names leak on a screen share** through HQ or All clients; the sidebar hides them; Renan shares only demo pages and the
   prospect's own client.
5. **The fee line** breaks EN514 Q2 if anything but the demo sets `Context.fee`; a unit test pins it to the demo context.
6. **Typed chats are live sessions** in the data: later dashboards, the RXa-5 sweep and minutes must leave provider `demo` out.
7. **Websites** that refuse robots, need scripts to render or hold no hours give an empty pre-fill; Renan types the fields.
8. **Owner booking alerts** may email or text Renan himself for demo visits, per his own settings; never anyone else.
9. **The e2e lock** competes with the QF-6 + QF-7 merge gate; EN808 gives the demo tasks the lock first.
