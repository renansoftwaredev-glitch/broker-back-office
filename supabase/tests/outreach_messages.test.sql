begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(60);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R6c-1 (lead engine spec rev 8 "The one gate", first part; EN428 C4): purpose outreach on messages (email only), the send record's
-- columns, the CHECK tying an outreach row to its check and mailbox, and message_begin's content rule (OB010): a passed check (Rules check
-- passed AND Fact check supported AND the newest revision) of this contact's lead, whose content_sha256 is the hash of the plain line-feed
-- text sent above the footer, a mailbox, and the footer. The gate's outreach branch is R6c-3's (outreach_gate.test.sql): here an outreach
-- email that passes the content rule is accepted only where this file stands in for that branch.
-- Fixtures (superuser; rolled back): agency 1 is Trifecta's (the platform setting names it), client A its own ai-agency account; contacts
-- Maria and Ben, each with a lead in A's prospecting run (address found on the business's site).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version, timezone) select id, 'A', 'ai-agency', 1, 'America/New_York' from agencies;
insert into client_plans (client_id, internal) select id, true from clients on conflict (client_id) do update set internal = true;
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-1');
insert into messaging_settings (client_id, email_provider) select id, 'gmail' from clients;
insert into contacts (client_id, first_name, email, timezone)
  select c.id, v.f, v.e, 'America/New_York' from clients c, (values ('Maria', 'maria@harborair.example'), ('Ben', 'ben@coolbreeze.example')) v (f, e);
insert into outbound_runs (client_id, kind, name) select id, 'prospecting', 'Run' from clients;
insert into outbound_leads (client_id, run_id, state, contact_id, email, address_source)
  select r.client_id, r.id, 'approved', k.id, k.email, 'site' from outbound_runs r join contacts k on k.client_id = r.client_id;
-- Task R6c-2 (carry C218): messages.mailbox_id names a mailbox of the same client, so A has mailbox 7 on an outreach domain
insert into sender_domains (client_id, domain) select id, 'trifectateam.example' from clients;
insert into sender_mailboxes (id, client_id, domain_id, first_name, last_name) overriding system value
  select 7, d.client_id, d.id, 'Dana', 'Reyes' from sender_domains d;

create temp table fx as
select (select id from clients) as a,
       (select id from contacts where first_name = 'Maria') as maria,
       (select id from contacts where first_name = 'Ben') as ben,
       (select l.id from outbound_leads l join contacts k on k.id = l.contact_id where k.first_name = 'Maria') as lm,
       (select l.id from outbound_leads l join contacts k on k.id = l.contact_id where k.first_name = 'Ben') as lb;
grant select on fx to service_role;

-- the checked text (subject, a blank line, the body above the footer: what the check's hash is of) and the footer (spec "Footer"; EN424)
create function pg_temp.subject() returns text language sql as $$ select 'About harborair.example' $$;
create function pg_temp.above() returns text language sql as $$ select E'Hi Harbor Air team,\n\nOn the 7 pages we read on your site, we did not find a way to book online.\n\nDana' $$;
create function pg_temp.footer() returns text language sql as $$
  select 'Dana Reyes, Trifecta, 100 Main St, Tampa, FL 33602. This is a sales email from Trifecta. Why you got it: we looked at harborair.example '
         || 'on Monday, October 26. Not interested? Reply "stop" or use this link and we will not email you again: https://app.example.test/u/tok-1.'
$$;
-- a first-email check through the service role's save (outreach_check_save, 19 arguments), of the text above
create function pg_temp.save(p_lead bigint, p_step int, p_rules text, p_fact text) returns bigint language sql as $$
  select public.outreach_check_save((select a from fx), p_lead, 'draft', p_step, null, null, null, null,
    encode(sha256(convert_to(pg_temp.subject() || E'\n\n' || pg_temp.above(), 'UTF8')), 'hex'),
    '{"subject": {"phrase": "subject_site", "slots": []}, "sentences": []}', 'Trifecta', null, null, p_rules,
    case when p_rules = 'passed' then '[]' else '[{"code": "UNBOUND"}]' end::jsonb, p_fact, '[]', pg_temp.subject(), pg_temp.above());
$$;
create temp table ids (k text primary key, id bigint);
insert into ids values
  ('fact_missing', pg_temp.save((select lm from fx), 1, 'passed', null)),
  ('fact_unsupported', pg_temp.save((select lm from fx), 2, 'passed', 'unsupported')),
  ('fact_unavailable', pg_temp.save((select lm from fx), 3, 'passed', 'unavailable')),
  ('rules_refused', pg_temp.save((select lm from fx), 4, 'refused', 'supported')),
  ('old', pg_temp.save((select lm from fx), 5, 'passed', 'supported'));
-- the same text saved again for step 5: revision 2 supersedes revision 1
insert into ids values ('new', pg_temp.save((select lm from fx), 5, 'passed', 'supported')),
  ('ben', pg_temp.save((select lb from fx), 1, 'passed', 'supported')),
  ('unapproved', pg_temp.save((select lm from fx), 6, 'passed', 'supported'));
-- fix round 1 (EN453, review I1): a person approved every fixture check but 'unapproved' (the approvals set approved_at and approved_by)
update outreach_checks set approved_at = now(), approved_by = '11111111-1111-1111-1111-111111111111' where id in (select id from ids where k <> 'unapproved');
-- Ben's email was approved by a person whose login was removed since (approved_by is set null; approved_at stays)
update outreach_checks set approved_by = null where id = (select id from ids where k = 'ben');
grant select on ids to service_role;
create function pg_temp.hash() returns text language sql as $$ select encode(sha256(convert_to(pg_temp.subject() || E'\n\n' || pg_temp.above(), 'UTF8')), 'hex') $$;
-- an outreach email of check p_check: the checked subject and body, then the footer as its last paragraph, from mailbox 7
create function pg_temp.send(p_request text, p_check text, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('channel', 'email', 'purpose', 'outreach', 'subject', pg_temp.subject(), 'body', pg_temp.above() || E'\n\n' || pg_temp.footer(),
                            'provider', 'gmail', 'request_id', p_request, 'check_id', (select id from ids where k = p_check), 'mailbox_id', 7) || p_extra
$$;
grant execute on function pg_temp.send(text, text, jsonb) to service_role;

-- ---------------------------------------------------------------- catalog and table

select is(
  (select array_agg(has_function_privilege(r, p.oid, 'execute') order by r) || array[bool_and(p.prosecdef), bool_and(coalesce(p.proconfig @> array['search_path=""'], false)), count(*) = 3]
   from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r where p.proname = 'message_begin' and p.pronamespace = 'public'::regnamespace),
  array[false, false, true, true, true, true], 'message_begin is the service role''s only, one signature, security definer with an empty search_path');
select is((select array[passed, superseded_by is not null] from outreach_checks where id = (select id from ids where k = 'old')), array[false, true],
          'the fixture''s first revision of step 5 is superseded, so not passed');
select is((select passed from outreach_checks where id = (select id from ids where k = 'fact_missing')), false,
          'a check whose Rules check passed and whose Fact check is missing is not passed (EN428 C4)');

-- the CHECK: an outreach row is an outbound email with its content hash and its mailbox (fix round 1, EN454 I2: the hash stays when its
-- check goes); no other row has a check or a content hash
select throws_ok($$insert into messages (client_id, contact_id, channel, direction, purpose, status, subject, body, check_id, mailbox_id)
                   select a, maria, 'email', 'out', 'outreach', 'sending', 'S', 'B', (select id from ids where k = 'new'), 7 from fx$$,
                 '23514', null, 'the table refuses an outreach row without its content hash');
select throws_ok($$insert into messages (client_id, contact_id, channel, direction, purpose, status, subject, body, check_id, content_sha256)
                   select a, maria, 'email', 'out', 'outreach', 'sending', 'S', 'B', (select id from ids where k = 'new'), pg_temp.hash() from fx$$,
                 '23514', null, 'the table refuses an outreach row without its mailbox');
select throws_ok($$insert into messages (client_id, contact_id, channel, direction, purpose, status, body, check_id, mailbox_id, content_sha256)
                   select a, maria, 'sms', 'out', 'outreach', 'sending', 'B', (select id from ids where k = 'new'), 7, pg_temp.hash() from fx$$,
                 '23514', null, 'the table refuses an outreach text');
select throws_ok($$insert into messages (client_id, contact_id, channel, direction, purpose, status, subject, body, check_id)
                   select a, maria, 'email', 'out', 'marketing', 'sending', 'S', 'B', (select id from ids where k = 'new') from fx$$,
                 '23514', null, 'the table refuses a check on a message of another purpose');
select throws_ok($$insert into messages (client_id, contact_id, channel, direction, purpose, status, subject, body, content_sha256)
                   select a, maria, 'email', 'out', 'marketing', 'sending', 'S', 'B', pg_temp.hash() from fx$$,
                 '23514', null, 'and a content hash');
select throws_ok($$insert into messages (client_id, contact_id, channel, direction, purpose, status, body, address_source)
                   select a, maria, 'email', 'out', 'marketing', 'sending', 'B', 'bought' from fx$$,
                 '23514', null, 'an address source is site, paid or upload');
-- a reply's label (R6d-1 writes them): the spec's closed list, on an inbound message, with who labelled it
select lives_ok($$insert into messages (client_id, contact_id, channel, direction, status, body, mailbox_id, reply_label, label_by)
                  select a, maria, 'email', 'in', 'received', 'Sounds good, call me.', 7, 'interested', 'model' from fx$$,
                'an inbound reply keeps its mailbox, its label and who labelled it');
select throws_ok($$insert into messages (client_id, contact_id, channel, direction, purpose, status, body, reply_label, label_by)
                   select a, maria, 'email', 'out', 'transactional', 'sending', 'B', 'interested', 'person' from fx$$,
                 '23514', null, 'an outbound message has no reply label');
select throws_ok($$insert into messages (client_id, contact_id, channel, direction, status, body, reply_label)
                   select a, maria, 'email', 'in', 'received', 'B', 'interested' from fx$$,
                 '23514', null, 'a label says who labelled it');
select throws_ok($$insert into messages (client_id, contact_id, channel, direction, status, body, reply_label, label_by)
                   select a, maria, 'email', 'in', 'received', 'B', 'maybe', 'model' from fx$$,
                 '23514', null, 'a label is one of the closed list');
delete from messages;

-- ---------------------------------------------------------------- message_begin's content rule (OB010), before the gate

set local role service_role;
select throws_ok($$select message_begin((select a from fx), (select maria from fx), pg_temp.send('aaaaaaaa-0000-4000-8000-000000000001', 'new', '{"channel": "sms"}'))$$,
                 '22023', null, 'an outreach text is refused (email only)');
select throws_ok($$select message_begin((select a from fx), (select maria from fx), pg_temp.send('aaaaaaaa-0000-4000-8000-000000000002', 'new') - 'check_id')$$,
                 'OB010', null, 'an outreach email without a check is refused');
select throws_ok($$select message_begin((select a from fx), (select maria from fx), pg_temp.send('aaaaaaaa-0000-4000-8000-000000000003', 'new', '{"check_id": 999999999}'))$$,
                 'OB010', null, 'an unknown check is refused');
select throws_ok($$select message_begin((select a from fx), (select maria from fx), pg_temp.send('aaaaaaaa-0000-4000-8000-000000000004', 'fact_missing'))$$,
                 'OB010', null, 'a check whose Rules check passed but whose Fact check is missing is refused (EN428 C4)');
select throws_ok($$select message_begin((select a from fx), (select maria from fx), pg_temp.send('aaaaaaaa-0000-4000-8000-000000000005', 'fact_unsupported'))$$,
                 'OB010', null, 'a check whose Fact check did not support it is refused');
select throws_ok($$select message_begin((select a from fx), (select maria from fx), pg_temp.send('aaaaaaaa-0000-4000-8000-000000000006', 'fact_unavailable'))$$,
                 'OB010', null, 'a check whose Fact check could not run is refused');
select throws_ok($$select message_begin((select a from fx), (select maria from fx), pg_temp.send('aaaaaaaa-0000-4000-8000-000000000007', 'rules_refused'))$$,
                 'OB010', null, 'a check whose Rules check refused it is refused, even with the Fact check''s support');
select throws_ok($$select message_begin((select a from fx), (select maria from fx), pg_temp.send('aaaaaaaa-0000-4000-8000-000000000008', 'old'))$$,
                 'OB010', null, 'a superseded revision is refused, though its text is the newest revision''s');
select throws_ok($$select message_begin((select a from fx), (select maria from fx), pg_temp.send('aaaaaaaa-0000-4000-8000-000000000009', 'ben'))$$,
                 'OB010', null, 'another lead''s passed check is refused');
select throws_ok($$select message_begin((select a from fx), (select maria from fx), pg_temp.send('aaaaaaaa-0000-4000-8000-000000000010', 'new', '{"subject": "About harborair.example!"}'))$$,
                 'OB010', null, 'a subject the check did not cover is refused (hash mismatch)');
select throws_ok($$select message_begin((select a from fx), (select maria from fx),
                   pg_temp.send('aaaaaaaa-0000-4000-8000-000000000011', 'new', jsonb_build_object('body', replace(pg_temp.above(), '7 pages', '8 pages') || E'\n\n' || pg_temp.footer())))$$,
                 'OB010', null, 'a body the check did not cover is refused (hash mismatch)');
-- R6b-1 re-review N-10: the hash is of the plain line-feed text before any email encoding, never the encoded body
select throws_ok($$select message_begin((select a from fx), (select maria from fx),
                   pg_temp.send('aaaaaaaa-0000-4000-8000-000000000012', 'new', jsonb_build_object('body', replace(pg_temp.above() || E'\n\n' || pg_temp.footer(), E'\n', E'\r\n'))))$$,
                 'OB010', null, 'the same text with the email''s CRLF line ends is refused: the hash is of the line-feed text');
select throws_ok($$select message_begin((select a from fx), (select maria from fx),
                   pg_temp.send('aaaaaaaa-0000-4000-8000-000000000013', 'new', jsonb_build_object('body', replace(pg_temp.above(), E'\n', '=0A') || E'\n\n' || pg_temp.footer())))$$,
                 'OB010', null, 'and so is a quoted-printable body');
select throws_ok($$select message_begin((select a from fx), (select maria from fx), pg_temp.send('aaaaaaaa-0000-4000-8000-000000000014', 'new') - 'mailbox_id')$$,
                 'OB010', null, 'an outreach email without a mailbox is refused');
select throws_ok($$select message_begin((select a from fx), (select maria from fx), pg_temp.send('aaaaaaaa-0000-4000-8000-000000000015', 'new', '{"mailbox_id": "seven"}'))$$,
                 'OB010', null, 'a mailbox that is not an id is refused');
select throws_ok($$select message_begin((select a from fx), (select maria from fx), pg_temp.send('aaaaaaaa-0000-4000-8000-000000000016', 'new', jsonb_build_object('body', pg_temp.above())))$$,
                 'OB010', null, 'the checked text without the footer is refused');
select throws_ok($$select message_begin((select a from fx), (select maria from fx), pg_temp.send('aaaaaaaa-0000-4000-8000-000000000017', 'new', jsonb_build_object('body', pg_temp.above() || E'\n\nThanks.')))$$,
                 'OB010', null, 'a last paragraph that is not the footer is refused');
select throws_ok($$select message_begin((select a from fx), (select maria from fx),
                   pg_temp.send('aaaaaaaa-0000-4000-8000-000000000018', 'new', jsonb_build_object('body', pg_temp.above() || E'\n\n' || replace(pg_temp.footer(), 'Trifecta', 'Trifecta Funding'))))$$,
                 'OB010', null, 'a footer naming a company other than the check''s is refused');
select throws_ok($$select message_begin((select a from fx), (select maria from fx),
                   pg_temp.send('aaaaaaaa-0000-4000-8000-000000000019', 'new', jsonb_build_object('body', pg_temp.above() || E'\n\n' || replace(pg_temp.footer(), ': https://app.example.test/u/tok-1.', '.'))))$$,
                 'OB010', null, 'a footer without its unsubscribe link is refused');
-- fix round 1 (EN454): approval (I1, EN453), each footer rule alone (I3, M2: the reviewer's N1 to N5, N7, N10), the postal address (M1),
-- send_anyway (M5)
select throws_ok($$select message_begin((select a from fx), (select maria from fx),
                   pg_temp.send('aaaaaaaa-0000-4000-8000-000000000021', 'unapproved'))$$,
                 'OB010', null, 'EN453: a passed newest revision no person approved is refused');
select throws_ok($$select message_begin((select a from fx), (select maria from fx),
                   pg_temp.send('aaaaaaaa-0000-4000-8000-000000000022', 'new', jsonb_build_object('body', pg_temp.above() || E'\n\n' || replace(pg_temp.footer(), ' This is a sales email from Trifecta.', ''))))$$,
                 'OB010', null, 'a footer without "This is a sales email from Trifecta." is refused');
select throws_ok($$select message_begin((select a from fx), (select maria from fx),
                   pg_temp.send('aaaaaaaa-0000-4000-8000-000000000023', 'new', jsonb_build_object('body', pg_temp.above() || E'\n\n' || replace(pg_temp.footer(), 'Dana Reyes, Trifecta, ', 'Dana Reyes, Acme Air, '))))$$,
                 'OB010', null, 'a footer whose sender line names another company is refused, though its sales sentence names the check''s');
select throws_ok($$select message_begin((select a from fx), (select maria from fx),
                   pg_temp.send('aaaaaaaa-0000-4000-8000-000000000024', 'new', jsonb_build_object('body', pg_temp.above() || E'\n\n' || replace(pg_temp.footer(), 'Dana Reyes, Trifecta, ', ', Trifecta, '))))$$,
                 'OB010', null, 'a footer with no sender before the company is refused');
select throws_ok($$select message_begin((select a from fx), (select maria from fx),
                   pg_temp.send('aaaaaaaa-0000-4000-8000-000000000025', 'new', jsonb_build_object('body', pg_temp.above() || E'\n\n' || replace(pg_temp.footer(), 'Dana Reyes', E'Dana\tReyes'))))$$,
                 'OB010', null, 'a footer with a control character is refused');
select throws_ok($$select message_begin((select a from fx), (select maria from fx),
                   pg_temp.send('aaaaaaaa-0000-4000-8000-000000000026', 'new', jsonb_build_object('body', pg_temp.above() || E'\n\n' || replace(pg_temp.footer(), 'https://app.', 'ftp://app.'))))$$,
                 'OB010', null, 'an unsubscribe link that is not http or https is refused');
select throws_ok($$select message_begin((select a from fx), (select maria from fx),
                   pg_temp.send('aaaaaaaa-0000-4000-8000-000000000027', 'new', jsonb_build_object('body', pg_temp.above() || E'\n\n' || pg_temp.footer() || ' Thanks!')))$$,
                 'OB010', null, 'a footer with words after its link is refused');
select throws_ok($$select message_begin((select a from fx), (select maria from fx),
                   pg_temp.send('aaaaaaaa-0000-4000-8000-000000000028', 'new', jsonb_build_object('body', pg_temp.above() || E' \n\n' || pg_temp.footer())))$$,
                 'OB010', null, 'a trailing space after the checked text is refused: nothing is folded before the hash');
select throws_ok($$select message_begin((select a from fx), (select maria from fx),
                   pg_temp.send('aaaaaaaa-0000-4000-8000-000000000029', 'new', jsonb_build_object('body', pg_temp.above() || E'\n\n' || replace(pg_temp.footer(), 'Trifecta, 100 Main St, Tampa, FL 33602.', 'Trifecta, .'))))$$,
                 'OB010', null, 'a footer with no postal address is refused');
select throws_ok($$select message_begin((select a from fx), (select maria from fx),
                   pg_temp.send('aaaaaaaa-0000-4000-8000-000000000030', 'new', '{"send_anyway": true}'))$$,
                 '22023', null, 'an outreach email never goes as send anyway');
reset role;
select is((select count(*) from messages), 0::bigint, 'a refused outreach email writes nothing');
set local role service_role;
-- an email that passes the content rule goes to the gate's outreach branch (R6c-3), which holds it here: the account and the run send by
-- hand, and no person pressed Send
select is(message_begin((select a from fx), (select maria from fx), pg_temp.send('aaaaaaaa-0000-4000-8000-000000000020', 'new')) - 'until',
          '{"go": false, "decision": "hold", "reason": "WAITING_FOR_SEND", "first_sms": false}'::jsonb,
          'a passed newest revision passes the content rule and goes to the gate''s outreach branch (R6c-3), which holds it for a person''s Send');

-- ---------------------------------------------------------------- existing purposes unchanged

-- Task R6f-3 (carry C249): an email to a prospect that is not the prospecting engine's own is refused (OB053), so the plain transactional
-- email goes to Vera, a contact who is no prospect
reset role;
insert into contacts (client_id, first_name, email, timezone) select a, 'Vera', 'vera@elsewhere.example', 'America/New_York' from fx;
create temp table vera as select id from contacts where first_name = 'Vera';
grant select on vera to service_role;
set local role service_role;
select is(message_begin((select a from fx), (select maria from fx),
                        jsonb_build_object('channel', 'email', 'purpose', 'transactional', 'subject', 'Your visit', 'body', 'Your visit is confirmed.',
                                           'provider', 'gmail', 'request_id', 'aaaaaaaa-0000-4000-8000-000000000033')) ->> 'reason',
          'OB053', 'C249: the same email to a prospect who booked no call is refused');
create temp table plain as
select message_begin((select a from fx), (select id from vera),
                     jsonb_build_object('channel', 'email', 'purpose', 'transactional', 'subject', 'Your visit', 'body', 'Your visit is confirmed.',
                                        'provider', 'gmail', 'request_id', 'aaaaaaaa-0000-4000-8000-000000000030')) as r;
select is((select (r ->> 'go')::boolean from plain), true, 'a transactional email still begins');
reset role;
select is((select array[purpose, check_id::text, mailbox_id::text, address_source] from messages where id = (select (r ->> 'message_id')::bigint from plain)),
          array['transactional', null, null, null], 'with no check, mailbox or address source');
set local role service_role;
select is(message_begin((select a from fx), (select maria from fx),
                        jsonb_build_object('channel', 'email', 'purpose', 'marketing', 'subject', 'News', 'body', 'Our news.', 'provider', 'gmail',
                                           'request_id', 'aaaaaaaa-0000-4000-8000-000000000031')) ->> 'reason',
          'NO_CONSENT', 'a marketing email with no consent is still refused by the gate');
select throws_ok($$select message_begin((select a from fx), (select maria from fx),
                   jsonb_build_object('channel', 'email', 'purpose', 'internal', 'body', 'B', 'request_id', 'aaaaaaaa-0000-4000-8000-000000000032'))$$,
                 '22023', null, 'a staff notice is still not a customer message');

-- ---------------------------------------------------------------- accepted (the gate's outreach branch stood in for)

reset role;
-- R6c-3's branch, stood in for in this transaction only (the rollback puts send_gate back): outreach sends; anything else is refused
create or replace function private.send_gate(p_client_id bigint, p_contact_id bigint, p_channel text, p_purpose text, p_workflow_id bigint,
                                             p_kind text, p_content_class text, p_send_anyway boolean, p_at timestamptz, p_outreach jsonb,
                                             p_template text default null) returns jsonb -- Task F1-1: the gate's 11 arguments
language sql set search_path = '' as $$
  select case when p_purpose = 'outreach' then '{"decision": "send", "first_sms": false}'::jsonb else '{"decision": "block", "reason": "STUB"}'::jsonb end
$$;
set local role service_role;
create temp table sent as
select message_begin((select a from fx), (select maria from fx), pg_temp.send('aaaaaaaa-0000-4000-8000-000000000040', 'new')) as r;
select is((select (r ->> 'go')::boolean from sent), true, 'the newest passed revision, sent as checked with the footer, from a mailbox, is accepted');
select is((select r -> 'to' from sent), '"maria@harborair.example"'::jsonb, 'to the contact''s address');
reset role;
select is((select array[m.channel, m.direction, m.purpose, m.status, m.subject, m.body, m.check_id::text, m.content_sha256, m.mailbox_id::text, m.address_source]
           from messages m where m.id = (select (r ->> 'message_id')::bigint from sent)),
          array['email', 'out', 'outreach', 'sending', pg_temp.subject(), pg_temp.above() || E'\n\n' || pg_temp.footer(),
                (select id from ids where k = 'new')::text, pg_temp.hash(), '7', 'site'],
          'the send record keeps the text as sent, its check and its hash, its mailbox and where the address came from (the lead''s source)');
set local role service_role;
select is(message_begin((select a from fx), (select maria from fx), pg_temp.send('aaaaaaaa-0000-4000-8000-000000000040', 'new')),
          jsonb_build_object('existing', 'sending', 'message_id', (select (r ->> 'message_id')::bigint from sent)),
          'the same request again answers the first message');
select is((message_begin((select a from fx), (select ben from fx), pg_temp.send('aaaaaaaa-0000-4000-8000-000000000042', 'ben')) ->> 'go')::boolean, true,
          'an email approved by a person whose login was removed since still goes: approved_at is the approval (EN454 I1)');
select throws_ok($$select message_begin((select a from fx), (select maria from fx), pg_temp.send('aaaaaaaa-0000-4000-8000-000000000041', 'fact_missing'))$$,
                 'OB010', null, 'with the gate letting outreach through, a check with no Fact check is still refused');

-- carry C216 (R6b-3's Fact check supports every demo agency's check with no model call): a demo agency's outreach is recorded as a demo
-- send, as every demo send is (message_finish's demo path), and is never handed to a sender: no go and no address
reset role;
update agencies set is_demo = true;
set local role service_role;
create temp table demo as
select message_begin((select a from fx), (select maria from fx), pg_temp.send('aaaaaaaa-0000-4000-8000-000000000050', 'new')) as r;
select is((select r - 'message_id' from demo), '{"go": false, "decision": "demo"}'::jsonb, 'a demo agency''s outreach email is not handed to a sender');
reset role;
select is((select array[m.purpose, m.status, (m.sent_at is not null)::text, (m.check_id = (select id from ids where k = 'new'))::text]
           from messages m where m.id = (select (r ->> 'message_id')::bigint from demo)),
          array['outreach', 'demo', 'true', 'true'], 'it is recorded as a demo send of its check');
select is((select count(*) from activities where contact_id = (select maria from fx) and body ->> 'message_id' = (select r ->> 'message_id' from demo)),
          1::bigint, 'and shows on the contact''s timeline, as a demo send does');
update agencies set is_demo = false;

-- an erasure still works on a lead that was emailed: its checks go with it; the emails sent from them stay as send records (fix round 1,
-- EN454 I2: messages.check_id is set null; the hash, mailbox and status stay for the caps, the bounce windows and the gates)
reset role;
grant select on fx to authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'session_id', '11111111-1111-1111-1111-111111111111', 'aal', 'aal2')::text, true);
set local role authenticated;
select lives_ok($$select outbound_lead_erase((select a from fx), (select lm from fx))$$, 'an owner erases a lead that was emailed');
reset role;
select is((select array_agg(array[(check_id is null)::text, content_sha256, mailbox_id::text, status] order by id) from messages
           where purpose = 'outreach' and contact_id = (select maria from fx)),
          array[array['true', pg_temp.hash(), '7', 'sending'], array['true', pg_temp.hash(), '7', 'demo']],
          'its outreach emails stay, without their check, with their hash, mailbox and status');

select * from finish();
rollback;
