# Task F1-7b: one place for consents on a funding contact (LANE 2; S; review: fresh reviewer; re-review: no)

**Why (C422, C426; Renan's UX priority: the app must not confuse).** Since F1-7, a funding client's contact page shows consents
and permissions three times: the older "Contact rules" section, F1-7's "Consent and permissions" card, and the older
"Authorizations given" list. Lane 2 is free until F1-2e merges, so it tidies this now.

**Read first:** `LEDGER\task-f1-7-brief.md`, `LEDGER\task-f1-7-review.md` (M6) and the F1-7 report; rulings EN672, C422, C426 in
`LEDGER\progress.md`; the contact page `src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx` and its sections
(`contact-sections.tsx` and what it renders for consents, Contact rules and Authorizations given), the card
(`src/components/funding/consent-card.tsx`, `consent-opt-outs.tsx`, `consent-words.ts`) and the Modal it uses; spec §7 and §17.7;
`LEDGER\design\direction.md`; skills `impeccable`, `accessibility`, `react-best-practices`.

**The bar:**
- (a) On a **funding** client's contact page, consents and permissions show once: in F1-7's card. The older sections' rows that the
  card already shows are not shown again there.
- (b) **Every action the older sections hold stays reachable** (for example recording a consent, Do not disturb, revoking or
  adding an authorization, any link they offer): either it moves into the card, or the older section keeps only those actions under
  a clear heading. List each action before and after in the report. Never drop an action; if one cannot move without a lane 1
  change, keep it where it is and say so.
- (c) Contacts of other packs see exactly what they see today.
- (d) C426: Escape (and Keep) cannot close the opt-out confirm while its action is running; a refusal always shows in the dialog or
  on the card.
- (e) WCAG 2.2 AA (axe clean at 1440 and 390), no sideways scroll at 390, 200% text, targets 24 px and 44 px for phone action
  buttons; plain words per §20; no state rules or warnings.

**Scope (lane 2 only):** the contact page and its section components; the F1-7 card files; `tests/e2e/funding-consent.spec.ts`
and any contact spec that asserts the old sections; unit tests of what you change. Screenshots before and after (a funding contact
at 1440 and 390; a non-funding contact at 1440) under `LEDGER\design\built\f1-7b\`.

**Out of scope:** every lane 1 file (consent loader, actions, migrations); any new consent rule; the deal page.

**Extras at dispatch:** branch `feat/lane2-f1-7b` from `refs/remotes/origin/feat/automation-engine` (a27fa5dd or newer) in
`C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, then `npm ci`, a db reset of the lane 2 stack and `seed:packs`; backup
`origin/feat/lane2-f1-7b`. Gate (EN501): your own files green; the WHOLE unit suite once and funding-consent, clients-contacts,
contact-dnd, partners and authorizations specs under the lock on a quiet machine; clear `.next` before typecheck and the e2e;
typecheck and lint clean; restore any tracked file an e2e changed (C420). Lock, quiet machine, never-rules, commits, report
(`task-f1-7b-report.md`, `task-f1-7b-package.diff`): exactly as in `LEDGER\task-f1-7-brief.md`'s "Extras at dispatch".

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.
