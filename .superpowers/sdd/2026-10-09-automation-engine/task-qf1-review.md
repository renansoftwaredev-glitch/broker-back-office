VERDICT: CHANGES REQUIRED

(Fresh reviewer, 2026-11-11, diff 90c021c8..1e7cf7d4 on lane 2 feat/lane2-qa1-r1.)

Two Important findings block the merge, and both are small: one menu label and one colour token. Of the 13 items, 12 are fully met and A12 is partly met. Typecheck is clean, and the four touched unit files pass (85 of 85). I found no security or privacy problem.

## Findings

### Critical

None.

### Important

**I1. A12 is only partly met: the Payment providers page does not start with its menu name.**
- **Where:** `src/lib/nav.ts:225` (menu label "Payment providers"), `src/app/(app)/clients/[clientId]/settings/payments/page.tsx:48` (`title="Payment settings"`), `src/components/page-header.tsx:51-55` (the `title` override).
- **What is wrong:** A12's own rule is "every settings page starts with its menu name as its heading". This is the only page where the heading and the menu disagree.
- **Failure case:** at 390 the side menu folds into "All settings". A user taps "Payment providers" and lands on a page headed "Payment settings". That is the "which page am I on?" confusion A12 was raised to remove. Find anything also lists the page as "Payment providers".
- **Fix:** rename the menu item to "Payment settings" in `nav.ts:225`. The page holds invoice defaults, coupons, late fees, tax rates and saved items, not only providers, so this is the better name. Then:
  - remove the `title` prop from `SettingsHead`, its doc comment and its use at `payments/page.tsx:48`, since it is no longer needed;
  - change the two link names in `tests/e2e/payments.spec.ts:103` and `:117`.
- **If `nav.ts` counts as a lane 1 file,** the fallback is to drop the override so the heading reads "Payment providers", and change the A12 row in `navigation.spec.ts:183` to match.

**I2. The menu's new scrollbar thumb cannot be seen, so menu items below the fold are hidden with no visible cue.**
- **Where:** `src/components/app-sidebar.tsx:125`, `[scrollbar-color:var(--sidebar-border)_transparent]`.
- **What is wrong:** the `--sidebar-border` token measures about 1.3:1 against the ink, in light (oklch 0.30 on 0.205) and in dark (0.24 on 0.135).
  - The scrollbar is now styled by the page, not the browser, so WCAG 1.4.11 applies and asks for 3:1.
  - Before this change the default scrollbar was plainly visible. This is a regression in finding menu items.
- **Failure case:** see `after-g19-rail-scrolled-to-end-1024x768-1024.png`. In the 1024×768 rail on the funding client, the list stops exactly at Reviews, and no thumb is visible. Workflows, Approvals, Win-back, Payments and Documents sit below it with no visible sign that they exist. The same holds at 1366×768 in the full-width menu (`after-g3-pinned-top-1366x768-1366.png`).
- **Fix:** use `[scrollbar-color:var(--sidebar-muted)_transparent]`. That is still one of the sidebar's own colours, as G19 asks, and it is about 6.7:1 in light and 6.9:1 in dark. The G19 test (`not.toBe("auto")`) still holds.

### Minor (not blocking)

**M1. An owner opening a deleted client is told to ask an owner for access.**
- **Where:** `src/components/not-found-content.tsx:20`.
- **What is wrong:** a client moved to Deleted is hidden from every member, owners included (the deleted-clients migration hides it at `private.client_ids_of`). So its id is missing from the list.
- **Failure case:** an owner deletes Smith Heating, then opens an old task or email link to it. The page says "You do not have access to this client. Ask an owner or admin of your agency to give you access." That is wrong for the one person who can restore it.
- **Fix:** one string, still with no oracle about which clients exist: "You do not have access to this client, or it was deleted. Ask an owner or admin of your agency." Update `tests/e2e/navigation.spec.ts:87` to match.

**M2. When the shell read fails, every client page now shows the agency menu.**
- **Where:** `src/components/app-sidebar.tsx:86-88` together with `src/app/(app)/layout.tsx:25` (`shell?.clients ?? []`).
- **What is wrong:** a failed `app_shell` read hands the sidebar an empty list. `readFor.id` equals the address's client, so `menuClientId` treats it as "no access".
- **Failure case:** during a database blip on `/clients/1/contacts`, the page still renders (its own reads fall back), but the sidebar shows HQ and Clients and the switcher says "Choose a client". No retry refresh happens, so the user cannot reach Deals or Calendar from the menu.
  - Before this change, that case kept the client's core menu and asked for one refresh.
- **Fix:** have the layout pass that the list is unknown, for example `clients={shell ? sidebarClients : null}` or a `listed` flag. Then `menuClientId` keeps the address's client when the list is unknown, the same way `NotFoundContent` already handles `null`.

**M3. Two narrow paths still draw a dead client menu.** Both can be carried to a later round.
- **(a) A client deleted while someone is inside it.** The stale list still holds the client, so no refresh happens, and its 12 links stay while each page shows the in-shell 404.
- **(b) A second in-app visit to the same client the user cannot see, after any layout refresh in between.** `refreshedFor` (line 97) blocks the refresh, and `readFor.id` points at the other address. The fix for (b): remove the `refreshedFor.has(named)` guard, or clear the set when `clients` changes. The `readFor.id === named` check already stops a refresh loop.
- **Where:** `src/components/app-sidebar.tsx:41`, `:97`.

**M4. Names with no letter now give an empty monogram tile.**
- **Where:** `src/components/app-sidebar.tsx:168`.
- **What is wrong:** `monogram("360")` and `monogram("24/7")` return "", so the switcher tile is blank. Before, the tile showed "3" or "2".
- **Fix:** `{(name && monogram(name)) || <Building2 className="size-5" />}`. The top bar already falls back to "?".

## The 13 items

**Partly met:** A12 (I1).

**Met:**
- **G1.** The agency menu shows for a client the user cannot see, both on a page load and after the one refresh. The no-access sentence says who to ask. The edges are in M1 to M3.
- **G2.** Both not-found pages are right in light and dark. The public token pages keep their own. I read `not-found.md` (Next 16.4.2): a segment without its own `not-found.js` takes its parent's, which is why `/partners/<unknown>` renders inside the always-light public wrapper.
- **G19.** `relative` sits on the scroller. The strip assertion would catch the 216 px strip: at 1366×768 the page's bottom is at 768 and the aside's at 552.
- **G3, G20, C22, A20, A25, G4, G5, G24, G25.**

## Tests

- Each new e2e check reads the real behaviour, and the report's red runs line up with what the code does. No sleeps.
- All in-page measurements run after `goto` plus `hydrated`, and the app has no smooth scrolling. The G1, G3/G19 and G20 measurements are deterministic.
- Weak points, none blocking:
  - The `/b/t/` check at 390 passes on the base code (report concern 6).
  - G1's in-app step uses `window.next.router`, which Next does not document. It works on 16.4.2 but may break on an upgrade.
  - G5 needs the test browser's time zone to be in Node's list. That holds on this machine; it may not on a CI box set to an alias such as `Etc/UTC`.
- The unit tests for `menuClientId`, `zoneChoices` and `monogram` are real checks. The `shell.test.ts:6` fixture still says "HVAC pack v1". It is harmless.

## Security and privacy

- The no-access page gives the same sentence and the same 404 for a client the user cannot see, a deleted client and a client that does not exist. It is no oracle.
- `NotFoundContent` receives only the ids of clients the user can already see, and the sidebar already ships those ids.
- The in-shell not-found reads clients through `fromShell`. On a full load that is the shell's existing read. After an in-app move it is one extra read of the same RLS rows the shell reads; only the ids leave the server.
- The sidebar no longer asks `/api/shell` for counts of a client the user cannot see.

## Scope

- The new top border on the icon rail's pinned block is harmless. It is the same `border-t` and `pt-4` the rail already draws between groups.
- Also outside the brief and harmless:
  - `min-h-6` in `statuses.tsx`, the same fix as A25.
  - The `/b/pay` page also gets the wrapping Call button, the same component.
  - The comment change in `top-bar.tsx`.
  - The 404 wording in 13 specs, which G2 forces.
- The deleted `globals.css` rule is safe: every `data-pinned-bar` use is under the `(app)` `<main>`.

## Report concerns

1. **1a (browser zone, since agencies have no zone):** fine as is. G5 itself offers "or the browser's".
2. **1b (monogram past punctuation, "TD"):** fine as is. It matches the brief's example. See M4 for names with no letter.
3. **1c ("Payment settings" heading, "Payment providers" menu):** fix now. It breaks A12's own rule (I1).
4. **2 ("Choose a time zone" from the form, not the action):** fine as is. No server action changed.
5. **3 (an unmatched app path gets the root page, with no shell and no link back):** carry. It is a routing change, and the old framework 404 had no shell either.
6. **4 (in-shell 404s under a loading state answer 200):** fine as is. That is framework behaviour, and the robots noindex stays.
7. **5 (rail border, and the 1.3:1 thumb):** the border is fine as is. The thumb must be fixed now (I2).
8. **6 (G19 strip assertion only seen green; `/b/t/` passes on base):** fine as is. The assertion would catch the measured strip, and `/b/t/` shares the CallButton the other two checks prove.
9. **7 (same sentence for a client that does not exist):** fine as is, since it is no oracle. The wording for deleted clients is M1, which can go in the same fix round.
10. **8 (seven F1-11 screenshots moved to `f1-11-lane2-untracked/`):** fine as is. Nothing was deleted; keep that folder out of commits.
11. **9 (lock held about 1 h 50 min during a game):** fine as is. It is a process note with no code effect.

## What I checked

- The whole source and test diff `90c021c8..1e7cf7d4`, the brief, the report, and the QA-1 findings for all 13 items.
- Next's `not-found.md`.
- The surrounding code: `getClients`/`fromShell`, the `(app)`, root, `(public)`, `/b` and `/partners` layouts, `DataList`, `SelectField`, `nav.ts`, every `data-pinned-bar` use, every caller of `createClientInUi`, the deleted-clients migration, and the sidebar colour tokens.
- `npx tsc --noEmit` is clean.
- `npx vitest run` on `shell`, `time`, `palette` and `app-layout`: 85 passed. The working tree was unchanged afterwards.
- Screenshots: G1 at 1440, G2 dark at 390, the root not-found, G3 at 1366×768, the G19 rail at 1024×768, A12 payments at 390, A20 at 390, C22 at 390.

## What I did not check

- **E2E and build:** I ran no Playwright, per the lock rule, and no `next build`. The root not-found and the async in-shell not-found are verified only under `next dev`, through the implementer's runs.
- **Gate claims:** I did not run the whole unit suite or lint, and I did not re-verify the reported gate numbers or the `demo:seed` runs.
- **Early time-zone pick:** I could not confirm how React 19 handles a zone picked before hydration on the now-controlled select. An early pick could be overwritten by the browser's zone.
- **Vault log at 768 to 1279:** I did not check it for a sideways scroller, since axe ran only at 390 and 1440.
- **Screen readers and other screenshots:** I listened to no screen-reader output, and I did not open the remaining before and after shots.
