-- Grant intelligence Task 16, ruling T16-a: the content hash covers content only. backend, simpler_id and source_updated_at stay in
-- private.grant_opportunity_fields(), so a backend switch or a source's own update stamp still records its change rows, but they no longer
-- move content_hash, so setting the Simpler key does not void every requirement review by itself. data_origin stays in the hash (T13-n).
-- private.grant_opportunity_fields() and the upsert are unchanged.

create or replace function private.grant_opportunity_hash(r public.grant_opportunities) returns text
language sql stable set search_path = '' set timezone to 'UTC'
as $$
  select encode(sha256(convert_to((select jsonb_object_agg(x.f, to_jsonb(r) -> x.f)
                                   from (select f from unnest(private.grant_opportunity_fields() || array['data_origin']) f
                                         where f <> all (array['backend', 'simpler_id', 'source_updated_at'])) x)::text, 'UTF8')), 'hex');
$$;

revoke execute on function private.grant_opportunity_hash(public.grant_opportunities) from public, anon, authenticated, service_role;

-- Stored versions move to the new hash, with the reviews and rules that name them, so this migration voids nothing by itself.
create temp table grant_rehash on commit drop as
  select o.id, o.content_hash as old_hash, private.grant_opportunity_hash(o) as new_hash from public.grant_opportunities o;
update public.grant_requirement_reviews r set content_hash = h.new_hash
  from grant_rehash h where r.opportunity_id = h.id and r.content_hash = h.old_hash and h.old_hash <> h.new_hash;
update public.grant_requirements r set derived_from_hash = h.new_hash
  from grant_rehash h where r.opportunity_id = h.id and r.derived_from_hash = h.old_hash and h.old_hash <> h.new_hash;
update public.grant_opportunities o set content_hash = h.new_hash
  from grant_rehash h where o.id = h.id and o.content_hash = h.old_hash and h.old_hash <> h.new_hash;
