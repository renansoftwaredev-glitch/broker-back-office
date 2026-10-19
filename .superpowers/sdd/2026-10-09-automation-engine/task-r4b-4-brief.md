# Task R4b-4 brief: calling where people expect it (lane 1) — Rulings EN344, EN345

Renan, 2026-10-19, with GoHighLevel screenshots after Release 6: calling must be reachable the way GHL users expect. Build our own
design (never copy GHL's branding or words); match what it lets a person do. Base: origin feat (867da391 or later). Load
`karpathy-guidelines`, `test-driven-development`, `security-review`, `supabase-postgres-best-practices`, `react-best-practices`,
`accessibility`, `verification-before-completion`, `impeccable` (for the mocks). Read HANDOFF.md "Hard rules", `pc-context.md`,
AGENTS.md, the conversations spec (`docs/superpowers/specs/2026-10-16-conversations-design.md`), and the R4b-1/R4b-2 code:
`src/components/calls.tsx` (CallButton, MyCallsForm), `src/components/phone.tsx` (PhoneProvider, Dialer), `src/components/top-bar.tsx`,
`src/components/conversations/thread.tsx`, `src/components/phone-number-settings.tsx`, `src/components/connections-panel.tsx`,
`src/lib/actions/calls.ts`, and the `call_start` function (newest body: grep supabase/migrations).

## 1. A phone button in the top bar (EN344)

- A phone button in `top-bar.tsx`, shown on a client's pages (it needs a client). It opens a dialer panel:
  - **Search a contact** (name, phone, email; the existing contact search, member's own RLS read) and press Call on a result;
  - **or type a number** with a keypad (and the keyboard). Calling a typed number first finds the client's contact with that phone
    (E.164 match); if none exists, it asks "Add this number as a new contact and call?" and makes the contact (source "Dialer"),
    then calls. Nothing ever dials a number that has no contact row in the client: `call_start` keeps taking a contact id only
    (toll-fraud rule from R4b-2). Consent, quiet hours, DND and every gate `call_start` already applies stay as they are.
  - The call then runs exactly as a Call button press: My phone / This browser / Both choice per My calls; the existing Dialer shows a
    live call.
- When calling is not set up (no Twilio number on the client, no cell for My phone, a plan without calls), the button still shows. The
  panel says what is missing in plain words with a link: "Connect a phone number in Settings, Phone numbers" or "Add your cell in
  Settings, My calls". Owners/admins get the link; staff get "Ask an owner to connect a phone number."
- Status-only clients (funding, credit repair): follow whatever R4b-1 does for Call today; do not widen it.

## 2. A call icon in every thread header (EN344)

- In the conversation thread header, beside the channel controls, an icon button "Call <first name>" (a visible label on wide screens,
  icon with an accessible name on narrow ones). Always shown when the contact has a phone; when calling is not ready it opens the same
  "what is missing" words instead of hiding (today `thread.tsx` hides "Call back" when `calling.ready.missing`).
- A contact with no phone: the icon is disabled with "No phone number on this contact" (tooltip and accessible description).
- Keep the existing Call on the contact page and the deal page; make them use the same "what is missing" behaviour.

## 3. Settings → Phone numbers (EN345)

- A new Settings page **Phone numbers** under "Messages and connections" (after Connections). One row per number of the client:
  - the number and "Local" / "Toll-free" (from Twilio's number type if stored; else leave it out — do not call Twilio on page load);
  - a **name** you can edit ("Front desk", "Dave's line"), at most 60 characters [A];
  - **Default** marker: the number used for calls and texts out when nothing else picks one. Exactly one default per client (a
    partial unique index); "Make default" in the row menu. Check what the send path picks today (messages.client_number,
    Messaging Service) and make the default the documented fallback without changing which number an existing send uses.
  - where calls to it ring and how long [A], and the existing per-number switches (Record calls, Write out recorded calls and
    voicemails) — move the number settings from inside the Connections Twilio row to this page; Connections keeps a link "Manage
    phone numbers". No setting is lost or duplicated.
- **Add a number** (owners/admins only): search Twilio's available numbers by area code (or city/state) in the client's own Twilio
  account, show the monthly price Twilio returns, and buy only after the owner confirms the price in words ("Buy (484) 555-0123 for
  $1.15 a month on your Twilio account?"). Reuse any existing buy path (`bought_in_app` exists: find it). The buy is idempotent (a
  double click or a retry never buys two). After buying, set its voice and messaging addresses exactly as numbers connected today are
  set. Remove/release a number is NOT in this task.
- Number pools: not in this task.

## Data

- Migrations only through `npx supabase migration new <name> </dev/null`. New columns on `phone_numbers` (`label`, `is_default`, any
  ring-time column) with checks; RLS unchanged (members read; writes through definer functions that check owner/admin and restate
  grants). Re-create any function from its NEWEST body (grep every migration on feat) with grants restated; no overloads; never touch
  send_gate / call_record / health_check.
- A backfill: the client's oldest number becomes the default where none is set.

## Mocks first, then build

Mocks at 1440 and 390 under `LEDGER\design\mock-src\` for: the top-bar button and its dialer panel (search, keypad, "add as new contact
and call?", not-set-up words), the thread header icon, the Phone numbers page (rows, row menu, Add a number search + price confirm).
Then build; then screenshots under `LEDGER\design\built\r4b-4\`. axe clean; no sideways scroll at 390; keyboard: the dialer opens with
the button, focus goes in, Escape closes and returns focus; the keypad has real buttons with names.

## Rules

Never read `.env.local` or `.demo/login.md`. Never `git add -A`; stage by path; never stage `.superpowers/`,
`docs/design/slogan-options.png`, `docs/screenshots/`, `scripts/walkthrough/`. Never `--linked`/`--db-url`, never `supabase config push`.
No pushes (the controller pushes). Take `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock` with an exclusive create
(EN337: fail if it exists, wait, re-check it names you before each suite, never overwrite) for every full suite and Playwright run, and
check it before focused runs. Never unit and e2e together; `npm run demo:reset` after e2e; EN321 for load; never raise a timeout. Leave
rulings unnumbered. No AI or tool names in client-facing words. Money words: the Twilio price is a fact from Twilio, shown as Twilio's.

## Tests

- Unit: the dialer's number parsing (US formats, +1, letters refused), the "what is missing" words per case, the default-number pick.
- pgTAP: the new columns and checks, one default per client, the backfill, the definer functions (owner/admin only, same refusal for
  another client and a missing id), RLS unchanged.
- Integration (Twilio mock): typed number → existing contact found (no new row) / new contact made then `call_start` called with its id;
  the available-numbers search; the buy is idempotent (two calls → one purchase); a staff member cannot buy; the number's addresses are
  set after buying.
- e2e: open the dialer from the top bar, search and call (SDK stand-in as R4b-2), type a new number → confirm → contact made → call; the
  thread header icon on a ready and a not-ready client; Phone numbers page: rename, make default, Add a number with the price confirm.
- New tests seen failing first.

## Gate and report

Full gate under the lock: db reset + seeds, test:db, unit, int, typecheck, lint, build, gen:types, full e2e, demo:reset. Report
`LEDGER\task-r4b-4-report.md`: status, commits, per item, deviations, concerns, exact gate counts, ruling proposals, go-live checks
(real Twilio: available-number search and buy on a real account).
