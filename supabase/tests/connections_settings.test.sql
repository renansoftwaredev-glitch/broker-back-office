begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(27);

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

-- The Connections settings page's database side (engine Task 15). Fixtures (superuser; rolled back at the end):
-- S = staff of agency 1, assigned to A   D = admin of agency 1. Client A back-dated one day (EF10).
insert into auth.users (id) values ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a,
    (values ('44444444-4444-4444-4444-444444444444', 'staff'), ('55555555-5555-5555-5555-555555555555', 'admin')) v (u, r);
insert into clients (agency_id, name, created_at) select id, 'A', now() - interval '1 day' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;

create temp table fx as select (select id from clients where name = 'A') as a, null::bigint as e_in, null::bigint as e_out, null::bigint as audits;
grant select on fx to authenticated, service_role;

-- ---------------------------------------------------------------- create takes the lead flag and an outbound endpoint's values (carry 3)

set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
update fx set e_in = (select m.id from webhook_endpoint_create(fx.a, 'in', 'Orders', null, 'generic', false) m);
update fx set e_out = (select m.id from webhook_endpoint_create(fx.a, 'out', 'Zap', 'https://hooks.example.com/catch/1/abc', null, true,
                                                                array['contact.email', 'contact.first_name']) m);
select is((select array_agg(direction || ':' || lead_source || ':' || field_list::text order by id) from webhook_endpoints),
  array['in:false:{}', 'out:true:{contact.email,contact.first_name}'], 'an endpoint is made with its lead flag and an outbound one with its values to send');
select is((select count(*) from audit_log where action = 'webhook.updated'), 0::bigint, 'making an endpoint writes no webhook.updated row (its secret name is set once)');

-- ---------------------------------------------------------------- owners and admins edit the lead flag and the auth mode

set local role authenticated;
select lives_ok($$update webhook_endpoints set lead_source = true, auth_mode = 'payload_key', payload_key_path = 'secret' where id = (select e_in from fx)$$,
  'an admin sets the lead flag and the auth mode');
select throws_ok($$update webhook_endpoints set auth_mode = 'header_key', header_name = null where id = (select e_in from fx)$$, '23514', null,
  'a header-key endpoint names its header');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
update webhook_endpoints set lead_source = false, auth_mode = 'standard' where id = (select e_in from fx);
reset role;
select is((select lead_source || ' ' || auth_mode from webhook_endpoints where id = (select e_in from fx)), 'true payload_key', 'staff change neither');

-- ---------------------------------------------------------------- every edit audited by column name, never a value (carry 7)

select is((select array[object_id, after::text, actor_user_id::text] from audit_log where action = 'webhook.updated' order by id desc limit 1),
  array[(select e_in from fx)::text, '{"changed": ["auth_mode", "lead_source", "payload_key_path"]}', '55555555-5555-5555-5555-555555555555'],
  'an edit is audited with the endpoint id, the names of the columns that changed and the admin');
set local role authenticated;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
update webhook_endpoints set url = 'https://evil.example.net/steal?token=s3cret' where id = (select e_out from fx);
reset role;
select is((select array[object_id, coalesce(before::text, 'none'), after::text] from audit_log where action = 'webhook.updated' order by id desc limit 1),
  array[(select e_out from fx)::text, 'none', '{"changed": ["url"]}'], 'a new outbound URL is audited as the fact of the change');
select ok(not exists (select 1 from audit_log where coalesce(before::text, '') || coalesce(after::text, '') ~ 'example|s3cret|token'),
  'no audit row holds a URL, a host or a query');

-- ---------------------------------------------------------------- the outbound URL is for owners and admins (EN59)

set local role authenticated;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select throws_ok($$select url from webhook_endpoints$$, '42501', null, 'staff cannot read an outbound URL');
select is((select url_domain from webhook_endpoints where id = (select e_out from fx)), 'example.net', '... they read its domain only (EN60)');
select throws_ok($$select * from webhook_endpoint_urls((select a from fx))$$, 'CR007', null, '... and cannot read the URLs through the owners'' function');
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal1"}';
select throws_ok($$select * from webhook_endpoint_urls((select a from fx))$$, '42501', null, 'an admin without MFA cannot either');
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
select throws_ok($$select url from webhook_endpoints$$, '42501', null, 'no member reads the column itself');
select is((select array_agg(id || ' ' || url) from webhook_endpoint_urls((select a from fx))),
  array[(select e_out from fx) || ' https://evil.example.net/steal?token=s3cret'], 'an admin with MFA reads the outbound URLs through webhook_endpoint_urls');
-- rotating a secret changes no column of the endpoint, so it writes webhook.rotated and no webhook.updated row
select lives_ok($$select webhook_endpoint_rotate((select e_out from fx))$$, 'an admin rotates a secret');
reset role;
select is((select string_agg(action, ' ' order by id) from audit_log where action in ('webhook.updated', 'webhook.rotated')),
  'webhook.updated webhook.updated webhook.rotated', '... which writes webhook.rotated and no webhook.updated row');
-- EN60: a tool that puts its token in the host name (xxxx.m.pipedream.net) shows members the last two labels only
update webhook_endpoints set url = 'https://abc123.m.pipedream.net/hook' where id = (select e_out from fx);
select is((select url_domain from webhook_endpoints where id = (select e_out from fx)), 'pipedream.net', 'a host name that holds a token is cut to its domain');

-- ---------------------------------------------------------------- a delivery's status line is not an edit (carry 6)

update webhook_endpoints set updated_at = now() - interval '1 hour';
select is((select count(*) from webhook_endpoints where updated_at = now() - interval '1 hour'), 2::bigint, '(both back-dated; a change of updated_at alone moves nothing)');
update fx set audits = (select count(*) from audit_log);
set local role service_role;
update webhook_endpoints set last_delivery_at = now(), last_status = 401 where id = (select e_in from fx);
update webhook_endpoints set last_delivery_at = now(), last_status = 0 where id = (select e_out from fx);
reset role;
select is((select count(*) from webhook_endpoints where updated_at = now() - interval '1 hour' and last_status is not null), 2::bigint,
  'a delivery''s time and status leave updated_at alone');
select is((select count(*) from audit_log), (select audits from fx), '... and write no audit row');
set local role authenticated;
update webhook_endpoints set name = 'Orders (new)' where id = (select e_in from fx);
reset role;
select is((select updated_at = now() from webhook_endpoints where id = (select e_in from fx)), true, 'an edit moves updated_at');

select is((select array_agg(p.proname || ':' || p.prosecdef || ':' || pg_get_userbyid(p.proowner) || ':' || coalesce(p.proconfig @> array['search_path=""'], false) || ':'
                            || (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
                                or has_function_privilege('service_role', p.oid, 'execute')))
           from pg_trigger t join pg_proc p on p.oid = t.tgfoid where t.tgrelid = 'public.webhook_endpoints'::regclass and t.tgname = 'webhook_endpoint_updated'),
  array['webhook_endpoint_updated:true:postgres:true:false'], 'the edit audit is a postgres-owned definer no API role calls');

-- ---------------------------------------------------------------- booking and review links (carry 2)

select lives_ok($$update clients set booking_url = 'https://cal.example.com/acme/visit', review_url = 'https://g.page/r/acme/review' where id = (select a from fx)$$,
  'an https link with no spaces is taken');
select throws_ok($$update clients set booking_url = 'https://cal.example.com/acme visit' where id = (select a from fx)$$, '23514', null,
  'a booking link with a space is refused (it is copied into texts verbatim)');
select throws_ok($$update clients set review_url = 'https://' || repeat('a', 2041) where id = (select a from fx)$$, '23514', null,
  'a review link over 2,048 characters is refused');
select throws_ok($$update clients set review_url = 'http://g.page/r/acme' where id = (select a from fx)$$, '23514', null, 'and so is one that is not https');

-- ---------------------------------------------------------------- what members see of an outbound address (EN60, fix round 3)

-- every shape at once, as rows only the superuser writes here (rolled back): a trailing dot never shows the whole host, IPs and one-label
-- hosts show as before, and an address the patterns cannot read shows nothing
insert into webhook_endpoints (client_id, direction, name, url)
select fx.a, 'out', 'probe ' || u.n, u.url
from fx, (values (1, 'https://tok3n.m.pipedream.net./hook'), (2, 'https://user:pw@tok.example.net.:443/x?y=1'), (3, 'https://localhost/x'),
                 (4, 'https://localhost./x'), (5, 'https://[::1]/x'), (6, 'https://10.0.0.1/x'), (7, 'https://a..b/x')) u (n, url);
select is((select array_agg(coalesce(url_domain, 'none') order by name) from webhook_endpoints where name like 'probe %'),
  array['pipedream.net', 'example.net', 'localhost', 'localhost', '[::1]', '0.1', 'none'],
  'a trailing dot still shows the domain only; IPs and one-label hosts as before; an unreadable host shows nothing');

select * from finish();
rollback;
