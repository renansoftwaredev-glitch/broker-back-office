---
name: staging-hosting
description: "Trifecta CRM staging setup state — Supabase project ref, linked worktree, what is applied, what is next"
metadata:
  node_type: memory
  type: project
  originSessionId: 1b2f91e6-6b8c-4d5f-a02a-c718b0e02e9d
  modified: 2026-10-09T03:08:56.421Z
---

Staging (set up 2026-10-08):
- Supabase project `trifecta-crm`, ref `uclvrurgjogbrqejpbxr`, org `trifecta` (Free plan; Pro needed before real clients).
- Linked ONLY from the detached worktree `C:\Users\Renan\Desktop\AI CRM Platform Staging` (main at cea53f7). The main checkout is not linked, so `--linked` commands from dev cannot reach staging. Run CLI with `--workdir "../AI CRM Platform Staging"`.
- All 29 main migrations pushed 2026-10-08; `sync-worker` cron present; 0 public tables without RLS.
- After a merge to main: `git -C "<staging worktree>" checkout --detach main`, then `db push --dry-run`, then `db push`.
- Next: Renan signs up to Vercel with GitHub, imports renansoftwaredev-glitch/trifecta-crm, sets env vars himself (docs/go-live.md §6); then Auth settings §2 (Site URL, TOTP), Vault secrets §3, packs §5.

**Why:** staging must get only merged work, and dev test commands must never touch a hosted DB (docs/go-live.md warning). **How to apply:** never link the main checkout; never `config push`; never `test db --linked`. Related: [[local-backup]].

Done 2026-10-08: Vercel project trifecta-crm (Hobby; Pro before clients) at https://trifecta-crm.vercel.app, 4 env vars set by Renan, region pdx1 requested; agency "Trifecta" inserted; vault worker_url set (worker_secret: Renan, SQL editor); go-live §4 vault check passed. Packs NOT seeded yet — wait for the Proposal Generator merge (packs stay version 1 while unpublished; seeding main's v1 now would freeze them).
Website (Renan 2026-10-08): wants a marketing site; plan = separate site on his own domain (CRM at app.<domain>), after the product name is picked; domain ownership not yet answered.
PAUSED (Renan 2026-10-08, "leave it how it is for now"): auth settings done (sign-ups off, min password 12, TOTP on, Site URL + redirect set). Blocked on custom SMTP — Supabase only allows template edits with custom SMTP, and the default invite link does not fit /auth/confirm, so no owner login yet. Still open: SMTP choice (own domain + Resend / buy domain / Gmail for staging), invite + recovery templates, vault worker_secret (Renan, SQL editor), add-member owner, packs after Proposals merge, Vercel Pro before clients. Don't push him on it; raise again when he asks or before go-live.
RESUMED + DONE 2026-10-08: Gmail SMTP (app password, staging only — switch to a domain sender before clients); branded invite/recovery templates pasted in hosted Supabase (copy into supabase/templates after Task 10); Renan signed in as owner with TOTP (owner row inserted by SQL — add-member's API insert failed after the invite, cause unknown; check before adding Dave); vault worker_secret set by Renan; worker returns 200. Remaining: packs after Proposals merge, Pro plans, domain.
UPDATED 2026-10-09 (Renan "yes"): staging DB pushed through 20261009085602 (proposals + Team & roles); main 2d5ae1b pushed to GitHub -> Vercel deploys. Staging worktree now detached at main 2d5ae1b with a node_modules junction to the main checkout. Packs: seed from the Staging worktree (main's packs, not the funding branch's unpublished v1) — Renan runs `npm run seed:packs` there with his service key.
Scope (Renan 2026-10-09): the funding and credit-repair packs are internal — only for Trifecta's own businesses for now, not sold to agency clients (ruling FR33).
MCA (Renan 2026-10-09): merchant cash advances turned ON in the funding pack, no state-registration gate — "dont worry about the states" (told him VA/CT/TX/MO register MCA brokers). Revenue-based financing still off unless asked.
