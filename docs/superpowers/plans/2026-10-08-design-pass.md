# Design Pass ("Ink and Brass") Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Apply the approved Ink and Brass direction to the existing app (tokens, fonts, icons, light and dark themes, base components, a dark app shell, restyled screens and a client dashboard) while every existing e2e spec keeps passing.

**Architecture:** Token values replace the shadcn values in `globals.css`. The shared look lives in a few `@layer components` classes (`.page-title`, `.section-title`, `.meta`, `.card`, `.data-table`, `.tab-link`) and three small React pieces (restyled `Button`, `StatusBadge`, `EmptyState`). Pages swap class names instead of markup, so role/label/text selectors stay put. The shell is a client component fed by one RLS query in `(app)/layout.tsx`; the dashboard reads existing tables through the RLS client.

**Tech Stack:** Next.js 16 App Router, React 19, Tailwind CSS 4.3, shadcn 4.21 (`base-nova` style on the installed `@base-ui/react` 1.8), lucide-react, `next/font/google` (Geist, Petrona), Vitest 5, Playwright 1.64.

**Spec:** `docs/design/DESIGN-DIRECTION.md` (approved by the owner with the brass accent; the authority). Visual reference: `docs/design/mockup.html` (class strings can be copied from it) and `docs/design/mockup-*.png`. Context: `docs/superpowers/plans/2026-10-08-ghl-parity-pack.md` "Before Task 19".

**Brief-to-task map:** D1 → Task 1. D3 → Tasks 2–3. D5 → Task 4. D2 → Task 5. D4 → Tasks 6–7. Visual review spec → Task 8. The dashboard comes before the shell so the sidebar's Dashboard link never points at a missing route. Tasks 1, 2, 3 and 5 are what the parity pack's UI tasks (23+) wait for.

## Global Constraints

From the direction (verbatim):
- "Brass is earned. The accent marks the current location, the keyboard focus, and the assistant. If brass appears anywhere else, remove it." (§1 adds the selected tab and the stage rail.)
- Focus: "`outline: 2px solid var(--ring); outline-offset: 2px`, with no transparency and no blur. On ink surfaces the ring switches to `--sidebar-ring`. Text inputs draw the ring on the field edge." "shadcn's default `focus-visible:ring-ring/50` (50% opacity) must be replaced".
- "Status is always words plus a shape. Won, Lost, Open, Overdue, Granted and Revoked always show an icon and a text label. Color only reinforces them."
- "Petrona never appears in labels, buttons, table cells or numbers." "Every numeric column uses `tabular-nums`. Standalone KPI values keep proportional figures." "The minimum size for reading text is 12 px."
- "AA needs 4.5:1 for text and 3:1 for focus rings, input borders and chart marks." "The `--chart-4` light value (2.51:1) is for decoration only."
- "This direction borrows GHL's layout, not its assets. The logo, colors, icons (Lucide, as already used by shadcn) and copy are all Trifecta's own."

From the brief and the ledger:
- Brand files: `logo-horizontal-white.png` (sidebar), `logo-horizontal-dark.png` (auth pages, light theme), `logo-mark-white.png` (icon rail), `app-icon-512.png`, `favicon.ico`, all in `public/brand/`. Never a `logo-slogan-*` or `logo-stacked-*` file.
- RLS client only (`createServerSupabase`, `createBrowserSupabase`). No service-role code in `src/`.
- No contact data in URLs or logs (rulings 30, 48). The search entry adds only `?search=1`; dashboard, rail and nav links carry ids.
- Every `<form>` has `method="post"` (ruling 32). Stage only the task's files (`git add <paths>`).
- No new npm dependencies. shadcn components come from the installed CLI (`npx shadcn add …`). No `cmdk`/`Command`: Ctrl K is parity Task 27.
- Motion: color transitions only, 150 ms `cubic-bezier(0.16, 1, 0.3, 1)`; popups get `motion-reduce:animate-none`. The §7 choreography is not built in this pass.
- When Task 1 starts, tell Renan that design work has started (ledger requirement).

E2E selector safety (existing specs pass unchanged, except the one line Task 3 names):
- Per client page: exactly one link named exactly "Pipelines" (with `aria-current="page"` on the board) and one named exactly "Settings" (with `aria-current="true"` on every settings page). The `navigation` named "Main" has a link whose name contains "Packs".
- The shell and new components add no `role="status"`, `role="alert"` or `<output>` and no headings (sidebar group labels and empty-state titles are `<p>`). No new `aria-label` contains a word the specs pass to non-exact `getByLabel`: "Name", "Email", "Type", "Tags", "Segment", "Time zone", "Phone", "Value", "Stage for".
- On the pipelines page no link name contains "list" except the List view link; no link name anywhere contains "my tasks" except the sidebar's "My tasks". No empty state repeats a header action (the specs click `getByRole("link", { name: "New client" })` while the list may be empty).
- `/clients` stays the post-login page with one heading containing "Clients"; creating a client still lands on `/clients/<id>/contacts`.
- Kanban columns stay `<section aria-labelledby="column-<id>">` whose `h2` text is exactly the stage name. Cards keep the text "Status: <Word>". The deal page's Status `dd` text stays exactly the word.
- At 1280×720 (Playwright's default viewport) the page never scrolls sideways. The top bar is not sticky (no element covers click targets).
- E2E needs local Supabase running and port 3000 free. The new spec uses its own member and TOTP factor (rulings 29, 32). Call `hydrated()` only on pages that have a form.

## Review Focus

1. **Long names** (a 72-character client name, "Options Presented (Good / Better / Best)", long deal names): they truncate or wrap; the page never scrolls sideways at 1440, 1024 or 375 px. Tests: Task 5 `long client name never widens the page`, Task 6 `the board's rail and columns stay inside the board`.
2. **A client with no data**: the dashboard shows "$0.00", "0 open deals", no average and no "NaN", and empty states instead of blank panels; a client with no pipelines gets no stage panel. Tests: Task 4 unit `an empty client summarizes to zeros and no average`, `no pipelines means no stage panel`; e2e `an empty client's dashboard shows zeros and empty states`.
3. **Client time zone differs from the server's** (UTC server, Chicago or Tokyo client) at midnight, week, month and DST boundaries: "today", "this week" and "this month" are the client's. Tests: Task 4 unit `localPeriod …` (four cases).
4. **A tampered theme cookie** (`theme=<script>…`): the page renders the light theme and never writes the value into the HTML. Test: Task 1 e2e `a tampered theme cookie falls back to light`.
5. **Keyboard-only and narrow-screen use of the new shell**: the client switcher opens, moves and closes by keyboard with focus returned; the mobile navigation closes on Escape with focus returned; icon-rail links keep their names. Tests: Task 5 e2e `client switcher works by keyboard`, `icon rail and mobile navigation`.

---

## File Structure

```
src/app/globals.css                         tokens, theme mapping, focus rule, component classes
src/app/layout.tsx                          Petrona, Trifecta metadata, theme cookie → html.dark
src/app/favicon.ico, src/app/apple-icon.png copies of public/brand/favicon.ico and app-icon-512.png
src/app/(app)/layout.tsx                    aal2 check (kept), clients query, shell
src/app/(app)/clients/[clientId]/page.tsx   NEW dashboard
src/lib/time.ts                             + localPeriod
src/lib/dashboard/summary.ts                NEW pure KPI math
src/lib/dashboard/load.ts                   NEW server-only queries (RLS)
src/lib/actions/theme.ts                    NEW setTheme
src/lib/pipelines/board.ts                  + StageTotal, stageTotals, BoardCard.value_cents
src/components/ui/button.tsx                restyled
src/components/ui/{dropdown-menu,popover,tooltip}.tsx   NEW via shadcn CLI
src/components/{status-badge,empty-state,app-sidebar,top-bar,dashboard-panels,stage-rail}.tsx   NEW
src/components/{text-field,app-link,collapsible,client-sections,contact-list,pipeline-board,board-card,
  delete-contact-button,delete-stage-button,pipeline-editor,tags-editor,contact-sections}.tsx      changed
src/app/(app)/**/page.tsx, src/app/(auth)/**   class swaps and layout
tests/unit/design/contrast.test.ts          NEW
tests/unit/dashboard/summary.test.ts        NEW
tests/unit/time.test.ts, tests/unit/pipelines/board.test.ts   extended
tests/e2e/design.spec.ts                    NEW (the one new spec; grows task by task)
tests/e2e/users.ts                          + seedDesignData
tests/e2e/clients-contacts.spec.ts          one line ("granted" → "Granted")
```

---

### Task 1: Tokens, fonts, icons and the theme cookie (D1)

**Files:**
- Modify: `src/app/globals.css`, `src/app/layout.tsx`
- Replace: `src/app/favicon.ico` (copy of `public/brand/favicon.ico`)
- Create: `src/app/apple-icon.png` (copy of `public/brand/app-icon-512.png`), `tests/unit/design/contrast.test.ts`, `tests/e2e/design.spec.ts`

**Interfaces:**
- Produces: every token of direction §3 except `--brief` (no assistant card in this pass). Tailwind colors `success`, `success-soft`, `destructive-soft`, `brand`, `brand-soft`, `sidebar-muted`; `font-heading` (= Petrona); `shadow-xs|sm|md` and `inset-shadow-edge`, all theme-aware. Cookie `theme`: `"dark"` gives `<html class="dark">`; any other value or none gives light.

- [ ] **Step 1: Write the failing unit test** `tests/unit/design/contrast.test.ts`. It reads `src/app/globals.css`, takes the `oklch(L C H)` tokens of the `:root` block (light) and of `:root` overlaid with `.dark` (dark), converts OKLCH → OKLab → linear sRGB (CSS Color 4 matrices, clamped to 0–1), and computes WCAG contrast.

```ts
test("the converter reproduces the direction's figures", () => {
  expect(contrast("oklch(1 0 0)", "oklch(0 0 0)")).toBeCloseTo(21, 1);
  expect(ratio("light", "foreground", "background")).toBeCloseTo(17.03, 1);
  expect(ratio("dark", "sidebar-primary", "sidebar")).toBeCloseTo(11.41, 1);
});
const TEXT = 4.5, UI = 3;
const PAIRS: [string, string, number][] = [
  ["foreground", "background", TEXT], ["foreground", "card", TEXT], ["foreground", "muted", TEXT],
  ["muted-foreground", "card", TEXT], ["muted-foreground", "background", TEXT], ["muted-foreground", "muted", TEXT],
  ["primary-foreground", "primary", TEXT], ["secondary-foreground", "secondary", TEXT],
  ["success", "success-soft", TEXT], ["destructive", "destructive-soft", TEXT], ["destructive", "card", TEXT],
  ["primary-foreground", "destructive", TEXT], ["brand", "card", TEXT],
  ["sidebar-foreground", "sidebar", TEXT], ["sidebar-muted", "sidebar", TEXT], ["sidebar-primary", "sidebar", TEXT],
  ["sidebar-accent-foreground", "sidebar-accent", TEXT],
  ["ring", "card", UI], ["ring", "background", UI], ["ring", "muted", UI],
  ["sidebar-ring", "sidebar", UI], ["sidebar-ring", "sidebar-accent", UI], ["input", "card", UI], ["chart-2", "card", UI],
];
test.each(["light", "dark"].flatMap((t) => PAIRS.map((p) => [t, ...p])))("%s: %s on %s is at least %d:1", (theme, fg, bg, min) =>
  expect(ratio(theme, fg, bg)).toBeGreaterThanOrEqual(min));
```

`primary-foreground` on `destructive` is checked in dark too (the direction says "n/a"): the destructive button uses `text-primary-foreground`, which is ink in dark.

- [ ] **Step 2: Write the failing e2e tests** in the new `tests/e2e/design.spec.ts` (outside any describe; no login):

```ts
test("login page: Trifecta title and icons, Petrona loaded, theme from the cookie", async ({ page, context, request }) => {
  await page.goto("/login");
  await expect(page).toHaveTitle(/Trifecta/);
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  expect((await request.get("/favicon.ico")).ok()).toBe(true);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--font-petrona"))).toMatch(/Petrona/);
  await expect(page.locator("body")).toHaveCSS("background-color", "oklch(0.982 0.004 260)");
  await context.addCookies([{ name: "theme", value: "dark", url: "http://localhost:3000" }]);
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expect(page.locator("body")).toHaveCSS("background-color", "oklch(0.165 0.026 263)");
});
test("a tampered theme cookie falls back to light", async ({ page, context }) => {
  await context.addCookies([{ name: "theme", value: '"><script>x</script>', url: "http://localhost:3000" }]);
  await page.goto("/login");
  await expect(page.locator("html")).not.toHaveClass(/dark|script/);
  expect(await page.content()).not.toContain("<script>x</script>");
});
```

- [ ] **Step 3: Run both to see them fail.** `npm test -- tests/unit/design/contrast.test.ts` (FAIL: the neutral shadcn tokens fail several pairs, e.g. `brand` is undefined). `npx playwright test tests/e2e/design.spec.ts` (FAIL: title is "AI CRM").
- [ ] **Step 4: Implement.**
  - `globals.css`: replace the `:root` and `.dark` values with the direction §3 tables exactly, `--radius: 0.5rem`, no `--brief`. Add to `@theme inline`: `--color-success`, `--color-success-soft`, `--color-destructive-soft`, `--color-brand`, `--color-brand-soft`, `--color-sidebar-muted`, `--font-heading: var(--font-petrona)`, `--shadow-xs: var(--elev-xs)`, `--shadow-sm: var(--elev-sm)`, `--shadow-md: var(--elev-md)`, `--inset-shadow-edge: var(--edge)`. Light `--elev-*` and `--edge` are §5's values (ink `oklch(0.205 0.032 262 / a)`). Dark: `--elev-xs: 0 1px 2px oklch(0 0 0 / 0.3)`, `--elev-sm: 0 1px 2px oklch(0 0 0 / 0.3), 0 2px 8px -2px oklch(0 0 0 / 0.4)`, `--elev-md: 0 2px 4px -1px oklch(0 0 0 / 0.4), 0 10px 24px -6px oklch(0 0 0 / 0.5)`, `--edge: inset 0 1px 0 oklch(1 0 0 / 0.05)`. Add `color-scheme: light` to `:root` and `color-scheme: dark` to `.dark`.
  - `layout.tsx`: `Petrona({ variable: "--font-petrona", subsets: ["latin"], weight: ["500", "600"] })` on `<html>`; metadata `title: { default: "Trifecta", template: "%s · Trifecta" }`; the layout becomes `async` and adds `dark` to the html class only when `(await cookies()).get("theme")?.value === "dark"`.
  - `cp public/brand/favicon.ico src/app/favicon.ico` and `cp public/brand/app-icon-512.png src/app/apple-icon.png`.
- [ ] **Step 5: Run both again.** Expected: PASS. Then `npm run typecheck && npm run lint`.
- [ ] **Step 6: Commit.** `git add src/app/globals.css src/app/layout.tsx src/app/favicon.ico src/app/apple-icon.png tests/unit/design/contrast.test.ts tests/e2e/design.spec.ts` and `git commit -m "feat(design): Ink and Brass tokens, Petrona, Trifecta icons and theme cookie"`.

---

### Task 2: Focus, controls, typography and tables (D3, part 1)

**Files:**
- Modify: `src/app/globals.css`, `src/components/ui/button.tsx`, `src/components/text-field.tsx`, `src/components/app-link.tsx`, `src/components/board-card.tsx`, `src/components/pipeline-editor.tsx`, `src/components/tags-editor.tsx`, `src/components/collapsible.tsx`, `src/components/delete-contact-button.tsx`, `src/components/delete-stage-button.tsx`
- Modify (class swaps only): every file listed by `grep -rlE "text-2xl font-semibold|text-lg font-(semibold|medium)|<table" src`
- Test: `tests/e2e/design.spec.ts`

**Interfaces:**
- Consumes: Task 1 tokens and utilities.
- Produces (CSS, `@layer components`): `.page-title` (Petrona 30/36 px, 500, −0.012em), `.section-title` (Petrona 18/24 px, 600, −0.005em), `.meta` (13/20 px, muted foreground), `.card` (`rounded-lg border bg-card text-card-foreground shadow-sm inset-shadow-edge`), `.data-table` (header row 40 px at 12.5 px medium muted, `position: sticky; top: 0` on `thead th` with card background, body rows 52 px with a hairline and `hover:bg-accent`, cells `px-3`; `.num` cells right-aligned `tabular-nums`), `.tab-link` (40 px tall, 2 px transparent bottom border, muted text; `[aria-current]` gets foreground text and a `--brand` border).
- Produces (base layer): `:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px }`; `input, select, textarea` focus offset `0`; `caret-color: var(--brand)` on inputs and textareas; `accent-color: var(--primary)` on checkboxes and radios.
- Produces (`Button`): same props and variant/size names. `default` h-9, `sm` h-8, `icon` size-9, `icon-sm` size-8. `default`: primary fill, `shadow-xs inset-shadow-edge`, hover `oklch(0.31 0.05 262)` (dark: `hover:bg-primary/90`). `outline`: card fill, hairline, `shadow-xs`, hover `bg-accent`. `ghost`: hover `bg-accent`. `destructive`: `bg-destructive text-primary-foreground shadow-xs hover:bg-destructive/90`. Disabled: 50% opacity, `cursor-not-allowed`.

- [ ] **Step 1: Write the failing e2e tests** (no login, `/login`):

```ts
test("titles are Petrona, buttons and labels are Geist", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("font-family", /Petrona/);
  await expect(page.getByRole("button", { name: "Sign in" })).not.toHaveCSS("font-family", /Petrona/);
});
test("focus is a full-strength brass outline, on the field edge for inputs", async ({ page }) => {
  await page.goto("/login"); await hydrated(page);
  await page.getByLabel("Email").focus(); await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
  const email = page.getByLabel("Email");
  await expect(email).toHaveCSS("outline-style", "solid"); await expect(email).toHaveCSS("outline-width", "2px");
  await expect(email).toHaveCSS("outline-color", "oklch(0.53 0.1 72)"); await expect(email).toHaveCSS("outline-offset", "0px");
  await page.getByRole("button", { name: "Sign in" }).focus(); // after a key press, so :focus-visible applies
  await expect(page.getByRole("button", { name: "Sign in" })).toHaveCSS("outline-offset", "2px");
});
test("a form error names the problem with an icon", async ({ page }) => {
  await page.goto("/login"); await hydrated(page);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert").first().locator("svg")).toHaveCount(1);
});
```

- [ ] **Step 2: Run** `npx playwright test tests/e2e/design.spec.ts`. Expected: the three new tests FAIL (h1 is Geist; focus is a box-shadow ring).
- [ ] **Step 3: Implement.**
  - The CSS listed under Produces.
  - Remove `outline-none` and every `focus-visible:ring-*` / `focus-visible:border-*` class from the listed components (`(app)/layout.tsx`'s `<main>` keeps `outline-none`: it is only a skip-link target). Destructive no longer overrides the ring color.
  - `text-field.tsx`: control = `rounded-md border border-input bg-card px-3 text-sm placeholder:text-muted-foreground disabled:bg-muted aria-invalid:border-destructive`, inputs and selects `h-9`. `FormError` shows lucide `CircleAlert` (`size-4`, `aria-hidden`) before the message.
  - `collapsible.tsx`: `<details>` gets `.card` and `group`; `<summary>` is `flex items-center gap-2 font-medium list-none [&::-webkit-details-marker]:hidden` with a `ChevronRight` (`aria-hidden`, `group-open:rotate-90`) before the title. The summary text stays exactly the title (the `expand()` helper matches `^title$`).
  - Both native dialogs: `rounded-lg border bg-popover text-popover-foreground shadow-md p-6`, backdrop ink at 50%, title `.section-title`.
  - Class swaps: `text-2xl font-semibold` → `page-title`; `text-lg font-semibold` and `text-lg font-medium` on `h2` → `section-title`. Every `<table>` gets `data-table`; the per-cell `th`/`td` class constants go away; money cells get `num`. Headings and table structure do not change.
- [ ] **Step 4: Run** `npx playwright test tests/e2e/design.spec.ts tests/e2e/auth.spec.ts tests/e2e/settings.spec.ts` and `npm run typecheck && npm run lint`. Expected: PASS. `grep -rnE "text-2xl font-semibold|ring-ring/50|focus-visible:ring" src` prints nothing.
- [ ] **Step 5: Commit** the listed files: `git commit -m "feat(design): brass focus, restyled buttons, fields, disclosures, dialogs, titles and tables"`.

---

### Task 3: Status badges, empty states and the spec's seeded data (D3, part 2)

**Files:**
- Create: `src/components/status-badge.tsx`, `src/components/empty-state.tsx`
- Modify: `src/components/board-card.tsx`, `src/app/(app)/clients/[clientId]/pipelines/page.tsx`, `src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx`, `src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx`, `src/app/(app)/tasks/page.tsx`, `src/app/(app)/clients/page.tsx`, `src/app/(app)/clients/[clientId]/contacts/page.tsx`
- Modify tests: `tests/e2e/users.ts` (seed), `tests/e2e/design.spec.ts`, `tests/e2e/clients-contacts.spec.ts:182` (`toContainText("granted")` → `toContainText("Granted")`: the consent status is now a badge word, an intentional copy change)

**Interfaces:**
- Produces: `StatusBadge({ status }: { status: string })` → `<span data-slot="status-badge">`, a 24 px pill with a 14 px `aria-hidden` lucide icon and a 12 px/500 word. Known statuses (direction §6 Badges):

  | status | word | icon | fill / text |
  |---|---|---|---|
  | open | Open | CircleDot | secondary / secondary-foreground |
  | won | Won | CircleCheck | success-soft / success |
  | lost | Lost | CircleX | destructive-soft / destructive |
  | overdue | Overdue | TriangleAlert | destructive-soft / destructive |
  | granted | Granted | Check | success-soft / success |
  | revoked | Revoked | X | destructive-soft / destructive |

  Any other value renders the raw text on `secondary` with no icon.
- Produces: `EmptyState({ icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode })`: a 36 px `bg-muted` icon tile, the title in a `<p className="font-medium">` (not a heading) and one `.meta` sentence. No action button.
- Produces (tests): `seedDesignData(clientId: number, assigneeEmail: string): Promise<{ contactId: number; dealId: number }>` in `tests/e2e/users.ts` (service role, test-only). In `design.spec.ts`, a `test.describe.serial("design pass")` block mirroring `pipelines-tasks.spec.ts` (member `e2e-design@example.com` + TOTP in `beforeAll`, `loginWithMfa` in `beforeEach`, `deleteClientsNamed` for both clients and `deleteUserByEmail` in `afterAll`) and the module variables `clientA`, `clientB`, `seeded` used by Tasks 4–8.

Seed (client A; all times relative to now; contacts have no phone):

| kind | rows |
|---|---|
| contacts | Dana Design (source "Google Ads"), Eli Design ("Google Ads"), Fay Design ("Referral"), Gus Design (no source), all created now; Old Design ("Website"), `created_at` = now − 8 days |
| deals, first pipeline (Service and install) | "Design open A" $1,000.00 New Lead, open, contact Dana (returned as `dealId`); "Design open B" $2,500.00 Financing Pending, open; "Design won now" $4,000.00 Sold, won, `closed_at` now; "Design won old" $9,000.00 Sold, won, `closed_at` now − 40 days; "Design lost" $500.00 Lost, lost, `closed_at` now |
| tasks, assigned to the design member, contact Dana | "Design call today", due today 23:59 in America/Chicago (`wallClockToIso`; ponytail: wrong only in the last minute of the local day); "Design overdue", due now − 1 day; "Design tomorrow", due now + 2 days; "Design done", due now − 1 day, `done_at` now |
| consent | Dana: email, marketing, granted, source "e2e", captured now |

Dana's id is returned as `contactId`. If a trigger resets `created_at` on insert, set it with an update afterwards.

- [ ] **Step 1: Write the failing e2e tests:**

```ts
test("setup: two clients, one seeded", async ({ page }) => {
  // New client form twice, America/Chicago, HVAC pack:
  // A = `E2E Design ${stamp} Smith Heating and Air Conditioning of Greater Chicagoland` (72+ characters), B = `E2E Design Empty ${stamp}`
  // read the ids from the /clients/<id>/contacts URL; seeded = await seedDesignData(clientA, memberEmail)
});
test("status badges show an icon and a word", async ({ page }) => {
  await page.goto(`/clients/${clientA}/pipelines`);
  const won = page.getByRole("region", { name: "Sold", exact: true }).getByRole("listitem").filter({ hasText: "Design won now" });
  await expect(won).toContainText("Status: Won");
  await expect(won.locator('[data-slot="status-badge"] svg')).toHaveCount(1);
  await page.goto(`/clients/${clientA}/contacts/${seeded.contactId}`);
  await expect(page.getByRole("table", { name: "Consent in force" }).locator('[data-slot="status-badge"]')).toHaveText("Granted");
  await page.goto("/tasks");
  await expect(page.getByRole("listitem").filter({ hasText: "Design overdue" }).locator('[data-slot="status-badge"]')).toHaveText("Overdue");
});
test("empty states: icon tile, title and one sentence", async ({ page }) => {
  await page.goto(`/clients/${clientB}/contacts`);
  await expect(page.getByText("No contacts yet", { exact: true })).toBeVisible();
  await expect(page.getByText("Add one or import a CSV file.")).toBeVisible();
});
test("the destructive button keeps the brass focus ring", async ({ page }) => {
  await page.goto(`/clients/${clientA}/contacts/${seeded.contactId}`);
  await page.getByRole("button", { name: "Delete contact" }).focus();
  await expect(page.getByRole("button", { name: "Delete contact" })).toHaveCSS("outline-color", "oklch(0.53 0.1 72)");
});
```

- [ ] **Step 2: Run** `npx playwright test tests/e2e/design.spec.ts`. Expected: FAIL (no `status-badge` slot, old empty text).
- [ ] **Step 3: Implement** the two components. Use `StatusBadge` for: the board card (`<span className="sr-only">Status: </span><StatusBadge …/>` in place of "Status: <strong>"), the pipelines list Status cell, the contact page's Opportunities Status cell and Consent Status cell, the deal page's Status `dd` (badge only, no prefix), and the My tasks "Overdue" marker (replaces `<strong>Overdue, </strong>`; "Due …" stays its own text). Use `EmptyState` for: clients list ("No clients yet" / "Create the first one to start adding contacts and deals."), contacts list ("No contacts yet" / "Add one or import a CSV file."; filtered: "No contacts match these filters" / "Change the tag or segment, or clear the filters."), pipelines list view ("No deals in this pipeline yet" / "Add a deal from a contact's page."), My tasks ("No open tasks" or "No open tasks for this client" / "Tasks assigned to you show here, soonest due first."). Then the seed helper and the `clients-contacts.spec.ts` line.
- [ ] **Step 4: Run** `npx playwright test tests/e2e/design.spec.ts tests/e2e/clients-contacts.spec.ts tests/e2e/pipelines-tasks.spec.ts tests/e2e/crm-flow.spec.ts` and `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the listed files: `git commit -m "feat(design): status badges with icon and word, empty states"`.

---

### Task 4: Client dashboard (D5)

**Files:**
- Create: `src/app/(app)/clients/[clientId]/page.tsx`, `src/lib/dashboard/summary.ts`, `src/lib/dashboard/load.ts`, `src/components/dashboard-panels.tsx`, `tests/unit/dashboard/summary.test.ts`
- Modify: `src/lib/time.ts`, `tests/unit/time.test.ts`, `src/app/(app)/clients/page.tsx` and `src/app/(app)/clients/[clientId]/layout.tsx` (the client name links go to `/clients/<id>`), `tests/e2e/design.spec.ts`

**Interfaces:**
- Consumes: `wallClockToIso`, `formatMoney`, `formatDateTime`, `contactName`, `getClient`, `getUserId`, `parseId`, `rows`, `DoneButton`, `StatusBadge`, `EmptyState`, `.card`.
- Produces:
  - `localPeriod(unit: "day" | "week" | "month", now: Date, timeZone: string): { start: string; end: string }` (ISO instants, `[start, end)`). Weeks start on Monday 00:00 in the client's zone. Parity Task 28's `today` / `this_week` / `this_month` presets should reuse it.
  - `summarizeDashboard(input: DashboardInput): DashboardSummary` with
    `DashboardInput = { pipelines: { id: number; name: string }[]; stages: { id: number; name: string; kind: string; pipeline_id: number }[]; openDeals: { pipeline_id: number; stage_id: number; value_cents: number }[]; wonValues: number[]; leadSources: (string | null)[] }` (pipelines and stages in position order) and
    `DashboardSummary = { open: { valueCents: number; deals: number }; won: { valueCents: number; deals: number; averageCents: number | null }; leads: { count: number; sources: { label: string; count: number }[] }; pipeline: { id: number; name: string; deals: number; valueCents: number; stages: { id: number; name: string; deals: number; valueCents: number }[] } | null }`.
    Rules: average = rounded mean, `null` with no deals; sources = top 3 by count, then label; null or blank → "No source"; the stage panel is the first pipeline's open-kind stages in order, zeros included; no pipeline → `null`.
  - `loadDashboard(clientId: number, timeZone: string, now: Date): Promise<DashboardSummary & { tasks: { today: number; overdue: number; due: DueTask[] } }>` (`import "server-only"`, RLS client), `DueTask = { id: number; title: string; due_at: string; contact_id: number | null; contact: string | null }`. Sums read every row (`max_rows` is 1000): a small `allRows` loop over `.range()` pages of 1000 ordered by id (comment `ponytail: one row per open deal; switch the stage part to opportunity_stage_totals (parity Task 28) when it lands`). Tasks = the viewer's open tasks of this client (the same set as `/tasks?client=<id>`): overdue = `due_at < now`, today = `now ≤ due_at < day end`, both by `count: "exact", head: true`; `due` = the first 10 with `due_at < day end`, by `due_at`.
  - Route `/clients/<id>`: h1 "Dashboard"; `.meta` line "<client> · <weekday, month day> · <h:mm AM> in <city>" (client zone; city = last segment of the time zone with `_` as spaces). `<section aria-label="Key numbers">`, one card split by hairlines into four cells (label, 30 px value, context line, arrow link):

    | label | value | context | link (aria-label) |
    |---|---|---|---|
    | Open pipeline value | open value | "N open deals" | `/clients/<id>/pipelines` ("Open the pipeline board") |
    | Won this month | won value | "N deals · average $X" (no average at 0) | `/clients/<id>/pipelines?view=list` ("Open the deal list") |
    | Your tasks due today | today + overdue | "N today · N overdue" (overdue with `TriangleAlert` + word, destructive) | `/tasks?client=<id>` ("Open your task list") |
    | New leads this week | count | "Since Mon, Oct 5 · Google Ads 2 · Referral 1 · No source 1" | `/clients/<id>/contacts` ("Open contacts") |

    Below, two `<section aria-labelledby>` panels named by their h2: the stage panel (`.card`, h2 = pipeline name; with no pipeline, `EmptyState` "No pipelines yet" / "Pipelines come from the client's industry pack."; `.meta` "Open value by stage · N deals · $X", "View board" link; one row per stage: name, a 12 px `bg-chart-2` bar with 4 px rounded ends proportional to the largest value, value and "N deals" in `tabular-nums`) and "Due today" (`.card`, h2 "Due today", "All tasks" link to `/tasks?client=<id>`; each task: title, contact link, `StatusBadge overdue` or the due time, `DoneButton`; empty: `EmptyState` "No tasks due today" / "Tasks assigned to you that are due today or overdue show here."). No assistant card.

- [ ] **Step 1: Write the failing unit tests.**

```ts
// tests/unit/time.test.ts
test("localPeriod day on the DST change is 25 hours in Chicago", () =>
  expect(localPeriod("day", new Date("2026-11-01T12:00:00Z"), "America/Chicago")).toEqual({ start: "2026-11-01T05:00:00.000Z", end: "2026-11-02T06:00:00.000Z" }));
test("localPeriod week starts on Monday in the client's zone", () =>
  expect(localPeriod("week", new Date("2026-10-08T15:00:00Z"), "America/Chicago")).toEqual({ start: "2026-10-05T05:00:00.000Z", end: "2026-10-12T05:00:00.000Z" }));
test("localPeriod month uses the local date, not UTC's", () =>
  expect(localPeriod("month", new Date("2026-10-01T03:00:00Z"), "America/Chicago")).toEqual({ start: "2026-09-01T05:00:00.000Z", end: "2026-10-01T05:00:00.000Z" }));
test("localPeriod month east of UTC", () =>
  expect(localPeriod("month", new Date("2026-10-31T16:00:00Z"), "Asia/Tokyo").start).toBe("2026-10-31T15:00:00.000Z"));
// tests/unit/dashboard/summary.test.ts
test("sums open deals across pipelines", ...)           // open.valueCents = sum, open.deals = count
test("won average is the rounded mean", ...)            // [100, 201] → averageCents 151
test("an empty client summarizes to zeros and no average", () =>
  expect(summarizeDashboard({ pipelines: [p], stages: [s1, s2], openDeals: [], wonValues: [], leadSources: [] })).toMatchObject({
    open: { valueCents: 0, deals: 0 }, won: { valueCents: 0, deals: 0, averageCents: null }, leads: { count: 0, sources: [] },
    pipeline: { stages: [{ deals: 0, valueCents: 0 }, { deals: 0, valueCents: 0 }] } }));
test("no pipelines means no stage panel", ...)          // pipeline === null
test("top three lead sources, blank as No source, ties by name", ...) // ["Referral","Google Ads","Google Ads",null,"","Website","Zillow"] → Google Ads 2, No source 2, Referral 1
test("the stage panel shows only the first pipeline's open stages, in order", ...)
```

- [ ] **Step 2: Write the failing e2e tests** (inside the serial block):

```ts
test("dashboard: key numbers, stage panel and due today", async ({ page }) => {
  await page.goto(`/clients/${clientA}`);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const kpis = page.getByRole("region", { name: "Key numbers" });
  for (const text of ["$3,500.00", "2 open deals", "$4,000.00", "1 deal · average $4,000.00", "1 today · 1 overdue", "Google Ads 2 · Referral 1 · No source 1"])
    await expect(kpis).toContainText(text);
  await expect(page.getByRole("region", { name: "Service and install" })).toContainText("Open value by stage · 2 deals · $3,500.00");
  const due = page.getByRole("region", { name: "Due today" });
  await expect(due).toContainText("Design overdue"); await expect(due).toContainText("Design call today");
  await expect(due).not.toContainText("Design tomorrow"); await expect(due).not.toContainText("Design done");
  await expect(page).toHaveURL(/\/clients\/\d+$/); // no contact data in the address
});
test("an empty client's dashboard shows zeros and empty states", async ({ page }) => {
  await page.goto(`/clients/${clientB}`);
  const kpis = page.getByRole("region", { name: "Key numbers" });
  await expect(kpis).toContainText("$0.00"); await expect(kpis).toContainText("0 open deals"); await expect(kpis).not.toContainText("NaN");
  await expect(page.getByText("No tasks due today", { exact: true })).toBeVisible();
});
```

- [ ] **Step 3: Run** `npm test -- tests/unit/time.test.ts tests/unit/dashboard` and `npx playwright test tests/e2e/design.spec.ts -g dashboard`. Expected: FAIL (missing exports, 404).
- [ ] **Step 4: Implement** the Interfaces. `localPeriod`: read the local date through `Intl.DateTimeFormat(…, { timeZone })` parts, step back to Monday for weeks or day 1 for months, step forward one unit for the end, and turn each local midnight into an instant with `wallClockToIso`. The page uses `parseId` and `getClient` like the other client pages.
- [ ] **Step 5: Run** the same commands plus `npx playwright test tests/e2e/clients-contacts.spec.ts` and `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 6: Commit** the listed files: `git commit -m "feat(dashboard): client dashboard with key numbers, stage panel and due today"`.

---

### Task 5: App shell (D2)

**Files:**
- Create via CLI: `npx shadcn add dropdown-menu popover tooltip --yes` → `src/components/ui/{dropdown-menu,popover,tooltip}.tsx`. Afterwards `git status` shows only these three new files (revert anything the CLI changed in `globals.css` or `button.tsx`). Replace any `ring-ring/50` or `outline-hidden` focus classes in them with the global focus rule; add `motion-reduce:animate-none` to their popups.
- Create: `src/components/app-sidebar.tsx`, `src/components/top-bar.tsx`, `src/lib/actions/theme.ts`
- Modify: `src/app/(app)/layout.tsx`, `src/app/(app)/clients/[clientId]/layout.tsx`, `src/components/client-sections.tsx` (delete `ClientSections`), `src/app/(app)/clients/[clientId]/contacts/page.tsx`, `src/components/contact-list.tsx`, `tests/e2e/design.spec.ts`

**Interfaces:**
- Consumes: Task 1 sidebar tokens, Task 2 `Button`, `SignOutButton`, the `/clients/<id>` route (Task 4).
- Produces:
  - `type SidebarClient = { id: number; name: string; city: string; pack: string | null }`. `city` comes from the time zone; `pack` is "<pack name> pack v<version>" from a `packs` (`key, name`) lookup, or `null`. Built in `(app)/layout.tsx` from one RLS query (`clients`: `id, name, timezone, pack_key, pack_version`, by name) that runs after the kept `getClaims` / `aal2` redirects.
  - `AppSidebar({ clients }: { clients: SidebarClient[] })` and `SidebarContent({ clients, rail }: { clients: SidebarClient[]; rail: boolean })` (client components). The current client is `/^\/clients\/(\d+)(?:\/|$)/` on `usePathname()`, if it is in `clients`.
  - `TopBar({ email, clients }: { email: string; clients: SidebarClient[] })`. It holds `SearchEntry`, which parity Task 27 replaces with the Ctrl K trigger.
  - `setTheme(theme: "light" | "dark"): Promise<void>` (`"use server"`, zod enum; other input is ignored). Sets cookie `theme`: `path=/`, one year, `sameSite: "lax"`, `httpOnly`, `secure` in production.
  - `ContactList` gains `focusSearch?: boolean` (the search field gets `autoFocus`); the contacts page passes `searchParams.search === "1"`.
- Layout: `<aside>` is `sticky top-0 h-dvh`, ink in both themes, `[--ring:var(--sidebar-ring)]`. It is `hidden` below 768 px, a 72 px icon rail from 768 to 1279 px (labels `sr-only`, base-ui tooltips hidden at `xl`, `logo-mark-white.png`, monogram only), and 256 px from 1280 px. The column next to it is `min-w-0`. `<main id="main">` is full width with `px-8 pt-7` (`px-4` below 768). The top bar is 64 px, card color, hairline bottom border, not sticky.
- Sidebar, top to bottom:
  1. Logo `next/image` `/brand/logo-horizontal-white.png` (1153×288, `h-[34px] w-auto`), alt "Trifecta home", linking to `/clients`.
  2. Client switcher (`DropdownMenu`). Trigger `aria-label` "Switch client. Current client: <name>" (or "Choose a client"); serif brass monogram (initials of the first two words), name (14 px semibold, truncated), "<city> · <pack>" in `sidebar-muted`, `ChevronsUpDown`. Items are base-ui `Menu.LinkItem` rendered as Next `Link` to `/clients/<id>`, one per client. Typeahead is the search. With no clients: one disabled item "No clients yet".
  3. One `<nav aria-label="Main">` with two `<ul>`s labelled by `<p>` "Workspace" and "Agency". Items are 36 px with an 18 px icon; the active item gets the `sidebar-accent` fill, a 1 px inset hairline, `sidebar-accent-foreground` text and a brass icon. No counts.

    | group | text | href | `aria-current` |
    |---|---|---|---|
    | Workspace (only with a current client) | Dashboard (`LayoutDashboard`) | `/clients/<id>` | "page" on exact match |
    | | Contacts (`Users`) | `/clients/<id>/contacts` | "page" on exact, "true" below it |
    | | Pipelines (`SquareKanban`) | `/clients/<id>/pipelines` | "page" on exact, "true" below it |
    | | Settings (`Settings`) | `/clients/<id>/settings/locations` | "true" under `/clients/<id>/settings/` |
    | Agency | All clients (`Building2`) | `/clients` | "page" on exact |
    | | My tasks (`ListChecks`) | `/tasks` | "page" on exact |
    | | Industry packs (`Package`) | `/packs` | "page" on exact, "true" below it |

- Top bar (a `<header>`, so it is the page's `banner`): left, below 768 px, an icon button "Open navigation" that `showModal()`s a native `<dialog>` (left sheet, `SidebarContent rail={false}`, a "Close navigation" button; closes on Escape and on pathname change). `SearchEntry` (client pages only): a link styled as a 440 px field (`Search` icon + visible text "Search contacts", no `aria-label`) to `/clients/<id>/contacts?search=1`; already on that contacts page it prevents navigation and focuses `#q`. Right: the user menu (`Popover`), whose trigger shows initials and the email and whose popup holds the email, "Theme" with two `aria-pressed` buttons "Light" / "Dark" (`type="button"`, call `setTheme` then `router.refresh()`; no form) and `SignOutButton`.
- `[clientId]/layout.tsx` keeps only the breadcrumb (`.meta`): "Clients" / "<client>" (link to `/clients/<id>`).

- [ ] **Step 1: Write the failing e2e tests** (serial block):

```ts
test("sidebar: one Main navigation, current page marked", async ({ page }) => {
  await page.goto(`/clients/${clientA}/contacts`);
  const nav = page.getByRole("navigation", { name: "Main" });
  for (const name of ["Dashboard", "Contacts", "Pipelines", "Settings", "All clients", "My tasks", "Industry packs"])
    await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Contacts", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("img", { name: "Trifecta home" })).toBeVisible();
});
test("client switcher works by keyboard", async ({ page }) => {
  await page.goto(`/clients/${clientA}`);
  const trigger = page.getByRole("button", { name: /^Switch client\. Current client: E2E Design \d+ Smith/ });
  await trigger.focus(); await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: `E2E Design Empty ${stamp}` })).toBeVisible();
  await page.keyboard.press("Escape"); await expect(trigger).toBeFocused();
  await page.keyboard.press("Enter"); await page.getByRole("menuitem", { name: `E2E Design Empty ${stamp}` }).focus(); await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/clients/${clientB}$`));
  await expect(page.getByRole("button", { name: `Switch client. Current client: E2E Design Empty ${stamp}` })).toBeVisible();
});
test("long client name never widens the page", async ({ page }) => {
  for (const [width, height] of [[1440, 900], [1024, 800], [375, 812]]) {
    await page.setViewportSize({ width, height }); await page.goto(`/clients/${clientA}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});
test("icon rail and mobile navigation", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 800 }); await page.goto(`/clients/${clientA}`);
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Pipelines", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 }); await page.reload();
  const open = page.getByRole("button", { name: "Open navigation" });
  await open.click(); await expect(page.getByRole("dialog").getByRole("navigation", { name: "Main" })).toBeVisible();
  await page.keyboard.press("Escape"); await expect(page.getByRole("dialog")).toBeHidden(); await expect(open).toBeFocused();
});
test("theme switch persists; sign out from the user menu", async ({ page }) => {
  await page.goto(`/clients/${clientA}`);
  await page.getByRole("button", { name: /e2e-design@example\.com/ }).click();
  await page.getByRole("button", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/); await page.reload(); await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await page.getByRole("button", { name: /e2e-design@example\.com/ }).click(); await page.getByRole("button", { name: "Light" }).click();
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
  await page.getByRole("button", { name: /e2e-design@example\.com/ }).click(); await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
});
test("search entry opens the client's contact search, with no term in the address", async ({ page }) => {
  await page.goto(`/clients/${clientA}`);
  await page.getByRole("link", { name: "Search contacts" }).click();
  await expect(page).toHaveURL(new RegExp(`/clients/${clientA}/contacts\\?search=1$`));
  await expect(page.getByLabel("Search", { exact: true })).toBeFocused();
});
```

- [ ] **Step 2: Run** `npx playwright test tests/e2e/design.spec.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** `npx playwright test tests/e2e/design.spec.ts tests/e2e/auth.spec.ts tests/e2e/pipelines-tasks.spec.ts tests/e2e/settings.spec.ts tests/e2e/sync-settings.spec.ts tests/e2e/clients-contacts.spec.ts` and `npm run typecheck && npm run lint`. Expected: PASS with no edits to the older specs.
- [ ] **Step 5: Commit** the listed files: `git commit -m "feat(shell): ink sidebar with client switcher, top bar with search entry and user menu"`.

---

### Task 6: Pipeline board with the stage rail (D4, board)

**Files:**
- Create: `src/components/stage-rail.tsx`
- Modify: `src/lib/pipelines/board.ts`, `src/components/pipeline-board.tsx`, `src/components/board-card.tsx`, `src/app/(app)/clients/[clientId]/pipelines/page.tsx`, `tests/unit/pipelines/board.test.ts`, `tests/e2e/design.spec.ts`

**Interfaces:**
- Consumes: `withMoves`, `StatusBadge`, `.card`, `.tab-link`.
- Produces:
  - `BoardCard` gains `value_cents: number`.
  - `type StageTotal = { stage_id: number; deals: number; value_cents: number }`, the same shape as parity Task 29's.
  - `stageTotals(stages: BoardStage[], cards: Pick<BoardCard, "stage_id" | "value_cents">[]): StageTotal[]`: every stage, in stage order, zeros included.
  - `StageRail({ stages, totals }: { stages: BoardStage[]; totals: StageTotal[] })`: `<nav aria-label="Jump to stage">`, one card, one equal cell per stage (`grid-flow-col auto-cols-fr`, `min-w-0`, truncated names), each a plain `<a href="#col-<stageId>">` whose text is the stage name, the total (`tabular-nums`) and "N deals"; won and lost cells start with `CircleCheck` / `CircleX` (`aria-hidden`). Parity Task 29 passes server totals instead.
- `PipelineBoard` computes `stageTotals(stages, cards)` from the cards with moves applied, so the rail and headers follow optimistic moves. Columns: `id="col-<stageId>"`, 256 px wide, `bg-muted` tray, 12 px gap. Header: the `h2` (13.5 px semibold Geist; won/lost icon inside, `aria-hidden`; text exactly the stage name), a count chip outside the `h2`, then the total (15 px semibold `tabular-nums`) and the qualifier "open value", "won value" or "lost value" by stage kind. An empty column shows a dashed drop zone with "No deals at this stage" / "Drag a deal here, or choose a stage on any card and press Move." Cards: `.card`-like `rounded-md bg-card border shadow-xs p-3`, title link 13.5 px medium, contact 12.5 px muted, value 14 px semibold `tabular-nums`, then the sr-only "Status: " + badge; the stage select and Move button stay.
- Pipelines page: passes `value_cents`; when more than `DEAL_LIMIT` deals exist, the rail is followed by `.meta` "Totals cover the newest 500 deals." (`ponytail:` comment naming parity Tasks 28–29). The pipeline switch is a row of `.tab-link`s (the current one stays a `<span aria-current="page">`). Board/List is a segmented control: same links and spans, the selected half a card-colored chip with `shadow-xs`.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/pipelines/board.test.ts
test("stageTotals returns every stage in order, zeros included", () =>
  expect(stageTotals([s(1), s(2), s(3)], [{ stage_id: 3, value_cents: 500 }, { stage_id: 1, value_cents: 100 }, { stage_id: 3, value_cents: 250 }])).toEqual([
    { stage_id: 1, deals: 1, value_cents: 100 }, { stage_id: 2, deals: 0, value_cents: 0 }, { stage_id: 3, deals: 2, value_cents: 750 }]));
test("a moved card counts in its new stage", ...) // stageTotals(stages, withMoves(cards, moves))
```

```ts
// tests/e2e/design.spec.ts (serial block)
test("pipeline board: stage rail totals and column qualifiers", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/clients/${clientA}/pipelines`);
  const rail = page.getByRole("navigation", { name: "Jump to stage" });
  await expect(rail.getByRole("link", { name: /^New Lead/ })).toContainText("$1,000.00");
  await expect(rail.getByRole("link", { name: /^Sold/ })).toContainText("$13,000.00");
  await expect(rail.getByRole("link", { name: /^Sold/ })).toContainText("2 deals");
  await expect(page.getByRole("region", { name: "Sold", exact: true })).toContainText("won value");
  await rail.getByRole("link", { name: /^Lost/ }).click();
  await expect(page.getByRole("region", { name: "Lost", exact: true })).toBeInViewport();
});
test("the board's rail and columns stay inside the board", async ({ page }) => {
  for (const width of [1440, 1280]) {
    await page.setViewportSize({ width, height: 900 }); await page.goto(`/clients/${clientA}/pipelines`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});
```

- [ ] **Step 2: Run** `npm test -- tests/unit/pipelines/board.test.ts` and `npx playwright test tests/e2e/design.spec.ts -g board`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same plus `npx playwright test tests/e2e/pipelines-tasks.spec.ts tests/e2e/crm-flow.spec.ts tests/e2e/settings.spec.ts` and `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the listed files: `git commit -m "feat(board): stage rail, column totals and restyled deal cards"`.

---

### Task 7: Remaining screens (D4)

**Files:**
- Modify: `src/app/(app)/clients/page.tsx`, `src/app/(app)/clients/new/page.tsx`, `src/app/(app)/clients/[clientId]/contacts/page.tsx`, `src/components/contact-list.tsx`, `src/components/contact-table.tsx`, `src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx`, `src/components/contact-sections.tsx`, `src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx`, `src/app/(app)/tasks/page.tsx`, `src/app/(app)/clients/[clientId]/settings/layout.tsx`, `src/components/client-sections.tsx` (`Sections` links get `.tab-link`), the settings sub-pages, `src/app/(app)/packs/page.tsx`, `src/app/(app)/packs/[key]/[version]/page.tsx`, `src/components/pack-sections.tsx`, `src/app/(auth)/layout.tsx`, `tests/e2e/design.spec.ts`

**Interfaces:**
- Consumes: Tasks 2–3 classes and components. Markup moves and class names only: no heading text, label, button name, region name or table caption changes.
- Screens:
  - Clients list: the table inside a `.card`; name links go to the dashboard (Task 4).
  - Contacts: one `.card` holding a toolbar row (the search form with a 288 px field, then the Tag/Segment filter form) and the table; tags stay comma text (chips with "+N" wait for parity Task 26).
  - Contact detail: from 1400 px wide, a grid `316px minmax(0,1fr) 328px`: left = Edit contact, Details, Custom fields; center = Notes and timeline; right = Tasks, Opportunities, Consents. Below that, one column in the same order (DOM order = visual order = focus order). Each `Section` is a `.card` with a `.section-title`.
  - Deal detail, My tasks (each task a card row, `DoneButton` on the right), Settings (h1, a hairline row of `.tab-link`s, each section a `.card`), Packs and pack detail: `.card` sections and `.data-table`s.
  - Auth layout: a centered 400 px column on the page background: logo (`logo-horizontal-dark.png` in light, `logo-horizontal-white.png` in dark via `dark:hidden` / `hidden dark:block`, alt "Trifecta", 32 px tall) above a `.card` (`p-6`) holding the page.

- [ ] **Step 1: Write the failing e2e tests** (serial block, 1440×900):

```ts
test("contact detail at 1440 shows three columns", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/clients/${clientA}/contacts/${seeded.contactId}`);
  const [about, timeline, right] = await Promise.all(["Details", "Notes and timeline", "Opportunities"].map((name) => page.getByRole("region", { name, exact: true }).boundingBox()));
  expect(about!.x).toBeLessThan(timeline!.x); expect(timeline!.x).toBeLessThan(right!.x);
  expect(Math.round(about!.width)).toBe(316); expect(Math.round(right!.width)).toBe(328);
});
test("tables: 40 px header, 52 px rows", async ({ page }) => {
  await page.goto("/clients");
  expect(Math.round((await page.locator("table.data-table thead th").first().boundingBox())!.height)).toBe(40);
  expect(Math.round((await page.locator("table.data-table tbody tr").first().boundingBox())!.height)).toBe(52);
});
test("settings tabs mark the current page with a brass underline", async ({ page }) => {
  await page.goto(`/clients/${clientA}/settings/locations`);
  const tab = page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Locations", exact: true });
  await expect(tab).toHaveCSS("border-bottom-color", "oklch(0.53 0.1 72)"); await expect(tab).toHaveCSS("border-bottom-width", "2px");
});
// outside the serial block, signed out:
test("auth pages show the logo without a slogan", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("img", { name: "Trifecta" }).first()).toHaveAttribute("src", /logo-horizontal-dark/);
});
```

- [ ] **Step 2: Run** `npx playwright test tests/e2e/design.spec.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the screens.
- [ ] **Step 4: Run** `npm run test:e2e` (all specs) and `npm run typecheck && npm run lint`. Expected: PASS. A failure in an older spec means a name or structure changed by accident: fix the markup, not the spec.
- [ ] **Step 5: Commit** the listed files: `git commit -m "feat(design): restyle clients, contacts, contact and deal detail, tasks, settings, packs and auth"`.

---

### Task 8: Visual review screenshots and the full suite

**Files:**
- Modify: `tests/e2e/design.spec.ts`

**Interfaces:**
- Consumes: `clientA`, `seeded` (Task 3).
- Produces: `test-results/design/<screen>-<light|dark>.png` (gitignored; Playwright empties `test-results/` at the start of each run, so the files are those of the last run).

- [ ] **Step 1: Write the test.** At 1440×900, for each theme (set with `context.addCookies([{ name: "theme", value, url }])`; light = cookie removed), visit each screen, check its landmarks, then `page.screenshot({ path, fullPage: true })`:

  | screen | path | h1 |
  |---|---|---|
  | dashboard | `/clients/<A>` | Dashboard |
  | clients | `/clients` | Clients |
  | contacts | `/clients/<A>/contacts` | Contacts |
  | contact | `/clients/<A>/contacts/<contactId>` | Dana Design |
  | pipeline | `/clients/<A>/pipelines` | Pipelines |
  | deal | `/clients/<A>/opportunities/<dealId>` | Design open A |
  | tasks | `/tasks` | My tasks |
  | settings | `/clients/<A>/settings/locations` | Settings |
  | packs | `/packs` | Packs |
  | login | `/login` (signed out) | Sign in |
  | mfa | `/mfa` (after the password step) | Enter your code |
  | set-password | `/set-password` (after the password step) | Choose a password |

  Landmarks: `getByRole("main")` is visible and `getByRole("heading", { level: 1 })` has the h1 text. App screens also have `getByRole("navigation", { name: "Main" })` and `getByRole("banner")` (the top bar is a `<header>`). The dashboard also has `getByRole("region", { name: "Key numbers" })` and the pipeline `getByRole("navigation", { name: "Jump to stage" })`.
- [ ] **Step 2: Run** `npx playwright test tests/e2e/design.spec.ts -g screenshots`. Expected: PASS, and 24 PNG files in `test-results/design/`. Open a few light and dark ones next to `docs/design/mockup-*.png` and fix visible gaps in the owning task's files.
- [ ] **Step 3: Run everything.** `npm test`, `npm run typecheck`, `npm run lint`, `npm run test:e2e`. Expected: all PASS; record the exact pass counts in the report.
- [ ] **Step 4: Commit.** `git add tests/e2e/design.spec.ts` and `git commit -m "test(e2e): light and dark screenshots of every main screen for visual review"`.

---

## Decisions this plan makes where the direction is open

- **Assistant brief: omitted** (no card, no `--brief` token). A preview card with invented findings would show staff data that does not exist, and the direction's own rule says the card "always states its source". The AI sub-project adds the card and the token together.
- **Destructive button text** uses `--primary-foreground` (light text in light theme, ink in dark). Light text on the dark-theme destructive fill (#f17871) would fail AA. Task 1 pins both themes.
- **Dark shadows** ("0.3 to 0.5"): xs 0.3; sm 0.3 + 0.4; md 0.4 + 0.5; edge highlight 0.05.
- **Nav items**: the mockup's workspace "Tasks" and "Imports and sync" have no per-client page, so they are left out (import is under Contacts, sync under Settings). No nav counts: they cost queries and would change link names the specs match exactly. No sync-health footer, help or notifications buttons: not in this pass's scope.
- **Searchable client list** = the menu's built-in typeahead; full search comes with Ctrl K (parity Task 27). The top-bar entry says "Search contacts" because that is all it searches; the parity plan's "Before Task 19" lists `Command` among design-pass pieces, but per this brief it stays in Task 27.
- **Column qualifiers** read "open value / won value / lost value", not "won in October": board totals are not filtered by close date. They cover the loaded deals (at most 500, with a note) until parity Tasks 28–29 supply server totals.
- **Dashboard heading** is "Dashboard", not a greeting: users have no display name in the schema, and the time of day would be the client's zone, not the viewer's. The tasks KPI counts the viewer's tasks so it matches its list (`/tasks?client=<id>`) and says "Your". Weeks start on Monday in the client's zone and the context line names the start date. The "+$22,400 since Sep 30" trend is omitted (no history is stored).
- **Contact detail on phones** keeps the DOM order instead of "timeline first", so the visual order matches the focus order (WCAG 1.3.2, 2.4.3).
- **Theme**: Light and Dark in the user menu, stored in a cookie, light by default; no "System" option. The user's role is not shown until the parity role work (Tasks 20 and 24).
- **Tables** are a `.data-table` class on native tables, not the shadcn `Table` component; parity UI tasks use the same class.
- **Not built** (direction §6–7, deferred): the rail's on-screen brass bar, the card footer (next task, days in stage), the board's right-edge fade, the button spinner, and the motion choreography.

## Self-review

- Coverage: §3 tokens and contrast → Task 1. §4 type → Tasks 1–2. §5 radius, shadow, spacing → Tasks 1–2 and 6–7. §6 sidebar, top bar → Task 5; page header, tabs → Tasks 2 and 7; contacts table → Tasks 2 and 7; board → Task 6; badges, empty states, buttons, inputs, focus → Tasks 2–3; dashboard → Task 4; contact detail → Task 7. §9 steps 1–5 → Tasks 1–7, with `Command` left to parity Task 27. The brief's items D1–D5, the screenshot spec and "existing specs pass" → Tasks 1–8.
- Names checked across tasks: `StatusBadge`, `EmptyState`, `seedDesignData`, `clientA` / `clientB` / `seeded`, `localPeriod`, `summarizeDashboard`, `loadDashboard`, `SidebarClient`, `SidebarContent`, `setTheme`, `focusSearch`, `StageTotal`, `stageTotals`, `StageRail`, `value_cents`.
- Only one existing spec line changes (Task 3, "granted" → "Granted"). Every other selector risk is listed under Global Constraints.
