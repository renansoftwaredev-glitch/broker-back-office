# Task DS-4: demo setup page and website pre-fill (demo sprint; lane 2; under a day; review: fresh reviewer, re-review: no)

**Why now (EN808, EN810).** Renan needs to switch the demo to a new prospect with one form in 15 minutes or less, by Sat 14 Nov. DS-4
builds the form and the prospect list on DS-2's data (head 5d0c4a35, in review now; any review fix lands on DS-2's branch and you
rebase onto it when told).

**Read first:**
- `LEDGER\demo-sprint-spec.md`, especially §2 D-b to D-e, §3 trades, §4.5 pre-fill, §5 Flow A, §8 client-facing rules, §9's DS-4 entry,
  §12 risks 1, 3, 4, 7.
- `LEDGER\task-ds-2-report.md` (the functions, their arguments and the concerns: 4 `demo_chat_begin` null, 7 generated types mark RPC
  arguments non-null, and "read the prospect with the member's own session before any service-role call").
- The knowledge site import and `receptionist_knowledge_save` (RXc-1), `business_hours_set`, `service_save`, `calendar_save`,
  `create_client_with_pack`, `client_internal_set`, `client_plan_set` and how `scripts/demo-data.ts` calls them.
- The Next.js guide in node_modules/next/dist/docs/ (server actions are public POST endpoints; `params` is a Promise).
- Skills: `impeccable` and `accessibility` for the screens.

**Scope:** exactly §9's DS-4 entry: `src/app/(app)/agency/demo/page.tsx`, `new/page.tsx`, `[prospectId]/edit/page.tsx`;
`src/components/demo/prospect-list.tsx`, `prospect-form.tsx`; `src/lib/actions/demo-prospects.ts`; `src/lib/demo/prefill.ts`; the
"Demo line" agency menu item (owners only); `src/lib/shell.ts` (the sidebar leaves demo prospect clients out); tests. The list's rows
offer New, Edit, Make live and Try it (Try it links to DS-3's route; a 404 until DS-3 lands is fine) and Full office (DS-5).

**Flow (EN802, spec §5 Flow A):** Renan opens Demo line → New: name, phone, website, trade, town → Start makes the "{Business} (Demo)"
client (pack by trade, Trifecta's own, AI on) and reads up to 3 pages of the website → the full form opens pre-filled ("From the
website: check these") → Save writes hours, services, the "Service visits" calendar, the service-area note, the receptionist settings and
makes it live → the list shows it live first, with Try it → Make live on an older row switches back. Who is told: no one (owner tool).

**Done when:** Flow A works end to end in 15 minutes or less; the form shows every field of EN808 (business name, business phone,
website, trade, town or area, hours, top services, diagnostic or trip fee, emergency words prefilled per trade, on-call number defaulting
to the owner's cell); Save again adds nothing (idempotent); staff and admins get 404; the sidebar hides demo clients.

**Tests:** as §9's DS-4 entry: unit for the pre-fill parser (bad times, amounts, links and long values dropped); integration: Start then
Save makes the client (pack by trade, own account, AI on), hours, services, the calendar, the settings row and the note, and Save again
adds nothing; e2e (three browsers, under the lock): owner creates and saves a prospect, it shows live, Make live on an older one switches
back, staff get 404, the sidebar hides demo clients; axe at 1440 and 390; keyboard only. Real input only in e2e (type and click).

**Where:** lane 2, `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`. `git switch -c feat/lane2-ds-4` from feat/lane2-ds-2
(5d0c4a35). Ports 563xx, app 3200. Backup `origin/feat/lane2-ds-4`. Push only your backup: fast-forward only; never feat, main or
staging; never force. The website reader fetches only the URL the owner typed and its own-site pages (no other hosts).

**Gate (EN501):** tests failing first where logic exists, counts recorded; one mutant per rule (owner gate, idempotent save, sidebar
filter, pre-fill drops), each killed; under the lock (`C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`, atomic, holder
`lane2 DS-4 <step> <UTC>`, never overwrite another's lock, background until-loop, quiet machine: VALORANT gone or under half a core):
the whole unit suite once, your integration file, your e2e specs in three browsers; typecheck and lint (clear `.next` first).

**Never:** `git add -A`; stage `.superpowers/` or supabase/config.toml; read .env.local, .demo/login.md or client-audits/; staging or
linked database commands; kill processes you did not start; a bare git stash; subagents; messages to other sessions. Stop every waiter
you start (EN789). C420 for `.png`. Client-facing words: no AI tool or vendor names (§8).

**Commits:** `git commit -F` with a no-BOM message file, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

**Report:** `LEDGER\task-ds-4-report.md` (if refused, put it in the hand-back) with commits, Flow A timing, tests with exact counts,
failing-first evidence, mutants, screenshots at 1440 and 390 under `LEDGER\design\built\ds-4\`, concerns. Package:
`git diff 5d0c4a35..HEAD --output=LEDGER\task-ds-4-package.diff -- . ":(exclude).superpowers" ":(exclude).claude"`.
