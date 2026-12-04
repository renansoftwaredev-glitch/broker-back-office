begin;
create extension if not exists pgtap with schema extensions;
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(8);

-- Broker P1 Task 7 (spec 6.2 step 3, 6.3): what the broker's team sees of an agent's file. Funding HQ's "Sent by agents" lists agent files
-- still in the first stage with what they miss; the board card names the agent; an upload or a signature on an agent's file alerts the
-- deal's owner, or every owner and admin while it has none, once.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- M = owner, D = admin, S = staff (assigned)
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('55555555-5555-5555-5555-555555555555'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'),
    ('55555555-5555-5555-5555-555555555555', 'admin'), ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key, timezone, created_at) select id, 'Acme Funding', 'funding', 'America/Chicago', now() - interval '1 day' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.k, v.pos, 'open' from pipelines p cross join (values ('new_application', 1), ('in_review', 2)) v (k, pos);
insert into partner_programs (client_id, code, name, pipeline_keys) select id, 'acmeprog1', 'Acme Funding', array['business_funding'] from clients;
insert into partners (client_id, code, name, kind) select id, 'P-0001', 'Lakeshore', 'iso' from clients;
insert into partner_users (client_id, partner_id, name, email) select client_id, id, 'Lake Agent', 'lake@example.test' from partners;
insert into contacts (client_id, first_name, last_name, email) select id, 'Dana', v.n, lower(v.n) || '@example.test' from clients cross join (values ('Copperline'), ('Walkin')) v (n);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select c.client_id, p.id, s.id, c.id, c.last_name from contacts c join pipelines p on p.client_id = c.client_id
  join pipeline_stages s on s.pipeline_id = p.id and s.key = 'new_application';
insert into referrals (client_id, partner_id, partner_user_id, source, contact_id, opportunity_id, first_name, last_name, business_name, purpose,
                       outcome, consent_version, consent_sha256)
  select o.client_id, u.partner_id, u.id, 'form', o.contact_id, o.id, 'Dana', 'Copperline', 'Copperline', 'Equipment', 'created', 'v2', repeat('a', 64)
  from opportunities o cross join partner_users u where o.name = 'Copperline';
do $$ begin perform private.funding_link_make(o.client_id, o.contact_id, o.id, 'partner') from public.opportunities o where o.name = 'Copperline'; end $$;
create temp table fx as select (select id from clients) as a, (select id from pipelines) as p, (select id from opportunities where name = 'Copperline') as deal,
  (select r.id from document_requests r join document_links l on l.id = r.link_id where r.class = 'bank_statement') as req;
grant select on fx to authenticated;

-- ---------------------------------------------------------------- Sent by agents; the board card

set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select results_eq($$ select deal_name, partner_name, 'Bank statements' = any (missing) or exists (select 1 from unnest(missing) m where m ilike '%statement%')
                     from public.agent_files_new((select a from fx)) $$,
  $$ values ('Copperline'::text, 'Lakeshore'::text, true) $$, 'a member sees the agent''s new file, the agent and what it misses');
select results_eq($$ select name, partner_name from public.pipeline_board_cards((select a from fx), (select p from fx)) order by name $$,
  $$ values ('Copperline'::text, 'Lakeshore'::text), ('Walkin'::text, null::text) $$, 'the board card names the agent; a deal of no agent names none');
reset role;

-- ---------------------------------------------------------------- alerts

create temp table before as select count(*) as n from notifications;
update document_requests set status = 'received', received_at = now() where id = (select req from fx);
select is((select count(*) from notifications) - (select n from before), 2::bigint, 'with no deal owner, the owner and the admin are alerted');
select ok(exists (select 1 from notifications where text like 'Copperline: new % from the owner'), 'in words: the business, the document and who sent it');
update document_requests set status = 'received', received_at = now() where id = (select req from fx);
select is((select count(*) from notifications) - (select n from before), 2::bigint, 'the same upload never alerts twice');
update opportunities set owner_user_id = '44444444-4444-4444-4444-444444444444' where id = (select deal from fx);
update document_requests set status = 'replace', reason = 'Page 2 is missing' where id = (select req from fx);
update document_requests set status = 'received', received_at = now() where id = (select req from fx);
select is((select count(*) from notifications where user_id = '44444444-4444-4444-4444-444444444444'), 1::bigint, 'with an owner, the owner alone is alerted');

-- ---------------------------------------------------------------- out of the first stage

update opportunities set stage_id = (select id from pipeline_stages where key = 'in_review') where id = (select deal from fx);
set local role authenticated;
select is((select count(*) from public.agent_files_new((select a from fx))), 0::bigint, 'a file past the first stage leaves Sent by agents');
reset role;
select is((select count(*) from notifications where text like 'Walkin%'), 0::bigint, 'a deal of no agent never alerts');

select * from finish();
rollback;
