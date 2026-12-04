begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(76);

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
-- broker P0 Task 12: the fee agreement is each broker's own; this file publishes one (rolled back with the file)
do $$ begin
  update private.platform_settings set fee_agreement = null where id;
  perform public.fee_agreement_publish(array['One.', 'Two.', 'Three.', 'Four.', 'Five.', 'Six.', 'Seven.'],
    '{"fee_bp": 1000, "fee_basis": "funded_amount", "due_business_days": 2, "late_cents_per_business_day": 2500, "late_max_business_days": 100, "agreement_version": 1}');
end $$;

-- F2-E (funding F-2 spec §8.6): the 120-day watch on a lost or closed business funding file. Fixtures (superuser; rolled back at the end).
-- Agency 1: M its owner, S staff with no grant, G staff with the money grant (S and G assigned to K). K (funding, Chicago, internal plan:
-- the lender hub) has a business funding pipeline (Closing, Funded, Changed Mind) and a business credit one (Intake, Lost). Dana signed the
-- fee agreement long ago and holds a newer "another fee" consent too; Ola holds only another fee. Lenders: Harbor Capital, Bayview Funding,
-- Cedar Lending (it declines), Delta Bank (packaged, never sent). Every deal's company is Brightline; S owns every deal but "noowner".
-- EN921: K also has a personal funding pipeline (Closing, Changed Mind); X owns agency 2 and reaches none of K; "portal" has the client's
-- own link (Close my file).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('44444444-4444-4444-4444-444444444444'),
  ('66666666-6666-6666-6666-666666666666'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'), ('agency-2', '77777777-7777-7777-7777-777777777777', 'owner')) v (an, u, r) on v.an = a.name;
insert into clients (agency_id, name, pack_key, timezone, created_at) select id, 'K', 'funding', 'America/Chicago', now() - interval '1 day' from agencies where name = 'agency-1';
insert into client_plans (client_id, plan_key, addons, internal) select id, null, '{}', true from clients;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, u.u::uuid from clients c, (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) u (u);
insert into client_grants (client_id, user_id, kind) select id, '66666666-6666-6666-6666-666666666666', 'money' from clients;
insert into contacts (client_id, first_name, last_name) select c.id, v.f, 'Wells' from clients c cross join (values ('Dana'), ('Ola')) v (f);
insert into companies (client_id, name) select id, 'Brightline' from clients;
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select id, 'fee_terms', 'Fee terms', 'Fee terms text', sha256(convert_to('Fee terms text', 'UTF8')), '11111111-1111-1111-1111-111111111111' from clients;
-- Dana: the agreement (6 years ago), then another fee (a year ago, newer); Ola: another fee only
insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope, captured_at)
  select t.client_id, k.id, 'fee_terms', t.id, t.body_sha256, 'granted', v.scope::jsonb, now() - v.ago::interval
  from authorization_texts t
  join contacts k on k.client_id = t.client_id
  join (values ('Dana', '{"fee_bp": 1000, "fee_basis": "funded_amount", "due_business_days": 2, "late_cents_per_business_day": 2500, "late_max_business_days": 100, "agreement_version": 1}', '6 years'),
               ('Dana', '{"fee_bp": 300, "fee_basis": "funded_amount"}', '1 year'),
               ('Ola', '{"fee_bp": 300, "fee_basis": "funded_amount"}', '1 year')) v (who, scope, ago) on v.who = k.first_name;
insert into pipelines (client_id, key, name) select c.id, v.k, v.k from clients c cross join (values ('business_funding'), ('business_credit'), ('personal_funding')) v (k);
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.n, v.pos, v.kind
  from pipelines p
  join (values ('business_funding', 'closing', 'Closing', 1, 'open'), ('business_funding', 'funded', 'Funded', 2, 'won'),
               ('business_funding', 'changed_mind', 'Changed Mind', 3, 'lost'),
               ('business_credit', 'intake', 'Intake', 1, 'open'), ('business_credit', 'lost', 'Lost', 2, 'lost'),
               ('personal_funding', 'closing', 'Closing', 1, 'open'), ('personal_funding', 'changed_mind', 'Changed Mind', 2, 'lost')) v (pk, k, n, pos, kind) on v.pk = p.key;
insert into lenders (client_id, name, class, status)
  select c.id, v.n, 'term', 'active' from clients c cross join (values ('Harbor Capital'), ('Bayview Funding'), ('Cedar Lending'), ('Delta Bank')) v (n);
insert into lender_agreements (client_id, lender_id, extra_client_fee_allowed, status) select client_id, id, true, 'active' from lenders;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, company_id, owner_user_id, name, custom)
  select c.id, p.id, s.id, k.id, co.id, case when v.n <> 'noowner' then '44444444-4444-4444-4444-444444444444'::uuid end, v.n, '{"product": "Term loan"}'
  from (values ('watched', 'Dana', 'business_funding'), ('nogrant', 'Ola', 'business_funding'), ('declined_only', 'Dana', 'business_funding'),
               ('won', 'Dana', 'business_funding'), ('outside', 'Dana', 'business_credit'), ('reopen', 'Dana', 'business_funding'),
               ('noowner', 'Dana', 'business_funding'), ('late_end', 'Dana', 'business_funding'), ('fee', 'Dana', 'business_funding'),
               ('fee_void', 'Dana', 'business_funding'), ('personal', 'Dana', 'personal_funding'), ('portal', 'Dana', 'business_funding')) v (n, who, pk)
  cross join clients c
  join pipelines p on p.client_id = c.id and p.key = v.pk
  join pipeline_stages s on s.pipeline_id = p.id and s.kind = 'open'
  join contacts k on k.client_id = c.id and k.first_name = v.who
  join companies co on co.client_id = c.id;
-- the submissions: Harbor sent first, then Bayview; Cedar declined; Delta packaged and never sent. EN923 (N1): sent before a fixed time
-- (Fri Oct 30, 2026, 10:00 in Chicago), never the real clock, as the client's today is pinned below
insert into submissions (client_id, opportunity_id, lender_id, product, status, decline_code, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', v.status, case when v.status = 'declined' then 'credit' end,
         case when v.status <> 'packaged' then timestamptz '2026-10-30 10:00 America/Chicago' - v.ago::interval end, '{}'
  from (values ('watched', 'Harbor Capital', 'submitted', '5 days'), ('watched', 'Bayview Funding', 'offer', '4 days'),
               ('watched', 'Cedar Lending', 'declined', '6 days'), ('watched', 'Delta Bank', 'packaged', '1 day'),
               ('nogrant', 'Harbor Capital', 'submitted', '5 days'), ('declined_only', 'Cedar Lending', 'declined', '5 days'),
               ('won', 'Harbor Capital', 'submitted', '5 days'), ('outside', 'Harbor Capital', 'submitted', '5 days'),
               ('reopen', 'Harbor Capital', 'submitted', '5 days'), ('noowner', 'Harbor Capital', 'submitted', '5 days'),
               ('late_end', 'Harbor Capital', 'submitted', '5 days'), ('fee', 'Harbor Capital', 'submitted', '5 days'),
               ('fee', 'Bayview Funding', 'submitted', '4 days'), ('fee', 'Cedar Lending', 'declined', '4 days'),
               ('fee', 'Delta Bank', 'packaged', '1 day'), ('fee_void', 'Harbor Capital', 'submitted', '5 days'),
               ('personal', 'Harbor Capital', 'submitted', '5 days'), ('portal', 'Harbor Capital', 'submitted', '5 days')) v (deal, lender, status, ago)
  join opportunities o on o.name = v.deal
  join lenders l on l.client_id = o.client_id and l.name = v.lender;
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at)
  select client_id, contact_id, id, sha256(convert_to('tok-portal', 'UTF8')), now() + interval '14 days' from opportunities where name = 'portal';

-- The client's today is pinned to Mon Nov 2, 2026, the closing day (rolled back with the file); later steps move it on.
create or replace function private.client_today(p_client_id bigint) returns date language sql stable set search_path = '' as $$ select date '2026-11-02' $$;
create function pg_temp.today_is(p_day date) returns void language plpgsql as $$
begin
  execute format('create or replace function private.client_today(p_client_id bigint) returns date language sql stable set search_path = %L as $f$ select %L::date $f$', '', p_day);
end $$;
create function pg_temp.deal(p_name text) returns bigint language sql as $$ select o.id from public.opportunities o where o.name = p_name $$;
create function pg_temp.lender(p_name text) returns bigint language sql as $$ select l.id from public.lenders l where l.name = p_name $$;
-- the deal's newest watch
create function pg_temp.watch(p_name text) returns public.funding_watches language sql as $$
  select w.* from public.funding_watches w join public.opportunities o on o.id = w.opportunity_id where o.name = p_name order by w.id desc limit 1
$$;
create function pg_temp.task(p_id bigint) returns public.tasks language sql as $$ select t.* from public.tasks t where t.id = p_id $$;
-- lose(name): the deal at its pipeline's lost stage, lost, as moving it there closes it; reopen(name): back at its open stage
create function pg_temp.lose(p_name text) returns void language sql as $$
  update public.opportunities o set stage_id = s.id, status = 'lost', closed_at = now()
  from public.pipeline_stages s where o.name = p_name and s.pipeline_id = o.pipeline_id and s.kind = 'lost'
$$;
create function pg_temp.reopen(p_name text) returns void language sql as $$
  update public.opportunities o set stage_id = s.id, status = 'open', closed_at = null
  from public.pipeline_stages s where o.name = p_name and s.pipeline_id = o.pipeline_id and s.kind = 'open'
$$;
create temp table fx as
select (select id from clients) as k,
       (select a.id from authorizations a join contacts c on c.id = a.contact_id where c.first_name = 'Dana' and a.scope ? 'agreement_version') as agreement;
grant select on fx to authenticated, service_role;
grant execute on function pg_temp.deal(text), pg_temp.lender(text), pg_temp.watch(text), pg_temp.task(bigint) to authenticated;
-- as(user): the user's JWT claims (aal2), and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.m() returns void language sql as $$ select pg_temp.as('11111111-1111-1111-1111-111111111111') $$;
create function pg_temp.s() returns void language sql as $$ select pg_temp.as('44444444-4444-4444-4444-444444444444') $$;
create function pg_temp.g() returns void language sql as $$ select pg_temp.as('66666666-6666-6666-6666-666666666666') $$;
create function pg_temp.x() returns void language sql as $$ select pg_temp.as('77777777-7777-7777-7777-777777777777') $$;
-- said(deal, text): how many of the deal's history lines say it
create function pg_temp.said(p_name text, p_text text) returns int language sql as $$
  select count(*)::int from public.activities a where a.opportunity_id = (select o.id from public.opportunities o where o.name = p_name) and a.body ->> 'text' = p_text
$$;

select has_table('public', 'funding_watches', 'the watch table exists');

-- ---------------------------------------------------------------- a watch opens

select pg_temp.lose('watched');
select is((select count(*)::int from funding_watches w where w.opportunity_id = pg_temp.deal('watched')), 1, 'lost after going to lenders, under the agreement: one watch');
select is((pg_temp.watch('watched')).starts_on, date '2026-11-02', 'the window starts on the closing day (the client''s calendar)');
select is((pg_temp.watch('watched')).ends_on, date '2027-03-02', 'and runs 120 calendar days');
select is((pg_temp.watch('watched')).grant_id, (select agreement from fx), 'it bills on the signed agreement''s grant, not the newer other fee');
select is((select array_agg(l.name order by l.n) from private.funding_watch_lenders((select k from fx), pg_temp.deal('watched')) with ordinality l (lender_id, name, n)),
          array['Harbor Capital', 'Bayview Funding'], 'the lenders it went to that did not decline, in the order they got it (Cedar declined, Delta never got it)');
select is((pg_temp.task((pg_temp.watch('watched')).mid_task_id)).title, 'Ask Harbor Capital and Bayview Funding whether Brightline funded with them',
          'the midway task says what to ask');
select is((pg_temp.task((pg_temp.watch('watched')).mid_task_id)).due_at, (date '2027-01-01' + time '17:00') at time zone 'America/Chicago',
          'due 60 days in, at 5 pm on the client''s clock');
select is((pg_temp.task((pg_temp.watch('watched')).end_task_id)).title,
          'Last check for Brightline: did it fund with Harbor Capital or Bayview Funding? The 120 days end today.', 'the end task says what to ask');
select is((pg_temp.task((pg_temp.watch('watched')).end_task_id)).due_at, (date '2027-03-02' + time '17:00') at time zone 'America/Chicago', 'due on the last day');
select is((pg_temp.task((pg_temp.watch('watched')).mid_task_id)).assignee_user_id, '44444444-4444-4444-4444-444444444444'::uuid, 'the tasks go to the deal owner');
select pg_temp.lose('noowner');
select is((pg_temp.task((pg_temp.watch('noowner')).end_task_id)).assignee_user_id, '11111111-1111-1111-1111-111111111111'::uuid,
          'a deal with no owner: the agency''s owner');
-- moving between lost stages changes no status: no second watch
update opportunities set status = 'lost' where name = 'watched';
select is((select count(*)::int from funding_watches w where w.opportunity_id = pg_temp.deal('watched')), 1, 'a lost deal saved again opens no second watch');

-- ---------------------------------------------------------------- no watch

select pg_temp.lose('nogrant');
select is((select count(*)::int from funding_watches w where w.opportunity_id = pg_temp.deal('nogrant')), 0, 'no signed agreement: no watch');
select pg_temp.lose('declined_only');
select is((select count(*)::int from funding_watches w where w.opportunity_id = pg_temp.deal('declined_only')), 0, 'only declined lenders: no watch');
select set_config('trifecta.marking_funded', 'on', true);
update opportunities o set stage_id = s.id, status = 'won', closed_at = now() from pipeline_stages s where o.name = 'won' and s.pipeline_id = o.pipeline_id and s.kind = 'won';
select set_config('trifecta.marking_funded', 'off', true);
select is((select count(*)::int from funding_watches w where w.opportunity_id = pg_temp.deal('won')), 0, 'a won deal: no watch (EN870)');
select pg_temp.lose('outside');
select is((select count(*)::int from funding_watches w where w.opportunity_id = pg_temp.deal('outside')), 0, 'a deal outside the funding pipelines: none');
select is((select count(*)::int from tasks t where t.opportunity_id = pg_temp.deal('outside')), 0, 'and the trigger made nothing for it');
-- EN921 (M1): the fee agreement is a business funding document, so a personal funding file is not watched
select pg_temp.lose('personal');
select is((select count(*)::int from funding_watches w where w.opportunity_id = pg_temp.deal('personal')), 0, 'a personal funding file closing lost: no watch');
-- EN921 (M9): Close my file, the portal's own path (the service role through link_close_file), opens the watch
set local role service_role;
select lives_ok($$select public.link_close_file((select k from fx), sha256(convert_to('tok-portal', 'UTF8')))$$, 'the client closes the file on their link');
reset role;
select is((select row(w.starts_on, o.status)::text from funding_watches w join opportunities o on o.id = w.opportunity_id where o.name = 'portal'),
          '(2026-11-02,lost)', 'Close my file opens the watch on the closing day');

-- ---------------------------------------------------------------- reopened

select pg_temp.lose('reopen');
select pg_temp.reopen('reopen');
select is((pg_temp.watch('reopen')).cancelled_on, date '2026-11-02', 'a reopened deal cancels its watch');
select ok((pg_temp.task((pg_temp.watch('reopen')).mid_task_id)).done_at is not null and (pg_temp.task((pg_temp.watch('reopen')).end_task_id)).done_at is not null,
          'and closes both tasks');
select is(pg_temp.said('reopen', '120-day watch cancelled: the file was reopened or marked funded.'), 1, 'and says so in the history (EN921, M6; EN923, N4)');
select pg_temp.lose('reopen');
select is((select count(*)::int from funding_watches w where w.opportunity_id = pg_temp.deal('reopen') and w.cancelled_on is null), 1,
          'closed again: a new watch, the cancelled one kept');

-- ---------------------------------------------------------------- the list

select pg_temp.s();
select is((select l.lenders from funding_watches_list((select k from fx)) l where l.opportunity_id = pg_temp.deal('watched')),
          jsonb_build_array(jsonb_build_object('id', pg_temp.lender('Harbor Capital'), 'name', 'Harbor Capital'), jsonb_build_object('id', pg_temp.lender('Bayview Funding'), 'name', 'Bayview Funding')),
          'the list names the watched lenders, read from the submissions');
select is((select row(l.business, l.mid_on, l.ends_on)::text from funding_watches_list((select k from fx)) l where l.opportunity_id = pg_temp.deal('watched')),
          '(Brightline,2027-01-01,2027-03-02)', 'with the business, the midway day and the last day');
select is((select count(*)::int from funding_watches_list((select k from fx)) l where l.opportunity_id = pg_temp.deal('reopen')), 1, 'a cancelled watch is not listed');
select is((select count(*)::int from funding_watches_list((select k from fx), pg_temp.deal('reopen'))), 1, 'one deal''s watches, by its id (EN921, M7)');
select is((select count(*)::int from funding_watches), 5, 'a member reads the client''s watches');
select throws_ok($$insert into funding_watches (client_id, opportunity_id, starts_on, ends_on) select k, pg_temp.deal('won'), current_date, current_date + 120 from fx$$,
                 '42501', null, 'a member never writes a watch');
select throws_ok($$update funding_watches set ends_on = ends_on + 1$$, '42501', null, 'nor changes one');
reset role;

-- ---------------------------------------------------------------- "Nothing found"

select pg_temp.s();
select is(watch_nothing_found((pg_temp.watch('watched')).id), 'midway', 'nothing found before the end: the midway check');
reset role;
select ok((pg_temp.task((pg_temp.watch('watched')).mid_task_id)).done_at is not null, 'closes the midway task');
select ok((pg_temp.task((pg_temp.watch('watched')).end_task_id)).done_at is null, 'and leaves the end task open');
select is((select row(w.outcome, w.mid_done_on)::text from funding_watches w where w.id = (pg_temp.watch('watched')).id), '(,2026-11-02)', 'the watch stays open');
select pg_temp.s();
select is(watch_nothing_found((pg_temp.watch('watched')).id), 'already', 'pressed again before the last day: already saved (EN921, M3)');
reset role;
select is(pg_temp.said('watched', '120-day watch: nothing found at the midway check. The watch stays open.'), 1, 'and no second line in the history');
select pg_temp.today_is('2027-03-02');
select pg_temp.s();
select is(watch_nothing_found((pg_temp.watch('watched')).id), 'ended', 'nothing found on the last day ends the watch');
reset role;
select is((select row(w.outcome, w.outcome_on)::text from funding_watches w where w.id = (pg_temp.watch('watched')).id), '(none,2027-03-02)', 'with nothing found');
select ok((pg_temp.task((pg_temp.watch('watched')).end_task_id)).done_at is not null, 'and closes the end task');
select pg_temp.s();
select throws_ok($$select watch_nothing_found((pg_temp.watch('watched')).id)$$, '22023', 'This watch has already ended.', 'an ended watch takes nothing more');
reset role;
select pg_temp.today_is('2026-11-02');
select pg_temp.lose('late_end');
select pg_temp.today_is('2027-03-09');
select pg_temp.s();
select is(watch_nothing_found((pg_temp.watch('late_end')).id), 'ended', 'after the end, with the midway check never recorded: ended');
reset role;
select ok((pg_temp.task((pg_temp.watch('late_end')).mid_task_id)).done_at is not null and (pg_temp.task((pg_temp.watch('late_end')).end_task_id)).done_at is not null,
          'every open task closed');
select pg_temp.s();
select is((select count(*)::int from funding_watches_list((select k from fx)) l where l.opportunity_id = pg_temp.deal('watched')), 0, 'Funding HQ lists open watches only (EN921, M7)');
select is((select l.outcome from funding_watches_list((select k from fx), pg_temp.deal('watched')) l), 'none', 'the deal''s own list keeps the ended one');
reset role;
-- EN921 (M5): the client funded with a watched lender within the 120 days, found out after the watch ended with nothing found
select pg_temp.g();
select throws_ok($$select watch_fee_record((pg_temp.watch('late_end')).id, pg_temp.lender('Harbor Capital'), '2027-03-03', 5000000)$$, '22023',
                 'Enter the day they funded (today or earlier, and no later than the watch''s last day) and the amount funded.',
                 'a funded day after the last day is refused (EN921, M9)');
select lives_ok($$select watch_fee_record((pg_temp.watch('watched')).id, pg_temp.lender('Bayview Funding'), '2027-02-15', 4000000)$$,
                'a watch ended with nothing found still takes the fee, funded within its days');
reset role;
-- EN923 (N2): only while the file is still lost; a watch that ended with nothing found stays when the file reopens
select pg_temp.reopen('late_end');
select pg_temp.g();
select throws_ok($$select watch_fee_record((pg_temp.watch('late_end')).id, pg_temp.lender('Harbor Capital'), '2027-02-01', 5000000)$$, '22023',
                 'This file is no longer closed as lost, so the watch takes no fee.', 'a reopened file takes no watch fee (EN923, N2)');
reset role;
select is((select row(w.outcome, w.outcome_on, f.amount_cents)::text from funding_watches w join deal_fees f on f.id = w.fee_id where w.id = (pg_temp.watch('watched')).id),
          '(funded_elsewhere,2027-02-15,400000)', 'nothing found turns into funded elsewhere, with the fee line');

-- ---------------------------------------------------------------- "They funded with one of these lenders"

select pg_temp.today_is('2026-11-02');
select pg_temp.lose('fee');
select pg_temp.lose('fee_void');
select pg_temp.today_is('2026-12-15');
select pg_temp.s();
select throws_ok($$select watch_fee_record((pg_temp.watch('fee')).id, pg_temp.lender('Harbor Capital'), '2026-12-07', 5000000)$$, '42501', null,
                 'a member without the money grant cannot record the fee');
reset role;
select pg_temp.g();
select throws_ok($$select watch_fee_record((pg_temp.watch('fee')).id, pg_temp.lender('Cedar Lending'), '2026-12-07', 5000000)$$, '22023',
                 'That lender is not on this watch: it declined the file or never got it. Pick one of the lenders on the watch.', 'a lender that declined is refused');
select throws_ok($$select watch_fee_record((pg_temp.watch('fee')).id, pg_temp.lender('Delta Bank'), '2026-12-07', 5000000)$$, '22023', null,
                 'so is one the file never went to');
select throws_ok($$select watch_fee_record((pg_temp.watch('fee')).id, pg_temp.lender('Harbor Capital'), '2026-12-16', 5000000)$$, '22023',
                 'Enter the day they funded (today or earlier, and no later than the watch''s last day) and the amount funded.', 'a day not come yet is refused');
select throws_ok($$select watch_fee_record((pg_temp.watch('fee')).id, pg_temp.lender('Harbor Capital'), '2026-12-07', 0)$$, '22023', null, 'so is no amount');
select throws_ok($$select watch_fee_record((pg_temp.watch('fee')).id, pg_temp.lender('Harbor Capital'), '2026-10-24', 5000000)$$, '22023',
                 'That lender got this file on Oct 25, 2026. Enter the day they funded, on or after it.',
                 'a day before the file went to that lender is refused (EN921, M4)');
select lives_ok($$select watch_fee_record((pg_temp.watch('fee')).id, pg_temp.lender('Harbor Capital'), '2026-12-07', 5000000)$$, 'a watched lender, the day and the amount');
reset role;
select is((select row(f.base_cents, f.rate_bp, f.basis, f.amount_cents, f.status)::text from deal_fees f where f.opportunity_id = pg_temp.deal('fee')),
          '(5000000,1000,funded_amount,500000,to_invoice)', 'the deal''s one fee line: the agreement''s rate times the amount funded');
select is((select f.authorization_id from deal_fees f where f.opportunity_id = pg_temp.deal('fee')), (select agreement from fx), 'on the agreement''s grant');
select is((select f.due_on from deal_fees f where f.opportunity_id = pg_temp.deal('fee')), date '2026-12-09', 'due 2 business days after they funded');
select is((select row(x.days, x.total_cents)::text from deal_fees f, private.funding_fee_late(f.id, '2026-12-15') x where f.opportunity_id = pg_temp.deal('fee')),
          '(4,10000)', 'its late terms: $25 a business day after the due day');
select is((select row(w.outcome, w.outcome_on, w.outcome_lender_id = pg_temp.lender('Harbor Capital'), w.fee_id = f.id)::text
           from funding_watches w join deal_fees f on f.opportunity_id = w.opportunity_id where w.id = (pg_temp.watch('fee')).id),
          '(funded_elsewhere,2026-12-07,t,t)', 'the watch keeps the fee line''s id, the lender and the day');
select ok((pg_temp.task((pg_temp.watch('fee')).mid_task_id)).done_at is not null and (pg_temp.task((pg_temp.watch('fee')).end_task_id)).done_at is not null,
          'and closes its tasks');
select pg_temp.g();
select is((select o.owed_cents from funding_fees_owed((select k from fx)) o where o.opportunity_id = pg_temp.deal('fee')), 500000::bigint, 'it is in Fees owed');
select throws_ok($$select watch_fee_record((pg_temp.watch('fee')).id, pg_temp.lender('Bayview Funding'), '2026-12-07', 5000000)$$, '22023', 'This watch has already ended.',
                 'a second record is refused');
select lives_ok($$select watch_fee_record((pg_temp.watch('fee_void')).id, pg_temp.lender('Harbor Capital'), '2026-12-07', 5000000)$$, 'the other file''s fee recorded');
reset role;
update deal_fees set status = 'void' where opportunity_id = pg_temp.deal('fee_void');

-- ---------------------------------------------------------------- reopened, then Mark funded

select pg_temp.reopen('fee');
select pg_temp.reopen('fee_void');
select is((pg_temp.watch('fee')).cancelled_on, null, 'reopening keeps a watch that already ended in a fee');
-- EN921 (M9): a member of another agency reaches none of it
select pg_temp.x();
select throws_ok($$select watch_nothing_found((pg_temp.watch('portal')).id)$$, '42501', null, 'outside the client: Nothing found is refused');
select throws_ok($$select watch_fee_record((pg_temp.watch('portal')).id, pg_temp.lender('Harbor Capital'), '2026-12-07', 5000000)$$, '42501', null, 'so is the fee');
select throws_ok($$select * from funding_watches_list((select k from fx))$$, '42501', null, 'and the list');
reset role;
select is((select count(*)::int from deal_fees f where f.opportunity_id = pg_temp.deal('fee')), 1, 'and its fee line stays');
select pg_temp.m();
select throws_ok($$select deal_mark_funded(pg_temp.deal('fee'), pg_temp.lender('Harbor Capital'), current_date, 6000000, 5800000)$$, '22023',
                 'This file already has a fee from the 120-day watch. Start a new file for this funding.', 'Mark funded on it refuses in words');
select throws_ok($$select deal_mark_funded(pg_temp.deal('fee_void'), pg_temp.lender('Harbor Capital'), current_date, 6000000, 5800000)$$, '22023',
                 'This file already has a fee from the 120-day watch. Start a new file for this funding.', 'so it does when that fee line is void');
reset role;
select is((select row(o.status, (select count(*) from commissions m where m.opportunity_id = o.id), (select count(*) from funding_advances a where a.opportunity_id = o.id))::text
           from opportunities o where o.name = 'fee'), '(open,0,0)', 'and writes nothing');
select is((select f.status from deal_fees f where f.opportunity_id = pg_temp.deal('fee_void')), 'void', 'the void line stays as it was');
select pg_temp.lose('fee');
select is((select count(*)::int from funding_watches w where w.opportunity_id = pg_temp.deal('fee')), 1, 'a file that already holds its one fee line opens no new watch');

select * from finish();
rollback;
