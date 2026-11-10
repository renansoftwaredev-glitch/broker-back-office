# Task F1-2i: a photo ID for each owner on the client's link (LANE 1; S; review: fresh reviewer; re-review: yes)

**Why (EN750, C476; F1-2h review M2).** C466 made the vault count one photo ID per owner, but a client's link asks for one photo ID: once
staff accept the client's one file, the item is done and a co-owner's ID is never asked. The full fix (one request kept open per owner)
is large; Renan's controller ruled the smaller variant. Start from the feat that holds Merge F1-2h.

**Read first:** the funding spec `LEDGER\funding-f1-spec.md` revision 1.7 §13.2, §14.1 (whose IDs), §14.3; `LEDGER\task-f1-2h-report.md`
(C466, all rounds) and `LEDGER\task-f1-2h-rereview.md` (M2); the owner count in `application-pdf.ts:67` and the held rule
(`private.funding_items_held`); `missing.ts`; the link request tables and the accept path; skills `supabase`,
`supabase-postgres-best-practices`, `test-driven-development`.

**The bar:**
- (a) When a photo ID request on a client's link is accepted and the application names more owners than accepted IDs, the link gains one
  further photo ID request per owner still missing, each worded with the owner's place ("Photo ID, owner 2 of 2"; the owner's name if the
  application holds it and §13.5 allows it on the portal), due as the first was; no duplicate if one is already open; none when the
  application names one owner or none.
- (b) `missingItems` and the email's received-or-accepted skip count photo IDs against owners, so the deal page, the portal and the email
  agree ("1 of 2 photo IDs").
- (c) A lender's own photo ID condition keeps working as F1-2h left it (shared requests, hand-off).
- (d) Security: definers `search_path = ''`, explicit revoke and grant; no vault content leaves the vault.

**Scope (lane 1 only):** one migration (a trigger on the accept path), `missing.ts`, the send path's skip if needed; pgTAP, unit,
integration. Lane 2's wording on the card and deal page (if any is needed beyond the request's title) goes with F1-8 or a follow-up.

**Extras at dispatch:** branch: lane 1, local `feat/automation-engine` at the head the controller names; backup `origin/feat/lane1-f1-2i`.
Gate (EN501): own files green; db reset then `seed:packs`; test:db for every funding, vault and lender pgTAP file; under the lock the
WHOLE unit suite once and the funding, vault and lender integration files (EN688; EN726 for own reds; a setup error is not a test
failure); typecheck and lint clean; gen:types only your migration. Lock, never-rules, commits, report (`task-f1-2i-report.md`,
`task-f1-2i-package.diff`): exactly as in `LEDGER\task-f1-2d-brief.md`'s "Extras at dispatch".

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.
