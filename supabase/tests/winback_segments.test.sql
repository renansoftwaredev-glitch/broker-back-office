begin;
create extension if not exists pgtap with schema extensions;
select plan(25);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R6a-8 (lead engine spec rev 8 "Win-back audiences", Q9; EN426; EN428 C15, C17): the four derived fields in contacts_in_segment
-- (last_visit_at, last_won_at, open_deal_age_days, last_inbound_at) and winback_preview, which splits a filter's contacts into the emailable
-- (an address, the newest email marketing consent granted, no Do not disturb for email, no bounce: winback_start's own test) and the call list.
-- Fixtures (superuser; rolled back): agency 1 with M (owner), S (staff assigned to W), U (staff with no assignment); agency 2 with O (owner).
-- Client W has every module (internal), in a zone whose date differs from UTC's right now (EN70, as segments_client_day.test.sql); client X has
-- none (no campaigns). W's visit contacts (V*) all have a completed visit 19 months ago
-- except V17 (17 months), VRecent (also one 2 months ago), VCancelled (cancelled, not a visit) and VNever (none). Deal and reply contacts:
-- DOld (open deal 40 days, last wrote 35 days ago), DMix (open deals 40 and 5 days, wrote 35 days ago), DReplied (open 40 days, wrote 5 days
-- ago), DYoung (open 20 days, wrote 35 days ago), DWon (won 100 days ago, wrote 35 days ago), WRecent (won 100 and 10 days ago), WLost (lost
-- 100 days ago), RQuiet (wrote 100 days ago), DEdgeBefore and DEdgeAfter (an open deal made one minute before and after the client's midnight 20
-- days back).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, timezone)
  select id, n, case when (now() at time zone 'Pacific/Kiritimati')::date <> (now() at time zone 'UTC')::date then 'Pacific/Kiritimati' else 'Pacific/Pago_Pago' end
  from agencies, unnest(array['W', 'X']) n where name = 'agency-1';
insert into client_plans (client_id, internal) select id, true from clients where name = 'W' on conflict (client_id) do update set internal = true;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'W';

create temp table fx as
select (select id from clients where name = 'W') as w, (select id from clients where name = 'X') as x, c.timezone as zone, (now() at time zone c.timezone)::date as today
from clients c where c.name = 'W';
grant select on fx to authenticated, service_role;

set local engine.bulk = on;
insert into contacts (client_id, first_name, email)
  select (select w from fx), n, case when n = 'VNoEmail' then null else lower(n) || '@example.test' end
  from unnest(array['V19', 'VReGrant', 'VReGrant2', 'VNoConsent', 'VRevoked', 'VNoEmail', 'VDnd', 'VBounce', 'VSms', 'VTrans', 'V17', 'VRecent', 'VCancelled',
                    'VNever', 'DOld', 'DMix', 'DReplied', 'DYoung', 'DWon', 'WRecent', 'WLost', 'RQuiet', 'DEdgeBefore', 'DEdgeAfter']) n;
insert into contacts (client_id, first_name) select x, 'XOne' from fx;

create function pg_temp.k(p_name text) returns bigint language sql as $$ select id from public.contacts where first_name = p_name $$;

-- visits: completed appointments (V17 17 months ago, VRecent also 2 months ago, VCancelled only a cancelled one)
insert into appointments (client_id, contact_id, title, starts_at, ends_at, status)
  select (select w from fx), pg_temp.k(v.n), 'Visit', now() - v.age, now() - v.age + interval '1 hour', v.status
  from (values ('V19', interval '19 months', 'completed'), ('VReGrant', interval '19 months', 'completed'), ('VNoConsent', interval '19 months', 'completed'),
               ('VRevoked', interval '19 months', 'completed'), ('VNoEmail', interval '19 months', 'completed'), ('VDnd', interval '19 months', 'completed'),
               ('VBounce', interval '19 months', 'completed'), ('VSms', interval '19 months', 'completed'), ('VTrans', interval '19 months', 'completed'),
               ('V17', interval '17 months', 'completed'), ('VRecent', interval '19 months', 'completed'), ('VRecent', interval '2 months', 'completed'), ('VReGrant2', interval '19 months', 'completed'),
               ('VCancelled', interval '19 months', 'cancelled')) v (n, age, status);

-- consent: email marketing granted for every V* contact except VNoConsent, VRevoked (granted then revoked), VReGrant and VReGrant2 (revoked
-- then granted),
-- VSms (text marketing only) and VTrans (email, transactional only); VDnd has Do not disturb for email; VBounce's address bounced
insert into consents (client_id, contact_id, channel, purpose, status, source)
  select client_id, id, 'email', 'marketing', 'granted', 'import' from contacts
  where client_id = (select w from fx) and first_name in ('V19', 'VNoEmail', 'VDnd', 'VBounce', 'V17', 'VRecent', 'VCancelled', 'VNever');
insert into consents (client_id, contact_id, channel, purpose, status, source, captured_at)
  select (select w from fx), pg_temp.k(v.n), v.channel, v.purpose, v.status, 'import', now() - v.age
  from (values ('VRevoked', 'email', 'marketing', 'granted', interval '2 days'), ('VRevoked', 'email', 'marketing', 'revoked', interval '1 day'),
               ('VReGrant', 'email', 'marketing', 'revoked', interval '2 days'), ('VReGrant', 'email', 'marketing', 'granted', interval '1 day'),
               ('VReGrant2', 'email', 'marketing', 'revoked', interval '2 days'), ('VReGrant2', 'email', 'marketing', 'granted', interval '1 day'),
               ('VSms', 'sms', 'marketing', 'granted', interval '1 day'), ('VTrans', 'email', 'transactional', 'granted', interval '1 day')) v (n, channel, purpose, status, age);
insert into contact_dnd (client_id, contact_id, channel, source) select (select w from fx), pg_temp.k('VDnd'), 'email', 'manual';
insert into private.email_suppressions (client_id, email_sha256, source) select (select w from fx), private.email_hash('vbounce@example.test'), 'bounce';

-- deals: one pipeline with an open, a won and a lost stage
insert into pipelines (client_id, key, name) select w, 'sales', 'Sales' from fx;
insert into pipeline_stages (client_id, pipeline_id, key, name, kind, position)
  select p.client_id, p.id, v.kind, initcap(v.kind), v.kind, v.pos from pipelines p cross join (values ('open', 0), ('won', 1), ('lost', 2)) v (kind, pos);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, status, created_at, closed_at)
  select s.client_id, s.pipeline_id, s.id, pg_temp.k(v.n), v.n, v.status, now() - v.made, now() - v.closed
  from (values ('DOld', 'open', interval '40 days', null::interval), ('DMix', 'open', interval '40 days', null), ('DMix', 'open', interval '5 days', null),
               ('DReplied', 'open', interval '40 days', null), ('DYoung', 'open', interval '20 days', null), ('DWon', 'won', interval '200 days', interval '100 days'),
               ('WRecent', 'won', interval '200 days', interval '100 days'), ('WRecent', 'won', interval '20 days', interval '10 days'),
               ('WLost', 'lost', interval '200 days', interval '100 days')) v (n, status, made, closed)
  join pipeline_stages s on s.kind = v.status;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, created_at)
  select s.client_id, s.pipeline_id, s.id, pg_temp.k(v.n), v.n, ((fx.today - 20)::timestamp at time zone fx.zone) + v.shift
  from fx, pipeline_stages s, (values ('DEdgeBefore', interval '-1 minute'), ('DEdgeAfter', interval '1 minute')) v (n, shift)
  where s.kind = 'open';

-- replies: each conversation's newest inbound message
insert into conversations (client_id, contact_id, last_at, last_direction, last_channel, last_inbound_at)
  select (select w from fx), pg_temp.k(v.n), now() - v.age, 'in', 'sms', now() - v.age
  from (values ('DOld', interval '35 days'), ('DMix', interval '35 days'), ('DReplied', interval '5 days'), ('DYoung', interval '35 days'),
               ('DWon', interval '35 days'), ('RQuiet', interval '100 days')) v (n, age);
set local engine.bulk = off;

-- the four presets (src/lib/outreach/winback.ts WINBACK_PRESETS)
create function pg_temp.preset(p_key text) returns jsonb language sql as $$
  select case p_key
    when 'no_visit' then '{"all": [{"field": "last_visit_at", "op": "older_than_days", "value": 548}]}'
    when 'open_estimate' then '{"all": [{"field": "open_deal_age_days", "op": "gte", "value": 31}, {"field": "last_inbound_at", "op": "older_than_days", "value": 30}]}'
    when 'lost' then '{"all": [{"field": "last_won_at", "op": "older_than_days", "value": 90}]}'
    when 'no_reply' then '{"all": [{"field": "last_inbound_at", "op": "older_than_days", "value": 90}]}'
  end::jsonb
$$;
create function pg_temp.whole(p_filter jsonb) returns text language sql as $$
  select coalesce(string_agg(first_name, ',' order by first_name), '') from public.contacts_in_segment((select w from fx), p_filter);
$$;
create function pg_temp.each(p_filter jsonb) returns text language sql as $$
  select coalesce(string_agg(k.first_name, ',' order by k.first_name), '')
  from public.contacts k
  where k.client_id = (select w from fx) and exists (select 1 from public.contacts_in_segment((select w from fx), p_filter, k.id));
$$;
create function pg_temp.as_user(p_user text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'aal', p_aal)::text, true);
$$;

select is(
  (select array_agg(has_function_privilege(r, 'public.winback_preview(bigint, jsonb)', 'execute') order by r) from unnest(array['anon', 'authenticated']) r),
  array[false, true], 'winback_preview is the people''s (signed in), never anon''s');
select is(
  (select array_agg(has_function_privilege(r, 'public.contacts_in_segment(bigint, jsonb, bigint)', 'execute') order by r) from unnest(array['anon', 'authenticated']) r),
  array[false, true], 'contacts_in_segment keeps its grants');

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');

-- ---------------------------------------------------------------- the derived fields
select is(pg_temp.whole(pg_temp.preset('no_visit')), 'V19,VBounce,VDnd,VNoConsent,VNoEmail,VReGrant,VReGrant2,VRevoked,VSms,VTrans',
  'No visit in 18 months: a completed visit 19 months ago and none since; 17 months, a newer visit, a cancelled one or none do not match');
select is(pg_temp.each(pg_temp.preset('no_visit')), pg_temp.whole(pg_temp.preset('no_visit')), '... the same one contact at a time (the engine''s check)');
select is(pg_temp.whole(pg_temp.preset('open_estimate')), 'DMix,DOld',
  'Open estimate older than 30 days with no reply: the oldest open deal 31 days or more, the last reply more than 30 days ago');
select is(pg_temp.each(pg_temp.preset('open_estimate')), 'DMix,DOld', '... the same one contact at a time');
select is(pg_temp.whole(pg_temp.preset('lost')), 'DWon', 'Lost more than 90 days ago: the last won deal closed more than 90 days ago; a lost deal is not won');
select is(pg_temp.whole(pg_temp.preset('no_reply')), 'RQuiet', 'No reply in 90 days: the last reply more than 90 days ago');
select is(pg_temp.whole('{"all": [{"field": "last_visit_at", "op": "newer_than_days", "value": 548}]}'), 'V17,VRecent', 'last_visit_at within 548 days');
select is(pg_temp.whole('{"all": [{"field": "open_deal_age_days", "op": "is_empty"}, {"field": "last_won_at", "op": "not_empty"}]}'), 'DWon,WRecent',
  'no open deal (is_empty) and a won deal (not_empty)');
select is(pg_temp.whole('{"all": [{"field": "open_deal_age_days", "op": "eq", "value": 20}]}'), 'DEdgeAfter,DYoung',
  'open_deal_age_days counts the client''s days (EN70): made one minute after its midnight 20 days back is 20 days');
select is(pg_temp.whole('{"all": [{"field": "open_deal_age_days", "op": "gte", "value": 21}, {"field": "open_deal_age_days", "op": "lte", "value": 21}]}'), 'DEdgeBefore',
  '... and one minute before it is 21');
select throws_ok($$ select pg_temp.whole('{"all": [{"field": "open_deal_age_days", "op": "older_than_days", "value": 30}]}') $$, '22023', null,
  'open_deal_age_days is a number: day counts are refused');
select throws_ok($$ select pg_temp.whole('{"all": [{"field": "last_won_at", "op": "contains", "value": "x"}]}') $$, '22023', null,
  'a derived date takes no contains');

-- ---------------------------------------------------------------- the preview's split
select is(public.winback_preview((select w from fx), pg_temp.preset('no_visit')), '{"match": 10, "emailable": 3, "call_list": 7}'::jsonb,
  'the split: 10 match, 3 can be emailed (V19, and VReGrant and VReGrant2 whose newest consent is granted), 7 are the call list');
select is(public.winback_preview((select w from fx), pg_temp.preset('no_reply')), '{"match": 1, "emailable": 0, "call_list": 1}'::jsonb,
  'a contact with no email consent row at all is on the call list');
select throws_ok($$ select public.winback_preview((select w from fx), '{"all": [{"field": "nope", "op": "eq", "value": 1}]}') $$, '22023', null,
  'a filter the grammar refuses is refused');
select throws_ok($$ select public.winback_preview((select x from fx), '{"all": []}') $$, 'PL001', null, 'win-back needs the campaigns module');

-- the staff member assigned to W sees the same split; nobody else reaches W
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((public.winback_preview((select w from fx), pg_temp.preset('no_visit')) ->> 'emailable')::int, 3, 'staff assigned to the client see the split');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$ select public.winback_preview((select w from fx), '{"all": []}') $$, '42501', null, 'staff not assigned to the client are refused');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.winback_preview((select w from fx), '{"all": []}') $$, '42501', null, 'another agency''s owner is refused');
select throws_ok($$ select pg_temp.whole('{"all": [{"field": "last_visit_at", "op": "not_empty"}]}') $$, '42501', null,
  '... and contacts_in_segment shows them no contact of it (row-level security)');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$ select public.winback_preview((select w from fx), '{"all": []}') $$, '42501', null, 'the owner without a second factor is refused');
reset role;

-- ---------------------------------------------------------------- the preview counts what the start enrols
set local role service_role;
select is((public.winback_start((select w from fx), 'winback_2', 'Win-back, 2 emails',
  '{"schema": 1, "triggers": [{"id": "t_manual01", "kind": "manual", "params": {}}], "settings": {"subject": "contact"}, "goals": [], "nodes": []}', array['google'],
  pg_temp.preset('no_visit'), null) ->> 'enrolled')::int, 3, 'winback_start enrols the 3 the preview calls emailable');
reset role;
select is(
  (select array_agg(k.first_name order by k.first_name) from private.automation_events a join contacts k on k.id = a.contact_id
   where a.client_id = (select w from fx) and a.kind = 'manual' and a.source like 'job:%'),
  array['V19', 'VReGrant', 'VReGrant2'], '... the same three contacts');

select * from finish();
rollback;
