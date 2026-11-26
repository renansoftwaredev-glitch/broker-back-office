begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

-- Phase 5 bridges B4 and B6, fix round 6 (task-b456-fix-6-brief.md, ruling 4; review-fix5.md m-3; 20261125004900): public.grant_opportunities_seen marks
-- only the two sources that list (SAM.gov and the California portal), at most a page of ids (SAM.gov's 1,000; the portal's 100). Fixtures (superuser;
-- rolled back): one SAM.gov record, f6-s1.

insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
values ('sam_listings', 'f6-s1', 'live', 'https://api.sam.gov', 'Program f6-s1', 'https://sam.gov/fal/f6-s1/view', 'active', 'h-f6-s1');

set local role service_role;
select throws_ok($$select public.grant_opportunities_seen('grants_gov', array['f6-s1'], now())$$, '22023', null, 'another source''s key is refused');
select throws_ok($$select public.grant_opportunities_seen(null, array['f6-s1'], now())$$, '22023', null, 'and no key');
select throws_ok($$select public.grant_opportunities_seen('sam_listings', array(select 's' || n from generate_series(1, 1001) n), now())$$, '22023', null,
  'more than 1,000 ids is more than a page');
select lives_ok($$select public.grant_opportunities_seen('sam_listings', array(select 'f6-s' || n from generate_series(1, 1000) n), now());
                  select public.grant_opportunities_seen('ca_grants_portal', array['1'], now())$$, 'a page of each source is marked');
reset role;
select isnt((select source_seen_at from grant_opportunities where source_id = 'f6-s1'), null, 'the record on it is marked');

select * from finish();
rollback;
