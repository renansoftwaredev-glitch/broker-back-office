-- Grant intelligence Phase 3 Task 4, fix round 1 (review M1): grant_funder_upsert keeps the stored name and kind of a live funder when the
-- incoming row is not live (a mock's code that slugs to a seeded key, `Hhs` and `HHS`, never renames the seeded funder). Full body and grants
-- re-stated; the rest is as 20261115000400.

create or replace function public.grant_funder_upsert(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'funder_key', 'name', 'kind', 'parent_funder_id', 'jurisdiction', 'website_url', 'data_origin', 'retrieved_from')) then
    raise exception 'A funder takes only its key, name, kind, parent, jurisdiction, website and origin.' using errcode = '22023';
  end if;
  insert into public.grant_funders (funder_key, name, kind, parent_funder_id, jurisdiction, website_url, data_origin, retrieved_from)
  values (p ->> 'funder_key', p ->> 'name', p ->> 'kind', (p ->> 'parent_funder_id')::bigint, p ->> 'jurisdiction', p ->> 'website_url',
          p ->> 'data_origin', p ->> 'retrieved_from')
  on conflict (funder_key) do update set
    name = case when public.grant_funders.data_origin = 'live' and excluded.data_origin <> 'live' then public.grant_funders.name else excluded.name end,
    kind = case when public.grant_funders.data_origin = 'live' and excluded.data_origin <> 'live' then public.grant_funders.kind else excluded.kind end,
    parent_funder_id = coalesce(excluded.parent_funder_id, public.grant_funders.parent_funder_id),
    jurisdiction = coalesce(excluded.jurisdiction, public.grant_funders.jurisdiction),
    website_url = coalesce(excluded.website_url, public.grant_funders.website_url)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.grant_funder_upsert(jsonb) from public, anon, authenticated;
grant execute on function public.grant_funder_upsert(jsonb) to service_role;
