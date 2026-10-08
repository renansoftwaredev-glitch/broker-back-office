# Business Breakdown & Proposal Generator (sub-project 2): design

Date: 2026-10-08. Status: draft for Renan's review. Base: main at 58b349c.

## 1. Why

Renan (2026-10-08): "take the business and break it down on what it would need, why it needs it, how much money they would save and how it would help their business… such a good experience they can't say no." The mission is "give business owners back their time and money". The business model is one Trifecta fee in place of the client's separate tools (`docs/product/ROADMAP.md`, lines 7 and 9).

Today this is manual: the kit in `docs/offers/starter/` has a fill-in proposal and an ROI worksheet. The kit's fact-check found 17 claims that did not match their sources (`FACT-CHECK.md`). This sub-project builds the breakdown and the proposal from a deal in Trifecta's own CRM. The numbers come only from data in the repo: the packs' ROI inputs, the price catalog (`docs/research/pricing/software-prices-2026.md`) and the agency's own prices. The result is delivered as a private link and a PDF.

## 2. Scope

In:
1. A proposal editor on deals in the Trifecta account (ai-agency pack).
2. The seven sections of ROADMAP §2, in order.
3. The facts rule, built into the data.
4. A module registry: only live modules count.
5. A Plans and prices page.
6. A private link with view tracking, and a PDF made by printing.
7. A validated ROI block in the pack format.
8. A machine-readable copy of the catalog.

Out:
- To #4: e-sign, payment, acceptance, sending email from the app, automatic follow-up and AI-written prose. §10 describes the seam. Until #4 ships, Renan pastes the link into his own email, and the Proposal sent checklist covers follow-up (`packs/overlays/ai-agency.json`).
- To #3: the "measured numbers" column (`roi-calculator.md` §6).
- Not planned: proposals for client accounts, currencies other than USD, and price overrides.

## 3. Inputs and the editor

The deal page (`src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx`) gets a Proposal section on `ai-agency` deals. Only owners and admins see it, using the same check as HQ's money tiles (`canManageBilling`, `src/lib/data/load.ts`).
- It shows the proposal's status, for example "Sent v2 Oct 9, valid until Nov 8; opened 3 times".
- It has three actions: Edit, New link and Turn off link.

The editor (`…/opportunities/[id]/proposal`) shows the form next to a live preview.

| Group | Inputs | Prefilled from |
|---|---|---|
| Prepared for | business name, person's name | the deal's company and contact |
| Industry | a published pack with an ROI block | deal field `industry` |
| Locations | 1–100 | deal field `locations` |
| Business figures | the pack's ROI inputs: call and lead volume, average ticket, no-show rate (appointment packs) and more | benchmarks; `monthly_inbound_calls`, `average_job_value` |
| Your team | staff hours a month on phones and follow-up, hourly wage, gross margin (optional) | — |
| Current tools | tool, plan, quantity, monthly cost | the catalog |
| Options | Option A plan (Growth or Complete), "Include your options" | Growth, on |
| Note | one paragraph, up to 600 characters | — |

**Benchmarks.** Each input shows its benchmark, for example "14% to 48%, CallRail / Invoca".
- A typed figure is the business's own and replaces the benchmark in both cases.
- A blank keeps the labelled benchmark.
- Some inputs are "set per client" and have no benchmark. If one is left blank, the estimates that need it are dropped, and the editor names the missing figure.

**Tools.** A native select, grouped by category, prefills price × quantity. The catalog's basis codes (`software-prices-2026.md`, "How to read this file") decide what is prefilled:
- V, VS and D prices: prefilled with the lower, annual figure.
- T prices ("Never treat as a quote") and NP: the business's own figure is required.

An edited cost becomes the business's figure. A tool typed in by hand stays on the bill unless Renan names its module. The editor warns when the catalog's check date is more than 90 days old [assumption].

Save uses `method="post"` (ruling 32). The preview uses the same builder and component as the public page. Prefill never writes back to the deal.

## 4. The proposal

**Top band.** The logo, prepared for and by, the date, "Prices valid until" and the number of locations. Under them sit the label legend (§5) and three headline figures, each linking to its section: money at stake a month, hours given back, and software you stop paying for.

1. **What you need and why.** One row per need in the pack: the pain, the module, one line of evidence with its source, and its status (live, or "coming with <roadmap item>"). The needs are the pack's ROI estimates (§5), so every need has a number in section 2. Wording follows `docs/research/pain-points/README.md` §2.
2. **Money you could recover (estimate).**
   - Each estimate shows its conservative and base values and its formula written out ("400 calls × 14% × 38% × 50% × 45% × $250"), with every input labelled.
   - The monthly total is a range. One-time estimates are listed separately.
   - Figures are revenue. An "estimated gross profit" row appears only when the business gives its margin (`reports/Industry packs for universal CRM.md`, Step 4).
   - A break-even line ends the section: "At your $350 ticket, 1.4 jobs a month cover Option B" (`roi-calculator.md` §5).
3. **Software you can stop paying for.** Each tool shows its plan, its labelled cost today, the module, a status, and the saving per month and per year. The statuses:
   - **Replaced**: the only status that counts toward savings.
   - **Planned**: shown, never counted.
   - **Stays, we connect to it**: catalog rows marked CONNECT or partial overlap.
   - **Stays**: all other tools.

   Totals: tools today, what you stop paying, what stays, and "after" (what stays plus Trifecta's fee). The difference is stated plainly: "saves $X a month" or "costs $X a month more than your tools today".
4. **Time given back.** The pack's hours estimate, capped at the staff hours the business gave, × wage (the business's own, or the pack's labelled assumption). It covers phones, chasing leads, reminders, data entry and follow-up.
5. **Your options.** Option A (Growth or Complete) next to Option B (Starter). Each shows the monthly fee and setup per location and for all locations, the annual prepay price, and the plan's line items ("what it does / why it is in here"), usage and term.
6. **Guarantee.** Operating metrics only, from settings: the answer rate on calls that reach our line, and the share of texts sent within N seconds. If either is missed, that month's fee is refunded. The fixed "What we do not promise" text follows (`proposal-template.md` §9; FTC Air AI in `docs/offers/starter/README.md`).
7. **Next steps.** The pilot terms and the onboarding timeline from settings, then three actions:
   - "Book a call" (the booking link);
   - "Reply to accept" (an email link with subject "Proposal P-<number>: I'd like to go ahead" and no names);
   - "Download PDF".

A numbered Sources list ends the page, giving each source's name, link, date and kind.

**Breakdown only.** With options off, the proposal sends sections 1–4 and 7, and the next step reads "Book a call to go through your options". This matches the pack's Breakdown delivered stage and its Discovery held checklist.

## 5. Facts rule

Every number is a labelled value: `{ value, kind, source? }`. The kind appears as words, not colours (`docs/design/DESIGN-DIRECTION.md`, principle 4):
- **business**: "Your figure".
- **sourced**: "Source 3", with vendor, secondary or association as the research files label it.
- **assumption**: "Assumption".
- **computed**: shown with its formula.

`factsCheck(content)` blocks a send in three cases: a number has no kind, a sourced number has no source, or an estimate lacks its conservative or base value.

Money and time are always "estimated" ranges, never "will". The note is the only free text and carries the reminder "No promises of revenue, jobs or return." Headline ranges are rounded down to the nearest $100.

**Pack ROI blocks.** Today these are free text in `extensions.roi_inputs` (`packs/overlays/hvac.json`). Names differ between packs: `cost_per_hour`, `intake_staff_cost_per_hour` (`law-firm.json`), `hourly_value` (`packs/base/b2b.json`). Nothing says whether a formula is monthly, or which module earns it. They become a validated `roi` key in `src/lib/packs/schema.ts`:
```
roi: {
  unit:      { input, label },     // break-even line, e.g. value_of_a_recovered_job, "job"
  inputs:    [{ key, label, unit: count|share|money|hours, conservative, base,
                basis: sourced|assumption|business, source, url?, deal_field? }],
  estimates: [{ key, section: money|time, period: month|one_time, module, need, why, why_source, formula }]
}
```
The schema rejects:
- a formula naming an undeclared input;
- an unknown module;
- a sourced input without a source.

The wage input is `cost_per_hour` in every pack. Values are copied from today's packs, which hold the corrected figures (`FACT-CHECK.md` rows 7 and 15). Packs stay at version 1 while unpublished (ruling 17; Agency OS §9). If a production seed comes first, this becomes version 2.

Formulas run in `src/lib/proposals/formula.ts`. It accepts only numbers, input names, + − × ÷ and parentheses, and never calls `eval`. A missing input or a division by zero drops that estimate, and the editor says why.

## 6. Honesty about modules

`src/lib/proposals/modules.ts` lists the nine module keys the packs use in `extensions.modules`: crm, inbox, ai_agents, campaigns, attribution, website_forms, calendar, billing and integrations. Each entry holds:
- a name and its roadmap item;
- a status: `live` or `planned`;
- `delivered_on` when live: `trifecta` or `managed_stack`;
- evidence.

At the start only `crm` is live. This matches the catalog: "nothing in these stacks is replaceable except a CRM" (`software-prices-2026.md` §2). Decision 2 covers GoHighLevel-delivered services.

Three things keep the statuses true:
1. A status changes only in the pull request that ships the module. Changing it is part of that plan's definition of done.
2. A unit test requires each live module's evidence to exist: a route or file, or a section of `docs/offers/starter/delivery-stack.md`.
3. Each snapshot stores the statuses at send time.

How the statuses apply:
- A tool is Replaced only when every module it needs is live. For example, Podium needs inbox, campaigns and calendar (catalog §1).
- Anything that depends on a planned module is shown as planned or hidden, and never counted. That covers money, time, guarantee metrics and plan lines (`proposal-template.md`: "Only put a line in Option A if you can deliver it today").
- Missed-call text-back appears nowhere until counsel confirms it (`FACT-CHECK.md`, "Still open").

## 7. Plans and prices

The page is `/agency/offer`, in the sidebar's Agency section. Owners edit it. Admins can read it, because they build proposals. Staff get nothing, and the database enforces that. No price is hard-coded.

`agency_offer` holds one row per agency:
- **Plans.** Starter, Growth and Complete. Each has a name, a monthly fee and a setup fee per location, usage and term text, and line items `{ module, title, what, why }`. An empty plan is not offered.
- **Annual prepay discount.**
- **Guarantee.** An answer rate in %, and a text speed in seconds and %. Because these are numbers only, the guarantee cannot hold a revenue promise.
- **Terms.** Pilot days, onboarding days, validity days (30 by default), the booking link and the reply email.

Send stays disabled ("Set your plan prices first") until Starter and the Option A plan have prices (Decision 1).

## 8. Sending, versions and the link

**Send.** The server action rebuilds the content from the saved draft, pack, offer, registry and catalog with `buildProposal` (pure, `src/lib/proposals/build.ts`). It runs `factsCheck`, then calls `public.proposal_send` (security invoker, so RLS applies). In one transaction, that function:
- inserts version n+1 as a frozen copy: numbers, prices, sources, module statuses, pack version, catalog date;
- sets the link expiry and the "prices valid until" date to the end of the valid-until day, in the Trifecta client's time zone;
- creates the link on the first send;
- writes "Proposal v2 sent" to the timeline (type `system`, body `{ text }`, which `src/components/contact-sections.tsx` already renders);
- moves an open deal forward to Proposal sent or Breakdown delivered via `move_opportunity` (ruling 20), never backward.

The browser never sends numbers. The snapshot holds only what the prospect may see, so a hidden wage never enters it.

**Versions.** Edits change the draft, and the next send makes the next version. The link shows the latest version. Older versions stay listed, read-only. Versions have no update or delete grant.

**Link.** `/p/<token>`:
- The token is 32 random bytes from Node `crypto`, written as 43 base64url characters. Only its SHA-256 is stored, in a unique column.
- The link is shown once, with Copy and a note: "We keep only a fingerprint of this link. If you lose it, make a new one; the old one stops working."
- New link replaces the hash. Turn off link sets `link_revoked_at`.
- The URL holds no names, emails or ids.

**Views.** Rendering the page writes nothing. After load, a client component calls a server action that records the view, so link previews and mail scanners that run no scripts do not count as opens. An open more than 30 minutes [assumption] after the previous one is a visit. A visit:
- updates first viewed, last viewed and the visit count;
- writes "Proposal v2 opened (visit 3)" to the timeline;
- creates a task "Proposal opened: follow up", due today, for the deal owner (or the sender if the deal has no owner), unless the previous one (`followup_task_id`) is still open.

## 9. The public page and PDF

The page is `src/app/(public)/p/[token]/page.tsx`: server-rendered, with no app shell.
- **Data access.** It calls `proposal_view(token, false)` with the publishable key and no cookies, so it always runs as `anon`. No service role is used.
- **Dead links.** An invalid, expired or turned-off link returns 404 with one message: "This proposal link is no longer active. Ask the person who sent it for a new one."
- **Proxy.** The `src/proxy.ts` matcher excludes `p/`. Otherwise it would send visitors to `/login`.
- **Headers.** `/p/*` returns `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer` (so the token never reaches the booking site) and `Cache-Control: private, no-store`. These are set in `next.config.ts` `headers()`, with `robots: { index: false }` in the metadata. Check Next 16's docs first (`AGENTS.md`).
- **Third parties.** None: no outside scripts, and `next/font` self-hosts the fonts.

**Look.** Always the light theme (DESIGN-DIRECTION §3; every text pair passes AA), with `public/brand/logo-horizontal-dark.png`. Headings use Petrona, everything else Geist. Brass appears only on the focus ring. The page is one column of up to 72 characters per line. Below 640 px, tables become stacked cards, so nothing scrolls sideways.

**WCAG 2.2 AA:**
- `lang="en"`, one h1, and an h2 per section;
- table captions and header cells;
- "Source 3" links to the Sources list and back;
- labels in words;
- visible focus;
- targets at least 24 × 24 px;
- usable at 320 px wide and 200% text.

**PDF: print stylesheet.** "Download PDF" calls `window.print()`. The print styles lay out the same page on Letter paper: buttons hidden, tables kept whole where they fit, source URLs printed. `@page { margin: 0 }`, with padding inside the page, leaves the browser no room for its own header and footer, which would otherwise print the URL and its token.
- **Why:** no dependency, no server work, nothing to run on Vercel, and one layout. Server rendering would need headless Chromium in a Vercel function (a large binary with cold starts), or a second layout in a PDF library.
- **Cost if wrong:** if #4 needs PDF files to attach to emails, add one route that prints this page with headless Chromium; the stylesheet carries over. On phones the print dialog differs by browser, so there the link is the main way to deliver.

## 10. Acceptance seam (#4, not built)

- The Next steps section renders from an action list in the snapshot (`{ kind: "book_call" | "reply" }`). E-sign (BoldSign first) and Stripe Payment Links (`connectors.md`) become new action kinds, not a new page.
- The snapshot already holds plan keys, per-location prices in cents, locations, setup, discount and version id. #4 works from a version id at those prices.
- An "Accept" button would need a second anonymous function, with its own security review.
- Acceptance moves the deal to Contract out, and to Won once paid (`docs/research/agency-ops/workflows.md` 2.6).

## 11. Data

Migrations are created with `supabase migration new` and never edited after commit. Every grant is explicit (rulings 6, 7, 11 and 12).

**`private.agency_ids_with_role(p_roles text[]) returns setof bigint`** returns the caller's agencies where they hold one of `p_roles`, at aal2. It follows `private.admin_client_ids()` (`supabase/migrations/20261008173921_client_billing.sql`) and is used as `= any (array(select …))` (ruling 8).

**`agency_offer`**, one row per agency:
- `agency_id` (primary key, cascades);
- `plans`, `guarantee` and `terms`: jsonb objects, shape checked by zod. Prices are in cents, not negative, capped at $100M as in `src/lib/actions/billing.ts`;
- `annual_discount_bp` (0–5000), `updated_at`, `updated_by`.

Owners and admins select; owners insert and update; no one deletes.

**`proposals`**, one per deal:
- `client_id`;
- `opportunity_id`, unique; `(client_id, opportunity_id)` references the deal, with cascade;
- `draft`;
- `link_token_hash` (unique), `link_expires_at`, `link_revoked_at`;
- `first_viewed_at`, `last_viewed_at`, `visit_count`, `followup_task_id`;
- `created_by` and timestamps.

Select, insert and update require `client_id = any (array(select private.admin_client_ids()))`. There is no delete.

**`proposal_versions`**:
- `proposal_id` (cascades), `client_id`;
- `version`, unique per proposal;
- `content`, `sent_by`, `sent_at`.

RLS is the same as for `proposals`. Users get select and insert only.

**`public.proposal_send(p_proposal_id bigint, p_content jsonb, p_valid_until date, p_new_token_hash bytea) returns int`**. Security invoker, `search_path = ''`, authenticated only. It locks the row and runs the send in §8.

**`public.proposal_view(p_token text, p_record boolean) returns jsonb`**. Security definer, `search_path = ''`.
- It rejects any token that is not 43 base64url characters.
- It matches `sha256(convert_to(p_token, 'UTF8'))`, built into Postgres, against links that are neither revoked nor expired.
- It returns `{ content, valid_until }` of the latest version, or null. With `p_record`, it also applies the visit rules in §8.
- It takes the raw token, so a leaked stored hash is useless.
- Only anon may execute it.

**Code.** `src/lib/proposals/` holds `formula.ts`, `build.ts` (`buildProposal`, `factsCheck`), `modules.ts`, `catalog.ts` and `software-prices.json`. The JSON is the machine copy of catalog §1, with basis, URL and checked date on every row; edit it together with the markdown. Actions follow `src/lib/actions/common.ts`.

## 12. Security and rules

- **Anon surface.** One route, one server action and one function. The guard test "no function in public is executable by anon" (`supabase/tests/rls.test.sql`) gets an allow-list containing only `proposal_view(text, boolean)`, plus a test that the list has exactly one entry. A new ruling amends ruling 12.
- **Prices.** Only owners and admins can see prices, enforced in the database, as for `client_billing` (Agency OS §4). Staff see the timeline entries and tasks, which contain no prices.
- **Abuse.** Tokens carry 256 bits. Repeat loads within 30 minutes write nothing. At go-live, add a Vercel Firewall rate-limit rule on `/p/*` if the plan offers one; verify this and add it to `docs/go-live.md`.
- **Leaks.** The URL holds only the token, and the email subject only a number (rulings 30 and 48). Code logs error codes only, never the token (`dbFailure`). The host's request log does record the token. Only Renan's team can read it, and turning a link off takes one click.
- **Personal data.** Snapshots hold the prepared-for name and the business name. They are deleted with the deal or the client.
- **Existing rules.** Every form uses `method="post"` (ruling 32), and the actor comes from the session (ruling 20). Only the RLS client is used. The `schema.test.sql` grant matrix lists the three new tables.

## 13. Testing

**Unit (Vitest):**
- The formula evaluator, and every pack against the `roi` schema.
- `buildProposal` reproduces the kit's checked examples:
  - HVAC at 500 calls: 6.0 and 20.5 jobs, $1,496 and $7,182 (`FACT-CHECK.md` row 101);
  - plumbing: $898 and $2,274 (row 102).
- The business's figure wins, and T and NP rows need one.
- Planned modules count nothing.
- Totals, including the "costs more" case.
- Option pricing, and the cap on hours.
- `factsCheck` fails on one unlabelled number.
- The registry's evidence, and every catalog row.

**pgTAP:**
- Role access on the three tables.
- Versions are immutable.
- `proposal_send`: version numbering, expiry, and forward-only stage moves.
- `proposal_view` as anon:
  - a valid token returns the latest version;
  - wrong, expired and turned-off tokens return null;
  - a visit writes one activity and one task, a repeat within 30 minutes writes nothing, and no duplicate task is created;
  - anon cannot read the tables;
  - authenticated cannot execute the function.
- Node's SHA-256 matches Postgres `sha256` on a fixed token.

**E2E (Playwright):**
- Access for owner, admin and staff.
- Create, preview, send and copy.
- The link in a fresh context without login:
  - shows the seven sections in order, with labels, sources and headers;
  - writes the timeline entry and the task.
- A turned-off link shows the message.
- Version 2 replaces version 1 on the link.
- 375 px has no sideways scroll.
- Print hides the buttons.
- An `@axe-core/playwright` scan. This is one new dev dependency: AA is required, and no checker is installed.

**Manual:** Chrome's print preview shows no URL; iOS Safari and Android Chrome open and print the page.

## 14. Where the sources disagree, and the resolution

1. **Anonymous function access.** Ruling 12's guard (`rls.test.sql`) forbids any function that anon can run, but decision 1 needs one. Resolution: an allow-list with exactly one entry, plus a new ruling.
2. **What can be replaced today.** The catalog says only a CRM is replaceable today (§2). The Starter kit sells an AI receptionist that runs on GoHighLevel now (`docs/offers/starter/README.md`). Resolution: every module except crm starts as planned; Decision 2 settles the rest.
3. **Number of cases.** The report shows "low/base/high" (step 5); ROADMAP §2 and the facts rule ask for conservative and base. Resolution: conservative and base only.
4. **Pack ROI data.** The packs hold free text with names that differ between packs. Resolution: a validated `roi` block (§5).
5. **Template prices.** `proposal-template.md` hard-codes $497 and $1,497. Resolution: prices come from settings only.
6. **Section 2 heading.** ROADMAP calls it "Money recovered or earned"; `pain-points/README.md` says "at stake, not what Trifecta will earn". Resolution: "Money you could recover (estimate)".
7. **Text-back.** The kit sells text-back, but `FACT-CHECK.md` holds it for counsel. Resolution: left out everywhere.
8. **Breakdown vs proposal.** `workflows.md` 2.3–2.4 makes them two steps; ROADMAP makes one document. Resolution: one document, plus a breakdown-only send.
9. **Token lookup.** Decision 1 says "RPC by token hash". Resolution: the RPC takes the raw token and hashes it in the database, so a leaked hash cannot be replayed.
10. **Parity pack (1a).** Its §8.2 (items 1 and 5) keeps contact data inside the CRM tables and expects staff to reach every `client_id` table. Resolution: 1a treats proposal tables like `client_billing`, and its "Delete permanently" removes a contact's proposals.
11. **Superseded figures.** Some prose files still hold old figures (the `plumbing.md` §3 proxy, `pain-points/README.md` §6). Resolution: only pack data reaches proposals.
12. **AI drafting.** `AGENCY-WORKFLOWS.md` row 2.4 suggests "AI (draft from CRM fields)". Resolution: AI never writes numbers; AI prose waits for #4.

## 15. Decisions for Renan

1. **Plan prices** (your open item). Sending is blocked until they are set. For reference only, the kit's research figures per location: Starter $497/mo + $497 setup, Growth $1,497 + $2,500, Complete $2,997 + $5,000 (`docs/offers/starter/README.md`, inference). (Recommended: enter your own.)
2. **Do services delivered today on GoHighLevel count as live?** If not, proposals can sell only the CRM. (Recommended: yes, one module at a time, once that module passes the internal test for one client, marked "managed stack". Text-back stays out until counsel confirms.)
3. **Money and time from planned modules.** (Recommended: show them under "When these ship (not counted)", never in totals.)
4. **Show the prospect's hourly wage?** (Recommended: no by default. Show the hours and their cost "at the wage you gave us", with a per-proposal checkbox to show the wage itself.)
5. **Default expiry and price validity.** (Recommended: 30 days, as in `proposal-template.md`, editable on each send.)
6. **May staff create, edit or send proposals?** (Recommended: no, because prices are confidential. Revisit with the parity pack's roles.)
7. **Guarantee thresholds and wording.** (Recommended: the kit's 98% of calls answered and 95% of texts within 60 seconds. Have counsel review the guarantee and the "what we do not promise" text before the first send, as `FACT-CHECK.md` "Needs a lawyer" item 7 requires.)
8. **Annual prepay discount.** (Recommended: about 17%, two months free, like HighLevel's $970 a year against $97 a month, catalog §1.)
9. **Option A default plan.** (Recommended: Growth. Use Complete for shops with more than about $3M in revenue or 300+ maintenance members, as the template says.)
10. **Breakdown-only send** (moves the deal to Breakdown delivered). (Recommended: yes. It matches your pipeline stage and the Discovery held checklist.)

## Renan's answers (2026-10-08)

Approved as written, with every recommended default in "Decisions for Renan":
- Decision 2: services Trifecta delivers today on GoHighLevel count as live module by module, once each passes the internal test with one real client, marked "managed stack". Missed-call text-back stays out until counsel confirms.
- Decisions 3–10: as recommended (planned modules shown under "When these ship (not counted)"; hourly wage hidden by default with a per-proposal checkbox; 30-day link expiry and price validity; staff get no proposal access; guarantee 98% of calls answered and 95% of texts within 60 seconds, counsel reviews wording before the first send; about 17% annual prepay discount; Option A defaults to Growth; breakdown-only send allowed).
- Decision 1 (plan prices) stays Renan's open item: he enters them on `/agency/offer`; sending is blocked until he does.
