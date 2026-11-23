begin;
create extension if not exists pgtap with schema extensions;
select plan(64);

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

-- Task F1-2e (funding spec §11.4, §13.2, §13.3, §13.5, §14.3, §17.0; rulings EN665, EN667, EN673, EN677, C430): the portal's reads.
-- link_held_boxes gives the link contact's boxes held from step 1; link_portal_view the file view's data. Both find the link through the
-- one check (private.document_link_by_token), so a dead, expired or other client's link reads nothing. Fixtures (superuser; rolled back):
-- agency 1, owner M ("Maya Torres"). Client F (funding, every module on) has the business funding pipeline, a broker profile, a logo,
-- business hours and three lenders: Bayview (revenue based), Harbor (term), Quiet (mca). Its contacts each have a deal and a live link
-- (own hash 'own-<name>', issued now):
--   dee: owner M; held email and voice marketing (3 hours ago) and texts (2 hours ago); a second link 'own-Dee2' on her deal with its own
--        held box; submissions to Bayview (stips asked, with a stip on her link), Harbor (accepted) and Quiet (packaged, not sent);
--   ann: a held texts box on her own link, a data-sharing grant naming Bayview, an email-marketing "no" newer than Dee's grant, a held box
--        on Dee's link and a permission request on Dee's link pointing at her own grant (fix round 1, M1: none of it is Dee's to see);
--   pia: held email and voice marketing (1 hour ago) on her link, which asks her application, and a second link 'own-Pia2' holding none;
--   ida: turned off; eve: the link's own hash 15 days old (expired), each with a held box;
--   sam: a link whose deal staff moved to another contact.
-- Client G (funding) has gil, a privacy link with a space, no logo and no hours.
insert into auth.users (id, raw_user_meta_data) values ('11111111-1111-1111-1111-111111111111', '{"full_name": "  Maya Torres "}');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, timezone, pack_key, created_at)
  select a.id, v.n, 'America/New_York', 'funding', now() - interval '400 days' from agencies a, (values ('F'), ('G')) v (n);
insert into client_plans (client_id, internal) select id, true from clients on conflict (client_id) do update set internal = true;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.k, v.pos, v.kind from pipelines p,
  (values ('new_application', 1, 'open'), ('docs_needed', 3, 'open'), ('our_check', 4, 'open'), ('funded', 11, 'won'), ('did_not_finish', 15, 'lost')) v (k, pos, kind);
insert into broker_profiles (client_id, legal_name, phone, email, privacy_policy_url)
  select id, name || ' Funding LLC', '+14075550100', lower(name) || '@desk.example', case name when 'F' then 'https://f.example/privacy' else 'https://g.example/pri vacy' end
  from clients;
insert into payment_settings (client_id, logo_url) select id, 'https://cdn.example/f.png' from clients where name = 'F';
insert into client_business_hours (client_id, weekday, opens, closes)
  select c.id, v.d, v.o::time, v.c::time from clients c, (values (2, '13:00', '17:00'), (1, '09:00', '17:00'), (2, '09:00', '12:00')) v (d, o, c)
  where c.name = 'F';
insert into contacts (client_id, first_name, last_name, email)
  select c.id, v.f, 'Test', lower(v.f) || '@example.test' from clients c
  join (values ('F', 'Dee'), ('F', 'Ann'), ('F', 'Ida'), ('F', 'Eve'), ('F', 'Sam'), ('F', 'Pia'), ('G', 'Gil')) v (c, f) on v.c = c.name;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, owner_user_id, custom)
  select k.client_id, p.id, s.id, k.id, k.first_name || '-file', '11111111-1111-1111-1111-111111111111',
         case k.first_name when 'Dee' then '{"funded_on": "2026-11-20", "monthly_revenue_stated": 4200000}'::jsonb else '{}' end
  from contacts k join pipelines p on p.client_id = k.client_id join pipeline_stages s on s.pipeline_id = p.id and s.key = 'docs_needed';
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at, source, revoked_at)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('own-' || k.first_name, 'UTF8')), now() + interval '14 days',
         now() - case k.first_name when 'Eve' then interval '15 days' else interval '0' end, 'online_application',
         case k.first_name when 'Ida' then now() end
  from opportunities o join contacts k on k.id = o.contact_id;
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at, source)
  select o.client_id, o.contact_id, o.id, sha256(convert_to(v.h, 'UTF8')), now() + interval '14 days', now(), 'staff'
  from opportunities o join (values ('Dee-file', 'own-Dee2'), ('Pia-file', 'own-Pia2')) v (n, h) on v.n = o.name;
insert into document_requests (client_id, link_id, kind, position)
  select client_id, id, 'application', 1 from document_links where token_hash = sha256('own-Pia'::bytea);
update opportunities set contact_id = (select id from contacts where first_name = 'Ann') where name = 'Sam-file';

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from clients where name = 'G') as g,
       (select id from contacts where first_name = 'Dee') as dee, (select id from contacts where first_name = 'Ann') as ann,
       (select id from opportunities where name = 'Dee-file') as dee_deal,
       (select id from document_links where token_hash = sha256('own-Dee'::bytea)) as dee_link,
       (select id from document_links where token_hash = sha256('own-Dee2'::bytea)) as dee2_link,
       (select id from contacts where first_name = 'Pia') as pia;
grant select on fx to service_role;

insert into private.funding_intake_held_consents (client_id, contact_id, link_id, channel, purpose, evidence, created_at)
  select l.client_id, l.contact_id, l.id, v.ch, v.pu, 'online application form v1, text sha256 abc, ip 198.51.100.7, browser Secret-UA', now() - v.ago
  from document_links l
  join (values ('own-Dee', 'sms', 'transactional', interval '2 hours'), ('own-Dee', 'email', 'marketing', interval '3 hours'),
               ('own-Dee', 'voice', 'marketing', interval '3 hours'), ('own-Dee2', 'email', 'marketing', interval '1 hour'),
               ('own-Ann', 'sms', 'transactional', interval '1 hour'), ('own-Ida', 'sms', 'transactional', interval '1 hour'),
               ('own-Eve', 'sms', 'transactional', interval '1 hour'), ('own-Pia', 'email', 'marketing', interval '1 hour'),
               ('own-Pia', 'voice', 'marketing', interval '1 hour')) v (h, ch, pu, ago)
    on l.token_hash = sha256(convert_to(v.h, 'UTF8'))
  order by v.ago desc, v.ch;
-- M1: a row on Dee's link that is Ann's (the link's contact is Dee), held before any of Dee's, of a channel Ann has no consent row for
insert into private.funding_intake_held_consents (client_id, contact_id, link_id, channel, purpose, evidence, created_at)
  select f, ann, dee_link, 'voice', 'marketing', 'online application form v1', now() - interval '4 hours' from fx;
-- Dee's email marketing and texts granted before she ticked the boxes (an older row does not drop a box), and a text consent Ann gave
insert into consents (client_id, contact_id, channel, purpose, status, source, evidence, captured_at)
  select f, dee, v.ch, v.pu, 'granted', 'staff', 'staff note', now() - v.ago
  from fx, (values ('email', 'marketing', interval '5 hours'), ('sms', 'transactional', interval '1 day')) v (ch, pu, ago);
insert into consents (client_id, contact_id, channel, purpose, status, source, evidence, captured_at)
  select f, ann, v.ch, v.pu, v.st, 'staff', 'staff note', now() - v.ago
  from fx, (values ('sms', 'transactional', 'granted', interval '10 minutes'), ('email', 'marketing', 'revoked', interval '1 hour')) v (ch, pu, st, ago);

create function pg_temp.h(p text) returns bytea language sql immutable as $$ select sha256(convert_to(p, 'UTF8')) $$;
create function pg_temp.held(p_link text, p_client bigint default null) returns text language sql as $$
  select string_agg(channel || ':' || purpose, ',' order by n) from public.link_held_boxes(coalesce(p_client, (select f from fx)), pg_temp.h(p_link))
  with ordinality as b (channel, purpose, since, n)
$$;
create function pg_temp.view(p_link text, p_client bigint default null) returns jsonb language sql as $$
  select public.link_portal_view(coalesce(p_client, (select f from fx)), pg_temp.h(p_link))
$$;
grant execute on all functions in schema pg_temp to service_role;

-- ---------------------------------------------------------------- the grants and the definers' form

select is((select string_agg(f || ':' || r, ',' order by f, r)
           from unnest(array['public.link_held_boxes(bigint, bytea)', 'public.link_portal_view(bigint, bytea)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute') <> (r = 'service_role')),
  null, 'the two reads are the service role''s only (never anon or a member)');
select is((select string_agg(p.oid::regprocedure::text, ', ') from pg_proc p
           where p.proname in ('link_held_boxes', 'link_portal_view') and not (p.prosecdef and p.proconfig = array['search_path=""'] and p.provolatile = 's')),
  null, 'each is a stable definer with an empty search_path');
select is((select string_agg(p.oid::regprocedure::text || ':' || r, ', ') from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
           where p.pronamespace = 'private'::regnamespace and p.proname = 'link_lender_name' and has_function_privilege(r, p.oid, 'execute')),
  null, 'the lender-name helper is no API role''s');
select is(pg_get_function_result('public.link_held_boxes(bigint, bytea)'::regprocedure), 'TABLE(channel text, purpose text, since timestamp with time zone)',
  'the held boxes are channel, purpose and since: no evidence column, no id');

-- ---------------------------------------------------------------- (a) the held boxes

set local role service_role;
select is(pg_temp.held('own-Dee'), 'email:marketing,voice:marketing,sms:transactional', 'the link contact''s held boxes, oldest first (M1: not Ann''s row on this link)');
select is((select array_agg(since order by n) from public.link_held_boxes((select f from fx), pg_temp.h('own-Dee')) with ordinality as b (channel, purpose, since, n)),
  array[now() - interval '3 hours', now() - interval '3 hours', now() - interval '2 hours'],
  'since is when each box was held');
select is(pg_temp.held('own-Dee2'), 'email:marketing', 'another link of the same deal and contact reads only its own row');
select is(pg_temp.held('own-Ann'), null, 'a held box with a newer consent row (Ann''s texts, given after) is left out');
select is(pg_temp.held('own-Ida'), null, 'a turned-off link reads nothing');
select is(pg_temp.held('own-Eve'), null, 'an expired link reads nothing');
select is(pg_temp.held('own-Dee', (select g from fx)), null, 'another client''s id with this token reads nothing');
select is(pg_temp.held('never-issued'), null, 'a hash never issued reads nothing');
select is((select count(*)::int from public.link_held_boxes((select f from fx), pg_temp.h('own-Dee')) b
           where row_to_json(b)::text ~ 'Secret-UA|198\.51|sha256'), 0, 'no evidence text in any row');
reset role;
set local role service_role;
select is(pg_temp.view('own-Dee') -> 'consents' -> 'texts', jsonb_build_object('status', 'granted', 'since', now() - interval '1 day'),
  '(j) M1: texts on record are Dee''s own (Ann''s newer text consent is hers)');
reset role;
-- R2-m2: Dee unticks texts through the preferences save (a revoked row, now): the box leaves her list, the others stay
set local role service_role;
select lives_ok($$select public.link_preferences_set((select f from fx), pg_temp.h('own-Dee'), true, false)$$, 'the preferences save writes the revoked row');
select is(pg_temp.held('own-Dee'), 'email:marketing,voice:marketing',
  'the unticked box is left out; a yes to other funding options leaves the calls box held (fix round 1, I1), and email marketing (granted before it was held) stays');
reset role;

-- ---------------------------------------------------------------- dead links read nothing

set local role service_role;
select is(pg_temp.view('own-Ida'), null, 'the file view of a turned-off link is null');
select is(pg_temp.view('own-Eve'), null, 'of an expired link too');
select is(pg_temp.view('own-Dee', (select g from fx)), null, 'and of this token under another client');
select is(pg_temp.view('never-issued'), null, 'and of a hash never issued');

-- ---------------------------------------------------------------- (j), (f): pack, consents on record, the header and the specialist card

select is((select array_agg(k order by k) from jsonb_object_keys(pg_temp.view('own-Dee')) k),
  array['applications', 'consents', 'fee_terms', 'file', 'held', 'items', 'logo_url', 'offer_fees', 'offer_terms', 'owner', 'pack', 'privacy_url', 'signed', 'specialist', 'statements'],
  'the view''s keys, and nothing else (F1-2g: held; F1-2h, C470: statements; F1-2j, C477: offer_fees, fee_terms; F2-2a: offer_terms; F2-C2: owner)');
select is(pg_temp.view('own-Dee') ->> 'pack', 'funding', '(j) the client''s pack');
select is(pg_temp.view('own-Dee') -> 'consents' -> 'texts' ->> 'status', 'revoked', '(j) texts on record: the newest row, revoked by the save above');
select is((pg_temp.view('own-Dee') -> 'consents' -> 'email_marketing') - 'since', '{"status": "granted"}', '(j) email marketing on record, Dee''s (M1: not Ann''s newer no)');
select is((pg_temp.view('own-Dee') -> 'consents' -> 'email_marketing' ->> 'since')::timestamptz, now() - interval '5 hours', '... since it was captured');
select is(pg_temp.view('own-Dee') -> 'specialist',
  '{"name": "Maya Torres", "phone": "+14075550100", "email": "f@desk.example",
    "hours": [{"weekday": 1, "opens": "09:00", "closes": "17:00"}, {"weekday": 2, "opens": "09:00", "closes": "12:00"}, {"weekday": 2, "opens": "13:00", "closes": "17:00"}]}',
  '(f) the deal owner''s name, the broker phone and email, the business hours in order');
select is(pg_temp.view('own-Dee') ->> 'logo_url', 'https://cdn.example/f.png', '(f) the logo as /b/ shows it');
select is(pg_temp.view('own-Dee') ->> 'privacy_url', 'https://f.example/privacy', '(f) the privacy policy link');
select is((select (v -> 'specialist' -> 'hours')::text || ':' || coalesce(v ->> 'privacy_url', 'none') || ':' || coalesce(v ->> 'logo_url', 'none')
           from pg_temp.view('own-Gil', (select g from fx)) v), '[]:none:none', '(f) no hours: an empty list; a privacy link with a space and no logo are not shown');
select is((select jsonb_build_object('file', v -> 'file', 'name', v -> 'specialist' -> 'name') from pg_temp.view('own-Sam') v), '{"file": null, "name": null}',
  'a deal moved to another contact gives no file and no specialist name');
reset role;

-- ---------------------------------------------------------------- (e) the route's facts, before the lender hub and grants

insert into lenders (client_id, name, class, status)
  select f, v.n, v.c, 'active' from fx, (values ('Bayview Revenue Partners', 'revenue_based'), ('Harbor Capital', 'term'), ('Quiet Lender', 'mca')) v (n, c);
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select l.client_id, (select dee_deal from fx), l.id, 'Term loan', v.st, now() - v.sent, '{}'
  from lenders l join (values ('Bayview Revenue Partners', 'stips_requested', interval '4 days'), ('Harbor Capital', 'accepted', interval '3 days'),
                              ('Quiet Lender', 'packaged', null)) v (n, st, sent) on v.n = l.name;
insert into submission_stips (client_id, submission_id, title, due_on, status)
  select s.client_id, s.id, 'Voided business check', '2026-11-27', 'asked_of_client' from submissions s join lenders l on l.id = s.lender_id
  where l.name = 'Bayview Revenue Partners';
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select f, 'privacy_notice', 'Privacy notice', v.b, sha256(convert_to(v.b, 'UTF8')), '11111111-1111-1111-1111-111111111111'
  from fx, (values ('Privacy v1'), ('Privacy v2')) v (b);
insert into authorizations (client_id, contact_id, opportunity_id, kind, text_id, text_sha256, status, scope, captured_at)
  select f, dee, dee_deal, 'privacy_notice', t.id, t.body_sha256, 'granted', '{}', now() - interval '6 days'
  from fx join authorization_texts t on t.client_id = fx.f and t.body = 'Privacy v2';
insert into document_requests (client_id, link_id, kind, position, title, class, item_key, status, stip_id, authorization_kind, text_id, authorization_id, updated_at)
  select f, dee_link, v.k, v.pos, v.t, v.c, v.key, v.st,
         case when v.k = 'stip' then (select id from submission_stips) end,
         case when v.k = 'authorization' then 'privacy_notice' end,
         case when v.k = 'authorization' then (select id from authorization_texts where body = 'Privacy v2') end,
         case when v.k = 'authorization' then (select id from authorizations where kind = 'privacy_notice') end,
         now() - interval '2 days'
  from fx, (values ('document', 1, 'Bank statements', 'bank_statement', 'bank_statements', 'accepted'),
                   ('stip', 2, 'Voided business check', 'business_document', 'voided_check', 'needed'),
                   ('authorization', 3, null, null, null, 'done'),
                   ('application', 4, null, null, null, 'needed')) v (k, pos, t, c, key, st);
-- M1: Ann's own privacy notice, and a done request on Dee's link that points at it
insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope, captured_at)
  select f, ann, 'privacy_notice', t.id, t.body_sha256, 'granted', '{}', now() - interval '5 days'
  from fx join authorization_texts t on t.client_id = fx.f and t.body = 'Privacy v2';
insert into document_requests (client_id, link_id, kind, position, status, authorization_kind, text_id, authorization_id, updated_at)
  select f, dee_link, 'authorization', 5, 'done', 'privacy_notice', (select id from authorization_texts where body = 'Privacy v2'),
         (select id from authorizations where kind = 'privacy_notice' and contact_id = ann), now() - interval '2 days'
  from fx;
update client_plans set internal = false where client_id = (select f from fx);

set local role service_role;
select is((pg_temp.view('own-Dee') -> 'file') - 'stage_order',
  '{"pipeline": "business_funding", "stage": {"key": "docs_needed", "kind": "open"}, "status": "open", "accepted": false,
    "accepted_lender": null, "sent": 0, "first_sent_at": null, "signed_at": null, "items_accepted_at": null, "funded_on": "2026-11-20"}',
  '(e) without the lender hub on the plan: no submission facts (as the offers, PL17)');
select is(pg_temp.view('own-Dee') -> 'file' -> 'stage_order',
  '[{"key": "new_application", "kind": "open"}, {"key": "docs_needed", "kind": "open"}, {"key": "our_check", "kind": "open"},
    {"key": "funded", "kind": "won"}, {"key": "did_not_finish", "kind": "lost"}]', '(e) the pipeline''s stages in order, for fileStagePhase');
select is(pg_temp.view('own-Dee') -> 'items' -> 1, '{"request_id": null, "item_key": "voided_check", "due_on": "2026-11-27", "lender": null, "from_lender": true}'::jsonb
                                                    || jsonb_build_object('request_id', (select id from document_requests where kind = 'stip')),
  '(g) without the hub the stip''s lender is not named');
reset role;
update client_plans set internal = true where client_id = (select f from fx);

set local role service_role;
select is((select (v -> 'file' -> 'sent')::text || ':' || (v -> 'file' ->> 'accepted') || ':' || ((v -> 'file' ->> 'first_sent_at')::timestamptz = now() - interval '4 days')
           from pg_temp.view('own-Dee') v),
  '2:true:true', '(e) with the hub: 2 sent (the packaged one is not), one accepted, the first sent 4 days ago');
select is(pg_temp.view('own-Dee') -> 'items',
  jsonb_build_array(
    jsonb_build_object('request_id', (select id from document_requests where kind = 'document'), 'item_key', 'bank_statements', 'due_on', null, 'lender', null, 'from_lender', false),
    jsonb_build_object('request_id', (select id from document_requests where kind = 'stip'), 'item_key', 'voided_check', 'due_on', '2026-11-27', 'lender', null, 'from_lender', true)),
  '(g) each item with its key and due date; Trifecta''s names no lender, and Bayview is not named before Dee authorized it (Ann''s grant is hers)');
select is(pg_temp.view('own-Dee') -> 'file' -> 'accepted_lender', 'null', '(e) nor the accepted submission''s lender');
select is(pg_temp.view('own-Dee') -> 'signed',
  jsonb_build_array(jsonb_build_object('request_id', (select id from document_requests where kind = 'authorization' and position = 3), 'version', 2,
                                       'agreed_at', (select captured_at from authorizations where kind = 'privacy_notice' and contact_id = (select dee from fx)),
                                       'stopped_at', null)),
  '(h) each permission given on the link: its agreed date and text version (M1: not a request pointing at Ann''s grant); C440: in force, so not stopped');
select is(pg_temp.view('own-Dee') -> 'file' -> 'items_accepted_at', 'null', '(e) items not all accepted: no date');
reset role;

-- ---------------------------------------------------------------- (g), (e) the lender-name rule: only once Dee authorized that lender

insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select f, 'data_sharing', 'Sharing', 'Sharing v1', sha256('Sharing v1'::bytea), '11111111-1111-1111-1111-111111111111' from fx;
create function pg_temp.share(p_contact bigint, p_scope jsonb, p_ago interval) returns void language sql as $$
  insert into public.authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope, captured_at)
  select t.client_id, p_contact, 'data_sharing', t.id, t.body_sha256, 'granted', p_scope, now() - p_ago
  from public.authorization_texts t where t.kind = 'data_sharing'
$$;
select pg_temp.share(ann, jsonb_build_object('lender_classes', jsonb_build_array('Revenue-based financing providers'), 'lender_ids',
                     jsonb_build_array((select id from lenders where name = 'Bayview Revenue Partners')), 'lender_names', '["Bayview Revenue Partners"]'), '1 hour')
from fx;
create function pg_temp.names() returns text language sql as $$
  select coalesce(v -> 'items' -> 1 ->> 'lender', '-') || ' | ' || coalesce(v -> 'file' ->> 'accepted_lender', '-') from pg_temp.view('own-Dee') v
$$;
grant execute on all functions in schema pg_temp to service_role;

set local role service_role;
select is(pg_temp.names(), '- | -', 'another contact''s grant naming Bayview names it to no one else');
reset role;
select pg_temp.share(dee, '{"lender_classes": ["Term loan lenders"]}', '50 minutes') from fx;
set local role service_role;
select is(pg_temp.names(), '- | Harbor Capital', 'a class grant (Term loan lenders) names Harbor, the accepted lender, and not Bayview');
reset role;
select pg_temp.share(dee, '{"lender_classes": ["Banks and SBA lenders"], "lender_names": ["Bayview Revenue Partners"]}', '40 minutes') from fx;
set local role service_role;
select is(pg_temp.names(), 'Bayview Revenue Partners | Harbor Capital', 'a grant naming Bayview (no ids) names it on its stip');
reset role;
insert into authorizations (client_id, contact_id, kind, status, revokes_id, scope, captured_at)
  select f, dee, 'data_sharing', 'revoked', (select max(id) from authorizations where kind = 'data_sharing'), '{}', now() - interval '30 minutes' from fx;
set local role service_role;
select is(pg_temp.names(), '- | -', 'after Stop sharing with lenders (a revocation) no lender is named again');
reset role;
select pg_temp.share(dee, jsonb_build_object('lender_classes', '["Banks and SBA lenders"]'::jsonb, 'lender_ids',
                     jsonb_build_array((select id from lenders where name = 'Bayview Revenue Partners')), 'lender_names', '["Bayview Revenue Partners"]'), '20 minutes')
from fx;
set local role service_role;
select is(pg_temp.names(), 'Bayview Revenue Partners | -', 'a new grant naming Bayview by id names it; Harbor''s class grant stays revoked');
reset role;

-- ---------------------------------------------------------------- (e), (h) the application signed, every item accepted

insert into vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, dee, dee_deal, 'contract', 'contract-1.pdf', 'application/pdf', 1000, 'stored', 'signing', f || '/' || gen_random_uuid() from fx;
insert into signing_requests (client_id, contact_id, opportunity_id, title, source, original_document_id, original_sha256, page_count, status, purpose)
  select f, dee, dee_deal, 'Business funding application', 'text', d.id, sha256('a'::bytea), 2, v.st, 'funding_application'
  from fx, vault_documents d, (values ('sent'), ('sent')) v (st);
insert into signing_signers (client_id, request_id, position, contact_id, name, email, status, signed_name, method, signed_at)
  select r.client_id, r.id, 1, r.contact_id, 'Dee Test', 'dee@example.test', 'signed', 'Dee Test', 'typed', now() - interval '6 days'
  from signing_requests r where r.id = (select min(id) from signing_requests);
update signing_requests set status = 'signed', signed_at = now() - interval '6 days', signed_document_id = original_document_id, signed_sha256 = sha256('s'::bytea)
  where id = (select min(id) from signing_requests);
update document_requests set status = 'accepted' where kind = 'stip';

set local role service_role;
select is((pg_temp.view('own-Dee') -> 'file' ->> 'signed_at')::timestamptz, now() - interval '6 days', '(e, h) the application''s signed date, from its signed request');
select is((select (v -> 'file' ->> 'items_accepted_at')::timestamptz from pg_temp.view('own-Dee') v),
  (select max(updated_at) from document_requests where kind in ('document', 'stip', 'authorization')), '(e) every item accepted: the date the last one was');
select is((pg_temp.view('own-Dee') -> 'file' ->> 'items_accepted_at')::timestamptz, now(), '... which is the stip accepted just now, not the statements 2 days ago');
select is(pg_temp.view('own-Dee2') -> 'items', '[]', 'another link of the deal shows none of this link''s items');
select is(pg_temp.view('own-Dee2') -> 'signed', '[]', '... and none of its permissions');
reset role;
update opportunities set custom = custom || '{"funded_on": "Nov 20"}' where id = (select dee_deal from fx);
set local role service_role;
select is(pg_temp.view('own-Dee') -> 'file' -> 'funded_on', 'null', '(e) a funded_on that is not a date is not shown');
select is((select count(*)::int from jsonb_path_query(pg_temp.view('own-Dee'), 'strict $.**') j
           where j #>> '{}' ~ 'Secret-UA|198\.51|staff note|4200000|@example\.test'), 0,
  'nothing of the evidence, staff notes, the deal''s figures, the owner''s sign-in or a contact''s email');
reset role;

-- ---------------------------------------------------------------- fix round 1 (I1): a no to other funding options covers the calls box held

-- Pia's step 1 box held email and voice marketing. A no saved through a link that holds no box of hers writes no calls row.
set local role service_role;
select lives_ok($$select public.link_preferences_set((select f from fx), pg_temp.h('own-Pia2'), false, true)$$, 'Pia says no on her second link');
reset role;
select is((select string_agg(channel || ':' || status, ',' order by channel) from consents where contact_id = (select pia from fx) and purpose = 'marketing'),
  'email:revoked', 'I1: the calls row is written only from the link that holds the calls box');
set local role service_role;
select is(pg_temp.held('own-Pia'), 'voice:marketing', '... so her calls box is still held there');
select lives_ok($$select public.link_preferences_set((select f from fx), pg_temp.h('own-Pia'), false, true)$$, 'then she says no on the link that holds it');
select is(pg_temp.held('own-Pia'), null, 'I1: her no takes the calls box off the list as well');
select lives_ok($q$select public.link_application_answers((select f from fx), pg_temp.h('own-Pia'), 2, '{"legal_name": "Pia Shop LLC", "entity_type": "LLC",
  "industry": "Bakery", "state": "FL", "started": "2023-09", "monthly_sales_cents": 4200000, "has_advances": false, "business_street": "1 Main St", "business_city": "Miami", "business_zip": "33101", "incorporation_state": "FL", "annual_sales_cents": 50400000, "property_type": "Neither", "seasonal": false, "credit_range": "700-749", "owners": []}')$q$,
  'she posts step 2');
reset role;
select is((select string_agg(channel || ':' || status || ':' || source, ',' order by channel, id) from consents where contact_id = (select pia from fx) and purpose = 'marketing'),
  'email:revoked:portal,voice:revoked:portal', 'I1: step 2 confirms no marketing calls: her no stands for both channels the box held');
-- Ann holds no calls box: her no writes no calls row
set local role service_role;
select lives_ok($$select public.link_preferences_set((select f from fx), pg_temp.h('own-Ann'), false, true)$$, 'Ann, with no calls box held, says no');
reset role;
select is((select count(*)::int from consents where contact_id = (select ann from fx) and channel = 'voice'), 0, 'I1: a contact with no calls box held gets no calls row');

-- ---------------------------------------------------------------- C440 (release condition): a permission stopped since it was given

-- Dee agrees to the privacy notice again elsewhere (15 minutes ago) and withdraws that newer grant (10 minutes ago): by authorization_in_force's
-- rule a revocation withdraws every earlier grant of its kind too, so the one on her link stops then. A later revocation naming the link's
-- grant itself (5 minutes ago) does not move the date: the first one stopped it. The card stays under What you signed, "Stopped on {date}".
insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope, captured_at)
  select f, dee, 'privacy_notice', t.id, t.body_sha256, 'granted', '{}', now() - interval '15 minutes'
  from fx join authorization_texts t on t.client_id = fx.f and t.body = 'Privacy v2';
insert into authorizations (client_id, contact_id, kind, status, revokes_id, scope, captured_at)
  select f, dee, 'privacy_notice', 'revoked', (select max(id) from authorizations where kind = 'privacy_notice' and contact_id = dee and status = 'granted'), '{}',
         now() - interval '10 minutes'
  from fx;
set local role service_role;
select is((pg_temp.view('own-Dee') -> 'signed' -> 0 ->> 'stopped_at')::timestamptz, now() - interval '10 minutes',
  'C440: a granted then revoked permission carries the date it stopped (here by a later revocation of its kind)');
reset role;
insert into authorizations (client_id, contact_id, kind, status, revokes_id, scope, captured_at)
  select f, dee, 'privacy_notice', 'revoked', (select min(id) from authorizations where kind = 'privacy_notice' and contact_id = dee and status = 'granted'), '{}',
         now() - interval '5 minutes'
  from fx;
set local role service_role;
select is((select array[(v -> 'signed' -> 0 ->> 'stopped_at')::timestamptz, (v -> 'signed' -> 0 ->> 'agreed_at')::timestamptz]
           from pg_temp.view('own-Dee') v),
  array[now() - interval '10 minutes', now() - interval '6 days'],
  'C440: the first revocation that withdrew it, not a later one naming it; the agreed date stays');
reset role;

-- ---------------------------------------------------------------- C442: a stip leaves the link when its submission ends

-- Every item on Dee's link is accepted by now. Quiet Lender (packaged) asks for a bank letter on her link: it is asked, and the items are no
-- longer all accepted. Quiet declines: no lender waits for the letter, so it leaves the link, and the items are all accepted again. Then
-- Bayview asks for a tax return, and Harbor funds the file: Bayview's conditions (its accepted voided check and the tax return) leave too.
insert into submission_stips (client_id, submission_id, title, status)
  select s.client_id, s.id, v.t, 'asked_of_client' from submissions s join lenders l on l.id = s.lender_id
  join (values ('Quiet Lender', 'A bank letter'), ('Bayview Revenue Partners', 'Last tax return')) v (n, t) on v.n = l.name;
insert into document_requests (client_id, link_id, kind, position, title, class, item_key, status, stip_id)
  select f, dee_link, 'stip', v.pos, v.t, 'business_document', v.key, 'needed', (select id from submission_stips where title = v.t)
  from fx, (values (6, 'A bank letter', 'other'), (7, 'Last tax return', 'tax_return')) v (pos, t, key);
update document_requests set status = 'accepted' where title = 'Last tax return';
create function pg_temp.asked() returns text language sql as $$
  select string_agg(q.title, ', ' order by q.position) || ' | ' || coalesce(v -> 'file' ->> 'items_accepted_at', 'not all accepted')
  from pg_temp.view('own-Dee') v, jsonb_array_elements(v -> 'items') i join public.document_requests q on q.id = (i ->> 'request_id')::bigint
  group by v
$$;
grant execute on function pg_temp.asked() to service_role;
set local role service_role;
select is(split_part(pg_temp.asked(), ' | ', 1) || ' | ' || (split_part(pg_temp.asked(), ' | ', 2) = 'not all accepted'),
  'Bank statements, Voided business check, A bank letter, Last tax return | true', 'C442: a stip of a live submission is asked on the link');
reset role;
update submissions set status = 'declined', decline_code = 'credit', submitted_at = now() - interval '1 day'
  from lenders l where l.id = submissions.lender_id and l.name = 'Quiet Lender';
set local role service_role;
select is(split_part(pg_temp.asked(), ' | ', 1) || ' | ' || (split_part(pg_temp.asked(), ' | ', 2) = 'not all accepted'),
  'Bank statements, Voided business check, Last tax return | false', 'C442: once its submission is declined the stip leaves the link, and the rest are all accepted');
reset role;
set local session_replication_role = replica; -- Mark funded's own path is not under test here
update submissions set status = 'funded' from lenders l where l.id = submissions.lender_id and l.name = 'Harbor Capital';
set local session_replication_role = origin;
set local role service_role;
select is(split_part(pg_temp.asked(), ' | ', 1), 'Bank statements', 'C442: once another lender funds the file, the other lenders'' stips leave the link too');
reset role;

select * from finish();
rollback;
