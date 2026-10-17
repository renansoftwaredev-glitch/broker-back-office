# Merge 92-5 (Ruling EN252): feat/lane2j = feat + Task 92-5 invoices and estimates = Release 4 candidate

**Status: DONE.** Every gate step is green on the first run, including the full e2e (390/390) and the C133 loading check run alone (2/2).
No flake needed a rerun. feat/lane2j is pushed at **d077a60533c5582923b2191d0c7421af83ac430a**.

Checkout: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2` (lane 2, stack 563xx, app 3200). Lane 1's checkout and stack were not
touched. `git fetch origin`, then `git switch -c feat/lane2j origin/feat/automation-engine`; the base is **9e050c01** (checked before any
pick). The source is local feat/lane2i (3235776e), cut from 2caa3936, which is the merge base with feat.

- The 13 listed commits were picked in order, without `-x`. No `git add -A`; the only staging was the `git mv` of the migration.
- 9e050c01..HEAD: 17 files, +692 −84. It touches nothing under `.superpowers/` or `.claude/`, nor `supabase/config.toml` or
  `tests/unit/scripts/demo-safety.test.ts` (both still skip-worktree, unchanged). The untracked `design/built/33/` folder was left alone.
- No subagents, no cross-session messages. Only feat/lane2j was pushed.

## 1. Commit map (on 9e050c01)

| New | From | Subject (short) | patch-id |
|---|---|---|---|
| 4620695f | 54b4e3a0 | fix(payments): a coupon whose answer was lost is found and kept … (C91) | same |
| 6314abe6 | 75986af6 | feat(db): coupon uses counted in the database …; a partial index for the estimate sweep (C92, C98) | differs only by the re-stamped migration path; same without `supabase/migrations` (7dd7b460…) |
| 1c3ba857 | 10c1fac0 | fix(payments): a draft on a default provider that is not connected names the provider … (C88) | same |
| 854d82e2 | 496a16ee | feat(payments): an estimate is copied into a new draft estimate, and an open one is extended … (C97) | same |
| c008b6b1 | 335ec29e | feat(payments): the invoice editor's heading names the customer, and the total stays in view … (C89) | differs: the deal page is at its route-group path `(deal)/page.tsx` on feat, and the contact page's context lines moved (Task 99). The added lines are the same (see 4) |
| 0c7b0cf4 | 3c3f75c3 | fix(payments): a coupon use is freed only when the invoice went without that coupon … (I-1, I-2, M-4) | same |
| de5d89cd | bb52e45f | fix(payments): a send claims the draft and works from the row it claimed, Manual too … (M-5, EN250) | same |
| b06cea32 | b5d53088 | fix(payments): the not-connected words say an owner or admin can fix it … (M-2, M-3) | same |
| 616590c2 | d0f2fd88 | test(payments): an estimate swept or answered while it is being extended keeps its day (M-1) | same |
| 4abec2fa | 6149fabd | fix(payments): the invoice editor's scroll padding keeps a focused field clear of the pinned total (M-6) | same |
| c775580c | 33310e1e | test(payments): the repeat test waits for the editor's options before choosing Repeat (C99) | same |
| 5e5fca99 | baa54628 | fix(payments): a failed coupon check leaves the coupon off on the same draft again … (R-4) | same |
| **d077a605** | 3235776e | test(payments): two sends of one draft at once: the second finds it claimed … (R-1) | same |

Each new commit carries exactly one `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` line (from the source). Author and author
dates are the source's.

Checks at HEAD:
- Of the 17 paths lane 2 changed (2caa3936..feat/lane2i), 13 are byte-identical to feat/lane2i. The 4 that differ: the re-stamped
  migration (same blob under its new name), the deal page (moved to `(deal)/page.tsx`), the contact page and `database.types.ts` (both
  sides changed them).
- Of the 108 paths feat changed (2caa3936..9e050c01), 105 are byte-identical to 9e050c01. The 3 that differ are the contact page, the
  `(deal)` page and `database.types.ts`.
- The old deal path `opportunities/[opportunityId]/page.tsx` does not exist at HEAD (no file re-created beside the route group).

## 2. Stamp check

Feat's newest migration before the merge: `20261016161240_clients_with_contacts` (Merge 99). Lane 2's
`20261016151735_invoice_carries.sql` sorted before it (and before 161204_app_shell), so it was re-stamped.

- `npx supabase migration new invoice_carries` made `20261016175539_invoice_carries.sql` (0 bytes). The empty file was removed, the old
  file moved onto the new name with `git mv`, and the cherry-pick that brought it in (75986af6's copy, now 6314abe6) was amended with
  `git commit --amend --no-edit`. That was done before the next pick, so no commit holds the old stamp.

| Old (lane 2) | New (feat/lane2j) | Blob (old = new = `git hash-object` of the working file) | Bytes | sha256 |
|---|---|---|---|---|
| 20261016151735_invoice_carries.sql (75986af6) | **20261016175539_invoice_carries.sql** (6314abe6) | 3aa1b5a4a851… | 1490 | a99dbe0663976e35… |

- Byte compare: `git show 75986af6:<old> | cmp - <(git show HEAD:<new>)` equal.
- `git log --name-only 9e050c01..HEAD` finds the old stamp 0 times; `git grep 20261016151735 HEAD` (outside .superpowers) finds nothing.
- `db reset` applied … 20261016150426_engine_fix_round_1 → 20261016161204_app_shell → 20261016161240_clients_with_contacts →
  **20261016175539_invoice_carries**.

## 3. Newest bodies

No clash; no rebuild migration was needed. The migration has exactly two statements of substance:
`create index invoices_estimate_open_idx on public.invoices (client_id, expires_on) where kind = 'estimate' and status = 'open'`, and
`create function public.coupon_uses(bigint)` (plain `create`, a name feat does not have), plus its revoke/grant. It re-creates nothing.

Feat's migrations after 2caa3936 are three: 20261016150426_engine_fix_round_1 (92-8 fix round: `step_runs.tag_when_sent`, a
`signing_requests` index, and `engine_begin`, `engine_finish`, `signing_held_due`, `signing_due_reminders` re-created),
20261016161204_app_shell and 20261016161240_clients_with_contacts (Merge 99, new functions). None of them names `coupon`,
`coupon_redemptions`, `invoices`, `coupon_redeem` or `estimate_expiry_sweep`, nor changes a policy or grant on them. `coupon_uses` reads
`coupon_redemptions` (client_id, invoice_id, coupon_id) and `invoices` (client_id, id, status), unchanged since lane 2's base.

## 4. Conflicts

**No cherry-pick stopped.** Git merged every pick by itself (rename detection carried the C89 deal-page change onto the route-group path).
Three files were changed by both sides; each keeps both. For each, the +/− lines of lane 2's change equal those of HEAD's change from
9e050c01, and the +/− lines of feat's change equal those of HEAD's change from feat/lane2i:

| File | Lane 2 | Feat (after 2caa3936) | At HEAD |
|---|---|---|---|
| `contacts/[contactId]/page.tsx` | `contactName={name}` on InvoiceList (C89) | Task 99: fewer waits in a row | both; `name` is still `contactName(contact)` (line 121) |
| `opportunities/[opportunityId]/page.tsx` → `(deal)/page.tsx` | `contactName={contact ? contactName(contact) : ""}` (C89) | Task 99: moved into the `(deal)` route group, fewer waits | both, at the new path; `contact` and the `contactName` import are still there |
| `src/lib/database.types.ts` | `coupon_uses` | `app_shell`, `clients_with_contacts`, `step_runs.tag_when_sent` | both; `gen:types` gives no diff |

The brief's other likely spots did not conflict:
- **`settings/payments/page.tsx`:** feat did not change it after 2caa3936 (Task 99 added only `layout.tsx` and `loading.tsx` beside it).
  At HEAD the page's existing `Promise.all` holds C92's `rpc("coupon_uses")` as one more parallel read; the coupons select no longer embeds
  `coupon_redemptions(invoices(status))`.
- **Invoice and estimate pages:** feat changed `invoices/page.tsx` and added `invoices/loading.tsx` (Task 99); lane 2 changed neither. The
  invoice components (`invoice-actions`, `invoice-editor`, `invoice-list`, `new-invoice-button`) were changed only by lane 2.
- **e2e helpers:** feat changed `tests/e2e/helpers.ts` (`hydrated()` waits for a loading state to go, `axe()` waits for the title); lane 2
  did not touch it. Lane 2's `invoices.spec.ts` and `estimates.spec.ts` use the new helpers and passed in the full run.
- No new page came from lane 2, so no `loading.tsx` or gate layout was needed. I changed no loading or streaming code.

## 5. Gate (lane-2 stack 563xx, app 3200; every step once, on d077a605; unit and e2e never together)

| Check | Result |
|---|---|
| `npx supabase db reset`, `seed:packs`, `demo:seed` | OK. "Seeded 13 new pack(s); 0 already up to date" |
| test:db | **130 files, 6200 tests, PASS** (Merge 99's 6193 + `invoice_carries.test.sql`'s 7) |
| unit (`npx vitest run`) | **234 files, 5385 tests, all passed** (the what-if load flake did not show) |
| integration (`npm run test:int`, NODE_OPTIONS=--max-old-space-size=4096) | **71 files, 722 tests, all passed** (1100 s) |
| typecheck | First run: 20 errors, all in the generated `.next/dev/types/validator.ts` (TS2307/TS2344 for old page paths such as `contacts/page.js`, `documents/page.js`, from an earlier `next dev` before the route groups). Removed `.next/dev/types` (git-ignored). **Rerun: clean, exit 0.** |
| lint | 0 errors; 2 warnings, both in the ledger mock files `.superpowers/…/design/mock-src/98-batch1.mjs` (`fee`) and `partners.mjs` (`CSS`), as before |
| `npm run build` | compiled; 32/32 static pages |
| gen:types | no diff (`git diff -w` and `git diff --stat` empty; the file was checked out again, nothing committed) |
| `demo:reset`, then FULL e2e (`npx playwright test`) | **390 tests: 390 passed, 0 failed, 0 flaky** (39.8 min) |
| C133: `tests/e2e/loading.spec.ts` alone | **2 passed** (2.1 min), first run |
| `npm run demo:reset` | done at the end |

**CPU load** (Win32_Processor LoadPercentage; lane 1 was busy beside this run):
- full e2e, one sample a minute: 39 samples, **average 87%**, min 59%, max 100%;
- the C133 run alone, one sample each 10 s: 11 samples, **average 75%**, min 44%, max 100%;
- 97% at the start of the e2e step.

The web server logged the usual aborted-request lines (`Error: aborted` / "destination stream errored" / ECONNRESET) and a
`notification-bell.tsx` "could not load the alerts" line during the workflows spec. No test failed on them. The aborted-request lines
match Merge 99's run; I did not check whether the alerts line appeared in earlier runs.

## Release notes for staging (Release 4)

1. **Push the migration after 20261016161240_clients_with_contacts:** `20261016175539_invoice_carries` (index
   `invoices_estimate_open_idx`; function `public.coupon_uses`, security invoker, `search_path ''`, execute for `authenticated` only). No
   pack change, no `seed:packs`, no new environment value.
2. With Merge 99's two (161204_app_shell, 161240_clients_with_contacts) that makes three new migrations after
   20261016150426_engine_fix_round_1, in that order.
3. Members can copy any estimate and extend an open one from its ⋮ menu; the invoice editor names the customer and pins the total on a
   phone; a send claims the draft before it works anything out.

## Concerns

1. **Stale `.next/dev/types`** broke typecheck again here (old route paths from an earlier `next dev`). Clear it on any checkout that ran
   `next dev` on a branch before the route groups.
2. **Carried, not changed by this merge:** C101 (enroll open invoices when the reminder template is turned on) is not built; it waits for
   the engine's next SQL change. C134 (R-2, R-3, R-5 and the unclaimed Manual paths: `sendIssuedInvoice`, `markInvoiceSent`) and C99 (the
   Repeat click under load) stay as ruled. Task 99's staging notes (HS256 signing, §11(h)) stand.
3. C133 passed here at 75% to 87% average CPU; it is still CPU-sensitive and still belongs to 92-12.

## Final message

Status: DONE

feat/lane2j = 9e050c01 + 4620695f, 6314abe6, 1c3ba857, 854d82e2, c008b6b1, 0c7b0cf4, de5d89cd, b06cea32, 616590c2, 4abec2fa, c775580c,
5e5fca99, **d077a605** (54b4e3a0 … 3235776e, in order), pushed to origin/feat/lane2j. Migration re-stamped to
20261016175539_invoice_carries (byte-identical). No rebuild migration, no conflict stops.

Tests: test:db 6200/130 PASS; unit 5385/5385; integration 722/722 (71 files); typecheck clean (after clearing stale `.next/dev/types`);
lint 0 errors (2 ledger-mock warnings); build OK; gen:types no diff; full e2e 390/390; C133 loading.spec alone 2/2 (CPU avg 75%; full
run avg 87%); demo:reset done.
