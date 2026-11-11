begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(22);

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

-- Query speed (refactor & optimize B1; audit-db.md F1-F4): the faster forms answer as the old ones did and stay fast at scale. The
-- funding files and lender figures are checked row for row against their previous bodies in funding_hq.test.sql.
-- Fixtures (superuser; rolled back at the end; clients back-dated so the settings audit sees them as existing).
-- U = owner of agencies X and Y   D = admin of X   S = staff of X (assigned to xn, xh and fb)   O = owner of agency Z
-- X's saved offer gives Complete the calendar and courses (AI Pro); Y's gives Complete billing only with AI Plus, and Y's AI Plus adds
-- white_label. Named clients, one per plan combination:
--   X: xn and xn2 (no plan row), xi (own account), xs (Starter), xg (Growth), xc and xc2 (Complete), xh (Complete + lender hub), xhw and
--      xwh (Complete + lender hub and white label, in both orders), xtg and xtu (Starter with AI Plus, with AI Pro);
--   Y: yc (Complete: same plan key, other includes), yh (Complete + lender hub), yn (no plan row);   Z: zh (Complete + lender hub).
-- Bulk: 180 more X clients cycling through four combinations, so U reaches 200 clients. Funding (pack funding, business funding
-- pipeline): fb (own account, 6,000 deals) and f1-f4 (Complete + lender hub, 250 deals each), each deal with one submission, two stage
-- changes and, every tenth, a link asking for two documents; ten lenders per client. xc holds 30,000 contacts.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('55555555-5555-5555-5555-555555555555'),
  ('44444444-4444-4444-4444-444444444444'), ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-x'), ('agency-y'), ('agency-z');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values ('agency-x', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-y', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-x', '55555555-5555-5555-5555-555555555555', 'admin'), ('agency-x', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-z', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into agency_offer (agency_id, plans, addons)
  select a.id, v.plans::jsonb, v.addons::jsonb
  from agencies a
  join (values ('agency-x', '{"complete": {"monthly_cents": 100000, "includes": ["calendar", "courses"], "ai_tier": "unlimited"}}', '{}'),
               ('agency-y', '{"complete": {"monthly_cents": 100000, "includes": ["billing"], "ai_tier": "growth"}}',
                '{"ai": {"growth": {"includes": ["ai_agents", "white_label"]}}}')) v (n, plans, addons) on v.n = a.name;
insert into clients (agency_id, name, pack_key, created_at)
  select a.id, v.n, v.pack, now() - interval '1 day'
  from agencies a
  join (values ('agency-x', 'xn', null), ('agency-x', 'xn2', null), ('agency-x', 'xi', null), ('agency-x', 'xs', null), ('agency-x', 'xg', null),
               ('agency-x', 'xc', null), ('agency-x', 'xc2', null), ('agency-x', 'xh', null), ('agency-x', 'xhw', null), ('agency-x', 'xwh', null),
               ('agency-x', 'xtg', null), ('agency-x', 'xtu', null), ('agency-y', 'yc', null), ('agency-y', 'yh', null), ('agency-y', 'yn', null),
               ('agency-z', 'zh', null), ('agency-x', 'fb', 'funding'), ('agency-x', 'f1', 'funding'), ('agency-x', 'f2', 'funding'),
               ('agency-x', 'f3', 'funding'), ('agency-x', 'f4', 'funding')) v (an, n, pack) on v.an = a.name;
insert into clients (agency_id, name, created_at) select a.id, 'bulk-' || g, now() - interval '1 day' from agencies a, generate_series(1, 180) g where a.name = 'agency-x';
insert into client_plans (client_id, plan_key, addons, ai_tier, internal)
  select c.id, v.plan, v.addons::text[], v.tier, v.internal
  from clients c
  join (values ('xi', null, '{}', null, true), ('xs', 'starter', '{}', null, false), ('xg', 'growth', '{}', null, false),
               ('xc', 'complete', '{}', null, false), ('xc2', 'complete', '{}', null, false), ('xh', 'complete', '{lender_hub}', null, false),
               ('xhw', 'complete', '{lender_hub,white_label}', null, false), ('xwh', 'complete', '{white_label,lender_hub}', null, false),
               ('xtg', 'starter', '{}', 'growth', false), ('xtu', 'starter', '{}', 'unlimited', false), ('yc', 'complete', '{}', null, false),
               ('yh', 'complete', '{lender_hub}', null, false), ('zh', 'complete', '{lender_hub}', null, false), ('fb', null, '{}', null, true),
               ('f1', 'complete', '{lender_hub}', null, false), ('f2', 'complete', '{lender_hub}', null, false),
               ('f3', 'complete', '{lender_hub}', null, false), ('f4', 'complete', '{lender_hub}', null, false)) v (n, plan, addons, tier, internal)
    on v.n = c.name;
insert into client_plans (client_id, plan_key, addons)
  select c.id, (array['complete', 'starter', 'growth'])[g % 4 + 1], case when g % 4 = 0 then '{lender_hub}'::text[] else '{}' end
  from clients c cross join lateral (select substr(c.name, 6)::int as g) n
  where c.name like 'bulk-%' and g % 4 <> 3;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name in ('xn', 'xh', 'fb');

-- 30,000 contacts on xc (a third without an email), and one with a mixed-case address
insert into contacts (client_id, first_name, email)
  select c.id, 'p' || g, case when g % 3 <> 0 then 'Person' || g || '@Example.com' end from clients c, generate_series(1, 30000) g where c.name = 'xc';
insert into contacts (client_id, first_name, email) select id, 'Mixed', 'Mixed.Case@Example.COM' from clients where name = 'xc';

-- the funding clients' files
insert into contacts (client_id, first_name) select id, 'borrower' from clients where pack_key = 'funding';
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients where pack_key = 'funding';
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.n, v.pos, v.kind
  from pipelines p, (values ('docs_needed', 'Docs Needed', 1, 'open'), ('declined', 'Declined', 2, 'lost')) v (k, n, pos, kind);
insert into lenders (client_id, name, class, status)
  select c.id, 'Lender ' || k, 'term', 'active' from clients c, generate_series(1, 10) k where c.pack_key = 'funding';
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, status, created_at)
  select c.id, p.id, s.id, ct.id, 'deal ' || g, case when s.kind = 'lost' then 'lost' else 'open' end, now() - (g % 200) * interval '1 day'
  from clients c
  join pipelines p on p.client_id = c.id
  join contacts ct on ct.client_id = c.id
  cross join generate_series(1, case when c.name = 'fb' then 6000 else 250 end) g
  join pipeline_stages s on s.pipeline_id = p.id and s.key = case when g % 9 = 0 then 'declined' else 'docs_needed' end
  where c.pack_key = 'funding';
insert into activities (client_id, opportunity_id, type, created_at)
  select o.client_id, o.id, 'stage_change', now() - k * interval '1 day' from opportunities o, generate_series(1, 2) k;
insert into submissions (client_id, opportunity_id, lender_id, product, status, decline_code, submitted_at, decided_at, follow_up_due_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', v.status, case when v.status = 'declined' then 'credit' end,
         case when v.status <> 'packaged' then now() - (o.id % 60) * interval '1 day' end,
         case when v.status in ('offer', 'declined', 'accepted', 'funded') then now() - (o.id % 60 - 3) * interval '1 day' end,
         case when v.status in ('submitted', 'acknowledged', 'in_underwriting', 'stips_requested') then now() + (o.id % 5 - 2) * interval '1 day' end,
         '{}'
  from opportunities o
  cross join lateral (select (array['packaged', 'submitted', 'acknowledged', 'in_underwriting', 'stips_requested', 'offer', 'declined',
                                    'accepted', 'funded', 'withdrawn'])[o.id % 10 + 1] as status) v
  join lenders l on l.client_id = o.client_id and l.name = 'Lender ' || (o.id % 10 + 1);
insert into submission_stips (client_id, submission_id, title, due_on, status)
  select x.client_id, x.id, 'Bank statement', current_date + k, 'requested' from submissions x, (values (-1), (1)) v (k) where x.status = 'stips_requested';
insert into offers (client_id, submission_id, opportunity_id, expires_on, published_at, no_disclosure_reason, client_choice, chosen_at)
  select x.client_id, x.id, x.opportunity_id, current_date + (x.id % 9)::int - 2, now(), 'bank_financer',
         case when x.status = 'accepted' then 'accepted' end, case when x.status = 'accepted' then now() end
  from submissions x where x.status in ('offer', 'accepted', 'funded');
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_at)
  select o.client_id, o.contact_id, o.id, sha256(('qs' || o.id)::bytea), now() + interval '5 days', now() - (o.id % 20) * interval '1 day'
  from opportunities o where o.id % 10 = 0;
insert into document_requests (client_id, link_id, kind, position, title, class, status, received_at)
  select l.client_id, l.id, 'document', k, 'Bank statements', 'bank_statement', case when k = 1 then 'received' else 'needed' end,
         case when k = 1 then now() - interval '1 day' end
  from document_links l, generate_series(1, 2) k;
analyze public.clients, public.client_plans, public.contacts, public.opportunities, public.activities, public.submissions,
  public.submission_stips, public.offers, public.document_links, public.document_requests, public.lenders;

create temp table fx as
select
  (select id from clients where name = 'xc') as xc,
  (select id from clients where name = 'fb') as fb,
  (select id from contacts where email = 'Mixed.Case@Example.COM') as mixed,
  (select (now() at time zone timezone)::date from clients where name = 'fb') as today_fb;
grant select on fx to authenticated;

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls: the private
-- schema is closed to API roles).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- Every module key, the clients module_client_ids lists equal the reachable clients the module rule turns it on for (the old definition).
create function pg_temp.modules_match() returns boolean language sql as $$
  select bool_and(array(select private.module_client_ids(m) order by 1)
                  = array(select x from private.accessible_client_ids() x where private.client_has_module(x, m) order by 1))
  from unnest(array['lender_hub', 'crm', 'automations', 'ai_agents', 'white_label', 'billing', 'calendar', 'courses', 'nope', null]) m;
$$;

-- The shared buffers a statement touches (hit plus read), run as the current role (ruling RO9). EXPLAIN ANALYZE's totals include the
-- statements run inside the functions it calls, and unlike wall time they do not move with the machine's load: a per-deal lookup that
-- filters the client's rows, or the module rule run once per client, multiplies them.
create function pg_temp.bufs(p_sql text) returns bigint language plpgsql as $$
declare
  j json;
begin
  execute 'explain (analyze, buffers, format json) ' || p_sql into j;
  return (j -> 0 -> 'Plan' ->> 'Shared Hit Blocks')::bigint + (j -> 0 -> 'Plan' ->> 'Shared Read Blocks')::bigint;
end $$;

-- the plan of import_contacts' email lookup, run as the current role (so under row-level security)
create function pg_temp.explain_lookup(p_client_id bigint, p_email text) returns setof text language plpgsql as $$
begin
  return query execute format('explain (costs off) select c.id from public.contacts c where c.client_id = %s and c.email_key = lower(%L) order by c.id limit 1',
                              p_client_id, p_email);
end $$;

-- ---------------------------------------------------------------- F3: module_client_ids, once per plan combination

select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
reset role;
select is((select count(*) from private.accessible_client_ids()), 200::bigint, 'U reaches 200 clients over two agencies');
select ok(pg_temp.modules_match(), 'owner of two agencies: every module lists the clients the module rule turns it on for');
select is(
  array(select c.name from clients c where c.id in (select private.module_client_ids('lender_hub')) and c.name not like 'bulk-%' order by c.name),
  array['f1', 'f2', 'f3', 'f4', 'fb', 'xh', 'xhw', 'xi', 'xwh', 'yh'],
  'the lender hub: own accounts and the add-on, in either order, in both agencies; never a client out of reach');
select is(
  array(select c.name from clients c where c.id in (select private.module_client_ids('billing')) and c.name not like 'bulk-%' and c.pack_key is null order by c.name),
  array['xg', 'xi', 'xs', 'xtg', 'xtu', 'yc', 'yh'],
  'the same plan key follows each agency''s own offer');
select cmp_ok(pg_temp.bufs($$select count(*) from private.module_client_ids('lender_hub')$$), '<', 600::bigint,
  'one call for 200 reachable clients touches under 600 buffers (the module rule once per plan combination, not once per client)');

select pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2');
reset role;
select ok(pg_temp.modules_match(), 'admin of one agency: every module matches the module rule');
select pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2');
reset role;
select ok(pg_temp.modules_match(), 'staff: every module matches the module rule');
select is(array(select c.name from clients c where c.id in (select private.module_client_ids('lender_hub')) order by c.name), array['fb', 'xh'],
  'staff: only the assigned clients with the hub');
select pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2');
reset role;
select ok(pg_temp.modules_match(), 'owner of another agency: every module matches the module rule');
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal1');
reset role;
select is(array(select private.module_client_ids('crm')), '{}'::bigint[], 'no client without MFA');

-- ---------------------------------------------------------------- F4: import_contacts matches email through contacts.email_key

select is((select email_key from contacts where id = (select mixed from fx)), 'mixed.case@example.com', 'email_key is the email in lower case');
select is((select count(*) from contacts where email is null and email_key is not null), 0::bigint, 'no email, no key');

select ok(
  pg_get_functiondef('public.import_contacts(bigint, jsonb, boolean)'::regprocedure) ~ 'c\.email_key = lower\(v_email\)'
    and pg_get_functiondef('public.find_shared_contact(bigint, bigint, text, text)'::regprocedure) ~ 'c\.email_key = v_email'
    and pg_get_functiondef('public.import_contacts(bigint, jsonb, boolean)'::regprocedure) || pg_get_functiondef('public.find_shared_contact(bigint, bigint, text, text)'::regprocedure)
        !~ 'lower\(c\.email\)'
    and not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'contacts_email_idx'),
  'import_contacts and find_shared_contact match on email_key, and the lower(email) index is gone');
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select is(
  (select row(r.contact_id, r.created)::text from import_contacts((select xc from fx), '[{"first_name": "Again", "email": "  mixed.case@EXAMPLE.com "}]') r),
  row((select mixed from fx), false)::text,
  'a row matches a stored email whatever its case and spacing');
select matches(
  (select string_agg(p, E'\n') from pg_temp.explain_lookup((select xc from fx), 'Person7@example.COM') p),
  'contacts_email_key_idx',
  'under row-level security the email lookup reads the email_key index');
reset role;

-- ---------------------------------------------------------------- F1, F2: funding files and lender figures at scale

select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select is((select count(*) from funding_files((select fb from fx))), 6000::bigint, 'one row per deal of the big funding client');
select is((select count(*) from funding_files()), 7000::bigint, 'one row per funding deal of every reachable funding client');
select cmp_ok(pg_temp.bufs(format('select count(*) from funding_files(%s)', (select fb from fx))), '<', 10000::bigint,
  'the funding page''s files for 6,000 deals touch under 10,000 buffers (no lookup per deal)');
select cmp_ok(pg_temp.bufs('select count(*) from funding_files()'), '<', 12000::bigint,
  'Agency HQ''s files for 7,000 deals touch under 12,000 buffers');
select cmp_ok(
  pg_temp.bufs(format('select count(*) from funding_lender_stats(%s, %L, %L)', (select fb from fx), (select today_fb - 365 from fx), (select today_fb from fx))),
  '<', 7500::bigint, 'the lender figures over 6,000 submissions touch under 7,500 buffers (no lookup per submission)');
select is((select sum(submitted) from funding_lender_stats((select fb from fx), (select today_fb - 365 from fx), (select today_fb from fx))), 4800::bigint,
  'the lender figures count every submission sent and not withdrawn');
reset role;

select pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2');
select is((select count(*) from funding_files()), 6000::bigint, 'staff read only the funding client assigned to them');
reset role;

select * from finish();
rollback;
