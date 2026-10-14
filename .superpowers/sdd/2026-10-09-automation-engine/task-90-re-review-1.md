# Task 90 re-review 1: fix round 1 (EN196)

Fix diff 3dd141d..c655f43, read once. Reviewer checked these outside it: the newest `private.require_client_admin` and `private.is_client_admin` (20261009064258), `private.admin_client_ids` (20261012170749, which leaves out deleted clients), and `pack_key` on loadHq's client rows (src/lib/hq/load.ts:39). Function bodies were compared with diff. No tests were run, and the report's counts (pgTAP 4929/99, unit 4791/195, int 500/51, e2e 15) are unverified.

### Finding Verdicts

- **M1 (Texas `applies_to`): ADDRESSED.**
  - src/lib/funding/state-rules.json:172 sets `applies_to` "Only for businesses that broker sales-based financing, such as merchant cash advances."
  - The seed row is updated in 20261014115057_state_deadline_skips.sql:12–13, by a new migration, not an edit.
  - The research words "Sales-based financing only (MCA-style)" are pinned in tests/unit/funding/deadlines.test.ts:31–32, and pgTAP checks the stored row.
- **"Does not apply" (skip and undo, EN196): ADDRESSED.**
  - Table `private.state_deadline_skips` (migration :21–31) is keyed by client, state and kind. It records who (`skipped_by` from `auth.uid()`) and when. Its FK goes to `private.state_deadlines`, and it has no API grant.
  - Write: `public.state_deadline_skip` (:35–54).
  - Read: `public.state_deadlines_skipped` (:59–72).
  - Effect: `state_deadlines_open` has one added `not exists` (:96), so a skipped deadline gets no line, no alert and no task (pgTAP: "a skipped deadline gets no alert", "and no task", and Undo brings both back).
  - UI: src/components/funding/deadlines.tsx shows "Does not apply" and a "Not applying" list with "Undo", only when `canMark`.
  - Server action: src/lib/actions/rules.ts `setDeadlineSkip` runs requireFundingClient, then requireClientAdmin, then the RPC.
  - e2e: skipping California writes no CA registration, and Undo brings the line back.
- **M2 (region and status survive the last action): ADDRESSED.**
  - src/app/(app)/hq/page.tsx keeps the region mounted while `clients.some(c => c.pack_key === "funding")`, so it shows "Nothing due." with its status.
  - deadlines.tsx moves focus to the `h2` (tabIndex -1, through a ref) after each action, before `router.refresh()`.
  - e2e asserts `toBeFocused()` after "Mark as done" and after "Does not apply", plus axe.
- **M3 (platform-wide computation): ADDRESSED as a ponytail note**, as ruled.
  - The `ponytail:` comment in `public.state_deadlines_due` (migration :105–106) names the ceiling and the upgrade.
  - The body is otherwise the same as 20261014113056, and its grants are restated (:110–111).
- **M4 (`every_year` must be a real date): ADDRESSED.**
  - zod (src/lib/funding/deadlines.ts:14–21) uses `^\d\d-\d\d$` plus a 2001 round-trip, so it refuses 02-29, 02-30, 02-31, 04-31, 00-10 and 12-00.
  - The table check (migration :15–17) has the month-length regex. Its 31-day months (01, 03, 05, 07, 08, 10, 12), 30-day months (04, 06, 09, 11) and Feb 01–28 are correct.
  - Unit cases and pgTAP cover 02-29 and 04-31 (23514).
- **M5 (`\s` in the manifest test): ADDRESSED.** tests/unit/design/manifest.test.ts:9 now uses `String.raw`.
- **M6 (stale header comment): ADDRESSED.** src/lib/funding/deadlines.ts:2–4 now names `private.state_deadlines` and the hourly `private.state_deadline_alerts`.

### New Breakage in the Fix Diff

None found. The requested checks:

- **Skip RPC guards:**
  - `perform private.require_client_admin(p_client_id)` is the first statement (:39). It calls `require_client_access`, which needs aal2 and raises 42501, then `is_client_admin` (`admin_client_ids`, which leaves out deleted clients), which raises CR007 for staff.
  - It refuses a client not on the funding pack, an unknown state or kind, or a null `p_skip`, with 22023 (:40–44). pgTAP covers staff CR007, aal1 42501, P 22023 and NY 22023.
  - It is a definer with `search_path=''`. Execute is revoked from public, anon, authenticated and service_role, then granted to authenticated only.
  - `return found` reports a real change: a repeat skip returns false, per pgTAP.
- **It never writes a registration:** the body touches only `private.state_deadline_skips`. pgTAP shows the TX registration unchanged, and e2e finds no CA row.
- **`state_deadlines_open`:** re-created from the newest body (20261014113056). The diff shows only the one added `not exists` line. It keeps the same signature (bigint, date), so there is no overload. Execute is revoked from every API role.
- **`state_deadlines_due`:** the same signature, so no overload. It is still a definer filtered by `accessible_client_ids`, and its grants are restated.
- **The skipped list is filtered to reachable clients:** `c.id = any (array(select private.accessible_client_ids()))` and `deleted_at is null` (:69–70). pgTAP shows staff of A see it and agency 2 does not. Agency HQ shows Undo only for `canManageBilling(roles, r.agency_id)`, and Funding HQ only for `powers.admin`.
- **The alerts job** reads `state_deadlines_open`, so skips apply to it with no change to its body.
- **The ActionButton refactor** keeps `method="post"`, an aria-label that starts with the visible label (2.5.3), FormError tied by aria-describedby, and ids unique per action and line.

### Out-of-Scope Observations

- **Skipping does not close an open task (the implementer's own concern).** A task made before a deadline is skipped stays open. Carry: close or cancel the `deadline:<state>:<kind>:*` task when skipping. Low impact.
- **`state_deadlines_skipped` does not filter on `pack_key`.** If a client later leaves the funding pack, its skips still list on Agency HQ. This is cosmetic, and `state_deadline_skip` itself refuses non-funding clients.
- **"Does not apply" is offered on held-registration renewals too** (VA, CT, MO `if_registered`). It is harmless, but a renewal of a registration the client holds always applies. A later task could hide the button for `if_registered` lines.
- **The skip list shows no name for who skipped.** `skipped_by` is stored and returned but not shown, as the report says. It belongs with the earlier `updated_by` carry (M7).

### Verdict

**Approved.** Every ruled-in item (M1, Does not apply, M2, M3 as a ponytail note, M4, M5, M6) is ADDRESSED with tests. The new skip RPC is guarded in the required order (admin and aal2 first, staff CR007, funding pack only, unknown deadline 22023) and never writes a registration. The re-created functions match their newest bodies, with no overloads and grants restated. No new breakage was found.
