begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(77);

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

-- Fixtures (superuser; rolled back at the end). Two agencies, one client each (A and C),
-- one row in every public table per client, two packs.
-- M  = owner of agency 1 (owns client A)   S = staff of agency 1, assigned to A   D = admin of agency 1
-- G  = staff of agency 1, assigned to A, with the money grant on A (the client_grants fixture; S stays grant-free)
-- M2 = owner of agency 2 (owns client C)
-- O  = outsider, member of no agency
-- Every public table needs a fixture row so the "member sees every table" check is a real positive control.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name) select id, case name when 'agency-1' then 'A' else 'C' end from agencies where name in ('agency-1', 'agency-2');
insert into locations (client_id, name) select id, 'loc' from clients;
insert into companies (client_id, name) select id, 'co' from clients;
insert into contacts (client_id, first_name, updated_at) select id, 'c' || name, '2000-01-01' from clients;
insert into field_definitions (client_id, object, key, label, type) select id, 'contact', 'k', 'K', 'text' from clients;
insert into segments (client_id, name) select id, 'seg' from clients;
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, c.id, 'deal'
  from pipelines p
  join pipeline_stages s on s.pipeline_id = p.id
  join contacts c on c.client_id = p.client_id;
insert into tasks (client_id, contact_id, title) select client_id, id, 'task' from contacts;
insert into activities (client_id, contact_id, type) select client_id, id, 'note' from contacts;
insert into consents (client_id, contact_id, channel, purpose, status)
  select client_id, id, 'sms', 'marketing', 'granted' from contacts;
insert into packs (key, version, archetype, name, definition) values ('p1', 1, 'a', 'P1', '{}'), ('p2', 1, 'a', 'P2', '{}');
insert into ghl_connections (client_id, ghl_location_id) select id, 'loc-' || name from clients;
-- 'done', so a member can still enqueue a new job without hitting the one-active-job index
insert into sync_jobs (client_id, direction, mode, status) select id, 'export', 'full', 'done' from clients;
insert into sync_errors (client_id, job_id, record_type, message) select client_id, id, 'contact', 'boom' from sync_jobs;
insert into sync_map (client_id, record_type, local_id, ghl_id) select id, 'contact', 1, 'g' || name from clients;
insert into client_billing (client_id) select id from clients;
insert into agency_offer (agency_id) select id from agencies;
insert into proposals (client_id, opportunity_id) select client_id, id from opportunities;
insert into proposal_versions (proposal_id, client_id, version, content, valid_until) select id, client_id, 1, '{"v":1}', current_date from proposals;
-- S and G are staff and reach only the clients assigned to them: A
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, u.u::uuid from clients, (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) u (u)
  where name = 'A';
-- G holds the money grant on A (written by grant_set only; superuser here)
insert into client_grants (client_id, user_id, kind) select id, '66666666-6666-6666-6666-666666666666', 'money' from clients where name = 'A';
-- written by definer functions and triggers only (the clients inserts above already wrote client.created rows; this one is explicit)
insert into audit_log (agency_id, client_id, action) select agency_id, id, 'client.updated' from clients where name = 'A';
-- the vault (written by definer functions only): a document and a value per client, and an access log row
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select id, 'bank_statement', 'bank-statement-1.pdf', 'application/pdf', 1, 'stored', 'staff', id || '/' || gen_random_uuid() from clients;
insert into vault_values (client_id, contact_id, kind, last4) select client_id, id, 'ssn', '6789' from contacts;
-- Task F1-2a: a number given on the portal, waiting for review (C1)
insert into vault_value_reviews (client_id, contact_id, kind, last4, ciphertext, wrapped_key, kek_version) select client_id, id, 'ssn', '1234', '', '', 'v1' from contacts;
insert into vault_access_log (client_id, item_kind, item_id, action) select client_id, 'document', id, 'upload' from vault_documents;
-- Task F1-3b: the bank-statement reader (written by its definers only): a read of each client's statement, its period, a flag and a
-- confirmed number
insert into statement_reads (client_id, opportunity_id, vault_document_id)
  select d.client_id, (select o.id from opportunities o where o.client_id = d.client_id order by o.id limit 1), d.id from vault_documents d;
insert into statement_periods (client_id, read_id, opportunity_id, period_start, period_end)
  select client_id, id, opportunity_id, '2026-08-01', '2026-08-31' from statement_reads;
insert into statement_flags (client_id, read_id, kind, detail) select client_id, id, 'tiny_text', 'Very small text on page 1.' from statement_reads;
insert into statement_figures (client_id, opportunity_id, key, value, corrected) select client_id, opportunity_id, 'nsfs_90d', 0, false from statement_reads;
-- consent records (published by owners; authorizations written by definer functions only): a text, then an authorization under it
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select id, 'data_sharing', 'Sharing', 'Text', sha256('Text'::bytea), '11111111-1111-1111-1111-111111111111' from clients;
insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status)
  select t.client_id, c.id, t.kind, t.id, t.body_sha256, 'granted' from authorization_texts t join contacts c on c.client_id = t.client_id;
-- document links (made by members; the service-role link functions record uploads and authorizations): a link per contact, and a
-- requested document
insert into document_links (client_id, contact_id, token_hash, expires_at)
  select client_id, id, sha256(convert_to('rls-' || id, 'UTF8')), now() + interval '14 days' from contacts;
insert into document_requests (client_id, link_id, kind, position, title, class)
  select client_id, id, 'document', 1, 'Bank statements', 'bank_statement' from document_links;
-- business credit: a tradeline per deal (not approved, so no file-check task), and a verified report of it
insert into tradelines (client_id, opportunity_id, vendor, type) select client_id, id, 'Uline', 'net_terms' from opportunities;
insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on, source_note) select client_id, id, 'dnb', current_date, 'D&B file' from tradelines;
-- the readiness checklist's inputs: one dated row per contact
insert into readiness_inputs (client_id, contact_id, inputs)
  select client_id, id, '{"business": {"ein": {"value": true, "as_of": "2026-10-01"}}}' from contacts;
-- state rules and the incident register belong to the agency (agency 1 here); registrations to a client
insert into state_rules (agency_id, state, law, products, broker_registration, source_url, last_verified_on)
  select id, 'LA', 'R.S. 9:3137.10', '{sales_based}', false, 'https://www.legis.la.gov/Legis/ViewDocument.aspx?d=1425126', '2026-10-08' from agencies where name = 'agency-1';
insert into security_incidents (agency_id, discovered_on, summary) select id, '2026-10-01', 'incident' from agencies where name = 'agency-1';
insert into registrations (client_id, state, kind, status) select id, 'MO', 'commercial_broker', 'active' from clients;
-- lenders: a lender per client with a program, criteria and an agreement (no document), its commission rule; the broker profile
insert into lenders (client_id, name, class) select id, 'Lender', 'term' from clients;
insert into lender_programs (client_id, lender_id, key, name) select client_id, id, 'program', 'Program' from lenders;
insert into lender_criteria (client_id, lender_id, product) select client_id, id, 'Term loan' from lenders;
insert into lender_agreements (client_id, lender_id) select client_id, id from lenders;
insert into lender_commission_rules (client_id, agreement_id, rate_bp) select client_id, id, 300 from lender_agreements;
insert into broker_profiles (client_id) select id from clients;
-- submissions (written by definer functions only): one per deal with its lender, a stip, and an offer still being entered
insert into submissions (client_id, opportunity_id, lender_id, product, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', '{}' from opportunities o join lenders l on l.client_id = o.client_id;
insert into submission_stips (client_id, submission_id, title) select client_id, id, 'Voided check' from submissions;
insert into offers (client_id, submission_id, opportunity_id) select client_id, id, opportunity_id from submissions;
-- F2-D: a current advance per deal (members add, edit, mark paid off and, EN918 I2, remove the rows a person added)
insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, source, as_of) select client_id, id, 'Fixture Lender', 100, 'client', '2026-10-01' from opportunities;
-- F2-E: a 120-day watch per deal (written by the watch's trigger and definers only), read by every member of the client
insert into funding_watches (client_id, opportunity_id, starts_on, ends_on) select client_id, id, '2026-10-01', date '2026-10-01' + 120 from opportunities;
-- money (written by deal_mark_funded and the money functions only, FR49; read under the money rule): a fee line and a commission per deal
insert into deal_fees (client_id, opportunity_id, base_cents, rate_bp) select client_id, id, 5000000, 1000 from opportunities;
insert into commissions (client_id, opportunity_id, lender_id) select o.client_id, o.id, l.id from opportunities o join lenders l on l.client_id = o.client_id;
insert into commission_events (client_id, commission_id, kind, cents, on_date, reason) select client_id, id, 'clawback', 100, '2026-10-01', 'Fixture' from commissions;
-- the engine (Task 3): a workflow with a version, a run with a step run and a run event (written by the engine and definer functions
-- only), and a closed day
insert into workflows (client_id, name, draft) select id, 'W', '{}' from clients;
insert into workflow_versions (client_id, workflow_id, version, definition) select client_id, id, 1, '{}' from workflows;
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id)
  select v.client_id, v.workflow_id, v.id, k.id, 'contact', k.id from workflow_versions v join contacts k on k.client_id = v.client_id;
insert into step_runs (client_id, enrollment_id, node_id, visit_no, status) select client_id, id, 'n_abc123', 1, 'done' from enrollments;
insert into enrollment_events (client_id, enrollment_id, workflow_id, version, kind) select client_id, id, workflow_id, 1, 'started' from enrollments;
insert into client_closed_days (client_id, label, starts_on, ends_on) select id, 'Closed', '2026-12-25', '2026-12-25' from clients;
insert into workflow_folders (client_id, name) select id, 'Folder' from clients; -- Task 97
-- a bulk add (Task 77; written by enrollment_job_create and enrollment_job_cancel only)
insert into enrollment_jobs (client_id, workflow_id, selection_label, total, start_at) select client_id, id, 'List', 1, now() from workflows;
-- messaging (Task 5): a message per contact and a connection (written by the engine only), and the sending rules per client
insert into messages (client_id, contact_id, channel, direction, purpose, status, body) select client_id, id, 'sms', 'out', 'transactional', 'sent', 'Hi' from contacts;
insert into connections (client_id, provider) select id, 'google' from clients;
insert into messaging_settings (client_id) select id from clients;
-- the client's Twilio numbers (Task 27; written by the engine after the admin check): one per client
insert into phone_numbers (client_id, provider, e164, provider_ref) select id, 'twilio', '+1312555' || lpad((id % 10000)::text, 4, '0'), 'PN' || md5(id::text) from clients;
-- calls (Task 83; written by call_record only): one per client, on its number
insert into calls (client_id, phone_number_id, provider, provider_call_id, direction) select client_id, id, 'twilio', 'CA' || md5(id::text), 'in' from phone_numbers;
-- call_transcripts (Task R4b-3; written by the service role only): one per call
insert into call_transcripts (call_id, client_id, source_ref) select id, client_id, 'RE' || md5(id::text) from calls;
-- the receptionist (Task RXa-1; written by definers only): its settings, and one session per client on its call
insert into receptionist_settings (client_id) select id from clients;
insert into receptionist_sessions (client_id, call_id, kind, key_sha256) select client_id, id, 'live', sha256(provider_call_id::bytea) from calls;
-- the receptionist's knowledge (Task RXc-1; written by definers only): one note per client
insert into receptionist_knowledge (client_id, kind, body) select id, 'note', 'Park behind the shop.' from clients;
-- the receptionist's knowledge gaps (Task RXc-2; written by definers only): one per client, from its call's session
insert into receptionist_gaps (client_id, question, key_sha256, source, session_id)
  select client_id, 'Do you work Sundays?', sha256('do you work sundays'), 'voice', id from receptionist_sessions;
-- the porting checklist (Task RXd-4; written by definers only): one step per client, not done
insert into number_port_steps (client_id, number, step) select id, '+18135550142', 'forwarding' from clients;
-- conversations (Task R4a-1; written by the messages and calls triggers only): the message above made one per contact; each client's owner
-- (M on A, M2 on C) stars it. A star has no client_id: its isolation is the conversation's (supabase/tests/conversations.test.sql)
insert into conversation_stars (user_id, conversation_id)
  select case c.name when 'A' then '11111111-1111-1111-1111-111111111111'::uuid else '22222222-2222-2222-2222-222222222222'::uuid end, v.id
  from conversations v join clients c on c.id = v.client_id;
-- saved replies and Send later (Task R4a-2; members write saved replies, the scheduled rows only through their definer functions and the
-- engine): one of each per client
insert into snippets (client_id, name, body) select id, 'Hello', 'Hi there' from clients;
insert into scheduled_messages (client_id, conversation_id, contact_id, channel, body, send_at, created_by)
  select v.client_id, v.id, v.contact_id, 'sms', 'Later', now() + interval '1 day', '11111111-1111-1111-1111-111111111111' from conversations v;
-- Task R4c-2: business hours, the AI replies switches and a waiting suggestion (written by definer functions and the engine): one per client
-- (a suggestion per conversation)
insert into client_business_hours (client_id, weekday, opens, closes) select id, 1, '09:00', '17:00' from clients;
insert into client_ai_replies (client_id) select id from clients;
insert into conversation_suggestions (conversation_id, client_id, body, nonce) select id, client_id, 'Yes.', gen_random_uuid() from conversations;
-- Task R5a-1: calendars, services and availability (written by definer functions only): one of each per client, the calendar's member
-- the owner of agency 1
insert into services (client_id, name, duration_min) select id, 'Visit', 60 from clients;
insert into availability_schedules (client_id, name, timezone) select id, 'Hours', 'America/Chicago' from clients;
insert into availability_rules (client_id, schedule_id, weekday, opens, closes) select client_id, id, 1, '09:00', '17:00' from availability_schedules;
insert into availability_overrides (client_id, schedule_id, starts_on, ends_on) select client_id, id, '2026-12-24', '2026-12-24' from availability_schedules;
insert into calendars (client_id, name, slug, type) select id, 'Book a visit', 'book-a-visit', 'service_menu' from clients;
insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
  select k.client_id, k.id, '11111111-1111-1111-1111-111111111111', s.id from calendars k join availability_schedules s on s.client_id = k.client_id;
-- Task R5c-3: each person's own Google on a client (written by the service role only; read by that person alone): the owners' own rows (before the busy
-- times below, which a new row of its person's would clear)
insert into person_google (client_id, user_id) select c.id, m.user_id from clients c join agency_members m on m.agency_id = c.agency_id and m.role = 'owner';
-- Task R5b-1: Google busy times (written by the service role only): one person's row per client
insert into calendar_busy (client_id, user_id) select client_id, user_id from calendar_members;
-- Task R5c-1: calendar groups (written by calendar_group_save only): one per client
insert into calendar_groups (client_id, name, slug) select id, 'Visits', 'visits' from clients;
-- the audit tool (Audit Task 2; written by the audit functions and the worker only): an audit per company with a check, evidence, a lack
-- on that evidence, a test and an observation; an opt-out per agency
insert into business_audits (client_id, company_id, url) select client_id, id, 'https://lumen.example/' from companies;
insert into business_audit_checks (client_id, audit_id, check_key, status) select client_id, id, 'booking', 'queued' from business_audits;
insert into business_audit_evidence (client_id, audit_id, check_key, kind, url, captured_at) select client_id, id, 'booking', 'page', url, now() from business_audits;
insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at)
  select e.client_id, e.audit_id, a.company_id, 'booking', 'no_online_booking', 'lack', 3, 'We did not find a way to book online.', array[e.id], now()
  from business_audit_evidence e join business_audits a on a.id = e.audit_id;
insert into business_audit_tests (client_id, audit_id, channel, to_number, placed_at, outcome, evidence_id)
  select client_id, audit_id, 'call', '+12125550100', now(), 'rang_out', id from business_audit_evidence;
insert into business_audit_observations (client_id, audit_id, check_key, field, value, seen_at, evidence_id)
  select client_id, audit_id, 'reviews', 'rating', '4.5', now(), id from business_audit_evidence;
-- the owner interview (Task AR-1; written by its definers only): one per audit, a draft
insert into business_audit_interviews (client_id, audit_id) select client_id, id from business_audits;
-- Task DS-2: a demo prospect per client (written by demo_prospect_save only; owners read it)
insert into demo_prospects (agency_id, client_id, business_name, trade) select agency_id, id, 'Prospect ' || id, 'hvac' from clients;
insert into business_audit_optouts (agency_id, domain) select id, 'optedout.example' from agencies;
insert into business_audit_usage (agency_id, month, sku) select id, date_trunc('month', now(), 'UTC')::date, 'places_details_enterprise' from agencies;
-- internal notes (Task R4a-3; written only through their definer functions): one per conversation, by the client's owner
insert into conversation_notes (client_id, conversation_id, author_user_id, body)
  select v.client_id, v.id, case c.name when 'A' then '11111111-1111-1111-1111-111111111111'::uuid else '22222222-2222-2222-2222-222222222222'::uuid end, 'A note'
  from conversations v join clients c on c.id = v.client_id;
-- each person's call settings (Task R4b-1): the owners' own rows. A row has no client_id: it is the person's alone, on every client
insert into user_call_settings (user_id, cell_e164) values ('11111111-1111-1111-1111-111111111111', '+13125550190'), ('22222222-2222-2222-2222-222222222222', '+13125550191');
insert into user_alert_settings (user_id, others) values ('11111111-1111-1111-1111-111111111111', true), ('22222222-2222-2222-2222-222222222222', true);
-- Business Profile reviews (Task 31; written by the poll and the app's server code, the switch by review_auto_reply_set): a location, a
-- review and the switch per client
insert into review_locations (client_id, location_ref, title) select id, 'accounts/1/locations/' || id, 'Main St' from clients;
insert into reviews (client_id, location_ref, review_ref) select client_id, location_ref, location_ref || '/reviews/r' || id from review_locations;
insert into review_settings (client_id) select id from clients;
-- connect invite links (Task 69; written by connect_invite_create and the service role): one per client
insert into connect_invites (client_id, provider, scopes, token_sha256, expires_at) select id, 'google', '{gmail}', sha256(('inv' || id)::bytea), now() + interval '7 days' from clients;
-- lead scoring (Task 71; owners and admins write the rules, the scoring trigger writes the scores): a rule per client, a score and its
-- event per contact
insert into scoring_rules (client_id, event_kind, points) select id, 'payment.received', 20 from clients;
insert into contact_scores (client_id, contact_id, score) select client_id, id, 20 from contacts;
insert into score_events (client_id, contact_id, rule_id, event_kind, points, automation_event_id)
  select k.client_id, k.id, r.id, 'payment.received', 20, k.id from contacts k join scoring_rules r on r.client_id = k.client_id;
insert into ai_usage (client_id, month, cost_microcents, calls) select id, date_trunc('month', now() at time zone 'utc')::date, 100, 1 from clients;
-- AIO-1: the AI switch (every member who reaches the client reads it) and a run of the ledger (owners and admins), written by their definers only
insert into client_ai_off (client_id) select id from clients;
insert into ai_runs (client_id, door, model, month) select id, 'workflow', 'claude-haiku-5-5', date_trunc('month', now())::date from clients;
-- AIO-1 fix round 1, item 12: a job switched off (owners and admins read it), written by ai_job_set only
insert into client_ai_jobs_off (client_id, job) select id, 'call_summary' from clients;
-- AIO-1 B2: a confirmed standing rule (owners and admins read it), written by ai_rule_add and ai_rule_change only
insert into ai_rules (client_id, body, status, confirmed_at) select id, 'Call it a visit.', 'confirmed', now() from clients;
-- the partner portal (Task 94a): a program, a partner and its person per client (its links, sessions and tries are the service role's only)
insert into partner_programs (client_id, name) select id, 'Program' from clients;
insert into partners (client_id, code, name, kind) select id, 'P-0001', 'Partner', 'iso' from clients;
insert into partner_users (client_id, partner_id, name, email) select client_id, id, 'Pat', 'pat-' || client_id || '@example.com' from partners;
-- broker P1 Task 1: an agent's signup request per client (written by its definers; members read it)
insert into partner_applications (client_id, name, company, email, phone, status, ip_hash)
  select id, 'Ann Agent', 'Agent Co', 'ann-' || id || '@example.com', '+12125550100', 'waiting', extensions.digest('ip', 'sha256') from clients;
-- referrals (Task 94b; written by the partner side's definers): one per partner
insert into referrals (client_id, partner_id, source, first_name, last_name, business_name, purpose, outcome, consent_version, consent_sha256)
  select client_id, id, 'form', 'Owner', 'One', 'Business', 'Equipment', 'created', 'v2', repeat('a', 64) from partners;
-- broker P1 Task 4: an agent's upload per referral (written by the partner side's definers; members read it)
insert into partner_uploads (client_id, referral_id, vault_document_id)
  select r.client_id, r.id, (select min(d.id) from vault_documents d where d.client_id = r.client_id) from referrals r;
-- partner commissions (Task 94d; written by the money definers and the fee trigger): the program rate, a payout and its paid line
insert into commission_rules (client_id, kind, rate_bp) select id, 'percent', 1000 from clients;
insert into payouts (client_id, partner_id, total_cents, paid_on, method) select client_id, id, 100, '2026-10-01', 'check' from partners;
insert into commission_lines (client_id, partner_id, referral_id, kind, amount_cents, status, payout_id)
  select r.client_id, r.partner_id, r.id, 'earned', 100, 'paid', p.id from referrals r join payouts p on p.client_id = r.client_id and p.partner_id = r.partner_id;
-- client messages (Task 72; queued by client_message_queue, written by the engine): one per contact
insert into client_messages (client_id, contact_id, template, content_class, fallback_title, due_at)
  select client_id, id, 'status_update', 'status', 'Send the client: An update on your file', now() from contacts;
-- do not disturb (Task 28b; written by contact_dnd_set, contact_dnd_auto and the opt-out functions only): one row per contact
insert into contact_dnd (client_id, contact_id, channel, source) select client_id, id, 'sms', 'manual' from contacts;
-- A2P registrations (Task 29; owners and admins write the form, the engine the rest): one per client
insert into a2p_registrations (client_id, form, brand_type) select id, '{}', 'standard' from clients;
-- team alerts (Task 82; written by notification_add only, members read their own and mark them read): one of M's, in A
insert into notifications (client_id, user_id, text, engine_key) select id, '11111111-1111-1111-1111-111111111111', 'Alert', 'fixture' from clients where name = 'A';
-- Task 89: not tenant rows (the app's own errors and health), read by the platform's own agency's owners (R6f-3, so agency 1 is made the
-- platform's own); one each so every public table has a row
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-1') where true;
insert into app_errors (fingerprint, source, kind, route, name) values (md5('rls fixture'), 'server', 'render', '/', 'Error');
insert into health_problems (key, words, todo) values ('rls_fixture', 'A problem.', 'Do this.');
-- signing (Task 84a; written by the signing functions only): a request per contact on the client's document, its signer and a sent event
insert into signing_requests (client_id, contact_id, title, source, original_document_id, original_sha256, page_count)
  select k.client_id, k.id, 'Agreement', 'upload', d.id, sha256('x'::bytea), 1 from contacts k join vault_documents d on d.client_id = k.client_id;
insert into signing_signers (client_id, request_id, email, token_hash, expires_at)
  select client_id, id, 'a@example.com', sha256(convert_to('rls-sign-' || id, 'UTF8')), now() + interval '30 days' from signing_requests;
insert into signing_events (client_id, signer_id, kind) select client_id, id, 'sent' from signing_signers;
-- Task 85b: a template per client on a contract of its own, with a field (owners and admins write them), and a field on each request
-- (written by the signing functions only)
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select id, 'contract', 'contract-1.pdf', 'application/pdf', 1, 'stored', 'staff', id || '/' || gen_random_uuid() from clients;
insert into signing_templates (client_id, name, title, document_id, original_sha256, page_count, roles)
  select client_id, 'Agreement', 'Agreement', id, sha256('x'::bytea), 1, '[{"position": 1, "role": "Client", "signer": "contact"}]'
  from vault_documents where class = 'contract';
insert into signing_fields (client_id, template_id, signer_position, kind, page, x, y, w, h)
  select client_id, id, 1, 'signature', 1, 0.1, 0.1, 0.3, 0.05 from signing_templates;
insert into signing_template_contents (client_id, template_id, content) select client_id, id, '{"blocks": []}' from signing_templates; -- Task 88
insert into signing_written_files (client_id, document_id) select client_id, document_id from signing_templates; -- Task 88 fix round 1
insert into signing_fields (client_id, request_id, signer_position, kind, page, x, y, w, h)
  select client_id, id, 1, 'signature', 1, 0.1, 0.1, 0.3, 0.05 from signing_requests;
-- Task 87: a bulk send per client from its template, with an item per contact (written by the bulk functions only)
insert into signing_bulk_sends (client_id, template_id, title, selection_label, total) select client_id, id, 'Agreement', 'Picked', 1 from signing_templates;
insert into signing_bulk_items (client_id, bulk_id, contact_id) select b.client_id, b.id, k.id from signing_bulk_sends b join contacts k on k.client_id = b.client_id;
-- Task ES-2a (item 10): a copy-only recipient per request (written by its definers only; members read every column but the link's hash)
insert into signing_copies (client_id, request_id, position, email) select client_id, id, 1, 'copy@example.com' from signing_requests;
-- appointments (Task 22): one per contact, members write them like tasks
insert into appointments (client_id, contact_id, title, starts_at, ends_at) select client_id, id, 'Visit', now() + interval '1 day', now() + interval '25 hours' from contacts;
-- Task R5d-1: a paid booking's deposit per appointment (written by its definers and the service role only; members read, the Calendar shows it)
insert into booking_payments (client_id, appointment_id, price_cents, deposit_cents) select client_id, id, 100, 50 from appointments;
-- Task R5d-2: a repeating booking per contact (written by its definers only; members read, the Calendar says its rule)
insert into appointment_series (client_id, contact_id, title, minutes, timezone, anchor_local, freq, every, weekdays)
  select client_id, id, 'Visit', 60, 'America/Chicago', (current_date + 1) + time '09:00', 'weekly', 1, array[extract(dow from current_date + 1)::smallint] from contacts;
-- Task R5d-4: a custom status per client, shown by its appointment (written by its definers only; members read), and a saved list of the
-- client's owner (each person reads and removes their own only)
insert into appointment_statuses (client_id, status, custom, key, name, color) select id, 'booked', true, 'tentative', 'Tentative', 'slate' from clients;
update appointments a set custom_status_id = s.id from appointment_statuses s where s.client_id = a.client_id;
insert into appointment_lists (client_id, user_id, name)
  select c.id, m.user_id, 'No-shows' from clients c join agency_members m on m.agency_id = c.agency_id and m.role = 'owner';
-- payments (Task 24; money data, read through payment_reader_ids): the default provider per client (owners and admins write it), an
-- invoice per contact (server code writes it) and a payment of it (the payment functions write them)
insert into payment_settings (client_id) select id from clients;
insert into invoices (client_id, contact_id, provider, status, total_cents) select client_id, id, 'manual', 'open', 100 from contacts;
insert into payments (client_id, invoice_id, provider, provider_payment_id, amount_cents, status) select client_id, id, 'manual', 'm' || id, 100, 'succeeded' from invoices;
insert into coupons (client_id, code, kind, value) select id, 'C' || id, 'fixed', 100 from clients;
insert into coupon_redemptions (client_id, coupon_id, contact_id, invoice_id) select i.client_id, k.id, i.contact_id, i.id from invoices i join coupons k on k.client_id = i.client_id;
insert into recurring_invoices (client_id, contact_id, description, lines, money, frequency, interval, anchor_on, next_issue_on)
  select distinct on (client_id) client_id, id, 'Lawn care', '[{"description": "Lawn care", "quantity": 1, "unit_cents": 100, "taxable": false}]', '{}',
         'monthly', 1, current_date, current_date + 30 from contacts order by client_id, id;
insert into invoice_items (client_id, name, unit_cents) select id, 'Item', 100 from clients;
-- subscriptions at the provider (Task 37; money data, written by the subscription functions only): one per client
insert into subscriptions (client_id, contact_id, provider, provider_subscription_id, status, amount_cents, interval)
  select distinct on (client_id) client_id, id, 'stripe', 'sub_' || id, 'active', 100, 'month' from contacts order by client_id, id;
-- webhooks in (Task 11): an inbound endpoint per client (made by webhook_endpoint_create; owners and admins edit and delete, members read)
insert into webhook_endpoints (client_id, direction, name, public_id) select id, 'in', 'Hook', rpad(name, 24, 'x') from clients;
-- the default client fee (Task 36, FR59; written by client_fee_default_set only, read under the money rule): one per client
insert into client_fee_defaults (client_id, fee_bp) select id, 1200 from clients;
-- plans (written by client_plan_set and client_internal_set only): own accounts, so a module-gated table keeps its rows visible here
insert into client_plans (client_id, internal) select id, true from clients;
-- AI use counted per client and month (written by usage_take only; read by owners and admins): one counter per client
insert into usage_counters (client_id, metric, month, used) select id, 'ai_messages', date_trunc('month', now())::date, 1 from clients;
-- the lead engine (Task R6a-1; written by its definer functions and the service role only): a run per client, a lead with a fact and a
-- signal, and a seen key
insert into outbound_runs (client_id, kind, name) select id, 'prospecting', 'Run' from clients;
insert into outbound_leads (client_id, run_id, state) select client_id, id, 'check' from outbound_runs;
insert into lead_facts (client_id, lead_id, kind, value, source_kind) select client_id, id, 'site', '{}', 'site' from outbound_leads;
insert into lead_signals (client_id, lead_id, kind, strength) select client_id, id, 'no_booking', 3 from outbound_leads;
insert into outbound_seen (client_id, key_kind, key_hash, lead_id, reason) select client_id, 'domain', sha256(('rls' || id)::bytea), id, 'not_finished' from outbound_leads;
-- Task R6b-1: a lead's first-email check (written by outreach_check_save only)
insert into outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, rules_result)
  select client_id, id, 'draft', 1, 1, repeat('a', 64), '{}', 'Trifecta', 'passed' from outbound_leads;
-- Task R6b-4: a lead's LinkedIn note task (written by linkedin_note_save and linkedin_note_mark only)
insert into linkedin_notes (client_id, lead_id, profile_url, structure, note) select client_id, id, 'https://www.linkedin.com/in/rls-' || id, '{}', 'Hi' from outbound_leads;
-- Task R6c-2: an outreach domain and a mailbox on it (written by the sender_* functions and the service role only)
insert into sender_domains (client_id, domain) select id, 'outreach' || id || '.example' from clients;
insert into sender_mailboxes (client_id, domain_id, first_name, last_name) select client_id, id, 'Dana', 'Reyes' from sender_domains;
-- Task R6c-4: a seed test, a spam-rate entry and a gate per client
insert into seed_tests (client_id, mailbox_id, sent_at, results)
  select client_id, id, now(), '{"gmail_1": "inbox", "gmail_2": "inbox", "google_workspace": "inbox", "outlook_1": "inbox", "outlook_2": "inbox", "microsoft_365": "inbox", "godaddy": "inbox", "yahoo": "inbox"}'
  from sender_mailboxes;
insert into postmaster_entries (client_id, domain_id, week_start) select client_id, id, '2026-10-19' from sender_domains;
insert into outreach_gates (client_id, domain_id, gate, result) select client_id, id, 1, 'pending' from sender_domains;
insert into outreach_source_stops (client_id, address_source, reason) select distinct client_id, 'paid', 'gate_1' from sender_domains;
-- Task R6e-1: a weekly suggestion (written by the grading job and its definers only)
insert into outreach_suggestions (client_id, run_id, step, phrase, counts, sample_now, sample_suggested, week)
  select client_id, id, 1, 'offer_booking', '{}', 'Now', 'Suggested', '2026-10-26' from outbound_runs;
-- Grant intelligence Task 1: a company's grant workspace and its assigned staff (written by the grant_workspace_* functions only)
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, a.user_id from grant_workspaces w join client_assignments a on a.client_id = w.client_id;
-- grants Task 2: each client's first vault document as grant evidence of its first company's workspace (written by the grant_document_*
-- functions only)
update vault_documents d set company_id = w.company_id
  from (select distinct on (client_id) client_id, company_id from grant_workspaces order by client_id, id) w
  where w.client_id = d.client_id and d.id = (select min(x.id) from vault_documents x where x.client_id = d.client_id);
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select w.client_id, w.company_id, w.id, d.id, 'other' from grant_workspaces w join vault_documents d on d.client_id = w.client_id and d.company_id = w.company_id;
-- grants Task 2: each agency's rule for unscanned files (written by grant_settings_save only)
insert into grant_settings (agency_id) select id from agencies;
-- grants Task 3: a fact in each workspace (written by the grant_fact_* and grant_facts_* functions only)
insert into grant_facts (client_id, workspace_id, field_key, claim, value, source) select client_id, id, 'state', 'Based in Texas', '"TX"', 'staff_entry' from grant_workspaces;
-- grants Task 7: a run on each linked document (written by grant_ai_run_add only)
insert into grant_ai_runs (client_id, workspace_id, document_id, outcome) select client_id, workspace_id, vault_document_id, 'ok' from grant_documents;
-- grants P3 Task 21: a research run for each client (written by grant_research_run_add only; the cache has no privilege and no policy)
insert into grant_research_runs (client_id, workflow, step, prompt_version, outcome) select id, 'source_extract', 'extract', 'v1', 'ok' from clients;
-- grants Task 4: each workspace takes its agency's example policy (the first workspace seeds it; written by the grant_retention_* functions only)
insert into grant_retention_assignments (client_id, workspace_id, policy_id)
  select w.client_id, w.id, p.id from grant_workspaces w join clients c on c.id = w.client_id join grant_retention_policies p on p.owner_agency_id = c.agency_id;
-- grants Task 13: a public Grants.gov record with a change and a source-field rule, and each agency's review of it (written by
-- grant_opportunity_upsert and the grant_opportunity_* and grant_requirement_* functions only; grant_sources is seeded by its migration)
insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash)
  values ('grants_gov', 'rls-1', 'live', 'A grant', 'https://grants.gov/search-results-detail/1', 'posted', 'h1');
insert into grant_opportunity_changes (opportunity_id, fields, before, after)
  select id, '{title}', '{}', '{}' from grant_opportunities where source_id = 'rls-1';
insert into grant_requirements (opportunity_id, kind, requirement_text, citation_url, origin, review_state, derived_from_hash)
  select id, 'applicant_type', 'Small businesses', official_url, 'source_field', 'approved', content_hash from grant_opportunities where source_id = 'rls-1';
insert into grant_requirement_reviews (owner_agency_id, opportunity_id, content_hash)
  select a.id, o.id, o.content_hash from agencies a, grant_opportunities o where o.source_id = 'rls-1';
-- grants Task 20: each workspace's application on that record, its event, a check and a finding (written by grant_application_start,
-- grant_application_withdraw and grant_check_save only)
insert into grant_applications (client_id, workspace_id, opportunity_id)
  select w.client_id, w.id, o.id from grant_workspaces w, grant_opportunities o where o.source_id = 'rls-1';
insert into grant_application_events (client_id, workspace_id, application_id, to_stage)
  select client_id, workspace_id, id, 'discovered' from grant_applications;
insert into grant_eligibility_checks (client_id, workspace_id, application_id, opportunity_id, decision, opportunity_status, opportunity_hash,
                                      engine_version, trigger, checked_at)
  select client_id, workspace_id, id, opportunity_id, 'needs_verification', 'open', 'h1', 'grants-eligibility-1', 'manual', now() from grant_applications;
insert into grant_eligibility_findings (workspace_id, check_id, kind, outcome, severity, requirement_text, citation_url, explanation)
  select workspace_id, id, 'review', 'unknown', 'hard', 'A review', 'https://grants.gov/search-results-detail/1', 'Not reviewed yet'
  from grant_eligibility_checks;
-- Phase 5
-- Task 2: a milestone on each client's first application, on one of its tasks (written by grant_milestone_add and grant_milestone_plan only)
insert into grant_milestones (client_id, workspace_id, application_id, task_id, kind, due_tz, test_data)
  select distinct on (a.client_id) a.client_id, a.workspace_id, a.id, t.id, 'internal', 'UTC', false
  from grant_applications a join tasks t on t.client_id = a.client_id order by a.client_id, a.id, t.id;
-- Task 3: a checklist item on each client's first application (written by the grant_package_* functions only)
insert into grant_package_items (client_id, workspace_id, application_id, title, kind, required, source, test_data)
  select distinct on (a.client_id) a.client_id, a.workspace_id, a.id, 'Budget', 'budget', true, 'staff', false
  from grant_applications a order by a.client_id, a.id;
-- Task 4: a version of each client's first application that has a grant document (written by the grant_version_* functions only)
insert into grant_application_versions (client_id, workspace_id, application_id, version_no, source, grant_document_id, file_name, test_data)
  select distinct on (a.client_id) a.client_id, a.workspace_id, a.id, 1, 'outside_upload', g.vault_document_id, 'business-document-1.pdf', false
  from grant_applications a join grant_documents g on g.workspace_id = a.workspace_id order by a.client_id, a.id, g.id;
-- Task 7: a client's decision on each of those versions (written by grant_client_approval_record and grant_client_approval_revoke only)
insert into grant_client_approvals (client_id, workspace_id, application_id, version_id, decision, approver_contact_id, approver_name,
                                    authority_confirmed, method, fingerprint_approved, statement_version, client_decided_at, client_decided_tz,
                                    test_data)
  select v.client_id, v.workspace_id, v.application_id, v.id, 'changes_requested', coalesce(w.primary_contact_id, 1), 'Approver', false, 'phone',
         repeat('a', 64), 'p5-approval-1', now(), 'UTC', false
  from grant_application_versions v join grant_workspaces w on w.id = v.workspace_id;
-- Task 8 fix round 1: each of those versions tied to a signing request of its client (written by grant_approval_request_link only)
insert into grant_approval_requests (client_id, workspace_id, application_id, version_id, signing_request_id, test_data)
  select distinct on (v.id) v.client_id, v.workspace_id, v.application_id, v.id, r.id, false
  from grant_application_versions v join signing_requests r on r.client_id = v.client_id order by v.id, r.id;
-- Task 9: a submission of each of those versions on its client's decision, and a funder update on it (written by grant_submission_record and
-- grant_funder_event_record only)
insert into grant_submissions (client_id, workspace_id, application_id, version_id, approval_id, submitted_at, submitted_tz, submitted_by_name,
                               channel, confirmation_number, test_data)
  select client_id, workspace_id, application_id, version_id, id, now(), 'UTC', 'Submitter', 'grants_gov', 'X1', false from grant_client_approvals;
insert into grant_funder_events (client_id, workspace_id, application_id, submission_id, kind, occurred_at, occurred_tz, channel, test_data)
  select client_id, workspace_id, application_id, id, 'received', now(), 'UTC', 'portal', false from grant_submissions;
-- Task 10: a withdrawal after each of those submissions, and a closeout of its application (written by grant_outcome_record and
-- grant_closeout_record only)
insert into grant_outcomes (client_id, workspace_id, application_id, submission_id, decision, decided_on, test_data)
  select client_id, workspace_id, application_id, id, 'withdrawn', current_date, false from grant_submissions;
insert into grant_closeouts (client_id, workspace_id, application_id, closed_out_on, test_data)
  select distinct client_id, workspace_id, application_id, current_date, false from grant_outcomes;
-- grants Phase 3 Task 29: a strategy brief on each application, its claim and the claim's reference to the workspace's fact (written by the
-- grant_brief_* functions only)
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version)
  select client_id, workspace_id, id, opportunity_id, 1 from grant_applications;
insert into grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin)
  select client_id, workspace_id, id, 'eligibility', 0, 'verified_fact', 'Based in Texas.', 'code' from grant_strategy_briefs;
insert into grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, fact_id)
  select c.client_id, c.workspace_id, c.brief_id, c.id, 'fact', f.id from grant_brief_claims c join grant_facts f on f.workspace_id = c.workspace_id;
-- grants Phase 3 Task 31: an assessment of each application's check (written by grant_assessment_save only)
insert into grant_assessments (client_id, workspace_id, application_id, eligibility_check_id, match_points, match_possible, package_in_hand, package_total,
                               research_confidence, components, inputs_hash, engine_version, computed_at)
  select client_id, workspace_id, application_id, id, 0, 0, 0, 0, 'low', '{}', repeat('a', 64), 'grants-assess-1', now() from grant_eligibility_checks;
-- grants Phase 3 Task 33: a client's confirmation on each application (written by grant_signoff_add only)
insert into grant_step_signoffs (client_id, workspace_id, application_id, step_key, kind, person_name, person_role, note)
  select client_id, workspace_id, id, 'objectives', 'client_confirmed', 'Ines Rivera', 'Owner', 'Confirmed on a call.' from grant_applications;
-- grants Phase 3 Task 39: reviewer comments beside each linked document, with the client's permission, that document its signed form
-- (written by grant_consent_record and grant_consent_revoke only)
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select client_id, company_id, 'grant_evidence', 'grant-evidence-1.pdf', 'application/pdf', 1, 'stored', 'staff', client_id || '/' || gen_random_uuid() from grant_documents;
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select g.client_id, g.company_id, g.workspace_id, d.id, 'reviewer_feedback' from grant_documents g
  join vault_documents d on d.client_id = g.client_id and d.company_id = g.company_id and d.class = 'grant_evidence';
insert into grant_document_consents (client_id, workspace_id, document_id, purpose, scope, signer_name, signer_role, signed_on, applicant_not_reviewer,
                                     evidence_document_id)
  select r.client_id, r.workspace_id, r.id, 'reviewer_feedback_use', 'future_applications', 'Ines Rivera', 'Owner', current_date, true, e.id
  from grant_documents r join grant_documents e on e.workspace_id = r.workspace_id and e.kind = 'other' where r.kind = 'reviewer_feedback';
-- grants Phase 3 Task 47: on each application's grant, the client told it may pay for our services (written by grant_disclosure_record and
-- grant_disclosure_review only)
insert into grant_service_disclosures (client_id, workspace_id, opportunity_id, disclosure_version, client_person_name, told_how, told_at)
  select client_id, workspace_id, opportunity_id, 1, 'Ines Rivera', 'phone', now() from grant_applications;
-- grants P3 Task 5: a shared knowledge item with a version and a section (written by the grant_knowledge_* functions only)
insert into grant_knowledge_items (scope, doc_type, title, source_url, licence_status, evidence_label, data_origin, retrieved_from)
  values ('global', 'regulation', 'A regulation', 'https://www.ecfr.gov/rls-1', 'link_only', 'verified', 'live', 'https://www.ecfr.gov');
insert into grant_knowledge_versions (item_id, text_hash, text_status, page_starts, retrieved_from, data_origin)
  select id, repeat('a', 64), 'read', '{0}', 'https://www.ecfr.gov', 'live' from grant_knowledge_items where source_url = 'https://www.ecfr.gov/rls-1';
insert into grant_knowledge_sections (version_id, item_id, section_no, char_start, char_end, section_hash)
  select id, item_id, 1, 0, 10, repeat('b', 64) from grant_knowledge_versions where text_hash = repeat('a', 64);
-- grants P3 Task 10: a public award, its link to the public record and a listing (written by the grant_award_* functions only)
insert into grant_awards (source_id, official_url, content_hash, retrieved_from, data_origin, assistance_listings)
  values ('rls-award-1', 'https://www.usaspending.gov/award/rls-award-1', 'x', 'https://api.usaspending.gov', 'live', '{00.001}');
insert into grant_award_links (award_id, opportunity_id, match_level)
  select a.id, o.id, 'program' from grant_awards a, grant_opportunities o where a.source_id = 'rls-award-1' and o.source_id = 'rls-1';
insert into grant_award_listings (listing, data_origin, retrieved_from) values ('00.001', 'live', 'https://api.usaspending.gov');
-- grants P3 Task 15: a funder-level AI-use rule citing that section (written by the grant_ai_rule_* functions only)
insert into grant_ai_use_rules (funder_id, rule, item_id, section_id, quote, source_url)
  select f.id, 'no_substantial_ai', s.item_id, s.id, 'A quote of the rule as it is written.', 'https://www.ecfr.gov/rls-1'
  from grant_funders f, grant_knowledge_sections s where f.funder_key = 'us:nsf' and s.section_hash = repeat('b', 64);
-- grants P3 Task 22: research on the public record, one statement of it and agency 1's review (written by grant_profile_save and the
-- grant_profile_* functions only)
insert into grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin)
  select id, 1, 'ready', repeat('c', 64), '{}', 'live' from grant_opportunities where source_id = 'rls-1';
insert into grant_profile_items (profile_id, position, origin, part, claim_type, text)
  select id, 0, 'code', 'criterion', 'missing_evidence', 'This funder publishes no scoring criteria in the documents read.' from grant_funder_profiles where inputs_hash = repeat('c', 64);
insert into grant_profile_reviews (owner_agency_id, profile_id, inputs_hash)
  select a.id, p.id, p.inputs_hash from agencies a, grant_funder_profiles p where a.name = 'agency-1' and p.inputs_hash = repeat('c', 64);
-- Phase 4 Task 1: a writing run in each workspace (written by grant_writing_run_add only)
insert into grant_writing_runs (client_id, workspace_id, workflow, outcome) select client_id, id, 'plan', 'ok' from grant_workspaces;
-- Phase 4 Task 3: a frozen input per application and a ref of it (written by grant_writer_input_seed and grant_writer_input_take only)
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  select client_id, workspace_id, id, 'writer-packet/1', 'phase3', 'live', '{}', '{}', repeat('a', 64), 'full_drafting', 'allowed' from grant_applications;
insert into grant_writer_refs (client_id, workspace_id, input_id, ref_key, kind, claim_type, label, text, text_hash, usable_for)
  select client_id, workspace_id, id, 'fact:1', 'fact', 'verified_fact', 'A fact', 'A fact', repeat('b', 64), 'fact' from grant_writer_inputs;
-- Phase 4 Task 4: a proposal per application (written by grant_writing_start only)
insert into grant_proposals (client_id, workspace_id, application_id, input_id, data_origin)
  select client_id, workspace_id, application_id, id, 'live' from grant_writer_inputs;
-- Phase 4 Task 6: a plan section per proposal (written by the grant_plan_* functions only)
insert into grant_proposal_sections (client_id, workspace_id, proposal_id, position, section_key, title, source_ref_keys)
  select client_id, workspace_id, id, 1, 'narrative', 'Narrative', array['fact:1'] from grant_proposals;
-- Phase 4 Task 9: a version of each section, a cite of it and an information request (written by grant_section_version_save and the
-- grant_writer_request_* functions only)
insert into grant_section_versions (client_id, workspace_id, section_id, version_no, input_id, action, author_kind, body, body_hash, word_count, char_count,
                                    ai_derived)
  select s.client_id, s.workspace_id, s.id, 1, p.input_id, 'manual_edit', 'staff', '{"paragraphs": []}', repeat('c', 64), 0, 0, false
  from grant_proposal_sections s join grant_proposals p on p.id = s.proposal_id;
insert into grant_section_cites (client_id, workspace_id, version_id, input_id, sentence_id, ref_key)
  select client_id, workspace_id, id, input_id, 1, 'fact:1' from grant_section_versions;
insert into grant_writer_requests (client_id, workspace_id, proposal_id, needed_fact_key, question)
  select client_id, workspace_id, id, 'employees', 'How many people work there?' from grant_proposals;
-- Phase 4 Task 14: a budget per proposal, a line of it and a link of the line (written by the grant_budget_* functions only)
insert into grant_budgets (client_id, workspace_id, proposal_id, version_no, input_id, periods)
  select client_id, workspace_id, id, 1, input_id, 1 from grant_proposals;
insert into grant_budget_lines (client_id, workspace_id, budget_id, position, period, category, description, funding_source, basis_kind)
  select client_id, workspace_id, id, 1, 1, 'personnel', 'A line', 'request', 'client_to_provide' from grant_budgets;
insert into grant_budget_links (client_id, workspace_id, line_id, section_id, sentence_id)
  select l.client_id, l.workspace_id, l.id, s.id, 1
  from grant_budget_lines l join grant_budgets b on b.id = l.budget_id join grant_proposal_sections s on s.proposal_id = b.proposal_id;
-- Phase 4 Task 17: a review round per proposal, a result of it and a finding of it (written by the grant_review_* and grant_finding_* functions only)
insert into grant_reviews (client_id, workspace_id, proposal_id, round_no, input_id, version_ids, versions_hash, scope)
  select client_id, workspace_id, id, 1, input_id, '{1}', repeat('d', 64), 'full_drafting' from grant_proposals;
insert into grant_review_criteria (client_id, workspace_id, review_id, criterion_ref_key)
  select client_id, workspace_id, id, 'item:1' from grant_reviews;
insert into grant_review_findings (client_id, workspace_id, review_id, severity, kind, text, advice, origin, code_rule)
  select client_id, workspace_id, id, 'major', 'compliance', 'A finding.', 'Fix it.', 'code', 'deadline_unknown' from grant_reviews;
-- Phase 4 Task 22: an export per proposal (written by grant_export_create and grant_export_store only)
insert into grant_exports (client_id, workspace_id, proposal_id, purpose, format, manifest, manifest_hash, content_hash, data_origin)
  select client_id, workspace_id, id, 'internal_draft', 'pdf', '{}', repeat('e', 64), repeat('f', 64), data_origin from grant_proposals;
-- Phase 4 Task 23: a sign-off per proposal (written by grant_writer_signoff_add and grant_writing_stage_move only)
insert into grant_writer_signoffs (client_id, workspace_id, proposal_id, kind, person_name, person_role, covers, versions_hash, note)
  select client_id, workspace_id, id, 'hand_checks_done', 'Pat Reviewer', 'Staff', '[]', repeat('a', 64), 'Checked by hand.' from grant_proposals;
-- grants P3 Task 43a: the public record's program details, and agency 1's program lead and its unverifiable try (written by the grant_program_*
-- functions only)
insert into grant_program_details (opportunity_id) select id from grant_opportunities where source_id = 'rls-1';
insert into grant_program_candidates (owner_agency_id, title, lead_url, lead_source)
  select id, 'A lead', 'https://news.example.com/rls-1', 'news' from agencies where name = 'agency-1';
insert into grant_program_verifications (owner_agency_id, candidate_id, status_set, contact_note, verified_by)
  select owner_agency_id, id, 'unverifiable', 'No answer yet.', '11111111-1111-1111-1111-111111111111' from grant_program_candidates;
-- grants P3 Task 49: the public record's watched page and one check (written by grant_watched_page_add and grant_source_check_save only)
insert into grant_watched_pages (source_key, url, opportunity_id) select 'grants_gov', official_url, id from grant_opportunities where source_id = 'rls-1';
insert into grant_source_checks (watched_page_id, http_status) select id, 200 from grant_watched_pages;

create temp table fx as
select
  (select id from agencies where name = 'agency-2') as agency2,
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'C') as c,
  (select id from contacts where first_name = 'cA') as ca,
  (select id from contacts where first_name = 'cC') as cc,
  (select count(*) from packs) as packs;
grant select on fx to authenticated;

-- Names of public tables that have at least one row visible to the current role, comma-separated.
create function pg_temp.visible_tables() returns text language sql as $$
  with t as materialized (select tablename::text as name from pg_tables where schemaname = 'public')
  select coalesce(string_agg(name, ',' order by name), '')
  from t
  -- a table the role holds no privilege on (the partner portal's links, sessions and tries, Task 94a) shows it nothing
  where has_any_column_privilege(format('public.%I', name), 'SELECT')
    and (xpath('/row/c/text()',
               query_to_xml(format('select count(*) as c from public.%I', name), false, true, '')))[1]::text::bigint > 0
$$;

-- Names of tables (every table with a client_id column, plus clients) that show a row of the given client
-- to the current role, comma-separated. (materialized: build the table list before running the counts)
create function pg_temp.rows_of_client(p_client bigint) returns text language sql as $$
  with t as materialized (
    select table_name::text as name, 'client_id' as col
    from information_schema.columns
    where table_schema = 'public' and column_name = 'client_id'
    union all
    select 'clients', 'id')
  select coalesce(string_agg(name, ',' order by name), '')
  from t
  where has_any_column_privilege(format('public.%I', name), 'SELECT')
    and (xpath('/row/c/text()',
               query_to_xml(format('select count(*) as c from public.%I where %I = %s', name, col, p_client),
                            false, true, '')))[1]::text::bigint > 0
$$;

-- ---------------------------------------------------------------- outsider O (MFA done, no agency)
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2"}';
set local role authenticated;

select is(pg_temp.visible_tables(), '', 'outsider sees no rows in any public table');
select is((select count(*) from packs), 0::bigint, 'outsider cannot read packs');
select throws_ok(
  $$insert into contacts (client_id, first_name) select a, 'x' from fx$$,
  '42501', null, 'outsider cannot insert into a client');

-- ---------------------------------------------------------------- member M without MFA
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;

select is(pg_temp.visible_tables(), '', 'member without MFA (aal1) sees nothing');
select throws_ok(
  $$insert into contacts (client_id, first_name) select a, 'x' from fx$$,
  '42501', null, 'member without MFA cannot insert');

reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111"}';
set local role authenticated;

select is(pg_temp.visible_tables(), '', 'token without an aal claim sees nothing');

-- ---------------------------------------------------------------- member M with MFA
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;

select is(
  pg_temp.visible_tables(),
  (select string_agg(tablename, ',' order by tablename) from pg_tables where schemaname = 'public'
     and tablename not in ('partner_login_links', 'partner_sessions', 'partner_sign_in_tries', 'partner_notices', 'grant_jobs', 'grant_research_cache', 'grant_brief_build_inputs')), -- grants Task 5: the service role's queue; grants P3 Task 21: the research cache; P3 FR-2 L-6: a building brief's inputs
  'member with MFA sees rows in every public table (but the partner portal''s service-only tables, Task 94a, and grant_jobs)');
select is((select count(*) from contacts), 1::bigint, 'member sees only their own agency''s contacts');
select is(
  (select array[(select count(*) from agencies), (select count(*) from agency_members), (select count(*) from clients)]),
  array[1, 4, 1]::bigint[], 'member sees only their own agency, its members (M, S, D, G) and its clients');
select is((select count(*) from packs), (select packs from fx), 'member with MFA can read all packs');

-- isolation on every client table, not just a sample
select is(
  pg_temp.rows_of_client((select c from fx)), '',
  'member sees no row of the other agency''s client in any table');
select is(
  pg_temp.rows_of_client((select a from fx)),
  (select string_agg(tablename, ',' order by tablename) from pg_tables
   where schemaname = 'public' and tablename not in ('agencies', 'agency_members', 'packs', 'agency_offer', 'state_rules', 'security_incidents', 'app_errors', 'health_problems',
                                                     'partner_login_links', 'partner_sessions', 'partner_sign_in_tries', 'partner_notices', 'conversation_stars',
                                                     'user_call_settings', 'user_alert_settings', 'business_audit_optouts', 'business_audit_usage',
                                                     'grant_settings', -- grants Task 2: an agency's row, no client_id
                                                     'grant_retention_policies', -- grants Task 4: an agency's library, no client_id
                                                     'grant_sources', 'grant_opportunities', 'grant_opportunity_changes', 'grant_requirements',
                                                     'grant_requirement_reviews', -- grants Task 13: shared or an agency's, no client_id
                                                     'grant_funders', 'grant_funder_codes', -- grants P3 Task 4: public funders, no client_id
                                                     'grant_knowledge_items', 'grant_knowledge_versions', 'grant_knowledge_sections', -- grants P3 Task 5: shared or an agency's, no client_id
                                                     'grant_awards', 'grant_award_links', 'grant_award_listings', -- grants P3 Task 10: public awards (a link by its grant's rule), no client_id
                                                     'grant_ai_use_rules', -- grants P3 Task 15: a funder's (shared) or an agency's, no client_id
                                                     'grant_funder_profiles', 'grant_profile_items', 'grant_profile_reviews', -- grants P3 Task 22: research shared or an agency's, no client_id
                                                     'grant_program_details', 'grant_program_candidates', 'grant_program_verifications', -- grants P3 Task 43a: a grant's or an agency's, no client_id
                                                     'grant_watched_pages', 'grant_source_checks', -- grants P3 Task 49: a public page's or an agency's, no client_id
                                                     'grant_eligibility_findings', -- grants Task 20: a check's, by its workspace (no client_id)
                                                     'grant_jobs', 'grant_research_cache', -- grants Task 5: the service role's queue (members read codes through grant_job_status); grants P3 Task 21: the research cache, no client_id
                                                     'grant_brief_build_inputs')), -- grants P3 FR-2 L-6: a building brief's copy of its inputs, the service role's only
  'the same check finds the member''s own client in every client table');

-- cross-tenant writes
select throws_ok(
  $$update contacts set client_id = (select c from fx) where id = (select ca from fx)$$,
  '42501', null, 'cannot move a row to a client without access');
select throws_ok(
  $$insert into contacts (client_id, first_name) select c, 'x' from fx$$,
  '42501', null, 'cannot insert into another agency''s client');
select is_empty(
  $$update contacts set first_name = 'hacked' where id = (select cc from fx) returning id$$,
  'cannot update another agency''s contact');
select is_empty(
  $$delete from contacts where id = (select cc from fx) returning id$$,
  'cannot delete another agency''s contact');

-- own-client writes work, including the updated_at trigger run by a non-superuser
select lives_ok(
  $$update contacts set first_name = 'renamed' where id = (select ca from fx)$$,
  'member can update their own client''s contact');
select ok(
  (select updated_at > '2000-01-01' from contacts where id = (select ca from fx)),
  'updated_at is maintained when a non-superuser updates a contact');
select lives_ok(
  $$insert into contacts (client_id, first_name) select a, 'tmp' from fx$$,
  'member can insert into their own client');
select isnt_empty(
  $$delete from contacts where first_name = 'tmp' returning id$$,
  'member can delete their own client''s contact');

-- readiness inputs are saved in the signed-in member's name
select throws_ok(
  $$update readiness_inputs set inputs = '{}', updated_by = '22222222-2222-2222-2222-222222222222' where contact_id = (select ca from fx)$$,
  '42501', null, 'a member cannot save readiness inputs in someone else''s name');
select lives_ok(
  $$update readiness_inputs set inputs = '{}', updated_by = '11111111-1111-1111-1111-111111111111' where contact_id = (select ca from fx)$$,
  'a member saves their own client''s readiness inputs in their own name');
-- FR38: save_readiness_inputs merges lane by lane in SQL, in the caller's name; a null clears an input
select lives_ok(
  $$select public.save_readiness_inputs((select a from fx), (select ca from fx), '{"personal": {"total_utilization": {"value": 0.2, "as_of": "2026-10-01"}}}')$$,
  'a member saves readiness inputs through save_readiness_inputs');
select lives_ok(
  $$select public.save_readiness_inputs((select a from fx), (select ca from fx),
      '{"personal": {"open_errors": {"value": 0, "as_of": "2026-10-01"}, "score": {"value": {"score": 700, "bureau": "Experian", "model": "FICO 8"}, "as_of": "2026-10-01"}}}')$$,
  'a second save touches other personal keys');
select is(
  (select array(select jsonb_object_keys(inputs -> 'personal') order by 1) from readiness_inputs where contact_id = (select ca from fx)),
  '{open_errors,score,total_utilization}'::text[], 'two saves touching different personal keys both keep their keys');
select is((select updated_by from readiness_inputs where contact_id = (select ca from fx)), '11111111-1111-1111-1111-111111111111'::uuid,
  'save_readiness_inputs saves in the caller''s name');
select lives_ok(
  $$select public.save_readiness_inputs((select a from fx), (select ca from fx), '{"personal": {"score": null}}')$$,
  'a member clears the score');
select is(
  (select array(select jsonb_object_keys(inputs -> 'personal') order by 1) from readiness_inputs where contact_id = (select ca from fx)),
  '{open_errors,total_utilization}'::text[], 'a null clears the score and keeps the other inputs');
select throws_ok(
  $$select public.save_readiness_inputs((select c from fx), (select cc from fx), '{"personal": {"open_errors": {"value": 0, "as_of": "2026-10-01"}}}')$$,
  '42501', null, 'save_readiness_inputs cannot write another agency''s client');

-- clients table (keyed by id and agency_id, not client_id)
select lives_ok(
  $$insert into clients (agency_id, name) select a.id, v.n from agencies a, (values ('A2'), ('A3')) v (n) where a.name = 'agency-1'$$,
  'member can create clients in their own agency');
select throws_ok(
  $$insert into clients (agency_id, name) select agency2, 'x' from fx$$,
  '42501', null, 'member cannot create a client in another agency');
select throws_ok(
  $$update clients set agency_id = (select agency2 from fx) where id = (select a from fx)$$,
  '42501', null, 'member cannot move a client to another agency');
-- EN101: no member deletes a client row, not even an owner: Delete client puts it in Deleted, and the client-purge job removes it
select throws_ok($$delete from clients where name = 'A3'$$, '42501', null, 'an owner cannot hard-delete a client');

-- agencies, agency_members and packs: select only, writes are not even granted
select throws_ok($$insert into agencies (name) values ('mine')$$, '42501', null, 'member cannot create an agency');
select throws_ok($$update agencies set name = 'renamed'$$, '42501', null, 'member cannot rename an agency');
select throws_ok($$delete from agencies$$, '42501', null, 'member cannot delete an agency');
-- agencies.is_demo (the demo workspace flag) is written by service_role only: a member can read it but cannot set or flip it
select is((select is_demo from agencies), false, 'member can read is_demo, and an ordinary agency is not a demo');
select throws_ok($$update agencies set is_demo = true$$, '42501', null, 'member cannot flag their agency as a demo');
select throws_ok($$insert into agencies (name, is_demo) values ('mine', true)$$, '42501', null, 'member cannot create a demo agency');
select throws_ok(
  $$insert into agency_members (agency_id, user_id, role) select agency2, '11111111-1111-1111-1111-111111111111', 'owner' from fx$$,
  '42501', null, 'member cannot add themselves to another agency');
select throws_ok($$update agency_members set role = 'staff'$$, '42501', null, 'member cannot change roles');
select throws_ok($$delete from agency_members$$, '42501', null, 'member cannot remove members');
select throws_ok(
  $$insert into packs (key, version, archetype, name, definition) values ('p3', 1, 'a', 'P3', '{}')$$,
  '42501', null, 'member cannot publish a pack');
select throws_ok($$update packs set name = 'renamed'$$, '42501', null, 'member cannot edit a pack');
select throws_ok($$delete from packs$$, '42501', null, 'member cannot delete packs');

-- system-managed tables: members read them, the server writes them
select throws_ok(
  $$insert into sync_map (client_id, record_type, local_id, ghl_id) select a, 'contact', 2, 'forged' from fx$$,
  '42501', null, 'member cannot write sync_map');
select throws_ok(
  $$insert into ghl_connections (client_id, ghl_location_id) select a, 'forged' from fx$$,
  '42501', null, 'member cannot create a ghl connection');
select throws_ok(
  $$update ghl_connections set status = 'connected', requests_today = 0$$,
  '42501', null, 'member cannot edit a ghl connection');
select throws_ok($$delete from sync_errors$$, '42501', null, 'member cannot delete sync errors');

-- sync_jobs: members may only enqueue
select throws_ok(
  $$insert into sync_jobs (client_id, direction, mode, status, created_by)
    select a, 'export', 'full', 'running', '11111111-1111-1111-1111-111111111111' from fx$$,
  '42501', null, 'member cannot insert a sync job that is already running');
select throws_ok(
  $$insert into sync_jobs (client_id, direction, mode, status, created_by)
    select a, 'export', 'full', 'queued', '22222222-2222-2222-2222-222222222222' from fx$$,
  '42501', null, 'member cannot enqueue a sync job in someone else''s name');
select throws_ok(
  $$insert into sync_jobs (client_id, direction, mode, status, created_by)
    select c, 'export', 'full', 'queued', '11111111-1111-1111-1111-111111111111' from fx$$,
  '42501', null, 'member cannot enqueue a sync job for another agency''s client');
select lives_ok(
  $$insert into sync_jobs (client_id, direction, mode, status, created_by)
    select a, 'export', 'full', 'queued', '11111111-1111-1111-1111-111111111111' from fx$$,
  'member can enqueue a sync job for their own client');
select throws_ok($$update sync_jobs set status = 'done'$$, '42501', null, 'member cannot update a sync job');
select throws_ok($$delete from sync_jobs$$, '42501', null, 'member cannot delete a sync job');

-- ---------------------------------------------------------------- staff S and admin D of agency 1
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;

select throws_ok($$delete from clients where name = 'A2'$$, '42501', null, 'staff cannot delete a client');
select isnt_empty(
  $$update readiness_inputs set updated_by = '44444444-4444-4444-4444-444444444444' where contact_id = (select ca from fx) returning id$$,
  'assigned staff save readiness inputs on their client');

reset role;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;

select throws_ok($$delete from clients where name = 'A2'$$, '42501', null, 'nor can an admin (EN101)');

-- ---------------------------------------------------------------- member M2 of the other agency
reset role;
update agencies set is_demo = true where name = 'agency-2'; -- as service_role would
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;

select is(
  (select string_agg(first_name, ',') from contacts), 'cC',
  'the other agency''s member sees only their own contact');
select is((select is_demo from agencies), true, 'a member of a demo agency reads is_demo as true');

-- ---------------------------------------------------------------- catalog guards
reset role;

select is(
  has_column_privilege('authenticated', 'public.agencies', 'is_demo', 'insert,update')
    or has_column_privilege('anon', 'public.agencies', 'is_demo', 'select,insert,update'),
  false, 'API roles cannot write is_demo, and anon cannot read it');

select is(
  (select array_agg(has_function_privilege(r.role, f.sig, 'execute') order by f.sig, r.role)
   from (values ('private.accessible_client_ids()'), ('private.admin_agency_ids()'), ('private.admin_client_ids()'), ('private.agency_ids_with_role(text[])'),
                ('private.has_client_access(bigint)'), ('private.is_agency_admin(bigint)'), ('private.is_agency_member(bigint)'), ('private.is_any_agency_member()'),
                ('private.is_client_admin(bigint)'), ('private.module_client_ids(text)'), ('private.money_client_ids()'), ('private.require_client_access(bigint)'),
                ('private.require_client_admin(bigint)'), ('private.vault_client_ids()')) f (sig)
   cross join (values ('anon'), ('authenticated')) r (role)),
  array[false, true, false, true, false, true, false, true, false, true, false, true, false, true, false, true, false, true, false, true, false, true, false, true, false, true,
        false, true],
  'access helpers are executable by authenticated only');
select is(
  (select count(*) from pg_proc p
   where p.pronamespace = 'private'::regnamespace
     and p.proname in ('accessible_client_ids', 'admin_agency_ids', 'admin_client_ids', 'agency_ids_with_role', 'has_client_access', 'is_agency_admin',
                       'is_agency_member', 'is_any_agency_member', 'is_client_admin', 'module_client_ids', 'money_client_ids', 'require_client_access',
                       'require_client_admin', 'vault_client_ids')
     and p.prosecdef and p.provolatile = 's' and p.proconfig @> array['search_path=""']),
  14::bigint, 'access helpers are stable security definer with an empty search_path');
-- client_ids_of takes any user id (granted, it would list another member's clients); the backfill writes. Neither is granted.
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['private.backfill_client_assignments()', 'private.client_ids_of(uuid)']) f, unnest(array['anon', 'authenticated']) r),
  array[false, false, false, false], 'client_ids_of and backfill_client_assignments are executable by neither anon nor authenticated');
select is(
  (select array[has_function_privilege('anon', p.oid, 'execute'), has_function_privilege('authenticated', p.oid, 'execute'), p.prosecdef,
                p.proconfig @> array['search_path=""']]
   from pg_proc p where p.oid = 'public.save_readiness_inputs(bigint, bigint, jsonb)'::regprocedure),
  array[false, true, false, true], 'save_readiness_inputs is for members only, security invoker, with an empty search_path');
select is(
  (select count(*) from pg_policies where schemaname = 'public' and roles <> '{authenticated}'),
  0::bigint, 'every policy is scoped to authenticated');
select is(
  (select count(*) from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
     and not exists (select 1 from pg_policies p
                     where p.schemaname = 'public' and p.tablename = c.relname and p.cmd = 'SELECT')
     and c.relname not in ('partner_login_links', 'partner_sessions', 'partner_sign_in_tries', 'partner_notices', 'grant_jobs', 'grant_research_cache', 'grant_brief_build_inputs')),
  0::bigint, 'every public table has a select policy (but the partner portal''s links, sessions and tries, Task 94a, and grant_jobs, grants Task 5: no privilege, no policy)');
select is(
  (select count(*) from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
     and (select coalesce(string_agg(distinct p.cmd, ',' order by p.cmd), '')
          from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.permissive = 'PERMISSIVE')
         <> case
              when c.relname in ('agencies', 'agency_members', 'packs', 'ghl_connections', 'sync_errors', 'sync_map', 'client_assignments', 'audit_log', 'client_grants',
                                 'vault_documents', 'vault_values', 'vault_access_log', 'authorizations', 'submissions', 'deal_fees', 'commissions',
                                 'commission_events', 'client_fee_defaults', 'client_plans', 'usage_counters', 'workflow_versions', 'enrollments', 'step_runs',
                                 'enrollment_events', 'messages', 'connections', 'enrollment_jobs', 'phone_numbers', 'contact_dnd', 'calls', 'call_transcripts',
                                 'signing_requests', 'signing_signers', 'signing_events', 'invoices', 'payments', 'review_locations', 'reviews',
                                 'review_settings', 'ai_usage', 'client_messages', 'app_errors', 'health_problems', 'partner_programs', 'partners',
                                 'partner_users', 'partner_applications', 'partner_uploads', 'referrals', 'commission_rules', 'commission_lines', 'payouts', 'signing_bulk_sends', 'signing_bulk_items',
                                 'contact_scores', 'score_events', 'connect_invites', 'coupon_redemptions', 'recurring_invoices', 'subscriptions', 'conversations',
                                 'scheduled_messages', 'conversation_notes', 'client_business_hours', 'client_ai_replies', 'conversation_suggestions',
                                 'services', 'availability_schedules', 'availability_rules', 'availability_overrides', 'calendars', 'calendar_members',
                                 'calendar_busy', -- Task R5b-1: written by the service role only
                                 'calendar_groups', -- Task R5c-1: written by calendar_group_save and calendar_group_delete only
                                 'booking_payments', -- Task R5d-1: written by its definers and the service role only
                                 'appointment_series', -- Task R5d-2: written by its definers only
                                 'appointment_statuses', -- Task R5d-4: written by its definers only
                                 'person_google', -- Task R5c-3: written by the service role and my_google_disconnect only
                                 'business_audits', 'business_audit_checks', 'business_audit_evidence', 'business_audit_findings', 'business_audit_tests',
                                 'business_audit_observations', 'business_audit_optouts', 'business_audit_usage',
                                 'outbound_runs', 'outbound_leads', 'lead_facts', 'lead_signals', 'outbound_seen', -- R6a-1: the lead engine's definers write
                                 'outreach_checks', 'linkedin_notes', -- R6b-1, R6b-4: written by definers and the service role only
                                 'sender_domains', 'sender_mailboxes', -- R6c-2: written by the sender_* functions and the service role only
                                 'seed_tests', 'postmaster_entries', 'outreach_gates', 'outreach_source_stops', -- R6c-4: written by their definers and the health and gates jobs only
                                 'outreach_suggestions', -- R6e-1: written by the grading job and outreach_suggestion_decide only
                                 'receptionist_settings', 'receptionist_sessions', -- RXa-1: written by definers only
                                 'receptionist_knowledge', -- RXc-1: written by its definers only
                                 'receptionist_gaps', -- RXc-2: written by its definers only
                                 'number_port_steps', -- RXd-4: written by its definers only
                                 'business_audit_interviews', -- AR-1: written by its definers only
                                 'demo_prospects', -- DS-2: written by demo_prospect_save and demo_prospect_live only
                                 'vault_value_reviews', -- F1-2a: written by link_vault_value_set and vault_value_review_decide only
                                 'statement_reads', 'statement_periods', 'statement_flags', 'statement_figures', -- F1-3b: written by the reader's definers only
                                 'grant_workspaces', 'grant_workspace_staff', -- grants Task 1: written by the grant_workspace_* functions only
                                 'grant_documents', 'grant_settings', -- grants Task 2: written by the grant_document_* functions and grant_settings_save only
                                 'grant_facts', -- grants Task 3: written by the grant_fact_* and grant_facts_* functions only
                                 'grant_retention_policies', 'grant_retention_assignments', -- grants Task 4: written by the grant_retention_* functions only
                                 'grant_ai_runs', -- grants Task 7: written by grant_ai_run_add and grant_facts_save_extracted only
                                 'grant_research_runs', -- grants P3 Task 21: written by grant_research_run_add only
                                 'grant_sources', 'grant_opportunities', 'grant_opportunity_changes', 'grant_requirements',
                                 'grant_requirement_reviews', -- grants Task 13: written by the service role and the grant_opportunity_* and grant_requirement_* functions only
                                 'grant_funders', 'grant_funder_codes', -- grants P3 Task 4: written by grant_funder_upsert and grant_funder_code_set only
                                 'grant_knowledge_items', 'grant_knowledge_versions', 'grant_knowledge_sections', -- grants P3 Task 5: written by the grant_knowledge_* functions only
                                 'grant_awards', 'grant_award_links', 'grant_award_listings', -- grants P3 Task 10: written by the grant_award_* functions only
                                 'grant_ai_use_rules', -- grants P3 Task 15: written by the grant_ai_rule_* functions only; nothing deletes a rule
                                 'grant_funder_profiles', 'grant_profile_items', 'grant_profile_reviews', -- grants P3 Task 22: written by grant_profile_save and the grant_profile_* functions only
                                 'grant_strategy_briefs', 'grant_brief_claims', 'grant_brief_claim_refs', -- grants P3 Task 29: written by the grant_brief_* functions only
                                 'grant_assessments', -- grants P3 Task 31: written by grant_assessment_save only
                                 'grant_step_signoffs', -- grants P3 Task 33: written by grant_signoff_add only
                                 'grant_document_consents', -- grants P3 Task 39: written by grant_consent_record and grant_consent_revoke only
                                 'grant_service_disclosures', -- grants P3 Task 47: written by grant_disclosure_record and grant_disclosure_review only
                                 'grant_program_details', 'grant_program_candidates', 'grant_program_verifications', -- grants P3 Task 43a: written by the grant_program_* functions only
                                 'grant_watched_pages', 'grant_source_checks', -- grants P3 Task 49: written by grant_watched_page_add and grant_source_check_save only
                                 'grant_applications', 'grant_application_events', 'grant_eligibility_checks',
                                 'grant_eligibility_findings', -- grants Task 20: written by grant_application_start, grant_application_withdraw and grant_check_save only
                                 -- Phase 5
                                 'grant_milestones', -- Task 2: written by grant_milestone_add and grant_milestone_plan only
                                 'grant_package_items', -- Task 3: written by the grant_package_* functions only
                                 'grant_application_versions', -- Task 4: written by the grant_version_* functions only
                                 'grant_client_approvals', -- Task 7: written by grant_client_approval_record and grant_client_approval_revoke only
                                 'grant_approval_requests', -- Task 8 fix round 1: written by grant_approval_request_link only
                                 'grant_submissions', 'grant_funder_events', -- Task 9: written by grant_submission_record and grant_funder_event_record only
                                 'grant_outcomes', 'grant_closeouts', -- Task 10: written by grant_outcome_record and grant_closeout_record only
                                 'grant_writing_runs', -- Phase 4 Task 1: written by grant_writing_run_add only
                                 'grant_writer_inputs', 'grant_writer_refs', -- Phase 4 Task 3: written by grant_writer_input_seed and grant_writer_input_take only
                                 'grant_proposals', -- Phase 4 Task 4: written by grant_writing_start only
                                 'grant_proposal_sections', -- Phase 4 Task 6: written by the grant_plan_* functions only
                                 'grant_section_versions', 'grant_section_cites', 'grant_writer_requests', -- Phase 4 Task 9: written by grant_section_version_save and the grant_writer_request_* functions only
                                 'grant_budgets', 'grant_budget_lines', 'grant_budget_links', -- Phase 4 Task 14: written by the grant_budget_* functions only
                                 'grant_reviews', 'grant_review_criteria', 'grant_review_findings', -- Phase 4 Task 17: written by the grant_review_* and grant_finding_* functions only
                                 'grant_exports', -- Phase 4 Task 22: written by grant_export_create and grant_export_store only
                                 'grant_writer_signoffs', -- Phase 4 Task 23: written by grant_writer_signoff_add and grant_writing_stage_move only
                                 'funding_watches', -- F2-E: written by the watch's trigger and definers only
                                 'signing_copies', -- ES-2a (item 10): written by its definers only
                                 'client_ai_off', 'ai_runs', -- AIO-1: written by ai_switch_set, ai_run_begin and ai_run_finish only
                                 'client_ai_jobs_off', -- AIO-1 fix round 1, item 12: written by ai_job_set only
                                 'ai_rules', -- AIO-1 B2: written by ai_rule_add and ai_rule_change only
                                 'appointments') then 'SELECT' -- R5a-3 fix round 1: members change appointments only through the calendar functions
              when c.relname in ('partner_login_links', 'partner_sessions', 'partner_sign_in_tries', 'partner_notices', 'grant_jobs', 'grant_research_cache',
                                 'grant_brief_build_inputs') then '' -- grants Task 5: the service role's queue; P3 FR-2 L-6: a building brief's inputs
              when c.relname in ('sync_jobs', 'proposal_versions', 'authorization_texts', 'consents', 'signing_written_files') then 'INSERT,SELECT'
              when c.relname in ('client_billing', 'agency_offer', 'proposals', 'document_links', 'document_requests', 'offers', 'workflows', 'workflow_folders',
                                 'messaging_settings', 'clients', 'a2p_registrations', 'payment_settings', 'coupons')
                then 'INSERT,SELECT,UPDATE'
              when c.relname in ('tradeline_reports', 'conversation_stars',
                                 'appointment_lists') -- Task R5d-4: a person's own saved lists, never changed (removed and saved again)
                then 'DELETE,INSERT,SELECT'
              when c.relname = 'webhook_endpoints' then 'DELETE,SELECT,UPDATE'
              when c.relname = 'notifications' then 'SELECT,UPDATE'
              else 'DELETE,INSERT,SELECT,UPDATE'
            end),
  0::bigint, 'every table has exactly the policy verbs it is meant to allow');
select is(
  (select count(*) from pg_policies
   where schemaname = 'public' and tablename in ('agencies', 'agency_members', 'packs') and cmd <> 'SELECT'),
  0::bigint, 'agencies, agency_members and packs have select policies only');
select is(
  (select count(*) from pg_policies where schemaname = 'public' and cmd = 'UPDATE' and with_check is null),
  0::bigint, 'every update policy has a with check');
select is(
  (select count(*) from pg_policies where schemaname = 'public' and (qual ilike '%user_metadata%' or with_check ilike '%user_metadata%'))
  + (select count(*) from pg_proc p where p.pronamespace = 'private'::regnamespace and pg_get_functiondef(p.oid) ilike '%user_metadata%'),
  0::bigint, 'authorization never reads user_metadata');
select is(
  (select count(*) from pg_policies
   where schemaname = 'public'
     and tablename in (select table_name from information_schema.columns where table_schema = 'public' and column_name = 'client_id')
     and (qual ilike '%has_client_access%' or with_check ilike '%has_client_access%')),
  0::bigint, 'client table policies use the once-per-statement client list, not a per-row function call');

-- Objects created after this migration start closed (default privileges revoked)
create table public.zz_default_privileges_probe (id int);
select is(
  (select count(*) from aclexplode((select relacl from pg_class where oid = 'public.zz_default_privileges_probe'::regclass)) x
   join pg_roles g on g.oid = x.grantee where g.rolname in ('anon', 'authenticated', 'service_role')),
  0::bigint, 'new public tables start with no grants for API roles');
-- PUBLIC keeps its implicit execute on new functions (a schema-scoped default cannot remove it), so each
-- function migration must `revoke execute ... from public, anon` itself. This guard fails until it does.
-- Ruling 52 (amends ruling 12): the only public function anon may execute. Adding one needs a security review and a new ruling.
create temp table anon_allowed (fn regprocedure);
insert into anon_allowed values ('public.proposal_view(text, boolean)'), ('public.platform_brand()'); -- broker P0 Task 9: the brand on the sign-in page
select is((select count(*) from anon_allowed), 2::bigint, 'the anon allow-list has exactly two entries (ruling 52; broker P0 Task 9)');
select is(
  (select count(*) from pg_proc p
   where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')
     and p.oid not in (select fn from anon_allowed)),
  0::bigint, 'no function in public is executable by anon, except the allow-list');
select ok(has_function_privilege('anon', 'public.proposal_view(text, boolean)', 'execute'), 'anon executes proposal_view');
create function public.zz_default_privileges_fn() returns int language sql as 'select 1';
select is(
  (select count(*)
   from aclexplode((select coalesce(proacl, acldefault('f', proowner)) from pg_proc
                    where oid = 'public.zz_default_privileges_fn()'::regprocedure)) x
   join pg_roles g on g.oid = x.grantee where g.rolname in ('anon', 'authenticated')),
  0::bigint, 'new public functions get no explicit grant for anon or authenticated');

select * from finish();
rollback;
