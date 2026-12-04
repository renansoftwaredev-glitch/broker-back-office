begin;
create extension if not exists pgtap with schema extensions;
select plan(35);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration
-- runs, manual use). Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back.
-- The delete sits in a guard block that refuses to run outside this file's transaction: statement_timestamp() equals
-- transaction_timestamp() for a statement that is not inside a transaction (autocommit) and for a file sent as one message.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Fixtures (superuser; rolled back at the end). Two clients, each with a
-- contact, a pipeline with one stage, and a deal linked to its contact.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name) select a.id, v.n from agencies a, (values ('A'), ('B')) v (n) where a.name = 'agency-1';
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales ' || name from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into contacts (client_id, first_name) select id, 'c' || name from clients;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, status)
  select p.client_id, p.id, s.id, c.id, 'deal-of-' || c.first_name, 'open'
  from pipelines p
  join pipeline_stages s on s.pipeline_id = p.id
  join contacts c on c.client_id = p.client_id;
insert into tasks (client_id, contact_id, title) select client_id, id, 'task' from contacts;
insert into activities (client_id, contact_id, type) select client_id, id, 'note' from contacts;
insert into consents (client_id, contact_id, channel, purpose, status)
  select client_id, id, 'sms', 'marketing', 'granted' from contacts;
insert into readiness_inputs (client_id, contact_id) select client_id, id from contacts;

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'B') as b,
  (select id from contacts where first_name = 'cA') as ca,
  (select id from contacts where first_name = 'cB') as cb,
  (select id from pipelines where name = 'Sales A') as pa,
  (select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.name = 'Sales A') as sa,
  (select id from pipelines where name = 'Sales B') as pb,
  (select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.name = 'Sales B') as sb;

-- Tenant-safe foreign keys
select throws_ok(
  $$insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, status)
    select a, pa, sa, cb, 'x', 'open' from fx$$,
  '23503', null, 'cannot link a deal to another client''s contact');
select throws_ok(
  $$insert into opportunities (client_id, pipeline_id, stage_id, name, status)
    select a, pa, sb, 'x', 'open' from fx$$,
  '23503', null, 'stage must belong to the pipeline');
select throws_ok(
  $$insert into opportunities (client_id, pipeline_id, stage_id, name, status)
    select a, pb, sb, 'x', 'open' from fx$$,
  '23503', null, 'pipeline must belong to the client');
select throws_ok(
  $$insert into opportunities (client_id, pipeline_id, stage_id, name, status)
    select a, pa, sa, 'x', 'bogus' from fx$$,
  '23514', null, 'deal status must be open, won or lost');

-- Readiness inputs (Funding Task 15): one row per contact of the same client, at most 20 KB, no sensitive number
select throws_ok(
  $$insert into readiness_inputs (client_id, contact_id) select a, cb from fx$$,
  '23503', null, 'readiness inputs cannot name another client''s contact');
select throws_ok(
  $$insert into readiness_inputs (client_id, contact_id) select a, ca from fx$$,
  '23505', null, 'one readiness row per contact');
select throws_ok(
  $$update readiness_inputs set inputs = jsonb_build_object('note', repeat('x', 20480)) where contact_id = (select cb from fx)$$,
  '23514', null, 'readiness inputs are at most 20 KB');
select throws_ok(
  $$update readiness_inputs set inputs = '{"personal": {"score": {"value": {"score": 700, "bureau": "SSN 123-45-6789", "model": "x"}, "as_of": "2026-10-01"}}}'
    where contact_id = (select cb from fx)$$,
  'CR020', null, 'an SSN typed into the readiness inputs is refused');

-- Registrations (Funding Task 17): the vault document of a registration is the same client's
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select b, 'broker_file', 'broker-file-1.pdf', 'application/pdf', 1, 'stored', 'staff', b || '/' || gen_random_uuid() from fx;
select throws_ok(
  $$insert into registrations (client_id, state, kind, status, vault_document_id)
    select a, 'MO', 'commercial_broker', 'active', (select id from vault_documents where client_id = fx.b) from fx$$,
  '23503', null, 'a registration cannot point at another client''s vault document');

-- Broker profile (Funding Task 18): EIN, owner date of birth and SSN are vault values (contact_id null), never a column
select is((select array[count(*) filter (where column_name ~ '(ein|ssn|birth)'), least(count(*), 1)]
           from information_schema.columns where table_schema = 'public' and table_name = 'broker_profiles'),
  array[0, 1]::bigint[], 'the broker profile has no EIN, SSN or birth date column');

-- Contact delete: deals are unlinked, dependants cascade
select lives_ok($$delete from contacts where id = (select ca from fx)$$, 'contact delete works');
select is((select client_id from opportunities where name = 'deal-of-cA'), (select a from fx), 'deal keeps client_id after contact delete');
select is((select contact_id from opportunities where name = 'deal-of-cA'), null, 'deal is unlinked');
select is(
  (select (select count(*) from tasks where client_id = (select a from fx))
        + (select count(*) from activities where client_id = (select a from fx))
        + (select count(*) from consents where client_id = (select a from fx))),
  0::bigint, 'tasks, activities and consents cascade on contact delete');
select is((select count(*) from readiness_inputs where client_id = (select a from fx)), 0::bigint, 'readiness inputs cascade on contact delete');

-- Client delete removes everything (used to roll back a failed client setup)
select lives_ok($$delete from clients where id = (select b from fx)$$, 'client delete cascades through deals, contacts and pipelines');
select is((select count(*) from contacts where client_id = (select b from fx)), 0::bigint, 'client delete leaves no contacts behind');

-- Uniqueness rules
select throws_ok(
  $$insert into pipelines (client_id, key, name) select a, 'sales', 'dup' from fx$$,
  '23505', null, 'pipeline key is unique per client');
select lives_ok(
  $$insert into sync_jobs (client_id, direction, mode, status) select a, 'export', 'full', 'queued' from fx$$,
  'first sync job for a client is accepted');
select throws_ok(
  $$insert into sync_jobs (client_id, direction, mode, status) select a, 'import', 'full', 'running' from fx$$,
  '23505', null, 'one active sync job per client');
select lives_ok(
  $$insert into sync_jobs (client_id, direction, mode, status) select a, 'import', 'full', 'done' from fx$$,
  'finished sync jobs do not count as active');
select throws_ok(
  $$insert into contacts (client_id, first_name, phone) select a, 'p', '555-1234' from fx$$,
  '23514', null, 'phone must be E.164');

-- updated_at trigger
select lives_ok(
  $$insert into agencies (name, updated_at) values ('old', '2000-01-01')$$, 'insert with old updated_at');
update agencies set name = 'new' where name = 'old';
select ok((select updated_at > '2000-01-01' from agencies where name = 'new'), 'updated_at is maintained by trigger');

-- The demo flag defaults to false (only the demo script sets it)
select is((select is_demo from agencies where name = 'new'), false, 'a new agency is not a demo');

-- Catalog guards over every public table
select is(
  (select count(*) from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity),
  0::bigint, 'RLS is enabled on every public table');
select is(
  (select count(*) from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
     and (not exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'set_updated_at' and not t.tgisinternal)
       or (select count(*) from pg_attribute a where a.attrelid = c.oid and a.attname in ('created_at', 'updated_at') and not a.attisdropped) <> 2)),
  0::bigint, 'every public table has created_at, updated_at and the updated_at trigger');
select is(
  (select count(*) from pg_constraint k
   where k.contype = 'f' and k.connamespace = 'public'::regnamespace
     and not exists (select 1 from pg_index i where i.indrelid = k.conrelid
                       and (i.indkey::smallint[])[0:cardinality(k.conkey) - 1] @> k.conkey)),
  0::bigint, 'every foreign key is covered by an index');
select is(
  (select count(*) from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
     and (select coalesce(string_agg(g.rolname || ':' || x.privilege_type, ',' order by g.rolname, x.privilege_type), '')
          from aclexplode(c.relacl) x join pg_roles g on g.oid = x.grantee
          where g.rolname in ('anon', 'authenticated', 'service_role'))
         <> case
              when c.relname in ('audit_log', 'vault_access_log', 'signing_events',
                                 'receptionist_settings', -- RXa-1 fix m8: written by definers only, the service role included
                                 'receptionist_knowledge', -- RXc-1: written by its definers only, the service role included
                                 'receptionist_gaps', -- RXc-2: written by its definers only, the service role included
                                 'number_port_steps', -- RXd-4: written by its definers only, the service role included
                                 'business_audit_interviews', -- AR-1: written by its definers only, the service role included
                                 'demo_prospects', -- DS-2: written by demo_prospect_save and demo_prospect_live only, the service role included
                                 'statement_reads', 'statement_periods', 'statement_flags', 'statement_figures', -- F1-3b: written by the reader's definers only, the service role included
                                 'grant_workspaces', 'grant_workspace_staff', -- grants Task 1: written by the grant_workspace_* functions only, the service role included
                                 'grant_documents', 'grant_settings', -- grants Task 2: written by the grant_document_* functions and grant_settings_save only, the service role included
                                 'grant_facts', -- grants Task 3: written by the grant_fact_* and grant_facts_* functions only, the service role included
                                 'grant_retention_policies', 'grant_retention_assignments', -- grants Task 4: written by the grant_retention_* functions only, the service role included
                                 'grant_ai_runs', -- grants Task 7: written by grant_ai_run_add and grant_facts_save_extracted only, the service role included
                                 'grant_research_runs', -- grants P3 Task 21: written by grant_research_run_add only, the service role included
                                 'grant_opportunities', 'grant_opportunity_changes', 'grant_requirements', 'grant_requirement_reviews', -- grants Task 13: written by grant_opportunity_upsert and the agency's grant_opportunity_* and grant_requirement_* functions only, the service role included
                                 'grant_funders', 'grant_funder_codes', -- grants P3 Task 4: written by grant_funder_upsert and grant_funder_code_set only
                                 'grant_knowledge_items', 'grant_knowledge_versions', 'grant_knowledge_sections', -- grants P3 Task 5: written by the grant_knowledge_* functions only
                                 'grant_awards', 'grant_award_links', 'grant_award_listings', -- grants P3 Task 10: written by the grant_award_* functions only
                                 'grant_ai_use_rules', -- grants P3 Task 15: written by the grant_ai_rule_* functions only; nothing deletes a rule
                                 'grant_funder_profiles', 'grant_profile_items', 'grant_profile_reviews', -- grants P3 Task 22: written by grant_profile_save and the grant_profile_* functions only
                                 'grant_strategy_briefs', 'grant_brief_claims', 'grant_brief_claim_refs', -- grants P3 Task 29: written by the grant_brief_* functions only, the service role included
                                 'grant_assessments', -- grants P3 Task 31: written by grant_assessment_save only, the service role included
                                 'grant_step_signoffs', -- grants P3 Task 33: written by grant_signoff_add only, the service role included
                                 'grant_document_consents', -- grants P3 Task 39: written by grant_consent_record and grant_consent_revoke only, the service role included
                                 'grant_service_disclosures', -- grants P3 Task 47: written by grant_disclosure_record and grant_disclosure_review only, the service role included
                                 'grant_program_details', 'grant_program_candidates', 'grant_program_verifications', -- grants P3 Task 43a: written by the grant_program_* functions only, the service role included
                                 'grant_watched_pages', 'grant_source_checks', -- grants P3 Task 49: written by grant_watched_page_add and grant_source_check_save only, the service role included
                                 'grant_applications', 'grant_application_events', 'grant_eligibility_checks', 'grant_eligibility_findings', -- grants Task 20: written by grant_application_start, grant_application_withdraw and grant_check_save only, the service role included
                                 'grant_writing_runs', -- Phase 4 Task 1: written by grant_writing_run_add only, the service role included
                                 'grant_writer_inputs', 'grant_writer_refs', -- Phase 4 Task 3: written by grant_writer_input_seed and grant_writer_input_take only, the service role included
                                 'grant_proposals', -- Phase 4 Task 4: written by grant_writing_start only, the service role included
                                 'grant_proposal_sections', -- Phase 4 Task 6: written by the grant_plan_* functions only, the service role included
                                 'grant_section_versions', 'grant_section_cites', 'grant_writer_requests', -- Phase 4 Task 9: written by grant_section_version_save and the grant_writer_request_* functions only, the service role included
                                 'grant_budgets', 'grant_budget_lines', 'grant_budget_links', -- Phase 4 Task 14: written by the grant_budget_* functions only, the service role included
                                 'grant_reviews', 'grant_review_criteria', 'grant_review_findings', -- Phase 4 Task 17: written by the grant_review_* and grant_finding_* functions only, the service role included
                                 'grant_exports', -- Phase 4 Task 22: written by grant_export_create and grant_export_store only, the service role included
                                 'grant_writer_signoffs', -- Phase 4 Task 23: written by grant_writer_signoff_add and grant_writing_stage_move only, the service role included
                                 'funding_watches', -- F2-E: written by the watch's trigger and definers only, the service role included
                                 'client_ai_off', 'ai_runs', -- AIO-1: the AI switch and the run ledger, written by their definers only, the service role included
                                 'client_ai_jobs_off', -- AIO-1 fix round 1, item 12: the job switches, written by ai_job_set only, the service role included
                                 'ai_rules', -- AIO-1 B2: the standing rules, written by ai_rule_add and ai_rule_change only, the service role included
                                 -- Phase 5
                                 'grant_milestones', -- Task 2: written by grant_milestone_add and grant_milestone_plan only, the service role included
                                 'grant_package_items', -- Task 3: written by the grant_package_* functions only, the service role included
                                 'grant_application_versions', -- Task 4: written by the grant_version_* functions only, the service role included
                                 'grant_client_approvals', -- Task 7: written by grant_client_approval_record and _revoke only, the service role included
                                 'grant_approval_requests', -- Task 8 fix round 1: written by grant_approval_request_link only, the service role included
                                 'grant_submissions', 'grant_funder_events', -- Task 9: written by grant_submission_record and grant_funder_event_record only, the service role included
                                 'grant_outcomes', 'grant_closeouts') -- Task 10: written by grant_outcome_record and grant_closeout_record only, the service role included
                then 'authenticated:SELECT,service_role:SELECT'
              when c.relname = 'grant_sources' -- grants Task 13: read by owners and admins; the sync updates its state (Phase 3 Task 3: through column
                then 'authenticated:SELECT,service_role:SELECT' -- grants), and only grant_source_register and grant_source_approve write the rest
              when c.relname in ('receptionist_sessions', -- RXa-1 fix m8: members read every column but key_sha256, turns and caller_sha256
                                 'vault_value_reviews') -- F1-2a: members read every column but the sealed ones (C1, §13.4)
                then 'service_role:SELECT'                -- (column grants); only definers write it, the service role included
              when c.relname in ('authorizations', 'enrollment_events') then 'authenticated:SELECT,service_role:INSERT,service_role:SELECT'
              when c.relname = 'authorization_texts' then 'authenticated:INSERT,authenticated:SELECT,service_role:INSERT,service_role:SELECT'
              when c.relname in ('agencies', 'agency_members', 'packs', 'ghl_connections', 'sync_errors', 'sync_map', 'client_assignments', 'client_grants',
                                 'vault_documents', 'vault_values', 'submissions', 'deal_fees', 'commissions', 'commission_events', 'client_fee_defaults',
                                 'client_plans', 'usage_counters', 'workflows', 'workflow_folders', 'workflow_versions', 'enrollments', 'step_runs',
                                 'messaging_settings', 'enrollment_jobs', 'phone_numbers', 'contact_dnd', 'a2p_registrations', 'notifications', 'calls', 'call_transcripts',
                                 'payment_settings', 'invoices', 'payments', 'review_locations', 'reviews', 'review_settings', 'ai_usage',
                                 'client_messages', 'app_errors', 'health_problems', 'partner_programs', 'partners', 'partner_users', 'partner_applications', 'partner_uploads', 'referrals',
                                 'commission_rules', 'commission_lines', 'payouts', 'signing_bulk_sends', 'signing_bulk_items', 'contact_scores', 'score_events',
                                 'connect_invites', 'coupons', 'coupon_redemptions', 'recurring_invoices', 'subscriptions',
                                 'conversation_notes', 'client_business_hours', 'client_ai_replies', 'conversation_suggestions',
                                 'services', 'availability_schedules', 'availability_rules', 'availability_overrides', 'calendars', 'calendar_members',
                                 'calendar_busy', -- Task R5b-1: written by the service role only
                                 'calendar_groups', -- Task R5c-1: written by calendar_group_save and calendar_group_delete only
                                 'person_google', -- Task R5c-3: a person's own Google, written by the service role only
                                 'business_audits', 'business_audit_checks', 'business_audit_evidence', 'business_audit_findings', 'business_audit_tests',
                                 'business_audit_observations', 'business_audit_optouts', 'business_audit_usage',
                                 'outbound_runs', 'outbound_leads', 'lead_facts', 'lead_signals', 'outbound_seen', -- R6a-1: the lead engine's definers write
                                 'outreach_checks', 'linkedin_notes', -- R6b-1, R6b-4: written by definers and the service role only
                                 'sender_domains', 'sender_mailboxes', -- R6c-2: written by the sender_* functions and the service role only
                                 'seed_tests', 'postmaster_entries', 'outreach_gates', 'outreach_source_stops', -- R6c-4: written by their definers and the health and gates jobs only
                                 'outreach_suggestions', -- R6e-1: written by the grading job and outreach_suggestion_decide only
                                 'booking_payments', -- R5d-1: a paid booking's deposit, written by its definers and the service role only
                                 'appointment_series', -- R5d-2: a repeating booking's rule, written by its definers only
                                 'appointment_statuses', -- R5d-4: a client's own statuses and names, written by its definers only
                                 'appointments') -- R5a-3 (C181, fix round 1 I1): members change appointments only through the calendar functions
                then 'authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE'
              when c.relname = 'grant_research_cache' then '' -- grants P3 Task 21: no privilege for any role; grant_research_cache_get and _put reach it
              when c.relname in ('partner_login_links', 'partner_sessions', 'partner_sign_in_tries', 'partner_notices',
                                 'grant_jobs', -- grants Task 5: the job queue, the service role's only (members read codes through grant_job_status)
                                 'grant_brief_build_inputs') -- grants P3 FR-2 L-6: a building brief's copy of its inputs, the service role's only
                then 'service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE'
              when c.relname in ('signing_requests', 'signing_signers') then 'authenticated:SELECT,service_role:INSERT,service_role:SELECT,service_role:UPDATE'
              when c.relname in ('sync_jobs', 'proposal_versions', 'consents', 'signing_written_files')
                then 'authenticated:INSERT,authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE'
              when c.relname in ('client_billing', 'agency_offer', 'proposals', 'offers')
                then 'authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE'
              when c.relname = 'clients' -- QF-3 SA5 and fix round 1 (I2): members insert and update only through column grants (never the pack)
                then 'authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE'
              when c.relname in ('document_links', 'document_requests')
                then 'authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:INSERT,service_role:SELECT,service_role:UPDATE'
              when c.relname = 'tradeline_reports'
                then 'authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE'
              when c.relname = 'webhook_endpoints'
                then 'authenticated:DELETE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE'
              when c.relname in ('registrations', 'conversation_stars', 'snippets', 'user_call_settings', 'user_alert_settings',
                                 'appointment_lists') -- R5d-4: a person's own saved lists, never in another's name; Task 92-9: members write through column grants, never who marked a deadline done or when; R4a-1: a star's conversation only, never its user; R4a-2: never who made a saved reply; R4b-1: a person's own call settings, never their dates; R5a-1 (review m4): an appointment's form columns and status only, calendar bookings through their functions
                then 'authenticated:DELETE,authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE'
              when c.relname in ('connections', -- Task 92-1 fix round 1: members read every column but hook_key (column grants)
                                 'signing_copies', -- ES-2a (item 10): members read every column but token_hash (column grants); definers write
                                 'messages', 'conversations', -- C600: members read every column but subject and body, and preview (column grants)
                                 'scheduled_messages') -- AIO-1 C610: members read every column but subject, body and amounts_kept (column grants)
                then 'service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE'
              else 'authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE'
            end),
  0::bigint, 'grant matrix: audit_log, vault_access_log and signing_events select-only for authenticated and service_role (append-only); authorizations and enrollment_events append-only (service_role inserts) and authorization_texts insert-only (published versions never change); otherwise service_role full; authenticated read-only on tenancy and system tables, client_assignments, client_grants, vault_documents, vault_values, submissions, deal_fees, commissions, commission_events, client_fee_defaults, client_plans, usage_counters, workflow_versions, enrollments, step_runs, enrollment_jobs, phone_numbers, contact_dnd, calls, call_transcripts, invoices, payments, review_locations, reviews, review_settings, client_messages, app_errors, health_problems, partner_programs, partners, partner_users, partner_applications, partner_uploads, referrals, commission_rules, commission_lines, payouts, signing_bulk_sends, signing_bulk_items, contact_scores, score_events, connect_invites, coupon_redemptions, recurring_invoices, subscriptions, conversation_notes, client_business_hours, client_ai_replies, conversation_suggestions, the calendars tables (services, availability_schedules, availability_rules, availability_overrides, calendars, calendar_members, calendar_busy, calendar_groups, person_google, booking_payments, appointment_series, appointment_statuses, appointments) and the audit tables (business_audits and its checks, evidence, findings, tests, observations, opt-outs and Google usage) and the lead engine tables (outbound_runs, outbound_leads, lead_facts, lead_signals, outbound_seen, outreach_checks, linkedin_notes, sender_domains, sender_mailboxes) (written by definer functions, the engine and server code); partner_login_links, partner_sessions and partner_sign_in_tries the service role''s only (Task 94a); signing_requests and signing_signers read by members, never deleted by the service role, and workflows, workflow_folders, messaging_settings, a2p_registrations, notifications, payment_settings and coupons (members write only through column grants), select and insert on sync_jobs, proposal_versions and consents (append-only for members, EN31), select, insert and update on client_billing, agency_offer, proposals and offers, select on clients with inserts and updates through column grants (QF-3 SA5; no member deletes a client row, EN101), and on document_links and document_requests (which not even the service role deletes); tradeline_reports never updated by members (a report is removed and recorded again); webhook_endpoints read (every column but url, EN59) and deleted by members, who edit only through column grants and create through webhook_endpoint_create; connections read by members on every column but hook_key (Task 92), written by server code; registrations read and deleted by members, who write them through column grants that leave out done_by and done_at (Task 92-9), and conversation_stars too (a star''s conversation only, R4a-1), and snippets (never who made one, R4a-2), and user_call_settings (a person''s own row, R4b-1) and user_alert_settings (a person''s own row, never their checked cell, R5c-4), and appointment_lists (a person''s own saved lists, R5d-4); appointments read-only for members (R5a-3: written through the calendar functions); receptionist_settings, receptionist_knowledge, receptionist_gaps, number_port_steps, business_audit_interviews and the four statement reader tables, funding_watches, client_ai_off, ai_runs, client_ai_jobs_off and ai_rules select-only for authenticated and service_role (RXc-1, RXc-2, RXd-4, AR-1, F1-3b, AIO-1: only their definers write them), and receptionist_sessions read by members on every column but key_sha256, turns and caller_sha256 and select-only for service_role (RXa-1: only definers write them), and vault_value_reviews too on every column but ciphertext, wrapped_key and kek_version (F1-2a); signing_copies read by members on every column but token_hash, written by its definers and the service role (ES-2a); messages read by members on every column but subject and body and conversations on every column but preview, their words through message_texts and conversation_previews (C600), and scheduled_messages likewise through scheduled_message_texts (C610); anon nothing');
select is(
  (select has_schema_privilege('anon', 'private', 'usage') or has_schema_privilege('authenticated', 'private', 'usage')),
  false, 'private schema is closed to API roles');

-- Documents & Contracts, several signers (engine Task 85a): the signer's new columns, a waiting signer has no link yet, and the new statuses
select is(
  (select array_agg(column_name::text order by column_name) from information_schema.columns
   where table_schema = 'public' and table_name = 'signing_signers'
     and column_name in ('role', 'contact_id', 'user_id', 'declined_reason', 'in_person_token_hash', 'in_person_expires_at', 'in_person_host', 'signature_document_id')),
  array['contact_id', 'declined_reason', 'in_person_expires_at', 'in_person_host', 'in_person_token_hash', 'role', 'signature_document_id', 'user_id'],
  'signing_signers has the columns of several signers, in-person signing and a kept drawing');
select is(
  (select string_agg(table_name || '.' || column_name || ':' || is_nullable, ',' order by table_name, column_name) from information_schema.columns
   where table_schema = 'public' and ((table_name = 'signing_signers' and column_name in ('token_hash', 'expires_at'))
                                      or (table_name = 'signing_requests' and column_name in ('voided_reason', 'expires_in_days')))),
  'signing_requests.expires_in_days:NO,signing_requests.voided_reason:YES,signing_signers.expires_at:YES,signing_signers.token_hash:YES',
  'a waiting signer has no link yet (null), and a request keeps its link length');
select is(
  (select string_agg(conname, ',' order by conname) from pg_constraint
   where (conname = 'signing_signers_position_check' and pg_get_constraintdef(oid) like '%<= 10%')
      or (conname = 'signing_signers_status_check' and pg_get_constraintdef(oid) like '%waiting%')
      or (conname = 'signing_requests_status_check' and pg_get_constraintdef(oid) like '%partly_signed%')
      or conname = 'signing_signers_client_id_request_id_position_key'),
  'signing_requests_status_check,signing_signers_client_id_request_id_position_key,signing_signers_position_check,signing_signers_status_check',
  'positions 1 to 10, one per request, and the new statuses');

-- Grants work for identity columns (a throwaway policy lets the insert through; the real policies are tested in rls.test.sql)
create policy tmp_all on locations for all to authenticated using (true) with check (true);
grant select on fx to authenticated;
set local role authenticated;
select lives_ok($$insert into locations (client_id, name) select a, 'via-authenticated' from fx$$, 'authenticated can insert into an identity table');
reset role;
set local role anon;
select throws_ok($$select count(*) from agencies$$, '42501', null, 'anon cannot read public tables');
reset role;

select * from finish();
rollback;
