begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(17);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant intelligence Task 12 (spec §4.3.2, §10; rulings T12-b, T12-c, T12-d): grant_retention_documents, what the Retention page and the
-- Review page's "Due for disposal" read, says `due` exactly when grant_dispose_confirm would dispose of the document; the event date is
-- entered through grant_retention_assign (no new write path). Fixtures (superuser; rolled back): agency 1 with O owner and S staff
-- assigned to client F, agency 2 with O2 owner of client G. Company X of F, its contact cX and cX's deal, lost on 2020-01-01. Policies of
-- agency 1: P1 (1 month from contract_end), P2 (1200 months from final_financial_report), P3 (1 month, off). Grant evidence of X, each
-- linked to X's workspace Wx with its own rule: past (P1 on 2020-01-01), future (P2 on 2020-01-01), unknown (P1, no date), hold (P1 on
-- 2020-01-01, under a legal hold), none (P3, off: no rule applies); and loan, cX's business document received on 2020-01-01 (the vault keeps
-- it to 2022-01-01), linked with P1 on 2020-01-01; and pending, a grant upload begun 3 hours ago whose file never arrived (still protected
-- for a day, 20261124100009), with P1 on 2020-01-01 (fix round 1, ruling T12-k).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'F';
insert into companies (client_id, name) select id, 'X' from clients where name = 'F';
insert into contacts (client_id, company_id, first_name) select client_id, id, 'cX' from companies;
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'F';
insert into pipeline_stages (client_id, pipeline_id, key, name, kind) select p.client_id, p.id, v.k, v.k, v.k from pipelines p, (values ('open'), ('lost')) v (k);
insert into opportunities (client_id, pipeline_id, stage_id, company_id, contact_id, name, status, closed_at)
  select s.client_id, s.pipeline_id, s.id, k.company_id, k.id, 'deal X', 'lost', '2020-01-01 12:00+00'
  from pipeline_stages s join contacts k on k.client_id = s.client_id where s.kind = 'lost';
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path, legal_hold)
  select c.client_id, c.id, 'grant_evidence', v.n || '-1.pdf', 'application/pdf', 10, 'stored', 'staff', c.client_id || '/' || gen_random_uuid(), v.n = 'hold'
  from companies c, (values ('past'), ('future'), ('unknown'), ('hold'), ('none')) v (n);
insert into vault_documents (client_id, contact_id, class, file_name, mime, size_bytes, status, source, storage_path, received_on)
  select client_id, id, 'business_document', 'loan-1.pdf', 'application/pdf', 10, 'stored', 'staff', client_id || '/' || gen_random_uuid(), '2020-01-01'
  from contacts;
update vault_documents d set company_id = k.company_id from contacts k where k.id = d.contact_id; -- the loan document is X's (as the link sets it)
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path, created_at)
  select client_id, id, 'grant_evidence', 'pending-1.pdf', 'application/pdf', 10, 'pending', 'staff', client_id || '/' || gen_random_uuid(), now() - interval '3 hours'
  from companies;
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01aa', 'v1' from vault_documents;
insert into grant_retention_policies (owner_agency_id, name, basis, period_months, starts_on_event, active, approved_by, approved_at)
  select a.id, v.n, v.b, v.m, v.e, v.act, case when v.act then '11111111-1111-1111-1111-111111111111'::uuid end, case when v.act then now() end
  from agencies a, (values ('P1', 'contract', 1, 'contract_end', true), ('P2', 'federal', 1200, 'final_financial_report', true),
                           ('P3', 'agency', 1, 'contract_end', false)) v (n, b, m, e, act)
  where a.name = 'agency-1';

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from clients where name = 'G') as g,
       (select id from companies where name = 'X') as x, (select id from contacts where first_name = 'cX') as cx,
       (select id from opportunities where name = 'deal X') as deal,
       (select id from pipeline_stages where kind = 'open') as open_stage, (select id from pipeline_stages where kind = 'lost') as lost_stage,
       (select id from grant_retention_policies where name = 'P1') as p1, (select id from grant_retention_policies where name = 'P2') as p2,
       (select id from grant_retention_policies where name = 'P3') as p3;
grant select on fx to authenticated;
create function pg_temp.doc(p_name text) returns bigint language sql stable as $$ select id from public.vault_documents where file_name = p_name || '-1.pdf' $$;
grant execute on function pg_temp.doc(text) to authenticated;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;
-- the page's rows, as one text per document: file, keep-until, unknown, deciding policies, applicable policies, hold, in use, due
create function pg_temp.page() returns setof text language sql as $$
  select concat_ws(' ', r.file_name, coalesce(r.keep_until::text, '-'), r.unknown::text, r.deciding_policy_ids::text, r.policy_ids::text,
                   r.legal_hold::text, r.in_use::text, r.due::text)
  from public.grant_retention_documents((select f from fx)) r order by r.file_name;
$$;
grant execute on function pg_temp.page() to authenticated;

-- the workspace (as the owner), the links (as the link does: the document's company is the workspace's) and each document's rule
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
create temp table ws as select grant_workspace_create(f, x, cx, array['44444444-4444-4444-4444-444444444444']::uuid[]) as id from fx;
reset role;
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select d.client_id, d.company_id, (select id from ws), d.id, 'other' from vault_documents d;
set local role authenticated;
select grant_retention_assign((select id from ws), v.p, pg_temp.doc(v.n), v.dt, true)
from (values ('past', (select p1 from fx), '2020-01-01'::date), ('future', (select p2 from fx), '2020-01-01'), ('unknown', (select p1 from fx), null),
             ('hold', (select p1 from fx), '2020-01-01'), ('none', (select p3 from fx), '2020-01-01'), ('loan', (select p1 from fx), '2020-01-01'),
             ('pending', (select p1 from fx), '2020-01-01')) v (n, p, dt);

-- ---------------------------------------------------------------- what the page reads

select results_eq($$select * from pg_temp.page()$$,
  $$values ('future-1.pdf 2120-01-01 false {' || (select p2 from fx) || '} {' || (select p2 from fx) || '} false false false'),
           ('hold-1.pdf 2020-02-01 false {' || (select p1 from fx) || '} {' || (select p1 from fx) || '} true false false'),
           ('loan-1.pdf 2022-01-01 false {} {' || (select p1 from fx) || '} false false true'),
           ('none-1.pdf - false {} {} false false false'),
           ('past-1.pdf 2020-02-01 false {' || (select p1 from fx) || '} {' || (select p1 from fx) || '} false false true'),
           ('pending-1.pdf 2020-02-01 false {' || (select p1 from fx) || '} {' || (select p1 from fx) || '} false false false'),
           ('unknown-1.pdf - true {' || (select p1 from fx) || '} {' || (select p1 from fx) || '} false false false')$$,
  'each document''s keep-until, the policies that gave it and every one that applies, its hold, in use and due (the off P3 applies to none; the vault''s own date wins for the loan document; a pending upload is never due)');
select is((select array_agg(company || ':' || kind || ':' || workspace_id order by vault_document_id) = array_fill('X:other:' || (select id from ws), array[7])
           from grant_retention_documents((select f from fx))), true, '... each with its company, kind and workspace');

-- ---------------------------------------------------------------- not due: grant_dispose_confirm refuses each (ruling T12-d)

select throws_ok($$select grant_dispose_confirm(pg_temp.doc('future'), 'Retention ended')$$, 'GR003', null, 'a later keep-until: refused, and not due');
select throws_ok($$select grant_dispose_confirm(pg_temp.doc('unknown'), 'Retention ended')$$, 'GR003', null, 'an unknown keep-until: refused, and not due');
select throws_ok($$select grant_dispose_confirm(pg_temp.doc('hold'), 'Retention ended')$$, 'GR003', null, 'a legal hold: refused, and not due');
select throws_ok($$select grant_dispose_confirm(pg_temp.doc('none'), 'Retention ended')$$, 'GR003', null,
  'no rule assigned (only an off one): refused, and not due (no default period, ruling T12-e)');
select throws_ok($$select grant_dispose_confirm(pg_temp.doc('pending'), 'Retention ended')$$, 'GR003', null,
  'a pending upload past its keep-until: refused, and not due (fix round 1, ruling T12-k)');
-- a loan document in use again: cX's deal reopened
reset role;
update opportunities set stage_id = (select open_stage from fx), status = 'open', closed_at = null where id = (select deal from fx);
set local role authenticated;
select is((select array[in_use, due] from grant_retention_documents((select f from fx)) where file_name = 'loan-1.pdf'), array[true, false],
  'the loan document whose deal is open again is in use, and not due');
select throws_ok($$select grant_dispose_confirm(pg_temp.doc('loan'), 'Retention ended')$$, 'GR003', null, '... and refused');
reset role;
update opportunities set stage_id = (select lost_stage from fx), status = 'lost', closed_at = '2020-01-01 12:00+00' where id = (select deal from fx);
set local role authenticated;

-- ---------------------------------------------------------------- the event date is entered through grant_retention_assign (ruling T12-b)

select lives_ok($$select grant_retention_assign((select id from ws), (select p1 from fx), pg_temp.doc('unknown'), '2020-03-01', true)$$,
  'the owner enters the unknown document''s contract end date');
select is((select concat_ws(' ', keep_until::text, unknown::text, due::text) from grant_retention_documents((select f from fx)) where file_name = 'unknown-1.pdf'),
  '2020-04-01 false true', '... and its keep-until is that date plus the policy''s month, now due');
reset role;
select is((select concat_ws(' ', a.after ->> 'event_date', coalesce(a.before ->> 'event_date', 'none'), (a.actor_user_id = '11111111-1111-1111-1111-111111111111')::text)
           from audit_log a where a.action = 'grant_retention.assign' and a.after ->> 'vault_document_id' = pg_temp.doc('unknown')::text
           order by a.id desc limit 1),
  '2020-03-01 none true', '... audited with the date entered (none before) and who entered it');
set local role authenticated;

-- ---------------------------------------------------------------- due: grant_dispose_confirm disposes of each

select lives_ok($$select grant_dispose_confirm(r.vault_document_id, 'Retention ended')
                  from grant_retention_documents((select f from fx)) r where r.due$$,
  'every document the page says is due (past, loan, unknown) is disposed of by the owner');
select is((select array_agg(r.file_name order by r.file_name) from grant_retention_documents((select f from fx)) r),
  array['future-1.pdf', 'hold-1.pdf', 'none-1.pdf', 'pending-1.pdf'], '... and is no longer listed (no longer protected)');

-- ---------------------------------------------------------------- only owners and admins of the client's own agency

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select * from grant_retention_documents((select f from fx))$$, 'GR004', 'Only owners and admins can do this for grants.',
  'assigned staff are refused');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select * from grant_retention_documents((select f from fx))$$, '42501', null, 'another agency''s owner is refused');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select * from grant_retention_documents((select g from fx))$$, '42501', null, '... and so is this owner for that agency''s client');
reset role;

select * from finish();
rollback;
