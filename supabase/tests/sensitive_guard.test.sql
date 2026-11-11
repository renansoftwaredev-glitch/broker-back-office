begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(47);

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

-- Sensitive-number guard (Funding Task 2, spec §6): notes, task titles and custom values refuse a Social Security or card number
-- (CR020), for every client and every pack. Fixtures (superuser; rolled back at the end): agency 1, owner M, client A with an
-- hvac-style pipeline, one contact, company, deal, task and note.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name) select id, 'A' from agencies;
insert into companies (client_id, name) select id, 'Acme Heating' from clients;
insert into contacts (client_id, first_name, email) select id, 'Ann', 'ann@example.com' from clients;
insert into pipelines (client_id, key, name) select id, 'hvac', 'HVAC jobs' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, c.id, 'Furnace' from pipelines p join pipeline_stages s on s.pipeline_id = p.id join contacts c on c.client_id = p.client_id;
insert into tasks (client_id, contact_id, title) select client_id, id, 'Call back' from contacts;
insert into activities (client_id, contact_id, type, body) select client_id, id, 'note', '{"text": "First call"}' from contacts;

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from contacts where first_name = 'Ann') as ca,
  (select id from companies where name = 'Acme Heating') as co,
  (select id from opportunities where name = 'Furnace') as op,
  (select id from tasks where title = 'Call back') as tk,
  (select id from activities where type = 'note') as nt;
grant select on fx to authenticated, service_role;

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- ---------------------------------------------------------------- as M (MFA done): every guarded column refuses on insert
-- The trigger reads private.*, which authenticated cannot reach: these pass only because the trigger function is a definer (FC1).
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$insert into activities (client_id, contact_id, type, body) select a, ca, 'note', '{"text": "ssn 123-45-6789"}' from fx$$,
  'CR020', 'Sensitive number: store it in the vault', 'a dashed SSN is refused in a note, and the message holds no number');
select throws_ok($$insert into tasks (client_id, contact_id, title) select a, ca, 'card 4111 1111 1111 1111' from fx$$,
  'CR020', null, 'a Luhn-valid card number is refused in a task title');
select throws_ok($$insert into contacts (client_id, first_name, custom) select a, 'Bo', '{"note": "SSN 123 45 6789"}' from fx$$,
  'CR020', null, 'a spaced SSN is refused in a contact''s custom values');
select throws_ok($$insert into companies (client_id, name, custom) select a, 'Bolt', '{"billing": "5555-5555-5555-4444"}' from fx$$,
  'CR020', null, 'a card number is refused in a company''s custom values');
select throws_ok($$insert into opportunities (client_id, pipeline_id, stage_id, name, custom)
    select o.client_id, o.pipeline_id, o.stage_id, 'Boiler', '{"ref": "078-05-1120"}' from opportunities o, fx where o.id = fx.op$$,
  'CR020', null, 'an SSN is refused in a deal''s custom values');
select throws_ok($$insert into contacts (client_id, first_name, custom) select a, 'Cy', '{"a": {"b": [1, "x", {"c": "pay 4111-1111-1111-1111"}]}}' from fx$$,
  'CR020', null, 'a string nested at any depth is checked');
select throws_ok($$insert into activities (client_id, contact_id, type, body) select a, ca, 'note', '{"text": "SSN: 123456789"}' from fx$$,
  'CR020', null, 'nine bare digits after an SSN label are refused (FR8)');
select throws_ok($$insert into tasks (client_id, contact_id, title) select a, ca, 'ITIN 912-70-1234' from fx$$,
  'CR020', null, 'an ITIN is refused (FR9)');
-- Task 92-3 (C119): another script's digits are the same number
select throws_ok($$insert into activities (client_id, contact_id, type, body)
    select a, ca, 'note', jsonb_build_object('text', U&'card \0664\0661\0661\0661 \0661\0661\0661\0661 \0661\0661\0661\0661 \0661\0661\0661\0661') from fx$$,
  'CR020', null, 'a card number in Arabic-Indic digits is refused in a note (C119)');

-- ... and on update
select throws_ok($$update activities set body = '{"text": "ssn 123-45-6789"}' where id = (select nt from fx)$$, 'CR020', null, 'a note edited to hold an SSN is refused');
select throws_ok($$update tasks set title = 'card 4111111111111111' where id = (select tk from fx)$$, 'CR020', null, 'a task title edited to hold a card number is refused');
select throws_ok($$update contacts set custom = '{"note": "123-45-6789"}' where id = (select ca from fx)$$, 'CR020', null, 'a contact edited to hold an SSN is refused');
select throws_ok($$update companies set custom = '{"card": "3782 822463 10005"}' where id = (select co from fx)$$, 'CR020', null, 'a company edited to hold a card number is refused');
select throws_ok($$update opportunities set custom = '{"x": "123 45 6789"}' where id = (select op from fx)$$, 'CR020', null, 'a deal edited to hold an SSN is refused');

-- what looks like one but is not passes
select lives_ok($$insert into activities (client_id, contact_id, type, body) select a, ca, 'note', '{"text": "call (312) 555-1234, EIN 12-3456789, 2026-10-09, 60601-1234"}' from fx$$,
  'phones, EINs, dates and ZIP+4 pass');
select lives_ok($$insert into tasks (client_id, contact_id, title) select a, ca, '4111 1111 1111 1112' from fx$$, 'a number that fails Luhn passes');
select lives_ok($$insert into contacts (client_id, first_name, custom) select a, 'Di', '{"order": "112-1234567-1234565", "id": "900-12-3456"}' from fx$$,
  'an order number that passes Luhn and a number SSA never issues pass');

-- ---------------------------------------------------------------- a row that already holds a match (hosted data, an earlier import)
reset role;
set local session_replication_role = replica;
update contacts set custom = '{"k": "ssn 123-45-6789"}' where id = (select ca from fx);
update activities set body = '{"text": "card 4111 1111 1111 1111"}' where id = (select nt from fx);
set local session_replication_role = origin;
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select lives_ok($$update contacts set tags = '{vip}' where id = (select ca from fx)$$, 'a row that already holds a match still takes an unrelated update');
select lives_ok($$update activities set contact_id = contact_id where id = (select nt from fx)$$, 'a note that already holds a match still takes an update of another column');
select lives_ok($$update contacts set custom = custom || '{"j": "new value"}' where id = (select ca from fx)$$,
  'a new custom value next to an old match is taken: only values that are new are checked');
select lives_ok($$select * from import_contacts((select a from fx), '[{"email": "ann@example.com", "custom": {"m": "from a CSV"}}]')$$,
  'so an import that adds to such a contact does not stop its batch');
select throws_ok($$update contacts set custom = custom || '{"j": "pay 4111 1111 1111 1111"}' where id = (select ca from fx)$$,
  'CR020', null, 'a new match next to an old one is still refused');
select throws_ok($$update contacts set custom = '{"k": "ssn 123-45-6780"}' where id = (select ca from fx)$$,
  'CR020', null, 'an old match edited into another match is refused');
-- an SSN typed in two steps: the first part alone passes, the whole number is a new string and is refused
select lives_ok($$update contacts set custom = custom || '{"p": "123-45"}' where id = (select ca from fx)$$, 'part of a number passes');
select throws_ok($$update contacts set custom = custom || '{"p": "123-45-6789"}' where id = (select ca from fx)$$,
  'CR020', null, 'the number completed in a second update is refused');

-- ---------------------------------------------------------------- the sync worker (service role) is held to the same rule
reset role;
set local role service_role;
select throws_ok($$insert into activities (client_id, contact_id, type, body) select a, ca, 'note', '{"text": "123-45-6789"}' from fx$$,
  'CR020', null, 'the service role is refused too');
reset role;

-- ---------------------------------------------------------------- the functions (superuser: private is closed to API roles, FC2)
select is(private.sensitive_kind('123 45 6789'), 'ssn', 'SQL and TypeScript use the same patterns');
select is(private.sensitive_kind('9400 1000 0000 0000 0000 00'), null, 'a spaced 22-digit tracking number is not cut into a card');
-- A large pasted note must not near the 8 s statement timeout: a lookbehind over two characters made the card search quadratic
-- (4.8 s on 200 KB of card-length runs; 2.6 s on the text below). ~200 KB, digit-dense, with nothing to find, so every pattern scans
-- the whole text; it checks in about 0.13 s.
create function pg_temp.check_ms(p_text text) returns numeric language plpgsql as $$
declare
  v_start timestamptz := clock_timestamp();
begin
  perform private.sensitive_kind(p_text);
  return extract(epoch from clock_timestamp() - v_start) * 1000;
end $$;
select cmp_ok(pg_temp.check_ms(repeat('4111111111111112 x ', 8000) || repeat('12/27 ssn 666123456 x 123-00-4567 x ', 1500)), '<', 1000::numeric,
  'a 200 KB digit-dense text is checked in under a second');
select is(array(select private.json_strings('{"a": "x", "b": [1, "y", {"c": "z"}], "d": null, "e": true}') order by 1), '{x,y,z}',
  'json_strings returns every string value at any depth, and nothing else');
select is(array(select private.json_strings('"top"')), '{top}', 'json_strings returns a top-level string');
select is(array[private.luhn('79927398713'), private.luhn('79927398710'), private.luhn(''), private.luhn('12a4')], array[true, false, false, false],
  'luhn: digits only, the standard check');
-- Task 92-3 (C119): private.ascii_digits reads every script's digits as 0-9, one character for one (Arabic-Indic, fullwidth, and Osmanya
-- and mathematical monospace beyond U+FFFF), and returns a text with none of them as it is.
select is(private.ascii_digits(U&'\0661\0662\0663 \FF14\FF12 \+0104A7 \+01D7FF x9'), '123 42 7 9 x9', 'every script''s digits read as 0-9');
select is(private.ascii_digits(U&'plain text, caf\00E9 123 \00B2'), U&'plain text, caf\00E9 123 \00B2',
  'a text with no other digits is returned as it is (a superscript two is not a decimal digit)');
select cmp_ok(pg_temp.check_ms(repeat(U&'\0664\0661\0661\0661\0661\0661\0661\0661\0661\0661\0661\0661\0661\0661\0661\0662 x ', 10000)), '<', 1000::numeric,
  'a 190 KB text of Arabic-Indic digits is checked in under a second');
-- Fix round 1 (I2): the worst case is a long ordinary text with one other-script digit (the last digit of the last run in the table): every
-- letter would walk the whole table. Each guard that reads it stays under a second.
create function pg_temp.mask_ms(p_text text) returns numeric language plpgsql as $$
declare
  v_start timestamptz := clock_timestamp();
begin
  perform private.mask_sensitive(p_text);
  return extract(epoch from clock_timestamp() - v_start) * 1000;
end $$;
create function pg_temp.json_ms(p_value jsonb) returns numeric language plpgsql as $$
declare
  v_start timestamptz := clock_timestamp();
begin
  perform private.redact_json(p_value);
  return extract(epoch from clock_timestamp() - v_start) * 1000;
end $$;
select cmp_ok(pg_temp.check_ms(repeat('lorem ipsum dolor sit amet ', 7000) || U&'\+01FBF9'), '<', 1000::numeric,
  'a 190 KB English text with one other-script digit is checked in under a second');
select cmp_ok(pg_temp.mask_ms(repeat('lorem ipsum dolor sit amet ', 7000) || U&'\+01FBF9 card 4111 1111 1111 1111'), '<', 1000::numeric,
  'a 190 KB English text with one other-script digit and a card is masked in under a second');
select cmp_ok(pg_temp.json_ms(jsonb_build_object('a', repeat('lorem ipsum dolor sit amet ', 7000) || U&'\+01FBF9', 'b', 'SSN 123-45-6789')), '<', 1000::numeric,
  'a JSON value of 190 KB English with one other-script digit is redacted in under a second');
select is(private.mask_sensitive(U&'ref \0661\0662\0663 card \0664\0661\0661\0661\0661\0661\0661\0661\0661\0661\0661\0661\0661\0661\0661\0661'),
  'ref 123 card [number removed]', 'a stored text that held a number comes back with its digits as 0-9 (redact''s twin returns the folded text)');
select is(
  (select array_agg(tgrelid::regclass::text order by tgrelid::regclass::text) from pg_trigger where tgname = 'reject_sensitive' and not tgisinternal),
  '{activities,appointment_series,appointments,authorizations,client_messages,companies,contacts,document_requests,invoice_items,invoices,opportunities,payments,payouts,referrals,tasks}',
  'the guard runs on activities, appointment_series (a repeating booking''s title; its notes have their own trigger, R5d-2), appointments (titles, engine Task 22), authorizations (revocation notes, Funding Task 10), client_messages (values; the title has its own trigger, engine Task 72), companies, contacts, document_requests (titles; reasons have their own trigger, Funding Task 11), invoice_items (saved item names, engine Task 34b), invoices (descriptions) and payments (notes, engine Task 24), opportunities, payouts (references, Task 94d), referrals (partners'' notes, Task 94b) and tasks');
select is(
  (select array_agg(p.proname::text order by p.proname) from pg_proc p
   where p.pronamespace = 'private'::regnamespace and p.proname in ('luhn', 'sensitive_kind', 'json_strings', 'reject_sensitive', 'ascii_digits')
     and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
          or has_function_privilege('service_role', p.oid, 'execute'))),
  null, 'no API role can call the guard''s functions');
select ok((select prosecdef from pg_proc where oid = 'private.reject_sensitive()'::regprocedure), 'the trigger function is a definer');

-- ---------------------------------------------------------------- the shared case table
-- One table for both checks: tests/unit/funding/sensitive.test.ts reads the JSON array below (the only dollar-quoted "cases" string
-- in this file) and runs every case
-- through findSensitive and stripSensitive, and this file runs the same cases through private.sensitive_kind, so the two cannot drift.
-- kind: what both checks find (null: nothing). stripped: the text after an import strips it (left out: unchanged). why: a note.
create temp table cases as
select * from jsonb_to_recordset($cases$
[
  {"text": "123-45-6789", "kind": "ssn", "stripped": "[removed]"},
  {"text": "123 45 6789", "kind": "ssn", "stripped": "[removed]"},
  {"text": "123-45 6789", "kind": "ssn", "stripped": "[removed]", "why": "the two separators may differ"},
  {"text": "SSN 123-45-6789 on file", "kind": "ssn", "stripped": "SSN [removed] on file"},
  {"text": "ssn:123-45-6789", "kind": "ssn", "stripped": "ssn:[removed]"},
  {"text": "SSN#078-05-1120.", "kind": "ssn", "stripped": "SSN#[removed]."},
  {"text": "(123-45-6789)", "kind": "ssn", "stripped": "([removed])"},
  {"text": "line one\n555-12-3456\nline two", "kind": "ssn", "stripped": "line one\n[removed]\nline two"},
  {"text": "\t899-99-9999", "kind": "ssn", "stripped": "\t[removed]"},
  {"text": "001-01-0001", "kind": "ssn", "stripped": "[removed]"},
  {"text": "665-12-3456", "kind": "ssn", "stripped": "[removed]"},
  {"text": "his 123-45-6789 and hers 987-65-4321", "kind": "ssn", "stripped": "his [removed] and hers [removed]", "why": "the second is an ITIN (FR9)"},
  {"text": "SSN 123-45-6789, card 4111 1111 1111 1111", "kind": "ssn", "stripped": "SSN [removed], card [removed]"},
  {"text": "123-45-6789 4111 1111 1111 1111", "kind": "ssn", "stripped": "[removed] [removed]", "why": "once the SSN is out, the card is a run of its own"},
  {"text": "4111 1111 1111 1111 123-45-6789", "kind": "ssn", "stripped": "[removed] [removed]"},

  {"text": "4111 1111 1111 1111", "kind": "card", "stripped": "[removed]"},
  {"text": "4111-1111-1111-1111", "kind": "card", "stripped": "[removed]"},
  {"text": "4111111111111111", "kind": "card", "stripped": "[removed]"},
  {"text": "5555 5555 5555 4444", "kind": "card", "stripped": "[removed]"},
  {"text": "5105-1051-0510-5100", "kind": "card", "stripped": "[removed]"},
  {"text": "2223 0031 2200 3222", "kind": "card", "stripped": "[removed]", "why": "Mastercard 2-series"},
  {"text": "3782 822463 10005", "kind": "card", "stripped": "[removed]", "why": "Amex, grouped 4-6-5"},
  {"text": "371449635398431", "kind": "card", "stripped": "[removed]"},
  {"text": "6011 1111 1111 1117", "kind": "card", "stripped": "[removed]"},
  {"text": "6011-0009-9013-9424", "kind": "card", "stripped": "[removed]"},
  {"text": "3056 9309 0259 04", "kind": "card", "stripped": "[removed]", "why": "Diners, 14 digits"},
  {"text": "3852 0000 0232 37", "kind": "card", "stripped": "[removed]"},
  {"text": "3530 1113 3330 0000", "kind": "card", "stripped": "[removed]", "why": "JCB"},
  {"text": "3566-0020-2036-0505", "kind": "card", "stripped": "[removed]"},
  {"text": "6200 0000 0000 0005", "kind": "card", "stripped": "[removed]", "why": "UnionPay"},
  {"text": "4222222222222", "kind": null, "why": "a 13-digit Visa: no longer issued, so not matched (FR11)"},
  {"text": "4111 1111 1111 1111 003", "kind": "card", "stripped": "[removed]", "why": "19 digits, the longest"},
  {"text": "Visa:4111-1111-1111-1111", "kind": "card", "stripped": "Visa:[removed]"},
  {"text": "card 4111 1111 1111 1111 exp 12/27", "kind": "card", "stripped": "card [removed] exp 12/27"},
  {"text": "#4111111111111111.", "kind": "card", "stripped": "#[removed]."},
  {"text": "pay 4111 1111 1111 1111, then 5555 5555 5555 4444", "kind": "card", "stripped": "pay [removed], then [removed]"},
  {"text": "4111-1111-1111-1111-", "kind": "card", "stripped": "[removed]-"},
  {"text": "card4111111111111111", "kind": "card", "stripped": "card[removed]"},
  {"text": "https://pay.example.com/c/4111111111111111", "kind": "card", "stripped": "https://pay.example.com/c/[removed]"},

  {"text": "(312) 555-1234", "kind": null},
  {"text": "call (312) 555-1234", "kind": null},
  {"text": "312-555-1234", "kind": null},
  {"text": "312.555.1234", "kind": null},
  {"text": "312 555 1234", "kind": null},
  {"text": "3125551234", "kind": null},
  {"text": "+13125551234", "kind": null},
  {"text": "+1 312 555 1234", "kind": null},
  {"text": "+1 (312) 555-1234", "kind": null},
  {"text": "+1-312-555-1234", "kind": null},
  {"text": "1-312-555-1234", "kind": null},
  {"text": "1 (800) 555-1234", "kind": null},
  {"text": "312-555-1234 x123", "kind": null},
  {"text": "312-555-1234 ext. 4567", "kind": null},
  {"text": "+44 20 7946 0958", "kind": null},
  {"text": "+44 7911 123456", "kind": null},
  {"text": "+49 1512 3456789", "kind": null},
  {"text": "+49 30 12345678", "kind": null},
  {"text": "+33 1 23 45 67 89", "kind": null},
  {"text": "+61 2 9876 5432", "kind": null},
  {"text": "+52 55 1234 5678", "kind": null},
  {"text": "+55 11 91234-5678", "kind": null},
  {"text": "+91 98765 43210", "kind": null},
  {"text": "+86 138 0013 8000", "kind": null},
  {"text": "+81 3-1234-5678", "kind": null},
  {"text": "Call 312-555-1234 or 312-555-9876", "kind": null},
  {"text": "312-555-1234, 312-555-9876", "kind": null},
  {"text": "Phones: 312-555-1234 312-555-9876", "kind": null, "why": "one run of 20 digits, longer than a card"},
  {"text": "+1 312 555 1234 / +1 312 555 9876", "kind": null},
  {"text": "+13125551234 +13125559876", "kind": null},

  {"text": "EIN 12-3456789", "kind": null},
  {"text": "12-3456789", "kind": null},
  {"text": "EIN: 98-7654321", "kind": null},
  {"text": "Tax ID 45-6789012", "kind": null},

  {"text": "2026-10-09", "kind": null},
  {"text": "10/09/2026", "kind": null},
  {"text": "10-09-2026", "kind": null},
  {"text": "09.10.2026", "kind": null},
  {"text": "2026 10 09", "kind": null},
  {"text": "Oct 9, 2026", "kind": null},
  {"text": "20261009", "kind": null},
  {"text": "2026-10-09T15:00:00.000Z", "kind": null},
  {"text": "2026-10-09 to 2026-10-16", "kind": null},
  {"text": "2026-10-09 2026-10-17", "kind": null, "why": "16 digits that pass Luhn; no card starts with 20"},
  {"text": "10-09-2026 10-16-2027", "kind": null, "why": "16 digits that pass Luhn; no card starts with 1"},

  {"text": "60601-1234", "kind": null},
  {"text": "Chicago, IL 60601-1234", "kind": null},
  {"text": "60601 1234", "kind": null},
  {"text": "ZIP 60601-1234, USA", "kind": null},

  {"text": "order 1234-5678", "kind": null},
  {"text": "Order #100234", "kind": null},
  {"text": "INV-2026-0001", "kind": null},
  {"text": "Invoice 2026-000123", "kind": null},
  {"text": "Invoice INV-000123456789", "kind": null},
  {"text": "PO 4500012345", "kind": null},
  {"text": "Amazon order 112-1234567-1234565", "kind": null, "why": "17 digits that pass Luhn; no card starts with 1"},
  {"text": "Walmart order 2000123-45678901", "kind": null, "why": "15 digits that pass Luhn; no card starts with 20"},
  {"text": "eBay order 12-34567-89012", "kind": null},
  {"text": "Ref 0012345678901237", "kind": null, "why": "16 digits that pass Luhn; no card starts with 0"},
  {"text": "Tracking 1Z999AA10123456784", "kind": null},
  {"text": "9400 1000 0000 0000 0000 00", "kind": null},
  {"text": "tracking 9407 1118 9876 5432 1012 34", "kind": null},
  {"text": "9400100000000000000000", "kind": null},
  {"text": "FedEx 7489 1234 5678", "kind": null},
  {"text": "ISBN 978-3-16-148410-0", "kind": null},

  {"text": "000-12-3456", "kind": null, "why": "SSA never issues area 000"},
  {"text": "666-12-3456", "kind": null, "why": "SSA never issues area 666"},
  {"text": "900-12-3456", "kind": null, "why": "area 900-999 with a group no ITIN uses"},
  {"text": "999-99-9999", "kind": "ssn", "stripped": "[removed]", "why": "an ITIN shape: area 9xx, group 94-99 (FR9)"},
  {"text": "912-70-1234", "kind": "ssn", "stripped": "[removed]", "why": "an ITIN (FR9)"},
  {"text": "123-00-4567", "kind": null, "why": "SSA never issues group 00"},
  {"text": "123-45-0000", "kind": null, "why": "SSA never issues serial 0000"},
  {"text": "123456789", "kind": null, "why": "nine bare digits are not matched, to spare phones and ids"},
  {"text": "SSN 123456789", "kind": "ssn", "stripped": "SSN [removed]", "why": "nine bare digits after an SSN label (FR8)"},
  {"text": "routing 021000021", "kind": null},
  {"text": "SIN 046 454 286", "kind": null},
  {"text": "1123-45-6789", "kind": null},
  {"text": "123-45-67890", "kind": null},
  {"text": "123-45-6789-0", "kind": null},

  {"text": "4111 1111 1111 1112", "kind": null},
  {"text": "4111-1111-1111-1112", "kind": null},
  {"text": "4111111111111112", "kind": null},
  {"text": "5555 5555 5555 4440", "kind": null},
  {"text": "6011 1111 1111 1118", "kind": null},
  {"text": "378282246310006", "kind": null},

  {"text": "https://facebook.com/profile.php?id=100012345678902", "kind": null, "why": "15 digits that pass Luhn; no card starts with 1"},
  {"text": "https://x.com/acme/status/1798765432109876548", "kind": null, "why": "19 digits that pass Luhn; no card starts with 1"},
  {"text": "$1,234,567.89", "kind": null},
  {"text": "IP 192.168.1.1", "kind": null},
  {"text": "Lat 41.878113, Lng -87.629799", "kind": null},
  {"text": "", "kind": null},
  {"text": "４１１１ １１１１ １１１１ １１１１", "kind": "card", "stripped": "[removed]", "why": "every script's digits count, in both checks (Task 92-3, C119)"},
  {"text": "١٢٣-٤٥-٦٧٨٩", "kind": "ssn", "stripped": "[removed]", "why": "every script's digits count, in both checks (Task 92-3, C119)"},
  {"text": "4111\u00a01111\u00a01111\u00a01111", "kind": "card", "stripped": "[removed]", "why": "a no-break space counts as a space"},
  {"text": "4111 1111 1111 1111 12/27", "kind": "card", "stripped": "[removed] 12/27", "why": "a slashed date is blanked before the card search"},
  {"text": "555-1234 555-9874", "kind": null, "why": "14 digits starting 55: no network issues that"},
  {"text": "312-555-1234 555-9877", "kind": null},
  {"text": "(312) 555-1234 555-9874", "kind": null},
  {"text": "312-555-1234 4568", "kind": null},
  {"text": "Chicago IL 60601 312-555-1235", "kind": null},
  {"text": "Chicago IL 60601-1234 312-555-1231", "kind": null},
  {"text": "312-555-1234 60608", "kind": null},
  {"text": "EIN 45-6789012 46-1234565", "kind": null},
  {"text": "fb ad 23851234567890121", "kind": null},
  {"text": "fb adset 6051234567896", "kind": null},
  {"text": "Shopify order 5123456789010", "kind": null},
  {"text": "PIN 24-11-205-018-0004", "kind": null},
  {"text": "PIN 31-11-205-018-0005", "kind": null},
  {"text": "c9bf9e57-1685-4c89-b416-414000000001", "kind": null},
  {"text": "550e8400-e29b-41d4-a716-446655440000", "kind": null},
  {"text": "sha 7f3a541234567890125b9c2", "kind": null},
  {"text": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08", "kind": null},
  {"text": "ve9EPM428h8vShlRW1KT", "kind": null},
  {"text": "cus_NffrFeUfNV2Hib pi_3MtwBwLkdIwHu7ix28a3tqPa ch_3MmlLrLkdIwHu7ix0snN0B15", "kind": null},
  {"text": "1728470400000", "kind": null},
  {"text": "$4,500 $5,200 $6,100 $7,000", "kind": null},
  {"text": "Zoom 812 3456 7890 code 123456", "kind": null},

  {"text": "Atlanta GA 30301 404-555-1236", "kind": "card", "stripped": "Atlanta GA [removed]", "why": "known false hit: a ZIP 300-305xx followed by a phone reads as Diners"},
  {"text": "Nashville TN 37203 615-555-1231", "kind": "card", "stripped": "Nashville TN [removed]", "why": "known false hit: a ZIP 37xxx followed by a phone reads as Amex"},
  {"text": "Visits 23-10-2026 30-10-2021", "kind": "card", "stripped": "Visits [removed]", "why": "known false hit: a dd-mm-yyyy pair"},
  {"text": "Quotes 4500 5200 6100 7500", "kind": "card", "stripped": "Quotes [removed]", "why": "known false hit: amounts joined by single spaces"},

  {"text": "ssn:123456789", "kind": "ssn", "stripped": "ssn:[removed]"},
  {"text": "SS# 123456789", "kind": "ssn", "stripped": "SS# [removed]"},
  {"text": "SSN No. 123456789", "kind": "ssn", "stripped": "SSN No. [removed]"},
  {"text": "Social Security 123456789", "kind": "ssn", "stripped": "Social Security [removed]"},
  {"text": "social security number: 123456789", "kind": "ssn", "stripped": "social security number: [removed]"},
  {"text": "Soc Sec 123456789", "kind": "ssn", "stripped": "Soc Sec [removed]"},
  {"text": "soc. sec. #123456789", "kind": "ssn", "stripped": "soc. sec. #[removed]"},
  {"text": "EIN/SSN: 123456789", "kind": "ssn", "stripped": "EIN/SSN: [removed]"},
  {"text": "SSN 666123456SSN 123456789", "kind": "ssn", "stripped": "SSN 666123456SSN [removed]", "why": "a label right after other digits still counts, in both checks"},
  {"text": "ITIN 987-65-4321 and SSN 912701234", "kind": "ssn", "stripped": "ITIN [removed] and SSN [removed]"},

  {"text": "SSN 1234567890", "kind": null},
  {"text": "SSN 666123456", "kind": null},
  {"text": "SSN on file, ref 123456789", "kind": null, "why": "the label is too far"},
  {"text": "Business# 123456789", "kind": null},
  {"text": "Access# 123456789", "kind": null},
  {"text": "SSN last 4: 6789", "kind": null},

  {"text": "4111111111111111 12/27", "kind": "card", "stripped": "[removed] 12/27"},
  {"text": "exp 12/27 4111 1111 1111 1111", "kind": "card", "stripped": "exp 12/27 [removed]"},
  {"text": "10/09/2026 4111 1111 1111 1111", "kind": "card", "stripped": "10/09/2026 [removed]"},
  {"text": "https://pay.example.com/c/4111111111111111/12", "kind": "card", "stripped": "https://pay.example.com/c/[removed]/12"},
  {"text": "2026-10-09 4111 1111 1111 1111", "kind": null, "why": "known gap: an ISO date joined to the card makes a 20-digit run"},
  {"text": "4111\u202f1111\u202f1111\u202f1111", "kind": "card", "stripped": "[removed]", "why": "a narrow no-break space counts as a space"},
  {"text": "4111\u20071111\u20071111\u20071111", "kind": "card", "stripped": "[removed]", "why": "a figure space counts as a space"},
  {"text": "ssn\u00a0123-45-6789", "kind": "ssn", "stripped": "ssn\u00a0[removed]", "why": "the no-break space outside the number is kept"},
  {"text": "card \u0664\u0661\u0661\u0661 \u0661\u0661\u0661\u0661 \u0661\u0661\u0661\u0661 \u0661\u0661\u0661\u0661", "kind": "card", "stripped": "card [removed]", "why": "Arabic-Indic digits are the same number (C119)"},
  {"text": "SSN \u0967\u0968\u0969-\u096a\u096b-\u096c\u096d\u096e\u096f", "kind": "ssn", "stripped": "SSN [removed]", "why": "Devanagari digits"},
  {"text": "\uff14\uff11\uff11\uff11\uff11\uff11\uff11\uff11\uff11\uff11\uff11\uff11\uff11\uff11\uff11\uff11 12/27", "kind": "card", "stripped": "[removed] 12/27", "why": "fullwidth digits"},
  {"text": "ssn \ud835\udfcf\ud835\udfd0\ud835\udfd1\ud835\udfd2\ud835\udfd3\ud835\udfd4\ud835\udfd5\ud835\udfd6\ud835\udfd7", "kind": "ssn", "stripped": "ssn [removed]", "why": "mathematical bold digits, beyond U+FFFF"},
  {"text": "4111 \u0661\u0661\u0661\u0661 1111 \u0967\u0967\u0967\u0967", "kind": "card", "stripped": "[removed]", "why": "digits of three scripts in one number"},
  {"text": "order \u0661\u0662\u0663\u0664-\u0665\u0666\u0667\u0668", "kind": null}
]
$cases$::jsonb) as c (text text, kind text, stripped text, why text);

select cmp_ok((select count(*)::int from cases), '>=', 100, 'the shared case table is loaded');
select is((select array_agg(distinct coalesce(kind, 'none') order by coalesce(kind, 'none')) from cases), '{card,none,ssn}', 'it has hits of both kinds and values that must pass');
select is((select array_agg(text order by text) from cases where private.sensitive_kind(text) is distinct from kind), null,
  'SQL finds what the TypeScript check finds in every shared case');
select is((select array_agg(text order by text) from cases where private.sensitive_kind(coalesce(stripped, text)) is not null), null,
  'every value as an import strips it passes the SQL check');
-- Stored message bodies are masked, not refused (engine Task 5, EN14): private.mask_sensitive takes out exactly what an import strips.
select is((select array_agg(text order by text) from cases
           where private.mask_sensitive(text) is distinct from replace(coalesce(stripped, text), '[removed]', '[number removed]')), null,
  'a stored message masks what an import strips, in every shared case');

select * from finish();
rollback;
