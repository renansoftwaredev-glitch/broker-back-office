# Engine preflight: plan `docs/superpowers/plans/2026-10-09-automation-engine.md` (82 tasks)

Read at worktree `AI CRM Platform Automations`, branch `feat/automation-engine`, HEAD `1bebacf` (= funding `0c332b0` + the amended plan). Sources: the whole plan, the spec, this folder's ledger (EN1–EN8 are binding) and `task-0-report.md`, the funding ledger (only the lines grepped below), and the code at HEAD. Plan line numbers below are at `1bebacf`. Nothing in the repo was edited, run, started or stopped.

**Counts:** 47 amendments (EF1–EF47): **8 H, 20 M, 19 L**. **7 rulings needed** (R1–R7).

---

## 1. Conflict table

### 1a. Tasks that share a file or an interface

| Tasks | Shared file / interface | Producer → consumer | Finding |
|---|---|---|---|
| T1 → T2, T9, T13, T17, T18, T73–T76, T81 | `definition.ts` (`parseDefinition`, node schemas, `nextNodeId`, `LIMITS`) | T1 makes it; later tasks add node kinds and settings | Order is right. T1's own test (l.449) uses `lead.received`, which is only registered in T11 (EF33). |
| T1 → every connector task | `registry.ts` / `catalog.ts` (`CONNECTOR_KEYS`, `ACTIONS`, `TRIGGERS`, `CONNECTOR_CARDS`) | Each connector adds one spread line | OK, and sequential. `CONNECTOR_CARDS` is created in T15, not T1 (the file map says T1+). |
| T1 ↔ T5, T51, T57 | `TriggerSpec.call` ↔ gate 1 `trigger_kinds like 'call.%'` | T1 flag; T5 SQL mirror; T51/T57 `call.ended` | Consistent: every call trigger kind starts with `call.`. |
| T2 → T9, T21, T24, T33, T46 | `PlaceholderContext` / `renderText` | T2 defines the type; T21 adds `review.link` and `unsubscribe.link`, T24 `invoice.pay_link` from `vars.pay_link`, T33 `draft.*`, T46 `contact.link` | The T2 type has no `event` field (the prose says it does) and no `vars`. T24 writes `vars.pay_link`, but T2 resolves `invoice.pay_link` from `invoice.hosted_url`. Mapping needed (EF34). |
| T2 ↔ T73, T75 | `publish-check.ts` codes table | T73 adds `UNKNOWN_FIELD` and `UNKNOWN_TRIGGER`; T75 adds `SPLIT_TOTAL` | OK. |
| T3 → T4, T6, T7, T14, T21, T77, T78, T79 | `workflows` columns (`trigger_kinds`, `alerted_on`, `folder`, `deleted_at`, `key`) | T3 creates every column up front (B-rule) | `key` is missing from the member insert grant, but T80 (`addTemplate` → `createDraftWorkflow`) inserts it under RLS (EF22). |
| T3 → T6, T14, T73, T77 | `enrollments.trigger_id`, `started_by`, `job_id` | T6 writes them; T14 and T77 describe them; T73 tests `run.trigger` | OK. |
| T3 → T6, T77 | `private.automation_events.not_before` | T77 writes it; T6 step 0 reads it | OK. |
| T4 → T6, T17, T74 | `private.next_fire` (daily, monthly, weekdays, month_days) | T4 makes it; T6 schedules, T17 `apply_pack`, T74 recurring wait | OK. T4 already folds in T74's kinds. |
| T5 → T7, T14, T38, T72 | `private.send_gate(…, p_content_class, p_send_anyway, p_at)` | T7 `engine_begin`, T14 `send_gate_preview`, T38 `message_begin`, T72 | The signatures agree. |
| T5 → T28 | `sms_suppressions.lifted_at` + gate step 4 | T28 adds the column, then has to re-create `send_gate` | Re-creating the gate body risks drift. Fold the column and the "skip lifted rows" rule into T5 (EF36). |
| T5 → T27, T29, T59, T70, T82 | `messaging_settings.sms_provider`, `a2p_status`, `a2p_provider` | T29 writes `twilio`, T70 `ghl`, T59 `telnyx`; T82 reads them | OK. |
| T5 → T30, T33 | `messaging_settings` later columns (`digest_sms_*`, `ai_monthly_cap_cents`) | T30 and T33 add the columns and their grants | T30's `digest_sms_to` duplicates T82's per-member alert phone and opt-in, and puts a phone in an audited settings row (EF24). |
| T5 ↔ T11 | `connection_secret_store/read` name rule `conn_hook_<endpoint id>` | T5 makes the function; T11 makes `webhook_endpoints` | T5's body refers to a table T11 creates later. It must be plpgsql (late binding), or T11 adds that branch (EF44). |
| T6 → T9, T11, T22, T24, T25, T28, T29, T31, T36–T38, T71, T79 | event kinds into `private.automation_events` | Every producer goes through `engine_emit` or `engine_event_add` | OK. T71's `apply_scoring` trigger on `processed_at` fits T6 step 3. |
| T6 ↔ T77, T4, T76 | `manual` events name their workflow (`payload.match.workflow_id`) | T4 `enrollment_start_manual`, T7 `run_start`, T77 bulk add | OK. |
| T7 → T9, T68, T76 | `engine_apply` effects (`owner_assign`, `run_start`, `runs_exit`, `field_set`, `stage_move`, `deal_create`) | T68 rotation, T76 other workflows and calc | F's guards fire inside these effects (CR020, CR021, CR024, CR033) and no task maps them (EF6). |
| T7 ↔ T38 | `engine_begin`/`engine_finish` ↔ `message_begin`/`message_finish` | Same lock, gate and rows | OK. The EN4 redaction must cover both; one trigger in T5 does it (EF9). |
| T8 → T9, T27, T70 | `PERMANENT_CODES`, `classify`, `ProviderError` | T27 adds TWILIO codes, T70 `GHL_DND` | OK. |
| T8 → T9, T38, T72 | `contentCheck({ clientCopy })` | T9 calls it after `renderText` | This checks the rendered text, which goes against the funding ruling (authored text and `messageProblems`) (EF7). |
| T9 → T21, T22, T24, T27, T52 | `Providers` (email, sms, payments, calendar, esign) | Each task defines its interface | OK. T9's record waits read appointments and invoices before T22 and T24 create those tables (EF18). |
| T9 ↔ T19 | `runEngine` demo switch | T19 adds the recorder | OK. |
| T10 → T21, T36, T41, T69 | `src/proxy.ts` matcher + `proxy-matcher.test.ts` | T10 adds `u/`, `r/`, `api/engine`, `api/hooks/`; T69 `c/`; T36 `e/`; T41 `pay/` | OK. Each adds its own exclusion and test rows. |
| T10 → T11, T20, T36, T41, T69, T70 + connectors | `tests/unit/admin-client-guard.test.ts` `ALLOWED` | Ruling 53 list | Missing: `src/lib/actions/connections.ts` (T27, T29, T70), `payments.ts` (T24, T38), `reviews.ts` (T31), and the cross-client lookups exception (EF13). |
| T11 → T15, T45, T47, T70 | `webhook_endpoints`, `PRESETS`, `keyMatches`, `readPath` | T45 and T47 add presets; T70 adds `ghl_sms` | OK. |
| T11 ↔ T28, T47, T48, T50, T51 | contact intake (`import_contacts` fill-only) | Every lead connector | None runs F's `prepareImportRows` / `stripSensitive`, so an SSN in a lead makes `import_contacts` raise CR020 and the route answer 500 (EF19). |
| T13 → T14, T18, T72, T75, T78, T80 | `src/lib/automation/load.ts`, `workflow-list.tsx` | T75 `splitCounts`, T78 filters, T72 `statusOnly`, T80 "Browse templates" | OK. |
| T13 ↔ T32 | `app-sidebar.tsx` Workspace links + `design.spec.ts:424` | T13 adds Workflows (4→5); T32 adds Approvals | T32 does not list the design.spec count change (EF41). |
| T14 → T68, T74, T76, T77, T81, T82, T70, T24 | `describe.ts` `REASON_TEXT` (no `[A-Z_]{3,}` in sentences) | Each task appends | OK. The added sentences checked here pass the rule. |
| T15 ↔ T24, T71 | `client-sections.tsx` tabs + `design.spec.ts:303` (`toHaveLength(8)` today) | T15 +2, T24 "Payments" +1, T71 "Scoring" +1 | T15 puts its tabs "before Billing", which is inside F's owner-only group. T24 does not list the spec change. The counts are cumulative: 8→10→11→12 (EF21). |
| T15 ↔ T26 | `CONNECTOR_CARDS.hiddenForPacks` | T26 adds `["credit-repair"]` | EN3 needs `funding` too (EF4). |
| T16 → T24 → T60 | `agency_hq_summary()` drop/recreate chain | Each copies the previous body | The chain is right. T16's source `20261008200353_agency_hq_summary_bounds.sql` is still the newest. Drift risk from parallel branches (EF17). |
| T14 ↔ T16 | `tests/e2e/users.ts` `seedFailedRuns` / `seedFailedRun` | Two near-identical helpers | Keep one (EF45). |
| T17 → T23, T26, T29, T30, T33, T35–T37, T46, T49, T57, T61, T80 | `packs/shared/workflows.json`, pack `workflows` schema | Later tasks append templates; T80 lists them | OK. Shared templates' SMS steps have no `content_class`, so funding clients' texts always fall back to email (EF43). |
| T17 ↔ pipelines upgrade (other branch) | `apply_pack` re-created from `20261008181313_stage_checklists.sql` by both | Whichever merges second | The second copy silently drops the first one's change (EF16). |
| T18 → T80 | `createDraftWorkflow` | T80 `addTemplate` | Blocked by the `key` grant (EF22). |
| T19 ↔ F Task 35 | `scripts/demo-data.ts`, `scripts/seed-demo.ts`, `tests/unit/scripts/demo-data.test.ts`, `docs/demo.md` | Both edit them | Merge conflict (EN5 accepts it). Merge `main` first if F has merged (EF42). |
| T20 → T22, T31, T65, T69 | `oauth_states`, `googleAuthUrl`, `exchangeGoogleCode`, `polls.ts` | T69 makes `user_id` nullable | OK. |
| T21 → T81, T82, T46, T53, T58 | `EmailSender`, `internal_notice`, alert sender | T81 adds `fromName`/`replyTo`; T82 adds channels | OK. |
| T21 ↔ T36 | `linkToken(kind "u" \| "r" \| "e")` | T21 defines all three kinds | OK. |
| T22 → T48, T53, T55, T56, T62, T66 | `appointments.source` values, `CalendarProvider`, `booking.ts` | `source` check already lists every later source | OK. |
| T22, T24, T71 → T73 | `CONDITION_FIELDS`, `loadFacts` | They append fields and facts | OK. |
| T24 → T26, T34–T44, T54 | `PaymentProvider`, `CAPABILITIES`, `payment_record`, `payment_settings` Phase P columns | T34 adds `tax_rates`, `late_fee` | OK. `payment_record` breaks on funding deals (CR024) (EF5). |
| T24 ↔ T26, T38, T41, T42 | `CREDIT_REPAIR_PROVIDERS`, `credit_repair_charges`, PY001, PY002 | Consumed from F | Both are missing at HEAD (EF2, EF3). |
| T26 → T34 | `private.invoice_overdue_sweep()` | T34 re-creates it for late fees | OK, if T34 copies T26's body exactly. |
| T27 → T59, T70, T82 | `SmsSender`, `smsSenderFor` | T82 makes `messageId` optional | OK. |
| T28 → T30, T59, T70 | `handleInboundSms` | T30 adds C/R keywords | OK. |
| T32 → T33 | approval node | T33 `review_reply` | OK. |
| T38 → T72 | `message_begin`/`message_finish` | T72 sends through it | OK. |
| T48 → T66; T51 → T57; T52 → T64, T65; T54 → T63; T55 → T56, T62 | `booking.ts`, `calls`, `esign.ts`, `connector_map` / `backfillBooks`, `field-service.ts` / `connections.last_event_at` | Shared seams | OK, and in order. |
| T72 ↔ F `src/lib/funding/templates.ts` | `queueClientMessage` body | T72 changes the body only | The body must keep subject-only `fill`, and nothing in F calls it with a template that has no link (EF7, R2). |
| T79 ↔ pipelines upgrade (other branch) | `opportunities.stage_entered_at` + backfill + trigger | Both add the column (pipelines plan l.211–215) | The second migration to run fails on the duplicate column (EF16, R3). |
| T7, T24 ↔ pipelines upgrade | automated stage moves | EN8: pipelines owns the reroute | OK by ruling. Pipelines plan l.22 also wants `deal_create` to skip archived pipelines (EN8 carries it). |

### 1b. Does each task agree with itself?

| Task | Agrees? | What does not |
|---|---|---|
| 1 | No | The test at l.449 strict-parses `contact.created + lead.received`, but `lead.received` is registered in T11, so it would be UNKNOWN_KIND (EF33). |
| 2 | Mostly | The `PlaceholderContext` type (l.474) leaves out `event`, which the prose (l.473) says it carries. The "clean template" test uses T17's speed_to_lead, so keep a local copy (EF34). |
| 3 | Partly | The guard text describes the old grant-matrix shape (EF11). The audit test (l.546) needs a back-dated client (EF10). The `key` insert grant is missing (EF22). FK covering indexes are not named (EF28). |
| 4 | No | Staff tests expect CR006 (l.598–599; EF1). Lines 600–603 sit under "S0" but the `lives_ok` restore must run as S (EF26). |
| 5 | Partly | The fixture text (l.680) never declares `gu`, `ga`, `g2`, `gmail`, `gcall`. The audit test (l.729) needs a back-dated client. The `conn_hook_` check (l.659) names T11's table. The EN4 step is missing (EF9, EF10, EF27, EF44). |
| 6 | Yes | It calls `contacts_in_segment`, which the service role cannot execute, so the engine functions must be definers (EF12). |
| 7 | Partly | No mapping for refusals raised by F's triggers (EF6). |
| 8 | Partly | `clientCopy` checks whatever text it is given, and T9 gives it rendered text (EF7). `hasCardNumber` re-implements F's `findSensitive` (EF31). |
| 9 | No | Record waits read appointments and invoices before those tables exist (EF18). Render-then-check order (EF7). `Fixture.owner` reuse (EF38). |
| 10 | Partly | The ruling 53 file list is incomplete (EF13). The cron test assumes the local Vault holds no `engine_url` (EF15). |
| 11 | Partly | The staff test expects CR006 (l.1177). Intake skips `prepareImportRows` (EF19). The address host is wrong (EF14). |
| 12 | Yes | — |
| 13 | Partly | The test at l.1287 expects CR006. `design.spec.ts` is now at :424. `getAgencyRole` needs the client's agency id (EF30). |
| 14 | Yes | — |
| 15 | No | The tab placement contradicts its own "staff see every card" line (EF21). `saveContactTimezone` edits the contact page, which is not in its files (EF37). The `https://<host>` address breaks its own e2e on http dev (EF14). |
| 16 | Partly | "After sync_failed" now lands before F's `funding_stuck` in `FLAG_LABELS` order (`flags.ts:24`). `RawHqRow` needs the column too (EF40). |
| 17 | Partly | Four base packs carry the card line, not five: `visit.json` has none (EF32). The `apply_pack` copy collides with the pipelines upgrade (EF16). |
| 18 | Yes | — |
| 67 | Yes | — |
| 68 | Yes | Could reuse `private.client_ids_of` for "reaches the client" (EF6 note). |
| 73 | Partly | `BRANCH_LIMITS` cites parity filter v2 constants that do not exist. The agreement test must call `contacts_in_segment` as an aal2 member (EF39). |
| 74 | Yes | — |
| 75 | Yes | — |
| 76 | Yes | — |
| 77 | Partly | The staff test (l.1852) expects CR006. |
| 78 | Partly | The staff test (l.1908) expects CR006. |
| 79 | Yes, internally | It conflicts with the pipelines upgrade (EF16). |
| 80 | No | `addTemplate` writes `key`, which members cannot insert (EF22). `seedBareClient` duplicates `createClientAsAdmin` (`users.ts:380`) (EF45). |
| 19 | Partly | The demo files collide with F Task 35 (EF42). |
| 20 | Partly | The test (l.2114) expects CR006. The dev redirect is hard-wired to `localhost:3000` (l.2081; EF15). |
| 21 | Partly | The `/u/` handler is `route.ts` here but `page.tsx` in the file map (l.354). Links need a base URL (EF14). The timeline never shows the message (EF20). `agencies.alert_client_id` needs an FK index (EF28). |
| 22 | Yes | It adds the appointment record-wait reader (EF18). |
| 81 | Yes | — |
| 23 | Yes | — |
| 24 | No | It consumes `credit_repair_charges` and `CREDIT_REPAIR_PROVIDERS`, which do not exist (EF2, EF3). `payment_record` hits CR024 (EF5). It adds the Payments tab with no `design.spec` change (EF21). PY001 does not cover funding (EF4). The test at l.2334 expects CR006. |
| 25 | Partly | `NextStepAction` is really `Action` (`build.ts:74`, not exported) (EF46). |
| 26 | Partly | `hiddenForPacks` and the connections PY001 trigger cover credit repair only (EF4). |
| 69 | Partly | The test (l.2448) expects CR006. Dev redirect `localhost:3000` (l.2422). |
| 27 | Partly | StatusCallback needs a base URL. `connectTwilio` writes `twilio_subaccount_sid`, which has no member column grant, so it uses the service role and needs the allow-list (EF13, EF14). |
| 28 | Partly | It re-creates `send_gate` only for `lifted_at` (EF36). |
| 29 | Yes | It needs the allow-list if `submitA2p` writes SIDs as the service role (EF13). |
| 70 | Partly | The test (l.2612) expects CR006. `enableGhlTexting` reads the GHL token with the service role, so `connections.ts` needs the allow-list. The audit actor should be the member (EF13, EF29). |
| 82 | No | The notifications fixtures and grant line cannot pass the guards as written (EF23). |
| 30 | Partly | `digest_sms_to` duplicates T82 (EF24). |
| 31 | Partly | `replyToReview` uses the service role, so it needs the allow-list (EF13). |
| 32 | Partly | Approvals in Workspace changes `design.spec.ts:424`, which is not listed (EF41). |
| 33 | Partly | `ai_usage` needs `created_at`, `updated_at` and the trigger (catalog guard) (EF47). |
| 71 | Partly | The `design.spec` count is cumulative (EF21). |
| 34 | Yes | — |
| 35 | Yes | — |
| 36 | Yes | `/e/` links need the base URL (EF14). |
| 37 | Yes | — |
| 38 | Partly | The credit-repair refusal text points at charges that are on hold. A Manual default provider makes no link (EF35). |
| 72 | No | Claims check on rendered text. `renderTemplate` throws on link templates. No live F caller (EF7, R2). |
| 39 | Yes | Allow-list for the OAuth callback and hook routes (globs already cover `api/**`). |
| 40 | Yes | — |
| 41 | Partly | The credit-repair "payable charge" test must wait (EN7, §3). |
| 42 | Yes | Once EF3 lands. |
| 43 | Yes | — |
| 44 | Yes | — |
| 45 | Yes | Mock ports (EF15). |
| 46 | Yes | `contact.link` needs the base URL (EF14). |
| 47 | Yes | Intake strip (EF19). |
| 48 | Yes | Intake strip (EF19). |
| 49 | Yes | — |
| 50 | Yes | OAuth redirect and base URL (EF14); intake strip (EF19). |
| 51 | Yes | The `calls` table needs its guard rows (Global Constraints rule). |
| 52 | Yes | — |
| 53 | Yes | OAuth redirect (EF14). |
| 54 | Yes | `backfillBooks` uses the service role, so it needs the allow-list (EF13). |
| 55 | Yes | — |
| 56 | Yes | — |
| 57 | Yes | — |
| 58 | Yes | — |
| 59 | Yes | — |
| 60 | Yes | Copies T24's HQ body (EF17). |
| 61 | Yes | — |
| 62 | Yes | — |
| 63 | Yes | — |
| 64 | Yes | — |
| 65 | Yes | — |
| 66 | Yes | — |

---

## 2. Consumed-interface check (plan vs code at `1bebacf`)

| Name the plan consumes | Plan says | Actual | Plan lines to change |
|---|---|---|---|
| `private.require_client_admin` staff code | `CR006` | Raises **`CR007`**: `supabase/migrations/20261009064258_client_assignments.sql:123`; access test `supabase/tests/access.test.sql:306`. `CR006` is the parity and pipelines **lost-reason** code (`src/lib/actions/common.ts:35`; pipelines plan l.267). | 56, 99, 598, 599, 1177, 1287 (message = `ADMIN_ONLY`), 1852, 1908, 2114, 2334, 2448, 2612, 3549 (EF1) |
| `private.require_client_access` | `42501` "client not found" | Matches: `20261009064258_client_assignments.sql:106-113` | — |
| `private.admin_client_ids/admin_agency_ids/is_agency_admin/accessible_client_ids` | consumed | `20261009064258_client_assignments.sql:56-104` | — |
| `private.money_client_ids` (F money rule) | not consumed | `20261009094940_client_grants.sql:44` | R1 |
| `private.client_ids_of(uuid)` | not named | `20261009064258_client_assignments.sql:42` (no grant; definers may call) | T7 `owner_assign`, T68 `engine_pick_owner`: reuse it (EF6) |
| `private.audit(...)` | signature as given | Matches: `20261009070917_audit_log.sql:74` (`p_object_id text`) | — |
| audit action rule | not stated | `^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$`, ≤100 chars: `20261009085602_team_audit_gaps.sql:16-17`. Every engine name in the plan passes. | 101 (EF29) |
| `private.audit_settings()` | "settings.<table>.<op>" | Skips rows of a client created in the same transaction: `20261009085602_team_audit_gaps.sql:47`. Drops only `address`, `phone`, `email`. `object_id` is null for tables keyed by `client_id`. | 546, 729 (EF10); T30 (EF24) |
| `CODE_MESSAGES` | engine adds WF*, PY* | `src/lib/actions/common.ts:33`. No WF, PY, EN or ZN code exists; no collision. CR026–CR031 are reserved for F's credit repair. | — |
| `dbFailure`, `begin`, `attempt`, `recordId`, `fail`, `timeZone`, `requireClientAdmin`, `requireAgencyAdmin` | consumed | `common.ts:63, 91, 20, 106`; `result.ts:17`; `common.ts:167, 205, 221` | — |
| `getAgencyRole` | "owner or admin: may publish" | `src/lib/data/load.ts:62` takes `agencyId?`. Without it, it returns the strongest role in any agency. `getClientPowers(clientId).admin` is at `load.ts:70`. | 1257 (EF30) |
| `getClientTeam` | consumed (T68) | `src/lib/data/team.ts:14` (a ruling 54 service-role file) | — |
| `createMember(email, { role, clientIds })`, `assignClients`, `hydrated` | consumed | `tests/e2e/users.ts:342`, `:207`; `tests/e2e/helpers.ts:20` | — |
| `enrollTotp`/`totp` for `Fixture.owner()` | from e2e `users.ts` | `users.ts:462`, `:37`. Integration tests already make aal2 members locally (`tests/integration/vault.test.ts:40`). | 984 (EF38) |
| pgTAP guard block | "rls.test.sql lines 9–14" | Matches. `tests/unit/scripts/pgtap-guard.test.ts:21` regex. | — |
| fixture users | "five UUIDs" | Six: G `6666…` (staff with the money grant) was added by F (`rls.test.sql:19-29`). | 91 (EF11) |
| grant-matrix case | `'authenticated:SELECT,' || service suffix` | Every branch returns the **full** string including `service_role` (`supabase/tests/schema.test.sql:150-170`). Column grants never show in `relacl`. | 531, 678, 1190, 1875, 2356, 2473, 2682, 2834, 3001 (EF11) |
| catalog guards `relkind = 'r'` | extend to `('r','p')` | `schema.test.sql:135,139,151`; `rls.test.sql:398,404` | 531 (EF11) |
| `pg_temp.admin_only()` | plan list (l.92) | Today: `audit_log, client_billing, client_grants, commission_events, commissions, contact_merges, deal_fees, lender_commission_rules, proposal_versions, proposals, vault_access_log` (`access.test.sql:167-172`) | 92 (EF11) |
| access-helper count guard | "13 after funding" | `rls.test.sql:383` (13). The engine adds no helper to that named list. | — |
| anon allow-list (ruling 52) | unchanged | `rls.test.sql:444-446` (one entry) | — |
| service role on schema `private` | implicit | **No usage** (`supabase/tests/vault.test.sql:360`, M7) | 89 (EF12) |
| `contacts_in_segment(bigint, jsonb)` | consumed (T6, T73, T77) | Security invoker. Execute granted to `authenticated` only: `20261008062856_segments_empty_string.sql:35-39, 189-190` | 756, 1665 (EF12, EF39) |
| `import_contacts` body source | `20261008143421_contacts_imported_at.sql` | Still the newest | — (EF17) |
| `apply_pack` body source | `20261008181313_stage_checklists.sql` | Still the newest. The pipelines plan copies the same file. | 1472 (EF16) |
| `agency_hq_summary` body source | `20261008200353_agency_hq_summary_bounds.sql` | Still the newest | — (EF17) |
| `move_opportunity` semantics | stage move by keys | `20261007225722_move_opportunity_error_codes.sql`, plus F's `funding_won_guard` (CR024): `20261010103427_funding_money_fixes.sql:98-111` | 848, 2299 (EF5, EF6) |
| F deal guards | not mentioned | CR020 sensitive (`20261009102656_sensitive_guard.sql:76,82`); CR021 attested figures (`20261009172644_authorizations.sql:201`); CR033 funded figures (`20261010113558_funding_money_lock_code.sql:14`); CR034 delete | (EF6) |
| `checklistTasks`, `checklistOf`, `tasks_checklist_once` | consumed | `src/lib/checklists.ts:11,23`; `20261008181313_stage_checklists.sql:16` | — |
| `bearerMatches`, `failureCode` | consumed | `src/lib/sync/worker.ts:54,74` | — |
| `private.call_sync_worker` | copy for `call_engine_tick` | `20261008053927_worker_cron_trim.sql:9` | — |
| `scopedDb(admin, clientId)` + `.rpc` adds `p_client_id` | consumed | `src/lib/sync/scoped-db.ts:20,64`. Functions without `p_client_id` (claims, resolves) cannot go through it. | 94, 1077 (EF13) |
| `admin-client-guard.test.ts` `ALLOWED` | extend | `tests/unit/admin-client-guard.test.ts:8-16` | 1077 (EF13) |
| ruling numbers | 53 reserved, F = 54 | Ruling 54 exists (`docs/superpowers/rulings/2026-10-07-core-crm-rulings.md:56`); 53 is free | — |
| `normalizePhone` | consumed | `src/lib/contacts/phone.ts` | — |
| `prepareImportRows` / `stripSensitive` / `findSensitive` | **not consumed** | `src/lib/contacts/prepare-import.ts:72`; `src/lib/funding/sensitive.ts:75,81` | 922, 1137, 1144 (EF19, EF31) |
| `segmentFilterSchema`, `SegmentFilter` | consumed | `src/lib/segments/schema.ts:20,22`. No `MAX_GROUPS`/`MAX_CONDITIONS` (filters v2 not built). | 1628 (EF39) |
| `newLinkToken`, `tokenHash`, `isLinkToken` | consumed (T69) | `src/lib/proposals/token.ts:12,10,7`. `tokenHash` returns a `\x…` hex string for bytea. | — |
| `NextStepAction` (T25) | a type to extend | The type is `Action`, not exported: `src/lib/proposals/build.ts:74` | 2379 (EF46) |
| `createGhlClient`, `GhlAuthError`, `GhlRateLimitError`, `GhlRequestError(status, detail, ghlCode?, repeatable)`, `ghl_token_read` | consumed (T70) | `src/lib/ghl/client.ts:77`; `types.ts:12,23,36`; `20261008025704_sync_infra.sql:65` | — |
| `queueClientMessage(supabase, input)` | signature as given | Matches: `src/lib/funding/templates.ts:78`. The body inserts a task with `fill(subject)` only (`fill` is not exported, `:45`). | 2959 |
| `CLIENT_TEMPLATES`, `renderTemplate`, `TemplateKey`, `ContentClass` | consumed | `templates.ts:15,52,10,9`. `renderTemplate` throws on any missing placeholder, including `{link}`. | 2965 (EF7) |
| `messageProblems` | **not consumed** | `templates.ts:63`: the F-ruled claims check for F templates | 102, 920, 2966 (EF7) |
| `claimProblems`, `TOOL_WORDS` | consumed | `src/lib/funding/claims.ts:90,9`. `TOOL_WORDS` includes `CRM`, `GoHighLevel`, `HighLevel`. | — |
| queueClientMessage callers | "document link reminder, stip request, offer ready, status update, appointment reminder" | Only `stip_requested` and `offer_ready`, both with `{link}`: `src/lib/actions/offers.ts:160,305` | 2952 (R2) |
| `CREDIT_REPAIR_PROVIDERS` | `src/lib/actions/credit-repair.ts` (l.57); EN7 says `thresholds.ts` (line 11) | **Missing** everywhere. `thresholds.ts:11` is `PAYOUT_LATE_BUSINESS_DAYS`. F meant to add it in its Task 31, which is on hold (F plan l.1652; funding preflight FC48). | 27, 57, 2294, 2296, 3046, 3054, 3547 (EF3) |
| `credit_repair_charges` (statuses, `invoice_ref`) | consumed (T24) | **Missing** (FR55: Tasks 30–34 on hold) | 57, 2294, 2297, 2299, 2308, 2327–2333, 3048 (EF2) |
| `isFundingPack` | not consumed | `src/lib/funding/authorizations.ts:30` (the same two keys as `STATUS_ONLY_PACKS`) | 919 (optional reuse) |
| HQ flags | "after sync_failed" | `FlagKey` order `no_leads, overdue_work, sync_failed, funding_stuck, …` (`src/lib/hq/flags.ts:24`); `RawHqRow` (`summary.ts:23`) | 1422 (EF40) |
| design spec counts | `:423` Workspace 4; `:303` tabs | `tests/e2e/design.spec.ts:424` (4); `:303` `toHaveLength(8)` | 1254, 1369, 2291, 2795 (EF21, EF41) |
| settings tab order | "before Billing" | `src/components/client-sections.tsx:42`: `Locations…Sync, [Registrations], [Access, [Authorizations], Billing]`. The bracket after Sync is owner/admin only. | 1369 (EF21) |
| base-pack card lines | five | Four: appointment, b2b, job-estimate, membership. `visit.json` has none. | 1460, 1471 (EF32) |
| e2e and mock ports | 3000, 4599 | Task 0 is moving them to `APP_URL`, `PORT` and `GHL_MOCK_PORT` (`playwright.config.ts:24,27`; `tests/e2e/mock-ghl.ts:16`) | 18, 2081, 2422 (EF15) |
| app base URL for links | `https://<app>` | No server env exists. The app returns paths (`linkPath`, `documentLinkPath`). | 1375, 2081, 2145, 2494, 2899, 3043, 3121 (EF14) |
| migration stamps | "after the newest" | Newest `20261010134128_funding_hq_fixes.sql`. UTC now is later, so new stamps sort after it. F's final-review fixes may interleave. | R4 |
| pipelines upgrade objects | — | Its plan (branch `docs/pipelines-upgrade-spec`, l.211–225) adds `opportunities.stage_entered_at`, re-creates `apply_pack` and `move_opportunity`, and uses CR005/CR006 | 1950, 1472 (EF16, R3) |

---

## 3. Credit repair hold (EN7)

Only `clients.pack_key = 'credit-repair'` exists. There is no charge, agreement or credit-repair message code. Smallest deferrals, task by task:

| Task / step / test | Needs (missing) | Smallest change that defers it | Still builds (pack_key only) |
|---|---|---|---|
| Global l.27 (A7), l.57, l.3547 | `credit_repair_charges`, `CREDIT_REPAIR_PROVIDERS` path | l.57: drop `credit_repair_charges` and point at `src/lib/funding/thresholds.ts` (EF3). l.27 and l.3547: "every invoice from a payable charge" becomes "no credit-repair invoice until credit repair resumes (EN7)". | Stripe never offered to credit repair (A7), plus funding (EN3) |
| T24 SQL `invoices.charge_id` + composite FK (l.2297) | `credit_repair_charges` table | Do not create `charge_id` or its FK. Credit repair's resume task adds them. | `invoices` for every other pack |
| T24 PY002 trigger (l.2297) | charge `status = 'payable'`, charge → `invoiced` | Keep a `before insert` trigger on `invoices` that raises **PY002** for any credit-repair client (no charge can be payable yet). Credit repair's resume replaces it with the charge check. | The PY002 invariant stays true (fail closed) |
| T24 `payment_record` "sets the invoice's credit repair charge paid" (l.2299) | charge | Drop the clause | `payment_record` |
| T24 `createInvoice` `charge_id` required (l.2308) | charge | Refuse for credit-repair clients before any provider call: "Credit repair billing is not available yet." | `createInvoice` for others; `paymentProvidersFor('credit-repair')` |
| T24 tests l.2327 fixtures `ch_planned`/`ch_ok`, l.2331–2333 | charges | Replace with one test: `a credit-repair client's invoice is refused (PY002)` (service role insert, no charge). Drop `a payable charge can be invoiced` and `invoicing a payable charge marks it invoiced` and carry them to the resume. | PY001 tests (l.2328–2329), `credit repair is offered Authorize.net and NMI and never Stripe` |
| T24 `CREDIT_REPAIR_CHARGE_ONLY` executor (l.2309) | — | none (pack key only) | builds |
| T26 PY001 on `connections`, `hiddenForPacks` (l.2400–2410) | — | none for EN7 (EN3 widens it, EF4) | builds |
| T38 credit-repair refusal (l.2939, test l.2942) | — | Message: "Credit repair billing is not available yet." (no "payable charge on the agreement") | The refusal test builds |
| T41 test "a credit-repair client invoices a payable charge through Authorize.net and the charge becomes paid" (l.3048) | charges | Remove it from T41. Carry it to F's credit repair resume (`task-30-carries.md`). | T41's common processor tests |
| T42 NMI note (l.3054) | `CREDIT_REPAIR_PROVIDERS` | none once EF3 lands | builds |
| T5 gate 2a `rk` fixture, `a credit-repair client's text through Twilio is blocked…` | — | none | builds (fixture inserts its own `packs` row) |
| T8/T5 `STATUS_ONLY_PACKS` / `private.status_only_sms` tests | — | none | builds |
| T33 `AI_PACK_EXCLUDED` | — | none | builds |
| T70 "Text through" GHL only; e2e `a credit-repair client's Text through offers GoHighLevel only` | — | none (`createPackClient(owner, …, "credit-repair")` exists, `users.ts:495`) | builds |
| T72 test `a credit-repair client set to Twilio texts nothing and emails instead`, and the pack-content claims test | — | none | builds |
| Credit-repair message content (letters, dispute notices, CROA disclosures) | F Tasks 30–34 | Not in this plan. Nothing to defer. | — |

Carry for the funding ledger (`task-30-carries.md`) when credit repair resumes: replace T24's always-refuse PY002 trigger with the charge check; add `invoices.charge_id`; T41's charge test; `CREDIT_REPAIR_PROVIDERS` now lives in `thresholds.ts` (made by the engine).

---

## 4. Parallel run (EN6)

Hard-coded single-stack assumptions, and what to do with each:

| Where | Assumption | Amendment |
|---|---|---|
| l.18 Execution | "one local database and one e2e port (3000), and every task may reset the database" | "This worktree's own Supabase stack (`project_id` from Task 0) and its own `APP_URL`, `PORT` and `GHL_MOCK_PORT` from `.env.local`. A task resets only this stack. Never touch the funding checkout's stack, ports or `.env.local`." |
| Every e2e spec the plan adds (T13–T82) | `http://localhost:3000` in cookies and URL checks | Use Task 0's `APP_URL` export. Never a literal port. |
| T70, T45–T66 mocks (l.2069) | "style of `tests/e2e/mock-ghl.ts`" (a fixed port) | Integration mocks listen on port **0** and set `<PROVIDER>_BASE_URL` at run time (provider code reads the env at call time, not at module load). Any e2e mock reads `<PROVIDER>_MOCK_PORT` from the env with a default, as `GHL_MOCK_PORT` does. T70 integration uses `GHL_MOCK_URL` from `mock-ghl.ts` (now env-driven). |
| T10 `call_engine_tick` / Vault `engine_url` (l.1073, l.1111, l.3500) | pg_net calls the app | Locally `engine_url` stays unset, and tests call `runEngine` directly. If someone sets it for a manual check, it is `http://host.docker.internal:<this worktree's PORT>/api/engine` (3100), **never** 3000 (the funding app). The `engine_cron.test.sql` "does nothing" test deletes `engine_url` and `worker_secret` inside its own transaction first, so a local secret cannot break it. |
| T20 l.2081, T69 l.2422 | dev OAuth redirects `http://localhost:3000/...` | `${APP_URL}/api/oauth/google/callback` and `${APP_URL}/c/callback/google` for the checkout in use. Integration tests use mocks, so nothing changes there. Renan adds the 3100 redirect only for manual Google tests in this worktree. |
| T15 e2e (l.1390–1397) | posts to `https://<host>/api/hooks/in/…` | The address comes from `APP_URL` (EF14), which is http in dev. |
| `npx supabase db reset`, `npm run gen:types` (`--local`), `supabase db query --local` (`tests/integration/db.ts:26`), `scripts/seed-demo.ts` guard | cwd-bound | Already per-worktree once Task 0 Part B sets `project_id` and ports. The `seed-demo` guard reads `config.toml`'s API port (Task 0 report §1). |
| Phase gates (l.312) | full suites | Run in this worktree. A timing failure under shared CPU must be shown to be timing (trace) before anyone calls it a flake (Task 0 brief). |
| Task 0 status | — | `task-0-report.md` is **NEEDS_CONTEXT** (three rulings: guard port source, `site_url` 3100, inspector port 8183). Engine Task 1 must not start before Task 0 is committed. |

---

## 5. Required amendments

**EF1 (H): staff refusals are CR007, not CR006.** Change l.56 (`CR006` → `CR007`), l.99 ("gets `CR007`"), and every staff `throws_ok`: l.598, 599, 1177, 1852, 1908, 2114, 2334, 2448, 2612. Also l.3549. At l.1287 the test becomes "staff publishing gets ADMIN_ONLY (CR007) from CODE_MESSAGES". Why: `require_client_admin` raises CR007 (`client_assignments.sql:123`; `access.test.sql:306`). CR006 is the lost-reason message, so the UI would tell staff "That lost reason is not in this client's list."

**EF2 (H): defer credit-repair charges (EN7).** Apply §3 to l.27, 57, 2294, 2297, 2299, 2308, 2327–2333, 2939, 3048 and 3547. New rule text for T24: "A credit-repair client gets no invoice until credit repair resumes. A `before insert` trigger on `invoices` raises PY002 for any credit-repair client. `createInvoice`, `payment.create_link` and `requestPayment` refuse it first, in words." Why: `credit_repair_charges` does not exist (FR55). Built as planned, T24 cannot migrate.

**EF3 (H): `CREDIT_REPAIR_PROVIDERS` source.** T24 creates `export const CREDIT_REPAIR_PROVIDERS = ["authorize_net", "nmi"] as const` in `src/lib/funding/thresholds.ts` with its basis comment ("Stripe prohibits credit repair, F spec §10; F decision 8") and the test `CREDIT_REPAIR_PROVIDERS never includes stripe`. Change l.57, 2294, 3046 and 3054 to that path. Fix ledger EN7: the constant is not at "line 11". Why: it exists nowhere, and the plan's path (`actions/credit-repair.ts`, a "use server" file) is also the FC48 build error.

**EF4 (H): Stripe is blocked for funding too (EN3).** In T24 l.2296, PY001 fires when `pack_key in ('funding', 'credit-repair')`. Message: "Stripe cannot be used for funding or credit repair clients. Use Authorize.net or NMI." The same applies to `CODE_MESSAGES.PY001`, `paymentProvidersFor` (both packs: `manual` plus the connected members of `CREDIT_REPAIR_PROVIDERS`) and its test. In T26 l.2400–2410: `hiddenForPacks: ["funding", "credit-repair"]`; the `connections` trigger and `startStripeConnect` cover both; add a funding case to the tests and the e2e. Mark l.3567 (cross-plan item 4) as resolved by EN3. Name the pack list once: `NO_STRIPE_PACKS = STATUS_ONLY_PACKS` with a comment, plus one SQL test pinning the two keys.

**EF5 (H): `payment_record` must not fight F's deal guards.** T24 l.2299: "For a deal in a `business_funding` or `personal_funding` pipeline, record the payment, the timeline line and the events only. Never move it to won (that is Mark funded's job: CR024) and never touch `value_cents` (a funding deal's value is the amount funded, not the fee)." Add the pgTAP test `a payment on a funding deal records the payment and leaves the deal's stage and value alone`. Why: `funding_won_guard` raises CR024 inside `payment_record`, which rolls back the payment. The provider retries for 3 days and then the payment is lost.

**EF6 (M): map database refusals from effects.** In T7/T9, an `engine_apply` (or `payment_record`, `message_begin`) error whose code is one of `23503, 23514, EN001, CR020, CR021, CR024, CR033` becomes a permanent step failure with that code, logged by code only, and the node's `on_fail` applies. `REASON_TEXT` sentences: CR024 "funding deals are closed with Mark funded", CR020 "the text held a sensitive number", CR021/CR033 "these funding figures are locked". Tests: T7 `a stage move to won on a funding pipeline is refused with CR024 and changes nothing`; T9 `a refused effect fails into on_fail`. T7 `owner_assign` and T68 use `private.client_ids_of(user)` for "reaches the client". Why: none of these codes is handled, so a run would fail without a reason a person can read.

**EF7 (H): F's copy rules on authored text, not rendered text.** (a) T8 l.920: `contentCheck` drops `clientCopy`. Add `clientCopyProblem(authored: string): "CLIENT_COPY_CLAIM" | null` (= `claimProblems` on the step's raw text, placeholders unfilled). (b) T9 l.1001: for a status-only client, run `clientCopyProblem(node text)` **before** `renderText`, then `contentCheck` on the rendered text. (c) T72 l.2966: `sendClientMessage` uses `messageProblems(row.template, row.values)`. It never calls `claimProblems` or `contentCheck(clientCopy)` on rendered output. (d) T72 l.2965: `queueClientMessage` keeps F's subject-only `fill`; it never calls `renderTemplate` on a template that has `{link}`. (e) l.102 and the T72 content test l.2997 check authored text. New tests: `a contact named Claude does not block a funding status text`; `a step whose own text says AI is CLIENT_COPY_CLAIM`. Why: F Task 3 review ruling. Checking rendered text blocks real customers whose names match a tool word, and `renderTemplate` throws on `{link}`.

**EF8 (M): give T72 a live use (rule A2).** Replace l.2952 with the R2 default. Why: today only `stip_requested` and `offer_ready` call the seam (`offers.ts:160,305`), and both carry `{link}`, so under EN1 they stay tasks and T72 would send nothing.

**EF9 (M): EN4 in Task 5.** Add to T5: "`private.redact_message()` `before insert or update` trigger on `messages` (`subject`, `body`): replace `https?://\S*/[dp]/[A-Za-z0-9_-]{43}` with `[document link]`, and mask any number `private.sensitive_kind` finds with `[number removed]`." pgTAP: `a stored body never keeps a /d/ token`; `an inbound text with a card number is stored masked`. The R5 default covers `/p/` and the masking. Mark l.3565 (cross-plan item 2) resolved. Why: EN4 asks for one step and one test. A trigger covers `engine_begin`, `message_begin` and inbound texts in one place.

**EF10 (M): back-date fixture clients for settings audits.** T3 (l.533 fixture text) and T5 (l.680) create clients with `created_at = now() - interval '1 day'` before any `audit_settings` assertion (l.546, l.729). The same applies to any later pgTAP that asserts a `settings.*` audit row. Why: `audit_settings` skips clients created in the same transaction (`team_audit_gaps.sql:47`), and a pgTAP file is one transaction.

**EF11 (M): guard instructions match today's test files.** Replace the guard text at l.531 and every "grant `'authenticated:…,'`" line (l.678, 1190, 1875, 2356, 2473, 2682, 2834, 3001) with: "add the table to the existing full-string branch of `schema.test.sql`'s grant matrix (column grants do not appear in `relacl`, so a table with only column-level writes belongs to the read-only branch). `enrollment_events` joins the `authorizations` branch (`authenticated:SELECT,service_role:INSERT,service_role:SELECT`). `webhook_endpoints` gets a new branch `authenticated:DELETE,authenticated:SELECT,service_role:DELETE,…`." Partition guards: `schema.test.sql:135,139,151` and `rls.test.sql:398,404` read `relkind in ('r','p')`. In l.91 "five UUIDs" becomes "six (G `6666…` holds the money grant)". l.92: `admin_only()` already lists 11 tables; append, do not replace.

**EF12 (M): service-role functions that touch `private` are definers.** l.89 becomes: "Service-role functions that read or write a `private` table or call a member-only function (`contacts_in_segment`) are `security definer` (owner postgres, `search_path = ''`), like `ghl_token_read`; the service role has no usage on `private` (`vault.test.sql:360`)." This covers `engine_event_add`, `engine_match_events`, `engine_contact_matches`, `engine_claim*`, `engine_*` step functions, `sms_opt_out/in`, `connect_invite_*`, `staff_sms_*`, `engine_pick_owner`.

**EF13 (M): ruling 53 and the allow-list.** At l.1077, add to ruling 53's list `src/lib/actions/connections.ts` (T27 `connectTwilio`, T29 `submitA2p`, T70 `enableGhlTexting`), `src/lib/actions/payments.ts` (T24 invoice writes, T38 `requestPayment`) and `src/lib/actions/reviews.ts` (T31). Each joins `ALLOWED` in the task that first imports the admin client, and each of those tasks lists `tests/unit/admin-client-guard.test.ts`. Add ruling 54's style of exception: "cross-client calls that return a client id and touch nothing else: `engine_match_events`, `engine_fire_schedules`, `engine_claim`, `engine_claim_polls`, `engine_due_alerts`, `engine_claim_client_messages`, `webhook_endpoint_resolve`, `connect_invite_resolve`/`state`/`finish`, and route lookups by subaccount, page, account or connection id. All other work goes through `scopedDb`."

**EF14 (M): one app base URL.** Add Global Constraint: "Absolute links come from `appUrl(path)` (`src/lib/app-url.ts`, server-only) reading `APP_URL`. A missing value fails closed (`APP_URL_MISSING`)." It is used by T11/T15 endpoint addresses (l.1375: `${APP_URL}/api/hooks/in/<id>`), T20/T50/T53/T54/T55/T61/T63/T69 OAuth `redirect_uri`, T21 `/u/` `/r/` and List-Unsubscribe, T27 StatusCallback, T36 `/e/`, T41 `/pay/` and T46 `contact.link`. In "For Renan" item 18 (l.3500), add `APP_URL=https://<app>` in Vercel. Why: the engine runs from cron with no request, and the app has no base URL today. Dev reuses Task 0's `APP_URL` (http://localhost:3100 in this worktree).

**EF15 (M): EN6 text.** Apply every row of §4 (l.18, 1099, 2081, 2422, l.2069 mocks).

**EF16 (H): `stage_entered_at` and `apply_pack` overlap with the pipelines upgrade.** T79 (l.1950) and the pipelines plan (l.211–215) both add `opportunities.stage_entered_at`, a backfill and a trigger. T17 and the pipelines plan both re-create `apply_pack` from the same old body. Apply R3's default. Write the carry into the pipelines ledger and plan before either builds. Why: the second migration to run fails ("column already exists"), or one `apply_pack` change silently disappears.

**EF17 (H): copy the newest body.** For every `create or replace` / drop-and-recreate of an existing function (T6 `import_contacts`, T16/T24/T60 `agency_hq_summary`, T17 `apply_pack`, T71 `contacts_in_segment`, T72 `queueClientMessage`), the implementer runs `git grep -l "function public.<name>" supabase/migrations` at the start of the task, after merging `main` if F or the pipelines upgrade has merged, and copies the newest body. The final review diffs each engine copy against the newest other definition. Why: parallel branches (EN5) can each re-create the same function, and migration order decides which fix survives.

**EF18 (M): record waits before their tables exist.** T9 l.998: `record` waits end in `engine_stop failed NOT_BUILT` until T22 (`appointment.starts_at`) and T24 (`invoice.due_on`) add their readers. T22 and T24 list `step.ts`. Why: `appointments` and `invoices` do not exist at T9, so typecheck fails.

**EF19 (M): intake strips sensitive numbers.** T11 l.1144: `mapPayload` → `prepareImportRows` (`src/lib/contacts/prepare-import.ts:72`) → `import_contacts`, so phones are normalized and SSNs or card numbers removed (warning `SENSITIVE_REMOVED`, no value), exactly as CSV import does. The same applies to T28 `handleInboundSms` contact creation, T48 `applyBooking`, T50 and T51. Test: `a lead whose custom field holds an SSN is created without it and answers 200`. Why: `reject_sensitive` raises CR020, so the route answers 500 and the sender retries forever.

**EF20 (M): the timeline shows engine messages.** T21 also modifies `src/components/contact-sections.tsx` (`Timeline`) and the contact and deal loaders, so an `sms`/`email` activity whose body is `{"message_id"}` shows the message's subject or first line and status. A missing message shows "Message older than 13 months" (Decision, l.3542). Why: the timeline renders only `body.text`, and no task joins messages.

**EF21 (M): settings tabs.** T15 l.1369: "Connections" and "Closed days" go after Sync / Registrations, in the group every member sees, not in F's owner-only bracket. T24 adds "Payments" in the owner/admin bracket (R7 default) and lists `tests/e2e/design.spec.ts:303`. T71 "Scoring" goes in the all-member group. The `:303` count is cumulative for the owner: 8 → 10 (T15) → 11 (T24) → 12 (T71).

**EF22 (M): members can set a workflow's `key` on insert.** T3 l.523: column grant `insert (client_id, key, name, draft, folder)` plus `check (key is null or key ~ '^[a-z][a-z0-9_]{0,39}$')`. Why: T80 `addTemplate` → `createDraftWorkflow` inserts `key` with the member's client, and the plan grants no `key` column.

**EF23 (M): notification guards.** T82 l.2640/2682: rls fixture row for M. Access fixtures for A and B: one row each for S, M and D (select is user-scoped, and the owner, admin and staff checks at `access.test.sql:235,246,251` all expect every table). Grant line: read-only branch (the `update (read_at)` column grant is not in `relacl`); verbs `SELECT,UPDATE`. Index `(user_id)` (FK guard).

**EF24 (M): T30 digest texts reuse T82.** Drop `messaging_settings.digest_sms_to` / `digest_sms_opt_in_at` (l.2694). The digest texts members who switched on alert texts (`agency_members.alert_phone`, `alert_sms_on_at`) through `staff_sms_check`. Why: it duplicates T82's opt-in (CW rule 2), and `audit_settings` would copy the phone into `audit_log` (it drops only `address`, `phone`, `email`).

**EF25 (M): `CREDIT_REPAIR`/EN3 wording in the Review Focus.** l.115 "Also pinned": PY002 test name becomes `a credit-repair client's invoice is refused (PY002)`. Add `a funding client cannot make Stripe its default (PY001)`.

**EF26 (L):** T4 l.600–603: label the `lives_ok … restore` line as S (assigned), not S0.

**EF27 (L):** T5 l.680: declare `gu`, `ga`, `g2`, `gmail`, `gcall` in the fixture text.

**EF28 (L): FK covering indexes (schema guard `schema.test.sql:144`).** Name them in their tasks: `workflows(created_by)`, `workflow_versions(client_id, workflow_id)`, `enrollments(client_id, version_id)`, `enrollments(started_by)`, `step_runs(client_id, enrollment_id)`, `enrollment_events(actor_user_id)` (on the parent), `connections(connected_by)` if it is an FK, `agencies(alert_client_id)`, `client_billing(billing_contact_id)` and `(onboarding_opportunity_id)`, `enrollment_jobs(created_by)`, `connect_invites(created_by)`, `notifications(user_id)`.

**EF29 (L): audit text and actor.** l.101: add "action names match `^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$`, ≤100 chars". Service-role code that audits a member's action passes that member as `p_actor`, not null ("System"): T31 `review.replied`, T70 `connection.connected`, T54 back-fill.

**EF30 (L):** T13 l.1257: "may publish" comes from `getClientPowers(clientId).admin` (`load.ts:70`), or `getAgencyRole(client.agency_id)`, never `getAgencyRole()` with no argument.

**EF31 (L):** T8 l.922: `hasCardNumber` reuses `findSensitive` (`sensitive.ts:75`). `CARD_NUMBER` blocks SSNs too.

**EF32 (L):** T17 l.1460/1471: "five" becomes "four" (appointment, b2b, job-estimate, membership). `visit.json` has no card line.

**EF33 (L):** T1 l.449: use `contact.created + contact.tag_added` (`lead.received` arrives in T11).

**EF34 (L):** T2 l.474: `PlaceholderContext` gains `event: Record<string, string>`. `invoice.pay_link` resolves `vars.pay_link ?? invoice.hosted_url` (T24 sets `vars.pay_link`). The "clean template" test keeps a local speed-to-lead copy.

**EF35 (L):** T38 l.2939: credit-repair text per §3. With a Manual default provider, `requestPayment` refuses: "Connect a payment provider to send a payment link."

**EF36 (M): fold `sms_suppressions.lifted_at` into T5.** Gate step 4 skips lifted rows from the start. T28 only writes the column. Why: otherwise T28 must re-create `send_gate`, the most-tested function, from a copy (EF17 risk).

**EF37 (L):** T15 files: add the contact page and `src/components/contact-forms.tsx` for `saveContactTimezone`. Remove `settings/messaging/page.tsx` from the file map (l.357; sending rules live on Connections). `/u/[token]` is `route.ts` (l.354 vs l.2136).

**EF38 (L):** T9 l.984: `Fixture.owner()` moves the aal2-member helper from `tests/integration/vault.test.ts:40` into `db.ts`, so the vitest suite does not import from e2e `users.ts`.

**EF39 (L):** T73 l.1628: `BRANCH_LIMITS = { sets: 10, conditions: 20 }` [A] (filters v2 is not built). l.1665: the agreement test calls `contacts_in_segment` as an aal2 member (the service role has no execute).

**EF40 (L):** T16 l.1422: `workflow_failing` goes after `funding_stuck` in `FLAG_LABELS` (or state the intended slot). `RawHqRow` (`summary.ts:23`) gains the column.

**EF41 (L):** T13 l.1254: `design.spec.ts:424`, not 423. T32 adds "Approvals" to Workspace and lists the same line (5 → 6).

**EF42 (M): T19 vs F Task 35.** Before T19, merge `main` if F has merged. If not, T19 lists the expected conflict in its report. Demo writes that call definers go through the owner's aal2 session (F FC51); direct table inserts may use the service role.

**EF43 (M): content classes on shared templates.** T23 and T30 templates' SMS steps carry a `content_class` where one fits (`appointment_reminders`, `no_show_rebook` → `appointment`; `invoice_chaser` → `status`). `review_request` (marketing) carries none, so gate 2a keeps funding clients on email. The content test asserts it. Why: without one, every funding client's text in an inherited template falls back to email (`SMS_CONTENT_CLASS`), and FR14 expects appointment reminders to text.

**EF44 (L):** T5 l.659: `connection_secret_store/read` are plpgsql, so the `conn_hook_<id>` branch can name `webhook_endpoints` before T11 creates it. Or T11 adds that branch with `create or replace`.

**EF45 (L):** T14/T16 keep one `seedFailedRuns(clientId, workflowId, n)`. T80 uses `createClientAsAdmin` (`users.ts:380`) instead of a new `seedBareClient`.

**EF46 (L):** T25 l.2379: extend `Action` in `src/lib/proposals/build.ts:74` (export it), not `NextStepAction`.

**EF47 (L):** T33 l.2771: `ai_usage` follows client conventions (`created_at`, `updated_at`, `set_updated_at`), as the catalog guard requires. T72's `client_messages` rows are trimmed by `engine_maintenance` at 5 years (all are status-only).

Also apply to the plan header: l.28 (A8) and l.55 ("Before Task 1") follow **EN5**. The branch starts from `0c332b0` + `1bebacf`. F's Task 35 and final-review fixes arrive by merging `main` after F merges. "Merged before Task 1" becomes "present at the base commit". Cross-plan items l.3562–3567: 1 = EN1, 2 = EN4 (EF9), 3 = EN2, 4 = EN3 (EF4). Mark them resolved.

---

## 6. Rulings needed

**R1: Money rule for engine invoices and payments of funding and credit-repair clients.** F's FR3/FR54 hide fee amounts from staff without the money grant. The plan lets every member read `invoices`, `payments`, `payment_summary`, the dashboard "Collected this month" and HQ `collected_month_cents`. Options: (a) for status-only clients, rows readable only through `private.money_client_ids()`, and the cells show "—" for staff without it; (b) FR54 style, rows visible with amounts in a money-ruled side table; (c) as planned (all members). **Default (a):** one helper `private.payment_reader_ids()` = accessible clients minus status-only clients outside `money_client_ids()`. Cost: one helper and one test.

**R2: Task 72's live use.** No F caller sends a template without `{link}`. Options: (a) T72 adds a "Send a status update" action on funding deals (`status_update`, due now), and FR14's appointment reminders go through the shared `appointment_reminders` template with `content_class: "appointment"` (EF43); (b) ship T72 as infrastructure only (breaks rule A2); (c) mint a fresh document link per reminder (changes F, EN1's alternative). **Default (a).**

**R3: Who owns `opportunities.stage_entered_at` and the `apply_pack` copy.** Options: (a) the engine owns the column, the backfill and the keep-trigger (T79). The pipelines plan drops its column add and backfill (l.211–212), and its `deal_stage_rules` stops setting the column, or keeps setting it (harmless). Whichever branch merges second re-copies `apply_pack` from the newest body. (b) Wait for the pipelines upgrade and skip T79 until then. **Default (a)**, written into the pipelines ledger now.

**R4: Migration stamps across parallel branches (staging).** F's late fixes and engine migrations interleave by timestamp. A `db push` to staging after F was pushed refuses older-stamped engine files unless run with `--include-all`. Options: (a) before the engine merges to main, re-stamp (`git mv`) every engine migration older than main's newest, which is allowed because none has reached a shared database, and re-run `db reset` plus the full gate; (b) push with `--include-all`; (c) hold staging pushes. **Default (a)**, with EF17's diff of re-created functions.

**R5: How far EN4 redaction goes.** EN4 names `/d/` only. Options: (a) `/d/` only; (b) `/d/` and `/p/` (proposal tokens follow the same never-stored rule), plus masking SSNs and card numbers in message bodies (F's "never in a normal CRM field" rule, inbound texts included). **Default (b).**

**R6: Shared `review_request` (marketing) for funding clients.** It is installed Off for every pack, funding included, and marketing email to a borrower may need counsel. Options: (a) the funding overlay replaces it by key with nothing (not installed); (b) keep it Off as planned. **Default (b).** Gate 2a already blocks its texts, and it stays Off until an owner turns it on.

**R7: Who sees the Payments and Scoring settings tabs.** Options: Payments owner/admin only, or every member; Scoring every member (staff read rules). **Default:** Payments in the owner/admin bracket (it sets the default provider, and EF21's count follows), and Scoring visible to every member.

---

## 7. Top 5 risks

1. **Parallel-branch drift.** F's final fixes, the pipelines upgrade and the engine each re-create `apply_pack`, `import_contacts` and `agency_hq_summary`, and two of them add `stage_entered_at`. If nobody re-copies at merge and re-stamps migrations (EF16, EF17, R3, R4), the result is a silently lost fix or a failed staging push.
2. **F's guards firing inside engine transactions.** CR024 and CR033 in `payment_record` and `stage_move`, and CR020 in webhook intake. Payments for funding deals roll back and are lost after the provider stops retrying, and leads loop on 500s (EF5, EF6, EF19).
3. **Funding and credit messaging correctness.** Claims checks on rendered text, missing content classes, T72 with no live caller, and link-token storage (EF7, EF8, EF9, EF43, R2). Mistakes here reach borrowers under F's compliance rules.
4. **Ports and base URL.** Task 0 is still NEEDS_CONTEXT. Any literal 3000 or 4599 hits the funding app. Links, webhook addresses and OAuth redirects need `APP_URL`, which does not exist yet (EF14, EF15).
5. **Size and outside dependencies.** 82 tasks, with roughly 40 connectors gated on Renan's accounts, approvals and Verify-first checks. Credit-repair stubs (PY002 always refusing) must be revisited when credit repair resumes, or credit-repair billing stays off.

---

## Applied (plan at `feat/automation-engine`, after the preflight commit)

All 47 amendments and the rulings EN5–EN16 are folded into the plan's task text. The index block "## Amendments 2026-10-10 (preflight)" is at plan lines 53–115. The numbers below are the plan lines that now carry each item, outside that index. The task order is unchanged, so the Execution line keeps its order and changes only its wording (EN6).

| Item | Plan line(s) now |
|---|---|
| EF1 CR007 | 120, 169, 656, 669–670, 1258, 1368, 1935, 1991, 2200, 2428, 2545, 2709, 3651, 3701 |
| EF2 credit repair hold | 27, 121, 2373, 2384, 2387, 2398–2399, 2417, 2422, 3036, 3140, 3150, 3649 (marked in place at Task 24 l.2373 and Task 41 l.3140) |
| EF3 `CREDIT_REPAIR_PROVIDERS` | 27, 121, 2381, 2384, 2439, 3150 |
| EF4 Stripe off for funding | 27, 185, 2386, 2396, 2435, 2497, 2500, 3649 |
| EF5 `payment_record` vs funding deals | 185, 2389, 2425, 2444, 3649 |
| EF6 refusals mapped | 169, 925, 929, 949, 1079, 1124, 1662 |
| EF7 authored-text claims | 172, 995–996, 1077, 1125, 3035, 3062–3063, 3093, 3097, 3628 |
| EF8 Task 72 live use | 3049 |
| EF9 redaction trigger | 727, 805 |
| EF10 back-dated clients | 157, 604, 617, 752, 801 |
| EF11 guards | 158, 602, 750, 1271, 1958, 2453, 2570, 2931, 3101 |
| EF12 definers | 155, 826, 910 |
| EF13 ruling 53 / allow-list | 160, 1156, 2155, 2381, 2453, 2591, 2641, 2822, 3036, 3373 |
| EF14 `appUrl` | 164, 423, 1191, 1449, 1456, 2155, 2179, 2230, 2536, 2591, 2996, 3146, 3221, 3602 |
| EF15 parallel run | 18, 163, 1152, 1178, 2153, 2167, 2519, 2666 |
| EF16 pipelines overlap | 1555, 2033 |
| EF17 newest body | 119, 127, 829, 1504, 1555, 2381, 2900, 3062, 3473 |
| EF18 record waits | 1074, 2276, 2381 |
| EF19 intake strip | 165, 1206, 1224, 1253, 2156, 2615 |
| EF20 timeline | 2223, 2234, 2254 |
| EF21 settings tabs | 1450, 2381, 2892 |
| EF22 `key` grant | 594, 2083 |
| EF23 notification guards | 2779 |
| EF24 digest phone | 2791, 2795 |
| EF25 Review Focus names | 185 |
| EF26 Task 4 roles | 674 |
| EF27 Task 5 helpers | 752 |
| EF28 FK indexes | 156, 602, 728, 1958, 2236, 2387, 2472, 2530, 2640, 2737 |
| EF29 audit rule / actor | 171, 2675, 2822, 3373 |
| EF30 `getClientPowers` | 1338 |
| EF31 `findSensitive` | 998 |
| EF32 four card lines | 1543 |
| EF33 Task 1 test | 520 |
| EF34 `PlaceholderContext` | 545, 2397 |
| EF35 Task 38 refusals | 3036 |
| EF36 `lifted_at` in Task 5 | 730, 742, 2613 |
| EF37 file map / Task 15 files | 422–425, 1450 |
| EF38 `Fixture.owner` | 1060 |
| EF39 Task 73 | 1711, 1748 |
| EF40 flag order | 1505 |
| EF41 Workspace count | 1335, 2838 |
| EF42 Task 19 merge | 119, 2124 |
| EF43 content classes | 2355, 2361, 2795 |
| EF44 plpgsql secrets | 731 |
| EF45 test helpers | 1440, 1507, 2075 |
| EF46 `Action` type | 2476 |
| EF47 conventions / trim | 2868, 3058 |
| EN5 | 28, 119, 2124 |
| EN6 | 18, 128, 163, 1152, 1178, 2153, 2167, 2519, 2666 |
| EN7 | see EF2 |
| EN8 | 923 |
| EN9 | 18 |
| EN10 | 166, 2384–2385, 2392, 2400, 2427, 3649 |
| EN11 | 2355, 3049, 3052–3053, 3095, 3650 |
| EN12 | 1555, 2033, 3665; carry in `.superpowers/sdd/pipelines-carries.md` |
| EN13 | 128 |
| EN14 | 727, 805, 2615, 3664, 3669 |
| EN15 | 2357, 2795 |
| EN16 | 2381, 2400, 2892 |

Cross-plan items for a ruling (plan l.3667–3669): marked resolved by EN1–EN4.
