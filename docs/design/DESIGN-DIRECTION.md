# Trifecta: visual direction ("Ink and Brass")

Status: direction for owner approval. Nothing under `src/` has changed.
Files: `mockup.html` (open it in a browser; the floating bar in the bottom right switches views and theme) and the screenshots in this folder:

| View | Screenshot |
|---|---|
| Dashboard home | `mockup-dashboard.png` |
| Contacts list (search field shown with keyboard focus) | `mockup-contacts.png` |
| Pipeline board | `mockup-pipeline.png` |
| Contact detail | `mockup-contact-detail.png` |
| Dashboard, dark theme | `mockup-dashboard-dark.png` |

All people, phone numbers and emails in the mockup are invented. Phone numbers use the 555-0100 to 555-0199 range, which is reserved for fiction, with Chicago 312/773 area codes. Emails use the reserved `example.com/.net/.org` domains. Stage, segment and field names come from `packs/overlays/hvac.json`.

## 1. The idea in one paragraph

Trifecta looks like a private bank's operations desk, not a marketing tool. The base is deep ink navy, taken from the logo's dark ink, so the white trident sits in its natural setting. A single brass accent, the color of naval braid around a trident, appears only where the user's attention belongs: the current place in the navigation, keyboard focus, the selected tab, the stage rail, and the assistant's voice. Everything else is porcelain, ink and hairlines. The layout stays familiar to anyone who has used GoHighLevel (dark left sidebar, client switcher on top, search bar, contacts table, opportunities board), so agencies feel at home on day one. The polish comes from restraint and precision, not from decoration.

## 2. Principles

1. **Familiar structure, quieter surface.** Keep the layout agencies already know. Remove the noise: no multicolor icon sets, no colored badges used as decoration, one accent color.
2. **Brass is earned.** The accent marks the current location, the keyboard focus, and the assistant. If brass appears anywhere else, remove it.
3. **Serif for names, sans for work.** Petrona (which echoes the wordmark's slab serifs) is used for page titles, card titles and the client monogram. Geist is used for every control, label, number and table cell.
4. **Status is always words plus a shape.** Won, Lost, Open, Overdue, Granted and Revoked always show an icon and a text label. Color only reinforces them.
5. **Every number has a meaning.** Every total says what it counts ("open value", "won in October"). Every KPI says what period it covers and links to its source list.
6. **Depth is quiet.** Hairline borders, soft shadows with an offset, one inner top highlight. No glass effects, no glows, no gradients.

## 3. Color tokens

Tokens use the existing shadcn names in `src/app/globals.css`, so the app gets this look by replacing values, not components. Seven tokens are new (marked **new**). Hex values are sRGB fallbacks computed from the oklch values.

### Light theme (`:root`)

| Token | oklch | Hex | Role |
|---|---|---|---|
| `--background` | `oklch(0.982 0.004 260)` | `#f7f9fc` | Porcelain page |
| `--foreground` | `oklch(0.205 0.032 262)` | `#0f1726` | Ink text |
| `--card` / `--popover` | `oklch(1 0 0)` | `#ffffff` | Raised surfaces |
| `--card-foreground` / `--popover-foreground` | `oklch(0.205 0.032 262)` | `#0f1726` | |
| `--primary` | `oklch(0.255 0.045 262)` | `#172338` | Ink navy buttons |
| `--primary-foreground` | `oklch(0.985 0.003 260)` | `#f9fafc` | |
| `--secondary` | `oklch(0.955 0.007 260)` | `#edf0f5` | Quiet fills, Open badge |
| `--secondary-foreground` | `oklch(0.255 0.045 262)` | `#172338` | |
| `--muted` | `oklch(0.962 0.006 260)` | `#f0f3f7` | Kanban column trays, tags |
| `--muted-foreground` | `oklch(0.48 0.024 262)` | `#565e6c` | Secondary text, placeholders |
| `--accent` | `oklch(0.952 0.009 260)` | `#eceff5` | Hover fill (shadcn meaning) |
| `--accent-foreground` | `oklch(0.205 0.032 262)` | `#0f1726` | |
| `--destructive` | `oklch(0.515 0.175 27)` | `#b72d29` | Lost, overdue, revoked, errors |
| `--border` | `oklch(0.912 0.008 262)` | `#dfe2e7` | Hairlines |
| `--input` | `oklch(0.64 0.02 262)` | `#868c99` | Form-field borders (3:1) |
| `--ring` | `oklch(0.53 0.1 72)` | `#8f611e` | Focus ring (deep brass) |
| `--chart-1` to `--chart-5` | `0.33 0.07 262` · `0.50 0.06 250` · `0.62 0.04 245` · `0.72 0.1 78` · `0.53 0.1 72` | `#213459` `#496684` `#72899d` `#c79d59` `#8f611e` | Ink to slate, then brass |
| `--radius` | `0.5rem` | | Was `0.625rem` |
| `--sidebar` | `oklch(0.205 0.035 263)` | `#0f1727` | Ink sidebar (dark in both themes) |
| `--sidebar-foreground` | `oklch(0.86 0.016 262)` | `#cbd1dc` | Nav labels |
| `--sidebar-primary` | `oklch(0.82 0.09 82)` | `#e1bf80` | Brass: active icon, monogram, links |
| `--sidebar-primary-foreground` | `oklch(0.205 0.035 263)` | `#0f1727` | |
| `--sidebar-accent` | `oklch(0.27 0.04 263)` | `#1c263a` | Active and hover nav fill |
| `--sidebar-accent-foreground` | `oklch(0.985 0.003 260)` | `#f9fafc` | |
| `--sidebar-border` | `oklch(0.30 0.035 263)` | `#242e40` | |
| `--sidebar-ring` | `oklch(0.82 0.09 82)` | `#e1bf80` | Focus ring on ink |
| **new** `--sidebar-muted` | `oklch(0.70 0.022 262)` | `#979fad` | Group labels, counts |
| **new** `--success` | `oklch(0.47 0.105 158)` | `#0e6c43` | Won, granted, positive change |
| **new** `--success-soft` | `oklch(0.958 0.03 158)` | `#e1f8ea` | Won badge fill |
| **new** `--destructive-soft` | `oklch(0.962 0.022 27)` | `#ffedeb` | Lost badge fill |
| **new** `--brand` | `oklch(0.53 0.1 72)` | `#8f611e` | Brass on light surfaces (tab underline, stage rail) |
| **new** `--brand-soft` | `oklch(0.962 0.025 82)` | `#fbf1e0` | Brass tint |
| **new** `--brief` | `oklch(0.205 0.035 263)` | `#0f1727` | Assistant card (ink) |

### Dark theme (`.dark`)

Only the values that change are listed. Sidebar foreground, primary and ring keep their light-theme values.

| Token | oklch | Hex |
|---|---|---|
| `--background` | `oklch(0.165 0.026 263)` | `#080e1a` |
| `--foreground` | `oklch(0.955 0.006 260)` | `#eef0f4` |
| `--card` | `oklch(0.205 0.03 263)` | `#101725` |
| `--popover` | `oklch(0.23 0.032 263)` | `#151d2c` |
| `--primary` / `--primary-foreground` | `oklch(0.955 0.006 260)` / `oklch(0.205 0.032 262)` | `#eef0f4` / `#0f1726` |
| `--secondary` / `--accent` | `oklch(0.265 0.032 263)` / `oklch(0.27 0.034 263)` | `#1d2535` / `#1e2637` |
| `--muted` | `oklch(0.185 0.028 263)` | `#0c131f` (column trays sit below cards) |
| `--muted-foreground` | `oklch(0.74 0.02 262)` | `#a4abb8` |
| `--destructive` / `--destructive-soft` | `oklch(0.71 0.15 25)` / `oklch(0.27 0.05 25)` | `#f17871` / `#3b1c1a` |
| `--success` / `--success-soft` | `oklch(0.78 0.12 158)` / `oklch(0.27 0.045 158)` | `#6ecf9a` / `#112d1e` |
| `--brand` / `--ring` | `oklch(0.82 0.09 82)` | `#e1bf80` |
| `--brand-soft` | `oklch(0.28 0.04 80)` | `#332710` |
| `--border` / `--input` | `oklch(0.30 0.03 263)` / `oklch(0.52 0.03 263)` | `#262e3d` / `#60697b` |
| `--chart-1` to `--chart-5` | `0.82 0.04 255` · `0.68 0.06 255` · `0.56 0.06 258` · `0.82 0.09 82` · `0.68 0.1 75` | |
| `--sidebar` | `oklch(0.135 0.024 263)` | `#040812` (darker than the page) |
| `--sidebar-accent` / `--sidebar-border` | `oklch(0.215 0.032 263)` / `oklch(0.24 0.03 263)` | |
| `--sidebar-muted` | `oklch(0.68 0.022 262)` | `#9199a6` |
| `--brief` | `oklch(0.235 0.034 263)`, plus a 1px border of brass at 28% | `#151e2e` |

### Contrast (WCAG 2.2 AA), computed from the oklch values

AA needs 4.5:1 for text and 3:1 for focus rings, input borders and chart marks. Every pair below passes.

| Pair | Light | Dark |
|---|---|---|
| foreground on background | 17.03 | 16.91 |
| foreground on card | 17.93 | 15.73 |
| foreground on muted (column trays) | 16.06 | 16.37 |
| muted-foreground on card | 6.54 | 7.78 |
| muted-foreground on background | 6.21 | 8.36 |
| muted-foreground on muted | 5.86 | 8.09 |
| primary-foreground on primary (buttons) | 15.14 | 15.73 |
| secondary-foreground on secondary (Open badge) | 13.87 | 13.44 |
| success on success-soft (Won badge) | 5.79 | 7.78 |
| destructive on destructive-soft (Lost badge) | 5.45 | 5.58 |
| destructive on card (overdue text) | 6.15 | 6.52 |
| primary-foreground on destructive (destructive button) | 5.90 | n/a |
| brand on card (brass text) | 5.38 | 10.22 |
| sidebar-foreground on sidebar | 11.72 | 13.09 |
| sidebar-muted on sidebar | 6.71 | 6.95 |
| sidebar-primary (brass) on sidebar | 10.22 | 11.41 |
| sidebar-muted on brief card | 6.71 | 5.80 |
| **Focus ring** on card | 5.38 | 10.22 |
| **Focus ring** on background | 5.11 | 10.99 |
| **Focus ring** on muted | 4.82 | 10.63 |
| Sidebar focus ring on sidebar / sidebar-accent | 10.22 / 8.60 | 11.41 / 9.99 |
| input border on card | 3.36 | 3.25 |
| chart-2 (bars) on card | 5.97 | 6.24 |

The `--chart-4` light value (2.51:1) is for decoration only. Never use it as the only marker of a data point.

## 4. Typography

Fonts come from Google Fonts. In the app, Geist is already loaded as `--font-geist-sans`. Add Petrona with `next/font/google` as `--font-petrona` and point the existing `--font-heading` token at it.

| Role | Family | Size / line height | Weight | Tracking | Where |
|---|---|---|---|---|---|
| Page title (h1) | Petrona | 30 / 36 px | 500 | -0.012em | "Contacts", contact name, greeting |
| Section and card title (h2) | Petrona | 18 / 24 px | 600 | -0.005em | "Due today", "Opportunities", "About" |
| Assistant title | Petrona | 16 to 18 / 24 px | 600 | 0 | "Brief", "Today's brief" |
| Client monogram | Petrona | 15 px | 600 | 0 | "SH" in the switcher |
| KPI value | Geist | 30 / 30 px | 600 | -0.02em | Proportional figures (no tabular) |
| Column total | Geist | 15 / 20 px | 600 | 0 | Tabular figures |
| Body and controls | Geist | 14 / 20 px | 400 and 500 | 0 | Buttons, nav, table cells |
| Meta | Geist | 13 / 20 px | 400 | 0 | Subtitles, filter buttons |
| Secondary line | Geist | 12.5 / 16 to 18 px | 400 | 0 | Emails under names, due times |
| Micro | Geist | 12 / 16 px | 500 | 0 | Badges, tags, counts, kbd |

Rules:
- Petrona never appears in labels, buttons, table cells or numbers.
- The type scale steps by about 1.2 and uses fixed rem sizes, not fluid sizes.
- Every numeric column uses `tabular-nums`. Standalone KPI values keep proportional figures.
- The minimum size for reading text is 12 px. The only smaller text is avatar initials (10.5 to 11 px), and each avatar has an accessible name.
- Prose stays within 65 to 75 characters per line. Timeline notes stay within that width because they sit in the middle column.

## 5. Spacing, radius and shadow

- **Spacing:** 4 px base. Steps are 4, 8, 12, 16, 20, 24, 32, 40, 48 and 64. Page padding is 32 px left and right and 28 px on top. Cards use 20 to 24 px of padding and a 20 to 24 px gap. Table rows are 52 px tall. Kanban gaps are 12 px between columns and 8 px between cards.
- **Fixed frame:** the sidebar is 256 px wide, the top bar is 64 px tall, kanban columns are 256 px wide, and the contact detail columns are 316 px, flexible, then 328 px.
- **Radius:** `--radius: 0.5rem`. Cards and column trays use `lg` (8 px). Buttons, inputs and kanban cards use `md` (6.4 px). Tags and kbd use `sm` (4.8 px). Status badges and avatars are fully round. The contact avatar and client monogram are rounded squares.
- **Shadows** use ink-tinted shadows, never pure black on light:
  - `--shadow-xs`: `0 1px 2px oklch(0.205 0.032 262 / 0.05)`. Buttons, kanban cards.
  - `--shadow-sm`: `0 1px 2px oklch(… / 0.04), 0 2px 8px -2px oklch(… / 0.07)`. Cards.
  - `--shadow-md`: `0 2px 4px -1px oklch(… / 0.06), 0 10px 24px -6px oklch(… / 0.12)`. Assistant card, popovers, a card being dragged.
  - `--edge`: `inset 0 1px 0 oklch(1 0 0 / 0.12)` (0.05 in dark). A one-pixel top highlight on cards and primary buttons, which makes them look machined rather than flat.
  - Dark theme uses black shadows at 0.3 to 0.5 opacity and relies mostly on stepped surface colors.

## 6. Components

**Sidebar (shadcn `Sidebar`, ink in both themes).** From top to bottom:
- Horizontal white logo at 34 px tall.
- Client switcher: a card holding the brass serif monogram, the client name in 14 px semibold, "Chicago · HVAC pack v1" below it, and up/down chevrons. It opens a searchable client list.
- "Workspace" group: Dashboard, Contacts, Pipelines, Tasks, Imports and sync, Settings.
- "Agency" group: All clients, My tasks, Industry packs.
- Footer: GHL sync health shown with an icon and text, for example "GHL sync healthy · Full export · last run 8:02 AM · 0 record errors".

Nav items are 36 px tall with an 18 px icon. The active item gets the `sidebar-accent` fill, a 1px inset hairline, white text and a brass icon. Counts sit on the right in `sidebar-muted`. There is no colored left bar on the active item.

**Top bar (64 px, card color, hairline bottom border).**
- Left: a 440 px search trigger that opens a command palette (Ctrl K), labeled "Search contacts, deals and tasks".
- Right: help, notifications (count chip with a card-colored ring), a divider, and the user menu (avatar, name, role, chevron). The theme switch lives in the user menu.

**Page header.** A breadcrumb (13 px), then the Petrona h1 with a meta line under it that states the counts, then actions on the right. The only primary (ink) button is the one main action on the page.

**Tabs and segments.** Text tabs with counts. The selected tab is in the foreground color and gets a 2 px brass underline. Saved segments use the exact pack names, and any that don't fit go into a "1 more" menu. The Board/List switch is a segmented control: the selected half is a white chip with an xs shadow.

**Contacts table.**
- The table sits in a card with a toolbar: a 288 px search field, filter buttons (Tag, Source, Owner, Added), and Columns on the right.
- The header row is sticky: 40 px tall, 12.5 px medium, muted text. The sorted column shows in the foreground color with an arrow and `aria-sort`.
- Rows are 52 px tall. The name cell shows initials, the name in medium weight and the email in muted text. Phone and value columns use tabular figures. Each row shows one tag chip plus a "+N" chip for the rest. Owner is an avatar with an accessible name.
- Row hover uses a one-step tint. Bulk selection uses checkboxes. The footer shows "Showing 1–25 of 1,284" and pagination.

**Pipeline board.**
- **Stage rail** (new): one card with eight equal cells. Each cell shows the stage's short name, total value and count. Sold and Lost cells carry their icons. A 2 px brass bar marks the columns currently on screen, and clicking a cell scrolls to that column.
- **Column header:** the stage name in 13.5 px semibold. Two lines are reserved so every header lines up. A count chip sits on the right. Below them, the total in 15 px semibold tabular, followed by a qualifier: "open value", "won in October" or "lost in October". Won and Lost columns put a circle-check or circle-x icon before the name.
- **Card:**
  - Title (13.5 px medium, wraps)
  - Contact (12.5 px muted)
  - Value (14 px semibold) with the owner avatar, plus an "Emergency" tag (flame icon and text) when needed
  - A hairline, then the footer: the next task date, "Overdue · Oct 6" in destructive with an alert icon, or "No next task" with an alert icon; days in stage on the right
  - Cards in Sold and Lost show the Won or Lost badge with the close date or the lost reason
  - The card menu (24 px target) includes "Move to stage" so nothing requires dragging (WCAG 2.5.7)
- The right edge of the board fades out to show that it scrolls sideways.

**Badges.** All badges are 24 px pills with a 14 px icon and a 12 px/500 label.
- Won: `success-soft` fill, `success` text, circle-check icon.
- Lost: `destructive-soft` fill, `destructive` text, circle-x icon.
- Open: `secondary` fill, circle-dot icon.
- Consent uses the same shapes: Granted (check), Revoked (x), Not recorded (minus on secondary).

**Tags.** 24 px tall, `muted` fill, hairline border, `sm` radius, 12 px text. Tags are neutral on purpose so they never compete with status badges. Pack keys are shown as labels ("Maintenance member", not `maintenance_member`).

**Buttons.** 36 px default and 32 px small.
- Variants: `primary` (ink, xs shadow plus edge highlight), `outline` (card fill, hairline, xs shadow), `ghost`, `destructive` (destructive fill with light text), and icon-only (36 or 32 px square, always with `aria-label`).
- Hover: primary goes to `oklch(0.31 0.05 262)`; outline and ghost get the `accent` fill.
- Disabled: 50% opacity with `cursor: not-allowed`, and the label stays visible.
- Loading: a 16 px spinner replaces the icon, the label stays, and the button sets `aria-busy`.

**Inputs.**
- 36 px tall, `input` border (3:1), card fill, 14 px text, `muted-foreground` placeholder (6.5:1) and a brass caret.
- Focus: a 2 px brass ring.
- Error: a destructive border plus a message underneath with an alert icon that names the problem and how to fix it.
- Disabled: `muted` fill.
- Checkboxes use the ink accent color.

**Focus (all components).** `outline: 2px solid var(--ring); outline-offset: 2px`, with no transparency and no blur. On ink surfaces the ring switches to `--sidebar-ring`. Text inputs draw the ring on the field edge. Important: shadcn's default `focus-visible:ring-ring/50` (50% opacity) must be replaced, because a half-strength ring fails this brief.

**Empty states.**
- Structure: a 36 px icon tile, a one-line title ("No deals at this stage"), and one sentence explaining how to fill it ("Drag a deal here, or use 'Move to stage' on any card."). Add an action button when there is one.
- No illustrations, and no "nothing here" text.
- Kanban empty columns show a dashed drop zone that fills the column.

**Dashboard home.**
- Greeting in Petrona, with client, date and local time as the meta line.
- **KPI band:** one card split into four cells by hairlines. It reads like the header of a financial statement rather than four floating tiles. Each cell has a label, a 30 px value, a context line and an arrow link to the source list:
  - Open pipeline value $184,250, "+$22,400 since Sep 30 · 58 deals" (trend icon, sign and words)
  - Won this month $38,960, "7 deals · average $5,566"
  - Tasks due today 9, "6 today · 3 overdue" (alert icon)
  - New leads this week 23, "Google Ads 11 · Referral 6 · Website 6"
- **Stage chart:** a single-series horizontal bar chart with one hue (`chart-2`), bars proportional to value, 12 px bars with 4 px rounded ends starting from a hairline baseline, and value and count labels on every row. It has no legend (one series) and shows a tooltip on hover.
- **Due today:** a task list with checkboxes. Overdue tasks show an icon and the word "Overdue".
- **Today's brief:** the assistant card (see below).

**Assistant brief card.**
- Ink in light mode; in dark mode a raised surface with a brass hairline.
- The white trident mark replaces the usual "sparkles" icon for AI.
- The title is in Petrona. Each finding is one line: a bold sentence, a muted detail and a brass link to act on it.
- The card always states its source and that it is a preview ("Assistant preview · from 12 timeline events").
- On the contact page it sits above the timeline as a short summary of the contact.

**Contact detail.** A three-column layout:
- **About** (left): contact fields, then pack fields under "HVAC details". The label column is 100 px.
- **Timeline** (center): brief, then a composer with Note, Call and Task tabs, then events grouped by day, each with a type icon, actor and time.
- **Right column:** Opportunities with status badges, Tasks, and Consent.

## 7. Motion (described, not built)

Every animation reports a change of state; nothing animates for decoration, and the app has no page-load choreography.
- **Easing** is an exponential ease-out, `cubic-bezier(0.16, 1, 0.3, 1)`. **Durations** are 120 ms for exits, 160 ms for hovers and menus, 200 ms for state changes and 240 ms for the largest move.
- **Hover and press:** background and border color transition in 150 ms. Buttons don't scale.
- **Picking up a kanban card:** the shadow goes from xs to md, the card tilts 1.5°, and a dashed slot appears under the pointer in the target column (120 ms). On drop, the card settles in 200 ms, then both column totals and the stage rail figures update with a 160 ms crossfade. The rail's brass bar slides with horizontal scroll.
- **Client switch:** the popover fades in and moves 4 px. After choosing a client, the content crossfades in 180 ms and the monogram and name update first, so the user sees right away which account they are in.
- **Assistant brief:** while it generates, two or three static skeleton lines show (no shimmer). The finished text fades in over 200 ms.
- **Dialogs, sheets and toasts:** 180 ms in and 120 ms out. Toasts are announced through `aria-live="polite"`.
- **Focus rings** appear instantly.
- **`prefers-reduced-motion`:** tilt, movement and sliding are removed. Opacity changes of 120 ms or less remain.

## 8. What improves on GoHighLevel, and why

This direction borrows GHL's layout, not its assets. The logo, colors, icons (Lucide, as already used by shadcn) and copy are all Trifecta's own.

1. **The whole pipeline is visible at once.** The stage rail shows every stage's total, including Sold and Lost, even when those columns are scrolled off screen. Owners see their money at a glance without dragging the board sideways.
2. **Stalled deals stand out.** Each card shows its next task and how long it has been in the stage. "No next task" and "Overdue" are flagged with an icon and words, which turns the board into a to-do list.
3. **The assistant explains itself.** The brief says what data it read and links straight to the deals or segment it describes. It looks like a calm ink card, not a chat bubble.
4. **It is built for agencies.** The client switcher shows the city and industry pack, and GHL sync health is always visible in the sidebar, so agency staff always know which account they are in and whether the export is healthy.
5. **Status is never color-coded alone.** Won, Lost, Open, Overdue, Granted and Revoked always have an icon and a word. This works for colorblind users, in print and on dim screens.
6. **One accent and real typography.** A restrained palette, a serif that matches the wordmark, tabular figures and hairline depth look more expensive than a bright multicolor UI. They also make the important things (brass focus, ink primary button) easy to find.
7. **AA contrast by design.** Every text and focus pair above is computed and passes AA in both themes, and focus rings are full strength.
8. **Industry fields read like the trade.** Pack fields appear as grouped, human-readable details ("HVAC details: Carrier, 2011, R-410A, warranty expired"), not a long list of "Not set" rows.

## 9. Implementing it in the app (later, after approval)

1. In `src/app/globals.css`, replace the `:root` and `.dark` values with the tables above and set `--radius: 0.5rem`. Add these lines to `@theme inline`: `--color-success`, `--color-success-soft`, `--color-destructive-soft`, `--color-brand`, `--color-brand-soft`, `--color-sidebar-muted`, `--color-brief`, and `--font-heading: var(--font-petrona)`.
2. In `src/app/layout.tsx`, load `Petrona` (weights 500 and 600) with `next/font/google` as `--font-petrona`. Geist stays as it is.
3. Restyle these shadcn components, without introducing any new framework:
   - `Button`: add the edge highlight and make sure the focus ring is full strength.
   - `Badge`: add `won`, `lost` and `open` variants that include their icons.
   - `Tabs`: add a line variant with the brass underline.
   - `Table`: sticky header and 52 px rows.
   - `Card`: shadow-sm plus the edge highlight.
   - `Input`: border-input and the full-strength ring.
   - `Sidebar`: switch to the ink tokens.
   - Wrap the client switcher in a `DropdownMenu`.
   - Use `Command` for Ctrl K.
4. Add the stage rail and the kanban card footer (next task, days in stage) as new components inside the board. The data already exists: tasks have `due_at`, and stage-change activities give the time a deal entered its stage.
5. Responsive plan:
   - Below 1280 px, the sidebar collapses to a 72 px icon rail with tooltips.
   - Below 768 px, the sidebar becomes an off-canvas sheet. Contact detail stacks into one column with the timeline first. The kanban scrolls sideways one column at a time with scroll snap, and the stage rail becomes the main way to move between stages.

## 10. Decisions for the owner

- **Accent.** Brass (recommended, because it ties to the trident and naval navy) or a cooler accent such as steel teal. Changing it means editing `--brand`, `--ring`, `--sidebar-primary` and `--sidebar-ring` only.
- **Dashboard scope.** The core CRM spec lists dashboards as out of scope for sub-project 1. The dashboard here sets the direction. Its KPIs can be built from existing tables (opportunities, tasks, contacts) whenever you schedule it.
- **Assistant brief.** It is shown as a labeled preview. The AI work belongs to a later sub-project, but its visual slot is reserved now so the layout doesn't change when it arrives.
