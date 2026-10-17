### Task 98 batch 4: Agency admin and settings depth (Rulings EN225, EN226; LANE 2)

**Why.** Renan finds the app confusing (memory "UX priority"). Batch 4 covers the agency admin pages and the deep settings.

**Branch.** In `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2` (563xx, app 3200):
1. Run `git fetch origin && git switch -c feat/lane2t origin/feat/automation-engine`. The base is 851fdc60; stop if it is anything else.
2. Run db reset, then seed:packs, then demo:seed.

**Source of truth.** LEDGER\design\audit-2026-10-15\audit.md:
- section 1, the agency-side and settings screens;
- section 2, the shared problems S1, S2, S5, S6 and S7 that apply here;
- section 3, "Batch 4": parts 98-4a … 98-4e and their "Done when".

Reuse batch 1–3 components: PageHeader, DataList, RowMenu (⋮), FilterBar, the confirm pattern and `humanize`. See LEDGER\task-98-1-report.md, task-98-2-report.md and task-98-3-report.md and their fix rounds. Also reuse the Settings page R4a-2 added (Saved replies) as the pattern for a settings page.

**Parts:**
- **98-4a Plans and prices** (`agency/offer`):
  - a summary card per plan with **Edit**;
  - one plan open at a time;
  - a sticky save bar;
  - the help paragraphs become one sentence, plus "How proposals use these prices" behind a disclosure.
  - Prices stay editable; an edit never changes an existing client's fees (memory "Prices approved").
- **98-4b Clients list:**
  - row ⋮ with Open and Delete client, instead of a Delete button on every row;
  - the time zone as "Chicago (Central)";
  - the pack by its name;
  - tabs styled like Workflows, with counts.
  - Delete keeps today's confirm and its 30-day trash words.
- **98-4c Audit log:**
  - rows grouped by day;
  - the action sentence only, with the code in a tooltip;
  - "About" links to the record when it still exists;
  - filters apply on change (FilterBar).
  - Every label comes from `src/lib/audit/labels.ts`; no dotted code is shown on screen.
- **98-4d State rules:** a table (state, law, who registers, offers covered, last verified), where each row opens its details. Do not change the rules' wording or data.
- **98-4e Settings depth:**
  - pipeline stages get a drag handle plus ⋮ (Rename, Move up/down, Delete), keeping keyboard Move up/down;
  - field keys are hidden behind "Details";
  - Connections are one row per provider: status plus Connect, with the form opening on demand (`direction.md` §3.5; C125);
  - the four funding-only settings URLs (`settings/{registrations,fees,authorizations,vault-log}`) say "Only for funding clients" instead of a 404;
  - **C01:** a Stripe row on a client later moved to funding or credit repair still shows **Disconnect**, even when the card is hidden by `hiddenForPacks` (`src/lib/connectors/stripe/spec.ts:~101`, `connections-panel.tsx:~118`). A connected account must always be disconnectable;
  - **C124:** the SecretBox "I have copied it" becomes a real button.

**Rules:**
- Design only: no change to money, engine, RLS or SQL behaviour, and no migration. If a part seems to need one, stop that part and report it.
- Money stays gated (FR49/FR52/FR53). Fee and price values render only for money holders.
- No AI or tool names. Every string passes `claimProblems`. Never copy GoHighLevel wording.
- Hands off: the conversations files (lane 1 is on R4a-3), the engine, and the payments send paths.

**Mocks first.** Build HTML mockups at 1440 and 390 for Plans and prices, Clients, the Audit log and Settings → Pipelines/Connections, into LEDGER\design\mocks\98-4\. Use impeccable in Operate mode, with the real demo data. Then build to them.

**Screenshots.** Take before (audit) and after shots at 1440 and 390 for every changed page, into LEDGER\design\built\98-4\, using the audit's shot names.

**Done when** the audit's batch 4 "Done when" holds:
- Plans and prices is under 2,000 px with all plans closed;
- no Delete or Remove button is visible in a list row without opening a menu;
- the Audit log shows no dotted code;
- State rules fits in one screen of rows at 1440;
- Settings → Pipelines for HVAC is under 2,500 px.

Plus:
- C01 Disconnect is proven by an e2e;
- axe finds no violations;
- no sideways scroll at 390 on any changed page.

**Gate:**
- unit;
- int (verbose to a file);
- typecheck;
- lint;
- build;
- the e2e specs for agency-os, clients-contacts, settings, connections, navigation and design;
- then the whole e2e suite once.

Every full suite takes the EN292 lock (`C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`). The gate must pass on its first run; under load, sample the CPU, run each failed file alone once, and report. Run demo:reset after e2e.

Never `git add -A`. Never stage `supabase/config.toml`, `tests/unit/scripts/demo-safety.test.ts` or `.superpowers/`.

**Report:** LEDGER\task-98-4-report.md, with a table of the parts, the commits and the counts. Push feat/lane2t when green.
