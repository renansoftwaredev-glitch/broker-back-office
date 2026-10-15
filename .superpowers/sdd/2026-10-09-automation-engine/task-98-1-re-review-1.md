# Task 98 batch 1, re-review 1 (fix round 1, commit e5071bdf on 25704254)

Scope: items 1–12 of the fix list in `task-98-1-review.md`, regressions from the fix, and the implementer's C33 concern. This was a read-only review. I did not run any tests; the gate numbers are the implementer's (unit 5228/5228, int 633/633, e2e subsets green). I looked at the retaken shots in `design/built/98-1/` (HQ, pack setup, Incidents, Team).

## Verdict: Approved

All 12 items are done, and I found no regressions. Three Minor items below can go into batch 2's first commit or be carried; none blocks the merge.

## Items 1–12

| # | Item | Result | Evidence |
|---|---|---|---|
| 1 | I-1 whole dollars on HQ | **Done** | `src/lib/money.ts:24` formats whole dollars at every size. It is used in the tiles, the table (`hq-panels.tsx:194`) and the Needs you lines (`attention.ts:55`). The shot shows $2,988, $497, and "$3,770" lined up above "$11,400". `formatMoney` still shows cents for invoices. |
| 2 | I-2 C33 "x of y set up" | **Done** | Header meta reads "6 active clients · 0 of 6 set up" (`hq/page.tsx:52-63`). `setUpClients` (`lib/hq/setup.ts:18-38`) runs the same `clientChecklist` that Home runs. `sendingReady` (`automation/needs.ts:174-183`) is now shared with `clientFacts`, with its logic unchanged, so HQ and Home cannot disagree. The reads go through the RLS server client. `locations`, `messaging_settings` and `connections` are all scoped by `accessible_client_ids`/client RLS, so staff count only their assigned clients, with the same facts Home shows them. No secret columns are selected. If any read fails, the count is omitted (`hq/load.ts:35-38`) and the page still loads. "0 of 6" is true for the demo, which has no working sender plus texting. |
| 3 | I-3 Needs you cap | **Done** | `attention-list.tsx` `limit` (HQ 6). The rest sit in a native `<details>` with "Show 1 more" / "Show fewer" (min-h-11), inside the same card. The heading still counts all 7. The first screen at 1440 now ends on the checklist, 6 lines and the cap row, no longer depending on the day's data. This replaces "Done when 3"'s renewal-on-first-screen as ruled in the review. |
| 4 | I-4 Incidents | **Done** | `RecordIncident` (`funding/rules-forms.tsx:240-267`) gives one header button with `aria-expanded`/`aria-controls`. Opening it focuses "Discovered on". The form box uses `hidden` on a wrapper with no display class, and there is no fragment or `<details>` reliance. The shot shows a single control. After a save, behaviour is unchanged (status line plus reset). |
| 5 | M-1 city | **Done** | `cityFromAddress` (`setup.ts:40-45`) only reads the "street, City, ST 12345" shape and never the time zone. The demo shows the pack name alone. |
| 6 | M-2 chip order | **Done** | `FlagList` sorts by `ATTENTION_ORDER` (`hq-panels.tsx:130-131`): "Payment problem · Workflow failing · Overdue work". |
| 7 | M-3 units | **Done** | `DataList` `unit` accepts a function (`data-list.tsx:12,45`); HQ shows "lead"/"leads". |
| 8 | M-4 empty search | **Done** | `pack-list.tsx:61-64`: the `role="status"` element carries "No pack matches “x”." |
| 9 | M-5 saved lists | **Done** | `describe.ts` `segmentSentence`: "Contacts added in the last 7 days", "Contacts whose last service is more than 365 days ago". Names that start with a capitalised word keep their case. Only the filter's data is used. |
| 10 | M-6 helps band | **Done, see N-1** | One row of four at `lg` and up. A tile with no sub-line centres its title. |
| 11 | M-7 active only | **Done** | `packs/page.tsx:29` and `packs/[key]/[version]/page.tsx:46` filter on `status === "active"`. |
| 12 | M-8 Team email | **Done** | `team-table.tsx:184` `md:whitespace-nowrap`. |

## Ruling on the C33 concern: one contact probe per client

**Acceptable for now, but a SQL count is required before any agency approaches about 50 clients. It must not grow into a paged contacts read.**

- **Why it is acceptable today:**
  - Each probe is `select id … eq(client_id) limit 1` through RLS. It is an index lookup and returns at most one row, so there is no 1,000-row cap risk and no data beyond a boolean is used.
  - The probes run in parallel.
  - Trifecta's agency is at single-digit to low tens of clients.
  - The alternatives without SQL are worse:
    - A batched contacts list hits the 1,000-row cap and miscounts silently.
    - PostgREST aggregates are off.
  - The `ponytail:` note at `hq/load.ts:15` names the ceiling.
- **Why it is not acceptable long term:**
  - HQ is the landing page. Every sign-in pays N+4 extra requests, after the summary round trip (`loadSetup` waits for the ids).
  - At 100 clients that is about 100 requests per page view, and each one evaluates `accessible_client_ids()`.
- **Required:** add a carry row to the Task 92 plan: "fold `has_contact` (an `exists` per client) into `agency_hq_summary` at the next SQL touch of that function; drop the per-client probes". Target: before go-live for agencies above ~50 clients, or Task 92's next HQ/SQL batch, whichever comes first. No change in this batch.
- **The same carry covers a smaller edge:** the batched `workflows … enabled = true` read is also under the 1,000-row cap. This is fine today, because pack workflows are added switched off. Past about 1,000 switched-on workflows across an agency, some clients would read "not set up" falsely. The carry row should mention it.

## New findings (Minor, none blocking)

- **N-1 Helps band is cramped at 1440 with the "On this page" rail.** File: `pack-sections.tsx` `COLUMNS` (`lg:grid-cols-4`). In the 1440 shot the four tiles are about 190 px wide. "Office hours on phones, reminders and follow-up" wraps to four lines, and "Maintenance-plan renewals lapse" breaks at its hyphen. The previous 2×2 was uneven; this is narrow. Fix: start the 4-up at `2xl` (or whenever the side rail is hidden) and keep 2 columns between `sm` and `2xl`.
- **N-2 "0 of 6 set up" links to a page that does not show set-up state.** File: `hq/page.tsx:57-60`. `/clients` has no set-up column or filter, so following the link does not tell Renan which clients are unfinished. Fix: drop the link (plain text) until a target exists, or link to the first unfinished client's Home, where its checklist is.
- **N-3 The Incidents empty state still says "record it here"**, while the action is now the header button. This is copy only and harmless; change it to "Record one with the button above" or leave it.

## Fix-round list

None required for approval. Before batch 2, or in its first commit:
1. N-1: 4-up helps band only at `2xl` or wider.
2. N-2: plain text, or a useful target for "x of y set up".
3. The C33 carry row in `task-92-plan.md`: `has_contact` (and the switched-on workflows count) folded into `agency_hq_summary`.
