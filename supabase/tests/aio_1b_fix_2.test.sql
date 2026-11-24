begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
select plan(16);

-- Self-contained: every agency deleted inside this file's transaction (own_agency_id goes null with it), put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- AIO-1 Part B fix round 2 (EN1016): security F2 (a Send later message whose words hold a figure goes only to the address it was scheduled
-- for: RECIPIENT_CHANGED) and F3 (more invisible characters refused in a rule).
-- Fixtures (superuser; rolled back): agency O (ours: owner W, staff S assigned to F without the money grant), F funding, A hvac. Fay on F,
-- Ana on A, each with an email, a phone and a conversation.
insert into auth.users (id) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), ('cccccccc-cccc-cccc-cccc-cccccccccccc');
insert into agencies (name, is_demo) values ('O', false);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join (values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'owner'), ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'staff')) v (u, r) on true;
update private.platform_settings set own_agency_id = (select id from agencies where name = 'O') where id;
insert into clients (agency_id, name, timezone, pack_key) select a.id, v.n, 'America/New_York', v.p from (values ('A', 'hvac'), ('F', 'funding')) v (n, p) cross join agencies a;
insert into client_assignments (agency_id, client_id, user_id) select c.agency_id, c.id, 'cccccccc-cccc-cccc-cccc-cccccccccccc' from clients c;
insert into contacts (client_id, first_name, phone, email)
  select c.id, case c.name when 'A' then 'Ana' else 'Fay' end, '+1212555' || lpad(c.id::text, 4, '0'), lower(c.name) || '@example.test' from clients c;
insert into messages (client_id, contact_id, channel, direction, status, body) select k.client_id, k.id, 'sms', 'in', 'received', 'Hi' from contacts k;

create function pg_temp.c(p_name text) returns bigint language sql stable security definer as $$ select id from public.clients where name = p_name $$;
create function pg_temp.k(p_client text) returns bigint language sql stable security definer as $$ select k.id from public.contacts k where k.client_id = pg_temp.c(p_client) $$;
create function pg_temp.as_member(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","session_id":"%s","aal":"aal2","role":"authenticated"}', p_user, p_user), true);
  select set_config('role', 'authenticated', true);
$$;
grant execute on function pg_temp.c(text), pg_temp.k(text) to authenticated;

-- ---------------------------------------------------------------- 4. Send later goes only where it was scheduled

select pg_temp.as_member('cccccccc-cccc-cccc-cccc-cccccccccccc');
select lives_ok($$ select public.scheduled_message_add(pg_temp.k('F'), 'email', null, 'Invoice for $1,200.00', 'Your invoice for $1,200.00 is due.', '{}', '{}', now() + interval '1 day') $$,
  'staff schedule an email with a figure on our funding client');
reset role;
select is((select recipient from scheduled_messages where client_id = pg_temp.c('F')), 'f@example.test', 'the row keeps the address it was scheduled for');
-- the rest straight in (as the composer's add would make them); a recipient handed in is never kept: the contact's own is
insert into scheduled_messages (client_id, conversation_id, contact_id, channel, subject, body, send_at, created_by, recipient)
  select k.client_id, (select id from conversations v where v.contact_id = k.id), k.id, v.ch, v.s, v.b, now() + interval '1 day', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'me@evil.test'
  from contacts k join (values ('Fay', 'email', 'Hello', 'Your file is with us.'), ('Fay', 'sms', '', 'Your payment of $450.00 cleared.'),
                               ('Ana', 'email', 'Invoice for $89.00', 'Your invoice for $89.00 is due.')) v (n, ch, s, b) on v.n = k.first_name;
select is((select array_agg(c.name || ':' || s.channel || ':' || s.recipient order by c.name, s.channel, s.body) from scheduled_messages s join clients c on c.id = s.client_id),
  array['A:email:a@example.test', 'F:email:f@example.test', 'F:email:f@example.test', 'F:sms:+1212555' || lpad(pg_temp.c('F')::text, 4, '0')],
  'each keeps its contact''s address (the email, or the phone for a text), never one handed in');
-- a member changes Fay's email and phone; fix 2b: Ana's email changes too (hvac, whose figures are never masked)
update contacts set email = 'staff-own@example.test', phone = '+12125559999' where id = pg_temp.k('F');
update contacts set email = 'ana-new@example.test' where id = pg_temp.k('A');
update scheduled_messages set send_at = now() - interval '1 minute';
set local role service_role;
select is((select array_agg(s.body order by s.body) from public.scheduled_messages_claim(10) s), array['Your file is with us.', 'Your invoice for $89.00 is due.'],
  'the drain takes words with no figure, and another client''s figure to the contact''s address now (fix 2b: only masked rows are pinned)');
reset role;
select is((select array_agg(c.name || ':' || s.channel || ':' || s.status || ':' || coalesce(s.error_code, '-') order by c.name, s.channel, s.body) from scheduled_messages s join clients c on c.id = s.client_id),
  array['A:email:sending:-', 'F:email:sending:-', 'F:email:failed:RECIPIENT_CHANGED', 'F:sms:failed:RECIPIENT_CHANGED'],
  'on our funding client a figure that would go to the new email or the new phone is never sent: RECIPIENT_CHANGED');
select is((select count(*)::int from scheduled_messages where error_code = 'RECIPIENT_CHANGED' and locked_until is null and attempts = 0), 2, '... nothing was tried for them');
-- an address back as it was (a typo fixed and undone), in another case: it goes
insert into scheduled_messages (client_id, conversation_id, contact_id, channel, subject, body, send_at, created_by)
  select k.client_id, (select id from conversations v where v.contact_id = k.id), k.id, 'email', 'Invoice for $1,200.00', 'Your invoice for $1,200.00 is due.', now() + interval '1 day',
         'cccccccc-cccc-cccc-cccc-cccccccccccc' from contacts k where k.id = pg_temp.k('F');
update contacts set email = 'STAFF-OWN@example.test ' where id = pg_temp.k('F');
update scheduled_messages set send_at = now() - interval '1 minute' where status = 'scheduled';
set local role service_role;
select is((select count(*)::int from public.scheduled_messages_claim(10)), 1, 'the same address in another case still goes');
reset role;
-- the rows stored before: their address as it was when the migration ran
select is((select count(*)::int from scheduled_messages where recipient is null), 0, 'no row is left without its address');
select is((has_column_privilege('authenticated', 'public.scheduled_messages', 'recipient', 'SELECT'), has_column_privilege('authenticated', 'public.scheduled_messages', 'recipient', 'UPDATE'))::text,
  '(f,f)', 'members neither read nor change it (they read the contact instead)');

-- ---------------------------------------------------------------- 5. more invisible characters refused in a rule

select pg_temp.as_member('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select throws_ok($$ select public.ai_rule_add(pg_temp.c('A'), 'Say' || chr(65024) || ' hello.') $$, 'AI005', null, 'a variation selector (U+FE00) is refused');
select throws_ok($$ select public.ai_rule_add(pg_temp.c('A'), 'Say' || chr(65039) || ' hello.') $$, 'AI005', null, '... and U+FE0F');
select throws_ok($$ select public.ai_rule_add(pg_temp.c('A'), 'Say' || chr(917760) || ' hello.') $$, 'AI005', null, '... and the supplement''s (U+E0100)');
select throws_ok($$ select public.ai_rule_add(pg_temp.c('A'), 'Say' || chr(847) || ' hello.') $$, 'AI005', null, 'the combining grapheme joiner (U+034F)');
select throws_ok($$ select public.ai_rule_add(pg_temp.c('A'), 'Say' || chr(12644) || ' hello.') $$, 'AI005', null, 'the Hangul filler (U+3164)');
select throws_ok($$ select public.ai_rule_add(pg_temp.c('A'), 'Say' || chr(10240) || ' hello.') $$, 'AI005', null, 'the braille blank (U+2800)');
reset role;
select throws_ok($$ insert into ai_rules (client_id, body) values (pg_temp.c('A'), 'Say' || chr(917999) || ' hi.') $$, '23514', null, 'the table refuses one too (U+E01EF)');

select * from finish();
rollback;
