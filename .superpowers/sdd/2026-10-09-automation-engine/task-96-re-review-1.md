# Task 96 re-review 1: fix rounds 1 and 1b (lane 2, feat/lane2b 4627f29..f646a5c4)

Scope: Ruling EN204 (I1, M2–M10) and Ruling EN205 (the count uses exactly the list's "Needs attention" rule). M1, M11 and M12 are carried. Read-only. No suites re-run; I made two read-only checks against the lane-2 database (56322).

### Finding Verdicts

- **I1: phone top bar. ADDRESSED.**
  - Below 768 px the bar now holds the menu button, the client's full name, Find anything and Demo data.
    - The name wraps instead of truncating: `data-slot="bar-client"` with `[overflow-wrap:anywhere]`, `src/components/top-bar.tsx:33`.
    - The header is `min-h-16 py-2`, `top-bar.tsx:31`.
  - My tasks, the bell and the account menu render only when `wide` (`top-bar.tsx:37-43`). Below 768 px they render in the sheet's footer (`top-bar.tsx:143-150`), and their popups open inside the sheet through the new `container` prop:
    - `src/components/ui/popover.tsx:21,29`;
    - `notification-bell.tsx:59,120`;
    - `top-bar.tsx:201`.
  - Screenshots after-home-client-sidebar-mobile and after-mobile-menu-mobile (13:04) show "Northside Heating & Air (Demo)" in full on two lines, with My tasks, the bell and the account in the sheet.
  - The new e2e test at 390 px checks the name is never cut (scrollWidth ≤ clientWidth), checks the three items are in the sheet and not the bar, opens the account menu in the sheet, and runs axe (`tests/e2e/navigation.spec.ts`, the "at 390 px …" test).
- **M2: count-only read. ADDRESSED (via EN205).**
  - The sidebar count is now POST /api/shell → `countNeedsAttention` (`src/lib/shell-reads.ts:23-26`).
  - It reads workflows (id, enabled, current_version_id) and `workflow_run_counts`. It reads versions, drafts and `clientFacts` only when a workflow that is on and has no failed runs needs judging (`src/lib/automation/attention.ts:21-41`).
  - The fetch is still keyed on the pathname (`app-sidebar.tsx:46`), but it is now cheap; accepted.
- **M3: palette workflows go stale. ADDRESSED.** `workflowsAsked.current = null` in `onClose`, `src/components/command-palette.tsx:217`.
- **M4: "GHL" on screen. ADDRESSED.**
  - Strings changed:
    - the settings note, `settings/layout.tsx:17`;
    - "Settings → GoHighLevel" in `src/lib/connectors/ghl-sms/spec.ts:14,25,30`;
    - the GoHighLevel page title, the Sync page, `ghl-connection.tsx`, `sync-start.tsx` and `actions/ghl.ts`;
    - the audit label text;
    - the sync and record errors in `src/lib/sync/*` and `src/lib/ghl/*`.
  - Identifiers are unchanged: the `GHL_*` keys, the audit key `"ghl.connection_saved"` (`src/lib/audit/labels.ts`), routes `/settings/ghl`, `provider "ghl"`, and the class names `GhlAuthError`, `GhlRateLimitError`, `GhlRequestError`.
  - I grepped `src` for "GHL" inside string literals (outside `GHL_` names and comments): no hits left.
  - `NO_ANSWER_IN_TIME` (`src/lib/sync/export-common.ts:63`) and "invalid … cursor" are only written as messages, never compared with stored text (`export.ts:106`, `import.ts:104`), so older stored job errors are not misread.
- **M5: palette admin pages for other agencies. ADDRESSED.**
  - `SidebarClient.admin` is `canManageBilling(roles, agency_id)` per client (`src/app/(app)/layout.tsx:47-51`). `getClients` already selects `agency_id` (`src/lib/data/load.ts:87`).
  - The palette passes `admin: client?.admin === true` (`command-palette.tsx:137`).
  - Unit test: `tests/unit/app-layout.test.ts`, "each client says whether the user is an owner or admin of that client's own agency".
- **M6: best match first. ADDRESSED.**
  - The new migration `supabase/migrations/20261014160620_palette_search_best_first.sql` sorts by: exact match first, then prefix, then contains; ties by name, then newest.
  - The final `order by part, place` keeps contacts first, then deals, each in rank order.
  - Three pgTAP cases were added (`supabase/tests/palette_search.test.sql`, plan 16 → 19).
  - The client keeps the server's order (`groupEntries` filters without re-sorting).
- **M7: deals link. ADDRESSED.**
  - Today's link goes to `/pipelines?mine=1` (`src/components/home-panels.tsx:17`).
  - With `mine`, the page reads `owner_user_id = getUserId()` (the session), `status = 'open'` and `client_id` = the route's client, through the member's RLS (`src/app/(app)/clients/[clientId]/pipelines/page.tsx:33-47`). This is the same set Home counts (`src/lib/home/load.ts:23`).
  - The page shows "Your open deals, in every pipeline. Show every deal" and its own empty state (see after-deals-mine-desktop).
- **M8: hidden checklist cannot come back. ADDRESSED.**
  - "Show the checklist" appears while the card is hidden and not complete (`src/app/(app)/clients/[clientId]/page.tsx:47-48`).
  - `showGettingStarted` deletes the cookie (`src/lib/actions/shell.ts:29-36`).
  - Focus goes to `#main` before the refresh (`src/components/getting-started.tsx:113-134`).
  - The e2e test brings the card back in the same browser that hid it.
- **M9: Home reads twice. ADDRESSED (mostly).**
  - `loadWorkflows` is gone from Home, and `clientFacts` is read once and passed to `countNeedsAttention` (`src/lib/home/load.ts:19-42`).
  - Leftover: Home still makes two light reads of `workflows` (its own select of id, key, name, enabled, and the one inside `countNeedsAttention`).
  - The count is awaited after the `Promise.all`, so it adds one serial round trip. Not worth another round.
- **M10: palette close control on a phone. ADDRESSED.**
  - It shows "Close" below md and the Esc key from md, at `h-11` (44 px) (`command-palette.tsx:250-258`).
  - Its name is "Close (Esc)", which contains the visible words.
  - The e2e test checks it is at least 44 px tall and reads "Close".
- **EN205: badge and Home use the list's rule. ADDRESSED.**
  - `countNeedsAttention` calls list-filter's own `needsAttention` (`attention.ts:44-46`).
  - Each input is built as `loadWorkflows` builds the row (lane 2 `src/lib/automation/load.ts:134-149`):
    - `failed` from `workflow_run_counts`;
    - `needs` from `workflowNeeds(def, { ...status, gaps: placeholderGaps(def, context) })`;
    - the definition is the live version, else the draft;
    - parse failure → `[]`;
    - trashed workflows are excluded.
  - It skips the needs only for workflows the rule would not ask about (off, or already failed), so the result is the same.
  - The one documented difference: an unreadable `current_version_id` makes the list fall back to the draft, while the count gives no needs. Under RLS both tables use the same client check, so it is acceptable.
  - The rule is the same on feat: `needsAttention` is unchanged and feat's `load.ts:147,159,161` builds `failed`, `needs` and the definition identically. feat's list-filter change only affects the "off" status, not "attention".
  - Home's Today line links back to `?status=attention` (`home-panels.tsx:19`).
  - Unit test: `tests/unit/automation/attention.test.ts` compares the result against `filterWorkflows(loadWorkflows(), { status: "attention" })`.

### New Breakage in the Fix Diff

- **palette_search: none found.**
  - The migration is `create or replace` from the newest body (20261014135500): the same signature `(text, bigint)` and the same return table. The search predicates are unchanged; only `fit`, the ORDER BY and the `ranked` CTE are new.
  - It is still `security invoker`, stable, with `set search_path = ''`, and the revoke and grant are restated.
  - Lane-2 database: `pg_proc` has exactly one `palette_search` (n = 1). It is invoker, its source holds the ranking, and its ACL is `postgres=X, authenticated=X` (no anon, no public).
  - The limits (6 contacts, 5 deals) are unchanged.
- **`?mine=1`: scoped to the viewer and RLS.**
  - The owner comes from the session (`getUserId`), never from the address.
  - The page answers only `mine === "1"`.
  - The stages read in mine mode takes every stage of the route's client only (`.eq("client_id", clientId)`), and RLS still applies.
- **countNeedsAttention: no new access path.** It uses the caller's supabase (the route goes through `begin`, so a session is required) and RLS-bound tables and RPCs only.
- **GHL wording: codes and identifiers intact** (see M4). The integration, unit and e2e expectations were updated to the new text.
- **Merge with the engine branch.** `git merge-tree --write-tree --name-only feat/automation-engine f646a5c4` exits 0 with no conflicted paths.
  - feat's newest migration (20261014131506) sorts before both palette_search migrations, so no re-stamp is needed yet.
  - The only "GHL/GoHighLevel" checks feat added are bans on those words in template and picker text, which these changes do not touch.
- **Minor (new; can carry): phone bar before hydration.**
  - `useWide`'s server snapshot is `true`, so the server HTML on a phone draws My tasks, the bell and the account in the bar until hydration. That is the I1 crowding for a moment.
  - The bell then mounts in the bar and again in the sheet, which likely means two alert reads at load.
  - Fix when convenient: also give the wide group `max-md:hidden` so the server HTML is right at 390 px.
- **Nit:** `pipelines/page.tsx:114` puts `role="status"` on a static sentence. It is announced on load in some screen readers. A plain `<p>` is enough.

### Out-of-Scope Observations

- On a phone the unread alerts count is now visible only inside the sheet: the bar shows no dot. The mock and EN204 chose this. A dot on the menu button would keep the signal, if Renan wants it.
- Carried as ruled:
  - M1 → Settings polish: Connections is still cards.
  - M11 → 95-3: workflows.spec's exact "Workflows" link name, plus the workflows page header and links.
  - M12 → Task 92: HQ's "x of y clients set up".
- I did not check the screenshots for the 1b count: they date from 13:04, before f646a5c4.

### Verdict

**Approved.** I1, M2–M10 and EN205 are addressed, with file:line evidence above. palette_search is a clean re-create (one function, invoker, grants restated). `?mine=1` is scoped to the session user under RLS. `countNeedsAttention` applies the list's own rule to rows built the list's way, and that rule is unchanged on feat. The GHL wording changed only on-screen text. The new pre-hydration phone-bar flash and the `role="status"` nit are Minor and can carry.
