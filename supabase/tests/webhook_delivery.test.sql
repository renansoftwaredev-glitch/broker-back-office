begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(44);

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

-- One delivery in one transaction (Task 11 fix round 1: EN47 dedupe first, EN48 consent only to the address given, EN51 created).
-- Fixtures (superuser; rolled back at the end): M = owner of agency 1. Client A with endpoints EA (lead source "Site form") and EN
-- (not a lead source, "Orders"); client B with EB. Contacts of A: k (a CSV import: k@example.com, +12125550123) and h (made by hand:
-- h@example.com, +12125550124).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, created_at) select id, v.n, now() - interval '1 day' from agencies, (values ('A'), ('B')) v (n);
insert into webhook_endpoints (client_id, direction, name, public_id, lead_source)
  select c.id, 'in', v.n, rpad(replace(v.n, ' ', '_'), 24, 'x'), v.l from clients c join (values ('A', 'Site form', true), ('A', 'Orders', false), ('B', 'B form', true)) v (c, n, l) on v.c = c.name;
insert into contacts (client_id, first_name, email, phone, imported_at)
  select id, v.f, v.e, v.p, v.i from clients, (values ('k', 'k@example.com', '+12125550123', now()), ('h', 'h@example.com', '+12125550124', null)) v (f, e, p, i)
  where name = 'A';

create temp table fx as
select (select id from clients where name = 'A') as a,
       (select id from webhook_endpoints where name = 'Site form') as ea,
       (select id from webhook_endpoints where name = 'Orders') as en,
       (select id from webhook_endpoints where name = 'B form') as eb,
       (select id from contacts where first_name = 'k') as k,
       (select id from contacts where first_name = 'h') as h,
       null::bigint as c1, null::bigint as ev1, null::boolean as dup, null::text[] as w;
grant select, update on fx to authenticated, service_role;

-- a row as the route sends it (prepareImportRows' shape), and the consents of a mapping with SMS and email
create function pg_temp.lead(p_first text, p_email text, p_phone text) returns jsonb language sql as $$
  select jsonb_build_object('first_name', p_first, 'email', p_email, 'phone', p_phone, 'source', 'Website form', 'tags', '[]'::jsonb, 'custom', '{}'::jsonb,
                            'missing_required', '[]'::jsonb)
$$;
create function pg_temp.both_consents() returns jsonb language sql as $$
  select '[{"channel": "sms", "purpose": "marketing", "evidence": "checked"}, {"channel": "email", "purpose": "transactional", "evidence": ""}]'::jsonb
$$;
grant execute on function pg_temp.lead(text, text, text), pg_temp.both_consents() to service_role;
create function pg_temp.consents_of(p_contact bigint) returns text[] language sql as $$
  select coalesce(array_agg(channel || ':' || purpose || ':' || status || ':' || coalesce(source, 'none') || ':' || coalesce(evidence, 'none') order by id), '{}')
  from consents where contact_id = p_contact
$$;

-- ---------------------------------------------------------------- a new lead

set local role service_role;
update fx set (c1, ev1, dup, w) = (select d.contact_id, d.event_id, d.duplicate, d.warnings
                                   from webhook_delivery(fx.a, fx.ea, 'msg_1', pg_temp.lead('Ana', 'ana@example.com', '+12125550101'), pg_temp.both_consents()) d);
reset role;
select ok((select c1 is not null and ev1 is not null and not dup and w = '{}' from fx), 'a new lead: one contact, one event, no warnings');
select is((select first_name || ' ' || source || ' ' || (imported_at is null) from contacts where id = (select c1 from fx)), 'Ana Website form true',
  'the contact is saved and counts as a lead');
select is(pg_temp.consents_of((select c1 from fx)),
  array['sms:marketing:granted:webhook:Site form:checked', 'email:transactional:granted:webhook:Site form:none'], 'both consents go to the addresses the lead gave');
select is((select array[kind, source, external_id, subject_type, subject_id::text, contact_id::text, payload::text] from private.automation_events where id = (select ev1 from fx)),
  array['lead.received', 'hook:' || (select ea from fx), 'msg_1', 'contact', (select c1 from fx)::text, (select c1 from fx)::text,
        jsonb_build_object('match', jsonb_build_object('source', 'webhook', 'endpoint_id', (select ea from fx), 'created', true))::text],
  'one lead.received event about the contact, its match saying the delivery created it (EN51)');

-- ---------------------------------------------------------------- a redelivery writes nothing (EN47)

-- the owner records an opt-out and clears the source; then the sender delivers msg_1 again
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
insert into consents (client_id, contact_id, channel, purpose, status, source) select a, c1, 'sms', 'marketing', 'revoked', 'staff' from fx;
update contacts set source = null where id = (select c1 from fx);
set local role service_role;
update fx set (c1, ev1, dup) = (select coalesce(d.contact_id, fx.c1), d.event_id, d.duplicate
                                from webhook_delivery(fx.a, fx.ea, 'msg_1', pg_temp.lead('Ana', 'ana@example.com', '+12125550101'), pg_temp.both_consents()) d);
reset role;
select ok((select dup and ev1 is null from fx), 'a redelivery is a duplicate and adds no event');
select is(pg_temp.consents_of((select c1 from fx)),
  array['sms:marketing:granted:webhook:Site form:checked', 'email:transactional:granted:webhook:Site form:none', 'sms:marketing:revoked:staff:none'],
  '... the opt-out stays in force: no consent is granted again');
select is((select source from contacts where id = (select c1 from fx)), null, '... and a field the owner cleared is not filled again');
select is((select count(*) from private.automation_events where source = 'hook:' || (select ea from fx) and external_id = 'msg_1'), 1::bigint, '... one event for the id');

delete from contacts where id = (select c1 from fx);
set local role service_role;
update fx set dup = (select d.duplicate from webhook_delivery(fx.a, fx.ea, 'msg_1', pg_temp.lead('Ana', 'ana@example.com', '+12125550101'), pg_temp.both_consents()) d);
reset role;
select ok((select dup from fx), 'a redelivery after the contact was deleted is a duplicate');
select is((select count(*) from contacts where email = 'ana@example.com'), 0::bigint, '... and the contact is not made again');

set local role service_role;
select is((select d.duplicate from webhook_delivery((select a from fx), (select ea from fx), 'msg_2', pg_temp.lead('Nobody', null, null), '[]') d), false,
  'a lead with no email or phone is saved');
select is((select d.duplicate from webhook_delivery((select a from fx), (select ea from fx), 'msg_2', pg_temp.lead('Nobody', null, null), '[]') d), true,
  '... and its redelivery is a duplicate');
reset role;
select is((select count(*) from contacts where first_name = 'Nobody'), 1::bigint, '... so there is one contact, not two');

-- ---------------------------------------------------------------- consent only to the address the lead gave (EN48)

set local role service_role;
update fx set (c1, w) = (select d.contact_id, d.warnings
                         from webhook_delivery(fx.a, fx.ea, 'msg_3', pg_temp.lead('Kay', 'k@example.com', '+12125550199'), pg_temp.both_consents()) d);
reset role;
select ok((select c1 = k and w = array['SMS consent not recorded: the contact''s number is not the one sent'] from fx),
  'a lead matched by email with another number: the SMS consent is skipped, with a warning that holds no number');
select is(pg_temp.consents_of((select k from fx)), array['email:transactional:granted:webhook:Site form:none'], '... and only the email consent is recorded');
select is((select phone || ' ' || (imported_at is not null) from contacts where id = (select k from fx)), '+12125550123 true',
  '... the stored number is kept (fill-only), and an imported contact stays imported');
select is((select payload::text from private.automation_events where external_id = 'msg_3'),
  jsonb_build_object('match', jsonb_build_object('source', 'webhook', 'endpoint_id', (select ea from fx)))::text, '... and the match has no created key');

set local role service_role;
update fx set w = (select d.warnings from webhook_delivery(fx.a, fx.ea, 'msg_4', pg_temp.lead(null, 'H@Example.COM', '+12125550124'), pg_temp.both_consents()) d);
reset role;
select ok((select w = '{}' from fx), 'the email matches in any case');
select is(pg_temp.consents_of((select h from fx)),
  array['sms:marketing:granted:webhook:Site form:checked', 'email:transactional:granted:webhook:Site form:none'], '... so both consents are recorded');

set local role service_role;
update fx set w = (select d.warnings from webhook_delivery(fx.a, fx.ea, 'msg_5', pg_temp.lead(null, 'other@example.com', '+12125550124'), '[{"channel": "email", "purpose": "marketing", "evidence": "yes"}]') d);
reset role;
select ok((select w = array['Email consent not recorded: the contact''s email is not the one sent'] from fx),
  'a lead matched by phone with another email: the email consent is skipped');
select is((select count(*) from consents where contact_id = (select h from fx) and purpose = 'marketing' and channel = 'email'), 0::bigint, '... and not recorded');

-- ---------------------------------------------------------------- marketing consent needs proof (EN52, EN52b; Task 15)

set local role service_role;
select is((select d.warnings from webhook_delivery((select a from fx), (select ea from fx), 'msg_6', pg_temp.lead('Mo', 'mo@example.com', '+12125550161'),
             '[{"channel": "sms", "purpose": "marketing", "evidence": ""}, {"channel": "email", "purpose": "marketing", "evidence": "unchecked"}]') d),
  array['Consent not recorded: the payload did not show it was given', 'Consent not recorded: the payload did not show it was given'],
  'marketing consent with no proof, or with an answer that is not a yes, is not recorded');
select is((select d.warnings from webhook_delivery((select a from fx), (select ea from fx), 'msg_7', pg_temp.lead('Nia', 'nia@example.com', '+12125550162'),
             '[{"channel": "sms", "purpose": "marketing", "evidence": "n"}, {"channel": "sms", "purpose": "marketing", "evidence": "declined"},
               {"channel": "email", "purpose": "marketing", "evidence": " Agreed "}, {"channel": "email", "purpose": "transactional", "evidence": ""}]') d),
  array['Consent not recorded: the payload did not show it was given', 'Consent not recorded: the payload did not show it was given'],
  '"n" and "declined" are not a yes; " Agreed " is one');
reset role;
select is((select array_agg(k.email || ':' || c.channel || ':' || c.purpose order by c.id) from consents c join contacts k on k.id = c.contact_id
           where k.email in ('mo@example.com', 'nia@example.com')),
  array['nia@example.com:email:marketing', 'nia@example.com:email:transactional'], '... so only the yes and the transactional consent (no proof needed) are recorded');

-- EN58, M5: any evidence must be a yes, whatever whitespace a form puts around it, transactional consent too; the value sent is kept
set local role service_role;
select is((select d.warnings from webhook_delivery((select a from fx), (select ea from fx), 'msg_8', pg_temp.lead('Oli', 'oli@example.com', '+12125550163'),
             '[{"channel": "sms", "purpose": "marketing", "evidence": "yes\t"}, {"channel": "email", "purpose": "transactional", "evidence": "unchecked"}]') d),
  array['Consent not recorded: the payload did not show it was given'], 'a "yes" with a tab is a yes; transactional consent whose evidence is not a yes is not recorded');
reset role;
select is(pg_temp.consents_of((select id from contacts where email = 'oli@example.com')), array[E'sms:marketing:granted:webhook:Site form:yes\t'],
  '... and the evidence kept is the value the form sent');

-- ---------------------------------------------------------------- EN51: "Contact created" also starts for a delivery that made the contact

-- Engine Task 17. The events so far are set aside as matched. Three workflows of A that are on: wcc starts on a new contact only; wboth on a
-- new contact or a new lead; wqueue too, with re-entry "queue" (a second match of the same event would leave a pending start). Then three deliveries: a new lead (Ann), a lead matched to h by email, and a new contact through the endpoint
-- that is not a lead source (Ord). One event each, matched once.
update private.automation_events set processed_at = now() where processed_at is null;
create function pg_temp.wf(p_name text, p_triggers jsonb, p_settings jsonb default '{}') returns bigint language plpgsql as $$
declare
  v_def jsonb := jsonb_build_object('schema', 1, 'triggers', p_triggers, 'settings', p_settings, 'goals', '[]'::jsonb,
                                    'nodes', '[{"id": "n_tag0001", "type": "action", "kind": "add_tag", "params": {"tag": "seen"}}]'::jsonb);
  v_w bigint;
begin
  insert into workflows (client_id, name, draft) values ((select a from fx), p_name, v_def) returning id into v_w;
  insert into workflow_versions (client_id, workflow_id, version, definition) values ((select a from fx), v_w, 1, v_def);
  update workflows w set enabled = true, trigger_kinds = array(select t ->> 'kind' from jsonb_array_elements(p_triggers) t),
                         current_version_id = (select v.id from workflow_versions v where v.workflow_id = v_w)
  where w.id = v_w;
  return v_w;
end $$;
do $$ begin
  perform pg_temp.wf('wcc', '[{"id": "t_created1", "kind": "contact.created", "params": {}}]');
  perform pg_temp.wf('wboth', '[{"id": "t_created1", "kind": "contact.created", "params": {}}, {"id": "t_lead0001", "kind": "lead.received", "params": {}}]');
  perform pg_temp.wf('wqueue', '[{"id": "t_created1", "kind": "contact.created", "params": {}}, {"id": "t_lead0001", "kind": "lead.received", "params": {}}]',
                     '{"reentry": "queue"}');
end $$;
set local role service_role;
do $$ begin
  perform webhook_delivery((select a from fx), (select ea from fx), 'en51_new', pg_temp.lead('Ann', 'ann@example.com', null), '[]');
  perform webhook_delivery((select a from fx), (select ea from fx), 'en51_old', pg_temp.lead(null, 'h@example.com', null), '[]');
  perform webhook_delivery((select a from fx), (select en from fx), 'en51_order', pg_temp.lead('Ord', 'ord@example.com', null), '[]');
end $$;
reset role;
do $$ begin perform public.engine_match_events(50); end $$;
-- each run of a workflow as contact:the trigger that started it
create function pg_temp.runs(p_name text) returns text[] language sql as $$
  select coalesce(array_agg(k.first_name || ':' || r.trigger_id order by k.first_name), '{}')
  from enrollments r join workflows w on w.id = r.workflow_id join contacts k on k.id = r.contact_id where w.name = p_name
$$;

select is((select array_agg(payload #>> '{match,created}' order by external_id) from private.automation_events
           where external_id like 'en51_%' and processed_at is not null and error_code is null),
  array['true', null, 'true'], 'the three deliveries are matched; the two that made a contact say so');
select is(pg_temp.runs('wcc'), array['Ann:t_created1', 'Ord:t_created1'],
  'a "Contact created" workflow starts for a webhook delivery that made the contact, a lead or not, and not for a lead matched to h');
select is((select pg_temp.runs('wboth') || array[count(*)::text] from enrollment_events h join workflows w on w.id = h.workflow_id
           where w.name = 'wboth' and h.kind = 'blocked'),
  array['Ann:t_created1', 'h:t_lead0001', 'Ord:t_created1', '0'],
  'a workflow that starts on a new contact or a new lead starts once for the one event, by its first trigger that matches; nothing is refused');
select is((select array_agg(k.first_name || ':' || r.reentry_pending order by k.first_name)
           from enrollments r join workflows w on w.id = r.workflow_id join contacts k on k.id = r.contact_id where w.name = 'wqueue'),
  array['Ann:false', 'h:false', 'Ord:false'], 'in "queue" mode too: one run per delivery, and no pending second start from the same event');

-- ---------------------------------------------------------------- EN69: a delivery that makes a tagged contact adds one tag_added per tag

-- (Task 73) the import inside a delivery emits nothing (engine.bulk), so the delivery adds them itself, after its own event; a contact the
-- client already had gets none, as a tag a later delivery puts on it is not a new contact's
set local role service_role;
update fx set c1 = (select d.contact_id from webhook_delivery(fx.a, fx.ea, 'en69_new', pg_temp.lead('Tia', 'tia@example.com', null) || '{"tags": ["vip", "hot"]}', '[]') d);
do $$ begin perform webhook_delivery((select a from fx), (select ea from fx), 'en69_old', pg_temp.lead(null, 'k@example.com', null) || '{"tags": ["warm"]}', '[]'); end $$;
reset role;
select is((select array_agg(kind || coalesce(':' || (payload #>> '{match,tag}'), '') || ':' || source order by id) from private.automation_events where contact_id = (select c1 from fx)),
  array['lead.received:hook:' || (select ea from fx), 'contact.tag_added:vip:db', 'contact.tag_added:hot:db'],
  'EN69: a lead that made its contact with two tags adds the lead, then one tag_added per tag');
select is((select array_agg(kind order by id) from private.automation_events where contact_id = (select k from fx) and processed_at is null), array['lead.received'],
  '... and a lead matched to a contact the client had adds none');

-- ---------------------------------------------------------------- not a lead source; refusals

set local role service_role;
update fx set ev1 = (select d.event_id from webhook_delivery(fx.a, fx.en, 'order_1', pg_temp.lead('Ola', 'ola@example.com', null), '[]') d);
reset role;
select is((select kind || ' ' || (payload -> 'match' ->> 'created') from private.automation_events where id = (select ev1 from fx)), 'webhook.received true',
  'an endpoint that is not a lead source adds webhook.received');
select is((select imported_at is not null from contacts where email = 'ola@example.com'), true, '... and its new contact is not counted as a lead');

set local role service_role;
select throws_ok($$select * from webhook_delivery((select a from fx), (select eb from fx), 'msg_x', pg_temp.lead('X', 'x@example.com', null), '[]')$$, '22023', null,
  'another client''s endpoint is refused');
select throws_ok($$select * from webhook_delivery((select a from fx), (select ea from fx), '', pg_temp.lead('X', 'x@example.com', null), '[]')$$, '22023', null,
  'a delivery needs an id');
select throws_ok($$select * from webhook_delivery((select a from fx), (select ea from fx), 'msg_v', pg_temp.lead('V', 'v@example.com', '+12125550177'),
                   '[{"channel": "voice", "purpose": "marketing", "evidence": "x"}]')$$, '22023', null, 'consent is for sms or email only');
reset role;
select is((select count(*) from contacts where email in ('x@example.com', 'v@example.com')), 0::bigint, '... and a refused delivery saves nothing');

-- ---------------------------------------------------------------- lead sources from other tools (Tasks 45, 47)

insert into webhook_endpoints (client_id, direction, name, public_id, lead_source, preset)
  select fx.a, 'in', v.n, rpad(v.n, 24, 'x'), true, v.p from fx, (values ('Zapier', 'zapier'), ('Google_Ads', 'google_ads')) v (n, p);
set local role service_role;
update fx set ev1 = (select d.event_id from webhook_delivery(fx.a, (select id from webhook_endpoints where name = 'Zapier'), 'zap-1', pg_temp.lead('Zed', 'zed@example.com', null), '[]') d);
reset role;
select is((select kind || ' ' || (payload -> 'match' ->> 'source') from private.automation_events where id = (select ev1 from fx)), 'lead.received zapier',
  'a lead from a preset endpoint carries the preset as its source');
select is((select payload -> 'match' ->> 'source' from private.automation_events where external_id = 'msg_1'), 'webhook', '... and any other endpoint stays "webhook"');

set local role service_role;
update fx set (c1, ev1, dup) = (select d.contact_id, d.event_id, d.duplicate
                                from webhook_delivery(fx.a, (select id from webhook_endpoints where name = 'Google_Ads'), 'gtest-1',
                                                      pg_temp.lead('Test', 'test.lead@example.com', null) || '{"tags": ["test_lead"]}', '[]', true) d);
reset role;
select ok((select c1 is not null and ev1 is null and not dup from fx), 'a test lead is saved and adds no event');
select is((select count(*) from private.automation_events where contact_id = (select c1 from fx)), 0::bigint, '... so it starts no workflow');
select is((select imported_at is not null and tags = array['test_lead'] from contacts where id = (select c1 from fx)), true,
  '... is not counted as a new lead, and keeps its test_lead tag');

select is((select array[has_function_privilege('anon', p.oid, 'execute'), has_function_privilege('authenticated', p.oid, 'execute'),
                        has_function_privilege('service_role', p.oid, 'execute'), p.prosecdef, p.proconfig @> array['search_path=""']]
           from pg_proc p where p.oid = 'public.webhook_delivery(bigint, bigint, text, jsonb, jsonb, boolean)'::regprocedure),
  array[false, false, true, true, true], 'only the service role delivers; a definer with an empty search path');

select * from finish();
rollback;
