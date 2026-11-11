begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
-- pgrowlocks shows which row locks this transaction holds (rolled back with it).
create extension if not exists pgrowlocks with schema extensions;
select plan(28);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration runs, manual use).
-- Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back. The delete sits in a guard
-- block that refuses to run outside this file's transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task AR-4a (ai-readiness-spec.md revision 2.1, §5 items 3 and 5; carry C358, Ruling EN570 M5): an owner interview edit racing the freeze
-- is refused, never lost or half-frozen. The save and the clear lock the audit row FOR SHARE before they read whether it is open, and the
-- freeze (business_audit_review) locks it FOR UPDATE, so one waits for the other; the freeze then checks that the interview is still the
-- one the report was built from (its updated_at as the freeze read it, or none when it read none), else BA013. One transaction cannot race
-- itself, so the test reads the lock mode each writer leaves on the row (pgrowlocks), and an edit after the freeze's read is a real save over
-- an interview stored an hour earlier.
-- Fixtures (superuser; rolled back): a demo agency (BA012 passes) with owner M; its ai-agency account A (an own account, BA001); one full
-- audit in review per case, each of its own company, with no industry and no gaps.
insert into auth.users (id) values ('a4a00000-0000-0000-0000-000000000001');
insert into agencies (name, is_demo) values ('ar4a-demo', true);
insert into agency_members (agency_id, user_id, role) select id, 'a4a00000-0000-0000-0000-000000000001', 'owner' from agencies where name = 'ar4a-demo';
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version, timezone) select id, 'ar4a-A', 'ai-agency', 1, 'America/Chicago' from agencies where name = 'ar4a-demo';
insert into client_plans (client_id, internal) select id, true from clients where name = 'ar4a-A' on conflict (client_id) do update set internal = true;
insert into companies (client_id, name)
  select c.id, v.k from clients c cross join (values ('save'), ('clear'), ('same'), ('edited'), ('cleared'), ('added'), ('none'), ('after')) v (k) where c.name = 'ar4a-A';
insert into business_audits (client_id, company_id, url, mode, status)
  select k.client_id, k.id, 'https://' || k.name || '.example/', 'full', 'review' from companies k join clients c on c.id = k.client_id where c.name = 'ar4a-A';

create temp table fx as
select c.id as a,
       (select b.id from business_audits b join companies k on k.id = b.company_id where k.client_id = c.id and k.name = 'save') as save,
       (select b.id from business_audits b join companies k on k.id = b.company_id where k.client_id = c.id and k.name = 'clear') as clear,
       (select b.id from business_audits b join companies k on k.id = b.company_id where k.client_id = c.id and k.name = 'same') as same,
       (select b.id from business_audits b join companies k on k.id = b.company_id where k.client_id = c.id and k.name = 'edited') as edited,
       (select b.id from business_audits b join companies k on k.id = b.company_id where k.client_id = c.id and k.name = 'cleared') as cleared,
       (select b.id from business_audits b join companies k on k.id = b.company_id where k.client_id = c.id and k.name = 'added') as added,
       (select b.id from business_audits b join companies k on k.id = b.company_id where k.client_id = c.id and k.name = 'none') as none,
       (select b.id from business_audits b join companies k on k.id = b.company_id where k.client_id = c.id and k.name = 'after') as after
from clients c where c.name = 'ar4a-A';
grant select on fx to authenticated, service_role;
-- the interview's updated_at as the freeze read it, per audit
create temp table seen (audit_id bigint primary key, updated_at timestamptz);
grant select on seen to service_role;

-- Interviews stored an hour ago on four audits, written with the triggers off so the insert takes no key-share lock on the audit row through
-- its foreign key (the locks read below are then the save's and the clear's own) and keeps its earlier updated_at.
set local session_replication_role = replica;
insert into business_audit_interviews (client_id, audit_id, answers, created_at, updated_at)
  select fx.a, x.id, '{"office_hours_week": 30}', now() - interval '1 hour', now() - interval '1 hour'
  from fx, unnest(array[fx.save, fx.clear, fx.edited, fx.cleared]) x (id);
set local session_replication_role = origin;

create function pg_temp.as_m() returns void language sql as $$
  select set_config('request.jwt.claims', '{"sub":"a4a00000-0000-0000-0000-000000000001","session_id":"a4a00000-0000-0000-0000-000000000001","aal":"aal2","role":"authenticated"}', true);
  select set_config('role', 'authenticated', true);
$$;
-- a draft save of the same answers, as the AR-2 form sends one
create function pg_temp.save(p_audit bigint) returns bigint language sql as $$
  select business_audit_interview_save((select a from fx), p_audit, 'job_estimate', '{"office_hours_week": 30}'::jsonb, 'phone', false, false, false)
$$;
-- the lock modes this transaction holds on an audit row (null: none)
create function pg_temp.locks(p_audit bigint) returns text[] language sql as $$
  select l.modes from extensions.pgrowlocks('public.business_audits') l join public.business_audits b on b.ctid = l.locked_row where b.id = p_audit
$$;
create function pg_temp.freeze(p_audit bigint) returns void language sql as $$
  select business_audit_review((select a from fx), p_audit, '{"v": 1}', 'a4a00000-0000-0000-0000-000000000001', (select updated_at from seen where audit_id = p_audit))
$$;
create function pg_temp.read(p_audit bigint) returns void language sql as $$
  insert into seen select p_audit, (select i.updated_at from business_audit_interviews i where i.audit_id = p_audit)
$$;

-- ---------------------------------------------------------------- the writers' locks

select is(pg_temp.locks((select save from fx)), null::text[], 'before the save nothing holds a lock on its audit row');
select is(pg_temp.locks((select clear from fx)), null::text[], 'before the clear nothing holds a lock on its audit row');
do $$ begin perform pg_temp.as_m(); end $$;
select lives_ok($$select pg_temp.save((select save from fx))$$, 'M saves a draft over the stored interview');
select lives_ok($$select business_audit_interview_clear((select a from fx), (select clear from fx))$$, 'M clears the stored interview');
reset role;
select is(pg_temp.locks((select save from fx)), array['For Share'],
  'the save locks its audit row FOR SHARE: a freeze (FOR UPDATE) waits for the save to commit, or the save waits for the freeze');
select is(pg_temp.locks((select clear from fx)), array['For Share'], 'the clear locks its audit row FOR SHARE as well');

-- ---------------------------------------------------------------- the freeze's check

-- unchanged since the freeze read it: frozen
do $$ begin perform pg_temp.as_m(); end $$;
select lives_ok($$select pg_temp.save((select same from fx))$$, 'M saves an interview on "same"');
reset role;
select pg_temp.read((select same from fx));
set local role service_role;
select lives_ok($$select pg_temp.freeze((select same from fx))$$, 'an interview unchanged since the freeze read it is frozen with the report');
reset role;
select is((select status from business_audits where id = (select same from fx)), 'done', '... and the audit is reviewed');

-- an edit after the freeze read it: refused, the audit still in review with no report
select pg_temp.read((select edited from fx));
do $$ begin perform pg_temp.as_m(); end $$;
select lives_ok($$select pg_temp.save((select edited from fx))$$, 'M saves the interview again after the freeze read it');
reset role;
select isnt((select updated_at from business_audit_interviews where audit_id = (select edited from fx)), (select updated_at from seen where audit_id = (select edited from fx)),
  '... which moves its updated_at');
set local role service_role;
select throws_ok($$select pg_temp.freeze((select edited from fx))$$, 'BA013', null, 'an interview edited after the freeze read it is refused (BA013)');
reset role;
select is((select array[status, coalesce(report::text, 'none')] from business_audits where id = (select edited from fx)), array['review', 'none'],
  '... nothing is frozen: the audit stays in review with no report');

-- cleared after the freeze read it: refused
select pg_temp.read((select cleared from fx));
do $$ begin perform pg_temp.as_m(); end $$;
select lives_ok($$select business_audit_interview_clear((select a from fx), (select cleared from fx))$$, 'M clears the interview after the freeze read it');
reset role;
set local role service_role;
select throws_ok($$select pg_temp.freeze((select cleared from fx))$$, 'BA013', null, 'an interview cleared after the freeze read it is refused');
reset role;

-- none read, one saved since: refused
select pg_temp.read((select added from fx));
select is((select updated_at from seen where audit_id = (select added from fx)), null::timestamptz, 'the freeze read no interview on "added"');
do $$ begin perform pg_temp.as_m(); end $$;
select lives_ok($$select pg_temp.save((select added from fx))$$, 'M saves an interview after the freeze read none');
reset role;
set local role service_role;
select throws_ok($$select pg_temp.freeze((select added from fx))$$, 'BA013', null, 'an interview saved after the freeze read none is refused');

-- none read and none since: frozen
reset role;
select pg_temp.read((select none from fx));
set local role service_role;
select lives_ok($$select pg_temp.freeze((select none from fx))$$, 'no interview read and none since: frozen');
reset role;

-- the other order: the freeze commits first, then the save and the clear find the audit reviewed
select pg_temp.read((select after from fx));
set local role service_role;
select lives_ok($$select pg_temp.freeze((select after from fx))$$, 'the freeze of "after" comes first');
reset role;
do $$ begin perform pg_temp.as_m(); end $$;
select throws_ok($$select pg_temp.save((select after from fx))$$, '22023', 'This audit is reviewed; start a new one.', 'a save after the freeze is refused');
select throws_ok($$select business_audit_interview_clear((select a from fx), (select after from fx))$$, '22023', 'This audit is reviewed; start a new one.',
  'a clear after the freeze is refused');
reset role;

-- ---------------------------------------------------------------- signatures and grants (no overloads; restated)

select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'business_audit_review'), 1,
  'one business_audit_review (the old signature is dropped)');
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'public.business_audit_review(bigint, bigint, jsonb, uuid, timestamptz)', 'execute')),
  array['service_role'], 'only the service role freezes (the action, after the member''s own read)');
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'public.business_audit_interview_save(bigint, bigint, text, jsonb, text, boolean, boolean, boolean)', 'execute')),
  array['authenticated'], 'members save the interview; nobody else');
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'public.business_audit_interview_clear(bigint, bigint)', 'execute')),
  array['authenticated'], 'members clear the interview; nobody else');

-- Fix round 1 (Ruling EN590, review M2): the lock comes before the open check in each body. One session cannot race itself, so the order is
-- read from the function source: with the lock after business_audit_open, a save could pass the check while the audit is in review, wait
-- for the freeze, then write to a frozen audit (the lost edit C358 closes). Task AR-4b (C376, fix round 1 N1): the statement's own tail,
-- "p_client_id for share;", so a comment holding "for share;" above the open check cannot pass it.
select ok((select position('p_client_id for share;' in p.prosrc) between 1 and position('private.business_audit_open' in p.prosrc)
           from pg_proc p where p.oid = 'public.business_audit_interview_save(bigint, bigint, text, jsonb, text, boolean, boolean, boolean)'::regprocedure),
  'the save takes its FOR SHARE lock before it reads whether the audit is open');
select ok((select position('p_client_id for share;' in p.prosrc) between 1 and position('private.business_audit_open' in p.prosrc)
           from pg_proc p where p.oid = 'public.business_audit_interview_clear(bigint, bigint)'::regprocedure),
  'the clear takes its FOR SHARE lock before it reads whether the audit is open');

select * from finish();
rollback;
