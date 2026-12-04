begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(38);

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

-- Per-client access (GHL parity Task 19): staff reach only the clients they are assigned to; owners and admins reach every
-- client of their agency; settings and client details are written by owners and admins only.
-- Fixtures (superuser; rolled back at the end). Agency 1 has clients A and B, agency 2 has client C.
-- M  = owner of agency 1   D = admin of agency 1   SA = staff of agency 1 (assigned to A)   S2 = staff (assigned to A and B)
-- S0 = staff of agency 1 (no assignment)
-- M2 = owner of agency 2   O = outsider, member of no agency
-- Every client table gets one row per client, so each leak or hidden check below is a real control.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
    ('agency-1', '77777777-7777-7777-7777-777777777777', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name)
  select a.id, v.n from agencies a
  join (values ('agency-1', 'A'), ('agency-1', 'B'), ('agency-2', 'C')) v (an, n) on v.an = a.name;
insert into locations (client_id, name) select id, 'loc' from clients;
insert into companies (client_id, name) select id, 'co' from clients;
insert into contacts (client_id, first_name) select id, 'c' || name from clients;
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
insert into ghl_connections (client_id, ghl_location_id) select id, 'access-loc-' || name from clients;
insert into sync_jobs (client_id, direction, mode, status) select id, 'export', 'full', 'done' from clients;
insert into sync_errors (client_id, job_id, record_type, message) select client_id, id, 'contact', 'boom' from sync_jobs;
insert into sync_map (client_id, record_type, local_id, ghl_id) select id, 'contact', 1, 'g' || name from clients;
insert into client_billing (client_id) select id from clients;
insert into proposals (client_id, opportunity_id) select client_id, id from opportunities;
insert into proposal_versions (proposal_id, client_id, version, content, valid_until)
  select id, client_id, 1, '{"v":1}', current_date from proposals;
insert into audit_log (agency_id, client_id, action) select agency_id, id, 'client.updated' from clients;
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select id, 'bank_statement', 'bank-statement-1.pdf', 'application/pdf', 1, 'stored', 'staff', id || '/' || gen_random_uuid() from clients;
insert into vault_values (client_id, contact_id, kind, last4) select client_id, id, 'ssn', '6789' from contacts;
-- Task F1-2a: a number given on the portal, waiting for review (C1): the vault grant's, so owners and admins read it, staff do not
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
-- consent records: a text per client, then an authorization under it
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select id, 'data_sharing', 'Sharing', 'Text', sha256('Text'::bytea), '11111111-1111-1111-1111-111111111111' from clients;
insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status)
  select t.client_id, c.id, t.kind, t.id, t.body_sha256, 'granted' from authorization_texts t join contacts c on c.client_id = t.client_id;
-- document links: a link per contact, and a requested document
insert into document_links (client_id, contact_id, token_hash, expires_at)
  select client_id, id, sha256(convert_to('access-' || id, 'UTF8')), now() + interval '14 days' from contacts;
insert into document_requests (client_id, link_id, kind, position, title, class)
  select client_id, id, 'document', 1, 'Bank statements', 'bank_statement' from document_links;
-- business credit: a tradeline per deal (not approved, so no file-check task), and a verified report of it
insert into tradelines (client_id, opportunity_id, vendor, type) select client_id, id, 'Uline', 'net_terms' from opportunities;
insert into tradeline_reports (client_id, tradeline_id, bureau, seen_on, source_note) select client_id, id, 'dnb', current_date, 'D&B file' from tradelines;
-- the readiness checklist's inputs: one dated row per contact
insert into readiness_inputs (client_id, contact_id) select client_id, id from contacts;
-- a state registration per client (records only, FR36)
insert into registrations (client_id, state, kind, status) select id, 'MO', 'commercial_broker', 'active' from clients;
-- lenders: a lender per client with a program, criteria and an agreement (no document), its commission rule (money rule); the broker
-- profile
insert into lenders (client_id, name, class) select id, 'Lender', 'term' from clients;
insert into lender_programs (client_id, lender_id, key, name) select client_id, id, 'program', 'Program' from lenders;
insert into lender_criteria (client_id, lender_id, product) select client_id, id, 'Term loan' from lenders;
insert into lender_agreements (client_id, lender_id) select client_id, id from lenders;
insert into lender_commission_rules (client_id, agreement_id, rate_bp) select client_id, id, 300 from lender_agreements;
insert into broker_profiles (client_id) select id from clients;
-- submissions: one per deal with its lender, a stip, and an offer still being entered
insert into submissions (client_id, opportunity_id, lender_id, product, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', '{}' from opportunities o join lenders l on l.client_id = o.client_id;
insert into submission_stips (client_id, submission_id, title) select client_id, id, 'Voided check' from submissions;
insert into offers (client_id, submission_id, opportunity_id) select client_id, id, opportunity_id from submissions;
-- F2-D: a current advance per deal, read by every member of the client
insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, source, as_of) select client_id, id, 'Fixture Lender', 100, 'client', '2026-10-01' from opportunities;
-- F2-E: a 120-day watch per deal (written by the watch's trigger and definers only), read by every member of the client
insert into funding_watches (client_id, opportunity_id, starts_on, ends_on) select client_id, id, '2026-10-01', date '2026-10-01' + 120 from opportunities;
-- money (written by deal_mark_funded and the money functions only, FR49; read under the money rule): a fee line and a commission per deal
insert into deal_fees (client_id, opportunity_id, base_cents, rate_bp) select client_id, id, 5000000, 1000 from opportunities;
insert into commissions (client_id, opportunity_id, lender_id) select o.client_id, o.id, l.id from opportunities o join lenders l on l.client_id = o.client_id;
insert into commission_events (client_id, commission_id, kind, cents, on_date, reason) select client_id, id, 'clawback', 100, '2026-10-01', 'Fixture' from commissions;
-- the engine (Task 3): a workflow with a version, a run with a step run and a run event, and a closed day
insert into workflows (client_id, name, draft) select id, 'W', '{}' from clients;
insert into workflow_versions (client_id, workflow_id, version, definition) select client_id, id, 1, '{}' from workflows;
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id)
  select v.client_id, v.workflow_id, v.id, k.id, 'contact', k.id from workflow_versions v join contacts k on k.client_id = v.client_id;
insert into step_runs (client_id, enrollment_id, node_id, visit_no, status) select client_id, id, 'n_abc123', 1, 'done' from enrollments;
insert into enrollment_events (client_id, enrollment_id, workflow_id, version, kind) select client_id, id, workflow_id, 1, 'started' from enrollments;
insert into client_closed_days (client_id, label, starts_on, ends_on) select id, 'Closed', '2026-12-25', '2026-12-25' from clients;
insert into workflow_folders (client_id, name) select id, 'Folder' from clients; -- Task 97
-- a bulk add (Task 77)
insert into enrollment_jobs (client_id, workflow_id, selection_label, total, start_at) select client_id, id, 'List', 1, now() from workflows;
-- messaging (Task 5): a message per contact, a connection and the sending rules per client
insert into messages (client_id, contact_id, channel, direction, purpose, status, body) select client_id, id, 'sms', 'out', 'transactional', 'sent', 'Hi' from contacts;
insert into connections (client_id, provider) select id, 'google' from clients;
insert into messaging_settings (client_id) select id from clients;
-- the client's Twilio numbers (Task 27): one per client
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
-- saved replies and Send later (Task R4a-2): one of each per client (the message above made a conversation per contact)
insert into snippets (client_id, name, body) select id, 'Hello', 'Hi there' from clients;
insert into scheduled_messages (client_id, conversation_id, contact_id, channel, body, send_at, created_by)
  select client_id, id, contact_id, 'sms', 'Later', now() + interval '1 day', gen_random_uuid() from conversations;
-- internal notes (Task R4a-3): one per conversation
insert into conversation_notes (client_id, conversation_id, author_user_id, body) select client_id, id, gen_random_uuid(), 'A note' from conversations;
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
-- Task R5b-1: Google busy times (written by the service role only): one person's row per client
insert into calendar_busy (client_id, user_id) select client_id, user_id from calendar_members;
-- Task R5c-1: calendar groups (written by calendar_group_save only): one per client
insert into calendar_groups (client_id, name, slug) select id, 'Visits', 'visits' from clients;
-- the audit tool (Audit Task 2; written by the audit functions and the worker only): an audit per company with a check, evidence, a lack
-- on that evidence, a test and an observation (one of each per client)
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
-- client messages (Task 72; queued by client_message_queue, written by the engine): one per contact
insert into client_messages (client_id, contact_id, template, content_class, fallback_title, due_at)
  select client_id, id, 'status_update', 'status', 'Send the client: An update on your file', now() from contacts;
-- the partner portal (Task 94a; written by its definer functions and the service role): a program, a partner, its person, a sign-in link
-- and a session per client (links and sessions: the service role only)
insert into partner_programs (client_id, name) select id, 'Program ' || name from clients;
insert into partners (client_id, code, name, kind) select id, 'P-0001', 'Partner of ' || name, 'iso' from clients;
insert into partner_users (client_id, partner_id, name, email) select client_id, id, 'Pat', 'pat-' || client_id || '@example.com' from partners;
insert into partner_login_links (client_id, partner_user_id, token_hash, expires_at)
  select client_id, id, extensions.digest('link-' || id, 'sha256'), now() + interval '15 minutes' from partner_users;
insert into partner_sessions (id_hash, client_id, partner_user_id, expires_at)
  select extensions.digest('session-' || id, 'sha256'), client_id, id, now() + interval '7 days' from partner_users;
-- broker P1 Task 1: an agent's signup request per client (written by its definers; members read it)
insert into partner_applications (client_id, name, company, email, phone, status, ip_hash)
  select id, 'Ann Agent', 'Agent Co', 'ann-' || id || '@example.com', '+12125550100', 'waiting', extensions.digest('ip', 'sha256') from clients;
-- referrals (Task 94b; written by the partner side's definers): one per partner, for the client's first contact
insert into referrals (client_id, partner_id, source, contact_id, first_name, last_name, business_name, purpose, outcome, consent_version, consent_sha256)
  select x.client_id, x.id, 'form', (select min(k.id) from contacts k where k.client_id = x.client_id), 'Owner', 'One', 'Business', 'Equipment',
         'existing_contact', 'v2', repeat('a', 64) from partners x;
-- broker P1 Task 4: an agent's upload per referral (written by the partner side's definers; members read it)
insert into partner_uploads (client_id, referral_id, vault_document_id)
  select r.client_id, r.id, (select min(d.id) from vault_documents d where d.client_id = r.client_id) from referrals r;
-- broker P1 Task 8: an agent's notice per referral (the service role's outbox only)
insert into partner_notices (client_id, referral_id, kind, key) select client_id, id, 'received', 'fixture:' || id from referrals;
-- partner commissions (Task 94d; written by the money definers and the fee trigger): the program rate, a payout and its paid line
insert into commission_rules (client_id, kind, rate_bp) select id, 'percent', 1000 from clients;
insert into payouts (client_id, partner_id, total_cents, paid_on, method) select client_id, id, 100, '2026-10-01', 'check' from partners;
insert into commission_lines (client_id, partner_id, referral_id, kind, amount_cents, status, payout_id)
  select r.client_id, r.partner_id, r.id, 'earned', 100, 'paid', p.id from referrals r join payouts p on p.client_id = r.client_id and p.partner_id = r.partner_id;
-- do not disturb (Task 28b; written by contact_dnd_set, contact_dnd_auto and the opt-out functions only): one row per contact
insert into contact_dnd (client_id, contact_id, channel, source) select client_id, id, 'sms', 'manual' from contacts;
-- A2P registrations (Task 29; owners and admins write the form, the engine the rest): one per client
insert into a2p_registrations (client_id, form, brand_type) select id, '{}', 'standard' from clients;
-- team alerts (Task 82; a member reads only their own): A and B one each for SA, M and D (the staff, owner and admin checks), C one for M2
insert into notifications (client_id, user_id, text, engine_key)
  select c.id, u.u::uuid, 'Alert', 'fixture:' || u.u from clients c
  join (values ('A', '44444444-4444-4444-4444-444444444444'), ('A', '11111111-1111-1111-1111-111111111111'), ('A', '55555555-5555-5555-5555-555555555555'),
               ('B', '44444444-4444-4444-4444-444444444444'), ('B', '11111111-1111-1111-1111-111111111111'), ('B', '55555555-5555-5555-5555-555555555555'),
               ('C', '22222222-2222-2222-2222-222222222222')) u (n, u) on u.n = c.name;
-- signing (Task 84a; written by the signing functions only): a request per contact on the client's document, its signer and a sent event
insert into signing_requests (client_id, contact_id, title, source, original_document_id, original_sha256, page_count)
  select k.client_id, k.id, 'Agreement', 'upload', d.id, sha256('x'::bytea), 1 from contacts k join vault_documents d on d.client_id = k.client_id;
insert into signing_signers (client_id, request_id, email, token_hash, expires_at)
  select client_id, id, 'a@example.com', sha256(convert_to('access-sign-' || id, 'UTF8')), now() + interval '30 days' from signing_requests;
insert into signing_events (client_id, signer_id, kind) select client_id, id, 'sent' from signing_signers;
-- Task 85a: each request has a second signer, waiting for its turn (no link yet)
insert into signing_signers (client_id, request_id, position, role, email, status)
  select client_id, id, 2, 'Countersigner', 'b@example.com', 'waiting' from signing_requests;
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
-- Task ES-2a (item 10): a copy-only recipient per request
insert into signing_copies (client_id, request_id, position, email) select client_id, id, 1, 'copy@example.com' from signing_requests;
-- appointments (Task 22): one per contact, members write them like tasks
insert into appointments (client_id, contact_id, title, starts_at, ends_at) select client_id, id, 'Visit', now() + interval '1 day', now() + interval '25 hours' from contacts;
-- Task R5d-1: a paid booking's deposit per appointment (written by its definers and the service role only; members read, the Calendar shows it)
insert into booking_payments (client_id, appointment_id, price_cents, deposit_cents) select client_id, id, 100, 50 from appointments;
-- Task R5d-2: a repeating booking per contact (written by its definers only; members read, the Calendar says its rule)
insert into appointment_series (client_id, contact_id, title, minutes, timezone, anchor_local, freq, every, weekdays)
  select client_id, id, 'Visit', 60, 'America/Chicago', (current_date + 1) + time '09:00', 'weekly', 1, array[extract(dow from current_date + 1)::smallint] from contacts;
-- Task R5d-4: a custom status per client, shown by its appointment (written by its definers only; members read); a saved list per client,
-- its owner's (each person reads their own only, so the per-client counts below leave the table out, as person_google)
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
-- webhooks in (Task 11): an inbound endpoint per client
insert into webhook_endpoints (client_id, direction, name, public_id) select id, 'in', 'Hook', rpad('access' || name, 24, 'x') from clients;
-- the default client fee (Task 36, FR59; written by client_fee_default_set only, read under the money rule): one per client
insert into client_fee_defaults (client_id, fee_bp) select id, 1200 from clients;
-- plans (written by client_plan_set and client_internal_set only, read by owners and admins): own accounts
insert into client_plans (client_id, internal) select id, true from clients;
-- AI use counted per client and month (written by usage_take only, read by owners and admins): one counter per client
insert into usage_counters (client_id, metric, month, used) select id, 'ai_messages', date_trunc('month', now())::date, 1 from clients;
-- the lead engine (Task R6a-1; written by its definer functions and the service role only, read by everyone who reaches the client): a
-- run per client, a lead with a fact and a signal, and a seen key
insert into outbound_runs (client_id, kind, name) select id, 'prospecting', 'Run' from clients;
insert into outbound_leads (client_id, run_id, state) select client_id, id, 'check' from outbound_runs;
insert into lead_facts (client_id, lead_id, kind, value, source_kind) select client_id, id, 'site', '{}', 'site' from outbound_leads;
insert into lead_signals (client_id, lead_id, kind, strength) select client_id, id, 'no_booking', 3 from outbound_leads;
insert into outbound_seen (client_id, key_kind, key_hash, lead_id, reason) select client_id, 'domain', sha256(('access' || id)::bytea), id, 'not_finished' from outbound_leads;
-- Task R6b-1: a lead's first-email check (written by outreach_check_save only)
insert into outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, rules_result)
  select client_id, id, 'draft', 1, 1, repeat('a', 64), '{}', 'Trifecta', 'passed' from outbound_leads;
-- Task R6b-4: a lead's LinkedIn note task (written by linkedin_note_save and linkedin_note_mark only)
insert into linkedin_notes (client_id, lead_id, profile_url, structure, note) select client_id, id, 'https://www.linkedin.com/in/rls-' || id, '{}', 'Hi' from outbound_leads;
-- Task R6c-2: an outreach domain and a mailbox on it (written by the sender_* functions and the service role only)
insert into sender_domains (client_id, domain) select id, 'outreach' || id || '.example' from clients;
insert into sender_mailboxes (client_id, domain_id, first_name, last_name) select client_id, id, 'Dana', 'Reyes' from sender_domains;
-- Task R6c-4: a seed test, a spam-rate entry and a gate (written by their definers and the health and gates jobs only)
insert into seed_tests (client_id, mailbox_id, sent_at, results)
  select client_id, id, now(), '{"gmail_1": "inbox", "gmail_2": "inbox", "google_workspace": "inbox", "outlook_1": "inbox", "outlook_2": "inbox", "microsoft_365": "inbox", "godaddy": "inbox", "yahoo": "inbox"}'
  from sender_mailboxes;
insert into postmaster_entries (client_id, domain_id, week_start) select client_id, id, '2026-10-19' from sender_domains;
insert into outreach_gates (client_id, domain_id, gate, result) select client_id, id, 1, 'pending' from sender_domains;
insert into outreach_source_stops (client_id, address_source, reason) select distinct client_id, 'paid', 'gate_1' from sender_domains;
-- Task R6e-1: a weekly suggestion (written by the grading job and its definers only)
insert into outreach_suggestions (client_id, run_id, step, phrase, counts, sample_now, sample_suggested, week)
  select client_id, id, 1, 'offer_booking', '{}', 'Now', 'Suggested', '2026-10-26' from outbound_runs;
-- Task DS-2: a demo prospect per client (written by demo_prospect_save only; owners read it)
insert into demo_prospects (agency_id, client_id, business_name, trade) select agency_id, id, 'Prospect ' || id, 'hvac' from clients;
-- grants Task 1: a grant workspace per client's company (written by the grant_workspace_* functions only); its staff rows come after
-- the assignments below
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
-- grants Task 2: each client's first vault document as grant evidence of its first company's workspace (written by the grant_document_*
-- functions only)
update vault_documents d set company_id = w.company_id
  from (select distinct on (client_id) client_id, company_id from grant_workspaces order by client_id, id) w
  where w.client_id = d.client_id and d.id = (select min(x.id) from vault_documents x where x.client_id = d.client_id);
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select w.client_id, w.company_id, w.id, d.id, 'other' from grant_workspaces w join vault_documents d on d.client_id = w.client_id and d.company_id = w.company_id;
-- grants Task 3: a fact in each workspace (written by the grant_fact_* and grant_facts_* functions only)
insert into grant_facts (client_id, workspace_id, field_key, claim, value, source) select client_id, id, 'state', 'Based in Texas', '"TX"', 'staff_entry' from grant_workspaces;
-- grants Task 7: a run on each linked document (written by grant_ai_run_add only)
insert into grant_ai_runs (client_id, workspace_id, document_id, outcome) select client_id, workspace_id, vault_document_id, 'ok' from grant_documents;
-- grants Phase 3 Task 21: a public research run on each client (written by grant_research_run_add only)
insert into grant_research_runs (client_id, workflow, step, prompt_version, outcome) select id, 'source_extract', 'extract', 'extract-2', 'ok' from clients;
-- grants Task 4: each workspace takes its agency's example policy (the first workspace seeds it; written by the grant_retention_* functions only)
insert into grant_retention_assignments (client_id, workspace_id, policy_id)
  select w.client_id, w.id, p.id from grant_workspaces w join clients c on c.id = w.client_id join grant_retention_policies p on p.owner_agency_id = c.agency_id;
-- grants Task 5: a job for each client (the service role's only, so no member sees it; owners and admins read codes via grant_job_status)
insert into grant_jobs (client_id, kind, payload) select id, 'recheck', '{}' from clients;
-- grants Task 20: each workspace's application on a public record, its event and a check (written by grant_application_start,
-- grant_application_withdraw and grant_check_save only)
insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash)
  values ('grants_gov', 'access-1', 'live', 'A grant', 'https://grants.gov/search-results-detail/1', 'posted', 'h1');
insert into grant_applications (client_id, workspace_id, opportunity_id)
  select w.client_id, w.id, o.id from grant_workspaces w, grant_opportunities o where o.source_id = 'access-1';
insert into grant_application_events (client_id, workspace_id, application_id, to_stage)
  select client_id, workspace_id, id, 'discovered' from grant_applications;
insert into grant_eligibility_checks (client_id, workspace_id, application_id, opportunity_id, decision, opportunity_status, opportunity_hash,
                                      engine_version, trigger, checked_at)
  select client_id, workspace_id, id, opportunity_id, 'needs_verification', 'open', 'h1', 'grants-eligibility-1', 'manual', now() from grant_applications;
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
-- grants Phase 3 Task 47: on each application's grant, the client told it may pay for our services (written by grant_disclosure_record and
-- grant_disclosure_review only)
insert into grant_service_disclosures (client_id, workspace_id, opportunity_id, disclosure_version, client_person_name, told_how, told_at)
  select client_id, workspace_id, opportunity_id, 1, 'Ines Rivera', 'phone', now() from grant_applications;
-- the pack create_client_with_pack applies below
insert into packs (key, version, archetype, name, definition) values
  ('testpack', 1, 'job-estimate', 'Test pack',
   '{"pipelines": [{"key": "sales", "name": "Sales", "stages": [{"key": "new_lead", "name": "New Lead", "kind": "open"}]}]}');

create temp table fx as
select
  (select id from agencies where name = 'agency-1') as agency1,
  (select id from agencies where name = 'agency-2') as agency2,
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'B') as b,
  (select id from clients where name = 'C') as c,
  '11111111-1111-1111-1111-111111111111'::uuid as m,
  '22222222-2222-2222-2222-222222222222'::uuid as m2,
  '33333333-3333-3333-3333-333333333333'::uuid as o,
  '44444444-4444-4444-4444-444444444444'::uuid as sa,
  '55555555-5555-5555-5555-555555555555'::uuid as d,
  '66666666-6666-6666-6666-666666666666'::uuid as s2,
  '77777777-7777-7777-7777-777777777777'::uuid as s0;
grant select on fx to authenticated;

-- ---------------------------------------------------------------- test helpers
-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- Rows of one client that the current role sees, per client table: every public table with a client_id column, read from the
-- catalog (a new table is checked without editing this file), plus clients (keyed by id).
create function pg_temp.counts(p_client bigint) returns table (name text, n bigint) language plpgsql as $$
declare
  t record;
begin
  for t in
    select c.table_name::text as tname, 'client_id' as col
    from information_schema.columns c
    where c.table_schema = 'public' and c.column_name = 'client_id'
      -- a table the role holds no privilege on (the partner portal's links and sessions, Task 94a) shows it nothing
      and case when c.table_schema = 'public' then has_any_column_privilege(format('public.%I', c.table_name), 'SELECT') else false end
      -- Task R5c-3: a person's own Google, read by that person alone, whoever else reaches the client (person_google.test.sql)
      and c.table_name <> 'person_google'
      -- Task R5d-4: a person's own saved appointment lists, likewise (appointment_statuses.test.sql)
      and c.table_name <> 'appointment_lists'
    union all
    select 'clients', 'id'
  loop
    name := t.tname;
    execute format('select count(*) from public.%I where %I = $1', t.tname, t.col) into n using p_client;
    return next;
  end loop;
end $$;

-- the client tables where the current role sees at least one row of p_client
create function pg_temp.leaks(p_client bigint) returns text[] language sql as $$
  select coalesce(array_agg(name order by name collate "C") filter (where n > 0), '{}') from pg_temp.counts(p_client)
$$;

-- the client tables where the current role sees no row of p_client
create function pg_temp.hidden(p_client bigint) returns text[] language sql as $$
  select coalesce(array_agg(name order by name collate "C") filter (where n = 0), '{}') from pg_temp.counts(p_client)
$$;

-- the client tables only owners and admins read (assigned staff do not), as far as they exist yet
create function pg_temp.admin_only() returns text[] language sql as $$
  select coalesce(array_agg(t order by t collate "C"), '{}')
  from unnest(array['a2p_registrations', 'audit_log', 'client_billing', 'client_fee_defaults', 'client_grants', 'client_plans', 'commission_events', 'commission_lines', 'commission_rules', 'commissions', 'connect_invites', 'contact_merges', 'deal_fees', 'lender_commission_rules', 'payouts', 'proposal_versions',
                    'proposals', 'signing_template_contents', 'usage_counters', 'vault_access_log', 'vault_value_reviews',
                    'statement_figures', 'statement_flags', 'statement_periods', 'statement_reads', -- F1-3b: the vault grant's (G1)
                    'grant_ai_runs', -- grants fix wave C (L1): AI cost and tokens are the owners' and admins'
                    'grant_writing_runs', -- Phase 4 Task 1: likewise for the writer's runs
                    'grant_research_runs', -- grants Phase 3 Task 21: research cost by workflow, the same
                    'ai_runs', -- AIO-1: the AI activity ledger is owners' and admins' (staff see only that AI is off, client_ai_off)
                    'client_ai_jobs_off', -- AIO-1 fix round 1, item 12: the job switches are Settings, AI's (owners and admins)
                    'ai_rules']) t -- AIO-1 B2: the standing rules are Settings, AI's (owners and admins); members propose through ai_rule_add
  where to_regclass('public.' || t) is not null
$$;

-- the client tables only owners read (admins and staff do not): DS-2's demo line, owners only
create function pg_temp.owner_only() returns text[] language sql as $$
  select array['demo_prospects']
$$;

-- as superuser: the client tables missing a fixture row for A, B or C (a new client table must add one per client here)
create function pg_temp.tables_without_fixture() returns text[] language sql as $$
  select coalesce(array_agg(distinct t order by t), '{}')
  from fx, unnest(pg_temp.hidden(fx.a) || pg_temp.hidden(fx.b) || pg_temp.hidden(fx.c)) t
$$;

-- as superuser: has_client_access(id) and "id in accessible_client_ids()" give the same answer for every user (with and without
-- MFA) and every client
create function pg_temp.helpers_agree() returns boolean language plpgsql as $$
declare
  r record;
  v_bad bigint := 0;
  v_n bigint;
begin
  for r in select u, l from fx, unnest(array[fx.m, fx.m2, fx.o, fx.sa, fx.d, fx.s2, fx.s0]) u, unnest(array['aal1', 'aal2']) l loop
    perform set_config('request.jwt.claims', json_build_object('sub', r.u, 'session_id', r.u, 'aal', r.l)::text, true);
    select count(*) into v_n from public.clients c
    where private.has_client_access(c.id) is distinct from (c.id in (select private.accessible_client_ids()));
    v_bad := v_bad + v_n;
  end loop;
  return v_bad = 0;
end $$;

-- ---------------------------------------------------------------- backfill (superuser, a fresh state: no assignment yet)
-- T is the agency's own client (pack ai-agency): its deals hold the agency's fees, so the backfill gives staff no access to it.
delete from client_assignments;
insert into clients (agency_id, name, pack_key) select agency1, 'T', 'ai-agency' from fx;

select is(private.backfill_client_assignments(), 6, 'backfill inserts one row per staff member and client of their agency');
select set_eq(
  $$select user_id, client_id from client_assignments$$,
  $$select sa, a from fx union all select sa, b from fx union all select s2, a from fx
    union all select s2, b from fx union all select s0, a from fx union all select s0, b from fx$$,
  'backfill pairs are staff × their own agency''s clients');
select is(
  (select count(*) from client_assignments where client_id = (select id from clients where name = 'T')), 0::bigint,
  'backfill does not assign staff to an ai-agency client');
select is(private.backfill_client_assignments(), 0, 'backfill is idempotent');

-- The assignments the rest of this file uses: SA on A, S2 on A and B. M2 on C needs no assignment to read (an owner reaches every
-- client of the agency); the row is the client_assignments fixture for C. D (admin) holds no assignment, so the owner/admin checks
-- below cover both A and B without one.
delete from clients where name = 'T';
delete from client_assignments;
insert into client_assignments (agency_id, client_id, user_id)
  select agency1, a, sa from fx
  union all select agency1, a, s2 from fx
  union all select agency1, b, s2 from fx
  union all select agency2, c, m2 from fx;
-- client_grants rows need their assignment (and go with it), so they come after the assignments above: S2 on A and B, M2 on C
insert into client_grants (client_id, user_id, kind)
  select a, s2, 'money' from fx
  union all select b, s2, 'money' from fx
  union all select c, m2, 'vault' from fx;
-- grant_workspace_staff rows need their assignment too (and go with it): each assignment above, on its client's workspace
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, a.user_id from grant_workspaces w join client_assignments a on a.client_id = w.client_id;

select is(pg_temp.tables_without_fixture(), '{}'::text[], 'every client table has a fixture row for A, B and C');

-- ---------------------------------------------------------------- staff SA (assigned to A, MFA done)
do $$ begin perform pg_temp.as((select sa from fx), 'aal2'); end $$;

select is(pg_temp.leaks((select b from fx)), '{}'::text[], 'staff on A sees nothing of B in any client table');
select is(pg_temp.hidden((select a from fx)), (select array_agg(t order by t collate "C") from unnest(pg_temp.admin_only() || pg_temp.owner_only()) t),
  'staff on A sees every client table of A except admin-only and owner-only ones');

-- ---------------------------------------------------------------- staff S0 (no assignment, MFA done; Review Focus 1)
do $$ begin perform pg_temp.as((select s0 from fx), 'aal2'); end $$;

select is(pg_temp.leaks((select a from fx)) || pg_temp.leaks((select b from fx)), '{}'::text[], 'staff with no assignment sees no row in any client table');
select is((select count(*) from clients), 0::bigint, 'staff with no assignment sees no client');

-- ---------------------------------------------------------------- owner M, then admin D (MFA done, no assignment needed)
do $$ begin perform pg_temp.as((select m from fx), 'aal2'); end $$;

select is(pg_temp.hidden((select a from fx)) || pg_temp.hidden((select b from fx)), '{}'::text[], 'owner/admin read both clients without assignments (owner)');
select is(pg_temp.leaks((select c from fx)), '{}'::text[], 'owner of agency 1 sees nothing of agency 2');

do $$ begin perform pg_temp.as((select d from fx), 'aal2'); end $$;

select is(pg_temp.hidden((select a from fx)) || pg_temp.hidden((select b from fx)), pg_temp.owner_only() || pg_temp.owner_only(),
  'owner/admin read both clients without assignments (admin), except owner-only tables');

-- ---------------------------------------------------------------- owner M without MFA; outsider O
do $$ begin perform pg_temp.as((select m from fx), 'aal1'); end $$;

select is(pg_temp.leaks((select a from fx)), '{}'::text[], 'aal1 member reaches no client');

do $$ begin perform pg_temp.as((select o from fx), 'aal2'); end $$;

select is(pg_temp.leaks((select a from fx)), '{}'::text[], 'outsider reaches no client');

-- ---------------------------------------------------------------- an assignment removed, then restored
reset role;
delete from client_assignments where user_id = (select sa from fx);
do $$ begin perform pg_temp.as((select sa from fx), 'aal2'); end $$;

select is(pg_temp.leaks((select a from fx)), '{}'::text[], 'removing an assignment cuts access on the next query');

reset role;
insert into client_assignments (agency_id, client_id, user_id) select agency1, a, sa from fx;

select ok(pg_temp.helpers_agree(), 'has_client_access(id) equals id in accessible_client_ids() for every user and client');
-- superuser: as SA the insert is refused earlier (42501, no insert grant), so the foreign key is checked here
select throws_ok(
  $$insert into client_assignments (agency_id, client_id, user_id) select agency1, c, sa from fx$$,
  '23503', null, 'cannot assign a member to another agency''s client');

delete from agency_members where user_id = (select s2 from fx);
select is((select count(*) from client_assignments where user_id = (select s2 from fx)), 0::bigint, 'removing a member removes their assignments');

-- ---------------------------------------------------------------- staff SA: settings and client details are owner/admin-only
do $$ begin perform pg_temp.as((select sa from fx), 'aal2'); end $$;

select throws_ok(
  $$insert into field_definitions (client_id, object, key, label, type) select a, 'contact', 'k2', 'K2', 'text' from fx$$,
  '42501', null, 'staff cannot add a field');
select is_empty($$update pipelines set name = 'x' where client_id = (select a from fx) returning id$$, 'staff cannot rename a pipeline');
select throws_ok($$update clients set name = 'x' where id = (select a from fx)$$, '42501', null, 'staff cannot edit client details (QF-3 SA5: no column grant)');
select throws_ok(
  $$select create_client_with_pack((select agency1 from fx), 'X', 'UTC', '{"name":"L"}', 'testpack', 1)$$,
  '42501', null, 'staff cannot create a client');

-- ---------------------------------------------------------------- admin D
do $$ begin perform pg_temp.as((select d from fx), 'aal2'); end $$;

select isnt_empty($$update pipelines set name = 'x' where client_id = (select a from fx) returning id$$, 'an admin renames a pipeline');
select ok(
  (select create_client_with_pack((select agency1 from fx), 'X', 'UTC', '{"name":"L"}', 'testpack', 1)) is not null,
  'admin creates a client and sees it');

-- ---------------------------------------------------------------- require_client_access / require_client_admin
-- The private schema is closed to API roles, so these run as superuser with the actor's claims.
do $$ begin perform pg_temp.as((select sa from fx), 'aal2'); end $$;
reset role;

select throws_ok($$select private.require_client_admin((select a from fx))$$, 'CR007', null, 'staff on A is refused as not owner or admin');
select throws_ok($$select private.require_client_admin((select b from fx))$$, '42501', null, 'staff cannot reach B');
select lives_ok($$select private.require_client_access((select a from fx))$$, 'assigned staff passes require_client_access');

do $$ begin perform pg_temp.as((select d from fx), 'aal2'); end $$;
reset role;

select lives_ok($$select private.require_client_admin((select a from fx))$$, 'an admin passes require_client_admin');

do $$ begin perform pg_temp.as((select s0 from fx), 'aal2'); end $$;
reset role;

select throws_ok($$select private.require_client_access((select a from fx))$$, '42501', null, 'unassigned staff fails require_client_access');

-- ---------------------------------------------------------------- admin D: time zone and deal value checks
do $$ begin perform pg_temp.as((select d from fx), 'aal2'); end $$;

select throws_ok(
  $$select create_client_with_pack((select agency1 from fx), 'Z', 'Mars/Olympus', '{"name":"L"}', 'testpack', 1)$$,
  '22023', null, 'an invalid time zone is refused on create');
-- QF-3 SA5: members no longer update a client's time zone through the API (no screen does); the check still guards every update
reset role;
select throws_ok($$update clients set timezone = 'Nowhere/City' where id = (select a from fx)$$, '22023', null, 'an invalid time zone is refused on update');
select lives_ok($$update clients set timezone = 'America/Chicago' where id = (select a from fx)$$, 'America/Chicago passes');
select lives_ok($$update clients set timezone = 'UTC' where id = (select a from fx)$$, 'UTC passes');
-- 'Factory' is in pg_timezone_names but is no place's zone (and Intl does not list it)
select throws_ok($$update clients set timezone = 'Factory' where id = (select a from fx)$$, '22023', null, 'the Factory zone is refused');
do $$ begin perform pg_temp.as((select d from fx), 'aal2'); end $$;
select throws_ok(
  $$update opportunities set value_cents = 100000000001 where client_id = (select a from fx)$$,
  '23514', null, 'a deal value above $1,000,000,000.00 is refused');
select lives_ok(
  $$update opportunities set value_cents = 100000000000 where client_id = (select a from fx)$$,
  'a deal value of exactly $1,000,000,000.00 passes');

-- Task 85a: a two-signer request is read whole by members who reach its client, and by no one else
select pg_temp.as((select sa from fx), 'aal2');
select is(array[(select count(*) from signing_signers where client_id = (select a from fx)) - 2 * (select count(*) from signing_requests where client_id = (select a from fx)),
                (select count(*) from signing_signers where client_id in ((select b from fx), (select c from fx)))],
  array[0::bigint, 0], 'staff assigned to A read both signers of each of A''s requests, and none of B''s or C''s');
select pg_temp.as((select m2 from fx), 'aal2');
select is(array[(select count(*) from signing_signers where client_id in ((select a from fx), (select b from fx))),
                (select count(*) from signing_signers where client_id = (select c from fx)) - 2 * (select count(*) from signing_requests where client_id = (select c from fx))],
  array[0::bigint, 0], 'agency 2''s owner reads both signers of C''s requests, and none of agency 1''s');
reset role;

select * from finish();
rollback;
