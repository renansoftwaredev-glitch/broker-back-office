begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R6b-1 fix round 1 (Ruling EN444; R6a-1's check): outbound_leads.place_id, the one Google value kept (for the match only), can be stored.
-- R6a-1's pattern `{1,300}` is not a valid Postgres regular expression (repetition counts stop at 255), so every write of a place id failed with
-- 2201B; migration outbound_place_id makes it `{1,255}`.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name) select id, 'A' from agencies;
insert into outbound_runs (client_id, kind, name) select id, 'prospecting', 'Run' from clients;
insert into outbound_leads (client_id, run_id, state) select client_id, id, 'check' from outbound_runs;

select lives_ok($$ update outbound_leads set place_id = 'ChIJN1t_tDeuEmsRUsoyG83frY4' $$, 'a Google place id is stored');
select lives_ok($$ update outbound_leads set place_id = repeat('a', 255) $$, 'a 255-character place id is stored');
select is((select char_length(place_id) from outbound_leads), 255, 'whole');
select throws_ok($$ update outbound_leads set place_id = repeat('a', 256) $$, '23514', null, 'a 256-character one is refused');
select throws_ok($$ update outbound_leads set place_id = 'ChIJ N1t' $$, '23514', null, 'and so is any character outside letters, digits, _ and -');

select * from finish();
rollback;
