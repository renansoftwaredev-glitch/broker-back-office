# Task 95-2 re-review 1 (fix base 79eb951, head c5fd23f; EN203)

### Finding Verdicts

- **I1: ADDRESSED.**
  - **The fix:**
    - `text-with-values.tsx:17` adds a `PanelMenuContainer` context.
    - It is provided only in the `<dialog>` branch of `SidePanel` (`step-panel.tsx:62`, with `value={dialog}`). The wide `<aside>` branch provides nothing.
    - Both menus pass it as `container`: Personalize (`text-with-values.tsx:85`) and the step's ⋮ (`step-panel.tsx:121`). This is the same pattern as `app-sidebar.tsx:180`.
  - **Above 1100 px:** the context is `undefined`, so the menus portal to `<body>` exactly as before.
  - **The provider adds no DOM node,** so the dialog's flex column is unchanged.
  - **Tests:**
    - The new 375 px e2e checks that the menu item sits inside `<dialog>` (`closest("dialog")`), that the value goes in at the caret, that focus is back in the field, that Move up works from the sheet, that axe is clean, that Escape returns focus to the card, and that the text survives a reload.
    - The refreshed `builder-panel-mobile.png` shows the menu over the sheet's content.
- **m1: ADDRESSED.**
  - `globals.css:228-229`: `html:has(.flow-canvas) { scroll-padding-top: calc(var(--builder-head, 0px) + 1rem) }`.
  - `workflow-builder.tsx:139/144`: the ResizeObserver writes the measured height on `<html>` and removes it on unmount.
    - It fires on observe and on every header resize (wrapping, viewport change, the "N things to fix" button appearing).
    - It changes only a scroll property, so nothing moves on screen.
  - `.flow-card` and `.flow-wait` keep only `scroll-margin-bottom: 6rem` (`:456`), which leaves the top to the page padding.
  - The e2e checks the first "+" and Trigger 1 against the header's bottom at 1440×600 and 390×700.
- **m2: ADDRESSED.**
  - `workflow-builder.tsx:246-247`: when wide, `focusNext` points at the card; otherwise `focusPanel`, so focus goes to the sheet's heading.
  - `Builder.sheet = !wide` (`:173`) puts `aria-haspopup="dialog"` on step cards and wait pills (`flow.tsx:158`, through the shared `button` props) and on trigger buttons (`flow.tsx:53`).
  - The e2e asserts the attribute at 375 px.
- **m3: ADDRESSED.**
  - `globals.css:511`: the hover is inside `@media (hover: hover)`.
  - The refreshed `builder-empty-mobile.png` has no band.
  - The implementer moved the mouse off the card before the shot. That is fair, because desktop Chromium at phone size still reports hover, and a touch device does not.
- **m4: ADDRESSED.**
  - `step-panel.tsx:139` and `workflow-builder.tsx:879` both read `sticky bottom-0 … bg-card`.
  - In the refreshed `builder-example-panel-desktop.png`, "Last 30 days: 0 reached · 0 held · 0 failed · Delete" is pinned at the bottom of the panel. The mobile sheet shows it too.
- **m7: ADDRESSED.**
  - `load.ts:314`: the live version's definition is the 13th entry of the existing `Promise.all`, keyed on `workflow.current_version_id` and now also scoped by `client_id`.
  - `:342` reads it, giving null when there is no current version.
  - The separate await after `olderRuns` is gone.

### New Breakage in the Fix Diff

- **N1 (minor, fix with 95-3's first commit) — the m4 fix:**
  - **What:** the sticky footer can cover a focused control inside the panel.
  - **Where:** the `.flow-panel` aside and the sheet `<dialog>` each scroll (`overflow-y: auto`), and the footer is now `sticky bottom-0` inside that same scroll area (about 60 px tall). Neither has `scroll-padding-bottom`.
  - **Effect:** pressing Tab down the fields scrolls each one to the bottom edge of the panel, under the footer. The 32 px "If this step fails" row is fully hidden there, which fails WCAG 2.4.11.
    - The new desktop screenshot shows the row already under the footer at a 900 px viewport.
  - **The head has the same problem:** `PanelHead` has been `sticky top-0` since round 1, so it can hide a field when tabbing upward.
  - **Fix:** `scroll-padding-block: 4.5rem 4.5rem` (or the measured heights) on `.flow-panel` and on the sheet `<dialog>`.
- **Checked with no breakage found:**
  - **Menus above 1100 px:** no provider, so the `container` is `undefined` and the portal goes to `<body>` as before. The desktop Personalize e2e (`complementary` panel) still passes in the implementer's run.
  - **Resizing across 1100 px with the panel open:** `SidePanel` swaps branches, and the provider goes and comes with the dialog. The context holds the ref object, which is valid for the life of the dialog.
  - **Header measurement on resize:** it is a ResizeObserver on the header element itself, so a wrap at any width updates both the inline `--builder-head` used by the panel's `top` and the `<html>` one.
  - **Layout shift:** before the first observer callback the padding is `0 + 1rem`, and it only affects scrolling, never layout.
  - **Focus rules:**
    - card → panel heading is unchanged (`open`, `:153`)
    - Close and Escape → card is unchanged
    - add → card focus is unchanged; the sheet does not open by itself (`insert` still opens the panel only when wide)
    - summary → card on wide, heading on narrow
  - **Data:** no change to the definition, the stored `{{key}}` format, or server actions.
- **Two first-load timeouts:**
  - A combined run timed out at 5 s on the Run log link. A workflows-only run timed out at 5 s on its first page load, then passed 42/42 with no code change.
  - Both are first navigations to routes a fresh `next dev` compiles on demand. This diff touches no route, loader timing or navigation code, except `loadWorkflow`, which now makes one round trip fewer.
  - I judge this as cold compilation, not a regression. Not proven. The controller's merge gate should run `workflows.spec.ts` once more on a warm server.

### Out-of-Scope Observations

- **O1:**
  - **What:** `scroll-padding-top` applies only while `.flow-canvas` is on the page, which is the Build tab.
  - **Effect:** on Settings and Versions the same sticky header (about 128 px, or about 195 px on a phone) has no padding, so focus can move under it there. This was not caused by this round.
  - **Fix:** key the rule on the header instead, for example `html:has([data-builder-head])`. `--builder-head` is already set for the whole time the editor is mounted.
  - Fold it in with N1.
- **O2 (tidy-up, optional):**
  - **What:** the builder now writes `--builder-head` twice. Once is the `headHeight` state, set inline on `.flow-canvas` (`workflow-builder.tsx:420`). The other is on `<html>`.
  - **Fix:** the inline copy and the state could go, since `.flow-panel` would inherit from `<html>`. That would also remove one re-render per header resize.
- **Carried to 95-3 by EN203, unchanged here:**
  - m5 (lanes that end in exit or go_to)
  - m6 (acceptance test 3, and back/forward between tabs)
  - m8 (the task title shown whole)
  - the inline chip composer

### Verdict

**Task quality:** Approved
**Reasoning:**
- I1 and m1, m2, m3, m4 and m7 are all addressed, with code and e2e evidence.
- Menus above 1100 px, header measurement and the focus rules are intact.
- The fix introduced one small 2.4.11 regression: the sticky panel footer, along with the round-1 sticky panel head, can cover a focused field (N1). With O1, it is a one-line CSS fix for the start of 95-3, not a blocker.
