begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 2: grant_jobs.kind gains the six Phase 3 kinds; an unknown kind is still refused (23514).
select lives_ok($$insert into public.grant_jobs (kind) values ('fetch_official_document')$$, 'fetch_official_document');
select lives_ok($$insert into public.grant_jobs (kind) values ('extract_section')$$, 'extract_section');
select lives_ok($$insert into public.grant_jobs (kind) values ('infer_profile')$$, 'infer_profile');
select lives_ok($$insert into public.grant_jobs (kind) values ('build_brief')$$, 'build_brief');
select lives_ok($$insert into public.grant_jobs (kind) values ('sync_awards')$$, 'sync_awards');
select lives_ok($$insert into public.grant_jobs (kind) values ('sync_ca_portal')$$, 'sync_ca_portal');
-- Phase 3 Task 49: and watch_page
select lives_ok($$insert into public.grant_jobs (kind) values ('watch_page')$$, 'watch_page');
select throws_ok($$insert into public.grant_jobs (kind) values ('no_such_kind')$$, '23514', null, 'an unknown kind is refused');

select * from finish();
rollback;
