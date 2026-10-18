# Task 98 batch 4 review: agency admin pages and settings depth (lane 2)

**Reviewed:** `feat/lane2t` 851fdc60..755f2f27 (5 commits, 59 files), in `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`. HEAD checked = 755f2f27.
**Read:** brief, report, the package diff (the same diff as `git diff 851fdc60..755f2f27`, with log and stat on top), audit §1 and §3 "Batch 4",
task-92-plan C01/C124/C125, the mocks (plans, plans-open, clients, audit, pipelines, connections) and the built shots (11, 11b, 14, 14b, 15,
16, 17, 17b, 403b, 406, 409b at 1440; 11, 14, 17 at 390).
**Ran:** focused unit tests (connectors, offer-form, offer-sections, audit labels, time, team, authorizenet): **30 files, 440 passed**. No
Playwright (EN292 lock).

## Verdict

- **Spec: met.** Each "Done when" item holds on the evidence: Plans and prices 1,253 px; no Delete or Remove in a list row (Clients, stages,
  Team, Closed days); no dotted code in the Audit log; State rules 900 px; HVAC Pipelines 1,694 px; the C01 e2e; axe; scrollWidth 390.
- **Quality: Needs fixes.** Four Important findings: two are accessibility checks the brief named (the save bar), two are on the C01 path.

## What holds (checked)

- **No change to money, RLS or SQL.** No file under `supabase/`. `saveAgencyOffer`, `deleteClient`, `deleteStage`, `reorderStages`,
  `deleteClosedDay`, `disconnectProvider` and the member-removal action are untouched. The changes are to the UI only.
- **⋮ actions keep their confirms and server checks.**
  - Delete client: the same typed-name dialog with the 30-day words, owners only (`deletable: owned.has(...)`); Cancel focuses ⋮.
  - Remove member: the same `DialogButton` dialog, now opened from ⋮; the native dialog gives focus back to ⋮ (`opens` focuses it first).
  - Delete stage: the same dialog (`DeleteStageDialog`), and the same action refusals.
  - Move up and Move down: the same `reorderStages`, disabled at the ends. Focus stays on that stage's ⋮, with the move announced.
  - Delete closed day: it had no confirm before and still has none (see M5).
- **Plans and prices saves as before.** The payload is still `{ agency_id, ...form }`, from state, not FormData, so hidden editors are sent.
  A failed save opens the first part with an error before `useSubmit` focuses the field. `plans.spec` "changing a plan's price leaves an
  existing client's fee as it was" passes (report).
- **Money stays gated.** The offer page is unchanged: owners edit, admins read, anyone else gets a 404. The summaries show only what the
  inputs already showed to the same people. The Audit log gains no amounts: money rows read "Fee line #1", and "Show changes" stays
  settings-only. Fees on a non-funding client shows the "Only for funding clients" message, with no values. On a funding client, the role
  404s are kept for Fees, Vault log and Authorizations.
- **Accessibility.**
  - The ⋮ menu is Base UI, so it works from the keyboard. `finalFocus` and the `opens` handoff are correct.
  - Dragging has a keyboard and single-pointer alternative: ⋮ Move up and Move down (WCAG 2.5.7).
  - The Clients tabs carry their counts in their names ("All 6", "Deleted 0").
  - Field keys sit behind "Details of <field>".
  - C124: "I have copied it" is now a secondary button with an icon.
- **No regressions** to 92-13/C137 (`/api` catch-all, proxy matcher) or R4a-2 (Saved replies). Neither is touched; the Settings nav is
  unchanged.

## Findings

### Important

**I1. On desktop, the sticky save bar on Plans and prices covers the field that has focus (WCAG 2.4.11).**
- `offer-form.tsx`: the bar is `sticky bottom-0` and about 60 px tall at ≥ 768 px.
- `scroll-padding-bottom: 6rem` exists only under 48rem (`globals.css:233-236`, `html:has([data-pinned-bar])`). So on desktop, tabbing
  down an open plan scrolls each field just into view, under the bar.
- On a phone, a bar holding an error line plus status plus the button can grow past 6rem.
- Fix: apply `scroll-padding-bottom` at every width while `[data-pinned-bar]` is sticky (about 5rem on desktop), and size it to the bar.

**I2. "Unsaved changes" is not announced (WCAG 4.1.3; the brief asked for it).**
- The words are a plain `<p>` beside the `role="status"` paragraph, which holds only "Saved."
- Fix: render both texts in the one status paragraph, `{saved ? "Saved." : dirty ? "Unsaved changes" : ""}`. It is announced once, when
  it first appears.

**I3. C01: after a successful Disconnect on a row the pack hides, the row vanishes, and the "Disconnected." message and focus go with it.**
- `DisconnectControl` focuses its notice, then calls `router.refresh()`. The refreshed `ConnectionCards` returns `null` for a hidden card
  with no connection (`connections-panel.tsx:136`). The `<li>`, the status line and the focused element unmount, and focus falls to `<body>`
  (WCAG 2.4.3).
- Twilio's `onDisconnected` focuses `#twilio_account_sid`, which goes the same way.
- The e2e's `toBeFocused()` on "Disconnected." races the refresh, so it can flake.
- Fix: on a hidden row, put the message and focus somewhere that stays, for example `#connections-title` with `tabIndex={-1}` and a
  panel-level status. Then assert focus after the refresh settles.

**I4. On a client whose pack hides Twilio, Twilio's row offers controls the server refuses.**
- For a hidden row the report says "only what removes it", but the code renders the full `TwilioControls`:
  - `ConnectForm` (Connect again);
  - Check (`checkTwilio`);
  - `Numbers`, `FindNumber` and `A2pSection`.
- Every one of those goes through `twilioAdmin`, which throws `TWILIO_NOT_FOR_PACK` for funding and credit repair
  (`actions/connections.ts:514`). Only Disconnect (`disconnectProvider`) works.
- `Numbers` and `A2pSection` call `listTwilioNumbers` and `loadA2p` on mount, and they mount inside the closed row. Every page load
  therefore makes two refused server calls, and Manage opens on "This client texts through GoHighLevel, so Twilio is not used here."
  under a form asking for the Account SID.
- No test covers a connected Twilio on a hidden pack. `twilio-card.test.ts:67` checks only the case with no connection.
- Fix: on a hidden row, render only Twilio's Disconnect, for example a `removeOnly` prop that renders `CheckAndDisconnect` without Check,
  or a `DisconnectControl` with Twilio's question. Add a unit case for a connected Twilio on funding.

### Minor

**M1. Staff read wrong words on a hidden connected row (the report's note).**
- Staff get "Details", which opens "Disconnect it to remove the access it still has.", but they have no button.
- For staff, the words should say who can act. The codebase already does this: "An owner or admin connects it." (`business-profile.tsx:37`).
- Fix: `admin ? "Disconnect it to remove the access it still has." : "An owner or admin can disconnect it to remove the access it still has."`
- Then update `stripe-card.test.ts` for staff.

**M2. The Audit log's About reads "Clients #6", with no link, for "Created a client" and "Changed a client" (visible in `16-audit-log-1440.png`).**
- The settings trigger writes `object_type` as the table name, `clients` (`20261009070917_audit_log.sql:132`).
- `about()` links only `object_type === "client"` (the delete and restore rows), and `OBJECTS` has no `clients` entry. A client that
  still exists is shown in words, and plural.
- Fix: treat `clients` like `client`, and add a labels or pages test case.

**M3. On the Clients list at 390, the pack and time zone line is semibold.**
- The line uses DataList's default meta weight, so it competes with the client's name.
- The mock shows it muted and regular, and the Audit log already adds `max-md:font-normal` for the same reason.
- Fix: add `max-md:font-normal` to the two columns.

**M4. The plan summaries differ from the mock in two ways that hurt scanning.**
- Prices show cents: "$497.00", "$2,297.00 a month per location", "$97.00". The mock shows "$497".
- The line check is a full sentence ("Lines add up to $2,297.00 of $2,297.00 a month. They match."). The mock says "Lines match the monthly
  fee".
- Fix: drop ".00" for whole-dollar prices in the summaries, and show the short sentence when the lines match.

**M5. Delete closed day loses focus while it runs and on a refusal.**
- The ⋮ is `disabled={busy}` while the delete runs. The trigger had focus (the menu gives it back), so focus drops to `<body>`.
- On a refusal, focus never returns, and the `FormError` beside it is not tied to the trigger.
- It is also the only destructive ⋮ item that acts without a question. That is unchanged behaviour, but it now sits next to three that ask.
- Fix: keep the trigger enabled (`run` already guards on `busy`), or return focus to it after the call.

### Nits

- **N1.** An open part's toggle turns into a dark primary "Close" beside the primary "Save plans and prices": two primaries on one screen.
  An outline Close keeps Save as the page's one primary. The mock does the same, so this is a design call.
- **N2.** "Point at an action to see its code." puts maintainer detail on the owner's page, and a `title` tooltip cannot be reached by
  keyboard or touch. Consider dropping the sentence and keeping the code in `title` and `data-code` only.
- **N3.** Pipelines keep "Add pipeline" as a full-width collapsible card above the grid. The mock has a "+ Add pipeline" button in the
  section's header.
