# Side task: Delete a client (owners only, 30 days in Deleted, Restore, then purge) — brief

Renan 2026-10-12: "create it and push it". GoHighLevel lets an agency delete a sub-account; Trifecta has no way to remove a client today (the database cascades a `delete from public.clients`, and Vault-delete triggers remove its secrets — docs/go-live.md §4). This is outside the engine plan: it is built on branch `feat/delete-client` from live `main` (30ab6cc), in the worktree `/home/user/release-e1`, with that worktree's own local stack (main's config: project `AI_CRM_Platform`, API 54321, DB 54322, Mailpit 54324; app 3000; GHL mock 4599). Start that stack with `npx supabase start` from `/home/user/release-e1`, and never touch the engine stack on 553xx. `.env.local` and `node_modules` are already in place there; never read or print `.env.local`.

## Ruling EN100 (design)
- **Delete** = an owner of the client's agency (CR007 for anyone else, then aal2) types the client's exact name to confirm. The client gets `deleted_at = now()`, its `status` becomes `'archived'`, and the action is audited (`client.delete`, ids only).
  - Existing code already skips archived clients: HQ, Funding HQ's all-clients calls, and the engine's matcher and claims. Check each.
  - An already-archived client keeps its status on restore only if it was archived before the delete. Store the prior status in `deleted_from_status`.
- **Hidden everywhere for members:** `private.client_ids_of(...)`, the root of `accessible_client_ids`, `admin_client_ids` and every RLS policy, leaves out clients with `deleted_at is not null`. Re-create it from its NEWEST body and restate its grants. Pages, lists, the client switcher, search and every member-callable definer then stop seeing the client with no other change.
  - Grep for and check any helper that reads `public.clients` directly.
- **Service-role paths** must skip deleted clients: the engine (event matching, schedules, claims, polls, alerts, the stale-deal sweep), the GHL sync worker, crons and webhook routes. A webhook for a deleted client answers 404 like an unknown address.
  - List each path and how it is covered (archived status or an explicit `deleted_at` check). Add a test for the riskiest ones (a webhook delivery and an engine tick).
- **Deleted list:** owners see a "Deleted" view under All clients through a definer `deleted_clients()` (owners of the agency; returns id, name, pack, deleted_at, purge_on, kept_reason). Restore is `client_restore(p_client_id)` (owners; clears `deleted_at` and puts back the prior status; audited `client.restore`).
- **Purge:** a daily cron `client-purge` (idempotent `cron.schedule` by name, a quiet minute, e.g. `41 3 * * *`) deletes clients whose `deleted_at` is older than 30 days, using `for update skip locked`.
  - A client whose delete is refused (e.g. funding authorizations kept on purpose, a guard such as `authorizations_hardening`) stays in Deleted with `kept_reason` set to plain words: "Kept: it holds signed authorizations that are kept on purpose".
  - The purge never fails the whole run for one client. It reports a code per client.
  - The Vault-delete triggers fire as today.
- **Words:** the button reads "Delete client". The confirmation reads "This removes <name> and everything in it — contacts, deals, tasks, workflows and connections — from every list now, and permanently after 30 days. Type the client's name to confirm." The Deleted view shows "Deleted on <date> · removed for good on <date>" and a **Restore** button.
  - Staff and admins never see Delete, Restore or the Deleted view.
  - Demo agencies follow the same rules.
- **Undo window:** 30 days [A], matching workflows (Task 78).

## Build rules
- `cloud-context.md` and `dispatch-common.md` in this folder apply. Paths are this worktree's. The commit trailer is the same. Stage by path, and never stage `.superpowers/` or `.claude/` (this branch has neither).
- Create the migration with `npx supabase migration new` from `/home/user/release-e1`. Re-create every function you change from its NEWEST body and restate its grants. Add pgTAP with the guard block, back-dated fixture clients, the grant-matrix and RLS guards for new objects, and a cron test.
- Follow the existing patterns of the workflow trash (Task 78: `workflow_trash`, its purge, and the Deleted view in `workflow-list.tsx`) wherever they fit.
- TDD. Before committing, run the full gate in `/home/user/release-e1`: `npx supabase db reset`, `npm run seed:packs`, `npm run demo:seed`, `npm run test:db`, `npm test`, `npm run test:int`, `npm run gen:types` (commit it), typecheck, lint, `npm run build`, and the WHOLE e2e suite. Then run `npm run demo:reset`.
- Add one e2e spec: an owner deletes a test client by typing its name. It disappears from the switcher and the All clients list, shows in Deleted, Restore brings it back, and a staff member sees no Delete. Test axe and 375 px.
- Add a short note under go-live (a new subsection): the `client-purge` cron is part of the next database push. Add its check query too.
- Commit on `feat/delete-client`: `feat(clients): delete a client — owners only, 30 days in Deleted with Restore, then removed for good`. Do not push.

Report to `delete-client-report.md` in this folder: what changed file by file, the service-role path table, RED/GREEN evidence, gate counts, concerns.
