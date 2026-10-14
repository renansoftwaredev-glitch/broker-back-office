# Task 96 review: Find your way (lane 2, feat/lane2b fdbc24f..4627f29)

1. **Spec Compliance:** ✅. 96a–96g are built, and acceptance tests 1–8 are covered in code and specs. The deviations listed in the report are judged below. One item is not built: HQ's "4 of 6 clients set up" (carry).
   ⚠️ Not verified by me:
   - No suites were re-run, so the report's counts are unverified (db 5001, unit 4939, int 515, e2e 307/3/23 then per-file reruns green). The report says one full e2e pass after the last spec fixes was not run.
   - Live behaviour was judged from code and screenshots only: palette keyboard use, focus return and axe.
   - Screenshots I did not open: agency-sidebar-hq-mobile, contacts-header-mobile, settings-connections-mobile, long-page-workflows-start-*. The sidebar's full height is confirmed instead by the 4460 px settings-connections-desktop shot.

2. **Strengths.**
   - **palette_search is correct and narrow.** It is SECURITY INVOKER, stable, with `search_path=''`, so the RLS of contacts, opportunities, clients and pipelines decides what is found. Every one of those policies is `client_id = any(private.accessible_client_ids())`, which checks staff assignment and aal2; I confirmed this on the lane-2 DB with pg_policies and pg_get_functiondef.
   - **palette_search's limits and grants.** Text is capped at 100 characters, LIKE metacharacters are escaped, and results are bounded (6 contacts, 5 deals). There is one signature: revoked from public and anon, granted to authenticated. Its pgTAP test covers staff not assigned (0 rows), another agency and aal1.
   - **/api/shell is sound.**
     - POST only (other methods get 405 from Next).
     - It sits behind the proxy's aal2 gate: the matcher does not exclude /api/shell.
     - Same-origin check, 2 KB body cap, zod discriminated union with q 2–100 characters.
     - `Cache-Control: no-store` on every answer.
     - Errors log `{what, code}` only, never the term or a database message, and `dbFailure` gets the code only.
     - Every read is RLS-bound. A client the caller cannot reach gives empty results or a 500 (getClient → notFound), never another client's data.
   - **The search term is never in a URL.** The palette posts it with fetch; the e2e asserts no URL query holds it and that a POST body does.
   - **The menu model is pure** (`src/lib/nav.ts`) and shared by the sidebar, the palette and the tests.
     - Agency admin items appear only at agency level and by role; Incidents is owners only.
     - Plan gating (`clientNav` / `visibleNav`) is unchanged.
     - A unit test walks every `page.tsx` under (app) and asserts a menu home. Another asserts that the settings slugs equal the settings directories (16 pages plus the home = 17).
     - The e2e loops all 16 old settings URLs (200, with the current item marked) on HVAC and funding clients.
   - **Settings role and pack gating matches the old tab row exactly** (Access, Payments, Billing, Plan for admins; Authorizations and Vault log for admins on funding or credit repair; Fees for admins on funding; Registrations for everyone on funding or credit repair).
   - **Getting started is derived from real data.**
     - Business details: the location's phone and address.
     - Contacts: the contact count.
     - Texting and email: the engine's `clientFacts().status`.
     - First workflow: any workflow enabled.
     - "Hide for now" is an httpOnly cookie per client holding the user id, so another user on the same browser still sees the card. The e2e proves both texting moving to done and the hide being per user.
   - **WCAG.**
     - The sidebar is `nav "Main"` with lists named by their group.
     - The palette is a modal `<dialog>` with a combobox, `aria-activedescendant` and a listbox of named groups, plus a status live region. Esc returns focus to where it was or to the visible trigger.
     - Checklist steps carry "Done/Next/To do" words, the progress bar has a value text, and back links' names contain their visible text.
     - Credential forms use native `<details>`.
   - **Visual fidelity to the mocks is high** on Home, the palette and the menu (ratings below). Brand: ink sidebar, Petrona titles, brass current step, no new faces.
   - **Merge with the engine branch is textually clean.** `git merge-tree --write-tree feat/automation-engine 4627f29` and the cherry-pick form (`--merge-base=b4b58ef`) both exit 0 with no conflicted paths.
     - The globals.css hunk (b4b58ef = 61510dc) is identical on both sides.
     - feat changed design.spec.ts in one line only (pack v5), which lane 2's base already has.
     - feat's `/workflows/templates` is a permanentRedirect to `/workflows/new`, so lane 2's "New workflow" and "Choose a workflow" links still land correctly.
     - feat's `?status=attention` filter exists (LIST_STATUSES), and `needsAttention` / `loadWorkflows(clientId)` keep the same signatures on feat.

3. **Issues.**

   **Critical:** none.

   **Important**
   - **I1. `src/components/top-bar.tsx:29-48`: on a phone the client's name truncates to "Nort…".**
     - What: below 768 px the bar holds menu, client name, search icon, Demo data, My tasks, bell and account (screenshots after-home-client-sidebar-mobile, after-settings-home-mobile). The mock (mock-navigation-home-mobile.png) has menu, the full client name and search only.
     - Why: on a phone the switcher is inside the sheet, so this name is the only on-screen sign of which client the page acts on. Staff working several clients can act on the wrong one. The report raised it as a concern.
     - Fix now (small): below md, move My tasks (and the bell, or the account menu) into the sheet, as the mock does, so the name gets the room. Keep the Demo data badge, which is a safety label.

   **Minor**
   - **M1. `src/components/connections-panel.tsx`: Connections is not "one row per provider".**
     - What: only the credential forms (Twilio, Resend, Authorize.net) collapse. Each provider is still a full card with every paragraph, and the page is 4460 px at 1440.
     - Direction §3.5 and build-plan 96f ask for a row (status, what it does, Connect) with the rest on demand. Acceptance 6 (no credential field until Connect) is met.
     - Carry to a polish task: put the billing, "First:" and allowed lines in the same disclosure.
   - **M2. `src/components/app-sidebar.tsx:43-60`: the Workflows count is re-read on every page change inside a client.**
     - What: the key is `${id} ${pathname}`. `/api/shell` "attention" runs the whole `loadWorkflows`, about 10 queries including every current version's definition and the 6 reads of `clientFacts`.
     - Carry: key on the client, refetch only after leaving a workflows page, or add a count-only read.
   - **M3. `src/components/command-palette.tsx:105-113`: a client's workflow list is fetched once per client for the whole session.**
     - What: `workflowsAsked` is never reset on close. The report says "once per open". A workflow made or renamed afterwards is missing from the palette until a full reload.
     - Fix now: reset `workflowsAsked.current = null` in `onClose`.
   - **M4. Wording left over from the "GHL" tab.**
     - What: the tab is now "GoHighLevel" under Import and sync, but these strings still say "GHL":
       - `settings/layout.tsx:17` ("start or cancel a GHL sync");
       - `src/lib/connectors/ghl-sms/spec.ts:14,25,30` ("Settings → GHL", shown on the GoHighLevel texting card in the connections screenshot).
     - Fix now (one word per thing, §3.6): "GoHighLevel sync", "Settings → GoHighLevel". Update any spec that asserts them.
   - **M5. `src/components/command-palette.tsx:131`: `pageEntries({ admin: offer, … })` uses "owner or admin somewhere", not on this client's agency.**
     - What: the server uses `canManageBilling(roles, client.agency_id)`. A member who is an admin in another agency would see Access, Billing and Plan entries here; the page itself stays read-only, so this is cosmetic.
     - Carry: pass the per-agency flag in `SidebarClient`.
   - **M6. Contacts and deals come back newest first, not best match first.**
     - What: the RPC orders by `id desc`, and remote entries are not ranked like the local ones. "mar" puts Margaret Navarro above Marcus Lindqvist, unlike the mock, and Enter opens the first.
     - Carry: rank the remote entries in the browser with `rank()`, or order prefix matches first in SQL.
   - **M7. `src/components/home-panels.tsx:17`: "Deals waiting on you" counts open deals you own, but links to the unfiltered deal list.**
     - Carry: link with an owner filter when the board has one, or rename the line.
   - **M8. Once hidden, Getting started has no way back.**
     - What: the cookie lasts 90 days and "Where things are" hides with the card. "Hide for now" implies it returns.
     - Carry: a "Show Getting started" link (Home or the palette) that clears the cookie.
   - **M9. `src/lib/home/load.ts:21-27`: the same data is read twice.**
     - What: workflows are read twice (a direct select and `loadWorkflows`), and `clientFacts` twice (directly and inside `loadWorkflows`).
     - Carry: take `enabled` and `key` from one read.
   - **M10. `src/components/command-palette.tsx:232`: the full-screen palette's only close control reads "Esc" on a phone, and is 32 px.**
     - Fix now or carry: show "Close" below md, at a 44 px target (direction §6: 44 px on mobile bars).
   - **M11. `tests/e2e/workflows.spec.ts:103` (feat :136): `Main → link "Workflows", exact` breaks whenever the client has workflows needing attention.**
     - What: the count then joins the link's name ("Workflows (1 need attention)"), and it arrives asynchronously. It passes today because the test client starts with 0.
     - Carry: match `/^Workflows/`.
   - **M12. HQ's "4 of 6 clients set up" (direction §3.2) is not built.**
     - The reason is accepted: it needs a cross-client read.
     - Carry: a task with a small security-invoker function.

   **Deviations (judged)**
   - Accepted:
     - 1: Key numbers kept, not the mock's three tiles.
     - 2: no first name, because no name is stored.
     - 3: Funding group after Home, per Funding Task 29 / §9.3.
     - 4: Approvals kept under Automate; it has a count and approvals.spec relies on it.
     - 5: no "New invoice", because there is no standalone route.
     - 7: settings words.
     - 8: own checklist sentences, which avoid claiming hours that are not stored.
     - 9: the Deals intro; the board does support drag.
   - Deviation 6 (HQ "x of y clients set up") is carried as M12.

   **Visual fidelity (screenshots opened)**

   | Screenshot | Rating | Notes |
   |---|---|---|
   | after-home-client-sidebar-desktop | 9/10 | Matches the mock: header, checklist with brass current step, Today, Where things are. The Key numbers row differs (accepted). |
   | after-home-client-sidebar-mobile | 7/10 | The card stack matches. The top bar is crowded (I1). |
   | after-palette-desktop | 9/10 | Groups, details and footer match. Result order differs (M6). |
   | after-palette-mobile | 9/10 | Full screen. The "/" hint is hidden with the footer below md. |
   | after-mobile-menu-mobile | 9/10 | Groups, count, pinned Settings and Agency HQ. |
   | after-agency-sidebar-hq-desktop | 9/10 | Agency tree by role (admin, no Incidents). "Get the agency ready" is consistent with the client card. |
   | after-settings-home-desktop and after-settings-home-mobile | 9/10 | Seven groups, with one sentence per page. There is no mock; it follows §3.5. |
   | after-settings-connections-desktop | 6/10 | Left sub-menu and chips are good. Not rows (M1). The ink sidebar does reach the bottom of a 4460 px page. |
   | after-contacts-header-desktop | 9/10 | h1, intro, actions on the right. |

   The black "N" circle in the screenshots is Next's dev indicator, not the app.

   **Merge notes for the controller**
   - When bringing lane 2 onto feat, skip b4b58ef (or let it go empty).
   - No textual conflicts are expected in design.spec.ts, globals.css or the workflows page.
   - Follow-ups for Task 95-3:
     - `PageHeader` on the workflows pages;
     - point the palette's "New workflow" and the checklist's "Choose a workflow" at `/workflows/new` (today they redirect through `/workflows/templates`);
     - M11.
   - Re-stamp `20261014135500_palette_search.sql` if lane 1 adds a later migration first.

4. **Assessment**
   **Task quality:** Needs fixes
   **Reasoning:** The security of palette_search and /api/shell, the menu model, the old-URL coverage and Getting started are sound and well tested. The phone top bar hides which client a page acts on (I1); fix it with the small items M3, M4 and M10. The rest can carry.
