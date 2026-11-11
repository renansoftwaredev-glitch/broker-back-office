begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(35);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R6a-8 (lead engine spec rev 8 "Win-back audiences", Q9; EN426; EN428 C15, C17; fix round 1 EN455): the derived fields in
-- contacts_in_segment (last_visit_at, last_won_at, last_lost_at, last_inbound_at, next_visit_at, last_open_deal_at, open_deal_age_days,
-- days_since_heard), the four presets with their guards (no visit booked, no open deal made inside the window), and winback_preview, which
-- splits a filter's contacts into the emailable (private.winback_emailable, which winback_start also reads), the call list (a phone, no Do not
-- disturb for calls) and those it can't reach.
-- Fixtures (superuser; rolled back): agency 1 with M (owner), S (staff assigned to W), U (staff with no assignment); agency 2 with O (owner).
-- Client W has every module (internal), in a zone whose date differs from UTC's right now (EN70, as segments_client_day.test.sql); client X
-- has none (no campaigns).
--  * Visits: every V* contact has a completed visit 19 months ago, except V17 (17 months), VCancelled (cancelled), VNoShow (no-show), VNever,
--    VCancelFuture (a cancelled one next week) and VPastBooked (one still "booked" 3 months ago); VRecent also had one 2 months ago; VBooked
--    has one booked next week; VOpenNew an open deal made 100 days ago, VOpenOld one made 600 days ago.
--  * Email: consent granted unless noted. VReGrant, VReGrant2: revoked, then granted; VRevoked: granted, then revoked; VBackdated: granted 1
--    day ago, then a revoked row captured 5 days ago added later; VNoConsent none; VSms text consent only; VTrans transactional only.
--    VNoEmail and VOpenOld have no address, VBlankEmail an empty one. Do not disturb: VSmsDnd texts, VVoiceDnd and VRevoked calls, VDnd
--    email, VAllDnd all three. Bounced: VBounce's address in W, VOtherBounce's only in X.
--  * Phones: V19, VVoiceDnd, VNoConsent, VRevoked, VNoEmail, VDnd, VBounce, VAllDnd, VBlankEmail, RQuiet.
--  * Deals: DOld, DNever, DReplied, DBooked open 40 days; DMix open 40 and 5 days; DYoung open 20 days; DEdgeBefore and DEdgeAfter open one
--    minute before and after the client's midnight 20 days back; DWon won (made 200 days ago, closed 100); WRecent won (closed 100 and 10);
--    WLate won (made 200, closed 10); LOld lost (closed 100); LLate lost (made 200, closed 10); LNewOpen lost (closed 100) and open 20 days.
--  * Heard from: DOld, DMix, DYoung, DBooked wrote 35 days ago, DReplied 5; RQuiet wrote 100 days ago and was written to 2 days ago; DNever
--    (made 60 days ago), RNever (200), RNew (10) never wrote; RBefore and RAfter were made one minute before and after the client's midnight
--    91 days back and never wrote. DBooked has a visit booked next week.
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
insert into contacts (client_id, first_name, email, phone, created_at)
  select fx.w, v.n, case when v.n in ('VNoEmail', 'VOpenOld') then null when v.n = 'VBlankEmail' then '' else lower(v.n) || '@example.test' end, v.phone, v.made
  from fx cross join lateral (values
    ('V19', '+15555550110', now()), ('VReGrant', null, now()), ('VReGrant2', null, now()), ('VBackdated', null, now()), ('VSmsDnd', null, now()),
    ('VVoiceDnd', '+15555550102', now()), ('VOtherBounce', null, now()), ('VNoConsent', '+15555550103', now()), ('VRevoked', '+15555550104', now()),
    ('VNoEmail', '+15555550105', now()), ('VDnd', '+15555550106', now()), ('VBounce', '+15555550107', now()), ('VSms', null, now()),
    ('VTrans', null, now()), ('VAllDnd', '+15555550108', now()), ('VBlankEmail', '+15555550109', now()), ('VOpenOld', null, now()), ('V17', null, now()), ('VRecent', null, now()),
    ('VCancelled', null, now()), ('VNoShow', null, now()), ('VNever', null, now()), ('VBooked', null, now()), ('VOpenNew', null, now()),
    ('VCancelFuture', null, now()), ('VPastBooked', null, now()),
    ('DOld', null, now()), ('DNever', null, now() - interval '60 days'), ('DMix', null, now()), ('DReplied', null, now()), ('DYoung', null, now()),
    ('DBooked', null, now()), ('DEdgeBefore', null, now()), ('DEdgeAfter', null, now()), ('DWon', null, now()), ('WRecent', null, now()),
    ('WLate', null, now()), ('LOld', null, now()), ('LLate', null, now()), ('LNewOpen', null, now()), ('RQuiet', '+15555550111', now()),
    ('RNever', null, now() - interval '200 days'), ('RNew', null, now() - interval '10 days'),
    ('RBefore', null, ((fx.today - 91)::timestamp at time zone fx.zone) - interval '1 minute'),
    ('RAfter', null, ((fx.today - 91)::timestamp at time zone fx.zone) + interval '1 minute')) v (n, phone, made);
insert into contacts (client_id, first_name) select x, 'XOne' from fx;

create function pg_temp.k(p_name text) returns bigint language sql as $$ select id from public.contacts where first_name = p_name $$;

-- appointments: completed 19 months ago unless listed otherwise
insert into appointments (client_id, contact_id, title, starts_at, ends_at, status)
  select (select w from fx), pg_temp.k(v.n), 'Visit', now() + v.at, now() + v.at + interval '1 hour', v.status
  from (values ('V17', interval '-17 months', 'completed'), ('VRecent', interval '-2 months', 'completed'), ('VCancelled', interval '-19 months', 'cancelled'),
               ('VNoShow', interval '-19 months', 'no_show'), ('VBooked', interval '7 days', 'booked'), ('DBooked', interval '7 days', 'confirmed'),
               ('VCancelFuture', interval '7 days', 'cancelled'), ('VPastBooked', interval '-3 months', 'booked')) v (n, at, status);
insert into appointments (client_id, contact_id, title, starts_at, ends_at, status)
  select client_id, id, 'Visit', now() - interval '19 months', now() - interval '19 months' + interval '1 hour', 'completed' from contacts
  where first_name in ('V19', 'VReGrant', 'VReGrant2', 'VBackdated', 'VSmsDnd', 'VVoiceDnd', 'VOtherBounce', 'VNoConsent', 'VRevoked', 'VNoEmail', 'VDnd',
                       'VBounce', 'VSms', 'VTrans', 'VAllDnd', 'VBlankEmail', 'VOpenOld', 'VRecent', 'VBooked', 'VOpenNew');

-- consents, Do not disturb and bounces
insert into consents (client_id, contact_id, channel, purpose, status, source)
  select client_id, id, 'email', 'marketing', 'granted', 'import' from contacts
  where first_name in ('V19', 'VSmsDnd', 'VVoiceDnd', 'VOtherBounce', 'VNoEmail', 'VDnd', 'VBounce', 'VBlankEmail', 'V17', 'VRecent', 'VCancelled', 'VNoShow',
                       'VNever', 'VBooked', 'VOpenNew', 'VOpenOld', 'VAllDnd');
insert into consents (client_id, contact_id, channel, purpose, status, source, captured_at)
  select (select w from fx), pg_temp.k(v.n), v.channel, v.purpose, v.status, 'import', now() - v.age
  from (values (1, 'VRevoked', 'email', 'marketing', 'granted', interval '2 days'), (2, 'VRevoked', 'email', 'marketing', 'revoked', interval '1 day'),
               (3, 'VReGrant', 'email', 'marketing', 'revoked', interval '2 days'), (4, 'VReGrant', 'email', 'marketing', 'granted', interval '1 day'),
               (5, 'VReGrant2', 'email', 'marketing', 'revoked', interval '2 days'), (6, 'VReGrant2', 'email', 'marketing', 'granted', interval '1 day'),
               (7, 'VBackdated', 'email', 'marketing', 'granted', interval '1 day'), (8, 'VBackdated', 'email', 'marketing', 'revoked', interval '5 days'),
               (9, 'VSms', 'sms', 'marketing', 'granted', interval '1 day'), (10, 'VTrans', 'email', 'transactional', 'granted', interval '1 day')) v (ord, n, channel, purpose, status, age)
  order by v.ord;
insert into contact_dnd (client_id, contact_id, channel, source)
  select (select w from fx), pg_temp.k(v.n), v.channel, 'manual'
  from (values ('VSmsDnd', 'sms'), ('VVoiceDnd', 'voice'), ('VRevoked', 'voice'), ('VDnd', 'email'), ('VAllDnd', 'sms'), ('VAllDnd', 'email'), ('VAllDnd', 'voice')) v (n, channel);
insert into private.email_suppressions (client_id, email_sha256, source)
  select w, private.email_hash('vbounce@example.test'), 'bounce' from fx union all select x, private.email_hash('votherbounce@example.test'), 'bounce' from fx;

-- deals: one pipeline with an open, a won and a lost stage
insert into pipelines (client_id, key, name) select w, 'sales', 'Sales' from fx;
insert into pipeline_stages (client_id, pipeline_id, key, name, kind, position)
  select p.client_id, p.id, v.kind, initcap(v.kind), v.kind, v.pos from pipelines p cross join (values ('open', 0), ('won', 1), ('lost', 2)) v (kind, pos);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, status, created_at, closed_at)
  select s.client_id, s.pipeline_id, s.id, pg_temp.k(v.n), v.n, v.status, now() - v.made, now() - v.closed
  from (values ('DOld', 'open', interval '40 days', null::interval), ('DNever', 'open', interval '40 days', null), ('DMix', 'open', interval '40 days', null),
               ('DMix', 'open', interval '5 days', null), ('DReplied', 'open', interval '40 days', null), ('DYoung', 'open', interval '20 days', null),
               ('DBooked', 'open', interval '40 days', null), ('DWon', 'won', interval '200 days', interval '100 days'),
               ('WRecent', 'won', interval '200 days', interval '100 days'), ('WRecent', 'won', interval '20 days', interval '10 days'),
               ('WLate', 'won', interval '200 days', interval '10 days'), ('LOld', 'lost', interval '200 days', interval '100 days'),
               ('LLate', 'lost', interval '200 days', interval '10 days'), ('LNewOpen', 'lost', interval '200 days', interval '100 days'),
               ('LNewOpen', 'open', interval '20 days', null), ('VOpenOld', 'open', interval '600 days', null), ('VOpenNew', 'open', interval '100 days', null)) v (n, status, made, closed)
  join pipeline_stages s on s.kind = v.status;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, created_at)
  select s.client_id, s.pipeline_id, s.id, pg_temp.k(v.n), v.n, ((fx.today - 20)::timestamp at time zone fx.zone) + v.shift
  from fx, pipeline_stages s, (values ('DEdgeBefore', interval '-1 minute'), ('DEdgeAfter', interval '1 minute')) v (n, shift)
  where s.kind = 'open';

-- conversations: the newest inbound message; RQuiet was written to after it last wrote
insert into conversations (client_id, contact_id, last_at, last_direction, last_channel, last_inbound_at)
  select (select w from fx), pg_temp.k(v.n), now() - v.last, v.dir, 'sms', now() - v.inbound
  from (values ('DOld', interval '35 days', 'in', interval '35 days'), ('DMix', interval '35 days', 'in', interval '35 days'),
               ('DYoung', interval '35 days', 'in', interval '35 days'), ('DBooked', interval '35 days', 'in', interval '35 days'),
               ('DReplied', interval '5 days', 'in', interval '5 days'), ('RQuiet', interval '2 days', 'out', interval '100 days')) v (n, last, dir, inbound);
set local engine.bulk = off;

-- the four presets (src/lib/outreach/winback.ts WINBACK_PRESETS)
create function pg_temp.preset(p_key text) returns jsonb language sql as $$
  select case p_key
    when 'no_visit' then '{"all": [{"field": "last_visit_at", "op": "older_than_days", "value": 548}, {"field": "next_visit_at", "op": "is_empty"}, {"field": "last_open_deal_at", "op": "older_than_days", "value": 548}]}'
    when 'open_deal' then '{"all": [{"field": "open_deal_age_days", "op": "gte", "value": 31}, {"field": "days_since_heard", "op": "gte", "value": 31}, {"field": "next_visit_at", "op": "is_empty"}, {"field": "last_open_deal_at", "op": "older_than_days", "value": 30}]}'
    when 'lost' then '{"all": [{"field": "last_lost_at", "op": "older_than_days", "value": 90}, {"field": "won_after_lost", "op": "eq", "value": false}, {"field": "next_visit_at", "op": "is_empty"}, {"field": "last_open_deal_at", "op": "older_than_days", "value": 90}]}'
    when 'no_reply' then '{"all": [{"field": "days_since_heard", "op": "gte", "value": 91}, {"field": "next_visit_at", "op": "is_empty"}, {"field": "last_open_deal_at", "op": "older_than_days", "value": 90}]}'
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
create function pg_temp.one(p_field text, p_op text, p_value jsonb default null) returns text language sql as $$
  select pg_temp.whole(jsonb_build_object('all', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('field', p_field, 'op', p_op, 'value', p_value)))));
$$;
create function pg_temp.as_user(p_user text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
$$;
-- whether contacts_in_segment takes a condition (22023 when it does not)
create function pg_temp.takes(p_cond jsonb) returns boolean language plpgsql as $$
begin
  perform 1 from public.contacts_in_segment((select w from fx), jsonb_build_object('all', jsonb_build_array(p_cond)));
  return true;
exception when sqlstate '22023' then
  return false;
end;
$$;

-- ---------------------------------------------------------------- the grammar: SQL and TS take exactly these (M1)
-- tests/unit/segments/schema.test.ts reads every line of this list and checks the TS schema gives the same answer.
create temp table grammar (cond jsonb, ok boolean);
insert into grammar values
  ('{"field": "open_deal_age_days", "op": "gte", "value": 31}', true),
  ('{"field": "open_deal_age_days", "op": "eq", "value": 0}', true),
  ('{"field": "open_deal_age_days", "op": "neq", "value": 3}', true),
  ('{"field": "open_deal_age_days", "op": "is_empty"}', true),
  ('{"field": "open_deal_age_days", "op": "not_empty"}', true),
  ('{"field": "open_deal_age_days", "op": "gte", "value": "31"}', false),
  ('{"field": "open_deal_age_days", "op": "gte", "value": 1.5}', false),
  ('{"field": "open_deal_age_days", "op": "older_than_days", "value": 30}', false),
  ('{"field": "open_deal_age_days", "op": "newer_than_days", "value": 30}', false),
  ('{"field": "open_deal_age_days", "op": "contains", "value": "x"}', false),
  ('{"field": "days_since_heard", "op": "gte", "value": 91}', true),
  ('{"field": "days_since_heard", "op": "lte", "value": 5}', true),
  ('{"field": "days_since_heard", "op": "is_empty"}', false),
  ('{"field": "days_since_heard", "op": "not_empty"}', false),
  ('{"field": "days_since_heard", "op": "gte", "value": "91"}', false),
  ('{"field": "days_since_heard", "op": "older_than_days", "value": 30}', false),
  ('{"field": "days_since_heard", "op": "newer_than_days", "value": 30}', false),
  ('{"field": "last_open_deal_at", "op": "older_than_days", "value": 90}', true),
  ('{"field": "last_open_deal_at", "op": "newer_than_days", "value": 30}', true),
  ('{"field": "last_open_deal_at", "op": "is_empty"}', false),
  ('{"field": "last_open_deal_at", "op": "not_empty"}', false),
  ('{"field": "last_lost_at", "op": "older_than_days", "value": 90}', true),
  ('{"field": "last_lost_at", "op": "gte", "value": "2026-01-01"}', true),
  ('{"field": "next_visit_at", "op": "is_empty"}', true),
  ('{"field": "next_visit_at", "op": "newer_than_days", "value": 7}', true),
  ('{"field": "last_visit_at", "op": "older_than_days", "value": 0}', false),
  ('{"field": "last_won_at", "op": "older_than_days", "value": 1.5}', false),
  ('{"field": "last_inbound_at", "op": "contains", "value": "x"}', false),
  ('{"field": "last_seen_at", "op": "is_empty"}', false),
  -- Task R6b-4 (C230): won_after_lost is true or false, never missing
  ('{"field": "won_after_lost", "op": "eq", "value": false}', true),
  ('{"field": "won_after_lost", "op": "neq", "value": true}', true),
  ('{"field": "won_after_lost", "op": "eq", "value": "maybe"}', false),
  ('{"field": "won_after_lost", "op": "eq", "value": 1}', false),
  ('{"field": "won_after_lost", "op": "is_empty"}', false),
  ('{"field": "won_after_lost", "op": "gte", "value": true}', false),
  ('{"field": "won_after_lost", "op": "older_than_days", "value": 30}', false);
select is((select array_agg(g.cond::text order by g.cond::text) from grammar g where pg_temp.takes(g.cond) is distinct from g.ok), null,
  'contacts_in_segment takes exactly the listed conditions');

select is(
  (select array_agg(has_function_privilege(r, 'public.winback_preview(bigint, jsonb)', 'execute') order by r) from unnest(array['anon', 'authenticated']) r),
  array[false, true], 'winback_preview is the people''s (signed in), never anon''s');
select is(
  (select array_agg(has_function_privilege(r, 'public.contacts_in_segment(bigint, jsonb, bigint)', 'execute') order by r) from unnest(array['anon', 'authenticated']) r),
  array[false, true], 'contacts_in_segment keeps its grants');
select is(
  (select array_agg(has_function_privilege(r, 'private.winback_emailable(bigint, bigint, text)', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false], 'private.winback_emailable is no API role''s');

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');

-- ---------------------------------------------------------------- the derived fields
select is(pg_temp.one('last_visit_at', 'older_than_days', '548'),
  'V19,VAllDnd,VBackdated,VBlankEmail,VBooked,VBounce,VDnd,VNoConsent,VNoEmail,VOpenNew,VOpenOld,VOtherBounce,VReGrant,VReGrant2,VRevoked,VSms,VSmsDnd,VTrans,VVoiceDnd',
  'last_visit_at: the newest completed visit; a no-show, a cancelled one or one still booked is not a visit');
select is(pg_temp.one('next_visit_at', 'not_empty'), 'DBooked,VBooked', 'next_visit_at: a booked or confirmed visit still to come; not a cancelled one, not a past one');
select is(pg_temp.one('last_won_at', 'older_than_days', '90'), 'DWon', 'last_won_at: the newest won deal''s close, not when it was made (WLate)');
select is(pg_temp.one('last_lost_at', 'not_empty'), 'LLate,LNewOpen,LOld', 'last_lost_at: only lost deals');
select is(pg_temp.one('last_inbound_at', 'older_than_days', '90'), 'RQuiet', 'last_inbound_at: the newest message in, not the newest message out');
select is(pg_temp.one('last_open_deal_at', 'newer_than_days', '30'), 'DEdgeAfter,DEdgeBefore,DMix,DYoung,LNewOpen',
  'last_open_deal_at: when the newest open deal was made; a won deal is not open');
select is(pg_temp.one('open_deal_age_days', 'gte', '31'), 'DBooked,DMix,DNever,DOld,DReplied,VOpenNew,VOpenOld', 'open_deal_age_days: the oldest open deal''s age');
select is(pg_temp.one('open_deal_age_days', 'not_empty'), 'DBooked,DEdgeAfter,DEdgeBefore,DMix,DNever,DOld,DReplied,DYoung,LNewOpen,VOpenNew,VOpenOld',
  '... only open deals count, never won or lost ones');
select is(pg_temp.one('open_deal_age_days', 'eq', '20'), 'DEdgeAfter,DYoung,LNewOpen',
  'open_deal_age_days counts the client''s days (EN70): made one minute after its midnight 20 days back is 20 days');
select is(pg_temp.one('open_deal_age_days', 'eq', '21'), 'DEdgeBefore', '... and one minute before it is 21');
select is(pg_temp.one('days_since_heard', 'eq', '91'), 'RAfter', 'days_since_heard: never wrote, so the client''s days since the contact was made (EN70)');
select is(pg_temp.one('days_since_heard', 'eq', '92'), 'RBefore', '... one minute earlier is a day more');
select is(pg_temp.one('days_since_heard', 'eq', '100'), 'RQuiet', 'days_since_heard: since the newest message in, not the newest message out');
select is(pg_temp.whole('{"all": [{"field": "open_deal_age_days", "op": "is_empty"}, {"field": "last_won_at", "op": "not_empty"}]}'), 'DWon,WLate,WRecent',
  'no open deal (is_empty) and a won deal (not_empty)');

-- ---------------------------------------------------------------- the presets
select is(pg_temp.whole(pg_temp.preset('no_visit')),
  'V19,VAllDnd,VBackdated,VBlankEmail,VBounce,VDnd,VNoConsent,VNoEmail,VOpenOld,VOtherBounce,VReGrant,VReGrant2,VRevoked,VSms,VSmsDnd,VTrans,VVoiceDnd',
  'No visit in 18 months, leaving out a visit booked (VBooked) and an open deal made in those 18 months (VOpenNew, not VOpenOld)');
select is(pg_temp.each(pg_temp.preset('no_visit')), pg_temp.whole(pg_temp.preset('no_visit')), '... the same one contact at a time (the engine''s check)');
select is(pg_temp.whole(pg_temp.preset('open_deal')), 'DNever,DOld',
  'Open deal older than 30 days with no reply: a customer who never wrote counts (DNever); a newer open deal (DMix) or a visit booked (DBooked) leaves out');
select is(pg_temp.each(pg_temp.preset('open_deal')), 'DNever,DOld', '... the same one contact at a time');
select is(pg_temp.whole(pg_temp.preset('lost')), 'LOld', 'Lost more than 90 days ago: a lost deal closed 100 days ago; not one closed 10 days ago, not one with a newer open deal');
select is(pg_temp.whole(pg_temp.preset('no_reply')), 'RAfter,RBefore,RNever,RQuiet', 'No reply in 90 days: last heard from 91 days or more ago, or never and made that long ago');

-- ---------------------------------------------------------------- the preview's split
select is(public.winback_preview((select w from fx), pg_temp.preset('no_visit')), '{"match": 17, "emailable": 7, "call_list": 5, "unreachable": 5}'::jsonb,
  'the split: 7 can be emailed (V19, VReGrant, VReGrant2, VBackdated, VSmsDnd, VVoiceDnd, VOtherBounce); 5 can be called (VNoConsent, VNoEmail, VDnd, VBounce, VBlankEmail); 5 neither (VRevoked, VSms, VTrans, VOpenOld, VAllDnd)');
select is(public.winback_preview((select w from fx), pg_temp.preset('no_reply')), '{"match": 4, "emailable": 0, "call_list": 1, "unreachable": 3}'::jsonb,
  'no email consent row at all is not emailable; a phone is the call list');
select throws_ok($$ select public.winback_preview((select w from fx), '{"all": [{"field": "nope", "op": "eq", "value": 1}]}') $$, '22023', null,
  'a filter the grammar refuses is refused');
select throws_ok($$ select public.winback_preview((select x from fx), '{"all": []}') $$, 'PL001', null, 'win-back needs the campaigns module');

-- the staff member assigned to W sees the same split; nobody else reaches W
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((public.winback_preview((select w from fx), pg_temp.preset('no_visit')) ->> 'emailable')::int, 7, 'staff assigned to the client see the split');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$ select public.winback_preview((select w from fx), '{"all": []}') $$, '42501', null, 'staff not assigned to the client are refused');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.winback_preview((select w from fx), '{"all": []}') $$, '42501', null, 'another agency''s owner is refused');
select throws_ok($$ select pg_temp.one('last_visit_at', 'not_empty') $$, '42501', null, '... and contacts_in_segment shows them no contact of it (row-level security)');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$ select public.winback_preview((select w from fx), '{"all": []}') $$, '42501', null, 'the owner without a second factor is refused');
reset role;

-- ---------------------------------------------------------------- the start enrols exactly the preview's emailable
set local role service_role;
select is((public.winback_start((select w from fx), 'winback_2', 'Win-back, 2 emails',
  '{"schema": 1, "triggers": [{"id": "t_manual01", "kind": "manual", "params": {}}], "settings": {"subject": "contact"}, "goals": [], "nodes": []}', array['google'],
  pg_temp.preset('no_visit'), null) ->> 'enrolled')::int, 7, 'winback_start enrols the 7 the preview calls emailable');
reset role;
select is(
  (select array_agg(k.first_name order by k.first_name) from private.automation_events a join contacts k on k.id = a.contact_id
   where a.client_id = (select w from fx) and a.kind = 'manual' and a.source like 'job:%'),
  array['V19', 'VBackdated', 'VOtherBounce', 'VReGrant', 'VReGrant2', 'VSmsDnd', 'VVoiceDnd'],
  '... the same seven: the newest consent by capture time, a blank address is none, Do not disturb for email only, a bounce in this client only');

select * from finish();
rollback;
