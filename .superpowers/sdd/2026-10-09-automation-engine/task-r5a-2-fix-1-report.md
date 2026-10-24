# Task R5a-2 fix round 1 report: I1 and m1–m7 (Ruling EN378)

Lane 1, `feat/automation-engine`, on 5f635c43. 7 commits, 18 files, +429 / −45. Not pushed, not rebased.
Status: **DONE_WITH_CONCERNS** (the concerns are below; none blocks the merge gate).

## Commits

| Commit | Fix | What |
|---|---|---|
| 30e32202 | I1, m1, m2 (database) | New migration `20261024010036_calendar_settings_fix.sql` (made with `npx supabase migration new calendar_settings_fix </dev/null`; 20261023021619 not edited). pgTAP `calendar_settings.test.sql` 39 → 48. `CODE_MESSAGES.BK013`. The Audit log page names a calendar's people (`auditDiff(…, who)`). |
| 503226b9 | I1 (screen) | "Whose hours" only when a schedule is made (`schedules.tsx`; `ScheduleDialog` exported for its test). |
| dd0eb4f1 | m3 | `duplicateCalendar` action: the copy, then its people; if the people fail, the copy is deleted again. ⋮ Duplicate calls it. |
| 06167664 | m4 | The wizard's "Step n of 4" line is `aria-live="polite"`. |
| cb600455 | m5 | Filters' empty choice reads "All statuses", "All types", "Anyone"; two to a row on a phone. |
| 64ff660c | m6 | The Settings layout's staff line is `StaffSettingsNote` (client-sections), left out on `my-availability` and `my-calls`. |
| 3b9563b1 | m7 | `reorderServices` takes only the client's whole list of services, each once (BK010's words otherwise). |

The database fixes (I1, m1, m2) share one commit because they share one migration (the brief: m1 "in the same new migration").
Committing the migration in three steps would mean editing a committed migration.

## What changed, file by file

### `supabase/migrations/20261024010036_calendar_settings_fix.sql`
- **I1: `public.schedule_save`.** Re-created from its newest body (20261023021619), with:
  - the same signature and no overload;
  - `security definer`, `search_path = ''`;
  - revoke from public, anon, authenticated and service_role, then grant to authenticated;
  - aal2 through `private.require_client_access`, as before.
  - **New guard:** after the two `calendar_may_edit` checks (so staff still get CR007 first), a change of owner **to a person** raises
    **BK013** ("a calendar books someone else on this schedule") while any `calendar_members` row on the schedule has a different
    `user_id`.
  - Still allowed: giving the schedule to the business (owner null; anyone may book on the business's hours, as BK012 allows), and a
    save that keeps the owner.
  - The guard only fires on an owner *change* (`v_old.owner_user_id is distinct from v_owner`). So a same-owner save still works even
    if a stale member row exists (for example, one made through the old Edit hours screen).
- **m1: `private.audit_settings`.** Re-created from its newest body (20261022144221_call_abroad.sql), with its revoke and comment
  restated. It now drops `location_text` along with address, phone and email. The only audited table with that column is `calendars`
  (appointments are not audited by this trigger).
- **m2: `private.calendar_people_audit_row`.** `people` is now a JSON list of user ids, ordered by id. The `auth.users` join is gone.
  Its revoke is restated.

### `supabase/tests/calendar_settings.test.sql` (48)
- **m2 (changed):** the people pin is now `[]` → `["4444…", "5555…"]`, with no emails.
- **m1 (new):**
  - a new calendar's insert row has no `location_text` (its meeting link carries `?pwd=`);
  - changing where it happens (to a phone number) writes an update row with no `location_text` before or after.
- **I1 (new):**
  - Tia books on the business's hours and Sam on his own;
  - giving the business's hours to Sam: BK013;
  - giving Sam's hours to Tia: BK013;
  - Sam's hours can become the business's;
  - and become his again (only he books on them);
  - a stale member row (Tia on Sam's hours, written as superuser) does not stop a save that keeps the owner.

### Source
- `src/lib/actions/common.ts`, BK013: "A calendar books someone else on this schedule. Give them another schedule on that calendar
  first, or keep whose hours these are."
- `src/lib/audit/diff.ts`: `auditDiff(before, after, person?)`. A `people` list is shown through `person`, so the Audit log page names
  each id from its `emails` map ("Former member" for someone removed). A `people` value written as text before this fix still shows as
  text. `src/app/(app)/agency/audit/page.tsx` passes `who`; the comment in `labels.ts` is updated.
- `src/components/calendars/schedules.tsx`: `{!me && !schedule && <SelectField label="Whose hours"…>}`. On Edit, the owner state starts
  from the schedule and is sent unchanged.
- `src/lib/actions/calendars.ts`:
  - `duplicateCalendar({ calendar, members })`;
  - `calendarRow`, `memberRows` and `calendarSaveFailure` are shared with `saveCalendar` and `setCalendarMembers`, so the mapping is the
    same in all three;
  - `reorderServices` checks the whole list.
  - A ponytail note: the clean-up is not one transaction. If `calendar_delete` also fails, the copy stays; the ⋮ Duplicate makes it Off.
- `src/components/calendars/calendar-list.tsx`: Duplicate calls `duplicateCalendar`. `Filter` takes `all`. On a phone,
  `max-md:flex-[1_1_calc(50%-0.25rem)]` puts Status and Type in one row and Owner full width below, because "All statuses" does not fit
  three to a row at 390 px (about 67 px of text space, measured on `calendars-390.png`).
- `src/components/calendars/calendar-wizard.tsx`: `<p aria-live="polite">` on the step line. It is the same element on every step, so
  Next and a refusal that opens another step are announced.
- `src/components/client-sections.tsx` and `settings/layout.tsx`: `StaffSettingsNote` uses `useSelectedLayoutSegment()`, following
  `node_modules/next/dist/docs/.../use-selected-layout-segment.md`; `cacheComponents` is off, so no Suspense is needed. The wording is
  unchanged.

## TDD evidence

- **pgTAP, before the migration was applied:** 5 / 48 failed. Those were test 20 (people by email), 40 and 42 (`location_text` in the
  log), and 44 and 45 (no BK013). After `npx supabase migration up --local`: 48 / 48.
- **Mutation (local database, restored after):** dropping `and v_old.owner_user_id is distinct from v_owner` from the guard fails test
  48. With it restored, 48 / 48 pass.
- **Unit tests, each seen failing before its fix:**

| Test | How it failed first |
|---|---|
| `audit/diff` (new test) | — |
| `actions/calendars` saveSchedule BK013 | failed with the BK013 line removed from `CODE_MESSAGES` |
| `calendars/schedule-dialog` | failed again when `!schedule` was removed |
| `actions/calendars` duplicateCalendar | — |
| `calendars/calendar-wizard` | — |
| `calendars/calendar-list` | — |
| `settings/staff-note` | failed on the `not.toContain` for my-availability |
| `actions/calendars` reorderServices | partial, doubled and foreign lists |

## Tests (focused, as the dispatch asked; no full suites, no Playwright, no lock taken)

| Check | Result |
|---|---|
| pgTAP `calendar_settings.test.sql` | **48 / 48** |
| pgTAP: every file touching `audit_settings`, `schedule_save` or `calendar_members_set` (audit_team, calendar_settings, calendars, call_abroad, connections_hook_key, engine_tables, invoice_money, lead_scoring, payments, send_gate, signing_fields) | **11 files, 624 / 624** |
| pgTAP rls, schema, access | **3 files, 150 / 150** |
| unit: actions/calendars, calendars/*, audit/*, settings/*, nav, design/*, app-layout | **14 files, 266 / 266** |
| unit: every source and migration scan (readFileSync over components, src/app, migrations, actions/common) | **29 files, 982 / 982** |
| int `tests/integration/calendars.test.ts` | **7 / 7** |
| typecheck | clean |
| lint | 0 errors, 2 warnings (both in `.superpowers/…/mock-src`, not this task's, as before) |
| gen:types | no diff (no signature changed) |

**Local database:** Docker Desktop was not running. I started it, and the lane 1 stack (`AI_CRM_Platform_Engine`, 553xx) came up
healthy. The new migration was applied with `npx supabase migration up --local`. There was no reset, so no demo:seed was needed. No other
lane's stack or files were touched (lane 2's and main's containers auto-started with Docker; nothing was run against them).

## Deviations and decisions

1. **I1, the business case:** giving a person's schedule to the business is allowed, because it keeps BK012's rule. Only a change of
   owner to a person is refused (the reviewer's "a user other than the new owner").
2. **I1, BK013 rather than BK011 or BK012:** a new code with its own words, as the dispatch asked.
3. **I1, screen:** "Whose hours" is hidden on Edit; the dialog does not explain why. To give hours to someone else, the admin makes a new
   schedule. BK013 is still said in the dialog if it is ever reached.
4. **m3, clean-up rather than one transaction:** a SQL `calendar_duplicate` would copy every column and the slug rule into a new
   definer. The action-level clean-up meets the review's ask with no new SQL.
5. **m5:** the 390 px filter row changes from the approved mockup (three to a row with the labels as placeholders) to two to a row with
   "All statuses / All types / Anyone". The mockup's look is what produced "Status, Status". **No new screenshot was taken** (Playwright
   was not allowed in this round).
6. **m6:** the line is also left out on My calls, which the reviewer noted has the same contradiction.

## Concerns

- **Race (I1, not built):** `calendar_members_set` checks a member's schedule without locking the schedule row, while `schedule_save`
  locks it `for update`. If an admin saves a calendar's people at the same moment another admin changes that schedule's owner, both can
  commit. Closing this means re-creating `calendar_members_set` with `for share` on the schedules it names (about 40 lines). The ponytail
  call was to leave it, since it needs two admins in the same second.
- **Not checked visually:** m5's two-to-a-row filters at 390 px, and the hidden "Whose hours" at 1440 and 390. No screenshots were
  taken. `calendar-settings.spec.ts` uses the filters by name and value, so its selectors do not change. The merge gate's full e2e is the
  check of record (m8, EN376).
- **The audit page's diff still shows raw ids** for `owner_user_id` on calendar rows (from before this round, outside m2's scope).
  `auditDiff`'s `person` could name that field too in a later fix.
- **Unchanged staff line:** the moved staff line says "GoHighLevel sync" (existing wording, agency staff only, not changed here).

## Round 2 (Ruling EN380)

Status: **DONE**. Two commits on 3b9563b1. Not pushed, not rebased.

| Commit | Fix |
|---|---|
| 64f5c941 | fix(db): the BK013 race is closed. `20261024010036_calendar_settings_fix.sql` was edited in place: it is unpushed and on no shared database (EN380). The int race tests are in `tests/integration/calendars.test.ts`. |
| 1c015fea | fix(audit): the Audit log's changes name a calendar's `owner_user_id` through `auditDiff`'s `person`. |

### 1. The race

- **`calendar_members_set`:**
  - Re-created in the same migration from its newest body (20261023021619): same signature, no overload, `search_path ''`, aal2
    through `has_client_access`, revoke and grant restated.
  - The only change from that body is four lines before the BK012 check:
    `perform 1 from public.availability_schedules s where s.client_id = v.client_id and s.id in (…schedule ids…) order by s.id for share;`
  - The lock is held until the transaction ends. The id order means two saves cannot lock each other's schedules the other way round.
- **`schedule_save`:** already held the schedule `for update` from before its BK013 check, so its body is unchanged; only its comment
  says so now.
- **Why the old code raced:** the foreign key on `calendar_members (client_id, schedule_id)` takes its own key-share lock only at the
  insert, after BK012 had been checked against the old owner. An owner change committed in that gap left the person on the new owner's
  hours.

**How the migration was re-applied:**
1. `npx supabase db reset --local` on the lane 1 stack (no other stack touched).
2. `npm run seed:packs` (13 packs).
3. `npm run demo:seed` ("Trifecta Demo", 6 clients). `.demo/login.md` was written by the script and not read.

**Tests (int, the R5a-1 race pattern):** the first call is held open for 6 s in its own session, as the owner (its JWT claims). The
second is the owner's action.
- **A. Owner change first:** a person put on the business's hours while they are given to the owner. The second call waits (more than
  1 s), then BK012. The schedule ends with the owner and nobody on it.
- **B. People first:** the business's hours given to the owner while a person is put on them. The second call waits, then BK013. The
  schedule stays the business's with the person on it.

**TDD and mutation checks** (the mutants were applied to the local database through psql; the bodies from the file were restored after):

| Run | A | B |
|---|---|---|
| Before the fix | **fails** (`{ ok: true }`: the person was put on the owner's hours) | passes (the foreign key's lock blocks `for update`) |
| `for share` removed from `calendar_members_set` | **fails** | passes |
| `for update` removed from `schedule_save` | passes | **fails** (the owner change went through after waiting) |
| Restored | passes | passes |

### 2. The owner in the Audit log

`auditDiff(…, person)` now also names `owner_user_id` (a string) with `person`, the page's `who`: an email, or "Former member" for
someone removed. A team calendar's null owner stays "(empty)". This is the same path as the `people` lists, with no page change.
Unit test in `audit/diff`, seen failing first.

### Tests, round 2 (focused)

| Check | Result |
|---|---|
| int `tests/integration/calendars.test.ts` | **9 / 9** (7 + the 2 new races) |
| pgTAP: calendar_settings, calendars, appointment_book, calendar_slots, audit_team, call_abroad, connections_hook_key, engine_tables, invoice_money, lead_scoring, payments, send_gate, signing_fields, rls, schema, access | **16 files, 875 / 875** (on the reset database) |
| unit: audit, actions/calendars, calendars/*, settings/* | **9 files, 39 / 39** |
| unit: source and migration scans | **29 files, 982 / 982** |
| typecheck | clean |
| lint | 0 errors, 2 warnings (the same `.superpowers` mock-src ones) |
| gen:types | no diff |

The round 1 concern about the race is closed. The other round 1 concerns still stand:
- the screen changes have no screenshots (the merge gate's e2e is the check);
- the staff line's existing wording.
