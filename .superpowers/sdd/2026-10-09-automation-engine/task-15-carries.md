# Task 15 carries (binding, on top of task-15-brief.md)

Read `task-5-report.md`, `task-11-report.md`, `task-12-report.md`, `task-13-report.md` and `task-14-report.md` (with fix rounds) for exact names. Re-create any SQL function you change from its NEWEST body.

## Sending rules (Task 5)
1. EN29: the counsel-hold card reads "Pause all messages" (it pauses texts AND email).
2. `booking_url` / `review_url`: validated `^https://\S+$`, ≤ 2048 chars, in the action (and tightened in SQL if cheap) — they are copied verbatim into customer texts.

## Webhook endpoints editor (Tasks 11–12)
3. Members (owners/admins) can set `lead_source` and `auth_mode` (+ `header_name`, `payload_key_path`, `id_path`) — today neither the update grant nor create takes them; add them to the editor path with validation (Tasks 45/47 presets need it).
4. The mapping is validated with `mappingSchema` at save (an invalid stored mapping logs MAPPING_INVALID at delivery; never store one).
5. EN52 + EN52b: marketing consent in a mapping needs an `evidence_path`; consent counts only on a positive match (true, "true", "yes", "on", "1", 1, "checked", "agree"/"agreed", case-insensitive). Change the delivery path (route / `webhook_delivery` function as needed, new migration) AND make the editor require an evidence path for marketing consent. Tests: no evidence path → no marketing consent row; "unchecked"/"n"/"declined" → no consent.
6. Delivery status updates bump `updated_at` (401 floods): do NOT use `updated_at` for optimistic concurrency on endpoints, or move delivery status out of the `set_updated_at` path (trigger WHEN like Task 13's) — say which.
7. Show delivery status 0 as "no answer". Audit every change to an outbound webhook URL (data leaves to it) — the audit row holds the endpoint id and the fact of the change, not the URL's query.
8. Audit labels for `webhook.*` and the newer engine settings audits (labels.ts lists every DB action; keep its pinned test passing).
9. The secret is shown once at create/rotate only; never logged, never in props after that render.

## Rules
dispatch-common.md. New migration only via `npx supabase migration new <name>`; definers `search_path=''`; staff refusals CR007; explicit grants; rls/schema/access fixtures; EN13. Next.js 16 guides under `node_modules/next/dist/docs/` before pages/actions (AGENTS.md). Accessibility: labels, error focus, the secret shown in a copyable read-only field with a status message. No AI/tool names in client-facing copy (provider names like Twilio, Google, Microsoft are fine on settings pages).

## Rides along (small, separate commits are fine)
10. Task 14 re-review nit — `src/components/run-log.tsx` ~:30, ~:38: "only failed or paused runs can be retried; a run paused because the workflow is off goes on once it is switched on; a run that reached 500 steps can only be removed" (same shape for Skip).
11. Refactor audit E1 (`.superpowers/sdd/2026-10-11-refactor-optimize/audit-engine.md`): `engine_contact_matches` checks ONE contact (optional `p_contact_id` on `contacts_in_segment`, primary-key lookup) instead of building the client's whole matching list inside the global matcher lock. Re-create both from their NEWEST bodies; prove with EXPLAIN before/after and the existing segment + engine_events tests.
12. Refactor audit E2/E3: make `enrollment_events_actor_user_id_idx` and `enrollments_started_by_idx` partial (`where … is not null`); the FK-coverage test still passes.
