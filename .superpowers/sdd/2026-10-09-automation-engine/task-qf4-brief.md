# Task QF-4: QA-2 round 1, browser hardening, speed and volume (LANE 2; L; review: fresh reviewer; re-review: yes)

**Why.** QA-2 (Renan, 2026-11-11: "check latency and see if we can improve anything", "nothing leaks, everything's hardened", "everything an
actual dev would do") ranked its findings in `LEDGER\design\qa-2\ranked.md`. Ruling EN781 puts these items in QF-4, lane 2, before
Release 9. Read each item's full finding (evidence, cause, fix, file:line) in the findings file named.

**Read first:**
- `LEDGER\design\qa-2\ranked.md`.
- The findings files:
  - `findings-leaks.md`: SL1 and SL6, and SL2 for the cookie lifetime;
  - `findings-perf.md`: P2, P7 and P9;
  - `findings-scale.md`: SC1, SC4, SC9, SC10 and SC11, and SC3, which follows from SC1;
  - `LEDGER\task-qf1-rereview.md`: m1 and m2.
- Skills: `security-review`, `react-best-practices`, `supabase-postgres-best-practices`, `accessibility` and `test-driven-development`.
- AGENTS.md: before touching the proxy, headers, CSP, layouts, prefetching or rendering modes, read the matching guides in
  `node_modules/next/dist/docs/`, at least the Content Security Policy guide, `prefetching.md` and the guide on static and dynamic
  rendering.

**Ruling EN782 (controller):** when SL1 and P9 pull apart, security wins. If a per-request nonce needs dynamic rendering, `/login` stays
dynamic. Say so in the report, and do not keep `'unsafe-inline'` in `script-src` to win the cache.

**The bar.** Each item gets a test that fails first wherever a test can.
1. **SL1, the CSP nonce:**
   - Every app page and every auth page (login, MFA, sign-up, reset) sends a per-request nonce from the proxy: `script-src 'self'
     'nonce-…' 'strict-dynamic'`, with no `'unsafe-inline'` in `script-src`.
   - The public link pages (`/b/*`, `/apply/*`, document and partner links) get the same nonce if they can. A page that truly cannot render
     per request is named in the report with its reason.
   - The production build shows no CSP violation in the console on the main flows in Chromium, Firefox and WebKit: sign-in, MFA, HQ, a
     client's pages, the funding deal page, booking, apply and pay.
2. **SL1, the cookie:** every Supabase client (server, browser and proxy) sets `cookieOptions` with `sameSite: "lax"`, `maxAge` of 7 days
   (SL2), and `secure: true` whenever the app runs over https. Local http e2e must keep working. HttpOnly stays off; see SL1 for why.
3. **SL6, the headers:**
   - The app's pages and routes send `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin`.
   - The CSP has `form-action 'self'`, plus only the payment hosts the pay page really posts to. Find those hosts in the connector code;
     do not guess them.
4. **P2, hover prefetch:**
   - Row links prefetch on hover only, through one shared `RowLink`: the contacts table, deal board cards, the deals list, the
     conversation list, tasks and lenders.
   - The sidebar keeps its prefetch.
   - Test: count the prefetch requests on `/clients/1/contacts` at 1440 after load. It must drop by at least the rows on screen.
5. **P7 and SC10, zod out of the browser:**
   - `browserSchema` and `browserReport` move to a server-only file that the errors route imports.
   - No client chunk contains zod. If zod must stay in some client chunk, call `z.config({ jitless: true })` once, so Firefox logs no eval
     error.
6. **P9, theme before paint:**
   - The theme class is set by a small inline script (with the nonce) before paint, and the root layout no longer reads cookies.
   - A dark-theme user sees no light flash on first paint.
   - `/login` is static only if item 1 allows it (EN782).
7. **SC1 and SC3, deals at volume:**
   - Each board column's count and open value come from SQL over every deal in the pipeline (one `group by stage`), not from the loaded
     cards.
   - Each column shows its newest cards, about 20, with "Show more" (keyset on id).
   - The list pages at 50 rows.
   - The line "Totals cover the newest 500 deals" goes, and every deal of a pipeline is reachable from Deals.
   - Cards carry only the fields they show.
   - Test: a volume test past the old 500 limit checks the counts, the values and that the oldest deal is reachable.
8. **SC4, contacts newest first:**
   - Contacts lists the newest first (`created_at desc, id desc`), with an index on `(client_id, created_at desc, id desc)`.
   - The page shows a total, such as "11,905 contacts"; an estimate is fine past 10,000.
   - Deep pages do not use a large offset: use keyset paging, or a capped offset with a reason.
   - Every filter keeps working, including QF-2's tag filter and `client_tags_in_use`.
9. **SC9, the deals list on a phone:** at 390 px the list has no sideways scroll, "No owner" does not break mid-word, and each row stacks
   the name, stage and value.
10. **SC11, thousands separators:** counts show thousands separators (`toLocaleString("en-US")`): the CSV import preview and result,
    Funding HQ's words, and any other count you find with a grep that can pass 999.
11. **m1 and m2 from the QF-1 re-review:**
    - m1: the sidebar empties its refreshed-for set once per client list, so two sidebars ask for one refresh, not two.
    - m2: `navigation.spec.ts` deletes "<CLIENT> renamed" in `beforeAll` and `afterAll`.

**Scope (lane 2):**
- `next.config.ts`, `src/proxy.ts`, `src/lib/supabase/*` (cookie options only), and the root and `(app)` layouts.
- The theme script, the monitoring files, and a new `RowLink` with its callers.
- The pipelines page, the board and list components, the contacts list and `search_contacts`, the CSV import page, and the Funding HQ
  words.
- `app-sidebar.tsx` (m1) and `navigation.spec.ts` (m2).
- New migrations for SC1 and SC4, timestamped after `20261111061600`.
- Their unit, pgTAP, integration and e2e tests.

**Out of scope:**
- QF-3's files. QF-3 runs next on lane 1: `src/lib/actions/team.ts`, `src/lib/team/*`, the database access helpers, the vault MFA check,
  `/api/errors`' origin check, the apply form's limits and the HTML-to-text code.
- Anything in the ranked lists not named above.
- If an item needs one of QF-3's files, stop that item and say so.

**Extras at dispatch:**
- **Branch:** `feat/lane2-qf4` at `222c4a5d`, already checked out in lane 2. Its base is the QF-2 branch at `6c3ed183`, which includes QF-2's
  fix round now under review, plus QF-1 with its fix round, cherry-picked cleanly. Typecheck is clean.
  - Do not change QF-1's or QF-2's code beyond the items above. The controller cherry-picks your commits onto feat later.
  - Run `npm ci` if needed, then db reset, `seed:packs` and `demo:seed`.
  - Backup branch: `origin/feat/lane2-qf4`, fast-forward only.
- **Gate (EN501).** Your own files must be green. Then, under the lock:
  - the WHOLE unit suite once;
  - pgTAP;
  - integration if you touch it;
  - the WHOLE e2e suite once with `--workers=1`, because the CSP change touches every page. EN688: rerun a failure alone at once. If it
    passes alone, it is a load flake; if it fails alone twice, it is red. A setup error is not a test failure.
  - a production build (`next build`, then `next start -p 3200`) with the CSP check of item 1 in Chromium, Firefox and WebKit, and the
    header checks with `curl -I`;
  - typecheck and lint clean (clear `.next` first);
  - `demo:seed` and `demo:reset` twice.
- **C420, tightened after QF-2 wiped ledger edits:** restore ONLY the screenshot files a run rewrote, with one `git checkout -- <path>`
  per rewritten `.png` under `.superpowers/sdd/**/design/built/`. Never restore a whole folder, never `.superpowers` itself, and never any
  `.md` or `.diff` file. Run `git status --short -- .superpowers` before and after.
- **Screenshots:** before and after for each visible item, at 1440 and 390, under `LEDGER\design\built\qf-4\`.
- **Lock, never-rules, commits and report:** exactly as in `LEDGER\task-f1-5-brief.md`'s "Extras at dispatch". The report is
  `task-qf4-report.md` and the package diff is `task-qf4-package.diff`, both in LEDGER. If the harness refuses a write to LEDGER, put the
  full text in your final message.
  - Lane 1 may hold the lock (QF-2's fix round, then QF-3): wait for it, and never overwrite another holder.
  - The QA production app runs on port 3300 from `Worktrees\release-1`: leave it alone.
- **Quiet machine:** run the gate only when no game or other heavy program is running. If one is running but idle, judge by CPU use, as
  QF-1 did, and report it.

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.
