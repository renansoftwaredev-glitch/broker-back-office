# Business Breakdown & Proposal Generator (sub-project 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a proposal from an AI-agency deal in Trifecta's own CRM: what the business needs and why, the money and time at stake, the software it can stop paying for, two priced options, a guarantee and next steps. Every number carries a label, only live modules count, and the proposal goes out as a private, versioned link that prints to PDF.

**Architecture:** A pure builder (`buildProposal`) turns a saved draft, the industry pack's validated ROI block, the agency's offer, the module registry and the price catalog into a JSON snapshot of only what the prospect may see. The editor's live preview and the public page render that snapshot with the same component. Sending rebuilds the snapshot on the server and runs `factsCheck`. It then calls one `security invoker` SQL function that freezes the version, writes the timeline and moves the deal forward. The public page `/p/<token>` reads through the only anon-executable function, `proposal_view`, which takes the raw token and compares its SHA-256. A view is recorded only by a server action that a client component calls after load. Prices, proposals and versions are readable by owners and admins only, as `client_billing` is.

**Tech Stack:** Next.js 16.4 App Router, React 19.3, TypeScript strict, Tailwind 4.3, Supabase Postgres with RLS, zod 4.6, Vitest 5, Playwright 1.64, pgTAP. One new dev dependency: `@axe-core/playwright` (spec §13).

**Spec:** `docs/superpowers/specs/2026-10-08-proposal-generator-design.md` is the authority. Renan approved it on 2026-10-08 with every recommended default. Decision 1 (plan prices) stays his open item, and Decision 2 says GoHighLevel-delivered services count as live module by module, marked "managed stack", with text-back excluded. The conventions in `docs/superpowers/rulings/2026-10-07-core-crm-rulings.md` are binding. Task 8 adds ruling 52, which amends ruling 12. `AGENTS.md` applies: this Next.js differs from training data. The plan relies on these docs in `node_modules/next/dist/docs/01-app/`, read for it:
- `03-api-reference/05-config/01-next-config-js/headers.md`: `headers()` with `source: "/p/:token"`.
- `03-api-reference/04-functions/generate-metadata.md` § `robots`: `robots: { index: false, follow: false }`.
- `03-api-reference/03-file-conventions/proxy.md` § Matcher and the note that Server Functions are POSTs to their route, so an excluded path also skips the proxy for the view action.
- `03-api-reference/03-file-conventions/dynamic-routes.md`: `params` is a Promise, typed with `PageProps<"/p/[token]">`.
- `02-guides/server-actions.md`: actions run one at a time per client and are called from an effect inside `startTransition`.
- `03-api-reference/04-functions/not-found.md`: `notFound()` answers 404 and renders the segment's `not-found.tsx`.
- `02-guides/caching-without-cache-components.md`: ruling 4 keeps Cache Components off, and the root layout reads `cookies()`, so every page renders per request.

## Before Task 1

- Work on branch `feat/proposal-generator`, from `main` at `af42623` (the spec and Renan's answers). Agency OS is merged: `client_billing`, `private.admin_client_ids()`, `getMemberRoles`, `canManageBilling`, the `ai-agency` pack and HQ all exist. The GHL parity pack is **not** built, so no task uses roles UI, trash, `audit_log` or `private.require_*`.
- Local Supabase must be running. After every migration, run `npm run gen:types`. Pack content changes keep `version: 1` (ruling 17). Task 3 changes every pack, so re-seed with `npx supabase db reset && npm run seed:packs` after it. `seed:packs` refuses a changed v1 pack on a database that already holds it.
- Task 11 adds `@axe-core/playwright` (`npm install --save-dev --save-exact @axe-core/playwright`). That is the plan's only new dependency.

## Global Constraints

From the spec (verbatim):
- "The numbers come only from data in the repo: the packs' ROI inputs, the price catalog (`docs/research/pricing/software-prices-2026.md`) and the agency's own prices." (§1)
- "Not planned: proposals for client accounts, currencies other than USD, and price overrides." (§2)
- "Save uses `method="post"` (ruling 32). The preview uses the same builder and component as the public page. Prefill never writes back to the deal." (§3)
- "Every number is a labelled value: `{ value, kind, source? }`. The kind appears as words, not colours (`docs/design/DESIGN-DIRECTION.md`, principle 4)." (§5)
- "Money and time are always "estimated" ranges, never "will". The note is the only free text and carries the reminder "No promises of revenue, jobs or return." Headline ranges are rounded down to the nearest $100." (§5)
- "Formulas run in `src/lib/proposals/formula.ts`. It accepts only numbers, input names, + − × ÷ and parentheses, and never calls `eval`." (§5)
- "Packs stay at version 1 while unpublished (ruling 17; Agency OS §9)." (§5)
- "A status changes only in the pull request that ships the module." "Anything that depends on a planned module is shown as planned or hidden, and never counted." "Missed-call text-back appears nowhere until counsel confirms it." (§6)
- "Owners edit it. Admins can read it, because they build proposals. Staff get nothing, and the database enforces that. No price is hard-coded." (§7)
- "The browser never sends numbers. The snapshot holds only what the prospect may see, so a hidden wage never enters it." (§8)
- "Versions have no update or delete grant." "The URL holds no names, emails or ids." (§8)
- "Rendering the page writes nothing." (§8)
- "Third parties. None: no outside scripts, and `next/font` self-hosts the fonts." (§9)
- "Always the light theme (DESIGN-DIRECTION §3; every text pair passes AA), with `public/brand/logo-horizontal-dark.png`. Headings use Petrona, everything else Geist. Brass appears only on the focus ring. The page is one column of up to 72 characters per line. Below 640 px, tables become stacked cards, so nothing scrolls sideways." (§9)
- "WCAG 2.2 AA: `lang="en"`, one h1, and an h2 per section; table captions and header cells; "Source 3" links to the Sources list and back; labels in words; visible focus; targets at least 24 × 24 px; usable at 320 px wide and 200% text." (§9)
- "Migrations are created with `supabase migration new` and never edited after commit. Every grant is explicit (rulings 6, 7, 11 and 12)." (§11)
- "Anon surface. One route, one server action and one function." (§12)
- "Only owners and admins can see prices, enforced in the database, as for `client_billing` (Agency OS §4). Staff see the timeline entries and tasks, which contain no prices." (§12)
- "The URL holds only the token, and the email subject only a number (rulings 30 and 48). Code logs error codes only, never the token (`dbFailure`)." (§12)
- "Every form uses `method="post"` (ruling 32), and the actor comes from the session (ruling 20). Only the RLS client is used. The `schema.test.sql` grant matrix lists the three new tables." (§12)

From the rulings and the earlier plans (binding):
- Create migrations only with `npx supabase migration new <name>`. Never edit a committed migration: a change is a new migration with `create or replace`.
- Functions use `set search_path = ''` and schema-qualified names. Definer helpers live in `private`, are `stable security definer`, check `aal2` in their body, revoke execute from `public, anon, authenticated` and grant it to `authenticated` (rulings 8, 11, 12). Every function in `public` revokes execute from `public, anon` (ruling 12); `proposal_view` is the one exception, under ruling 52 (Task 8).
- Client-table policies use `client_id = any (array(select private.<helper>()))`, never a per-row call (ruling 8). Tables start closed and every grant is explicit (rulings 6, 7, 11).
- Every new pgTAP file opens with `begin;`, then `select plan(n);`, then the exact guard block that `tests/unit/scripts/pgtap-guard.test.ts` checks. Copy it from `supabase/tests/rls.test.sql` lines 9–14. Fixture ids go in a temp table `fx` with `grant select on fx to authenticated`. Roles switch with `set local request.jwt.claims` and `set local role authenticated` (or `anon`), as in `rls.test.sql`, and use its five UUIDs: M owner `1111…`, M2 `2222…`, O outsider `3333…`, S staff `4444…`, D admin `5555…`.
- Server actions validate with zod (`begin`), take the actor from the session and never from input (ruling 20), and map database errors with `dbFailure` (code and message only).
- E2E: each spec has its own members with their own TOTP factors (rulings 29, 32). Call `hydrated(page)` before the first fill or click on a page with a form. `workers: 1` stays. A `test.describe.serial` file runs whole: run it with `npx playwright test tests/e2e/proposals.spec.ts`, never with `-g`, because later tests use state set by earlier ones.
- Stage only the task's own files (`git add <paths>`), never `git add -A`.
- Money is integer cents, dates are `"YYYY-MM-DD"` and times are `timestamptz`. In the snapshot, shares are fractions (0.14) and counts and hours are plain numbers.

## Review Focus

1. **A link reaching the wrong viewer.** Inputs: a malformed token (42 or 44 characters, `=` padding, a space, `/`, null), a well-formed wrong token, the old token after "New link", a turned-off link, and a link one moment past the end of the valid-until day in the client's time zone (not UTC). Expected: `proposal_view` returns null and writes nothing, the page answers 404 with the one message, anon reads no table, and authenticated cannot call the function. Tests: Task 8 pgTAP `a malformed token returns null`, `a well-formed wrong token returns null`, `the old token stops working after a new link`, `the link lives to the end of the valid-until day in Chicago, not UTC`, `an expired link returns null`, `a turned-off link returns null`, `anon cannot read proposals`. Task 9 unit `isLinkToken rejects %j`. Task 11 e2e `a dead link answers 404 with the one message`.
2. **A link previewer, mail scanner or bot counted as an open.** Expected: a request that runs no script records nothing. A repeat within 30 minutes records nothing. A later visit while the follow-up task is open makes no second task. Tests: Task 8 pgTAP `reading the page (p_record false) writes nothing`, `a repeat within 30 minutes writes nothing`, `a later visit is counted, and no second task while the first is open`. Task 9 unit `recordProposalView never calls the database for a malformed token`. Task 11 e2e `a request without scripts records no visit; the browser's open records one, with a timeline entry and a follow-up task`.
3. **A planned module counted.** Expected: a tool that needs one planned module is Planned and adds $0 to "what you stop paying". A money or time estimate on a planned module appears only under "When these ship (not counted)" and adds nothing to totals or headlines. A guarantee metric or plan line on a planned module is left out. Text-back wording is refused. Tests: Task 5 unit `a tool is Replaced only when every module it needs is live`, `planned tools add nothing to what you stop paying`. Task 6 unit `planned estimates count nothing: they sit under "When these ship" and the headline is empty`, `guarantee metrics and plan lines on planned modules are left out`. Task 4 unit `plan lines that mention text-back are refused while counsel has not confirmed`.
4. **Money maths in cents.** Inputs: an annual-only catalog price (970 a year), a $10.05 price, a 16.67% discount, 3 locations, an estimate of $897.75, and tools that cost less than the fee. Expected: integer cents everywhere. Estimates round to whole dollars once, totals are sums of the shown parts, headlines round down to $100, annual prepay rounds once per location, and the sentence says "costs $X a month more" when it does. Tests: Task 2 unit `V, VS and D prices prefill the lower annual figure; T and NP never prefill`. Task 4 unit `the form becomes cents, basis points and whole numbers`. Task 5 unit `plumbing at 300 calls: $898 and $2,274 (FACT-CHECK row 102)`, `option prices per location and for all locations; annual prepay rounds once per location`, `headline ranges round down to $100`, `totals: today, stop, stays and after for each option; the sentence says saves or costs more`, `usd shows whole dollars without cents and odd cents with two decimals`.
5. **Staff reaching prices or proposals.** Expected: staff get no row of `agency_offer`, `proposals` or `proposal_versions`, and cannot send. They see no Proposal section and no Plans and prices item, and get a 404 at the editor and at `/agency/offer`. Tests: Task 7 pgTAP `staff reads no price, proposal or version`, `staff cannot create a proposal`, `an admin cannot change plans and prices`. Task 8 pgTAP `staff cannot send a proposal`. Task 10 e2e `staff: no Plans and prices item and a 404 at /agency/offer`. Task 12 e2e `staff sees no Proposal section and gets a 404 at the editor`.

---

## Task map

| Task | Builds (spec) | Type |
|---|---|---|
| 1 | Formula evaluator (§5) | logic (Vitest) |
| 2 | Module registry, machine copy of the price catalog (§6, §3 Tools, §11 Code) | logic + data (Vitest) |
| 3 | Validated `roi` block, every pack converted (§5) | schema + data (Vitest) |
| 4 | Offer and draft shapes (§7, §3) | logic (Vitest) |
| 5 | Figures: inputs, estimates, time, software, option prices (§4 sections 2–5) | logic (Vitest) |
| 6 | `buildProposal`, `factsCheck` (§4, §5, §6, §10) | logic (Vitest) |
| 7 | `agency_offer`, `proposals`, `proposal_versions`, `private.agency_ids_with_role` (§11) | DB (pgTAP) |
| 8 | `proposal_send`, `proposal_view`, anon allow-list, ruling 52 (§8, §11, §12) | DB (pgTAP) |
| 9 | Link tokens, loaders, proposal actions, view action (§8) | logic (Vitest) |
| 10 | Plans and prices page, sidebar item (§7) | UI (Vitest + e2e) |
| 11 | Proposal view, `/p/[token]`, proxy, headers, print, axe (§9) | UI (Vitest + e2e) |
| 12 | Editor, deal Proposal section, full flow, gate (§3, §8) | UI (Vitest + e2e) |

Order: 1 → 2 → 3 → 4 → 5 → 6. Tasks 7 → 8 may run in parallel with 1–6. Task 9 needs 6 and 8, Task 10 needs 4 and 7, Task 11 needs 6, 8 and 9, and Task 12 comes last.

## File Structure

```
src/lib/proposals/formula.ts                    T1   parse, evaluate, render; no eval
src/lib/proposals/modules.ts                    T2   module registry, text-back flag
src/lib/proposals/{catalog.ts,software-prices.json}   T2   machine copy of catalog §1
src/lib/packs/{schema,merge}.ts                 T3   roi block
packs/base/*.json, packs/overlays/{hvac,law-firm,plumbing,roofing}.json   T3   extensions.roi_inputs → roi
src/lib/proposals/{offer,draft}.ts              T4   stored and typed shapes
src/lib/proposals/figures.ts                    T5   labelled values and the arithmetic
src/lib/proposals/build.ts                      T6   buildProposal, factsCheck, readProposalView, fixed copy
supabase/migrations/<stamp>_proposal_tables.sql       T7
supabase/migrations/<stamp>_proposal_functions.sql    T8
supabase/tests/{proposals,proposal_functions}.test.sql   NEW
supabase/tests/{rls,schema}.test.sql            T7, T8   guards
docs/superpowers/rulings/2026-10-07-core-crm-rulings.md   T8   ruling 52
src/lib/proposals/{token,load,status}.ts        T9, T12
src/lib/supabase/anon.ts                        T9
src/lib/actions/{proposals,proposal-view,offer}.ts   T9, T10
src/components/{offer-form,proposal-view,proposal-actions,proposal-editor,proposal-section,proposal-link}.tsx   NEW
src/components/{app-sidebar,top-bar}.tsx, src/app/(app)/layout.tsx   T10
src/app/(app)/agency/offer/page.tsx             T10
src/app/(public)/layout.tsx, src/app/(public)/p/[token]/{page,not-found}.tsx   T11
src/proxy.ts, next.config.ts, src/app/globals.css, docs/go-live.md   T11
src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/{page.tsx,proposal/page.tsx}   T12
tests/unit/proposals/*.test.ts, tests/unit/actions/{proposals,proposal-view,offer}.test.ts   NEW
tests/unit/packs/{schema,merge,content}.test.ts, tests/unit/proxy-matcher.test.ts   changed
tests/e2e/proposals.spec.ts                     NEW (T10–T12)
tests/e2e/{users,design.spec}.ts                changed
```

---

### Task 1: Formula evaluator

**Files:**
- Create: `src/lib/proposals/formula.ts`, `tests/unit/proposals/formula.test.ts`

**Interfaces:**
- Produces (`src/lib/proposals/formula.ts`, no imports):
  - `class FormulaError extends Error`.
  - `type Formula = { source: string; names: string[]; root: FormulaNode }`, where `names` holds each input name once, in first-use order. `FormulaNode` is internal: number, name, binary `+ - * /`, or group.
  - `parseFormula(source: string): Formula`. A recursive-descent parser. Grammar: `expr := term (("+"|"-") term)*`, `term := factor (("*"|"/") factor)*`, `factor := number | name | "(" expr ")"`, with number `\d+(\.\d+)?` and name `[a-z][a-z0-9_]*`. Whitespace is ignored. Operators are left-associative. There is no unary minus, exponent or call. Anything else throws `FormulaError` naming the token and its position.
  - `type Evaluation = { ok: true; value: number } | { ok: false; reason: "missing"; key: string } | { ok: false; reason: "zero_division" }`.
  - `evaluateFormula(formula: Formula, values: Readonly<Record<string, number | null | undefined>>): Evaluation`. It reads names with `Object.hasOwn` only. A null, undefined or non-finite value is `missing`.
  - `renderFormula(formula: Formula, show: (key: string) => string): string`. It writes numbers as written, each name as `show(name)`, `*` as ` × `, `/` as ` ÷ `, `+` as ` + `, `-` as ` − `, and keeps the source's parentheses.

- [ ] **Step 1: Write the failing test** `tests/unit/proposals/formula.test.ts`:

```ts
const run = (src: string, values: Record<string, number | null>) => evaluateFormula(parseFormula(src), values);
test("evaluates left to right with precedence and parentheses", () => {
  expect(run("a + b * c", { a: 1, b: 2, c: 3 })).toEqual({ ok: true, value: 7 });
  expect(run("(a + b) * c", { a: 1, b: 2, c: 3 })).toEqual({ ok: true, value: 9 });
  expect(run("a - b - c", { a: 10, b: 3, c: 2 })).toEqual({ ok: true, value: 5 });
  expect(run("a / b / c", { a: 12, b: 3, c: 2 })).toEqual({ ok: true, value: 2 });
  expect(run("maintenance_members * extra_annual_renewal_rate / 12 * annual_plan_value", { maintenance_members: 300, extra_annual_renewal_rate: 0.05, annual_plan_value: 175 })).toEqual({ ok: true, value: 218.75 });
});
test("lists the input names once, in first-use order", () => expect(parseFormula("b * a / 12 * b").names).toEqual(["b", "a"]));
test("a missing input names it; a division by zero says so", () => {
  expect(run("a * b", { a: 1, b: null })).toEqual({ ok: false, reason: "missing", key: "b" });
  expect(run("a / b", { a: 1, b: 0 })).toEqual({ ok: false, reason: "zero_division" });
});
test("names are read as own keys only", () => expect(run("constructor * 2", {})).toEqual({ ok: false, reason: "missing", key: "constructor" }));
test.each(["", "a ** b", "a; b", "a(b)", "-a", "a +", "(a", "a b", "1e3", "A * b", "a.b", "process.exit()", "a = b"])("rejects %j", (src) =>
  expect(() => parseFormula(src)).toThrow(FormulaError));
test("renders × and ÷ with the shown values and keeps parentheses", () =>
  expect(renderFormula(parseFormula("c * m / 12 * (v + 1)"), (k) => ({ c: "500", m: "14%", v: "$250" })[k]!)).toBe("500 × 14% ÷ 12 × ($250 + 1)"));
test("never calls eval or Function", () =>
  expect(readFileSync("src/lib/proposals/formula.ts", "utf8")).not.toMatch(/\beval\s*\(|\bFunction\s*\(/));
```

- [ ] **Step 2: Run** `npm test -- tests/unit/proposals/formula.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same command, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/proposals/formula.ts tests/unit/proposals/formula.test.ts`, then `git commit -m "feat(proposals): formula evaluator for pack ROI formulas, no eval"`.

---

### Task 2: Module registry and the machine copy of the price catalog

**Files:**
- Create: `src/lib/proposals/modules.ts`, `src/lib/proposals/catalog.ts`, `src/lib/proposals/software-prices.json`, `tests/unit/proposals/modules.test.ts`, `tests/unit/proposals/catalog.test.ts`
- Modify: `docs/research/pricing/software-prices-2026.md` (one line at the end of "How to read this file": "The machine copy of §1 is `src/lib/proposals/software-prices.json`; edit both together.")

**Interfaces:**
- Produces (`src/lib/proposals/modules.ts`):
  - `MODULE_KEYS = ["crm", "inbox", "ai_agents", "campaigns", "attribution", "website_forms", "calendar", "billing", "integrations"] as const`; `type ModuleKey = (typeof MODULE_KEYS)[number]`.
  - `type ModuleEntry = { name: string; roadmap: string; status: "live" | "planned"; delivered_on: "trifecta" | "managed_stack" | null; evidence: string | null }`; `type ModuleRegistry = Record<ModuleKey, ModuleEntry>`.
  - `MODULES: ModuleRegistry`. The comment above it says: a status changes only in the pull request that ships the module (spec §6). For a service delivered today on GoHighLevel (Decision 2), set `status: "live"`, `delivered_on: "managed_stack"` and `evidence: "docs/offers/starter/delivery-stack.md#<heading text>"`, and only after it passed the internal test with one real client. Text-back stays out (`TEXT_BACK_CLEARED`). Entries:

    | key | name | roadmap | status | delivered_on | evidence |
    |---|---|---|---|---|---|
    | crm | CRM and pipelines | the core CRM (#1) | live | trifecta | `src/app/(app)/clients/[clientId]/pipelines/page.tsx` |
    | inbox | Conversations inbox and texting | the conversations inbox (#3) | planned | null | null |
    | ai_agents | AI receptionist | the AI receptionist (#3) | planned | null | null |
    | campaigns | Reminders, follow-up and review campaigns | campaigns (#5) | planned | null | null |
    | attribution | Lead-source tracking and reports | reporting and attribution (#6) | planned | null | null |
    | website_forms | Website and intake forms | website and intake forms (#7) | planned | null | null |
    | calendar | Calendar and booking | calendar and booking (#8) | planned | null | null |
    | billing | Memberships and billing | memberships and billing (#9) | planned | null | null |
    | integrations | Connections to your other tools | vendor integrations (#10) | planned | null | null |

  - `TEXT_BACK_CLEARED = false`; `TEXT_BACK = /text(?:ed)?[\s-]*back/i`.
  - `isLive(registry: ModuleRegistry, keys: readonly ModuleKey[]): boolean`. It is true when `keys` is non-empty and every key is live.
  - `moduleStatusText(entry: ModuleEntry): string`. It returns `"Live"`, `"Live (managed stack)"` or `` `Coming with ${entry.roadmap}` ``.
- Produces (`src/lib/proposals/catalog.ts`):
  - `type CatalogFit = "replace" | "connect" | "connect_partial" | "stays"`; `type CatalogBasis = "V" | "VS" | "D" | "T" | "NP"`.
  - `type CatalogRow = { id: string; group: string; tool: string; category: string; plan: string; price_cents: number | null; unit: string; fit: CatalogFit; modules: ModuleKey[]; basis: CatalogBasis; url: string; checked: string }`.
  - `CATALOG: CatalogRow[]` (the JSON, typed), `CATALOG_CHECKED = "2026-10-08"`, `catalogRow(id: string): CatalogRow | undefined`.
  - `prefillCents(row: CatalogRow): number | null`. It returns `row.price_cents` for basis V, VS or D, and null for T and NP ("Never treat as a quote").
  - `catalogStale(today: string): boolean`. It is `daysBetween(CATALOG_CHECKED, today) > 90` [assumption, spec §3].
  - `BASIS_WORDS: Record<CatalogBasis, string>` = V "vendor pricing page", VS "vendor page, search excerpt", D "derived from vendor figures", T "third-party figure", NP "not published".
- **How to write `software-prices.json`** (one entry per plan; these rules decide every value):
  - Rows come from the "## 1. Summary table" section only. `group` is the `###` heading the row sits under. `tool`, `category`, `unit` and `url` (the Source link's address) are copied exactly. `checked` is `"2026-10-08"`.
  - Split a row into one entry per plan when its $/mo cell lists as many ` / `-separated figures as its Plan cell lists plans (`Starter / Growth / Scale | 79 / 129 / 299` → three entries). Otherwise keep one entry with the whole Plan text.
  - `id` is the kebab case of `` `${tool} ${plan}` `` (lowercase; every run of characters other than a–z and 0–9 becomes `-`; trimmed). If two ids clash, append the category's kebab case to the later one.
  - `price_cents` is the lower, annual monthly figure in cents. Take "N annual / M mo-to-mo" → N. Take "N (annual X/yr)" → `Math.round(X * 100 / 12)`. Take "N (15% off annual)" → N × 0.85, with basis D. Drop a leading "from" or "about". Prefer "regular" over a first-months promo. Ignore one-time fees, per-transaction parts and per-extra-user add-ons. For HubSpot Customer Platform Starter, take the promo "from 7" (700), the lower figure. Use null for usage pricing (HighLevel Voice AI), NP, "NP (T: …)", and T rows that give a range or conflicting figures. A T row with plan prices (Podium, Birdeye, Clio Manage) keeps its prices with basis T.
  - `basis` is the Basis cell. A combined code keeps its first code (`V / D` → V, `NP / T` → NP), and "V (promo ambiguous)" → V.
  - `fit` and `modules` come from the "Replace or connect" cell. "same" repeats the row above.

    | Cell | fit | modules |
    |---|---|---|
    | REPLACE (CRM now; texting, reviews, calendar, forms, automation, AI when shipped); HighLevel `REPLACE` (Unlimited, Agency Pro) | replace | crm, inbox, campaigns, calendar, website_forms, ai_agents |
    | HubSpot Customer Platform `REPLACE` | replace | crm, inbox, campaigns, website_forms |
    | HubSpot Sales Hub `REPLACE` | replace | crm |
    | Keap `REPLACE` | replace | crm, campaigns |
    | REPLACE (automation); REPLACE (when automation ships); REPLACE (when reviews ship); REPLACE (reviews, automation) | replace | campaigns |
    | REPLACE (texting, reviews, calendar when shipped) (Podium, both rows) | replace | inbox, campaigns, calendar |
    | REPLACE (reviews, texting when shipped) (Birdeye, both rows); REPLACE (reviews, texting, automation) | replace | campaigns, inbox |
    | REPLACE (reviews, AI receptionist, texting); Broadly AI Workforce `REPLACE` | replace | campaigns, ai_agents, inbox |
    | REPLACE (when AI receptionist ships); REPLACE (AI receptionist; human fallback not on roadmap); REPLACE (as Ruby); REPLACE (web chat via AI receptionist, if in scope) | replace | ai_agents |
    | REPLACE (when calendar ships); Acuity `REPLACE` | replace | calendar |
    | REPLACE (when forms ship) | replace | website_forms |
    | REPLACE (CRM, forms, pipelines) | replace | crm, website_forms |
    | REPLACE (CRM, forms, automation) | replace | crm, website_forms, campaigns |
    | REPLACE (partial…) (Thryv) | stays | — |
    | CONNECT (partial overlap…) | connect_partial | — |
    | any other CONNECT | connect | — |

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/proposals/modules.test.ts
test("the nine module keys are exactly the ones the packs use", () => {
  const used = new Set(loadAllPacks().flatMap((p) => Object.values(p.extensions.modules as Record<string, string[]>).flat()));
  expect([...used].sort()).toEqual([...MODULE_KEYS].sort());
});
test("only crm is live at the start, delivered by Trifecta", () => {
  expect(MODULE_KEYS.filter((k) => MODULES[k].status === "live")).toEqual(["crm"]);
  expect(MODULES.crm.delivered_on).toBe("trifecta");
});
test("every live module's evidence exists: a file under src/, or a heading of delivery-stack.md for the managed stack", () => {
  for (const key of MODULE_KEYS) {
    const m = MODULES[key];
    if (m.status === "planned") { expect([m.delivered_on, m.evidence], key).toEqual([null, null]); continue; }
    const [path, heading] = m.evidence!.split("#");
    expect(existsSync(path!), `${key}: ${path}`).toBe(true);
    if (m.delivered_on === "managed_stack") {
      expect(path).toBe("docs/offers/starter/delivery-stack.md");
      expect(readFileSync(path!, "utf8").split(/\r?\n/)).toContain(`## ${heading}`);
    } else expect(path!.startsWith("src/"), key).toBe(true);
  }
});
test("text-back is not cleared, and the pattern catches its spellings", () => {
  expect(TEXT_BACK_CLEARED).toBe(false);
  for (const s of ["text-back", "Text back", "texted back", "textback"]) expect(TEXT_BACK.test(s), s).toBe(true);
  expect(TEXT_BACK.test("web-form text replies go out")).toBe(false);
});
test("status words", () => {
  expect(moduleStatusText(MODULES.crm)).toBe("Live");
  expect(moduleStatusText({ ...MODULES.inbox, status: "live", delivered_on: "managed_stack" })).toBe("Live (managed stack)");
  expect(moduleStatusText(MODULES.ai_agents)).toBe("Coming with the AI receptionist (#3)");
});
// tests/unit/proposals/catalog.test.ts
test("every row is complete: a unique id, a basis, an https link and the check date", ...)
  // a zod strictObject of CatalogRow parses every row; ids unique; url starts with "https://"; checked === "2026-10-08"; price_cents is a non-negative integer or null
test("every tool of the markdown summary table is in the JSON", () => {
  const md = readFileSync("docs/research/pricing/software-prices-2026.md", "utf8");
  const table = md.slice(md.indexOf("## 1. Summary table"), md.indexOf("## 2. Typical stacks"));
  const tools = new Set(table.split(/\r?\n/).filter((l) => l.startsWith("| ") && !l.startsWith("| Tool")).map((l) => l.split("|")[1]!.trim()));
  expect([...tools].filter((t) => !CATALOG.some((r) => r.tool === t))).toEqual([]);
});
test("replace rows name their modules; connect and stays rows name none", ...)  // fit === "replace" ⇔ modules.length > 0; every module in MODULE_KEYS
test("Podium needs inbox, campaigns and calendar; HubSpot Sales Hub needs only crm", () => {
  for (const r of CATALOG.filter((r) => r.tool === "Podium")) expect([...r.modules].sort()).toEqual(["calendar", "campaigns", "inbox"]);
  expect(catalogRow("hubspot-sales-hub-professional")!.modules).toEqual(["crm"]);
});
test("V, VS and D prices prefill the lower annual figure; T and NP never prefill", () => {
  expect(prefillCents(catalogRow("highlevel-gohighlevel-starter")!)).toBe(8083); // 970 a year ÷ 12
  expect(prefillCents(catalogRow("quo-business")!)).toBe(2300);                  // 23 annual, not 33 month to month
  expect(prefillCents(catalogRow("dropbox-sign-essentials")!)).toBe(1005);
  expect(prefillCents(catalogRow("podium-core")!)).toBeNull();                   // T
  expect(prefillCents(catalogRow("servicetitan-starter-essentials-the-works")!)).toBeNull(); // NP
});
test("the catalog is stale after 90 days", () => {
  expect(catalogStale("2027-01-06")).toBe(false);
  expect(catalogStale("2027-01-07")).toBe(true);
});
```

- [ ] **Step 2: Run** `npm test -- tests/unit/proposals/modules.test.ts tests/unit/proposals/catalog.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `modules.ts` and `catalog.ts`, and write `software-prices.json` by the rules above.
- [ ] **Step 4: Run** the same command, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/proposals/modules.ts src/lib/proposals/catalog.ts src/lib/proposals/software-prices.json docs/research/pricing/software-prices-2026.md tests/unit/proposals/modules.test.ts tests/unit/proposals/catalog.test.ts`, then `git commit -m "feat(proposals): module registry (only crm live) and machine copy of the 2026 price catalog"`.

---

### Task 3: A validated ROI block in every pack

**Files:**
- Modify: `src/lib/packs/schema.ts`, `src/lib/packs/merge.ts`, `packs/base/{appointment,b2b,consult,job-estimate,membership,visit}.json`, `packs/overlays/{hvac,law-firm,plumbing,roofing}.json`, `tests/unit/packs/schema.test.ts`, `tests/unit/packs/merge.test.ts`, `tests/unit/packs/content.test.ts`
- `packs/overlays/ai-agency.json` is unchanged: it inherits b2b's block.

**Interfaces:**
- Consumes: `parseFormula`, `FormulaError` (Task 1); `MODULE_KEYS`, `ModuleKey` (Task 2).
- Produces (`src/lib/packs/schema.ts`):
  - `ROI_UNITS = ["count", "share", "money", "hours"] as const`; `DEAL_FIELDS = ["monthly_inbound_calls", "average_job_value"] as const` (the AI-agency deal fields).
  - `type RoiInput = { key: string; label: string; unit: (typeof ROI_UNITS)[number]; conservative: number | null; base: number | null; basis: "sourced" | "assumption" | "business"; source: string; url?: string; deal_field?: (typeof DEAL_FIELDS)[number] }`. In pack JSON, money is in dollars and shares are fractions.
  - `type RoiEstimate = { key: string; section: "money" | "time"; period: "month" | "one_time"; module: ModuleKey; need: string; why: string; why_source: string; why_url?: string; formula: string }`. A time estimate's formula gives hours; the builder applies the wage. `why_source` is `"Assumption"` when the evidence is ours.
  - `type RoiBlock = { unit: { input: string; label: string }; inputs: RoiInput[]; estimates: RoiEstimate[] }` and `roiSchema` (strict objects, keys `key`-regex, inputs and estimates through `uniqueKeys`). `packSchema` (via `lists`) and `overlaySchema` gain `roi: roiSchema.optional()`.
  - `roiSchema`'s `.check` pushes one issue per problem, with these messages:
    - `estimate "<k>" has a formula that does not parse: <message>`
    - `estimate "<k>" names "<name>", which is not an input of this pack`
    - `unit "<input>" must be a money input of this pack`
    - `input "<k>" is sourced but has no source`
    - `input "<k>": a business figure has no benchmark values` (business with a non-null value)
    - `input "<k>" needs conservative and base values` (sourced or assumption with a null)
    - `input "<k>": a share is between 0 and 1`
    - `estimate "<k>": a time estimate is monthly`
    - `a time estimate needs the money input cost_per_hour`
    
    An unknown module fails the `module` enum.
- Produces (`merge.ts`): `roi` = `overlay.roi ?? base.roi`. When both are absent, the key is absent.
- **Conversion of each pack's `extensions.roi_inputs` into `roi`.** Then delete `roi_inputs` from `extensions`.
  - Every input keeps its name as `key` and its `conservative`, `base` and `source` text verbatim (they hold the FACT-CHECK corrections). There are three renames to `cost_per_hour`: b2b `hourly_value`, law-firm `intake_staff_cost_per_hour`, and the wage input of every other pack, which already has that name.
  - `basis`: a source starting "set per client" → `business` (values stay null). A source starting "assumption" → `assumption`. Any other → `sourced`.
  - `label`: the key in words with the first letter capital (`share_of_calls_missed` → "Share of calls missed"). `cost_per_hour` is "Hourly wage" in every pack.
  - `unit`:
    - money: `value_per_new_client, average_ticket, visit_value, cost_per_hour, deal_value, monthly_retainer, value_per_client, value_per_deal, value_of_a_recovered_job, average_job_value, annual_plan_value, monthly_price, average_order_value, average_check, average_catering_order, replacement_system_value, large_job_value, average_roof_job_value, fee_per_retained_client`
    - hours: `office_hours_saved_per_month, intake_hours_saved_per_month`
    - share: keys starting `share_` or ending `_rate` or `_share`, plus `unanswered_callers_who_go_elsewhere, leads_that_convert_when_answered, extra_lead_conversion, monthly_churn, relative_churn_reduction, extra_retention, unanswered_callers_who_contact_another_firm, callers_who_qualify, qualified_callers_who_retain`
    - count: every other key
  - `url`: the first `https://` address in the source text. If there is none and the text names one of these, use its address:
    - CallRail: `https://www.callrail.com/blog/callrail-releases-benchmark-report`
    - Invoca 2026: `https://invoca.com/reports/the-invoca-home-services-lead-conversion-benchmarks-report-2026`
    - Search Sherpa: `https://thesearchsherpa.com/hvac-seo-cost/`
    - Stealth Agents or "Invoca via a secondary source": `https://stealthagents.com/research/home-services-missed-call-revenue-statistics-2026`
    - HomeAdvisor replacement: `https://www.homeadvisor.com/cost/heating-and-cooling`
    
    Otherwise omit it.
  - `deal_field` and `unit` per pack:

    | pack | `unit` | `deal_field: monthly_inbound_calls` | `deal_field: average_job_value` |
    |---|---|---|---|
    | appointment | value_per_new_client, "new client" | inbound_calls_per_month | average_ticket |
    | b2b | deal_value, "deal" | — | deal_value |
    | consult | value_per_client, "client" | inquiries_per_month | value_per_client |
    | job-estimate, hvac, plumbing | value_of_a_recovered_job, "job" | inbound_calls_per_month | value_of_a_recovered_job |
    | membership | monthly_price, "month of dues" | — | — |
    | visit | average_check, "visit" | calls_or_carts_per_month | average_check |
    | roofing | average_roof_job_value, "roof job" | — | average_roof_job_value |
    | law-firm | fee_per_retained_client, "retained client" | new_matter_calls_per_month | fee_per_retained_client |

  - Each old formula `name = expression` becomes an estimate with `key` = name and `formula` = expression, with three exceptions. A time estimate's formula drops `* cost_per_hour` (or the renamed wage) and keeps the hours input alone. Visit's `customer_lifetime_value` is dropped together with its inputs `visits_per_year`, `expected_active_years` and `gross_margin`: it is a value metric, not money recovered, and the proposal applies the business's own margin separately. Every estimate's `period` is `month`. `need`, `why` and `why_source` follow `docs/research/pain-points/README.md` §2 where it has the industry:

    | pack | estimate | section | module | need | why | why_source |
    |---|---|---|---|---|---|---|
    | appointment | missed_calls_recovered | money | ai_agents | Calls nobody answers, worst at lunch | Practices miss 20% to 38% of calls (dental) and 25% to 30% (veterinary) | ainora and PupPilot (vendor figures) |
    | appointment | no_show_savings | money | campaigns | No-shows | Physical-therapy no-shows run 15% to 31% | Kemtai (vendor) |
    | appointment | reactivation_revenue | money | campaigns | Lapsed clients never invited back | No national figure; set from your own client list | Assumption |
    | appointment | staff_hours_saved | time | ai_agents | Front-desk hours on phones and confirmations | Hours saved are an assumption until your team logs them | Assumption |
    | b2b | show_rate_lift | money | campaigns | Booked calls that never show | A 4-touch reminder sequence lifts show-up 12 to 22 points | GrowthSpree 2026 (vendor) |
    | b2b | new_engagements | money | campaigns | Follow-up after calls and proposals that slips | Set from your own win history | Assumption |
    | b2b | retention | money | campaigns | Clients who leave without warning | Set from your own client list | Assumption |
    | b2b | hours_saved | time | ai_agents | Hours on scheduling and follow-up | Hours saved are an assumption until your team logs them | Assumption |
    | consult | missed_calls_recovered | money | ai_agents | Inquiries nobody answers | Set from your own call log | Assumption |
    | consult | extra_closings | money | campaigns | Not-ready leads never nurtured | Set from your own pipeline | Assumption |
    | consult | recurring_recapture | money | campaigns | Clients not brought back at renewal | Set from your own book | Assumption |
    | consult | hours_saved | time | ai_agents | Hours on intake, reminders and follow-up | Hours saved are an assumption until your team logs them | Assumption |
    | job-estimate | missed_calls_recovered | money | ai_agents | Calls nobody answers (on a job, at lunch, after hours) | Only 52% of home-services callers reach a person | Invoca 2026 home-services benchmark (vendor) |
    | job-estimate | estimate_follow_up | money | campaigns | Estimates nobody follows up | Extra closes are set from your own open estimates | Assumption |
    | job-estimate | membership_retention | money | campaigns | Maintenance plans that lapse at renewal | A vendor puts plan retention at roughly 65% to 75% | Vendor quoted in Contracting Business, Sept 2026 (vendor-biased) |
    | job-estimate | staff_hours_saved | time | ai_agents | Office hours on phones, reminders and follow-up | Hours saved are an assumption until your team logs them | Assumption |
    | membership | faster_lead_response | money | ai_agents | Inquiries never answered | 57% of fitness inquiries got no reply; 52% of searches happen after hours | KeepMe (vendor) |
    | membership | failed_payment_recovery | money | billing | Failed payments | Failed payments drive up to 1 in 3 gym cancellations | ABC Fitness 2025 (vendor) |
    | membership | churn_saves | money | campaigns | Members who quit in the first months | Annual retention is 66.4% | HFA 2025 via ABC Fitness (secondary) |
    | membership | win_back | money | campaigns | Former members never invited back | Set from your own member list | Assumption |
    | membership | staff_hours_saved | time | ai_agents | Front-desk hours on inquiries and billing | Hours saved are an assumption until your team logs them | Assumption |
    | visit | recovered_calls_or_carts | money | ai_agents | Calls and carts nobody answers | Set from your own call log and store data | Assumption |
    | visit | catering_follow_up | money | campaigns | Catering inquiries not followed up | An average business catering order is $420 for 25 people | ezCater report via FSR Magazine (vendor) |
    | visit | second_purchase | money | campaigns | First-time guests who never return | Loyalty enrollment lifts the return rate from about 7% to about 30% | Toast (vendor) |
    | visit | win_back | money | campaigns | Lapsed guests | Set from your own guest list | Assumption |
    | hvac | missed_calls_recovered | money | ai_agents | Calls nobody answers (mid-job, nights, summer) | 52% of home-services callers reach a person; HVAC may be about 34% | Invoca 2026 (vendor); Stealth Agents reading of Invoca (secondary) |
    | hvac | unsold_estimate_follow_up | money | campaigns | Unsold replacement estimates | A replacement averages about $7,500 | HomeAdvisor cost guide (vendor, lead marketplace) |
    | hvac | membership_renewals | money | campaigns | Maintenance-plan renewals lapse | Plan retention runs roughly 65% to 75% | Vendor quoted in Contracting Business, Sept 2026 (vendor-biased) |
    | hvac | staff_hours_saved | time | ai_agents | Office hours on phones, reminders and follow-up | Hours saved are an assumption until your team logs them | Assumption |
    | plumbing | missed_calls_recovered | money | ai_agents | Emergency and after-hours calls | Plumbers answer about 74% of calls; a plumber visit averages $341 | Stealth Agents reading of Invoca (secondary); HomeAdvisor (vendor) |
    | plumbing | large_ticket_follow_up | money | campaigns | Water-heater, repipe and sewer quotes not followed up | No sourced figure | Assumption |
    | plumbing | membership_renewals | money | campaigns | Membership renewals | HVAC plan prices are used as a proxy | Assumption |
    | plumbing | staff_hours_saved | time | ai_agents | Office hours on phones, reminders and follow-up | Hours saved are an assumption until your team logs them | Assumption |
    | roofing | speed_to_lead | money | ai_agents | Slow first reply on the most expensive leads in home services | 74% of homeowners put responsiveness above price | Roofr 2026 (vendor) |
    | roofing | unsold_proposal_follow_up | money | campaigns | Proposals not followed up | 8% of deals close at the first sit | RoofLink (vendor, secondary) |
    | roofing | staff_hours_saved | time | ai_agents | Claim status calls and storm paperwork | Hours saved are an assumption until your team logs them | Assumption |
    | law-firm | missed_calls_recovered | money | ai_agents | Intake calls nobody answers | Only 40% of firms answered the phone | Clio 2024 mystery shop (vendor) |
    | law-firm | faster_form_and_chat_response | money | inbox | Web forms and chats answered slowly or never | Median first reply 13 minutes; 26% never replied in 7 days | Hennessey 2025 (agency) |
    | law-firm | intake_hours_saved | time | ai_agents | Admin and intake time | 59.86% of solo lawyers name admin their top challenge | 2024 State of the Solo Survey, Law Week Colorado (independent) |

    `why_url`: job-estimate and hvac `missed_calls_recovered` → the Invoca address above. hvac `unsold_estimate_follow_up` → the HomeAdvisor replacement address. law-firm `intake_hours_saved` → `https://www.lawweekcolorado.com/article/2024-state-of-the-solo-survey-findings/`. Others omit it.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/packs/schema.test.ts (pack(over) is the existing valid-pack builder)
const inputs = [
  { key: "c", label: "Calls", unit: "count", conservative: 400, base: 400, basis: "assumption", source: "assumption" },
  { key: "m", label: "Missed", unit: "share", conservative: 0.14, base: 0.48, basis: "sourced", source: "CallRail / Invoca" },
  { key: "v", label: "Job value", unit: "money", conservative: null, base: null, basis: "business", source: "set per client" },
  { key: "h", label: "Hours", unit: "hours", conservative: 20, base: 40, basis: "assumption", source: "assumption" },
  { key: "cost_per_hour", label: "Hourly wage", unit: "money", conservative: 20, base: 25, basis: "assumption", source: "assumption" },
];
const calls = { key: "calls", section: "money", period: "month", module: "ai_agents", need: "Calls", why: "52% reach a person", why_source: "Invoca 2026 (vendor)", formula: "c * m * v" };
const hours = { key: "hours", section: "time", period: "month", module: "ai_agents", need: "Hours", why: "Ours", why_source: "Assumption", formula: "h" };
const roi = (over: object = {}) => ({ unit: { input: "v", label: "job" }, inputs, estimates: [calls, hours], ...over });
const swap = (key: string, over: object) => inputs.map((i) => (i.key === key ? { ...i, ...over } : i));
test("a pack with a valid ROI block is valid", () => expect(packSchema.safeParse(pack({ roi: roi() })).success).toBe(true));
test.each([
  ["a formula naming an undeclared input", { estimates: [{ ...calls, formula: "c * x" }, hours] }],
  ["a formula that does not parse", { estimates: [{ ...calls, formula: "c ** m" }, hours] }],
  ["an unknown module", { estimates: [{ ...calls, module: "telepathy" }, hours] }],
  ["a sourced input without a source", { inputs: swap("m", { source: "" }) }],
  ["a unit that is not a money input", { unit: { input: "c", label: "call" } }],
  ["a business figure with benchmark values", { inputs: swap("v", { conservative: 250, base: 350 }) }],
  ["a benchmark without values", { inputs: swap("m", { base: null }) }],
  ["a share above 1", { inputs: swap("m", { base: 48 }) }],
  ["a one-time time estimate", { estimates: [calls, { ...hours, period: "one_time" }] }],
  ["a time estimate without cost_per_hour", { inputs: inputs.filter((i) => i.key !== "cost_per_hour") }],
])("an ROI block with %s fails", (_n, over) => expect(packSchema.safeParse(pack({ roi: roi(over) })).success).toBe(false));
// tests/unit/packs/merge.test.ts
test("roi: an overlay's block replaces the base's, a base block is inherited, and absent in both stays absent", ...)
// tests/unit/packs/content.test.ts
// "has pipelines, tags, flags and the four extension blocks" becomes "...and the three extension blocks and an ROI block":
//   extensions keys contain ai_scripts, kpis, modules; expect(p.extensions).not.toHaveProperty("roi_inputs"); expect(p.roi).toBeDefined()
// the describe "pack %s roi_inputs" is replaced by:
describe.each(packs.map((p) => [p.key, p] as const))("pack %s roi", (_key, p) => {
  test("the block is valid on its own", () => expect(roiSchema.safeParse(p.roi).success).toBe(true));
  test("no ROI text mentions missed-call text-back", () => {
    for (const t of [...p.roi!.inputs.flatMap((i) => [i.label, i.source]), ...p.roi!.estimates.flatMap((e) => [e.need, e.why, e.why_source])]) expect(TEXT_BACK.test(t), t).toBe(false);
  });
});
test("the four industries an AI-agency deal can name all have an ROI block", () => {
  for (const name of ["HVAC", "Plumbing", "Roofing", "Law firm"]) expect(loadAllPacks().find((p) => p.name === name)?.roi, name).toBeDefined();
});
test("HVAC keeps the kit's figures, labels and deal fields", () => {
  const i = (k: string) => pack("hvac").roi!.inputs.find((x) => x.key === k)!;
  expect(i("value_of_a_recovered_job")).toMatchObject({ conservative: 250, base: 350, basis: "sourced", unit: "money", deal_field: "average_job_value", url: "https://www.homeadvisor.com/cost/heating-and-cooling/repair-an-hvac-system/" });
  expect(i("share_of_calls_not_reaching_a_person")).toMatchObject({ conservative: 0.14, base: 0.48, basis: "sourced", unit: "share" });
  expect(i("inbound_calls_per_month")).toMatchObject({ conservative: 400, base: 400, basis: "assumption", deal_field: "monthly_inbound_calls" });
  expect(i("cost_per_hour")).toMatchObject({ label: "Hourly wage", conservative: 20, base: 25 });
  expect(pack("hvac").roi!.estimates.find((e) => e.key === "staff_hours_saved")).toMatchObject({ section: "time", formula: "office_hours_saved_per_month" });
});
test("the wage input is cost_per_hour in every pack", () => {
  for (const p of packs) expect(p.roi!.inputs.some((i) => /hourly_value|staff_cost_per_hour/.test(i.key)), p.key).toBe(false);
});
// "fact-check corrections": input(key, name) now reads pack(key).roi!.inputs.find((i) => i.key === name)!, and the
// "^assumption" source checks gain expect(loss.basis).toBe("assumption").
```

- [ ] **Step 2: Run** `npm test -- tests/unit/packs`. Expected: FAIL.
- [ ] **Step 3: Implement** the schema and merge changes, then convert the ten pack files.
- [ ] **Step 4: Run** `npm test -- tests/unit/packs`, then `npx supabase db reset && npm run seed:packs && npm run typecheck && npm run lint`. Expected: PASS. The seed adds every pack.
- [ ] **Step 5: Commit** `git add src/lib/packs/schema.ts src/lib/packs/merge.ts packs/base/appointment.json packs/base/b2b.json packs/base/consult.json packs/base/job-estimate.json packs/base/membership.json packs/base/visit.json packs/overlays/hvac.json packs/overlays/law-firm.json packs/overlays/plumbing.json packs/overlays/roofing.json tests/unit/packs/schema.test.ts tests/unit/packs/merge.test.ts tests/unit/packs/content.test.ts`, then `git commit -m "feat(packs): validated ROI block with labelled inputs, modules and needs in every pack"`.

---

### Task 4: Offer and draft shapes

**Files:**
- Create: `src/lib/proposals/offer.ts`, `src/lib/proposals/draft.ts`, `tests/unit/proposals/offer.test.ts`, `tests/unit/proposals/draft.test.ts`

**Interfaces:**
- Consumes: `MODULE_KEYS`, `ModuleKey`, `TEXT_BACK`, `TEXT_BACK_CLEARED` (Task 2); `RoiBlock`, `ROI_UNITS` (Task 3); `toCents` (`src/lib/money.ts`).
- Produces (`src/lib/proposals/offer.ts`):
  - `MAX_PRICE_CENTS = 10_000_000_000` (the cap in `src/lib/actions/billing.ts`).
  - `PLAN_KEYS = ["starter", "growth", "complete"] as const`; `type PlanKey`.
  - `type OfferLine = { module: ModuleKey; title: string; what: string; why: string }`.
  - `type OfferPlan = { name: string; monthly_cents: number | null; setup_cents: number | null; usage: string; term: string; lines: OfferLine[] }`.
  - `type AgencyOffer = { plans: Record<PlanKey, OfferPlan>; annual_discount_bp: number; guarantee: { answer_rate_pct: number; text_share_pct: number; text_seconds: number }; terms: { pilot_days: number; onboarding_days: number; validity_days: number; booking_url: string; reply_email: string } }`.
  - `offerSchema` (zod, the stored shape). It parses a row's `plans`, `guarantee`, `terms` and `annual_discount_bp` together. Limits:
    - cents 0 to `MAX_PRICE_CENTS` or null; bp 0–5000
    - percents integers 50–100; seconds 1–3600
    - days: pilot 0–90, onboarding 1–90, validity 1–90
    - `booking_url` an `https://` URL up to 500 characters, or `""`; `reply_email` an email or `""`
    - name up to 60 characters; usage and term up to 300
    - up to 12 lines per plan: title up to 120, what and why up to 300
    - every line's title, what and why fail `TEXT_BACK` while `!TEXT_BACK_CLEARED`, with "Missed-call text-back is on hold until counsel confirms it."
  - `type OfferFormValues = { plans: Record<PlanKey, { name: string; monthly: string; setup: string; usage: string; term: string; lines: { module: string; title: string; what: string; why: string }[] }>; annual_discount: string; answer_rate: string; text_share: string; text_seconds: string; pilot_days: string; onboarding_days: string; validity_days: string; booking_url: string; reply_email: string }` (text as typed).
  - `offerFormSchema`: `OfferFormValues` → `AgencyOffer`, then the `offerSchema` checks. Rules:
    - Money through `toCents` ("Enter an amount like 497 or 497.50"). A blank monthly or setup fee → null.
    - `annual_discount` in percent through `toCents` → basis points ("Use a percent from 0 to 50").
    - A line with all four fields blank is dropped. A half-filled line errors on its blank field ("Fill this in or clear the line").
    - Field error paths are the input paths (`plans.growth.monthly`, `plans.growth.lines.0.title`).
  - `DEFAULT_OFFER: AgencyOffer`. Plan names are Starter, Growth and Complete, every price null, no lines, and usage and term `""`. The guarantee is 98, 95 and 60 (Decision 7). Terms: pilot 14, onboarding 7, validity 30 (Decision 5), booking `""` and reply `""`. `annual_discount_bp` is 1667 (Decision 8, "two months free").
  - `offerReady(offer: AgencyOffer | null, optionA: "growth" | "complete"): boolean`. It is true when Starter and the Option A plan both have non-null monthly and setup cents (Decision 1).
  - `toOfferForm(offer: AgencyOffer): OfferFormValues`. Cents become `(cents / 100).toFixed(2)`, null becomes `""`, and bp becomes `(bp / 100).toFixed(2)`.
- Produces (`src/lib/proposals/draft.ts`):
  - `type RoiPack = { key: string; name: string; version: number; roi: RoiBlock }`.
  - `type DraftTool = { catalog_id: string | null; name: string; plan: string; quantity: number; monthly: string | null; modules: ModuleKey[] }`. A null `monthly` means the catalog price; text means the business's own figure.
  - `type ProposalDraft = { prepared_for: { person: string; business: string }; pack_key: string | null; locations: number; figures: Record<string, string>; staff_hours: string; gross_margin: string; show_wage: boolean; tools: DraftTool[]; option_a: "growth" | "complete"; include_options: boolean; note: string }`. `figures` is keyed by ROI input key, as typed; the hourly wage is `figures.cost_per_hour`.
  - `draftSchema` (zod strict). Limits:
    - names up to 200; locations an integer 1–100
    - up to 40 figures of up to 20 characters each; staff hours and margin up to 20
    - up to 30 tools: quantity an integer 1–500, name and plan up to 120, monthly up to 20 or null, at most 3 modules
    - note up to 600 ("Use 600 characters or fewer")
  - `parseFigure(unit: RoiInput["unit"], text: string): { ok: true; value: number | null } | { ok: false; error: string }`. Blank → `{ ok: true, value: null }`. count and hours: a decimal ≥ 0, else "Enter a number, 0 or more". share: a percent 0–100 → fraction, else "Use a percent from 0 to 100". money: `toCents` → cents, else "Enter an amount like 350 or 349.99".
  - `type DealPrefill = { business: string; person: string; custom: Record<string, unknown> }`.
  - `prefillDraft(deal: DealPrefill, packs: RoiPack[]): ProposalDraft`.
    - `pack_key` is the pack whose `name` equals `custom.industry`, else null.
    - `locations` is `custom.locations` when it is an integer 1–100, else 1.
    - For each input of that pack with a `deal_field` set in `custom`: a count becomes `String(n)`, and money in cents becomes `(cents / 100).toFixed(2)`.
    - Defaults: `option_a: "growth"`, `include_options: true`, `show_wage: false`, no tools, and `""` for the rest.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/proposals/offer.test.ts
const plan = (name: string, monthly = "", setup = "") => ({ name, monthly, setup, usage: "", term: "", lines: [] as OfferFormValues["plans"]["starter"]["lines"] });
const form: OfferFormValues = { plans: { starter: plan("Starter", "497", "497"), growth: plan("Growth", "1497", "2500"), complete: plan("Complete") },
  annual_discount: "16.67", answer_rate: "98", text_share: "95", text_seconds: "60", pilot_days: "14", onboarding_days: "7", validity_days: "30",
  booking_url: "https://cal.example.com/renan", reply_email: "renan@example.com" };
test("the form becomes cents, basis points and whole numbers", () => {
  const r = offerFormSchema.safeParse(form);
  expect(r.success && r.data).toMatchObject({ plans: { starter: { monthly_cents: 49_700, setup_cents: 49_700 }, growth: { monthly_cents: 149_700, setup_cents: 250_000 }, complete: { monthly_cents: null, setup_cents: null } },
    annual_discount_bp: 1667, guarantee: { answer_rate_pct: 98, text_share_pct: 95, text_seconds: 60 }, terms: { pilot_days: 14, onboarding_days: 7, validity_days: 30 } });
});
test.each([["a negative price", "-1"], ["more than $100 million", "100000000.01"], ["three decimals", "497.001"]])("refuses %s", (_n, monthly) =>
  expect(offerFormSchema.safeParse({ ...form, plans: { ...form.plans, starter: plan("Starter", monthly, "497") } }).success).toBe(false));
test("blank lines are dropped; a half-filled line errors on its blank field", ...)
test("plan lines that mention text-back are refused while counsel has not confirmed", () => {
  const lines = [{ module: "inbox", title: "Missed-call text back", what: "Texts every missed caller", why: "Speed" }];
  const r = offerFormSchema.safeParse({ ...form, plans: { ...form.plans, growth: { ...plan("Growth", "1497", "2500"), lines } } });
  expect(r.success).toBe(false);
  expect(r.error!.issues.map((i) => i.message)).toContain("Missed-call text-back is on hold until counsel confirms it.");
});
test("limits: discount up to 50%, guarantee 50–100%, seconds 1–3600, days, an https booking link, an email", ...)
test("offerReady needs Starter and the Option A plan priced", () => {
  const offer = offerFormSchema.parse(form);
  expect(offerReady(offer, "growth")).toBe(true);
  expect(offerReady(offer, "complete")).toBe(false);
  expect(offerReady(null, "growth")).toBe(false);
  expect(offerReady(DEFAULT_OFFER, "growth")).toBe(false); // no price is hard-coded
});
test("toOfferForm round-trips", () => expect(offerFormSchema.parse(toOfferForm(offerFormSchema.parse(form)))).toEqual(offerFormSchema.parse(form)));
// tests/unit/proposals/draft.test.ts
test("parseFigure: counts, shares as percents, money as cents, blank keeps the benchmark", () => {
  expect(parseFigure("count", "500")).toEqual({ ok: true, value: 500 });
  expect(parseFigure("share", "14")).toEqual({ ok: true, value: 0.14 });
  expect(parseFigure("money", "349.99")).toEqual({ ok: true, value: 34_999 });
  expect(parseFigure("hours", " ")).toEqual({ ok: true, value: null });
  expect(parseFigure("share", "120")).toEqual({ ok: false, error: "Use a percent from 0 to 100" });
  expect(parseFigure("money", "3.999")).toEqual({ ok: false, error: "Enter an amount like 350 or 349.99" });
  expect(parseFigure("count", "-3")).toEqual({ ok: false, error: "Enter a number, 0 or more" });
});
test("prefillDraft takes the deal's company, contact, industry, locations and its two figures", () => {
  const hvac = { key: "hvac", name: "HVAC", version: 1, roi: loadAllPacks().find((p) => p.key === "hvac")!.roi! };
  const draft = prefillDraft({ business: "Hartley HVAC", person: "Pat Hartley", custom: { industry: "HVAC", locations: 2, monthly_inbound_calls: 500, average_job_value: 35_000 } }, [hvac]);
  expect(draft).toMatchObject({ prepared_for: { business: "Hartley HVAC", person: "Pat Hartley" }, pack_key: "hvac", locations: 2,
    figures: { inbound_calls_per_month: "500", value_of_a_recovered_job: "350.00" }, option_a: "growth", include_options: true, show_wage: false });
  expect(prefillDraft({ business: "", person: "", custom: { industry: "Other", locations: 0 } }, [hvac])).toMatchObject({ pack_key: null, locations: 1, figures: {} });
});
test("draftSchema limits: 1–100 locations, a 600-character note, 30 tools", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/proposals/offer.test.ts tests/unit/proposals/draft.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same command, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/proposals/offer.ts src/lib/proposals/draft.ts tests/unit/proposals/offer.test.ts tests/unit/proposals/draft.test.ts`, then `git commit -m "feat(proposals): offer and draft shapes; prices in cents, no hard-coded price, text-back refused"`.

---

### Task 5: Figures: labelled inputs, estimates, time, software and option prices

**Files:**
- Create: `src/lib/proposals/figures.ts`, `tests/unit/proposals/figures.test.ts`

**Interfaces:**
- Consumes: `parseFormula`, `evaluateFormula`, `renderFormula` (Task 1); `ModuleRegistry`, `isLive`, `MODULES` (Task 2); `CatalogRow`, `CATALOG`, `prefillCents`, `BASIS_WORDS`, `CATALOG_CHECKED` (Task 2); `RoiBlock`, `RoiEstimate`, `RoiInput` (Task 3); `parseFigure`, `DraftTool`, `OfferPlan` (Task 4).
- Produces (`src/lib/proposals/figures.ts`, pure, no server imports):
  - `type Unit = RoiInput["unit"]`; `type Kind = "business" | "sourced" | "assumption" | "computed"`.
  - `type Labelled = { value: number; unit: Unit; kind: Kind; source?: number; formula?: string }`. Money is integer cents. `source` is the 1-based Sources number. `formula` is required for `computed`.
  - `type Range = { conservative: Labelled; base: Labelled }`.
  - `type SourceRef = { name: string; url: string | null; date: string | null; kind: string | null }`; `type Cite = (ref: SourceRef) => number`. `citations(): { cite: Cite; list: SourceRef[] }` dedupes by `name` + `url` and numbers in first-cite order.
  - `labelWord(l: Labelled): string` returns "Your figure", `` `Source ${n}` ``, "Assumption" or "Computed".
  - `usd(cents: number): string` shows `$1,496` when whole and `$4,969.80` otherwise; negatives are `-$397`. `pct(share: number): string` is `` `${+(share * 100).toFixed(2)}%` ``. `showValue(l: Labelled): string` formats by unit: money `usd`, share `pct`, count up to 2 decimals, hours up to 1 decimal with " h". `floorTo100(cents: number): number` is `Math.floor(cents / 10_000) * 10_000`.
  - `type ResolvedInput = { key: string; label: string; unit: Unit; conservative: Labelled | null; base: Labelled | null; benchmark: string | null }`.
  - `resolveInputs(roi: RoiBlock, figures: Record<string, string>, cite: Cite): { inputs: Map<string, ResolvedInput>; errors: Record<string, string> }`. Rules:
    - A typed figure (`parseFigure`) is `kind: "business"` in both cases.
    - A blank keeps the pack values: assumption → "assumption"; sourced → "sourced" with `cite({ name: source, url: url ?? null, date: null, kind: null })`; business → null in both cases.
    - Pack money is dollars, so it is stored × 100 rounded.
    - `benchmark` is `` `${show(cons)} to ${show(base)}, ${source}` `` (one value when equal), `"Set per client"` for business inputs, and null when a figure was typed.
  - `type Estimate = { key: string; need: string; module: ModuleKey; period: "month" | "one_time"; section: "money" | "time"; conservative: Labelled; base: Labelled; units: { label: string; conservative: Labelled; base: Labelled } | null; factors: { key: string; label: string; conservative: Labelled; base: Labelled }[] }`.
  - `computeEstimate(est: RoiEstimate, roi: RoiBlock, inputs: Map<string, ResolvedInput>): { ok: true; estimate: Estimate } | { ok: false; why: string }`.
    - It evaluates each case with money inputs in dollars.
    - Money results are whole dollars: `Math.round(dollars) * 100` cents, `kind: "computed"`. The formula is rendered with that case's shown values (`showValue`).
    - Time results are hours rounded to 1 decimal.
    - `units` is set when the formula names `roi.unit.input`: `value ÷ unit value`, one decimal, formula `` `${usd(value)} ÷ ${usd(unit)}` ``.
    - `why` copy: a missing input gives `` `"${need}" is left out: enter ${label}.` ``; a division by zero gives `` `"${need}" is left out: one of its figures is zero.` ``.
  - `sumRange(items: Range[], formula: string): Range | null`. It returns the computed sum per case, or null for an empty list.
  - `timeGivenBack(est: Estimate, wage: ResolvedInput, staffHours: number | null, showWage: boolean): { hours: Range; cost: Range; wage: Range | null; capped: boolean }`.
    - Hours per case are `min(estimate, staffHours)` when staff hours are given, with formula `` `the lower of ${est} h and the ${staff} h your team gave` ``.
    - Cost is `Math.round(hours × wage dollars) * 100`.
    - `wage` and the wage factor in the cost formula appear only when `showWage` or the wage is not the business's figure; otherwise the formula reads `` `${h} h × the wage you gave us` ``.
  - `type SoftwareStatus = "replaced" | "planned" | "connect" | "stays"`; `type SoftwareRow = { tool: string; plan: string; cost: Labelled; status: SoftwareStatus; status_text: string; saving_month: Labelled | null; saving_year: Labelled | null }`.
  - `softwareSection(tools: DraftTool[], catalog: CatalogRow[], modules: ModuleRegistry, cite: Cite): { rows: SoftwareRow[]; today: Labelled; stop: Labelled; stays: Labelled; errors: string[] }`. Rules:
    - Cost: a typed `monthly` → business figure × quantity. A catalog price → sourced (`cite({ name: `${tool} pricing page`, url, date: checked, kind: BASIS_WORDS[basis] })`) when quantity is 1, otherwise computed `` `${qty} × ${usd(price)}` `` with the same source.
    - A T or NP row with no typed figure, or a typed figure that does not parse, adds the error `` `Enter what they pay for ${tool} (${plan}): the catalog has no published price.` `` and the row is left out.
    - `plan` text is `` `${plan}, ${qty} × ${usd(price)}` `` when the quantity is above 1.
    - Status: a replace row or a hand tool with modules → `replaced` if `isLive(modules, keys)`, else `planned`. A connect or connect_partial row → `connect`. A stays row, or a hand tool with no module → `stays`.
    - `status_text`: "Replaced", `` `Planned: coming with ${roadmap of the first planned module}` ``, "Stays, we connect to it" or "Stays".
    - Savings appear on replaced rows only (month, and month × 12).
    - `today` is the sum of all rows, `stop` the sum of replaced rows, and `stays` is today − stop. All three are computed.
  - `type OptionPrices = { monthly_per_location: number; setup_per_location: number; monthly_all: number; setup_all: number; annual_per_location: number; annual_all: number }`. `optionPrices(plan: OfferPlan, locations: number, discountBp: number): OptionPrices`: `annual_per_location = Math.round(monthly × 12 × (10_000 − bp) / 10_000)`, and every "all" figure is the per-location figure × locations.
  - `afterTrifecta(stays: Labelled, monthlyAll: number, option: "Option A" | "Option B", today: number): { option: "Option A" | "Option B"; after: Labelled; sentence: string }`. `after` = stays + `monthlyAll` (computed). `today` is the tools-today total in cents. The sentence for d = today − after:
    - d > 0: `` `Saves ${usd(d)} a month` ``
    - d < 0: `` `Costs ${usd(-d)} a month more than your tools today` ``
    - d = 0: `"Costs the same as your tools today"`

- [ ] **Step 1: Write the failing test** `tests/unit/proposals/figures.test.ts`:

```ts
const roiOf = (key: string) => loadAllPacks().find((p) => p.key === key)!.roi!;
const est = (roi: RoiBlock, key: string) => roi.estimates.find((e) => e.key === key)!;
const live = (...keys: ModuleKey[]): ModuleRegistry => Object.fromEntries(MODULE_KEYS.map((k) => [k, { ...MODULES[k], ...(keys.includes(k) ? { status: "live", delivered_on: "trifecta", evidence: "src/x" } : {}) }])) as ModuleRegistry;
const run = (key: string, figures: Record<string, string>, estimate: string) => {
  const roi = roiOf(key); const { inputs } = resolveInputs(roi, figures, citations().cite);
  return computeEstimate(est(roi, estimate), roi, inputs);
};
test("HVAC at 500 calls: 6.0 and 20.5 jobs, $1,496 and $7,182 (FACT-CHECK row 101)", () => {
  const r = run("hvac", { inbound_calls_per_month: "500" }, "missed_calls_recovered");
  if (!r.ok) throw new Error(r.why);
  expect([r.estimate.units!.conservative.value, r.estimate.units!.base.value]).toEqual([6.0, 20.5]);
  expect([r.estimate.conservative.value, r.estimate.base.value]).toEqual([149_600, 718_200]);
  expect(r.estimate.conservative.formula).toBe("500 × 14% × 38% × 50% × 45% × $250");
});
test("plumbing at 300 calls: $898 and $2,274 (FACT-CHECK row 102)", () => {
  const r = run("plumbing", { inbound_calls_per_month: "300" }, "missed_calls_recovered");
  expect(r.ok && [r.estimate.conservative.value, r.estimate.base.value]).toEqual([89_800, 227_400]);
});
test("the business's figure wins in both cases; a blank keeps the labelled benchmark", () => {
  const { inputs } = resolveInputs(roiOf("hvac"), { value_of_a_recovered_job: "300" }, citations().cite);
  expect(inputs.get("value_of_a_recovered_job")).toMatchObject({ conservative: { value: 30_000, kind: "business" }, base: { value: 30_000, kind: "business" }, benchmark: null });
  expect(inputs.get("share_of_calls_not_reaching_a_person")!.conservative).toMatchObject({ value: 0.14, kind: "sourced", source: 1 });
  expect(inputs.get("share_of_calls_not_reaching_a_person")!.benchmark).toMatch(/^14% to 48%, CallRail/);
});
test("a missing figure drops the estimate and names it", () =>
  expect(run("appointment", {}, "missed_calls_recovered")).toEqual({ ok: false, why: '"Calls nobody answers, worst at lunch" is left out: enter Inbound calls per month.' }));
test("a zero divisor drops the estimate", ...) // a block whose formula divides by an input typed "0" → why ends "one of its figures is zero."
test("hours are capped at the staff hours the business gave, and a business wage stays out unless shown", () => {
  // HVAC 20/40 h, staff "30", wage typed "31.25", showWage false → hours 20/30, capped, cost 62_500/93_800, wage null,
  // base cost formula "30 h × the wage you gave us"; with showWage true → wage { conservative: { value: 3_125, kind: "business" } }
});
test("a tool is Replaced only when every module it needs is live", () => {
  const tool = (catalog_id: string | null, over: Partial<DraftTool> = {}): DraftTool => ({ catalog_id, name: "", plan: "", quantity: 1, monthly: null, modules: [], ...over });
  const s = softwareSection([tool("podium-pro", { monthly: "599" }), tool("hubspot-sales-hub-professional"), tool(null, { name: "Old CRM", plan: "Pro", monthly: "40", modules: ["crm"] }), tool(null, { name: "Paper", plan: "-", monthly: "5" }), tool("callrail-lead-tracking")], CATALOG, live("crm", "inbox", "campaigns"), citations().cite);
  expect(s.rows.map((r) => r.status)).toEqual(["planned", "replaced", "replaced", "stays", "connect"]);
  expect(s.rows[0]!.status_text).toBe("Planned: coming with calendar and booking (#8)");
});
test("planned tools add nothing to what you stop paying", ...) // stop.value === 9_000 + 4_000 (HubSpot 90 annual + Old CRM 40); Podium's 59_900 is in today only
test("T and NP rows need the business's figure", () =>
  expect(softwareSection([{ catalog_id: "podium-core", name: "Podium", plan: "Core", quantity: 1, monthly: null, modules: [] }], CATALOG, MODULES, citations().cite).errors)
    .toEqual(["Enter what they pay for Podium (Core): the catalog has no published price."]));
test("a catalog price × quantity is computed from its source; an edited cost is the business's figure", ...)
  // quo-business × 3 → { value: 6_900, kind: "computed", formula: "3 × $23", source: 1 }; monthly "25" × 3 → { value: 7_500, kind: "business" }
test("totals: today, stop, stays and after for each option; the sentence says saves or costs more", () => {
  const stays = { value: 20_000, unit: "money", kind: "computed", formula: "x" } as const;
  expect(afterTrifecta(stays, 49_700, "Option B", 30_000).sentence).toBe("Costs $397 a month more than your tools today");
  expect(afterTrifecta(stays, 5_000, "Option B", 30_000).sentence).toBe("Saves $50 a month");
  expect(afterTrifecta(stays, 10_000, "Option B", 30_000).sentence).toBe("Costs the same as your tools today");
});
test("option prices per location and for all locations; annual prepay rounds once per location", () =>
  expect(optionPrices({ name: "Starter", monthly_cents: 49_700, setup_cents: 49_700, usage: "", term: "", lines: [] }, 3, 1667))
    .toEqual({ monthly_per_location: 49_700, setup_per_location: 49_700, monthly_all: 149_100, setup_all: 149_100, annual_per_location: 496_980, annual_all: 1_490_940 }));
test("headline ranges round down to $100", () => { expect(floorTo100(149_600)).toBe(140_000); expect(floorTo100(9_999)).toBe(0); });
test("usd shows whole dollars without cents and odd cents with two decimals", () => {
  expect(usd(149_600)).toBe("$1,496"); expect(usd(496_980)).toBe("$4,969.80"); expect(usd(1_005)).toBe("$10.05"); expect(usd(-39_700)).toBe("-$397");
});
```

- [ ] **Step 2: Run** `npm test -- tests/unit/proposals/figures.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same command, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/proposals/figures.ts tests/unit/proposals/figures.test.ts`, then `git commit -m "feat(proposals): labelled figures, estimates, time, software and option prices in cents"`.

---

### Task 6: `buildProposal` and `factsCheck`

**Files:**
- Create: `src/lib/proposals/build.ts`, `tests/unit/proposals/build.test.ts`

**Interfaces:**
- Consumes: everything Task 5 produces; `MODULES`, `moduleStatusText`, `TEXT_BACK`, `ModuleRegistry` (Task 2); `CatalogRow`, `CATALOG_CHECKED`, `catalogStale` (Task 2); `AgencyOffer`, `offerReady`, `PlanKey` (Task 4); `ProposalDraft`, `RoiPack`, `parseFigure` (Task 4).
- Produces (`src/lib/proposals/build.ts`, pure):
  - Fixed copy:
    - `SECTION_TITLES = { needs: "What you need and why", money: "Money you could recover (estimate)", software: "Software you can stop paying for", time: "Time given back", options: "Your options", guarantee: "Guarantee", next: "Next steps", sources: "Sources" } as const`
    - `PLANNED_HEADING = "When these ship (not counted)"`
    - `NOT_PROMISED = "We do not promise a number of jobs, revenue or return on this fee. Those depend on your prices, your team and your market. The figures in section 2 are estimates from your numbers and industry benchmarks, and we label them that way."` (`proposal-template.md` §9)
    - `NO_GUARANTEE_YET = "No operating guarantee is offered yet, because the services it measures are not live."`
    - `NOTE_REMINDER = "No promises of revenue, jobs or return."`
    - `DEAD_LINK_MESSAGE = "This proposal link is no longer active. Ask the person who sent it for a new one."`
  - Types:

    ```ts
    type ModuleStatus = { key: ModuleKey; name: string; status: "live" | "planned"; delivered_on: "trifecta" | "managed_stack" | null; roadmap: string };
    type PlanOption = { key: PlanKey; label: "Option A" | "Option B"; name: string; usage: string; term: string; lines: { title: string; what: string; why: string }[]; prices: OptionPrices };
    type ProposalContent = {
      v: 1; number: number; mode: "proposal" | "breakdown";
      prepared_for: { person: string; business: string }; prepared_by: string; date: string; locations: number;
      pack: { key: string; name: string; version: number }; catalog_checked: string; modules: ModuleStatus[];
      headline: { money: Range | null; hours: Range | null; software: Labelled | null };
      needs: { need: string; module: string; status: string; why: string; source: number | null }[];
      money: { counted: Estimate[]; planned: Estimate[]; one_time: Estimate[]; total: Range | null; gross_profit: Range | null; break_even: { text: string; jobs: Labelled } | null };
      software: { rows: SoftwareRow[]; today: Labelled; stop: Labelled; stays: Labelled; after: { option: "Option A" | "Option B"; after: Labelled; sentence: string }[] } | null;
      time: { hours: Range; cost: Range; wage: Range | null; capped: boolean; planned: boolean } | null;
      options: { a: PlanOption; b: PlanOption; annual_discount_bp: number } | null;
      guarantee: { metrics: string[]; refund: string | null; not_promised: string } | null;
      next_steps: { text: string[]; actions: ({ kind: "book_call"; label: string; url: string } | { kind: "reply"; label: string; mailto: string })[] };
      note: string | null; sources: SourceRef[];
    };
    type BuildInput = { number: number; draft: ProposalDraft; pack: RoiPack | null; offer: AgencyOffer | null; agencyName: string; catalog: CatalogRow[]; modules: ModuleRegistry; today: string };
    type BuildResult = { content: ProposalContent | null; warnings: string[]; blockers: string[]; figureErrors: Record<string, string> };
    ```

  - `buildProposal(input: BuildInput): BuildResult`. `content` is null only when `pack` is null. Rules:
    - `mode` is `include_options ? "proposal" : "breakdown"`.
    - `needs` lists every pack estimate in pack order: module name, `moduleStatusText`, `why`, and `source` = `cite({ name: why_source, url: why_url ?? null, date: null, kind: null })` (null for "Assumption").
    - Money estimates on live modules are `counted` (period `month`) or `one_time`. Those on planned modules are `planned`. Dropped ones become warnings. `total` = `sumRange(counted)`. `gross_profit` is set only when `gross_margin` parses: total × margin, computed with formula `` `${usd(total)} × ${pct(m)}` ``.
    - `break_even` exists in proposal mode only. `jobs` = Option B `monthly_all` ÷ the base case of `roi.unit.input`, one decimal. Its text is `` `At ${business ? "your" : "the benchmark"} ${usd(unit)} per ${label}, ${jobs} ${label}s a month cover Option B (${usd(fee)} a month).` `` (with "s" dropped at exactly 1.0).
    - `software` is null when there are no tools. `after` holds one entry per option in proposal mode and is `[]` in breakdown mode.
    - `time` comes from the first time estimate. `planned` is true when its module is planned. A planned time section is shown but not counted.
    - `headline`:
      - money: total floored per case with `floorTo100`, formula `"Section 2 monthly total, rounded down to $100"`, null when there is no total
      - hours: `Math.floor` per case of the counted time hours, formula `"Section 4, rounded down to whole hours"`, null when planned
      - software: `stop` when above 0, else null
    - `options` is null in breakdown mode. Option A = `draft.option_a`, Option B = `starter`. A line whose module is not live is hidden, with the warning `` `${label} line "${title}" is hidden until ${module name} is live.` ``.
    - `guarantee` is null in breakdown mode. Metrics, in order, each only when its module is live:
      - `ai_agents`: `` `At least ${answer_rate_pct}% of calls that reach our line are answered, by the AI or by a person it transfers to.` ``
      - `inbox`: `` `At least ${text_share_pct}% of web-form text replies go out within ${text_seconds} seconds.` ``
      
      `refund` is null with no metrics, else `` `If we miss ${n === 1 ? "it" : "either"} in a calendar month, measured from the system's own call and message logs, which you can see, that month's fee is refunded in full.` `` `not_promised` is `NOT_PROMISED`.
    - `next_steps.text` = `` [`Onboarding: live within ${onboarding_days} days of the kickoff call.`, `Pilot: ${pilot_days} days, then you decide whether to continue.`] ``. Actions:
      - proposal mode: book_call "Book a call" and reply "Reply to accept", with `` `mailto:${reply_email}?subject=${encodeURIComponent(`Proposal P-${number}: I'd like to go ahead`)}` ``
      - breakdown mode: book_call "Book a call to go through your options" only
    - `note` is the trimmed note or null. `modules` holds all nine statuses at build time. `catalog_checked` is `CATALOG_CHECKED`.
    - Blockers, in order:
      - `"Choose an industry with an ROI block."` (pack null)
      - `"Enter the business name."`
      - `"Set your plan prices first"` (`!offerReady(offer, draft.option_a)`, both modes: Renan's answer to Decision 1)
      - `"Set the booking link and reply email on Plans and prices first."`
      - `"Fix the highlighted figures."` (any `figureErrors`)
      - every software error
      - `"Missed-call text-back is on hold until counsel confirms it."` (`TEXT_BACK` in the note)
    - Warnings: dropped estimates, hidden plan lines, and the stale catalog: `"Catalog prices were checked on 2026-10-08, more than 90 days ago. Re-check the vendor pages before sending."`
  - `factsCheck(content: ProposalContent): string[]`. It walks `headline`, `needs`, `money`, `software` and `time` with dot paths (`money.planned.0.extra`) and returns one problem per fault, empty when clean:
    - an object with a `kind` key must be a valid `Labelled`, else `` `${path}: unknown label kind` ``
    - sourced without `source` → `` `${path}: a sourced number has no source` ``
    - `source` not in `1..sources.length` → `` `${path}: Source ${n} is not in the Sources list` ``
    - computed without `formula` → `` `${path}: a computed number has no formula` ``
    - any other number → `` `${path}: a number has no label` `` (`source` inside a `Labelled` and `need`-row `source` are the only bare numbers allowed)
    - an object with `need` and `period` (an Estimate) missing `conservative` or `base` → `` `${path}: an estimate needs a conservative and a base value` ``
  - `readProposalView(data: unknown): { content: ProposalContent; valid_until: string } | null`. It returns null unless `data` is an object whose `content.v === 1` and whose `valid_until` is a `YYYY-MM-DD` string.

- [ ] **Step 1: Write the failing test** `tests/unit/proposals/build.test.ts`. The fixture uses the real `hvac` pack (`RoiPack`), `CATALOG`, the `live()` registry helper from Task 5's test (copy it), and:
  - `offer` = `offerFormSchema.parse(form)` from Task 4's test values. Growth has the lines `{ module: "crm", title: "Every lead in one place", … }` and `{ module: "campaigns", title: "Estimate follow-up", … }`.
  - `draft` = business "Hartley HVAC", person "Pat Hartley", `pack_key: "hvac"`, `locations: 1`, `figures: { inbound_calls_per_month: "500", value_of_a_recovered_job: "350" }`, `option_a: "growth"`, `include_options: true`.
  - `hubspot: DraftTool` = `{ catalog_id: "hubspot-sales-hub-professional", name: "", plan: "", quantity: 1, monthly: null, modules: [] }`.
  - `input(over)` = `{ number: 12, draft, pack, offer, agencyName: "Trifecta", catalog: CATALOG, modules: live("crm", "ai_agents"), today: "2026-10-09", ...over }`.

```ts
test("a full proposal: numbered sources, both options, the reply action with only a number in the subject", () => {
  const { content, blockers } = buildProposal(input());
  expect(blockers).toEqual([]);
  expect([content!.mode, content!.options!.a.name, content!.options!.b.name]).toEqual(["proposal", "Growth", "Starter"]);
  expect(content!.next_steps.actions).toEqual([
    { kind: "book_call", label: "Book a call", url: "https://cal.example.com/renan" },
    { kind: "reply", label: "Reply to accept", mailto: "mailto:renan@example.com?subject=Proposal%20P-12%3A%20I'd%20like%20to%20go%20ahead" }]);
  expect(new Set(content!.sources.map((s) => `${s.name}|${s.url}`)).size).toBe(content!.sources.length);
});
test('planned estimates count nothing: they sit under "When these ship" and the headline is empty', () => {
  const { content } = buildProposal(input({ modules: MODULES }));
  expect(content!.money.counted).toEqual([]);
  expect(content!.money.planned.map((e) => e.key)).toEqual(["missed_calls_recovered", "unsold_estimate_follow_up", "membership_renewals"]);
  expect([content!.money.total, content!.headline.money, content!.headline.hours]).toEqual([null, null, null]);
  expect(content!.time!.planned).toBe(true);
  expect(content!.needs[0]).toMatchObject({ module: "AI receptionist", status: "Coming with the AI receptionist (#3)" });
});
test("with ai_agents live the counted total is the sum and the headline rounds down to $100", () => {
  const { content } = buildProposal(input());
  expect([content!.money.total!.conservative.value, content!.money.total!.base.value]).toEqual([149_600, 718_200]);
  expect([content!.headline.money!.conservative.value, content!.headline.money!.base.value]).toEqual([140_000, 718_000]);
});
test("guarantee metrics and plan lines on planned modules are left out", () => {
  const { content, warnings } = buildProposal(input());
  expect(content!.guarantee!.metrics).toEqual(["At least 98% of calls that reach our line are answered, by the AI or by a person it transfers to."]);
  expect(content!.guarantee!.refund).toMatch(/^If we miss it in a calendar month/);
  expect(content!.options!.a.lines.map((l) => l.title)).toEqual(["Every lead in one place"]);
  expect(warnings).toContain('Option A line "Estimate follow-up" is hidden until Reminders, follow-up and review campaigns is live.');
  expect(buildProposal(input({ modules: MODULES })).content!.guarantee).toMatchObject({ metrics: [], refund: null, not_promised: NOT_PROMISED });
});
test("breakdown only: sections 1–4 and 7, no prices, and the next step reads 'Book a call to go through your options'", () => {
  const { content } = buildProposal(input({ draft: { ...draft, include_options: false, tools: [hubspot] } }));
  expect([content!.mode, content!.options, content!.guarantee, content!.money.break_even]).toEqual(["breakdown", null, null, null]);
  expect(content!.next_steps.actions).toEqual([{ kind: "book_call", label: "Book a call to go through your options", url: "https://cal.example.com/renan" }]);
  expect(content!.software!.after).toEqual([]);
  expect(JSON.stringify(content)).not.toMatch(/49700|149700|250000/);
});
test("break-even: 'At your $350 per job, 1.4 jobs a month cover Option B ($497 a month).'", ...)
test("blockers: no industry, no prices, missing booking link, a T-priced tool without a figure, text-back in the note", ...)
test("a hidden wage never enters the snapshot", () => {
  const json = JSON.stringify(buildProposal(input({ draft: { ...draft, figures: { ...draft.figures, cost_per_hour: "31.25" }, show_wage: false } })).content);
  expect(json).not.toContain("3125");
  expect(json).not.toContain("31.25");
});
test("the gross-profit row appears only with the business's margin", ...) // gross_margin "" → null; "50" → 74_800 / 359_100, formula "$1,496 × 50%"
test("text-back appears nowhere in the content", () => expect(JSON.stringify(buildProposal(input()).content)).not.toMatch(TEXT_BACK));
test("the snapshot holds the module statuses, pack version and catalog date", ...)
test("factsCheck passes a built proposal", () => expect(factsCheck(buildProposal(input()).content!)).toEqual([]));
test("factsCheck fails on one unlabelled number", () => {
  const c = structuredClone(buildProposal(input()).content!);
  (c.money.planned[0] as unknown as Record<string, unknown>).extra = 5;
  expect(factsCheck(c)).toEqual(["money.planned.0.extra: a number has no label"]);
});
test("factsCheck fails on a sourced number without a listed source, a computed number without a formula, and an estimate missing a case", ...)
test("readProposalView accepts only version-1 content with a date", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/proposals/build.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** `npm test -- tests/unit/proposals`, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/proposals/build.ts tests/unit/proposals/build.test.ts`, then `git commit -m "feat(proposals): buildProposal snapshot and factsCheck; planned modules shown, never counted"`.

---

### Task 7: Plans, proposals and versions tables

**Files:**
- Create: `supabase/migrations/<stamp>_proposal_tables.sql` (via `npx supabase migration new proposal_tables`), `supabase/tests/proposals.test.sql`
- Modify: `supabase/tests/rls.test.sql`, `supabase/tests/schema.test.sql`, `src/lib/database.types.ts` (generated)

**Interfaces:**
- Produces (SQL):
  - `private.agency_ids_with_role(p_roles text[]) returns setof bigint`, `language sql stable security definer set search_path = ''`. It returns `agency_id` from `public.agency_members` where `user_id = (select auth.uid())`, `role = any (p_roles)` and `(select auth.jwt() ->> 'aal') = 'aal2'`. Revoke execute from `public, anon, authenticated`; grant it to `authenticated`.
  - Table `public.agency_offer`. RLS on. `revoke all … from anon, authenticated, service_role`; grant `select, insert, update` to `authenticated` and all four verbs to `service_role`.

    | column | type | rule |
    |---|---|---|
    | `agency_id` | `bigint` | primary key `references public.agencies (id) on delete cascade` |
    | `plans`, `guarantee`, `terms` | `jsonb not null default '{}'` | `check (jsonb_typeof(<col>) = 'object')`; shape is `offerSchema` (Task 4) |
    | `annual_discount_bp` | `int not null default 0` | `check (annual_discount_bp between 0 and 5000)` |
    | `updated_by` | `uuid` | `references auth.users (id) on delete set null`; index `agency_offer_updated_by_idx` |
    | `created_at`, `updated_at` | `timestamptz not null default now()` | trigger `set_updated_at` |

    Policies (all `to authenticated`). Let `own(roles)` be `agency_id = any (array(select private.agency_ids_with_role(<roles>)))`:
    - `agency_offer_select` using `own(array['owner','admin'])`
    - `agency_offer_insert` with check `own(array['owner']) and updated_by = (select auth.uid())`
    - `agency_offer_update` using `own(array['owner'])` and with check `own(array['owner']) and updated_by = (select auth.uid())`
    
    There is no delete.
  - Table `public.proposals`. RLS on. Grants like `agency_offer`.

    | column | type | rule |
    |---|---|---|
    | `id` | `bigint generated always as identity primary key` | |
    | `client_id` | `bigint not null references public.clients (id) on delete cascade` | |
    | `opportunity_id` | `bigint not null` | `unique (client_id, opportunity_id)` (one per deal; opportunity ids are unique, so this is the spec's "opportunity_id, unique" and also covers the FK); `foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete cascade` |
    | `draft` | `jsonb not null default '{}'` | `check (jsonb_typeof(draft) = 'object' and octet_length(draft::text) <= 100000)` |
    | `link_token_hash` | `bytea unique` | `check (octet_length(link_token_hash) = 32)` |
    | `link_expires_at`, `link_revoked_at`, `first_viewed_at`, `last_viewed_at` | `timestamptz` | |
    | `visit_count` | `int not null default 0` | `check (visit_count >= 0)` |
    | `followup_task_id` | `bigint` | no foreign key. A comment says it only marks the last follow-up task; a deleted task reads as "not open" |
    | `created_by` | `uuid` | `references auth.users (id) on delete set null`; index `proposals_created_by_idx` |
    | `created_at`, `updated_at` | `timestamptz not null default now()` | trigger `set_updated_at` |

    Also `unique (client_id, id)`, for the versions FK. Let `admin()` be `client_id = any (array(select private.admin_client_ids()))`. Policies:
    - `proposals_select` using `admin()`
    - `proposals_insert` with check `admin() and created_by = (select auth.uid())`
    - `proposals_update` using and with check `admin()`
    
    There is no delete.
  - Table `public.proposal_versions`. RLS on. `revoke all`; grant `select, insert` to `authenticated` and all four verbs to `service_role`.

    | column | type | rule |
    |---|---|---|
    | `id` | `bigint generated always as identity primary key` | |
    | `proposal_id` | `bigint not null` | `foreign key (client_id, proposal_id) references public.proposals (client_id, id) on delete cascade`; index `proposal_versions_proposal_idx (client_id, proposal_id)` |
    | `client_id` | `bigint not null references public.clients (id) on delete cascade` | |
    | `version` | `int not null` | `check (version >= 1)`, `unique (proposal_id, version)` |
    | `content` | `jsonb not null` | `check (jsonb_typeof(content) = 'object' and octet_length(content::text) <= 1000000)` |
    | `valid_until` | `date not null` | the "prices valid until" day of this version |
    | `sent_by` | `uuid` | `references auth.users (id) on delete set null`; index `proposal_versions_sent_by_idx` |
    | `sent_at`, `created_at`, `updated_at` | `timestamptz not null default now()` | trigger `set_updated_at` (the schema guard needs it on every table; no update grant exists) |

    Policies: `proposal_versions_select` using `admin()`; `proposal_versions_insert` with check `admin() and sent_by = (select auth.uid())`. There is no update or delete.

- [ ] **Step 1: Write the failing pgTAP test** `supabase/tests/proposals.test.sql`, with the guard block and `plan(n)` = the number of assertions below.
  - Fixtures (superuser): agency 1 with M owner, D admin and S staff; agency 2 with M2 owner; O outsider. Client A in agency 1 and client C in agency 2, each with pipeline `sales` and stage `new`. Deals `da`, `da2` (client A) and `dc` (client C). `agency_offer` rows for both agencies (`annual_discount_bp 1667`). Proposal `pa` for `da` (`created_by` M) with version 1 (`content '{"v":1}'`, `valid_until current_date`). `fx` holds `a, c, da, da2, dc, pa, agency1, agency2`.

```sql
-- M, aal2
select is((select count(*) from agency_offer), 1::bigint, 'an owner reads their agency''s plans and prices only');
select isnt_empty($$update agency_offer set annual_discount_bp = 1000, updated_by = '11111111-1111-1111-1111-111111111111' returning agency_id$$, 'an owner changes plans and prices');
select throws_ok($$update agency_offer set updated_by = '55555555-5555-5555-5555-555555555555'$$, '42501', null, 'updated_by is the session user');
select is((select count(*) from proposals), 1::bigint, 'an owner reads the proposals of their clients');
select throws_ok($$insert into proposals (client_id, opportunity_id, created_by) select a, da, '11111111-1111-1111-1111-111111111111' from fx$$, '23505', null, 'one proposal per deal');
select throws_ok($$insert into proposals (client_id, opportunity_id, created_by) select a, da2, '55555555-5555-5555-5555-555555555555' from fx$$, '42501', null, 'created_by is the session user');
select throws_ok($$update proposal_versions set content = '{"v": 2}'$$, '42501', null, 'a sent version never changes');
select throws_ok($$delete from proposal_versions$$, '42501', null, 'no one deletes a version');
select throws_ok($$delete from proposals$$, '42501', null, 'no one deletes a proposal through the API');
select throws_ok($$delete from agency_offer$$, '42501', null, 'no one deletes plans and prices through the API');
select throws_ok($$update agency_offer set annual_discount_bp = 5001, updated_by = '11111111-1111-1111-1111-111111111111'$$, '23514', null, 'the annual discount is at most 50%');
select throws_ok($$update proposals set link_token_hash = '\x00'$$, '23514', null, 'a link hash is 32 bytes');
-- D (admin), aal2
select is((select count(*) from agency_offer), 1::bigint, 'an admin reads plans and prices');
select is_empty($$update agency_offer set annual_discount_bp = 0, updated_by = '55555555-5555-5555-5555-555555555555' returning agency_id$$, 'an admin cannot change plans and prices');
select lives_ok($$update proposals set draft = '{"note": "x"}' where id = (select pa from fx)$$, 'an admin edits a proposal draft');
select lives_ok($$insert into proposal_versions (proposal_id, client_id, version, content, valid_until, sent_by) select pa, a, 2, '{"v":1}', current_date, '55555555-5555-5555-5555-555555555555' from fx$$, 'an admin adds a version');
select throws_ok($$insert into proposal_versions (proposal_id, client_id, version, content, valid_until, sent_by) select pa, a, 3, '{"v":1}', current_date, '11111111-1111-1111-1111-111111111111' from fx$$, '42501', null, 'sent_by is the session user');
-- S (staff), aal2
select is((select count(*) from agency_offer) + (select count(*) from proposals) + (select count(*) from proposal_versions), 0::bigint, 'staff reads no price, proposal or version');
select throws_ok($$insert into proposals (client_id, opportunity_id, created_by) select a, da2, '44444444-4444-4444-4444-444444444444' from fx$$, '42501', null, 'staff cannot create a proposal');
select is_empty($$update proposals set draft = '{}' returning id$$, 'staff cannot edit a proposal');
-- M2, aal2
select is((select array_agg(agency_id) from agency_offer), array[(select agency2 from fx)], 'another agency sees only its own plans and prices');
select throws_ok($$insert into proposals (client_id, opportunity_id, created_by) select a, da2, '22222222-2222-2222-2222-222222222222' from fx$$, '42501', null, 'another agency cannot add a proposal to our deal');
select throws_ok($$insert into proposals (client_id, opportunity_id, created_by) select c, da2, '22222222-2222-2222-2222-222222222222' from fx$$, '23503', null, 'a proposal''s deal must belong to its client');
-- M at aal1, then O at aal2
select is((select count(*) from proposals) + (select count(*) from agency_offer), 0::bigint, 'an owner without MFA reads nothing');
select is((select count(*) from proposals) + (select count(*) from agency_offer), 0::bigint, 'an outsider reads nothing');
-- superuser
delete from opportunities where id = (select da from fx);
select is((select count(*) from proposals where opportunity_id = (select da from fx)) + (select count(*) from proposal_versions where proposal_id = (select pa from fx)), 0::bigint, 'deleting the deal deletes its proposal and every version');
select is((select array[has_function_privilege('anon', 'private.agency_ids_with_role(text[])', 'execute'), has_function_privilege('authenticated', 'private.agency_ids_with_role(text[])', 'execute')]), array[false, true], 'agency_ids_with_role is executable by authenticated only');
```

- [ ] **Step 2: Extend the guards.**
  - `rls.test.sql`:
    - Add the fixtures after the `client_billing` line: `insert into agency_offer (agency_id) select id from agencies;`, `insert into proposals (client_id, opportunity_id) select client_id, id from opportunities;` and `insert into proposal_versions (proposal_id, client_id, version, content, valid_until) select id, client_id, 1, '{"v":1}', current_date from proposals;`.
    - In the "finds the member's own client in every client table" check (line 145), the exclusion list becomes `('agencies', 'agency_members', 'packs', 'agency_offer')`, because `agency_offer` is keyed by agency.
    - In the policy-verb `case`: `when c.relname in ('client_billing', 'agency_offer', 'proposals') then 'INSERT,SELECT,UPDATE'` and `when c.relname in ('sync_jobs', 'proposal_versions') then 'INSERT,SELECT'`.
    - Add `('private.agency_ids_with_role(text[])')` to the helper-privilege list; the expected array grows by `false, true`.
    - Add `'agency_ids_with_role'` to the definer-helper list; the expected count goes 6 → 7.
  - `schema.test.sql` grant matrix:
    - `when c.relname in ('client_billing', 'agency_offer', 'proposals') then 'authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,'`
    - `when c.relname in ('sync_jobs', 'proposal_versions') then 'authenticated:INSERT,authenticated:SELECT,'`
  
  The plan counts do not change.
- [ ] **Step 3: Run** `npx supabase db reset && npm run test:db`. Expected: FAIL (`relation "agency_offer" does not exist`).
- [ ] **Step 4: Implement** the migration as specified under Interfaces, with a header comment that names spec §11 and says these tables follow `client_billing`.
- [ ] **Step 5: Run** `npx supabase db reset && npm run seed:packs && npm run test:db && npm run gen:types && npm run typecheck`. Expected: PASS, all pgTAP files.
- [ ] **Step 6: Commit** `git add supabase/migrations/*_proposal_tables.sql supabase/tests/proposals.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql src/lib/database.types.ts`, then `git commit -m "feat(db): plans and prices, proposals and immutable versions, readable by owners and admins only"`.

---

### Task 8: `proposal_send`, `proposal_view` and the one anon function

**Files:**
- Create: `supabase/migrations/<stamp>_proposal_functions.sql` (via `npx supabase migration new proposal_functions`), `supabase/tests/proposal_functions.test.sql`
- Modify: `supabase/tests/rls.test.sql`, `docs/superpowers/rulings/2026-10-07-core-crm-rulings.md`, `src/lib/database.types.ts` (generated)

**Interfaces:**
- Consumes: Task 7 tables; `public.move_opportunity(bigint, bigint)` (ruling 20).
- Produces (SQL):
  - `public.proposal_send(p_proposal_id bigint, p_content jsonb, p_valid_until date, p_new_token_hash bytea) returns int`, `language plpgsql security invoker set search_path = ''`. Revoke execute from `public, anon`; grant it to `authenticated`. In one transaction:
    1. Select the proposal `for update`, with its client's `timezone` and the deal's `contact_id`. Not visible → `raise … using errcode = 'PR001'` ("proposal not found").
    2. `p_valid_until < (now() at time zone tz)::date` → `PR002`.
    3. No stored hash and `p_new_token_hash is null` → `PR003` ("the first send needs a link").
    4. `v_version := coalesce(max(version), 0) + 1` for the proposal. Insert the version `(proposal_id, client_id, version, content, valid_until, sent_by = (select auth.uid()))`.
    5. Update the proposal: `link_expires_at = ((p_valid_until + 1)::timestamp at time zone tz)` (the end of the valid-until day, client-local) and `link_token_hash = coalesce(p_new_token_hash, link_token_hash)`. `link_revoked_at` is untouched.
    6. Insert an activity `(client_id, contact_id, opportunity_id, type 'system', body {"text": "Proposal v<n> sent"}, actor_user_id = (select auth.uid()))`.
    7. Forward-only move: the target stage key is `'breakdown_delivered'` when `p_content ->> 'mode' = 'breakdown'`, else `'proposal_sent'`. Look it up in the deal's own pipeline. Call `perform public.move_opportunity(deal, target)` only when the deal's `status = 'open'`, the target exists, and the target's `position` is greater than the current stage's.
    8. Return `v_version`.
  - `public.proposal_view(p_token text, p_record boolean) returns jsonb`, `language plpgsql security definer set search_path = ''`. Revoke execute from `public, anon, authenticated`; grant it to `anon` only.
    1. Return null at once unless `p_token ~ '^[A-Za-z0-9_-]{43}$'` (a null token also returns null).
    2. Find the proposal with `link_token_hash = sha256(convert_to(p_token, 'UTF8'))`, `link_revoked_at is null` and `link_expires_at > now()`. Take its latest version (`order by version desc limit 1`). No match → null.
    3. With `p_record`, lock the proposal row `for update`, re-read `last_viewed_at` and `followup_task_id`, then apply the visit rules only when `last_viewed_at is null or last_viewed_at <= now() - interval '30 minutes'` [assumption, spec §8]:
       - Set `visit_count + 1`, `first_viewed_at = coalesce(first_viewed_at, now())` and `last_viewed_at = now()`.
       - Insert an activity: type `'system'`, body `{"text": "Proposal v<version> opened (visit <visit_count>)"}`, `actor_user_id` null, with the deal's `contact_id` and `opportunity_id`.
       - Unless `followup_task_id` names a task with `done_at is null`, insert a task:
         - title `'Proposal opened: follow up'`
         - `due_at = ((now() at time zone tz)::date + time '23:59') at time zone tz` (today, 23:59 client-local)
         - `assignee_user_id = coalesce(deal.owner_user_id, latest version's sent_by)`
         - the deal's `contact_id` and `opportunity_id`
         
         Then store its id in `followup_task_id`.
    4. Return `jsonb_build_object('content', content, 'valid_until', valid_until)`.
- Produces (guard, `rls.test.sql`, catalog section). The assertion "no function in public is executable by anon" is replaced by:

```sql
-- Ruling 52 (amends ruling 12): the only public function anon may execute. Adding one needs a security review and a new ruling.
create temp table anon_allowed (fn regprocedure);
insert into anon_allowed values ('public.proposal_view(text, boolean)');
select is((select count(*) from anon_allowed), 1::bigint, 'the anon allow-list has exactly one entry (ruling 52)');
select is(
  (select count(*) from pg_proc p
   where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')
     and p.oid not in (select fn from anon_allowed)),
  0::bigint, 'no function in public is executable by anon, except the allow-list');
select ok(has_function_privilege('anon', 'public.proposal_view(text, boolean)', 'execute'), 'anon executes proposal_view');
```

  The plan count grows by 2 (58 → 60).
- Produces (ruling, appended after ruling 50 in the rulings file): "Ruling 52 (amends ruling 12): exactly one function in `public` may be executable by anon: `public.proposal_view(text, boolean)` — security definer, takes the raw link token and compares its SHA-256, returns only the latest sent version of one proposal and applies the visit rules; `supabase/tests/rls.test.sql` keeps an allow-list with exactly this entry and a test that the list has one entry; a second anon function needs its own security review and a new ruling — the Proposal Generator's private link needs one anonymous read (spec 2026-10-08 §12, decision 1) — cost if wrong: a second anon function can only slip in by changing the count test, which a reviewer sees." (Number 52: the parity ledger already uses "Ruling 51".)

- [ ] **Step 1: Write the failing pgTAP test** `supabase/tests/proposal_functions.test.sql`, with the guard block and `plan(n)` = the number of assertions.
  - Fixtures (superuser): agency 1 with M owner and S staff. Client A with `timezone 'America/Chicago'`. Pipeline `sales` with stages (key, position, kind): `sourced` 0, `discovery_held` 1, `breakdown_delivered` 2, `proposal_sent` 3, `contract_out` 4 (all open), `won` 5 won, `lost` 6 lost. Contact `k`.
  - Deals: `d1` at `discovery_held` (owner M), `d2` at `discovery_held` (no owner), `d3` at `contract_out`, `d4` at `won` (status `won`). Proposals `p1`–`p4` for them, `created_by` M.
  - Tokens: `T1`…`T5` = `'Trifecta_proposal-link_fixture_token_00000'` || 1…5 (43 characters each). `fx` holds the ids and `today` = `(now() at time zone 'America/Chicago')::date`, with `grant select on fx to authenticated, anon`.
  - A call made only for its effect (a setup send, an anon visit) runs as `do $$ begin perform <call>; end $$;`, so the file prints TAP only. Superuser checks follow each anon call after `reset role`.

```sql
-- M, aal2
select is(proposal_send((select p1 from fx), '{"mode": "proposal", "note": "first"}', (select today + 30 from fx), sha256(convert_to('Trifecta_proposal-link_fixture_token_000001', 'UTF8'))), 1, 'the first send makes version 1');
select is((select s.key from opportunities o join pipeline_stages s on s.id = o.stage_id where o.id = (select d1 from fx)), 'proposal_sent', 'an open deal moves forward to Proposal sent');
select is((select link_expires_at from proposals where id = (select p1 from fx)), (select ((today + 31)::timestamp at time zone 'America/Chicago') from fx), 'the link lives to the end of the valid-until day in Chicago, not UTC');
select is((select body ->> 'text' from activities where opportunity_id = (select d1 from fx) and type = 'system' order by id desc limit 1), 'Proposal v1 sent', 'the send writes the timeline');
select is(proposal_send((select p1 from fx), '{"mode": "proposal", "note": "second"}', (select today + 30 from fx), null), 2, 'a later send makes version 2');
select ok((select link_token_hash = sha256(convert_to('Trifecta_proposal-link_fixture_token_000001', 'UTF8')) from proposals where id = (select p1 from fx)), 'a later send keeps the link');
select is((select count(*) from activities where opportunity_id = (select d1 from fx) and type = 'stage_change'), 1::bigint, 'a deal already at Proposal sent does not move again');
select throws_ok($$select proposal_send((select p2 from fx), '{"mode": "proposal"}', (select today + 30 from fx), null)$$, 'PR003', null, 'the first send needs a link');
select throws_ok($$select proposal_send((select p2 from fx), '{"mode": "proposal"}', (select today - 1 from fx), sha256(convert_to('Trifecta_proposal-link_fixture_token_000002', 'UTF8')))$$, 'PR002', null, 'a valid-until day in the past is refused');
select lives_ok($$select proposal_send((select p2 from fx), '{"mode": "breakdown"}', (select today + 30 from fx), sha256(convert_to('Trifecta_proposal-link_fixture_token_000002', 'UTF8')))$$, 'a breakdown sends');
select is((select s.key from opportunities o join pipeline_stages s on s.id = o.stage_id where o.id = (select d2 from fx)), 'breakdown_delivered', 'a breakdown moves the deal to Breakdown delivered');
-- p3 sends a breakdown (target position 2 < contract_out's 4) with T3, and p4 a proposal (won deal) with T4, then:
select is((select s.key from opportunities o join pipeline_stages s on s.id = o.stage_id where o.id = (select d3 from fx)), 'contract_out', 'a send never moves a deal backward');
select is((select status from opportunities where id = (select d4 from fx)), 'won', 'a closed deal does not move');
-- S (staff), aal2
select throws_ok($$select proposal_send((select p1 from fx), '{"mode": "proposal"}', (select today + 30 from fx), null)$$, 'PR001', null, 'staff cannot send a proposal');
-- anon (reset role; set local role anon), then superuser checks after each call
select ok((select proposal_view('Trifecta_proposal-link_fixture_token_000001', false) -> 'content' ->> 'note') = 'second', 'a valid token returns the latest version');
select is((select array[visit_count, (select count(*)::int from activities where body ->> 'text' like 'Proposal v2 opened%')] from proposals where id = (select p1 from fx)), array[0, 0], 'reading the page (p_record false) writes nothing');
-- anon: select proposal_view(T1, true)
select is((select array[visit_count::text, (select body ->> 'text' from activities where body ->> 'text' like 'Proposal v2 opened%')] from proposals where id = (select p1 from fx)), array['1', 'Proposal v2 opened (visit 1)'], 'the first visit is counted on the timeline');
select is((select row(title, assignee_user_id, due_at)::text from tasks where opportunity_id = (select d1 from fx)), (select row('Proposal opened: follow up', '11111111-1111-1111-1111-111111111111'::uuid, ((today + time '23:59') at time zone 'America/Chicago'))::text from fx), 'the first visit makes one follow-up task for the deal owner, due today');
-- anon: select proposal_view(T1, true) again
select is((select array[visit_count, (select count(*)::int from tasks where opportunity_id = (select d1 from fx))] from proposals where id = (select p1 from fx)), array[1, 1], 'a repeat within 30 minutes writes nothing');
-- superuser: update proposals set last_viewed_at = now() - interval '31 minutes' where id = p1; anon views T1 with p_record
select is((select array[visit_count, (select count(*)::int from tasks where opportunity_id = (select d1 from fx))] from proposals where id = (select p1 from fx)), array[2, 1], 'a later visit is counted, and no second task while the first is open');
-- superuser: mark that task done, move last_viewed_at back 31 minutes; anon views T1 with p_record
select is((select count(*) from tasks where opportunity_id = (select d1 from fx)), 2::bigint, 'a visit after the task is done makes a new one');
-- anon views T2 with p_record
select is((select assignee_user_id from tasks where opportunity_id = (select d2 from fx)), '11111111-1111-1111-1111-111111111111'::uuid, 'without a deal owner the sender gets the task');
select ok((select bool_and(proposal_view(t, true) is null) from unnest(array['Trifecta_proposal-link_fixture_token_00000', 'Trifecta_proposal-link_fixture_token_0000011', 'Trifecta_proposal-link_fixture_token_00000=', 'Trifecta_proposal-link_fixture_token_00000 ', 'Trifecta_proposal-link_fixture_token_00000/', null]) t), 'a malformed token returns null');
select is(proposal_view('Trifecta_proposal-link_fixture_token_000009', true), null, 'a well-formed wrong token returns null');
-- superuser: update proposals set link_expires_at = now() - interval '1 second' where id = p2
select is(proposal_view('Trifecta_proposal-link_fixture_token_000002', false), null, 'an expired link returns null');
-- superuser: update proposals set link_revoked_at = now() where id = p3
select is(proposal_view('Trifecta_proposal-link_fixture_token_000003', false), null, 'a turned-off link returns null');
-- superuser: update proposals set link_token_hash = sha256(convert_to(T5, 'UTF8')) where id = p1
select is(proposal_view('Trifecta_proposal-link_fixture_token_000001', false), null, 'the old token stops working after a new link');
select isnt(proposal_view('Trifecta_proposal-link_fixture_token_000005', false), null, 'the new token works');
select throws_ok($$select count(*) from proposals$$, '42501', null, 'anon cannot read proposals');
select throws_ok($$select count(*) from proposal_versions$$, '42501', null, 'anon cannot read proposal versions');
select throws_ok($$select count(*) from agency_offer$$, '42501', null, 'anon cannot read plans and prices');
-- catalog (reset role)
select is((select array[has_function_privilege('anon', 'public.proposal_view(text, boolean)', 'execute'), has_function_privilege('authenticated', 'public.proposal_view(text, boolean)', 'execute')]), array[true, false], 'only anon executes proposal_view');
select is((select array[has_function_privilege('anon', 'public.proposal_send(bigint, jsonb, date, bytea)', 'execute'), has_function_privilege('authenticated', 'public.proposal_send(bigint, jsonb, date, bytea)', 'execute')]), array[false, true], 'only authenticated executes proposal_send');
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.proposal_view(text, boolean)'::regprocedure), 'proposal_view is security definer with an empty search_path');
select ok((select not prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.proposal_send(bigint, jsonb, date, bytea)'::regprocedure), 'proposal_send is security invoker with an empty search_path');
select is(encode(sha256(convert_to('Trifecta_proposal-link_fixture_token_000001', 'UTF8')), 'hex'), '6e2229f353728e0c9d5c4a26c3cced2b25e204fa7c1c726c84dea63a5ba642e5', 'Postgres sha256 matches the Node fixture hash (Task 9)');
```

- [ ] **Step 2: Change the anon guard** in `rls.test.sql` as above, and append ruling 52 to the rulings file.
- [ ] **Step 3: Run** `npx supabase db reset && npm run test:db`. Expected: FAIL (functions missing).
- [ ] **Step 4: Implement** the migration as specified under Interfaces.
- [ ] **Step 5: Run** `npx supabase db reset && npm run seed:packs && npm run test:db && npm run gen:types && npm run typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `git add supabase/migrations/*_proposal_functions.sql supabase/tests/proposal_functions.test.sql supabase/tests/rls.test.sql docs/superpowers/rulings/2026-10-07-core-crm-rulings.md src/lib/database.types.ts`, then `git commit -m "feat(db): proposal_send (versioned, forward-only) and proposal_view, the one anon function (ruling 52)"`.

---

### Task 9: Link tokens, loaders and the proposal actions

**Files:**
- Create: `src/lib/proposals/token.ts`, `src/lib/proposals/load.ts`, `src/lib/supabase/anon.ts`, `src/lib/actions/proposals.ts`, `src/lib/actions/proposal-view.ts`, `tests/unit/proposals/token.test.ts`, `tests/unit/actions/proposals.test.ts`, `tests/unit/actions/proposal-view.test.ts`

**Interfaces:**
- Consumes: `buildProposal`, `factsCheck` (Task 6); `draftSchema`, `ProposalDraft`, `RoiPack` (Task 4); `offerSchema`, `AgencyOffer` (Task 4); `roiSchema` (Task 3); `CATALOG` (Task 2); `MODULES` (Task 2); `localDate`, `addDays` (`src/lib/time.ts`); `begin`, `attempt`, `dbFailure`, `fail`, `invalid`, `recordId`, `writtenId`, `Supabase` (`src/lib/actions/common.ts`); RPCs `proposal_send`, `proposal_view` (Task 8).
- Produces (`src/lib/proposals/token.ts`, Node `crypto`, no `server-only`, so it stays unit-testable):
  - `LINK_TOKEN = /^[A-Za-z0-9_-]{43}$/`; `isLinkToken(text: unknown): text is string`.
  - `tokenHash(token: string): string` returns `"\\x" + sha256(token, utf8) hex`, PostgREST's bytea input.
  - `newLinkToken(): { token: string; hash: string }` (`randomBytes(32).toString("base64url")`).
  - `linkPath(token: string): string` returns `` `/p/${token}` ``.
- Produces (`src/lib/proposals/load.ts`):
  - `loadRoiPacks(supabase: Supabase): Promise<RoiPack[]>` reads `packs` (`key, name, version, definition`), keeps the newest version per key, keeps those whose `definition.roi` passes `roiSchema`, and drops key `ai-agency`. A failed read throws through `dbFailure(error, "load the industry packs")`.
  - `loadOffer(supabase: Supabase, agencyId: number): Promise<AgencyOffer | null>` reads `agency_offer` and parses it with `offerSchema`. No row or an invalid row → null.
- Produces (`src/lib/supabase/anon.ts`): `createAnonSupabase(): SupabaseClient<Database>`. It uses the publishable key with no cookies and `{ auth: { persistSession: false, autoRefreshToken: false } }`, so a call always runs as `anon`.
- Produces (`src/lib/actions/proposals.ts`, `"use server"`):
  - `saveProposalDraft(input: { client_id: number; opportunity_id: number; draft: ProposalDraft }): Promise<ActionResult<{ id: number }>>`. It validates with `draftSchema` (field errors under `draft.*`), then `update proposals set draft … .match({ client_id, opportunity_id }) … select("id")`. With no row it inserts `{ client_id, opportunity_id, draft, created_by: userId }` (`writtenId`, notFound "Opportunity not found.").
  - `sendProposal(input: { proposal_id: number; valid_until: string }): Promise<ActionResult<{ version: number; link: string | null }>>`:
    1. `begin(z.object({ proposal_id: recordId(), valid_until: z.iso.date() }))`.
    2. `proposals.select("id, client_id, opportunity_id, draft, link_token_hash, clients(agency_id, timezone, agencies(name))")` by id, `maybeSingle()`. None → `fail("Proposal not found.")`.
    3. `today = localDate(new Date(), timezone)`. If `valid_until` is not within `today` and `addDays(today, 90)`, throw `invalid({ valid_until: "Choose a day from today to 90 days ahead" })`.
    4. Parse the stored draft with `draftSchema` (invalid → `fail("Open the editor and save the proposal again.")`), then `loadRoiPacks` and `loadOffer`.
    5. `buildProposal({ number: id, draft, pack, offer, agencyName, catalog: CATALOG, modules: MODULES, today })`. The first blocker → `fail(blocker)`. `factsCheck(content)` non-empty → `fail(`Not sent: ${problems[0]}`)`.
    6. If `link_token_hash` is null → `newLinkToken()`.
    7. `rpc("proposal_send", { p_proposal_id, p_content: content, p_valid_until, p_new_token_hash: hash ?? null })`. Errors: `PR001` → "Proposal not found."; `PR002` → field `valid_until` "Choose today or a later day"; any other → `dbFailure(error, "send the proposal")`.
    8. Return `{ version, link: token ? linkPath(token) : null }`. The token is never logged.
  - `newProposalLink(proposalId: number): Promise<ActionResult<{ link: string }>>`: `update proposals set { link_token_hash: hash, link_revoked_at: null }` with `.eq("id", id).not("link_token_hash", "is", null).select("id")`. No row → `fail("Send the proposal before making a link.")`.
  - `turnOffProposalLink(proposalId: number): Promise<ActionResult<{ id: number }>>`: `update { link_revoked_at: new Date().toISOString() }` with `.eq("id", id).is("link_revoked_at", null).select("id")`. No row → `fail("The link is already off.")`.
- Produces (`src/lib/actions/proposal-view.ts`, `"use server"`): `recordProposalView(token: string): Promise<void>`. It returns at once unless `isLinkToken(token)`. Otherwise it calls `createAnonSupabase().rpc("proposal_view", { p_token: token, p_record: true })`. An error logs `console.error("could not record a proposal view", { code })` only and resolves.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/proposals/token.test.ts
test("the fixture token hashes to the value pgTAP checks in Postgres", () =>
  expect(tokenHash("Trifecta_proposal-link_fixture_token_000001")).toBe("\\x6e2229f353728e0c9d5c4a26c3cced2b25e204fa7c1c726c84dea63a5ba642e5"));
test("a new token is 43 base64url characters from 32 random bytes, and never repeats", () => {
  const a = newLinkToken(), b = newLinkToken();
  expect(isLinkToken(a.token)).toBe(true); expect(Buffer.from(a.token, "base64url")).toHaveLength(32);
  expect(a.token).not.toBe(b.token); expect(a.hash).toBe(tokenHash(a.token));
});
test.each(["", "x".repeat(42), "x".repeat(44), `${"x".repeat(42)}=`, `${"x".repeat(42)} `, `${"x".repeat(42)}/`, null, 42])("isLinkToken rejects %j", (t) => expect(isLinkToken(t)).toBe(false));
// tests/unit/actions/proposals.test.ts (fake-supabase as in billing.test.ts; vi.setSystemTime(new Date("2026-10-09T15:00:00Z")))
// beforeEach: fake.ok("proposals.select", { id: 12, client_id: 7, opportunity_id: 21, draft, link_token_hash: null, clients: { agency_id: 1, timezone: "America/Chicago", agencies: { name: "Trifecta" } } });
//   fake.ok("packs.select", [{ key: "hvac", name: "HVAC", version: 1, definition: hvacDefinition }]); fake.ok("agency_offer.select", storedOffer); fake.ok("rpc.proposal_send", 1)
test("sends: the server builds the snapshot, and the first send makes the link", async () => {
  const r = await sendProposal({ proposal_id: 12, valid_until: "2026-11-08" });
  expect(r.ok && r.data.version).toBe(1);
  const link = r.ok ? r.data.link! : "";
  expect(link).toMatch(/^\/p\/[A-Za-z0-9_-]{43}$/);
  const call = fake.one("rpc.proposal_send");
  expect(call.payload).toMatchObject({ p_proposal_id: 12, p_valid_until: "2026-11-08", p_new_token_hash: tokenHash(link.slice(3)), p_content: { v: 1, number: 12, mode: "proposal" } });
});
test("a later send keeps the link", ...)                 // link_token_hash "\\xab…" → p_new_token_hash null, data.link null
test("refuses before any write when prices are missing", ...) // agency_offer.select null → { ok: false, error: "Set your plan prices first" }, no rpc call
test("the send runs factsCheck and refuses an unlabelled number", ...)
  // file top: vi.mock("@/lib/proposals/build", async (orig) => ({ ...(await orig()), factsCheck: vi.fn(() => []) }));
  // here: vi.mocked(factsCheck).mockReturnValueOnce(["money.total: a number has no label"])
  // → { ok: false, error: "Not sent: money.total: a number has no label" }, no rpc call
test("valid-until must be from today to 90 days ahead in the client's time zone", ...) // "2026-10-08" and "2027-01-08" → fieldErrors.valid_until
test("staff never find the proposal", ...)             // proposals.select null → "Proposal not found."
test("a database error is a plain message and never logs the token", async () => {
  fake.fail("rpc.proposal_send", { code: "XX000", message: "boom" });
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await sendProposal({ proposal_id: 12, valid_until: "2026-11-08" })).toEqual({ ok: false, error: "Could not send the proposal. Please try again." });
  const hash = (fake.one("rpc.proposal_send").payload as { p_new_token_hash: string }).p_new_token_hash;
  expect(JSON.stringify(spy.mock.calls)).not.toContain(hash.slice(2));
});
test("saveProposalDraft takes created_by from the session and validates the draft", ...)
test("newProposalLink replaces the hash and clears revoked; before a send it refuses", ...)
test("turnOffProposalLink sets revoked once", ...)
// tests/unit/actions/proposal-view.test.ts (vi.mock("@/lib/supabase/anon") → fake.client())
test("recordProposalView never calls the database for a malformed token", async () => {
  for (const t of ["", "x".repeat(42), `${"x".repeat(42)}=`]) await recordProposalView(t);
  expect(fake.all("rpc.proposal_view")).toHaveLength(0);
});
test("recordProposalView records with p_record true and logs only the code on failure", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/proposals/token.test.ts tests/unit/actions/proposals.test.ts tests/unit/actions/proposal-view.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same command, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/proposals/token.ts src/lib/proposals/load.ts src/lib/supabase/anon.ts src/lib/actions/proposals.ts src/lib/actions/proposal-view.ts tests/unit/proposals/token.test.ts tests/unit/actions/proposals.test.ts tests/unit/actions/proposal-view.test.ts`, then `git commit -m "feat(proposals): link tokens, server-side send with factsCheck, link actions and the view action"`.

---

### Task 10: Plans and prices page

**Files:**
- Create: `src/lib/actions/offer.ts`, `src/components/offer-form.tsx`, `src/app/(app)/agency/offer/page.tsx`, `tests/unit/actions/offer.test.ts`, `tests/e2e/proposals.spec.ts`
- Modify: `src/components/app-sidebar.tsx`, `src/components/top-bar.tsx`, `src/app/(app)/layout.tsx`, `tests/e2e/users.ts`, `tests/e2e/design.spec.ts:424`

**Interfaces:**
- Consumes: `offerFormSchema`, `OfferFormValues`, `DEFAULT_OFFER`, `toOfferForm`, `offerSchema`, `PLAN_KEYS` (Task 4); `MODULE_KEYS`, `MODULES` (Task 2); `getMemberRoles`, `canManageBilling` (`src/lib/data/load.ts`); `useSubmit`, `TextField`, `SelectField`, `FormError`.
- Produces:
  - `saveAgencyOffer(input: { agency_id: number } & OfferFormValues): Promise<ActionResult<{ agency_id: number }>>` (`"use server"`). It validates with `offerFormSchema`, then `agency_offer.upsert({ agency_id, plans, guarantee, terms, annual_discount_bp, updated_by: userId }, { onConflict: "agency_id" }).select("agency_id")`. An error goes to `dbFailure(error, "save plans and prices")`, so an admin's 42501 becomes the access message. No row → `fail("Agency not found.")`.
  - Route `/agency/offer` (metadata title "Plans and prices"):
    - `role` = the user's first `owner` membership, else the first `admin` one, else `notFound()`. One agency per user today; mark it `ponytail:`.
    - It reads the row with the RLS client: `offerSchema` parse, or `DEFAULT_OFFER`.
    - h1 "Plans and prices". `.meta`: "Proposals use these prices, per location. Sending stays off until Starter and the Option A plan have prices."
    - It renders `OfferForm`.
  - `OfferForm({ agencyId, values, readOnly }: { agencyId: number; values: OfferFormValues; readOnly: boolean })` (client, `<form method="post">`):
    - One `<fieldset>` per plan, legend = plan key in words: "Starter", "Growth", "Complete". Labels: "Name", "Monthly fee per location ($)", "Setup fee per location ($)", "Usage", "Term".
    - Each plan shows its saved line rows plus one blank row. Each row has "Module" (select of `MODULES` names), "Title", "What it does" and "Why it is in here". The button "Add a line" adds a blank row, up to 12.
    - Fieldset "Annual prepay": "Annual prepay discount (%)".
    - Fieldset "Guarantee": "Calls answered (%)", "Texts sent in time (%)", "Within (seconds)", with the hint "Counsel reviews the guarantee and the "What we do not promise" text before the first send."
    - Fieldset "Terms": "Pilot (days)", "Onboarding (days)", "Prices valid for (days)", "Booking link", "Reply email".
    - Button "Save plans and prices". Success shows `<p role="status">Saved.</p>` and calls `router.refresh()`.
    - `readOnly` puts every field in `<fieldset disabled>`, shows "Only an owner can change plans and prices." and drops the button.
  - Sidebar:
    - `AppSidebar({ clients, offer })`, `SidebarContent({ clients, rail, offer })`, `TopBar({ email, clients, offer })` and `MobileNav({ clients, offer })` gain `offer: boolean`.
    - The Agency group ends with `{ href: "/agency/offer", label: "Plans and prices", icon: Tags, current: mark("/agency/offer") }` when `offer` is true.
    - The `(app)` layout passes `offer = await getMemberRoles().then((r) => canManageBilling(r), () => false)`, because the sidebar must not take the page down.
  - `tests/e2e/users.ts`:
    - `singleAgencyId(): Promise<number>`
    - `deleteAgencyOffer(agencyId: number): Promise<void>`
  - `tests/e2e/proposals.spec.ts`: a `test.describe.serial("proposals")` block.
    - Module variables: `stamp = Date.now()`, `clientName = `E2E Proposals ${stamp}``, `agencyId`, and `owner`, `admin` and `staff` (`Credentials`).
    - `beforeAll`:
      - `script("seed-packs")`
      - `createMember` + `enrollTotp` for `e2e-proposals@example.com` (owner), `e2e-proposals-admin@example.com` ("admin") and `e2e-proposals-staff@example.com` ("staff")
      - `agencyId = await singleAgencyId()`, then `deleteAgencyOffer(agencyId)`
    - `afterAll`: `deleteAgencyOffer(agencyId)`, `deleteClientsNamed(clientName)`, and delete the three users.
    - Each test logs in its own user.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/actions/offer.test.ts (fake-supabase)
test("saves cents, basis points and the session user as updated_by, upserting on the agency", async () => {
  fake.ok("agency_offer.upsert", [{ agency_id: 1 }]);
  expect(await saveAgencyOffer({ agency_id: 1, ...form })).toEqual({ ok: true, data: { agency_id: 1 } });
  const call = fake.one("agency_offer.upsert");
  expect(call.payload).toMatchObject({ agency_id: 1, annual_discount_bp: 1667, updated_by: "user-1", plans: { starter: { monthly_cents: 49_700 } } });
  expect(call.options).toEqual({ onConflict: "agency_id" });
});
test("an admin's save is refused by the database with the access message", ...) // 42501 → "You do not have access to this client. Sign in again with MFA and retry."
test("refuses text-back wording and bad amounts before any write", ...)
// tests/e2e/proposals.spec.ts
test("owner sets plan prices, and they stay after a reload", async ({ page }) => {
  await loginWithMfa(page, owner);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Plans and prices", exact: true }).click();
  await expect(page).toHaveURL(/\/agency\/offer$/);
  await hydrated(page);
  const starter = page.getByRole("group", { name: "Starter" }), growth = page.getByRole("group", { name: "Growth" });
  await starter.getByLabel("Monthly fee per location ($)").fill("497");
  await starter.getByLabel("Setup fee per location ($)").fill("497");
  await growth.getByLabel("Monthly fee per location ($)").fill("1497");
  await growth.getByLabel("Setup fee per location ($)").fill("2500");
  await growth.getByLabel("Title").first().fill("Every lead in one place");
  await growth.getByLabel("What it does").first().fill("Calls, forms and deals in one CRM");
  await growth.getByLabel("Why it is in here").first().fill("Nothing slips between tools");
  await page.getByLabel("Booking link").fill("https://cal.example.com/e2e");
  await page.getByLabel("Reply email").fill("e2e-proposals@example.com");
  await page.getByRole("button", { name: "Save plans and prices" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(starter.getByLabel("Monthly fee per location ($)")).toHaveValue("497.00");
  await expect(page.getByLabel("Annual prepay discount (%)")).toHaveValue("16.67");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Plans and prices", exact: true })).toHaveAttribute("aria-current", "page");
});
test("admin reads plans and prices but cannot change them", async ({ page }) => {
  await loginWithMfa(page, admin);
  await page.goto("/agency/offer");
  await expect(page.getByRole("group", { name: "Starter" }).getByLabel("Monthly fee per location ($)")).toBeDisabled();
  await expect(page.getByText("Only an owner can change plans and prices.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save plans and prices" })).toHaveCount(0);
});
test("staff: no Plans and prices item and a 404 at /agency/offer", async ({ page }) => {
  await loginWithMfa(page, staff);
  await expect(page.getByRole("link", { name: "Plans and prices" })).toHaveCount(0);
  await page.goto("/agency/offer");
  await expect(page.getByText("This page could not be found.")).toBeVisible();
  await expect(page.getByLabel("Monthly fee per location ($)")).toHaveCount(0);
});
```

  `tests/e2e/design.spec.ts:424`: the Agency link count goes from `toHaveCount(4)` to `toHaveCount(5)`, because the design member is an owner.
- [ ] **Step 2: Run** `npm test -- tests/unit/actions/offer.test.ts` and `npx playwright test tests/e2e/proposals.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same commands plus `npx playwright test tests/e2e/design.spec.ts tests/e2e/hq.spec.ts`, then `npm run typecheck && npm run lint && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/actions/offer.ts src/components/offer-form.tsx "src/app/(app)/agency/offer/page.tsx" src/components/app-sidebar.tsx src/components/top-bar.tsx "src/app/(app)/layout.tsx" tests/unit/actions/offer.test.ts tests/e2e/proposals.spec.ts tests/e2e/users.ts tests/e2e/design.spec.ts`, then `git commit -m "feat(agency): Plans and prices page; owners edit, admins read, staff get a 404"`.

---

### Task 11: The proposal page, private link and PDF

**Files:**
- Create: `src/components/proposal-view.tsx`, `src/components/proposal-actions.tsx`, `src/app/(public)/layout.tsx`, `src/app/(public)/p/[token]/page.tsx`, `src/app/(public)/p/[token]/not-found.tsx`, `tests/unit/proposals/view.test.ts`
- Modify: `src/proxy.ts`, `tests/unit/proxy-matcher.test.ts`, `next.config.ts`, `src/app/globals.css:68`, `package.json`, `package-lock.json`, `tests/e2e/users.ts`, `tests/e2e/proposals.spec.ts`, `docs/go-live.md` (§6 Vercel)

**Interfaces:**
- Consumes: `ProposalContent`, `SECTION_TITLES`, `PLANNED_HEADING`, `NO_GUARANTEE_YET`, `DEAD_LINK_MESSAGE`, `readProposalView`, `buildProposal` (Task 6); `labelWord`, `showValue`, `usd`, `pct` (Task 5); `isLinkToken`, `newLinkToken`, `tokenHash` (Task 9); `createAnonSupabase` (Task 9); `recordProposalView` (Task 9).
- Produces:
  - `ProposalView({ content, validUntil, actions }: { content: ProposalContent; validUntil: string; actions?: ReactNode })`. A server-safe component with no hooks and no `dark:` utilities; it does not receive the token.
    - Top band:
      - `next/image` `/brand/logo-horizontal-dark.png` with alt "Trifecta"
      - the one h1: `` `Proposal for ${business}` `` (proposal) or `` `Business breakdown for ${business}` `` (breakdown)
      - "Prepared for {person}, {business}" (or just the business when the person is blank) and "Prepared by {prepared_by}"
      - the date as "Oct 9, 2026", "Prices valid until {date}" (breakdown: "Link valid until {date}"), and "Locations: {n}"
      - the label legend `<dl>` "How to read the numbers": "Your figure: a number you gave us." "Source N: a published figure, listed under Sources." "Assumption: a number we chose; replace it with yours." "Computed: arithmetic on the numbers shown, with its formula."
      - three headline links to `#money`, `#time` and `#software`: "Money at stake a month", "Hours given back a month", "Software you stop paying for". A range shows "$1,400 to $7,100 (estimate)"; null shows "Not counted yet".
    - The note, when present, is an `<aside aria-label="A note from {prepared_by}">`.
    - Sections are h2 with ids `needs`, `money`, `software`, `time`, `options`, `guarantee`, `next-steps` and `sources`, titled by `SECTION_TITLES`. A breakdown renders no `options` or `guarantee`. Planned items sit under an h3 `PLANNED_HEADING`.
    - Every table has a `<caption>` and `<th scope>`. Every number shows `showValue` beside `labelWord`. A computed value also shows its formula.
    - A citation is `<a href="#source-n">Source n</a>`; its first occurrence carries `id="cite-n"`. Each Sources `<li id="source-n">` shows name, link, date and kind, and a "Back to the text" link (`href="#cite-n"`, `aria-label="Back to where Source n is cited"`). The URL text prints (`hidden print:inline`).
    - Guarantee: the metrics as a list, then `refund`, or `NO_GUARANTEE_YET` when there are no metrics, then an h3 "What we do not promise" with `not_promised`.
    - Next steps: the text lines, then the actions as links styled as buttons (`print:hidden`), plus a print-only line with the booking URL and reply address.
    - Layout: one column, `max-w-[72ch]`. Below 640 px every table row stacks as a card (each cell shows its column name), so nothing scrolls sideways. Targets are at least 24 × 24 px, and brass appears only on `focus-visible`.
  - `ProposalActions()` (`"use client"`):
    - A "Download PDF" button (`window.print()`, `print:hidden`).
    - It renders `ViewBeacon`: `useParams<{ token: string }>()`, then in `useEffect`, once, `startTransition(() => { void recordProposalView(token); })`.
    - It also renders `<style href="proposal-print" precedence="default">{"@page { size: letter; margin: 0 }"}</style>`, and the page wrapper has `print:p-[0.6in]`. This leaves the browser no margin for its header and footer, which would otherwise print the URL and its token.
  - `src/app/(public)/layout.tsx`: `({ children }: { children: React.ReactNode })` → `<div data-proposal className="light min-h-dvh bg-background text-foreground">{children}</div>`. There is no app shell.
  - `globals.css:68`: `:root {` becomes `:root, .light {`, so the light tokens apply inside `.light` even when `<html>` has `.dark`.
  - `src/app/(public)/p/[token]/page.tsx`:
    - `export const metadata: Metadata = { title: "Proposal", robots: { index: false, follow: false } }`.
    - `ProposalPage({ params }: PageProps<"/p/[token]">)`:
      - `notFound()` unless `isLinkToken(token)`
      - otherwise `createAnonSupabase().rpc("proposal_view", { p_token: token, p_record: false })`
      - an error logs `{ code }` only and throws `new Error("Could not load the proposal.")`
      - `readProposalView(data) ?? notFound()`
      - renders `<ProposalView … actions={<ProposalActions />} />`
  - `not-found.tsx`: an h1 "Link not active" and `<p>{DEAD_LINK_MESSAGE}</p>`.
  - `src/proxy.ts`: the matcher's negative lookahead gains `p(?:/|$)|`. The comment says `/p/` pages and their view action run as anon, with no session.
  - `next.config.ts`: `async headers()` returns `[{ source: "/p/:token", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }, { key: "Referrer-Policy", value: "no-referrer" }, { key: "Cache-Control", value: "private, no-store" }] }]`. Next may replace `Cache-Control` on a dynamic page with its own `private, no-cache, no-store, max-age=0, must-revalidate`; both contain `private` and `no-store`, and the e2e checks only those two words. Record which value arrives.
  - `tests/e2e/users.ts`:
    - `createPackClient(member: { email: string; password: string; totpSecret: string }, name: string, packKey: string): Promise<number>`. It signs in with the publishable key, verifies a TOTP challenge (aal2), looks up the agency and the newest pack version with the service role, and calls `create_client_with_pack(agency, name, "America/Chicago", { name: "Main office" }, packKey, version)`.
    - `seedDeal(clientId: number, { name, stageKey, custom, company, contactFirst, contactLast, ownerEmail }): Promise<number>` (service role, pipeline `sales`).
    - `seedSentProposal(clientId: number, dealId: number, senderEmail: string, build: (proposalId: number) => ProposalContent, validUntil: string): Promise<{ proposalId: number; token: string }>`. It uses the service role: insert the proposal, then version 1, then set `link_token_hash = tokenHash(token)` and `link_expires_at` to the end of `validUntil` in the client's time zone, via `wallClockToIso`.
    - `proposalState(proposalId: number): Promise<{ visit_count: number; activities: string[]; tasks: { title: string; assignee_user_id: string | null }[] }>`.
    - `setProposalLink(proposalId: number, change: { revoked?: true; expired?: true }): Promise<void>`.
  - `docs/go-live.md` §6 adds:
    - "Proposal links (`/p/*`): if the Vercel plan offers Firewall rate limiting, add a rule on `/p/*` (for example 60 requests a minute per IP). Then check that `curl -I https://<app>/p/<any 43 letters>` answers 404 with `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer` and a `Cache-Control` containing `private` and `no-store`."
    - "The host's request log records proposal tokens; only the team can read it, and turning a link off takes one click."

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/proxy-matcher.test.ts: "/p/abc", "/p" join the skip list; "/packs", "/pipelines", "/px", "/p-x" join the proxied list.
// tests/unit/proposals/view.test.ts (renderToStaticMarkup(createElement(ProposalView, { content, validUntil: "2026-11-08" })); content = buildProposal(...) from Task 6's fixture)
test("one h1 and the section h2s in order", () => {
  const h2 = [...html.matchAll(/<h2[^>]*>([^<]*)<\/h2>/g)].map((m) => m[1]);
  expect(html.match(/<h1/g)).toHaveLength(1);
  expect(h2).toEqual(["What you need and why", "Money you could recover (estimate)", "Software you can stop paying for", "Time given back", "Your options", "Guarantee", "Next steps", "Sources"]);
});
test("a breakdown has no options, guarantee or price", ...) // h2 list without "Your options" and "Guarantee"; markup has no "$497"
test("every table has a caption and header cells", ...)     // count("<table") === count("<caption") and every table has "<th"
test("Source n links to the Sources list and back", ...)    // 'href="#source-1"', 'id="cite-1"', 'id="source-1"', 'href="#cite-1"'
test("labels are words: Your figure, Source n, Assumption, Computed", ...)
test("the markup holds no link token or proposal path", () => expect(html).not.toMatch(/\/p\/[A-Za-z0-9_-]{43}/));
// tests/e2e/proposals.spec.ts (appended; first: clientId = await createPackClient(owner, clientName, "ai-agency");
//   deal = await seedDeal(clientId, { name: "Seeded HVAC", stageKey: "discovery_held", ... });
//   seeded = await seedSentProposal(clientId, deal, owner.email, (id) => buildProposal({ number: id, draft, pack: hvac, offer, agencyName: "E2E Agency",
//     catalog: CATALOG, modules: live("crm", "ai_agents"), today }).content!, addDays(today, 30)))
test("a link without login shows the seven sections in order, with labels, sources and the privacy headers", async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  const response = (await page.goto(`/p/${seeded.token}`))!;
  expect(response.status()).toBe(200);
  expect(response.headers()["x-robots-tag"]).toBe("noindex, nofollow");
  expect(response.headers()["referrer-policy"]).toBe("no-referrer");
  expect(response.headers()["cache-control"]).toMatch(/private/);
  expect(response.headers()["cache-control"]).toMatch(/no-store/);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
  await expect(page.getByRole("heading", { level: 2 })).toHaveText([...Object.values(SECTION_TITLES)]);
  for (const label of ["Your figure", "Assumption", "Computed"]) await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Source 1", exact: true }).first()).toHaveAttribute("href", "#source-1");
  expect(await page.evaluate(() => [...document.scripts].filter((s) => s.src && new URL(s.src).origin !== location.origin).length)).toBe(0);
});
test("a request without scripts records no visit; the browser's open records one, with a timeline entry and a follow-up task", async ({ browser, request }) => {
  expect((await request.get(`/p/${seeded.token}`)).status()).toBe(200);
  expect((await proposalState(seeded.proposalId)).visit_count).toBe(0);
  const page = await (await browser.newContext()).newPage();
  await page.goto(`/p/${seeded.token}`);
  await expect.poll(async () => (await proposalState(seeded.proposalId)).visit_count).toBe(1);
  const state = await proposalState(seeded.proposalId);
  expect(state.activities).toContain("Proposal v1 opened (visit 1)");
  expect(state.tasks.map((t) => t.title)).toEqual(["Proposal opened: follow up"]);
  await page.reload();
  await page.waitForTimeout(1_000);
  expect((await proposalState(seeded.proposalId)).visit_count).toBe(1);
});
test("a dead link answers 404 with the one message", async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  for (const token of ["abc", "Trifecta_proposal-link_fixture_token_000009"]) {
    expect((await page.goto(`/p/${token}`))!.status()).toBe(404);
    await expect(page.getByText(DEAD_LINK_MESSAGE)).toBeVisible();
  }
  // a second seeded proposal on its own deal, turned off with setProposalLink(id, { revoked: true }): the same 404 and message
});
test("at 375 px nothing scrolls sideways; print hides the buttons, prints source links and leaves no page margin", async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width: 375, height: 812 } })).newPage();
  await page.goto(`/p/${seeded.token}`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("button", { name: "Download PDF" })).toBeHidden();
  await expect(page.getByText("https://invoca.com/reports/the-invoca-home-services-lead-conversion-benchmarks-report-2026").first()).toBeVisible();
  expect(await page.evaluate(() => [...document.styleSheets].some((s) => [...s.cssRules].some((r) => r instanceof CSSPageRule && r.style.margin === "0px")))).toBe(true);
});
test("the page passes an axe WCAG 2.2 AA scan, in the light theme even with the dark cookie", async ({ browser }) => {
  const plain = await (await browser.newContext()).newPage();
  await plain.goto(`/p/${seeded.token}`);
  const light = await plain.locator("[data-proposal]").evaluate((e) => getComputedStyle(e).backgroundColor);
  const context = await browser.newContext();
  await context.addCookies([{ name: "theme", value: "dark", url: "http://localhost:3000" }]);
  const page = await context.newPage();
  await page.goto(`/p/${seeded.token}`);
  expect(await page.locator("[data-proposal]").evaluate((e) => getComputedStyle(e).backgroundColor)).toBe(light);
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
});
```

- [ ] **Step 2: Run** `npm install --save-dev --save-exact @axe-core/playwright`, then `npm test -- tests/unit/proxy-matcher.test.ts tests/unit/proposals/view.test.ts` and `npx playwright test tests/e2e/proposals.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same commands plus `npx playwright test tests/e2e/auth.spec.ts tests/e2e/design.spec.ts` (the proxy changed), then `npm run typecheck && npm run lint && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/components/proposal-view.tsx src/components/proposal-actions.tsx "src/app/(public)/layout.tsx" "src/app/(public)/p/[token]/page.tsx" "src/app/(public)/p/[token]/not-found.tsx" src/proxy.ts next.config.ts src/app/globals.css package.json package-lock.json docs/go-live.md tests/unit/proxy-matcher.test.ts tests/unit/proposals/view.test.ts tests/e2e/users.ts tests/e2e/proposals.spec.ts`, then `git commit -m "feat(proposals): private /p/ link page, anon only, noindex and no-referrer, print-to-PDF, view counted after load"`.

---

### Task 12: Editor, the deal's Proposal section, and the full gate

**Files:**
- Create: `src/lib/proposals/status.ts`, `tests/unit/proposals/status.test.ts`, `src/components/proposal-editor.tsx`, `src/components/proposal-section.tsx`, `src/components/proposal-link.tsx`, `src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/proposal/page.tsx`
- Modify: `src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx`, `tests/e2e/proposals.spec.ts`, `tests/e2e/users.ts`

**Interfaces:**
- Consumes: `saveProposalDraft`, `sendProposal`, `newProposalLink`, `turnOffProposalLink` (Task 9); `loadRoiPacks`, `loadOffer` (Task 9); `prefillDraft`, `ProposalDraft`, `RoiPack`, `parseFigure`, `AgencyOffer` (Task 4); `buildProposal`, `NOTE_REMINDER` (Task 6); `ProposalView` (Task 11); `CATALOG`, `MODULES`, `catalogStale` (Task 2); `getClient`, `getMemberRoles`, `canManageBilling`; `localDate`, `addDays`; `Section`, `AppLink`, `useSubmit`, `TextField`, `SelectField`, `TextAreaField`, `FormError`.
- Produces:
  - `src/lib/proposals/status.ts`: `type ProposalSummary = { versions: { version: number; sent_at: string; valid_until: string }[]; visit_count: number; link_expires_at: string | null; link_revoked_at: string | null }`. `proposalStatus(p: ProposalSummary | null, timeZone: string, now: Date): string`:
    - null → "No proposal yet."
    - no versions → "Draft, not sent yet."
    - else `` `Sent v${n} ${Mon D of sent_at in timeZone}, valid until ${Mon D of valid_until}; ${visits}` `` where visits is "not opened yet", "opened 1 time" or "opened N times", plus "; link turned off" when revoked, or "; link expired" when `link_expires_at <= now`.
  - `ProposalSection({ clientId, opportunityId, timeZone, proposal })`, a server component:
    - `<Section id="proposal" title="Proposal">` with the status line `<p>`.
    - `<AppLink href=".../proposal">` "Create proposal" (none yet) or "Edit proposal".
    - `ProposalLinkButtons({ proposalId, active })`, a client component in `proposal-link.tsx`, shown when a version exists: "New link" (`newProposalLink`, then `LinkOnce`), and "Turn off link" (`turnOffProposalLink`, shown only while `active`). Both are `<form method="post">` and call `router.refresh()` after success.
  - `LinkOnce({ path }: { path: string })` (client, in `proposal-link.tsx`):
    - the text "Copy this link now. We keep only a fingerprint of this link. If you lose it, make a new one; the old one stops working."
    - a read-only input labelled "Proposal link" holding `` `${location.origin}${path}` ``
    - a "Copy link" button (`navigator.clipboard.writeText`) that then shows `<p role="status">Copied.</p>`
  - The deal page renders `ProposalSection` after Details only when `client.pack_key === "ai-agency" && canManageBilling(await getMemberRoles(), client.agency_id)`. It reads `proposals.select("id, link_expires_at, link_revoked_at, visit_count, proposal_versions(version, sent_at, valid_until)")` by `opportunity_id` (`maybeSingle`) in the existing `Promise.all`.
  - Editor route `.../opportunities/[opportunityId]/proposal` (metadata title "Proposal"):
    - `notFound()` unless the same two checks hold.
    - It loads:
      - the deal: `name, custom, companies(name), contacts(first_name, last_name)`
      - the proposal: `id, draft, proposal_versions(version, sent_at, valid_until, content)`
      - `loadRoiPacks`, `loadOffer(client.agency_id)`, and the agency name
    - `initial` = the stored draft when it parses with `draftSchema`, else `prefillDraft({ business: company name, person: contact name, custom }, packs)`.
    - It renders a back link "Back to the deal", the h1 `` `Proposal: ${deal.name}` ``, and `ProposalEditor`.
    - Then an h2 "Sent versions" with one `<details>` per version, newest first. The summary reads "Version {n}, sent {Mon D}, valid until {Mon D}", and the body is `ProposalView` (read-only).
  - `ProposalEditor({ clientId, opportunityId, proposalId, initial, packs, offer, agencyName, today })` (client). Its form groups follow spec §3. Industry and Locations are single fields; the other groups are each a `<fieldset>`:
    - "Prepared for": "Business name" and "Person's name".
    - "Industry": a select of `packs` names.
    - "Locations": a number input, 1–100.
    - "Business figures": one field per ROI input except `cost_per_hour`. Each label has a unit suffix: " (%)" for shares, " ($)" for money. The hint is the benchmark from `resolveInputs`.
    - "Your team": "Staff hours a month on phones and follow-up", "Hourly wage ($)" (= `figures.cost_per_hour`), "Gross margin (%) (optional)", and the checkbox "Show the hourly wage in the proposal".
    - "Current tools": rows with "Tool" (native select with `<optgroup label={group}>` per catalog group, plus an option "Other (type it in)"), "Quantity", and "Monthly cost ($)" (prefilled by `prefillCents` × quantity; editing it makes it the business's figure). A hand-typed row has "Tool name", "Plan" and "Replaced by" (a select: "Stays (no module)" plus the module names). An "Add a tool" button adds a row.
    - "Options": "Option A plan" (Growth or Complete) and the checkbox "Include your options".
    - "Note": a textarea, max 600, with the hint `NOTE_REMINDER`.
    
    Live preview: `<section aria-label="Preview">` renders `ProposalView` of `buildProposal({ number: proposalId ?? 0, draft, pack, offer, agencyName, catalog: CATALOG, modules: MODULES, today })` with `validUntil` from the send form. Above it, `<ul aria-label="Before you send">` lists blockers, then warnings.
    
    Actions:
    - "Save proposal" (`saveProposalDraft`; success "Saved." and `router.refresh()`).
    - The send form: "Valid until" (`type="date"`, default `addDays(today, offer?.terms.validity_days ?? 30)`, min today, max today + 90) and the button "Send proposal".
      - The button is disabled while the form has unsaved changes, with "Save your changes before sending", while there are blockers (the first is shown), and while no proposal id exists.
      - On success it shows "Sent version {n}." and, on a first send, `LinkOnce`.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/proposals/status.test.ts
const NOW = new Date("2026-10-10T12:00:00Z");
const sent = (over = {}) => ({ versions: [{ version: 1, sent_at: "2026-10-08T15:00:00Z", valid_until: "2026-11-07" }, { version: 2, sent_at: "2026-10-09T15:00:00Z", valid_until: "2026-11-08" }],
  visit_count: 3, link_expires_at: "2026-11-09T06:00:00Z", link_revoked_at: null, ...over });
test("no proposal, a draft, and a sent proposal with visits", () => {
  expect(proposalStatus(null, "America/Chicago", NOW)).toBe("No proposal yet.");
  expect(proposalStatus({ ...sent(), versions: [] }, "America/Chicago", NOW)).toBe("Draft, not sent yet.");
  expect(proposalStatus(sent(), "America/Chicago", NOW)).toBe("Sent v2 Oct 9, valid until Nov 8; opened 3 times");
});
test("one visit, none, a turned-off link and an expired one", () => {
  expect(proposalStatus(sent({ visit_count: 1 }), "America/Chicago", NOW)).toBe("Sent v2 Oct 9, valid until Nov 8; opened 1 time");
  expect(proposalStatus(sent({ visit_count: 0 }), "America/Chicago", NOW)).toBe("Sent v2 Oct 9, valid until Nov 8; not opened yet");
  expect(proposalStatus(sent({ link_revoked_at: "2026-10-10T00:00:00Z" }), "America/Chicago", NOW)).toMatch(/; link turned off$/);
  expect(proposalStatus(sent({ link_expires_at: "2026-10-10T11:59:59Z" }), "America/Chicago", NOW)).toMatch(/; link expired$/);
});
// tests/e2e/proposals.spec.ts (appended; dealId = await seedDeal(clientId, { name: "Hartley HVAC replacement", stageKey: "discovery_held",
//   custom: { industry: "HVAC", locations: 2, monthly_inbound_calls: 500, average_job_value: 35_000 }, company: "Hartley HVAC", contactFirst: "Pat", contactLast: "Hartley", ownerEmail: owner.email }))
test("owner creates a proposal from the deal, previews it, sends it and copies the link", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await loginWithMfa(page, owner);
  await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
  const section = page.getByRole("region", { name: "Proposal" });
  await expect(section).toContainText("No proposal yet.");
  await section.getByRole("link", { name: "Create proposal" }).click();
  await hydrated(page);
  await expect(page.getByLabel("Business name")).toHaveValue("Hartley HVAC");
  await expect(page.getByLabel("Person's name")).toHaveValue("Pat Hartley");
  await expect(page.getByLabel("Locations")).toHaveValue("2");
  await expect(page.getByLabel("Inbound calls per month")).toHaveValue("500");
  await expect(page.getByLabel("Value of a recovered job ($)")).toHaveValue("350.00");
  const preview = page.getByRole("region", { name: "Preview" });
  await expect(preview.getByRole("heading", { name: "Money you could recover (estimate)" })).toBeVisible();
  await expect(preview.getByRole("heading", { name: "When these ship (not counted)" }).first()).toBeVisible();
  await page.getByLabel("Note").fill("Version one note");
  await page.getByRole("button", { name: "Save proposal" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Send proposal" }).click();
  await expect(page.getByText("Sent version 1.")).toBeVisible();
  const field = page.getByLabel("Proposal link");
  await expect(field).toHaveValue(/\/p\/[A-Za-z0-9_-]{43}$/);
  link = await field.inputValue();
  await page.getByRole("button", { name: "Copy link" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
  await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
  await expect(page.getByRole("region", { name: "Proposal" })).toContainText(/Sent v1 \w{3} \d{1,2}, valid until \w{3} \d{1,2}; not opened yet/);
  await expect(page.getByRole("region", { name: "History" })).toContainText("Proposal v1 sent");
  await expect(page.getByRole("region", { name: "Details" })).toContainText("Proposal sent");
});
test("the link shows version 1, then version 2 after the next send", ...)
  // fresh context opens `link` → "Version one note"; owner edits the note to "Version two note", saves, sends ("Sent version 2.", no new link field);
  // the fresh context reloads → "Version two note" and not "Version one note"; the editor's "Sent versions" lists Version 2 and Version 1
test("turning the link off shows the message; a new link works and the old one stays dead", ...)
  // "Turn off link" → old link 404 + DEAD_LINK_MESSAGE; "New link" → LinkOnce shows a different path; it opens; the old one is still 404
test("admin can open the editor; staff sees no Proposal section and gets a 404 at the editor", async ({ page }) => {
  await loginWithMfa(page, admin);
  await page.goto(`/clients/${clientId}/opportunities/${dealId}/proposal`);
  await expect(page.getByRole("button", { name: "Save proposal" })).toBeVisible();
  await page.context().clearCookies();
  await loginWithMfa(page, staff);
  await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
  await expect(page.getByRole("region", { name: "Proposal" })).toHaveCount(0);
  await page.goto(`/clients/${clientId}/opportunities/${dealId}/proposal`);
  await expect(page.getByText("This page could not be found.")).toBeVisible();
});
```

  The admin test is the spec's "Access for owner, admin and staff". Its staff half is named `staff sees no Proposal section and gets a 404 at the editor` in Review Focus 5.
- [ ] **Step 2: Run** `npm test -- tests/unit/proposals/status.test.ts` and `npx playwright test tests/e2e/proposals.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run the full gate:** `npm run typecheck && npm run lint && npm test && npm run test:int && npm run test:db && npm run test:e2e`. Expected: all PASS. Record the exact pass counts per suite in the report. Also record which `Cache-Control` value `/p/` returned (Task 11), and the manual checks this task leaves to Renan (see "For Renan").
- [ ] **Step 5: Commit** `git add src/lib/proposals/status.ts src/components/proposal-editor.tsx src/components/proposal-section.tsx src/components/proposal-link.tsx "src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx" "src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/proposal/page.tsx" tests/unit/proposals/status.test.ts tests/e2e/proposals.spec.ts tests/e2e/users.ts`, then `git commit -m "feat(proposals): editor with live preview, deal Proposal section, versioned sends and link controls"`.

---

## For Renan: before the first proposal goes out

1. **Enter your prices.** This is Decision 1, still your open item, and sending stays off until you do it.
   - Sign in and open **Plans and prices**, the last item of the sidebar's Agency section (`/agency/offer`). Only owners can save; admins see it read-only and staff do not see it at all.
   - For **Starter**, **Growth** and **Complete**, enter the monthly fee and the setup fee *per location*, in dollars (for example `497` or `497.50`). Leave a plan's monthly fee blank to not offer it. For reference only, the kit's research figures are Starter $497 + $497, Growth $1,497 + $2,500 and Complete $2,997 + $5,000 (inference, `docs/offers/starter/README.md`). Enter your own.
   - Fill **Usage** and **Term** per plan, then the line items. For each line, pick the module that delivers it, then write a title, "What it does" and "Why it is in here". A line whose module is not live yet is hidden from proposals, and the editor tells you, so a proposal never sells what you cannot deliver today. The form refuses missed-call text-back wording until counsel confirms it.
   - **Annual prepay discount (%)**: 16.67 means two months free (Decision 8).
   - **Guarantee** defaults to 98% of calls answered and 95% of texts within 60 seconds (Decision 7).
   - **Terms**: pilot days, onboarding days, prices valid for (30, Decision 5), your booking link and your reply email.
   - Press **Save plans and prices**. Send stays disabled with "Set your plan prices first" until Starter and the Option A plan (Growth by default) both have a monthly fee and a setup fee.
2. **Counsel reviews the guarantee before the first send.** `FACT-CHECK.md` "Needs a lawyer" item 7 requires it. Have counsel read the Guarantee section exactly as proposals print it:
   - "At least {98}% of calls that reach our line are answered, by the AI or by a person it transfers to."
   - "At least {95}% of web-form text replies go out within {60} seconds."
   - "If we miss it/either in a calendar month, measured from the system's own call and message logs, which you can see, that month's fee is refunded in full."
   - The fixed "What we do not promise": "We do not promise a number of jobs, revenue or return on this fee. Those depend on your prices, your team and your market. The figures in section 2 are estimates from your numbers and industry benchmarks, and we label them that way."
   
   The app does not block a send for this review; it is your step. The wording lives in `src/lib/proposals/build.ts`, so any change counsel asks for is a code change, and every proposal then shows the reviewed text. A metric appears only once its module is live (answer rate: AI receptionist; texts: inbox).
3. **Manual checks (spec §13).**
   - Chrome's print preview shows no address line.
   - The link opens and prints on iOS Safari and Android Chrome.
   - Opening your own link counts as a visit; use the editor's preview instead.
4. **Modules going live (Decision 2).** Proposals count only the CRM until another module is live. When a GoHighLevel-delivered service passes the internal test with one real client, its status changes in `src/lib/proposals/modules.ts` in its own pull request, marked "managed stack", with its evidence pointing at a section of `docs/offers/starter/delivery-stack.md`. Missed-call text-back stays out until counsel confirms.
5. **At go-live:** add the Vercel Firewall rate-limit rule on `/p/*` if your plan offers one (`docs/go-live.md` §6).

## Notes for the GHL parity pack (1a)

For its ledger, `.superpowers/sdd/2026-10-08-ghl-parity-pack/progress.md`, which this plan does not edit:
- **Carry from the Proposal Generator.** The proposal tables follow `client_billing`. `proposals`, `proposal_versions` and `agency_offer` join `admin_only()` in `access.test.sql` with fixture rows, and staff never see them; do not widen access when roles become assignment-based (Decision 6: revisit with parity roles). "Delete permanently" removes the proposals of the contact's deals: a contact erase unlinks its deals (`on delete set null`), so the erase must delete those deals' proposals, whose snapshots hold the prepared-for name.
- `private.agency_ids_with_role(text[])` is created here. Task 19 keeps it (`create or replace` if touched), the `rls.test.sql` definer count starts at 7, and PF3's private-function guard lists it as executable by `authenticated`.
- The anon allow-list in `rls.test.sql` holds exactly `public.proposal_view(text, boolean)` (ruling 52). This plan's ruling is 52 because the parity ledger already uses "Ruling 51".

## Decisions this plan makes where the spec is open

- **Formula display.** A formula is written out with values and symbols ("500 × 14% × 38% × 50% × 45% × $250"), with each input's label and kind listed beside it. It has no unit nouns ("400 calls"), because the spec's `roi` schema has no noun field.
- **Jobs count.** "6.0 and 20.5 jobs" is the estimate ÷ the pack's `unit` input. It is shown only for estimates whose formula uses that input.
- **Rounding.** Estimates round to whole dollars once. Totals are sums of the shown parts. Headlines round down to $100, hours headlines round down to whole hours, and job counts and hours use 1 decimal.
- **Prepay.** Annual prepay = monthly × 12 × (1 − discount), rounded per location, then × locations.
- **Blocking.** Sending is blocked in both modes until Starter and Option A are priced. This is Renan's answer to Decision 1, read literally.
- **Software "after".** It is shown for both options. A breakdown shows tools today, what you stop paying and what stays, with no fee.
- **Guarantee metrics.** Each has a module: answer rate is `ai_agents`, text speed is `inbox`. The text metric reads "web-form text replies", so it never covers missed-call text-back. With no live metric, the section says `NO_GUARANTEE_YET` and still prints "What we do not promise".
- **Plan lines.** A plan line on a planned module is hidden with an editor warning, not shown as planned (`proposal-template.md`: only lines you can deliver today).
- **Catalog.**
  - Thryv "REPLACE (partial)" rows count as Stays: the parts Trifecta will never replace stay on the bill.
  - Multi-plan rows are split per plan.
  - HubSpot's promo "from 7" is used as the lower figure.
  - Thryv's 15%-off price is derived (D).
- **Pack conversion.** All ten pack files are converted, so the wage input is `cost_per_hour` everywhere.
  - Time estimates give hours; the builder applies the wage.
  - Visit's `customer_lifetime_value` is dropped: it is not money recovered.
  - Membership's `faster_lead_response` keeps its `× 12` and is monthly as the pack wrote it; Renan may want it revisited.
  - Base-pack needs without a researched figure carry "Assumption" as evidence.
- **Sources.** A pack source's vendor, secondary or association word stays inside its name text, as the research files write it. Estimates gain an optional `why_url` for evidence links. Catalog sources carry the check date and the basis in words.
- **Database shape.**
  - `proposal_versions` gains `valid_until`, plus `created_at`, `updated_at` and the trigger the schema guard needs.
  - One proposal per deal is `unique (client_id, opportunity_id)`, which equals the spec's unique `opportunity_id` and covers the FK.
  - `followup_task_id` has no FK.
  - `created_by`, `sent_by` and `updated_by` must equal `auth.uid()` by policy (ruling 20 in the database).
- **Send and links.**
  - The send's target stage comes from `content.mode`. "Forward" means a higher `position` in the deal's own pipeline, on an open deal.
  - A send never clears a turned-off link. "New link" does, and it keeps the expiry.
- **Public page.**
  - The view beacon reads the token from `useParams()`, so no prop or markup carries it.
  - Light theme on the public page comes from `.light` on its wrapper (`:root, .light` in `globals.css`). The page uses no `dark:` utilities.
  - "Prepared by" is the agency's name: users have no stored names.
  - The Industry list excludes `ai-agency`.
- **Ruling 52**, not 51 (the parity ledger already uses 51).

## Self-review

- **Coverage:**
  - §3 inputs and editor → Tasks 4, 12. Benchmarks → Task 5 `resolveInputs`. Tools and the 90-day check → Tasks 2, 5, 6.
  - §4 sections 1–7, Sources and breakdown-only → Task 6 (data) and Task 11 (page).
  - §5 facts rule → Tasks 5, 6. ROI blocks → Task 3. Formulas → Task 1.
  - §6 registry → Task 2. Statuses applied → Tasks 5, 6. Snapshot statuses → Task 6.
  - §7 Plans and prices → Tasks 4, 7, 10.
  - §8 send → Tasks 8, 9, 12. Versions → Tasks 7, 8. Link → Tasks 8, 9, 12. Views → Tasks 8, 9, 11.
  - §9 page, proxy, headers, look, WCAG, print → Task 11.
  - §10 seam → Task 6 (`next_steps.actions`, plan keys and cents in `options`).
  - §11 data → Tasks 7, 8.
  - §12:
    - anon surface and ruling → Task 8
    - prices for owners and admins → Task 7
    - abuse → Tasks 8, 11 (`go-live.md`)
    - leaks → Tasks 9, 11
    - personal data → Task 7 cascade
    - existing rules → Global Constraints
  - §13 tests:
    - unit → Tasks 1–6, 9, 12
    - pgTAP → Tasks 7, 8
    - e2e → Tasks 10–12
    - axe → Task 11
    - manual → "For Renan"
  - §15 decisions: 1 → Tasks 4, 6, 10; 2 → Task 2; 3 → Task 6; 4 → Tasks 5, 6; 5 → Tasks 4, 8, 12; 6 → Task 7; 7 → Tasks 4, 6; 8 → Task 4; 9 → Task 4; 10 → Tasks 6, 8.
- **Names checked across tasks:**
  - Logic: `parseFormula`, `evaluateFormula`, `renderFormula`, `MODULE_KEYS`, `MODULES`, `TEXT_BACK`, `TEXT_BACK_CLEARED`, `isLive`, `moduleStatusText`, `CATALOG`, `prefillCents`, `catalogStale`, `roiSchema`, `RoiBlock`, `offerSchema`, `offerFormSchema`, `OfferFormValues`, `DEFAULT_OFFER`, `offerReady`, `toOfferForm`, `draftSchema`, `ProposalDraft`, `RoiPack`, `prefillDraft`, `parseFigure`, `Labelled`, `citations`, `resolveInputs`, `computeEstimate`, `timeGivenBack`, `softwareSection`, `optionPrices`, `afterTrifecta(stays, monthlyAll, option, today)`, `usd`, `floorTo100`, `buildProposal`, `factsCheck`, `readProposalView`, `SECTION_TITLES`, `DEAD_LINK_MESSAGE`, `NOT_PROMISED`.
  - Server: `tokenHash`, `newLinkToken`, `isLinkToken`, `linkPath`, `loadRoiPacks`, `loadOffer`, `createAnonSupabase`, `saveProposalDraft`, `sendProposal`, `newProposalLink`, `turnOffProposalLink`, `recordProposalView`, `saveAgencyOffer`, `proposalStatus`.
  - SQL: `private.agency_ids_with_role(text[])`, `agency_offer`, `proposals`, `proposal_versions`, `proposal_send(bigint, jsonb, date, bytea)`, `proposal_view(text, boolean)`, SQLSTATEs `PR001`–`PR003`.
  - E2E helpers: `singleAgencyId`, `deleteAgencyOffer`, `createPackClient`, `seedDeal`, `seedSentProposal`, `proposalState`, `setProposalLink`.
- **Existing tests this plan changes on purpose:**
  - `content.test.ts` (roi block replaces `roi_inputs`) and `schema.test.ts` / `merge.test.ts` (Task 3)
  - `rls.test.sql` and `schema.test.sql` guards (Tasks 7, 8)
  - `proxy-matcher.test.ts` (Task 11)
  - `design.spec.ts:424` (Task 10)
- **Proportion:** the plan gives signatures, rules, the pack and catalog data the spec fixes, and the tests. Function bodies are left to the implementers, except the SQL step lists, whose order is the behaviour.
