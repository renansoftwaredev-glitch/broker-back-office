begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- F2-O fix round 2 (re-review task-f2-o-rereview.md R1, nit): Health names a stored move whose number is not the client's here (a
-- put-back that failed at Disconnect, or a move refused half-way) once it is 15 minutes old, so a number left reaching neither app is
-- never silent; it clears when the move is put back or cleared. Numbers in use here, young moves and Deleted clients stay out. The
-- number lookups by e164 (the inbound and voice routes) have an index.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name) select a.id, v.c from agencies a, (values ('A'), ('B')) v (c);
create temp table fx as select (select id from clients where name = 'A') a, (select id from clients where name = 'B') b;
-- A: one move left behind 20 minutes ago, one in use here, one just made; B (in Deleted): one left behind
select twilio_number_move_save(x.c, 'PN' || repeat(x.d, 32), x.e, '{}', null, null)
from fx, (values ((select a from fx), 'a', '+13125550101'), ((select a from fx), 'b', '+13125550102'), ((select a from fx), 'c', '+13125550103'),
                 ((select b from fx), 'd', '+13125550104')) x (c, d, e);
update private.twilio_number_moves set created_at = now() - interval '20 minutes' where provider_ref <> 'PN' || repeat('c', 32);
insert into phone_numbers (client_id, provider, e164, provider_ref) select a, 'twilio', '+13125550102', 'PN' || repeat('b', 32) from fx;
update clients set deleted_at = now() where name = 'B';

select private.health_check();
select is((select array_agg(h.key order by h.key) from health_problems h where h.key like 'twilio_number_not_put_back:%' and h.resolved_at is null),
  array['twilio_number_not_put_back:' || (select a from fx) || '.PN' || repeat('a', 32)],
  'only the move left behind for 15 minutes or more on a live client, with no number here');
select ok((select h.words from health_problems h where h.key like 'twilio_number_not_put_back:%' and h.resolved_at is null)
          like '+13125550101 on A was not put back where it was, so its texts and calls may reach neither app%', 'in words, with the client');
select ok((select h.todo from health_problems h where h.key like 'twilio_number_not_put_back:%' and h.resolved_at is null) like '%press Move back%',
  'with what to do');
update private.twilio_number_moves set created_at = now() - interval '20 minutes' where provider_ref = 'PN' || repeat('c', 32);
select private.health_check();
select is((select count(*)::int from health_problems h where h.key like 'twilio_number_not_put_back:%' and h.resolved_at is null), 2,
  'the half-done move joins once it is 15 minutes old');
select twilio_number_move_drop((select a from fx), 'PN' || repeat('a', 32), null);
select twilio_number_move_drop((select a from fx), 'PN' || repeat('c', 32), null);
select private.health_check();
select is((select count(*)::int from health_problems h where h.key like 'twilio_number_not_put_back:%' and h.resolved_at is null), 0,
  'put back or cleared: Health clears it');
select is((select count(*)::int from health_problems h where h.key like 'twilio_number_not_put_back:%' and h.resolved_at is not null), 2, 'both resolved');
select ok(exists (select 1 from pg_indexes i where i.schemaname = 'public' and i.tablename = 'phone_numbers' and i.indexdef like '%(e164)%'),
  'the number lookups by e164 have an index');

select * from finish();
rollback;
