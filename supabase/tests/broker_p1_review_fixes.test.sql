begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

-- Broker P1 final review (fix pass): the finish of an upload looks up only the caller's own pending upload; an "Another document" upload
-- leaves no open request until it arrives; a second confirm for one email makes no second waiting request; a paused agent gets no file
-- emails but a commission paid; the "received" notice knows a known business; and the Send a file page can ask whether the agent may send.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

create or replace function private.partner_on_file(p_client_id bigint, p_partner_id bigint, out agreement boolean, out w9 boolean, out tin boolean)
language sql stable set search_path = '' as $$
  select x.name like 'Paid%' or x.name like 'Half%', x.name like 'Paid%', x.name like 'Paid%' from public.partners x where x.id = p_partner_id
$$;

insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, pack_key, timezone) select id, 'Acme Funding', 'funding', 'America/Chicago' from agencies;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select p.client_id, p.id, 'new_application', 'New', 1, 'open' from pipelines p;
insert into partner_programs (client_id, code, name, pipeline_keys, self_signup) select id, 'acmeprog1', 'Acme Funding', array['business_funding'], true from clients;
insert into partners (client_id, code, name, kind, earns_commission)
  select c.id, v.code, v.n, 'iso', v.earns from clients c cross join (values ('P-0001', 'Paid Agent A', true), ('P-0002', 'Paid Agent B', true), ('P-0003', 'Half Agent', true)) v (code, n, earns);
insert into partner_users (client_id, partner_id, name, email) select client_id, id, name, lower(replace(name, ' ', '.')) || '@example.test' from partners;
create function pg_temp.h(p text) returns bytea language sql immutable as $$ select extensions.digest(p, 'sha256') $$;
insert into partner_sessions (id_hash, client_id, partner_user_id, expires_at)
  select pg_temp.h('s-' || x.code), u.client_id, u.id, now() + interval '7 days' from partner_users u join partners x on x.id = u.partner_id;
create temp table sent as select public.partner_file_submit('acmeprog1', pg_temp.h('s-P-0001'),
  jsonb_build_object('business_name', 'Copperline', 'first_name', 'Dana', 'last_name', 'Copperline', 'email', 'dana@copperline.test', 'phone', '+12125550187',
                     'amount_cents', 2500000, 'purpose', 'Equipment'), jsonb_build_object('version', 'v2', 'sha256', repeat('a', 64)), '198.51.100.7') as r;
create temp table fx as select (r ->> 'referral_id')::bigint as ref from sent;

-- ---------------------------------------------------------------- Important 1: the finish looks up the caller's own upload only

create temp table extra as select * from public.partner_upload_begin('acmeprog1', pg_temp.h('s-P-0001'), (select ref from fx), null, 'application/pdf', 100, '\x01'::bytea, 'v1');
select is((select count(*) from public.partner_upload_path('acmeprog1', pg_temp.h('s-P-0002'), (select id from extra))), 0::bigint,
  'agent B finds nothing for agent A''s pending upload');
select is((select count(*) from public.partner_upload_path('acmeprog1', pg_temp.h('nobody'), (select id from extra))), 0::bigint, 'no session finds nothing');
select is((select storage_path from public.partner_upload_path('acmeprog1', pg_temp.h('s-P-0001'), (select id from extra))), (select storage_path from extra),
  'agent A finds their own pending upload');

-- ---------------------------------------------------------------- Important 2: no open request before an extra document arrives

select is((select count(*) from document_requests where title = 'From the agent'), 0::bigint, 'an extra upload begun leaves no open request on the owner''s link');
select lives_ok($$ select public.partner_upload_complete('acmeprog1', pg_temp.h('s-P-0001'), (select id from extra)) $$, 'it arrives');
select results_eq($$ select status, vault_document_id from document_requests where title = 'From the agent' $$,
  $$ select 'received'::text, (select id from extra) $$, 'and only then is it a received "From the agent" item');

-- ---------------------------------------------------------------- Important 3: one waiting request per email

select public.partner_application_submit('acmeprog1', 'Ann Agent', 'Agent Co', 'ann@example.test', '+12125550100', 'ip-1', pg_temp.h('t1')) is not null as a,
       public.partner_application_submit('acmeprog1', 'Ann Agent', 'Agent Co', 'ann@example.test', '+12125550100', 'ip-1', pg_temp.h('t2')) is not null as b into temp asked;
select results_eq($$ select public.partner_application_confirm('acmeprog1', pg_temp.h('t1')) is not null, public.partner_application_confirm('acmeprog1', pg_temp.h('t2')) is not null $$,
  $$ values (true, false) $$, 'the second confirm for a waiting email makes no second waiting request');

-- ---------------------------------------------------------------- Important 4: a paused agent gets no file emails, but a commission paid

update partners set status = 'paused' where code = 'P-0001';
insert into partner_notices (client_id, referral_id, kind, detail, key) select client_id, id, 'commission_paid', '{"amount_cents": 100}', 'paid-test' from referrals where id = (select ref from fx);
select results_eq($$ select kind from public.partner_notices_claim(20) $$, $$ values ('commission_paid'::text) $$,
  'a paused agent''s file emails are dropped; their commission paid still goes');

-- ---------------------------------------------------------------- Important 6 and 5

select results_eq($$ select public.partner_can_send('acmeprog1', pg_temp.h('s-P-0002')), public.partner_can_send('acmeprog1', pg_temp.h('s-P-0003')),
                            public.partner_can_send('acmeprog1', pg_temp.h('nobody')) $$,
  $$ values ('ok'::text, 'w9'::text, 'session'::text) $$, 'the Send a file page can ask whether the agent may send, and why not');

select is((select detail ->> 'known' from partner_notices where kind = 'received' and referral_id = (select ref from fx)), 'false',
  'the received notice says whether the business was already known (its email words differ)');

select * from finish();
rollback;
