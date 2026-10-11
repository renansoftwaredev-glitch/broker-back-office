# Merge main (70762bc, plans & entitlements) into feat/automation-engine

Merge commit: e9eec9a (parents b035574 engine, 70762bc main). Worktree: C:\Users\Renan\Desktop\AI CRM Platform Automations. Not pushed.
refactor/optimize was not merged (main does not contain 20261011050729_perf_contacts_email_key.sql).

## Conflicts and resolutions

- src/components/client-sections.tsx: tab list = Locations…Sync, Registrations (funding/credit-repair), Connections, Closed days (every
  member, EF21), then for owners/admins Access, Authorizations + Vault log, Fees, Billing, Plan. Comment merged to name both rules.
- src/components/app-sidebar.tsx: engine's Workflows item kept; main's `module: "lender_hub"` on Lenders, Programs, Broker profile kept
  (Workflows has no module, so it always shows — automations are core, FR62).
- tests/e2e/design.spec.ts: owner tab count 10 (engine) / 9 (main) → 11 (6 + Connections, Closed days + Access, Billing, Plan).
  tests/e2e/agency-os.spec.ts auto-merged; staff count stays 8 (Plan is behind `billing`). Workspace sidebar count stays 5.
- src/lib/actions/common.ts CODE_MESSAGES: union (WF001–WF004, WF007, NO_PHONE + PL001–PL003).
- src/lib/audit/labels.ts + tests/unit/audit/labels.test.ts: union of keys (workflow.*, runs.*, webhook.* + plan.*); both sides' tests
  kept; SETTINGS_ACTION count stays 27 (plan.* is not in the Settings area).
- supabase/tests/rls.test.sql: SELECT-only list = main's (client_plans, usage_counters) + engine's (workflow_versions, enrollments,
  step_runs, enrollment_events, messages, connections); consents INSERT,SELECT; workflows, messaging_settings INSERT,SELECT,UPDATE;
  webhook_endpoints branch kept; main's `p.permissive = 'PERMISSIVE'` filter and engine's `relkind in ('r','p')` both kept. Both fixture
  blocks (auto-merged) kept.
- supabase/tests/schema.test.sql: grant matrix authenticated-read-only branch = both lists; description names both.
- supabase/tests/access.test.sql: auto-merged (main's client_plans/usage_counters fixtures + admin_only list, engine fixtures).
- docs/product/ROADMAP.md: main's reordered rows; engine row 4c placed after row 4; "Last updated" names both.
- src/lib/database.types.ts: not hand-merged — db reset, then gen:types. Diff vs the engine side adds only main's objects
  (agency_offer.addons, client_plans, usage_counters, client_entitlements, client_internal_set, client_module_on, client_plan_set,
  usage_take). A second gen:types after the gate: no change.
- Auto-merged, checked: scripts/seed-demo.ts (main's putOnPlan + DEFAULT_OFFER save beside the engine's appUrl/kek reads),
  tests/e2e/users.ts (main's putOnPlan/seedDealMoney/useAllowance/saveOffer/addLocation + createPackClient marking funding/credit-repair
  as own accounts; engine helpers kept), docs/go-live.md (engine §3 engine lines + main §8 Plans). scripts/demo-data.ts: engine never
  changed it. dca4a38 files (supabase/config.toml, demo-safety.test.ts): main did not touch them; engine ports stand.

## Fix the merge needed (in the merge commit)

tests/unit/automation/describe.test.ts "every code the engine's source can write has words" scans every migration from 20261010165720
on (excluding names with "funding"). Main's seven plans-build migrations fall in that range, so their codes (PL001, PL003, SBA, CR022,
CR023, CR025, UPDATE) were reported as engine reason codes without words. The filter now also skips
`plans_|usage_counters|lender_hub_gate|hq_mrr` — exactly the 9 non-engine files in the range (2 funding + 7 plans) are excluded. Test-only.

## Function-body check

No SQL function is re-created on both sides since the merge base 1ff91ae (112 functions checked: 29 main, 83 engine; zero overlap).
So for every function the last migration by timestamp is the only side's newest body, and no new migration was needed.
No view, trigger, policy or table alteration overlaps either (main's new triggers/policies: client_plans, usage_counters and the eleven
lender tables; the engine writes none of those).

Named functions, live bodies checked with pg_get_functiondef after reset:

| Function | Live body from | Check |
|---|---|---|
| agency_hq_summary | main 20261011021801_hq_mrr_own_accounts.sql (PL15) | contains the client_plans `internal` predicate; engine never re-creates it (Task 16 must start from this body) |
| client_entitlements | main 20261011004306_lender_hub_gate.sql | `offset 0` (Task 3 M1) present; engine never re-creates it |
| contacts_in_segment | engine 20261011052718_engine_match_one_contact.sql | `p_contact_id` signature; main has not touched it since 1ff91ae |
| import_contacts | engine 20261010194535_engine_events.sql | `engine.bulk` present; main has not touched it since 1ff91ae (refactor/optimize's email_key body is not on main) |
| deal_mark_funded, submission_set_status, submission_mark_sent, offer_publish, commission_record/_clawback/_returned, link_offer_choice, link_disclosure_key | main 20261011025921_plans_final_fixes.sql | engine carries no copy of any (MERGE CHECKLIST 3) |

Full table (bodies counted across all migrations; "main"/"engine" = bodies added on that side since 1ff91ae):

| Function | Bodies in all migrations | main since 1ff91ae | engine since 1ff91ae | Live body (last by timestamp) | Side |
|---|---|---|---|---|---|
| agency_hq_summary | 3 | 1 | 0 | 20261011021801_hq_mrr_own_accounts.sql | main |
| client_closed_until | 1 | 0 | 1 | 20261011041628_workflow_test_log.sql | engine |
| client_entitlements | 2 | 2 | 0 | 20261011004306_lender_hub_gate.sql | main |
| client_internal_set | 2 | 2 | 0 | 20261010215531_plans_own_accounts.sql | main |
| client_module_on | 1 | 1 | 0 | 20261011025921_plans_final_fixes.sql | main |
| client_plan_set | 2 | 2 | 0 | 20261011004306_lender_hub_gate.sql | main |
| commission_clawback | 3 | 1 | 0 | 20261011025921_plans_final_fixes.sql | main |
| commission_record | 3 | 1 | 0 | 20261011025921_plans_final_fixes.sql | main |
| commission_returned | 3 | 1 | 0 | 20261011025921_plans_final_fixes.sql | main |
| connection_secret_read | 1 | 0 | 1 | 20261010182040_send_gate.sql | engine |
| connection_secret_store | 1 | 0 | 1 | 20261010182040_send_gate.sql | engine |
| contacts_in_segment | 3 | 0 | 1 | 20261011052718_engine_match_one_contact.sql | engine |
| deal_mark_funded | 7 | 2 | 0 | 20261011025921_plans_final_fixes.sql | main |
| engine_apply | 1 | 0 | 1 | 20261010205103_engine_steps.sql | engine |
| engine_begin | 3 | 0 | 3 | 20261010213747_engine_steps_lease.sql | engine |
| engine_claim | 4 | 0 | 4 | 20261010235721_engine_cron.sql | engine |
| engine_closed_until | 1 | 0 | 1 | 20261010182040_send_gate.sql | engine |
| engine_connection_restored | 1 | 0 | 1 | 20261010205103_engine_steps.sql | engine |
| engine_contact_matches | 2 | 0 | 2 | 20261011052718_engine_match_one_contact.sql | engine |
| engine_event_add | 1 | 0 | 1 | 20261010194535_engine_events.sql | engine |
| engine_finish | 2 | 0 | 2 | 20261010212449_engine_steps_fixes.sql | engine |
| engine_fire_schedules | 3 | 0 | 3 | 20261010205103_engine_steps.sql | engine |
| engine_hold | 3 | 0 | 3 | 20261010213747_engine_steps_lease.sql | engine |
| engine_match_events | 7 | 0 | 7 | 20261011002348_engine_cron_fixes.sql | engine |
| engine_match_round | 1 | 0 | 1 | 20261011002348_engine_cron_fixes.sql | engine |
| engine_next_fire | 1 | 0 | 1 | 20261010173449_workflow_functions.sql | engine |
| engine_stop | 2 | 0 | 2 | 20261010212449_engine_steps_fixes.sql | engine |
| enrollment_remove | 1 | 0 | 1 | 20261010173449_workflow_functions.sql | engine |
| enrollment_retry | 1 | 0 | 1 | 20261010173449_workflow_functions.sql | engine |
| enrollment_skip | 1 | 0 | 1 | 20261010173449_workflow_functions.sql | engine |
| enrollment_start_manual | 1 | 0 | 1 | 20261010173449_workflow_functions.sql | engine |
| import_contacts | 6 | 0 | 1 | 20261010194535_engine_events.sql | engine |
| lender_set_status | 3 | 1 | 0 | 20261011012605_lender_hub_gate_fixes.sql | main |
| link_disclosure_key | 3 | 1 | 0 | 20261011025921_plans_final_fixes.sql | main |
| link_offer_choice | 4 | 1 | 0 | 20261011025921_plans_final_fixes.sql | main |
| offer_publish | 5 | 1 | 0 | 20261011025921_plans_final_fixes.sql | main |
| package_check | 3 | 1 | 0 | 20261011004306_lender_hub_gate.sql | main |
| private.audit_agency_offer | 2 | 1 | 0 | 20261010213446_plans_entitlements.sql | main |
| private.backfill_client_plans | 2 | 2 | 0 | 20261010215531_plans_own_accounts.sql | main |
| private.call_engine_tick | 1 | 0 | 1 | 20261010235721_engine_cron.sql | engine |
| private.check_contact_timezone | 2 | 0 | 2 | 20261010191907_send_gate_zone_names.sql | engine |
| private.client_has_module | 2 | 2 | 0 | 20261010215531_plans_own_accounts.sql | main |
| private.client_setup | 1 | 1 | 0 | 20261010213446_plans_entitlements.sql | main |
| private.closed_until | 1 | 0 | 1 | 20261010182040_send_gate.sql | engine |
| private.connection_secret_name_check | 1 | 0 | 1 | 20261010182040_send_gate.sql | engine |
| private.consents_captured_at_check | 1 | 0 | 1 | 20261010185448_send_gate_fixes.sql | engine |
| private.default_setup | 1 | 1 | 0 | 20261010213446_plans_entitlements.sql | main |
| private.delete_connection_secret | 2 | 0 | 2 | 20261010185448_send_gate_fixes.sql | engine |
| private.engine_advance | 1 | 0 | 1 | 20261010205103_engine_steps.sql | engine |
| private.engine_contact_events | 1 | 0 | 1 | 20261010194535_engine_events.sql | engine |
| private.engine_detail | 2 | 0 | 2 | 20261010212449_engine_steps_fixes.sql | engine |
| private.engine_effect | 2 | 0 | 2 | 20261010212449_engine_steps_fixes.sql | engine |
| private.engine_emit | 1 | 0 | 1 | 20261010194535_engine_events.sql | engine |
| private.engine_history | 1 | 0 | 1 | 20261010194535_engine_events.sql | engine |
| private.engine_lease | 1 | 0 | 1 | 20261010205103_engine_steps.sql | engine |
| private.engine_loop_pause | 1 | 0 | 1 | 20261010205103_engine_steps.sql | engine |
| private.engine_maintenance | 3 | 0 | 3 | 20261011005114_webhook_endpoints.sql | engine |
| private.engine_opportunity_events | 1 | 0 | 1 | 20261010194535_engine_events.sql | engine |
| private.engine_start_queued | 2 | 0 | 2 | 20261010224111_engine_reentry_vars.sql | engine |
| private.engine_strip_keys | 1 | 0 | 1 | 20261010212449_engine_steps_fixes.sql | engine |
| private.engine_task_events | 1 | 0 | 1 | 20261010194535_engine_events.sql | engine |
| private.enrollment_events_add | 1 | 0 | 1 | 20261010173449_workflow_functions.sql | engine |
| private.enrollments_act | 4 | 0 | 4 | 20261011002348_engine_cron_fixes.sql | engine |
| private.enrollments_end_clears_pause | 1 | 0 | 1 | 20261011002348_engine_cron_fixes.sql | engine |
| private.ensure_event_partitions | 1 | 0 | 1 | 20261010165720_engine_tables.sql | engine |
| private.gate_result | 1 | 0 | 1 | 20261010182040_send_gate.sql | engine |
| private.is_zone_name | 2 | 0 | 2 | 20261010194535_engine_events.sql | engine |
| private.mask_sensitive | 1 | 0 | 1 | 20261010182040_send_gate.sql | engine |
| private.module_client_ids | 1 | 1 | 0 | 20261010213446_plans_entitlements.sql | main |
| private.module_row_guard | 1 | 1 | 0 | 20261010213446_plans_entitlements.sql | main |
| private.next_fire | 1 | 0 | 1 | 20261010173449_workflow_functions.sql | engine |
| private.offer_setup | 1 | 1 | 0 | 20261010213446_plans_entitlements.sql | main |
| private.phone_hash | 1 | 0 | 1 | 20261010182040_send_gate.sql | engine |
| private.quiet_until | 4 | 0 | 4 | 20261010191907_send_gate_zone_names.sql | engine |
| private.redact_engine_json | 1 | 0 | 1 | 20261010194535_engine_events.sql | engine |
| private.redact_json | 1 | 0 | 1 | 20261010194535_engine_events.sql | engine |
| private.redact_message | 1 | 0 | 1 | 20261010182040_send_gate.sql | engine |
| private.redact_text | 2 | 0 | 2 | 20261010185448_send_gate_fixes.sql | engine |
| private.regexp_tokens | 1 | 0 | 1 | 20261010182040_send_gate.sql | engine |
| private.require_module | 1 | 1 | 0 | 20261010213446_plans_entitlements.sql | main |
| private.send_gate | 2 | 0 | 2 | 20261010185448_send_gate_fixes.sql | engine |
| private.sms_open_at | 1 | 0 | 1 | 20261010182040_send_gate.sql | engine |
| private.status_only_sms | 1 | 0 | 1 | 20261010182040_send_gate.sql | engine |
| private.tasks_engine_key_guard | 1 | 0 | 1 | 20261010171531_engine_tables_guards.sql | engine |
| private.usage_month | 1 | 1 | 0 | 20261010220614_usage_counters.sql | main |
| private.usage_take | 1 | 1 | 0 | 20261010220614_usage_counters.sql | main |
| private.webhook_endpoint_deleted | 1 | 0 | 1 | 20261011005114_webhook_endpoints.sql | engine |
| private.webhook_endpoint_updated | 3 | 0 | 3 | 20261011064609_connections_domain.sql | engine |
| private.workflow_next_fire | 1 | 0 | 1 | 20261010173449_workflow_functions.sql | engine |
| private.workflows_enabled_at | 1 | 0 | 1 | 20261010235721_engine_cron.sql | engine |
| private.zone_needed | 1 | 0 | 1 | 20261010190656_send_gate_nanp.sql | engine |
| program_mark_submitted | 3 | 1 | 0 | 20261011004306_lender_hub_gate.sql | main |
| send_gate_preview | 2 | 0 | 2 | 20261011041628_workflow_test_log.sql | engine |
| submission_mark_sent | 3 | 1 | 0 | 20261011025921_plans_final_fixes.sql | main |
| submission_set_status | 5 | 1 | 0 | 20261011025921_plans_final_fixes.sql | main |
| sync_import_opportunity | 1 | 0 | 1 | 20261010201552_engine_events_fixes.sql | engine |
| sync_import_task | 1 | 0 | 1 | 20261010201552_engine_events_fixes.sql | engine |
| sync_update_contact | 1 | 0 | 1 | 20261010201552_engine_events_fixes.sql | engine |
| usage_take | 1 | 1 | 0 | 20261010220614_usage_counters.sql | main |
| webhook_delivery | 3 | 0 | 3 | 20261011062525_connections_fixes.sql | engine |
| webhook_endpoint_create | 2 | 0 | 2 | 20261011052947_connections_settings.sql | engine |
| webhook_endpoint_resolve | 1 | 0 | 1 | 20261011005114_webhook_endpoints.sql | engine |
| webhook_endpoint_rotate | 1 | 0 | 1 | 20261011005114_webhook_endpoints.sql | engine |
| webhook_endpoint_urls | 1 | 0 | 1 | 20261011062525_connections_fixes.sql | engine |
| workflow_move_runs | 2 | 0 | 2 | 20261010175504_workflow_functions_locks.sql | engine |
| workflow_publish | 1 | 0 | 1 | 20261010173449_workflow_functions.sql | engine |
| workflow_restore_version | 1 | 0 | 1 | 20261010173449_workflow_functions.sql | engine |
| workflow_run_counts | 1 | 0 | 1 | 20261011023310_workflow_list.sql | engine |
| workflow_set_aside_events | 1 | 0 | 1 | 20261011041628_workflow_test_log.sql | engine |
| workflow_set_enabled | 1 | 0 | 1 | 20261010173449_workflow_functions.sql | engine |
| workflow_step_counts | 1 | 0 | 1 | 20261011023310_workflow_list.sql | engine |
| workflow_test_log | 1 | 0 | 1 | 20261011041628_workflow_test_log.sql | engine |

## Gates (after the fix, at the merge commit's tree)

- npx supabase db reset (engine stack, 553xx): every migration applied in timestamp order, clean.
- npm run seed:packs: 13 seeded. npm run demo:seed: clean — 6 clients, 158 contacts, 159 deals, funding demo incl. 1 funded deal;
  four clients on plans (starter/starter/growth/growth), Trifecta (Demo) and Trifecta Funding (Demo) own accounts.
- npm run test:db: 48 files, 3049 tests, PASS.
- npm test: 144 files, 3789/3789 passed (first run 3788/3789: the describe.test.ts scan above; fixed, then the whole suite re-run).
- npm run test:int: 15 files, 137/137 passed; then npm run demo:reset clean.
- npm run gen:types: no change after the gate. typecheck: clean. lint: clean.
- Whole e2e suite on :3100: 227/227 passed (13.6 min), first run, no flake. No dev server or process left running (3100/4699 free);
  demo:reset re-run afterwards.

## Concerns / notes

1. EN13 re-stamp grows: main's newest migration is now 20261011025921; every engine migration from 20261010165720 through
   20261011023310 (20 files) sorts before it. Covered by MERGE CHECKLIST (2) for the engine → main merge.
2. The reason-code scan (describe.test.ts) uses a deny-list of other builds' migration names; each later main merge that lands
   migrations in the engine's range will need its names added (it fails loudly, never silently).
3. Task 16 must re-create agency_hq_summary from 20261011021801_hq_mrr_own_accounts.sql (PL15), as the brief says.
4. Plans gating (FR61): nothing in the engine is gated; createPackClient and the demo seed mark funding/credit-repair clients as own
   accounts, so engine fixtures on funding clients pass the lender-hub gate (pgTAP fixtures insert client_plans internal=true).
5. Benign, as in the first merge: the e2e dev server logs "The destination stream errored while writing data" and Next's LCP
   loading="eager" hints; no test failed.
6. Still open from the ledger (unchanged by this merge): when refactor/optimize lands on main, import_contacts must be re-created as
   main's email_key body + the engine.bulk line (progress.md line 260).
