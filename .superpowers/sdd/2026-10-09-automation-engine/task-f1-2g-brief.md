# Task F1-2g: what is missing counts the vault (LANE 1; S; review: fresh reviewer; re-review: yes)

**Why (EN729; F1-6b's review I1; release condition C463).** `missingItems` (§14.3) counts only what is on the deal's links. Bank
statements staff uploaded to the vault and identity numbers typed into the vault still show as missing, so the deal page's Missing band
says "Bank statements… Not asked yet · Ask Dana" beside five read statements, and the identity card never clears on staff-entered files.
Staff would then email clients for documents already in hand. The deal page (F1-6b) and the portal must agree, so the fix is in lane 1's
shared read. **C463 is a release condition: on feat before anything goes to staging or main.** Start after Merge F1-2f, from the feat that
holds it.

**Read first:** the funding spec `LEDGER\funding-f1-spec.md` revision 1.7 §13.4, §14 (all), §16.1, §17.1 (the Missing band); `missing.ts`
and every caller (deal page, portal view, the send path's received-or-accepted skip); the vault tables and classes (`bank_statement`,
the identity values); `LEDGER\task-f1-6b-review.md` (I1, concern 1, M9) and `LEDGER\task-f1-2b-report.md` (the stip and cover rules);
F1-1's funding-consents loader; skills `supabase`, `supabase-postgres-best-practices`, `security-review`, `test-driven-development`.

**The bar:**
- (a) C463: an item counts as received when the deal's vault holds it (a stored, not disposed `bank_statement` for the statements item, per
  §14.1's own count rules for how many months; the identity values present for the identity item), whether staff or the client put it
  there, on any link or none. The deal page, the portal view and the send path's skip all read the same answer. No vault content leaves
  the vault: only "held" facts.
- (b) A reminder already queued for an item that the vault now holds skips at send (received), as F1-2b's skip does.
- (c) Concern 1 of F1-6b: F1-1's funding-consents loader gives Do not disturb, so the deal page's contact line reads one place (lane 2's
  one-line follow-up goes with F1-10).
- (d) M9: `docs/go-live.md`'s stop-when-unreadable step names the `scanner` code too.
- (e) Security: definers `search_path = ''`, explicit revoke and grant; vault grants respected (a member without the vault grant learns
  only "held", never a file name or value).

**Scope (lane 1 only):** a migration if the read needs one; `missing.ts`; the portal view's read; the send path's skip; F1-1's loader;
`docs/go-live.md`; pgTAP, unit, integration. If a lane 2 call site must change its arguments, keep the old signature working or stop and
hand back (lane 2 follows in F1-10).

**Extras at dispatch:** branch: lane 1, local `feat/automation-engine` at the head the controller names; backup `origin/feat/lane1-f1-2g`.
Gate (EN501): your own files green; db reset then `seed:packs`; test:db for every funding, vault and client-message pgTAP file; under the
lock the WHOLE unit suite once and the funding, vault and client-message integration files (EN688 rules; a setup error is not a test
failure); typecheck and lint clean; gen:types only your migration. Lock, never-rules, commits, report (`task-f1-2g-report.md`,
`task-f1-2g-package.diff`): exactly as in `LEDGER\task-f1-2d-brief.md`'s "Extras at dispatch".

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.
